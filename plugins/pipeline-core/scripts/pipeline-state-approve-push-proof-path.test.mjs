// SPDX-License-Identifier: SUL-1.0
// C73 G10a (C66 rest; AC-264 is the closest accepted criterion, PRD and Spec unchanged). `approve-push` compares the three proof flags with the printed scratch-mirror paths by meaning (C72 W4-E3, W6-FL: separators,
// drive-letter case; a spelling-only difference is named and never admitted). What was left: a flag set that mixes the mirror with another path fell through to the external route and was refused with the
// false cause `inside-repository` ("never a copy kept in the project"), although the real cause is that ONE flag does not name the printed mirror path. The refusal now names which flag and which path was expected.
// Nothing is admitted that was refused before: the answer only changes the cause of a refusal. The cause carries flag NAMES only, never the path the caller typed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const c344 = await import("./pipeline-state-c34-4.mjs");
const c3411 = await import("./pipeline-state-c34-11.mjs");
const { criticalScratchArtifactPaths } = await import("./po-human-approval.mjs");

const MIRROR = Object.freeze({
  request: "C:\\Users\\tester\\repo\\private\\mirror\\push-request.json",
  authority: "C:\\Users\\tester\\repo\\private\\mirror\\push-authority.json",
  proof: "C:\\Users\\tester\\repo\\private\\mirror\\push-proof.json",
});
const OTHER = "C:\\Users\\tester\\keys\\elsewhere.json";
const flags = (over = {}) => ({ "proof-request": MIRROR.request, "proof-authority": MIRROR.authority, proof: MIRROR.proof, ...over });

test("C73 G10a: the mismatch refusal names every flag that is off the printed mirror path, in flag order, and nothing else", () => {
  assert.equal(typeof c344.mirrorMismatchRefusal, "function");
  const one = c344.mirrorMismatchRefusal(flags({ proof: OTHER }), MIRROR, "win32");
  assert.deepEqual(one, { ok: false, code: "CRITICAL-PROOF-EXTERNAL-PATH", cause: "mirror-mismatch:proof" });
  const two = c344.mirrorMismatchRefusal(flags({ "proof-authority": OTHER, proof: "scratch/proof.json" }), MIRROR, "win32");
  assert.equal(two?.cause, "mirror-mismatch:proof-authority,proof");
  assert.equal(JSON.stringify(two).includes("elsewhere"), false, "the path the caller typed is never echoed into the cause");
  assert.equal(c344.mirrorMismatchRefusal(flags({ "proof-request": undefined }), MIRROR, "win32")?.cause, "mirror-mismatch:proof-request", "a missing flag of a mirror set is a flag that is off the mirror");
  assert.equal(c344.mirrorMismatchRefusal(flags({ "proof-authority": MIRROR.request }), MIRROR, "win32")?.cause, "mirror-mismatch:proof-authority", "a flag carrying another mirror file is off its own mirror path");
});

test("C73 G10a: the same meaning is not a mismatch, and a set that never touched the mirror keeps the external route", () => {
  const slashes = (value) => value.replaceAll("\\", "/");
  assert.equal(c344.mirrorMismatchRefusal(flags(), MIRROR, "win32"), null, "the exact set");
  assert.equal(c344.mirrorMismatchRefusal({ "proof-request": slashes(MIRROR.request), "proof-authority": MIRROR.authority.replace(/^C:/u, "c:"), proof: MIRROR.proof }, MIRROR, "win32"), null, "other spellings of the same meaning match");
  const external = { "proof-request": "C:\\keys\\r.json", "proof-authority": "C:\\keys\\trust-policy.json", proof: "C:\\keys\\p.json" };
  assert.equal(c344.mirrorMismatchRefusal(external, MIRROR, "win32"), null, "three external paths: the external route judges them as before");
  assert.equal(c344.mirrorMismatchRefusal({}, MIRROR, "win32"), null, "no flag at all");
});

test("C73 G10a: the spelling-only answer still wins over the mismatch answer, and a mismatch is still a refusal (never an admission)", () => {
  const upperFolder = (value) => value.replace("\\private\\", "\\PRIVATE\\");
  const spelled = flags({ proof: upperFolder(MIRROR.proof) });
  assert.equal(c344.mirrorSpellingOnlyRefusal(spelled, MIRROR, "win32")?.cause, "spelling-only");
  assert.equal(c344.proofFlagsMatchMirror(flags({ proof: OTHER }), MIRROR, "win32"), false);
  assert.equal(c344.mirrorMismatchRefusal(flags({ proof: OTHER }), MIRROR, "win32").ok, false);
});

test("C73 G10a: the refusal text names the flag and the expected path of a mixed set, and keeps the true cause of every other refusal", () => {
  const hint = c3411.criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", MIRROR, "mirror-mismatch:proof-authority,proof");
  assert.match(hint, /Cause: mirror-mismatch\./u);
  assert.ok(hint.includes(`--proof-authority is not ${MIRROR.authority}`), hint);
  assert.ok(hint.includes(`--proof is not ${MIRROR.proof}`), hint);
  assert.equal(hint.includes(`--proof-request is not`), false, "a flag that matched is not blamed");
  assert.doesNotMatch(hint, /inside-repository|never a copy kept in the project/u, "the false cause is gone");
  assert.match(hint, /one set, never mixed/u, "the base text stays");
  assert.match(c3411.criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", MIRROR, "inside-repository"), /Cause: inside-repository\./u, "the true cause keeps its text");
  const open = c3411.criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", null, "mirror-mismatch:proof");
  assert.doesNotMatch(open, /Cause: mirror-mismatch/u, "without a mirror there is nothing to name; the refusal degrades to the plain text");
  assert.equal(c3411.criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", MIRROR, "mirror-mismatch:proof; rm -rf").includes("rm -rf"), false, "an unknown flag token is never printed");
  assert.doesNotMatch(c3411.criticalProofRefusalHint("CRITICAL-ACTION-PROOF-EXPIRED", "", MIRROR, "mirror-mismatch:proof"), /Cause: mirror-mismatch/u, "only the external-path refusal carries a cause");
});

test("C73 G10a: through the real mirror route a mixed set is refused with the mismatch cause, three external paths are left to the external route, and the exact set is still taken", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "proof-path-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = spawnSync("git", ["init", "--initial-branch=main", dir], { encoding: "utf8", shell: false });
  assert.equal(git.status, 0, git.stderr);
  assert.equal(typeof c344.localMirrorScratchArtifacts, "function");
  const mirror = criticalScratchArtifactPaths(dir, join(dir, ".git"), "push");
  const exact = { "proof-request": mirror.request, "proof-authority": mirror.authority, proof: mirror.proof };
  const mixed = c344.localMirrorScratchArtifacts(dir, { ...exact, proof: join(tmpdir(), "elsewhere-proof.json") }, "push");
  assert.deepEqual(mixed, { ok: false, code: "CRITICAL-PROOF-EXTERNAL-PATH", cause: "mirror-mismatch:proof" });
  assert.equal(c344.localMirrorScratchArtifacts(dir, { "proof-request": join(tmpdir(), "a.json"), "proof-authority": join(tmpdir(), "b.json"), proof: join(tmpdir(), "c.json") }, "push"), null, "an all-external set is not this route's business");
  const taken = c344.localMirrorScratchArtifacts(dir, exact, "push");
  assert.notEqual(taken, null, "the exact mirror set takes the mirror route (here it stops at the missing key anchor, after the path check)");
  assert.equal(taken.cause, undefined);
});
