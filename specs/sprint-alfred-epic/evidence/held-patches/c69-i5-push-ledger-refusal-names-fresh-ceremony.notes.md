# c69-i5 — the push guard's missing-ledger refusal names a fresh signing ceremony (candidate 69)

Order: apply AFTER the held patch c69b (this patch is the delta on top of it, because both edit the same files; it does not apply to a tree without c69b). Criterion binding: AC-239 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `plugins/pipeline-core/hooks/guard-push-part-3.mjs`, the `!ledgerCheck.ok` branch: the text no longer says "Record it with approve-push ... (the same command ... now also writes this)". It keeps the ledger code and names both cases:
  - no approval recorded yet: run `approve-push` (as before);
  - approval recorded but the ledger lacks its proof (half-written state): the proof is spent, `approve-push` with the same proof is refused as CRITICAL-PROOF-REPLAY, recovery is a fresh signing ceremony (`node plugins/pipeline-core/scripts/po-human-approval.mjs authorize-critical ...`, `docs/push-release-flow.md` Layers 2+3 — the same command and pointer the 68C approve-push refusal in `pipeline-state-c34-15.mjs` names), then `approve-push` with the new proof.
- `plugins/pipeline-core/hooks/guard-push-external-ledger.test.mjs`: new case `PGXL06b` (suite `guard-push-external-ledger`): block, code kept, text names "fresh signing ceremony", the ceremony command and CRITICAL-PROOF-REPLAY, and no longer contains the old bare-re-run sentence. `check()` gained an optional `stderrExcludes`. Case-completion row for the Elephant: suite `guard-push-external-ledger`, new id `PGXL06b`.

## Checks (in the clone)

- RED before the production edit: `PGXL06b` failed on missing "fresh signing ceremony", "po-human-approval.mjs authorize-critical", "CRITICAL-PROOF-REPLAY" and on the old sentence still present (exit 1).
- GREEN after: `guard-push-external-ledger.test.mjs` exit 0 (all cases PASS, including the existing PGXL01 to PGXL06).
- Check file of this patch: patch exists, non-empty, touches only the two files above.

## Not changed / not proven

- What is refused, and when, is unchanged; only the message text of that branch.
- The branch is reached only after the base signature attestation verified (an approval for this candidate is recorded), so the guard has no separate "no approval yet" signal there; the text names both cases for the reader, and the earlier refusals in the same file already name the first-time `approve-push`.
- The ceremony command is named without a full argument list (`...`), as the 68C refusal does.
- Full Verify not run; integrated review and PO acceptance pending.
