# w554 — hooks no longer import scripts, three of four edges (candidate 33, layering rest group 4)

Stacked on the candidate 33 chain (base c01e0dc3e); it does not apply to a plain checkout of main, so its check file reports the apply case as skipped. Criterion binding: AC-108 is the
closest existing accepted criterion; the PRD and the Spec are unchanged.

The declared layer order lets a hook import `lib` and `lib/guard` but not `scripts`. Four non-test hook imports violated it. This patch removes three.

## What changed

- `hooks/stop-suggest.mjs` imports `coordinatorNextPhases` and `readCloseCoordinator` from `lib/publication-close-journal-core.mjs` (the code) instead of the script facade that only re-exports it. Same names.
- New `lib/pipeline-start-preflight-core.mjs` holds `resolvePluginManifestVersion`, `SCRATCH_LIFECYCLE_SCHEMA` and `runBootstrapScratchLifecycle`, moved as the original source lines (doc comments included).
  `scripts/pipeline-start-preflight.mjs` imports the two functions it calls itself (an `export ... from` makes no local binding) and re-exports all three names, so every existing importer
  (`scripts/model-role-bootstrap.mjs`, the suites) is unchanged. Two imports (`bindScratchDescriptor`, `retireOrphanScratchDescriptors`) that only the moved function used left the script.
- `hooks/antigravity-start-hint.mjs` (`resolvePluginManifestVersion`) and `hooks/staleness-check.mjs` (`runBootstrapScratchLifecycle`) import from the new core.
- Kernel closure: `lib/pipeline-start-preflight-core.mjs` is added to `NEVER_LIFTABLE_KERNEL_PATHS` (the kernel hook `hooks/staleness-check.mjs` imports it) with its named line in
  `docs/guard-maintenance-window-threat-model.md`.

Pure move: names, behaviour, error codes, messages and bytes of the moved code are identical. No test was weakened, skipped or deleted.

## Not changed (one edge remains)

`hooks/staleness-check.mjs` still imports `inspectPipelineUpdateAvailability` from `scripts/ruleset-freshness.mjs`. Moving it needs more than the briefed files:

- the function calls `readRulesetUpdatePolicy`, `evaluateRulesetUpdatePolicy`, `comparePipelineVersions` from `scripts/ruleset-update-policy.mjs` (195 lines, node builtins only) and
  `resolvePipelineUpdateChannel`, `readProjectPipelineUpdate*` from `scripts/pipeline-update-channel.mjs` (937 lines). A lib core may import only lib, so both must first become lib cores with script facades;
  both scripts are outside this slice's file list.
- it also calls `resolveMarketplaceUrl`, which today lives in the hook `hooks/staleness-check.mjs` itself (the script imports it from the hook: a script to hook edge and an import cycle). It would move to the same core,
  with the hook re-exporting it and `PLUGIN_ID`.
- the remaining non-test hook import is `hooks/staleness-check.mjs:18`; no other non-test hook imports `../scripts/` (command-text mentions of a script path are strings, not imports).

Also unchanged: `scripts/ruleset-freshness.mjs`, `lib/review-admission-read.mjs` (its source composition names none of the touched files), no boundary-policy exception, no ratchet.

## Not proven

- Hook code is security-adjacent and no Critic has read this patch; review is a batch gate and stays pending.
- Nothing was run on a live Claude Code, Codex or Antigravity session start; the hooks were exercised only by their suites.
- Suite results are listed in the dispatch report, not here.
