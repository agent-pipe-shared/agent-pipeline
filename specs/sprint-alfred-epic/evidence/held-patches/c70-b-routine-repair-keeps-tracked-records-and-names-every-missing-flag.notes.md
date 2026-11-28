# c70-b — routine-repair keeps tracked records, names every missing flag at once, and prints compactly

Applies on the applied candidate 69 chain (base 4d621efb23f5910258798f04f7a549cb2c5490f1). Criterion binding: AC-239 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What it adds

- `stale-record-aside` never moves a git-tracked record. ONE `git ls-files -z -- <candidate paths>` call from the repository root names the tracked set; a tracked record is kept and reported in `keptRecords` with the reason `tracked` (it is checked after every other keep reason, so a record kept today stays kept). A git failure refuses the whole run before any move with `RR-GIT-UNREADABLE`. The kind row's `does` text names the new clause.
- `planRoutineRepair` collects every missing or invalid argument of one call in today's order (`--reason`, `--root`, `<slice id>`, `--no-goldfish-running`, `--older-than-days`). One problem keeps its code and text unchanged; several give the code of the first one plus `missing: [{ flag, expected }]`. The CLI prints it (the result is spread into stdout). The slice-cancel class check (`RR-OUTSIDE-LIST`) still runs after the collection, as before.
- CLI output of `stale-record-aside`: `movedRecords` stays; the per-file `moved` list is replaced on stdout by `asideDir` and `movedCount` when every entry lies in one directory. The library result and the ledger line keep the full `moved` list. Other kinds keep their output.

## Checks

- RED before the production edit (against the original code), 5 new cases failed on missing behaviour: C70-B-1 (committed record was moved: actual `['D-A','D-B','D-TRK']`), C70-B-2 (exit 0, not refused), C70-B-3 and C70-B-4 (`missing` undefined), C70-B-5 (`moved` still printed).
- GREEN: `routine-repair.test.mjs` 84 of 84 pass (79 existing, none changed, plus 5 new).
- Case-completion row needed for the suite `plugins/pipeline-core/lib/routine-repair.test.mjs`: new case ids C70-B-1, C70-B-2, C70-B-3, C70-B-4, C70-B-5.
- Journey coverage: tracked/untracked mix and git failure covered; several-missing, single-missing (code and text unchanged) and CLI print covered; compact output covered for the single-aside case.

## Not changed / not proven

- `retained` still lists every kept record in the printed output (not asked for). A parse-level CLI error (for example move-aside without `--no-goldfish-running`) still reports one problem at a time; it is raised before the planner.
- The mixed-directory branch of the compaction (full `moved` kept) is not reachable by this kind and has no case.
- The routine was never run against the real repository; the full Verify was not run.
