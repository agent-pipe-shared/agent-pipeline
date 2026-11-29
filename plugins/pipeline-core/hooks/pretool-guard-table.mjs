// SPDX-License-Identifier: SUL-1.0
/**
 * pretool-guard-table.mjs -- the single source of truth, per TOOL, of the Claude PreToolUse guards (ADR-0127 Decision 2, design
 * section 1.3). Derived from hooks.json entry by entry as it stands today (order, timeouts, arguments); the parity suite
 * (pretool-dispatch.parity.test.mjs, PTD-20) re-derives it from hooks.json and fails on any drift, so this file is never a second
 * hand-kept copy. hooks.json itself is NOT changed by this slice: the dispatcher is proven here and wired in a later slice.
 *
 * GUARDS: id -> row
 *   file        the guard script in this directory (also its direct-invocation entry point: Codex and Antigravity keep using it).
 *   args        extra argv of the host command today.
 *   timeoutSec  the host timeout declared in hooks.json, null where hooks.json declares none (the host default is unmeasured).
 *   standDown   "exit0-unenrolled": the guard exits 0 on its own when the repository does not require enforcement (the dispatcher
 *               observes the scope once and skips it); "own": the guard decides itself (git still blocks the dangerous union,
 *               gate-strength still protects the live plugin root, lifecycle has its own admission), so it always runs.
 *   mustRun     an OBSERVER: runs for every call in its table position, whatever an earlier guard decided (the dispatch-budget
 *               guard counts every tool call; the worktree-isolation guard compares worktree counts around a dispatch).
 *   evaluate    in-process evaluator `(input, ctx) => verdict` (contract: lib/guard-run.mjs); absent = the guard is started as its
 *               own process exactly as the host starts it today, until a later slice extracts it.
 *   module      (S2a) the guard's own file exports `evaluatePreToolUse(input, ctx)` with the same contract; the dispatcher imports that
 *               module only when this row runs (a computed `import()` in hooks/pretool-dispatch.mjs, declared in the kernel closure
 *               test), so a call pays for the guards of its own tool only. The direct entry of the file is unchanged.
 *
 * TOOLS: tool name -> guard ids in today's order. A matcher is only a routing set; the table is per tool because the matchers
 * overlap and differ (PowerShell has no budget or worktree guard, Agent has no budget guard, SendMessage only the budget guard):
 * those gaps are kept bit for bit.
 *
 * The nine guards of S2a (testpath, devplan, consent-lock, el01-tripwire) and C71 R3a (gate-strength, worktree-isolation, git, push, dispatch) are named by
 * `module` and loaded lazily by the dispatcher; they take the parsed input and `ctx` directly, no wrapper. Only `native-goldfish-host` (a single-entry
 * hook of the SubagentHandback matcher, never a dispatcher member) is still started as a process. The five guards that already export an evaluator run in-process through the wrappers below. Each wrapper reproduces the
 * parse rule and the options of that guard's own direct entry, line for line, so the verdict cannot differ:
 *   budget, handover-size  `JSON.parse(raw || "{}")`; unparsable input exits 0.   slicing, advisor-prohibition  strict parse; unparsable exits 0.
 *   lifecycle-ready        its own `main(raw, { runner })`; unparsable input is a refusal.
 * No wrapper passes an option the direct entry does not pass (root directory defaults come from env and cwd, as there).
 */
import { evaluateAdvisorProhibitionGuard } from "./guard-advisor-prohibition.mjs";
import { evaluateDispatchBudgetGuard } from "./guard-dispatch-budget.mjs";
import { evaluateHandoverSizeGuard } from "./guard-handover-size.mjs";
import { main as lifecycleReadyMain } from "./guard-lifecycle-ready.mjs";
import { evaluateSlicingGuard } from "./guard-slicing.mjs";

const parseOrNull = (text) => { try { return JSON.parse(text); } catch { return null; } };

const budget = (_input, ctx) => {
  const parsed = parseOrNull(ctx.raw || "{}");
  return parsed === null ? { exitCode: 0 } : evaluateDispatchBudgetGuard(parsed);
};
const handoverSize = (_input, ctx) => {
  const parsed = parseOrNull(ctx.raw || "{}");
  return parsed === null ? { exitCode: 0 } : evaluateHandoverSizeGuard(parsed);
};
const slicing = (_input, ctx) => {
  const parsed = parseOrNull(ctx.raw);
  return parsed === null ? { exitCode: 0 } : evaluateSlicingGuard(parsed);
};
const advisorProhibition = (_input, ctx) => {
  const parsed = parseOrNull(ctx.raw);
  return parsed === null ? { exitCode: 0 } : evaluateAdvisorProhibitionGuard(parsed);
};
const lifecycleReady = (_input, ctx) => {
  let stderr = "";
  const exitCode = lifecycleReadyMain(ctx.raw, { runner: ctx.runner, writeErrorFn: (text) => { stderr += text; } });
  return { exitCode, stderr };
};

export const GUARDS = Object.freeze({
  "dispatch-budget": { file: "guard-dispatch-budget.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: true, evaluate: budget },
  "worktree-isolation": { file: "guard-worktree-isolation.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: true, module: "guard-worktree-isolation.mjs" },
  "lifecycle-ready": { file: "guard-lifecycle-ready.mjs", args: ["--runner", "claude"], timeoutSec: null, standDown: "own", mustRun: false, evaluate: lifecycleReady },
  "gate-strength": { file: "guard-gate-strength.mjs", timeoutSec: null, standDown: "own", mustRun: false, module: "guard-gate-strength.mjs" },
  git: { file: "guard-git.mjs", timeoutSec: 10, standDown: "own", mustRun: false, module: "guard-git.mjs" },
  push: { file: "guard-push.mjs", timeoutSec: 30, standDown: "exit0-unenrolled", mustRun: false, module: "guard-push.mjs" },
  testpath: { file: "guard-testpath.mjs", timeoutSec: 20, standDown: "exit0-unenrolled", mustRun: false, module: "guard-testpath.mjs" },
  devplan: { file: "guard-devplan.mjs", timeoutSec: 20, standDown: "exit0-unenrolled", mustRun: false, module: "guard-devplan.mjs" },
  "consent-lock": { file: "guard-onboarding-consent-lock.mjs", timeoutSec: 20, standDown: "exit0-unenrolled", mustRun: false, module: "guard-onboarding-consent-lock.mjs" },
  "el01-tripwire": { file: "guard-el01-tripwire.mjs", timeoutSec: 20, standDown: "exit0-unenrolled", mustRun: false, module: "guard-el01-tripwire.mjs" },
  "handover-size": { file: "guard-handover-size.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: false, evaluate: handoverSize },
  dispatch: { file: "guard-dispatch.mjs", timeoutSec: 330, standDown: "exit0-unenrolled", mustRun: false, module: "guard-dispatch.mjs" },
  slicing: { file: "guard-slicing.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: false, evaluate: slicing },
  "advisor-prohibition": { file: "guard-advisor-prohibition.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: false, evaluate: advisorProhibition },
  "native-goldfish-host": { file: "native-goldfish-host.mjs", args: ["--runner", "claude"], timeoutSec: 120, standDown: "exit0-unenrolled", mustRun: false },
});

const WRITE_FAMILY = ["dispatch-budget", "worktree-isolation", "lifecycle-ready", "gate-strength", "testpath", "devplan", "consent-lock", "el01-tripwire", "handover-size"];
const READ_FAMILY = ["dispatch-budget", "worktree-isolation", "lifecycle-ready"];
const SLICED_DISPATCH = ["dispatch", "worktree-isolation", "slicing"];
const LIGHT = ["dispatch-budget", "worktree-isolation"];

export const TOOLS = Object.freeze({
  Edit: WRITE_FAMILY, Write: WRITE_FAMILY, NotebookEdit: WRITE_FAMILY,
  Bash: ["dispatch-budget", "worktree-isolation", "lifecycle-ready", "git", "push"],
  PowerShell: ["lifecycle-ready", "git", "push"],
  Read: READ_FAMILY, Grep: READ_FAMILY, Glob: READ_FAMILY,
  Task: ["dispatch", "dispatch-budget", "worktree-isolation", "slicing"],
  Agent: SLICED_DISPATCH, Workflow: SLICED_DISPATCH,
  TodoWrite: ["dispatch-budget", "worktree-isolation", "slicing"],
  WebFetch: LIGHT, WebSearch: LIGHT,
  SendMessage: ["dispatch-budget"],
  advisor: ["advisor-prohibition"],
  SubagentHandback: ["native-goldfish-host"],
});

/** Tools whose hooks.json entry holds one guard: they never go through the dispatcher and are listed for completeness only. */
export const SINGLE_ENTRY_TOOLS = Object.freeze(["advisor", "SubagentHandback"]);

/**
 * The guard ids of `tool` in order; `null` for a tool the table does not know. For `null` (no readable tool name: unparsable
 * stdin) the whole family table, every guard once in first-appearance order, because the dispatcher never short-circuits on a
 * parse failure and each guard decides such input itself.
 */
export function guardsForTool(tool) {
  if (tool === null) return [...new Set(Object.entries(TOOLS).filter(([name]) => !SINGLE_ENTRY_TOOLS.includes(name)).flatMap(([, ids]) => ids))];
  return typeof tool === "string" && Object.hasOwn(TOOLS, tool) ? TOOLS[tool] : null;
}

/** The sum of the declared timeouts of a tool's guards in seconds, or null when any member declares none (the host default is unmeasured). */
export function familyTimeoutSec(tool) {
  const ids = guardsForTool(tool);
  if (ids === null || ids.some((id) => GUARDS[id].timeoutSec === null)) return null;
  return ids.reduce((sum, id) => sum + GUARDS[id].timeoutSec, 0);
}
