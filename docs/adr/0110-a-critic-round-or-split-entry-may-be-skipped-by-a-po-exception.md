# ADR-0110: a Critic round or a split entry may be skipped by a PO exception, graded PASS with the evidence of the approval mode

> Agent-Pipeline · Sprint Alfred · 2026-11-21 · candidate 33a

**Status:** accepted (2026-11-21). The PO asked for it, and decided its shape in three tiles (below). PO acceptance of the built behaviour is still open. Built in candidate 33a: `lib/critic-po-exception.mjs` (kind, request, clearing, fragment, verifier, report lines), `lib/critic-po-exception-host.mjs` (the host effects of the two finalizer verbs), and the call sites in the finalizer, the split merge, the receipt readers and the close report. Follow-ups of the build are listed under Consequences.

**Context source (PO, 2026-11-21):** "ich möchte einen weg haben in 33a womit signatur critics übersprungen werden können! das muss möglich sein weil zu teuer" and "das wird dann als PO ausnahme PASS bewertet mit evidence durch signatur oder chat je modus". Trigger: a consumer round of 32 split entries had 31 valid returns; the 32nd (two full runs of about 80 calls each) held a complete verdict (FAIL, 2 major, 2 minor) that no route could take over, so a third run of about 80 calls was the only way to close the round.

## Context

Every gate that needs a Critic (Verify attestation, feature close, push) reads one consumed Critic receipt through `readBoundConsumedCriticReceipt` (`lib/review-admission-read.mjs`). A failed receipt passes only with a PO residual acceptance (`approve-residual-acceptance`), which needs a finished round and accepts minors (a major only with a reason class). Nothing lets the PO replace a round that never ran or an entry that never returned. `lib/human-role-exception-decision.mjs` already names the exception class `skipped-critic-review`, but nothing writes or reads it. The approval-intent route (`po-human-approval.mjs sign-intent --request`, pattern of the SBOM override and of `feature-acceptance`, [ADR-0106](0106-product-acceptance-in-signature-mode-is-a-signed-proof.md)) and the mode reader `readHumanApprovalMode` ([ADR-0056](0056-push-approval-mode.md), [ADR-0076](0076-global-chat-attributed-unattested-approval-mode.md)) exist.

## Decision

1. **A new approval-intent kind `critic-po-exception`.** The mode comes from `readHumanApprovalMode`; anything unset, invalid, unreadable or uncommitted is `signature`. In `signature` mode the evidence is a detached proof over the request (`sign-intent --request`); in `chat` mode it is the existing chat-attributed record, labelled `chat-attributed-unattested`. The agent never signs or attributes on the PO's behalf, and no `--by` value is invented (EL-36).
2. **What a request binds** (PO tile 1: whole round AND single entry):
   - the review range `base..candidate` (commit and tree) and the feature id;
   - the scope: `round` (no Critic ran for this range) or `entries` (named entries of one admitted split packet that have no usable return; the packet id and the split digest are bound);
   - the PO's reason, verbatim (required, 3 to 500 characters, no control characters, no path);
   - the open findings, when the skipped part already has a readable verdict (PO tile 2), each with severity, title and source (the entry and the return it came from);
   - an expiry like every other approval request.
3. **Grading** (PO tile 2: findings stay visible). The consumed receipt gets `reviewPass: true` and a separate basis `po-exception` (never the basis of a Critic pass). It records the approval digest, the mode, the reason, the scope and every open finding. Open findings are never marked resolved. They are listed wherever the Critic result is reported as "Critic skipped by PO exception (mode): N open findings". As built in 33a that is the finalizer's display, the close report and its Critic standing line, and the audit pack (kind `po-exception-critic-skip`; in public only the mode and that count line, the finding titles stay local). The Verify and push gates print no Critic result; they admit the receipt only through the verified approval. The portable Critic export refuses such a receipt (`PCE-PO-EXCEPTION`). **A blocker is never accepted:** a request whose open findings contain a blocker is refused (`CPE-BLOCKER`), and a major stays open until it is corrected or residual-accepted.
4. **Where it acts.**
   - `round`: the finalizer consumes an admitted packet for the range with a receipt built from the verified exception and no Critic dispatch.
   - `entries`: the split merge takes the verified exception in place of the missing child verdicts; every other entry still needs its own valid return.
   - `readBoundConsumedCriticReceipt` accepts a `po-exception` receipt only when the bound approval verifies (private approval store, the pattern of `findCriticAcknowledgement`). The next round of the same course is a correction-diff round from this candidate, as after any consumed round. The one-full-round rule (PR-2, `SCF-RANGE-ALREADY-ADMITTED`) is unchanged.
4a. **Receipt shape (coordinator choice 2026-11-21, option 1 of the first build's stop).** The receipt is the existing session Critic receipt with one optional `poException` fragment, following the precedent of the optional `splitSha256` key. The fragment holds the approval digest, the mode, the reason, the scope and the open findings. The session id is `po-exception-<first 16 hex of the intent>`. The independence value is a new `po-exception`, with flags `freshContext: false` and `historyInherited: true`, so it never claims a fresh review. `verdictSha256` is the digest of the canonical exception request. The approval lives in the existing private approval store as a new slot `critic-po-exception` (read per packet, like `acknowledge-caller-authored-critic`). Every reader of the receipt (`validateSessionCriticReceipt`, the session result shape, the course journal reader, the lifecycle admission) carries the fragment through. None of them reports a receipt with the fragment as a plain Critic pass. Rejected: a separate receipt schema, because the course journal reader and the lifecycle admission would refuse it and the next round could no longer be a correction-diff round.
5. **The two causes of the trigger case are fixed separately** (PO tile 3, both already committed in 33a). A verdict under a `## Verdict JSON` heading without a code fence is recognised (`extractCriticVerdict`). The one repair resume of a Critic is paid from a fixed reserve of 3 calls above the grant ceiling (`REPAIR_RESERVE_CALLS`).

## Consequences

- Cost drops from a full Critic run to one signature or one chat sentence. Independence is lower: a skipped part has no independent review. The record and every report say so, and the label is never "Critic pass".
- New kind in a trust-boundary file (protected plugin source). Tests: one per scope, per mode, blocker refusal, missing or expired or foreign approval, and an open finding that reaches the close report.
- An existing pin may restate that a gate passes only on a consumed Critic receipt or a residual acceptance (QG-04, legitimate).
- Windows and WSL signing parity is checked like the other approval kinds.
- Build decisions (candidate 33a): an entries exception derives `reviewPass` from the real returned verdicts of the other entries; the approval's expiry is checked again at every read; the approval is written by the finalizer verb through `writeCriticalApproval`, never by hand.
- A PO exception round writes no review lineage (`SCF-PO-EXCEPTION-NO-LINEAGE`): its receipt digest is the request digest, not that of a verdict. The receipt and its approval are the record.

## PO tiles 2026-11-21

1. Scope: whole round **and** single split entry.
2. A readable verdict with findings stays visible: PASS with open findings; a blocker still blocks.
3. Also in 33a: recognise the unfenced verdict, and a repair reserve above the headroom.
