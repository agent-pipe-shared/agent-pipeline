# w335 — the default size budgets 500 and 2,500 no longer open the size-budget class (candidate 33, architecture topic, change 3)

Binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Source: `specs/sprint-alfred-epic/plans/architecture-bounds-verification-2026-11-19.md`, section C.2, F row 3, G.1 decision 2 (the PO took the document's recommendation: retire the default numbers).

## What it does

- `evaluateSizeBudgets()` in `plugins/pipeline-core/scripts/architecture-fitness.mjs`: when the fitness model carries no `sizeBudgets` object (absent, `null`, or not an object) it returns `{ configured: false, budgets: { maxFileLines: null, maxModuleLines: null }, overBudget: [] }` and reads no file. The constants `DEFAULT_MAX_FILE_LINES = 500` and `DEFAULT_MAX_MODULE_LINES = 2500` remain only as the fallback for the one side a configured object leaves unset, exactly as before (a project that wrote `{ maxFileLines: 10 }` still gets 2500 for modules).
- A configured object is evaluated exactly as before; its result gains one additive key, `configured: true`.
- Effect on the two callers, with no edit to them: `evaluateArchitectureFitness()` stores the empty advisory as `sizeBudgetAdvisory` (the schema `schemas/pipeline.fitness-evidence.v1.json` types it only as `object`, validated in the fitness test); `measureArchitecture()` in `architecture-boundary-check.mjs` sees `overBudget.length === 0`, so it lists no `size-budget` report-only class, and its `measurement.budgets` / per-module `budget` carry `null` instead of the unmeasured numbers (`source` stays `"default"`).
- Tests changed in the same slice: `architecture-fitness.test.mjs` (the two cases that pinned the defaults now state the same fixtures under an explicit configured budget; new cases: unconfigured stays closed for `{}`, `undefined`, `null`, `undefined` value and a non-object value; configured is evaluated as before and says so; the repository's own evidence carries the empty advisory and still validates against the schema), `architecture-boundary-check.test.mjs` (ABC10 pinned the numbers; new ABC11b: 501-line file and a 2,700-line module, no open class, size still measured). `architecture-verdict-label.test.mjs` uses `size-budget` only as an example class name for hand-built labels and needed no change.

## Trace (who reads the advisory or compares labels)

- `sizeBudgetAdvisory` is read only by tests; no code, digest or stored evidence includes it. `evaluateSizeBudgets()` has one production caller besides the evidence builder: `measureArchitecture()`.
- The `size-budget` label entry exists only in `measureArchitecture()` and is printed by the baseline-architecture suite; `verify-evidence-producer.mjs` `architectureProjectionForRun()` reads the label from that suite's own retained log and never recomputes it. `architecture-adoption-orientation.mjs`, `close-quality-readback.mjs` and `closeArchitectureFitnessDisposition()` read the recorded fitness projection `outcomes` (non-pass property classes), which never contained the size advisory. `architecture-push-currency.mjs` does not touch fitness evidence. `architecture-measure.mjs` evaluates twice, both times freshly, and compares neither with a stored value.
- Nothing compares a stored label, advisory or digest with a freshly computed one, so the stop condition did not apply. A stored historical label that lists `size-budget` is read verbatim and is not invalidated.

## Checks (clone of the applied chain, one suite at a time)

- `architecture-fitness.test.mjs`: 75 of 75 (RED before the change: 3 failed, 72 passed).
- `architecture-boundary-check.test.mjs`: 29 of 29. `architecture-verdict-label.test.mjs`: 9 of 9. `verify-evidence-producer.test.mjs`: 63 of 63. `architecture-close-disposition.test.mjs`: 3 of 3. `close-quality-readback.test.mjs`: 22 of 22. `architecture-design.test.mjs`: 38 of 38. `architecture-entry-readiness.test.mjs`: 43 of 43.
- The check file `w335-retire-default-size-budgets.check.test.mjs` asserts the patch exists, applies to the repository root and touches only the four named files.

## Not changed / not proven

- `architecture-boundary-check.mjs` (another slice of the wave edits it) and every doc: no document in `docs/`, the skills, guardrails or templates names the numbers; only the draft ADR `docs/adr/draft-modular-design-by-default-with-size-budgets.md` does, and it stays a draft. `runner-capabilities.mjs` mentions "size-budgeted" for an unrelated preflight envelope and needed no edit.
- A project that configured an empty `sizeBudgets: {}` is treated as configured (the boundary check already labels it `fitness-model`), so it still gets both fallback numbers as before. No writer in the Pipeline emits an empty object.
- A downstream reader that treats `budgets.maxFileLines` as always numeric would meet `null` for an unconfigured repository; none exists in the plugin or the harness.
- The RED run was made for the fitness test file only; the boundary-check cases were first run after the change. No full Verify and no Critic run.
