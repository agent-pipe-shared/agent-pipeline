# w564 — the preflight observer and its declaration closure move into lib cores; `lib/guard/command-catalogue.mjs` imports no script (candidate 33, layering rest group 7, step 2 of 2)

Stacked on the candidate 33 chain; base is clone commit 77a0b6819 (the applied chain including w563). It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

The last lib/guard edge was `lib/guard/command-catalogue.mjs` importing `observePipelineStartPreflight` from `scripts/pipeline-start-preflight.mjs`. This patch moves the observer and everything it reaches into lib cores; `rg -n "from ['\"]\.\./\.\./(scripts|hooks)/" plugins/pipeline-core/lib/guard --glob '*.mjs' --glob '!*.test.mjs'` printed one line (the command-catalogue import) before and prints nothing after.

## Measured closure

A token-level reachability pass over the top-level declarations of the script (comments stripped, string literals ignored) from `observePipelineStartPreflight` reaches 1,920 of the script's 2,636 lines (the w561 upper bound was about 2,370; comment words such as `main` had inflated it). It reaches the observer itself (812 lines), the installed-identity and Codex/Claude registry readers, the Antigravity hard-enforcement observer, the pre-push installation and unseen-push observers, the continuity-drift and concurrent-session observers, `onboardingConsentFields`, the mandatory-hook refresh planners, and the role-scope and model-role helpers. It does NOT reach `main`, `runEntry`, `observeEnvironmentReadiness`, `observeModelRoleBootstrapReadback`, `observeAgyStartHintField`, `observeBootstrapFacts`, `observeCloseAndPushCapability`, `compactReadyEnvelope`, `freshnessHostActionForPreflight` or the unused `lockVersionMatches`: those stay in the script.

Consequences of the closure, against the briefing's expectations:

- Both dynamic imports (`./toolchain-preflight.mjs` in `observeEnvironmentReadiness`, `./model-role-bootstrap.mjs` in `observeModelRoleBootstrapReadback`) sit in code that stays in the script, so they are left as they are. `toolchain-preflight` and `model-role-bootstrap` get no lib core, and no `DYNAMIC_IMPORT_EDGES` row is re-keyed.
- `WSL_FRESHNESS_BOUNDARY_ID` (`./ruleset-freshness.mjs`) is used only by `freshnessHostActionForPreflight`, which stays; that static peer import stays too. No moved code imports a script, statically or dynamically.

## What changed

Byte-exact moves (declaration text, comments and order preserved; only the lines named under "Edited lines" differ):

| File | Lines | Content |
|---|---|---|
| `lib/pipeline-start-preflight-observe-core.mjs` (new) | 925 | `SCHEMA`, `STATUS_SCOPE`, `normalBootstrapPayloadReceipt`, `onboardingConsentFields`, `observePipelineStartPreflight` |
| `lib/pipeline-start-preflight-hooks-core.mjs` (new) | 563 | Antigravity hard-enforcement, pre-push installation and unseen-push, continuity drift, concurrent-session warning, mandatory-hook refresh planners |
| `lib/pipeline-start-preflight-plugin-core.mjs` (new) | 478 | installed identity (Codex and Claude), registry repair description, Codex registry binding and attestation source, `resolveActiveRunner`, `observeDutyNotRuntimeLive`, `installedPipelineVersion` |
| `lib/pipeline-start-preflight-core.mjs` (existing, 119 -> 233) | 233 | role scope (`scopePreflightToRole` and helpers) and the model-role field helpers |
| `scripts/pipeline-start-preflight.mjs` | 2,636 -> 642 | keeps the command line (`main`, `runEntry`, the entry block), the bootstrap facts, close/push capability, worktree sweep, envelope compaction, host skill catalogue and both dynamic-import readbacks; imports what it calls from the cores and re-exports every name it exported before (46 export names, compared programmatically against the base) |
| `lib/guard/command-catalogue.mjs` | one line | imports `observePipelineStartPreflight` from `../pipeline-start-preflight-observe-core.mjs`; its `scriptUrl` argument (a string URL naming the script, not an import) is unchanged |

Edited lines inside moved code (the three path computations that depended on the script's own location, plus `export` prefixes):

- `PRE_PUSH_HOOK_INSTALLER_SCRIPT_PATH` names `../scripts/pre-push-hook-install.mjs` through `new URL(..., import.meta.url)` instead of `./pre-push-hook-install.mjs` (a string URL, not an import; the lib directory and the scripts directory sit at the same depth); the explaining comment line says so. `PRE_PUSH_HOOK_PLUGIN_LIB_DIR` (`new URL("../lib", import.meta.url)`) resolves to the same directory from either location.
- The observer's default `scriptUrl = import.meta.url` became `scriptUrl = PIPELINE_START_PREFLIGHT_SCRIPT_URL`, a module constant `new URL("../scripts/pipeline-start-preflight.mjs", import.meta.url).href` (precedent: w561, w563). The default is therefore the same URL as before, and the three places that derive paths from it (the plugin root, `onboarding-consent-mark.mjs`, `onboarding-init.mjs`) resolve as before.
- Eight declarations gained `export` because a second file now needs them: `readClaudeKnownMarketplaces`, `readInstalledPluginList`, `PLUGIN_ID`, `LOCAL_PLUGIN_ID` (plugin core, read by the observer), `staleMandatoryHookSnapshots`, `planMandatoryHookRefresh` (hooks core), `attachModelRoleBootstrap`, `MODEL_ROLE_BOOTSTRAP_UNAVAILABLE_CODE` (existing core; the last one is also read by `observeBootstrapFacts` in the script). The script does not re-export these eight (they were not exported before).
- Import specifiers: `../lib/x.mjs` became `./x.mjs`; imports were filtered to the names each file uses.

No moved function hashes its own file bytes or path; the bootstrap payload budget and the installed-plugin attestation read the plugin tree, which gains three files and one longer file (a host that attests a pre-patch install must re-attest after the update, as for any plugin file change).

Kernel closure: the three new cores are added to `NEVER_LIFTABLE_KERNEL_PATHS` in `lib/guard-maintenance-window.mjs` with one named line in `docs/guard-maintenance-window-threat-model.md`; the script and the existing core keep their entries.

No behaviour change; no renamed export, error code or message; no setter or holder seam; no second copy of any function or constant. No test was weakened, skipped or deleted.

## Not changed

- `observeEnvironmentReadiness` and `observeModelRoleBootstrapReadback` and their dynamic imports; `scripts/toolchain-preflight.mjs`, `scripts/model-role-bootstrap.mjs` and their (non-existent) cores: not needed, see the closure above.
- `freshnessHostActionForPreflight`, the `./ruleset-freshness.mjs` import and the dead `lockVersionMatches` stay in the script.
- `architecture/boundary-policy.json`: see the line-bound note below.
- `scripts/pipeline-state.mjs`, the session-authority files, `lib/guard-command-grammar-core.mjs`, the human-guard override files, `lib/review-admission-read.mjs` (its source composition names none of the moved files).

- `architecture/boundary-policy.json`: the over-line exception of `scripts/pipeline-start-preflight.mjs` (maxLines 2374) is left in place. The script is now 642 lines; neither the boundary suite nor the boundary check demands removing it (both are green on this point), so it was not touched and no ratchet was raised. Deleting the now-unused exception is a one-entry follow-up.
- Two cosmetics of the generated files are left as committed: the script imports the existing core in two statements (one for `runBootstrapScratchLifecycle`, one for the role-scope names), and the observe core carries the comment about the manifest-version resolver that belongs to the script's re-export.

## Numbers (`node scripts/arch-release-numbers.mjs <clone root>`, base clone vs patched clone)

| Row | Before | After |
|---|---|---|
| 1 non-test files over 1,000 lines / lines held | 57 / 123,369 | 56 / 120,737 |
| 2 files past their accepted ratchet | 26 | 25 |
| 4 lib and lib/guard imports of scripts/ and hooks/ | 5 edges from 5 files (lib 4, lib/guard 1) | 4 edges from 4 files (lib 4, lib/guard 0) |
| 5 mutually importing folder pairs (without tests) | 2 | 1 |

Script 2,636 -> 642 lines; observe core 925, hooks core 563, plugin core 478, the existing core 119 -> 233. `rg -n "from ['\"]\.\./\.\./(scripts|hooks)/" plugins/pipeline-core/lib/guard --glob '*.mjs' --glob '!*.test.mjs'` prints nothing on the patched clone (it printed the command-catalogue line before).

## Tests re-pointed (three files, no assertion weakened)

- `lib/pins/bootstrap-should-refresh-hooks-when-the-plugin-updated.test.mjs`: its RED-proof mutants were built by text-replacing strings in the script; those strings now live in the cores. `loadMutant` takes a core file name, rewrites its relative imports against `lib/`, and for a mutated hooks or role-scope core also loads a copy of the observe core that imports the mutated copy, so the mutant observer really runs the mutated code. The six RED cases name the core that now holds their mutated string; every assertion is unchanged, and the "mutation must change the file" guard still applies.
- `lib/pins/role-route-preflight-with-self-dispatch-fallback.test.mjs`: point 6 reads the route declaration string from `lib/pipeline-start-preflight-core.mjs` (where `scopePreflightToRole` now is) instead of the script.
- `lib/worktree-lifecycle.test.mjs`: CSW-T2 expects the holder of `probableLiveness` to be `lib/pipeline-start-preflight-hooks-core.mjs` (the concurrent-session warning moved) instead of the script.

These three are outside the briefing's clone edit list; they were changed under the "tests follow the new structure" clause and fact (c).

## Suites run (one at a time, base clone for comparison where red)

Green: `pipeline-start-preflight.test` 110/110; seven further preflight suites (session-intent, pre-push-observation, path-spelling, enforcement, continuity-drift, scratch-lifecycle, antigravity-hard-enforcement) 119 tests, 105 pass, 12 skipped, exit 0 (the runner counts 2 more as neither passed nor skipped; it printed a "failing tests:" header line with fail 0); installed-bootstrap-import-closure, bootstrap-payload-measure, attestation-inline-action, attestation-host, antigravity-topology-integration 29/29; win-authority x2, generate-runbook, dispatch-briefing, toolchain-preflight, model-role-bootstrap.readonly 349/349; staleness-check, setup-check, lifecycle-gate-satisfiability, subagent-start-receipt hooks 28/28; guard-maintenance-window-kernel-closure 1/1; guard-maintenance-window (lib and scripts), kernel-closure-check pin, guard-split-contract 30/30; architecture-boundary-check, module-inventory, arch-release-numbers 90/90; eight command-catalogue consumers under lib/guard and hooks 108/108; 14 preflight pins 205 tests with 7 reds before the re-pointing, then the two re-pointed pin files 58/58 and worktree-lifecycle 1/1; entrypoint, host-skill-catalog, governance-event-store, bootstrap-source-attestation-acceptance, powershell-bash-guard-parity, self-application-attestation-gate (with worktree-lifecycle, now green); self-verify-selection, codex-pretool-guard, pipeline-start-v3, install-agy and the agy pins 127 tests with one red; guard-lifecycle-ready 450 tests, 445 pass, 2 red.

Red, matching the briefing's known base reds (not compared again at the base clone by name): `guard-lifecycle-ready` help-flag case and C28-GL-4; `desktop-app-support-is-unverified` admin-steps inventory.

NOT run: `check-verify-suite-registration`, the four `review-admission-read` consumers (`critic-dispatch-preflight`, `check-critic-skip-coverage`, `critic-review-lineage`, `signed-quality-package-scratch`; the patch does not touch that file), `human-guard-override` Q9 D55, `notebook-write-coverage` NB08.

## Follow-ups outside this slice's write list (observed, not changed)

- `harness/scripts/self-verify-selection.mjs` maps the preflight script to suites; the three new cores and the grown existing core are not listed there.
- `harness/scripts/check-consumer-safe-paths.mjs` was not run on the patched tree.
- `templates/prompts/agent-obligations.md` (generated) still names the script as the place of the `roleScope.testCommands` declaration; the declaration now lives in `lib/pipeline-start-preflight-core.mjs`.

## Not proven

- This is kernel code that no Critic has read; review is a batch gate and stays pending.
- Nothing was run on a live Claude Code, Codex or Antigravity session; the preflight was exercised only by its suites.
- The installed-plugin attestation of a real installed plugin tree was not re-issued.

## Check file

`w564-...check.test.mjs` is a plain node:test file: the patch exists, touches only the briefed files, no added lib or lib/guard line imports `scripts/` or `hooks/`, the three new cores are new files importing only `./` lib or `node:` modules and are at most 1,000 lines, command-catalogue imports the observer from the core, the script re-exports the observer and keeps its command line, every removed script line reappears in a core except the three named path edits (with `export` prefixes allowed), and the kernel-list plus threat-model entries exist. The apply case is skipped, never failed (the patch is stacked). It is a new test file and needs registration in the Verify suite list.
