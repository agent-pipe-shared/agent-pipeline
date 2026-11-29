// SPDX-License-Identifier: SUL-1.0
/**
 * C71 V / ADR-0127 Decision 3 (addendum 2026-11-29, item 3): a bounded verdict receipt.
 *
 * A receipt records a POSITIVE observation of a stable fact together with the identity of every object the observation
 * read (path, file id, ctime; for file content also size and mtime). It is an optimisation of the native observation and
 * never a second authority: any doubt (a miss, an expired, unreadable, malformed or oversize entry, any identity
 * difference, a clock that moved backwards, a different plugin version) means "observe natively, as without a receipt".
 *
 * Plain JSON, no MAC and no key (PO decision): the entries live in the Pipeline's private tree, one file per entry, where
 * the guards already refuse an agent's Edit/Write and refuse a shell command or script that names that tree. The
 * protection has to hold against the agent, not against the human. This module therefore only works under a directory
 * that the private-state write refusal covers (`privateStateWriteRefusal`), lexically and by real location.
 *
 * Contract (never throws into a caller, never blocks a call): `record(fact, subject, identity, { treeRoot, result, now })` -> boolean (false:
 * nothing written); `lookup(fact, subject, identity?, { treeRoot, now })` -> frozen receipt | null; `captureIdentities(paths, { content })`.
 * `subject` is the key of the assertion (strings); `identity` the elements captured BEFORE the native observation; `treeRoot` an existing
 * `<git-common-dir>/agent-pipeline` (never created here). Entries: `<treeRoot>/verdict-receipt/<sha256(fact + subject)>.json`.
 */
import { createHash, randomBytes } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, readdirSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { privateStateWriteRefusal } from "./private-state-write-guard.mjs";

export const VERDICT_RECEIPT_SCHEMA = "pipeline.verdict-receipt.v1";
export const RECEIPT_MAX_AGE_MS = 4 * 60 * 60 * 1000;
export const RECEIPT_MAX_BYTES = 64 * 1024;
// A timestamp this close to the recording (or in the future) cannot tell two states of an object apart on a coarse
// file-system clock, so such an observation is not recorded (the same reason git refuses to trust a "racy" index entry).
export const RECEIPT_RACY_WINDOW_MS = 2000;
const RENAME_ATTEMPTS = 3;

// The closed fact table. What counts as POSITIVE is decided here, never by the caller: a refusal, an `unavailable` status,
// a partially parsed observation or a non-active scope is not recorded, and a planted entry that fails the predicate is a miss.
const POSITIVE = Object.freeze({
  dacl: (result) => result?.status === "secure" && result.observation !== null && typeof result.observation === "object",
  scope: (result) => result?.state === "active" && Array.isArray(result.diagnostics) && result.diagnostics.length === 0
    && result.provenance !== null && typeof result.provenance === "object",
  attestation: (result) => result?.status === "verified" && result.request !== null && typeof result.request === "object",
});

const DIGITS = /^\d+$/u;

let cachedVersion;
/** The plugin version a receipt is bound to (a different version is a miss); null when it cannot be read. */
export function receiptPipelineVersion() {
  if (cachedVersion !== undefined) return cachedVersion;
  cachedVersion = null;
  for (const relative of ["../.claude-plugin/plugin.json", "../plugin.json"]) {
    try {
      const version = JSON.parse(readFileSync(new URL(relative, import.meta.url), "utf8")).version;
      if (typeof version === "string" && version.length > 0) { cachedVersion = version; break; }
    } catch { /* try the next manifest */ }
  }
  return cachedVersion;
}

/**
 * Identity of one object: lstat with bigint precision. Missing -> `absent`. `ino === 0n` (no file id), a link, any other
 * type or any other error -> null (no identity, so no receipt). `content` adds size and mtimeNs (content facts).
 */
export function captureIdentity(path, { content = false } = {}) {
  if (typeof path !== "string" || !isAbsolute(path)) return null;
  let info;
  try { info = lstatSync(path, { bigint: true }); } catch (error) {
    return error?.code === "ENOENT" || error?.code === "ENOTDIR" ? { path, type: "absent" } : null;
  }
  if (info.ino === 0n) return null;
  const type = info.isDirectory() ? "dir" : info.isFile() ? "file" : null;
  if (type === null || info.isSymbolicLink()) return null;
  const element = { path, type, dev: String(info.dev), ino: String(info.ino), ctimeNs: String(info.ctimeNs) };
  if (content) { element.size = Number(info.size); element.mtimeNs = String(info.mtimeNs); }
  return element;
}

export function captureIdentities(paths, options = {}) {
  if (!Array.isArray(paths) || paths.length === 0) return null;
  const elements = paths.map((path) => captureIdentity(path, options));
  return elements.every((element) => element !== null) ? elements : null;
}

function validElement(element) {
  if (element === null || typeof element !== "object" || Array.isArray(element) || typeof element.path !== "string" || !isAbsolute(element.path)) return false;
  const keys = Object.keys(element).sort().join("|");
  if (element.type === "absent") return keys === "path|type";
  if (element.type !== "file" && element.type !== "dir") return false;
  const base = [element.dev, element.ino, element.ctimeNs].every((value) => typeof value === "string" && DIGITS.test(value));
  if (keys === "ctimeNs|dev|ino|path|type") return base;
  return keys === "ctimeNs|dev|ino|mtimeNs|path|size|type" && base && DIGITS.test(element.mtimeNs) && Number.isSafeInteger(element.size) && element.size >= 0;
}

function sameElement(left, right) {
  return validElement(left) && validElement(right) && Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every((key) => left[key] === right[key]);
}

const validSubject = (subject) => Array.isArray(subject) && subject.length > 0 && subject.every((part) => typeof part === "string" && part.length > 0);
const entryName = (fact, subject) => `${createHash("sha256").update(`${fact}\0${JSON.stringify(subject)}`).digest("hex")}.json`;

/**
 * The receipt directory under an existing `<...>/.git/agent-pipeline`, or null. Null unless the private-state write refusal
 * covers it lexically AND by its real location, so the protection that makes a plain-JSON entry trustworthy is a precondition.
 */
export function receiptDirectory(treeRoot) {
  try {
    if (typeof treeRoot !== "string" || !isAbsolute(treeRoot) || basename(treeRoot) !== "agent-pipeline") return null;
    const info = lstatSync(treeRoot);
    if (info.isSymbolicLink() || !info.isDirectory()) return null;
    const covered = (base) => privateStateWriteRefusal({ target: join(base, "verdict-receipt", "x.json") }) !== null;
    return covered(treeRoot) && covered(realpathSync(treeRoot)) ? join(treeRoot, "verdict-receipt") : null;
  } catch { return null; }
}

function pause(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no wait available */ }
}

function drop(file) {
  try { unlinkSync(file); } catch { /* already gone */ }
}

const millis = (nanoseconds) => Number(BigInt(nanoseconds) / 1_000_000n);

/** Record a POSITIVE observation. Returns true only when an entry was written; any doubt writes nothing. */
export function record(fact, subject, identity, { treeRoot, result, now = Date.now() } = {}) {
  let temporary = null;
  try {
    if (!Object.hasOwn(POSITIVE, fact) || !POSITIVE[fact](result)) return false;
    const version = receiptPipelineVersion();
    const dir = receiptDirectory(treeRoot);
    if (version === null || dir === null || !validSubject(subject) || !Number.isFinite(now)) return false;
    if (!Array.isArray(identity) || identity.length === 0 || !identity.every(validElement)) return false;
    // The identity must not have moved while the native observation ran, and no bound timestamp may be too recent to be trusted.
    for (const element of identity) {
      if (!sameElement(element, captureIdentity(element.path, { content: "size" in element }))) return false;
      if (element.type === "absent") continue;
      const stamps = [element.ctimeNs, ...("mtimeNs" in element ? [element.mtimeNs] : [])];
      if (stamps.some((stamp) => now - millis(stamp) < RECEIPT_RACY_WINDOW_MS)) return false;
    }
    const text = `${JSON.stringify({ schema: VERDICT_RECEIPT_SCHEMA, fact, subject, identity, result, observedAtMs: now, pipelineVersion: version })}\n`;
    if (Buffer.byteLength(text) > RECEIPT_MAX_BYTES) return false;
    try { mkdirSync(dir, { mode: 0o700 }); } catch (error) { if (error?.code !== "EEXIST") return false; }
    const folder = lstatSync(dir);
    if (folder.isSymbolicLink() || !folder.isDirectory()) return false;
    const target = join(dir, entryName(fact, subject));
    temporary = `${target}.${randomBytes(8).toString("hex")}.tmp`;
    const descriptor = openSync(temporary, "wx", 0o600);
    try { writeSync(descriptor, text); } finally { closeSync(descriptor); }
    for (let attempt = 1; attempt <= RENAME_ATTEMPTS; attempt += 1) {
      try { renameSync(temporary, target); temporary = null; return true; } catch { if (attempt < RENAME_ATTEMPTS) pause(10 * attempt); }
    }
    return false;
  } catch { return false; } finally {
    if (temporary !== null) drop(temporary);
  }
}

function readEntry(file) {
  try {
    const info = lstatSync(file);
    if (info.isSymbolicLink() || !info.isFile() || info.size > RECEIPT_MAX_BYTES) return undefined;
    const entry = JSON.parse(readFileSync(file, "utf8"));
    const shaped = entry !== null && typeof entry === "object" && !Array.isArray(entry)
      && Object.keys(entry).sort().join("|") === "fact|identity|observedAtMs|pipelineVersion|result|schema|subject"
      && entry.schema === VERDICT_RECEIPT_SCHEMA && validSubject(entry.subject) && Array.isArray(entry.identity)
      && entry.identity.length > 0 && entry.identity.every(validElement) && Number.isFinite(entry.observedAtMs)
      && typeof entry.pipelineVersion === "string";
    return shaped ? entry : undefined;
  } catch (error) {
    return error?.code === "ENOENT" ? null : undefined;
  }
}

/**
 * The receipt, only when every bound identity field matches NOW (each stored element is re-read with lstat here; a caller's
 * own freshly captured `identity`, when given, must match as well) and the entry is at most four hours old by a monotonic-safe
 * rule (`0 <= now - observedAtMs`: a clock that moved backwards is a miss). A stale entry is deleted.
 */
export function lookup(fact, subject, identity, { treeRoot, now = Date.now() } = {}) {
  try {
    if (!Object.hasOwn(POSITIVE, fact) || !validSubject(subject) || !Number.isFinite(now)) return null;
    const dir = receiptDirectory(treeRoot);
    const version = receiptPipelineVersion();
    if (dir === null || version === null) return null;
    const file = join(dir, entryName(fact, subject));
    const entry = readEntry(file);
    if (entry === null) return null;
    if (entry === undefined) { drop(file); return null; }
    const age = now - entry.observedAtMs;
    const stale = entry.fact !== fact || JSON.stringify(entry.subject) !== JSON.stringify(subject) || entry.pipelineVersion !== version
      || !(age >= 0 && age <= RECEIPT_MAX_AGE_MS) || !POSITIVE[fact](entry.result)
      || !entry.identity.every((element) => sameElement(element, captureIdentity(element.path, { content: "size" in element })))
      || (identity !== undefined && !(Array.isArray(identity) && identity.length === entry.identity.length && entry.identity.every((element, index) => sameElement(element, identity[index]))));
    if (stale) { drop(file); return null; }
    return Object.freeze({ fact, subject: entry.subject, result: entry.result, identity: entry.identity, observedAtMs: entry.observedAtMs });
  } catch { return null; }
}

/** Delete every entry under the tree (used around a DACL write, which makes every earlier DACL observation obsolete). */
export function purge(treeRoot) {
  try {
    const dir = receiptDirectory(treeRoot);
    if (dir === null) return;
    for (const name of readdirSync(dir)) drop(join(dir, name));
  } catch { /* nothing to purge */ }
}
