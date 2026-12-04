# C76 CI triage: cross-platform-smoke run 47284411264 (all steps, `ab6401ed8`)

Read-only triage of the failed-step logs (`gh run view 47284411264 --log-failed`), with every claim checked against the code. Ubuntu is green in all 12 steps. macOS has 83 failing cases in 6 steps, Windows 71 in 10 steps. No case is flaky: every failure is deterministic within its fixture class. Paths are relative to `plugins/pipeline-core/` unless they start with `.github/` or `backlog/`.

## Summary

| Group | Platform | Steps | Cases | Class | Fix location |
|---|---|---|---|---|---|
| CI-G1 non-physical `os.tmpdir()` (macOS `/var` -> `/private/var`) | macOS | governance store, Antigravity, git hook, consumer pre-push (+ signing key reuse, probable) | 80 (+1) | TEST | a `physicalTmpdir()` helper (`realpathSync.native(tmpdir())`) in `lib/test-tmpdir.mjs`, used at the fixture sites below |
| CI-G2 Windows 8.3 short tmpdir (`RUNNER~1`) vs the long spelling git reports | Windows | scratch sweep, Antigravity, git hook, consumer pre-push | 28 | TEST (product hardening optional) | `lib/test-private-tmp.mjs:82`, the same helper; `scratch-sweep.test.mjs:78/79/111`; `install-agy.test.mjs:398/857` |
| CI-G3 the recursive tree screens refuse `%LOCALAPPDATA%\Temp` (CI-4) | Windows | passive host read, runner read guard | 10 | TEST (plus a PO question on NE-5) | `lib/passive-read-policy.test.mjs` fixture base; the existing relocation helper `hooks/guard-lifecycle-ready.test.mjs:270-278` compares `RUNNER~1` with `runneradmin` and never relocates |
| CI-G5 POSIX literals in tests | Windows | passive host read, Antigravity | 2 | TEST | `passive-read-policy.test.mjs:86` (`/var/tmp`); `install-agy.test.mjs:255-262` (hard-coded `/`) |
| CI-G6 POSIX mode bits in the initial-answers journal | Windows | onboarding trust and language | 11 | **PRODUCT** | `lib/onboarding-initial-answers-transaction.mjs:52,57,76-77`: `(stat.mode & 0o077) !== 0` is always true on win32 (0o666), so the journal refuses the marker it just created. Every Windows user on first-answer onboarding hits it |
| CI-G7 the binding fixture hardens only the leaf, not the `.git/agent-pipeline` root | Windows | governance store | 9 | TEST (likely) | `lib/governance-event-store.test.mjs:1378-1383`: use `ensureAgentPipelineRoot` + `ensureHardenedPrivateDirectory` as production does |
| CI-G8 the restricted-store containment is a string-prefix check | Windows (masked on macOS) | governance store | 1 | **PRODUCT** (probable) | `lib/governance-event-store-support-1.mjs:183-198`: `repositoryRoot` is realpath'd, `storeRoot` only resolved, so a case-different or 8.3 spelling bypasses "restricted storage must be outside the repository". Also an order bug at `:222-231`: `mkdir(target)` runs before `assertNoSymlinkAncestry` |
| CI-G9 private-state assurance refuses files right after the write | Windows | Antigravity, git hook, signing commands, signing key reuse | 10 | UNKNOWN | `lib/private-boundary.mjs:145`, `lib/git-hook-runtime-snapshot.mjs:58`, `governance-scope.mjs:397`: the reason string of the non-`secure` verdict is dropped, so the log cannot tell an owner mismatch (elevated runner token) from an unhardened fixture root. Related backlog item `backlog/items/2026-10-05-windows-os-temp-root-dacl-fails-private-state-assurance-for-test-fixtures.md`. Discriminator: carry the reason into the messages, run once more |
| CI-G10 a real `openssl` prompts for the passphrase on macOS | macOS | printed signing commands | 2 | UNKNOWN (tool/environment) | `po-human-approval.test.mjs:156-179` `applyKeyLever` appends `-passin` after the other args; the macOS OpenSSL gave `open_console ... errno=102`, `unable to get passphrase`. Hypothesis: put `-passin` right after the subcommand; print `openssl version` once |

## Notes per group

- **CI-G1 fixture sites:**
  - `governance-event-store.test.mjs`: `:94` and `:1369`, then the second layer `:461`, `:853`, `:954`, `:1005`, `:1050`, `:1142`, `:1243`, `:1259`, `:1274`, `:1289`, `:1302`, `:1311`, `:1323`, `:1346`.
  - `install-agy.test.mjs`: `:106`, `:222`, `:241`, `:285`, `:381`, `:424`, `:659`.
  - `scripts/antigravity-topology-integration.test.mjs:22`.
  - `scripts/pre-commit-hook-install.test.mjs`: `:49`, `:145`.
  - `scripts/pre-push-hook-install.test.mjs`: `:43`, `:88`.
  - `scripts/onboarding-init.test.mjs`: `:110`, `:114` (probable).
  - Linux repro: point `TMPDIR` at a symlink to a temp directory and run `lib/governance-event-store.test.mjs`.
  - Two macOS cases pass for the wrong reason today (missing identity refuses; file/root symlink aliases refuse), so recheck them after the fix.
- **CI-G2:** `realpathSync` in JS does not expand the 8.3 name; `realpathSync.native` does. Product comparisons that are case- and 8.3-sensitive: `governance-scope.mjs:118`, `lib/public-core-observation.mjs:174`, `scripts/scratch-sweep.mjs:88`. `lib/path-spelling.mjs` folds case and separators but not 8.3.
- **CI-G3 and the PO question:**
  - Named exception NE-5 (`lib/passive-read-policy.mjs:39`, `AppData/Local/Temp`, live until 2027-04-22) lifts the "inside a protected root" refusal at `:475` for single-file and non-recursive reads.
  - The tree screens (`:283`, `:300`, `:353`, `:359`) do not consult it.
  - So today `%TEMP%` is refused only for recursive reads.
  - NE-5 also lifts the refusal of a declared key directory (credential roots, machine-plane `poKeyDirectory`, the repository key directory) that sits under `%TEMP%` (`passive-read-policy.test.mjs:146`, expected refused, admitted on Windows).
- **CI-G9:** hardening itself works on the runner: `privateMkdtemp` reaches `secure`. The candidate reasons are `lib/windows-private-state.mjs:95` (owner), `:102` (foreign ACE) and `:536` (unhardened root).

## Step index

| Platform | Step | Groups |
|---|---|---|
| macOS | Restricted governance store | G1 |
| macOS | Antigravity installer and topology | G1 |
| macOS | Git hook installation | G1 |
| macOS | Consumer pre-push installation | G1 |
| macOS | Existing signing key reuse | G1 (probable) |
| macOS | Printed signing commands | G10 |
| Windows | Passive host read boundary | G3 (9), G5 (1) |
| Windows | Scratch sweep | G2 (24) |
| Windows | Restricted governance store | G7 (9), G8 (1) |
| Windows | Antigravity installer and topology | G2 (2), G5 (1), G9 (4) |
| Windows | Git hook installation | G2 (1), G9 (1) |
| Windows | Consumer pre-push installation | G2 (1) |
| Windows | Onboarding trust and language | G6 (11) |
| Windows | Existing signing key reuse | unknown (probably G9) |
| Windows | Printed signing commands | G9 (4) |
| Windows | Runner read guard boundary | G3 (1) |
