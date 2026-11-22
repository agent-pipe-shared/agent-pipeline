// SPDX-License-Identifier: SUL-1.0
// Guard module "setup-support-part-2" (layer 1), split out of setup.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { chmodSync, closeSync, constants, existsSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { parseYaml } from "../../plugins/pipeline-core/lib/yaml-lite.mjs";
import { validateAgainstSchema } from "../../plugins/pipeline-core/lib/schema-lite.mjs";
import { loadManifest, resolveHumanFacingLanguage, validateManifest } from "../../plugins/pipeline-core/lib/manifest.mjs";
import { validatePipelineUserV2 } from "../../plugins/pipeline-core/lib/runner-profiles-v2.mjs";
import { planRuntimeProjectionV2, readRuntimeProjectionV2Baselines } from "../../plugins/pipeline-core/lib/runtime-projection-v2.mjs";
import { validatePipelineUserV3 } from "../../plugins/pipeline-core/lib/runner-profiles-v3.mjs";
import { planRuntimeProjectionV3, readRuntimeProjectionV3Baselines } from "../../plugins/pipeline-core/lib/runtime-projection-v3.mjs";
import { projectClaudeManifestRouting, projectRunnerRoutes, routingProvenance, validateDirectRouting } from "../../plugins/pipeline-core/lib/routing-projection.mjs";
import { PO_GATE_PROFILE_RECEIPT_RELATIVE_PATH, createPoGateProfileReceipt, derivePoGateRepositoryFingerprint, poGateProfileReceiptPath, resolvePoGateRepositoryTopology, serializePoGateProfileReceipt, validatePoGateLanguageProjection } from "../../plugins/pipeline-core/lib/po-gate-authority.mjs";
import { ensurePhysicalPrivateDirectory, fsyncDirectory, generatedMarker, renderReleaseSection, validateHumanFacingLanguage } from "./setup-support-part-1.mjs";

const DEFAULT_ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const USER_SCHEMA_PATH = join(DEFAULT_ROOT_DIR, "pipeline.user.schema.json");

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

/**
 * Validate the v2 source and verify that its declared I2-owned runtime
 * projections are already current.  This is deliberately read-only: I3 owns
 * explicit activation, while the legacy setup compiler must never regenerate
 * a v1 source or overwrite a v2-owned projection.
 */
export function validateV2SourceAndRuntime(intent, rootDir = DEFAULT_ROOT_DIR) {
  const source = "pipeline.user.yaml";
  const intentValidation = validatePipelineUserV2(intent, { source });
  if (!intentValidation.ok) {
    return { ok: false, reason: "invalid-v2-source", diagnostics: intentValidation.errors };
  }
  let projection;
  try {
    projection = planRuntimeProjectionV2(intent, {
      source,
      baselines: readRuntimeProjectionV2Baselines(rootDir),
    });
  } catch (error) {
    return { ok: false, reason: "v2-runtime-unreadable", diagnostics: [{ path: "$.runtime", code: "baseline_read", message: error.message }] };
  }
  if (projection.status !== "ready") {
    return { ok: false, reason: "invalid-v2-runtime", diagnostics: projection.diagnostics ?? [] };
  }
  const staleTargets = projection.targets.filter((target) => target.changed).map((target) => target.path);
  if (staleTargets.length > 0) {
    return { ok: false, reason: "v2-runtime-drift", diagnostics: staleTargets.map((path) => ({
      path,
      code: "runtime_projection_drift",
      message: "the declared v2 runtime projection is not current",
      repair: "run the explicit runner-profile migration apply command with activation",
    })) };
  }
  return { ok: true, diagnostics: [] };
}

/** Read back the complete generated V3 manifest, including optional document Policy state. */
export function validateV3ManifestReadback(rootDir = DEFAULT_ROOT_DIR, deps = {}) {
  const result = (deps.loadManifest ?? loadManifest)(rootDir);
  if (result.status === "ok") return { ok: true, diagnostics: [] };
  return {
    ok: false,
    reason: "invalid-v3-manifest",
    diagnostics: [{
      path: "$.runtime.manifest",
      code: "manifest_readback",
      message: "the compiled V3 manifest, document Policy, or document runtime projection is invalid",
      repair: "repair the public source/runtime mismatch before setup or activation",
    }],
  };
}

/** Read-only V3 source and runtime convergence check used by normal setup. */
export function validateV3SourceAndRuntime(intent, rootDir = DEFAULT_ROOT_DIR) {
  const source = "pipeline.user.yaml";
  const intentValidation = validatePipelineUserV3(intent, { source });
  if (!intentValidation.ok) return { ok: false, reason: "invalid-v3-source", diagnostics: intentValidation.errors };
  let projection;
  try {
    projection = planRuntimeProjectionV3(intent, { source, baselines: readRuntimeProjectionV3Baselines(rootDir) });
  } catch (error) {
    return { ok: false, reason: "v3-runtime-unreadable", diagnostics: [{ path: "$.runtime", code: "baseline_read", message: error.message }] };
  }
  if (projection.status !== "ready") return { ok: false, reason: "invalid-v3-runtime", diagnostics: projection.diagnostics ?? [] };
  const staleTargets = projection.targets.filter((target) => target.changed).map((target) => target.path);
  if (staleTargets.length > 0) {
    return { ok: false, reason: "v3-runtime-drift", diagnostics: staleTargets.map((path) => ({
      path,
      code: "runtime_projection_drift",
      message: "the declared V3 runtime projection is not current",
      repair: "run the explicit V3 runner-profile migration apply command with activation",
    })) };
  }
  const manifestReadback = validateV3ManifestReadback(rootDir);
  if (!manifestReadback.ok) return manifestReadback;
  return { ok: true, diagnostics: [] };
}

/**
 * Parses and validates a generated runtime manifest through the canonical manifest authority.
 * The CLI runs this before writing pipeline.user.yaml or any compiled target, preventing a
 * malformed or semantically invalid projection from leaving a partial compile behind.
 */
export function validateCompiledPipelineYaml(text, rootDir = DEFAULT_ROOT_DIR) {
  let manifest;
  try {
    manifest = parseYaml(text);
  } catch (error) {
    return { status: "invalid", errors: [{ reason: error.message }], warnings: [] };
  }
  const result = validateManifest(manifest, { rootDir });
  if (result.status !== "ok") return result;
  const language = resolveHumanFacingLanguage(manifest);
  if (language.ok) return result;
  return {
    ...result,
    status: "invalid",
    errors: [{ path: "language.human_facing", expected: "an explicit compiled PO-facing language", got: "missing or unsupported", reason: language.reason }],
  };
}

/**
 * Check the source/runtime projection before PO-facing authoring. Consumers
 * still derive language only from the compiled runtime value; this guard merely
 * rejects a stale or hand-edited runtime projection rather than repairing it.
 */
export function validatePoFacingLanguageProjection(userYamlText, runtimeYamlText, rootDir = DEFAULT_ROOT_DIR) {
  let source;
  let runtime;
  try {
    source = parseYaml(userYamlText);
    runtime = parseYaml(runtimeYamlText);
  } catch (error) {
    return { ok: false, reason: `unreadable PO-language projection: ${error.message}` };
  }
  if (source.schema === "pipeline.user.v3") {
    const v3 = validateV3SourceAndRuntime(source, rootDir);
    if (!v3.ok) return { ok: false, reason: "pipeline.user.v3 or its declared runtime projection is invalid; run the explicit V3 migration/apply workflow before PO-facing authoring" };
  } else if (source.schema === "pipeline.user.v2") {
    const v2 = validateV2SourceAndRuntime(source, rootDir);
    if (!v2.ok) return { ok: false, reason: "pipeline.user.v2 or its declared runtime projection is invalid; run the explicit v2 migration/apply workflow before PO-facing authoring" };
  } else {
    const schema = JSON.parse(readFileSync(USER_SCHEMA_PATH, "utf8"));
    const sourceShape = validateAgainstSchema(source, schema);
    if (!sourceShape.valid) return { ok: false, reason: "pipeline.user.yaml is invalid; correct it before PO-facing authoring" };
    if (!validateDirectRouting(source.routing).ok) {
      return { ok: false, reason: "pipeline.user.yaml direct routing is invalid; correct it before PO-facing authoring" };
    }
  }
  const sourceLanguage = validateHumanFacingLanguage(source.language?.human_facing);
  if (!sourceLanguage.ok) return sourceLanguage;
  const runtimeValidation = validateCompiledPipelineYaml(runtimeYamlText, rootDir);
  if (runtimeValidation.status !== "ok") return { ok: false, reason: "compiled runtime language is invalid; re-run setup" };
  const runtimeLanguage = resolveHumanFacingLanguage(runtime);
  if (!runtimeLanguage.ok) return runtimeLanguage;
  if (sourceLanguage.value !== runtimeLanguage.value) {
    return { ok: false, reason: "compiled runtime language disagrees with validated pipeline.user.yaml; re-run setup before PO-facing authoring" };
  }
  return { ok: true, value: runtimeLanguage.value };
}
