# w513 - lib/project-onboarding-v3.mjs stops importing scripts/pre-commit-hook-install.mjs (candidate 33, slice C33-L3PCH1, layering slice L3-rest edge 2)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

`plugins/pipeline-core/lib/project-onboarding-v3.mjs` line 95 imported `applyInstall` from `../scripts/pre-commit-hook-install.mjs`, which
inverted the layering (lib must not import scripts). ONE new lib file takes the installer code, byte for byte, and the script imports it back
and re-exports it (the precedent is `lib/pre-push-hook-install-core.mjs`):

| New file (`plugins/pipeline-core/lib/`) | Lines | Holds (moved byte for byte from `scripts/pre-commit-hook-install.mjs`, original lines) |
|---|---|---|
| `pre-commit-hook-install-core.mjs` | 1,192 | `decorateInstalledImpl` (167-177); `INSTALLER_VERSION`, `MARKER_SCHEMA`, `DECLINE_MARKER_SCHEMA`, `PLUGIN_ROOT` and the three `DEFAULT_PLUGIN_*_DIR` constants, `sha256`, `resolveGitPaths`, `markerPath`, `implPath`, `declineMarkerPath`, `readMarker`, `readDeclineMarker`, `renderShim` (180-258); `renderImpl` (265-1267 with its doc comment from 260: one declaration of 1,003 lines, not split); `planInstall` (1269-1303); `applyInstall` (1332-1371). The mid-file import of `assessHookCurrentness, renderSnapshotStaleCheck` (script line 1305) is carried into the core's import header. |

Size: 1,192 lines. The target is under 1,000; the PO decision of 2026-11-20 blocks nothing up to 1,300 and `renderImpl` alone is 1,003 lines, so the
move is one file. The only text that is not moved verbatim is the new header (comment, imports with `./` instead of `../lib/`) and one line at the
end, `export { sha256, resolveGitPaths, markerPath, implPath, declineMarkerPath, readMarker };`: the script keeps `planDecline`, `applyDecline`,
`planRemoval`, `applyRemoval` and the CLI, and they read those six private helpers, so they are exported by an export LIST (no moved declaration
gained a byte). `readDeclineMarker` stays private in the core.

Edits to the two existing files (the whole delivered change besides the new file):

- `scripts/pre-commit-hook-install.mjs` (1,443 to 260 lines): the header comment (lines 1-156) is unchanged; the moved declarations are removed; it imports
  `DECLINE_MARKER_SCHEMA, sha256, resolveGitPaths, markerPath, implPath, declineMarkerPath, readMarker, planInstall, applyInstall` from
  `../lib/pre-commit-hook-install-core.mjs` and re-exports `INSTALLER_VERSION, MARKER_SCHEMA, DECLINE_MARKER_SCHEMA, renderShim, renderImpl,
  planInstall, applyInstall`. `planDecline`, `applyDecline`, `planRemoval`, `applyRemoval` and the CLI block (usage line, verbs, exit codes) are
  byte-identical. Its imports of `node:child_process`, `node:crypto`, `node:url`, `chmodSync`, the snapshot libraries, `hook-currentness.mjs` went with the moved code.
- `lib/project-onboarding-v3.mjs`: line 95 only, `"../scripts/pre-commit-hook-install.mjs"` becomes `"./pre-commit-hook-install-core.mjs"`.

Path depth: `PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url))` is the plugin root from `scripts/` and from `lib/` alike (both one level below it), so
the three `DEFAULT_PLUGIN_*_DIR` defaults resolve to the same directories. The constants are private, so the proof observes them through `planInstall({ rootDir })` on a throwaway
git repository (base script, result script and core): `pluginLibDir`, `pluginHooksDir`, `pluginScriptsDir` equal `<plugin root>/lib`, `/hooks`, `/scripts` in all three.

## Why

Plan `specs/sprint-alfred-epic/plans/architecture-remediation-plan-2026-11-20.md` B.4, B.5, D.2: non-test files directly in `lib/` must not import
`scripts/` or `hooks/`. `rg` over `lib/` and `lib/guard/` (non-test) for the script name: one static import, `lib/project-onboarding-v3.mjs:95`
(the slice). The other hits are comments (`project-onboarding-v3.mjs:6769`, `human-guard-override.mjs:6872`, `guard-maintenance-window.mjs:529,552`),
a path string in the kernel list (`guard-maintenance-window.mjs:536`) and a name in a command list (`guard/command-catalogue.mjs:726`): none is an import and none changes.
One further import exists that the briefing did not list: `lib/project-uninstall.fixture.mjs:13` (`applyInstall as installPreCommit`, a test fixture
module). It is not in the write scope and is not an R1 offender (R1 does not name it); it keeps working through the script's re-export. See "Open".

## Proof (clone `scratch/agent-out/w513/clone`, base 4260b9242)

- Export surface, base versus result, one throwaway script (`scratch/agent-out/w513/proof.mjs`) importing both trees: `scripts/pre-commit-hook-install.mjs`
  11 exports, `lib/project-onboarding-v3.mjs` 66 exports; the same sorted names, equal `typeof`; for every function equal `name`, `length` and source text
  (8 + 47 functions), 3 + 19 non-function values deep-equal (path values compared after replacing the tree root). The seven moved names in
  `lib/pre-commit-hook-install-core.mjs` equal the base script's in name, length and source; the script re-exports the identical objects (`===`).
  `renderImpl(...)` (the generated hook text) and `renderShim(...)` return byte-identical strings to the base script for fixed arguments.
  Core exports: `DECLINE_MARKER_SCHEMA, INSTALLER_VERSION, MARKER_SCHEMA, applyInstall, declineMarkerPath, implPath, markerPath, planInstall, readMarker,
  renderImpl, renderShim, resolveGitPaths, sha256`.
- Boundary check on the clone (`architecture-boundary-check.mjs --root <clone> --json`): violations 122 before, 122 after; excepted 27 before, 27 after; source
  files 2,444 to 2,445. By rule after: `over-line-bound` 44, `unowned-path` 78 (as before). The script's over-line-bound finding (1,443 lines against its accepted 1,318) is gone;
  the new core is one `over-line-bound` finding of its own (1,192 lines, bound 1,000), so the count is unchanged. See "Policy".
- No import cycle (structural argument, not a graph run): the core's static imports are `node:` modules plus four lib files the base script imported already
  (`git-hook-runtime-snapshot`, `git-hook-snapshot-admission`, `hardened-private-directory`, `hook-currentness`); its only importers (the script and
  `lib/project-onboarding-v3.mjs`) already imported the script, so no new edge closes a loop through the core. It has no static import of `scripts/` or `hooks/`.
  Disclosed: the core still carries the `DEFAULT_PLUGIN_HOOKS_DIR` / `DEFAULT_PLUGIN_SCRIPTS_DIR` constants and the template's 20 `import()` sites that point at `hooks/`
  and `scripts/` (strings inside the generated hook text and `join(...)` path values, not imports of the core); architecture check case R1 does not count them
  (measured: only `project-onboarding-v3.mjs` leaves its list). The script's one-line comment above the mid-file import (script line 1304) was dropped with the import.
- The check test of this patch (5 cases) was RED before the work (patch absent, 5 of 5 failing, exit 1) and is GREEN after (5 of 5; the apply check exits 0 on the real HEAD).

## R1 entries to remove (finding, outside this slice's write scope)

`plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs`, case R1, list `LIB_INVERSION_OFFENDERS`: remove `"project-onboarding-v3.mjs"`.
Measured in the clone with the patch: R1 is red with exactly `project-onboarding-v3.mjs` named as no longer importing `scripts/` or `hooks/`; the other 55 cases pass.

## Kernel list entries needed (coordinator's job after the hand-back, not a stop condition)

`lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 in the clone: 0 violations before, 4 after (the other ten cases pass):

1. `lib/project-onboarding-v3.mjs` imports `./pre-commit-hook-install-core.mjs`, not in `NEVER_LIFTABLE_KERNEL_PATHS`;
2. `scripts/pre-commit-hook-install.mjs` imports `../lib/pre-commit-hook-install-core.mjs`, not in the list. Both are fixed by ONE entry:
   `plugins/pipeline-core/lib/pre-commit-hook-install-core.mjs` in `NEVER_LIFTABLE_KERNEL_PATHS` (`lib/guard-maintenance-window.mjs`) and its name in
   `docs/guard-maintenance-window-threat-model.md` (case GMWKC03);
3. the script "declares 20 dynamic-import edge(s) in DYNAMIC_IMPORT_EDGES but its source actually contains 0": the generated-hook template (and its 20 `import()` call
   sites) moved with `renderImpl`;
4. the core "contains a dynamic import() the static scanner cannot classify". Items 3 and 4 are fixed by moving the `DYNAMIC_IMPORT_EDGES` entry of
   `plugins/pipeline-core/scripts/pre-commit-hook-install.mjs` (in `lib/guard-maintenance-window-kernel-closure.test.mjs`, line 292) to the key
   `plugins/pipeline-core/lib/pre-commit-hook-install-core.mjs` with the specifiers restated relative to `lib/`, as done for `pre-push-hook-install-core.mjs`
   (same 20 entries, same order): `node:fs`, `node:crypto`, `./human-guard-override.mjs`, `../scripts/guard-human-override.mjs`,
   `./hardened-private-directory.mjs`, `../scripts/check-private-identifiers.mjs`, `../hooks/guard-gate-strength.mjs`, `./protected-test-paths.mjs`,
   `../scripts/check-protected-path-integrity.mjs`, `./signed-quality-package.mjs`, `./handover-rotation.mjs`, `./guard-maintenance-window.mjs`,
   `./plan-spec-state-v2.mjs`, `../scripts/pipeline-state.mjs`, `./staged-observation-doc-classification.mjs`, `./calibration-verify-commit-transition.mjs`,
   `node:fs`, `./calibration-verify-commit-transition.mjs`, `../scripts/repository-mode-promote.mjs`, `node:fs`.
   This restated list is derived from the existing entry (specifier by specifier), it was not run, because the test file is outside this write scope.

## Policy (not edited)

`architecture/boundary-policy.json` lines 604-608: the over-line-bound exception for `plugins/pipeline-core/scripts/pre-commit-hook-install.mjs` (maxLines 1318) is now stale
(the boundary check lists it under `staleExceptions`; the script has 260 lines). The new `lib/pre-commit-hook-install-core.mjs` (1,192 lines) is over the 1,000 bound and has no
exception; the coordinator replaces the stale exception with one for the core, within the PO's 1,300-line rule, or accepts the finding. Two other stale entries named by the same
check (`lib/project-onboarding-v3.test.mjs`, `scripts/pre-commit-hook-install.test.mjs`) are not caused by this change.

## Fixture closure lists

None of the four hand-kept fixture lists (`lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs`,
`harness/scripts/check-verify-suite-registration.test.mjs`, `lib/project-onboarding-v3.test.mjs` SECGATE-2) needs the new file: the first three name neither
`pre-commit-hook-install` nor `project-onboarding-v3` (rg, no hit); SECGATE-2's copy map is the closure of `security-scan.mjs`, which does not import either. The places that name the
precedent `pre-push-hook-install-core.mjs` (rg over `plugins`, `architecture`, `docs`, `harness`, `project`, non-patch) are exactly: the kernel list, the threat model, the kernel-closure test and the
two importers; the new core needs the first three, as listed above.

## Pins that need an update

One, found by reading how suites use the script text (`rg readFileSync` over the 29 suites naming it):
`plugins/pipeline-core/lib/pins/signature-ceremony-requires-operator-work-and-breaks.test.mjs`, case "RED: a commit refused by the git pre-commit hook seeds a human-override request and prints a signing command",
line 171, reads `scripts/pre-commit-hook-install.mjs` and asserts `/recordHumanGuardDenial/` (the generated-hook template, which moved). Measured red in the clone (`--name` of that case). The exact one-line change:
`const src = readFileSync(join(PLUGIN_ROOT, "scripts", "pre-commit-hook-install.mjs"), "utf8");` to
`const src = readFileSync(join(PLUGIN_ROOT, "lib", "pre-commit-hook-install-core.mjs"), "utf8");`. Not edited (a test file, outside the write scope).

## Red caused by something else (not by this move)

`lib/project-onboarding-v3.test.mjs`, case "the fixture's own security-scan.mjs call graph, deployed with no repo root above it ... (SECGATE-2)": `Cannot find module <fixture>/plugins/pipeline-core/lib/gitleaks-core.mjs imported from
<fixture>/scripts/security-adapters/gitleaks.mjs`. The fixture's hand-kept copy map (test lines 6183 ff.) lacks `lib/gitleaks-core.mjs`, which `scripts/security-adapters/gitleaks.mjs` imports (line 92 at the base too, `rg` in the
extracted base tree): an earlier slice moved that code into lib and the list was not restated. It does not involve the installer or the onboarding hook install. Needs one `COPY_MAP` entry
(`["./gitleaks-core.mjs", ["plugins", "pipeline-core", "lib", "gitleaks-core.mjs"]]` and whatever `gitleaks-core.mjs` imports in turn); not edited.

## Not changed

No export name, signature or behaviour of the script or the onboarding module; no map, boundary policy, fitness model, kernel list, threat model or any test file; no new
schema, status, writer or mirrored copy. `renderImpl` is not split. The comment lines naming the script elsewhere in `lib/` stay.

## Result block: suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`)

Green: `scripts/pre-commit-hook-install.test.mjs` 73/73; `scripts/pre-commit-hook-install.trust-anchor-bootstrap.test.mjs` 6/6; `scripts/installed-bootstrap-import-closure.test.mjs` 1/1;
`lib/git-hook-runtime-snapshot.test.mjs` 8/8; importing suites `scripts/hook-currentness.digest-once.test.mjs` 17/17, `lib/hardened-private-directory.install.test.mjs` 3/3,
`scripts/install-snapshot-progress.test.mjs` 4/4, `lib/project-uninstall.test.mjs` 20/20 (loads the script through `lib/project-uninstall.fixture.mjs`), `scripts/hook-refresh-detection.test.mjs` 41/41,
`lib/pins/script-mediated-writes-bypass-protected-test-paths.test.mjs` 14/14, `lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs` 44/44,
`scripts/mid-session-hook-refresh.test.mjs` 3/3, `scripts/project-reset-git-hooks.test.mjs` 17/17.
Red, caused by this change (reported, not fixable inside the write scope): kernel-closure GMWKC01 (4 violations, 0 before; the other ten cases pass), architecture-boundary-check case R1 (stale list entry; 55 of 56 pass),
and the pin case in `lib/pins/signature-ceremony-requires-operator-work-and-breaks.test.mjs` (run with `--name` for that one case only; the rest of that file was NOT run).
Red, not caused by this change: SECGATE-2 in `lib/project-onboarding-v3.test.mjs` (above). The whole file ran once (246 s); its filtered output showed that one FAIL line, but the file's own pass/fail
summary line was not captured, so "no other case in it failed" is not claimed as measured.
Suites NOT run: `scripts/project-onboarding-v3*.test.mjs`, `lib/project-onboarding-v3.flap.test.mjs`, `lib/project-onboarding-v3-answers-file.test.mjs`, `scripts/pipeline-start-preflight*.test.mjs`,
`scripts/clone-hook-readiness.*.test.mjs`, `scripts/repository-mode-promote.test.mjs`, `scripts/d3-signed-reconcile-commit.test.mjs`, `scripts/installed-plugin-attestation-host.test.mjs`,
`lib/hardened-private-directory.test.mjs`, `lib/trust-anchor-bootstrap-circularity.repro.test.mjs`, the remaining `lib/pins/*` suites that name the script.

## Not proven / open

- Verify, Critic review and PO acceptance are not run.
- `lib/project-uninstall.fixture.mjs:13` still imports the script (a fixture module, not an R1 offender, outside the write scope); it keeps working through the script's re-export.
- `lib/project-uninstall.fixture.mjs:13` still imports the script (see Why); repointing it needs a file outside this write scope.
