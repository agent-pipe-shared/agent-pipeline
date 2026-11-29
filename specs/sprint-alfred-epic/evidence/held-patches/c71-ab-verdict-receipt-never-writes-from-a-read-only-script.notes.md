# c71-ab — the verdict receipt is recorded only inside a hook process (candidate 71, fix of C71-V)

Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Order: the patch is a delta on candidate 70, the first C71 slices and ADRs, every C71 slice through C71-T, the ADR-0127 addendum, C71-U, C71-V, C71-W, C71-R2 and C71-X. It applies only after those
(`apply --check` against the integration clone of that chain: exit 0; against the plain repository it does not apply, by design). The check file therefore does not run `git apply`.

## What it does

- `lib/verdict-receipt.mjs` keeps lookup and every identity, expiry, shape and version rule, `captureIdentities`, `receiptDirectory`, and carries no file-system mutation API (not even `unlinkSync` for a stale entry).
  `record` and `purge` stay exported with the same signatures, but they now delegate to a recorder that is a no-op until `setVerdictReceiptRecorder(...)` installs one; the removal of a stale entry goes through the same recorder.
  The three observers (`governance-scope`, `installed-plugin-attestation`, `windows-private-state`) are unchanged: they already import only that module, so they record through the hook only, with unchanged lookup behaviour. `DACL_RECEIPT_ENABLED` stays false.
- New `lib/verdict-receipt-record.mjs` holds the write path with the same rules as before (one file per entry, POSITIVE result only, identity unmoved, racy window, 64 KiB, temp file plus rename, `purge`, stale removal) and
  exports `enableVerdictReceiptRecording()`, which installs it as the recorder. Importing it changes nothing by itself.
- `hooks/pretool-dispatch.mjs` imports it and calls `enableVerdictReceiptRecording()` first in `runFromProcess()`. No read-only script and no lib module on their closure imports the record module.
- Parity suite: `snapshot()` skips exactly `.git/agent-pipeline/verdict-receipt` (comment names ADR-0127 Decision 3); nothing else is masked. New cell `PTD-47`: a cold run, a warm run (a receipt exists, asserted) and a cold-again run
  (receipts removed) give the same exit code, stderr and stdout.
- Kernel registration: `lib/verdict-receipt-record.mjs` added to `lib/guard-maintenance-window-kernel-paths-a.mjs` and to the dispatcher paragraph of `docs/guard-maintenance-window-threat-model.md` (closure check GMWKC01/03 green).

## Test-first (RED before the first production edit, measured in the clone)

- GST33: `FAIL GST33 ... lib/verdict-receipt.mjs calls forbidden write API mkdirSync`.
- PTD-02 (Edit, Write, NotebookEdit) and PTD-03: `AssertionError: lifecycle Edit: state written by the guards` (and the same for the other cells).
- VR25 (new): `AssertionError: verdict-receipt.mjs names write API mkdirSync`.

## GREEN (clone, one suite at a time)

`guard-gate-strength` (GST33 and the whole file; the runner prints one test, pass 1, exit 0; the RED run of the same file was `50 passed, 1 failed`); `pretool-dispatch.parity` 64 of 64; `verdict-receipt` 27 of 27; `governance-scope` 29 of 29;
`windows-private-state` 20 pass, 4 skipped (as reported by the runner), 0 fail; `installed-plugin-attestation` 10 of 10; `guard-maintenance-window-kernel-closure` exit 0 (one aggregate test).

## New cases (the suites' case-completion rows need these ids)

- Suite `verdict-receipt-tests` (`lib/verdict-receipt.test.mjs`): VR25 (the lookup module names no file-system-write API and does not import the write path), VR26 (without a recorder nothing is recorded, removed or purged and lookup still answers; an incomplete recorder is no recorder; switched on again it records and removes an expired entry),
  VR27 (the lookup module and the three observers do not import the write path; the dispatcher switches recording on first). VR01 to VR24 keep their assertions and now get their `record`/`purge` through the switched-on recorder (the file enables recording once at the top).
- Suite `pretool-dispatch-parity-tests` (`hooks/pretool-dispatch.parity.test.mjs`): PTD-47.

## Failure class

Class: a lib module that a read-only shell script reaches pulls in a file-system write. Covered: mkdir, open, write, rename (record), unlink (stale removal in lookup, and `purge`). All three paths now sit behind the recorder; VR25 pins the whole API list GST33 uses (plus `writeSync`) against the lookup module.

## Not changed / not proven

- The Codex and Antigravity adapters and the individual guard tails do not switch recording on (a named follow-up; another dispatch edits the adapters). Until then only the dispatcher hook records; every other process observes natively.
- Without a recorder a stale or malformed entry is not deleted (it stays a miss on every lookup until the dispatcher's next record overwrites it by name) and a `purge` around a DACL write deletes nothing from a non-hook process. Lookups re-read every bound identity, and the DACL receipt stays off, so no verdict depends on that deletion today. To resolve before `DACL_RECEIPT_ENABLED` is ever switched on: the purge around a DACL write must then run in a process that has recording enabled, or the design must state why a stale DACL entry cannot be honoured.
- PTD-47 also asserts the warm run answered from the receipt: the entry bytes are identical before and after it (a miss would drop and re-record the entry with a later observation time).
- `VR_MODULE_UNDER_TEST` still selects the lookup module for a mutation run, but the recorder is installed on the real module instance, so a mutant lookup module would not see recording or removal.
- Not touched (outside the write scope, named for the Coordinator): `architecture/map/pipeline-core-lib.md` lists the receipt test but no entry for the new source file; the inventory and `verify-suites.json` rows for `verdict-receipt-tests` still describe record/lookup/purge in one module (the `invariantPinned` text stays true).
- The full Verify was not run; the PTD-47 cell needs about 2.3 s of waiting for the racy window.
