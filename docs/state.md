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

**START HERE (2026-12-10, Antigravity on WSL, Node `v26.15.0` — Candidate 87 applied & installed locally; PO running next greenfield tests before final 0.7.0 freeze): Candidate 87 (C87) is applied (`7ac6534a1`), stamped (`2244cd37a`, `0.7.0+<runner>.20261210110905.7ac6534`), installed locally with refreshed git hooks (`status: ready`), and verified under Node `v26.15.0` (136/136 direct-importer suites GREEN, `post-sitting-checks` 10/10 GREEN, `arch-release-numbers` 0/0, `check-private-identifiers` PASS). Checkpoint push to `upstream feat/sprint-alfred` is deliberately deferred by the PO until after the next greenfield tests. Standing PO rules: Full Verify (`node harness/scripts/verify.mjs`) stays deferred until PO's explicit call (E1); independent Critic stays paused (ADR-0110); after PO applies `po-apply-*.sh`, agent stamps (`node scripts/stamp-candidate.mjs`), commits the 3 manifests (`Checkpoint-Intent: stage-0-candidate-stamp`), and runs `push-init --checkpoint --by PO --remote upstream --destination refs/heads/feat/sprint-alfred` when push is requested. PO acceptance pending.**

- **C87 summary (`2244cd37a`, `0.7.0+<runner>.20261210110905.7ac6534`, 7 slices `93cf643df`..`b3fdf6606` + case-completion carry `f7aeb459d` + derived refresh `7ac6534a1`):** closed 8-key `mini-direct-build` Critic binding (`taskId: mini-direct-<featureId>`, `assurance: orchestrator-attested`, verified `mini-plan-approval` artifact digest) + mini M1 briefing note + non-blocking multi-module advisory (`C87-W1B`); `repositoryMode` promotion exemption in `gate-definition-changes.mjs`, SBOM rollback preservation, signed acceptance request input reuse, and close open-check checklist (`C87-W2`); Critic addendum carry-forward hardening, `prepare-dispatch` UX, fitness class-1 pipeline-path exclusion, and audit-bundle Markdown Critic report parsing (`C87-W4`); Windows owner-route self-heal chaining, compact ready preflight output (~15.9 KB → ~11.0 KB), and pending signature TTL surfacing (`C87-W5`); Codex child token aggregation in `usage-ledger-core.mjs` (preserving Claude `C73 G9a`/`C75-AG` pins) and atomic `slice-queue.mjs wave-check` pre-spawn gate (`C87-W6B`); Antigravity `browser-verifier` multi-shape transcript/path confinement, flag-order-independent read-only `usage-ledger` brain predicate, WSL PowerShell `wsl.exe -d <distro> --` `poNow` rendering, and `browser-verifier.md`/`pipeline-start/SKILL.md` alignment (`C87-W3`); D216A/`CDPF103`/`GST33` read-only `critic-dispatch-preflight.mjs` import-closure repair + C32 flag-order pin alignment (`C87-W7`).
- **C81–C86 summary (`971707c06`..`d419f49ea`):**
  - **C81 / C81b (`971707c06`, `b46623982`):** serial-depth cap converted to non-blocking advisory; ADR proposals bound and approved directly in design approval; `.claude` write exemption narrowed to explicit allowlist (PO 3A, T6); live Critic verdict JSON schema hook validation (PO 4A); `audit-proof-followup` enabled across feature/epic pushes (PO 2A); web-UI `browser-verifier` close requirement (PO 1A); Claude critic model aliases; stdlib leaf extractions for pretool LAT-4; bare-directory scope-prefix guard.
  - **C82 / C82b (`5858d6a2f`, `bde1ee73c`):** single-turn Ed25519 design-approval signature enabled for `mini` under default signature mode; pre-approval onboarding files excluded via `specPath` commit; stale chat-start guidance removed.
  - **C83–C85 (`747476362`, `140a08e84`, `1553ba34a`):** greenfield `mini` close Critic-skip & push carry-forward across push-setup commits; `plan-verifier` `maxTurns` raised `15 → 35`; withheld split Critic children rejected as unreviewed; WSL-safe `renderHumanStep`; architecture chained shared-global write detection; agent-proposed threat-model risk acceptances surfaced verbatim in signing/`push-prepare`; order-free `approve-plan` flags & readiness CRUD check.
  - **C86 (`d419f49ea`):** nonexistent dir args to `node --test` rejected + unaccounted browser verify fail-fast; Antigravity step-record parsing & consistent guard/bootstrap refusal counting; `model-role-bootstrap.mjs --non-interactive` + agent-env PTY guard; Agy override dedup + `--preview-prd` admission; `architecture-boundary-check` kernel closure & fresh-home `GIT_CONFIG_GLOBAL` isolation.
- **C72–C80 summary (`3bbc403cb`..`43b0f6d38`):** 3-OS CI GREEN (`47700666769`, Ubuntu/macOS/Windows 12/12); slim `mini` profile & global `runner-uninstall.mjs` (C80); macOS Homebrew OpenSSL 3 & Critic split/delta `-68%` tokens / `3.3×` speedup (C78–C79); [ADR-0128](adr/0128-candidate-77-elevated-windows-owner-ceremony-and-efficiency-decisions.md) (E1–E4, Windows elevated `BUILTIN\Administrators` owner, briefing/preflight compaction, retired `proof-wait`, 3 h signature window); C72/C76/C77 plans ([C72 ledger](../specs/sprint-alfred-epic/plans/c72/decision-ledger.md), [C76 intake](../specs/sprint-alfred-epic/plans/c76/intake.md), [C77 build plan](../specs/sprint-alfred-epic/plans/c77/build-plan.md)).
- **0.7.0 release-readiness audit on C87 (`2244cd37a`, 2026-12-10, Node `v26.15.0`):**
  - **GREEN today:** `post-sitting-checks` **10/10** (`suite-registration` 1327/0, `case-completion` 397, `capability-inventory`, `observation-governance` 328, `reader-inputs`, `backlog-state`, `architecture-boundary` 0 findings, `doc-contracts-test` 81/81, `consumer-safe-paths-test` 9/9, `doc-contracts`), `arch-release-numbers` **0/0** (0 over-bound files, 0 upward edges, 10/10 modules), `validate-manifest`, `check-adr-consistency` (128/128 ADRs, 35 retained drafts), `check-spec-retention`, `check-github-actions-permissions`, `check-claude-md-lines` (56/200), `check-auth-gate-inventory-drift`, `check-error-register`, `check-critic-fail-closed`, `check-po-gate-authority`, `check-language-canon`, `generate-vendored-canon --check`, `check-private-identifiers` (`findings: []`), `doc-reader-course-budget.test.mjs` (25/25).
  - **Two pre-Full-Verify blockers discovered today (PO disposition needed before final Full Verify):**
    1. **Security scan (`gitleaks 8.30.1`):** `semgrep` PASS (0 findings, 16 partially-parsed files warning), `license-check` PASS, `osv-scanner`/`trivy` N/A; `gitleaks` reports **47 findings**, 100% synthetic test tokens/hashes inside archived `specs/sprint-alfred-epic/evidence/held-patches/*.patch` files (`0` findings in `plugins/`, `harness/`, `scripts/`, `docs/`). Also note: in a 2-remote checkout (`origin` + `upstream`), `security-scan.mjs` requires `--remote upstream` because its detached worktree loses branch tracking (`snapshot-identity-mismatch` without `--remote`).
    2. **`check-required-evidence-not-ignored.mjs`:** **61** historical D106 accepted-debt entries in `harness/config/required-evidence-accepted-debt.v1.json` expired on `due: 2026-11-30` (`REQ-EVIDENCE-DEBT-EXPIRED`) plus **1** `REQ-EVIDENCE-UNTRACKED` on `harness/verify-suite-history-recovery.json` `testFileMoves[0].oldFile` (`plugins/pipeline-core/lib/read-command-diagnosis.test.mjs`).
  - **Remaining at final 0.7.0 freeze (sequence: [C65 handover §4](../specs/sprint-alfred-epic/plans/c65/pc-transfer-handover-claude-code-2026-11-23.md)):**
    - **T7 reader review:** the 2026-11-25 course `t7-release-070` exceeded the 32-commit correction-batch budget (~85 commits touched covered `docs/product-capability-inventory.json` across C68–C87); run a **fresh single-round T7 reader course** on the frozen candidate with no derived refresh afterwards.
    - **`docs/doc-reconciliation.md`:** 77 ADRs implicated in `v0.6.3..HEAD`; record and commit once on top of the final frozen candidate commit.
    - **SemVer `0.7.0` freeze**, finalize `CHANGELOG.md` `[0.7.0]` date & `docs/whats-new-0.7.0.md` / release notes, candidate-bound **Full Verify** (`harness/scripts/verify.mjs`) + **CLEAN Security Scan**, **Critic / ADR-0110 disposition**, **GS-16/GS-17 close acknowledgement**, **signed PO acceptance**, and **promotion/tag `v0.7.0`**.
    - Pending PO window: compact WSL `ext4.vhdx` (`wsl --shutdown`) to reclaim disk space.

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
