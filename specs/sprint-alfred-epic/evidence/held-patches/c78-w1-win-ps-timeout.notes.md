# c78-w1-win-ps-timeout — Harden Windows PowerShell cold-start timeout (20s + 1 ETIMEDOUT retry) and test-private-tmp harden check (AC-264)

Applies cleanly on base `7f4c29fc96d831c926b8235811721b5b24639ea3` (`git apply --check` exit 0).

## What it changes

- `plugins/pipeline-core/lib/windows-private-state.mjs`:
  - Exports `WINDOWS_POWERSHELL_TIMEOUT_MS = 20_000` and uses it in `invoke()` (was `7_000`), `observePrivateBatch()` / `prefetchPrivateTree()` (was `10_000`), and as fallback in `assessWindowsPrivatePaths()` (`options.timeout ?? WINDOWS_POWERSHELL_TIMEOUT_MS`, was `7_000`).
  - In `invoke()`, forwards optional `options.lstat` (default `lstatSync`) to `fixedPowerShell()` (same in `assessWindowsPrivatePaths()`, and `observeWindowsPrivatePath()` treats `options.lstat !== undefined` as non-memoable).
  - In `invoke()`, retries `run(...)` at most ONCE when the first attempt fails with `result?.error?.code === "ETIMEDOUT"` and `options.retryOnTimeout !== false`. Non-timeout errors and a second `ETIMEDOUT` fail closed immediately as `unavailable`. Adds zero new imports, preserving `GMWKC01`.
- `plugins/pipeline-core/lib/test-private-tmp.mjs`:
  - In `secureRoot(root, harden, assess)`, captures `let hardened = harden(root);` and retries `harden(root)` once when `hardened?.status === "unavailable"`. If still `unavailable`, throws `PRIVATE_TMP_ROOT_NOT_SECURE` naming `status=unavailable` and `hardened.reason ?? "none"` instead of masking a hardening failure as a DACL failure. Preserves `undefined` returns in existing `TEMP-SEAM-T` stubs and leaves all DACL/owner rules untouched.
- `plugins/pipeline-core/lib/windows-private-state.test.mjs`:
  - Adds `WPS041`–`WPS043` (and updates `completionCases.length` check from `40` to `43`) pinning `WINDOWS_POWERSHELL_TIMEOUT_MS === 20_000`, default timeouts in `observeWindowsPrivatePath` and `assessWindowsPrivatePaths`, single `ETIMEDOUT` retry + `retryOnTimeout: false`, and fail-closed `unavailable` on double `ETIMEDOUT` or non-timeout errors (`EACCES`, exit `1`).
- `plugins/pipeline-core/lib/test-private-tmp.test.mjs`:
  - Adds a unit test pinning that `harden` returning `{ status: "unavailable" }` is retried once (succeeding if the second attempt succeeds, and throwing `PRIVATE_TMP_ROOT_NOT_SECURE` with `status=unavailable` and the reason without calling `assess` if both fail).

## Verification (in scratch clone)

- RED before production edits: `evidence/c78-w1-win-timeout-red-evidence.txt` (exit 1; 49 pass, 4 fail — only the 4 new C78 cases, 8 win32-skipped).
- `plugins/pipeline-core/lib/windows-private-state.test.mjs`: 43 total, 38 pass, 0 fail, 5 skipped (`win32`-only native cases), exit 0.
- `plugins/pipeline-core/lib/test-private-tmp.test.mjs`: 18 total, 15 pass, 0 fail, 3 skipped (`win32` DACL semantics), exit 0.
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: 11 passed, 0 failed (`GMWKC01`–`GMWKC10`), exit 0.
- `plugins/pipeline-core/lib/pins/private-temp-root-not-secure-branch-has-no-test-seam.test.mjs` + `windows-private-state-observation-memo.test.mjs`: 24 total, 7 pass, 0 fail, 17 skipped (`win32`-only), exit 0.
- `scripts/post-sitting-checks.mjs`: 10 of 10 checks GREEN, exit 0.

## Not changed / coordinator follow-ups

- `harness/config/verify-case-completion-augmentations.v1.json` is not modified in this held patch; after landing, the coordinator refreshes `windows-private-state-tests` (`WPS041`–`WPS043`) via `node harness/scripts/check-verify-case-completion.mjs --sync-augmentations --since <base>` (or `scripts/refresh-derived-files.mjs`).
- Native `powershell.exe` cold-start timing on Windows is not directly executable on this Linux host (covered cross-platform via injected seams; native win32 validation runs on Windows CI / smoke).
