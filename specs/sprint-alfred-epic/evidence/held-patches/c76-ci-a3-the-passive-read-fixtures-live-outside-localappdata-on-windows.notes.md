# C76 CI-A3 — the passive-read fixtures live outside %LOCALAPPDATA% on Windows (CI-G3, CI-G5 part)

Held patch against the applied chain (base `ab6401ed8`). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `plugins/pipeline-core/lib/win32-fixture-base-test-support.mjs` (test-only, not a product module): `fixtureTmpBase()`. Off win32 it returns `os.tmpdir()` unchanged. On win32 it compares the temp root with `%LOCALAPPDATA%` canonically (`realpathSync.native` of both, so the 8.3 spelling `RUNNER~1` equals `runneradmin`); inside it, the base becomes the sibling-of-checkout directory `.pipeline-fixture-tmp` (never the gitignored `scratch/`).
- `hooks/guard-lifecycle-ready.test.mjs`: only the local `tmpdir()` helper body and one import. The helper now delegates to the shared function.
- `lib/passive-read-policy.test.mjs`: `tmpdir` is the shared function (covers the former `:14 :120 :222 :263 :461 :629` uses); the `/var/tmp` fixture (CI-G5) stays `/var/tmp` off win32 and uses the relocated base on win32. Two new cases pin the canonical comparison (short TEMP inside long LOCALAPPDATA moves; a temp root elsewhere stays) and the no-op off win32.

## Why

The recursive tree screens of `passive-read-policy.mjs` refuse anything inside APPDATA/LOCALAPPDATA on win32 and the old helper never relocated on the runner (prefix comparison of a short against a long spelling). PO decision 2026-12-04: `%TEMP%` stays refused; only the tests move their fixture base.

## Checks

- `passive-read-policy.test.mjs` in the clone on Linux: 22 of 22 pass (20 existing + 2 new).
- `post-sitting-checks` in the clone: 9 of 10 GREEN incl. suite-registration and architecture-boundary; `capability-inventory` RED (`capabilities[35]` references a missing verify-phase surface), unrelated to these files.

## Not changed / not proven

- `lib/passive-read-policy.mjs` and every product file are untouched; the NE-5 named-exception question stays with the PO.
- The Windows-only part is unproven until the next CI run: the new cases simulate win32 with injected paths on Linux.
- The `guard-lifecycle-ready.test.mjs` suite was not run in full (Full Verify running on this machine).
- The new support module has no test file of its own (its cases sit in `passive-read-policy.test.mjs`); no registration needed beyond that file; the architecture-boundary check reported no finding.
- Test-first order: the support module was written before the new cases were run; no RED artefact exists.
