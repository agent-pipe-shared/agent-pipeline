# Architecture remediation plan: the Pipeline's own source under the module, layering and size rules it imposes

Slice C33-AFR, AC-108. Date 2026-11-20. Measured tree: the checkout at commit 9b4100061c7ea02e78cbe5beae5507563223d64b (candidate 32 content; the candidate 33 held patches are patch files and change none of the structure measured here). Source item: `backlog/items/2026-11-19-the-pipeline-does-not-meet-the-module-and-size-rules-it-imposes-on-projects.md`.

This is a plan. It changes no code, no map, no policy. Its one organising rule comes from the PO's central risk: **the rebuild must never create a new drift or status problem**, because a repository whose map, ADR scoping, baseline, adoption record or lifecycle state disagree blocks itself and the repositories that read it. Every stage below is therefore built so that it either touches none of the map-bound artifacts (the default), or changes the whole bound cluster in ONE commit that a named command proves consistent.

How to read it: section A holds counted numbers with their definitions; B the target structure and what could not be decided from code; C the drift analysis (it opens with the answer the Coordinator asked for first); D the slices; E the user-repository statement; F the decisions only the PO can take and everything that was not verified.

## A. Measurements

### A.1 Commands and counting definitions

All numbers were taken on the checkout named above, read-only. Two sources:

1. **The Pipeline's own check**, exactly as shipped: `node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root . --json` (exit 1 = findings). Fields used: `policy`, `counts`, `violations[].rule`, `violations[].detail`, `staleExceptions`. Rule counts are the `violations` entries grouped by `rule`. The same grouping is what `scripts/post-sitting-checks.mjs` (row `architecture-boundary`) counts from the text output.
2. **A read-only survey script** (not part of this deliverable, kept untracked in `scratch/`, built on the check's own exported helpers `checkArchitectureBoundaries` and `extractJsImports`). Definitions, so that any Goldfish can recompute:
   - File set: `git ls-files`, extension in `.js .mjs .cjs .ts .mts .cts .jsx .tsx`, minus `specs/**`, `backlog/evidence/**`, `.claude/**`, and generated output (`*.bundle.*`, `*.min.*`, any `dist/` directory). These are the exclusions of `architecture/boundary-policy.json` plus the managed and generated ones of the check (`MANAGED_EXCLUSIONS`, `isGeneratedArtifact`).
   - Test predicate: the check's `isTestFile` (a `.test`/`.spec` infix, a `_test` suffix, a `test_` prefix, or a `test`/`tests`/`__tests__`/`spec` directory).
   - Line count: the check's `lineCount` (newlines, plus one when there is no trailing newline).
   - Import edge: every relative specifier (`./`, `../`) found by `extractJsImports` (static import, export-from, dynamic `import("...")`, `require("...")`), resolved against `git ls-files`. Package and `node:` imports are not edges. Runtime-built paths are not seen (the check states the same limit in `BOUNDARY_COVERAGE`).
   - "Fixture/helper": a lib file whose name contains `fixture` or starts with `test-`.
   - "Fan-in": the number of distinct files with an edge to the file; "non-test fan-in" counts only non-test importers; "importing suites" are test files with an edge to it (suites that only run it as a child process are not counted, so this is a lower bound for the pin).
   Reproduction route for the committed record: the candidate 33 chain adds measuring scripts (`scripts/arch-measure-summary.mjs` is already tracked); I did not read it, see F.2 item 4. Slice REL-1 (section D) makes the release numbers a tracked, reproducible output.

### A.2 The check, as it stands

| Quantity | Value | Source |
|---|---|---|
| status / exit | `findings` / 1 | check JSON |
| tracked source files seen by the check | 2,383 (all source extensions, tests included) | `counts.sourceFiles` |
| modules in the map | 5 (`pipeline-core`, `harness`, `schemas`, `backlog`, `governance`) | `counts.modules`; `node plugins/pipeline-core/scripts/module-inventory.mjs --help` |
| violations | **127** = 50 `over-line-bound` + 76 `unowned-path` + 1 `forbidden-dependency` | grouped `violations[].rule` |
| accepted (excepted) violations | 28 | `counts.excepted` |
| policy exceptions | **117** = 103 `over-line-bound` + 11 `forbidden-dependency` + 3 `unowned-path` | `policy.exceptions`; `architecture/boundary-policy.json` |
| status of the 117 | 55 stale (never a failure; 54 name test files, which candidate 32 exempts from the hard bound; 1 names `plugins/pipeline-core/lib/po-gate-authority.mjs`, accepted 1,032, now under the bound), 34 outgrown (the file passed its accepted size, reported as a violation), 28 still satisfied (14 over-line, 11 forbidden-dependency, 3 unowned) | `staleExceptions`; `violations` whose detail says "past its accepted" |
| the 50 over-line findings | 34 with an exception the file outgrew + 16 with no exception | same |
| the 76 unowned paths | `scripts/` 45, `scripts/clone-slice/` 27, `scripts/greenfield-watch/` 4 (8 of the 76 are test files) | `violations[]` grouped by directory |
| the 1 forbidden dependency | `plugins/pipeline-core/scripts/check-vendored-template-sync.mjs` imports `harness/scripts/generate-vendored-canon.mjs` (a dynamic import at line 48 inside a try/catch with a fallback list) | `violations[]` |
| the fitness model | `architecture/fitness-model.json` lists **4** modules (no `governance`) while the map lists 5: a mirrored copy that is already out of date | file read |

Correction to the item: it reports 125 findings and 74 unowned paths; the checkout gives **127 and 76** (the top-level `scripts/` folder grew by two files). The 103 size exceptions are confirmed (they are the over-line subset of the 117).

### A.3 Size (non-test source)

| Quantity | Value |
|---|---|
| non-test source files / lines | 1,166 / 375,444 |
| test files / lines | 1,202 / 447,952 |
| non-test files over 1,000 lines | **64**, holding **140,142** lines (37.3 % of the non-test lines) |
| over 2,000 / over 5,000 | 14 / 4 (`scripts/pipeline-state.mjs` 16,029; `lib/onboarding-continuity.mjs` 13,238; `lib/project-onboarding-v3.mjs` 8,317; `lib/human-guard-override.mjs` 7,255) |
| test files over 1,000 lines | 77 (the item says 76; tests carry no hard bound since candidate 32, only the report-only size budgets) |

By area (non-test files, lines, files over the bound): `plugins/pipeline-core/lib` 635 / 202,094 / 31; `plugins/pipeline-core/scripts` 351 / 125,760 / 24; `plugins/pipeline-core/hooks` 38 / 18,423 / 5; `harness` 68 / 22,275 / 3; top-level `scripts` 68 / 3,798 / 0; `setup.mjs` 1 / 1,921 / 1. Sum of the over-bound column: 64.

Largest growth past an accepted ratchet (accepted to now): `scripts/pipeline-state.mjs` 13,850 to 16,029 (+2,179); `lib/native-goldfish-host-state.mjs` 1,614 to 2,526 (+912); `lib/onboarding-continuity.mjs` 12,365 to 13,238 (+873); `lib/human-guard-override.mjs` 6,840 to 7,255 (+415); `scripts/security-scan.mjs` 1,211 to 1,604 (+393). The ratchet is being outgrown, not respected.

### A.4 Layering and cycles (non-test source edges)

7,982 edges in all, 3,718 from non-test files. Between areas (non-test):

| From to | Edges | Reading |
|---|---|---|
| scripts to lib | 1,336 | correct direction |
| hooks to lib / hooks to lib/guard | 244 / 23 | correct |
| lib/guard to lib | 66 | correct |
| harness to lib / scripts / hooks / lib/guard | 51 / 10 / 1 / 1 | harness above the plugin: correct |
| **lib to scripts** | **75** (53 files; 63 edges from 45 files when fixture/helper files are left out) | inverted |
| **lib/guard to scripts** | **13** (8 files) | inverted |
| **lib to hooks** | **11** (11 files) | inverted (not in the item) |
| **lib/guard to hooks** | **11** (11 files) | inverted (not in the item) |
| hooks to scripts / scripts to hooks | 4 / 4 | cycle between the two entry layers |
| lib to lib/guard | 3 | inverted (guard sits above lib) |
| scripts to harness | 1 | the one `forbidden-dependency` |
| scripts to lib/guard | 3 | correct |

**The "38 files in lib importing scripts" of the item is not reproduced.** Counting definitions give 45 files (files directly in `lib/`, non-test, fixtures excluded), 53 (fixtures included), 61 (lib/guard included; 88 edges), and 229 files when test-source edges are counted (379 edges). Whichever reading is used, the inversion is real and larger than reported. 39 distinct script files are the targets; `scripts/pipeline-state.mjs` is imported by 17 non-test lib files (11 when fixtures and lib/guard are left out), `scripts/critic-packet-preflight.mjs` by 7, `scripts/module-inventory.mjs` by 4. The 22 lib and lib/guard imports of `hooks/` target four files: `guard-command-grammar.mjs` (13 importers), `guard-gate-strength.mjs` (4, plus 2 from scripts), `guard-dispatch-budget.mjs` (4), `guard-dispatch.mjs` (1).

Folder pairs that import each other (non-test; file edges each way): `harness/scripts` and `plugins/pipeline-core/scripts` (7/1); `hooks` and `lib` (244/11); `hooks` and `lib/guard` (23/11); `hooks` and `scripts` (4/4); `lib` and `scripts` (74/1,311); `lib` and `lib/guard` (3/66); `lib` and `scripts/security-adapters` (1/2); `lib/guard` and `scripts` (13/1); `scripts` and `scripts/security-readiness` (4/5). **Nine**, as in the item. Counting test-source edges as well gives 15 pairs.

**Test-source edges across the same layers** (they decide section B, question Q-TEST): lib tests to scripts 289, lib tests to hooks 57, hooks tests to scripts 21, scripts tests to hooks 17, scripts tests to harness 5, lib tests to harness 6, and 241 hooks tests to lib. A folder-layer module cut that checks test files like any other file would turn roughly 400 of these into findings.

### A.5 Fan-in of the large files (item numbers not reproduced)

| File | Lines | Non-test importers | Importing suites | Item says |
|---|---|---|---|---|
| `lib/worktree-lifecycle.mjs` | 2,581 | 64 | 78 | 71 |
| `lib/onboarding-continuity.mjs` | 13,238 | 38 | 45 | 42 |
| `scripts/pipeline-state.mjs` | 16,029 | 28 | 64 | 29 |
| `lib/project-authority.mjs` | 1,103 | 71 | 14 | not listed |

The differences are small and unexplained by the definitions above (the item does not state its definition). The ranking is unchanged.

### A.6 The map and the module id

`architecture/map/pipeline-core.md` owns `plugins/pipeline-core/**` with `allowedDependencies: [schemas]`, a `publicContracts` list of 132 lines, a `verificationEntryPoints` list of 108 lines and three ADR references (front-matter line counts). `harness` may depend on `pipeline-core` and `schemas`; `schemas`, `backlog`, `governance` depend on nothing. Ownership is decided by the **longest matching pattern** (`owningModules` in `plugins/pipeline-core/scripts/architecture-boundary-check.mjs`, `resolveModuleForPath` in `module-inventory.mjs`); the grammar of a pattern is only `dir/**`, `dir/*` (direct children) or an exact path (`pathMatchesPattern`). Both facts shape section B.

### A.7 What was not measured

Function counts per responsibility, runtime coupling (dynamic paths, files shared on disk), whether size slows agents (the item's open Step 0), cohesion of lib by name family (no strongly-connected-component analysis was run), and the line count of generated or vendored copies.

## B. Target architecture

### B.1 Derivation rules

1. **Keep the id `pipeline-core`.** Every artifact that names it today (A.6; section C table) stays resolvable if new modules are carved out with LONGER `ownedPaths` and `pipeline-core` keeps the residue. Nothing is renamed or orphaned, so question 3 needs no migration of existing records. This is the single most drift-reducing decision of the plan.
2. **Truth before shape.** The map is made true by the smallest set of modules whose declared dependencies equal the real, acyclic edges. A module cut that is made before the layering is restored either produces forbidden-dependency findings (the 75+13+11+11 inverted edges and about 400 test edges) or has to declare a cycle; exceptions are off the table (no new exception, no raised ratchet). So the item's "map first" order survives only for the top-level `scripts/` ownership; everything else is **layering first, module cut second**.
3. **No file moves for the map's sake.** The ownership grammar has no prefix glob (`lib/critic-*` is not expressible), so a domain module inside `lib/` would need its files moved into a folder, which rewrites thousands of importers and, for test files, entries of the protected `harness/verify-suites.json`. The plan therefore cuts only along folders that exist and splits big files IN PLACE behind a facade (D.3).

### B.2 Target modules (staged; each stage is a valid end state)

| Stage | Module | ownedPaths | allowedDependencies | Evidence from the code |
|---|---|---|---|---|
| T1 | `repo-tools` (new) | `scripts/**` (top-level; exact paths `setup.mjs`, `install-agy.mjs`, `setup.test.mjs` optional) | `pipeline-core`, `schemas` | The 68 non-test and 8 test files under `scripts/` import only `plugins/pipeline-core/lib` (8 edges); nothing imports them. Removes 76 unowned findings with no exception. `setup.mjs` and the two root files are imported by `harness` (2 edges) and import lib (11) and scripts (2). |
| T2 | `pipeline-core-lib` | `plugins/pipeline-core/lib/*` | `schemas` | Foundation: receives 1,336 + 244 + 66 edges from above and (after layering) sends none upward. |
| T2 | `pipeline-core-guard` | `plugins/pipeline-core/lib/guard/**` | `pipeline-core-lib` | 66 edges down to lib; 3 lib to guard edges must be removed first (three files, B.4). |
| T2 | `pipeline-core-hooks` | `plugins/pipeline-core/hooks/**` | `pipeline-core-lib`, `pipeline-core-guard` | 244 + 23 edges down; 4 to scripts to be extracted. |
| T2 | `pipeline-core-scripts` | `plugins/pipeline-core/scripts/**` | `pipeline-core-lib`, `pipeline-core-guard` | 1,336 + 3 edges down; the hooks edge (4) and the harness edge (1) removed first. |
| T2 | `pipeline-core` (existing id, residue) | `plugins/pipeline-core/**` | the four above and `schemas` | Skills, agents, runbooks, config, reader-inputs, native, `lib/pins/**` (182 pin tests) and the install files. Longest match leaves it exactly these. |
| T2 | `harness` (existing) | unchanged | adds the four plugin-layer modules and `repo-tools` | Real edges: 51 + 10 + 1 + 1 to the plugin, 2 to `setup.mjs`. |

Layer order, lowest first: `schemas` < `pipeline-core-lib` < `pipeline-core-guard` < `pipeline-core-hooks` and `pipeline-core-scripts` (peers: neither imports the other) < `pipeline-core` (residue) < `harness` and `repo-tools`. The rule "no file in lib imports scripts or hooks, no folder cycle" becomes the declared graph itself: an upward import is a `forbidden-dependency` finding of the existing check, with no new rule and no new policy key.

### B.3 Question Q-TEST: tests across layers (decides whether T2 can be built)

Test files are checked like source: ownership by `ownedPaths` and every relative import against `allowedDependencies`. Pipeline tests sit beside their source (`lib/x.test.mjs` is matched by `lib/*`) and import upward legitimately (a lib test running a script it exercises). After T2 that is about 400 findings. Options, none decidable from code:

- **O1** — the check treats an import from a test file as an edge only against its own module's dependency set plus an explicitly declared test surface; or does not check test imports at all. Loosens a gate for tests only; adds no refusal; an older plugin stays stricter. It is a product change with ADR and PO decision (F.1, D-2).
- **O2** — move the tests into a tests module. Not viable: 1,202 files, `harness/verify-suites.json` is a protected path (TP-13), 54 policy exceptions name tests.
- **O3** — declare the upward test edges as allowed dependencies. Produces a declared cycle and defeats the layering.

Until D-2 is decided the plan stops before T2 (D.1 wave 3) and keeps layering restored and enforced another way (B.5).

### B.4 Restoring the layering, by group (evidence in A.4)

| Group | Edges | What moves down | Where |
|---|---|---|---|
| hooks-to-lib: `hooks/guard-command-grammar.mjs` | 13 importers (6 lib, 7 lib/guard) | its implementation into `lib/` (e.g. `lib/shell-command-grammar.mjs`); the hook keeps a facade | importers in `lib/guard/*.mjs` are protected (below) |
| hooks-to-lib: `guard-gate-strength.mjs` shared table (`GATE_STRENGTH_PATHS` and helpers) | 4 + 2 from scripts | into `lib/` | the hook file is protected |
| hooks-to-lib: `guard-dispatch-budget.mjs` (4), `guard-dispatch.mjs` (1) | 5 | shared pieces into `lib/` | hook files |
| hooks to scripts (3 files) and scripts to hooks (4 files) | 4 + 4 | shared pieces into `lib/` (`pipeline-start-preflight`, `ruleset-freshness`, `publication-close-journal`; `native-goldfish-host`, `staleness-check`) | mixed |
| lib to lib/guard | 3 files (`dispatch-briefing-build`, `dispatch-record-liveness`, `read-command-diagnosis`) | repoint to a lib-resident piece, or move the file to guard | one by one |
| lib to scripts, target `pipeline-state.mjs` | 17 files | the exports the lib files use, into `lib/` (coupled with the pipeline-state split, protected) | PS series |
| lib to scripts, target `critic-packet-preflight.mjs` (7), `check-critic-skip-coverage.mjs` (3), `session-critic-finalizer.mjs` (2), `critic-export-consent.mjs` (1) | 13 | critic group into `lib/critic-*` | one slice |
| lib to scripts, architecture tooling: `module-inventory.mjs` (4), `architecture-adoption.mjs`, `architecture-fitness.mjs` (2 each), `architecture-baseline.mjs`, `generate-architecture-overview.mjs` | about 11 | implementation into `lib/architecture-*`; the scripts stay the CLI entries | one slice |
| lib to scripts, publication and hook installers: `publication-close-journal` (3), `publication-readback`, `pre-commit/pre-push/commit-msg-hook-install`, `settings-allowlist-merge` (2) | about 11 | into `lib/` | one slice |
| lib to scripts, the remaining singletons (about 17 target files) | about 17 | into `lib/` or repoint | two slices |
| scripts to harness (1) | 1 | the optional dynamic import of `generate-vendored-canon.mjs`: move the pure pair derivation into `lib/` (harness uses it from there) or move the check into `harness/` | L1 |

"Protected" here is exact: `lib/guard/[^/]+\.mjs` (every direct child, including any new file) and the five named hooks are protected source (`PB-GUARD-HOOKS` in `plugins/pipeline-core/protected-baseline.json`); `scripts/pipeline-state.mjs` is `PB-SANCTIONED-WRITER`. A new file in a SUB-folder of `lib/guard/` would escape that regex, so a split of a guard file must keep new files directly under `lib/guard/` (otherwise the split silently weakens protection).

### B.5 Keeping it restored (before and after the module cut)

- **Interim (from wave 2, no new key, no new schema):** extra cases in the already registered suite `plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs` (verify-suites name `architecture-boundary-check-tests`) that read the live tree and assert: no non-test file directly in `lib/` imports `scripts/` or `hooks/`; the list of known offenders is a literal in the case and may only shrink (the case fails when a listed file stopped importing, forcing the deletion, and when an unlisted file starts). Adding cases to a registered file needs no new registration; the file is not in the protected test list. The literal is a copy, but a self-pruning one; it is deleted when T2 makes the declared graph the rule.
- **Final (T2):** the declared dependencies of B.2, enforced by the existing `forbidden-dependency` rule. The interim cases are deleted in the same slice (the plan removes what it added).
- **Not used:** a new key in `architecture/boundary-policy.json` (closed key set, `POLICY_KEYS`: an older plugin that reads an unknown key returns `policy-invalid`, exit 1) and a new map field (the concept schema); both would block a repository that is read by an older plugin.

### B.6 Things that could not be decided from code alone

1. Q-TEST (B.3).
2. Whether `lib` should become domain modules (critic, codex, design, governance, model, dispatch, agy are visible name families). Needs a cohesion analysis (not run) and a file-move programme with a protected-registry cost (B.1 rule 3). Recommendation F.1 D-9: not for the release.
3. Whether `guard-command-grammar` and the gate-strength table belong in `lib/` or `lib/guard/` (lib/guard would make the new file protected).
4. The right size bound itself: the item's Step 0 (research on bounds) is open. Files over 2,000 lines (14) are over any plausible bound; splits of files between 1,000 and the final bound wait for it (D.1).
5. Which seams are right inside the seven files whose bodies were not read (D.3).

## C. Drift-safety analysis

### C.0 The question the Coordinator needed first: what does a change need at the moment the PO applies a held-patch chain?

| Artifact | Gate that decides | Where it decides | Needs when changed |
|---|---|---|---|
| `architecture/map/*.md` (concept files, index) | none of the gate-strength or protected tables | `GATE_STRENGTH_PATHS` in `plugins/pipeline-core/hooks/guard-gate-strength.mjs` has `architecture/boundary-policy.json` (GS-16) and `architecture/fitness-model.json` (GS-17) but no `architecture/map` entry; `plugins/pipeline-core/protected-baseline.json` and the 13 `protectedTestPaths` of `project/guard-config.json` name none either | **no design approval, no signature.** A design-materialization receipt would bind map bytes by digest (`inspectClosedFeatureArchitecture` in `lib/architecture-design.mjs`, error `ARCHITECTURE-DESIGN-ARTIFACT-DRIFT`), but this repository has no `architecture/design-materialization.json` (the `architecture/` listing is: map, boundary-policy, fitness-model, baseline, adoption-state) |
| `architecture/boundary-policy.json`, including a size ratchet entry | GS-16 | write lane: `GATE_STRENGTH_PATHS`; commit lane: the loop over staged paths in `plugins/pipeline-core/scripts/pre-commit-hook-install.mjs` (`gateStrengthRuleFor`, then writer admission, window, `defaultHasConsumedCapabilityForPath`, first appearance in history, then `commitOverrideCourse`); close lane: `lib/gate-definition-changes.mjs` (`GATE_DEFINITION_IDS` includes GS-16 and GS-17; an unproven change is `CLOSE-GATE-CHANGE-UNPROVEN`) | **a human-guard override signature for the commit, or the after-the-fact PO acknowledgement** (`approve-gate-change-acknowledgement`, kind `acknowledge-gate-definition-changes`). Deleting a stale entry is as gated as adding one |
| `architecture/fitness-model.json` | GS-17 | same three lanes; the committed proof kind `materialization` exists only for the sanctioned writer `pipeline-state.mjs materialize-architecture` from a PO-approved design | override signature or the acknowledgement, in practice, since this repository has no approved design package |
| protected plugin source (`lib/guard/*.mjs`, five named hooks, `pipeline-state.mjs`, `goldfish-antigravity-host.mjs`, `harness/verify-suites.json`, `check-verify-suite-registration.mjs`, `check-protected-delta.mjs`, `project/guard-config.json`) | `PB-*` rules of `protected-baseline.json` and TP-1 to TP-13 | `lib/protected-baseline.mjs`, the guards | the protected-source route as briefed: the PO applies and commits as the human operator; no commit-scoped override exists |

So: **a slice that only MOVES code between files without touching the map, the policy, the fitness model or any protected path needs none of these** and can be delivered by an ordinary clone-slice dispatch. Two conditions make "only moves" true, and every slice DoD checks them: (a) none of the touched files is a declared `publicContracts` file of a concept (otherwise the map-currency rule of C.1 row 2 makes the candidate stale until a covering map commit, which needs no signature but is a second commit); (b) no touched file matches the protected tables above. A split leaves an exception **stale**, never failing (`staleExceptions`, check comment at line 315), so a pure-move slice needs no policy edit; retiring entries is a GS-16 change and is batched (D.5).

Not traced (F.2 item 1): how the PO's apply script commits relate to the pre-commit loop beyond what the hook code shows; whether one commit-scoped signature covers several gate findings in one commit; the guard-push and guard-lifecycle-ready paths for these files.

### C.1 Every artifact bound to the module structure

| # | Artifact | File | What binds it | How drift would show | Read by | Migration / read-compat step |
|---|---|---|---|---|---|---|
| 1 | Concept files: module id, `ownedPaths`, `allowedDependencies`, `publicContracts`, `verificationEntryPoints`, `adrReferences` | `architecture/map/<id>.md` | the front matter | `map-invalid` (duplicate id, unknown dependency), unowned or ambiguous paths, forbidden-dependency findings | `loadMapBundle` (`scripts/module-inventory.mjs`), the boundary check, the fitness evaluator, `lib/architecture-effective-decisions.mjs`, `lib/architecture-entry-readiness.mjs` | carve-outs are additive (longer patterns); `pipeline-core` is never removed; one commit per map change |
| 2 | **Public-contract currency** | the 132 `publicContracts` lines of `pipeline-core.md` | `inspectArchitecturePushCurrency` (`lib/architecture-push-currency.mjs`): the last commit that touched each JS/TS or schema contract file must be an ancestor of (or equal to) the last commit that touched its concept file; a listed file that no longer exists gives `declared public contract is missing from candidate` (not ok) | push refused (`architecture-map-stale`), Critic dispatch preflight refused | `hooks/guard-push.mjs`, push-init, the Critic dispatch preflight | never delete or rename a listed path (facade keeps it); batch all contract-touching slices of a candidate and put ONE map commit after the last of them (the sanctioned step, D208). Four of the top files are contracts: `session-authority-registry`, `pipeline-start-preflight`, `native-goldfish-host-state`, `hooks/guard-push.mjs` |
| 3 | Index text | `architecture/map/index.md` | hand-written "partitioned into 5 governed modules" and the link list | stale count text; a missing link | the generator and humans; `inspectArchitectureReentryPointer` reads the pointer | edit in the same commit as a module change; no check compares the count (F.2) |
| 4 | Generated overview | `architecture/map/overview.html` | derived by `scripts/generate-architecture-overview.mjs` from index and concepts (it embeds every contract and verification link) | `--check` prints a difference; it is also one of the files digested by row 8 | the generator; adoption snapshot | regenerate with `node plugins/pipeline-core/scripts/generate-architecture-overview.mjs --root . --write` in the same commit; prove with `--check` (currently: "Architecture overview current") |
| 5 | Fitness model | `architecture/fitness-model.json` | `modules` (a mirror; 4 of 5 today), `allowedBoundaryCrossings` (3) | `evaluateBoundaryCrossing` (`scripts/architecture-fitness.mjs`) reports `unauthorized-boundary-crossing` when a candidate touches a module outside its planned modules and no crossing authorizes it; shape check by entry readiness | fitness evaluator, `lib/architecture-entry-readiness.mjs`, `lib/rigor-lifecycle.mjs` (sha256 bound), close quality readback | GS-17 (C.0). Every new module needs crossings from the modules that really touch it; delete the `modules` mirror if the schema allows (F.2) rather than extend it |
| 6 | Boundary policy | `architecture/boundary-policy.json` | exceptions keyed by `[rule, path, target]`; closed key set | stale entries are silent; an outgrown entry is a finding | the boundary check | GS-16 (C.0); only deletions; batched |
| 7 | Baseline | `architecture/baseline.json` | `acceptedViolations: []`, ratchet metrics 0 | sha256 bound by `lib/rigor-lifecycle.mjs`; shape checked by entry readiness | those | untouched by every stage (it has no module id and stays zero) |
| 8 | Adoption record | `architecture/adoption-state.json` | signed subject binds `moduleSnapshotSha256` (sha256 of every file directly in `architecture/map`, overview included), `profileSha256` (`project/pipeline.json` bytes), `modelSha256` (`pipeline.user.yaml` bytes) (`adoptionSnapshot` in `lib/architecture-adoption-authority.mjs`) | currency is required only when a decision is RECORDED (`requireCurrent: true`, `scripts/architecture-adoption.mjs`); reading the stored record (`resolveAdoptionState`) verifies the signature without comparing the snapshot, so a later map edit does not invalidate it | `resolveAdoptionState`, `checkPlanningAdoptionDisposition` | **the plan never rewrites this file**; the existing signed record stays valid. Independent of the plan: its `reviewDate` is 2026-11-30, after which it reads `adoption-required` (F.1 D-6) |
| 9 | ADR module scoping | `docs/adr/*.json` v2 sidecars `moduleIds`; here only `docs/adr/0009-session-hygiene-lifecycle.json` (governance, harness, pipeline-core) | `inspectStructuralArchitectureDecisions` (`lib/architecture-effective-decisions.mjs`): an unknown module id gives `module-id-unresolved` | blocking finding if a named id disappears | effective decisions, compile summary | because `pipeline-core` stays, **no sidecar needs a change**; to scope ADR-0009 to a new module, ADD the id (sorted, unique) to the sidecar; its `digest` binds the sibling Markdown, not `moduleIds`, so the digest is unchanged (`architecture-baseline.mjs` checks the sibling hash) |
| 10 | Compiled decision summary | `project/architecture-decisions.compiled.json` | derived from the sidecars; carries `moduleIds` | stale after a sidecar change | decision readers | regenerate with `node plugins/pipeline-core/scripts/architecture-baseline.mjs --root . --compile-summary` (the one admitted write form); in the same commit as the sidecar |
| 11 | Capability inventory and Reader inputs | `docs/product-capability-inventory.json`, `plugins/pipeline-core/reader-inputs/*` | `sourceBaseline` commit and tree; anchors by file path (`active anchor is missing` if a path vanishes) | `harness/scripts/check-product-capability-inventory.mjs` red; `scripts/sync-reader-inputs.mjs --check` DRIFT | those checkers | keep every anchored path (facade); run `node scripts/refresh-derived-files.mjs . --check` (inventory baseline, Reader-input mirrors, ledger, case-completion rows); its writing mode writes the tree and never commits |
| 12 | Protected baseline, guard config, hooks, suite registry | `plugins/pipeline-core/protected-baseline.json`, `project/guard-config.json`, `plugins/pipeline-core/hooks/hooks.json`, `harness/verify-suites.json` | regex and path lists | a moved or new file silently escapes or enters protection | the guards | no test file is moved or renamed; new files that need Verify registration are avoided (cases go into registered suites); guard splits keep new files directly under `lib/guard/` |
| 13 | Close-time fitness bindings | none stored beyond the close evidence | `readCurrentArchitectureFitnessBindings` (`lib/rigor-lifecycle.mjs`) digests `fitness-model.json`, `baseline.json` and every `architecture/map/*.md` | the pre-close observation becomes `source-drift` and its dispositions reopen if any of these changes between the observation and the close | close quality readback | a map transaction is committed BEFORE a feature's pre-close observation, never between it and the close; repair if it happens: re-run the pre-close fitness evidence (an agent step) |
| 14 | Design-materialization receipts | `architecture/design-materialization.json` (user repositories only; absent here) | records every materialized target by sha256 | `ARCHITECTURE-DESIGN-ARTIFACT-DRIFT` when a bound target is edited by hand | `lib/architecture-design.mjs` | the plan edits no user-repository map (E) |
| 15 | Dispatch module scope | PRD design blocks (`plannedModules`) and `lib/module-dispatch-scope.mjs` | a module-slice dispatch's write scope follows the cut; a declared path in another module is a typed refusal with a repair | refusal at dispatch time | `moduleDispatchScope`, `readPrdModules` | after T2 a dispatch spanning lib and scripts is two module slices; how `plannedModules` is derived for this repository's own features was not traced (F.2) |
| 16 | Installed-package surfaces | `plugins/pipeline-core/` files | `installed-bootstrap-import-closure.test.mjs`, `lib/git-hook-runtime-snapshot.mjs`, the entry-point discovery of the capability checker (`discoverEntryPoints`), `scripts/<name>.mjs` literals in `lib/guard/command-catalogue.mjs` | a new file missing from a closure, a renamed script no longer admitted | those | script entry names never change; new files only under `lib/` (covered by the whole-tree install copy); closure suites are part of every slice DoD (F.2) |

The Verify suite registry and the repository's lifecycle state (`project/pipeline-state.json`) hold no module id; no stage writes them.

### C.2 The invariant after each stage, and the command that proves it

Common proof set, called **ARCH-PROOF** below (read-only, agent-runnable; the first two were run for this plan):

1. `node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root . --json`: status is not `map-invalid`, `policy-invalid` or `unavailable`; each count of A.2 is at most its value before the stage (the stage table says which must fall).
2. `node plugins/pipeline-core/scripts/generate-architecture-overview.mjs --root . --check`: exit 0, "Architecture overview current".
3. `node scripts/refresh-derived-files.mjs . --check`: "all derived files are current".
4. `node scripts/post-sitting-checks.mjs`: the ten light checks (suite registration, case completion, capability inventory, observation governance, reader inputs, backlog state, architecture boundary, two doc-contract suites, doc contracts). Its `architecture-boundary` row is red today on the 50 over-line findings; for a stage the proof is "no row turns red that was green, and the over-line count does not rise".
5. For a candidate that changed a public-contract file: the map-currency rule of C.1 row 2 (the last commit of each contract file is an ancestor of the last commit of its concept), checked by the push gate and the Critic preflight that call `inspectArchitecturePushCurrency`.

| Stage | Invariant that holds after it | Artifacts that change | How they are refreshed in the same commit | Proof beyond ARCH-PROOF |
|---|---|---|---|---|
| Wave 1 and 4 (SP slices: split behind a facade; L1) | exports of every touched file unchanged; the file is smaller; no map, policy, fitness, ADR, adoption, inventory change | none of the bound artifacts | not applicable | export surface before equals after: `node harness/scripts/guard-split-map.mjs export-surface --file <path>`; the pinning suites of D.3 green |
| Wave 2 (L slices) | for the touched group the lib-to-scripts/hooks edges are 0; total non-increasing; interim pin case green | none | not applicable | the interim cases of B.5 |
| Wave 3a (R1 pin cases) | the interim layering rule exists and passes | one registered test file | not applicable | `node --test plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs` |
| Wave 3b (map transaction T1: `repo-tools`) | unowned 76 to 0; nothing else changes | new concept file, index text, overview, fitness-model (crossing), compiled summary only if a sidecar changes | one commit: concept + index + `--write` overview + fitness-model (override or acknowledgement) | ARCH-PROOF rows 1, 2, 3, 4; `moduleSnapshotSha256` of a fresh `adoptionSnapshot` differs from the stored subject by design and is not compared |
| Wave 3c (map transaction T2: layer modules) | forbidden-dependency 0 for non-test imports; declared graph acyclic; ADR sidecar and compiled summary agree | concept files (4 new, 2 edited), index, overview, fitness-model, boundary-policy (stale entries), sidecar, compiled summary | one commit, same list | ARCH-PROOF; Q-TEST resolved first |
| Wave 4 exception batch | exception count falls; no entry is added; every remaining entry names a file still over the bound | `boundary-policy.json` only | one GS-16 commit | check JSON: `staleExceptions` empty |
| Wave 5 (release evidence, rule) | the release numbers of D.6 recorded; the rule that fails on growth exists | one tracked script or test | not applicable | D.6 |

If any proof cannot be made to hold for a stage, the stage is cut smaller or reordered; the plan does this in two places already (module cut after layering; no file moves).

## D. Staged plan

### D.1 Waves and what waits

| Wave | Content | Starts when |
|---|---|---|
| 0 | decisions F.1 D-1, D-2, D-3, D-4 | now, PO |
| 1 | **the three first slices**: SP-OC-1, SP-PO3-1, L1 (parallel) | **safe to start now, nothing to ask the PO** |
| 2 | layering slices (B.4) and further splits of unprotected files | wave 1 results accepted; each independent of the bound for files over 2,000 lines |
| 3 | R1 interim pin, then the map transactions T1 and T2 | R1 after the first L slices; T1 after D-3; T2 after D-2 and layering complete |
| 4 | protected and guard-owned splits (PS, HG series), public-contract splits with the wave-end map commit, exception batches | PO scheduling of protected-route sessions; the bound decision for files between 1,000 and the bound |
| 5 | release evidence and wording (REL) | when the rest is as far as it will get |

**Must wait for a PO decision:** T1 (D-3, a fitness-model crossing), T2 (D-2 test semantics, D-4 ADR), every PS and HG slice (protected-source route sessions), every exception batch (GS-16 signature or acknowledgement), the release wording (D-7), splits of files between 1,000 and the final bound (D-1).

### D.2 Rules every slice obeys

- One Goldfish dispatch on the clone-slice route (`docs/operating-tools.md`, "Clone-slice route"); the result is a held patch; the PO applies the chain, which ends in `refresh-derived-files.mjs` and its commit.
- Behaviour-preserving: no feature change; no new schema, status, writer or mirrored copy. Each slice states what it removes or why it adds nothing.
- **No new test files** (a new file is not run by Verify until registered in the protected `harness/verify-suites.json`); the pin is the existing suites. Cases may be added to registered, unprotected files.
- Precondition, first step of every slice: list the importing suites (A.1 definition) and the suites whose name contains `closure` that import the file; run them; ask `node <plugin-root>/scripts/repair-map.mjs` whether any touched path is guard-owned (agent-obligations section 5). A slice that finds a protected path in its scope stops (briefing stop condition) and is re-cut as a PS or HG slice.
- Mechanical extraction uses the existing tool `harness/scripts/guard-split-map.mjs` (`list`, `extract`, `check`, `graph`, `export-surface`), the extractor behind the earlier guard split (`specs/sprint-alfred-epic/design/s2-guard-split-plan.md`, commit 380eb7faa): declarations are moved byte-identically, a `check` proves every base declaration appears exactly once, `graph` asserts layering without cycles. It is data-driven (`--map <file>`), but I did not run it on a second source (F.2 item 3): the first step of SP-OC-1 is `list` on the target file, and a lexing failure is a stop condition, not a reason to hand-copy.
- The old path stays the facade: same export names, constants included, re-exported from the new files. The facade is kept permanently when the fan-in is above 20; for fan-in of 5 or fewer a later optional slice repoints importers and drops the re-exports (D-5).
- Each slice's DoD includes: file lines at most the file's accepted `maxLines` (an outgrown entry turns from a finding into a satisfied exception), the check counts of C.2 not higher, ARCH-PROOF rows 1 and 2.
- Rollback: before the chain is applied, drop the patch; after, `git revert` of that commit (no bound artifact changed, so nothing else needs to move). A map transaction is one commit, reverted as one; reverting a GS-16 or GS-17 commit is itself a gate-definition change and needs the same proof lane.

### D.3 The first three slices (parallel, disjoint write scopes, none protected, none a public contract)

> **Correction after the first attempt (2026-11-20, tile T18 of the candidate 33 topics):** the claim "none protected" is wrong for SP-OC-1. `lib/onboarding-continuity.mjs` is an entry of `NEVER_LIFTABLE_KERNEL_PATHS` (`lib/guard-maintenance-window.mjs`), so every new file it imports must be added to that list and named in `docs/guard-maintenance-window-threat-model.md` (case GMWKC03): such an extraction is a protected-route slice. Before any slice, run the kernel-closure suite (`lib/guard-maintenance-window-kernel-closure.test.mjs`) against the target file's name. SP-PO3-1 as described is not cuttable without a lower-layer file (40 declarations stay behind; three functions call the facade's inspection chain). L1 was built as described, with two obsolete allowlist entries of the consumer-safe-paths check removed in the same patch.

| Slice | Goal | Write scope | Leaves unchanged | Pinned by | Size | Parallel with |
|---|---|---|---|---|---|---|
| **SP-OC-1** | extract the session-cleanup block (privatization plan/confirm/apply, binding, release, orphan release; roughly lines 2,676 to 4,515 and their schema constants) out of `lib/onboarding-continuity.mjs` into new files `lib/onboarding-continuity-session-cleanup.mjs` (and, if needed, a second part) | `plugins/pipeline-core/lib/onboarding-continuity.mjs` and the new `lib/onboarding-continuity-*.mjs` files | the 150 exports and their names; the 38 non-test importers; the map, policy, fitness model; `harness/verify-suites.json` | 45 importing suites plus the same-stem suite; the first step prints the exact list | M | SP-PO3-1, L1 |
| **SP-PO3-1** | extract the source-recovery and manifest-repair block (v3 and V4, roughly lines 4,490 to 5,170) out of `lib/project-onboarding-v3.mjs` into `lib/project-onboarding-v3-recovery.mjs` | `plugins/pipeline-core/lib/project-onboarding-v3.mjs` and the new file | the 62 exports; 14 non-test importers; the other file of the same stem under `scripts/` | 47 importing suites plus 2 same-stem | M | SP-OC-1, L1 |
| **L1** | remove the one `forbidden-dependency`: `plugins/pipeline-core/scripts/check-vendored-template-sync.mjs` must not import `harness/`; move the pure pair derivation (`vendoredTemplatePairs`) into a `lib/` file that both the script and `harness/scripts/generate-vendored-canon.mjs` import, or move the check into `harness/`. Precondition: read `generate-vendored-canon.mjs` (359 lines): if the derivation needs the canon documents (absent from a plugin-only install) the second option is the right one | `plugins/pipeline-core/scripts/check-vendored-template-sync.mjs`, `harness/scripts/generate-vendored-canon.mjs`, at most one new `lib/` file | the exported names `TEMPLATE_PAIRS` and the CLI behaviour in both installs (source checkout and plugin-only) | the suite of the check and `harness/scripts/check-doc-contracts.mjs` and `check-consumer-safe-paths.mjs` (they use the canon generator) | S | SP-OC-1, SP-PO3-1 |

Checks that these three are really independent: `rg` over `architecture/map/*.md` and the front matter shows none of them named as a public contract or verification entry (`session-authority-registry`, `pipeline-start-preflight`, `native-goldfish-host-state`, `guard-push` are; these are not), none matches a protected pattern, and no two write scopes share a file. For L1 the public-contract status of `check-vendored-template-sync.mjs` and `generate-vendored-canon.mjs` is a precondition the Goldfish checks first (it was not traced, F.2 item 9).

### D.4 The top 12 files: seams, entries, pins, route

Fan-in times size, descending, using the importing counts of A.5. Seams are RESPONSIBILITIES located by the exported declarations and their line anchors (the first seam of each file is the one with the least outgoing coupling); the seven rows marked (names only) rest on export names, not on function bodies, and are confirmed or corrected by the slice's first step (`guard-split-map.mjs list`). "Importing suites" count test files importing the file; the named suites are samples printed by the survey.

| # | File (lines) | Non-test importers / importing suites | Seams (responsibilities) | Public entry and shim | Protected route |
|---|---|---|---|---|---|
| 1 | `scripts/pipeline-state.mjs` (16,029; 376 top-level functions, 55 exports) | 28 / 64 (e.g. `hooks/antigravity-pretool-guard.test.mjs`, `hooks/design-course-command-admission.test.mjs`, `hooks/guard-push-checkpoint-approval.test.mjs`; same-stem `harness/scripts/pipeline-state.test.mjs`, protected TP-5) | state file IO and continuity lock (readState, acquire/release lock, atomic write); recovery-bridge decision; verify-command classification and late-verify recovery; authority-revision and signing-route reconcile; result-close binding and PO acknowledgement apply; PO rebind; feature-package reconcile; critical-proof hints; accepted-delivery contract; design and plan approval briefing and PO gate authority; public current-state sync; calibration witness and observation; state-authority write port (three groups of observe/execute handles); the `run` command dispatcher stays | the file stays the CLI and keeps its 55 exports; facade permanent (fan-in above 20) | **protected** (`PB-SANCTIONED-WRITER`); every slice via the protected-source route; also the largest source of lib-to-scripts edges (B.4) |
| 2 | `lib/onboarding-continuity.mjs` (13,238; 150 exports) | 38 / 45 | kickoff plan, apply, promotion; continuity classify and repair; session-cleanup binding, privatization, release, orphan release; closed-evidence drift; kickoff language and goal validation; state.md next-action sync and public handover duty; intake checkpoint | facade permanent | no |
| 3 | `lib/project-onboarding-v3.mjs` (8,317; 62 exports) | 14 / 47 | partial authority adoption and reinstall; greenfield walk classification; fresh-bytes builders and runner-permission carry-forward; ready and cleanup result shaping; copy-command renderers; intake consent and capture; lifecycle statuses and result keys; source recovery and manifest repair (v3, V4); inspect, plan, apply V3; remote adoption V4; lifecycle and kickoff V4; enrollment git creation | facade kept; fan-in 14 allows a later repoint | no |
| 4 | `lib/worktree-lifecycle.mjs` (2,581; 61 exports) | 64 / 78 | git runner and porcelain parsing (bottom layer: others use `runGit`); worktree and branch creation, Windows directory handling; session descriptors (start, load, inspect, retire); orphan archive audit; temporary resources; cleanup and hygiene; signed-descriptor custody and owned-closure handles | facade permanent | no; check the kernel-closure suites (D.2) |
| 5 | `lib/human-guard-override.mjs` (7,255; 46 exports) | 13 / 21 | consumed-capability read; denial recording and non-liftable classification; plan, refreeze, prepare, authorize (incl. signature intent); audit verify, inspect, repair; selection index and description; briefed test-change authorization; legacy authority operation; request sweep; consume; reconcile-commit capability; authority producer port | facade | **guard-adjacent** (it is the override planner behind every refusal's repair): treat as protected-route plus the Critic path T1; schedule last of the first group (HG series) |
| 6 | `scripts/po-human-approval.mjs` (3,331; 38 exports) | 11 / 26 | signing disclosure and confirmation card; human command tables and argument parsing; openssl discovery and signing readiness; critical-action authorizers (push, action, deploy, publication, release preflight); setup boundary and authority read; ceremony run and owned operations; fork-disposition approval | facade | approval code: treat as HG |
| 7 | `lib/session-authority-registry.mjs` (1,793; 59 exports; **public contract**) (names only) | 21 / 38 (e.g. `lib/agy-final-return.test.mjs`, `lib/agy-item-delivery.test.mjs`, `lib/architecture-prospective-companion.test.mjs`) | lock and boundary; registry read, move-aside, heal; member reserve, recover, release; source-owned planning and inspection; state, companion and domain-transition writes; retired-member close; model transition | facade; the contract path stays, so only the wave-end map commit is needed | no, but a contract: C.1 row 2 |
| 8 | `lib/plan-spec-state-v2.mjs` (1,718; 35 exports, 31 functions) (names only) | 23 / 36 (e.g. `harness/scripts/pipeline-state.test.mjs`, `harness/scripts/plan-reopen-current-action.test.mjs`, `hooks/guard-devplan-approval-unverified.test.mjs`) | schema constants and validators; lifecycle derivation; submit, cancel, mixed-state recovery; approve, seal, reopen, retire, enter implementation; legacy V2 revocation recovery; bind approvals; revoke | facade | no |
| 9 | `scripts/pipeline-start-preflight.mjs` (2,739; 46 exports; **public contract**) (names only) | 8 / 28 (e.g. `hooks/setup-check.test.mjs`, `hooks/staleness-check.test.mjs`, `install-agy.test.mjs`) | identity and version; Antigravity hard-enforcement observation; pre-push hook and unseen-push observation; continuity drift and concurrent-session warning; runner and Codex registry binding; role scoping and bootstrap facts; close and push capability; scratch lifecycle and worktree sweep; the `main`. **Caution:** `observePipelineStartPreflight` spans lines 1,172 to 2,038 as one declaration, so the extractor cannot cut inside it; that seam needs a function-level decomposition slice first | stays the CLI; also a hooks-to-scripts source (B.4) | no, contract |
| 10 | `lib/native-goldfish-host-state.mjs` (2,526; 80 exports; **public contract**; ratchet outgrown 1,614 to 2,526) (names only) | 18 / 20 (e.g. `hooks/guard-dispatch-native-worker.test.mjs`, `hooks/guard-dispatch.test.mjs`, `lib/agy-item-delivery.test.mjs`) | refusal and repair texts; prepare and pending binding; stop-wait and concurrent authority; authority producer port and terminal completion; item delivery read; governed item queue (prepare, rollback, import); delivery checks; write-scope amend and requalify; integrate; prescan helpers | facade | no, contract |
| 11 | `lib/project-authority.mjs` (1,103; 20 exports) (names only) | **71** / 14 (e.g. `hooks/guard-lifecycle-ready.test.mjs`, `lib/authority-seal-plan.test.mjs`, `lib/calibration-verify-commit-transition.test.mjs`) | provenance inspection and classification; migration plan and apply; session-cleanup recovery; pending recovery; vendored-package sync. One extraction of about 250 lines ends the oversize | facade permanent (fan-in 71) | not in the protected table; the guards read it, so confirm with `repair-map` |
| 12 | `lib/session-requester-bridge.mjs` (1,833; 45 exports) (names only) | 21 / 23 (e.g. `lib/agy-final-return.test.mjs`, `lib/agy-item-delivery.test.mjs`, `lib/agy-session-authority.test.mjs`) | descriptor handle and authority context; requester transport and faults; child invocation spawn and inspection; controller startup acknowledgement; retired-owner terminal context; owner-route argv; continuity verification exchange (about 300 lines); approved-controller and owner-route runtimes | facade | no |

Also over 2,000 lines and not in the top 12 by this measure: `lib/session-cleanup-recovery.mjs` (3,166; 7 / 11 fan-in), `hooks/guard-push.mjs` (3,020; a contract; no importers, a hook), `scripts/codex-critic-isolation.mjs` (2,577), `hooks/guard-dispatch-budget.mjs` (2,235), `lib/guard-maintenance-window.mjs` (2,230), `scripts/codex-critic-host.mjs` (2,166); they follow in wave 4 by the same rules.

**Parallel and serial.** Series on ONE file are serial (same write scope): SP-OC-1, 2, 3, and so on. Series on DIFFERENT files are parallel when their scopes do not overlap: rows 2, 3, 4, 8, 12 and 11 (once confirmed unprotected) are mutually parallel; rows 7, 9, 10 are parallel to them and to each other but each needs the wave-end map commit; rows 1, 5, 6 are serial, protected-route sessions, scheduled by the PO. A layering slice (L) conflicts with an SP series when it edits the same importer (for example `onboarding-continuity.mjs` has 4 script imports and `project-onboarding-v3.mjs` 6): the Coordinator's overlap rule serialises them, and the L slice for such a file is folded into the file's own series.

> **Correction after wave 2 (2026-11-20, tile T19 of the candidate 33 topics):** the L3 groups are NOT independent and NOT all unprotected. The lib importers of the three groups overlap (`lib/guard/constants.mjs`, `lib/guard-maintenance-window.mjs` and `lib/close-quality-readback.mjs` name scripts of more than one group) and `lib/guard/constants.mjs` is protected source. Several target scripts (`module-inventory`, `architecture-adoption`, `critic-packet-preflight`, `publication-close-journal`) are entries of `NEVER_LIFTABLE_KERNEL_PATHS`, so each new `lib/` file joins the kernel list and the threat model. L3 therefore runs SERIALLY, group by group, as protected-route slices (the PO applies each chain as the human operator). Every split of a kernel-listed file also needs the hand-kept fixture lists of four suites extended (`scoped-verify-registration`, `windows-assurance-verify-registration`, `check-verify-suite-registration`, `project-onboarding-v3`), and suites that read a facade's text need to read the parts. The interim pin case R1 was built after wave 2 (it lists 56 lib files that import scripts or hooks).

### D.5 The remaining slices, in dependency order

| Id | Content | Write scope (repo-relative) | Protected | Size | Parallel with |
|---|---|---|---|---|---|
| L2-grammar | move `hooks/guard-command-grammar.mjs` implementation to `lib/`; repoint 13 importers; hook keeps a facade | `plugins/pipeline-core/hooks/guard-command-grammar.mjs`, 6 lib files, 7 `lib/guard/*.mjs` | **yes** (the 7 guard files) | M | none of the other L2 |
| L2-gate | move the gate-strength shared table to `lib/` | `plugins/pipeline-core/hooks/guard-gate-strength.mjs`, 3 lib files, `lib/guard/gate-strength-lane.mjs`, 2 scripts | **yes** | M | none |
| L2-dispatch | shared pieces of `guard-dispatch-budget.mjs` and `guard-dispatch.mjs` | the two hooks, 5 importers | **yes** (guard-owned) | M | none |
| L2-entry | the 4 hooks-to-scripts and 4 scripts-to-hooks edges | `hooks/antigravity-start-hint.mjs`, `hooks/staleness-check.mjs`, `hooks/stop-suggest.mjs`, `scripts/check-protected-path-integrity.mjs`, `scripts/goldfish-host-commit-recover.mjs`, `scripts/guard-maintenance-window.mjs`, `scripts/ruleset-freshness.mjs` plus new lib files | partly (guard-adjacent files: precondition) | M | L3 groups |
| L3-critic | critic group (13 edges) to `lib/critic-*` | its importers and four scripts | no | M | L3-arch, L3-pub |
| L3-arch | architecture tooling (about 11 edges): `module-inventory`, `architecture-adoption`, `-fitness`, `-baseline`, `generate-architecture-overview` implementations to `lib/architecture-*`; scripts remain CLI entries and re-export | importers and the five scripts | no (check public contracts) | M | L3-critic, L3-pub |
| L3-pub | publication and hook-installer group (about 11 edges) | importers and the scripts | no | M | L3-critic, L3-arch |
| L3-rest | remaining singletons (two slices) | importers and targets | no | M | after the groups |
| L3-state | `pipeline-state.mjs` exports used by lib (17 files) | `pipeline-state.mjs`, those importers | **yes** (PS series) | L | serial inside PS |
| R1 | interim layering and shrink-only cases (B.5) | `plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs` | no (a registered, unprotected suite) | S | after the first L slices; adds cases, deletes none |
| T1 | map transaction: `repo-tools` | `architecture/map/repo-tools.md`, `architecture/map/index.md`, `architecture/map/overview.html`, `architecture/fitness-model.json` (crossings), optionally the three root files | fitness-model is GS-17 | S | alone (one commit) |
| T2 | map transaction: layer modules | four new concept files, `pipeline-core.md`, `harness.md`, index, overview, fitness-model, boundary-policy (stale entries), `docs/adr/0009-session-hygiene-lifecycle.json` (additive ids), compiled summary | GS-16 and GS-17 | M | alone (one commit) |
| E1..En | exception batches: delete stale entries (55 today; more after each wave); never add, never raise | `architecture/boundary-policy.json` | **GS-16**, one signature per batch | S | alone |
| REL-1 | release evidence (D.6) | one tracked script or case | no | S | last |

An ADR (next free number, read at dispatch time) records: the layer order, the facade policy, the decision on Q-TEST, and "no file moves"; written with T1 so the structural decision has a decision record (the architecture baseline evaluator treats `project/architecture-*` changes as axis 1 significance; ADRs exist, so the status is "baseline sufficient", but a new ADR is still the honest record, D-4).

### D.6 How the release proves it (question 8)

Numbers to record in the release evidence, each with its command (ARCH-PROOF row 1 and the survey definitions of A.1):

| Number | Today | Rule that fails when it grows |
|---|---|---|
| non-test files over the bound / lines held by them | 64 / 140,142 | the boundary check: an unexcepted file is a finding, an excepted one is capped by its `maxLines`; `scripts/post-sitting-checks.mjs` judges any over-line finding red |
| files past their accepted ratchet | 34 | the same check ("past its accepted ... split it rather than raise the ratchet") |
| exception count (all / over-line) | 117 / 103 | no rule can forbid growth without a policy key; growth is a GS-16 change and is visible as a signed or acknowledged gate change at close (`gate-definition-changes.mjs`). The release evidence compares against this table |
| lib (and lib/guard) to scripts and hooks imports | 88 + 22 edges | interim: the shrink-only cases (B.5); after T2: the declared graph |
| mutually importing folder pairs | 9 (15 with tests) | after T2 the module graph; before it the same cases extended to folder pairs |
| unowned paths | 76 | the boundary check |
| forbidden-dependency findings | 1 | the boundary check |
| modules in the map / in the fitness model | 5 / 4 | **an open problem**: no check compares them today; the plan deletes the `modules` mirror in T2 if the fitness schema allows, otherwise T2 refreshes it (F.2) |

REL-1 makes this table a tracked output (reuse `scripts/arch-measure-summary.mjs` if it fits, F.2 item 4) instead of a new script.

What the release notes may honestly say if only part is done: state the numbers of this table as measured at the release commit and name what remains by file and size (the list of D.4 with its remaining lines); say "layering restored" only for the groups whose edge count is 0; say "modular" about the plugin only after T2; never present the Pipeline as an example of the architecture it requires while the over-bound count is above 0. The item's own proposal 4 says the same.

## E. User-repository compatibility

**Premise, verified.** User repositories carry their own `architecture/map`, boundary policy, fitness model, baseline, adoption state, ADR sidecars and compiled summary. They never read this repository's map, policy, fitness model or ADR sidecars; they run the plugin CODE (`plugins/pipeline-core/`). No stage of this plan writes to a user repository (no stage touches a writer that targets a consumer tree), and none changes a schema, a status value, a receipt format, a policy key or a map field. The only thing a user repository can observe is the plugin code and its layout.

| Stage | What changes for a user repository | Older plugin reads newer files | Newer plugin reads older files | Can it block? |
|---|---|---|---|---|
| Wave 1, 4 (SP slices, L1) | none in behaviour: same exports, same CLI entries, same output; the installed package has more files under `lib/` | the plugin is code, not data; an older install simply runs its own copy | the user's files are unchanged and are read exactly as before | no new refusal can arise from a behaviour-preserving split; each slice's DoD runs the importing suites and the install-closure suites; **unverified:** that new `lib/` files are always inside the installed-package and git-hook closures (F.2 item 6) |
| Wave 2 (L slices) | none; internal import paths change; script entry names unchanged (`scripts/<name>.mjs` literals in the guard command catalogue and the allowlist entries stay valid) | n/a | n/a | same as above; a renamed or removed script entry would be a new refusal and is forbidden by D.2 |
| Wave 3 (R1, T1, T2) | none: the maps and policies of this repository are not shipped data; R1 is a test case | n/a | n/a | no |
| Q-TEST option O1, if the PO accepts it | the boundary check treats test imports more loosely; a user repository's policy and map are unchanged; the semantics are default-compatible (a repository that wants the current strict behaviour keeps it through the absence of any declaration) | an older plugin is stricter on tests than a newer one: it may report findings the newer one does not; it cannot report new findings on a file the newer one passes | a repository adopted under the older, stricter reading passes under the newer one | no refusal is added; the loosening direction cannot block. The change needs its own ADR and PO decision (D-2); it must not add a key to `boundary-policy.json` or the concept front matter (B.5) |
| Wave 4 exception batches | none | none | none | no |
| Wave 5 | none (evidence and wording) | none | none | no |

The PO rule is respected by construction: the plan adds no refusal that a user repository can hit. Inside this repository the only new refusals are the ones named in C.1 (map currency, fitness crossings, gate-definition changes, dispatch module scope), each with a runnable repair: the sanctioned map commit (agent), re-running the pre-close fitness evidence (agent), a crossing entry or acknowledgement (PO signature step that exists today for every gate-definition file), a dispatch per module slice (agent). No required PO action exists that did not exist before; the plan adds PO sessions only for the protected-source slices, which already require them.

Caveats, said plainly: this statement rests on the code paths read for this plan (sections C and F.2 list what was not read); two user-visible properties are not proven here, namely the installed-package closure of new files (F.2 item 6) and the exact effect of the apply-time hooks on a chain that touches GS-16 and GS-17 paths (F.2 item 1).

## F. Decisions and unverified items

### F.1 Decisions only the PO can take (each with a recommendation)

| Id | Decision | Recommendation |
|---|---|---|
| D-1 | The size bound (the item's Step 0): start waves 1 and 2 now, or wait for the research? | Start now. Layering and splits of files over 2,000 lines (14 files) are valid under any bound up to 2,000. Hold only splits of files between 1,000 and the decided bound. Do not present 1,000 as validated, per the item |
| D-2 | Q-TEST: how test-file imports are treated by the boundary rule (O1, O2, O3 of B.3) | O1 as a code change with ADR, default-compatible and without a new key. Until decided, stop before the T2 module cut and rely on R1; the release can honestly say "layering restored and enforced" without T2 |
| D-3 | Authorize the new crossings (`pipeline-core` and `harness` to `repo-tools`) in `architecture/fitness-model.json` (GS-17), or leave the 76 top-level `scripts/` paths unowned | Authorize in one batched GS-16/GS-17 commit together with the first exception batch, to spend a single signature or acknowledgement |
| D-4 | One ADR for the structural decision (layer order, facade policy, no file moves, Q-TEST) | Yes, written with T1 |
| D-5 | Facade policy: keep the old path as a permanent facade, or repoint importers and remove it | Keep permanently when the fan-in is above 20 (worktree-lifecycle, project-authority, onboarding-continuity, session-authority-registry, plan-spec-state-v2, session-requester-bridge); optional removal only for fan-in of 5 or fewer, after the splits |
| D-6 | Independent of the plan: `architecture/adoption-state.json` has `reviewDate` 2026-11-30 and reads `adoption-required` after it | Re-adopt before release (an existing PO signature step); the plan never rewrites the record and does not depend on it |
| D-7 | Release wording if only part is done | The factual-numbers wording of D.6; no claim of modularity before T2 |
| D-8 | Scheduling of the protected-route series (PS pipeline-state, HG override and approval, L2 guard moves) | One sitting per series, serial; start only after wave 1 shows the facade approach works on the unprotected files |
| D-9 | Domain modules inside `lib/` (critic, codex, design, governance, model, dispatch, agy) | Not for this release: it needs file moves and registry rewrites (B.1 rule 3). Revisit with a cohesion analysis after release |

### F.2 What I could NOT verify (nothing here is claimed as fact)

1. **Apply-time mechanics.** The pre-commit loop (`pre-commit-hook-install.mjs`) and `gate-definition-changes.mjs` were read; how the PO's apply script interacts with them, whether one commit-scoped override covers several findings, and the guard-push and guard-lifecycle-ready paths for these files, were not traced. Also not opened: `docs/operating-model.md`, `docs/state.md`, `docs/adr/README.md`, the body of `lib/architecture-entry-readiness.mjs` and `lib/architecture-decision-continuity.mjs`, `skills/pipeline-start/references/happy-path.md` and `workflow-dispatch.md` (so the Coordinator's overlap rule for parallel slices is applied by name, not read), the held-patch notes, and `scripts/sync-reader-inputs.mjs`.
2. Whether any check compares the index count text or the fitness `modules` mirror with the map (no consumer found; none read exhaustively).
3. Whether `harness/scripts/guard-split-map.mjs` handles other source files (its header says the map is data and `--repo` and `--map` are options; it was not run on a second file).
4. The content of `scripts/arch-measure-summary.mjs` and of the measuring scripts of the candidate 33 chain: whether they print the D.6 numbers.
5. Seam proposals for rows 7 to 12 of D.4 rest on export names only; row 9's one-function seam is an observation from line anchors.
6. Whether new `lib/` files are always inside `installed-bootstrap-import-closure.test.mjs`, `lib/git-hook-runtime-snapshot.mjs` and the kernel-closure suites; the slice DoD runs them but the outcome is not known.
7. How `plannedModules` is derived for this repository's own features, hence how often the post-T2 crossing rule fires.
8. The set of files `isNeverLiftableKernelPath` treats as kernel, and whether `project-authority.mjs`, `human-guard-override.mjs` and `po-human-approval.mjs` fall in it.
9. The public-contract status of the two vendored-canon files (L1) and whether other concept files list plugin paths.
10. The item's numbers 38, 71, 42, 29 are not reproduced (A.4, A.5); no definition explains them.
11. Whether the repository's full Verify gates on the boundary check: only the check's unit suite is registered in `harness/verify-suites.json`; the consumer Verify path runs `baseline-architecture` (`scripts/verify-evidence-producer.mjs`); the light `scripts/post-sitting-checks.mjs` is red on over-line findings today.
12. Cohesion of the lib name families (no strongly-connected-component analysis).
13. Documents that state the 1,000-line bound (user documentation) were not enumerated.
14. The next free ADR number and any reservation by the candidate 33 chain.

### F.3 Deliberate omissions

No new schema, status, writer, mirrored copy, policy key or exception is proposed. No ratchet is raised and no gate, signature, push approval or Critic evidence is weakened or bypassed. The only loosening discussed (Q-TEST O1) is presented as a PO decision with an ADR, not as a step of the plan.
