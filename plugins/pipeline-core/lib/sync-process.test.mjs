// SPDX-License-Identifier: SUL-1.0
// C70 Q (X3): the synchronous spawn helper that closes stdin. Under the Codex sandbox profile `:workspace` (network off) a
// spawnSync with a stdin PIPE reports EPERM although the child ran, and with `input:` it never closes stdin. These cases run
// OUTSIDE the sandbox (the replay in scripts/codex-sandbox-replay.mjs is the in-sandbox check) and pin the helper's contract:
// stdin is never a pipe, input travels through a private 0600 file that is removed after the child exits (also on error), the
// result keeps the spawnSync shape, and a caller that passes an explicit `stdio` keeps it.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { closedProbeEnv, runProbe } from "./tool-identity-core.mjs";
import { execFileSyncClosed, spawnSyncClosed } from "./sync-process.mjs";

const NODE = process.execPath;
const POSIX = process.platform !== "win32";
const run = (code, options) => spawnSyncClosed(NODE, ["-e", code], { encoding: "utf8", timeout: 20_000, ...options });
// Child that describes its own stdin: kind of descriptor 0, mode bits, the bytes it reads, and the helper dirs visible in TMPDIR.
const DESCRIBE_STDIN = [
  "const fs = require('node:fs'); const path = require('node:path');",
  "const st = fs.fstatSync(0);",
  "let data = ''; try { data = fs.readFileSync(0, 'utf8'); } catch (e) { data = 'ERR:' + e.code; }",
  "const dirs = fs.readdirSync(process.env.TMPDIR).filter((n) => n.startsWith('sync-process-'));",
  "const dirMode = dirs.length === 1 ? (fs.statSync(path.join(process.env.TMPDIR, dirs[0])).mode & 0o777) : null;",
  "process.stdout.write(JSON.stringify({ file: st.isFile(), fifo: st.isFIFO(), socket: st.isSocket(), char: st.isCharacterDevice(), mode: st.mode & 0o777, data, dirs: dirs.length, dirMode }));",
].join(" ");

describe("sync-process helper", () => {
  let sandboxTmp;
  let previousTmpdir;
  beforeEach(() => {
    previousTmpdir = process.env.TMPDIR;
    sandboxTmp = mkdtempSync(join(tmpdir(), "sync-process-test-"));
    process.env.TMPDIR = sandboxTmp;
  });
  afterEach(() => {
    if (previousTmpdir === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previousTmpdir;
    rmSync(sandboxTmp, { recursive: true, force: true });
  });
  const leftovers = () => readdirSync(sandboxTmp);

  test("SP-1: stdin defaults to ignore: the child reads end of file at once and never sees a pipe", { skip: !POSIX }, () => {
    const result = run(DESCRIBE_STDIN);
    assert.equal(result.status, 0);
    const seen = JSON.parse(result.stdout);
    assert.equal(seen.data, "");
    assert.equal(seen.fifo, false);
    assert.equal(seen.socket, false);
    assert.equal(seen.char, true);
    assert.equal(seen.dirs, 0);
    assert.deepEqual(leftovers(), []);
  });

  test("SP-2: the result keeps the spawnSync shape for a successful child", () => {
    const result = run("process.stdout.write('out'); process.stderr.write('err')");
    assert.equal(result.status, 0);
    assert.equal(result.signal, null);
    assert.equal(result.error, undefined);
    assert.equal(result.stdout, "out");
    assert.equal(result.stderr, "err");
    assert.equal(typeof result.pid, "number");
    assert.ok(Array.isArray(result.output));
    assert.equal(result.output.length, 3);
    assert.equal(result.output[0], null);
  });

  test("SP-3: a failing child reports its status and stderr, and an absent binary reports error.code", () => {
    const failing = run("process.stderr.write('boom'); process.exit(3)");
    assert.equal(failing.status, 3);
    assert.equal(failing.stderr, "boom");
    assert.equal(failing.error, undefined);
    const absent = spawnSyncClosed("pipeline-no-such-binary-c70q", [], { encoding: "utf8" });
    assert.equal(absent.error?.code, "ENOENT");
    assert.equal(absent.status, null);
  });

  test("SP-4: input is delivered through the descriptor of a private 0600 file in a fresh 0700 directory, never a pipe", { skip: !POSIX }, () => {
    const result = run(DESCRIBE_STDIN, { input: "hello input" });
    assert.equal(result.status, 0);
    const seen = JSON.parse(result.stdout);
    assert.equal(seen.data, "hello input");
    assert.equal(seen.file, true);
    assert.equal(seen.fifo, false);
    assert.equal(seen.socket, false);
    assert.equal(seen.mode, 0o600);
    assert.equal(seen.dirs, 1);
    assert.equal(seen.dirMode, 0o700);
  });

  test("SP-5: the input file and its directory are gone right after the child exits", () => {
    const result = run("process.stdin.resume(); require('node:fs').readFileSync(0)", { input: "payload" });
    assert.equal(result.status, 0);
    assert.deepEqual(leftovers(), []);
  });

  test("SP-6: the input file is removed also when the child fails, the binary is absent or the child times out", () => {
    assert.equal(run("require('node:fs').readFileSync(0); process.exit(4)", { input: "x" }).status, 4);
    assert.deepEqual(leftovers(), []);
    const absent = spawnSyncClosed("pipeline-no-such-binary-c70q", [], { input: "x", encoding: "utf8" });
    assert.equal(absent.error?.code, "ENOENT");
    assert.deepEqual(leftovers(), []);
    const slow = run("setTimeout(() => {}, 30000)", { input: "x", timeout: 400 });
    assert.equal(slow.error?.code, "ETIMEDOUT");
    assert.deepEqual(leftovers(), []);
  });

  test("SP-7: a Buffer and an empty string are delivered unchanged", () => {
    const echo = "process.stdout.write(require('node:fs').readFileSync(0))";
    assert.equal(run(echo, { input: Buffer.from([0x61, 0xc3, 0xa9, 0x62]) }).stdout, "aéb");
    assert.equal(run(echo, { input: "" }).stdout, "");
    assert.deepEqual(leftovers(), []);
  });

  test("SP-8: a stdin that does not close cannot hang the call: a child that reads to end of file returns", () => {
    const started = Date.now();
    const result = run("process.stdin.on('end', () => process.stdout.write('eof')); process.stdin.resume()", { input: "abc", timeout: 15_000 });
    assert.equal(result.stdout, "eof");
    assert.ok(Date.now() - started < 10_000);
  });

  test("SP-9: an explicit stdio is passed through unchanged and the helper creates no input file", { skip: !POSIX }, () => {
    const piped = run(DESCRIBE_STDIN, { stdio: ["pipe", "pipe", "pipe"], input: "via pipe" });
    const seen = JSON.parse(piped.stdout);
    assert.equal(seen.data, "via pipe");
    assert.equal(seen.file, false);
    assert.equal(seen.dirs, 0);
    const ignored = run(DESCRIBE_STDIN, { stdio: ["ignore", "pipe", "ignore"] });
    assert.equal(JSON.parse(ignored.stdout).char, true);
    assert.equal(ignored.stderr, null);
    assert.deepEqual(leftovers(), []);
  });

  test("SP-10: when the private input file cannot be created the result is a spawnSync-shaped error, not a throw", () => {
    process.env.TMPDIR = join(sandboxTmp, "absent-parent");
    const result = run("process.exit(0)", { input: "x" });
    assert.ok(result.error instanceof Error);
    assert.equal(result.error.code, "ENOENT");
    assert.equal(result.status, null);
    assert.equal(result.signal, null);
    assert.equal(result.stdout, null);
    assert.throws(() => execFileSyncClosed(NODE, ["-e", "process.exit(0)"], { input: "x" }), { code: "ENOENT" });
  });

  test("SP-13: outputThroughFiles gives the child files, not pipes, for stdout and stderr and still returns the spawnSync shape", { skip: !POSIX }, () => {
    const code = "const fs = require('node:fs'); process.stdout.write(JSON.stringify({ out: fs.fstatSync(1).isFile(), err: fs.fstatSync(2).isFile(), inChar: fs.fstatSync(0).isCharacterDevice() })); process.stderr.write('e!')";
    const text = run(code, { outputThroughFiles: true });
    assert.equal(text.status, 0);
    assert.deepEqual(JSON.parse(text.stdout), { out: true, err: true, inChar: true });
    assert.equal(text.stderr, "e!");
    assert.deepEqual(text.output, [null, text.stdout, "e!"]);
    const raw = spawnSyncClosed(NODE, ["-e", "process.stdout.write('buf')"], { outputThroughFiles: true, timeout: 20_000 });
    assert.ok(Buffer.isBuffer(raw.stdout));
    assert.equal(raw.stdout.toString("utf8"), "buf");
    const withInput = run("const fs = require('node:fs'); process.stdout.write(fs.readFileSync(0, 'utf8') + String(fs.fstatSync(1).isFile()))", { outputThroughFiles: true, input: "in:" });
    assert.equal(withInput.stdout, "in:true");
    assert.deepEqual(leftovers(), []);
  });

  test("SP-14: outputThroughFiles keeps the exit status, the start failure and the maxBuffer limit of spawnSync, and removes its files", () => {
    const failing = run("process.stderr.write('boom'); process.exit(7)", { outputThroughFiles: true });
    assert.equal(failing.status, 7);
    assert.equal(failing.stderr, "boom");
    assert.equal(spawnSyncClosed("pipeline-no-such-binary-c70q", [], { outputThroughFiles: true }).error?.code, "ENOENT");
    const flood = run("process.stdout.write('x'.repeat(5000))", { outputThroughFiles: true, maxBuffer: 1000 });
    assert.equal(flood.error?.code, "ENOBUFS");
    assert.equal(flood.status, null);
    assert.equal(flood.signal, "SIGTERM");
    assert.equal(flood.stdout.length, 1000);
    assert.deepEqual(leftovers(), []);
    process.env.TMPDIR = join(sandboxTmp, "absent-parent");
    const unwritable = run("process.exit(0)", { outputThroughFiles: true });
    assert.equal(unwritable.error?.code, "ENOENT");
    assert.equal(unwritable.status, null);
  });

  test("SP-15: the tool probe (runProbe) runs its child through the helper: stdin is closed, not a pipe", { skip: !POSIX }, () => {
    const probed = runProbe(NODE, ["-e", DESCRIBE_STDIN], { cwd: sandboxTmp, tempDir: sandboxTmp });
    assert.equal(probed.ok, true);
    const seen = JSON.parse(probed.stdout);
    assert.equal(seen.char, true);
    assert.equal(seen.fifo, false);
    assert.equal(seen.socket, false);
    assert.equal(seen.data, "");
  });

  test("SP-16: the closed probe environment turns the semgrep version check off, and a caller cannot override it", () => {
    assert.equal(closedProbeEnv(sandboxTmp).SEMGREP_ENABLE_VERSION_CHECK, "0");
    assert.throws(() => closedProbeEnv(sandboxTmp, { SEMGREP_ENABLE_VERSION_CHECK: "1" }), /unsupported probe environment/u);
  });

  test("SP-11: execFileSyncClosed returns stdout (string with an encoding, Buffer without) and closes stdin", { skip: !POSIX }, () => {
    const text = execFileSyncClosed(NODE, ["-e", DESCRIBE_STDIN], { encoding: "utf8", timeout: 20_000 });
    assert.equal(JSON.parse(text).data, "");
    const raw = execFileSyncClosed(NODE, ["-e", "process.stdout.write('buf')"], { timeout: 20_000 });
    assert.ok(Buffer.isBuffer(raw));
    assert.equal(raw.toString("utf8"), "buf");
    const fed = execFileSyncClosed(NODE, ["-e", DESCRIBE_STDIN], { encoding: "utf8", input: "fed", timeout: 20_000 });
    assert.equal(JSON.parse(fed).data, "fed");
    assert.deepEqual(leftovers(), []);
  });

  test("SP-12: execFileSyncClosed throws exactly where execFileSync would: non-zero status, signal, absent binary, timeout", () => {
    assert.throws(
      () => execFileSyncClosed(NODE, ["-e", "process.stderr.write('bad news'); process.exit(5)"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
      (error) => error.status === 5 && String(error.stderr) === "bad news" && /Command failed: .*bad news/su.test(error.message),
    );
    assert.throws(() => execFileSyncClosed("pipeline-no-such-binary-c70q", [], { encoding: "utf8" }), { code: "ENOENT" });
    assert.throws(() => execFileSyncClosed(NODE, ["-e", "setTimeout(() => {}, 30000)"], { timeout: 300 }), { code: "ETIMEDOUT" });
    assert.throws(() => execFileSyncClosed(NODE, ["-e", "process.kill(process.pid, 'SIGKILL')"], { timeout: 20_000 }), (error) => error.signal === "SIGKILL");
    assert.deepEqual(leftovers(), []);
  });
});
