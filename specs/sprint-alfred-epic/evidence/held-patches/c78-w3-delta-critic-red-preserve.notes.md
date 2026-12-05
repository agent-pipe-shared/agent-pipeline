# c78-w3-delta-critic-red-preserve — Auto Delta-Critic routing in R2+, Split-Critic token economy & scope guard, and Antigravity worktree RED-log & briefing preservation (AC-264)

Stacked on C78 Wave 1 + Wave 2 (`c78-w1-win-ps-timeout.patch`, `c78-w1-claude-opus-xhigh.patch`, `c78-w2-audit-ledger-honesty.patch`, `c78-w2-codex-route-wait-critic.patch`, `c78-w2-close-state-mini.patch`) over base `3a3fd0b8cade5dec53efe3e5e6eef2284c63bd31` (stacked `W2_BASE` commit `f8afa9ce1932cc3922e2556dae75830561f4b88f`).

## What it changes

- `plugins/pipeline-core/lib/critic-round.mjs` (491 lines, <= 1000):
  - `AGY17-1a`: In `deriveAutoRoundInputs`, when `maxRound >= 1`, `out.delta === undefined`, `options.delta !== false`, `out.confirmFullRound !== true`, `lastLineageCommit !== null`, `(options.base === undefined || options.base === lastLineageCommit)`, `FULL_HEX_40.test(String(out.candidate ?? ""))`, and `lastLineageCommit !== out.candidate`, inspects `git diff --numstat --no-renames <lastLineageCommit> <candidate>`: when changed files > 0 and <= 18 and total changed lines <= 3000, sets `out.delta = true` and `out.autoDeltaActivated = true` (triggering auto-population of `out.deltaInput`, `out.label`, and `out.command`).
- `plugins/pipeline-core/lib/critic-split.mjs` (714 lines, <= 1000):
  - `AGY17-1b`: Keeps `SPLIT_MAX_CHANGED_FILES = 18` and `SPLIT_MAX_PART_LINES = 3000` intact and adds concise directives to `batchScopeLine`: non-seams entries receive `Scope boundary: report findings ONLY for files in this entry (citing only another entry's path fails CSM-CHILD-OUT-OF-SCOPE)` (and non-owner entries receive `; global authorship/verify-evidence/dependency checks belong to the seams entry (or part 1 when no seams entry exists) — do not repeat them here.`); the `seams` entry (or part 1 when no `seams` entry exists) receives `Global checks owner: perform authorship, verify-evidence trajectory, and dependency-registry checks once here for the round.`
- `plugins/pipeline-core/agents/critic.md` (145 lines, <= 1000):
  - `AGY17-1b` + `AGY17-9`: Adds **Read & output economy (all runners)** paragraph (one batched `git diff <base>..<candidate> -- <paths>`, no re-reading `roles/critic.md` or `docs/operating-model.md`, batch Phase 1/2 notes to `critic-notes.md`, cap `Deliberately not flagged` at 8 concise bullets, and note that `evidence/dispatch-critic-addendum-<taskId>.json` is the canonical force-tracked disposition path). Frontmatter and preimage-sensitive rules remain intact.
- `plugins/pipeline-core/scripts/agy-native-integrate.mjs` (484 lines, <= 1000):
  - `AGY17-3`: Exports `preserveWorktreeEvidence({ root, branch, dispatchId, briefingPath })` which resolves the child worktree from `git worktree list --porcelain` (matching `refs/heads/<branch>`, differing from `root`), copies regular non-symlink `<= 2 MiB` `<childWorktree>/evidence/<dispatchId>-red-evidence.txt` to `<root>/evidence/<dispatchId>-red-evidence.txt` (never overwriting an existing non-empty file), copies bounded contained `briefingPath` to `<root>/evidence/briefing-<dispatchId>.md` if absent, and fails open (`{ redEvidencePath, briefingCopyPath }`) on read errors. Invoked inside `apply` (before returning `AGYI-APPLIED` when `commitDispatchId` is non-null) and inside `landWithAuthorship` (before returning `AGYI-LANDED-WITH-AUTHORSHIP`).
- Tests (`plugins/pipeline-core/lib/critic-round.test.mjs` 789 lines, `plugins/pipeline-core/lib/critic-split.test.mjs` 784 lines, `plugins/pipeline-core/scripts/agy-native-integrate.test.mjs` 185 lines):
  - Added `AGY17-1a`, `AGY17-1b`/`AGY17-9`, and `AGY17-3` tests. In `critic-round.test.mjs` (`GF16-12`), added `delta: false` to the existing non-delta `prepareCriticRound({ auto: true })` mock call because `GF16-12` reuses an R2 fixture (`reviewRound: 1`) without mocking `critic-delta-round.mjs`; end-to-end R2+ auto-delta `prepareCriticRound` invocation is verified in `AGY17-1a`.

## Verification (in scratch clone `scratch/clones/c78-w3-critic`)

- RED before production edits: `evidence/c78-w3-delta-critic-red-preserve-red-evidence.txt` (`test-in.mjs` exit 1: 60 tests, 56 pass, 4 fail across `AGY17-1a`, `AGY17-1b`/`AGY17-9`, and `AGY17-3`).
- `plugins/pipeline-core/lib/critic-round.test.mjs`: 26/26 passed, exit 0.
- `plugins/pipeline-core/lib/critic-split.test.mjs`: 29/29 passed, exit 0.
- `plugins/pipeline-core/scripts/critic-split-merge.test.mjs`: 20/20 passed, exit 0.
- `plugins/pipeline-core/lib/critic-briefing-build.test.mjs`: 33/33 passed, exit 0.
- `plugins/pipeline-core/scripts/agy-native-integrate.test.mjs`: 5/5 passed, exit 0.
- `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs`: 98/98 passed, exit 0.
- `plugins/pipeline-core/lib/pins/critic-briefing-commands-are-admitted.test.mjs` + `opus-critic-only-batched-for-architecture-and-security.test.mjs`: 22/22 passed, exit 0.
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: 11/11 passed (`GMWKC01`..`GMWKC10`), exit 0.
- `scripts/post-sitting-checks.mjs --root scratch/clones/c78-w3-critic`: 10 of 10 checks GREEN (`architecture-boundary` 0 findings, `reader-inputs` equal, `doc-contracts-test` 81/81, `consumer-safe-paths-test` 9/9), exit 0.
- `plugins/pipeline-core/scripts/land-wave.test.mjs`: 20/28 passed, 8 failed (`exit 1`) due to pre-existing base-commit failure (`DRW-TEST-FIRST-REQUIRED` from `dispatch-record-write.mjs` in `3a3fd0b8c`, verified identically 20/28 passed, 8 failed on unedited `3a3fd0b8c`).

## Deliberately not changed

- `plugins/pipeline-core/scripts/dispatch-record-write.mjs` and `plugins/pipeline-core/scripts/land-wave.test.mjs` (pre-existing `DRW-TEST-FIRST-REQUIRED` mismatch in `3a3fd0b8c` outside W3-3 scope).
- `plugins/pipeline-core/reader-inputs/`, `plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json`, and all protected test paths (`TP-1`..`TP-13`).
