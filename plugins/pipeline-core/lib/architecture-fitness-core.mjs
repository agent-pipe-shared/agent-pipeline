// SPDX-License-Identifier: SUL-1.0
/**
 * Architecture fitness, part 2 of 2: the evaluators of property classes 8 to 10, the deterministic-pass and anti-fragmentation rules, the
 * fitness-model qualification, the size budgets and evaluateArchitectureFitness, moved here byte-identically from scripts/architecture-fitness.mjs (candidate 33, layering slice C33-L3AR3) so that lib files no longer import the script; the script imports from the two parts, re-exports every name it exported before and keeps the CLI.
 * Part 1 is architecture-fitness-evaluators.mjs; this file imports it and is imported by no part of it (no cycle).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadMapBundle, pathMatchesPattern, resolveModuleForPath } from "./architecture-module-inventory.mjs";
import { isMisleadingTinyModuleOptimization, compareRemedies } from "./architecture-remedy.mjs";
import { adoptionSnapshot } from "./architecture-adoption-authority.mjs";
import { resolveAdoptionState } from "./architecture-adoption-state.mjs";
import { DEFAULT_ROOT, loadBaseline } from "./architecture-fitness-baseline.mjs";
import {
  OUTCOME_PASS,
  OUTCOME_FINDING,
  OUTCOME_UNAVAILABLE,
  OUTCOME_UNSUPPORTED,
  OUTCOME_UNKNOWN,
  OUTCOME_EXCEPTED,
  SCHEMA_FITNESS_EVIDENCE,
  loadFitnessModel,
  applyRatchet,
  evaluateModuleIdentityOwnership,
  evaluateContractPresenceFreshness,
  evaluateDependencyDirectionCycles,
  evaluateBoundaryCrossing,
  evaluateAuthorityEffectOwnership,
  evaluateVerificationLocality,
  evaluateNavigationCurrency
} from "./architecture-fitness-evaluators.mjs";

/**
 * Checks whether two surfaces or paths intersect.
 */
function surfacesOverlap(p1, p2) {
  if (p1 === p2) return true;
  const b1 = p1.replace(/\/\*\*?$/, "");
  const b2 = p2.replace(/\/\*\*?$/, "");
  return b1 === b2 || b1.startsWith(b2 + "/") || b2.startsWith(b1 + "/") || b1.startsWith(b2) || b2.startsWith(b1);
}

/**
 * Class 8: Parallel Work & Write-Surface Overlap
 */
export function evaluateParallelOverlap({ concurrentDispatches = [] }) {
  const violations = [];

  if (Array.isArray(concurrentDispatches) && concurrentDispatches.length > 1) {
    for (let i = 0; i < concurrentDispatches.length; i++) {
      for (let j = i + 1; j < concurrentDispatches.length; j++) {
        const d1 = concurrentDispatches[i];
        const d2 = concurrentDispatches[j];
        const s1 = d1.writeSurface || [];
        const s2 = d2.writeSurface || [];

        const overlap = s1.filter((path1) =>
          s2.some((path2) => surfacesOverlap(path1, path2))
        );

        if (overlap.length > 0) {
          violations.push({
            ruleId: "parallel-write-overlap",
            module: "dispatch",
            target: overlap.join(", "),
            details: `Dispatches "${d1.taskId || i}" and "${d2.taskId || j}" overlap on write surface: ${overlap.join(", ")}`
          });
        }
      }
    }
  }

  if (violations.length > 0) {
    return {
      classId: 8,
      propertyId: "parallel-overlap",
      outcome: OUTCOME_FINDING,
      details: `${violations.length} parallel write-surface overlap(s) detected across concurrent dispatches`,
      violations,
      evidence: { violations }
    };
  }

  return {
    classId: 8,
    propertyId: "parallel-overlap",
    outcome: OUTCOME_PASS,
    details: "No write-surface intersection detected across concurrently dispatched packages.",
    violations: [],
    evidence: { concurrentCount: concurrentDispatches.length }
  };
}

/**
 * C68 D8 A13: the verdict of `architecture-fitness.mjs --check`. A pass and an excepted pass stay passes. A greenfield project has no history for the two
 * classes that need one (9 profile drift, 10 calibrated friction thresholds), so an evaluation whose ONLY non-passing outcomes are those two classes
 * unavailable is `pass-with-unavailable` (exit 0, the unavailable classes named). A finding, an unmeasured class 1 to 8, an unknown or an unsupported class,
 * or no result at all is never a pass: a measured failure keeps its non-zero exit.
 */
export const FITNESS_CHECK_PASS_WITH_UNAVAILABLE = "pass-with-unavailable";
export function fitnessCheckVerdict(result) {
  const status = result?.overallStatus;
  if (status === OUTCOME_PASS || status === OUTCOME_EXCEPTED) return { pass: true, label: status, unavailable: [] };
  const summary = result?.summary ?? {};
  if (status === OUTCOME_UNAVAILABLE && Array.isArray(result.outcomes) && (summary.findingCount ?? 1) === 0
    && (summary.unknownCount ?? 1) === 0 && (summary.unsupportedCount ?? 1) === 0) {
    const unavailable = result.outcomes.filter((entry) => entry.outcome === OUTCOME_UNAVAILABLE);
    if (unavailable.length > 0 && unavailable.every((entry) => entry.classId === 9 || entry.classId === 10)) {
      return { pass: true, label: FITNESS_CHECK_PASS_WITH_UNAVAILABLE, unavailable: unavailable.map((entry) => ({ classId: entry.classId, propertyId: entry.propertyId, details: entry.details })) };
    }
  }
  return { pass: false, label: typeof status === "string" ? status : "unknown", unavailable: [] };
}

function isSafeRepoRelativePath(relPath) {
  return typeof relPath === "string"
    && relPath.length > 0
    && !/[\\:\x00-\x1f*?]/u.test(relPath)
    && !relPath.startsWith("/")
    && relPath.split("/").every((part) => part && part !== "." && part !== "..");
}

function readSafeRegularFileBytes(rootDir, relPath) {
  if (!isSafeRepoRelativePath(relPath)) return null;
  const resolvedRoot = path.resolve(rootDir);
  try {
    if (fs.lstatSync(resolvedRoot).isSymbolicLink()) return null;
  } catch {
    return null;
  }
  let current = resolvedRoot;
  const segments = relPath.split("/");
  for (let i = 0; i < segments.length; i += 1) {
    current = path.join(current, segments[i]);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      return null;
    }
    if (stat.isSymbolicLink()) return null;
    if (i < segments.length - 1 && !stat.isDirectory()) return null;
    if (i === segments.length - 1 && !stat.isFile()) return null;
  }
  const rel = path.relative(resolvedRoot, current);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  try {
    return fs.readFileSync(current);
  } catch {
    return null;
  }
}

function readMaterializedDesignReceipt(rootDir) {
  const raw = readSafeRegularFileBytes(rootDir, "architecture/design-materialization.json");
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  if (parsed.schema !== "pipeline.architecture-design-materialization.v1") return null;
  if (!Array.isArray(parsed.targets) || parsed.targets.length === 0) return null;
  for (const entry of parsed.targets) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    if (!isSafeRepoRelativePath(entry.path)) return null;
    if (typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(entry.sha256)) return null;
  }
  return parsed;
}

function findDriftedMaterializedTargets(rootDir, receipt) {
  const drifted = [];
  for (const entry of receipt.targets) {
    const fileBytes = readSafeRegularFileBytes(rootDir, entry.path);
    const actualSha256 = fileBytes ? createHash("sha256").update(fileBytes).digest("hex") : null;
    if (actualSha256 !== entry.sha256) {
      drifted.push(entry.path);
    }
  }
  return drifted;
}

function appendMaterializedDriftViolations(violations, driftedTargets) {
  for (const targetPath of driftedTargets) {
    violations.push({
      ruleId: "profile-drift",
      module: "identity",
      target: targetPath,
      details: "Materialized design target differs from PO-approved design-materialization.json"
    });
  }
}

/**
 * Class 9: Profile Drift & Identity Stability
 */
export function evaluateProfileDrift({ rootDir, now = new Date(), profileDrift = false }) {
  const violations = [];
  let evidence;
  let unavailable = null;
  let designPackage = false;
  let designPackageMatched = false;
  try {
    if (!rootDir) throw new Error("Repository root is required for accepted-reference readback");
    const accepted = resolveAdoptionState(rootDir, now);
    designPackage = accepted?.state === "approved-scoped" && typeof accepted.decisionRef === "string" && accepted.decisionRef.startsWith("approved-design-package:");
    if (designPackage) {
      const receipt = readMaterializedDesignReceipt(rootDir);
      if (!receipt) throw new Error("Valid approved-scoped authority is unavailable");
      const driftedTargets = findDriftedMaterializedTargets(rootDir, receipt);
      evidence = {
        decisionRef: accepted.decisionRef,
        authorityMode: "approved-design-package",
        checkedTargets: receipt.targets.length,
        changedDimensions: driftedTargets
      };
      appendMaterializedDriftViolations(violations, driftedTargets);
      designPackageMatched = driftedTargets.length === 0;
    } else if (accepted?.state === "adoption-required") {
      const receipt = readMaterializedDesignReceipt(rootDir);
      const driftedTargets = receipt ? findDriftedMaterializedTargets(rootDir, receipt) : [];
      if (!receipt || driftedTargets.length === 0) throw new Error("Valid approved-scoped authority is unavailable");
      const decisionRef = typeof receipt.designSha256 === "string" && /^[a-f0-9]{64}$/u.test(receipt.designSha256)
        ? `approved-design-package:${receipt.designSha256}`
        : null;
      evidence = {
        ...(decisionRef ? { decisionRef } : {}),
        authorityMode: "approved-design-package",
        checkedTargets: receipt.targets.length,
        changedDimensions: driftedTargets
      };
      appendMaterializedDriftViolations(violations, driftedTargets);
    } else {
      if (accepted.state !== "approved-scoped" || !accepted.authority?.request?.subject) throw new Error("Valid approved-scoped authority is unavailable");
      const subject = accepted.authority.request.subject;
      const scope = subject.scope.map(s => s.replace(/\/$/u, ""));
      const required = ["architecture/map", "project/pipeline.json", "pipeline.user.yaml"];
      if (!required.every(target => scope.some(s => target === s || target.startsWith(`${s}/`)))) throw new Error("Accepted reference does not cover profile, routing and module map");
      const current = adoptionSnapshot(rootDir);
      const changedDimensions = Object.keys(current).filter(key => current[key] !== subject[key]);
      evidence = { decisionRef: subject.decisionRef, authorityMode: accepted.authority.mode,
        accepted: Object.fromEntries(Object.keys(current).map(key => [key, subject[key]])), current, changedDimensions };
      for (const dimension of changedDimensions) violations.push({ ruleId: "profile-drift", module: "identity", target: dimension,
        details: `Governed ${dimension} differs from the accepted authority snapshot` });
    }
  } catch (error) { unavailable = error.message; }

  if (profileDrift) {
    violations.push({
      ruleId: "profile-drift",
      module: "identity",
      target: "inventory",
      details: "Profile drift detected: unapproved module identity mutation without ADR"
    });
  }

  if (violations.length > 0) {
    return {
      classId: 9,
      propertyId: "profile-drift",
      outcome: OUTCOME_FINDING,
      details: `Profile drift detected: ${violations[0].details}`,
      violations,
      evidence: evidence || { unavailable }
    };
  }

  if (unavailable) return { classId: 9, propertyId: "profile-drift", outcome: OUTCOME_UNAVAILABLE,
    details: unavailable, violations: [], evidence: designPackage ? { status: "unavailable", source: "approved-design-package", measured: false } : { status: "unavailable" } };

  return {
    classId: 9,
    propertyId: "profile-drift",
    outcome: OUTCOME_PASS,
    details: designPackageMatched
      ? "Governed module identities match the PO-approved materialized design package."
      : "Governed module identities are stable and match accepted baseline.",
    violations: [],
    evidence
  };
}

/**
 * Class 10: Calibrated Context & Friction Thresholds
 */
export function evaluateCalibratedFrictionThresholds({ telemetryUnavailable = false, highFriction = false }) {
  if (telemetryUnavailable) {
    return {
      classId: 10,
      propertyId: "calibrated-friction-thresholds",
      outcome: OUTCOME_UNAVAILABLE,
      details: "Context locality telemetry unavailable on active runner; status honestly reported per spec §2.1.",
      violations: [],
      evidence: { status: "unavailable" }
    };
  }

  if (!highFriction) {
    return {
      classId: 10,
      propertyId: "calibrated-friction-thresholds",
      outcome: OUTCOME_UNAVAILABLE,
      details: "Governed measured calibration and explicit threshold promotion are unavailable; elapsed days do not establish calibration.",
      violations: [],
      evidence: { status: "unavailable", required: ["measured-calibration", "explicit-threshold-promotion"] }
    };
  }

  if (highFriction) {
    return {
      classId: 10,
      propertyId: "calibrated-friction-thresholds",
      outcome: OUTCOME_FINDING,
      details: "Reported high friction remains a finding; no calibrated threshold PASS is claimed.",
      violations: [{ ruleId: "excessive-friction-threshold", module: "telemetry", target: "friction-receipts", details: "High friction" }],
      evidence: { highFriction: true }
    };
  }

}

/**
 * Enforces AC-10 Deterministic-Pass Rule:
 * pass may ONLY be produced by a deterministic check or explicit human acceptance record.
 * Any model-judged or prompt-compliance pass is downgraded to 'finding' or 'unknown'.
 */
export function enforceDeterministicPassRule(outcomes = [], options = {}) {
  const isModelOrPrompt = Boolean(
    options.promptComplianceClaim ||
    options.evaluatorType === "prompt-compliance" ||
    options.evaluatorType === "model-judged" ||
    options.modelJudged
  );

  if (!isModelOrPrompt) return outcomes;

  return outcomes.map((o) => {
    if (o.outcome === OUTCOME_PASS) {
      return {
        ...o,
        outcome: options.downgradeToUnknown ? OUTCOME_UNKNOWN : OUTCOME_FINDING,
        evaluatorType: options.evaluatorType || "prompt-compliance",
        details: `[AC-10 Deterministic-Pass Rule] Downgraded from pass to ${options.downgradeToUnknown ? "unknown" : "finding"}: model-judged or prompt-compliance evaluator can never produce pass.`
      };
    }
    return o;
  });
}

/**
 * Enforces AC-21 Anti-Fragmentation Rule:
 * Rejects misleading tiny-module optimization created solely to evade complexity/boundary thresholds.
 */
export function enforceAntiFragmentation(candidateModulesOrChanges = []) {
  const items = Array.isArray(candidateModulesOrChanges) ? candidateModulesOrChanges : [candidateModulesOrChanges];
  const violations = [];

  for (const item of items) {
    if (!item) continue;
    if (isMisleadingTinyModuleOptimization(item)) {
      violations.push({
        ruleId: "misleading-tiny-module-optimization",
        module: item.id || "candidate",
        target: item.name || item.id || "module",
        details: "Rejected per AC-21: misleading tiny-module optimization fragments topology into trivial facades to evade complexity thresholds."
      });
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------------------------------------------
// AC-155: a materialized fitness model is executed as a candidate check at the implementation boundary, and a model
// that never ran is reported unqualified instead of being counted as qualified. This is the unprotected side: the
// inspector reads the model FILE (loadFitnessModel returns a synthesized default that cannot tell "absent" from
// "present"), the qualifier is pure, and `--qualify` runs the evaluation and prints the typed result. Calling it
// from the implementation-boundary guard is a separate, protected change.

export const FITNESS_MODEL_RELATIVE_PATH = "architecture/fitness-model.json";
export const SCHEMA_FITNESS_QUALIFICATION = "pipeline.fitness-qualification.v1";
/** Evaluation modes that count as the implementation boundary; a planning or dispatch run does not. */
export const FITNESS_BOUNDARY_MODES = Object.freeze(["candidate", "pre-close", "push", "ci"]);
const COMMIT_SHA = /^[a-f0-9]{40}$/u;

/** Whether the model file is materialized (exists) and readable (a JSON object), from the file itself. */
export function inspectFitnessModelMaterialization(rootDir = DEFAULT_ROOT) {
  const modelPath = path.join(rootDir, FITNESS_MODEL_RELATIVE_PATH);
  const absent = { materialized: false, readable: false, path: FITNESS_MODEL_RELATIVE_PATH };
  let stat;
  try {
    stat = fs.lstatSync(modelPath);
  } catch {
    return absent;
  }
  const present = { materialized: true, readable: false, path: FITNESS_MODEL_RELATIVE_PATH };
  if (!stat.isFile()) return present;
  try {
    const parsed = JSON.parse(fs.readFileSync(modelPath, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? { ...present, readable: true } : present;
  } catch {
    return present;
  }
}

const qualificationOutcome = (status, code, extra = {}) => ({
  schema: SCHEMA_FITNESS_QUALIFICATION, status, code, countedAsQualified: status === "qualified", ...extra,
});

/**
 * Pure qualifier. `run` is `{ candidateCommit, evidence }` as produced by whoever executed the model, or null when
 * it never ran. Qualified only when a readable model has evidence of the right schema, from an implementation-boundary
 * mode, bound to THIS candidate commit, with a passing (or excepted) overall status. Everything else is reported with
 * a typed code and `countedAsQualified: false`; a model that is not materialized claims nothing (`not-applicable`).
 */
export function qualifyFitnessModelRun({ materialization, run = null, candidateCommit = null } = {}) {
  if (materialization?.materialized !== true) return qualificationOutcome("not-applicable", "FITNESS-MODEL-NOT-MATERIALIZED");
  if (materialization.readable !== true) return qualificationOutcome("unqualified", "FITNESS-MODEL-UNREADABLE");
  const evidence = run?.evidence;
  if (evidence === null || typeof evidence !== "object" || evidence.schema !== SCHEMA_FITNESS_EVIDENCE) {
    return qualificationOutcome("unqualified", "FITNESS-MODEL-NEVER-RAN");
  }
  if (!FITNESS_BOUNDARY_MODES.includes(evidence.evaluationMode)) {
    return qualificationOutcome("unqualified", "FITNESS-MODEL-NOT-RUN-AT-BOUNDARY", { evaluationMode: evidence.evaluationMode ?? null });
  }
  if (typeof candidateCommit !== "string" || !COMMIT_SHA.test(candidateCommit) || run.candidateCommit !== candidateCommit) {
    return qualificationOutcome("unqualified", "FITNESS-MODEL-RUN-NOT-BOUND-TO-CANDIDATE");
  }
  if (evidence.overallStatus !== OUTCOME_PASS && evidence.overallStatus !== OUTCOME_EXCEPTED) {
    return qualificationOutcome("unqualified", "FITNESS-MODEL-RAN-NOT-PASSING", { overallStatus: evidence.overallStatus ?? null });
  }
  return qualificationOutcome("qualified", "FITNESS-MODEL-QUALIFIED", { evaluationMode: evidence.evaluationMode, candidateCommit });
}

/** Execute a materialized model as a candidate check and qualify the result. `evaluate` is injectable for tests. */
export function runFitnessQualification({ rootDir = DEFAULT_ROOT, mode = "candidate", candidateCommit = null, now = new Date(), evaluate = evaluateArchitectureFitness } = {}) {
  const materialization = inspectFitnessModelMaterialization(rootDir);
  if (!materialization.materialized || !materialization.readable) {
    return { ...qualifyFitnessModelRun({ materialization, run: null, candidateCommit }), materialization };
  }
  let run;
  try {
    run = { candidateCommit, evidence: evaluate({ rootDir, mode, now }) };
  } catch {
    return { ...qualificationOutcome("unqualified", "FITNESS-MODEL-EVALUATION-FAILED"), materialization };
  }
  return { ...qualifyFitnessModelRun({ materialization, run, candidateCommit }), materialization };
}

const DEFAULT_MAX_FILE_LINES = 500;
const DEFAULT_MAX_MODULE_LINES = 2500;

function countTextLines(absPath) {
  let buffer;
  try {
    if (!fs.statSync(absPath).isFile()) return null;
    buffer = fs.readFileSync(absPath);
  } catch { return null; }
  if (buffer.includes(0)) return null;
  let count = 0;
  for (const byte of buffer) if (byte === 10) count += 1;
  return buffer.length > 0 && buffer[buffer.length - 1] !== 10 ? count + 1 : count;
}

function listFiles(absDir, relDir, out) {
  let entries;
  try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) listFiles(path.join(absDir, entry.name), rel, out);
    else if (entry.isFile()) out.add(rel);
  }
}

/**
 * Advisory size report (never an outcome, finding or part of overallStatus):
 * lists files and modules over the optional fitness-model sizeBudgets. Only a project that configured sizeBudgets opens this class:
 * the numbers 500 and 2,500 were never measured, so without a configuration the advisory is empty (`configured: false`, no entries,
 * no number reported as applied). Once an object is configured, an unset side still falls back to its number, as it always did.
 */
export function evaluateSizeBudgets({ rootDir = DEFAULT_ROOT, inventory = [], fitnessModel = {} } = {}) {
  const configured = fitnessModel?.sizeBudgets;
  if (!configured || typeof configured !== "object") {
    return { configured: false, budgets: { maxFileLines: null, maxModuleLines: null }, overBudget: [] };
  }
  const budgets = {
    maxFileLines: configured.maxFileLines ?? DEFAULT_MAX_FILE_LINES,
    maxModuleLines: configured.maxModuleLines ?? DEFAULT_MAX_MODULE_LINES
  };
  const overBudget = [];
  for (const mod of inventory) {
    const candidates = new Set();
    for (const pattern of mod.ownedPaths || []) {
      const normalized = pattern.replace(/\\/g, "/");
      const base = normalized.replace(/\/\*\*?$/, "");
      // C69 I1 (AC-239): a wildcard in the last path segment (`lib/critic-*`) lists its folder and keeps the files the shared matcher accepts.
      if (base === normalized && base.slice(base.lastIndexOf("/") + 1).includes("*")) {
        const dir = base.slice(0, Math.max(base.lastIndexOf("/"), 0));
        let entries = [];
        try { entries = fs.readdirSync(path.join(rootDir, dir), { withFileTypes: true }); } catch { /* a missing folder is skipped */ }
        for (const entry of entries) {
          const rel = dir === "" ? entry.name : `${dir}/${entry.name}`;
          if (entry.isFile() && pathMatchesPattern(rel, base)) candidates.add(rel);
        }
        continue;
      }
      const abs = path.join(rootDir, base);
      let stat = null;
      try { stat = fs.statSync(abs); } catch { /* missing path is skipped */ }
      if (stat?.isDirectory()) listFiles(abs, base, candidates);
      else if (stat?.isFile()) candidates.add(base);
    }
    let total = 0;
    for (const rel of [...candidates].sort()) {
      if (resolveModuleForPath(rel, inventory)?.id !== mod.id) continue;
      const lines = countTextLines(path.join(rootDir, rel));
      if (lines === null) continue;
      total += lines;
      if (lines > budgets.maxFileLines) {
        overBudget.push({ module: mod.id, scope: "file", path: rel, lines, budget: budgets.maxFileLines });
      }
    }
    if (total > budgets.maxModuleLines) {
      overBudget.push({ module: mod.id, scope: "module", path: null, lines: total, budget: budgets.maxModuleLines });
    }
  }
  overBudget.sort((a, b) => a.module.localeCompare(b.module) || String(a.path).localeCompare(String(b.path)));
  return { configured: true, budgets, overBudget };
}

/**
 * Main evaluation entry point: evaluates architecture fitness across all 10 property classes.
 */
export function evaluateArchitectureFitness(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT;
  const mode = options.mode || "candidate";
  const now = options.now || new Date();

  // 1. Load map bundle inventory
  const inventoryResult = loadMapBundle(rootDir);
  const inventory = inventoryResult.modules;

  // 2. Load fitness model & baseline
  const fitnessModel = options.fitnessModel || loadFitnessModel(rootDir);
  const baseline = options.baseline || loadBaseline(rootDir);

  // 3. Evaluate the 10 property classes
  const outcomes = [];

  // Class 1: Module identity
  outcomes.push(evaluateModuleIdentityOwnership({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || []
  }));

  // Class 2: Contract presence
  outcomes.push(evaluateContractPresenceFreshness({
    rootDir,
    inventory
  }));

  // Class 3: Dependency direction & cycles
  outcomes.push(evaluateDependencyDirectionCycles({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || [],
    files: options.files || []
  }));

  // Class 4: Boundary crossing
  outcomes.push(evaluateBoundaryCrossing({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || [],
    plannedModules: options.plannedModules || [],
    authorizedBoundaries: options.authorizedBoundaries || [],
    fitnessModel
  }));

  // Class 5: Authority & side effects
  outcomes.push(evaluateAuthorityEffectOwnership({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || [],
    files: options.files || []
  }));

  // Class 6: Verification locality
  outcomes.push(evaluateVerificationLocality({
    rootDir,
    inventory
  }));

  // Class 7: Navigation currency (AC-18)
  const navOutcome = evaluateNavigationCurrency({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || [],
    touchedContracts: options.touchedContracts || [],
    mode,
    checkpoint: Boolean(options.checkpoint),
    mapStale: Boolean(options.mapStale)
  });
  outcomes.push(navOutcome);

  // Class 8: Parallel overlap
  outcomes.push(evaluateParallelOverlap({
    concurrentDispatches: options.concurrentDispatches || []
  }));

  // Class 9: Profile drift
  outcomes.push(evaluateProfileDrift({
    rootDir,
    now,
    inventory,
    fitnessModel,
    profileDrift: Boolean(options.profileDrift)
  }));

  // Class 10: Calibrated friction thresholds
  outcomes.push(evaluateCalibratedFrictionThresholds({
    windowDays: options.windowDays,
    telemetryUnavailable: Boolean(options.telemetryUnavailable),
    highFriction: Boolean(options.highFriction)
  }));

  // Anti-fragmentation enforcement (AC-21)
  if (options.candidateModules || options.candidateChanges) {
    const fragViolations = enforceAntiFragmentation(options.candidateModules || options.candidateChanges);
    if (fragViolations.length > 0) {
      outcomes.push({
        classId: 9,
        propertyId: "refactorability-without-churn",
        outcome: OUTCOME_FINDING,
        details: "Anti-fragmentation violation: misleading tiny-module optimization rejected per AC-21.",
        violations: fragViolations
      });
    }
  }

  // 4. Apply Ratchet mechanism
  const allViolations = outcomes.flatMap((o) => o.violations || []);
  const { findings: ratchetedFindings, resolvedCount, reducedBaseline } = applyRatchet(allViolations, baseline, now);

  // Update outcomes with ratcheted findings
  const finalOutcomes = outcomes.map((o) => {
    if (!o.violations || o.violations.length === 0) return o;
    const currentRatcheted = ratchetedFindings.filter((rf) =>
      o.violations.some((ov) => ov.ruleId === rf.ruleId && ov.module === rf.module && (!ov.target || ov.target === rf.target))
    );

    const hasNetNew = currentRatcheted.some((rf) => rf.outcome === OUTCOME_FINDING);
    const allExcepted = currentRatcheted.length > 0 && currentRatcheted.every((rf) => rf.outcome === OUTCOME_EXCEPTED);

    if (allExcepted) {
      return {
        ...o,
        outcome: OUTCOME_EXCEPTED,
        details: `[EXCEPTED] All ${currentRatcheted.length} violation(s) accepted under baseline ratchet.`,
        violations: currentRatcheted
      };
    }

    if (hasNetNew) {
      return {
        ...o,
        outcome: OUTCOME_FINDING,
        violations: currentRatcheted
      };
    }
    return o;
  });

  // 5. Enforce Deterministic-Pass Rule (AC-10)
  const evaluatedOutcomes = enforceDeterministicPassRule(finalOutcomes, options).map((outcome) => {
    if (mode !== "planning" || outcome.outcome !== OUTCOME_FINDING) return outcome;
    const violations = outcome.violations?.length ? outcome.violations : [{ module: "unknown" }];
    const findingType = outcome.propertyId === "contract-presence-freshness"
      ? "contract-violation"
      : outcome.propertyId === "boundary-crossing" || outcome.propertyId === "dependency-direction-cycles"
        ? "boundary-crossing"
        : outcome.propertyId;
    return {
      ...outcome,
      evidence: {
        ...(outcome.evidence && !Array.isArray(outcome.evidence) && typeof outcome.evidence === "object"
          ? outcome.evidence : outcome.evidence === undefined ? {} : { sourceEvidence: outcome.evidence }),
        remedyComparisons: violations.map((violation) => ({
          ruleId: violation.ruleId ?? outcome.propertyId,
          target: violation.target ?? null,
          ...compareRemedies({ findingType, currentModule: violation.module ?? "unknown" }),
        })),
      },
    };
  });

  // 6. Calculate summary & overallStatus
  const passCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_PASS).length;
  const findingCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_FINDING).length;
  const exceptedCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_EXCEPTED).length;
  const unavailableCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_UNAVAILABLE).length;
  const unsupportedCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_UNSUPPORTED).length;
  const unknownCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_UNKNOWN).length;

  let overallStatus = OUTCOME_PASS;
  if (findingCount > 0) {
    overallStatus = "blocked";
  } else if (unavailableCount > 0) {
    overallStatus = OUTCOME_UNAVAILABLE;
  } else if (exceptedCount > 0) {
    overallStatus = OUTCOME_EXCEPTED;
  } else if (unknownCount > 0) {
    overallStatus = OUTCOME_UNKNOWN;
  } else if (unsupportedCount > 0) {
    overallStatus = OUTCOME_UNSUPPORTED;
  }

  const collectedStalenessDebt = navOutcome.stalenessDebt || [];

  return {
    schema: SCHEMA_FITNESS_EVIDENCE,
    evaluationMode: mode,
    profileSource: fitnessModel.profileId || "inherited-agent-first",
    baselineRevision: baseline.baselineRevision || 1,
    outcomes: evaluatedOutcomes,
    overallStatus,
    summary: {
      passCount,
      findingCount,
      exceptedCount,
      unavailableCount,
      unsupportedCount,
      unknownCount,
      totalClasses: evaluatedOutcomes.length
    },
    stalenessDebt: collectedStalenessDebt,
    sizeBudgetAdvisory: evaluateSizeBudgets({ rootDir, inventory, fitnessModel }),
    reducedBaseline,
    timestamp: (now instanceof Date ? now : new Date(now)).toISOString()
  };
}
