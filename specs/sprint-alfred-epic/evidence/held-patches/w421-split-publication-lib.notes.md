# w421 - the publication journal, push-gate verify contract, evidence capture, dispatch record writer, authorship verifier and PO terminal command builders move into lib (candidate 33, slice C33-L3PB1, plan B.4 row "lib to scripts, publication ...")

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

targeted delivery: green for the targeted checks named under "Suites run" (two cases are red because of the move, by design and as the briefing expects: kernel closure GMWKC01 and case R1; both are Coordinator list edits, see below). Six of the seven scripts are moved; `publication-readback` is not (see "Not in the patch"). Integrated review, Verify and PO acceptance are pending.

Stacking: the patch is the diff of clone commits `7fb3dee1a` and `9186bd1df` against clone HEAD `d59f4b0fd` (candidate 33 chains B to H). `git apply --check` on the real repository: exit 0.

## What

| Script | New lib file (lines) | Moved (base line numbers of the script) |
|---|---|---|
| `scripts/publication-close-journal.mjs` (637 -> 28) | `lib/publication-close-journal-core.mjs` (633) | 15-637, the whole body (no CLI); the script keeps shebang, SPDX and re-exports all 24 names |
| `scripts/push-gate-satisfiability.mjs` (330 -> 291) | `lib/push-gate-satisfiability-core.mjs` (47) | 75-82 (`UNCONFIGURED_VERIFY_MARKER`) and 106-136 (`checkVerifyContractConfigured`); the script imports and re-exports it |
| `scripts/capture-evidence.mjs` (675 -> 201) | `lib/capture-evidence-core.mjs` (496) | 65-550 (redaction, residual host-path backstop, artifact writers, `planEvidenceCommandLaunch`, `captureEvidence`); the script keeps `parseArgs`, `redactedOrNull`, `runCli` and the direct-invocation guard |
| `scripts/dispatch-record-write.mjs` (756 -> 249) | `lib/dispatch-record-write-core.mjs` (525) | 26-531 (writers, attempt checkpoint, native terminal association); seven helpers the script keeps using gain a leading `export` (`fail`, `exactKeys`, `physicalRoot`, `readPhysicalRequest`, `decodeJson`, `gitText`, `publishExclusiveBytes`) and are NOT re-exported |
| `scripts/dispatch-authorship-verify.mjs` (1,014 -> 199) | `lib/dispatch-authorship-verify-core.mjs` (834) | 136-946 (`verifyCommit`, `gitDeps`, `readRecordFile` and constants); `REPO_ROOT` uses `import.meta.url` at the same depth (scripts/ and lib/), byte-identical. `verifyCriticDispositionAddendumForRecord` is imported from `lib/review-admission-read.mjs`, the file `check-critic-skip-coverage.mjs` re-exports it from (the same function) |
| `scripts/po-human-approval.mjs` (3,331 -> 3,090) | `lib/po-human-approval-core.mjs` (268) | 851-873 (`outside`), 910, 912-915, 930-979 (five directory helpers, five gain a leading `export` and are imported back), 2228-2402 (the authorize-critical builders, the setup command and its readback) |

Importers repointed (import path only): `close-chain-guide`, `feature-close-audit-executor`, `session-requester-bridge-owner-route` (journal core), `answered-intake-values`, `project-onboarding-v3` (push-gate core), `commit-worktree-dependencies`, `critic-diagnostic-producer` (capture core), `native-goldfish-host-finalizer` (record-write core), `portable-agy-authorship-export` (dynamic import of the authorship core), `human-terminal-action-catalog` (po-human-approval core). One core per script was enough; every new file is under 1,000 lines and imports no `scripts/` or `hooks/`.

Non-verbatim lines in moved text, besides the `export ` prefixes: the three `launcher = fileURLToPath(import.meta.url)` defaults of `authorizeCriticalPushCommand`, `authorizeCriticalActionCommand` and `poHumanApprovalSetupCommand` (they named the script itself) are now `fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url))`; the proof below shows the printed commands identical.

## Why

Plan B.4: non-test lib files imported `scripts/` code. After this patch ten importers no longer import those six scripts; the scripts are CLI entries plus re-exports. Method as w402/w411: the extractor `list` gave the declaration ranges, a throwaway line-range script cut them (asserting each cut line), a second throwaway script proved them.

## Not in the patch, and why

1. `scripts/publication-readback.mjs` + `lib/publication-readback-stop.mjs`: `recordPublicationReadback` calls `remoteCommit` of `scripts/push-prepare.mjs` (outside the write list). Needed: move `remoteCommit` (with `REMOTE_RE`, `DESTINATION_RE`, `REMOTE_OBJECT_ID_RE`) into a lib file that `push-prepare.mjs` re-exports; then the readback moves whole. The dynamic import at `publication-readback-stop.mjs` line 115 stays.
2. `lib/chat-gate-ceremony.mjs` (namespace import of three ceremony operations of `po-human-approval.mjs`): the closure of `executeHumanApprovalCore` is about 2,750 lines, needs three more scripts (`po-approval-request`, `critic-packet-preflight`, `model-family-approval-request`) and the script already imports `chat-gate-ceremony` (a lib-script cycle). Needs a design change (the ceremony takes its owner by registration), not a verbatim move.
3. Protected, outside the write list: `lib/guard/evaluate.mjs`, `lib/guard/dispatch-record-lane.mjs` (`findResidualHostPath` from `capture-evidence`: can repoint to `capture-evidence-core`) and `lib/guard/po-commands.mjs` (`HUMAN_PO_SIGNING_COMMANDS` from `po-human-approval`, needs the ceremony/command-table part).
4. Spawn-path constants that only name a script stay: `lib/guard/constants.mjs` 186 and 252, `dispatch-record-liveness.mjs` 124, `signed-proof-wait.mjs` 34, five in `human-terminal-action-catalog.mjs`.

## Proof (clone, base `d59f4b0fd`; evidence = printed output of the throwaway scripts in scratch)

- Export surface, base tree versus result tree, each module in its own node process (names, typeof, function name, length, source text, constants; tree-root paths normalised), 19 modules: identical except (a) `po-human-approval.mjs`: the three launcher-default functions differ by exactly that text, name and length equal; (b) `portable-agy-authorship-export.preparePortableAgyAuthorshipExport`: source differs only by the intended specifier. Runtime probe: the printed commands (`argv`, `command`) of the push, deploy, publication and setup builders with the default launcher are IDENTICAL at base and result (launcher path `<root>/plugins/pipeline-core/scripts/po-human-approval.mjs`).
- Byte identity, printed `ALL MOVES VERBATIM`: moved 623 / 39 / 486 / 506 / 811 / 253 base lines verbatim into the six cores (the `export ` prefixes and the three launcher lines aside, normalised in the proof).
- Boundary check (`architecture-boundary-check.mjs --json` on a git tree of the base and of the clone HEAD, counts field): before sourceFiles 2,415, violations 124, excepted 27; after 2,421, 123, 27 (modules 5 both).
- rg: the lib files that still name `scripts/<these>` are the strings listed under "Not in the patch" 4 and the importers 1 to 3.

## R1 entries to remove (Coordinator's job; measured, case R1 of `scripts/architecture-boundary-check.test.mjs`, 55 of 56 pass)

`answered-intake-values.mjs`, `close-chain-guide.mjs`, `commit-worktree-dependencies.mjs`, `critic-diagnostic-producer.mjs`, `feature-close-audit-executor.mjs`, `human-terminal-action-catalog.mjs`, `native-goldfish-host-finalizer.mjs`, `portable-agy-authorship-export.mjs`. (`project-onboarding-v3`, `session-requester-bridge-owner-route`, `chat-gate-ceremony`, `publication-readback-stop` still import other scripts or a listed one.)

## Kernel list entries needed (Coordinator's job; not a stop condition)

`guard-maintenance-window-kernel-closure.test.mjs` GMWKC01: 0 violations before, 12 after (every one an edge to a new file; the other ten cases pass). Each must join `NEVER_LIFTABLE_KERNEL_PATHS` and the threat model:
`plugins/pipeline-core/lib/publication-close-journal-core.mjs`, `plugins/pipeline-core/lib/push-gate-satisfiability-core.mjs`, `plugins/pipeline-core/lib/capture-evidence-core.mjs`, `plugins/pipeline-core/lib/dispatch-record-write-core.mjs`, `plugins/pipeline-core/lib/dispatch-authorship-verify-core.mjs`, `plugins/pipeline-core/lib/po-human-approval-core.mjs`. Not re-run with the entries added (outside the write list).

## Not changed

No export name, signature or behaviour; no map, boundary policy, fitness model, `harness/` file, test file, kernel list or threat model. The four hand-kept fixture lists were not re-run; rg finds none of the new file names in them.

## Suites run in the clone (`test-in.mjs`, one at a time), all green unless noted

`scripts/publication-close-journal.test.mjs` 1/1; `push-gate-satisfiability` 36/36; `capture-evidence` 51/51; `lib/pins/capture-evidence-does-not-normalize-windows-npm-launch` 9 pass 2 skipped; `dispatch-record-write` 47/47; `dispatch-authorship-verify` 79/79; `po-human-approval` 236/236; `po-human-approval-key-pairing` 5/5; `po-human-approval-openssl-path` 11/11; `lib/close-chain-guide` 9/9; `lib/feature-close-audit-executor` 6/6; `lib/native-goldfish-host-finalizer` 61/61; `native-goldfish-host-finalizer-regression` 4/4; `lib/portable-agy-authorship-export` 5/5; `scripts/portable-agy-authorship-export` 4/4; `scripts/installed-bootstrap-import-closure` 1/1; `lib/git-hook-runtime-snapshot` 8/8.
Red by design: kernel closure 10/11; `architecture-boundary-check.test.mjs` 55/56. The check file: 5/5 (it was RED before the work: 4 failing, 1 skipped, exit 1).

NOT run (tool budget): `lib/project-onboarding-v3.test.mjs` (carries the SECGATE-2 fixture list), `lib/chat-gate-ceremony.test.mjs`, `lib/project-onboarding-v3-answers-file.test.mjs`, `lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs`, `harness/scripts/check-verify-suite-registration.test.mjs`, the same-stem-less importers of `human-terminal-action-catalog`, `session-requester-bridge-owner-route`, `answered-intake-values`, `commit-worktree-dependencies`, `critic-diagnostic-producer`, the hook suites that spawn the moved scripts (`hooks/guard-lifecycle-ready.test.mjs` and others), `scripts/close-path-e2e`, `scripts/pipeline-state.test.mjs`. The Coordinator runs the full set.

## Deviations (explicit)

1. The launcher-default rewrite above (3 lines, proven identical in output). 2. The RED evidence file `evidence/C33-L3PB1-red-evidence.txt` was written by `capture-evidence.mjs` in the real repository (optional file named in the briefing). 3. A throwaway `git init` was run inside two extracted scratch trees to measure the boundary counts (the check walks `git ls-files`); neither is the clone or the real repository. 4. No dispatch record (native host-commit rule). 5. A first hand-back at the budget checkpoint carried part 3 as unbuilt; it is now in the patch.
