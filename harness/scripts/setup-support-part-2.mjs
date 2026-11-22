// SPDX-License-Identifier: SUL-1.0
// Guard module "setup-support-part-2" (layer 1), split out of setup.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { chmodSync, closeSync, constants, existsSync, fsyncSync, lstatSync, openSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { projectClaudeManifestRouting, projectRunnerRoutes, routingProvenance } from "../../plugins/pipeline-core/lib/routing-projection.mjs";
import { PO_GATE_PROFILE_RECEIPT_RELATIVE_PATH, createPoGateProfileReceipt, derivePoGateRepositoryFingerprint, poGateProfileReceiptPath, resolvePoGateRepositoryTopology, serializePoGateProfileReceipt, validatePoGateLanguageProjection } from "../../plugins/pipeline-core/lib/po-gate-authority.mjs";
import { ensurePhysicalPrivateDirectory, fsyncDirectory, generatedMarker, renderReleaseSection } from "./setup-support-part-1.mjs";

/** Render both runtime projections from the one v1 direct-routing source. */
export function renderDirectRoutingProjectionsYaml(routing) {
  const claudeRouting = projectClaudeManifestRouting(routing);
  const runnerRoutes = projectRunnerRoutes(routing);
  const lines = [
    "modelRouting:",
    `  # Generated Claude compatibility projection: ${routingProvenance("claude")} source=pipeline.user.yaml routing.v1.`,
    "  # Do not edit this block as an independent routing authority.",
  ];
  for (const [role, assignment] of Object.entries(claudeRouting)) {
    lines.push(`  ${role}:`);
    lines.push(`    model: ${assignment.model}`);
    lines.push(`    effort: ${assignment.effort}`);
  }
  lines.push("", "runnerRoutes:");
  lines.push(`  # Generated provider-neutral projection: ${routingProvenance("codex")} source=pipeline.user.yaml routing.v1.`);
  lines.push("  # Alias resolution is not provider/model attestation; only a valid route receipt can attest it.");
  for (const [name, route] of Object.entries(runnerRoutes)) {
    lines.push(`  ${name}:`);
    lines.push(`    runner: ${route.runner}`);
    lines.push("    selector:");
    lines.push(`      kind: ${route.selector.kind}`);
    lines.push(`      value: ${route.selector.value}`);
    lines.push(`    effort: ${route.effort}`);
    lines.push(`    unavailability: ${route.unavailability}`);
    lines.push(`    evidenceRequirement: ${route.evidenceRequirement}`);
    lines.push(`    resolutionStatus: ${route.resolutionStatus}`);
    if (typeof route.resolutionEvidence === "string") lines.push(`    resolutionEvidence: ${route.resolutionEvidence}`);
  }
  return lines.join("\n");
}

export function renderPipelineYaml(answers, sourceHash) {
  const pushApproval = answers.autonomy.push_policy === "standing-approved" ? "standing-approved" : "required";
  const base = `# pipeline.yaml -- declarative pipeline manifest (project-authority-resolved location, schema pipeline.manifest.v0).
# ${generatedMarker(sourceHash)}
# ADDITIVE to the project-authority calibration file (project calibration) -- disjoint field sets.
# Validate with: node harness/scripts/validate-manifest.mjs

schema: pipeline.manifest.v0

language:
  human_facing: ${answers.language.human_facing}

session:
  keep_awake: ${answers.session?.keep_awake === true ? "true" : "false"}

phases:
  - name: design
    enabled: true
  - name: implementation
    enabled: true
  - name: security-scan
    enabled: true
  - name: ui-design
    enabled: true
    condition: has_ui

gates:
  dev-plan:
    mode: ${answers.gates.dev_plan}
    type: human
  push:
    mode: ${answers.gates.push}
    type: human
    approval: ${pushApproval}
  security:
    mode: ${answers.gates.security}
    type: automated

security:
  scanners:
    gitleaks:
      enabled: true
    osv-scanner:
      enabled: true
    semgrep:
      enabled: true
      rules_dir: governance/examples/policies/semgrep

${renderDirectRoutingProjectionsYaml(answers.routing)}

profiles:
  active: full-sdlc
  quick:
    phases:
      - implementation
  full-sdlc:
    phases:
      - design
      - implementation
      - security-scan
      - ui-design

governance:
  guidelines_path: governance/examples/guidelines
  policies_path: governance/examples/policies

flags:
  has_ui: false
`;
  return base + renderReleaseSection(answers.release);
}

/**
 * Publish the repository-local profile authority after source/runtime validation.
 * The operation never copies a profile into another worktree and never returns an
 * absolute machine path as evidence.
 */
export function publishPoGateProfileReceipt({
  rootDir,
  userYamlText,
  runtimeYamlText,
  updatedAt = new Date().toISOString(),
}, deps = {}) {
  const projection = validatePoGateLanguageProjection(userYamlText, runtimeYamlText);
  if (!projection.ok) return { ok: false, code: "PO-PROFILE-PROJECTION-INVALID", reason: projection.reason };

  let topology;
  try {
    topology = deps.topology ?? resolvePoGateRepositoryTopology(rootDir, deps);
  } catch {
    return { ok: false, code: "PO-PROFILE-TOPOLOGY-INVALID", reason: "repository topology is unavailable" };
  }
  if (realpathSync(rootDir) !== topology.primaryRoot || topology.repoRoot !== topology.primaryRoot) {
    return { ok: false, code: "PO-PROFILE-NOT-PRIMARY", reason: "sanctioned setup must run from the canonical primary checkout" };
  }

  let temporary = null;
  let published = false;
  try {
    const receipt = createPoGateProfileReceipt({
      repositoryFingerprint: derivePoGateRepositoryFingerprint({
        gitCommonDir: topology.gitCommonDir,
        primaryRoot: topology.primaryRoot,
      }),
      primaryRoot: topology.primaryRoot,
      sourceBytes: userYamlText,
      runtimeBytes: runtimeYamlText,
      updatedAt,
    });
    const target = poGateProfileReceiptPath(topology.gitCommonDir);
    const relativeParent = dirname(PO_GATE_PROFILE_RECEIPT_RELATIVE_PATH).split(sep).join("/");
    const parent = ensurePhysicalPrivateDirectory(topology.gitCommonDir, relativeParent);
    if (relative(topology.gitCommonDir, parent).startsWith("..")) throw new Error("receipt parent escaped Git common directory");
    if (existsSync(target)) {
      const current = lstatSync(target);
      if (!current.isFile() || current.isSymbolicLink() || realpathSync(target) !== target) throw new Error("unsafe receipt target");
    }
    temporary = join(parent, `.profile-receipt.${process.pid}.${randomUUID()}.tmp`);
    const serializedReceipt = serializePoGateProfileReceipt(receipt);
    const descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    try {
      writeFileSync(descriptor, serializedReceipt);
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    chmodSync(temporary, 0o600);
    renameSync(temporary, target);
    temporary = null;
    published = true;
    fsyncDirectory(parent);
    return {
      ok: true,
      code: "PO-PROFILE-RECEIPT-PUBLISHED",
      humanFacing: receipt.humanFacing,
      receiptSha256: createHash("sha256").update(serializedReceipt).digest("hex"),
    };
  } catch {
    if (temporary !== null && existsSync(temporary)) {
      try { unlinkSync(temporary); } catch { /* best-effort cleanup of an unpublished temp */ }
    }
    if (published) {
      return { ok: false, code: "PO-PROFILE-RECEIPT-DURABILITY-UNKNOWN", reason: "the atomic receipt rename succeeded but directory durability could not be confirmed" };
    }
    return { ok: false, code: "PO-PROFILE-RECEIPT-WRITE-FAILED", reason: "the common profile receipt could not be published atomically" };
  }
}
