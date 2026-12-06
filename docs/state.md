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

**START HERE (2026-12-06, Antigravity on WSL — Ready for Candidate 81 after next test run): Candidate 80 (C80) is applied (`60f39e08b`), stamped (`43b0f6d38`, `0.7.0+<runner>.20261206205309.60f39e0`), Ed25519-signed & pushed to `upstream feat/sprint-alfred`, and 3-OS CI Run `47700666769` is 3/3 OS GREEN (Ubuntu 54 s, macOS 1 m 59 s, Windows 6 m 51 s); live-repo `post-sitting-checks` 10/10 GREEN, `check-private-identifiers` PASS, local Agy plugin & git hooks refreshed to C80 (`status: ready`). A fresh session can immediately ingest the next greenfield test report(s) on C80 and build Candidate 81 (C81). Standing PO rules: Full Verify (`node harness/scripts/verify.mjs`) stays deferred until PO's explicit call (E1); independent Critic stays paused (ADR-0110); after PO applies `po-apply-*.sh`, agent stamps (`node scripts/stamp-candidate.mjs`), commits the 3 manifests (`Checkpoint-Intent: stage-0-candidate-stamp`), and runs `push-init --checkpoint --by PO --remote upstream --destination refs/heads/feat/sprint-alfred` for Ed25519 push signing. PO acceptance pending.**

- **C80 CI & delivery summary (`43b0f6d38`, `0.7.0+<runner>.20261206205309.60f39e0`):** GitHub `cross-platform-smoke` run `47700666769` — Ubuntu **12/12 GREEN** (54 s), macOS **12/12 GREEN** (1 m 59 s), Windows **12/12 GREEN** (6 m 51 s). Applied as 15 held patches (`0b1f08fbc`..`907968d11`) + case-completion augmentations (`82aee34f1`) + derived refresh (`60f39e08b`):
  - **C79 Full-Verify & pre-queued closure:** resolved all 32 C79 reds (`governance-scope.mjs`, `cross-platform-smoke.yml`, `ADR-0128` index, vendored `elephant-kickoff.md`, SPDX, Codex Critic preimage SHA, `po-human-approval.test.mjs` 4 pins, `export-held-chain.mjs` `policySha256` preservation, `command-catalogue-core.mjs` scratch/overwrite flags, drift pins `TCP005`/`C75 Z`/`C21`/`CPP09`/`CPP17`/`RCD19`/`DTC009`/`K152C016`/`RC14C034`/`G23C003`/`C68-D8 R14`/`C73 S8 E4`).
  - **Design-Review, ADR-draft binding & signature UX:** 4 Design-Review P0s (host-path redaction, German nested-bullet parser, uncommitted overwrite, signature UX copy & `actionKind`) plus ADR-draft companion binding (`discoverDesignCompanions`, `ADR-DRAFT-UNBOUND`, `DDB-BOUND-ADR-NOT-IN-SOURCES`).
  - **PO-approved features:** Slim `mini` profile without line/file cap (`M1` direct Elephant edits, `M2` low-risk Critic skip, `M3-A/M4` chat start + 1 signature at Close+Push, `M5` DE/EN comparison, `mini` `present-plan`) and PO-terminal-only global `runner-uninstall.mjs` (Antigravity, Claude, Codex) + `project-uninstall.mjs --help` + `SETUP.md`.
  - **Cross-runner `070_18` report findings & PO decisions (D1–D4, E1-A, E2-A):** Windows case-insensitive state-guard protection (`evaluate.mjs`), Windows `listAntigravityBrain` path/JSON matching, fast lock-free `--role critic` preflight, greenfield `ERR_MODULE_NOT_FOUND` RED attestation, escaped-pipe Spec table parser, `materialize-push-threat-model --answers-file scratch/...`, `session-authority-repair --help/-h`, harmless reader-only pipelines without PO override, `TMPDIR`-first `temporaryBase()`, EL-01 current-vs-accumulated breakdown, auto-derived Critic addenda on passing close, parallel IPA `fchmodSync` + `IPA-HOST-RECEIPT-CHANGED` retry + 15 s list timeout/retry, `--record-triage-file` batch hint, compact `rg` flag reference in `agent-obligations.md`; **D1** triage-only ancestor Verify reuse (`declared-tree:root` + ancestor `policySha256`, keeping `baseline-security` fresh on HEAD), **D2** `audit-bundle.mjs` README Index `Result`/`Time`, **D3** `--po-test-note` as `confirmed-by-po-in-chat` + stale `proof-wait.mjs` cleanup, **D4** `discardConsumedUntrackedResumeHint` before clean-tree checks in `verify-evidence-producer.mjs` & `push-prepare.mjs`, **E1-A** parallel disjoint Goldfish guidance, **E2-A** non-blocking `BROWSER-VERIFIER-UNOBSERVED` report-only close-quality gap.
- **C79 CI & delivery summary (`1b5ff8c1e`, `0.7.0+<runner>.20261206150824.48e4e48`):** GitHub `cross-platform-smoke` run `47665251707` — Ubuntu **12/12 GREEN** (47 s), macOS **12/12 GREEN** (1 m 59 s), Windows **12/12 GREEN** (8 m 01 s). Delivered via 4 Goldfish slices (`c79-w1-macos-onboarding-cli`, `c79-w1-guards-reader-resume-stage0`, `c79-w1-critic-split-delta-telemetry`, `c79-w1b-reader-hash-and-tmpdir`), held chain [po-apply-0.7-candidate79.sh](../specs/sprint-alfred-epic/evidence/held-patches/c79-chain/po-apply-0.7-candidate79.sh): `MAC18-1` darwin Homebrew OpenSSL 3 admission before `/usr/bin` (keeping `outsideEveryRepository()` strict for PO keys/proofs/repos); `MAC18-2` copy-safe `bootstrap-trust-recovery.mjs` `applyAction.copyCommand`; `MAC18-3` `antigravity-topology-refresh-host.mjs` `realpathSync` symlink resolution for macOS `agy` CLI; `MAC18-4` `reader-review/SKILL.md` + `guard-dispatch-host-support.mjs` explicit `readiness-reviewer` carrier guidance (keeping runner-native `research` refused) + `policySha256` sync; `MAC18-5` fail-fast `MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE` (exit 2) on non-TTY stdin; `MAC18-6` `DELTA_INPUT_SHAPE` example on `CDR-INPUT-MALFORMED` + `--auto` hint on `SCF-REQUEST-PLACEHOLDER`; `MAC18-7` `--worktree` → `--branch` hint + `dispatch-record-write.mjs` repo-relative hint; `MAC18-8` (PO Option 1A) `critic-split.mjs` cross-scope dedup when owning entry already covered the path; `MAC18-9` `.gitignore`/`.gitattributes`/`.gitleaksignore` excluded from stage-0 no-test warning; `MAC18-10` (PO Option 2A) `usage-ledger-core.mjs` clears `antigravity-child-sessions-not-recorded` when child sessions were read as own units; `MAC18-11` `guard-human-override.test.mjs:792` pin updated (41/41 PASS); hidden opts: `command-catalogue.mjs` (999/1000 lines) admits `resume-hint.mjs discard --root` & `commit-pipeline-owned.mjs --root --agent`, plus isolated unique tmpdir in `prepare-dispatch.test.mjs` (98/98 PASS).
- **C78 / C78b summary:** C78 (`c6e5afdcb`, 3-OS CI `47639230586` 12/12 GREEN; live macOS `070_18` run verified Critic tokens `~65M → ~20.8M` `-68%`, review time `144 min → 43 min` `3.3× faster`, 9/9 RED logs, 19/19 Antigravity transcripts, 8/8 guardrail probes) + C78b (`0c3063140`, 3-OS CI `47643272809` 12/12 GREEN, `governance-scope.mjs` fail-closed + `push-init.mjs` checkpoint signature mode + 11/11 red-team bypass probes blocked).
- **C72–C77b summary:** C72/72b ([ledger](../specs/sprint-alfred-epic/plans/c72/decision-ledger.md)), C73 (`3bbc403cb`), C73b (`fe7bfcd77`), C74 (`2dc3985de`), C75 (`80cc5ca34`, stamped `fc1cf868b`), C76 ([intake](../specs/sprint-alfred-epic/plans/c76/intake.md), [handover](../specs/sprint-alfred-epic/plans/c76/handover-next-runner-2026-12-04.md), stamped `53f7c8355`), C77 ([intake](../specs/sprint-alfred-epic/plans/c77/intake.md), [build plan](../specs/sprint-alfred-epic/plans/c77/build-plan.md), stamped `f7255fbb9`), C77b (Codex `readiness-reviewer` + Windows CI Steps 8 & 11, stamped `7f4c29fc9`).
- **Register entries (PO tiles 2026-12-05, [ADR-0128](adr/0128-candidate-77-elevated-windows-owner-ceremony-and-efficiency-decisions.md)):**
  - **E1 (Build & Verify order):** Skip C76 Full Verify; build C77 directly and run Full Verify only later on the PO's call (parallel to greenfield runs).
  - **E2 (Windows elevated owner, Option B):** Keep strict DACL policy (only concrete current principal may hold an explicit ACE), but admit `BUILTIN\Administrators` (`S-1-5-32-544`, checked by SID) as owner when the native observation proves the current process token itself is elevated (`isElevated === true`).
  - **E3 (Token/time optimization, Option A):** Move static shell-grammar and generic process prose out of `renderGoldfishBriefing` into `agent-obligations.md` / `goldfish-task.md` (~20.7 KiB → ~8.4 KiB across all runners, keeping `DBG-REF-CARRIER` intact), compact stdout (+ full JSON in `scratch/`) for `dispatch-briefing`, `pipeline-state inspect` and `push-init`, and compact ~700–1150 B first grammar refusals.
  - **E4 (Full C77 scope, Option A):** Include all 11 newly audited items (`GF16-29..39`), all 6 subtle `070_16` findings, Antigravity child-write-witness journal (`GF16-18`), and onboarding/threat-model polish (`GF16-19/25`) across Waves 1–3.
  - **AGY-1525-2 & `.agents/plugins.json` fix live-verified on `agy 1.5.25` (`b1fcdcd5d`):** `PreToolUse` `deny()` in `antigravity-pretool-guard-core.mjs` exits `0` with `{"decision":"deny"}`, and removing `.agents/plugins.json` unblocked global Pipeline subagent loading on Antigravity (all 13 C77 Goldfish slices ran natively on `agy 1.5.25`).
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
