refactor(pipeline-core): split 29 Wave 2 and Wave 4 lib and script modules under the 1,000-line bound (C34)

- Extract pure-move support modules under plugins/pipeline-core/lib/ for 29 over-bound lib and script modules via guard-split-map (0 byte diffs, 0 cycles, preserved export surfaces and pin contracts).
- Extend NEVER_LIFTABLE_KERNEL_PATHS and docs/guard-maintenance-window-threat-model.md for full transitive kernel closure (GMWKC01/GMWKC03).

AI-Assisted: true
Dispatch: stage-0 (elephant)
