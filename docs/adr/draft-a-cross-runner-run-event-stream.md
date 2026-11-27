# A cross-runner run event stream and a candidate-bound run table

> Agent-Pipeline · Sprint Alfred · as of 2026-11-27

**Status:** draft. The PO decided on 2026-11-27 to draft it in C68 and build it in C69. Numbered at
acceptance per ADR-0069 D2.

## Context

Comparing runners or auditing a run today needs raw transcripts:
- three formats, with sessions, children and approval reviewers spread over host folders;
- the Codex transcript reader excluded the live session and all children, so that run's own census
  was "not proven" (row X6);
- the usage ledger misses Antigravity signature waits (A8) and overcounts Claude ones (R9);
- `scripts/runner-phase-timing.mjs` reads all three formats today, but only from the outside, on
  the operator's machine.

## Decision (proposed)

1. Every Pipeline lifecycle step appends one event to a run-local journal in the private state:
   - phase change, dispatch start and stop, tool refusal with its code;
   - PO wait and signature wait opened and closed, proof consumed;
   - Critic round, Verify and security result.
   The same schema holds on every runner, written by the Pipeline scripts and hooks, never by the
   model.
2. The close materializes a candidate-bound run table from that journal into the audit bundle:
   - net active time per phase, PO wait, signature wait;
   - refusals by code, and dispatches with their durations.
3. Transcript reading stays a fallback for runs before the journal existed.

## Open for C69

- Event schema and size bound.
- What the hooks can observe on each runner, for example a background task finishing on
  Antigravity.
- Redaction of host paths before anything enters the bundle.
