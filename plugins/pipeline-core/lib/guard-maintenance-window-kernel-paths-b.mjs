// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-maintenance-window-kernel-paths-b" (layer 0), split out of guard-maintenance-window.mjs.
export const KERNEL_PATHS_B = Object.freeze([
  "plugins/pipeline-core/lib/authority-seal-plan.mjs",
  // G28 read-only lifecycle admission invokes audit-pack.mjs as trusted Source.
  // Its publication-gate evidence dependency must remain protected as well.
  "plugins/pipeline-core/scripts/audit-pack.mjs",
  "plugins/pipeline-core/scripts/publication-gate-evidence.mjs",
  // Alfred architecture-adoption, design-advisory, and candidate verification closure (GMWKC01):
  "plugins/pipeline-core/lib/advisory-receipt.mjs",
  "plugins/pipeline-core/lib/architecture-adoption-authority.mjs",
  "plugins/pipeline-core/lib/architecture-adoption-orientation.mjs",
  "plugins/pipeline-core/lib/architecture-design.mjs",
  "plugins/pipeline-core/lib/architecture-map-scaffold.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-packet.mjs",
  "plugins/pipeline-core/lib/design-advisory-admission.mjs",
  "plugins/pipeline-core/lib/design-advisory-enforcement.mjs",
  "plugins/pipeline-core/lib/design-advisory-final-approval.mjs",
  "plugins/pipeline-core/lib/design-advisory-transaction.mjs",
  "plugins/pipeline-core/lib/governance-authority-resolver.mjs",
  "plugins/pipeline-core/lib/protected-baseline.mjs",
  "plugins/pipeline-core/scripts/architecture-adoption.mjs",
  "plugins/pipeline-core/scripts/architecture-fitness.mjs",
  "plugins/pipeline-core/scripts/architecture-remedy.mjs",
  "plugins/pipeline-core/scripts/check-clone-provisioning.mjs",
  "plugins/pipeline-core/scripts/generate-architecture-overview.mjs",
  "plugins/pipeline-core/scripts/governance-authority.mjs",
  "plugins/pipeline-core/scripts/module-inventory.mjs",
  "plugins/pipeline-core/scripts/rigor-floor.mjs",
  // Alfred candidate close audit and critic verification lifecycle closure (GMWKC01):
  "plugins/pipeline-core/lib/architecture-entry-readiness.mjs",
  "plugins/pipeline-core/lib/audit-bundle.mjs",
  "plugins/pipeline-core/lib/critic-packet-governance.mjs",
  "plugins/pipeline-core/lib/critic-review-lineage.mjs",
  "plugins/pipeline-core/lib/critic-review-lineage-core.mjs",
  "plugins/pipeline-core/lib/critic-verify-lifecycle.mjs",
  "plugins/pipeline-core/lib/critic-verify-lifecycle-read.mjs", // C72 W6-DC1: the write-free home of the consumed-course readers critic-verify-lifecycle.mjs and critic-review-lineage.mjs import
  "plugins/pipeline-core/lib/critic-evidence-carry.mjs",
  "plugins/pipeline-core/lib/administration-documentation-paths.mjs",
  "plugins/pipeline-core/lib/feature-close-audit-receipt.mjs",
  "plugins/pipeline-core/lib/governance-review-action.mjs",
  "plugins/pipeline-core/lib/organization-policy.mjs",
  "plugins/pipeline-core/lib/requirement-traceability.mjs",
  "plugins/pipeline-core/scripts/check-critic-skip-coverage.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-packet-preflight.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  // Modules imported by the Critic preflight, the session finalizer and the diagnostic producer
  // (GMWKC01): correction input bindings, required guardrails, and packet release.
  "plugins/pipeline-core/lib/critic-correction-input-bindings.mjs",
  "plugins/pipeline-core/lib/critic-packet-release.mjs",
  "plugins/pipeline-core/lib/critic-required-guardrails.mjs",
  // The dispatch guard hands a Goldfish exactly the verified bytes of a generated briefing file through
  // this module (D183): changing it could alter the prompt a dispatched agent receives.
  "plugins/pipeline-core/lib/briefing-file-reference.mjs",
  // The dispatch and lifecycle hooks load the opt-in authority trace writer through this module when
  // PIPELINE_AUTHORITY_TRACE=1 (Toolbox diagnosis): it runs inside kernel hook processes, so a window cannot change it.
  "plugins/pipeline-core/lib/authority-trace-hook.mjs",
  // The session Critic finalizer selects its admitted model through this
  // route resolver. Keep both the resolver and its dynamically loaded
  // host-managed bootstrap in the kernel: changing either could alter the
  // model/effort that receives a protected Critic packet.
  "plugins/pipeline-core/scripts/model-role-dispatch-select.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.mjs",
  // Intake and Critic admission are imported by kernel entry points and stay
  // protected alongside the closure documented for the 2026-09-21 refresh.
  "plugins/pipeline-core/lib/onboarding-initial-answers-state.mjs",
  "plugins/pipeline-core/lib/onboarding-initial-answers-transaction.mjs",
  "plugins/pipeline-core/lib/onboarding-later-language.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.mjs",
  // The damaged-course locator: the State writer admits a discard with a bound Result only on its finding.
  "plugins/pipeline-core/lib/course-evidence-gap.mjs",
  // The selector/bootstrap and protected design gates are transitively closed
  // over these authorities, host observations, evidence readers, and their
  // sandbox contract. A maintenance window must not rewrite the route, its
  // local admission proof, or the read-only readiness evidence it consumes.
  "plugins/pipeline-core/lib/design-workflow-package.mjs",
  "plugins/pipeline-core/lib/design-workflow-approval.mjs",
  "plugins/pipeline-core/lib/advisory-attempt-trail.mjs",
  "plugins/pipeline-core/lib/model-role-host-session.mjs",
  "plugins/pipeline-core/lib/model-role-host-identity.mjs",
  "plugins/pipeline-core/lib/model-role-host-store.mjs",
  "plugins/pipeline-core/lib/model-role-route-source.mjs",
  "plugins/pipeline-core/lib/model-role-approved-policy.mjs",
  "plugins/pipeline-core/lib/model-role-host-observations.mjs",
  "plugins/pipeline-core/lib/model-role-v3-baseline.mjs",
  "plugins/pipeline-core/lib/model-role-session.mjs",
  "plugins/pipeline-core/lib/model-role-dispatch.mjs",
  "plugins/pipeline-core/lib/antigravity-model-host-observation.mjs",
  "plugins/pipeline-core/lib/claude-model-host-observation.mjs",
  "plugins/pipeline-core/lib/codex-model-host-observation.mjs",
  "plugins/pipeline-core/lib/design-readiness-host-evidence.mjs",
  "plugins/pipeline-core/lib/physical-scratch-boundary.mjs",
  "plugins/pipeline-core/lib/lifecycle-denial-loop.mjs",
  "plugins/pipeline-core/lib/advisory-route-selection.mjs",
  "plugins/pipeline-core/lib/codex-host-output-custody.mjs",
  "plugins/pipeline-core/lib/codex-readiness-host-record.mjs",
  "plugins/pipeline-core/lib/codex-host-process-journal.mjs",
  "plugins/pipeline-core/lib/codex-host-process-launcher.mjs",
  "plugins/pipeline-core/lib/codex-host-process-exec-worker.mjs",
  "plugins/pipeline-core/lib/codex-host-process-supervisor.mjs",
  "plugins/pipeline-core/lib/codex-readiness-ownership-verifier.mjs",
  "plugins/pipeline-core/lib/codex-design-readiness-host-store.mjs",
  "plugins/pipeline-core/lib/codex-readiness-finalization.mjs",
  "plugins/pipeline-core/lib/codex-isolated-structured-host.mjs",
  "plugins/pipeline-core/lib/codex-tool-free-design-readiness.mjs",
  "plugins/pipeline-core/lib/design-readiness-hashes.mjs",
  "plugins/pipeline-core/scripts/codex-design-readiness-host.mjs",
  "plugins/pipeline-core/scripts/codex-design-readiness-bootstrap.mjs",
  "plugins/pipeline-core/scripts/tool-identity.mjs",
  "plugins/pipeline-core/lib/advisory-lifecycle-v2.mjs",
  "plugins/pipeline-core/lib/sandboxed-readonly-duty.mjs",
  "plugins/pipeline-core/lib/codex-sandbox-compatibility.mjs",
  "plugins/pipeline-core/lib/design-readiness-runner-host-store.mjs",
  "plugins/pipeline-core/scripts/codex-sandbox-select.mjs",
  "plugins/pipeline-core/lib/sandbox-failure.mjs",
  // Initial Advisor execution/course and versioned final-package authority closure.
  "plugins/pipeline-core/lib/advisory-receipt-assurance.mjs",
  "plugins/pipeline-core/lib/codex-advisor-admission.mjs",
  "plugins/pipeline-core/lib/codex-advisor-execution.mjs",
  "plugins/pipeline-core/lib/codex-advisor-host-record.mjs",
  "plugins/pipeline-core/lib/codex-advisor-host-store.mjs",
  "plugins/pipeline-core/lib/codex-advisor-request.mjs",
  "plugins/pipeline-core/lib/design-advisor-course-store.mjs",
  "plugins/pipeline-core/lib/design-advisor-course.mjs",
  "plugins/pipeline-core/lib/design-advisor-provenance.mjs",
  "plugins/pipeline-core/lib/design-advisory-coordinator-v2.mjs",
  "plugins/pipeline-core/lib/design-advisory-coordinator.mjs",
  "plugins/pipeline-core/lib/design-workflow-package-v2.mjs",
  "plugins/pipeline-core/lib/native-initial-advisor-execution.mjs",
  "plugins/pipeline-core/lib/readiness-advisor-context-v2.mjs",
  "plugins/pipeline-core/lib/runner-readiness-request.mjs",
  "plugins/pipeline-core/schemas/pipeline.design-workflow-package.v2.json",
  "plugins/pipeline-core/scripts/codex-design-advisor-bootstrap.mjs",
  "plugins/pipeline-core/scripts/codex-design-advisor-host.mjs",
  // Alfred shared governance, lifecycle and retirement roots with canonical transitive closure.
  "plugins/pipeline-core/hooks/git-dangerous-policy.mjs",
  "plugins/pipeline-core/hooks/hook-governance-admission.mjs",
  "plugins/pipeline-core/lib/advisory-coordinator.mjs",
  "plugins/pipeline-core/lib/advisory-decision-event.mjs",
  "plugins/pipeline-core/lib/antigravity-json-spans.mjs",
  "plugins/pipeline-core/lib/antigravity-plugin-topology.mjs",
  "plugins/pipeline-core/lib/antigravity-topology-refresh-host.mjs",
  "plugins/pipeline-core/lib/git-hook-footprint.mjs",
  "plugins/pipeline-core/lib/git-hook-runtime-snapshot.mjs",
  "plugins/pipeline-core/lib/git-hook-snapshot-admission.mjs",
  "plugins/pipeline-core/lib/governance-scope.mjs",
  "plugins/pipeline-core/lib/project-pipeline-footprint.mjs",
  "plugins/pipeline-core/lib/project-uninstall-contract.mjs",
  "plugins/pipeline-core/lib/project-uninstall.fixture.mjs",
  "plugins/pipeline-core/lib/project-uninstall.mjs",
  "plugins/pipeline-core/lib/project-uninstall-workspace.mjs",
  "plugins/pipeline-core/lib/runtime-projection-removal.mjs",
  "plugins/pipeline-core/schemas/pipeline.governance-scope.v1.json",
  "plugins/pipeline-core/schemas/project-uninstall-journal.schema.json",
  "plugins/pipeline-core/schemas/project-uninstall-plan.schema.json",
  "plugins/pipeline-core/schemas/project-uninstall-request.schema.json",
  "plugins/pipeline-core/scripts/advisory-host-bridge.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.mjs",
  "plugins/pipeline-core/scripts/check-artifact-topology.mjs",
  "plugins/pipeline-core/scripts/codex-advisory-app-server.mjs",
  "plugins/pipeline-core/scripts/codex-host-advisor-route.mjs",
  "plugins/pipeline-core/scripts/codex-sandbox-preflight.mjs",
  "plugins/pipeline-core/scripts/codex-sandbox-runtime.mjs",
  "plugins/pipeline-core/scripts/design-advisory-admission.mjs",
  "plugins/pipeline-core/scripts/design-advisory-coordinator.mjs",
  "plugins/pipeline-core/scripts/host-advisor-workspace.mjs",
  "plugins/pipeline-core/scripts/project-activation.mjs",
  "plugins/pipeline-core/scripts/project-uninstall.mjs",
  "plugins/pipeline-core/scripts/sandboxed-readonly-host-bridge.mjs",
  // Append-only declarative registrations consume supplementary completion policy.
  "harness/scripts/verify-case-completion-augmentation.mjs",
  "harness/scripts/verify-case-completion-augmentation.test.mjs",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "plugins/pipeline-core/lib/verify-case-completion-receipt.mjs",
  "harness/scripts/check-verify-suite-registration.mjs",
  "plugins/pipeline-core/lib/test-case-completion.mjs",
  // Enrollment retirement coordinator and its exact project/plugin schema mirrors.
  "plugins/pipeline-core/lib/enrollment-retirement-coordinator.mjs",
  "schemas/pipeline.enrollment-retirement-archive.v1.json",
  "plugins/pipeline-core/schemas/pipeline.enrollment-retirement-archive.v1.json",
  "schemas/pipeline.enrollment-retirement-coordinator.v1.json",
  "plugins/pipeline-core/schemas/pipeline.enrollment-retirement-coordinator.v1.json",
  "schemas/pipeline.enrollment-retirement-result.v1.json",
  "plugins/pipeline-core/schemas/pipeline.enrollment-retirement-result.v1.json",
  "schemas/pipeline.enrollment-retirement-inspection.v1.json",
  "plugins/pipeline-core/schemas/pipeline.enrollment-retirement-inspection.v1.json",
  "schemas/pipeline.plan-invalidation.v1.json",
  "plugins/pipeline-core/schemas/pipeline.plan-invalidation.v1.json",
  "schemas/pipeline.enrollment-git-creation-plan.v1.json",
  "plugins/pipeline-core/schemas/pipeline.enrollment-git-creation-plan.v1.json",
  "schemas/pipeline.enrollment-git-creation-barrier.v1.json",
  "plugins/pipeline-core/schemas/pipeline.enrollment-git-creation-barrier.v1.json",
  "schemas/pipeline.enrollment-git-removal-barrier.v1.json",
  "plugins/pipeline-core/schemas/pipeline.enrollment-git-removal-barrier.v1.json",
  "schemas/pipeline.enrollment-git-creation.v1.json",
  "plugins/pipeline-core/schemas/pipeline.enrollment-git-creation.v1.json",
  // Actual signed-hook and family-consent/host import closure (GMWKC01).
  // These decision dependencies cannot be changed through a maintenance window.
  "plugins/pipeline-core/lib/passive-read-policy.mjs",
  // D210: the passive read policy imports this declaration carrier (sealed private host skill-catalog record).
  "plugins/pipeline-core/lib/host-skill-catalog.mjs",
  "plugins/pipeline-core/lib/intake-material-reference.mjs",
  "plugins/pipeline-core/scripts/check-private-identifiers.mjs",
  "plugins/pipeline-core/lib/model-family-authority.mjs",
  "plugins/pipeline-core/lib/model-family-execution.mjs",
  "plugins/pipeline-core/lib/model-family-invocation.mjs",
  "plugins/pipeline-core/lib/model-family-runtime-host.mjs",
  "plugins/pipeline-core/lib/model-family-route-source.mjs",
  "plugins/pipeline-core/lib/model-family-host-store.mjs",
  "plugins/pipeline-core/lib/model-family-latest-selection.mjs",
  // ALFRED-QP5 (GMWKC01 closure repair): the first-party import closure had drifted open again. The nine modules below are statically imported,
  // directly or one hop further, by kernel files already listed above, so they run inside those files' process with their authority:
  // guard-lifecycle-ready.mjs -> claude-task-output-read-scope (the one file the guarded reader exposes); onboarding-continuity.mjs ->
  // bound-design-line-endings, design-authoring; both project-onboarding-v3.mjs -> claude-initial-prompt-pointer, claude-intake-prompt-capture;
  // scripts/pipeline-state.mjs -> runtime-handover-projection; scripts/po-human-approval.mjs (the script the human signs with) ->
  // model-family-approval-request -> model-family-discovery; scripts/check-critic-skip-coverage.mjs -> check-runner-manifest-parity.
  // The walk was run to a fixed point: these nine add no further first-party hop. A GS-6 window must not be able to rewrite any of them.
  "plugins/pipeline-core/lib/bound-design-line-endings.mjs",
  "plugins/pipeline-core/lib/claude-initial-prompt-pointer.mjs",
  "plugins/pipeline-core/lib/claude-intake-prompt-capture.mjs",
  "plugins/pipeline-core/lib/claude-task-output-read-scope.mjs",
  "plugins/pipeline-core/lib/design-authoring.mjs",
  "plugins/pipeline-core/lib/model-family-discovery.mjs",
  "plugins/pipeline-core/lib/runtime-handover-projection.mjs",
  "plugins/pipeline-core/scripts/check-runner-manifest-parity.mjs",
  "plugins/pipeline-core/scripts/model-family-approval-request.mjs",
  // S2-70 (guard split, plan s2-guard-split-plan.md section 3): the 22 modules extracted from
  // hooks/guard-lifecycle-ready.mjs (already kernel above). The lane verdicts moved verbatim out
  // of that file into these modules, so they carry the same authority and a GS-6 window must not
  // be able to rewrite any of them. Their first-party imports outside lib/guard are the ones the
  // monolith already had (all kernel above); the layer DAG among them is pinned by
  // lib/guard/guard-split-contract.test.mjs.
  "plugins/pipeline-core/lib/guard/bootstrap-receipt.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/constants.mjs",
  "plugins/pipeline-core/lib/guard/denial-route.mjs",
  "plugins/pipeline-core/lib/guard/denial-telemetry.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/dispatch-record-lane.mjs",
  "plugins/pipeline-core/lib/guard/entry-gates.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/guard/gate-strength-lane.mjs",
  "plugins/pipeline-core/lib/guard/grammar-denials.mjs",
  "plugins/pipeline-core/lib/guard/lifecycle-gate.mjs",
  "plugins/pipeline-core/lib/guard/path-containment.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/rebase-lane.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-onboarding.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/state-path-shell-write.mjs",
  "plugins/pipeline-core/lib/guard/verdict.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  // CLOSURE-REPAIR (Ruling 86/86a, GMWKC01): the first-party import closure had drifted open again. These fifteen modules are imported,
  // directly or one hop further, by kernel files listed above, so they run inside those files' process with their authority; a GS-6
  // window must not be able to rewrite any of them. The walk was run to a fixed point with the corrected DYNAMIC_IMPORT_EDGES table
  // (pre-push-hook-install 8 sites; pipeline-start-preflight, toolchain-preflight and guard-human-override declared, including the
  // computed site import(HOOK_INSTALLERS[id]) whose three alternatives are already kernel): the second iteration adds nothing (372 -> 387).
  // Measurement: evidence/CLOSURE-REPAIR-M-20261009/fixpoint.txt. Sorted by path.
  "plugins/pipeline-core/lib/agy-central-refresh.mjs",
  "plugins/pipeline-core/lib/agy-central-snapshot.mjs",
  "plugins/pipeline-core/lib/agy-start-hint.mjs",
  "plugins/pipeline-core/lib/checkpoint-push-approval.mjs",
  "plugins/pipeline-core/lib/continuity-authority-drift.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization.mjs",
  "plugins/pipeline-core/lib/fs-durability.mjs",
  "plugins/pipeline-core/lib/git-null-device.mjs",
  "plugins/pipeline-core/lib/guard/env-dump-lane.mjs",
  "plugins/pipeline-core/lib/guard/control-plane-script-scan.mjs",
  // C71 G2 (ADR-0119 addendum 2026-11-29): the scratch-script write scan decides what an admitted `node scratch/<path>.mjs` may write; critic-zone is the signed-zone reader the high-risk Critic route imports.
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.mjs",
  "plugins/pipeline-core/lib/critic-zone.mjs",
  "plugins/pipeline-core/lib/hardened-private-directory.mjs",
  "plugins/pipeline-core/lib/hardened-read-only-fd.mjs", // C72 W6-DC2: the one read-only open (O_RDONLY|O_NOFOLLOW), proven by GST33c; guard-dispatch-budget-core.mjs imports it
  "plugins/pipeline-core/lib/hook-currentness.mjs",
  // Candidate 29e (ADR-0103, GMWKC01): the toolchain preflight imports the Trivy adapter's trigger rule and the Trivy readiness probe.
  "plugins/pipeline-core/scripts/security-adapters/trivy.mjs",
  "plugins/pipeline-core/scripts/security-readiness/gitleaks-readiness.mjs",
  "plugins/pipeline-core/scripts/security-readiness/osv-scanner-readiness.mjs",
  "plugins/pipeline-core/scripts/security-readiness/semgrep-readiness.mjs",
  "plugins/pipeline-core/scripts/security-readiness/trivy-readiness.mjs",
  "plugins/pipeline-core/scripts/toolchain-preflight.mjs",
  // Approved design retirement and actual imported-module closure: these modules
  // execute with kernel authority and remain unreachable through maintenance windows.
  "plugins/pipeline-core/lib/design-approval-binding.mjs",
  "plugins/pipeline-core/lib/design-consistency-check.mjs",
  "plugins/pipeline-core/lib/design-review-receipt.mjs",
  // GMWKC01: imported by the kernel file hooks/guard-gate-strength.mjs.
  "plugins/pipeline-core/lib/design-review-receipt-write-guard.mjs",
  "plugins/pipeline-core/lib/rebind-approval.mjs",
  "plugins/pipeline-core/lib/retired-design-codes.mjs",
  // closure repair ALF-C-P3-01D: modules reached from kernel roots
  "plugins/pipeline-core/config/interruption-registry.v1.json",
  "plugins/pipeline-core/lib/administrative-commit-policy.mjs",
  "plugins/pipeline-core/lib/afk-assumption-mode.mjs",
  "plugins/pipeline-core/lib/afk-capability-worker.mjs",
  "plugins/pipeline-core/lib/afk-git-adapter.mjs",
  "plugins/pipeline-core/lib/afk-isolated-repository-custody.mjs",
  "plugins/pipeline-core/lib/afk-ledger.mjs",
  "plugins/pipeline-core/lib/afk-review.mjs",
  "plugins/pipeline-core/lib/afk-transaction-host.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-execution.mjs",
  "plugins/pipeline-core/lib/agy-item-delivery.mjs",
  "plugins/pipeline-core/lib/architecture-prospective-materialization.mjs",
  "plugins/pipeline-core/lib/admission-deadline.mjs",
  "plugins/pipeline-core/lib/admission-progress.mjs",
  "plugins/pipeline-core/lib/backlog-state.mjs",
  "plugins/pipeline-core/lib/calibration-verify-commit-transition.mjs",
  "plugins/pipeline-core/lib/claude-hook-session-owner.mjs",
  "plugins/pipeline-core/lib/codex-advisor-binding-diagnostic.mjs",
  "plugins/pipeline-core/lib/controlled-continuity-method-dispatch.mjs",
  "plugins/pipeline-core/lib/controlled-method-dispatch-observation.mjs",
  "plugins/pipeline-core/lib/critic-accepted-contract.mjs",
  // C20 (GMWKC01): three leaf modules the candidate-20 chain made kernel imports. path-spelling.mjs (the separator sweep: five
  // guard/ modules spell paths through it), security-close-status.mjs (G20-25: security-completeness-gate.mjs reads the four
  // close states from it) and spec-journey-coverage.mjs (G20-27: plan-handoff-readiness.mjs reads the per-criterion journey
  // coverage from it; its one first-party import, critic-accepted-contract.mjs, is listed above). None imports further first-party code.
  "plugins/pipeline-core/lib/path-spelling.mjs",
  "plugins/pipeline-core/lib/security-close-status.mjs",
  "plugins/pipeline-core/lib/spec-journey-coverage.mjs",
  // C20 G20-30 (GMWKC01): the answered-value readback the onboarding asks consult before asking again, and the bounded
  // signed-proof wait every PO signing step (design approval, push approval, override, bootstrap acknowledgement) names.
  "plugins/pipeline-core/lib/answered-intake-values.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  // C20 G20-39 (GMWKC01): the Critic Source-return producer the finalizer reads (session-critic-finalizer.mjs) and the PO
  // acknowledgement of a caller-authored Critic the close gate and pipeline-state read. Their first-party imports
  // (critic-packet-preflight-read.mjs, schema-lite.mjs, critical-action-authorization.mjs) are already listed.
  "plugins/pipeline-core/lib/critic-source-return.mjs",
  // C20e G20-72 (GMWKC01): the read-only split/merge library the Critic preflight, the packet admission, the Source-return producer and the finalizer's origin gate import.
  // Its first-party imports (review-economy.mjs, schema-lite.mjs) are already listed.
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-acknowledgement.mjs",
  // C20 G20-42 (GMWKC01): the consumer release route project-onboarding-v3.mjs imports (VERSION target, release preflight,
  // annotated version tag). Its first-party imports are already listed.
  "plugins/pipeline-core/lib/consumer-release.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch-read.mjs", // C72 W6-DC1: critic-generic-batch.mjs and critic-generic-batch-support.mjs import it
  "plugins/pipeline-core/lib/critic-verify-readiness.mjs",
  "plugins/pipeline-core/lib/darwin-native-process-observer.mjs",
  "plugins/pipeline-core/lib/design-decision-bindings.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-launch-observation.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-launch-observation-read.mjs", // C72 W6-DC2: dispatch-budget-launch-observation.mjs imports it
  "plugins/pipeline-core/lib/doc-reader-documentation-snapshot.mjs",
  "plugins/pipeline-core/lib/doc-reader-plan-scope.mjs",
  "plugins/pipeline-core/lib/historical-fresh-review-admission.mjs",
  // D216 option A (D219): the read halves the dispatch preflight imports. Each is first-party code reached from an
  // already-kernel module, so the closure rule requires it here; they carry no write API (GST33 pins that).
  "plugins/pipeline-core/lib/critic-packet-preflight-read.mjs",
  "plugins/pipeline-core/lib/critic-verify-readiness-read.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization-read.mjs",
  "plugins/pipeline-core/lib/critical-human-proof-policy-read.mjs",
  "plugins/pipeline-core/lib/po-gate-authority-read.mjs",
  "plugins/pipeline-core/lib/po-human-approval-read.mjs",
  "plugins/pipeline-core/lib/project-authority-read.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
  "plugins/pipeline-core/lib/session-critic-finalizer-read.mjs",
  "plugins/pipeline-core/lib/interruption-promotion.mjs",
  "plugins/pipeline-core/lib/interruption-receipt-store.mjs",
  "plugins/pipeline-core/lib/interruption-receipts.mjs",
  "plugins/pipeline-core/lib/invocation-reliability.mjs",
  "plugins/pipeline-core/lib/local-supervisor-state.mjs",
  "plugins/pipeline-core/lib/local-worker-pool.mjs",
  "plugins/pipeline-core/lib/local-worker-supervisor.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-managed-authority-support.mjs",
  "plugins/pipeline-core/lib/native-platform-process-observer.mjs",
  "plugins/pipeline-core/lib/owned-continuity-verification.mjs",
  "plugins/pipeline-core/lib/project-calibration-identity.mjs",
  "plugins/pipeline-core/lib/publication-review-requirement.mjs",
  "plugins/pipeline-core/lib/rigor-lifecycle.mjs",
  // Closure additions 2026-10-21 (GMWKC01): first-party imports of kernel paths that were never listed.
  // lost-binding <- session-cleanup-recovery; observers <- native-goldfish-host-state; owned-files <- push/commit writers; orphan-member-step <- onboarding-continuity;
  // budget-notice <- hooks/guard-dispatch-budget; answered-receipt <- scripts/advisory-host-bridge; sandbox-probe <- scripts/pipeline-start-preflight; admitted-consult (ALF-K32) <- scripts/advisory-host-bridge.
  "plugins/pipeline-core/lib/advisory-answered-receipt.mjs",
  "plugins/pipeline-core/scripts/advisory-admitted-consult.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  // C33-LAY-GUARD2 (layering): the grammar-denials data module moved to lib (the guard file re-exports it); imported by guard/grammar-denials.mjs.
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/dispatch-model-enforcement.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-notice.mjs",
  // C29e T10: parallel-reminder <- hooks/guard-dispatch-budget (every-N context line).
  "plugins/pipeline-core/lib/parallel-reminder.mjs",
  "plugins/pipeline-core/lib/node-sandbox-probe.mjs", "plugins/pipeline-core/lib/onboarding-driver-output.mjs",
  "plugins/pipeline-core/lib/pipeline-owned-files.mjs",
  // C70-A3: the read-only resume receipt reader the clean-tree check of the signing ceremony uses (pipeline-owned-files <- resume-hint-receipt).
  "plugins/pipeline-core/lib/resume-hint-receipt.mjs",
  "plugins/pipeline-core/lib/session-authority-observers.mjs",
  "plugins/pipeline-core/lib/session-authority-orphan-member-step.mjs",
  "plugins/pipeline-core/lib/session-cleanup-lost-binding.mjs",
  "plugins/pipeline-core/lib/session-authority-domain-owner.mjs",
  "plugins/pipeline-core/lib/session-authority-registry.mjs",
  "plugins/pipeline-core/lib/session-power-owned-lifecycle.mjs",
  "plugins/pipeline-core/lib/session-power.mjs",
  "plugins/pipeline-core/lib/session-requester-bridge.mjs",
  // Candidate 33 (SP-SRB-1): the four part files session-requester-bridge.mjs imports after its split.
  "plugins/pipeline-core/lib/session-requester-bridge-child.mjs",
  "plugins/pipeline-core/lib/session-requester-bridge-continuity.mjs",
  "plugins/pipeline-core/lib/session-requester-bridge-core.mjs",
  "plugins/pipeline-core/lib/session-requester-bridge-owner-route.mjs",
  "plugins/pipeline-core/lib/slice-queue.mjs",
  "plugins/pipeline-core/lib/slice-queue-location.mjs",
  "plugins/pipeline-core/lib/source-digest-memo.mjs",
  "plugins/pipeline-core/lib/verify-owning-controller-route.mjs",
  "plugins/pipeline-core/lib/verify-resume.mjs",
  "plugins/pipeline-core/lib/verify-suite-registration.mjs",
  "plugins/pipeline-core/lib/windows-native-process-observer.mjs",
  "plugins/pipeline-core/lib/windows-owned-authority-backend.mjs",
  "plugins/pipeline-core/lib/windows-authority-readiness.mjs",
  "plugins/pipeline-core/lib/windows-process-identity.mjs",
  "plugins/pipeline-core/lib/windows-requester-runtime.mjs",
  "plugins/pipeline-core/scripts/architecture-baseline.mjs",
  "plugins/pipeline-core/scripts/check-critic-bound-verify.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/lib/pipeline-actor-assignment.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.mjs",
  "plugins/pipeline-core/scripts/onboarding-consent-mark.mjs",
  "plugins/pipeline-core/scripts/owning-verification-controller.mjs",
  "plugins/pipeline-core/scripts/report-interruptions.mjs",
  "plugins/pipeline-core/scripts/session-power-controller.mjs",
  // closure repair ALF-C-P3-01D (second pass): modules reached via the first pass additions
  "plugins/pipeline-core/lib/observation-doc-classification.mjs",
  "plugins/pipeline-core/lib/staged-observation-doc-classification.mjs",
  "plugins/pipeline-core/scripts/osv-deadline-disconnect-controls.mjs",
  "plugins/pipeline-core/scripts/osv-guard-refusal-controls.mjs",
  "plugins/pipeline-core/scripts/osv-owned-file-controls.mjs",
  "plugins/pipeline-core/scripts/osv-suite-source-controls.mjs",
  "plugins/pipeline-core/scripts/owning-verification-controller-controls.mjs",
  // closure repair ALF-F1 (GMWKC01): modules imported by kernel files that had drifted out of the list.
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  // Candidate 33 (L2-dispatch): the briefing route binding of guard-dispatch.mjs and the launch-observation pieces of guard-dispatch-budget.mjs live in lib/ and the hooks import them.
  "plugins/pipeline-core/lib/guard-dispatch-core.mjs",
  "plugins/pipeline-core/lib/guard-dispatch-budget-core.mjs",
  // Candidate 33 (PS first cut, L3-publication): modules the kernel scripts push-prepare.mjs and pipeline-state.mjs import since their shared code moved into lib/.
  "plugins/pipeline-core/lib/push-prepare-core.mjs",
  "plugins/pipeline-core/lib/pipeline-state-core.mjs",
  // Candidate 33 (SP-PO3-1, HG first cut): the onboarding recovery block and the override patch-envelope converter live in lib files their kernel-listed facades import.
  "plugins/pipeline-core/lib/project-onboarding-v3-core.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-recovery-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-patch-core.mjs",
  // Candidate 33 (PS second cut): the accepted-delivery-contract reader, the plan-approval observer and the critic accepted-contract implementation live in lib/ and the kernel-listed script and facade import them.
  "plugins/pipeline-core/lib/critic-accepted-contract-core.mjs",
  "plugins/pipeline-core/lib/pipeline-state-accepted-contract-core.mjs",
  "plugins/pipeline-core/lib/pipeline-state-accepted-contract-read.mjs", // C72 W6-DC2: pipeline-state-accepted-contract-core.mjs imports it
  "plugins/pipeline-core/lib/pipeline-state-plan-approval-core.mjs",
  // Candidate 33 (trust-anchor slice 1, ADR-0108): the leaf owner slot of the state-authority write seam; the kernel-listed facade scripts/pipeline-state.mjs claims it at load and lib/onboarding-continuity.mjs starts the sanctioned State run through it.
  "plugins/pipeline-core/lib/pipeline-state-authority-owner-slot.mjs",
  // Candidate 33 (trust-anchor slice 2, ADR-0108): the owner core of the state-authority write seam holds the invocation cell, the calibration witness and the owner port; the kernel-listed facade scripts/pipeline-state.mjs reaches the cell through that port and the kernel-listed lib/calibration-verify-commit-transition.mjs reads the witness inspector from it.
  "plugins/pipeline-core/lib/pipeline-state-authority-core.mjs",
  // Candidate 33 (trust-anchor slice 3, ADR-0108): the writer-lock cluster (the continuity lock path, the lock record parser, the acquisition of the lock and the set of lock objects with its one reader) lives in lib/; the kernel-listed facade scripts/pipeline-state.mjs imports it and passes on its lock names, and lib/onboarding-continuity.mjs reaches the inspector through that facade.
  "plugins/pipeline-core/lib/pipeline-state-authority-lock-core.mjs",
  // Candidate 33 (L3-rest edge 3): the ceremony-owner seam of po-human-approval.mjs (the operation map and the three owned-operation functions) lives in lib/ and the kernel-listed script registers its executor with it.
  "plugins/pipeline-core/lib/po-human-approval-ceremony-core.mjs",
  // Candidate 33 (layering guard imports): the attended-human signing command list the guard reads lives in lib/ and the kernel-listed script re-exports it.
  "plugins/pipeline-core/lib/po-human-approval-commands-core.mjs",
  // Candidate 33 (layering guard catalogue/receipt/tool identity): the owning-course task-source reader, the dispatched-subagent identity resolver and the tool-identity helpers live in lib/ and the kernel-listed guard files, hook and scripts import or re-export them.
  "plugins/pipeline-core/lib/owning-verification-controller-core.mjs",
  "plugins/pipeline-core/lib/subagent-identity-core.mjs",
  "plugins/pipeline-core/lib/tool-identity-core.mjs",
  // Candidate 33 (layering preflight dependencies): the clone-provisioning check and the installed-plugin attestation host code live in lib/ and the kernel-listed preflight and the two facade scripts import or re-export them.
  "plugins/pipeline-core/lib/check-clone-provisioning-core.mjs",
  "plugins/pipeline-core/lib/installed-plugin-attestation-host-core.mjs",
  // Candidate 33 (layering preflight observer): the preflight observer and its declaration closure live in lib/ cores; the kernel-listed preflight script imports and re-exports them, and the kernel-listed guard file lib/guard/command-catalogue.mjs imports the observer core.
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-hooks-core.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-plugin-core.mjs",
  // Candidate 70 (C70 Q, X3): the synchronous spawn helper that closes stdin; the kernel-listed preflight, probe and tool-identity files import it.
  "plugins/pipeline-core/lib/sync-process.mjs",
  // Candidate 70 (C70 T, X2, G9): the browser capability readback the kernel-listed preflight imports; its one write is the private-state writer lib/private-boundary.mjs already admits.
  "plugins/pipeline-core/lib/browser-capability-readback.mjs",
  // Candidate 33 (kernel blind spot, plan T25): the kernel script scripts/codex-app-server-health.mjs spawns this script through a
  // process shape the closure suite's spawn scanner does not model; it imports only node: builtins and is listed so a window cannot lift it.
  "plugins/pipeline-core/scripts/codex-app-server-model-probe.mjs",
  // Candidate 33 (L3-rest edge 2): the pre-commit hook installer code lives in lib/ and the kernel-listed script re-exports it.
  "plugins/pipeline-core/lib/pre-commit-hook-install-core.mjs",
  "plugins/pipeline-core/lib/advisor-prohibition-binding.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-route-record.mjs",
  "plugins/pipeline-core/lib/fanout-ledger.mjs",
  // ALF-K39 (GMWKC01): guard-dispatch.mjs spawns the liveness script, which imports the readback module.
  "plugins/pipeline-core/lib/dispatch-record-liveness.mjs", "plugins/pipeline-core/scripts/dispatch-record-liveness.mjs",
  "plugins/pipeline-core/lib/plan-approval-device-rebind.mjs", "plugins/pipeline-core/lib/project-onboarding-v3-author-identity.mjs", "plugins/pipeline-core/lib/plan-handoff-readiness.mjs", "plugins/pipeline-core/lib/authority-restore.mjs",
  // Candidate 28 (GMWKC01): imports added by candidates 26 and 27.
  "plugins/pipeline-core/lib/observation-governance-bootstrap.mjs", "plugins/pipeline-core/lib/critic-round-pass.mjs",
  // Candidate 28c (GMWKC01): the SBOM modules lib/audit-bundle.mjs and scripts/po-human-approval.mjs import.
  "plugins/pipeline-core/lib/sbom-close.mjs", "plugins/pipeline-core/lib/sbom-manifest.mjs",
  "plugins/pipeline-core/lib/sbom-node-adapter.mjs", "plugins/pipeline-core/lib/sbom-override-authority.mjs",
  // Candidate 28d (GMWKC01): the lockfile readers lib/sbom-close.mjs imports.
  "plugins/pipeline-core/lib/sbom-lockfile-readers.mjs",
  // Candidate 28e (GMWKC01): the tool registry and the deferral module scripts/toolchain-preflight.mjs imports.
  "plugins/pipeline-core/lib/toolchain-registry.mjs", "plugins/pipeline-core/lib/toolchain-deferrals.mjs",
  // Candidate 29a (GMWKC01): Spec addendum, PO-only reopen-design and feature-id leaves imported by kernel modules.
  "plugins/pipeline-core/lib/reopen-design-po-step.mjs", "plugins/pipeline-core/lib/spec-addendum.mjs",
  "plugins/pipeline-core/lib/feature-id.mjs",
  // Candidate 29c (GMWKC01): private-state write guard, gate-definition change walk (ADR-0096), maintenance delivery (ADR-0097) and commit split.
  "plugins/pipeline-core/lib/private-state-write-guard.mjs", "plugins/pipeline-core/lib/gate-definition-changes.mjs",
  "plugins/pipeline-core/lib/maintenance-delivery.mjs", "plugins/pipeline-core/lib/close-commit-split.mjs",
  // Candidate 29d (K-34, ADR-0100, GMWKC01): sibling stop-outcome reader and verify-command replacement.
  "plugins/pipeline-core/lib/native-goldfish-stop-outcome.mjs", "plugins/pipeline-core/lib/verify-replacement.mjs",
  // Candidate 70 (O, G3): the verify-command preflight both configure routes and the replacement route import.
  "plugins/pipeline-core/lib/verify-command-preflight.mjs",
  // Candidate 33a/33b closure repair (GMWKC01): Critic PO exception, carry-forward reader and push remote identity leaves.
  "plugins/pipeline-core/lib/critic-po-exception.mjs", "plugins/pipeline-core/lib/critic-po-exception-host.mjs",
  "plugins/pipeline-core/lib/critic-dispatch-carry-read.mjs", "plugins/pipeline-core/lib/security-remote-identity.mjs",
  // Candidate 34 (GMW split): pure-move part modules imported by kernel paths.
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-b.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-core.mjs",
  // Candidate 34 (Wave 2/4 pure-move splits): pure-move part modules imported by kernel paths.
  "plugins/pipeline-core/lib/continuity-state-support.mjs",
  "plugins/pipeline-core/lib/feature-package-registration-support.mjs",
  "plugins/pipeline-core/lib/review-economy-support.mjs",
  "plugins/pipeline-core/lib/runner-profile-migration-v2-support.mjs",
  "plugins/pipeline-core/lib/runner-profile-migration-v3-support.mjs",
  "plugins/pipeline-core/lib/session-cleanup-recovery-support-1.mjs",
  "plugins/pipeline-core/lib/session-cleanup-recovery-support-3.mjs",
  "plugins/pipeline-core/lib/session-cleanup-recovery-support-2.mjs",
  "plugins/pipeline-core/lib/governance-event-store-support-1.mjs",
  "plugins/pipeline-core/lib/governance-event-store-support-2.mjs",
  "plugins/pipeline-core/lib/critic-dispatch-preflight-cli-support.mjs",
  "plugins/pipeline-core/lib/critic-course-admission-support.mjs",
  "plugins/pipeline-core/lib/backlog-state-support-1.mjs",
  "plugins/pipeline-core/lib/backlog-state-support-2.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch-support.mjs",
  "plugins/pipeline-core/lib/po-gate-authority-read-support.mjs",
  "plugins/pipeline-core/lib/review-admission-read-support-1.mjs",
  "plugins/pipeline-core/lib/review-admission-read-support-2.mjs",
  "plugins/pipeline-core/lib/slice-queue-support.mjs",
  "plugins/pipeline-core/lib/onboarding-init-cli-support-1.mjs",
  "plugins/pipeline-core/lib/onboarding-init-cli-support-2.mjs",
  // C75 X: the first-form and writability-probe modules imported by scripts/onboarding-init.mjs.
  "plugins/pipeline-core/lib/onboarding-init-first-form.mjs",
  "plugins/pipeline-core/lib/onboarding-writability-probe.mjs",
  // Candidate 34 Batch B1 architecture split: pure-move part modules imported by kernel paths.
  "plugins/pipeline-core/lib/git-cmd-core.mjs",
  "plugins/pipeline-core/lib/protected-test-paths-core.mjs",
  "plugins/pipeline-core/lib/guard-dispatch-budget-part-1.mjs",
  "plugins/pipeline-core/lib/guard-dispatch-budget-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-3.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-1.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-2.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-3.mjs",
  "plugins/pipeline-core/lib/model-family-host-store-core.mjs",
  "plugins/pipeline-core/lib/local-worker-supervisor-core.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-part-1.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-part-2.mjs",
  "plugins/pipeline-core/lib/pre-commit-hook-install-template-core.mjs",
  // Candidate 34 Wave-1 and layer-aligned splits: pure-move part modules imported by kernel paths.
  "plugins/pipeline-core/lib/human-guard-override-c34-1-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-2-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-3-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-4-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-5-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-6-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-7-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-8-core.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-2.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-3.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-4.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-5.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-11.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-1.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-6.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-7.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-8.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-9.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-10.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-12.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-1.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-2.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-3.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-4.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-5.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-6.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-7.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-8.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-1.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-2.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-4.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-5.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-6.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-7.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-8.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-9.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-10.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-12.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-14.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-16.mjs",
  "plugins/pipeline-core/scripts/project-onboarding-v3-cli-support.mjs",
  "plugins/pipeline-core/scripts/push-prepare-cli-support.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer-cli-support.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue-core.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-1.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-2.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-host-support.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-3.mjs",
  // Candidate 37 / 50 kernel-closure (GMWKC01): review-quality, delta-confinement, parallel-wave and correction-wave modules
  // imported by hooks/guard-dispatch.mjs, lib/dispatch-policy.mjs, lib/critic-source-return.mjs and scripts/session-critic-finalizer.mjs.
  "plugins/pipeline-core/lib/design-review-briefing.mjs",
  "plugins/pipeline-core/lib/critic-delta-targets.mjs",
  "plugins/pipeline-core/lib/critic-delta-confinement-core.mjs",
  "plugins/pipeline-core/lib/parallel-wave-gate.mjs",
  "plugins/pipeline-core/lib/correction-wave-policy.mjs",
  "plugins/pipeline-core/lib/fanout-governor.mjs",
  "plugins/pipeline-core/lib/module-dispatch-scope.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.mjs",
  // C68 D16 kernel-closure repair (GMWKC01): first-party modules that kernel files import since the C68 chain. Importer in brackets.
  "plugins/pipeline-core/lib/onboarding-scaffold-paths.mjs", // project-onboarding-v3.mjs, stage0-commit-footprint.mjs
  "plugins/pipeline-core/lib/codex-custom-agents.mjs", // runtime-projection-v3.mjs
  "plugins/pipeline-core/lib/close-critic-disposition.mjs", // critical-action-approval-card.mjs, close-acceptance-record.mjs, critic-acknowledgement.mjs
  "plugins/pipeline-core/lib/stage0-commit-footprint.mjs", // commit-msg-hook-install-core.mjs (dynamic edge)
  "plugins/pipeline-core/scripts/commit-pipeline-owned.mjs", // register-feature-package.mjs
  "plugins/pipeline-core/lib/security-triage-receipt.mjs", // security-completeness-gate.mjs
  "plugins/pipeline-core/lib/running-goldfish-scope.mjs", // agy-host-commit-admission.mjs, commit-pipeline-owned.mjs
  "plugins/pipeline-core/lib/codex-critic-launch-route.mjs", // critic-route-assurance.mjs
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs", // pipeline-state-c34-13.mjs
  "plugins/pipeline-core/lib/architecture-contract-bypass-ratchet.mjs", // architecture-boundary-check.mjs
  "plugins/pipeline-core/lib/design-size-budget.mjs", // pipeline-state-c34-13.mjs (C68 D18)
  // Candidate 70 (C70 N + U, T1 S2a): the read-only predicate of the accepted-candidate follow-up rule (ADR-0056 addendum 2026-11-28) that the push reader will call, and the two
  // read-only modules it imports: the acceptance-record reader (split out of close-acceptance-record.mjs) and the Critic export receipt check (split out of critic-course-admission-support.mjs).
  "plugins/pipeline-core/lib/accepted-candidate-follow-up.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record-read.mjs",
  "plugins/pipeline-core/lib/critic-export-receipt-read.mjs",
  // Candidate 72 (W6-RC kernel-closure repair, GMWKC01): first-party modules that kernel files import since the C72 chain. Importer in brackets.
  "plugins/pipeline-core/lib/critic-briefing-build.mjs", // session-critic-finalizer.mjs (script)
  "plugins/pipeline-core/lib/spec-risk-trace.mjs", // critic-briefing-build.mjs
  "plugins/pipeline-core/lib/agy-native-goldfish.mjs", // dispatch-record-write.mjs (script)
  "plugins/pipeline-core/lib/windows-worktree-hardening.mjs", // agy-native-goldfish.mjs (dynamic edge, recordNativeChildWorktree)
  "plugins/pipeline-core/lib/session-power-address-repair.mjs", // pipeline-start-preflight-observe-core.mjs
  "plugins/pipeline-core/lib/architecture-boundary-module-pairs.mjs", // gate-definition-changes.mjs, protected-test-paths-core.mjs, pipeline-state-c34-14.mjs, architecture-boundary-check.mjs
  "plugins/pipeline-core/scripts/session-authority-repair.mjs", // pipeline-state-c34-14.mjs
  "plugins/pipeline-core/lib/routine-repair.mjs", // session-authority-repair.mjs
  // Candidate 75 (AK2 kernel-closure repair, GMWKC01): the audit store resolver push-init reads, and the machine plane it reads through. Importer in brackets.
  "plugins/pipeline-core/lib/audit-store-resolve.mjs", // push-init.mjs
  "plugins/pipeline-core/lib/machine-plane.mjs", // audit-store-resolve.mjs
  // Candidate 86 (GMWKC01 kernel-closure repair): dependency-minimal leaf modules imported by guard-dispatch-budget, dispatch-policy, critic-source-return, and design-review-briefing.
  "plugins/pipeline-core/lib/critic-verdict-diagnose.mjs", // guard-dispatch-budget.mjs, critic-source-return.mjs
  "plugins/pipeline-core/lib/design-review-briefing-verify.mjs", // dispatch-policy.mjs, design-review-briefing.mjs
  // C97/C99 GMWKC01 kernel-closure repair: leaf modules imported by kernel-listed architecture-design.mjs and pipeline-state-c34-16.mjs.
  "plugins/pipeline-core/lib/architecture-design-followup.mjs",
  "plugins/pipeline-core/lib/mini-express-plan.mjs",
  // C103 GMWKC01 kernel-closure repair: ADR-0131 PR-merge authorization leaf imported by critical-action-approval-card, critical-action-authorization, po-human-approval, pipeline-state-c34-15, and push-prepare-cli-support.
  "plugins/pipeline-core/lib/pr-merge-core.mjs",
]);
