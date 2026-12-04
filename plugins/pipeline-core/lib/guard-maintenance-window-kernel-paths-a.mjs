// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-maintenance-window-kernel-paths-a" (layer 0), split out of guard-maintenance-window.mjs.
export const KERNEL_PATHS_A = Object.freeze([
  "plugins/pipeline-core/hooks/guard-gate-strength.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "plugins/pipeline-core/hooks/hooks.json",
  "plugins/pipeline-core/lib/tool-write-target.mjs",
  "plugins/pipeline-core/hooks/guard-command-grammar.mjs",
  // Candidate 33 (L2-grammar): the implementation of the command grammar lives in lib/ and the hook file above is its facade.
  "plugins/pipeline-core/lib/guard-command-grammar-core.mjs",
  // Candidate 33 (L2-gate): the gate-strength table, the live-plugin-root rule and the path matcher live in lib/ and the hook above imports them.
  "plugins/pipeline-core/lib/guard-gate-strength-core.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs",
  "plugins/pipeline-core/lib/guard-devplan-policy.mjs",
  // C67 (DPS): the rebase-authority section of guard-devplan-policy.mjs lives here and the policy file re-exports it.
  "plugins/pipeline-core/lib/guard-devplan-rebase-authority.mjs",
  "project/critical-human-proof.json",
  // Candidate 20j: pipeline-state.mjs imports the implementation entry gate.
  "plugins/pipeline-core/lib/implementation-entry-gate.mjs",
  // F2 (NVA-A7FIX-1): the two modules THIS file itself imports and calls
  // (createPoApprovalIntent above; readCriticalHumanProofPolicy/
  // verifyAgainstTrustAnchors above) to actually verify a window and every
  // push/deploy/publication/release-preflight proof. ADR-0058 Decision 3
  // documents this list as covering "the code that verifies windows"; these two
  // were the recursive hole that principle names but the implemented list
  // omitted.
  "plugins/pipeline-core/lib/critical-human-proof-policy.mjs",
  "plugins/pipeline-core/lib/po-approval-proof.mjs",
  // NVA-A7FIX-2 (fixing Critic F-2 against the F2 fix above, which itself only closed
  // the FIRST import hop): the full transitive closure of every entry above's own
  // first-party relative imports, computed and enforced by
  // guard-maintenance-window-kernel-closure.test.mjs (GMWKC01) rather than hand-walked
  // -- every entry below is imported, directly or transitively, by one of the entries
  // above. This list is intentionally large: `guard-lifecycle-ready.mjs` alone pulls in
  // most of the onboarding/continuity/runner-profile machinery through
  // `project-onboarding-v3.mjs`, and every one of those modules is code a valid GS-6
  // window could otherwise use to corrupt what "session readiness" or "a verified
  // window" means. GMWKC01 fails on ANY future edit that adds an import to a kernel
  // file without extending this list to match, so this enumeration can no longer drift
  // from the code the way the seven-entry (then nine-entry) hand-typed list already had
  // twice.
  // AGY-GWMKERNEL-1: chat-gate-ceremony.mjs (the shared "genuinely attended
  // terminal" confirmation primitive, AGY-CHATADAPTER-1/2) is imported by
  // pipeline-state.mjs and project-onboarding-v3.mjs below -- both already
  // kernel paths -- so it is transitively kernel too (GMWKC01).
  "plugins/pipeline-core/lib/chat-gate-ceremony.mjs",
  // C29e T9: closed-evidence-repair.mjs holds the closed-evidence restore/repin
  // verbs moved out of pipeline-state.mjs (a kernel path), so it is kernel too.
  "plugins/pipeline-core/lib/closed-evidence-repair.mjs",
  "plugins/pipeline-core/lib/codex-host-layout.mjs",
  "plugins/pipeline-core/lib/codex-onboarding-app-server.mjs",
  "plugins/pipeline-core/lib/codex-onboarding-capabilities.mjs",
  "plugins/pipeline-core/lib/codex-onboarding-runtime.mjs",
  "plugins/pipeline-core/lib/continuity-host-adapter.mjs",
  "plugins/pipeline-core/lib/continuity-state.mjs",
  "plugins/pipeline-core/lib/current-session-artifact-export.mjs",
  "plugins/pipeline-core/lib/continuity-status.mjs",
  "plugins/pipeline-core/lib/commit-message-policy.mjs",
  "plugins/pipeline-core/lib/critic-export-policy.mjs",
  // NVA-B-CRITIC-HEALTH-ROUTING-2: codex-app-server-health.mjs is already
  // kernel-protected below and resolves its high-risk Critic model through this
  // V3 authority. A GS-6 window must not be able to change the authority that
  // determines which model the protected health route probes.
  "plugins/pipeline-core/lib/critic-route-v3.mjs",
  "plugins/pipeline-core/lib/critic-session-model-route.mjs",
  // NVA-B-GMW-CRITIC-DISPOSITION: dispatch-record.mjs is already kernel and
  // delegates the required/skip/evidence decision for every dispatch record to
  // this module. A GS-6 window must not be able to rewrite that decision while
  // leaving the record validator itself unchanged.
  "plugins/pipeline-core/lib/critic-skip-decision.mjs",
  "plugins/pipeline-core/lib/critical-action-approval-request.mjs",
  "plugins/pipeline-core/lib/document-hooks.mjs",
  "plugins/pipeline-core/lib/dispatch-record.mjs",
  "plugins/pipeline-core/lib/entrypoint.mjs",
  // pipeline.gmw-kernel-closure-test-does-not-model-spawn-edges: GMWKC01 now also walks
  // process-spawn edges (a kernel file handing a first-party script path to
  // node:child_process's spawnSync), not just static imports -- `project-onboarding-v3.mjs`
  // above reaches these two writer scripts (and everything THEY import) through the
  // process boundary, not an import.
  "plugins/pipeline-core/lib/feature-package-registration.mjs",
  "plugins/pipeline-core/lib/feature-package-topology.mjs",
  "plugins/pipeline-core/lib/gate-estimate.mjs",
  "plugins/pipeline-core/lib/git-cmd.mjs",
  // WIN-AP-F2: kernel-listed installers import this module (GMWKC01), and it now also hosts the
  // private-root entry point. Its own imports (private-boundary, windows-private-state) are listed.
  "plugins/pipeline-core/lib/hardened-private-directory.mjs",
  "plugins/pipeline-core/lib/human-guard-override.mjs",
  "plugins/pipeline-core/lib/human-role-labels.mjs",
  "plugins/pipeline-core/lib/machine-plane.mjs",
  "plugins/pipeline-core/lib/manifest.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity.mjs",
  // Candidate 33 (SP-OC-1): the session-cleanup block moved out of onboarding-continuity.mjs
  // (a kernel path above) into these five files, which it imports, so they are kernel too.
  "plugins/pipeline-core/lib/onboarding-continuity-session-cleanup-orphan.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-session-cleanup-private.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-session-cleanup-release.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-session-cleanup.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-support.mjs",
  "plugins/pipeline-core/lib/plan-spec-state-v2.mjs",
  // Candidate 33 (SP-PS2-1): the part files plan-spec-state-v2.mjs imports after its split.
  "plugins/pipeline-core/lib/plan-spec-state-v2-schema.mjs",
  "plugins/pipeline-core/lib/plan-spec-state-v2-transitions.mjs",
  "plugins/pipeline-core/lib/po-key-directory.mjs",
  "plugins/pipeline-core/lib/po-gate-authority.mjs",
  "plugins/pipeline-core/lib/po-gate-profile-publisher.mjs",
  "plugins/pipeline-core/lib/private-boundary.mjs",
  "plugins/pipeline-core/lib/project-authority.mjs",
  // Candidate 33 (SP-PA-1): the vendored-package sync part file project-authority.mjs imports after its split.
  "plugins/pipeline-core/lib/project-authority-vendor.mjs",
  "plugins/pipeline-core/lib/project-onboarding-ready-gate.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.mjs",
  // Pre-existing, unrelated static-import gap found already failing GMWKC01 at this
  // dispatch's own base commit (guard-lifecycle-ready.mjs already imported both of these
  // before this dispatch touched anything) -- closed alongside the spawn-edge fix above
  // because GMWKC01 is one non-decomposable transitive-closure assertion over the whole
  // array, not a per-edge-type check. Neither import is spawn-related.
  "plugins/pipeline-core/lib/protected-test-paths.mjs",
  // publication-authority.mjs/publication-bundle.mjs/publication-bundle-v2.mjs/
  // publication-capability-preflight.mjs/review-economy.mjs below: transitive closure of
  // scripts/pipeline-state.mjs (one of the two spawn-edge additions), not spawn edges
  // themselves.
  "plugins/pipeline-core/lib/publication-authority.mjs",
  // G20-66: scripts/pipeline-state.mjs (approve-plan, close-feature) statically imports the sanctioned writer's commit
  // capability, which the pre-commit hook's admission (lib/protected-test-paths.mjs writerCommitAdmission) reads the records of.
  "plugins/pipeline-core/lib/writer-commit-capability.mjs",
  "plugins/pipeline-core/lib/publication-bundle.mjs",
  "plugins/pipeline-core/lib/publication-bundle-v2.mjs",
  "plugins/pipeline-core/lib/publication-capability-preflight.mjs",
  // NVA-B-REBWIRE-1: the rebase-authority resolver. Both guard-lifecycle-ready.mjs and
  // guard-devplan-policy.mjs -- already kernel paths above -- import it to decide whether
  // an active rebase carries its own already-approved authority, so it is kernel by the
  // same transitive rule GMWKC01 enforces. It is also kernel on the merits rather than
  // only by closure: a GS-6 window that could rewrite this module could manufacture an
  // authority that relieves the dev-plan gate without a human signature.
  "plugins/pipeline-core/lib/rebase-authority.mjs",
  "plugins/pipeline-core/lib/recovery-preview-attestation.mjs",
  // NVA-PATHIDENT-1: the single definition of how two spellings of one physical
  // repository path fold into one identity, imported directly by THIS file (see
  // repoPathIdentity below) and by po-gate-authority.mjs and
  // codex-onboarding-runtime.mjs, both already entries here. It decides whether a
  // stored fingerprint matches the repository a window is being verified against, so
  // it is exactly the "code that verifies windows" ADR-0058 Decision 3 describes.
  "plugins/pipeline-core/lib/repository-path-identity.mjs",
  "plugins/pipeline-core/lib/review-economy.mjs",
  "plugins/pipeline-core/lib/runner-native-continuation.mjs",
  "plugins/pipeline-core/lib/runner-profile-migration-v2.mjs",
  "plugins/pipeline-core/lib/runner-profile-migration-v3.mjs",
  "plugins/pipeline-core/lib/runner-profiles-v2.mjs",
  "plugins/pipeline-core/lib/runner-profiles-v3.mjs",
  "plugins/pipeline-core/lib/runtime-projection-v2.mjs",
  "plugins/pipeline-core/lib/runtime-projection-v3.mjs",
  "plugins/pipeline-core/lib/schema-lite.mjs",
  "plugins/pipeline-core/lib/signed-quality-package.mjs",
  "plugins/pipeline-core/lib/session-cleanup-recovery.mjs",
  "plugins/pipeline-core/lib/source-observation.mjs",
  "plugins/pipeline-core/lib/successful-spawn.mjs",
  "plugins/pipeline-core/lib/windows-private-state.mjs",
  "plugins/pipeline-core/lib/worktree-lifecycle.mjs",
  // Candidate 33 (SP-WL-1): the part files worktree-lifecycle.mjs imports after its split.
  "plugins/pipeline-core/lib/worktree-lifecycle-cleanup.mjs",
  "plugins/pipeline-core/lib/worktree-lifecycle-custody.mjs",
  "plugins/pipeline-core/lib/worktree-lifecycle-support.mjs",
  "plugins/pipeline-core/lib/worktree-discovery-read.mjs", // C72 W6-DC2: the write-free home of discoverRepository; worktree-lifecycle-support.mjs imports it
  // Candidate 33 (L3-critic): the lib files that the critic scripts' shared code moved into, imported by kernel-listed critic and close modules.
  "plugins/pipeline-core/lib/critic-session-result.mjs",
  "plugins/pipeline-core/lib/critic-packet-checkout.mjs",
  "plugins/pipeline-core/lib/critic-skip-coverage-range.mjs",
  "plugins/pipeline-core/lib/critic-runner-manifest-parity.mjs",
  // Candidate 33 (kernel-closure S1): five first-party leaves that kernel files import and that the closure rule did not yet name. Listing them only
  // enlarges the deny list; no gate, signature, approval or Critic evidence changes.
  "plugins/pipeline-core/lib/critical-action-approval-card.mjs",
  "plugins/pipeline-core/lib/human-command-render.mjs",
  "plugins/pipeline-core/lib/security-scanner-diagnostics.mjs",
  "plugins/pipeline-core/scripts/security-adapters/osv-scanner.mjs",
  "plugins/pipeline-core/scripts/security-adapters/semgrep.mjs",
  // Candidate 33 (kernel-closure S2): the planner of the settled pending states, split out of lib/routine-repair.mjs so that the kernel file
  // lib/native-goldfish-host-state.mjs imports a leaf with only `node:` imports; routine-repair.mjs stayed outside the kernel until C72 (W4-RT3), when session-authority-repair.mjs began to import it; it is listed in the -b file.
  "plugins/pipeline-core/lib/settled-pending-plan.mjs",
  // Candidate 33 (L3-arch): the implementations that the kernel-listed architecture scripts now import from lib (the scripts keep every export and their CLI).
  "plugins/pipeline-core/lib/architecture-module-inventory.mjs",
  "plugins/pipeline-core/lib/architecture-overview.mjs",
  "plugins/pipeline-core/lib/architecture-baseline-core.mjs",
  "plugins/pipeline-core/lib/architecture-fitness-baseline.mjs",
  "plugins/pipeline-core/lib/architecture-adoption-state.mjs",
  // Candidate 33 (L3-arch part 2): the fitness evaluators in two parts and the remedy code that the kernel-listed fitness and remedy scripts now import from lib.
  "plugins/pipeline-core/lib/architecture-fitness-evaluators.mjs",
  "plugins/pipeline-core/lib/architecture-fitness-core.mjs",
  "plugins/pipeline-core/lib/architecture-remedy.mjs",
  // Candidate 33 (L3-pub group 1): the code that the kernel-listed publication, push-gate, evidence, dispatch-record and approval scripts now import from lib.
  "plugins/pipeline-core/lib/publication-close-journal-core.mjs",
  "plugins/pipeline-core/lib/push-gate-satisfiability-core.mjs",
  "plugins/pipeline-core/lib/capture-evidence-core.mjs",
  "plugins/pipeline-core/lib/dispatch-record-write-core.mjs",
  "plugins/pipeline-core/lib/dispatch-authorship-verify-core.mjs",
  "plugins/pipeline-core/lib/po-human-approval-core.mjs",
  // C75 R (GMWKC01, AC-264): the usage-ledger chain that the kernel file lib/dispatch-record-write-core.mjs has loaded statically since C75 C
  // (line 12: `observedModelsOfStepRecords` from ./usage-ledger-core.mjs, used by observedModelOfConversation to re-derive an attested model from the child's own transcript).
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/lib/runner-usage-v1.mjs",
  "plugins/pipeline-core/lib/route-receipt.mjs",
  "plugins/pipeline-core/lib/routing-projection.mjs",
  // Candidate 33 (L3-pub group 2): the code of the kernel-listed hook installers, settings merge, bootstrap authority, sandbox select, app-server health,
  // repository-mode promotion, private-identifier check, continuity status, session-power controller, spec retention, rigor floor, interruption report and
  // gitleaks adapter scripts, now imported from lib (the scripts keep every export and their CLI).
  "plugins/pipeline-core/lib/pre-push-hook-install-core.mjs",
  "plugins/pipeline-core/lib/commit-msg-hook-install-core.mjs",
  "plugins/pipeline-core/lib/settings-allowlist-merge-core.mjs",
  "plugins/pipeline-core/lib/v3-bootstrap-authority-core.mjs",
  "plugins/pipeline-core/lib/codex-sandbox-select-core.mjs",
  "plugins/pipeline-core/lib/codex-app-server-health-core.mjs",
  "plugins/pipeline-core/lib/repository-mode-promote-core.mjs",
  "plugins/pipeline-core/lib/check-private-identifiers-core.mjs",
  "plugins/pipeline-core/lib/continuity-status-core.mjs",
  "plugins/pipeline-core/lib/session-power-controller-core.mjs",
  "plugins/pipeline-core/lib/check-spec-retention-core.mjs",
  "plugins/pipeline-core/lib/rigor-floor-core.mjs",
  "plugins/pipeline-core/lib/report-interruptions-core.mjs",
  "plugins/pipeline-core/lib/gitleaks-core.mjs",
  "plugins/pipeline-core/lib/yaml-lite.mjs",
  "plugins/pipeline-core/scripts/codex-app-server-health.mjs",
  "plugins/pipeline-core/scripts/codex-critic-session-route.mjs",
  "plugins/pipeline-core/scripts/continuity-status.mjs",
  // Two actual spawn-edge targets (pipeline.gmw-kernel-closure-test-does-not-model-
  // spawn-edges): project-onboarding-v3.mjs's observePoAuthorityRebind/
  // observePoAuthorityDecision/observePoProfileRepair spawn a child process running
  // each of these as process.execPath's own script argument.
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/scripts/po-gate-profile-repair.mjs",
  // C20b G20-51: pipeline-state.mjs materialize-architecture runs this registration script as a child (spawn edge) and
  // names it as the set-phase repair; it and its one first-party import outside the kernel join the kernel.
  "plugins/pipeline-core/scripts/register-feature-package.mjs",
  "plugins/pipeline-core/lib/close-chain-guide.mjs",
  // Pre-existing, unrelated static-import gap (see protected-test-paths.mjs note above):
  // guard-lifecycle-ready.mjs already imported this before this dispatch touched anything.
  "plugins/pipeline-core/scripts/project-onboarding-v3.mjs",
  "plugins/pipeline-core/scripts/settings-allowlist-merge.mjs",
  "plugins/pipeline-core/scripts/publication-close-journal.mjs",
  "plugins/pipeline-core/scripts/v3-bootstrap-authority.mjs",
  // VFX2-GMW (sprint_phoenix merge, 2026-08-26): GMWKC01 found this second closure gap
  // after the merge -- guard-gate-strength.mjs, human-guard-override.mjs,
  // project-onboarding-v3.mjs and scripts/pipeline-state.mjs (all already kernel paths
  // above) each gained a new import into the human-governance-ledger/control-execution/
  // decision-attribution machinery that Phoenix's side of the merge introduced. Every
  // entry below is imported, directly or transitively, from one of those four files.
  "plugins/pipeline-core/lib/agent-decision-journal.mjs",
  "plugins/pipeline-core/lib/authority-revision-proof.mjs",
  "plugins/pipeline-core/lib/control-execution-exchange.mjs",
  "plugins/pipeline-core/lib/control-execution-lifecycle-event.mjs",
  "plugins/pipeline-core/lib/decision-reference-dual-evaluation.mjs",
  "plugins/pipeline-core/lib/external-push-ledger.mjs",
  "plugins/pipeline-core/lib/governance-action-artifact.mjs",
  "plugins/pipeline-core/lib/governance-action-events.mjs",
  "plugins/pipeline-core/lib/governance-gate-action.mjs",
  "plugins/pipeline-core/lib/governance-recovery-reconciliation-action.mjs",
  "plugins/pipeline-core/lib/governance-event-store.mjs",
  "plugins/pipeline-core/lib/governance-event.mjs",
  "plugins/pipeline-core/lib/guard-authority-ledger-intake.mjs",
  "plugins/pipeline-core/lib/guard-handoff-offer.mjs",
  "plugins/pipeline-core/lib/human-decision-attribution.mjs",
  "plugins/pipeline-core/lib/human-governance-decision.mjs",
  "plugins/pipeline-core/lib/human-governance-ledger.mjs",
  "plugins/pipeline-core/lib/human-role-exception-decision.mjs",
  "plugins/pipeline-core/lib/lifecycle-governance-events.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-marker.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-scope.mjs",
  "plugins/pipeline-core/lib/threat-model-approval-request.mjs",
  "plugins/pipeline-core/lib/threat-model.mjs",
  // NVA-KERNELDYN-1 (2026-08-27): project-onboarding-v3.mjs (already kernel above)
  // gained a static import of pre-push-hook-install.mjs; that file's dynamic
  // `import()` edges (declared in DYNAMIC_IMPORT_EDGES,
  // guard-maintenance-window-kernel-closure.test.mjs, since PLUGIN_LIB_DIR is an
  // install-time-bound path, not a literal specifier the scanner can read) and their
  // own further imports pull in the rest of this group. guard-dispatch-budget.mjs and
  // plan-authority-staging-guard.mjs are unrelated pre-existing closure gaps GMWKC01
  // found already open at this dispatch's base commit -- caught by the same
  // non-decomposable closure assertion, not by the dynamic-import fix.
  "plugins/pipeline-core/hooks/guard-dispatch-budget.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-core.mjs",
  // 2026-11-17: dispatch-model-exception.mjs holds the PO-recorded model exception store and the
  // consumption rule; guard-dispatch.mjs and dispatch-model-enforcement.mjs import it, so it is
  // kernel by construction: a window covering it would let one edit decide which model a
  // dispatch is admitted on.
  "plugins/pipeline-core/lib/dispatch-model-exception.mjs",
  "plugins/pipeline-core/lib/plan-authority-staging-guard.mjs",
  "plugins/pipeline-core/lib/security-completeness-gate.mjs",
  "plugins/pipeline-core/lib/security-evidence-evaluator.mjs",
  "plugins/pipeline-core/lib/verify-evidence-path.mjs",
  "plugins/pipeline-core/lib/checkpoint-push-audit.mjs",
  "plugins/pipeline-core/lib/published-tag-push.mjs",
  "plugins/pipeline-core/lib/architecture-push-currency.mjs",
  "plugins/pipeline-core/scripts/pre-push-hook-install.mjs",
  // NVA-GS15-1: onboarding-staging-authoring.mjs is imported by both
  // guard-gate-strength.mjs and guard-lifecycle-ready.mjs (already kernel above), so it
  // is kernel by construction -- a GS-6 window covering it would let the first edit
  // change what either guard admits as the bootstrap-binding-required staging-authoring
  // write.
  "plugins/pipeline-core/lib/onboarding-staging-authoring.mjs",
  // NVA-INTAKEARGV-1: onboarding-argv-shapes.mjs holds the single declaration of the argv
  // shape guard-lifecycle-ready.mjs admits for every mutating onboarding command, reached
  // through both project-onboarding-v3.mjs modules (already kernel above). A GS-6 window
  // covering it would let the first edit widen what the guard admits -- which is exactly
  // the drift this module was created to make impossible.
  "plugins/pipeline-core/lib/onboarding-argv-shapes.mjs",
  // NVA-V22-KERNELCLOSURE (2026-08-28): GMWKC01's own single BFS run over the array
  // above already walks its ENTIRE reachable closure regardless of kernel-set
  // membership (it revisits every discovered node once, whether or not that node is
  // already listed), so this addition is the full gap in one pass, not a partial fix
  // needing a further round: guard-lifecycle-ready.mjs and both project-onboarding-v3.mjs
  // entries above (already kernel) reach the ruleset-freshness/pipeline-start-preflight
  // family below, which the walk had never reached before f7bfa43e fixed a
  // comment-parsing false positive that was crashing it first. Includes
  // scripts/po-human-approval.mjs -- the script the human uses to sign -- reached via
  // scripts/push-prepare.mjs.
  "plugins/pipeline-core/hooks/staleness-check.mjs",
  "plugins/pipeline-core/lib/bootstrap-payload-budget.mjs",
  "plugins/pipeline-core/lib/codex-host-plugin-list.mjs",
  "plugins/pipeline-core/lib/copy-safe-command.mjs",
  "plugins/pipeline-core/lib/public-core-observation.mjs",
  "plugins/pipeline-core/lib/public-core-origin-allowlist.mjs",
  "plugins/pipeline-core/lib/ruleset-source.mjs",
  "plugins/pipeline-core/lib/self-application-attestation-gate.mjs",
  "plugins/pipeline-core/lib/installed-plugin-attestation.mjs",
  "plugins/pipeline-core/lib/provenance-attestation.mjs",
  "plugins/pipeline-core/lib/provenance-envelope.mjs",
  "plugins/pipeline-core/lib/trusted-tool-resolution.mjs",
  "plugins/pipeline-core/lib/verify-selection.mjs",
  // The human signing command invokes portable export checks in child Node
  // processes. Their authority-critical transitive imports stay non-liftable.
  "plugins/pipeline-core/lib/architecture-effective-decisions.mjs",
  // 0.7 AC-19/A and AC-25 add first-party authority edges from existing
  // kernel readers. A maintenance window may not replace their decision
  // continuity, inherited-source proof, waiver or host-observation checks.
  "plugins/pipeline-core/lib/architecture-decision-continuity.mjs",
  "plugins/pipeline-core/lib/architecture-decision-waiver-store.mjs",
  "plugins/pipeline-core/lib/organization-architecture-source.mjs",
  "plugins/pipeline-core/lib/organization-architecture-source-store.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-observation.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-return.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/agent-model-registry.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-admission.mjs",
  "plugins/pipeline-core/lib/agy-host-observed-local-readback.mjs",
  "plugins/pipeline-core/lib/agy-host-observed-receipt.mjs",
  "plugins/pipeline-core/lib/agy-host-observed-store.mjs",
  "plugins/pipeline-core/lib/agy-final-return.mjs",
  "plugins/pipeline-core/lib/agy-session-authority.mjs",
  "plugins/pipeline-core/lib/agy-session-dispatch.mjs",
  "plugins/pipeline-core/lib/antigravity-execution-host.mjs",
  "plugins/pipeline-core/lib/critic-disposition-addendum.mjs",
  "plugins/pipeline-core/lib/portable-agy-authorship-export.mjs",
  "plugins/pipeline-core/lib/portable-critic-export.mjs",
  "plugins/pipeline-core/lib/role-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-core.mjs",
  "plugins/pipeline-core/lib/ruleset-update-policy-core.mjs",
  "plugins/pipeline-core/lib/pipeline-update-channel-core.mjs",
  "plugins/pipeline-core/lib/ruleset-freshness-core.mjs",
  "plugins/pipeline-core/scripts/installed-plugin-attestation-host.mjs",
  "plugins/pipeline-core/scripts/pipeline-update-channel.mjs",
  "plugins/pipeline-core/scripts/po-approval-request.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.mjs",
  "plugins/pipeline-core/scripts/dispatch-authorship-verify.mjs",
  "plugins/pipeline-core/scripts/portable-agy-authorship-export.mjs",
  "plugins/pipeline-core/scripts/portable-critic-export.mjs",
  "plugins/pipeline-core/scripts/push-gate-satisfiability.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/scripts/ruleset-freshness.mjs",
  "plugins/pipeline-core/scripts/ruleset-update-policy.mjs",
  // NVA-V25-DRIVERKERNEL (2026-08-29): a seventh gap, but a different SHAPE than the six
  // above -- GMWKC01's closure walk only follows edges FROM a kernel file outward
  // (kernel -> imported), so a module that instead IMPORTS a kernel module is structurally
  // invisible to it; GMWKC01 could never surface this on its own. push-init.mjs directly
  // imports push-gate-satisfiability.mjs and push-prepare.mjs (both kernel above), and its
  // own code constructs the `signatureCommand` object -- its own `note` text plus
  // push-prepare.mjs's `lines.authorize` -- handed to the PO as the exact text of the
  // human-attended push-authorization signature command (docs/push-release-flow.md). That
  // is the same class of artifact `po-human-approval.mjs` (already kernel above, "the
  // script the human uses to sign") produces; a corrupted push-init.mjs could substitute or
  // alter what the PO is shown before they ever run po-human-approval.mjs, without any
  // other kernel file needing to change. onboarding-init.mjs (the sibling driver, also
  // guard-admitted by name as DRIVER_SCRIPT) was considered and NOT added -- see the commit
  // message for the full reasoning; in short, it reaches project-onboarding-v3.mjs (already
  // kernel) only through a spawned subprocess, holds no domain knowledge of onboarding
  // semantics by design, and passes every collect-input/command payload through opaquely
  // rather than constructing any of the content itself, so it never sits upstream of a
  // human-signed approval ceremony the way push-init.mjs does.
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/lib/push-destination-policy.mjs",
  // NVA-V26-SIGNINGIMPORTERS (2026-08-29): an eighth gap, the same shape as the seventh
  // (importer, not import target -- the closure walk only follows edges FROM a kernel
  // file outward, so a module that instead IMPORTS a kernel module is structurally
  // invisible to it). signing-ceremony.mjs and po-approval-gate.mjs both statically
  // import and invoke po-human-approval.mjs's `runHumanApproval` (already kernel above,
  // "the script the human uses to sign") directly -- signing-ceremony.mjs's own header
  // states its passphrase prompt "behave[s] identically to running po-human-approval.mjs
  // sign-intent directly". A corrupted copy of either could substitute or alter what the
  // human is asked to confirm/sign, or misreport the outcome, without any other kernel
  // file needing to change -- the same class of risk push-init.mjs (seventh gap) already
  // closed for the text a corrupted driver could show before a signature, applied here to
  // the code that actually calls the signer. GMWKC01's own first run after this addition
  // found one further edge: signing-ceremony.mjs also imports the scripts/ CLI wrapper
  // `guard-maintenance-window.mjs` (distinct from the already-kernel lib/ module of the
  // same basename) to orchestrate the maintenance-window ceremony end to end -- every
  // first-party import that CLI itself makes was already kernel before this dispatch, so
  // adding it closes the walk in one further round.
  // NVA-V26-SIGNINGIMPORTERS class sweep: scripts/guard-human-override.mjs is the CLI
  // wrapper around lib/human-guard-override.mjs (already kernel above) -- it statically
  // imports and directly invokes that library's authorize/authorize-by-signature/plan
  // functions to arm a Human Guard Override capability, the same relationship
  // signing-ceremony.mjs and po-approval-gate.mjs have to po-human-approval.mjs, applied
  // to the HGO ceremony instead of the GMW/push ceremony. A corrupted copy could
  // misreport an authorization outcome or alter what is built for the human to sign. Its
  // only first-party import is lib/human-guard-override.mjs itself (already kernel), so
  // this addition closes in the same round it is added.
  "plugins/pipeline-core/scripts/guard-human-override.mjs",
  "plugins/pipeline-core/scripts/guard-maintenance-window.mjs",
  "plugins/pipeline-core/scripts/po-approval-gate.mjs",
  "plugins/pipeline-core/scripts/signing-ceremony.mjs",
  // NVA-CF-GMWKC-RETRY (2026-08-29): a ninth gap, reached transitively --
  // project-onboarding-v3.mjs (already kernel above) statically imports
  // pre-commit-hook-install.mjs, which was not yet listed. That file's own
  // dynamic `import()` edges (declared in DYNAMIC_IMPORT_EDGES,
  // guard-maintenance-window-kernel-closure.test.mjs, since its target directories are
  // install-time-bound paths, not literal specifiers the scanner can read) name
  // check-protected-path-integrity.mjs, also not yet listed -- its own static imports
  // (guard-gate-strength.mjs, protected-test-paths.mjs, entrypoint.mjs) are all already
  // kernel above, so no further hops are needed.
  "plugins/pipeline-core/scripts/pre-commit-hook-install.mjs",
  // NVA-B-COMMITMSG: project-onboarding-v3.mjs installs the finished-message
  // backstop. Its generated implementation dynamically imports the shared
  // commit-message policy and project-authority resolver, declared in the
  // closure test because both paths are install-time-bound.
  "plugins/pipeline-core/scripts/commit-msg-hook-install.mjs",
  "plugins/pipeline-core/scripts/check-protected-path-integrity.mjs",
  // Unrelated pre-existing gap GMWKC01 found already open at this dispatch's base
  // commit (see the "unrelated pre-existing gap" notes above for the same pattern):
  // onboarding-continuity.mjs and project-onboarding-v3.mjs (both already kernel
  // above) already imported this before this dispatch touched anything. Its own
  // first-party imports (yaml-lite.mjs, runner-profiles-v3.mjs, po-gate-authority.mjs,
  // project-authority.mjs, runner-profile-migration-v3.mjs) are all already kernel
  // above, so no further hops are needed.
  "plugins/pipeline-core/lib/onboarding-language-correction.mjs",
  // NVA-B-KERNELEDGE (2026-09-01): a tenth gap -- commit 54fb5006 gave
  // scripts/pre-commit-hook-install.mjs (already kernel above) a fourth dynamic
  // `import()` call site resolving to lib/handover-rotation.mjs (declared in
  // DYNAMIC_IMPORT_EDGES, guard-maintenance-window-kernel-closure.test.mjs, since
  // PLUGIN_LIB_DIR is an install-time-bound path, not a literal specifier the static
  // scanner can read), used to read the handover-file configuration ahead of the
  // commit-size check. Its own only first-party import, lib/project-authority.mjs, is
  // already kernel above, so no further hops are needed.
  "plugins/pipeline-core/lib/handover-rotation.mjs",
  // Consumer Verify is reached from the kernel evidence producer. Its generated
  // adapter dynamically imports the fixed plugin dispatcher; both ends remain
  // protected, and the closure suite binds that declared edge to the real URL.
  "plugins/pipeline-core/lib/consumer-baseline-verify.mjs",
  "plugins/pipeline-core/lib/consumer-verify.mjs",
  "plugins/pipeline-core/scripts/consumer-verify-check.mjs",
  // NVA-B-GMW-KERNEL-PRECEDENCE (2026-09-12): accepted Nova B packages added
  // imports below already-kernel enforcement modules. The dispatch-budget guard
  // now delegates its signed, serialized budget decision to dispatch-policy and
  // dispatch-budget-binding; the HGO library/CLI now delegate their durable
  // consumption event to the governance-HGO action/source pair. A window that
  // could rewrite any delegate could change the decision or evidence while
  // leaving the importing kernel byte-for-byte intact.
  "plugins/pipeline-core/lib/dispatch-budget-binding.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-binding-read.mjs", // C72 W6-DC2: the write-free home of the budget binding reads; dispatch-budget-binding.mjs and guard-dispatch-budget-core.mjs import it
  "plugins/pipeline-core/lib/dispatch-policy.mjs",
  "plugins/pipeline-core/lib/governance-hgo-consumption-action.mjs",
  "plugins/pipeline-core/lib/governance-hgo-consumption-source.mjs",
  // C30-6 (2026-11-16): guard-dispatch.mjs imports design-review-observation.mjs to count the readiness-review rounds that
  // never reached a receipt; a window that could rewrite it could hide an unreceipted round from the dispatch cap.
  "plugins/pipeline-core/lib/design-review-observation.mjs",
  // Nova B candidate promotion and evidence capture transitive closure (GMWKC01):
  // guard-lifecycle-ready.mjs imports capture-evidence.mjs;
  // push-prepare.mjs imports release-promotion-envelope.mjs.
  "plugins/pipeline-core/scripts/capture-evidence.mjs",
  "plugins/pipeline-core/lib/release-promotion-envelope.mjs",
  // Candidate 19 (D4b/E3): the record-only path set and the stable freshness codes are imported by the push gate sources above (GMWKC01).
  "plugins/pipeline-core/lib/record-only-paths.mjs",
  "plugins/pipeline-core/lib/evidence-freshness-codes.mjs",
  // Candidate 19 (G5): the runbook link of the first call of a standard command is imported by pipeline-state, the start preflight, push-prepare and push-init (GMWKC01).
  "plugins/pipeline-core/lib/runbook-link.mjs",
  // Candidate 19 (D4a): the push threat model decision is imported by pipeline-state.mjs and push-prepare.mjs (kernel above) and by the close coordinator.
  "plugins/pipeline-core/lib/push-threat-model-gate.mjs",
  // Candidate 22 closure repair (GMWKC01): modules that kernel files import since the candidate 22 chain and its follow-up build.
  "plugins/pipeline-core/lib/push-threat-model-materialize.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/scripts/repository-freshness.mjs",
  "plugins/pipeline-core/lib/generated-artefact-schema.mjs",
  "plugins/pipeline-core/lib/architecture-verdict-label.mjs",
  "plugins/pipeline-core/lib/critic-route-assurance.mjs",
  "plugins/pipeline-core/scripts/repository-mode-promote.mjs",
  // Candidate 19c closure repair (found by the kernel closure suite on the whole chain): the shared seal reader that continuity-state,
  // onboarding-continuity, plan-spec-state-v2, po-gate-authority-read and critical-action-authorization-read import; the carry-forward
  // reader (and the decision and gitleaks adapter it imports) that push-prepare and the pre-push hook load; the EPERM retry that the three
  // security readiness probes import (GMWKC01).
  "plugins/pipeline-core/lib/authority-seal-reader.mjs",
  "plugins/pipeline-core/lib/evidence-carry-forward-reader.mjs",
  "plugins/pipeline-core/lib/evidence-carry-forward.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks.mjs",
  "plugins/pipeline-core/scripts/security-readiness/probe-retry.mjs",
  // Candidate 19c (late-binding step 4): the seal plan decides what the plan approval seals; pipeline-state.mjs imports it (GMWKC01).
  // C71 U-S1 (ADR-0127 Decision 2): the PreToolUse dispatcher, its guard table and its in-process runner decide which guards run for a
  // tool call and with what verdict; a maintenance window may not change them. Not wired in hooks.json by this slice.
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs",
  "plugins/pipeline-core/hooks/pretool-guard-table.mjs",
  "plugins/pipeline-core/lib/guard-run.mjs",
  // The table imports the three evaluators below statically (their direct entries stay as they are); GMWKC01 demands them as kernel.
  "plugins/pipeline-core/hooks/guard-advisor-prohibition.mjs",
  "plugins/pipeline-core/hooks/guard-handover-size.mjs",
  "plugins/pipeline-core/hooks/guard-slicing.mjs",
  // C71 W-S2a: the dispatcher imports these four write-family guards lazily (a computed `import()` declared in the closure test); a window may not change them.
  "plugins/pipeline-core/hooks/guard-testpath.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.mjs",
  "plugins/pipeline-core/hooks/guard-onboarding-consent-lock.mjs",
  "plugins/pipeline-core/hooks/guard-el01-tripwire.mjs",
  // C71 R3a: the dispatcher now also loads gate-strength, worktree-isolation, git, push and dispatch lazily (guard-gate-strength.mjs and guard-dispatch.mjs are kernel
  // above); the modules those reach that were not kernel yet are listed here: the git guard's support and its recursive-delete policy, the three parts of the push guard,
  // and the libraries the git, push and worktree guards import.
  "plugins/pipeline-core/hooks/guard-worktree-isolation.mjs",
  "plugins/pipeline-core/hooks/guard-git.mjs",
  "plugins/pipeline-core/hooks/guard-git-support.mjs",
  "plugins/pipeline-core/hooks/recursive-delete-policy.mjs",
  "plugins/pipeline-core/hooks/guard-push.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-1.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-2.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-3.mjs",
  "plugins/pipeline-core/lib/worktree-count-check.mjs",
  "plugins/pipeline-core/lib/guard-override-ledger.mjs",
  "plugins/pipeline-core/lib/gh-cmd.mjs",
  "plugins/pipeline-core/lib/scratch-custody-report.mjs",
  "plugins/pipeline-core/lib/held-git-author.mjs",
  // Pre-existing closure gaps at the base of this slice (red before it, identical in the integration clone): kernel files import both (GMWKC01).
  "plugins/pipeline-core/lib/spec-user-guide-duty.mjs",
  "plugins/pipeline-core/lib/argument-findings.mjs",
  // ADR-0127 Decision 3 (C71-V): the bounded verdict receipt that windows-private-state, governance-scope and installed-plugin-attestation import.
  "plugins/pipeline-core/lib/verdict-receipt.mjs",
  // C71 AB: the receipt's write path, imported only by the dispatcher hook (a read-only script never reaches it).
  "plugins/pipeline-core/lib/verdict-receipt-record.mjs",
]);
