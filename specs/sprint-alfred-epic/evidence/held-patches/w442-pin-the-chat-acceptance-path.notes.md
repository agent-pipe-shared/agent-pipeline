# w442 — the existing one-shot acceptance cases run on a committed chat mode and pin the chat path (candidate 33, ADR-0106 stage 1, slice S1)

Tests only: `plugins/pipeline-core/scripts/finish-feature.test.mjs` is the one file the patch touches; production code is unchanged. Stacked on the applied chain at `d7ee9b396`.
Criterion binding: AC-108 is the closest existing accepted criterion (the close code and its comments cite it for the acceptance work of C22, C28 and C30G); the PRD and the Spec are unchanged.
Plan of record: `specs/sprint-alfred-epic/plans/c33/acceptance-by-signature-stage-1-plan-2026-11-20.md`, slice S1.

## What it adds

- A fixture option `acceptanceMode` on `oneShotFixture`. Its default `"chat"` writes `gates:\n  human_approval: chat\n` into `pipeline.user.yaml` before the fixture's baseline commit, so every existing acceptance case runs on a repository whose committed bytes
  make `readHumanApprovalMode(root, { legacyKind: "push" })` return `chat` (source `pipeline.user.yaml`, scope `global`). `acceptanceMode: null` commits no `pipeline.user.yaml` at all.
- Two cases keep the option OFF (`acceptanceMode: null`), each read before deciding:
  - `C30J-J7: CLOSE-GATE-CHANGE-UNPROVEN ...` (second fixture): the case writes and commits its own `pipeline.user.yaml` for the gate-change repair text. It stops before the acceptance branch, so the mode never matters, and the case keeps its own calibration history.
  - `C22B CGR-13` (the commit-split count of the closed-local group): `closedLocalFixture` takes the same option (default chat) and only this case sets it to `null`: with a committed `pipeline.user.yaml` the baseline commit (the first commit touching the feature) becomes a product commit and the counts move from 3/5 to 4/4. Measured: red with the file, green without. The other closed-local cases, including the one that reads the acceptance from its record, keep the chat mode.
  - The cases near the former lines 327 and 851 only print the text `pipeline.user.yaml` inside a stand-in coordinator answer; they write no file and need no change.
- Four new cases `C33-ACC-S1: ...`, each asserting first that the repository is on the chat path:
  1. the fixture commits the chat mode (exact bytes, clean tree), and with the option off the reader falls back to `signature` / `default`;
  2. the chat acceptance record is stored byte for byte (stored text and its digest, the read-back record has exactly four fields, no `basis`, no second copy, no signature or proof file in the evidence directory);
  3. the stops keep code, stage and exact text: `ONESHOT-NO-ACTIVE-FEATURE`, `ONESHOT-ACCEPTANCE-REQUIRED` (reason and repair, full text) and `ONESHOT-ACCEPTANCE-NOT-YES` (reason and repair, full text, nothing written, no stage run);
  4. `--human-decline` is unchanged: the decline record is stored byte for byte, the result's stages, message and `retired: null`, no acceptance, no State transition, no Verify.

## Why

Today's close ignores the mode (`finish-feature.mjs` imports no mode reader), so the suite is green on today's code with or without a committed mode. Slice S3 gives the default mode `signature` its own route; the plan expects every unconfigured fixture to flip onto it.
Committing `chat` in the fixture now keeps every existing case meaningful then, and the pins give the chat path a byte-level witness before the second route exists (ADR-0106 Decision 3: chat mode changes nothing).

## Measured facts

- The base fixture commits no `pipeline.user.yaml` (the plan's inference, confirmed): with the option off the reader answers `signature`, source `default`, and `git ls-tree` lists no such file.
- RED before the fixture option: the four new cases fail on the chat-path assertion (reader answered `signature` / `default` / scope `legacy`), the 113 existing cases pass. GREEN after: 117 of 117.
- `finish-feature.test.mjs` before the change: 113 of 113. After: 117 of 117.
- Closure proofs, run after the final change: `guard-maintenance-window-kernel-closure.test.mjs` 1 of 1 (no violations), `installed-bootstrap-import-closure.test.mjs` 1 of 1, `git-hook-runtime-snapshot.test.mjs` 8 of 8. "Before" runs of these three were not made (the patch only touches a test file). No kernel-listed file imports a new lib file; no kernel-list entry is needed.
- `close-path-e2e.test.mjs` (commits chat mode itself) is not edited by the patch and does not import the patched file. Its run against the clone (before the last small fixture narrowing, which touches only finish-feature.test.mjs) finished with 9 of 9 passing, exit 0.

## Not changed / not proven

- No production file, no registration (no new test file: the cases live in the already registered `finish-feature-tests` suite), no kernel-list entry.
- Not proven: that a signature-mode close is refused (that is S3); the pins say only what the chat path does today. The `closed-local` cases are not on the chat path by design (see above).
- The pins hold exact repair texts of the stops, so a deliberate text change in S3 for the chat branch will turn them red on purpose; the signature branch must not touch them.
- The full Verify was not run (the Coordinator's).
