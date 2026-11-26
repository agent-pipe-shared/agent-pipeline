# A partly usable split Critic round counts as round one

> Agent-Pipeline · Sprint Alfred · as of 2026-11-26

> **Accepted as ADR-0120 on 2026-11-26.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO in
> tiles on 2026-11-25 after the greenfield 070_10 reports
> (`specs/sprint-alfred-epic/plans/c66-greenfield-timesinks-plan.md`, section "Critic delta rounds
> and the toil sweep").

**Status:** accepted (2026-11-26)

**Narrows:** [ADR-0116](0116-re-critic-delta-scope-and-stripped-authorship-evidence.md) (the delta
scope also carries the unreviewed entries of a partly finalized round).

## Context

The operating model on all three runners is one full Critic on the content at the end, then delta
rounds only over the areas actually corrected. In one greenfield run the first split round never
finalized because some child returns were unusable; the packet was released, the course was
superseded with no registered lineage, and admission numbered the next round as round one, so a
second full split round ran. In the same run the unusable children had graded the trajectory "not
verifiable" only because authorship records were missing.

## Decision

1. **Partial finalization.** A split round with at least one usable child return finalizes as a
   round. Every entry without a usable return is recorded as unreviewed (entry id and paths). The
   merged verdict of such a round is never a pass; a FAIL child stays FAIL.
2. **Lineage is kept.** Releasing or superseding a packet that holds usable returns keeps them as
   lineage. A new full round for that feature needs an explicit full-round confirmation.
3. **Delta scope.** The next delta round reviews the corrected paths plus every unreviewed entry,
   the latter against the full range of the first round. Coverage never shrinks; a PO exception
   under [ADR-0110](0110-a-critic-round-or-split-entry-may-be-skipped-by-a-po-exception.md) stays
   the only way to skip an entry. The close refuses while an unreviewed entry has no later round
   covering it.
4. **Reviewer count follows the diff.** A delta round whose changed paths all lie inside the prior
   round's finding set runs one Critic; otherwise at most one entry per module with changed files.
   Unreviewed entries are exempt from the one-Critic collapse.
5. **Authorship before dispatch.** The Critic preflight refuses, before any child starts, when a
   Goldfish commit in the reviewed range has neither a dispatch record nor the stripped authorship
   projection, and names the attest or recover command per commit. A child that failed only on a
   missing authorship projection is repairable by a same-packet rerun, not a lost round.

## Consequences

One unusable child no longer costs a second full split round. The Critic result format gains an
optional list of unreviewed entries; older results without it read as before.
