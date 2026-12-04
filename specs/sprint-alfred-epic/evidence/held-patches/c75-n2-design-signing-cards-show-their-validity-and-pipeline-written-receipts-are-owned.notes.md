# C75 N2 (R-4, T-AG8, R-17, T-LAT follow-ups) — lifecycle signing cards show their validity, Pipeline-written design review receipts are owned in class 1, the record writer's Codex pending read is bind-free, the verify row names both lifetimes

Binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Base: the C75 chain tip 5f320950e2882ef6a86b3443b52b82b414657ebe (clone commit ffb5d8233). The patch applies to the chain clone, not to the real HEAD (the real HEAD lacks the chain); the check file applies it to `scratch/clones/c75b`.

## What it adds

- **R-4** (`scripts/pipeline-state-c34-12.mjs`): the four lifecycle callers of `awaitSignatureFields` (critic acknowledgement, spec addendum, gate change acknowledgement, maintenance red check) pass the `expiresAt` each already computes and prints in its `signatureCommand`, so the card carries the validity sentence.
  Callers WITHOUT a real expiry stay without the line, on purpose (never invented): `scripts/pipeline-state-c34-6.mjs` (design approval sign-intent, final package approval x2, mini-plan approval) and `scripts/pipeline-state-c34-13.mjs` (`signAndWaitBlock`, design and mini-plan requests). Their requests (`pipeline.design-approval-request`, `pipeline.mini-plan-approval-request`) carry no expiry field (`lib/design-approval-binding.mjs`, `lib/pipeline-state-plan-approval-core.mjs`); giving them one is a design change, not a wiring one.
- **T-AG8** (`lib/architecture-fitness-evaluators.mjs`, class 1): a `.json` under `specs/<feature>/` whose content carries the design review receipt schema (`pipeline.design-review-receipt.v1`, size at most the receipt bound) is skipped like the other Pipeline-written files. Content, not name: `scripts/design-review-receipt.mjs` writes (flag `wx`) to a caller-chosen `--out`, so no fixed name exists. `lifecycle.json` was already a record-only path (nothing to add). `threat-model.json` has no Pipeline writer (`scripts/po-human-approval.mjs` only names it as a read input) and stays counted, as does `plan.json` and any hand-written file with another schema, an unreadable or oversized one.
- **R-17 follow-up** (`lib/dispatch-record-write-core.mjs`): both `readNativeCodexPending` calls (attempt inspect/bind around line 405, terminal binding around line 489) pass `resolveLostAssociation: false`.
- **T-LAT follow-up** (`harness/verify-suites.json`, row `verdict-receipt-tests`, invariant text only): names both lifetimes (verdict receipt at most four hours, onboarding-readiness fact 15 minutes).

## RED then GREEN

- Assertions added to existing cases only, no new case id: `scripts/pipeline-state.test.mjs` (C21C acknowledgement signing case: `poNow` holds the validity sentence with the stored expiry; all four c34-12 wait calls pass `expiresAt`), `scripts/architecture-fitness.test.mjs` (Class 1 records case: a receipt-schema file under `specs/f/review/` is skipped; other-schema, threat-model.json, unparsable and missing files stay counted), `scripts/dispatch-record-write.test.mjs` (DRW18: both Codex reads carry `resolveLostAssociation: false`).
- RED on the unchanged code (in the clone): fitness `expected 'pass', actual 'finding'` for `specs/f/review/round-1-receipt.json`; dispatch-record-write DRW18 `an inspect-only Codex pending read never binds a lost association`; pipeline-state suite red (its failing assertion is not shown by the runner; that first RED run also held a regex slip in my own assertion, fixed before GREEN, so the item 1 RED is by run result only).
- GREEN: `architecture-fitness.test.mjs` 82/82; `dispatch-record-write.test.mjs` 51/51; `pipeline-state.test.mjs` 1/1 file (green at the chain base too); the check file 3/3.

## Not changed / not proven

- The c34-6 and c34-13 cards stay without validity (see R-4); a PO tile may add an expiry to the design/mini-plan request.
- A hand-forged JSON carrying the receipt schema string under `specs/` is treated as a receipt (no integrity check at class 1).
- The bind path of `nativeDispatchAttempt` (publish true) now never late-binds a lost association; if a bind needs it, that is for the native host finalizer, not this reader. Not exercised end to end here.
- No full Verify; no Critic review.
