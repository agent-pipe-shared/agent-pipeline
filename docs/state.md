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

**START HERE (any runner): Candidate 65 (`198264f35`, verified `b7ff07ea1`) on `feat/sprint-alfred` (supersedes Candidates 43–64); for PC transfer to Claude Code see [PC transfer handover (2026-11-23)](../specs/sprint-alfred-epic/plans/c65/pc-transfer-handover-claude-code-2026-11-23.md); see also [Candidate 37 review-quality & delta-parallelism plan](../specs/sprint-alfred-epic/plans/c37/review-quality-and-parallelism-plan-2026-11-22.md), [handover after candidate 36](../specs/sprint-alfred-epic/plans/c36/handover-candidate36-2026-11-22.md), and the [pre-release backlog closure inventory](../specs/sprint-alfred-epic/plans/c37/backlog-alfred-closure-inventory-2026-11-22.md).** All Sprint Alfred backlog items are closed (`0` open `sprint: alfred` items; `check-backlog-state.mjs` Exit 0). Candidates 34–50 established Full Verify (`1,239/1,239` GREEN on `641406dfe`), security scan CLEAN (`2e628e60b`), C45–C50 greenfield fixes (`NEVER_LIFTABLE_KERNEL_PATHS` C37 closure, `SCF-RANGE-ALREADY-ADMITTED` deadlock fix). **C51 (`c87501b25`, Wave 1)** added CycloneDX/SPDX SBOM coverage to `audit-pack.mjs`, `restoreAction` to `po-authority-decision-apply`, `GIT_CEILING_DIRECTORIES` + checkout tripwire to `full-verify.mjs`, K-13 follow-up epic docs in `docs/usage.md`, and read idioms in `dispatch-briefing-build.mjs`. **C52 (`71e515ada`, Wave 2)** added Windows ACL assess-before-harden, narrow `scratch-sweep.mjs --remove`, `dispatch-checks-not-in-verify` close notice, and [ADR-0117](adr/0117-po-trust-anchor-rotation.md) `po-human-approval.mjs rotate-trust-anchor`. **C53 (`0672f87a5`)** added the 3-OS GitHub Actions smoke workflow (`.github/workflows/cross-platform-smoke.yml`, `ubuntu-latest` / `windows-latest` / `macos-latest`). **C54 (`a429b5c5f`)** resolved the dated spec-folder `result.md` split (`CLOSE-AUDIT-RESULT`) at bootstrap and close. **C55 (`9eefac5d0`)** incorporated all Round-9 cross-runner findings (Claude Code, Codex, Antigravity Desktop Windows) and live consumer hotfixes: 4 stale `guard-lifecycle-ready.test.mjs` pins fixed, `.gemini/antigravity/` + quoted/PowerShell `usage-ledger.mjs` read admission (`AGY-NATIVE-BRAIN-WRITE`), bounded `capture-evidence` timeout (`180s` default / `--timeout`), automatic discard of consumed untracked `project/resume-hint.json` before `verify-candidate`, auto-inferred `runner: "antigravity"` for Antigravity native aliases in `dispatch-briefing.mjs`, V4 neutral `project/pipeline.yaml` support in `critic-required-guardrails.mjs` & `critic-packet-governance.mjs` (`CDP-MANIFEST`), `write-cleanup-receipt` & `finish-feature` auto-retry on `cleanup-complete` (`uncertain`) (`CLOSE-CLEANUP-PHASE`), soft modular slicing/parallel-wave guidance across all 3 runners, ADR hygiene in draft/readiness/close (`no-project-adrs-recorded`), and synced `templates/prompts/critic-review.md`. **C56 (`7868ac75b`)** completed a systemic Windows private-directory ACL hardening sweep across Critic, Verify, and State paths (`repairOwnedWindowsPrivateDirectory`, `controlRootFor`, `critic-generic-batch` `transaction.lock`/self-heal/diagnostics/directory-fsync codes, `ensureBootstrapPrivateDirectory`, `ensureCaseMigrationDirectory`, `verify-evidence-producer` `mkdirPrivate`, and `critic-packet-release` `releasedDir`). **C57 (`aafc4db7b`)** scoped profile selection per feature after `close-feature`, fixed single-ceremony `po-authority-acknowledge --profile` on fresh unacknowledged PRDs, and surfaced bounded error causes on all remaining bare `CGB-PHYSICAL` throw sites. **C58 (`cc5d8375c`)** set `GIT_LFS_SKIP_SMUDGE: "1"`, raised default Git timeouts (`60s`/`120s`/`30s`), enabled repo-local `core.longpaths=true` on `win32` inside disposable Critic checkouts, and added orphan `<packetId>` cleanup on pre-publication failure. **C59 (`0a23b3633`..`20d4af28e`)** resolved cross-version reinstall after `project-uninstall` (V3 `pipeline.user.yaml` upgrade, missing new runner targets, governance re-enrollment, preflight `plan-reinstall` `nextAction`) and Ed25519 signature approval for follow-up `mini`-profile features (`pipeline.mini-plan-approval-request.v1`). **C60 (`c3fc3f546`..`8ba681292`)** completed end-to-end follow-up `mini`-profile lifecycle support on materialized signature repos (Antigravity PO-gate allowlist `--mini-plan-approval-request`, signed `mini` recognition in `signedDesignApprovalOf`, intact closed-predecessor materialization inheritance in `inspectArchitectureDesign`, unified `.github/` + dynamic planning-surface extraction across `architecture-entry-readiness.mjs` and `guard/entry-gates.mjs`, and `registerFeaturePackage` + `--add-*` support for approved `mini` `v8` features via immutable `mini-plan-approval-<sha>.json`), added shallow uncompressed Critic checkouts (`--depth=1`, `pack.compression=0`, `pack.window=0` via `file://` URL) for large binary repos in `critic-packet-preflight.mjs`, and cleaned up all 14 red C58 Full Verify suites. **C61 (`ae85d3d3d`)** broke the Catch-22 between pre-commit GS-1 (`pipeline.user.yaml`) and `po-human-approval.mjs sign-intent` (`PO-SIGN-APPROVAL-MODE-UNCOMMITTED`) by exempting only verified indexed GS-1 HGO overrides whose `eligiblePaths` include `pipeline.user.yaml` (`isPipelineUserYamlOverrideIntent`) while keeping all other uncommitted-mode signing refused before prompt/spawn. **C62 (`143d9e2c6`)** added automatic disk-hygiene cleanup for Antigravity subagent worktrees and temporary clones: mandatory post-integration `manage_subagents(Action: "kill")` + clone-hygiene guidance in `antigravity-native-dispatch.md`, `prepare-dispatch.mjs`, and `agy-native-integrate.mjs`; automatic >24h clean Antigravity subagent worktree retirement in `runBootstrapWorktreeSweep` (`lib/session-cleanup-recovery.mjs`); `--agy-worktrees <hours>` / `--keep-conversation <id>` in `scripts/clean-test-leftovers.mjs`; `sweepRepoScratch` in `scripts/clean-repo-scratch.mjs`; green throwaway clone auto-removal + automatic >24h scratch/worktree sweep in `scripts/full-verify.mjs`; and default ephemeral worker clone/home removal in `scripts/run-parallel.mjs` (`--keep-clones` opt-out). **C63 (`69a5e5ef6`)** resolved WSL2 VM reboot `stat.dev` drift in onboarding intake scope resolution by hashing only reboot-stable `{ path, ino }` in `resolveOnboardingIntakeScope` (`lib/codex-onboarding-runtime.mjs`) and adding a fail-closed prior-scope read fallback over mode-`0700` non-symlink `<legacy>/scopes/<sha256>` directories in `resolveIntakeCheckpointPaths` (`lib/onboarding-continuity-c34-7.mjs`, `INTAKE-CHECKPOINT-AMBIGUOUS` on >1 matches), scoped `intakeProfile !== initial.intakeProfile` in `inspectSelectedPlanProfile` (`scripts/pipeline-state-c34-5.mjs`) to `!hasClosedFeature`, and sorted blocking findings ahead of legacy/advisory notices before `.slice(0, 6)` in `composeArchitectureDecisionContinuity` (`lib/architecture-decision-continuity.mjs`). **C64 (`2a20cdad3`)** populated `eligiblePaths` in `eligibility()` (`lib/human-guard-override-c34-3-core.mjs`) from validated `toolInput.pipelineCommitScope.protectedPaths` on `git commit` requests carrying `pipeline.pre-commit-protected-scope.v1` (fail-closed on hard-/cross-boundary paths, keeping `commandClass: "git-commit"`), completing the C61 pre-commit GS-1 `sign-intent` exemption (live-verified on Windows reinstall commit). **C65 (`198264f35`)** cleared the final 2 red suites from the `1,237 / 1,239` C64 Full Verify (`runner-capabilities.json` row 11 synced with compact `happy-path.md`, G20-45 signature-mode `present-plan` fixture in `plan-submission-must-not-require-separate-po-approval.test.mjs`) and added case-insensitive root project-name comparison on `win32`/`darwin` in `lib/project-calibration-identity.mjs` (keeping genuine aliases and `linux` casing refused with `PCI-ALIAS-REFUSED`). Verified on `b7ff07ea1`: clean candidate Full Verify **`1,239 / 1,239` GREEN (`exit 0`, `2,270 s`, `0` red, `0` leaked fixtures, auto-cleaned)**, `security-scan.mjs --root . --remote origin` **CLEAN (`exit 0`, `0` findings)**, `post-sitting-checks.mjs` **`10 / 10` GREEN**, `arch-release-numbers.mjs` **`0 / 0`**, `check-private-identifiers.mjs` **`ok: true`**, `validate-manifest.mjs` valid, and all `close.pre` ritual checks (`check-claude-md-lines` `56/200`, `check-spec-retention`, `check-close-security-completeness`) GREEN. Remaining for final `0.7.0` release qualification (to continue in Claude Code on the target PC per [PC transfer handover](../specs/sprint-alfred-epic/plans/c65/pc-transfer-handover-claude-code-2026-11-23.md)): `T7` fresh two-stage reader review (`record.json`), SemVer `0.7.0` manifest freeze (replacing dev stamp `0.7.0+claude.20261123130819.9fc580a`), final candidate-bound Full Verify & Security Scan, Critic / `ADR-0110` disposition, `GS-16/GS-17` close ack, and signed PO acceptance & promotion. Matrix: [delivery-status-current](../specs/sprint-alfred-epic/evidence/delivery-status-current.md).

**C67 held chain (2026-11-27, Claude Code on the WSL PC; START HERE): next local test candidate, awaits the PO apply.**
- **Chain and rehearsal:** `specs/sprint-alfred-epic/evidence/held-patches/c67-chain/po-apply-0.7-candidate67.sh`, 20 commits on `390c4f822` (C66x as applied and installed).
  - The rehearsal on `e77a973bb` exited 0; suite registration is complete (1237), the case-completion registry is valid (393), and the derived files are refreshed in one follow-up commit.
  - All 28 changed suites are green, and their case-completion policy is accepted on the integrated clone.
  - Measured on the applied rehearsal tree:
    - The kernel closure (GMWKC01) shows exactly its 3 base violations. TN1B alone had raised it to 6, and TN1E restores the base.
    - `post-sitting-checks` passes 9 of 10. The red row, `consumer-safe-paths-test`, is pre-existing: it is equally red on the base, where `scripts/prepare-dispatch.mjs` names `harness/`.
    - The architecture boundary check passes with 0 violations (max file 1000 lines).
- **Contents:**
  - TS2: the signing sentence is repeated as the turn's final text, and a hook shows a pending signature's poNow. This addresses the PO finding of 2026-11-27 that signing output is swallowed in Claude. It is proven by unit cases only; whether the finding is gone is confirmed only after apply and install, in a live Claude signing step.
  - TI2: proof-wait lists the other open PO decisions, and `register --commit` gives the running-Goldfish notice.
  - TN2, TN1B and TN1E: settled registry members and records retire; the native terminal routes (cancel `--started`, take-over, recover apply) retire their own member in the same call. Covers T37/T31.
    - TN1E moves the cancel route's retire out of the kernel file into its two CLI callers.
    - Codex shares the code path but has no own fixture; the Antigravity leg is not built (TN1C).
  - TO1 and TO1W: the estimate floor and the start budget count the targeted checks. TO2 adds pins only: a continued child's later stops are finalized, so the briefed drop was refuted. TO3: a still-waiting answer names the latest recorded stop. Covers T38.
  - TC2 and TC2W: declared generated paths (ADR-0124).
  - TD: the close lists what is still unproven.
  - TJ3: the push log keeps the provenance of a carry.
  - T27: a dependency-ready hand-out.
  - TF1C: the partial-round flag.
  - TB2: the external-proof cause.
  - TF2W: the design signature carries the fallback acknowledgement.
  - T35: a read-only web-fetch carrier.
  - DPS: `guard-devplan-policy.mjs` split below its line bound, with the new kernel file named in the threat model.
  - Each slice's held patch and notes are in `specs/sprint-alfred-epic/evidence/held-patches/c67-*`.
- **Not built, each with a cause:**
  - TA2B: the Codex rules need the machine-local plugin root.
  - TN1C: the Antigravity terminal routes. The `agy-family-dispatch` reconcile admits a member release only from a terminal-observed journal row, which only the owning session writes (`AGY-AUTHORITY-CAS`, measured by probe).
  - TF3C, T14, T20 and T32: open PO decisions.
- **Pre-existing red, both measured equal on the base:**
  - GMWKC01: kernel closure, 3 violations.
  - `check-consumer-safe-paths.test.mjs`: AC-11, `prepare-dispatch.mjs` names `harness/`.
- **Not run:** Full Verify (ask the PO first), Critic (suspended per PO 2026-11-16), PO apply, stamp, install, PO acceptance.
- **Open PO decisions:**
  1. TA2 rules placement: (a) user-layer rules written by the Codex host-postinstall step, recommended; (b) git-ignored project file; (c) defer.
  2. T35 is IN the chain (step `14-b2f481986`): accept the exact-name admission as Explore-equivalent; or require a distinguishing signal (`.claude/agents`); or drop it, which means removing that patch and re-exporting before the apply.
  3. TF3C: options a, b or c.
  4. T14: define it or drop it.
  5. T32: already in HEAD; drop it.
  6. T20: a durable testFirstBriefed marker, in C68.
  7. Full Verify on the applied C67: yes or no.
  8. TN1C:
     - (a) an owner-less "cancelled as started" journal advance, which needs an ADR (C68);
     - (b) for now the member stays armed until the heal's whole-registry move-aside, recommended;
     - (c) land through the owner recover only.

**C66x intermediate candidate (2026-11-26, Claude Code on the WSL laptop):** [handover](../specs/sprint-alfred-epic/plans/c66/pc-transfer-handover-agy-2026-11-26.md).
- **Chain and rehearsal:** `specs/sprint-alfred-epic/evidence/held-patches/c66x-chain/po-apply-0.7-candidate66x.sh`, 44 commits on plugin base `1fe3aa636`. The rehearsal on `fbf4a34a0` exited 0; suite registration is complete (1237) and the case-completion registry is valid (393).
- **Contents:** the c66b follow-up, the first C66 integration (WP-1..WP-12, M1, G1B/G1B2, CT, F23, CM, DR, CD1, CD3), ADR-0118..ADR-0125 and the toil slices TK, TA1, TB, TH, FFS, TC1/TC1B, TL, TM, TM2, TG/TG2, TE1/TE2, TF1/TF1B, TJ2, TF2, TI and TF3B.
- **Decisions recorded with it:**
  - ADR-0120..ADR-0125: partial Critic round, readiness ends after a pass, Verify reuse including the product-set-identical follower, fallback acknowledgement on the design signature, declared generated output, Codex read-only rules
  - T16: the Goldfish start budget follows the package estimate
  - T34b PO tile: wait instead of refuse; the registry lock stays the source mutex
  - the optional calibration key `productPaths`, which declares the product set for Verify reuse
- **Not run:** Full Verify (after install), Critic (suspended per PO 2026-11-16), PO acceptance.
- **Open C66 scope:** package TN first (terminal routes release the registry member; T37/T31), then TO (test budget, T38), TA2B, TF1C, TJ3, TB2, TF2W, TI2, TF3C, TD, TC2 and the rest of `specs/sprint-alfred-epic/plans/c66-toil-sweep.md`.

**C66 (held chain, 2026-11-25, Claude Code on the WSL laptop):** `specs/sprint-alfred-epic/evidence/held-patches/c66-chain/po-apply-0.7-candidate66.sh` (exported `f8e2e3931`, rehearsed exit 0 with green registration and case-completion checks) awaits the PO apply: C66-SIGNONCE drops the typed `approve` wherever a passphrase-protected key signs next (`authorize-critical`, `approve`, `approve-critical`, signed rotation; the passphrase is the one human act), C66-LOCALTIME shows the signing-card expiry in local time first (zone and offset) before the unchanged UTC and stored value. Clone evidence: `po-human-approval` 250/250, card 37/37, round-trip 45/45, 25 further affected suites green, `post-sitting-checks` 10/10; Critic not run (suspended per PO 2026-11-16), Full Verify not run (after install). PO greenfield findings from the parallel runs flow into C66 as well. Disk finding on this machine: `scripts/disk-footprint.mjs` (`959596892`) measured the WSL `ext4.vhdx` on C: at 382 GB with ~171 GB used inside; Pipeline leftovers inside WSL are repo `scratch/` clones 93.65 GB (`clean-repo-scratch.mjs plan`), `~/.ptp` worker homes 10 GB (no sweeper exists yet), old Verify homes/clones and agy worktrees 2.5 GB; D: is full from non-Pipeline data (Pipeline < 1 GB there). Which `_archive` folders the PO means is still to be confirmed (the WSL and D: candidates measured empty; the Windows walks were partial). **Update 2026-11-25:** the PO applied the chain (`6ddd3053e`..`f07ff2a4f`); stamp, install and Full Verify are still open. On PO go the cleanup ran: `clean-repo-scratch.mjs apply` removed 127 entries (93.65 GB), `clean-test-leftovers.mjs --verify-homes 1 --agy-worktrees 24 --apply` 21 entries (2.54 GB). The `~/.ptp` sweeper is built (`94e97a254`: `--ptp-homes <hours>`, automatic in `run-parallel.mjs` at start and `full-verify.mjs` at the end, 24 h) and removed 32 stale folders (8.41 GB). WSL root use went from ~171 GB to 53 GB; C: gets the space back only after the vhdx is compacted (`wsl --shutdown`, in a window the PO picks later). The stable Node at `/usr/bin/node` (v24) is installed; the preflight's node-sandbox probe now reads `ready`. **T7 reader review (2026-11-25):** PO decision recorded in `specs/sprint-alfred-epic/evidence/reader-review/course-decision-2026-11-25.md` (the 2026-10-23 course closes as historical; new course `t7-release-070`, round one complete on `38bf672a1`, round two on the frozen 0.7.0 candidate with no derived refresh after it). Held follow-up chain in build clone `scratch/clones/c66b` (not yet exported): `fddab79f9` lists the 2026-10-23 reports as historical in `doc-reader-terminal-binding.mjs` (pin test 21/21, harness 9/9), `43186a1dd` makes `prepare-dispatch reader-review` bind the source checker despite archived copies and refuse an unknown candidate (50/50). Greenfield time forensics (interim, runs unfinished) in `scratch/gf-forensics-20261125/interim-synthesis.md`. **Update 2026-11-25 evening:** reader round `20261125a` published (`85992e6ff`, `e24ce5c7e`, digests `5db850d96`); PO tiles: `main` = alpha via the draft three-channel ADR (to be accepted as ADR-0118 superseding ADR-0078 in the held C66 chain, because its governance row needs the protected reader-input mirror), the consumer push path as a section of `docs/usage.md`, findings 67/76 owner-accepted; Usage before Flow is the documentation owner's call. Correction batch 1 landed as five parallel Goldfish commits `af6a0c813` (usage), `2bd9bb2e0` (flow), `ad551a122` (front door), `f760dda74` (SETUP), `6f78d650d` (reference pages); `check-doc-contracts` and `check-language-canon` pass, `install-agy` 33/33 under a private TMPDIR; finding 60 (generator-owned hook links) and the six phase-two declines (adjudicate) remain; working plan `scratch/c66/rr-disposition-plan.md`. Fable 5.2 time-sink analysis (PO exception MX-4) committed as `specs/sprint-alfred-epic/plans/c66-greenfield-timesinks-plan.md` with all eight PO answers (`6e7c3fbef`): twelve work packages for C66, Full Verify never bounded by the new check timeout. Next: the three 070_10 greenfield reports (watched), verified against code and decisions, merge into the C66 fix round.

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
