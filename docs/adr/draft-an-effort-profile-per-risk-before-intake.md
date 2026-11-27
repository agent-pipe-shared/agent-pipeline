# An effort profile per risk, shown before the intake

> Agent-Pipeline · Sprint Alfred · as of 2026-11-27

**Status:** draft. The PO decided on 2026-11-27 to draft it in C68 and build it in C69. Numbered at
acceptance per ADR-0069 D2.

## Context

A small offline game took 150 to 270 active minutes under the `feature` profile, against 19 to 92
native (`specs/sprint-alfred-epic/plans/c68/runner-timing-2026-11-27.md`). The Codex report asks
for the effort profile per risk to be shown before the intake (row X7). Each report says the full
lane pays off only for critical systems: ADRs only for load-bearing decisions, security at the real
attack surface, a fresh approval only for a relevant change.

## Decision (proposed)

1. Before the intake, the Pipeline shows the profiles that fit the stated risk (`mini`, `feature`,
   `epic`), each with what it runs and its measured typical cost: active minutes, signatures,
   Critic rounds.
2. The PO picks the profile, and the choice is recorded.
3. Every profile keeps acceptance criteria, an integrated Verify and an independent test view. The
   profile scales only the rest: the design package depth, the Critic rounds, the ADR threshold and
   the security scope.
4. The numbers shown come from the run table of the event-stream ADR, never from a guess.

## Open for C69

- The mapping from risk answers to profile.
- How a profile change mid-run is recorded. C68 F4 already allows mini to feature after
  `reopen-design`.
