# Project state — Agent-Pipeline

Current runner-neutral handover ([calibration](../project/pipeline.json)) and
open/next authority. [Previous state](../specs/sprint-alfred-epic/plans/state-archive-before-pc-transfer-2026-10-25.md)
is historical (superseded goals and counts).

## Archived history

| Date range | Summary | Archive |
|---|---|---|
| 2026-11-27 to 2026-11-29 | Candidates 68 to 71 (C68–C71 held chains, Full Verify runs, disk incident, ADR-0127, greenfield triage); superseded by C72–C77. | [docs/state-archive/2026-12-05--candidates-68-to-71.md](state-archive/2026-12-05--candidates-68-to-71.md) |
| 2026-11-27 | Candidates 67 to 67F (2026-11-27): the C67, C67B to C67F held chains, their rehearsals, the two C67 Full Verify runs and the C67 PO tiles; superseded by candidate 68. | [docs/state-archive/2026-11-28--candidate-history-c67-to-c67f.md](state-archive/2026-11-28--candidate-history-c67-to-c67f.md) |
| 2026-11-21 to 2026-11-26 | Candidates 51 to 66x (2026-11-22 to 2026-11-26): the C65 release-candidate paragraph with its verified counts, the C66x and C66 held chains, the C66 disk cleanup, the T7 reader round 20261125a and its first correction batch, and the earlier C33 milestone pointers; superseded by candidate 67 and ADR-0118 to ADR-0125. | [docs/state-archive/2026-11-27--candidates-65-to-66x.md](state-archive/2026-11-27--candidates-65-to-66x.md) |
| 2026-11-21 | Candidate history 15c to 33 and the ADR-0085 to ADR-0103 acceptance notes; superseded by the candidate 33 handover and the ADRs themselves. | [docs/state-archive/2026-11-21--active-goal-and-matrix.md](state-archive/2026-11-21--active-goal-and-matrix.md) |
| 2026-10-25 | 2026-10-25 PC-transfer handover: portable package and replay instructions, portability audit pointers, the five numbered re-entry items (G8/finalizer, AGY original return, original controller baseline, G33 recovery); superseded by candidates 13 to 30i. | [docs/state-archive/2026-11-17--pc-transfer-unfinished-work.md](state-archive/2026-11-17--pc-transfer-unfinished-work.md) |
| 2026-11-15 | Matrix status history 2026-10-26 to 2026-11-01: amendment-by-amendment stage movements, candidate stamps and held-bundle status of the 0.7.0 matrix before candidate 15c; superseded by the current matrix document and candidates 15c to 29e. | [docs/state-archive/2026-11-15--matrix-status-history.md](state-archive/2026-11-15--matrix-status-history.md) |
| 2026-11-08 | 2026-10-25 transfer-era qualification snapshot (AC168, G24/R3/G27, G9a, Critic preparation, Phoenix entry, Verify checkout, READY guard, dispatch helper); superseded by candidates 13 to 20b. | [docs/state-archive/2026-11-08--committed-source-and-actual-qualification.md](state-archive/2026-11-08--committed-source-and-actual-qualification.md) |
| 2026-11-02 | WSL PC autonomous round 2026-10-26: held kernel patches for sitting C29 committed, Q22 dispatch lock blocker resolved under D159, report 05 triaged, decisions D160-D162 taken; closed history, superseded by candidates 13 to 17. | [docs/state-archive/2026-11-02--wsl-pc-autonomous-round-2026-10-26-po-away.md](state-archive/2026-11-02--wsl-pc-autonomous-round-2026-10-26-po-away.md) |
| 2026-10-26 | WSL PC re-entry 2026-10-26: two metadata-only commits from the original machine (64dbc35d0, 6f089c41b) to merge normally, never reset; P1 item push-approval-record-always-trails-the-signed-commit (AC-37) documented not fixed; one-time operator push exception not approved; chat:member-source-drift cleared by the sanctioned move-aside after PO confirmed workers stopped. | [docs/state-archive/2026-10-31--off-machine-follow-up-wsl-pc-re-entry-2026-10-26.md](state-archive/2026-10-31--off-machine-follow-up-wsl-pc-re-entry-2026-10-26.md) |

**Release state:** version `0.6.3` · tag `v0.6.3` · commit `bca8f61571f8f6ce9bdae740bc1ecb11ca6dba6d` · tree `6821503f8f4fd72ed31459cb843d97bf8bfaa049` · status `published`

## Active goal

**START HERE (2026-12-05, Antigravity on WSL): C76 applied, stamped (`53f7c8355`, `0.7.0+<runner>.20261205021108.d89165d`), installed here, pushed (`bcfb67cd4`/`1a64a81b3`). Building Candidate 77 (C77) directly on `feat/sprint-alfred` per PO decisions below; Full Verify deferred until the PO's call (parallel to next greenfields). Critic stays paused (ADR-0110); PO acceptance pending.**

- **C76 CI status (`cross-platform-smoke` run `47519019186` on `1a64a81b3`):** Ubuntu 12/12 green; macOS 3 red steps (4 cases: missed `CI-G1` `physicalTmpdir()` at `pre-commit-hook-install.test.mjs:1006`, plus OpenSSL 4.1.0 `errno=102` on inherited stdin socket in `-passin` test wrappers); Windows 8 red steps (51 cases, single root cause: elevated `runneradmin` token sets NTFS owner to `BUILTIN\Administrators`). All three root causes are scheduled in C77 Wave 1 (`c77-w1-ci-win-macos`).
- **C72–C76 summary:** C72/72b ([ledger](../specs/sprint-alfred-epic/plans/c72/decision-ledger.md)), C73 (`3bbc403cb`), C73b (`fe7bfcd77`), C74 (`2dc3985de`), C75 (`80cc5ca34`, stamped `fc1cf868b`), C76 ([intake](../specs/sprint-alfred-epic/plans/c76/intake.md), [handover](../specs/sprint-alfred-epic/plans/c76/handover-next-runner-2026-12-04.md), stamped `53f7c8355`).
- **Candidate 77 (building):** [intake](../specs/sprint-alfred-epic/plans/c77/intake.md) (GF16-1..39 + CI-77-1..3 + C76 carry-overs), [build plan](../specs/sprint-alfred-epic/plans/c77/build-plan.md) (2 waves, 11 disjoint held-patch slices).
- **Register entries (PO tiles 2026-12-05, [ADR-0128](adr/0128-candidate-77-elevated-windows-owner-ceremony-and-efficiency-decisions.md)):**
  - **E1 (Build & Verify order):** Skip C76 Full Verify; build C77 directly and run Full Verify only later on the PO's call (parallel to greenfield runs).
  - **E2 (Windows elevated owner, Option B):** Keep strict DACL policy (only concrete current principal may hold an explicit ACE), but admit `BUILTIN\Administrators` (`S-1-5-32-544`, checked by SID) as owner when the native observation proves the current process token itself is elevated (`isElevated === true`).
  - **E3 (Token/time optimization, Option A):** Move static shell-grammar and generic process prose out of `renderGoldfishBriefing` into `agent-obligations.md` / `goldfish-task.md` (~24 KiB → ~3–5 KiB across all runners, keeping `DBG-REF-CARRIER` intact), compact stdout (+ full JSON in `scratch/`) for `dispatch-briefing`, `pipeline-state inspect` and `push-init`, and compact ~600–900 B first grammar refusals.
  - **E4 (Full C77 scope, Option A):** Include all 11 newly audited items (`GF16-29..39`), Antigravity child-write-witness journal (`GF16-18`), and onboarding/threat-model polish (`GF16-19/25`) across Wave 1 and Wave 2.
  - **AGY-1525-2 shipped (`0084fc7d0`) & AGY-1525-1 reverted (`c77-pre-agy1525-r2`, PO Option A, 2026-12-05):** `PreToolUse` `deny()` in `antigravity-pretool-guard-core.mjs` now exits `0` with `{"decision":"deny"}` (live-proven fail-closed on `agy 1.5.25`). `c77-pre-agy1525-r2` (`specs/sprint-alfred-epic/evidence/held-patches/c77-pre-agy1525-r2/po-apply-0.7-c77-pre-agy1525-r2.sh`) restores `model: flash`/`pro` in `agy-central-snapshot.mjs` (needed by `dispatch-briefing.mjs` `resolveAgentModel`; consumer repos load the global runner view normally, while self-application in `agent-pipeline` has `<workspace>/plugins/pipeline-core/` shadowing the global view on `agy`). **Next runner (Claude Code):** after PO applies `c77-pre-agy1525-r2`, jump straight into C77 Wave 1 + Wave 2 per `specs/sprint-alfred-epic/plans/c77/build-plan.md` (Wave-1 package templates ready under `scratch/agent-out/c77/pkg-w1-*.json` — switch `runner`/`modelId` to Claude defaults and current HEAD base) and build autonomously up to rehearsed `po-apply-0.7-candidate77.sh` (Full Verify & Critics paused per PO E1 / ADR-0110).
  - **Earlier 2026-12-05 PO tiles (C77 intake §D/§F):** drop `proof-wait` (print clean PowerShell + POSIX signing commands and wait for PO chat reply); 3 h signature window + renewal (`GF16-9`); ADR-derived composition root in `boundary-policy.json` (`GF16-2`); self-healing close (`GF16-3`); enforce RED or `--no-red-reason` at record (`GF16-8b`); skeleton README close gate for `feature`/`epic` (`GF16-16`); separate verified scope vs. info-only open checks in acceptance (`GF16-21`); pure reads pass even naming gate files and `> /dev/null` is not a mutation (`GF16-14`).
  - **Earlier 2026-12-01 PO tiles:** T-LAT bound readiness receipt (ADR-0127 addendum); T-S1b no (ADR-0119 D4 stands); T-S7 derived wave status promotes dependents; T-CI1 rg-less read fallback follows no links.
**0.7.0 release qualification, still open** (sequence: [C65 handover §4](../specs/sprint-alfred-epic/plans/c65/pc-transfer-handover-claude-code-2026-11-23.md)):
- T7 reader course `t7-release-070`: round one (`20261125a`, 83 findings) has its first correction batch. PO tiles 2026-11-27 ([course decision](../specs/sprint-alfred-epic/evidence/reader-review/course-decision-2026-11-27.md)): finding 60 fixed in the generator in C68; declines 7, 14, 23, 37, 39, 59 adjudicated; finding 80 Usage before Flow (already in place from batch one); carried 41/57/64 resolved before the course; 67/76 owner-accepted. Mapping against batch one (in that decision file): 70 changed as asked, 6 declined, 3 untouched and decided, 4 partial (8, 16, 50, 74). PO tiles on the partials: 8 shrink (pin follows), 16 shrink, 50 accepted, 74 move. Correction batch two built as held chain C67F (`specs/sprint-alfred-epic/evidence/held-patches/c67f-chain/po-apply-0.7-candidate67f.sh`, one docs commit plus the derived-files commit; SETUP step 0 now holds the full consent copy and the anchor `agy-managed-plugin-directory`, the kickoff contract lives in `docs/onboarding-recovery.md`); rehearsal on `78b69c174` exit 0, `post-sitting-checks` 9 of 10, agy pin 19/19, install-agy, language canon, vendored canon, reader course budget and three doc pins green; applied by the PO (`ecc5fba92`, derived `f9a5046d3`), stamped `0.7.0+<runner>.20261127122939.f9a5046`. Remaining for T7: finding 60 in C68, then round two on the frozen candidate (few commits; budget 32, 14 used after C67E by a hand path count; recount with the checker's lists). Round two runs on the frozen candidate with no derived refresh after it. Every derived-files commit touches a Reader input and counts in the correction batch.
- SemVer `0.7.0` freeze, CHANGELOG `[0.7.0]` (the `[Unreleased]` section stops at C65 and one C66 entry) and the release notes (draft of 2026-10-25), then the final candidate-bound Full Verify and security scan, Critic / ADR-0110 disposition, GS-16/GS-17 close acknowledgement, signed PO acceptance and promotion.
- Read-only checks on `16fe9dca0` (2026-11-27): security scan CLEAN (semgrep 15 files partly parsed, warning only), close security completeness admitted with that warning, `post-sitting-checks` 9 of 10 (`consumer-safe-paths`, C68), `arch-release-numbers` 0/0, private identifiers ok, manifest valid, CLAUDE.md 56/200, spec retention valid.
- Pending PO window: compact the WSL `ext4.vhdx` (`wsl --shutdown`) to return the C66 cleanup space to C:.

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
