# c72-w2rt1 — batch preparation retires a dead-owner lock and retries, build heals settled states, children boot compactly

Applies after the C72 wave-1 chain plus W2-R0 (the patch is the delta `6227f6ec8553f19235be75230171c48b8c6cac14..HEAD` of the slice clone and edits files that chain also edits; against the real checkout it does not apply before that chain). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Intake rows B25, C20, C29, C13, B13 (C15 named as a follow-up only).

## What it changes

- B25, `scripts/prepare-dispatch.mjs` `prepareGoldfishBatch`: a package that stops with `DBG-PROBE-REGISTRY-LOCK-HELD`, `DBG-RULESET-LOCK-HELD` or `SDC-LOCK-HELD` makes the batch run the registry's own `session-authority-repair.mjs heal` (retires a lock whose owner is provably gone, keeps a live one) and try that package again, at most twice, with a short pause. A final heal runs in a `finally` block when a lock was met. Every package that still names the lock carries ONE identical repair, and the batch stop prints it once. A progress line per package goes to stderr (`deps.progress` in tests). A batch with no lock stop runs exactly the steps it ran before.
- C20, `scripts/dispatch-briefing-support-2.mjs`: a build (never the read-only probe) runs `routine-repair run heal` itself when settled pending states exist and no other dispatch runs; the warning becomes `DBG-SETTLED-PENDING-HEALED` and no `preDispatch` step is printed. A failed heal or a running dispatch keeps the old printed command. Injected `settledPending` without `healSettled` (every earlier test) keeps the old behaviour.
- C29, `lib/pipeline-start-preflight-core.mjs` `scopePreflightToRole`: for roles goldfish and critic an `architectureOrientation` block that is `unavailable`, `blocked` or names `ARCH-CONTINUITY-SOURCE-UNRESOLVED` is reduced to its status plus `withheldForRole`, and `roleScope.coordinatorActionsWithheld` lists it. A recorded or adopting orientation is kept whole (existing cases at `pipeline-start-preflight.test.mjs` 949-959 stay green).
- C13: the two model-role references state that `MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED` is expected and blocks nothing, and name the route form the selector admits (`--task-route duty.implement`, `availableTaskRoutes` in a refusal, `profile.<name>.<effort>` admitted).
- B13, `hooks/pretool-dispatch.mjs`: the governance-scope and authority-trace modules are imported lazily (only a row that can stand down, or the opt-in trace, loads them).
- New pin `lib/pins/batch-dispatch-preparation-prepares-every-package.test.mjs` (6 cases) and one case in `dispatch-briefing.test.mjs`.

## Checks (slice clone, one suite at a time)

- new pin 6 of 6 (RED first: 5 of 6 failed on the missing behaviour); `dispatch-briefing.test.mjs` 277 of 277; `prepare-dispatch.test.mjs` 76 of 76; `pipeline-start-preflight-enforcement.test.mjs` 19 pass 0 fail (20 counted); `pretool-dispatch.parity.test.mjs` 78 of 78; `pipeline-start-preflight.test.mjs` 125 of 125.
- hook-bench `--dispatch` (Linux, 5 runs): dispatcher median Edit/Write/Read 390/396/384 ms before, 432/473/465 ms after, while the separate-process figure moved 386/395/386 to 438/461/483 ms in the same runs: the machine was slower in the second run, the lazy imports show no measurable gain here.

## Not changed / not proven

- B13 is not proven to be fixed: the static imports of the guard table (`pretool-guard-table.mjs`, a protected-path neighbour outside this slice) and `guard-run.mjs` dominate the base cost; only lazy loading of those would cut it. Windows was not measured.
- C15 (the long remedy text in `lib/guard/evaluate.mjs`) belongs to another slice: follow-up only. C29's "one preflight per Critic" and the Critic bootstrap bundle are not changed. `MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED` in `model-role-bootstrap.mjs` itself is untouched (the readback field is already informational since W1-I).
- The batch takes no lock itself (the registry lock is only read); the live-owner case is bounded retries, not a wait. `SDC-LOCK-HELD` inside a Goldfish child is not changed.
- C20's order: the heal logic was written before its test case (the pin cases for B25, C29, B13, C13 were RED first). The new suite file needs registration in `harness/verify-suites.json` and the capability inventory (follow-up).
