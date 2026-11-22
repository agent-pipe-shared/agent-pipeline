# ADR-0116: Re-Critic Delta Scope Boundary and Auto-Stripped Authorship Evidence

- **Status:** Accepted
- **Date:** 2026-11-22
- **Deciders:** Product Owner, Pipeline Architecture

## Context

Greenfield end-of-feature reviews on Codex and Claude exhibited excessive Re-Critic delta rounds compared to Antigravity:

1. **Asymmetric template slicing across carriers:** `criticTemplateBody()` strips everything above `COPY EVERYTHING BELOW THIS LINE` when building Claude and Codex briefings, whereas Antigravity receives the 9-line reference envelope and reads `templates/prompts/critic-review.md` from line 1. The Re-Critic delta-only scope rule lived only in Coordinator item 4 above the copy marker, while Phase A below the marker received `AC_IDS: "all in the spec"` and instructed the Critic to flag `"listed files untouched"` even on `Review ordinal >= 2`.
2. **Hardcoded `DISPATCH_LIST_PATH: "none"` causing `trajectory_verdict: "not verifiable"` round failures:** `renderBody()` (used only for Claude and Codex) hardcoded `DISPATCH_LIST_PATH: "none (no stripped dispatch record is among the evidence paths)"`. Strict models followed the authorship note literally and emitted `trajectory_verdict: "not verifiable"`, which `critic-round-pass.mjs` grades as a round failure even when `findings` has zero blockers and zero majors.

## Decision

1. **Move the Re-Critic delta boundary into the Critic-visible body (`## Phase A`):** When `Re-critic (MP-07)` and `Review ordinal >= 2` are present, the Critic examines only the enumerated delta commits, their fixes, and direct regressions in touched call paths, without re-auditing untouched cleared criteria or flagging untouched spec files outside the delta.
2. **Auto-strip matching dispatch records during `prepare-dispatch.mjs critic`:** Matching repository dispatch records for the reviewed commit range are stripped via `stripDispatchRecordForCritic()` into `scratch/critic-briefing/<range>/stripped-dispatch/*.stripped.json` and wired into `DISPATCH_LIST_PATH`.
3. **Delta round authorship fallback:** On `Review ordinal >= 2`, `renderBody()` scopes `AC_IDS` to touched criteria/regressions and, when no stripped projection exists on disk, instructs the Critic to verify `Dispatch:` commit trailers alongside deterministic verify evidence rather than failing the round with `trajectory_verdict: "not verifiable"` solely for absent stripped projections.

## Consequences

- **Positive:** Eliminates false `trajectory_verdict: "not verifiable"` round failures and whole-spec re-hunts on Codex and Claude delta rounds, aligning all three runners on the "one full Critic, then diff-only Re-Critic" contract.
- **Negative / Trade-offs:** Editing `templates/prompts/critic-review.md` updates the vendored copy and `codex-isolated-critic-protected-preimage.v1.json` in lockstep.

## Rejected Alternatives

- **Relax `critic-round-pass.mjs` to pass `not verifiable` globally:** Rejected; full rounds with genuinely unverifiable evidence must continue to fail closed.
