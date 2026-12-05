# C77 W1 CI: Windows elevated owner (ADR-0128 D1) and macOS physicalTmpdir / OpenSSL 4.1.0 stdin fixes

Criterion binding: AC-264 (existing accepted criterion; PRD and Spec unchanged).
Patch: `c77-w1-ci-win-macos.patch` (clone commit `50ed3c0f2455e89c40d96e9432c6ad89ceebb645` on base `b1fcdcd5d892196ff3fc0c5787995698f3d48800`; `git apply --check` exit 0 against repository root).

## What

1. **CI-77-1 (ADR-0128 D1, PO tile E2 Option B — Windows elevated owner):**
   - `plugins/pipeline-core/lib/windows-private-state.mjs`:
     - `OBSERVE_SCRIPT` and `OBSERVE_BATCH_SCRIPT` emit boolean fields `isElevated` (via `[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`) and `ownerIsElevatedAdminBuiltin` (checked via `SecurityIdentifier.Value -eq 'S-1-5-32-544'` so localized Windows such as German `VORDEFINIERT\Administratoren` is recognized).
     - `parseObservation` and exported `batchRowShapeOk` accept optional booleans `isElevated` and `ownerIsElevatedAdminBuiltin` and reject malformed non-boolean values.
     - `evaluateWindowsPrivateState` and `evaluateWindowsPrivateFileUnderRoot` share `isOwnerAdmitted`, admitting `owner === current || (observation.isElevated === true && observation.ownerIsElevatedAdminBuiltin === true)` while keeping the DACL ACE check strict (`BUILTIN\Administrators` is never admitted as an ACE principal) and failing closed when the new fields are absent.
   - `plugins/pipeline-core/lib/windows-private-state.test.mjs`:
     - Added 5 focused unit tests (`WPS036`..`WPS040`, updating completion case count from 35 to 40) covering elevated builtin-admin owner (`secure`), non-elevated builtin-admin owner (`insecure`), elevated with foreign ACE in DACL (`insecure`), missing/malformed fields failing closed (`insecure`), and `batchRowShapeOk` / `parseObservation` boolean validation.
2. **CI-77-2 (macOS `PU-ALIAS` on `/var` symlink):**
   - `plugins/pipeline-core/scripts/pre-commit-hook-install.test.mjs`: line 1006 `minimalRoot` uses `realpathSync(tmpdir())` instead of `tmpdir()` so macOS `/var -> /private/var` does not trigger `PU-ALIAS` before `GHS-BASELINE-MISSING`.
3. **CI-77-3 (macOS OpenSSL 4.1.0 `EOPNOTSUPP=102` on inherited stdin socket) + C76 carry-over `outsideRepositoryTemp`:**
   - `plugins/pipeline-core/scripts/po-human-approval.test.mjs`: line 96 `outsideRepositoryTemp` uses `realpathSync(tmpdir())`; `applyKeyLever` closes only stdin (`["ignore", ...]`) while preserving stdout/stderr capture (`"inherit"` or `"pipe"`) when `namesKey` is true; extended `C76 CI-G10` test to assert `stdio` preservation.
   - `plugins/pipeline-core/scripts/onboarding-init.test.mjs`: `passinSpawn` places `-passin` right after `list[0]` (`[list[0], "-passin", ...list.slice(1)]`) and closes only stdin while preserving stdout/stderr when `derivesFixturePublicKey` is true; added `CI-77-3` unit test covering argument placement and `stdio` preservation.

## Why

GitHub Actions `cross-platform-smoke` run `47519019186` failed on all 8 Windows steps (51 cases) because an elevated Administrator token creates NTFS objects owned by `BUILTIN\Administrators` (`S-1-5-32-544`) even inside an owner-only DACL directory, and failed on 3 macOS steps (4 cases) due to `/var` symlink alias in `minimalRoot` and OpenSSL 4.1.0 `ui_open_session()` failing with `EOPNOTSUPP` (`errno=102`) on GitHub Actions' inherited stdin socket.

## Evidence

- RED (before production edit, `windows-private-state.test.mjs`): 40 tests, 33 pass, 2 fail (`WPS036` `'insecure'` vs `'secure'`, `WPS040` missing `batchRowShapeOk`), 5 skipped (`win32`-only), exit 1.
- GREEN in clone `scratch/clones/c77-w1-ci`:
  - `windows-private-state.test.mjs`: 40 tests, 35 pass, 0 fail, 5 skipped (`win32`-only), exit 0.
  - `pre-commit-hook-install.test.mjs --name "applyInstall then applyRemoval"`: 1 test, 1 pass, 0 fail, exit 0.
  - `po-human-approval.test.mjs --name "C21F:|ADR-0117"`: 4 tests, 4 pass, 0 fail, exit 0 (`C76 CI-G10`: 1/1 pass).
  - `onboarding-init.test.mjs --name "signature anchor reuses a key"`: 1 test, 1 pass, 0 fail, exit 0 (`CI-77-3`: 1/1 pass).
- Held patch check (`c77-w1-ci-win-macos.check.test.mjs`): 3 tests, 3 pass, 0 fail, exit 0.

## Not changed

Production OpenSSL spawn options in `po-human-approval.mjs` / `po-human-approval-part-2.mjs` (the production signing path requires interactive passphrase entry and is untouched); strict owner-only DACL ACE checks; other `tmpdir()` calls outside the briefed macOS failure sites (`pre-commit-hook-install.test.mjs:1279` left untouched as outside briefed scope).

## Not proven

Live Windows elevated-token PowerShell observation (`OBSERVE_SCRIPT` / `OBSERVE_BATCH_SCRIPT`) and live macOS `/var` symlink / OpenSSL 4.1.0 `cross-platform-smoke` CI execution could not run on this Linux host; those paths are proven by unit tests against mocked observations and spawn wrappers and await the next `cross-platform-smoke` run.
