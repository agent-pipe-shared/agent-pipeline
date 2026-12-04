# C75 P — the guard admits the plain full-round and the triage-file forms, superseded attempts read as superseded everywhere, a real HTML tag is no placeholder at close, the kernel closure loses one of its five violations

Criterion binding: AC-264 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. Source: follow-ups of the notes of C75 B (R-1), C75 K (R-13) and C75 L1 (R-7), and the red GMWKC01.
The patch is written against the C75 chain tip (clone base: candidate 74 plus the C75 chain and the packages A-M3, O1, O2). It does NOT apply to the repository HEAD: it edits cases and code that only the chain carries (the C75 B case in `session-critic-finalizer.test.mjs`, the C75 L1 masking in `plan-handoff-readiness.mjs`, the GW-5 case of the pin). Its check test therefore applies it to the chain clone (see "Deviations").

## What the patch does

| Item | Change |
|---|---|
| R-1 guard | `lib/guard/command-catalogue-core.mjs` `sanctionedPrepareDispatchRoundArgs`: a `critic-round prepare` WITHOUT a `--` check command is now routed to `sanctionedPlainFullRoundArgs`. Admitted exactly: `--root <this root> --spec <rel> --base <ref> --candidate <full commit id> --model-id <id> --effort <effort> [--session-label|--agent-type|--route-id|--adapter|--provider <id>] --confirm-full-round`, any order, each flag once, and the switch REQUIRED (the form C75 B prints for SCF-PARTIAL-ROUND-FULL-REPEAT). Not admitted: the same without the switch, `--commit`, `--delta-input`, `--label`, `--evidence`, `--guardrail`, `--registration-commit`, `--delta-request`, `--task-id`, a `--` check, a duplicate, an unknown flag. The delta shape keeps its admission; the range and route checks of both shapes are one helper (`roundRangeAndRouteOk`). Like the delta shape, it is offered in a READY session only (`options.notReady`). |
| R-1 summaries | `supersedeEarlierAttempts` (C75 B, `lib/critic-split.mjs`) now follows `settleSplitReturns` in: `lib/critic-packet-release.mjs` (kept-returns index of a release), `lib/runner-switch.mjs` (`inspect` and `prepare-rebind` settled entries) and `scripts/session-critic-finalizer-cli-support.mjs` (origin gate, idempotent after the finalizer's own wrapping). A declared `attempt:2` no longer reads as a duplicate pair there. |
| R-13 guard | The guard did NOT admit `security-scan.mjs --record-triage-file ...` (the catalogue lists the script only for `--help`; measured by the new case, RED). `sanctionedSecurityScanTriageFileArgs` (core) and one dispatch line in `command-catalogue.mjs` admit exactly `--record-triage-file scratch/<path>.json [--root <this root>]` (repo-relative, under `scratch/`, `.json`, no dot segment, each flag once, nothing else), in a READY session only (it writes receipts). `--record-triage`, `--decision`, `--reason`, `--scan-mode` and every other form stay refused. |
| R-7 root fix | `lib/spec-journey-coverage.mjs` now owns the tag masking (`maskRealTags`, with its element tables, moved byte-identically from `plan-handoff-readiness.mjs`) and `inspectSpecJourneys` applies it to the Spec before it reads the criterion rows. The hand-off (`plan-handoff-readiness.mjs`) lost its copy and imports `inspectSpecJourneys` directly; the close readback (`close-quality-readback.mjs` line 195) and the briefing (`dispatch-briefing.mjs` line 216) read the same function, so all three give one verdict. A real tag (`<script type="module">`, a closing tag, `<br/>`) is no placeholder; `<title>`, `<path>`, `<label>` ... without an attribute, `<project root>`, `<TODO>`, `<trigger>`, `<test file>` stay placeholders. |
| Kernel closure | `lib/guard-maintenance-window-kernel-closure.test.mjs`: `DYNAMIC_IMPORT_EDGES` for `hooks/guard-dispatch.mjs` declares its second literal dynamic import, `../lib/public-core-observation.mjs` (`hooks/guard-dispatch.mjs` line 342; already a kernel path, `guard-maintenance-window-kernel-paths-a.mjs` line 312). 5 violations became 4. |

## Existing cases restated or extended (written justification, QG-04)

- Pin J2 (`acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs`): its GW-5 tail asserted that a bare `<script>` OUTSIDE a code span reads as a placeholder and is named in the entry. R-7 established that a real tag is no placeholder (the hand-off already said so, C75 L1), so that assertion is restated: the naming assertion stays, on a non-element placeholder (`<the stored state>`); real tags are asserted covered; the placeholder-word and non-element names are asserted still placeholders; one Spec asserts that `inspectSpecJourneys` finds `AC-1` covered with `<script type="module">`. Nothing else of J2 changed.
- `critic-packet-release.test.mjs` (the C66 CD1 case): added assertions: a declared retry gives one kept return per entry; without the declaration both stay.
- `session-critic-finalizer.test.mjs`: the C75-B R-1 "declared attempt 2" case gains the `runner-switch inspect` and `prepare-rebind` assertions (one settled entry per entry, `settledEntryCount` 3) and became `async` for the dynamic import; the G20-69 case asserts the SCF-REQUEST-PLACEHOLDER repair text.
- `c73-guard-follow-ups.test.mjs`: assertions added to the critic-round case and to the through-the-guard case; one new case `C73GF017` (`C75 P R-13 ...`).
- `guard-maintenance-window-kernel-closure.test.mjs`: the declared count for `guard-dispatch.mjs` restated 1 -> 2 (the source has two call sites).

## New case ids

`c73-guard-follow-ups.test.mjs`: C73GF017 (appended last, so no earlier id moved).

## RED before the change (clone runs; quoted)

- `c73-guard-follow-ups.test.mjs`: 2 of 17 failed on missing behaviour: `C73GF003` (`AssertionError: plain full round: critic-round prepare --root ... --confirm-full-round`, actual false, expected true) and `C73GF017` (`--record-triage-file scratch/triage.json`, actual false, expected true).
- `critic-packet-release.test.mjs`: 1 of 6: `the declared attempt 2 of entry a replaces attempt 1: one return per entry`, actual 3, expected 2.
- Pin J2: 1 of 20: `R-7: a real HTML tag is no placeholder: <script>`, actual `not-covered`, expected `covered`.
- Not captured RED: the `runner-switch` and `session-critic-finalizer-cli-support` changes (the production edit was made before their assertions were run; the assertions were then run green and not re-run against the old code), the G20-69 repair-text assertion (it pins text that already exists, GREEN on arrival), and the through-the-guard READY/NOT_READY assertions (added after the fix).

## GREEN (clone state of the saved patch)

See the report of the dispatch for the counts of the final runs: `c73-guard-follow-ups` 17/17, the pin 20/20, `critic-packet-release` 6/6, `session-critic-finalizer` 166/166, the check test 3/3, `guard-maintenance-window-kernel-closure` 10 passed 1 failed (below).

## Not changed, and what the kernel closure still needs (outside the write scope)

- GMWKC01 stays RED with 4 violations, all STATIC imports the kernel really loads (measured by the test): `lib/dispatch-record-write-core.mjs` line 12 imports `./usage-ledger-core.mjs`, which imports `./runner-usage-v1.mjs`, which imports `./route-receipt.mjs`, which imports `./routing-projection.mjs`. Declaring them needs these four paths added to `KERNEL_PATHS_A` in `plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs` (next to `lib/dispatch-record-write-core.mjs`, line 193) and the same four named in the Protected-assets prose of `docs/guard-maintenance-window-threat-model.md` (GMWKC03 requires the prose to list every kernel path). Neither file is in this write scope; `lib/dispatch-record-write-core.mjs` belongs to another dispatch, so the alternative (removing the `usage-ledger-core` import) is not taken here. The red is pre-existing at the clone base (5 violations there; this patch removes the guard-dispatch one).
- `lib/critic-source-return.mjs` needs no change: it only DEFINES `settleSplitReturns`; no summary in it reads a duplicate.
- The apply-rebind loop of `runner-switch.mjs` (around line 390) stays settle-only on purpose: it deletes every source-return file that is not in the settled set, so superseding there would delete the replaced attempt from the packet, while the merge and the finalizer supersede on their own and the replaced attempt must stay as evidence.
- `--record-triage` (shared reason) stays unadmitted by the lifecycle catalogue; only the form the PO tile asked for is added.

## Deviations (from the briefing)

- The briefing names `scripts/critic-source-return.mjs`, `scripts/runner-switch.mjs` and `scripts/critic-packet-release.mjs`; those modules live under `lib/`, and the patch edits `lib/runner-switch.mjs` and `lib/critic-packet-release.mjs` (`critic-source-return` needed no change).
- The briefing asks both that the patch apply to the real HEAD and that the check test apply it to the chain clone. The real HEAD lacks C75 B, C75 L1 and GW-5, so the patch cannot apply there; the check test applies it to `scratch/clones/c75b` and falls back to the repository root only where that clone is absent.
- Suites: the `session-critic-finalizer` runs exceeded 180 s; the first was moved to the background by the tool, the second was started in the background on purpose. Their results were read from the output, never assumed.

## Final runs on the saved clone state (clone HEAD 693257d4b, the state the patch was written from)

- `c73-guard-follow-ups` 17/17, the pin 20/20, `critic-packet-release` 6/6, `session-critic-finalizer` 166/166 (this run started after the last edit and includes the apply-rebind revert and the G20-69 repair-text assertion, which turned out to fit the detail the CLI prints), `close-quality-readback` 26/26, `dispatch-briefing` 286/286, the check test 3/3.
- `guard-maintenance-window-kernel-closure`: 10 passed, 1 failed: GMWKC01 stays RED with exactly the 4 remaining violations below (5 at the chain clone base). The test is deliberately kept at these 4.

## Follow-up for the coordinator (outside this write scope): the GMWKC01 remainder

Add these four paths to `KERNEL_PATHS_A` in `plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs` (next to the `dispatch-record-write-core.mjs` entry, line 193) and name them in the Protected-assets prose of `docs/guard-maintenance-window-threat-model.md` (GMWKC03): `plugins/pipeline-core/lib/usage-ledger-core.mjs`, `plugins/pipeline-core/lib/runner-usage-v1.mjs`, `plugins/pipeline-core/lib/route-receipt.mjs`, `plugins/pipeline-core/lib/routing-projection.mjs`. Not proven here: apply-rebind with a declared retry was never exercised.

## Not proven

No Full Verify, no Critic round, no run of the close readback or the briefing against a real Spec carrying the tag (the shared function is proven on the pin and the hand-off case; `close-quality-readback.mjs` and `dispatch-briefing.mjs` call it unchanged). No real greenfield run of the plain full round through the guard (proven with the in-process lifecycle guard and its not-ready lane).
