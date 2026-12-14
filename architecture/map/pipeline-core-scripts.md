---
type: Governed Module
id: pipeline-core-scripts
responsibility: The command-line entry points of the plugin (the scripts folder), built on the plugin library and the guard layer.
nonResponsibilities:
  - The plugin library and its guard folder
  - Hook entry points
  - Skills, agents, runbooks and the install files
ownedPaths:
  - plugins/pipeline-core/scripts/**
publicContracts:
  - plugins/pipeline-core/scripts/bound-artifact-transfer.mjs
  - plugins/pipeline-core/scripts/greenfield-public-comparison.mjs
  - plugins/pipeline-core/scripts/bootstrap-trust-recovery.mjs
  - plugins/pipeline-core/scripts/runner-design-readiness-bootstrap.mjs
  - plugins/pipeline-core/scripts/codex-design-readiness-bootstrap.mjs
  - plugins/pipeline-core/scripts/pipeline-start-preflight.mjs
  - plugins/pipeline-core/scripts/check-private-identifiers.mjs
  - plugins/pipeline-core/scripts/ruleset-freshness.mjs
  - plugins/pipeline-core/scripts/pipeline-update-channel.mjs
  - plugins/pipeline-core/scripts/onboarding-init.mjs
  - plugins/pipeline-core/scripts/enforcement-conformance-cli.mjs
  - plugins/pipeline-core/scripts/goldfish-antigravity-host.mjs
  - plugins/pipeline-core/scripts/module-inventory.mjs
  - plugins/pipeline-core/scripts/generate-architecture-overview.mjs
  - plugins/pipeline-core/scripts/architecture-remedy.mjs
  - plugins/pipeline-core/scripts/architecture-fitness.mjs
  - plugins/pipeline-core/scripts/architecture-adoption.mjs
  - plugins/pipeline-core/scripts/architecture-baseline.mjs
  - plugins/pipeline-core/scripts/check-protected-delta.mjs
  - plugins/pipeline-core/scripts/architecture-inherited-sources.mjs
  - plugins/pipeline-core/scripts/architecture-effective-decisions.mjs
  - plugins/pipeline-core/scripts/finish-feature.mjs
  - plugins/pipeline-core/scripts/execution-plane-launch.mjs
  - plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs
  - plugins/pipeline-core/scripts/session-critic-finalizer.mjs
  - plugins/pipeline-core/scripts/codex-critic-session-route.mjs
  - plugins/pipeline-core/scripts/verify-evidence-producer.mjs
  - plugins/pipeline-core/scripts/check-critic-bound-verify.mjs
  - plugins/pipeline-core/scripts/close-coordinator.mjs
  - plugins/pipeline-core/scripts/design-advisory-admission.mjs
  - plugins/pipeline-core/scripts/design-advisory-coordinator.mjs
  - plugins/pipeline-core/scripts/model-role-bootstrap.mjs
  - plugins/pipeline-core/scripts/model-role-dispatch-select.mjs
  - plugins/pipeline-core/scripts/dispatch-record-write.mjs
  - plugins/pipeline-core/scripts/pipeline-commit.mjs
  - plugins/pipeline-core/scripts/portable-agy-authorship-export.mjs
  - plugins/pipeline-core/scripts/portable-critic-export.mjs
  - plugins/pipeline-core/scripts/goldfish-commit-command-flow.mjs
  - plugins/pipeline-core/scripts/agy-undelivered-record.mjs
  - plugins/pipeline-core/scripts/agy-host-observed-finalize.mjs
  - plugins/pipeline-core/scripts/goldfish-antigravity-live-host.mjs
  - plugins/pipeline-core/scripts/elephant-agy-implementation-dispatch.mjs
  - plugins/pipeline-core/scripts/elephant-implementation-dispatch.mjs
  - plugins/pipeline-core/scripts/project-activation.mjs
  - plugins/pipeline-core/scripts/runner-switch.mjs
allowedDependencies:
  - pipeline-core-lib
  - pipeline-core-guard
authorityEffects:
  - read-write-workspace
  - execute-node-scripts
verificationEntryPoints:
  - plugins/pipeline-core/scripts/bootstrap-trust-recovery.test.mjs
  - plugins/pipeline-core/scripts/module-inventory.test.mjs
  - plugins/pipeline-core/scripts/enforcement-conformance.test.mjs
  - plugins/pipeline-core/scripts/goldfish-antigravity-host.test.mjs
  - plugins/pipeline-core/scripts/architecture-remedy.test.mjs
  - plugins/pipeline-core/scripts/architecture-fitness.test.mjs
  - plugins/pipeline-core/scripts/architecture-adoption.test.mjs
  - plugins/pipeline-core/scripts/architecture-baseline.test.mjs
  - plugins/pipeline-core/scripts/architecture-inherited-sources.test.mjs
  - plugins/pipeline-core/scripts/finish-feature.test.mjs
  - plugins/pipeline-core/scripts/execution-plane-launch.test.mjs
  - plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs
  - plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs
  - plugins/pipeline-core/scripts/codex-critic-session-route.test.mjs
  - plugins/pipeline-core/scripts/verify-evidence-producer.test.mjs
  - plugins/pipeline-core/scripts/close-coordinator-audit-lifecycle.test.mjs
  - plugins/pipeline-core/scripts/design-advisory-admission.test.mjs
  - plugins/pipeline-core/scripts/model-role-bootstrap.test.mjs
  - plugins/pipeline-core/scripts/model-role-dispatch-select.test.mjs
  - plugins/pipeline-core/scripts/check-critic-skip-coverage.test.mjs
  - plugins/pipeline-core/scripts/dispatch-record-write.test.mjs
  - plugins/pipeline-core/scripts/pipeline-commit.test.mjs
  - plugins/pipeline-core/scripts/goldfish-commit-command-flow.test.mjs
  - plugins/pipeline-core/scripts/portable-agy-authorship-export.test.mjs
  - plugins/pipeline-core/scripts/portable-critic-export.test.mjs
  - plugins/pipeline-core/scripts/goldfish-antigravity-live-host.test.mjs
  - plugins/pipeline-core/scripts/elephant-agy-implementation-dispatch.test.mjs
  - plugins/pipeline-core/scripts/elephant-implementation-dispatch.test.mjs
  - plugins/pipeline-core/scripts/antigravity-topology-integration.test.mjs
  - plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs
  - plugins/pipeline-core/scripts/design-workflow-signing-default.test.mjs
  - plugins/pipeline-core/scripts/project-activation.test.mjs
  - plugins/pipeline-core/scripts/project-reset-git-hooks.test.mjs
  - plugins/pipeline-core/scripts/installed-bootstrap-import-closure.test.mjs
  - plugins/pipeline-core/scripts/phoenix-authority-revision-installed-package.test.mjs
adrReferences:
  - ADR-0107
  - ADR-0108
  - ADR-0109
  - ADR-0110
  - ADR-0111
  - ADR-0112
  - ADR-0114
  - ADR-0115
  - ADR-0116
---

# Module: pipeline-core-scripts

## Declared module dependencies
- [pipeline-core-lib](pipeline-core-lib.md): The scripts import the plugin library.
- [pipeline-core-guard](pipeline-core-guard.md): A few scripts apply the guard evaluation.

## Responsibility
The folder `plugins/pipeline-core/scripts`. Hooks and scripts are peers: neither imports the other, and a piece both need lives in the plugin library. CLI entry points split below the 1,000-line bound in Candidate 34 retain their public script path as a permanent facade and place sibling implementation helpers (`*-c34-*.mjs`, `*-cli-support.mjs`, `*-support.mjs`) directly in `plugins/pipeline-core/scripts` (or shared domain logic in `plugins/pipeline-core/lib`). The layer order and the facade policy are recorded in ADR-0107 and ADR-0108.

## Public Contracts
The contract files are listed in the front matter above; their descriptions are kept in the Public Contracts section of [pipeline-core](pipeline-core.md), which was not changed.

## Verification
- `node --test plugins/pipeline-core/scripts/module-inventory.test.mjs` (module ownership of the map)
- `node --test plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs` (the declared layer graph on the live tree)

## Recent Contract Updates (C103-C106)

- `plugins/pipeline-core/scripts/pr-merge-executor.mjs`: adds ADR-0131 PR-merge executor CLI aligned with `guard-push` admission and Waiter v2 readback.
- `plugins/pipeline-core/scripts/finish-feature.mjs` & `plugins/pipeline-core/scripts/close-coordinator.mjs`: enforce explicit `--open-check` validation (`ONESHOT-OPEN-CHECK-INVALID`), isolated close addenda/overrides, and C106 audit/telemetry close fixes.
- `plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs`, `plugins/pipeline-core/scripts/session-critic-finalizer.mjs` & `plugins/pipeline-core/scripts/verify-evidence-producer.mjs`: add `prepare-dispatch.mjs critic-round prepare --auto` alignment, Class 9 profile-drift measurement, and C105–C106 Critic lifecycle/evidence updates.
- `plugins/pipeline-core/scripts/publication-readback.mjs` & `plugins/pipeline-core/scripts/browser-evidence-preflight.mjs`: add fail-open `activeFeatureCloseHint` and isolated WSL/Win32 browser smoke profiles.
- `plugins/pipeline-core/scripts/pipeline-start-preflight.mjs`, `plugins/pipeline-core/scripts/onboarding-init.mjs`, `plugins/pipeline-core/scripts/bootstrap-trust-recovery.mjs`, `plugins/pipeline-core/scripts/model-role-bootstrap.mjs` & `plugins/pipeline-core/scripts/model-role-dispatch-select.mjs`: route child spawns through `spawnSyncClosed` closed-stdin hygiene and apply `repository-mode-promote.mjs` Windows path normalization.
- `plugins/pipeline-core/scripts/check-private-identifiers.mjs`, `plugins/pipeline-core/scripts/architecture-fitness.mjs`, `plugins/pipeline-core/scripts/architecture-adoption.mjs`, `plugins/pipeline-core/scripts/dispatch-record-write.mjs`, `plugins/pipeline-core/scripts/goldfish-commit-command-flow.mjs` & `plugins/pipeline-core/scripts/agy-host-observed-finalize.mjs`: reflect C104–C106 scanner, fitness/adoption, and host-commit finalizer refinements.
