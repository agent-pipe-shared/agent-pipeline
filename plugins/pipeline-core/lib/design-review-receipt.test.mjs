// SPDX-License-Identifier: SUL-1.0
// U2-T: RED tests for the ADR-0085 design review receipt module.
// Contract: the ADR-0085 U1-U3 API contract (plans/adr-0085-u1-u3-api-contract.md), sections 3 and 5 "U2"
// (tests 1-18, test 15 keeps nextRound null after a delta per section 6, PO-Q2 option b), plus the
// import rule from its header (U2 imports only node:crypto and canonical).
// design-review-receipt.mjs does not exist yet: this file fails on the missing module until it is built.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { canonical } from "./po-approval-proof.mjs";
import {
  DESIGN_REVIEW_MAX_ROUNDS,
  DESIGN_REVIEW_RECEIPT_MAX_BYTES,
  DESIGN_REVIEW_RECEIPT_SCHEMA,
  checkDesignReviewReceiptSources,
  createDesignReviewReceipt,
  parseDesignReviewReceipt,
  summarizeDesignReviewReceipt,
} from "./design-review-receipt.mjs";
import { checkOpenFindingsAgainstReport, designReviewReportLines, designReviewReportSections } from "./design-review-report-sections.mjs";
import * as sectionsModule from "./design-review-report-sections.mjs";
import { designReviewRoundFinding } from "./dispatch-policy.mjs";
import { consumeDesignReviewObservation, listUnreceiptedDesignReviewRounds, recordDesignReviewObservation } from "./design-review-observation.mjs";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// AC-155: the decision-continuity exports are reached through the namespace so a missing export fails the
// affected case (typeof check) instead of failing the whole file at link time.
import * as receiptLib from "./design-review-receipt.mjs";

// ---------------------------------------------------------------- fixture F

const sha = (value) => createHash("sha256").update(value).digest("hex");
const bytesOf = (value) => Buffer.from(`${canonical(value)}\n`, "utf8");
const clone = (value) => structuredClone(value);
const refuse = (code) => ({ ok: false, code });

const FEATURE = "feat-x";
const PRD_PATH = "specs/feat-x/prd_feat-x.md";
const SPEC_PATH = "specs/feat-x/spec.md";
const DESIGN_PATH = "specs/feat-x/design.md";
const REQ_PATH = "specs/feat-x/spec.requirements.json";
const TRACE_PATH = "specs/feat-x/traceability.md";
const REPORT1_PATH = "specs/feat-x/review/design-review-1.md";
const REPORT2_PATH = "specs/feat-x/review/design-review-2.md";
const RECEIPT1_PATH = "specs/feat-x/review/design-review-1.receipt.json";
const RECEIPT2_PATH = "specs/feat-x/review/design-review-2.receipt.json";
const REVIEWED_AT = "2026-10-07T10:00:00.000Z";
const REVIEWER = { runner: "claude", model: "claude-opus-4-7" };

const SOURCES_1 = {
  prd: { path: PRD_PATH, sha256: sha("prd-1") },
  spec: { path: SPEC_PATH, sha256: sha("spec-1") },
  companions: [
    { path: DESIGN_PATH, sha256: sha("design-1") },
    { path: REQ_PATH, sha256: sha("req-1") },
    { path: TRACE_PATH, sha256: sha("trace-1") },
  ],
};
const SOURCES_2 = { ...clone(SOURCES_1), spec: { path: SPEC_PATH, sha256: sha("spec-2") } };
const REPORT_1 = { path: REPORT1_PATH, sha256: sha("report-1") };
const REPORT_2 = { path: REPORT2_PATH, sha256: sha("report-2") };

const RECEIPT_KEYS = [
  "featureId", "kind", "openFindingIds", "previousReceiptPath", "previousReceiptSha256", "report",
  "reviewedAt", "reviewer", "round", "schema", "sources", "verdict",
];

/** A hand-built, valid initial (round 1, PASS) receipt object. Independent of the module under test. */
function initialObject(over = {}) {
  return {
    schema: DESIGN_REVIEW_RECEIPT_SCHEMA,
    featureId: FEATURE,
    kind: "initial",
    round: 1,
    previousReceiptPath: null,
    previousReceiptSha256: null,
    sources: clone(SOURCES_1),
    reviewer: clone(REVIEWER),
    report: clone(REPORT_1),
    verdict: "pass",
    openFindingIds: [],
    reviewedAt: REVIEWED_AT,
    ...over,
  };
}

/** A hand-built, valid delta (round 2, one open finding) receipt object. */
function deltaObject(over = {}) {
  return initialObject({
    kind: "delta",
    round: 2,
    previousReceiptPath: RECEIPT1_PATH,
    previousReceiptSha256: sha("previous-receipt"),
    sources: clone(SOURCES_2),
    report: clone(REPORT_2),
    verdict: "open-findings",
    openFindingIds: ["F-3"],
    ...over,
  });
}

function createInput(over = {}) {
  return {
    featureId: FEATURE,
    previous: null,
    sources: clone(SOURCES_1),
    reviewer: clone(REVIEWER),
    report: clone(REPORT_1),
    openFindingIds: [],
    reviewedAt: REVIEWED_AT,
    ...over,
  };
}

const parse = (value) => parseDesignReviewReceipt(Buffer.isBuffer(value) ? value : bytesOf(value));
const create = (over) => createDesignReviewReceipt(createInput(over));
const previousOf = (object, path = RECEIPT1_PATH) => ({ path, bytes: bytesOf(object) });
const mutated = (build, fn) => { const object = build(); fn(object); return object; };

function summaryOf(object, path = RECEIPT1_PATH) {
  const result = summarizeDesignReviewReceipt({ path, bytes: bytesOf(object) });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.summary;
}

const sourcesWith = (fn, base = SOURCES_1) => { const sources = clone(base); fn(sources); return sources; };
const manyCompanions = (n) => Array.from({ length: n }, (_, i) => ({ path: `specs/feat-x/c-${String(i).padStart(3, "0")}.md`, sha256: sha(`c-${i}`) }));
const manyIds = (n) => Array.from({ length: n }, (_, i) => `ID-${String(i).padStart(3, "0")}`);

const UNSAFE_PATHS = [
  ["backslash", "specs\\feat-x\\x.md"],
  ["leading parent segment", "../r.md"],
  ["inner parent segment", "specs/feat-x/../r.md"],
  ["dot segment", "specs/./r.md"],
  ["empty segment", "specs//r.md"],
  ["absolute", "/abs/r.md"],
  ["drive letter", "C:/x"],
  ["drive letter without slash", "c:r.md"],
  ["trailing slash", "specs/feat-x/review/"],
  ["leading space", " specs/r.md"],
  ["trailing space", "specs/r.md "],
  ["empty", ""],
  ["NUL", "specs/r\0.md"],
  ["241 characters", `specs/${"a".repeat(232)}.md`],
];
const SAFE_240 = `specs/${"a".repeat(231)}.md`;

// ------------------------------------------------------------------- U2-1

test("U2-1: exports the contract constants and the four functions", () => {
  assert.equal(DESIGN_REVIEW_RECEIPT_SCHEMA, "pipeline.design-review-receipt.v1");
  // L3 (PO decision 2026-11-13): delta rounds until pass; the constant is the structural chain bound only.
  assert.equal(DESIGN_REVIEW_MAX_ROUNDS, 64);
  assert.equal(DESIGN_REVIEW_RECEIPT_MAX_BYTES, 65536);
  for (const fn of [createDesignReviewReceipt, parseDesignReviewReceipt, summarizeDesignReviewReceipt, checkDesignReviewReceiptSources]) {
    assert.equal(typeof fn, "function");
  }
});

test("U2-1: create an initial PASS receipt - bytes are canonical(receipt) plus one newline, sha256 is over the file bytes", () => {
  const result = create();
  assert.equal(result.ok, true);
  assert.deepStrictEqual(Object.keys(result).sort(), ["bytes", "ok", "receipt", "sha256"]);
  const expected = initialObject();
  assert.deepStrictEqual(result.receipt, expected);
  assert.deepStrictEqual(Object.keys(result.receipt).sort(), RECEIPT_KEYS);
  assert.ok(result.bytes instanceof Uint8Array);
  const expectedBytes = Buffer.from(`${canonical(expected)}\n`, "utf8");
  assert.ok(Buffer.from(result.bytes).equals(expectedBytes), "bytes must be exactly canonical(receipt) + LF");
  assert.equal(result.sha256, sha(expectedBytes));
  assert.match(result.sha256, /^[a-f0-9]{64}$/u);
  const text = Buffer.from(result.bytes).toString("utf8");
  assert.equal(text.indexOf("\n"), text.length - 1, "exactly one trailing newline and no other line break");
  assert.deepStrictEqual(JSON.parse(text), expected);
  for (const forbidden of ["dispatchId", "courseId", "authoringDispatchId", "candidate"]) {
    assert.equal(Object.hasOwn(result.receipt, forbidden), false, forbidden);
  }
});

test("U2-1: creation is deterministic", () => {
  const first = create();
  const second = create();
  assert.ok(Buffer.from(first.bytes).equals(Buffer.from(second.bytes)));
  assert.equal(first.sha256, second.sha256);
});

// ------------------------------------------------------------------- U2-2

test("U2-2: finding IDs are sorted by code unit and the verdict is derived from them", () => {
  const result = create({ openFindingIds: ["F-3", "AC-ONE", "F-10"] });
  assert.equal(result.ok, true);
  assert.deepStrictEqual(result.receipt.openFindingIds, ["AC-ONE", "F-10", "F-3"]);
  assert.equal(result.receipt.verdict, "open-findings");
  const expected = initialObject({ verdict: "open-findings", openFindingIds: ["AC-ONE", "F-10", "F-3"] });
  assert.ok(Buffer.from(result.bytes).equals(bytesOf(expected)));
  const permuted = create({ openFindingIds: ["F-10", "F-3", "AC-ONE"] });
  assert.equal(permuted.sha256, result.sha256, "input order of IDs must not change the receipt");
});

test("U2-2: an empty finding list derives PASS", () => {
  const result = create({ openFindingIds: [] });
  assert.equal(result.receipt.verdict, "pass");
  assert.deepStrictEqual(result.receipt.openFindingIds, []);
});

test("U2-2: duplicate finding IDs are refused", () => {
  assert.deepStrictEqual(create({ openFindingIds: ["F-3", "F-3"] }), refuse("DRR-FINDING-IDS"));
  assert.deepStrictEqual(create({ openFindingIds: ["F-3", "AC-ONE", "F-3"] }), refuse("DRR-FINDING-IDS"));
});

// ------------------------------------------------------------------- U2-3

test("U2-3: parse round-trips a created initial receipt", () => {
  const created = create();
  const parsed = parseDesignReviewReceipt(created.bytes);
  assert.equal(parsed.ok, true);
  assert.deepStrictEqual(Object.keys(parsed).sort(), ["ok", "receipt", "sha256"]);
  assert.deepStrictEqual(parsed.receipt, created.receipt);
  assert.equal(parsed.sha256, created.sha256);
  assert.equal(parsed.sha256, sha(created.bytes));
});

test("U2-3: parse round-trips a created delta receipt and accepts a plain Uint8Array", () => {
  const previous = previousOf(initialObject());
  const created = create({ previous, sources: clone(SOURCES_2), report: clone(REPORT_2), openFindingIds: ["F-3"] });
  assert.equal(created.ok, true);
  const parsed = parseDesignReviewReceipt(new Uint8Array(created.bytes));
  assert.equal(parsed.ok, true);
  assert.deepStrictEqual(parsed.receipt, created.receipt);
  assert.equal(parsed.sha256, created.sha256);
});

// ------------------------------------------------------------------- U2-4

test("U2-4: anything but canonical(receipt) plus one newline is DRR-NONCANONICAL", () => {
  const valid = initialObject();
  const variants = {
    "pretty-printed": Buffer.from(`${JSON.stringify(valid, null, 2)}\n`),
    "insertion-order keys": Buffer.from(`${JSON.stringify(valid)}\n`),
    "no trailing newline": Buffer.from(canonical(valid)),
    "two trailing newlines": Buffer.from(`${canonical(valid)}\n\n`),
    "CRLF terminator": Buffer.from(`${canonical(valid)}\r\n`),
    "leading whitespace": Buffer.from(` ${canonical(valid)}\n`),
  };
  for (const [label, bytes] of Object.entries(variants)) {
    assert.deepStrictEqual(parseDesignReviewReceipt(bytes), refuse("DRR-NONCANONICAL"), label);
  }
});

test("U2-4: NONCANONICAL is decided before SHAPE (a pretty-printed receipt with an extra key)", () => {
  const object = initialObject({ dispatchId: "d-1" });
  assert.deepStrictEqual(parseDesignReviewReceipt(Buffer.from(`${JSON.stringify(object, null, 2)}\n`)), refuse("DRR-NONCANONICAL"));
});

// ------------------------------------------------------------------- U2-5

test("U2-5: an extra top-level key (dispatch, course, authoring or candidate field) is DRR-SHAPE", () => {
  for (const key of ["dispatchId", "courseId", "authoringDispatchId", "candidate", "anything"]) {
    assert.deepStrictEqual(parse(initialObject({ [key]: "x" })), refuse("DRR-SHAPE"), key);
  }
});

test("U2-5: every missing top-level key is DRR-SHAPE (including reviewer)", () => {
  for (const key of Object.keys(initialObject())) {
    const object = initialObject();
    delete object[key];
    assert.deepStrictEqual(parse(object), refuse("DRR-SHAPE"), `missing ${key}`);
  }
  assert.deepStrictEqual(create({ reviewer: undefined }), refuse("DRR-SHAPE"));
});

test("U2-5: nested objects are closed too (reviewer, report, sources, prd, spec, companion)", () => {
  const nested = {
    reviewer: (r) => { r.reviewer.dispatchId = "d-1"; },
    report: (r) => { r.report.note = "x"; },
    sources: (r) => { r.sources.extra = 1; },
    "sources.prd": (r) => { r.sources.prd.mode = "x"; },
    "sources.spec": (r) => { r.sources.spec.mode = "x"; },
    "sources.companion": (r) => { r.sources.companions[0].note = "x"; },
  };
  for (const [label, fn] of Object.entries(nested)) {
    assert.deepStrictEqual(parse(mutated(initialObject, fn)), refuse("DRR-SHAPE"), label);
  }
  assert.deepStrictEqual(create({ reviewer: { ...REVIEWER, dispatchId: "d-1" } }), refuse("DRR-SHAPE"));
});

test("U2-5: malformed values are DRR-SHAPE (schema string, digests, null companion digest, wrong types)", () => {
  const bad = {
    "wrong schema": (r) => { r.schema = "pipeline.design-review-receipt.v2"; },
    "null companion digest": (r) => { r.sources.companions[0].sha256 = null; },
    "uppercase prd digest": (r) => { r.sources.prd.sha256 = sha("prd-1").toUpperCase(); },
    "short report digest": (r) => { r.report.sha256 = "abc"; },
    "companions not an array": (r) => { r.sources.companions = {}; },
    "featureId not a string": (r) => { r.featureId = 5; },
    "reviewedAt not a string": (r) => { r.reviewedAt = 1790000000000; },
  };
  for (const [label, fn] of Object.entries(bad)) {
    assert.deepStrictEqual(parse(mutated(initialObject, fn)), refuse("DRR-SHAPE"), label);
  }
  assert.deepStrictEqual(parse(deltaObject({ previousReceiptSha256: "not-a-digest" })), refuse("DRR-SHAPE"));
  assert.deepStrictEqual(parse(deltaObject({ previousReceiptPath: 5 })), refuse("DRR-SHAPE"));
});

test("U2-5: a JSON value that is not an object is DRR-SHAPE", () => {
  for (const text of ["null\n", "[]\n", "42\n", "\"x\"\n"]) {
    assert.deepStrictEqual(parseDesignReviewReceipt(Buffer.from(text)), refuse("DRR-SHAPE"), text.trim());
  }
});

test("U2-5: SHAPE is decided before PATH (extra key plus an unsafe report path)", () => {
  assert.deepStrictEqual(parse(initialObject({ dispatchId: "d-1", report: { path: "../r.md", sha256: sha("r") } })), refuse("DRR-SHAPE"));
});

// ------------------------------------------------------------------- U2-6

test("U2-6: PASS with open findings and open-findings without findings are both DRR-VERDICT", () => {
  assert.deepStrictEqual(parse(initialObject({ verdict: "pass", openFindingIds: ["F-3"] })), refuse("DRR-VERDICT"));
  assert.deepStrictEqual(parse(initialObject({ verdict: "open-findings", openFindingIds: [] })), refuse("DRR-VERDICT"));
  assert.deepStrictEqual(parse(deltaObject({ verdict: "pass" })), refuse("DRR-VERDICT"));
  assert.deepStrictEqual(parse(deltaObject({ verdict: "open-findings", openFindingIds: [] })), refuse("DRR-VERDICT"));
});

test("U2-6: a consistent PASS and a consistent open-findings receipt parse", () => {
  assert.equal(parse(initialObject()).ok, true);
  assert.equal(parse(initialObject({ verdict: "open-findings", openFindingIds: ["AC-ONE", "F-3"] })).ok, true);
});

test("U2-6: VERDICT is decided before KIND-ROUND", () => {
  assert.deepStrictEqual(parse(initialObject({ verdict: "pass", openFindingIds: ["F-3"], round: 2 })), refuse("DRR-VERDICT"));
});

// ------------------------------------------------------------------- U2-7

test("U2-7: lowercase, unsorted, duplicate, malformed, over-long or 65 finding IDs are DRR-FINDING-IDS at parse", () => {
  const bad = {
    lowercase: ["f-3"],
    unsorted: ["F-3", "AC-ONE"],
    "unsorted by code unit (F-10 sorts before F-3)": ["F-3", "F-10"],
    duplicate: ["F-3", "F-3"],
    "no hyphen group": ["F3"],
    "empty trailing group": ["F-"],
    "eight hyphen groups": ["A-B-C-D-E-F-G-H-I"],
    "81 characters": [`A-${"B".repeat(79)}`],
    "65 IDs": manyIds(65),
  };
  for (const [label, ids] of Object.entries(bad)) {
    assert.deepStrictEqual(parse(initialObject({ verdict: "open-findings", openFindingIds: ids })), refuse("DRR-FINDING-IDS"), label);
  }
});

test("U2-7: boundary IDs parse (64 IDs, 80 characters, seven hyphen groups)", () => {
  for (const ids of [manyIds(64), [`A-${"B".repeat(78)}`], ["A-B-C-D-E-F-G-H"]]) {
    assert.equal(parse(initialObject({ verdict: "open-findings", openFindingIds: ids })).ok, true, ids[0]);
  }
});

test("U2-7: create refuses lowercase, malformed, over-long and 65 IDs and accepts the boundaries", () => {
  for (const ids of [["f-3"], ["F3"], [`A-${"B".repeat(79)}`], ["A-B-C-D-E-F-G-H-I"], manyIds(65)]) {
    assert.deepStrictEqual(create({ openFindingIds: ids }), refuse("DRR-FINDING-IDS"), ids[0]);
  }
  for (const ids of [manyIds(64), [`A-${"B".repeat(78)}`], ["A-B-C-D-E-F-G-H"]]) {
    const result = create({ openFindingIds: ids });
    assert.equal(result.ok, true, ids[0]);
    assert.equal(result.receipt.verdict, "open-findings");
  }
});

test("U2-7: FINDING-IDS is decided before VERDICT", () => {
  assert.deepStrictEqual(parse(initialObject({ verdict: "pass", openFindingIds: ["f-3"] })), refuse("DRR-FINDING-IDS"));
});

// ------------------------------------------------------------------- U2-8

const CREATE_PATH_FIELDS = {
  "report.path": (path) => createInput({ report: { path, sha256: sha("r") } }),
  "prd.path": (path) => createInput({ sources: sourcesWith((s) => { s.prd.path = path; }) }),
  "spec.path": (path) => createInput({ sources: sourcesWith((s) => { s.spec.path = path; }) }),
  "companion path": (path) => createInput({ sources: sourcesWith((s) => { s.companions.push({ path, sha256: sha("x") }); }) }),
};
const PARSE_PATH_FIELDS = {
  "report.path": (path) => initialObject({ report: { path, sha256: sha("r") } }),
  "prd.path": (path) => mutated(initialObject, (r) => { r.sources.prd.path = path; }),
  "spec.path": (path) => mutated(initialObject, (r) => { r.sources.spec.path = path; }),
  "companion path": (path) => mutated(initialObject, (r) => { r.sources.companions[0].path = path; }),
  previousReceiptPath: (path) => deltaObject({ previousReceiptPath: path }),
};

test("U2-8: create refuses every unsafe path in report, PRD, Spec and companion position with DRR-PATH", () => {
  for (const [field, build] of Object.entries(CREATE_PATH_FIELDS)) {
    for (const [label, path] of UNSAFE_PATHS) {
      assert.deepStrictEqual(createDesignReviewReceipt(build(path)), refuse("DRR-PATH"), `${field}: ${label}`);
    }
  }
});

test("U2-8: parse refuses every unsafe path (including previousReceiptPath) with DRR-PATH", () => {
  for (const [field, build] of Object.entries(PARSE_PATH_FIELDS)) {
    for (const [label, path] of UNSAFE_PATHS) {
      assert.deepStrictEqual(parse(build(path)), refuse("DRR-PATH"), `${field}: ${label}`);
    }
  }
});

test("U2-8: a 240-character path is a safe path", () => {
  assert.equal(create({ report: { path: SAFE_240, sha256: sha("r") } }).ok, true);
  assert.equal(create({ sources: sourcesWith((s) => { s.companions.push({ path: SAFE_240, sha256: sha("x") }); }) }).ok, true);
  assert.equal(parse(initialObject({ report: { path: SAFE_240, sha256: sha("r") } })).ok, true);
});

test("U2-8: a report path equal to the PRD, the Spec or a companion is DRR-PATH (create and parse)", () => {
  for (const path of [PRD_PATH, SPEC_PATH, DESIGN_PATH, REQ_PATH, TRACE_PATH]) {
    assert.deepStrictEqual(create({ report: { path, sha256: sha("r") } }), refuse("DRR-PATH"), `create ${path}`);
    assert.deepStrictEqual(parse(initialObject({ report: { path, sha256: sha("r") } })), refuse("DRR-PATH"), `parse ${path}`);
  }
});

test("U2-8: a report path equal to the previous receipt path is DRR-PATH (create and parse); an unsafe previous path too", () => {
  const input = { previous: previousOf(initialObject()), sources: clone(SOURCES_2), openFindingIds: ["F-3"] };
  assert.equal(create({ ...input, report: clone(REPORT_2) }).ok, true, "control: a distinct report path is accepted");
  assert.deepStrictEqual(create({ ...input, report: { path: RECEIPT1_PATH, sha256: sha("r") } }), refuse("DRR-PATH"));
  assert.deepStrictEqual(parse(deltaObject({ report: { path: RECEIPT1_PATH, sha256: sha("r") } })), refuse("DRR-PATH"));
  assert.deepStrictEqual(create({ ...input, report: clone(REPORT_2), previous: previousOf(initialObject(), "../p.json") }), refuse("DRR-PATH"));
});

test("U2-8: PATH is decided before SOURCES (unsafe path in an unsorted companion list)", () => {
  const object = mutated(initialObject, (r) => {
    r.sources.companions = [{ path: "specs/feat-x/z.md", sha256: sha("z") }, { path: "specs\\a.md", sha256: sha("a") }];
  });
  assert.deepStrictEqual(parse(object), refuse("DRR-PATH"));
});

// ------------------------------------------------------------------- U2-9

test("U2-9: create sorts companions by code unit, not by locale", () => {
  const scrambled = sourcesWith((s) => {
    s.companions = [
      { path: TRACE_PATH, sha256: sha("trace-1") },
      { path: "specs/feat-x/a-notes.md", sha256: sha("a") },
      { path: DESIGN_PATH, sha256: sha("design-1") },
      { path: "specs/feat-x/B-notes.md", sha256: sha("b") },
    ];
  });
  const result = create({ sources: scrambled });
  assert.equal(result.ok, true);
  assert.deepStrictEqual(result.receipt.sources.companions.map((c) => c.path), [
    "specs/feat-x/B-notes.md", "specs/feat-x/a-notes.md", DESIGN_PATH, TRACE_PATH,
  ]);
  const ordered = create({ sources: sourcesWith((s) => { s.companions = clone(result.receipt.sources.companions); }) });
  assert.equal(ordered.sha256, result.sha256, "companion input order must not change the receipt");
  assert.equal(parseDesignReviewReceipt(result.bytes).ok, true);
});

test("U2-9: create accepts zero and 64 companions and refuses 65", () => {
  assert.equal(create({ sources: sourcesWith((s) => { s.companions = []; }) }).ok, true);
  assert.equal(create({ sources: sourcesWith((s) => { s.companions = manyCompanions(64); }) }).ok, true);
  assert.deepStrictEqual(create({ sources: sourcesWith((s) => { s.companions = manyCompanions(65); }) }), refuse("DRR-SOURCES"));
});

test("U2-9: create refuses duplicate companions, a companion that is the Spec or the PRD, and PRD equal to Spec", () => {
  const duplicate = sourcesWith((s) => { s.companions.push({ path: DESIGN_PATH, sha256: sha("design-2") }); });
  assert.deepStrictEqual(create({ sources: duplicate }), refuse("DRR-SOURCES"), "duplicate companion path");
  const identicalDuplicate = sourcesWith((s) => { s.companions.push(clone(s.companions[0])); });
  assert.deepStrictEqual(create({ sources: identicalDuplicate }), refuse("DRR-SOURCES"), "identical duplicate companion");
  const holdsSpec = sourcesWith((s) => { s.companions.push({ path: SPEC_PATH, sha256: sha("spec-1") }); });
  assert.deepStrictEqual(create({ sources: holdsSpec }), refuse("DRR-SOURCES"), "companion = spec");
  const holdsPrd = sourcesWith((s) => { s.companions.push({ path: PRD_PATH, sha256: sha("prd-1") }); });
  assert.deepStrictEqual(create({ sources: holdsPrd }), refuse("DRR-SOURCES"), "companion = prd");
  const same = sourcesWith((s) => { s.spec.path = PRD_PATH; });
  assert.deepStrictEqual(create({ sources: same }), refuse("DRR-SOURCES"), "prd path = spec path");
});

test("U2-9: parse refuses unsorted companions (code-unit order), duplicates, overlap with PRD or Spec, PRD equal to Spec and 65 companions", () => {
  const cases = {
    "unsorted": mutated(initialObject, (r) => { r.sources.companions.reverse(); }),
    "locale-sorted but not code-unit-sorted": mutated(initialObject, (r) => {
      r.sources.companions = [{ path: "specs/feat-x/a-notes.md", sha256: sha("a") }, { path: "specs/feat-x/B-notes.md", sha256: sha("b") }];
    }),
    "duplicate path": mutated(initialObject, (r) => { r.sources.companions = [clone(r.sources.companions[0]), clone(r.sources.companions[0])]; }),
    "duplicate path, different digest": mutated(initialObject, (r) => {
      r.sources.companions = [{ path: DESIGN_PATH, sha256: sha("a") }, { path: DESIGN_PATH, sha256: sha("b") }];
    }),
    "companion = spec": mutated(initialObject, (r) => { r.sources.companions = [{ path: SPEC_PATH, sha256: sha("s") }]; }),
    "companion = prd": mutated(initialObject, (r) => { r.sources.companions = [{ path: PRD_PATH, sha256: sha("p") }]; }),
    "prd = spec": mutated(initialObject, (r) => { r.sources.spec.path = PRD_PATH; }),
    "65 companions": mutated(initialObject, (r) => { r.sources.companions = manyCompanions(65); }),
  };
  for (const [label, object] of Object.entries(cases)) {
    assert.deepStrictEqual(parse(object), refuse("DRR-SOURCES"), label);
  }
  assert.equal(parse(mutated(initialObject, (r) => { r.sources.companions = manyCompanions(64); })).ok, true, "64 companions parse");
  assert.equal(parse(mutated(initialObject, (r) => { r.sources.companions = []; })).ok, true, "zero companions parse");
});

test("U2-9: SOURCES is decided before FINDING-IDS", () => {
  const object = mutated(() => initialObject({ verdict: "open-findings", openFindingIds: ["f-3"] }), (r) => { r.sources.companions.reverse(); });
  assert.deepStrictEqual(parse(object), refuse("DRR-SOURCES"));
});

// ------------------------------------------------------------------ U2-10

test("U2-10: kind, round and previous receipt must agree (initial = round 1 = no previous; delta = round 2 = previous)", () => {
  const cases = {
    "initial with a previous receipt": initialObject({ previousReceiptPath: RECEIPT1_PATH, previousReceiptSha256: sha("p") }),
    "initial with round 2": initialObject({ round: 2 }),
    "initial with round 2 and a previous receipt": initialObject({ round: 2, previousReceiptPath: RECEIPT1_PATH, previousReceiptSha256: sha("p") }),
    "delta with round 1": deltaObject({ round: 1 }),
    "delta with round 1 and no previous receipt": deltaObject({ round: 1, previousReceiptPath: null, previousReceiptSha256: null }),
    "delta without a previous receipt": deltaObject({ previousReceiptPath: null, previousReceiptSha256: null }),
  };
  for (const [label, object] of Object.entries(cases)) {
    assert.deepStrictEqual(parse(object), refuse("DRR-KIND-ROUND"), label);
  }
});

test("U2-10: a consistent initial and a consistent delta parse", () => {
  assert.equal(parse(initialObject()).ok, true);
  assert.equal(parse(deltaObject()).ok, true);
});

test("L3: a delta of any round from 2 up to the structural bound parses; above it is DRR-ROUND-EXCEEDED", () => {
  for (const round of [3, 4, 64]) assert.equal(parse(deltaObject({ round })).ok, true, `round ${round}`);
  for (const round of [65, 99]) {
    assert.deepStrictEqual(parse(deltaObject({ round })), refuse("DRR-ROUND-EXCEEDED"), `round ${round}`);
  }
});

// ------------------------------------------------------------------ U2-11

test("U2-11: create a delta receipt (spec digest changed, one open finding)", () => {
  const previous = previousOf(initialObject());
  const reviewedAt = "2026-10-07T11:30:00.000Z";
  const result = create({ previous, sources: clone(SOURCES_2), report: clone(REPORT_2), openFindingIds: ["F-3"], reviewedAt });
  assert.equal(result.ok, true, JSON.stringify(result));
  const expected = deltaObject({ previousReceiptSha256: sha(previous.bytes), reviewedAt });
  assert.deepStrictEqual(result.receipt, expected);
  assert.equal(result.receipt.kind, "delta");
  assert.equal(result.receipt.round, 2);
  assert.equal(result.receipt.previousReceiptPath, RECEIPT1_PATH);
  assert.equal(result.receipt.previousReceiptSha256, sha(previous.bytes));
  assert.equal(result.receipt.verdict, "open-findings");
  assert.ok(Buffer.from(result.bytes).equals(bytesOf(expected)));
  assert.equal(result.sha256, sha(bytesOf(expected)));
  assert.deepStrictEqual(parseDesignReviewReceipt(result.bytes).receipt, expected);
});

test("U2-11: any single changed source (PRD, Spec, companion digest, added or removed companion) permits a delta", () => {
  const variants = {
    "spec digest": (s) => { s.spec.sha256 = sha("spec-2"); },
    "prd digest": (s) => { s.prd.sha256 = sha("prd-2"); },
    "companion digest": (s) => { s.companions[0].sha256 = sha("design-2"); },
    "companion added": (s) => { s.companions.push({ path: "specs/feat-x/zz-extra.md", sha256: sha("extra") }); },
    "companion removed": (s) => { s.companions.pop(); },
  };
  const previous = previousOf(initialObject());
  for (const [label, fn] of Object.entries(variants)) {
    const sources = sourcesWith(fn);
    const result = create({ previous, sources, report: clone(REPORT_2), openFindingIds: ["F-3"] });
    assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`);
    assert.equal(result.receipt.kind, "delta", label);
    assert.deepStrictEqual(result.receipt.sources, sources, label);
  }
});

test("U2-11: a delta without open findings is a round-2 PASS", () => {
  const result = create({ previous: previousOf(initialObject({ verdict: "open-findings", openFindingIds: ["F-3"] })), sources: clone(SOURCES_2), report: clone(REPORT_2), openFindingIds: [] });
  assert.equal(result.ok, true);
  assert.equal(result.receipt.verdict, "pass");
  assert.equal(result.receipt.round, 2);
});

// ------------------------------------------------------------------ U2-12

// C66-DR: the previous receipt of these three cases is an open-findings round (a PASS over unchanged sources is DRR-COURSE-COMPLETE since PO 2026-11-25); the unchanged-sources rule they pin is untouched.
test("U2-12: a delta over identical sources is DRR-DELTA-UNCHANGED", () => {
  const previous = previousOf(initialObject({ verdict: "open-findings", openFindingIds: ["F-1"] }));
  assert.deepStrictEqual(create({ previous, sources: clone(SOURCES_1), report: clone(REPORT_2), openFindingIds: ["F-1"] }), refuse("DRR-DELTA-UNCHANGED"));
});

test("U2-12: a different report, findings or timestamp does not make unchanged sources changed", () => {
  const previous = previousOf(initialObject({ verdict: "open-findings", openFindingIds: ["F-1"] }));
  const result = create({
    previous, sources: clone(SOURCES_1), report: clone(REPORT_2), openFindingIds: ["F-3", "AC-ONE"], reviewedAt: "2026-10-08T08:00:00.000Z",
  });
  assert.deepStrictEqual(result, refuse("DRR-DELTA-UNCHANGED"));
});

test("U2-12: unchanged is judged on canonical sources, so companion input order does not matter", () => {
  const previous = previousOf(initialObject({ verdict: "open-findings", openFindingIds: ["F-1"] }));
  const reordered = sourcesWith((s) => { s.companions.reverse(); });
  assert.deepStrictEqual(create({ previous, sources: reordered, report: clone(REPORT_2), openFindingIds: ["F-1"] }), refuse("DRR-DELTA-UNCHANGED"));
});

test("PO 2026-11-09: a delta over unchanged sources may withdraw findings and names them on the receipt", () => {
  const previous = previousOf(initialObject({ verdict: "open-findings", openFindingIds: ["F-1", "F-2"] }));
  const result = create({ previous, sources: clone(SOURCES_1), report: clone(REPORT_2), openFindingIds: ["F-2"] });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.receipt.kind, "delta");
  assert.equal(result.receipt.verdict, "open-findings");
  assert.deepStrictEqual(result.receipt.withdrawnFindingIds, ["F-1"]);
  const summary = summarizeDesignReviewReceipt({ path: RECEIPT2_PATH, bytes: result.bytes });
  assert.deepStrictEqual(summary.summary.withdrawnFindingIds, ["F-1"]);
  const all = create({ previous, sources: clone(SOURCES_1), report: clone(REPORT_2), openFindingIds: [] });
  assert.equal(all.receipt.verdict, "pass");
  assert.deepStrictEqual(all.receipt.withdrawnFindingIds, ["F-1", "F-2"]);
});

test("PO 2026-11-09: unchanged sources stay refused when nothing is withdrawn or a new finding appears", () => {
  const previous = previousOf(initialObject({ verdict: "open-findings", openFindingIds: ["F-1", "F-2"] }));
  assert.deepStrictEqual(create({ previous, sources: clone(SOURCES_1), report: clone(REPORT_2), openFindingIds: ["F-1", "F-2"] }), refuse("DRR-DELTA-UNCHANGED"));
  assert.deepStrictEqual(create({ previous, sources: clone(SOURCES_1), report: clone(REPORT_2), openFindingIds: ["F-1", "F-9"] }), refuse("DRR-DELTA-UNCHANGED"));
});

test("PO 2026-11-09: a delta over changed sources carries no withdrawal field", () => {
  const previous = previousOf(initialObject({ verdict: "open-findings", openFindingIds: ["F-1"] }));
  const changed = sourcesWith((s) => { s.spec.sha256 = "b".repeat(64); });
  const result = create({ previous, sources: changed, report: clone(REPORT_2), openFindingIds: [] });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(Object.hasOwn(result.receipt, "withdrawnFindingIds"), false);
});

// ------------------------------------------------------------------ U2-13

test("L3: a delta on a delta is round 3, chained to round 2 (delta rounds until pass)", () => {
  const previous = previousOf(deltaObject(), RECEIPT2_PATH);
  const sources = sourcesWith((s) => { s.companions[0].sha256 = sha("design-3"); }, SOURCES_2);
  const report = { path: "specs/feat-x/review/design-review-3.md", sha256: sha("report-3") };
  const result = create({ previous, sources, report });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepStrictEqual([result.receipt.kind, result.receipt.round, result.receipt.previousReceiptPath, result.receipt.previousReceiptSha256],
    ["delta", 3, RECEIPT2_PATH, sha(previous.bytes)]);
});

test("L3: a delta on a round-2 receipt keeps the chain and unchanged checks of create", () => {
  const report = { path: "specs/feat-x/review/design-review-3.md", sha256: sha("report-3") };
  const otherFeature = previousOf(deltaObject({ featureId: "feat-y" }), RECEIPT2_PATH);
  assert.deepStrictEqual(create({ previous: otherFeature, sources: clone(SOURCES_2), report }), refuse("DRR-DELTA-CHAIN"), "previous is a round-2 receipt of another feature");
  const identical = previousOf(deltaObject(), RECEIPT2_PATH);
  assert.deepStrictEqual(create({ previous: identical, sources: clone(SOURCES_2), report, openFindingIds: ["F-3"] }), refuse("DRR-DELTA-UNCHANGED"), "previous is a round-2 receipt over identical sources, nothing withdrawn");
  const withdrawn = create({ previous: identical, sources: clone(SOURCES_2), report, openFindingIds: [] });
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  assert.deepStrictEqual([withdrawn.receipt.round, withdrawn.receipt.verdict, withdrawn.receipt.withdrawnFindingIds], [3, "pass", ["F-3"]], "a round-3 delta over identical sources may withdraw round 2's finding");
});

test("L3: only a receipt at the structural bound refuses a further round (DRR-ROUND-EXCEEDED, before the chain checks)", () => {
  const report = { path: "specs/feat-x/review/design-review-65.md", sha256: sha("report-65") };
  const atBound = previousOf(deltaObject({ round: 64, featureId: "feat-y" }), RECEIPT2_PATH);
  assert.deepStrictEqual(create({ previous: atBound, sources: clone(SOURCES_2), report }), refuse("DRR-ROUND-EXCEEDED"));
});

// ------------------------------------------------------------------ C30-6

// PO 2026-11-16: one full round and two delta rounds. The policy bound is a creation rule: a longer chain made earlier still parses.
test("C30-6: the review policy is one full round plus two delta rounds; a fourth receipt is DRR-ROUND-CAP, round 3 still parses", () => {
  assert.equal(receiptLib.DESIGN_REVIEW_POLICY_ROUNDS, 3);
  assert.ok(DESIGN_REVIEW_MAX_ROUNDS > receiptLib.DESIGN_REVIEW_POLICY_ROUNDS, "the parse bound stays above the policy bound");
  const report = { path: "specs/feat-x/review/design-review-4.md", sha256: sha("report-4") };
  const roundThree = previousOf(deltaObject({ round: 3 }), RECEIPT2_PATH);
  const sources = sourcesWith((s) => { s.companions[0].sha256 = sha("design-4"); }, SOURCES_2);
  assert.deepStrictEqual(create({ previous: roundThree, sources, report }), refuse("DRR-ROUND-CAP"));
  assert.equal(parse(deltaObject({ round: 3 })).ok, true, "a round-3 receipt parses");
  assert.equal(parse(deltaObject({ round: 4 })).ok, true, "a chain made before the policy (round 4 and later) still parses");
  const chainLong = previousOf(deltaObject({ round: 4 }), RECEIPT2_PATH);
  assert.deepStrictEqual(create({ previous: chainLong, sources, report }), refuse("DRR-ROUND-CAP"), "no new receipt is made on a legacy chain either");
});

test("C30-6: the next round after a source drift is named only while a delta round is left", () => {
  const drifted = (round) => checkDesignReviewReceiptSources({ summary: summaryOf(deltaObject({ round }), RECEIPT2_PATH), currentSources: sourcesWith((s) => { s.companions[0].sha256 = sha("drift"); }, SOURCES_2) });
  assert.equal(drifted(2).nextRound, 3);
  assert.equal(drifted(3).nextRound, null, "after round 3 there is no next round to name");
});

const SPLIT_REPORT = [
  "Verdict: NOT READY",
  "",
  "Blocking findings:",
  "- DESIGN-REVIEW-1 the export of the first path would be refused by its own import (spec.md section 4)",
  "2. AC-155 a criterion names no journey",
  "",
  "Questions:",
  "- DESIGN-QUESTION-1 which slice runs first?",
  "- DESIGN-QUESTION-2 is an ADR needed for the storage choice?",
].join("\n");

test("C30-6: the report separates blocking findings from questions, and only the blocking ids are the open findings", () => {
  assert.deepStrictEqual(designReviewReportSections(SPLIT_REPORT), { structured: true, blocking: ["AC-155", "DESIGN-REVIEW-1"], questions: ["DESIGN-QUESTION-1", "DESIGN-QUESTION-2"] });
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(SPLIT_REPORT, ["DESIGN-REVIEW-1", "AC-155"]), { ok: true });
  // The Elephant cannot hold the design with a question, and cannot drop a blocking finding.
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(SPLIT_REPORT, ["DESIGN-REVIEW-1", "AC-155", "DESIGN-QUESTION-1"]),
    { ok: false, missing: [], extra: ["DESIGN-QUESTION-1"], questionsAsFindings: ["DESIGN-QUESTION-1"] });
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(SPLIT_REPORT, ["AC-155"]), { ok: false, missing: ["DESIGN-REVIEW-1"], extra: [], questionsAsFindings: [] });
});

test("C30-6: a report whose questions are all that is left reads as ready (no open finding), headings in markdown or bold count", () => {
  const onlyQuestions = ["**Verdict: READY**", "", "## Blocking findings", "- none", "", "## Questions", "- DESIGN-QUESTION-1 the colour scheme has no criterion"].join("\n");
  assert.deepStrictEqual(designReviewReportSections(onlyQuestions), { structured: true, blocking: [], questions: ["DESIGN-QUESTION-1"] });
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(onlyQuestions, []), { ok: true });
  assert.deepStrictEqual(designReviewReportSections("**Blocking findings:**\n- DESIGN-REVIEW-4 a cycle\n**Questions:**\n- DESIGN-QUESTION-1 x").blocking, ["DESIGN-REVIEW-4"]);
});

test("C31a: a label line ends the section, an id-anchored resolved status drops an item, and neither loses a genuine finding", () => {
  const label = "Round 1 questions, status against the current text:";
  const report = [
    "Blocking findings:",
    "- DESIGN-REVIEW-1 the snapshot has two locations; the data shape must be fixed before build.",
    "Repair:",
    "state one location.",
    "- DESIGN-REVIEW-2 a second finding after a short label and a prose line",
    "",
    label,
    "- DESIGN-QUESTION-1 (scope): resolved.",
    "- DESIGN-QUESTION-2: withdrawn",
    "",
    "Questions:",
    "- DESIGN-QUESTION-1 a new point reusing the id",
  ].join("\n");
  // The one-word "Repair:" label and the prose line do not end the section: the second finding is kept.
  assert.deepStrictEqual(designReviewReportSections(report), { structured: true, blocking: ["DESIGN-REVIEW-1", "DESIGN-REVIEW-2"], questions: ["DESIGN-QUESTION-1"] });
  assert.deepStrictEqual(designReviewReportLines(report), { blocking: { "DESIGN-REVIEW-1": 2, "DESIGN-REVIEW-2": 5 }, questions: { "DESIGN-QUESTION-1": 12 } });
  // Without the label line the earlier items are read, but the id-anchored status still drops the resolved ones; "fixed before build" does not.
  const noLabel = report.replace(`${label}\n`, "");
  assert.deepStrictEqual(designReviewReportSections(noLabel).blocking, ["DESIGN-REVIEW-1", "DESIGN-REVIEW-2"]);
  // A status that is not directly after the id does not count: the item stays open (fail open towards the hold).
  const hidden = "Blocking findings:\n- DESIGN-REVIEW-3 the import is refused; an earlier version of this was resolved elsewhere\n";
  assert.deepStrictEqual(designReviewReportSections(hidden).blocking, ["DESIGN-REVIEW-3"]);
  // C31b (cloud review of C31a): an intro sentence directly under the heading never ends the section, and an item that merely begins with
  // the word "Resolved" or "Closed-loop" is a genuine finding, not a status.
  const intro = "Blocking findings:\nThese two items block the build:\n- DR-1 first finding\n- DR-2 second finding\n";
  assert.deepStrictEqual(designReviewReportSections(intro).blocking, ["DR-1", "DR-2"]);
  const looksLikeStatus = "Blocking findings:\n- SEC-2: Resolved symlinks are not re-checked\n- SEC-3 - Closed-loop retry has no cap\n- SEC-4: withdrawn paths are still read\n";
  assert.deepStrictEqual(designReviewReportSections(looksLikeStatus).blocking, ["SEC-2", "SEC-3", "SEC-4"]);
  // An unrelated label after a blank line does not end the section either (it names no earlier round or status).
  const unrelated = "Blocking findings:\n- DR-1 one\n\nAlso these block the build:\n- DR-2 two\n";
  assert.deepStrictEqual(designReviewReportSections(unrelated).blocking, ["DR-1", "DR-2"]);
  // The status tokens of the real report shape are still recognised.
  const statusTokens = "Blocking findings:\n- DR-9 (scope): resolved. now lists it\n- DR-10 (x): resolved in substance.\n- DR-11: withdrawn\n- DR-12 (y): resolved for AC-2 (redirect), AC-8.\n";
  assert.deepStrictEqual(designReviewReportSections(statusTokens).blocking, []);
  // A markdown heading still ends the section as before.
  assert.deepStrictEqual(designReviewReportSections("Blocking findings:\n- DESIGN-REVIEW-4 x\n## Notes\n- DESIGN-REVIEW-5 y").blocking, ["DESIGN-REVIEW-4"]);
});

// C73 G4b (5) (AC-264 is the closest accepted criterion; Claude design greenfield, C2 rest): a blocker the report marks resolved is accepted either way. The status may stand in a bracket after the id, and passing such an id as
// --open-finding (the repair the refusal text itself names) is no DRC-FINDINGS-SPLIT. A genuine finding that merely mentions the word stays open and still must be passed.
test("C73-G4b (5): a resolved blocker is accepted whether or not it is passed as an open finding, and a bracketed status after the id counts", () => {
  const report = [
    "Blocking findings:",
    "- DESIGN-REVIEW-1 the snapshot has two locations.",
    "- DESIGN-REVIEW-2 (resolved in round 2): the cap is now stated.",
    "- DESIGN-REVIEW-3: resolved.",
    "- DESIGN-REVIEW-4 (blocking: must be closed before build) the import has no limit.",
  ].join("\n");
  assert.deepStrictEqual(designReviewReportSections(report).blocking, ["DESIGN-REVIEW-1", "DESIGN-REVIEW-4"], "a bracketed status drops the item; a bracket that only says the word closed stays open");
  assert.deepStrictEqual(sectionsModule.designReviewReportResolved?.(report), ["DESIGN-REVIEW-2", "DESIGN-REVIEW-3"]);
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(report, ["DESIGN-REVIEW-1", "DESIGN-REVIEW-4"]), { ok: true }, "not passing a resolved blocker is fine");
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(report, ["DESIGN-REVIEW-1", "DESIGN-REVIEW-2", "DESIGN-REVIEW-4"]), { ok: true }, "passing a resolved blocker is accepted too");
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(report, ["DESIGN-REVIEW-1"]), { ok: false, missing: ["DESIGN-REVIEW-4"], extra: [], questionsAsFindings: [] }, "a genuine finding is still required");
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(report, ["DESIGN-REVIEW-1", "DESIGN-REVIEW-4", "DESIGN-REVIEW-9"]), { ok: false, missing: [], extra: ["DESIGN-REVIEW-9"], questionsAsFindings: [] }, "an id the report does not list at all is still refused");
});

test("C30-6: a legacy report without a Blocking findings section is not split and is not checked", () => {
  const legacy = "NOT READY\nDESIGN-REVIEW-1 something\nDESIGN-REVIEW-2 something else";
  assert.deepStrictEqual(designReviewReportSections(legacy), { structured: false });
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(legacy, ["DESIGN-REVIEW-1", "DESIGN-REVIEW-2"]), { ok: true });
  assert.deepStrictEqual(designReviewReportSections(undefined), { structured: false });
});

// The replay of the stopped run, at the dispatch: a full review whose receipt was never made, then a second full dispatch.
test("C30-6: a second readiness dispatch is refused while an observed round has no receipt, names the delta route, and is admitted once the round is receipted", (t) => {
  const common = mkdtempSync(join(tmpdir(), "c30-6-"));
  t.after(() => rmSync(common, { recursive: true, force: true }));
  mkdirSync(join(common, "agent-pipeline"), { recursive: true });
  const nowMs = Date.parse("2026-11-16T10:00:00.000Z");
  const input = (text) => ({ hook_event_name: "PostToolUse", tool_name: "Agent", tool_input: { subagent_type: "pipeline-core:readiness-reviewer" },
    tool_response: { status: "completed", resolvedModel: "claude-sonnet-5-5", modelsUsed: ["claude-sonnet-5-5"], content: [{ type: "text", text }] } });
  assert.deepStrictEqual(listUnreceiptedDesignReviewRounds({ commonDir: common, nowMs }), [], "nothing observed yet: the first dispatch is admitted");
  assert.equal(designReviewRoundFinding({ subagentType: "pipeline-core:readiness-reviewer", unreceiptedRounds: [] }), null);
  const recorded = recordDesignReviewObservation({ commonDir: common, runner: "claude", input: input("Verdict: NOT READY\nBlocking findings:\n- DESIGN-REVIEW-1 x"), nowMs });
  assert.equal(recorded.status, "recorded");
  const open = listUnreceiptedDesignReviewRounds({ commonDir: common, nowMs: nowMs + 60_000 });
  assert.equal(open.length, 1, "the observed round has no receipt");
  const finding = designReviewRoundFinding({ subagentType: "pipeline-core:readiness-reviewer", unreceiptedRounds: open });
  assert.equal(finding.code, "DISPATCH-DESIGN-REVIEW-NO-RECEIPT");
  assert.match(finding.why, /one full round and at most two delta rounds/u);
  assert.match(finding.why, /export-report/u);
  assert.match(finding.why, /--previous/u, "the delta route is named");
  // Only the reviewer is held; any other role is untouched.
  assert.equal(designReviewRoundFinding({ subagentType: "pipeline-core:critic", unreceiptedRounds: open }), null);
  assert.equal(designReviewRoundFinding({ subagentType: "readiness-reviewer", unreceiptedRounds: open }).code, "DISPATCH-DESIGN-REVIEW-NO-RECEIPT", "the bare spelling counts too");
  // A round older than 48 hours is abandoned, never a permanent hold.
  assert.deepStrictEqual(listUnreceiptedDesignReviewRounds({ commonDir: common, nowMs: nowMs + 49 * 3_600_000 }), []);
  // The receipt stamps the observation: the next dispatch is admitted.
  const sha = (value) => createHash("sha256").update(value).digest("hex");
  assert.deepStrictEqual(consumeDesignReviewObservation({ commonDir: common, resultSha256: recorded.resultSha256, prdSha256: sha("prd"), specSha256: sha("spec") }), { ok: true });
  assert.deepStrictEqual(listUnreceiptedDesignReviewRounds({ commonDir: common, nowMs: nowMs + 60_000 }), [], "a receipted round holds nothing");
  // A store that cannot be read admits (the guard never invents a refusal).
  assert.deepStrictEqual(listUnreceiptedDesignReviewRounds({ commonDir: join(common, "does-not-exist") }), []);
});

// ------------------------------------------------------------------ U2-14

test("U2-14: a previous receipt of another feature, another PRD path or another Spec path is DRR-DELTA-CHAIN", () => {
  const otherPrd = initialObject({ sources: sourcesWith((s) => { s.prd.path = "specs/feat-x/prd_other.md"; }) });
  const otherSpec = initialObject({ sources: sourcesWith((s) => { s.spec.path = "specs/feat-x/spec-other.md"; }) });
  const cases = {
    "another featureId": initialObject({ featureId: "feat-y" }),
    "another PRD path": otherPrd,
    "another Spec path": otherSpec,
  };
  for (const [label, object] of Object.entries(cases)) {
    const result = create({ previous: previousOf(object), sources: clone(SOURCES_2), report: clone(REPORT_2) });
    assert.deepStrictEqual(result, refuse("DRR-DELTA-CHAIN"), label);
  }
  const movedPrd = sourcesWith((s) => { s.prd.path = "specs/feat-x/prd_moved.md"; s.spec.sha256 = sha("spec-2"); });
  assert.deepStrictEqual(create({ previous: previousOf(initialObject()), sources: movedPrd, report: clone(REPORT_2) }), refuse("DRR-DELTA-CHAIN"), "new PRD path");
  const movedSpec = sourcesWith((s) => { s.spec.path = "specs/feat-x/spec-moved.md"; });
  assert.deepStrictEqual(create({ previous: previousOf(initialObject()), sources: movedSpec, report: clone(REPORT_2) }), refuse("DRR-DELTA-CHAIN"), "new Spec path");
  assert.deepStrictEqual(create({ featureId: "feat-y", previous: previousOf(initialObject()), sources: clone(SOURCES_2), report: clone(REPORT_2) }), refuse("DRR-DELTA-CHAIN"), "new featureId");
});

test("U2-14: an unparseable previous receipt is DRR-DELTA-CHAIN", () => {
  const unparseable = {
    "truncated JSON": Buffer.from("{"),
    "empty": Buffer.alloc(0),
    "not canonical": Buffer.from(`${JSON.stringify(initialObject(), null, 2)}\n`),
    "extra key": bytesOf(initialObject({ dispatchId: "d-1" })),
  };
  for (const [label, bytes] of Object.entries(unparseable)) {
    const result = create({ previous: { path: RECEIPT1_PATH, bytes }, sources: clone(SOURCES_2), report: clone(REPORT_2) });
    assert.deepStrictEqual(result, refuse("DRR-DELTA-CHAIN"), label);
  }
});

// ------------------------------------------------------------------ U2-15

test("U2-15: equal sources pass, regardless of key order in the supplied object", () => {
  const summary = summaryOf(initialObject());
  assert.deepStrictEqual(checkDesignReviewReceiptSources({ summary, currentSources: clone(SOURCES_1) }), { ok: true });
  const reordered = {
    companions: SOURCES_1.companions.map((c) => ({ sha256: c.sha256, path: c.path })),
    spec: { sha256: SOURCES_1.spec.sha256, path: SOURCES_1.spec.path },
    prd: { sha256: SOURCES_1.prd.sha256, path: SOURCES_1.prd.path },
  };
  assert.deepStrictEqual(checkDesignReviewReceiptSources({ summary, currentSources: reordered }), { ok: true });
});

test("U2-15: drift after an initial receipt is DRR-SOURCE-DRIFT with nextRound 2", () => {
  const summary = summaryOf(initialObject());
  const drifts = {
    "spec digest": (s) => { s.spec.sha256 = sha("spec-9"); },
    "prd digest": (s) => { s.prd.sha256 = sha("prd-9"); },
    "companion digest": (s) => { s.companions[0].sha256 = sha("design-9"); },
    "companion absent": (s) => { s.companions[1].sha256 = null; },
    "companion added": (s) => { s.companions.push({ path: "specs/feat-x/zz-extra.md", sha256: sha("extra") }); },
    "companion removed": (s) => { s.companions.pop(); },
    "prd path": (s) => { s.prd.path = "specs/feat-x/prd_other.md"; },
  };
  for (const [label, fn] of Object.entries(drifts)) {
    const result = checkDesignReviewReceiptSources({ summary, currentSources: sourcesWith(fn) });
    assert.deepStrictEqual(result, { ok: false, code: "DRR-SOURCE-DRIFT", nextRound: 2 }, label);
  }
});

test("L3: drift after a delta is DRR-SOURCE-DRIFT with the next round (round plus one); at the structural bound nextRound is null", () => {
  const summary = summaryOf(deltaObject(), RECEIPT2_PATH);
  assert.deepStrictEqual(checkDesignReviewReceiptSources({ summary, currentSources: clone(SOURCES_2) }), { ok: true });
  const drifted = sourcesWith((s) => { s.companions[0].sha256 = sha("design-9"); }, SOURCES_2);
  assert.deepStrictEqual(checkDesignReviewReceiptSources({ summary, currentSources: drifted }), { ok: false, code: "DRR-SOURCE-DRIFT", nextRound: 3 });
  assert.deepStrictEqual(checkDesignReviewReceiptSources({ summary, currentSources: clone(SOURCES_1) }), { ok: false, code: "DRR-SOURCE-DRIFT", nextRound: 3 });
  const atBound = summaryOf(deltaObject({ round: 64 }), RECEIPT2_PATH);
  assert.deepStrictEqual(checkDesignReviewReceiptSources({ summary: atBound, currentSources: drifted }), { ok: false, code: "DRR-SOURCE-DRIFT", nextRound: null });
});

// ------------------------------------------------------------------ U2-16

test("U2-16: empty input and input above 65536 bytes are DRR-SIZE", () => {
  assert.deepStrictEqual(parseDesignReviewReceipt(Buffer.alloc(0)), refuse("DRR-SIZE"));
  assert.deepStrictEqual(parseDesignReviewReceipt(new Uint8Array(0)), refuse("DRR-SIZE"));
  assert.deepStrictEqual(parseDesignReviewReceipt(Buffer.alloc(65537, 0x7b)), refuse("DRR-SIZE"));
});

test("U2-16: exactly 65536 bytes is not a size refusal (it is decided by the later checks)", () => {
  assert.deepStrictEqual(parseDesignReviewReceipt(Buffer.alloc(65536, 0x7b)), refuse("DRR-JSON"));
});

test("U2-16: text that is not JSON is DRR-JSON", () => {
  for (const text of ["{", "not json", "{\"a\":", "[1,"]) {
    assert.deepStrictEqual(parseDesignReviewReceipt(Buffer.from(text)), refuse("DRR-JSON"), text);
  }
});

// ------------------------------------------------------------------ U2-17

test("U2-17: a featureId outside ^[a-z][a-z0-9-]{0,63}$ is DRR-SHAPE (create and parse)", () => {
  for (const featureId of ["Feat_X", "feat_x", "Feat-x", "1feat", "-feat", "", "f".repeat(65)]) {
    assert.deepStrictEqual(create({ featureId }), refuse("DRR-SHAPE"), `create ${JSON.stringify(featureId)}`);
    assert.deepStrictEqual(parse(initialObject({ featureId })), refuse("DRR-SHAPE"), `parse ${JSON.stringify(featureId)}`);
  }
  for (const featureId of ["f", `f${"a".repeat(63)}`, "feat-x-2"]) {
    assert.equal(create({ featureId }).ok, true, featureId);
    assert.equal(parse(initialObject({ featureId })).ok, true, featureId);
  }
});

test("U2-17: a reviewedAt that is not exactly new Date(x).toISOString() is DRR-SHAPE (create and parse)", () => {
  const bad = [
    "2026-10-07", "2026-10-07T10:00:00Z", "2026-10-07T10:00:00.0Z", "2026-10-07T10:00:00.000+00:00",
    " 2026-10-07T10:00:00.000Z", "2026-10-07T10:00:00.000Z ", "2026-10-07T10:00:00.000z", "not a date", "",
    "2026-02-30T10:00:00.000Z", "2026-13-01T10:00:00.000Z", 1790000000000,
  ];
  for (const reviewedAt of bad) {
    assert.deepStrictEqual(create({ reviewedAt }), refuse("DRR-SHAPE"), `create ${JSON.stringify(reviewedAt)}`);
    assert.deepStrictEqual(parse(initialObject({ reviewedAt })), refuse("DRR-SHAPE"), `parse ${JSON.stringify(reviewedAt)}`);
  }
  for (const reviewedAt of ["2026-10-07T10:00:00.000Z", "2024-02-29T23:59:59.999Z", "1970-01-01T00:00:00.000Z"]) {
    assert.equal(create({ reviewedAt }).ok, true, reviewedAt);
    assert.equal(parse(initialObject({ reviewedAt })).ok, true, reviewedAt);
  }
});

test("U2-17: a malformed reviewer (runner or model pattern) is DRR-SHAPE; the boundaries and bracketed models are accepted", () => {
  const bad = [
    { runner: "Claude", model: "m" }, { runner: "", model: "m" }, { runner: "1x", model: "m" }, { runner: "a b", model: "m" },
    { runner: "a".repeat(65), model: "m" },
    { runner: "claude", model: "" }, { runner: "claude", model: "-x" }, { runner: "claude", model: "a b" },
    { runner: "claude", model: "bad/model" }, { runner: "claude", model: "m".repeat(129) },
  ];
  for (const reviewer of bad) {
    assert.deepStrictEqual(create({ reviewer }), refuse("DRR-SHAPE"), `create ${JSON.stringify(reviewer)}`);
    assert.deepStrictEqual(parse(initialObject({ reviewer })), refuse("DRR-SHAPE"), `parse ${JSON.stringify(reviewer)}`);
  }
  const good = [
    { runner: "a".repeat(64), model: "m" }, { runner: "claude", model: "m".repeat(128) },
    { runner: "claude", model: "claude-opus-4-7[1m]" }, { runner: "codex", model: "gpt-5.2:high" }, { runner: "x", model: "o3" },
  ];
  for (const reviewer of good) {
    assert.equal(create({ reviewer }).ok, true, JSON.stringify(reviewer));
    assert.equal(parse(initialObject({ reviewer })).ok, true, JSON.stringify(reviewer));
  }
});

// ------------------------------------------------------------------ U2-18

test("U2-18: the summary has exactly the contract keys and the file digest", () => {
  const object = initialObject({ verdict: "open-findings", openFindingIds: ["AC-ONE", "F-3"] });
  const bytes = bytesOf(object);
  const result = summarizeDesignReviewReceipt({ path: RECEIPT1_PATH, bytes });
  assert.deepStrictEqual(result, {
    ok: true,
    summary: {
      path: RECEIPT1_PATH,
      sha256: sha(bytes),
      featureId: FEATURE,
      kind: "initial",
      round: 1,
      previousReceiptPath: null,
      previousReceiptSha256: null,
      sources: clone(SOURCES_1),
      report: clone(REPORT_1),
      verdict: "open-findings",
      openFindingIds: ["AC-ONE", "F-3"],
    },
  });
  for (const omitted of ["schema", "reviewer", "reviewedAt"]) {
    assert.equal(Object.hasOwn(result.summary, omitted), false, omitted);
  }
});

test("U2-18: a delta summary carries the previous receipt path and digest, and matches a created receipt's digest", () => {
  const previous = previousOf(initialObject());
  const created = create({ previous, sources: clone(SOURCES_2), report: clone(REPORT_2), openFindingIds: ["F-3"] });
  const result = summarizeDesignReviewReceipt({ path: RECEIPT2_PATH, bytes: created.bytes });
  assert.equal(result.ok, true);
  assert.deepStrictEqual(Object.keys(result).sort(), ["ok", "summary"]);
  assert.equal(result.summary.path, RECEIPT2_PATH);
  assert.equal(result.summary.sha256, created.sha256);
  assert.equal(result.summary.kind, "delta");
  assert.equal(result.summary.round, 2);
  assert.equal(result.summary.previousReceiptPath, RECEIPT1_PATH);
  assert.equal(result.summary.previousReceiptSha256, sha(previous.bytes));
  assert.deepStrictEqual(result.summary.sources, SOURCES_2);
  assert.deepStrictEqual(result.summary.report, REPORT_2);
  assert.equal(result.summary.verdict, "open-findings");
  assert.deepStrictEqual(Object.keys(result.summary).sort(), [
    "featureId", "kind", "openFindingIds", "path", "previousReceiptPath", "previousReceiptSha256", "report", "round", "sha256", "sources", "verdict",
  ]);
});

test("U2-18: summarize passes the parse refusal code through", () => {
  const cases = [
    [Buffer.alloc(0), "DRR-SIZE"],
    [Buffer.from("{"), "DRR-JSON"],
    [Buffer.from(`${JSON.stringify(initialObject(), null, 2)}\n`), "DRR-NONCANONICAL"],
    [bytesOf(initialObject({ dispatchId: "d-1" })), "DRR-SHAPE"],
    [bytesOf(initialObject({ verdict: "pass", openFindingIds: ["F-3"] })), "DRR-VERDICT"],
    [bytesOf(deltaObject({ round: 65 })), "DRR-ROUND-EXCEEDED"],
  ];
  for (const [bytes, code] of cases) {
    assert.deepStrictEqual(summarizeDesignReviewReceipt({ path: RECEIPT1_PATH, bytes }), refuse(code), code);
  }
});

// ------------------------------------------------------------------ U2-19

// D247 (L3 part 3): the optional, closed reviewer observation.
const OBSERVED = { assurance: "host-observed-tool-use", modelsUsed: ["claude-sonnet-4", REVIEWER.model], resultSha256: REPORT_1.sha256 };
const UNOBSERVED = { assurance: "unobserved", modelsUsed: [], resultSha256: null };

test("D247: an observed and an unobserved receipt round-trip; a receipt without the field is byte-unchanged", async () => {
  const { isHostObservedDesignReview } = await import("./design-review-receipt.mjs");
  const observed = create({ reviewerObservation: clone(OBSERVED) });
  assert.equal(observed.ok, true, JSON.stringify(observed));
  assert.deepEqual(parse(Buffer.from(observed.bytes)).receipt.reviewerObservation, OBSERVED);
  assert.equal(isHostObservedDesignReview(observed.receipt), true);
  const unobserved = create({ reviewerObservation: clone(UNOBSERVED) });
  assert.equal(unobserved.ok, true);
  assert.equal(isHostObservedDesignReview(unobserved.receipt), false);
  assert.equal(isHostObservedDesignReview(create().receipt), false, "a receipt made before the observation route is not observed");
  assert.deepEqual(Buffer.from(create().bytes), bytesOf(initialObject()), "without the field the bytes are the hand-built v1 receipt");
});

test("D247: the observation must bind the bound report and name the reviewer model last (DRR-OBSERVATION)", () => {
  assert.deepEqual(create({ reviewerObservation: { ...OBSERVED, resultSha256: REPORT_2.sha256 } }), refuse("DRR-OBSERVATION"));
  assert.deepEqual(create({ reviewerObservation: { ...OBSERVED, modelsUsed: [REVIEWER.model, "claude-sonnet-4"] } }), refuse("DRR-OBSERVATION"));
  assert.deepEqual(parse(initialObject({ reviewerObservation: { ...OBSERVED, resultSha256: REPORT_2.sha256 } })), refuse("DRR-OBSERVATION"));
  // A sanitized report: the observation is the unpublished original's digest.
  const sanitized = { ...REPORT_1, originalSha256: sha("original-1") };
  assert.equal(create({ report: sanitized, reviewerObservation: { ...OBSERVED, resultSha256: sha("original-1") } }).ok, true);
  assert.deepEqual(create({ report: sanitized, reviewerObservation: clone(OBSERVED) }), refuse("DRR-OBSERVATION"));
});

test("D247: the observation is closed and well-formed, else DRR-SHAPE", () => {
  for (const bad of [
    { ...OBSERVED, extra: 1 }, { assurance: OBSERVED.assurance, modelsUsed: OBSERVED.modelsUsed },
    { ...OBSERVED, assurance: "self-asserted" }, { ...OBSERVED, modelsUsed: [] }, { ...OBSERVED, modelsUsed: [REVIEWER.model, REVIEWER.model] },
    { ...OBSERVED, modelsUsed: ["unknown"] }, { ...OBSERVED, resultSha256: null }, { ...UNOBSERVED, modelsUsed: [REVIEWER.model] },
    { ...UNOBSERVED, resultSha256: REPORT_1.sha256 }, { ...OBSERVED, modelsUsed: Array.from({ length: 9 }, (_, i) => `m-${i}`) }, null,
  ]) {
    assert.deepEqual(create({ reviewerObservation: bad }), refuse("DRR-SHAPE"), JSON.stringify(bad));
    assert.deepEqual(parse(initialObject({ reviewerObservation: bad })), refuse("DRR-SHAPE"), JSON.stringify(bad));
  }
});

test("D247: the binding summary never carries the observation", () => {
  const summary = summaryOf(initialObject({ reviewerObservation: clone(OBSERVED) }));
  assert.equal("reviewerObservation" in summary, false);
  const plain = summaryOf(initialObject());
  assert.deepEqual(Object.keys(summary).sort(), Object.keys(plain).sort());
});

test("U2-19: the module imports only node:crypto and canonical from po-approval-proof (import rule of the contract header)", () => {
  const source = readFileSync(new URL("./design-review-receipt.mjs", import.meta.url), "utf8");
  const specifiers = [...source.matchAll(/\bfrom\s*["']([^"']+)["']/gu)].map((match) => match[1]);
  assert.deepStrictEqual([...new Set(specifiers)].sort(), ["./po-approval-proof.mjs", "node:crypto"]);
  assert.match(source, /import\s*\{[^}]*\bcanonical\b[^}]*\}\s*from\s*["']\.\/po-approval-proof\.mjs["']/u);
  assert.doesNotMatch(source, /\bimport\s*\(/u, "no dynamic import");
  assert.doesNotMatch(source, /\brequire\s*\(/u, "no require");
  assert.doesNotMatch(source, /^\s*import\s+["']/mu, "no side-effect import");
});

// ------------------------------------------------------------------ AC-155: foundational decision continuity
// The single design review assesses each foundational Spec decision: before it can PASS, every declared decision
// carries an ADR reference, a register reference or a recorded non-significance reason. The receipt schema is NOT
// extended (v1 keys stay closed); the evidence lives in the Spec, whose digest the receipt already binds.

const decisionSpec = (lines) => Buffer.from(
  ["# Spec", "", "## Foundational decisions", "", ...lines, "", "## Requirements", "", "- DEC-99: outside the section, never counted", ""].join("\n"),
  "utf8",
);
const specInput = (bytes, over = {}) => ({
  featureId: FEATURE,
  previous: null,
  sources: { ...clone(SOURCES_1), spec: { path: SPEC_PATH, sha256: sha(bytes) } },
  reviewer: clone(REVIEWER),
  report: clone(REPORT_1),
  openFindingIds: [],
  reviewedAt: REVIEWED_AT,
  specBytes: bytes,
  ...over,
});
const TRACED = decisionSpec([
  "- DEC-01: Persist state in SQLite. ADR: ADR-0007",
  "- DEC-02: Retry a failed job three times. Register: D12",
  "- DEC-03: Name the log file app.log. Not significant: a local naming choice that is trivially reversible",
]);
const UNTRACED = decisionSpec([
  "- DEC-01: Persist state in SQLite.",
  "- DEC-02: Retry a failed job three times. Register: TBD",
  "- DEC-03: Name the log file app.log. Not significant: a local naming choice that is trivially reversible",
]);

test("AC-155-1: assessSpecDecisionContinuity resolves an ADR reference, a register reference and a non-significance reason", () => {
  assert.equal(typeof receiptLib.assessSpecDecisionContinuity, "function");
  const result = receiptLib.assessSpecDecisionContinuity(TRACED);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.declared, 3);
  assert.deepStrictEqual(result.decisions.map((entry) => [entry.id, entry.trace]), [["DEC-01", "adr"], ["DEC-02", "register"], ["DEC-03", "non-significant"]]);
});

test("AC-155-2: every declared decision without a usable trace is named; placeholders and short reasons do not count", () => {
  assert.equal(typeof receiptLib.assessSpecDecisionContinuity, "function");
  const result = receiptLib.assessSpecDecisionContinuity(decisionSpec([
    "- DEC-01: Persist state in SQLite.",
    "- DEC-02: Retry three times. Register: TBD",
    "- DEC-03: Name the log file. Not significant: n/a",
    "- DEC-04: Pick a port. Not significant: short",
    "- DEC-05: Cache results. ADR: ADR-",
    "- DEC-06: Queue jobs. ADR: ADR-0011",
  ]));
  assert.deepStrictEqual([result.ok, result.code, result.declared], [false, "DRR-DECISION-TRACE", 6]);
  assert.deepStrictEqual(result.unresolved, ["DEC-01", "DEC-02", "DEC-03", "DEC-04", "DEC-05"]);
});

test("AC-155-3: a Spec that declares no decisions section behaves as before; an entry without an id is named by position and may continue on an indented line", () => {
  assert.equal(typeof receiptLib.assessSpecDecisionContinuity, "function");
  assert.deepStrictEqual(receiptLib.assessSpecDecisionContinuity(Buffer.from("# Spec\n\nNo decisions are declared here.\n")), { ok: true, declared: 0, decisions: [] });
  const continued = receiptLib.assessSpecDecisionContinuity(decisionSpec(["- Use a queue for background jobs", "  ADR: ADR-0021"]));
  assert.equal(continued.ok, true, JSON.stringify(continued));
  assert.deepStrictEqual(continued.decisions.map((entry) => entry.id), ["#1"]);
  assert.deepStrictEqual(receiptLib.assessSpecDecisionContinuity(decisionSpec(["- Use a queue for background jobs"])).unresolved, ["#1"]);
});

test("AC-155-4: input that is not decodable Spec bytes is DRR-SPEC-BYTES", () => {
  assert.equal(typeof receiptLib.assessSpecDecisionContinuity, "function");
  assert.deepStrictEqual(receiptLib.assessSpecDecisionContinuity(Uint8Array.of(0xff, 0xfe, 0x41)), refuse("DRR-SPEC-BYTES"));
  assert.deepStrictEqual(receiptLib.assessSpecDecisionContinuity("# Spec"), refuse("DRR-SPEC-BYTES"));
});

test("AC-155-5: createDesignReviewReceipt refuses a PASS while a declared decision is unresolved, and names it", () => {
  const refused = createDesignReviewReceipt(specInput(UNTRACED));
  assert.deepStrictEqual([refused.ok, refused.code, refused.unresolved], [false, "DRR-DECISION-TRACE", ["DEC-01", "DEC-02"]]);
});

test("AC-155-6: a fully traced Spec passes, and the receipt keeps its closed v1 shape", () => {
  const created = createDesignReviewReceipt(specInput(TRACED));
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.receipt.verdict, "pass");
  assert.deepStrictEqual(Object.keys(created.receipt).sort(), RECEIPT_KEYS);
  assert.equal(parseDesignReviewReceipt(created.bytes).ok, true);
});

test("AC-155-7: the refusal applies to a PASS only; a receipt that records open findings is still produced, so the gap can be a finding", () => {
  const created = createDesignReviewReceipt(specInput(UNTRACED, { openFindingIds: ["F-DECISION-TRACE"] }));
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.receipt.verdict, "open-findings");
});

test("AC-155-8: Spec bytes that are not the bound Spec are refused (DRR-SPEC-BYTES); omitting them leaves the receipt route unchanged", () => {
  assert.deepStrictEqual(createDesignReviewReceipt(specInput(TRACED, { specBytes: Buffer.from("another spec") })), refuse("DRR-SPEC-BYTES"));
  const { specBytes, ...withoutBytes } = specInput(UNTRACED);
  assert.equal(specBytes instanceof Uint8Array, true);
  assert.equal(createDesignReviewReceipt(withoutBytes).ok, true);
});

// ------------------------------------------------------------------ C66-DR (PO 2026-11-25): the course ends after a pass

test("C66-DR: a round after a PASS over unchanged documents is DRR-COURSE-COMPLETE, at round 1 and round 2 alike", () => {
  const afterInitial = previousOf(initialObject());
  assert.deepStrictEqual(create({ previous: afterInitial, sources: clone(SOURCES_1), report: clone(REPORT_2) }), refuse("DRR-COURSE-COMPLETE"));
  const afterDelta = previousOf(deltaObject({ verdict: "pass", openFindingIds: [] }), RECEIPT2_PATH);
  const report = { path: "specs/feat-x/review/design-review-3.md", sha256: sha("report-3") };
  assert.deepStrictEqual(create({ previous: afterDelta, sources: clone(SOURCES_2), report }), refuse("DRR-COURSE-COMPLETE"));
  assert.deepStrictEqual(create({ previous: afterDelta, sources: clone(SOURCES_2), report, openFindingIds: ["F-9"] }), refuse("DRR-COURSE-COMPLETE"), "new findings over unchanged documents do not reopen the course");
});

test("C66-DR: a round after a PASS with a changed PRD, Spec or companion stays admitted as a delta", () => {
  const previous = previousOf(initialObject());
  const variants = [
    sourcesWith((s) => { s.spec.sha256 = sha("spec-answered"); }),
    sourcesWith((s) => { s.prd.sha256 = sha("prd-answered"); }),
    sourcesWith((s) => { s.companions[0].sha256 = sha("design-answered"); }),
    sourcesWith((s) => { s.companions.pop(); }),
  ];
  for (const sources of variants) {
    const result = create({ previous, sources, report: clone(REPORT_2) });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepStrictEqual([result.receipt.kind, result.receipt.round], ["delta", 2]);
  }
});

test("C66-DR: DRR-DELTA-UNCHANGED stays the answer after an open-findings round; the round cap of 3 stays the ceiling", () => {
  const previous = previousOf(initialObject({ verdict: "open-findings", openFindingIds: ["F-1"] }));
  assert.deepStrictEqual(create({ previous, sources: clone(SOURCES_1), report: clone(REPORT_2), openFindingIds: ["F-1"] }), refuse("DRR-DELTA-UNCHANGED"));
  const roundThreePass = previousOf(deltaObject({ round: 3, verdict: "pass", openFindingIds: [] }), RECEIPT2_PATH);
  const changed = sourcesWith((s) => { s.companions[0].sha256 = sha("design-4"); }, SOURCES_2);
  assert.deepStrictEqual(create({ previous: roundThreePass, sources: changed, report: { path: "specs/feat-x/review/design-review-4.md", sha256: sha("report-4") } }), refuse("DRR-ROUND-CAP"));
});

// ------------------------------------------------------------------ C80-W1-3: Design-Review P0 fixes

test("C80-W1-3 (4): nested indented sub-bullets and German status/notes never become open blocking findings, while genuine blockers stay open", () => {
  const germanReady = [
    "Verdict: READY",
    "",
    "### Blocking findings:",
    "- keine (keine blockierenden Befunde offen)",
    "  - AC-15 ist jetzt im Spec konkretisiert, erledigt.",
    "  - DESIGN-REVIEW-1: behoben in Runde 2.",
    "",
    "**Hinweise**",
    "- AC-22 wurde geprüft und ist geklärt.",
    "",
    "### Nicht-blockierende Hinweise",
    "- SPEC-99: nur redaktionell.",
    "",
    "Questions:",
    "- DESIGN-QUESTION-1 bleibt eine Frage an den Elefanten?",
    "  - AC-18 Unterpunkt unter einer Frage.",
  ].join("\n");
  assert.deepStrictEqual(designReviewReportSections(germanReady), {
    structured: true,
    blocking: [],
    questions: ["DESIGN-QUESTION-1"],
  });
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(germanReady, []), { ok: true });

  const germanDeltaWithResolved = [
    "Verdict: READY",
    "",
    "Blocking findings:",
    "- DESIGN-REVIEW-1: erledigt.",
    "- DESIGN-REVIEW-2 (behoben in Runde 2): behoben.",
    "- DESIGN-REVIEW-3 (Runde 1): zurückgezogen für AC-4.",
    "- DESIGN-REVIEW-4: geschlossen.",
    "- DESIGN-REVIEW-5: aufgelöst.",
    "- DESIGN-REVIEW-6: bestätigt.",
    "- DESIGN-REVIEW-7: abgeschlossen.",
    "- DESIGN-REVIEW-8: geklärt.",
    "",
    "Frühere Punkte, Status:",
    "- DESIGN-REVIEW-9: noch erwähnt als Hinweis.",
  ].join("\n");
  assert.deepStrictEqual(designReviewReportSections(germanDeltaWithResolved).blocking, []);
  assert.deepStrictEqual(sectionsModule.designReviewReportResolved(germanDeltaWithResolved), [
    "DESIGN-REVIEW-1",
    "DESIGN-REVIEW-2",
    "DESIGN-REVIEW-3",
    "DESIGN-REVIEW-4",
    "DESIGN-REVIEW-5",
    "DESIGN-REVIEW-6",
    "DESIGN-REVIEW-7",
    "DESIGN-REVIEW-8",
  ]);
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(germanDeltaWithResolved, []), { ok: true });

  const genuineOpen = [
    "Blocking findings:",
    "- DESIGN-REVIEW-10: Geschlossene Schleife hat kein Retry-Limit.",
    "- DESIGN-REVIEW-11: Behoben werden muss noch die Validierung.",
    "  - AC-99: erledigt als Detailnotiz.",
    "",
    "**Hinweise**",
    "- AC-100: nicht blockierend.",
  ].join("\n");
  assert.deepStrictEqual(designReviewReportSections(genuineOpen).blocking, ["DESIGN-REVIEW-10", "DESIGN-REVIEW-11"]);
  assert.deepStrictEqual(checkOpenFindingsAgainstReport(genuineOpen, ["DESIGN-REVIEW-10", "DESIGN-REVIEW-11"]), { ok: true });

  const noneBeforeHeading = [
    "Blocking findings:",
    "- none",
    "**Hinweise**",
    "- AC-50 sollte keine blockierende Feststellung wieder öffnen.",
    "### Nicht-blockierende Hinweise",
    "- AC-51 bleibt ebenfalls nicht-blockierend.",
    "Questions:",
    "- DESIGN-QUESTION-2 ist offen?",
  ].join("\n");
  assert.deepStrictEqual(designReviewReportSections(noneBeforeHeading), {
    structured: true,
    blocking: [],
    questions: ["DESIGN-QUESTION-2"],
  });
});

test("C80-W1-3 (1 & 3): export-report auto-redacts host paths, create verifies without --original-report, rejects tampering, and --overwrite-uncommitted replaces uncommitted draft receipts", async (t) => {
  const { execFileSync } = await import("node:child_process");
  const { existsSync, realpathSync, writeFileSync } = await import("node:fs");
  const { exportReportFromObservation, createReceiptFromDisk, main } = await import("../scripts/design-review-receipt.mjs");
  const { findResidualHostPath } = await import("./capture-evidence-core.mjs");

  const repo = realpathSync(mkdtempSync(join(tmpdir(), "c80-drc-")));
  const commonDir = mkdtempSync(join(tmpdir(), "c80-drc-common-"));
  t.after(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(commonDir, { recursive: true, force: true });
  });

  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
  mkdirSync(join(repo, "specs/feat-x/evidence"), { recursive: true });
  writeFileSync(join(repo, "specs/feat-x/prd.md"), "# PRD\n\nproduct\n");
  writeFileSync(join(repo, "specs/feat-x/spec.md"), "# Spec\n\nspec\n");
  execFileSync("git", ["add", "specs/feat-x/prd.md", "specs/feat-x/spec.md"], { cwd: repo });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

  const rawReport = [
    "Verdict: READY",
    "",
    "Blocking findings:",
    "- none",
    "",
    "Questions:",
    `- DESIGN-QUESTION-1 checked ${repo}/specs/feat-x/spec.md, /home/alice/work/a.md, /Users/bob/proj/b.md, /mnt/c/Users/carol/c.md, and C:\\Users\\dave\\d.md.`,
    "",
  ].join("\n");

  const recorded = recordDesignReviewObservation({
    commonDir,
    runner: "claude",
    input: {
      hook_event_name: "PostToolUse",
      tool_name: "Agent",
      tool_input: { subagent_type: "pipeline-core:readiness-reviewer" },
      tool_response: { status: "completed", resolvedModel: "claude-opus-4-7", modelsUsed: ["claude-opus-4-7"], content: [{ type: "text", text: rawReport }] },
    },
    nowMs: Date.parse("2026-12-06T12:00:00.000Z"),
  });
  assert.equal(recorded.status, "recorded");

  const reportOut = "specs/feat-x/evidence/design-review-report-1.md";
  const exported = exportReportFromObservation({ repo, outPath: reportOut, observation: null }, { commonDirFn: () => commonDir });
  assert.equal(exported.ok, true, JSON.stringify(exported));
  const exportedText = readFileSync(join(repo, reportOut), "utf8");
  assert.equal(findResidualHostPath(exportedText), null, `exported report must have no residual host path: ${exportedText}`);
  assert.ok(exportedText.includes("<repo-root>/specs/feat-x/spec.md"));
  assert.ok(!exportedText.includes(repo));
  assert.ok(!exportedText.includes("/home/alice/work"));
  assert.ok(!exportedText.includes("/Users/bob/proj"));
  assert.ok(!exportedText.includes("/mnt/c/Users/carol"));
  assert.ok(!exportedText.includes("C:\\Users\\dave"));

  // Happy path: create verifies against exported redacted report WITHOUT --original-report
  const receiptOut = "specs/feat-x/evidence/design-review-1.receipt.json";
  const created = createReceiptFromDisk({
    repo,
    featureId: "feat-x",
    reportPath: reportOut,
    prdPath: "specs/feat-x/prd.md",
    specPath: "specs/feat-x/spec.md",
    outPath: receiptOut,
    openFindingIds: [],
  }, { env: { CLAUDECODE: "1" }, now: () => new Date("2026-12-06T12:01:00.000Z"), commonDirFn: () => commonDir });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.reviewerObservation.assurance, "host-observed-tool-use");
  assert.equal(created.receipt.report.originalSha256, sha(rawReport));

  // Bug 3: overwriting uncommitted draft receipt at same outPath with --overwrite-uncommitted succeeds instead of DRC-OBSERVATION-REPLAYED
  const overwritten = createReceiptFromDisk({
    repo,
    featureId: "feat-x",
    reportPath: reportOut,
    prdPath: "specs/feat-x/prd.md",
    specPath: "specs/feat-x/spec.md",
    outPath: receiptOut,
    openFindingIds: [],
    overwriteUncommitted: true,
  }, { env: { CLAUDECODE: "1" }, now: () => new Date("2026-12-06T12:02:00.000Z"), commonDirFn: () => commonDir });
  assert.equal(overwritten.ok, true, JSON.stringify(overwritten));

  // Replay to a DIFFERENT receipt path is still refused even with --overwrite-uncommitted
  const replayOther = createReceiptFromDisk({
    repo,
    featureId: "feat-x",
    reportPath: reportOut,
    prdPath: "specs/feat-x/prd.md",
    specPath: "specs/feat-x/spec.md",
    outPath: "specs/feat-x/evidence/design-review-2.receipt.json",
    openFindingIds: [],
    overwriteUncommitted: true,
  }, { env: { CLAUDECODE: "1" }, now: () => new Date("2026-12-06T12:03:00.000Z"), commonDirFn: () => commonDir });
  assert.equal(replayOther.ok, false);
  assert.equal(replayOther.code, "DRC-OBSERVATION-REPLAYED");

  // Once committed and clean in HEAD, --overwrite-uncommitted is refused
  execFileSync("git", ["add", reportOut, receiptOut], { cwd: repo });
  execFileSync("git", ["commit", "-q", "-m", "commit receipt"], { cwd: repo });
  const committedOverwrite = createReceiptFromDisk({
    repo,
    featureId: "feat-x",
    reportPath: reportOut,
    prdPath: "specs/feat-x/prd.md",
    specPath: "specs/feat-x/spec.md",
    outPath: receiptOut,
    openFindingIds: [],
    overwriteUncommitted: true,
  }, { env: { CLAUDECODE: "1" }, now: () => new Date("2026-12-06T12:04:00.000Z"), commonDirFn: () => commonDir });
  assert.equal(committedOverwrite.ok, false);
  assert.equal(committedOverwrite.code, "DRC-OUT-EXISTS");

  // Modified vs HEAD in working tree is uncommitted -> --overwrite-uncommitted succeeds
  writeFileSync(join(repo, receiptOut), "{\"modified\":true}\n");
  const modifiedOverwrite = createReceiptFromDisk({
    repo,
    featureId: "feat-x",
    reportPath: reportOut,
    prdPath: "specs/feat-x/prd.md",
    specPath: "specs/feat-x/spec.md",
    outPath: receiptOut,
    openFindingIds: [],
    overwriteUncommitted: true,
  }, { env: { CLAUDECODE: "1" }, now: () => new Date("2026-12-06T12:04:30.000Z"), commonDirFn: () => commonDir });
  assert.equal(modifiedOverwrite.ok, true, JSON.stringify(modifiedOverwrite));

  // Tampered report content is rejected (falls back to unobserved Claude review)
  const tamperedReport = "specs/feat-x/evidence/design-review-tampered.md";
  writeFileSync(join(repo, tamperedReport), exportedText.replace("Verdict: READY", "Verdict: TAMPERED"));
  const tampered = createReceiptFromDisk({
    repo,
    featureId: "feat-x",
    reportPath: tamperedReport,
    prdPath: "specs/feat-x/prd.md",
    specPath: "specs/feat-x/spec.md",
    outPath: "specs/feat-x/evidence/design-review-tampered.receipt.json",
    openFindingIds: [],
  }, { env: { CLAUDECODE: "1" }, now: () => new Date("2026-12-06T12:05:00.000Z"), commonDirFn: () => commonDir });
  assert.equal(tampered.ok, true);
  assert.equal(tampered.reviewerObservation.assurance, "unobserved");
  assert.ok(typeof tampered.notice === "string" && tampered.notice.includes("PLAN-DESIGN-REVIEW-UNOBSERVED"));
  assert.equal(existsSync(join(repo, "specs/feat-x/evidence/design-review-tampered.receipt.json")), true);
  void main;
});

test("C80-W1-3 (1 & 2): guard admits --original-report scratch/... and --overwrite-uncommitted, and docs state repo-relative & export paths", async (t) => {
  const { realpathSync, symlinkSync, writeFileSync } = await import("node:fs");
  const { sanctionedDesignReviewReceiptArgs } = await import("./guard/command-catalogue-core.mjs");

  const root = realpathSync(mkdtempSync(join(tmpdir(), "c80-guard-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "specs/feat-x/evidence"), { recursive: true });
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "specs/feat-x/prd.md"), "# PRD\n");
  writeFileSync(join(root, "specs/feat-x/spec.md"), "# Spec\n");
  writeFileSync(join(root, "specs/feat-x/evidence/report.md"), "Verdict: READY\n");
  writeFileSync(join(root, "scratch/original-report.md"), "Verdict: READY\n");

  const baseArgs = [
    "create",
    "--repo", root,
    "--feature", "feat-x",
    "--report", "specs/feat-x/evidence/report.md",
    "--prd", "specs/feat-x/prd.md",
    "--spec", "specs/feat-x/spec.md",
    "--out", "specs/feat-x/evidence/receipt.json",
  ];
  assert.equal(sanctionedDesignReviewReceiptArgs([...baseArgs, "--original-report", "scratch/original-report.md"], root), true);
  assert.equal(sanctionedDesignReviewReceiptArgs([...baseArgs, "--overwrite-uncommitted"], root), true);
  assert.equal(sanctionedDesignReviewReceiptArgs([...baseArgs, "--original-report", "scratch/original-report.md", "--overwrite-uncommitted"], root), true);
  assert.equal(sanctionedDesignReviewReceiptArgs([...baseArgs, "--overwrite-uncommitted", "--overwrite-uncommitted"], root), false);
  assert.equal(sanctionedDesignReviewReceiptArgs([...baseArgs, "--original-report", "scratch/../specs/feat-x/spec.md"], root), false);

  try {
    symlinkSync(join(root, "specs/feat-x/spec.md"), join(root, "scratch/link-orig.md"));
    assert.equal(sanctionedDesignReviewReceiptArgs([...baseArgs, "--original-report", "scratch/link-orig.md"], root), false);
  } catch { /* symlink unsupported on platform */ }

  const reviewerDoc = readFileSync(new URL("../agents/readiness-reviewer.md", import.meta.url), "utf8");
  assert.match(reviewerDoc, /repo(?:sitory)?-relative/iu);
  assert.match(reviewerDoc, /never.*absolute host path/iu);
  const courseDoc = readFileSync(new URL("../skills/pipeline-start/references/design-course.md", import.meta.url), "utf8");
  assert.ok(courseDoc.includes("export-report --repo <root> --out specs/<feature>/evidence/design-review-report-<N>.md"));
});

test("C112 (CL111-1): recordDesignReviewObservation deduplicates foreground SubagentStop and PostToolUse by agentId or normalized text", (t) => {
  const common = mkdtempSync(join(tmpdir(), "c112-dro-dedup-"));
  t.after(() => rmSync(common, { recursive: true, force: true }));
  mkdirSync(join(common, "agent-pipeline"), { recursive: true });
  const nowMs = Date.parse("2026-12-15T10:00:00.000Z");
  const stopRes = recordDesignReviewObservation({
    commonDir: common, runner: "claude", nowMs,
    input: { hook_event_name: "SubagentStop", agent_type: "pipeline-core:readiness-reviewer", agent_id: "ag-42", last_assistant_message: "Verdict: READY\r\n" },
    readModelsFn: () => ({ ok: true, models: ["claude-sonnet-5-5"] }),
  });
  assert.equal(stopRes.status, "recorded");
  const postSameAgent = recordDesignReviewObservation({
    commonDir: common, runner: "claude", nowMs: nowMs + 50,
    input: { hook_event_name: "PostToolUse", tool_name: "Agent", tool_input: { subagent_type: "pipeline-core:readiness-reviewer" },
      tool_response: { status: "completed", agentId: "ag-42", resolvedModel: "claude-sonnet-5-5", modelsUsed: ["claude-sonnet-5-5"], content: [{ type: "text", text: "Verdict: READY\n\n" }] } },
  });
  assert.equal(postSameAgent.status, "already-recorded");
  assert.equal(postSameAgent.resultSha256, stopRes.resultSha256);
  const postSameText = recordDesignReviewObservation({
    commonDir: common, runner: "claude", nowMs: nowMs + 100,
    input: { hook_event_name: "PostToolUse", tool_name: "Agent", tool_input: { subagent_type: "pipeline-core:readiness-reviewer" },
      tool_response: { status: "completed", resolvedModel: "claude-sonnet-5-5", modelsUsed: ["claude-sonnet-5-5"], content: [{ type: "text", text: "  Verdict: READY  " }] } },
  });
  assert.equal(postSameText.status, "already-recorded");
  assert.equal(listUnreceiptedDesignReviewRounds({ commonDir: common, nowMs: nowMs + 1000 }).length, 1);
});
