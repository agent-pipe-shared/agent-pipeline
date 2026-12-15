#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { readDispatchBudgetLaunchObservation } from "../lib/dispatch-budget-launch-observation.mjs";
import { CriticCorrectionInputBindingsError, PROJECT_STATE_CONVENTION_DIRECTORIES, PROJECT_STATE_CONVENTION_FILES, deriveCriticCorrectionInputBindings, historyPathsInBindings } from "../lib/critic-correction-input-bindings.mjs";
import { randomBytes } from "node:crypto";
import { CRITIC_DIAGNOSTIC_SCHEMA, inspectCriticVerifyDiagnostic, validateCriticDiagnostic } from "../lib/critic-diagnostic-evidence.mjs";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { describeArchitectureCurrencyRefusal, inspectArchitecturePushCurrency } from "../lib/architecture-push-currency.mjs";
import { isSafeTaskId } from "../lib/dispatch-record.mjs";
import { evaluateReviewAdmission, criticCoverageAdvisory, listUncoveredCriticRecords, terminalAuthoredDelivery, walkDispatchRecordsForReview } from "../lib/review-admission-read.mjs";
import { criticDisposition } from "../lib/critic-skip-decision.mjs";
import { SAFE_ID, admitRequestPlaceholderPaths } from "../lib/session-critic-finalizer-read.mjs";
import { SPLIT_MAX_ENTRIES, buildCriticSplit, criticReviewPaths, criticSizing } from "../lib/critic-split.mjs";
import { loadProjectRoutingRegistry } from "../lib/runner-profiles-v3.mjs";
import { criticRouteRefusal, readSignedSpecZones, zonesTouched } from "../lib/critic-zone.mjs";
import { CriticGuardrailDerivationError, deriveRequiredCriticGuardrails } from "../lib/critic-required-guardrails.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { CALIBRATION_PATHS, resolveAuthorityArtifactPath } from "../lib/project-authority-read.mjs";
import { RequirementTraceabilityError, evaluateRequirementTraceability } from "../lib/requirement-traceability.mjs";
import { COURSE_EVIDENCE_GAP_CODES, criticCourseDeclaresPredecessor, criticCourseParentDetail, criticCourseParentRepair, criticCourseRepair, deriveCriticCourseRegistrationCommit, locateCourseEvidenceGap, readCriticCourseAdmission } from "../lib/critic-course-admission.mjs";
import { CRITIC_DISPATCH_LIMITS, sha256Canonical } from "../lib/review-economy.mjs";
import { criticRunnerFromEnv, describeCriticRouteAssurance, isWslEnv } from "../lib/critic-route-assurance.mjs";
import { CCI_COMMAND_HINT, CRITIC_DISPATCH_PREFLIGHT_SCHEMA, CriticDispatchPreflightError, EVIDENCE_SWEEP_SCHEMA, OID, assertFullVerifyBeforeCritic, candidateBytes, candidateText, collectCandidateEvidence, compare, currentArtifactScope, diagnosticCaptureCommand, evidenceRepairNames, fail, featureProfileFromState, git, gitOrNull, inReviewedRange, isObject, localEvidence, normalizePath, observeSource, resolveBackfillEvidenceCandidate, resolveBase, resolveVerifyEvidenceStatus, roundOneRangeGapRefusal, sha256, sourceFailureCodes, uniquePaths, validateRangeGapBackfill, verifyCaptureCommand } from "../lib/critic-dispatch-preflight-cli-support.mjs";
import { resolveMiniDirectTaskId } from "../lib/critic-packet-preflight-read.mjs";

export { CRITIC_DISPATCH_PREFLIGHT_SCHEMA, CriticDispatchPreflightError, EVIDENCE_SWEEP_SCHEMA, enumerateEvidenceArtifacts } from "../lib/critic-dispatch-preflight-cli-support.mjs";
const DELTA_INPUT_SHAPE = '{"coordinatorImpactConfirmed":true,"impactAmbiguous":false,"pathInvariantMap":{"<changed path>":["<invariant-id>"]}}';
function checkCorrectionInputBindings(root, baseCommit, candidateCommit, reference, hint = CCI_COMMAND_HINT) {
  let derived;
  try {
    try { derived = deriveCriticCorrectionInputBindings({ repoRoot: root, base: baseCommit, head: candidateCommit }); }
    catch (error) {
      // A repository without a readable project calibration has no project-state class; retained results still count.
      if (error instanceof CriticCorrectionInputBindingsError && error.code === "CCI-CALIBRATION") {
        derived = deriveCriticCorrectionInputBindings({ repoRoot: root, base: baseCommit, head: candidateCommit, projectStateOptional: true });
      } else throw error;
    }
  } catch (error) {
    const code = error instanceof CriticCorrectionInputBindingsError ? error.code : "CCI-UNEXPECTED";
    const detail = error instanceof CriticCorrectionInputBindingsError ? `: ${error.detail}` : "";
    fail("CDP-CORRECTION-INPUT-REFUSED", `Fix the range and rerun the preflight; the bindings derivation refused it with ${code}${detail}.`);
  }
  // N41: a block-history-shaped file in the range collides with the Critic's reference boundary (CR-01a); refuse here, before anything is reserved.
  const historyPaths = historyPathsInBindings(derived);
  if (historyPaths.length > 0) {
    const reason = `The range changes block-history-shaped file(s) that are neither a built-in project-state record (${[...PROJECT_STATE_CONVENTION_FILES, ...PROJECT_STATE_CONVENTION_DIRECTORIES].join(", ")}) nor listed in criticFindingRecordPaths: ${historyPaths.join(", ")}. The Critic may not read history, so the review would stop after its packet was reserved.`;
    const repair = `Add ${historyPaths.map((path) => JSON.stringify(path)).join(", ")} to criticFindingRecordPaths in ${CALIBRATION_PATHS[0]} AND to its byte-equal mirror ${CALIBRATION_PATHS[1]} (each a PO-signed step), commit both, rebuild the candidate and rerun the preflight; or keep the file out of the reviewed range.`;
    fail("CDP-HISTORY-IN-RANGE", reason, { reason, paths: historyPaths, repair });
  }
  if (reference === null || reference === undefined) {
    // D223 (slice 3): no bindings file given, so the preflight uses its own in-memory derivation (the same function the derive verb calls)
    // and reports it, so the Critic packet and the evidence carry it. A given file is still compared below and never silently replaced.
    if (derived.exclusions.length === 0) return null;
    return { path: null, derived: true, digestSha256: derived.digestSha256, bindings: derived };
  }
  const path = normalizePath(reference, "correction input bindings path");
  if (!path.startsWith("scratch/")) fail("CDP-PATH", "correction input bindings path must be under scratch/.");
  let given;
  try { given = JSON.parse(localEvidence(root, path)); } catch { given = null; }
  if (!isObject(given) || given.digestSha256 !== derived.digestSha256 || sha256Canonical(given) !== sha256Canonical(derived)) {
    fail("CDP-CORRECTION-INPUT-STALE", `${hint}; the given bindings file is unreadable or does not match this range.`);
  }
  return { path, digestSha256: derived.digestSha256 };
}

function currentArtifactCoverage(root, candidate, byPath, scope) {
  return scope.paths.map((path) => {
    const file = byPath.get(path);
    if (!file || !file.readable) fail("CDP-SCOPE-PATH", `Current artifact is absent or unreadable in the candidate: ${path}`);
    const row = git(root, ["ls-tree", "-z", candidate, "--", path]);
    const match = row.match(/^(\d{6}) blob ([a-f0-9]+)\t/s);
    if (!match || !OID.test(match[2]) || !["100644", "100755"].includes(match[1])) {
      fail("CDP-SCOPE-MODE", `Current artifact is not a supported regular candidate file: ${path}`);
    }
    const bytes = candidateBytes(root, candidate, path);
    return { path, blobOid: match[2], sha256: sha256(bytes), mode: match[1] };
  });
}

function matchingCandidateEvidence(bytes, candidateCommit, candidateTree, path, root, spec, guardrails, diagnosticBase = null, backfillHead = null) {
  let value;
  try { value = JSON.parse(bytes); } catch { fail("CDP-EVIDENCE-JSON", `Evidence is not JSON: ${path}`); }
  // Verify evidence uses the candidate at its root, whereas Security and gate
  // evidence nest it below `candidate` with additional observation metadata.
  // Both forms are valid only when they bind this exact frozen commit/tree.
  const nested = value?.candidate;
  const binding = isObject(nested) && typeof nested.commit === "string" && typeof nested.tree === "string"
    ? nested
    : value;
  const resolved = resolveBackfillEvidenceCandidate({ root, candidateCommit, candidateTree, binding, backfillHead });
  if (resolved === null) {
    fail("CDP-EVIDENCE-BINDING", `Evidence is missing or stale for the exact candidate: ${path}`);
  }
  let diagnostic;
  try {
    const candidate = { commit: resolved.commit, tree: resolved.tree };
    const diagSpec = resolved.descendant ? { path: spec.path, sha256: sha256(candidateText(root, resolved.commit, spec.path)) } : spec;
    const diagGuardrails = resolved.descendant ? null : guardrails;
    if (value?.schema === "pipeline.verify-evidence.v0") diagnostic = inspectCriticVerifyDiagnostic(value, candidate);
    else if (value?.schema === CRITIC_DIAGNOSTIC_SCHEMA) diagnostic = validateCriticDiagnostic(value, { root, candidate, spec: diagSpec, guardrails: diagGuardrails });
    else {
      const reason = `${path} carries schema ${JSON.stringify(typeof value?.schema === "string" ? value.schema : null)}; security evidence is not admitted here. The admitted evidence schemas are pipeline.verify-evidence.v0 (Verify evidence of mode critic) and ${CRITIC_DIAGNOSTIC_SCHEMA} (scripts/critic-diagnostic-evidence.mjs)`;
      fail("CDP-EVIDENCE-SCHEMA", `Unsupported evidence schema: ${path}`, { reason, admittedSchemas: ["pipeline.verify-evidence.v0", CRITIC_DIAGNOSTIC_SCHEMA] });
    }
  } catch (error) {
    if (error instanceof CriticDispatchPreflightError) throw error;
    const diagnosticCode = error.code ?? "CDI-INVALID";
    if (diagnosticCode === "CDI-GUARDRAILS") {
      const requiredGuardrailPaths = guardrails.map((entry) => entry.path);
      // C73 S4b (1): what the diagnostic file lacks (a subset of the required list) and what it holds, from the validator's own comparison.
      const missingGuardrails = Array.isArray(error.missingPaths) ? error.missingPaths : requiredGuardrailPaths;
      const heldGuardrails = Array.isArray(error.heldPaths) ? error.heldPaths : [];
      // N43: a changed calibration makes `.claude/pipeline.json` required, and the shell guard refuses any command that names that protected path, so the
      // route is the producer's own derivation (`--base`), never a typed `--guardrail`. The exact base is the one this preflight derived the list over.
      const reason = diagnosticBase === null
        ? `${path} lacks required guardrails (${requiredGuardrailPaths.join(", ")}); this review has no commit base to derive them over, so re-produce the diagnostic with one --guardrail per listed path that is not a protected calibration path`
        : `${path} lacks required guardrails (${requiredGuardrailPaths.join(", ")}); the diagnostic lacks: ${missingGuardrails.join(", ")} and ${heldGuardrails.length === 0 ? "holds no guardrail" : `holds ${heldGuardrails.join(", ")}`}; the list is decided by --base (the producer derives it over the range base..candidate; a --guardrail adds only the path typed), so a repeat without --base ${diagnosticBase} repeats this refusal, and evidence is never overwritten: pass a new --log and --out name (CDI-OUTPUT-EXISTS otherwise). Re-produce the diagnostic so the producer derives the required guardrails itself: node \${PIPELINE_PLUGIN_ROOT}/scripts/critic-diagnostic-evidence.mjs --root <root> --spec <spec> --log <evidence log> --out <evidence file> --candidate ${candidateCommit} --base ${diagnosticBase} -- <command>; with --base it adds every required guardrail on its own, so never pass a protected calibration path by --guardrail (the shell guard refuses that command). Keep --base exactly as printed (this preflight's base; a base equal to the candidate derives an empty set). For a delta round the one call is node \${PIPELINE_PLUGIN_ROOT}/scripts/critic-delta-round.mjs --root <root> --spec <spec> --log <new log> --out <new file> --input <input.json> --base ${diagnosticBase} --commit -- <command> (delta input shape: ${DELTA_INPUT_SHAPE}): it checks the diagnostic's guardrails before anything is registered and makes the evidence commits itself. Produce it while HEAD is still the candidate or only evidence-only commits (a registration, an export, an addendum) follow it, and the tree is clean (CDI-DIRTY-CANDIDATE after a follow-up commit that is not evidence-only); a second diagnostic for the same candidate gives CCA-DELTA-BINDING until the delta request is registered again`;
      fail("CDP-EVIDENCE-MODE", `Invalid Critic diagnostic evidence: ${path}; the diagnostic lacks required guardrails: ${requiredGuardrailPaths.join(", ")}`, { diagnosticCode, requiredGuardrailPaths, missingGuardrails, heldGuardrails, diagnosticBase, reason });
    }
    // C66 WP-8 (S6 A, greenfield F12): with a feature package the refusal prints the capture command whole, the evidence path already under
    // specs/<feature>/evidence/ (the registration rule FPR-DIAG-PATH), so the repair is one command, not a search.
    const names = evidenceRepairNames(packageFeatureIdForSpec(root, candidateCommit, spec.path), candidateCommit);
    const reason = value?.schema === "pipeline.verify-evidence.v0"
      ? `A Verify evidence of mode critic is required (${diagnosticCode}); ${path} is not one. Produce it for the exact candidate: ${names === null ? "node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic --out <evidence file>" : verifyCaptureCommand(names, candidateCommit, diagnosticBase)}`
      : names === null
        ? `${path} is not a valid Critic diagnostic evidence (${diagnosticCode}); produce one with node \${PIPELINE_PLUGIN_ROOT}/scripts/critic-diagnostic-evidence.mjs, or pass a Verify evidence of mode critic (verify-evidence-producer.mjs --root <root> --mode critic --out <evidence file>)`
        : `${path} is not a valid Critic diagnostic evidence (${diagnosticCode}); repair with one command: ${verifyCaptureCommand(names, candidateCommit, diagnosticBase)}; or produce a diagnostic evidence: ${diagnosticCaptureCommand(names, spec.path, candidateCommit, diagnosticBase)}`;
    fail("CDP-EVIDENCE-MODE", `Invalid Critic diagnostic evidence: ${path}`, { diagnosticCode, reason });
  }
  return { path, sha256: sha256(bytes), candidate: { commit: resolved.commit, tree: resolved.tree }, diagnostic };
}

/**
 * C66 WP-8 (S4 B): a request commit reference that does not resolve (a retyped id) costs a whole Critic bootstrap when it surfaces in the
 * child. Returns the failing references of the request together, in --base, --candidate, --registration-commit order, with the fixed
 * candidate named; null when every reference holds. The registration commit must be the candidate or a commit after it (the evidence-only chain).
 */
function commitReferenceRefusal(root, { base, candidate, registrationCommit }) {
  const shown = (value) => String(value).slice(0, 100);
  const problems = [];
  let candidateCommit = null;
  if (typeof base === "string") { try { resolveBase(root, base); } catch { problems.push({ flag: "--base", value: shown(base), problem: "does not resolve to a commit" }); } }
  if (typeof candidate === "string") candidateCommit = gitOrNull(root, ["rev-parse", "--verify", `${candidate}^{commit}`]);
  if (candidateCommit === null && typeof candidate === "string") problems.push({ flag: "--candidate", value: shown(candidate), problem: "does not resolve to a commit" });
  if (typeof registrationCommit === "string") {
    const registration = gitOrNull(root, ["rev-parse", "--verify", `${registrationCommit}^{commit}`]);
    if (registration === null) problems.push({ flag: "--registration-commit", value: shown(registrationCommit), problem: "does not resolve to a commit" });
    else if (candidateCommit !== null && gitOrNull(root, ["merge-base", "--is-ancestor", candidateCommit, registration]) === null) problems.push({ flag: "--registration-commit", value: shown(registrationCommit), problem: "is not the candidate or a commit after it" });
  }
  if (problems.length === 0) return null;
  // A candidate that does not resolve is never replaced by HEAD: HEAD may be an evidence-only commit after the candidate. It is named as HEAD only.
  const checkedOutHead = candidateCommit === null ? gitOrNull(root, ["rev-parse", "--verify", "HEAD^{commit}"]) : null;
  const named = candidateCommit !== null ? `The fixed candidate of this round is ${candidateCommit}.`
    : `The given --candidate does not resolve; the checked-out HEAD is ${checkedOutHead}, which is the candidate unless evidence-only commits follow it.`;
  const reason = `Commit reference check, every failing reference at once: ${problems.map((entry) => `${entry.flag} ${entry.value} ${entry.problem}`).join("; ")}. ${named} Pass full 40-hex commit ids copied from git rev-parse, never retyped: --base is the previous reviewed commit, --candidate is the fixed candidate, --registration-commit is the evidence-only commit after it.`;
  const code = problems.some((entry) => entry.flag !== "--registration-commit") ? "CDP-GIT" : "CDP-COMMIT-REF";
  const error = new CriticDispatchPreflightError(code, `Commit reference does not resolve: ${problems.map((entry) => entry.flag).join(", ")}.`, { reason, unresolvedReferences: problems, fixedCandidate: candidateCommit, ...(candidateCommit === null ? { checkedOutHead } : {}) });
  sourceFailureCodes.set(error, code);
  return error;
}

/**
 * C66 CD3 (S4 B, second half): what a Critic child grades "not verifiable" or cannot open, knowable before dispatch. Every Goldfish commit
 * (`Dispatch: <id> (goldfish)` trailer, read by git's own trailer reader) of the reviewed range must have a dispatch record (taskId = the
 * trailer id) or the stripped authorship projection prepare-dispatch builds (ADR-0116); every --evidence path must exist on disk. Existence
 * only, never content. All misses come back as one CDP-INPUTS-MISSING refusal with the repair filled in; null when nothing is missing.
 */
function missingRequestInputs(root, { baseCommit, candidateCommit, scope, evidence }) {
  const missingEvidencePaths = evidence.filter((path) => { try { lstatSync(resolve(root, path)); return false; } catch (error) { return error?.code === "ENOENT"; } });
  const goldfish = [];
  const listed = scope !== null ? null : gitOrNull(root, ["log", "--reverse", "--format=%x1e%H%x1f%(trailers:key=Dispatch,valueonly)", baseCommit === null ? candidateCommit : `${baseCommit}..${candidateCommit}`]);
  for (const entry of (listed ?? "").split("\x1e")) {
    const [commit, trailers = ""] = entry.split("\x1f");
    for (const line of trailers.split(/\r?\n/u)) { const id = /^(\S+) \(goldfish\)$/u.exec(line.trim())?.[1]; if (id !== undefined) goldfish.push({ commit: commit.trim(), dispatchId: id }); }
  }
  let recorded = null;
  const covered = ({ dispatchId }) => {
    if (!isSafeTaskId(dispatchId)) return false;
    recorded ??= new Set(walkDispatchRecordsForReview(root, []).records.map(({ record }) => record?.taskId));
    return recorded.has(dispatchId) || existsSync(resolve(root, `scratch/critic-briefing/${String(baseCommit).slice(0, 12)}-${candidateCommit.slice(0, 12)}/stripped-dispatch/dispatch-record-${dispatchId}.stripped.json`));
  };
  const missingAuthorship = goldfish.filter((entry) => !covered(entry)).map((entry) => ({ ...entry, repair:
    `record that dispatch: node \${PIPELINE_PLUGIN_ROOT}/scripts/dispatch-record-write.mjs --repo-root <root> --attested-request <request.json> (a closed request {"schema":"pipeline.dispatch-attested-request.v1","briefingPath":"<briefing file>","handbackPath":"<hand-back file>","commits":${JSON.stringify(goldfish.filter(({ dispatchId }) => dispatchId === entry.dispatchId).map(({ commit }) => commit))}}), or node \${PIPELINE_PLUGIN_ROOT}/scripts/goldfish-host-commit-recover.mjs plan --root <root> --dispatch-id ${entry.dispatchId} --briefing <briefing file> --handback <hand-back file>` }));
  if (missingAuthorship.length === 0 && missingEvidencePaths.length === 0) return null;
  const reason = `Request inputs missing, every one at once. ${missingAuthorship.length === 0 ? "" : `Goldfish commits without a dispatch record or stripped authorship projection (a Critic child grades these "not verifiable" and the round is lost): ${missingAuthorship.map((entry) => `${entry.commit} (Dispatch: ${entry.dispatchId}); ${entry.repair}`).join(" | ")}. `}${missingEvidencePaths.length === 0 ? "" : `Evidence paths that do not exist: ${missingEvidencePaths.join(", ")}; produce them for the exact candidate ${candidateCommit} or correct the --evidence path. `}Nothing was dispatched.`;
  const error = new CriticDispatchPreflightError("CDP-INPUTS-MISSING", `Request inputs missing: ${missingAuthorship.length} Goldfish commit(s) without authorship record, ${missingEvidencePaths.length} missing evidence path(s).`, { reason, missingAuthorship, missingEvidencePaths });
  sourceFailureCodes.set(error, "CDP-INPUTS-MISSING");
  return error;
}

function requiredCandidateReadback(root, candidate, byPath, paths, label) {
  return paths.map((path) => {
    const file = byPath.get(path);
    if (!file || !file.readable) fail("CDP-CANDIDATE-PATH", `${label} is absent or unreadable in the candidate: ${path}`);
    const text = candidateText(root, candidate, path);
    return { path, blobOid: file.blobOid, sha256: sha256(text) };
  });
}

/**
 * Validate a complete Critic request without creating any durable or external
 * state. Evidence is a local, bounded JSON observation that binds the frozen
 * candidate; Spec and guardrails are always read from that candidate tree.
 */
export function preflightCriticDispatch({ root, base = null, candidate, specPath, guardrailPaths, evidencePaths, priorCriticEvidencePath = null, reviewScope = null, courseContext = null, correctionInputBindings = null, rangeGapBackfill = false, taskId = null }, observer = null) {
  let stage = "request", sourceCandidate = null, sourceSpecSha256 = null;
  try {
  if (typeof root !== "string" || root.length === 0 || typeof candidate !== "string") {
    // C71-P: a refusal that is made anyway also names the exact-range --base when it is missing, and carries the usage line.
    const missing = [...(typeof root !== "string" || root.length === 0 ? ["--root"] : []), ...(typeof candidate !== "string" ? ["--candidate"] : []), ...(reviewScope === null && typeof base !== "string" ? ["--base"] : [])];
    const reason = missing.length === 1 ? `${missing[0]} is required` : `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)} are required`;
    fail("CDP-INPUT", reason, { reason, missingFlags: missing, usage: cdpUsageLine(false) });
  }
  const realRoot = realpathSync(root);
  stage = "paths";
  const scope = reviewScope === null ? null : currentArtifactScope(reviewScope);
  if (scope === null && typeof base !== "string") fail("CDP-INPUT", "base is required for an exact-range review.", { reason: "--base is required for an exact-range review (a current-artifact review gives a review scope instead)", missingFlags: ["--base"], usage: cdpUsageLine(false) });
  if (scope !== null && base !== null) fail("CDP-SCOPE-MIXED", "Current-artifact scope cannot include a review base.");
  stage = "candidate";
  const registrationCommit = typeof courseContext?.registrationCommit === "string" ? courseContext.registrationCommit : null;
  let rangeBase, candidateCommit;
  try {
    rangeBase = scope === null ? resolveBase(realRoot, base) : null;
    candidateCommit = git(realRoot, ["rev-parse", "--verify", `${candidate}^{commit}`]);
  } catch (error) {
    // C66 WP-8: the same CDP-GIT, with every failing request reference named at once (a retyped id otherwise surfaces in the Critic child).
    const refusal = error instanceof CriticDispatchPreflightError && error.code === "CDP-GIT"
      ? commitReferenceRefusal(realRoot, { base: scope === null ? base : null, candidate, registrationCommit }) : null;
    throw refusal ?? error;
  }
  const baseCommit = rangeBase?.commit ?? null;
  const baseTree = rangeBase?.tree ?? null;
  if (registrationCommit !== null) {
    const refusal = commitReferenceRefusal(realRoot, { base: null, candidate: candidateCommit, registrationCommit });
    if (refusal !== null) throw refusal;
  }
  const candidateTree = git(realRoot, ["rev-parse", `${candidateCommit}^{tree}`]);
  if (![candidateCommit, candidateTree, ...(scope === null ? [baseTree] : [])].every((value) => OID.test(value))) fail("CDP-REF", "Git returned an invalid candidate binding.");
  if (baseCommit !== null && !OID.test(baseCommit)) fail("CDP-REF", "Git returned an invalid candidate binding.");
  sourceCandidate = { commit: candidateCommit, tree: candidateTree };
  if (scope === null && baseCommit === candidateCommit) fail("CDP-RANGE", "Critic base and candidate must be different commits.");
  let correctionInputEcho = null;
  let deferredBindingsRefusal = null;
  if (scope === null && baseCommit !== null) {
    try { correctionInputEcho = checkCorrectionInputBindings(realRoot, baseCommit, candidateCommit, correctionInputBindings); }
    catch (error) {
      // D204: a delta request may be admitted as an effective FULL round, which reviews the course genesis base .. candidate; its
      // bindings must cover that range, so a stale or missing file over the correction range is judged after the admission.
      const deferrable = courseContext?.deltaRequestPath != null && ["CDP-CORRECTION-INPUT-STALE", "CDP-CORRECTION-INPUT-REQUIRED"].includes(error?.code);
      if (!deferrable) throw error;
      deferredBindingsRefusal = error;
    }
  }

  stage = "paths";
  const spec = normalizePath(specPath, "spec path");
  const guardrails = uniquePaths(guardrailPaths, "guardrail path");
  const evidence = uniquePaths(evidencePaths, "evidence path");
  if (evidence.length === 0) {
    // Candidate 17 (Toolbox): the refusal carried no reason; name what is admitted, the exact producers and the flag that passes it.
    // C66 WP-8 (S6 A): with a feature package the refusal opens with the runnable capture command, the --out path already under specs/<feature>/evidence/.
    const names = evidenceRepairNames(packageFeatureIdForSpec(realRoot, candidateCommit, spec, isObject(courseContext) && typeof courseContext.featureId === "string" ? [courseContext.featureId] : []), candidateCommit);
    const verifyBase = priorCriticEvidencePath === null && !courseContext?.deltaRequestPath ? candidateCommit : baseCommit;
    const oneCommand = names === null
      ? ""
      : `Run this one command: ${verifyCaptureCommand(names, candidateCommit, verifyBase)} (then pass its --out file with --evidence). Note: on a feature package, Verify evidence alone stops with CCA-DETERMINISTIC-UNAVAILABLE unless registered Critic diagnostic evidence also binds ${candidateCommit}; to produce, register, and pass diagnostic evidence in one step, run: node \${PIPELINE_PLUGIN_ROOT}/scripts/prepare-dispatch.mjs critic-round prepare --root <root> --auto --label <label> -- <check>. `;
    const reason = `${oneCommand}No --evidence was given. Produce evidence for the exact candidate ${candidateCommit}, then pass it with --evidence <file> (repeatable): either a Verify evidence of mode critic (node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic --base <base> --commit ${candidateCommit} --out <evidence file>; for Round 1 full Verify use --base ${candidateCommit} --commit ${candidateCommit}, matching CDI-FULL-VERIFY) or a Critic diagnostic evidence (node \${PIPELINE_PLUGIN_ROOT}/scripts/critic-diagnostic-evidence.mjs, see its --help). Or run the one-command entry: node \${PIPELINE_PLUGIN_ROOT}/scripts/prepare-dispatch.mjs critic-round prepare --root <root> --auto --model-id <model>. Security evidence is not admitted here. Produce it while HEAD is the candidate (or only evidence-only commits follow it) and the tree is clean.`;
    // C29 A2 (test round 28d): each refusal of the Critic preparation revealed only the next prerequisite. The first refusal an agent meets
    // now lists the later ones in their fixed order, as push-init lists its unmet checks; the code, the stage and the field set of a
    // project without a map or a feature package are unchanged.
    const checks = evidenceRequiredPrerequisites(realRoot, candidateCommit, spec, courseContext);
    const mapFirst = checks.some((check) => check.id === "architecture-map" && check.ok === false)
      ? `Repair the architecture map FIRST (checks[0]): evidence binds to the exact candidate commit, so evidence produced before the map commit is stale and must be produced again. Then: ` : "";
    fail("CDP-EVIDENCE-REQUIRED", "At least one fresh candidate-evidence artifact is required.", { reason: `${mapFirst}${reason}`, ...(checks.length === 0 ? {} : { checks }) });
  }
  const prior = priorCriticEvidencePath === null ? null : normalizePath(priorCriticEvidencePath, "prior Critic evidence path");
  if (prior !== null && evidence.includes(prior)) fail("CDP-PRIOR-ALIASED", "Prior Critic evidence cannot satisfy fresh candidate evidence.");

  // The required-guardrail derivation lives in one shared module; the
  // requirement-map evaluation stays here and runs inside it, after governance.
  let requirementTraceability;
  let derived;
  try {
    derived = deriveRequiredCriticGuardrails({
      root: realRoot,
      candidate: candidateCommit,
      base: baseCommit ?? baseTree,
      changedPaths: scope === null ? null : scope.paths,
      explicitGuardrails: guardrails,
      onStage: (next) => { stage = next; },
      requirementPaths: ({ byPath }) => {
        try {
          requirementTraceability = evaluateRequirementTraceability({
            specPath: spec,
            candidate: { commit: candidateCommit, tree: candidateTree },
            candidateFiles: byPath,
            readCandidateFile: (path) => candidateBytes(realRoot, candidateCommit, path),
          });
        } catch (error) {
          if (error instanceof RequirementTraceabilityError) {
            fail("CDP-REQUIREMENT-MAP", `${error.code}: ${error.message}`);
          }
          throw error;
        }
        if (requirementTraceability.missingCriteria.length > 0) {
          const names = requirementTraceability.missingCriteria.map(({ id }) => id).join(", ");
          fail("CDP-REQUIREMENT-ABSENT", `Candidate is missing named requirements: ${names}`, {
            missingCriteria: requirementTraceability.missingCriteria,
          });
        }
        return requirementTraceability.mode === "declared" ? [requirementTraceability.map.path] : [];
      },
    });
  } catch (error) {
    if (error instanceof CriticGuardrailDerivationError) fail(error.code, error.message);
    throw error;
  }
  const { byPath, governance } = derived;
  const allGuardrails = derived.paths;
  stage = "candidate-files";
  const specReadback = requiredCandidateReadback(realRoot, candidateCommit, byPath, [spec], "Spec")[0];
  sourceSpecSha256 = specReadback.sha256;
  const guardrailReadback = requiredCandidateReadback(realRoot, candidateCommit, byPath, allGuardrails, "guardrail");
  // N25 / D208: guard-push refuses a final candidate whose declared public contracts changed after their concept
  // map, but only after Critic, Verify and the signatures were spent on it. Ask the same function here, before
  // evidence is read and long before any packet exists. No relief: the map must be committed and the candidate
  // rebuilt before review. It sits after the inventory/manifest/governance/spec readbacks so the Git-operation
  // order those stages are pinned on is unchanged. Only the STALE verdict refuses, as in push-init; a structurally
  // unverifiable map (`ok: false`) stays the final guard's refusal (the D208 decision names the stale map).
  const architectureCurrency = inspectArchitecturePushCurrency({ projectDir: realRoot, commit: candidateCommit });
  if (architectureCurrency.ok && architectureCurrency.stale) {
    const refusal = describeArchitectureCurrencyRefusal(architectureCurrency);
    fail("CDP-ARCHITECTURE-MAP-STALE",
      `The candidate needs a current architecture map before a Critic review. ${refusal.lines.join(" ")}`,
      { reason: refusal.lines.join("\n"), staleContracts: refusal.staleContracts, repair: refusal.remedy });
  }
  // K-30: the package may live under the feature id while the approved Spec stays in its earlier dated folder.
  const preferredIds = isObject(courseContext) && typeof courseContext.featureId === "string" ? [courseContext.featureId] : [];
  let featureId = packageFeatureIdForSpec(realRoot, candidateCommit, spec, preferredIds);
  let rangeGapBackfillBinding = null;
  if (rangeGapBackfill === true) {
    if (featureId === null || !byPath.has(`specs/${featureId}/lifecycle.json`)) {
      const headId = packageFeatureIdForSpec(realRoot, git(realRoot, ["rev-parse", "HEAD"]), spec, preferredIds);
      if (headId !== null) featureId = headId;
    }
    stage = "range-gap-backfill";
    rangeGapBackfillBinding = validateRangeGapBackfill({ realRoot, scope, baseCommit, candidateCommit, featureId, courseContext });
  }
  stage = "evidence";
  const missingInputs = missingRequestInputs(realRoot, { baseCommit, candidateCommit, scope, evidence });
  if (missingInputs !== null) throw missingInputs;
  const evidenceReadback = collectCandidateEvidence(evidence, (path) => matchingCandidateEvidence(localEvidence(realRoot, path), candidateCommit, candidateTree, path, realRoot, specReadback, guardrailReadback, baseCommit, rangeGapBackfillBinding?.headCommit ?? null));
  stage = "prior-evidence";
  const priorReadback = prior === null ? null : { path: prior, sha256: sha256(localEvidence(realRoot, prior)) };
  const sourceCoverage = scope === null ? null : currentArtifactCoverage(realRoot, candidateCommit, byPath, scope);

  // A feature package's retained immutable Critic lineage, not a caller's
  // declared round number, controls whether another model invocation is due.
  // Keep this read-only: the later session gate still owns packet/launch.
  let courseAdmission = null;
  let reviewBase = { commit: baseCommit, tree: baseTree };
  if (rangeGapBackfill !== true && featureId !== null && byPath.has(`specs/${featureId}/lifecycle.json`)) {
    stage = "critic-course";
    if (scope !== null) fail("CDP-COURSE-SCOPE", "A versioned feature Critic review requires an exact base-to-candidate range.");
    if (courseContext !== null && (!isObject(courseContext)
      // C30F-G4B: `successorOf` (the discarded predecessor, from --successor-of) is the one optional sixth key.
      || Object.keys(courseContext).sort().join() !== ["acceptedReference", "criterionLocator", "deltaRequestPath", "featureId", "registrationCommit", ...(Object.hasOwn(courseContext, "successorOf") ? ["successorOf"] : [])].join()
      || (Object.hasOwn(courseContext, "successorOf") && !(typeof courseContext.successorOf === "string" && PACKAGE_FEATURE_ID.test(courseContext.successorOf)))
      || typeof courseContext.featureId !== "string" || !OID.test(courseContext.registrationCommit ?? ""))) {
      fail("CDP-COURSE-CONTEXT", "Critic course context must be closed.");
    }
    const context = courseContext ?? { featureId, registrationCommit: candidateCommit,
      acceptedReference: null, criterionLocator: null, deltaRequestPath: null };
    const admission = readCriticCourseAdmission({ repoRoot: realRoot, featureId: context.featureId,
      baseCommit: baseCommit ?? baseTree, candidateCommit, registrationCommit: context.registrationCommit,
      requestedMode: context.deltaRequestPath === null ? "full" : "delta",
      acceptedReference: context.acceptedReference, criterionLocator: context.criterionLocator,
      deltaRequestPath: context.deltaRequestPath, ...(Object.hasOwn(context, "successorOf") ? { successorOf: context.successorOf } : {}) });
    if (admission?.decision?.status !== "admitted") {
      observeSource(observer, stage, "rejected", admission?.decision?.code ?? "CDP-COURSE-UNAVAILABLE", sourceCandidate, sourceSpecSha256);
      const gapCode = COURSE_EVIDENCE_GAP_CODES.includes(admission?.decision?.code);
      // C30F-G4: a CCA-MANIFEST-READ refusal of a manifest that declares a predecessor also names the successor route (one added sentence, no feature name).
      const manifestReadDetail = admission?.decision?.code === "CCA-MANIFEST-READ"
        ? { declaresPredecessor: criticCourseDeclaresPredecessor({ repoRoot: realRoot, featureId: context.featureId, commit: context.registrationCommit }) } : null;
      let repair = criticCourseRepair(admission?.decision?.code,
        gapCode ? locateCourseEvidenceGap({ repoRoot: realRoot, featureId: context.featureId, commit: context.registrationCommit }) : manifestReadDetail);
      // CCA-PARENT: name the last registered round and the base this preflight accepts, and the route that admits from here.
      const parentDetail = admission?.decision?.code === "CCA-PARENT"
        ? criticCourseParentDetail({ repoRoot: realRoot, featureId, candidateCommit, givenBase: baseCommit ?? baseTree }) : null;
      if (parentDetail !== null) repair = criticCourseParentRepair({ detail: parentDetail, candidate: candidateCommit, specPath: spec });
      // A generic-batch refusal carries its own repair text; without this the caller sees only the bare code.
      if (repair === null && admission?.decision?.code?.startsWith("CGB-") && typeof admission.decision.reason === "string") repair = admission.decision.reason;
      // C31-M2 (L10a): keep inner RE-DELTA-* reason and name the add-delta-request repair with DELTA_INPUT_SHAPE.
      const innerReason = typeof admission?.decision?.reason === "string" && admission.decision.reason !== "" ? admission.decision.reason : null;
      if (repair === null && String(admission?.decision?.code).startsWith("RE-DELTA-")) repair = `Correct the field the reason names in the delta request input file (example: ${DELTA_INPUT_SHAPE}) and register the request again: register-feature-package.mjs --root <root> --add-delta-request <input.json>, commit the registration, then rerun this preflight with the arguments that verb prints.`;
      if (typeof repair === "string" && ["CCA-DELTA-REQUIRED", "CCA-REQUESTED-MODE"].includes(admission?.decision?.code)) repair = `${repair} Delta input example: ${DELTA_INPUT_SHAPE}`;
      return Object.freeze({ schema: CRITIC_DISPATCH_PREFLIGHT_SCHEMA,
        status: admission?.decision?.status ?? "unavailable", code: admission?.decision?.code ?? "CDP-COURSE-UNAVAILABLE",
        ...(innerReason === null ? {} : { reason: innerReason }),
        ...(parentDetail === null ? {} : { detail: parentDetail }),
        ...(repair === null ? {} : { repair }),
        // CGR-02: the ready release of each open packet of an old round that holds this review unit (exact request, command and cost).
        ...(Array.isArray(admission?.decision?.releaseActions) ? { releaseActions: admission.decision.releaseActions } : {}),
        dispatch: { childCreated: false, packetCreated: false, stateMutated: false, spawnAuthorized: false } });
    }
    // Defense at the actual packet preflight: history may remain readable in
    // the historical four-round format, and the current policy (D190: one full review, then correction-DIFF reviews until PASS or a
    // PO decision, no round count) can produce a packet-ready result for this registered batch.
    const round = admission.budgets?.reviewRound;
    // D204: a round > 1 is requested as a delta; the admission may turn it into an effective FULL round (RE-DELTA-FALLBACK-FULL) when the
    // registered delta request moves a trust boundary or is impact-ambiguous. That is the only full round accepted after round 1.
    const fallbackFull = Number.isSafeInteger(round) && round > 1 && context.deltaRequestPath !== null
      && admission.decision.mode === "full" && admission.decision.code === "RE-DELTA-FALLBACK-FULL";
    const expectedMode = round === 1 ? "full" : Number.isSafeInteger(round) && round > 1 ? "delta" : null;
    // D190: no round count refuses a diff round; the mode must still match the round.
    if (expectedMode === null
      || admission.budgets.maxReviewRounds !== CRITIC_DISPATCH_LIMITS.criticRounds
      || (admission.decision.mode !== expectedMode && !fallbackFull)
      || (context.deltaRequestPath === null ? "full" : "delta") !== expectedMode) {
      // The code string stays CDP-COURSE-BUDGET (it is the typed key consumers match); it no longer means a spent budget (D190).
      const MODE_MISMATCH_NEXT_STEP = `No review count refuses a correction-DIFF round, and no Critic round is spent. Ask for the mode the round needs: round 1 is a full review (no delta request); every later round is a correction-DIFF review requested with a delta request over the range from the immediately previous reviewed candidate to the new candidate (a delta that moves a trust boundary or is impact-ambiguous is admitted as an effective full round). Delta input example: ${DELTA_INPUT_SHAPE}. If the request already matches, the admission limits differ from the dispatch limits: report that defect instead of retrying.`;
      fail("CDP-COURSE-BUDGET", `The requested review mode does not match the round of this registered batch: round 1 is a full review, every later round is a correction-DIFF review from the immediately previous reviewed candidate, and the admission limits must equal the dispatch limits. ${MODE_MISMATCH_NEXT_STEP}`,
        { nextStep: MODE_MISMATCH_NEXT_STEP });
    }
    if (admission.source?.reviewUnit?.specPath !== spec) {
      fail("CDP-COURSE-CONTEXT", "The registered review unit must bind the requested feature Spec.");
    }
    if (admission.courseIdentity.originalFeatureId !== featureId && context.featureId !== featureId) {
      fail("CDP-COURSE-CONTEXT", "Course identity does not bind the requested feature Spec.");
    }
    const { decision, ...subject } = admission;
    courseAdmission = Object.freeze({ featureId: context.featureId, registrationCommit: context.registrationCommit,
      sourceSha256: sha256Canonical(subject), decisionSha256: sha256Canonical(decision),
      round: admission.budgets.reviewRound, correctionCommits: admission.budgets.correctionCommitCount,
      ...(fallbackFull ? { fallbackFull: true, reason: admission.decision.reason ?? null, courseBase: baseCommit ?? baseTree } : {}) });
    // D204: the effective full round reviews the WHOLE feature range, course genesis base .. candidate (not the correction range).
    if (fallbackFull) {
      const genesisBase = admission.courseIdentity.genesisCandidate.base;
      reviewBase = { commit: genesisBase, tree: git(realRoot, ["rev-parse", `${genesisBase}^{tree}`]) };
    }
  }

  if (courseContext !== null && courseAdmission === null) fail("CDP-COURSE-CONTEXT", "Course context requires a registered feature package.");

  if (courseAdmission?.fallbackFull === true && scope === null && baseCommit !== null) {
    stage = "candidate";
    const genesis = reviewBase.commit;
    correctionInputEcho = checkCorrectionInputBindings(realRoot, genesis, candidateCommit, correctionInputBindings,
      `${CCI_COMMAND_HINT.replace("<base>", genesis)} (this round is an effective FULL round: its bindings cover the course genesis base ${genesis} to the candidate, not the correction range)`);
  } else if (deferredBindingsRefusal !== null) {
    stage = "candidate";
    throw deferredBindingsRefusal;
  }

  if (courseAdmission?.round === 1 && scope === null && baseCommit !== null && featureId !== null) {
    const preBaseUncovered = listUncoveredCriticRecords({ root: realRoot, range: { base: null, head: baseCommit } }).records;
    const uncoveredCommitSet = new Set(preBaseUncovered.map((entry) => entry?.candidateCommit).filter((c) => OID.test(c ?? "")));
    const coveredCommits = new Set();
    for (const { record } of walkDispatchRecordsForReview(realRoot, []).records) {
      const delivered = record?.outcome === "completed" || record?.outcomeClassification?.kind === "authored-commit" || record?.criticEvidence != null;
      if (!delivered) continue;
      for (const c of [record?.candidateCommit, ...(Array.isArray(record?.commits) ? record.commits : [])]) {
        if (OID.test(c ?? "") && !uncoveredCommitSet.has(c)) coveredCommits.add(c);
      }
    }
    const gap = roundOneRangeGapRefusal({ root: realRoot, featureId, baseCommit, candidateCommit, uncoveredRecords: preBaseUncovered, coveredCommits });
    if (gap !== null) fail("CDP-CRITIC-RANGE-GAP", gap.message, gap.details);
  }

  // N13: the dispatch record admission `session-critic-finalizer admit` applies later, asked now, so this tool no longer
  // says packet-ready for a task id that admit will refuse. Optional: without --task-id nothing changes.
  let reviewAdmission = null;
  if (taskId !== null) {
    if (scope !== null) fail("CDP-ARGUMENT", "--task-id needs an exact base-to-candidate range, not a review scope.");
    let admission = evaluateReviewAdmission({ root: realRoot, taskId, baseCommit, candidateCommit });
    if (!admission.ok && rangeGapBackfillBinding !== null && rangeGapBackfillBinding.headCommit !== candidateCommit) {
      const headAdmission = evaluateReviewAdmission({ root: realRoot, taskId, baseCommit, candidateCommit: rangeGapBackfillBinding.headCommit });
      if (headAdmission.ok) admission = headAdmission;
    }
    if (!admission.ok) {
      const readFindings = Array.isArray(admission.readFindings) ? admission.readFindings : [];
      const detail = readFindings.length > 0 ? readFindings.join("; ") : "no matching review admission target was found";
      const paths = [...new Set([...(Array.isArray(admission.pendingRecordPaths) ? admission.pendingRecordPaths : []), ...readFindings.flatMap((f) => (String(f).match(/(?:specs|evidence|backlog|project)\/[A-Za-z0-9._/-]+/gu) ?? []).map((p) => p.replace(/[.,;)]+$/u, "")))])];
      const msg = `Critic review admission would refuse task id ${taskId}: ${detail}`;
      fail("CDP-REVIEW-ADMISSION", msg, { reason: msg, taskId, readFindings, ...(paths.length > 0 ? { paths, path: paths[0] } : {}) });
    }
    reviewAdmission = { taskId, mode: admission.admittedByDescendant ? "descendant" : "exact" };
  }

  const result = {
    schema: CRITIC_DISPATCH_PREFLIGHT_SCHEMA,
    // This remains read-only. The ordinary session orchestrator is the next
    // authority: it launches one fresh Critic and then hands the closed result
    // to the runner-neutral durable finalizer. Native transports are optional.
    status: "packet-ready",
    ...(scope === null ? { base: { commit: reviewBase.commit, tree: reviewBase.tree } } : { reviewScope: scope, sourceCoverage }),
    candidate: { commit: candidateCommit, tree: candidateTree },
    ...(reviewAdmission === null ? {} : { reviewAdmission }),
    ...(correctionInputEcho === null ? {} : { correctionInputBindings: correctionInputEcho }),
    spec: specReadback,
    guardrails: guardrailReadback,
    governance,
    requirementTraceability,
    evidence: evidenceReadback,
    coordinatorOnly: { priorCriticEvidence: priorReadback, courseAdmission, ...(rangeGapBackfillBinding === null ? {} : { rangeGapBackfill: rangeGapBackfillBinding }) },
    dispatch: {
      mode: "path-only", childCreated: false, packetCreated: false, stateMutated: false,
      spawnAuthorized: false, requiredNextGate: "session-critic-dispatch",
      reviewerInput: {
        ...(scope === null ? { baseCommit: reviewBase.commit } : { reviewScope: scope }),
        candidateCommit,
        candidateTree,
        rulesetSha: candidateCommit, // the packet's object id (assertOid); the briefing names the loaded ruleset id (C55, lib/critic-briefing-build.mjs; D216A: no write-capable import here)
        specPath: specReadback.path,
        governanceConstraintPaths: governance.governance === null
          ? []
          : [governance.governance.guidelinesPath, governance.governance.policiesPath],
        guardrailPaths: guardrailReadback.map(({ path }) => path),
        evidencePaths: evidenceReadback.map(({ path }) => path),
      },
    },
  };
  observeSource(observer, "complete", "packet-ready", null, sourceCandidate, sourceSpecSha256);
  return result;
  } catch (error) {
    observeSource(observer, stage, "rejected", sourceFailureCodes.get(error) ?? "CDP-UNEXPECTED", sourceCandidate, sourceSpecSha256);
    throw error;
  }
}

/**
 * D212 (N33 D) early detection for the ready result that is PRINTED to a person or script: the Critic-required dispatch records whose
 * commit lies in the reviewed range (base, candidate] and that no Critic evidence covers yet, so the Critic dispatch can include them
 * and the addendum command is known before the feature close. Additive and advisory: the status stays packet-ready, nothing new
 * refuses, and `preflightCriticDispatch` itself is untouched. That separation is deliberate: the session finalizer binds the library
 * result by digest at admit and again at finalize, so a field that changes while a review runs (a record or an addendum written in
 * between) would turn this notice into a refusal there. The coverage rule is the shared evaluation; this only supplies the range.
 */
export function preflightCriticDispatchWithCoverage(input, observer = null) {
  const result = preflightCriticDispatch(input, observer);
  if (result?.status !== "packet-ready" || result.reviewScope !== undefined || typeof result.candidate?.commit !== "string") return result;
  const advisory = criticCoverageAdvisory(listUncoveredCriticRecords({ root: input.root, range: { base: result.base?.commit ?? null, head: result.candidate.commit } }));
  return advisory === null ? result : { ...result, criticCoverageAdvisory: advisory };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// G20-69 / G20-71 (candidate 20e, AC-108). Measured in a greenfield run: after `packet-ready` the coordinator spent about 15 tool calls reading the
// session finalizer's source to hand-build the request file `admit` takes (a closed key set, a lower-case project id, a 32-hex packet id, then the
// task id of the last slice's dispatch record), and a default-route (Opus) Critic dispatch was refused for lacking the MP-07 prompt lines.
// The PRINTED result now carries both. They live in this wrapper and not in `preflightCriticDispatch` for the same reason the coverage advisory does:
// the finalizer binds the library result by digest at admit and again at finalize, and a fresh packet id inside it would change that digest on every
// call. Everything stays read-only (no packet, no file, no state); the coordinator writes the request file itself.
// ---------------------------------------------------------------------------------------------------------------------------------------
const ADMIT_REQUEST_FILE = "scratch/session-critic-finalization-request.json";
const ADMIT_SCRIPT = "${PIPELINE_PLUGIN_ROOT}/scripts/session-critic-finalizer.mjs";
const ADMIT_REQUEST_V1 = "pipeline.session-critic-finalization-request.v1";
const ADMIT_REQUEST_V2 = "pipeline.session-critic-finalization-request.v2";
const ADMIT_REQUEST_V3 = "pipeline.session-critic-finalization-request.v3";
const TASK_ID_CANDIDATE_LIMIT = 25;
const fillPlaceholder = (path, hint) => `<FILL ${path}: ${hint}>`;

/** The calibration project name in the form admit accepts (SAFE_ID, lower case), or null. Read-only. */
// Read here rather than through repository-freshness.mjs, whose imports would take this preflight out of its write-free closure (CDPF086). The first readable calibration decides, as in calibrationProjectId.
function calibrationRepositoryMode(root) {
  for (const relativePath of CALIBRATION_PATHS) {
    try { return JSON.parse(readFileSync(resolve(root, relativePath), "utf8"))?.repositoryMode ?? null; } catch { /* no readable calibration at this path */ }
  }
  return null;
}

function calibrationProjectId(root) {
  for (const relativePath of CALIBRATION_PATHS) {
    try {
      const project = JSON.parse(readFileSync(resolve(root, relativePath), "utf8"))?.project;
      if (typeof project === "string" && SAFE_ID.test(project.toLowerCase())) return project.toLowerCase();
    } catch { /* no readable calibration at this path */ }
  }
  return null;
}

/**
 * The task ids the review admission would accept for this candidate: `matching` pass the same admission `--task-id` asks for (skipped when the
 * caller gave one). `appliedRows` maps each Critic-required record's task id to its applied Critic row, which is the trigger admit should carry.
 */
export function reviewAdmissionTaskIds({ root, baseCommit, candidateCommit, given = null }) {
  let scan;
  try { scan = walkDispatchRecordsForReview(root, []); } catch { return { matching: [], considered: [], appliedRows: new Map() }; }
  const exactIds = [], laterIds = [], appliedRows = new Map();
  for (const { record } of scan.records) {
    if (typeof record?.taskId !== "string" || !isSafeTaskId(record.taskId)) continue;
    let required = false;
    try { required = criticDisposition(record) === "required"; } catch { required = false; }
    if (!required) continue;
    appliedRows.set(record.taskId, record.criticRequired?.appliedRow);
    if (record.candidateCommit === candidateCommit) exactIds.push(record.taskId);
    // C68 D4 (F5): only a delivery inside the reviewed range is a candidate; a closed predecessor feature's record was proposed before (CGB-CONFLICT at admit).
    else if (terminalAuthoredDelivery(record) && inReviewedRange(root, record.candidateCommit, baseCommit, candidateCommit)) laterIds.push(record.taskId);
  }
  const considered = [...new Set([...exactIds, ...laterIds.slice(-TASK_ID_CANDIDATE_LIMIT)])].sort(compare);
  const matching = given !== null ? [] : considered.filter((taskId) => {
    try { return evaluateReviewAdmission({ root, taskId, baseCommit, candidateCommit }).ok === true; } catch { return false; }
  });
  return { matching, considered, appliedRows };
}

/** The active feature id of the project state, or null when the state names none (the host and the briefing read the same field, K-25). */
function activeFeatureIdFromState(root) {
  try {
    const statePath = resolveAuthorityArtifactPath("state", { rootDir: root })?.relPath;
    if (typeof statePath !== "string") return null;
    const id = JSON.parse(readFileSync(resolve(root, statePath), "utf8"))?.activeFeature?.id;
    return typeof id === "string" && PACKAGE_FEATURE_ID.test(id) ? id : null;
  } catch { return null; }
}

const PACKAGE_FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;

/**
 * Glossover K-30: the feature id of the package a feature Spec belongs to, at the candidate. The Spec's folder name when that folder holds
 * the package (the usual case). When the feature id changed after the design, the approved Spec stays in its earlier dated folder and the
 * package lives at specs/<feature id>/ binding that Spec (28e carry, K-25): then the first of `preferred` (the course context's feature id)
 * and the active feature id of the project state whose package at the candidate names exactly this Spec path. Otherwise the folder name.
 * Null only for a path outside specs/<folder>/. Read-only.
 */
/**
 * C29 A2: the ordered prerequisites a refused empty-evidence request still faces, read-only. `ok: false` is measured, `ok: null` is a
 * later step this preflight cannot observe yet (labelled "unchecked"). Empty when there is nothing beyond the evidence itself to name,
 * so the refusal of a project without a stale map or a feature package keeps its field set. Any fault leaves the list out, never the refusal.
 */
function evidenceRequiredPrerequisites(root, candidateCommit, specPath, courseContext) {
  try {
    const checks = [];
    const currency = inspectArchitecturePushCurrency({ projectDir: root, commit: candidateCommit });
    if (currency.ok && currency.stale) {
      const refusal = describeArchitectureCurrencyRefusal(currency);
      checks.push({ id: "architecture-map", ok: false, status: "stale", code: "CDP-ARCHITECTURE-MAP-STALE", remedy: refusal.remedy, staleContracts: refusal.staleContracts });
    }
    const featureId = packageFeatureIdForSpec(root, candidateCommit, specPath, isObject(courseContext) && typeof courseContext.featureId === "string" ? [courseContext.featureId] : []);
    let packaged = false;
    if (featureId !== null) { try { packaged = JSON.parse(candidateText(root, candidateCommit, `specs/${featureId}/lifecycle.json`)) !== null; } catch { packaged = false; } }
    if (checks.length === 0 && !packaged) return [];
    checks.push({ id: "candidate-evidence", ok: false, status: "missing", code: "CDP-EVIDENCE-REQUIRED", remedy: `produce evidence for ${candidateCommit} while HEAD is that commit (or only evidence-only commits follow it) and the tree is clean, and pass it with --evidence <file> (Round 1 full Verify uses --base ${candidateCommit} --commit ${candidateCommit}, matching CDI-FULL-VERIFY; see reason)` });
    if (packaged) {
      const evidenceDir = `specs/${featureId}/evidence/`;
      checks.push(
        { id: "diagnostic-evidence", ok: null, status: "unchecked", code: "CCA-DETERMINISTIC-UNAVAILABLE",
          remedy: `${diagnosticCaptureCommand(evidenceRepairNames(featureId, candidateCommit), specPath, candidateCommit, null)} (FPR-DIAG-PATH refuses a bare evidence/ path; --log and --out stay under ${evidenceDir}), both names new (CDI-OUTPUT-EXISTS: evidence is never overwritten), and --full-verify only with a FULL Verify evidence (CDI-FULL-VERIFY)` },
        { id: "diagnostic-registration", ok: null, status: "unchecked", code: "CCA-DETERMINISTIC-UNAVAILABLE",
          remedy: `node \${PIPELINE_PLUGIN_ROOT}/scripts/register-feature-package.mjs --root <root> --add-diagnostic-evidence <path> BEFORE committing (registration reads the working tree), then commit the artifact, its log and the manifest in ONE evidence-only commit` },
        { id: "registration-commit", ok: null, status: "unchecked", code: "CDP-ARGUMENT",
          remedy: "rerun this preflight with --evidence <file> and --registration-commit <full 40-hex id of that evidence-only commit>" },
        { id: "one-command-route", ok: null, status: "unchecked", code: null,
          remedy: `node \${PIPELINE_PLUGIN_ROOT}/scripts/prepare-dispatch.mjs critic-round prepare --root <root> --auto --model-id <model> (primary one-command entry), or node \${PIPELINE_PLUGIN_ROOT}/scripts/prepare-dispatch.mjs critic --root <root> --spec ${specPath} --base <ref> --candidate ${candidateCommit} --label <name> -- <check command> runs the diagnostic evidence, its registration and this preflight for you and stops once for the evidence-only commit (prepare-dispatch.mjs --help)` });
    }
    return checks.map((check, index) => ({ order: index + 1, ...check }));
  } catch {
    return [];
  }
}

function packageFeatureIdForSpec(root, candidateCommit, specPath, preferred = []) {
  const match = /^specs\/([^/]+)\//u.exec(specPath ?? "");
  if (match === null) return null;
  const manifest = (id) => { try { return JSON.parse(candidateText(root, candidateCommit, `specs/${id}/lifecycle.json`)); } catch { return null; } };
  if (manifest(match[1]) !== null) return match[1];
  const binds = (id) => {
    if (typeof id !== "string" || !PACKAGE_FEATURE_ID.test(id) || id === match[1]) return false;
    const value = manifest(id);
    return value?.feature?.id === id && Array.isArray(value.artifacts) && value.artifacts.some((artifact) => artifact?.class === "spec" && artifact.path === specPath);
  };
  for (const id of [...preferred, activeFeatureIdFromState(root)]) if (binds(id)) return id;
  // No named id: exactly one package at the candidate that binds this Spec path; none or several keep the folder name (nothing is guessed).
  const listed = gitOrNull(root, ["ls-tree", "-r", "--name-only", candidateCommit, "--", "specs"]);
  const ids = (listed ?? "").split("\n").map((line) => /^specs\/([^/]+)\/lifecycle\.json$/u.exec(line.trim())?.[1]).filter((id) => id !== undefined).slice(0, 512);
  const bound = ids.filter(binds);
  return bound.length === 1 ? bound[0] : match[1];
}

/** The feature package's rigor at the candidate (the close rule reads the same field), or null when there is no readable package. Read-only. */
function featureRigor(root, candidateCommit, specPath) {
  const id = packageFeatureIdForSpec(root, candidateCommit, specPath);
  if (id === null) return null;
  try { const value = JSON.parse(candidateText(root, candidateCommit, `specs/${id}/lifecycle.json`))?.feature?.rigor; return Number.isInteger(value) && value >= 0 ? value : null; } catch { return null; }
}

/** The Critic route cell of the PROJECT (its pipeline.user.yaml, C23), not the shipped registry; null when unreadable. No fallback is announced: this CLI's stderr protocol is closed. */
function criticRouteCell(root, env, registry, duty) {
  // Antigravity greenfield 2026-11-10: an Antigravity session got the Claude Opus lines (its own Critic route is a Gemini one). The cell is read for the runner the session really is.
  const detected = criticRunnerFromEnv(env);
  const runner = detected === "codex" || detected === "antigravity" ? detected : "claude";
  try { return (registry ?? loadProjectRoutingRegistry(root, { warn: () => {} })).duties?.[duty]?.[runner] ?? null; } catch { return null; }
}

/**
 * C71 F (ADR-0024 addendum 2026-11-29): the high-risk Critic duty is selected ONLY by a zone of the SIGNED Spec (`## Critical zones`, bytes bound by the plan approval and
 * read from the candidate commit) that the reviewed range touches; the trigger never selects it. Any fault is "no zone".
 */
function criticZoneSelection(root, result, specPath) {
  let state = null;
  try { state = JSON.parse(readFileSync(resolve(root, resolveAuthorityArtifactPath("state", { rootDir: root }).relPath), "utf8")); } catch { state = null; }
  const head = result.candidate.commit, base = result.base.commit ?? result.base.tree;
  const signed = readSignedSpecZones({ state, readBlob: (path) => candidateBytes(root, head, path), fallbackSpecPath: specPath });
  const names = gitOrNull(root, ["diff", "--name-only", base, head]);
  const files = names === null ? null : names.split("\n").filter((line) => line !== "");
  const touched = zonesTouched(signed.zones, files ?? []);
  return { signed, files, touched, highRisk: touched.length > 0 };
}

/** MP-07 prompt lines of the high-risk Critic route when this review is selected for it and the route resolves to an Opus model; null otherwise. */
function opusCriticPromptLines({ root, result, env, registry, selection }) {
  const cell = selection.highRisk ? criticRouteCell(root, env, registry, "critic_high_risk") : null;
  if (!isObject(cell) || cell.state === "unavailable" || !isObject(cell.selector) || typeof cell.selector.value !== "string" || !/opus/iu.test(cell.selector.value)) return null;
  const base = result.base.commit ?? result.base.tree, head = result.candidate.commit, { files } = selection;
  const modules = new Set((files ?? []).map((file) => file.split("/")[0]));
  const counts = files === null ? "" : ` (${files.length} changed file${files.length === 1 ? "" : "s"} in ${modules.size} top-level path${modules.size === 1 ? "" : "s"})`;
  return [
    `Batch scope (MP-07): the reviewed range ${base.slice(0, 12)}..${head.slice(0, 12)}${counts}, one batch.`,
    // CGR-20: the cell is what the route REQUESTS. Nothing at this point observes the effort that is applied, and the project calibration is
    // a different value that this line neither reads nor overwrites, so the line says "requests" and states the missing observation.
    // C71 F: the rationale names the declared zone (its glob only: the free-text reason of the Spec could trip the Antigravity contamination rule).
    `Rationale (MP-07): the registered Critic route duty.critic_high_risk requests ${cell.selector.value} at effort ${cell.effort}; it is used for critical architecture or security checks of this one batch only, because the signed Spec ${selection.signed.specPath} declares the critical zone ${selection.touched.map((zone) => zone.glob).join(", ")} (Critical zones) and this batch touches it. The applied effort is not observed by this packet: report the requested effort as requested, and name an applied effort only where a dispatch receipt shows it.`,
  ];
}

/**
 * The printed packet-ready result: the coverage result plus `admitRequest` (the complete closed request for `session-critic-finalizer.mjs admit`),
 * `admitCommand` (argv), `nextStep`, `taskIdResolution` when the task id could not be resolved, and `criticDispatchPromptLines` for an Opus route.
 * Only values the caller alone owns stay `<FILL path: hint>` placeholders, which admit refuses by name. A current-artifact review scope (admit
 * takes an exact range only) and every refusal are returned as they are. `deps` ({ env, registry, randomBytesFn }) is for tests.
 */
export function preflightCriticDispatchWithAdmitRequest(input, deps = {}) {
  const result = preflightCriticDispatchWithCoverage(input);
  if (result?.status !== "packet-ready" || result.reviewScope !== undefined || typeof result.candidate?.commit !== "string") return result;
  const root = realpathSync(input.root);
  const course = result.coordinatorOnly.courseAdmission;
  const backfill = result.coordinatorOnly.rangeGapBackfill ?? null;
  // admit re-runs the preflight over the range the CALLER gave; an effective full round reports the course genesis as its base instead.
  const requestBase = course?.fallbackFull === true ? course.courseBase : (result.base.commit ?? result.base.tree);
  const reviewer = result.dispatch.reviewerInput;
  let projectState = null;
  try {
    const stateRel = resolveAuthorityArtifactPath("state", { rootDir: root })?.relPath;
    if (typeof stateRel === "string") projectState = JSON.parse(readFileSync(resolve(root, stateRel), "utf8"));
  } catch { projectState = null; }
  const featureId = packageFeatureIdForSpec(root, result.candidate.commit, reviewer.specPath, isObject(input.courseContext) && typeof input.courseContext.featureId === "string" ? [input.courseContext.featureId] : []);
  const profile = featureProfileFromState(projectState, { featureId, specPath: reviewer.specPath });
  const verifyStatus = resolveVerifyEvidenceStatus({ evidence: result.evidence, courseAdmission: course, rangeGapBackfill: backfill, allowMissingVerify: input.allowMissingVerify === true });
  assertFullVerifyBeforeCritic({ verifyStatus, courseAdmission: course, rangeGapBackfill: backfill, profile, featureId, candidateCommit: result.candidate.commit, allowMissingVerify: input.allowMissingVerify === true });
  let taskId = result.reviewAdmission?.taskId ?? null;
  let taskIdResolution = null;
  let found = reviewAdmissionTaskIds({ root, baseCommit: course?.fallbackFull === true ? course.courseBase : result.base.commit, candidateCommit: result.candidate.commit, given: taskId });
  if (taskId === null && backfill !== null && found.matching.length === 0 && backfill.headCommit !== result.candidate.commit) {
    found = reviewAdmissionTaskIds({ root, baseCommit: result.base.commit, candidateCommit: backfill.headCommit, given: null });
  }
  if (taskId === null) {
    if (found.matching.length === 1) taskId = found.matching[0];
    else if (found.matching.length === 0 && found.considered.length === 0) taskId = resolveMiniDirectTaskId(root, { baseCommit: course?.fallbackFull === true ? course.courseBase : result.base.commit, candidateCommit: result.candidate.commit });
    if (taskId === null) {
      const candidateTaskIds = found.matching.length > 1 ? found.matching : found.considered;
      taskIdResolution = { status: "unresolved", candidateTaskIds,
        reason: `${found.matching.length > 1 ? "several dispatch records match" : "no single dispatch record matches"} this review candidate; rerun this preflight with --task-id <id> (the review admission is then checked here, before admit) or fill taskId; candidate task ids: ${candidateTaskIds.length === 0 ? "none found" : candidateTaskIds.join(", ")}` };
    }
  }
  // The trigger is the matched record's applied Critic row where admit has that trigger (T1 to T3); otherwise the strictest row, which admit itself
  // defaults to and which selects the high-risk Critic duty, so it can never lower a check.
  const appliedRow = taskId === null ? undefined : found.appliedRows.get(taskId);
  const trigger = ["T1", "T2", "T3"].includes(appliedRow) ? appliedRow : "T1";
  const selection = criticZoneSelection(root, result, reviewer.specPath);
  // C72 W1-D (B5): the tier hint follows the signed Spec like the duty does (criticDutyForPreflight): review tier by default, high-risk tier only for a touched signed zone, never opus otherwise.
  const tierHint = selection.highRisk ? "opus, the high-risk tier: the signed Spec declares a critical zone this diff touches" : "sonnet at effort high, the review tier (a higher tier only for a touched signed critical zone)";
  const request = {
    schema: backfill !== null ? ADMIT_REQUEST_V1 : course ? ADMIT_REQUEST_V2 : ADMIT_REQUEST_V3,
    taskId: taskId ?? fillPlaceholder("taskId", "the dispatch record task id, see taskIdResolution"),
    projectId: calibrationProjectId(root) ?? fillPlaceholder("projectId", "a lower-case project id, for example the calibration project name"),
    sessionId: fillPlaceholder("sessionId", "id of the fresh Critic session, lower case [a-z0-9._-]"),
    packetId: (deps.randomBytesFn ?? randomBytes)(16).toString("hex"),
    trigger,
    route: Object.fromEntries([["routeId", "route id of the Critic route, for example session-critic"], ["runner", "claude, codex or antigravity"], ["adapter", "route adapter of the runner"],
      ["provider", "model provider"], ["modelTier", `model tier of the Critic route: ${tierHint}`], ["effortTier", "effort tier of the Critic route"]].map(([key, hint]) => [key, fillPlaceholder(`route.${key}`, hint)])),
    review: {
      base: requestBase,
      candidate: result.candidate.commit,
      specPath: reviewer.specPath,
      guardrailPaths: reviewer.guardrailPaths,
      evidencePaths: reviewer.evidencePaths,
      priorCriticEvidencePath: result.coordinatorOnly.priorCriticEvidence?.path ?? null,
      ...(backfill !== null
        ? { rangeGapBackfill: true }
        : course
          ? { courseContext: input.courseContext ?? null }
          : { genericBatchRef: Object.fromEntries([["batchId", "batchRef.batchId printed by register-batch"], ["registrationSha256", "batchRef.registrationSha256 printed by register-batch"], ["memberSha256", "memberSha256 printed by register-batch"]]
            .map(([key, hint]) => [key, fillPlaceholder(`review.genericBatchRef.${key}`, hint)])) }),
      ...(typeof result.correctionInputBindings?.path === "string" ? { correctionInputBindings: result.correctionInputBindings.path } : {}),
    },
    verdictPath: fillPlaceholder("verdictPath", "repository-relative path of the JSON verdict the fresh Critic returns"),
    event: fillPlaceholder("event", "null, or an object with eventOutPath and featureId"),
  };
  // C71 F: a requested Opus Critic needs a signed, touched zone, and the normal Critic never runs above its route cell (typed refusals naming the Spec section).
  const refusal = criticRouteRefusal({ highRisk: selection.highRisk, signed: selection.signed, model: input.criticModel, effort: input.criticEffort,
    normalEffort: criticRouteCell(root, deps.env ?? process.env, deps.registry, "critic_normal")?.effort });
  if (refusal !== null) fail(refusal.code, refusal.reason, { reason: refusal.reason, criticZones: { status: selection.signed.status, specPath: selection.signed.specPath } });
  const promptLines = opusCriticPromptLines({ root, result, env: deps.env ?? process.env, registry: deps.registry, selection });
  // C22 (CGF-03, CGF-20) + C41 (WSL): what the planned route will really deliver and whether the close will need its own acknowledgement, stated now (printed only, like the fields above).
  const routeAssurance = describeCriticRouteAssurance({ runner: criticRunnerFromEnv(deps.env ?? process.env), trigger, rigor: featureRigor(root, result.candidate.commit, reviewer.specPath), packetId: request.packetId, launchRoute: deps.criticLaunchRoute ?? null, wsl: isWslEnv(deps.env ?? process.env, deps.platform ?? process.platform) });
  // G20-72: a range above the one named bound is split per module; `admit` rebuilds the identical object and binds its digest.
  const split = buildCriticSplit({ root, result });
  if (split !== null && split.entries.length > SPLIT_MAX_ENTRIES) {
    const reason = `This range needs ${split.entries.length} split entries, above the bound of ${SPLIT_MAX_ENTRIES} for one review round (${split.changedFileCount} changed files).`;
    fail("CDP-SPLIT-TOO-LARGE", reason, { reason, repair: "Review a narrower exact range (a later --base), or review the range in several delivery units." });
  }
  // C28-CRITIC-TOIL: what one Critic can read within its budget, said before the dispatch. Every part of a split is at or below the bound by construction; a range one Critic reads and
  // a current-artifact review scope (never split) can be above it, and then the notice names the figures instead of leaving the finding to a checkpoint in the middle of the review.
  const reviewPaths = split === null ? criticReviewPaths({ root, result }) : null;
  const sizingParts = split !== null ? split.entries.map((entry) => ({ id: entry.id, ...criticSizing(entry.paths.length) }))
    : result.reviewScope !== undefined ? [{ id: null, ...criticSizing(result.reviewScope.paths?.length ?? 0) }]
      : reviewPaths !== null ? [{ id: null, ...criticSizing(reviewPaths.length) }] : [];
  // 2026-11 greenfield reports: Antigravity Critics lost their first read to "path is not absolute". A prose line naming the root contradicted the
  // template's paths-only envelope and was dropped by the run; PO tile 2026-11-10: the envelope carries absolute paths instead (prepare-dispatch.mjs critic).
  const antigravity = criticRunnerFromEnv(deps.env ?? process.env) === "antigravity";
  // R9: the last moment a calibration commit is free: it then sits inside the reviewed range. After the last Critic round it ends the push's Critic carry (CVL-CARRY-CONTENT-CHANGED).
  const remotes = calibrationRepositoryMode(root) === "local-only" ? String(gitOrNull(root, ["remote"]) ?? "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean) : [];
  const nextStep = [
    ...(remotes.length === 0 ? [] : [`This project's calibration says repositoryMode local-only, but it has a remote (${remotes.join(", ")}). If the project is meant to be published, correct that BEFORE this Critic round, so the commit is inside the reviewed range: node \${PIPELINE_PLUGIN_ROOT}/scripts/repository-mode-promote.mjs --root <repo> --to remote-tracked, commit the paths it prints, then run this preflight again with the new candidate. After the last Critic round the same commit is still fine at the first push (the Critic carry admits exactly that one-token change; push-init offers the step and Verify runs again), so this is not a reason to hold the push.`]),
    ...(!antigravity ? [] : ["Build the Critic prompt with prepare-dispatch.mjs critic: on Antigravity it writes the template's paths-only envelope with absolute paths, because that runner's file tools read absolute paths only and the envelope takes no prose."]),
    `Write admitRequest verbatim as ${ADMIT_REQUEST_FILE} (JSON), replace only its placeholders (${admitRequestPlaceholderPaths(request).join(", ")}), then run admitCommand; admit refuses an unfilled placeholder by name.`,
    `trigger ${trigger} is ${trigger === appliedRow ? "the applied Critic row of the matched dispatch record" : "the strictest default (no matched record row of T1 to T3)"}; change it only if your Critic-required decision says otherwise.`,
    ...(taskIdResolution === null ? [] : [`taskId: ${taskIdResolution.reason}.`]),
    ...(course || backfill !== null ? [] : ["This review is no feature package, so it needs a registered generic batch: run session-critic-finalizer.mjs register-batch first and copy its batchRef and memberSha256 into review.genericBatchRef."]),
    ...(promptLines === null ? [] : ["The Critic route is Opus: the Critic dispatch prompt carries criticDispatchPromptLines (MP-07), or the dispatch policy refuses it; the briefing files of prepare-dispatch.mjs critic already hold them."]),
    ...(split === null ? [] : [`SPLIT: this range has ${split.changedFileCount} changed files, above the bound of ${split.maxChangedFiles} one Critic can read, so it is split (split.entries, ${split.entries.length} entries, plan ${split.plan.status}; bound exclusions and the delivery records named in the review protocol §2.2 are in no entry). Dispatch one Critic per split entry from the template, each with its entry's reviewerInput, its entry's batchScopeLine as the Batch scope (MP-07) line${promptLines === null ? "" : " (in place of criticDispatchPromptLines[0]; keep the rationale line)"} and the instruction to begin trajectory_evidence with its scopeMarker; run each entry's Critic once (a second run for an entry makes finalize refuse the round). When every child has returned, merge them without copying any verdict: node \${PIPELINE_PLUGIN_ROOT}/scripts/critic-split-merge.mjs --root <repo> --packet <packetId> --out <merged verdict file>; only for a child without a Source return, save split as a JSON file under scratch/ and pass --split <split file> and --child <entryId>=<verdict file> (one per entry) instead of --packet; admit binds the split, finalize takes the merged verdict as verdictPath and labels it source-issued only when every child returned through the Critic stop.`]),
    ...sizingParts.filter((part) => part.aboveBound).map((part) => `SIZE: ${part.notice}`),
  ].join(" ");
  return { ...result, admitRequest: request, admitCommand: ["node", ADMIT_SCRIPT, "admit", "--root", input.root, "--request", ADMIT_REQUEST_FILE], nextStep,
    ...(taskIdResolution === null ? {} : { taskIdResolution }), ...(promptLines === null ? {} : { criticDispatchPromptLines: promptLines }), ...(split === null ? {} : { split }),
    ...(!selection.highRisk ? {} : { criticHighRisk: { specPath: selection.signed.specPath, specSha256: selection.signed.specSha256, zones: selection.touched } }),
    criticSizing: { parts: sizingParts }, ...(reviewPaths === null ? {} : { criticReviewPaths: reviewPaths }),
    recommendedAgentType: selection.highRisk ? "critic-high-risk" : "critic", agentTypeGuidance: selection.highRisk ? "Signed critical zone touched: dispatch critic-high-risk." : "No signed critical zone touched: dispatch critic (NEVER critic-high-risk; high-risk without a touched zone is refused DISPATCH-CRITIC-HIGH-RISK-NO-ZONE).", routeAssurance, ...verifyStatus };
}

export function parseCriticDispatchPreflightArgs(argv) {
  const values = { guardrailPaths: [], evidencePaths: [], priorCriticEvidencePath: null, sweepEvidenceTaskId: null };
  const selectors = {};
  const problems = []; // C71-P: every argument fault of one call is collected and refused together, with the usage line of the form that was called
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--range-gap-backfill") { values.rangeGapBackfill = true; continue; }
    if (flag === "--allow-missing-verify") { values.allowMissingVerify = true; continue; }
    const value = argv[index + 1];
    if (["--root", "--base", "--candidate", "--spec", "--guardrail", "--evidence", "--prior-critic", "--sweep-evidence", "--registration-commit", "--accepted-contract", "--criterion-locator", "--delta-request", "--correction-input-bindings", "--task-id", "--successor-of", "--critic-model", "--critic-effort"].includes(flag) && value === undefined) { problems.push(`${flag} requires a value.`); break; }
    if (flag === "--correction-input-bindings") values.correctionInputBindings = value;
    else if (flag === "--critic-model") values.criticModel = value;
    else if (flag === "--critic-effort") values.criticEffort = value;
    else if (flag === "--task-id") {
      if (Object.hasOwn(values, "taskId")) problems.push("Duplicate --task-id.");
      else if (!isSafeTaskId(value)) problems.push("--task-id is not a safe task id.");
      else values.taskId = value;
    } else if (flag === "--root") values.root = value;
    else if (flag === "--base") values.base = value;
    else if (flag === "--candidate") values.candidate = value;
    else if (flag === "--spec") values.specPath = value;
    else if (flag === "--guardrail") values.guardrailPaths.push(value);
    else if (flag === "--evidence") values.evidencePaths.push(value);
    else if (flag === "--prior-critic") values.priorCriticEvidencePath = value;
    else if (flag === "--sweep-evidence") values.sweepEvidenceTaskId = value;
    else if (["--registration-commit", "--accepted-contract", "--criterion-locator", "--delta-request", "--successor-of"].includes(flag)) {
      if (Object.hasOwn(selectors, flag)) problems.push("Duplicate course selector.");
      // C30F-G4B: the discarded predecessor of a registered successor whose manifest holds supersedes:null; a safe feature id, checked against the State by the admission.
      else if (flag === "--successor-of" && !PACKAGE_FEATURE_ID.test(value)) problems.push("--successor-of takes the feature id of the discarded predecessor.");
      else selectors[flag] = value;
    } else problems.push(`Unknown argument: ${flag}; the preflight takes --root, --base, --candidate, --spec, --guardrail, --evidence, --prior-critic, --sweep-evidence, --task-id, --registration-commit, --accepted-contract, --criterion-locator, --delta-request, --successor-of, --correction-input-bindings, --critic-model and --critic-effort, each with a value, plus --range-gap-backfill and --allow-missing-verify${flag === "--range" ? "; there is no --range: pass the exact range as --base <base commit> --candidate <candidate commit>" : ""}.`);
    index += 1;
  }
  if (problems.length > 0) fail("CDP-ARGUMENT", problems.join(" "), { usage: cdpUsageLine(argv.includes("--sweep-evidence")) });
  if (values.allowMissingVerify === true && values.sweepEvidenceTaskId !== null) fail("CDP-ARGUMENT", "--allow-missing-verify cannot be mixed with --sweep-evidence.");
  if (values.rangeGapBackfill === true) {
    if (values.sweepEvidenceTaskId !== null) fail("CDP-ARGUMENT", "--range-gap-backfill cannot be mixed with --sweep-evidence.");
    if (Object.keys(selectors).length !== 0) fail("CDP-ARGUMENT", "--range-gap-backfill cannot be mixed with course selectors (--delta-request, --registration-commit, --accepted-contract, --criterion-locator, --successor-of).");
  }
  // D223 (slice 3): no --registration-commit given. The registration commit is the ONE commit after the candidate (an evidence-only chain, as
  // the admission's own transport check requires) at which the existing course admission admits the request; derived here, at parse time, so
  // every later step (admit, finalize, the reservation) sees the same explicit commit. None qualifying keeps today's behaviour; more than one
  // is refused, nothing is guessed. A caller-given commit (or --accepted-contract, hashed at that commit) is never replaced.
  if (values.rangeGapBackfill !== true && selectors["--registration-commit"] === undefined && selectors["--accepted-contract"] === undefined && values.sweepEvidenceTaskId === null
    && typeof values.root === "string" && typeof values.base === "string" && typeof values.candidate === "string") {
    const featureMatch = /^specs\/([^/]+)\//u.exec(values.specPath ?? "");
    const baseCommit = featureMatch === null ? null : gitOrNull(values.root, ["rev-parse", "--verify", `${values.base}^{commit}`]);
    const candidateCommit = baseCommit === null ? null : gitOrNull(values.root, ["rev-parse", "--verify", `${values.candidate}^{commit}`]);
    if (candidateCommit !== null) {
      const derivation = deriveCriticCourseRegistrationCommit({ repoRoot: values.root, featureId: packageFeatureIdForSpec(values.root, candidateCommit, values.specPath), baseCommit, candidateCommit,
        deltaRequestPath: selectors["--delta-request"] === undefined ? null : normalizePath(selectors["--delta-request"], "delta request"),
        ...(selectors["--successor-of"] === undefined ? {} : { successorOf: selectors["--successor-of"] }) });
      if (derivation.status === "derived") selectors["--registration-commit"] = derivation.commit;
      else if (derivation.status === "ambiguous") {
        const labels = derivation.commits.map((sha) => { const info = gitOrNull(values.root, ["show", "-s", "--format=%cs %s", sha]); return info ? `${sha} (${info.slice(0, 80)})` : sha; });
        const reason = `An exact registration commit is required: ${derivation.commits.length} commits qualify (${labels.join(", ")}); the preflight never picks one. Pass --registration-commit with the commit that registered the evidence of this round.`;
        fail("CDP-ARGUMENT", reason, { reason, registrationCommitDerivation: { status: "ambiguous", commits: derivation.commits } });
      }
    }
  }
  if (Object.keys(selectors).length !== 0) {
    if (values.sweepEvidenceTaskId !== null) fail("CDP-ARGUMENT", "Course selectors (--registration-commit, --accepted-contract, --criterion-locator, --delta-request, --successor-of) cannot be mixed with the evidence sweep: run the sweep without them, or the course review without the sweep flag.");
    if (!OID.test(selectors["--registration-commit"] ?? "")) fail("CDP-ARGUMENT", selectors["--registration-commit"] === undefined
      ? "An exact registration commit is required: --registration-commit <full 40-hex commit id>."
      : "--registration-commit takes an exact commit id, not a short or symbolic one: pass the full 40-hex commit id (git rev-parse <ref> prints it).",
      selectors["--registration-commit"] === undefined
        ? { repair: "If diagnostic evidence for this candidate has not been produced and registered yet, rerun prepare-dispatch.mjs critic-round prepare with --label <name> -- <check command> (produces and registers tracked evidence and derives the registration commit automatically); otherwise pass --registration-commit <full 40-hex commit id> naming the evidence-only commit that registered this round's diagnostic evidence." }
        : null);
    const match = /^specs\/([^/]+)\//u.exec(values.specPath ?? "");
    if (!match) fail("CDP-ARGUMENT", "Course selectors require a feature Spec: pass --spec specs/<feature id>/<spec file> (a path under specs/<feature id>/).");
    const acceptedPath = selectors["--accepted-contract"] === undefined ? null : normalizePath(selectors["--accepted-contract"], "accepted contract");
    const locatorPath = selectors["--criterion-locator"] === undefined ? null : normalizePath(selectors["--criterion-locator"], "criterion locator");
    let criterionLocator = null;
    if (locatorPath !== null) {
      try { criterionLocator = JSON.parse(localEvidence(values.root, locatorPath)); }
      catch { fail("CDP-ARGUMENT", "Criterion locator is unavailable: --criterion-locator <path> must name a readable JSON file inside the repository."); }
      if (!isObject(criterionLocator) || Object.keys(criterionLocator).sort().join() !== ["criterionId", "endByte", "excerptSha256", "schema", "sourcePath", "sourceSha256", "startByte"].join()) fail("CDP-ARGUMENT", "Criterion locator must be closed: the --criterion-locator file holds exactly the keys criterionId, endByte, excerptSha256, schema, sourcePath, sourceSha256, startByte.");
    }
    // K-30: the package's feature id at the candidate, not the Spec's folder name, when the approved Spec stayed in an earlier dated folder.
    const courseCandidate = typeof values.root === "string" && typeof values.candidate === "string" ? gitOrNull(values.root, ["rev-parse", "--verify", `${values.candidate}^{commit}`]) : null;
    values.courseContext = { featureId: courseCandidate === null ? match[1] : packageFeatureIdForSpec(values.root, courseCandidate, values.specPath), registrationCommit: selectors["--registration-commit"],
      acceptedReference: acceptedPath === null ? null : { schema: "pipeline.accepted-delivery-contract-reference.v1", path: acceptedPath,
        sha256: sha256(candidateBytes(values.root, selectors["--registration-commit"], acceptedPath)) },
      criterionLocator, deltaRequestPath: selectors["--delta-request"] === undefined ? null : normalizePath(selectors["--delta-request"], "delta request"),
      ...(selectors["--successor-of"] === undefined ? {} : { successorOf: selectors["--successor-of"] }) };
  }
  return values;
}

const CRITIC_PREFLIGHT_HELP = `Usage: critic-dispatch-preflight.mjs --root <dir> --spec <path> --base <ref> --candidate <full-oid> [--guardrail <path>]... [--evidence <path>]... [--task-id <id>] [--prior-critic <path>] [--delta-request <path>] [--registration-commit <full-oid>] [--successor-of <feature-id>] [--critic-model <model> --critic-effort <effort>] [--range-gap-backfill] [--allow-missing-verify]
       critic-dispatch-preflight.mjs --root <dir> --sweep-evidence <task-id>
       critic-dispatch-preflight.mjs --help | -h

Preflights a diff-scoped Critic review packet, derives split/delta sizing, and writes the finalization request template.
`;

/** C71-P: the usage line of the form that was called (the evidence sweep or the review), never the whole help. */
function cdpUsageLine(sweep) { return CRITIC_PREFLIGHT_HELP.split("\n")[sweep ? 1 : 0].replace(/^Usage:\s+|^\s+/u, ""); }

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    process.stdout.write(CRITIC_PREFLIGHT_HELP);
    process.exitCode = 0;
  } else try {
    const args = parseCriticDispatchPreflightArgs(argv);
    if (args.sweepEvidenceTaskId !== null) {
      const result = enumerateEvidenceArtifacts({ root: args.root, taskId: args.sweepEvidenceTaskId });
      process.stdout.write(`${JSON.stringify(result)}\n`);
    } else {
      const result = preflightCriticDispatchWithAdmitRequest(args);
      process.stdout.write(`${JSON.stringify(result)}\n`);
      if (result.status !== "packet-ready") process.exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(criticDispatchPreflightRefusalLine(error, { sweep: argv.includes("--sweep-evidence") }));
    process.exitCode = 1;
  }
}

/**
 * The one stderr line of a refused preflight, shared by the direct CLI and the observed controller so the two can never print different bytes
 * for the same refusal (the observed controller used to rebuild a bare line and dropped every reason and detail the producer carries).
 */
export function criticDispatchPreflightRefusalLine(error, { sweep = false } = {}) {
  const typed = error instanceof CriticDispatchPreflightError;
  const code = typed ? error.code : "CDP-UNEXPECTED";
  const details = typed ? error.details : null;
  return `${JSON.stringify({
    schema: sweep ? EVIDENCE_SWEEP_SCHEMA : CRITIC_DISPATCH_PREFLIGHT_SCHEMA,
    status: "rejected",
    code,
    // C18-8 (AC-239): a CDP-ARGUMENT refusal used to reach the caller as a bare code. Its human reason now rides on the same stderr line;
    // a reason a refusal already carries in its details is kept as it is.
    ...((code === "CDP-ARGUMENT" || code === "CDP-CORRECTION-INPUT-REFUSED") && typed ? { reason: error.message } : {}),
    ...(!sweep && details !== null ? details : {}),
    ...(sweep && typeof details?.usage === "string" ? { usage: details.usage } : {}),
  })}\n`;
}

/** Explicit opaque launch-context entry; no observer or authority injection. */
export function preflightCriticDispatchWithLaunchContext(input, options) {
  if (options === undefined || (isObject(options) && Object.keys(options).length === 0)
    || (isObject(options) && Object.keys(options).length === 1
      && Object.hasOwn(options, "hostDispatchContext") && options.hostDispatchContext === undefined)) {
    throw new CriticDispatchPreflightError("DBLO-CURRENT-HOST-UNAVAILABLE", "Launch observation refused.");
  }
  if (!isObject(options) || Object.keys(options).length !== 1 || !Object.hasOwn(options, "hostDispatchContext")) {
    throw new CriticDispatchPreflightError("DBLO-HANDLE-INVALID", "Launch observation refused.");
  }
  const observed = readDispatchBudgetLaunchObservation({ rootDir: input?.root,
    hostDispatchContext: options.hostDispatchContext });
  if (!observed.ok) throw new CriticDispatchPreflightError(observed.code, "Launch observation refused.");
  if (observed.value.status !== "working" && observed.value.status !== "not-applicable") {
    throw new CriticDispatchPreflightError(observed.value.code, "Launch observation refused.");
  }
  return preflightCriticDispatch(input);
}
