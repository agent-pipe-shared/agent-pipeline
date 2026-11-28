# c69-i6 — the push-time readers resolve the approval recorded for the push's own remote and destination (candidate 69, ADR-0077 D2/D4)

Applies AFTER the held patch c69b: the patch is the delta `e978a9db5..HEAD` of a clone whose base commit already carries c69b, and it edits files c69b also edits, so `git apply --check` against a checkout without c69b is expected to fail.
Against the c69b integration clone it passes (`apply --check on scratch/agent-out/c69b-int: exit 0`).
Criterion binding: AC-239 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `lib/critical-action-authorization.mjs`: new `withPushApprovalForDestination(state, projectDir, remote, destination)`. It returns `withPrivateCriticalApprovals(...)` with `pushApproval.lastApproved` set to the NEWEST valid private push record whose own `remote` and `destination` equal the arguments; when no record names that destination it returns exactly what the plain overlay returns (newest record, or the legacy tracked slot), so a destination without a record of its own is refused as before (D4). It only SELECTS a record; every other check stays in the caller and runs against that one record.
- `authorizeRecordedPush` and `authorizeRecordedChatPush` use it (they re-read the store themselves, so a caller that passes a state already overlaid with the newest record still gets the destination's own record).
- `hooks/guard-push-part-1.mjs` (`attestedMainPublication`: both chat-waiver reads and the signature call), `hooks/guard-push-part-3.mjs` (the general branch route: the `forCommit`/binding check and the external-ledger `proofSha256` read) and `lib/checkpoint-push-approval.mjs` (the checkpoint branch lane, including the audited `proofSha256`) call it with the push's own binding instead of the plain overlay.
- Not changed: `approve-push`, the private store layout, the consumption ledger, no `byDestination` map.

## Cases (suite `plugins/pipeline-core/lib/critical-action-authorization.test.mjs`, 55 -> 65 checks)

New case ids: I6-1 (two approvals, A then B: A and B resolve their own record, C refused, other remote refused), I6-2 (write order reversed), I6-3 (one record behaves as before), I6-4 (legacy tracked record, no private store, as before), I6-5 (B approved for another commit: A's matching commit does not rescue B), I6-6 (a forged older A record is refused although B verifies), I6-7 (chat lane `authorizeRecordedChatPush`), I6-8 (`checkCheckpointPushApproval`), I6-9 (the real `guard-push.mjs` hook spawned in an enrolled repository, general route), I6-10 (`attestedMainPublication`, two remotes approved for main).
RED against the original code (resolver neutralised, cases run without stopping at the first failure): I6-1, I6-2, I6-5, I6-6, I6-7, I6-8, I6-9 failed on the missing-behaviour assertion, for example `A was approved first and B second: A stays usable` (`PUSH-PROOF-BINDING-MISMATCH` instead of `PUSH-PROOF-VERIFIED`) and `CHECKPOINT-APPROVAL-BINDING`; I6-3 and I6-4 are green on both (regression pins by design). I6-10 was written after that run and was not run RED.

## Checks (clone, one suite at a time, each exit 0)

critical-action-authorization.test.mjs 65/65 (direct run); critical-action-authorization-chat.test.mjs 3/3; checkpoint-push-approval.test.mjs; guard-push-checkpoint-approval.test.mjs; guard-push-external-ledger.test.mjs; guard-push.test.mjs; guard-maintenance-window-kernel-closure.test.mjs (the runner prints the file-level `tests 1 / pass 1`). The `.check.test.mjs` (2 of 2) asserts that the patch exists and touches only the briefed files.

## Deviations and findings for the Elephant

- NO new module. The briefing proposed `lib/push-approval-for-destination.mjs`. It was built and then removed: a new static import from `critical-action-authorization.mjs` is a new edge of the guard kernel closure, `guard-maintenance-window-kernel-closure.test.mjs` (GMWKC01) went red (the violation detail was not read; the repair is INFERRED to be an entry in `lib/guard-maintenance-window-kernel-paths-b.mjs`, which names the neighbouring kernel files and is outside the write scope). It also made an import cycle with the owner. The resolver is therefore inside `critical-action-authorization.mjs` (831 -> 863 lines), the module that already owns the store format; the consumers import it from there, which also keeps `checkpoint-push-approval.mjs` at the single import `CPS2` pins. If the PO still wants the separate module, the needed change is that kernel-paths entry plus the `CPS2` pin; whether the architecture map needs a line for the current shape was not checked.
- `critical-action-authorization.test.mjs` was already 1027 lines before this patch and is 1204 now (briefed: add the cases to the existing suite). If a file-length exception list counts it, it needs the new number.
- The patch also lets `critical-action-authorization.test.mjs` import `attestedMainPublication` and `projectStateRelPath` from the hook part and spawn the real `guard-push.mjs`; both are test-only.

## Remaining readers outside the write scope (reported, not changed)

- The generated pre-push hook (`lib/pre-push-hook-install-core.mjs`, about lines 601-607 of its template) does not authorize on its own: it adds a `failures` entry when the newest overlay's record names another destination than the pushed ref. That such an entry blocks the push was INFERRED from the name, not read in the consumer. Where the hook is installed, the end-to-end goal is therefore probably NOT met by this patch: the in-session guard admits a push to A while the pre-push hook may still refuse it when B was approved last. Its checkpoint lane already goes through the fixed `checkCheckpointPushApproval`. Needed change: import `withPushApprovalForDestination` in its dynamic import and call it with the push's remote and ref in place of `withPrivateCriticalApprovals(state, projectRoot)`; the kernel-closure declaration of that entry and any installed-hook snapshot pins follow it.
- `scripts/push-init.mjs` (about line 370) reads the newest overlay for its own approval check; its context was not read (INFERRED not to be a push-time authorization) and it was left alone.

## ADR-0077 D5 (`foldPendingPushApprovalWrite`, `scripts/push-prepare.mjs`)

Does not matter any more under the private store, so it was not touched. Its own header says LEGACY ONLY: `approve-push` no longer writes `pushApproval.lastApproved` into the tracked state, so a new record never carries `pendingAuditWrite`, and the fold only ever sees the single tracked legacy slot, where "which record" is not ambiguous. The multi-entry hazard D5 named (a second pending entry stuck `true`) cannot arise from the store. Its sibling read at about line 551 (`approval-outstanding`) also reads the tracked slot only.

## Not proven

- No full Verify run; no run of the generated pre-push hook in an installed repository.
- Housekeeping from D3 (an approved-but-never-pushed record has no `clear-push`) is untouched: with this change an old unconsumed record for a destination stays resolvable until HEAD moves past its `forCommit`, as D3 describes.
- Which record wins when two private records exist for the SAME destination: the newest (file name order = approval time). A newer record for another commit therefore shadows an older one for the same destination, exactly as the single slot did.
