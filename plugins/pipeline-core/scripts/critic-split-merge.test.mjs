// SPDX-License-Identifier: SUL-1.0
/**
 * C33-CRR1 (AC-108, po-topics T20 (1) / T23 (1) / T27 (1d)): the refusals of `critic-split-merge` for a child without a valid verdict name the sanctioned repair route of the budget
 * guard (the grant command line with the repair reason and the fixed extra, then the generated text sent with SendMessage), and a corrected final message of the same child replaces the
 * earlier return for the merge. The packet-route walks live in session-critic-finalizer.test.mjs; these cases need no repository.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

import { CRITIC_SPLIT_SCHEMA } from "../lib/critic-split.mjs";
import * as splitLib from "../lib/critic-split.mjs";
import { settleSplitReturns } from "../lib/critic-source-return.mjs";
import { runCriticSplitMergeCli } from "./critic-split-merge.mjs";
import * as mergeModule from "./critic-split-merge.mjs";
import { createHash } from "node:crypto";

const OID = "a".repeat(40);
const entry = (id) => ({ id, moduleId: id, paths: [`src/${id}/m.mjs`], scopeMarker: `scope:${id}`, reviewerInput: {}, batchScopeLine: `part ${id}` });
const SPLIT = { schema: CRITIC_SPLIT_SCHEMA, base: OID, candidate: OID, maxChangedFiles: 10, changedFileCount: 2, plan: { status: "none", path: null }, entries: [entry("api"), entry("core")] };

function withRoot(run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "csm-repair-")));
  try {
    mkdirSync(join(root, "scratch"));
    writeFileSync(join(root, "scratch", "split.json"), JSON.stringify(SPLIT));
    return run(root, (name, value) => { writeFileSync(join(root, "scratch", name), JSON.stringify(value)); return `scratch/${name}`; });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const refusal = (result) => { assert.equal(result.exitCode, 1, result.stdout); return JSON.parse(result.stderr); };

test("C33-CRR1 a missing child names the two repair commands in order and says when the repair does not apply", () => {
  withRoot((root, write) => {
    const child = write("api.json", { not: "a verdict" });
    const rejected = refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `api=${child}`]));
    assert.equal(rejected.code, "CSM-CHILD-MISSING");
    const message = rejected.message;
    const grant = message.indexOf(`dispatch-budget-grant.mjs" --agent-id <agent id of that Critic> --extra 3 --reason "CSM-CHILD-MISSING" --root "${root.replace(/\\/gu, "/")}"`);
    const send = message.indexOf("send the generated text printed by the grant result with SendMessage");
    assert.ok(grant > 0, message);
    assert.ok(send > grant, "the grant command comes first, then the SendMessage step");
    assert.match(message, /no final message at all[\s\S]*fresh Critic/u, "an aborted Critic gets no repair");
    assert.match(message, /once per Critic/u);
    assert.doesNotMatch(message, /Send that Critic this reason|corrected final message|approve-critic-acknowledgement/u, "the hand-fed route claims nothing about the acknowledgement");
  });
});

test("C33-CRR1 an invalid or self-contradicting child names the repair route with its own code; other refusals are untouched", () => {
  withRoot((root, write) => {
    const bad = write("bad.json", { not: "a verdict" });
    const invalid = refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `api=${bad}`, "--child", `core=${bad}`]));
    assert.equal(invalid.code, "CSM-CHILD-INVALID");
    assert.match(invalid.message, /repair: /u, "the library repair stays");
    assert.ok(invalid.message.includes('--extra 3 --reason "CSM-CHILD-INVALID"'), invalid.message);
    assert.ok(invalid.message.indexOf("dispatch-budget-grant.mjs") < invalid.message.indexOf("SendMessage"));
    const unknown = refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `ghost=${bad}`]));
    assert.equal(unknown.code, "CSM-CHILD-UNKNOWN");
    assert.doesNotMatch(unknown.message, /dispatch-budget-grant/u, "only the two repair codes carry the route");
  });
});

// PO 2026-11-20 (Glossover round 2): one child whose finding cites only paths of another entry made the merge fail, the round was released and never consumed, and the next round was full
// again. The out-of-scope refusal names the same generated repair route first, with its own code, and keeps the library repair (release and a new round) as the last resort.
test("C33-CRR1 an out-of-scope child names the repair route with its own code and keeps the release route as the last resort", () => {
  withRoot((root, write) => {
    const verdict = (entryId, findings) => ({ findings, deliberately_not_flagged: [`reviewed ${entryId}`], trajectory_verdict: "consistent", trajectory_evidence: `scope:${entryId} read the diff of ${entryId}`, briefing_violations: [], pass: findings.length === 0 });
    const finding = (evidence) => ({ gap: "a gap", risk: "a risk", severity: "major", evidence, spec_ref: "AC-1" });
    // The api child cites only a path of the core entry; the core child is clean.
    const result = refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `api=${write("api.json", verdict("api", [finding("src/core/m.mjs:1")]))}`, "--child", `core=${write("core.json", verdict("core", []))}`]));
    assert.equal(result.code, "CSM-CHILD-OUT-OF-SCOPE", JSON.stringify(result));
    assert.ok(result.message.includes('--extra 3 --reason "CSM-CHILD-OUT-OF-SCOPE"'), result.message);
    assert.ok(result.message.indexOf("dispatch-budget-grant.mjs") < result.message.indexOf("SendMessage"));
    assert.match(result.message, /CSM-CHILD-DUPLICATE/u, "the library repair (release and a new round) stays");
  });
});

// Constraint 6 of the design: the merge reads the CORRECTED final message as the child's Source return. A first return that failed the schema issues no record at all (the corrected
// return is then the only one); a child whose first return did issue a record and that returns again after a resume is settled to its LATER record (CGR-09); two different children stay duplicates.
test("C33-CRR1 a later return of the same recorded child replaces its earlier one for the merge; a different child does not", () => {
  const record = (entryId, childSha256, issuedAtMs, verdict) => ({ entryId, childSha256, issuedAtMs, verdict });
  const settled = settleSplitReturns([record("core", "c1", 10, "first"), record("api", "c2", 11, "api"), record("core", "c1", 20, "corrected")]);
  assert.deepEqual(settled.map((item) => `${item.entryId}:${item.verdict}`).sort(), ["api:api", "core:corrected"]);
  const two = settleSplitReturns([record("core", "c1", 10, "first"), record("core", "c3", 20, "other child")]);
  assert.equal(two.length, 2, "two different children for one entry are still refused later as duplicates");
  assert.equal(settleSplitReturns([record("core", null, 10, "first"), record("core", null, 20, "again")]).length, 2, "an unrecorded child identity is never a resumption");
});

// C33-T29 (AC-108, po-topics T29): a split round whose merge failed keeps its good records; a fresh Critic of a DIFFERENT child identity replaces an UNUSABLE return of the same entry (closed,
// machine-checked definition), and never a usable one (the shopping ban). Written before the change; `splitLib` is a namespace import so a missing export is a per-case failure.
const t29Verdict = (entryId, overrides = {}) => ({ findings: [], deliberately_not_flagged: [`reviewed ${entryId}`], trajectory_verdict: "consistent", trajectory_evidence: `scope:${entryId} read the diff of ${entryId}`, briefing_violations: [], pass: true, ...overrides });
const t29Finding = (evidence) => ({ gap: "a gap", risk: "a risk", severity: "major", evidence, spec_ref: "AC-1" });
const t29Usable = (entryId, tag = "x") => t29Verdict(entryId, { deliberately_not_flagged: [`usable ${tag}`] });
const t29OutOfScope = (entryId, tag = "x") => t29Verdict(entryId, { pass: false, deliberately_not_flagged: [`unusable ${tag}`], findings: [t29Finding(entryId === "api" ? "src/core/m.mjs:1" : "src/api/m.mjs:1")] });
const t29Record = (entryId, childSha256, issuedAtMs, verdict) => ({ entryId, childSha256, issuedAtMs, verdict });
const t29Settle = (records) => settleSplitReturns(records, SPLIT);

test("C33-T29 the closed definition of an unusable child return: schema failure, pass-versus-findings contradiction, out-of-scope finding; nothing else", () => {
  assert.equal(typeof splitLib.splitChildUnusable, "function", "the shared pure function exists");
  const unusable = (entryId, verdict) => splitLib.splitChildUnusable(SPLIT, entryId, verdict);
  assert.equal(unusable("api", { not: "a verdict" }), "CSM-CHILD-INVALID");
  assert.equal(unusable("api", t29Verdict("api", { findings: [t29Finding("src/api/m.mjs:1")] })), "CSM-CHILD-INVALID", "pass true against its own major finding");
  assert.equal(unusable("api", t29OutOfScope("api")), "CSM-CHILD-OUT-OF-SCOPE");
  assert.equal(unusable("api", t29Usable("api")), null);
  assert.equal(unusable("api", t29Verdict("api", { pass: false, findings: [t29Finding("src/api/m.mjs:1 and src/core/m.mjs:2")] })), null, "a finding that also cites an own path is in scope");
  assert.equal(unusable("api", t29Verdict("core")), null, "a wrong scope marker keeps its own refusal; it is not part of the closed definition");
  assert.equal(unusable("ghost", t29Usable("api")), null, "an entry the split does not have is never defined unusable");
});

test("C33-T29 an unusable first return plus a later return of a different child settles to the later one; the unusable one is not kept", () => {
  const settled = t29Settle([t29Record("api", "c1", 10, t29OutOfScope("api")), t29Record("core", "c9", 11, t29Usable("core")), t29Record("api", "c2", 20, t29Usable("api"))]);
  assert.deepEqual(settled.map((item) => `${item.entryId}:${item.childSha256}`).sort(), ["api:c2", "core:c9"]);
  const merged = splitLib.mergeSplitVerdicts(SPLIT, settled.map((item) => ({ entryId: item.entryId, verdict: item.verdict })));
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.equal(JSON.stringify(merged.verdict).includes("unusable"), false, "the unusable return is never copied into the merged verdict");
});

test("C33-T29 the shopping ban stays for every usable return", () => {
  const settle = (...records) => t29Settle(records).length;
  assert.equal(settle(t29Record("api", "c1", 10, t29Usable("api")), t29Record("api", "c2", 20, t29Usable("api", "better"))), 2, "usable then usable: both stay, so the merge refuses a duplicate");
  assert.equal(settle(t29Record("api", "c1", 10, t29Usable("api")), t29Record("api", "c2", 20, t29OutOfScope("api"))), 2, "usable then unusable: both stay");
  assert.equal(settle(t29Record("api", "c1", 10, t29OutOfScope("api")), t29Record("api", "c2", 20, t29Usable("api")), t29Record("api", "c3", 30, t29Usable("api", "again"))), 3, "a usable return in the middle: the later one is a second child");
  assert.equal(settle(t29Record("api", null, 10, t29OutOfScope("api")), t29Record("api", null, 20, t29Usable("api"))), 2, "an unrecorded child identity is never replaced");
  assert.equal(settle(t29Record("api", "c1", 10, t29OutOfScope("api")), t29Record("api", "c2", 10, t29Usable("api"))), 2, "equal timestamps stay duplicates");
  assert.equal(settle(t29Record("api", "c1", 10, t29OutOfScope("api")), t29Record("api", "c2", 20, t29OutOfScope("api", "b")), t29Record("api", "c2", 30, t29Usable("api"))), 3, "the replacing child must be new: a return of an earlier child identity is not a fresh Critic");
  assert.equal(settleSplitReturns([t29Record("api", "c1", 10, t29OutOfScope("api")), t29Record("api", "c2", 20, t29Usable("api"))]).length, 2, "without the split nothing is replaced (callers that pass none keep the old behaviour)");
  const refused = splitLib.mergeSplitVerdicts(SPLIT, [{ entryId: "api", verdict: t29Usable("api") }, { entryId: "api", verdict: t29Usable("api") }]);
  assert.equal(refused.code, "CSM-CHILD-DUPLICATE");
});

test("C33-T29 two unusable returns plus a later usable one settle to the usable one; a later unusable one replaces nothing and the entry stays unusable", () => {
  const two = t29Settle([t29Record("api", "c1", 10, t29OutOfScope("api", "a")), t29Record("api", "c2", 20, t29OutOfScope("api", "b")), t29Record("api", "c3", 30, t29Usable("api"))]);
  assert.deepEqual(two.map((item) => item.childSha256), ["c3"]);
  // The headline case: the same child returned unusable twice (its repair resume did not help), then a fresh child returned a usable verdict.
  const repaired = t29Settle([t29Record("api", "c1", 10, t29OutOfScope("api", "a")), t29Record("api", "c1", 15, t29OutOfScope("api", "b")), t29Record("api", "c2", 30, t29Usable("api"))]);
  assert.deepEqual(repaired.map((item) => item.childSha256), ["c2"]);
  const twice = t29Settle([t29Record("api", "c1", 10, t29OutOfScope("api", "a")), t29Record("api", "c2", 20, t29OutOfScope("api", "b")), t29Record("api", "c2", 30, t29OutOfScope("api", "c"))]);
  assert.deepEqual(twice.map((item) => item.childSha256), ["c1"], "a later unusable return, whatever child it came from, replaces nothing");
  const later = t29Settle([t29Record("api", "c1", 10, t29OutOfScope("api", "a")), t29Record("api", "c2", 20, t29OutOfScope("api", "b"))]);
  assert.deepEqual(later.map((item) => item.childSha256), ["c1"], "the earliest unusable return stays alone: the merge refuses it as unusable, not as a duplicate");
  const merged = splitLib.mergeSplitVerdicts(SPLIT, [...later.map((item) => ({ entryId: item.entryId, verdict: item.verdict })), { entryId: "core", verdict: t29Usable("core") }]);
  assert.equal(merged.code, "CSM-CHILD-OUT-OF-SCOPE");
});

test("C33-T29 the refusals of an unusable child name the fresh-Critic route for exactly that entry first and keep the release route as the last resort", () => {
  const scope = splitLib.mergeSplitVerdicts(SPLIT, [{ entryId: "api", verdict: t29OutOfScope("api") }, { entryId: "core", verdict: t29Usable("core") }]);
  assert.equal(scope.code, "CSM-CHILD-OUT-OF-SCOPE");
  const fresh = scope.message.indexOf("start a fresh Critic for exactly entry api with its unchanged briefing");
  assert.ok(fresh > 0, scope.message);
  assert.ok(scope.message.indexOf("release this packet") > fresh, "the release route comes last");
  assert.match(scope.message, /CSM-CHILD-DUPLICATE/u);
  const contradiction = splitLib.mergeSplitVerdicts(SPLIT, [{ entryId: "api", verdict: t29Verdict("api", { findings: [t29Finding("src/api/m.mjs:1")] }) }, { entryId: "core", verdict: t29Usable("core") }]);
  assert.equal(contradiction.code, "CSM-CHILD-INVALID");
  assert.ok(contradiction.message.indexOf("start a fresh Critic for exactly entry api with its unchanged briefing") > 0, contradiction.message);
  const dup = splitLib.mergeSplitVerdicts(SPLIT, [{ entryId: "api", verdict: t29Usable("api") }, { entryId: "api", verdict: t29Usable("api") }]);
  assert.match(dup.message, /release this packet/u, "a usable duplicate keeps the release route");
});

test("C33-T29 the merge script names the fresh-Critic route before the repair-resume route for an unusable child", () => {
  withRoot((root, write) => {
    const result = refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `api=${write("api.json", t29OutOfScope("api"))}`, "--child", `core=${write("core.json", t29Usable("core"))}`]));
    assert.equal(result.code, "CSM-CHILD-OUT-OF-SCOPE");
    const fresh = result.message.indexOf("start a fresh Critic for exactly entry api with its unchanged briefing");
    assert.ok(fresh > 0, result.message);
    assert.ok(result.message.indexOf("dispatch-budget-grant.mjs") > fresh, "the new route is named first");
  });
});

// C66 WP-7 (AC-175, S4 change A): an unusable child by a briefing violation is routed by its cause (repair the briefing, rerun exactly that entry in the same packet).
const WP7_VIOLATION = "the commit reference 0000000 given in the briefing does not resolve";
const WP7_RERUN = /run exactly entry api again in this same packet with the repaired generated briefing/u;
test("C66-WP7 a child that says pass true against its own briefing violation names the violation and the same-packet rerun of that entry, not the unchanged briefing", () => {
  const verdict = t29Verdict("api", { briefing_violations: [WP7_VIOLATION] });
  const result = splitLib.mergeSplitVerdicts(SPLIT, [{ entryId: "api", verdict }, { entryId: "core", verdict: t29Usable("core") }]);
  assert.equal(result.code, "CSM-CHILD-INVALID");
  assert.ok(result.message.includes(WP7_VIOLATION), "the child's own violation text is named");
  assert.match(result.message, /repair the briefing[\s\S]*run exactly entry api again in this same packet with the repaired generated briefing/u, result.message);
  assert.doesNotMatch(result.message, /unchanged briefing/u, "the unchanged-briefing route is not offered when the briefing is the defect");
  assert.equal(result.entryId, "api");
  assert.equal(splitLib.splitChildUnusable(SPLIT, "api", verdict), "CSM-CHILD-INVALID");
});

test("C66-WP7 the merge script keeps the cause route for a briefing violation and a missing child tells how to rerun one entry after a briefing repair", () => {
  withRoot((root, write) => {
    const violation = refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `api=${write("api.json", t29Verdict("api", { briefing_violations: [WP7_VIOLATION] }))}`, "--child", `core=${write("core.json", t29Usable("core"))}`]));
    assert.equal(violation.code, "CSM-CHILD-INVALID");
    assert.match(violation.message, WP7_RERUN);
    const missing = splitLib.mergeSplitVerdicts(SPLIT, [{ entryId: "core", verdict: t29Usable("core") }]);
    assert.equal(missing.code, "CSM-CHILD-MISSING");
    assert.match(missing.message, WP7_RERUN, "a missing entry can be rerun alone");
  });
});

test("C66-WP7 F8: an absolute path inside the repository is accepted for --split, --child and --out; one outside it is still refused", () => {
  withRoot((root, write) => {
    const core = write("core.json", t29Usable("core")), api = write("api.json", t29Usable("api"));
    const ok = runCriticSplitMergeCli(["--root", root, "--split", join(root, "scratch", "split.json"), "--child", `api=${join(root, api)}`, "--child", `core=${join(root, core)}`, "--out", join(root, "scratch", "merged.json")]);
    assert.equal(ok.exitCode, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).status, "merged");
    const outside = refusal(runCriticSplitMergeCli(["--root", root, "--split", join(tmpdir(), "elsewhere.json"), "--child", `api=${api}`]));
    assert.equal(outside.code, "CSM-USAGE");
    assert.match(outside.message, /inside the repository/u);
  });
});

// C66 TF1 (2) (AC-175, existing accepted criterion): --partial merges the usable children of a split round and lists every entry without a usable return; it is never a pass.
test("C66-TF1 --partial merges the usable children, lists the unreviewed entries with their paths and writes a verdict that is not a pass; without it the missing child still refuses", () => {
  withRoot((root, write) => {
    const core = write("core.json", t29Usable("core"));
    const plain = refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `core=${core}`]));
    assert.equal(plain.code, "CSM-CHILD-MISSING");
    assert.match(plain.message, /--partial/u, "the refusal names the partial merge as an alternative to a fresh Critic for the missing entry");
    const partial = runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `core=${core}`, "--partial", "--out", "scratch/merged.json"]);
    assert.equal(partial.exitCode, 0, partial.stderr);
    const out = JSON.parse(partial.stdout);
    assert.equal(out.status, "merged");
    assert.deepEqual(out.unreviewedEntries, [{ entryId: "api", paths: ["src/api/m.mjs"] }]);
    assert.equal(out.verdict.pass, false);
    assert.equal(out.verdictPath, "scratch/merged.json");
    // Nothing usable is not a partial round; --partial takes no value and is not repeated.
    assert.equal(refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--partial"])).code, "CSM-CHILD-MISSING");
    assert.equal(refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `core=${core}`, "--partial", "--partial"])).code, "CSM-USAGE");
    // Every usable return: the plain merge, no unreviewedEntries key, pass kept.
    const api = write("api.json", t29Usable("api"));
    const full = JSON.parse(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `api=${api}`, "--child", `core=${core}`, "--partial"]).stdout);
    assert.equal(Object.hasOwn(full, "unreviewedEntries"), false);
    assert.equal(full.verdict.pass, true);
  });
});

// C67 TF1C (AC-175, existing accepted criterion): the --partial route names the finalize input that finishes it.
test("C67-TF1C the refusal that offers --partial also says the finalize request then carries acceptPartial: true", () => {
  withRoot((root, write) => {
    const core = write("core.json", t29Usable("core"));
    const plain = refusal(runCriticSplitMergeCli(["--root", root, "--split", "scratch/split.json", "--child", `core=${core}`]));
    assert.equal(plain.code, "CSM-CHILD-MISSING");
    assert.match(plain.message, /--partial[^]*acceptPartial: true/u);
  });
});

test("C70-I the packet form refuses a packet without any return with the typed one-line result lib/critic-round.mjs collect passes on (code and message, exit 1, nothing on stdout)", () => {
  withRoot((root) => {
    assert.equal(spawnSync("git", ["-C", root, "init", "-q"]).status, 0);
    const result = runCriticSplitMergeCli(["--root", root, "--packet", "9".repeat(32)]);
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    const body = JSON.parse(result.stderr);
    assert.deepEqual([body.schema, body.status, body.code], ["pipeline.critic-split-merge-result.v1", "rejected", "CSM-PACKET-NO-RECORDS"]);
    assert.equal(typeof body.message, "string");
  });
});

// C73 S4b (4) (AC-264): a split round whose children are still running is pending, not missing. The packet holds the records of the children that returned; a child that returned without
// a record leaves a recorded problem, so the absence of both means its Critic has not returned yet.
const packetFixture = (root, { records, problem = false, returns = [], runner = null }) => {
  assert.equal(spawnSync("git", ["-C", root, "init", "-q"]).status, 0);
  const packetId = "7".repeat(32);
  const dir = join(root, ".git", "agent-pipeline", "critic-packets", packetId);
  mkdirSync(dir, { recursive: true });
  const own = { mode: 0o600 }; // the packet directory holds private files only
  writeFileSync(join(dir, "split.json"), JSON.stringify(SPLIT), own);
  if (runner !== null) writeFileSync(join(dir, "packet.json"), JSON.stringify({ route: { runner } }), own);
  for (const id of records) writeFileSync(join(dir, `source-return-${createHash("sha256").update(id).digest("hex")}.json`), JSON.stringify({ splitSha256: splitLib.criticSplitDigest(SPLIT), entryId: id, verdict: t29Usable(id) }), own);
  // C75-B R-1: several returns of one entry, as a runner that reports no child identity records them (no childSha256), ordered by issuedAtMs.
  returns.forEach(({ entryId, verdict, tag }, index) => writeFileSync(join(dir, `source-return-${createHash("sha256").update(`${entryId}-${tag}`).digest("hex")}.json`), JSON.stringify({ splitSha256: splitLib.criticSplitDigest(SPLIT), entryId, issuedAtMs: 1000 + index, verdict }), own));
  if (problem) writeFileSync(join(dir, "return-problem-unknown.json"), JSON.stringify({ reason: "its final message was empty", atMs: 1 }), own);
  return packetId;
};
test("C73-S4b (4) the packet merge answers pending for a child whose Critic has not returned, names the entries, and still rejects a child that returned without a record", () => {
  withRoot((root) => {
    const packetId = packetFixture(root, { records: ["core"] });
    const pending = runCriticSplitMergeCli(["--root", root, "--packet", packetId]);
    assert.equal(pending.exitCode, 3, pending.stderr);
    const body = JSON.parse(pending.stdout);
    assert.deepEqual([body.schema, body.status, body.code, body.pendingEntries], ["pipeline.critic-split-merge-result.v1", "pending", "CSM-CHILD-PENDING", ["api"]]);
    assert.match(body.message, /api/u);
    assert.match(body.message, /not returned/u);
    assert.equal(typeof splitLib.criticSplitDigest, "function");
    // the round command (close) reads a pending merge as one typed refusal it can print, never as an unreadable result
    assert.equal(typeof mergeModule.runCriticSplitMergeForRound, "function");
    const asRound = mergeModule.runCriticSplitMergeForRound(["--root", root, "--packet", packetId]);
    assert.equal(asRound.exitCode, 1);
    assert.deepEqual([JSON.parse(asRound.stderr).status, JSON.parse(asRound.stderr).code], ["rejected", "CSM-CHILD-PENDING"]);
  });
  withRoot((root) => {
    const packetId = packetFixture(root, { records: ["core"], problem: true });
    const rejected = runCriticSplitMergeCli(["--root", root, "--packet", packetId]);
    assert.equal(rejected.exitCode, 1);
    assert.equal(JSON.parse(rejected.stderr).code, "CSM-CHILD-MISSING", "a Critic that returned without a record is missing, not pending");
  });
});

// C75-B R-1 (greenfield 070_15, PO tile 2026-12-02; AC-264 is the closest accepted criterion): a retry of one shard declares `attempt: 2` (a counter) in its scope marker and REPLACES the earlier attempt of
// that entry in the merge; the replaced attempt is named as superseded; an undeclared or equal attempt stays a duplicate, so the shopping ban is not lifted by this route.
const r1Retry = (entryId, attempt, overrides = {}) => t29Verdict(entryId, { trajectory_evidence: `scope:${entryId} attempt:${attempt} read the diff of ${entryId}`, ...overrides });
test("C75-B R-1 a declared later attempt replaces the earlier attempt of its entry; the replaced one is named superseded; undeclared or equal attempts stay duplicates", () => {
  assert.equal(typeof splitLib.declaredAttempt, "function", "the shared pure counter reader exists");
  assert.equal(splitLib.declaredAttempt(r1Retry("api", 2)), 2);
  assert.equal(splitLib.declaredAttempt(t29Usable("api")), 1, "no declaration is attempt 1");
  const first = { entryId: "api", verdict: t29Usable("api", "first") }, retry = { entryId: "api", verdict: r1Retry("api", 2, { deliberately_not_flagged: ["usable second"] }) }, core = { entryId: "core", verdict: t29Usable("core") };
  const merged = splitLib.mergeSplitVerdicts(SPLIT, [first, retry, core]);
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.deepEqual(merged.superseded, [{ entryId: "api", attempt: 1, replacedByAttempt: 2 }]);
  assert.ok(merged.verdict.deliberately_not_flagged.includes("usable second") && !merged.verdict.deliberately_not_flagged.includes("usable first"), "only the later attempt is merged");
  assert.match(merged.verdict.trajectory_evidence, /superseded attempts: entry api \(the declared attempt 2 replaces its earlier attempt/u, "the merge names the replacement in the evidence");
  assert.equal(splitLib.criticSplitDigest(splitLib.mergeSplitVerdicts(SPLIT, [retry, core]).verdict), splitLib.criticSplitDigest(merged.verdict), "the finalizer's derivation from the surviving return alone gives the same verdict");
  assert.equal(splitLib.mergeSplitVerdicts(SPLIT, [retry, first, core]).ok, true, "the order of the returns does not matter, the declared counter does");
  // the shopping ban stays: no declaration, an equal counter, or a counter that is not higher
  assert.equal(splitLib.mergeSplitVerdicts(SPLIT, [first, { entryId: "api", verdict: t29Usable("api", "second") }, core]).code, "CSM-CHILD-DUPLICATE");
  assert.equal(splitLib.mergeSplitVerdicts(SPLIT, [{ entryId: "api", verdict: r1Retry("api", 2) }, retry, core]).code, "CSM-CHILD-DUPLICATE", "two attempt 2 returns are duplicates");
  // a declared later attempt that is itself unusable is refused as unusable and names the next attempt
  const bad = splitLib.mergeSplitVerdicts(SPLIT, [first, { entryId: "api", verdict: r1Retry("api", 2, { pass: false, findings: [t29Finding("src/core/m.mjs:1")] }) }, core]);
  assert.equal(bad.code, "CSM-CHILD-OUT-OF-SCOPE");
  assert.match(bad.message, /scope:api attempt:3/u, "the next retry declares the next counter");
  const dup = splitLib.mergeSplitVerdicts(SPLIT, [first, { entryId: "api", verdict: t29Usable("api", "second") }, core]);
  assert.match(dup.message, /scope:api attempt:2/u, "the duplicate refusal names the declared retry");
  assert.match(scopeRoute(), /scope:api attempt:2/u);
});
const scopeRoute = () => splitLib.mergeSplitVerdicts(SPLIT, [{ entryId: "api", verdict: t29OutOfScope("api") }, { entryId: "core", verdict: t29Usable("core") }]).message;

test("C75-B R-1 the packet merge takes a declared retry of a runner without child identity: attempt 2 replaces attempt 1, stdout names it, a plain second return is still a duplicate", () => {
  withRoot((root) => {
    const packetId = packetFixture(root, { records: ["core"], returns: [{ entryId: "api", verdict: t29OutOfScope("api"), tag: "a" }, { entryId: "api", verdict: r1Retry("api", 2), tag: "b" }] });
    const result = runCriticSplitMergeCli(["--root", root, "--packet", packetId]);
    assert.equal(result.exitCode, 0, result.stderr);
    const body = JSON.parse(result.stdout);
    assert.deepEqual(body.supersededAttempts, [{ entryId: "api", attempt: 1, replacedByAttempt: 2 }]);
    assert.match(body.verdict.trajectory_evidence, /superseded attempts: entry api/u);
  });
  withRoot((root) => {
    const packetId = packetFixture(root, { records: ["core"], returns: [{ entryId: "api", verdict: t29Usable("api", "a"), tag: "a" }, { entryId: "api", verdict: t29Usable("api", "b"), tag: "b" }] });
    assert.equal(JSON.parse(runCriticSplitMergeCli(["--root", root, "--packet", packetId]).stderr).code, "CSM-CHILD-DUPLICATE");
  });
});

// C75-B R-1 (links 1-2 of the cascade): the repair of an unusable child names the route of the runner the packet was admitted on (packet.json route.runner), not both.
test("C75-B R-1 the packet merge names only the repair route of the packet's own runner; an unreadable runner keeps both routes", () => {
  const unusable = (runner) => withRoot((root) => {
    const packetId = packetFixture(root, { records: ["core"], returns: [{ entryId: "api", verdict: t29OutOfScope("api"), tag: "a" }], runner });
    const body = JSON.parse(runCriticSplitMergeCli(["--root", root, "--packet", packetId]).stderr);
    assert.equal(body.code, "CSM-CHILD-OUT-OF-SCOPE", JSON.stringify(body));
    return body.message;
  });
  for (const runner of ["antigravity", "codex"]) {
    const message = unusable(runner);
    assert.match(message, /start a fresh Critic for exactly entry api/u, runner);
    assert.doesNotMatch(message, /dispatch-budget-grant|SendMessage/u, `${runner} has no per-agent counter, so no grant and no resume`);
  }
  assert.match(unusable("claude"), /dispatch-budget-grant[\s\S]*SendMessage[\s\S]*fresh Critic/u, "Claude keeps the one-resume repair, then the fresh Critic");
  assert.match(unusable(null), /On Codex and Antigravity/u, "no readable runner: both routes, as before");
});
