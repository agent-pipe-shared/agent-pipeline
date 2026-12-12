// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
const completionCases = [];
function test(name, run) { completionCases.push({id: "CCA" + String(completionCases.length + 1).padStart(3, "0"), name, run}); }
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { addCriticDiagnosticEvidence } from "./feature-package-registration.mjs";
import { runRegisterFeaturePackage } from "../scripts/register-feature-package.mjs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { compileCriticReviewLineage } from "./critic-review-lineage.mjs";
import { transitionCode as lineageTransitionCode, compiledRequest, recordCore, validateCriticReviewLineage } from "./critic-review-lineage-core.mjs";
import { deriveSealedSuccessorOf, readCriticCourseAdmission, criticCourseRepair, resolveRegisteredCriticCourseIdentity, classifyRegisteredEvidenceOnlyCommits, deriveCriticCourseAdmission, deriveRegisteredCriticCourseDecision, deriveRegisteredCriticCourseSource, resolveRegisteredCriticCourseHistory, CriticCourseAdmissionError } from "./critic-course-admission.mjs";
import { sha256Canonical } from "./review-economy.mjs";

const H = (c) => c.repeat(64);
const O = (c) => c.repeat(40);
const path = "src/example.mjs";
const packet = (index) => {
  const chars = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "a", "b", "c"];
  const base = O(chars[index]);
  const commit = O(chars[index + 1]);
  return {
    packetId: String(index + 1).repeat(32),
    request: { projectId: "pipeline", taskId: "critic-course", trigger: "T1" },
    candidate: { base, commit, tree: O(chars[index + 2]) },
    diff: { base, commit, path: ".git/review.diff", bytes: 1, sha256: H(chars[index + 1]) },
    diffPaths: [path],
    bindings: { requestSha256: H("a"), diffPathsSha256: H("b"), governanceSha256: H("c") },
  };
};
function history(firstPacket = packet(0)) {
  const first = compileCriticReviewLineage({
    packet: firstPacket,
    reviewId: "review-1",
    parent: null,
    packages: [{ id: "package", subjectSha256: H("d"), changedPaths: [path], integrationEdges: ["edge"] }],
    coverage: { changedPaths: [path], acceptanceIds: ["AC-1"], integrationEdges: ["edge"], complete: true, receiptSha256: H("e") },
    lane: { laneId: "lane-1", contextSha256: H("f"), evidenceSha256: H("1") },
    verdict: { status: "findings", schemaValid: true, resultSha256: H("2"), failure: null },
    findings: [{ id: "finding-1", priorFindingId: null, severity: "high", status: "open", evidenceSha256: H("3") }],
    correction: null,
    invalidation: { kind: "none", reason: null, evidenceSha256: null },
    reviewAttempt: { round: 1, correctionCommits: 0, requestedMode: "full" },
  });
  return [first];
}
const delta = {
  changedPaths: [path],
  changedBehaviorClaims: ["behavior-one"],
  priorReceipt: { id: "receipt-1", sha256: H("4") },
  pathInvariantMap: { [path]: ["INV-1"] },
  pathInvariantMapSha256: sha256Canonical({ [path]: ["INV-1"] }),
  coordinatorImpactConfirmed: true,
  trustBoundaryChanged: false,
  impactAmbiguous: false,
};
const genesis = () => ({ history: [], candidate: { base: O("1"), commit: O("2"), tree: O("3") }, correctionCommitsInRange: 0, requestedMode: "full", delta: {} });
const correction = (rows = history()) => ({ history: rows, candidate: { base: rows.at(-1).candidate.commit, commit: O("3"), tree: O("4") }, correctionCommitsInRange: 1, requestedMode: "delta", delta });
const rejects = (code) => (error) => error instanceof CriticCourseAdmissionError && error.code === code;
const git = (root, args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function registeredFixture() {
  const root = mkdtempSync(join(tmpdir(), "critic-course-source-"));
  const featureId = "course-feature";
  const evidencePath = `specs/${featureId}/evidence/critic-review-1.json`;
  const manifestPath = `specs/${featureId}/lifecycle.json`;
  mkdirSync(join(root, "specs", featureId, "evidence"), { recursive: true });
  git(root, ["init", "-q"]);
  git(root, ["config", "user.name", "Fixture"]);
  git(root, ["config", "user.email", "fixture@example.invalid"]);
  const manifest = (artifacts) => ({ schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 1 }, state: "approved", artifacts });
  writeFileSync(join(root, manifestPath), `${JSON.stringify(manifest([]))}\n`);
  git(root, ["add", "."]); git(root, ["commit", "-qm", "genesis"]);
  const genesisCommit = git(root, ["rev-parse", "HEAD"]);
  const synthetic = packet(0);
  const firstPacket = {
    ...synthetic,
    candidate: { ...synthetic.candidate, base: genesisCommit, commit: genesisCommit, tree: git(root, ["rev-parse", `${genesisCommit}^{tree}`]) },
    diff: { ...synthetic.diff, base: genesisCommit, commit: genesisCommit },
  };
  const first = history(firstPacket)[0];
  const bytes = `${JSON.stringify(first)}\n`;
  writeFileSync(join(root, evidencePath), bytes);
  const entry = { class: "candidate-evidence", path: evidencePath, sha256: hash(bytes), authority: false, mutability: "immutable", retention: "retain" };
  writeFileSync(join(root, manifestPath), `${JSON.stringify(manifest([entry]))}\n`);
  git(root, ["add", "."]); git(root, ["commit", "-qm", "registered review"]);
  return { root, featureId, manifestPath, evidencePath, manifest, entry, first, genesisCommit, candidateCommit: git(root, ["rev-parse", "HEAD"]) };
}
function fourRoundHistory(roundCount = 4) {
  const rows = history();
  for (let index = 1; index < roundCount; index += 1) {
    const currentPacket = packet(index);
    rows.push(compileCriticReviewLineage({
      packet: currentPacket,
      reviewId: `review-${index + 1}`,
      parent: rows.at(-1),
      packages: [{ id: "package", subjectSha256: H("d"), changedPaths: [path], integrationEdges: ["edge"] }],
      coverage: { changedPaths: [path], acceptanceIds: ["AC-1"], integrationEdges: ["edge"], complete: true, receiptSha256: H("e") },
      lane: { laneId: `lane-${index + 1}`, contextSha256: H((index + 3).toString(16)), evidenceSha256: H((index + 6).toString(16)) },
      verdict: { status: "findings", schemaValid: true, resultSha256: H("2"), failure: null },
      findings: [{ id: "finding-1", priorFindingId: "finding-1", severity: "high", status: "open", evidenceSha256: H((index + 2).toString(16)) }],
      correction: { commit: currentPacket.candidate.commit, deltaSha256: currentPacket.diff.sha256, impactSha256: sha256Canonical(["edge"]) },
      invalidation: { kind: "none", reason: null, evidenceSha256: null },
      reviewAttempt: {
        round: index + 1, correctionCommits: index, requestedMode: "delta",
        base: currentPacket.candidate.base, head: currentPacket.candidate.commit, tree: currentPacket.candidate.tree,
        ...delta,
      },
    }));
  }
  return rows;
}

test("CCA01 genesis derives round one and rejects invented course counters", () => {
  const admitted = deriveCriticCourseAdmission(genesis());
  assert.equal(admitted.attempt.round, 1);
  assert.equal(admitted.attempt.correctionCommits, 0);
  assert.equal(admitted.admission.mode, "full");
  assert.throws(() => deriveCriticCourseAdmission({ ...genesis(), round: 1 }), rejects("CCA-SHAPE"));
  assert.throws(() => deriveCriticCourseAdmission({ ...genesis(), correctionCommitsInRange: 1 }), rejects("CCA-GENESIS"));
});

test("CCA02 correction derives round and cumulative commits from the validated parent", () => {
  const admitted = deriveCriticCourseAdmission(correction());
  assert.equal(admitted.attempt.round, 2);
  assert.equal(admitted.attempt.correctionCommits, 1);
  assert.equal(admitted.attempt.base, O("2"));
  assert.equal(admitted.admission.mode, "delta");
  assert.equal(admitted.parentRecordSha256, history()[0].recordSha256);
});

test("CCA03 rejects changed parent, missing correction and override-shaped delta", () => {
  const original = correction();
  assert.throws(() => deriveCriticCourseAdmission({ ...original, candidate: { ...original.candidate, base: O("9") } }), rejects("CCA-PARENT"));
  assert.throws(() => deriveCriticCourseAdmission({ ...original, correctionCommitsInRange: 0 }), rejects("CCA-CORRECTION-RANGE"));
  assert.throws(() => deriveCriticCourseAdmission({ ...original, delta: { ...delta, round: 1 } }), rejects("CCA-DELTA-SHAPE"));
  const forged = structuredClone(original.history);
  forged[0].course.reviewRound = 3;
  assert.throws(() => deriveCriticCourseAdmission({ ...original, history: forged }), rejects("CCA-HISTORY"));
});

test("CCA04 an exhausted retained course yields a PO gate, never another review", () => {
  const rows = fourRoundHistory();
  const decision = deriveCriticCourseAdmission({
    history: rows,
    candidate: { base: rows.at(-1).candidate.commit, commit: O("6"), tree: O("7") },
    correctionCommitsInRange: 1,
    requestedMode: "full",
    delta: {},
  });
  assert.equal(decision.attempt.round, 5);
  assert.equal(decision.attempt.correctionCommits, 4);
  assert.equal(decision.admission.courseGateRequired, true);
  assert.equal(decision.admission.ok, false);
});

test("CCA05 a caller-omitted history can look like genesis, so this pure helper is not spawn authority", () => {
  const retained = fourRoundHistory();
  const realCourse = deriveCriticCourseAdmission({
    history: retained,
    candidate: { base: retained.at(-1).candidate.commit, commit: O("6"), tree: O("7") },
    correctionCommitsInRange: 1,
    requestedMode: "full",
    delta: {},
  });
  assert.equal(realCourse.admission.courseGateRequired, true);
  const omitted = deriveCriticCourseAdmission({
    history: [],
    candidate: { base: retained.at(-1).candidate.commit, commit: O("6"), tree: O("7") },
    correctionCommitsInRange: 0,
    requestedMode: "full",
    delta: {},
  });
  assert.equal(omitted.attempt.round, 1);
  assert.equal(omitted.admission.ok, true);
});

test("CCA06 Git resolver retains the registered immutable Critic record", () => {
  const fx = registeredFixture();
  const source = resolveRegisteredCriticCourseHistory({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit: fx.candidateCommit });
  assert.equal(source.history.length, 1);
  assert.equal(source.history[0].recordSha256, fx.first.recordSha256);
  assert.equal(source.manifestPath, fx.manifestPath);
});

test("CCA07 a later manifest cannot erase a prior Critic registration to reset the course", () => {
  const fx = registeredFixture();
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(fx.manifest([]))}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "remove registration"]);
  const candidateCommit = git(fx.root, ["rev-parse", "HEAD"]);
  assert.throws(() => resolveRegisteredCriticCourseHistory({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit }), rejects("CCA-REGISTRATION-REMOVED"));
});

test("CCA08 a retained registration fails if the evidence bytes drift", () => {
  const fx = registeredFixture();
  writeFileSync(join(fx.root, fx.evidencePath), `${JSON.stringify({ ...fx.first, reviewId: "forged" })}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "mutate evidence"]);
  const candidateCommit = git(fx.root, ["rev-parse", "HEAD"]);
  assert.throws(() => resolveRegisteredCriticCourseHistory({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit }), rejects("CCA-EVIDENCE-DIGEST"));
});

test("CCA09 unrelated historical candidate-evidence amendment does not erase the Critic course", () => {
  const fx = registeredFixture();
  const otherPath = `specs/${fx.featureId}/evidence/other.json`;
  const firstBytes = `${JSON.stringify({ schema: "other.evidence.v1", revision: 1 })}\n`;
  writeFileSync(join(fx.root, otherPath), firstBytes);
  let other = { ...fx.entry, path: otherPath, sha256: hash(firstBytes) };
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(fx.manifest([fx.entry, other]))}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "register other evidence"]);
  const secondBytes = `${JSON.stringify({ schema: "other.evidence.v1", revision: 2 })}\n`;
  writeFileSync(join(fx.root, otherPath), secondBytes);
  other = { ...other, sha256: hash(secondBytes) };
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(fx.manifest([fx.entry, other]))}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "amend other evidence"]);
  const candidateCommit = git(fx.root, ["rev-parse", "HEAD"]);
  const source = resolveRegisteredCriticCourseHistory({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit });
  assert.equal(source.history.length, 1);
  assert.equal(source.history[0].recordSha256, fx.first.recordSha256);
});

test("CCA10 registered course source derives the real candidate range and rejects a mismatched parent", () => {
  const fx = registeredFixture();
  assert.throws(() => deriveRegisteredCriticCourseDecision({
    repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.genesisCommit,
    candidateCommit: fx.candidateCommit, requestedMode: "full", delta: {},
  }), rejects("CCA-CORRECTION-RANGE"));
  const nextPath = join(fx.root, "specs", fx.featureId, "next.md");
  writeFileSync(nextPath, "next change\n");
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "next candidate"]);
  const nextCommit = git(fx.root, ["rev-parse", "HEAD"]);
  const admitted = deriveRegisteredCriticCourseDecision({
    repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.genesisCommit,
    candidateCommit: nextCommit, requestedMode: "full", delta: {},
  });
  assert.equal(admitted.decision.attempt.round, 2);
  assert.equal(admitted.decision.attempt.correctionCommits, 1);
  assert.deepEqual(admitted.source.rangeCommits, [fx.candidateCommit, nextCommit]);
  assert.deepEqual(admitted.source.evidenceOnlyCommits, [fx.candidateCommit]);
  assert.deepEqual(admitted.source.correctionCommits, [nextCommit]);
  assert.throws(() => deriveRegisteredCriticCourseDecision({
    repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.genesisCommit,
    candidateCommit: nextCommit, requestedMode: "delta",
    delta: { changedPaths: [] },
  }), rejects("CCA-DELTA-COVERAGE"));
  assert.throws(() => deriveRegisteredCriticCourseSource({
    repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.candidateCommit, candidateCommit: nextCommit,
  }), rejects("CCA-PARENT"));
  const base = fx.genesisCommit;
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(fx.manifest([]))}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "remove entry"]);
  assert.throws(() => deriveRegisteredCriticCourseSource({
    repoRoot: fx.root, featureId: fx.featureId, baseCommit: base, candidateCommit: git(fx.root, ["rev-parse", "HEAD"]),
  }), rejects("CCA-REGISTRATION-REMOVED"));
});

test("CCA11 genesis course source derives exact Git commits and changed paths", () => {
  const root = mkdtempSync(join(tmpdir(), "critic-course-genesis-"));
  const featureId = "genesis-feature";
  const directory = join(root, "specs", featureId);
  mkdirSync(directory, { recursive: true });
  git(root, ["init", "-q"]);
  git(root, ["config", "user.name", "Fixture"]);
  git(root, ["config", "user.email", "fixture@example.invalid"]);
  writeFileSync(join(directory, "lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: featureId }, artifacts: [] })}\n`);
  git(root, ["add", "."]); git(root, ["commit", "-qm", "base"]);
  const baseCommit = git(root, ["rev-parse", "HEAD"]);
  writeFileSync(join(directory, "source.md"), "changed\n");
  git(root, ["add", "."]); git(root, ["commit", "-qm", "candidate"]);
  const candidateCommit = git(root, ["rev-parse", "HEAD"]);
  const source = deriveRegisteredCriticCourseSource({ repoRoot: root, featureId, baseCommit, candidateCommit });
  assert.equal(source.history.length, 0);
  assert.deepEqual(source.rangeCommits, [candidateCommit]);
  assert.deepEqual(source.changedPaths, [`specs/${featureId}/source.md`]);
  const decision = deriveRegisteredCriticCourseDecision({
    repoRoot: root, featureId, baseCommit, candidateCommit, requestedMode: "full", delta: {},
  });
  assert.equal(decision.decision.attempt.round, 1);
  assert.equal(decision.decision.attempt.correctionCommits, 0);
});

test("CCA12 a mixed evidence-and-source commit still consumes correction budget", () => {
  const fx = registeredFixture();
  const extraPath = `specs/${fx.featureId}/evidence/extra.json`;
  const bytes = `${JSON.stringify({ schema: "other.evidence.v1" })}\n`;
  writeFileSync(join(fx.root, extraPath), bytes);
  writeFileSync(join(fx.root, "specs", fx.featureId, "source.md"), "corrected\n");
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(fx.manifest([
    fx.entry,
    { ...fx.entry, path: extraPath, sha256: hash(bytes) },
  ]))}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "mixed correction"]);
  const mixedCommit = git(fx.root, ["rev-parse", "HEAD"]);
  const result = classifyRegisteredEvidenceOnlyCommits({
    repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.genesisCommit, candidateCommit: mixedCommit,
  });
  assert.deepEqual(result.evidenceOnlyCommits, [fx.candidateCommit]);
  assert.deepEqual(result.correctionCommits, [mixedCommit]);
});

test("CCA13 an authority change cannot hide in an evidence registration commit", () => {
  const fx = registeredFixture();
  const extraPath = `specs/${fx.featureId}/evidence/extra.json`;
  const bytes = `${JSON.stringify({ schema: "other.evidence.v1" })}\n`;
  writeFileSync(join(fx.root, extraPath), bytes);
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify({
    ...fx.manifest([fx.entry, { ...fx.entry, path: extraPath, sha256: hash(bytes) }]),
    state: "implementing",
  })}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "authority and evidence"]);
  const changedCommit = git(fx.root, ["rev-parse", "HEAD"]);
  const result = classifyRegisteredEvidenceOnlyCommits({
    repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.genesisCommit, candidateCommit: changedCommit,
  });
  assert.deepEqual(result.evidenceOnlyCommits, [fx.candidateCommit]);
  assert.deepEqual(result.correctionCommits, [changedCommit]);
});

function diagnosticCarryCase() {
  const fx = registeredFixture();
  const logPath = `specs/${fx.featureId}/evidence/targeted.log`;
  const jsonPath = `specs/${fx.featureId}/evidence/diagnostic.json`;
  const tree = git(fx.root, ["rev-parse", `${fx.candidateCommit}^{tree}`]);
  const log = "command: node synthetic-check\nlabel: targeted-check\nexitCode: 0\n--- stdout ---\npass\n--- stderr ---\n";
  const value = { schema: "pipeline.critic-diagnostic-evidence.v1", producer: "critic-diagnostic-evidence",
    assurance: "captured-process-output-not-host-attested", candidate: {commit:fx.candidateCommit,tree},
    spec: {path:fx.manifestPath,sha256:hash(readFileSync(join(fx.root,fx.manifestPath)))},
    guardrails:[], fullVerify:{status:"not-run",evidence:null},
    targeted:{label:"targeted-check",status:"passed",exitCode:0,log:{path:logPath,sha256:hash(log)}}, pending:["full-verify"] };
  const json = `${JSON.stringify(value)}\n`;
  writeFileSync(join(fx.root,logPath),log);
  writeFileSync(join(fx.root,jsonPath),json);
  const entries = [fx.entry,
    {...fx.entry,path:jsonPath,sha256:hash(json)},
    {...fx.entry,path:logPath,sha256:hash(log)}];
  writeFileSync(join(fx.root,fx.manifestPath),`${JSON.stringify(fx.manifest(entries))}\n`);
  git(fx.root,["add","."]); git(fx.root,["commit","-qm","register diagnostic bundle"]);
  const candidateCommit=git(fx.root,["rev-parse","HEAD"]);
  const source=classifyRegisteredEvidenceOnlyCommits({repoRoot:fx.root,featureId:fx.featureId,baseCommit:fx.genesisCommit,candidateCommit});
  assert.deepEqual(source.evidenceOnlyCommits,[fx.candidateCommit,candidateCommit]);
  assert.deepEqual(source.correctionCommits,[]);
  writeFileSync(join(fx.root,logPath),"changed diagnostic output\n");
  git(fx.root,["add","."]); git(fx.root,["commit","-qm","change diagnostic content"]);
  const changedCommit=git(fx.root,["rev-parse","HEAD"]);
  const changed=classifyRegisteredEvidenceOnlyCommits({repoRoot:fx.root,featureId:fx.featureId,baseCommit:fx.genesisCommit,candidateCommit:changedCommit});
  assert.deepEqual(changed.correctionCommits,[changedCommit]);
  const unrelated=`specs/${fx.featureId}/evidence/unregistered.log`;
  writeFileSync(join(fx.root,unrelated),"unregistered\n");
  git(fx.root,["add","."]); git(fx.root,["commit","-qm","add unregistered log"]);
  const unregisteredCommit=git(fx.root,["rev-parse","HEAD"]);
  const unregistered=classifyRegisteredEvidenceOnlyCommits({repoRoot:fx.root,featureId:fx.featureId,baseCommit:fx.genesisCommit,candidateCommit:unregisteredCommit});
  assert.deepEqual(unregistered.correctionCommits,[changedCommit,unregisteredCommit]);
}

test("CCA14 one full and three successive parent-bound DIFF reviews are admitted", () => {
  for (const retainedCount of [1, 2, 3]) {
    const rows = fourRoundHistory(retainedCount);
    const next = packet(retainedCount);
    const decision = deriveCriticCourseAdmission({ history: rows, candidate: next.candidate, correctionCommitsInRange: 1, requestedMode: "delta", delta });
    assert.equal(decision.attempt.round, retainedCount + 1);
    assert.equal(decision.attempt.correctionCommits, retainedCount);
    assert.equal(decision.admission.ok, true);
    assert.equal(decision.admission.mode, "delta");
    assert.equal(decision.parentRecordSha256, rows.at(-1).recordSha256);
  }
});

test("CCA15 a new full review cannot be admitted after retained findings", () => {
  const decision = deriveCriticCourseAdmission({ ...correction(), requestedMode: "full", delta: {} });
  assert.equal(decision.admission.ok, false);
  assert.equal(decision.admission.code, "RE-FOLLOWUP-DELTA-REQUIRED");
});

test("D190 (a) a course at the old round limit admits a DIFF round, and the round after it", () => {
  for (const retainedCount of [4, 5]) {
    const rows = fourRoundHistory(retainedCount);
    const next = packet(retainedCount);
    const decision = deriveCriticCourseAdmission({ history: rows, candidate: next.candidate, correctionCommitsInRange: 1, requestedMode: "delta", delta });
    assert.equal(decision.attempt.round, retainedCount + 1);
    assert.equal(decision.admission.ok, true);
    assert.equal(decision.admission.mode, "delta");
    assert.equal(decision.parentRecordSha256, rows.at(-1).recordSha256);
  }
});

test("D190 (a2) a course past the old correction-commit limit admits a DIFF round", () => {
  const rows = fourRoundHistory(2);
  const next = packet(2);
  const decision = deriveCriticCourseAdmission({ history: rows, candidate: next.candidate, correctionCommitsInRange: 5, requestedMode: "delta", delta });
  assert.equal(decision.attempt.correctionCommits, 6);
  assert.equal(decision.admission.ok, true);
  assert.equal(decision.admission.mode, "delta");
});

test("D190 (b) a FULL request after a consumed round is still refused, also past the old limits", () => {
  const rows = fourRoundHistory(4);
  const decision = deriveCriticCourseAdmission({ history: rows, candidate: { base: rows.at(-1).candidate.commit, commit: O("6"), tree: O("7") }, correctionCommitsInRange: 1, requestedMode: "full", delta: {} });
  assert.equal(decision.admission.ok, false);
  assert.equal(decision.admission.code, "RE-CRITIC-ROUND-LIMIT");
  const early = deriveCriticCourseAdmission({ ...correction(), requestedMode: "full", delta: {} });
  assert.equal(early.admission.ok, false);
  assert.equal(early.admission.code, "RE-FOLLOWUP-DELTA-REQUIRED");
});

test("D190 (c) a DIFF round past the old limits whose range has no correction commit is still refused", () => {
  const rows = fourRoundHistory(4);
  const next = packet(4);
  assert.throws(() => deriveCriticCourseAdmission({ history: rows, candidate: next.candidate, correctionCommitsInRange: 0, requestedMode: "delta", delta }), rejects("CCA-CORRECTION-RANGE"));
});

function runtimeRequest(fx, overrides = {}) {
  return { repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.genesisCommit, candidateCommit: fx.candidateCommit, registrationCommit: fx.candidateCommit, requestedMode: "delta", acceptedReference: null, criterionLocator: null, deltaRequestPath: null, ...overrides };
}

test("CCA16 retained finding prose and replayed candidates never substitute for a consumed journal", () => {
  const fx = registeredFixture();
  for (const overrides of [{}, {requestedMode: "full"}, {baseCommit: fx.candidateCommit}]) {
    const actual = readCriticCourseAdmission(runtimeRequest(fx, overrides));
    assert.equal(actual.decision.status, "unavailable", JSON.stringify(actual));
    assert.equal(actual.decision.code, "CVL-COURSE-JOURNAL-UNAVAILABLE");
    assert.equal(actual.decision.mode, null);
  }
});

test("CCA17 a renamed feature without a registered counterpart cannot reset the retained course", () => {
  const fx = registeredFixture();
  const alias = "renamed-course-feature";
  mkdirSync(join(fx.root, "specs", alias), {recursive: true});
  writeFileSync(join(fx.root, "specs", alias, "lifecycle.json"), JSON.stringify({ ...fx.manifest([]), feature: {id: alias}, supersedes: fx.featureId }));
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "rename without bound alias"]);
  const registrationCommit = git(fx.root, ["rev-parse", "HEAD"]);
  const actual = resolveRegisteredCriticCourseIdentity({repoRoot: fx.root, featureId: alias, baseCommit: fx.genesisCommit, candidateCommit: fx.candidateCommit, registrationCommit, acceptedReference: null});
  assert.equal(actual.ok, false);
  assert.equal(actual.code, "CCA-ALIAS-MAPPING-UNAVAILABLE");
});

test("CCA18 dropping retained registration cannot create new genesis in the runtime reader", () => {
  const fx = registeredFixture();
  writeFileSync(join(fx.root, fx.manifestPath), JSON.stringify(fx.manifest([])));
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "drop history"]);
  const registrationCommit = git(fx.root, ["rev-parse", "HEAD"]);
  const actual = readCriticCourseAdmission(runtimeRequest(fx, {registrationCommit, requestedMode: "full"}));
  assert.equal(actual.decision.status, "refused");
  assert.equal(actual.decision.code, "CCA-REGISTRATION-REMOVED");
});

test("CCA19 registered diagnostic JSON and required log carry as one immutable candidate bundle", diagnosticCarryCase);
// D165-PF75B: the review unit is read at the commit that introduced it, not only at the genesis base.
function unitFixture({late, unit = true, bulk = 0, supersedes = null}) {
  const root = mkdtempSync(join(tmpdir(), "critic-unit-intro-"));
  const featureId = "unit-feature", dir = `specs/${featureId}`, manifestPath = `${dir}/lifecycle.json`, specPath = `${dir}/spec.md`, unitPath = `${dir}/design/critic-review-unit.json`;
  mkdirSync(join(root, dir, "design"), {recursive: true}); mkdirSync(join(root, "src"), {recursive: true});
  git(root, ["init", "-q"]); git(root, ["config", "user.name", "Fixture"]); git(root, ["config", "user.email", "fixture@example.invalid"]);
  const commit = (message) => { git(root, ["add", "."]); git(root, ["commit", "-qm", message]); return git(root, ["rev-parse", "HEAD"]); };
  writeFileSync(join(root, "README.md"), "pre\n");
  const pre = commit("pre-manifest");
  writeFileSync(join(root, specPath), "# Spec\nAC-1 behavior\n");
  const artifacts = [{class: "spec", path: specPath, sha256: hash(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active"}];
  const write = () => writeFileSync(join(root, manifestPath), `${JSON.stringify({schema: "pipeline.feature-package.v1", feature: {id: featureId, rigor: 1}, state: "approved", artifacts, ...(supersedes === null ? {} : {supersedes})})}\n`);
  const unitBody = (purpose) => JSON.stringify({schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose, specPath, logicalWorkIds: ["work-one", "work-two"], criterionIds: ["AC-1"], deliveryBoundary: {mainRef: git(root, ["symbolic-ref", "HEAD"])}, singletonRationale: null});
  const addUnit = (purpose) => { writeFileSync(join(root, unitPath), unitBody(purpose)); const entry = {class: "design", path: unitPath, sha256: hash(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain"}; const at = artifacts.findIndex(e => e.path === unitPath); if (at >= 0) artifacts[at] = entry; else artifacts.push(entry); write(); };
  const out = {root, featureId, manifestPath, unitPath, pre, addUnit, commit, write, git: (...a) => git(root, a)};
  if (!late) { if (unit) addUnit("Deliver one behavior boundary"); else write(); out.base = commit("manifest with unit"); }
  else { write(); out.base = commit("manifest without unit"); writeFileSync(join(root, "src/code.mjs"), "export const delivered = 1;\n"); out.code = commit("delivered code"); if (unit) { addUnit("Deliver one behavior boundary"); out.unit = commit("late review unit"); } }
  if (bulk) { const lines = []; let parent = git(root, ["rev-parse", "HEAD"]); for (let i = 0; i < bulk; i++) { lines.push(`commit refs/heads/bulk\nmark :${i + 1}\ncommitter F <f@example.invalid> ${1700000000 + i} +0000\ndata 1\nx\n${i ? `from :${i}` : `from ${parent}`}\n`); } execFileSync("git", ["-C", root, "fast-import", "--quiet"], {input: lines.join("\n")}); git(root, ["reset", "-q", "--hard", "bulk"]); }
  writeFileSync(join(root, "src/code.mjs"), "export const delivered = 2;\n");
  out.candidate = commit("candidate");
  return out;
}
const unitRequest = (fx, overrides = {}) => runtimeRequest({root: fx.root, featureId: fx.featureId, genesisCommit: fx.base, candidateCommit: fx.candidate}, {requestedMode: "full", ...overrides});
const identityOf = (fx, candidate = fx.candidate) => resolveRegisteredCriticCourseIdentity({repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.base, candidateCommit: candidate, registrationCommit: candidate, acceptedReference: null});
test("D165-PF75B (a) a unit already listed at the base keeps decision and course key", () => {
  const fx = unitFixture({late: false});
  const actual = readCriticCourseAdmission(unitRequest(fx));
  assert.equal(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
  const identity = identityOf(fx);
  assert.equal(identity.ok, true);
  const subject = {repositoryFingerprint: identity.value.courseIdentity.repositoryFingerprint, originalFeatureId: fx.featureId, manifestPath: fx.manifestPath, originalManifestSha256: hash(git(fx.root, ["show", `${fx.base}:${fx.manifestPath}`]) + "\n"), genesisCandidate: identity.value.courseIdentity.genesisCandidate};
  assert.equal(identity.value.courseIdentity.courseKey, sha256Canonical(subject));
  assert.deepEqual(identity.value.courseIdentity.genesisCandidate.base, fx.base);
});
test("D165-PF75B (b) a unit introduced after the first review base is admitted from the commit that added the manifest", () => {
  const fx = unitFixture({late: true});
  const range = fx.git("rev-list", `${fx.base}..${fx.candidate}`).split("\n");
  assert.ok(range.includes(fx.code) && range.includes(fx.unit));
  const actual = readCriticCourseAdmission(unitRequest(fx));
  assert.equal(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
});
test("D165-PF75B (h) a base before the manifest stays refused and the repair names the registration commit", () => {
  const fx = unitFixture({late: true});
  const actual = readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre}));
  assert.equal(actual.decision.code, "CCA-MANIFEST-READ", JSON.stringify(actual.decision));
  const repair = criticCourseRepair("CCA-MANIFEST-READ");
  assert.equal(typeof repair, "string");
  assert.match(repair, /git log --diff-filter=A --format=%H -- specs\/<id>\/lifecycle\.json/u);
  assert.match(repair, /commit that (first )?added the feature manifest/u);
});
test("D165-PF75B (c) no commit between base and candidate lists the unit", () => {
  const fx = unitFixture({late: true, unit: false});
  const actual = readCriticCourseAdmission(unitRequest(fx));
  assert.equal(actual.decision.code, "CCA-REVIEW-UNIT-REQUIRED", JSON.stringify(actual.decision));
});
test("D165-PF75B (d) a late unit rewritten after its introduction is refused as a binding failure", () => {
  const fx = unitFixture({late: true});
  fx.addUnit("Rewritten scope after declaring");
  fx.candidate = fx.commit("rewrite unit");
  const actual = readCriticCourseAdmission(unitRequest(fx));
  assert.equal(actual.decision.code, "CCA-REVIEW-UNIT-BINDING", JSON.stringify(actual.decision));
});
test("D165-PF75B (e) a later round resolves the same introducing commit and the same course key", () => {
  // Criterion: determinism of the introducing commit and an unchanged course key. With no retained history the genesis candidate is the input candidate, so keys of different candidates differ by design; base and candidate are held fixed here.
  const fx = unitFixture({late: true});
  const first = readCriticCourseAdmission(unitRequest(fx)), again = readCriticCourseAdmission(unitRequest(fx));
  assert.equal(first.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(first.decision));
  assert.deepEqual(again, first);
  const one = identityOf(fx), two = identityOf(fx);
  assert.equal(one.ok && two.ok, true);
  assert.equal(two.value.courseIdentity.courseKey, one.value.courseIdentity.courseKey);
});
test("D165-PF75B (f) a range over 512 commits is refused", () => {
  const fx = unitFixture({late: true, bulk: 513});
  const actual = readCriticCourseAdmission(unitRequest(fx));
  assert.equal(actual.decision.code, "CCA-RANGE-BOUND", JSON.stringify(actual.decision));
});
test("D165-PF75B (g) the missing-unit repair no longer says the unit commit is the base of the first review", () => {
  const repair = criticCourseRepair("CCA-REVIEW-UNIT-REQUIRED");
  assert.doesNotMatch(repair, /base of the first review/u);
  assert.doesNotMatch(repair, /start the course's first review from it/u);
  assert.match(repair, /any base on the candidate history that already lists the feature manifest/u);
  assert.match(repair, /register-feature-package\.mjs --root <root> --add-review-unit/u);
});
// C30F-G4 (Codex greenfield 2026-11-16): the successor of a DISCARDED feature is reviewed in full over the inherited implementation. Its manifest
// declares the predecessor through `supersedes`, the predecessor is recorded in the State's discardedFeatures, and the first review's base is a
// strict ancestor of the commit that first added the successor manifest. Neutral ids only.
const PREDECESSOR = "feature-a";
function recordDiscarded(fx, ids = [PREDECESSOR]) {
  mkdirSync(join(fx.root, ".claude"), {recursive: true});
  writeFileSync(join(fx.root, ".claude/pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(fx.root, ".claude/pipeline-state.json"), JSON.stringify({schema: "pipeline.state.v0", discardedFeatures: ids.map((id) => ({id, planPath: `specs/${id}/prd.md`, phaseAtDiscard: "implementation", discardedAt: "2026-11-16T10:00:00.000Z", discardedBy: "Operator", reason: "abandoned", forCommit: null}))}));
  appendFileSync(join(fx.root, ".git/info/exclude"), ".claude/\n");
}
const successorIdentity = (fx, base) => resolveRegisteredCriticCourseIdentity({repoRoot: fx.root, featureId: fx.featureId, baseCommit: base, candidateCommit: fx.candidate, registrationCommit: fx.candidate, acceptedReference: null});
test("C30F-G4 (a) the successor of a discarded feature is admitted over the inherited range and the identity binds the introducing commit, the range and the predecessor", () => {
  const fx = unitFixture({late: true, supersedes: PREDECESSOR}); recordDiscarded(fx);
  assert.equal(fx.git("rev-list", "--count", `${fx.pre}..${fx.candidate}`), "4", "the inherited range holds the manifest, the delivered code, the unit and the candidate");
  const actual = readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre}));
  assert.equal(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
  const identity = successorIdentity(fx, fx.pre);
  assert.equal(identity.ok, true, JSON.stringify(identity));
  const course = identity.value.courseIdentity, introduced = hash(`${git(fx.root, ["show", `${fx.base}:${fx.manifestPath}`])}\n`);
  assert.equal(course.originalFeatureId, fx.featureId);
  assert.equal(course.originalManifestSha256, introduced, "the manifest as first added takes the place of the missing manifest at the base");
  assert.equal(course.genesisCandidate.base, fx.pre);
  assert.deepEqual(course.successor, {predecessorFeatureId: PREDECESSOR, introducingCommit: fx.base});
  const {courseKey, submissionSha256, envelopeSha256, genesisRecordSha256, ...rest} = course;
  assert.equal(courseKey, sha256Canonical({repositoryFingerprint: course.repositoryFingerprint, originalFeatureId: fx.featureId, manifestPath: fx.manifestPath, originalManifestSha256: introduced, genesisCandidate: course.genesisCandidate, successor: course.successor}));
  assert.deepEqual(identity.value.aliases, []);
});
test("C30F-G4 (b) a feature without a predecessor relation keeps CCA-MANIFEST-READ, also when the State records a discarded feature", () => {
  const fx = unitFixture({late: true}); recordDiscarded(fx);
  const actual = readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre}));
  assert.equal(actual.decision.code, "CCA-MANIFEST-READ", JSON.stringify(actual.decision));
  assert.equal(successorIdentity(fx, fx.pre).code, "CCA-MANIFEST-READ");
});
test("C30F-G4 (c) a predecessor that is not recorded discarded keeps the refusal with a typed reason", () => {
  for (const state of [null, ["feature-other"]]) {
    const fx = unitFixture({late: true, supersedes: PREDECESSOR}); if (state) recordDiscarded(fx, state);
    const actual = readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre}));
    assert.notEqual(actual.decision.status, "admitted", JSON.stringify(actual.decision));
    assert.equal(actual.decision.code, "CCA-ALIAS-MAPPING-UNAVAILABLE", JSON.stringify(actual.decision));
  }
});
test("C30F-G4 (d) a base that is not an ancestor of the commit that first added the manifest is refused CCA-MANIFEST-READ, a later base keeps the ordinary identity", () => {
  const fx = unitFixture({late: true, supersedes: PREDECESSOR}); recordDiscarded(fx);
  const sibling = git(fx.root, ["commit-tree", `${fx.pre}^{tree}`, "-p", fx.pre, "-m", "sibling"]);
  assert.equal(readCriticCourseAdmission(unitRequest(fx, {baseCommit: sibling})).decision.code, "CCA-MANIFEST-READ");
  assert.equal(successorIdentity(fx, sibling).code, "CCA-MANIFEST-READ");
  const later = successorIdentity(fx, fx.code);
  assert.equal(later.ok, true, JSON.stringify(later));
  assert.equal(later.value.courseIdentity.successor, undefined, "a base that holds the manifest never takes the successor route");
  assert.equal(later.value.courseIdentity.originalManifestSha256, hash(`${git(fx.root, ["show", `${fx.code}:${fx.manifestPath}`])}\n`));
});
test("C30F-G4 (e) a retained round 1 binds the successor course: a later round resolves the SAME course, a different base opens no second one, a changed predecessor fails the genesis binding", () => {
  // The finalizer cannot consume round 1 of a successor yet (critic-generic-batch.mjs reads the review unit at the genesis base), so the round-1 record is a real
  // consumed v2 record of another fixture, re-bound to this repository's course identity and re-sealed with the lineage's own seal functions.
  const template = consumedCourseRoundFixture();
  const record = JSON.parse(readFileSync(join(template.root, template.finalizedLineage.lineagePath), "utf8"));
  const fx = unitFixture({late: true, supersedes: PREDECESSOR}); recordDiscarded(fx);
  const round1 = successorIdentity(fx, fx.pre);
  assert.equal(round1.ok, true, JSON.stringify(round1));
  const course = round1.value.courseIdentity;
  record.candidate = {commit: fx.candidate, tree: git(fx.root, ["rev-parse", `${fx.candidate}^{tree}`])};
  record.diff.base = fx.pre;
  record.courseBinding = {...record.courseBinding, courseKey: course.courseKey, originalFeatureId: fx.featureId, originalManifestSha256: course.originalManifestSha256, genesisCandidate: course.genesisCandidate};
  record.request.compiledSha256 = sha256Canonical(compiledRequest(record));
  record.recordSha256 = sha256Canonical(recordCore(record));
  assert.equal(validateCriticReviewLineage(record).ok, true, JSON.stringify(validateCriticReviewLineage(record)));
  const evidencePath = `specs/${fx.featureId}/evidence/critic-review-lineage-1.json`, bytes = `${JSON.stringify(record)}\n`;
  mkdirSync(join(fx.root, `specs/${fx.featureId}/evidence`), {recursive: true});
  writeFileSync(join(fx.root, evidencePath), bytes);
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  manifest.artifacts.push({class: "candidate-evidence", path: evidencePath, sha256: hash(bytes), authority: false, mutability: "immutable", retention: "retain"});
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(manifest)}\n`);
  const registration = fx.commit("register the lineage of round 1");
  const later = (overrides = {}) => resolveRegisteredCriticCourseIdentity({repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.candidate, candidateCommit: fx.candidate, registrationCommit: registration, acceptedReference: null, ...overrides});
  const again = later();
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.value.courseIdentity.courseKey, course.courseKey, "the same course, not a second one");
  assert.deepEqual(again.value.courseIdentity.successor, {predecessorFeatureId: PREDECESSOR, introducingCommit: fx.base});
  assert.deepEqual(again.value.courseIdentity.genesisCandidate, course.genesisCandidate);
  assert.equal(again.value.courseIdentity.genesisRecordSha256, record.recordSha256);
  assert.equal(later({baseCommit: fx.code}).value.courseIdentity.courseKey, course.courseKey, "another request base never derives another genesis");
  // A predecessor named differently after round 1 recomputes another course key: the existing genesis binding refuses it instead of opening a second course.
  manifest.supersedes = "feature-b";
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(manifest)}\n`);
  recordDiscarded(fx, [PREDECESSOR, "feature-b"]);
  const renamed = fx.commit("name another predecessor");
  const drift = later({candidateCommit: renamed, registrationCommit: renamed});
  assert.equal(drift.ok, false);
  assert.equal(drift.code, "CCA-GENESIS-BINDING", JSON.stringify(drift));
});
test("C30F-G4 (g) the repair text of CCA-MANIFEST-READ is unchanged and gains one sentence only when the manifest declares a predecessor, naming no feature", () => {
  const plain = criticCourseRepair("CCA-MANIFEST-READ");
  assert.equal(criticCourseRepair("CCA-MANIFEST-READ", {declaresPredecessor: false}), plain);
  const extended = criticCourseRepair("CCA-MANIFEST-READ", {declaresPredecessor: true});
  assert.ok(extended.startsWith(plain) && extended.length > plain.length);
  assert.equal(extended.slice(plain.length).split(/(?<=\.)\s/u).filter(Boolean).length, 1, "exactly one added sentence");
  assert.match(extended, /discarded/u);
  assert.doesNotMatch(extended, new RegExp(PREDECESSOR, "u"));
});
// D165-CDR: a sanctioned command registers Critic diagnostic evidence in the feature manifest.
function diagFixture() {
  const fx = unitFixture({late: false});
  const dir = `specs/${fx.featureId}/evidence`;
  mkdirSync(join(fx.root, dir), {recursive: true});
  const specPath = `specs/${fx.featureId}/spec.md`, logPath = `${dir}/targeted.log`, jsonPath = `${dir}/diagnostic.json`;
  const log = "command: node synthetic-check\nlabel: targeted-check\nexitCode: 0\n--- stdout ---\npass\n--- stderr ---\n";
  const value = {schema: "pipeline.critic-diagnostic-evidence.v1", producer: "critic-diagnostic-evidence", assurance: "captured-process-output-not-host-attested",
    candidate: {commit: fx.candidate, tree: git(fx.root, ["rev-parse", `${fx.candidate}^{tree}`])},
    spec: {path: specPath, sha256: hash(readFileSync(join(fx.root, specPath)))}, guardrails: [], fullVerify: {status: "not-run", evidence: null},
    targeted: {label: "targeted-check", status: "passed", exitCode: 0, log: {path: logPath, sha256: hash(log)}}, pending: ["full-verify"]};
  const write = (v = value, p = jsonPath) => { writeFileSync(join(fx.root, p), `${JSON.stringify(v)}\n`); return p; };
  writeFileSync(join(fx.root, logPath), log); write();
  // The registration writer refuses a manifest that does not validate, so the working-tree manifest gets the full approved topology (closed keys, prd/acceptance/result/candidate-evidence).
  const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
    const path = `specs/${fx.featureId}/${rel}`; writeFileSync(join(fx.root, path), `${klass}\n`);
    return {class: klass, path, sha256: hash(readFileSync(join(fx.root, path))), authority, mutability, retention};
  });
  const committed = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify({...committed, artifacts: [...committed.artifacts, ...topo], candidate: null, supersedes: null})}\n`);
  const state = {activeFeature: {id: fx.featureId}};
  return {...fx, dir, specPath, logPath, jsonPath, value, log, write, state,
    manifestBytes: () => readFileSync(join(fx.root, fx.manifestPath)),
    register: (path = jsonPath) => addCriticDiagnosticEvidence({root: fx.root, state, path})};
}
test("D165-CDR (a) a valid diagnostic is registered with its log and the next admission no longer lacks deterministic evidence", () => {
  const fx = diagFixture();
  const result = fx.register();
  assert.equal(result.status, "diagnostic-added", JSON.stringify(result));
  const manifest = JSON.parse(fx.manifestBytes());
  for (const path of [fx.jsonPath, fx.logPath]) {
    const entry = manifest.artifacts.find(e => e.path === path);
    assert.deepEqual({...entry, sha256: undefined}, {class: "candidate-evidence", authority: false, mutability: "immutable", retention: "retain", path, sha256: undefined});
    assert.equal(entry.sha256, hash(readFileSync(join(fx.root, path))));
  }
  assert.deepEqual([...result.commitPaths].sort(), [fx.jsonPath, fx.logPath, fx.manifestPath].sort());
  fx.git("add", "."); fx.git("commit", "-qm", "register diagnostic");
  const registrationCommit = fx.git("rev-parse", "HEAD");
  const actual = readCriticCourseAdmission(runtimeRequest({root: fx.root, featureId: fx.featureId, genesisCommit: fx.base, candidateCommit: fx.candidate}, {requestedMode: "full", registrationCommit}));
  assert.notEqual(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
});
test("D165-CDR (b) another commit or tree is refused and the manifest is byte-identical", () => {
  for (const mutate of [(v, f) => { v.candidate.commit = f.pre; }, (v) => { v.candidate.tree = "1".repeat(40); }]) {
    const fx = diagFixture();
    const before = fx.manifestBytes();
    const value = structuredClone(fx.value); mutate(value, fx);
    const result = fx.register(fx.write(value));
    assert.equal(result.code, "FPR-DIAG-CANDIDATE", JSON.stringify(result));
    assert.deepEqual(fx.manifestBytes(), before);
  }
});
test("D165-CDR (c) a path outside the evidence directory, a symlink and a missing file are refused FPR-DIAG-PATH", () => {
  const fx = diagFixture();
  const before = fx.manifestBytes();
  writeFileSync(join(fx.root, "elsewhere.json"), readFileSync(join(fx.root, fx.jsonPath)));
  assert.equal(fx.register("elsewhere.json").code, "FPR-DIAG-PATH");
  assert.equal(fx.register(`${fx.dir}/missing.json`).code, "FPR-DIAG-PATH");
  assert.equal(fx.register(`specs/${fx.featureId}/evidence/../spec.md`).code, "FPR-DIAG-PATH");
  try { symlinkSync(join(fx.root, fx.jsonPath), join(fx.root, `${fx.dir}/link.json`), "file"); assert.equal(fx.register(`${fx.dir}/link.json`).code, "FPR-DIAG-PATH"); } catch (error) { if (error?.code !== "EPERM") throw error; }
  assert.deepEqual(fx.manifestBytes(), before);
});
test("D165-CDR (d) JSON that is not a diagnostic is refused FPR-DIAG-SCHEMA", () => {
  const fx = diagFixture();
  const before = fx.manifestBytes();
  assert.equal(fx.register(fx.write({schema: "something-else"}, `${fx.dir}/other.json`)).code, "FPR-DIAG-SCHEMA");
  assert.equal(fx.register(fx.write({...fx.value, extra: 1}, `${fx.dir}/extra.json`)).code, "FPR-DIAG-SCHEMA");
  writeFileSync(join(fx.root, `${fx.dir}/notjson.json`), "not json");
  assert.equal(fx.register(`${fx.dir}/notjson.json`).code, "FPR-DIAG-SCHEMA");
  assert.deepEqual(fx.manifestBytes(), before);
});
test("D165-CDR (e) a missing or altered member is refused FPR-DIAG-MEMBER", () => {
  const fx = diagFixture();
  const before = fx.manifestBytes();
  writeFileSync(join(fx.root, fx.logPath), "altered\n");
  assert.equal(fx.register().code, "FPR-DIAG-MEMBER");
  rmSync(join(fx.root, fx.logPath));
  assert.equal(fx.register().code, "FPR-DIAG-MEMBER");
  assert.deepEqual(fx.manifestBytes(), before);
});
test("D165-CDR (f) the same bytes twice are already-registered and other bytes at a registered path are FPR-DIAG-IMMUTABLE", () => {
  const fx = diagFixture();
  assert.equal(fx.register().status, "diagnostic-added");
  const once = fx.manifestBytes();
  assert.equal(fx.register().status, "already-registered");
  assert.deepEqual(fx.manifestBytes(), once);
  fx.write({...fx.value, pending: ["full-verify", "another"]});
  const result = fx.register();
  assert.equal(result.code, "FPR-DIAG-IMMUTABLE", JSON.stringify(result));
  assert.deepEqual(fx.manifestBytes(), once);
});
test("D165-CDR (g) the CLI accepts exactly the diagnostic shape and refuses any other FPR-ARGS", () => {
  const root = mkdtempSync(join(tmpdir(), "critic-diag-cli-"));
  const run = (argv) => { let text = ""; const code = runRegisterFeaturePackage(argv, (t) => { text += t; }); return {code, out: JSON.parse(text)}; };
  const accepted = run(["--root", root, "--add-diagnostic-evidence", "specs/x/evidence/d.json"]);
  assert.notEqual(accepted.out.code, "FPR-ARGS", JSON.stringify(accepted.out));
  for (const argv of [["--add-diagnostic-evidence", "p", "--root", root], ["--root", root, "--add-diagnostic-evidence"], ["--root", root, "--add-diagnostic-evidence", "--root"], ["--root", root, "--add-diagnostic-evidence", "a", "b"], ["--root", root, "--add-review-unit", "x"]]) {
    const refusal = run(argv);
    assert.equal(refusal.code, 2); assert.equal(refusal.out.code, "FPR-ARGS", JSON.stringify(argv));
  }
});
test("D165-CDR (h) the deterministic-unavailable repair names the producing and the registering command", () => {
  const repair = criticCourseRepair("CCA-DETERMINISTIC-UNAVAILABLE");
  assert.equal(typeof repair, "string");
  assert.match(repair, /scripts\/critic-diagnostic-evidence\.mjs/u);
  assert.match(repair, /register-feature-package\.mjs --root <root> --add-diagnostic-evidence <path>/u);
  assert.match(repair, /critic-dispatch-preflight\.mjs/u);
});
// D167-PF78: the producer writes where the registrar accepts it; the whole route is one chain.
import {produceCriticDiagnostic} from "./critic-diagnostic-producer.mjs";
import {planVerifySelection} from "./verify-selection.mjs";
function chainFixture({verifyAt}) {
  const fx = unitFixture({late: false});
  writeFileSync(join(fx.root, ".git/info/exclude"), "/evidence/\n");
  const dir = `specs/${fx.featureId}/evidence`, specPath = `specs/${fx.featureId}/spec.md`;
  const tree = git(fx.root, ["rev-parse", `${fx.candidate}^{tree}`]);
  const verify = {schema: "pipeline.verify-evidence.v0", commit: fx.candidate, tree, exitCode: 0, steps: [{name: "check", exitCode: 0}],
    selection: planVerifySelection({mode: "critic", candidateCommit: fx.candidate, registeredSuiteIds: ["check"], policy: {schema: "pipeline.verify-selection.v1", baseline: ["check"], areas: [{id: "all", paths: ["**"], suites: ["check"]}]}})};
  mkdirSync(join(fx.root, verifyAt.split("/").slice(0, -1).join("/")), {recursive: true});
  writeFileSync(join(fx.root, verifyAt), JSON.stringify(verify));
  const jsonPath = `${dir}/diagnostic.json`, logPath = `${dir}/targeted.log`;
  const value = produceCriticDiagnostic({root: fx.root, specPath, command: [process.execPath, "-e", "console.log('ok')"], logPath, fullVerifyPath: verifyAt});
  writeFileSync(join(fx.root, jsonPath), `${JSON.stringify(value, null, 2)}\n`);
  const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
    const path = `specs/${fx.featureId}/${rel}`; writeFileSync(join(fx.root, path), `${klass}\n`);
    return {class: klass, path, sha256: hash(readFileSync(join(fx.root, path))), authority, mutability, retention};
  });
  const committed = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify({...committed, artifacts: [...committed.artifacts, ...topo], candidate: null, supersedes: null})}\n`);
  return {...fx, value, jsonPath, logPath, register: () => addCriticDiagnosticEvidence({root: fx.root, state: {activeFeature: {id: fx.featureId}}, path: jsonPath})};
}
test("D167-PF78 (2,3) produce into specs/<id>/evidence with a copied full-verify member, register, and admission no longer lacks deterministic evidence", () => {
  const fx = chainFixture({verifyAt: "specs/unit-feature/evidence/verify-copy.json"});
  assert.equal(fx.value.fullVerify.status, "passed");
  const result = fx.register();
  assert.equal(result.status, "diagnostic-added", JSON.stringify(result));
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  for (const path of [fx.jsonPath, fx.logPath, fx.value.fullVerify.evidence.path]) assert.ok(manifest.artifacts.some(e => e.path === path && e.class === "candidate-evidence"), path);
  fx.git("add", "."); fx.git("commit", "-qm", "register diagnostic");
  const registrationCommit = fx.git("rev-parse", "HEAD");
  const actual = readCriticCourseAdmission(runtimeRequest({root: fx.root, featureId: fx.featureId, genesisCommit: fx.base, candidateCommit: fx.candidate}, {requestedMode: "full", registrationCommit}));
  assert.notEqual(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
});
// C30F-G2: the diagnostic is produced while an evidence-only commit already follows the candidate; it binds the candidate, registers, and the admission accepts it with no carry.
test("C30F-G2 a diagnostic produced behind an evidence-only follower is registered and admitted for the candidate, with the exact-commit digest and no carry", () => {
  const fx = unitFixture({late: false});
  writeFileSync(join(fx.root, ".git/info/exclude"), "/evidence/\n");
  const dir = `specs/${fx.featureId}/evidence`, specPath = `specs/${fx.featureId}/spec.md`;
  // The candidate under review: the feature topology (a manifest change and its documents).
  const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"]].map(([klass, rel, authority, mutability, retention]) => {
    const path = `specs/${fx.featureId}/${rel}`; writeFileSync(join(fx.root, path), `${klass}\n`);
    return {class: klass, path, sha256: hash(readFileSync(join(fx.root, path))), authority, mutability, retention};
  });
  const readManifest = () => JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  const writeManifest = (value) => writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify({...value, candidate: null, supersedes: null})}\n`);
  writeManifest({...readManifest(), artifacts: [...readManifest().artifacts, ...topo]});
  const candidate = fx.commit("topology candidate");
  // The follower: one exact manifest registration of an earlier round's evidence file, made BEFORE this candidate's diagnostic exists.
  mkdirSync(join(fx.root, dir), {recursive: true});
  const earlier = `${dir}/earlier-round.json`, earlierBody = "{\"note\":\"earlier round\"}\n";
  writeFileSync(join(fx.root, earlier), earlierBody);
  writeManifest({...readManifest(), artifacts: [...readManifest().artifacts, {class: "candidate-evidence", path: earlier, sha256: hash(earlierBody), authority: false, mutability: "immutable", retention: "retain"}]});
  const follower = fx.commit("evidence registered after the candidate");
  assert.notEqual(follower, candidate);
  const jsonPath = `${dir}/diagnostic.json`, logPath = `${dir}/targeted.log`;
  const value = produceCriticDiagnostic({root: fx.root, candidate, specPath, command: [process.execPath, "-e", "console.log('ok')"], logPath});
  assert.equal(value.candidate.commit, candidate, "the diagnostic binds the candidate, not the follower HEAD");
  assert.match(readFileSync(join(fx.root, logPath), "utf8"), new RegExp(`head: ${follower}`, "u"), "the capture names the follower HEAD");
  writeFileSync(join(fx.root, jsonPath), `${JSON.stringify(value, null, 2)}\n`);
  const result = addCriticDiagnosticEvidence({root: fx.root, state: {activeFeature: {id: fx.featureId}}, path: jsonPath});
  assert.equal(result.status, "diagnostic-added", JSON.stringify(result));
  const registrationCommit = fx.commit("register the candidate-bound diagnostic");
  const actual = readCriticCourseAdmission(runtimeRequest({root: fx.root, featureId: fx.featureId, genesisCommit: fx.base, candidateCommit: candidate}, {requestedMode: "full", registrationCommit}));
  assert.notEqual(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
  assert.equal(actual.deterministicEvidenceSha256, sha256Canonical([{path: jsonPath, sha256: hash(readFileSync(join(fx.root, jsonPath)))}]), "exact-commit digest, no carry entry");
});
test("D167-PF78 (3) a diagnostic whose full-verify member is the fixed evidence/verify-latest.json is refused FPR-DIAG-PATH naming the copy-then-produce route", () => {
  const fx = chainFixture({verifyAt: "evidence/verify-latest.json"});
  const before = readFileSync(join(fx.root, fx.manifestPath));
  const result = fx.register();
  assert.equal(result.code, "FPR-DIAG-PATH", JSON.stringify(result));
  assert.match(result.message ?? JSON.stringify(result), /copy/u);
  assert.match(result.message ?? JSON.stringify(result), /--full-verify/u);
  assert.deepEqual(readFileSync(join(fx.root, fx.manifestPath)), before);
});
// G18 slice B: every reviewer-admission refusal code names a recovery or an explicit no-route.
const ccaCodes = [...new Set(readFileSync(new URL("./critic-course-admission.mjs", import.meta.url), "utf8").match(/CCA-[A-Z0-9]+(?:-[A-Z0-9]+)*/gu))].sort();
test("G18B (a) the enumerated CCA code set is non-trivial and includes the three repaired codes", () => {
  assert.ok(ccaCodes.length > 40, String(ccaCodes.length));
  for (const code of ["CCA-DETERMINISTIC-UNAVAILABLE", "CCA-REVIEW-UNIT-REQUIRED", "CCA-MANIFEST-READ"]) assert.ok(ccaCodes.includes(code), code);
});
test("G18B (b) every CCA refusal code yields a non-null recovery or an explicit no-route naming who decides", () => {
  for (const code of ccaCodes) {
    const repair = criticCourseRepair(code);
    assert.notEqual(repair, null, code);
    if (typeof repair === "string") { assert.ok(repair.length > 20, code); continue; }
    assert.equal(repair.route, "none", code);
    assert.ok(["PO", "Coordinator"].includes(repair.decidedBy), code);
    assert.equal(typeof repair.reason, "string", code);
    assert.ok(repair.reason.length > 0, code);
  }
});
test("G18B (c) the three existing repairs keep their exact text and non-CCA input stays null", () => {
  const sha = (v) => hash(Buffer.from(v));
  // QG-04 restatement (D204 item 4): the intent (this repair text is pinned byte for byte) stays; only the CCA-DETERMINISTIC-UNAVAILABLE text changed, from the two-commit route to the one evidence-only commit route that evidenceCommitV2 accepts.
  assert.equal(sha(criticCourseRepair("CCA-DETERMINISTIC-UNAVAILABLE")), "bbf8dace263856677906db60acb2609c9de4690f968349ca7cfee1706be25df1");
  assert.equal(sha(criticCourseRepair("CCA-REVIEW-UNIT-REQUIRED")), "5529bda66d4b0b02095cf06d726b032e7360a4692a00e859cb3801659162a4c4");
  // QG-04 restatement (candidate 30g): the intent (the repair text is pinned byte for byte) stays; the CCA-MANIFEST-READ text grew by the sentence that names --successor-of for a feature that replaces a discarded one (a retest with the 30e distribution never found the flag).
  assert.equal(sha(criticCourseRepair("CCA-MANIFEST-READ")), "757ba93a64dba64b9c316e0b94ad6cefa313f5bcba139eca76a2995db1aa8394");
  assert.match(criticCourseRepair("CCA-MANIFEST-READ"), /--successor-of <feature id of the discarded predecessor>/u);
  assert.equal(criticCourseRepair("CDP-COURSE-UNAVAILABLE"), null);
  assert.equal(criticCourseRepair(undefined), null);
});
// D51-CARRY: diagnostic evidence bound to an ancestor commit A is carried to a later candidate B only across a registered evidence-only range.
function carryFixture() {
  const fx = diagFixture();
  fx.git("add", ".");
  fx.git("reset", "-q", "--", fx.logPath, fx.jsonPath);
  fx.git("commit", "-qm", "topology without diagnostic");
  const evidenced = fx.git("rev-parse", "HEAD");
  fx.write({...fx.value, candidate: {commit: evidenced, tree: fx.git("rev-parse", `${evidenced}^{tree}`)}});
  const result = fx.register();
  assert.equal(result.status, "diagnostic-added", JSON.stringify(result));
  fx.git("add", "."); fx.git("commit", "-qm", "register diagnostic for the evidenced commit");
  const registered = fx.git("rev-parse", "HEAD");
  const entries = [{path: fx.jsonPath, sha256: hash(readFileSync(join(fx.root, fx.jsonPath)))}];
  const admit = (candidate, registrationCommit = candidate) =>
    readCriticCourseAdmission(runtimeRequest({root: fx.root, featureId: fx.featureId, genesisCommit: fx.base, candidateCommit: candidate}, {requestedMode: "full", registrationCommit}));
  return {...fx, evidenced, registered, entries, admit};
}
test("D51-CARRY (a) evidence for A is accepted for B across a registered evidence-only range and the carry proof is in the digest", () => {
  const fx = carryFixture();
  const actual = fx.admit(fx.registered);
  assert.notEqual(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
  assert.match(actual.deterministicEvidenceSha256 ?? "", /^[0-9a-f]{64}$/u, JSON.stringify(actual));
  assert.notEqual(actual.deterministicEvidenceSha256, sha256Canonical(fx.entries));
});
test("D51-CARRY (b) evidence is not carried when a non-evidence file changed in the range", () => {
  const fx = carryFixture();
  writeFileSync(join(fx.root, "src/code.mjs"), "export const delivered = 3;\n");
  fx.git("add", "."); fx.git("commit", "-qm", "source change after evidence");
  const actual = fx.admit(fx.git("rev-parse", "HEAD"));
  assert.equal(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
});
test("D51-CARRY (c) evidence is not carried when the spec content differs at B", () => {
  const fx = carryFixture();
  writeFileSync(join(fx.root, fx.specPath), "# Spec\nAC-1 changed behavior\n");
  fx.git("add", "."); fx.git("commit", "-qm", "spec change after evidence");
  const actual = fx.admit(fx.git("rev-parse", "HEAD"));
  assert.equal(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
});
test("D51-CARRY (d) evidence is not carried when a correction commit exists in the range", () => {
  const fx = carryFixture();
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify({...manifest, feature: {...manifest.feature, rigor: 2}})}\n`);
  fx.git("add", "."); fx.git("commit", "-qm", "manifest correction after evidence");
  const actual = fx.admit(fx.git("rev-parse", "HEAD"));
  assert.equal(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
});
test("D51-CARRY (e) exact-commit evidence behaves as before and records no carry in the digest", () => {
  const fx = carryFixture();
  const actual = fx.admit(fx.evidenced, fx.registered);
  assert.notEqual(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
  assert.equal(actual.deterministicEvidenceSha256, sha256Canonical(fx.entries), JSON.stringify(actual));
});
// PF-94 c16: a REAL consumed course round (claim, session finalization in the owner store), reused by the delta-request slice.
import { admitSessionCriticReview, exportSessionCriticEvidence, finalizeSessionCriticReview } from "../scripts/session-critic-finalizer.mjs";
import { preflightCriticDispatch } from "../scripts/critic-dispatch-preflight.mjs";
import { registerGenericCriticBatch } from "./critic-generic-batch.mjs";
import { addCriticReviewLineage } from "./feature-package-registration.mjs";
import { chmodSync, existsSync, readdirSync } from "node:fs";
import { readConsumedCandidateResult } from "../scripts/critic-packet-preflight.mjs";
const pf94Commit = (root, message) => { git(root, ["add", "."]); git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]); return git(root, ["rev-parse", "HEAD"]); };
const pf94Guardrails = [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"];
const pf94Verdict = { findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "candidate evidence inspected", briefing_violations: [], pass: true };
// PF-98: a Delta range always contains the registered lineage and delta-request files, so the real route derives the
// correction input bindings for it and passes the file; this writes that file under scratch/ and returns its path.
import { deriveCriticCorrectionInputBindings } from "./critic-correction-input-bindings.mjs";
const pf94Bindings = (root, base, head) => {
  const path = `scratch/correction-input-bindings-${head.slice(0, 12)}.json`;
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, path), `${JSON.stringify(deriveCriticCorrectionInputBindings({ repoRoot: root, base, head, projectStateOptional: true }), null, 2)}\n`);
  return path;
};
const pf94Origin = (q) => ({ schema: "pipeline.session-critic-source-return.v1", issuer: "source", packetId: q.packetId, packetDigest: q.packetDigest, claimant: q.claimant, sessionId: q.sessionId, verdictSha256: q.verdictSha256, issuedAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 60000 });
/** course=true: the course path (claim written at admit). course=false: the previous behaviour, generic batch plus caller-authored fallback, no course claim. */
// Options: course (true: course path with claim; false: generic batch + caller-authored fallback, no claim), failing (true: the round did NOT pass and carries one open major finding), featureId, logicalWorkIds, taskId.
export function consumedCourseRoundFixture({ course = true, failing = false, featureId = "held-feature", logicalWorkIds = ["scope-one", "scope-two"], taskId = "feature-held-task", extraCandidateFiles = [], verdict = null, callerAuthored = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pf94-course-round-"));
  git(root, ["init", "-q", "-b", "main"]);
  mkdirSync(join(root, ".claude"), { recursive: true }); mkdirSync(join(root, "governance", "guidelines"), { recursive: true }); mkdirSync(join(root, "governance", "policies"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
  writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
  writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
  writeFileSync(join(root, ".gitignore"), "/evidence/\n");
  pf94Commit(root, "base");
  const prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  mkdirSync(join(root, prefix, "design"), { recursive: true }); mkdirSync(join(root, prefix, "evidence"), { recursive: true });
  writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\n");
  const unit = { schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one complete behavior", specPath, logicalWorkIds, criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null };
  writeFileSync(join(root, unitPath), JSON.stringify(unit));
  // The registration writer refuses a manifest that does not validate: the approved topology (closed keys, prd/acceptance/result/candidate-evidence) is part of the fixture.
  const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
    const path = `${prefix}/${rel}`; writeFileSync(join(root, path), `${klass}\n`);
    return { class: klass, path, sha256: hash(readFileSync(join(root, path))), authority, mutability, retention };
  });
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
    { class: "spec", path: specPath, sha256: hash(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
    { class: "design", path: unitPath, sha256: hash(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" }, ...topo] };
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  const base = pf94Commit(root, "declare feature review unit");
  writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\nImplemented behavior.\n");
  manifest.artifacts[0].sha256 = hash(readFileSync(join(root, specPath)));
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  for (const extra of extraCandidateFiles) { mkdirSync(dirname(join(root, extra)), { recursive: true }); writeFileSync(join(root, extra), `export const marker = 1;\n`); }
  const candidate = pf94Commit(root, "integrate feature behavior");
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [candidate], candidateCommit: candidate, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: [specPath] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  mkdirSync(join(root, "evidence"), { recursive: true });
  writeFileSync(join(root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify(record));
  const logPath = `${prefix}/evidence/targeted.log`, diagnosticPath = `${prefix}/evidence/diagnostic.json`, capturedPath = `evidence/${featureId}-targeted.log`;
  const diagnostic = produceCriticDiagnostic({ root, candidate, specPath, guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"], command: [process.execPath, "-e", "process.exit(0)"], logPath: capturedPath });
  writeFileSync(join(root, logPath), readFileSync(join(root, capturedPath)));
  diagnostic.targeted.log.path = logPath;
  writeFileSync(join(root, diagnosticPath), JSON.stringify(diagnostic));
  for (const path of [logPath, diagnosticPath]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: hash(readFileSync(join(root, path))), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  const registrationCommit = pf94Commit(root, "register captured feature diagnostics");
  const preflightInput = { root, base, candidate, specPath, guardrailPaths: course ? [] : pf94Guardrails, evidencePaths: [diagnosticPath], priorCriticEvidencePath: null };
  if (course) preflightInput.courseContext = { featureId, registrationCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath: null };
  const packetId = "9a".repeat(16);
  const request = { preflightInput, taskId, projectId: "pipeline", sessionId: "feature-held-review", packetId, route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" }, verdict: verdict ?? (failing ? { ...pf94Verdict, pass: false, findings: [{ gap: "behavior missing", risk: "consumer breaks", severity: "major", evidence: `${specPath}:1`, spec_ref: "AC-1" }] } : pf94Verdict) };
  let preflightBeforeBatch = null;
  if (!course) {
    preflightBeforeBatch = preflightCriticDispatch({ ...preflightInput, courseContext: { featureId, registrationCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath: null } });
    assert.equal(preflightBeforeBatch.status, "packet-ready", JSON.stringify(preflightBeforeBatch));
    // The pre-rule preflight carried no course admission (generic path); strip it so the finalizer takes the generic-batch branch.
    preflightBeforeBatch = { ...preflightBeforeBatch, coordinatorOnly: { ...preflightBeforeBatch.coordinatorOnly, courseAdmission: null } };
    const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
    mkdirSync(controlRoot, { recursive: true, mode: 0o700 }); chmodSync(join(root, ".git", "agent-pipeline"), 0o700); chmodSync(controlRoot, 0o700);
    const reg = registerGenericCriticBatch({ repoRoot: root, controlRoot, declaration: { taskId, baseCommit: base, candidateCommit: candidate, logicalWorkIds, specPath, guardrailPaths: pf94Guardrails, signedQualityImportAnchor: null, reviewUnitPath: unitPath } });
    request.genericBatchRef = { ...reg.batchRef, memberSha256: reg.memberSha256 };
    request.allowCallerAuthoredFallback = true;
  }
  // Upgrade state: the round was admitted BEFORE the course rule existed, so its preflight ran with no generic batch registered. Today's preflight refuses a feature unit whose work ids a generic batch owns (CGB-CONFLICT), so the packet-ready result computed beforehand is replayed through the dependency seam.
  const origin = callerAuthored ? () => null : pf94Origin;
  const deps = course ? { readOriginalSourceReturnFn: origin } : { readOriginalSourceReturnFn: origin, preflightCriticDispatchFn: () => preflightBeforeBatch };
  admitSessionCriticReview(request, course ? {} : { preflightCriticDispatchFn: deps.preflightCriticDispatchFn });
  const finalized = finalizeSessionCriticReview(request, deps);
  assert.equal(finalized.status, "completed");
  const courseRequest = { repoRoot: root, featureId, baseCommit: base, candidateCommit: candidate, registrationCommit, requestedMode: "full", acceptedReference: null, criterionLocator: null, deltaRequestPath: null };
  return { root, featureId, base, candidate, registrationCommit, packetId, manifestPath, courseRequest, finalizedLineage: finalized.lineage, decisionBefore: readCriticCourseAdmission(courseRequest).decision, deltaBefore: readCriticCourseAdmission({ ...courseRequest, requestedMode: "delta" }).decision };
}
const pf94Lineage = (fx) => addCriticReviewLineage({ root: fx.root, packetId: fx.packetId });
// W9 / D223: the finalizer WRITES the lineage into the working tree when a round finishes. The cases below that used to register it by
// hand (and asserted "lineage-added") now assert the finalizer's own write first (status "written", no register call), then the
// explicit register call as an idempotent replay ("already-registered"). Their other assertions and intents are unchanged.
const pf94WrittenOf = (root, packetId, written) => {
  assert.equal(written?.status, "written", `the finalizer writes the lineage when the round finishes: ${JSON.stringify(written)}`);
  const replay = addCriticReviewLineage({ root, packetId });
  assert.equal(replay.status, "already-registered", `the explicit register call is a replay: ${JSON.stringify(replay)}`);
  assert.equal(replay.lineagePath, written.lineagePath);
  return written;
};
const pf94Written = (fx) => pf94WrittenOf(fx.root, fx.packetId, fx.finalizedLineage);
// The tree an older build leaves (round finished, nothing registered yet): the cases that need that pre-finalizer state drive it by
// undoing the finalizer's write; the production step under test is not stubbed.
const pf94UnwrittenOf = (root, manifestPath, written) => { git(root, ["checkout", "--", manifestPath]); rmSync(join(root, written.lineagePath), { force: true }); };
const pf94Unwritten = (fx) => pf94UnwrittenOf(fx.root, fx.manifestPath, fx.finalizedLineage);
test("PF94 LINEAGE (a) the verb registers the lineage of a real consumed course round and the next admission asks for the delta request", () => {
  const fx = consumedCourseRoundFixture();
  console.log("PF94 fixture admission before:", JSON.stringify(fx.decisionBefore), JSON.stringify(fx.deltaBefore));
  assert.equal(fx.decisionBefore.code, "RE-FIRST-FULL");
  assert.equal(fx.deltaBefore.code, "CCA-REQUESTED-MODE");
  const added = pf94Written(fx);
  assert.equal(added.status, "written", JSON.stringify(added));
  assert.match(added.lineagePath, new RegExp(`^specs/${fx.featureId}/evidence/critic-lineage-[a-f0-9]{64}\\.json$`, "u"));
  assert.deepEqual(added.commitPaths, [fx.manifestPath, added.lineagePath]);
  const registration = pf94Commit(fx.root, "register the lineage");
  const after = readCriticCourseAdmission({ ...fx.courseRequest, registrationCommit: registration, requestedMode: "delta" });
  console.log("PF94 admission after:", JSON.stringify(after.decision));
  // The fixture round PASSED, so the registered history of length 1 ends the course (RE-CONSUMED-PACKAGE-PASS); a round with findings asks for the delta request (CCA-DELTA-REQUIRED). Either way the history is read and CCA-REQUESTED-MODE is gone.
  assert.notEqual(after.decision.code, "CCA-REQUESTED-MODE", JSON.stringify(after.decision));
  assert.equal(after.decision.code, "RE-CONSUMED-PACKAGE-PASS", JSON.stringify(after.decision));
});
test("C27 LINEAGE the record of a course round says when the caller transcribed the verdict, and says nothing for a Source-issued round", () => {
  const issued = consumedCourseRoundFixture();
  assert.equal(Object.hasOwn(JSON.parse(readFileSync(join(issued.root, issued.finalizedLineage.lineagePath), "utf8")).lane, "origin"), false);
  const transcribed = consumedCourseRoundFixture({ callerAuthored: true });
  assert.equal(transcribed.finalizedLineage.status, "written", JSON.stringify(transcribed.finalizedLineage));
  const lane = JSON.parse(readFileSync(join(transcribed.root, transcribed.finalizedLineage.lineagePath), "utf8")).lane;
  assert.equal(lane.origin, "caller-authored-fallback");
  assert.equal(lane.independent, true, "the field keeps meaning an own round lane");
});
test("PF97 LINEAGE (special file names) the real registration route of a consumed course round accepts special file names up to the registered lineage", () => {
  const specialPaths = ["src/app/(app)/(auth)/anmelden/page.tsx", "src/app/[slug]/page.tsx", "src/app/@modal/(.)photo/page.tsx", "routes/$id.tsx", "src/with space.ts", `src/m${String.fromCodePoint(252)}ller.ts`, "src/a+b=c,d~e.ts", "src/with:colon.ts"];
  let fx;
  assert.doesNotThrow(() => { fx = consumedCourseRoundFixture({ extraCandidateFiles: specialPaths }); }, "step fixture: preflight, admission and finalize accept the special paths");
  const added = pf94Written(fx);
  assert.equal(added.status, "written", `step finalizer lineage write: ${JSON.stringify(added)}`);
  const lineage = JSON.parse(readFileSync(join(fx.root, added.lineagePath), "utf8"));
  const expected = execFileSync("git", ["diff", "--name-only", "-z", fx.base, fx.candidate], { cwd: fx.root, encoding: "utf8" }).split("\0").filter(Boolean);
  for (const p of specialPaths) assert.ok(expected.includes(p), `step expected range paths hold ${p}`);
  assert.deepEqual(lineage.diff.changedPaths, expected, "step registered lineage diff paths equal the sorted candidate paths, unquoted");
  pf94Commit(fx.root, "register the lineage");
  const registration = git(fx.root, ["rev-parse", "HEAD"]);
  const after = readCriticCourseAdmission({ ...fx.courseRequest, registrationCommit: registration, requestedMode: "delta" });
  assert.notEqual(after.decision.code, "CCA-REQUESTED-MODE", `step next delta admission: ${JSON.stringify(after.decision)}`);
  assert.doesNotMatch(JSON.stringify(after.decision), /path/iu, `step next delta admission refuses no path: ${JSON.stringify(after.decision)}`);
});
test("PF94 LINEAGE (b) replay is idempotent and names the same path", () => {
  const fx = consumedCourseRoundFixture();
  const first = pf94Lineage(fx);
  const again = pf94Lineage(fx);
  assert.equal(again.status, "already-registered", JSON.stringify(again));
  assert.equal(again.lineagePath, first.lineagePath);
  pf94Commit(fx.root, "register the lineage");
  const third = pf94Lineage(fx);
  assert.equal(third.status, "already-registered", JSON.stringify(third));
  assert.equal(third.lineagePath, first.lineagePath);
});
test("PF94 LINEAGE (c) an unconsumed packet is refused FPR-LINEAGE-NOT-CONSUMED and nothing is written", () => {
  const fx = consumedCourseRoundFixture();
  const before = readFileSync(join(fx.root, fx.manifestPath));
  const actual = addCriticReviewLineage({ root: fx.root, packetId: "ab".repeat(16) });
  assert.equal(actual.code, "FPR-LINEAGE-NOT-CONSUMED", JSON.stringify(actual));
  assert.deepEqual(readFileSync(join(fx.root, fx.manifestPath)), before);
});
test("PF94 LINEAGE (d) upgrade state: a round finalized outside the course (caller-authored fallback, no claim) is refused with the takeover repair", () => {
  const fx = consumedCourseRoundFixture({ course: false });
  const before = readFileSync(join(fx.root, fx.manifestPath));
  const actual = pf94Lineage(fx);
  assert.equal(actual.code, "FPR-LINEAGE-NO-COURSE-CLAIM", JSON.stringify(actual));
  for (const word of ["inspect-course-takeover", "supersede-course-takeover", "round 1"]) assert.ok(actual.reason.includes(word), actual.reason);
  assert.deepEqual(readFileSync(join(fx.root, fx.manifestPath)), before);
});
test("PF94 LINEAGE (g) a failing round with an open finding: after the lineage is registered the delta admission asks for the delta request", () => {
  const fx = consumedCourseRoundFixture({ failing: true });
  const added = pf94Written(fx);
  assert.equal(added.status, "written", JSON.stringify(added));
  const registration = pf94Commit(fx.root, "register the lineage");
  mkdirSync(join(fx.root, "src"), { recursive: true }); writeFileSync(join(fx.root, "src/fix.mjs"), "export const fixed = 1;\n");
  const correction = pf94Commit(fx.root, "correction after the failing round");
  // The deterministic gate needs registered diagnostic evidence bound to the CORRECTION candidate: produced and registered the way the fixture registers its round's diagnostic.
  const specPath = `specs/${fx.featureId}/spec.md`, logPath = `specs/${fx.featureId}/evidence/targeted-correction.log`, diagnosticPath = `specs/${fx.featureId}/evidence/diagnostic-correction.json`, capturedPath = `evidence/${fx.featureId}-targeted-correction.log`;
  const diagnostic = produceCriticDiagnostic({ root: fx.root, candidate: correction, specPath, guardrailPaths: pf94Guardrails, command: [process.execPath, "-e", "process.exit(0)"], logPath: capturedPath });
  writeFileSync(join(fx.root, logPath), readFileSync(join(fx.root, capturedPath)));
  diagnostic.targeted.log.path = logPath;
  writeFileSync(join(fx.root, diagnosticPath), JSON.stringify(diagnostic));
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  for (const path of [logPath, diagnosticPath]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: hash(readFileSync(join(fx.root, path))), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(fx.root, fx.manifestPath), JSON.stringify(manifest));
  const evidenceRegistration = pf94Commit(fx.root, "register the correction diagnostic");
  const after = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: fx.candidate, candidateCommit: correction, registrationCommit: evidenceRegistration, requestedMode: "delta" });
  console.log("PF94 (g) registration:", registration, "admission after:", JSON.stringify(after.decision));
  assert.equal(after.decision.code, "CCA-DELTA-REQUIRED", JSON.stringify(after.decision));
  const record = JSON.parse(readFileSync(join(fx.root, added.lineagePath), "utf8"));
  console.log("PF94 (g) record findings:", JSON.stringify(record.findings), JSON.stringify(record.verdict));
  assert.ok(record.findings.some((f) => f.status === "open"), JSON.stringify(record.findings));
});
test("PF94 LINEAGE (h) the receipt carries no coverage fields, only the reviewed range: the written coverage is bound to that receipt and range, and a failing round is still a complete review of the diff", () => {
  const fx = consumedCourseRoundFixture({ failing: true });
  const consumed = readConsumedCandidateResult({ controlRoot: join(fx.root, ".git", "agent-pipeline", "critic-packets"), packetId: fx.packetId });
  assert.deepEqual(Object.keys(consumed.receipt).filter((k) => /coverage|package|edge|complete/iu.test(k)), []);
  assert.deepEqual(consumed.receipt.reviewRange, { base: consumed.packet.candidate.base, commit: consumed.packet.candidate.commit, diffSha256: consumed.packet.diff.sha256 });
  assert.equal(consumed.receipt.reviewPass, false);
  const added = pf94Written(fx);
  assert.equal(added.status, "written", JSON.stringify(added));
  const record = JSON.parse(readFileSync(join(fx.root, added.lineagePath), "utf8"));
  assert.equal(record.coverage.receiptSha256, record.consumedResult.receiptSha256);
  assert.deepEqual(record.coverage.changedPaths, consumed.packet.diffPaths);
  assert.deepEqual(record.coverage.acceptanceIds, ["AC-1"]);
  assert.equal(record.verdict.status, "findings");
});
test("PF94 LINEAGE (e) HEAD behind a correction commit is refused FPR-LINEAGE-TRANSPORT and says to register before the next correction", () => {
  const fx = consumedCourseRoundFixture();
  // Pre-finalizer state (D223): the round finished but nothing is registered; the correction commit then follows it.
  assert.equal(fx.finalizedLineage.status, "written");
  pf94Unwritten(fx);
  mkdirSync(join(fx.root, "src"), { recursive: true }); writeFileSync(join(fx.root, "src/fix.mjs"), "export const fixed = 1;\n");
  pf94Commit(fx.root, "correction after the round");
  const actual = pf94Lineage(fx);
  assert.equal(actual.code, "FPR-LINEAGE-TRANSPORT", JSON.stringify(actual));
  assert.ok(actual.reason.includes("before the next correction commit"), actual.reason);
});
test("PF94 LINEAGE (f) the CLI accepts exactly the lineage shape", () => {
  const lines = [];
  for (const argv of [["--root", "/nonexistent-root", "--add-review-lineage"], ["--root", "/nonexistent-root", "--add-review-lineage", "--packet"], ["--root", "/nonexistent-root", "--add-review-lineage", "--packet", "--force"], ["--root", "/nonexistent-root", "--add-review-lineage", "--packet", "xyz"]]) {
    assert.equal(runRegisterFeaturePackage(argv, (text) => lines.push(text)), 2, argv.join(" "));
  }
  for (const line of lines) assert.equal(JSON.parse(line).code, "FPR-ARGS", line);
});
// PF94 DELTA: the verb --add-delta-request builds, writes and registers the canonical delta request of the next round. The namespace import keeps a missing export a per-case failure.
import * as pf94Fpr from "./feature-package-registration.mjs";
const pf94DeltaInput = () => ({ changedBehaviorClaims: ["fix-one"], pathInvariantMap: { "src/fix.mjs": ["inv-one"] }, coordinatorImpactConfirmed: true, trustBoundaryChanged: false, impactAmbiguous: false });
const pf94CommitPaths = (root, paths, message) => { git(root, ["add", "--", ...paths]); git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]); return git(root, ["rev-parse", "HEAD"]); };
// Default input works the way an operator does: call the verb once with a placeholder map, read the derived changed paths from the refusal, write one entry per printed path.
const pf94WriteInput = (fx, value) => {
  if (value === undefined) {
    writeFileSync(join(fx.root, "delta-input.json"), JSON.stringify({ ...pf94DeltaInput(), pathInvariantMap: { "placeholder.mjs": ["inv-one"] } }));
    const first = pf94Fpr.addCriticDeltaRequest({ root: fx.root, inputPath: "delta-input.json" });
    assert.equal(first.code, "FPR-DELTA-MAP", JSON.stringify(first));
    value = { ...pf94DeltaInput(), pathInvariantMap: Object.fromEntries(first.changedPaths.map((path) => [path, ["inv-one"]])) };
  }
  writeFileSync(join(fx.root, "delta-input.json"), typeof value === "string" ? value : JSON.stringify(value)); return "delta-input.json";
};
// C30d: an input whose trustBoundaryChanged or impactAmbiguous is true (the effective full round) is registered only with the Coordinator's explicit confirmation; these cases mean the full round, so they confirm it.
const pf94WantsFullRound = (fx, inputPath) => { try { const input = JSON.parse(readFileSync(join(fx.root, inputPath), "utf8")); return input?.trustBoundaryChanged === true || input?.impactAmbiguous === true; } catch { return false; } };
const pf94Delta = (fx, inputPath = "delta-input.json") => pf94Fpr.addCriticDeltaRequest({ root: fx.root, inputPath, confirmFullRound: pf94WantsFullRound(fx, inputPath) });
/** Failing round, lineage registered and committed, a correction commit; with diagnostic=true the correction diagnostic is produced and registered the way PF94 LINEAGE (g) does. */
function pf94DeltaFixture({ lineage = true, correction = true, diagnostic = true, failing = true, verdict = null, extraCorrectionFiles = {} } = {}) {
  const fx = consumedCourseRoundFixture({ failing, verdict });
  let lineageAdded = null;
  if (lineage) { lineageAdded = pf94Written(fx); assert.equal(lineageAdded.status, "written", JSON.stringify(lineageAdded)); pf94CommitPaths(fx.root, lineageAdded.commitPaths, "register the lineage"); }
  else pf94Unwritten(fx); // no registered lineage yet: the tree an older build leaves (D223)
  let correctionCommit = null, evidenceRegistration = null;
  if (correction) { mkdirSync(join(fx.root, "src"), { recursive: true }); writeFileSync(join(fx.root, "src/fix.mjs"), "export const fixed = 1;\n"); for (const [path, text] of Object.entries(extraCorrectionFiles)) { mkdirSync(dirname(join(fx.root, path)), { recursive: true }); writeFileSync(join(fx.root, path), text); } correctionCommit = pf94Commit(fx.root, "correction after the failing round"); }
  if (correction && diagnostic) {
    const specPath = `specs/${fx.featureId}/spec.md`, logPath = `specs/${fx.featureId}/evidence/targeted-correction.log`, diagnosticPath = `specs/${fx.featureId}/evidence/diagnostic-correction.json`, capturedPath = `evidence/${fx.featureId}-targeted-correction.log`;
    const produced = produceCriticDiagnostic({ root: fx.root, candidate: correctionCommit, specPath, guardrailPaths: pf94Guardrails, command: [process.execPath, "-e", "process.exit(0)"], logPath: capturedPath });
    writeFileSync(join(fx.root, logPath), readFileSync(join(fx.root, capturedPath)));
    produced.targeted.log.path = logPath;
    writeFileSync(join(fx.root, diagnosticPath), JSON.stringify(produced));
    const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
    for (const path of [logPath, diagnosticPath]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: hash(readFileSync(join(fx.root, path))), authority: false, mutability: "immutable", retention: "retain" });
    writeFileSync(join(fx.root, fx.manifestPath), JSON.stringify(manifest));
    evidenceRegistration = pf94CommitPaths(fx.root, [fx.manifestPath, logPath, diagnosticPath], "register the correction diagnostic");
  }
  return { ...fx, lineageAdded, correctionCommit, evidenceRegistration };
}
test("PF94 DELTA (a) after the lineage, the correction and its diagnostic, the verb registers the delta request and the course admission in mode delta ends in an admitted delta", () => {
  const fx = pf94DeltaFixture();
  pf94WriteInput(fx);
  const added = pf94Delta(fx);
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  assert.match(added.deltaRequestPath, new RegExp(`^specs/${fx.featureId}/evidence/critic-delta-request-[a-f0-9]{64}\\.json$`, "u"));
  assert.deepEqual(added.commitPaths, [fx.manifestPath, added.deltaRequestPath]);
  assert.equal(added.preflight.candidateCommit, fx.correctionCommit);
  assert.equal(added.preflight.baseCommit, fx.candidate);
  const registration = pf94CommitPaths(fx.root, added.commitPaths, "register the delta request");
  const after = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, registrationCommit: registration, requestedMode: "delta", deltaRequestPath: added.deltaRequestPath });
  console.log("PF94 DELTA (a) admission:", JSON.stringify(after.decision));
  assert.equal(after.decision.status, "admitted", JSON.stringify(after.decision));
  assert.equal(after.decision.mode, "delta");
  assert.equal(after.decision.code, "RE-DELTA-ADMITTED");
  assert.deepEqual(after.decision.affectedInvariantIds, ["inv-one"]);
});
// C31-M11 (L10a part 1; AC-112 is the closest accepted criterion): the registered pipeline evidence of a correction range (the lineage file, the manifest registration) needs no pathInvariantMap key.
// The registration verb is not part of this change, so the request is compiled and registered here with prepareRegisteredCriticDeltaRequest, the function the verb calls.
import * as m11Cca from "./critic-course-admission.mjs";
function m11RegisterDelta(fx, map) {
  const head = git(fx.root, ["rev-parse", "HEAD"]);
  const claims = [...new Set(Object.values(map).flat())].sort();
  const prepared = m11Cca.prepareRegisteredCriticDeltaRequest({ courseRequest: { repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, registrationCommit: head, requestedMode: "delta", acceptedReference: null, criterionLocator: null }, changedBehaviorClaims: claims, pathInvariantMap: map, coordinatorImpactConfirmed: true, impactAmbiguous: false, deterministicEvidencePaths: null });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const { descriptor, artifact } = prepared.value;
  writeFileSync(join(fx.root, artifact.path), artifact.bytes);
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  manifest.artifacts.push(artifact.registration);
  writeFileSync(join(fx.root, fx.manifestPath), JSON.stringify(manifest));
  const registration = pf94CommitPaths(fx.root, [fx.manifestPath, artifact.path], "register the delta request");
  const admission = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, registrationCommit: registration, requestedMode: "delta", deltaRequestPath: artifact.path });
  return { descriptor, deltaRequestPath: artifact.path, registration, admission };
}
const m11Changed = (fx) => git(fx.root, ["diff", "--name-only", fx.candidate, fx.correctionCommit, "--"]).split("\n").filter(Boolean).sort();
const m11Split = (fx) => m11Cca.splitCriticDeltaChangedPaths({ repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, changedPaths: m11Changed(fx) });
test("C31-M11-1: a delta over a range that also changes the lineage file and the manifest is admitted with a map that has no key for them; the Critic still sees them as changed paths", () => {
  const fx = pf94DeltaFixture();
  const changed = m11Changed(fx);
  const lineage = changed.filter((path) => path.startsWith(`specs/${fx.featureId}/evidence/critic-lineage-`));
  assert.equal(lineage.length, 1, changed.join(", "));
  assert.ok(changed.includes(fx.manifestPath) && changed.includes("src/fix.mjs"), changed.join(", "));
  // The registered diagnostic of the base round and its log are registered evidence as well: every changed path except the source file.
  assert.deepEqual(m11Split(fx), { behaviourPaths: ["src/fix.mjs"], evidencePaths: changed.filter((path) => path !== "src/fix.mjs") });
  assert.ok(m11Split(fx).evidencePaths.includes(fx.manifestPath) && m11Split(fx).evidencePaths.includes(lineage[0]));
  const done = m11RegisterDelta(fx, { "src/fix.mjs": ["inv-one"] });
  assert.deepEqual(Object.keys(done.descriptor.pathInvariantMap), ["src/fix.mjs"]);
  assert.deepEqual([...done.descriptor.changedPaths].sort(), changed);
  assert.equal(done.admission.decision.status, "admitted", JSON.stringify(done.admission.decision));
  assert.equal(done.admission.decision.mode, "delta");
  assert.equal(done.admission.decision.code, "RE-DELTA-ADMITTED");
  assert.deepEqual(done.admission.decision.affectedInvariantIds, ["inv-one"]);
});
test("C31-M11-2: a changed source path without an invariant is still refused CCA-DELTA-MAP, even when every evidence path is keyed", () => {
  const fx = pf94DeltaFixture();
  const done = m11RegisterDelta(fx, Object.fromEntries(m11Changed(fx).filter((path) => path !== "src/fix.mjs").map((path) => [path, ["inv-one"]])));
  assert.equal(done.admission.decision.status, "refused", JSON.stringify(done.admission.decision));
  assert.equal(done.admission.decision.code, "CCA-DELTA-MAP", JSON.stringify(done.admission.decision));
});
test("C31-M11-3: a path under an evidence-looking name that the classifier does not list is behaviour: it needs its key, with the same strict rule as before", () => {
  const lookalikes = { [`specs/held-feature/evidence/critic-lineage-forged.json`]: "{}\n", "backlog/evidence/forged-addendum-note.md": "an addendum-looking note nobody registered\n", [`specs/held-feature/evidence/targeted-notes.log`]: "note\n" };
  const fx = pf94DeltaFixture({ extraCorrectionFiles: lookalikes });
  const split = m11Split(fx);
  for (const path of Object.keys(lookalikes)) assert.ok(split.behaviourPaths.includes(path) && !split.evidencePaths.includes(path), `${path}: ${JSON.stringify(split)}`);
  assert.ok(split.evidencePaths.includes(fx.manifestPath), JSON.stringify(split));
  const missing = m11RegisterDelta(fx, { "src/fix.mjs": ["inv-one"] });
  assert.equal(missing.admission.decision.code, "CCA-DELTA-MAP", JSON.stringify(missing.admission.decision));
});
test("C31-M11-4: the same lookalike paths, keyed, are admitted (a key for a behaviour path is the whole requirement), and a full-key map (what the verb writes today) is still admitted with the same impact", () => {
  const lookalikes = { [`specs/held-feature/evidence/critic-lineage-forged.json`]: "{}\n" };
  const fx = pf94DeltaFixture({ extraCorrectionFiles: lookalikes });
  const keyed = m11RegisterDelta(fx, { "src/fix.mjs": ["inv-one"], [`specs/held-feature/evidence/critic-lineage-forged.json`]: ["inv-one"] });
  assert.equal(keyed.admission.decision.code, "RE-DELTA-ADMITTED", JSON.stringify(keyed.admission.decision));
  const fullFx = pf94DeltaFixture();
  const full = m11RegisterDelta(fullFx, Object.fromEntries(m11Changed(fullFx).map((path) => [path, ["inv-one"]])));
  assert.equal(full.admission.decision.code, "RE-DELTA-ADMITTED", JSON.stringify(full.admission.decision));
  assert.deepEqual(full.admission.decision.affectedInvariantIds, ["inv-one"]);
});
test("C31-M11-6: a source file registered in the manifest as candidate-evidence is still behaviour: only the manifest and the feature's own evidence directory are exempt", () => {
  const fx = pf94DeltaFixture();
  writeFileSync(join(fx.root, "src/hidden.mjs"), "export const hidden = 1;\n");
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  manifest.artifacts.push({ class: "candidate-evidence", path: "src/hidden.mjs", sha256: hash(readFileSync(join(fx.root, "src/hidden.mjs"))), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(fx.root, fx.manifestPath), JSON.stringify(manifest));
  const hidden = pf94CommitPaths(fx.root, [fx.manifestPath, "src/hidden.mjs"], "register a source file as evidence");
  const split = m11Cca.splitCriticDeltaChangedPaths({ repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.correctionCommit, candidateCommit: hidden, changedPaths: [fx.manifestPath, "src/hidden.mjs"].sort() });
  assert.deepEqual(split, { behaviourPaths: [fx.manifestPath, "src/hidden.mjs"].sort(), evidencePaths: [] });
});
test("C31-M11-5: the split exempts nothing when it cannot be derived (an unknown feature, an unreadable range)", () => {
  const fx = pf94DeltaFixture();
  const changedBefore = m11Changed(fx);
  assert.ok(changedBefore.includes(fx.manifestPath));
  const none = m11Cca.splitCriticDeltaChangedPaths({ repoRoot: fx.root, featureId: "no-such-feature", baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, changedPaths: changedBefore });
  assert.deepEqual(none, { behaviourPaths: changedBefore, evidencePaths: [] });
  const unreadable = m11Cca.splitCriticDeltaChangedPaths({ repoRoot: fx.root, featureId: fx.featureId, baseCommit: "0".repeat(40), candidateCommit: fx.correctionCommit, changedPaths: changedBefore });
  assert.deepEqual(unreadable, { behaviourPaths: changedBefore, evidencePaths: [] });
});
test("D199 CONTINUATION a real commit after a consumed PASS is admitted as a diff round on the passed record (Glossover CCA-PARENT)", () => {
  const fx = pf94DeltaFixture({ failing: false });
  assert.equal(fx.lineageAdded.status, "written", JSON.stringify(fx.lineageAdded));
  pf94WriteInput(fx);
  const added = pf94Delta(fx);
  assert.equal(added.status, "delta-request-added", `the delta request verb accepts a passed parent: ${JSON.stringify(added)}`);
  const registration = pf94CommitPaths(fx.root, added.commitPaths, "register the delta request");
  const after = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, registrationCommit: registration, requestedMode: "delta", deltaRequestPath: added.deltaRequestPath });
  assert.equal(after.decision.status, "admitted", JSON.stringify(after.decision));
  assert.equal(after.decision.mode, "delta");
  assert.equal(after.budgets.reviewRound, 2);
  // The unchanged cases stay pinned by "PF94 LINEAGE (a)" and the round 2 flow: no commit after the passed candidate ends the course (RE-CONSUMED-PACKAGE-PASS).
});
test("PF94 ROUND2 (a) the real route continues after the admitted delta: round 2 is preflighted, admitted on the course path, finalized and registered as lineage round 2", () => {
  const fx = pf94DeltaFixture();
  const round1Lineage = JSON.parse(readFileSync(join(fx.root, fx.lineageAdded.lineagePath), "utf8"));
  pf94WriteInput(fx);
  const delta = pf94Delta(fx);
  assert.equal(delta.status, "delta-request-added", `step delta request: ${JSON.stringify(delta)}`);
  const registration = pf94CommitPaths(fx.root, delta.commitPaths, "register the delta request");
  const specPath = `specs/${fx.featureId}/spec.md`, diagnosticPath = `specs/${fx.featureId}/evidence/diagnostic-correction.json`;
  const taskId = "feature-held-task-round2", packetId = "9b".repeat(16);
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [fx.correctionCommit], candidateCommit: fx.correctionCommit, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["src/fix.mjs"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  writeFileSync(join(fx.root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify(record));
  const preflightInput = { root: fx.root, base: fx.candidate, candidate: fx.correctionCommit, specPath, guardrailPaths: [], evidencePaths: [diagnosticPath], priorCriticEvidencePath: null, courseContext: { featureId: fx.featureId, registrationCommit: registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: delta.deltaRequestPath }, correctionInputBindings: pf94Bindings(fx.root, fx.candidate, fx.correctionCommit) };
  const preflight = preflightCriticDispatch(preflightInput);
  assert.equal(preflight.status, "packet-ready", `step round 2 preflight is ready: ${JSON.stringify(preflight)}`);
  // The preflight exposes no mode field: delta mode is selected by the registered delta request path (preflight derives requestedMode from it) and the course admission carries the round counter.
  assert.equal(preflightInput.courseContext.deltaRequestPath, delta.deltaRequestPath, "step round 2 preflight is called in delta mode with the registered delta request path");
  assert.equal(preflight.coordinatorOnly.courseAdmission.round, 2, `step round 2 preflight carries course round 2: ${JSON.stringify(preflight.coordinatorOnly.courseAdmission)}`);
  const request = { preflightInput, taskId, projectId: "pipeline", sessionId: "feature-held-review-2", packetId, route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" }, verdict: pf94Verdict };
  let admitted;
  assert.doesNotThrow(() => { admitted = admitSessionCriticReview(request, {}); }, "step round 2 course admit (writes the claim) does not refuse");
  let finalized;
  assert.doesNotThrow(() => { finalized = finalizeSessionCriticReview(request, { readOriginalSourceReturnFn: pf94Origin }); }, "step round 2 finalize does not refuse");
  assert.equal(finalized.status, "completed", `step round 2 finalize completes: ${JSON.stringify(finalized)}`);
  const lineageAdded = pf94WrittenOf(fx.root, packetId, finalized.lineage);
  assert.equal(lineageAdded.status, "written", `step finalizer lineage write of round 2: ${JSON.stringify(lineageAdded)}`);
  const lineage = JSON.parse(readFileSync(join(fx.root, lineageAdded.lineagePath), "utf8"));
  assert.equal(lineage.course.reviewRound, 2, "step lineage record is round 2");
  assert.equal(lineage.parentReviewId, round1Lineage.reviewId, "step lineage parent is the review id of round 1");
  assert.notEqual(lineage.correction, null, "step lineage correction block is non-null");
  assert.equal(lineage.candidate.commit, fx.correctionCommit, "step lineage candidate is the round 2 candidate");
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  assert.ok(manifest.artifacts.some((a) => a.path === lineageAdded.lineagePath), "step round 2 lineage file is in the manifest");
  const registration2 = pf94CommitPaths(fx.root, lineageAdded.commitPaths, "register the lineage of round 2");
  const next = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, registrationCommit: registration2, requestedMode: "delta", deltaRequestPath: delta.deltaRequestPath });
  assert.equal(next.decision.code, "RE-CONSUMED-PACKAGE-PASS", `step next admission decision: ${JSON.stringify(next.decision)}`);
});
test("PF94 ROUND2 (b) the lineage of round 2 without a registered delta request for its candidate is refused and registers nothing", () => {
  const fx = pf94DeltaFixture();
  pf94WriteInput(fx);
  const delta = pf94Delta(fx);
  assert.equal(delta.status, "delta-request-added", `step delta request: ${JSON.stringify(delta)}`);
  const registration = pf94CommitPaths(fx.root, delta.commitPaths, "register the delta request");
  const specPath = `specs/${fx.featureId}/spec.md`, diagnosticPath = `specs/${fx.featureId}/evidence/diagnostic-correction.json`;
  const taskId = "feature-held-task-round2b", packetId = "9c".repeat(16);
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [fx.correctionCommit], candidateCommit: fx.correctionCommit, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["src/fix.mjs"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  writeFileSync(join(fx.root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify(record));
  const preflightInput = { root: fx.root, base: fx.candidate, candidate: fx.correctionCommit, specPath, guardrailPaths: [], evidencePaths: [diagnosticPath], priorCriticEvidencePath: null, courseContext: { featureId: fx.featureId, registrationCommit: registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: delta.deltaRequestPath }, correctionInputBindings: pf94Bindings(fx.root, fx.candidate, fx.correctionCommit) };
  const request = { preflightInput, taskId, projectId: "pipeline", sessionId: "feature-held-review-2b", packetId, route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" }, verdict: pf94Verdict };
  admitSessionCriticReview(request, {});
  const finalized = finalizeSessionCriticReview(request, { readOriginalSourceReturnFn: pf94Origin });
  assert.equal(finalized.status, "completed", `step round 2 finalize completes: ${JSON.stringify(finalized)}`);
  // Pre-finalizer state (D223): the finalizer already wrote the lineage; undo that write to test the manual route's refusal.
  assert.equal(finalized.lineage.status, "written", JSON.stringify(finalized.lineage));
  pf94UnwrittenOf(fx.root, fx.manifestPath, finalized.lineage);
  // The delta request leaves the manifest (working tree only): the lineage must not guess one.
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  manifest.artifacts = manifest.artifacts.filter((a) => a.path !== delta.deltaRequestPath);
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(manifest, null, 2)}\n`);
  const before = readFileSync(join(fx.root, fx.manifestPath));
  const lineageFilesBefore = readdirSync(join(fx.root, "specs", fx.featureId, "evidence")).filter((n) => n.startsWith("critic-lineage-")).sort();
  const refused = addCriticReviewLineage({ root: fx.root, packetId });
  assert.equal(refused.status, "refused", JSON.stringify(refused));
  assert.equal(refused.code, "FPR-LINEAGE-COMPILE", JSON.stringify(refused));
  assert.equal(refused.compileCode, "CCA-DELTA-REQUIRED", JSON.stringify(refused));
  assert.ok(readFileSync(join(fx.root, fx.manifestPath)).equals(before), "step manifest is byte-identical");
  assert.deepEqual(readdirSync(join(fx.root, "specs", fx.featureId, "evidence")).filter((n) => n.startsWith("critic-lineage-")).sort(), lineageFilesBefore, "step no round 2 lineage file was written");
});
test("PF94 ROUND2 (c) two registered delta requests for one candidate: the lineage of round 2 compiles against the newest one (N44)", () => {
  const fx = pf94DeltaFixture();
  pf94WriteInput(fx);
  const delta = pf94Delta(fx);
  assert.equal(delta.status, "delta-request-added", `step delta request: ${JSON.stringify(delta)}`);
  const registration = pf94CommitPaths(fx.root, delta.commitPaths, "register the delta request");
  const specPath = `specs/${fx.featureId}/spec.md`, diagnosticPath = `specs/${fx.featureId}/evidence/diagnostic-correction.json`;
  const taskId = "feature-held-task-round2c", packetId = "9d".repeat(16);
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [fx.correctionCommit], candidateCommit: fx.correctionCommit, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["src/fix.mjs"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  writeFileSync(join(fx.root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify(record));
  const preflightInput = { root: fx.root, base: fx.candidate, candidate: fx.correctionCommit, specPath, guardrailPaths: [], evidencePaths: [diagnosticPath], priorCriticEvidencePath: null, courseContext: { featureId: fx.featureId, registrationCommit: registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: delta.deltaRequestPath }, correctionInputBindings: pf94Bindings(fx.root, fx.candidate, fx.correctionCommit) };
  const request = { preflightInput, taskId, projectId: "pipeline", sessionId: "feature-held-review-2c", packetId, route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" }, verdict: pf94Verdict };
  admitSessionCriticReview(request, {});
  const finalized = finalizeSessionCriticReview(request, { readOriginalSourceReturnFn: pf94Origin });
  assert.equal(finalized.status, "completed", `step round 2 finalize completes: ${JSON.stringify(finalized)}`);
  assert.equal(finalized.lineage.status, "written", JSON.stringify(finalized.lineage));
  pf94UnwrittenOf(fx.root, fx.manifestPath, finalized.lineage);
  // An OLDER request for the same candidate and base (built when fewer diagnostics existed) sits before the genuine one in the manifest and no longer binds the evidence set.
  const genuine = JSON.parse(readFileSync(join(fx.root, delta.deltaRequestPath), "utf8"));
  const stalePath = `specs/${fx.featureId}/evidence/critic-delta-request-${"d".repeat(64)}.json`;
  const staleBytes = Buffer.from(JSON.stringify({ ...genuine, deterministicEvidence: [] }));
  writeFileSync(join(fx.root, stalePath), staleBytes);
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  const at = manifest.artifacts.findIndex((entry) => entry.path === delta.deltaRequestPath);
  assert.ok(at >= 0, "the genuine request is in the manifest");
  manifest.artifacts.splice(at, 0, { class: "candidate-evidence", path: stalePath, sha256: hash(staleBytes), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(manifest, null, 2)}\n`);
  const added = addCriticReviewLineage({ root: fx.root, packetId });
  assert.equal(added.status, "lineage-added", JSON.stringify(added));
  assert.equal(added.reviewId, "review-2", "the lineage is the one of round 2");
});
// D204 anchor: a follow-up round whose registered delta request moves a trust boundary (or is impact-ambiguous) is an effective FULL
// round of the same course, end to end, from the consumer's state: TWO consumed registered rounds, then the fallback full round 3,
// then an ordinary diff round 4 whose corrections are counted from the previous candidate.
const d204Failing = (specPath) => ({ ...pf94Verdict, pass: false, findings: [{ gap: "behavior missing", risk: "consumer breaks", severity: "major", evidence: `${specPath}:1`, spec_ref: "AC-1" }] });
const d204Evidence = (fx, candidate, n) => {
  const specPath = `specs/${fx.featureId}/spec.md`, logPath = `specs/${fx.featureId}/evidence/targeted-d204-${n}.log`, diag = `specs/${fx.featureId}/evidence/diagnostic-d204-${n}.json`, captured = `evidence/${fx.featureId}-targeted-d204-${n}.log`;
  const produced = produceCriticDiagnostic({ root: fx.root, candidate, specPath, guardrailPaths: pf94Guardrails, command: [process.execPath, "-e", "process.exit(0)"], logPath: captured });
  writeFileSync(join(fx.root, logPath), readFileSync(join(fx.root, captured)));
  produced.targeted.log.path = logPath;
  writeFileSync(join(fx.root, diag), JSON.stringify(produced));
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  for (const path of [logPath, diag]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: hash(readFileSync(join(fx.root, path))), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(fx.root, fx.manifestPath), JSON.stringify(manifest));
  pf94CommitPaths(fx.root, [fx.manifestPath, logPath, diag], `register the diagnostic ${n} in one evidence commit`);
  return diag;
};
const d204Correction = (fx, n) => { writeFileSync(join(fx.root, `src/fix${n}.mjs`), `export const fixed${n} = ${n};\n`); return pf94Commit(fx.root, `correction ${n}`); };
const d204Delta = (fx, flag) => {
  pf94WriteInput(fx);
  if (flag) writeFileSync(join(fx.root, "delta-input.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(fx.root, "delta-input.json"), "utf8")), [flag]: true }));
  const delta = pf94Delta(fx);
  assert.equal(delta.status, "delta-request-added", JSON.stringify(delta));
  return { delta, registration: pf94CommitPaths(fx.root, delta.commitPaths, "register the delta request") };
};
// bindingsBase: the base of the correction-input bindings. It is the round's own base for an ordinary diff round, and the course
// genesis base for an effective full round (D204 + D218: that round reviews genesis base .. candidate, so its bindings must
// cover that range; the older case derived them over the correction range, which the Critic then rejected as covering 20 of 248 commits).
const d204Round = (fx, { n, base, candidate, diagnostic, delta, registration, bindingsBase = base }) => {
  const specPath = `specs/${fx.featureId}/spec.md`, taskId = `feature-held-task-d204-${n}`, packetId = (0xd0 + n).toString(16).repeat(16);
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [candidate], candidateCommit: candidate, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["src/fix.mjs"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  writeFileSync(join(fx.root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify(record));
  const preflightInput = { root: fx.root, base, candidate, specPath, guardrailPaths: [], evidencePaths: [diagnostic], priorCriticEvidencePath: null, courseContext: { featureId: fx.featureId, registrationCommit: registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: delta.deltaRequestPath }, correctionInputBindings: pf94Bindings(fx.root, bindingsBase, candidate) };
  const preflight = preflightCriticDispatch(preflightInput);
  assert.equal(preflight.status, "packet-ready", `round ${n} preflight: ${JSON.stringify(preflight)}`);
  assert.equal(preflight.coordinatorOnly.courseAdmission.round, n);
  const request = { preflightInput, taskId, projectId: "pipeline", sessionId: `feature-held-review-d204-${n}`, packetId, route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" }, verdict: d204Failing(specPath) };
  assert.doesNotThrow(() => admitSessionCriticReview(request, {}), `round ${n} admit`);
  let finalized;
  assert.doesNotThrow(() => { finalized = finalizeSessionCriticReview(request, { readOriginalSourceReturnFn: pf94Origin }); }, `round ${n} finalize`);
  assert.equal(finalized.status, "completed", JSON.stringify(finalized));
  const lineageAdded = pf94WrittenOf(fx.root, packetId, finalized.lineage);
  assert.equal(lineageAdded.status, "written", `round ${n} lineage: ${JSON.stringify(lineageAdded)}`);
  const lineage = JSON.parse(readFileSync(join(fx.root, lineageAdded.lineagePath), "utf8"));
  pf94CommitPaths(fx.root, lineageAdded.commitPaths, `register the lineage of round ${n}`);
  return { preflight, lineage };
};
// QG-04 restatement (PO decision 2026-11-17, AC-108): trustBoundaryChanged no longer turns a diff round into an effective full round, so this end-to-end anchor now runs for
// impactAmbiguous only; the trustBoundaryChanged behaviour is pinned by the AC-108 cases below.
for (const [flag, reason] of [["impactAmbiguous", "impact-ambiguous"]]) {
  test(`D204 ANCHOR ${flag}: two consumed rounds, then an effective full round 3 end to end, then an ordinary diff round 4`, () => {
    const fx = pf94DeltaFixture();
    const genesisBase = fx.courseRequest.baseCommit, c1 = fx.correctionCommit;
    const diag1 = `specs/${fx.featureId}/evidence/diagnostic-correction.json`;
    // Round 2: ordinary diff round (consumed, registered).
    const d2 = d204Delta(fx, null);
    assert.equal(d2.delta.nextRoundMode, "delta");
    const r2 = d204Round(fx, { n: 2, base: fx.candidate, candidate: c1, diagnostic: diag1, delta: d2.delta, registration: d2.registration });
    assert.equal(r2.lineage.request.admissionCode, "RE-DELTA-ADMITTED");
    // Correction 2 moves the trust boundary: round 3 is an effective full round.
    const c2 = d204Correction(fx, 2);
    const diag2 = d204Evidence(fx, c2, 2);
    const d3 = d204Delta(fx, flag);
    assert.equal(d3.delta.nextRoundMode, "full", "stage 3: the registration result says the next round is an effective full round");
    assert.equal(d3.delta.nextRoundReason, reason, "stage 3: ...and why");
    const admission3 = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: c1, candidateCommit: c2, registrationCommit: d3.registration, requestedMode: "delta", deltaRequestPath: d3.delta.deltaRequestPath });
    assert.deepEqual([admission3.decision.status, admission3.decision.mode, admission3.decision.code, admission3.decision.reason], ["admitted", "full", "RE-DELTA-FALLBACK-FULL", reason]);
    const r3 = d204Round(fx, { n: 3, base: c1, candidate: c2, diagnostic: diag2, delta: d3.delta, registration: d3.registration, bindingsBase: genesisBase });
    assert.equal(r3.preflight.base.commit, genesisBase, "stage b: the packet reviews the whole feature range from the course genesis base");
    assert.equal(r3.preflight.dispatch.reviewerInput.baseCommit, genesisBase);
    assert.equal(r3.lineage.course.reviewRound, 3);
    assert.equal(r3.lineage.diff.base, genesisBase, "stage c: the record covers the whole feature range");
    assert.deepEqual([r3.lineage.request.mode, r3.lineage.request.admissionCode], ["full", "RE-DELTA-FALLBACK-FULL"], "stage c: effective full, from a requested delta");
    assert.deepEqual([r3.lineage.invalidation.kind, r3.lineage.invalidation.reason], ["full-review-required", reason]);
    // The history validator admits the genesis base only for an effective full round, and only the genesis base for it.
    assert.equal(lineageTransitionCode(r2.lineage, r3.lineage), null, "the full round 3 follows round 2");
    assert.equal(lineageTransitionCode(r2.lineage, { ...r3.lineage, diff: { ...r3.lineage.diff, base: fx.candidate } }), "CRL-HISTORY-CORRECTION-BINDING", "a full round starting anywhere but the genesis base is refused");
    assert.equal(lineageTransitionCode(r2.lineage, { ...r3.lineage, request: { ...r3.lineage.request, admissionCode: "RE-DELTA-ADMITTED", mode: "delta" } }), "CRL-HISTORY-CORRECTION-BINDING", "a diff round may not start at the genesis base");
    // Stage d/e: the next correction is an ordinary diff round whose parent is the full round; corrections are counted from each previous candidate.
    const c3 = d204Correction(fx, 3);
    d204Evidence(fx, c3, 3);
    const d4 = d204Delta(fx, null);
    assert.equal(d4.delta.nextRoundMode, "delta");
    const next = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: c2, candidateCommit: c3, registrationCommit: d4.registration, requestedMode: "delta", deltaRequestPath: d4.delta.deltaRequestPath });
    assert.deepEqual([next.decision.status, next.decision.mode, next.decision.code], ["admitted", "delta", "RE-DELTA-ADMITTED"], JSON.stringify(next.decision));
    assert.equal(next.budgets.reviewRound, 4);
    assert.equal(next.budgets.correctionCommitCount, 3, "stage d: three corrections, none recounted from the genesis base of the full round");
  });
}
// AC-108 (PO decision 2026-11-17): trustBoundaryChanged leaves the diff rounds. Whatever an input or an old registered request carries in it, the round stays a delta round and needs no
// --confirm-full-round; a request without the key is complete; impactAmbiguous keeps the full round and its confirmation.
const ac108Round2 = (fx, mutate, { confirm = false } = {}) => {
  pf94WriteInput(fx);
  const path = join(fx.root, "delta-input.json"), input = mutate(JSON.parse(readFileSync(path, "utf8")));
  writeFileSync(path, JSON.stringify(input));
  const added = pf94Fpr.addCriticDeltaRequest({ root: fx.root, inputPath: "delta-input.json", confirmFullRound: confirm });
  if (added.status !== "delta-request-added") return { added };
  const registration = pf94CommitPaths(fx.root, added.commitPaths, "register the delta request");
  const admission = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, registrationCommit: registration, requestedMode: "delta", deltaRequestPath: added.deltaRequestPath });
  return { added, admission, descriptor: JSON.parse(readFileSync(join(fx.root, added.deltaRequestPath), "utf8")) };
};
test("AC-108 (1) a delta input with trustBoundaryChanged true is a delta round and registers without --confirm-full-round", () => {
  const fx = pf94DeltaFixture();
  const { added, admission, descriptor } = ac108Round2(fx, (input) => ({ ...input, trustBoundaryChanged: true }));
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  assert.deepEqual([added.nextRoundMode, added.nextRoundReason, added.nextRoundNote], ["delta", null, undefined]);
  assert.deepEqual([admission.decision.status, admission.decision.mode, admission.decision.code, admission.decision.reason], ["admitted", "delta", "RE-DELTA-ADMITTED", undefined], JSON.stringify(admission.decision));
  assert.equal(descriptor.trustBoundaryChanged, true, "a supplied value is carried in the immutable request, with no effect");
});
test("AC-108 (2) a delta input WITHOUT trustBoundaryChanged is complete, registers as a delta round, and the request holds no such key", () => {
  const fx = pf94DeltaFixture();
  const { added, admission, descriptor } = ac108Round2(fx, ({ trustBoundaryChanged: _dropped, ...input }) => input);
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  assert.equal(added.nextRoundMode, "delta");
  assert.deepEqual([admission.decision.status, admission.decision.mode, admission.decision.code], ["admitted", "delta", "RE-DELTA-ADMITTED"], JSON.stringify(admission.decision));
  assert.equal(Object.hasOwn(descriptor, "trustBoundaryChanged"), false);
});
test("AC-108 (3) an old registered request that carries trustBoundaryChanged false is still read as a delta round with its digest unchanged", () => {
  const fx = pf94DeltaFixture();
  const { added, admission, descriptor } = ac108Round2(fx, (input) => ({ ...input, trustBoundaryChanged: false }));
  assert.equal(descriptor.trustBoundaryChanged, false);
  assert.deepEqual([admission.decision.status, admission.decision.mode, admission.decision.code], ["admitted", "delta", "RE-DELTA-ADMITTED"], JSON.stringify(admission.decision));
  assert.equal(added.registered[0].sha256, hash(readFileSync(join(fx.root, added.deltaRequestPath))), "the registered digest is the digest of the bytes");
  assert.equal(added.deltaRequestPath, `specs/${fx.featureId}/evidence/critic-delta-request-${added.registered[0].sha256}.json`);
});
test("AC-108 (4) impactAmbiguous true still needs --confirm-full-round and still makes the next round an effective full round, whatever trustBoundaryChanged says", () => {
  const fx = pf94DeltaFixture();
  const refused = ac108Round2(fx, (input) => ({ ...input, impactAmbiguous: true, trustBoundaryChanged: false }));
  assert.equal(refused.added.code, "FPR-DELTA-FULL-ROUND-UNCONFIRMED", JSON.stringify(refused.added));
  assert.equal(refused.added.field, "impactAmbiguous");
  const fx2 = pf94DeltaFixture();
  const { added, admission } = ac108Round2(fx2, ({ trustBoundaryChanged: _dropped, ...input }) => ({ ...input, impactAmbiguous: true }), { confirm: true });
  assert.deepEqual([added.nextRoundMode, added.nextRoundReason], ["full", "impact-ambiguous"]);
  assert.deepEqual([admission.decision.mode, admission.decision.code, admission.decision.reason], ["full", "RE-DELTA-FALLBACK-FULL", "impact-ambiguous"], JSON.stringify(admission.decision));
});
test("D204 the CCA-REQUESTED-MODE text states the fallback and the help texts describe the one-commit evidence route", () => {
  const admissionSource = pf94Read("./critic-course-admission.mjs");
  assert.ok(/RE-DELTA-FALLBACK-FULL/u.test(admissionSource) || /effective full/u.test(admissionSource), "the requested-mode text names the fallback");
  for (const file of ["../scripts/register-feature-package.mjs", "../scripts/critic-diagnostic-evidence.mjs", "./critic-course-admission.mjs", "../skills/critic-review/SKILL.md"]) {
    const text = pf94Read(file);
    assert.ok(!/commit the (?:diagnostic )?artifact first/iu.test(text), `${file} must not describe the two-commit route`);
  }
  assert.ok(/one (?:evidence-only )?commit/iu.test(pf94Read("../scripts/register-feature-package.mjs")), "the register help describes the one-commit route");
  assert.ok(pf94Read("../skills/critic-review/SKILL.md").includes("RE-DELTA-FALLBACK-FULL"), "the skill names the fallback");
});
test("PF94 DELTA (b) replay is idempotent, before and after the operator commit", () => {
  const fx = pf94DeltaFixture();
  pf94WriteInput(fx);
  const first = pf94Delta(fx);
  assert.equal(first.status, "delta-request-added", JSON.stringify(first));
  const again = pf94Delta(fx);
  assert.equal(again.status, "already-registered", JSON.stringify(again));
  assert.equal(again.deltaRequestPath, first.deltaRequestPath);
  pf94CommitPaths(fx.root, first.commitPaths, "register the delta request");
  const third = pf94Delta(fx);
  assert.equal(third.status, "already-registered", JSON.stringify(third));
  assert.equal(third.deltaRequestPath, first.deltaRequestPath);
});
test("PF94 DELTA (c) a pathInvariantMap whose keys differ from the changed paths is refused, prints the derived changed paths and writes nothing", () => {
  const fx = pf94DeltaFixture();
  pf94WriteInput(fx, { ...pf94DeltaInput(), pathInvariantMap: { "other/file.mjs": ["inv-one"] } });
  const before = readFileSync(join(fx.root, fx.manifestPath));
  const actual = pf94Delta(fx);
  assert.equal(actual.code, "FPR-DELTA-MAP", JSON.stringify(actual));
  console.log("PF94 DELTA (c) refusal:", JSON.stringify(actual));
  const courseChanged = git(fx.root, ["diff", "--name-only", fx.candidate, fx.correctionCommit]).split("\n").filter(Boolean).sort();
  assert.ok(courseChanged.length > 1 && courseChanged.includes("src/fix.mjs"), JSON.stringify(courseChanged));
  assert.deepEqual([...actual.changedPaths].sort(), courseChanged);
  for (const path of courseChanged) assert.ok(actual.reason.includes(path), actual.reason);
  assert.deepEqual(readFileSync(join(fx.root, fx.manifestPath)), before);
});
test("PF94 DELTA (d) a missing, an extra and a mistyped input key are refused FPR-DELTA-INPUT-SHAPE with the expected shape", () => {
  const fx = pf94DeltaFixture();
  const { impactAmbiguous: _omitted, ...missing } = pf94DeltaInput();
  for (const value of [missing, { ...pf94DeltaInput(), surprise: 1 }, { ...pf94DeltaInput(), trustBoundaryChanged: "no" }, "not json"]) {
    pf94WriteInput(fx, value);
    const actual = pf94Delta(fx);
    assert.equal(actual.code, "FPR-DELTA-INPUT-SHAPE", JSON.stringify(actual));
    assert.ok(actual.reason.includes("pathInvariantMap") && actual.reason.includes("changedBehaviorClaims"), actual.reason);
  }
  const absent = pf94Delta(fx, "no-such-input.json");
  assert.equal(absent.code, "FPR-DELTA-INPUT-PATH", JSON.stringify(absent));
});
test("PF94 DELTA (e) no registered lineage yet is refused and names the lineage verb", () => {
  const fx = pf94DeltaFixture({ lineage: false });
  pf94WriteInput(fx, pf94DeltaInput());
  const actual = pf94Delta(fx);
  assert.equal(actual.code, "FPR-DELTA-NO-LINEAGE", JSON.stringify(actual));
  assert.ok(actual.reason.includes("--add-review-lineage"), actual.reason);
});
test("PF94 DELTA (f) no correction commit since the last round is refused", () => {
  const fx = pf94DeltaFixture({ correction: false });
  pf94WriteInput(fx, pf94DeltaInput());
  const actual = pf94Delta(fx);
  assert.equal(actual.code, "FPR-DELTA-NO-CORRECTION", JSON.stringify(actual));
});
test("PF94 DELTA (g) no registered diagnostic evidence for the candidate is refused and names the produce and register commands", () => {
  const fx = pf94DeltaFixture({ diagnostic: false });
  pf94WriteInput(fx, pf94DeltaInput());
  const before = readFileSync(join(fx.root, fx.manifestPath));
  const actual = pf94Delta(fx);
  assert.equal(actual.code, "FPR-DELTA-NO-DIAGNOSTIC", JSON.stringify(actual));
  for (const word of ["critic-diagnostic-evidence", "--add-diagnostic-evidence"]) assert.ok(actual.reason.includes(word), actual.reason);
  assert.deepEqual(readFileSync(join(fx.root, fx.manifestPath)), before);
});
test("PF94 DELTA (h) the CLI accepts exactly the delta shape", () => {
  const lines = [];
  for (const argv of [["--root", "/nonexistent-root", "--add-delta-request"], ["--root", "/nonexistent-root", "--add-delta-request", "--force"], ["--root", "/nonexistent-root", "--add-delta-request", "a.json", "b.json"], ["--root", "/nonexistent-root", "--add-delta-request", ""]]) {
    assert.equal(runRegisterFeaturePackage(argv, (text) => lines.push(text)), 2, argv.join(" "));
  }
  for (const line of lines) assert.equal(JSON.parse(line).code, "FPR-ARGS", line);
  // The exact shape passes the argument check: with a real root and no authority State it reaches the State check instead.
  const bare = mkdtempSync(join(tmpdir(), "pf94-delta-cli-")), seen = [];
  assert.equal(runRegisterFeaturePackage(["--root", bare, "--add-delta-request", "delta-input.json"], (text) => seen.push(text)), 2);
  assert.equal(JSON.parse(seen[0]).code, "FPR-NO-APPROVED-PLAN", seen[0]);
});
// PF-94 operator documentation pins (text only; each pin reads the text an operator sees).
const pf94Read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");
test("PF94 DOCS (a) the register-feature-package help lists every flag, the delta request route and the late lineage block", () => {
  const lines = [];
  assert.equal(runRegisterFeaturePackage(["--help"], (text) => lines.push(text)), 0);
  const help = lines.join("");
  const usage = help.split("\n")[0];
  for (const flag of ["--add-review-unit", "--add-diagnostic-evidence <path>", "--add-review-lineage --packet <packetId>", "--add-delta-request <input.json>"]) assert.ok(usage.includes(flag), `usage line names ${flag}`);
  assert.ok(help.includes("Critic delta request route (PF-94)"));
  for (const key of ["changedBehaviorClaims", "pathInvariantMap", "coordinatorImpactConfirmed", "trustBoundaryChanged", "impactAmbiguous"]) assert.ok(help.includes(key), `help names input key ${key}`);
  // QG-04 restatement (C31-M11): the map is no longer "exactly the changed paths" as an input rule (C31-M2 made it optional and derived; C31-M11 exempts registered pipeline evidence). The intent, a map key that is no changed path is refused with the changed paths printed, stays pinned in the help's own words.
  assert.ok(help.includes("A key of pathInvariantMap that is not a changed path is refused (FPR-DELTA-MAP) with the changed paths printed."));
  assert.ok(help.includes("--add-delta-request <input.json>") && help.includes("critic-dispatch-preflight"));
  assert.ok(help.includes("Late lineage") && help.includes("CCA-TRANSPORT-SOURCE-DRIFT"));
  assert.ok(help.includes("inspect-course-takeover") && help.includes("supersede-course-takeover"));
});
test("PF94 DOCS (b) the lineage refusals name the late-lineage repair and keep their old text", () => {
  const source = pf94Read("./feature-package-registration.mjs");
  const sentence = "if correction commits already follow this round the lineage cannot be registered any more; retire the unregistered round with session-critic-finalizer inspect-course-takeover then supersede-course-takeover (it retires only the rounds above the registered lineage) and rerun that round as a delta from the last registered round";
  assert.equal(source.split(sentence).length - 1, 2, "both FPR-LINEAGE-TRANSPORT/COMPILE reason texts carry the sentence");
  assert.ok(source.includes("so the lineage of round N must be registered BEFORE the next correction commit"));
  assert.ok(source.includes("the lineage of round N must be registered before the next correction commit"));
});
test("PF94 DOCS (c) SCF-TAKEOVER-REQUEST names the expected request shape and the finalizer help lists the takeover verbs", () => {
  const source = ["../scripts/session-critic-finalizer.mjs", "../scripts/session-critic-finalizer-cli-support.mjs"].map(pf94Read).join("\n");
  assert.ok(source.includes("expected request"), "repair text names the expected request");
  assert.ok(source.includes("regular .json file"), "repair text names the file requirement");
  const help = execFileSync(process.execPath, [new URL("../scripts/session-critic-finalizer.mjs", import.meta.url).pathname, "--help"], { encoding: "utf8" });
  assert.ok(help.includes("inspect-course-takeover --root <repository-root> --request"));
  assert.ok(help.includes("supersede-course-takeover --root <repository-root> --request"));
});
// Candidate 17 (Toolbox): the identity refusal of the takeover verbs named no cause after the feature was closed.
test("17 SCF-TAKEOVER-IDENTITY names the reader's code, the two situations and the way out", async () => {
  const { takeoverIdentityDetail } = await import("../scripts/session-critic-finalizer.mjs");
  const text = takeoverIdentityDetail("modell-update-okt26", "CCA-TRANSPORT-SOURCE-DRIFT");
  assert.ok(text.includes("modell-update-okt26") && text.includes("CCA-TRANSPORT-SOURCE-DRIFT"), "feature and reader code");
  assert.match(text, /content commits follow the last registered round/u);
  assert.match(text, /feature is closed/u);
  assert.match(text, /new feature of rigor 1/u);
  assert.match(takeoverIdentityDetail("f", undefined), /\(no code\)/u, "an absent code is said, not hidden");
  assert.ok(["../scripts/session-critic-finalizer.mjs", "../scripts/session-critic-finalizer-cli-support.mjs"].map(pf94Read).join("\n").includes('fail("SCF-TAKEOVER-IDENTITY", takeoverIdentityDetail(featureId, resolved.code))'), "the refusal passes the reader's code");
});
test("PF94 DOCS (d) the Critic skill documents continuing a course and the continuation reference points to it", () => {
  const skill = pf94Read("../skills/critic-review/SKILL.md");
  const heading = "## Continuing a Critic course after the first round (PF-94)";
  const start = skill.indexOf(heading);
  assert.ok(start >= 0, "section heading");
  const rest = skill.slice(start + heading.length);
  const next = rest.search(/\n## /u);
  const section = heading + (next < 0 ? rest : rest.slice(0, next));
  assert.ok(section.split("\n").length <= 46, "section stays within 45 lines plus heading");
  for (const needle of ["inspect-course-takeover", "supersede-course-takeover", "--add-review-lineage --packet", "--add-diagnostic-evidence", "--add-delta-request", "CGB-CONFLICT", "CGB-TAKEOVER-COURSE", "CGB-TAKEOVER-HISTORY", "CGB-TAKEOVER-OPEN", "FPR-LINEAGE-TRANSPORT", "CCA-TRANSPORT-SOURCE-DRIFT", "CCA-DELTA-REQUIRED", "CCA-REQUESTED-MODE"]) assert.ok(section.includes(needle), `skill section names ${needle}`);
  const cont = pf94Read("../skills/pipeline-start/references/implementation-continuation.md");
  assert.ok(cont.includes("Continuing a Critic course after the first round (PF-94)"));
});
// Consumer finding 2026-10-30 (N23 and the full-round path cap), through the real registration route of a consumed round.
function exportConsumedRound(fx) {
  writeFileSync(join(fx.root, "evidence", "critic-notes.md"), "# Critic notes\n\nNo findings.\n");
  const exported = exportSessionCriticEvidence({ root: fx.root, packetId: fx.packetId, reportPath: "evidence/critic-notes.md",
    outDir: `specs/${fx.featureId}/evidence/critic/${fx.packetId}` });
  assert.equal(exported.status, "exported", JSON.stringify(exported));
  return pf94CommitPaths(fx.root, exported.paths, "export the consumed review");
}
test("N23 the lineage of a consumed round registers after its own export commit; a commit beside the export still drifts", () => {
  const fx = consumedCourseRoundFixture();
  exportConsumedRound(fx);
  const added = pf94Written(fx);
  assert.equal(added.status, "written", JSON.stringify(added));
  const mixed = consumedCourseRoundFixture();
  exportConsumedRound(mixed);
  writeFileSync(join(mixed.root, "notes.txt"), "not evidence\n");
  pf94CommitPaths(mixed.root, ["notes.txt"], "a commit that is not evidence");
  pf94Unwritten(mixed); // pre-finalizer state (D223): nothing registered when the non-evidence commit followed the round
  const drifted = pf94Lineage(mixed);
  assert.equal(drifted.code, "FPR-LINEAGE-TRANSPORT", JSON.stringify(drifted));
});
test("full round over 300 changed paths: the real route admits, finalizes and registers its lineage (consumer 357 paths)", () => {
  const extra = Array.from({ length: 300 }, (_, index) => `src/many/file-${String(index).padStart(3, "0")}.mjs`);
  const fx = consumedCourseRoundFixture({ extraCandidateFiles: extra });
  const added = pf94Written(fx);
  assert.equal(added.status, "written", JSON.stringify(added));
  const lineage = JSON.parse(readFileSync(join(fx.root, added.lineagePath), "utf8"));
  assert.ok(lineage.diff.changedPaths.length > 300, String(lineage.diff.changedPaths.length));
});
// D207 (consumer finding 2026-10-30): a PASS with minor findings never registered (CRL-NO-FINDINGS); its lineage status
// now follows the findings, and the registered record reads back in the next course admission.
test("D207 a PASS with a minor finding registers its lineage as findings and the next admission reads it back", () => {
  const minor = { ...pf94Verdict, pass: true, findings: [{ gap: "wording drift", risk: "reader confusion", severity: "minor", evidence: "specs/held-feature/spec.md:1", spec_ref: "AC-1" }] };
  const fx = pf94DeltaFixture({ failing: false, verdict: minor });
  assert.equal(fx.lineageAdded.status, "written", JSON.stringify(fx.lineageAdded));
  const lineage = JSON.parse(readFileSync(join(fx.root, fx.lineageAdded.lineagePath), "utf8"));
  assert.equal(lineage.verdict.status, "findings");
  assert.ok(lineage.findings.some((f) => f.status === "open"), JSON.stringify(lineage.findings));
  pf94WriteInput(fx);
  const added = pf94Delta(fx);
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  const registration = pf94CommitPaths(fx.root, added.commitPaths, "register the delta request");
  const after = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, registrationCommit: registration, requestedMode: "delta", deltaRequestPath: added.deltaRequestPath });
  assert.equal(after.decision.status, "admitted", JSON.stringify(after.decision));
  assert.equal(after.budgets.reviewRound, 2);
});
// N20 (consumer finding 2026-10-30, decision D206): every round of a session-mode course runs in the SAME hosting session. The lane
// of a round used to be that session (id and digest), so round 2 equalled round 1 and its lineage was refused CRL-HISTORY-CHAIN.
// Genuine consumed rounds below: round 1 and round 2 use the same sessionId on purpose.
function n20SecondRoundInSameSession(fx, { sessionId = "feature-held-review" } = {}) {
  pf94WriteInput(fx);
  const delta = pf94Delta(fx);
  assert.equal(delta.status, "delta-request-added", `step delta request: ${JSON.stringify(delta)}`);
  const registration = pf94CommitPaths(fx.root, delta.commitPaths, "register the delta request");
  const specPath = `specs/${fx.featureId}/spec.md`, diagnosticPath = `specs/${fx.featureId}/evidence/diagnostic-correction.json`;
  const taskId = "feature-held-task-round2", packetId = "9b".repeat(16);
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [fx.correctionCommit], candidateCommit: fx.correctionCommit, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["src/fix.mjs"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  writeFileSync(join(fx.root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify(record));
  const preflightInput = { root: fx.root, base: fx.candidate, candidate: fx.correctionCommit, specPath, guardrailPaths: [], evidencePaths: [diagnosticPath], priorCriticEvidencePath: null, courseContext: { featureId: fx.featureId, registrationCommit: registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: delta.deltaRequestPath }, correctionInputBindings: pf94Bindings(fx.root, fx.candidate, fx.correctionCommit) };
  const request = { preflightInput, taskId, projectId: "pipeline", sessionId, packetId, route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" }, verdict: pf94Verdict };
  admitSessionCriticReview(request, {});
  const finalized = finalizeSessionCriticReview(request, { readOriginalSourceReturnFn: pf94Origin });
  assert.equal(finalized.status, "completed", JSON.stringify(finalized));
  return { delta, registration, packetId, lineage: finalized.lineage };
}
test("N20 (a) two session-mode rounds in the same hosting session: the lineage of round 2 registers, has its own lane, and the next admission reads both rounds back", () => {
  const fx = pf94DeltaFixture();
  const round1 = JSON.parse(readFileSync(join(fx.root, fx.lineageAdded.lineagePath), "utf8"));
  const second = n20SecondRoundInSameSession(fx);
  const added = pf94WrittenOf(fx.root, second.packetId, second.lineage);
  assert.equal(added.status, "written", `the lineage of a follow-up round of the same session registers: ${JSON.stringify(added)}`);
  const round2 = JSON.parse(readFileSync(join(fx.root, added.lineagePath), "utf8"));
  assert.equal(round2.parentReviewId, round1.reviewId);
  assert.notEqual(round2.lane.laneId, round1.lane.laneId, "each round's lane identifies its own Critic run");
  assert.notEqual(round2.lane.contextSha256, round1.lane.contextSha256);
  assert.equal(round2.lane.freshFromReviewId, round1.reviewId);
  const registration2 = pf94CommitPaths(fx.root, added.commitPaths, "register the lineage of round 2");
  const next = readCriticCourseAdmission({ ...fx.courseRequest, baseCommit: fx.candidate, candidateCommit: fx.correctionCommit, registrationCommit: registration2, requestedMode: "delta", deltaRequestPath: second.delta.deltaRequestPath });
  assert.equal(next.decision.code, "RE-CONSUMED-PACKAGE-PASS", `the retained rounds re-read against their consumed results: ${JSON.stringify(next.decision)}`);
});
test("N20 (b) a registered round 1 with the legacy lane (hosting session id and digest of the session) stays valid for the next round", () => {
  const fx = consumedCourseRoundFixture({ failing: true });
  const added = pf94Written(fx);
  assert.equal(added.status, "written", JSON.stringify(added));
  const record = JSON.parse(readFileSync(join(fx.root, added.lineagePath), "utf8"));
  const session = { id: "feature-held-review", freshContext: true, historyInherited: false, mayDelegate: false };
  record.lane.laneId = session.id; record.lane.contextSha256 = sha256Canonical(session);
  const { recordSha256: _drop, ...core } = record;
  record.recordSha256 = sha256Canonical(core);
  const legacyPath = `specs/${fx.featureId}/evidence/critic-lineage-${record.recordSha256}.json`;
  const bytes = Buffer.from(JSON.stringify(record));
  rmSync(join(fx.root, added.lineagePath));
  writeFileSync(join(fx.root, legacyPath), bytes);
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  const entry = manifest.artifacts.find((artifact) => artifact.path === added.lineagePath);
  assert.ok(entry, "the lineage artifact is in the manifest");
  entry.path = legacyPath; entry.sha256 = hash(bytes);
  writeFileSync(join(fx.root, fx.manifestPath), JSON.stringify(manifest));
  const registration = pf94CommitPaths(fx.root, [fx.manifestPath, legacyPath], "register a lineage with the legacy lane");
  const after = readCriticCourseAdmission({ ...fx.courseRequest, registrationCommit: registration, requestedMode: "delta" });
  assert.notEqual(after.decision.code, "CVL-COURSE-RECORD", JSON.stringify(after.decision));
  // No correction commit follows the round, so the history is read back and the delta request is judged against the parent (CCA-PARENT); the
  // lane mirror did not refuse the retained legacy lane.
  assert.equal(after.decision.code, "CCA-PARENT", `the legacy round is read back like before: ${JSON.stringify(after.decision)}`);
});
test("N20 (c) a registered round whose lane is neither the legacy lane nor the lane derived from its own consumed result is refused", () => {
  const fx = consumedCourseRoundFixture({ failing: true });
  const added = pf94Lineage(fx);
  const record = JSON.parse(readFileSync(join(fx.root, added.lineagePath), "utf8"));
  record.lane.laneId = "forged-lane-of-another-run"; record.lane.contextSha256 = H("e");
  const { recordSha256: _drop, ...core } = record;
  record.recordSha256 = sha256Canonical(core);
  const forgedPath = `specs/${fx.featureId}/evidence/critic-lineage-${record.recordSha256}.json`;
  const bytes = Buffer.from(JSON.stringify(record));
  rmSync(join(fx.root, added.lineagePath));
  writeFileSync(join(fx.root, forgedPath), bytes);
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  const entry = manifest.artifacts.find((artifact) => artifact.path === added.lineagePath);
  entry.path = forgedPath; entry.sha256 = hash(bytes);
  writeFileSync(join(fx.root, fx.manifestPath), JSON.stringify(manifest));
  const registration = pf94CommitPaths(fx.root, [fx.manifestPath, forgedPath], "register a lineage with a forged lane");
  const after = readCriticCourseAdmission({ ...fx.courseRequest, registrationCommit: registration, requestedMode: "delta" });
  assert.equal(after.decision.code, "CVL-COURSE-RECORD", `a forged lane must not read back as a genuine round: ${JSON.stringify(after.decision)}`);
});
// Appended after the numbered cases on purpose: the completion registry numbers unnumbered cases by position, so a mid-file insert would renumber the rest.
test("N38 (PO decision 2026-11-01) a manifest-only commit that changes the manifest core, like a feature-package-reconcile commit, is taken as the candidate of the delta verb instead of being skipped as evidence-only", () => {
  const fx = pf94DeltaFixture();
  pf94WriteInput(fx);
  // Before the decision this commit counted as evidence-only for the candidate choice (it changes only the manifest), the candidate stayed the correction commit, and the transport
  // check then refused FPR-DELTA-TRANSPORT because the commit changes the manifest CORE (here feature.rigor).
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  manifest.feature.rigor = manifest.feature.rigor === 1 ? 2 : 1;
  writeFileSync(join(fx.root, fx.manifestPath), JSON.stringify(manifest));
  const reconcile = pf94CommitPaths(fx.root, [fx.manifestPath], "reconcile the manifest core");
  const actual = pf94Delta(fx);
  assert.equal(actual.code, "FPR-DELTA-NO-DIAGNOSTIC", JSON.stringify(actual));
  assert.ok(actual.reason.includes(reconcile), `the reconcile commit is the chosen candidate and the refusal names it: ${actual.reason}`);
  assert.ok(!actual.reason.includes(fx.correctionCommit), actual.reason);
});
// C30F-G4B (Codex greenfield 2026-11-16): no writer sets `supersedes`, so the relation of an already registered successor is supplied as an explicit, validated input
// `successorOf` (the predecessor feature id). It only names the predecessor: everything C30F-G4 checks still applies. Neutral ids only.
const successorOfIdentity = (fx, extra = {}, base = fx.pre) => resolveRegisteredCriticCourseIdentity({repoRoot: fx.root, featureId: fx.featureId, baseCommit: base, candidateCommit: fx.candidate, registrationCommit: fx.candidate, acceptedReference: null, ...extra});
test("C30F-G4B (a) a registered successor whose manifest holds supersedes:null is admitted over the inherited range when the operator names the discarded predecessor", () => {
  const fx = unitFixture({late: true}); recordDiscarded(fx);
  assert.equal(readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre})).decision.code, "CCA-MANIFEST-READ", "without the input the refusal stands");
  const actual = readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre, successorOf: PREDECESSOR}));
  assert.equal(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
  const identity = successorOfIdentity(fx, {successorOf: PREDECESSOR});
  assert.equal(identity.ok, true, JSON.stringify(identity));
  const course = identity.value.courseIdentity, introduced = hash(`${git(fx.root, ["show", `${fx.base}:${fx.manifestPath}`])}\n`);
  assert.deepEqual(course.successor, {predecessorFeatureId: PREDECESSOR, introducingCommit: fx.base});
  assert.equal(course.genesisCandidate.base, fx.pre);
  assert.equal(course.originalManifestSha256, introduced);
  assert.equal(course.courseKey, sha256Canonical({repositoryFingerprint: course.repositoryFingerprint, originalFeatureId: fx.featureId, manifestPath: fx.manifestPath, originalManifestSha256: introduced, genesisCandidate: course.genesisCandidate, successor: course.successor}));
  // The manifest relation and the input name the same predecessor: admitted exactly the same.
  const both = unitFixture({late: true, supersedes: PREDECESSOR}); recordDiscarded(both);
  assert.equal(readCriticCourseAdmission(unitRequest(both, {baseCommit: both.pre, successorOf: PREDECESSOR})).decision.code, "CCA-DETERMINISTIC-UNAVAILABLE");
});
test("C30F-G4B (b) no input and no manifest relation keeps CCA-MANIFEST-READ, and a base that holds the manifest never takes the route", () => {
  const fx = unitFixture({late: true}); recordDiscarded(fx);
  assert.equal(successorOfIdentity(fx).code, "CCA-MANIFEST-READ");
  const later = successorOfIdentity(fx, {successorOf: PREDECESSOR}, fx.code);
  assert.equal(later.ok, true, JSON.stringify(later));
  assert.equal(later.value.courseIdentity.successor, undefined, "the input never widens an ordinary course");
});
test("C30F-G4B (c) an input that names a feature the State does not record as discarded, or is no feature id, is refused with a typed reason", () => {
  for (const state of [null, ["feature-other"]]) {
    const fx = unitFixture({late: true}); if (state) recordDiscarded(fx, state);
    const actual = readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre, successorOf: PREDECESSOR}));
    assert.equal(actual.decision.status, "refused", JSON.stringify(actual.decision));
    assert.equal(actual.decision.code, "CCA-SUCCESSOR-OF", JSON.stringify(actual.decision));
    const repair = criticCourseRepair("CCA-SUCCESSOR-OF");
    assert.equal(typeof repair, "string");
    assert.match(repair, /discard-feature/u);
    assert.match(repair, /--successor-of/u);
  }
  const fx = unitFixture({late: true}); recordDiscarded(fx);
  for (const bad of ["Not A Feature", "", 7, null]) assert.equal(readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre, successorOf: bad})).decision.code, "CCA-RUNTIME-SHAPE", String(bad));
});
test("C30F-G4B (d) an input that disagrees with the supersedes of the manifest is refused, never silently preferred", () => {
  const fx = unitFixture({late: true, supersedes: PREDECESSOR}); recordDiscarded(fx, [PREDECESSOR, "feature-b"]);
  const actual = readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre, successorOf: "feature-b"}));
  assert.equal(actual.decision.code, "CCA-SUCCESSOR-OF", JSON.stringify(actual.decision));
  assert.equal(successorOfIdentity(fx, {successorOf: "feature-b"}).code, "CCA-SUCCESSOR-OF");
  assert.equal(successorOfIdentity(fx, {successorOf: PREDECESSOR}).ok, true);
});
// C31-L20: the sealed predecessor of a consumed first round is derived, never supplied. Without a consumed packet that seals it (an unsealed value), for an ordinary course (the base holds
// the manifest) and for a malformed request the derivation answers null, and the identity of a flag-less request keeps refusing exactly as before. The consumed-packet cases run through the
// real finalizer in register-feature-package-readback.test.mjs (C31-L20-1 .. 5).
test("C31-L20 (admission) deriveSealedSuccessorOf answers null without a sealed consumed packet, for an ordinary course and for a malformed request, and changes no flag-less resolution", () => {
  const fx = unitFixture({late: true}); recordDiscarded(fx);
  const request = {repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.pre, candidateCommit: fx.candidate, registrationCommit: fx.candidate, packetId: "a".repeat(32)};
  assert.equal(deriveSealedSuccessorOf(request), null, "no consumed packet seals a predecessor: a State record alone is never enough");
  assert.equal(deriveSealedSuccessorOf({...request, baseCommit: fx.code}), null, "a base that holds the manifest is an ordinary course");
  for (const bad of [{packetId: "not-a-packet"}, {packetId: undefined}, {featureId: "Not A Feature"}, {candidateCommit: "xyz"}, {repoRoot: join(fx.root, "missing")}]) assert.equal(deriveSealedSuccessorOf({...request, ...bad}), null, JSON.stringify(Object.keys(bad)));
  assert.equal(successorOfIdentity(fx).code, "CCA-MANIFEST-READ", "the flag-less resolution is unchanged");
});
function retainSuccessorRound1(fx, course) {
  const template = consumedCourseRoundFixture();
  const record = JSON.parse(readFileSync(join(template.root, template.finalizedLineage.lineagePath), "utf8"));
  record.candidate = {commit: fx.candidate, tree: git(fx.root, ["rev-parse", `${fx.candidate}^{tree}`])};
  record.diff.base = fx.pre;
  record.courseBinding = {...record.courseBinding, courseKey: course.courseKey, originalFeatureId: fx.featureId, originalManifestSha256: course.originalManifestSha256, genesisCandidate: course.genesisCandidate};
  record.request.compiledSha256 = sha256Canonical(compiledRequest(record));
  record.recordSha256 = sha256Canonical(recordCore(record));
  assert.equal(validateCriticReviewLineage(record).ok, true);
  const evidencePath = `specs/${fx.featureId}/evidence/critic-review-lineage-1.json`, bytes = `${JSON.stringify(record)}\n`;
  mkdirSync(join(fx.root, `specs/${fx.featureId}/evidence`), {recursive: true});
  writeFileSync(join(fx.root, evidencePath), bytes);
  const manifest = JSON.parse(readFileSync(join(fx.root, fx.manifestPath), "utf8"));
  manifest.artifacts.push({class: "candidate-evidence", path: evidencePath, sha256: hash(bytes), authority: false, mutability: "immutable", retention: "retain"});
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(manifest)}\n`);
  return fx.commit("register the lineage of round 1");
}
test("C30F-G4B (e) a later round WITHOUT the input recovers the predecessor from the retained course key; no or a wrong candidate is CCA-GENESIS-BINDING", () => {
  const fx = unitFixture({late: true}); recordDiscarded(fx);
  const round1 = successorOfIdentity(fx, {successorOf: PREDECESSOR});
  assert.equal(round1.ok, true, JSON.stringify(round1));
  const course = round1.value.courseIdentity, registration = retainSuccessorRound1(fx, course);
  const later = (extra = {}) => resolveRegisteredCriticCourseIdentity({repoRoot: fx.root, featureId: fx.featureId, baseCommit: fx.candidate, candidateCommit: fx.candidate, registrationCommit: registration, acceptedReference: null, ...extra});
  const again = later();
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.value.courseIdentity.courseKey, course.courseKey, "the same course, not a second one");
  assert.deepEqual(again.value.courseIdentity.successor, {predecessorFeatureId: PREDECESSOR, introducingCommit: fx.base});
  assert.equal(later({successorOf: PREDECESSOR}).value.courseIdentity.courseKey, course.courseKey, "the input of round 1 repeated later changes nothing");
  recordDiscarded(fx, [PREDECESSOR, "feature-b", "feature-c"]);
  assert.equal(later().value.courseIdentity.courseKey, course.courseKey, "exactly one recorded candidate reproduces the retained key");
  assert.equal(later({successorOf: "feature-b"}).code, "CCA-GENESIS-BINDING", "a different predecessor named later fails the existing binding");
  recordDiscarded(fx, ["feature-b", "feature-c"]);
  assert.equal(later().code, "CCA-GENESIS-BINDING", "no recorded candidate reproduces the retained key");
  rmSync(join(fx.root, ".claude"), {recursive: true, force: true});
  assert.equal(later().code, "CCA-GENESIS-BINDING", "no State at all");
});
// C30I-S3 (queue C30-12; AC-108 is the closest accepted criterion): `register-feature-package.mjs --supersedes <id>` writes the relation at creation, so round 1 of the
// successor of a DISCARDED feature needs no `--successor-of`. The successor is registered through the REAL registration function (a stub envelope reader with the real
// reader's contract is the one named seam), committed, and admitted exactly as the hand-written manifest of C30F-G4. Neutral ids only.
import {registerFeaturePackage as registerSuccessorPackage} from "./feature-package-registration.mjs";
import {PLAN_SUBMISSION_SCHEMA, RETAINED_APPROVAL_SCHEMA, sha256CanonicalJson} from "./plan-spec-state-v2.mjs";
function registeredSuccessorFixture({supersedes = null} = {}) {
  const root = mkdtempSync(join(tmpdir(), "critic-successor-reg-"));
  const featureId = "feature-b", dir = `specs/${featureId}`, manifestPath = `${dir}/lifecycle.json`, planPath = `${dir}/prd.md`, specPath = `${dir}/spec.md`;
  git(root, ["init", "-q"]); git(root, ["config", "user.name", "Fixture"]); git(root, ["config", "user.email", "fixture@example.invalid"]);
  const commit = (message) => { git(root, ["add", "."]); git(root, ["commit", "-qm", message]); return git(root, ["rev-parse", "HEAD"]); };
  mkdirSync(join(root, "src"), {recursive: true}); mkdirSync(join(root, dir), {recursive: true});
  writeFileSync(join(root, "README.md"), "pre\n");
  const pre = commit("pre-manifest");
  writeFileSync(join(root, planPath), "# PRD\n"); writeFileSync(join(root, specPath), "# Spec\nAC-1 behavior\n");
  const planSha256 = hash(readFileSync(join(root, planPath))), specSha256 = hash(readFileSync(join(root, specPath)));
  const envelope = Buffer.from(`${JSON.stringify({featureId, manifestPath, request: {binding: {sources: {companions: []}}}})}\n`);
  const envelopeSha256 = hash(envelope), envelopePath = `${dir}/evidence/accepted-delivery-contract-${envelopeSha256}.json`;
  mkdirSync(join(root, `${dir}/evidence`), {recursive: true}); writeFileSync(join(root, envelopePath), envelope);
  const planSubmission = {schema: PLAN_SUBMISSION_SCHEMA, featureId, planPath, planSha256, specPath, specSha256, profile: "mini", profileSha256: H("a"), submittedBy: "fixture", submittedAt: "2026-10-24T00:00:00.000Z"};
  const state = {schema: "pipeline.state.v0", activeFeature: {id: featureId, planPath, phase: "implementation"}, planSubmission, planApproved: true,
    planApproval: {schema: RETAINED_APPROVAL_SCHEMA, approvedBy: "fixture", approvedAt: "2026-10-24T00:01:00.000Z", submissionSha256: sha256CanonicalJson(planSubmission), profileSha256: H("a"),
      poGateAuthority: {schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: H("b"), runtimeSha256: H("c"), receiptSha256: H("d"), repositoryFingerprint: H("e"), planPath, planSha256, specPath, specSha256},
      priorInvalidationSha256: null, designApprovalBinding: null, designApproval: null, acceptedContract: {schema: "pipeline.accepted-delivery-contract-reference.v1", path: envelopePath, sha256: envelopeSha256}},
    discardedFeatures: [{id: PREDECESSOR, planPath: `specs/${PREDECESSOR}/prd.md`, phaseAtDiscard: "implementation", discardedAt: "2026-11-16T10:00:00.000Z", discardedBy: "Operator", reason: "abandoned", forCommit: null}]};
  // The envelope reader's contract: CAC-REGISTRATION-INVALID until the manifest exists (the writer re-reads it after writing), then ok.
  const readAcceptedDeliveryContract = ({dir: at}) => (existsSync(join(at, manifestPath)) ? {ok: true, code: null} : {code: "CAC-REGISTRATION-INVALID"});
  const registered = registerSuccessorPackage({root, state, readAcceptedDeliveryContract, ...(supersedes === null ? {} : {supersedes})});
  assert.equal(registered.status, "registered", JSON.stringify(registered));
  const base = commit("register the successor package");
  writeFileSync(join(root, "src/code.mjs"), "export const delivered = 1;\n"); const code = commit("delivered code");
  writeFileSync(join(root, "src/code.mjs"), "export const delivered = 2;\n"); const candidate = commit("candidate");
  const fx = {root, featureId, manifestPath, pre, base, code, candidate, git: (...a) => git(root, a)};
  recordDiscarded(fx);
  return fx;
}
test("C30I-S3 (a) a successor registered with --supersedes is admitted in round 1 over the inherited range WITHOUT --successor-of, exactly as a hand-written supersedes of C30F-G4", () => {
  const fx = registeredSuccessorFixture({supersedes: PREDECESSOR});
  assert.equal(JSON.parse(git(fx.root, ["show", `${fx.base}:${fx.manifestPath}`])).supersedes, PREDECESSOR);
  const actual = readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre}));
  assert.equal(actual.decision.code, "CCA-DETERMINISTIC-UNAVAILABLE", JSON.stringify(actual.decision));
  const identity = successorIdentity(fx, fx.pre);
  assert.equal(identity.ok, true, JSON.stringify(identity));
  const course = identity.value.courseIdentity, introduced = hash(`${git(fx.root, ["show", `${fx.base}:${fx.manifestPath}`])}\n`);
  assert.equal(course.genesisCandidate.base, fx.pre, "the inherited range review starts from the commit before the inherited implementation");
  assert.equal(fx.git("rev-list", "--count", `${fx.pre}..${fx.candidate}`), "3", "the inherited range holds the registered package, the delivered code and the candidate");
  assert.deepEqual(course.successor, {predecessorFeatureId: PREDECESSOR, introducingCommit: fx.base});
  assert.equal(course.originalManifestSha256, introduced);
  assert.deepEqual(identity.value.aliases, []);
  assert.equal(successorIdentity(fx, fx.code).value.courseIdentity.successor, undefined, "a base that holds the manifest never takes the successor route");
  // The explicit input of C30F-G4B stays valid beside the written relation and is still refused when it names another predecessor.
  assert.equal(successorOfIdentity(fx, {successorOf: PREDECESSOR}).ok, true);
  recordDiscarded(fx, [PREDECESSOR, "feature-c"]);
  assert.equal(successorOfIdentity(fx, {successorOf: "feature-c"}).code, "CCA-SUCCESSOR-OF");
});
test("C30I-S3 (b) the control: the same successor registered WITHOUT the flag still needs --successor-of at review time (the trap the flag removes)", () => {
  const fx = registeredSuccessorFixture();
  assert.equal(JSON.parse(git(fx.root, ["show", `${fx.base}:${fx.manifestPath}`])).supersedes, null);
  assert.equal(readCriticCourseAdmission(unitRequest(fx, {baseCommit: fx.pre})).decision.code, "CCA-MANIFEST-READ");
  assert.equal(successorIdentity(fx, fx.pre).code, "CCA-MANIFEST-READ");
  assert.equal(successorOfIdentity(fx, {successorOf: PREDECESSOR}).ok, true, "the supported route for an already registered successor is unchanged");
});

// C68 S7 (consumer finding 7, AC-108): retainedV2 passes over a candidate-evidence entry OUTSIDE specs/<feature>/evidence/ (an earlier
// Pipeline version registered verify files directly under the package directory; pushed history, never rewritable) only when it is
// well-formed, its blob matches its digest and it is neither a lineage row nor a course alias. Everything else fails as before.
function s7LegacyFixture({ bytes = `${JSON.stringify({ schema: "pipeline.verify-candidate.v1" })}\n`, entry = {}, writeBlob = true, keepInHead = true, deleteBlobLater = false } = {}) {
  const fx = registeredFixture();
  const baseline = m11Cca.resolveRetainedCriticCourseRecords({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit: fx.candidateCommit });
  const legacyPath = `specs/${fx.featureId}/verify-candidate-${"9".repeat(40)}.json`;
  if (writeBlob) writeFileSync(join(fx.root, legacyPath), bytes);
  const legacy = { ...fx.entry, path: legacyPath, sha256: hash(bytes), ...entry };
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(fx.manifest([fx.entry, legacy]))}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "legacy outside-path registration"]);
  if (deleteBlobLater) { // the manifest keeps listing the entry, a later commit no longer holds its file
    rmSync(join(fx.root, legacyPath));
    git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "the legacy file leaves the tree"]);
  }
  if (!keepInHead) {
    writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(fx.manifest([fx.entry]))}\n`);
    git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "drop the legacy entry"]);
  }
  const resolve = () => m11Cca.resolveRetainedCriticCourseRecords({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit: git(fx.root, ["rev-parse", "HEAD"]) });
  // C68 D4 S7b: the v1 reader of the course history (resolveRegisteredCriticCourseHistory) reads the same repository.
  const resolveV1 = () => resolveRegisteredCriticCourseHistory({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit: git(fx.root, ["rev-parse", "HEAD"]) });
  return { ...fx, baseline, resolve, resolveV1 };
}

test("C68 S7 (a) a well-formed outside-path legacy verify entry is passed over: not registered, not counted, not read as lineage, in an early revision and in the HEAD manifest", () => {
  for (const keepInHead of [false, true]) {
    const fx = s7LegacyFixture({ keepInHead });
    const resolved = fx.resolve();
    assert.equal(resolved.history.length, 1, `keepInHead ${keepInHead}`);
    assert.equal(resolved.history[0].recordSha256, fx.first.recordSha256);
    assert.equal(resolved.historySha256, fx.baseline.historySha256, "the legacy entry changes nothing in the derived history");
  }
});

test("C68 S7 (c) an outside-path entry whose blob is a lineage record or a course alias still fails CCA-REGISTRATION-SHAPE, in the HEAD manifest and in an early revision", () => {
  const alias = `${JSON.stringify({ schema: "pipeline.critic-course-alias.v1", note: "outside path" })}\n`;
  for (const [label, bytes] of [["lineage record", `${JSON.stringify(registeredFixture().first)}\n`], ["course alias", alias]]) {
    for (const keepInHead of [true, false]) {
      const fx = s7LegacyFixture({ bytes, keepInHead });
      assert.throws(() => fx.resolve(), rejects("CCA-REGISTRATION-SHAPE"), `${label} keepInHead ${keepInHead}`);
    }
  }
});

test("C68 S7 (d) a malformed, digest-mismatched, unreadable or unsafe outside-path entry still fails closed with its current code", () => {
  const goodBytes = `${JSON.stringify({ schema: "pipeline.verify-candidate.v1" })}\n`;
  const cases = [
    ["authority true", { entry: { authority: true } }],
    ["mutable", { entry: { mutability: "mutable" } }],
    ["not retained", { entry: { retention: "discard" } }],
    ["bad digest shape", { entry: { sha256: "xyz" } }],
    ["digest of other bytes", { entry: { sha256: hash("other") } }],
    ["blob missing at that commit", { writeBlob: false }],
    ["blob present in the early revision, gone at HEAD while the manifest still lists it (checked at each snapshot)", { deleteBlobLater: true }],
    ["path escapes the package", { entry: { path: "specs/../outside.json" } }],
  ];
  for (const [label, options] of cases) {
    const fx = s7LegacyFixture({ bytes: goodBytes, ...options });
    assert.throws(() => fx.resolve(), rejects("CCA-REGISTRATION-SHAPE"), label);
  }
});

test("C68 S7 an entry inside specs/<feature>/evidence/ with a digest mismatch keeps its own code (the pass-over is for outside paths only)", () => {
  const fx = registeredFixture();
  const inside = `specs/${fx.featureId}/evidence/other.json`;
  writeFileSync(join(fx.root, inside), "{}\n");
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(fx.manifest([fx.entry, { ...fx.entry, path: inside, sha256: hash("other") }]))}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "inside entry, wrong digest"]);
  assert.throws(() => m11Cca.resolveRetainedCriticCourseRecords({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit: git(fx.root, ["rev-parse", "HEAD"]) }), rejects("CCA-EVIDENCE-DIGEST"));
});

// C68 D4 S7b (AC-108): the v1 reader of the course history (resolveRegisteredCriticCourseHistory, used by the registered course source and the runtime admission) gets
// the same legacy-entry rule the S7 patch gave the v2 reader: a well-formed outside-path candidate-evidence entry is passed over, everything else keeps failing closed.
test("C68 S7b (a) the v1 reader passes over a well-formed outside-path legacy verify entry, in an early revision and in the HEAD manifest, and the derived history is unchanged", () => {
  const baseline = (() => { const fx = registeredFixture(); return resolveRegisteredCriticCourseHistory({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit: fx.candidateCommit }); })();
  for (const keepInHead of [false, true]) {
    const fx = s7LegacyFixture({ keepInHead });
    const resolved = fx.resolveV1();
    assert.equal(resolved.history.length, 1, `keepInHead ${keepInHead}`);
    assert.equal(resolved.history[0].recordSha256, fx.first.recordSha256);
    assert.equal(resolved.history.length, baseline.history.length, "the legacy entry adds no round");
  }
});

test("C68 S7b (c) the v1 reader still fails CCA-REGISTRATION-SHAPE for an outside-path entry that is a lineage record or a course alias", () => {
  const alias = `${JSON.stringify({ schema: "pipeline.critic-course-alias.v1", note: "outside path" })}\n`;
  for (const [label, bytes] of [["lineage record", `${JSON.stringify(registeredFixture().first)}\n`], ["course alias", alias]]) {
    for (const keepInHead of [true, false]) {
      const fx = s7LegacyFixture({ bytes, keepInHead });
      assert.throws(() => fx.resolveV1(), rejects("CCA-REGISTRATION-SHAPE"), `${label} keepInHead ${keepInHead}`);
    }
  }
});

test("C68 S7b (d) the v1 reader still fails closed on a malformed, digest-mismatched, unreadable or unsafe outside-path entry, and an inside-path digest mismatch keeps its own code", () => {
  const goodBytes = `${JSON.stringify({ schema: "pipeline.verify-candidate.v1" })}\n`;
  const cases = [
    ["authority true", { entry: { authority: true } }],
    ["mutable", { entry: { mutability: "mutable" } }],
    ["not retained", { entry: { retention: "discard" } }],
    ["bad digest shape", { entry: { sha256: "xyz" } }],
    ["digest of other bytes", { entry: { sha256: hash("other") } }],
    ["blob missing at that commit", { writeBlob: false }],
    ["blob present in the early revision, gone at HEAD while the manifest still lists it", { deleteBlobLater: true }],
    ["path escapes the package", { entry: { path: "specs/../outside.json" } }],
  ];
  for (const [label, options] of cases) {
    const fx = s7LegacyFixture({ bytes: goodBytes, ...options });
    assert.throws(() => fx.resolveV1(), rejects("CCA-REGISTRATION-SHAPE"), label);
  }
  const fx = registeredFixture();
  const inside = `specs/${fx.featureId}/evidence/other.json`;
  writeFileSync(join(fx.root, inside), "{}\n");
  writeFileSync(join(fx.root, fx.manifestPath), `${JSON.stringify(fx.manifest([fx.entry, { ...fx.entry, path: inside, sha256: hash("other") }]))}\n`);
  git(fx.root, ["add", "."]); git(fx.root, ["commit", "-qm", "inside entry, wrong digest"]);
  assert.throws(() => resolveRegisteredCriticCourseHistory({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit: git(fx.root, ["rev-parse", "HEAD"]) }), rejects("CCA-EVIDENCE-DIGEST"));
});
test("C72-K1 (B9) CCA-EVIDENCE-DIGEST carries a typed recovery (the four steps and the commands), never the no-route object", () => {
  const repair = criticCourseRepair("CCA-EVIDENCE-DIGEST");
  assert.equal(typeof repair, "string");
  assert.match(repair, /register-feature-package\.mjs --add-diagnostic-evidence/u);
  assert.match(repair, /ONE evidence-only commit/u);
  assert.match(repair, /--registration-commit/u);
  assert.match(repair, /No new feature is needed/u);
  assert.doesNotMatch(repair, /self-service/u);
});
test("C72-K1 (B9) CCA-MANIFEST-READ keeps its typed recovery: the command that finds the base and the successor route", () => {
  const repair = criticCourseRepair("CCA-MANIFEST-READ");
  assert.match(repair, /git log --diff-filter=A --format=%H -- specs\/<id>\/lifecycle\.json/u);
  assert.match(repair, /--successor-of <feature id of the discarded predecessor>/u);
});
test("C99-B2 Round-1 pre-manifest design base admits specs/<fid>/prd.md before docs/contracts/mod.md and keeps CCA-MANIFEST-READ before specs/<fid>/", () => {
  const root = mkdtempSync(join(tmpdir(), "cca-pre-manifest-"));
  try {
    const featureId = "pre-manifest-feat", prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
    git(root, ["init", "-q", "-b", "main"]);
    git(root, ["config", "user.name", "Fixture"]);
    git(root, ["config", "user.email", "fixture@example.invalid"]);
    const commitAll = (msg) => { git(root, ["add", "."]); git(root, ["commit", "-qm", msg]); return git(root, ["rev-parse", "HEAD"]); };

    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
    mkdirSync(join(root, "governance", "policies"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review.\n");
    writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
    writeFileSync(join(root, ".gitignore"), "/evidence/\n/scratch/\n");
    const pre = commitAll("initial repo without specs/<fid>");

    mkdirSync(join(root, prefix), { recursive: true });
    writeFileSync(join(root, `${prefix}/prd.md`), "# PRD\n");
    writeFileSync(join(root, specPath), "# Spec\nAC-1: pre-manifest base\n");
    const prdCommit = commitAll("add prd and spec");

    mkdirSync(join(root, "docs", "contracts"), { recursive: true });
    writeFileSync(join(root, "docs", "contracts", "mod.md"), "# Contract\n");
    commitAll("add pre-lifecycle contract doc");

    mkdirSync(join(root, prefix, "design"), { recursive: true });
    mkdirSync(join(root, prefix, "evidence"), { recursive: true });
    const unit = { schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver feature", specPath, logicalWorkIds: ["w-one", "w-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null };
    writeFileSync(join(root, unitPath), JSON.stringify(unit));
    const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
      const p = `${prefix}/${rel}`;
      if (!rel.startsWith("prd")) writeFileSync(join(root, p), `${klass}\n`);
      return { class: klass, path: p, sha256: hash(readFileSync(join(root, p))), authority, mutability, retention };
    });
    const artifacts = [
      { class: "spec", path: specPath, sha256: hash(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
      { class: "design", path: unitPath, sha256: hash(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" },
      ...topo,
    ];
    const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 1 }, state: "approved", candidate: null, supersedes: null, artifacts };
    writeFileSync(join(root, manifestPath), `${JSON.stringify(manifest)}\n`);
    const lifecycleCommit = commitAll("introduce lifecycle.json and unit");
    const introManifestSha = hash(`${git(root, ["show", `${lifecycleCommit}:${manifestPath}`])}\n`);

    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "code.mjs"), "export const v = 1;\n");
    const candidate = commitAll("deliver implementation");

    const logPath = `${prefix}/evidence/targeted.log`, diagnosticPath = `${prefix}/evidence/diagnostic.json`;
    const diagnostic = produceCriticDiagnostic({ root, candidate, specPath, command: [process.execPath, "-e", "process.exit(0)"], logPath });
    writeFileSync(join(root, diagnosticPath), `${JSON.stringify(diagnostic)}\n`);
    for (const p of [logPath, diagnosticPath]) {
      artifacts.push({ class: "candidate-evidence", path: p, sha256: hash(readFileSync(join(root, p))), authority: false, mutability: "immutable", retention: "retain" });
    }
    writeFileSync(join(root, manifestPath), `${JSON.stringify({ ...manifest, artifacts })}\n`);
    const registrationCommit = commitAll("register diagnostic");

    const identity = resolveRegisteredCriticCourseIdentity({ repoRoot: root, featureId, baseCommit: prdCommit, candidateCommit: candidate, registrationCommit, acceptedReference: null });
    assert.equal(identity.ok, true, JSON.stringify(identity));
    assert.equal(identity.value.courseIdentity.genesisCandidate.base, prdCommit);
    assert.equal(identity.value.courseIdentity.originalManifestSha256, introManifestSha);
    assert.equal(identity.value.courseIdentity.successor, undefined);

    const admission = readCriticCourseAdmission({ repoRoot: root, featureId, baseCommit: prdCommit, candidateCommit: candidate, registrationCommit, requestedMode: "full", acceptedReference: null, criterionLocator: null, deltaRequestPath: null });
    assert.equal(admission.decision.status, "admitted", JSON.stringify(admission));
    assert.equal(admission.decision.mode, "full");

    const preIdentity = resolveRegisteredCriticCourseIdentity({ repoRoot: root, featureId, baseCommit: pre, candidateCommit: candidate, registrationCommit, acceptedReference: null });
    assert.equal(preIdentity.ok, false);
    assert.equal(preIdentity.code, "CCA-MANIFEST-READ");
    const preAdmission = readCriticCourseAdmission({ repoRoot: root, featureId, baseCommit: pre, candidateCommit: candidate, registrationCommit, requestedMode: "full", acceptedReference: null, criterionLocator: null, deltaRequestPath: null });
    assert.equal(preAdmission.decision.code, "CCA-MANIFEST-READ");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
registerTestCaseCompletion({cases: completionCases, fd: 3, maxBytes: 16384});
