# w558 — the guard split map and its contract test name the relocated read-command-diagnosis module (candidate 33)

Applies on the stacked chain (the applied chain plus w556); it is based on the stack, not on the plain repository HEAD, so the check file reports the apply case as skipped, never failed.

## What it changes

- `harness/guard-split-map.json`: new module entry `"read-command-diagnosis": { "layer": 2 }` directly after `denial-route`; the map's note text now says "25 modules plus facade" (24 before, plus this one) and names the relocation.
- `plugins/pipeline-core/lib/guard/guard-split-contract.test.mjs` (GSC01): the expected module count 24 becomes 25 (assertion message likewise).

## Why

Slice w556 relocated `read-command-diagnosis.mjs` into `lib/guard/`, which left GSC01 (a guard-directory module the map does not name) and GSC02 (`evaluate` imports a module not in the map) red, 3 of 5. Layer 2 is correct by measurement: the module imports only `shell-grammar` (layer 1), so it must be at least layer 2, and its only in-directory importer, `evaluate`, is layer 6, so layer 2 is a strictly lower layer for that edge.

## Not changed / not proven

- No other file, no map exception, no existing case weakened; the exact-set check in GSC01 is unchanged.
- Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
- Measured in the clone: guard-split-contract 5/5 (was 3/5). Other suites: see the dispatch report.
- Full Verify run and Critic review were not made.
