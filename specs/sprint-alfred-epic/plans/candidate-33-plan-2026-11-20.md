# Candidate 33 plan (2026-11-20)

Goal (PO 2026-11-20, set as the session goal): candidate 33 is made ready for the PO's apply in content, with Full Verify and Critic suspended (reported as "not run"). The main subject is the architecture topic; everything else that is open joins it. The PO is away: decisions are collected as tiles in [po-topics.md](c33/po-topics.md); a recommended option is built only where it is additive, read-compatible and never blocks a repository that is green today.

State words used below: implementation complete (built, own tests green, rehearsed), tile (waits for the PO), draft (document only), not run (suspended or not possible yet). Nothing here is PO-accepted.

## What "all open points" means

The handover of candidate 32 (section 2), the signing-command finding of 2026-11-20, the findings of a consumer session of the same day and the greenfield report of candidate 32 when it arrives. The roughly 400 open backlog items are not in candidate 33 (tile T2).

## Build route

Held-patch chain on the stamped candidate 32 (`f0e0c21ed` plus the verification document `482cf9108`): small Elephant commits in a build clone (stage-0 route, `Dispatch: stage-0 (elephant)`), larger lanes as clone-slice dispatches (a Goldfish edits a scratch clone and delivers a patch, its notes and its check; the Elephant applies the patch in the chain clone), then `export-held-chain.mjs`, `rehearse.mjs` and the registration and case-completion checks. The PO applies the chain with one script; stamp and install follow on the PO's word.

## Lanes

| Lane | Content | State |
|---|---|---|
| A. Architecture instruments | The design-tier verification of the file and module bounds is delivered ([document](architecture-bounds-verification-2026-11-19.md), eight PO decisions in section G.1). Planned from its section F, only what is additive, read-compatible, report only and decides nothing the PO still has to decide: slice A (bytes and percentiles, class `context-cost`, module report, summary-first output; changes 1, 2, 4, 9), then slice B (report imports outside the public contracts; change 7 only), and slice D (the briefing prints each allowed dependency's responsibility and first contracts, and the happy path says "the project's line bound (default 1000)"; change 8 and the neutral part of change 10). Not built, tiles: retiring the default numbers 500 and 2,500 (change 3, it changes a published default), the optional `check-profile.json` and `dependency-edges.json` files and suffix patterns (changes 5, 6, 11, two plugin versions could differ in their blocking verdict), the cut rule and the size figures in the design course, the PRD template and the skeleton (change 10, they tell every project's agents before decision T1.1 is taken), the enforced byte ceiling (change 12), every refactoring or split of the Pipeline's own source (T3) | implementation complete in the chain (clone-slice dispatches C33-AFA, C33-AFD, C33-AFB; after the PO's delegation of 2026-11-20 also C33-AFE (retire the default budgets), C33-AFF (report halves of the two optional files), C33-AFG (cut rule and size facts in the design texts) and C33-AFM (measuring scripts); the usage section by the Elephant); suffix patterns, schema files and the enforced byte ceiling are not built (tiles); own suites green, rehearsed; no Critic, no Full Verify |
| B. Parallel by default | S1: the reminder and the three slicing nudges say that serial work on independent packages needs a one-line stated reason (they said the opposite); ADR-0102 amended. PO 2026-11-20 made fan-out the standard: the read-only `slice-queue.mjs wave` verb returns the prepared wave, and the reminder, the nudge and `workflow-dispatch.md` name it (patch 19, tile T16). Tiles: the agent cap of MP-11 and the opt-in wording of T6, the one-writer-per-message wording, worktree isolation by default (needs the briefing generator to prepare the worktree route and the Claude worktree probe measurement, PO decision of 2026-11-18), the hard stop after a single-entry worktree list | S1 implementation complete in the chain |
| C. Signing command visibility | S2: the sentence is the last text of the message and every signing step starts the wait as a background call whose exit wakes the next turn; a runner without that wake keeps the in-turn wait. Its own patch of the chain, droppable: the cause is not confirmed and the wake was not live-tested for the proof wait (tile T5). Tile: the alternative "the tool prints the command first" | S2 implementation complete in the chain (reworded once); the wake is not live-tested |
| D. Acceptance by signature | ADR-0106 (proposed). Stage 1 code waits for the PO's release | draft |
| E. User documentation | `docs/usage.md` and `README.md` rewritten for an outside reader (clone-slice dispatch C33-DOC1); one sentence in the what's-new page that an existing system of CRM size is not claimed; the reader review of the committed documents | implementation complete in the chain (C33-DOC1, links checked by a throwaway script, the what's-new sentence and the section on file and module size by the Elephant); reader review not run |
| F. Known red | S4: the consumer-safe-paths check (case AC-11) was red on the base; two allowlist entries with their stated reason | implementation complete in the chain |
| G. Greenfield report of candidate 32 | arrives from the PO; its findings flow in before the stamp | pending |

## Not in candidate 33

0.7.1 items (Codex model and effort at dispatch, splitting a very large initial requirement into epics), the Antigravity parallel write race (needs a concrete failing case), `slice-queue defer` readable reasons (design change of an exported ledger, tile T13), the remediation of the Pipeline's own source (tile T3).

## Gates

Full Verify of the installed candidate on the PO's word; Critic suspended (PO 2026-11-16); native proof; PO acceptance. Candidate 33 is reported as "implementation complete, rehearsed; Full Verify and Critic not run; PO acceptance pending", never as done.
