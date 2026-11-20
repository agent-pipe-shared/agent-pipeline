# w471 - the command grammar moves into lib (candidate 33, slice C33-L2GR1, plan B.4/B.5 row "lib to hooks, command grammar")

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

targeted delivery: blocked (checkpoint). The move is done and behaviour-preserving (export surface identical), but it is NOT
safe to apply alone: `scripts/codex-critic-app-server.mjs` (outside this write scope) snapshots the Codex Critic module graph by a
file list, and that list needs one more entry (see "Companion change needed", proven in the clone). Without it two cases of
`scripts/codex-critic-host.test.mjs` (CCH119, CCH137) are red and the Codex Critic runtime cannot import the grammar.

Open items (Coordinator decisions, both of the same class: a fixed file list or hash that names the hook and no longer covers the grammar code):
(1) the Codex Critic snapshot list, see "Companion change needed"; (2) `lib/human-guard-override.mjs` `pluginIdentity()` binds
`hooks/guard-command-grammar.mjs` as `grammarSha256`, which is now the facade, see "Not changed / left for the Coordinator"
(security-relevant; not changed because it would be a new field and a behaviour change).

## What

`hooks/guard-command-grammar.mjs` (670 lines, a library with no hook entry code) keeps its path and all 10 export names. Its whole
implementation moved, byte-identically, into one new file `plugins/pipeline-core/lib/guard-command-grammar-core.mjs` (670 lines; one
file because nothing in the hook is private to a hook: every declaration is reachable from `parseGuardCommand`, so a second part file
would only add an edge). The only changed lines of the core versus the base hook are the two relative imports
(`"../lib/git-cmd.mjs"` to `"./git-cmd.mjs"`, `"../lib/passive-read-policy.mjs"` to `"./passive-read-policy.mjs"`). The hook is now a
facade (20 lines): `export { <10 names> } from "../lib/guard-command-grammar-core.mjs";`.

Moved names (all exported, all keep their `export`): `expandBooleanShortClusters`, `isBoundedFilenameFilter`, `parseGuardCommand`,
`isRealpathedWithinBoundary`, `isBoundedSingleRg`, `gitShowObjectOperand`, `isContainedGitObjectSpec`, `isBoundedReadOnlyPipeline`,
`isGitIndexOnlyInvocation`, `sedWriteTargets`, plus every private helper and constant they use.

Importers repointed (import path change only, one line each): `lib/rebase-authority.mjs:78`, `lib/protected-test-paths.mjs:66`,
`lib/codex-native-critic-tools.mjs:6`, `lib/read-command-diagnosis.mjs:14`, `lib/current-session-artifact-export.mjs:7`,
`lib/human-guard-override.mjs:38`, `lib/guard/shell-grammar.mjs:12`, `lib/guard/evaluate.mjs:14`, `lib/guard/powershell-dialect.mjs:6`,
`lib/guard/rebase-lane.mjs:7`, `lib/guard/devplan-shell-lane.mjs:13`, `lib/guard/read-scope.mjs:9`, `lib/guard/po-commands.mjs:9`.

## Why

Plan B.4: non-test lib files import hooks, which inverts the layering. The hook file stays the permanent public path (the hooks
`codex-pretool-guard.mjs`, `antigravity-pretool-guard.mjs`, `guard-push.mjs`, many test files import it, and they are untouched); the
code lives in lib. How it was made: a throwaway line script (scratch, not delivered) that asserts the two import lines, rewrites them,
writes the core, and writes the facade from the list of `export` names of the base text. The extractor `guard-split-map.mjs` was tried
once (`list --source <hook> --repo <clone>` answered `--base is required`); it was not retried, because nothing needed a
declaration-level split (the whole file moves) and its map-based `check` would have needed a map file outside this write scope.
Byte identity was proven instead by a throwaway line-by-line comparison of the base blob with the core: `base lines 671 core lines
671`, `differing lines: 2` (line 12 and line 13, the two imports above), nothing else.
Import cycles: none can arise from the move. The core's only first-party imports are the two the hook already had
(`./git-cmd.mjs`, `./passive-read-policy.mjs`); the core imports neither the hook nor any importer, so it adds no edge back, and the
hook (now a facade) only gained the edge to the core.

## Proof (build clone, base `56cac5ed3`)

- Export surface, base versus result, each module in its own node process (name, typeof, function name, length, source-text hash,
  value hash for non-functions; throwaway `surface.mjs`): `hooks/guard-command-grammar.mjs` 10 exports, `hooks/codex-pretool-guard`
  1, `hooks/antigravity-pretool-guard` 17, `lib/rebase-authority` 12, `lib/protected-test-paths` 16, `lib/codex-native-critic-tools`
  12, `lib/read-command-diagnosis` 10, `lib/current-session-artifact-export` 12, `lib/human-guard-override` 48,
  `lib/guard/shell-grammar` 27, `lib/guard/evaluate` 1, `lib/guard/powershell-dialect` 2, `lib/guard/rebase-lane` 4,
  `lib/guard/devplan-shell-lane` 3, `lib/guard/read-scope` 17, `lib/guard/po-commands` 8: `OK` for each (identical). Then
  `base hook == result core surface: true | base hook == result facade surface: true`. `hooks/guard-push.mjs` is an entry (no
  parsable export listing at base or result; same at both, unchanged file).
- Boundary check on the clone (`architecture-boundary-check.mjs --root <clone> --json`, counts): before `{sourceFiles 2437, modules 5,
  violations 123, excepted 26}`, after `{sourceFiles 2438, modules 5, violations 123, excepted 26}` (one new file, owned, no finding).
- rg on the result: no non-test file in `lib/` or `lib/guard/` imports `hooks/guard-command-grammar.mjs` any more. What stays and
  why: `lib/human-guard-override.mjs:874` is a plain path string for the plugin-identity hash list (`grammarPath`), not an import;
  `lib/guard-maintenance-window.mjs:129` is the kernel list entry; the rest are comments.
- The new lib file imports no `scripts/` or `hooks/` file (its two lib imports are `./git-cmd.mjs`, `./passive-read-policy.mjs`).
- The check test (`w471-split-command-grammar-lib.check.test.mjs`, 5 cases) was RED before the work (patch absent: 4 failing, 1
  skipped, exit 1) and is GREEN after (5/5). One case was corrected after the implementation with a written reason: the re-export
  detector first required `export ... from` on one line, but the facade's multi-line `export { ... } from` ends in `} from`; the
  detector now accepts both forms and still requires a re-export from a `../lib/*-core.mjs` file. The assertion was widened to the
  real spelling, not weakened.

## R1 entries to remove (coordinator's job; case R1 of `scripts/architecture-boundary-check.test.mjs`)

Measured by running that case in the clone with the patch: "no longer import scripts/ or hooks/" names exactly these six, and no file
is newly added to the offenders:

1. `codex-native-critic-tools.mjs`
2. `current-session-artifact-export.mjs`
3. `human-guard-override.mjs`
4. `protected-test-paths.mjs`
5. `read-command-diagnosis.mjs`
6. `rebase-authority.mjs`

(Case R1 is the only failure of that suite, 55/56 with the patch.)

## Kernel list entries needed (coordinator's job, not a stop)

`lib/guard-maintenance-window-kernel-closure.test.mjs`: 0 violations at the base, 13 with the patch, every one an edge to the same one
new file (the hook, six lib files and six `lib/guard/` files). One entry joins `NEVER_LIFTABLE_KERNEL_PATHS` in
`plugins/pipeline-core/lib/guard-maintenance-window.mjs` and is named in `docs/guard-maintenance-window-threat-model.md` (GMWKC03):

1. `plugins/pipeline-core/lib/guard-command-grammar-core.mjs`

## Companion change needed (outside this write scope; proven in the clone, then reverted so the patch stays in scope)

`scripts/codex-critic-app-server.mjs` `snapshotRuleset()` copies a fixed file list into a private snapshot directory and the child
runs from it. `lib/codex-native-critic-tools.mjs` (and the facade) now import `lib/guard-command-grammar-core.mjs`, which is not in
the list, so the child cannot load it. Exact edits (both are one added line, the hook entry stays because the snapshot also
chmods its `hooks` directory, which must exist):

1. `plugins/pipeline-core/scripts/codex-critic-app-server.mjs` after line 122 (`[null, "hooks/guard-command-grammar.mjs"],`) add
   `    [null, "lib/guard-command-grammar-core.mjs"],`.
2. `plugins/pipeline-core/scripts/codex-critic-host.test.mjs` after line 2340 (`"hooks/guard-command-grammar.mjs",` in `graph`) add
   `    "lib/guard-command-grammar-core.mjs",` (the graph hash pin follows the script's list order).

Measured: without them `scripts/codex-critic-host.test.mjs` is 139/141 (CCH119, CCH137 red); with both committed in the clone it is
141/141 (a first attempt that replaced the hook entry instead of adding after it made 9 cases red, `ruleset-unavailable`, because the
`hooks` directory of the snapshot was then empty and its chmod failed). Both edits were then reverted in the clone; the patch does not
contain them.

## Pins that need an update (source-text readers; found, not edited)

1. `lib/pins/read-only-guard-admits-execution-and-output-options.test.mjs` case "meaningful: weakening the rg option check in a
   scratch mirror admits --pre (RED mirror)" (red, 73/75, 1 skipped): line 436 reads the hook as text and asserts the anchor
   `arg.includes("=") || ...`. One-line pins: line 436 `join(pluginRoot, "hooks", "guard-command-grammar.mjs")` becomes
   `join(pluginRoot, "lib", "guard-command-grammar-core.mjs")`; line 441 `source.replaceAll('from "../lib/', ...)` becomes
   `source.replaceAll('from "./', ...)`.
2. `lib/pins/passive-read-policy-admits-uncovered-credential-files-and-rg-follow.test.mjs` case "RED mirror: with -L added to the rg
   boolean set it is admitted (pin can fail)" (red, 9/10): line 235 `join(hooksDir, "guard-command-grammar.mjs")` becomes
   `join(libDir, "guard-command-grammar-core.mjs")`, lines 236 and 237 anchors `'"../lib/git-cmd.mjs"'` and
   `'"../lib/passive-read-policy.mjs"'` become `'"./git-cmd.mjs"'` and `'"./passive-read-policy.mjs"'`.

## Not changed / left for the Coordinator

No export name, signature or behaviour; no map, boundary policy, fitness model, test file, `harness/` file, kernel list or threat model.
`lib/human-guard-override.mjs` `pluginIdentity()` still hashes `hooks/guard-command-grammar.mjs` as `grammarSha256`; after the move that
file is the 20-line facade, so the identity hash no longer covers the grammar code, which now sits in the core file. Adding the core
file to that identity (a new field such as `grammarCoreSha256`) would be a schema change and a behaviour change; it was NOT made. This
is a security-relevant finding for the Coordinator and the Critic: decide whether the plugin identity must also bind
`lib/guard-command-grammar-core.mjs` (its sibling `policySha256` pins `lib/human-guard-override.mjs`, so the precedent exists). The suites
`human-guard-override.test.mjs`, `-disjoint` and `-disjoint-isolation` stay green with the facade.
The four hand-kept fixture closure lists (`lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs`,
`harness/scripts/check-verify-suite-registration.test.mjs`, `lib/project-onboarding-v3.test.mjs` SECGATE-2) were searched with `rg` for
the grammar file name and for the six repointed lib file names: no entry in any of them (the only hits are three comments in
`project-onboarding-v3.test.mjs` naming `human-guard-override.mjs`), so no new file must join them. The four suites were not run.
A whole-clone `rg` for `guard-command-grammar` outside tests (harness, project, architecture, scripts, plugins) finds, besides the code
above, only `reader-inputs/product-capability-inventory.json:136` (`guard:plugins/pipeline-core/hooks/guard-command-grammar.mjs:...`, an
inventory entry naming the hook path, which still exists); no other fixed file list names the hook.

## Deviations from the briefing (explicit)

1. A temporary probe edit: to measure the Codex Critic snapshot graph I edited and committed (in the clone only, never in the real
   checkout) `scripts/codex-critic-app-server.mjs` and `scripts/codex-critic-host.test.mjs`, both outside the write list and the
   latter a test file, three clone commits (two probe, one revert). Both files are back to their base bytes: the clone tree at HEAD
   equals the tree of the real change commit (`git diff --stat` between them is empty) and the saved patch has the identical 83,601 bytes
   before and after the probe. The probe commits are in the clone history only; the patch is a diff of the tree.
2. The check test's re-export detector was widened after the implementation (see Proof).
3. The extractor was not used for the move (see Why).
4. The harness moved the `hooks/guard-lifecycle-ready.test.mjs` run to the background at 180 s; no other suite ran meanwhile.
5. The proposed one-line pin changes under "Pins that need an update" were NOT run (untested proposals).

## Suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`, `--private-tmp` where noted)

Green: `lib/read-command-diagnosis.test.mjs` 26/26; `lib/rebase-authority.test.mjs` 13/13; `lib/protected-test-paths.test.mjs` 40/40;
`lib/current-session-artifact-export.test.mjs` 7/7; `lib/human-guard-override.test.mjs` 195 pass, 1 skipped, 1 red (Q9, which is green alone
with `--private-tmp`: the red was `SDC-AUTHORITY-UNAVAILABLE: domain-ancestor-unsafe`, the temp-directory ancestor, not this change);
`lib/human-guard-override-disjoint.test.mjs` 35/35; `lib/human-guard-override-disjoint-isolation.test.mjs` 38/38;
`scripts/installed-bootstrap-import-closure.test.mjs` 1/1; `lib/git-hook-runtime-snapshot.test.mjs` 8/8;
`scripts/codex-critic-host.test.mjs` 141/141 only with the companion change (139/141 without);
`lib/human-guard-override-capability-scan.test.mjs` 3/3; `lib/guard/devplan-shell-lane-recovery.test.mjs` 13/13;
`lib/guard/g23-quoted-pipeline-reads.test.mjs` 7/7; `lib/passive-read-credential-follow.test.mjs` 37/37;
`lib/powershell-bash-guard-parity.test.mjs` 7/7.
`hooks/guard-lifecycle-ready.test.mjs` (the harness moved it to the background at 180 s; result read after it finished): 450 tests, 445
pass, 3 skipped, 2 red: "a not-ready session admits the help flag of a script that answers it and refuses every other script"
(`critic-split-merge.mjs --help` exit 0, expected 2) and "C28-GL-4" (`node scripts/usage-ledger.mjs --help` exit 0, expected 2). Neither
assertion touches the grammar: `scripts/usage-ledger.mjs` has a `--help` branch (line 171), so the guard admits the call, which the
test says it must refuse. Not measured at the base (no base clone was run), so "pre-existing" is an inference from that cause, not a
measurement.

Red because of the move (reported above, not repaired): `lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 (13 violations);
`scripts/architecture-boundary-check.test.mjs` case R1; the two pins; `scripts/codex-critic-host.test.mjs` CCH119 and CCH137.

NOT run: the four fixture-list suites; `lib/guard/*.test.mjs` reading the grammar through the hook facade; the pin suites other than the
two above; `hooks/guard-devplan.test.mjs`, `hooks/antigravity-pretool-guard.test.mjs`, `scripts/goldfish-commit-command-flow.test.mjs`
(they import the facade, unchanged); `lib/powershell-bash-guard-parity.test.mjs`; the full set is for the Coordinator.
