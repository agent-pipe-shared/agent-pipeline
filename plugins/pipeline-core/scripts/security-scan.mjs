#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadManifestSafe } from "../lib/manifest.mjs";
import { buildScannerDiagnostics, observeLocalRules } from "../lib/security-scanner-diagnostics.mjs";
import { publishScannerDiagnostics } from "../lib/security-scanner-diagnostics-publication.mjs";
import { readTriageBatchFile, recordTriageList, recordTriageReceipts, triageLimitExceededSentence, triageLimitSentence, untriagedFindings } from "../lib/security-triage-receipt.mjs";
import { resolveProjectAuthorityPaths } from "../lib/project-authority.mjs";
import { resolveSecurityGateMode } from "../lib/security-completeness-gate.mjs";
import { deriveReportStatus, elementsOfCompletedScan, formatSecurityCloseStatus, isCriticalStakes, markNotRunScans, readCalibrationStakes, readScannerExceptions, securityCloseWarnings } from "../lib/security-close-status.mjs";
import { blockingFindings, formatSemgrepBaselineLines, SEMGREP_BASELINE_SCHEMA } from "../lib/semgrep-baseline.mjs";
import { assessTrustedExecutablePath, resolveTrustedSystemExecutable } from "./tool-identity.mjs";
import * as gitleaksAdapter from "./security-adapters/gitleaks.mjs";
import * as trivyAdapter from "./security-adapters/trivy.mjs";
import { blockingTrivyFindingFilter, formatTrivyBaselineLines, TRIVY_BASELINE_SCHEMA } from "../lib/trivy-baseline.mjs";
import { evaluateAllCapabilities, aggregateVerdict, projectRunOutcomeToControlResult, validateSecurityEvidenceV2, SECURITY_EVIDENCE_V2_SCHEMA, FINDING_SEVERITIES } from "../lib/security-evidence-evaluator.mjs";
import { buildCapabilityPlan } from "../lib/security-capability-plan-builder.mjs";
import { resolveApplicableControls } from "../lib/security-policy-resolver.mjs";
import { DEFAULT_CONTROL_CATALOG_PATH, DEFAULT_TIMEOUT_MS, capabilityPlanFacts, SCANNER_DEFS, buildAdapterConfig, canonicalJson, cleanupCandidateSnapshot, describePlanSource, describeRuleSet, dirtyWorkingTreeHint, fileSha256, formatRuleSetLines, formatSecurityCoverageLine, formatV2CoverageLines, isNonEmptyStr, infrastructureInputFromFiles, isScannerEnabled, packageSourcesInputFromFiles, materializeCandidate, observeCandidate, relativizeEvidencePaths, resolveBlockOn, resolveCommit, resolveEvidenceRoot, resolveGovernancePoliciesPath, resolveProjectName, runChildProcessPreflight, sameCandidate, scannerEntry, securityPolicyBinding, semgrepBaselineStep, sha256, suiteCapabilityIds, trivyBaselineStep } from "./security-scan-cli-support.mjs";

export { describePlanSource, formatRuleSetLines, resolveEvidenceRoot, runChildProcessPreflight, sameCandidate } from "./security-scan-cli-support.mjs";
// C72 W2-SEC (C46) + C73 G10a: the v2 coverage lists and the one-line security status live in the support file (this file is at its line bound); they are the same exports as before.
export { formatSecurityCoverageLine, formatV2CoverageLines } from "./security-scan-cli-support.mjs";

/** C72 W3-CL2 (B23): the required capabilities of the project's v2 plan and the ones that cannot run, decided without running a scanner. */
export const securityCapabilityPlanFacts = (rootDir, options = {}) => capabilityPlanFacts(rootDir, { ...options, planFn: sourceCapabilityPlan });

// CYB-1F §3 grammar: cap.<family> or cap.<family>.<technique>; the plan operates on roots. (Moved here verbatim from security-scan.mjs by C72 W3-CL2.)
function familyRoot(capabilityId) {
  const dot = capabilityId.indexOf(".", "cap.".length);
  return dot === -1 ? capabilityId : capabilityId.slice(0, dot);
}

const V2_RULE_PACK_REF = Object.freeze({
  gitleaks: "gitleaks:builtin-default",
  "osv-scanner": "osv-scanner:auto-detect",
  trivy: "trivy:embedded-checks",
});

/** Non-empty rule-pack/config ref per scanner (AC4 identity); semgrep's tracks its rules_dir. */
function rulePackRefFor(key, manifest) {
  if (key === "semgrep") {
    const rel = manifest?.security?.scanners?.semgrep?.rules_dir;
    // NVA-B-SCANNER: an absent rules_dir no longer means the adapter actually ran semgrep's
    // own "auto" registry mode -- buildAdapterConfig() now supplies the plugin-shipped
    // default ruleset instead (see its own doc comment). Reflect that here too, so this v2
    // reporting-only ref never claims a network-registry mode that did not run.
    return `semgrep:${isNonEmptyStr(rel) ? rel : "plugin-default"}`;
  }
  return V2_RULE_PACK_REF[key] ?? `${key}:default`;
}

/**
 * DESIGN LATITUDE (CYB-2E field-1 note): sources the L2 capability plan from the repo control
 * catalog (governance/security-controls/catalog.json) at a baseline assurance default,
 * activating exactly the modules whose controls require a capability THIS four-scanner suite
 * can assess -- so the required set aligns with what the suite measures rather than surfacing
 * capabilities (cap.dast/cap.container/...) no scanner here provides. C72 W2-SEC (C46, PO decision 2026-11-29): the v2 verdict derived
 * from this plan is the scan's exit authority, so a required capability that is missing stops the scan like a finding. The project's own
 * catalogue wins; a project WITHOUT one (a consumer) falls back to the catalogue the plugin ships, so it never reads `catalog-unavailable`.
 * Never throws: a catalogue that is unreadable, malformed or unresolvable yields an empty plan with a fault source, which the caller
 * treats as blocking (a plan that could not be built is never a green scan).
 */
export function sourceCapabilityPlan(rootDir, suiteCapabilityIds, applicabilityInputs = { "repo.gitHistory": true }) {
  const emptyPlan = (source) => ({ plan: { required: [], optional: [], planDigest: null }, source, resolvedPolicyDigest: null });
  let catalog;
  let source = "repo-catalog";
  let text = null;
  try { text = readFileSync(join(rootDir, "governance", "security-controls", "catalog.json"), "utf8"); } catch { text = null; }
  if (text === null) {
    source = "plugin-default-catalog";
    try { text = readFileSync(DEFAULT_CONTROL_CATALOG_PATH, "utf8"); } catch { return emptyPlan("catalog-unavailable"); }
  }
  try { catalog = JSON.parse(text); } catch { return emptyPlan("catalog-malformed"); }
  if (!catalog || !Array.isArray(catalog.controls) || !Array.isArray(catalog.moduleAttribution)) {
    return emptyPlan("catalog-malformed");
  }
  const attrById = new Map(catalog.moduleAttribution.map((a) => [a?.controlId, a]));
  const catalogEntries = [];
  for (const control of catalog.controls) {
    const attr = attrById.get(control?.id);
    if (!attr) continue; // a control lacking module attribution cannot form a CatalogEntry
    catalogEntries.push({ control, minAssuranceLevel: attr.minAssuranceLevel, module: attr.module });
  }
  const suite = new Set(suiteCapabilityIds);
  const activated = new Set();
  for (const { control, module } of catalogEntries) {
    if (module === null) continue; // universal controls resolve at baseline regardless
    const reqs = Array.isArray(control?.capabilityRequirements) ? control.capabilityRequirements : [];
    if (reqs.some((id) => suite.has(familyRoot(id)))) activated.add(module);
  }
  try {
    const resolved = resolveApplicableControls({
      assuranceLevel: "baseline",
      activatedModules: [...activated],
      applicabilityInputs,
      catalogEntries,
    });
    return { plan: buildCapabilityPlan(resolved), source, resolvedPolicyDigest: resolved.digest };
  } catch (err) {
    return emptyPlan(`catalog-resolve-error: ${err?.message ?? err}`);
  }
}

function observedApplicabilityInputs(capabilityDefs, rootDir = null) {
  const inputs = { "repo.gitHistory": true };
  // C29e (ADR-0103): only Trivy's own completed "no trigger file" signal says the candidate has no infrastructure files; anything
  // else (missing binary, error) leaves the input absent, so an IaC control stays `unknown` rather than not applicable.
  const iac = capabilityDefs.find(({ contract }) => contract.capabilityId === "cap.iac")?.entry;
  if (iac?.status === "SKIPPED" && iac.classification === "success" && iac.reason === trivyAdapter.TRIVY_NOT_APPLICABLE_REASON) inputs["repo.hasInfrastructureFiles"] = false;
  else if (iac?.status === "PASS" || iac?.status === "FINDINGS") inputs["repo.hasInfrastructureFiles"] = true;
  else if (iac === undefined && rootDir !== null) Object.assign(inputs, infrastructureInputFromFiles(rootDir)); // C72 W3-CL2 (4a): Trivy was not attempted (disabled), the project's own files still say whether cap.iac applies
  const sca = capabilityDefs.find(({ contract }) => contract.capabilityId === "cap.sca")?.entry;

  // The adapter's completed, exact no-source signal keeps priority (as the IaC branch above). C75 GW-17 (PO tile 2026-12-02): where the adapter did not
  // complete (a missing binary, a crash, malformed output, disabled), the project's own tracked files decide whether it carries package sources at
  // all, so a project without any dependency file does not need osv-scanner. Files that cannot be listed leave the input absent (fail closed, `unknown`).
  if (sca?.status === "SKIPPED" && sca.classification === "success"
    && typeof sca.reason === "string" && sca.reason.startsWith("no package sources in project")) {
    inputs["repo.hasPackageSources"] = false;
  } else if (sca?.status === "PASS" || sca?.status === "FINDINGS") {
    inputs["repo.hasPackageSources"] = true;
  } else if (rootDir !== null) {
    Object.assign(inputs, packageSourcesInputFromFiles(rootDir));
  }
  return inputs;
}

// The plan sources that hold a built plan; any other source (`catalog-unavailable`, `catalog-malformed`, `catalog-resolve-error: ...`) is a plan fault.
const PLAN_SOURCES_WITH_A_PLAN = Object.freeze(["repo-catalog", "plugin-default-catalog"]);

/** Coerces a v1 finding to a CLOSED, `validateFindingEnvelope`-passing v2 finding record. */
function toV2Finding(f) {
  return {
    tool: isNonEmptyStr(f?.tool) ? f.tool : "unknown-tool",
    severity: FINDING_SEVERITIES.includes(f?.severity) ? f.severity : "info",
    rule: isNonEmptyStr(f?.rule) ? f.rule : "unknown-rule",
    path: isNonEmptyStr(f?.path) ? f.path : "unknown-path",
    line: Number.isInteger(f?.line) && f.line >= 1 ? f.line : null,
    msg: isNonEmptyStr(f?.msg) ? f.msg : "finding",
  };
}

/** Builds a CLOSED, `validateCoverageRecord`-passing coverage record (every AC6 key present). */
function v2Coverage(entry, snapshotAt) {
  const exclusions = Array.isArray(entry?.coverage?.exclusions)
    ? entry.coverage.exclusions.filter((x) => typeof x === "string")
    : [];
  // A degraded v1 coverage (semgrep's warn-level PartialParsing, adapter-normalized root-relative
  // forward-slash files) surfaces as one `partial-parsing:<file>` string per file, de-duplicated and
  // sorted. Anything else keeps the empty list; the verdict is not changed by this note.
  const partiallyParsed = entry?.coverage?.status === "degraded" && entry.coverage.reason === "partial-parsing" && Array.isArray(entry.coverage.files)
    ? [...new Set(entry.coverage.files.filter(isNonEmptyStr).map((file) => `partial-parsing:${file}`))].sort()
    : [];
  return {
    subject: isNonEmptyStr(entry?.coverage?.subject) ? entry.coverage.subject : "candidate-tree",
    exclusions,
    ignored: [],
    unsupportedScope: partiallyParsed,
    truncation: { truncated: false, scannedFileCount: null, totalEligibleFileCount: null },
    dataAge: { ageSeconds: 0, snapshotAt: isNonEmptyStr(snapshotAt) ? snapshotAt : null },
  };
}

/** Builds one CLOSED, `validateCapabilityRecord`-passing per-capability record. */
function v2CapabilityRecord(entry, capabilityId, rulePackRef, allFindings, snapshotAt) {
  return {
    capabilityId,
    tool: { name: entry.tool, version: isNonEmptyStr(entry.toolVersion) ? entry.toolVersion : null },
    rulePack: { ref: rulePackRef, digest: null },
    status: entry.status,
    classification: isNonEmptyStr(entry.classification) ? entry.classification : "unspecified",
    findings: allFindings.filter((f) => f?.tool === entry.tool).map(toV2Finding),
    coverage: v2Coverage(entry, snapshotAt),
    reason: entry.reason ?? null,
  };
}

/**
 * Control-lane status -> RUN_OUTCOMES translation for a kind:"control" adapter (license-check:
 * capabilityId null, not a cap.* the capability evaluator processes). DELIBERATELY mirrors the
 * sanctioned evaluateCapability() status switch verbatim (a fidelity test in the new suite
 * asserts equivalence to catch drift); kept separate rather than shoehorning a control through
 * the capability evaluator with a synthetic id. Always returns a RUN_OUTCOMES member.
 */
function controlRunOutcome(entry, { required, candidateUncertain, raw }) {
  if (candidateUncertain) return "invalid";
  if (entry.classification === "unsupported_ecosystem") return "unsupported";
  if (entry.classification === "execution_environment") return "execution-unavailable";
  switch (entry.status) {
    case "SKIPPED": return required ? "required-capability-missing" : "not-applicable";
    case "ERROR": return raw != null ? "invalid" : "execution-unavailable";
    case "FINDINGS": return "findings";
    case "PASS": return "pass";
    default: return "invalid";
  }
}

/**
 * Assembles the additive v2 artifacts from already-computed v1 results. Returns
 * `{ emitted, envelope?, verdict?, valid?, validationErrors?, reason? }`. Pure w.r.t. the
 * process (no exit/exitCode access); the only IO is reading the repo catalog (via
 * sourceCapabilityPlan). Emits nothing when there is no Git candidate identity (the v2 `input`
 * identity fields would be absent); with no capability-kind scanner attempted it returns the decided verdict
 * but no envelope (a valid envelope needs >= 1 capability record).
 */
function buildSecurityEvidenceV2({ rootDir, evidence, v1ExitCode, exitCode, scanners, findings, manifest, candidateUncertain, platform, rawByTool }) {
  const candidate = evidence.candidate ?? {};
  if (!isNonEmptyStr(candidate.commit) || !isNonEmptyStr(candidate.tree) || !isNonEmptyStr(candidate.inputSha256)) {
    return { emitted: false, reason: "no Git candidate identity (commit/tree/inputSha256); v2 input identity is unavailable" };
  }

  // Partition the ATTEMPTED scanners into capability vs control lanes via each adapter's
  // CAPABILITY_CONTRACT_V2 (gitleaks->cap.secrets, osv-scanner->cap.sca, semgrep->cap.sast,
  // license-check-> kind:"control"/capabilityId:null).
  const capabilityDefs = [];
  const controlDefs = [];
  for (const { key, adapter } of SCANNER_DEFS) {
    const contract = adapter.CAPABILITY_CONTRACT_V2;
    const entry = scanners.find((s) => s.tool === adapter.name);
    if (!entry || !contract) continue; // disabled / not attempted
    if (contract.kind === "capability") capabilityDefs.push({ key, entry, contract });
    else if (contract.kind === "control") controlDefs.push({ key, entry, contract });
  }
  // C72 W3-SEC2 (C46 open gap): with no capability scanner attempted the verdict is still decided from the plan (every required capability is
  // missing); only the envelope cannot exist, because a valid one needs >= 1 capability record.
  const snapshotAt = evidence.finishedAt;
  const { plan, source: planSource, resolvedPolicyDigest } = sourceCapabilityPlan(
    rootDir,
    suiteCapabilityIds(), // C72 W3-CL2 (4a): the whole suite, so a manifest-disabled scanner never drops its capability from the plan
    observedApplicabilityInputs(capabilityDefs, rootDir),
  );

  // v1-shaped evaluator candidate -> per-capability L3 outcomes -> aggregate verdict.
  // A candidate the plan can no longer be trusted against (dirty / mutated / uncertain) poisons
  // every capability to "invalid" via candidateBinding (matches the evaluator's own AC1 rule).
  const evalCandidate = {
    capabilities: capabilityDefs.map(({ entry, contract }) => ({
      id: contract.capabilityId,
      tool: entry.tool,
      status: entry.status,
      classification: entry.classification,
      findings: findings.filter((f) => f?.tool === entry.tool),
      raw: rawByTool[entry.tool] ?? null,
      reason: entry.reason ?? null,
      // Same record the envelope carries below, so candidate and v2 record agree. The evaluator
      // reads no capability-level coverage, so this note cannot move the verdict.
      coverage: v2Coverage(entry, snapshotAt),
    })),
  };
  if (candidateUncertain) {
    evalCandidate.candidateBinding = { matches: false, plannedTree: candidate.tree ?? null, observedTree: null };
  }
  const capabilityOutcomes = evaluateAllCapabilities(evalCandidate, plan);
  const verdict = aggregateVerdict(capabilityOutcomes, plan);

  // The closed, validated v2 envelope (per-capability records only).
  const envelope = {
    schema: SECURITY_EVIDENCE_V2_SCHEMA,
    policy: { configurationSha256: evidence.policy?.configurationSha256 },
    input: { commit: candidate.commit, tree: candidate.tree, inputSha256: candidate.inputSha256 },
    environment: { platform, nodeVersion: process.version },
    capabilities: capabilityDefs.map(({ key, entry, contract }) =>
      v2CapabilityRecord(entry, contract.capabilityId, rulePackRefFor(key, manifest), findings, snapshotAt)),
  };
  const validation = capabilityDefs.length === 0 ? null : validateSecurityEvidenceV2(envelope);

  // Control lane (license-check): run-outcome -> control-result projection. `required` is
  // derived from whether the adapter's contract binds a catalog control (controlRef); today
  // license-check has no catalog control (its own contract's controlRef is null).
  const controls = controlDefs.map(({ entry, contract }) => {
    const required = contract.controlRef != null;
    const runOutcome = controlRunOutcome(entry, { required, candidateUncertain, raw: rawByTool[entry.tool] ?? null });
    return {
      control: entry.tool,
      tool: entry.tool,
      capabilityId: contract.capabilityId,
      controlRef: contract.controlRef ?? null,
      required,
      status: entry.status,
      classification: entry.classification,
      runOutcome,
      controlResult: projectRunOutcomeToControlResult(runOutcome, { required }),
      reason: entry.reason ?? null,
    };
  });

  // C72 W2-SEC (C46): the one list a reader needs, so a missing required capability never reads like a green scan: what passed, what is not applicable,
  // and what is required but did not run (the capability, the tool, the reason it did not run, and why it is required). Everything else is named with its outcome.
  const planFault = !PLAN_SOURCES_WITH_A_PLAN.includes(planSource);
  const coverage = { passed: [], notApplicable: [], requiredCapabilityMissing: [], other: [] };
  for (const capabilityId of Object.keys(capabilityOutcomes).sort()) {
    const outcome = capabilityOutcomes[capabilityId];
    const def = capabilityDefs.find(({ contract }) => contract.capabilityId === capabilityId);
    if (outcome === "pass") coverage.passed.push(capabilityId);
    else if (outcome === "not-applicable") coverage.notApplicable.push(capabilityId);
    else if (outcome === "required-capability-missing") {
      coverage.requiredCapabilityMissing.push({
        capabilityId,
        tool: def?.entry.tool ?? null,
        reason: def?.entry.reason ?? null,
        why: `${capabilityId} is required by the security control catalogue plan (${planSource}) at baseline assurance; run or install ${def?.entry.tool ?? "its scanner"} so the capability produces a result`,
      });
    } else coverage.other.push({ capabilityId, outcome });
  }
  // A required capability no scanner of this run covers at all (its scanner is disabled in the manifest) has no outcome; it is exactly as missing.
  for (const capabilityId of plan.required.filter((id) => !(id in capabilityOutcomes))) {
    coverage.requiredCapabilityMissing.push({
      capabilityId, tool: null,
      reason: "no scanner for this capability ran in this scan (it is disabled in the manifest or not part of the scanner suite)",
      why: `${capabilityId} is required by the security control catalogue plan (${planSource}) at baseline assurance; enable a scanner that provides it`,
    });
  }
  coverage.requiredCapabilityMissing.sort((a, b) => (a.capabilityId < b.capabilityId ? -1 : 1));

  const verdictDoc = {
    schema: "pipeline.security-verdict.v2",
    producedFrom: SECURITY_EVIDENCE_V2_SCHEMA,
    exitAuthority: "v2-security-verdict",
    note: "C72 W2-SEC (C46, PO decision 2026-11-29): this policy-complete v2 verdict is the exit authority. The scan stops (exit by gate mode) when a required capability did not reach an accepted state (required-capability-missing included) or the capability plan could not be built, in addition to the v1 finding and error rules; not-applicable and passed stay green.",
    v1ExitCode,
    exitCode,
    planFault,
    plan: { required: plan.required, optional: plan.optional, planDigest: plan.planDigest, source: planSource, sourceNote: describePlanSource(planSource), resolvedPolicyDigest },
    coverage,
    capabilityOutcomes,
    // C66 TH (T23): the closed outcome vocabulary reads a skipped optional capability "not-applicable". A tool that should have run but
    // did not (absent, untrusted) is named here with its reason, so a reader reports it as skipped; "not-applicable" stays for an absent ecosystem.
    skippedCapabilities: Object.fromEntries(capabilityDefs
      .filter(({ entry, contract }) => entry.reportStatus === "tool-unavailable" && capabilityOutcomes[contract.capabilityId] === "not-applicable")
      .map(({ entry, contract }) => [contract.capabilityId, entry.reason ?? null])),
    verdict,
    controls,
  };

  if (validation === null) {
    return { emitted: false, reason: "no capability-kind scanner attempted; the verdict is decided from the plan but a valid v2 envelope requires >= 1 capability record", verdict: verdictDoc };
  }
  return { emitted: true, envelope, verdict: verdictDoc, valid: validation.valid, validationErrors: validation.errors ?? null };
}

// ---------------------------------------------------------------------------------------------
// Orchestration core (exported: the CLI's own main() is a thin wrapper around this).
// ---------------------------------------------------------------------------------------------

/**
 * Runs every enabled scanner sequentially, aggregates evidence, writes it to
 * `<rootDir>/evidence/security-latest.json`, and returns `{ evidence, exitCode }`.
 * `env`/`spawnFn` are injectable seams for tests (default `process.env` / each adapter's own
 * real spawnSync) -- threaded through unchanged to every adapter's `isInstalled()`/`run()`.
 * Never throws: a single adapter's internal exception is caught here and downgraded to that
 * scanner's own ERROR status rather than aborting the whole run (defensive on top of each
 * adapter's own internal try/catch -- belt and suspenders, matches the "evidence file written
 * even on failure paths" DoD requirement, which requires this function to always reach the
 * write call).
 */
export async function runSecurityScan({
  rootDir,
  remoteName = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  env = process.env,
  spawnFn,
  platform = process.platform,
  // Test-only injection seams (never set by the CLI/production caller): let a test
  // substitute the trust assessment without touching the reserved trust module itself.
  // Defaulting to the real imported functions keeps every production code path identical.
  assessTrustedExecutablePath: assessTrustedExecutablePathOverride,
  resolveTrustedSystemExecutable: resolveTrustedSystemExecutableOverride,
  // D102: "shared-tree" (default, unknown values included) refuses a dirty working tree.
  // "snapshot" scans HEAD's committed bytes from a disposable detached worktree and leaves
  // the caller's dirty tree untouched; the evidence still binds HEAD's commit and tree.
  scanMode = "shared-tree",
  // G20-25: an analysis run writes its evidence under this directory (already checked to lie under <root>/scratch/ by the CLI)
  // instead of the project's evidence/, so a reviewer can run the scan without touching the delivery evidence.
  evidenceOutDir = null,
} = {}) {
  const assessPath = assessTrustedExecutablePathOverride ?? assessTrustedExecutablePath;
  const resolveSystemExec = resolveTrustedSystemExecutableOverride ?? resolveTrustedSystemExecutable;
  const snapshotMode = scanMode === "snapshot";
  // In snapshot mode the dirt of the caller's tree is not part of the scanned subject, so it
  // must not make the candidate uncertain either; every other status stays as observed.
  const observeSubject = (root) => {
    const observed = observeCandidate(root, remoteName);
    return snapshotMode && observed.status === "dirty"
      ? { ...observed, status: "clean", reason: null, worktreeDirty: true }
      : observed;
  };
  const candidateBefore = observeSubject(rootDir);
  const snapshot = materializeCandidate(rootDir, candidateBefore, remoteName);
  // Non-Git callers retain a diagnostic-only compatibility report. Such
  // evidence can never satisfy an exact-candidate consumer. A Git candidate
  // that is dirty, unsupported, or cannot be materialized is stricter: do not
  // fall back to its mutable worktree.
  const refuseMutableSource = candidateBefore.status !== "unavailable" && !snapshot.ok;
  const scanRoot = snapshot.ok ? snapshot.rootDir : refuseMutableSource ? null : rootDir;
  const authorityRoot = scanRoot ?? rootDir;
  const authority = resolveProjectAuthorityPaths({ rootDir: authorityRoot });
  const authorityBlocked = new Set(["mixed", "invalid"]).has(authority.status);
  const manifest = authorityBlocked
    ? null
    : loadManifestSafe(
      authorityRoot,
      authority.status === "ready" ? { manifestRelPath: authority.manifest } : undefined,
    );
  const blockOn = resolveBlockOn(manifest);
  const mode = resolveSecurityGateMode(manifest);
  const policiesPathAbs = scanRoot ? join(scanRoot, resolveGovernancePoliciesPath(manifest)) : null;

  const scanners = [];
  const findings = [];
  // CYB-2E: captured per-tool raw scanner output, used ONLY by the downstream (exit-neutral)
  // v2 evaluator to distinguish an ERROR that produced malformed output (`raw != null` ->
  // "invalid") from one that never produced output (`raw == null` -> "execution-unavailable").
  // Never read by the v1 evidence or the exit-code logic.
  const rawByTool = {};
  const diagnosticRecords = [];
  let semgrepRun = null; // C28e: the completed full Semgrep scan, for the baseline step after the loop
  let trivyRun = null; // C29e T8b: the completed full Trivy scan, for its baseline step after the loop
  const childProcessPreflight = scanRoot
    ? runChildProcessPreflight({ rootDir: scanRoot, timeoutMs, spawnFn })
    : { status: "ERROR", classification: "candidate_snapshot", reason: snapshot.reason };

  for (const { key, adapter } of SCANNER_DEFS) {
    if (!isScannerEnabled(manifest, key)) continue;

    let entry;
    try {
      if (authorityBlocked) {
        entry = {
          tool: adapter.name,
          status: "ERROR",
          classification: "project_authority",
          findingCount: 0,
          reason: `project authority is ${authority.status}`,
        };
      } else if (!scanRoot) {
        entry = { tool: adapter.name, status: "ERROR", classification: "candidate_snapshot", findingCount: 0, reason: snapshot.reason };
      } else {
      // The license check does not spawn a process and remains usable when the
      // environment cannot start children. Every binary-backed scanner is
      // classified as an execution-environment failure before PATH discovery,
      // so a sandbox EPERM can never masquerade as a missing binary.
      // C29e (ADR-0103): Trivy's applicability is decided first, from the snapshot alone: a candidate without an infrastructure or
      // container file needs no binary and no child process, and reads "not applicable".
      const trivyTriggers = key === "trivy" ? trivyAdapter.trivyTriggerFiles(scanRoot) : null;
      if (trivyTriggers?.error) {
        entry = { tool: adapter.name, status: "ERROR", classification: "scanner_error", findingCount: 0, reason: `trivy applicability could not be decided: ${trivyTriggers.error}` };
      } else if (trivyTriggers && trivyAdapter.triggerCount(trivyTriggers) === 0) {
        entry = { tool: adapter.name, status: "SKIPPED", classification: "success", findingCount: 0, reason: trivyAdapter.TRIVY_NOT_APPLICABLE_REASON };
      } else if (key !== "license-check" && childProcessPreflight.status !== "PASS") {
        entry = {
          tool: adapter.name,
          status: "ERROR",
          classification: "execution_environment",
          findingCount: 0,
          reason: childProcessPreflight.reason,
        };
      } else {
      let inst = adapter.isInstalled(env);
      if (inst.installed && key !== "license-check") {
        const assessed = assessPath(inst.path, { platform });
        inst = assessed.ok ? { installed: true, path: assessed.path } : { installed: false, status: assessed.status, reason: `resolved ${key} path was rejected: ${assessed.status}` };
      }
      if (!inst.installed && key !== "license-check" && typeof env?.HOME === "string" && env.HOME.length > 0) {
        const trusted = resolveSystemExec(key, { platform, homeDir: env.HOME });
        if (trusted.ok) inst = { installed: true, path: trusted.path };
        else if (inst.status === undefined) inst = { ...inst, status: trusted.status };
      }
      if (!inst.installed) {
        entry = { tool: adapter.name, status: "SKIPPED", classification: inst.status ?? "binary_missing", findingCount: 0, reason: inst.reason };
      } else {
        const builtConfig = buildAdapterConfig(key, { rootDir: scanRoot, manifest, policiesPathAbs });
        if (builtConfig.configViolation) {
          // N3: fail closed -- never invoke the adapter with (or silently drop) a manifest-derived
          // config value that failed containment; see buildAdapterConfig's own doc comment.
          entry = { tool: adapter.name, status: "ERROR", classification: "manifest_config_invalid", findingCount: 0, reason: builtConfig.configViolation };
        } else {
          const adapterConfig = { ...builtConfig, binaryPath: inst.path, ...(trivyTriggers ? { triggers: trivyTriggers } : {}) };
          const runArgs = { rootDir: scanRoot, config: adapterConfig, timeoutMs, env };
          if (spawnFn) runArgs.spawnFn = spawnFn;
          const rulesBefore = key === "semgrep" ? observeLocalRules(scanRoot, builtConfig.rulesDir) : null;
          const result = await adapter.run(runArgs);
          rawByTool[adapter.name] = result.raw ?? null; // CYB-2E: additive capture (see decl above)
          entry = scannerEntry(adapter, result, fileSha256(inst.path));
          if (isNonEmptyStr(result.version)) entry.toolVersion = result.version.trim();
          entry.ruleSet = describeRuleSet(key, builtConfig, scanRoot); // CGR-10: what really ran, from the config the adapter was handed
          if (key === "semgrep" && (result.status === "PASS" || result.status === "FINDINGS")) {
            semgrepRun = { adapter, config: adapterConfig, findings: result.findings };
          }
          if (key === "trivy" && (result.status === "PASS" || result.status === "FINDINGS")) {
            // C29e T8b: the evidence shows the tool version, what was scanned and every inline ignore (counted, never blocking).
            entry.toolVersion = result.version ?? null;
            entry.triggers = result.triggers ?? null;
            entry.inlineIgnores = Array.isArray(result.inlineIgnores) ? result.inlineIgnores : [];
            trivyRun = { adapter, config: adapterConfig, findings: result.findings };
          }
          if (key === "semgrep") {
            // SEM-F: a degraded-coverage result (warn-level PartialParsing only) is merged onto the
            // entry's existing {subject, exclusions} coverage object, never replacing those keys.
            if (result.coverage) entry.coverage = { ...entry.coverage, ...result.coverage };
            // Explicit unknown: robust descriptor/candidate provenance is unavailable.
            diagnosticRecords.push({
              tool: "semgrep",
              executableSha256: entry.executableSha256,
              rules: rulesBefore,
              child: result.diagnostics ?? { observation: "not-observed" },
            });
          }
          findings.push(...result.findings);
        }
      }
      }
      }
    } catch (err) {
      entry = { tool: adapter.name, status: "ERROR", classification: "scanner_error", findingCount: 0, reason: `adapter threw: ${err.message}` };
    }
    scanners.push(entry);
  }

  // NVA-B-SCANNER: additive, uniform pass over every entry regardless of which code path
  // built it -- see deriveReportStatus()'s own doc comment above.
  for (const entry of scanners) entry.reportStatus = deriveReportStatus(entry);

  const semgrepBaseline = scanRoot
    ? await semgrepBaselineStep({ rootDir, scanRoot, candidate: candidateBefore, remoteName, authority, semgrepRun, blockOn, timeoutMs, env, spawnFn })
    : { schema: SEMGREP_BASELINE_SCHEMA, status: "not-needed" };
  const trivyBaseline = scanRoot
    ? await trivyBaselineStep({ rootDir, scanRoot, authority, trivyRun, blockOn, timeoutMs, env, spawnFn })
    : { schema: TRIVY_BASELINE_SCHEMA, status: "not-needed" };
  const hasErrorClass = scanners.some((s) => s.status === "ERROR");
  // C28e: the one verdict function (lib/semgrep-baseline.mjs); every gate reading exitCode inherits it. C29e T8b: a Trivy finding the
  // baseline names as existing before the feature does not block either (lib/trivy-baseline.mjs).
  const trivyExempt = blockingTrivyFindingFilter(trivyBaseline);
  const hasBlockingFinding = blockingFindings(findings, blockOn, semgrepBaseline).filter(trivyExempt).length > 0;
  const snapshotAfter = scanRoot ? observeCandidate(scanRoot, remoteName) : null;
  const candidateAfter = observeSubject(rootDir);
  const candidateBound = snapshot.ok && sameCandidate(candidateBefore, candidateAfter)
    && sameCandidate(candidateBefore, snapshotAfter);
  const candidateUncertain = candidateBefore.status !== "unavailable" && !candidateBound;
  // C28: a PASS on an unbound/dirty candidate, or from semgrep with zero loaded rules, is not a result (reportStatus "not-run"); status and the exit decision stay as they are.
  markNotRunScans(scanners, { candidateUncertain });
  const candidate = candidateBound ? {
    ...candidateAfter,
    snapshot: { method: snapshot.method, verifiedBeforeAfter: true },
  } : {
    ...candidateBefore,
    snapshot: { method: snapshot.ok ? snapshot.method : null, verifiedBeforeAfter: false },
  };
  const exitFor = (blockingClass) => {
    if (!blockingClass) return 0;
    if (mode === "warn") return 1;
    if (mode === "off") return 0;
    return 2; // "blocking" (default / fail-closed for any unrecognized mode string)
  };
  // The v1 rules (an error, a finding at a blocking severity, an uncertain candidate) stay in force. C72 W2-SEC (C46, PO decision 2026-11-29): the v2 verdict is the
  // exit authority, so a required capability that did not reach an accepted state (required-capability-missing above all) or a plan that could not be built blocks as well.
  const v1ExitCode = exitFor(hasErrorClass || hasBlockingFinding || candidateUncertain);
  let v2Blocking = false;
  try {
    const decided = buildSecurityEvidenceV2({ rootDir, evidence: { candidate, finishedAt: new Date().toISOString() }, v1ExitCode, exitCode: v1ExitCode, scanners, findings, manifest, candidateUncertain, platform, rawByTool });
    v2Blocking = decided.verdict != null && (decided.verdict.verdict.blocking === true || decided.verdict.planFault === true);
  } catch (err) {
    v2Blocking = true; // fail closed: a verdict that could not be decided never reads as green
    process.stderr.write(`security-scan: v2 verdict could not be decided, treated as blocking: ${err?.message ?? err}\n`);
  }
  const exitCode = v1ExitCode === 0 ? exitFor(v2Blocking) : v1ExitCode;
  // Bind policy bytes while the verified detached snapshot still exists.
  // Cleanup deliberately precedes evidence publication, so hashing afterward
  // would silently turn every snapshot-backed digest into null.
  const policy = securityPolicyBinding(authorityRoot, authority, manifest, blockOn, mode);
  const project = resolveProjectName(authorityRoot, authority);
  // C66 TH (T15): no absolute working directory reaches the written evidence (privacy, portability). C72 W2-SEC: the roots and their realpaths are resolved
  // BEFORE the snapshot is removed (a realpath of a removed folder always failed with ENOENT, so a symbolic-link or short-name spelling a scanner printed was never scrubbed).
  const realOf = (p) => { try { return realpathSync(p); } catch { return null; } };
  const pathRoots = [rootDir, scanRoot, snapshot.parent].filter(Boolean);
  const pathRealRoots = pathRoots.map(realOf);
  const cleanup = cleanupCandidateSnapshot(rootDir, snapshot);
  const pathScrub = {
    roots: [...pathRoots, ...pathRealRoots],
    homes: [env?.HOME, env?.USERPROFILE, homedir()],
  };
  const evidenceCore = relativizeEvidencePaths({
    schema: "pipeline.security-evidence.v1",
    project,
    command: "node plugins/pipeline-core/scripts/security-scan.mjs",
    commit: resolveCommit(rootDir),
    candidate,
    finishedAt: new Date().toISOString(),
    thresholds: { block_on: blockOn },
    policy,
    execution: {
      childProcessPreflight,
      projectAuthority: {
        status: authority.status,
        source: authority.status === "ready" ? authority.source : null,
      },
      snapshotCleanup: cleanup,
      semgrepBaseline,
      trivyBaseline,
    },
    scanners,
    findings,
    exitCode,
  }, pathScrub);
  const evidence = { ...evidenceCore, payloadSha256: sha256(canonicalJson(evidenceCore)) };

  const evidenceRoot = evidenceOutDir ?? resolveEvidenceRoot(rootDir);
  const evidenceDir = join(evidenceRoot, "evidence");
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(join(evidenceDir, "security-latest.json"), JSON.stringify(evidence, null, 2) + "\n");

  // -------------------------------------------------------------------------------------------
  // CYB-2E -- the v2 emission. C72 W2-SEC (C46): the v2 verdict is the exit authority and `exitCode` above is already
  // final (decided from this same verdict before the evidence was written); this call writes the envelope and the
  // verdict document with the relativized evidence. Guarded so a write fault degrades to a diagnostic without
  // crashing the run (runSecurityScan's "never throws" contract, on which verify.mjs and guard-push.mjs depend).
  // -------------------------------------------------------------------------------------------
  let evidenceV2 = null;
  let verdictV2 = null;
  try {
    const v2 = buildSecurityEvidenceV2({ rootDir, evidence, v1ExitCode, exitCode, scanners: evidence.scanners, findings: evidence.findings, manifest, candidateUncertain, platform, rawByTool });
    if (v2.emitted && v2.valid) {
      evidenceV2 = v2.envelope;
      verdictV2 = v2.verdict;
      writeFileSync(join(evidenceDir, "security-latest.v2.json"), JSON.stringify(v2.envelope, null, 2) + "\n");
      writeFileSync(join(evidenceDir, "security-latest.v2.verdict.json"), JSON.stringify(v2.verdict, null, 2) + "\n");
    } else if (v2.emitted && !v2.valid) {
      process.stderr.write(`security-scan: v2 envelope failed self-validation, not written: ${JSON.stringify(v2.validationErrors)}\n`);
    } else if (!v2.emitted && v2.verdict) {
      verdictV2 = v2.verdict; // decided and printed, but nothing is written without an envelope
    }
  } catch (err) {
    process.stderr.write(`security-scan: v2 evidence emission skipped (non-fatal, exit code unchanged): ${err?.message ?? err}\n`);
  }

  // C72 W3-CL2 (4b): a scan that wrote no v2 file leaves no older one behind, so the close never reads a stale v2 verdict as green.
  if (evidenceV2 === null) for (const name of ["security-latest.v2.json", "security-latest.v2.verdict.json"]) rmSync(join(evidenceDir, name), { force: true });

  // G13 proposal: separate diagnostic-only storage, never an admission input.
  try {
    const diagnostics = buildScannerDiagnostics(evidence, diagnosticRecords);
    if (publishScannerDiagnostics(evidenceRoot, diagnostics).status !== "published") {
      process.stderr.write("security-scan: diagnostic sidecar unavailable (exit code unchanged)\n");
    }
  } catch {
    process.stderr.write("security-scan: diagnostic sidecar unavailable (exit code unchanged)\n");
  }
  return { evidence, exitCode, evidenceV2, verdictV2 };
}

function statusLabel(status) {
  switch (status) {
    case "PASS":
      return "OK";
    case "FINDINGS":
      return "FINDINGS";
    case "SKIPPED":
      return "SKIPPED";
    case "ERROR":
      return "ERROR";
    default:
      return status;
  }
}

// PO decision 2026-11-10: the refusal names how to get past it.
const REMOTE_AMBIGUOUS_HINT = "several remotes and the current branch pushes to none of them: run git branch --set-upstream-to=<remote>/<branch>, or pass --remote <name>";

export function formatScannerLine(s) {
  const reasonSuffix = s.reason ? ` -- ${s.reason === "remote-ambiguous" ? `${s.reason}: ${REMOTE_AMBIGUOUS_HINT}` : s.reason}` : "";
  const coverageSuffix = s.coverage?.status === "degraded" && Array.isArray(s.coverage.files)
    ? ` -- coverage: degraded (${s.coverage.files.length} files partially parsed)`
    : "";
  // C22B: a discounted finding never disappears silently; the count (not the value) is named on the scanner's own line.
  const discountedSuffix = s.discounted?.findingCount > 0 ? ` -- discounted: ${s.discounted.findingCount} finding(s) in digest fields of generated Pipeline files (${s.discounted.policy})` : "";
  return `${s.tool}: ${statusLabel(s.status)} [${s.classification}] (${s.findingCount} findings)${reasonSuffix}${coverageSuffix}${discountedSuffix}`;
}

/**
 * Summarizes whether enabled scanners actually produced usable results, independently from
 * the configured security policy's exit decision. SKIPPED entries are coverage information,
 * not successful scans; only explicit not-applicable/not-configured skips can be excluded from
 * an otherwise complete scan. This projection never changes `evidence.exitCode`.
 */
export function deriveSummaryVerdict(evidence, { critical = false } = {}) {
  if (evidence?.exitCode === 2) return "BLOCKING";
  if (evidence?.exitCode === 1) return "WARNING";

  const scanners = Array.isArray(evidence?.scanners) ? evidence.scanners : [];
  if (scanners.length === 0) return "NO SCANNERS ENABLED";

  // C28: a PASS marked "not-run" (dirty worktree, zero loaded rules) is not a result: it neither counts as successful nor resolves its scanner.
  const notRun = (scanner) => scanner.status === "PASS" && scanner.reportStatus === "not-run";
  const successful = scanners.filter((scanner) => (scanner.status === "PASS" || scanner.status === "FINDINGS") && !notRun(scanner));
  // Candidate 21h (CGF-05): in a critical calibration a skipped license-check ("not-configured") did not run, so it is not resolved.
  const unresolved = scanners.some((scanner) => {
    if (notRun(scanner)) return true;
    if (scanner.status === "PASS" || scanner.status === "FINDINGS") return false;
    if (scanner.status === "SKIPPED"
      && (scanner.reportStatus === "not-applicable" || (scanner.reportStatus === "not-configured" && !critical))) return false;
    return true;
  });

  if (unresolved) return successful.length > 0 ? "PARTIAL" : "INCOMPLETE";
  if (successful.length === 0) {
    const skipStatuses = scanners.map((scanner) => scanner.reportStatus);
    if (skipStatuses.every((status) => status === "not-applicable")) return "NOT APPLICABLE";
    if (skipStatuses.every((status) => status === "not-configured")) return "NOT CONFIGURED";
    return "NO APPLICABLE CHECKS";
  }
  return "CLEAN";
}

export function printSummary(evidence, critical = false, exceptions = null) {
  for (const s of evidence.scanners) {
    console.log(formatScannerLine(s));
  }
  for (const s of evidence.scanners) {
    if (s.coverage?.status === "degraded" && Array.isArray(s.coverage.files) && s.coverage.files.length > 0) {
      const shown = s.coverage.files.slice(0, 5);
      console.log(`  ${s.tool}: ${s.coverage.files.length} files partially parsed (${shown.join(", ")}${s.coverage.files.length > 5 ? ", ..." : ""})`);
    }
  }
  // Candidate 22 (CGR-10): which rules or rule sets really ran, for each scanner.
  console.log("Rules that ran:");
  for (const line of formatRuleSetLines(evidence.scanners)) console.log(`  ${line}`);
  // C28e (D242): Semgrep findings that existed before the feature are listed and named non-blocking.
  for (const line of formatSemgrepBaselineLines(evidence.execution?.semgrepBaseline)) console.log(line);
  // C29e T8b: the same for Trivy, plus every inline trivy:ignore the scan honoured (counted, never blocking).
  for (const line of formatTrivyBaselineLines(evidence.execution?.trivyBaseline)) console.log(line);
  const trivyEntry = evidence.scanners.find((s) => s?.tool === "trivy");
  if (Array.isArray(trivyEntry?.inlineIgnores) && trivyEntry.inlineIgnores.length > 0) {
    console.log(`Trivy inline ignores honoured: ${trivyEntry.inlineIgnores.length} (listed in the evidence, not blocking)`);
    for (const item of trivyEntry.inlineIgnores.slice(0, 20)) console.log(`  trivy:ignore ${item.rule} ${item.path}:${item.line}`);
  }
  // G20-25: the four-state close status (passed / failed / not executed / not applicable), so a scanner that did not run never
  // reads like a passed scan next to a "policy exit 0". Candidate 21h: a critical calibration reads a skipped license-check as not
  // executed and shows every applied named exception on its line.
  console.log("Security close status:");
  const elements = elementsOfCompletedScan(evidence.scanners, { critical, exceptions });
  for (const line of formatSecurityCloseStatus(elements)) console.log(`  ${line}`);
  // C28: a skipped or partial capability is a WARNING that names the step that would run it; the close refuses only what the project declared mandatory.
  for (const line of securityCloseWarnings(elements)) console.log(`  ${line}`);
  const verdict = deriveSummaryVerdict(evidence, { critical });
  const policyNote = evidence.exitCode === 0 && verdict !== "CLEAN" ? ` (policy exit ${evidence.exitCode})` : "";
  if (evidence.candidate?.destination === "local-only") {
    console.log("destination: local-only");
    console.log("Security evidence for a local-only repository cannot be used for a push; configure a remote and rerun the scan.");
  }
  const dirtyHint = dirtyWorkingTreeHint(evidence); if (dirtyHint !== null) console.log(dirtyHint);
  console.log(`\nVerdict: ${verdict}${policyNote} (thresholds: ${evidence.thresholds.block_on.join(", ")}) -> exit ${evidence.exitCode}`);
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

/**
 * C29 (Codex run 3, C2): the secret check of the close's own generated files BEFORE the close's irreversible state
 * transition. The full scan runs only on the frozen candidate after the close commit, so a finding in a generated
 * close artifact (a briefing copy in the audit bundle) used to surface after the state and the acceptance were written.
 * This scans exactly the changed and untracked files under specs/<feature>/ and audit-bundles/<feature>/ (a copy
 * under scratch/, with the root .gitleaksignore, so the reviewed ignore route applies unchanged) with the gitleaks
 * adapter, and decides blocking the way the full scan does: a finding at a block_on severity or a scanner ERROR
 * blocks unless the security gate mode is warn or off; a missing scanner is coverage (SKIPPED), not blocking.
 * Output carries path, rule and line only, never a matched value.
 */
export async function scanClosePostimages({ rootDir, featureId, env = process.env, spawnFn, platform = process.platform, timeoutMs = DEFAULT_TIMEOUT_MS, gitStatusFn, assessTrustedExecutablePath: assessTrusted = assessTrustedExecutablePath } = {}) {
  const root = resolve(rootDir);
  const authority = resolveProjectAuthorityPaths({ rootDir: root });
  const authorityBlocked = new Set(["mixed", "invalid"]).has(authority.status);
  const manifest = authorityBlocked ? null : loadManifestSafe(root, authority.status === "ready" ? { manifestRelPath: authority.manifest } : undefined);
  const mode = resolveSecurityGateMode(manifest);
  const blocks = mode !== "warn" && mode !== "off";
  const blockOn = resolveBlockOn(manifest);
  const base = { schema: "pipeline.close-postimage-scan.v1", featureId, mode };
  if (!/^[A-Za-z0-9._-]{1,128}$/u.test(featureId ?? "")) return { ...base, status: "error", blocking: true, reason: "feature id is missing or invalid", scanned: 0, findings: [] };
  if (authorityBlocked) return { ...base, status: "error", blocking: blocks, reason: `project authority is ${authority.status}`, scanned: 0, findings: [] };
  const status = (gitStatusFn ?? ((args) => spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false })))(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", `specs/${featureId}`, `audit-bundles/${featureId}`]);
  if (status?.status !== 0) return { ...base, status: "error", blocking: blocks, reason: "git status of the close outputs could not be read", scanned: 0, findings: [] };
  const tokens = String(status.stdout ?? "").split("\0").filter((token) => token !== "");
  const files = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const code = tokens[index].slice(0, 2);
    if (!code.includes("D")) files.push(tokens[index].slice(3));
    if (/[RC]/u.test(code)) index += 1;
  }
  const scanned = [...new Set(files)].sort();
  if (!isScannerEnabled(manifest, "gitleaks")) return { ...base, status: "not-enabled", blocking: false, scanned: scanned.length, findings: [] };
  if (scanned.length === 0) return { ...base, status: "nothing-to-scan", blocking: false, scanned: 0, findings: [] };
  let inst = gitleaksAdapter.isInstalled(env);
  if (inst.installed) {
    const assessed = assessTrusted(inst.path, { platform });
    inst = assessed.ok ? { installed: true, path: assessed.path } : { installed: false, status: assessed.status };
  }
  if (!inst.installed && typeof env?.HOME === "string" && env.HOME.length > 0) {
    const trusted = resolveTrustedSystemExecutable("gitleaks", { platform, homeDir: env.HOME });
    if (trusted.ok) inst = { installed: true, path: trusted.path };
  }
  if (!inst.installed) return { ...base, status: "scanner-missing", blocking: false, scanned: scanned.length, findings: [] };
  mkdirSync(join(root, "scratch"), { recursive: true });
  const copy = mkdtempSync(join(root, "scratch", "close-postimage-scan-"));
  try {
    for (const relativePath of [...scanned, ".gitleaksignore"]) {
      const source = join(root, relativePath);
      if (!existsSync(source) || !statSync(source).isFile()) continue;
      const target = join(copy, relativePath);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(source));
    }
    const runArgs = { rootDir: copy, config: { binaryPath: inst.path }, timeoutMs, env };
    if (spawnFn) runArgs.spawnFn = spawnFn;
    const result = await gitleaksAdapter.run(runArgs);
    if (result.status === "ERROR") return { ...base, status: "error", blocking: blocks, reason: String(result.reason ?? "gitleaks error").slice(0, 300), scanned: scanned.length, findings: [] };
    const retained = Array.isArray(result.findings) ? result.findings : [];
    const findings = retained.map((finding) => ({ rule: finding.rule, path: finding.path, line: finding.line }));
    const blocking = blocks && blockingFindings(retained, blockOn).length > 0;
    return { ...base, status: findings.length > 0 ? "findings" : "pass", blocking, scanned: scanned.length, findings };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

/**
 * B23 (C72): the findings at medium or above that still need a triage receipt, as printed lines (empty when none, or when no scan evidence is readable).
 * Without it the pending triage first appeared as ONESHOT-SECURITY-TRIAGE-PENDING at the close, after the Critic round. Never throws.
 */
export function formatPendingTriageLines(root) {
  let pending = [];
  try { pending = untriagedFindings(root); } catch { return []; }
  if (pending.length === 0) return [];
  const limit = triageLimitSentence(root); // C73 S5a: the acceptance limit is named before the first receipt, not when the close hits it
  return [`Security triage pending: ${pending.length} finding(s) at medium or above need a receipt before the close (otherwise the close stops with ONESHOT-SECURITY-TRIAGE-PENDING):`,
    ...(limit === null ? [] : [`  ${limit}`]),
    ...pending.slice(0, 20).map((entry) => `  ${entry.id} ${entry.tool} ${entry.severity} ${entry.rule} ${entry.path ?? "?"}${entry.line ? `:${entry.line}` : ""}`),
    ...(pending.length > 20 ? [`  ... and ${pending.length - 20} more`] : []),
    "  record each with: node <plugin-root>/scripts/security-scan.mjs --record-triage <id> [<id> ...] --decision accepted-with-reason|fixed --reason <text> (several ids share one decision and reason)",
    ...(pending.length > 1 ? ["  or, with ONE REASON PER FINDING in one call: write scratch/triage.json as [{\"id\":\"<id>\",\"decision\":\"accepted-with-reason|fixed\",\"reason\":\"<text>\"}, ...] and run: node <plugin-root>/scripts/security-scan.mjs --record-triage-file scratch/triage.json (one bad entry refuses the whole list and names it)"] : [])];
}

function parseArgs(argv) {
  const opts = { root: process.cwd(), timeoutMs: DEFAULT_TIMEOUT_MS };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--root") {
      opts.root = argv[++i];
    } else if (a === "--timeout-ms") {
      opts.timeoutMs = Number(argv[++i]);
    } else if (a === "--scan-mode") {
      opts.scanMode = argv[++i];
      if (opts.scanMode !== "snapshot" && opts.scanMode !== "shared-tree") {
        throw new Error(`--scan-mode must be "snapshot" or "shared-tree", got: ${opts.scanMode}`);
      }
    } else if (a === "--out-dir") {
      opts.outDir = argv[++i];
      if (!opts.outDir || opts.outDir.startsWith("-")) throw new Error("--out-dir requires a directory under scratch/");
    } else if (a === "--close-postimages") {
      opts.closePostimages = argv[++i];
      if (!opts.closePostimages || opts.closePostimages.startsWith("-")) throw new Error("--close-postimages requires the feature id");
    } else if (a === "--remote") {
      opts.remoteName = argv[++i];
      if (!opts.remoteName || opts.remoteName.startsWith("-")) throw new Error("--remote requires a configured remote name");
    } else if (a === "--record-triage") {
      // C68 D6 (A14/X7): the sanctioned writer of a triage receipt (lib/security-triage-receipt.mjs); the value check is the writer's own, typed. C73 S5a: one or more ids (the flag may repeat), one decision and reason.
      const ids = []; while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) ids.push(argv[++i]);
      if (ids.length === 0) throw new Error("--record-triage needs at least one finding id");
      opts.recordTriage = [...(opts.recordTriage ?? []), ...ids];
    } else if (a === "--record-triage-file") {
      opts.recordTriageFile = argv[++i] ?? ""; // C75 K (R-13): a list with one decision and reason per finding (the lib reads and checks the file)
    } else if (a === "--decision" || a === "--reason") {
      opts[a.slice(2)] = argv[++i] ?? "";
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  if (opts.recordTriageFile !== undefined && (opts.recordTriage !== undefined || opts.decision !== undefined || opts.reason !== undefined)) throw new Error("--record-triage-file carries its own decision and reason per finding; it takes no --record-triage, --decision or --reason");
  if ((opts.recordTriage !== undefined) !== (opts.decision !== undefined) || (opts.recordTriage !== undefined) !== (opts.reason !== undefined)) {
    throw new Error("--record-triage <finding-id> [<finding-id> ...] needs --decision accepted-with-reason|fixed and --reason <text>, all three together");
  }
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) {
    throw new Error(`--timeout-ms must be a positive number, got: ${opts.timeoutMs}`);
  }
  return opts;
}

export const SECURITY_SCAN_HELP = `Usage: security-scan.mjs [--root <dir>] [--timeout-ms <ms>] [--scan-mode snapshot|shared-tree] [--out-dir scratch/<dir>] [--remote <name>]
       security-scan.mjs --close-postimages <feature-id> [--root <dir>] [--timeout-ms <ms>]
       security-scan.mjs --record-triage <finding-id> [<finding-id> ...] --decision accepted-with-reason|fixed --reason <text> [--root <dir>]
       security-scan.mjs --record-triage-file scratch/<list>.json [--root <dir>]   (JSON array of {"id","decision","reason"}: one reason per finding)
       security-scan.mjs --help | -h

Runs the configured security scanners (gitleaks, osv-scanner, semgrep, license-check, trivy) against a clean candidate snapshot
and writes pipeline.security-evidence.v1/v2 records under evidence/ (or under --out-dir inside scratch/ for dry-runs).
Exit 0 = CLEAN, 1 = warnings/non-blocking, 2 = BLOCKING or usage error.
`;

export async function main(argv = process.argv.slice(2)) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    process.stdout.write(SECURITY_SCAN_HELP);
    process.exitCode = 0;
    return;
  }
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`error: ${err.message}\n`);
    process.exitCode = 1;
    return;
  }

  const rootDir = resolve(opts.root);
  if (!existsSync(rootDir)) {
    process.stderr.write(`error: --root path does not exist: ${rootDir}\n`);
    process.exitCode = 1;
    return;
  }

  if (opts.recordTriage !== undefined || opts.recordTriageFile !== undefined) {
    // C68 D6 (A14/X7): records the triage receipt of one medium finding named by the current evidence; runs no scan and writes no evidence.
    try {
      const receipts = opts.recordTriageFile !== undefined ? recordTriageList({ root: rootDir, entries: readTriageBatchFile(rootDir, opts.recordTriageFile) }) : recordTriageReceipts({ root: rootDir, findingIds: opts.recordTriage, decision: opts.decision, reason: opts.reason });
      for (const receipt of receipts) process.stdout.write(`${JSON.stringify(receipt)}\n`);
      const limit = receipts.some((receipt) => receipt.decision === "accepted-with-reason") ? triageLimitExceededSentence(rootDir) : null; // C73 S5a: a receipt past the acceptance limit is recorded, and the limit is named at once
      if (limit !== null) process.stderr.write(`warning: ${limit}\n`);
      if (receipts.some((receipt) => receipt.decision === "accepted-with-reason")) process.stderr.write("note: an accepted-with-reason receipt is only your proposal; the PO decides it in the signed acceptance of the close, which lists it (C75 AB).\n"); // PO tile 2026-12-03
      process.exitCode = 0;
    } catch (error) {
      process.stderr.write(`error: ${error?.code ?? "TRIAGE-ERROR"}: ${error?.message ?? error}\n`);
      process.exitCode = 2;
    }
    return;
  }

  if (opts.closePostimages !== undefined) {
    // C29 (C2): one JSON line; exit 2 when the close must stop before its state transition, else 0. Writes no evidence file.
    const scan = await scanClosePostimages({ rootDir, featureId: opts.closePostimages, timeoutMs: opts.timeoutMs });
    process.stdout.write(`${JSON.stringify(scan)}\n`);
    process.exitCode = scan.blocking ? 2 : 0;
    return;
  }

  let outDir = null;
  if (opts.outDir !== undefined) {
    // An analysis run: lexically strictly beneath <root>/scratch/ (no "..", no absolute escape); refused before anything is written.
    const scratchRoot = join(rootDir, "scratch");
    outDir = resolve(rootDir, opts.outDir);
    if (!outDir.startsWith(scratchRoot + sep)) {
      process.stderr.write(`error: --out-dir must be a directory under scratch/ of the root (${scratchRoot}); got: ${opts.outDir}. `
        + "Omit --out-dir to write the delivery evidence to evidence/.\n");
      process.exitCode = 1;
      return;
    }
  }

  const { evidence, exitCode, evidenceV2, verdictV2 } = await runSecurityScan({
    rootDir,
    timeoutMs: opts.timeoutMs,
    remoteName: opts.remoteName ?? null,
    ...(opts.scanMode ? { scanMode: opts.scanMode } : {}),
    ...(outDir ? { evidenceOutDir: outDir } : {}),
  });
  const critical = isCriticalStakes(readCalibrationStakes(rootDir));
  printSummary(evidence, critical, critical ? readScannerExceptions(rootDir) : null);
  const evidenceBase = outDir ?? rootDir;
  console.log(`Evidence written: ${join(evidenceBase, "evidence", "security-latest.json")}`);
  if (evidenceV2) console.log(`v2 evidence written: ${join(evidenceBase, "evidence", "security-latest.v2.json")}`);
  if (verdictV2) {
    const b = verdictV2?.verdict;
    console.log(`v2 plan source: ${verdictV2?.plan?.source} -- ${verdictV2?.plan?.sourceNote}`);
    for (const line of formatV2CoverageLines(verdictV2)) console.log(line);
    const coverageLine = formatSecurityCoverageLine(verdictV2);
    if (coverageLine !== null) console.log(coverageLine);
    console.log(
      `v2 policy-complete verdict (exit authority, exit ${exitCode}): ` +
        `${b?.blocking || verdictV2?.planFault ? "BLOCKING" : "clean"} (${b?.offendingCapabilities?.length ?? 0} offending required capabilities${verdictV2?.planFault ? "; the capability plan could not be built" : ""})`,
    );
  }
  // B23 (C72): a pending security triage is named by every scan, so it is known long before the close. The analysis run (--out-dir) writes no delivery evidence.
  if (outDir === null) for (const line of formatPendingTriageLines(rootDir)) console.log(line);
  process.exitCode = exitCode;
}

const isDirectRun = (() => {
  try {
    return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  main();
}
