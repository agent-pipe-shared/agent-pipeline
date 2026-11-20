# w352 - split plan-spec-state-v2 into two part files behind the unchanged facade (candidate 33, slice C33-SPPS2, plan row D.4 #8)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

`plugins/pipeline-core/lib/plan-spec-state-v2.mjs` (1,718 lines, 35 exports, 106 top-level declarations) keeps its path and every
export name and becomes the facade. 94 of its 106 declarations move, byte-identical, into two new files that import and
re-export in one direction only (no cycle, no back-edge):

| Layer | New file (under `plugins/pipeline-core/lib/`) | Lines | Holds |
|---|---|---|---|
| 0 | `plan-spec-state-v2-schema.mjs` | 792 | the schema constants and key lists, the small validators (`fail`, `isPlainObject`, `hasExactKeys`, `isCanonicalIso`, `isNonBlankString`, `isRepositoryPath`, `canonicalJson`, `sha256CanonicalJson`, the approval/authority/submission/invalidation/cancellation/mixed-state validators), `appendPhaseHistory`, the lifecycle derivation (`submissionMatchesObservation`, `currentSubmission`, `currentApproval`, `derivePlanLifecycle`) and the five small state/authority/revocation matchers the derivation and the later layers share (`validV2Revocation`, `validStateForAuthority`, `currentStateMatches`, `matchingAuthority`, `matchingRevocation`) |
| 1 | `plan-spec-state-v2-transitions.mjs` | 659 | `exactTransitionState`, `submitPlan`, `cancelSubmittedPlan`, `cancelMixedPlanState`, `approveSubmittedPlan`, `sealCurrentPlanApproval`, `continuityAuthorityBound`, `reopenPlanDesign`, `retireEnrollmentPlan`, `enterPlanImplementation` |

The facade is 331 lines (was 1,718). What stays behind (12 declarations, all of the legacy V2 recovery and the binding/revocation
writers): the legacy V2 revocation recovery (`LEGACY_V2_REVOCATION_RECOVERY_SCHEMA`, `LEGACY_V2_REVOCATION_RECOVERY_CLASS`,
`LEGACY_V2_RECOVERY_KEYS`, `LEGACY_V2_RECOVERY_STATE_KEYS`, `validLegacyV2RevocationRecovery`, `exactLegacyV2RecoveryStateEnvelope`,
`legacyV2RevocationRecoveryPostimage`, `planLegacyV2RevocationRecovery`, `applyLegacyV2RevocationRecovery`), `bindPlanSpecApproval`,
`bindPlanSpecApprovalWithHumanDecision` and `revokePlanV2`. They stay because they only call the lower layers; moving them
would only add a third part file (one more kernel-list entry) without being needed to reach the aim. The facade carries one import
line and one re-export line per part file, placed after its last original import.

## Why

Plan `specs/sprint-alfred-epic/plans/architecture-remediation-plan-2026-11-20.md` D.4 row 8 lists the seams "schema constants and
validators; lifecycle derivation; submit, cancel, mixed-state recovery; approve, seal, reopen, retire, enter implementation;
legacy V2 revocation recovery; bind approvals; revoke". The file has 23 non-test importers and 36 importing suites and its
`over-line-bound` exception in `architecture/boundary-policy.json` accepts 1,710 lines (read only); the facade now ends under the
global bound of 1,000.

## How it was made

`harness/scripts/guard-split-map.mjs` (second source after the w341 slice): `list`/`scanSource` lexed the whole file with no failure
(106 declarations, 4 imports, no top-level statements). A throwaway map (scratch, not delivered) assigned every declaration to the
facade or one of two modules (84 / 10 / 12); `graph` reported `106 declarations at base, 106 mapped, 0 unmapped, 0 double-mapped` and
`3 modules (incl. facade), 2 edges, 0 back-edges, 0 cycles -> OK`; `extract` wrote the two part files; `check --complete --facade`
reported `106 declarations and 0 statements byte-identical (0 import.meta.url sites), 0 missing, 0 duplicate, 0 different,
0 misplaced, 0 unknown, 0 modules not yet extracted`. The facade was NOT taken from the tool (it would drop the original header
comment): a throwaway script deleted the moved units from the base text and inserted the tool-computed sibling import and
re-export lines (same method as w341). Non-exported declarations that a sibling needs gained a leading `export` in the part file
(the tool's whitelisted transform (a)); nothing else differs from the base text. The facade's original import block is untouched.

The part files import nothing from `../scripts/` and nothing from the facade. The only first-party imports they take are the ones
the base file already had (`authority-seal-reader.mjs`, `continuity-state.mjs`, `design-approval-binding.mjs`) plus `node:crypto`.

## Proof (clone `scratch/agent-out/w352/clone`, base f28cb3ab0)

- Export surface, base module versus result module, one throwaway script that imports both (the base blob is written next to the
  module, imported, removed): `export surface identical: 35 exports (23 functions with equal name, length and source text,
  12 values deep-equal)`.
- Line counts: facade 331, `plan-spec-state-v2-schema.mjs` 792, `plan-spec-state-v2-transitions.mjs` 659; none over 1,000.
- Boundary check on the clone (`node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root <clone> --json`): violations
  127 to 126, excepted 29 to 29; by rule over-line-bound 49 to 48, unowned-path 78 to 78 (no forbidden-dependency finding at
  either point); no new rule class; no finding names a new part file. The `over-line-bound` exception for the facade in `boundary-policy.json` is now
  stale (it appears in `staleExceptions`); removing it is a policy edit (GS-16 batch) outside this slice and was not done.
- The check test of this patch (4 cases: patch exists; `git apply --check` on the repository root, or the tree already carries it;
  only the facade and new `plan-spec-state-v2-*.mjs` files are touched; the facade ends at or under 1,000 lines and every part file
  is under 1,000) was RED (patch absent, 4 of 4 failing) before the work and is GREEN after. The "already carries it" branch is the
  same chain-patch allowance the w341 check carries.

## Kernel list entries needed (the Coordinator's job after this hand-back, not done here)

`plugins/pipeline-core/lib/plan-spec-state-v2.mjs` is an entry of `NEVER_LIFTABLE_KERNEL_PATHS`
(`plugins/pipeline-core/lib/guard-maintenance-window.mjs`), so every first-party file it imports must be listed too and named in
`docs/guard-maintenance-window-threat-model.md` (case GMWKC03). Two new files:

1. `plugins/pipeline-core/lib/plan-spec-state-v2-schema.mjs`
2. `plugins/pipeline-core/lib/plan-spec-state-v2-transitions.mjs`

Run directly with `node --test` in the clone, `lib/guard-maintenance-window-kernel-closure.test.mjs` case GMWKC01 reports 11
violations with this patch against 8 at the base. The 8 base violations are in other files (`native-goldfish-host-state.mjs` to
`routine-repair.mjs`, `po-human-approval.mjs` to `critical-action-approval-card.mjs` and `human-command-render.mjs`,
`push-prepare.mjs` to `human-command-render.mjs`, `toolchain-preflight.mjs` to the osv-scanner and semgrep adapters,
`routine-repair.mjs` spawn edge, `semgrep.mjs` to `security-scanner-diagnostics.mjs`). The 3 additional ones name only the new
files: facade to schema, facade to transitions, transitions to schema. GMWKC03 passed (the prose check only fires once the list
names them), as did the other nine cases.

## Result block: suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`)

Green: `lib/plan-spec-state-v2.test.mjs` 27/27 (the same-stem suite); `scripts/installed-bootstrap-import-closure.test.mjs` 1/1;
`lib/git-hook-runtime-snapshot.test.mjs` 8/8; `lib/git-hook-runtime-snapshot-fast-verify.test.mjs` 13 pass, 6 skipped, 0 fail;
`lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs` 44/44.

Ten further importing suites, run one at a time, all green: `lib/plan-spec-state-v2.retirement.test.mjs` 2/2;
`harness/lib/plan-spec-state-v2.test.mjs` 1/1; `harness/scripts/plan-reopen-current-action.test.mjs` 6/6;
`hooks/guard-devplan-approval-unverified.test.mjs` 10/10; `hooks/guard-devplan-design-approval-v7.test.mjs` 3/3;
`scripts/pipeline-state-revocation.test.mjs` 13/13; `lib/enrollment-retirement-coordinator.test.mjs` 2/2;
`scripts/pipeline-state-observer-conformance.test.mjs` 18/18; `lib/authority-seal-readers.test.mjs` 19/19;
`scripts/rebind-approval.test.mjs` reports 18 tests, 17 pass, 0 fail, exit 0 (one test is neither pass nor fail in the summary;
the identical counts and exit 0 print when the suite runs on the unchanged base in the real checkout, so it is not this change).

RED, caused by this change (finding, not fixable inside the write scope): `lib/guard-maintenance-window-kernel-closure.test.mjs`
case GMWKC01 (11 violations against 8 at the base; see "Kernel list entries needed"). Every other case of the suite passes.

Importing suites NOT run by this slice: every other importer of the facade listed by
`rg -l "plan-spec-state-v2\.mjs" --glob "*.test.mjs"` (among them `scripts/pipeline-state.test.mjs` and
`harness/scripts/pipeline-state.test.mjs`, `hooks/guard-lifecycle-ready.test.mjs`, `hooks/guard-devplan.test.mjs`,
`hooks/guard-devplan-design-approval.test.mjs`, `scripts/pipeline-state-result-close.test.mjs`,
`scripts/pipeline-state-inspect.test.mjs`, `scripts/close-coordinator.test.mjs`, `scripts/push-init.test.mjs`,
`scripts/critic-dispatch-preflight.test.mjs`, `scripts/publication-guard-candidate.test.mjs`,
`scripts/design-approval-route.e2e.test.mjs`, `scripts/register-feature-package-readback.test.mjs`,
`scripts/pipeline-state-rebind-mutable.test.mjs`, `scripts/pipeline-state-rebind-runner.test.mjs`,
`lib/design-approval-route.test.mjs`, `lib/critic-course-admission.test.mjs`, `lib/architecture-design.test.mjs`,
`lib/onboarding-continuity.test.mjs`, `lib/project-onboarding-v3.test.mjs`, `lib/rebase-authority.test.mjs`,
`lib/publication-review-requirement.test.mjs`, `lib/guard/entry-gates-greenfield-pending.test.mjs` and the `lib/pins/*`
suites that import it). The Coordinator runs the full set.

## Not changed

No export name, signature or behaviour; no map, boundary policy, fitness model, baseline, `harness/verify-suites.json`, kernel list
or threat model; no test file; no new schema, status, writer or mirrored copy. The facade's original import block is kept as it was:
`createHash`, `readAuthoritySeal` and `validateDesignApprovalBinding` stay imported there as now-unused bindings (pruning them would
rewrite untouched text, and keeps module load identical). The part-file header comments are the tool's fixed text ("Guard module
... split out of ..."), which names the tool's origin, not a guard.

## Not proven / open

- Importing suites NOT run by this slice are listed in the result block; the Coordinator runs the full set.
- Public-contract currency (plan C.1 row 2): `plan-spec-state-v2.mjs` is not a declared public contract; the new files need no map
  entry (`pipeline-core` owns `plugins/pipeline-core/lib/**`; the boundary check shows no unowned or ambiguous finding for them).
- Verify, Critic review and PO acceptance are not run.
