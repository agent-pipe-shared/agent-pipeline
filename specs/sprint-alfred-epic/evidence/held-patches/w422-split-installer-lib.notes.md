# w422 - the hook installers, settings merge, bootstrap authority, sandbox select, app-server health and eight small helper scripts move the code that lib files use into lib (candidate 33, slice C33-L3PB2, plan B.4)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

targeted delivery: green for the targeted checks named under "Suites run" (two cases are red because of the move, by design: kernel closure GMWKC01 and case R1; both are Coordinator list edits, see below). Fourteen of the fifteen scripts are moved; `pre-commit-hook-install` is not (see "Not in the patch"). Integrated review, Verify and PO acceptance are pending.

Stacking: the patch is the diff of the clone commit on top of clone HEAD `1f624bb8c` (candidate 33 chains B to I; chain I = w421 is NOT yet applied in the real repository). `git apply --check` on the real repository therefore exits 1 (`project-onboarding-v3.mjs:89`: its `push-gate-satisfiability` import line is the one chain I changes); the check file reports that as a skipped case, as briefed. The patch applies to its stated base by construction (it is the diff of that base).

## What

Method as w402/w411/w421: a throwaway tool (scratch, not delivered) took the declaration list from the extractor (`list`), computed the closure of the names each lib importer imports, and cut exactly those declarations (with their leading comments) from the base blob into `lib/<stem>-core.mjs`; the script keeps its header, CLI and every other declaration, imports the moved names it still uses, and re-exports every moved name that was exported at the base (`export { ... } from "../lib/<stem>-core.mjs"`). Helpers that the script still uses and that were not exported gain a leading `export` in the core and are imported back, NOT re-exported. Imports are pruned to the names each side still uses.

| Script | New lib file (lines) | Script lines | Moved (declarations) |
|---|---|---|---|
| `pre-push-hook-install` | `pre-push-hook-install-core` (790) | 923 -> 148 | 21: constants, marker helpers, `renderShim`, `renderImpl` (517-line hook template), `planInstall`, `applyInstall`; script keeps `readMarker`, `planDecline`, `applyDecline`, `planRemoval`, `applyRemoval` and the CLI |
| `commit-msg-hook-install` | `commit-msg-hook-install-core` (478) | 571 -> 97 | 22 (install, render, inspect helpers) |
| `settings-allowlist-merge` | `settings-allowlist-merge-core` (401) | 528 -> 135 | 22 (plan/apply/merge, runner allowlist entries); script keeps `defaultDeps`, `usage`, `parse`, `main` |
| `v3-bootstrap-authority` | `v3-bootstrap-authority-core` (301) | 442 -> 135 | 10 (`validateV3BootstrapAuthority` and its closure) |
| `codex-sandbox-select` | `codex-sandbox-select-core` (986) | 1,144 -> 201 | 55 (digest, validation, selection store); script keeps 12 declarations incl. `selectCodexSandbox`, `persistSelection` |
| `codex-app-server-health` | `codex-app-server-health-core` (111) | 237 -> 137 | 14 (`observeCodexAppServer` and helpers) |
| `repository-mode-promote` | `repository-mode-promote-core` (39) | 174 -> 143 | 5 (`promoteRepositoryModeBytes`) |
| `check-private-identifiers` | `check-private-identifiers-core` (66) | 162 -> 101 | 6 (`derivePatterns`, `inspectAddedLines`) |
| `continuity-status` | `continuity-status-core` (90) | 113 -> 23 | 4 (`readState` and the whole body) |
| `session-power-controller` | `session-power-controller-core` (113) | 188 -> 77 | 17 (config, frame, startup acknowledgement helpers); the controller run loop stays |
| `check-spec-retention` | `check-spec-retention-core` (16) | 166 -> 161 | 6 (schema and root constants) |
| `rigor-floor` | `rigor-floor-core` (645) | 754 -> 120 | 25 (policy derivation, inputs, lifecycle observation); script keeps `loadPolicy`, `rigorReadout`, CLI |
| `report-interruptions` | `report-interruptions-core` (295) | 560 -> 270 | 6 (`generateInterruptionReport`, `productionPorts`, formatters) |
| `security-adapters/gitleaks` | `gitleaks-core` (606) | 686 -> 96 | 34 (`isInstalled`, `resolveGitleaksConfigPath`, scan/run); script keeps `WIN_EXTS` and the adapter surface |

One core per script was enough; every new file is under 1,000 lines (largest 986) and imports no `scripts/` or `hooks/` file (the tool refuses such an import; the check file asserts it).

Importers repointed (import path only, names unchanged): `project-onboarding-v3` (v3-bootstrap-authority, pre-push, commit-msg, settings-allowlist-merge), `project-onboarding-ready-gate`, `design-readiness-host-evidence`, `sandboxed-readonly-duty`, `codex-onboarding-app-server`, `critic-evidence-carry`, `evidence-carry-forward-reader`, `onboarding-continuity` (check-private-identifiers, continuity-status), `session-power-owned-lifecycle`, `transfer-classification`, `rigor-lifecycle` (rigor-floor, report-interruptions). Every other import of those files is unchanged.

Non-verbatim lines in moved text (all path computations that named the script's own location; the surface proof shows the exported values and functions identical):
1. `codex-app-server-health-core`: `MODEL_PROBE` is `new URL("../scripts/codex-app-server-model-probe.mjs", import.meta.url)` (was `./codex-...`); a spawn-path constant that only names a script, kept as a runtime edge.
2. `settings-allowlist-merge-core`: `SCRIPTS_DIR = fileURLToPath(new URL("../scripts", import.meta.url))` (was `dirname(fileURLToPath(import.meta.url))`); it still names the scripts directory (the module's own `push-init.mjs`/`settings-allowlist-merge.mjs` joins stay correct).
3. `gitleaks-core`: `GITLEAKS_CONFIG_PATH` has one `".."` fewer and `GITLEAKS_PLUGIN_DEFAULT_CONFIG_PATH` one `".."` fewer (the core sits in `lib/`, one level below the plugin root; the script sat in `scripts/security-adapters/`, two levels). Both resolve to the same files as before.
4. `check-spec-retention-core` (`HERE`, `DEFAULT_ROOT`), `pre-push-hook-install-core` and `commit-msg-hook-install-core` (`PLUGIN_ROOT`, and `import.meta` text inside the rendered hook template) are byte-identical: `scripts/` and `lib/` are both one level below the plugin root.

## Why

Plan B.4: non-test lib files imported `scripts/` code. After this patch nine lib files no longer import any script or hook (R1 list below); `project-onboarding-v3` and `onboarding-continuity` still import other scripts.

## Not in the patch, and why

1. `scripts/pre-commit-hook-install.mjs` (1,443 lines): its one declaration `renderImpl` (the hook template) is 1,003 lines, so no new `lib/*-core.mjs` file under 1,000 lines can hold it verbatim; splitting the template is a rewrite, not a move. `lib/project-onboarding-v3.mjs` keeps `applyInstall as applyPreCommitHookInstallOnboarding` from the script (line 95). The check file therefore does not require that import to drop.
2. `lib/guard/entry-gates.mjs` (protected, outside the write list) imports `deriveMinimumRigor, inferInputsFromRepo, isContractPath, isProtectedPath, loadPolicy` from `scripts/rigor-floor.mjs`. `loadPolicy` stayed in the script (it is not needed by `rigor-lifecycle`), so a complete repoint needs `loadPolicy` in the core too: a follow-up in the guard slice.
3. `lib/project-uninstall.fixture.mjs` (a non-test fixture file directly in lib, not in the write list) imports `applyInstall` of all three hook installers; repointing it to the cores needs a write-list entry.
4. Spawn-path constants that only name a script stay: `lib/guard/constants.mjs` (lines 145, 151, 156, 210, 233, 240), `codex-onboarding-app-server.mjs` `HEALTH_SCRIPT`, `project-onboarding-ready-gate.mjs` and `project-onboarding-v3.mjs` `SETTINGS_ALLOWLIST_MERGE_SCRIPT`, `session-power-owned-lifecycle.mjs` `CONTROLLER`, `session-requester-bridge-core.mjs` 296, `session-power.mjs` `sourceModulePaths`.

## Proof (clone; base `1f624bb8c`; evidence = printed output of throwaway scripts in scratch)

- Export surface, base tree versus result tree, each module in its own node process (names, typeof, function name, length, source text, constant values; tree root normalised): the 14 scripts and the 11 lib importers, 25 modules.
- Line identity: for every script, every non-import line removed from it is present in its core, and no core line is new except the lines of the three edits above.
- Boundary check (`architecture-boundary-check.mjs --root <clone> --json`, counts field): before sourceFiles 2,421, violations 123, excepted 27, modules 5; after 2,435, 123, 26, 5 (the 14 new files; one exception less).
- rg, non-test lib files importing one of the fifteen scripts: only `lib/guard/entry-gates.mjs`, `lib/project-uninstall.fixture.mjs` and `lib/project-onboarding-v3.mjs` (pre-commit) remain, see above.

## R1 entries to remove (Coordinator's job; measured, case R1 of `scripts/architecture-boundary-check.test.mjs`, 55 of 56 pass)

`codex-onboarding-app-server.mjs`, `critic-evidence-carry.mjs`, `design-readiness-host-evidence.mjs`, `evidence-carry-forward-reader.mjs`, `project-onboarding-ready-gate.mjs`, `rigor-lifecycle.mjs`, `sandboxed-readonly-duty.mjs`, `session-power-owned-lifecycle.mjs`, `transfer-classification.mjs`. (`project-onboarding-v3`, `onboarding-continuity` still import other scripts; `entry-gates` is under lib/guard.)

## Kernel list entries needed (Coordinator's job; not a stop condition)

`guard-maintenance-window-kernel-closure.test.mjs` GMWKC01: 0 violations before, 32 after (the other ten cases pass). Each of these must join `NEVER_LIFTABLE_KERNEL_PATHS` and the threat model:
`plugins/pipeline-core/lib/pre-push-hook-install-core.mjs`, `commit-msg-hook-install-core.mjs`, `settings-allowlist-merge-core.mjs`, `v3-bootstrap-authority-core.mjs`, `codex-sandbox-select-core.mjs`, `codex-app-server-health-core.mjs`, `repository-mode-promote-core.mjs`, `check-private-identifiers-core.mjs`, `continuity-status-core.mjs`, `session-power-controller-core.mjs`, `check-spec-retention-core.mjs`, `rigor-floor-core.mjs`, `report-interruptions-core.mjs`, `gitleaks-core.mjs` (all under `plugins/pipeline-core/lib/`). Besides the missing entries, the table `DYNAMIC_IMPORT_EDGES` is keyed by file: its 12 edges of `scripts/pre-push-hook-install.mjs` and 6 edges of `scripts/commit-msg-hook-install.mjs` now sit (as hook-template text, byte-identical) in `lib/pre-push-hook-install-core.mjs` and `lib/commit-msg-hook-install-core.mjs`; the table must be re-keyed to those two files (the scripts then declare none). Not re-run with the entries added (outside the write list).

## Not changed

No export name, signature or behaviour; no map, boundary policy, fitness model, `harness/` file, test file, kernel list or threat model. The four hand-kept fixture lists (`lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs`, `harness/scripts/check-verify-suite-registration.test.mjs`, `lib/project-onboarding-v3.test.mjs` SECGATE-2 list): no new file name is needed in them by this patch as far as a text search shows; not re-run unless named below.

## Suites run in the clone (`test-in.mjs`, one at a time)

Green: `scripts/pre-push-hook-install` 51/51; `commit-msg-hook-install` 24/24; `v3-bootstrap-authority` 1/1; `codex-sandbox-select` 13/13; `codex-app-server-health` 1/1; `repository-mode-promote` 20/20; `check-private-identifiers` 6/6; `continuity-status` (scripts) 1/1; `session-power-controller` 1/1; `check-spec-retention` 1/1; `rigor-floor` 24/24; `report-interruptions` 20/20; `scripts/installed-bootstrap-import-closure` 1/1; `lib/git-hook-runtime-snapshot` 8/8. The check file: 5 pass, 1 skipped (apply-check against the real repository, chain I not applied there); it was RED before the patch existed (5 failing, 1 skipped, exit 1).

Red because of a hand-kept fixture list in a test file (not edited, reported; each goes green with exactly one added copy line, proven with a temporary sibling copy of the test that was deleted again):
- `scripts/settings-allowlist-merge.test.mjs` 25/27: the installed-cache fixture (lines 45-47) copies the script and `lib/entrypoint.mjs` only; it must also copy `lib/settings-allowlist-merge-core.mjs` (imports node built-ins only). Cases: "installed-cache fixture replaces an old permission family ..." and "runner permission carryforward requires the exact installed manifest readback". With that line: 27/27.
- `scripts/security-adapters/gitleaks.test.mjs` 34/37: the installed-plugin fixtures (line 214, next to `generated-artefact-schema.mjs`) must also copy `lib/gitleaks-core.mjs`. Cases: the plugin-shipped default config fixture, C21B, and the NEITHER-config fixture. With that line: 37/37, which also proves the two shortened `".."` path edits of `gitleaks-core`.

Red by design: kernel closure 10/11 (32 violations, see above); `architecture-boundary-check.test.mjs` 55/56 (case R1, nine entries to remove).

NOT run (tool budget): `lib/continuity-status.test.mjs`, `scripts/pre-commit-hook-install.test.mjs` (script unchanged), `lib/project-onboarding-v3.test.mjs` (carries the SECGATE-2 fixture list), `lib/project-onboarding-v3-answers-file.test.mjs`, `lib/project-onboarding-ready-gate`, `lib/codex-onboarding-app-server`, `lib/sandboxed-readonly-duty`, `lib/design-readiness-host-evidence`, `lib/evidence-carry-forward-reader`, `lib/critic-evidence-carry`, `lib/transfer-classification`, `lib/rigor-lifecycle`, `lib/session-power-owned-lifecycle`, `lib/onboarding-continuity` (same-stem-less importers; their export surface is proven identical by the surface proof), the gitleaks pins and CLI suites, `lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs`, `harness/scripts/check-verify-suite-registration.test.mjs`, the hook suites that spawn the moved scripts. The Coordinator runs the full set.
