# Handover: candidate 33 (implementation complete, rehearsed; not applied)

Written 2026-11-20. Read `docs/state.md` first, then this page; the candidate 32 handover ([handover.md](handover.md)) stays valid for everything it describes. The PO speaks German in chat; repository artifacts are English.

## 1. State

- Chain: `specs/sprint-alfred-epic/evidence/held-patches/c33-chain/po-apply-0.7-candidate33.sh` (22 patches plus one derived-files commit), built in a build clone on the stamped candidate 32 (`f0e0c21ed`), rehearsed clean in a fresh clone of the committed state (registration check 1235 suites, 0 unregistered; case-completion check 393 entries; documentation contracts, observation governance, language canon, the case-completion registry suite and the module-cluster check valid on the rehearsed tree). Patches 02 and 06 (signing-command visibility) can be dropped together; patch 14 (default size budgets), patch 19 (slice-queue wave verb), patch 22 (MP-11 and tooling-policy T6 aligned with the Operating Model, PO decision 2026-11-20) and patch 21 (the vendored-template layering, removes the one forbidden dependency of the boundary check; applies on top of patch 05) are droppable on their own. The remediation plan (`../architecture-remediation-plan-2026-11-20.md`) and its wave 1 in clones are in tile T18; the held extraction patch of the onboarding-continuity block is evidence only and is not in the chain (a protected-route edit is needed).
- Not applied, not stamped, not installed. Full Verify and Critic NOT run (PO 2026-11-16: Critic suspended; Full Verify on the PO's word). The reader review of the user documentation is NOT run. PO acceptance open. Never report candidate 33 as done.
- Own suites run green in the build clone: boundary check (46), briefing generator (207), Verify evidence producer (63), consumer-safe-paths (9), the slices' own suites.

Update 2026-11-20 (later): the PO APPLIED the first chain (24 patches, HEAD then `a29851ec1`). A SECOND chain, `specs/sprint-alfred-epic/evidence/held-patches/c33-chain-b/po-apply-0.7-candidate33-b.sh` (one patch: the splits of plan-spec-state-v2, worktree-lifecycle, session-requester-bridge and project-authority with kernel-list, threat-model and fixture-list entries; a protected-route change applied by the PO as the human operator), is rehearsed on the applied state (exit 0, registration 1235/0, case-completion 393). Tile T19. A THIRD chain, `specs/sprint-alfred-epic/evidence/held-patches/c33-chain-c/po-apply-0.7-candidate33-c.sh` (two patches, applied AFTER chain B: the full four-part split of session-requester-bridge with three pins that now read the facade and its parts, then the removal of the one-part support file), is rehearsed as B then C (exit 0, registration 1235/0, case-completion 393). Building it assumed the recommendation of T19 (pins may read facade plus parts); the PO has not answered it yet, so drop chain C if the pin change is refused. A FOURTH chain, `c33-chain-d/po-apply-0.7-candidate33-d.sh` (one patch, applied AFTER chain C, depends on it: the interim layering case R1 of the plan in the registered architecture-boundary-check suite; it lists 56 lib files that import scripts or hooks and fails on a new offender or a stale list entry), is rehearsed as B, C, D (exit 0, registration 1235/0, case-completion 393). The plan is corrected: the L3 groups overlap and touch protected source, so they run serially on the protected route. Findings of a consumer session: tile T20. Still unbuilt from the plan: the layering slices L2 and L3, the interim pin R1, the map transactions T1 and T2, the exception batches, the protected PS and HG series, the re-cut of the onboarding-v3 split, release evidence REL-1.

## 2. What the chain contains

| Lane | Content |
| --- | --- |
| Parallel by default | the reminder and the three slicing nudges say that serial work on independent packages needs a one-line stated reason; ADR-0102 amended |
| Signing command visibility | the sentence is the last text of the message and the wait is a background call whose exit wakes the next turn (own patch, droppable; cause unconfirmed, wake not live-tested) |
| Architecture instruments (report only) | bytes and percentiles, class `context-cost`, module report, summary-first output, imports outside public contracts, interface view of allowed dependencies in the briefing, "the project's line bound (default 1000)" in the happy path; after the PO's delegation (2026-11-20): the default numbers 500 and 2,500 no longer open `size-budget`, report-only reading of the optional `architecture/check-profile.json` and `architecture/dependency-edges.json`, the cut rule and size facts in the design course, the PRD template and the skeleton, two measuring scripts that print real numbers |
| Fan-out as the standard | read-only `slice-queue.mjs wave` verb (the prepared wave of independent ready slices with reasons for the others), the parallel reminder and slicing nudge name it, section "Fan-out is the default" in `workflow-dispatch.md` (tile T16: the stop-hook governor still defaults to shadow mode) |
| User documentation | `docs/usage.md` and the English README rewritten for an outside reader (German reference part follows), a section "File and module size", a what's-new sentence that an existing large system is not claimed |
| Acceptance by signature | ADR-0106 DRAFT (status proposed, nothing built), classified in the observation-doc inventory |
| Known red | consumer-safe-paths case AC-11 fixed (two allowlist entries with reasons) |

The three held-patch check tests w331, w332, w333 accept an already applied patch, so they do not turn red after the apply.

## 3. Open for the PO

All tiles are in [po-topics.md](po-topics.md) (T1 to T18): the eight bounds decisions T1.1 to T1.8 (the recommendations are built where they are report-only or additive, see T1), remediation of the Pipeline's own source (T3: not built), acceptance by signature (T4), the signing pattern (T5), parallel-by-default policy alignment and the fan-out governor mode (T6, T16), reader review (T7), Full Verify and Critic (T9), the greenfield report of candidate 32 (T11, pending), findings of the build and of a peer session (T15, T17). The plan: [candidate-33-plan-2026-11-20.md](../candidate-33-plan-2026-11-20.md).

## 4. Next steps

1. PO applies the chain with the one script; stamp and install only on the PO's word; read the installed version back.
2. Greenfield report of candidate 32: its findings flow into the next candidate (or into 33 before the stamp if the PO wants).
3. Reader review of `docs/usage.md` and `README.md` after the apply; Full Verify on the PO's word.
4. Decide T1.1 to T1.8 before any architecture rule that blocks is built; slice C (optional `check-profile.json` and `dependency-edges.json`, suffix patterns) and the retirement of the 500 and 2,500 defaults wait for those decisions.
