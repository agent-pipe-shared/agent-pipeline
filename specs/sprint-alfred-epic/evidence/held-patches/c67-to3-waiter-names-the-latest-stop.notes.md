# c67 TO3 — the waiter's still-waiting answer names the dispatch's latest recorded stop (candidate 67, toil sweep T38, last part)

Edits `plugins/pipeline-core/scripts/wait-host-commit.mjs` and `plugins/pipeline-core/scripts/wait-host-commit.test.mjs` only. Criterion binding: AC-175 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

**Required order.** The patch is the delta `5ebcb835ff45c66b7a6941d93125011f32bd84df..HEAD` of the slice clone `scratch/agent-out/c67-to3`, whose base contains the TO2 pin commit `5ebcb835f` (four finalizer cases NGHF63-NGHF66, tests only), which the coordinator lands as its own held patch. Apply that first, then this one. Against the real checkout alone it does not apply (expected); against the clone `scratch/agent-out/c67-to2` `git apply --check` exits 0.

## What it adds

In the still-waiting branch the waiter reads the dispatch's latest stop outcome ignoring `--after` (the existing `readNativeGoldfishStopOutcome` called with the epoch as `after`; the reader is unchanged). When a record exists the answer gains `latestStop: {code, status, observedAt, nextAfter, commit}` (`commit` only when recorded) and one closing sentence:

- checkpoint-recorded: names the checkpoint time, says no stop has followed it, and that a continuation does not start a turn on its own;
- authored-commit-recorded: names the commit and time, says a later stop is never committed twice, points to `goldfish-host-commit-recover.mjs` or a successor;
- any other status: names its code and observedAt only.

Without any record of this dispatch the answer keeps the same keys in the same order and the same message (pinned by key order plus message start and end; exact equality is pinned by the existing "host still records as running" case). Exit code, status and wait time are unchanged. Clone commit: `b3f868ea8`.

## Why

TO2 showed the finalizer never drops a stop after a granted continuation; the measured `WHC-NO-STOP-OUTCOME-YET` came from a coordinator passing the `nextAfter` of the LAST recorded stop. The still-waiting answer said nothing about the record the filter hid, so "no new stop" and "a stop was dropped" read alike.

## Tests

Four new cases in `wait-host-commit.test.mjs` (`C67 TO3`): (a) checkpoint, (b) committed, (c) other code, and no record (or only another dispatch's) with unchanged key order and message start and end.

RED against the original code: `tests 25 / pass 22 / fail 3 / exit 1` (a, b, c: `latestStop` undefined; the no-record case passes by construction). GREEN after the change: `wait-host-commit.test.mjs` `tests 25 / pass 25 / fail 0 / exit 0` (the existing 21 plus 4). No existing case changed.

## Not changed / not proven

- The finalizer, the stop-outcome record format and the hook are untouched.
- The `stalled` answer does not carry `latestStop`.
- The patch was not applied to the real checkout (it depends on the TO2 patch).
- A record with a null `code` or `status` (the writer stores null when missing) is passed through into `latestStop` and sentence (c) would print "null"; left as is.
- A record written between the filtered and the unfiltered read would be described as "before --after" although it is not; a tiny window, not tested.
