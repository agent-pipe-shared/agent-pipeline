# w472 - gate-strength table moves into lib (candidate 33, slice C33-L2GS1, plan B.4)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

targeted delivery: blocked (checkpoint). Three of the four lib importers of the hook are repointed; `lib/writer-commit-capability.mjs`
stays an importer of `hooks/guard-gate-strength.mjs` because the function it uses, `gateStrengthRuleFor`, calls `livePluginRoots()`,
and the briefing forbids moving the live-plugin-root logic (see Open 1). Four red results are caused by the move and reported, not
repaired (kernel closure, case R1, see below).

## What

`hooks/guard-gate-strength.mjs` (828 -> 670 lines) keeps its path, every export name (14, compared below) and its CLI. The code that
lib files use moves, byte-identically, into ONE new file `plugins/pipeline-core/lib/guard-gate-strength-core.mjs` (174 lines, its only
import is `./project-authority-read.mjs`, a leaf with only node builtins). The hook imports the three names from it and re-exports them
with one `export { ... }` statement at the place the table stood.

Moved (base line numbers of the hook):

| Base lines | Declarations |
|---|---|
| 100-102 | `NEUTRAL_CALIBRATION_FILE`/`LEGACY_CALIBRATION_FILE` (from `CALIBRATION_PATHS`), `CALIBRATION_VERIFY_ROUTE`, `calibrationMirrorRule` (private; only the table uses them) |
| 104-206 | `export const GATE_STRENGTH_PATHS` (GS-1 to GS-17) |
| 237-241 | `export const GATE_STRENGTH_FIELD_EXEMPTIONS` |
| 243-289 | `flattenGateStrengthYaml`, `gateStrengthValuesEqual` (private), `export function changedGateStrengthDottedPaths` |

The hook's import of `CALIBRATION_PATHS` (line 67) is replaced by the import of the three moved names (nothing else in the hook used it).
Importers repointed (import path change only): `lib/maintenance-delivery.mjs` (`GATE_STRENGTH_PATHS`), `lib/gate-definition-changes.mjs`
(`GATE_STRENGTH_FIELD_EXEMPTIONS`, `GATE_STRENGTH_PATHS`, `changedGateStrengthDottedPaths`), `lib/guard/gate-strength-lane.mjs`
(`GATE_STRENGTH_PATHS`).

The other nine "known importers" of the briefing do not import the hook: `rg` over the clone finds only comments (design-review-observation,
public-core-origin-allowlist, governance-event-store, self-application-attestation-gate, onboarding-staging-authoring,
design-review-receipt-write-guard, protected-test-paths, guard/write-scope) or a string that names the test file (rigor-floor-core line 95).
They are not touched.

## Why

Plan B.4: non-test lib files must not import `scripts/` or `hooks/`. The table, the field-scoped allowlist and the dotted-path diff are
pure data and pure functions; the hook stays the PreToolUse entry. How it was made: a throwaway line-range script (scratch, not
delivered) reads the base hook text from git, asserts every cut line against a pattern, writes the lib file and the hook.

## Proof (build clone, base `56cac5ed3`)

- Export surface, base versus result, each module in its own node process (name, typeof, function name, length, source text; constants
  by JSON value): `hooks/guard-gate-strength.mjs` 14 exports, `lib/maintenance-delivery.mjs` 30, `lib/writer-commit-capability.mjs` 7,
  `lib/gate-definition-changes.mjs` 17, `lib/guard/gate-strength-lane.mjs` 8, and as importers of the hook facade `hooks/codex-pretool-guard.mjs` 1,
  `hooks/antigravity-pretool-guard.mjs` 17, `scripts/pipeline-state.mjs` 56, `scripts/guard-maintenance-window.mjs` 3,
  `scripts/pre-commit-hook-install.mjs` 11, `scripts/check-protected-path-integrity.mjs` 16, `scripts/repair-map.mjs` 7: output
  `ALL EXPORT SURFACES IDENTICAL`; the new file shows 3 exports. `hooks/guard-testpath.mjs` and `hooks/guard-apply-patch.mjs` cannot be
  imported as a module (their entry code runs, "unparseable" on both sides) and were compared by their suites instead.
- Byte identity: by construction (the cut script copies the base lines; the function source text compared above is equal).
- Boundary check on the clone before and after (`architecture-boundary-check.mjs --root <clone> --json`, counts field): sourceFiles 2437 to 2438,
  modules 5 to 5, violations 123 to 123, excepted 26 to 26.
- Remaining non-test lib import of the hook (`rg`): exactly one, `lib/writer-commit-capability.mjs:25` (`gateStrengthRuleFor`, Open 1).
- GST33 (`hooks/guard-gate-strength.test.mjs`) scans the closure of the shell-lane entries for write-API names: the new file holds none.
- The check test (`w472-split-gate-strength-lib.check.test.mjs`, 6 cases) was RED before the work (patch absent: 5 failing, 1 skipped,
  exit 1) and is GREEN after (6 of 6).

## R1 entries to remove (coordinator's job; case R1 of `scripts/architecture-boundary-check.test.mjs`)

Measured by running the suite in the clone with the patch: the case names exactly two files, nothing is newly added:

1. `gate-definition-changes.mjs`
2. `maintenance-delivery.mjs`

(`lib/guard/gate-strength-lane.mjs` is below `lib/guard/` and is not on that list.) `writer-commit-capability.mjs` stays on the list. The suite
otherwise passes in the clone (55 of 56).

## Kernel list entries needed (coordinator's job, not a stop condition)

`lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01: 0 violations before, 4 after, every one the single new file:

1. `plugins/pipeline-core/lib/guard-gate-strength-core.mjs` (imported by the kernel files `hooks/guard-gate-strength.mjs`,
   `lib/guard/gate-strength-lane.mjs`, `lib/gate-definition-changes.mjs`, `lib/maintenance-delivery.mjs`)

It must join `NEVER_LIFTABLE_KERNEL_PATHS` in `plugins/pipeline-core/lib/guard-maintenance-window.mjs` and be named in
`docs/guard-maintenance-window-threat-model.md` (GMWKC03). The other ten cases of the suite pass.

## Not changed

No export name, signature or behaviour; `livePluginRoots`, `insideLivePlugin`, `gateStrengthRuleFor`, `LIVE_PLUGIN_RULE`, the CLI block and
the ledger helpers stay in the hook; no map, boundary policy, fitness model, `harness/` file, test file, kernel list or threat-model doc.
The three files repointed are the only lib files edited; the nine comment-only mentions are left alone. The stale comment at
`lib/gate-definition-changes.mjs` line 51 about an import cycle is left (its lazy `rules ??=` is harmless).

## Open

1. `lib/writer-commit-capability.mjs` line 25 still imports `gateStrengthRuleFor` from the hook. That function (hook base line 392) calls
   `livePluginRoots()` (base line 367) for `isPhysicalScratchTarget`. A core file may not import the hook and the briefing forbids moving
   the live-plugin-root logic, so the function stays. There is NO import cycle that blocks a move: `livePluginRoots` and `insideLivePlugin` use
   only `node:fs`, `node:path`, `node:url` and `process.env`, and `lib/guard-maintenance-window.mjs` does not import the hook (it takes the root as a
   parameter, header lines 33-45). Exact amendment for a successor slice if the Coordinator lifts the prohibition: move base lines 367-408
   (`livePluginRoots`, `insideLivePlugin`, `gateStrengthRuleFor`) into the same core file (it then needs `isPhysicalScratchTarget` from
   `./physical-scratch-boundary.mjs` and the `node:fs`/`node:path`/`node:url` imports; `hooks` and `lib` are both one level below the plugin root, so
   the `import.meta.url` depth is unchanged), re-export them from the hook, repoint `writer-commit-capability.mjs`. GST28 pins `if (matched !== LIVE_PLUGIN_RULE) {` in the hook text; that part stays.
2. Verify, Critic review and PO acceptance are not run.

## Suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`)

Green: same-stem `hooks/guard-gate-strength.test.mjs`, `-ledger` (2/2), `-private-state` (3/3), `-origin-attestation`, `-review-receipt` (3/3),
`-gmw`; `lib/gate-definition-changes.test.mjs` 11/11; `lib/maintenance-delivery.test.mjs` 7/7 (no same-stem suite exists for
`writer-commit-capability` or `guard/gate-strength-lane`); `scripts/installed-bootstrap-import-closure.test.mjs` 1/1;
`lib/git-hook-runtime-snapshot.test.mjs` 8/8; the three fixture-list suites `lib/scoped-verify-registration.test.mjs`,
`lib/windows-assurance-verify-registration.test.mjs`, `harness/scripts/check-verify-suite-registration.test.mjs` (each 1/1);
nine further importing suites (11 run in all with the two red ones below): `lib/entrypoint.test.mjs`, `hooks/guard-testpath.test.mjs` 21/21,
`scripts/check-protected-path-integrity.test.mjs` 26/26, `scripts/repair-map.test.mjs` 14/14, `hooks/guard-testpath-gmw.test.mjs`,
`lib/guard-maintenance-window.test.mjs`, `scripts/guard-maintenance-window.test.mjs` 16/16, `hooks/antigravity-pretool-guard.test.mjs`,
`hooks/hook-governance-scope.test.mjs` 9/9 (the wrapper prints `tests 1` for a suite that runs its own checks).

Red, NOT caused by this move (each fails on a file outside the diff; not re-run at the base, so "pre-existing" is inferred, not measured):
- `lib/project-onboarding-v3.test.mjs` (the fourth hand-kept fixture-list suite): SECGATE-2 fails with
  `Cannot find module .../lib/gitleaks-core.mjs imported from .../scripts/security-adapters/gitleaks.mjs`. The fixture copy map of that case
  does not list `lib/gitleaks-core.mjs`; none of the files of this patch is in that map, so the new file need not join it.
- `hooks/notebook-write-coverage.test.mjs` NB08 names `guard-dispatch-budget.mjs` (inline `notebook_path`); NB06 (gate-strength) passes.
- `hooks/guard-lifecycle-ready.test.mjs`: 445 of 450 pass, 2 fail (`a not-ready session admits the help flag of a script that answers it`:
  `critic-split-merge.mjs --help` exit 0, expected 2; `C28-GL-4`, same exit-code pair), 3 skipped.

Red, caused by this change (reported, not repaired): `lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 (4 violations, above);
`scripts/architecture-boundary-check.test.mjs` case R1 (the two entries above).

NOT run: the importing suites beyond the twelve (`hooks/guard-push.test.mjs`, `lib/human-guard-override.test.mjs`,
`lib/calibration-verify-commit-transition.test.mjs`, `lib/guard-handoff-offer.test.mjs`, `lib/trust-anchor-bootstrap-circularity.repro.test.mjs`,
the three `lib/pins/*` suites that name the hook, `hooks/guard-apply-patch` and `codex-pretool-guard` suites, `scripts/pipeline-state.test.mjs`,
`lib/git-hook-runtime-snapshot-fast-verify.test.mjs`). The Coordinator runs the full set.
