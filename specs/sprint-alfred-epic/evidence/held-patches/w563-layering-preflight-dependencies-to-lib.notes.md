# w563 — clone-provisioning and installed-plugin-attestation-host get lib cores; the start preflight reads its peers through lib cores (candidate 33, layering rest group 7; step 1 of 2 for the last lib/guard edge)

Stacked on the candidate 33 chain; base is clone commit d40f51389 (the applied chain). It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

The last lib/guard edge is `lib/guard/command-catalogue.mjs` importing `observePipelineStartPreflight` from `scripts/pipeline-start-preflight.mjs`. The earlier cut (w561) measured that the function's declaration closure reaches two scripts that have no lib core. This patch prepares the move: it gives those two scripts lib cores and points the preflight at lib cores for all its peers that have one. The observer itself is NOT moved here; it moves in a successor slice.

## What changed

- `scripts/check-clone-provisioning.mjs`: the whole implementation (`checkCloneProvisioning`, `assessMandatoryHookReadiness`, `applyMandatoryHookGate`, `assessPushHookBackstop`, `projectHookProvisioning`, `MANDATORY_HOOK_IDS`, `NON_GATING_INSTALLED_HOOK_IDS`, `CLONE_PROVISIONING_REPORT_SCHEMA` and the private helpers) moved byte-exact into the new `lib/check-clone-provisioning-core.mjs`. The script keeps its command line (the `process.argv` block) and re-exports the same eight names. The core imports the three hook-installer planners from their lib cores (`pre-push-hook-install-core.mjs`, `pre-commit-hook-install-core.mjs`, `commit-msg-hook-install-core.mjs`, each of which exports `planInstall`; the scripts only re-export those functions, so the function is the same) and the other four lib modules it already used with `./` specifiers. Two changed lines in the moved code: the imports (specifier prefix only) and `PROFILE_REPAIR_SCRIPT`, which names `po-gate-profile-repair.mjs` through `new URL("../scripts/po-gate-profile-repair.mjs", import.meta.url)` instead of `./`, so it resolves to the same file (a string URL, not an import; lib and scripts sit at the same depth).
- `scripts/installed-plugin-attestation-host.mjs`: the whole implementation (14 exports and every private helper) moved byte-exact into the new `lib/installed-plugin-attestation-host-core.mjs`. The script keeps the `parse` helper and the `isDirectInvocation(import.meta.url)` command-line block, imports the three writers the command line calls, and re-exports the same 14 names. One changed line in the moved code besides the import prefixes: `installedPluginAttestationSetupCommand` defaulted its `launcher` to `fileURLToPath(import.meta.url)`, i.e. the script's own path; the core computes the same path explicitly (`SCRIPT_PATH = fileURLToPath(new URL("../scripts/installed-plugin-attestation-host.mjs", import.meta.url))`, precedent w561). No moved function hashes or attests its own file bytes or path: the receipt code hashes the installed plugin tree and the receipt and locator files it writes, which are unchanged in meaning.
- `scripts/pipeline-start-preflight.mjs`: only the import specifiers of `continuity-status`, `pre-push-hook-install`, `check-clone-provisioning` and `installed-plugin-attestation-host` now name `../lib/continuity-status-core.mjs`, `../lib/pre-push-hook-install-core.mjs`, `../lib/check-clone-provisioning-core.mjs` and `../lib/installed-plugin-attestation-host-core.mjs`. No other line of the script changed.
- Kernel closure: the two new cores are added to `NEVER_LIFTABLE_KERNEL_PATHS` (the kernel-listed preflight imports them) with one named line in `docs/guard-maintenance-window-threat-model.md`. The two scripts keep their entries as facades.

Pure move: names, behaviour, error codes and messages are identical. No setter or holder seam; no second copy of any function or constant. No test was weakened, skipped or deleted.

## Remaining peer-script imports of the preflight

`rg -n "from ['\"]\./" plugins/pipeline-core/scripts/pipeline-start-preflight.mjs` on the patched script prints exactly one static peer-script import: line 65, `import { WSL_FRESHNESS_BOUNDARY_ID } from "./ruleset-freshness.mjs";` (a lib core `lib/ruleset-freshness-core.mjs` already exists; repointing it was outside this briefing's four specifiers and is for the successor slice). The two dynamic imports, `await import("./toolchain-preflight.mjs")` (line 2346) and `await import("./model-role-bootstrap.mjs")` (line 2615), are unchanged and name scripts that have no lib core; the successor slice has to decide how the moved observer reaches them.

## Not changed

- `observePipelineStartPreflight` and every other preflight function stay in the script; `lib/guard/command-catalogue.mjs` still imports it from the script (successor slice).
- The kernel-closure edge table (`DYNAMIC_IMPORT_EDGES`): neither moved file contains a dynamic import, so no row is re-keyed. `lib/review-admission-read.mjs`: its source composition names neither script. Both stay untouched.
- `scripts/pipeline-state.mjs`, the session-authority files, `lib/guard-command-grammar-core.mjs`, the human-guard override files.

## Tests re-pointed

None. No test names the old location or import form of the moved code in a way that failed. `clone-hook-readiness*.test.mjs` freeze a copy of the whole plugin root (so the new cores are carried), and no hand-kept fixture list copies either script into a temp tree. Suite results are listed in the dispatch report, not here.

## Follow-ups outside this slice's write list (observed, not changed)

- `harness/scripts/self-verify-selection.mjs` maps `scripts/installed-plugin-attestation-host.mjs` (and the preflight script) to suites in its `lifecycle-recovery` area; the two new cores are not listed there, so a change confined to a core would not select those suites in a scoped self-verify run. Adding the two core paths to that area is a one-line follow-up in a harness file.
- `harness/scripts/check-consumer-safe-paths.mjs` carries a file-pattern allowlist entry for `scripts/check-clone-provisioning.mjs`; the script is now a facade. `node harness/scripts/check-consumer-safe-paths.mjs` on the patched tree reports five findings, none of which names a file of this patch (they are in `lib/dispatch-authorship-verify-core.mjs`, `lib/gitleaks-core.mjs` and two stale allowlist entries from earlier cuts).
- `lib/pins/desktop-app-support-is-unverified.test.mjs` is red (admin-steps inventory case) at the base clone and with this patch alike; it is not caused by this patch and is not on the known-red list of the briefing.

## Check file

`w563-...check.test.mjs` is a plain node:test file: the patch exists, touches only the briefed files, creates the two cores that import only `lib/` or `node:` specifiers, the cores keep their export names and the scripts their command-line blocks, the preflight changes only import lines, and kernel-list plus threat-model entries exist. The apply case is skipped, never failed (the patch is stacked). It is a new test file and needs registration in the Verify suite list.

## Not proven

- This is kernel code that no Critic has read; review is a batch gate and stays pending.
- Nothing was run on a live Claude Code, Codex or Antigravity session; the preflight and the attestation host were exercised only by their suites.
- The installed-plugin attestation of a real installed plugin tree was not re-issued: the tree gains two files, so a host that attests a pre-patch install must re-attest after the update, as for any plugin file change.
