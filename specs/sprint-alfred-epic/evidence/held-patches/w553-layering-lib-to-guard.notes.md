# w553 — layering rest, group 3: no non-test lib file imports from lib/guard (candidate 33) — CHECKPOINT, ONE OF THREE MOVES DONE

Applies on the stacked chain at the applied-chain base (it does not apply to the plain repository HEAD, which lacks the chain; the check file reports that case as skipped). The cut is kernel code (the dispatch-record lane is a guard-maintenance-window kernel path) that no Critic has read.

## What it changes

- `plugins/pipeline-core/lib/dispatch-record.mjs`: now declares `DISPATCH_RECORD_OWNER_SCHEMA`, `DISPATCH_RECORD_INTERIM_OUTCOME` and `LANDED_DISPATCH_RECORD_OWNER_SCHEMA` (three string constants, bytes unchanged). The file is already a kernel path and already imported by both the lane and the liveness reader, so no new lib file, no new kernel-list entry and no new threat-model line are needed.
- `plugins/pipeline-core/lib/guard/dispatch-record-lane.mjs`: imports the three constants from `../dispatch-record.mjs` and re-exports them under the same names, at the places where they were declared (the long ALFRED-RECCOL comment stays with the lane). Everything that imports the lane is unchanged.
- `plugins/pipeline-core/lib/dispatch-record-liveness.mjs`: imports the three constants from `./dispatch-record.mjs`; its `./guard/` import is gone.

## Why

The declared layer order is schemas < lib < lib/guard < hooks and scripts (ADR-0107, architecture remediation plan B.2/B.4). Three non-test lib files imported from `./guard/`. This patch removes one of the three edges.

## Not changed / not proven

- NOT moved, blocked on a measured stop: `plugins/pipeline-core/lib/read-command-diagnosis.mjs` imports `isReadOnlyDiagnosticCommand` from `./guard/shell-grammar.mjs`. The function is a dispatcher over almost the whole read grammar: its closure covers about lines 69 to 1614 of the 1,890-line file (about 1,550 lines: the pipeline, chain, git, grep, stat, passive-file and simple-word classifiers), plus `guard/constants.mjs` (352 lines: `BOUNDED_PIPELINE_ADDITIONAL_ROOTS`, `CLAUDE_BASH_SHELL_DIALECT_PLATFORM`), `guard/path-containment.mjs` (195 lines) and `MAX_AND_CHAIN_SEGMENTS`. A move would also exceed the 1,000-line file bound and need a split. Considered alternative (reported, not done): relocate `read-command-diagnosis.mjs` into `lib/guard/`, repointing its three importers (`lib/guard/evaluate.mjs`, `lib/read-command-diagnosis.test.mjs`, kernel list in `guard-maintenance-window.mjs`) and the threat-model line.
- NOT moved, blocked on a pin outside the write scope: `plugins/pipeline-core/lib/dispatch-briefing-build.mjs` imports ten constants from `./guard/grammar-denials.mjs` (a 240-line, import-free data module). Moving it whole into lib with a re-export facade is mechanically easy, but `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs` line 949 pins `from "./guard/grammar-denials.mjs"` in the builder source (case "C30J-J18 pin"), and `plugins/pipeline-core/lib/pins/advertised-git-to-head-pipeline-is-refused.test.mjs` line 84 pins `grammarShapeLines()` in the guard file's own text. Both tests lie outside the write list, so the move needs a test change that was not authorised.
- Test files keep their `./guard/` imports (plan question Q-TEST), as briefed.
- Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
- The check file is RED for the two unmoved files on purpose (it requires a removed `./guard/` import line per briefed file); it is not weakened.
- Verified in the clone: dispatch-record-liveness 20/20, kernel-closure 1/1, guard-dispatch + two pins + parallel-work 132/132, five dispatch-record pins 83/83, architecture-boundary-check 56/56, module-inventory + guard-split-contract + guard-maintenance-window (lib) + kernel-closure-masks 43/43, guard-maintenance-window (script) + architecture-fitness + architecture-design 129/129, suite registration complete (1237 registered). The full Verify run and Critic review were not made.
