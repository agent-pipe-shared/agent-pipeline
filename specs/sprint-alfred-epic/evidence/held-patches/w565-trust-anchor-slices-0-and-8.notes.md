# w565 — trust-anchor design slices 0 (rest) and 8: drop an unused facade name, repoint one dynamic import to the core (candidate 33)

Stacked on the candidate 33 chain; base is clone commit 52b87954a. It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What changed (three files, 3 lines)

- `lib/calibration-verify-commit-transition.mjs`: the import from `../scripts/pipeline-state.mjs` no longer names `retireDeadCalibrationContinuityLock` (the file never referenced it elsewhere; checked with rg). `inspectValidatedCalibrationSourceWitness` stays, so the file stays in `LIB_INVERSION_OFFENDERS` until a later slice.
- `lib/pre-commit-hook-install-core.mjs`: the dynamic import of `isLateVerifyRecoveryLifecycle` now resolves `pipeline-state-plan-approval-core.mjs` under `PLUGIN_LIB_DIR` instead of `pipeline-state.mjs` under `PLUGIN_SCRIPTS_DIR`.
- `lib/guard-maintenance-window-kernel-closure.test.mjs`: the `DYNAMIC_IMPORT_EDGES` row for that file replaces `../scripts/pipeline-state.mjs` with `./pipeline-state-plan-approval-core.mjs` (same position, same count).

## Why

`isLateVerifyRecoveryLifecycle` is defined in `lib/pipeline-state-plan-approval-core.mjs`; `scripts/pipeline-state.mjs` only imports and re-exports it. The lib file therefore had no reason to reach a script.

## Why the import stays dynamic

The import sits inside a template string that renders the installed pre-commit hook; it runs in the hook process against the installed runtime snapshot, next to its sibling dynamic imports (including `plan-spec-state-v2.mjs`). The snapshot copies the whole lib tree, so the core is present there. A static import would belong to the generator module, not the hook text, so none was introduced.

## Not changed

- `scripts/pipeline-state.mjs`, onboarding-continuity, session-authority files and `architecture-boundary-check.test.mjs` (trust-anchor slice 1 works there).
- No boundary-policy exception, no kernel-list entry, no export, error code or message. No test weakened; the one edited test row follows the new structure.

## Suites run in the clone (one at a time)

calibration-verify-commit-transition 14/14; pre-commit-hook-install 73/73; pre-commit-hook-install.trust-anchor-bootstrap plus trust-anchor-bootstrap-circularity.repro 7/7; guard-maintenance-window-kernel-closure 1/1; guard-maintenance-window (lib and scripts) 17/17; architecture-boundary-check 56/56.

## Not proven

- The remaining suites that mention these files (hook readiness, refresh, preflight consumers) were not run; the full Verify is the Coordinator's.
- No Critic has read this kernel-adjacent change; review is a batch gate and stays pending.
- A live installed hook was not exercised beyond the install suites.

## Check file

`w565-...check.test.mjs` is a plain node:test file: the patch exists and is non-empty, touches only the three files, drops the name from the import, no added hook-core line names `pipeline-state.mjs`, and the kernel-closure row names the core. The apply case is skipped, never failed. It is a new test file and needs registration in the Verify suite list.
