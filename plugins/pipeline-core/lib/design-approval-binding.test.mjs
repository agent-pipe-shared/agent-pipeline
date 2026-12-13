// SPDX-License-Identifier: SUL-1.0
// RED pins for U3 of ADR-0085: design-approval-binding.mjs (does not exist yet, so this file
// fails with a missing-module error until the module lands).
// Contract: specs/sprint-alfred-epic/plans/adr-0085-u1-u3-api-contract.md section 4 (API,
// binding, request, verify order, legacy distinction, refusal codes), section 5 "U3" (cases
// 1-18) and the section 6 resolution of PO-Q2 option b / decision Z (cases 6b-6d).
// Every receipt is a REAL U2 receipt (createDesignReviewReceipt) and every chain expectation is
// cross-checked against the REAL U1 chain check (reviewChainInconsistencies); nothing is
// stubbed. Pure in-memory data: no filesystem, no git (the import-rule case reads the module
// source only).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  DESIGN_APPROVAL_BINDING_SCHEMA,
  DESIGN_APPROVAL_INTENT_KIND,
  DESIGN_APPROVAL_POLICY_REVISION,
  DESIGN_APPROVAL_RECORD_SCHEMA,
  DESIGN_APPROVAL_REQUEST_SCHEMA,
  classifyDesignApprovalIntent,
  classifyDesignApprovalRecord,
  createDesignApprovalBinding,
  createDesignApprovalRequest,
  validateDesignApprovalBinding,
  verifyDesignApprovalRequest,
} from "./design-approval-binding.mjs";
import * as bindingModule from "./design-approval-binding.mjs";
import { reviewChainInconsistencies } from "./design-consistency-check.mjs";
import { createDesignReviewReceipt, summarizeDesignReviewReceipt } from "./design-review-receipt.mjs";
import { canonical, createPoApprovalIntent } from "./po-approval-proof.mjs";

// ---------------------------------------------------------------------------
// Shared fixture F (contract section 5), built in memory from real U2 receipts.
// ---------------------------------------------------------------------------

const FEATURE = "feat-x";
const DIR = "specs/feat-x";
const PRD_PATH = `${DIR}/prd_feat-x.md`;
const SPEC_PATH = `${DIR}/spec.md`;
const DESIGN_PATH = `${DIR}/design.md`;
const MAP_PATH = `${DIR}/spec.requirements.json`;
const TRACE_PATH = `${DIR}/traceability.md`;
const RECEIPT_1 = `${DIR}/review/design-review-1.json`;
const RECEIPT_2 = `${DIR}/review/design-review-2.json`;
const REPORT_1 = `${DIR}/review/design-review-1.md`;
const REPORT_2 = `${DIR}/review/design-review-2.md`;
const REVIEWER = { runner: "claude", model: "claude-sonnet-5-5" };
const CANDIDATE = { commit: "a".repeat(40), tree: "b".repeat(40) };
const LEGACY_REMEDY = "DWP2-LEGACY-APPROVED-REREAD";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const digestOf = (label) => sha256(`u3-fixture:${label}`);
const bindingShaOf = (binding) => sha256(canonical(binding));
const encode = (text) => new TextEncoder().encode(text);
const asInput = (...receipts) => receipts.map(({ path, bytes }) => ({ path, bytes }));

/** A SourceSet whose digests are named by label, so a test can change exactly one file. */
function sourcesWith({ prd = "prd-v1", spec = "spec-v1", design = "design-v1", map = "map-v1", trace = "trace-v1" } = {}) {
  return {
    prd: { path: PRD_PATH, sha256: digestOf(prd) },
    spec: { path: SPEC_PATH, sha256: digestOf(spec) },
    companions: [
      { path: DESIGN_PATH, sha256: digestOf(design) },
      { path: MAP_PATH, sha256: digestOf(map) },
      { path: TRACE_PATH, sha256: digestOf(trace) },
    ],
  };
}

function initialReceipt(sources, openFindingIds) {
  const made = createDesignReviewReceipt({
    featureId: FEATURE,
    previous: null,
    sources,
    reviewer: REVIEWER,
    report: { path: REPORT_1, sha256: digestOf("report-1") },
    openFindingIds,
    reviewedAt: "2026-10-07T10:00:00.000Z",
  });
  assert.equal(made.ok, true, `fixture: U2 must accept the initial receipt (${made.code})`);
  return { path: RECEIPT_1, bytes: made.bytes, sha256: made.sha256 };
}

function deltaReceipt(previous, sources, openFindingIds) {
  const made = createDesignReviewReceipt({
    featureId: FEATURE,
    previous: { path: previous.path, bytes: previous.bytes },
    sources,
    reviewer: REVIEWER,
    report: { path: REPORT_2, sha256: digestOf("report-2") },
    openFindingIds,
    reviewedAt: "2026-10-07T11:00:00.000Z",
  });
  assert.equal(made.ok, true, `fixture: U2 must accept the delta receipt (${made.code})`);
  return { path: RECEIPT_2, bytes: made.bytes, sha256: made.sha256 };
}

/** One initial PASS receipt bound to the current sources. */
function passScenario() {
  const sources = sourcesWith();
  const first = initialReceipt(sources, []);
  return { sources, first, receipts: [first], currentSources: sources };
}

/** Initial receipt with open findings, then a delta receipt (changed spec) with ["F-3"]. */
function deltaScenario() {
  const initialSources = sourcesWith();
  const deltaSources = sourcesWith({ spec: "spec-v2" });
  const first = initialReceipt(initialSources, ["F-1", "F-2"]);
  const second = deltaReceipt(first, deltaSources, ["F-3"]);
  return { initialSources, deltaSources, first, second, receipts: [first, second], currentSources: deltaSources };
}

/** The delta scenario, then PRD, Spec and design.md change after the round-2 review. */
function driftScenario() {
  const base = deltaScenario();
  const currentSources = sourcesWith({ prd: "prd-v2", spec: "spec-v3", design: "design-v2" });
  return { ...base, currentSources };
}

function create(scenario, overrides = {}) {
  return createDesignApprovalBinding({
    featureId: FEATURE,
    receipts: asInput(...scenario.receipts),
    currentSources: scenario.currentSources,
    ...overrides,
  });
}

function mustCreate(scenario) {
  const made = create(scenario);
  assert.equal(made.ok, true, `fixture: the binding must be created (${JSON.stringify(made)})`);
  return made;
}

function mustRequest(made, candidate = CANDIDATE) {
  const created = createDesignApprovalRequest({ binding: made.binding, candidate });
  assert.equal(created.ok, true, `fixture: the request must be created (${JSON.stringify(created)})`);
  return created;
}

function verify(request, scenario, overrides = {}) {
  return verifyDesignApprovalRequest({
    request,
    featureId: FEATURE,
    receipts: asInput(...scenario.receipts),
    currentSources: scenario.currentSources,
    ...overrides,
  });
}

/**
 * An independent request builder: it hand-assembles a request for ANY binding value and lets a
 * test override single intent fields. Literal kind/policy strings are used on purpose, so the
 * module constants are not the only witness of those values.
 */
function requestFor(binding, overrides = {}) {
  const bindingSha256 = bindingShaOf(binding);
  const intent = createPoApprovalIntent({
    kind: "design-approval",
    featureId: binding.featureId,
    planSha256: binding.sources.prd.sha256,
    specSha256: binding.sources.spec.sha256,
    candidate: CANDIDATE,
    policyRevision: "design-approval-v1",
    subjectSha256: bindingSha256,
    decision: "approve",
    ...overrides,
  });
  return {
    schema: "pipeline.design-approval-request.v1",
    binding: structuredClone(binding),
    bindingSha256,
    approvalIntent: { value: intent.value, sha256: intent.sha256 },
  };
}

/** Oracle: the unique, sorted DCC codes the REAL U1 chain check reports for these inputs. */
function chainCauses(featureId, inputs, currentSources) {
  const receipts = inputs.map(({ path, bytes }) => {
    const summarized = summarizeDesignReviewReceipt({ path, bytes });
    assert.equal(summarized.ok, true, `fixture: U2 must summarize ${path} (${summarized.code})`);
    return summarized.summary;
  });
  const entries = reviewChainInconsistencies({ featureId, receipts, currentSources });
  return [...new Set(entries.map((entry) => entry.code))].sort();
}

/** A refusal is the closed object { ok: false, code, causes } with sorted causes. */
function assertRefusal(result, code, causes = [], label = "") {
  const where = label === "" ? "" : ` [${label}]`;
  assert.deepStrictEqual(Object.keys(result).sort(), ["causes", "code", "ok"], `refusal key set${where} (${JSON.stringify(result)})`);
  assert.equal(result.ok, false, `ok${where}`);
  assert.equal(result.code, code, `code${where}`);
  assert.deepStrictEqual(result.causes, causes, `causes${where}`);
  assert.deepStrictEqual(result.causes, [...result.causes].sort(), `causes must be sorted${where}`);
}

function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reverseKeys(entry)]));
  }
  return value;
}

function prettyPrinted(receipt) {
  return encode(`${JSON.stringify(JSON.parse(new TextDecoder().decode(receipt.bytes)), null, 2)}\n`);
}

// ---------------------------------------------------------------------------
// U3-0: the exported surface
// ---------------------------------------------------------------------------

test("U3-0: the module exports the five constants with their contract values and the six functions", () => {
  assert.equal(DESIGN_APPROVAL_BINDING_SCHEMA, "pipeline.design-approval-binding.v1");
  assert.equal(DESIGN_APPROVAL_REQUEST_SCHEMA, "pipeline.design-approval-request.v1");
  assert.equal(DESIGN_APPROVAL_RECORD_SCHEMA, "pipeline.design-approval.v1");
  assert.equal(DESIGN_APPROVAL_INTENT_KIND, "design-approval");
  assert.equal(DESIGN_APPROVAL_POLICY_REVISION, "design-approval-v1");
  for (const fn of [classifyDesignApprovalIntent, classifyDesignApprovalRecord, createDesignApprovalBinding, createDesignApprovalRequest, validateDesignApprovalBinding, verifyDesignApprovalRequest]) {
    assert.equal(typeof fn, "function");
  }
});

// ---------------------------------------------------------------------------
// U3-1 .. U3-3: building the binding
// ---------------------------------------------------------------------------

test("U3-1: a binding from one initial PASS receipt has the closed key set, one receipt entry and an empty open-finding list", () => {
  const scenario = passScenario();
  assert.deepStrictEqual(chainCauses(FEATURE, asInput(...scenario.receipts), scenario.currentSources), [], "fixture: U1 sees a consistent chain");
  const made = create(scenario);
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.deepStrictEqual(Object.keys(made).sort(), ["binding", "bindingSha256", "ok"]);
  assert.deepStrictEqual(made.binding, {
    schema: "pipeline.design-approval-binding.v1",
    featureId: FEATURE,
    sources: scenario.sources,
    reviewReceipts: [{ path: RECEIPT_1, sha256: scenario.first.sha256, round: 1 }],
    verdict: "pass",
    openFindingIds: [],
  });
  assert.equal(Object.hasOwn(made.binding, "unreviewedSourceDelta"), false, "no drift, so no unreviewedSourceDelta key");
  assert.match(made.bindingSha256, /^[a-f0-9]{64}$/u);
  assert.deepStrictEqual(validateDesignApprovalBinding(made.binding), { ok: true, bindingSha256: made.bindingSha256 });
});

test("U3-2: an initial receipt followed by a delta receipt with [F-3] gives an open-findings binding with two ascending entries", () => {
  const scenario = deltaScenario();
  assert.deepStrictEqual(chainCauses(FEATURE, asInput(...scenario.receipts), scenario.currentSources), [], "fixture: U1 sees a consistent chain");
  const made = mustCreate(scenario);
  assert.deepStrictEqual(made.binding, {
    schema: "pipeline.design-approval-binding.v1",
    featureId: FEATURE,
    sources: scenario.deltaSources,
    reviewReceipts: [
      { path: RECEIPT_1, sha256: scenario.first.sha256, round: 1 },
      { path: RECEIPT_2, sha256: scenario.second.sha256, round: 2 },
    ],
    verdict: "open-findings",
    openFindingIds: ["F-3"],
  });
  assert.equal(Object.hasOwn(made.binding, "unreviewedSourceDelta"), false);
});

test("U3-3: bindingSha256 is sha256(canonical(binding)), independent of key order, and creation is deterministic", () => {
  const made = mustCreate(deltaScenario());
  assert.equal(made.bindingSha256, sha256(canonical(made.binding)));
  const reordered = reverseKeys(made.binding);
  assert.notDeepStrictEqual(Object.keys(reordered), Object.keys(made.binding), "fixture: the key order really differs");
  assert.notEqual(JSON.stringify(reordered), JSON.stringify(made.binding));
  assert.deepStrictEqual(validateDesignApprovalBinding(reordered), { ok: true, bindingSha256: made.bindingSha256 });
  assert.deepStrictEqual(mustCreate(deltaScenario()), made, "same inputs, same result");
  const changed = structuredClone(made.binding);
  changed.openFindingIds = ["F-4"];
  assert.deepStrictEqual(validateDesignApprovalBinding(changed), { ok: true, bindingSha256: bindingShaOf(changed) });
  assert.notEqual(bindingShaOf(changed), made.bindingSha256);
});

// ---------------------------------------------------------------------------
// U3-4: the binding is closed
// ---------------------------------------------------------------------------

test("U3-4: a binding with a dispatch id, course id, packageSha256, advisor exception or candidate is DAB-SHAPE", () => {
  const made = mustCreate(deltaScenario());
  for (const key of ["authoringDispatchId", "courseId", "packageSha256", "advisorException", "candidate"]) {
    assertRefusal(validateDesignApprovalBinding({ ...made.binding, [key]: digestOf(key) }), "DAB-SHAPE");
  }
  const nestedReceipt = structuredClone(made.binding);
  nestedReceipt.reviewReceipts[0].dispatchId = "d-1";
  assertRefusal(validateDesignApprovalBinding(nestedReceipt), "DAB-SHAPE");
  const nestedSources = structuredClone(made.binding);
  nestedSources.sources.extra = "x";
  assertRefusal(validateDesignApprovalBinding(nestedSources), "DAB-SHAPE");
});

test("U3-4b: other shape violations (schema, missing key, null digest, receipt count and rounds, bad featureId, non-objects) are DAB-SHAPE", () => {
  const made = mustCreate(deltaScenario());
  const mutations = {
    "wrong schema": (b) => { b.schema = "pipeline.design-approval-binding.v2"; },
    "missing verdict": (b) => { delete b.verdict; },
    "unknown verdict": (b) => { b.verdict = "maybe"; },
    "null companion digest": (b) => { b.sources.companions[0].sha256 = null; },
    "no receipts": (b) => { b.reviewReceipts = []; },
    "three receipts": (b) => { b.reviewReceipts = [...b.reviewReceipts, b.reviewReceipts[1]]; },
    "descending rounds": (b) => { b.reviewReceipts.reverse(); },
    "round three": (b) => { b.reviewReceipts[1].round = 3; },
    "bad featureId": (b) => { b.featureId = "Feat_X"; },
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const forged = structuredClone(made.binding);
    mutate(forged);
    assertRefusal(validateDesignApprovalBinding(forged), "DAB-SHAPE", [], label);
  }
  for (const value of [null, "binding", []]) assertRefusal(validateDesignApprovalBinding(value), "DAB-SHAPE");
});

// ---------------------------------------------------------------------------
// U3-5 .. U3-8: refusals while building the binding
// ---------------------------------------------------------------------------

test("U3-5: a pretty-printed receipt is DAB-RECEIPT with the U2 code, and receipt refusals come before the chain check", () => {
  const scenario = passScenario();
  const pretty = [{ path: RECEIPT_1, bytes: prettyPrinted(scenario.first) }];
  assertRefusal(createDesignApprovalBinding({ featureId: FEATURE, receipts: pretty, currentSources: scenario.currentSources }), "DAB-RECEIPT", ["DRR-NONCANONICAL"]);
  const delta = deltaScenario();
  const mixed = [{ path: RECEIPT_1, bytes: prettyPrinted(delta.first) }, { path: RECEIPT_2, bytes: encode("{") }];
  assertRefusal(createDesignApprovalBinding({ featureId: FEATURE, receipts: mixed, currentSources: delta.currentSources }), "DAB-RECEIPT", ["DRR-JSON", "DRR-NONCANONICAL"]);
  assertRefusal(createDesignApprovalBinding({ featureId: "feat-y", receipts: pretty, currentSources: scenario.currentSources }), "DAB-RECEIPT", ["DRR-NONCANONICAL"]);
});

test("U3-6: a changed design.md digest after an initial receipt is DAB-REVIEW-CHAIN with DCC-REVIEW-RECEIPT-BINDING", () => {
  const scenario = { ...passScenario(), currentSources: sourcesWith({ design: "design-v2" }) };
  const refusal = create(scenario);
  assertRefusal(refusal, "DAB-REVIEW-CHAIN", ["DCC-REVIEW-RECEIPT-BINDING"]);
  assert.deepStrictEqual(refusal.causes, chainCauses(FEATURE, asInput(...scenario.receipts), scenario.currentSources), "the causes are what the real U1 check reports");
});

test("U3-6b: initial and delta receipts followed by a source drift give a binding with the current sources and an unreviewedSourceDelta", () => {
  const scenario = driftScenario();
  assert.deepStrictEqual(chainCauses(FEATURE, asInput(...scenario.receipts), scenario.currentSources), [], "fixture: U1 reports no inconsistency after a delta receipt");
  const made = mustCreate(scenario);
  const expected = {
    schema: "pipeline.design-approval-binding.v1",
    featureId: FEATURE,
    sources: scenario.currentSources,
    reviewReceipts: [
      { path: RECEIPT_1, sha256: scenario.first.sha256, round: 1 },
      { path: RECEIPT_2, sha256: scenario.second.sha256, round: 2 },
    ],
    verdict: "open-findings",
    openFindingIds: ["F-3"],
    unreviewedSourceDelta: [
      { path: DESIGN_PATH, reviewedSha256: digestOf("design-v1"), currentSha256: digestOf("design-v2") },
      { path: PRD_PATH, reviewedSha256: digestOf("prd-v1"), currentSha256: digestOf("prd-v2") },
      { path: SPEC_PATH, reviewedSha256: digestOf("spec-v2"), currentSha256: digestOf("spec-v3") },
    ],
  };
  assert.deepStrictEqual(made.binding, expected);
  assert.notDeepStrictEqual(made.binding.sources, scenario.deltaSources, "the binding carries the CURRENT sources, not the reviewed ones");
  assert.equal(made.bindingSha256, bindingShaOf(expected));
  assert.deepStrictEqual(validateDesignApprovalBinding(made.binding), { ok: true, bindingSha256: made.bindingSha256 });
  const created = mustRequest(made);
  const verified = verify(created.request, scenario);
  assert.deepStrictEqual(verified, {
    ok: true,
    bindingSha256: made.bindingSha256,
    intentSha256: created.intentSha256,
    candidate: CANDIDATE,
    verdict: "open-findings",
    openFindingIds: ["F-3"],
  });
});

test("U3-6c: a binding carrying unreviewedSourceDelta whose latest receipt is round 1 is DAB-SHAPE", () => {
  const withDelta = mustCreate(driftScenario()).binding;
  assert.equal(validateDesignApprovalBinding(withDelta).ok, true, "control: the same key beside a round-2 receipt is valid");
  const forged = structuredClone(withDelta);
  forged.reviewReceipts = [forged.reviewReceipts[0]];
  assertRefusal(validateDesignApprovalBinding(forged), "DAB-SHAPE");
  const initialOnly = mustCreate(passScenario()).binding;
  const afterDrift = {
    ...initialOnly,
    sources: sourcesWith({ design: "design-v2" }),
    unreviewedSourceDelta: [{ path: DESIGN_PATH, reviewedSha256: digestOf("design-v1"), currentSha256: digestOf("design-v2") }],
  };
  assertRefusal(validateDesignApprovalBinding(afterDrift), "DAB-SHAPE");
});

test("U3-6d: an empty, unsorted or malformed unreviewedSourceDelta is DAB-SHAPE (it is present only when non-empty and sorted by path)", () => {
  const valid = mustCreate(driftScenario()).binding;
  const empty = { ...structuredClone(valid), unreviewedSourceDelta: [] };
  assertRefusal(validateDesignApprovalBinding(empty), "DAB-SHAPE");
  const unsorted = structuredClone(valid);
  unsorted.unreviewedSourceDelta.reverse();
  assertRefusal(validateDesignApprovalBinding(unsorted), "DAB-SHAPE");
  const extraKey = structuredClone(valid);
  extraKey.unreviewedSourceDelta[0].note = "x";
  assertRefusal(validateDesignApprovalBinding(extraKey), "DAB-SHAPE");
  const notHex = structuredClone(valid);
  notHex.unreviewedSourceDelta[0].reviewedSha256 = "not-a-digest";
  assertRefusal(validateDesignApprovalBinding(notHex), "DAB-SHAPE");
});

test("U3-7: no receipts is DAB-REVIEW-CHAIN with DCC-REVIEW-RECEIPT-MISSING; a repeated receipt breaks the chain (L3: no round cap, DCC-REVIEW-DELTA-CHAIN)", () => {
  const scenario = deltaScenario();
  const none = createDesignApprovalBinding({ featureId: FEATURE, receipts: [], currentSources: scenario.currentSources });
  assertRefusal(none, "DAB-REVIEW-CHAIN", ["DCC-REVIEW-RECEIPT-MISSING"]);
  assert.deepStrictEqual(none.causes, chainCauses(FEATURE, [], scenario.currentSources));
  const three = createDesignApprovalBinding({ featureId: FEATURE, receipts: asInput(scenario.first, scenario.second, scenario.second), currentSources: scenario.currentSources });
  assertRefusal(three, "DAB-REVIEW-CHAIN", ["DCC-REVIEW-DELTA-CHAIN"]);
  assert.deepStrictEqual(three.causes, chainCauses(FEATURE, asInput(scenario.first, scenario.second, scenario.second), scenario.currentSources));
});

test("U3-7b: the receipts are taken in chain order, so a reversed chain is DAB-REVIEW-CHAIN with the codes the real U1 check reports", () => {
  const scenario = deltaScenario();
  const reversed = asInput(scenario.second, scenario.first);
  const refusal = createDesignApprovalBinding({ featureId: FEATURE, receipts: reversed, currentSources: scenario.currentSources });
  assert.equal(refusal.ok, false);
  assert.equal(refusal.code, "DAB-REVIEW-CHAIN");
  assert.ok(refusal.causes.length > 0);
  assert.deepStrictEqual(refusal.causes, chainCauses(FEATURE, reversed, scenario.currentSources));
  assert.ok(refusal.causes.includes("DCC-REVIEW-DELTA-CHAIN"));
  assertRefusal(refusal, "DAB-REVIEW-CHAIN", chainCauses(FEATURE, reversed, scenario.currentSources));
});

/** L3: a third round over the delta scenario (another Spec change), with the given open findings. */
function thirdRoundScenario(openFindingIds, sources = sourcesWith({ spec: "spec-v3" })) {
  const base = deltaScenario();
  const made = createDesignReviewReceipt({
    featureId: FEATURE, previous: { path: base.second.path, bytes: base.second.bytes }, sources, reviewer: REVIEWER,
    report: { path: `${DIR}/review/design-review-3.md`, sha256: digestOf("report-3") }, openFindingIds, reviewedAt: "2026-10-07T12:00:00.000Z",
  });
  assert.equal(made.ok, true, `fixture: U2 must accept the round-3 receipt (${made.code})`);
  const third = { path: `${DIR}/review/design-review-3.json`, bytes: made.bytes, sha256: made.sha256 };
  return { ...base, third, receipts: [base.first, base.second, third], currentSources: sources };
}

test("L3: delta rounds until pass - a three-round chain binds with three ascending entries and the latest round's verdict", () => {
  const passing = create(thirdRoundScenario([]));
  assert.equal(passing.ok, true, JSON.stringify(passing));
  assert.deepStrictEqual(passing.binding.reviewReceipts.map((entry) => entry.round), [1, 2, 3]);
  assert.deepStrictEqual([passing.binding.verdict, passing.binding.openFindingIds], ["pass", []]);
  const open = create(thirdRoundScenario(["F-4"]));
  assert.equal(open.ok, true, JSON.stringify(open));
  assert.deepStrictEqual([open.binding.verdict, open.binding.openFindingIds], ["open-findings", ["F-4"]], "the binding records the open set; the presentation gate, not the binding, refuses it");
});

test("L3 + decision Z: drift after a round-3 delta is carried as unreviewedSourceDelta, and a round-1-only binding still may not carry one", () => {
  const scenario = { ...thirdRoundScenario([]), currentSources: sourcesWith({ spec: "spec-v4" }) };
  const drifted = create(scenario);
  assert.equal(drifted.ok, true, JSON.stringify(drifted));
  assert.deepStrictEqual(drifted.binding.unreviewedSourceDelta.map((entry) => entry.path), [SPEC_PATH]);
  assert.equal(validateDesignApprovalBinding(drifted.binding).ok, true);
});

test("PO 2026-11-09 + L3: a delta over unchanged sources that withdraws the open findings binds as pass with two entries", () => {
  const sources = sourcesWith();
  const first = initialReceipt(sources, ["F-1"]);
  const second = deltaReceipt(first, sources, []);
  const bound = createDesignApprovalBinding({ featureId: FEATURE, receipts: asInput(first, second), currentSources: sources });
  assert.equal(bound.ok, true, JSON.stringify(bound));
  assert.deepStrictEqual([bound.binding.verdict, bound.binding.reviewReceipts.length, Object.hasOwn(bound.binding, "unreviewedSourceDelta")], ["pass", 2, false]);
});

test("U3-8: a featureId different from the receipts' (feat-y) is DAB-REVIEW-CHAIN with DCC-REVIEW-RECEIPT-BINDING, on create and on verify", () => {
  const scenario = passScenario();
  const refusal = createDesignApprovalBinding({ featureId: "feat-y", receipts: asInput(...scenario.receipts), currentSources: scenario.currentSources });
  assertRefusal(refusal, "DAB-REVIEW-CHAIN", ["DCC-REVIEW-RECEIPT-BINDING"]);
  assert.deepStrictEqual(refusal.causes, chainCauses("feat-y", asInput(...scenario.receipts), scenario.currentSources));
  const created = mustRequest(mustCreate(scenario));
  assertRefusal(verify(created.request, scenario, { featureId: "feat-y" }), "DAB-REVIEW-CHAIN", ["DCC-REVIEW-RECEIPT-BINDING"]);
  const tampered = { ...created.request, bindingSha256: digestOf("forged-binding") };
  assertRefusal(verify(tampered, scenario, { featureId: "feat-y" }), "DAB-REVIEW-CHAIN", ["DCC-REVIEW-RECEIPT-BINDING"]);
});

// ---------------------------------------------------------------------------
// U3-9, U3-10: the request and its intent
// ---------------------------------------------------------------------------

test("U3-9: the request is the closed object with the exact intent from createPoApprovalIntent, and intentSha256 is that intent's digest", () => {
  const made = mustCreate(deltaScenario());
  const created = createDesignApprovalRequest({ binding: made.binding, candidate: CANDIDATE });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.deepStrictEqual(Object.keys(created).sort(), ["intentSha256", "ok", "request"]);
  assert.deepStrictEqual(Object.keys(created.request).sort(), ["approvalIntent", "binding", "bindingSha256", "schema"]);
  assert.equal(created.request.schema, "pipeline.design-approval-request.v1");
  assert.deepStrictEqual(created.request.binding, made.binding);
  assert.equal(created.request.bindingSha256, made.bindingSha256);
  const expected = createPoApprovalIntent({
    kind: "design-approval",
    featureId: FEATURE,
    planSha256: made.binding.sources.prd.sha256,
    specSha256: made.binding.sources.spec.sha256,
    candidate: CANDIDATE,
    policyRevision: "design-approval-v1",
    subjectSha256: made.bindingSha256,
    decision: "approve",
  });
  assert.deepStrictEqual(created.request.approvalIntent, { value: expected.value, sha256: expected.sha256 });
  assert.deepStrictEqual(created.request.approvalIntent.value, {
    schema: "pipeline.po-approval-intent.v1",
    kind: "design-approval",
    featureId: FEATURE,
    planSha256: made.binding.sources.prd.sha256,
    specSha256: made.binding.sources.spec.sha256,
    candidate: CANDIDATE,
    policyRevision: "design-approval-v1",
    subjectSha256: made.bindingSha256,
    decision: "approve",
  });
  assert.equal(created.intentSha256, expected.sha256);
});

test("U3-9b: a request over an invalid binding is refused with the binding's DAB-SHAPE", () => {
  const made = mustCreate(passScenario());
  assertRefusal(createDesignApprovalRequest({ binding: { ...made.binding, courseId: "c-1" }, candidate: CANDIDATE }), "DAB-SHAPE");
});

test("U3-10: a candidate whose commit equals its tree, or whose commit is 39 hex digits, is DAB-INTENT", () => {
  const made = mustCreate(passScenario());
  const same = "c".repeat(40);
  assertRefusal(createDesignApprovalRequest({ binding: made.binding, candidate: { commit: same, tree: same } }), "DAB-INTENT");
  assertRefusal(createDesignApprovalRequest({ binding: made.binding, candidate: { commit: "a".repeat(39), tree: "b".repeat(40) } }), "DAB-INTENT");
  assertRefusal(createDesignApprovalRequest({ binding: made.binding, candidate: null }), "DAB-INTENT");
  assertRefusal(createDesignApprovalRequest({ binding: made.binding, candidate: { ...CANDIDATE, extra: "x" } }), "DAB-INTENT");
});

test("U3-10b: a request whose own intent carries an unusable candidate is DAB-INTENT at verify (the recomputation throws)", () => {
  const scenario = passScenario();
  const created = mustRequest(mustCreate(scenario));
  const forged = structuredClone(created.request);
  forged.approvalIntent.value.candidate = { commit: "d".repeat(40), tree: "d".repeat(40) };
  assertRefusal(verify(forged, scenario), "DAB-INTENT");
});

// ---------------------------------------------------------------------------
// U3-11: verify happy paths and the recomputation (steps 4 and 5)
// ---------------------------------------------------------------------------

test("U3-11: verify accepts a request over unchanged receipts and sources and returns the closed result", () => {
  for (const scenario of [passScenario(), deltaScenario()]) {
    const made = mustCreate(scenario);
    const created = mustRequest(made);
    const verified = verify(created.request, scenario);
    assert.deepStrictEqual(Object.keys(verified).sort(), ["bindingSha256", "candidate", "intentSha256", "ok", "openFindingIds", "verdict"]);
    assert.deepStrictEqual(verified, {
      ok: true,
      bindingSha256: made.bindingSha256,
      intentSha256: created.intentSha256,
      candidate: CANDIDATE,
      verdict: made.binding.verdict,
      openFindingIds: made.binding.openFindingIds,
    });
  }
});

test("U3-11b: a source drift after an initial receipt since the request was made is the recomputation's DAB-REVIEW-CHAIN, passed through", () => {
  const scenario = passScenario();
  const created = mustRequest(mustCreate(scenario));
  const drifted = { ...scenario, currentSources: sourcesWith({ design: "design-v2" }) };
  assertRefusal(verify(created.request, drifted), "DAB-REVIEW-CHAIN", ["DCC-REVIEW-RECEIPT-BINDING"]);
});

test("U3-11c: a source drift after a delta receipt since the request was made recomputes a different binding, so DAB-BINDING-DRIFT", () => {
  const scenario = deltaScenario();
  const created = mustRequest(mustCreate(scenario));
  const drifted = driftScenario();
  assert.deepStrictEqual(drifted.receipts, scenario.receipts, "fixture: same receipts");
  assertRefusal(verify(created.request, drifted), "DAB-BINDING-DRIFT");
});

test("U3-11d: a receipt that no longer parses at verify time is the recomputation's DAB-RECEIPT, passed through", () => {
  const scenario = passScenario();
  const created = mustRequest(mustCreate(scenario));
  const pretty = [{ path: RECEIPT_1, bytes: prettyPrinted(scenario.first) }];
  assertRefusal(verifyDesignApprovalRequest({ request: created.request, featureId: FEATURE, receipts: pretty, currentSources: scenario.currentSources }), "DAB-RECEIPT", ["DRR-NONCANONICAL"]);
});

// ---------------------------------------------------------------------------
// U3-12 .. U3-14: tampering
// ---------------------------------------------------------------------------

test("U3-12: a binding with its open findings emptied (and its digest and intent recomputed to match) is DAB-BINDING-DRIFT", () => {
  const scenario = deltaScenario();
  const real = mustCreate(scenario);
  const forgedBinding = { ...structuredClone(real.binding), verdict: "pass", openFindingIds: [] };
  assert.equal(validateDesignApprovalBinding(forgedBinding).ok, true, "fixture: the forgery is a valid binding on its own");
  const forged = requestFor(forgedBinding);
  assert.equal(forged.bindingSha256, bindingShaOf(forgedBinding));
  assertRefusal(verify(forged, scenario), "DAB-BINDING-DRIFT");
});

test("U3-13: an altered bindingSha256 is DAB-BINDING-DRIFT", () => {
  const scenario = deltaScenario();
  const created = mustRequest(mustCreate(scenario));
  assertRefusal(verify({ ...created.request, bindingSha256: digestOf("forged-binding") }, scenario), "DAB-BINDING-DRIFT");
});

test("U3-14: an intent that differs from the recomputed one (decision reject, subject, plan digest, feature, own digest) is DAB-INTENT-DRIFT", () => {
  const scenario = deltaScenario();
  const real = mustCreate(scenario);
  const variants = {
    "decision reject": requestFor(real.binding, { decision: "reject" }),
    "altered subjectSha256": requestFor(real.binding, { subjectSha256: digestOf("other-subject") }),
    "altered planSha256": requestFor(real.binding, { planSha256: digestOf("other-plan") }),
    "other featureId": requestFor(real.binding, { featureId: "feat-y" }),
  };
  const tamperedDigest = structuredClone(mustRequest(real).request);
  tamperedDigest.approvalIntent.sha256 = digestOf("tampered-intent");
  variants["altered intent sha256"] = tamperedDigest;
  for (const [label, request] of Object.entries(variants)) {
    assertRefusal(verify(request, scenario), "DAB-INTENT-DRIFT", [], label);
  }
  assert.deepStrictEqual(verify(requestFor(real.binding), scenario).ok, true, "control: the same hand-built request without a deviation verifies");
});

// ---------------------------------------------------------------------------
// U3-15 .. U3-17: the legacy distinction
// ---------------------------------------------------------------------------

test("U3-15: a legacy design-workflow-package intent is DAB-LEGACY-KIND (remedy DWP2-LEGACY-APPROVED-REREAD); any other kind is DAB-KIND", () => {
  const scenario = deltaScenario();
  const real = mustCreate(scenario);
  for (const policyRevision of ["design-workflow-package-v1", "design-workflow-package-v2"]) {
    const legacy = requestFor(real.binding, { kind: "design-workflow-package", policyRevision });
    assertRefusal(verify(legacy, scenario), "DAB-LEGACY-KIND", [LEGACY_REMEDY]);
  }
  const other = requestFor(real.binding, { kind: "other-kind" });
  assertRefusal(verify(other, scenario), "DAB-KIND");
  const wrongPolicy = requestFor(real.binding, { policyRevision: "design-approval-v2" });
  assertRefusal(verify(wrongPolicy, scenario), "DAB-KIND");
  const legacyTampered = { ...requestFor(real.binding, { kind: "design-workflow-package", policyRevision: "design-workflow-package-v1" }), bindingSha256: digestOf("forged-binding") };
  assertRefusal(verify(legacyTampered, scenario), "DAB-LEGACY-KIND", [LEGACY_REMEDY]);
  const legacyOtherFeature = requestFor(real.binding, { kind: "design-workflow-package", policyRevision: "design-workflow-package-v1" });
  assertRefusal(verify(legacyOtherFeature, scenario, { featureId: "feat-y" }), "DAB-LEGACY-KIND", [LEGACY_REMEDY]);
});

function intentWith(overrides) {
  return createPoApprovalIntent({
    kind: "design-approval",
    featureId: FEATURE,
    planSha256: digestOf("plan"),
    specSha256: digestOf("spec"),
    candidate: CANDIDATE,
    policyRevision: "design-approval-v1",
    subjectSha256: digestOf("subject"),
    decision: "approve",
    ...overrides,
  });
}

/** The contract does not say whether the classifier takes the intent VALUE or the { value, sha256 } pair; both are pinned. */
function assertIntentClass(intent, expected, label) {
  assert.equal(classifyDesignApprovalIntent(intent.value), expected, `${label} (bare value)`);
  assert.equal(classifyDesignApprovalIntent({ value: intent.value, sha256: intent.sha256 }), expected, `${label} ({ value, sha256 })`);
}

test("U3-16: the intent classifier tells the new intent, both legacy intents and everything else apart", () => {
  assertIntentClass(intentWith({}), "design-approval", "new intent");
  assertIntentClass(intentWith({ kind: "design-workflow-package", policyRevision: "design-workflow-package-v1" }), "legacy-design-workflow-package", "legacy v1");
  assertIntentClass(intentWith({ kind: "design-workflow-package", policyRevision: "design-workflow-package-v2" }), "legacy-design-workflow-package", "legacy v2");
  assertIntentClass(intentWith({ policyRevision: "design-workflow-package-v1" }), "unknown", "new kind with a legacy policy");
  assertIntentClass(intentWith({ kind: "design-workflow-package", policyRevision: "design-approval-v1" }), "unknown", "legacy kind with the new policy");
  assertIntentClass(intentWith({ policyRevision: "design-approval-v2" }), "unknown", "new kind with another policy revision");
  assertIntentClass(intentWith({ kind: "design-workflow-package", policyRevision: "design-workflow-package-v3" }), "unknown", "legacy kind with another policy revision");
  assertIntentClass(intentWith({ kind: "other-kind" }), "unknown", "another kind");
  const wrongSchema = intentWith({});
  const altered = { value: { ...wrongSchema.value, schema: "pipeline.po-approval-intent.v2" }, sha256: wrongSchema.sha256 };
  assert.equal(classifyDesignApprovalIntent(altered.value), "unknown", "new intent with another schema (bare value)");
  assert.equal(classifyDesignApprovalIntent(altered), "unknown", "new intent with another schema ({ value, sha256 })");
  for (const garbage of [null, undefined, {}, [], "design-approval", 42]) assert.equal(classifyDesignApprovalIntent(garbage), "unknown");
});

const PROOF = {
  schema: "pipeline.po-approval-proof.v1",
  intentSha256: digestOf("intent"),
  keyReference: "po-key-1",
  publicKey: "PUBLIC-KEY-PLACEHOLDER",
  signatureBase64: "c2lnbmF0dXJl",
};

const NEW_RECORD = {
  schema: "pipeline.design-approval.v1",
  mode: "signature",
  approvedBy: "verified:po-key-1",
  approvedAt: "2026-10-07T12:00:00.000Z",
  bindingSha256: digestOf("binding"),
  intentSha256: digestOf("intent"),
  proofSha256: digestOf("proof"),
  proof: PROOF,
};

const LEGACY_RECORD = {
  schema: "pipeline.design-workflow-package-approval.v1",
  mode: "signature",
  approvedBy: "verified:po-key-1",
  approvedAt: "2026-10-07T12:00:00.000Z",
  packageSha256: digestOf("package"),
  intentSha256: digestOf("intent"),
  proofSha256: digestOf("proof"),
  proof: PROOF,
};

test("U3-17: the record classifier tells the new record, the legacy record, an invalid hybrid and everything else apart", () => {
  assert.equal(classifyDesignApprovalRecord(structuredClone(NEW_RECORD)), "design-approval");
  assert.equal(classifyDesignApprovalRecord(structuredClone(LEGACY_RECORD)), "legacy-design-workflow-package");
  assert.equal(classifyDesignApprovalRecord({ ...structuredClone(LEGACY_RECORD), advisorException: { reason: "recorded exception" } }), "legacy-design-workflow-package", "a legacy record may carry its advisorException");
  assert.equal(classifyDesignApprovalRecord({ ...structuredClone(NEW_RECORD), packageSha256: digestOf("package") }), "invalid");
  assert.equal(classifyDesignApprovalRecord({ ...structuredClone(NEW_RECORD), advisorException: { reason: "recorded exception" } }), "invalid");
  assert.equal(classifyDesignApprovalRecord({ schema: "pipeline.something-else.v1" }), "unknown");
  for (const garbage of [null, undefined, {}, [], "record", 42]) assert.equal(classifyDesignApprovalRecord(garbage), "unknown");
});

// ---------------------------------------------------------------------------
// U3-18: the request is closed (verify step 1 wins over every later step)
// ---------------------------------------------------------------------------

test("U3-18: a request with an advisorException or packageSha256 key, or without bindingSha256, is DAB-SHAPE; shape beats the intent check", () => {
  const scenario = deltaScenario();
  const created = mustRequest(mustCreate(scenario));
  assertRefusal(verify({ ...created.request, advisorException: { reason: "x" } }, scenario), "DAB-SHAPE");
  assertRefusal(verify({ ...created.request, packageSha256: digestOf("package") }, scenario), "DAB-SHAPE");
  assertRefusal(verify({ ...created.request, extra: "x" }, scenario), "DAB-SHAPE");
  const { bindingSha256: _omitted, ...withoutBindingSha } = created.request;
  assertRefusal(verify(withoutBindingSha, scenario), "DAB-SHAPE");
  const { approvalIntent: _omittedIntent, ...withoutIntent } = created.request;
  assertRefusal(verify(withoutIntent, scenario), "DAB-SHAPE");
  const legacyWithExtra = { ...requestFor(created.request.binding, { kind: "design-workflow-package", policyRevision: "design-workflow-package-v1" }), advisorException: { reason: "x" } };
  assertRefusal(verify(legacyWithExtra, scenario), "DAB-SHAPE");
  const invalidBinding = { ...structuredClone(created.request.binding), courseId: "c-1" };
  assertRefusal(verify({ ...created.request, binding: invalidBinding, bindingSha256: bindingShaOf(invalidBinding) }, scenario), "DAB-SHAPE");
});

// ---------------------------------------------------------------------------
// U3-19: import rule (contract header: U3 imports U1, U2 and po-approval-proof.mjs)
// ---------------------------------------------------------------------------

test("U3-19: the module imports only node:crypto, the U1 and U2 modules and po-approval-proof (import rule of the contract header)", () => {
  const source = readFileSync(new URL("./design-approval-binding.mjs", import.meta.url), "utf8");
  const specifiers = [...source.matchAll(/\bfrom\s*["']([^"']+)["']/gu)].map((match) => match[1]);
  assert.deepStrictEqual([...new Set(specifiers)].sort(), ["./design-consistency-check.mjs", "./design-review-receipt.mjs", "./po-approval-proof.mjs", "node:crypto"]);
});

// ---------------------------------------------------------------------------
// U3-20: a companion deleted after a round-2 receipt (U3 Critic round 1, F1 and
// ruling (7), derived from decision Z). Contract section 4 ("no null sha256" in
// sources) and section 6 ("an absent current file has currentSha256: null") meet
// here: the deleted companion leaves binding.sources and appears in the delta.
// Each case first builds its unmutated input and asserts it is accepted.
// ---------------------------------------------------------------------------

/** The sources with exactly one companion's digest nulled: the file is gone from the working tree. */
function withDeletedCompanion(sources, path) {
  assert.ok(sources.companions.some((companion) => companion.path === path), `fixture: ${path} is a bound companion`);
  return {
    prd: sources.prd,
    spec: sources.spec,
    companions: sources.companions.map((companion) => (companion.path === path ? { path: companion.path, sha256: null } : companion)),
  };
}

test("U3-20: a companion deleted after a round-2 receipt is omitted from binding.sources and listed in unreviewedSourceDelta with a null current digest", () => {
  const base = deltaScenario();
  const unmutated = mustCreate(base);
  assert.deepStrictEqual(unmutated.binding.sources, base.deltaSources, "fixture: the unmutated input binds all three companions");
  assert.equal(Object.hasOwn(unmutated.binding, "unreviewedSourceDelta"), false, "fixture: the unmutated input has no unreviewed delta");
  for (const { path, sha256: reviewedSha256 } of base.deltaSources.companions) {
    assert.match(reviewedSha256, /^[a-f0-9]{64}$/u);
    const scenario = { ...base, currentSources: withDeletedCompanion(base.currentSources, path) };
    assert.deepStrictEqual(chainCauses(FEATURE, asInput(...scenario.receipts), scenario.currentSources), [], `fixture: U1 reports no inconsistency after a delta receipt (${path} deleted)`);
    const made = create(scenario);
    assert.equal(made.ok, true, `${path} deleted: ${JSON.stringify(made)}`);
    assert.deepStrictEqual(Object.keys(made).sort(), ["binding", "bindingSha256", "ok"]);
    const expected = {
      schema: "pipeline.design-approval-binding.v1",
      featureId: FEATURE,
      sources: {
        prd: base.deltaSources.prd,
        spec: base.deltaSources.spec,
        companions: base.deltaSources.companions.filter((companion) => companion.path !== path),
      },
      reviewReceipts: [
        { path: RECEIPT_1, sha256: base.first.sha256, round: 1 },
        { path: RECEIPT_2, sha256: base.second.sha256, round: 2 },
      ],
      verdict: "open-findings",
      openFindingIds: ["F-3"],
      unreviewedSourceDelta: [{ path, reviewedSha256, currentSha256: null }],
    };
    assert.equal(made.binding.sources.companions.some((companion) => companion.path === path), false, `${path} is omitted from binding.sources`);
    assert.deepStrictEqual(made.binding, expected, `${path} deleted`);
    assert.equal(made.bindingSha256, bindingShaOf(expected));
    assert.deepStrictEqual(validateDesignApprovalBinding(made.binding), { ok: true, bindingSha256: made.bindingSha256 });
    const created = mustRequest(made);
    assert.deepStrictEqual(verify(created.request, scenario), {
      ok: true,
      bindingSha256: made.bindingSha256,
      intentSha256: created.intentSha256,
      candidate: CANDIDATE,
      verdict: "open-findings",
      openFindingIds: ["F-3"],
    }, `${path} deleted: the request round-trips`);
  }
});

test("U3-20b: an absent PRD or an absent Spec after a round-2 receipt stays a refusal (DAB-SHAPE), because the approval intent binds both digests", () => {
  const base = deltaScenario();
  mustCreate(base);
  const { prd, spec, companions } = base.currentSources;
  const variants = {
    "absent PRD": { prd: { path: prd.path, sha256: null }, spec, companions },
    "absent Spec": { prd, spec: { path: spec.path, sha256: null }, companions },
  };
  for (const [label, currentSources] of Object.entries(variants)) {
    assertRefusal(create({ ...base, currentSources }), "DAB-SHAPE", [], label);
  }
});

test("U3-20c: a companion deleted after an initial (round-1) receipt stays DAB-REVIEW-CHAIN with DCC-REVIEW-RECEIPT-BINDING (the delta review is still owed)", () => {
  const base = passScenario();
  mustCreate(base);
  for (const { path } of base.sources.companions) {
    const scenario = { ...base, currentSources: withDeletedCompanion(base.currentSources, path) };
    const refusal = create(scenario);
    assertRefusal(refusal, "DAB-REVIEW-CHAIN", ["DCC-REVIEW-RECEIPT-BINDING"], `${path} deleted`);
    assert.deepStrictEqual(refusal.causes, chainCauses(FEATURE, asInput(...scenario.receipts), scenario.currentSources), `${path} deleted: the causes are what the real U1 check reports`);
  }
});

// ---------------------------------------------------------------------------
// U3-21: negative pins for the validator rules that carry decisions U and Z
// (U3 Critic round 1, F2, QG-11). Each mutation is applied alone to a fresh copy
// of a binding that is first asserted to be accepted.
// ---------------------------------------------------------------------------

/** A valid round-2 binding with two open findings and no unreviewed delta. */
function plainBinding() {
  const binding = structuredClone(mustCreate(deltaScenario()).binding);
  binding.openFindingIds = ["F-3", "F-5"];
  return binding;
}

/** A valid round-2 binding with two open findings and a three-entry unreviewedSourceDelta over bound paths. */
function driftBinding() {
  const binding = structuredClone(mustCreate(driftScenario()).binding);
  binding.openFindingIds = ["F-3", "F-5"];
  return binding;
}

/** A valid round-2 binding whose delta is the deletion shape: one entry for a path the sources do not bind. */
function deletionBinding() {
  const binding = plainBinding();
  binding.unreviewedSourceDelta = [{ path: `${DIR}/gone.md`, reviewedSha256: digestOf("gone"), currentSha256: null }];
  return binding;
}

/** Entries for unbound paths, ascending by path, each a deletion: the only way to build a long valid delta. */
const deletionEntries = (count) => Array.from({ length: count }, (_, index) => ({
  path: `${DIR}/gone/file-${String(index).padStart(3, "0")}.md`,
  reviewedSha256: digestOf(`gone-${index}`),
  currentSha256: null,
}));

const strictlyAscending = (list) => list.every((entry, index) => index === 0 || entry > list[index - 1]);

function assertMutationsRefused(makeBase, mutations) {
  const base = makeBase();
  assert.deepStrictEqual(validateDesignApprovalBinding(base), { ok: true, bindingSha256: bindingShaOf(base) }, "fixture: the unmutated binding is accepted");
  for (const [label, mutate] of Object.entries(mutations)) {
    const forged = structuredClone(base);
    mutate(forged);
    assert.notDeepStrictEqual(forged, base, `fixture: the mutation changes the binding (${label})`);
    assertRefusal(validateDesignApprovalBinding(forged), "DAB-SHAPE", [], label);
  }
}

test("U3-21: a verdict that disagrees with the open-finding list (pass with findings, open-findings with none) is DAB-SHAPE", () => {
  assertMutationsRefused(plainBinding, {
    "verdict pass with a non-empty openFindingIds": (b) => { b.verdict = "pass"; },
    "verdict open-findings with an empty openFindingIds": (b) => { b.openFindingIds = []; },
  });
});

test("U3-21b: an untruthful unreviewedSourceDelta entry (reviewed digest equals current digest; current digest differs from the binding's own) is DAB-SHAPE", () => {
  assertMutationsRefused(driftBinding, {
    "reviewedSha256 equals currentSha256": (b) => { b.unreviewedSourceDelta[0].reviewedSha256 = b.unreviewedSourceDelta[0].currentSha256; },
    "currentSha256 differs from the binding's own digest for the path": (b) => { b.unreviewedSourceDelta[0].currentSha256 = digestOf("not-the-bound-digest"); },
    "currentSha256 null for a path the sources bind": (b) => { b.unreviewedSourceDelta[0].currentSha256 = null; },
  });
});

test("U3-21c: a binding path that is not a SafePath (absolute, with .., with a backslash) is DAB-SHAPE", () => {
  const badForms = {
    absolute: (path) => `/${path}`,
    "parent traversal": (path) => `../${path}`,
    backslash: (path) => path.replaceAll("/", "\\"),
  };
  const mutations = {};
  for (const [form, bad] of Object.entries(badForms)) {
    mutations[`PRD path ${form}`] = (b) => { b.sources.prd.path = bad(b.sources.prd.path); };
    mutations[`receipt path ${form}`] = (b) => { b.reviewReceipts[0].path = bad(b.reviewReceipts[0].path); };
  }
  assertMutationsRefused(plainBinding, mutations);
  const deltaMutations = {};
  for (const [form, bad] of Object.entries(badForms)) {
    deltaMutations[`delta path ${form}`] = (b) => { b.unreviewedSourceDelta[0].path = bad(b.unreviewedSourceDelta[0].path); };
  }
  assertMutationsRefused(deletionBinding, deltaMutations);
});

test("U3-21d: a PRD path equal to the Spec path, a companion equal to the PRD or Spec path, or companions not strictly ascending is DAB-SHAPE", () => {
  assertMutationsRefused(plainBinding, {
    "PRD path equal to the Spec path": (b) => { b.sources.prd.path = b.sources.spec.path; },
    "companion equal to the PRD path": (b) => {
      b.sources.companions[0].path = b.sources.prd.path;
      assert.ok(strictlyAscending(b.sources.companions.map(({ path }) => path)), "fixture: only the overlap is wrong, the order is still ascending");
    },
    "companion equal to the Spec path": (b) => {
      b.sources.companions[1].path = b.sources.spec.path;
      assert.ok(strictlyAscending(b.sources.companions.map(({ path }) => path)), "fixture: only the overlap is wrong, the order is still ascending");
    },
    "companions in descending order": (b) => { b.sources.companions.reverse(); },
    "two adjacent companions with the same path": (b) => { b.sources.companions[1] = { ...b.sources.companions[0] }; },
  });
});

test("U3-21e: an openFindingIds list with duplicates, in the wrong order or holding an id outside the finding-id pattern is DAB-SHAPE", () => {
  assertMutationsRefused(plainBinding, {
    "duplicate ids": (b) => { b.openFindingIds = ["F-3", "F-3"]; },
    "unsorted ids": (b) => { b.openFindingIds = ["F-5", "F-3"]; },
    "id without a hyphenated segment": (b) => { b.openFindingIds = ["F3"]; },
    "lowercase id": (b) => { b.openFindingIds = ["f-3"]; },
    "id with a trailing space": (b) => { b.openFindingIds = ["F-3 "]; },
    "id that is only a prefix": (b) => { b.openFindingIds = ["F-"]; },
    "non-string id": (b) => { b.openFindingIds = [3]; },
  });
});

test("U3-21f: an unreviewedSourceDelta of 133 entries is DAB-SHAPE, while 132 otherwise valid entries are accepted (the size cap)", () => {
  const withEntries = (count) => () => {
    const binding = plainBinding();
    binding.unreviewedSourceDelta = deletionEntries(count);
    return binding;
  };
  assertMutationsRefused(withEntries(132), {
    "133 entries": (b) => { b.unreviewedSourceDelta = deletionEntries(133); },
  });
});

// U3-T3: the remaining SafePath forms and the finding-id size caps.
const padTo = (path, length) => `${path}${"x".repeat(length - path.length)}`;

const safePathForms = {
  "drive letter with a slash": () => "C:/x.md",
  "lowercase drive letter without a slash": () => "c:x.md",
  "trailing slash": (path) => `${path}/`,
  "empty segment": () => "a//b.md",
  "dot segment": () => "a/./b.md",
  "NUL character": (path) => `${path}\0`,
  "leading whitespace": (path) => ` ${path}`,
  "trailing whitespace": (path) => `${path} `,
  "length 0": () => "",
  "length 241": (path) => padTo(path, 241),
};

test("U3-21g: a drive-letter, trailing-slash, empty-segment, dot-segment, NUL, whitespace, empty or 241-character path is DAB-SHAPE on a companion, a receipt and a delta path", () => {
  const lastCompanion = (b) => b.sources.companions[b.sources.companions.length - 1];
  const companionMutations = {};
  const receiptMutations = {};
  const deltaMutations = {};
  for (const [form, bad] of Object.entries(safePathForms)) {
    companionMutations[`companion path ${form}`] = (b) => { lastCompanion(b).path = bad(lastCompanion(b).path); };
    receiptMutations[`receipt path ${form}`] = (b) => { b.reviewReceipts[0].path = bad(b.reviewReceipts[0].path); };
    deltaMutations[`delta path ${form}`] = (b) => { b.unreviewedSourceDelta[0].path = bad(b.unreviewedSourceDelta[0].path); };
  }
  assertMutationsRefused(plainBinding, { ...companionMutations, ...receiptMutations });
  assertMutationsRefused(deletionBinding, deltaMutations);
});

test("U3-21h: a 240-character path is accepted on a companion, a receipt and a delta path, while one more character is DAB-SHAPE", () => {
  const cases = {
    companion: [plainBinding, (b) => b.sources.companions[b.sources.companions.length - 1]],
    receipt: [plainBinding, (b) => b.reviewReceipts[0]],
    delta: [deletionBinding, (b) => b.unreviewedSourceDelta[0]],
  };
  for (const [name, [make, read]] of Object.entries(cases)) {
    const boundaryBase = () => {
      const binding = make();
      read(binding).path = padTo(read(binding).path, 240);
      return binding;
    };
    assertMutationsRefused(boundaryBase, {
      [`${name} path of 241 characters`]: (b) => { read(b).path = `${read(b).path}x`; },
    });
  }
});

test("U3-21i: an 81-character finding id and a list of 65 ids are DAB-SHAPE, while 80 characters and 64 ids are accepted", () => {
  const idOfLength = (length) => `F-${"A".repeat(length - 2)}`;
  const idList = (count) => Array.from({ length: count }, (_, index) => `F-${String(index).padStart(3, "0")}`);
  const withIds = (ids) => () => {
    const binding = plainBinding();
    binding.openFindingIds = ids;
    return binding;
  };
  assert.equal(idOfLength(80).length, 80);
  assert.equal(idOfLength(81).length, 81);
  assertMutationsRefused(withIds([idOfLength(80)]), {
    "id of 81 characters": (b) => { b.openFindingIds = [idOfLength(81)]; },
  });
  assertMutationsRefused(withIds(idList(64)), {
    "65 ids": (b) => { b.openFindingIds = idList(65); },
  });
});

// ----------------------------------------------------------------------------- feature-directory path rebind (slice 2)

const MOVED_DIR = "specs/feat-x-moved";
const movePath = (path) => `${MOVED_DIR}${path.slice(DIR.length)}`;
/** The same files at another feature directory: every path moved, every digest kept. */
function movedSources(sources) {
  return {
    prd: { path: movePath(sources.prd.path), sha256: sources.prd.sha256 },
    spec: { path: movePath(sources.spec.path), sha256: sources.spec.sha256 },
    companions: sources.companions.map(({ path, sha256: digest }) => ({ path: movePath(path), sha256: digest })),
  };
}
const movedScenario = (scenario) => ({ ...scenario, currentSources: movedSources(scenario.currentSources) });

test("U3-22: rebind-equal moved sources give a binding with the closed pathRebind {fromDir, toDir} and a digest different from the pre-move binding", () => {
  const scenario = passScenario();
  const before = mustCreate(scenario);
  const after = mustCreate(movedScenario(scenario));
  assert.deepStrictEqual(after.binding.pathRebind, { fromDir: DIR, toDir: MOVED_DIR });
  assert.deepStrictEqual(Object.keys(after.binding.pathRebind).sort(), ["fromDir", "toDir"]);
  assert.equal(after.binding.sources.prd.path, `${MOVED_DIR}/prd_feat-x.md`);
  assert.equal(after.binding.reviewReceipts[0].path, RECEIPT_1, "the receipt files stay where they are");
  assert.notEqual(after.bindingSha256, before.bindingSha256);
  assert.equal(after.bindingSha256, bindingShaOf(after.binding));
  assert.equal(validateDesignApprovalBinding(after.binding).ok, true);
});

test("U3-22b: a delta receipt followed by a byte-identical move records pathRebind and no unreviewedSourceDelta", () => {
  const made = mustCreate(movedScenario(deltaScenario()));
  assert.deepStrictEqual(made.binding.pathRebind, { fromDir: DIR, toDir: MOVED_DIR });
  assert.equal(Object.hasOwn(made.binding, "unreviewedSourceDelta"), false);
});

test("U3-23: without a rebind the binding bytes and digest are exactly the unchanged ones (no pathRebind key)", () => {
  const scenario = passScenario();
  const made = mustCreate(scenario);
  const expected = {
    schema: "pipeline.design-approval-binding.v1",
    featureId: FEATURE,
    sources: structuredClone(scenario.currentSources),
    reviewReceipts: [{ path: RECEIPT_1, sha256: scenario.first.sha256, round: 1 }],
    verdict: "pass",
    openFindingIds: [],
  };
  assert.equal(Object.hasOwn(made.binding, "pathRebind"), false);
  assert.equal(canonical(made.binding), canonical(expected));
  assert.equal(made.bindingSha256, bindingShaOf(expected));
});

test("U3-24: a request created before the move is DAB-BINDING-DRIFT after the move", () => {
  const scenario = passScenario();
  const request = mustRequest(mustCreate(scenario)).request;
  assertRefusal(verify(request, movedScenario(scenario)), "DAB-BINDING-DRIFT");
});

test("U3-25: a request created after the move verifies against the moved sources", () => {
  const moved = movedScenario(passScenario());
  const request = mustRequest(mustCreate(moved)).request;
  const verified = verify(request, moved);
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.equal(verified.bindingSha256, request.bindingSha256);
});

test("U3-26: a moved source with one changed hash is the existing refusal and records no pathRebind", () => {
  const scenario = passScenario();
  const changed = movedSources(sourcesWith({ design: "design-v2" }));
  const result = create(scenario, { currentSources: changed });
  assertRefusal(result, "DAB-REVIEW-CHAIN", ["DCC-REVIEW-RECEIPT-BINDING"]);
  assert.equal(Object.hasOwn(result, "binding"), false);
});

test("U3-27: validate accepts pathRebind only with exactly two distinct safe-path strings that are the directory of the bound sources", () => {
  const base = mustCreate(movedScenario(passScenario())).binding;
  assert.equal(validateDesignApprovalBinding(base).ok, true);
  const refused = (label, mutate) => {
    const binding = structuredClone(base);
    mutate(binding);
    assertRefusal(validateDesignApprovalBinding(binding), "DAB-SHAPE", [], label);
  };
  refused("extra key", (b) => { b.pathRebind.reason = "x"; });
  refused("missing toDir", (b) => { delete b.pathRebind.toDir; });
  refused("traversal", (b) => { b.pathRebind.fromDir = "../x"; });
  refused("absolute", (b) => { b.pathRebind.fromDir = "/specs/feat-x"; });
  refused("backslash", (b) => { b.pathRebind.fromDir = "specs\\feat-x"; });
  refused("trailing slash", (b) => { b.pathRebind.toDir = `${MOVED_DIR}/`; });
  refused("number", (b) => { b.pathRebind.fromDir = 7; });
  refused("null", (b) => { b.pathRebind.toDir = null; });
  refused("equal dirs", (b) => { b.pathRebind.fromDir = MOVED_DIR; });
  refused("toDir not the sources' directory", (b) => { b.pathRebind.toDir = "specs/other"; });
  refused("not an object", (b) => { b.pathRebind = "specs/feat-x"; });
  refused("array", (b) => { b.pathRebind = [DIR, MOVED_DIR]; });
});

// CGR-03 (candidate 22, AC-108): the design signature text states how many corrections were made after the last readiness review and that they
// were not re-reviewed, when that number is above zero. The number is what the binding records (unreviewedSourceDelta), so the statement is bound to
// the signed bytes. No new gate and no new review round: the statement only informs the human who signs.
test("CGR-03a: a binding with an unreviewedSourceDelta yields one statement naming the count, the paths and that they were not re-reviewed", () => {
  const made = mustCreate(driftScenario());
  const lines = bindingModule.describeUnreviewedCorrections(made.binding);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^unreviewed corrections: 3 source files were changed after the last readiness review \(round 2\) and were not re-reviewed:/u);
  for (const path of [DESIGN_PATH, PRD_PATH, SPEC_PATH]) assert.ok(lines[0].includes(path), path);
});

test("CGR-03b: one changed file is stated in the singular, a removed file is named too, and a long list is cut with the remaining count", () => {
  const entry = (path, current = digestOf(`now:${path}`)) => ({ path, reviewedSha256: digestOf(`was:${path}`), currentSha256: current });
  const one = bindingModule.describeUnreviewedCorrections({ reviewReceipts: [{ round: 2 }], unreviewedSourceDelta: [entry(SPEC_PATH)] });
  assert.match(one[0], /: 1 source file was changed after the last readiness review \(round 2\) and was not re-reviewed: /u);
  const removed = bindingModule.describeUnreviewedCorrections({ reviewReceipts: [{ round: 2 }], unreviewedSourceDelta: [entry(DESIGN_PATH, null)] });
  assert.ok(removed[0].includes(`${DESIGN_PATH} (removed)`));
  const many = bindingModule.describeUnreviewedCorrections({ reviewReceipts: [{ round: 2 }], unreviewedSourceDelta: Array.from({ length: 12 }, (_, index) => entry(`${DIR}/f${String(index).padStart(2, "0")}.md`)) });
  assert.match(many[0], /: 12 source files were changed /u);
  assert.match(many[0], /and 4 more\.?$/u);
  assert.ok(many[0].includes(`${DIR}/f07.md`) && !many[0].includes(`${DIR}/f08.md`));
});

test("CGR-03c: nothing is stated when the binding records no unreviewed change (a PASS binding, a delta binding without drift)", () => {
  assert.deepStrictEqual(bindingModule.describeUnreviewedCorrections(mustCreate(passScenario()).binding), []);
  assert.deepStrictEqual(bindingModule.describeUnreviewedCorrections(mustCreate(deltaScenario()).binding), []);
  assert.deepStrictEqual(bindingModule.describeUnreviewedCorrections(null), []);
});

// C30-6 (PO 2026-11-16): after the last allowed readiness round an open review is presented and the PO decides; the statement is read from
// the signed binding itself, so it cannot drift from what is signed, and a passing review states nothing.
test("C30-6: the findings still open after the last allowed round are stated from the binding, and nothing is stated for a pass", () => {
  const open = { verdict: "open-findings", openFindingIds: ["DESIGN-REVIEW-1", "DESIGN-REVIEW-4"], reviewReceipts: [{ round: 1 }, { round: 2 }, { round: 3 }] };
  assert.deepStrictEqual(bindingModule.describeOpenReviewFindings(open), ["open review findings: the last allowed readiness round (round 3 of 3) left 2 blocking findings open (DESIGN-REVIEW-1, DESIGN-REVIEW-4); signing accepts them knowingly, declining sends the design back"]);
  assert.match(bindingModule.describeOpenReviewFindings({ ...open, openFindingIds: ["DESIGN-REVIEW-1"] })[0], /1 blocking finding open \(DESIGN-REVIEW-1\); signing accepts it knowingly/u);
  assert.deepStrictEqual(bindingModule.describeOpenReviewFindings(mustCreate(passScenario()).binding), []);
  assert.deepStrictEqual(bindingModule.describeOpenReviewFindings({ verdict: "pass", openFindingIds: [] }), []);
  assert.deepStrictEqual(bindingModule.describeOpenReviewFindings(null), []);
  const source = readFileSync(new URL("../scripts/po-human-approval.mjs", import.meta.url), "utf8");
  const statement = source.indexOf("...describeOpenReviewFindings(");
  assert.ok(statement > 0 && statement < source.indexOf("complete bounded design binding follows"), "the signing description states it before the complete binding");
});

test("CGR-03d: the design signing description puts that statement before the complete binding", () => {
  const source = readFileSync(new URL("../scripts/po-human-approval.mjs", import.meta.url), "utf8");
  const statement = source.indexOf("...describeUnreviewedCorrections(");
  assert.ok(statement > 0, "the signing description spreads describeUnreviewedCorrections of the signed binding");
  assert.ok(statement < source.indexOf("complete bounded design binding follows"));
  assert.match(source.slice(statement, statement + 80), /physicalRequest\.binding/u, "it describes the binding the request carries, which the signature covers");
});

// ---------------------------------------------------------------------------
// TF2 (C66, ADR-0123, AC-175): the optional Critic fallback acknowledgement. Written from the criterion before the code: the ONE design
// signature covers a Critic fallback acknowledgement when the route probe shows the fallback will be needed; the close accepts it in place of a
// separate acknowledgement only when the route observed at Critic time is the acknowledged one; a binding without the field is byte-identical.
// ---------------------------------------------------------------------------

const TF2_ACK = Object.freeze({ route: "codex:caller-authored-fallback", probeSha256: digestOf("tf2-probe") });
// Digest of the unedited code's binding over passScenario(): the key is added the way sealPlanSha256 was, so no existing signature changes.
const TF2_PASS_BINDING_SHA256 = "599b8e05085553cad91820b141685174a81d7205e8ce044d634fcc940b4dee3c";
const TF2_PACKET = "a".repeat(32);

test("TF2-1: a binding without the acknowledgement is byte-identical to before (digest pinned), and an undefined value is refused like sealPlanSha256", () => {
  const made = mustCreate(passScenario());
  assert.equal(made.bindingSha256, TF2_PASS_BINDING_SHA256);
  assert.equal(Object.hasOwn(made.binding, "criticFallbackAck"), false);
  assertRefusal(create(passScenario(), { criticFallbackAck: undefined }), "DAB-SHAPE");
});

test("TF2-2: the acknowledgement sits inside the binding, so the binding digest, the intent and the one signature cover it, and verify recomputes it", () => {
  const scenario = passScenario();
  const plain = mustCreate(scenario);
  const withAck = create(scenario, { criticFallbackAck: TF2_ACK });
  assert.equal(withAck.ok, true, JSON.stringify(withAck));
  assert.deepStrictEqual(withAck.binding.criticFallbackAck, TF2_ACK);
  assert.notEqual(withAck.bindingSha256, plain.bindingSha256);
  assert.equal(validateDesignApprovalBinding(withAck.binding).bindingSha256, withAck.bindingSha256);
  const request = mustRequest(withAck);
  assert.equal(request.request.approvalIntent.value.subjectSha256, withAck.bindingSha256, "the intent subject is the digest of the binding that carries it");
  assert.notEqual(request.intentSha256, mustRequest(plain).intentSha256);
  assert.equal(verify(request.request, scenario, { criticFallbackAck: TF2_ACK }).ok, true);
  assertRefusal(verify(request.request, scenario), "DAB-BINDING-DRIFT", [], "a request that carries it is not verified as one that does not");
  assertRefusal(verify(request.request, scenario, { criticFallbackAck: { ...TF2_ACK, probeSha256: digestOf("other-probe") } }), "DAB-BINDING-DRIFT", [], "another probe digest");
  assert.equal(verify(mustRequest(plain).request, scenario).ok, true, "a plain request still verifies unchanged");
  assertRefusal(verify(mustRequest(plain).request, scenario, { criticFallbackAck: TF2_ACK }), "DAB-BINDING-DRIFT", [], "an acknowledgement the signed binding does not carry");
});

test("TF2-3: the acknowledgement is a closed object { route, probeSha256 }; every other shape is DAB-SHAPE at create and at validate", () => {
  const bad = [
    null, "codex:caller-authored-fallback", [], {}, { route: TF2_ACK.route }, { probeSha256: TF2_ACK.probeSha256 },
    { ...TF2_ACK, extra: 1 }, { ...TF2_ACK, probeSha256: "xyz" }, { ...TF2_ACK, probeSha256: TF2_ACK.probeSha256.toUpperCase() },
    { ...TF2_ACK, route: "" }, { ...TF2_ACK, route: "Codex:caller-authored-fallback" }, { ...TF2_ACK, route: "codex" }, { ...TF2_ACK, route: 7 },
  ];
  for (const ack of bad) assertRefusal(create(passScenario(), { criticFallbackAck: ack }), "DAB-SHAPE", [], JSON.stringify(ack));
  const goodMade = create(passScenario(), { criticFallbackAck: TF2_ACK });
  assert.equal(goodMade.ok, true, "the closed object itself is accepted");
  const good = goodMade.binding;
  for (const ack of bad) assertRefusal(validateDesignApprovalBinding({ ...good, criticFallbackAck: ack }), "DAB-SHAPE", [], `validate ${JSON.stringify(ack)}`);
});

test("TF2-4: the signing description names the acknowledgement in one sentence, read from the binding; nothing is stated without it", () => {
  const scenario = passScenario();
  assert.equal(typeof bindingModule.describeCriticFallbackAck, "function");
  assert.deepStrictEqual(bindingModule.describeCriticFallbackAck(mustCreate(scenario).binding), []);
  assert.deepStrictEqual(bindingModule.describeCriticFallbackAck(null), []);
  assert.deepStrictEqual(bindingModule.describeCriticFallbackAck({ criticFallbackAck: { route: 5 } }), [], "a malformed value states nothing");
  const lines = bindingModule.describeCriticFallbackAck(create(scenario, { criticFallbackAck: TF2_ACK }).binding);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /codex:caller-authored-fallback/u);
  assert.ok(lines[0].includes(TF2_ACK.probeSha256.slice(0, 12)), "the probe digest the signature binds is named");
  assert.match(lines[0], /instruction/iu, "protected by instruction only, never upgraded");
  assert.equal(/independent/iu.test(lines[0]), false, "wording is never upgraded");
  assert.equal((lines[0].match(/\. /gu) ?? []).length, 0, "one sentence");
});

test("TF2-5: criticFallbackAckOfBinding returns the validated acknowledgement with the binding digest, or null", () => {
  assert.equal(typeof bindingModule.criticFallbackAckOfBinding, "function");
  const withAck = create(passScenario(), { criticFallbackAck: TF2_ACK });
  assert.deepStrictEqual(bindingModule.criticFallbackAckOfBinding(withAck.binding), { route: TF2_ACK.route, probeSha256: TF2_ACK.probeSha256, bindingSha256: withAck.bindingSha256 });
  assert.equal(bindingModule.criticFallbackAckOfBinding(mustCreate(passScenario()).binding), null);
  assert.equal(bindingModule.criticFallbackAckOfBinding(null), null);
  assert.equal(bindingModule.criticFallbackAckOfBinding({ ...withAck.binding, criticFallbackAck: { route: "x" } }), null, "an invalid binding yields no acknowledgement");
  assert.equal(bindingModule.criticFallbackAckOfBinding({ ...withAck.binding, verdict: "open-findings" }), null);
});

function tf2Plan(mode = "signature", overrides = {}) {
  const made = create(passScenario(), { criticFallbackAck: TF2_ACK });
  const designApproval = { schema: "pipeline.design-approval.v1", mode, approvedBy: "the-po", approvedAt: "2026-11-26T10:00:00.000Z", bindingSha256: made.bindingSha256, intentSha256: digestOf("intent"), proofSha256: null, proof: null };
  return { made, planApproval: { designApprovalBinding: made.binding, designApproval, ...overrides } };
}

test("TF2-6: the close accepts the design-signed acknowledgement only for the route observed at Critic time, with the approval mode never upgraded", () => {
  assert.equal(typeof bindingModule.criticFallbackAckAtClose, "function");
  const { made, planApproval } = tf2Plan();
  const at = (overrides = {}, plan = planApproval) => bindingModule.criticFallbackAckAtClose({ planApproval: plan, packetId: TF2_PACKET, runner: "codex", independence: "caller-authored-fallback", ...overrides });
  assert.deepStrictEqual({ ...at() }, { kind: "critic-fallback-design-signature-ack", packetId: TF2_PACKET, route: TF2_ACK.route, probeSha256: TF2_ACK.probeSha256, bindingSha256: made.bindingSha256, approvedBy: "the-po", approvedAt: "2026-11-26T10:00:00.000Z", mode: "design-signature" });
  assert.equal(at({}, tf2Plan("chat").planApproval).mode, "design-chat-attributed-unattested", "a chat approval stays attributed, never a signature");
  assert.equal(at({ runner: "claude" }), null, "another runner's fallback is another route: the separate acknowledgement is asked");
  assert.equal(at({ runner: "antigravity" }), null);
  assert.equal(at({ independence: "source-issued-origin" }), null);
  assert.equal(at({ independence: undefined }), null);
  assert.equal(at({ packetId: "nope" }), null);
});

test("TF2-7: the close never accepts what the signature does not cover: no field, a digest mismatch, a tampered binding or unreadable input", () => {
  const { planApproval } = tf2Plan();
  const at = (plan) => bindingModule.criticFallbackAckAtClose({ planApproval: plan, packetId: TF2_PACKET, runner: "codex", independence: "caller-authored-fallback" });
  const plain = mustCreate(passScenario());
  assert.equal(at({ designApprovalBinding: plain.binding, designApproval: { ...planApproval.designApproval, bindingSha256: plain.bindingSha256 } }), null, "a binding without the field (every earlier approval) behaves as before");
  assert.equal(at({ ...planApproval, designApproval: { ...planApproval.designApproval, bindingSha256: digestOf("another-binding") } }), null);
  assert.equal(at({ designApprovalBinding: { ...planApproval.designApprovalBinding, criticFallbackAck: { ...TF2_ACK, probeSha256: digestOf("forged") } }, designApproval: planApproval.designApproval }), null, "the approved digest no longer matches");
  assert.equal(at({ ...planApproval, designApproval: null }), null);
  assert.equal(at({ ...planApproval, designApproval: { ...planApproval.designApproval, mode: "unknown" } }), null);
  for (const plan of [null, undefined, {}, [], "x", { designApprovalBinding: null, designApproval: null }]) assert.equal(at(plan), null);
  assert.equal(bindingModule.criticFallbackAckAtClose(undefined), null);
  assert.equal(bindingModule.criticFallbackAckAtClose(null), null);
});

test("TF2-8: the close takes the design-signed acknowledgement after the separate one and before refusing, and names a route mismatch", () => {
  const source = readFileSync(new URL("../scripts/close-coordinator-support.mjs", import.meta.url), "utf8");
  const separate = source.indexOf("findCriticAcknowledgement({ gitCommonDir: common, packetId, receipt })");
  const design = source.indexOf("criticFallbackAckAtClose(");
  // C68 D1 restatement: the refusal after the older-record admissions is now the typed CLOSE-CRITIC-DISPOSITION-NOT-ACCEPTED (the verified acceptance is admitted before it, see the C68-D1 cases in close-coordinator-audit-lifecycle.test.mjs); the order of the older admissions before it is unchanged.
  const refusal = source.indexOf('fail("CLOSE-CRITIC-DISPOSITION-NOT-ACCEPTED", `the Critic verdict of packet');
  assert.ok(separate > 0 && design > separate && refusal > design, "separate acknowledgement first, then the design signature, then the refusal");
  assert.match(source, /criticFallbackAckAtClose\(\{[^}]*runner:[^}]*packet\?\.route\?\.runner/u, "the runner comes from the consumed packet's own route, never from the calling session");
  assert.match(source, /design signature/u, "the refusal names the design signature when its route differs");
});

// ---------------------------------------------------------------------------
// C67 TF2W (AC-175, ADR-0123): the wiring TF2 left out. present-plan probes the Critic route and binds the fallback acknowledgement into the design approval
// ONLY when the probe shows the fallback is needed; the verify callers pass the request's acknowledgement on; the signing description names it. Written from
// the criterion before the code.
// ---------------------------------------------------------------------------

import * as presentationCore from "../scripts/pipeline-state-c34-13.mjs";

const C67_RECEIPT = "/probe/codex-sandbox-receipt.json";
const c67ReceiptText = (fields) => JSON.stringify({ schema: "pipeline.codex-sandbox-preflight.v1", eligibility: "intermediate", terminalCode: "ok", ...fields });
const c67Source = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");
const c67Ack = (deps) => presentationCore.criticFallbackAckForPresentation(deps);
const c67Codex = (fields) => ({ env: { CODEX_SESSION_ID: "session" }, criticReceiptPath: C67_RECEIPT, criticReceiptReadText: () => c67ReceiptText(fields) });

// C68 D1 restatement (PO decision 2026-11-27, docs/adr/draft-two-signatures-at-the-end.md): ADR-0123 Decision 2 is no longer PRODUCED. The presentation helper adds nothing whatever the probe shows; the probe itself
// (Decision 1) still reports the fallback as a status warning; a binding an older run signed with the key still verifies and is described (C67-2, restated to build the key from the probe directly).
import { criticRunnerFromEnv as c68RunnerFromEnv, probeCriticRoute as c68Probe } from "./critic-route-assurance.mjs";
const c68ProbeAck = (deps) => c68Probe({ runner: c68RunnerFromEnv(deps.env), receiptPath: deps.criticReceiptPath, readText: deps.criticReceiptReadText }).criticFallbackAck;

test("C67-1 (restated, C68 D1): the presentation helper no longer adds an acknowledgement for any route; the probe still shows the fallback as a warning", () => {
  assert.equal(typeof presentationCore.criticFallbackAckForPresentation, "function", "both builders still call one helper");
  const needed = c67Codex({ eligibility: "none" });
  assert.deepStrictEqual(c67Ack(needed), {}, "Decision 2 is not produced: a needed fallback adds nothing to the signed design binding");
  assert.equal(c68ProbeAck(needed).route, "codex:caller-authored-fallback", "the probe (Decision 1) stays as the status warning");
  assert.match(c68ProbeAck(needed).probeSha256, /^[a-f0-9]{64}$/u);
  assert.equal(c68ProbeAck(c67Codex({ terminalCode: "child-stdio-error" })).route, "codex:caller-authored-fallback", "a terminal code other than ok is evidence too");
  assert.equal(c68ProbeAck(c67Codex({})), null, "a usable sandbox needs no fallback");
  for (const input of [undefined, null, 7, "x", [], { env: null }, c67Codex({}), { env: { CLAUDECODE: "1" } }, { env: { ANTIGRAVITY_AGENT: "1" } }, { env: {} }]) assert.deepStrictEqual(c67Ack(input), {}, `never produces and never throws on ${JSON.stringify(input)}`);
});

test("C67-2 (restated, C68 D1): a binding built without the key is byte-identical to before; one an older run built WITH the acknowledgement still verifies and is described", () => {
  const scenario = passScenario();
  const plain = create(scenario, c67Ack({ env: { CLAUDECODE: "1" } }));
  assert.equal(plain.ok, true);
  assert.equal(plain.bindingSha256, TF2_PASS_BINDING_SHA256, "a native route leaves the signed bytes unchanged");
  assert.equal(create(scenario, c67Ack(c67Codex({ eligibility: "none" }))).bindingSha256, TF2_PASS_BINDING_SHA256, "a needed fallback no longer changes the signed bytes either");
  const made = create(scenario, { criticFallbackAck: c68ProbeAck(c67Codex({ eligibility: "none" })) });
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.notEqual(made.bindingSha256, TF2_PASS_BINDING_SHA256);
  const request = mustRequest(made).request;
  // What every verify caller derives from the request itself:
  const carried = request.binding.criticFallbackAck === undefined ? {} : { criticFallbackAck: request.binding.criticFallbackAck };
  assert.equal(verify(request, scenario, carried).ok, true, "the request verifies when the caller passes the acknowledgement on");
  assertRefusal(verify(request, scenario), "DAB-BINDING-DRIFT", [], "without the pass-through the request is refused, which is the defect the callers fix");
  const lines = bindingModule.describeCriticFallbackAck(request.binding);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /codex:caller-authored-fallback/u);
});

test("C67-3: every verify caller passes the request's acknowledgement into verifyDesignApprovalRequest, as it does the seal plan digest", () => {
  const callers = [
    ["./pipeline-state-plan-approval-core.mjs", /verifyDesignApprovalRequest\(\{[\s\S]{0,400}criticFallbackAck/u],
    ["../scripts/po-human-approval.mjs", /verifyDesignApprovalRequest\(\{[\s\S]{0,600}criticFallbackAck/u],
    ["./design-decision-bindings.mjs", /verifyDesignApprovalRequest\(\{[\s\S]{0,400}criticFallbackAck/u],
    ["./critic-accepted-contract-core.mjs", /verifyDesignApprovalRequest\(\{[\s\S]{0,400}criticFallbackAck/u],
  ];
  for (const [path, pattern] of callers) assert.match(c67Source(path), pattern, `${path} passes criticFallbackAck on`);
});

test("C67-4: both presentation builders ask the same helper for the acknowledgement next to the binding they create; the Critic preflight is unchanged", () => {
  const present = c67Source("../scripts/pipeline-state-c34-13.mjs");
  const at = present.indexOf("createDesignApprovalBinding({");
  assert.ok(at > 0);
  assert.match(present.slice(at, at + 700), /criticFallbackAckForPresentation\(/u, "present-plan");
  const legacy = c67Source("../scripts/pipeline-state.mjs");
  const legacyAt = legacy.indexOf("createDesignApprovalBinding({");
  assert.ok(legacyAt > 0);
  assert.match(legacy.slice(legacyAt, legacyAt + 400), /criticFallbackAckForPresentation\(/u, "the legacy builder");
  assert.equal(/criticFallbackAck|probeCriticRoute/u.test(c67Source("../scripts/critic-dispatch-preflight.mjs")), false, "the preflight import closure stays read-only");
});

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectDesignApprovalPreconditions } from "./design-decision-bindings.mjs";
import { inspectPlanDeliveryHandoff, planHandoffRefusal } from "./plan-handoff-readiness.mjs";
import { observeNodeSandboxProbe } from "./node-sandbox-probe.mjs";

test("C102-W1 (Codex P0 #2): DDB-CANDIDATE-UNAVAILABLE and PLR-HANDOFF-UNAVAILABLE surface EPERM/EROFS sandbox restriction explicitly, and observeNodeSandboxProbe reports gitSpawnable and gitControlWritable", () => {
  const root = mkdtempSync(join(tmpdir(), "c102-sandbox-diag-"));
  try {
    mkdirSync(join(root, "specs", "f"), { recursive: true });
    mkdirSync(join(root, ".git"), { recursive: true });
    const specText = [
      "# Spec",
      "",
      "## Acceptance criteria",
      "",
      "| ID | Criterion |",
      "| --- | --- |",
      "| 1 | The system persists each record with a timestamp. |",
      "",
      "Check: plugins/pipeline-core/lib/x.test.mjs",
      "",
    ].join("\n");
    const prdText = "# PRD\n";
    writeFileSync(join(root, "specs", "f", "spec.md"), specText);
    writeFileSync(join(root, "specs", "f", "prd.md"), prdText);
    const shaOf = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");

    const epermSpawn = () => ({ status: null, signal: null, error: Object.assign(new Error("spawnSync git EPERM"), { code: "EPERM" }), stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) });
    const erofsSpawn = () => ({ status: 128, signal: null, error: null, stdout: Buffer.alloc(0), stderr: Buffer.from("fatal: Unable to create index.lock: Read-only file system\n") });

    const ddbEperm = inspectDesignApprovalPreconditions({
      rootDir: root,
      signature: false,
      candidate: { commit: "a".repeat(40), tree: "b".repeat(40) },
      sources: {
        prd: { path: "specs/f/prd.md", sha256: shaOf(prdText) },
        spec: { path: "specs/f/spec.md", sha256: shaOf(specText) },
        companions: [],
      },
    }, { spawnSync: epermSpawn });
    assert.equal(ddbEperm.ok, false);
    assert.equal(ddbEperm.code, "DDB-CANDIDATE-UNAVAILABLE");
    assert.match(ddbEperm.message ?? "", /EPERM\/EROFS/u);
    assert.match(ddbEperm.message ?? "", /NOT a project defect/u);

    const ddbErofs = inspectDesignApprovalPreconditions({
      rootDir: root,
      signature: false,
      candidate: { commit: "a".repeat(40), tree: "b".repeat(40) },
      sources: {
        prd: { path: "specs/f/prd.md", sha256: shaOf(prdText) },
        spec: { path: "specs/f/spec.md", sha256: shaOf(specText) },
        companions: [],
      },
    }, { spawnSync: erofsSpawn });
    assert.equal(ddbErofs.ok, false);
    assert.equal(ddbErofs.code, "DDB-CANDIDATE-UNAVAILABLE");
    assert.match(ddbErofs.message ?? "", /EPERM\/EROFS/u);

    const plrEperm = inspectPlanDeliveryHandoff(
      { rootDir: root, specPath: "specs/f/spec.md", expectedSpecSha256: shaOf(specText) },
      { observeScope: () => ({ requiresEnforcement: true }), spawnSync: epermSpawn },
    );
    assert.equal(plrEperm.ok, false);
    assert.equal(plrEperm.code, "PLR-HANDOFF-UNAVAILABLE");
    assert.match(plrEperm.message, /EPERM\/EROFS/u);
    assert.match(plrEperm.message, /NOT a project defect/u);
    assert.match(planHandoffRefusal("submit-plan", plrEperm), /EPERM\/EROFS/u);

    const okSpawn = (cmd, args) => ({
      status: 0,
      stdout: cmd === "git" && args.includes("--git-dir") ? `${join(root, ".git")}\n` : "v22.0.0\n",
    });
    const probeWritable = observeNodeSandboxProbe({ execPath: "/usr/bin/node", rootDir: root, spawn: okSpawn, access: () => {} });
    assert.equal(probeWritable.ready, true);
    assert.equal(probeWritable.gitSpawnable, true);
    assert.equal(probeWritable.gitControlWritable, true);

    const probeReadonly = observeNodeSandboxProbe({
      execPath: "/usr/bin/node",
      rootDir: root,
      spawn: okSpawn,
      access: () => { throw Object.assign(new Error("EROFS"), { code: "EROFS" }); },
    });
    assert.equal(probeReadonly.ready, true);
    assert.equal(probeReadonly.gitSpawnable, true);
    assert.equal(probeReadonly.gitControlWritable, false);

    const probeBlockedGit = observeNodeSandboxProbe({
      execPath: "/usr/bin/node",
      rootDir: root,
      spawn: (cmd) => (cmd === "git" ? { status: null, error: Object.assign(new Error("EPERM"), { code: "EPERM" }) } : { status: 0, stdout: "v22.0.0\n" }),
      access: () => {},
    });
    assert.equal(probeBlockedGit.gitSpawnable, false);
    assert.equal(probeBlockedGit.gitControlWritable, true);

    const probeNoGit = observeNodeSandboxProbe({
      execPath: "/usr/bin/node",
      rootDir: join(root, "specs"),
      spawn: (cmd, args) => (cmd === "git" && args.includes("--git-dir") ? { status: 128, stdout: "" } : { status: 0, stdout: "v22.0.0\n" }),
      access: () => {},
    });
    assert.equal(probeNoGit.gitSpawnable, true);
    assert.equal(probeNoGit.gitControlWritable, "not-applicable");

    const probeWithoutRoot = observeNodeSandboxProbe({ execPath: "/usr/bin/node", spawn: okSpawn });
    assert.equal(Object.hasOwn(probeWithoutRoot, "gitSpawnable"), false);
    assert.equal(Object.hasOwn(probeWithoutRoot, "gitControlWritable"), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
