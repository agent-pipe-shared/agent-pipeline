---
schema: pipeline.backlog-item.v1
id: pipeline.adr-from-spec-decisions-after-0-7-0
type: workflow-improvement
owner: pipeline
status: open
created: 2026-11-10
source: Greenfield report reconciliation; PO tile 2026-11-10 places it after 0.7.0
sprint: batman
done_when: manual
---

# Architecture decisions made in a Spec do not become ADRs

## Description

A Spec records design decisions that a consumer project would want as ADRs. Nothing turns them into ADRs, so the reasoning stays inside one feature package.

## Decision

PO tile 2026-11-10: after 0.7.0.

## Done when

The PO decides whether and how Spec decisions are proposed as ADRs, and that decision is carried out.

## Triage

- **Decision:** deferred — post-0.7.0 (moved to `sprint: batman` at Sprint Alfred pre-release closure).
- **Date:** 2026-11-23
