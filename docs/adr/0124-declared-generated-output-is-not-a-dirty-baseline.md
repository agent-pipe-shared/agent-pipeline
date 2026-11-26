# Declared generated output is not a dirty baseline

> Agent-Pipeline · Sprint Alfred · as of 2026-11-26

> **Accepted as ADR-0124 on 2026-11-26.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO in a
> tile on 2026-11-25 after the greenfield 070_10 reports.

**Status:** accepted (2026-11-26)

## Context

In one run a shared generated build output serialised two corrections with disjoint write scopes:
the dirty output stopped the second dispatch with a dirty-baseline refusal, and the orchestrating
session rebuilt the output itself in an orchestrator commit. In another run the orchestrating
session committed generated output under a stage-0 trailer.

## Decision

1. A dispatch package may declare generated paths. A declared generated path does not count as a
   dirty baseline at dispatch start.
2. One build-last step regenerates the declared output: a Goldfish or a deterministic build command
   named in the package, never the orchestrating session.
3. The orchestrating session builds no product output, in line with EL-01 and
   [ADR-0119](0119-a-product-edit-with-no-active-feature-is-refused.md).

## Consequences

Disjoint corrections no longer wait for each other because of shared generated output. A package
without the field behaves as before.
