# c73-g13 — a close stop before the acceptance leaves no half-written package record, and dismissals aggregate per rule and file (AG4)

Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Order: this patch is a delta on the c73-int2 head `e2d2cf092`
(it edits `security-triage-receipt.mjs`, `finish-feature.mjs` and their tests, which that head already changed), so apply c73-int2 head `e2d2cf092` first, then this patch.
It does not apply to the repository root alone (`git apply --check` against the root fails by design; against the c73-int2 clone it exits 0).

## What it does

Measured on the Antigravity greenfield run of 2026-11-30: eleven accepted semgrep DOM-sink dismissals hit the cap of 8, and the close left `specs/<feature>/lifecycle.json` on `completed`, uncommitted, so the next
native Goldfish dispatch was refused as `AGY-NATIVE-WORKTREE-UNCOMMITTED` (a human-guard override plus a correction wave). Measured order of writes: the candidate Verify stages (register the evidence, the package moves to
`verifying` then `completed`) run BEFORE the pending-triage stop (`ONESHOT-SECURITY-TRIAGE-PENDING`), and the rerun's `ONESHOT-TRIAGE-RECEIPTS-OVERFLOW` check comes BEFORE the rerun's own discard of the earlier call's
leftovers. The overflow check itself writes nothing; the tracked change was the earlier call's.

1. Atomic stop (`finish-feature-support.mjs` `restoreBeforeAcceptanceStop`, one shadowing `stopResult` in `finish-feature.mjs`). A stop at the stages `security-triage`, `register-verify-evidence`, `feature-package-*`,
   `critic-verify-lifecycle`, `critic-standing`, `critic-acknowledgement`, `gate-changes`, or with the code `ONESHOT-TRIAGE-RECEIPTS-OVERFLOW`, restores the tracked own outputs (the package manifest and the
   verify, audit and close request files) to the committed bytes, and only when EVERY tracked dirty path is one of them. A person's tracked change in the tree means nothing is touched. Untracked files stay on purpose:
   the scan evidence is what a `fixed` receipt is recorded against (`recordTriageReceipts` validates ids against it), and untracked files never block a dispatch (`uncommittedTrackedPaths` ignores them).
   The acceptance-ask stops (the question, the signature request and its refusals) keep their evidence on purpose: the rerun with the answer or the proof reuses the Verify (C66 WP-9).
2. Aggregated dismissals (`security-triage-receipt.mjs`). Standing dismissals of the current scan are grouped by tool, rule and path. A group of one finding is the single-finding line of before (every existing pin
   holds). A larger group is ONE line: count, rule, file, the reasons, a 12-hex digest of the sorted finding ids (the signed list binds the exact id set; another finding of the same rule and file is another line) and as many
   ids as fit the 200-character bound, then `+K more`. Every id stays in the committed receipt file. The cap of 8 is unchanged and now bounds lines. Eleven dismissals of one rule in three files are three lines.
   Without readable scan evidence the rule and file are unknown and each dismissal is its own line (as before).
3. Early warning. `triageLimitSentence` (the pending lines of `security-scan` and the close's triage stop) counts the lines the open findings would join or open; `triageLimitExceededSentence` (the warning of
   `security-scan --record-triage`) counts aggregated lines and says how many findings make how many lines. Both are in the lib; `security-scan.mjs` is untouched. The text of the all-distinct case is byte-identical to before.
4. The overflow stop text says "acceptance lines ... (one line per rule and file)"; the `to fix code instead` line says the stop itself restored the tracked package record.

## Failure class (every stop between the first write and the acceptance ask)

- Restored: pending triage, refused register, refused package move (`feature-package-verifying`/`-completed`), missing lifecycle receipt, critic-standing / acknowledgement / gate-change stops (these last three by the shared stop path, not each with its own case), the receipts overflow.
- Left on purpose: the acceptance question, the signature request and its refusals (the PO's step; the rerun reuses the Verify), the stops after the acceptance is recorded, the Result bootstrap stops (the State write is
  written-not-committed by design and named as such), the decline route.
- Not changed: `ONESHOT-VERIFY-RED` (the package is not moved yet, so there is no tracked write of this call), `ONESHOT-HEAD-UNREADABLE` (nothing is written before it).

## Checks

- `finish-feature.test.mjs`: 224 of 224 (5 new cases: the two-call journey triage-pending then overflow then three fixed receipts then signature request with `evaluateNativeGoldfishParentCall` admitting a branch writer after each stop;
  an overflow stop after an earlier call's signature stop; refused register and refused move; a foreign tracked change keeps the stop from restoring anything; eleven dismissals in three files are three signed lines and the
  signature passes). One existing fixture changed with its intent kept: the S5a (2) eleven findings now sit in eleven files (they shared one file, which is one line under the aggregation).
- `security-triage-receipt.test.mjs`: 10 of 10 (5 new). `security-scan.test.mjs` and `pins/the-close-runs-once-on-windows.test.mjs` pass unchanged.

## Not changed / not proven

- The overflow check still runs before the candidate Verify. On a FIRST call there is no scan evidence yet, so the dismissals are then counted ungrouped and receipts of findings that left the scan are not yet retired
  (unchanged; in the real order the pending-triage call has already written the evidence). Not changed.
- The per-feature signing card and `triageReceiptRows` still list one row per receipt (the card is not bounded by the 8 lines); not changed.
- A restored manifest means a later `feature-package-plan --next-state implementing` of the S5c line may answer noop; the line already says to skip the apply then.
- The full Verify run was not made; Windows was not measured.
