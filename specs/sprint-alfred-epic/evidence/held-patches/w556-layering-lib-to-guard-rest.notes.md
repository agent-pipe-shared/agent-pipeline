# w556 — layering rest, group 3b: no non-test lib file imports from lib/guard any more (candidate 33) — CHECKPOINT: needs two follow-up edits outside the write list (see "Not changed / not proven")

Applies on the stacked chain at the applied-chain base (it does not apply to the plain repository HEAD, which lacks the chain; the check file reports that case as skipped). The cut is kernel code (both moved files are guard-maintenance-window kernel paths) that no Critic has read.

## What it changes

- `plugins/pipeline-core/lib/grammar-denials-core.mjs` (new): the whole 240-line, import-free data module of `lib/guard/grammar-denials.mjs`, byte-identical.
- `plugins/pipeline-core/lib/guard/grammar-denials.mjs`: now a pure re-export facade of the same 21 names (`export { ... } from "../grammar-denials-core.mjs"`). Every other importer of the guard file is unchanged.
- `plugins/pipeline-core/lib/dispatch-briefing-build.mjs`: imports the ten constants from `./grammar-denials-core.mjs`; its `./guard/` import is gone.
- `plugins/pipeline-core/lib/read-command-diagnosis.mjs` is relocated (rename, no stub left) to `plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs`; only its two relative import specifiers are restated. `lib/guard/evaluate.mjs` is repointed to `./read-command-diagnosis.mjs`. Its suite moves with it to `lib/guard/read-command-diagnosis.test.mjs` (specifier and root-depth follow-ups only; all 26 cases kept).
- Kernel bookkeeping: the kernel-list line of the relocated file in `lib/guard-maintenance-window.mjs` and its threat-model paragraph now name the new path; the new lib file has a `NEVER_LIFTABLE_KERNEL_PATHS` entry and a named threat-model line (suite GMWKC03). `harness/verify-suites.json` registers the moved suite at its new path (suite name unchanged, so the capability inventory row needed no change).
- The two permitted pins, restated: `scripts/dispatch-briefing.test.mjs` case "C30J-J18 pin" now expects `from "./grammar-denials-core.mjs"` (and asserts no `./guard/` import in the builder); `lib/pins/advertised-git-to-head-pipeline-is-refused.test.mjs` case "P2 a real refusal" reads the facade and the core text for `grammarShapeLines()`.

## Why

The declared layer order is schemas < lib < lib/guard < hooks and scripts (ADR-0107, architecture remediation plan B.2/B.4). This removes the last two non-test lib to lib/guard edges (the third, dispatch-record-liveness, was removed by w553). Behaviour, names, error codes, messages and bytes are unchanged.

## Not changed / not proven

- `isReadOnlyDiagnosticCommand` and its roughly 1,550-line closure stay in `lib/guard/shell-grammar.mjs`; the diagnosis helper was relocated up to the guard layer instead of moving that closure down.
- Test files keep their `./guard/` imports (plan question Q-TEST). The unchanged importers of the guard facade (read-scope, evaluate, denial-route, hooks, generator) are deliberately not repointed.
- Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
- BLOCKER, outside the write list (checkpoint, not complete): relocating `read-command-diagnosis.mjs` into `lib/guard/` makes `plugins/pipeline-core/lib/guard/guard-split-contract.test.mjs` red (GSC01: the guard directory holds a module the split map does not name; GSC02: `evaluate` imports a module that is not in the map). The unavoidable follow-up is two edits to files that were not in the write list: (1) `harness/guard-split-map.json`: add the module entry `"read-command-diagnosis": { "layer": 2 }` (after `denial-route`); (2) `plugins/pipeline-core/lib/guard/guard-split-contract.test.mjs` line 143: the module count `24` becomes `25` (message text likewise). Measured in the clone with both edits applied (then reverted, not part of this patch): guard-split-contract 5/5, guard-split-map 26/26, shell-grammar-capability-placement 4/4, shell-grammar kernel pin 8/8. Without them the patch leaves guard-split-contract at 3/5. Also check whether the module count in the map's own note text (23 modules plus facade) should be restated.
- Verified in the clone on the patch alone (HEAD of the clone, no extra edits): read-command-diagnosis 26/26 at its new path, advertised-git pin 229/229, dispatch-briefing 212/212, dispatch-briefing-route-record 13/13, architecture-boundary-check 56/56, architecture-fitness 75/75, guard-maintenance-window (script) 16/16, kernel-closure 1/1, suite registration 1237 registered / 0 unregistered. Also green (run while the two blocker edits were in the tree, unrelated to them): module-inventory 29/29, guard-maintenance-window (lib) 1/1, g23-read-help 5/5, powershell-bash-guard-parity 7/7, agent-obligations pin 9/9, generate-agent-obligations 22/22, guard-dispatch 95/95, host-commit pin 18/18.
- The full Verify run and Critic review were not made.
