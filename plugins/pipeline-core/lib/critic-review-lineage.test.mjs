// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CRITIC_REVIEW_FAILURES,
  compileReleaseCriticReviewScope,
  compileCriticReviewLineage,
  criticReviewLineageDigest,
  validateCriticLineagePacketAdmission,
  validateCriticReviewHistory,
  validateCriticReviewLineage,
  validateReleaseCriticScopeAdmission,
} from "./critic-review-lineage.mjs";
import { projectCriticReviewEconomy, sha256Canonical } from "./review-economy.mjs";
import { safePath, v2BindingCode } from "./critic-review-lineage-core.mjs";
import * as lineageCore from "./critic-review-lineage-core.mjs";

const H = (character) => character.repeat(64);
const O = (character) => character.repeat(40);
const PATH = "plugins/pipeline-core/lib/example.mjs";
const EDGE = "critic-packet-claim";
const ACCEPTANCE = "NVA-A54-1";
const packet1 = Object.freeze({
  packetId: "1".repeat(32),
  request: { projectId: "pipeline", taskId: "nova-a5", trigger: "T1" },
  candidate: { base: O("1"), commit: O("2"), tree: O("3") },
  diff: { base: O("1"), commit: O("2"), path: ".git/review.diff", bytes: 1, sha256: H("a") },
  diffPaths: [PATH],
  bindings: { requestSha256: H("b"), diffPathsSha256: H("c"), governanceSha256: H("d") },
});
const packet2 = Object.freeze({
  packetId: "2".repeat(32),
  request: { projectId: "pipeline", taskId: "nova-a5-correction", trigger: "T1" },
  candidate: { base: O("2"), commit: O("4"), tree: O("5") },
  diff: { base: O("2"), commit: O("4"), path: ".git/review.diff", bytes: 2, sha256: H("e") },
  diffPaths: [PATH],
  bindings: { requestSha256: H("f"), diffPathsSha256: H("6"), governanceSha256: H("7") },
});

const pendingCoverage = (packet = packet1) => ({
  changedPaths: [...packet.diffPaths],
  acceptanceIds: [ACCEPTANCE],
  integrationEdges: [EDGE],
  complete: false,
  receiptSha256: null,
});
const completeCoverage = (packet = packet1) => ({
  ...pendingCoverage(packet),
  complete: true,
  receiptSha256: H("8"),
});
const packages = (packet = packet1) => [{
  id: "nova-a5",
  subjectSha256: H("9"),
  changedPaths: [...packet.diffPaths],
  integrationEdges: [EDGE],
}];
const pending = { status: "pending", schemaValid: false, resultSha256: null, failure: null };
const noFindings = { status: "no-findings", schemaValid: true, resultSha256: H("a"), failure: null };
const findingsVerdict = { status: "findings", schemaValid: true, resultSha256: H("b"), failure: null };
const findingOpen = {
  id: "finding-1",
  priorFindingId: null,
  severity: "high",
  status: "open",
  evidenceSha256: H("c"),
};
const none = { kind: "none", reason: null, evidenceSha256: null };
const explicitFull = { kind: "full-review-required", reason: "explicit-broad-review", evidenceSha256: H("d") };
const impactSha256 = sha256Canonical([EDGE]);

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS CRL${String(passed).padStart(2, "0")} ${name}`);
}

function compile(overrides = {}) {
  const packet = overrides.packet ?? packet1;
  const parent = overrides.parent ?? null;
  return compileCriticReviewLineage({
    packet,
    reviewId: overrides.reviewId ?? "review-1",
    parent,
    packages: overrides.packages ?? packages(packet),
    coverage: overrides.coverage ?? pendingCoverage(packet),
    lane: overrides.lane ?? {
      laneId: parent === null ? "critic-lane-1" : "critic-lane-2",
      contextSha256: parent === null ? H("1") : H("2"),
      evidenceSha256: parent === null ? H("3") : H("4"),
    },
    verdict: overrides.verdict ?? pending,
    findings: overrides.findings ?? [],
    correction: overrides.correction ?? null,
    invalidation: overrides.invalidation ?? (parent === null ? none : explicitFull),
    reviewAttempt: overrides.reviewAttempt ?? {
      round: parent === null ? 1 : parent.course.reviewRound + 1,
      correctionCommits: parent?.course.correctionCommitCount ?? 0,
      requestedMode: "full",
    },
  });
}

function correction(packet = packet2) {
  return {
    commit: packet.candidate.commit,
    deltaSha256: packet.diff.sha256,
    impactSha256,
  };
}

function deltaAttempt(round, correctionCommits, packet = packet2) {
  const pathInvariantMap = { [PATH]: ["INV-01", "INV-02"] };
  return {
    round,
    correctionCommits,
    requestedMode: "delta",
    base: packet.candidate.base,
    head: packet.candidate.commit,
    tree: packet.candidate.tree,
    changedPaths: [...packet.diffPaths],
    changedBehaviorClaims: ["acceptance-delta"],
    priorReceipt: { id: "review-receipt", sha256: H("5") },
    pathInvariantMap,
    pathInvariantMapSha256: sha256Canonical(pathInvariantMap),
    coordinatorImpactConfirmed: true,
    trustBoundaryChanged: false,
    impactAmbiguous: false,
  };
}

// Contract moved (review-economy admitReviewAttempt): from round 2 on, compile() admits only a
// "delta" attempt and refuses a "full" one before any invalidation check (CRL-REVIEW-REFUSED), so a
// later broad record can no longer be compiled. This helper re-seals a compiled delta record as the
// retained historical broad shape, which the record validators still accept and check.
function historicalBroad(deltaRecord, invalidation) {
  const record = structuredClone(deltaRecord);
  record.request.mode = "full";
  record.request.admissionCode = "RE-HISTORICAL-BROAD";
  record.invalidation = invalidation;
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
  const { recordSha256: _previous, ...core } = record;
  record.recordSha256 = sha256Canonical(core);
  return record;
}

check("ships a complete Draft-2020-12 schema parallel to the runtime root and nested contracts", () => {
  const schema = JSON.parse(readFileSync(new URL("../scripts/critic-review-lineage.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, [
    "schema", "reviewId", "parentReviewId", "candidate", "diff", "references", "packages",
    "coverage", "request", "lane", "verdict", "findings", "correction", "invalidation",
    "course", "previousSha256", "recordSha256",
  ]);
  for (const definition of [
    "candidate", "diff", "references", "package", "coverage", "request", "lane",
    "verdict", "finding", "correction", "invalidation", "course",
  ]) assert.equal(schema.$defs[definition].additionalProperties, false, definition);
  assert.deepEqual(Object.keys(schema.$defs.coverage.properties), [
    "changedPaths", "acceptanceIds", "integrationEdges", "complete", "receiptSha256",
  ]);
  assert.deepEqual(Object.keys(schema.$defs.candidate.properties), ["commit", "tree"]);
  assert.deepEqual(Object.keys(schema.$defs.diff.properties), ["base", "sha256", "changedPaths"]);
  assert.deepEqual(Object.keys(schema.$defs.course.properties), [
    "reviewRound", "correctionCommitCount", "maxReviewRounds", "maxCorrectionCommits", "status",
  ]);
  assert.deepEqual(schema.$defs.verdict.properties.failure.enum.filter(Boolean), CRITIC_REVIEW_FAILURES);
  const releaseScopeSchema = JSON.parse(readFileSync(
    new URL("../scripts/release-critic-review-scope.schema.json", import.meta.url),
    "utf8",
  ));
  assert.equal(releaseScopeSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(releaseScopeSchema.$id, "pipeline.release-critic-review-scope.v1");
  assert.equal(releaseScopeSchema.additionalProperties, false);
});

check("schema path patterns accept every legitimate file name character and agree with safePath", () => {
  const lineageSchema = JSON.parse(readFileSync(new URL("../scripts/critic-review-lineage.schema.json", import.meta.url), "utf8"));
  const releaseSchema = JSON.parse(readFileSync(new URL("../scripts/release-critic-review-scope.schema.json", import.meta.url), "utf8"));
  const cp = (value) => String.fromCodePoint(value);
  const accepted = [
    "src/app/(app)/(auth)/anmelden/page.tsx", "src/app/[slug]/page.tsx", "src/app/@modal/(.)photo/page.tsx", "routes/$id.tsx",
    "src/with space/a.ts", `src/${cp(252)}ber/a.ts`, "src/a+b=c,d~e.ts", "src/a:b.ts", "src/a.ts ", "-lead/a.ts",
  ];
  const refused = [
    `src/a${cp(10)}b.ts`, `src/a.ts${cp(10)}`, `src/a${cp(0)}b.ts`, `src/a${cp(0x85)}b.ts`, `src/a${cp(0x7f)}b.ts`,
    `src/a${cp(92)}b.ts`, "/src/a.ts",
  ];
  const lineagePattern = new RegExp(lineageSchema.$defs.path.pattern);
  const releasePattern = new RegExp(releaseSchema.$defs.path.pattern);
  for (const path of accepted) {
    assert.equal(lineagePattern.test(path), true, `lineage accepts ${JSON.stringify(path)}`);
    assert.equal(releasePattern.test(path), true, `release accepts ${JSON.stringify(path)}`);
    assert.equal(safePath(path), true, `safePath accepts ${JSON.stringify(path)}`);
  }
  for (const path of [...refused, "src//a.ts", "src/./a.ts", "src/../a.ts"]) {
    assert.equal(lineagePattern.test(path), false, `lineage refuses ${JSON.stringify(path)}`);
    assert.equal(safePath(path), false, `safePath refuses ${JSON.stringify(path)}`);
  }
  for (const path of refused) assert.equal(releasePattern.test(path), false, `release refuses ${JSON.stringify(path)}`);
});

check("retains pending incomplete/null coverage verbatim and admits only its exact compiled packet", () => {
  const lineage = compile();
  assert.equal(lineage.coverage.complete, false);
  assert.equal(lineage.coverage.receiptSha256, null);
  assert.equal(validateCriticReviewLineage(lineage).ok, true);
  assert.equal(criticReviewLineageDigest(lineage), lineage.recordSha256);
  assert.deepEqual(validateCriticLineagePacketAdmission(lineage, packet1), {
    ok: true,
    code: null,
    lineageSha256: lineage.recordSha256,
  });
});

check("never fabricates complete coverage and requires a receipt for every successful verdict", () => {
  const complete = compile({ coverage: completeCoverage(), verdict: noFindings });
  assert.equal(complete.coverage.complete, true);
  assert.equal(complete.coverage.receiptSha256, H("8"));
  assert.equal(validateCriticLineagePacketAdmission(complete, packet1).code, "CRL-NOT-ADMISSIBLE");
  assert.throws(
    () => compile({ verdict: noFindings }),
    /CRL-NO-FINDINGS/u,
  );
  assert.throws(
    () => compile({ coverage: { ...completeCoverage(), receiptSha256: null }, verdict: noFindings }),
    /CRL-SHAPE/u,
  );
});

check("keeps empty/no-result/timeout/child/malformed/incomplete/drift/internal distinct from No findings", () => {
  for (const failure of CRITIC_REVIEW_FAILURES) {
    const delivered = ["empty", "malformed", "incomplete"].includes(failure);
    const failed = {
      status: "failed",
      schemaValid: false,
      resultSha256: delivered ? H("e") : null,
      failure,
    };
    const record = compile({ verdict: failed });
    assert.equal(record.verdict.status, "failed");
    assert.notEqual(record.verdict.status, "no-findings");
  }
  assert.throws(
    () => compile({
      coverage: completeCoverage(),
      verdict: { ...noFindings, resultSha256: null },
    }),
    /CRL-NO-FINDINGS/u,
  );
  assert.throws(
    () => compile({
      coverage: completeCoverage(),
      verdict: { ...noFindings, failure: "empty" },
    }),
    /CRL-NO-FINDINGS/u,
  );
});

check("rejects free-form drift and deterministic package plans without exact integration closure", () => {
  assert.throws(() => compile({ coverage: { ...pendingCoverage(), briefing: "hidden prose" } }));
  assert.throws(() => compile({
    packages: [{
      ...packages()[0],
      changedPaths: ["plugins/pipeline-core/lib/other.mjs"],
    }],
  }), /CRL-PACKAGE-CLOSURE/u);
  assert.throws(() => compile({
    packages: [
      packages()[0],
      { ...packages()[0], id: "nova-a5-overlap", subjectSha256: H("f") },
    ],
  }), /CRL-PACKAGE-PATH-OVERLAP/u);
});

check("preserves stable finding IDs and accepts No findings only after explicit dispositions", () => {
  const first = compile({
    coverage: completeCoverage(),
    verdict: findingsVerdict,
    findings: [findingOpen],
  });
  const fixed = { ...findingOpen, priorFindingId: findingOpen.id, status: "fixed", evidenceSha256: H("d") };
  const second = compile({
    packet: packet2,
    reviewId: "review-2",
    parent: first,
    coverage: completeCoverage(packet2),
    verdict: noFindings,
    findings: [fixed],
    correction: correction(),
    invalidation: none,
    reviewAttempt: deltaAttempt(2, 1),
  });
  assert.equal(second.verdict.status, "no-findings");
  assert.deepEqual(validateCriticReviewHistory([first, second]), {
    ok: true,
    code: null,
    headSha256: second.recordSha256,
  });
  assert.throws(() => compile({
    packet: packet2,
    reviewId: "review-2-dropped",
    parent: first,
    coverage: completeCoverage(packet2),
    verdict: noFindings,
    findings: [],
    correction: correction(),
    invalidation: none,
    reviewAttempt: deltaAttempt(2, 1),
  }), /CRL-HISTORY-FINDING-DROPPED/u);
});

check("accepts two actual correction commits in one exact parent-to-candidate review range", () => {
  const first = compile({ coverage: completeCoverage(), verdict: findingsVerdict, findings: [findingOpen] });
  const second = compile({
    packet: packet2,
    reviewId: "review-two-commits",
    parent: first,
    coverage: completeCoverage(packet2),
    verdict: findingsVerdict,
    findings: [{ ...findingOpen, priorFindingId: findingOpen.id }],
    correction: correction(),
    invalidation: none,
    reviewAttempt: deltaAttempt(2, 2),
  });
  assert.equal(second.course.correctionCommitCount, 2);
  assert.equal(validateCriticReviewHistory([first, second]).ok, true);
});

check("requires fresh lane and context identities for every correction review", () => {
  const first = compile({
    coverage: completeCoverage(),
    verdict: findingsVerdict,
    findings: [findingOpen],
  });
  assert.throws(() => compile({
    packet: packet2,
    reviewId: "review-2",
    parent: first,
    lane: {
      laneId: first.lane.laneId,
      contextSha256: first.lane.contextSha256,
      evidenceSha256: H("f"),
    },
    coverage: completeCoverage(packet2),
    verdict: findingsVerdict,
    findings: [{ ...findingOpen, priorFindingId: findingOpen.id }],
    correction: correction(),
    invalidation: none,
    reviewAttempt: deltaAttempt(2, 1),
  }), /CRL-HISTORY-CHAIN/u);
});

check("requires a typed invalidation for every later broad review", () => {
  const first = compile({
    coverage: completeCoverage(),
    verdict: findingsVerdict,
    findings: [findingOpen],
  });
  const laterReview = (overrides) => compile({
    packet: packet2,
    reviewId: "review-2",
    parent: first,
    coverage: completeCoverage(packet2),
    verdict: findingsVerdict,
    findings: [{ ...findingOpen, priorFindingId: findingOpen.id }],
    correction: correction(),
    ...overrides,
  });
  // Contract moved: a round-2 "full" attempt is now refused outright (was CRL-INVALIDATION when
  // the typed invalidation was missing); the typed-invalidation rule is checked on the delta
  // attempt (must carry none) and on the retained broad record (must carry a typed reason).
  assert.throws(() => laterReview({
    invalidation: none,
    reviewAttempt: { round: 2, correctionCommits: 1, requestedMode: "full" },
  }), /CRL-REVIEW-REFUSED/u);
  assert.throws(() => laterReview({
    invalidation: explicitFull,
    reviewAttempt: deltaAttempt(2, 1),
  }), /CRL-INVALIDATION/u);
  const delta = laterReview({ invalidation: none, reviewAttempt: deltaAttempt(2, 1) });
  assert.equal(
    validateCriticReviewLineage(historicalBroad(delta, none)).code,
    "CRL-FULL-INVALIDATION",
  );
  const broad = historicalBroad(delta, explicitFull);
  assert.equal(validateCriticReviewLineage(broad).ok, true);
  assert.equal(broad.request.mode, "full");
  assert.equal(broad.invalidation.reason, "explicit-broad-review");
});

// PO decision 2026-11-17 (AC-108): trustBoundaryChanged leaves the diff rounds. A new attempt may omit it, a supplied value has no effect, and an OLD record that holds the
// reason it once produced is still read with its digest unchanged; impactAmbiguous keeps its full-round invalidation.
check("trustBoundaryChanged no longer steers a delta attempt and an old trust-boundary-change record still reads", () => {
  const first = compile({ coverage: completeCoverage(), verdict: findingsVerdict, findings: [findingOpen] });
  const later = (attempt, invalidation) => compile({
    packet: packet2, reviewId: "review-2", parent: first, coverage: completeCoverage(packet2), verdict: findingsVerdict,
    findings: [{ ...findingOpen, priorFindingId: findingOpen.id }], correction: correction(), invalidation, reviewAttempt: attempt,
  });
  const { trustBoundaryChanged: _omitted, ...withoutKey } = deltaAttempt(2, 1);
  const absent = later(withoutKey, none);
  const supplied = later({ ...deltaAttempt(2, 1), trustBoundaryChanged: true }, none);
  const old = later(deltaAttempt(2, 1), none);
  assert.equal(absent.request.mode, "delta");
  assert.equal(supplied.request.mode, "delta");
  assert.equal(supplied.invalidation.kind, "none");
  assert.equal(supplied.recordSha256, old.recordSha256, "a supplied value changes no byte of the record");
  assert.equal(absent.recordSha256, old.recordSha256, "an absent key changes no byte of the record");
  assert.throws(() => later({ ...deltaAttempt(2, 1), trustBoundaryChanged: true }, { kind: "full-review-required", reason: "trust-boundary-change", evidenceSha256: H("d") }), /CRL-INVALIDATION/u);
  const oldBroad = historicalBroad(old, { kind: "full-review-required", reason: "trust-boundary-change", evidenceSha256: H("d") });
  assert.equal(validateCriticReviewLineage(oldBroad).ok, true, "a record written before this decision still validates");
  assert.equal(criticReviewLineageDigest(oldBroad), oldBroad.recordSha256, "and its digest is unchanged");
  const ambiguous = later({ ...deltaAttempt(2, 1), impactAmbiguous: true }, { kind: "full-review-required", reason: "impact-ambiguous", evidenceSha256: H("d") });
  assert.equal(ambiguous.invalidation.reason, "impact-ambiguous");
});

check("genesis pending cannot invent findings while later failed/pending records retain them exactly", () => {
  assert.throws(() => compile({ findings: [findingOpen] }), /CRL-GENESIS-FINDINGS/u);
  const first = compile({
    coverage: completeCoverage(),
    verdict: findingsVerdict,
    findings: [findingOpen],
  });
  const failed = compile({
    packet: packet2,
    reviewId: "review-2-failed",
    parent: first,
    findings: [findingOpen],
    verdict: { status: "failed", schemaValid: false, resultSha256: null, failure: "timeout" },
    correction: correction(),
    invalidation: none,
    reviewAttempt: deltaAttempt(2, 1),
  });
  assert.deepEqual(failed.findings, first.findings);
  // Contract moved: later rounds are delta-only with invalidation none, and a same-candidate rerun
  // (prior-review-failure, full) can no longer be compiled; the pending retry is a new correction.
  const retryPacket = {
    ...packet2,
    packetId: "3".repeat(32),
    candidate: { base: O("4"), commit: O("6"), tree: O("7") },
    diff: { ...packet2.diff, base: O("4"), commit: O("6"), sha256: H("1") },
    bindings: { ...packet2.bindings, requestSha256: H("e") },
  };
  const pendingRetry = compile({
    packet: retryPacket,
    reviewId: "review-3-pending",
    parent: failed,
    findings: structuredClone(failed.findings),
    correction: correction(retryPacket),
    invalidation: none,
    reviewAttempt: deltaAttempt(3, 2, retryPacket),
    lane: { laneId: "critic-lane-3", contextSha256: H("f"), evidenceSha256: H("1") },
  });
  assert.deepEqual(pendingRetry.findings, failed.findings);
});

function fourRoundHistory() {
  const packets = [
    packet1,
    packet2,
    {
      ...packet2,
      packetId: "4".repeat(32),
      candidate: { base: O("4"), commit: O("6"), tree: O("7") },
      diff: { ...packet2.diff, base: O("4"), commit: O("6"), sha256: H("1") },
      bindings: { requestSha256: H("2"), diffPathsSha256: H("3"), governanceSha256: H("4") },
    },
    {
      ...packet2,
      packetId: "5".repeat(32),
      candidate: { base: O("6"), commit: O("8"), tree: O("9") },
      diff: { ...packet2.diff, base: O("6"), commit: O("8"), sha256: H("5") },
      bindings: { requestSha256: H("6"), diffPathsSha256: H("7"), governanceSha256: H("8") },
    },
  ];
  const records = [compile({
    packet: packets[0],
    coverage: completeCoverage(packets[0]),
    verdict: findingsVerdict,
    findings: [findingOpen],
  })];
  for (let index = 1; index < 4; index += 1) {
    const prior = records.at(-1);
    const packet = packets[index];
    records.push(compile({
      packet,
      reviewId: `review-${index + 1}`,
      parent: prior,
      coverage: completeCoverage(packet),
      verdict: findingsVerdict,
      findings: [{
        ...findingOpen,
        priorFindingId: findingOpen.id,
        evidenceSha256: H(String(index + 1)),
      }],
      correction: correction(packet),
      invalidation: none,
      reviewAttempt: deltaAttempt(index + 1, index, packet),
      lane: {
        laneId: `critic-lane-${index + 1}`,
        contextSha256: H(String(index + 1)),
        evidenceSha256: H(String(index + 5)),
      },
    }));
  }
  return records;
}

check("enforces the hard four-round/three-correction course and emits no fifth broad review", () => {
  const records = fourRoundHistory();
  assert.equal(validateCriticReviewHistory(records).ok, true);
  const parent = records.at(-1);
  const gate = compile({
    packet: {
      ...packet1,
      packetId: "6".repeat(32),
      candidate: { base: parent.diff.base, ...structuredClone(parent.candidate) },
      diff: {
        ...packet1.diff,
        base: parent.diff.base,
        commit: parent.candidate.commit,
        sha256: parent.diff.sha256,
      },
      bindings: { requestSha256: H("a"), diffPathsSha256: H("b"), governanceSha256: H("c") },
    },
    reviewId: "review-round-course-gate",
    parent,
    findings: structuredClone(parent.findings),
    invalidation: none,
    reviewAttempt: { round: 5, correctionCommits: 3, requestedMode: "full" },
    lane: { laneId: "unlaunched-lane", contextSha256: H("d"), evidenceSha256: H("e") },
  });
  assert.equal(gate.course.status, "po-course-gate");
  assert.equal(gate.request.mode, "none");
  assert.equal(validateCriticLineagePacketAdmission(gate, {
    ...packet1,
    packetId: gate.request.packetId,
  }).ok, false);
  assert.equal(validateCriticReviewHistory([...records, gate]).ok, true);
  const droppedAtGate = structuredClone(gate);
  droppedAtGate.findings = [];
  const droppedCore = structuredClone(droppedAtGate);
  delete droppedCore.recordSha256;
  droppedAtGate.recordSha256 = sha256Canonical(droppedCore);
  assert.equal(
    validateCriticReviewHistory([...records, droppedAtGate]).code,
    "CRL-HISTORY-COURSE-GATE-BINDING",
  );
  assert.throws(() => compile({
    packet: {
      ...packet1,
      packetId: "9".repeat(32),
      candidate: { base: records[0].diff.base, ...structuredClone(records[0].candidate) },
      diff: {
        ...packet1.diff,
        base: records[0].diff.base,
        commit: records[0].candidate.commit,
        sha256: records[0].diff.sha256,
      },
    },
    reviewId: "jumped-gate",
    parent: records[0],
    findings: structuredClone(records[0].findings),
    invalidation: none,
    reviewAttempt: { round: 5, correctionCommits: 0, requestedMode: "full" },
    lane: { laneId: "jumped-lane", contextSha256: H("f"), evidenceSha256: H("1") },
  }), /CRL-HISTORY-COURSE-GATE/u);
});

check("accepts a correction-budget crossing even when the exact Git range adds two commits", () => {
  const records = fourRoundHistory();
  const parent = records.at(-1);
  const packet = {
    ...packet1,
    packetId: "7".repeat(32),
    candidate: { base: parent.diff.base, ...structuredClone(parent.candidate) },
    diff: {
      ...packet1.diff,
      base: parent.diff.base,
      commit: parent.candidate.commit,
      sha256: parent.diff.sha256,
    },
    bindings: { requestSha256: H("3"), diffPathsSha256: H("4"), governanceSha256: H("5") },
  };
  const gate = compile({
    packet,
    reviewId: "correction-course-gate",
    parent,
    findings: structuredClone(parent.findings),
    invalidation: none,
    // D190: the old correction cap gates a FULL request only (a diff round is admitted), so the gate record is built from a full request.
    reviewAttempt: { round: 4, correctionCommits: 4, requestedMode: "full" },
    lane: { laneId: "correction-gate-lane", contextSha256: H("6"), evidenceSha256: H("7") },
  });
  assert.equal(gate.course.status, "po-course-gate");
  assert.equal(validateCriticReviewHistory([...records, gate]).ok, true);

  const first = compile({ coverage: completeCoverage(), verdict: findingsVerdict, findings: [findingOpen] });
  const second = compile({
    packet: packet2, reviewId: "review-two-commits", parent: first,
    coverage: completeCoverage(packet2), verdict: findingsVerdict,
    findings: [{ ...findingOpen, priorFindingId: findingOpen.id }],
    correction: correction(), invalidation: none, reviewAttempt: deltaAttempt(2, 2),
  });
  const overrunPacket = {
    ...packet1,
    packetId: "8".repeat(32),
    candidate: { base: second.diff.base, ...structuredClone(second.candidate) },
    diff: { ...packet1.diff, base: second.diff.base, commit: second.candidate.commit, sha256: second.diff.sha256 },
  };
  const overrun = compile({
    packet: overrunPacket, reviewId: "review-two-more-commits-gate", parent: second,
    findings: structuredClone(second.findings), invalidation: none,
    reviewAttempt: { round: 3, correctionCommits: 4, requestedMode: "full" },
    lane: { laneId: "overrun-lane", contextSha256: H("d"), evidenceSha256: H("e") },
  });
  assert.equal(overrun.course.status, "po-course-gate");
  assert.equal(validateCriticReviewHistory([first, second, overrun]).ok, true);
});

check("requires a parent for a course gate and accepts simultaneous exact 4/3 to 5/4 exhaustion", () => {
  assert.throws(() => compile({
    reviewId: "genesis-gate",
    reviewAttempt: { round: 5, correctionCommits: 0, requestedMode: "full" },
  }), /CRL-COURSE-GATE/u);
  const records = fourRoundHistory();
  const parent = records.at(-1);
  const packet = {
    ...packet1,
    packetId: "8".repeat(32),
    candidate: { base: parent.diff.base, ...structuredClone(parent.candidate) },
    diff: {
      ...packet1.diff,
      base: parent.diff.base,
      commit: parent.candidate.commit,
      sha256: parent.diff.sha256,
    },
    bindings: { requestSha256: H("4"), diffPathsSha256: H("5"), governanceSha256: H("6") },
  };
  const gate = compile({
    packet,
    reviewId: "simultaneous-course-gate",
    parent,
    findings: structuredClone(parent.findings),
    invalidation: none,
    reviewAttempt: { round: 5, correctionCommits: 4, requestedMode: "full" },
    lane: { laneId: "simultaneous-gate-lane", contextSha256: H("7"), evidenceSha256: H("8") },
  });
  assert.equal(gate.course.status, "po-course-gate");
  assert.equal(validateCriticReviewHistory([...records, gate]).ok, true);
});

check("release corrections bind the previous reviewed candidate, impact closure and finding scope", () => {
  const first = compile({
    coverage: completeCoverage(),
    verdict: findingsVerdict,
    findings: [findingOpen],
  });
  const firstScope = compileReleaseCriticReviewScope({
    parent: null,
    packet: packet1,
    mode: "broad-first",
    impactClosure: {
      changedPaths: [PATH],
      directConsequencePaths: [],
      integrationEdges: [EDGE],
    },
    findings: [{
      id: findingOpen.id,
      path: PATH,
      basis: "changed-line",
      evidenceSha256: findingOpen.evidenceSha256,
    }],
    invalidation: none,
  });
  assert.equal(validateReleaseCriticScopeAdmission(first, packet1, firstScope).ok, true);

  const newFinding = {
    id: "finding-2",
    priorFindingId: null,
    severity: "medium",
    status: "open",
    evidenceSha256: H("e"),
  };
  const fixed = { ...findingOpen, priorFindingId: findingOpen.id, status: "fixed", evidenceSha256: H("d") };
  const second = compile({
    packet: packet2,
    reviewId: "review-2-release",
    parent: first,
    coverage: completeCoverage(packet2),
    verdict: findingsVerdict,
    findings: [fixed, newFinding],
    correction: correction(),
    invalidation: none,
    reviewAttempt: deltaAttempt(2, 1),
  });
  const consequencePath = "plugins/pipeline-core/lib/dependent.mjs";
  const correctionScope = compileReleaseCriticReviewScope({
    parent: first,
    packet: packet2,
    mode: "correction",
    impactClosure: {
      changedPaths: [PATH],
      directConsequencePaths: [consequencePath],
      integrationEdges: [EDGE],
    },
    findings: [{
      id: newFinding.id,
      path: consequencePath,
      basis: "direct-consequence",
      evidenceSha256: newFinding.evidenceSha256,
    }],
    invalidation: none,
  });
  assert.equal(correctionScope.reviewedRange.base, first.candidate.commit);
  assert.deepEqual(correctionScope.nextLineageParent, second.candidate);
  assert.equal(validateReleaseCriticScopeAdmission(second, packet2, correctionScope).ok, true);
  assert.throws(() => compileReleaseCriticReviewScope({
    parent: first,
    packet: packet2,
    mode: "correction",
    impactClosure: {
      changedPaths: [PATH],
      directConsequencePaths: [],
      integrationEdges: [EDGE],
    },
    findings: [{
      id: "historical-finding",
      path: consequencePath,
      basis: "changed-line",
      evidenceSha256: H("f"),
    }],
    invalidation: none,
  }), /CRL-RELEASE-FINDING-OUTSIDE-DELTA/u);

  // Contract moved: a round-2 "full" attempt no longer compiles, so the broad record is the
  // retained historical shape (see historicalBroad), not a compiled one.
  const broad = historicalBroad(compile({
    packet: packet2,
    reviewId: "review-2-broad-release",
    parent: first,
    coverage: completeCoverage(packet2),
    verdict: noFindings,
    findings: [fixed],
    correction: correction(),
    invalidation: none,
    reviewAttempt: deltaAttempt(2, 1),
  }), explicitFull);
  const broadScope = compileReleaseCriticReviewScope({
    parent: first,
    packet: packet2,
    mode: "broad-correction",
    impactClosure: {
      changedPaths: [PATH],
      directConsequencePaths: [],
      integrationEdges: [EDGE],
    },
    findings: [],
    invalidation: explicitFull,
  });
  assert.equal(broadScope.invalidation.reason, "explicit-broad-review");
  assert.equal(validateReleaseCriticScopeAdmission(broad, packet2, broadScope).ok, true);
});

// PF-97 F1 (PO decision 2026-10-28): every legitimate file name character is allowed in a repository path.
const LEGITIMATE_PATHS = [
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
  "src/50%#done.ts",
];
const REFUSED_PATHS = [
  "src/a\nb.ts",
  "src/a.ts\n",
  "src/a\rb.ts",
  "src/a\u0000b.ts",
  "src/a\u0085b.ts",
  "src/a\u007fb.ts",
  "src/a\u009fb.ts",
  "src/a\u0001b.ts",
  "src/a\\b.ts",
  "/src/a.ts",
  "src//a.ts",
  "src/./a.ts",
  "src/../a.ts",
  "src/",
  "",
  ".",
  "..",
];
check("allows every legitimate file name character in a repository path and refuses controls, backslash and bad segments", () => {
  for (const path of LEGITIMATE_PATHS) assert.equal(safePath(path), true, JSON.stringify(path));
  for (const path of REFUSED_PATHS) assert.equal(safePath(path), false, JSON.stringify(path));
  assert.equal(safePath(`${"a/".repeat(255)}a`), true);
  assert.equal(safePath("a".repeat(513)), false);
  assert.equal(safePath("ü".repeat(257)), false);
  assert.equal(safePath(null), false);
});
check("compiles and validates a lineage record whose packet diff path carries brackets, parentheses and an at sign", () => {
  const paths = [
    "src/app/(app)/(auth)/anmelden/page.tsx",
    "src/app/@modal/(.)photo/page.tsx",
    "src/app/[slug]/page.tsx",
  ];
  const packet = Object.freeze({ ...packet1, diffPaths: paths });
  const record = compile({ packet });
  assert.deepEqual(record.diff.changedPaths, paths);
  assert.equal(validateCriticReviewLineage(record).ok, true);
  assert.equal(validateCriticLineagePacketAdmission(record, packet).ok, true);
  assert.throws(() => compile({ packet: Object.freeze({ ...packet1, diffPaths: ["src/a\nb.ts"] }) }), /CRL-COMPILE-SHAPE|CRL-V2-PACKET/u);
});

check("D190 step rule: a delta round may step the correction count by more than one and still chain; full mode, a falling count and a skipped round stay refused", () => {
  const records = fourRoundHistory();
  const next = (parent, packet, round, count, mode = "delta") => {
    const record = compile({
      packet,
      reviewId: `review-step-${round}-${count}`,
      parent,
      coverage: completeCoverage(packet),
      verdict: findingsVerdict,
      findings: [{ ...findingOpen, priorFindingId: findingOpen.id, evidenceSha256: H("a") }],
      correction: correction(packet),
      invalidation: none,
      reviewAttempt: deltaAttempt(round, count, packet),
      lane: { laneId: `critic-lane-step-${round}-${count}`, contextSha256: H("e"), evidenceSha256: H("d") },
    });
    return mode === "delta" ? record : historicalBroad(record, explicitFull);
  };
  const packet5 = {
    ...packet2,
    packetId: "7".repeat(32),
    candidate: { base: O("8"), commit: O("a"), tree: O("b") },
    diff: { ...packet2.diff, base: O("8"), commit: O("a"), sha256: H("9") },
    bindings: { requestSha256: H("a"), diffPathsSha256: H("b"), governanceSha256: H("c") },
  };
  const chained = (history) => ({
    lineage: validateCriticReviewHistory(history),
    economy: projectCriticReviewEconomy(history),
  });
  // (a) parent round 1 / count 0, child delta round 2 / count 7
  const a = [records[0], next(records[0], packet2, 2, 7)];
  assert.equal(a[1].course.correctionCommitCount, 7);
  assert.equal(chained(a).lineage.ok, true);
  assert.equal(chained(a).economy.ok, true);
  // (b) parent at the old limits (round 4 / count 3), child delta round 5 / count 11
  const b = [...records, next(records.at(-1), packet5, 5, 11)];
  assert.equal(chained(b).lineage.ok, true);
  assert.equal(chained(b).economy.ok, true);
  // (c) a full-mode child with a step larger than one is refused
  const c = [records[0], next(records[0], packet2, 2, 7, "full")];
  assert.equal(chained(c).economy.ok, false);
  // (d) a falling count and a skipped round are refused (at composition or in the chain)
  const refused = (build) => {
    let history;
    try { history = build(); } catch { return true; }
    const r = chained(history);
    return r.lineage.ok === false && r.economy.ok === false;
  };
  assert.equal(refused(() => [...records, next(records.at(-1), packet5, 5, 2)]), true);
  assert.equal(refused(() => [...records, next(records.at(-1), packet5, 6, 11)]), true);
});

check("PF-102 a diff round past round 2 needs no exception binding; malformed bindings and the round-1 delta rule stay refused", () => {
  const binding = (over = {}) => ({
    courseKey: H("a"), originalFeatureId: "feature-one", originalManifestSha256: H("b"),
    genesisCandidate: { base: O("1"), commit: O("2"), tree: O("3") },
    submissionSha256: H("c"), envelopeSha256: H("d"), criterionSha256: null, deltaRequestSha256: H("e"),
    deterministicEvidenceSha256: H("f"), courseSourceSha256: H("1"), courseDecisionSha256: H("2"), ...over,
  });
  const record = (round, over) => ({ course: { reviewRound: round }, courseBinding: binding(over), consumedResult: null, verdict: { status: "pending" } });
  // Before D190 every round past 2 demanded a digest criterion and answered CRL-V2-EXCEPTION-BINDING (Glossover round 3).
  for (const round of [2, 3, 4, 5, 9]) assert.equal(v2BindingCode(record(round)), null, `round ${round}`);
  assert.equal(v2BindingCode(record(3, { criterionSha256: H("9") })), null, "an accepted exception criterion is still allowed");
  assert.equal(v2BindingCode(record(3, { criterionSha256: "not-a-digest" })), "CRL-V2-COURSE-BINDING");
  assert.equal(v2BindingCode(record(1)), "CRL-V2-DELTA-BINDING", "round 1 must not carry a delta request");
  assert.equal(v2BindingCode(record(4, { deltaRequestSha256: null })), "CRL-V2-DELTA-BINDING", "a diff round must carry its delta request");
});

// Consumer finding 2026-10-30: a full round (D204 fallback) over the whole feature range changed 357 paths, and the
// 256 of identifier lists refused its lineage as CRL-V2-PACKET. Changed-path lists are bound by MAX_REVIEW_PATHS.
check("a full round over more than 256 changed paths compiles, validates and admits its packet; the path bound still holds", () => {
  const paths = Array.from({ length: 357 }, (_, index) => `src/module-${String(index).padStart(3, "0")}.ts`);
  const packet = Object.freeze({ ...packet1, diffPaths: paths });
  const record = compile({ packet });
  assert.equal(record.diff.changedPaths.length, 357);
  assert.equal(validateCriticReviewLineage(record).ok, true);
  assert.equal(validateCriticLineagePacketAdmission(record, packet).ok, true);
  const MAX_REVIEW_PATHS = lineageCore.MAX_REVIEW_PATHS;
  const schema = JSON.parse(readFileSync(new URL("../scripts/critic-review-lineage.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.$defs.pathSet.maxItems, MAX_REVIEW_PATHS, "the schema states the same bound as the validators");
  const over = Array.from({ length: MAX_REVIEW_PATHS + 1 }, (_, index) => `src/m${index}.ts`);
  assert.throws(() => compile({ packet: Object.freeze({ ...packet1, diffPaths: over }) }), /CRL-COMPILE-SHAPE|CRL-V2-PACKET/u);
});

assert.equal(passed, 21); // PO decision 2026-11-17 (AC-108) added one check
console.log(`${passed}/21 checks passed.`);

// N20 (consumer finding 2026-10-30, decision D206): every round of one session-mode course ran in the SAME hosting session, so
// laneId and contextSha256 (both read from result.session) were equal for every round and no follow-up round could register.
// The lane of a round now identifies that round's own Critic run: derived from the hosting session AND the round's packet.
// These cases carry their own counter, so the original 20-check assertion above stays exactly as it was.
let n20Passed = 0;
function n20Check(name, fn) {
  fn();
  n20Passed += 1;
  console.log(`PASS N20-${String(n20Passed).padStart(2, "0")} ${name}`);
}
const hostSession = Object.freeze({ id: "feature-held-review", freshContext: true, historyInherited: false, mayDelegate: false });
const packet3 = Object.freeze({
  packetId: "3".repeat(32),
  request: { projectId: "pipeline", taskId: "nova-a5-correction-2", trigger: "T1" },
  candidate: { base: O("4"), commit: O("6"), tree: O("7") },
  diff: { base: O("4"), commit: O("6"), path: ".git/review.diff", bytes: 3, sha256: H("9") },
  diffPaths: [PATH],
  bindings: { requestSha256: H("a"), diffPathsSha256: H("b"), governanceSha256: H("c") },
});
const roundLane = (packet, packetDigest, evidence) => ({
  ...lineageCore.sessionRoundLane({ session: hostSession, packetId: packet.packetId, packetDigest }),
  evidenceSha256: evidence,
});
const retained = { ...findingOpen, priorFindingId: findingOpen.id };
function sameSessionChain() {
  const first = compile({ coverage: completeCoverage(), verdict: findingsVerdict, findings: [findingOpen], lane: roundLane(packet1, H("1"), H("3")) });
  const second = compile({
    packet: packet2, reviewId: "review-2", parent: first, coverage: completeCoverage(packet2), verdict: findingsVerdict, findings: [retained],
    correction: correction(packet2), invalidation: none, reviewAttempt: deltaAttempt(2, 1, packet2), lane: roundLane(packet2, H("2"), H("4")),
  });
  return { first, second };
}

n20Check("N20 the lane of a session-mode round is derived from the hosting session and the round's packet, so two rounds of one session differ", () => {
  const lane1 = lineageCore.sessionRoundLane({ session: hostSession, packetId: packet1.packetId, packetDigest: H("1") });
  const lane2 = lineageCore.sessionRoundLane({ session: hostSession, packetId: packet2.packetId, packetDigest: H("2") });
  assert.notEqual(lane1.laneId, lane2.laneId);
  assert.notEqual(lane1.contextSha256, lane2.contextSha256);
  assert.deepEqual(lane1, lineageCore.sessionRoundLane({ session: hostSession, packetId: packet1.packetId, packetDigest: H("1") }), "pure and repeatable");
  assert.notEqual(lane1.laneId, lineageCore.sessionRoundLane({ session: hostSession, packetId: packet1.packetId, packetDigest: H("9") }).laneId, "the packet digest is part of the identity");
  assert.notEqual(lane1.laneId, lineageCore.sessionRoundLane({ session: { ...hostSession, id: "another-session" }, packetId: packet1.packetId, packetDigest: H("1") }).laneId, "the hosting session is part of the identity");
  assert.equal(lineageCore.identifier(lane1.laneId), true, "the derived lane id passes the lane id charset and length check");
  assert.equal(lineageCore.digest(lane1.contextSha256), true);
  assert.notEqual(lane1.laneId, hostSession.id, "differs from the legacy lane id (the session id)");
  assert.notEqual(lane1.contextSha256, sha256Canonical(hostSession), "differs from the legacy context digest");
  const longSession = { ...hostSession, id: "s".repeat(128) };
  assert.equal(lineageCore.identifier(lineageCore.sessionRoundLane({ session: longSession, packetId: packet1.packetId, packetDigest: H("1") }).laneId), true, "a long session id cannot overflow the lane id bound");
});

n20Check("N20 (anchor, unit level) rounds 1, 2 and 3 of one hosting session compile with their derived lanes and the history validates", () => {
  const { first, second } = sameSessionChain();
  assert.equal(validateCriticReviewHistory([first, second]).ok, true);
  const third = compile({
    packet: packet3, reviewId: "review-3", parent: second, coverage: completeCoverage(packet3), verdict: findingsVerdict, findings: [retained],
    correction: correction(packet3), invalidation: none, reviewAttempt: deltaAttempt(3, 2, packet3), lane: roundLane(packet3, H("3"), H("5")),
  });
  assert.deepEqual(validateCriticReviewHistory([first, second, third]), { ok: true, code: null, headSha256: third.recordSha256 });
  assert.equal(new Set([first, second, third].map((record) => record.lane.laneId)).size, 3);
});

n20Check("N20 a registered round with the legacy lane (session id, digest of the session) stays valid as the parent of a derived round", () => {
  const first = compile({ coverage: completeCoverage(), verdict: findingsVerdict, findings: [findingOpen], lane: { laneId: hostSession.id, contextSha256: sha256Canonical(hostSession), evidenceSha256: H("3") } });
  const second = compile({
    packet: packet2, reviewId: "review-2", parent: first, coverage: completeCoverage(packet2), verdict: findingsVerdict, findings: [retained],
    correction: correction(packet2), invalidation: none, reviewAttempt: deltaAttempt(2, 1, packet2), lane: roundLane(packet2, H("2"), H("4")),
  });
  assert.equal(validateCriticReviewHistory([first, second]).ok, true);
});

n20Check("N20 a forged round whose lane equals its parent's is still refused, and the refusal names the lane conditions", () => {
  const { first } = sameSessionChain();
  assert.throws(() => compile({
    packet: packet2, reviewId: "review-2-forged", parent: first, coverage: completeCoverage(packet2), verdict: findingsVerdict, findings: [retained],
    correction: correction(packet2), invalidation: none, reviewAttempt: deltaAttempt(2, 1, packet2),
    lane: { laneId: first.lane.laneId, contextSha256: first.lane.contextSha256, evidenceSha256: H("4") },
  }), /CRL-HISTORY-CHAIN:lane-id-equal,context-equal/u);
});

n20Check("N20 CRL-HISTORY-CHAIN names the one condition that failed, each pinned once", () => {
  const { first, second } = sameSessionChain();
  const variant = (mutate) => { const copy = structuredClone(second); mutate(copy); return lineageCore.transitionCode(first, copy); };
  assert.equal(lineageCore.transitionCode(first, second), null);
  assert.equal(variant((r) => { r.parentReviewId = "review-other"; }), "CRL-HISTORY-CHAIN:parent-review-id");
  assert.equal(variant((r) => { r.previousSha256 = H("0"); }), "CRL-HISTORY-CHAIN:previous-sha256");
  assert.equal(variant((r) => { r.reviewId = first.reviewId; }), "CRL-HISTORY-CHAIN:review-id-repeated");
  assert.equal(variant((r) => { r.lane.freshFromReviewId = "review-other"; }), "CRL-HISTORY-CHAIN:fresh-from");
  assert.equal(variant((r) => { r.lane.laneId = first.lane.laneId; }), "CRL-HISTORY-CHAIN:lane-id-equal");
  assert.equal(variant((r) => { r.lane.contextSha256 = first.lane.contextSha256; }), "CRL-HISTORY-CHAIN:context-equal");
  assert.equal(variant((r) => { r.lane.laneId = first.lane.laneId; r.lane.contextSha256 = first.lane.contextSha256; }), "CRL-HISTORY-CHAIN:lane-id-equal,context-equal");
});
console.log(`${n20Passed}/5 N20 checks passed.`);

// C27: lane origin is optional and closed to the one caller-authored label.
{
  const first = compile({ coverage: completeCoverage(), verdict: findingsVerdict, findings: [findingOpen] });
  const relabel = (origin) => {
    const copy = structuredClone(first);
    copy.lane.origin = origin;
    const { recordSha256: _previous, ...core } = copy;
    copy.recordSha256 = sha256Canonical(core);
    return lineageCore.validateCriticReviewLineage(copy);
  };
  assert.equal(lineageCore.validateCriticReviewLineage(first).ok, true);
  assert.equal(relabel("caller-authored-fallback").ok, true);
  assert.equal(relabel("host-isolated").ok, false);
  console.log("PASS C27 lane origin");
}

// C29 (Claude greenfield run 3, L1): an earlier blocker/major marked fixed by a passing round that changed only the Spec text, evidence or administration is lapsed.
{
  const { isCorrectionPath, isEvidencePath } = await import("./close-commit-split.mjs");
  const { lapsedCriticFindings, lapsedFindingSettled, lapsedFindingsRepair, readLapsedCriticFindings } = await import("./critic-lapsed-findings.mjs");
  const feature = "feature-abc";
  for (const path of ["src/app.js", "tests/app.test.js", "docs/guide.md", "package.json"]) assert.equal(isCorrectionPath(path, feature), !isEvidencePath(path, feature), path);
  assert.equal(isCorrectionPath("src/app.js", feature), true);
  for (const path of [`specs/${feature}/spec.md`, `specs/${feature}/design/unit.json`, `specs/${feature}/evidence/x.json`, "audit-bundles/x/README.md", ""]) {
    assert.equal(isCorrectionPath(path, feature), false, path);
  }
  const origin = "a".repeat(32);
  const id = (n) => `CRF-${origin}-${n}`;
  const round = (reviewId, status, changedPaths, findings) => ({ reviewId, verdict: { status }, diff: { changedPaths }, findings });
  const raws = ["major", "blocker", "minor"].map((severity) => ({ gap: `gap ${severity}`, risk: "r", severity, evidence: "src/app.js:1", spec_ref: "AC-1" }));
  const { projectConsumedCriticFindings } = await import("./critic-verify-lifecycle.mjs");
  const r1 = round("r1", "findings", ["src/app.js"], projectConsumedCriticFindings({ packetId: origin, findings: raws }).map((f) => ({ ...f })));
  const [e1, e2] = r1.findings.map((f) => f.evidenceSha256);
  const fixedAll = (reviewId, changedPaths, status = "no-findings") => round(reviewId, status, changedPaths, r1.findings.map((f) => ({ ...f, priorFindingId: f.id, status: "fixed" })));
  // The Claude run's shape: round 2 changed only the Spec and passed; both earlier findings read as fixed.
  const specOnly = lapsedCriticFindings({ history: [r1, fixedAll("r2", [`specs/${feature}/spec.md`])], featureId: feature });
  assert.deepEqual(specOnly.map((f) => [f.findingId, f.severity, f.originPacketId, f.reviewId, f.state, f.evidenceSha256]), [[id(1), "major", origin, "r2", "marked-fixed-without-code", e1], [id(2), "blocker", origin, "r2", "marked-fixed-without-code", e2]], "a minor never lapses");
  // ADR-0095: an applied Spec addendum naming the finding is its sanctioned correction.
  assert.deepEqual(lapsedCriticFindings({ history: [r1, fixedAll("r2", [`specs/${feature}/spec.md`])], featureId: feature, dispositioned: [id(1)] }).map((f) => f.findingId), [id(2)]);
  // A later round that failed only on its own minor (accepted by the PO) still carries the earlier major open: it is named too.
  const carriedOpen = round("r2", "findings", ["src/app.js"], [...r1.findings.map((f) => ({ ...f, priorFindingId: f.id })), { id: `CRF-${"b".repeat(32)}-1`, priorFindingId: null, severity: "medium", status: "open", evidenceSha256: H("4") }]);
  assert.deepEqual(lapsedCriticFindings({ history: [r1, carriedOpen], featureId: feature }).map((f) => [f.findingId, f.state]), [[id(1), "still-open"], [id(2), "still-open"]], "the round's own minor is its own acceptance's business");
  assert.deepEqual(lapsedCriticFindings({ history: [r1, fixedAll("r2", ["src/app.js"])], featureId: feature }), [], "a passing round over code corrects");
  assert.deepEqual(lapsedCriticFindings({ history: [r1, fixedAll("r2", ["config/app.yaml"])], featureId: feature }), [], "a product configuration change is a correction (PO tile: not only evidence/administration)");
  assert.equal(lapsedCriticFindings({ history: [r1, fixedAll("r2", ["docs/guide.md"])], featureId: feature }).length, isEvidencePath("docs/guide.md", feature) ? 2 : 0, "docs follow the shared administration/documentation set");
  const r2 = fixedAll("r2", [`specs/${feature}/evidence/x.json`]);
  const r3 = round("r3", "no-findings", ["tests/app.test.js"], r2.findings.map((f) => structuredClone(f)));
  assert.deepEqual(lapsedCriticFindings({ history: [r1, r2, r3], featureId: feature }), [], "a later reviewed code round counts");
  const failed = round("r3", "failed", ["src/app.js"], r2.findings.map((f) => structuredClone(f)));
  assert.equal(lapsedCriticFindings({ history: [r1, r2, failed], featureId: feature }).length, 2, "a failed round reviewed nothing");
  assert.deepEqual(lapsedCriticFindings({ history: [r1], featureId: feature }), []);
  // Settling: only a major, only with the reason class, only for its own raw finding, only when the record verifies.
  // The residual acceptance hashes the raw finding with another canonical form than the lineage, so the join goes through the raw finding.
  const { residualFindingId } = await import("./review-admission-read.mjs");
  const [majorId, blockerId] = raws.map((raw) => residualFindingId(raw));
  assert.notEqual(majorId, e1, "the two digests differ; a direct comparison would never settle anything");
  const [major, blocker] = specOnly;
  const rawFn = () => raws;
  const loadWith = (residualAcceptance, authorized = true) => () => (residualAcceptance === null ? null : { residualAcceptance, verifyResidualAcceptanceFn: () => ({ authorized, mode: "signature" }) });
  const reason = "uncorrectable-past-authorship";
  const settle = (finding, acceptance, extra = {}) => lapsedFindingSettled(finding, { gitCommonDir: "/x", readRawFindingsFn: rawFn, loadFn: loadWith(acceptance, extra.authorized ?? true), ...(extra.readRawFindingsFn ? { readRawFindingsFn: extra.readRawFindingsFn } : {}) });
  assert.equal(settle(major, { reasonClass: reason, findings: [{ id: majorId, severity: "major" }] }), true);
  assert.equal(settle(major, { reasonClass: reason, findings: [{ id: majorId, severity: "major" }] }, { authorized: false }), false, "an acceptance that does not verify settles nothing");
  assert.equal(settle(major, { findings: [{ id: majorId, severity: "major" }] }), false, "the reason class is needed");
  assert.equal(settle(major, { reasonClass: reason, findings: [{ id: e1, severity: "major" }] }), false, "the lineage digest is not the residual id");
  assert.equal(settle(major, null), false);
  assert.equal(settle(major, { reasonClass: reason, findings: [{ id: majorId, severity: "major" }] }, { readRawFindingsFn: () => [raws[2]] }), false, "a raw finding whose digest is not the lineage's settles nothing");
  assert.equal(settle(blocker, { reasonClass: reason, findings: [{ id: blockerId, severity: "blocker" }] }), false, "a blocker is never settled");
  const read = readLapsedCriticFindings({ repoRoot: "/x", featureId: feature, candidateCommit: O("2"), gitCommonDir: "/x",
    resolveFn: () => ({ history: [r1, fixedAll("r2", [`specs/${feature}/spec.md`])] }), dispositionedFn: () => [], readRawFindingsFn: rawFn,
    loadFn: loadWith({ reasonClass: reason, findings: [{ id: majorId, severity: "major" }] }) });
  assert.equal(read.status, "open"); assert.deepEqual(read.open.map((f) => f.findingId), [id(2)]); assert.deepEqual(read.settled.map((f) => f.findingId), [id(1)]);
  const unreadable = readLapsedCriticFindings({ repoRoot: "/x", featureId: feature, candidateCommit: O("2"), gitCommonDir: "/x", resolveFn: () => { throw new Error("CCA-HISTORY"); } });
  assert.equal(unreadable.status, "unavailable"); assert.deepEqual(unreadable.open, []);
  // ADR-0111 (C34-G3, Codex greenfield): when the latest reviewed round's own open findings are completely covered by a verified PO
  // residual acceptance, carried earlier findings resolve once a reviewed round after their origin round changed a product correction
  // path -- and stay still-open when no reviewed code round ran after their origin round or when the latest round is not accepted.
  const minorOnlyR2 = round("r2", "findings", ["src/app.js"], [
    { ...r1.findings[0], priorFindingId: r1.findings[0].id, status: "open" },
    { id: `CRF-${"b".repeat(32)}-1`, priorFindingId: null, severity: "medium", status: "open", evidenceSha256: H("4") },
  ]);
  assert.deepEqual(lapsedCriticFindings({ history: [r1, minorOnlyR2], featureId: feature, latestAccepted: false }).map((f) => [f.findingId, f.state]),
    [[id(1), "still-open"]], "without a verified residual acceptance of round 2, round 1's major stays still-open");
  assert.deepEqual(lapsedCriticFindings({ history: [r1, minorOnlyR2], featureId: feature, latestAccepted: true }), [],
    "ADR-0111: code fix reviewed in round 2 + verified PO residual acceptance of round 2's minor resolves round 1's carried major");
  const specOnlyR2Open = round("r2", "findings", [`specs/${feature}/spec.md`], minorOnlyR2.findings);
  assert.deepEqual(lapsedCriticFindings({ history: [r1, specOnlyR2Open], featureId: feature, latestAccepted: true }).map((f) => [f.findingId, f.state]),
    [[id(1), "still-open"]], "ADR-0111 negative: without a reviewed product correction path, accepting round 2's minor never resolves round 1's major");
  // Multi-round course (4 rounds, as in the Codex greenfield): rounds 1-3 each raise a major, later rounds review product corrections, round 4 fails only on a minor accepted by the PO.
  const p2 = "c".repeat(32), p3 = "d".repeat(32), p4 = "e".repeat(32);
  const m1 = { id: `CRF-${origin}-1`, priorFindingId: null, severity: "high", status: "open", evidenceSha256: e1 };
  const m2 = { id: `CRF-${p2}-1`, priorFindingId: null, severity: "high", status: "open", evidenceSha256: H("5") };
  const m3 = { id: `CRF-${p3}-1`, priorFindingId: null, severity: "high", status: "open", evidenceSha256: H("6") };
  const carry = (f) => ({ ...f, priorFindingId: f.id, status: "open" });
  const fourRoundHistory = [
    { ...round("r1", "findings", ["src/a.js"], [m1]), request: { packetId: origin }, candidate: { commit: O("1") } },
    { ...round("r2", "findings", ["src/a.js"], [carry(m1), m2]), request: { packetId: p2 }, candidate: { commit: O("2") } },
    { ...round("r3", "findings", ["src/b.js"], [carry(m1), carry(m2), m3]), request: { packetId: p3 }, candidate: { commit: O("3") } },
    { ...round("r4", "findings", ["src/c.js"], [carry(m1), carry(m2), carry(m3), { id: `CRF-${p4}-1`, priorFindingId: null, severity: "medium", status: "open", evidenceSha256: H("7") }]), request: { packetId: p4 }, candidate: { commit: O("4") } },
  ];
  const preAcceptFour = readLapsedCriticFindings({ repoRoot: "/x", featureId: feature, candidateCommit: O("4"), gitCommonDir: "/x",
    resolveFn: () => ({ history: fourRoundHistory }), dispositionedFn: () => [], latestAcceptedFn: () => false });
  assert.equal(preAcceptFour.open.length, 3);
  assert.deepEqual(preAcceptFour.pendingTerminalAcceptance, [m1.id, m2.id, m3.id]);
  assert.equal(preAcceptFour.latestPacketId, p4);
  const autoRepair = lapsedFindingsRepair({ open: preAcceptFour.open, pendingTerminalAcceptance: preAcceptFour.pendingTerminalAcceptance, latestPacketId: preAcceptFour.latestPacketId });
  assert.match(autoRepair, new RegExp(`--critic-packet ${p4}`, "u"));
  assert.match(autoRepair, /resolve automatically under ADR-0111/u);
  assert.doesNotMatch(autoRepair, new RegExp(`--critic-packet ${origin} --reason-class uncorrectable-past-authorship`, "u"));
  const clearedFour = readLapsedCriticFindings({ repoRoot: "/x", featureId: feature, candidateCommit: O("4"), gitCommonDir: "/x",
    resolveFn: () => ({ history: fourRoundHistory }), dispositionedFn: () => [], latestAcceptedFn: (last) => last.request.packetId === p4 });
  assert.equal(clearedFour.status, "clear"); assert.deepEqual(clearedFour.open, []);
  assert.equal(clearedFour.pendingTerminalAcceptance, undefined);
  console.log("PASS C29 L1 lapsed findings");
}

// C66 TF1B (AC-175, existing accepted criterion; PO decision 2026-11-25): a split round that finalized partly records its unreviewed entries; the course keeps the close refused (the lapsed-findings
// reader answers `open`, which close-coordinator critic-standing turns into earlier-findings-open) until a LATER round that passed carries every path of the entry in its delta scope.
{
  const { readLapsedCriticFindings, lapsedFindingsRepair, describeLapsedFinding } = await import("./critic-lapsed-findings.mjs");
  const feature = "feature-abc";
  const [p1, p2, p3] = ["1", "2", "3"].map((char) => char.repeat(32));
  const record = (reviewId, packetId, status = "findings", changedPaths = ["src/a.js"]) => ({ reviewId, request: { packetId }, verdict: { status }, diff: { changedPaths }, findings: [], candidate: { commit: O("1") } });
  const entryC = { entryId: "c", paths: ["src/c.mjs", "src/c2.mjs"] };
  // The per-packet state the reader takes: what the round recorded as unreviewed, the unreviewed paths its own delta scope carried, and whether it passed.
  const states = (table) => ({ readRoundFn: ({ packetId }) => table[packetId] ?? { unreviewedEntries: [], deltaUnreviewedPaths: [], passed: false } });
  const lapsed = (history, table, extra = {}) => readLapsedCriticFindings({ repoRoot: "/x", featureId: feature, candidateCommit: O("2"), gitCommonDir: "/x", resolveFn: () => ({ history }), dispositionedFn: () => [], ...states(table), ...extra });
  const partial = { [p1]: { unreviewedEntries: [entryC], deltaUnreviewedPaths: [], passed: false } };
  // The partial round alone: the entry is open, in the shape the close names.
  const alone = lapsed([record("r1", p1)], partial);
  assert.equal(alone.status, "open");
  assert.deepEqual(alone.open.map((item) => [item.state, item.entryId, item.originPacketId, item.paths]), [["unreviewed-entry", "c", p1, entryC.paths]]);
  assert.match(describeLapsedFinding(alone.open[0]), /unreviewed/u);
  // A later round that passed and whose delta scope carries every path of the entry closes it.
  assert.equal(lapsed([record("r1", p1), record("r2", p2, "no-findings")], { ...partial, [p2]: { unreviewedEntries: [], deltaUnreviewedPaths: ["src/c.mjs", "src/c2.mjs", "src/z.mjs"], passed: true } }).status, "clear");
  // A later passing round that did not look at the entry, or at only part of it, does not.
  assert.equal(lapsed([record("r1", p1), record("r2", p2, "no-findings")], { ...partial, [p2]: { unreviewedEntries: [], deltaUnreviewedPaths: [], passed: true } }).status, "open", "a passing round that never saw the entry");
  assert.equal(lapsed([record("r1", p1), record("r2", p2, "no-findings")], { ...partial, [p2]: { unreviewedEntries: [], deltaUnreviewedPaths: ["src/c.mjs"], passed: true } }).status, "open", "part of the entry's paths");
  // A round that carried the entry but did not pass covers nothing yet; the entry closes with the first passing round at or after the round that carried it.
  assert.equal(lapsed([record("r1", p1), record("r2", p2)], { ...partial, [p2]: { unreviewedEntries: [], deltaUnreviewedPaths: entryC.paths, passed: false } }).status, "open", "the covering round failed");
  assert.equal(lapsed([record("r1", p1), record("r2", p2), record("r3", p3, "no-findings")], { ...partial, [p2]: { unreviewedEntries: [], deltaUnreviewedPaths: entryC.paths, passed: false }, [p3]: { unreviewedEntries: [], deltaUnreviewedPaths: [], passed: true } }).status, "clear", "reviewed in round 2, corrected and passed in round 3");
  assert.equal(lapsed([record("r1", p1), record("r2", p2, "no-findings"), record("r3", p3, "no-findings")], { ...partial, [p2]: { unreviewedEntries: [], deltaUnreviewedPaths: [], passed: true }, [p3]: { unreviewedEntries: [], deltaUnreviewedPaths: entryC.paths, passed: true } }).status, "clear", "a later round covered it");
  // A PO residual acceptance of the partial round (ADR-0111) never covers an unreviewed entry.
  assert.equal(lapsed([record("r1", p1)], partial, { latestAcceptedFn: () => true }).status, "open", "an accepted partial round still has its unreviewed entry");
  assert.equal(lapsed([record("r1", p1), record("r2", p2)], { ...partial, [p2]: { unreviewedEntries: [], deltaUnreviewedPaths: [], passed: false } }, { latestAcceptedFn: () => true }).status, "open");
  // A course without any unreviewed entry, an unreadable packet state and a record without a packet id read exactly as before.
  assert.equal(lapsed([record("r1", p1), record("r2", p2, "no-findings")], {}).status, "clear");
  assert.equal(lapsed([record("r1", p1)], {}, { readRoundFn: () => { throw new Error("unreadable"); } }).status, "clear");
  assert.equal(lapsed([{ ...record("r1", p1), request: {} }], partial).status, "clear");
  // The repair names the delta round and says what an acceptance does not cover; it offers no residual acceptance for the entry.
  const repair = lapsedFindingsRepair({ open: alone.open });
  assert.match(repair, /never reviewed/u); assert.match(repair, /delta round/u); assert.match(repair, /--add-delta-request/u); assert.match(repair, /entr(y|ies) c\b/u);
  assert.doesNotMatch(repair, /approve-residual-acceptance --by <name> --critic-packet/u, "no acceptance command is offered for an unreviewed entry");
  console.log("PASS C66 TF1B unreviewed entries keep the close refused");
}
