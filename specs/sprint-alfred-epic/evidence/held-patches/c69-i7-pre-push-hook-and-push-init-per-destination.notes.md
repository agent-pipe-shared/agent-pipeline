# c69-i7 — the generated pre-push hook and push-init read the approval recorded for the push's own remote and destination (candidate 69, ADR-0077 D2)

Applies AFTER the held patches c69b and c69-i6: the patch is the delta `e4d023370..HEAD` of a clone whose base commit already carries them, and it edits files c69b also edits, so `git apply --check` against a checkout without c69b is expected to fail.
Against the c69b integration clone it passes (`apply --check on scratch/agent-out/c69b-int: exit 0`).
Criterion binding: AC-239 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `lib/pre-push-hook-install-core.mjs` (hook template): the dynamic import takes `withPushApprovalForDestination` instead of `withPrivateCriticalApprovals`, and the general-mode approval check (c) calls `withPushApprovalForDestination(state, projectRoot, remote, remoteRef)` with the push's own remote name and destination ref. The `forCommit` check, the "different destination ref" failure and everything else in the check are unchanged; with no record for that remote and destination the resolver returns what the plain overlay returned, so a third destination (or another remote) stays blocked.
- `scripts/push-init.mjs`: `approvalBoundTo` reads through the same function with its `remote` and `destination` arguments, so a delivery offer agrees with the hook and the in-session guard. Import swapped accordingly (`withPrivateCriticalApprovals` is no longer used there).
- Not changed: `critical-action-authorization.mjs`, `approve-push`, the private store layout, the consumption ledger, the checkpoint lane of the hook (it already uses `checkCheckpointPushApproval`).

## Cases

Suite `plugins/pipeline-core/scripts/pre-push-hook-install.test.mjs`, 51 -> 52 tests: new id `C69-I7-1` (private store holds A then B for one commit; push to A and to B pass the approval check, a push to a third destination is blocked with the "different destination ref" failure, a push to A through another remote name is blocked).
Suite `plugins/pipeline-core/scripts/push-init.test.mjs`, 55 -> 56 tests: new id `C69-I7` (main approved, then another destination; `drivePushInit` for main still returns `deliver-verified-candidate`; a third destination does not).
Both suites got an import of `writeCriticalApproval` (test-only). The Elephant registers the case-completion rows.

RED against the original code, before any production edit: `C69-I7-1` failed on the missing-behaviour assertion (`push approval is bound to a different destination ref ("refs/heads/feat/b") than this push (refs/heads/feat/a)`, exit 1 instead of 0); `C69-I7` failed with `precondition-unmet` where `deliver-verified-candidate` was expected.
GREEN after: pre-push-hook-install.test.mjs 52/52, push-init.test.mjs 56/56.

## Checks (clone, one suite at a time)

- pre-push-hook-install.test.mjs 52/52, exit 0; push-init.test.mjs 56/56, exit 0.
- critical-action-authorization.test.mjs (file-level `tests 1 / pass 1`) exit 0; guard-maintenance-window-kernel-closure.test.mjs (`tests 1 / pass 1`) exit 0. No pinned hook snapshot or kernel-closure value moved.
- `.check.test.mjs`: patch exists and touches only the four briefed files.

## Not proven / findings for the Elephant

- `lib/pins/auto-install-pre-push-hook-with-the-plugin.test.mjs` is RED with 2 of 6 (`pre-push installed` false in the two REAL install cases). It fails identically in the c69b integration clone WITHOUT this patch (same two cases), so it is not caused by this change; the cause was not investigated (the install seems not to complete in the private-TMPDIR runner environment).
- No full Verify run; the hook was exercised only through the new case and the existing suites, not in an installed consumer repository.
- The case lists the hook's remote-name behaviour only for a record-less remote; a record for the same destination on another remote is selected by name, as the resolver does.
