# c74 w2-a — a lock that cannot be created names its cause, and the native publish keeps its second entry only for an instant

Applies AFTER the c73b-int head `169f326e5` (candidate 73b): the patch is the delta `169f326e5..HEAD` on the same files and does not apply to a checkout without it. Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `session-authority-registry-part-1.mjs` (`acquireRegistryLock`, POSIX): a create error other than `EEXIST` (EROFS, EACCES, EPERM, ...) is no longer `SDC-LOCK-HELD`. It is `SDC-AUTHORITY-UNAVAILABLE` (the code family the callers already route on) with reason `registry-lock-create-failed: <code> (no lock is held; ...)`, which names the real cause, says that no lock is held and that waiting or healing does not help. `EEXIST` still takes the wait / dead-owner-retire / `SDC-LOCK-HELD` path, with the unchanged reason `registry-lock-held`. The `retired`/`races` exhaustion stays `SDC-LOCK-HELD`.
- `native-goldfish-host-state-part-1.mjs` (`writeExclusive`): the temporary directory entry is unlinked right after the successful `linkSync`, not only in `finally` after the full readback. The `finally` unlink stays for the failure path; every readback check is kept. The final file therefore has `nlink` 1 during the readback, so a parallel reader's private-ownership check no longer sees a second entry. The C73b bounded re-read at the reader is kept.

## Checks (in the slice clone)

- `session-authority-lock-wait.test.mjs`: 11 of 11 pass, including new `C74-W2A-EROFS`, `-EACCES`, `-EPERM` (create refused: typed reason, no lock created) and `C74-W2A-EEXIST` (stays `SDC-LOCK-HELD` / `registry-lock-held`). RED before the edit (the three create cases).
- `native-goldfish-host-parallel-stops.test.mjs`: 8 of 8 pass, including new `NGPS6` (link count of the final file is 1 at the start of the readback). RED before the edit (`nlink` 2). `NGPS6` is added to the suite's case-completion augmentation row.
- The held-patch check file of this slice.

## Not changed / not proven

- The create failures are simulated by replacing `openSync` for the lock path; no real read-only file system was used. Windows lock creation is unchanged.
- The refusal carries no `repair` command; the reason text names the cause only.
- `NGPS6` observes the link count through replaced `fs` functions at the readback; it does not run a concurrent reader (NGPS5 covers that path).
- The full Verify and the Critic round were not made.
