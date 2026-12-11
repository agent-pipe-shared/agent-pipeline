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

**START HERE (2026-12-11, Antigravity on WSL, Node `v26.15.0` — Candidate 95 in progress / unstamped on top of Candidate 94 `b2020d5da`; awaiting PO go-ahead to stamp/install and unblock the active 3-runner test round): Candidate 95 delivers both [ADR-0129](adr/0129-mini-profile-po-critic-waiver-and-app-hooks-classification.md) (`C94-1` `e8039eb47` + `C94-2` `621fe1e18` — active PO `mini` Critic choice / `--waive-mini-critic` + app-source `hooks/` cleanup) AND the full 3-runner P0 close/range-gap/automation package (`C95-1` `bc05671c1`, `C95-2` `563ef7639`, `C95-3` `a33d406ee`, `C95-4` `636221443`, `C95-5` `5addac49a`): setup-path exclusion (`isCriticRangeProductPath` + `--reverse` / `earliestCommitByAncestry`), Round-1 `--auto` base derivation (`deriveFeatureRoundOneBase`) & early `CDP-CRITIC-RANGE-GAP` preflight, append-only `--range-gap-backfill` Critic recovery (resolving `ONESHOT-CRITIC-RANGE-GAP` ↔ `CGB-TAKEOVER-COURSE` deadlock, zero-mutation pre-`result-bootstrap` check), `mini` `audit-bundles/<featureId>/` carry-forward, automated CLI `finish-feature --one-shot` end-to-end through `closed-local` with best-effort push-ready `evidence/verify-latest.json` + snapshot `security-scan` refresh across all profiles (`--no-auto-commit` opt-out), and `PUSH-FEATURE-CLOSE-INCOMPLETE` in `push-prepare`. Standing PO rules: Full Verify (`node harness/scripts/verify.mjs`) stays deferred until PO's explicit call (E1); independent Critic stays paused (ADR-0110); Candidate 95 remains unstamped until PO triggers stamp/install.**

- **C94–C95 in-progress summary (`801d09a08`..`5addac49a`):**
  - **C94 (`801d09a08`..`b2020d5da`, stamped):** forbade pre-signature `mini` ADR bindings (`ADR-MINI-BINDING-FORBIDDEN`, `MINI-ADR-BINDING-FORBIDDEN`, `LINT-MINI-ADR-BINDING-FORBIDDEN`), excluded digest-verified `create-adr.mjs --discard` records from `mini` close anchor, and added `C94-MINI-FULL-CHAIN`.
  - **C95 in progress (`e8039eb47`..`5addac49a`, unstamped):**
    - **[ADR-0129](adr/0129-mini-profile-po-critic-waiver-and-app-hooks-classification.md) (`e8039eb47`..`6f067e264`):** closed 7-key `po-waived-mini` Critic waiver disposition (`close-critic-disposition.mjs`), `miniCriticChoice` stop + `--waive-mini-critic` close flow with cryptographic `acceptedCriticDisposition` verification in `close-coordinator.mjs` (`CLOSE-MINI-WAIVER-UNVERIFIED`), `waived-by-po-mini` end-to-end push parity (`publication-review-requirement.mjs`, `push-prepare.mjs`, `guard-push-part-3.mjs`), and app-source `hooks/` false-positive cleanup (`critic-skip-decision.mjs`).
    - **Universal 3-runner close & range-gap package (`bc05671c1`..`5addac49a`):** `C95-1` (`bc05671c1`) + `C95-4` (`636221443`) separated Pipeline setup paths (`docs/adr/`, `architecture/`, `.claude/`, `.codex/`, `governance/security-controls/`, `pipeline.user.yaml`, `project/...`) from authored product commits in `close-commit-split.mjs`, fixed oldest-first `--reverse` + `earliestCommitByAncestry`, derived Round 1 `--auto` base from `deriveFeatureRoundOneBase`, added early Round 1 `CDP-CRITIC-RANGE-GAP`, and admitted `audit-bundles/<featureId>/` in `isPostClosePushSetupPath`; `C95-2` (`563ef7639`) added append-only `--range-gap-backfill` Critic admit/finalize/verification (`range-gap-backfill.json`) bypassing `CGB-TAKEOVER-COURSE` and moved `criticCourseRangeGap` before `result-bootstrap` (zero repo mutation on stop); `C95-3` (`a33d406ee`) automated CLI `finish-feature --one-shot` end-to-end through `closed-local` (`autoCommit: true` default, `--no-auto-commit`/`--stage` opt-out) with best-effort push-ready `evidence/verify-latest.json` (`--mode release` for `feature`/`epic`, `--mode push` for sealed `mini`) + snapshot `security-scan` refresh and added `PUSH-FEATURE-CLOSE-INCOMPLETE` in `push-prepare`; `C95-5` (`5addac49a`) closed stdin on `finish-feature.mjs:94` for `check-sync-spawn-stdin.mjs`.

- **C93 summary (`bb36736ce`..`2f6399078` — follow-up feature test findings & exhaustive 3-runner gap audit):**
  - **Wave 1 (`bb36736ce`..`c642e5021`, 5 slices) + Protected Guard (`042e285e9`):** follow-up design-gate planning fitness before PO signature + comment-safe Class-5 evaluator (`bb36736ce`); Antigravity workspace-scoped brain ownership, 3 h push expiry, WSL PowerShell absolute `node` + fenced commands (`179dd5f5f`); feature-scoped audit push requests, `mini-plan-approval` index, WSL Snap Chromium preflight exclusion, structured dirty-Verify paths (`d851a4173`); `released` continuity history admission + `mini` reopen superseding (`0c4151478`); `ONESHOT-CRITIC-RANGE-GAP`, surfaced `CDP-REVIEW-ADMISSION` `readFindings`, split-Critic cross-scope citation tolerance, enriched single-finding triage line (`c642e5021`); safe in-root glob tokens in calibrated verify trailing command for `critic-diagnostic-evidence.mjs` (`042e285e9`).
  - **Wave 2 (`2a7272cc3`..`2f6399078`, 6 slices closing all 11 audited report gaps + 2 cross-slice pins):** WSL Snap Chromium exclusion + host browser fallback in `browser-capability-readback.mjs` & fenced pre-rendered signing blocks / `win32` wording in `signed-proof-wait.mjs` (`2a7272cc3`); Codex uncached input token subtraction + `"unverified"` status for zero-edge multi-module checks (`47042f3f9`); delta feature auto-select excluding `closedFeatures` + `--write-delta-skeleton` shape hint (`c60c4b29b`); persisted `miniPlanApproval` Ed25519 proof for audit bundles + `reopen-design` manifest rebind hint & `poCommand` (`181ae8ac8`); merged push `audit-proof-followup`, follow-up Critic range lower bound, multi-finding dismissal triage lines + open security backlog deduplication, `de*` locale normalization, confirmed post-push handover lines (`062e84301`); 72-col `PUSH-GH-ACCOUNT-NOTICE` wrapping in `push-prepare.mjs` + `OBC283` `SAFE_ID` support-module pin (`2f6399078`).

- **C88–C92 summary (`3e352b78a`..`e2f18d8a0`, `0.7.0+<runner>.20261211062516.e546702`):**
  - **C88 (`1abf9ac3e`):** resolved both C87 pre-Full-Verify blockers — preserved resolved branch remote in `security-scan.mjs` snapshot worktree and suppressed 47 archived held-patch `gitleaks` false positives (`d14ea0601`); exempted `verify-suite-history-recovery.json` `oldFile` and renewed D106 accepted debt to `2027-01-31` (`60d38cb9e`); added end-to-end work-profile comparison table (`mini`/`feature`/`epic`) and clarified optional Goldfish slicing/dispatch in `mini`.
  - **C89 (`10f79bee1`):** required minor clearing on `feature`/`epic` closes, surfaced fitness gaps, tracked close quality snapshot, added built-in `--smoke-dir` probe to `browser-evidence-preflight.mjs`, treated unexecuted browser reports as unobserved, raised Antigravity `guard-gate-strength` budget to 30 s, ignored untracked `node_modules` in Stage-0 footprint, included slice ID in host commits, and added Windows Antigravity dual-brain transcript discovery.
  - **C90 (`8b1cd2ea6`):** added line-shift-resilient `contentFingerprint` matching to security-triage receipts, closed outside-root `cp` and recursive `ls` bypasses, auto-waited for sibling Codex `SubagentStart` claim (`CODEX-SUBAGENT-UNBOUND`), surfaced close-quality-snapshot/browser report/open gaps in audit bundle index, refused bare `node --test`, seeded `node_modules`/`dist` in greenfield `.gitignore`, forbade runner advisor in Critic, and counted GG-21/GIT-03 denials in the usage ledger.
  - **C91 (`a5f7a1c32`):** added system-Chromium fallback, atomic Critic addendum commits, merged `deliveryTip` push-proof matching + `run-audit-manifest` phase timings, fresh post-close quality snapshots, honest 0-edge multi-module checks, governance-lane Class-1 exemption, omitted `gates.push.approval` fail-closed default for merged-feature pushes, `process.execPath` in `push-prepare`, `.claude/launch.json` allowlist, and `./`-prefixed in-root Globs.
  - **C92 (`e2f18d8a0`):** added compact `sign --request` CLI alias + single-line non-eval renderer (`e182725ba`), disjoint-scope parallel wave queue + `prepare-wave` CLI for Codex dispatches (`275416e37`), 1-page auditor summary in bundle README + close checklist + start-screen restore prompt (`69362ce03`), streamlined first-round onboarding defaults + quiet unborn bootstrap (`c13ea212a`), bundled Critic lineage+export+evidence commits (`7dc3bcf6b`/`ea26e4f3d`), `telemetry/costs.md` portable seed, disallowing built-in runner Advisor in Critic agents, recursive outside-root `cp` / session-copy blocking (`0f9c7f5b5`), safe single-segment glob operands for `wc`/`stat`, `audit-bundle.mjs` compaction within 1,000-line bound, and Node 26 / Semgrep parse / critic lineage / copy-guard / skill-size / pinned-test fixes (`e0faa925d`..`7725b8da7`).
- **C81–C87 summary (`971707c06`..`2244cd37a`):**
  - **C87 (`2244cd37a`):** closed 8-key `mini-direct-build` Critic binding, `repositoryMode` promotion exemption, SBOM rollback preservation, Windows owner-route self-heal chaining, compact ready preflight (~15.9 → ~11.0 KB), pending signature TTL, Codex child token aggregation, atomic `slice-queue.mjs wave-check`, Antigravity `browser-verifier` confinement, WSL `wsl.exe -d <distro> --` `poNow` rendering, and `critic-dispatch-preflight.mjs` import-closure repair.
  - **C81–C86 (`971707c06`..`d419f49ea`):** slim `mini` profile single-turn Ed25519 design approval + greenfield Critic-skip & push carry-forward; ADR-draft binding in design approval; `.claude` write allowlist; live Critic verdict JSON schema hook validation; `audit-proof-followup`; web-UI `browser-verifier` close requirement; `plan-verifier` `maxTurns` `15 → 35`; withheld split Critic rejection; chained shared-global write detection; verbatim threat-model risk acceptances; `model-role-bootstrap.mjs --non-interactive` + PTY guard; Agy override dedup + `--preview-prd`.
- **C72–C80 summary (`3bbc403cb`..`43b0f6d38`):** 3-OS CI GREEN (`47700666769`, Ubuntu/macOS/Windows 12/12); slim `mini` profile & global `runner-uninstall.mjs` (C80); macOS Homebrew OpenSSL 3 & Critic split/delta `-68%` tokens / `3.3×` speedup (C78–C79); [ADR-0128](adr/0128-candidate-77-elevated-windows-owner-ceremony-and-efficiency-decisions.md) (E1–E4, Windows elevated `BUILTIN\Administrators` owner, briefing/preflight compaction, retired `proof-wait`, 3 h signature window); C72/C76/C77 plans ([C72 ledger](../specs/sprint-alfred-epic/plans/c72/decision-ledger.md), [C76 intake](../specs/sprint-alfred-epic/plans/c76/intake.md), [C77 build plan](../specs/sprint-alfred-epic/plans/c77/build-plan.md)).
- **0.7.0 release-readiness audit on C92 (`e2f18d8a0`, 2026-12-11, Node `v26.15.0`):**
  - **GREEN today (zero pre-Full-Verify blockers):** `security-scan.mjs --root . --remote upstream` **CLEAN (`exit 0`, 0 findings; `gitleaks`, `semgrep`, `license-check` PASS; `osv-scanner`/`trivy` N/A; non-blocking warning: 16 Semgrep partial-parse files — 9 archived snapshots, 5 tests, 2 sources)**, `check-close-security-completeness` **ADMITTED**, `check-required-evidence-not-ignored` **GREEN (`ok: true`, D106 renewed to `2027-01-31`)**, `post-sitting-checks` **10/10** (`suite-registration` 1327/0, `case-completion` 397, `capability-inventory`, `observation-governance` 328, `reader-inputs`, `backlog-state`, `architecture-boundary` 0 findings, `doc-contracts-test` 81/81, `consumer-safe-paths-test` 9/9, `doc-contracts` 4,380 md files), `arch-release-numbers` **0/0** (0 over-bound files, 0 upward edges, 10/10 modules), `validate-manifest`, `check-adr-consistency` (128/128 ADRs, 35 retained drafts), `check-spec-retention`, `check-github-actions-permissions`, `check-claude-md-lines` (56/200), `check-auth-gate-inventory-drift`, `check-error-register`, `check-critic-fail-closed`, `check-po-gate-authority`, `check-language-canon`, `generate-vendored-canon --check`, `check-private-identifiers` (`findings: []`).
  - **Pre-freeze verification completed:** all 4 `t7-release-070` partial findings (`#8`, `#16`, `#60`, `#74` from `course-decision-2026-11-27.md`) verified resolved on `HEAD`; 77-ADR reconciliation audit (`v0.6.3..HEAD`) verified clean against C69 R2A/R2B + C70–C92 delta (awaiting only final frozen candidate SHA).
  - **Remaining at final 0.7.0 freeze (sequence: [C65 handover §4](../specs/sprint-alfred-epic/plans/c65/pc-transfer-handover-claude-code-2026-11-23.md)):**
    - **T7 reader review:** run a **fresh single-round T7 reader course** on the frozen candidate (16 user-facing docs; `docsetSha256` snapshot verified clean on C92) with no derived refresh afterwards.
    - **`docs/doc-reconciliation.md`:** commit the verified 77-ADR reconciliation record once on top of the final frozen candidate commit.
    - **SemVer `0.7.0` freeze**, finalize `CHANGELOG.md` `[0.7.0]` date & `docs/whats-new-0.7.0.md` / release notes, candidate-bound **Full Verify** (`harness/scripts/verify.mjs`) + **CLEAN Security Scan**, **Critic / ADR-0110 disposition**, **GS-16/GS-17 close acknowledgement**, **signed PO acceptance**, and **promotion/tag `v0.7.0`**.
    - Pending PO window: compact WSL `ext4.vhdx` (`wsl --shutdown` + `Optimize-VHD`) to reclaim ~55 GB freed on 2026-12-11.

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
