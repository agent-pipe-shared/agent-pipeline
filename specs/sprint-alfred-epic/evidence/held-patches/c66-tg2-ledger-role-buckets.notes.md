# c66-tg2 — the usage ledger classifies subagents by their recorded agent type and reports tokens per bucket and per phase (C66, toil T1/T18)

Applies AFTER the held patch c66-tg (it edits the same three files and is the delta `e49603536..HEAD` of the slice clone). It does not apply to a checkout without c66-tg.
Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds (`usage-ledger.mjs --timeline <file> [--json]`)

- Role buckets. Claude main transcript: its own turns are `admin` (source `main-session`); each direct child `<session>/subagents/agent-*.jsonl` is joined to `agent-*.meta.json` beside it and classified by `agentType`
  (the field `native-goldfish-host-finalizer.mjs` reads, same file location): `goldfish-*` = `product`; `critic`, `readiness-reviewer`, `plan-verifier`, `consult-advisor` = `review`; the `pipeline-core:` prefix is optional.
  Any other or missing type is `unclassified` (source `unclassified`), counted and named (`name`, `agentType` or null). A subagent file passed directly is classified by its own meta file.
  Codex: a top-level rollout is `admin`/`main-session`; a child rollout (the TG child marker) uses the role its `session_meta` records (`agent_role`, `source.subagent.agent_role` or `source.subagent.thread_spawn.agent_role`), source `rollout-field`, else `unclassified`.
  Output: `roleBuckets.buckets[]` (bucket, source, input/cache-read/cache-write/output tokens, responses, sources) and `roleBuckets.unclassified[]` in the JSON; a "Role buckets" block and an "Unclassified:" line in the text.
- Phases (Claude main transcript only; `null` elsewhere). One constant, `PHASE_MARKERS` (plan-approval, dispatch-briefing, critic-dispatch, verify, close, push-gate), matched on the Bash commands of the main transcript; printed in the output as "Phases (markers: ...)".
  A response (main or subagent, placed by its timestamp) belongs to the last marker strictly before it, so the turn that issues a marker is still in the earlier phase; earlier responses are `before-first-marker`, a response without timestamp is `no-timestamp`.

## Checks

- RED first (inside the clone, before any production edit): `usage-ledger.test.mjs` 44 of 47 pass, the three new C66-TG2 cases fail (`roleBuckets`/`phases` absent).
- GREEN: `node scratch/agent-out/test-in.mjs scratch/agent-out/c66-tg2 plugins/pipeline-core/scripts/usage-ledger.test.mjs`: 47 of 47 pass, exit 0 (three new cases: bucketing incl. unclassified and the direct subagent file; phases; Codex child role).
- `c66-tg2-ledger-role-buckets.check.test.mjs`: patch non-empty, touches only the three ledger files. `apply --check` on the c66-tg clone: exit 0 (exit 1 on the real checkout is expected until c66-tg is applied).

## Not changed / not proven

- The table and `--row` modes are unchanged (the buckets live in `--timeline`, the only mode with JSON output).
- Nested subagents (`subagents/workflows/wf_*/**`) are not joined; only direct children are read.
- The Codex role field names are the ones listed above; no real rollout was opened, so which of them a real child rollout carries is not measured (an absent field means `unclassified`).
- The `PHASE_MARKERS` patterns follow the script names of the briefing and were not checked against every phase script's real name; a Codex or Antigravity main transcript gets no phase split.
- Synthetic fixtures only. No Verify, Critic or PO acceptance was run.
