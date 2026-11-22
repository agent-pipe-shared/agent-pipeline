// SPDX-License-Identifier: SUL-1.0
// Guard module "codex-critic-isolation-cli-support-2" (layer 1), split out of codex-critic-isolation.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { constants } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TextDecoder } from "node:util";
import { BROAD_READ_ROOTS, CODEX_CRITIC_POLICY, DEFAULT_TRACE_BYTES, DEFAULT_TRACE_EVENTS, SAFE_PROFILE_ID, SECURE_TRACE_DIAGNOSTIC_APPENDERS, SECURE_TRACE_GUARDED_APPENDERS, SECURE_TRACE_STORES, TRACE_ITEM_STATUSES, TRACE_ITEM_TYPES, TRACE_JSONL_TYPES, TRACE_MONOTONIC_NS, TRACE_PROCESS_STATES, TRACE_SIGNALS, applyTraceTransition, assertAbsolute, assertDebugPrivateValues, assertTraceKeys, assertTraceSafeInteger, assertTraceSha256, canonical, canonicalTraceRoot, createTraceReplayState, fail, normalizedPath, pathsOverlap, sameTraceFinalizedIdentity, sha256, tomlString, traceFinalizedIdentity, traceIo, validateTracePayload, validateTraceStat } from "./codex-critic-isolation-cli-support-1.mjs";

async function assertTraceParents(tracePath, io) {
  const parent = path.dirname(tracePath);
  const parsed = path.parse(parent);
  let current = parsed.root;
  const relative = parent.slice(parsed.root.length);
  for (const component of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    const info = await io.lstat(current);
    if (info.isSymbolicLink()) fail("trace parent contains a symbolic link");
    if (!info.isDirectory()) fail("trace parent component is not a directory");
  }
}

function traceInside(candidate, root) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

async function validateTraceLocation({ tracePath, repoRoot, fixtureRoot, forbiddenRoots = [], target, io }) {
  assertAbsolute(tracePath, "tracePath");
  if (path.resolve(tracePath) !== tracePath) fail("tracePath must be canonical and normalized");
  const tempRoot = await io.realpath(os.tmpdir());
  if (!traceInside(tracePath, tempRoot) || tracePath === tempRoot) fail("tracePath must be below the canonical OS temp directory");
  await assertTraceParents(tracePath, io);
  if (!Array.isArray(forbiddenRoots) || forbiddenRoots.length > 64) fail("forbiddenRoots must be a bounded array");
  const exclusions = [[repoRoot, "repoRoot"], [fixtureRoot, "fixtureRoot"], ...forbiddenRoots.map((value, index) => [value, `forbiddenRoots[${index}]`])];
  const seen = new Set();
  for (const [value, label] of exclusions) {
    if (value === undefined || value === null) continue;
    const excluded = await canonicalTraceRoot(value, label, io);
    if (seen.has(excluded)) continue;
    seen.add(excluded);
    if (traceInside(tracePath, excluded)) fail(`tracePath must be outside ${label}`);
  }
  try {
    const info = await io.lstat(tracePath);
    if (info.isSymbolicLink()) fail("trace target cannot be a symbolic link");
    if (target === "absent") fail("trace target must be absent");
    if (!info.isFile()) fail("trace target is not a regular file");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    if (target === "present") fail("trace target is missing");
  }
}

function traceWallTime(now) {
  const value = now();
  const text = value instanceof Date ? value.toISOString() : value;
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(text) || new Date(text).toISOString() !== text) fail("trace wall time is invalid");
  return text;
}

function traceMonotonicTime(monotonicNow, previous) {
  let value;
  try { value = BigInt(monotonicNow()); }
  catch (error) { throw new Error("trace monotonic clock is invalid", { cause: error }); }
  if (value < 0n || (previous !== null && value < previous)) fail("trace monotonic clock moved backwards");
  return value;
}

function traceRecordWithoutHash({ seq, wallTime, monotonicNs, event, payload, previousSha256 }) {
  return { seq, wall_time: wallTime, monotonic_ns: monotonicNs.toString(), event, payload, previous_sha256: previousSha256 };
}

function traceRecord(fields) {
  const withoutHash = traceRecordWithoutHash(fields);
  return { ...withoutHash, record_sha256: sha256(JSON.stringify(withoutHash)) };
}

function traceLine(record) { return Buffer.from(`${JSON.stringify(record)}\n`, "utf8"); }

async function writeTraceBuffer(handle, buffer, position) {
  let offset = 0;
  while (offset < buffer.length) {
    const result = await handle.write(buffer, offset, buffer.length - offset, position + offset);
    if (!Number.isSafeInteger(result?.bytesWritten) || result.bytesWritten <= 0 || result.bytesWritten > buffer.length - offset) fail("trace write returned an invalid byte count");
    offset += result.bytesWritten;
  }
}

async function readBoundedTrace(handle, maxBytes) {
  const parts = [];
  let position = 0;
  while (position <= maxBytes) {
    const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1 - position));
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, position);
    if (!Number.isSafeInteger(bytesRead) || bytesRead < 0 || bytesRead > chunk.length) fail("trace read returned an invalid byte count");
    if (bytesRead === 0) break;
    parts.push(chunk.subarray(0, bytesRead));
    position += bytesRead;
  }
  if (position > maxBytes) fail("trace byte bound exceeded");
  return Buffer.concat(parts, position);
}

function assertTraceRecordSchema(record, privacy) {
  assertTraceKeys(record, ["seq", "wall_time", "monotonic_ns", "event", "payload", "previous_sha256", "record_sha256"]);
  assertTraceSafeInteger(record.seq, "trace sequence", { nonnegative: true });
  if (record.seq < 1) fail("trace sequence must start at one");
  traceWallTime(() => record.wall_time);
  if (typeof record.monotonic_ns !== "string" || !TRACE_MONOTONIC_NS.test(record.monotonic_ns)) fail("trace monotonic_ns is invalid");
  if (record.previous_sha256 !== null) assertTraceSha256(record.previous_sha256, "trace previous_sha256");
  assertTraceSha256(record.record_sha256, "trace record_sha256");
  validateTracePayload(record.event, record.payload, { terminal: record.event === "trace.finalized", ...privacy });
}

function verifyTraceRecords(buffer, maxEvents, privacy) {
  if (buffer.length === 0 || buffer.at(-1) !== 0x0a) fail("trace is truncated or lacks a final newline");
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
  catch (error) { throw new Error("trace is not valid UTF-8", { cause: error }); }
  const lines = text.slice(0, -1).split("\n");
  if (lines.length > maxEvents) fail("trace event bound exceeded");
  let previousHash = null;
  let previousMonotonic = null;
  const records = [];
  const replay = createTraceReplayState();
  for (const [index, line] of lines.entries()) {
    let record;
    try { record = JSON.parse(line); }
    catch (error) { throw new Error("trace contains invalid JSONL", { cause: error }); }
    assertTraceRecordSchema(record, privacy);
    if (record.seq !== index + 1) fail("trace sequence is not contiguous");
    if (record.previous_sha256 !== previousHash) fail("trace hash chain predecessor is inconsistent");
    const monotonic = BigInt(record.monotonic_ns);
    if (previousMonotonic !== null && monotonic < previousMonotonic) fail("trace monotonic time decreased");
    const expected = traceRecord({ seq: record.seq, wallTime: record.wall_time, monotonicNs: monotonic, event: record.event, payload: record.payload, previousSha256: record.previous_sha256 });
    if (record.record_sha256 !== expected.record_sha256 || line !== JSON.stringify(expected)) fail("trace record hash or serialization is inconsistent");
    if (index === 0 && record.event !== "trace.opened") fail("trace.opened must be the first record");
    if (index > 0 && record.event === "trace.opened") fail("trace.opened can only occur once");
    if (index < lines.length - 1 && record.event === "trace.finalized") fail("trace.finalized must be terminal");
    applyTraceTransition(replay, record.event, record.payload);
    previousHash = record.record_sha256;
    previousMonotonic = monotonic;
    records.push(record);
  }
  const terminal = records.at(-1);
  if (!terminal || terminal.event !== "trace.finalized") fail("trace is missing its final record");
  const prior = records.at(-2)?.record_sha256;
  if (!prior || terminal.payload.priorRootSha256 !== prior || terminal.previous_sha256 !== prior) fail("trace final prior root is inconsistent");
  if (terminal.payload.recordCount !== records.length) fail("trace final record count is inconsistent");
  if (terminal.payload.totalBytes !== buffer.length) fail("trace final byte count is inconsistent");
  return Object.freeze({ records: Object.freeze(records), rootSha256: terminal.record_sha256, priorRootSha256: prior, outcome: terminal.payload.outcome, cause: terminal.payload.cause });
}

async function verifySecureTraceHandle({ handle, tracePath, binding, finalizedIdentity = null, maxBytes, maxEvents, privacy, io }) {
  const before = validateTraceStat(await handle.stat({ bigint: true }), binding);
  if (before.size > maxBytes) fail("trace byte bound exceeded");
  const buffer = await readBoundedTrace(handle, maxBytes);
  const afterInfo = await handle.stat({ bigint: true });
  const after = validateTraceStat(afterInfo, binding);
  if (before.size !== after.size || buffer.length !== after.size) fail("trace size changed during verification");
  const pathInfoRaw = await io.lstat(tracePath, { bigint: true });
  const pathInfo = validateTraceStat(pathInfoRaw, binding);
  if (pathInfo.size !== after.size) fail("trace path size is inconsistent");
  const checked = verifyTraceRecords(buffer, maxEvents, privacy);
  const handleIdentity = traceFinalizedIdentity(afterInfo, checked.rootSha256);
  const pathIdentity = traceFinalizedIdentity(pathInfoRaw, checked.rootSha256);
  if (!sameTraceFinalizedIdentity(handleIdentity, pathIdentity)) fail("trace finalized path identity changed");
  if (finalizedIdentity && !sameTraceFinalizedIdentity(handleIdentity, finalizedIdentity)) fail("trace finalized identity changed");
  return Object.freeze({
    ok: true,
    binding,
    finalizedIdentity: handleIdentity,
    bytes: buffer.length,
    recordCount: checked.records.length,
    rootSha256: checked.rootSha256,
    priorRootSha256: checked.priorRootSha256,
    outcome: checked.outcome,
    cause: checked.cause,
  });
}

export async function verifySecureTraceStore({ tracePath, binding, finalizedIdentity = null, repoRoot, fixtureRoot, forbiddenRoots = [], maxBytes = DEFAULT_TRACE_BYTES, maxEvents = DEFAULT_TRACE_EVENTS, privateIdentifiers = [], privateRoots = [], io: ioOverrides = {} } = {}) {
  if (!binding || typeof binding.dev !== "string" || typeof binding.ino !== "string" || typeof binding.birthtimeNs !== "string") fail("trace verification requires the original device/inode/birthtime binding");
  for (const [value, label] of [[maxBytes, "trace byte bound"], [maxEvents, "trace event bound"]]) assertTraceSafeInteger(value, label, { nonnegative: true });
  if (maxBytes < 1 || maxEvents < 2) fail("trace verification bounds are too small");
  const privacy = Object.freeze({ privateIdentifiers: assertDebugPrivateValues(privateIdentifiers, "trace privateIdentifiers"), privateRoots: assertDebugPrivateValues(privateRoots, "trace privateRoots") });
  const io = traceIo(ioOverrides);
  await validateTraceLocation({ tracePath, repoRoot, fixtureRoot, forbiddenRoots, target: "present", io });
  const handle = await io.open(tracePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return await verifySecureTraceHandle({ handle, tracePath, binding, finalizedIdentity, maxBytes, maxEvents, privacy, io });
  } finally {
    await handle.close();
  }
}

export async function createSecureTraceStore({ tracePath, repoRoot, fixtureRoot, forbiddenRoots = [], maxBytes = DEFAULT_TRACE_BYTES, maxEvents = DEFAULT_TRACE_EVENTS, privateIdentifiers = [], privateRoots = [], now = () => new Date().toISOString(), monotonicNow = process.hrtime.bigint, io: ioOverrides = {} } = {}) {
  for (const [value, label] of [[maxBytes, "trace byte bound"], [maxEvents, "trace event bound"]]) assertTraceSafeInteger(value, label, { nonnegative: true });
  if (maxBytes < 1 || maxEvents < 2) fail("trace store bounds are too small");
  if (typeof now !== "function" || typeof monotonicNow !== "function") fail("trace clocks must be functions");
  const privacy = Object.freeze({ privateIdentifiers: assertDebugPrivateValues(privateIdentifiers, "trace privateIdentifiers"), privateRoots: assertDebugPrivateValues(privateRoots, "trace privateRoots") });
  const io = traceIo(ioOverrides);
  await validateTraceLocation({ tracePath, repoRoot, fixtureRoot, forbiddenRoots, target: "absent", io });
  let handle;
  try {
    handle = await io.open(tracePath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    const opened = validateTraceStat(await handle.stat({ bigint: true }));
    await assertTraceParents(tracePath, io);
    if (await io.realpath(tracePath) !== tracePath) fail("created trace path is not canonical");
    validateTraceStat(await io.lstat(tracePath, { bigint: true }), opened.binding);

    let state = "open";
    let count = 0;
    let bytes = 0;
    let previousHash = null;
    let previousMonotonic = null;
    let replay = createTraceReplayState();
    let failure = null;
    let tail = Promise.resolve();

    async function poison(error) {
      failure = error instanceof Error ? error : new Error(String(error));
      state = "failed";
      try { await handle.close(); } catch { /* The original store failure remains authoritative. */ }
    }

    async function operation(action) {
      const result = tail.then(async () => {
        if (state !== "open") throw failure ?? new Error("trace store is closed");
        try { return await action(); }
        catch (error) { await poison(error); throw error; }
      });
      tail = result.catch(() => {});
      return result;
    }

    async function rollbackGuardedAppend(size) {
      let rollbackHandle = handle;
      let closeRollbackHandle = false;
      if (typeof rollbackHandle.truncate !== "function") {
        rollbackHandle = await io.open(tracePath, constants.O_WRONLY | constants.O_NOFOLLOW);
        closeRollbackHandle = true;
      }
      try {
        validateTraceStat(await rollbackHandle.stat({ bigint: true }), opened.binding);
        await rollbackHandle.truncate(size);
        if (typeof rollbackHandle.datasync === "function") await rollbackHandle.datasync();
        else await rollbackHandle.sync();
      } finally {
        if (closeRollbackHandle) await rollbackHandle.close();
      }
      const restored = validateTraceStat(await handle.stat({ bigint: true }), opened.binding);
      if (restored.size !== size) fail("trace guarded append rollback is inconsistent");
    }

    async function emit(event, payload, { terminal = false, guard = null, onCommit = null } = {}) {
      validateTracePayload(event, payload, { terminal, ...privacy });
      const priorReplay = guard === null ? null : structuredClone(replay);
      applyTraceTransition(replay, event, payload);
      const nextCount = count + 1;
      if (nextCount > maxEvents) fail("trace event bound exceeded");
      const monotonic = traceMonotonicTime(monotonicNow, previousMonotonic);
      const record = traceRecord({ seq: nextCount, wallTime: traceWallTime(now), monotonicNs: monotonic, event, payload, previousSha256: previousHash });
      const line = traceLine(record);
      if (bytes + line.length > maxBytes) fail("trace byte bound exceeded");
      if (guard !== null && guard() !== true) { replay = priorReplay; return null; }
      await writeTraceBuffer(handle, line, bytes);
      if (guard !== null && guard() !== true) {
        await rollbackGuardedAppend(bytes);
        replay = priorReplay;
        return null;
      }
      count = nextCount;
      bytes += line.length;
      previousHash = record.record_sha256;
      previousMonotonic = monotonic;
      onCommit?.();
      return record;
    }

    await emit("trace.opened", {});

    function append(event, payload) {
      return operation(async () => {
        if (event === "trace.opened" || event === "trace.finalized") fail(`${event} is store-managed`);
        if (event === "stream.diagnostic") fail("stream.diagnostic is observer-managed");
        if (count + 2 > maxEvents) fail("trace event bound leaves no room for finalization");
        const record = await emit(event, payload);
        return Object.freeze({ seq: record.seq, recordSha256: record.record_sha256 });
      });
    }

    function appendDiagnostic(payload) {
      return operation(async () => {
        if (count + 2 > maxEvents) fail("trace event bound leaves no room for finalization");
        const record = await emit("stream.diagnostic", payload);
        return Object.freeze({ seq: record.seq, recordSha256: record.record_sha256 });
      });
    }

    function appendGuarded(event, payload, guard, onCommit) {
      if (typeof guard !== "function" || typeof onCommit !== "function") return Promise.reject(new Error("trace guarded append requires callbacks"));
      return operation(async () => {
        if (event === "trace.opened" || event === "trace.finalized" || event === "stream.diagnostic") fail(`${event} cannot use guarded append`);
        if (count + 2 > maxEvents) fail("trace event bound leaves no room for finalization");
        const record = await emit(event, payload, { guard, onCommit });
        return Object.freeze(record === null ? { committed: false } : { committed: true, seq: record.seq, recordSha256: record.record_sha256 });
      });
    }

    function sync() {
      return operation(async () => {
        if (typeof handle.datasync === "function") await handle.datasync();
        else await handle.sync();
        return Object.freeze({ recordCount: count, bytes, rootSha256: previousHash });
      });
    }

    function finalize({ outcome, cause } = {}) {
      return operation(async () => {
        const finalCount = count + 1;
        if (finalCount > maxEvents) fail("trace event bound exceeded");
        const monotonic = traceMonotonicTime(monotonicNow, previousMonotonic);
        const wallTime = traceWallTime(now);
        const priorRootSha256 = previousHash;
        let predictedBytes = bytes;
        let finalRecord;
        let finalLine;
        for (let iteration = 0; iteration < 16; iteration += 1) {
          const payload = { outcome, cause, priorRootSha256, recordCount: finalCount, totalBytes: predictedBytes };
          validateTracePayload("trace.finalized", payload, { terminal: true, ...privacy });
          finalRecord = traceRecord({ seq: finalCount, wallTime, monotonicNs: monotonic, event: "trace.finalized", payload, previousSha256: priorRootSha256 });
          finalLine = traceLine(finalRecord);
          const actualBytes = bytes + finalLine.length;
          if (actualBytes === predictedBytes) break;
          predictedBytes = actualBytes;
        }
        if (bytes + finalLine.length !== predictedBytes) fail("trace final byte prediction did not converge");
        if (predictedBytes > maxBytes) fail("trace byte bound exceeded");
        applyTraceTransition(replay, "trace.finalized", finalRecord.payload);
        await writeTraceBuffer(handle, finalLine, bytes);
        count = finalCount; bytes = predictedBytes; previousHash = finalRecord.record_sha256; previousMonotonic = monotonic;
        if (typeof handle.datasync === "function") await handle.datasync();
        else await handle.sync();
        // Verify once while the creator descriptor is still live. On real
        // filesystems an unlinked inode cannot be reused while this descriptor
        // is held, so the pathname observation cannot alias a replacement.
        const verifiedOpenHandle = await verifySecureTraceStore({
          tracePath,
          binding: opened.binding,
          repoRoot,
          fixtureRoot,
          forbiddenRoots,
          maxBytes,
          maxEvents,
          ...privacy,
          io: ioOverrides,
        });
        await handle.close();
        state = "closed";
        return verifySecureTraceStore({
          tracePath,
          binding: opened.binding,
          finalizedIdentity: verifiedOpenHandle.finalizedIdentity,
          repoRoot,
          fixtureRoot,
          forbiddenRoots,
          maxBytes,
          maxEvents,
          ...privacy,
          io: ioOverrides,
        });
      });
    }

    const store = Object.freeze({ tracePath, binding: opened.binding, append, sync, finalize });
    SECURE_TRACE_STORES.add(store);
    SECURE_TRACE_DIAGNOSTIC_APPENDERS.set(store, appendDiagnostic);
    SECURE_TRACE_GUARDED_APPENDERS.set(store, appendGuarded);
    return store;
  } catch (error) {
    if (handle) { try { await handle.close(); } catch { /* Preserve the creation failure. */ } }
    throw error;
  }
}

export function debugErrorCategory(error, fallback) {
  if (error?.code === "EPIPE") return "broken-pipe";
  if (error?.code === "ECONNRESET") return "connection-reset";
  if (error?.code === "ERR_STREAM_DESTROYED") return "stream-destroyed";
  if (error?.code === "ENOENT" || error?.code === "ESRCH") return "not-found";
  if (error?.code === "EACCES" || error?.code === "EPERM") return "permission-denied";
  return fallback;
}

export function debugExitCode(value) { return Number.isSafeInteger(value) ? value : null; }

export function debugSignal(value) { return typeof value === "string" && TRACE_SIGNALS.has(value) ? value : null; }

export function debugJsonlMetadata(bytes) {
  let line;
  try { line = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return Object.freeze({ error: "decode-error", metadata: null }); }
  if (line.endsWith("\r")) line = line.slice(0, -1);
  if (line.length === 0) return Object.freeze({ error: null, metadata: null });
  let value;
  try { value = JSON.parse(line); }
  catch { return Object.freeze({ error: null, metadata: Object.freeze({ type: "unknown", itemType: "unknown", status: "unknown" }) }); }
  const type = TRACE_JSONL_TYPES.has(value?.type) ? value.type : "unknown";
  const itemType = TRACE_ITEM_TYPES.has(value?.item?.type) ? value.item.type : "unknown";
  let status = TRACE_ITEM_STATUSES.has(value?.status) ? value.status : TRACE_ITEM_STATUSES.has(value?.item?.status) ? value.item.status : "unknown";
  if (status === "unknown") {
    if (type.endsWith(".started")) status = "started";
    else if (type.endsWith(".completed")) status = "completed";
    else if (type.endsWith(".failed") || type === "error") status = "failed";
  }
  return Object.freeze({ error: null, metadata: Object.freeze({ type, itemType, status }) });
}

function parseDebugProcInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) fail(`debug process ${label} is invalid`);
  return number;
}

export async function readDebugProcSample(pid, { readFile: readFileFn = readFile, readdir: readdirFn = readdir } = {}) {
  const proc = `/proc/${pid}`;
  try {
    const [statBytes, statusBytes, wchanBytes, fdEntries] = await Promise.all([
      readFileFn(`${proc}/stat`), readFileFn(`${proc}/status`), readFileFn(`${proc}/wchan`), readdirFn(`${proc}/fd`),
    ]);
    const statText = new TextDecoder("utf-8", { fatal: true }).decode(statBytes);
    const statusText = new TextDecoder("utf-8", { fatal: true }).decode(statusBytes);
    const statSuffix = statText.lastIndexOf(") ");
    if (statSuffix < 1) fail("debug process sample is structurally invalid");
    const suffix = statText.slice(statSuffix + 2).trim().split(/\s+/u);
    const statusPid = /^Pid:\s+([0-9]+)$/mu.exec(statusText)?.[1];
    if (suffix.length < 22 || !TRACE_PROCESS_STATES.has(suffix[0]) || statusPid === undefined || Number(statusPid) !== pid || !Array.isArray(fdEntries)) fail("debug process sample is structurally invalid");
    return Object.freeze({
      availability: "observed",
      state: suffix[0],
      cpuUserTicks: parseDebugProcInteger(suffix[11], "cpuUserTicks"),
      cpuSystemTicks: parseDebugProcInteger(suffix[12], "cpuSystemTicks"),
      rssPages: parseDebugProcInteger(suffix[21], "rssPages"),
      fdCount: parseDebugProcInteger(fdEntries.length, "fdCount"),
      wchanSha256: sha256(wchanBytes),
    });
  } catch (error) {
    return Object.freeze({ availability: "unavailable", category: debugErrorCategory(error, error?.message === "debug process sample is structurally invalid" || String(error?.message).startsWith("debug process ") ? "invalid-sample" : "io-error") });
  }
}

function filesystemInline(entries) {
  return `{${entries.map((entry) => `${tomlString(entry.path)}=${tomlString(entry.access)}`).join(",")}}`;
}

export function buildPermissionProfile({ fixtureRoot, runtimeRoot, profileId = CODEX_CRITIC_POLICY.permissionProfile } = {}) {
  assertAbsolute(fixtureRoot, "fixtureRoot");
  assertAbsolute(runtimeRoot, "runtimeRoot");
  if (!SAFE_PROFILE_ID.test(profileId)) fail("permission profile id is invalid");
  const fixture = normalizedPath(fixtureRoot);
  const runtime = normalizedPath(runtimeRoot);
  if ([fixture, runtime].some((entry) => entry === path.parse(entry).root)) fail("permission profile cannot reopen a filesystem root");
  if ([fixture, runtime].some((entry) => BROAD_READ_ROOTS.has(entry))) fail("permission profile cannot reopen a broad or home read root");
  if (pathsOverlap(fixture, runtime)) fail("fixture and runtime roots must be disjoint");
  const filesystem = Object.freeze([
    Object.freeze({ path: ":root", access: "deny" }),
    Object.freeze({ path: ":minimal", access: "read" }),
    ...[fixture, runtime].sort().map((entry) => Object.freeze({ path: entry, access: "read" })),
  ]);
  const normalized = Object.freeze({
    schema: "pipeline.codex-permission-profile.v1",
    id: profileId,
    roots: Object.freeze({ fixture, runtime }),
    filesystem,
    network: Object.freeze({ enabled: false }),
  });
  const config = Object.freeze([
    `default_permissions=${tomlString(profileId)}`,
    `permissions.${profileId}.filesystem=${filesystemInline(filesystem)}`,
    `permissions.${profileId}.network.enabled=false`,
  ]);
  return Object.freeze({ id: profileId, normalized, hash: sha256(canonical(normalized)), config });
}

export function assertPermissionProfile(profile) {
  if (!profile || !SAFE_PROFILE_ID.test(profile.id ?? "") || !(profile.id === CODEX_CRITIC_POLICY.permissionProfile || profile.id.startsWith(`${CODEX_CRITIC_POLICY.permissionProfile}-`)) || profile.normalized?.id !== profile.id || !Array.isArray(profile.config) || !/^[0-9a-f]{64}$/u.test(profile.hash ?? "")) fail("verified permission profile is required");
  const entries = profile.normalized?.filesystem;
  if (!Array.isArray(entries) || entries[0]?.path !== ":root" || entries[0]?.access !== "deny") fail("permission profile must start with root deny");
  const roots = profile.normalized?.roots;
  if (!roots || typeof roots.fixture !== "string" || typeof roots.runtime !== "string" || pathsOverlap(roots.fixture, roots.runtime)) fail("permission profile read roots are invalid");
  const expectedEntries = [
    { path: ":root", access: "deny" },
    { path: ":minimal", access: "read" },
    ...[roots.fixture, roots.runtime].sort().map((entry) => ({ path: entry, access: "read" })),
  ];
  if (canonical(entries) !== canonical(expectedEntries)) fail("permission profile contains missing, extra, broad, or writable filesystem entries");
  if (profile.normalized?.network?.enabled !== false) fail("permission profile command network must be disabled");
  const expectedConfig = [
    `default_permissions=${tomlString(profile.id)}`,
    `permissions.${profile.id}.filesystem=${filesystemInline(expectedEntries)}`,
    `permissions.${profile.id}.network.enabled=false`,
  ];
  if (canonical(profile.config) !== canonical(expectedConfig) || profile.hash !== sha256(canonical(profile.normalized))) fail("permission profile configuration or hash drifted");
}
