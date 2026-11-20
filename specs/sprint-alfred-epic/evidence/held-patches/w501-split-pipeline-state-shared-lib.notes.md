# w501 - move the state read port and the verify-command classifier of the sanctioned writer into lib (candidate 33, slice C33-PS1, plan B.4 row "lib to scripts, target pipeline-state.mjs")

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

`plugins/pipeline-core/scripts/pipeline-state.mjs` (16,049 lines, 56 exported names at the base) keeps its path, its CLI and every export
name. Six of its 590 top-level declarations move, byte-identical, into ONE new file that the script imports from and re-exports from, in
one direction only (no cycle, no back-edge):

| New file (under `plugins/pipeline-core/lib/`) | Lines | Holds |
|---|---|---|
| `pipeline-state-core.mjs` | 91 | `SCHEMA_ID`, `projectDir`, `statePath`, `readState` (the state read port) and `classifyVerifyCommand` with its private marker `UNCONFIGURED_VERIFY_MARKER` (the one raw-value classifier of the verify command) |

The script is 15,968 lines (was 16,049): `git diff --stat` of the patch for the script is 2 insertions, 83 deletions; the two added lines are
one `import { SCHEMA_ID, classifyVerifyCommand, projectDir, readState, statePath } from "../lib/pipeline-state-core.mjs";` and the matching
`export { ... } from` with the same five names, placed where `SCHEMA_ID` stood. The new file imports only `node:fs`, `node:path` and
`./project-authority.mjs` (the four names the moved code already used: `LEGACY_STATE`, `NEUTRAL_STATE`,
`resolveProjectAuthorityPaths`, `validatePortablePipelineState`); it imports no script and no hook.

Importers repointed (import path change only):

1. `lib/analysis-run.mjs` (`classifyVerifyCommand`): its only script import. It no longer imports `scripts/`.
2. `lib/doc-reader-plan-scope.mjs` (`readState`, `statePath`): its only script import. It no longer imports `scripts/`.
3. `lib/calibration-verify-commit-transition.mjs` (`classifyVerifyCommand` only; the import is split in two lines): it still imports three
   other names from the script (see "Not moved").

## Why

Plan `specs/sprint-alfred-epic/plans/architecture-remediation-plan-2026-11-20.md` B.4 (the 17 lib files that import `pipeline-state.mjs`
invert the layering: lib must not import scripts), B.5 (interim R1 case) and D.2 (behaviour-preserving, no new schema, status, writer or
mirrored copy, one definition per port). The first measured cut is the smallest independent seam: the state read port and the
classifier have no entanglement with the CLI body (`run`, the three authority-write groups, the mutable `stateAuthorityInvocation`).

## How it was made

`harness/scripts/guard-split-map.mjs` (the fixed extractor of the c33 build clone) ran on a throwaway map (scratch, not delivered):
`list --source` lexed the script (590 declarations, first try); `graph` reported `2 modules, 1 edges, 0 back-edges, 0 cycles`; `extract`
wrote the part file; `check` reported `6 declarations and 0 statements byte-identical (0 import.meta.url sites), 0 missing, 0 duplicate,
0 different, 0 misplaced, 0 unknown`. The extractor cannot emit the script as a facade (it stops on the 16,000-line file's
`import.meta.url` sites: "specifier 'register-feature-package.mjs' is not relative"), so, as in w341 and w354, a throwaway script cut the
six units (with their leading comments) out of the base text and inserted the two lines; `check` could therefore run only in
partial-coverage mode (the script reported "not yet extracted", 584 declarations). The script side is evidenced by the patch statistics
above and by the export-surface proof below, not by the tool.

Measured closures (declaration level, from the lexed identifiers; lines of the moved declarations), per name the eleven lib importers use:

| Name | Closure | Cut? |
|---|---|---|
| `classifyVerifyCommand` | 2 declarations, 5 lines | moved |
| `statePath` | 2 declarations (`projectDir`), 11 lines | moved |
| `readState` | 4 declarations (`projectDir`, `statePath`, `SCHEMA_ID`), 40 lines | moved |
| `retireDeadCalibrationContinuityLock` | 8 declarations, 58 lines, plus the imported `isActiveSourceOwnedSessionAuthorityBoundary` of `session-authority-registry.mjs` | not moved: the core would import the registry, which does `import * as state` from the script (core -> registry -> script -> core); and its only importer (`calibration-verify-commit-transition`) stays on the script for two more names anyway |
| `inspectValidatedCalibrationSourceWitness` | 3 declarations, 10 lines | not moved: it reads `let stateAuthorityInvocation`, which the script reassigns at six sites in `runPipelineState` and `statePushRun` and reads at about thirty more; a lib file cannot share that binding without rewriting declarations |
| `readAcceptedDeliveryContract` | 15 declarations, 321 lines (includes `checkPoGateAuthority` 152, `physicalRebindFile` 33) | not moved: it calls `createAcceptedDeliveryContractEnvelope` and `verifyAcceptedDeliveryContract` of `lib/critic-accepted-contract.mjs`, which itself imports `readAcceptedDeliveryContract` (a lib-to-lib cycle, direct) |
| `observeCurrentPlanApprovalForCalibration` | 36 declarations, 596 lines (contains `readAcceptedDeliveryContract`, `checkPoGateAuthority`, `readDesignApprovalInputs` 56 and 12 more imported modules) | not moved: same cycle through `readAcceptedDeliveryContract`; also at the edge of the 600-line bound |
| the namespace names of `session-authority-observers.mjs` and `session-authority-registry.mjs` (`import * as state`: the state-authority write port, `isOwnedStateAuthority*`, `observeStateAuthority*`, `executeStateAuthority*`, `inspectOwnedStatePush*`, `run`) | roughly lines 14,750 to 15,900 of the script (about 1,150 lines) around `stateAuthorityInvocation` | not moved: over the 600-line bound for the first cut and entangled with the mutable invocation frame |
| `inspectOwnedContinuityStateWriterLock`, `run`, the handle functions (the other names `onboarding-continuity.mjs` imports) | 90 lines for the lock inspector (shares `calibrationApprovalFile` 32, `parseLockRecord` 17); `run` is the CLI dispatcher | not moved: the lock inspector shares the lock record parser with the acquire and release functions that stay; no importer would leave R1 by moving it alone |

A suggested follow-up (not done here): the cycle of `readAcceptedDeliveryContract` and `critic-accepted-contract.mjs` is broken by moving
`createAcceptedDeliveryContractEnvelope`, `verifyAcceptedDeliveryContract` and their ~100-line closure (`validEnvelope`, `originalProjection`
and constants) of `critic-accepted-contract.mjs` into a lower lib file first; then `readAcceptedDeliveryContract` (321 lines) and
`observeCurrentPlanApprovalForCalibration` (596) can move as a second `-core` file, which would take `critic-accepted-contract`,
`critic-course-admission`, `native-goldfish-host-state`, `rebind-approval` and `session-requester-bridge-owner-route` off the R1 list.

## Proof (clone `scratch/agent-out/w501/clone`, base 67d07cd60, result 809c43d02)

- Export surface, base versus result, one throwaway script that imports each module at the base and at the result (five modules:
  the script, `analysis-run`, `doc-reader-plan-scope`, `calibration-verify-commit-transition`, `onboarding-continuity`): the same sorted
  export names (56, 8, 2, 11, 151); for 46, 1, 2, 11 and 109 functions equal `name`, `length` and source text; for the non-functions
  (10, 7, 0, 0, 42) equal serialised value; differences: none, in all five.
- Boundary check (`architecture-boundary-check.mjs --root <clone> --json`, the clone's own script): violations 122 before, 122 after;
  excepted 27 before, 27 after; source files 2,441 to 2,442 (the new core file, owned by `pipeline-core`, no finding). By rule: over-line-bound
  44 and unowned-path 78 at both ends; findings naming `pipeline-state`: 1 at both ends (unchanged; the script's own size exception).
- Check test of this patch (`w501-...check.test.mjs`, 6 cases): RED before the work (the patch absent, 6 of 6 failing, exit 1), GREEN
  after (6 of 6, exit 0, `git apply --check` on the real repository root exit 0).
- No remaining static import of `scripts/pipeline-state.mjs` in a non-test file directly in `lib/` for the two files named above; the
  rest are listed under "Must stay".

## Kernel list entries needed (coordinator's job after the hand-back, not a stop condition)

`scripts/pipeline-state.mjs`, `lib/calibration-verify-commit-transition.mjs` and `lib/doc-reader-plan-scope.mjs` are entries of
`NEVER_LIFTABLE_KERNEL_PATHS` (`plugins/pipeline-core/lib/guard-maintenance-window.mjs`); each imports the new file. One entry is needed:

1. `plugins/pipeline-core/lib/pipeline-state-core.mjs` - add to `NEVER_LIFTABLE_KERNEL_PATHS` and name in
   `docs/guard-maintenance-window-threat-model.md` (case GMWKC03 requires the prose to list every entry).

`lib/guard-maintenance-window-kernel-closure.test.mjs` case GMWKC01 in the clone with the patch: 0 violations before, 3 after, all three
the same missing entry (the three edges named above); the other ten cases pass.

## R1 entries to remove (case R1 of `scripts/architecture-boundary-check.test.mjs`, not editable here)

Measured by running the case in the clone: it fails with `lib/ file(s) no longer import scripts/ or hooks/ (delete them from
LIB_INVERSION_OFFENDERS): analysis-run.mjs, doc-reader-plan-scope.mjs`. Delete exactly those two strings from `LIB_INVERSION_OFFENDERS`
(the list goes from 14 to 12). The other 55 cases of the suite pass.

## Must stay (importers of the script that this slice does not change, with the reason)

- `lib/calibration-verify-commit-transition.mjs`, `lib/native-goldfish-host-state.mjs`, `lib/rebind-approval.mjs`,
  `lib/critic-accepted-contract.mjs`, `lib/critic-course-admission.mjs`, `lib/session-requester-bridge-owner-route.mjs`,
  `lib/session-authority-observers.mjs`, `lib/session-authority-registry.mjs`: they import names whose closure is not cuttable in this
  first cut (table above).
- `lib/onboarding-continuity.mjs`: imports `readState` and `statePath` (moved, still importable from the script by re-export) and nine
  more names (the state-authority port, `run`, `readAcceptedDeliveryContract`, `inspectOwnedContinuityStateWriterLock`). Not repointed: it
  stays on R1 for the nine, and its controlled-AFK source-context lists (`controlledAfkExerciseSourceContext`, near lines 8964 and 9491)
  name `../scripts/pipeline-state.mjs` among the files whose path facts bind that context; moving only two imports would leave that
  list unchanged and the new file outside it, which is a judgement for the slice that moves the rest.
- Protected `lib/guard/command-catalogue.mjs` (`readState as readDesignCourseState`), `lib/guard/entry-gates.mjs` and
  `lib/guard/sanctioned-args-scripts.mjs` (`classifyVerifyCommand`) import moved names; they are guard-owned source, outside the write
  list, and are not in R1 (R1 counts files directly in `lib/`). The one-line change each would need after this chain:
  `from "../../scripts/pipeline-state.mjs"` to `from "../pipeline-state-core.mjs"` on the import of that name.
- Test helpers and fixtures that import the script (`lib/test-design-bootstrap-verify-fixture.mjs`,
  `lib/test-item-approved-course-fixture.mjs`, `lib/architecture-prospective-materialization.fixture.mjs`): not counted by R1 and outside
  the write list.
- Path constants that name the script from `import.meta.url` or a string (for example `architecture-adoption-state.mjs`,
  `feature-package-topology.mjs`, `governance-scope.mjs`, `project-onboarding-v3.mjs`, `native-goldfish-host-state.mjs` line 1716): not
  imports; they stay.

## Fixture closure lists that must name the new file (finding, outside this slice's write scope)

Four hand-kept lists copy the plugin lib import closure of `project-authority` into a throwaway root. This patch's new file is not in
that closure (it imports `project-authority`, not the other way round), and the three of them that ran were green with the patch: no
entry is needed for `pipeline-state-core.mjs`. `lib/project-onboarding-v3.test.mjs` (SECGATE-2 list near line 6202) is red in the clone for
a reason outside this patch: `Cannot find module .../plugins/pipeline-core/lib/gitleaks-core.mjs imported from
.../scripts/security-adapters/gitleaks.mjs` (a core file of an earlier chain missing from that hand-kept list; it was not run at the base).

## Result block: suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`)

Green: `lib/calibration-verify-commit-transition.test.mjs` 14/14; `scripts/analysis-run.test.mjs` 4/4;
`lib/guard/analysis-run-command-admission.test.mjs` 3/3; `scripts/installed-bootstrap-import-closure.test.mjs` 1/1;
`lib/git-hook-runtime-snapshot.test.mjs` 8/8; `lib/scoped-verify-registration.test.mjs` 1/1; `lib/windows-assurance-verify-registration.test.mjs`
1/1; `harness/scripts/check-verify-suite-registration.test.mjs` 1/1; `scripts/pipeline-state.test.mjs` 1/1;
`scripts/architecture-boundary-check.test.mjs` 55 of 56 (only case R1 red, see "R1 entries to remove").

Red, not caused by this patch as far as measured: `lib/analysis-run.test.mjs` 9 of 10: the case "the clone lives under the git common
directory..." fails at its line 99 `assert.ok(!worktrees.includes('clone'))` because the route's private TMPDIR is named after the clone
directory (`/tmp/tin-clone-...`); the same file is 10/10 in the real checkout. `hooks/guard-lifecycle-ready.test.mjs` 445 pass, 2 fail, 3
skipped of 450: "a not-ready session admits the help flag of a script ..." (message `critic-split-merge.mjs --help`, actual exit 0,
expected 2) and "C28-GL-4"; both concern help flags of scripts this patch does not touch; not run at the base.
`lib/guard-maintenance-window-kernel-closure.test.mjs`: GMWKC01 red with exactly the one new entry named above (3 edges), the other
ten cases pass. `lib/project-onboarding-v3.test.mjs` (SECGATE-2 only requested, the runner ran the file as one test, 220 s): red as above.

NOT run (budget checkpoint): `harness/scripts/pipeline-state.test.mjs` (protected TP-5, minutes; to be run once, alone, at the end), the
importing suites `lib/session-authority-registry`, `lib/rebind-approval`, `lib/native-goldfish-host-state`, `lib/onboarding-continuity`,
`lib/critic-course-admission`, `lib/critic-accepted-contract`, the five text-reading `lib/pins/*` suites of the script
(`three-runner-happy-path-with-two-po-approvals`, `role-route-preflight-with-self-dispatch-fallback`,
`close-feature-names-reconcile-order-and-close-evidence`, `revised-native-design-cannot-reach-a-new-advisor-course`,
`greenfield-design-course-cost-and-proportionality`) and `scripts/repair-map.test.mjs`, `scripts/generate-runbook.test.mjs`,
`lib/authority-seal-readers.test.mjs`, `lib/design-workflow-package-route.test.mjs`. None of the last group mentions a moved name
(`rg` for `readState`, `statePath`, `classifyVerifyCommand`, `SCHEMA_ID`, `projectDir`, `UNCONFIGURED_VERIFY_MARKER` in the four non-pin
ones: no match), so no pin change is expected; that is a reading, not a run.

## Not changed

No export name, signature or behaviour; no map, boundary policy, fitness model, baseline, `harness/verify-suites.json`, kernel list,
threat model or other protected path; no test file; no new schema, status, writer or mirrored copy. The script's original import block is
kept as it was (the four `project-authority` names the moved code used are still used by other code of the script, for example
`validatePortablePipelineState` in `writeState`; other bindings were not audited for newly unused ones, pruning would be a rewrite of
untouched text). The part-file header comments are the extractor's fixed text ("Guard module ... split out
of ..."). The comment block that explains why the classifier mirrors `push-gate-satisfiability` moved with `UNCONFIGURED_VERIFY_MARKER`
and now sits in the lib file.

## Not proven / open

- Suites run in the clone are listed in the result block; the Coordinator runs the full set. Verify, Critic review and PO acceptance
  are not run.
- The extractor could not regenerate the script as a facade; the script side is proven by patch statistics and the export surface, not
  by `check --complete`.
