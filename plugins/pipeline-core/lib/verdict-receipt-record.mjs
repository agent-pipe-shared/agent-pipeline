// SPDX-License-Identifier: SUL-1.0
/**
 * C71 AB / ADR-0127 Decision 3: the WRITE path of the bounded verdict receipt (the lookup half is `verdict-receipt.mjs`).
 *
 * Only a hook process imports this module and calls `enableVerdictReceiptRecording()` (hooks/pretool-dispatch.mjs does it at start). It
 * is never imported by an admitted read-only script nor by a lib module such a script reaches, because it names file-system mutation
 * APIs; that closure is proven by the gate-strength check GST33 and by VR25 to VR27. Importing it changes nothing: recording starts only when
 * the entry calls `enableVerdictReceiptRecording()`.
 *
 * Rules are those of the first version, unchanged: one file per entry under `<treeRoot>/verdict-receipt/` (only a tree the private-state
 * write refusal covers), a POSITIVE result only, the identity must not have moved while the native observation ran, no bound timestamp
 * younger than the racy window, at most 64 KiB, a temporary file renamed into place. Never throws into a caller.
 */
import { randomBytes } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import {
  captureIdentity, entryName, isPositiveResult, millis, receiptDirectory, receiptPipelineVersion, sameElement, setVerdictReceiptRecorder,
  validElement, validSubject, RECEIPT_MAX_BYTES, RECEIPT_RACY_WINDOW_MS, VERDICT_RECEIPT_SCHEMA,
} from "./verdict-receipt.mjs";

const RENAME_ATTEMPTS = 3;

function pause(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no wait available */ }
}

/** Remove one entry file (a stale or malformed entry, or a leftover temporary file). */
export function dropEntry(file) {
  try { unlinkSync(file); } catch { /* already gone */ }
}

/** Record a POSITIVE observation. Returns true only when an entry was written; any doubt writes nothing. */
export function recordEntry(fact, subject, identity, { treeRoot, result, now = Date.now() } = {}) {
  let temporary = null;
  try {
    if (!isPositiveResult(fact, result)) return false;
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
    if (temporary !== null) dropEntry(temporary);
  }
}

/** Delete every entry under the tree (used around a DACL write, which makes every earlier DACL observation obsolete). */
export function purgeEntries(treeRoot) {
  try {
    const dir = receiptDirectory(treeRoot);
    if (dir === null) return;
    for (const name of readdirSync(dir)) dropEntry(join(dir, name));
  } catch { /* nothing to purge */ }
}

/** Switch recording on for THIS process. Called by a hook entry at start, never by a script or a library module. */
export function enableVerdictReceiptRecording() {
  setVerdictReceiptRecorder({ record: recordEntry, drop: dropEntry, purge: purgeEntries });
}
