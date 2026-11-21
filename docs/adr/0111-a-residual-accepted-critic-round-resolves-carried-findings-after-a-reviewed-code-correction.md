# ADR-0111: a residual-accepted Critic round resolves carried earlier findings once a reviewed product correction followed their origin round

> Agent-Pipeline · Sprint Alfred · 2026-11-21 · candidate 33b

**Status:** accepted (2026-11-21). Decided by the PO on Decision 1 (Option A) of the Codex greenfield close report. Built in candidate 33b: `lib/critic-lapsed-findings.mjs` and `lib/critic-verify-readiness.mjs`.

## Context

In `lib/critic-review-lineage.mjs`, `compileRegisteredCriticReviewLineage` projects carried findings from the parent round at finalize time as `status: receipt.reviewPass ? "fixed" : "open"`. At finalize time no PO residual acceptance can exist yet (`approve-residual-acceptance` consumes the finalized receipt), and registered lineage records are immutable once written.

In a multi-round Critic course (Codex greenfield, rounds 1 to 4), earlier rounds raised major product defects, subsequent dispatches fixed the code and tests, and later rounds reviewed those corrections without re-raising the defects while still returning `pass: false` on a remaining minor finding (or partial trajectory note). After the PO signed `approve-residual-acceptance` for the final round's minor finding, `lib/critic-lapsed-findings.mjs` still reported all 12 earlier majors as `still-open` (`CLOSE-CRITIC-EARLIER-FINDINGS-OPEN` / `ONESHOT-CRITIC-EARLIER-FINDINGS-OPEN`), and signing `uncorrectable-past-authorship` for defects that were in fact corrected in code would falsify the audit record.

Conversely, `finish-feature.mjs` read `state.residualAcceptance.lastAccepted` instead of the private approval store where `approve-residual-acceptance` writes the verified record (`C34-G1`).

## Decision

1. **Same evidentiary footing as a passing round.** When the latest reviewed round of a retained Critic course has its own open findings completely covered by a verified PO residual acceptance in the private approval store (`residualAcceptanceVerifiedForPacket`, bound to that round's packet, receipt digest, reviewed candidate and exact open finding list), it stands on the same footing as a `reviewPass: true` round for carried earlier findings.
2. **Reviewed product correction still required.** A carried blocker or major finding raised in `originRound` resolves under that accepted terminal round if and only if at least one reviewed round after `originRound` (`history.slice(originIndex + 1)`) changed a product correction path (`isCorrectionPath`, outside Spec text, evidence and administration), or an applied, registered Spec addendum (ADR-0095) names the finding. The `marked-fixed-without-code` check on a passing round (`reviewPass: true`) keeps its existing window from the passing round onward (`history.slice(index)`).
3. **Immutable lineage preserved.** Existing `critic-lineage-*.json` files and consumed approval proofs are never rewritten or replayed; the resolution is derived read-only by `readLapsedCriticFindings`. If the Critic re-raised an earlier major in the final round's own findings, `approve-residual-acceptance` continues to require `--reason-class uncorrectable-past-authorship` (and never admits a blocker).
4. **Private store readback in one-shot close (`C34-G1`).** `finish-feature.mjs` checks `residualAcceptanceVerifiedForPacket` against the private approval store instead of `state.residualAcceptance.lastAccepted`, and distinguishes an absent record from a recorded acceptance that no longer verifies.

## Consequences

- Multi-round courses whose earlier code defects were fixed and reviewed can close once the final round's residual minor findings are accepted by the PO, without rewriting immutable lineage or mislabelling corrected code as `uncorrectable-past-authorship`.
- A spec-only or administration-only round whose minor finding is accepted by the PO still leaves an uncorrected earlier code major or blocker open (`still-open`).
- No schema change to `pipeline.critic-review-lineage.v2`; per-finding disposition fields remain a future optional hardening.
