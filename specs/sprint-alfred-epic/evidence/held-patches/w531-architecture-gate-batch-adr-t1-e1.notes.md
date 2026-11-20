# w531 — architecture gate batch (ADR-0107, T1 `repo-tools`, E1 exception batch): CHECKPOINT, two blockers outside the write scope (candidate 33)

Stacked on the candidate 33 build clone at base `3d26251c5c51e9faad995fe1574b61c660e607b4`. Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged. PO decisions of 2026-11-20: D-2 (Q-TEST option O1 in an ADR), D-3 (crossings to `repo-tools` authorized together with the first exception batch), D-4 (one ADR). **State: the patch carries the ADR and T1 only. E1 was not started** (stop condition, see below); the check file's "touches every listed file" case is therefore red on `architecture/boundary-policy.json` by design and was not weakened.

## What it adds (the patch is the diff of three clone commits)

- `docs/adr/0107-layer-order-facade-policy-and-test-import-rule.md` and its row in `docs/adr/README.md`: the layer order, the permanent facade policy, no file moves, Q-TEST option O1 (O2 and O3 rejected with the reasons of plan B.3), and the statement that the check change implementing O1 is not part of this delivery and is a prerequisite of T2.
- T1: `architecture/map/repo-tools.md` (`ownedPaths: scripts/**`, `allowedDependencies: pipeline-core, schemas`, no public contract, entry point `plugins/pipeline-core/scripts/module-inventory.test.mjs`), the index text (6 governed modules, one link), the overview regenerated with `node plugins/pipeline-core/scripts/generate-architecture-overview.mjs --root <clone> --write` (`--check`: "Architecture overview current"), and `architecture/fitness-model.json`: the module mirror row and the two crossings `pipeline-core -> repo-tools` and `harness -> repo-tools` (diff of the model: +30 lines, no removal, no new key).
- A second commit amends T1: the first version declared two `scripts/*.test.mjs` entry points; the architecture-entry-readiness suite copies the live map into a fixture where those files do not exist (`missing-verification-entry-point`), and a module must declare at least one entry point. The entry point is now the existing plugin test the `schemas` and `governance` modules also name.

## Boundary check, before and after (`architecture-boundary-check.mjs --root <clone> --json`, counts and `staleExceptions` only)

| | before | after T1 |
|---|---|---|
| status | findings | findings |
| modules | 5 | 6 |
| violations | 121 (over-line-bound 43, unowned-path 78) | 44 (over-line-bound 43, forbidden-dependency 1, unowned-path 0) |
| excepted | 28 | 28 |
| exceptions in policy | 117 | 117 |
| staleExceptions | 62 | 62 |

All 78 unowned paths sit under `scripts/` (47 top-level, 27 in `scripts/clone-slice`, 4 in `scripts/greenfield-watch`), so `scripts/**` takes unowned from 78 to 0, not to 2 as briefed; the briefed 76 is the plan's older measurement.

## Why it stops (two blockers, both need a file outside the write scope)

1. **A new `forbidden-dependency` finding, 0 to 1:** `scripts/refresh-derived-files.test.mjs` imports `../../plugins/pipeline-core/lib/test-case-completion.mjs`, "outside the project". The cause is fixture source inside template strings at lines 156 and 276 of that test, which the import scanner reads as the file's own import. Any single-owner file gets the finding; the plan's "no exception, nothing else changes" cannot hold. Exact-path `ownedPaths` skipping the file does not help: the test-owner derivation re-owns it through its mirrored source `scripts/refresh-derived-files.mjs`. A policy exception or an `excludedPaths` entry is forbidden. Options for the Coordinator: edit that test so the specifier is not a literal import statement (a slice before T1), change the checker, or have the PO accept the finding.
2. **`plugins/pipeline-core/scripts/module-inventory.test.mjs` case "successfully loads live map bundle with 5 governed modules" is red** (`actual 6, expected 5`: 28 of 29 pass). It hard-codes the module count; a test change is out of scope and forbidden here. It is needed in the same chain as the T1 commit (restate the count under QG-04).

## Suites run in the clone (one at a time, `test-in.mjs`)

- `architecture-fitness.test.mjs`: 75 of 75 pass (after the final commit).
- `architecture-boundary-check.test.mjs`: 56 of 56 pass.
- `lib/pins/greenfield-adr-references-keep-navigation-current.test.mjs`: 8 of 8 pass.
- `lib/architecture-entry-readiness.test.mjs`: 43 of 43 pass (after the entry-point amendment; red before it).
- `module-inventory.test.mjs`: 28 of 29 pass, the one red is blocker 2.
- Not run: the other suites that read `architecture/map` or `fitness-model.json` (`architecture-adoption`, `architecture-push-currency`, `gate-definition-changes`, `architecture-design`, `pre-commit-hook-install`, `push-init`, the pins, and the rest of the list from `rg -l`), `refresh-derived-files.mjs --check`, `post-sitting-checks.mjs`, the map-currency check (T1 changes no public contract of an existing module, and the new module lists none).

## Not changed / not proven

- E1 not done: `staleExceptions` is still 62 entries (62 stale `over-line-bound` entries, mostly test files that fell under the bound; the list is read from the check JSON at build time). No policy entry was deleted, none added, no bound raised.
- Not proven: that the overview regeneration and the new map commit are stable under the close-time fitness bindings (row 13 of the plan) and the adoption snapshot; no signature or acknowledgement was attempted, the PO applies the GS-16/GS-17 files once.
- The fitness-model `modules` mirror was extended (as briefed) instead of removed (plan C.1 row 5 prefers removal); it already lacked `governance`.
