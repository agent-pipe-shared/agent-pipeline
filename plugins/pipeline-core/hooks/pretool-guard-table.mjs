// SPDX-License-Identifier: SUL-1.0
/**
 * pretool-guard-table.mjs -- the single source of truth, per TOOL, of the Claude PreToolUse guards (ADR-0127 Decision 2, design
 * section 1.3). Derived from the per-guard hooks.json entries (order, timeouts, arguments). Since C71 S3 hooks.json registers ONE dispatcher
 * process per tool family (five families, `pretool-dispatch.mjs --runner claude`) and this file is the only place that says which guards
 * run for which tool; hooks-manifest-shape.test.mjs pins each family matcher against the TOOLS keys, and `guardIdsReaching` below answers
 * "which guards does this manifest reach for this tool" for every pin and for the enforcement-page generator.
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
 *   exportName  (C73 G9b) the export the dispatcher takes from `module` when it is not `evaluatePreToolUse`.
 *   adapt       (C73 G9b) `(exported) => (input, ctx) => verdict`: the parse rule of that guard's own direct entry around its exported
 *               evaluator. Only with `module`; the table itself imports no guard file.
 *
 * TOOLS: tool name -> guard ids in today's order. A matcher is only a routing set; the table is per tool because the matchers
 * overlap and differ (PowerShell has no budget or worktree guard, Agent has no budget guard, SendMessage only the budget guard):
 * those gaps are kept bit for bit.
 *
 * The nine guards of S2a (testpath, devplan, consent-lock, el01-tripwire) and C71 R3a (gate-strength, worktree-isolation, git, push, dispatch) are named by
 * `module` and loaded lazily by the dispatcher; they take the parsed input and `ctx` directly, no wrapper. Only `native-goldfish-host` (a single-entry
 * hook of the SubagentHandback matcher, never a dispatcher member) is still started as a process. The five guards that already export an evaluator under another name
 * (C73 G9b: also loaded lazily, by `module` + `exportName`; no static import is left in this file) run in-process through the adapters below. Each adapter reproduces the
 * parse rule and the options of that guard's own direct entry, line for line, so the verdict cannot differ:
 *   budget, handover-size  `JSON.parse(raw || "{}")`; unparsable input exits 0.   slicing, advisor-prohibition  strict parse; unparsable exits 0.
 *   lifecycle-ready        its own `main(raw, { runner })`; unparsable input is a refusal.
 * No wrapper passes an option the direct entry does not pass (root directory defaults come from env and cwd, as there).
 */
const parseOrNull = (text) => { try { return JSON.parse(text); } catch { return null; } };

// C73 G9b (B13/D2): these five adapters take the guard's own exported evaluator, which the dispatcher imports only when the row runs (`module` + `exportName`),
// and return the `(input, ctx) => verdict` of the row. The parse rule and the options are the ones the static wrappers had, line for line.
const budget = (evaluateDispatchBudgetGuard) => (_input, ctx) => {
  const parsed = parseOrNull(ctx.raw || "{}");
  return parsed === null ? { exitCode: 0 } : evaluateDispatchBudgetGuard(parsed);
};
const handoverSize = (evaluateHandoverSizeGuard) => (_input, ctx) => {
  const parsed = parseOrNull(ctx.raw || "{}");
  return parsed === null ? { exitCode: 0 } : evaluateHandoverSizeGuard(parsed);
};
const slicing = (evaluateSlicingGuard) => (_input, ctx) => {
  const parsed = parseOrNull(ctx.raw);
  return parsed === null ? { exitCode: 0 } : evaluateSlicingGuard(parsed);
};
const advisorProhibition = (evaluateAdvisorProhibitionGuard) => (_input, ctx) => {
  const parsed = parseOrNull(ctx.raw);
  return parsed === null ? { exitCode: 0 } : evaluateAdvisorProhibitionGuard(parsed);
};
const lifecycleReady = (lifecycleReadyMain) => (_input, ctx) => {
  let stderr = "";
  const exitCode = lifecycleReadyMain(ctx.raw, { runner: ctx.runner, writeErrorFn: (text) => { stderr += text; } });
  return { exitCode, stderr };
};

// C71 S3 (ADR-0127 Decision 2): hooks.json registers one dispatcher process per tool family, so the `$comment` of each removed per-guard entry moves
// here, next to the row it explains, verbatim.
export const GUARDS = Object.freeze({
  // Dispatch budget (NVA-BUDGETGUARD-1, 2026-08-27). Counts a dispatched subagent's tool calls externally instead of trusting its self-report, and once the working cap is reached permits only closing acts -- so the dispatch stops BEFORE the harness cliff, at the one point where a handover is still possible. Measured motivation: three dispatches ran 62, 53 and 50 tool calls against a stated ~40-45 allowance, and one reported "34 logged" while the runtime recorded 62. The matcher is MATCH-ALL ON PURPOSE -- the budget is a count of ALL tool calls, so a matcher naming individual tools would undercount silently, the same failure class this file already paid for with NotebookEdit; the installed runtime treats an absent matcher, "*" and ".*" as match-all, and that was verified against the running binary rather than assumed, because a matcher the runtime does not recognise is a SILENT no-op that looks exactly like success. The orchestrating session is identified and exempted INSIDE the guard (subagent detection on transcript_path), never by the matcher, so this hook never limits the Elephant. CORRECTION (2026-08-27, same day): this registration first carried a match-all matcher, and it matched NOTHING -- a live dispatch made 34 tool calls without moving the counter once. The runtime binary does contain a match-all predicate accepting an absent matcher and the two wildcard literals, which is why the choice was believed proven; that predicate simply does not govern plugin PreToolUse matchers. Hooks DO reach subagents -- the same dispatch was refused mid-run by guard-lifecycle-ready on its Bash|PowerShell matcher, which is the control separating "hooks do not fire in subagents" from "this matcher is not honoured". The matcher now enumerates, using the identical alternation construction every other working matcher here already uses, deliberately wider than any single agent's toolset because undercounting is the failure this guard exists to prevent. Wired by the source checkout's wire-dispatch-budget-hook.mjs; see hooks/guard-dispatch-budget.mjs. C28 (AC-108): SendMessage joins the list, because a resume of a stopped Critic is a SendMessage of the orchestrator, and the guard admits only the generated resume text of the Critic's recorded grant (DISPATCH-BUDGET-CRITIC-RESUME-NOT-GENERATED); the payload fields tool_input.to and tool_input.message are those of the Claude SendMessage tool. S3: the "matcher" is now the list of tools whose TOOLS row names "dispatch-budget" below.
  "dispatch-budget": { file: "guard-dispatch-budget.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: true, module: "guard-dispatch-budget.mjs", exportName: "evaluateDispatchBudgetGuard", adapt: budget },
  // Worktree-isolation count check (NVA-W7-WORKTREECOUNT, 2026-08-29). Compares a pre/post `git worktree list` count around an isolation:"worktree"-flagged Agent/Workflow dispatch and surfaces a mismatch as a stderr warning (exit 1, never blocks -- it cannot un-launch a dispatch that already ran). Matcher is match-all for the same reason guard-dispatch-budget.mjs's is: the check needs to observe the FIRST tool call after a dispatch launches, whatever tool that happens to be, not just another dispatch call. See lib/worktree-count-check.mjs for the tested comparison logic and backlog/items/2026-08-25-workflow-tool-isolation-worktree-never-created-a-worktree-this-session.md for the incident this closes the detection gap for.
  "worktree-isolation": { file: "guard-worktree-isolation.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: true, module: "guard-worktree-isolation.mjs" },
  "lifecycle-ready": { file: "guard-lifecycle-ready.mjs", args: ["--runner", "claude"], timeoutSec: null, standDown: "own", mustRun: false, module: "guard-lifecycle-ready.mjs", exportName: "main", adapt: lifecycleReady },
  "gate-strength": { file: "guard-gate-strength.mjs", timeoutSec: null, standDown: "own", mustRun: false, module: "guard-gate-strength.mjs" },
  git: { file: "guard-git.mjs", timeoutSec: 10, standDown: "own", mustRun: false, module: "guard-git.mjs" },
  push: { file: "guard-push.mjs", timeoutSec: 30, standDown: "exit0-unenrolled", mustRun: false, module: "guard-push.mjs" },
  testpath: { file: "guard-testpath.mjs", timeoutSec: 20, standDown: "exit0-unenrolled", mustRun: false, module: "guard-testpath.mjs" },
  devplan: { file: "guard-devplan.mjs", timeoutSec: 20, standDown: "exit0-unenrolled", mustRun: false, module: "guard-devplan.mjs" },
  "consent-lock": { file: "guard-onboarding-consent-lock.mjs", timeoutSec: 20, standDown: "exit0-unenrolled", mustRun: false, module: "guard-onboarding-consent-lock.mjs" },
  "el01-tripwire": { file: "guard-el01-tripwire.mjs", timeoutSec: 20, standDown: "exit0-unenrolled", mustRun: false, module: "guard-el01-tripwire.mjs" },
  "handover-size": { file: "guard-handover-size.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: false, module: "guard-handover-size.mjs", exportName: "evaluateHandoverSizeGuard", adapt: handoverSize },
  // Dispatch preflight (2026-08-06). The FIRST matcher in this family that covers the subagent tool at all -- until now the role contracts in roles/ and templates/prompts/ were prose an Elephant could simply not open, and on 2026-08-06 one did not: a hand-written Critic briefing carried a claims list, a hunt list and a rerun-commands list, all three forbidden verbatim by critic-review.md. Both tool names are matched deliberately (`Task` in Claude Code, `Agent` elsewhere): a matcher naming the wrong tool is a SILENT no-op, the exact failure class this file already paid for with NotebookEdit. Structural check only -- it catches the accident, not a reworded steer; see hooks/guard-dispatch.mjs.
  dispatch: { file: "guard-dispatch.mjs", timeoutSec: 330, standDown: "exit0-unenrolled", mustRun: false, module: "guard-dispatch.mjs" },
  // Dispatch slicing nudge (NVA-B-SLICING-WIRE-1). Claude-only attended wiring for the non-blocking orchestrator slicing advisory. Wired by the source checkout's wire-slicing-hook.mjs.
  slicing: { file: "guard-slicing.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: false, module: "guard-slicing.mjs", exportName: "evaluateSlicingGuard", adapt: slicing },
  "advisor-prohibition": { file: "guard-advisor-prohibition.mjs", timeoutSec: 10, standDown: "exit0-unenrolled", mustRun: false, module: "guard-advisor-prohibition.mjs", exportName: "evaluateAdvisorProhibitionGuard", adapt: advisorProhibition },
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

/**
 * The guard ids a Claude PreToolUse array reaches for `tool` (S3 wiring: hooks.json registers one dispatcher process per family, so which
 * guard a tool reaches is read from the matcher PLUS this table, never from the command alone). An entry whose matcher names the tool
 * reaches the table's guards for the tool through a `pretool-dispatch.mjs` command, and the guard named by the command through any other
 * command; the same answer holds for the per-guard wiring before S3, so a pin written on it passes on both manifests. `table` is a
 * parameter only so a pin can feed it a deliberately broken table.
 */
export function guardIdsReaching(entries, tool, table = { GUARDS, TOOLS }) {
  const reached = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (typeof entry?.matcher !== "string" || !entry.matcher.split("|").includes(tool)) continue;
    for (const hook of Array.isArray(entry.hooks) ? entry.hooks : []) {
      const command = String(hook?.command ?? "");
      if (command.includes("/hooks/pretool-dispatch.mjs")) {
        if (Object.hasOwn(table.TOOLS, tool)) reached.push(...table.TOOLS[tool]);
      } else {
        reached.push(...Object.entries(table.GUARDS).filter(([, row]) => command.includes(`/hooks/${row.file}`)).map(([id]) => id));
      }
    }
  }
  return reached;
}
