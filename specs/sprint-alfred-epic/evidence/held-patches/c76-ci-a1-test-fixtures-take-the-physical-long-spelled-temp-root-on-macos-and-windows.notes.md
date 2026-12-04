# C76 CI-A1 — test fixtures take the physical, long-spelled temp root on macOS and Windows (CI-G1, CI-G2, CI-G5)

Held patch against the applied C75 chain plus the C76 intake (base `ab6401ed8`). Source: `plans/c76/ci-triage.md`, groups CI-G1, CI-G2, CI-G5, cross-platform-smoke run 47284411264.
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes (TEST files only, no product file)

Each fixture root is now `realpathSync.native(mkdtempSync(join(realpathSync.native(tmpdir()), prefix)))`, written inline at each site (no shared helper, because other C76 slices edit other test files in parallel).

- `plugins/pipeline-core/install-agy.test.mjs`: the roots of the g6-source-script, settings, settings-alias, first-preflight, cwd-discovery, upgrade, sync and c39-central-snap fixtures; the attestation assertion (`realpathSync` -> `realpathSync.native` on both sides). CI-G5: the expected `local-marketplace` pluginRoot is `join("/local/marketplace", "plugins", "pipeline-core")` instead of a hard-coded `/`-joined string.
- `plugins/pipeline-core/scripts/antigravity-topology-integration.test.mjs`, `pre-commit-hook-install.test.mjs` (plugin root and the shared `workDir` fixture), `pre-push-hook-install.test.mjs` (frozen plugin root and the shared fixture), `onboarding-init.test.mjs` (the two root/home helpers): same form; `realpathSync` added to the `node:fs` import.
- `plugins/pipeline-core/scripts/scratch-sweep.test.mjs` :78 :79 :111: `fs.realpathSync` -> `fs.realpathSync.native`.
- `plugins/pipeline-core/lib/test-private-tmp.mjs` :82: the shared private fixture root is physical and long-spelled.

Why: macOS `os.tmpdir()` is under `/var` (a link to `/private/var`), so fixtures hit the product's deliberate alias refusals (GS-ALIAS, PU-ALIAS, ATR-DIRECTORY, "Unsafe Antigravity settings parent"). Windows `os.tmpdir()` is the 8.3 spelling (`RUNNER~1`) while git and native realpath report the long name; JS `realpathSync` does not expand 8.3, `realpathSync.native` does.

## Checks (clone, Linux)

- RED (before any edit): `install-agy.test.mjs` run in-process with `TMPDIR` set to a SYMLINK to a private directory: 12 cases failed on the alias refusals ("Unsafe Pipeline plugin path", "Unsafe Antigravity settings parent", a null expected root).
- GREEN after: the same run, 31 of 34 pass, 1 todo, 2 fail. The 2 failing discovery cases (`SNT-A2-GIT-ROOT-MISMATCH`) are probably an artefact of the proxy link having to live under the repository checkout's `scratch/` (git then finds the outer repository); the same two cases pass in the ordinary run. That cause was not confirmed by a run with a plain, non-link TMPDIR in the same place.
- Ordinary runs through `scripts/clone-slice/test-in.mjs` (private tmp and home), all exit 0: `install-agy.test.mjs` 34 tests, 33 pass, 0 fail; `scratch-sweep.test.mjs` 28 tests, 27 pass, 0 fail, 1 skipped; `pre-commit-hook-install.test.mjs` 73 of 73; `pre-push-hook-install.test.mjs` 55 of 55; `antigravity-topology-integration.test.mjs` 9 of 9. `onboarding-init.test.mjs` 87 of 87.
- None of these runs used `capture-evidence.mjs`.

## Not changed / not proven

- The Windows 8.3 class (CI-G2) cannot be proven on Linux; the next CI run is the proof. macOS was not run either; the symlinked TMPDIR is the closest Linux equivalent.
- `test-in.mjs` cannot set `TMPDIR` to a link, so the symlink proof used a scratch script that sets `process.env.TMPDIR` and imports the one suite in-process. Only `install-agy.test.mjs` was run that way; the other touched suites were not run under a symlinked TMPDIR.
- Fixture sites the briefing did not list (for example the release-tag checkout, source-choice and the c39 gitless/desktop fixtures in `install-agy.test.mjs`, further `mkdtempSync(tmpdir())` calls in the hook suites and `onboarding-init.test.mjs`) were left as they are, to stay inside the briefed site list. If the next CI run still shows alias refusals there, they are the next sites.
- The briefed line numbers for `onboarding-init.test.mjs` were :110/:114; the file has them at :111/:115. No product defect was found.
