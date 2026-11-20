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
| A. Architecture instruments | The design-tier verification of the file and module bounds is delivered ([document](architecture-bounds-verification-2026-11-19.md), eight PO decisions in section G.1). Built from its section F, all additive, read-compatible and report only: slice A (bytes and percentiles, class `context-cost`, module report, summary-first output; changes 1, 2, 4, 9), slice B (retire the default numbers 500 and 2,500, report imports outside the public contracts; changes 3, 7), slice C (optional `check-profile.json` and `dependency-edges.json`, suffix patterns in `excludedPaths`; changes 5, 6, 11), slice D (the briefing prints each allowed dependency's responsibility and first contracts, guidance in the design course, the PRD template and the happy path; changes 8, 10). Not built: the enforced byte ceiling (change 12, needs decision T1.1 and a policy version step), every refactoring or split of the Pipeline's own source (T3) | slices dispatched in this order: A, D and the documentation lane in parallel, then B, then C |
| B. Parallel by default | S1: the reminder and the three slicing nudges say that serial work on independent packages needs a one-line stated reason (they said the opposite); ADR-0102 amended. Tiles: the agent cap of MP-11 and the opt-in wording of T6, the one-writer-per-message wording, worktree isolation by default (needs the briefing generator to prepare the worktree route and the Claude worktree probe measurement, PO decision of 2026-11-18), the hard stop after a single-entry worktree list | S1 implementation complete in the build clone |
| C. Signing command visibility | S2: every signing step ends the message after the sentence and starts the wait as a background call whose exit wakes the next turn; a runner without that wake keeps the in-turn wait. Tile: the alternative "the tool prints the command first" | S2 implementation complete in the build clone |
| D. Acceptance by signature | ADR-0106 (proposed). Stage 1 code waits for the PO's release | draft |
| E. User documentation | `docs/usage.md` and `README.md` rewritten for an outside reader (clone-slice dispatch C33-DOC1); one sentence in the what's-new page that an existing system of CRM size is not claimed; the reader review of the committed documents | dispatch pending; reader review not run |
| F. Known red | S4: the consumer-safe-paths check (case AC-11) was red on the base; two allowlist entries with their stated reason | implementation complete in the build clone |
| G. Greenfield report of candidate 32 | arrives from the PO; its findings flow in before the stamp | pending |

## Not in candidate 33

0.7.1 items (Codex model and effort at dispatch, splitting a very large initial requirement into epics), the Antigravity parallel write race (needs a concrete failing case), `slice-queue defer` readable reasons (design change of an exported ledger, tile T13), the remediation of the Pipeline's own source (tile T3).

## Gates

Full Verify of the installed candidate on the PO's word; Critic suspended (PO 2026-11-16); native proof; PO acceptance. Candidate 33 is reported as "implementation complete, rehearsed; Full Verify and Critic not run; PO acceptance pending", never as done.
