// SPDX-License-Identifier: SUL-1.0
import { lstatSync, opendirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

// Keep the existing 30-minute proof freshness contract used by
// pipeline-start-preflight.mjs. Ordinary ready invocations remain write-free.
const PROOF_FRESH_WINDOW_MS = 30 * 60 * 1000;
const STALE_SESSION_PRUNE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_STALE_SESSION_PRUNE_PER_CALL = 64;
const MAX_STALE_SESSION_SCAN_ENTRIES = 4096;

function pruneStaleSiblingSessions(sessionDir, { lstatSyncFn, opendirSyncFn, rmSyncFn, nowFn }) {
  try {
    const runDir = dirname(sessionDir);
    const currentName = basename(sessionDir);
    const currentResolved = resolve(sessionDir);
    const now = nowFn();
    if (!Number.isFinite(now)) return;
    const dir = opendirSyncFn(runDir);
    const candidates = [];
    try {
      let entry;
      let scanned = 0;
      while ((entry = dir.readSync()) !== null && scanned < MAX_STALE_SESSION_SCAN_ENTRIES) {
        scanned += 1;
        if (!entry?.isDirectory?.() || !entry.name.startsWith("session-") || entry.name === currentName) continue;
        candidates.push(entry.name);
      }
    } finally {
      dir.closeSync();
    }
    let pruned = 0;
    for (const name of candidates) {
      if (pruned >= MAX_STALE_SESSION_PRUNE_PER_CALL) break;
      const candidateDir = join(runDir, name);
      if (resolve(candidateDir) === currentResolved) continue;
      try {
        const dirInfo = lstatSyncFn(candidateDir);
        if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) continue;
        let mtimeMs = dirInfo.mtimeMs;
        try {
          const lockInfo = lstatSyncFn(join(candidateDir, "requires-bootstrap.lock"));
          if (lockInfo.isFile() && !lockInfo.isSymbolicLink()) mtimeMs = lockInfo.mtimeMs;
        } catch {
          // No lock file: fall back to the session directory's own mtime.
        }
        const ageMs = now - mtimeMs;
        if (Number.isFinite(ageMs) && ageMs > STALE_SESSION_PRUNE_MS) {
          rmSyncFn(candidateDir, { recursive: true, force: true });
          pruned += 1;
        }
      } catch {
        // Skip unreadable or raced sibling entry without failing bootstrap.
      }
    }
  } catch {
    // Opportunistic pruning never throws.
  }
}

/** Called by Antigravity PreInvocation only after native session identity and
 * initialized Git control path have been validated. The proof lock attests
 * only that this hook wrote it; the pending file is a separate one-shot guard
 * barrier and is not evidence that every configured hook fired. */
export function armAntigravityBootstrapSession(sessionDir, version, {
  readFileSyncFn = readFileSync,
  writeFileSyncFn = writeFileSync,
  lstatSyncFn = lstatSync,
  opendirSyncFn = opendirSync,
  rmSyncFn = rmSync,
  nowFn = Date.now,
} = {}) {
  const proofLock = join(sessionDir, "requires-bootstrap.lock");
  const pendingBarrier = join(sessionDir, "requires-bootstrap.pending");
  let previous;
  try {
    previous = JSON.parse(readFileSyncFn(proofLock, "utf8"));
  } catch {
    // Missing, malformed, or stale-build proof is replaced by the hook.
  }
  if (previous?.locked === true && previous?.version === version) {
    const info = lstatSyncFn(proofLock);
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error("AGY-PROOF-LOCK-PHYSICAL-UNAVAILABLE");
    }
    const ageMs = nowFn() - info.mtimeMs;
    if (Number.isFinite(ageMs) && ageMs > PROOF_FRESH_WINDOW_MS) {
      // A real resumed hook renews only its expired observation proof. It
      // never re-arms the independent, possibly already consumed barrier.
      writeFileSyncFn(proofLock, `${JSON.stringify({ locked: true, version })}\n`, "utf8");
      pruneStaleSiblingSessions(sessionDir, { lstatSyncFn, opendirSyncFn, rmSyncFn, nowFn });
      return { status: "already-armed", proofLock, pendingBarrier, wrote: true };
    }
    return { status: "already-armed", proofLock, pendingBarrier, wrote: false };
  }
  writeFileSyncFn(proofLock, `${JSON.stringify({ locked: true, version })}\n`, "utf8");
  writeFileSyncFn(pendingBarrier, `${JSON.stringify({ pending: true, version })}\n`, "utf8");
  pruneStaleSiblingSessions(sessionDir, { lstatSyncFn, opendirSyncFn, rmSyncFn, nowFn });
  return { status: "armed", proofLock, pendingBarrier, wrote: true };
}
