#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadManifestSafe } from "../lib/manifest.mjs";
import { buildScannerDiagnostics, observeLocalRules } from "../lib/security-scanner-diagnostics.mjs";
import { publishScannerDiagnostics } from "../lib/security-scanner-diagnostics-publication.mjs";
import { resolveProjectAuthorityPaths } from "../lib/project-authority.mjs";
import { resolveSecurityGateMode } from "../lib/security-completeness-gate.mjs";
import { deriveReportStatus, elementsOfCompletedScan, formatSecurityCloseStatus, isCriticalStakes, markNotRunScans, readCalibrationStakes, readScannerExceptions, securityCloseWarnings } from "../lib/security-close-status.mjs";
import { blockingFindings, formatSemgrepBaselineLines, SEMGREP_BASELINE_SCHEMA } from "../lib/semgrep-baseline.mjs";
import { assessTrustedExecutablePath, resolveTrustedSystemExecutable } from "./tool-identity.mjs";
import * as gitleaksAdapter from "./security-adapters/gitleaks.mjs";
import * as trivyAdapter from "./security-adapters/trivy.mjs";
import { blockingTrivyFindingFilter, formatTrivyBaselineLines, TRIVY_BASELINE_SCHEMA } from "../lib/trivy-baseline.mjs";
import { evaluateAllCapabilities, aggregateVerdict, projectRunOutcomeToControlResult, validateSecurityEvidenceV2, SECURITY_EVIDENCE_V2_SCHEMA } from "../lib/security-evidence-evaluator.mjs";
import { DEFAULT_TIMEOUT_MS, MAX_RULE_IDS, RULE_ID_LINE, SCANNER_DEFS, canonicalJson, cleanupCandidateSnapshot, describePlanSource, fileSha256, formatRuleSetLines, isNonEmptyStr, isScannerEnabled, listRuleFiles, materializeCandidate, observeCandidate, observedApplicabilityInputs, resolveBlockOn, resolveCommit, resolveContainedPath, resolveEvidenceRoot, resolveGovernancePoliciesPath, resolveProjectName, rulePackRefFor, runChildProcessPreflight, sameCandidate, scannerEntry, securityPolicyBinding, semgrepBaselineStep, sha256, sourceCapabilityPlan, toV2Finding, trivyBaselineStep, v2Coverage } from "../lib/security-scan-cli-support.mjs";

export { describePlanSource, formatRuleSetLines, resolveEvidenceRoot, runChildProcessPreflight, sameCandidate } from "../lib/security-scan-cli-support.mjs";

// NVA-B-SCANNER: plugin-shipped defaults, resolved relative to THIS file's own on-disk
// location (never rootDir -- a candidate tree must never supply its own scanner-config
// override, same principle resolveContainedPath already enforces for a manifest-declared
// rules_dir). `buildAdapterConfig()` below falls back to these ONLY when the project itself
// configures/ships nothing of its own -- see that function's doc comment for the exact
// precedence and the measured defect (2026-08-28) this closes: semgrep's own "auto" fallback
// needs registry/metrics network access and errors outright under the fixed
// `SEMGREP_SEND_METRICS=off` every adapter invocation sets, and a bare consumer project has no
// `governance/examples/policies/license-allowlist.json` at all (that path exists only in the
// Pipeline's own repository).
const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));

const DEFAULT_SEMGREP_RULES_PATH = join(PLUGIN_ROOT, "security", "semgrep", "pipeline.yml");

const DEFAULT_LICENSE_ALLOWLIST_PATH = join(PLUGIN_ROOT, "config", "security", "license-allowlist.default.json");

/**
 * Builds the per-adapter `config` object for one scanner key (paths already absolute). A
 * `configViolation` field (N3) marks a manifest-derived value that failed a containment check --
 * the caller must treat this as a fail-closed adapter-level ERROR (see the runner loop below)
 * rather than passing the rejected value through, or silently falling back to the adapter's own
 * default: an out-of-root path supplied by the (potentially untrusted) candidate manifest is
 * itself suspicious and this codebase's existing convention is to surface a config/environment
 * problem loudly (mirrors the `candidate_snapshot`/`execution_environment` pre-adapter ERROR
 * entries already produced earlier in this same runner loop for other config/environment-shape
 * problems -- see `runSecurityScan`'s own header/EXIT-CODE POLICY note: "never silently treated
 * as clean") rather than quietly substituting "auto" and continuing as if nothing happened.
 */
function buildAdapterConfig(key, { rootDir, manifest, policiesPathAbs }) {
  if (key === "semgrep") {
    const rulesDirRel = manifest?.security?.scanners?.semgrep?.rules_dir;
    if (typeof rulesDirRel !== "string") {
      // NVA-B-SCANNER: no project-configured rules_dir -- fall back to the plugin-shipped
      // default ruleset (see PLUGIN_ROOT/DEFAULT_SEMGREP_RULES_PATH doc comment above) rather
      // than leaving `rulesDir` undefined, which sends the semgrep adapter down its own
      // "auto" path (semgrep's built-in registry mode). "auto" was MEASURED to fail outright
      // under this codebase's fixed `SEMGREP_SEND_METRICS=off` scan env: "Cannot create auto
      // config when metrics are off." A project that configures nothing of its own must still
      // get a working, offline scan rather than a guaranteed ERROR.
      return { rulesDir: DEFAULT_SEMGREP_RULES_PATH, rulesDirSource: "plugin-default" };
    }
    const contained = resolveContainedPath(rootDir, rulesDirRel);
    if (contained === null) {
      return {
        rulesDir: undefined,
        configViolation: `security.scanners.semgrep.rules_dir ("${rulesDirRel}") resolves outside rootDir; refusing to pass an out-of-root path to the semgrep adapter`,
      };
    }
    return { rulesDir: contained, rulesDirSource: "project" };
  }
  if (key === "license-check") {
    // No manifest-driven override for declaredPath -- see header comment for why (schema
    // has no slot for it without risking the whole manifest collapsing to invalid/null).
    const projectAllowlistPath = join(policiesPathAbs, "license-allowlist.json");
    // NVA-B-SCANNER: prefer the project's own allowlist; fall back to the plugin-shipped
    // default (DEFAULT_LICENSE_ALLOWLIST_PATH, see doc comment above) ONLY when the project
    // ships none at all -- the same "prefer project, plugin-default as a floor" precedence
    // semgrep's rules_dir fallback just above uses, deliberately: the measured defect this
    // closes was gitleaks and semgrep each resolving their fallback config from a DIFFERENT
    // kind of path (one plugin-anchored, one project-anchored), which is what made the gate
    // impossible to satisfy consistently. A project that ships its own file always wins.
    const usesProjectAllowlist = existsSync(projectAllowlistPath);
    return {
      allowlistPath: usesProjectAllowlist ? projectAllowlistPath : DEFAULT_LICENSE_ALLOWLIST_PATH,
      allowlistPathSource: usesProjectAllowlist ? "project" : "plugin-default",
      declaredPath: join(rootDir, "third-party-licenses.json"),
    };
  }
  return {};
}

function pluginRef(absPath) {
  return `plugin:${relative(PLUGIN_ROOT, absPath).split(sep).join("/")}`;
}

function describeRuleSet(key, builtConfig, scanRoot) {
  if (key === "gitleaks") {
    const path = gitleaksAdapter.resolveGitleaksConfigPath();
    const description = "extends the gitleaks built-in default ruleset (rule ids are the tool's own and are not listed here)";
    if (path === null) return { source: "none", ref: null, sha256: null, description: "no gitleaks config could be resolved" };
    const shipped = path.startsWith(PLUGIN_ROOT);
    return { source: shipped ? "plugin-default" : "pipeline-repo", ref: shipped ? pluginRef(path) : ".gitleaks.toml", sha256: fileSha256(path), description };
  }
  if (key === "semgrep") {
    const rulesDir = builtConfig.rulesDir;
    if (typeof rulesDir !== "string") return { source: "registry-auto", ref: "auto", sha256: null, description: "semgrep registry mode; no local rule file was passed" };
    const files = listRuleFiles(rulesDir);
    const ids = [];
    for (const file of files) {
      let text = "";
      try { text = readFileSync(file, "utf8"); } catch { /* an unreadable rule file lists no ids */ }
      for (const match of text.matchAll(RULE_ID_LINE)) ids.push(match[1]);
    }
    const unique = [...new Set(ids)];
    const shipped = builtConfig.rulesDirSource === "plugin-default";
    const digests = files.map((file) => `${relative(rulesDir, file).split(sep).join("/")}\0${fileSha256(file)}`);
    return {
      source: builtConfig.rulesDirSource ?? "project",
      ref: shipped ? pluginRef(rulesDir) : relative(scanRoot, rulesDir).split(sep).join("/") || ".",
      sha256: files.length === 0 ? null : (files.length === 1 ? fileSha256(files[0]) : sha256(digests.join("\n"))),
      ruleIds: unique.slice(0, MAX_RULE_IDS),
      ruleCount: unique.length,
      description: files.length === 0 ? "the configured rules path holds no rule file" : `${files.length} rule file${files.length === 1 ? "" : "s"}`,
    };
  }
  if (key === "osv-scanner") {
    return { source: "builtin", ref: "osv-scanner:auto-detect", sha256: null, description: "the osv.dev advisory database matched against the lockfiles and manifests found in the candidate tree; there is no rule file" };
  }
  if (key === "trivy") {
    return { source: "builtin", ref: "trivy:embedded-checks", sha256: null, description: "the misconfiguration checks embedded in the trivy binary (offline, no check download; a candidate trivy.yaml or .trivyignore is not read)" };
  }
  const shipped = builtConfig.allowlistPathSource === "plugin-default";
  return {
    source: builtConfig.allowlistPathSource ?? "project",
    ref: shipped ? pluginRef(builtConfig.allowlistPath) : relative(scanRoot, builtConfig.allowlistPath).split(sep).join("/"),
    sha256: fileSha256(builtConfig.allowlistPath),
    description: "the licence allowlist the declared licences are checked against",
  };
}

/** Builds one CLOSED, `validateCapabilityRecord`-passing per-capability record. */
function v2CapabilityRecord(entry, capabilityId, rulePackRef, allFindings, snapshotAt) {
  return {
    capabilityId,
    tool: { name: entry.tool, version: null },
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
 * identity fields would be absent) or no capability-kind scanner ran (a valid envelope needs
 * >= 1 capability record).
 */
function buildSecurityEvidenceV2({ rootDir, evidence, exitCode, scanners, findings, manifest, candidateUncertain, platform, rawByTool }) {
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
  if (capabilityDefs.length === 0) {
    return { emitted: false, reason: "no capability-kind scanner attempted; a valid v2 envelope requires >= 1 capability record" };
  }

  const snapshotAt = evidence.finishedAt;
  const { plan, source: planSource, resolvedPolicyDigest } = sourceCapabilityPlan(
    rootDir,
    capabilityDefs.map((d) => d.contract.capabilityId),
    observedApplicabilityInputs(capabilityDefs),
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
  const validation = validateSecurityEvidenceV2(envelope);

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

  const verdictDoc = {
    schema: "pipeline.security-verdict.v2",
    producedFrom: SECURITY_EVIDENCE_V2_SCHEMA,
    exitAuthority: "v1-blocking-logic",
    note: "CYB-2E Option B (D9): this policy-complete v2 verdict is evidence/reporting only and does NOT govern the process exit code this wave; the exit-authority switch to the v2 verdict is CYB-2F.",
    v1ExitCode: exitCode,
    plan: { required: plan.required, optional: plan.optional, planDigest: plan.planDigest, source: planSource, sourceNote: describePlanSource(planSource), resolvedPolicyDigest },
    capabilityOutcomes,
    verdict,
    controls,
  };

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
  const blockingClass = hasErrorClass || hasBlockingFinding || candidateUncertain;

  let exitCode;
  if (!blockingClass) {
    exitCode = 0;
  } else if (mode === "warn") {
    exitCode = 1;
  } else if (mode === "off") {
    exitCode = 0;
  } else {
    exitCode = 2; // "blocking" (default / fail-closed for any unrecognized mode string)
  }

  const candidate = candidateBound ? {
    ...candidateAfter,
    snapshot: { method: snapshot.method, verifiedBeforeAfter: true },
  } : {
    ...candidateBefore,
    snapshot: { method: snapshot.ok ? snapshot.method : null, verifiedBeforeAfter: false },
  };
  // Bind policy bytes while the verified detached snapshot still exists.
  // Cleanup deliberately precedes evidence publication, so hashing afterward
  // would silently turn every snapshot-backed digest into null.
  const policy = securityPolicyBinding(authorityRoot, authority, manifest, blockOn, mode);
  const project = resolveProjectName(authorityRoot, authority);
  const cleanup = cleanupCandidateSnapshot(rootDir, snapshot);
  const evidenceCore = {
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
  };
  const evidence = { ...evidenceCore, payloadSha256: sha256(canonicalJson(evidenceCore)) };

  const evidenceRoot = evidenceOutDir ?? resolveEvidenceRoot(rootDir);
  const evidenceDir = join(evidenceRoot, "evidence");
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(join(evidenceDir, "security-latest.json"), JSON.stringify(evidence, null, 2) + "\n");

  // -------------------------------------------------------------------------------------------
  // CYB-2E -- additive, EXIT-NEUTRAL v2 emission. `exitCode` above is already final and is NOT
  // reassigned anywhere below. The v2 policy-complete verdict is recorded for REPORTING ONLY
  // (Option B / D9). Guarded so any v2 fault degrades to a diagnostic without moving the exit
  // code or crashing the run (runSecurityScan's "never throws" contract, on which verify.mjs
  // and guard-push.mjs depend).
  // -------------------------------------------------------------------------------------------
  let evidenceV2 = null;
  let verdictV2 = null;
  try {
    const v2 = buildSecurityEvidenceV2({ rootDir, evidence, exitCode, scanners, findings, manifest, candidateUncertain, platform, rawByTool });
    if (v2.emitted && v2.valid) {
      evidenceV2 = v2.envelope;
      verdictV2 = v2.verdict;
      writeFileSync(join(evidenceDir, "security-latest.v2.json"), JSON.stringify(v2.envelope, null, 2) + "\n");
      writeFileSync(join(evidenceDir, "security-latest.v2.verdict.json"), JSON.stringify(v2.verdict, null, 2) + "\n");
    } else if (v2.emitted && !v2.valid) {
      process.stderr.write(`security-scan: v2 envelope failed self-validation, not written: ${JSON.stringify(v2.validationErrors)}\n`);
    }
  } catch (err) {
    process.stderr.write(`security-scan: v2 evidence emission skipped (non-fatal, exit code unchanged): ${err?.message ?? err}\n`);
  }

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

function printSummary(evidence, critical = false, exceptions = null) {
  for (const s of evidence.scanners) {
    console.log(formatScannerLine(s));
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
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) {
    throw new Error(`--timeout-ms must be a positive number, got: ${opts.timeoutMs}`);
  }
  return opts;
}

export async function main(argv = process.argv.slice(2)) {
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
  if (evidenceV2) {
    console.log(`v2 evidence written: ${join(evidenceBase, "evidence", "security-latest.v2.json")}`);
    const b = verdictV2?.verdict;
    console.log(`v2 plan source: ${verdictV2?.plan?.source} -- ${verdictV2?.plan?.sourceNote}`);
    console.log(
      `v2 policy-complete verdict (reporting-only, does NOT affect exit ${exitCode}): ` +
        `${b?.blocking ? "BLOCKING" : "clean"} (${b?.offendingCapabilities?.length ?? 0} offending required capabilities)`,
    );
  }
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
