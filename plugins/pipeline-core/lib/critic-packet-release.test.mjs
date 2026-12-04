// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { createHash } from "node:crypto";
import { test as nodeTest } from "node:test";
import { criticSplitDigest } from "./critic-split.mjs";
import { keptReturnsOfReleasedPackets, listReleasedPacketsForFeature, releaseCriticPacket } from "./critic-packet-release.mjs";

const completionCaseIds = Object.freeze(["CPR001", "CPR002", "CPR003", "CPR004", "CPR005"]);
const completionCases = [];
function test(name, run) { completionCases.push({ id: completionCaseIds[completionCases.length], name, run }); }

const ID = "a".repeat(32);
function fixture(phase = "claimed") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "critic-release-")));
  mkdirSync(join(root, ID));
  writeFileSync(join(root, ID, "packet.json"), "{}");
  writeFileSync(join(root, ID, "state.json"), JSON.stringify({ phase }));
  mkdirSync(join(root, "generic-batches", "b".repeat(32)), { recursive: true });
  writeFileSync(join(root, "generic-batches", "b".repeat(32), "full-admission.json"), JSON.stringify({ packetId: ID }));
  return root;
}

test("D60 (c) release of a claimed packet frees the reservation and writes one audit record", () => {
  const root = fixture();
  try {
    const out = releaseCriticPacket({ controlRoot: root, packetId: ID, reason: "failed earlier admit" });
    assert.equal(out.status, "released");
    assert.equal(out.phaseBefore, "claimed");
    assert.equal(existsSync(join(root, ID)), false);
    assert.equal(existsSync(join(root, "generic-batches", "b".repeat(32), "full-admission.json")), false);
    const lines = readFileSync(join(root, "released", "audit.jsonl"), "utf8").trim().split("\n");
    assert.equal(lines.length, 1);
    const record = JSON.parse(lines[0]);
    assert.equal(record.packetId, ID);
    assert.equal(record.phaseBefore, "claimed");
    assert.equal(record.reason, "failed earlier admit");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D60 (d) a second release is idempotent and writes no second record", () => {
  const root = fixture();
  try {
    releaseCriticPacket({ controlRoot: root, packetId: ID, reason: "failed earlier admit" });
    const again = releaseCriticPacket({ controlRoot: root, packetId: ID, reason: "failed earlier admit" });
    assert.equal(again.status, "already-released");
    assert.equal(readFileSync(join(root, "released", "audit.jsonl"), "utf8").trim().split("\n").length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D60 (e) a consumed packet is refused typed and stays in place", () => {
  const root = fixture("consumed");
  try {
    assert.throws(() => releaseCriticPacket({ controlRoot: root, packetId: ID, reason: "cleanup attempt" }), (e) => e.code === "CPR-PHASE");
    assert.equal(existsSync(join(root, ID)), true);
    assert.equal(existsSync(join(root, "released", "audit.jsonl")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D60 (f) a missing, empty or path-bearing reason is refused", () => {
  const root = fixture();
  try {
    for (const reason of [undefined, "", "  ", "see /home/user/x"]) {
      assert.throws(() => releaseCriticPacket({ controlRoot: root, packetId: ID, reason }), (e) => e.code === "CPR-REASON");
    }
    assert.equal(existsSync(join(root, ID)), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D60 (g) the audit record carries no absolute path", () => {
  const root = fixture();
  try {
    writeFileSync(join(root, ID, "packet.json"), JSON.stringify({ request: { specPath: "specs/feat-alpha/spec.md" }, candidate: { base: "1".repeat(40), commit: "2".repeat(40) } }));
    releaseCriticPacket({ controlRoot: root, packetId: ID, reason: "failed earlier admit" });
    const text = readFileSync(join(root, "released", "audit.jsonl"), "utf8");
    assert.equal(text.includes(root), false);
    assert.doesNotMatch(text, /["':]\/[a-z]|[A-Za-z]:\\/u);
    const listed = listReleasedPacketsForFeature({ controlRoot: root, featureId: "feat-alpha" });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].packetId, ID);
    assert.equal(listed[0].reason, "failed earlier admit");
    assert.deepEqual(listReleasedPacketsForFeature({ controlRoot: root, featureId: "other-feature" }), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C66 CD1 (2, AC-175 existing accepted criterion): releasing a packet that holds usable Source returns keeps them as lineage. These cases use the plain runner on purpose: the case-id list of
// the registered cases above is pinned by the harness configuration.
const SPEC = "specs/feat-alpha/spec.md";
const cd1Entry = (id) => ({ id, moduleId: null, paths: [`src/${id}.mjs`], scopeMarker: `scope:${id}`, reviewerInput: {}, batchScopeLine: `Batch scope: ${id}` });
const cd1Verdict = (id, over = {}) => ({ findings: [], deliberately_not_flagged: ["checked"], trajectory_verdict: "consistent", trajectory_evidence: `scope:${id} checked`, briefing_violations: [], pass: true, ...over });
function cd1SplitPacket(returns) {
  const root = fixture();
  const split = { schema: "pipeline.critic-review-split.v1", base: "1".repeat(40), candidate: "2".repeat(40), maxChangedFiles: 18, changedFileCount: 2, plan: { status: "none", path: null }, entries: [cd1Entry("a"), cd1Entry("b")] };
  writeFileSync(join(root, ID, "packet.json"), JSON.stringify({ request: { specPath: SPEC }, candidate: { base: "1".repeat(40), commit: "2".repeat(40) } }));
  // The stores the library reads are private files (mode 0600), as the packet writers create them.
  writeFileSync(join(root, ID, "split.json"), JSON.stringify(split), { mode: 0o600 });
  writeFileSync(join(root, ID, "session-admission.json"), JSON.stringify({ splitSha256: criticSplitDigest(split) }));
  returns.forEach(({ entryId, verdict }, index) => {
    const verdictSha256 = createHash("sha256").update(JSON.stringify(verdict)).digest("hex");
    writeFileSync(join(root, ID, `source-return-${String(index).repeat(64)}.json`), JSON.stringify({ entryId, verdict, verdictSha256, splitSha256: criticSplitDigest(split), issuedAtMs: 1000 + index }), { mode: 0o600 });
  });
  return root;
}

nodeTest("C66 CD1 (2) the release of a split packet records every usable child return in its audit record; an unusable return and a packet without returns record none", () => {
  const major = { gap: "g", risk: "r", severity: "major", evidence: "src/a.mjs:1", spec_ref: "AC-1" };
  const root = cd1SplitPacket([{ entryId: "a", verdict: cd1Verdict("a", { pass: false, findings: [major] }) }, { entryId: "b", verdict: cd1Verdict("b", { findings: [major] }) }]);
  try {
    const out = releaseCriticPacket({ controlRoot: root, packetId: ID, reason: "round lost" });
    assert.equal(out.status, "released");
    assert.equal(out.keptReturns, 1, "entry b says pass true against its own major finding: unusable, not kept");
    const record = JSON.parse(readFileSync(join(root, "released", "audit.jsonl"), "utf8").trim());
    assert.deepEqual(record.keptReturns.map(({ entryId, pass, findingCount, severities }) => ({ entryId, pass, findingCount, severities })), [{ entryId: "a", pass: false, findingCount: 1, severities: ["major"] }]);
    assert.match(record.keptReturns[0].verdictSha256, /^[a-f0-9]{64}$/u);
    assert.doesNotMatch(JSON.stringify(record), /["':]\/[a-z]|[A-Za-z]:\\/u);
    assert.deepEqual(keptReturnsOfReleasedPackets({ controlRoot: root, specPath: SPEC }).map((kept) => kept.packetId), [ID]);
    assert.deepEqual(keptReturnsOfReleasedPackets({ controlRoot: root, specPath: "specs/other/spec.md" }), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
  const bare = fixture();
  try {
    const out = releaseCriticPacket({ controlRoot: bare, packetId: ID, reason: "failed earlier admit" });
    assert.equal(Object.hasOwn(out, "keptReturns"), false, "the result shape of a packet without returns is unchanged");
    assert.equal(Object.hasOwn(JSON.parse(readFileSync(join(bare, "released", "audit.jsonl"), "utf8").trim()), "keptReturns"), false);
    assert.deepEqual(keptReturnsOfReleasedPackets({ controlRoot: bare, specPath: SPEC }), []);
  } finally { rmSync(bare, { recursive: true, force: true }); }
  // C75 P R-1 (PO tile: attempt 2 replaces attempt 1): a declared retry of entry a replaces its first attempt in the kept index, as in the merge; without the declaration both stay (the shopping ban).
  const retried = cd1SplitPacket([{ entryId: "a", verdict: cd1Verdict("a") }, { entryId: "b", verdict: cd1Verdict("b") }, { entryId: "a", verdict: cd1Verdict("a", { trajectory_evidence: "scope:a attempt:2 checked again" }) }]);
  try {
    const out = releaseCriticPacket({ controlRoot: retried, packetId: ID, reason: "round lost" });
    assert.equal(out.keptReturns, 2, "the declared attempt 2 of entry a replaces attempt 1: one return per entry");
    const record = JSON.parse(readFileSync(join(retried, "released", "audit.jsonl"), "utf8").trim());
    assert.deepEqual(record.keptReturns.map(({ entryId }) => entryId).sort(), ["a", "b"]);
  } finally { rmSync(retried, { recursive: true, force: true }); }
  const twice = cd1SplitPacket([{ entryId: "a", verdict: cd1Verdict("a") }, { entryId: "a", verdict: cd1Verdict("a", { trajectory_evidence: "scope:a checked again" }) }]);
  try {
    assert.equal(releaseCriticPacket({ controlRoot: twice, packetId: ID, reason: "round lost" }).keptReturns, 2, "no declaration: both stay");
  } finally { rmSync(twice, { recursive: true, force: true }); }
});

registerTestCaseCompletion({ cases: completionCases, fd: 3, maxBytes: 8192 });
