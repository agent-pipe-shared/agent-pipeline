# ADR-Index — Agent-Pipeline

> _A German version follows below · Eine deutsche Fassung folgt weiter unten._

**In brief (English):** This directory holds the project's Architecture Decision Records, which formalize the canonical decision register (E1–E25) plus the DoD-mandated decisions from the Checkpoint-1 conditions — the register wins on conflict. Each ADR is an English-primary decision record (context, decision, consequences, discarded alternatives, follow-up) with a full German reference translation below a skip marker; entries are numbered sequentially (`NNNN-<slug>.md`) and listed in the table below, and an ADR is never rewritten but superseded by a new one.

> Agent-Pipeline v0.1.0-draft · Sprint 1 (PAINKILLER) · as of 2026-07-06

The candidate ADR-1…9 correspond to 0001…0009; the "ADR-10/ADR-11" required by condition A6 are 0010/0011. **E16/E17 have NO ADRs of their own** — they are revision sections in [0006](0006-model-effort-policy.md) and [0011](0011-language-policy.md) respectively (never-rewrite convention: a revision instead of a new ADR, because they surgically amend existing E6/A6 decisions without opening any new subject matter).

> **Model names in ADRs are historical.** Concrete model mentions in the ADRs reflect the standard defaults of the original author team (2026) at the respective decision point — they are part of the historical record and are not retroactively genericized. Configure your own models in `pipeline.user.yaml`.

| No. | Title | Status | Date |
|---|---|---|---|
| [0001](0001-distribution-plugin-marketplace.md) | Distribution of the operating model as plugin/marketplace (E1) | accepted | 2026-07-03 |
| [0002](0002-versioning-sha-then-semver.md) | Versioning strategy — SHA phase, then SemVer (E2) | accepted; Amended 2026-11-28 | 2026-07-03 |
| [0003](0003-role-implementation-subagents.md) | Role implementation — Goldfish subagent, Critic read-only + `--bare` tier (E3) | accepted | 2026-07-03 |
| [0004](0004-spec-rigor-tiers-ears.md) | Spec rigor in three tiers + EARS acceptance criteria (E4) | accepted | 2026-07-03 |
| [0005](0005-quality-gates-dod.md) | Quality-gate chain and two-part DoD (E5) | accepted; Amended 2026-11-28 | 2026-07-03 |
| [0006](0006-model-effort-policy.md) | Model and effort policy per role (E6) | accepted; Amended 2026-11-28 | 2026-07-03 |
| [0007](0007-workflows-ultracode-opt-in.md) | Dynamic workflows/Ultracode as task opt-in (E7, A2) | accepted | 2026-07-03 |
| [0008](0008-permissions-worktree-policy.md) | Permission and worktree policy per project (E8, A4) | accepted | 2026-07-03 |
| [0009](0009-session-hygiene-lifecycle.md) | Session hygiene and session lifecycle (E9) | accepted; Amended 2026-11-28 | 2026-07-03 |
| [0010](0010-session-bootstrap.md) | Session bootstrap mechanism (A5/A6) | accepted | 2026-07-03 |
| [0011](0011-language-policy.md) | Language policy for the Public Core and private overlays (A6) | accepted | 2026-07-03 |
| [0012](0012-handover-canonicalization.md) | Handover baton — canonicalization of the handover source (E10, A9) | accepted | 2026-07-03 |
| [0013](0013-git-guard-union.md) | git-guard as central union + project deny-config (E11) | accepted | 2026-07-03 |
| [0014](0014-critic-contract.md) | Critic contract (E12, A10) | accepted | 2026-07-03 |
| [0015](0015-self-application.md) | Self-application of the pipeline to the pipeline repo (E13) | accepted; Amended 2026-11-28 | 2026-07-03 |
| [0016](0016-git-hosting-github.md) | Git hosting — staying with GitHub (E14) | accepted; Amended 2026-11-28 (re-review dropped) | 2026-07-06 |
| [0017](0017-push-policy-standing-approval.md) | Push policy — standing approval for `main` push (E15) | superseded for this repo by the 2026-08-06 PO decision (see 0055/0056) | 2026-07-06 |
| [0018](0018-retro-process-elephant-authored.md) | Retro-process revision — Elephant authors the close retro itself (E18) | accepted | 2026-07-06 |
| [0019](0019-project-scoping-one-repo-one-elephant.md) | Project boundary — one repo, one Elephant at a time (E19) | accepted | 2026-07-06 |
| [0020](0020-el01-enforcement-goldfish-duty.md) | EL-01 enforcement — implementation only as a briefed Goldfish dispatch (E20) | accepted; Amended 2026-11-28 | 2026-07-06 |
| [0021](0021-prd-po-gate.md) | PRD/PO gate before the first implementation dispatch (E21) | provisional | 2026-07-06 |
| [0022](0022-light-profile-xhigh-default.md) | Light dispatch profile + Goldfish `xhigh` default (E22) | accepted | 2026-07-06 |
| [0023](0023-elephant-context-diet.md) | Elephant context diet & latency measure bundle (E23) | accepted; Amended 2026-11-28 | 2026-07-06 |
| [0024](0024-critic-staffing-data-based.md) | Critic tiering — data-based revision of the E12/E6 staffing (E24) | accepted; Amended 2026-11-28 | 2026-07-06 |
| [0025](0025-haiku-research-fetcher.md) | Haiku research fetcher — rescope of MP-03 (E25) | accepted; Amended 2026-11-28 | 2026-07-06 |
| [0026](0026-role-split-elephant-goldfish-critic.md) | Role cut Elephant/Goldfish/Critic — formalization + `plan-verifier` | accepted; Amended 2026-11-28 | 2026-07-07 |
| [0027](0027-gate-philosophy.md) | Gate philosophy — exactly 2 blocking human gates, QG-06 revision | accepted; Amended 2026-11-28 | 2026-07-07 |
| [0028](0028-manifest-approach.md) | Manifest approach — `.claude/pipeline.yaml` additive, in-house YAML parser | accepted; Amended 2026-11-28 | 2026-07-07 |
| [0029](0029-file-handoffs-status.md) | File handoffs & status — `pipeline-state.json`, evidence freshness instead of self-calculation | accepted; Amended 2026-11-28 | 2026-07-07 |
| [0030](0030-governance-layer.md) | Governance layer — advisory guidelines vs. enforcing policies | accepted | 2026-07-07 |
| [0031](0031-model-routing-manifest.md) | Model routing in the manifest — machine-readable projection (reference ADR-0006) | accepted | 2026-07-07 |
| [0032](0032-project-doc-structure.md) | Project documentation structure — release traceability, SBOM convention, living architecture document (GREENFIELD) | accepted | 2026-07-07 |
| [0033](0033-release-promotion-phase.md) | Release/Promotion phase — optional, adapter-based SDLC tail phase | accepted | 2026-07-11 |
| [0034](0034-deploy-precedence-central-vs-project.md) | Precedence — central deploy policy vs. project manifest, a new axis | accepted | 2026-07-11 |
| [0035](0035-codex-native-normal-critic.md) | Codex normal Critic through a native host boundary | accepted; Amended 2026-11-28 | 2026-07-15 |
| [0036](0036-runner-honest-profiles-v2.md) | Runner-honest profiles and usage contracts v2 | accepted; V2 registry superseded as activation authority by 0038; Amended 2026-11-28 | 2026-07-17 |
| [0037](0037-batman-bounded-assurance.md) | Batman bounded assurance, static Verify extension and typed delivery | accepted; Amended 2026-11-28 | 2026-07-18 |
| [0038](0038-runner-neutral-advisory-v3.md) | Runner-neutral advisory duty v3 | accepted route registry; session-trigger and mandatory-receipt semantics superseded by 0047 | 2026-07-19 |
| [0039](0039-hawkeye-lifecycle-boundaries.md) | Hawkeye lifecycle boundaries for session power and regulated documents | proposed | 2026-07-19 |
| [0040](0040-advisor-consent-and-readonly-bash.md) | Explicit advisor export consent and sandbox-bound Bash | accepted; partially superseded by 0041 and 0047 | 2026-07-19 |
| [0041](0041-po-authorized-codex-functional-equivalent.md) | PO-authorized Codex functional-equivalent gate pass | accepted transport; trigger governed by 0047 | 2026-07-20 |
| [0042](0042-global-observation-and-document-governance.md) | Global observation intake and document-lifecycle governance | accepted | 2026-07-20 |
| [0043](0043-post-go-live-sprint-model.md) | Post-go-live Sprint model and common-base branch rule | accepted; Amended 2026-11-28 (runner suffix only for two candidate runners) | 2026-07-22 |
| [0044](0044-control-execution-boundary.md) | Provider-neutral control/execution boundary | accepted | 2026-07-23 |
| [0045](0045-canonical-artifact-topology.md) | Canonical artifact topology | accepted | 2026-07-24 |
| [0046](0046-project-authority-layering.md) | Project authority layering | accepted | 2026-07-24 |
| [0047](0047-model-free-advisor-preflight-v2.md) | Model-free Advisor preflight and on-demand consultation v2 | accepted | 2026-07-29 |
| [0048](0048-local-goldfish-supervisor.md) | Local Goldfish supervisor | accepted | 2026-07-26 |
| [0049](0049-gitlab-ci-constrained-remote-executor-pilot.md) | GitLab CI constrained remote-executor pilot | accepted | 2026-07-27 |
| [0050](0050-candidate-bound-verify-run-journal.md) | Candidate-bound private Verify run journal | accepted; Amended 2026-11-28 | 2026-08-01 |
| [0051](0051-dual-runner-tri-platform-development-contract.md) | Dual-runner (Claude Code + Codex), tri-platform (Windows/macOS/Unix-WSL) development contract | accepted; its "support" clause clarified by 0057; Amended 2026-11-28 (Antigravity realized under 0067) | 2026-08-04 |
| [0052](0052-marketplace-identity-restoration-and-local-dev-separation.md) | Restore the published marketplace identity and give local development its own | accepted | 2026-08-06 |
| [0053](0053-setup-generator-authority-resolved-targets.md) | `setup.mjs` writes to the resolved project-authority tier, not a hardcoded legacy path | accepted (generator fix), partially deferred (stale-mirror removal) | 2026-08-06 |
| [0054](0054-arbitheon-authority-directory-and-precedence-chain.md) | `.arbitheon/` authority directory, three-tier precedence chain, configurable location | accepted (design + sequencing), implementation staged | 2026-08-06 |
| [0055](0055-critical-human-proof-waiver.md) | The Ed25519 human hard gate gets a sanctioned off-switch | accepted, refined by 0056 | 2026-08-06 |
| [0056](0056-push-approval-mode.md) | The push gate stays; how a human clears it becomes a configured mode | accepted; Amended 2026-11-28 | 2026-08-06 |
| [0057](0057-runner-platform-support-is-an-implementation-obligation.md) | Runner/platform support is an implementation obligation, not a per-cell evidence duty; **2026-08-07 addition (Decision 2a):** no runner may be a precondition for another — each must complete every supported flow alone | accepted; Amended 2026-11-28 | 2026-08-06 |
| [0058](0058-guard-maintenance-window.md) | Signed, time-boxed maintenance window lets the PO lift GS-6/TP-* with no in-session activation step | accepted | 2026-08-07 |
| [0059](0059-signed-human-guard-override.md) | Human Guard Override gains a signed admission path, usable in `signature` mode for everything else it already classifies | accepted | 2026-08-07 |
| [0060](0060-handover-placement-and-rotation.md) | Mid-task findings go into the handover because a fresh context is a Goldfish; durable rules go into ADRs; the handover gains a retention obligation whose mechanism is still open | accepted (placement) / open (rotation) | 2026-08-07 |
| [0061](0061-uniform-human-approval-ceremony.md) | The adversary is the agent, not the human: every human gate is the same three acts — copy one command, type approve, enter the PIN — whatever it authorizes, with the gate and the signature untouched | accepted (requirement) / open (mechanism); Amended 2026-11-28 | 2026-08-07 |
| [0070](0070-local-supervisor-state-authority.md) | Local supervisor state authority (renumbered from the 0047 numbering collision, then from the 0061 collision) | accepted | 2026-07-25 |
| [0062](0062-production-execution-and-selected-sandbox-launch.md) | Production execution and selected-sandbox launch extend ADR-0044's frozen boundary, within its own constraints | accepted | 2026-08-11 |
| [0063](0063-repository-directory-contract.md) | Repository directory contract — kinds, one home per kind, ignore anchoring, agent-facing surface, future check, consumer inheritance (lean, Nightwing-pending) | accepted (lean scope, deliberately incomplete); Amended 2026-11-28 | 2026-08-12 |
| [0072](0072-fork-disposition-approval-proof.md) | Fork disposition requires a PO approval proof, reusing push's signature/chat mode and `po-approval-proof.mjs` rather than a disposition-specific mechanism | accepted; Amended 2026-11-28 | 2026-08-10 |
| [0064](0064-release-preflight-consent-reuses-the-uniform-approval-ceremony.md) | Release-preflight consent is a fourth critical-action kind, not a fourth ceremony — reuses `po-human-approval.mjs authorize-critical` under ADR-0061 instead of inventing a new mechanism | accepted; Amended 2026-11-28 | 2026-08-17 |
| [0073](0073-handover-rotation-extraction-archive-hard-size-gate.md) | Handover rotation: extraction, archive, hard size gate (previously numbered ADR-0064 until 2026-08-27) | accepted; Amended 2026-11-28 | 2026-08-18 |
| [0065](0065-a-voided-gate-is-re-earned-from-declared-inputs.md) | A voided Verify gate is cheaply re-earned from per-suite declared inputs (finishing the existing `verify-resume.mjs` mechanism), not preserved by a coarser commit-diff envelope — Security and push approval stay whole-tree/whole-commit by design | accepted; Decisions 3 and 8 partially superseded by ADR-0081; Amended 2026-11-28 | 2026-08-17 |
| [0066](0066-handover-rotation-extraction-archive-hard-size-gate.md) | The handover rotates via extraction-then-archive (`docs/state-archive/`), gated by two independent triggers — block/feature-boundary rotation AND a hard size cap that fires even mid-sprint, closing ADR-0060 Decision 5 | accepted; Amended 2026-11-28 | 2026-08-17 |
| [0075](0075-publication-approval-time-signature-accepted-tradeoff.md) | Publication's approval-time-only Ed25519 signature check is an accepted, bounded tradeoff (no execution-time re-verification; previously numbered ADR-0066 until 2026-08-27) | accepted | 2026-08-19 |
| [0076](0076-global-chat-attributed-unattested-approval-mode.md) | Global human approval mode — `chat` is deliberately attributed but unattested; `signature` remains the only strong option | accepted | 2026-08-30 |
| [0077](0077-push-approvals-per-destination.md) | Push approvals are stored per `{remote, destination}`, not in a single overwritable slot; the reader resolves the keyed entry first and falls back to `lastApproved` | accepted; Amended 2026-11-28 (storage in a private approval store, byDestination not built; D2 reader built in C69) | 2026-09-01 |
| [0078](0078-distribution-channels-on-main.md) | `main` is the only published channel and the `stable` branch is retired; `alpha` names its own ref instead of resolving to `main`, `beta` is reserved and inactive, and a release tag must be reachable from `main` | superseded by 0118 | 2026-09-01 |
| [0079](0079-hook-bypass-is-never-agent-overridable.md) | Hook-bypass (`--no-verify` and its `GG-17`…`GG-20` variants) has no agent-side override route, following the `GIT-03` non-overridable precedent; a PO's own manual `--no-verify` push in their own terminal is a documented human exception outside the Pipeline's authority | accepted; Amended 2026-11-28 | 2026-09-01 |
| [0080](0080-parallel-dispatch-slicing-enforcement.md) | Machine-delivered default task-slicing into parallel dispatch — a stateful `PreToolUse` hook nudges toward parallel slicing through `additionalContext` when the Parallel-Safety Predicate holds (three or more packages with disjoint write scopes); increment 1 delivers a default and a ledger entry, never a block | accepted | 2026-09-06 |
| [0081](0081-boundary-aware-impacted-verify.md) | Boundary-aware impacted Verify selects affected checks for work, Critic, push, and candidate boundaries; release remains full | accepted | 2026-09-10 |
| [0082](0082-bounded-continuity-self-repair.md) | Damaged continuity has one evidence-preserving, digest-bound self-repair for a legacy shared close-evidence path | accepted | 2026-09-12 |
| [0083](0083-governance-action-events.md) | Non-dispatch governance actions use a separate closed payload in the lifecycle stream | accepted | 2026-09-12 |
| [0084](0084-ci-failure-reporter-public-log-boundary.md) | CI failure reporter public-log boundary uses a positive allow-list and no free-text excerpts | accepted | 2026-09-12 |
| [0085](0085-one-review-one-signature-design-approval.md) | One review, one signature: simplify the design approval | accepted | 2026-10-07 |
| [0086](0086-canonical-dab-windows-course-and-separate-legacy-api-checks.md) | Canonical DAB Windows course and separate legacy API checks | accepted | 2026-10-11 |
| [0087](0087-owning-verification-authenticated-controller-test-channel.md) | Owning verification through an authenticated controller test channel | accepted | 2026-10-11 |
| [0088](0088-test-economy.md) | Test economy: a fast gate, a fresh full run, and a test surface that shrinks with the product | accepted | 2026-10-20 |
| [0089](0089-project-routing-is-user-owned.md) | A project's `pipeline.user.yaml` owns its model and effort routing | accepted | 2026-11-10 |
| [0090](0090-evidence-follows-every-push-and-a-release-includes-its-push.md) | The evidence follows every push, and a release includes its push | accepted | 2026-11-10 |
| [0091](0091-the-software-bill-of-materials-is-part-of-every-feature-close.md) | The software bill of materials is part of every feature close | accepted | 2026-11-11 |
| [0092](0092-the-tools-the-pipeline-needs-are-one-registry-asked-for-at-onboarding.md) | The tools the Pipeline needs are one registry, asked for at onboarding | accepted | 2026-11-12 |
| [0093](0093-a-semgrep-finding-blocks-only-when-the-feature-introduced-it.md) | A Semgrep finding blocks only when the feature introduced it | accepted | 2026-11-12 |
| [0094](0094-the-semgrep-default-pack-blocks-the-severe-classes-in-eight-languages.md) | The Semgrep default pack blocks the severe classes in eight languages | accepted | 2026-11-12 |
| [0095](0095-a-spec-correction-during-implementation-is-a-signed-addendum.md) | A Spec correction during implementation is a signed addendum | accepted | 2026-11-13 |
| [0096](0096-a-gate-definition-change-needs-a-bound-proof-at-commit-and-at-close.md) | A gate-definition change needs a bound proof, at commit and at close | accepted | 2026-11-13 |
| [0097](0097-a-pre-existing-red-check-is-repaired-by-a-maintenance-dispatch.md) | A pre-existing red check is repaired by a maintenance dispatch | accepted | 2026-11-13 |
| [0098](0098-design-checks-and-the-unpublished-review-original-have-fixed-locations.md) | Design checks and the unpublished review original have fixed locations | accepted | 2026-11-14 |
| [0099](0099-an-antigravity-branch-result-lands-with-the-childs-own-commits.md) | An Antigravity branch result lands with the child's own commits | accepted | 2026-11-14 |
| [0100](0100-configure-verify-may-replace-the-verify-command-with-one-signature.md) | configure-verify may replace the verify command, with one signature | accepted | 2026-11-14 |
| [0101](0101-the-stage-0-fast-path-admits-small-changes-with-tests-at-any-rigor.md) | The stage-0 fast path admits small changes with tests, at any rigor | accepted | 2026-11-14 |
| [0102](0102-the-main-session-is-reminded-to-work-in-parallel.md) | The main session is reminded to work in parallel | accepted | 2026-11-14 |
| [0103](0103-the-close-scans-infrastructure-files-with-trivy-and-blocks-only-new-findings.md) | The close scans infrastructure files with Trivy and blocks only new findings | accepted | 2026-11-14 |
| [0104](0104-an-evidence-only-follower-commit-and-what-a-verify-result-covers.md) | An evidence-only follower commit and what a Verify result covers (Option A kept: the exact-commit binding stays; Option B needs a stored provenance field and a new ADR) | accepted; superseded in part by 0122 (product-identical follower reuse) | 2026-11-18 |
| [0105](0105-a-prd-may-name-its-user-documentation-the-review-asks-and-the-close-offers-one-reader-review.md) | A PRD may name its user documentation; the review asks and the close offers one reader review, and neither blocks | accepted | 2026-11-19 |
| [0106](0106-product-acceptance-in-signature-mode-is-a-signed-proof.md) | Product acceptance in signature mode is a signed proof (stage 1, local; stage 2 needs PO decisions) | accepted | 2026-11-20 |
| [0107](0107-layer-order-facade-policy-and-test-import-rule.md) | The layer order, the facade policy, no file moves, and the test-import rule (option O1; the check change that implements it is a prerequisite of the layer-module transaction, not part of this ADR) | accepted | 2026-11-20 |
| [0108](0108-state-authority-write-seam-between-facade-and-cores.md) | State-authority write seam between facade and cores (PO decision D-B: a leaf owner slot with a call-site-checked, set-once claim; an owner core and a lock core below the script; an owner port opened with the key; interim until the dispatcher lives in `lib/`) | accepted | 2026-11-20 |
| [0109](0109-the-boundary-check-implements-the-test-import-rule.md) | The boundary check implements the test-import rule (option O1 of ADR-0107 Decision 4: a test's relative imports are not held to `allowedDependencies`; test-support names count as test files; loosening only, no new key, no new field) | accepted | 2026-11-21 |
| [0110](0110-a-critic-round-or-split-entry-may-be-skipped-by-a-po-exception.md) | A Critic round or a split entry may be skipped by a PO exception, graded PASS with open findings and the evidence of the approval mode (signature proof or chat record; a blocker still blocks; never labelled a Critic pass) | accepted | 2026-11-21 |
| [0111](0111-a-residual-accepted-critic-round-resolves-carried-findings-after-a-reviewed-code-correction.md) | A residual-accepted Critic round resolves carried earlier findings once a reviewed product correction followed their origin round; `finish-feature` reads the verified private residual acceptance store | accepted | 2026-11-21 |
| [0112](0112-a-post-review-administration-or-documentation-dispatch-is-covered-by-critic-carry-forward.md) | A post-review administration or documentation dispatch is covered by Critic carry-forward from the final passed or residual-accepted Critic round, named explicitly in coverage readback | accepted | 2026-11-21 |
| [0113](0113-closed-feature-artifacts-are-permanently-write-protected-and-no-feature-product-edits-warn.md) | Closed-feature artifacts (`spec.md`, PRD, acceptance file) are permanently write-protected; product-code edits with no active feature are admitted with a warning naming feature start or `mini`, while handover/backlog/docs stay silent | accepted; the no-feature product-edit warning superseded by 0119 | 2026-11-21 |
| [0114](0114-parallel-correction-goldfish-are-admitted-across-disjoint-architecture-modules.md) | Parallel Correction Goldfish are admitted when every finding is local to one module and architecture ownership separates the modules; `dispatch-briefing.mjs` enforces module-local non-overlapping ownership, otherwise one Correction Goldfish takes the batch | accepted | 2026-11-21 |
| [0115](0115-mid-flight-runner-handover-and-po-rebound-critic-packets.md) | Mid-flight runner handover classifies state across Claude, Codex and Antigravity and rebinds open claimed Critic packets (preserving settled split returns) only with PO approval (`runner-switch.mjs`) | accepted | 2026-11-21 |
| [0116](0116-re-critic-delta-scope-and-stripped-authorship-evidence.md) | Re-Critic delta scope boundary and auto-stripped authorship evidence | accepted; delta scope narrowed by 0120 | 2026-11-22 |
| [0117](0117-po-trust-anchor-rotation.md) | Attended PO trust-anchor rotation command (`po-human-approval.mjs rotate-trust-anchor`) with current-key signature and lost-key recovery | accepted | 2026-11-23 |
| [0118](0118-three-update-channels-on-the-published-main-line.md) | Three update channels on `main`: alpha is the `main` tip, beta the highest reachable `vX.Y.Z-beta.N` tag, stable the highest reachable final tag; supersedes 0078 | accepted | 2026-11-25 |
| [0119](0119-a-product-edit-with-no-active-feature-is-refused.md) | A product edit with no active feature is refused (`gates.dev-plan` blocking), naming feature or `mini` start; stage-0 applies only inside a feature; supersedes the warning of 0113 Decision 2 | accepted | 2026-11-25 |
| [0120](0120-a-partly-usable-split-critic-round-counts-as-round-one.md) | A partly usable split Critic round counts as round one: unreviewed entries are listed and carried into the delta round, lineage survives release, reviewer count follows the diff, authorship is checked before dispatch; narrows 0116 | accepted | 2026-11-26 |
| [0121](0121-the-design-readiness-course-ends-after-a-pass.md) | The design readiness course ends after a pass unless the PRD, Spec or a bound companion changed (`DRR-COURSE-COMPLETE`); the cap of three stays the ceiling | accepted | 2026-11-26 |
| [0122](0122-a-verify-result-is-reused-when-its-product-inputs-are-identical.md) | A Verify result is reused inside one close, for a follower commit with a byte-identical calibration product set (stored provenance), and as a `verify-receipt-derived` Critic diagnostic; supersedes 0104 in part | accepted | 2026-11-26 |
| [0123](0123-the-critic-fallback-acknowledgement-rides-on-the-design-signature.md) | The native Critic route is probed early and the fallback acknowledgement may ride on the design signature; a changed route asks again | accepted | 2026-11-26 |
| [0124](0124-declared-generated-output-is-not-a-dirty-baseline.md) | Declared generated output is not a dirty baseline; one build-last step regenerates it; the orchestrating session builds no product output | accepted | 2026-11-26 |
| [0125](0125-codex-onboarding-allows-read-only-pipeline-scripts.md) | Codex onboarding allows a closed list of read-only Pipeline script verbs without escalation; writes, signatures, commits and pushes stay escalated; the sandbox stays strict; amended 2026-11-27: the rules file lives in the Codex user layer, written by the Codex install step | accepted | 2026-11-26 |
| [0126](0126-the-first-implementation-wave-of-a-feature-is-one-end-to-end-slice.md) | The first implementation wave of a `feature` or `epic` is one end-to-end slice (entry screen, one domain module, one browser or end-to-end check); the breadth wave is released only after it is landed and green; `mini` stays free; supersedes the warning-only decision of 2026-11-10 | accepted | 2026-11-29 |
| [0127](0127-hook-cost-on-windows-one-process-per-tool-call-and-a-bounded-verdict-receipt.md) | Hook cost on Windows: the heavy dispatch and host-commit phases are measured and cut, one dispatcher process runs the guards of one tool call with a shared read cache, and a positive stable observation may be reused for at most 4 hours, bound to path, file id and ctime | accepted; Amended 2026-12-02 (onboarding readiness as a 5-minute receipt fact) | 2026-11-29 |
| [0128](0128-candidate-77-elevated-windows-owner-ceremony-and-efficiency-decisions.md) | Candidate 77 decisions: elevated Windows owner (`BUILTIN\Administrators` only with elevated token, strict DACL kept), proof-wait dropped + 3h signature window, slim briefings + compact stdout/refusals, ADR composition root + `enter-implementation`, self-healing close + README gate, RED enforcement, pure read/`/dev/null` semantics, Antigravity child write-witness journal | accepted | 2026-12-05 |
| [0129](0129-mini-profile-po-critic-waiver-and-app-hooks-classification.md) | Mini-profile PO Critic waiver (`po-waived-mini` / `waived-by-po-mini`) via active chat choice bound inside the single final PO acceptance signature, plus app-source `hooks/` false-positive cleanup in `classifyCriticChangedPaths` | accepted | 2026-12-11 |
| [0130](0130-mini-express-plan-and-architecture-evolution.md) | Mini-profile express plan preparation (`prepare-mini-plan`), pre-signature follow-up architecture validation, additive `ownedPaths` growth and plan-path inheritance in `mini`, and one-command post-approval `enter-implementation` | accepted | 2026-12-11 |
| [0131](0131-pr-flow-signed-pr-merge-executor.md) | PO-authorized `pr-flow` PR-merge executor (`scripts/pr-merge-executor.mjs`) via combined 1-signature push+PR-merge binding or standalone `sign-intent`, remote-only branch cleanup, `publication-readback` recording, and read-only `rg`/`grep` `DELIVERY-GH-UNCLASSIFIED` parity | accepted | 2026-12-13 |
| [0067](0067-tri-runner-antigravity-integration.md) | Elevate Google Antigravity CLI (`agy`) with Gemini models to a full 3rd runner with hard hook enforcement, headless dispatch and honest profile mapping, extending ADR-0051/0057 | accepted; Amended 2026-11-28 | 2026-08-22 |
| [0068](0068-backlog-ledger-merge-semantics.md) | Merging two parallel sprints' backlog ledgers: one active chain with archived, integrity-checked siblings; amendments become status-neutral and bind their target by `entryHash` rather than by physical sequence | accepted | 2026-08-27 |
| [0069](0069-adr-numbers-are-allocated-at-acceptance.md) | ADR numbers are allocated at acceptance into the trunk, never at drafting time, and carry no sprint prefix; duplicates are a hard Verify failure, and an existing collision is resolved by reference load with a forwarding line rather than by rewriting archives | accepted | 2026-08-27 |
| [0071](0071-governance-event-kernel.md) | Governance event kernel uses separate immutable stream records (Phoenix PHX-1; renumbered from the 0047 numbering collision, then renumbered again from 0062 under ADR-0069 D4) | accepted | 2026-08-02 |
| [0074](0074-port-authorize-critical-ceremony.md) | Port origin/main's `authorize-critical` single-command ceremony (ADR-0061) into Phoenix (renumbered from 0065 under ADR-0069 D4) | accepted; Amended 2026-11-28 | 2026-08-18 |

### Resubmissions

| ADR | Date / trigger |
|---|---|
| [0002](0002-versioning-sha-then-semver.md) | Switch to SemVer once stable (criterion OPEN, phase 5) |
| [0006](0006-model-effort-policy.md) | ~~**2026-08-31** — price review (Sonnet-5 introductory pricing ends)~~ dropped by the PO, 2026-11-28 (no record of the review; no review date) |
| [0007](0007-workflows-ultracode-opt-in.md) | `<PROJECT_B>` special rule lapses once the guard migration is complete |
| [0008](0008-permissions-worktree-policy.md) | **DONE** (phase 4, 2026-07-04) — worktree verdict `worktree: off` per project in the migration dossiers, confirmed by the PO with the phase-4 acceptance (see ADR body "Resubmission") |
| [0010](0010-session-bootstrap.md) | Bootstrap building block (phase 3), two-machine validation (phase 4) |
| [0016](0016-git-hosting-github.md) | ~~**2026-08-31** — bundled with the price review (0006); tipping triggers GH-T1–GH-T7 tracked ongoing in the tooling radar~~ dropped by the PO, 2026-11-28 (no record of the review, no home for the triggers) |
| [0023](0023-elephant-context-diet.md) | Measurement-goal check at the next feature session (Elephant share ≤50%, feature session <$30, wall time −30%, first-pass unchanged) |
| [0051](0051-dual-runner-tri-platform-development-contract.md) | Revisit/supersede when the planned Antigravity runner is actually realized |
| [0052](0052-marketplace-identity-restoration-and-local-dev-separation.md) | PO acceptance required before publication (published supply-chain surface); first confirmed `claude plugin install` against the separate local marketplace root should be recorded here or in a successor entry |
| [0053](0053-setup-generator-authority-resolved-targets.md) | Repository-wide legacy-path migration (Full Verify plus roughly a dozen other files) must land before the deferred `.claude/pipeline.json`/`.claude/pipeline.yaml` stale-mirror removal can be completed |
| [0054](0054-arbitheon-authority-directory-and-precedence-chain.md) | Steps 2–4 (third tier + configurable name, writes to the top tier, completeness-gated cleanup) each need their own dispatch; the lower tiers may not be deleted until the completeness check is green |
| [0055](0055-critical-human-proof-waiver.md) | PRD approval (`approve-plan`) is still unattributed and not proof-bound — the remaining half of the 2026-08-05 backlog item |
| [0056](0056-push-approval-mode.md) | `deploy` and `publication` have no source-of-truth mode; add one only if an operator asks |
| [0057](0057-runner-platform-support-is-an-implementation-obligation.md) | Build the mechanical R1/R2 checks — a literal-runner-default check first, then a both-shell-rendering check; **Decision 2a** additionally needs the "remove the other runner and see whether the flow completes" check, and the Codex-only onboarding barrier it was written from is closed (`RUNNER-THREAD-17`, backlog 2026-08-06); the two checks are tracked in `backlog/items/2026-11-28-runner-default-and-two-shell-checks-are-not-built.md` |
| [0058](0058-guard-maintenance-window.md) | A dedicated guard against the same-session worktree-merge bypass path is not yet built (see ADR-0058 Consequences/Follow-up) |
| [0060](0060-handover-placement-and-rotation.md) | Decision 5 closed by [0066](0066-handover-rotation-extraction-archive-hard-size-gate.md), 2026-08-17 |
| [0061](0061-uniform-human-approval-ceremony.md) | Decision 6 open — the one-command ceremony has to be designed (what one approval covers, prepare+sign collapsed, `OVERRIDE <rule-id>` folded in); every gate shipped today is non-conformant until it lands |
| [0062](0062-production-execution-and-selected-sandbox-launch.md) | Accepted 2026-08-11 — `#12`/`#14`/`#29` implementation dispatches, each Verify/Security/Critic-bound before its matrix row closes |
| [0063](0063-repository-directory-contract.md) | Nightwing-era sprint — full taxonomy revision; before then, three deferred follow-ups each need their own dispatch (`.gitignore` anchoring audit, `pipeline-start`/dispatch-template wiring, Verify gate assertion) |
| [0064](0064-release-preflight-consent-reuses-the-uniform-approval-ceremony.md) | Accepted 2026-08-17 — dispatch the enum widening, `authorize-critical --subject` addition, and `release-preflight-cli.mjs` wiring, each with its negative corpus, before `#56`/`#98`'s matrix rows can move |
| [0065](0065-a-voided-gate-is-re-earned-from-declared-inputs.md) | Accepted 2026-08-17; Decisions 3 and 8 were partially superseded by ADR-0081. Explicit `--no-reuse` remains available for fresh same-candidate execution. |
| [0066](0066-handover-rotation-extraction-archive-hard-size-gate.md) | Build the rotation script + hard-cap guard hook (Follow-up); the one-time extraction pass over this repository's own `docs/state.md` (Decision 7) is separate, large, judgment-heavy work — the live file cannot be rotated for real until it lands |
| [0075](0075-publication-approval-time-signature-accepted-tradeoff.md) | Trigger-based, not calendar-based: destination scope widens beyond a narrow release-channel set, the fixed executor's argument-closed boundary loosens, or a concrete CAS/lock incident surfaces on the publication path (see ADR-0075 Follow-up) |

### Conventions

Format per ADR: context → decision (verbatim to the register) → consequences → discarded alternatives → resubmission. New ADRs receive the next sequential number (`NNNN-<slug>.md`) and an entry in the table above. An ADR is never rewritten, only superseded by a new one (status "superseded by NNNN").

**Numbering is per-repo, not 1:1 with any other copy of this project:** ADR numbers here are assigned independently of numbering in any other copy or fork of this codebase that may exist elsewhere — the same number is not guaranteed to denote the same topic across copies, and vice versa. This is an accepted, documented instance of that general fact, not a defect.

<!-- DE-REFERENCE-BELOW | agents: skip everything below this line; it is a full German reference translation (redundant, wastes context). The authoritative content is the English above. Convention: CLAUDE.md (Language). -->

Architecture Decision Records der Agent-Pipeline. Die ADRs formalisieren das kanonische Entscheidungsregister **E1–E25** sowie die DoD-Pflicht-Entscheidungen aus den Checkpoint-1-Auflagen. **Bei Widerspruch gewinnt das Register.** Die Kandidaten ADR-1…9 entsprechen 0001…0009; die von Auflage A6 geforderten „ADR-10/ADR-11" sind 0010/0011. **E16/E17 haben KEINE eigenen ADRs** — sie sind Revisionsabschnitte in [0006](0006-model-effort-policy.md) bzw. [0011](0011-language-policy.md) (never-rewrite-Konvention: Revision statt neuem ADR, weil sie bestehende E6-/A6-Entscheidungen chirurgisch ändern, keine neuen Sachverhalte eröffnen).

> **Modellnamen in ADRs sind historisch.** Konkrete Modellnennungen in den ADRs spiegeln die Standard-Defaults des ursprünglichen Autoren-Teams (2026) zum jeweiligen Entscheidungszeitpunkt wider — sie sind Teil des historischen Belegs und werden nicht nachträglich generisiert. Die eigenen Modelle konfigurierst du in `pipeline.user.yaml`.

| Nr | Titel | Status | Datum |
|---|---|---|---|
| [0001](0001-distribution-plugin-marketplace.md) | Verteilung des Operating Model als Plugin/Marketplace (E1) | akzeptiert | 2026-07-03 |
| [0002](0002-versioning-sha-then-semver.md) | Versionierungsstrategie — SHA-Phase, dann SemVer (E2) | akzeptiert | 2026-07-03 |
| [0003](0003-role-implementation-subagents.md) | Rollen-Implementierung — Goldfish-Subagent, Critic read-only + `--bare`-Stufe (E3) | akzeptiert | 2026-07-03 |
| [0004](0004-spec-rigor-tiers-ears.md) | Spec-Rigor in drei Stufen + EARS-Akzeptanzkriterien (E4) | akzeptiert | 2026-07-03 |
| [0005](0005-quality-gates-dod.md) | Quality-Gate-Kette und zweigeteilte DoD (E5) | akzeptiert | 2026-07-03 |
| [0006](0006-model-effort-policy.md) | Modell- und Effort-Policy je Rolle (E6) | akzeptiert | 2026-07-03 |
| [0007](0007-workflows-ultracode-opt-in.md) | Dynamic Workflows/Ultracode als Task-Opt-in (E7, A2) | akzeptiert | 2026-07-03 |
| [0008](0008-permissions-worktree-policy.md) | Permission- und Worktree-Policy je Projekt (E8, A4) | akzeptiert | 2026-07-03 |
| [0009](0009-session-hygiene-lifecycle.md) | Session-Hygiene und Session-Lifecycle (E9) | akzeptiert | 2026-07-03 |
| [0010](0010-session-bootstrap.md) | Session-Bootstrap-Mechanismus (A5/A6) | akzeptiert | 2026-07-03 |
| [0011](0011-language-policy.md) | Sprachen-Policy — Deutsch für Menschen, Englisch für Agenten (A6) | akzeptiert | 2026-07-03 |
| [0012](0012-handover-canonicalization.md) | Staffelstab — Kanonisierung der Handover-Quelle (E10, A9) | akzeptiert | 2026-07-03 |
| [0013](0013-git-guard-union.md) | git-guard als zentrale Union + Projekt-Deny-Config (E11) | akzeptiert | 2026-07-03 |
| [0014](0014-critic-contract.md) | Critic-Kontrakt (E12, A10) | akzeptiert | 2026-07-03 |
| [0015](0015-self-application.md) | Selbstanwendung der Pipeline auf das Pipeline-Repo (E13) | akzeptiert | 2026-07-03 |
| [0016](0016-git-hosting-github.md) | Git-Hosting — bei GitHub bleiben (E14) | akzeptiert | 2026-07-06 |
| [0017](0017-push-policy-standing-approval.md) | Push-Policy — Standing-Approval für `main`-Push (E15) | akzeptiert | 2026-07-06 |
| [0018](0018-retro-process-elephant-authored.md) | Retro-Prozess-Revision — Elephant verfasst Close-Retro selbst (E18) | akzeptiert | 2026-07-06 |
| [0019](0019-project-scoping-one-repo-one-elephant.md) | Projekt-Abgrenzung — Ein Repo, ein Elephant zur Zeit (E19) | akzeptiert | 2026-07-06 |
| [0020](0020-el01-enforcement-goldfish-duty.md) | EL-01-Enforcement — Implementierung nur als gebriefter Goldfish-Dispatch (E20) | akzeptiert | 2026-07-06 |
| [0021](0021-prd-po-gate.md) | PRD-PO-Gate vor dem ersten Implementierungs-Dispatch (E21) | provisorisch | 2026-07-06 |
| [0022](0022-light-profile-xhigh-default.md) | Light-Dispatch-Profil + Goldfish-`xhigh`-Standard-Default (E22) | akzeptiert | 2026-07-06 |
| [0023](0023-elephant-context-diet.md) | Elephant-Kontext-Diät & Latenz-Maßnahmenbündel (E23) | akzeptiert | 2026-07-06 |
| [0024](0024-critic-staffing-data-based.md) | Critic-Stufung — datenbasierte Revision des E12/E6-Staffings (E24) | akzeptiert | 2026-07-06 |
| [0025](0025-haiku-research-fetcher.md) | Haiku-Research-Fetcher — Rescope von MP-03 (E25) | akzeptiert | 2026-07-06 |
| [0026](0026-role-split-elephant-goldfish-critic.md) | Rollenschnitt Elephant/Goldfish/Critic — Formalisierung + `plan-verifier` | akzeptiert | 2026-07-07 |
| [0027](0027-gate-philosophy.md) | Gate-Philosophie — genau 2 blockierende Human-Gates, QG-06-Revision | akzeptiert | 2026-07-07 |
| [0028](0028-manifest-approach.md) | Manifest-Ansatz — `.claude/pipeline.yaml` additiv, in-house YAML-Parser | akzeptiert | 2026-07-07 |
| [0029](0029-file-handoffs-status.md) | File-Handoffs & Status — `pipeline-state.json`, Evidenz-Frische statt Selbstberechnung | akzeptiert | 2026-07-07 |
| [0030](0030-governance-layer.md) | Governance-Layer — advisory Guidelines vs. enforcing Policies | akzeptiert | 2026-07-07 |
| [0031](0031-model-routing-manifest.md) | Modell-Routing im Manifest — maschinenlesbare Projektion (Verweis ADR-0006) | akzeptiert | 2026-07-07 |
| [0032](0032-project-doc-structure.md) | Projekt-Doku-Struktur — Release-Traceability, SBOM-Konvention, lebendes Architektur-Dokument (GREENFIELD) | akzeptiert | 2026-07-07 |
| [0033](0033-release-promotion-phase.md) | Release/Promotion-Phase — optionale, adapter-basierte SDLC-Tail-Phase | akzeptiert | 2026-07-11 |
| [0034](0034-deploy-precedence-central-vs-project.md) | Präzedenz — zentrale Deploy-Policy vs. Projekt-Manifest, eine neue Achse | akzeptiert | 2026-07-11 |
| [0035](0035-codex-native-normal-critic.md) | Normaler Codex-Critic über eine native Host-Grenze | akzeptiert | 2026-07-15 |
| [0036](0036-runner-honest-profiles-v2.md) | Runner-ehrliche Profile und Usage-Verträge v2 | akzeptiert | 2026-07-17 |
| [0037](0037-batman-bounded-assurance.md) | Batman — begrenzte Absicherung, statische Verify-Erweiterung und typisierte Auslieferung | akzeptiert | 2026-07-18 |
| [0038](0038-runner-neutral-advisory-v3.md) | Runner-neutrale Advisory-Duty v3 | akzeptierte Route Registry; Session-Trigger durch 0047 ersetzt | 2026-07-19 |
| [0039](0039-hawkeye-lifecycle-boundaries.md) | Hawkeye-Lifecycle-Grenzen für Wachhalten und regulierte Dokumente | vorgeschlagen | 2026-07-19 |
| [0040](0040-advisor-consent-and-readonly-bash.md) | Explizite Advisor-Exportfreigabe und Sandbox-gebundenes Bash | akzeptiert; teilweise durch 0041 und 0047 ersetzt | 2026-07-19 |
| [0041](0041-po-authorized-codex-functional-equivalent.md) | PO-autorisierter Codex-Funktionsäquivalenz-Pass für Gates | akzeptierter Transport; Trigger durch 0047 geregelt | 2026-07-20 |
| [0042](0042-global-observation-and-document-governance.md) | Globale Observation-Aufnahme und Dokument-Lifecycle-Governance | akzeptiert | 2026-07-20 |
| [0043](0043-post-go-live-sprint-model.md) | Post-Go-live-Sprint-Modell und Common-Base-Branch-Regel | akzeptiert | 2026-07-22 |
| [0044](0044-control-execution-boundary.md) | Anbieterneutrale Kontroll-/Ausführungsgrenze | akzeptiert | 2026-07-23 |
| [0045](0045-canonical-artifact-topology.md) | Kanonische Artefakt-Topologie | akzeptiert | 2026-07-24 |
| [0046](0046-project-authority-layering.md) | Projekt-Authority-Layering | akzeptiert | 2026-07-24 |
| [0047](0047-model-free-advisor-preflight-v2.md) | Modellfreier Advisor-Preflight und On-demand-Consultation v2 | akzeptiert | 2026-07-29 |
| [0070](0070-local-supervisor-state-authority.md) | Lokale Supervisor-State-Authority (repo-lokale Nummernkollision beibehalten) | akzeptiert | 2026-07-26 |
| [0048](0048-local-goldfish-supervisor.md) | Lokaler Goldfish-Supervisor | akzeptiert | 2026-07-26 |
| [0049](0049-gitlab-ci-constrained-remote-executor-pilot.md) | GitLab-CI-Pilot für eingeschränkte Remote-Ausführung | akzeptiert | 2026-07-27 |
| [0050](0050-candidate-bound-verify-run-journal.md) | Kandidatengebundenes privates Verify-Run-Journal | akzeptiert | 2026-08-01 |
| [0081](0081-boundary-aware-impacted-verify.md) | Boundary-aware Impact Verify; Full Verify nur am Release-Rand | akzeptiert | 2026-09-10 |
| [0082](0082-bounded-continuity-self-repair.md) | Beschädigte Kontinuität erhält eine beweiserhaltende, digest-gebundene Selbstreparatur für gemeinsam genutzte Close-Evidence-Pfade | akzeptiert | 2026-09-12 |
| [0083](0083-governance-action-events.md) | Governance-Aktionen ohne Dispatch verwenden einen eigenen geschlossenen Payload im Lifecycle-Stream | akzeptiert | 2026-09-12 |

| [0116](0116-re-critic-delta-scope-and-stripped-authorship-evidence.md) | Re-Critic-Delta-Scopegrenze und automatisch gestrippte Authorship-Nachweise | akzeptiert | 2026-11-22 |
| [0117](0117-po-trust-anchor-rotation.md) | Begleitetes Kommando zur PO-Trust-Anchor-Rotation (`po-human-approval.mjs rotate-trust-anchor`) mit Altschlüssel-Signatur und Lost-Key-Recovery | akzeptiert | 2026-11-23 |
| [0118](0118-three-update-channels-on-the-published-main-line.md) | Drei Update-Kanäle auf `main`: Alpha ist die `main`-Spitze, Beta der höchste erreichbare `vX.Y.Z-beta.N`-Tag, Stable der höchste erreichbare finale Tag; ersetzt 0078 | akzeptiert | 2026-11-25 |
| [0119](0119-a-product-edit-with-no-active-feature-is-refused.md) | Ein Produkt-Edit ohne aktives Feature wird abgewiesen (`gates.dev-plan` blocking) und nennt den Feature- oder `mini`-Start; Stage-0 gilt nur innerhalb eines Features; ersetzt die Warnung aus 0113 Entscheidung 2 | akzeptiert | 2026-11-25 |
| [0120](0120-a-partly-usable-split-critic-round-counts-as-round-one.md) | Eine teilweise brauchbare Split-Critic-Runde zählt als Runde eins: ungeprüfte Einträge werden gelistet und in die Delta-Runde getragen, die Lineage überlebt die Freigabe, die Prüferzahl folgt dem Diff, Authorship wird vor dem Dispatch geprüft; verengt 0116 | akzeptiert | 2026-11-26 |
| [0121](0121-the-design-readiness-course-ends-after-a-pass.md) | Der Design-Readiness-Kurs endet nach einem Pass, außer PRD, Spec oder ein gebundener Begleiter hat sich geändert (`DRR-COURSE-COMPLETE`); die Obergrenze von drei bleibt | akzeptiert | 2026-11-26 |
| [0122](0122-a-verify-result-is-reused-when-its-product-inputs-are-identical.md) | Ein Verify-Ergebnis wird innerhalb eines Close, für einen Folge-Commit mit byte-gleichem Kalibrierungs-Produktsatz (gespeicherte Provenienz) und als `verify-receipt-derived` Critic-Diagnose wiederverwendet; ersetzt 0104 teilweise | akzeptiert | 2026-11-26 |
| [0123](0123-the-critic-fallback-acknowledgement-rides-on-the-design-signature.md) | Die native Critic-Route wird früh geprüft und die Fallback-Bestätigung darf mit der Design-Signatur kommen; eine geänderte Route fragt erneut | akzeptiert | 2026-11-26 |
| [0124](0124-declared-generated-output-is-not-a-dirty-baseline.md) | Deklarierte generierte Ausgabe ist keine schmutzige Ausgangslage; ein Build-last-Schritt erzeugt sie neu; die orchestrierende Session baut keine Produktausgabe | akzeptiert | 2026-11-26 |
| [0125](0125-codex-onboarding-allows-read-only-pipeline-scripts.md) | Das Codex-Onboarding erlaubt eine geschlossene Liste lesender Pipeline-Skript-Verben ohne Eskalation; Schreiben, Signieren, Commits und Pushes bleiben eskaliert; die Sandbox bleibt strikt; ergänzt 2026-11-27: die Regeldatei liegt in der Codex-Benutzerebene und wird vom Codex-Installationsschritt geschrieben | akzeptiert | 2026-11-26 |
| [0126](0126-the-first-implementation-wave-of-a-feature-is-one-end-to-end-slice.md) | Die erste Umsetzungswelle eines `feature` oder `epic` ist ein durchgehender Slice (Startbildschirm, ein Fachmodul, ein Browser- oder End-to-End-Check); die Breitenwelle wird erst nach dessen grüner Landung freigegeben; `mini` bleibt frei; ersetzt die reine Warnung vom 2026-11-10 | akzeptiert | 2026-11-29 |
| [0127](0127-hook-cost-on-windows-one-process-per-tool-call-and-a-bounded-verdict-receipt.md) | Hook-Kosten unter Windows: die schweren Dispatch- und Host-Commit-Phasen werden vermessen und gekürzt, ein Dispatcher-Prozess führt die Guards eines Tool-Aufrufs mit gemeinsamem Lese-Cache aus, eine positive stabile Beobachtung darf höchstens 4 Stunden wiederverwendet werden, gebunden an Pfad, Datei-ID und ctime | akzeptiert; ergänzt 2026-12-02 (Onboarding-Bereitschaft als 5-Minuten-Receipt-Fakt) | 2026-11-29 |
| [0128](0128-candidate-77-elevated-windows-owner-ceremony-and-efficiency-decisions.md) | Kandidat-77-Entscheidungen: Elevated-Windows-Owner (`BUILTIN\Administrators` nur bei elevated Token, DACL bleibt strikt), Proof-Wait entfällt + 3h-Signaturfenster, schlanke Briefings + kompaktes Stdout/Refusals, ADR-Composition-Root + `enter-implementation`, selbstheilender Close + README-Gate, RED-Durchsetzung, reine Read-/`/dev/null`-Semantik, Antigravity-Child-Write-Witness-Journal | akzeptiert | 2026-12-05 |
| [0129](0129-mini-profile-po-critic-waiver-and-app-hooks-classification.md) | Mini-Profil PO-Critic-Waiver (`po-waived-mini` / `waived-by-po-mini`) über aktive Chat-Entscheidung gebunden in der einen finalen PO-Abnahme-Signatur sowie Bereinigung von App-`hooks/`-False-Positives in `classifyCriticChangedPaths` | akzeptiert | 2026-12-11 |
| [0130](0130-mini-express-plan-and-architecture-evolution.md) | Mini-Profil Express-Plan-Vorbereitung (`prepare-mini-plan`), Pre-Signatur-Prüfung für Folge-Architekturen, additives `ownedPaths`-Wachstum und Plan-Pfad-Vererbung in `mini` sowie Ein-Befehl-Einstieg über `enter-implementation` | akzeptiert | 2026-12-11 |
| [0131](0131-pr-flow-signed-pr-merge-executor.md) | PO-autorisierter `pr-flow`-PR-Merge-Executor (`scripts/pr-merge-executor.mjs`) über kombinierte 1-Signatur-Push+PR-Merge-Bindung oder Standalone-`sign-intent`, Remote-only-Branch-Löschung, `publication-readback`-Protokollierung sowie Read-only-`rg`/`grep`-Parität bei `DELIVERY-GH-UNCLASSIFIED` | akzeptiert | 2026-12-13 |

## Wiedervorlagen

| ADR | Termin / Trigger |
|---|---|
| [0002](0002-versioning-sha-then-semver.md) | Umstieg auf SemVer bei Stabilität (Kriterium OFFEN, Phase 5) |
| [0006](0006-model-effort-policy.md) | **31.08.2026** — Preis-Review (Sonnet-5-Einführungspreis endet) |
| [0007](0007-workflows-ultracode-opt-in.md) | <PROJECT_B>-Sonderregel entfällt mit abgeschlossener Guard-Migration |
| [0008](0008-permissions-worktree-policy.md) | **ERLEDIGT** (Phase 4, 2026-07-04) — Worktree-Verdikt `worktree: off` je Projekt in den Migrationsdossiers, von the PO mit Phase-4-Abnahme bestätigt (s. ADR-Body „Wiedervorlage") |
| [0010](0010-session-bootstrap.md) | Bootstrap-Baustein (Phase 3), Zwei-Rechner-Validierung (Phase 4) |
| [0016](0016-git-hosting-github.md) | **31.08.2026** — gebündelt mit dem Preis-Review (0006); Kipp-Trigger GH-T1–GH-T7 laufend im Tooling-Radar |
| [0023](0023-elephant-context-diet.md) | Messziel-Prüfung an der nächsten Feature-Session (Elephant-Anteil ≤50 %, Feature-Session <$30, Wall −30 %, First-Pass unverändert) |

## Konventionen

Format je ADR: Kontext → Entscheidung (wortgetreu zum Register) → Konsequenzen → Verworfene Alternativen → Wiedervorlage. Neue ADRs erhalten die nächste fortlaufende Nummer (`NNNN-<slug>.md`) und einen Eintrag in der Tabelle oben. Ein ADR wird nie umgeschrieben, sondern durch ein neues ADR ersetzt (Status „ersetzt durch NNNN").

**Nummerierung ist repo-eigen, nicht 1:1 mit anderen Kopien dieses Projekts:** ADR-Nummern werden hier unabhängig von der Nummerierung in etwaigen anderen Kopien oder Forks dieses Codebase vergeben — dieselbe Nummer bezeichnet nicht garantiert dasselbe Thema über Kopien hinweg, und umgekehrt. Das ist eine akzeptierte, dokumentierte Instanz dieser generellen Tatsache, kein Defekt.
