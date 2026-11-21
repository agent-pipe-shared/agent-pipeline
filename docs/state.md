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

## Active goal

**START HERE: [candidate 33 handover](../specs/sprint-alfred-epic/plans/c33/handover-candidate33.md).** Candidate 33 (chains L to R) is applied, stamped (`e04a56e7c`, version ending `700f405`) and installed, hooks refreshed, bootstrap ready (2026-11-21). PO 2026-11-21: sensible open items are done without asking; the Critic stays suspended; Full Verify only after asking the PO. Open: Critic, Full Verify, T7, native Windows, the GS-16/GS-17 acknowledgement at the feature close, the greenfield test, PO acceptance. Current matrix: [delivery-status-current](../specs/sprint-alfred-epic/evidence/delivery-status-current.md).

**Candidate 33b (2026-11-21, on top of 33a):** interim greenfield stabilization before the candidate 34 split wave: copy-safe `poCommand` signing blocks in `finish-feature.mjs` and `session-critic-finalizer.mjs` (`C34-F1`, `C34-F1b`); Codex greenfield close unblocked by reading the verified private residual-acceptance store in `finish-feature.mjs` (`C34-G1`), resolving carried earlier findings under a residual-accepted terminal round after a reviewed product correction ([ADR-0111](adr/0111-a-residual-accepted-critic-round-resolves-carried-findings-after-a-reviewed-code-correction.md), `C34-G3`), and covering post-review administration/documentation-only `criticRequired` dispatches through Critic carry-forward ([ADR-0112](adr/0112-a-post-review-administration-or-documentation-dispatch-is-covered-by-critic-carry-forward.md), `C34-G2`); plus the small Antigravity greenfield Elephant fixes (`F3`, `F4b`, `F6`, `S1`–`S10`).

**Candidate 33a (2026-11-21, on top of 33, stamped `81460f2e9`):** the FV fixes of 33 and the peer findings PR-1 to PR-4; [ADR-0110](adr/0110-a-critic-round-or-split-entry-may-be-skipped-by-a-po-exception.md) (a Critic round or split entry skipped by a PO exception, PASS with open findings, signature or chat evidence per mode); an unfenced `## Verdict JSON` verdict is read; one Critic repair resume is paid from a reserve of 3 calls above the grant ceiling; finalize accepts an admitted split cut under an older bound when it still covers the range (rehearsed: admitted with the 33 code, finalized with 33a). Gemini 4 routing for Antigravity is moved to 34 with a pin migration (`backlog/items/2026-11-21-antigravity-routes-name-gemini-3-models.md`). 33a grows four files that were over the line bound at 33 by 54 lines of call-site wiring (the 34 split plan takes them). Open as for 33, plus PO acceptance of ADR-0110 behaviour.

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
