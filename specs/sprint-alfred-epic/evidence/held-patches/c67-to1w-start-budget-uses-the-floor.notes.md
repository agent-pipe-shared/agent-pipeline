# c67 TO1W — the package build path passes the estimate floor into the start budget (candidate 67, toil sweep T38 wiring)

Edits `plugins/pipeline-core/scripts/dispatch-briefing.mjs`, `plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs`, `plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs` and `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs` only. Criterion binding: AC-175 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

**Required order.** The patch is the delta `8a799368e6e1c45dea7b31cf1c67f45f1d1cd0c7..HEAD` of the slice clone `scratch/agent-out/c67-to1w`, whose base already contains the held patch `c67-to1-budget-counts-the-checks`. Apply `c67-to1-budget-counts-the-checks.patch` first, then this one. Against the real checkout alone it does not apply (expected); against the clone `scratch/agent-out/c67-to1` `git apply --check` exits 0.

## What it adds

- `packageBindingOptions` (`dispatch-briefing.mjs`) adds `estimateFloor: estimateFloor(pkg)`; `estimateFloor` is imported through the existing re-export route of `dispatch-briefing-support-1.mjs` (next to `packageAdvisories`).
- `generateDispatchBinding` (`dispatch-briefing-support-2.mjs`) passes `options.estimateFloor` as the fourth argument of `toolBudgetFor`. A binding built without a package (no `estimateFloor` option) is unchanged.
- The floor formula, the T16 bounds and `MAX_GRANT` are untouched.

## Why

The delivered TO1 patch gave `toolBudgetFor` a floor argument but no caller passed one, so a package with many targeted checks and a low estimate still started with the tier default.

## Tests

Two new cases in `dispatch-briefing.test.mjs` (`C67 TO1W T38 (wiring)`): (1) a built package with 3 paths and 14 checks (floor 87) and estimate 10 renders field-6 budget 105 (`ceil(1.2 x 87)`, not from 10); the same package with estimate 100 renders 120; 4 checks, 3 paths, estimate 10 (floor 37, 45 after the factor) stays at the tier default 80; (2) `generateDispatchBinding` with `estimateFloor: 87` and estimate 10 gives 105; without a floor, or without a floor and estimate, the tier default. Note: the briefed 4 checks / 3 paths example has a floor too small to rise above the 80 tier default for the implementor, so the distinguishing case uses 14 checks.

RED against the original code (`--test-name-pattern=TO1W`): `tests 2 / pass 0 / fail 2 / exit 1` (actual 80, expected 105 in both). GREEN after the change: `dispatch-briefing.test.mjs` `tests 243 / pass 243 / fail 0 / exit 0` (clone commit `185e3da70`).

No existing budget case changed: none restated, none weakened.

## Not changed / not proven

- No other suite was run (pin suites reading the briefing text were not run).
- Only the clone's `dispatch-briefing.test.mjs` was run; the patch was not applied to the real checkout (it depends on TO1).
- The floor stays an uncalibrated heuristic.
