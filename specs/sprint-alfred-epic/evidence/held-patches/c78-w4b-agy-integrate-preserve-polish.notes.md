# c78-w4b-agy-integrate-preserve-polish — Polish `agy-native-integrate` `preserveWorktreeEvidence` ordering & `evidence/` creation

Apply order: developed and verified stacked on candidate `0cd6791b782b` + `c78-chain/01-c6ce418b2.patch` through `08-cb6dd3181.patch` + `c78-w4-split-delta-economy.patch` + `c78-w4-land-wave-red-3a.patch` (because it modifies code introduced in `08-cb6dd3181.patch`, it stacks on the C78 W1–W4a chain rather than applying directly to unstacked `0cd6791b782b`). Touches only:
- `plugins/pipeline-core/scripts/agy-native-integrate.mjs`
- `plugins/pipeline-core/scripts/agy-native-integrate.test.mjs`

Criterion binding: AC-264 (`specs/sprint-alfred-epic/spec.md`).

## Cause

Two cross-slice interactions in `c78-chain/08-cb6dd3181.patch`'s `preserveWorktreeEvidence` and `apply` (`--commit-dispatch-id` patch route) in `plugins/pipeline-core/scripts/agy-native-integrate.mjs`:

1. `preserveWorktreeEvidence` unconditionally ran `mkdirSync(join(rootReal, "evidence"), { recursive: true })` before copying `briefingPath`, even when `childWorktree === null` (or no child-worktree RED evidence existed) and `<root>/evidence/` did not exist. That recreated `evidence/` during `PATCH` in `land-wave.test.mjs` ("apply: a commit that landed but whose record failed..."), undoing `rmSync(evidence)` before `KEEP` ran and leaving `land-wave.test.mjs` at `28/29` instead of `29/29`.
2. In `apply` (`--commit-dispatch-id` route), `preserveWorktreeEvidence` ran *after* `commitThroughRecovery`, so a real child worktree's `evidence/<dispatchId>-red-evidence.txt` was not yet on `<root>/evidence/` when `goldfish-host-commit-recover.mjs` called `dispatch-record-write.mjs --attested-request`.

## Delivered

- `plugins/pipeline-core/scripts/agy-native-integrate.mjs`:
  - `preserveWorktreeEvidence`: removed `mkdirSync(join(rootReal, "evidence"), { recursive: true })` from the `briefingPath` copy block and gated briefing copying on `hasEvidenceDir` (`lstatSync(join(rootReal, "evidence"))` is a non-symlink directory). Consequently `<root>/evidence/` is only created when preserving an actual child-worktree RED evidence file; briefing copying still runs whenever `evidence/` already exists (or was just created by preserving a child-worktree RED file).
  - `apply`: moved `preserveWorktreeEvidence(...)` immediately before `commitThroughRecovery(...)` on the `--commit-dispatch-id` route so any preserved child-worktree RED log is on disk before `dispatch-record-write.mjs` attests the dispatch record.
- `plugins/pipeline-core/scripts/agy-native-integrate.test.mjs`: added `C78 W4b-2` test covering (1) non-worktree branch + absent `evidence/` does not create `evidence/`, (2) child worktree without RED file + absent `evidence/` does not create `evidence/`, (3) `--commit-dispatch-id` with child-worktree RED + valid v3 briefing/handback attests `testFirstEvidence: attested` in `dispatch-record-<id>.json` (not `recovery-landing-red-absent`), and (4) non-worktree branch + existing `evidence/` copies `briefingPath`.

## Not changed

- `plugins/pipeline-core/scripts/land-wave.mjs`, `plugins/pipeline-core/scripts/land-wave.test.mjs`, `plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs`, and `plugins/pipeline-core/scripts/dispatch-record-write.mjs`: untouched.
- `landWithAuthorship`: already runs `preserveWorktreeEvidence` before `land-wave.mjs`'s `attestLanded` call, so no reordering was needed there.

## Checks (in stacked clone `scratch/clones/c78-w4b-agyint` and worktree root)

- RED (before production edit): `evidence/c78-w4b-agy-integrate-preserve-polish-red-evidence.txt` — `1` failed (`AssertionError [ERR_ASSERTION]` on `preserveWorktreeEvidence` creating `evidence/briefing-NOWT-1.md`), exit code `1`.
- `agy-native-integrate.test.mjs`: `6/6` pass (`0` fail, `0` skipped), exit code `0`.
- `land-wave.test.mjs`: `29/29` pass (`0` fail, `0` skipped), exit code `0`.
- `goldfish-host-commit-recover.test.mjs`: `43/43` pass (`0` fail, `0` skipped), exit code `0`.
- `guard-maintenance-window-kernel-closure.test.mjs`: `11 passed, 0 failed` (`GMWKC01`–`GMWKC10`), exit code `0`.
- `post-sitting-checks.mjs`: `10 of 10 checks GREEN`, exit code `0`.
- `specs/sprint-alfred-epic/evidence/held-patches/c78-w4b-agy-integrate-preserve-polish.check.test.mjs`: verified on final worktree state.
