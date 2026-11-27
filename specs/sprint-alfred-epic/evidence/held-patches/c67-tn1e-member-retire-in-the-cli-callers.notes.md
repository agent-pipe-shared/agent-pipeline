# c67 TN1E — the cancel route's member retire moves from the kernel file `native-goldfish-host-state-part-3.mjs` to its two CLI callers (candidate 67, toil T37)

Edits `plugins/pipeline-core/lib/native-goldfish-host-state-part-3.mjs`, `scripts/slice-queue.mjs`, `scripts/session-authority-repair.mjs` and the test `lib/native-goldfish-host-state.test.mjs` only (`scripts/slice-queue.test.mjs` is unchanged). Criterion binding: AC-175 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

**Apply order.** The patch is `git diff --binary c5521f910..HEAD` of the slice clone, a delta on the held patches `c67-tn2-settled-members-and-records-retire` and `c67-tn1b-terminal-routes-retire-the-member`: apply TN2, then TN1B, then this one (`git apply --check` exit 0 on the TN1B clone, printed by the saver). It does NOT apply to a repository that lacks them, and the check file does not try (it reads the patch with `git apply --numstat` only).

## Why

TN1B made the kernel file `lib/native-goldfish-host-state-part-3.mjs` (a registered kernel path) import `./routine-repair.mjs`, which is deliberately not a kernel path. Measured on the applied C67 tree, `guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 rose from 3 violations to 6. With this change it reports exactly its 3 base violations again (`register-feature-package -> commit-pipeline-owned`, `critic-route-assurance -> codex-critic-launch-route`, `commit-pipeline-owned -> running-goldfish-scope`).

## What changes

- **`cancelUnstartedGovernedItemSlice` (part-3)** no longer imports `routine-repair.mjs` and retires nothing. A cancelled result carries `settledDispatches`, the array of native dispatch ids whose reservation the cancel settled (also the re-created orphan row), taken from the same dispatch-id set TN1B built. It is absent on a refused cancel and when no native pending state named the slice (an AGY reservation adds no id). The in-process owner-forget TN1B added is removed: with nothing moved aside in this process it has no case left to serve (NGHS37 and NGHS37K, which cancel and then dispatch again in one process, are green without it). `nativeAuthorityOwner` stays imported; the scope-amend code still uses it.
- **`slice-queue.mjs cancel`** (`verbCancel`, governed item queue): after a successful cancel it calls `retireDispatchMember` (from `../lib/routine-repair.mjs`) once per settled id, best effort, and prints `memberRetire` (the first outcome that is not `retired`, else the first). The cancel stands whatever the retire answers.
- **`session-authority-repair.mjs take-over`**: every slice is cancelled first; only then are the settled ids of each cancelled row retired, and the outcome is attached to that `cancelled[]` row as `memberRetire`, before `take-over.json` is written (so the retained record carries it as before). No retire runs between two cancels of the one process.

## Tests

Written first, RED against the unchanged code (clone, before the first production edit): `native-goldfish-host-state.test.mjs` `tests 97 / pass 95 / fail 2`: NGHS36TN1 (adapted: the cancel now goes through the real `slice-queue.mjs` process; the CLI printed no `memberRetire`) and the new NGHS36TN1E (the lib named no `settledDispatches` and had already released the member).

Cases: NGHS36TN1 (`slice-queue cancel` without `--started` is refused and retires nothing; `cancel --started` of LEFT prints `memberRetire.status` `retired`, releases exactly LEFT's member, RIGHT stays armed; LEFT's pending state is retained in a `-settled-pending` aside and gone from the live namespace; a repeat through the verb is `nothing-to-retire`; the selector retires RIGHT alone) with its on-disk registry assertions unchanged. NGHS36TN1E (the lib cancel returns `settledDispatches` `["LEFT"]`, a refused cancel none, both members stay armed and both pending states stay in the live namespace). SAS26TN1/SAS26TN2 (take-over end to end, `memberRetire` retired, `inFlight` 0) are unchanged. Suite size: `native-goldfish-host-state` goes from 96 to 97 cases (any count pin outside the briefed scope is the coordinator's).

GREEN at clone HEAD `767c36599` (`c5521f910` + this change), each suite run alone: `native-goldfish-host-state` 97/97, `session-authority-repair` 55/55 (unchanged file), `slice-queue` 28/28, `goldfish-host-commit-recover` 20/20; the delivery check 2/2. `guard-maintenance-window-kernel-closure` reports 10 passed, 1 failed: GMWKC01 with exactly its 3 base violations (listed above), so that suite is red at its base state, as it is before TN1B (not made worse: 6 -> 3).

## Not changed / not proven

- No kernel path list, no kernel-closure test, no exemption touched; no dynamic import. `routine-repair.mjs`, `goldfish-host-commit-recover.mjs` and the TN2 verb are unchanged.
- **Deviation named.** TN1B's lib result carried `memberRetire`, but `slice-queue.mjs cancel` built its printed object explicitly and printed none, so the field was not printed there before; it now is (same shape as the take-over row).
- **Not proven by a case:** a take-over of a session with two started slices (the SAS fixture's dispatch helper has one fixed write scope, so two concurrent dispatches collide; a second fixture was out of budget). The code cancels all slices before it retires any, so no retire moves a pending state aside while a later in-process cancel still has to scan them.
- The in-process lib cancel followed by `retire-settled-members` in the SAME long-lived process still meets that process's stale native authority owner (TN2 notes); both callers are one-shot CLIs.
- A caller that uses the lib directly (not through these two CLIs) no longer retires the member; its heal still retires what is left (`retire-settled-members`).
- Not run: the full Verify, the architecture-boundary suite, Windows paths, a live run against a real registry.
