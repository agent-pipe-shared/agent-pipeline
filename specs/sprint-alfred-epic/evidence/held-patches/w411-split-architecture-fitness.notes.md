# w411 - the architecture fitness evaluators and the remedy generator move into lib (candidate 33, slice C33-L3AR3, plan B.4 row "lib to scripts, architecture tooling", part 2 of 2)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

targeted delivery: green for the targeted checks named under "Suites run"; two cases are red because of the move, by design and as the briefing
expects (kernel closure GMWKC01 and case R1 of the boundary check; both are Coordinator list edits, see below). Integrated review, Verify and PO acceptance are pending.

Stacking: the patch is the diff of clone commit `bc383b53e` against clone HEAD `3be8d1607` (candidate 33 chains B to G, the fixed extractor, the
part 1 move held as w402 and its Coordinator follow-up). It applies to the clone base (`git apply --check` in a checkout of `3be8d1607`: exit 0), not to the real repository until w402 and the
follow-up are applied there; the check file reports that as a skipped case.

## What

| Script | New lib file (lines) | Moved (base line numbers) |
|---|---|---|
| `scripts/architecture-remedy.mjs` (194 -> 8) | `lib/architecture-remedy.mjs` (195) | 8-194 (`REMEDY_PENALTY_FRAGMENTATION`, `isMisleadingTinyModuleOptimization`, `compareRemedies`), verbatim. The script keeps its shebang, SPDX and doc header and re-exports the three names. It had no CLI. |
| `scripts/architecture-fitness.mjs` (1,358 -> 135) | `lib/architecture-fitness-evaluators.mjs` (695) | 25-707: the evidence schema and outcome constants, `EVALUATION_MODES`, `PROPERTY_CLASSES`, `loadFitnessModel`, `saveBaseline`, `applyRatchet`, `extractJsImports`, and the evaluators of property classes 1 to 7 (module identity to navigation currency). |
| same | `lib/architecture-fitness-core.mjs` (602) | 708-1277: the evaluators of classes 8 to 10, `enforceDeterministicPassRule`, `enforceAntiFragmentation`, the fitness-model qualification (`inspectFitnessModelMaterialization`, `qualifyFitnessModelRun`, `runFitnessQualification`), the size budgets and `evaluateArchitectureFitness`. |

The script keeps `runCli`, the direct-invocation guard and every export name: it imports what `runCli` needs from the two parts and
re-exports all other names (20 from part 1, 13 from part 2, the two from `architecture-fitness-baseline.mjs` as before: 35 exports).

The cut (decided from the dependency graph, computed with the lexer of the extractor): part 1 holds everything the other part needs from
it (the outcome constants, the model and ratchet functions, the seven evaluators); part 2 holds the rest, with `evaluateArchitectureFitness`
which calls all of them. Part 2 imports part 1, part 1 imports neither part 2 nor the remedy (no cycle). The head of each part holds only the
imports its moved text uses; the relative specifiers change from `./` and `../lib/` (script-relative) to `./` (lib-relative): the module inventory
and adoption state now come from `lib/architecture-module-inventory.mjs` and `lib/architecture-adoption-state.mjs` (the lib implementations
that the scripts re-export), `record-only-paths`, `architecture-adoption-authority` and `architecture-fitness-baseline` are lib already. The
script's unused imports (`fs`, `validateAgainstSchema`, the module inventory, adoption and remedy imports) are dropped with the code that used
them.

Importers repointed (import path change only): `lib/guard/entry-gates.mjs` (`architecture-fitness-core`), `lib/architecture-entry-readiness.mjs`
(`evaluateNavigationCurrency` from the evaluators, `evaluateArchitectureFitness` from the core), `lib/rigor-lifecycle.mjs` (`PROPERTY_CLASSES`
from the evaluators, `evaluateArchitectureFitness` from the core).

## Why

Plan B.4: non-test lib files imported `scripts/` code, which inverts the layering. After this slice no non-test lib file imports
`scripts/architecture-fitness.mjs`; the script is a CLI entry plus re-exports, its over-line-bound finding is gone (1,358 -> 135 lines) and
each part is under 1,000 lines. Method as for part 1 (w402): the extractor `guard-split-map.mjs list --base <sha> --source <path> --repo <clone>`
read the script to its last unit (lines 23-1,356 listed); the cut is a throwaway line-range script that asserts each cut line (scratch, not
delivered), a second throwaway script proves it.

## Proof (clone, base `3be8d1607`; evidence = printed output of the throwaway scripts)

- Export surface, base tree (extracted from the base commit) versus result tree, each module in its own node process (names, typeof,
  function name, length, source text, value for constants): `architecture-fitness.mjs` 35 exports, `architecture-remedy.mjs` 3,
  `lib/guard/entry-gates` 5, `architecture-entry-readiness` 13, `rigor-lifecycle` 8, `architecture-boundary-check` 26, `pipeline-state` 56,
  `pipeline-start-preflight` 46, `architecture-baseline` 17, `module-inventory` 11, `generate-architecture-overview` 4, `architecture-design` 22,
  `onboarding-continuity` 151: identical in every case. The one non-identical line is `architecture-adoption.mjs`, 14 exports,
  `different=[DEFAULT_ROOT]`: the same two-tree-root artefact as in w402 (`DEFAULT_ROOT` is derived from the file's own location and the base tree
  and the clone sit in different directories); it is not touched by this patch.
- Byte identity: printed `ALL MOVES VERBATIM`: part 1 holds base lines 25-707 verbatim, part 2 lines 708-1277, the remedy lib lines 8-194; the
  script keeps lines 1-12 and the CLI handler to the end verbatim. Script lines that are not base lines: 39 (the two new import lines and
  the two re-export blocks with their braces; the remaining new-script lines also occur in the base).
- Remaining non-test lib importers of `scripts/architecture-fitness.mjs` (rg): none. The names in lib that still contain the path are
  strings (spawn-path constant `lib/guard/entry-gates.mjs` line 268, a comment in `architecture-entry-readiness.mjs`).
- Import graph (throwaway script, static and dynamic relative imports of non-test `lib`, `lib/guard`, `scripts`, `hooks`; 1,017 files to 1,020):
  strongly connected components 5 before, 5 after (sizes 2, 7, 150, 2, 2 to 2, 7, 149, 2, 2). `architecture-fitness-evaluators` and
  `architecture-remedy` are in no cycle; `architecture-fitness-core` is in the one large component that already existed (149 files after,
  150 before); the component list was not diffed file by file, so which files left it is not stated beyond the sizes. No cycle between the two
  parts (part 1 imports neither part 2 nor the remedy; the graph shows part 1 imports only three leaves). Files directly in `lib/` with an edge to `scripts/` or `hooks/`: 49 before, 48 after.
- No new lib file imports `scripts/` or `hooks/` (check file, case 4, and the graph above).
- Boundary check (`architecture-boundary-check.mjs --root <clone> --json`, counts field): before (a shared clone of the base commit) sourceFiles
  2,412, modules 5, violations 125, excepted 27; after sourceFiles 2,415, modules 5, violations 124, excepted 27. The three new lib files are
  owned by `pipeline-core` (the counts field only was read; the per-violation list was not diffed, so that the one violation that went is the
  script's over-line-bound finding is inferred from the line count, not measured). `import.meta` does not occur in any of the three new lib files
  (rg), so no URL specifier changes depth.

## R1 entries to remove (Coordinator's job; case R1 of `scripts/architecture-boundary-check.test.mjs`)

Measured by running that suite in the clone with the patch (55 of 56 pass): R1 fails with "lib/ file(s) no longer import scripts/ or hooks/ (delete
them from LIB_INVERSION_OFFENDERS): architecture-entry-readiness.mjs". Exactly one file, and none newly added. `rigor-lifecycle.mjs` stays on the
list (it still imports other scripts). `lib/guard/entry-gates.mjs` is not on the list (it is under `lib/guard/`).

## Kernel list entries needed (Coordinator's job; not a stop condition)

`lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 was at 0 violations before (measured: the suite run in a checkout of the base commit,
11 passed, 0 failed) and shows 10 violations after, every one a new edge to one of these three new files (the other ten cases pass). Each must join `NEVER_LIFTABLE_KERNEL_PATHS` in
`plugins/pipeline-core/lib/guard-maintenance-window.mjs` and be named in `docs/guard-maintenance-window-threat-model.md` (GMWKC03 requires the
prose to list every entry):

1. `plugins/pipeline-core/lib/architecture-fitness-evaluators.mjs`
2. `plugins/pipeline-core/lib/architecture-fitness-core.mjs`
3. `plugins/pipeline-core/lib/architecture-remedy.mjs`

The Coordinator also needs to see that the new parts import `architecture-module-inventory`, `architecture-adoption-authority`,
`architecture-adoption-state`, `architecture-fitness-baseline` and `record-only-paths` (all already kernel-listed: no violation names them).
I did not add the three entries and re-run, because that edits `lib/guard-maintenance-window.mjs` and the threat model (outside the write list);
that the closure then holds at 0 is therefore not measured.

## Not changed

No export name, signature or behaviour; no map (`architecture/map` names `scripts/architecture-remedy.mjs` and the fitness script as
files, they still exist), boundary policy, fitness model, baseline, `harness/` file, test file or kernel list; the stale sentence in the header of
`lib/architecture-fitness-baseline.mjs` ("the evaluators stay in the script ... remedy ... which this slice does not move") is now untrue but the file
is outside this slice's write list (reported; a comment only). The protected path touched is the single import line of
`lib/guard/entry-gates.mjs` (the hunk is separable because the script still re-exports the three names; its spawn-path constants at line 268 stay).
`lib/architecture-fitness-baseline.mjs` was not changed.

## Open

1. Verify, Critic review and PO acceptance are not run (Coordinator).
2. The four hand-kept fixture closure lists named in w402 Open 4 were not re-run; `rg` finds `architecture-remedy` in none of them.
3. Suites not run: see below.

## Deviations from the briefing (explicit)

1. The patch does not apply to the real HEAD (it needs w402 and the Coordinator follow-up first); the briefing said it must, and also asked for a
   skipped case when it cannot: the check file reports that case as skipped, not failed. It does apply to the clone base it was built on.
2. Two suites (`lib/git-hook-runtime-snapshot.test.mjs` and `lib/architecture-design.test.mjs`) were started in parallel by mistake (a single tool
   message); each has its own private TMPDIR through `test-in.mjs` and both finished green. All other suites ran one at a time.
3. The cut follows the briefed suggestion: the first dimension group (classes 1 to 7) with the model and ratchet code in part 1, the rest with
   `evaluateArchitectureFitness` and the qualification in part 2.
4. I ran `git clone --shared` and `git checkout --detach` of the clone base into `scratch/agent-out/c33/l3ar3-base-git` (through a throwaway node
   script) to measure the "before" boundary counts and kernel closure; it is a scratch checkout, not the clone or the real repository, but it is a
   writing git command and is reported as such. Scratch leftovers (untracked, not delivered): `scratch/agent-out/c33/l3ar3-base`,
   `scratch/agent-out/c33/l3ar3-base-git` (a nested `.git`) and the throwaway scripts `scratch/agent-out/c33/l3ar3-*.mjs`.
5. The harness moved the `hooks/guard-lifecycle-ready.test.mjs` run to the background at 180 s; it finished alone (no other suite ran meanwhile).
6. The check file's last case title was renamed after it was green (from "...and the script re-exports from the lib parts" to "...drop their import of
   scripts/architecture-fitness.mjs"): the old title claimed an assertion the body never made; the assertion itself is unchanged and nothing was weakened.
7. No dispatch record was written (native host-commit rule); no `testFirst` key is returned (the RED run was made, but not with the redacting evidence writer).

## Suites run in the clone (`scratch/agent-out/test-in.mjs`, one at a time unless noted)

Green: `scripts/architecture-fitness.test.mjs` 75/75; `scripts/architecture-remedy.test.mjs` 6/6; `lib/architecture-entry-readiness.test.mjs` 43/43;
`lib/architecture-design.test.mjs` 38/38; `lib/guard/entry-gates-greenfield-pending.test.mjs` 11/11;
`lib/architecture-close-disposition.test.mjs` 3/3; `lib/pins/fitness-model-qualification-observed-at-implementation-boundary.test.mjs` 6/6;
`lib/pins/greenfield-adr-references-keep-navigation-current.test.mjs` 8/8;
`lib/pins/design-phase-runs-critic-advisor-and-readiness-instead-of-one-review.test.mjs` 23/23;
`lib/pins/greenfield-implementation-entry-with-pending-verification-surfaces.test.mjs` 7/7;
`scripts/installed-bootstrap-import-closure.test.mjs` 1/1; `lib/git-hook-runtime-snapshot.test.mjs` 8/8.
Red by design: `lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 (10 violations, above); `scripts/architecture-boundary-check.test.mjs`
55/56 (case R1, one entry, above).
The check file (5 cases): 4 pass, 1 skipped (the repository root does not apply the patch cleanly), exit 0; it was RED before the work (patch
absent: 4 failing, 1 skipped, exit 1).

Also green: `hooks/guard-lifecycle-ready.test.mjs` 450 tests, 447 pass, 0 fail, 3 skipped (it imports and spawns the fitness script).
Same-stem discovery (`rg --files <clone>/plugins/pipeline-core | rg <stems>`) for the five touched stems finds suites only for
`architecture-fitness`, `architecture-remedy`, `architecture-entry-readiness` and `entry-gates` (`entry-gates-greenfield-pending`); none for
`rigor-lifecycle` (measured); all of them ran green above.

NOT run: `scripts/close-path-e2e.test.mjs`, `scripts/verify-evidence-producer.test.mjs`, `scripts/close-coordinator.test.mjs`,
`scripts/pipeline-state.test.mjs`, `scripts/generate-runbook.test.mjs`, `lib/pins/*` suites other than those listed, the four fixture-list
suites. The Coordinator runs the full set.
