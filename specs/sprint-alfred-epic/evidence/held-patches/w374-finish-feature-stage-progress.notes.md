# w374 - finish-feature writes one stderr line per stage, so a one-shot close is no longer silent (candidate 33, slice C33-GFS4, analysis section D row S5)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

`plugins/pipeline-core/scripts/finish-feature.mjs` gains one module-level helper, `withStageProgress(inner)` (with the constant
`PROCESS_STARTED_AT`), placed directly above `command()`. It wraps a runner: before each call whose executable is not `git` it writes ONE
line to stderr, `finish-feature: stage <script> [<verb>] started, <n> s elapsed`, and then calls the wrapped runner unchanged and returns its
result unchanged. `<script>` is the base name of `argv[0]` (for example `verify-evidence-producer.mjs`), `<verb>` is `argv[1]` only when it is
a plain lowercase word (`inspect`, `plan-start`, `feature-package-plan`; never a flag, path or digest), `<n>` is the rounded seconds since the
module loaded, which for the CLI is the start of the run.

Two wrap sites, so a call is wrapped exactly once:

- `oneShotClose`: `const runner = withStageProgress(deps.runCommand ?? <spawnSync runner>)`. It hands this runner to `finishFeature` as
  `deps.runCommand`, so the close stage inside the one-shot is covered by the same wrapper.
- `finishFeature`: `deps.runCommand ?? withStageProgress(<spawnSync runner>)` - only the default runner is wrapped, which covers the
  explicit-input second CLI form; an injected (or already wrapped) runner is used as it is.

The quick `git` reads and writes (status, rev-parse, add, commit, reset, ls-files) are no stage and print nothing.

## Why

Greenfield blocker 7 (analysis `specs/sprint-alfred-epic/plans/c33/greenfield-blockers-analysis-2026-11-20.md`, section A row 7 and section D
row S5): every stage runs through `spawnSync` with no timeout and the process prints exactly one JSON line at the very end, so a one-shot
close in a background shell printed nothing for its whole length (once more than 30 minutes). A line before each stage tells the person
watching which stage is running and for how long the run has been going.

## Not changed

stdout (still exactly one JSON line at the end, `process.stdout.write` untouched), every exit code, every stage and its order, every stop
text and repair; no export name, signature or behaviour; NO timeout (a kill would leave a half stage); no new status, writer, refusal,
mirrored copy or schema; no test was weakened or deleted. A stage line carries no path, digest or secret (the script base name and a
verb that matches `^[a-z][a-z0-9-]*$`). Nothing on the kernel list, architecture, project or harness paths was touched; the file is not
protected.

The stage name is the script plus its verb, which is the identity a runner call has; the in-process stage names the one-shot pushes into
`stages` (for example `verify-candidate`) are not available at the runner call and were not added (that would have meant a new parameter
on about twenty call sites).

## Tests (added to the existing registered suite `plugins/pipeline-core/scripts/finish-feature.test.mjs`; no new test file)

Two new cases after case P3, both RED at the base (before the production edit) and GREEN after:

1. `C33-GFS4: the one-shot writes one stage line on stderr before each node stage; the result and the stages are unchanged` - runs
   `oneShotClose` on the existing `oneShotFixture()` with `process.stderr.write` captured: at least two lines, each newline terminated and of
   the exact shape, `verify-evidence-producer.mjs` and a `close-coordinator.mjs` stage named, no `git` stage, elapsed seconds never going
   backwards, no `/`, `\` or 32-hex run in a line; the result is still `pipeline.one-shot-close.v1` with status `commit-required`.
2. `C33-GFS4: the CLI keeps stdout as exactly one JSON line and the exit code while the stage lines go to stderr` - runs the real CLI
   (`--one-shot`, real `spawnSync` of the real scripts) on the same fixture, which stops at the real candidate Verify: stdout is exactly one
   JSON line that round-trips, the exit code is 2 for a stop, stderr holds at least one stage line of the exact shape, and no stage line is on
   stdout.

No existing assertion was restated (no QG-04 restatement): no existing case pinned the stderr text of the stages.

## Proof (clone `scratch/agent-out/w374/clone`, base 1b2d5e31a, one suite at a time with `scratch/agent-out/test-in.mjs`)

- `scripts/finish-feature.test.mjs` at the base plus the two new cases: 113 tests, 110 pass, 3 fail (P3 known-red, and the two new cases RED).
  After the change: 113 tests, 112 pass, 1 fail - the failing one is case P3, which also fails at the base with the identical printed
  message (`actual: true, expected: false`, a strict-equal assertion of that case; known, not touched, not analysed further).
- `lib/guard-maintenance-window-kernel-closure.test.mjs` run directly with `node --test` in the clone: GMWKC01 reports 8 violations, equal
  to the 8 base violations (`native-goldfish-host-state.mjs` to `routine-repair.mjs`, `po-human-approval.mjs` to
  `critical-action-approval-card.mjs` and `human-command-render.mjs`, `push-prepare.mjs` to `human-command-render.mjs`,
  `toolchain-preflight.mjs` to the osv-scanner and semgrep adapters, the `routine-repair.mjs` spawn edge, `semgrep.mjs` to
  `security-scanner-diagnostics.mjs`), none in a file of this patch; the other ten cases pass.
- The check test of this patch (`w374-finish-feature-stage-progress.check.test.mjs`, 3 cases: patch exists and is non-empty; `git apply
  --check` on the repository root exits 0; only `finish-feature.mjs` and `finish-feature.test.mjs` are touched): 3/3 pass against the real
  checkout.
- stderr consumers of finish-feature, found by `rg` over the plugin and harness (`oneShotClose`/`finishFeature` importers and
  `finish-feature.mjs` spawners), each run one at a time in the clone, all green:
  `scripts/close-path-e2e.test.mjs` 9/9 (spawns the real CLI on three runner identities; reads its stderr only in failure messages);
  `scripts/close-coordinator-audit-lifecycle.test.mjs` 19/19 (calls `finishFeature` in process with the real runner and spawns the CLI,
  comparing only stdout JSON and exit codes); `scripts/close-coordinator.test.mjs` 59/59 (names the script only in guard-text cases).
- No double wrapping: `oneShotClose` re-enters itself (result-bootstrap and package-correction-round paths) with `{ ...deps, ... }`, which
  never carries the wrapped runner, so each call creates and wraps its own runner once; `finishFeature` receives the already wrapped runner
  as `deps.runCommand` and does not wrap it again.

## Not proven / open

- Case P3 of the finish-feature suite is red at the base and after the change (known); it is not fixed here.
- A re-entry fixture (result bootstrap, package correction round) was not added; the single-wrap claim above is read from the code, not
  asserted by a case.
- Not run: `scripts/cli-help.test.mjs`,
  `scripts/runner-capabilities.test.mjs`, `scripts/generate-runbook.test.mjs`, `lib/audit-bundle.test.mjs`, the two `lib/pins/*` suites that
  name finish-feature (they name it in text or call it with an injected runner; none compares its stderr), and the importers of the script's
  exports. The Coordinator runs the full set.
- The elapsed seconds count from module load, so in a long-lived importer (a test process) they are relative to that process; the CLI
  starts the clock at the start of the run.
- Verify, Critic review and PO acceptance are not run.
