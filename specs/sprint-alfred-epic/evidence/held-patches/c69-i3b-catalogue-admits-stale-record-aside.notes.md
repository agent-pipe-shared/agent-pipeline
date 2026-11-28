# C69 I3B — the guard command catalogue admits the routine-repair kind `stale-record-aside` by its exact argv shape

Applies AFTER the held patch c69b (and I3 inside it): it edits the same two files and is a delta `8e67558a..HEAD` on the c69b chain state. Against the bare repository `git apply --check` exits 1 by design; against the c69b integration clone it exits 0.

## What it adds

- `plugins/pipeline-core/lib/guard/command-catalogue-core.mjs` (`sanctionedRoutineRepairArgs`): `stale-record-aside` joins `ROUTINE_REPAIR_KINDS`. The value flag `--older-than-days` is parsed ONLY for that kind (on any other kind it stays an unknown `--` flag and the argv is refused). The kind is admitted only as
  `run stale-record-aside --root <root> --reason "<one line>" --older-than-days <n> --no-goldfish-running`, flags in any order, each exactly once, no positional, no `--started`, no `--class`, no other flag.
  `<n>` is decimal digits only, `^[1-9][0-9]{0,3}$` (no sign, no leading zero, 1 to 4 digits), and its number must be at least the library minimum.
- The minimum is restated as `ROUTINE_REPAIR_STALE_MIN_DAYS = 7` with a comment naming `STALE_RECORD_MIN_DAYS` in `lib/routine-repair.mjs` as its source. It is not imported: that module pulls fs/child_process/settled-pending-plan into the guard's module graph. The tests derive the admitted and the refused boundary (min, min-1) from the library constant, so a drift between the two values turns the suite red.
- `plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs`: six new cases (two titles, each in the three states `invalid`, `notReady`, `unavailable`):
  - `C69-I3B <state>: the stale-record-aside argv shape is admitted exactly` (6 admitted spellings: flag orders, 7, 30, 9999, absolute node path);
  - `C69-I3B <state>: stale-record-aside stays refused for a missing, repeated, signed, padded, too small or foreign argument, and --older-than-days stays off every other kind` (missing days, missing or doubled `--no-goldfish-running`, doubled or valueless `--older-than-days`, `--started`, `--class`, positional, extra flag, foreign root, missing or empty reason, values min-1, 0, 07, +7, -7, 7.5, 1e3, 10000, abc, empty, 0x10, a `&&` chain, and `--older-than-days` on heal, stop-failure-aside, settled-pending-aside, move-aside and slice-cancel, with and without `--no-goldfish-running`).
  The existing routine-repair cases are untouched; the import line gains `STALE_RECORD_MIN_DAYS as RR_STALE_MIN_DAYS`.
- Case-completion row (the Elephant registers it): suite `plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs`, new ids the six titles above (`C69-I3B invalid|notReady|unavailable: ...`).

## Why

I3 added the sixth closed routine-repair kind, but the catalogue admits routine-repair argv shapes by exact match, so without this change the guard refuses the new kind exactly when the lifecycle is not ready and the stale records block the running-scope check. Criterion binding: AC-239 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## Checks

RED first, against the unchanged catalogue (clone, `--test-name-pattern=C69-I3B`): the three "admitted exactly" cases failed with `refused an admitted shape: node <clone>/plugins/pipeline-core/scripts/routine-repair.mjs run stale-record-aside --root <tmp root> --reason "..." --older-than-days 7 --no-goldfish-running -- BLOCKED (guard-lifecycle-ready ...) GUARD-DEVPLAN-SHELL ... actual: 2, expected: 0` (tests 6, pass 3, fail 3; the three refusal cases were already green, as expected). After the change: tests 6, pass 6, fail 0.

Targeted suites on the committed final clone state (one at a time, `scratch/agent-out/test-in.mjs`, exit 0 each):

- `plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs`: tests 457, pass 454, fail 0, skipped 3 (the three skips are existing cases).
- `plugins/pipeline-core/lib/routine-repair.test.mjs`: tests 79, pass 79, fail 0.
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: tests 1, pass 1, fail 0.
- `c69-i3b-catalogue-admits-stale-record-aside.check.test.mjs` (real checkout): tests 2, pass 2, fail 0.

The bounded `capture-evidence.mjs` form was not used for these runs; the lines above are the printed result lines of each run.

## Not changed / not proven

- No existing routine-repair kind was widened; `heal`, `move-aside`, `slice-cancel`, `stop-failure-aside` and `settled-pending-aside` accept exactly what they accepted before.
- `command-catalogue-core.mjs` is 646 lines in the clone (below the 1000-line bound); the patch grows it by 10 lines (13 insertions, 3 deletions); the test file grows by 65 net lines.
- `routine-repair.mjs` itself does not require `--no-goldfish-running` for this kind; the catalogue is stricter than the script on purpose (the briefed shape).
- The full Verify and the integrated review were not run; the patch was not applied to the real checkout.
