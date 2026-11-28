# c68c: the already-recorded answer of approve-push never skips the external push ledger

Criterion binding: AC-239 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.

**Order.** This patch is a delta on the chain that already carries the held patch c68b and its follow-up (the clone `scratch/agent-out/c68c` started at e351b2055a8b15ee5bdc0f87844858c6bd587710, the chain plus c68b-full-verify-reds-and-codex-scaffold, committed as its base). It does NOT apply to a checkout that lacks those: apply them first, then this one.
`apply --check` was run against the clone of the chain (`scratch/agent-out/c68b-int`): exit 0; against the real HEAD it fails by construction. Final commit of the clone: a115b7466de6dd73cb205ec48e1bc4de5fc724eb.

## What it changes

| # | Item | Decision (evidence) | Change |
|---|---|---|---|
| 1 | `approve-push` (`pipeline-state-c34-15.mjs`), the C68 D1 (X4) short-circuit | **Choice (b): refuse, do not complete.** The private store (approval plus proof consumption) and the external push ledger (`~/.pipeline/push-ledger/<fingerprint>/<proof>.json`, PHX-2, the cross-clone single-use record) are two records of one consumption, written by two non-transactional steps. PSXL04 pins the half-written state exactly: ledger root unwritable on the first call, writable again on the retry, and the retry must be refused as `CRITICAL-PROOF-REPLAY` ("recovery is a fresh signing ceremony", fail closed). Choice (a) (complete the missing append on the retry, then answer already recorded) would make that retry exit 0 and append, so it cannot satisfy PSXL04 without weakening it; it would also move the single `wx` claim from the ceremony that stored the approval to any later invocation. (b) keeps PSXL04 unchanged. | New read-only helper `externalLedgerHoldsProof(dir, proofSha256)`: `{ ok: true }` when `externalPushLedgerGate(dir)` is `off`, otherwise `checkExternalPushLedgerConsumption(...)` for the repository fingerprint derived as at the existing PHX-2 read (a topology that cannot be resolved counts as not holding it). The already-recorded branch (same proof, same remote, destination and commit) now answers `push: already recorded ...` with exit 0 only when that helper is ok. Otherwise it refuses with exit 2, still `CRITICAL-PROOF-REPLAY` (the code PSXL04 pins), now with the sentence "The approval was stored privately but the external push ledger does not hold this proof (<ledger code>); a retry cannot complete it: recovery is a fresh signing ceremony." The retry never appends and never writes. `ok` is stricter than the existing pre-write check (which treats anything but `MISSING` as consumed): an entry that is unreadable as this proof for this repository (`PUSH-EXTERNAL-LEDGER-MISMATCH`) is no evidence either. |
| 2 | Sibling short-circuits `pipeline-state-c34-12.mjs` lines 101, 177, 257, 327 | **No second store, nothing to fix.** The four verbs are `approve-critic-acknowledgement`, `approve-spec-addendum`, `approve-gate-change-acknowledgement` and `approve-maintenance-red-check`. `rg` for `ExternalPushLedger`, `externalPushLedgerGate` and `push-ledger` shows the external ledger is read or written only by `pipeline-state-c34-15.mjs` (approve-push), `hooks/guard-push-part-3.mjs` (read) and the ledger library. Each of the four consumes the proof only in the private store (`writeCriticalApproval`), plus the read-only legacy tracked `criticalProofConsumption` list, which they only read. The spec-addendum verb additionally writes a committed record file before the private store and unlinks it if the store write fails; that is a rollback, not a second consumption record. `pipeline-state-c34-12.mjs` is unchanged. Other approve verbs outside this file were not examined for a second store beyond the ledger search above (no other `approve-*` caller of the ledger exists). |
| 3 | Cases (`harness/scripts/pipeline-state-external-push-ledger.test.mjs`) | See "Case-completion" below. | Five new cases, PSXL06 to PSXL10, and a `halfWritten()` fixture helper. PSXL04 is unchanged. |
| 4 | Push side (read only) | Reported, nothing changed. | `hooks/guard-push-part-3.mjs` lines 488-539: when the approval is externally attested and `externalPushLedgerGate(fallbackProjectDir())` is not `off`, it discovers the repository from `fallbackProjectDir()` (a throw becomes the fail-closed `PUSH-EXTERNAL-LEDGER-TOPOLOGY-UNRESOLVED` refusal), derives the fingerprint and calls `checkExternalPushLedgerConsumption` for `state.pushApproval.lastApproved.criticalProof.proofSha256`; anything but `ok` is a push refusal `External push ledger consumption is <code>. Record it with: ... approve-push ...`. So the push itself already refuses the half-written state (code `PUSH-EXTERNAL-LEDGER-MISSING`); the weakening was in the write side's retry answer, which exited 0 and told the operator the approval was recorded. **Observed, left alone (outside the write scope):** that push-side refusal text says to re-run `approve-push`, which in the half-written state now (and before C68 D1) refuses as a replay; the repair is a fresh signing ceremony. Wording for `hooks/guard-push-part-3.mjs` line 533-534 only; the Elephant decides. |

## Why this is not only a test drift

With the old order (private store check first, ledger afterwards) the half-written state answered a retry with "already recorded, nothing was changed" while the external ledger never received the proof. The push then refused with `PUSH-EXTERNAL-LEDGER-MISSING`, so the operator was told the approval stood and nothing in that answer named the missing record. The cross-clone replay protection is the ledger entry itself: a proof absent from the ledger can still be used by a clone without the private store, in the half-written state as before C68 D1. The change does not close that window (only a fresh ceremony can, and PSXL04 pins that); it stops the write side from reporting the state as complete.

## Failure class

The class is "an already-recorded short-circuit that answers before every consumption record of the proof was checked". Covered: the push verb with the ledger gate on and the ledger missing (PSXL06, PSXL04), with the ledger holding it (PSXL09, PSXL07), with an unreadable ledger entry (PSXL10), and with the gate off (PSXL08). A verb with only the private store (the four siblings) has no second record to skip.

## Test-first (RED, quoted from the clone before the first production edit)

`node scratch/agent-out/test-in.mjs scratch/agent-out/c68c --test-timeout=600000 harness/scripts/pipeline-state-external-push-ledger.test.mjs`, exit 1:

- PSXL04 FAIL (the existing pin, red in the base chain): `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal` (retry exit 0, expected 2).
- PSXL06 FAIL: `[{"stream":"log","text":"push: already recorded (approved by \"PO\" under this very proof for remote origin and destination refs/heads/main at commit aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa); nothing was changed."}]`.
- PSXL10 FAIL: the same already-recorded line with a corrupt ledger entry present.
- PSXL07 (full write, retry stays already recorded), PSXL08 (gate off, X4 stays) and PSXL09 (ledger seeded after the failure, retry answers already recorded) were green before the edit: they pin behaviour that must stay.

## Checks (clone `scratch/agent-out/c68c` at a115b7466, each run alone with `node scratch/agent-out/test-in.mjs scratch/agent-out/c68c --test-timeout=600000 <file>`; printed summary lines only, not written to a capture-evidence file)

- `harness/scripts/pipeline-state-external-push-ledger.test.mjs`: pass 1 of 1 file, exit 0 (the file prints its own PASS lines per case; the helper shows the summary; the file exits 0 only when every case, PSXL01 to PSXL10, passed).
- `plugins/pipeline-core/scripts/critical-human-proof-gate.test.mjs`: 1 of 1, exit 0.
- `harness/scripts/pipeline-state.test.mjs`: 1 of 1, exit 0.
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: 1 of 1, exit 0.
- `plugins/pipeline-core/scripts/pipeline-state-push-anchor.test.mjs` (also names the ledger): 12 of 12, exit 0.
- `c68b-push-ledger-replay-after-already-recorded.check.test.mjs` (this directory, `node --test --test-timeout=600000`): 3 of 3, exit 0.

## Case-completion registrations the Elephant owes

- Suite `pipeline-state-external-push-ledger-tests` (`harness/scripts/pipeline-state-external-push-ledger.test.mjs`): the case list grew from 5 to 10. New ids PSXL06, PSXL07, PSXL08, PSXL09, PSXL10 (appended after PSXL05; the ids are in the case titles, not positional). A search of `harness/*.json` for the suite file and for `PSXL0` found no registry row; whether the suite is covered by the case-completion policy was not determined, so the Elephant registers it if it is.
- No other suite changed its case list.

## Not changed / not proven

- `guard-push.mjs` and its parts, the `gates.push_approval` handling, the ledger library `external-push-ledger.mjs`, the private store (`critical-action-authorization.mjs`) and `pipeline-state-c34-12.mjs` are untouched. `critical-human-proof-gate.test.mjs` needed no edit (its gate is off; PSXL08 pins that case here).
- The tracked-state write for the chat challenge ceremony (`pendingPushChallenge`, after the private write) is a third record only in that mode, carries no proof (`verified.proof` is null in chat mode, so the short-circuit is not reached), and was not changed.
- No full Verify run, no inventory or map refresh (the new helper and cases may move the derived baseline).
- The recovery after a fresh signing ceremony (a new proof for the same request, after the half-written state) was not run end to end.
- The topology-unresolved branch of the new helper has no case of its own (it needs a repository that discovers at the first call and not at the second); it reuses the same catch-and-refuse shape as the existing PHX-2 read.
