# c69-i2 — the doc reconciliation check runs over a whole release range instead of dying on git output above 1 MiB (candidate 69, item I2)

Applies ONLY on top of the held patch `c69` (the clone base commit, the repository `1f78392a5` plus that patch). It does not apply to the repository HEAD alone: apply `c69` first, then this patch (`git apply --check` was run against the integration clone `scratch/agent-out/c69-int`, exit 0; against the bare repository it fails by design).
Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

Measured on the WSL PC for the 0.7.0 release step: `check-doc-reconciliation.mjs --base <v0.6.3 commit> --candidate HEAD` exited 2 with `GIT-DIFF-ERROR ... git exited null` (14945 changed files). `gitDiffNameOnly` called `spawnSync` without `maxBuffer`; output above Node's 1 MiB default ends the call with ENOBUFS and status null, and the message hid the cause. Same class as the candidate 67E osv-scanner fix.

Changes (`harness/scripts/check-doc-reconciliation.mjs`, 650 -> 663 lines):

| Item | Status | Change |
| --- | --- | --- |
| 1 bound | done | one constant `GIT_MAX_BUFFER = 1 << 28` (same value the `ls-files` call already used); applied to `git diff --name-only` (gitDiffNameOnly), `git ls-tree -r --name-only` (gitLsTreeFiles), `git show --name-only` of a record/amendment commit (resolveAmendedCommit), `git show <sha>:<path>` (gitShowFile; a record or ADR file read) and `git ls-files` (now uses the constant, its comment moved onto the constant). |
| 2 message | done | new exported `describeGitFailure(result)`: stderr when present, else `git failed to run: <spawn error code>` when there is no exit status (for example ENOBUFS), else `git exited <status>`. Used by gitShowFile, gitLsTreeFiles, gitDiffNameOnly and gitLsFiles (every helper that builds such a message). The check's findings are unchanged; only how much is read and the error text change. |
| 3 tests | done | two cases in `check-doc-reconciliation.test.mjs`: (a) a range whose `git diff --name-only` AND the ADR-directory `git ls-tree` output exceed 1 MiB (13000 index-only entries with 90-character directory names under `docs/adr/pad/`, one shared blob, no files on disk; the fixture asserts its own diff output above 1 MiB) is read in full, no `GIT-DIFF-ERROR` / `GIT-LS-TREE-ERROR`, result ok; (b) a unit case for `describeGitFailure` (spawn error code, null stderr, stderr text, plain exit status). The file has no spawn seam, so the exported pure helper is the seam. The fixture builds in about 1 s. |

Not covered by a case (partial): the `git show --name-only` bound of an amended-in commit above 1 MiB has the bound applied but no dedicated large fixture; it uses the same constant.

## RED before the implementation (clone, original code)

`check-doc-reconciliation.test.mjs` with the new cases (the helper imported through a namespace import so the missing export did not fail the module load): 22 earlier cases ok, then
`AssertionError: expected a complete read, got: GIT-DIFF-ERROR ... -- git diff --name-only failed: git exited null`.
The unit case was not reached in the RED run (the run stops at the first failing case); it is a missing export on the original code.

## GREEN

`node scratch/agent-out/test-in.mjs scratch/agent-out/c69-i2 --test-timeout=600000 harness/scripts/check-doc-reconciliation.test.mjs`: tests 1, pass 1, fail 0, exit 0 (the file is one node test that runs all its own cases, including the two new ones, to completion).

## Read-only list: other git calls whose stdout grows with the repository or the range and have no maxBuffer (NOT changed)

harness/scripts:
- `check-dispatch-provenance.mjs:292` `git log --format=%H <base>..<candidate>` (grows with the range; same class as the defect).
- `check-dispatch-provenance.mjs:310` `git diff-tree --numstat -r --root <sha>` (grows with one commit's file count).
- `verify.mjs:81` `git status --porcelain=v1` (grows with the dirty tree).
- `apply-pending-protected-edits-part-1.mjs:85` `git status --porcelain=v1 --untracked-files=all`.
- `check-pr-contributor-gates.mjs:65` generic `git -C <root> <args>` helper (callers decide; no bound).
- `check-product-capability-inventory.mjs:89` generic `git <args>` helper with a 10 s timeout and no bound (the `ls-tree -r -z` at :252 is bounded).
- `check-verify-case-completion` / `verify-case-completion-augmentation.mjs:80` bound is an explicit 1 MiB (1048576), the same default class for a candidate Git read.

plugins/pipeline-core/scripts:
- `toolchain-preflight.mjs:212` `git status --porcelain=v1`; `release-preflight-cli.mjs:261` `git status --porcelain=v1`; `po-approval-request.mjs:39` `git status --porcelain=v1 --untracked-files=all`; `codex-critic-app-server.mjs:81` `git status --porcelain=v1 --untracked-files=all`; `security-scan.mjs:719` scoped `git status --porcelain=v1 -z --untracked-files=all`.
- `dispatch-authorship-verify.mjs:182` `git rev-list <range>` (grows with the range).
- `check-commit-type-range.mjs:32`, `check-protected-delta.mjs:10`, `release-preflight-cli.mjs:135`, `finish-feature-support.mjs:185,244`, `verify-evidence-producer.mjs:187`, `verify-topology-preflight.mjs:37`, `ai-assisted-hardening-gate.mjs:71`, `enforcement-conformance-cli.mjs:47`, `pipeline-state-c34-5.mjs:507`, `session-critic-finalizer.mjs:740` and `-cli-support.mjs:65,244`: generic `git <args>` runners without `maxBuffer`; whether stdout grows depends on the call sites (log, diff, ls-files); each needs a per-call-site review.
- `repository-mode-promote.mjs:79` `git diff --name-only -z HEAD -- <paths>` (bounded by the path list).

plugins/pipeline-core/lib (selected; the lib list was only partly reviewed):
- `critic-course-admission-support.mjs:133` `gitBytes` helper with an explicit 1 MiB bound is used for `diff --name-only -z <base> <candidate>` (:269), `rev-list <base>..<candidate>` (:266), `rev-list ... -- <manifest>` (:169): the same 1 MiB-class defect for a release-sized range; and `:94` `ls-tree --name-only -z <commit> specs/` with 1 MiB.
- `pipeline-state-plan-approval-core.mjs:160` `git(...)` helper without a bound (calls with output growing with the repository need a per-call review); its `ls-tree -r --full-tree HEAD` at :172 is bounded at 256 MiB.

## Not changed / not proven

- No other file was touched; none of the listed calls was changed.
- The check was not run against the real v0.6.3..HEAD range (14945 files); the fixture reproduces the failure class at 13000 entries above 1 MiB of output.
- The bound only raises how much output is read; which findings are reported is unchanged.
- Verify and PO acceptance remain with the Coordinator.
