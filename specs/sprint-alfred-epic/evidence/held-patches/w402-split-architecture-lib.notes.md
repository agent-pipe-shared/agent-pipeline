# w402 - architecture tooling moves into lib (candidate 33, slice C33-L3AR2, plan B.4 row "lib to scripts, architecture tooling")

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

targeted delivery: blocked (checkpoint). Four of the five scripts are handled; the evaluators of `architecture-fitness.mjs` stay in the
script because their closure reaches `scripts/architecture-remedy.mjs`, a file outside this slice's write scope (see "Open"). Three
suites are red because of the move (R1 case, kernel closure GMWKC01, baseline case 7.3); each is reported with its cause below.

## What

Each script keeps its path, every export name (counted and compared, see Proof) and its CLI. Its code moves, byte-identically, into a new
`plugins/pipeline-core/lib/architecture-*.mjs` file; the script imports from it and re-exports every name it exported before. Lib importers
are repointed (import path change only).

| Script | New lib file (lines) | Moved (base line numbers) |
|---|---|---|
| `scripts/module-inventory.mjs` (411 -> 81) | `lib/architecture-module-inventory.mjs` (340) | 14-341: schema cache, `extractFrontmatter`, `loadConceptFile`, `loadMapBundle`, the ADR draft reference helpers, `pathMatchesPattern`, `resolveModuleForPath`, `getReentryReadingOrder`, `inspectArchitectureReentryPointer`. The two imports of `./yaml-lite.mjs` and `./schema-lite.mjs` change from `../lib/` to `./`. |
| `scripts/generate-architecture-overview.mjs` (167 -> 39) | `lib/architecture-overview.mjs` (140) | 13-140: `OUTPUT` (gains `export`, the CLI still prints it), the HTML helpers, `renderArchitectureOverview`, `architectureOverview`, `checkArchitectureOverview`, `writeArchitectureOverview`. `DEFAULT_ROOT` and the direct-invocation block stay. |
| `scripts/architecture-baseline.mjs` (647 -> 142) | `lib/architecture-baseline-core.mjs` (518) | 18-520: schema and status constants, `SIGNIFICANCE_AXES`, the evaluator, `compileDecisionSummary`, `validateArchitectureDecision`. `parseArgs`, `printHelp` and `main` (an export) stay. |
| `scripts/architecture-fitness.mjs` (1,381 -> 1,358) | `lib/architecture-fitness-baseline.mjs` (36) | 23-24, 27, 72-91: `__dirname`/`DEFAULT_ROOT` (gains `export`), `SCHEMA_ARCHITECTURE_BASELINE`, `loadBaseline`. Only what the adoption code needs. |
| `scripts/architecture-adoption.mjs` (745 -> 276) | `lib/architecture-adoption-state.mjs` (482) | 19-21, 32-43, 45-488: both schema loads, `DEFAULT_ROOT`, the state and schema constants, `greenfieldMaterializationPending`, `adoptionRequiredRationale`, `resolveAdoptionState`, `generateAdoptionProposal`, `applyAdoptionDecision`, `checkPlanningAdoptionDisposition` and their private helpers. `PIPELINE_STATE_SCRIPT` (line 44) moves with its URL rebased from `./pipeline-state.mjs` to `../scripts/pipeline-state.mjs` and gains `export`; the script imports it for its own CLI message. The scratch-out helpers and `runCli` stay. |

Importers repointed: `lib/architecture-adoption-authority.mjs`, `lib/architecture-effective-decisions.mjs` (module inventory);
`lib/architecture-entry-readiness.mjs` (module inventory, adoption); `lib/architecture-design.mjs` (module inventory, overview);
`lib/onboarding-continuity.mjs`, `lib/architecture-prospective-materialization.fixture.mjs` (baseline `compileDecisionSummary`);
`lib/architecture-adoption-orientation.mjs`, `lib/architecture-design-test-fixture.mjs`, `lib/guard/entry-gates.mjs` (adoption).

## Why

Plan B.4: non-test lib files import `scripts/` code, which inverts the layering. The tooling scripts stay CLI entries; their shared code
lives in lib. How it was made: the fixed extractor (`harness/scripts/guard-split-map.mjs` from the build clone) `list --source` read all five
scripts to their last unit (it could not before, because of the trailing braced direct-invocation block); the cut itself was done with a
throwaway line-range script (scratch, not delivered) that reads the base text, writes the lib file and the script, and asserts each
cut line before it moves it; a second throwaway script proves each moved range verbatim.

## Proof (build clone, base `e7bb45e9f`)

- Export surface, base module (snapshot of the clone before the change) versus result module, each in its own node process (names,
  typeof, function name, length and source text, value for constants): `module-inventory.mjs` 11 exports, `generate-architecture-overview.mjs` 4,
  `architecture-baseline.mjs` 17, `architecture-fitness.mjs` 35, `architecture-adoption.mjs` 14, and the importers
  `architecture-adoption-authority` 12, `architecture-effective-decisions` 10, `architecture-entry-readiness` 13, `architecture-design` 22,
  `onboarding-continuity` 151, `architecture-prospective-materialization.fixture` 28, `guard/entry-gates` 5, `architecture-adoption-orientation` 3,
  `architecture-design-test-fixture` 1, `rigor-lifecycle` 8, and as sole entry points `architecture-boundary-check` 26, `pipeline-state` 56,
  `pipeline-start-preflight` 46 (a clean load, in a fresh process, at base and in the result): identical in every case, run on the final
  state (18 modules). Verbatim, the one non-OK line and the end of the output:
  `FAIL scripts/architecture-adoption.mjs: 14 exports (6 functions, 8 other) missing=[] extra=[] different=[DEFAULT_ROOT]` and
  `1 MODULE(S) DIFFER`. That difference is an artefact of comparing two different tree roots (`DEFAULT_ROOT` is `path.resolve(__dirname,
  "../../..")`, and the base snapshot and the clone sit in different directories); a second throwaway check printed
  `base DEFAULT_ROOT equals the tree root` and `result DEFAULT_ROOT equals the tree root`.
- Byte identity: the verify script printed `ALL MOVES VERBATIM`: 10 of 10 moved ranges verbatim in the lib files (modulo a leading
  `export `), none left in the scripts, and the only script lines that are not base lines are the added import and re-export lines (2 to 3
  per script). Three further lines are changed on purpose and are not part of that count: `PIPELINE_STATE_SCRIPT` (rebased URL, `export`),
  `OUTPUT` and `DEFAULT_ROOT` (gain `export`), and the relative import paths in the lib heads.
- Remaining static imports of the five scripts from non-test lib files, rg on the result: exactly three, `lib/guard/entry-gates.mjs:9`,
  `lib/architecture-entry-readiness.mjs:20` and `lib/rigor-lifecycle.mjs:11`, all of `architecture-fitness.mjs` (reason under Open 1).
  The other hits are strings (spawn-path constants, remedy text, kernel list), not imports.
- Boundary check on the clone before and after (`architecture-boundary-check.mjs --root <clone> --json`): violations 125 to 125, excepted
  27 to 27, source files 2,407 to 2,412 (five new lib files, owned by `pipeline-core`, no finding); by rule over-line-bound 47 to 47,
  unowned-path 78 to 78. `architecture-fitness.mjs` stays an over-line-bound finding (1,358 lines).
- Import graph (throwaway script, static and dynamic relative imports of non-test `lib`, `lib/guard`, `scripts`, `hooks`, 1,012 files to
  1,017): strongly connected components 5 before, 5 after. The new `architecture-adoption-state.mjs` and `architecture-baseline-core.mjs`
  join the one already existing large component (the same one their scripts were in, through `architecture-design.mjs` and
  `architecture-effective-decisions.mjs`); `scripts/module-inventory.mjs` and `scripts/generate-architecture-overview.mjs` are in no component.
  Files directly in `lib/` (non-test, non-fixture) with an edge to `scripts/` or `hooks/`: 61 before, 53 after. The three small leaves
  (`architecture-module-inventory`, `architecture-overview`, `architecture-fitness-baseline`) are in no cycle.
- No new lib file imports `scripts/` or `hooks/`. `architecture-adoption-state.mjs` line 38 holds the path CONSTANT `PIPELINE_STATE_SCRIPT`
  (a string for a spawn instruction, not an import; the R1 reader `extractJsImports` does not read it as one).
- The check test (`w402-split-architecture-lib.check.test.mjs`, 4 cases) was RED before the work (patch absent: 3 failing, 1 skipped, exit 1;
  evidence file `evidence/C33-L3AR2-red-evidence.txt`) and is GREEN after.

## R1 entries to remove (coordinator's job; case R1 of `scripts/architecture-boundary-check.test.mjs`)

Measured by running that case in the clone with the patch: "no longer import scripts/ or hooks/" names exactly four files, and no file is
newly added to the offenders:

1. `architecture-adoption-authority.mjs`
2. `architecture-adoption-orientation.mjs`
3. `architecture-design.mjs`
4. `architecture-effective-decisions.mjs`

The case then passes (the other 55 cases of the suite pass in the clone). Files that stay on the list for other imports:
`onboarding-continuity.mjs` (pipeline-state, continuity-status, check-private-identifiers), `architecture-entry-readiness.mjs` and
`rigor-lifecycle.mjs` (architecture-fitness, see Open; both also name other scripts).

## Kernel list entries needed (coordinator's job after the hand-back, not a stop condition)

`lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 was green at the base (0 violations measured in the clone, one run) and
shows 16 violations with the patch, every one of them a new edge to one of these five new files (the other ten cases pass). Each must join
`NEVER_LIFTABLE_KERNEL_PATHS` in `plugins/pipeline-core/lib/guard-maintenance-window.mjs` and be named in
`docs/guard-maintenance-window-threat-model.md` (GMWKC03 requires the prose to list every entry):

1. `plugins/pipeline-core/lib/architecture-module-inventory.mjs`
2. `plugins/pipeline-core/lib/architecture-overview.mjs`
3. `plugins/pipeline-core/lib/architecture-baseline-core.mjs`
4. `plugins/pipeline-core/lib/architecture-fitness-baseline.mjs`
5. `plugins/pipeline-core/lib/architecture-adoption-state.mjs`

The briefing's "8 base violations" did not match the measured base (0); the 16 are the full list printed by the suite.

## Not changed

No export name, signature or behaviour; no map, boundary policy, fitness model, baseline, `harness/` file, test file, or
`lib/guard/constants.mjs`; the one protected path touched is the single import line of `lib/guard/entry-gates.mjs` (Open 2; that hunk is
separable, because the script still re-exports the name, so dropping it leaves a working tree) (its three spawn-path constants and `lib/guard/entry-gates.mjs` line 268, `lib/architecture-entry-readiness.mjs`
line 61 are runtime spawn paths and stay). Unused imports left in the script heads are pruned only where the whole import line moved; the new
lib heads import what the moved text uses. The three fitness import lines of `lib/guard/entry-gates.mjs` (line 9),
`lib/rigor-lifecycle.mjs` (line 11) and `lib/architecture-entry-readiness.mjs` (line 20) are unchanged: each names
`evaluateArchitectureFitness`, which cannot move yet.

## Open (stop condition 3: a file outside the write scope is needed)

1. `architecture-fitness.mjs` is only partly handled. `enforceAntiFragmentation` (line 924, uses `isMisleadingTinyModuleOptimization`) and
   `evaluateArchitectureFitness` (line 1092, uses `compareRemedies`, line 1250) call `scripts/architecture-remedy.mjs`. A lib file that
   held them would import `scripts/` (a new R1 offender and against the briefing), and a lib copy of the remedy code would be a mirrored copy.
   The remedy script is a leaf (no imports, one non-test importer) and is not in this slice's write list. Exact amendment: add
   `plugins/pipeline-core/scripts/architecture-remedy.mjs` to the write scope of a successor slice; its 194 lines move into
   `lib/architecture-remedy.mjs` (inside the allowed name pattern) and the script re-exports; after that the evaluators of the fitness script
   (lines 23 to 1,301 less the part moved here) move into two part files under 1,000 lines, which also ends the script's over-line-bound
   finding. Until then `lib/guard/entry-gates.mjs`, `lib/rigor-lifecycle.mjs` and `lib/architecture-entry-readiness.mjs` stay importers of
   the fitness script.
2. `lib/guard/entry-gates.mjs` and `lib/guard/constants.mjs` are directly under `lib/guard/` and therefore protected source
   (`PB-GUARD-HOOKS`, plan B.4). Only `entry-gates.mjs` changes (one import path); applying that line to the real checkout goes through the
   protected-source route. `constants.mjs` is unchanged.
3. Source-text reader (finding, not edited): `scripts/architecture-baseline.test.mjs` case "7.3 reads the default schema from the plugin copy
   through fileURLToPath, never through the repository root" (line 432) reads `scripts/architecture-baseline.mjs` as text and slices from
   `export function validateArchitectureDecision` to `function parseArgs`; after the move both markers are gone from the script and the
   case fails (44 of 45 pass, the failing assertion is the first `assert.match` at line 435). The code it describes is byte-identical in
   `lib/architecture-baseline-core.mjs` (line 488 of the base). The case needs `BASELINE` to point at the lib file; that edit is outside
   this slice.
4. The four hand-kept fixture closure lists (`lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs`,
   `harness/scripts/check-verify-suite-registration.test.mjs`, `lib/project-onboarding-v3.test.mjs` SECGATE-2) name only the
   `project-authority` closure; `rg` finds no architecture lib file in any of them, so no new file must join them. Those four suites were not run.
5. Verify, Critic review and PO acceptance are not run.

## Deviations from the briefing (explicit)

1. The fitness script has no part files: only `lib/architecture-fitness-baseline.mjs` (36 lines) was cut, for the reason under Open 1.
2. The extractor `guard-split-map.mjs` was used for `list --source` only (all five scripts lexed to their last unit); no `extract`, `check`
   or `graph` map was built. The cut and its proof are the two throwaway line-range scripts described under Why.
3. Cycles: the briefing asks for no import cycle. `architecture-adoption-state.mjs` and `architecture-baseline-core.mjs` sit in the one
   large strongly connected component that already existed (5 components before and after, through `architecture-design.mjs` and
   `architecture-effective-decisions.mjs`); no new component was created, and the three small leaves are in no cycle.
4. Kernel closure: measured 0 violations at the base and 16 with the patch, not the briefed "8 base violations".
5. The harness moved the `lib/onboarding-continuity.test.mjs` run to the background at its 120 s limit; no other suite ran meanwhile.
6. The write list names `lib/guard/constants.mjs`; it needs no change (its constants are spawn paths) and is not touched.

## Not proven

Whether any of the five scripts is a declared public contract of `architecture/map` was not checked (the check does not depend on it:
paths and export names are unchanged). A sweep of test files that read a moved script as text found one (case 7.3 above); a text read
through a computed path would not be found by `rg`. Also run after the final state: `lib/architecture-prospective-materialization.test.mjs`
20/20 (the same-stem suite of the repointed `.fixture.mjs`).

## Suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`)

Green: `scripts/module-inventory.test.mjs` 29/29; `scripts/architecture-fitness.test.mjs` 75/75; `scripts/architecture-adoption.test.mjs` 59/59;
`lib/architecture-entry-readiness.test.mjs` 43/43; `lib/architecture-design.test.mjs` 38/38; `lib/architecture-adoption-orientation.test.mjs` 8/8;
`lib/architecture-effective-decisions.test.mjs` 27/27; `lib/architecture-design-test-fixture.test.mjs` 1/1;
`lib/guard/entry-gates-greenfield-pending.test.mjs` 11/11; `scripts/installed-bootstrap-import-closure.test.mjs` 1/1;
`lib/git-hook-runtime-snapshot.test.mjs` 8/8; `lib/onboarding-continuity.test.mjs` 333/333 (ran about 2 minutes);
importing suites `lib/architecture-public-greenfield-route.test.mjs` 10/10, `lib/architecture-close-disposition.test.mjs` 3/3,
`lib/pins/fitness-model-qualification-observed-at-implementation-boundary.test.mjs` 6/6,
`lib/pins/greenfield-architecture-entry-names-materialization.test.mjs` 5/5,
`lib/pins/brownfield-implementation-entry-demands-a-greenfield-design-block.test.mjs` 16/16,
`lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs` 44/44.

NOT run: the four fixture-list suites named under Open 4; `lib/git-hook-runtime-snapshot-fast-verify.test.mjs`; the remaining importing
suites (`scripts/pipeline-state.test.mjs`, `scripts/close-path-e2e.test.mjs`, `scripts/po-human-approval.test.mjs`,
`hooks/guard-lifecycle-ready.test.mjs`, `scripts/push-init.test.mjs`, `scripts/verify-evidence-producer.test.mjs`, the other `lib/pins/*`
suites that import a touched script); no `lib/rigor-lifecycle` same-stem suite exists. The Coordinator runs the full set.

Red, caused by this change (reported, not repaired): `scripts/architecture-baseline.test.mjs` 44/45 (case 7.3, above);
`lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 (16 violations, above);
`scripts/architecture-boundary-check.test.mjs` 55/56 (case R1, the four entries above).
