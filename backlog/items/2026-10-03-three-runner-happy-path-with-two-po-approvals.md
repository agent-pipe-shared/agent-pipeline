---
schema: pipeline.backlog-item.v1
id: pipeline.three-runner-happy-path-with-two-po-approvals
type: requirement
owner: pipeline
status: closed
created: 2026-10-03
source: "PO requirement after the 0.7.0 three-runner greenfield tests (local mini HTML game), 2026-10-03; Codex run needed several signatures, Claude run needed two guard-override signatures (docs/pipeline-analyse-greenfield.md in the Claude test repo, section 4)."
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 3cb138f8e8c34ab161d433f0d4aed6fd445e8c27
closure_evidence: plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs
---

# All three runners walk the happy path without detours and with two PO approvals

## Description

**PO requirement (hard):** on the happy path, Claude, Codex and Antigravity each
complete onboarding, design, Advisor, plan approval, implementation and push
without detours. The PO is asked for exactly **two** approvals or signatures:
the plan approval and the push approval. Guard overrides, recovery
ceremonies or repeated signatures caused by product defects are not part of
the happy path.

Observed 2026-10-03:

- Codex needed several signatures. It was "definitely not a happy path".
- Claude needed two guard-override signatures before the plan approval was
  ever reached, and one of them was burnt by a changing request digest.
- Antigravity could not complete the design at all.

**PO clarification (2026-10-03, later):** on a design the PO gives exactly
**one** final approval, as a signature or in chat depending on the mode.
Intermediate design-phase mutations are agent work and need no PO
confirmation. Live counter-example in the Agent-Pipeline session: after a
design-source change, `pipeline-state inspect` emitted `reopen-design` with
`requiresConfirmation: true`, and `submit-plan` was blocked by
`PO-PROFILE-RECEIPT-STALE` until a confirmed profile-receipt repair.

## Acceptance

- One end-to-end greenfield scenario per runner (Claude on Windows, Codex,
  Antigravity) reaches a pushed feature branch with exactly two PO proofs or
  confirmations recorded and zero guard overrides.
- Any additional PO interaction on that path is a test failure that names its
  cause.
- Related items:
  `2026-09-28-plan-submission-must-not-require-separate-po-approval.md`,
  `2026-09-29-greenfield-design-course-cost-and-proportionality.md`,
  `2026-10-03-feature-branch-push-admitted-without-signature-approval.md`.

## Observed 2026-10-17: Codex WSL greenfield stops after plan approval (blocker for 0.7.0)

Source: PO-supplied forensic analysis of the Codex greenfield run on WSL, installed
plugin `0.7.0+codex.20261017214948.d6f4d76`, finding P0-1 (confirmed).

- The plan was approved and the implementation phase began, but the delivery course
  could not be read: `SQ-DELIVERY-STATE-UNAVAILABLE`. No valid `slice-queue.json` existed;
  the continuity queue still stood on `initial-planning/review-goal` without a dispatch.
- Source cause: `resolveGovernedItemQueue` (`plugins/pipeline-core/lib/native-goldfish-host-state.mjs`)
  reads `<plan dir>/slice-queue.json`; a missing file throws inside the `try` and is
  reported as the generic `SQ-DELIVERY-STATE-UNAVAILABLE`, not as an absent course with a
  repair action.
- The documented repair route, the course writer `prepareGovernedItemQueue`, cannot repair
  this approved package:
  - its criterion locator must parse an `AC-n` form from the original Spec, and the
    parser (`lib/critic-accepted-contract.mjs`) only knows certain English table and
    paragraph forms; the signed German Spec uses a two-column table with numbered
    `n / R-n` rows;
  - the item briefing accepts check files ending `.test.mjs` / `.test.cjs`
    (`lib/native-goldfish-host-return.mjs`), while the project's Spec and tests use
    `.test.js`.
- Result: an approved greenfield feature cannot reach its first implementation dispatch,
  and there is no walkable recovery.

Added acceptance (0.7.0, blocker):

- After plan approval with no course yet, the delivery state reports a typed absent-course
  result (not `SQ-DELIVERY-STATE-UNAVAILABLE`) with an exact, agent-executable repair action.
- The course writer binds criteria of an approved Spec without reformatting the signed
  bytes: numbered table rows (`n`, `R-n`) and non-English headings are admitted; check
  files follow the project's own test convention (`.test.js` admitted).
- Plan readiness (before the PO approval) proves the delivery hand-off with the generated
  sources (criterion locators, check paths, dispatch admission), so the failure cannot
  first appear after approval.
- A pin drives: approved German-table Spec with `.test.js` checks -> course written ->
  first item dispatch admitted; and the absent-course repair route end to end.

## Observed 2026-10-18: AGY greenfield, design signature took two PO attempts (F-03)

Source: PO-supplied forensic analysis of the Antigravity greenfield run on WSL
(`scratch/pipeline-analyse-greenfield_agy_20261026.md`, finding F-03, improvement 2),
installed `pipeline-core` 0.6.2.

- The agent handed the PO a long `sign-intent ... && node -e 'import(...)'` chain. It
  wrapped on paste and failed. The second attempt signed, but importing
  `po-human-approval.mjs` through `node -e` ran its CLI block and broke the proof copy, so
  the agent copied the proof out of the key directory by hand.
- `sign-intent` showed the PO `no recorded request resolves for this digest
  (HGO-RECORD-DIGEST-MISMATCH)` for an ordinary design approval.
- Re-check against 0.7.0 (2026-10-18):
  - The CLI block is now guarded (`isDirectInvocation`, `scripts/po-human-approval.mjs`).
  - The design approval is already one PO command. `present-plan` prints
    `po-human-approval.mjs sign-intent --request scratch/design-approval-request-<sha>.json`
    (`scripts/pipeline-state.mjs`, around line 11031). That command writes
    `scratch/design-approval-proof-<sha>.json`, which `approve-plan` reads.
  - The "no recorded request" text (`compactSigningDisclosure`, `po-human-approval.mjs`
    around line 480) appears only for the bare `sign-intent --intent-sha256` form or an
    unknown request schema. In the observed run the agent handed over the wrong form.

Added acceptance (0.7.0, minor; toil, PO 2026-10-18):

- Every doc and every rendered next action hands the PO the `--request` form for a design
  approval, never `--intent-sha256`. A pin asserts that the design-approval PO output
  carries no guard-override warning.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:**
- **Rationale:**
- **Assignment (if accepted):**
- **Date:**

### Agent measurement of the added 0.7.0 acceptance (2026-10-22)

The pin `plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs` now states the added acceptance
with one real case per point (re-counted 2026-10-22 on the Linux host after the generator cases: 21 cases, 17 pass, 0 fail, 1 typed skip
for the per-runner host run, 3 typed todo; evidence `scratch/evidence/j4-three-runner-pin.txt` of the dispatch ALF-J4-3RUNNER clone):

- Typed absent course with a repair: delivered (`SQ-DELIVERY-COURSE-ABSENT`, repair names the governed course writer and `slice-queue.json`;
  an unsafe course file still fails closed as `SQ-DELIVERY-STATE-UNAVAILABLE`). The repair is prose naming the writer, not an argv action.
- Course writer for German-table Specs and `.test.js` checks: PARTLY delivered. The criterion parser the writer re-runs
  (`parseAcceptedCriticCriterion`, via `scanAcceptedCriterionRows`) binds numbered and `R-n` rows under `Abnahmekriterien`, and `.test.js`
  is admitted. NOT met: the shipped briefing generator `scripts/dispatch-briefing.mjs` (`findCriterionOccurrences`, table branch) matches
  only a first cell exactly equal to the `AC-n` id, so `--criterion AC-1` on a `Nr. | Kriterium` table with rows `1` / `R-2` is refused
  `DBG-CRITERION-MISSING` while plan readiness reports `PLR-HANDOFF-READY` for the same Spec; the first item dispatch of such a Spec is
  unreachable. Typed todo in the pin (owner Coordinator, due 2026-10-31); not built in this dispatch.
- Delivery hand-off at plan readiness: `lib/plan-handoff-readiness.mjs` is delivered and tested (accepts a normative criterion row, reports
  `PLR-HANDOFF-NO-CRITERION` for none), and the briefing generator refuses a missing criterion early with the supported shapes. But no code
  calls the inspection: `submit-plan` and `present-plan` in the protected `scripts/pipeline-state.mjs` do not invoke it, so the failure can
  still first appear after approval. Deferred to 0.7.x by PO decision D85; typed todo in the pin (owner Coordinator, due 2026-10-31).
- Onboarding answers surviving the restart: the intake record holds the Git author, language and profile and a fresh process reads
  them back, and no restart plan is offered before the record is complete. Not met: after the record holds the Git author the next
  inspection still publishes `gitAuthorName`/`gitAuthorEmail` as pending asks (language is honoured). Typed todo, blocked on a design
  call; `lib/project-onboarding-v3.mjs` is exactly at its architecture line bound, so code must move out before any line is added.
- Not covered: the per-runner end-to-end runs (host evidence), the fix for the two todo points, PO acceptance.

## Observed 2026-10-20: Codex WSL greenfield, second run (major)

Source: PO-supplied forensic analysis of a Codex greenfield run on WSL
(`scratch/pipeline-analyse-greenfield_codex2_20261020.md`), installed `pipeline-core`
`0.7.0+codex.20261020064459.a8ddf85`, chat approval mode. The run never reached the first
implementation dispatch. The PO puts the report's blockers and majors into the next candidate (D64).

- After the restart the session asked the PO for the Git author again, although it was answered
  before the restart, and the manual intake capture lost the author arguments while language and
  profile survived. Submission and presentation actors were then asked one by one.

Added acceptance (0.7.0, major, D64):

- Every onboarding answer, the Git author included, survives the restart in one typed intake
  record that is checked for completeness before the restart is offered; the next session asks for
  none of them again.
- The actor attribution that submission and presentation need is asked once, bundled with the
  other required answers where the policy allows; no name is taken from Git as PO authority.

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **HOST-SESSION-NEEDED** — One end-to-end greenfield run each on Claude, Codex and Antigravity reaching a pushed branch with exactly two PO proofs is missing
  Three authenticated host sessions (Claude Windows, Codex, Antigravity app) with the PO giving exactly the plan and push approvals; agents may not drive model turns or sign. Observed: pushed feature branch, two proofs, zero guard overrides. The 2026-10-17 Codex WSL P0-1 delivery-state defect must be fixed in source first.

## Reconciled 2026-10-23

Text sweep K60-BACKLOG-TEXT-SWEEP-4. The section "Agent measurement of the added 0.7.0 acceptance (2026-10-22)" above
stays as history; its count and three bullets are superseded. Fresh count, run alone on 2026-10-23 with `node --test` over
`plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs`: 22 cases, 21 pass, 0 fail,
1 skipped, 0 todo (the skip is case E, the per-runner end-to-end host run, typed `E-HOLD`).

- "re-counted ... 21 cases, 17 pass, 0 fail, 1 typed skip ... 3 typed todo": now 22 / 21 / 0 / 1 / 0 as above. No todo
  case is left in the pin.
- "Course writer for German-table Specs and `.test.js` checks: PARTLY delivered ... NOT met: the shipped briefing
  generator ... refused `DBG-CRITERION-MISSING`": delivered. Commit `74055b194` (2026-10-22) made the table branch of
  `findCriterionOccurrences` in `scripts/dispatch-briefing.mjs` accept a numbered or `R-n` row of a two-column table; the
  typed todo became the strict case "the briefing generator binds a numbered or R-n row of a two-column German table".
- "Delivery hand-off at plan readiness ... no code calls the inspection ... Deferred to 0.7.x by PO decision D85":
  superseded by D134 (2026-10-22, `specs/sprint-alfred-epic/plans/po-decisions-2026-10-18.md`; amends D85), which pulled the
  hand-off into 0.7.0. `scripts/pipeline-state.mjs` now calls `inspectPlanDeliveryHandoff` and `planHandoffRefusal` in the
  `submit-plan` and `present-plan` handlers (not in `approve-plan`). Commit `3bbbaafca` (2026-10-22) added the refusal text
  and the strict wiring case "submit-plan and present-plan call the plan-readiness hand-off inspection"; that commit's
  cases are green only with the protected `pipeline-state.mjs` wiring, which is present in this tree.
- "Onboarding answers surviving the restart ... Not met: ... still publishes `gitAuthorName`/`gitAuthorEmail` as pending
  asks": delivered under D98 (2026-10-22, same decisions file). Commit `fccaf118d` (2026-10-22): an intake record that
  holds the Git author counts as resolved, the author readers moved to `lib/project-onboarding-v3-author-identity.mjs`
  (the line-bound blocker is gone), and the strict cases "the answers live in one typed intake record ..." and "the next
  session does not ask again for an answer the intake record already holds" pass.
- "Not covered: the per-runner end-to-end runs, the fix for the two todo points, PO acceptance": the fixes for the two
  todo points are built (above); the per-runner end-to-end runs and PO acceptance stay not covered.

The Triage block above stays empty: D134 and D98 settle single clauses, and this sweep located no decision that settles
the item as a whole. The status stays `open`.

## Triage 2026-10-23 (PO decision)

Keep open. The per-runner end-to-end happy path with exactly two PO proofs is accepted in the PO's Greenfield test on Claude, Codex and Antigravity; no further agent work is owed before that run.

Source: PO decision tiles of 2026-10-23, batch 10 (`specs/sprint-alfred-epic/plans/po-decisions-2026-10-23-tiles.md`, row 16 triage).
