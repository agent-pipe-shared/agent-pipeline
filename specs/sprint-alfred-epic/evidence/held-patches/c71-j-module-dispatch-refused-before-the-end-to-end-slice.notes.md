# c71-j — a module dispatch is refused until one end-to-end slice is integrated (candidate 71, slice J, tile W9, ADR-0126)

Applies AFTER candidate 70 and the first C71 slices and ADRs (it is the delta on top of that clone base commit and edits the same two scripts). Against the real checkout alone it does not apply; the check test therefore does not run `git apply`. `apply --check` against the C71 integration clone: exit 0.
Criterion binding: AC-264 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.

## What

ADR-0126 Decisions 1 to 3 and 5 (supersedes the 2026-11-10 "warning only" decision of `verticalSliceFirstWarning`):

- `verticalSliceFirstWarning` (`dispatch-briefing.mjs`) keeps its condition (module dispatch, two or more modules, a Spec journey criterion, no integrated dispatch outside the module cut) and gains `profile` and `criteriaOf`. With profile `feature` or `epic` the same condition returns `refused: true`; `resolveModulePackage` throws it as a `BriefingPackageRefusal` with code `DBG-VERTICAL-SLICE-FIRST` (same shape and exit as the other `DBG-*` refusals; the readiness probe reports it as the `module-scope` finding). Under `mini`, or with no readable profile, it stays the warning of today, text unchanged.
- Release: the refusal lifts once an integrated dispatch outside the module cut exists whose criterion (the `delivery.criteria` and `criterionLocator.criterionId` of its queue row) is a journey criterion of the Spec. A further attempt on a module slice (`slice-core-r2`) is the module cut and releases nothing; an integrated slice with no queue row has no readable criterion and releases nothing (the safe direction).
- The refusal text names the next step: brief the thin path first as its own package without `module`, with paths through the modules it needs and the criterion of that journey, and integrate it. It names no override and says a foundation module is not an exception.
- The profile is read from the project state (`planSubmission.profile`, else `selectedProfile`) with the project-authority resolver the script already imports (`defaultPlanProfile`); injectable as `deps.planProfile`. The queue rows come from `defaultQueueRows` (`deps.queueRows`).
- Wave (Decision 4): `verticalSliceWaveGate` (`dispatch-briefing.mjs`, same predicate) reads the active feature's PRD module cut and Spec; `slice-queue.mjs wave` calls it and `holdModulePackages` moves the module-cut rows into `serialized` with `code: DBG-VERTICAL-SLICE-FIRST`, `cause: vertical-slice-first` and the next step as `reason`. Every other ready slice (a package with explicit paths) is planned as before. No gate (no profile, mini, no readable plan/spec, one module) leaves the wave unchanged.

## Tests (RED first, then GREEN)

RED (before the first production edit, `dispatch-briefing.test.mjs --test-name-pattern "C71 J"`): 3 of 5 failed on the missing behaviour, for example `feature: {"ok":true,...}` expected `ok: false`, `its criterion is no journey criterion of the Spec` actual `undefined` expected `DBG-VERTICAL-SLICE-FIRST`, and the predicate `refused` actual `undefined` expected `true`; exit 1.
GREEN: `dispatch-briefing.test.mjs` 260 of 260; `slice-queue.test.mjs` 38 of 38; check test 2 of 2.

New cases in `dispatch-briefing.test.mjs` (node:test titles, prefix "C71 J vertical slice:"): under feature and epic a module dispatch is refused with the typed code and next step (build and probe finding); mini, an unreadable profile and a Spec without a journey keep the warning; a journey slice integrated outside the module cut releases while a non-journey slice, a slice with no queue row and a further module attempt do not; a package with explicit paths and no module is never refused under feature or epic; the pure predicate; the wave gate holds the module cut and reads the same predicate.
New cases in `slice-queue.test.mjs` (suite case list 36 to 38): SC37 `holdModulePackages` (no gate keeps every row; the gate holds the module cut, the explicit-path slice stays planned); SC38 a repository with no readable feature profile offers every ready slice as before. The case-completion row for the `slice-queue.test.mjs` suite (36 to 38) is outside this write scope and needs the integrator's update; the dispatch-briefing suite lists its cases dynamically through node:test.
Order note: the `holdModulePackages` and wave-gate cases were written after the implementation of the wave part (the RED run covered the dispatch refusal and the predicate).

## Not changed / not proven

- GAP (briefing item 2): the green targeted-check record at the slice's host commit is not readable through the `integrated` input (`defaultIntegratedSliceIds` returns ids only; the native integration record or orchestrator-commit evidence is what marks a slice integrated). The release therefore keys on "integrated AND the criterion is a Spec journey criterion". Reading the per-slice check record needs a reader from `lib/native-goldfish-host-state*.mjs` (outside the write scope).
- The profile source (`planSubmission.profile` else `selectedProfile`) was chosen as the profile of the active feature's submitted plan; the onboarding intake profile is not consulted. A repository whose state carries neither stays on the warning.
- ADR-0126 Decision 4's second half (a plan without a slice mark is not ready for `submit-plan`) is not built: it needs `pipeline-state*` files outside this scope.
- This repository's own dispatches (packages with explicit `paths`, no `module`) are untouched: a package without `module` never reaches the check (pinned by a case under feature and epic). No override flag and no foundation exception exist.
- `slice-queue.mjs` now statically imports `dispatch-briefing.mjs` for the shared predicate (one extra module load per CLI call); `dispatch-briefing.mjs` runs its CLI only when invoked directly. Whether the architecture map must record that edge is for the integrated Verify.
- The full Verify run was not made. Production files stay below 1000 lines (`dispatch-briefing.mjs` 475, `slice-queue.mjs` 782).
