# C71-P: an argument refusal names every missing or invalid flag at once, with the usage line of the called subcommand

Toil rows W-T10 (C71 Windows triage) and C70 T11. Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## Apply order

The patch is the delta `e323b38ae..HEAD` of the clone `scratch/agent-out/c71-p`. It applies only AFTER candidate 70, the first C71 slices and ADRs, and C71-A to O2 including F3 and F4 are applied (`apply --check` against the integration clone `scratch/agent-out/c71-int`: exit 0; against the real checkout it is expected to fail until then).

## What

- New `plugins/pipeline-core/lib/argument-findings.mjs` (+ suite `argument-findings.test.mjs`, 6 cases): `argumentFindings(rows, values)` collects `<flag> <form> is missing` / `is invalid (got "<40 chars>")` per flag table row, `argvProblems` names every token-level fault of one argv, `flagValues` reads a malformed argv leniently, `argumentRefusalReason` appends `; usage: <line>`. It reads and runs nothing and never decides a code or an exit code.
- `close-coordinator.mjs` + `-support.mjs`: every subcommand (inspect, critic-independence, critic-standing, gate-changes, critic-addenda, drive, audit-index, write-cleanup-receipt, plan/apply-start, plan/apply-transition) goes through one `checkedArgs(command, argv, values, booleans, rows, code)`: same codes (`CLOSE-ARGS`, `CLOSE-INTENT`), same exit 2, one refusal naming every missing/invalid flag and ending in the usage line of that subcommand only (`closeUsage`, read from `CLI_HELP`, else built from the rows).
- `commit-pipeline-owned.mjs`: `CPO-ARGS` names every unexpected argument and the missing `--root` / `--agent | --human` together, then the unchanged hint and the usage line.
- `module-slice-proposal.mjs`: `MSP-USAGE` names the missing `--prd` and an invalid `--max-serial-depth` together (the separate `usage` field is unchanged).
- `prepare-dispatch.mjs`: `PREP-ARGUMENT` for a call without `--root` also names the other flags of its verb; `critic`, `design-review` and `reader-review` name all their missing/invalid flags at once (the `repair` field already carried the usage line of the called verb).
- `critic-dispatch-preflight.mjs`: all `CDP-ARGUMENT` faults of one call are collected (message = the faults joined, a single fault keeps its exact old message, which CDPF040 pins); the usage line of the called form (review or evidence sweep) rides as `details.usage` and on the stderr line; `CDP-INPUT` also names the exact-range `--base` when it refuses for a missing `--root`/`--candidate` and carries `details.usage`.
- `routine-repair.mjs`: `RR-ARGS` collects every parse fault of one call; every argument refusal (`RR-ARGS`, `RR-REASON-REQUIRED`, `RR-NO-GOLDFISH-RUNNING`, `RR-OLDER-THAN-DAYS`) carries a `usage` field with the usage line of the called kind.

## Suites and new case ids

routine-repair.test.mjs (3: `C71-P CLI: ...` x3), module-slice-proposal.test.mjs (assertions added to the serial-depth case), commit-pipeline-owned.test.mjs (2: `C71-P: ...`), prepare-dispatch.test.mjs (1: `C71-P: an argument refusal lists every missing required flag ...`), close-coordinator.test.mjs (1: `C71-P: a close-coordinator argument refusal ...`), critic-dispatch-preflight.test.mjs (1: `C71-P: CDP-ARGUMENT names every argument fault at once ...`), argument-findings.test.mjs (6). The suites with a growing case list need their case-completion row.

## RED / GREEN

RED (routine-repair, before the production edit): `run heal` with neither flag already named both flags (C70-B-4, the briefing's premise was already met in this base) but carried no usage line; the three `C71-P CLI` cases failed on `usage` undefined and on the missing `--root needs one value` finding. RED runs of the close-coordinator and critic-dispatch-preflight cases were NOT recorded: those production edits were made before their first run. GREEN: routine-repair 3/3 (`--name C71-P`), module-slice-proposal 19/19, commit-pipeline-owned 23/23, prepare-dispatch 71/71, close-coordinator 62/62, argument-findings 6/6, critic-dispatch-preflight: first full run 146/148 (CDPF040 pins the exact single-fault message, my case miscounted a duplicate), after the fix the filtered run `CDPF040|C71-P|CDP-INPUT` 4/4; the full suite was not re-run after the fix.

## Not changed

Codes, exit codes, refusal order and correct calls. `drive` keeps its separate `--dry-run`/`--apply` refusal and its `--phase` refusal. `startPlan`/`driveClose`/transition identity checks inside the library functions stay. `critic-round-cli.mjs`, `lib/routine-repair.mjs` (its multi-flag refusal exists since C70-B) and `lib/critic-dispatch-preflight-cli-support.mjs` are outside the write scope.

## Not proven

Pins outside the six named suites that match the old wording (`--root is required` of prepare-dispatch, `state who runs it`, `arguments invalid`) were not searched or run; the wording changed to `<flag> <form> is missing`. `critic-dispatch-preflight.mjs` is 994 lines (987 at the start of the slice, not 965): it grew by 7 and stays under 1000. `lib/routine-repair.test.mjs` is above 1000 lines already. Follow-up: register `plugins/pipeline-core/lib/argument-findings.test.mjs` in `harness/verify-suites.json` (the file of C71-I2).
