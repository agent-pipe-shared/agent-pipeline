# The first implementation wave of a feature is one end-to-end slice

> Agent-Pipeline · Sprint Alfred · as of 2026-11-29

> **Accepted as ADR-0126 on 2026-11-29.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO in tile
> W9 on 2026-11-29 on the Claude Code Windows greenfield report
> (`specs/sprint-alfred-epic/plans/c71/claude-windows-greenfield-070-12-triage-2026-11-29.md`,
> row W9 and section "PO decisions").

**Status:** accepted (2026-11-29)

**Supersedes:** the PO decision of 2026-11-10 that the vertical-slice-first rule is a warning only
(`verticalSliceFirstWarning` in `plugins/pipeline-core/scripts/dispatch-briefing.mjs`).

## Context

The family-app run cut its modules horizontally and dispatched them in one breadth wave. The
first whole-app browser check ran only at Verify. Layout and integration defects surfaced there,
and Verify, Critic and correction took 58 % of the active time (343 minutes), with 21 correction
dispatches for 17 defects. The dispatch briefing already warned that no vertical slice came first,
and the warning did not change the course.

## Decision

1. **Gate for `feature` and `epic`.** The first implementation wave of a feature with profile
   `feature` or `epic` is exactly one end-to-end slice: the entry screen (or the entry command of
   a non-UI product), one domain module wired through to it, and one browser check of that path
   (a CLI or service product: one end-to-end test of that path instead).
2. **Release of the breadth wave.** The Pipeline releases the next wave only after the slice's
   Goldfish return is landed and its end-to-end check is recorded green in the feature's evidence.
   Until then, a dispatch of any other implementation package of the same feature is refused, with
   a typed code. The refusal names the slice package and the missing check.
3. **`mini` stays free.** A `mini` has no slice gate.
4. **Where it is enforced.** The governed slice queue (the wave command) and the dispatch guard
   read the same predicate. The design course marks one package of the plan as the slice; a plan
   without one is not ready for `submit-plan` under `feature` or `epic`.
5. **No PO step.** The release is automatic once the check is green; it adds no human gate.

## Consequences

A feature spends one short wave before the parallel breadth wave, and integration defects show up
at the start instead of at Verify. A product with no browser path uses an end-to-end test, so the
gate stays runner- and product-neutral. Plans written before this ADR need a slice mark before
their next `submit-plan`.
