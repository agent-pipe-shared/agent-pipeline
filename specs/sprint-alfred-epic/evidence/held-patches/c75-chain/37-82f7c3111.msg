test: C75 Q test fixtures submit their plan with a current design-review receipt

GW-12 follow-up (PO tile 2026-12-02: submit-plan refuses without a current
design-review receipt). One shared helper,
lib/design-review-receipt-test-support.mjs (writeCurrentDesignReviewReceipt),
writes the library's own receipt over the PRD/Spec bytes on disk; the suites
whose fixtures reach a real feature submit-plan call it. The refusal is not
weakened; approval-bound restates its Spec-edited case under QG-04 with GW-12
named. Held patch c75-q by Goldfish
C75-Q-TEST-FIXTURES-SUBMIT-THEIR-PLAN-WITH-A-CURRENT-DESIGN-REVIEW-RECEIPT.

AI-Assisted: true
Dispatch: stage-0 (elephant)
