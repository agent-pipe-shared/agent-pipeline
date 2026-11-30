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

// C72 W6-FL (C66 residual, producer half): the refusal of a proof path that differs from the printed mirror path only in spelling carries the cause `spelling-only`.
// It stays a refusal: the proof binds the exact path, so a spelling-only difference is never admitted and never called `inside-repository`.
const SPELLING = (spell) => ({ "proof-request": spell(MIRROR.request), "proof-authority": spell(MIRROR.authority), proof: spell(MIRROR.proof) });
const upperFolder = (value) => value.replace("\\private\\", "\\PRIVATE\\");
const longPrefix = (value) => `\\\\?\\${value}`;

test("C72 W6-FL: proofPathSpellingOnly is true only for a letter-case or long-path-prefix difference on win32", () => {
  assert.equal(typeof c344.proofPathSpellingOnly, "function");
  const only = (candidate) => c344.proofPathSpellingOnly(candidate, MIRROR.request, "win32");
  assert.equal(only(upperFolder(MIRROR.request)), true, "folder case");
  assert.equal(only(MIRROR.request.replace("push-request.json", "PUSH-Request.JSON")), true, "file case");
  assert.equal(only(longPrefix(MIRROR.request)), true, "long-path prefix");
  assert.equal(only(longPrefix(upperFolder(MIRROR.request))), true, "long-path prefix and case together");
  assert.equal(only(slashes(upperFolder(MIRROR.request))), true, "forward slashes with a case difference");
});

test("C72 W6-FL: the controls are never spelling-only: the same meaning, another path, another drive, a relative path, a non-string, POSIX", () => {
  const only = (candidate, expected = MIRROR.request, platform = "win32") => c344.proofPathSpellingOnly(candidate, expected, platform);
  assert.equal(only(MIRROR.request), false, "exact");
  assert.equal(only(slashes(MIRROR.request)), false, "slashes are the same meaning, not a spelling difference");
  assert.equal(only(lowerDrive(MIRROR.request)), false, "the drive-letter case is the same meaning");
  assert.equal(only(MIRROR.authority), false, "another file");
  assert.equal(only("D:\\Users\\tester\\repo\\private\\mirror\\push-request.json"), false, "another drive");
  assert.equal(only("C:\\Users\\tester\\elsewhere\\push-request.json"), false, "another folder");
  assert.equal(only("private\\MIRROR\\push-request.json"), false, "relative");
  assert.equal(only(undefined), false);
  assert.equal(only(null), false);
  assert.equal(only(42), false);
  assert.equal(only(MIRROR.request, undefined), false);
  assert.equal(only("/REPO/private/mirror/a.json", "/repo/private/mirror/a.json", "linux"), false, "on POSIX a case difference names another path");
  assert.equal(only("\\\\?\\/repo/a.json", "/repo/a.json", "linux"), false, "a long-path prefix means nothing on POSIX");
});

test("C72 W6-FL: a mirror flag set with one spelling-only flag is refused with the cause spelling-only, never admitted, never inside-repository", async () => {
  assert.equal(typeof c344.mirrorSpellingOnlyRefusal, "function");
  for (const spell of [upperFolder, longPrefix, (value) => longPrefix(upperFolder(value))]) {
    const refusal = c344.mirrorSpellingOnlyRefusal(SPELLING(spell), MIRROR, "win32");
    assert.equal(refusal?.ok, false, "a refusal, never an admission");
    assert.equal(refusal?.code, "CRITICAL-PROOF-EXTERNAL-PATH");
    assert.equal(refusal?.cause, "spelling-only");
  }
  // One flag is enough, and the two exact siblings do not hide it behind a false cause.
  const one = c344.mirrorSpellingOnlyRefusal({ ...SPELLING((value) => value), proof: upperFolder(MIRROR.proof) }, MIRROR, "win32");
  assert.equal(one?.cause, "spelling-only");
  const { criticalProofRefusalHint } = await import("../../scripts/pipeline-state-c34-11.mjs");
  const hint = criticalProofRefusalHint(one.code, "", null, one.cause);
  assert.match(hint, /Cause: spelling-only\./u);
  assert.doesNotMatch(hint, /inside-repository/u);
});

test("C72 W6-FL: no spelling-only cause for an exact, a same-meaning, an external or a missing flag set (the route is unchanged)", () => {
  for (const flags of [SPELLING((value) => value), SPELLING(slashes), SPELLING(lowerDrive), {}, { "proof-request": "scratch/push-request.json" },
    { "proof-request": "D:\\elsewhere\\a.json", "proof-authority": "D:\\elsewhere\\b.json", proof: "D:\\elsewhere\\c.json" }]) {
    assert.equal(c344.mirrorSpellingOnlyRefusal(flags, MIRROR, "win32"), null, JSON.stringify(flags));
  }
  assert.equal(c344.mirrorSpellingOnlyRefusal(SPELLING(upperFolder), MIRROR, "linux"), null, "on POSIX the route is unchanged");
});
