# c78-w5b-vcr01-repin — Re-pin 4 grown VCR01 `top-level-assertions` counts in `harness/scripts/check-verify-case-completion.test.mjs` (QG-04 extension only)

Apply order: developed and verified stacked on candidate `949bf1407912` (`949bf14079127e159269d2e37aa9fbb4541b69f9`) + all 14 prior C78 patches (`c78-chain/01-c6ce418b2.patch` through `08-cb6dd3181.patch`, `c78-w4-split-delta-economy.patch`, `c78-w4-land-wave-red-3a.patch`, `c78-w4b-critic-routing-neon-carbon.patch`, `c78-w4b-agy-integrate-preserve-polish.patch`, `c78-w5-claude-toil-guards-semgrep.patch`, `c78-w5-claude-handback-critic-ux.patch`), and also applies cleanly (`git apply --check`) against `949bf1407912`. Touches only:
- `harness/scripts/check-verify-case-completion.test.mjs` (4 lines changed in VCR01)

Criterion binding: AC-264 (`specs/sprint-alfred-epic/spec.md`).

## Cause

C78 W1–W5 added test assertions to four existing `top-level-assertions` suites tracked in `VCR01` of `harness/scripts/check-verify-case-completion.test.mjs`, causing `VCR01` to fail `deepStrictEqual` on the stacked C78 W1–W5 tree (`31/32` pass, `1` fail):
1. `critic-dispatch-preflight-tests` (`plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs`): `802` -> `807` (C78 W5-2).
2. `design-course-coordinator-tests` (`plugins/pipeline-core/scripts/design-course-coordinator.test.mjs`): `12` -> `27` (C78 W3-2).
3. `devplan-shell-sanctioned-recovery-tests` (`plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs`): `78` -> `94` (C78 W2-1/W3-1).
4. `g23-read-help-tests` (`plugins/pipeline-core/lib/guard/g23-read-help.test.mjs`): `103` -> `109` (C78 W5-1).

## Delivered

- `harness/scripts/check-verify-case-completion.test.mjs`: updated only those 4 measured `VCR01` `top-level-assertions` counts (QG-04 extension only, measured with the unchanged classifier) with inline QG-04 history comments:
  - `critic-dispatch-preflight-tests`: `802` -> `807`
  - `design-course-coordinator-tests`: `12` -> `27`
  - `devplan-shell-sanctioned-recovery-tests`: `78` -> `94`
  - `g23-read-help-tests`: `103` -> `109`

## Not changed

- Classifier logic, all other `VCR01` rows, all `VCR02`–`VCR32` checks, `harness/verify-suites.json`, and all protected test paths.

## Checks (in stacked clone `scratch/clones/c78-w5b-vcr01` and worktree root)

- RED (before edit on stacked W1–W5 clone `4df43d84cfa2`): `evidence/c78-w5b-vcr01-repin-red-evidence.txt` — `31/32` pass, `1` fail (`VCR01` failed solely on the 4 counts `802->807`, `12->27`, `78->94`, `103->109`), exit code `1`.
- GREEN (after edit on stacked W1–W5 clone): `node scripts/clone-slice/test-in.mjs scratch/clones/c78-w5b-vcr01 --test-timeout=120000 harness/scripts/check-verify-case-completion.test.mjs` — `32` tests, `32` pass, `0` fail, `0` skipped, exit code `0`.
- Held-patch check (on final worktree state): `node --test --test-timeout=120000 specs/sprint-alfred-epic/evidence/held-patches/c78-w5b-vcr01-repin.check.test.mjs`.
