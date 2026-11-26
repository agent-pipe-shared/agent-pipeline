# c66-ffs — scripts/finish-feature.mjs split below its line bound, no behaviour change (C66 FFS)

Apply order: this patch is a delta on top of the c66-int chain (clone base 0365fcbc6 = repository state plus the delivered held patch c66-int, which already contains c66b, WP-9 and CM). It does NOT apply to a checkout that lacks c66-int; apply c66-int first, then this patch (`apply --check` on the clone that carries c66-int: exit 0; against the real HEAD it fails by design).
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.

## What it changes

- Enforced bound: `architecture/boundary-policy.json` `lineBound: 1000`, enforced by `scripts/architecture-boundary-check.mjs` (run on the clone, see below). After WP-9 and CM the file was 1007 lines; it is now 883 (asked: at most 900).
- `lib/finish-feature-verify-reuse.mjs` (new, 81 lines): the WP-9 one-Verify-per-candidate decision (`decideVerifyReuse`, `readHeldVerify`, `lifecycleFileOf`, `verifyStatementOf`, `RERUN_KEEPS_VERIFY`), plus `packetOfAuditRequestIn`, `pushEvidenceStepOf` and `collectCriticReports`.
- `lib/finish-feature-close-messages.mjs` (new, 117 lines): `cleanTreeRouteOf`, the close commit facts `commitPaths` and `closeFollowUpOf`, the closed-local facts of CM (`readCloseStatus`, `readRepositoryModeFacts` with the F17 remote-setup text) and the three stop-free evidence writers `writeReleasedRoundsRecord`, `writeDispatchProjection`, `writeGateChangesRecord`.
- `scripts/finish-feature.mjs`: each moved block is replaced by a short call with its former closure values passed as explicit parameters. Text, stages, order of effects and exports are unchanged; the existing re-export line is kept. The lib modules import nothing from `scripts/`.
- Every `stopResult(` call site and the original `stopResult` definition stay in `finish-feature.mjs` (the SBOM-gap and Critic-standing stops are inline as before), because `finish-feature.test.mjs` case "C30G-D2" reads that file's source and inspects every stop's repair text. Only blocks without stop sites moved, so that examiner keeps its full coverage and the test file is unchanged.

## Tests

- RED before the first production edit: the check file exit 1 (patch missing, 0 of 2); the clone's line count was 1007.
- GREEN on the final tree (via `test-in.mjs`, exit 0): `finish-feature.test.mjs` 145 of 145; `architecture-boundary-check.test.mjs` 82 of 82; the check file 2 of 2. `architecture-boundary-check.mjs --root <clone>`: no finding for `finish-feature.mjs` or the two new lib files; its one finding is the pre-existing `lib/guard-devplan-policy.mjs` at 1038 lines (not touched here).
- `close-path-e2e.test.mjs` on the final tree (clone HEAD a0b0fa6b5, started after the last clone edit): 9 of 9, exit 0 (about 25 minutes; an earlier run on a stale tree was killed and discarded).

## Not changed / not proven

- No existing case was changed. The decline block (about 55 lines), the Result bootstrap and the post-close effects stay in place: they depend on many closure values and moving them would not be a pure move.
- Other tests that reference `finish-feature.mjs` (cli-help, runner-capabilities, generate-runbook, pins) were not run individually; the integrated Verify is the Coordinator's. Full Verify was not run.
