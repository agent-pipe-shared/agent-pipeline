// SPDX-License-Identifier: SUL-1.0
/**
 * guard-run.mjs -- the in-process runner contract of the PreToolUse dispatcher (ADR-0127 Decision 2, design section 2).
 *
 * WHY. Today the host starts one process per guard per tool call. The dispatcher (hooks/pretool-dispatch.mjs) runs a tool's
 * guards in ONE process; that needs a guard to be callable without `process.exit`, without reading fd 0 and without writing to
 * the process streams. This module is that contract plus the small pure pieces the dispatcher shares with the later extraction
 * slices. It makes no rule decision: a verdict is whatever a guard returned.
 *
 * THE CONTRACT. A guard row of hooks/pretool-guard-table.mjs carries `evaluate(input, ctx)` returning, or resolving to,
 * `{ exitCode, stdout?, stderr? }` (host semantics: 0 allow, 2 block with stderr to the agent, 1 allow with a warning). `input`
 * is the stdin object parsed once by the dispatcher (null when unparseable); `ctx` = `{ raw, env, cwd, runner, cache }` with
 * `raw` the stdin text, so a guard repeats exactly the parse rule of its own direct entry. Importing a guard must stay free of
 * side effects: its stand-down `process.exit(0)` is behind `isDirectInvocation`. A body written as a script (the extraction
 * slices S2, S4, S5) uses `exit(n)`, `err(text)` and `out(text)` from here in place of `process.exit`, `process.stderr.write`
 * and `process.stdout.write`, and is run through `runGuardBody`.
 *
 * THE CACHE. `createCallCache()` lives in dispatcher memory for ONE call and is never written to disk. It holds reads
 * (`CACHEABLE_KINDS`) and never a verdict: `memo` refuses any other kind. A guard that writes calls `afterWrite(path)`, which drops
 * the file-shaped entries. A guard that does not use the cache sees no cache at all, so adoption is incremental.
 *
 * SPAWN. A guard that has no evaluator yet is started exactly as the host starts it: `node <guard file>` with the same stdin,
 * env and cwd and its declared timeout. Exit codes other than 0 and 2 are a non-blocking error to the host (exit 1 semantics).
 */
import { spawnSyncClosed } from "./sync-process.mjs";

/** The reads a per-call cache may hold (design 2.3). A verdict, a counter or a ledger is never among them. */
export const CACHEABLE_KINDS = Object.freeze(["governance-scope", "git-rev-parse", "json-file", "path-stat"]);
const FILE_KINDS = ["json-file", "path-stat"];

export function createCallCache() {
  const entries = new Map();
  return {
    memo(kind, key, read) {
      if (!CACHEABLE_KINDS.includes(kind)) throw new TypeError(`call cache: "${String(kind)}" is not a cacheable read; a verdict is never cached`);
      const slot = `${kind}\u0000${String(key)}`;
      if (entries.has(slot)) return entries.get(slot);
      const value = read(); // a throw stores nothing
      entries.set(slot, value);
      return value;
    },
    /** A guard wrote `path`: drop every file-shaped read (coarse on purpose). */
    afterWrite(_path) {
      for (const slot of [...entries.keys()]) if (FILE_KINDS.some((kind) => slot.startsWith(`${kind}\u0000`))) entries.delete(slot);
    },
  };
}

// ---- script-shaped bodies: exit/err/out in place of process.exit/stderr/stdout ------------------------------------------

class GuardExit extends Error {
  constructor(code) { super(`guard exit ${code}`); this.exitCode = code; }
}
let active = null; // the guard body currently running; bodies run one at a time

export function exit(code) { throw new GuardExit(code); }
export function err(text) { if (active !== null) active.stderr += String(text); }
export function out(text) { if (active !== null) active.stdout += String(text); }

/** Normalise what an evaluator returned: a missing field is empty, an exit code outside 0/1/2 is the host's non-blocking error (1). */
export function normalizeVerdict(value) {
  const code = Number.isInteger(value?.exitCode) ? value.exitCode : 0;
  return { exitCode: code === 0 || code === 2 ? code : 1, stdout: typeof value?.stdout === "string" ? value.stdout : "", stderr: typeof value?.stderr === "string" ? value.stderr : "" };
}

/**
 * Run a guard body: `fn(input, ctx)` may call `exit(n)`, `err(text)`, `out(text)`, return an exit code, return a verdict object,
 * or return nothing (0). Anything else it throws propagates (the dispatcher turns it into a degraded guard).
 */
export async function runGuardBody(fn, input, ctx) {
  const frame = { stdout: "", stderr: "" };
  const outer = active;
  active = frame;
  try {
    const returned = await fn(input, ctx);
    if (typeof returned === "number") return normalizeVerdict({ exitCode: returned, stdout: frame.stdout, stderr: frame.stderr });
    const verdict = normalizeVerdict(returned);
    return { exitCode: verdict.exitCode, stdout: frame.stdout + verdict.stdout, stderr: frame.stderr + verdict.stderr };
  } catch (error) {
    if (error instanceof GuardExit) return normalizeVerdict({ exitCode: error.exitCode, stdout: frame.stdout, stderr: frame.stderr });
    throw error;
  } finally {
    active = outer;
  }
}

// ---- a guard that has no evaluator yet: started as the host starts it -----------------------------------------------------

/** Start `scriptPath` as its own process. A timeout, a failed start or a kill is a visible exit 1, never an allow in silence. */
export function spawnGuardScript(scriptPath, { id, raw, cwd, env, timeoutSec = null, args = [] }) {
  const spawnArgs = [scriptPath, ...args]; // not an inline array literal: the guard scripts are not kernel files (the host registers them today as well)
  // No spread in the options: the sync-spawn ratchet reads them literally (an undefined timeout is spawnSync's default, no limit).
  const run = spawnSyncClosed(process.execPath, spawnArgs, {
    outputThroughFiles: true, cwd, env, input: raw, encoding: "utf8", maxBuffer: 1 << 26, timeout: timeoutSec === null ? undefined : timeoutSec * 1000,
  });
  if (run.error?.code === "ETIMEDOUT") return { exitCode: 1, stdout: "", stderr: `pretool-dispatch: guard ${id} timed out after ${timeoutSec}s; treated as exit 1 (allow with a warning).\n` };
  if (run.error || run.status === null) {
    return { exitCode: 1, stdout: "", stderr: `pretool-dispatch: guard ${id} did not finish (${run.error?.code ?? run.signal ?? "no exit status"}); treated as exit 1 (allow with a warning).\n` };
  }
  return normalizeVerdict({ exitCode: run.status, stdout: run.stdout ?? "", stderr: run.stderr ?? "" });
}

// ---- stdout of several guards ---------------------------------------------------------------------------------------------

/**
 * Merge the stdout of the guards that printed one (design 3.2 step 5). One emitter passes through byte for byte. Several: each is
 * parsed as JSON; `hookSpecificOutput.additionalContext` is joined with a newline; a `permissionDecision` of "deny" wins and its
 * reason is kept; any other key set twice, or an unparsable output beside another emitter, is a conflict that the caller turns
 * into a refusal naming both guards. How the host merges two hooks' stdout is unmeasured; this is the dispatcher's definition.
 *
 * @param {{ id: string, stdout: string }[]} emitters
 * @returns {{ stdout: string } | { conflict: string }}
 */
export function mergeStdout(emitters) {
  if (emitters.length === 0) return { stdout: "" };
  if (emitters.length === 1) return { stdout: emitters[0].stdout };
  const merged = {};
  const owner = {};
  const contexts = [];
  const claim = (key, value, id, target = merged, ownerKey = key) => {
    if (ownerKey in owner && JSON.stringify(target[key]) !== JSON.stringify(value)) return `guards ${owner[ownerKey]} and ${id} both set "${ownerKey}" to different values`;
    owner[ownerKey] = owner[ownerKey] ?? id;
    target[key] = value;
    return null;
  };
  for (const { id, stdout } of emitters) {
    let parsed;
    try { parsed = JSON.parse(stdout); } catch { return { conflict: `guard ${id} printed stdout that is not JSON beside another guard's stdout` }; }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { conflict: `guard ${id} printed stdout that is not a JSON object beside another guard's stdout` };
    for (const [key, value] of Object.entries(parsed)) {
      if (key !== "hookSpecificOutput" || value === null || typeof value !== "object") {
        const conflict = claim(key, value, id);
        if (conflict !== null) return { conflict };
        continue;
      }
      merged.hookSpecificOutput ??= {};
      for (const [inner, innerValue] of Object.entries(value)) {
        if (inner === "additionalContext") { contexts.push(innerValue); continue; }
        if (inner === "permissionDecision" && innerValue === "deny") { merged.hookSpecificOutput.permissionDecision = "deny"; owner.denyBy = id; continue; }
        if (inner === "permissionDecisionReason" && owner.denyBy === id) { merged.hookSpecificOutput.permissionDecisionReason = innerValue; continue; }
        if (inner === "permissionDecision" && merged.hookSpecificOutput.permissionDecision === "deny") continue;
        const conflict = claim(inner, innerValue, id, merged.hookSpecificOutput, `hookSpecificOutput.${inner}`);
        if (conflict !== null) return { conflict };
      }
    }
  }
  if (contexts.length > 0) (merged.hookSpecificOutput ??= {}).additionalContext = contexts.join("\n");
  return { stdout: JSON.stringify(merged) };
}
