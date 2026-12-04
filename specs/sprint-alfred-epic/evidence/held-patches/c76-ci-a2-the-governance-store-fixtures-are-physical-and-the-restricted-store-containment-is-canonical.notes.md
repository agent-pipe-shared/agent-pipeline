# C76 CI-A2 — the governance-store fixtures are physical, and the restricted-store containment is canonical (CI-G1, CI-G7, CI-G8)

Held patch against the applied C75 chain plus the C76 intake (base `ab6401ed8`). Source: `plans/c76/ci-triage.md`, groups CI-G1, CI-G7, CI-G8, cross-platform-smoke run 47284411264, step "Restricted governance store and Windows fsync" (macOS 58 cases, Windows 10 cases).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

Files: `plugins/pipeline-core/lib/governance-event-store.test.mjs` and `plugins/pipeline-core/lib/governance-event-store-support-1.mjs` only.

- **CI-G1 (test).** A local `physicalTmpdir()` (`realpathSync.native(os.tmpdir())`) replaces `os.tmpdir()` at every fixture `mkdtemp`/join of the file: `fixtureRoot`, `existingIdentityFixture`, the mode-bit probe and the second-layer sites (17 call sites in all). macOS reports its temp directory through `/var` -> `/private/var`, a link the store refuses in a repository or restricted-root path. The helper lives in the test file, not in `lib/test-tmpdir.mjs`, because that file is outside this slice's scope.
- **CI-G7 (test).** `existingIdentityFixture().prepare()` now builds the binding directory the way production does: `ensureAgentPipelineRoot(<common dir>)` then `ensureHardenedPrivateDirectory(root, directory)`, then asserts the directory assesses `secure`. The earlier recursive `mkdir` plus a leaf-only harden left the `.git/agent-pipeline` root with the inherited DACL. The `WIN-GES-T3 pin` case, which hardened the leaf by hand, now calls the same `prepare()`; its assertions are unchanged. Not provable on Linux (win32-only branch).
- **CI-G8 (product).** In `governance-event-store-support-1.mjs`:
  - new exported pure `isPathInsideRoot(root, target, platform)`: `path.relative` of the platform's own path API (win32 folds case and separators; another drive is outside) plus `relativeUnderRoot` from `lib/path-spelling.mjs` for the darwin case-insensitive-volume rule;
  - `assertAbsoluteOutsideRepository` is async and judges the CANONICAL forms: the `realpath` (native on win32: expands 8.3 names) of the nearest existing ancestor plus the remaining segments, for both the repository root and the store root. The old typed (lexical) test is kept as an additional condition, so the refusal is never narrower than before;
  - order bug: `assertRestrictedRoot` now runs `assertNoSymlinkAncestry` BEFORE `mkdir(create)`. A symlink alias into the repository used to create `<repo>/restricted` and only then be refused. The second ancestry check after `mkdir` stays (race window).

## New cases (for the case-completion rows)

All in `governance-event-store.test.mjs`:

- `C76 CI-G8: a symlink alias into the repository is refused as in-repository and creates nothing inside it`
- `C76 CI-G8: a store root spelled through a symlinked ancestor of the repository is refused as in-repository`
- `C76 CI-G8: a store root that is a symlink outside the repository is still refused, and nothing is created through it`
- `C76 CI-G8: a dangling link that points into the repository is refused and nothing is created behind it` (added after the RED run; green-only, a guard for the "refuse first" order, not RED-proven)
- `C76 CI-G8: the containment comparison folds case and separators on win32 and never lets a sibling prefix pass`

Two existing cases got one added control assertion each and no assertion removed (`existing repository identity: missing identity refuses ...`, `... file/root symlink aliases refuse`): the same fixture root is accepted once the binding is seeded, so each refusal classifies itself as coming from the identity or the alias and not from the root's spelling.

The existing `restricted storage stays outside the repository ...` case (its `GES-RESTRICTED-IN-REPOSITORY` assertion) stays green and unchanged.

## Checks (clone, Linux)

- RED (before the first production edit): 4 new cases failed on missing-behaviour assertions (GES-SYMLINK instead of GES-RESTRICTED-IN-REPOSITORY; `<repo>/restricted` and a directory behind an outside link created before the refusal; `isPathInsideRoot` absent). Evidence file: `evidence/C76-CI-A2-...-red-evidence.txt`.
- `governance-event-store.test.mjs`: 68 tests, 66 pass, 0 fail, 2 skipped (the two win32-only pins, skipped by their own host probe, unchanged). `governance-event-store.win-fsync.test.mjs`: 31 of 31. `guard-maintenance-window-kernel-closure.test.mjs`: 1 of 1.
- `c76-ci-a2-...check.test.mjs`: 3 of 3 (patch exists, `git apply --check` exit 0, only the two files above).

## Kernel note

`governance-event-store-support-1.mjs` is a never-liftable kernel module and gains one first-party import, `path-spelling.mjs`; both are already listed in `guard-maintenance-window-kernel-paths-b.mjs` (lines for `path-spelling.mjs` and `governance-event-store-support-1.mjs`), so no change outside this scope is needed. The production file stays far below 1000 lines.

## Not changed / not proven

- Windows case-folding and 8.3 halves of CI-G8 and the whole of CI-G7 cannot run on Linux: the folding is covered by the unit case on the pure comparison function with win32 spellings; the 8.3 expansion rests on `fs.promises.realpath` (native) and is not exercised here. macOS (CI-G1) was not run.
- The two macOS cases that passed for the wrong reason ("missing identity refuses", "file/root symlink aliases refuse") pass on Linux with their new control assertions; Linux's temp directory was already physical, so this shows the controls hold, not that the macOS refusal reason changed. The Linux repro of the triage (TMPDIR pointing at a symlink) could not be run: the guard refuses a scratch script that spawns a child process, and `test-in.mjs` sets its own TMPDIR. The macOS run itself is the remaining proof.
- Failure class "create before refuse": the other `mkdir` sites of the module (`records`, `receipts`, `ensureSafeDirectory`) all lie below a root whose ancestry is now checked first or check each segment with `lstat`; none was changed.
- Other CI-G1 sites (install-agy, topology, hook install, onboarding-init) and CI-G2/G9 belong to other slices.
- The full Verify run was not made.
