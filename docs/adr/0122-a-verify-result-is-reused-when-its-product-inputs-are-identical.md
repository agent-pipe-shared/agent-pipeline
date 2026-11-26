# A Verify result is reused when its product inputs are identical

> Agent-Pipeline · Sprint Alfred · as of 2026-11-26

> **Accepted as ADR-0122 on 2026-11-26.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO in
> tiles on 2026-11-25 (one Verify per close) and 2026-11-26 (follow-up commits, Critic diagnostic).

**Status:** accepted (2026-11-26)

**Supersedes in part:** [ADR-0104](0104-an-evidence-only-follower-commit-and-what-a-verify-result-covers.md),
which kept the exact-commit binding (Option A) and required a stored provenance field and a new ADR
for any wider reuse. This ADR is that ADR for the cases below; everything else keeps Option A.

## Context

The close ran the full Verify twice for one candidate; a follow-up commit after the close that only
changed docs or the handover ran it a third time (about two hours each on a large suite); and the
Critic preparation ran its own suite again for the same candidate.

## Decision

1. **Inside one close.** A passing Verify of the current commit and tree, from an earlier call of
   the same close, is reused; any other commit, tree, verify command or a failed earlier Verify
   runs it again. Release mode and `--no-reuse` always run everything.
2. **Product-identical follower.** A follower commit whose product set is byte-identical to the
   verified candidate reuses the Verify. The product set is the calibration's product paths
   (source, tests, configuration); documentation, handover, backlog and evidence paths are outside
   it. The reuse is recorded in a stored provenance field (the verified commit and tree, the
   follower commit and the digest of the product set), so the decision can be checked from
   committed or registered data.
3. **Critic diagnostic.** The Critic diagnostic may be derived from a Verify receipt of the same
   commit, tree and exact command. It is then labelled `verify-receipt-derived`, never captured
   process output; any drift runs the diagnostic suite as before.

## Consequences

A close runs the Verify once and a docs-only follow-up commit costs no Verify. The product set
becomes a calibration fact the Pipeline relies on; a project that leaves it unset keeps the
exact-commit binding.
