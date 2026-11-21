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
import { test } from "node:test";

import { CRITIC_SPLIT_SCHEMA } from "../lib/critic-split.mjs";
import { settleSplitReturns } from "../lib/critic-source-return.mjs";
import { runCriticSplitMergeCli } from "./critic-split-merge.mjs";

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
