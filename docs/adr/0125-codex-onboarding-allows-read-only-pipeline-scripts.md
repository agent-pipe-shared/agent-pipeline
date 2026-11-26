# Codex onboarding allows read-only Pipeline scripts

> Agent-Pipeline · Sprint Alfred · as of 2026-11-26

> **Accepted as ADR-0125 on 2026-11-26.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO in a
> tile on 2026-11-26 after the greenfield 070_10 reports.

**Status:** accepted (2026-11-26)

**Keeps:** the decision of 2026-11-08 that the Codex sandbox stays strict.

## Context

In one Codex run 255 automatic reviewer checks (about 22.6 million tokens, about 13 minutes and one
8-minute stall) came from Pipeline scripts that only read state, running as escalated commands.

## Decision

1. Codex onboarding ships a Pipeline-owned rules file that admits a fixed list of read-only
   Pipeline script verbs (status, inspect, readback, probe and similar) without escalation.
2. Every script call that writes state, signs, commits or pushes stays escalated; the list is
   closed and names verbs, not whole scripts.
3. The sandbox mode itself is unchanged.

## Consequences

Pure reads no longer cost reviewer turns on Codex. The host layout check admits the new rules file
in the project's Codex directory. The behaviour is proven only on a Codex host.
