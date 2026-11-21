# ADR-0112: a post-review administration or documentation dispatch is covered by Critic carry-forward

> Agent-Pipeline · Sprint Alfred · 2026-11-21 · candidate 33b

**Status:** accepted (2026-11-21). Decided by the PO on Decision 2 (Option A) of the Codex greenfield close report. Built in candidate 33b: `lib/critic-dispatch-carry-read.mjs` and `lib/review-admission-read.mjs`.

## Context

Two rules met in contradiction after Round 4 of the Codex greenfield run:

1. A Goldfish correction dispatch fixed a one-value documentation discrepancy in `docs/contracts/interface.md` (`16 MB` to `64 MB`) after Round 4's candidate `R`. Its immutable dispatch record carried `criticRequired` (`appliedRow: "T1"`), so `evaluateRepositoryCriticSkipCoverage` and `close-coordinator.mjs` required Critic evidence for that task.
2. `register-feature-package.mjs --add-delta-request` skips `administrationDocumentationOnlyCommit` commits (`AC-108`, PO decision 2026-11-04) when choosing the next correction candidate, falling back to `R` and refusing with `FPR-DELTA-NO-CORRECTION`. Meanwhile `boundCriticReviewFinding` required `addendum.candidateCommit` to be an ancestor of `addendum.reviewCandidateCommit`, so Round 4 at `R` could not bind the descendant commit `D` either.

Verify (`lib/critic-verify-lifecycle.mjs`) already carries a passed or PO-residual-accepted Critic receipt at `R` forward across `R..target` when every commit in `R..target` is a registered evidence-only commit or an `administrationDocumentationOnlyCommit` (`classifyRegisteredEvidenceOnlyCommits` / `decideCriticEvidenceCarry`).

## Decision

1. **Unified carry-forward rule for dispatch coverage.** A delivered authored `criticRequired` dispatch record whose `candidateCommit` `D` strictly descends from a consumed Critic receipt's candidate `R` (and lies in `HEAD`'s ancestry) is covered by that receipt when:
   - the receipt at `R` verifies through `readBoundConsumedCriticReceipt` as passed (or PO-exception) or covered by a verified PO residual acceptance;
   - when `R` belongs to a registered Critic course at `HEAD`, `R` is the **last** registered round of that course (an earlier round never carries past a later round);
   - every commit of `record.commits` either lies inside the course's reviewed range `(genesisBase, R]` or lies in `(R, D]` and satisfies `administrationDocumentationOnlyCommit`; and
   - the entire range `R..D` carries forward without content changes (`classifyRegisteredEvidenceOnlyCommits` with `admitCriticExports: true` yields zero `correctionCommits`, or `decideCriticEvidenceCarry` yields `carried: true`).
2. **Direct coverage and addendum parity.** `evaluateRepositoryCriticSkipCoverage` recognises this carry-forward directly (without forcing an extra addendum commit that would move `HEAD` after candidate Verify) and states the count and packet id explicitly in `reason` (`carriedForwardRecordCount`). `postReviewCarryAddendumFinding` admits an explicit `pipeline.critic-disposition-addendum.v1` under the identical conditions when `D` descends from `R`, while keeping side-branch commits refused.
3. **Closed path set preserved.** Any commit touching source, tests, configuration, schemas, ADRs (`docs/adr/**`), root `README.md`, or `specs/<feature>/spec.md` / `prd.md` fails `administrationDocumentationOnlyCommit` and `decideCriticEvidenceCarry`, and continues to require a Critic round (and is selected as a correction candidate by `add-delta-request`).

## Consequences

- Administration- and documentation-only follow-up dispatches after the final Critic round no longer deadlock between `FPR-DELTA-NO-CORRECTION` and `CLOSE-CRITIC-EVIDENCE-MISSING`, across `check-critic-skip-coverage`, `close-coordinator`, `finish-feature` and `guard-push`.
- Read-only preflight closure is preserved by keeping the carry reader in `lib/critic-dispatch-carry-read.mjs` with zero filesystem-write APIs.
