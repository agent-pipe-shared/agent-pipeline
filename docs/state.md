# Project state — Agent-Pipeline

Current runner-neutral handover ([calibration](../project/pipeline.json)) and
open/next authority. [Previous state](../specs/sprint-alfred-epic/plans/state-archive-before-pc-transfer-2026-10-25.md)
is historical (superseded goals and counts).

## Archived history

| Date range | Summary | Archive |
|---|---|---|
| 2026-11-21 | Candidate history 15c to 33 and the ADR-0085 to ADR-0103 acceptance notes; superseded by the candidate 33 handover and the ADRs themselves. | [docs/state-archive/2026-11-21--active-goal-and-matrix.md](state-archive/2026-11-21--active-goal-and-matrix.md) |
| 2026-10-25 | 2026-10-25 PC-transfer handover: portable package and replay instructions, portability audit pointers, the five numbered re-entry items (G8/finalizer, AGY original return, original controller baseline, G33 recovery); superseded by candidates 13 to 30i. | [docs/state-archive/2026-11-17--pc-transfer-unfinished-work.md](state-archive/2026-11-17--pc-transfer-unfinished-work.md) |
| 2026-11-15 | Matrix status history 2026-10-26 to 2026-11-01: amendment-by-amendment stage movements, candidate stamps and held-bundle status of the 0.7.0 matrix before candidate 15c; superseded by the current matrix document and candidates 15c to 29e. | [docs/state-archive/2026-11-15--matrix-status-history.md](state-archive/2026-11-15--matrix-status-history.md) |
| 2026-11-08 | 2026-10-25 transfer-era qualification snapshot (AC168, G24/R3/G27, G9a, Critic preparation, Phoenix entry, Verify checkout, READY guard, dispatch helper); superseded by candidates 13 to 20b. | [docs/state-archive/2026-11-08--committed-source-and-actual-qualification.md](state-archive/2026-11-08--committed-source-and-actual-qualification.md) |
| 2026-11-02 | WSL PC autonomous round 2026-10-26: held kernel patches for sitting C29 committed, Q22 dispatch lock blocker resolved under D159, report 05 triaged, decisions D160-D162 taken; closed history, superseded by candidates 13 to 17. | [docs/state-archive/2026-11-02--wsl-pc-autonomous-round-2026-10-26-po-away.md](state-archive/2026-11-02--wsl-pc-autonomous-round-2026-10-26-po-away.md) |
| 2026-10-26 | WSL PC re-entry 2026-10-26: two metadata-only commits from the original machine (64dbc35d0, 6f089c41b) to merge normally, never reset; P1 item push-approval-record-always-trails-the-signed-commit (AC-37) documented not fixed; one-time operator push exception not approved; chat:member-source-drift cleared by the sanctioned move-aside after PO confirmed workers stopped. | [docs/state-archive/2026-10-31--off-machine-follow-up-wsl-pc-re-entry-2026-10-26.md](state-archive/2026-10-31--off-machine-follow-up-wsl-pc-re-entry-2026-10-26.md) |

**Release state:** version `0.6.3` · tag `v0.6.3` · commit `bca8f61571f8f6ce9bdae740bc1ecb11ca6dba6d` · tree `6821503f8f4fd72ed31459cb843d97bf8bfaa049` · status `published`

## Active goal

**START HERE (any runner): Candidate 50 on `feat/sprint-alfred` (supersedes Candidates 43–49); see also [Candidate 37 review-quality & delta-parallelism plan](../specs/sprint-alfred-epic/plans/c37/review-quality-and-parallelism-plan-2026-11-22.md), [handover after candidate 36](../specs/sprint-alfred-epic/plans/c36/handover-candidate36-2026-11-22.md), and the [pre-release backlog closure inventory](../specs/sprint-alfred-epic/plans/c37/backlog-alfred-closure-inventory-2026-11-22.md).** Candidates 34–46 (`641406dfe` Full Verify `1,239/1,239` GREEN, `2e628e60b` security scan CLEAN, `d376b6d7d` C45 greenfield map-currency/hook timeouts/`--help`, `f752ca096` C46 dated spec carry-forward + `discoverCoursesAtHead` cache), **47 (`3ce943cf7`, Claude `proof-wait.mjs` visibility & background guard + `pre-commit` override preparation output & auto-import)**, **48 (`a81405aaa`, `audit-bundle` `verify-replacement` carry, `.git/hooks/` write guard, PO-approved `verify-replacement` Critic carry-forward, `RETAINED_PATTERNS` exclusion for prior close addenda/`result.md`/`audit-bundles`, `configure-verify` Node 24 directory & `--root` validation, `design-review-receipt` draft path guidance, readiness data-loss/UI checks, `runtime-boundary.md` Layer 1/2 disclosure)**, **49 (`ccfde4b04`, `durable-evidence.mjs` identical/attested `scratch/` briefing disambiguation, `critic-evidence-carry.mjs` read-only import closure, `GG-01` new-branch push guidance)**, and **50 (`NEVER_LIFTABLE_KERNEL_PATHS` C37 closure + `admittedPacketForRange` `SCF-RANGE-ALREADY-ADMITTED` deadlock fix for released delta rounds & changed preflight/split)** build on `post-sitting-checks.mjs` **`10 / 10` GREEN** (`1,237` registered suites, `0 / 0` boundary exceptions, `0` files > 1,000 lines, `0` upward edges, `0` unowned paths, `10 / 10` modules) and `check-private-identifiers.mjs` clean (`0` findings). Open before `0.7.0` release: Round 9 greenfields, remaining 14 Bucket C backlog triage items, `T7` reader review, SemVer freeze (`0.7.0`), final Full Verify & security scan, Critic / `ADR-0110` disposition, `GS-16/GS-17` close ack, and signed PO acceptance & promotion. Matrix: [delivery-status-current](../specs/sprint-alfred-epic/evidence/delivery-status-current.md).

**Earlier milestones (2026-11-21):** Candidate 33 (`e04a56e7c`, [handover](../specs/sprint-alfred-epic/plans/c33/handover-candidate33.md)), Candidate 33a (`81460f2e9`, [ADR-0110](adr/0110-a-critic-round-or-split-entry-may-be-skipped-by-a-po-exception.md), [c34 handover](../specs/sprint-alfred-epic/plans/c34/handover-for-antigravity-2026-11-21.md)), and Candidate 33b ([ADR-0111](adr/0111-a-residual-accepted-critic-round-resolves-carried-findings-after-a-reviewed-code-correction.md), [ADR-0112](adr/0112-a-post-review-administration-or-documentation-dispatch-is-covered-by-critic-carry-forward.md)).

## Next action

**Lifecycle phase:** feature `sprint-alfred-epic` · phase `implementation`

<!-- pipeline:next-action:begin -->
The plan is approved and the feature is in implementation. Proceed with the
approved implementation packages. A correction of the approved Spec goes
through a Spec addendum; the design is reopened only by the PO, through
`pipeline-state reopen-design --by <name>` in the PO's own terminal.
<!-- pipeline:next-action:end -->

Continue the approved implementation of the active feature.

## Authority and isolation

[D143–D157](../specs/sprint-alfred-epic/plans/po-decisions-2026-10-25-fix-wave.md)
record PO decisions. Method-only workers and checked integration are authorized;
no native model/dispatch/budget attestation follows. PRD/Spec are unchanged.
Public tests use unique owned `/tmp` children; private synthetic tests require
the separately Source-validated private parent. Recreate prerequisites on the
new host through the appropriate operator route.

Live handles, signing keys, real stores and private cleanup pointers are not
portable. Unknown-live AGY/G8 fixtures remain on the original machine; do not
delete without settlement and ownership evidence. Earlier account-namespace
test effects remain unknown:historical metadata audit220unattributed entries,
contentRead=false,cleanupPermission=false. Do not inspect keys/anchors or claim
clean Git proves private-profile cleanup. Live-edit/overlap captures remain
excluded as passes.

Feature remains active in implementation. Push preparation follows after all
handover writes are committed; no new candidate-bound signature is claimed
here. Read actual local/remote Git OIDs on the next machine rather than
inferring a completed transfer from this plan.

Retained Sentinel Epic authority (`governance/spec-retention.json`, archive
`docs/spec-archive/2026-07-20-sentinel-recovery/`):
[PRD](../specs/2026-07-19-sprint-sentinel-epic/prd_sentinel-epic.md),
[Spec](../specs/2026-07-19-sprint-sentinel-epic/spec.md),
[acceptance matrix](../specs/2026-07-19-sprint-sentinel-epic/backlog-acceptance-matrix.md),
[reconciliation design](../specs/2026-07-19-sprint-sentinel-epic/public-private-reconciliation-design.md),
[recovery](../specs/2026-07-19-sprint-sentinel-epic/RECOVERY.md),
[platform support](../specs/2026-07-19-sprint-sentinel-epic/platform-support-contract.md),
[Windows blockers](../specs/2026-07-19-sprint-sentinel-epic/windows-blockers-scope.md).
