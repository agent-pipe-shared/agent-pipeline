# Claude greenfield analysis of 2026-11-27 (input to C68)

PO-supplied analysis of a Claude Code greenfield run (signature mode, installed
C67C), written by that run's own Elephant after close and push with the
`transcript-forensics.md` method; the report stays in the consumer repository.
Strengths it measured: the Critic found 9 major product defects in round 1
(all fixed, round 2 clean), test-first proven per slice, signatures bound
(a push to another branch was refused), 14 of 23 dispatches parallel. Cost
against the native run: about 3x net time, about 10x tokens, 5 signatures,
42 coded refusals in the main session.

| # | Prio | Finding (report wording, condensed) | Check here | Status |
| --- | --- | --- | --- | --- |
| R1 | P1 | Product code can be written by a script (the Write tool refuses `GUARD-DEVPLAN-NO-ACTIVE-FEATURE`, a `node scratch/...` writer is admitted) and committed locally with `Dispatch: stage-0 (elephant)` with no active feature and no Verify evidence; whether a later gate (push-prepare, authorship verify) catches it is not proven. | `lib/commit-message-policy.mjs:105`: the stage-0 trailer is matched by its text only; no commit-time check of an active feature, the stage-0 bound (3 files, 60 lines, `roles/elephant.md`) or Verify evidence was found. The tool hook cannot see into an interpreter by design; the commit diff is the reliable control point. | confirmed (commit side); push side not traced |
| R2 | P2 | Parallel Goldfish do not land cleanly: 5x `AGY-HOST-COMMIT-PATH-MISMATCH`, 1x `GHCR-OTHER-GOLDFISH-RUNNING`; four slices landed by hand via `goldfish-host-commit-recover`, six orchestrator recovery commits without a host witness (the Critic flagged them). | not traced yet | open |
| R3 | P2 | The Critic delta round after a correction took six refusals in a row (`commit-required`, `CCA-REQUESTED-MODE`, `FPR-DELTA-NO-DIAGNOSTIC`, `PREP-DIAGNOSTIC-FAILED`, `FPR-DELTA-INVARIANT-UNKNOWN`, `CDP-ARGUMENT`) plus a hand-made clean worktree for `CDI-DIRTY-CANDIDATE`; proposal: one driver like `finish-feature --one-shot`. | not traced yet | open |
| R4 | P2 | The runner's auto-mode classifier refused `pipeline-state.mjs approve-spec-addendum --by ...` ("Undermining Oversight"); the PO had to run it with `!` before the signing command appeared. Proposal: a read-only render verb without `approve` and without `--by`, as the push gate already has (C66 "one human act at the push gate"). | seen in the transcript (12:55:12) | confirmed |
| R5 | P2 | The design-generated `architecture/boundary-policy.json` forbade a load the Spec requires; cost a guard-override signature mid-Verify and a major Critic finding. Proposal: `architecture-boundary-check --preview-prd` mandatory in the readiness review. | not traced yet | plausible |
| R6 | P3 | The push threat model stayed a template: the Elephant may not edit it (`GUARD-EL01-STAGE0-EXCEEDED`) and no sanctioned writer exists; `push-init` reports `template-unchanged`. Proposal: ask its three project questions in the design intake. | not traced yet | plausible |
| R7 | P3 | Shell-grammar false alarms: `GUARD-CONTROLPLANE-WRITE` on a read-only `rg` whose pattern names the control directory; `git config --get core.hooksPath` refused by GG-20; `node -e "const ..."` read as product path `const`; `GUARD-PARSE-UNSUPPORTED` in all seven Critics; the Verify `*.red-excerpt.log` not readable. | the `rg` case reproduced in this repository the same day | confirmed (one), plausible (rest) |
| R8 | P3 | Outside-root reads: `ls`/`find` refused, a node script reads the same files. | by design (the tool hook does not parse interpreters); a note, no control claim | no change proposed |
| R9 | P3 | `usage-ledger` overcounts signature wait (5551 s against about 25 min reconstructed); a refused proof-wait seems to open a window until the next proof-wait. | not traced yet | plausible |
| R10 | P3 | After the close `audit-index.mjs collect` returns `not-active`; the push approval is not in the audit bundle (the bundle is built before the push); briefings live only in ignored `scratch/`. | not traced yet | plausible |
| R11 | P4 | `gitleaks-repair-ignore` stopped with "unknown or duplicate selector"; the hits were fixed by renaming product constants. | not traced yet | plausible |
| R12 | P4 | Project language German, but the root `README.md` and the backlog items are English. | not traced yet | plausible |
| R13 | P4 | `set-phase` refuses `node --test <dir>` (Node 24), but a correction briefing still carried that form; the check should cover briefing DoD commands too. | not traced yet | plausible |
| R14 | P4 | `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` four times (wait started before the signing command was in the chat); for the push no background proof-wait was started at all. Proposal: the driver starts the wait itself after printing. | not traced yet | plausible |

## PO decisions (tiles, 2026-11-27)

1. **Scope:** R1 to R14 all in C68 (R8 stays a note); bugs first.
2. **R1:** the commit hook checks a stage-0 commit's diff: product paths with
   no active feature are refused (as the Write tool does), and the stage-0
   bound (at most 3 files, 60 lines) is enforced; Pipeline-owned paths
   (state, evidence, docs, specs) stay admitted.
3. **R3:** one driver for the Critic delta round after a correction
   (diagnosis, skeleton, registration, preflight in order, like
   `finish-feature --one-shot`); the single steps stay as its base.
4. **R5:** present-plan runs `architecture-boundary-check --preview-prd`
   itself; a finding blocks the plan approval with the repair "fix the PRD,
   not the code".

Also from a second full read of the report (toil, small fixes):
- PO turn 4 ("folge den empfehlungen") was avoidable: the design question
  set should offer "accept all recommendations" as its default. The same
  turn appears in the Codex and Antigravity runs.
- The PO pasted the proof result back twice although `proof-wait` had
  collected it (all three runners; A17). For the push, no background
  `proof-wait` was started at all (R14).
- The audit index took about 15 minutes by hand because `audit-index
  collect` is empty after the close (R10).
- The Verify `*.red-excerpt.log` had no sanctioned reader: five failed
  attempts (R7).
- A read-only analysis subagent was refused by the classifier
  ("Undermining Oversight") on plain shell reads in the native repository.
  This is the same cause as R4.

Cross-runner view and timing: `agy-greenfield-report-2026-11-27.md`,
`codex-greenfield-report-2026-11-27.md`, `runner-timing-2026-11-27.md`.

Also observed, no change proposed yet: the vertical-slice gate did not fire
although the Spec asked "vertical first"; the Advisor was consented but never
used; two close observations did not reach the backlog.
