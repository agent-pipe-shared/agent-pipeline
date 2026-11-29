// SPDX-License-Identifier: SUL-1.0
// C70 Q (X3): the synchronous spawn that never opens a stdin pipe. Measured under the Codex sandbox profile `:workspace`
// (network off; specs/sprint-alfred-epic/plans/c70/codex-sandbox-measurement-2026-11-28.md): spawnSync with the default stdin
// PIPE reports error.code EPERM although the child ran and exited 0 (execFileSync and execSync throw), and spawnSync with
// `input:` delivers the input but never closes stdin, so it hangs until its timeout. Stdin `ignore`, stdin from a file
// descriptor and async spawn all work. This module is the one place that picks the working route:
//   - no `input`: stdin is `ignore` (the child reads end of file at once);
//   - `input`: the bytes go into a private file (mode 0600, in a fresh 0700 directory under os.tmpdir()), the child gets the
//     read descriptor of that file as stdin, and the directory is removed as soon as the child has exited, also on error;
//   - `outputThroughFiles: true` (opt-in): stdout and stderr also go through files of that private directory. Measured in the
//     same sandbox: a Node program (`claude plugin list --json`) exits 0 but delivers 0 bytes on a stdout pipe, and all of its
//     output on a file; a native program (git) is unaffected. Only a caller that spawns a Node program needs it;
//   - an explicit `stdio` from the caller is passed through unchanged (that caller chose its own descriptors).
// The result keeps the spawnSync shape. It never treats an EPERM as success: stdin is closed instead. Node builtins only.
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const INPUT_FILE_PREFIX = "sync-process-";
const DEFAULT_MAX_BUFFER = 1024 * 1024; // spawnSync's own default

function inputBytes(input, encoding) {
  if (typeof input === "string") return Buffer.from(input, typeof encoding === "string" && encoding !== "buffer" ? encoding : "utf8");
  if (ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  return null;
}

function writeAll(fd, bytes) {
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
}

/** The shape spawnSync itself returns when the child could not be started. */
function startFailure(error) {
  return { error, status: null, signal: null, output: null, pid: 0, stdout: null, stderr: null };
}

function removeDir(dir) {
  if (dir !== null) rmSync(dir, { recursive: true, force: true });
}

/** A captured stream as spawnSync would deliver it: a Buffer, or a string when an `encoding` is given. Reports an overflow. */
function capturedStream(path, { encoding, maxBuffer }) {
  const bytes = readFileSync(path);
  const limit = typeof maxBuffer === "number" && maxBuffer >= 0 ? maxBuffer : DEFAULT_MAX_BUFFER;
  const overflow = bytes.length > limit;
  const kept = overflow ? bytes.subarray(0, limit) : bytes;
  return { value: typeof encoding === "string" && encoding !== "buffer" ? kept.toString(encoding) : kept, overflow };
}

/**
 * spawnSync with stdin closed. Same arguments and result shape as `child_process.spawnSync`; `input` (string, Buffer or
 * typed array) is delivered through the descriptor of a private temporary file instead of a pipe, and `outputThroughFiles:
 * true` returns stdout and stderr through private files as well. When a private file cannot be created the result is a
 * spawnSync-shaped start failure (`error`, `status: null`), never a throw.
 */
export function spawnSyncClosed(command, args = [], options = {}) {
  if (!Array.isArray(args)) { options = args ?? {}; args = []; }
  if (options.stdio !== undefined) return spawnSync(command, args, options);
  const { input, outputThroughFiles, ...rest } = options;
  const files = outputThroughFiles === true;
  if (input === undefined && !files) return spawnSync(command, args, { ...rest, stdio: ["ignore", "pipe", "pipe"] });
  const bytes = input === undefined ? null : inputBytes(input, rest.encoding);
  if (input !== undefined && bytes === null) return spawnSync(command, args, options); // not bytes: spawnSync rejects it with its own error
  let dir = null;
  const fds = [];
  let stdio;
  try {
    dir = mkdtempSync(join(tmpdir(), INPUT_FILE_PREFIX));
    if (bytes === null) {
      stdio = ["ignore"];
    } else {
      const writeFd = openSync(join(dir, "stdin"), "wx", 0o600);
      try { writeAll(writeFd, bytes); } finally { closeSync(writeFd); }
      fds.push(openSync(join(dir, "stdin"), "r"));
      stdio = [fds[0]];
    }
    for (const name of ["stdout", "stderr"]) {
      if (files) { fds.push(openSync(join(dir, name), "wx", 0o600)); stdio.push(fds[fds.length - 1]); } else stdio.push("pipe");
    }
  } catch (error) {
    for (const fd of fds) closeSync(fd);
    removeDir(dir);
    return startFailure(error);
  }
  try {
    const result = spawnSync(command, args, { ...rest, stdio });
    for (const fd of fds) closeSync(fd);
    fds.length = 0;
    if (!files) return result;
    const out = capturedStream(join(dir, "stdout"), rest);
    const err = capturedStream(join(dir, "stderr"), rest);
    const overflow = out.overflow || err.overflow;
    return {
      ...result,
      // spawnSync kills a child that overflows maxBuffer: report it the same way (status null, signal SIGTERM) so a caller that reads
      // only `.status` fails closed. The child was not killed early here; it has exited by the time its files are read.
      ...(overflow && !result.error ? { error: Object.assign(new Error(`spawnSync ${command} ENOBUFS`), { code: "ENOBUFS", errno: -105, syscall: `spawnSync ${command}` }), status: null, signal: "SIGTERM" } : {}),
      stdout: out.value,
      stderr: err.value,
      output: [null, out.value, err.value],
    };
  } finally {
    for (const fd of fds) closeSync(fd);
    removeDir(dir);
  }
}

/**
 * execFileSync with stdin closed: the same return value (stdout, a string with an `encoding`) and the same throw conditions
 * (start failure, timeout, signal, non-zero status; the message `Command failed: <command> <args>` followed by stderr).
 * Like execFileSync it forwards the child's stderr to this process unless the caller passed an explicit `stdio`.
 */
export function execFileSyncClosed(command, args = [], options = {}) {
  if (!Array.isArray(args)) { options = args ?? {}; args = []; }
  const result = spawnSyncClosed(command, args, options);
  if (options.stdio === undefined && result.stderr && result.stderr.length > 0) process.stderr.write(result.stderr);
  if (result.error) throw Object.assign(result.error, result);
  if (result.status !== 0) {
    const detail = result.stderr && result.stderr.length > 0 ? `\n${result.stderr.toString()}` : "";
    throw Object.assign(new Error(`Command failed: ${[command, ...args].join(" ")}${detail}`), result);
  }
  return result.stdout;
}
