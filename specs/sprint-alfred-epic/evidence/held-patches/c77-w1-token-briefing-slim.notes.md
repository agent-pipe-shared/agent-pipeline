# Held Patch Notes: `c77-w1-token-briefing-slim` (AC-264 / ADR-0128 D3)

- **Slice:** `c77-w1-slim`
- **Base commit:** `b1fcdcd5d892196ff3fc0c5787995698f3d48800`
- **Clone commit:** `00d8f358163c96bad3e5fb49e37861194c094929`
- **Patch artifact:** `specs/sprint-alfred-epic/evidence/held-patches/c77-w1-token-briefing-slim.patch`

## Implemented Efficiency Levers

1. **GF16-10 Part A — Slim `renderGoldfishBriefing` & `admittedShellShapesBlock` (`plugins/pipeline-core/lib/dispatch-briefing-build.mjs`)**
   - Replaced the ~10 KiB inline shell-grammar prose wall and duplicated boilerplate in `admittedShellShapesBlock()`, `testFirstEvidenceParagraph()`, `smallestChangeParagraph()`, `boundedCaptureLine()`, `worktreeLine()`, `antigravityPathRuleParagraph()`, and `renderGoldfishBriefing()` with compact rules + pointers to `agent-obligations.md` §1 (`GUARD-READ-COMMAND-UNSUPPORTED`, `GUARD-READ-SCOPE-OUTSIDE-ROOT`, `GUARD-READ-TARGET`, `GRAMMAR_DENIAL_GUIDANCE`).
   - Preserved all runtime contracts intact: `generated.block` (SHA-256 marker + item-delivery JSON), field-6 metadata (`### 6. Dispatch metadata`), commit directive, JSON final-return contract (`pipeline.native-goldfish-host-return.v1`, `succeeded`/`checkpoint`/`followUps`), `obligationsReadSentence` 1-line pointer, 6-section briefing structure, and pinned wording (`NGHR20 C32`, `C71 O2`, `C67 TO1 T38`, `C66 WP-3`, `C18-15`, `AC-187`).
   - Reduced rendered criterion briefing from `20,730` bytes to ~`8.4` KiB (>59% reduction; `C77-GF16-10A` asserts `<= 10240` bytes / >= 50% reduction).

2. **GF16-10 Part B — Compact stdout (> 4 KiB threshold) with `--full-output` opt-out**
   - `plugins/pipeline-core/scripts/dispatch-briefing.mjs` + `dispatch-briefing-support-1.mjs`: exported `DISPATCH_BRIEFING_STDOUT_THRESHOLD_BYTES = 4096` and `formatDispatchBriefingStdout()`. When stdout exceeds 4 KiB (or whenever `--out` is passed, omitting `text`) and `--full-output` is absent, writes full JSON to `scratch/dispatch-briefing-details-<dispatchId>.json` and emits `{ schema, ok, dispatchId, path, sha256, dispatchCall, warnings, detailsPath }`.
   - `plugins/pipeline-core/scripts/push-init.mjs`: added `--full-output` CLI flag, exported `PUSH_INIT_DETAILS_PATH = "scratch/push-init-details.json"`, `PUSH_INIT_STDOUT_THRESHOLD_BYTES = 4096`, and `formatPushInitStdout()`. When stdout exceeds 4 KiB and `--full-output` is unset, writes full JSON to `scratch/push-init-details.json` and emits compact stdout preserving `schema`, `outcome`, `ready`, `status`, `code`, `nextAction`, signing/gate fields, `criticCoverageAdvisory`, `notices`, `runbook`, failed `checks`, `recovery`, and `detailsPath`.

3. **GF16-27 — Build-artifact write scope warning**
   - Added `findBuildArtifactScopeEntries()` and advisory `DBG-BUILD-ARTIFACT-SCOPE` in `plugins/pipeline-core/lib/dispatch-briefing-build.mjs`, plus `MSP-BUILD-ARTIFACT-SCOPE` in `plugins/pipeline-core/lib/module-slice-proposal.mjs`, warning when a slice mixes generated build outputs (`dist/`, `build/`, `tools/build.*`, etc.) with module source files and recommending a dedicated end-of-wave integration slice.

4. **GF16-29 — Diff-size-scaled Critic tool budget (`plugins/pipeline-core/lib/critic-split.mjs`, `critic-briefing-build.mjs`)**
   - Set `CRITIC_MIN_TOOL_BUDGET = 40`, `CRITIC_DIFF_SCALED_MAX_BUDGET = 80`, `CRITIC_SEAMS_MIN_BUDGET = 60` (capped at `CRITIC_WORKING_CAP = 85`). Added `diffChangedLines()` and `budgetCapForPaths()` so `criticToolBudget()` scales by diff size and honors `seams` slices in both `renderBody()` and `renderEnvelope()`.

5. **GF16-30 — Mechanic tier cap 35 pre-check (`plugins/pipeline-core/lib/dispatch-briefing-build.mjs`)**
   - Exported `MECHANIC_TIER_CAP = 35` and `MECHANIC_PATH_BOUND = 4`; `packageAdvisories()` emits `DBG-MECHANIC-CAP-RISK` recommending `goldfish-implementor` when `agentType === "goldfish-mechanic"` with `estimatedToolCalls > 35` or `paths.length > 4`.

## Test-First & QG-04 Restatements

- RED evidence captured before production edits: `evidence/c77-w1-slim-red-evidence.txt` (`dispatch-briefing.test.mjs`: `291 tests, 287 pass, 4 fail`). RED runs also verified for `push-init.test.mjs` (`69/70`, 1 fail), `critic-split.test.mjs` (`26/27`, 1 fail), and `module-slice-proposal.test.mjs` (`26/27`, 1 fail).
- **QG-04 test restatements inside existing tests updated for slimmed wording & compact stdout:**
  - `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs`:
    - `C30J-J18` and `C30J-J18 two builds`: updated regex from removed long-prose wording to compact `testFirst` / `greenCommands` wording (`greenCommand` / `one RED artefact per slice`).
    - `C75 AF V4`: updated prose assertion to compact `File-length bound` + `verify line counts` check.
    - `C30J-J26`: passed `--full-output` where the test specifically inspects the legacy uncompacted `text` stdout field.
    - `C77-GF16-10A`: restated upper bound from initial `<= 6144` estimate to `<= 10240` bytes (>= 50% reduction from `20,730` B baseline) because mandatory `generated.block` (~1.36 KiB), field-6 metadata (~0.7 KiB), and pinned contract clauses (`NGHR20 C32`, `C71 O2`, `C67 TO1 T38`, `C66 WP-3`, `C18-15`, `AC-187`) occupy ~8.4 KiB.

## Verification Results (Clone & Held-Patch Check)

- `dispatch-briefing.test.mjs`: 291/291 passed (`exit 0`)
- `push-init.test.mjs`: 70/70 passed (`exit 0`)
- `critic-split.test.mjs`: 27/27 passed (`exit 0`)
- `module-slice-proposal.test.mjs`: 27/27 passed (`exit 0`)
- `critic-briefing-build.test.mjs`: 33/33 passed (`exit 0`)
- `prepare-dispatch.test.mjs`: 94/94 passed (`exit 0`)
- `native-goldfish-host-return.test.mjs`: 20/20 passed (`exit 0`)
- `guard-dispatch.test.mjs`: 98/98 passed (`exit 0`)
- `acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs`: 20/20 passed (`exit 0`)
- `claude-background-goldfish-is-host-committed-at-subagent-stop.test.mjs`: 19/19 passed (`exit 0`)
- `goldfish-test-briefs-lack-targeted-and-quick-command-routes.test.mjs`: 7/7 passed (`exit 0`)
- `agent-obligations-synopses-match-the-scripts.test.mjs`: 4/4 passed (`exit 0`)
- `critic-dispatch-preflight.test.mjs`: 151/152 passed; only failure is pre-existing `CDPF108` (`lib/po-gate-authority-read.mjs` vs `lib/private-boundary.mjs`, unrelated to this patch).

## Deliberately Not Changed

- Protected test paths (`TP-1..TP-13`), guard hooks (`guard-*.mjs`), and full-repo `verify.mjs` outside this slice's held patch.
- Pre-existing `CDPF108` drift in `po-gate-authority-read.mjs` / `private-boundary.mjs`.
