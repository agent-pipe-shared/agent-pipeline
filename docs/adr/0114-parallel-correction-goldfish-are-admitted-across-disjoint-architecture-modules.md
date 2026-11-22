# ADR-0114: Parallel Correction Goldfish Are Admitted Across Disjoint Architecture Modules

- **Status:** accepted
- **Date:** 2026-11-21
- **Deciders:** Product Owner
- **References:** `docs/operating-model.md` §4 step 5, `PIPELINE_FLOW.md`, `plugins/pipeline-core/lib/correction-module-scope.mjs`, `plugins/pipeline-core/lib/dispatch-briefing-build.mjs`, `plugins/pipeline-core/scripts/dispatch-briefing.mjs`, `backlog/items/2026-11-21-antigravity-greenfield-findings-for-candidate-34.md` (F5b)

## Context

In the batch-Critic delivery model, one fresh Correction Goldfish owns the coherent repair of all accepted Critic findings in a frozen delivery batch. That rule prevents uncoordinated per-finding edits on shared files and preserves batch review lineage.

During the 2026-11-21 Antigravity greenfield run on Candidate 33 (`F5b`), the Critic's findings fell cleanly into three distinct architecture modules whose owned paths were disjoint. Running three module-scoped Correction Goldfish in parallel across worktrees repaired all findings in one wave and passed the single integrated delta Critic review cleanly, whereas serializing all three modules into one worker would have risked tool-budget exhaustion and tripled wall-clock latency.

Without a mechanical boundary check, however, allowing arbitrary parallel correction slices would re-open cross-module collisions and unowned file edits.

## Decision

1. **Single Correction Goldfish remains the default.** When any Critic finding crosses module boundaries, touches unowned or ambiguously owned paths, or the repository has fewer than two architecture-owned modules, one fresh Correction Goldfish owns the entire batch's findings, tests, fixes, and targeted checks.
2. **Parallel module-scoped Correction Goldfish are admitted under disjoint architecture ownership.** When every finding in each slice is local to a single module and architecture ownership (`architecture/map` or `modulePlan`) separates the modules without overlapping `ownedPaths`, parallel Correction Goldfish (one per affected module) may be dispatched for that round and integrated before the single batch correction-diff Critic review.
3. **Mechanical briefing check (`parallelCorrection: true` / `--parallel-correction`).** `dispatch-briefing.mjs` (`binding`, `build`, `probe`) validates parallel correction briefings via `lib/correction-module-scope.mjs`:
   - Requires an architecture ownership cut of at least two modules (`DBG-CORRECTION-OWNERSHIP-REQUIRED`).
   - Requires every path in `allowedPaths` to resolve unambiguously to a single module (`DBG-CORRECTION-MODULE-UNOWNED`, `DBG-CORRECTION-CROSSES-MODULES`).
   - Refuses overlapping module `ownedPaths` or a running sibling dispatch touching the same module (`DBG-CORRECTION-MODULE-OVERLAP`).
4. **Batch review lineage stays intact.** Parallel module corrections integrate into one candidate before a single correction-diff Critic review over `(priorReviewedCandidate..newIntegratedCandidate]`; they never split or reset the batch review course.

## Consequences

- Multi-module feature batches whose Critic findings are module-local repair in parallel at bounded per-slice context cost while keeping one integrated delta Critic review.
- Any slice that reaches across modules or lacks separated ownership is refused at briefing time with a concrete repair pointing back to single-owner batch correction.

## Discarded Alternatives

- **Keep strict single Correction Goldfish unconditionally:** forces large multi-module correction rounds through sequential budget grants despite clean module boundaries.
- **Allow per-finding parallel Correction Goldfish without architecture ownership verification:** permits two slices to collide semantically inside one module even when their declared file lists look disjoint.

## Resubmission

Revisit only if module contract-level coupling requires cross-module lockstep checks beyond `ownedPaths` separation.
