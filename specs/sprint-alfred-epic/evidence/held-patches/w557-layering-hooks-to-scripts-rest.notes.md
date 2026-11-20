# w557 — the last hook import of scripts/ is gone (candidate 33, layering rest group 4b)

Stacked on the candidate 33 chain plus the first hooks part (w554); base is clone commit f9e71c938. It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

The declared layer order lets a hook import `lib` and `lib/guard` but not `scripts`. After w554 one non-test hook import still violated it: `hooks/staleness-check.mjs` imported `inspectPipelineUpdateAvailability` from `scripts/ruleset-freshness.mjs`. This patch removes it.

## What changed

- `scripts/ruleset-update-policy.mjs` (195 lines, node builtins only) moved whole to `lib/ruleset-update-policy-core.mjs`; the script is now `export * from` that core.
- `scripts/pipeline-update-channel.mjs` split: the channel selection and its writer (everything up to `applyPipelineUpdateAlphaRef`, 845 lines with the header, under the 1000-line bound) moved to `lib/pipeline-update-channel-core.mjs`; the script keeps only the command-line entry point (`parseCli`, `readbackResult`, the agy central snapshot step, the `isCli` block), its two lib imports for that step, and `export * from` the core.
  The plan names the script that applies it (`SCRIPT_PATH` in `planPipelineUpdateChannel`'s `argv`). The core derives the same absolute path (`../scripts/pipeline-update-channel.mjs` relative to itself) instead of using its own file, so the printed plan is unchanged; this is the one moved line that is not a byte copy besides added `export` keywords.
- New `lib/ruleset-freshness-core.mjs` holds `inspectPipelineUpdateAvailability`, `resolvePipelineUpdateChannelConfig`, their private helpers, the helpers the rest of `scripts/ruleset-freshness.mjs` shares (`OID`, `DEFAULT_TIMEOUT_MS`, `run`, `git`, `result`, `PIPELINE_UPDATE_AVAILABILITY_SCHEMA`, now exported and imported back, not copied) and `resolveMarketplaceUrl` with `PLUGIN_ID`, moved out of the hook.
  The script imports them and re-exports `PIPELINE_UPDATE_AVAILABILITY_SCHEMA`, `inspectPipelineUpdateAvailability` and `resolvePipelineUpdateChannelConfig`; `inspectRulesetFreshness` stays in the script as an alias of the imported function. This also removes the script-to-hook import and the cycle it made.
- `hooks/staleness-check.mjs` imports `inspectPipelineUpdateAvailability` from the core and re-exports `PLUGIN_ID` and `resolveMarketplaceUrl` from it under the same names. It imports no `../scripts/` module.
- Kernel closure: the three new cores are added to `NEVER_LIFTABLE_KERNEL_PATHS` (the kernel hook and the kernel-listed scripts reach them) with one named line in `docs/guard-maintenance-window-threat-model.md`.

Pure move: names, behaviour, error codes, messages and the bytes of the moved code are identical. No moved function reads module-level mutable state written elsewhere (none of the three files has a module-level `let`, `WeakMap` or `WeakSet`), so no setter or holder was needed. No test was weakened, skipped or deleted.

## Not changed

- No boundary-policy exception and no ratchet change; `lib/review-admission-read.mjs` is unchanged (its source composition names none of the touched files), as is the kernel-closure edge table (no dynamic-import row names a moved file).
- No hook, script or test besides the files above; no renamed export, error code or message.
- The `isCli` entry point of the channel script and the `parseCli` grammar stay as they were.

## Not proven

- This is kernel and hook code that no Critic has read; review is a batch gate and stays pending.
- Nothing was run on a live Claude Code, Codex or Antigravity session start; the hook and the scripts were exercised only by their suites.
- Suite results are listed in the dispatch report, not here.
