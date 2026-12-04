# C75 R — the guard-maintenance-window kernel path set and its threat model name the usage-ledger chain the kernel really loads (GMWKC01 green)

Criterion binding: AC-264 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. Source: the GMWKC01 remainder named in the notes of C75 P.
The patch is written against the C75 chain tip (clone base: the applied chain at `db0f190c7`, candidate 74 plus the C75 chain and the packages A-P). It also applies to the repository HEAD (`git apply --check` exit 0): its three hunks have context that HEAD carries, although the import it covers exists only in the chain.

## What the patch does

| File | Change |
|---|---|
| `plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs` | Four entries added to `KERNEL_PATHS_A`, right after the `po-human-approval-core.mjs` entry of the L3-pub group 1 block, under a comment naming the importing line: `lib/usage-ledger-core.mjs`, `lib/runner-usage-v1.mjs`, `lib/route-receipt.mjs`, `lib/routing-projection.mjs`. |
| `docs/guard-maintenance-window-threat-model.md` | The Protected-assets prose names the same four, each with one line on why the kernel loads it (GMWKC03 reads that prose). Lines are only added. |

No other file changed; `guard-maintenance-window-kernel-closure.test.mjs` needed no change (no declared-edge table entry is involved: all four edges are static imports).

## Where the edge came from, and why it is wanted

`git log -S"usage-ledger-core.mjs"` on `lib/dispatch-record-write-core.mjs` in the clone gives one commit: `982f08ce1` (C75 C: the Critic lineage carries the model observed in the transcript). It added line 12, `import { observedModelsOfStepRecords } from "./usage-ledger-core.mjs"`, and its single use, `observedModelOfConversation` (line 255), which re-derives an attested model from the child's own brain transcript with the ledger's step parser (R-2, PO tile 2026-12-02: a model drift is a warning, never a block). `dispatch-record-write-core.mjs` is already a kernel path (`KERNEL_PATHS_A`, L3-pub group 1). So the edge is intended, load-bearing (the record writer refuses an `observed` claim it cannot re-derive) and reuses the one parser instead of copying it into the kernel file. The alternative, cutting that import, would mean a second copy of the transcript step parser inside the kernel; it was not taken. The chain behind the import (measured by the closure test, all static):

| Module | Why the kernel loads it |
|---|---|
| `lib/usage-ledger-core.mjs` | `lib/dispatch-record-write-core.mjs` line 12 imports `observedModelsOfStepRecords` |
| `lib/runner-usage-v1.mjs` | `lib/usage-ledger-core.mjs` line 6 imports `USAGE_ATTRIBUTION_LIMITS` |
| `lib/route-receipt.mjs` | `lib/runner-usage-v1.mjs` line 16 imports the route-receipt adapters and `validateRouteReceipt` |
| `lib/routing-projection.mjs` | `lib/route-receipt.mjs` line 12 imports `expectedProviderForRunner`, `projectRunnerAssignment`, `validateDirectRoute` |

The other first-party imports of that chain (`schema-lite`, `runner-profiles-v2`, `runner-profiles-v3`) were already kernel paths. The set was widened by exactly the four modules the test reports, none the kernel does not load.

## RED before, GREEN after

- RED (clone base, before the first production edit): `guard-maintenance-window-kernel-closure.test.mjs`, `GMWKC01 ... is not transitively closed (4 violation(s))`, exit 1 (evidence file `evidence/C75-R-THE-MAINTENANCE-WINDOW-KERNEL-NAMES-THE-USAGE-LEDGER-CHAIN-IT-LOADS-red-evidence.txt`). The check test of this patch was RED too: 4 of 4 failed because the `.patch` did not exist.
- GREEN: the whole closure suite (GMWKC01 and GMWKC03 included), exit 0, and the check test 4/4; counts are in the dispatch report.

## Not changed

- `lib/dispatch-record-write-core.mjs` and the transcript parser (not in the write scope; the import is kept).
- `DYNAMIC_IMPORT_EDGES` and every other case of the closure test; the closure check is not weakened.
- The `-b` path file and the other kernel lists.

## Not proven

No Full Verify, no Critic round. Other suites that pin the kernel set (for example a count or hash of `KERNEL_PATHS_A`, or the override plugin identity that binds kernel files) were not run here; widening the set can move such a pin, and the coordinator's integrated Verify decides. A protected-source commit of these plugin files is the PO's step, as for every held plugin patch.
