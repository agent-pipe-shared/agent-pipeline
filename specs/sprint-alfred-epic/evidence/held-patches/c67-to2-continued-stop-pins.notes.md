# C67 TO2: a continued child's later stops are finalized (pin cases only)

**Title:** the finalizer handles a stop after a checkpoint and a granted continuation like a first stop (four pin cases, no production change)

## What

Four cases added to `plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs` (78/78 green on 390c4f822 plus this patch), with a `to2Child` helper that appends the coordinator's message and the next hand-back to the child's own transcript, runs the finalizer, records the outcome as the SubagentStop hook's last step does, and reads it with `wait-host-commit` using the previous stop's `nextAfter`:

- NGHF63: checkpoint, continuation, success is finalized exactly like a first stop (one host commit, one receipt, one dispatch record); the waiter given the first stop's `nextAfter` answers committed.
- NGHF64: checkpoint, continuation, second checkpoint is recorded (reservation live, pending directory byte-identical, no stop-failure record, a strictly newer `nextAfter`); a later success still completes.
- NGHF65: after a success, a replayed stop and later stops return NGHF-RECEIPT-EXISTS, commit nothing twice and leave the committed outcome in place.
- NGHF66: checkpoint, continuation, checkpoint through the real SubagentStop hook process leaves a newer outcome record for the waiter.

## Why

Row T38 of `specs/sprint-alfred-epic/plans/c66-toil-sweep.md`, last sub-item ("host accepts a report after a granted continuation"). The briefed cause (the consume-once receipt drops a continued child's later stops) was refuted: every case is green on the unmodified production code. The measured `WHC-NO-STOP-OUTCOME-YET` in the C67 build session came from the coordinator passing the `nextAfter` of the last recorded stop; the T35 child transcript shows no stop after it. Dispatch C67-TO2 was cancelled wrong-premise; the cases are kept as regression pins. The coordinator-facing fix is TO3 (`c67-to3-waiter-names-the-latest-stop`).

## Not changed / not proven

No production file changed. Codex: its SubagentStop branch admits success only and has no checkpoint receipt scan, so the drop cannot occur there; not covered by a case. Not run: Full Verify.

## Order

Apply on 390c4f822; `c67-to3-waiter-names-the-latest-stop` is a delta on this patch. Criterion AC-175; PRD and Spec unchanged.
