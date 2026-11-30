# c73 S5d — the materialize-architecture step prints an admitted commit route, the draft stale-pin repair names submit-plan, the preflight pin follows S5b

Delta on top of the held patch `c73-s5b-onboarding-stops-name-their-own-repair-and-a-missing-commit-is-not-missing-git` (same files); apply S5b FIRST, then this patch. `git apply --check` on the S5b-applied clone exits 0; against the unpatched repository it is expected to fail. Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Developed and tested in the scratch clone `scratch/agent-out/c73-s5d` (one commit on top of S5b).

## What it changes

| # | gap | change | file |
|---|---|---|---|
| 1 | `RED F4 (Ruling 84)` pinned the pre-S5b field for `MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED` | the case is restated per value (`expectStatus`, `expectKeys`): that code reads `pending-confirmation` with keys `code, command, confirmedBy, informational, notice, status` and asserts `informational: true` and `confirmedBy: "human"` (the confirmation is still required, never ready-and-done); `NOT-CONFIRMED` and `ADMISSION-PENDING` keep their exact old expectations | `scripts/pipeline-start-preflight-enforcement.test.mjs` |
| 2 | DRAFT-package PRD/Spec mismatch said to set the `technical-spec-sha256` line by hand | `draftSpecRepair` names `pipeline-state.mjs submit-plan --by <name> --profile <epic\|feature\|mini>` (it seals the digest), then commit the PRD and spec.md and run again; no digest is printed to type. New case with a draft-sealed fixture state | `lib/po-gate-authority-read.mjs`, `lib/po-gate-authority.test.mjs` |
| 3 | `architectureCommitStep` named "the project's commit route", no trailer | it prints `writerCommitRoute(paths, subject, { rootDir })` (new, `lib/writer-commit-capability.mjs`): the ready message-file route (`git add`, message with `AI-Assisted: true` + trailer, `git commit -F scratch/commit-msg/writer-output.txt -- <paths>`) that `materialize-architecture` already arms as a writer commit capability. The trailer is chosen by measuring the footprint with the stage-0 module itself (`stage0Footprint`, `STAGE0_MAX_FILES/LINES`; the bound is read, never changed): within it `Dispatch: stage-0 (elephant)`; over it (the project/ reference and design-approval evidence files are counted, 3-17 files in the greenfields) the text says which files and lines count and names `Dispatch: design (elephant)` (EL-16, not measured by the footprint), in commits of at most 10 paths (what the authorship verifier can check) | `lib/writer-commit-capability.mjs`, `lib/architecture-design.mjs` |

Line bounds: `architecture-design.mjs` 987, `pipeline-state.mjs` 997 (unchanged), `writer-commit-capability.mjs` 271.

## Measured

- `submit-plan` seals the digest in the draft-package state (S5b notes, `scripts/pipeline-state-c34-14.mjs` 139-147: code `PO-GATE-PRD-SPEC-MISMATCH`, plan not approved, authority seal `draft`, exactly one marker): read from code there, not re-executed here.
- Which materialized paths the bound counts: `architecture/`, `docs/`, `specs/`, `evidence/` are exempt (`isStage0CommitExemptPath`); `project/aggregate-design-architecture-references/*` and `project/design-approval-evidence/*` are NOT, and only the fixed `project/` governance files are. That is the measured cause of GIT-03-STAGE0-EXCEEDS-BOUND.

## RED first

`architecture-public-greenfield-route.test.mjs`: 2 fail (the extended G20-36 case on the missing route, the new route case: function missing), 9 pass, before the production edit. The `po-gate-authority` case and the F4 restatement were written before the production edit but their RED runs were not executed/saved (the F4 case was red by S5b's measurement). No RED evidence file was written.

## Targeted results in the clone (final state, one suite at a time)

`pipeline-start-preflight-enforcement` 19 pass / 0 fail (runner reports 20 tests), `po-gate-authority` 1/1 (script-style), `architecture-public-greenfield-route` 11/11, `pins/approve-plan-materializes-the-chosen-adrs` 20/20, `commit-msg-hook-install` 54/54, `commit-pipeline-owned` 25/25, `architecture-design` 42/42.

## Not changed / not proven

- `commit-pipeline-owned.mjs` and `pipeline-state.mjs` untouched (no route change was needed there; `commit-pipeline-owned` does not own `architecture/`). The stage-0 bound and the commit-msg hook are untouched.
- NOT proven by a live run: that `Dispatch: design (elephant)` passes the real commit-msg hook for a commit of 10 project/ + architecture/ files (read from `commit-message-policy.mjs`: only the stage-0 form is measured); the writer commit capability's pre-commit admission for a commit split into several groups (arming covers every file; each group commits its own paths). Both are for the Coordinator's greenfield.
- The route's lines count reads the files on disk at print time.
- A sibling hand-composed stage-0 hint remains in `scripts/commit-pipeline-owned.mjs` (`parse` hint) and `register-feature-package.mjs`; not part of the materialize step, left alone.
