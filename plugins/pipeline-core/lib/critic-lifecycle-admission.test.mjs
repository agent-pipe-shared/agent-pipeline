// SPDX-License-Identifier: SUL-1.0
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CRITIC_LIFECYCLE_ADMISSION_SCHEMA,
  criticLifecycleDigest,
  evaluateCriticLifecycleAdmission,
} from "./critic-lifecycle-admission.mjs";
import { readBoundConsumedCriticReceipt } from "./review-admission-read.mjs";
import { validateSessionCriticReceipt } from "./session-critic-finalizer-read.mjs";
import { sessionCriticReceiptForResult } from "./critic-session-result.mjs";
import { readPrivateApprovals, writeCriticalApproval } from "./critical-action-authorization.mjs";

const candidate = {
  commit: "a".repeat(40), tree: "b".repeat(40), diffSha256: "c".repeat(64), changedContent: true,
};
const baseReceipt = (overrides = {}) => ({
  schema: "pipeline.session-critic-receipt.v1", packetId: "d".repeat(32), packetDigest: "e".repeat(64),
  session: { id: "critic-session-1", freshContext: true, historyInherited: false, mayDelegate: false },
  candidate: { base: "f".repeat(40), commit: candidate.commit, tree: candidate.tree },
  reviewRange: { base: "f".repeat(40), commit: candidate.commit, diffSha256: candidate.diffSha256 },
  rulesetSha: "1".repeat(40), assurance: "functional-equivalent-read-only; OS isolation not asserted",
  verdictSha256: "2".repeat(64), findingCount: 0, reviewPass: true, ...overrides,
});
const receiptForCandidate = (current) => baseReceipt({
  candidate: { base: "f".repeat(40), commit: current.commit, tree: current.tree },
  reviewRange: { base: "f".repeat(40), commit: current.commit, diffSha256: current.diffSha256 },
});
const verifyReceiptForCandidate = (current, overrides = {}) => ({
  schema: "pipeline.verify-evidence.v0", project: "test", command: "node --test",
  commit: current.commit, tree: current.tree, candidate: { commit: current.commit, tree: current.tree },
  startedAt: "2026-09-19T00:00:00.000Z", finishedAt: "2026-09-19T00:00:01.000Z",
  steps: [], verifyRun: {}, selection: {}, coverage: "project-calibrated", exitCode: 0, ...overrides,
});
const packet = ({ receipt = null, priorCritic = null, verify = null, current = candidate } = {}) => ({
  candidate: current,
  critic: { receipt: receipt ?? receiptForCandidate(current), receiptSha256: criticLifecycleDigest(receipt ?? receiptForCandidate(current)) },
  priorCritic,
  verify: verify ?? (() => { const result = verifyReceiptForCandidate(current); return { receipt: result, receiptSha256: criticLifecycleDigest(result) }; })(),
});

test("requires a fresh content-bound Critic before final Verify admission", () => {
  const missing = packet(); missing.critic = null;
  assert.equal(evaluateCriticLifecycleAdmission(missing).code, "critic-required-before-verify");
  assert.equal(evaluateCriticLifecycleAdmission(packet()).ok, true);
});

test("fails closed for a current failed Critic even when a Verify receipt is green", () => {
  const failed = receiptForCandidate(candidate);
  failed.reviewPass = false;
  failed.findingCount = 1;
  assert.equal(evaluateCriticLifecycleAdmission(packet({ receipt: failed })).code, "critic-findings-unresolved");
});

test("validates actual session receipt shape and digest", () => {
  const invalid = packet({ receipt: { schema: "pipeline.critic-diagnostic.v1" } });
  assert.equal(evaluateCriticLifecycleAdmission(invalid).code, "critic-receipt-invalid");
  const tampered = packet(); tampered.critic.receiptSha256 = "4".repeat(64);
  assert.equal(evaluateCriticLifecycleAdmission(tampered).code, "critic-receipt-digest-mismatch");
});

test("rejects stale candidate and diff receipts", () => {
  const stale = packet(); stale.critic.receipt.candidate.commit = "5".repeat(40);
  stale.critic.receipt.reviewRange.commit = "5".repeat(40);
  stale.critic.receiptSha256 = criticLifecycleDigest(stale.critic.receipt);
  assert.equal(evaluateCriticLifecycleAdmission(stale).code, "critic-receipt-stale");
  const diff = packet(); diff.critic.receipt.reviewRange.diffSha256 = "6".repeat(64);
  diff.critic.receiptSha256 = criticLifecycleDigest(diff.critic.receipt);
  assert.equal(evaluateCriticLifecycleAdmission(diff).code, "critic-receipt-stale");
});

test("failed Critic requires a correction diff re-review", () => {
  const failed = baseReceipt({ reviewPass: false, findingCount: 1 });
  const same = packet({ priorCritic: { receipt: failed, receiptSha256: criticLifecycleDigest(failed) } });
  assert.equal(evaluateCriticLifecycleAdmission(same).code, "correction-review-required");
  const correction = "7".repeat(40);
  const correctedCandidate = { ...candidate, commit: correction, tree: "8".repeat(40), diffSha256: "9".repeat(64) };
  const correctedReceipt = { ...baseReceipt(), candidate: { base: "f".repeat(40), commit: correctedCandidate.commit, tree: correctedCandidate.tree }, reviewRange: { base: "f".repeat(40), commit: correctedCandidate.commit, diffSha256: correctedCandidate.diffSha256 } };
  const accepted = packet({ current: correctedCandidate, receipt: correctedReceipt, priorCritic: { receipt: failed, receiptSha256: criticLifecycleDigest(failed) } });
  assert.equal(evaluateCriticLifecycleAdmission(accepted).ok, true);
});

test("requires a real digest-bound Verify receipt, never caller supplied status", () => {
  const forged = packet();
  forged.verify = { status: "passed", candidate: { ...candidate }, receiptSha256: "3".repeat(64) };
  assert.equal(evaluateCriticLifecycleAdmission(forged).code, "verify-receipt-required");
  const tampered = packet(); tampered.verify.receiptSha256 = "3".repeat(64);
  assert.equal(evaluateCriticLifecycleAdmission(tampered).code, "verify-receipt-required");
  const stale = packet(); stale.verify.receipt.candidate.commit = "4".repeat(40);
  stale.verify.receiptSha256 = criticLifecycleDigest(stale.verify.receipt);
  assert.equal(evaluateCriticLifecycleAdmission(stale).code, "verify-receipt-stale");
});

test("unchanged non-content candidate still requires final Verify but not Critic", () => {
  const unchanged = { ...candidate, changedContent: false };
  const input = packet({ current: unchanged });
  input.critic = null;
  assert.equal(evaluateCriticLifecycleAdmission(input).code, "admitted-no-content-change");
});

test("digest helper is deterministic", () => {
  assert.equal(criticLifecycleDigest({ schema: CRITIC_LIFECYCLE_ADMISSION_SCHEMA }), criticLifecycleDigest({ schema: CRITIC_LIFECYCLE_ADMISSION_SCHEMA }));
});

// ---------------------------------------------------------------------------------------------------------------------------------
// C33A-CPE-2 (AC-108; ADR draft "a Critic round or a split entry may be skipped by a PO exception", Decisions 1 to 4 and 4a).
// The cases are written from the ADR, not from the code: a PO exception receipt is the session receipt with ONE optional `poException`
// fragment, the independence value `po-exception` (never fresh, history inherited) and a bound approval; it is never a Critic pass.
// ---------------------------------------------------------------------------------------------------------------------------------
const poLoad = () => import("./critic-po-exception.mjs");
const shaHex = (value) => createHash("sha256").update(value).digest("hex");
const NOW = new Date("2026-11-21T10:00:00.000Z");
const FEATURE = "alfred-epic";
const BASE = "f".repeat(40);
const PACKET = "d".repeat(32);
const SPLIT = "5".repeat(64);
const FINDINGS = [
  { severity: "major", title: "The skipped entry already has a readable verdict with a major", source: "entry core, return 2" },
  { severity: "minor", title: "A naming nit in the skipped entry", source: "entry core, return 2" },
];
const specFor = (overrides = {}) => ({
  featureId: FEATURE, packetId: PACKET, base: BASE, candidate: { commit: candidate.commit, tree: candidate.tree }, scope: { kind: "round" },
  reason: "Two full Critic runs cost too much; the PO accepts the risk of this skipped round.", openFindings: FINDINGS,
  expiresAt: "2026-11-22T10:00:00.000Z", ...overrides,
});
const ENTRIES_SCOPE = { kind: "entries", entries: ["core"], splitSha256: SPLIT };
const without = (value, key) => { const copy = { ...value }; delete copy[key]; return copy; };
const literalFragment = (overrides = {}) => ({
  approvalSha256: "7".repeat(64), requestSha256: "8".repeat(64), mode: "chat-attributed-unattested",
  reason: "The PO accepts this skipped round for cost.", scope: { kind: "round" }, openFindings: [{ severity: "minor", title: "a title", source: "a source" }], ...overrides,
});
const literalPoReceipt = (overrides = {}) => baseReceipt({
  session: { id: "po-exception-0123456789abcdef", freshContext: false, historyInherited: true, mayDelegate: false },
  independence: "po-exception", poException: literalFragment(), verdictSha256: "8".repeat(64), findingCount: 1, reviewPass: true, ...overrides,
});
const keys = generateKeyPairSync("ed25519");
const PUBLIC_PEM = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const proofFor = (request) => ({
  schema: "pipeline.po-approval-proof.v1", intentSha256: request.intentSha256, keyReference: "po-test-key", publicKey: PUBLIC_PEM,
  signatureBase64: sign(null, Buffer.from(request.intentSha256, "utf8"), keys.privateKey).toString("base64"),
});
const ANCHORS = [{ keyReference: "po-test-key", publicKeySha256: shaHex(PUBLIC_PEM) }];
async function clearedChat(overrides = {}, clearOverrides = {}) {
  const po = await poLoad();
  const built = po.createCriticPoExceptionRequest(specFor(overrides));
  assert.equal(built.ok, true, JSON.stringify(built));
  const cleared = po.clearCriticPoException({ request: built.request, mode: "chat", by: null, now: NOW, ...clearOverrides });
  assert.equal(cleared.ok, true, JSON.stringify(cleared));
  return { po, request: built.request, approval: cleared.approval };
}
function poReceiptFor({ po, request, approval }, overrides = {}) {
  const fragment = po.poExceptionFragmentFor({ request, approval });
  return baseReceipt({
    session: { id: po.criticPoExceptionSessionId(request.intentSha256), freshContext: false, historyInherited: true, mayDelegate: false },
    independence: "po-exception", poException: fragment, verdictSha256: po.criticPoExceptionRequestSha256(request),
    findingCount: fragment.openFindings.length, reviewPass: true, ...overrides,
  });
}

test("a receipt with the optional poException fragment, the po-exception independence and its own flags is a valid session receipt", () => {
  assert.doesNotThrow(() => validateSessionCriticReceipt(literalPoReceipt()));
  assert.doesNotThrow(() => validateSessionCriticReceipt(literalPoReceipt({ poException: literalFragment({ mode: "signature", scope: { kind: "entries", entries: ["core", "util"], splitSha256: SPLIT } }), reviewPass: false })));
});

test("the fragment and the po-exception independence are admitted only together, with their own flags, and the key sets stay closed", () => {
  assert.throws(() => validateSessionCriticReceipt(without(literalPoReceipt(), "independence")), { code: "SCF-RECEIPT" });
  assert.throws(() => validateSessionCriticReceipt(without(literalPoReceipt(), "poException")), { code: "SCF-RECEIPT" });
  assert.throws(() => validateSessionCriticReceipt(literalPoReceipt({ independence: "source-issued-origin" })), { code: "SCF-RECEIPT" });
  assert.throws(() => validateSessionCriticReceipt(literalPoReceipt({ session: { id: "po-exception-0123456789abcdef", freshContext: true, historyInherited: false, mayDelegate: false } })), { code: "SCF-RECEIPT" });
  assert.throws(() => validateSessionCriticReceipt(literalPoReceipt({ session: { id: "critic-session-1", freshContext: false, historyInherited: true, mayDelegate: false } })), { code: "SCF-RECEIPT" });
  assert.throws(() => validateSessionCriticReceipt(literalPoReceipt({ unknownKey: true })), { code: "SCF-RECEIPT" });
  assert.throws(() => validateSessionCriticReceipt(literalPoReceipt({ poException: literalFragment({ extra: 1 }) })), { code: "SCF-RECEIPT" });
  assert.throws(() => validateSessionCriticReceipt(literalPoReceipt({ poException: literalFragment({ openFindings: [{ severity: "blocker", title: "t", source: "s" }] }) })), { code: "SCF-RECEIPT" });
  assert.throws(() => validateSessionCriticReceipt(literalPoReceipt({ poException: literalFragment({ mode: "agent" }) })), { code: "SCF-RECEIPT" });
  assert.throws(() => validateSessionCriticReceipt(literalPoReceipt({ reviewPass: false })), { code: "SCF-RECEIPT" }, "a round exception is graded PASS: a round receipt that fails is no round exception");
});

test("a po-exception receipt is admitted for its own candidate and is never labelled a Critic pass", () => {
  const receipt = literalPoReceipt();
  const admitted = evaluateCriticLifecycleAdmission(packet({ receipt }));
  assert.equal(admitted.ok, true);
  assert.equal(admitted.code, "admitted-po-exception");
  assert.equal(admitted.basis, "po-exception");
  assert.notEqual(admitted.code, "admitted");
  assert.equal(evaluateCriticLifecycleAdmission(packet()).code, "admitted", "a plain Critic pass keeps its code");
  assert.equal(Object.hasOwn(evaluateCriticLifecycleAdmission(packet()), "basis"), false);
});

test("the next round after a po-exception receipt is a correction-diff round from this candidate", () => {
  const exception = literalPoReceipt();
  // The exception covers its own candidate only: the corrected candidate needs a Critic round of its own, and a po-exception receipt does not stand in for it.
  const corrected = { ...candidate, commit: "7".repeat(40), tree: "8".repeat(40), diffSha256: "9".repeat(64) };
  const stale = packet({ current: corrected, receipt: exception });
  assert.equal(evaluateCriticLifecycleAdmission(stale).code, "critic-receipt-stale");
  // The correction-diff round starts at the excepted candidate (its base) and its plain Critic receipt admits next to the prior po-exception receipt.
  const diffReceipt = { ...baseReceipt(), candidate: { base: candidate.commit, commit: corrected.commit, tree: corrected.tree }, reviewRange: { base: candidate.commit, commit: corrected.commit, diffSha256: corrected.diffSha256 } };
  const next = packet({ current: corrected, receipt: diffReceipt, priorCritic: { receipt: exception, receiptSha256: criticLifecycleDigest(exception) } });
  const admitted = evaluateCriticLifecycleAdmission(next);
  assert.equal(admitted.ok, true);
  assert.equal(admitted.code, "admitted");
  const forged = packet({ current: corrected, receipt: diffReceipt, priorCritic: { receipt: { ...exception, poException: { ...exception.poException, extra: 1 } }, receiptSha256: criticLifecycleDigest({ ...exception, poException: { ...exception.poException, extra: 1 } }) } });
  assert.equal(evaluateCriticLifecycleAdmission(forged).code, "prior-critic-invalid");
});

test("the session result carries the fragment and derives the po-exception receipt: request digest as verdict, PASS, no verdict key", async () => {
  const state = await clearedChat();
  const fragment = state.po.poExceptionFragmentFor({ request: state.request, approval: state.approval });
  const result = {
    schema: "pipeline.session-critic-result.v1", packetId: PACKET, packetDigest: "e".repeat(64),
    session: { id: state.po.criticPoExceptionSessionId(state.request.intentSha256), freshContext: false, historyInherited: true, mayDelegate: false },
    independence: "po-exception", candidate: { base: BASE, commit: candidate.commit, tree: candidate.tree }, reviewRange: { base: BASE, commit: candidate.commit, diffSha256: candidate.diffSha256 },
    rulesetSha: "1".repeat(40), assurance: "functional-equivalent-read-only; OS isolation not asserted", poException: fragment,
  };
  const receipt = sessionCriticReceiptForResult(result);
  assert.equal(receipt.verdictSha256, state.po.criticPoExceptionRequestSha256(state.request));
  assert.equal(receipt.reviewPass, true);
  assert.equal(receipt.findingCount, FINDINGS.length);
  assert.deepEqual(receipt.poException, fragment);
  assert.equal(receipt.independence, "po-exception");
  assert.doesNotThrow(() => validateSessionCriticReceipt(receipt));
});

test("the request binds range, feature, packet, scope, reason, open findings and expiry; a blocker among the open findings is refused CPE-BLOCKER", async () => {
  const po = await poLoad();
  const round = po.createCriticPoExceptionRequest(specFor());
  assert.equal(round.ok, true);
  assert.equal(round.request.intentSha256, round.request.approvalIntent.sha256);
  assert.deepEqual(round.request.candidate, { commit: candidate.commit, tree: candidate.tree });
  assert.equal(round.request.base, BASE);
  assert.equal(round.request.featureId, FEATURE);
  assert.equal(round.request.packetId, PACKET);
  assert.deepEqual(round.request.scope, { kind: "round" });
  assert.deepEqual(round.request.openFindings, FINDINGS);
  const again = po.createCriticPoExceptionRequest(specFor());
  assert.equal(po.criticPoExceptionRequestSha256(again.request), po.criticPoExceptionRequestSha256(round.request));
  const entries = po.createCriticPoExceptionRequest(specFor({ scope: ENTRIES_SCOPE }));
  assert.equal(entries.ok, true);
  assert.notEqual(entries.request.intentSha256, round.request.intentSha256, "the scope is part of what the PO clears");
  const blocked = po.createCriticPoExceptionRequest(specFor({ openFindings: [...FINDINGS, { severity: "blocker", title: "a blocker", source: "entry core" }] }));
  assert.deepEqual({ ok: blocked.ok, code: blocked.code }, { ok: false, code: "CPE-BLOCKER" });
  assert.equal(po.createCriticPoExceptionRequest(specFor({ openFindings: [] })).ok, true, "a round that never ran has no verdict and so no open findings");
});

test("the reason is required, 3 to 500 characters, without control characters or a path; scope, range and expiry are closed", async () => {
  const po = await poLoad();
  for (const reason of ["", "ab", "x".repeat(501), "line one\nline two", "see /home/someone/notes.txt for it", "see C:\\Users\\someone\\notes.txt for it", undefined]) {
    assert.equal(po.createCriticPoExceptionRequest(specFor({ reason })).ok, false, JSON.stringify(reason));
  }
  assert.equal(po.createCriticPoExceptionRequest(specFor({ reason: "abc" })).ok, true);
  assert.equal(po.createCriticPoExceptionRequest(specFor({ reason: "x".repeat(500) })).ok, true);
  for (const scope of [{ kind: "whole" }, { kind: "entries", entries: [], splitSha256: SPLIT }, { kind: "entries", entries: ["core"] }, { kind: "entries", entries: ["Core"], splitSha256: SPLIT }, { kind: "round", entries: ["core"] }, { kind: "entries", entries: ["core", "core"], splitSha256: SPLIT }]) {
    assert.equal(po.createCriticPoExceptionRequest(specFor({ scope })).ok, false, JSON.stringify(scope));
  }
  assert.equal(po.createCriticPoExceptionRequest(specFor({ expiresAt: "tomorrow" })).ok, false);
  assert.equal(po.createCriticPoExceptionRequest(specFor({ base: "nope" })).ok, false);
  assert.equal(po.createCriticPoExceptionRequest(specFor({ packetId: "short" })).ok, false);
});

test("the signer is shown exactly what the request binds, and only for a request that re-derives to the digest", async () => {
  const po = await poLoad();
  const { request } = po.createCriticPoExceptionRequest(specFor({ scope: ENTRIES_SCOPE }));
  const shown = po.describeCriticPoExceptionRequest(request, request.intentSha256);
  assert.equal(shown.resolved, true);
  const text = shown.lines.join("\n");
  for (const needle of [FEATURE, PACKET, candidate.commit, candidate.tree, "core", FINDINGS[0].title, "no independent review", "Two full Critic runs"]) assert.ok(text.includes(needle), needle);
  assert.equal(po.describeCriticPoExceptionRequest({ ...request, reason: "A different reason that was not signed." }, request.intentSha256), null);
  assert.equal(po.describeCriticPoExceptionRequest(request, "0".repeat(64)), null);
});

test("signature mode needs a proof by a trusted key over this request; chat mode records the chat-attributed label; unset, invalid or unknown modes are signature", async () => {
  const po = await poLoad();
  const { request } = po.createCriticPoExceptionRequest(specFor());
  const signed = po.clearCriticPoException({ request, mode: "signature", proof: proofFor(request), trustAnchors: ANCHORS, now: NOW });
  assert.equal(signed.ok, true, JSON.stringify(signed));
  assert.equal(signed.approval.mode, "signature");
  assert.match(signed.approval.criticalProof.proofSha256, /^[a-f0-9]{64}$/u);
  assert.equal(Object.hasOwn(signed.approval, "attribution"), false);
  assert.equal(signed.approval.forCommit, candidate.commit);
  assert.equal(signed.approval.forTree, candidate.tree);
  assert.equal(signed.approval.packetId, PACKET);
  const other = po.createCriticPoExceptionRequest(specFor({ reason: "A different reason that nobody signed." })).request;
  assert.equal(po.clearCriticPoException({ request: other, mode: "signature", proof: proofFor(request), trustAnchors: ANCHORS, now: NOW }).ok, false, "a proof over another request");
  assert.equal(po.clearCriticPoException({ request, mode: "signature", proof: proofFor(request), trustAnchors: [{ keyReference: "po-test-key", publicKeySha256: "0".repeat(64) }], now: NOW }).ok, false, "an untrusted key");
  assert.equal(po.clearCriticPoException({ request, mode: "signature", proof: proofFor(request), trustAnchors: [], now: NOW }).ok, false, "no anchor");
  assert.equal(po.clearCriticPoException({ request, mode: "signature", now: NOW, trustAnchors: ANCHORS }).code, "CPE-PROOF-REQUIRED");
  for (const mode of [undefined, null, "", "bogus", "Chat", 3]) {
    const refused = po.clearCriticPoException({ request, mode, now: NOW });
    assert.equal(refused.ok, false, String(mode));
    assert.equal(refused.code, "CPE-PROOF-REQUIRED", String(mode));
  }
  const chat = po.clearCriticPoException({ request, mode: "chat", by: "the PO", now: NOW });
  assert.equal(chat.ok, true);
  assert.equal(chat.approval.mode, "chat-attributed-unattested");
  assert.equal(chat.approval.attribution.mode, "chat-attributed-unattested");
  assert.equal(Object.hasOwn(chat.approval, "criticalProof"), false);
  assert.equal(po.clearCriticPoException({ request, mode: "chat", now: NOW }).approval.attribution.by, undefined, "no --by value is invented");
  assert.equal(po.clearCriticPoException({ request, mode: "chat", now: new Date("2026-11-23T00:00:00.000Z") }).code, "CPE-EXPIRED");
});

test("the approval lives in the private store under its own slot and is read per packet", async () => {
  const { request, approval } = await clearedChat();
  const common = mkdtempSync(join(tmpdir(), "cpe-store-"));
  try {
    assert.deepEqual(writeCriticalApproval({ gitCommonDir: common, kind: "critic-po-exception", approval }), { ok: true });
    const stored = readPrivateApprovals(common, "critic-po-exception");
    assert.equal(stored.length, 1);
    assert.equal(stored[0].approval.packetId, PACKET);
    assert.equal(stored[0].approval.requestSha256, shaHex(JSON.stringify(sortKeys(request))));
    assert.deepEqual(readPrivateApprovals(common, "acknowledge-caller-authored-critic"), [], "no other kind sees it");
    // The receipt readers use the module's read-only reader (the Critic preflight closure imports no write module); it reads exactly what the store's own reader reads.
    const po = await poLoad();
    assert.deepEqual(po.readCriticPoExceptionEnvelopes(common), stored);
    assert.deepEqual(po.readCriticPoExceptionEnvelopes(join(common, "nowhere")), []);
    const { chatAttributionRecord } = await import("./chat-gate-ceremony.mjs");
    assert.deepEqual(approval.attribution, chatAttributionRecord({ kind: "critic-po-exception" }), "the inlined chat record is the one the ceremony module returns");
    assert.deepEqual(po.clearCriticPoException({ request, mode: "chat", by: "the PO", now: NOW }).approval.attribution, chatAttributionRecord({ kind: "critic-po-exception", by: "the PO" }));
  } finally { rmSync(common, { recursive: true, force: true }); }
});
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
  return value;
}

test("the report line says the Critic was skipped by PO exception, with the mode and the open findings, and never says Critic pass", async () => {
  const state = await clearedChat();
  const fragment = state.po.poExceptionFragmentFor({ request: state.request, approval: state.approval });
  const lines = state.po.criticPoExceptionReportLines(fragment);
  assert.equal(lines[0], "Critic skipped by PO exception (chat-attributed-unattested): 2 open findings");
  for (const finding of FINDINGS) assert.ok(lines.slice(1).some((line) => line.includes(finding.severity) && line.includes(finding.title) && line.includes(finding.source)), finding.title);
  assert.doesNotMatch(lines.join("\n"), /Critic pass|passed/iu);
  assert.equal(state.po.criticPoExceptionReportLines({ ...fragment, openFindings: [] })[0], "Critic skipped by PO exception (chat-attributed-unattested): 0 open findings");
});

test("the audit pack summarises a po-exception receipt as a Critic skip with its mode and open findings, a plain receipt as a Critic review", async () => {
  const state = await clearedChat();
  const fragment = state.po.poExceptionFragmentFor({ request: state.request, approval: state.approval });
  const { criticReportSummary } = await import("../scripts/audit-pack.mjs");
  const candidate = { commit: "e".repeat(40), tree: "f".repeat(40) };
  const critic = { reviewRange: { base: BASE, commit: candidate.commit, diffSha256: "a".repeat(64) }, reviewPass: true, verdictSha256: "d".repeat(64), findingCount: 0, assurance: "session-critic" };
  const plain = criticReportSummary({ critic, criticReceiptSha256: "c".repeat(64), poException: null }, PACKET, candidate);
  assert.equal(plain.kind, "consumed-session-critic");
  assert.equal(Object.hasOwn(plain, "poException"), false);
  const skipped = criticReportSummary({ critic, criticReceiptSha256: "c".repeat(64), poException: fragment }, PACKET, candidate);
  assert.equal(skipped.kind, "po-exception-critic-skip");
  assert.equal(skipped.poException.mode, fragment.mode);
  assert.deepEqual(skipped.poException.report, state.po.criticPoExceptionReportLines(fragment));
  for (const finding of FINDINGS) assert.ok(skipped.poException.report.some((line) => line.includes(finding.title)), finding.title);
  const { projectPublicAuditPack } = await import("../scripts/audit-pack.mjs");
  const published = projectPublicAuditPack({ criticReports: [skipped, plain] }).criticReports;
  assert.deepEqual(published[0].poException, { mode: fragment.mode, report: [skipped.poException.report[0]] }, "public: mode and count line only");
  for (const finding of FINDINGS) assert.equal(JSON.stringify(published).includes(finding.title), false, finding.title);
  assert.equal(Object.hasOwn(published[1], "poException"), false);
});

function boundRead(common, receipt, now = NOW, extraDeps = {}) {
  const stubPacket = { packetId: PACKET, candidate: { base: BASE, commit: receipt.candidate.commit, tree: receipt.candidate.tree }, diff: { base: BASE, commit: receipt.candidate.commit, sha256: receipt.reviewRange.diffSha256 } };
  const sealed = { ...receipt, packetDigest: criticLifecycleDigest(stubPacket) };
  return { sealed, read: () => readBoundConsumedCriticReceipt({ gitCommonDir: common, criticPacketId: PACKET, candidate: { commit: receipt.candidate.commit, tree: receipt.candidate.tree } }, { now, ...extraDeps, readConsumedCandidateReceiptFn: () => ({ packet: stubPacket, receipt: sealed }) }) };
}
const codeOf = (code) => (error) => error?.code === code;

test("the bound reader accepts a po-exception receipt only when its bound approval verifies, and reports it as a PO exception", async () => {
  const state = await clearedChat();
  const common = mkdtempSync(join(tmpdir(), "cpe-bound-"));
  try {
    const plain = boundRead(common, baseReceipt());
    const plainBound = plain.read();
    assert.equal(plainBound.poException ?? null, null, "a plain Critic receipt has no exception");
    const receipt = poReceiptFor(state);
    assert.throws(() => boundRead(common, receipt).read(), codeOf("CVL-CPE-APPROVAL-MISSING"), "no approval recorded");
    assert.deepEqual(writeCriticalApproval({ gitCommonDir: common, kind: "critic-po-exception", approval: state.approval }), { ok: true });
    const bound = boundRead(common, receipt).read();
    assert.equal(bound.critic.reviewPass, true);
    assert.equal(bound.poException.mode, "chat-attributed-unattested");
    assert.equal(bound.poException.openFindings.length, 2);
    assert.equal(bound.residual, null);
    assert.throws(() => boundRead(common, receipt, new Date("2026-11-23T00:00:00.000Z")).read(), codeOf("CVL-CPE-APPROVAL-EXPIRED"));
  } finally { rmSync(common, { recursive: true, force: true }); }
});

test("the portable Critic export refuses a po-exception receipt: a skipped round is never published as a consumed Critic pass", async () => {
  const state = await clearedChat();
  const common = mkdtempSync(join(tmpdir(), "cpe-export-"));
  try {
    const { preparePortableCriticExport } = await import("./portable-critic-export.mjs");
    assert.deepEqual(writeCriticalApproval({ gitCommonDir: common, kind: "critic-po-exception", approval: state.approval }), { ok: true });
    const receipt = poReceiptFor(state);
    const { sealed } = boundRead(common, receipt);
    const stubPacket = { packetId: PACKET, candidate: { base: BASE, commit: receipt.candidate.commit, tree: receipt.candidate.tree }, diff: { base: BASE, commit: receipt.candidate.commit, sha256: receipt.reviewRange.diffSha256 } };
    const input = { gitCommonDir: common, criticPacketId: PACKET, candidate: { commit: receipt.candidate.commit, tree: receipt.candidate.tree }, planSha256: "a".repeat(64), specSha256: "b".repeat(64) };
    assert.throws(() => preparePortableCriticExport(input, { now: NOW, readConsumedCandidateReceiptFn: () => ({ packet: stubPacket, receipt: sealed }) }), codeOf("PCE-PO-EXCEPTION"));
  } finally { rmSync(common, { recursive: true, force: true }); }
});

test("a foreign or altered approval is refused with its typed code: another packet, range, tree, feature, scope, a changed record", async () => {
  const common = mkdtempSync(join(tmpdir(), "cpe-foreign-"));
  try {
    const state = await clearedChat();
    const receipt = poReceiptFor(state);
    // Foreign: a self-consistent approval that was cleared for another packet, range base, commit, tree or feature than the receipt is read for.
    const foreignSpecs = [
      ["packet", { packetId: "9".repeat(32) }, {}],
      ["range base", { base: "9".repeat(40) }, {}],
      ["commit", { candidate: { commit: "9".repeat(40), tree: candidate.tree } }, {}],
      ["tree", { candidate: { commit: candidate.commit, tree: "9".repeat(40) } }, {}],
      ["feature", {}, { featureId: "another-feature" }],
    ];
    for (const [name, specOverrides, readDeps] of foreignSpecs) {
      const other = await clearedChat(specOverrides);
      const store = mkdtempSync(join(tmpdir(), "cpe-foreign-case-"));
      try {
        assert.deepEqual(writeCriticalApproval({ gitCommonDir: store, kind: "critic-po-exception", approval: other.approval }), { ok: true });
        assert.throws(() => boundRead(store, poReceiptFor(other), NOW, readDeps).read(), codeOf("CVL-CPE-APPROVAL-FOREIGN"), name);
      } finally { rmSync(store, { recursive: true, force: true }); }
    }
    // Altered: the stored record no longer matches the digest the receipt recorded, or its own request.
    const alteredCases = [
      ["reason in the stored request", (approval) => { approval.request = { ...approval.request, reason: "A reason nobody cleared." }; return approval; }],
      ["scope in the stored request", (approval) => { approval.request = { ...approval.request, scope: ENTRIES_SCOPE }; return approval; }],
      ["mode label", (approval) => { approval.mode = "signature"; return approval; }],
      ["open finding removed", (approval) => { approval.request = { ...approval.request, openFindings: [] }; return approval; }],
      ["expiry extended", (approval) => { approval.expiresAt = "2099-01-01T00:00:00.000Z"; return approval; }],
    ];
    for (const [name, mutate] of alteredCases) {
      const store = mkdtempSync(join(tmpdir(), "cpe-altered-case-"));
      try {
        assert.deepEqual(writeCriticalApproval({ gitCommonDir: store, kind: "critic-po-exception", approval: mutate(structuredClone(state.approval)) }), { ok: true });
        assert.throws(() => boundRead(store, receipt).read(), codeOf("CVL-CPE-APPROVAL-ALTERED"), name);
      } finally { rmSync(store, { recursive: true, force: true }); }
    }
    // A receipt whose fragment names another approval digest than the stored record is altered too.
    const altered = poReceiptFor(state, { poException: { ...state.po.poExceptionFragmentFor({ request: state.request, approval: state.approval }), approvalSha256: "0".repeat(64) } });
    assert.deepEqual(writeCriticalApproval({ gitCommonDir: common, kind: "critic-po-exception", approval: state.approval }), { ok: true });
    assert.throws(() => boundRead(common, altered).read(), codeOf("CVL-CPE-APPROVAL-ALTERED"));
  } finally { rmSync(common, { recursive: true, force: true }); }
});

function splitFixture(ids) {
  return {
    schema: "pipeline.critic-review-split.v1", base: BASE, candidate: candidate.commit, maxChangedFiles: 10, changedFileCount: ids.length,
    plan: { status: "none", path: null },
    entries: ids.map((id) => ({ id, moduleId: id, paths: [`src/${id}.mjs`], scopeMarker: `scope:${id}`, reviewerInput: { entry: id }, batchScopeLine: `entry ${id}` })),
  };
}
const childVerdict = (id, overrides = {}) => ({ findings: [], deliberately_not_flagged: [`checked ${id}`], trajectory_verdict: "consistent", trajectory_evidence: `scope:${id} checked the entry.`, briefing_violations: [], pass: true, ...overrides });

test("scope entries: the split merge takes the verified exception in place of the missing child verdicts, every other entry still needs its own return", async () => {
  const { mergeSplitVerdicts } = await import("./critic-split.mjs");
  const split = splitFixture(["core", "util", "docs"]);
  const children = (ids) => ids.map((entryId) => ({ entryId, verdict: childVerdict(entryId) }));
  const merged = mergeSplitVerdicts(split, children(["util", "docs"]), { entries: ["core"] });
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.equal(merged.verdict.pass, true);
  assert.deepEqual(merged.excepted, ["core"]);
  assert.doesNotMatch(merged.verdict.trajectory_evidence, /scope:core/u, "the excepted entry contributes no verdict");
  // Another entry without its own return is still missing.
  assert.equal(mergeSplitVerdicts(split, children(["docs"]), { entries: ["core"] }).code, "CSM-CHILD-MISSING");
  // Without an exception the missing child is refused exactly as before.
  assert.equal(mergeSplitVerdicts(split, children(["util", "docs"])).code, "CSM-CHILD-MISSING");
  // An entry that already has a valid return cannot be named.
  assert.equal(mergeSplitVerdicts(split, children(["core", "util", "docs"]), { entries: ["core"] }).code, "CPE-ENTRY-HAS-RETURN");
  // An unusable return of the named entry (its verdict contradicts itself) may be replaced by the exception.
  const unusable = [{ entryId: "core", verdict: childVerdict("core", { findings: [{ gap: "g", risk: "r", severity: "major", evidence: "src/core.mjs:1", spec_ref: "AC-1" }], pass: true }) }, ...children(["util", "docs"])];
  assert.equal(mergeSplitVerdicts(split, unusable, { entries: ["core"] }).ok, true);
  // An entry the split does not have, and an exception over every entry, are refused.
  assert.equal(mergeSplitVerdicts(split, children(["util", "docs"]), { entries: ["nope"] }).code, "CPE-ENTRY-UNKNOWN");
  assert.equal(mergeSplitVerdicts(split, [], { entries: ["core", "util", "docs"] }).code, "CPE-ENTRIES-ALL");
  // The real findings of the other entries are never overruled: a major of a returned entry keeps the merged verdict failing.
  const failing = [{ entryId: "util", verdict: childVerdict("util", { findings: [{ gap: "g", risk: "r", severity: "major", evidence: "src/util.mjs:1", spec_ref: "AC-1" }], pass: false }) }, ...children(["docs"])];
  assert.equal(mergeSplitVerdicts(split, failing, { entries: ["core"] }).verdict.pass, false);
});
