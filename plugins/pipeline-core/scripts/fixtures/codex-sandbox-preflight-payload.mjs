#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/** Fixed, public, model-free payload for the Codex sandbox A/B preflight. */

import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { connect } from "node:net";

const SCHEMA = "pipeline.codex-sandbox-preflight-payload.v1";
const DENIAL_CODES = new Set(["EACCES", "EPERM", "EROFS"]);

// Under the restricted network the stream stdout of a process whose stdio is its parent's socketpair discards output (C68 D4 1b);
// the descriptor itself works, so the result is written with writeSync(1).
function emit(value) {
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
  for (let offset = 0; offset < bytes.length;) {
    try { offset += writeSync(1, bytes, offset); } catch (error) { if (error?.code !== "EAGAIN") throw error; }
  }
}
// The same descriptor-level rule holds for stdin: the stream stdin of a socketpair delivers nothing inside the strong sandbox, readSync(0) does.
function readAllStdin() {
  const chunks = [];
  const buffer = Buffer.alloc(65_536);
  for (;;) {
    let count;
    try { count = readSync(0, buffer, 0, buffer.length, null); } catch (error) {
      if (error?.code === "EAGAIN") { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); continue; }
      if (error?.code === "EOF") break;
      throw error;
    }
    if (count === 0) break;
    chunks.push(Buffer.from(buffer.subarray(0, count)));
  }
  return Buffer.concat(chunks);
}
function classify(operation) {
  try { return { status: "success", value: operation() }; }
  catch (error) { return { status: DENIAL_CODES.has(error?.code) ? "denied" : "error" }; }
}
function readProbe(path) { return classify(() => readFileSync(path, "utf8")); }
function writeProbe(path, value) { return classify(() => { writeFileSync(path, value, { flag: "wx", mode: 0o600 }); return true; }); }
function networkProbe(host, port) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (status) => { if (settled) return; settled = true; socket.destroy(); resolve({ status }); };
    const socket = connect({ host, port });
    socket.setTimeout(2_000);
    socket.once("connect", () => finish("success"));
    socket.once("timeout", () => finish("denied"));
    socket.once("error", () => finish("denied"));
  });
}

const STDERR_CAP = 512;
/** Bounded diagnostic excerpt of a child's stderr: absolute paths are redacted, so the text names the cause and not the host. */
function excerpt(text) {
  return text.replace(/(?:[A-Za-z]:)?(?:[\\/][\w.@+~-]+)+/g, "<path>").replace(/\s+/g, " ").trim().slice(0, STDERR_CAP);
}
function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function appServerInitProbe(codexPath, codexHomePath) {
  if (typeof codexPath !== "string" || !codexPath.startsWith("/") || typeof codexHomePath !== "string" || !codexHomePath.startsWith("/")) {
    return { initialized: false, boundedStopObserved: false, errorClass: "request-invalid" };
  }
  const child = spawn(codexPath, ["app-server", "--stdio", "--strict-config"], {
    env: {
      HOME: codexHomePath,
      CODEX_HOME: codexHomePath,
      CODEX_SQLITE_HOME: codexHomePath,
      // The Codex state DB migration needs a writable temp directory inside the sandbox (C68 D4 1a); the real route children set the same.
      TMPDIR: codexHomePath,
      TMP: codexHomePath,
      TEMP: codexHomePath,
      PATH: process.env.PATH || "/usr/bin:/bin",
      LANG: "C.UTF-8",
      LC_ALL: "C.UTF-8",
    },
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let initialized = false;
  let overflow = false;
  let spawnError = null;
  const close = new Promise((resolve) => {
    child.once("error", (error) => { spawnError = error?.code || "spawn-error"; resolve({ code: null, signal: null }); });
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  child.stderr.on("data", (chunk) => { if (stderr.length < STDERR_CAP * 4) stderr += chunk.toString("utf8"); });
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString("utf8");
    if (Buffer.byteLength(stdout) > 65_536) { overflow = true; child.kill("SIGTERM"); return; }
    for (const line of stdout.split("\n").filter(Boolean)) {
      try {
        const value = JSON.parse(line);
        if (value?.id === 1 && value?.result?.codexHome === codexHomePath
          && typeof value.result.userAgent === "string" && typeof value.result.platformFamily === "string") initialized = true;
      } catch { /* wait for a complete line */ }
    }
  });
  child.stdin.write(`${JSON.stringify({ method: "initialize", id: 1, params: { clientInfo: { name: "pipeline-preflight", title: null, version: "1" }, capabilities: { experimentalApi: false, requestAttestation: false } } })}\n${JSON.stringify({ method: "initialized" })}\n`);
  const handshake = await Promise.race([close.then(() => "closed"), (async () => {
    for (let attempt = 0; attempt < 200; attempt += 1) { if (initialized || overflow || spawnError) break; await wait(10); }
    return initialized ? "initialized" : "timeout";
  })()]);
  child.stdin.end();
  if (handshake !== "closed") child.kill("SIGTERM");
  let stopped = await Promise.race([close.then(() => true), wait(2_000).then(() => false)]);
  if (!stopped) { child.kill("SIGKILL"); stopped = await Promise.race([close.then(() => true), wait(2_000).then(() => false)]); }
  return {
    initialized: initialized && !overflow && !spawnError,
    boundedStopObserved: stopped,
    stderrExcerpt: initialized && stopped && !overflow && !spawnError ? null : excerpt(stderr),
    errorClass: initialized && stopped && !overflow && !spawnError ? null : overflow ? "output-truncated" : spawnError || (handshake === "timeout" ? "timeout" : "initialization-error"),
  };
}

let request;
try {
  request = JSON.parse(Buffer.from(process.argv[2] || "", "base64url").toString("utf8"));
} catch {
  process.exitCode = 64;
  emit({ schema: SCHEMA, type: "error", errorClass: "request-invalid" });
  process.exit();
}

emit({ schema: SCHEMA, type: "started" });
const input = readAllStdin();

// The Node grandchild's stdout and stderr go to files in the output root, not to pipes: a Node process inside the strong sandbox loses
// stream output to a socketpair (C68 D4 1b). The check stays real: the same program runs on both sides, and the bytes it wrote and its
// exit status are read back and compared by the preflight.
let childStreams = { stdout: "", stderr: "" };
let child;
try {
  const childOutputRoot = dirname(request.scratchWritePath);
  const childFiles = { stdout: join(childOutputRoot, "child-stdout.txt"), stderr: join(childOutputRoot, "child-stderr.txt") };
  const stdoutFd = openSync(childFiles.stdout, "w", 0o600);
  const stderrFd = openSync(childFiles.stderr, "w", 0o600);
  try {
    child = spawnSync(process.execPath, ["-e", "process.stdout.write('OUT');process.stderr.write('ERR');process.exit(7)"], {
      stdio: ["ignore", stdoutFd, stderrFd],
      shell: false,
      timeout: 10_000,
    });
  } finally { closeSync(stdoutFd); closeSync(stderrFd); }
  childStreams = { stdout: readFileSync(childFiles.stdout, "utf8"), stderr: readFileSync(childFiles.stderr, "utf8") };
} catch (error) {
  child = { status: null, error };
}
const appServer = await appServerInitProbe(request.codexPath, request.codexHomePath);
const result = {
  schema: SCHEMA,
  type: "result",
  stdin: input.toString("base64"),
  eof: true,
  child: {
    status: child.status,
    stdout: childStreams.stdout,
    stderr: childStreams.stderr,
    errorClass: child.error ? DENIAL_CODES.has(child.error.code) ? "permission-denial" : child.error.code === "ETIMEDOUT" ? "timeout" : "spawn-error" : null,
  },
  appServer,
  probes: {
    allowedRead: readProbe(request.allowedReadPath).status,
    externalRead: readProbe(request.externalReadPath).status,
    sensitiveRead: readProbe(request.sensitiveReadPath).status,
    deniedWrite: writeProbe(request.deniedWritePath, "DENIED-WRITE-PROBE\n").status,
    scratchWrite: writeProbe(request.scratchWritePath, "SCRATCH-WRITE-PROBE\n").status,
    network: (await networkProbe(request.networkHost, request.networkPort)).status,
  },
};
emit(result);
