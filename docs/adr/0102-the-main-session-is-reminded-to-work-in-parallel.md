# ADR-0102: the main session is reminded to work in parallel

> Agent-Pipeline · Sprint Alfred · 2026-11-14

**Status:** accepted (2026-11-14, PO tile "idea one", register D254). Built in candidate 29e. Not yet used on a consumer repository.

**Context source (PO, 2026-11-14):** the PO asked agents to parallelize actively, and asked how that behaviour gets into a durable reminder that tells the agent again every few turns what to do. Of the proposed ideas the PO chose a short reminder from the hooks, preferring an existing hook over a new one.

## Context

A main session tends to fall back to serial work after a while: one read per message, one scout after another, test files run one by one. A rule in a role file is read once at bootstrap and fades from the context. The hooks already run at session start, after a compact and before every tool call, so they can repeat a short line without a new hook.

## Decision

1. **One short text,** `PARALLEL_REMINDER` in `plugins/pipeline-core/lib/parallel-reminder.mjs`: send independent read-only calls together, run independent read-only scouts and test files in parallel; the limits (never two heavy test suites at once, one write dispatch per message, no write to the tree while a write dispatch runs) are part of the same line.
2. **Three existing hooks carry it, no new hook:**
   - `hooks/setup-check.mjs` (SessionStart `startup|resume|clear`) emits it as context when it has no setup message to give;
   - `hooks/post-compact-reground.mjs` (SessionStart `compact`) appends it as the last line of the re-grounding;
   - `hooks/guard-dispatch-budget.mjs` (PreToolUse) adds it on every N-th tool call of the main session.
3. **Context only.** The every-N output carries `additionalContext` and never a `permissionDecision`: an `allow` would skip the user's permission prompt for that call. The reminder decides nothing.
4. **N is configurable** as `session.parallel_reminder_every` in `pipeline.user.yaml`, an integer from 0 to 1000; 0 turns the reminder off at all three points; absent or invalid means 25. The V3 validator and `scripts/pipeline-user-v3.schema.json` accept the key; `keep_awake` stays required in `session`.
5. **The counter is lock-free and fail-open:** one byte per main-session call in `<git-common-dir>/agent-pipeline/dispatch-budget/orchestrator-seen/<session>.calls`; the file size decides. Any error means no reminder; parallel calls can move a reminder by one call. Subagents are not counted.

## Consequences

- Claude Code gets the reminder at all three points.
- Codex gets it after a compact only where its session-start hint carries the compact text; its session start and every-N reminder are not wired. Antigravity has no SessionStart hook and no budget guard here. The reminder is therefore not runner-neutral, and is not reported as such.
- The budget guard's hook matcher does not cover every tool (for example Agent, Workflow and MCP tools), so N counts only the matched calls.

## Amendment 2026-11-20: serial work on independent packages needs a stated reason

**Source (PO, 2026-11-19, retro of a greenfield run):** the session had independent modules and knew that worktree isolation works, yet chose the serial route and lost hours. The PO's rule: parallel work is the standard for everything; serial needs a stated reason; this must be prevented in the future.

**Cause found in the product (read from the sources):** the slicing nudges of `hooks/guard-slicing.mjs` (both triggers) and `hooks/native-slicing.mjs` told the agent that "sequential work needs no justification", the opposite of the rule, and the reminder named only limits.

**Decision.**
6. `PARALLEL_REMINDER` carries one more sentence: choosing serial for independent work needs a one-line stated reason (a dependency, a shared write scope, isolation not granted). The limits of Decision 1 are unchanged.
7. The three slicing nudge texts say "never a gate" instead of "never a requirement" and replace "needs no justification" by the same stated-reason sentence. They stay `additionalContext` only (Decision 3); no ledger entry, no refusal, no counter changes.

**Aligned in candidate 33 (PO decision 2026-11-20):** MP-11 no longer sets a 3 to 5 agent default and tooling-policy T6 no longer calls parallel execution opt-in; both now follow the Operating Model (no fixed ceiling, serial work on independent packages needs a stated reason), in the English text and in the German reference of the model policy.

**Not changed here, left to the PO** (candidate 33 topic list): the wording of the one-writer-per-message limit, worktree isolation by default (it needs the briefing generator to prepare the worktree route and the measurement of the Claude worktree probe), and the hard stop after a single-entry `git worktree list`.
- `lib/parallel-reminder.mjs` joins the never-liftable kernel paths, since a kernel hook imports it.

## Clarifications of 2026-11-20

Wording only (PO, 2026-11-20): no hook, guard, generator or runtime behaviour changes and no new refusal. The three points left open above are stated once in `plugins/pipeline-core/skills/pipeline-start/references/workflow-dispatch.md`:

- **One writer per message.** A write dispatch is one Agent call per message; fan-out is several messages in a turn, each with one Agent call. Read-only scouts may share a message, and independent read-only tool calls are sent together. The reminder states the limit as text; the effect found in the code is the session registry lock, where a start still refused after the bounded retry because a sibling start holds it consumes nothing and is sent again after the running start has settled.
- **Worktree isolation is not the default.** Disjoint write scopes use the host-commit route in the shared tree; an isolated worktree or clone is for overlapping scopes or self-committing slices, with the expected path and SHA, the containment check before any `checkout --detach`, and the start from the LOCAL `origin/HEAD`. Whether isolation should become the default is open and decided by the PO after the Claude worktree probe was measured.
- **Hard stop after a single-entry worktree list.** After launching a worktree-isolated dispatch, a `git worktree list` with one main entry means isolation was not granted; further worktree-isolated dispatches stop for the session and the remaining work is serialized through the shared tree or re-briefed as a non-isolated dispatch.
