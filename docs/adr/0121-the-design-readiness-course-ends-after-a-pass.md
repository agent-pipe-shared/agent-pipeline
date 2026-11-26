# The design readiness course ends after a pass

> Agent-Pipeline · Sprint Alfred · as of 2026-11-26

> **Accepted as ADR-0121 on 2026-11-26.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO in a
> tile on 2026-11-25 after the greenfield 070_10 reports.

**Status:** accepted (2026-11-26)

**Amends:** the PO decision of 2026-11-16 on the readiness review course (one full round and up to
two delta rounds): the round cap of three stays the ceiling; the course now also ends early.

## Context

In one greenfield run the second and the third readiness round both returned pass on unchanged
documents. In another, about twenty small stage, hash and commit steps around the readiness rounds
cost about 26 minutes of main-session ceremony before any code.

## Decision

1. After a round whose verdict is pass, the course is complete unless the PRD, the Spec or a bound
   companion changed since that pass receipt (digest comparison against the receipt's bound
   sources). A further round on unchanged documents is refused with `DRR-COURSE-COMPLETE`, whose
   repair names the next step (`submit-plan` / `present-plan` with the receipts so far). A round
   after a pass with changed documents stays a delta round.
2. Writing a receipt can stage exactly the receipt, its bound report and the answer files in one
   call and print the one commit command.
3. The receipt schema and the signed design-approval binding are unchanged.

## Consequences

A design phase that passes early saves the remaining reviewer rounds. Tests that expected a delta
round after a pass on unchanged documents now expect `DRR-COURSE-COMPLETE`.
