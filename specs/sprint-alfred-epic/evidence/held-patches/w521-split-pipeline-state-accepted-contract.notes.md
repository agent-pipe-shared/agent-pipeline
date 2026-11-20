# w521 - the accepted-delivery-contract reader and the plan-approval observer move from the state script into lib core files (candidate 33, slice C33-PS2, plan rows B.4 / B.5, PS series second cut)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Base: the candidate 33 build clone at 0f97504b0 (chains B to L, chain L not applied in the real repository). The patch is the diff of
the clone commits against that base. Because the base is stacked, `git apply --check` on the real HEAD fails today (the real
`scripts/pipeline-state.mjs` does not yet carry the C33-PS1 `pipeline-state-core.mjs` import); the check test reports that as a
skipped case, as briefed. It applies on the stacked base.

## What

`plugins/pipeline-core/scripts/pipeline-state.mjs` keeps every export name, its CLI and all writers. 32 of its 584 top-level
declarations (about 560 lines) move, byte-identical, into two new lib files; the script imports them and re-exports the four exported
names that moved. `lib/critic-accepted-contract.mjs` is split the same way so the reader can sit above it.

| Layer | New file (`plugins/pipeline-core/lib/`) | Lines | Holds |
|---|---|---|---|
| 0 | `critic-accepted-contract-core.mjs` | 36 declarations of `critic-accepted-contract.mjs` | everything of that file except `readAcceptedCriticCriterion`: the envelope create/verify, the criterion scan and parser, the id grammar |
| 1 | `pipeline-state-accepted-contract-core.mjs` | 11 declarations | `readAcceptedDeliveryContract`, `checkPoGateAuthority` and what they need: `sha256Bytes`, `physicalRebindFile`, `acceptedContractBlob`, `acceptedContractFile`, `acceptedCandidateFile`, `acceptedCandidateAt`, `acceptedOriginalPolicy`, `acceptedOriginalMode`, `acceptedRegistrationFault` |
| 2 | `pipeline-state-plan-approval-core.mjs` | 21 declarations | `observeCurrentPlanApprovalForCalibration`, `isLateVerifyRecoveryLifecycle` and their closure (`calibrationApprovalFile`, `observeDesignApprovalRequest`, `readDesignApprovalInputs`, `validPlanPresentation`, the `PLAN_PRESENTATION_*` constants, `SHA256_RE`, `stateRelativePath`, `defaultGitHead`, `defaultGitCandidate`, `designWorkflowGitCandidate`, `readPhysicalScratchJson`, `hasExactBriefingKeys`, `isPlainRecord`, `DESIGN_WORKFLOW_PACKAGE_PATH_RE`) |

Direction: `pipeline-state-core.mjs` (C33-PS1, layer 0) and `critic-accepted-contract-core.mjs` <- the accepted-contract core <- the plan-approval core
<- the importer lib files <- the script. No new file imports `scripts/` or `hooks/`; none imports `critic-accepted-contract.mjs` (the facade).

Why `critic-accepted-contract.mjs` had to be split (more than one new file, and a change outside "script declarations only"): the reader
`readAcceptedDeliveryContract` calls `createAcceptedDeliveryContractEnvelope` and `verifyAcceptedDeliveryContract` of
`critic-accepted-contract.mjs`, and `readAcceptedCriticCriterion` (the last declaration of that file) calls the reader. Moving the
reader alone would leave a lib-to-lib cycle. Only `readAcceptedCriticCriterion` uses the reader, so the 36 other declarations moved
into a layer-0 core file and `critic-accepted-contract.mjs` is now a facade (header, original imports, one re-export line, one
import line, `readAcceptedCriticCriterion`). Its former `../scripts/pipeline-state.mjs` import is repointed to the reader core.

Repointed importers (import path change only; a line importing from both groups is split in two): `critic-course-admission.mjs`,
`session-requester-bridge-owner-route.mjs`, `rebind-approval.mjs` (both names), `critic-accepted-contract.mjs`,
`calibration-verify-commit-transition.mjs` (`observeCurrentPlanApprovalForCalibration` only).

## How it was made

`harness/scripts/guard-split-map.mjs` (fixed extractor from the c33 clone) lexed both sources with no failure. Two throwaway maps were
generated from the declaration list (every declaration mapped to the facade, overrides for the transitive closure of the roots);
`graph` reported `584 declarations at base, 584 mapped, 0 unmapped, 0 double-mapped; 3 modules, 3 edges, 0 back-edges, 0 cycles -> OK`
(script) and `37 declarations ... 2 modules, 1 edges, 0 back-edges, 0 cycles -> OK` (critic-accepted-contract). `extract` wrote the three
core files; `check` reported 11/11, 21/21 and 36/36 verbatim, 0 import.meta.url sites, 0 missing, 0 duplicate, 0 different, 0 misplaced,
0 unknown. `check --facade` could not read the script facade (the tool throws on an `import.meta.url` specifier of an unrelated
declaration that stays in the script, `'register-feature-package.mjs' is not relative`); for the script a throwaway script scanned the
result and compared every kept declaration (552) and the one statement against the base: 0 different, 0 new, 0 dropped
(`check --complete --facade` for `critic-accepted-contract.mjs` is OK, 37 declarations byte-identical). The facades were not taken from
the tool; a throwaway script deleted the moved units from the base text and inserted the tool-computed import and re-export lines after
the last original import. Non-exported declarations that another file needs gained a leading `export` (tool transform (a)). The reader
core's import of `createAcceptedDeliveryContractEnvelope` and `verifyAcceptedDeliveryContract` was repointed by hand from
`./critic-accepted-contract.mjs` to `./critic-accepted-contract-core.mjs` (the tool copies the script's import path).

## Names left in the script, with the measured closure

- `inspectValidatedCalibrationSourceWitness` (script lines 14682-14689, 3 declarations with `validatedCalibrationSourceWitnesses`): reads
  the mutable binding `let stateAuthorityInvocation` that `runPipelineState`, `writeState` and `createStatePushChallengeAuthorityProducerPort`
  assign (script lines 14967, 14974, 15023, 15036, 15314, 15317). A module that imports a mutable binding of a script cannot own it.
  Stays; `calibration-verify-commit-transition.mjs` therefore keeps its script import.
- `retireDeadCalibrationContinuityLock` (8 declarations, 58 lines): imports `isActiveSourceOwnedSessionAuthorityBoundary` from
  `session-authority-registry.mjs`, which imports the whole script (`import * as state`) for its producer port, and the function removes a
  lock file with `unlinkSync`: a write, not a read. Stays.
- `session-authority-registry.mjs` and `session-authority-observers.mjs` read `createStatePushChallengeAuthorityProducerPort` and
  `isOwnedStatePushChallengeAuthorityProducerPort` from `import * as state` (by name, built from a stem). Measured closure of those two
  names plus `inspectOwnedStatePushWrite` and `inspectOwnedStatePushTerminal`: the closure reaches `writeState`, so it is the writer
  surface (hundreds of declarations; the first line of the closure listing reaches `ACTIVE_FEATURE_PHASES`, `writeState`, the
  continuity lock code). It is a state write: stays. Neither file is touched.
- `native-goldfish-host-state.mjs`: repointing its `observeCurrentPlanApprovalForCalibration` import to the plan-approval core makes a
  direct lib cycle (the core imports `onboarding-continuity.mjs`, whose lib-only closure reaches `native-goldfish-host-state.mjs`).
  Measured with an import-graph script: with the repoint the plan-approval core has a lib-only cycle through itself, without it none.
  The file was repointed and then restored to its original import; it stays a script importer.

## Not changed

No export name, signature or behaviour; no map, boundary policy, fitness model, baseline, `harness/verify-suites.json`, kernel list or
threat model; no test file; no new schema, status, writer or mirrored copy. The facades keep their original import blocks (now-unused
bindings stay as they are; pruning would rewrite untouched text). The core file headers are the tool's fixed text. The script's lib
inversions that this slice does not own stay: `onboarding-continuity.mjs`, `chat-gate-ceremony.mjs`, `lib/guard/*.mjs`,
`pre-commit-hook-install-core.mjs`, `test-design-bootstrap-verify-fixture.mjs` (non-test by name, outside the write list).

## Proof (clone `scratch/agent-out/w521/clone`, base 0f97504b0, result commit 11f942f04)

- Export surface, base versus result, one throwaway script that loads each module in its own fresh node process (the script, the 8 lib
  files named in the briefing and `pipeline-state-core.mjs`): `export surface: 10 base modules compared; 234 functions with equal name,
  length and source text, 41 values equal; 0 problems`; the three core files re-export identically (8 / 17 / 18 exports; 2, 2 and 15
  identical in the facades).
- Line counts: `critic-accepted-contract-core.mjs` 447, `pipeline-state-accepted-contract-core.mjs` 316,
  `pipeline-state-plan-approval-core.mjs` 362, `critic-accepted-contract.mjs` 88 (was 501), `pipeline-state.mjs` 15,346 (was 15,967).
- The new files contain no write call (`rg writeFileSync|unlinkSync|renameSync|mkdirSync|appendFileSync|rmSync|linkSync|copyFileSync`: none;
  the one `openSync` is `O_RDONLY | O_NOFOLLOW`; every `spawnSync` is a read-only `git show|rev-parse|ls-tree|status`).
- Boundary check on the clone (`node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root <clone> --json`): counts
  violations 121 to 121, excepted 28 to 28, sourceFiles 2448 to 2451; no finding names a new file.
- Import graph (throwaway script over the non-test plugin files): `critic-accepted-contract-core.mjs` and
  `pipeline-state-accepted-contract-core.mjs` have no lib-only cycle, do not reach the script and are not in the project-authority closure.
  `pipeline-state-plan-approval-core.mjs` has no lib-only cycle and is not in the project-authority closure, but it reaches the script
  through `onboarding-continuity.mjs` (and `session-authority-registry.mjs`, `session-authority-observers.mjs`,
  `native-goldfish-host-state.mjs`, `calibration-verify-commit-transition.mjs`), all of which import the script today: the script now
  joins a cycle script -> plan-approval core -> `onboarding-continuity.mjs` -> script. That cycle exists today in the form script ->
  `onboarding-continuity.mjs` -> script; it only becomes lib-only-free once `onboarding-continuity.mjs` stops importing the script (its own slice).
  Module evaluation order was exercised: every module loads in a fresh process, and the suites below ran.
- Hand-kept fixture lists (`scoped-verify-registration`, `windows-assurance-verify-registration`, `check-verify-suite-registration`,
  SECGATE-2 near the end of `project-onboarding-v3.test.mjs`): no new file is in the project-authority closure, so no new entry for the
  three registration lists; see the red SECGATE-2 case below.

## Result block: suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`)

Green: `scripts/installed-bootstrap-import-closure.test.mjs` 1/1; `lib/git-hook-runtime-snapshot.test.mjs` 8/8;
`lib/critic-course-admission.test.mjs` 110/110; `scripts/rebind-approval.test.mjs` 18 tests, 17 pass, 0 fail, exit 0 (the same one
test that is neither pass nor fail as in the w352 note); `lib/calibration-verify-commit-transition.test.mjs` 14/14;
`scripts/pipeline-state.test.mjs` 1/1; `lib/guard-maintenance-window-kernel-closure.test.mjs` see below;
`scripts/architecture-boundary-check.test.mjs` 55 of 56 (the 56th is case R1, see below).

Further importing suites, all green: `scripts/pipeline-state-observer-conformance.test.mjs` 18/18;
`scripts/pipeline-state-calibration-recovery.test.mjs` 11/11; `scripts/pipeline-state-late-verify.test.mjs` 2/2;
`lib/pins/shipped-modules-stay-under-the-authority-source-bound.test.mjs` 2/2;
`lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs` 44/44;
`lib/pins/stale-approval-repair-names-rebind-approval.test.mjs` 6/6;
`lib/pins/configure-verify-names-the-unmet-approval-condition.test.mjs` 9/9;
`lib/pins/design-phase-d64-criterion-parser-and-sanitized-review-chain.test.mjs` 14/14;
`lib/session-authority-registry-leftover.test.mjs` 6/6.

RED, finding (not caused by a name this patch adds or moves): `lib/project-onboarding-v3.test.mjs` fails one case, SECGATE-2 ("the
fixture's own security-scan.mjs call graph, deployed with no repo root above it ... resolves gitleaks ... and completes a clean scan"):
`Cannot find module <fixture>/plugins/pipeline-core/lib/gitleaks-core.mjs imported from <fixture>/scripts/security-adapters/gitleaks.mjs`. The
hand-kept file list of that case lacks `gitleaks-core.mjs`, a file of an earlier chain slice; this patch adds no file the fixture would need.
Not confirmed on the unchanged base (no second clone run); the Coordinator should compare against the base before treating it as this
patch's. Pins that need an update: none found (the text mentions of moved non-exported names in `harness/scripts/pipeline-state.test.mjs:5107`,
`scripts/rebind-approval.test.mjs:618`, `lib/project-onboarding-v3.test.mjs:508`, `scripts/project-onboarding-e2e.test.mjs:116` and the
`configure-verify-names-the-unmet-approval-condition` pin comments are comments only, line numbers in a comment).

## Kernel list entries needed (the Coordinator's job, not done here)

`lib/guard-maintenance-window-kernel-closure.test.mjs` case GMWKC01: 0 violations at the base, 12 with this patch (every other case
passes). All 12 name only the three new files; each must join `NEVER_LIFTABLE_KERNEL_PATHS` and the threat model prose (GMWKC03):

1. `plugins/pipeline-core/lib/critic-accepted-contract-core.mjs`
2. `plugins/pipeline-core/lib/pipeline-state-accepted-contract-core.mjs`
3. `plugins/pipeline-core/lib/pipeline-state-plan-approval-core.mjs`

## R1 entries to remove (LIB_INVERSION_OFFENDERS in `scripts/architecture-boundary-check.test.mjs`, not edited here)

Case R1 reports `lib/ file(s) no longer import scripts/ or hooks/`: `critic-accepted-contract.mjs`, `critic-course-admission.mjs`,
`rebind-approval.mjs`, `session-requester-bridge-owner-route.mjs`. No file was added to the list. Still on it, with the reason:
`calibration-verify-commit-transition.mjs` (`inspectValidatedCalibrationSourceWitness`, `retireDeadCalibrationContinuityLock`),
`native-goldfish-host-state.mjs` (direct lib cycle if repointed), `session-authority-registry.mjs` and `session-authority-observers.mjs`
(`import * as state`, the writer closure), `onboarding-continuity.mjs` and `chat-gate-ceremony.mjs` (not in this slice).
Other non-test lib files that still import the script and are outside the write list: `test-design-bootstrap-verify-fixture.mjs`
(`observeCurrentPlanApprovalForCalibration`, excluded from R1 by name), `pre-commit-hook-install-core.mjs` (dynamic `isLateVerifyRecoveryLifecycle`
through a path built from `PLUGIN_SCRIPTS_DIR`; that name now lives in the plan-approval core), `lib/guard/entry-gates.mjs` and
`lib/guard/sanctioned-args-scripts.mjs` (`classifyVerifyCommand`, C33-PS1 names, protected), `lib/guard/command-catalogue.mjs` (`readState`).

## Not proven / open

- Not run: `harness/scripts/pipeline-state.test.mjs` (the long final run), `lib/git-hook-runtime-snapshot-fast-verify.test.mjs`,
  `scripts/pipeline-state-rebind-runner.test.mjs` and the remaining importers of the script and of `critic-accepted-contract.mjs`; the
  Coordinator runs the full set.
- The SECGATE-2 case of `lib/project-onboarding-v3.test.mjs` is red in the clone (above); not compared against the base.
- `git apply --check` on the real HEAD fails because the base is stacked (chain L not applied); it applies on the stacked base.
- Verify, Critic review and PO acceptance are not run.
