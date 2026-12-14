// SPDX-License-Identifier: SUL-1.0
// Guard module "critic-dispatch-preflight-cli-support" (layer 0), split out of critic-dispatch-preflight.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { earliestCommitByAncestry, featureRangeBase, findPreBaseUncoveredProductCommits } from "./close-commit-split.mjs";
import { resolveRetainedCriticCourseRecords } from "./critic-course-admission.mjs";
import { sha256Canonical } from "./review-economy.mjs";

export const CRITIC_DISPATCH_PREFLIGHT_SCHEMA = "pipeline.critic-dispatch-preflight.v1";

export const EVIDENCE_SWEEP_SCHEMA = "pipeline.critic-dispatch-preflight-evidence-sweep.v1";

/**
 * The directory kinds ADR-0063 names as candidate homes for evidence: the
 * ignored, machine-regenerated repo-root directory, and the tracked, durable
 * citation-target directories (`backlog/evidence/` is fixed; `specs/*\/evidence/`
 * is one instance per feature package and is discovered at sweep time).
 */
export const FIXED_EVIDENCE_LOCATIONS = [
  { dir: "evidence", locationClass: "machine-regenerated (ignored, repo-root evidence/)" },
  { dir: "backlog/evidence", locationClass: "durable citation target (tracked, backlog/evidence/)" },
];

export const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

const PATH_MAX = 240;

const EVIDENCE_MAX_BYTES = 1024 * 1024;

const CANDIDATE_SOURCE_MAX_BYTES = 16 * 1024 * 1024;

export class CriticDispatchPreflightError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "CriticDispatchPreflightError";
    this.code = code;
    this.details = details;
  }
}

// Only failures created at this producer's own branches supply typed source codes.
// A foreign thrown value is rethrown unchanged and observed as CDP-UNEXPECTED.
export const sourceFailureCodes = new WeakMap();

export function fail(code, message, details = null) {
  const error = new CriticDispatchPreflightError(code, message, details);
  sourceFailureCodes.set(error, code);
  throw error;
}

/** Trusted synchronous callback; its return and failures cannot affect admission. */
export function observeSource(observer, stage, outcome, code, candidate, specSha256) {
  if (typeof observer !== "function") return;
  try {
    observer({
      schema: "pipeline.critic-preflight-observation.v1",
      producer: "critic-dispatch-preflight",
      observationRevision: 1,
      stage, outcome, code,
      candidate: candidate === null ? null : { commit: candidate.commit, tree: candidate.tree },
      specSha256,
    });
  } catch {
    // Observation cannot replace the already chosen producer result/exception.
  }
}

export function sha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

export function compare(left, right) { return left < right ? -1 : left > right ? 1 : 0; }

export function isObject(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

export function normalizePath(value, label) {
  if (typeof value !== "string" || value.length === 0 || value.length > PATH_MAX || value.trim() !== value
    || value.includes("\\") || value.includes("\0") || isAbsolute(value) || value.startsWith("./") || value.endsWith("/")) {
    fail("CDP-PATH", `${label} must be a bounded normalized repository-relative path: relative to the repository root, no leading "./" or "/", no trailing "/", no backslash, no ".." segment (for example "specs/<feature>/spec.md").`);
  }
  if (value.split("/").some((part) => part === "" || part === "." || part === "..")) {
    fail("CDP-PATH", `${label} must be a bounded normalized repository-relative path: relative to the repository root, no leading "./" or "/", no trailing "/", no backslash, no ".." segment (for example "specs/<feature>/spec.md").`);
  }
  return value;
}

export function uniquePaths(values, label) {
  if (!Array.isArray(values)) fail("CDP-PATHS", `${label} must be an array.`);
  const paths = values.map((path) => normalizePath(path, label)).sort(compare);
  if (new Set(paths).size !== paths.length) fail("CDP-DUPLICATE-PATH", `${label} contains a duplicate path.`);
  return paths;
}

export function currentArtifactScope(value) {
  if (!isObject(value) || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(["kind", "paths"])) {
    fail("CDP-SCOPE", "Current-artifact review scope must be closed.");
  }
  if (value.kind !== "current-artifacts") fail("CDP-SCOPE", "Unsupported current-artifact review scope.");
  const paths = uniquePaths(value.paths, "current-artifact path");
  if (paths.length === 0 || paths.length > 128 || JSON.stringify(paths) !== JSON.stringify(value.paths)) {
    fail("CDP-SCOPE", "Current-artifact paths must be nonempty lexical unique paths.");
  }
  return { kind: "current-artifacts", paths };
}

export function gitOrNull(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    env: { LANG: "C", LC_ALL: "C", PATH: process.env.PATH ?? "" },
    shell: false,
    timeout: 10_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (!isSuccessfulSpawn(result)) return null;
  return String(result.stdout).trim();
}

/**
 * C68 D4 (F5): whether a dispatch record's commit belongs to the reviewed range `baseCommit..candidateCommit` (the candidate itself included): an ancestor of the
 * candidate that is neither the base nor an ancestor of it. A commit that cannot be resolved, or that is off the candidate's history, is outside; a closed predecessor
 * feature's records lie at or before the base. Read-only Git observation; never throws.
 */
export function inReviewedRange(root, commit, baseCommit, candidateCommit) {
  if (typeof commit !== "string" || !OID.test(commit)) return false;
  if (commit === candidateCommit) return true;
  const isAncestor = (older, newer) => gitOrNull(root, ["merge-base", "--is-ancestor", older, newer]) !== null;
  return isAncestor(commit, candidateCommit) && !(typeof baseCommit === "string" && isAncestor(commit, baseCommit));
}

export function git(root, args) {
  const value = gitOrNull(root, args);
  if (value === null) fail("CDP-GIT", `Git observation failed for ${args[0]}.`);
  return value;
}

/**
 * A root commit has no parent, so the base a caller offers it is the empty
 * tree -- and `^{commit}` peeling of the empty tree fails, because the empty
 * tree is not a commit. Diffing a commit against the empty tree is ordinary,
 * well-defined git; only the commit-peel of that one sentinel value is not.
 * Every other base ref still resolves exactly as before: this is one more
 * chance given only to a base that already failed commit-peeling, not a
 * relaxation of what counts as a valid base.
 */
function emptyTreeOid(root) {
  const result = spawnSync("git", ["-C", root, "hash-object", "-t", "tree", "--stdin"], {
    input: "",
    encoding: "utf8",
    env: { LANG: "C", LC_ALL: "C", PATH: process.env.PATH ?? "" },
    shell: false,
    timeout: 10_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (!isSuccessfulSpawn(result)) fail("CDP-GIT", "Git observation failed for hash-object.");
  return String(result.stdout).trim();
}

export function resolveBase(root, base) {
  const baseCommit = gitOrNull(root, ["rev-parse", "--verify", `${base}^{commit}`]);
  if (baseCommit !== null) return { commit: baseCommit, tree: git(root, ["rev-parse", `${baseCommit}^{tree}`]) };
  const baseTree = gitOrNull(root, ["rev-parse", "--verify", `${base}^{tree}`]);
  if (baseTree !== null && baseTree === emptyTreeOid(root)) return { commit: null, tree: baseTree };
  fail("CDP-GIT", "Git observation failed for rev-parse.");
}

export function candidateText(root, candidate, path) {
  const result = spawnSync("git", ["-C", root, "show", `${candidate}:${path}`], {
    encoding: "utf8",
    env: { LANG: "C", LC_ALL: "C", PATH: process.env.PATH ?? "" },
    shell: false,
    timeout: 10_000,
    maxBuffer: CANDIDATE_SOURCE_MAX_BYTES,
  });
  if (!isSuccessfulSpawn(result)) fail("CDP-CANDIDATE-READ", `Cannot read candidate path: ${path}`);
  return String(result.stdout);
}

export function candidateBytes(root, candidate, path) {
  const result = spawnSync("git", ["-C", root, "show", `${candidate}:${path}`], {
    encoding: null,
    env: { LANG: "C", LC_ALL: "C", PATH: process.env.PATH ?? "" },
    shell: false,
    timeout: 10_000,
    maxBuffer: CANDIDATE_SOURCE_MAX_BYTES,
  });
  if (!isSuccessfulSpawn(result)) fail("CDP-CANDIDATE-READ", `Cannot read candidate path: ${path}`);
  return result.stdout;
}

export const CCI_COMMAND_HINT = "Run critic-correction-input-bindings.mjs derive --base <base> --head <candidate> and pass its file as correctionInputBindings";

export function localEvidence(root, path) {
  const realRoot = realpathSync(root);
  const absolute = resolve(realRoot, path);
  const rel = relative(realRoot, absolute);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail("CDP-EVIDENCE-PATH", "Evidence path escapes the repository root.");
  const stat = lstatSync(absolute);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > EVIDENCE_MAX_BYTES) fail("CDP-EVIDENCE-FILE", `Evidence is not a bounded regular file: ${path}`);
  return readFileSync(absolute);
}

/** C66 WP-8: the file names of the one-command evidence repair; null without a feature (nothing to place under specs/<feature>/evidence/). */
export function evidenceRepairNames(featureId, candidateCommit) {
  if (featureId === null) return null;
  const dir = `specs/${featureId}/evidence/`, tag = candidateCommit.slice(0, 12);
  return { dir, verifyOut: `${dir}critic-verify-${tag}.json`, diagnosticLog: `${dir}critic-diagnostic-${tag}.log`, diagnosticOut: `${dir}critic-diagnostic-${tag}.json` };
}
export function verifyCaptureCommand(names, candidateCommit, baseCommit) {
  return `node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic${typeof baseCommit === "string" ? ` --base ${baseCommit}` : ""} --commit ${candidateCommit} --out ${names.verifyOut}`;
}
export function diagnosticCaptureCommand(names, specPath, candidateCommit, baseCommit) {
  return `node \${PIPELINE_PLUGIN_ROOT}/scripts/critic-diagnostic-evidence.mjs --root <root> --spec ${specPath} --log ${names.diagnosticLog} --out ${names.diagnosticOut} --candidate ${candidateCommit}${typeof baseCommit === "string" ? ` --base ${baseCommit}` : ""} -- <check command>`;
}

/** Round 1 early range-gap preflight check (CDP-CRITIC-RANGE-GAP). */
export function roundOneRangeGapRefusal({ root, featureId, baseCommit, candidateCommit, uncoveredRecords = [], coveredCommits = new Set() } = {}) {
  if (typeof root !== "string" || root === "" || typeof featureId !== "string" || !OID.test(baseCommit ?? "") || !OID.test(candidateCommit ?? "")) {
    return null;
  }
  const runGit = (args) => {
    const out = gitOrNull(root, args);
    return out === null ? { status: 1, stdout: "" } : { status: 0, stdout: out };
  };
  const range = featureRangeBase({ rootDir: root, featureId, head: candidateCommit, runGit });
  if (range.status !== "found") return null;
  const lowerBound = range.base ?? range.first;
  if (!OID.test(lowerBound ?? "")) return null;
  const isAncestor = gitOrNull(root, ["merge-base", "--is-ancestor", lowerBound, baseCommit]) !== null;
  const uncoveredProductCommits = isAncestor
    ? findPreBaseUncoveredProductCommits({ rootDir: root, featureId, lowerBound, genesisBase: baseCommit, coveredCommits, runGit })
    : [];
  const recordCommits = (Array.isArray(uncoveredRecords) ? uncoveredRecords : [])
    .map((r) => (typeof r === "string" ? r : r?.candidateCommit))
    .filter((c) => OID.test(c ?? ""));
  const combined = [...new Set([...uncoveredProductCommits.map((entry) => entry.commit), ...recordCommits])];
  if (combined.length === 0) return null;
  const earliest = earliestCommitByAncestry(combined, runGit);
  if (!OID.test(earliest ?? "")) return null;
  const parent = gitOrNull(root, ["rev-parse", "--verify", "--quiet", `${earliest}^`]);
  if (typeof parent !== "string" || !/^[0-9a-f]{40}$/u.test(parent) || parent === baseCommit || parent === candidateCommit) return null;
  const hasFeatureDir = gitOrNull(root, ["cat-file", "-e", `${parent}:specs/${featureId}/lifecycle.json`]) !== null
    || gitOrNull(root, ["cat-file", "-e", `${parent}:specs/${featureId}`]) !== null;
  if (!hasFeatureDir) return null;
  const reason = `Round 1 range ${baseCommit}..${candidateCommit} omits ${combined.length} earlier uncovered product commit(s) starting at ${earliest} (before --base ${baseCommit}). Rerun with --base ${parent} so the Round 1 Critic reviews the complete product implementation.`;
  return {
    message: `Round 1 Critic range omits pre-base product commit(s) starting at ${earliest}; rerun with --base ${parent}.`,
    details: {
      reason,
      featureId,
      givenBase: baseCommit,
      candidateCommit,
      recommendedBase: parent,
      earliestUncoveredCommit: earliest,
      uncoveredProductCommits,
      uncoveredRecords,
      repair: `Rerun with --base ${parent} (and regenerate candidate evidence/bindings for the wider range if required).`,
    },
  };
}

/**
 * Advisory, non-failing enumeration of evidence-shaped artifacts for a given
 * task id, across every location ADR-0063 names as an evidence home.
 */
export function enumerateEvidenceArtifacts({ root, taskId }) {
  if (typeof root !== "string" || root.length === 0) fail("CDP-SWEEP-INPUT", "root is required.");
  if (typeof taskId !== "string" || taskId.length === 0) fail("CDP-SWEEP-INPUT", "taskId is required.");
  const realRoot = realpathSync(root);
  const needle = taskId.toLowerCase();

  const locations = [...FIXED_EVIDENCE_LOCATIONS];
  const specsDir = resolve(realRoot, "specs");
  let specEntries = [];
  try { specEntries = readdirSync(specsDir, { withFileTypes: true }); } catch { specEntries = []; }
  for (const entry of specEntries) {
    if (!entry.isDirectory()) continue;
    const dir = `specs/${entry.name}/evidence`;
    locations.push({ dir, locationClass: `durable citation target (tracked, ${dir}/)` });
  }

  const matches = [];
  for (const { dir, locationClass } of locations) {
    let entries = [];
    try { entries = readdirSync(resolve(realRoot, dir), { withFileTypes: true }); } catch { entries = []; }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!entry.name.toLowerCase().includes(needle)) continue;
      matches.push({ path: `${dir}/${entry.name}`, locationClass });
    }
  }
  matches.sort((left, right) => compare(left.path, right.path));

  return { schema: EVIDENCE_SWEEP_SCHEMA, taskId, matches };
}

/** Fail-closed precondition check for the append-only `--range-gap-backfill` Critic route. */
export function validateRangeGapBackfill({ realRoot, scope, baseCommit, candidateCommit, featureId, courseContext = null }) {
  if (scope !== null) fail("CDP-RANGE-GAP-BACKFILL", "--range-gap-backfill requires an exact base-to-candidate range (reviewScope must be null).");
  if (courseContext !== null) fail("CDP-RANGE-GAP-BACKFILL", "--range-gap-backfill cannot be combined with courseContext.");
  if (typeof baseCommit !== "string" || !/^[a-f0-9]{40}$/u.test(baseCommit)) {
    fail("CDP-RANGE-GAP-BACKFILL", "--range-gap-backfill requires a valid 40-hex commit --base.");
  }
  if (typeof featureId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(featureId)) {
    fail("CDP-RANGE-GAP-BACKFILL", "--range-gap-backfill requires a valid feature package spec under specs/<feature>/.");
  }
  const headCommit = gitOrNull(realRoot, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (typeof headCommit !== "string" || !/^[a-f0-9]{40}$/u.test(headCommit)) {
    fail("CDP-RANGE-GAP-BACKFILL", "--range-gap-backfill could not resolve HEAD to a commit.");
  }
  let resolved;
  try {
    resolved = resolveRetainedCriticCourseRecords({ repoRoot: realRoot, featureId, candidateCommit: headCommit });
  } catch (error) {
    fail("CDP-RANGE-GAP-BACKFILL", `--range-gap-backfill could not resolve a retained registered Critic course for ${featureId} at HEAD (${error?.code ?? error?.message ?? "error"}).`);
  }
  const history = Array.isArray(resolved?.history) ? resolved.history : [];
  if (history.length === 0) {
    fail("CDP-RANGE-GAP-BACKFILL", `--range-gap-backfill requires a retained registered Critic course for ${featureId} at HEAD (none found).`);
  }
  const genesisBase = history[0]?.courseBinding?.genesisCandidate?.base ?? history[0]?.diff?.base ?? null;
  if (typeof genesisBase !== "string" || !/^[a-f0-9]{40}$/u.test(genesisBase)) {
    fail("CDP-RANGE-GAP-BACKFILL", `--range-gap-backfill requires a valid 40-hex genesisBase in the retained Critic course for ${featureId}.`);
  }
  if (baseCommit === genesisBase) {
    fail("CDP-RANGE-GAP-BACKFILL", `--range-gap-backfill requires --base (${baseCommit}) strictly before genesisBase (${genesisBase}).`);
  }
  if (gitOrNull(realRoot, ["merge-base", "--is-ancestor", baseCommit, genesisBase]) === null) {
    fail("CDP-RANGE-GAP-BACKFILL", `--range-gap-backfill requires --base (${baseCommit}) to be an ancestor of genesisBase (${genesisBase}).`);
  }
  const candidateValid = candidateCommit === genesisBase
    || (gitOrNull(realRoot, ["merge-base", "--is-ancestor", genesisBase, candidateCommit]) !== null
      && gitOrNull(realRoot, ["merge-base", "--is-ancestor", candidateCommit, headCommit]) !== null);
  if (!candidateValid) {
    fail("CDP-RANGE-GAP-BACKFILL", `--range-gap-backfill requires --candidate (${candidateCommit}) to equal genesisBase (${genesisBase}) or lie on genesisBase..HEAD.`);
  }
  return Object.freeze({
    schema: "pipeline.critic-range-gap-backfill.v1",
    featureId,
    genesisBase,
    baseCommit,
    candidateCommit,
    headCommit,
  });
}

/** Admit exact-candidate evidence or, under --range-gap-backfill, verified descendant evidence on candidateCommit..backfillHead. */
export function resolveBackfillEvidenceCandidate({ root, candidateCommit, candidateTree, binding, backfillHead = null }) {
  if (!isObject(binding)) return null;
  if (binding.commit === candidateCommit && binding.tree === candidateTree) {
    return { commit: candidateCommit, tree: candidateTree, descendant: false };
  }
  if (typeof backfillHead === "string" && OID.test(backfillHead)
    && OID.test(binding.commit ?? "") && OID.test(binding.tree ?? "")
    && gitOrNull(root, ["merge-base", "--is-ancestor", candidateCommit, binding.commit]) !== null
    && gitOrNull(root, ["merge-base", "--is-ancestor", binding.commit, backfillHead]) !== null
    && gitOrNull(root, ["rev-parse", `${binding.commit}^{tree}`]) === binding.tree) {
    return { commit: binding.commit, tree: binding.tree, descendant: true };
  }
  return null;
}

/** Rebind a local dispatch evidence record created at a descendant commit onto the packet's reviewCandidateCommit. */
export function rebindLocalDispatchEvidenceCandidate(bound, candidateCommit) {
  const body = {
    schema: bound.schema,
    taskId: bound.taskId,
    recordPath: bound.recordPath,
    recordSha256: bound.recordSha256,
    sourceCandidateCommit: bound.sourceCandidateCommit,
    reviewCandidateCommit: candidateCommit,
    assurance: bound.assurance,
  };
  return Object.freeze({ ...body, snapshotId: sha256Canonical(body) });
}

/** Keep only exact-candidate evidence paths for packet diagnostic bundle when range-gap backfill admits descendant evidence. */
export function packetEvidencePathsForPreflight(preflight, evidencePaths) {
  if (!Array.isArray(evidencePaths) || !preflight?.coordinatorOnly?.rangeGapBackfill) return evidencePaths;
  const exact = evidencePaths.filter((p) =>
    Array.isArray(preflight.evidence) && preflight.evidence.some((e) => e.path === p && e.candidate?.commit === preflight.candidate?.commit));
  return exact.length > 0 ? exact : undefined;
}

/** Resolve local dispatch evidence binding at candidateCommit, or on backfillHead when range-gap backfill admits a descendant record. */
export function resolveLocalDispatchBindingWithBackfill({ createBinding, root, taskId, candidateCommit, backfillHead = null }) {
  try {
    return createBinding({ root, taskId, reviewCandidateCommit: candidateCommit });
  } catch (error) {
    if (typeof backfillHead === "string" && backfillHead !== candidateCommit && OID.test(backfillHead)) {
      return rebindLocalDispatchEvidenceCandidate(
        createBinding({ root, taskId, reviewCandidateCommit: backfillHead }),
        candidateCommit,
      );
    }
    throw error;
  }
}

export function collectCandidateEvidence(paths, validatePath) {
  const results = [];
  const errors = [];
  for (const path of paths) {
    try {
      results.push(validatePath(path));
    } catch (error) {
      errors.push({ path, error });
    }
  }
  if (errors.length === 0) return results;
  if (errors.length === 1) throw errors[0].error;
  const typed = errors.filter((entry) => entry.error instanceof CriticDispatchPreflightError);
  if (typed.length !== errors.length) throw errors[0].error;
  const first = typed[0].error;
  const firstCode = first.code;
  const allErrors = typed.map(({ path, error }) => ({ code: error.code, path, message: error.message }));
  const summary = allErrors.map((entry) => `${entry.path} (${entry.code}: ${entry.message})`).join("; ");
  const baseDetails = isObject(first.details) ? first.details : {};
  const combinedReason = typeof baseDetails.reason === "string" && baseDetails.reason.length > 0
    ? `${baseDetails.reason} | ${typed.length} evidence errors: ${summary}`
    : `${typed.length} evidence errors: ${summary}`;
  const combined = new CriticDispatchPreflightError(
    firstCode,
    `${first.message} (+${typed.length - 1} more evidence error${typed.length - 1 === 1 ? "" : "s"}: ${summary})`,
    { ...baseDetails, reason: combinedReason, allErrors },
  );
  combined.allErrors = allErrors;
  sourceFailureCodes.set(combined, firstCode);
  throw combined;
}

export function featureProfileFromState(state, { featureId = null, specPath = null } = {}) {
  if (!isObject(state) || !isObject(state.planSubmission)) return null;
  const profile = typeof state.planSubmission.profile === "string" ? state.planSubmission.profile.trim().toLowerCase() : "";
  if (!["mini", "feature", "epic"].includes(profile)) return null;
  const stateFeatureId = (typeof state.planSubmission.featureId === "string" && state.planSubmission.featureId !== "" ? state.planSubmission.featureId : null)
    ?? (typeof state.activeFeature?.id === "string" && state.activeFeature.id !== "" ? state.activeFeature.id : null);
  const stateSpecPath = typeof state.planSubmission.specPath === "string" && state.planSubmission.specPath !== "" ? state.planSubmission.specPath : null;
  if (featureId !== null && stateFeatureId !== null && stateFeatureId !== featureId && (stateSpecPath === null || specPath === null || stateSpecPath !== specPath)) {
    return null;
  }
  return profile;
}

export function resolveVerifyEvidenceStatus({ evidence, courseAdmission = null, rangeGapBackfill = null, allowMissingVerify = false }) {
  const hasCandidateVerify = Array.isArray(evidence) && evidence.some((entry) =>
    (entry?.diagnostic?.kind === "verify-diagnostic" && entry?.diagnostic?.status === "passed")
    || (entry?.diagnostic?.kind === "critic-diagnostic" && entry?.diagnostic?.fullVerify === "passed"));
  const verifyEvidenceStatus = hasCandidateVerify ? "candidate-verify-present" : "diagnostic-only-full-verify-pending";
  const isNonDeltaFullRound = rangeGapBackfill === null && (courseAdmission === null || courseAdmission?.round === 1 || courseAdmission?.fallbackFull === true);
  if (verifyEvidenceStatus === "diagnostic-only-full-verify-pending" && isNonDeltaFullRound) {
    if (allowMissingVerify === true) {
      return {
        verifyEvidenceStatus,
        verifyGateBypassed: true,
        verifyAdvisory: "Bypassed Full Verify preflight gate with --allow-missing-verify (diagnostic-only evidence attached; Full Verify still pending for this candidate). Run verify-evidence-producer.mjs --mode critic before final close so Critic and Verify do not contradict each other.",
      };
    }
    return {
      verifyEvidenceStatus,
      verifyAdvisory: "Diagnostic-only evidence attached (Full Verify pending for this candidate). Run verify-evidence-producer.mjs --mode critic and pass its output with --evidence before the full Critic round so Critic and Verify do not contradict each other.",
    };
  }
  return { verifyEvidenceStatus };
}

export function assertFullVerifyBeforeCritic({ verifyStatus, courseAdmission = null, rangeGapBackfill = null, profile = null, featureId = null, candidateCommit = "", allowMissingVerify = false }) {
  const isNonDeltaFullRound = rangeGapBackfill === null && (courseAdmission === null || courseAdmission?.round === 1 || courseAdmission?.fallbackFull === true);
  if (allowMissingVerify === true || verifyStatus?.verifyEvidenceStatus === "candidate-verify-present" || (profile !== "feature" && profile !== "epic") || !isNonDeltaFullRound) {
    return;
  }
  const verifyOut = evidenceRepairNames(featureId, candidateCommit)?.verifyOut ?? `evidence/critic-verify-${String(candidateCommit).slice(0, 12)}.json`;
  const verifyCmd = `node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic --base ${candidateCommit} --commit ${candidateCommit} --out ${verifyOut}`;
  const verifyEvidenceStatus = verifyStatus?.verifyEvidenceStatus ?? "diagnostic-only-full-verify-pending";
  const reason = `Full Verify evidence is required before Critic Round 1 on "${profile}" profile (status: ${verifyEvidenceStatus}).`;
  const repair = `Run ${verifyCmd}, register it with node \${PIPELINE_PLUGIN_ROOT}/scripts/register-feature-package.mjs --root <root> --add-verify-evidence ${verifyOut}, and commit ${verifyOut} plus the manifest in ONE evidence-only commit on top of ${candidateCommit.slice(0, 12)} (keep --candidate as ${candidateCommit}) BEFORE passing --evidence ${verifyOut}; or pass --full-verify ${verifyOut} to critic-diagnostic-evidence.mjs before registering with --add-diagnostic-evidence and committing. Explicit bypass: pass --allow-missing-verify.`;
  fail("CDP-VERIFY-EVIDENCE-REQUIRED", reason, {
    reason,
    repair,
    profile,
    candidateCommit,
    verifyEvidenceStatus,
    verifyOut,
    allowMissingVerifyFlag: "--allow-missing-verify",
  });
}

/** C107-M1: true when `prepare-dispatch.mjs critic --label` must auto-produce Round 1 Full Verify evidence. */
export function shouldAutoProduceR1FullVerify({ root, spec, candidate, evidencePaths = [], allowMissingVerify = false, priorCritic = null, deltaRequest = null, exists = existsSync, readFile = readFileSync } = {}) {
  if (allowMissingVerify === true || priorCritic !== null || deltaRequest !== null) return false;
  const specNorm = String(spec ?? "").replace(/\\/gu, "/");
  const specFeature = /^specs\/([^/]+)\//u.exec(specNorm)?.[1] ?? null;
  let state = null;
  for (const rel of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
    const abs = resolve(root, rel);
    if (!exists(abs)) continue;
    try {
      const parsed = JSON.parse(String(readFile(abs, "utf8")));
      if (isObject(parsed)) { state = parsed; break; }
    } catch { /* ignore unreadable state */ }
  }
  const profile = featureProfileFromState(state, { featureId: specFeature, specPath: specNorm });
  if (profile !== "feature" && profile !== "epic") return false;
  const pkgId = specFeature ?? (typeof state?.activeFeature?.id === "string" && state.activeFeature.id !== "" ? state.activeFeature.id : null);
  if (pkgId !== null) {
    const manifestAbs = resolve(root, `specs/${pkgId}/lifecycle.json`);
    if (exists(manifestAbs)) {
      try {
        const manifest = JSON.parse(String(readFile(manifestAbs, "utf8")));
        const hasPriorRound = Array.isArray(manifest?.artifacts) && manifest.artifacts.some((a) => {
          if (a?.class !== "candidate-evidence" || typeof a.path !== "string") return false;
          if (/\/critic-lineage-.*\.json$/u.test(a.path)) return true;
          try {
            const rec = JSON.parse(String(readFile(resolve(root, a.path), "utf8")));
            return Number.isSafeInteger(rec?.course?.reviewRound) && rec.course.reviewRound >= 1;
          } catch { return false; }
        });
        if (hasPriorRound) return false;
      } catch { /* ignore unreadable manifest */ }
    }
  }
  for (const relPath of evidencePaths) {
    const abs = resolve(root, relPath);
    if (!exists(abs)) continue;
    try {
      const doc = JSON.parse(String(readFile(abs, "utf8")));
      if (doc?.schema === "pipeline.verify-evidence.v0"
        && (doc?.selection?.mode ?? doc?.mode) === "critic"
        && doc?.exitCode === 0
        && (doc?.candidate?.commit ?? doc?.commit ?? candidate) === candidate) {
        return false;
      }
    } catch { /* ignore unreadable evidence */ }
  }
  return true;
}
