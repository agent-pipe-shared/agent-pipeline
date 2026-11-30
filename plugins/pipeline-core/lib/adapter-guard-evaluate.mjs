// SPDX-License-Identifier: SUL-1.0
/**
 * adapter-guard-evaluate.mjs -- one guard, one verdict, for the Codex and Antigravity PreToolUse adapters (ADR-0127 addendum, item 1).
 *
 * WHY. Both adapters already run as ONE process per tool call, but started one `node` child per guard (0.4-1.2 s of module-graph
 * load each on Windows). A guard that is registered below is run here, in the adapter's own process; every other guard is started
 * exactly as before through the adapter's own bounded spawn (`spawnGuard`). The adapters keep everything else: they still run every
 * listed guard and aggregate the refusals (stop-at-first-refusal is the Claude dispatcher's rule, not theirs), the remembered failure
 * memo, the override ceremony and every message. This module makes no rule decision.
 *
 * RESULT. The shape the adapters read from `spawnSync` today: `{ status, stdout, stderr, error, signal }` (plus `route`). A throw, or a
 * run that outlasts its budget, is a FAILED CHILD (`status: null` with an `error`: the adapters fail closed on it) -- never an exit 1,
 * which the adapters would read as a warning. A synchronous guard cannot be interrupted: its budget is checked once it returns; an
 * asynchronous one is raced against the timer and, once the budget runs out, aborted through the `ctx.signal` it was given (a body that checks that signal at
 * its await points writes nothing afterwards; the in-process guards that do not check it yet are a follow-up outside this module).
 *
 * WHICH GUARDS RUN IN-PROCESS. Only the guards in IN_PROCESS, each proven equal to its spawned twin under the adapters' env
 * (adapter-guard-evaluate.test.mjs): the guard gets the adapter's env as `ctx.env` and the project root as `ctx.cwd` / `rootDir` /
 * `projectDir`; process.env and process.cwd() are never mutated. A guard that merely exports `evaluatePreToolUse` is NOT switched on
 * automatically: the body must read the process only through its context. C71 R4 moved guard-git, guard-gate-strength,
 * guard-worktree-isolation and guard-dispatch there (the spawned twin got PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE and the project root from the
 * adapter; in-process they come from `ctx.env` and `ctx.cwd`). C71 GP did the same for guard-push: `fallbackProjectDir(procCtx)` of
 * hooks/guard-push-part-1.mjs and every git or ssh child of the four push files take their env and root from the context. Adding
 * one is one entry in IN_PROCESS plus its equality cases. An entry whose file does not export the evaluator (checked on the source text:
 * importing a legacy script runs its body) is spawned.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { observeGovernanceScope } from "./governance-scope.mjs";

const HOOKS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "hooks");
const EXPORT_DECLARATION = /^export\s+(?:async\s+)?function\s+evaluatePreToolUse\s*\(/mu;
const ALLOW = Object.freeze({ exitCode: 0, stdout: "", stderr: "" });

/** The parse rule of a guard's own direct entry: `{ ok: false }` where that entry exits 0 on unreadable input. */
function parseStrict(text) {
  try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false }; }
}

/** A guard whose direct entry stands down (exit 0) in a repository that does not require enforcement, then calls `evaluatePreToolUse`. */
export function evaluatorGuard(mod, { raw, env, projectRoot, runner, signal }) {
  const parsed = parseStrict(raw);
  if (!parsed.ok) return ALLOW;
  if (!observeGovernanceScope({ rootDir: env.CLAUDE_PROJECT_DIR ?? projectRoot }).requiresEnforcement) return ALLOW;
  return mod.evaluatePreToolUse(parsed.value, { raw, env, cwd: projectRoot, runner, signal });
}

/**
 * A guard whose direct entry judges without a stand-down of its own at the top of the file (guard-git blocks the dangerous union in an unenrolled repository,
 * guard-gate-strength protects the live plugin root there): parse, then call `evaluatePreToolUse`; the scope decisions are inside the rule body.
 */
export function evaluatorGuardOwnScope(mod, { raw, env, projectRoot, runner, signal }) {
  const parsed = parseStrict(raw);
  if (!parsed.ok) return ALLOW;
  return mod.evaluatePreToolUse(parsed.value, { raw, env, cwd: projectRoot, runner, signal });
}

const exportsEvaluator = { call: evaluatorGuard, needsExport: true };
const exportsEvaluatorOwnScope = { call: evaluatorGuardOwnScope, needsExport: true };

/** guard file -> how its rule body is called (the parse rule and options of its direct entry; the root is passed, never read from the process). */
export const IN_PROCESS = Object.freeze({
  "guard-testpath.mjs": exportsEvaluator,
  "guard-devplan.mjs": exportsEvaluator,
  "guard-el01-tripwire.mjs": exportsEvaluator,
  "guard-onboarding-consent-lock.mjs": exportsEvaluator,
  "guard-git.mjs": exportsEvaluatorOwnScope, // reads PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE, PIPELINE_GUARD_OVERRIDE and the root from ctx (C71 R4)
  "guard-gate-strength.mjs": exportsEvaluatorOwnScope,
  "guard-worktree-isolation.mjs": exportsEvaluator,
  "guard-dispatch.mjs": exportsEvaluator, // keeps its stand-down for an unenrolled repository to the caller, which is `evaluatorGuard` here
  "guard-push.mjs": exportsEvaluator, // its direct entry stands down first (exit 0 before reading stdin); env, root and every git child come from ctx (C71 GP)
  "guard-handover-size.mjs": { // the evaluator observes the scope itself; its direct entry reads `raw || "{}"`
    call: (mod, { raw, projectRoot }) => {
      const parsed = parseStrict(raw || "{}");
      return parsed.ok ? mod.evaluateHandoverSizeGuard(parsed.value, { rootDir: projectRoot }) : ALLOW;
    },
  },
  "guard-slicing.mjs": { // the evaluator observes the scope itself
    call: (mod, { raw, projectRoot }) => {
      const parsed = parseStrict(raw);
      return parsed.ok ? mod.evaluateSlicingGuard(parsed.value, { rootDir: projectRoot }) : ALLOW;
    },
  },
  "guard-lifecycle-ready.mjs": { // its own `main`: scope, parse and runner admission are inside it
    call: (mod, { raw, projectRoot, runner }) => {
      let stderr = "";
      const exitCode = mod.main(raw, { runner, projectDir: projectRoot, writeErrorFn: (text) => { stderr += text; } });
      return { exitCode, stdout: "", stderr };
    },
  },
});

const BUDGET = Symbol("in-process guard budget");

function failedChild(error) {
  return { status: null, signal: null, error, stdout: "", stderr: "", route: "in-process" };
}
function timedOutChild(timeoutMs) {
  const error = new Error(`in-process guard exceeded its budget of ${timeoutMs} ms`);
  error.code = "ETIMEDOUT";
  return { status: null, signal: "SIGTERM", error, stdout: "", stderr: "", route: "in-process" };
}

/**
 * Run one guard for an adapter.
 * @param {object} call
 * @param {string} call.guardFile      the guard script's file name in the hooks directory
 * @param {string} call.raw            the payload text the spawned guard would read on stdin
 * @param {string} call.projectRoot    the project root the spawned guard would get as cwd
 * @param {Record<string,string|undefined>} call.env  the env the spawned guard would get (becomes `ctx.env`; process.env is never touched)
 * @param {string|null} [call.runner]  the `--runner` value of guard-lifecycle-ready
 * @param {number} call.timeoutMs      the per-guard budget (already clamped by the adapter to what is left of its hook budget)
 * @param {() => object} call.spawnGuard  the adapter's own bounded spawn of this guard, used when there is no in-process route
 * @param {string} [call.hooksDir]     the hooks directory (default: this plugin's own)
 * @param {Record<string, {call: Function, needsExport?: boolean}>} [call.guards]  the in-process table (tests only)
 */
export async function runAdapterGuard({ guardFile, raw, projectRoot, env, runner = null, timeoutMs, spawnGuard, hooksDir = HOOKS_DIR, guards = IN_PROCESS }) {
  const entry = Object.hasOwn(guards, guardFile) ? guards[guardFile] : undefined;
  const guardPath = join(hooksDir, guardFile);
  let inProcess = entry !== undefined;
  if (inProcess && entry.needsExport === true) {
    try { inProcess = EXPORT_DECLARATION.test(readFileSync(guardPath, "utf8")); } catch { inProcess = false; }
  }
  if (!inProcess) return { ...spawnGuard(), route: "spawn" };

  const started = Date.now();
  let timer;
  // guard-dispatch collects the process streams while its body runs (hooks/guard-dispatch.mjs `withProcessStreamsCollected`) and puts them back when the body ends. An
  // adapter writes its own verdict through those streams, so a body that outlasts the budget must not leave its collector installed: the adapter's refusal would be lost.
  const streams = ["stdout", "stderr"].map((name) => ({ stream: process[name], own: Object.hasOwn(process[name], "write"), write: process[name].write }));
  const restoreStreams = () => { for (const { stream, own, write } of streams) { if (own) stream.write = write; else delete stream.write; } };
  // The body is handed this signal and is aborted, with the ETIMEDOUT error as its reason, the moment the budget runs out: a body that checks it at its await points
  // stops there and writes nothing after the adapter has already answered. A synchronous body cannot be interrupted and runs to its end.
  const controller = new AbortController();
  let overrunChild;
  const overrun = () => { overrunChild ??= timedOutChild(timeoutMs); controller.abort(overrunChild.error); return overrunChild; };
  try {
    const verdict = await Promise.race([
      Promise.resolve().then(async () => entry.call(await import(pathToFileURL(guardPath).href), { raw, env, projectRoot, runner, signal: controller.signal })),
      new Promise((_resolve, reject) => { timer = setTimeout(() => { overrun(); reject(BUDGET); }, timeoutMs); }),
    ]);
    if (Date.now() - started > timeoutMs) return overrun();
    const code = verdict?.exitCode ?? 0;
    if (!Number.isInteger(code)) return failedChild(new TypeError(`guard ${guardFile} returned a non-integer exit code`));
    return {
      status: code, signal: null, error: undefined,
      stdout: typeof verdict?.stdout === "string" ? verdict.stdout : "", stderr: typeof verdict?.stderr === "string" ? verdict.stderr : "", route: "in-process",
    };
  } catch (error) {
    if (error === BUDGET) { restoreStreams(); return overrun(); }
    return failedChild(error);
  } finally {
    clearTimeout(timer);
  }
}
