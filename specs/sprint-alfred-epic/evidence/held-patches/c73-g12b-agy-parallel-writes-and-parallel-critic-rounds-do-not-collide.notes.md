# c73-g12b — parallel Antigravity child writes, parallel critic-round prepares, and the stdin pipe of the delta driver

Applies AFTER the c73-int2 head e2d2cf092 (it is the delta e2d2cf092..HEAD of the slice clone; it does not apply to the real checkout before that; `apply --check` on the c73-int2 clone is exit 0).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- (6) `hooks/antigravity-pretool-guard-core.mjs` + `hooks/antigravity-pretool-guard.mjs`: `withChildRecordLock`. MEASURED first (below): the first `write_file` calls of ONE governed Goldfish child, started together, all reach
  `recordNativeChildWorktree` (lib/agy-native-goldfish.mjs:297-329); each runs the heavy binding path and the losers fail with `AGY-CHILD-WORKTREE-OPERATION-BOUND` (lib/agy-host-observed-store.mjs:481-486: read-then-publish).
  Now exactly one hook process records (exclusive lock file `agent-pipeline/run/agy-child-record-locks/<child>.lock`, taken over after 30 s); a call that finds the recording in progress returns `record-in-progress` at once and says nothing;
  an already recorded child skips the lock. Observation only: no verdict changes, no call waits, a serial child behaves as before.
- (6) new `hooks/antigravity-pretool-guard-parallel.test.mjs` (4 cases; NEEDS REGISTRATION in the Verify suite list by the Coordinator): 8 hook processes at once on one git workspace. The governed-child case is the one that was RED
  (1-2 of 8 calls reported `agy-child-worktree-failed ... AGY-CHILD-WORKTREE-OPERATION-BOUND`; evidence/c73-g12b-parallel-hook-run1.txt, the in-file line `exit 1`; the capture wrapper itself prints exit code 0 because test-in.mjs does not forward the code) and is now green:
  exactly one `recorded`, no `failed`, every call has the verdict of an unrelated call, the record parses.
  The three plain-workspace cases (distinct writes, distinct denied writes of a protected test path, the same denied write 8 times) were green on the unchanged hook. Their serial verdict in this fixture is the readiness refusal
  (the fixture is enrolled but not ready), so they measure the readiness-denial path, not a state-writing guard branch; they pin that parallel and serial verdicts are equal and that every `.json` state file parses.
- (7) `lib/critic-round.mjs`: `writeRoundState` is atomic (temp file + rename; a reader never meets a half-written `round.json`, which was CRR-ROUND-INVALID or, in prepare, a silently fresh packet id). New `acquireRoundLock`: exclusive
  `scratch/critic-briefing/<folder>/round.lock` (pid, label, start); a second holder waits at most 20 s, then CRR-ROUND-BUSY names the running pid, label, age and the wait; a lock is taken over only when its process is gone
  (or it is unreadable for more than 5 s), claimed by rename so two waiters never both delete; a live holder is never evicted.
- (7) `scripts/critic-round-cli.mjs`. MEASURED: every prepare of every range writes the ONE shared request `scratch/session-critic-finalization-request.json` (critic-dispatch-preflight.mjs:529) and then admits it, so two prepares
  at once (different labels or ranges) overwrite each other's request; the round folder differs, the request does not. Now `prepareCriticRound` holds the repository-wide lock `scratch/critic-briefing/prepare-lock/round.lock` for the whole
  preparation (preflight, briefing fill, request write, round state, admission); the second prepare is refused CRR-ROUND-BUSY and writes nothing (it reuses its round's packet id when run again). A lock that cannot be created
  (unwritable root) never blocks. `closeCriticRound` refuses CRR-REQUEST-REPLACED (names the owning packet) when a later prepare of another round replaced the shared request, instead of finalizing against it.
- (8) `scripts/critic-round-cli.mjs` delta driver spawn (~113): `stdio: ["ignore","pipe","pipe"]`; `check-sync-spawn-stdin` was `FAIL ... critic-round-cli.mjs:113 ... baseline 0` and is `pass`.

## CX14 by reading only: how a Codex child's host commit is taken when two stop at once

- Stop entry `lib/native-goldfish-host-finalizer.mjs:734-748` (Codex SubagentStop): `readNativeCodexPending` (`lib/native-goldfish-host-state-part-2.mjs:55-72`) resolves the pending state through the write-once per-(session, agent) binding.
  Its `catch` at :71 turns ANY read error into `NGHS-CODEX-PENDING-MISSING`; the pending read at :70 calls `authenticatedNativePendingState` (:91-99), which enters the session-authority boundary (`withSessionAuthorityBoundary`) inside that `try`.
  A lock held by a sibling's concurrent stop therefore reads as "no pending state": the finalizer maps it to `NGHF-PENDING-UNAVAILABLE` / not-applicable (finalizer :741, record at :740 with the folded cause) and no commit is taken. Candidate for the CX14 "both host commits missing".
- After a good read the commit goes through the shared session-authority boundary (`native-goldfish-host-state.mjs:442-460`: retries only member-drift / domain-membership-race, lock wait bounded by the stop budget), the same path as the Claude parallel stops of G12a.
  Hook entry and message: `hooks/native-goldfish-host.mjs:454-481` (Codex: stderr only).
- Target for G12a: retry the pending read on a lock-held error instead of folding it into MISSING, and keep the cause at :71 so the stop-failure record names it.

## Not changed / not proven

- Not proven: that the host-side hook failures the report saw were these records; the hook timeout under several simultaneous node start-ups was not measured. Out of scope, follow-up: `lib/native-hook-failure-memory.mjs:51` writes with flag `w` (a torn read is ignored by its reader, so no verdict effect);
  `lib/agy-host-observed-store.mjs:478-488` (`publishAgyChildWorktreeRecord`) stays read-then-publish for any other caller; the override records of `lib/human-guard-override.mjs` were not audited. `lib/guard/*` untouched.
- The shared request file itself stays one fixed path (critic-dispatch-preflight.mjs:529, out of scope): rounds must still be prepared and closed one after another; the new lock and the close refusal make a violation typed instead of corrupt.
  A per-folder request path is the real follow-up. Two prepares at once through the real preflight were not run as separate processes: the lock and both refusals are proven with the real file system and a stub host; the atomic write with a three-process hammer.
- On Windows a rename onto a file another process has open can fail with EPERM; the round state write then throws as a plain write failure would. Not measured.
- Full Verify was not run.
