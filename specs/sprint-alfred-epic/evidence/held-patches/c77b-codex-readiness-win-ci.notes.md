# c77b-codex-readiness-win-ci — Codex readiness-reviewer explorer + read-only shell access & final 2 Windows CI fixes

Base commit: `f7255fbb97a91bd905063d6bdab66128733f7cfa` (applies cleanly on `HEAD` via `git apply --check`).
Criterion binding: `AC-264`.

Touches only these 8 files under `plugins/pipeline-core/`:
- `scripts/prepare-dispatch.mjs`
- `scripts/prepare-dispatch.test.mjs`
- `lib/design-review-briefing.mjs`
- `agents/readiness-reviewer.md`
- `skills/pipeline-start/references/design-course.md`
- `install-agy.test.mjs`
- `lib/onboarding-initial-answers-transaction.mjs`
- `lib/onboarding-initial-answers-transaction.test.mjs`

## What it changes

- **Codex design-review readiness dispatch (Fix 1A-1E).**
  - `prepareDesignReviewDispatch` in `scripts/prepare-dispatch.mjs` now resolves `runner = criticRunnerFromEnv(deps.env ?? process.env)` before calling `buildDesignReviewBriefing` and passes `runner`. When `runner === "codex"`, `next` returns `{ tool: "spawn_agent", agent_type: "explorer", fork_turns: "none", role: "readiness-reviewer", briefing, recommendedWaitTimeoutMs: 240000, note }`, keeping Claude (`Agent`) and Antigravity (`invoke_subagent`) unchanged.
  - `buildDesignReviewBriefing` in `lib/design-review-briefing.mjs` accepts `runner = null` and, when `runner === "codex"`, adds the `CODEX READ-ONLY ACCESS:` line immediately above `TASK FRAME:` in both initial and delta `bodyLines`, preserving `stampDesignReviewBriefing` and `verifyDesignReviewBriefing`.
  - `agents/readiness-reviewer.md` clarifies that `Read`/`Grep`/`Glob` apply on Claude Code and Antigravity, while on Codex (`explorer`/`default` without a separate native file-read tool) read-only shell inspection (`cat`, `sed -n`, `rg`, `head`) on bound paths is the runner-native read-only equivalent; writes, mutations, non-read shell commands, delegation, route changes, and model selection remain forbidden.
  - `skills/pipeline-start/references/design-course.md` notes after `Dispatch the agent type pipeline-core:readiness-reviewer instead.` that Codex follows the `spawn_agent` call printed by `prepare-dispatch.mjs design-review`.
  - `scripts/prepare-dispatch.test.mjs` adds a Codex `design-review` test using `{ env: { CODEX_THREAD_ID: "codex-thread-1" } }` (matching `criticRunnerFromEnv`).
- **Windows cross-platform-smoke CI fixes (Fix 2A-2B).**
  - `install-agy.test.mjs` saves, sets to `home`, and restores both `process.env.HOME` and `process.env.USERPROFILE` in the first-preflight test so `os.homedir()` on Windows resolves to the fixture home.
  - `lib/onboarding-initial-answers-transaction.mjs` imports `hardenWindowsPrivateFile`, accepts optional injectable `{ platform = process.platform, hardenFile = hardenWindowsPrivateFile }` in `beginInitialAnswersJournal`, and when `platform === "win32"` hardens `temporary` after `closeSync(fd)` and before `linkSync(temporary, markerPath)`, throwing `INITIAL-ANSWERS-JOURNAL-UNSAFE` if `hardened?.status !== "secure"`.
  - `lib/onboarding-initial-answers-transaction.test.mjs` hardens `join(root, "private")` on `win32` in `fixture()` and tests both secure and insecure `hardenFile` outcomes on `platform: "win32"`.

## Checks

- RED (in clone `scratch/clones/c77b-hotfix` before production edits):
  - `capture-evidence.mjs` (`evidence/c77b-hotfix-red-evidence.txt`, wrapped exit 1): `onboarding-initial-answers-transaction.test.mjs` + `prepare-dispatch.test.mjs` -> 109 of 111 pass, 2 fail.
  - `prepare-dispatch.test.mjs` with `CODEX_THREAD_ID`: 95 of 96 pass, 1 fail (`undefined !== 'explorer'`).
- GREEN (in clone `scratch/clones/c77b-hotfix` at committed clone HEAD `5d476d411`):
  - `prepare-dispatch.test.mjs`: 96 pass of 96, fail 0.
  - `design-review-receipt.test.mjs`: 65 pass of 65, fail 0.
  - `design-authoring.test.mjs`: 6 pass of 6, fail 0.
  - `install-agy.test.mjs`: 33 pass of 34, fail 0, skipped 1.
  - `onboarding-initial-answers-transaction.test.mjs`: 15 pass of 15, fail 0.
  - `pipeline-state.test.mjs`: 1 pass of 1, fail 0.
  - `acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs`: 20 pass of 20, fail 0.
  - `architecture-boundary-check.mjs --root scratch/clones/c77b-hotfix`: pass (2734 source files, 0 violations).
  - `post-sitting-checks.mjs --root scratch/clones/c77b-hotfix`: 10 of 10 checks GREEN (`doc-contracts-test` 81/81, `consumer-safe-paths-test` 9/9, `reader-inputs` mirrors equal).

## Not changed / not proven

- Live Codex host `spawn_agent` execution and live Windows CI (`win32`) execution were not run in this Linux environment; the `win32` journal hardening is covered via injected `platform: "win32"` and `hardenFile` in unit tests.
- `plugins/pipeline-core/lib/critic-route-assurance.mjs` (`criticRunnerFromEnv`) was not changed; the new test uses `CODEX_THREAD_ID` rather than `CODEX_CI`.
- Derived `plugins/pipeline-core/reader-inputs/` mirrors were not included in the patch (`reader-inputs` check already passed 0 drift).
