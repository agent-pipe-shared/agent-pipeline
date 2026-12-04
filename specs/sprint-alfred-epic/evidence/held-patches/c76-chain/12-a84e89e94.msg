test: C76 FV-B the create-adr materialization and the F1 set-phase reds of the C75 Full Verify are fixed

All causes are stale fixtures; no product code changed.

- SSD001 and architecture-baseline 7.12-7.13d: since C75 AC, the
  materializer moves the draft pair to docs/adr/materialized/. The tests now
  read the moved path, and one new assertion checks that the old draft path
  is gone.
- PS14c/f/h: since C75 GW-17, a blocking security gate with no scanner
  block requires gitleaks and semgrep. The F1 fixture opts the gate out
  (QG-04 comment), because it measures that the phase is persisted.
- HL-2/HL-3, hidden behind the same suite: since C75 GW-12, submit-plan
  needs a design-review receipt. The fixture writes one with the existing
  helper.

AI-Assisted: true
Dispatch: C76-FV-B-THE-CREATE-ADR-MATERIALIZATION-AND-THE-F1-SET-PHASE-REDS-OF-THE-C75-FULL-VERIFY-ARE-FIXED (goldfish)
