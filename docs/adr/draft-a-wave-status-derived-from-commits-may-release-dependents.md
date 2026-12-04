# ADR (draft, unnumbered) — a wave status derived from commits may release dependent slices

> Unnumbered and unindexed until PO acceptance, per ADR-0069 Decision 2.

## Status

Draft, 2026-12-02. Records the PO tile T-S7 of 2026-12-01 (`specs/sprint-alfred-epic/plans/c75/intake.md`,
register entry in `docs/state.md`). The tile asked for an ADR addendum; no accepted ADR states the rule
it changes (the checker-snapshot gate lives only in code, `lib/native-goldfish-host-state-part-2.mjs`
`readNativeIntegratedSlices`, case NGHS12), so the decision is written as its own draft.

## Context

A governed item queue releases a dependent slice only when the slices it depends on are integrated. Today
"integrated" is read from the native registry: an integration record (`authority-integration-*`, with
`checkSha256`, `recordSha256` and the stored digests of every check source) whose member reached the
`released` phase. A row whose current check sources differ from the stored digests is rejected, so a
weakened checker cannot release a dependent (NGHS12).

When the registry cannot be read (fault classes c to e of the C73 S7 analysis:
`specs/sprint-alfred-epic/evidence/held-patches/c73-s7-a-transcript-audit-reads-its-own-project-sessions-and-a-wave-lands-from-dispatch-ids.notes.md`),
the repository still holds evidence that a slice landed: `scanOrchestratorCommitIntegration` finds
`Dispatch: <slice> (goldfish)` trailers on commits that touch the slice's write scope and descend from its
delivery base. Today that scan runs only after a successful registry read, so a registry fault hides it and
the queue stops. The S7 notes recommended deriving status for reading only. The PO chose to let the
derived status also release dependents, accepting a weaker proof chain than the integration record.

## Decision

1. **Derived evidence on a registry fault.** On a registry read fault of classes c to e (never a or b,
   which wait and retry), the queue still computes the commit evidence and returns it as integrated with
   `nativeRegistry: "unreadable"`, a third value next to `read` and `absent`.
2. **Three conditions, all required, per derived slice:**
   1. **Checker unchanged since landing.** The slice's check sources and their dependencies are read at
      the integrating commit and compared with the candidate: `git diff <integrating>..<candidate> --
      <check paths>` is empty. This is the commit-based counterpart of the stored-digest comparison of
      NGHS12.
   2. **A terminal dispatch record covers the commit.** The dispatch record of that dispatch has a
      terminal outcome, and its `changedFiles` cover every path of the integrating commit (the GIT-03
      binding `dispatch-authorship-verify` already checks). A trailer alone, which any commit can carry,
      is no proof.
   3. **Marked as derived.** The result carries `nativeRegistry: "unreadable"` through the queue
      projection, and every surface that shows it says "delivered (derived from commits)", so the PO can
      tell it from "delivered (integration record)".
3. **Derived status may release dependents.** A slice that meets all three conditions counts as
   integrated for the dependency readiness of the slices after it. A slice that fails any condition is
   not integrated, and the queue keeps the registry repair prompt (`session-authority-repair`).
4. **The registry is never read around for writes.** The derivation only reads. It never marks a member
   `released`, never writes an integration record and never clears a reservation; a damaged registry is
   still repaired by `session-authority-repair`.

## Consequences

- **Accepted weaker proof.** A derived release has no stored check result: it proves that the checker
  did not change after the slice landed and that a terminal dispatch authored the commit, not that the
  checks were green at integration (the integration record's `checkSha256` is that proof). It also does
  not prove the registry's own `released` phase.
- **Visible difference.** Every derived release is labelled as such in the queue projection and the
  status line, and the label stays until a registry read succeeds again.
- **Tests:** each of the three conditions, when broken alone, keeps the dependent blocked; a registry
  fault of class a or b still waits; the same wave with a readable registry is unchanged; the label is
  present on every surface that shows the status.

## Alternatives considered

- **Reading only (the S7 recommendation).** Derived status is shown, dependents stay on the registry
  path. Safer proof chain; rejected by the PO for the stop it leaves when the registry is damaged.
- **Store the check result in the commit.** A trailer carrying `checkSha256` would restore the proof,
  but any commit can carry any trailer; without a signature it adds no assurance over condition 2.
