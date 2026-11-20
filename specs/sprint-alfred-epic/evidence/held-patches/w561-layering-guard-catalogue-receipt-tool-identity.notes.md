# w561 — guard catalogue, bootstrap receipt, constants and security-readiness imports (candidate 33, layering rest group 6; five of six edges)

Stacked on the candidate 33 chain; base is clone commit 7287935cd (the applied chain). It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

The declared layer order lets `lib` and `lib/guard` import `lib` but not `scripts` or `hooks`, and a script folder must not import its parent folder. This patch removes five of the six edges named in the briefing. Edge 2 (below) is a stop, not delivered.

## What changed (edges 1, 3, 4, 5, 6)

- Edge 1: `lib/guard/command-catalogue.mjs` imports `readState` from `lib/pipeline-state-core.mjs` (the script `scripts/pipeline-state.mjs` only re-exports that function; the script is untouched).
- Edge 3: the owning-course task-source reader `inspectOwningVerificationControllerTaskSource`, with every helper it shares with the rest of the script (`MAX_INPUT`, `CHECK_CASES`, `exact`, `refuse`, `selectors`, `taskInput`), moved byte-exact into the new `lib/owning-verification-controller-core.mjs`. The script imports the shared helpers back (no copy) and re-exports the reader under the same name. The moved code is a byte copy except for added `export` keywords on `MAX_INPUT`, `exact`, `refuse`, `selectors` and `taskInput` (the script imports them back) and one changed line: the reader used `import.meta.url` as the entry of the source closure (`collectOwnedVerificationSourceModules(..., [fileURLToPath(import.meta.url)])`), so the core names the same script file through `SCRIPT_PATH` (`../scripts/owning-verification-controller.mjs` relative to the core, a string URL, not an import). The other `import.meta.url` use (`resolve(dirname(...), '..', '..', '..')`) is byte-identical and resolves to the same root because lib and scripts sit at the same depth. The source closure is a live walk of literal imports and `new URL` strings from that entry file (nothing pins or stores it), so it now also lists the core, which the script imports; the walk's own tokenizer reads the `new URL('...', import.meta.url)` shape. `command-catalogue.mjs` imports the core.
- Edge 4: `subagentIdentity` with its doc block and the two exported sentinel constants (`INVALID_TRANSCRIPT_PATH_SENTINEL_AGENT_ID`, `..._AGENT_TYPE`) moved byte-exact into the new `lib/subagent-identity-core.mjs`; `hooks/guard-dispatch-budget.mjs` re-exports the three names from it (an `export ... from`; the hook itself never called the function), `lib/guard/bootstrap-receipt.mjs` imports the core.
- Edge 5: the whole implementation of `scripts/tool-identity.mjs` (no command line) moved into the new `lib/tool-identity-core.mjs`, including the re-export from `trusted-tool-resolution.mjs`; the script is `export * from` the core, so the exported names are unchanged. The five `scripts/security-readiness/*.mjs` files import `../../lib/tool-identity-core.mjs`; they now import nothing from `../`.
- Edge 6: `ONBOARDING_SUBCOMMANDS` and `automatedLifecycleArgvCommands` (with their comment blocks, 125 lines) moved byte-exact from `scripts/project-onboarding-v3.mjs` into `lib/onboarding-argv-shapes.mjs`; the script imports them and re-exports both names; `lib/guard/constants.mjs` imports the lib file.
- Kernel closure: the three new cores are added to `NEVER_LIFTABLE_KERNEL_PATHS` (kernel-listed guard files, hook and scripts reach them) with one named line each in `docs/guard-maintenance-window-threat-model.md`. `scripts/tool-identity.mjs`, `scripts/owning-verification-controller.mjs`, `hooks/guard-dispatch-budget.mjs` and `scripts/project-onboarding-v3.mjs` keep their entries as facades.

Pure move: names, behaviour, error codes and messages are identical. No moved function reads module-level mutable state written elsewhere, so no setter or holder was needed. No test was weakened, skipped or deleted.

## Not changed: edge 2 is a STOP (scope burst)

`lib/guard/command-catalogue.mjs` still imports `observePipelineStartPreflight` from `scripts/pipeline-start-preflight.mjs`. A measured declaration closure of that function (an upper bound by identifier match: function bodies and the module-level constants they name) is 57 declarations, about 2,370 of the script's 2,636 lines (the function alone is 817 lines), so it cannot fit one core under the 1,000-line bound. It also reaches two scripts that have no lib core yet: `scripts/check-clone-provisioning.mjs` (`checkCloneProvisioning`, `assessMandatoryHookReadiness`, `applyMandatoryHookGate`, `MANDATORY_HOOK_IDS`) and `scripts/installed-plugin-attestation-host.mjs` (six exports, including `verifyLocalDevelopmentInstalledPluginReceipt`). A lib core cannot import them, so each would have to be cut into lib first; neither is in this briefing's file list. (`scripts/continuity-status.mjs` and `scripts/pre-push-hook-install.mjs` already have lib cores, so those two need only a repoint.) Injecting the function through a setter or holder would change behaviour and is forbidden. No file for it was created: `lib/pipeline-start-preflight-observe-core.mjs` does not exist in this patch. Row 4 of `arch-release-numbers` therefore cannot reach lib/guard 0 until that cut is a separate dispatch of its own (suggested order: `check-clone-provisioning` core, `installed-plugin-attestation-host` core, then the observer in at least three cores).

Also untouched: `scripts/pipeline-state.mjs`, the session-authority files, `lib/guard-command-grammar-core.mjs`, the human-guard override files, `lib/review-admission-read.mjs` (its source composition names none of the touched files), `harness/guard-split-map.json` (no new core was placed in `lib/guard`), the kernel-closure edge table (no dynamic-import row names a moved file: the one dynamic import of the owning-controller script stays in the script).

## Tests re-pointed

None. No test names the old location or import form of the moved code in a way that failed (the suites that read these files by text, including the kernel-closure suite, stayed green without a change).

## Check file

The check file (`w561-...check.test.mjs`) carries one case that is skipped on purpose: the open criterion for edge 2 (see above). It was written in the first version as a passing assertion for the observer core and was changed to a skipped case when the edge turned out to be a stop; the change ties to the criterion (lib/guard imports no scripts/ or hooks/ module), which this patch does not yet meet. The file is a new test file and needs registration in the Verify suite list.

## Not proven

- This is kernel code that no Critic has read; review is a batch gate and stays pending.
- Nothing was run on a live Claude Code, Codex or Antigravity session; the guard files, hook and scripts were exercised only by their suites.
- Suite results are listed in the dispatch report, not here.
