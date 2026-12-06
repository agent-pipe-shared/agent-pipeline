# c78-w4-land-wave-red-3a — PO Decision 3A: fallback `noRedReason` on recovery/wave attested requests

Apply order: developed and verified stacked on candidate `5a00e384ced6` + `c78-chain/01-c6ce418b2.patch` through `08-cb6dd3181.patch` (also applies cleanly to `5a00e384ced6`: `git apply --check` exits 0). Touches only:
- `plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs`
- `plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs`
- `plugins/pipeline-core/scripts/land-wave.mjs`
- `plugins/pipeline-core/scripts/land-wave.test.mjs`

Criterion binding: AC-264 (`specs/sprint-alfred-epic/spec.md`), PO Decision 3A (2026-12-06).

## Cause

`dispatch-record-write.mjs` (`resolveGoldfishTestFirst`) enforces `DRW-TEST-FIRST-REQUIRED` for every Goldfish attested dispatch record unless either valid RED evidence exists at `evidence/<dispatchId>-red-evidence.txt` (or `specs/<feature>/evidence/<dispatchId>-red-evidence.txt`) or `noRedReason` is supplied. Neither `goldfish-host-commit-recover.mjs` (`landRecordOnly`) nor `land-wave.mjs` (`attestLanded`) passed a fallback `noRedReason` when writing `scratch/attested-<dispatchId>.json`, causing checkpoint/recovery/wave landings without a RED file to fail record creation (`GHCR-RECORD-FAILED` / `LW-RECORD-FAILED`: `DRW-TEST-FIRST-REQUIRED`).

## Delivered

- `plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs`: `apply` passes `options.noRedReason` to `landRecord` / `landRecordOnly`, which writes `noRedReason: typeof noRedReason === "string" ? noRedReason : "recovery-landing-red-absent"` into `scratch/attested-<dispatchId>.json`.
- `plugins/pipeline-core/scripts/land-wave.mjs`: `attestLanded` writes `noRedReason: typeof noRedReason === "string" ? noRedReason : "recovery-landing-red-absent"` into `scratch/attested-<dispatchId>.json`.
- Because `resolveGoldfishTestFirst` (`dispatch-record-write.mjs:125-140,266-267`) checks `evidence/<dispatchId>-red-evidence.txt` first and only falls back to `noRedReason` when no valid RED evidence exists, existing/preserved RED evidence is still attested (`testFirstEvidence: attested`), recovery/wave landings without RED record `testFirstEvidence: absent; no-RED reason: recovery-landing-red-absent`, and direct `dispatch-record-write.mjs` calls without RED or `--no-red-reason` remain strictly enforced.
- `plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs` and `plugins/pipeline-core/scripts/land-wave.test.mjs`: added `C78 W4-3 (PO Decision 3A)` tests covering both RED-present (attested) and RED-absent (`recovery-landing-red-absent`) paths.

## Not changed / residual finding

- `plugins/pipeline-core/scripts/dispatch-record-write.mjs` and `plugins/pipeline-core/scripts/agy-native-integrate.mjs`: untouched.
- In `land-wave.test.mjs` on the stacked C78 W1-W3 clone, all 8 baseline `DRW-TEST-FIRST-REQUIRED` failures and the new `C78 W4-3` case pass (`28/29`), leaving 1 existing case (`apply: a commit that landed but whose record failed is reported landed with the record code (never as refused and uncommitted), and the run is partial`) failing (`KEEP` gets `attested` instead of `LW-RECORD-FAILED`). Root cause outside this slice's scope: `c78-chain/08-cb6dd3181.patch` added `preserveWorktreeEvidence` in `plugins/pipeline-core/scripts/agy-native-integrate.mjs:370,411`, which creates `evidence/` when copying `briefingPath` for `PATCH` (even with no child worktree and failed `commitThroughRecovery`), undoing `land-wave.test.mjs:348`'s `rmSync(evidence)` setup before `KEEP` runs (previously masked by `DRW-TEST-FIRST-REQUIRED`).

## Checks (in clone `scratch/clones/c78-w4-landwave` and worktree root)

- RED (before production edits): `evidence/c78-w4-land-wave-red-3a-red-evidence.txt` — `2` failed (`DRW-TEST-FIRST-REQUIRED`), exit code `1`.
- GREEN (`C78 W4-3` pattern): `2/2` pass, exit code `0`.
- `land-wave.test.mjs`: `28/29` pass, `1` fail (the `agy-native-integrate.mjs:370,411` `evidence/` creation interaction above; baseline on W1-W3 was `20/28` pass, `8` fail).
- `goldfish-host-commit-recover.test.mjs`: `43/43` pass, `0` fail.
- `dispatch-record-write.test.mjs`: `56/56` pass, `0` fail.
- `agy-native-integrate.test.mjs`: `5/5` pass, `0` fail.
- `guard-maintenance-window-kernel-closure.test.mjs`: `11 passed, 0 failed` (`GMWKC01`–`GMWKC10`).
- `post-sitting-checks.mjs`: `10 of 10 checks GREEN`.
- `specs/sprint-alfred-epic/evidence/held-patches/c78-w4-land-wave-red-3a.check.test.mjs`: verified on final tree (see report).
