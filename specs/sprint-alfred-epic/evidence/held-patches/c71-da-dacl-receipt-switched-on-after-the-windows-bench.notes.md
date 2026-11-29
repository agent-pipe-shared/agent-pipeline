# c71-da — the DACL verdict receipt is switched on after the Windows ctime bench (ADR-0127 Decision 3)

Delta `afc8adeb71854cad87d30d9941250956a43b264a..HEAD` of the slice clone (two commits, the second refining the Windows case VR30 and the controls of VR29). It applies only on top of candidate 70, every C71 slice through S3 and R4 and the Elephant fixes up to c71-int `afc8adeb` (in that order); it does not apply to the bare repository HEAD (`apply --check` against the chain integration clone: exit 0; against the real repository: exit 1, expected). Binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

- `plugins/pipeline-core/lib/windows-private-state.mjs`: `DACL_RECEIPT_ENABLED` is now `true`. The comment quotes the measured premise: the PO ran `node scripts/receipt-ctime-bench.mjs` on native Windows (Node 26, elevated shell) on 2026-11-29: 10 measured, 0 UNCHANGED, 0 NOT-RUN; for a file and a directory each, an ACL grant (Everyone, read), an ACL removal (Everyone), an owner change (Administrators), an inherited ACE added at the parent and an inherited ACE removed at the parent all MOVED `ctimeNs`. The call sites are untouched (they already pass the constant literally).
- Residual of C71 AB (`hardenWindowsPrivateDirectory` purges the tree's receipts, but outside a recorder-enabled process the purge deletes nothing). Option chosen: the design's ctime binding alone (the third option of the briefing). No new code: the comment at the purge in `hardenWindowsPrivateDirectory` and on `purge` in `verdict-receipt.mjs` now states the argument.
  - Why this option and not the others. An ACL write by the module changes the object's ACL or owner (and, for a directory, propagates inherited ACEs to its children); the bench shows every one of these moves the ctime each entry is bound to, and `lookup` re-reads that ctime with lstat in the process that looks up, whoever wrote the ACL. A leftover entry is therefore a miss in EVERY process. A "last ACL write" marker would have to be written by `hardenWindowsPrivateDirectory`, i.e. a filesystem write in a module that read-only scripts reach (VR25/VR27 and GST33 forbid it); routing the ACL-writing callers through the recorder would put the write path into the observers' import closure, which is the very thing C71 AB removed. Both alternatives add a second mechanism that can drift from the first; the ctime binding is the one the design already relies on for every foreign ACL change.
  - The purge stays as a disk-hygiene step in a recorder process; it is no longer described as a safety mechanism.
- `plugins/pipeline-core/lib/verdict-receipt.test.mjs` (existing suite, plain `node:test`, no case-completion registry): VR18 and three new cases. Test-only otherwise.

## Cases (suite `verdict-receipt.test.mjs`: 27 -> 30 tests; new ids VR28, VR29, VR30; VR18 replaced)

- VR18 (replaced, justified): it asserted `DACL_RECEIPT_ENABLED === false` and that a planted receipt is ignored. That premise is exactly what the briefed change reverses, so the case now pins the opposite and keeps the same shape: with the constant on, a recorded receipt answers `observeWindowsPrivatePath` for an object that was never observed natively in the process (the memo is empty, so only the receipt can answer), and so does the second identical observation. The recording is made after the racy window at the real time (the old case recorded 60 s in the future, which the observation's own clock could never honour; the old negative therefore passed for a reason that did not test the receipt). No other assertion was weakened; VR19 to VR21 are unchanged and green.
- VR28 (cross-platform): a moved ctime is a miss, a real one (chmod; the Linux stand-in for "something moved the ctime") and an injected one (the stored ctime off by one nanosecond); the stale entry is deleted; the observation no longer answers from it.
- VR29 (cross-platform): the residual. Entry recorded for a directory of the tree; recorder removed (a non-hook process); control: the entry is a hit; `hardenWindowsPrivateDirectory` runs (on Windows a real ACL write, off Windows it returns unavailable and writes nothing); asserts the entry file is still on disk (the purge deleted nothing, i.e. the residual is real) and that the lookup nevertheless misses after a ctime-moving change; on Windows it additionally asserts that the real hardening moved the directory's ctime. The recorder is switched on again in `finally`.
- VR30 (Windows only, skipped elsewhere): real flow. Harden the fixture tree root, then a directory below it (the verdict of a path below the root first judges the root, which in a temp folder inherits foreign ACEs); after the 2 s racy window drop the memo with one `fresh: true` observation (the hardener's own re-assessment memoized the object inside the window and the memo key has no ctime), observe natively (recorded), grant Everyone through the fixed `icacls`, then `observeWindowsPrivatePath(path, { fresh: true })` sees the foreign ACE natively and the stored entry misses; the next ordinary observation re-observes natively and also reports insecure. A premise the host cannot build (hardening or icacls failing) is a typed skip.

Command the PO runs on Windows to execute the Windows-only cases (after the chain is applied): `node --test plugins/pipeline-core/lib/verdict-receipt.test.mjs` (VR30, and the Windows branch of VR29, run only there).

## RED (test-first)

Written from the briefing before any production edit and run against the original code (constant `false`), in the clone, `node scratch/agent-out/test-in.mjs scratch/agent-out/c71-da plugins/pipeline-core/lib/verdict-receipt.test.mjs`: 30 tests, 26 pass, 3 fail, 1 skipped (VR30), exit 1. Failures: VR18, VR28 and VR29, each `AssertionError: Expected values to be strictly equal: actual: false, expected: true` (VR18 at `DACL_RECEIPT_ENABLED === true`, VR28 and VR29 at the first `rememberSecureObservation(..., DACL_RECEIPT_ENABLED, ...)` returning false): missing-behaviour assertions, not harness errors. GREEN after the constant flip: same command, 30 tests, 29 pass, 0 fail, 1 skipped, exit 0.

## GREEN (clone, final state, Linux; each as `node scratch/agent-out/test-in.mjs scratch/agent-out/c71-da <suite>`)

- `verdict-receipt.test.mjs`: 30 tests, 29 pass, 0 fail, 1 skipped (VR30).
- `windows-private-state.test.mjs`: 24 tests, 20 pass, 0 fail, 4 skipped (Windows-only).
- `hooks/guard-gate-strength.test.mjs` (GST33 included): 1 test, 1 pass.
- `governance-scope.test.mjs`: 29 pass. `installed-plugin-attestation.test.mjs`: 10 pass.
- `hooks/pretool-dispatch.parity.test.mjs`: 78 pass. `guard-maintenance-window-kernel-closure.test.mjs`: 1 pass.
- `c71-da-...check.test.mjs` (real repository): 2 pass.

## Not changed

- `verdict-receipt-record.mjs` (no edit needed), `governance-scope.mjs`, `installed-plugin-attestation.mjs`, guards, hooks, `hooks.json`, `verify-suites.json`, ADR-0127, `docs/state.md`, the `receipt-ctime-bench.mjs` script, `windows-private-state.test.mjs` (no new case there; the cases live in the existing receipt suite next to VR18 to VR21, so no case-completion row changes).
- Follow-up outside the write scope (protected, TP-13): the `invariantPinned` text of the `verdict-receipt-tests` row in `harness/verify-suites.json` still says "the DACL variant stays off until measured"; it should say the DACL variant is on since the 2026-11-29 bench. The architecture map rows and the product capability inventory mention the module but no case count.
- The `fresh: true` bypass is unchanged; it now has a Windows case (VR30).
- Prefetch cost: with the receipt on, a prefetch of a private tree records one file per secure object. The C71 V notes asked for that cost to be measured before enabling; it was not measured here (needs Windows).

## Not proven

- Nothing ran on Windows: VR30 and the Windows branch of VR29 are unexecuted and written from the bench result and the existing Windows cases; in particular that `hardenWindowsPrivateDirectory` of a not-yet-hardened directory moves its ctime is the bench's "ACL change MOVED" premise applied, not observed here. A hardening that rewrites an identical ACL may not move ctime; then the observation it left is also unchanged, which is not a stale verdict.
- A directory's ctime also moves when an entry is added to it, so a receipt of a directory is missed more often than that of a file (fail-closed, a hit-rate matter only).
- No full Verify, no Critic review, no PO acceptance. Apply order: candidate 70, every C71 slice through S3 and R4, the Elephant fixes up to c71-int `afc8adeb`, then this patch.
