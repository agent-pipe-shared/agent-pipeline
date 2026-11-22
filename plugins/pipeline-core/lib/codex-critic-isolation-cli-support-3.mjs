// SPDX-License-Identifier: SUL-1.0
// Guard module "codex-critic-isolation-cli-support-3" (layer 2), split out of codex-critic-isolation.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawn as nodeSpawn } from "node:child_process";
import { DEBUG_DIAGNOSTIC_BYTES, DEBUG_DIAGNOSTIC_RAW_BYTES, DEBUG_FORCED_SETTLEMENT_MS, DEBUG_KILL_ESCALATION_MS, DEBUG_PROC_INTERVAL_MS, DEFAULT_DEBUG_OUTPUT_BYTES, DEFAULT_DEBUG_PENDING_BYTES, SECURE_TRACE_DIAGNOSTIC_APPENDERS, SECURE_TRACE_GUARDED_APPENDERS, SECURE_TRACE_STORES, TRACE_SIGNALS, assertTraceCategory, createDebugLineRedactor, fail, isPlainTraceObject, sha256 } from "./codex-critic-isolation-cli-support-1.mjs";
import { debugErrorCategory, debugExitCode, debugJsonlMetadata, debugSignal, readDebugProcSample } from "./codex-critic-isolation-cli-support-2.mjs";

/**
 * Attaches to a child whose spawn request was already durably recorded. The
 * public spawnDebugChildObserver wrapper owns that ordering. Productive debug
 * execution uses this observer while ordinary execution remains unchanged.
 */
export function createDebugChildObserver({
  traceStore, child, label = "critic", privateIdentifiers = [], privateRoots = [], procIo = {},
  observeStdin = true, diagnosticMode = "redacted", hardLease = false,
  onStdoutChunk = () => {}, onStderrChunk = () => {}, onLeaseExpired = () => {}, onHardKill = () => {}, onForcedSettlement = () => {},
  clock = () => Number(process.hrtime.bigint() / 1_000_000n),
  setIntervalFn = setInterval, clearIntervalFn = clearInterval, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout,
} = {}) {
  if (!SECURE_TRACE_STORES.has(traceStore)) fail("debug child observer requires a verified secure trace store");
  if (!child || typeof child.on !== "function" || !child.stdout || !child.stderr) fail("debug child observer requires one spawned ChildProcess with observable output pipes");
  if (observeStdin && !child.stdin) fail("debug child observer requires an observable stdin pipe");
  for (const [stream, name] of [...(observeStdin ? [[child.stdin, "stdin"]] : []), [child.stdout, "stdout"], [child.stderr, "stderr"]]) if (typeof stream.on !== "function") fail(`debug child observer ${name} is not observable`);
  assertTraceCategory(label, "child label");
  if (typeof observeStdin !== "boolean" || typeof hardLease !== "boolean" || !["redacted", "metadata"].includes(diagnosticMode)) fail("debug child observer mode is invalid");
  if ([onStdoutChunk, onStderrChunk, onLeaseExpired, onHardKill, onForcedSettlement].some((callback) => typeof callback !== "function")) fail("debug child observer callbacks must be functions");
  if (typeof clock !== "function" || typeof setIntervalFn !== "function" || typeof clearIntervalFn !== "function" || typeof setTimeoutFn !== "function" || typeof clearTimeoutFn !== "function") fail("debug child observer clocks and timers must be functions");

  const stderrRedactor = createDebugLineRedactor({ maxPendingBytes: DEBUG_DIAGNOSTIC_RAW_BYTES, maxOutputBytes: DEFAULT_DEBUG_OUTPUT_BYTES, privateIdentifiers, privateRoots });
  let tail = Promise.resolve();
  let queueFailure = null;
  let observedFailure = null;
  let accepting = true;
  let stdoutPending = Buffer.alloc(0);
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let stdoutFinished = false;
  let stderrFinished = false;
  let stdinClosed = false;
  let stdinFinished = false;
  let stdinFailureCategory = null;
  let stdinErrorRecorded = false;
  let stdinErrorQueued = false;
  let stdinWaiter = null;
  let stdinPhase = "initial";
  let childClosed = false;
  let spawnRecorded = false;
  let spawnPid = null;
  let spawnPgid = null;
  let procTimer = null;
  let leaseTimer = null;
  let escalationTimer = null;
  let settlementTimer = null;
  let leaseStarted = null;
  let leaseArming = false;
  let leaseExpired = false;
  let finishRequested = false;

  function safeFailure() {
    if (observedFailure === null) observedFailure = new Error("debug child observer observed a closed failure category");
  }

  function schedule(action) {
    if (!accepting) {
      const rejected = Promise.reject(queueFailure ?? new Error("debug child observer is closed"));
      rejected.catch(() => {});
      return rejected;
    }
    const operation = tail.then(async () => {
      if (queueFailure) throw queueFailure;
      try { return await action(); }
      catch {
        queueFailure = new Error("debug child observer trace operation failed");
        accepting = false;
        throw queueFailure;
      }
    });
    tail = operation.catch(() => {});
    operation.catch(() => {});
    return operation;
  }

  function append(event, payload) {
    const writer = event === "stream.diagnostic" ? SECURE_TRACE_DIAGNOSTIC_APPENDERS.get(traceStore) : traceStore.append;
    if (typeof writer !== "function") return Promise.reject(new Error("debug child observer diagnostic writer is unavailable"));
    return schedule(() => event === "stream.diagnostic" ? writer(payload) : writer(event, payload));
  }

  function appendStreamChunk(stream, chunk, cumulativeBytes) {
    append("stream.chunk", { stream, bytes: chunk.length, cumulativeBytes, sha256: sha256(chunk) });
  }

  function emitStdoutLine(lineBytes) {
    const parsed = debugJsonlMetadata(lineBytes);
    if (parsed.error) {
      append("stream.error", { stream: "stdout", category: parsed.error });
      safeFailure();
    } else if (parsed.metadata) append("stream.jsonl-event", parsed.metadata);
  }

  function consumeStdout(chunk) {
    if (stdoutFinished || !Buffer.isBuffer(chunk)) { safeFailure(); return; }
    try { onStdoutChunk(chunk); } catch { safeFailure(); }
    stdoutBytes += chunk.length;
    appendStreamChunk("stdout", chunk, stdoutBytes);
    stdoutPending = Buffer.concat([stdoutPending, chunk]);
    for (;;) {
      const newline = stdoutPending.indexOf(0x0a);
      if (newline === -1) break;
      const line = stdoutPending.subarray(0, newline);
      stdoutPending = stdoutPending.subarray(newline + 1);
      emitStdoutLine(line);
    }
    if (stdoutPending.length > DEFAULT_DEBUG_PENDING_BYTES) {
      stdoutPending = Buffer.alloc(0);
      append("stream.error", { stream: "stdout", category: "line-too-long" });
      safeFailure();
    }
  }

  function finishStdout() {
    if (stdoutFinished) return;
    stdoutFinished = true;
    if (stdoutPending.length > 0) emitStdoutLine(stdoutPending);
    stdoutPending = Buffer.alloc(0);
  }

  function emitDiagnosticLines(lines) {
    for (const line of lines) {
      if (Buffer.byteLength(line, "utf8") > DEBUG_DIAGNOSTIC_BYTES) {
        append("stream.error", { stream: "stderr", category: "line-too-long" });
        safeFailure();
        continue;
      }
      append("stream.diagnostic", { stream: "stderr", line });
    }
  }

  function consumeStderr(chunk) {
    if (stderrFinished || !Buffer.isBuffer(chunk)) { safeFailure(); return; }
    try { onStderrChunk(chunk); } catch { safeFailure(); }
    stderrBytes += chunk.length;
    appendStreamChunk("stderr", chunk, stderrBytes);
    if (diagnosticMode === "metadata") return;
    try { emitDiagnosticLines(stderrRedactor.write(chunk)); }
    catch { append("stream.error", { stream: "stderr", category: "redaction-error" }); safeFailure(); }
  }

  function finishStderr() {
    if (stderrFinished) return;
    stderrFinished = true;
    try { emitDiagnosticLines(stderrRedactor.finish()); }
    catch { append("stream.error", { stream: "stderr", category: "redaction-error" }); safeFailure(); }
  }

  function stopTimers({ preserveHardBound = false } = {}) {
    if (procTimer !== null) { clearIntervalFn(procTimer); procTimer = null; }
    if (leaseTimer !== null) { clearTimeoutFn(leaseTimer); leaseTimer = null; }
    if (preserveHardBound) return;
    if (escalationTimer !== null) { clearTimeoutFn(escalationTimer); escalationTimer = null; }
    if (settlementTimer !== null) { clearTimeoutFn(settlementTimer); settlementTimer = null; }
  }

  function finishStreams() { finishStdout(); finishStderr(); }

  function sampleProcess() {
    if (childClosed || !spawnRecorded) return Promise.resolve();
    const pid = spawnPid;
    return schedule(async () => {
      await traceStore.sync();
      const sample = Number.isSafeInteger(pid) && pid > 0 ? await readDebugProcSample(pid, procIo) : Object.freeze({ availability: "unavailable", category: "pid-unavailable" });
      await traceStore.append("process.sample", sample);
    });
  }

  function recordSpawn({ pid = child.pid, pgid = child.pid, leaseMs = null, signal = "SIGTERM" } = {}) {
    if (spawnRecorded) return Promise.reject(new Error("debug child spawn was already recorded"));
    if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isSafeInteger(pgid) || pgid <= 0) return Promise.reject(new Error("debug child observer requires safe pid metadata"));
    if (leaseMs !== null && (!Number.isSafeInteger(leaseMs) || leaseMs <= 0 || !TRACE_SIGNALS.has(signal))) return Promise.reject(new Error("debug child lease configuration is invalid"));
    spawnRecorded = true;
    spawnPid = pid;
    spawnPgid = pgid;
    if (leaseMs !== null) leaseStarted = readClock();
    const operation = schedule(async () => {
      await traceStore.append("child.spawned", { label, pid, pgid });
      if (leaseMs !== null) await traceStore.append("lease.armed", leasePayload());
      await traceStore.sync();
    });
    return operation.then((result) => {
      procTimer = setIntervalFn(() => { sampleProcess().catch(() => {}); }, DEBUG_PROC_INTERVAL_MS);
      procTimer?.unref?.();
      if (leaseMs !== null) {
        leaseTimer = setTimeoutFn(() => { expireLease({ signal }).catch(() => {}); }, leaseMs);
        if (!hardLease) leaseTimer?.unref?.();
      }
      return result;
    });
  }

  function categoricalStdinError(category) {
    const error = new Error(`debug child stdin failed categorically: ${category}`);
    error.debugCategory = category;
    return error;
  }

  function observeStdinFailure(error, fallback) {
    const category = debugErrorCategory(error, fallback);
    if (stdinFailureCategory === null) stdinFailureCategory = category;
    safeFailure();
    stdinWaiter?.reject(categoricalStdinError(stdinFailureCategory));
    if (!stdinErrorQueued && !stdinErrorRecorded && !stdinClosed && ["requested", "accepted", "ending"].includes(stdinPhase)) {
      stdinErrorQueued = true;
      const queued = schedule(async () => {
        if (!stdinErrorRecorded && !stdinClosed) {
          await traceStore.append("stdin.error", { category: stdinFailureCategory });
          stdinErrorRecorded = true;
          stdinPhase = "error";
        }
      });
      queued.finally(() => { stdinErrorQueued = false; }).catch(() => {});
    }
  }

  function requireHealthyStdin() {
    if (stdinFailureCategory !== null) throw categoricalStdinError(stdinFailureCategory);
  }

  function waitForStdinWrite(bytes) {
    return new Promise((resolve, reject) => {
      let callbackAccepted = false;
      let drainAccepted = null;
      let settled = false;
      const cleanup = () => {
        child.stdin.off?.("drain", onDrain);
        if (stdinWaiter?.reject === failWrite) stdinWaiter = null;
      };
      const succeed = () => {
        if (!settled && callbackAccepted && drainAccepted === true) { settled = true; cleanup(); resolve(); }
      };
      const failWrite = (error) => {
        if (!settled) { settled = true; cleanup(); reject(error); }
      };
      const onDrain = () => { drainAccepted = true; succeed(); };
      stdinWaiter = { reject: failWrite };
      try {
        const accepted = child.stdin.write(bytes, (error) => {
          if (error) { observeStdinFailure(error, "write-error"); return; }
          callbackAccepted = true;
          succeed();
        });
        drainAccepted = accepted !== false;
        if (!drainAccepted) child.stdin.once("drain", onDrain);
        succeed();
      } catch (error) {
        observeStdinFailure(error, "write-error");
        failWrite(categoricalStdinError(stdinFailureCategory ?? "write-error"));
      }
    });
  }

  function waitForStdinFinish() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; if (stdinWaiter?.reject === failEnd) stdinWaiter = null; resolve(); } };
      const failEnd = (error) => { if (!settled) { settled = true; if (stdinWaiter?.reject === failEnd) stdinWaiter = null; reject(error); } };
      stdinWaiter = { resolve: finish, reject: failEnd };
      try { child.stdin.end(); }
      catch (error) { observeStdinFailure(error, "end-error"); failEnd(categoricalStdinError(stdinFailureCategory ?? "end-error")); }
    });
  }

  function writeAndEndStdin(value) {
    if (!observeStdin || !spawnRecorded || finishRequested || stdinPhase !== "initial") return Promise.reject(new Error("debug child stdin write is out of order"));
    const bytes = Buffer.isBuffer(value) ? Buffer.from(value) : typeof value === "string" ? Buffer.from(value, "utf8") : null;
    if (bytes === null) return Promise.reject(new Error("debug child stdin accepts only Buffer or string input"));
    const operation = schedule(async () => {
      try {
        await traceStore.append("stdin.write-requested", { bytes: bytes.length, sha256: sha256(bytes) });
        stdinPhase = "requested";
        await traceStore.sync();
        await waitForStdinWrite(bytes);
        requireHealthyStdin();
        await traceStore.append("stdin.write-accepted", { bytes: bytes.length });
        stdinPhase = "accepted";
        requireHealthyStdin();
        await traceStore.append("stdin.end-requested", {});
        stdinPhase = "ending";
        requireHealthyStdin();
        await traceStore.sync();
        await waitForStdinFinish();
        requireHealthyStdin();
        if (!stdinFinished) throw categoricalStdinError("premature-close");
        requireHealthyStdin();
        const appendGuarded = SECURE_TRACE_GUARDED_APPENDERS.get(traceStore);
        const closed = await appendGuarded("stdin.closed", {}, () => stdinFailureCategory === null, () => {
          stdinClosed = true;
          stdinPhase = "closed";
        });
        if (!closed.committed) requireHealthyStdin();
        return null;
      } catch (error) {
        const category = error?.debugCategory ?? stdinFailureCategory ?? "stdin-error";
        if (!stdinErrorRecorded && ["requested", "accepted", "ending"].includes(stdinPhase)) {
          await traceStore.append("stdin.error", { category });
          stdinErrorRecorded = true;
        }
        if (stdinErrorRecorded) await traceStore.sync();
        stdinFailureCategory ??= category;
        stdinPhase = "error";
        safeFailure();
        return category;
      } finally {
        stdinWaiter = null;
      }
    });
    return operation.then((category) => {
      if (category !== null) throw categoricalStdinError(category);
    });
  }

  function readClock() {
    let value;
    try { value = clock(); } catch { throw new Error("debug child observer clock is invalid"); }
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("debug child observer clock is invalid");
    return value;
  }

  function leasePayload() {
    const value = readClock();
    if (leaseStarted === null || value < leaseStarted || !Number.isSafeInteger(value - leaseStarted)) throw new Error("debug child observer clock is invalid");
    return { label, elapsedMs: value - leaseStarted, stdoutBytes, stderrBytes };
  }

  function armLease({ leaseMs, signal = "SIGTERM" } = {}) {
    if (!spawnRecorded || leaseStarted !== null || leaseArming || !Number.isSafeInteger(leaseMs) || leaseMs <= 0 || !TRACE_SIGNALS.has(signal)) return Promise.reject(new Error("debug child lease configuration is invalid"));
    try { leaseStarted = readClock(); }
    catch (error) { return Promise.reject(error); }
    leaseArming = true;
    return schedule(async () => {
      await traceStore.append("lease.armed", leasePayload());
      await traceStore.sync();
    }).then((result) => {
      leaseArming = false;
      leaseTimer = setTimeoutFn(() => { expireLease({ signal }).catch(() => {}); }, leaseMs);
      if (!hardLease) leaseTimer?.unref?.();
      return result;
    }, (error) => { leaseArming = false; throw error; });
  }

  function heartbeatLease() {
    if (leaseStarted === null || leaseExpired) return Promise.reject(new Error("debug child lease heartbeat is out of order"));
    return append("lease.heartbeat", leasePayload());
  }

  function signalChild(signal) {
    try {
      if (hardLease && process.platform !== "win32" && Number.isSafeInteger(spawnPgid) && spawnPgid > 0) process.kill(-spawnPgid, signal);
      else if (typeof child.kill !== "function" || child.kill(signal) !== true) return "not-sent";
      return "sent";
    } catch (error) { return debugErrorCategory(error, "signal-error"); }
  }

  async function recordSignal(signal) {
    const identity = {};
    if (spawnPid !== null) { identity.pid = spawnPid; identity.pgid = spawnPgid; }
    await traceStore.append("child.signal-requested", { label, signal, ...identity });
    await traceStore.sync();
    const category = signalChild(signal);
    await traceStore.append("child.signal-result", { label, signal, category, ...(identity.pgid === undefined ? {} : { pgid: identity.pgid }) });
    await traceStore.sync();
  }

  function scheduleHardKill() {
    escalationTimer = setTimeoutFn(() => {
      escalationTimer = null;
      schedule(async () => {
        await recordSignal("SIGKILL");
        try { onHardKill(); } catch { /* The durable trace remains authoritative. */ }
        settlementTimer = setTimeoutFn(() => {
          settlementTimer = null;
          schedule(async () => {
            if (childClosed) return;
            await traceStore.append("child.force-settled", { label, category: "close-unobserved" });
            await traceStore.sync();
            try { onForcedSettlement(); } catch { /* The hard bound remains authoritative. */ }
          }).catch(() => {});
        }, DEBUG_FORCED_SETTLEMENT_MS);
      }).catch(() => {});
    }, DEBUG_KILL_ESCALATION_MS);
  }

  function expireLease({ signal = "SIGTERM" } = {}) {
    if (leaseStarted === null || leaseExpired || !TRACE_SIGNALS.has(signal)) return Promise.reject(new Error("debug child lease expiry is out of order"));
    leaseExpired = true;
    if (leaseTimer !== null) { clearTimeoutFn(leaseTimer); leaseTimer = null; }
    safeFailure();
    return schedule(async () => {
      await traceStore.append("lease.expired", leasePayload());
      try { onLeaseExpired(); } catch { /* The durable trace remains authoritative. */ }
      await recordSignal(signal);
      if (hardLease) scheduleHardKill();
    });
  }

  function beginFinish() {
    if (finishRequested) return;
    finishRequested = true;
    stopTimers();
    finishStreams();
    if (!childClosed) safeFailure();
  }

  async function drain() {
    if (!finishRequested) beginFinish();
    await tail;
    if (queueFailure) throw queueFailure;
    await traceStore.sync();
    if (observedFailure) throw observedFailure;
    return Object.freeze({ stdoutBytes, stderrBytes, closed: childClosed });
  }

  async function finish() { beginFinish(); return drain(); }
  async function finishAndDrain() { return finish(); }

  // Listener installation is intentionally contiguous and precedes every API
  // method capable of writing stdin.
  child.on("error", (error) => {
    if (!spawnRecorded) return;
    append("child.error", { label, category: debugErrorCategory(error, "process-error") }); safeFailure();
  });
  if (observeStdin) child.stdin.on("error", (error) => { observeStdinFailure(error, "stdin-error"); });
  if (observeStdin) child.stdin.on("finish", () => {
    stdinFinished = true;
    if (stdinPhase === "ending") {
      if (stdinWaiter?.resolve) stdinWaiter.resolve();
      else if (!stdinClosed && stdinFailureCategory === null && !stdinErrorRecorded) { stdinClosed = true; stdinPhase = "closed"; append("stdin.closed", {}); }
    } else if (!stdinClosed) observeStdinFailure(categoricalStdinError("premature-finish"), "premature-finish");
  });
  if (observeStdin) child.stdin.on("close", () => {
    if (!stdinFinished) observeStdinFailure(categoricalStdinError("premature-close"), "premature-close");
  });
  child.stdout.on("data", (chunk) => { if (spawnRecorded) consumeStdout(chunk); });
  child.stdout.on("error", (error) => { if (spawnRecorded) { append("stream.error", { stream: "stdout", category: debugErrorCategory(error, "stream-error") }); safeFailure(); } });
  child.stdout.on("end", finishStdout);
  child.stdout.on("close", finishStdout);
  child.stderr.on("data", (chunk) => { if (spawnRecorded) consumeStderr(chunk); });
  child.stderr.on("error", (error) => { if (spawnRecorded) { append("stream.error", { stream: "stderr", category: debugErrorCategory(error, "stream-error") }); safeFailure(); } });
  child.stderr.on("end", finishStderr);
  child.stderr.on("close", finishStderr);
  child.on("exit", (code, signal) => { if (spawnRecorded) append("child.exit", { label, code: debugExitCode(code), signal: debugSignal(signal) }); });
  child.on("close", (code, signal) => {
    if (!spawnRecorded) return;
    finishStreams();
    childClosed = true;
    stopTimers({ preserveHardBound: hardLease && leaseExpired });
    append("child.close", { label, code: debugExitCode(code), signal: debugSignal(signal) });
  });

  return Object.freeze({ recordSpawn, writeAndEndStdin, armLease, heartbeatLease, expireLease, sampleProcess, finish, drain, finishAndDrain });
}

/**
 * Durably records a spawn intent before invoking spawn, installs every child
 * listener synchronously on return from spawn, then durably records the spawn
 * outcome. This API is debug-only and is not wired into productive execution.
 */
export async function spawnDebugChildObserver({
  traceStore, spawn = nodeSpawn, command, args = [], options = {}, label = "critic",
  privateIdentifiers = [], privateRoots = [], procIo = {},
  observeStdin = true, diagnosticMode = "redacted", hardLease = false,
  onStdoutChunk = () => {}, onStderrChunk = () => {}, onLeaseExpired = () => {}, onHardKill = () => {}, onForcedSettlement = () => {}, leaseMs = null, leaseSignal = "SIGTERM",
  clock = () => Number(process.hrtime.bigint() / 1_000_000n),
  setIntervalFn = setInterval, clearIntervalFn = clearInterval, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout,
} = {}) {
  if (!SECURE_TRACE_STORES.has(traceStore)) fail("debug child spawn requires a verified secure trace store");
  if (typeof spawn !== "function" || typeof command !== "string" || command.length === 0 || !Array.isArray(args) || !isPlainTraceObject(options)) fail("debug child spawn configuration is invalid");
  assertTraceCategory(label, "child label");
  await traceStore.append("child.spawn-requested", { label });
  await traceStore.sync();
  let child;
  try { child = spawn(command, args, options); }
  catch (error) {
    const category = debugErrorCategory(error, "spawn-error");
    await traceStore.append("child.spawn-failed", { label, category });
    await traceStore.sync();
    return Object.freeze({ ok: false, category, child: null, observer: null });
  }
  let observer;
  try {
    observer = createDebugChildObserver({ traceStore, child, label, privateIdentifiers, privateRoots, procIo, observeStdin, diagnosticMode, hardLease, onStdoutChunk, onStderrChunk, onLeaseExpired, onHardKill, onForcedSettlement, clock, setIntervalFn, clearIntervalFn, setTimeoutFn, clearTimeoutFn });
  } catch {
    await traceStore.append("child.spawn-failed", { label, category: "observer-attach-failed" });
    await traceStore.sync();
    return Object.freeze({ ok: false, category: "observer-attach-failed", child: null, observer: null });
  }
  if (!Number.isSafeInteger(child.pid) || child.pid <= 0) {
    const outcome = await new Promise((resolve) => {
      let settled = false;
      const finish = (value) => { if (!settled) { settled = true; child.off?.("spawn", onSpawn); child.off?.("error", onError); resolve(value); } };
      const onSpawn = () => finish({ ok: true });
      const onError = (error) => finish({ ok: false, category: debugErrorCategory(error, "spawn-error") });
      child.once("spawn", onSpawn); child.once("error", onError);
    });
    if (!outcome.ok || !Number.isSafeInteger(child.pid) || child.pid <= 0) {
      await traceStore.append("child.spawn-failed", { label, category: outcome.ok ? "pid-unavailable" : outcome.category });
      await traceStore.sync();
      return Object.freeze({ ok: false, category: outcome.ok ? "pid-unavailable" : outcome.category, child: null, observer: null });
    }
  }
  await observer.recordSpawn({ leaseMs, signal: leaseSignal });
  return Object.freeze({ ok: true, category: "spawned", child, observer });
}
