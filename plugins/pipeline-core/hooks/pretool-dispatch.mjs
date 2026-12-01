#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * pretool-dispatch.mjs -- ONE process for one PreToolUse tool call (ADR-0127 Decision 2; design
 * specs/sprint-alfred-epic/plans/c71/designs/design-adr-0127-d2-d3-dispatcher-and-verdict-receipt.md sections 1 to 3).
 *
 * NOT WIRED in this slice: hooks.json still starts one process per guard. This file is proven against that union by
 * hooks/pretool-dispatch.parity.test.mjs; a later slice registers it.
 *
 * It reads stdin once, looks the tool up in hooks/pretool-guard-table.mjs and runs that tool's guards in the table's order. Rules
 * (PO decisions of the ADR-0127 addendum of 2026-11-29):
 *   1. The FIRST REFUSAL (exit 2) ends the chain. A guard after it does not run on that call, so its own refusal-path writes are
 *      not made. The verdict is unchanged: a call any guard would refuse is still refused.
 *   2. The OBSERVERS (`mustRun`: the dispatch-budget guard, the worktree-isolation guard) run for every call in their table
 *      position, also after a refusal, each in its own try/catch.
 *   3. The agent sees only the refusal: on a refused call stderr is the refusing guards' stderr (the first refuser; an observer
 *      that refuses later adds its own), stdout is empty, and exit-1 warnings go to the opt-in authority trace
 *      (PIPELINE_AUTHORITY_TRACE=1 with PIPELINE_AUTHORITY_TRACE_FILE). On an admitted call warnings are emitted as today.
 *   4. A guard that throws, or whose module cannot run, degrades alone to exit 1 with its first stack line; the others still run.
 *      A throw is NOT turned into a refusal (that would be a rule change; recorded as an observation for the PO).
 *   5. Stand-down stays inside each guard: the dispatcher observes the governance scope once per call and skips only the guards
 *      the table marks `exit0-unenrolled`, which would exit 0 at module load; `own` guards always run.
 *   6. A synchronous guard cannot be interrupted, so the deadline (the family's summed timeouts when every member declares one)
 *      is checked BEFORE each guard; past it the remaining non-observers are skipped with a visible exit 1 naming them. Guards
 *      that spawn children keep their own `spawnSync` timeouts.
 *   7. This process switches the verdict-receipt recording on at start (lib/verdict-receipt-record.mjs); the guards it runs in-process
 *      then record what they observe natively, which no separate guard process or read-only script does (ADR-0127 Decision 3).
 * Exit semantics are the host's: 0 allow, 2 block (stderr to the agent), 1 allow with a warning (stderr to the user).
 *
 * Every in-process guard (a row with `module`) is imported lazily, only when its row runs, through the one computed `import()` below
 * (its edge is declared in the closure test); the table imports no guard file (C73 G9b, B13/D2: a call used to pay for the five
 * evaluators of every other tool as well). Guards without an evaluator are spawned exactly as the host spawns them.
 *   8. C73 G9b: with PIPELINE_HOOK_LATENCY_FILE set, the process appends one line `pipeline.hook-latency.v1` per call (runner, tool, exit code,
 *      the time from process start and the time spent in the guard chain), so a slow runner is measured where it runs. A diagnostic only: a
 *      failed write changes nothing, and without the variable nothing is written.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { createCallCache, mergeStdout, runGuardBody, spawnGuardScript } from "../lib/guard-run.mjs";
import { enableVerdictReceiptRecording } from "../lib/verdict-receipt-record.mjs";
import * as PRETOOL_TABLE from "./pretool-guard-table.mjs";

const HOOKS_DIR = dirname(fileURLToPath(import.meta.url));

const firstLine = (error) => String(error?.stack ?? error?.message ?? error).split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "unknown error";

/**
 * The in-process evaluator of a row that names a `module` (S2a): the guard's own file, imported only when its row runs. The one
 * computed `import()` of this file; the kernel closure test declares its alternatives (the table's guard modules). A module that
 * cannot be imported or does not export the evaluator throws, and the caller degrades that guard alone.
 */
async function loadGuardEvaluator(hooksDir, row) {
  const moduleFile = row.module;
  const exportName = typeof row.exportName === "string" ? row.exportName : "evaluatePreToolUse"; // C73 G9b: five rows name their guard's own export
  const loaded = await import(pathToFileURL(join(hooksDir, moduleFile)).href);
  if (typeof loaded[exportName] !== "function") throw new TypeError(`${moduleFile} does not export ${exportName}`);
  return typeof row.adapt === "function" ? row.adapt(loaded[exportName]) : loaded[exportName];
}

/** Opt-in: a warning that does not reach the agent (the call was refused) is appended to the authority trace file when that trace is on. */
function traceSuppressed(env, tool, suppressed) {
  const file = env.PIPELINE_AUTHORITY_TRACE_FILE;
  if (env.PIPELINE_AUTHORITY_TRACE !== "1" || typeof file !== "string" || file === "" || suppressed.length === 0) return;
  try {
    for (const { id, stderr } of suppressed) appendFileSync(file, `${JSON.stringify({ schema: "pipeline.pretool-dispatch-suppressed-warning.v1", guard: id, tool, stderr })}\n`);
  } catch { /* a diagnostic never changes a verdict */ }
}

/**
 * Run one tool call's guards. `table` = `{ GUARDS, TOOLS, guardsForTool }` (the real table in production; a fixture in tests).
 * @returns {Promise<{ exitCode: 0|1|2, stdout: string, stderr: string }>}
 */
export async function runPreToolUseChain({ raw, runner = null, table, env, cwd, hooksDir = HOOKS_DIR, deadlineMs = null, now = Date.now }) {
  let input = null;
  try { input = JSON.parse(raw); } catch { /* each guard decides unreadable input itself */ }
  const toolName = typeof input?.tool_name === "string" ? input.tool_name : null;
  const ids = table.guardsForTool(toolName);
  if (ids === null) return { exitCode: 1, stdout: "", stderr: `pretool-dispatch: no PreToolUse guard is registered for tool "${toolName}"; no guard ran.\n` };

  const cache = createCallCache();
  // C71 R3a: a guard whose rule undoes its own effects when the call is refused (guard-dispatch: queue row, route records, model exception) registers
  // that undo here instead of at process exit. It runs once, with the exit code of the WHOLE call, after every guard and the stdout merge have spoken:
  // a guard after it may still refuse the call.
  const exitHooks = [];
  const ctx = { raw, env, cwd, runner, cache, onCallExit: (hook) => { exitHooks.push(hook); } };
  const settle = async (result) => {
    let extra = "";
    for (const hook of exitHooks) {
      try { const outcome = await hook(result.exitCode); if (typeof outcome?.stderr === "string") extra += outcome.stderr; } catch (error) { extra += `pretool-dispatch: an exit listener failed (${firstLine(error)}).\n`; }
    }
    return extra === "" ? result : { ...result, stderr: result.stderr + extra };
  };
  const rootDir = env.CLAUDE_PROJECT_DIR ?? cwd;
  // C72 W2-RT1 (B13): the governance-scope module is loaded only by a call whose table has a row that can stand down; once, then memoised for the call.
  const enforced = async () => {
    const { observeGovernanceScope } = await import("../lib/governance-scope.mjs");
    return cache.memo("governance-scope", rootDir, () => observeGovernanceScope({ rootDir }).requiresEnforcement === true);
  };
  const started = now();
  const refusals = [];
  const warnings = [];
  const emitters = [];
  const skipped = [];

  for (const id of ids) {
    const row = table.GUARDS[id];
    if (row.standDown === "exit0-unenrolled" && !(await enforced())) continue;
    if (refusals.length > 0 && row.mustRun !== true) continue; // the first refusal ended the chain; only observers still run
    if (deadlineMs !== null && now() - started > deadlineMs && row.mustRun !== true) { skipped.push(id); continue; }
    let verdict;
    try {
      verdict = typeof row.evaluate === "function"
        ? await runGuardBody(row.evaluate, input, ctx)
        : typeof row.module === "string"
          ? await runGuardBody(await loadGuardEvaluator(hooksDir, row), input, ctx)
          : spawnGuardScript(join(hooksDir, row.file), { id, raw, cwd, env, timeoutSec: row.timeoutSec, args: row.args ?? [] });
    } catch (error) {
      verdict = { exitCode: 1, stdout: "", stderr: `pretool-dispatch: guard ${id} failed (${firstLine(error)}); treated as exit 1 (allow with a warning), the other guards ran.\n` };
    }
    if (verdict.exitCode === 2) refusals.push({ id, stderr: verdict.stderr });
    else {
      if (verdict.exitCode === 1) warnings.push({ id, stderr: verdict.stderr });
      if (verdict.stdout !== "") emitters.push({ id, stdout: verdict.stdout });
    }
  }
  if (skipped.length > 0) warnings.push({ id: "pretool-dispatch", stderr: `pretool-dispatch: the family deadline of ${deadlineMs} ms passed; these guards did not run: ${skipped.join(", ")}.\n` });

  if (refusals.length > 0) {
    traceSuppressed(env, toolName, warnings);
    return settle({ exitCode: 2, stdout: "", stderr: refusals.map((refusal) => refusal.stderr).join("") });
  }
  const merged = mergeStdout(emitters);
  if ("conflict" in merged) {
    traceSuppressed(env, toolName, warnings);
    return settle({ exitCode: 2, stdout: "", stderr: `BLOCKED (pretool-dispatch): PRETOOL-DISPATCH-STDOUT-CONFLICT: ${merged.conflict}; the dispatcher fails closed rather than pick one.\n` });
  }
  return settle({ exitCode: warnings.length > 0 ? 1 : 0, stdout: merged.stdout, stderr: warnings.map((warning) => warning.stderr).join("") });
}

/** C73 G9b (B13): opt-in, one line per call: how long this hook process took and how much of it the guard chain was. Never changes a verdict. */
export function reportLatency(env, line) { // C74 W7b: exported so the Antigravity entry (hooks/antigravity-pretool-guard.mjs) writes the same line; its own `hook` field overrides the default
  const file = env.PIPELINE_HOOK_LATENCY_FILE;
  if (typeof file !== "string" || file === "") return;
  const tenth = (ms) => Math.round(ms * 10) / 10;
  try { appendFileSync(file, `${JSON.stringify({ schema: "pipeline.hook-latency.v1", hook: "pretool-dispatch", ...line, totalMs: tenth(line.totalMs), chainMs: tenth(line.chainMs) })}\n`); } catch { /* a diagnostic never changes a verdict */ }
}

function argValue(argv, flag) {
  const at = argv.indexOf(flag);
  return at === -1 ? null : (argv[at + 1] ?? null);
}

async function runFromProcess() {
  // ADR-0127 Decision 3 (C71 AB): this hook process, and only a hook process, records verdict receipts; every observer reads them.
  enableVerdictReceiptRecording();
  if (process.env.PIPELINE_AUTHORITY_TRACE === "1") await (await import("../lib/authority-trace-hook.mjs")).installHookAuthorityTrace({ hook: "pretool-dispatch.mjs" });
  let raw = "";
  try { raw = readFileSync(0, "utf8"); } catch { /* an unreadable stdin is an unparsable payload: each guard decides */ }
  let toolName = null;
  try { toolName = JSON.parse(raw)?.tool_name ?? null; } catch { /* null: the whole table */ }
  const familySec = PRETOOL_TABLE.familyTimeoutSec(typeof toolName === "string" ? toolName : null);
  const runner = argValue(process.argv.slice(2), "--runner");
  const chainStarted = performance.now();
  const result = await runPreToolUseChain({
    raw, runner, table: PRETOOL_TABLE, env: process.env, cwd: process.cwd(),
    deadlineMs: familySec === null ? null : familySec * 1000,
  });
  reportLatency(process.env, { runner, tool: typeof toolName === "string" ? toolName : null, exitCode: result.exitCode, totalMs: performance.now(), chainMs: performance.now() - chainStarted });
  // Flush stdout before exiting: process.exit() can truncate a pending pipe write (as guard-dispatch-budget does).
  const finish = () => process.stderr.write(result.stderr, () => process.exit(result.exitCode));
  if (result.stdout !== "") process.stdout.write(result.stdout, finish);
  else finish();
}

// C71 R3a: is this file the process entry? Node 24 answers it itself (import.meta.main); the path comparison of lib/entrypoint.mjs is the fallback only where that is
// undefined. Where neither can tell (no script path at all, or one that names no file) the hook must not exit 0 as if it had judged: the tail refuses.
const LAUNCHED_AS_HOOK = import.meta.main ?? isDirectInvocation(import.meta.url);
const LAUNCH_UNDETERMINED = import.meta.main === undefined && !LAUNCHED_AS_HOOK && !(typeof process.argv[1] === "string" && process.getBuiltinModule("node:fs").existsSync(process.argv[1]));
if (LAUNCHED_AS_HOOK) await runFromProcess(); else if (LAUNCH_UNDETERMINED) {
  process.stderr.write("BLOCKED (pretool-dispatch, plugin pipeline-core): GUARD-LAUNCH-UNDETERMINED: neither import.meta.main nor the script path says whether this file was started as a hook; it refuses instead of exiting 0 without judging.\n");
  process.exit(2);
}
