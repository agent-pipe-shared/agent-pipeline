---
type: Governed Module
id: pipeline-core-lib
responsibility: The plugin library, the shared foundation that the guard, hook and script layers import, together with the configuration and schema data it reads.
nonResponsibilities:
  - The guard folder of the library
  - Hook entry points
  - Script entry points
  - Skills, agents, runbooks, reader inputs, the native and pins folders and the install files
ownedPaths:
  - plugins/pipeline-core/lib/*
  - plugins/pipeline-core/config/**
  - plugins/pipeline-core/schemas/**
publicContracts:
  - plugins/pipeline-core/lib/session-authority-domain-owner.mjs
  - plugins/pipeline-core/lib/session-authority-registry.mjs
  - plugins/pipeline-core/lib/afk-ledger.mjs
  - plugins/pipeline-core/lib/afk-transaction-host.mjs
  - plugins/pipeline-core/lib/codex-host-process-journal.mjs
  - plugins/pipeline-core/lib/codex-host-process-supervisor.mjs
  - plugins/pipeline-core/lib/controlled-method-dispatch-observation.mjs
  - plugins/pipeline-core/lib/bound-artifact-transfer.mjs
  - plugins/pipeline-core/lib/greenfield-public-comparison.mjs
  - plugins/pipeline-core/lib/passive-read-policy.mjs
  - plugins/pipeline-core/lib/intake-material-reference.mjs
  - plugins/pipeline-core/lib/po-key-directory.mjs
  - plugins/pipeline-core/lib/design-advisor-course-store.mjs
  - plugins/pipeline-core/lib/design-advisory-coordinator-v2.mjs
  - plugins/pipeline-core/lib/design-workflow-package-v2.mjs
  - plugins/pipeline-core/lib/native-initial-advisor-execution.mjs
  - plugins/pipeline-core/lib/readiness-advisor-context-v2.mjs
  - plugins/pipeline-core/lib/runner-readiness-request.mjs
  - plugins/pipeline-core/lib/project-uninstall-workspace.mjs
  - plugins/pipeline-core/lib/design-readiness-host-evidence.mjs
  - plugins/pipeline-core/schemas/pipeline.security-scanner-diagnostics.v1.json
  - plugins/pipeline-core/lib/security-scanner-diagnostics-publication.mjs
  - plugins/pipeline-core/lib/security-scanner-diagnostics.mjs
  - plugins/pipeline-core/lib/checkpoint-push-audit.mjs
  - plugins/pipeline-core/lib/architecture-entry-readiness.mjs
  - plugins/pipeline-core/lib/antigravity-execution-host.mjs
  - plugins/pipeline-core/lib/critic-round.mjs
  - plugins/pipeline-core/lib/critic-briefing-build.mjs
  - plugins/pipeline-core/lib/critic-route-assurance.mjs
  - plugins/pipeline-core/lib/session-critic-finalizer-read.mjs
  - plugins/pipeline-core/lib/project-authority-read.mjs
  - plugins/pipeline-core/lib/role-dispatch-preflight.mjs
  - plugins/pipeline-core/lib/architecture-effective-decisions.mjs
  - plugins/pipeline-core/lib/architecture-decision-continuity.mjs
  - plugins/pipeline-core/lib/architecture-decision-waiver-store.mjs
  - plugins/pipeline-core/lib/organization-architecture-source.mjs
  - plugins/pipeline-core/lib/organization-architecture-source-store.mjs
  - plugins/pipeline-core/lib/execution-plane-contract.mjs
  - plugins/pipeline-core/lib/critic-course-admission.mjs
  - plugins/pipeline-core/lib/critic-session-model-route.mjs
  - plugins/pipeline-core/lib/critic-verify-lifecycle.mjs
  - plugins/pipeline-core/lib/critic-verify-readiness.mjs
  - plugins/pipeline-core/lib/design-advisory-transaction.mjs
  - plugins/pipeline-core/lib/design-workflow-package.mjs
  - plugins/pipeline-core/lib/advisory-attempt-trail.mjs
  - plugins/pipeline-core/lib/model-role-session.mjs
  - plugins/pipeline-core/lib/model-role-route-source.mjs
  - plugins/pipeline-core/lib/model-role-host-session.mjs
  - plugins/pipeline-core/lib/model-role-host-observations.mjs
  - plugins/pipeline-core/lib/model-role-host-identity.mjs
  - plugins/pipeline-core/lib/model-role-approved-policy.mjs
  - plugins/pipeline-core/lib/model-role-v3-baseline.mjs
  - plugins/pipeline-core/lib/verify-suite-append-policy.mjs
  - plugins/pipeline-core/lib/model-role-host-store.mjs
  - plugins/pipeline-core/lib/model-role-dispatch.mjs
  - plugins/pipeline-core/lib/dispatch-record.mjs
  - plugins/pipeline-core/lib/dispatch-record-liveness.mjs
  - plugins/pipeline-core/lib/critic-disposition-addendum.mjs
  - plugins/pipeline-core/lib/pipeline-commit.mjs
  - plugins/pipeline-core/lib/main-session-route.mjs
  - plugins/pipeline-core/lib/agy-final-return.mjs
  - plugins/pipeline-core/lib/agy-host-observed-receipt.mjs
  - plugins/pipeline-core/lib/agy-host-observed-store.mjs
  - plugins/pipeline-core/lib/agy-host-observed-local-readback.mjs
  - plugins/pipeline-core/lib/portable-agy-authorship-export.mjs
  - plugins/pipeline-core/lib/portable-critic-export.mjs
  - plugins/pipeline-core/lib/agy-host-commit-admission.mjs
  - plugins/pipeline-core/lib/agy-host-commit-execution.mjs
  - plugins/pipeline-core/lib/native-goldfish-host-return.mjs
  - plugins/pipeline-core/lib/native-goldfish-host-state.mjs
  - plugins/pipeline-core/lib/native-goldfish-host-observation.mjs
  - plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs
  - plugins/pipeline-core/lib/goldfish-commit-command-flow.mjs
  - plugins/pipeline-core/lib/governance-scope.mjs
  - plugins/pipeline-core/lib/project-uninstall-contract.mjs
  - plugins/pipeline-core/lib/project-uninstall.mjs
  - plugins/pipeline-core/lib/runtime-projection-removal.mjs
  - plugins/pipeline-core/lib/antigravity-topology-refresh-host.mjs
  - plugins/pipeline-core/lib/critic-generic-batch.mjs
  - plugins/pipeline-core/lib/darwin-native-process-observer.mjs
  - plugins/pipeline-core/lib/native-platform-process-observer.mjs
  - plugins/pipeline-core/lib/agy-item-delivery.mjs
  - plugins/pipeline-core/lib/architecture-prospective-materialization.mjs
  - plugins/pipeline-core/lib/architecture-design.mjs
  - plugins/pipeline-core/lib/design-decision-bindings.mjs
  - plugins/pipeline-core/lib/correction-module-scope.mjs
  - plugins/pipeline-core/lib/runner-switch.mjs
  - plugins/pipeline-core/lib/architecture-contract-bypass-ratchet.mjs
  - plugins/pipeline-core/lib/human-guard-override-denial-footer.mjs
  - plugins/pipeline-core/lib/design-size-budget.mjs
  - plugins/pipeline-core/lib/critic-zone.mjs
  - plugins/pipeline-core/lib/argument-findings.mjs
  - plugins/pipeline-core/lib/entrypoint.mjs
  - plugins/pipeline-core/lib/authority-trace-hook.mjs
  - plugins/pipeline-core/lib/guard-run.mjs
  - plugins/pipeline-core/lib/manifest.mjs
  - plugins/pipeline-core/lib/pipeline-state-core.mjs
  - plugins/pipeline-core/lib/guard-devplan-policy.mjs
  - plugins/pipeline-core/lib/critic-route-v3.mjs
  - plugins/pipeline-core/lib/verdict-receipt-record.mjs
  - plugins/pipeline-core/lib/adapter-guard-evaluate.mjs
  - plugins/pipeline-core/lib/architecture-boundary-module-pairs.mjs
  - plugins/pipeline-core/lib/close-own-output.mjs
  - plugins/pipeline-core/lib/sync-process.mjs
  - plugins/pipeline-core/lib/signed-proof-wait.mjs
  - plugins/pipeline-core/lib/feature-package-registration.mjs
  - plugins/pipeline-core/lib/po-gate-authority-read.mjs
  - plugins/pipeline-core/lib/review-admission-read.mjs
  - plugins/pipeline-core/lib/stage0-commit-footprint.mjs
  - plugins/pipeline-core/lib/native-hook-failure-memory.mjs
  - plugins/pipeline-core/lib/dispatch-budget-notice.mjs
  - plugins/pipeline-core/lib/critic-source-return.mjs
  - plugins/pipeline-core/lib/critic-split.mjs
  - plugins/pipeline-core/lib/writer-commit-capability.mjs
  - plugins/pipeline-core/lib/consumer-verify.mjs
  - plugins/pipeline-core/lib/routine-repair.mjs
  - plugins/pipeline-core/lib/windows-private-state.mjs
  - plugins/pipeline-core/lib/security-completeness-gate.mjs
  - plugins/pipeline-core/lib/sbom-close.mjs
  - plugins/pipeline-core/lib/agy-native-goldfish.mjs
  - plugins/pipeline-core/lib/evidence-carry-forward-reader.mjs
  - plugins/pipeline-core/lib/critic-packet-checkout.mjs
allowedDependencies: []
authorityEffects:
  - read-write-workspace
  - execute-node-scripts
verificationEntryPoints:
  - plugins/pipeline-core/lib/verdict-receipt.test.mjs
  - plugins/pipeline-core/lib/spec-user-guide-duty.test.mjs
  - plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs
  - plugins/pipeline-core/lib/passive-read-policy.test.mjs
  - plugins/pipeline-core/lib/intake-material-reference.test.mjs
  - plugins/pipeline-core/lib/security-scanner-diagnostics.test.mjs
  - plugins/pipeline-core/lib/advisory-route-selection.test.mjs
  - plugins/pipeline-core/lib/antigravity-execution-host.test.mjs
  - plugins/pipeline-core/lib/dispatch-policy.test.mjs
  - plugins/pipeline-core/lib/architecture-effective-decisions.test.mjs
  - plugins/pipeline-core/lib/architecture-decision-continuity.test.mjs
  - plugins/pipeline-core/lib/architecture-decision-waiver-store.test.mjs
  - plugins/pipeline-core/lib/organization-architecture-source.test.mjs
  - plugins/pipeline-core/lib/organization-architecture-source-store.test.mjs
  - plugins/pipeline-core/lib/execution-plane-contract-real.test.mjs
  - plugins/pipeline-core/lib/critic-course-admission.test.mjs
  - plugins/pipeline-core/lib/critic-verify-lifecycle.test.mjs
  - plugins/pipeline-core/lib/design-advisory-coordinator.test.mjs
  - plugins/pipeline-core/lib/design-advisory-transaction.test.mjs
  - plugins/pipeline-core/lib/design-workflow-package.test.mjs
  - plugins/pipeline-core/lib/model-role-session.test.mjs
  - plugins/pipeline-core/lib/model-role-host-session.test.mjs
  - plugins/pipeline-core/lib/model-role-host-observations.test.mjs
  - plugins/pipeline-core/lib/model-role-host-identity.test.mjs
  - plugins/pipeline-core/lib/model-role-approved-policy.test.mjs
  - plugins/pipeline-core/lib/model-role-v3-baseline.test.mjs
  - plugins/pipeline-core/lib/verify-suite-append-policy.test.mjs
  - plugins/pipeline-core/lib/model-role-host-store.test.mjs
  - plugins/pipeline-core/lib/model-role-dispatch.test.mjs
  - plugins/pipeline-core/lib/dispatch-record.test.mjs
  - plugins/pipeline-core/lib/pipeline-commit.test.mjs
  - plugins/pipeline-core/lib/main-session-route.test.mjs
  - plugins/pipeline-core/lib/agy-final-return.test.mjs
  - plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs
  - plugins/pipeline-core/lib/agy-host-commit-execution.test.mjs
  - plugins/pipeline-core/lib/native-goldfish-host-return.test.mjs
  - plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs
  - plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs
  - plugins/pipeline-core/lib/native-goldfish-host-commit-execution.test.mjs
  - plugins/pipeline-core/lib/portable-agy-authorship-export.test.mjs
  - plugins/pipeline-core/lib/portable-critic-export.test.mjs
  - plugins/pipeline-core/lib/antigravity-topology-refresh-host.test.mjs
  - plugins/pipeline-core/lib/codex-advisor-execution.test.mjs
  - plugins/pipeline-core/lib/critic-route-v3.test.mjs
  - plugins/pipeline-core/lib/design-advisor-course-store.test.mjs
  - plugins/pipeline-core/lib/design-advisor-course.test.mjs
  - plugins/pipeline-core/lib/design-advisor-provenance.test.mjs
  - plugins/pipeline-core/lib/design-advisory-coordinator-v2.test.mjs
  - plugins/pipeline-core/lib/design-workflow-package-v2.test.mjs
  - plugins/pipeline-core/lib/governance-onboarding.test.mjs
  - plugins/pipeline-core/lib/governance-scope.test.mjs
  - plugins/pipeline-core/lib/human-guard-override-capability-scan.test.mjs
  - plugins/pipeline-core/lib/lifecycle-denial-loop.test.mjs
  - plugins/pipeline-core/lib/onboarding-first-restart-intake.test.mjs
  - plugins/pipeline-core/lib/physical-scratch-boundary.test.mjs
  - plugins/pipeline-core/lib/project-uninstall-contract.test.mjs
  - plugins/pipeline-core/lib/project-uninstall.test.mjs
  - plugins/pipeline-core/lib/runtime-projection-removal.test.mjs
  - plugins/pipeline-core/lib/critic-generic-batch.test.mjs
  - plugins/pipeline-core/lib/critic-packet-release.test.mjs
  - plugins/pipeline-core/lib/darwin-native-process-observer.test.mjs
  - plugins/pipeline-core/lib/native-platform-process-observer.test.mjs
  - plugins/pipeline-core/lib/darwin-requester-integration.test.mjs
  - plugins/pipeline-core/lib/agy-item-delivery.test.mjs
  - plugins/pipeline-core/lib/architecture-prospective-materialization.test.mjs
  - plugins/pipeline-core/lib/architecture-prospective-companion.test.mjs
adrReferences:
  - ADR-0107
  - ADR-0108
  - ADR-0109
  - ADR-0110
  - ADR-0111
  - ADR-0112
  - ADR-0113
  - ADR-0114
  - ADR-0115
  - ADR-0116
---

# Module: pipeline-core-lib

## Declared module dependencies
None. The module is the lowest plugin layer and imports nothing from another module; it reads its own `config` and `schemas` data folders.

## Responsibility
The files directly in `plugins/pipeline-core/lib` and the plugin's own data folders `config` and `schemas`. It is the lowest plugin layer: it imports nothing from the other layers (a lib file that needs code from a script or a hook moves that code down into lib), and it reads its own configuration and schema data. Shared pieces that a hook and a script both need live here, for example the gate-strength table core, the state-authority owner seam (`pipeline-state-authority-*-core.mjs`, ADR-0108), and the native Goldfish host finalizer. Under the permanent facade policy (ADR-0107 Decision 2, completed across Candidate 34), contract files split below the 1,000-line bound keep their stable path as a re-export facade while pure-move sibling implementation parts live directly alongside them in `plugins/pipeline-core/lib` (`*-c34-*.mjs`, `*-core.mjs`, `*-support.mjs`, `*-part-*.mjs`).

## Public Contracts
The contract files are listed in the front matter above; their descriptions are kept in the Public Contracts section of [pipeline-core](pipeline-core.md), which was not changed.

Entry points declared by C72 W6-CB2 (each is imported by hooks, scripts or harness code in other modules; the reason is one line per file):
- `feature-package-registration.mjs`, `po-gate-authority-read.mjs`, `review-admission-read.mjs`: the stable facades of split parts (ADR-0107); callers import the facade, never a `*-support*` or `*-read-support-1` part.
- `stage0-commit-footprint.mjs`: the closed Stage-0 path lists that the provenance check and the tripwire hook share.
- `native-hook-failure-memory.mjs`: the native hook session identity read by three runner hooks.
- `dispatch-budget-notice.mjs`: the budget and Critic stop texts that hooks and scripts print.
- `critic-source-return.mjs`, `critic-split.mjs`: the Critic verdict extraction and the split-verdict contradiction rule used by hooks and finalizer scripts.
- `writer-commit-capability.mjs`: the writer-owned commit capability used by seven scripts.
- `consumer-verify.mjs`: the consumer Verify configuration read by seven scripts and the harness.
- `routine-repair.mjs`: the routine repair runner used by six scripts.
- `windows-private-state.mjs`: the private file and directory hardening shared by over twenty callers.
- `security-completeness-gate.mjs`: the one security gate mode resolver used by close, push and scan scripts.
- `sbom-close.mjs`: the close-time lockfile warnings used by three scripts.
- `agy-native-goldfish.mjs`: the native Goldfish model check used by the Antigravity hooks and the record writer.
- `evidence-carry-forward-reader.mjs`: the carried-forward evidence read used by the push gate and its prepare script.
- `critic-packet-checkout.mjs`: the one place that writes the ruleset identity order; the briefing script imports it directly because the `critic-briefing-build.mjs` facade loads the governance scope at import, which the briefing `--help` run may not do.

## Verification
- `node --test plugins/pipeline-core/scripts/module-inventory.test.mjs` (module ownership of the map)
- `node --test plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs` (the declared layer graph on the live tree)
