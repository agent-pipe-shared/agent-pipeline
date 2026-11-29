# c71-n — the push readers name the declared repository mode and the observed remote when they differ (candidate 71, toil row W-T12)

Applies after the held patch candidate 70, the first candidate 71 slices and ADRs, and C71-A, B2, C, F, H, H2, I and J, in that order (the patch is the delta of `dfc5cf668b4ee8f17fd426f0dfbabbd4c95675a7..HEAD` of the slice clone). It does NOT apply to the real checkout without them; against the integration clone `apply --check` is exit 0 (an exit 1 against the real repository is expected). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `scripts/repository-freshness.mjs`:
  - `observedPushRemote(repo)` (read-only): the push remote of the checked-out branch (`branch.<b>.pushRemote`, then `remote.pushDefault`, then `branch.<b>.remote`, each only if it is a configured remote), else `origin`, else the first configured remote; `none` when no remote exists; null when git cannot answer.
  - `repositoryModeDisagreement(declaredMode, observedRemote)`: null when they agree; otherwise `{ declaredRepositoryMode, observedRemote, code, message }` for two cases: `remote-tracked` with `none` (`REPOSITORY-MODE-REMOTE-TRACKED-WITHOUT-REMOTE`) and `local-only` with a remote (`REPOSITORY-MODE-LOCAL-ONLY-WITH-REMOTE`).
  - `inspectRepositoryFreshness` is now a thin wrapper over the unchanged body (renamed `inspectCore`). On a disagreement the result gains `declaredRepositoryMode`, `observedRemote`, `repositoryModeCode`, `repositoryModeMessage`; on agreement (and for `host-managed` or an invalid mode) the output is byte-identical to before.
- `scripts/push-prepare.mjs` `repositoryModeNotice`: a `remote-tracked` declaration with `git remote` empty yields a notice `PUSH-REPOSITORY-MODE-REMOTE-TRACKED-WITHOUT-REMOTE` carrying `declaredRepositoryMode` and `observedRemote`; the existing `PUSH-REPOSITORY-MODE-MISMATCH` notice (local-only with a remote) keeps its code, message and action and gains the same two fields.
- Direction check: `repository-mode-promote.mjs` supports only `--to remote-tracked` (`RMP-TARGET-UNSUPPORTED` otherwise). The `local-only` direction (declared remote-tracked, no remote) is therefore named in the message as unavailable there; it stays on the signed guard-override route, or the remote can be added. That command was not extended.
- Advice only: nothing writes the calibration, adds or removes a remote, or turns a notice into a refusal (`ready` does not move).

## Test-first and checks

RED on the base clone before the first production edit: `repository-freshness.test.mjs` failed C71-N-1 (`declared=undefined`), C71-N-2 (`declared/observed=undefined/undefined`), C71-N-4 (`observed=undefined`); `push-prepare.test.mjs` 104 of 105, C71-N-5 red (`TypeError: undefined is not iterable`, no notice). GREEN after the change: `repository-freshness.test.mjs` 1 of 1 file (all cases passed, plain-script suite), `push-prepare.test.mjs` 105 of 105.

New case ids (case-completion; each suite needs its case-completion row updated):
- `scripts/repository-freshness.test.mjs`: C71-N-1 to C71-N-4 (remote-tracked without remote incl. no-write check; local-only with remote; agreement adds no keys; branch push remote is the observed remote).
- `scripts/push-prepare.test.mjs` (104 to 105): C71-N-5.

## Not changed / not proven

- `repository-mode-promote.mjs`, the calibration, any remote, `finish-feature.mjs` and the other freshness consumers (additive keys only; they were not run).
- Not proven: no full Verify; no suite other than the two named. When git cannot list remotes no disagreement is reported (silent, as before).
- The two suites' case counts in registrations were not updated (outside the write scope).
- The check file asserts the file list only and runs no `git apply` (the patch is a delta on the chain).
