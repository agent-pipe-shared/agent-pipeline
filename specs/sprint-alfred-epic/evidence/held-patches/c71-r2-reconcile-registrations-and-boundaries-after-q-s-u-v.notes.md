# C71-R2: registrations and architecture boundary reconciled after C71-Q, S, U and V

Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## Apply order

The patch is the delta from the clone base (candidate 70, the first C71 slices and ADRs, every C71 slice through C71-T, the ADR-0127 addendum, C71-U and C71-V) to the clone head. It does NOT apply to the real checkout until all of those are applied first; `apply --check` against the integration clone exits 0, against the real repository exit 1 is expected. The check test therefore does not run `git apply`.

## What

- `harness/verify-suites.json`: rows `spec-user-guide-duty-tests` and `verdict-receipt-tests`. `pretool-dispatch-parity-tests` (C71-U) was already registered.
- Architecture: the boundary check was RED with three `contract-bypass-growth` findings (pipeline-core-guard 93 vs 90, pipeline-core-hooks 271 vs 268, pipeline-core-scripts 1448 vs 1447). It is GREEN, `architecture/baseline.json` is untouched. The means is seven new entries in `publicContracts` of `architecture/map/pipeline-core-lib.md`, each a lib file that production code of at least two modules already imports:
  - hooks: `lib/entrypoint.mjs`, `lib/authority-trace-hook.mjs` (the plumbing every hook imports), `lib/guard-run.mjs` (the in-process runner of the dispatcher; hooks/pretool-dispatch.mjs imported all three);
  - guard: `lib/manifest.mjs`, `lib/pipeline-state-core.mjs`, `lib/guard-devplan-policy.mjs` (lib/guard/scratch-script-write-scan.mjs:9-11 imported these three; the same files are read by hooks and scripts as the plugin's manifest, state and dev-plan policy API);
  - scripts: `lib/critic-route-v3.mjs` (session-critic-finalizer.mjs imports `criticDutyForZones`; five production scripts import the same route source). The other two named candidates (browser-evidence-preflight -> browser-capability-readback, finish-feature -> security-triage-receipt) were NOT changed: each edge is new since the recorded baseline (C71 commits 600202428 and dd1b86579) but one removed edge brings the module back to 1447, and `security-triage-receipt.mjs` has a single outside consumer, so declaring it a contract would only serve the count.
  - `verificationEntryPoints` of the lib and hooks map gain the verdict-receipt, spec-user-guide-duty and dispatcher parity suites; the hooks map cites ADR-0127. The module globs already own every new file, so no per-file map row was needed (the new top-level `scripts/` files are owned by the repo-tools map).
- `docs/operating-tools.md`: the `--dispatch` mode of `scripts/hook-bench.mjs` and a row for `scripts/receipt-ctime-bench.mjs` (the PO runs both on Windows before the dispatcher is wired and before the DACL receipt is enabled).
- `plugins/pipeline-core/scripts/close-coordinator-support.mjs` `readQualityRows` passes the submitted `planPath` as `prdPath` to the close readback (undefined falls back to `specs/<feature>/prd.md`). `close-quality-readback.test.mjs`: 23 pass.
- Derived files written by `refresh-derived-files.mjs` and the overview generator (part of the patch): `harness/config/verify-case-completion-augmentations.v1.json` (the NGHSQ01..NGHSQ06 rows after NGHSM02), `docs/product-capability-inventory.json` (sourceBaseline, and the three surface entries below), `plugins/pipeline-core/reader-inputs/manifest.json`, `plugins/pipeline-core/reader-inputs/product-capability-inventory.json`, `plugins/pipeline-core/lib/doc-reader-documentation-snapshot.mjs`, `architecture/map/overview.html`.

## RED (clone, before the first edit)

`post-sitting-checks.mjs --root scratch/agent-out/c71-r2`: `RED suite-registration exit 2 ... 3 finding(s) (2 unregistered, ... 1 uncategorized ...)`; `RED architecture-boundary exit 1 ... 3 contract-bypass-growth`; case-completion, capability-inventory, observation-governance and reader-inputs GREEN. Registration printed `UNREGISTERED ...spec-user-guide-duty.test.mjs`, `UNREGISTERED ...verdict-receipt.test.mjs`, `UNCATEGORIZED-VERIFY-SURFACE "pretool-dispatch-parity-tests"`.

## GREEN (clone head)

`post-sitting-checks.mjs` on the six checks: 6 of 6 GREEN (suite-registration 1259 registered; case-completion 393 entries, 366 conservatively classified; capability-inventory PASS; observation-governance 325 documents; reader-inputs equal; architecture-boundary no findings). Also green: `close-quality-readback.test.mjs` 23/23, `module-inventory.test.mjs` 31/31, `architecture-boundary-check.test.mjs` 94/94, `architecture-contract-bypass-ratchet.test.mjs` 9/9, this slice's check test 3/3.

## Deviations and not changed

- `docs/product-capability-inventory.json` and the generated overview are outside the briefed file list; the three new verify surfaces must be assigned to a capability (alphabetical position inside `deterministic-verification`) or the inventory and suite-registration checks stay RED, so they are in the patch.
- No case row was added for UG-1..UG-8, PTD-xx or VR01..VR24: those three suites do not call `registerTestCaseCompletion` and so declare no cases; a registry row would ask for ids they never emit. Only suites that declare cases (host-state NGHSQ01..06) get rows, and those came from the refresh. The case-completion check does not ask for more.
- `lib/guard/scratch-script-write-scan.mjs` and the three script files named in the briefing were not edited; the contracts above made it unnecessary.
- `architecture/baseline.json` was not touched. Because the seven contracts lower the measured counts a lot (guard 114 to 105, hooks 469 to 418, scripts 2185 to 1969 reported imports), the recorded ratchet counts are now stale-high: re-record the lower baseline with `architecture-boundary-check.mjs --record-contract-bypass-baseline` (follow-up, otherwise headroom hides future growth).

## Follow-ups (outside write scope)

- Callers of `inspectPlanDeliveryHandoff` that should print `result.advisories`: `plugins/pipeline-core/scripts/pipeline-state-c34-14.mjs` line 187 (submit-plan) and `plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs` line 830 (present-plan).
- Kernel registration of `lib/verdict-receipt.mjs` in `lib/guard-maintenance-window-kernel-paths-*.mjs` (C71-W owns the kernel lists and the threat-model doc).
- The new equality suites of C71-W/X/Y/Z get registered in a later step.

## Not proven

No Full Verify, no Critic review, no PO acceptance. The patch was applied-checked only against the integration clone. Windows behaviour of the benches is unmeasured.
