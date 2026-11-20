# w431 - the recovery landing refuses while another write Goldfish runs, and the wait and checkpoint messages name the landing steps (candidate 33, slice C33-FR1, friction rows T17 and T23)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Source rows:
`specs/sprint-alfred-epic/plans/c33/po-topics.md` T17 (1), (2), (5) and T23 (2), (3).

## What

Two scripts and their two existing suites; no lib file, no new schema, status value, writer or mirrored copy.

1. `plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs`, `plan` (and so `apply`, which calls it): a recovery is a commit and moves
   HEAD, and a write Goldfish that still runs then fails its own host commit with `native-concurrent-unowned-head`. When the plan would make a
   commit (`landed === null`, so an already-recovered or record-only run is never refused) and another dispatch runs, it refuses with the typed
   code `GHCR-OTHER-GOLDFISH-RUNNING`. The message names the ids, the failing code and the rule; `next` names the exact wait command
   (`hostCommitWaitCommand`, one per running id) and the exact `plan` command to run again, and states that a pending state no stop ever ends
   leaves the reading after six hours. The reader is the existing one, `runningGoldfishDispatches` in `lib/running-goldfish-scope.mjs` (the commit
   guard's reader; already imported by this script for `scopesTouch`). New helper `otherRunningDispatches` only excludes the dispatch being landed
   and children whose latest stop outcome is a budget checkpoint (see "Needs PO decision").
2. `plugins/pipeline-core/scripts/wait-host-commit.mjs`, the `still-waiting` answer: the original sentence stays first and unchanged. When the host's
   pending state records no running dispatch under the id (the same reader), the message adds that this reading is read-only and fails open, and
   prints the three landing steps in order with their exact commands: `goldfish-host-commit-recover.mjs plan`, `... apply ... --expect-sha256
   <planSha256 printed by plan>`, `routine-repair.mjs run heal --no-goldfish-running --root ... --reason "<why>"` (only when no Goldfish runs). A
   dispatch still recorded as running gets the original sentence byte for byte and no landing steps. Function `landingSteps` (new, shared by items 2
   and 3), `waitForHostCommit`.
3. The same file, `fromOutcome`, the checkpoint message: the four routes, `nextAfter` and the budget model are unchanged (a checkpoint is raised
   exactly when it was); after the routes it adds "Landing a complete result, in this order: (1) plan, (2) apply, (3) heal" with the same
   `landingSteps`, and says apply refuses with `GHCR-OTHER-GOLDFISH-RUNNING` while another write dispatch runs.

## Why

T17 (1) and T23 (3): a recovery landing between two dispatches broke the second one's host commit (once in the build wave, repeatedly for the
peer). T17 (5): `wait-host-commit` answered "still-waiting" for an ended child without printing the recovery. T17 (2), T23 (2): after a checkpoint
the next steps are always the same three and were rediscovered each time.

## Test-first (QG-04/QG-07)

Cases added to the two existing registered suites (no assertion changed or removed; the added import lines are the only edits to existing lines):

- `goldfish-host-commit-recover.test.mjs` (4 cases): refusal while a sibling runs (plan and apply, code, rule, wait command, no commit, no message
  file); a plan that was ready is refused at apply with its valid digest once a sibling started; the refusal ends when the sibling stops, and the
  finished recovery stays the idempotent `already-recovered` answer when another dispatch starts afterwards; non-blockers (dispatch record,
  budget checkpoint, own pending state, older than six hours, antigravity runner).
- `wait-host-commit.test.mjs` (3 cases): ended child names the three commands in order; a child recorded as running keeps the original sentence
  byte for byte; the checkpoint lists the landing steps in order with the placeholders and keeps the routes and `nextAfter`.

RED against the unchanged code before the first production edit: recover suite 2 failing of 17 (the third new case is a no-regression guard and
passes on the base); wait suite 3 failing of 11. GREEN after: recover 18/18, wait 11/11. One case was changed after the first run: the
second wait case first asserted landing steps also for a child recorded as running; item 2 of the slice scopes the text to a child that has
ended, and an existing output stays byte-identical otherwise, so it now asserts the original sentence for that branch (justification tied to
the slice's item 2 and its "no change of an unnamed behaviour" rule).

## Journey coverage (AC-108 landing route)

Covered: first action refused while a sibling runs; second action after the sibling stopped lands; third action after another dispatch started
answers `already-recovered`; plan ready then sibling starts then apply refuses with the valid digest. Not covered: a child continued after a checkpoint
(see below); a Windows root path.

## Needs PO decision (not built)

1. A child that was continued after a budget checkpoint looks identical to a parked one on disk: the checkpoint outcome record stays and a
   continued child gets no new record (`lib/native-goldfish-host-finalizer.mjs`, the checkpoint branch writes only the stop outcome). The commit
   guard's reader (`runningGoldfishDispatches`) counts checkpointed dispatches as running; this refusal does not, because counting them lets two parked
   siblings block each other for six hours (the situation T23 (2) describes: several slices ending in a checkpoint although complete). So a
   recovery can still move HEAD under a child that was continued with SendMessage. Recommendation: a "continued" marker written when a checkpointed
   child is resumed (a new private record, so a PO-level schema decision), then count only continued children.
2. No escape for a sibling that died without any stop record other than the six-hour age-out of the reader. An escape flag on the recover verb
   (for example `--no-goldfish-running`, the assertion `heal` already takes) would not be runnable: the shell guard admits only the exact flag set of
   `sanctionedHostCommitRecoverArgs` in `lib/guard/command-catalogue.mjs`, which is outside this slice. Recommendation: add the flag and its guard
   admission together in one slice, with the existing assertion wording.

## Not changed

The checkpoint decision, the budget model, `readNativeGoldfishStopOutcome`, `runningGoldfishDispatches`, the commit guard, the `stop-failed`
and `committed` messages, `routine-repair`, the guard catalogue, every kernel and architecture file, `heal`'s deferral. The reader's semantics
(fails open to "no running dispatch"; ignores the antigravity runner; drops a dispatch once its dispatch record exists) are inherited, which is why the
wait message states its reading as read-only rather than as proof.

## Kernel list entries needed

None. No lib file was added. The scripts import existing lib files: `wait-host-commit.mjs` now also `lib/running-goldfish-scope.mjs`;
`goldfish-host-commit-recover.mjs` now also `lib/native-goldfish-stop-outcome.mjs`. `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`
reports 1/1 green (0 violations) in the clone.

## Proof (clone `scratch/agent-out/w431/clone`, base 8f03a650e; one suite at a time with `scratch/agent-out/test-in.mjs`)

Green: `scripts/goldfish-host-commit-recover.test.mjs` 18/18; `scripts/wait-host-commit.test.mjs` 11/11; `scripts/orchestrator-commit-record.test.mjs` 16/16
(drives the recover script through the record route); `scripts/installed-bootstrap-import-closure.test.mjs` 1/1; `lib/git-hook-runtime-snapshot.test.mjs` 8/8;
`lib/guard-maintenance-window-kernel-closure.test.mjs` 1/1. The check of this patch (4 cases) is green against the real HEAD.

Not green: `lib/pins/claude-background-goldfish-is-host-committed-at-subagent-stop.test.mjs` 17 pass, 1 fail (case (i), "a launch with NO
run_in_background key ... host-committed exactly once at the stop": the stop hook answers `NGHF-PENDING-UNAVAILABLE` / `NGHS-PENDING-MISSING`
before the waiter is called). No file of this patch is imported by the stop hook or the finalizer (`rg` for imports of the two scripts finds only
the wait suite), so it is not caused by the patch by import analysis, but it was not run against the unchanged base: treat as unverified.

Suites NOT run: the other importers/mentioners of the two scripts (`lib/native-goldfish-host-finalizer*.test.mjs`,
`lib/native-goldfish-host-commit-execution.test.mjs`, `lib/native-goldfish-host-stop-pair.test.mjs`, `lib/native-goldfish-host-state.test.mjs`,
`scripts/dispatch-briefing.test.mjs`, `lib/pins/happy-path-guide-names-only-existing-scripts.test.mjs`,
`lib/pins/antigravity-native-goldfish-dispatch-needs-consent-and-has-no-parent-binding.test.mjs`); `rg` finds no file that quotes the two changed
`still-waiting` / checkpoint sentences. Verify, Critic review and PO acceptance are not run.

## Not proven / open

- No live run with two real dispatches; the "running" fixture is a pending state in the shape the finalizer writes.
- The patch also carries cases in two existing suites (four files in all). The check test in this directory accepts exactly those four files.
