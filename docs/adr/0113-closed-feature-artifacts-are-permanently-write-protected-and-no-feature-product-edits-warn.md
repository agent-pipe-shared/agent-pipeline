# ADR-0113: closed-feature artifacts are permanently write-protected and product edits with no active feature warn

> Agent-Pipeline · Sprint Alfred · 2026-11-21 · candidate 34

**Status:** accepted (2026-11-21). Decided by the PO on Antigravity greenfield finding F2 (`backlog/items/2026-11-21-antigravity-greenfield-findings-for-candidate-34.md`). Built in candidate 34: `lib/guard-devplan-policy.mjs` and `hooks/guard-devplan.mjs`.

## Context

`guard-devplan` previously treated an absent `activeFeature` in Pipeline State as a silent no-op (`exit 0`, no message) and checked plan/spec immutability only for the currently active feature. After `close-feature` cleared `activeFeature` in the Antigravity greenfield run, both product source files and the sealed `spec.md`, PRD, and acceptance record of the closed feature became silently writable again, and remained writable under `specs/` once a later feature started because `specs/` is a default exempt prefix.

## Decision

1. **Permanent write-protection for closed-feature artifacts (`GUARD-CLOSED-FEATURE-ARTIFACT`).** For every entry in `state.closedFeatures`, its PRD (`entry.planPath` and `specs/<id>/prd.md`), its specification (`specs/<id>/spec.md` and `dirname(entry.planPath)/spec.md` under `specs/`), and its acceptance record (`specs/<id>/acceptance.md` and `specs/<id>/evidence/human-acceptance.md`) are permanently write-protected in both the Edit/Write hook (`hooks/guard-devplan.mjs`, `exit 2`) and the shell/verdict lane (`devPlanGateVerdict`, `verdict: "block"`), whether `activeFeature` is absent or another feature is active.
2. **Product-code edit warning when no feature is active (`GUARD-DEVPLAN-NO-ACTIVE-FEATURE`).** When Pipeline State exists and `gates.dev-plan` is active (`blocking` or `warn`) with no `activeFeature`:
   - routine work between features — handover and documentation (`docs/`), backlog (`backlog/`), new draft feature folders (`specs/`), state/config (`.claude/`, `.agent-pipeline/`), scratch (`scratch/`), close records (`HISTORY.md`, `telemetry/`), onboarding scaffold paths, and configured `exemptPaths` — remains silently admitted (`exit 0`, no warning);
   - edits to product paths are admitted (`exit 0` / `verdict: "allow"`) with an explicit warning (`GUARD-DEVPLAN-NO-ACTIVE-FEATURE`) naming feature start (`set-feature` + `submit-plan`) or a `mini` change (`submit-plan --profile mini`).
3. **Close-commit compatibility preserved.** At the staged-commit boundary (`stagedCommit: true`), the close commit that records `closedFeatures` alongside `acceptance.md` is not obstructed by the edit-time closed-artifact guard.

## Consequences

- Sealed PRDs, specifications, and acceptance records of completed features can no longer be overwritten after `close-feature` or during subsequent features.
- Ad-hoc edits to product code between features remain unblocked as requested by the PO while surfacing an explicit reminder to open a feature or `mini` course, and routine handover/backlog/documentation maintenance stays silent.
