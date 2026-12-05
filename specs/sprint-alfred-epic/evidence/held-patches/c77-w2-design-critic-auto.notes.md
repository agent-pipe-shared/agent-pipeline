# Held patch c77-w2-design-critic-auto (GF16-12, GF16-13, GF16-20, GF16-34; AC-264)

Goldfish-built held patch for candidate `7a9b46bc72f5eecfefb8b620022dcec631f1da8a`, built in an editable scratch clone (`scratch/clones/c77-w2-design`).

## What it changes

- **GF16-12 (`critic-round prepare --auto` + usage examples):**
  - `plugins/pipeline-core/lib/critic-round.mjs`: adds `deriveAutoRoundInputs` to derive missing `--spec`, `--base`, `--candidate`, `--task-id`, existing Verify/diagnostic `--evidence` paths, runner route defaults (`--effort`, `--route-id`, `--adapter`, `--provider`, `--agent-type`), and delta input JSON shape (`coordinatorImpactConfirmed`, `impactAmbiguous`, `pathInvariantMap` mapped from PRD architecture modules and `git diff --name-only`) from the active feature package.
  - `plugins/pipeline-core/scripts/critic-round-cli.mjs`: wires `--auto` into `prepareCriticRoundUnlocked` (including filling open `taskId` placeholders before admit without tripping `CDP-REVIEW-ADMISSION`), adds `CRITIC_ROUND_PREPARE_EXAMPLE` and `CRITIC_ROUND_HELP`, includes copyable usage examples in `PREP-ARGUMENT` refusals, and adds standalone CLI entry `runCriticRoundCli`. (`prepare-dispatch.mjs` was deliberately left untouched to stay file-disjoint from sibling Wave-2 slice `c77-w2-tdd`.)
  - `plugins/pipeline-core/lib/critic-round.test.mjs`: adds focused unit tests for `deriveAutoRoundInputs`, `CRITIC_ROUND_HELP`, `runCriticRoundCli` `PREP-ARGUMENT` example, and `prepareCriticRound({ auto: true })`.
- **GF16-13 (Pre-structured Spec scaffold + local pre-review lint):**
  - `plugins/pipeline-core/lib/design-size-budget.mjs`: adds `lintDesignPackage` (`pipeline.design-lint.v1`) returning one consolidated fix checklist covering Vertical-Slice-First declaration, AC table rows (`AC-` format), module slice IDs, size-budget fit, and ADR draft binding (`ADR-DRAFT-UNBOUND` / draft citations); adds `renderPrestructuredSpecScaffold` pre-populating Vertical-Slice-First, AC table, module slice IDs, size-budget, and `Foundational decisions` headings.
  - `plugins/pipeline-core/scripts/design-size-budget.mjs`: wires `--lint` and `--scaffold` CLI modes while keeping existing budget and measure modes unchanged.
  - `plugins/pipeline-core/scripts/design-course-coordinator.mjs`: re-exports `DESIGN_LINT_SCHEMA`, `lintDesignPackage`, and `renderPrestructuredSpecScaffold` while keeping retired `inspectDesignCourse` and `main` (`DESIGN-COURSE-RETIRED`) intact.
  - `plugins/pipeline-core/scripts/design-course-coordinator.test.mjs`: adds focused unit tests for `lintDesignPackage`, `renderPrestructuredSpecScaffold`, and `--lint` / `--scaffold` CLI modes (updating `completionCases.length` guard from 2 to 4).
- **GF16-20 (`design-review-receipt --overwrite-uncommitted`):**
  - `plugins/pipeline-core/scripts/design-review-receipt.mjs`: adds `--overwrite-uncommitted` to `create`; allows overwriting `--out` when the existing regular file is NOT committed in `git HEAD` (untracked or uncommitted draft), while continuing to refuse files committed in `git HEAD` with `DRC-OUT-EXISTS`.
  - `plugins/pipeline-core/scripts/design-review-receipt.test.mjs`: adds focused unit tests covering uncommitted draft overwrite vs committed receipt refusal.
- **GF16-34 (`DRC-FINDINGS-SPLIT` & `DISPATCH-MODEL-MISSING` actionable diagnostics):**
  - `plugins/pipeline-core/scripts/design-review-receipt.mjs`: enriches `DRC-FINDINGS-SPLIT` to print exact `"Questions:"` / `"Blocking findings:"` section names, report line numbers, and a concrete `Example fix: ... --open-finding ...` command.
  - `plugins/pipeline-core/lib/dispatch-model-enforcement.mjs`: ensures `DISPATCH-MODEL-MISSING` explicitly names the required parameter/field (`\`model\`` on Claude, `Subagents[].Model` on Antigravity) and the `configured default model`.
  - `plugins/pipeline-core/scripts/design-review-receipt.test.mjs` and `plugins/pipeline-core/lib/dispatch-model-enforcement.test.mjs`: add focused unit tests.

## Evidence

- RED test-first evidence captured in `evidence/c77-w2-design-red-evidence.txt` (132 tests, 126 pass, 6 fail on `AssertionError` before production edits).
- Clone verification runs (`node scripts/clone-slice/test-in.mjs scratch/clones/c77-w2-design --test-timeout=120000 ...`):
  - `plugins/pipeline-core/lib/critic-round.test.mjs`: 24/24 pass (exit 0)
  - `plugins/pipeline-core/scripts/design-review-receipt.test.mjs`: 65/65 pass (exit 0)
  - `plugins/pipeline-core/scripts/design-course-coordinator.test.mjs`: 4/4 pass (exit 0)
  - `plugins/pipeline-core/lib/dispatch-model-enforcement.test.mjs`: 39/39 pass (exit 0)
  - `plugins/pipeline-core/lib/design-size-budget.test.mjs`: 13/13 pass (exit 0)
  - `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs`: 94/94 pass (exit 0)
  - `plugins/pipeline-core/hooks/guard-dispatch-model.test.mjs`: 15/15 pass (exit 0)
- Held patch applies cleanly to repo candidate `7a9b46bc72f5eecfefb8b620022dcec631f1da8a` (`git apply --check`: exit 0).

## Not done / coordinator follow-up

- `plugins/pipeline-core/scripts/prepare-dispatch.mjs` (owned by sibling Wave-2 slice `c77-w2-tdd`) was not modified to forward `--auto` into `critic-round-cli.mjs`'s `prepareCriticRound`; wire `--auto` in `prepare-dispatch.mjs`'s `EXTRA_FLAGS["critic-round prepare"]` and `PREPARE_DISPATCH_HELP` if `--auto` is also invoked through `prepare-dispatch.mjs critic-round prepare`.
- Integrated `node harness/scripts/verify.mjs` and inventory rebaseline remain Coordinator work after held-patch application.
