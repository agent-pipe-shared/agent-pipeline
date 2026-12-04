// SPDX-License-Identifier: SUL-1.0
// C71 V (ADR-0127 Decision 3, addendum item 3): the verdict receipt is bound to path, file id and ctime (content: size and mtime), is plain JSON
// in the private tree and is refused to an agent's Edit/Write and shell. Cases are written from the design (5.4, 5.5) and the addendum.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PRIVATE_STATE_AGENT_WRITE, privateStateWriteRefusal } from "./private-state-write-guard.mjs";
import { controlPlaneScriptHit, controlPlaneShellWriteHit } from "./guard/control-plane-script-scan.mjs";

const modulePath = process.env.VR_MODULE_UNDER_TEST ?? new URL("./verdict-receipt.mjs", import.meta.url).href;
const receipt = await import(modulePath);
const { captureIdentities, lookup, purge, receiptDirectory, receiptPipelineVersion, record, setVerdictReceiptRecorder, RECEIPT_MAX_AGE_MS } = receipt;
// C71 AB: lookup lives in the read-only module; the write path is a hook-only module that is switched on explicitly (as the dispatcher does).
const { enableVerdictReceiptRecording } = await import("./verdict-receipt-record.mjs");
enableVerdictReceiptRecording();
const GUARD = join(dirname(fileURLToPath(import.meta.url)), "..", "hooks", "guard-gate-strength.mjs");

const roots = [];
process.on("exit", () => { for (const root of roots) { try { rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ } } });
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// A recording time clear of the racy window: the fixture files were created a moment ago.
const recordingTime = () => Date.now() + 60_000;
const SECURE = { status: "secure", observation: { owner: "S-1-5-21-test" } };
const ACTIVE = { state: "active", diagnostics: [], provenance: { kind: "explicit-local-decision", refs: [] } };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "vr-"));
  roots.push(root);
  const treeRoot = join(root, ".git", "agent-pipeline");
  mkdirSync(treeRoot, { recursive: true });
  const file = join(root, "object.txt");
  writeFileSync(file, "one");
  sleep(20);
  return { root, treeRoot, file };
}

function recorded(fx, { fact = "dacl", result = SECURE, content = false, now = recordingTime() } = {}) {
  const identity = captureIdentities([fx.file], { content });
  assert.ok(identity, "the fixture object has an identity");
  assert.equal(record(fact, [fx.file], identity, { treeRoot: fx.treeRoot, result, now }), true);
  return { identity, now };
}

const entryFiles = (fx) => { const dir = receiptDirectory(fx.treeRoot); return existsSync(dir) ? readdirSync(dir) : []; };

test("VR01 an unchanged object is a hit with the recorded result", () => {
  const fx = fixture();
  const { now } = recorded(fx);
  const hit = lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 });
  assert.deepEqual(hit?.result, SECURE);
  assert.equal(hit.observedAtMs, now);
  assert.deepEqual(lookup("dacl", [fx.file], captureIdentities([fx.file]), { treeRoot: fx.treeRoot, now: now + 1000 })?.result, SECURE, "a caller's own fresh identity may be passed");
  assert.equal(lookup("scope", [fx.file], undefined, { treeRoot: fx.treeRoot, now }), null, "another fact is another entry");
});

test("VR02 a moved ctime is a miss, even though the file id and the age are unchanged", () => {
  const fx = fixture();
  const { now } = recorded(fx);
  sleep(30);
  chmodSync(fx.file, 0o400);
  assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 }), null);
  assert.deepEqual(entryFiles(fx), [], "the stale entry is deleted");
});

test("VR03 a replaced object (new file id) and a type change are a miss", () => {
  const fx = fixture();
  const { now } = recorded(fx);
  const donor = join(fx.root, "donor.txt");
  writeFileSync(donor, "two");
  renameSync(fx.file, join(fx.root, "old.txt"));
  renameSync(donor, fx.file);
  assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 }), null);
  const again = recorded(fx);
  rmSync(fx.file);
  mkdirSync(fx.file);
  assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: again.now + 1000 }), null);
});

test("VR04 content facts also bind size and mtime", () => {
  const fx = fixture();
  const { identity, now } = recorded(fx, { fact: "scope", result: ACTIVE, content: true });
  assert.ok("size" in identity[0] && "mtimeNs" in identity[0]);
  assert.deepEqual(lookup("scope", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 })?.result, ACTIVE);
  sleep(30);
  writeFileSync(fx.file, "one!");
  assert.equal(lookup("scope", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 }), null);
  const again = recorded(fx, { fact: "scope", result: ACTIVE, content: true });
  sleep(30);
  utimesSync(fx.file, new Date(1_000_000_000_000), new Date(1_000_000_000_000));
  assert.equal(lookup("scope", [fx.file], undefined, { treeRoot: fx.treeRoot, now: again.now + 1000 }), null, "only the mtime moved (and the ctime with it)");
});

test("VR05 four hours is the bound: inside it a hit, one millisecond past it a miss", () => {
  const fx = fixture();
  const { now } = recorded(fx);
  assert.ok(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + RECEIPT_MAX_AGE_MS }));
  assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + RECEIPT_MAX_AGE_MS + 1 }), null);
  assert.deepEqual(entryFiles(fx), [], "an expired entry is deleted");
  assert.equal(RECEIPT_MAX_AGE_MS, 4 * 3600 * 1000);
});

test("VR06 a clock that moved backwards is a miss (the stored time is never trusted over the reader's clock)", () => {
  const fx = fixture();
  const { now } = recorded(fx);
  assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now - 1 }), null);
  recorded(fx);
  assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now - 3 * 3600 * 1000 }), null, "far back in time is not 'young'");
});

test("VR07 a refusal is never recorded: no negative result of any fact writes an entry, nor does an unknown fact", () => {
  const fx = fixture();
  const identity = captureIdentities([fx.file]);
  const now = recordingTime();
  const negatives = [
    ["dacl", { status: "insecure", reason: "a foreign principal" }], ["dacl", { status: "unavailable", reason: "no PowerShell" }],
    ["dacl", { status: "secure", observation: null }], ["dacl", null], ["dacl", undefined],
    ["scope", { ...ACTIVE, state: "declined" }], ["scope", { ...ACTIVE, state: "inactive" }], ["scope", { ...ACTIVE, state: "unverifiable-active" }],
    ["scope", { ...ACTIVE, diagnostics: ["GS-RECORD"] }], ["scope", { ...ACTIVE, diagnostics: undefined }],
    ["attestation", { status: "rejected", reasonCodes: ["IPA-INSTALLED-CHANGED"] }], ["attestation", { status: "unavailable" }],
    ["attestation", { status: "verified" }],
    ["unknown-fact", SECURE], ["__proto__", SECURE], ["toString", SECURE],
  ];
  for (const [fact, result] of negatives) assert.equal(record(fact, [fx.file], identity, { treeRoot: fx.treeRoot, result, now }), false, `${fact} ${JSON.stringify(result)}`);
  assert.deepEqual(entryFiles(fx), []);
});

test("VR08 an observation whose timestamps are too recent to be trusted is not recorded", () => {
  const fx = fixture();
  const identity = captureIdentities([fx.file], { content: true });
  assert.equal(record("scope", [fx.file], identity, { treeRoot: fx.treeRoot, result: ACTIVE, now: Date.now() }), false);
  assert.equal(record("scope", [fx.file], identity, { treeRoot: fx.treeRoot, result: ACTIVE, now: Date.now() - 3600_000 }), false, "a timestamp in the future of the recording time");
  assert.deepEqual(entryFiles(fx), []);
});

test("VR09 an identity that moved while the native observation ran is not recorded", () => {
  const fx = fixture();
  const before = captureIdentities([fx.file]);
  sleep(30);
  chmodSync(fx.file, 0o400);
  assert.equal(record("dacl", [fx.file], before, { treeRoot: fx.treeRoot, result: SECURE, now: recordingTime() }), false);
  assert.deepEqual(entryFiles(fx), []);
});

test("VR10 an unreadable, malformed, foreign or forged entry is a miss, never a hit", () => {
  const fx = fixture();
  const { now } = recorded(fx);
  const dir = receiptDirectory(fx.treeRoot);
  const [name] = entryFiles(fx);
  const file = join(dir, name);
  const original = readFileSync(file, "utf8");
  const parsed = JSON.parse(original);
  const variants = {
    garbage: "{not json", empty: "", array: "[]",
    schema: JSON.stringify({ ...parsed, schema: "pipeline.verdict-receipt.v0" }),
    fact: JSON.stringify({ ...parsed, fact: "scope" }),
    subject: JSON.stringify({ ...parsed, subject: [join(fx.root, "other.txt")] }),
    version: JSON.stringify({ ...parsed, pipelineVersion: `${receiptPipelineVersion()}-other` }),
    refusal: JSON.stringify({ ...parsed, result: { status: "insecure", observation: {} } }),
    extraKey: JSON.stringify({ ...parsed, mac: "00" }),
    badIdentity: JSON.stringify({ ...parsed, identity: [{ ...parsed.identity[0], ino: "12x" }] }),
    noIdentity: JSON.stringify({ ...parsed, identity: [] }),
    futureObservation: JSON.stringify({ ...parsed, observedAtMs: now + 10 * 3600 * 1000 }),
    strippedContent: JSON.stringify({ ...parsed, identity: [{ ...parsed.identity[0], size: 3, mtimeNs: "1" }] }),
  };
  for (const [label, text] of Object.entries(variants)) {
    writeFileSync(file, text);
    assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 }), null, label);
  }
  writeFileSync(file, original);
  recorded(fx);
  assert.ok(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 }), "the untouched entry is still a hit");
  assert.equal(lookup("dacl", [join(fx.root, "never-recorded.txt")], undefined, { treeRoot: fx.treeRoot, now }), null, "no entry at all is a miss");
});

test("VR11 an entry larger than 64 KiB is neither written nor honoured", () => {
  const fx = fixture();
  const big = { status: "secure", observation: { blob: "x".repeat(70 * 1024) } };
  assert.equal(record("dacl", [fx.file], captureIdentities([fx.file]), { treeRoot: fx.treeRoot, result: big, now: recordingTime() }), false);
  const { now } = recorded(fx);
  const file = join(receiptDirectory(fx.treeRoot), entryFiles(fx)[0]);
  writeFileSync(file, `${JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), result: big })}\n`);
  assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 }), null);
});

test("VR12 only a tree the private-state write refusal covers is used: no other directory, no symlinked tree, no submodule git dir", () => {
  const fx = fixture();
  const identity = captureIdentities([fx.file]);
  const elsewhere = join(fx.root, "scratch", "agent-pipeline");
  const submodule = join(fx.root, ".git", "modules", "m", "agent-pipeline");
  const missing = join(fx.root, "no", ".git", "agent-pipeline");
  const linked = join(fx.root, "linked", ".git", "agent-pipeline");
  for (const made of [elsewhere, submodule, join(fx.root, "linked", ".git"), join(fx.root, "real-tree")]) mkdirSync(made, { recursive: true });
  symlinkSync(join(fx.root, "real-tree"), linked);
  for (const treeRoot of [elsewhere, submodule, missing, linked, "relative/.git/agent-pipeline", undefined, 5, fx.file]) {
    assert.equal(receiptDirectory(treeRoot), null, String(treeRoot));
    assert.equal(record("dacl", [fx.file], identity, { treeRoot, result: SECURE, now: recordingTime() }), false, String(treeRoot));
  }
  assert.equal(existsSync(join(elsewhere, "verdict-receipt")), false);
  assert.equal(existsSync(join(fx.root, "real-tree", "verdict-receipt")), false);
  assert.equal(privateStateWriteRefusal({ target: join(receiptDirectory(fx.treeRoot), "x.json") })?.code, PRIVATE_STATE_AGENT_WRITE, "the accepted directory is exactly the guarded one");
});

test("VR13 an object whose ABSENCE mattered is bound too: once it exists, the entry is a miss", () => {
  const fx = fixture();
  const ghost = join(fx.root, "ghost.txt");
  const identity = captureIdentities([ghost]);
  assert.deepEqual(identity, [{ path: ghost, type: "absent" }]);
  const now = recordingTime();
  assert.equal(record("scope", [ghost], identity, { treeRoot: fx.treeRoot, result: ACTIVE, now }), true);
  assert.ok(lookup("scope", [ghost], undefined, { treeRoot: fx.treeRoot, now: now + 1 }));
  writeFileSync(ghost, "now present");
  assert.equal(lookup("scope", [ghost], undefined, { treeRoot: fx.treeRoot, now: now + 1 }), null);
  symlinkSync(fx.file, join(fx.root, "link"));
  assert.equal(captureIdentities([join(fx.root, "link")]), null, "a symbolic link has no identity");
  assert.equal(captureIdentities(["relative.txt"]), null);
  assert.equal(captureIdentities([]), null);
});

test("VR14 one file per entry: separate subjects never share or overwrite each other, a repeat replaces only its own", () => {
  const fx = fixture();
  const second = join(fx.root, "second.txt");
  writeFileSync(second, "two");
  sleep(20);
  const now = recordingTime();
  assert.equal(record("dacl", [fx.file], captureIdentities([fx.file]), { treeRoot: fx.treeRoot, result: SECURE, now }), true);
  assert.equal(record("dacl", [second], captureIdentities([second]), { treeRoot: fx.treeRoot, result: { ...SECURE, observation: { owner: "other" } }, now }), true);
  assert.equal(record("scope", [fx.file], captureIdentities([fx.file]), { treeRoot: fx.treeRoot, result: ACTIVE, now }), true);
  assert.equal(entryFiles(fx).length, 3);
  assert.equal(record("dacl", [fx.file], captureIdentities([fx.file]), { treeRoot: fx.treeRoot, result: SECURE, now: now + 5 }), true);
  assert.equal(entryFiles(fx).length, 3);
  assert.deepEqual(lookup("dacl", [second], undefined, { treeRoot: fx.treeRoot, now: now + 10 })?.result.observation, { owner: "other" });
  assert.ok(entryFiles(fx).every((name) => /^[0-9a-f]{64}\.json$/u.test(name)), "no temporary file is left behind");
});

test("VR15 purge removes every entry and never throws", () => {
  const fx = fixture();
  recorded(fx);
  assert.equal(entryFiles(fx).length, 1);
  purge(fx.treeRoot);
  assert.deepEqual(entryFiles(fx), []);
  assert.doesNotThrow(() => { purge(fx.treeRoot); purge(undefined); purge(join(fx.root, "nowhere")); });
});

function guard(root, toolName, toolInput) {
  const result = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: toolName, tool_input: toolInput, cwd: root }), encoding: "utf8", cwd: root,
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  });
  assert.equal(result.error, undefined, String(result.error));
  return { status: result.status, stderr: result.stderr ?? "" };
}

test("VR16 an agent cannot write a receipt: Edit and Write are refused with no override, and a shell command or script naming the tree is refused", () => {
  const fx = fixture();
  const init = spawnSync("git", ["init", "-q"], { cwd: fx.root, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  const { now } = recorded(fx);
  const dir = receiptDirectory(fx.treeRoot);
  const target = join(dir, entryFiles(fx)[0]);
  const forged = readFileSync(target, "utf8").replace("secure", "secure ");
  for (const [tool, input] of [
    ["Write", { file_path: target, content: forged }],
    ["Write", { file_path: join(dir, `${"a".repeat(64)}.json`), content: forged }],
    ["Write", { file_path: ".git/agent-pipeline/verdict-receipt/new.json", content: forged }],
    ["Edit", { file_path: target, old_string: "secure", new_string: "secure " }],
  ]) {
    const answer = guard(fx.root, tool, input);
    assert.equal(answer.status, 2, `${tool} ${input.file_path}: ${answer.stderr}`);
    assert.match(answer.stderr, new RegExp(PRIVATE_STATE_AGENT_WRITE, "u"));
    assert.doesNotMatch(answer.stderr, /guard-human-override|Human override|human-authorized override/iu, "no override ceremony is offered");
  }
  assert.equal(readFileSync(target, "utf8").includes("secure "), false, "the entry is untouched");
  assert.ok(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 }), "the entry still hits");
  assert.equal(guard(fx.root, "Write", { file_path: join(fx.root, "scratch", "note.md"), content: "x\n" }).status, 0, "an ordinary write still passes");
  // A shell command that would write the receipt tree is a write hit; reading stays admitted.
  const relative = ".git/agent-pipeline/verdict-receipt";
  for (const command of [
    `cp scratch/forged.json ${relative}/x.json`, `rm ${relative}/x.json`, `mv scratch/f.json ${relative}/x.json`,
    `printf '{}' > ${relative}/x.json`, `echo x >> ${relative}/x.json`, `sed -i s/a/b/ ${relative}/x.json`, `tee ${relative}/x.json`,
    `cp scratch/forged.json ${target}`, `touch ${target}`,
  ]) assert.ok(controlPlaneShellWriteHit(command, fx.root), command);
  assert.equal(controlPlaneShellWriteHit(`cat ${relative}/x.json`, fx.root), null, "reading is admitted");
  mkdirSync(join(fx.root, "scratch"), { recursive: true });
  writeFileSync(join(fx.root, "scratch", "forge.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync("${relative}/x.json", "{}");\n`);
  assert.ok(controlPlaneScriptHit("node scratch/forge.mjs", fx.root), "a node script that names the receipt tree is refused");
});

test("VR17 a receipt of another plugin version is a miss", () => {
  const fx = fixture();
  const { now } = recorded(fx);
  const file = join(receiptDirectory(fx.treeRoot), entryFiles(fx)[0]);
  const entry = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(entry.pipelineVersion === receiptPipelineVersion() && entry.pipelineVersion.length > 0);
  writeFileSync(file, `${JSON.stringify({ ...entry, pipelineVersion: "0.0.0-older" })}\n`);
  assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 }), null);
});

// ---- integrations: the DACL observation (ON since C71 DA), the governance scope and the plugin attestation ----
const wps = await import("./windows-private-state.mjs");
const PLANTED = { currentOwner: "DESKTOP\\planted", owner: "DESKTOP\\planted", reparsePoint: false, principals: ["DESKTOP\\planted"] };

function treeObject(fx) {
  const object = join(fx.treeRoot, "obj.json");
  writeFileSync(object, "{}");
  sleep(20);
  return object;
}

// C71 DA: VR18 used to pin the constant OFF. The Windows ctime bench (2026-11-29, Node 26, elevated: 10 measured, 0 UNCHANGED) switched it on, so
// the case now pins the opposite premise: the observation consults the receipt. A path of this fixture is never observed natively first, so a
// returned observation can only have come from the receipt (the memo is empty). The planting is recorded at the real time, after the racy window.
test("VR18 as shipped the DACL receipt is ON: a recorded receipt answers the observation of the same object without a native read", () => {
  const fx = fixture();
  const object = treeObject(fx);
  assert.equal(wps.DACL_RECEIPT_ENABLED, true);
  sleep(2200);
  assert.equal(wps.rememberSecureObservation(object, captureIdentities([object]), PLANTED, wps.DACL_RECEIPT_ENABLED, Date.now()), true, "the observation is recorded");
  assert.equal(entryFiles(fx).length, 1);
  assert.deepEqual(wps.observeWindowsPrivatePath(object).observation, PLANTED, "the first observation of the object is answered from the receipt");
  assert.deepEqual(wps.observeWindowsPrivatePath(object).observation, PLANTED, "and so is the second identical observation of the same process");
});

test("VR19 the DACL lookup honours only enabled === true, only inside the private tree, only while the identity matches", () => {
  const fx = fixture();
  const object = treeObject(fx);
  const now = recordingTime();
  assert.equal(wps.rememberSecureObservation(object, captureIdentities([object]), PLANTED, true, now), true);
  assert.equal(wps.receiptObservation(object, false, now + 1), null);
  for (const loose of [1, "true", {}, undefined]) assert.equal(wps.receiptObservation(object, loose, now + 1), null);
  assert.deepEqual(wps.receiptObservation(object, true, now + 1), PLANTED);
  assert.equal(wps.receiptObservation(fx.file, true, now + 1), null, "a path outside the private tree has no receipt");
  sleep(30);
  chmodSync(object, 0o400);
  assert.equal(wps.receiptObservation(object, true, now + 1), null, "the ctime moved");
});

test("VR20 only a SECURE observation of a captured identity is remembered", () => {
  const fx = fixture();
  const object = treeObject(fx);
  const now = recordingTime();
  const before = captureIdentities([object]);
  assert.equal(wps.rememberSecureObservation(object, before, { ...PLANTED, principals: ["DESKTOP\\planted", "Everyone"] }, true, now), false, "a foreign principal is a refusal");
  assert.equal(wps.rememberSecureObservation(object, before, { ...PLANTED, reparsePoint: true }, true, now), false);
  assert.equal(wps.rememberSecureObservation(object, before, PLANTED, false, now), false, "switched off");
  assert.equal(wps.rememberSecureObservation(object, null, PLANTED, true, now), false, "no identity captured before the native read");
  assert.equal(wps.rememberSecureObservation(fx.file, captureIdentities([fx.file]), PLANTED, true, now), false, "outside the private tree");
  assert.equal(wps.rememberSecureObservation(join(receiptDirectory(fx.treeRoot), "x.json"), before, PLANTED, true, now), false, "never a receipt of a receipt file");
  assert.deepEqual(entryFiles(fx), []);
});

test("VR21 hardening a private directory purges the receipts of its tree before and after the ACL write", () => {
  const fx = fixture();
  const object = treeObject(fx);
  assert.equal(wps.rememberSecureObservation(object, captureIdentities([object]), PLANTED, true, recordingTime()), true);
  assert.equal(entryFiles(fx).length, 1);
  wps.hardenWindowsPrivateDirectory(join(fx.treeRoot, "sub"));
  assert.deepEqual(entryFiles(fx), []);
});

// ---- C71 DA (ADR-0127 D3, addendum 2026-11-29): the DACL receipt is ON; an ACL change can never leave an honoured entry ----
// The Windows ctime bench (Node 26, elevated, 10 measured, 0 UNCHANGED) showed that an ACL grant, an ACL removal, an owner change and an
// inherited-ACE change at the parent (file and directory each) all MOVE ctimeNs. The bound ctime therefore refuses the entry in EVERY process, with or
// without a recorder; the purge around this module's own ACL write is an optimisation of the disk, not the safety argument. On Linux a chmod is the
// stand-in for "something moved the ctime"; the Windows cases below use the real ACL commands and are skipped elsewhere.
const WINDOWS_ONLY = process.platform === "win32" ? false : "Windows-only: needs the native ACL commands and the fixed powershell.exe";

test("VR28 a moved ctime is a miss for the DACL observation, a real one and an injected one, and nothing answers from a stale entry", () => {
  const fx = fixture();
  const object = treeObject(fx);
  sleep(2200);
  const now = Date.now();
  assert.equal(wps.rememberSecureObservation(object, captureIdentities([object]), PLANTED, wps.DACL_RECEIPT_ENABLED, now), true);
  assert.deepEqual(wps.receiptObservation(object, wps.DACL_RECEIPT_ENABLED, now + 1), PLANTED, "control: nothing moved, a hit");
  const file = join(receiptDirectory(fx.treeRoot), entryFiles(fx)[0]);
  const entry = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, `${JSON.stringify({ ...entry, identity: entry.identity.map((element) => ({ ...element, ctimeNs: String(BigInt(element.ctimeNs) - 1n) })) })}\n`);
  assert.equal(wps.receiptObservation(object, true, now + 1), null, "an injected ctime that differs by one nanosecond is a miss");
  assert.deepEqual(entryFiles(fx), [], "the stale entry is deleted");
  assert.equal(wps.rememberSecureObservation(object, captureIdentities([object]), PLANTED, true, Date.now()), true, "recorded again");
  assert.deepEqual(wps.receiptObservation(object, true, Date.now()), PLANTED);
  sleep(30);
  chmodSync(object, 0o400);
  assert.equal(wps.receiptObservation(object, true, Date.now()), null, "a real ctime change is a miss");
  assert.notDeepEqual(wps.observeWindowsPrivatePath(object).observation, PLANTED, "the observation does not answer from the stale entry");
});

test("VR29 an ACL write by this module leaves no honoured entry in a process without a recorder: the purge deletes nothing there, the bound ctime refuses", () => {
  const fx = fixture();
  const directory = join(fx.treeRoot, "dir");
  mkdirSync(directory);
  sleep(2200);
  const now = Date.now();
  assert.equal(wps.rememberSecureObservation(directory, captureIdentities([directory]), PLANTED, wps.DACL_RECEIPT_ENABLED, now), true);
  setVerdictReceiptRecorder(null);
  try {
    assert.deepEqual(wps.receiptObservation(directory, wps.DACL_RECEIPT_ENABLED, Date.now()), PLANTED, "control: without a recorder the entry is a hit");
    wps.hardenWindowsPrivateDirectory(directory);
    assert.equal(entryFiles(fx).length, 1, "without a recorder the purge around the ACL write removed nothing: the entry is still on disk");
    if (process.platform === "win32") assert.equal(wps.receiptObservation(directory, true, Date.now()), null, "the real ACL write moved the directory's ctime");
    else assert.deepEqual(wps.receiptObservation(directory, true, Date.now()), PLANTED, "control: off Windows the hardener changed nothing, so it is still a hit; only the ctime move below refuses it");
    sleep(30);
    chmodSync(directory, 0o500);
    assert.equal(wps.receiptObservation(directory, true, Date.now()), null, "after a ctime-moving change the entry is not honoured");
    assert.equal(entryFiles(fx).length, 1, "and without a recorder it is still not removed");
  } finally {
    chmodSync(directory, 0o700);
    enableVerdictReceiptRecording();
  }
});

test("VR30 an ACL change made outside the Pipeline after a receipt was recorded misses the receipt: a fresh observation and the next ordinary one both see it natively", { skip: WINDOWS_ONLY }, (t) => {
  const fx = fixture();
  // The tree root is hardened first: the verdict of a path below it first judges that root, which in a temp folder inherits foreign ACEs.
  const rootHardened = wps.hardenWindowsPrivateDirectory(fx.treeRoot);
  if (rootHardened.status !== "secure") { t.skip(`premise unbuildable: the fixture tree root could not be hardened (${rootHardened.status})`); return; }
  const target = join(fx.treeRoot, "private");
  mkdirSync(target);
  const hardened = wps.hardenWindowsPrivateDirectory(target);
  if (hardened.status !== "secure") { t.skip(`premise unbuildable: the fixture directory could not be hardened (${hardened.status})`); return; }
  sleep(2200);
  // The hardener's own re-assessment memoized the object inside the racy window (no receipt then). The memo key has no ctime, so drop it
  // with one fresh observation; the next ordinary observation is native, outside the racy window, and records.
  wps.observeWindowsPrivatePath(target, { fresh: true });
  const first = wps.observeWindowsPrivatePath(target);
  assert.equal(first.status, null, JSON.stringify(first));
  assert.equal(wps.evaluateWindowsPrivateState(first.observation).status, "secure");
  assert.ok(lookup("dacl", [target], undefined, { treeRoot: fx.treeRoot }), "the secure native observation was recorded");
  const icacls = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe");
  const granted = spawnSync(icacls, [target, "/grant", "*S-1-1-0:(R)"], { encoding: "utf8", shell: false, windowsHide: true, timeout: 20_000 });
  if (granted.status !== 0) { t.skip(`premise unbuildable: icacls could not grant Everyone (exit ${granted.status})`); return; }
  const fresh = wps.observeWindowsPrivatePath(target, { fresh: true });
  assert.equal(wps.evaluateWindowsPrivateState(fresh.observation).status, "insecure", "fresh:true re-observes natively and sees the foreign ACE");
  assert.equal(lookup("dacl", [target], undefined, { treeRoot: fx.treeRoot }), null, "the recorded entry misses: the ACL change moved ctime");
  const later = wps.observeWindowsPrivatePath(target);
  assert.equal(wps.evaluateWindowsPrivateState(later.observation).status, "insecure", "the next ordinary observation re-observes natively as well");
});

// ---- governance scope: only an ACTIVE explicit record in the Git config, bound to the config file ----
const { createFixtureBase, assertFixtureIsolated, guardController } = await import("./test-fixture-isolation.mjs");
const { createGovernanceScopeController } = await import("./governance-scope.mjs");
const git = (cwd, args) => { const out = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 5000 }); assert.equal(out.status, 0, JSON.stringify({ args, stderr: out.stderr })); return out.stdout.trim(); };

test("VR22 governance scope: an unchanged ACTIVE config is a hit; a changed config, a decline and an injected topology are not", (t) => {
  const made = createFixtureBase("vr-scope-");
  const { base } = made;
  const root = join(base, "repo");
  const host = join(base, "host-store");
  t.after(() => { made.release(); rmSync(base, { recursive: true, force: true }); });
  mkdirSync(root);
  git(root, ["init", "--initial-branch=main"]);
  git(root, ["config", "user.name", "Fixture"]);
  git(root, ["config", "user.email", "fixture@example.invalid"]);
  git(root, ["commit", "--allow-empty", "-m", "fixture"]);
  assertFixtureIsolated(root);
  const controller = guardController(createGovernanceScopeController({ hostStateRoot: host }));
  const decide = (decision) => { const plan = controller.planDecision({ rootDir: root, decision, by: "Fixture human answer" }); return controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 }); };
  const treeRoot = join(root, ".git", "agent-pipeline");
  const entries = () => (existsSync(join(treeRoot, "verdict-receipt")) ? readdirSync(join(treeRoot, "verdict-receipt")) : []);
  assert.equal(decide("enroll").state, "active");
  mkdirSync(treeRoot);
  assert.equal(controller.observe({ rootDir: root }).state, "active");
  sleep(2200);
  const native = controller.observe({ rootDir: root });
  assert.equal(native.state, "active");
  assert.equal(entries().length, 1, "the positive observation is recorded");
  assert.deepEqual(JSON.parse(JSON.stringify(controller.observe({ rootDir: root }))), JSON.parse(JSON.stringify(native)), "a hit equals the native observation");
  const entryFile = join(treeRoot, "verdict-receipt", entries()[0]);
  const entry = JSON.parse(readFileSync(entryFile, "utf8"));
  writeFileSync(entryFile, `${JSON.stringify({ ...entry, result: { ...entry.result, provenance: { kind: "explicit-local-decision", refs: [{ path: "git-common-config", sha256: "f".repeat(64) }] } } })}\n`);
  assert.equal(controller.observe({ rootDir: root }).provenance.refs[0].sha256, "f".repeat(64), "a marked entry shows that the receipt path answered");
  sleep(30);
  git(root, ["config", "user.name", "Someone Else"]);
  const after = controller.observe({ rootDir: root });
  assert.notEqual(after.provenance.refs[0].sha256, "f".repeat(64), "the config changed: native observation again");
  assert.equal(after.state, "active");
  assert.deepEqual(entries(), [], "the stale entry was deleted");
  sleep(2200);
  assert.equal(controller.observe({ rootDir: root, topologyOptions: { timeout: 5000 } }).state, "active");
  assert.deepEqual(entries(), [], "an injected topology bypasses the receipt");
  assert.equal(decide("decline").state, "declined");
  sleep(2200);
  assert.equal(controller.observe({ rootDir: root }).state, "declined");
  assert.deepEqual(entries(), [], "a declined scope is never recorded");
});

// ---- plugin attestation: opt-in, bound to the whole installed tree and the installer receipt ----
const hashOf = (value) => createHash("sha256").update(value).digest("hex");
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
const { verifyInstalledPluginAttestation } = await import("./installed-plugin-attestation.mjs");

function installedFixture(fx, extra = 0) {
  const installed = join(fx.root, "installed");
  mkdirSync(join(installed, "hooks"), { recursive: true });
  writeFileSync(join(installed, "entry.mjs"), "export const ready = true;\n");
  writeFileSync(join(installed, "hooks", "h.json"), "{}\n");
  for (let index = 0; index < extra; index += 1) writeFileSync(join(installed, `extra-${index}.txt`), String(index));
  const input = { provider: "codex", plugin: { name: "pipeline-core", version: "1.0.0" }, installedPluginRoot: installed, source: { class: "unattested-local-copy" }, protectedPaths: ["entry.mjs", "hooks/h.json"] };
  const calls = { reads: 0 };
  const reader = (request) => {
    calls.reads += 1;
    const unsigned = {
      schema: "pipeline.installed-plugin-attestation.v1", provider: request.provider, plugin: request.plugin,
      installed: { physicalRootPathSha256: request.physicalRootPathSha256, physicalRootIdentitySha256: request.physicalRootIdentitySha256, contentSha256: request.installedContentSha256 },
      source: { class: "unattested-local-copy", note: "explicit-operator-gitless-copy" },
      protected: { graphSha256: request.protectedGraphSha256, files: [{ path: "entry.mjs", sha256: hashOf(readFileSync(join(installed, "entry.mjs"))) }, { path: "hooks/h.json", sha256: hashOf("{}\n") }] },
    };
    const bytes = Buffer.from(JSON.stringify({ ...unsigned, receiptId: hashOf(canonical(unsigned)) }));
    const path = join(fx.root, "authority", "receipt.json");
    mkdirSync(join(fx.root, "authority"), { recursive: true });
    writeFileSync(path, bytes, { mode: 0o600 });
    const info = lstatSync(path, { bigint: true });
    const root = lstatSync(installed);
    return {
      receiptBytes: bytes, releaseAttestation: null,
      receiptIdentity: { physicalPath: path, physicalPathSha256: hashOf(path), dev: Number(info.dev), ino: Number(info.ino), mode: Number(info.mode), uid: Number(root.uid), gid: Number(root.gid), nlink: Number(info.nlink), size: bytes.length, mtimeNs: String(info.mtimeNs), ctimeNs: String(info.ctimeNs), contentSha256: hashOf(bytes) },
    };
  };
  return { input, reader, calls, installed };
}

test("VR23 attestation: an opt-in hit equals the verified result without reading the installer receipt; any change of the tree is a miss", () => {
  const fx = fixture();
  const att = installedFixture(fx);
  const verdictReceipt = { treeRoot: fx.treeRoot, now: recordingTime() };
  const first = verifyInstalledPluginAttestation(att.input, { readExternalReceipt: att.reader, verdictReceipt });
  assert.equal(first.status, "verified", JSON.stringify(first));
  assert.equal(entryFiles(fx).length, 1);
  const second = verifyInstalledPluginAttestation(att.input, { readExternalReceipt: () => { throw new Error("must not be read on a hit"); }, verdictReceipt });
  assert.deepEqual(second, first);
  assert.equal(Object.isFrozen(second) && Object.isFrozen(second.request) && Object.isFrozen(second.request.plugin), true);
  const plain = verifyInstalledPluginAttestation(att.input, { readExternalReceipt: att.reader });
  assert.equal(plain.status, "verified");
  assert.deepEqual(plain.request, first.request, "without the dependency the native verification gives the same request (the test reader rewrites its file, so only the identity digest of that file differs)");
  sleep(30);
  writeFileSync(join(att.installed, "entry.mjs"), "export const ready = false;\n");
  const changed = verifyInstalledPluginAttestation(att.input, { readExternalReceipt: att.reader, verdictReceipt });
  assert.equal(changed.status, "verified", "the reader re-issues the receipt for the new content: native verification ran");
  assert.ok(att.calls.reads >= 3);
  sleep(30);
  writeFileSync(join(att.installed, "hooks", "extra.json"), "{}\n");
  const hit = verifyInstalledPluginAttestation(att.input, { readExternalReceipt: () => { throw new Error("native path expected"); }, verdictReceipt });
  assert.equal(hit.status, "rejected", "a new file moved a directory identity: no hit, native verification ran (and the reader failed closed)");
});

test("VR24 attestation: a refusal, an oversize tree and the local-development class are never recorded", () => {
  const fx = fixture();
  const att = installedFixture(fx);
  const verdictReceipt = { treeRoot: fx.treeRoot, now: recordingTime() };
  assert.equal(verifyInstalledPluginAttestation(att.input, { readExternalReceipt: () => null, verdictReceipt }).status, "rejected");
  assert.deepEqual(entryFiles(fx), []);
  const big = installedFixture({ ...fx, root: mkdtempSync(join(fx.root, "big-")) }, 210);
  assert.equal(verifyInstalledPluginAttestation(big.input, { readExternalReceipt: big.reader, verdictReceipt }).status, "verified");
  assert.deepEqual(entryFiles(fx), [], "more objects than fit one entry: verified natively every time");
  const local = { ...att.input, source: { class: "local-development", sourcePluginRoot: att.installed } };
  verifyInstalledPluginAttestation(local, { readExternalReceipt: att.reader, verdictReceipt, observeLocal: () => ({ status: "unready" }) });
  assert.deepEqual(entryFiles(fx), []);
});

// ---- C71 AB: the lookup module is read-only; only a hook entry switches recording on ----
const sourceOf = (name) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), name), "utf8");
// The same API list the gate-strength closure check (GST33) forbids in every module a read-only shell script reaches, plus writeSync.
const WRITE_APIS = ["writeFileSync", "appendFileSync", "mkdirSync", "rmSync", "renameSync", "unlinkSync", "openSync", "createWriteStream", "cpSync", "copyFileSync", "symlinkSync", "truncateSync", "chmodSync", "utimesSync", "writeSync"];

test("VR25 verdict-receipt.mjs contains no filesystem-write API and does not import the write path", () => {
  const source = sourceOf("verdict-receipt.mjs");
  for (const api of WRITE_APIS) assert.doesNotMatch(source, new RegExp(`\\b${api}\\b`, "u"), `verdict-receipt.mjs names write API ${api}`);
  assert.doesNotMatch(source, /fs\/promises/u);
  assert.doesNotMatch(source, /verdict-receipt-record/u, "the lookup module never imports the write path");
});

test("VR26 without a recorder (every process but a hook) nothing is written, removed or purged, and lookup still answers", () => {
  const fx = fixture();
  const { now } = recorded(fx);
  const [name] = entryFiles(fx);
  setVerdictReceiptRecorder(null);
  try {
    assert.equal(record("dacl", [fx.file], captureIdentities([fx.file]), { treeRoot: fx.treeRoot, result: SECURE, now }), false, "no recorder: nothing is recorded");
    assert.ok(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + 1000 }), "a valid entry is still a hit");
    purge(fx.treeRoot);
    assert.deepEqual(entryFiles(fx), [name], "purge without a recorder removes nothing");
    assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + RECEIPT_MAX_AGE_MS + 1 }), null, "an expired entry is a miss");
    assert.deepEqual(entryFiles(fx), [name], "and without a recorder it is not removed");
    setVerdictReceiptRecorder({ record: () => true });
    assert.equal(record("dacl", [fx.file], captureIdentities([fx.file]), { treeRoot: fx.treeRoot, result: SECURE, now }), false, "an incomplete recorder is no recorder");
  } finally { enableVerdictReceiptRecording(); }
  assert.equal(record("dacl", [fx.file], captureIdentities([fx.file]), { treeRoot: fx.treeRoot, result: SECURE, now: now + 5 }), true, "switched on again, it records");
  assert.equal(lookup("dacl", [fx.file], undefined, { treeRoot: fx.treeRoot, now: now + RECEIPT_MAX_AGE_MS + 6 }), null);
  assert.deepEqual(entryFiles(fx), [], "with a recorder the expired entry is removed");
});

test("VR27 only the dispatcher hook imports the write path: the three observers and the lookup module do not, the hook switches it on at start", () => {
  for (const name of ["verdict-receipt.mjs", "governance-scope.mjs", "installed-plugin-attestation.mjs", "windows-private-state.mjs"]) {
    assert.doesNotMatch(sourceOf(name), /verdict-receipt-record/u, `${name} must not reach the write path`);
  }
  const dispatcher = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "hooks", "pretool-dispatch.mjs"), "utf8");
  assert.match(dispatcher, /from "\.\.\/lib\/verdict-receipt-record\.mjs"/u);
  assert.match(dispatcher, /async function runFromProcess\(\) \{\n[^\n]*\n\s*enableVerdictReceiptRecording\(\);/u, "recording is switched on first, at the start of the process");
});

// ---- C75 H (PO tile T-LAT, ADR-0127 addendum 2026-12-02, Spec AC-264): onboarding readiness as a fourth receipt fact ----
// The fail-closed lifecycle gate may trust a ready session-intent result between calls for 15 minutes, bound to the plugin version, HEAD and the
// identity of the onboarding inputs. Any mismatch, unreadable entry, non-ready result or older entry means the full inspection, as without a receipt.
const lifecycleGate = await import("./guard/lifecycle-gate.mjs");
const { ProjectOnboardingReadyError } = await import("./project-onboarding-ready-gate.mjs");
const READY = Object.freeze({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" });
const MINUTE = 60_000;

function projectFixture() {
  const root = mkdtempSync(join(tmpdir(), "vrh-"));
  roots.push(root);
  const put = (relative, text) => { const file = join(root, relative); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
  mkdirSync(join(root, ".git", "agent-pipeline", "onboarding", "scopes", "k"), { recursive: true });
  put(".git/HEAD", "ref: refs/heads/main\n");
  put(".git/refs/heads/main", `${"a".repeat(40)}\n`);
  put("pipeline.user.yaml", "runner: claude\n");
  put("project/pipeline.json", `${JSON.stringify({ handover: "docs/state.md" })}\n`);
  put("project/pipeline.yaml", "version: 1\n");
  put("project/pipeline-state.json", "{}\n");
  put("docs/state.md", "# state\n");
  put(".git/agent-pipeline/onboarding/scopes/k/intake-checkpoint.json", "{}\n");
  put(".git/agent-pipeline/onboarding/scopes/k/intake-checkpoint-evidence/stage-1.json", "{}\n");
  sleep(20);
  const fx = { root, put, treeRoot: join(root, ".git", "agent-pipeline"), inspects: 0 };
  // One governed Write through the real gate, with a counting stand-in for the full session inspection.
  fx.call = (at, { runner = "claude", notReady = false } = {}) => lifecycleGate.evaluateAfterGrammarAdmission(
    { tool_input: { file_path: join(root, "src", "a.js"), content: "x\n" } }, root, "Write",
    {
      runner,
      verdictReceipt: { now: at },
      requireProjectOnboardingReadyFn: () => {
        fx.inspects += 1;
        if (notReady) throw new ProjectOnboardingReadyError("PORG-NOT-READY", "not ready", { intent: "session", lifecycleStatus: "intake-required" });
        return { ...READY };
      },
    },
  );
  return fx;
}
const gateEntries = (fx) => entryFiles(fx).map((name) => join(receiptDirectory(fx.treeRoot), name));

test("VR31 T-LAT: a ready session inspection is reused for 15 minutes; the second call does not run the full inspection", () => {
  const fx = projectFixture();
  const t0 = recordingTime();
  assert.equal(fx.call(t0).exitCode, 0);
  assert.equal(fx.inspects, 1);
  assert.equal(gateEntries(fx).length, 1, "the ready result is recorded once");
  assert.equal(fx.call(t0 + 5 * MINUTE).exitCode, 0);
  assert.equal(fx.call(t0 + 15 * MINUTE).exitCode, 0);
  assert.equal(fx.inspects, 1, "inside 15 minutes the receipt answers; the inspection is not run again");
  assert.equal(receipt.ONBOARDING_READINESS_MAX_AGE_MS, 15 * MINUTE, "the lifetime is 15 minutes (PO tile T-LAT; the addendum said 5)");
  assert.equal(RECEIPT_MAX_AGE_MS, 4 * 3600 * 1000, "the other facts keep their four hours");
});

// Each bound input changed alone, HEAD, the plugin version, the runner, the age and a damaged entry: the full inspection runs again.
const INVALIDATIONS = [
  ["the onboarding source (pipeline.user.yaml)", (fx) => fx.put("pipeline.user.yaml", "runner: codex\n")],
  ["the calibration", (fx) => fx.put("project/pipeline.json", `${JSON.stringify({ handover: "docs/state.md", x: 1 })}\n`)],
  ["the pipeline state", (fx) => fx.put("project/pipeline-state.json", "{ }\n")],
  ["the configured handover", (fx) => fx.put("docs/state.md", "# state, changed\n")],
  ["a project authority file", (fx) => fx.put("project/pipeline.yaml", "version: 2\n")],
  ["a private onboarding history entry", (fx) => fx.put(".git/agent-pipeline/onboarding/scopes/k/intake-checkpoint.json", "{ }\n")],
  ["an intake checkpoint evidence file (four levels below the onboarding directory)", (fx) => fx.put(".git/agent-pipeline/onboarding/scopes/k/intake-checkpoint-evidence/stage-1.json", "{ }\n")],
  ["a new private onboarding history entry", (fx) => fx.put(".git/agent-pipeline/onboarding/restart-barrier.json", "{}\n")],
  ["the consent marker (absent to present)", (fx) => fx.put(".agent-pipeline/onboarding-consent.json", "{}\n")],
  ["HEAD (the branch moved)", (fx) => fx.put(".git/refs/heads/main", `${"b".repeat(40)}\n`)],
  ["HEAD (another branch)", (fx) => { fx.put(".git/refs/heads/other", `${"a".repeat(40)}\n`); fx.put(".git/HEAD", "ref: refs/heads/other\n"); }],
  ["HEAD (detached)", (fx) => fx.put(".git/HEAD", `${"c".repeat(40)}\n`)],
  ["the plugin version", (fx) => {
    const [file] = gateEntries(fx);
    const entry = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(entry.pipelineVersion, receiptPipelineVersion());
    writeFileSync(file, `${JSON.stringify({ ...entry, pipelineVersion: "0.0.0-older" })}\n`);
  }],
  ["a corrupt receipt", (fx) => writeFileSync(gateEntries(fx)[0], "{ not json")],
  ["a forged non-ready receipt", (fx) => {
    const [file] = gateEntries(fx);
    const entry = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, `${JSON.stringify({ ...entry, result: { ...entry.result, status: "intake-required" } })}\n`);
  }],
];

for (const [index, [what, change]] of INVALIDATIONS.entries()) {
  test(`VR32.${index + 1} T-LAT: ${what} changed alone forces the full inspection again`, () => {
    const fx = projectFixture();
    const t0 = recordingTime();
    assert.equal(fx.call(t0).exitCode, 0);
    assert.equal(fx.call(t0 + MINUTE).exitCode, 0);
    assert.equal(fx.inspects, 1, "primed: the second call was answered by the receipt");
    sleep(30);
    change(fx);
    assert.equal(fx.call(t0 + 2 * MINUTE).exitCode, 0);
    assert.equal(fx.inspects, 2, `${what}: the full inspection ran again`);
  });
}

test("VR33 T-LAT: 15 minutes plus one second, another runner and an unreadable tree force the full inspection", () => {
  const fx = projectFixture();
  const t0 = recordingTime();
  fx.call(t0);
  assert.equal(fx.call(t0 + 15 * MINUTE + 1000).exitCode, 0);
  assert.equal(fx.inspects, 2, "an entry older than 15 minutes is not trusted");
  assert.equal(fx.call(t0 + 16 * MINUTE, { runner: "codex" }).exitCode, 0);
  assert.equal(fx.inspects, 3, "the runner is part of the subject");
  const noGit = projectFixture();
  rmSync(join(noGit.root, ".git", "HEAD"));
  noGit.call(t0);
  noGit.call(t0 + MINUTE);
  assert.equal(noGit.inspects, 2, "an unreadable HEAD binds nothing: always the full inspection, nothing recorded");
  assert.deepEqual(gateEntries(noGit), []);
});

test("VR35 T-LAT: a present consent marker is never bound: the full inspection runs on every call, which is what clears it (addendum item 5)", () => {
  const fx = projectFixture();
  fx.put(".agent-pipeline/onboarding-consent.json", "{}\n");
  sleep(20);
  const t0 = recordingTime();
  fx.call(t0);
  fx.call(t0 + MINUTE);
  assert.equal(fx.inspects, 2);
  assert.deepEqual(gateEntries(fx), [], "nothing is recorded while the marker is present, even if the inspection left it in place");
  rmSync(join(fx.root, ".agent-pipeline"), { recursive: true });
  sleep(20);
  fx.call(t0 + 2 * MINUTE);
  fx.call(t0 + 3 * MINUTE);
  assert.equal(fx.inspects, 3, "once the marker is gone the ready result is recorded and the next call is a hit");
});

test("VR34 T-LAT: a refusal is never cached and a refusal never changes because of a receipt", () => {
  const fx = projectFixture();
  const t0 = recordingTime();
  assert.equal(fx.call(t0, { notReady: true }).exitCode, 2);
  assert.deepEqual(gateEntries(fx), [], "a non-ready result writes no entry");
  assert.equal(fx.call(t0 + MINUTE, { notReady: true }).exitCode, 2);
  assert.equal(fx.inspects, 2, "the inspection runs on every refused call");
  assert.equal(fx.call(t0 + 2 * MINUTE).exitCode, 0);
  assert.equal(gateEntries(fx).length, 1, "only the ready result is recorded");
  assert.equal(fx.call(t0 + 20 * MINUTE, { notReady: true }).exitCode, 2, "after the lifetime the full inspection decides, and it refuses");
  assert.equal(fx.inspects, 4, "two refused calls, the ready call, and the call after the lifetime each ran the inspection");
});

// ADR-0127 addendum 2026-12-02 item 4 (PO tile T-LAT): the one accepted widening. A change in an input the binding does not cover (git configuration,
// App-Server and permission readbacks) is seen only when the 15 minutes end; inside them a recorded READY result is reused although a fresh inspection
// would now refuse. Every bound input still forces the inspection (VR32), and nothing but a recorded ready result is ever reused.
test("VR36 T-LAT: within the lifetime a ready receipt answers although a fresh inspection would refuse (ADR-0127 addendum item 4: unbound inputs are covered by the lifetime only)", () => {
  const fx = projectFixture();
  const t0 = recordingTime();
  assert.equal(fx.call(t0).exitCode, 0);
  assert.equal(fx.call(t0 + 3 * MINUTE, { notReady: true }).exitCode, 0, "the receipt answers; the stand-in for an unbound change is not asked");
  assert.equal(fx.inspects, 1);
  assert.equal(fx.call(t0 + 15 * MINUTE + 1000, { notReady: true }).exitCode, 2, "the lifetime ended: the full inspection decides and refuses");
});

test("VR37 T-LAT: a private onboarding history over the bound binds nothing: the full inspection runs on every call and nothing is recorded", () => {
  const fx = projectFixture();
  for (let index = 0; index < 130; index += 1) fx.put(`.git/agent-pipeline/onboarding/tickets/t${index}.json`, "{}\n");
  sleep(20);
  const t0 = recordingTime();
  fx.call(t0);
  fx.call(t0 + MINUTE);
  assert.equal(fx.inspects, 2);
  assert.deepEqual(gateEntries(fx), []);
});
