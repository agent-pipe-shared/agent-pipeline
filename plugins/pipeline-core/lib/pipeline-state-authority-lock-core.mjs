// SPDX-License-Identifier: SUL-1.0
// ADR-0108 (candidate 33, trust-anchor slice 3): the writer-lock cluster of the state authority, moved byte for byte from
// scripts/pipeline-state.mjs (the facade).
//
// What it holds: the continuity lock path, the lock record parser, the exclusive publication of a lock record with its recovery guard,
// the acquisition of the lock, and the set of the lock objects this module handed out together with the one function that reads it.
// The set, its one writer and its one reader (the inspector) stand in this file and nowhere else: the writer is not exported, so a lock
// object that this module did not acquire is unknown to the inspector. The facade keeps the release, the assertion of ownership and the atomic State
// write, which import the parser and the inspector back, and it passes on every lock name it published before the move.
//
// This module imports existing lib cores and node: modules only. scripts/architecture-boundary-check.test.mjs reads it as text.
import { closeSync, existsSync, fsyncSync, ftruncateSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, unlinkSync, writeSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, relative, resolve, sep } from "node:path";
import { projectDir, statePath } from "./pipeline-state-core.mjs";
import { calibrationApprovalFile } from "./pipeline-state-plan-approval-core.mjs";
import { sha256CanonicalJson } from "./plan-spec-state-v2.mjs";

export const CONTINUITY_LOCK_SCHEMA_ID = "pipeline.continuity-lock.v0";
export const CONTINUITY_LOCK_STALE_MS = 30_000;
export const LOCK_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
export const LEGACY_WRITER_LOCK_TOKEN = "pipeline-legacy-writer-v0";

export function stateDirectory(dir) {
  return dirname(statePath(dir));
}

/** Adjacent continuity lock path. It is transient and must never be committed. */
export function continuityLockPath(dir = projectDir()) {
  return `${statePath(dir)}.lock`;
}

function lockRecoveryPath(dir = projectDir()) {
  return `${continuityLockPath(dir)}.recover`;
}

function canonicalLockRecord(record) {
  return JSON.stringify(record) + "\n";
}

export function parseLockRecord(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (![4,5].includes(keys.length) || !keys.every((key) => ["schema", "token", "ownerNonce", "acquiredAtMs", "ownerPid"].includes(key))) return null;
  if (value.schema !== CONTINUITY_LOCK_SCHEMA_ID
    || !LOCK_TOKEN_RE.test(value.token)
    || !LOCK_TOKEN_RE.test(value.ownerNonce)
    || !Number.isSafeInteger(value.acquiredAtMs)
    || value.acquiredAtMs < 0 || (keys.length === 5 && (!Number.isSafeInteger(value.ownerPid) || value.ownerPid < 1))) return null;
  return value;
}

export function replaceFdContents(fd, text) {
  const bytes = Buffer.from(text, "utf8");
  ftruncateSync(fd, 0);
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset, offset);
  fsyncSync(fd);
}

export function safeUnlink(path) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

export function syncDirectory(path) {
  let fd;
  try {
    fd = openSync(path, "r");
    fsyncSync(fd);
    return { ok: true, supported: true };
  } catch (error) {
    if (["EINVAL", "ENOTSUP", "EBADF", "EPERM", "EISDIR"].includes(error?.code)) {
      return { ok: true, supported: false };
    }
    return { ok: false, supported: true };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function publishExclusiveRecord(path, record, directory) {
  const candidate = `${path}.candidate.${record.ownerNonce}`;
  let fd;
  let linked = false;
  try {
    fd = openSync(candidate, "wx", 0o600);
    replaceFdContents(fd, canonicalLockRecord(record));
    closeSync(fd);
    fd = undefined;
    linkSync(candidate, path);
    linked = true;
    const synced = syncDirectory(directory);
    return synced.ok
      ? { ok: true, code: "PS-CONTINUITY-LOCK-PUBLISHED" }
      : { ok: false, code: "PS-CONTINUITY-LOCK-PUBLISHED-DURABILITY-UNKNOWN", committed: true };
  } catch (error) {
    return { ok: false, code: error?.code === "EEXIST" ? "PS-CONTINUITY-LOCKED" : "PS-CONTINUITY-LOCK-IO", committed: linked };
  } finally {
    if (fd !== undefined) closeSync(fd);
    safeUnlink(candidate);
  }
}

function acquireRecoveryGuard(dir, record) {
  const path = lockRecoveryPath(dir);
  const published = publishExclusiveRecord(path, record, stateDirectory(dir));
  return published.ok ? { ok: true, path, ...record } : published;
}

function releaseRecoveryGuard(guard) {
  if (!guard?.ok) return false;
  let current;
  try {
    current = parseLockRecord(readFileSync(guard.path, "utf8"));
  } catch {
    return false;
  }
  if (!current || current.token !== guard.token || current.ownerNonce !== guard.ownerNonce) return false;
  try {
    unlinkSync(guard.path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Acquire an exclusive continuity writer lock. A stale lock may be recovered
 * only by the same caller-supplied token. A new internal nonce prevents the old
 * owner from releasing the recovered lock.
 */
const acquiredContinuityLockObjects = new WeakSet();
function rememberAcquiredContinuityLock(lock) {
  if (lock?.ok) acquiredContinuityLockObjects.add(lock);
  return lock;
}

export function acquireContinuityLock(dir, token, deps = {}) {
  if (!LOCK_TOKEN_RE.test(token ?? "")) return { ok: false, code: "PS-CONTINUITY-LOCK-TOKEN" };
  const authorityDir = stateDirectory(dir);
  if (!existsSync(authorityDir)) mkdirSync(authorityDir, { recursive: true });
  const path = continuityLockPath(dir);
  const nowMs = deps.nowMs ?? Date.now;
  const staleMs = deps.lockStaleMs ?? CONTINUITY_LOCK_STALE_MS;
  const ownerNonce = deps.ownerNonce?.() ?? randomUUID();
  if (!LOCK_TOKEN_RE.test(ownerNonce)) return { ok: false, code: "PS-CONTINUITY-LOCK-NONCE" };
  const acquiredAtMs = nowMs();
  const record = { schema: CONTINUITY_LOCK_SCHEMA_ID, token, ownerNonce, acquiredAtMs,
    ...(deps.ownerPid === undefined ? {} : {ownerPid:deps.ownerPid}) };

  if (existsSync(lockRecoveryPath(dir))) return { ok: false, code: "PS-CONTINUITY-RECOVERY-IN-PROGRESS" };
  const published = publishExclusiveRecord(path, record, authorityDir);
  if (published.ok) {
    return rememberAcquiredContinuityLock({ ok: true, code: "PS-CONTINUITY-LOCKED", path, token, ownerNonce, recovered: false });
  }
  if (published.code !== "PS-CONTINUITY-LOCKED") return published;

  let observed;
  try {
    observed = parseLockRecord(readFileSync(path, "utf8"));
  } catch {
    return { ok: false, code: "PS-CONTINUITY-LOCKED" };
  }
  const ageMs = observed ? acquiredAtMs - observed.acquiredAtMs : -1;
  if (!observed || observed.token !== token
    || (deps.ownerPid === undefined && ageMs < staleMs)
    || (deps.ownerPid !== undefined && (!Number.isSafeInteger(observed.ownerPid) || observed.ownerPid < 1))) {
    return { ok: false, code: "PS-CONTINUITY-LOCKED" };
  }
  if (deps.ownerPid !== undefined) {
    try { process.kill(observed.ownerPid,0); return {ok:false,code:"PS-CONTINUITY-LOCKED"}; }
    catch(error) { if(error?.code!=="ESRCH") return {ok:false,code:"PS-CONTINUITY-LOCKED"}; }
  }

  const recoveryGuard = acquireRecoveryGuard(dir, record);
  if (!recoveryGuard.ok) return recoveryGuard;
  let recoveryComplete = false;

  try {
    const current = parseLockRecord(readFileSync(path, "utf8"));
    const currentAgeMs = current ? acquiredAtMs - current.acquiredAtMs : -1;
    if (!current
      || current.token !== token
      || current.ownerNonce !== observed.ownerNonce
      || (deps.ownerPid === undefined && currentAgeMs < staleMs)
      || (deps.ownerPid !== undefined && current.ownerPid !== observed.ownerPid)) return { ok: false, code: "PS-CONTINUITY-LOCKED" };
    if (deps.ownerPid !== undefined) {
      try { process.kill(current.ownerPid,0); return {ok:false,code:"PS-CONTINUITY-LOCKED"}; }
      catch(error) { if(error?.code!=="ESRCH") return {ok:false,code:"PS-CONTINUITY-LOCKED"}; }
    }
    unlinkSync(path);
    const recovered = publishExclusiveRecord(path, record, authorityDir);
    if (!recovered.ok) return recovered;
    safeUnlink(`${statePath(dir)}.tmp.${observed.ownerNonce}`);
    recoveryComplete = true;
  } catch {
    return { ok: false, code: "PS-CONTINUITY-LOCK-IO" };
  } finally {
    if (recoveryComplete) releaseRecoveryGuard(recoveryGuard);
  }
  return rememberAcquiredContinuityLock({ ok: true, code: "PS-CONTINUITY-LOCK-RECOVERED", path, token, ownerNonce, recovered: true });
}

/** Release only a lock whose caller token and internal nonce both still match. */
export function inspectOwnedContinuityStateWriterLock({ dir, lock } = {}) {
  try {
    if (!lock?.ok || !acquiredContinuityLockObjects.has(lock) || typeof dir !== "string" || realpathSync(dir) !== resolve(dir)) return null;
    const expectedPath = continuityLockPath(dir);
    if (lock.path !== expectedPath || resolve(expectedPath) !== expectedPath || realpathSync(expectedPath) !== expectedPath) return null;
    const before = lstatSync(expectedPath);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size < 1 || before.size > 4096) return null;
    const rel = relative(resolve(dir), expectedPath).split(sep).join("/");
    const read = calibrationApprovalFile(dir, rel, { privateState: true });
    const after = lstatSync(expectedPath);
    if (!read?.bytes || !after.isFile() || after.isSymbolicLink() || after.dev !== before.dev || after.ino !== before.ino
      || after.mode !== before.mode || after.nlink !== before.nlink || after.size !== before.size
      || after.uid !== before.uid || after.gid !== before.gid || realpathSync(expectedPath) !== expectedPath || read.bytes.length !== before.size) return null;
    const record = parseLockRecord(read.bytes.toString("utf8"));
    if (!record || record.token !== lock.token || record.ownerNonce !== lock.ownerNonce
      || !Number.isSafeInteger(record.acquiredAtMs)) return null;
    return Object.freeze({ path: expectedPath, bytesSha256: read.ref.sha256, size: read.bytes.length,
      identity: Object.freeze({ dev: String(before.dev), ino: String(before.ino), mode: before.mode,
        nlink: before.nlink, uid: before.uid, gid: before.gid }), recordSha256: sha256CanonicalJson(record) });
  } catch { return null; }
}
