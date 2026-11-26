# The Critic fallback acknowledgement rides on the design signature

> Agent-Pipeline · Sprint Alfred · as of 2026-11-26

> **Accepted as ADR-0123 on 2026-11-26.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO in a
> tile on 2026-11-25 after the greenfield 070_10 reports.

**Status:** accepted (2026-11-26)

**Amends:** [ADR-0110](0110-a-critic-round-or-split-entry-may-be-skipped-by-a-po-exception.md) and
the caller-authored Critic acknowledgement it relies on: the acknowledgement may be given early.

## Context

In one run the native Critic route was unavailable on the host (a child stdio error), so the
instruction-bound fallback needed a separate PO acknowledgement signature. It surfaced only about
1.9 hours into Verify and Critic, while the PO was away.

## Decision

1. The native Critic route is probed at bootstrap or before the design approval, not first at
   Critic preparation.
2. When the probe shows the fallback will be needed, the design approval binding carries an
   optional Critic fallback acknowledgement, so the one design signature covers it. The close
   accepts that acknowledgement in place of a separate one.
3. If the route observed at Critic time differs from the acknowledged one, the separate
   acknowledgement is asked again.

## Consequences

The run asks the PO once less in the middle of implementation. An approval without the optional
field behaves as before.
