---
schema: pipeline.backlog-item.v1
id: pipeline.lifecycle-coordination-commands-refused-as-implementation-writes
type: defect
owner: pipeline
status: open
created: 2026-10-03
source: "Claude/Windows greenfield analysis 2026-10-03 (Claude test repo docs/pipeline-analyse-greenfield.md, findings V-1, V-4, V-6, V-8) and the Agent-Pipeline Claude/Windows session of the same day."
sprint: batman
done_when: manual
---

# Lifecycle coordination and read-only tooling are refused as implementation writes

## Description

In `draft` and `awaiting-approval`, the dev-plan gate classifies Pipeline
coordination commands and read-only tooling as implementation writes
(`GUARD-DEVPLAN-SHELL`, lanes `opaque-script-execution`, `git-working-tree-write`,
`write-command`). The design course can therefore not be finished without
guard overrides, which costs PO signatures that have no gate meaning.

Observed instances:

| Case | Lane | Source |
|---|---|---|
| `pipeline-state continuity-cas` (the only route to register the authoring dispatch the course demands) | opaque-script-execution | Claude analysis V-1, T:956/T:982 |
| `integrate-final` to finish a registered dispatch before `submit-plan` (`PLAN-SUBMIT-CONTINUITY-BUSY`) | opaque-script-execution | V-4, T:1090 |
| `cancel-submitted-plan` | refused | Claude analysis §5, T:961 |
| Advisor producer invoked directly | refused | V-2, T:1108 |
| Onboarding scaffold commit (`.gitignore`, `AGENTS.md`, `architecture/`, `pipeline.user.yaml`, `project/`) refused by commit-msg hook in draft | commit hook | V-6, T:400 |
| Read-only `node scratch/forensics.mjs` | opaque-script-execution | V-8, T:1227 |
| Mandatory bootstrap preflight with forward-slash or `${PIPELINE_PLUGIN_ROOT}` spelling | opaque-script-execution | V-7; item `2026-10-03-draft-phase-guard-blocks-mandatory-bootstrap-preflight.md` |
| `node harness/scripts/check-observation-governance.mjs`, the checker the F6 recovery itself prescribes | opaque-script-execution | Agent-Pipeline session 2026-10-03 |
| `git stash list` | git-working-tree-write | item `2026-10-03-git-stash-list-classified-as-working-tree-write.md` |
| Inventory repair in `governance/observation-doc-governance.json` needed by the F6 recovery | write-command | Agent-Pipeline session 2026-10-03 |

## Acceptance

- Lifecycle coordination commands that a Pipeline `inspect`/`nextAction`
  emits are never opaque implementation writes. They are admitted by closed
  argv identity in every phase where they are offered. Spelling (backslash,
  forward slash, MSYS) is normalised before matching.
- Read-only scripts under `scratch/` and repository checkers that a recovery
  path prescribes are admitted as read-only execution.
- Onboarding scaffold paths are committable in every phase, or onboarding
  commits them itself.
- The governed repair a typed recovery (such as F6) prescribes is reachable
  without a guard override.
- A design-course end-to-end test on Windows (Git Bash) reaches `present-plan`
  with zero overrides.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:**
- **Rationale:**
- **Assignment (if accepted):**
- **Date:**

## Observed 2026-10-18: real greenfield project, Claude on WSL (PF-09)

In lifecycle `draft`, a read-only check script under `scratch/` (validating the architecture
block of a design source with `parseArchitectureDesign`) was refused as
`opaque-script-execution`; only a human override was offered. Deterministic self-checks of
design sources before `submit-plan` are therefore impossible for the agent. Guard path:
`guard-devplan` via `guard-lifecycle-ready`.

## Observed 2026-10-20: Codex WSL greenfield, second run (major)

Source: PO-supplied forensic analysis of a Codex greenfield run on WSL
(`scratch/pipeline-analyse-greenfield_codex2_20261020.md`), installed `pipeline-core`
`0.7.0+codex.20261020064459.a8ddf85`, chat approval mode. The run never reached the first
implementation dispatch. The PO puts the report's blockers and majors into the next candidate (D64).

- Unstaging generated Codex files was refused as a working-tree write
  (`HGO-NARROWER-WRITER-REQUIRED`). The returned audit verification ran and reported `valid`, and the
  identical unstage was refused again, a loop with no progress. Only a narrow commit with explicit
  admitted paths moved on.

Added acceptance (0.7.0, major, D64):

- Index changes, working-tree changes and pure observations are classified separately, so an
  unstage of Pipeline-generated files is not a working-tree write.
- Every recovery a refusal names is tested as a state machine: run the proposed action, retry the
  original action, and show progress; a recovery whose retry meets the same refusal fails the test.

## Merged from `2026-10-08-catalogue-admit-prescribed-lifecycle-verbs` (created 2026-10-08; merged 2026-10-22)

*Carried over verbatim from the item closed as a duplicate of this one. What is unique to it: From the duplicate: (1) the PO-accepted triage (decision AO, admin-step inventory row C12, toil rows T21/T23/T24 in docs/admin-steps-inventory.md) and due date 2026-10-31, to be recorded on the canonical (the duplicate carries an accepted decision, so the canonical must absorb it before closing); (2) the D64 blocker acceptance: every fixed installed entry point prescribed before the first implementation dispatch (route selection, design-review receipt production, architecture materialization and baseline diagnosis, feature-package registration, documented help/readback forms) is admitted in the closed argument forms it documents and in the spelling its own next-action rendering emits, absolute node executable path included (the canonical only normalises backslash/forward-slash/MSYS spelling); (3) one integration test with the real guards from a fresh repository to the first implementation dispatch with zero human guard overrides (the canonical's end-to-end test is Windows Git Bash and ends at present-plan).*

**Front matter of the merged item, verbatim (status/ledger fields of the original):**

```yaml
schema: pipeline.backlog-item.v1
id: pipeline.catalogue-admit-prescribed-lifecycle-verbs
type: workflow-improvement
owner: pipeline
status: open
created: 2026-10-08
source: "admin-step inventory (docs/admin-steps-inventory.md), decision AO"
sprint: alfred
done_when: manual
due: 2026-10-31
```

#### Description

Admin-step inventory row C12 (hand-run lifecycle verbs refused to the agent: `present-plan`,
`design-course-session --run-v2`, continuity writes, run via `!`; per design course, PO terminal) is classified
automatable: catalogue-admit every verb the course prescribes. Source: `docs/admin-steps-inventory.md` row C12,
candidate 4; toil log:27, :29, :30 (T21, T23, T24).

#### Triggering situation

Toil rows T21/T23/T24 (toil log:27, :29, :30): the design course prescribes verbs that the agent is then refused,
so the PO runs them by hand.

#### Affected artifact

The command catalogue / guard admission in `plugins/pipeline-core` and the design-course lifecycle verbs.

#### Proposal

Every verb the course prescribes runs for the agent in the state where it is prescribed.
Owner: pipeline; due 2026-10-31.

#### Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:** accepted.
- **Rationale:** decision AO: automatable admin step.
- **Assignment (if accepted):** post-0.7.0 automation lane unless pulled in.
- **Date:** 2026-10-08

#### Observed 2026-10-20: Codex WSL greenfield, second run (blocker)

Source: PO-supplied forensic analysis of a Codex greenfield run on WSL
(`scratch/pipeline-analyse-greenfield_codex2_20261020.md`), installed `pipeline-core`
`0.7.0+codex.20261020064459.a8ddf85`, chat approval mode. The run never reached the first
implementation dispatch. The PO puts the report's blockers and majors into the next candidate (D64).

- Prescribed preparation before implementation was refused as opaque execution, so the PO had to
  grant four chat one-time overrides: the route selection `model-role-dispatch-select.mjs`, the
  initial and the final design-review receipt producer, and the delta receipt (the last one still
  unanswered at the stop). The architecture baseline diagnosis, `pipeline-state.mjs --help` and the
  optional model-role bootstrap readback (`GUARD-DEVPLAN-SHELL`) were refused the same way, and
  `approve-plan` rendered with an absolute node executable was refused while the plain `node`
  spelling passed.

Added acceptance (0.7.0, blocker, D64):

- Every fixed installed entry point that the Pipeline prescribes before the first implementation
  dispatch (route selection, design-review receipt production, architecture materialization and
  baseline diagnosis, feature-package registration, the help and readback forms it documents) is
  admitted in the lifecycle state that prescribes it, in the closed argument forms it documents and
  in the spelling its own next-action rendering emits, absolute node path included.
- One integration test runs with the real guards from a fresh repository to the first
  implementation dispatch (route selection, review receipt, architecture materialization,
  registration) and needs zero human guard overrides.

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **WINDOWS-INTEROP-RUN** — Run the design-course end-to-end on Windows Git Bash to present-plan with zero overrides (point 5)
  The pin's AC-207 point 5 case is a typed skip: on win32 it reads 'not implemented', so an agent first has to write the Git Bash end-to-end (fresh repo, real guards, stubbed hosts, no model call) and then run it with Windows node plus Git for Windows' bash via cmd.exe. Closes when it reaches present-plan with zero human overrides; POSIX admission is already pinned by catalogue-admit-prescribed-lifecycle-verbs.test.mjs. Authoring is real work and the run is slow (installed-hook commits 10-60 s).

## Triage

- **Decision:** deferred — post-0.7.0 (moved to `sprint: batman` at Sprint Alfred pre-release closure).
- **Date:** 2026-11-23
