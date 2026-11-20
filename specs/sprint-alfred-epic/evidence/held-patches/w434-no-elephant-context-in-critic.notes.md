# w434 — the post-compact re-grounding injects no Coordinator context into a Critic (candidate 33, friction slice C33-FR4)

Closes the findings T20 (4) and T23 (6) of `specs/sprint-alfred-epic/plans/c33/po-topics.md` and the peer-session finding Glossover 4: after a context compaction, the SessionStart hook
`plugins/pipeline-core/hooks/post-compact-reground.mjs` put "Active duty: Coordinator", the validated continuity projection and a verbatim excerpt of `docs/state.md` into two running Critics, although
`docs/state.md` is a bound exclusion of the Critic's input and a Critic must never receive Elephant context.

Criterion binding: AC-108 is the closest existing accepted criterion (the compact re-grounding projection); no new criterion is added. The PRD and the Spec are unchanged.

## What it changes

- `hooks/post-compact-reground.mjs`:
  - new exported pure `isCriticSubagentSession(input)`. A Critic is identified ONLY by the runner's native subagent identity that the other hooks already trust: a usable `agent_id`
    (`classifyDispatchBudgetCaller` of `lib/dispatch-budget-core.mjs`, kind `subagent`, the same classification `guard-advisor-prohibition.mjs` and the budget guard use) together with an `agent_type` of
    `critic` or `critic-high-risk`, with or without the `pipeline-core:` prefix (the same role set and prefix rule as `lib/critic-source-return.mjs`). No text, no free-text role field, no other key is read.
  - `decideOutput` returns, for an identified Critic, the same host payload shape with one neutral line that names the Critic's own briefing as its only input. It reads no state file and `docs/state.md`, builds no
    continuity projection (`projection: null`), and adds no active duty, fan-out, item-delivery or parallel-reminder line.
  - No other session changes: the output of every other input is byte-identical (the same code path, untouched).
- `hooks/post-compact-reground.test.mjs`: six new cases (PCR034 to PCR039): a Critic of each of four type spellings (English and German runtime) gets no Coordinator text, no
  `docs/state.md` marker, no continuity projection and names its briefing; the real CLI with a Critic payload prints the same and exits zero; an Elephant session (no identity keys) keeps the exact Coordinator text,
  and sixteen payloads that are not positively a Critic (another role, a type without or with a blank, non-string or null `agent_id`, no role marker, near names, wrong case, array or number type, a doubled
  prefix, non-native fields such as `role`, `agent`, `agentType`) produce output byte-identical to the Elephant baseline.

## Why this identification, and the safe direction

The SessionStart payload of a subagent carries the same native `agent_id` and `agent_type` keys the budget, advisor and receipt hooks read on their events. Nothing else in the hook input names a role, and a role is never guessed from
text. A session that cannot be identified keeps today's behaviour: a mis-identified Elephant would lose its handover context after a compaction, while an unidentified Critic only repeats the present behaviour. The
check is deliberately strict (`agent_type` without a usable `agent_id` is not identified).

## Checks

- Red before the change (unchanged hook): `post-compact-reground.test.mjs` 5 failing (the four Critic type cases and the CLI case), 34 passing, 39 total.
- Green after: 39 of 39 (`node scratch/agent-out/test-in.mjs <clone> plugins/pipeline-core/hooks/post-compact-reground.test.mjs`).
- `w434-no-elephant-context-in-critic.check.test.mjs`: patch present and non-empty, `git apply --check` against the repository root (skipped, not failed, when the repository state does not take it), and only the two hook files touched.

## Not changed / not proven

- Other SessionStart hooks (`staleness-check`, `setup-check`) and other roles (a Goldfish compacting) are untouched; only the Critic is named by the findings. A Goldfish still gets the Coordinator re-grounding.
- No live Claude run was made: that a real compacted Critic child receives `agent_id` and `agent_type` in its SessionStart payload rests on the documented common input fields and on the identical keys other hooks already
  trust, not on a captured SessionStart payload of a Critic. If a runner omits them the Critic stays unidentified and gets today's text (see above).
- Codex and Antigravity runners use other hooks and are not covered.
- No new schema, status value, writer or lib file; no kernel list entry is needed (the hook imports only the existing `lib/dispatch-budget-core.mjs`).
- Not the full Verify run; no Critic review.
