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
 * asynchronous one is raced against the timer.
 *
 * WHICH GUARDS RUN IN-PROCESS. Only the guards in IN_PROCESS, each proven equal to its spawned twin under the adapters' env
 * (adapter-guard-evaluate.test.mjs): the guard gets the adapter's env as `ctx.env` and the project root as `ctx.cwd` / `rootDir` /
 * `projectDir`; process.env and process.cwd() are never mutated. A guard that merely exports `evaluatePreToolUse` is NOT switched on
 * automatically: guard-git, guard-push and guard-dispatch still read process.env and process.cwd() inside their bodies (the C71-Y and
 * C71-Z notes), where the spawned twin got PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE and the project root from the adapter, so switching
 * them blind would change a verdict. Adding one is one entry in IN_PROCESS plus its equality cases. An entry whose file does not export
 * the evaluator (checked on the source text: importing a legacy script runs its body) is spawned.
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
export function evaluatorGuard(mod, { raw, env, projectRoot, runner }) {
  const parsed = parseStrict(raw);
  if (!parsed.ok) return ALLOW;
  if (!observeGovernanceScope({ rootDir: env.CLAUDE_PROJECT_DIR ?? projectRoot }).requiresEnforcement) return ALLOW;
  return mod.evaluatePreToolUse(parsed.value, { raw, env, cwd: projectRoot, runner });
}

const exportsEvaluator = { call: evaluatorGuard, needsExport: true };

/** guard file -> how its rule body is called (the parse rule and options of its direct entry; the root is passed, never read from the process). */
export const IN_PROCESS = Object.freeze({
  "guard-testpath.mjs": exportsEvaluator,
  "guard-devplan.mjs": exportsEvaluator,
  "guard-el01-tripwire.mjs": exportsEvaluator,
  "guard-onboarding-consent-lock.mjs": exportsEvaluator,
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
  try {
    const verdict = await Promise.race([
      Promise.resolve().then(async () => entry.call(await import(pathToFileURL(guardPath).href), { raw, env, projectRoot, runner })),
      new Promise((_resolve, reject) => { timer = setTimeout(() => reject(BUDGET), timeoutMs); }),
    ]);
    if (Date.now() - started > timeoutMs) return timedOutChild(timeoutMs);
    const code = verdict?.exitCode ?? 0;
    if (!Number.isInteger(code)) return failedChild(new TypeError(`guard ${guardFile} returned a non-integer exit code`));
    return {
      status: code, signal: null, error: undefined,
      stdout: typeof verdict?.stdout === "string" ? verdict.stdout : "", stderr: typeof verdict?.stderr === "string" ? verdict.stderr : "", route: "in-process",
    };
  } catch (error) {
    return error === BUDGET ? timedOutChild(timeoutMs) : failedChild(error);
  } finally {
    clearTimeout(timer);
  }
}
