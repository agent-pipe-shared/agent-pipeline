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

**START HERE (any runner): Candidate 63 (`69a5e5ef6`) on `feat/sprint-alfred` (supersedes Candidates 43–62); see also [Candidate 37 review-quality & delta-parallelism plan](../specs/sprint-alfred-epic/plans/c37/review-quality-and-parallelism-plan-2026-11-22.md), [handover after candidate 36](../specs/sprint-alfred-epic/plans/c36/handover-candidate36-2026-11-22.md), and the [pre-release backlog closure inventory](../specs/sprint-alfred-epic/plans/c37/backlog-alfred-closure-inventory-2026-11-22.md).** All Sprint Alfred backlog items are closed (`0` open `sprint: alfred` items; `check-backlog-state.mjs` Exit 0). Candidates 34–50 established Full Verify (`1,239/1,239` GREEN on `641406dfe`), security scan CLEAN (`2e628e60b`), C45–C50 greenfield fixes (`NEVER_LIFTABLE_KERNEL_PATHS` C37 closure, `SCF-RANGE-ALREADY-ADMITTED` deadlock fix). **C51 (`c87501b25`, Wave 1)** added CycloneDX/SPDX SBOM coverage to `audit-pack.mjs`, `restoreAction` to `po-authority-decision-apply`, `GIT_CEILING_DIRECTORIES` + checkout tripwire to `full-verify.mjs`, K-13 follow-up epic docs in `docs/usage.md`, and read idioms in `dispatch-briefing-build.mjs`. **C52 (`71e515ada`, Wave 2)** added Windows ACL assess-before-harden, narrow `scratch-sweep.mjs --remove`, `dispatch-checks-not-in-verify` close notice, and [ADR-0117](adr/0117-po-trust-anchor-rotation.md) `po-human-approval.mjs rotate-trust-anchor`. **C53 (`0672f87a5`)** added the 3-OS GitHub Actions smoke workflow (`.github/workflows/cross-platform-smoke.yml`, `ubuntu-latest` / `windows-latest` / `macos-latest`). **C54 (`a429b5c5f`)** resolved the dated spec-folder `result.md` split (`CLOSE-AUDIT-RESULT`) at bootstrap and close. **C55 (`9eefac5d0`)** incorporated all Round-9 cross-runner findings (Claude Code, Codex, Antigravity Desktop Windows) and live consumer hotfixes: 4 stale `guard-lifecycle-ready.test.mjs` pins fixed, `.gemini/antigravity/` + quoted/PowerShell `usage-ledger.mjs` read admission (`AGY-NATIVE-BRAIN-WRITE`), bounded `capture-evidence` timeout (`180s` default / `--timeout`), automatic discard of consumed untracked `project/resume-hint.json` before `verify-candidate`, auto-inferred `runner: "antigravity"` for Antigravity native aliases in `dispatch-briefing.mjs`, V4 neutral `project/pipeline.yaml` support in `critic-required-guardrails.mjs` & `critic-packet-governance.mjs` (`CDP-MANIFEST`), `write-cleanup-receipt` & `finish-feature` auto-retry on `cleanup-complete` (`uncertain`) (`CLOSE-CLEANUP-PHASE`), soft modular slicing/parallel-wave guidance across all 3 runners, ADR hygiene in draft/readiness/close (`no-project-adrs-recorded`), and synced `templates/prompts/critic-review.md`. **C56 (`7868ac75b`)** completed a systemic Windows private-directory ACL hardening sweep across Critic, Verify, and State paths (`repairOwnedWindowsPrivateDirectory`, `controlRootFor`, `critic-generic-batch` `transaction.lock`/self-heal/diagnostics/directory-fsync codes, `ensureBootstrapPrivateDirectory`, `ensureCaseMigrationDirectory`, `verify-evidence-producer` `mkdirPrivate`, and `critic-packet-release` `releasedDir`). **C57 (`aafc4db7b`)** scoped profile selection per feature after `close-feature`, fixed single-ceremony `po-authority-acknowledge --profile` on fresh unacknowledged PRDs, and surfaced bounded error causes on all remaining bare `CGB-PHYSICAL` throw sites. **C58 (`cc5d8375c`)** set `GIT_LFS_SKIP_SMUDGE: "1"`, raised default Git timeouts (`60s`/`120s`/`30s`), enabled repo-local `core.longpaths=true` on `win32` inside disposable Critic checkouts, and added orphan `<packetId>` cleanup on pre-publication failure. **C59 (`0a23b3633`..`20d4af28e`)** resolved cross-version reinstall after `project-uninstall` (V3 `pipeline.user.yaml` upgrade, missing new runner targets, governance re-enrollment, preflight `plan-reinstall` `nextAction`) and Ed25519 signature approval for follow-up `mini`-profile features (`pipeline.mini-plan-approval-request.v1`). **C60 (`c3fc3f546`..`8ba681292`)** completed end-to-end follow-up `mini`-profile lifecycle support on materialized signature repos (Antigravity PO-gate allowlist `--mini-plan-approval-request`, signed `mini` recognition in `signedDesignApprovalOf`, intact closed-predecessor materialization inheritance in `inspectArchitectureDesign`, unified `.github/` + dynamic planning-surface extraction across `architecture-entry-readiness.mjs` and `guard/entry-gates.mjs`, and `registerFeaturePackage` + `--add-*` support for approved `mini` `v8` features via immutable `mini-plan-approval-<sha>.json`), added shallow uncompressed Critic checkouts (`--depth=1`, `pack.compression=0`, `pack.window=0` via `file://` URL) for large binary repos in `critic-packet-preflight.mjs`, and cleaned up all 14 red C58 Full Verify suites. **C61 (`ae85d3d3d`)** broke the Catch-22 between pre-commit GS-1 (`pipeline.user.yaml`) and `po-human-approval.mjs sign-intent` (`PO-SIGN-APPROVAL-MODE-UNCOMMITTED`) by exempting only verified indexed GS-1 HGO overrides whose `eligiblePaths` include `pipeline.user.yaml` (`isPipelineUserYamlOverrideIntent`) while keeping all other uncommitted-mode signing refused before prompt/spawn. **C62 (`143d9e2c6`)** added automatic disk-hygiene cleanup for Antigravity subagent worktrees and temporary clones: mandatory post-integration `manage_subagents(Action: "kill")` + clone-hygiene guidance in `antigravity-native-dispatch.md`, `prepare-dispatch.mjs`, and `agy-native-integrate.mjs`; automatic >24h clean Antigravity subagent worktree retirement in `runBootstrapWorktreeSweep` (`lib/session-cleanup-recovery.mjs`); `--agy-worktrees <hours>` / `--keep-conversation <id>` in `scripts/clean-test-leftovers.mjs`; `sweepRepoScratch` in `scripts/clean-repo-scratch.mjs`; green throwaway clone auto-removal + automatic >24h scratch/worktree sweep in `scripts/full-verify.mjs`; and default ephemeral worker clone/home removal in `scripts/run-parallel.mjs` (`--keep-clones` opt-out). **C63 (`69a5e5ef6`)** resolved WSL2 VM reboot `stat.dev` drift in onboarding intake scope resolution by hashing only reboot-stable `{ path, ino }` in `resolveOnboardingIntakeScope` (`lib/codex-onboarding-runtime.mjs`) and adding a fail-closed prior-scope read fallback over mode-`0700` non-symlink `<legacy>/scopes/<sha256>` directories in `resolveIntakeCheckpointPaths` (`lib/onboarding-continuity-c34-7.mjs`, `INTAKE-CHECKPOINT-AMBIGUOUS` on >1 matches), scoped `intakeProfile !== initial.intakeProfile` in `inspectSelectedPlanProfile` (`scripts/pipeline-state-c34-5.mjs`) to `!hasClosedFeature`, and sorted blocking findings ahead of legacy/advisory notices before `.slice(0, 6)` in `composeArchitectureDecisionContinuity` (`lib/architecture-decision-continuity.mjs`). Verified `post-sitting-checks.mjs` **`10 / 10` GREEN** (`1,237` registered suites, `0 / 0` boundary exceptions, `0` non-test files > 1,000 lines, `0` upward edges, `0` unowned paths, `10 / 10` modules), `pipeline-state.test.mjs` **PASS**, `onboarding-continuity.test.mjs` **`333 / 333`**, `codex-onboarding-runtime.test.mjs` **`24 / 24`**, `architecture-decision-continuity.test.mjs` **`5 / 5`**, `enrollment-retirement-git-creation.test.mjs` **`10 / 10`**, `check-private-identifiers.mjs` **`ok: true`** (`0` findings). Remaining for final `0.7.0` release qualification: clean C63 Full Verify (`1,239 / 1,239` target), `T7` fresh two-stage reader review (`record.json`), SemVer `0.7.0` manifest freeze, final candidate-bound Full Verify & Security Scan, Critic / `ADR-0110` disposition, `GS-16/GS-17` close ack, and signed PO acceptance & promotion. Matrix: [delivery-status-current](../specs/sprint-alfred-epic/evidence/delivery-status-current.md).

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
