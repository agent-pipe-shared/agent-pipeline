# c72 w2-r0 — the pins that asserted the pre-wave-1 output follow the delivered behaviour

Applies AFTER the C72 wave-1 chain (the 11 held patches `c72-w1*`): it is a delta on that chain and does not apply to a checkout without it (`apply --check` on the chain-applied integration clone: exit 0).

## What it changes (test files only, no production code)

- `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs`
  - spawn entry keys now `[entryId, model, prompt, subagent_type, tool]` (finding B5, C72 W1-D).
  - Critic briefing and Antigravity envelope carry 12-character ids (finding B27, C72 W1-D): the Re-critic (MP-07) line, the enumerated commits line, the `commit:` envelope rows, the `ruleset-sha:` row and the diff commands now expect `slice(0, 12)` values. No regex accepts both lengths.
- `plugins/pipeline-core/hooks/hook-governance-scope.test.mjs`: the runtime hook list includes `proof-wait-stop-check.mjs` (the new Stop hook, finding B10, C72 W1-E1).

## Why

Measured red on the integrated state because they pinned the old behaviour. Red before (clone at the chain base): `prepare-dispatch.test.mjs` 4 of 76 failed (a split correction round gets one filled briefing per entry...; Antigravity gets the template's paths-only envelope...; C28 the briefing names the review paths and a diff command...; C70-K critic-round prepare on Claude...), `hook-governance-scope.test.mjs` 1 of 9 failed (RC03C008, "unadmitted runner wiring: proof-wait-stop-check.mjs"). Two further assertions in the same split-round and Antigravity cases (enumerated commits, `ruleset-sha`) surfaced only after the first ones were fixed and follow the same B27 change.

## Checks (clone, one suite at a time)

- `prepare-dispatch.test.mjs`: 76 of 76 pass, exit 0.
- `hook-governance-scope.test.mjs`: 9 of 9 pass, exit 0.

## Not changed / not proven

- No production code, no other case. No other case in the two suites was red.
- Criterion binding AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
- The full Verify and integrated review were not run (Coordinator).
