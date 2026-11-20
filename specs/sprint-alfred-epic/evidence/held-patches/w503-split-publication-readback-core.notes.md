# w503 - lib/publication-readback-stop.mjs stops importing scripts/ (candidate 33, slice C33-L3PR1, layering slice L3-rest edge 1)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

`plugins/pipeline-core/lib/publication-readback-stop.mjs` loaded `recordPublicationReadback` from `scripts/publication-readback.mjs`
with a dynamic `import("../scripts/publication-readback.mjs")` (line 115), which inverted the layering (lib must not import scripts).
That script in turn imported `remoteCommit` from `scripts/push-prepare.mjs`. Two NEW lib files take the code, byte-identical, and both
scripts import it back and re-export it:

| New file (`plugins/pipeline-core/lib/`) | Lines | Holds (moved byte for byte from) |
|---|---|---|
| `push-prepare-core.mjs` | 28 | `remoteCommit`, `REMOTE_OBJECT_ID_RE`, and the two constants it stands on, `REMOTE_RE` and `DESTINATION_RE` (all from `scripts/push-prepare.mjs`). The two constants gained `export` (the whitelisted transform) because `push-prepare.mjs` still uses them in `parseArgs` and the `--close` path. |
| `publication-readback-core.mjs` | 79 | `PUBLICATION_READBACK_RECORD_SCHEMA`, `recordPublicationReadback`, `inspectPublicationReadback` and their private helpers `RESULT_SCHEMA` (now exported, the script's CLI usage line still prints it), `sha256`, `git`, `recordsPath`, `readRecords`, `appendLine`, `refused`, `lineFor`, `DAMAGED_REPAIR` (all from `scripts/publication-readback.mjs`). Imports `remoteCommit` from `./push-prepare-core.mjs`. |

Edits to the three existing files (the whole delivered change):

- `scripts/push-prepare.mjs` (1,138 to 1,117 lines): the moved declarations are removed; it imports `DESTINATION_RE, REMOTE_RE, remoteCommit` from `../lib/push-prepare-core.mjs` and keeps `export { remoteCommit };`. Every export name, `USAGE`, the CLI and the `deps.remoteCommit ?? remoteCommit` call are unchanged.
- `scripts/publication-readback.mjs` (122 to 49 lines): the moved declarations are removed; it imports them from `../lib/publication-readback-core.mjs` and re-exports the three public names. It no longer imports `push-prepare.mjs` (a heavy load it only needed for `remoteCommit`) and its imports of `node:child_process`, `node:crypto`, most of `node:fs`, `node:path` and `private-boundary.mjs` went with the moved code. `parse`, `DESTINATION`, `USAGE` and the CLI block are unchanged.
- `lib/publication-readback-stop.mjs`: the one dynamic import now reads `await import("./publication-readback-core.mjs")`. It stays a dynamic import inside `recordPushesAtStop`, so lib gains no load-time edge.

## Why

Plan `specs/sprint-alfred-epic/plans/architecture-remediation-plan-2026-11-20.md` B.4, B.5, D.2: non-test files directly in `lib/` must
not import `scripts/` or `hooks/`. `lib/publication-readback-stop.mjs` was the only non-test lib file importing either of the two named
scripts (`rg` over `lib/` and `lib/guard/`, non-test: the other hits for the two script names are comments or path strings). The move
that fixes it needs `remoteCommit` as well, because the readback record code calls it; hence the second new file.

## Proof (clone `scratch/agent-out/w503/clone`, base 67d07cd60)

- Export surface, base versus result, one throwaway script (`scratch/agent-out/w503/proof.mjs`) that imports both: `scripts/publication-readback.mjs`
  3 exports, `scripts/push-prepare.mjs` 28 exports, `lib/publication-readback-stop.mjs` 1 export; the same sorted names, equal `typeof`, and
  for every function equal `name`, `length` and source text (2 + 24 + 1 = 27 functions; the one text difference allowed and asserted for
  `recordPushesAtStop` is the import specifier itself), 5 non-function values deep-equal (path constants compared after replacing the root).
  The moved functions in the core modules equal the base script functions in source, length and name; each script re-exports the identical
  function object of the core (`===`). Core exports: `PUBLICATION_READBACK_RECORD_SCHEMA, RESULT_SCHEMA, inspectPublicationReadback, recordPublicationReadback` and
  `DESTINATION_RE, REMOTE_RE, remoteCommit`.
- Boundary check on the clone (`architecture-boundary-check.mjs --root <clone> --json`): violations 122 before, 122 after; excepted 27 before,
  27 after; source files 2,441 to 2,443 (the two new files, owned by `pipeline-core`, no finding). Over-line-bound 44 and unowned-path 78 after.
  The one finding naming a touched file is the pre-existing `over-line-bound` of `scripts/push-prepare.mjs` (1,117 lines, was 1,138; within its accepted ratchet).
- No import cycle: `publication-readback-core.mjs` imports `push-prepare-core.mjs`, which imports only `node:child_process`. Neither new file
  imports `scripts/` or `hooks/`; both are under 1,000 lines.
- The check test of this patch (5 cases: patch exists, `git apply --check`, only the briefed files and new `lib/*-core.mjs` are touched,
  the lib importer drops `../scripts/` for `./publication-readback-core.mjs`, the new files import neither `scripts/` nor `hooks/`) was RED (patch
  absent, 5 of 5 failing, exit 1) before the work and is GREEN after (5 of 5; the apply check exits 0 on the real HEAD).

## R1 entries to remove (finding, outside this slice's write scope)

`plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs`, case R1, list `LIB_INVERSION_OFFENDERS` (line 66): remove
`"publication-readback-stop.mjs"`. Measured in the clone with the patch: R1 is red with exactly `publication-readback-stop.mjs` named as no longer
importing `scripts/` or `hooks/`; the other 55 cases of that suite pass.

## Kernel list entries needed (coordinator's job after the hand-back, not a stop condition)

`plugins/pipeline-core/scripts/push-prepare.mjs` is an entry of `NEVER_LIFTABLE_KERNEL_PATHS` (`plugins/pipeline-core/lib/guard-maintenance-window.mjs`),
so its new import must be listed:

1. `plugins/pipeline-core/lib/push-prepare-core.mjs` - add to `NEVER_LIFTABLE_KERNEL_PATHS` and name in
   `docs/guard-maintenance-window-threat-model.md` (case GMWKC03 requires the prose to list every entry).

`publication-readback-core.mjs` needs no entry: neither `scripts/publication-readback.mjs` nor `lib/publication-readback-stop.mjs` is a kernel
file (measured: no violation names it). `lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 in the clone with the patch: 1 violation
(0 before), exactly `scripts/push-prepare.mjs imports "../lib/push-prepare-core.mjs" -> lib/push-prepare-core.mjs, which is NOT in
NEVER_LIFTABLE_KERNEL_PATHS`; the other ten cases pass.

## Fixture closure lists

None of the four hand-kept fixture lists (`lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs`,
`harness/scripts/check-verify-suite-registration.test.mjs`, `lib/project-onboarding-v3.test.mjs` SECGATE-2) names `push-prepare.mjs` or
`publication-readback` (rg over the four files, no hit), so no entry is needed there for these two new files.

## Pins that need an update

None found. No suite that reads the text of the two scripts or of the stop module turned red (see the result block).

## Result block: suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`)

Green (clone): `scripts/publication-readback.test.mjs` 6/6; `lib/publication-readback-stop.test.mjs` 14/14; `scripts/push-prepare.test.mjs` 100/100;
`scripts/installed-bootstrap-import-closure.test.mjs` 1/1; `lib/git-hook-runtime-snapshot.test.mjs` 8/8; importing suites
`scripts/push-init.test.mjs` 48/48, `scripts/push-gate-satisfiability.test.mjs` 36/36, `scripts/publication-executor.test.mjs` 1/1,
`hooks/hook-governance-scope.test.mjs` 9/9, `lib/push-gate-real-decision-carry.test.mjs` 12/12,
`lib/git-hook-runtime-snapshot-fast-verify.test.mjs` 13 pass, 6 skipped, 0 fail, `scripts/po-human-approval.test.mjs` 244/244,
`scripts/generate-runbook.test.mjs` 25/25, `lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs` 44/44.
Suites NOT run: `scripts/pipeline-state.test.mjs`, `scripts/close-path-e2e.test.mjs`, `hooks/guard-lifecycle-ready.test.mjs`, `scripts/critic-dispatch-preflight.test.mjs`,
`scripts/commit-pipeline-owned.test.mjs`, `scripts/register-feature-package-readback.test.mjs`, `install-agy.test.mjs`, the remaining importing `lib/*.test.mjs` and `lib/pins/*` suites.
RED, caused by this change (reported, not fixable inside the write scope): the kernel-closure GMWKC01 (1 violation) and architecture-boundary-check case R1 (stale list entry), both above.

## Not changed

No export name, signature or behaviour of either script or the stop module; no map, boundary policy, fitness model, kernel list, threat model or any
test file; no new schema, status, writer or mirrored copy. The `PUSH_THREAT_MODEL_PATH`, `PIPELINE_STATE_SCRIPT_PATH` and every other declaration of
`push-prepare.mjs` stay where they were; `push-prepare.mjs` has no other importer in non-test lib code (no second edge to repair).

## Not proven / open

- Importing suites not run by this slice are listed in the closing report; the Coordinator runs the full set.
- Verify, Critic review and PO acceptance are not run.
