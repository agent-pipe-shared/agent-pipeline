# c77-w2-arch — ADR composition roots, `enter-implementation`, `inspect` compaction, and Vertical-Slice-Gate semantics (ADR-0128 D3/D4; AC-264)

Slice `c77-w2-arch` (item `sprint-alfred-epic.arch-enter-impl`), developed in `scratch/clones/c77-w2-arch` on top of Wave 1 (`c77-w1-drop-proof-wait.patch` at base `80243850d95d1ca9be2175d269343f555bae410d`; clone HEAD `12d69f5ab2d245f417d210ea85f1b49e014f33c7`). Held patch `c77-w2-arch-enter-impl.patch` touches 14 files (700 `wc -l` lines; clean `git apply --check` stacked atop `c77-w1-drop-proof-wait.patch`). Criterion binding: AC-264; `docs/adr/` and Spec unchanged.

## What it changes

- **GF16-2 (ADR-0128 D4) — ADR-derived composition-root allowances:**
  - `plugins/pipeline-core/lib/architecture-prospective-materialization.mjs` & `architecture-design.mjs`: added `deriveCompositionRootsFromAdrs(rootDir, { prospectiveTargets })` reading accepted ADRs (`docs/adr/*.md` + prospective materialization targets, excluding `draft-*.md`, `proposed`, `rejected`, `superseded`, `waived`) for `composition-root:` / `## Composition root` declarations and materializing them into `architecture/boundary-policy.json` (`compositionRoots`) via `baselineBoundaryPolicy` and `inspectArchitectureMaterializationTargets`.
  - `plugins/pipeline-core/lib/architecture-boundary-module-pairs.mjs` & `plugins/pipeline-core/scripts/architecture-boundary-check.mjs`: admitted optional `compositionRoots` (`{ pattern, reason, adr? }`) in `readBoundaryPolicy` and exempted `forbidden-dependency` for relative JS/TS imports and HTML `<script src>` originating in matching composition-root files while keeping non-composition-root forbidden imports strictly failing.
- **GF16-11 PART A — One-shot `enter-implementation` transition driver:**
  - `plugins/pipeline-core/scripts/pipeline-state-c34-1.mjs`, `pipeline-state.mjs`, `pipeline-state-c34-16.mjs`, `lib/guard/command-catalogue.mjs`, `lib/guard/sanctioned-args-scripts.mjs`: added `enter-implementation [--verify-command <configured>]` (`handleStateVerb_39`) admitted in `approved` and `implementation` phases (refused in `draft`/`awaiting-approval`). Orchestrates `materialize-architecture` (when `materialization-required`), `set-phase --phase implementation`, and `materialize-push-threat-model` (when `project/push-threat-model.md` is absent), then inspects dirty stage-0-exempt / writer-output paths via `git status --porcelain=v1 -z` and emits compact JSON (`schema: "pipeline.enter-implementation.v1"`) with a single clean `writerCommitSteps` `nextCommit` receipt (`Dispatch: stage-0 (elephant)`), avoiding `commit-pipeline-owned.mjs` `CPO-FOREIGN-CHANGES` on `docs/state.md`.
  - `plugins/pipeline-core/scripts/pipeline-state-c34-6.mjs`: updated 3 legacy proof-wait comments to match ADR-0128 Wave 1 terminal handover semantics.
- **GF16-11 PART B (ADR-0128 D3) — Compact `inspect` stdout + `--full-output`:**
  - `plugins/pipeline-core/scripts/pipeline-state-c34-16.mjs` & `lib/guard/sanctioned-args-scripts.mjs`: admitted `inspect --full-output`. Payloads `<= 16384` bytes stay inline verbatim (preserving existing read-only `inspect` contracts); larger payloads write full JSON to `scratch/pipeline-state-inspect-details.json` and print a `<= 4096`-byte compact JSON summary (`schema`, `compact`, `activeFeature`, `phase`, `planApproved`, `profile`, `approvalMode`, `pendingSignatures`, `nextAction`, `blockers`, `warnings`, `detailsPath`), with `--full-output` restoring inline output.
- **GF16-35 — Vertical-Slice-Gate semantics alignment:**
  - `plugins/pipeline-core/skills/pipeline-start/references/design-course.md` & `implementation-continuation.md`: documented `Vertical-Slice-Gate` (`DBG-VERTICAL-SLICE-FIRST`) identically across Claude, Codex, and Antigravity as a technical first-slice sequencing rule, explicitly not a separate human PO approval gate unless declared in the Spec.

## Tests & Verification

- **RED baseline:** Captured in `evidence/c77-w2-arch-red-evidence.txt` before implementation edits; all 5 new GF16 tests failed RED (exit `1`).
- **GREEN on final clone HEAD `12d69f5ab2d245f417d210ea85f1b49e014f33c7`** (0 failures, 0 skipped):
  - `plugins/pipeline-core/lib/architecture-design.test.mjs`, `scripts/generate-runbook.test.mjs`, `lib/pins/lifecycle-refusals-admit-pipeline-reads.test.mjs`: 83/83 pass (includes 2 new GF16-2 tests)
  - `plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs`: 103/103 pass (run after final `architecture-*` edit)
  - `plugins/pipeline-core/scripts/pipeline-state-inspect.test.mjs`: 35/35 pass (includes 3 new GF16-11/GF16-35 tests)
  - `plugins/pipeline-core/scripts/pipeline-state-inspection-contract.test.mjs` + `pipeline-state-inspect-continuity-drift.test.mjs`: 10/10 pass
  - `plugins/pipeline-core/scripts/pipeline-state.test.mjs` (TP-5, unedited): 1/1 pass (exit 0)
  - `plugins/pipeline-core/hooks/guard-devplan.test.mjs`: 1/1 pass (exit 0)
  - `plugins/pipeline-core/hooks/guard-land-wave-catalogue.test.mjs`, `design-course-command-admission.test.mjs`, `design-approval-command-admission.test.mjs`: 36/36 pass
  - `plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs`: 1/1 suite (all 107 checks pass, exit 0)
- **Deliverable check:** `specs/sprint-alfred-epic/evidence/held-patches/c77-w2-arch-enter-impl.check.test.mjs`: 3/3 pass (exit 0).

## Deliberately not changed / chain-integration notes

- Protected test paths (`pipeline-state.test.mjs` TP-5) and sibling-owned Wave-1/Wave-2 files (`dispatch-briefing.mjs`, `push-init.mjs`, `finish-feature.mjs`, `slice-queue.mjs`, `docs/adr/`) were left untouched.
- Note from running `pins/three-runner-happy-path-with-two-po-approvals.test.mjs`: 8 pre-existing cases (`G20-30`, `G20-76`, `C29-C9`, `C29-P2-6`, `C67 TS2`, `C47`, `C66 F13`) still fail against Wave 1 (`c77-w1-drop-proof-wait.patch`) because that pin test awaits legacy `proof-wait.mjs` removal updates during Wave assembly.
