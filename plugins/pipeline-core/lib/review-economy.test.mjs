// SPDX-License-Identifier: SUL-1.0
import {
  COURSE_CATALOG_SHA256,
  COURSE_CATALOG_VERSION,
  COURSE_ELIMINATION_REASONS,
  COURSE_KINDS,
  CRITIC_REVIEW_ECONOMY_PROJECTION_SCHEMA,
  DIAGNOSTIC_TAIL_MAX_UTF8_BYTES,
  TRUSTED_ENVIRONMENT_CODES,
  admitCapacity,
  admitReviewAttempt,
  admitAuthenticatedReviewAttempt,
  buildCourseDecisionBrief,
  canonicalJson,
  classifyFailureEvidence,
  decideFailureAction,
  evaluateProgress,
  failureSignature,
  projectCriticReviewEconomy,
  sha256Canonical,
  validateCourseDecisionBrief,
  validateCourseDecisionIntent,
  validateCourseDecisionReceipt,
  validateWorkflowFallbackReceipt,
} from "./review-economy.mjs";
import * as reviewEconomy from "./review-economy.mjs";
import reviewAttemptSchema from "../scripts/review-attempt.schema.json" with { type: "json" };
import { compileCriticReviewLineage } from "./critic-review-lineage.mjs";
import { safePath } from "./critic-review-lineage-core.mjs";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { registerTestCaseCompletion } from "./test-case-completion.mjs";
registerTestCaseCompletion({cases: [{id: "REC001", name: "complete original synchronous review economy checks", run: () => {
const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const D = "d".repeat(64);
const COMMIT = "a".repeat(40);
const TREE = "b".repeat(40);
const HOST_DIAGNOSTIC = { exitCode: 1, signal: null, stdoutBytes: 10, stderrBytes: 20, stdoutOverflow: false, stderrOverflow: false, tailSha256: A, capturedTailBytes: 128 };
let checks = 0;
let failures = 0;
const scriptsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts");

function ok(name, condition) {
  checks += 1;
  if (condition) console.log(`PASS  ${name}`);
  else { failures += 1; console.error(`FAIL  ${name}`); }
}

function throws(name, fn) {
  let didThrow = false;
  try { fn(); } catch { didThrow = true; }
  ok(name, didThrow);
}

const failure = {
  faultDomain: "product",
  capabilityId: "critic",
  stage: "verify",
  runner: "host-native",
  stableErrorCode: "assertion-failed",
  exitCode: 1,
  signal: null,
  boundedTailSha256: A,
};

ok("RE01 canonical JSON sorts recursively", canonicalJson({ z: 1, a: { y: 2, b: 3 } }) === '{"a":{"b":3,"y":2},"z":1}');
ok("RE02 canonical digest ignores insertion order", sha256Canonical({ b: 1, a: 2 }) === sha256Canonical({ a: 2, b: 1 }));
throws("RE03 canonical JSON rejects unsafe numbers", () => canonicalJson({ unsafe: 0.5 }));
const signature = failureSignature(failure);
ok("RE04 failure signature is deterministic SHA-256", signature === failureSignature({ ...failure }) && /^[a-f0-9]{64}$/.test(signature));
ok("RE05 stable failure field changes signature", signature !== failureSignature({ ...failure, stableErrorCode: "schema-failed" }));
throws("RE06 raw/free-form failure text has no input channel", () => failureSignature({ ...failure, message: "private raw tail" }));
throws("RE07 absolute path has no signature input channel", () => failureSignature({ ...failure, path: "/home/person/project" }));

const noProduct = null;
const productEvidence = { productVerdict: { schemaValid: true, outcome: "failed" }, host: null };
ok("RE08 schema-valid product verdict classifies product", classifyFailureEvidence(productEvidence).faultDomain === "product");
ok("RE08a successful product result is not a failure classification", classifyFailureEvidence({ productVerdict: { schemaValid: true, outcome: "succeeded" }, host: null }).faultDomain === "unknown");
for (const code of TRUSTED_ENVIRONMENT_CODES.slice(0, 3)) {
  const classified = classifyFailureEvidence({
    productVerdict: noProduct,
    host: { structured: true, code, beforeProductStart: true, evidenceSha256: A, diagnostic: HOST_DIAGNOSTIC, calibration: null },
  });
  ok(`RE09 trusted host code ${code} classifies environment`, classified.faultDomain === "execution-environment");
}
const calibratedEvidence = {
  productVerdict: null,
  host: {
    structured: true,
    code: "host-sandbox-calibrated-transport-failure",
    beforeProductStart: true,
    evidenceSha256: A,
    diagnostic: HOST_DIAGNOSTIC,
    calibration: {
      fresh: true,
      exactHostCliVersionPrimitive: true,
      identicalControlDigests: true,
      liveSignatureMatched: true,
      receiptSha256: B,
    },
  },
};
ok("RE10 complete fresh exact calibration classifies environment", classifyFailureEvidence(calibratedEvidence).faultDomain === "execution-environment");
ok("RE11 stale calibration remains unknown", classifyFailureEvidence({ ...calibratedEvidence, host: { ...calibratedEvidence.host, calibration: { ...calibratedEvidence.host.calibration, fresh: false } } }).faultDomain === "unknown");
ok("RE12 product start before host fault remains unknown", classifyFailureEvidence({ productVerdict: null, host: { structured: true, code: TRUSTED_ENVIRONMENT_CODES[0], beforeProductStart: false, evidenceSha256: A, diagnostic: HOST_DIAGNOSTIC, calibration: null } }).faultDomain === "unknown");
ok("RE13 timeout/nonzero/free text alone remain unknown", classifyFailureEvidence({ productVerdict: null, host: { timeout: true, exitCode: 1, stderr: "sandbox failed" } }).faultDomain === "unknown");
ok("RE13a trusted code without bounded diagnostics remains unknown", classifyFailureEvidence({ productVerdict: null, host: { structured: true, code: TRUSTED_ENVIRONMENT_CODES[0], beforeProductStart: true, evidenceSha256: A, calibration: null } }).faultDomain === "unknown");
ok("RE13aa explicit null diagnostics remain unknown", classifyFailureEvidence({ productVerdict: null, host: { structured: true, code: TRUSTED_ENVIRONMENT_CODES[0], beforeProductStart: true, evidenceSha256: A, diagnostic: null, calibration: null } }).faultDomain === "unknown");
ok("RE13b any schema-valid nonfailure product result precludes environment reroute", classifyFailureEvidence({ productVerdict: { schemaValid: true, outcome: "blocked" }, host: { structured: true, code: TRUSTED_ENVIRONMENT_CODES[0], beforeProductStart: true, evidenceSha256: A, diagnostic: HOST_DIAGNOSTIC, calibration: null } }).faultDomain === "unknown");

const pathInvariantMap = { "src/a.mjs": ["INV-02", "INV-01"], "src/b.mjs": ["INV-03"] };
const delta = {
  round: 2,
  correctionCommits: 1,
  requestedMode: "delta",
  base: COMMIT,
  head: "c".repeat(40),
  tree: TREE,
  changedPaths: ["src/a.mjs", "src/b.mjs"],
  changedBehaviorClaims: ["behavior-one"],
  priorReceipt: { id: "receipt-01", sha256: A },
  pathInvariantMap,
  pathInvariantMapSha256: sha256Canonical(pathInvariantMap),
  coordinatorImpactConfirmed: true,
  trustBoundaryChanged: false,
  impactAmbiguous: false,
};
ok("RE14 first round is always full", admitReviewAttempt({ ...delta, round: 1, requestedMode: "full" }).mode === "full");
ok("RE15 additional full is refused", admitReviewAttempt({ ...delta, requestedMode: "full" }).code === "RE-FOLLOWUP-DELTA-REQUIRED");
const admittedDelta = admitReviewAttempt(delta);
ok("RE16 complete later evidence admits delta", admittedDelta.ok && admittedDelta.mode === "delta");
ok("RE17 delta derives stable sorted invariant impact", JSON.stringify(admittedDelta.affectedInvariantIds) === JSON.stringify(["INV-01", "INV-02", "INV-03"]));
ok("RE18 unknown changed path refuses fallback full", admitReviewAttempt({ ...delta, changedPaths: ["src/unknown.mjs"] }).mode === null);
ok("RE19 map digest drift refuses fallback full", admitReviewAttempt({ ...delta, pathInvariantMapSha256: B }).mode === null);
ok("RE20 prior receipt omission refuses fallback full", admitReviewAttempt({ ...delta, priorReceipt: null }).mode === null);
// QG-04 restatement (D204): RE21/RE22 used to pin a refusal of a moved trust boundary / ambiguous impact. The intent (a delta is never admitted for such a request, no flag is re-declared) stays; the outcome is an effective FULL round, not a refusal.
// QG-04 restatement (PO decision 2026-11-17, AC-108): trustBoundaryChanged no longer steers a diff round. An old request that carries it (true or false) is still read
// and is a delta round; a new request need not carry it; impactAmbiguous alone (RE22) keeps the effective FULL round.
const tbFallback = admitReviewAttempt({ ...delta, trustBoundaryChanged: true });
ok("RE21 a delta request carrying trustBoundaryChanged true is a delta round, not a full round, and names no fallback reason", tbFallback.ok === true && tbFallback.mode === "delta" && tbFallback.code === "RE-DELTA-ADMITTED" && tbFallback.reason === undefined);
const { trustBoundaryChanged: _tbDropped, ...deltaWithoutTb } = delta;
ok("RE21b a delta request WITHOUT trustBoundaryChanged is admitted as a delta round", (() => { const r = admitReviewAttempt(deltaWithoutTb); return r.ok === true && r.mode === "delta" && r.code === "RE-DELTA-ADMITTED"; })());
ok("RE21c an old record carrying trustBoundaryChanged false is still a delta round with the same invariants", JSON.stringify(admitReviewAttempt({ ...delta, trustBoundaryChanged: false })) === JSON.stringify(admitReviewAttempt(deltaWithoutTb)) && JSON.stringify(tbFallback) === JSON.stringify(admitReviewAttempt(deltaWithoutTb)));
ok("RE21d a supplied trustBoundaryChanged must still be a boolean", (() => { const r = admitReviewAttempt({ ...delta, trustBoundaryChanged: "yes" }); return r.ok === false && r.code === "RE-DELTA-BINDINGS-INVALID" && r.binding === "trustBoundaryChanged"; })());
ok("RE21e impactAmbiguous true still falls back to a full round when trustBoundaryChanged is absent or true", ["absent", true].every((tb) => { const r = admitReviewAttempt(tb === "absent" ? { ...deltaWithoutTb, impactAmbiguous: true } : { ...delta, trustBoundaryChanged: tb, impactAmbiguous: true }); return r.ok === true && r.mode === "full" && r.code === "RE-DELTA-FALLBACK-FULL" && r.reason === "impact-ambiguous"; }));
const ambFallback = admitReviewAttempt({ ...delta, impactAmbiguous: true });
ok("RE22 ambiguous impact is admitted as an effective full round, never as a delta", ambFallback.ok === true && ambFallback.mode === "full" && ambFallback.code === "RE-DELTA-FALLBACK-FULL" && ambFallback.reason === "impact-ambiguous");
ok("RE22b fallback still demands valid structural bindings and names the failing one", (() => { const r = admitReviewAttempt({ ...delta, trustBoundaryChanged: true, priorReceipt: null }); return r.ok === false && r.code === "RE-DELTA-BINDINGS-INVALID" && r.binding === "priorReceipt"; })());
ok("RE22c fallback needs the coordinator impact confirmation", (() => { const r = admitReviewAttempt({ ...delta, impactAmbiguous: true, coordinatorImpactConfirmed: false }); return r.ok === false && r.binding === "coordinatorImpactConfirmed"; })());
ok("RE22d a delta with an invalid prior receipt stays refused and names it", (() => { const r = admitReviewAttempt({ ...delta, priorReceipt: { id: "x", sha256: "nope" } }); return r.ok === false && r.code === "RE-DELTA-BINDINGS-INVALID" && r.binding === "priorReceipt"; })());
// C31-M2 (L10a): a refused delta binding names the field and the expected form in `reason` (the course admission projection forwards `reason`, not `binding`), and an unknown path names the path.
ok("RE22e every structural delta binding refusal carries a reason that names the field and its expected form", [
  ["changedBehaviorClaims", { ...delta, changedBehaviorClaims: ["bad claim!"] }, /bare ids/u],
  ["priorReceipt", { ...delta, priorReceipt: null }, /\{ id, sha256 \}/u],
  ["pathInvariantMap", { ...delta, pathInvariantMap: { "src/a.mjs": [] } }, /non-empty list of invariant ids/u],
  ["pathInvariantMapSha256", { ...delta, pathInvariantMapSha256: "0".repeat(64) }, /sha256 of the canonical/u],
  ["coordinatorImpactConfirmed", { ...delta, coordinatorImpactConfirmed: false }, /true/u],
  ["impactAmbiguous", { ...delta, impactAmbiguous: "no" }, /true or false/u],
].every(([binding, attempt, form]) => { const r = admitReviewAttempt(attempt); return r.code === "RE-DELTA-BINDINGS-INVALID" && r.binding === binding && typeof r.reason === "string" && r.reason.includes(binding) && form.test(r.reason) && /register-feature-package\.mjs/u.test(r.reason); }));
ok("RE22f an unknown changed path is refused naming the path and the field that fixes it", (() => { const r = admitReviewAttempt({ ...delta, changedPaths: [...delta.changedPaths, "src/new.mjs"] }); return r.code === "RE-DELTA-UNKNOWN-PATH" && typeof r.reason === "string" && r.reason.includes("src/new.mjs") && r.reason.includes("pathInvariantMap"); })());
// C31-M11 (L10a part 1; AC-112 is the closest accepted criterion): registered pipeline evidence paths stay in changedPaths (the Critic sees them) but need no invariant key.
const lineagePath = "specs/feature-x/evidence/critic-lineage-0123.json";
const withEvidence = { ...delta, changedPaths: [...delta.changedPaths, lineagePath] };
ok("RE22g a changed path that the course classified as registered evidence needs no key, and the invariant impact is unchanged", (() => { const r = admitReviewAttempt({ ...withEvidence, evidencePaths: [lineagePath] }); return r.ok === true && r.mode === "delta" && r.code === "RE-DELTA-ADMITTED" && JSON.stringify(r.affectedInvariantIds) === JSON.stringify(admittedDelta.affectedInvariantIds); })());
ok("RE22h without evidencePaths the same unkeyed path is refused exactly as before (the strict rule is the default)", (() => { const r = admitReviewAttempt(withEvidence); return r.code === "RE-DELTA-UNKNOWN-PATH" && r.reason.includes(lineagePath); })());
ok("RE22i an unkeyed behaviour path is still refused when other paths are evidence, and the refusal names only that path", (() => { const r = admitReviewAttempt({ ...withEvidence, changedPaths: [...withEvidence.changedPaths, "src/new.mjs"], evidencePaths: [lineagePath] }); return r.code === "RE-DELTA-UNKNOWN-PATH" && r.reason.includes("src/new.mjs") && !r.reason.includes(lineagePath); })());
ok("RE22j a map that also keys an evidence path (what the registration verb still writes) gives the same decision as before", (() => { const map = { ...pathInvariantMap, [lineagePath]: ["INV-09"] }; const a = admitReviewAttempt({ ...withEvidence, pathInvariantMap: map, pathInvariantMapSha256: sha256Canonical(map), evidencePaths: [lineagePath] }); const b = admitReviewAttempt({ ...withEvidence, pathInvariantMap: map, pathInvariantMapSha256: sha256Canonical(map) }); return a.ok === true && JSON.stringify(a) === JSON.stringify(b) && a.affectedInvariantIds.includes("INV-09"); })());
ok("RE22k evidencePaths must be a duplicate-free list of changed paths, otherwise the binding is refused by name", [[lineagePath], "src/a.mjs,src/b.mjs", [lineagePath, lineagePath], [42]].every((bad, index) => { const attempt = index === 0 ? { ...delta, evidencePaths: bad } : { ...withEvidence, evidencePaths: bad }; const r = admitReviewAttempt(attempt); return r.ok === false && r.code === "RE-DELTA-BINDINGS-INVALID" && r.binding === "evidencePaths" && r.reason.includes("evidencePaths"); }));
// C73 G4b (1) (AC-264 is the closest accepted criterion; Codex greenfield 070_15, CX7): the same form rules the admission applies are readable from the INPUT of a delta request, so the registration verb refuses before it writes.
ok("RE-G4B-1a a claim list and a map whose ids are bare tokens have no input problem", typeof reviewEconomy.deltaInputBindingProblems === "function" && reviewEconomy.deltaInputBindingProblems({ changedBehaviorClaims: ["inv-1", "INV_2.a"], pathInvariantMap: { "src/a.mjs": ["inv-1"], "src/b.mjs": [] } }).length === 0);
ok("RE-G4B-1b every offender is named with its field, its path and the expected form: a written-out claim, a duplicate id, a path that is no repository path", (() => {
  const problems = reviewEconomy.deltaInputBindingProblems?.({ changedBehaviorClaims: ["not a bare id!", "fine-id"], pathInvariantMap: { "src/a.mjs": ["the guard refuses a stale plan"], "src/b.mjs": ["dup", "dup"], "../escape.mjs": ["ok-id"] } });
  if (!Array.isArray(problems)) return false;
  const text = JSON.stringify(problems);
  return problems.length === 4 && text.includes("not a bare id!") && text.includes("the guard refuses a stale plan") && text.includes("src/b.mjs") && text.includes("../escape.mjs") && problems.every((entry) => ["changedBehaviorClaims", "pathInvariantMap"].includes(entry.binding) && typeof entry.problem === "string" && entry.problem.length > 0);
})());
ok("RE23 D190 no round count (here the fourth) creates a course gate for a diff round",admitReviewAttempt({ ...delta, round: 4 }).courseGateRequired !== true);
// D190: the old cap now gates only a FULL request; a diff round past it is admitted.
ok("RE24 fourth Critic round creates course gate for a full request", admitReviewAttempt({ ...delta, round: 5, requestedMode: "full" }).courseGateRequired === true);
ok("RE24d D190 a diff round past the old round cap is admitted", admitReviewAttempt({ ...delta, round: 5 }).mode === "delta" && admitReviewAttempt({ ...delta, round: 9 }).ok === true);
ok("RE25 D190 no correction-commit count (here the third) creates a course gate for a diff round", admitReviewAttempt({ ...delta, correctionCommits: 3 }).courseGateRequired !== true);
ok("RE26 fourth correction commit creates course gate for a full request", admitReviewAttempt({ ...delta, correctionCommits: 4, requestedMode: "full" }).courseGateRequired === true);
ok("RE26d2 D190 a diff round past the old correction-commit cap is admitted", admitReviewAttempt({ ...delta, correctionCommits: 4 }).mode === "delta");

for (const round of [2, 3, 4]) {
  ok(`RE26a round ${round} admits only a bound correction DIFF`, admitReviewAttempt({ ...delta, round, correctionCommits: round - 1 }).mode === "delta");
  ok(`RE26b round ${round} refuses another full review`, admitReviewAttempt({ ...delta, round, requestedMode: "full" }).ok === false);
  ok(`RE26c round ${round} refuses empty DIFF`, admitReviewAttempt({ ...delta, round, changedPaths: [] }).ok === false);
}
ok("RE26d accepted actual PASS criterion cannot extend the four-review budget", admitAuthenticatedReviewAttempt({ attempt: { ...delta, round: 5, requestedMode: "full" }, acceptedCriterion: { ok: true } }).code === "RE-CRITIC-ROUND-LIMIT");

const criticPath = "plugins/pipeline-core/lib/critic-review-lineage.mjs";
const criticEdge = "critic-packet-claim";
function criticPacket({ packetId, base, commit, tree, diffSha256, requestSha256 }) {
  return {
    packetId,
    request: { projectId: "pipeline", taskId: "nova-a5", trigger: "T1" },
    candidate: { base, commit, tree },
    diff: { base, commit, path: ".git/review.diff", bytes: 1, sha256: diffSha256 },
    diffPaths: [criticPath],
    bindings: { requestSha256, diffPathsSha256: C, governanceSha256: D },
  };
}
function criticPackages() {
  return [{
    id: "nova-a5",
    subjectSha256: A,
    changedPaths: [criticPath],
    integrationEdges: [criticEdge],
  }];
}
function criticCoverage(complete) {
  return {
    changedPaths: [criticPath],
    acceptanceIds: ["NVA-A54-9"],
    integrationEdges: [criticEdge],
    complete,
    receiptSha256: complete ? B : null,
  };
}
const criticPacket1 = criticPacket({
  packetId: "1".repeat(32),
  base: "1".repeat(40),
  commit: "2".repeat(40),
  tree: "3".repeat(40),
  diffSha256: A,
  requestSha256: B,
});
const criticFinding = {
  id: "private:finding:1",
  priorFindingId: null,
  severity: "high",
  status: "open",
  evidenceSha256: C,
};
const criticFirst = compileCriticReviewLineage({
  packet: criticPacket1,
  reviewId: "private:review:1",
  parent: null,
  packages: criticPackages(),
  coverage: criticCoverage(true),
  lane: { laneId: "private-lane-id", contextSha256: A, evidenceSha256: B },
  verdict: { status: "findings", schemaValid: true, resultSha256: D, failure: null },
  findings: [criticFinding],
  correction: null,
  invalidation: { kind: "none", reason: null, evidenceSha256: null },
  reviewAttempt: { round: 1, correctionCommits: 0, requestedMode: "full" },
});
const criticPacket2 = criticPacket({
  packetId: "2".repeat(32),
  base: criticPacket1.candidate.commit,
  commit: "4".repeat(40),
  tree: "5".repeat(40),
  diffSha256: C,
  requestSha256: D,
});
const criticMap = { [criticPath]: ["INV-01"] };
const criticSecond = compileCriticReviewLineage({
  packet: criticPacket2,
  reviewId: "private:review:2",
  parent: criticFirst,
  packages: criticPackages(),
  coverage: criticCoverage(true),
  lane: { laneId: "private-lane-id-2", contextSha256: B, evidenceSha256: C },
  verdict: { status: "no-findings", schemaValid: true, resultSha256: A, failure: null },
  findings: [{ ...criticFinding, priorFindingId: criticFinding.id, status: "fixed", evidenceSha256: D }],
  correction: {
    commit: criticPacket2.candidate.commit,
    deltaSha256: criticPacket2.diff.sha256,
    impactSha256: sha256Canonical([criticEdge]),
  },
  invalidation: { kind: "none", reason: null, evidenceSha256: null },
  reviewAttempt: {
    round: 2,
    correctionCommits: 1,
    requestedMode: "delta",
    base: criticPacket2.candidate.base,
    head: criticPacket2.candidate.commit,
    tree: criticPacket2.candidate.tree,
    changedPaths: [criticPath],
    changedBehaviorClaims: ["acceptance-delta"],
    priorReceipt: { id: "review-receipt", sha256: A },
    pathInvariantMap: criticMap,
    pathInvariantMapSha256: sha256Canonical(criticMap),
    coordinatorImpactConfirmed: true,
    trustBoundaryChanged: false,
    impactAmbiguous: false,
  },
});
const criticProjectionResult = projectCriticReviewEconomy([criticFirst, criticSecond]);
ok("RE26a A5 projection exposes exact bounded course and convergence counts", criticProjectionResult.ok
  && criticProjectionResult.projection.schema === CRITIC_REVIEW_ECONOMY_PROJECTION_SCHEMA
  && criticProjectionResult.projection.consumption.reviewRounds === 2
  && criticProjectionResult.projection.consumption.correctionCommits === 1
  && criticProjectionResult.projection.consumption.fullReviews === 1
  && criticProjectionResult.projection.consumption.deltaReviews === 1
  && criticProjectionResult.projection.status === "converged");
ok("RE26b A5 projection derives severity/disposition metrics without raw private lineage fields", criticProjectionResult.projection.findings.bySeverity.high === 1
  && criticProjectionResult.projection.findings.byDisposition.fixed === 1
  && !JSON.stringify(criticProjectionResult.projection).includes(criticPath)
  && !JSON.stringify(criticProjectionResult.projection).includes(criticFinding.id)
  && !JSON.stringify(criticProjectionResult.projection).includes(criticFirst.lane.laneId));
ok("RE26c retained stage receipts are occurrence counts and never become a PASS verdict", criticProjectionResult.projection.retainedStages.coverageReceipts === 2
  && criticProjectionResult.projection.retainedStages.laneEvidence === 2
  && criticProjectionResult.projection.retainedStages.resultDigests === 2
  && criticProjectionResult.projection.status !== "pass");
const criticFailed = compileCriticReviewLineage({
  packet: criticPacket1,
  reviewId: "failed-review",
  parent: null,
  packages: criticPackages(),
  coverage: criticCoverage(false),
  lane: { laneId: "failed-lane", contextSha256: A, evidenceSha256: B },
  verdict: { status: "failed", schemaValid: false, resultSha256: A, failure: "empty" },
  findings: [],
  correction: null,
  invalidation: { kind: "none", reason: null, evidenceSha256: null },
  reviewAttempt: { round: 1, correctionCommits: 0, requestedMode: "full" },
});
const failedProjection = projectCriticReviewEconomy([criticFailed]);
ok("RE26d empty output remains a typed failure metric, not converged", failedProjection.ok
  && failedProjection.projection.failures.empty === 1
  && failedProjection.projection.status === "failed"
  && failedProjection.projection.verdicts.noFindings === 0);
ok("RE26e projection rejects free-form lineage roots", projectCriticReviewEconomy([{ ...criticFirst, rawFinding: "private" }]).ok === false);
function rehashCriticRecord(record, mutate) {
  const changed = structuredClone(record);
  mutate(changed);
  const core = structuredClone(changed);
  delete core.recordSha256;
  changed.recordSha256 = sha256Canonical(core);
  return changed;
}
ok("RE26f newly rehashed null candidate cannot converge", projectCriticReviewEconomy([
  rehashCriticRecord(criticFirst, (record) => { record.candidate = null; }),
]).ok === false);
ok("RE26g newly rehashed empty package plan cannot converge", projectCriticReviewEconomy([
  rehashCriticRecord(criticFirst, (record) => { record.packages = []; }),
]).ok === false);
ok("RE26h newly rehashed non-independent lane cannot converge", projectCriticReviewEconomy([
  rehashCriticRecord(criticFirst, (record) => { record.lane.independent = false; }),
]).ok === false);
const badCourse = rehashCriticRecord(criticFirst, (record) => { record.course.reviewRound = 2; });
const badFinding = rehashCriticRecord(criticSecond, (record) => { record.findings[0].status = "open"; });
const badCoverage = rehashCriticRecord(criticSecond, (record) => {
  record.coverage.complete = false;
  record.coverage.receiptSha256 = null;
});
ok("RE26i course, finding and coverage semantics are validated beyond record digest",
  projectCriticReviewEconomy([badCourse]).ok === false
  && projectCriticReviewEconomy([criticFirst, badFinding]).ok === false
  && projectCriticReviewEconomy([criticFirst, badCoverage]).ok === false);

const baseAction = {
  failure,
  counters: { productRetryCount: 0, environmentRerouteCount: 0 },
  priorFailureSignatures: [],
  recoveredOriginChain: false,
  classificationEvidence: productEvidence,
  failoverAdmission: null,
};
ok("RE25 first product failure may retry exactly once", decideFailureAction(baseAction).action === "product-retry" && decideFailureAction(baseAction).nextProductRetryCount === 1);
ok("RE25a unproven product label cannot consume retry", decideFailureAction({ ...baseAction, classificationEvidence: { productVerdict: null, host: null } }).code === "RE-PRODUCT-UNPROVEN");
const repeated = decideFailureAction({ ...baseAction, counters: { productRetryCount: 1, environmentRerouteCount: 0 }, priorFailureSignatures: [signature] });
ok("RE26 repeated product signature creates course gate", repeated.action === "course-gate" && repeated.repeatedSignature === true);
ok("RE27 different product signature after consumed budget also gates", decideFailureAction({ ...baseAction, failure: { ...failure, stableErrorCode: "other-failure" }, counters: { productRetryCount: 1, environmentRerouteCount: 0 } }).action === "course-gate");
ok("RE28 fallback product failure blocks without retry", decideFailureAction({ ...baseAction, recoveredOriginChain: true }).action === "product-blocker");
ok("RE29 unknown never retries", decideFailureAction({ ...baseAction, failure: { ...failure, faultDomain: "unknown" } }).action === "unknown-blocker");
const environmentFailure = { ...failure, faultDomain: "execution-environment", stableErrorCode: "sandbox-bootstrap" };
ok("RE30 unproven environment declaration remains unknown", decideFailureAction({ ...baseAction, failure: environmentFailure }).code === "RE-ENVIRONMENT-UNPROVEN");
const failoverAction = {
  ...baseAction,
  failure: environmentFailure,
  counters: { productRetryCount: 1, environmentRerouteCount: 0 },
  classificationEvidence: {
    productVerdict: null,
    host: { structured: true, code: TRUSTED_ENVIRONMENT_CODES[0], beforeProductStart: true, evidenceSha256: A, diagnostic: HOST_DIAGNOSTIC, calibration: null },
  },
  failoverAdmission: {
    recoverySlotAvailable: true,
    narrowRouteAvailable: true,
    frozenBindingsMatch: true,
    permissionsNarrowed: true,
    mayDelegate: false,
    originLaneId: "origin-lane",
    originDispatchId: "dispatch-01",
    revision: 4,
    environmentEvidenceSha256: A,
    narrowingContractSha256: B,
  },
};
const routed = decideFailureAction(failoverAction);
ok("RE31 first trusted environment fault routes once", routed.action === "environment-failover" && routed.nextEnvironmentRerouteCount === 1);
ok("RE32 failover identities are deterministic and distinct", routed.fallbackLaneId !== "origin-lane" && routed.fallbackDispatchId !== "dispatch-01" && routed.fallbackLaneId === decideFailureAction(failoverAction).fallbackLaneId);
ok("RE33 environment failover preserves product retry count", routed.productRetryCount === 1 && routed.sameLaneRetryProhibited === true);
ok("RE34 second environment occurrence gates", decideFailureAction({ ...failoverAction, counters: { productRetryCount: 1, environmentRerouteCount: 1 } }).action === "course-gate");
ok("RE34a proven environment course gate keeps origin lane closed", decideFailureAction({ ...failoverAction, counters: { productRetryCount: 1, environmentRerouteCount: 1 } }).sameLaneRetryProhibited === true);
ok("RE34b mismatched environment evidence cannot reroute", decideFailureAction({ ...failoverAction, failoverAdmission: { ...failoverAction.failoverAdmission, environmentEvidenceSha256: B } }).action === "course-gate");
ok("RE35 missing recovery slot gates", decideFailureAction({ ...failoverAction, failoverAdmission: { ...failoverAction.failoverAdmission, recoverySlotAvailable: false } }).action === "course-gate");
ok("RE36 delegating fallback gates", decideFailureAction({ ...failoverAction, failoverAdmission: { ...failoverAction.failoverAdmission, mayDelegate: true } }).action === "course-gate");

const progress0 = { boundTreeChanges: 0, verifiedOutputBytes: 0, traceBytes: 0, completedTestSteps: 0, deliveredResultBytes: 0 };
const progress1 = { ...progress0, traceBytes: 1 };
ok("RE37 any monotonic component advances lease", evaluateProgress(progress0, progress1, { nowMs: 100, lastProgressAtMs: 10, stagnationIntervalMs: 50 }).lastProgressAtMs === 100);
ok("RE38 unchanged vector before interval is not stagnant", evaluateProgress(progress0, progress0, { nowMs: 40, lastProgressAtMs: 10, stagnationIntervalMs: 50 }).stagnant === false);
const diagnostic = { exitCode: null, signal: null, stdoutBytes: 10, stderrBytes: 20, stdoutOverflow: false, stderrOverflow: true, tailSha256: A, capturedTailBytes: DIAGNOSTIC_TAIL_MAX_UTF8_BYTES };
const stagnant = evaluateProgress(progress0, progress0, { nowMs: 60, lastProgressAtMs: 10, stagnationIntervalMs: 50 }, diagnostic);
ok("RE39 unchanged vector at interval is stagnant with bounded diagnostics", stagnant.stagnant === true && stagnant.diagnostic.tailSha256 === A);
ok("RE40 progress regression fails closed", evaluateProgress(progress1, progress0, { nowMs: 100, lastProgressAtMs: 10, stagnationIntervalMs: 50 }).ok === false);
ok("RE41 heartbeat/running fields have no progress channel", evaluateProgress({ ...progress0, running: true }, progress0, { nowMs: 100, lastProgressAtMs: 10, stagnationIntervalMs: 50 }).ok === false);
ok("RE42 tail above 4096 bytes is rejected", evaluateProgress(progress0, progress0, { nowMs: 60, lastProgressAtMs: 10, stagnationIntervalMs: 50 }, { ...diagnostic, capturedTailBytes: 4097 }).ok === false);

const capacity = { candidateFrozen: false, sandboxedWork: true, availableSlots: 2, criticSlotReserved: true, recoverySlotReserved: true, reviewRouteAvailable: true, unavailabilityPolicy: "defer", preauthorizedFallbackAvailable: false, preauthorizedFallbackEvidenceSha256: null };
ok("RE43 one free slot admits non-frozen sandboxed work without role reservations", admitCapacity({ ...capacity, availableSlots: 1, criticSlotReserved: false, recoverySlotReserved: false }).action === "continue");
ok("RE44 one free slot admits work with only the legacy Critic reservation", admitCapacity({ ...capacity, availableSlots: 1, criticSlotReserved: true, recoverySlotReserved: false }).action === "continue");
ok("RE45 one free slot admits work with only the legacy recovery reservation", admitCapacity({ ...capacity, availableSlots: 1, criticSlotReserved: false, recoverySlotReserved: true }).action === "continue");
ok("RE45a one free slot admits work with both legacy reservations", admitCapacity({ ...capacity, availableSlots: 1, criticSlotReserved: true, recoverySlotReserved: true }).action === "continue");
const noCapacity = admitCapacity({ ...capacity, availableSlots: 0, criticSlotReserved: false, recoverySlotReserved: false });
ok("RE45b non-frozen work without an available slot is refused with typed capacity blocker", noCapacity.action === "capacity-blocker" && noCapacity.code === "RE-CAPACITY-NO-AVAILABLE-SLOT");
const noSandboxCapacity = admitCapacity({ ...capacity, candidateFrozen: true, availableSlots: 0, criticSlotReserved: false, recoverySlotReserved: false });
ok("RE45c sandboxed work without an available slot is refused with typed capacity blocker", noSandboxCapacity.action === "capacity-blocker" && noSandboxCapacity.code === "RE-CAPACITY-NO-AVAILABLE-SLOT");
ok("RE45d frozen non-sandboxed work stays admissible with zero available slots", admitCapacity({ ...capacity, candidateFrozen: true, sandboxedWork: false, availableSlots: 0, criticSlotReserved: false, recoverySlotReserved: false }).action === "continue");
ok("RE46 unavailable route defaults to defer", admitCapacity({ ...capacity, reviewRouteAvailable: false }).action === "defer");
ok("RE47 only evidence-bound preauthorized route may substitute", admitCapacity({ ...capacity, reviewRouteAvailable: false, unavailabilityPolicy: "preauthorized-fallback", preauthorizedFallbackAvailable: true, preauthorizedFallbackEvidenceSha256: A }).action === "preauthorized-fallback");
ok("RE47a unbound fallback availability still defers", admitCapacity({ ...capacity, reviewRouteAvailable: false, unavailabilityPolicy: "preauthorized-fallback", preauthorizedFallbackAvailable: true }).action === "defer");
ok("RE48 unavailable mapped fallback still defers", admitCapacity({ ...capacity, reviewRouteAvailable: false, unavailabilityPolicy: "preauthorized-fallback", preauthorizedFallbackAvailable: false }).action === "defer");
ok("RE48a malformed fallback evidence is refused as invalid capacity input", admitCapacity({ ...capacity, reviewRouteAvailable: false, unavailabilityPolicy: "preauthorized-fallback", preauthorizedFallbackAvailable: true, preauthorizedFallbackEvidenceSha256: "invalid" }).code === "RE-CAPACITY-SHAPE");

function option(kind, index) {
  return {
    optionId: `option-${index}`,
    kind,
    equivalenceKey: `course-${index}`,
    expectedOutcome: `outcome-${index}`,
    scopeDelta: { add: [], modify: [], remove: [] },
    requiredEvidence: [{ id: `evidence-${index}`, sha256: A }],
    timeCost: { minimumMinutes: 0, maximumMinutes: 30, confidence: "medium" },
    residualRisk: `risk-${index}`,
    securityAssuranceClaims: [],
    claimImpact: { addedClaims: [], removedClaims: [], retainedNonClaims: ["os-isolation"] },
    reversibility: "reversible",
    authority: kind === "stop" || kind === "defer" ? "po" : "coordinator",
    permittedOperations: [],
    trustBoundary: "unchanged",
    newTrustBoundaries: [],
    rollbackImpact: `rollback-${index}`,
    resumeImpact: `resume-${index}`,
    resumePredicate: kind === "defer" ? "external-predicate" : null,
    continuationTransitionSha256: kind === "defer" || kind === "stop" ? null : A,
  };
}

const briefInput = {
  briefId: "brief-01",
  featureId: "phase26",
  revision: 4,
  gateId: "gate-01",
  blockerId: "blocker-01",
  commit: COMMIT,
  tree: TREE,
  authorityDigests: { prd: A, spec: B },
  normalizedFailureSignature: signature,
  similarityGroupId: "similar-product-failure",
  triggerEvidence: [
    { attemptId: "attempt-01", attemptSha256: A, resultId: "result-01", resultSha256: B, evidence: [{ id: "evidence-01", sha256: C }] },
    { attemptId: "attempt-02", attemptSha256: B, resultId: "result-02", resultSha256: C, evidence: [{ id: "evidence-02", sha256: D }] }
  ],
  observedCount: 2,
  configuredLimit: 1,
  gateTrigger: { kind: "repeated-signature", budget: null },
  consumedBudgets: { productRetries: 1, environmentReroutes: 0, reviewRounds: 1, correctionCommits: 1 },
  invariants: ["INV-01"],
  nonClaims: ["os-isolation"],
  forbiddenOperations: ["main-merge", "force-push"],
  exactPoDecisionQuestion: "Which evidence-bound course should be selected?",
  alternatives: COURSE_KINDS.map(option),
  eliminated: [],
  recommendation: { optionId: "option-0", evidence: [{ id: "recommendation-evidence", sha256: A }], nonBinding: true },
};
const built = buildCourseDecisionBrief(briefInput);
ok("RE49 builder binds closed catalog and validates", built.brief.catalogVersion === COURSE_CATALOG_VERSION && built.brief.catalogSha256 === COURSE_CATALOG_SHA256 && validateCourseDecisionBrief(built.brief).ok);
ok("RE50 catalog constants are closed and unique", COURSE_KINDS.length === 6 && new Set(COURSE_KINDS).size === 6 && new Set(COURSE_ELIMINATION_REASONS).size === 8);
ok("RE51 missing catalog kind fails", validateCourseDecisionBrief({ ...built.brief, alternatives: built.brief.alternatives.slice(1) }).code === "RE-BRIEF-CATALOG-NOT-EXHAUSTED");
const stopEliminated = { ...built.brief, alternatives: built.brief.alternatives.filter(({ kind }) => kind !== "stop"), eliminated: [{ kind: "stop", reasonCode: "not-applicable", evidence: [{ id: "elim-stop", sha256: A }] }] };
ok("RE52 stop and defer must remain selectable", validateCourseDecisionBrief(stopEliminated).code === "RE-BRIEF-STOP-DEFER-REQUIRED");
const overlap = structuredClone(built.brief);
overlap.alternatives[1].equivalenceKey = overlap.alternatives[0].equivalenceKey;
ok("RE53 materially equivalent selectable courses fail", validateCourseDecisionBrief(overlap).code === "RE-BRIEF-ALTERNATIVE-OVERLAP");
ok("RE54 recommendation cannot self-select unknown option", validateCourseDecisionBrief({ ...built.brief, recommendation: { ...built.brief.recommendation, optionId: "unknown-option" } }).code === "RE-BRIEF-RECOMMENDATION");
ok("RE54a every gate requires one non-binding recommendation", validateCourseDecisionBrief({ ...built.brief, recommendation: null }).code === "RE-BRIEF-RECOMMENDATION");
ok("RE54b observed trigger count must match typed attempts", validateCourseDecisionBrief({ ...built.brief, observedCount: 3 }).ok === false);
ok("RE54c recurrence must exceed configured limit", validateCourseDecisionBrief({ ...built.brief, configuredLimit: 2 }).code === "RE-BRIEF-TRIGGER-NOT-PROVEN");
const budgetGate = { ...built.brief, gateTrigger: { kind: "budget-exhausted", budget: "productRetries" }, configuredLimit: 1 };
ok("RE54d exact consumed budget may independently prove gate", validateCourseDecisionBrief(budgetGate).ok === true);
ok("RE54e unconsumed named budget cannot prove gate", validateCourseDecisionBrief({ ...budgetGate, consumedBudgets: { ...budgetGate.consumedBudgets, productRetries: 0 } }).code === "RE-BRIEF-TRIGGER-NOT-PROVEN");
ok("RE54f contradictory configured budget limit cannot prove gate", validateCourseDecisionBrief({ ...budgetGate, configuredLimit: 2 }).code === "RE-BRIEF-TRIGGER-NOT-PROVEN");
throws("RE55 builder rejects a fabricated custom course", () => buildCourseDecisionBrief({ ...briefInput, alternatives: [...briefInput.alternatives.slice(0, -1), { ...option("stop", 9), kind: "custom-course" }] }));

const intent = {
  schema: "pipeline.course-decision-intent.v1",
  idempotencyKey: "decision-key-fixture",
  briefId: built.brief.briefId,
  briefSha256: built.sha256,
  blockerSignature: signature,
  optionId: "option-0",
  poEvidenceSha256: D,
  preStateSha256: B,
  selectedTransitionSha256: A,
  expectedRevision: 4,
  selectedRevision: 5,
  dispatchableRevision: 6,
};
const intentBinding = { briefId: built.brief.briefId, briefSha256: built.sha256, blockerSignature: signature, optionIds: built.brief.alternatives.map(({ optionId }) => optionId) };
const intentVerdict = validateCourseDecisionIntent(intent, intentBinding);
ok("RE55a intent binds brief blocker option and consecutive revisions", intentVerdict.ok);
ok("RE55b skipped selected revision fails intent", validateCourseDecisionIntent({ ...intent, selectedRevision: 6 }, intentBinding).ok === false);
const receipt = {
  schema: "pipeline.course-decision-receipt.v1",
  idempotencyKey: intent.idempotencyKey,
  intentSha256: intentVerdict.sha256,
  briefSha256: intent.briefSha256,
  blockerSignature: intent.blockerSignature,
  optionId: intent.optionId,
  preStateSha256: A,
  postStateSha256: B,
  preRevision: 4,
  postRevision: 5,
  casOutcome: "applied",
};
ok("RE55c applied receipt binds intent and advancing state", validateCourseDecisionReceipt(receipt, intent).ok);
ok("RE55d applied receipt cannot retain old revision", validateCourseDecisionReceipt({ ...receipt, postRevision: 4 }, intent).ok === false);
ok("RE55e non-applied receipt must retain exact state", validateCourseDecisionReceipt({ ...receipt, casOutcome: "stale", postRevision: 4, postStateSha256: A }, intent).ok);
ok("RE55f forged brief binding fails receipt", validateCourseDecisionReceipt({ ...receipt, briefSha256: C }, intent).ok === false);

const fallbackReceipt = {
  schema: "pipeline.workflow-fallback-receipt.v1",
  creatorDuty: "Coordinator",
  featureId: "phase26",
  revision: 4,
  packageId: "P2",
  actionId: "review",
  origin: { dispatchId: "dispatch-01", attemptId: "attempt-01", laneId: "origin-lane" },
  fault: { code: TRUSTED_ENVIRONMENT_CODES[0], evidenceSha256: A },
  sameLaneRetryProhibited: true,
  fallback: { laneId: routed.fallbackLaneId, dispatchId: routed.fallbackDispatchId, environmentRerouteCount: 1 },
  bindings: {
    taskSha256: A,
    commit: COMMIT,
    tree: TREE,
    inputSha256: B,
    authorityPaths: { prd: "specs/prd.md", spec: "specs/spec.md", result: "specs/result.md" },
    authorityDigests: { prd: A, spec: B, result: C },
  },
  permissions: { readPaths: ["src/a.mjs"], writePaths: [], tools: ["read-file"] },
  budgets: { walltimeMs: 60000, turns: 1, commands: 2, outputBytes: 8192 },
  outputSchemaSha256: C,
  mayDelegate: false,
  globalWritesProhibited: true,
  outcome: "succeeded",
  resultSha256: D,
  assurance: "normal-contractual-read-only; OS isolation not asserted",
};
ok("RE56 exact Coordinator fallback receipt validates", validateWorkflowFallbackReceipt(fallbackReceipt).ok);
ok("RE57 agent cannot mint fallback receipt", validateWorkflowFallbackReceipt({ ...fallbackReceipt, creatorDuty: "Implementer" }).ok === false);
ok("RE58 same fallback lane fails", validateWorkflowFallbackReceipt({ ...fallbackReceipt, fallback: { ...fallbackReceipt.fallback, laneId: fallbackReceipt.origin.laneId } }).ok === false);
ok("RE59 broader delegation fails", validateWorkflowFallbackReceipt({ ...fallbackReceipt, mayDelegate: true }).ok === false);
ok("RE60 OS-isolation upgrade fails", validateWorkflowFallbackReceipt({ ...fallbackReceipt, assurance: "OS isolated" }).ok === false);
ok("RE61 protected state write path fails", validateWorkflowFallbackReceipt({ ...fallbackReceipt, permissions: { ...fallbackReceipt.permissions, writePaths: [".pipeline/pipeline-state.json"] } }).ok === false);
ok("RE62 authority write path fails", validateWorkflowFallbackReceipt({ ...fallbackReceipt, permissions: { ...fallbackReceipt.permissions, writePaths: ["specs/result.md"] } }).ok === false);
ok("RE63 succeeded receipt requires a result digest", validateWorkflowFallbackReceipt({ ...fallbackReceipt, resultSha256: null }).ok === false);
ok("RE64 docs state write path fails", validateWorkflowFallbackReceipt({ ...fallbackReceipt, permissions: { ...fallbackReceipt.permissions, writePaths: ["docs/state.md"] } }).ok === false);
ok("RE65 dot-segment alias fails before authority comparison", validateWorkflowFallbackReceipt({ ...fallbackReceipt, permissions: { ...fallbackReceipt.permissions, writePaths: ["specs/./result.md"] } }).ok === false);
ok("RE66 dot-segment authority path itself fails", validateWorkflowFallbackReceipt({ ...fallbackReceipt, bindings: { ...fallbackReceipt.bindings, authorityPaths: { ...fallbackReceipt.bindings.authorityPaths, result: "specs/./result.md" } } }).ok === false);

// PF-97 F1 (PO decision 2026-10-28): every legitimate file name character is allowed in a repository path.
const legitimateEconomyPaths = [
  "src/app/(app)/(auth)/anmelden/page.tsx",
  "src/app/[slug]/page.tsx",
  "src/app/@modal/(.)photo/page.tsx",
  "routes/$id.tsx",
  "src/with space/file name.ts",
  "src/über/ü.ts",
  "src/a+b=c,d~e.ts",
  "src/a:b.ts",
  "src/trail .ts",
  "src/-lead.ts",
];
const refusedEconomyPaths = [
  "src/a\nb.ts", "src/a.ts\n", "src/a\u0000b.ts", "src/a\u0085b.ts", "src/a\u007fb.ts",
  "src/a\\b.ts", "/src/a.ts", "src//a.ts", "src/./a.ts", "src/../a.ts",
];
const economyDelta = (path) => {
  const map = { [path]: ["INV-01"] };
  return { ...delta, changedPaths: [path], pathInvariantMap: map, pathInvariantMapSha256: sha256Canonical(map) };
};
ok("RE70a validRepoPath (delta admission) accepts every legitimate file name character",
  legitimateEconomyPaths.every((path) => admitReviewAttempt(economyDelta(path)).mode === "delta"));
ok("RE70b validRepoPath (delta admission) refuses controls, backslash, leading slash and bad segments",
  refusedEconomyPaths.every((path) => admitReviewAttempt(economyDelta(path)).mode === null));
const compiledCriticRecord = (path) => compileCriticReviewLineage({
  packet: { ...criticPacket1, diffPaths: [path] },
  reviewId: "private:review:path",
  parent: null,
  packages: [{ id: "nova-a5", subjectSha256: A, changedPaths: [path], integrationEdges: [criticEdge] }],
  coverage: { changedPaths: [path], acceptanceIds: ["NVA-A54-9"], integrationEdges: [criticEdge], complete: true, receiptSha256: B },
  lane: { laneId: "private-lane-id", contextSha256: A, evidenceSha256: B },
  verdict: { status: "findings", schemaValid: true, resultSha256: D, failure: null },
  findings: [criticFinding],
  correction: null,
  invalidation: { kind: "none", reason: null, evidenceSha256: null },
  reviewAttempt: { round: 1, correctionCommits: 0, requestedMode: "full" },
});
const economyCriticRecord = (path) => rehashCriticRecord(compiledCriticRecord("src/ok.ts"), (record) => {
  record.diff.changedPaths = [path];
  record.coverage.changedPaths = [path];
  record.packages[0].changedPaths = [path];
  // The projection also binds request.compiledSha256 to diff, packages and coverage: refresh it so only the path rule can decide.
  record.request.compiledSha256 = sha256Canonical({
    packetId: record.request.packetId,
    candidate: record.candidate,
    diff: record.diff,
    references: record.references,
    packages: record.packages,
    coverage: {
      changedPaths: record.coverage.changedPaths,
      acceptanceIds: record.coverage.acceptanceIds,
      integrationEdges: record.coverage.integrationEdges,
    },
    mode: record.request.mode,
    admissionCode: record.request.admissionCode,
  });
});
ok("RE70c criticPath (critic projection) accepts every legitimate file name character, control record is valid",
  projectCriticReviewEconomy([compiledCriticRecord("src/ok.ts")]).ok === true
  && legitimateEconomyPaths.every((path) => projectCriticReviewEconomy([economyCriticRecord(path)]).ok === true));
ok("RE70d criticPath (critic projection) refuses controls, backslash, leading slash and bad segments",
  refusedEconomyPaths.every((path) => projectCriticReviewEconomy([economyCriticRecord(path)]).ok === false));

const reviewSchema = JSON.parse(readFileSync(join(scriptsDir, "review-attempt.schema.json"), "utf8"));
const fallbackSchema = JSON.parse(readFileSync(join(scriptsDir, "workflow-fallback-receipt.schema.json"), "utf8"));
const courseSchema = JSON.parse(readFileSync(join(scriptsDir, "course-decision.schema.json"), "utf8"));
ok("RE67a attempt schema admits the fourth review", reviewAttemptSchema.properties.review.properties.round.maximum === 4);
ok("RE67b attempt budget schema admits four rounds", reviewAttemptSchema.properties.budgets.properties.criticRounds.maximum === 4);
ok("RE67c attempt budget schema admits three corrections", reviewAttemptSchema.properties.budgets.properties.correctionCommits.maximum === 3);
ok("RE67 review-attempt schema is a closed v1 root", reviewSchema.additionalProperties === false && reviewSchema.properties.schema.const === "pipeline.review-attempt.v1");
ok("RE68 fallback receipt schema is Coordinator-only and non-delegating", fallbackSchema.properties.creatorDuty.const === "Coordinator" && fallbackSchema.properties.mayDelegate.const === false);
ok("RE69 course schema owns exactly brief intent and receipt forms", Array.isArray(courseSchema.oneOf) && courseSchema.oneOf.length === 3 && courseSchema.$defs.brief.additionalProperties === false);

// RE71: the four JSON schema path patterns accept every legitimate file name character (PF-97 F2).
const findPathPattern = (node) => {
  if (node === null || typeof node !== "object") return null;
  if (typeof node.path === "object" && node.path !== null && typeof node.path.pattern === "string") return node.path.pattern;
  for (const value of Object.values(node)) { const found = findPathPattern(value); if (found !== null) return found; }
  return null;
};
const schemaPathPattern = (name) => findPathPattern(JSON.parse(readFileSync(join(scriptsDir, name), "utf8")));
const schemaPathCases = [
  { name: "review-attempt.schema.json", dots: true, doubleSlash: true },
  { name: "course-decision.schema.json", dots: true, doubleSlash: true },
  { name: "critic-review-lineage.schema.json", dots: true, doubleSlash: true },
  { name: "release-critic-review-scope.schema.json", dots: false, doubleSlash: false },
];
const schemaPatternRegexes = schemaPathCases.map((entry) => ({ ...entry, pattern: schemaPathPattern(entry.name) }));
const codePoint = (value) => String.fromCodePoint(value);
const schemaAccepted = [
  "src/app/(app)/(auth)/anmelden/page.tsx", "src/app/[slug]/page.tsx", "src/app/@modal/(.)photo/page.tsx", "routes/$id.tsx",
  "src/with space/a.ts", `src/${codePoint(252)}ber/a.ts`, "src/a+b=c,d~e.ts", "src/a:b.ts", "src/a.ts ", "-lead/a.ts",
];
const schemaRefusedCommon = [
  `src/a${codePoint(10)}b.ts`, `src/a.ts${codePoint(10)}`, `src/a${codePoint(0)}b.ts`, `src/a${codePoint(0x85)}b.ts`,
  `src/a${codePoint(0x7f)}b.ts`, `src/a${codePoint(92)}b.ts`, "/src/a.ts",
];
const schemaRefusedStructural = ["src//a.ts", "src/./a.ts", "src/../a.ts"];
ok("RE71a all four schema path definitions carry a pattern", schemaPatternRegexes.every((entry) => typeof entry.pattern === "string"));
ok("RE71b schema path patterns accept every legitimate file name character",
  schemaPatternRegexes.every((entry) => typeof entry.pattern === "string" && schemaAccepted.every((path) => new RegExp(entry.pattern).test(path))));
ok("RE71c schema path patterns refuse controls, backslash and a leading slash",
  schemaPatternRegexes.every((entry) => typeof entry.pattern === "string" && schemaRefusedCommon.every((path) => !new RegExp(entry.pattern).test(path))));
ok("RE71d schema path patterns with segment lookaheads refuse empty and dot segments",
  schemaPatternRegexes.filter((entry) => entry.dots).every((entry) => typeof entry.pattern === "string"
    && schemaRefusedStructural.every((path) => !new RegExp(entry.pattern).test(path))));
ok("RE71e lineage and release schema patterns agree with the exported safePath predicate",
  schemaPatternRegexes.filter((entry) => !entry.dots || entry.name.startsWith("critic-review-lineage")).every((entry) => {
    if (typeof entry.pattern !== "string") return false;
    const samples = [...schemaAccepted, ...schemaRefusedCommon, ...(entry.dots ? schemaRefusedStructural : [])];
    return samples.every((path) => new RegExp(entry.pattern).test(path) === (safePath(path) === true));
  }));

console.log(`\n${checks - failures}/${checks} checks passed.`);
if (failures > 0) process.exitCode = 1;

if (failures > 0 || (process.exitCode !== undefined && process.exitCode !== 0)) throw new Error("Original review economy checks failed");
}}], fd: 3, maxBytes: 8192});
