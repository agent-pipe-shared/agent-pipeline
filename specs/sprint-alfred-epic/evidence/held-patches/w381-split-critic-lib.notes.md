# w381 - layering slice critic: lib files stop importing the critic scripts (candidate 33, slice C33-L3CR1, plan rows B.4 / B.5 / D.2)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Status: partial by design. Eight lib files that imported one of the four critic scripts are repointed (seven of them leave the
layering-offender list completely); `critic-generic-batch.mjs` and `historical-fresh-review-admission.mjs` keep one import of
`check-critic-skip-coverage.mjs` because a helper they need lives in a script outside this slice's write scope (see "Open").

## What

Base: the stacked candidate 33 clone (chains B, C, D, E applied) at 05a92fc7b. The patch is a diff of two clone commits against that
base; it also applies cleanly to the repository HEAD (`git apply --check` exit 0 in the dispatch).

Behaviour-preserving. No export name, signature or CLI behaviour changes; no new schema, status, writer, mirrored copy or test file.

### Part 1 - repoint to lib files that already hold the code (import-path change only)

`critic-packet-preflight.mjs`, `session-critic-finalizer.mjs` and `check-critic-skip-coverage.mjs` already re-export their read halves
from `lib/critic-packet-preflight-read.mjs`, `lib/session-critic-finalizer-read.mjs` and `lib/review-admission-read.mjs`; the lib
importers read the same bindings from the lib file instead of through the script:

| Lib file | Names | Now imported from |
|---|---|---|
| `close-authorship-record.mjs` | `walkDispatchRecords` | `./review-admission-read.mjs` |
| `critic-verify-readiness.mjs` | `canonicalJson` | `./critic-packet-preflight-read.mjs` |
| `critic-lifecycle-admission.mjs` | `canonicalJson`, `sha256`; `validateSessionCriticReceipt` | `./critic-packet-preflight-read.mjs`; `./session-critic-finalizer-read.mjs` |
| `critic-course-admission.mjs` | `canonicalJson` (as `packetCanonicalJson`), `readConsumedCandidateReceipt` | `./critic-packet-preflight-read.mjs` |
| `feature-package-registration.mjs` | `readConsumedCandidateResult` | `./critic-packet-preflight-read.mjs` |
| `critic-review-lineage.mjs` | `readConsumedCandidateResult` | `./critic-packet-preflight-read.mjs` |
| `critic-verify-lifecycle.mjs` | `canonicalJson`, `sha256`, `readConsumedSessionAdmission`, `readConsumedCandidateResult`, `readConsumedCandidateReceipt`; `validateSessionCriticReceipt` | `./critic-packet-preflight-read.mjs`; `./session-critic-finalizer-read.mjs` |
| `critic-generic-batch.mjs` | `canonicalJson`, `sha256`, `readConsumedSessionAdmission`; `normalizePacketPath`, `inspectCandidatePacket`, `inspectClaimedCandidatePacket` | `./critic-packet-preflight-read.mjs`; `./critic-packet-checkout.mjs` (new, Part 2) |

### Part 2 - three moves into NEW lib files (byte-identical)

| New file | Lines | Moved from | Holds |
|---|---|---|---|
| `lib/critic-session-result.mjs` | 73 | `scripts/session-critic-finalizer.mjs` | `SESSION_CRITIC_RESULT_SCHEMA`, `VERDICT_SCHEMA`, `RESULT_KEYS`, `assertVerdict`, `validateResult`, `receiptFor`, `validateSessionCriticResult`, `sessionCriticReceiptForResult` |
| `lib/critic-export-consent-state.mjs` | 89 | `scripts/critic-export-consent.mjs` | `readOnlyStateDirectory`, `resolveCriticExportConsentState`, `digest`, `fail`, `localPath`, `physicalProject`, `readCriticExportConsentState` |
| `lib/critic-packet-checkout.mjs` | 179 | `scripts/critic-packet-preflight.mjs` | `PACKET_DIFF_PATH`, `textCompare`, `normalizePacketPath`, `git`, `gitText`, `assertOid`, `candidateInventory`, `observeCheckout`, `assertLive`, `inspectCandidatePacket`, `revalidateCandidate`, `inspectClaimedCandidatePacket` |

The scripts import from the new files and re-export every name they exported before (`SESSION_CRITIC_RESULT_SCHEMA`,
`validateSessionCriticResult`, `sessionCriticReceiptForResult`; `resolveCriticExportConsentState`, `readCriticExportConsentState`;
`PACKET_DIFF_PATH`, `normalizePacketPath`, `inspectCandidatePacket`, `inspectClaimedCandidatePacket`). Declarations the scripts still call
(`buildResult` and the `__test` object of the finalizer; `git`, `gitText`, `assertOid`, `observeCheckout`, `candidateInventory` and the
`__test` object of the preflight) stay in the script and use the imported names. Importers: `critic-verify-lifecycle.mjs` takes the two
result functions from `critic-session-result.mjs`; `native-critic-export-admission.mjs` takes `readCriticExportConsentState` from
`critic-export-consent-state.mjs`; `critic-generic-batch.mjs` takes the three packet functions from `critic-packet-checkout.mjs`.

Transforms (the whitelist of `harness/scripts/guard-split-map.mjs`, applied by throwaway scripts, scratch only): (a) a leading `export `
on helpers the scripts still call; (b) `VERDICT_SCHEMA` is read as `new URL("../scripts/critic-verdict.schema.json", import.meta.url)` (the
form `lib/critic-split.mjs` and `lib/critic-source-return.mjs` already use) instead of `join(HERE, ...)`, because the data file stays in
`scripts/`; (c) the import header. The tool itself was not used: each move is a few contiguous ranges, cut by line range from the base and
checked verbatim (see Proof). `critic-packet-checkout.mjs` imports `revalidateHistoricalFreshReviewPacketBinding` from
`review-admission-read.mjs` (the binding `historical-fresh-review-admission.mjs` re-exports), not from the latter, so it adds no edge to
a file that still imports a script. The new file imports nothing from `scripts/` or `hooks/` and imports no `critic-generic-batch`
(no cycle); the former script-to-generic-batch-to-script cycle on that import line is gone.

## Why

Plan `specs/sprint-alfred-epic/plans/architecture-remediation-plan-2026-11-20.md` B.4, B.5, D.2: non-test files directly in `lib/` must not
import `scripts/`.

## Proof (clone `scratch/agent-out/c33/clone`, base 05a92fc7b)

1. Export surface, base snapshot versus clone, one throwaway script, each module imported in its OWN fresh node process (so a
   load-order error in the existing preflight/generic-batch cycle is not masked). Printed output, quoted:

   ```
   OK   scripts/critic-packet-preflight.mjs: 37 exports (27 functions, 10 other) identical names, typeof, name, length, source/value
   OK   lib/critic-generic-batch.mjs: 19 exports (14 functions, 5 other) identical names, typeof, name, length, source/value
   OK   scripts/session-critic-finalizer.mjs: 37 exports (17 functions, 20 other) identical names, typeof, name, length, source/value
   OK   scripts/critic-export-consent.mjs: 3 exports (3 functions, 0 other) identical names, typeof, name, length, source/value
   FAIL scripts/check-critic-skip-coverage.mjs: 18 exports (13 functions, 5 other) missing=[] extra=[] different=[DEFAULT_ROOT]
   OK   lib/close-authorship-record.mjs: 2 exports (1 functions, 1 other) identical ...
   OK   lib/critic-verify-lifecycle.mjs: 18 exports (12 functions, 6 other) identical ...
   OK   lib/native-critic-export-admission.mjs: 1 exports (1 functions, 0 other) identical ...
   OK   lib/critic-lifecycle-admission.mjs: 3 exports (2 functions, 1 other) identical ...
   OK   lib/critic-verify-readiness.mjs: 6 exports (5 functions, 1 other) identical ...
   OK   lib/critic-course-admission.mjs: 35 exports (32 functions, 3 other) identical ...
   OK   lib/feature-package-registration.mjs: 17 exports (12 functions, 5 other) identical ...
   OK   lib/critic-review-lineage.mjs: 14 exports (8 functions, 6 other) identical ...
   OK   lib/historical-fresh-review-admission.mjs: 10 exports (9 functions, 1 other) identical ...
   FAIL lib/review-admission-read.mjs: 91 exports (68 functions, 23 other) missing=[] extra=[] different=[DEFAULT_ROOT]
   2 MODULE(S) DIFFER
   ```

   The two FAIL lines are not defects of the move: both modules are UNTOUCHED by this patch, and `DEFAULT_ROOT` is a path computed from
   the module's own directory, which differs between the base snapshot and the clone. The `__test` objects of the finalizer and the
   preflight serialize to the same function source.
2. Moved text byte-identical: a second throwaway script checks that each moved line range of the base occurs verbatim in the new file
   (modulo the leading `export `) and that the block no longer occurs in the script. Printed output:
   `session-critic-finalizer.mjs -> critic-session-result.mjs: 6/6 ranges verbatim`,
   `critic-packet-preflight.mjs -> critic-packet-checkout.mjs: 11/11 ranges verbatim`,
   `critic-export-consent.mjs -> critic-export-consent-state.mjs: 4/4 ranges verbatim`.
3. Boundary check on the clone (`architecture-boundary-check.mjs --root <clone> --json`, counts only): violations 124 before, 124 after;
   excepted 28 before, 28 after; source files 2,401 to 2,404 (the three new files, owned by `pipeline-core`, no finding). By rule:
   over-line-bound 46 to 46, unowned-path 78 to 78. The finalizer stays over the bound (1,188 to 1,130 lines; its exception already
   accepts it); the preflight script went from 669 to 521 lines.
4. `rg` over the non-test lib files for the four scripts: no import of any of them remains except the three below. What remains,
   named, not repointed:
   - `lib/critic-generic-batch.mjs` line 16 and `lib/historical-fresh-review-admission.mjs` line 8: static imports of
     `check-critic-skip-coverage.mjs` (blocked, see "Open");
   - `lib/guard/constants.mjs` line 183: `SESSION_CRITIC_FINALIZER_SCRIPT = fileURLToPath(new URL("../../scripts/session-critic-finalizer.mjs", import.meta.url))`
     is a path constant like its ~70 siblings there; `lib/guard/command-catalogue.mjs` compares a command's script path with it to
     recognise the sanctioned CLI. It names the script, it does not import it: stays;
   - `lib/review-admission-read.mjs` line 1057: a list of source paths whose bytes are hashed (`readFileSync`), not an import: stays. It
     names `check-critic-skip-coverage.mjs`, `critic-packet-preflight.mjs` and `po-human-approval.mjs`; this patch changes
     `critic-packet-preflight.mjs` (148 lines net moved out), so the composition hash that line computes changes with it by design, exactly
     as it does for any edit of that script (not measured: no suite that pins the hash value was found or run);
   - plain text mentions (messages, runbook lists, comments) in `close-quality-readback.mjs`, `runbook-paths.mjs`, `critic-source-return.mjs`,
     `critic-split.mjs`, `critic-course-admission.mjs`, `feature-package-registration.mjs`, `critic-correction-input-bindings.mjs`,
     `critic-generic-batch.mjs` (remedy command strings): not imports.
   `critic-course-admission.mjs` no longer imports any of the four scripts but still imports `../scripts/pipeline-state.mjs` (line 11,
   `readAcceptedDeliveryContract`), a script outside this slice; it therefore stays an offender of the layering list.
5. Check test of this patch (6 cases: patch present and non-empty, `git apply --check`, only listed files and new `lib/critic-*.mjs`, new
   files under 1,000 lines without a scripts/hooks import, no touched lib file gains a scripts/hooks import and at least one lib import of
   the four scripts is removed, a script keeps its export names) was RED before the work (5 of 6 failing, patch absent, exit 1, the apply
   case reported as skipped) and is GREEN after (6 of 6). It is a new test file and is not registered in the Verify suite list.

## Open: blocked by one out-of-scope script (stop condition 3 for two lib edges; exact change needed)

`critic-generic-batch.mjs` (`createLocalDispatchEvidenceBinding`, `evaluateSignedQualityImportReviewAdmission`) and
`historical-fresh-review-admission.mjs` (`observeHistoricalFreshReviewTargetAuthority`) both reach `validateStampOnlyRange` in
`scripts/check-critic-skip-coverage.mjs`, which calls `checkRunnerManifestParity` from `scripts/check-runner-manifest-parity.mjs` (a
40-line function that only reads three manifests). A new lib file holding that code cannot import it from `scripts/`, copying it would be
a mirrored copy, and passing it in would change a signature. The change that unblocks both edges, outside this slice's write scope:

1. move `checkRunnerManifestParity` byte-identically into a new `plugins/pipeline-core/lib/critic-runner-manifest-parity.mjs` and make
   `scripts/check-runner-manifest-parity.mjs` a one-line re-export (`scripts/check-runner-manifest-parity.test.mjs` is unchanged);
2. then move `RUNNER_MANIFESTS`, `gitBlobBytes`, `signedImportFailure`, `manifestValue`, `validateStampOnlyRange`,
   `createLocalDispatchEvidenceBinding`, `evaluateSignedQualityImportReviewAdmission(Core)` and
   `observeHistoricalFreshReviewTargetAuthority` (lines 22-247 of the script) into a lib file that imports `review-admission-read.mjs`
   (which already holds `historicalAdmission`, `readGit`, `walkDispatchRecordsForReview`, `evaluateReviewAdmission(Core)`,
   `historicalFreshReviewCaptureFacts` and `historicalFreshReviewPacketBinding`, so there is no cycle with
   `historical-fresh-review-admission.mjs`), and repoint the two importers. After that `critic-generic-batch.mjs` and
   `historical-fresh-review-admission.mjs` leave the layering list as well.

## Kernel list entries needed (coordinator's job after the hand-back, not a stop condition)

`lib/critic-verify-lifecycle.mjs`, `lib/critic-generic-batch.mjs`, `scripts/critic-packet-preflight.mjs` and
`scripts/session-critic-finalizer.mjs` are entries of `NEVER_LIFTABLE_KERNEL_PATHS`
(`plugins/pipeline-core/lib/guard-maintenance-window.mjs`), so two new files must join the list:

1. `plugins/pipeline-core/lib/critic-session-result.mjs`;
2. `plugins/pipeline-core/lib/critic-packet-checkout.mjs`.

Each is also to be named in `docs/guard-maintenance-window-threat-model.md` (case GMWKC03 requires the prose to list every entry). Their
own imports are files the two scripts already imported (`manifest`, `review-admission-read`, `successful-spawn`, `git-null-device`,
`windows-private-state`, `critic-packet-governance`, `critic-diagnostic-packet`, the read halves, `schema-lite`, `critic-round-pass`);
whether each is listed already was not measured, re-run the suite after adding the two entries.

`lib/guard-maintenance-window-kernel-closure.test.mjs` case GMWKC01 in the clone with the patch: 12 violations = the briefing's 8 base
violations (routine-repair x2, critical-action-approval-card, human-command-render x2, security-adapters x2, security-scanner-diagnostics,
all in other files) plus four for the two new files (`critic-verify-lifecycle.mjs` and `session-critic-finalizer.mjs` import
`critic-session-result.mjs`; `critic-packet-preflight.mjs` and `critic-generic-batch.mjs` import `critic-packet-checkout.mjs`). After the
first commit alone it was 10. `critic-export-consent-state.mjs` adds no violation: its two importers (`native-critic-export-admission.mjs`
and `critic-export-consent.mjs`) are not kernel entries. The other ten cases of the suite pass.

## Suites that read source text or list files (finding, outside this slice's write scope; test files were not edited)

- `scripts/architecture-boundary-check.test.mjs`, case R1 ("no new file directly in lib/ imports scripts/ or hooks/, and a listed file that
  stopped doing so leaves the list"), run in the clone after the first commit: RED by the ratchet it implements. The seven files that no
  longer import a script must leave `LIB_INVERSION_OFFENDERS`: `close-authorship-record.mjs`, `critic-lifecycle-admission.mjs`,
  `critic-review-lineage.mjs`, `critic-verify-lifecycle.mjs`, `critic-verify-readiness.mjs`, `feature-package-registration.mjs`,
  `native-critic-export-admission.mjs`. The other 55 cases pass. Not re-run after the second commit (it touches no further listed file:
  `critic-generic-batch.mjs` still imports a script).
- The four hand-kept fixture lists: `lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs` and
  `harness/scripts/check-verify-suite-registration.test.mjs` ran green in the clone with the first commit (file-level count "tests 1,
  pass 1" each), so the new files need no entry there; `lib/project-onboarding-v3.test.mjs` (SECGATE-2) was not run.

## Result block: suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`), all green unless stated

Counts are the runner's own summary; for the suites marked (file) the summary reports the file as one test.
Same-stem and touched, run after BOTH commits unless marked (1): `scripts/session-critic-finalizer.test.mjs` 130/130;
`scripts/critic-packet-preflight.test.mjs` 20/20; `lib/critic-generic-batch.test.mjs` 41/41; `lib/critic-verify-lifecycle.test.mjs` 32/32 (1);
`lib/critic-verify-lifecycle-route.test.mjs` 14 tests, 13 pass, 1 skipped (1); `lib/critic-course-admission.test.mjs` 110/110 (1);
`lib/critic-review-lineage.test.mjs` 1 (file) (1); `lib/critic-lifecycle-admission.test.mjs` 8/8 (1).
Closure and snapshot, after both commits: `scripts/installed-bootstrap-import-closure.test.mjs` 1 (file); `lib/git-hook-runtime-snapshot.test.mjs` 8/8.
Importing suites: `scripts/codex-critic-host.test.mjs` 141/141 (after both); `lib/critic-export-policy.test.mjs` 23/23 (1);
`lib/sandboxed-readonly-duty.test.mjs` 15/15 (1); `scripts/orchestrator-commit-record.test.mjs` 16/16 (1);
`lib/scoped-verify-registration.test.mjs` 1 (file) (1); `lib/windows-assurance-verify-registration.test.mjs` 1 (file) (1);
`harness/scripts/check-verify-suite-registration.test.mjs` 1 (file) (1).
RED, caused by this change (reported above, not fixable in the write scope): kernel-closure GMWKC01 (two new files to list) and
`scripts/architecture-boundary-check.test.mjs` R1 (seven names to delete from the list).
Not run: `lib/project-onboarding-v3.test.mjs` (SECGATE-2 fixture list, 162 s), `lib/git-hook-runtime-snapshot-fast-verify.test.mjs`, the
`lib/pins/*` suites that import the critic modules, `scripts/check-critic-skip-coverage.test.mjs` (script unchanged), the suites marked (1)
after the second commit, the Coordinator's full set. `critic-export-consent`, `feature-package-registration`, `critic-verify-readiness`
and `native-critic-export-admission` have no same-stem suite.

## Not changed

No export name, signature or behaviour; no `architecture/*`, `project/*`, `harness/*`, `guard-maintenance-window.mjs`, threat-model doc,
test file, map, boundary policy or fitness model. `historical-fresh-review-admission.mjs`, `guard/constants.mjs`,
`review-admission-read.mjs` and `check-critic-skip-coverage.mjs` are untouched. Unused imports and the now unused `HERE` in the finalizer
script stay (pruning would rewrite untouched text). `lib/guard/constants.mjs` also imports `automatedLifecycleArgvCommands` from
`scripts/project-onboarding-v3.mjs` (line 8): another layering item, outside the four scripts of this slice.

## Not proven / open

- The two blocked edges above; Verify, Critic review and PO acceptance are not run.
- Suites listed under "Not run".
