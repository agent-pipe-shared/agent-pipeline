# c66-tg — the usage-ledger timeline drops inherited Codex child lines and degrades to a typed partial result (T12); per-bucket tokens (T1/T18) NOT built

Apply order: this patch is the delta on top of the held patch c66-int (and everything before it); it edits the same files and does NOT apply to a checkout without c66-int. Apply c66-int first, then this one.
The patch touches only `plugins/pipeline-core/lib/usage-ledger-core.mjs`, `plugins/pipeline-core/scripts/usage-ledger.mjs` and `plugins/pipeline-core/scripts/usage-ledger.test.mjs`.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. Plan: toil sweep T1, T12, T18; sink S9.

## What it changes (T12 only)

- A Codex child rollout (its `session_meta` carries `forked_from_id`, or a `source.subagent`) begins with the parent's lines. `--timeline` now drops every record before the child's OWN `task_started` (the first one stamped at or after the child's session start) and keeps the child's `session_meta`.
  Without a recognisable child marker, a usable start time or an own `task_started`, nothing is dropped (not guessed).
- `--timeline` reads at most 100000 non-empty lines (`TIMELINE_MAX_LINES`); further lines are counted, not parsed. The result gains a `partial` field: `null` when the file was read whole, else
  `{unreadLines, lineCap, inheritedRecordsSkipped}`. The text output adds `Partial result: N line(s) beyond the 100000-line cap were not read.` and `Inherited parent records skipped: N`.
- Added field only: the other keys of the timeline JSON are unchanged.

## Checks

RED (clone, before the production edit): `usage-ledger.test.mjs` 2 of 44 failed (inherited parent response 7000 counted next to the child's 100; no `partial` field).
GREEN: `usage-ledger.test.mjs` 44 of 44 (2 new C66-TG cases: child rollout with inherited lines plus a non-child control; a 100053-line synthetic rollout). All fixtures are synthetic.

## Not changed / not proven (STOP CONDITION: the buckets are missing)

- NOT BUILT: the per-bucket token summary (product / review / admin) and the per-phase split. The ledger has no role or dispatch classification to derive them from: the only classification it holds is the actor, `main` versus `subagent:<basename>`
  (from the path, `actorFromSegments`). A subagent transcript carries no agent type or role, so Goldfish implementation and Critic/readiness/advisor children cannot be told apart, and no phase boundary or command marker is recorded in the usage path.
  What it would need: the agent type of each subagent file (for example the `subagent_type` of the parent's Task call joined to the child transcript, or a sidecar record per child) and a phase marker source (close/push command markers in the main transcript). A `main` = admin versus `subagent` = product plus review split could be built from the existing actor alone, but the briefing asked for three buckets and a stated classification, so this was left to the coordinator.
- The child-rollout marker (`forked_from_id` / `source.subagent`) and the "own task_started is the first one at or after the child's session start" rule are assumptions from the briefing's description; they were not measured against a real rollout (no real content used).
- The 100000-line cap is a chosen constant; the byte limit (`TIMELINE_MAX_BYTES`) still refuses a file above 512 MiB with `timeline-input-unreadable`. The unknown cause of the original "no usable schema" on a real rollout was not reproduced.
- No new test file besides the briefed check; cases are in the registered `usage-ledger.test.mjs`. The full Verify was not run.
