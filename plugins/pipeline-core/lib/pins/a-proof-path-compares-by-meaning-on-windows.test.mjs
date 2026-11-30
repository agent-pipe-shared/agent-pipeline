// SPDX-License-Identifier: SUL-1.0
/**
 * Pin for pipeline.a-proof-path-compares-by-meaning-on-windows (C72 W4-E3, intake row C66; criterion AC-264 is the closest accepted one).
 * `approve-push` read the three proof flags against the expected scratch-mirror paths by raw string equality. On Windows the printed paths use
 * backslashes, so the same three paths spelled with forward slashes (or another drive-letter case) did not match, fell through to the external route
 * and were refused CRITICAL-PROOF-EXTERNAL-PATH with the false cause `inside-repository`. They are now compared by meaning: separators and the drive-letter
 * case are normalized, then the path is resolved.
 * Black box over the two exported helpers of scripts/pipeline-state-c34-4.mjs with the platform injected, so the Windows answer is provable from a POSIX
 * host; names are neutral (C:\Users\tester\...).
 *
 * What it pins: spelling variants of the expected path are the same path on win32; a different path, a relative path and a non-string never are; on POSIX a
 * backslash stays an ordinary character; the three flags are one set (one differing flag keeps the whole set off the mirror route).
 * What it does not pin: the native Windows realpath step of the external route (not run on Windows from this host).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import * as c344 from "../../scripts/pipeline-state-c34-4.mjs";

const MIRROR = Object.freeze({
  request: "C:\\Users\\tester\\repo\\private\\mirror\\push-request.json",
  authority: "C:\\Users\\tester\\repo\\private\\mirror\\push-authority.json",
  proof: "C:\\Users\\tester\\repo\\private\\mirror\\push-proof.json",
});
const flagsOf = (spell) => ({ "proof-request": spell(MIRROR.request), "proof-authority": spell(MIRROR.authority), proof: spell(MIRROR.proof) });
const slashes = (value) => value.replaceAll("\\", "/");
const lowerDrive = (value) => value.replace(/^C:/u, "c:");

test("the comparison helpers exist", () => {
  assert.equal(typeof c344.proofPathSameMeaning, "function");
  assert.equal(typeof c344.proofFlagsMatchMirror, "function");
});

test("win32: forward slashes, a lower-case drive letter and redundant segments are the same path", () => {
  const same = (spelling) => c344.proofPathSameMeaning(spelling, MIRROR.request, "win32");
  assert.equal(same(MIRROR.request), true);
  assert.equal(same(slashes(MIRROR.request)), true);
  assert.equal(same(lowerDrive(MIRROR.request)), true);
  assert.equal(same(lowerDrive(slashes(MIRROR.request))), true);
  assert.equal(same("C:\\Users\\tester\\repo\\private\\mirror\\..\\mirror\\push-request.json"), true);
  assert.equal(same("C:/Users/tester/repo/private//mirror/./push-request.json"), true);
});

test("win32: a different path, another drive, a relative path and a non-string are never the same path", () => {
  const same = (spelling) => c344.proofPathSameMeaning(spelling, MIRROR.request, "win32");
  assert.equal(same(MIRROR.authority), false);
  assert.equal(same("D:\\Users\\tester\\repo\\private\\mirror\\push-request.json"), false);
  assert.equal(same("C:\\Users\\tester\\repo\\scratch\\push-request.json"), false);
  assert.equal(same("C:\\Users\\tester\\repo\\private\\mirror\\..\\push-request.json"), false);
  assert.equal(same("private\\mirror\\push-request.json"), false);
  assert.equal(same("push-request.json"), false);
  assert.equal(same(undefined), false);
  assert.equal(same(null), false);
  assert.equal(same(42), false);
  assert.equal(c344.proofPathSameMeaning(MIRROR.request, undefined, "win32"), false);
});

test("posix: a backslash is an ordinary character and only real equality counts", () => {
  assert.equal(c344.proofPathSameMeaning("/repo/private/mirror/a.json", "/repo/private/mirror/a.json", "linux"), true);
  assert.equal(c344.proofPathSameMeaning("/repo/private/mirror/../mirror/a.json", "/repo/private/mirror/a.json", "linux"), true);
  assert.equal(c344.proofPathSameMeaning("/repo/private/mirror\\a.json", "/repo/private/mirror/a.json", "linux"), false);
  assert.equal(c344.proofPathSameMeaning("/REPO/private/mirror/a.json", "/repo/private/mirror/a.json", "linux"), false);
});

test("win32: the three flags in any admitted spelling match the mirror, so the false inside-repository refusal is not reached", () => {
  for (const spell of [(value) => value, slashes, lowerDrive, (value) => lowerDrive(slashes(value))]) {
    assert.equal(c344.proofFlagsMatchMirror(flagsOf(spell), MIRROR, "win32"), true, JSON.stringify(flagsOf(spell)));
  }
});

test("win32: the three flags are one set; one differing, missing or relative flag keeps the whole set off the mirror route", () => {
  const base = flagsOf(slashes);
  assert.equal(c344.proofFlagsMatchMirror({ ...base, proof: "C:/Users/tester/elsewhere/push-proof.json" }, MIRROR, "win32"), false);
  assert.equal(c344.proofFlagsMatchMirror({ ...base, "proof-authority": MIRROR.request }, MIRROR, "win32"), false);
  assert.equal(c344.proofFlagsMatchMirror({ ...base, proof: undefined }, MIRROR, "win32"), false);
  assert.equal(c344.proofFlagsMatchMirror({ ...base, "proof-request": "scratch/push-request.json" }, MIRROR, "win32"), false);
  assert.equal(c344.proofFlagsMatchMirror({}, MIRROR, "win32"), false);
});

// C72 W5-A (C66 residual): a path that differs from the printed one only in the letter case of a folder or file name, or by a long-path prefix, is not "inside the repository": its refusal has its own typed
// cause that names the spelling difference. The cause table is the one place every proof refusal reads its hint from.
test("C72 W5-A: the cause table names a spelling-only difference, with its repair, and never calls it inside-repository", async () => {
  const { criticalProofRefusalHint } = await import("../../scripts/pipeline-state-c34-11.mjs");
  const hint = criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", null, "spelling-only");
  assert.match(hint, /Cause: spelling-only\./u);
  assert.match(hint, /letter case/u, "names the case difference");
  assert.ok(hint.includes("\\\\?\\"), "names the long-path prefix");
  assert.match(hint, /exactly as the signing step printed/u, "names the repair");
  assert.doesNotMatch(hint, /inside-repository|inside this repository/u);
  assert.match(criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", null, "inside-repository"), /Cause: inside-repository\. A proof path lies inside this repository/u, "the true cause keeps its text");
  assert.doesNotMatch(criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", null, "no-such-cause"), /Cause:/u, "an unknown cause adds nothing");
  assert.doesNotMatch(criticalProofRefusalHint("CRITICAL-ACTION-PROOF-EXPIRED", "", null, "spelling-only"), /Cause: spelling-only/u, "only the external-path refusal carries a cause");
});
