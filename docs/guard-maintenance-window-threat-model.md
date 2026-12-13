# Guard Maintenance Window threat model

Status: normative security input for the Nova baseline. Sibling document to
`docs/human-guard-override-threat-model.md` (the "HGO" single-tool-call
attended override) — a structurally different mechanism, not a variant of it,
so it gets its own threat model rather than a shoehorned section. See
[ADR-0058](adr/0058-guard-maintenance-window.md) for the decision this
document supports.

## Purpose and security boundary

A Guard Maintenance Window (GMW) is a bounded-duration, PO-signed record that
a small, closed set of self-protecting guard rules (GS-6, the live plugin
root; TP-*, configured protected test paths) must honor as an alternative
"allow" path, in addition to their existing unconditional deny. It does not
grant ambient authority over anything else: not push, not publication, not the
files that decide a gate's own strength (GS-1, GS-2, GS-3, GS-4, GS-5, GS-7),
not `.git`/`.codex`, not secrets.

The trusted computing base is: the loaded `pipeline-core` manifest and its
guard scripts, the GMW library and CLI, the physical repository and Git
common-directory identity, the committed trust anchor
(`project/critical-human-proof.json`), and the PO who reviews a prepared
request's digest and signs it on a device the agent does not control.

The model does not treat an agent instruction, an environment variable, a
free-form guard prefix, or possession of a request digest as PO authority —
identical to HGO's own boundary.

## Checkpoint-push lane boundary

The opt-in feature-branch checkpoint lane is documented in
[`specs/sprint-nova-epic/implementation/feature-checkpoint-push-policy.md`](../specs/sprint-nova-epic/implementation/feature-checkpoint-push-policy.md).
It is a separate, lower-rigor backup path, not a Guard Maintenance Window
capability and not a signature or release authorization. Its eligibility
boundary is deliberately narrow: a valid
`pipeline.push-destination-policy.v1`, an explicit same-ref source and
destination inside the configured `refs/heads/feat/` namespace, a clean
candidate, and exactly one bounded `Checkpoint-Intent` trailer. The guard
rechecks that binding and writes a local attempted-delivery audit before the
network action; audit failure blocks the action.

All other destinations and malformed or absent policies remain on the existing
strict publication path. The checkpoint lane does not bypass publication,
release, security, Verify, Critic, marketplace, approval, or signature gates
when a feature branch is later promoted. The linked policy artifact records
the operational detail. The machine-readable Git-boundary model at
[`specs/sprint-nova-epic/implementation/git-boundary-threat-model.json`](../specs/sprint-nova-epic/implementation/git-boundary-threat-model.json)
is the current policy revision for this lane: it records the
`feature-checkpoint-push` boundary, the authority-confusion and unrecorded-
delivery threats, and the exact-ref and pre-network-audit mitigations. A
detached threat-model approval request must bind that revision and the exact
delivery candidate before the policy can be treated as approved for a protected
action; the model alone is never an approval.
disablement/rollback and names an owner plus expiry for every deferred risk.

## What makes this different from HGO, and why that matters here

HGO's activation step, once a request is planned, is an ordinary command a
ready agent session can run itself; what makes it a real gate in `signature`
mode is that it is *never admitted at all* there (`guard-testpath.mjs`,
`overrideAdmitted`). GMW has no equivalent step to admit or refuse: the
guard's allow path is "a validly-signed, unexpired, correctly-bound window
record exists," full stop — there is nothing for an in-session command to
arm. This is the central property this whole design depends on; every threat
below assumes it holds and is written to catch a change that would break it.

## Protected assets

- The unconditional-deny behavior of GS-1 through GS-5 and GS-7 — never
  reachable through this mechanism, regardless of what a signed payload
  claims to name.
- The never-liftable kernel: `hooks/guard-gate-strength.mjs`, the GMW
  verifier module, `hooks/hooks.json`, `lib/tool-write-target.mjs`,
  `hooks/guard-command-grammar.mjs`, `hooks/guard-lifecycle-ready.mjs`,
  `lib/guard-devplan-policy.mjs`, `lib/guard-devplan-rebase-authority.mjs`, the PreToolUse dispatcher that decides which guards run for a tool call and with which verdict (ADR-0127 Decision 2; not yet wired in `hooks/hooks.json`): `hooks/pretool-dispatch.mjs`, `hooks/pretool-guard-table.mjs`, `lib/guard-run.mjs`, and the three evaluators its table imports, `hooks/guard-advisor-prohibition.mjs`, `hooks/guard-handover-size.mjs`, `hooks/guard-slicing.mjs`, the four write-family guards the dispatcher loads lazily through one computed import (S2a), `hooks/guard-testpath.mjs`, `hooks/guard-devplan.mjs`, `hooks/guard-onboarding-consent-lock.mjs` and `hooks/guard-el01-tripwire.mjs`, the five further guards the dispatcher loads lazily through the same computed import (C71 R3a): `hooks/guard-gate-strength.mjs`, `hooks/guard-dispatch.mjs`, `hooks/guard-worktree-isolation.mjs`, `hooks/guard-git.mjs` with its support `hooks/guard-git-support.mjs` and `hooks/recursive-delete-policy.mjs` and the libraries `lib/guard-override-ledger.mjs` and `lib/held-git-author.mjs`, `hooks/guard-push.mjs` with its three parts `hooks/guard-push-part-1.mjs`, `hooks/guard-push-part-2.mjs` and `hooks/guard-push-part-3.mjs` and the libraries `lib/gh-cmd.mjs` and `lib/scratch-custody-report.mjs`, and `lib/worktree-count-check.mjs` (the worktree guard's count check), the two modules that `lib/plan-handoff-readiness.mjs` and `scripts/commit-pipeline-owned.mjs` import, `lib/spec-user-guide-duty.mjs` and `lib/argument-findings.mjs`, the bounded verdict receipt those private-state, governance-scope and attestation observers import (ADR-0127 Decision 3), `lib/verdict-receipt.mjs`, and its write path that only the dispatcher hook imports (C71 AB; no read-only script reaches it), `lib/verdict-receipt-record.mjs`, `project/critical-human-proof.json` (the
  trust anchor), and
  `lib/critical-human-proof-policy.mjs`/`lib/po-approval-proof.mjs` (the two
  modules that verify a window and every push/deploy/publication/
  release-preflight proof), and the interruption registry data file
  `config/interruption-registry.v1.json` (imported by
  `lib/interruption-receipt-store.mjs`). The kernel must be closed under import, not just
  these entries' own bytes — a valid window could otherwise reach the same
  code through one first-party import hop, exactly the recursive hole this
  list exists to close. NVA-A7FIX-2 replaced the hand-walked, twice-incomplete
  version of that closure with a test-enforced one
  (`guard-maintenance-window-kernel-closure.test.mjs`, GMWKC01): every path
  below is imported, directly or transitively, by one of the entries above,
  and the test fails on any future edit that adds an import without extending
  this list to match. All paths are repo-relative under
  `plugins/pipeline-core/`, listed in the SAME order as
  `NEVER_LIFTABLE_KERNEL_PATHS` (`lib/guard-maintenance-window.mjs`) so the
  two can be diffed at a glance
  (`pipeline.gwm-kernel-doc-enumeration-diverges-from-the-code-array`,
  2026-08-25 -- 13 entries were previously present in the code array with no
  mention here): `lib/chat-gate-ceremony.mjs`,
  `lib/closed-evidence-repair.mjs` (the closed-evidence restore/repin verbs of
  pipeline-state.mjs),
  `lib/codex-host-layout.mjs`,
  `lib/codex-onboarding-app-server.mjs`,
  `lib/codex-onboarding-capabilities.mjs`, `lib/codex-onboarding-runtime.mjs`,
  `lib/continuity-host-adapter.mjs`, `lib/continuity-state.mjs`,
  `lib/current-session-artifact-export.mjs` (the current-session PNG admission
  delegate imported by kernel evaluate),
  `lib/continuity-status.mjs`, `lib/critic-export-policy.mjs`,
  `lib/commit-message-policy.mjs`,
  `lib/critic-route-v3.mjs`, `lib/critic-session-model-route.mjs`,
  `lib/critic-skip-decision.mjs`,
  `lib/critical-action-approval-request.mjs`, `lib/document-hooks.mjs`,
  `lib/dispatch-record.mjs`,
  `lib/entrypoint.mjs`, `lib/feature-package-registration.mjs`,
  `lib/feature-package-topology.mjs`,
  `lib/gate-estimate.mjs`, `lib/git-cmd.mjs`,
  `lib/human-guard-override.mjs`, `lib/human-role-labels.mjs`,
  `lib/machine-plane.mjs`, `lib/manifest.mjs`, `lib/onboarding-continuity.mjs`,
  `lib/onboarding-continuity-session-cleanup-orphan.mjs`,
  `lib/onboarding-continuity-session-cleanup-private.mjs`,
  `lib/onboarding-continuity-session-cleanup-release.mjs`,
  `lib/onboarding-continuity-session-cleanup.mjs`,
  `lib/onboarding-continuity-support.mjs`,
  `lib/plan-spec-state-v2.mjs`, `lib/plan-spec-state-v2-schema.mjs`,
  `lib/plan-spec-state-v2-transitions.mjs`, `lib/po-key-directory.mjs`,
  `lib/po-gate-authority.mjs`,
  `lib/po-gate-profile-publisher.mjs`, `lib/private-boundary.mjs`,
  `lib/project-authority.mjs`, `lib/project-authority-vendor.mjs`,
  `lib/project-onboarding-ready-gate.mjs`, `lib/project-onboarding-v3.mjs`,
  `lib/project-onboarding-v3-author-identity.mjs`,
  `lib/protected-test-paths.mjs`, `lib/publication-authority.mjs`,
  `lib/publication-bundle.mjs`, `lib/publication-bundle-v2.mjs`,
  `lib/publication-capability-preflight.mjs`, `lib/rebase-authority.mjs`,
  `lib/recovery-preview-attestation.mjs`,
  `lib/repository-path-identity.mjs`, `lib/review-economy.mjs`,
  `lib/runner-native-continuation.mjs`,
  `lib/runner-profile-migration-v2.mjs`,
  `lib/runner-profile-migration-v3.mjs`, `lib/runner-profiles-v2.mjs`,
  `lib/runner-profiles-v3.mjs`, `lib/runtime-projection-v2.mjs`,
  `lib/runtime-projection-v3.mjs`, `lib/schema-lite.mjs`,
  `lib/signed-quality-package.mjs`,
  `lib/writer-commit-capability.mjs` (candidate 20d, G20-66: a sanctioned writer records the
  exact protected paths and bytes it wrote; the pre-commit hook admits only a staged blob that
  hashes to a recorded digest, never a gate-strength or shipped-baseline path),
  `lib/session-cleanup-recovery.mjs`, `lib/source-observation.mjs`,
  `lib/successful-spawn.mjs`, `lib/windows-private-state.mjs`,
  `lib/worktree-lifecycle.mjs`, `lib/worktree-lifecycle-cleanup.mjs`,
  `lib/worktree-lifecycle-custody.mjs`, `lib/worktree-lifecycle-support.mjs`,
  `lib/critic-session-result.mjs`, `lib/critic-packet-checkout.mjs`,
  `lib/critic-skip-coverage-range.mjs`, `lib/critic-runner-manifest-parity.mjs`,
  `lib/critical-action-approval-card.mjs`, `lib/human-command-render.mjs`,
  `lib/security-scanner-diagnostics.mjs`, `scripts/security-adapters/osv-scanner.mjs`,
  `scripts/security-adapters/semgrep.mjs` (candidate 33, kernel-closure S1: leaves imported by kernel files),
  `lib/settled-pending-plan.mjs` (candidate 33, kernel-closure S2: the settled-pending planner, split out of `lib/routine-repair.mjs`),
  `lib/architecture-module-inventory.mjs`, `lib/architecture-overview.mjs`, `lib/architecture-baseline-core.mjs`,
  `lib/architecture-fitness-baseline.mjs`, `lib/architecture-adoption-state.mjs` (candidate 33, L3-arch: the implementations the kernel-listed architecture scripts import from lib),
  `lib/architecture-fitness-evaluators.mjs`, `lib/architecture-fitness-core.mjs`, `lib/architecture-remedy.mjs` (candidate 33, L3-arch part 2: the fitness evaluators in two parts and the remedy code),
  `lib/publication-close-journal-core.mjs`, `lib/push-gate-satisfiability-core.mjs`, `lib/capture-evidence-core.mjs`,
  `lib/dispatch-record-write-core.mjs`, `lib/dispatch-authorship-verify-core.mjs`, `lib/po-human-approval-core.mjs` (candidate 33, L3-pub group 1: the code of the publication, push-gate, evidence, dispatch-record and approval scripts),
  `lib/usage-ledger-core.mjs` (C75 R: imported by the kernel file `lib/dispatch-record-write-core.mjs` since C75 C, which reads the model a child's own transcript records from its step parser), `lib/runner-usage-v1.mjs` (C75 R: `lib/usage-ledger-core.mjs` imports its attribution limits), `lib/route-receipt.mjs` (C75 R: `lib/runner-usage-v1.mjs` imports the route-receipt adapters and validator), `lib/routing-projection.mjs` (C75 R: `lib/route-receipt.mjs` imports the runner-assignment projection and direct-route validator),
  `lib/pre-push-hook-install-core.mjs`, `lib/commit-msg-hook-install-core.mjs`, `lib/settings-allowlist-merge-core.mjs`, `lib/v3-bootstrap-authority-core.mjs`,
  `lib/codex-sandbox-select-core.mjs`, `lib/codex-app-server-health-core.mjs`, `lib/repository-mode-promote-core.mjs`, `lib/check-private-identifiers-core.mjs`,
  `lib/continuity-status-core.mjs`, `lib/session-power-controller-core.mjs`, `lib/check-spec-retention-core.mjs`, `lib/rigor-floor-core.mjs`,
  `lib/report-interruptions-core.mjs`, `lib/gitleaks-core.mjs` (candidate 33, L3-pub group 2: the code of the hook-installer, settings, bootstrap-authority, sandbox, health and helper scripts),
  `lib/guard-command-grammar-core.mjs` (candidate 33, L2-grammar: the implementation of the command grammar, whose hook file `hooks/guard-command-grammar.mjs` is now its facade),
  `lib/guard-gate-strength-core.mjs` (candidate 33, L2-gate: the gate-strength table, the live-plugin-root rule (GS-6) and the path matcher, whose hook `hooks/guard-gate-strength.mjs` imports and re-exports them),
  `lib/guard-dispatch-core.mjs`, `lib/guard-dispatch-budget-core.mjs` (candidate 33, L2-dispatch: the briefing route binding and the launch-observation pieces moved out of the two dispatch hooks, which import them),
  `lib/project-onboarding-v3-core.mjs`, `lib/project-onboarding-v3-recovery-core.mjs`, `lib/human-guard-override-patch-core.mjs` (candidate 33: the onboarding source-recovery and manifest-repair block and the override patch-envelope converter, moved out of the two kernel-listed lib files, which import and re-export them; `policySha256` of the override plugin identity binds the facade together with every `lib/human-guard-override-*-core.mjs` file, so a cut of the override code never drops bytes out of the identity),
  `lib/critic-accepted-contract-core.mjs`, `lib/pipeline-state-accepted-contract-core.mjs`, `lib/pipeline-state-plan-approval-core.mjs` (candidate 33, PS second cut: the accepted-delivery-contract reader, the plan-approval observer for calibration and the critic accepted-contract implementation, moved out of `scripts/pipeline-state.mjs` and `lib/critic-accepted-contract.mjs`, which import and re-export them; they hold no state write),
  `lib/pipeline-state-authority-owner-slot.mjs` (candidate 33, trust-anchor slice 1, ADR-0108: the leaf owner slot of the state-authority write seam; it holds the `run` of `scripts/pipeline-state.mjs` and the owner key, admits one claim, set once, from that script's own module file, and imports nothing; the script claims it at load and `lib/onboarding-continuity.mjs` starts the sanctioned State run through it, so a window must not cover it),
  `lib/pipeline-state-authority-core.mjs` (candidate 33, trust-anchor slice 2, ADR-0108: the owner core of the state-authority write seam; it holds the invocation cell that decides which State-write and companion-write handle is honoured, the calibration witness with its inspector and the owner port, which opens only for the owner key of the slot and has a closed method list; `scripts/pipeline-state.mjs` reads and assigns the cell through that port and `lib/calibration-verify-commit-transition.mjs` imports the inspector, so a window must not cover it),
  `lib/pipeline-state-authority-lock-core.mjs` (candidate 33, trust-anchor slice 3, ADR-0108: the writer-lock cluster of the state authority, moved out of `scripts/pipeline-state.mjs`, which imports it and passes on its lock names; it holds the continuity lock path and record parser, the exclusive publication and the acquisition of the writer lock, and the set of lock objects it handed out together with the one inspector that reads it, so a lock object that this file did not acquire is unknown to every State write and release; the facade keeps the release, the ownership assertion and the atomic State write, so a window must not cover it),
  `lib/pipeline-start-preflight-core.mjs` (candidate 33, layering hooks: the plugin-manifest version resolver and the bootstrap scratch lifecycle moved out of `scripts/pipeline-start-preflight.mjs`, which imports and re-exports them; the kernel hook `hooks/staleness-check.mjs` imports it, so a window must not cover it),
  `lib/ruleset-update-policy-core.mjs`, `lib/pipeline-update-channel-core.mjs`, `lib/ruleset-freshness-core.mjs` (candidate 33, layering hooks rest: the update-policy code, the update-channel selection and writer and the update-availability observation moved out of `scripts/ruleset-update-policy.mjs`, `scripts/pipeline-update-channel.mjs` and `scripts/ruleset-freshness.mjs`, which import and re-export them; the kernel hook `hooks/staleness-check.mjs` imports the availability core, so a window must not cover any of the three),
  `lib/po-human-approval-ceremony-core.mjs` (candidate 33, L3-rest edge 3: the ceremony-owner seam of `scripts/po-human-approval.mjs`, the operation map and the owned-operation functions; the script registers its executor once through a set-once port that refuses a second different executor, a non-function and a call before registration),
  `lib/po-human-approval-commands-core.mjs` (candidate 33, layering guard imports: the frozen list of attended human signing subcommands, moved out of `scripts/po-human-approval.mjs`, which re-exports it; the kernel-listed guard file `lib/guard/po-commands.mjs` imports it, so a window must not cover it),
  `lib/owning-verification-controller-core.mjs` (candidate 33, layering guard catalogue: the owning-course task-source reader and its input helpers moved out of `scripts/owning-verification-controller.mjs`, which imports them and re-exports the reader; the kernel-listed guard file `lib/guard/command-catalogue.mjs` imports it, so a window must not cover it),
  `lib/subagent-identity-core.mjs` (candidate 33, layering guard receipt: the dispatched-subagent identity resolver and its fixed sentinel identity moved out of `hooks/guard-dispatch-budget.mjs`, which re-exports them; the kernel-listed guard file `lib/guard/bootstrap-receipt.mjs` imports it, so a window must not cover it),
  `lib/tool-identity-core.mjs` (candidate 33, layering security readiness: the whole tool-identity implementation moved out of `scripts/tool-identity.mjs`, which is now its facade and keeps its own entry; the five `scripts/security-readiness/` files import the core, so a window must not cover it),
  `lib/check-clone-provisioning-core.mjs`, `lib/installed-plugin-attestation-host-core.mjs` (candidate 33, layering preflight dependencies: the whole implementation of `scripts/check-clone-provisioning.mjs` and `scripts/installed-plugin-attestation-host.mjs` moved into lib; the two scripts keep their command lines and their own entries and re-export every name; the kernel-listed `scripts/pipeline-start-preflight.mjs` imports both cores, so a window must not cover either),
  `lib/pipeline-start-preflight-observe-core.mjs`, `lib/pipeline-start-preflight-hooks-core.mjs`, `lib/pipeline-start-preflight-plugin-core.mjs` (candidate 33, layering preflight observer: `observePipelineStartPreflight` and its declaration closure moved byte-exact out of `scripts/pipeline-start-preflight.mjs`, which keeps its command line and re-exports every name; the kernel-listed script and the kernel-listed guard file `lib/guard/command-catalogue.mjs` import the observer core, so a window must not cover any of the three; the closure also adds role-scope and model-role helpers to `lib/pipeline-start-preflight-core.mjs`, which keeps its own entry),
  `lib/sync-process.mjs` (candidate 70, C70 Q: the synchronous spawn helper that closes stdin, so a spawn under the Codex `:workspace` sandbox neither reports EPERM nor hangs on a stdin pipe; the kernel-listed `scripts/pipeline-start-preflight.mjs`, `scripts/toolchain-preflight.mjs`, `lib/node-sandbox-probe.mjs` and `lib/tool-identity-core.mjs` import it, as do `lib/pipeline-start-preflight-hooks-core.mjs` and `lib/pipeline-start-preflight-plugin-core.mjs`, so a window must not cover it; it imports only `node:` builtins),
  `lib/browser-capability-readback.mjs` (candidate 70, C70 T: the non-gating browser capability readback, one probe per host key kept as private state, that the kernel-listed `scripts/pipeline-start-preflight.mjs` imports and shows on the bootstrap line, so a window must not cover it; it receives its probe as an argument and imports only `node:` builtins and the already-listed `lib/private-boundary.mjs` and `lib/po-key-directory.mjs`),
  `scripts/codex-app-server-model-probe.mjs` (candidate 33: spawned by the kernel script `scripts/codex-app-server-health.mjs` through a process shape the closure suite's spawn scanner does not model; it imports only `node:` builtins; modelling the other spawn shapes in the scanner is a separate follow-up),
  `lib/pre-commit-hook-install-core.mjs` (candidate 33, L3-rest edge 2: the pre-commit hook installer code, whose script `scripts/pre-commit-hook-install.mjs` re-exports it; the file is 1,192 lines, accepted under the 1,300-line bound),
  `lib/push-prepare-core.mjs`, `lib/pipeline-state-core.mjs` (candidate 33: the remote-commit reader and the state read port moved out of the kernel scripts `scripts/push-prepare.mjs` and `scripts/pipeline-state.mjs`, which import and re-export them),
  `lib/session-requester-bridge-child.mjs`, `lib/session-requester-bridge-continuity.mjs`,
  `lib/session-requester-bridge-core.mjs`, `lib/session-requester-bridge-owner-route.mjs`,
  `lib/yaml-lite.mjs`, `lib/human-guard-override-c34-1-core.mjs`, `lib/human-guard-override-c34-2-core.mjs`, `lib/human-guard-override-c34-3-core.mjs`, `lib/human-guard-override-c34-4-core.mjs`, `lib/human-guard-override-c34-5-core.mjs`, `lib/human-guard-override-c34-6-core.mjs`, `lib/human-guard-override-c34-7-core.mjs`, `lib/human-guard-override-c34-8-core.mjs`, `lib/onboarding-continuity-c34-2.mjs`, `lib/onboarding-continuity-c34-3.mjs`, `lib/onboarding-continuity-c34-4.mjs`, `lib/onboarding-continuity-c34-5.mjs`, `lib/onboarding-continuity-c34-11.mjs`, `lib/onboarding-continuity-c34-1.mjs`, `lib/onboarding-continuity-c34-6.mjs`, `lib/onboarding-continuity-c34-7.mjs`, `lib/onboarding-continuity-c34-8.mjs`, `lib/onboarding-continuity-c34-9.mjs`, `lib/onboarding-continuity-c34-10.mjs`, `lib/onboarding-continuity-c34-12.mjs`, `lib/project-onboarding-v3-c34-1.mjs`, `lib/project-onboarding-v3-c34-2.mjs`, `lib/project-onboarding-v3-c34-3.mjs`, `lib/project-onboarding-v3-c34-4.mjs`, `lib/project-onboarding-v3-c34-5.mjs`, `lib/project-onboarding-v3-c34-6.mjs`, `lib/project-onboarding-v3-c34-7.mjs`, `lib/project-onboarding-v3-c34-8.mjs`, `scripts/pipeline-state-c34-1.mjs`, `scripts/pipeline-state-c34-2.mjs`, `scripts/pipeline-state-c34-4.mjs`, `scripts/pipeline-state-c34-5.mjs`, `scripts/pipeline-state-c34-6.mjs`, `scripts/pipeline-state-c34-7.mjs`, `scripts/pipeline-state-c34-8.mjs`, `scripts/pipeline-state-c34-9.mjs`, `scripts/pipeline-state-c34-10.mjs`, `scripts/pipeline-state-c34-11.mjs`, `scripts/pipeline-state-c34-12.mjs`, `scripts/pipeline-state-c34-13.mjs`, `scripts/pipeline-state-c34-14.mjs`, `scripts/pipeline-state-c34-15.mjs`, `scripts/pipeline-state-c34-16.mjs`, `scripts/project-onboarding-v3-cli-support.mjs`, `scripts/push-prepare-cli-support.mjs`, `scripts/session-critic-finalizer-cli-support.mjs`, `lib/guard/command-catalogue-core.mjs`, `lib/guard/shell-grammar-core-1.mjs`, `lib/guard/shell-grammar-core-2.mjs`, `hooks/guard-dispatch-host-support.mjs`, `scripts/pipeline-state-c34-3.mjs`, `lib/git-cmd-core.mjs`, `lib/protected-test-paths-core.mjs`, `lib/guard-dispatch-budget-part-1.mjs`, `lib/guard-dispatch-budget-part-2.mjs`, `lib/native-goldfish-host-state-part-1.mjs`, `lib/native-goldfish-host-state-part-2.mjs`, `lib/native-goldfish-host-state-part-3.mjs`, `scripts/po-human-approval-part-1.mjs`, `scripts/po-human-approval-part-2.mjs`, `scripts/po-human-approval-part-3.mjs`, `lib/model-family-host-store-core.mjs`, `lib/local-worker-supervisor-core.mjs`, `lib/session-authority-registry-part-1.mjs`, `lib/session-authority-registry-part-2.mjs`, `lib/pre-commit-hook-install-template-core.mjs`, `lib/continuity-state-support.mjs`, `lib/feature-package-registration-support.mjs`, `lib/review-economy-support.mjs`, `lib/runner-profile-migration-v2-support.mjs`, `lib/runner-profile-migration-v3-support.mjs`, `lib/session-cleanup-recovery-support-1.mjs`, `lib/session-cleanup-recovery-support-3.mjs`, `lib/session-cleanup-recovery-support-2.mjs`, `lib/governance-event-store-support-1.mjs`, `lib/governance-event-store-support-2.mjs`, `lib/critic-dispatch-preflight-cli-support.mjs`, `lib/critic-course-admission-support.mjs`, `lib/backlog-state-support-1.mjs`, `lib/backlog-state-support-2.mjs`, `lib/critic-generic-batch-support.mjs`, `lib/po-gate-authority-read-support.mjs`, `lib/review-admission-read-support-1.mjs`, `lib/review-admission-read-support-2.mjs`, `lib/slice-queue-support.mjs`, `lib/onboarding-init-cli-support-1.mjs`, `lib/onboarding-init-cli-support-2.mjs`, `lib/onboarding-init-first-form.mjs`, `lib/onboarding-writability-probe.mjs`, `lib/guard-maintenance-window-kernel-paths-a.mjs`, `lib/guard-maintenance-window-kernel-paths-b.mjs`, `lib/guard-maintenance-window-core.mjs`, `scripts/codex-app-server-health.mjs`, `scripts/codex-critic-session-route.mjs`,
  `scripts/continuity-status.mjs`, `scripts/pipeline-state.mjs`,
  `scripts/po-gate-profile-repair.mjs`, `scripts/project-onboarding-v3.mjs`,
  `scripts/register-feature-package.mjs` and `lib/close-chain-guide.mjs` (candidate 20b,
  G20-51: `pipeline-state.mjs` materialize-architecture runs the registration as a child),
  `scripts/settings-allowlist-merge.mjs`,
  `scripts/publication-close-journal.mjs`, and
  `scripts/v3-bootstrap-authority.mjs`. A second closure gap (VFX2-GMW,
  `sprint_phoenix` merge, 2026-08-26) added: `lib/agent-decision-journal.mjs`,
  `lib/authority-revision-proof.mjs`, `lib/control-execution-exchange.mjs`,
  `lib/control-execution-lifecycle-event.mjs`,
  `lib/decision-reference-dual-evaluation.mjs`, `lib/external-push-ledger.mjs`,
  `lib/governance-action-artifact.mjs`, `lib/governance-action-events.mjs`,
  `lib/governance-gate-action.mjs`,
  `lib/governance-recovery-reconciliation-action.mjs`,
  `lib/governance-event-store.mjs`,
  `lib/governance-event.mjs`,
  `lib/guard-authority-ledger-intake.mjs`, `lib/guard-handoff-offer.mjs`,
  `lib/human-decision-attribution.mjs`, `lib/human-governance-decision.mjs`,
  `lib/human-governance-ledger.mjs`, `lib/human-role-exception-decision.mjs`,
  `lib/lifecycle-governance-events.mjs`, `lib/onboarding-consent-marker.mjs`,
  `lib/onboarding-consent-scope.mjs` (G20-45, 2026-11-08: the one list of steps the
  onboarding consent covers, imported by `pipeline-state.mjs`,
  `project-onboarding-v3.mjs` and `pipeline-start-preflight.mjs`; it decides which
  printed actions are marked as covered by the consent, so a window covering it would
  let one edit widen that claim),
  `lib/threat-model-approval-request.mjs`, and `lib/threat-model.mjs`. A third
  closure gap (NVA-KERNELDYN-1, 2026-08-27 — `pre-push-hook-install.mjs`'s
  dynamic `import()` edges, resolved via a declared table rather than the
  static scanner, plus two unrelated pre-existing gaps GMWKC01 found already
  open) added: `hooks/guard-dispatch-budget.mjs`,
  followed by `lib/dispatch-budget-core.mjs` in the 2026-09-11 closure refresh and
  `lib/dispatch-model-exception.mjs` (2026-11-17: the PO-recorded model exception
  store, imported by `hooks/guard-dispatch.mjs` and `lib/dispatch-model-enforcement.mjs`,
  so a window covering it would let one edit decide which model a dispatch is
  admitted on);
  the original group continues with `lib/plan-authority-staging-guard.mjs`,
  `lib/security-completeness-gate.mjs`,
  `lib/security-evidence-evaluator.mjs`, `lib/verify-evidence-path.mjs`,
  `lib/checkpoint-push-audit.mjs`, and
  `scripts/pre-push-hook-install.mjs`. A later refresh of the same table
  (2026-10-31: the install hook's declared dynamic-import edges had drifted from
  eight to ten sites, and `push-init.mjs` and `critic-dispatch-preflight.mjs`
  had gained a static import) added `lib/published-tag-push.mjs`, which decides
  whether a push targets a published tag, and `lib/architecture-push-currency.mjs`,
  which holds the architecture-currency check both entry scripts consult before
  a push or a Critic dispatch, so a window covering either would let one edit
  change what the push or dispatch gate admits. A fourth closure gap (NVA-KERNELDOC-1,
  2026-08-27) added: `lib/onboarding-staging-authoring.mjs`, imported by both
  `guard-gate-strength.mjs` (GS-15) and `guard-lifecycle-ready.mjs` — it holds
  the shared predicate that decides when the GS-15 refusal stands down for the
  bootstrap-binding design-package authoring admission, so a window covering
  it would let an edit widen that stand-down. A fifth (NVA-INTAKEARGV-1,
  2026-08-27) added: `lib/onboarding-argv-shapes.mjs`, reached from
  `guard-lifecycle-ready.mjs` through both `project-onboarding-v3.mjs` modules —
  it holds the single declaration of the argv shape the guard admits for every
  mutating onboarding command, so a window covering it would let one edit widen
  that admission for all five commands at once. A sixth closure gap
  (NVA-V22-KERNELCLOSURE, 2026-08-28 — a comment-parsing false positive that
  had been crashing the walk before it reached these edges was fixed in
  `f7bfa43e`, and the closure test then reported this whole family, reached
  from `guard-lifecycle-ready.mjs` and both `project-onboarding-v3.mjs`
  modules above, in one pass) added: `hooks/staleness-check.mjs`,
  `lib/bootstrap-payload-budget.mjs`, `lib/codex-host-plugin-list.mjs`,
  `lib/copy-safe-command.mjs`, `lib/public-core-observation.mjs`,
  `lib/public-core-origin-allowlist.mjs`, `lib/ruleset-source.mjs`,
  `lib/self-application-attestation-gate.mjs`,
  followed in the 2026-09-11 closure refresh by
  `lib/installed-plugin-attestation.mjs`, `lib/provenance-attestation.mjs`,
  `lib/provenance-envelope.mjs`; the original group continues with
  `lib/trusted-tool-resolution.mjs`,
  `lib/verify-selection.mjs`, `scripts/pipeline-start-preflight.mjs`,
  followed in that same refresh by
  `scripts/installed-plugin-attestation-host.mjs`; then
  `scripts/pipeline-update-channel.mjs`, `scripts/po-approval-request.mjs`,
  `scripts/po-human-approval.mjs` (the script the human uses to sign),
  `scripts/dispatch-authorship-verify.mjs` (the dynamically loaded authored-commit check),
  `scripts/portable-agy-authorship-export.mjs` and
  `scripts/portable-critic-export.mjs` (its child-process proof checks),
  plus their non-liftable first-party dependencies:
  `lib/architecture-effective-decisions.mjs`,
  `lib/architecture-decision-continuity.mjs`,
  `lib/architecture-decision-waiver-store.mjs`,
  `lib/organization-architecture-source.mjs`,
  `lib/organization-architecture-source-store.mjs`,
  `lib/native-goldfish-host-observation.mjs`,
  `lib/native-goldfish-host-return.mjs`,
  `lib/native-goldfish-host-state.mjs`,
  `lib/agent-model-registry.mjs`,
  `lib/agy-host-commit-admission.mjs`,
  `lib/agy-host-observed-local-readback.mjs`,
  `lib/agy-host-observed-receipt.mjs`,
  `lib/agy-host-observed-store.mjs`,
  `lib/agy-final-return.mjs`,
  `lib/agy-session-authority.mjs`,
  `lib/agy-session-dispatch.mjs`,
  `lib/antigravity-execution-host.mjs`,
  `lib/critic-disposition-addendum.mjs`,
  `lib/portable-agy-authorship-export.mjs`,
  `lib/portable-critic-export.mjs`, and
  `lib/role-dispatch-preflight.mjs`,
  `scripts/push-gate-satisfiability.mjs`, `scripts/push-prepare.mjs`,
  `scripts/ruleset-freshness.mjs`, and `scripts/ruleset-update-policy.mjs`. A
  seventh gap (NVA-V25-DRIVERKERNEL, 2026-08-29) is a different shape than the
  six above: the closure walk only follows edges FROM a kernel file outward,
  so a module that instead IMPORTS a kernel module is structurally invisible
  to it. `scripts/push-init.mjs` imports `scripts/push-gate-satisfiability.mjs`,
  `scripts/push-prepare.mjs`, and `lib/push-destination-policy.mjs` (all kernel)
  directly, and its own
  code constructs the `signatureCommand` object handed to the PO as the exact
  text of the human-attended push-authorization signature command — the same
  class of artifact `scripts/po-human-approval.mjs` produces. An eighth gap
  (NVA-V26-SIGNINGIMPORTERS, 2026-08-29), the same importer-not-import-target
  shape as the seventh: `scripts/signing-ceremony.mjs` and
  `scripts/po-approval-gate.mjs` both statically import and directly invoke
  `scripts/po-human-approval.mjs`'s `runHumanApproval` (already kernel above)
  — signing-ceremony.mjs's own header states its passphrase prompt "behave[s]
  identically to running po-human-approval.mjs sign-intent directly". A
  corrupted copy of either could substitute or alter what the human is asked
  to confirm/sign, or misreport the outcome, without any other kernel file
  needing to change. Closing this pulled in one further edge —
  `scripts/guard-maintenance-window.mjs`, the CLI wrapper
  signing-ceremony.mjs imports to orchestrate the maintenance-window ceremony
  end to end, whose own first-party imports were already all kernel. A class
  sweep for the same shape elsewhere in the plugin found one more:
  `scripts/guard-human-override.mjs`, the CLI wrapper around
  `lib/human-guard-override.mjs` (already kernel above) that statically
  imports and directly invokes that library's authorize/authorize-by-signature/
  plan functions to arm a Human Guard Override capability — the same
  relationship applied to the HGO ceremony instead of the GMW/push ceremony.
  Added: `scripts/guard-human-override.mjs`,
  `scripts/guard-maintenance-window.mjs`, `scripts/po-approval-gate.mjs`, and
  `scripts/signing-ceremony.mjs`. A ninth gap (NVA-CF-GMWKC-RETRY, 2026-08-29),
  reached transitively: `scripts/project-onboarding-v3.mjs` (already kernel above)
  statically imports `scripts/pre-commit-hook-install.mjs`, which was not yet
  listed. That file's own dynamic `import()` edges (declared in
  `DYNAMIC_IMPORT_EDGES`, since its target directories are install-time-bound
  paths, not literal specifiers the static scanner can read) name
  `scripts/check-protected-path-integrity.mjs`, also not yet listed -- its own
  static imports (`guard-gate-strength.mjs`, `protected-test-paths.mjs`,
  `entrypoint.mjs`) are all already kernel above, so no further hops are needed.
  Added: `scripts/pre-commit-hook-install.mjs` and
  `scripts/commit-msg-hook-install.mjs` and
  `scripts/check-protected-path-integrity.mjs`. The commit-msg installer is
  reached from the same onboarding kernel and dynamically imports the shared
  commit-message policy plus project-authority resolver through install-time
  paths declared in the closure test. An unrelated pre-existing gap
  GMWKC01 found already open at this dispatch's base commit --
  `lib/onboarding-continuity.mjs` and `lib/project-onboarding-v3.mjs` (both
  already kernel above) already imported `lib/onboarding-language-correction.mjs`
  before this dispatch touched anything -- was closed alongside: added
  `lib/onboarding-language-correction.mjs`. A tenth gap (NVA-B-KERNELEDGE,
  2026-09-01): commit `54fb5006` gave `scripts/pre-commit-hook-install.mjs`
  (already kernel above) a fourth dynamic `import()` call site resolving to
  `lib/handover-rotation.mjs` (declared in `DYNAMIC_IMPORT_EDGES`, since
  `PLUGIN_LIB_DIR` is an install-time-bound path, not a literal specifier the
  static scanner can read), used to read the handover-file configuration ahead
  of the commit-size check. Its own only first-party import,
  `lib/project-authority.mjs`, is already kernel above, so no further hops are
  needed. Added: `lib/handover-rotation.mjs`.
- Consumer Verify adds `lib/consumer-baseline-verify.mjs` and `lib/consumer-verify.mjs`, imported by the kernel evidence
  producer, and `scripts/consumer-verify-check.mjs`, the generated adapter's
  dynamic import target. The producer supplies that dispatcher's fixed URL from
  the executing plugin. Both first-party modules are never liftable; the closure
  suite binds the declared dynamic edge to the exported URL and continues to
  reject unclassified dynamic imports. The generated consumer adapter is checked
  byte-for-byte before evidence production; it is not an author-repository asset.
- The 2026-09-12 Nova B closure refresh adds
  `lib/dispatch-budget-binding.mjs`, `lib/dispatch-policy.mjs`,
  `lib/governance-hgo-consumption-action.mjs`, and
  `lib/governance-hgo-consumption-source.mjs`. Already-kernel dispatch-budget
  and HGO enforcement modules import these delegates, so a maintenance window
  cannot rewrite the delegated decision or its durable evidence.
- The 2026-11-16 candidate 30 closure adds `lib/design-review-observation.mjs`.
  The already-kernel `hooks/guard-dispatch.mjs` imports it to count readiness-review
  rounds that never reached a receipt (the dispatch-side round cap), so a maintenance
  window cannot rewrite that count and hide an unreceipted round.
- The 2026-11-23 candidate 50 closure (GMWKC01) adds
  `lib/design-review-briefing.mjs`, `lib/critic-delta-targets.mjs`,
  `lib/critic-delta-confinement-core.mjs`, `lib/parallel-wave-gate.mjs`,
  `lib/correction-wave-policy.mjs`, `lib/fanout-governor.mjs`,
  `lib/module-dispatch-scope.mjs`, and `lib/module-slice-proposal.mjs`.
  Already-kernel `hooks/guard-dispatch.mjs`, `lib/dispatch-policy.mjs`,
  `lib/critic-source-return.mjs`, and `scripts/session-critic-finalizer.mjs`
  import these modules for review-briefing binding, delta-hunk confinement,
  parallel-wave fan-out governance, and module-scoped correction enforcement,
  so a maintenance window must not be able to rewrite any of them.
- The C68 D16 closure repair (GMWKC01) adds ten first-party modules that
  already-kernel files import since the C68 chain:
  `lib/onboarding-scaffold-paths.mjs` (imported by `lib/project-onboarding-v3.mjs`
  and `lib/stage0-commit-footprint.mjs`), `lib/codex-custom-agents.mjs`
  (`lib/runtime-projection-v3.mjs`), `lib/close-critic-disposition.mjs`
  (`lib/critical-action-approval-card.mjs`, `lib/close-acceptance-record.mjs`,
  `lib/critic-acknowledgement.mjs`), `lib/stage0-commit-footprint.mjs`
  (`lib/commit-msg-hook-install-core.mjs`, a declared dynamic edge),
  `scripts/commit-pipeline-owned.mjs` (`scripts/register-feature-package.mjs`),
  `lib/security-triage-receipt.mjs` (`lib/security-completeness-gate.mjs`),
  `lib/running-goldfish-scope.mjs` (`lib/agy-host-commit-admission.mjs` and
  `scripts/commit-pipeline-owned.mjs`), `lib/codex-critic-launch-route.mjs`
  (`lib/critic-route-assurance.mjs`), `scripts/architecture-boundary-check.mjs`
  (`scripts/pipeline-state-c34-13.mjs`),
  `lib/architecture-contract-bypass-ratchet.mjs`
  (`scripts/architecture-boundary-check.mjs`), and `lib/design-size-budget.mjs`
  (`scripts/pipeline-state-c34-13.mjs`). The commit-msg hook core's
  declared dynamic edges now name its seventh call site, and
  `lib/stage0-commit-footprint.mjs` declares its one lazy
  `lib/guard-devplan-policy.mjs` edge, so a maintenance window cannot rewrite
  what the stage-0 commit footprint, the onboarding scaffold set, the
  close-critic disposition or the boundary ratchet decide.
- Candidate 70 (C70 N and U, T1 slice S2a; ADR-0056 addendum 2026-11-28) adds the
  read-only predicate of the accepted-candidate follow-up rule,
  `lib/accepted-candidate-follow-up.mjs`, and the two read-only modules it
  imports: `lib/close-acceptance-record-read.mjs` (the acceptance-record parser
  and its section rules, split out of the writer `lib/close-acceptance-record.mjs`)
  and `lib/critic-export-receipt-read.mjs` (the Critic export receipt check, split
  out of `lib/critic-course-admission-support.mjs`). None of the three imports a
  module that writes, so a maintenance window cannot rewrite what decides which
  commits may follow an accepted candidate in one signed push.
- Candidate 72 (W6 decoupling cascade and the W6-RC kernel-closure reconcile) adds the write-free
  read homes that kernel modules now import, each moved verbatim out of a module that also writes:
  `lib/critic-verify-lifecycle-read.mjs` (the consumed-course readers of
  `lib/critic-verify-lifecycle.mjs` and `lib/critic-review-lineage.mjs`),
  `lib/critic-generic-batch-read.mjs` (the review-unit reader of
  `lib/critic-generic-batch.mjs`), `lib/worktree-discovery-read.mjs` (repository
  discovery for `lib/worktree-lifecycle-support.mjs`),
  `lib/pipeline-state-accepted-contract-read.mjs`, `lib/dispatch-budget-binding-read.mjs`,
  `lib/dispatch-budget-launch-observation-read.mjs` and `lib/hardened-read-only-fd.mjs` (the one
  read-only open, `O_RDONLY | O_NOFOLLOW`, proven by GST33c). It also names the first-party modules
  the C72 slices made reachable from kernel files: `lib/critic-briefing-build.mjs` and
  `lib/spec-risk-trace.mjs` (the Critic briefing builder of
  `scripts/session-critic-finalizer.mjs`), `lib/agy-native-goldfish.mjs` with its lazily loaded
  `lib/windows-worktree-hardening.mjs` (imported by `scripts/dispatch-record-write.mjs`),
  `lib/session-power-address-repair.mjs` (the start preflight),
  `lib/architecture-boundary-module-pairs.mjs` (the module-pair entries that
  `lib/gate-definition-changes.mjs`, `lib/protected-test-paths-core.mjs`,
  `scripts/pipeline-state-c34-14.mjs` and `scripts/architecture-boundary-check.mjs` read) and
  `scripts/session-authority-repair.mjs` (imported by `scripts/pipeline-state-c34-14.mjs`; it in
  turn imports `lib/routine-repair.mjs`, whose one spawn site now refuses every script but its
  three constants). The closure scan follows a single script constant per spawn site, so it traces
  that site to `scripts/session-authority-repair.mjs` only; the other two scripts the site can start
  (`scripts/slice-queue.mjs`, `scripts/continuity-owner-route.mjs`) are not kernel paths, because
  `scripts/slice-queue.mjs` reaches `scripts/dispatch-briefing.mjs` and its lazy imports, which the
  closure test's `DYNAMIC_IMPORT_EDGES` table does not declare yet (a recorded follow-up of
  candidate 72, not a decision that they are safe to rewrite in a window).
  A maintenance window therefore cannot rewrite what any of these decides while leaving the
  importing kernel module byte-for-byte intact.
- Candidate 75 (AK2) adds `lib/audit-store-resolve.mjs` (the one audit store resolver that
  `scripts/push-init.mjs` reads) and `lib/machine-plane.mjs` (the per-machine plane that resolver
  reads its `auditStore` setting from), so a window cannot redirect the readback's independent
  evidence store while push-init stays byte-for-byte intact.
- The 2026-09-18 Nova B candidate promotion and evidence closure adds
  `scripts/capture-evidence.mjs` and `lib/release-promotion-envelope.mjs`.
  `guard-lifecycle-ready.mjs` imports `capture-evidence.mjs` and
  `push-prepare.mjs` imports `release-promotion-envelope.mjs`, so neither
  evidence capture nor candidate release promotion can be altered via a
  maintenance window.
- G28's admitted read-only audit command adds `scripts/audit-pack.mjs` as a
  never-liftable Source root. Its direct first-party import
  `scripts/publication-gate-evidence.mjs` is also never liftable. GMWKC01 walks
  their import closure; the other direct dependencies were already protected.
- The implementation entry gate of candidate 20j adds `lib/implementation-entry-gate.mjs`:
  `scripts/pipeline-state.mjs` imports it, so GMWKC01 walks it too.
- The 2026-09-20 Alfred candidate architecture adoption, design advisory, and rigor closure adds:
  `lib/advisory-receipt.mjs`, `lib/architecture-adoption-authority.mjs`,
  `lib/architecture-adoption-orientation.mjs`, `lib/architecture-design.mjs`,
  `lib/architecture-map-scaffold.mjs`, `lib/critic-diagnostic-evidence.mjs`,
  `lib/critic-diagnostic-packet.mjs`, `lib/design-advisory-admission.mjs`,
  `lib/design-advisory-enforcement.mjs`, `lib/design-advisory-final-approval.mjs`,
  `lib/design-advisory-transaction.mjs`, `lib/governance-authority-resolver.mjs`,
  `lib/protected-baseline.mjs`, `scripts/architecture-adoption.mjs`,
  `scripts/architecture-fitness.mjs`, `scripts/architecture-remedy.mjs`,
  `scripts/check-clone-provisioning.mjs`, `scripts/generate-architecture-overview.mjs`,
  `scripts/governance-authority.mjs`, `scripts/module-inventory.mjs`, and
  `scripts/rigor-floor.mjs`.
  Guards (`guard-lifecycle-ready.mjs`, `guard-devplan-policy.mjs`, etc.) import these
  delegates to enforce architecture compliance, advisor admission, and rigor floor gates.
- The 2026-09-21 Alfred candidate close audit and critic verification lifecycle closure adds:
  `lib/architecture-entry-readiness.mjs`, `lib/audit-bundle.mjs`,
  `lib/critic-packet-governance.mjs`, `lib/critic-review-lineage.mjs`,
  `lib/critic-verify-lifecycle.mjs`, `lib/feature-close-audit-receipt.mjs`,
  `lib/governance-review-action.mjs`, `lib/organization-policy.mjs`,
  `lib/requirement-traceability.mjs`, `scripts/check-critic-skip-coverage.mjs`,
  `scripts/critic-dispatch-preflight.mjs`, `scripts/critic-packet-preflight.mjs`, and
  `scripts/session-critic-finalizer.mjs`. The finalizer's model-route selection
  is also protected: `scripts/model-role-dispatch-select.mjs` and its
  Antigravity bootstrap target `scripts/model-role-bootstrap.mjs`.
  The intake and Critic admission dependencies reached from those kernel paths
  also remain protected: `lib/onboarding-initial-answers-state.mjs`,
  `lib/onboarding-initial-answers-transaction.mjs`,
  `lib/onboarding-later-language.mjs`, and `lib/critic-course-admission.mjs`.
  The Critic evidence carry across administration and documentation only commits
  (PO decision 2026-11-04) is imported by `lib/critic-verify-lifecycle.mjs` and
  `lib/critic-course-admission.mjs`, so its decision module `lib/critic-evidence-carry.mjs`
  and its path set `lib/administration-documentation-paths.mjs` are protected too.
  The pure validation half split out of `lib/critic-review-lineage.mjs`
  (`lib/critic-review-lineage-core.mjs`, imported by that kernel path and re-exported
  unchanged) is protected for the same reason.
  The damaged-course locator `lib/course-evidence-gap.mjs` is imported by the State
  writer and `lib/critic-course-admission.mjs`; a discard with a bound Result is admitted
  only on its finding (PO decision 2026-11-10), so it is protected as well.
  The Critic preflight, the session finalizer and the diagnostic producer also import
  `lib/critic-correction-input-bindings.mjs`, `lib/critic-packet-release.mjs`, and
  `lib/critic-required-guardrails.mjs`, which are protected for the same reason.
  The dispatch guard also imports `lib/briefing-file-reference.mjs` (the briefing file pointer of D183,
  which decides the exact prompt bytes a dispatched Goldfish receives), protected for the same reason.
  The lifecycle, dispatch and dispatch-budget hooks also load `lib/authority-trace-hook.mjs`
  (the opt-in authority trace writer, active only when `PIPELINE_AUTHORITY_TRACE=1`), which runs inside those
  kernel hook processes and is protected for the same reason.
  Guards and close coordination import these modules to enforce verified feature close audit and critic lifecycle readback.
- The 2026-09-27 design-workflow, model-role and readiness closure adds:
  `lib/design-workflow-package.mjs`, `lib/design-workflow-approval.mjs`,
  `lib/advisory-attempt-trail.mjs`, `lib/model-role-host-session.mjs`,
  `lib/model-role-host-identity.mjs`, `lib/model-role-host-store.mjs`,
  `lib/model-role-route-source.mjs`, `lib/model-role-approved-policy.mjs`,
  `lib/model-role-host-observations.mjs`, `lib/model-role-v3-baseline.mjs`,
  `lib/model-role-session.mjs`, `lib/model-role-dispatch.mjs`,
  `lib/antigravity-model-host-observation.mjs`,
  `lib/claude-model-host-observation.mjs`,
  `lib/codex-model-host-observation.mjs`,
  `lib/design-readiness-host-evidence.mjs`,
  `lib/physical-scratch-boundary.mjs`, `lib/lifecycle-denial-loop.mjs`, `lib/advisory-route-selection.mjs`, `lib/codex-host-output-custody.mjs`,
  `lib/codex-readiness-host-record.mjs`, `lib/codex-host-process-journal.mjs`, `lib/codex-host-process-launcher.mjs`, `lib/codex-host-process-exec-worker.mjs`, `lib/codex-host-process-supervisor.mjs`, `lib/codex-readiness-ownership-verifier.mjs`, `lib/codex-design-readiness-host-store.mjs`, `lib/codex-readiness-finalization.mjs`, `lib/codex-isolated-structured-host.mjs`, `lib/codex-tool-free-design-readiness.mjs`, `lib/design-readiness-hashes.mjs`, `scripts/codex-design-readiness-host.mjs`, `scripts/codex-design-readiness-bootstrap.mjs`, `scripts/tool-identity.mjs`, `lib/advisory-lifecycle-v2.mjs`,
  `lib/sandboxed-readonly-duty.mjs`, `lib/codex-sandbox-compatibility.mjs`,
  `lib/design-readiness-runner-host-store.mjs`,
  `scripts/codex-sandbox-select.mjs`, and `lib/sandbox-failure.mjs`.
  They are imported by protected design approval, readiness, or model-route
  entry points and therefore must remain inside the same transitive kernel.
- The window record's cryptographic integrity and its TTL.
- The audit visibility of an open or recently-closed window (the bootstrap
  warning).

- The genuine initial Advisor/course and versioned final-package authority closure adds `lib/advisory-receipt-assurance.mjs`, `lib/codex-advisor-admission.mjs`, `lib/codex-advisor-execution.mjs`, `lib/codex-advisor-host-record.mjs`, `lib/codex-advisor-host-store.mjs`, `lib/codex-advisor-request.mjs`, `lib/design-advisor-course-store.mjs`, `lib/design-advisor-course.mjs`, `lib/design-advisor-provenance.mjs`, `lib/design-advisory-coordinator-v2.mjs`, `lib/design-advisory-coordinator.mjs`, `lib/design-workflow-package-v2.mjs`, `schemas/pipeline.design-workflow-package.v2.json`, `scripts/codex-design-advisor-bootstrap.mjs`, `scripts/codex-design-advisor-host.mjs`. The schema token names the imported plugin-local resource; the root schema remains a required equivalent product mirror.

- Alfred extends the never-liftable kernel to public governance scope,
  lifecycle denial recovery, activation, design advisory and retirement authority,
  including `lib/native-initial-advisor-execution.mjs`,
  `lib/readiness-advisor-context-v2.mjs`, `lib/runner-readiness-request.mjs`,
  and `lib/project-uninstall-workspace.mjs`. These dependencies carry initial
  Advisor custody, Readiness input validation and retirement ownership checks;
  an open maintenance window must not permit their replacement.
  The canonical closure includes their first-party dependencies and generated
  Git hook snapshot admission observer. Its four emitted dynamic imports are
  declared individually: three Node builtins count toward call-site parity;
  `lib/governance-scope.mjs` is the first-party edge. Missing or stale declarations
  remain blocking findings. The additive paths, in kernel-array order, are:
  `hooks/git-dangerous-policy.mjs`,
  `hooks/hook-governance-admission.mjs`,
  `lib/advisory-coordinator.mjs`,
  `lib/advisory-decision-event.mjs`,
  `lib/antigravity-json-spans.mjs`,
  `lib/antigravity-plugin-topology.mjs`,
  `lib/antigravity-topology-refresh-host.mjs`,
  `lib/git-hook-footprint.mjs`,
  `lib/git-hook-runtime-snapshot.mjs`,
  `lib/git-hook-snapshot-admission.mjs`,
  `lib/governance-scope.mjs`,
  `lib/project-pipeline-footprint.mjs`,
  `lib/project-uninstall-contract.mjs`,
  `lib/project-uninstall.fixture.mjs`,
  `lib/project-uninstall.mjs`,
  `lib/runtime-projection-removal.mjs`,
  `schemas/pipeline.governance-scope.v1.json`,
  `schemas/project-uninstall-journal.schema.json`,
  `schemas/project-uninstall-plan.schema.json`,
  `schemas/project-uninstall-request.schema.json`,
  `scripts/advisory-host-bridge.mjs`,
  `scripts/browser-evidence-preflight.mjs`,
  `scripts/check-artifact-topology.mjs`,
  `scripts/codex-advisory-app-server.mjs`,
  `scripts/codex-host-advisor-route.mjs`,
  `scripts/codex-sandbox-preflight.mjs`,
  `scripts/codex-sandbox-runtime.mjs`,
  `scripts/design-advisory-admission.mjs`,
  `scripts/design-advisory-coordinator.mjs`,
  `scripts/host-advisor-workspace.mjs`,
  `scripts/project-activation.mjs`,
  `scripts/project-uninstall.mjs`,
  `scripts/sandboxed-readonly-host-bridge.mjs`.

### Supplementary completion-policy closure

The named supplementary completion contract protects
`harness/scripts/verify-case-completion-augmentation.mjs`,
`harness/scripts/verify-case-completion-augmentation.test.mjs`, and
`harness/config/verify-case-completion-augmentations.v1.json` as never liftable
project kernel roots. The shared validator only fills absent completion policy
on an exact existing declarative suite name and file. Their first-party closure
also protects `lib/verify-case-completion-receipt.mjs`,
`harness/scripts/check-verify-suite-registration.mjs`, and
`lib/test-case-completion.mjs`. Existing policies,
unknown targets, unsafe paths and malformed physical or candidate JSON are
refused. Static and runtime consumers use the same loader; real FD completion
still verifies the full declared case set and every disposition.

Source delivery of these roots does not establish protected Verify integration,
full Verify, Critic review or native runtime qualification. Those require their
own final bindings and execution evidence.

### Enrollment retirement closure

`lib/enrollment-retirement-coordinator.mjs` is never liftable. Its existing
onboarding, consent, runtime and plan-state owner APIs retain their protection.
The nine schema mirrors are protected separately at both anchors. A `./schemas/`
token below names the project-root resource; a full plugin path names its mirror:

- `./schemas/pipeline.enrollment-retirement-archive.v1.json` and `plugins/pipeline-core/schemas/pipeline.enrollment-retirement-archive.v1.json`
- `./schemas/pipeline.enrollment-retirement-coordinator.v1.json` and `plugins/pipeline-core/schemas/pipeline.enrollment-retirement-coordinator.v1.json`
- `./schemas/pipeline.enrollment-retirement-result.v1.json` and `plugins/pipeline-core/schemas/pipeline.enrollment-retirement-result.v1.json`
- `./schemas/pipeline.enrollment-retirement-inspection.v1.json` and `plugins/pipeline-core/schemas/pipeline.enrollment-retirement-inspection.v1.json`
- `./schemas/pipeline.plan-invalidation.v1.json` and `plugins/pipeline-core/schemas/pipeline.plan-invalidation.v1.json`
- `./schemas/pipeline.enrollment-git-creation-plan.v1.json` and `plugins/pipeline-core/schemas/pipeline.enrollment-git-creation-plan.v1.json`
- `./schemas/pipeline.enrollment-git-creation-barrier.v1.json` and `plugins/pipeline-core/schemas/pipeline.enrollment-git-creation-barrier.v1.json`
- `./schemas/pipeline.enrollment-git-removal-barrier.v1.json` and `plugins/pipeline-core/schemas/pipeline.enrollment-git-removal-barrier.v1.json`
- `./schemas/pipeline.enrollment-git-creation.v1.json` and `plugins/pipeline-core/schemas/pipeline.enrollment-git-creation.v1.json`

The shared registration proposal supplies full inherited-FD completion policies
for three new suites. The existing runtime suite now uses full inherited-FD
completion coverage for all 24 callbacks, with stable IDs COR001–COR024 and a
65536-byte budget. Its existing completion entry is required, and its policy is
bound to the existing builtin Verify row in the inert consumer proposal.
Protected Verify, writer and guard proposals remain inert until admitted and
bound to final Source verification.

### Signed-hook and family-authority dependency closure

The actual precommit generator imports the privacy scanner in addition to its
eight existing dynamic targets. The commit-message generator also imports the
signed quality verifier. Both tables retain exact call-site counts and the
scanner still refuses unclassified imports or spawn edges.

The transitive authority closure additionally protects exactly
`lib/passive-read-policy.mjs`, `lib/host-skill-catalog.mjs`,
`lib/intake-material-reference.mjs`,
`scripts/check-private-identifiers.mjs`, `lib/model-family-authority.mjs`,
`lib/model-family-execution.mjs`, `lib/model-family-invocation.mjs`,
`lib/model-family-runtime-host.mjs`, `lib/model-family-route-source.mjs`,
`lib/model-family-host-store.mjs`, and `lib/model-family-latest-selection.mjs`.
These modules determine passive-read admission (including the sealed host
skill-catalog record that names the one declared skill directory a bounded
search may enter, D210), intake references, privacy
refusal, verified family assignment authority, sealed invocation selection and
host storage/readback. The same paths remain protected through both project
and installed-plugin anchors. A window cannot rewrite a dependency while
leaving its importing guard or signed authority reader intact.

The completed first-party import walk additionally protects exactly
`lib/claude-task-output-read-scope.mjs`, `lib/bound-design-line-endings.mjs`,
`lib/design-authoring.mjs`, `lib/claude-initial-prompt-pointer.mjs`,
`lib/claude-intake-prompt-capture.mjs`, `lib/runtime-handover-projection.mjs`,
`lib/model-family-discovery.mjs`, `scripts/check-runner-manifest-parity.mjs`,
and `scripts/model-family-approval-request.mjs`. These modules decide which
background-task output file the guarded reader may expose, what onboarding
intake material is captured and resolved after consent, the handover
projection published by the sanctioned state writer, the exact family-migration
request a human is shown before signing, and the runner-manifest parity check
behind Critic-skip coverage. Each is imported by a kernel module and executes
in that module's process, so it is protected through both the project and the
installed-plugin anchors for the same reason as the dependencies above. The
closure was walked to a fixed point; these nine add no further first-party hop.

The S2-70 guard-split closure additionally protects exactly the 22 split lanes
of the lifecycle guard: the modules extracted verbatim from
`hooks/guard-lifecycle-ready.mjs` (already kernel above) into `lib/guard/`,
whose module map and layer DAG are pinned by
`lib/guard/guard-split-contract.test.mjs`. Each lane carries the verdicts it
moved out of the guard unchanged, so a window must not be able to rewrite one
while leaving the importing guard intact. The additive paths, in kernel-array
order, are:
`lib/guard/bootstrap-receipt.mjs`,
`lib/guard/command-catalogue.mjs`,
`lib/guard/constants.mjs`,
`lib/guard/denial-route.mjs`,
`lib/guard/denial-telemetry.mjs`,
`lib/guard/devplan-shell-lane.mjs`,
`lib/guard/dispatch-record-lane.mjs`,
`lib/guard/entry-gates.mjs`,
`lib/guard/evaluate.mjs`,
`lib/guard/gate-strength-lane.mjs`,
`lib/guard/grammar-denials.mjs`,
`lib/guard/lifecycle-gate.mjs`,
`lib/guard/path-containment.mjs`,
`lib/guard/po-commands.mjs`,
`lib/guard/powershell-dialect.mjs`,
`lib/guard/read-scope.mjs`,
`lib/guard/rebase-lane.mjs`,
`lib/guard/sanctioned-args-onboarding.mjs`,
`lib/guard/sanctioned-args-scripts.mjs`,
`lib/guard/shell-grammar.mjs`,
`lib/guard/state-path-shell-write.mjs`,
`lib/guard/verdict.mjs`, and
`lib/guard/write-scope.mjs`.

The Ruling 86a closure repair additionally protects exactly fifteen modules that
the kernel closure test found imported by kernel modules but not yet listed:
`lib/agy-central-refresh.mjs`, `lib/agy-central-snapshot.mjs`,
`lib/agy-start-hint.mjs`, `lib/checkpoint-push-approval.mjs`,
`lib/continuity-authority-drift.mjs`, `lib/critical-action-authorization.mjs`,
`lib/fs-durability.mjs`, `lib/git-null-device.mjs`,
`lib/guard/env-dump-lane.mjs`, `lib/guard/control-plane-script-scan.mjs`,
`lib/guard/scratch-script-write-scan.mjs`, `lib/critic-zone.mjs`,
`lib/record-only-paths.mjs`, `lib/evidence-freshness-codes.mjs`,
`lib/runbook-link.mjs`, `lib/authority-seal-reader.mjs`,
`lib/evidence-carry-forward-reader.mjs`, `lib/evidence-carry-forward.mjs`,
`scripts/security-adapters/gitleaks.mjs`,
`scripts/security-readiness/probe-retry.mjs`,
`lib/authority-seal-plan.mjs`,
`lib/hardened-private-directory.mjs`,
`lib/hook-currentness.mjs`, `scripts/toolchain-preflight.mjs`,
`scripts/security-readiness/gitleaks-readiness.mjs`,
`scripts/security-readiness/osv-scanner-readiness.mjs`,
`scripts/security-readiness/semgrep-readiness.mjs`,
`scripts/security-readiness/trivy-readiness.mjs`, and
`scripts/security-adapters/trivy.mjs` (candidate 29e: the toolchain preflight
decides with the adapter's own trigger rule whether Trivy is needed at all). These modules decide the
central-refresh and start-hint behavior of the agy runner, checkpoint-push
approval and critical-action authorization, the continuity-authority drift
projection, durable filesystem writes and private-directory hardening, hook
currentness, the lifecycle guard's environment-dump lane, and the toolchain and
security-scanner readiness probes. Each is imported by a kernel module and
executes in that module's process, so it is protected through both the project
and the installed-plugin anchors for the same reason as the dependencies above.

The Candidate 19 push threat model gate additionally protects
`lib/push-threat-model-gate.mjs`, the one decision (a push approval is active
and `project/push-threat-model.md` is missing, empty or not a document) that
`scripts/pipeline-state.mjs` (plan approval request) and `scripts/push-prepare.mjs`
(push preparation) import, and the close coordinator reads at the feature close.
It is imported by kernel modules and executes in their process, so a corrupted
copy could report a missing model as usable; it is protected through both anchors
like the modules above.

The Candidate 22 closure repair additionally protects
`lib/push-threat-model-materialize.mjs`, `lib/close-acceptance-record.mjs`,
`scripts/repository-freshness.mjs`, `lib/generated-artefact-schema.mjs`,
`lib/architecture-verdict-label.mjs`, `lib/critic-route-assurance.mjs`, and
`scripts/repository-mode-promote.mjs`. Each is imported by a kernel module and
executes in its process; the last one holds the byte rule by which the generated
pre-commit hook admits the one `repositoryMode` promotion. They are protected
through both anchors like the modules above.

The approved design-flow closure additionally protects, in kernel-array order,
`lib/design-approval-binding.mjs`, `lib/design-consistency-check.mjs`,
`lib/design-review-receipt.mjs`, `lib/design-review-receipt-write-guard.mjs`
(imported by `hooks/guard-gate-strength.mjs`), `lib/rebind-approval.mjs`, and
`lib/retired-design-codes.mjs`. The imported binding, consistency and receipt
modules validate the approval subject, current source digests, review chain and
complete open-finding set. The imported legacy rebind module rechecks bound
artifacts, candidate ancestry and the existing final approval; the shared
retirement module supplies typed refusals with no implementation authority.
These delegates execute with kernel authority, so a maintenance window cannot
rewrite their decisions while leaving the importing authority reader intact.

Closure repair ALF-C-P3-01D adds the modules reached from the kernel roots
through first-party imports and declared dynamic-import edges. They execute with
kernel authority, so a maintenance window cannot lift them:
`plugins/pipeline-core/lib/administrative-commit-policy.mjs`,
`plugins/pipeline-core/lib/afk-assumption-mode.mjs`,
`plugins/pipeline-core/lib/afk-capability-worker.mjs`,
`plugins/pipeline-core/lib/afk-git-adapter.mjs`,
`plugins/pipeline-core/lib/afk-isolated-repository-custody.mjs`,
`plugins/pipeline-core/lib/afk-ledger.mjs`,
`plugins/pipeline-core/lib/afk-review.mjs`,
`plugins/pipeline-core/lib/afk-transaction-host.mjs`,
`plugins/pipeline-core/lib/agy-host-commit-execution.mjs`,
`plugins/pipeline-core/lib/agy-item-delivery.mjs`,
`plugins/pipeline-core/lib/architecture-prospective-materialization.mjs`,
`plugins/pipeline-core/lib/admission-deadline.mjs`,
`plugins/pipeline-core/lib/admission-progress.mjs`,
`plugins/pipeline-core/lib/backlog-state.mjs`,
`plugins/pipeline-core/lib/calibration-verify-commit-transition.mjs`,
`plugins/pipeline-core/lib/claude-hook-session-owner.mjs`,
`plugins/pipeline-core/lib/codex-advisor-binding-diagnostic.mjs`,
`plugins/pipeline-core/lib/controlled-continuity-method-dispatch.mjs`,
`plugins/pipeline-core/lib/controlled-method-dispatch-observation.mjs`,
`plugins/pipeline-core/lib/critic-accepted-contract.mjs`,
`plugins/pipeline-core/lib/path-spelling.mjs`,
`plugins/pipeline-core/lib/security-close-status.mjs`,
`plugins/pipeline-core/lib/spec-journey-coverage.mjs`,
`plugins/pipeline-core/lib/answered-intake-values.mjs`,
`plugins/pipeline-core/lib/signed-proof-wait.mjs`,
`plugins/pipeline-core/lib/critic-source-return.mjs`,
`plugins/pipeline-core/lib/critic-split.mjs`,
`plugins/pipeline-core/lib/critic-acknowledgement.mjs`,
`plugins/pipeline-core/lib/consumer-release.mjs`,
`plugins/pipeline-core/lib/critic-diagnostic-producer.mjs`,
`plugins/pipeline-core/lib/critic-generic-batch.mjs`,
`plugins/pipeline-core/lib/critic-verify-readiness.mjs`,
`plugins/pipeline-core/lib/darwin-native-process-observer.mjs`,
`plugins/pipeline-core/lib/design-decision-bindings.mjs`,
`plugins/pipeline-core/lib/dispatch-budget-launch-observation.mjs`,
`plugins/pipeline-core/lib/doc-reader-documentation-snapshot.mjs`,
`plugins/pipeline-core/lib/doc-reader-plan-scope.mjs`,
`plugins/pipeline-core/lib/historical-fresh-review-admission.mjs`,
`plugins/pipeline-core/lib/critic-packet-preflight-read.mjs`,
`plugins/pipeline-core/lib/critic-verify-readiness-read.mjs`,
`plugins/pipeline-core/lib/critical-action-authorization-read.mjs`,
`plugins/pipeline-core/lib/critical-human-proof-policy-read.mjs`,
`plugins/pipeline-core/lib/po-gate-authority-read.mjs`,
`plugins/pipeline-core/lib/po-human-approval-read.mjs`,
`plugins/pipeline-core/lib/project-authority-read.mjs`,
`plugins/pipeline-core/lib/review-admission-read.mjs`,
`plugins/pipeline-core/lib/session-critic-finalizer-read.mjs`,
`plugins/pipeline-core/lib/interruption-promotion.mjs`,
`plugins/pipeline-core/lib/interruption-receipt-store.mjs`,
`plugins/pipeline-core/lib/interruption-receipts.mjs`,
`plugins/pipeline-core/lib/invocation-reliability.mjs`,
`plugins/pipeline-core/lib/local-supervisor-state.mjs`,
`plugins/pipeline-core/lib/local-worker-pool.mjs`,
`plugins/pipeline-core/lib/local-worker-supervisor.mjs`,
`plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs`,
`plugins/pipeline-core/lib/native-managed-authority-support.mjs`,
`plugins/pipeline-core/lib/native-platform-process-observer.mjs`,
`plugins/pipeline-core/lib/observation-doc-classification.mjs`,
`plugins/pipeline-core/lib/owned-continuity-verification.mjs`,
`plugins/pipeline-core/lib/project-calibration-identity.mjs`,
`plugins/pipeline-core/lib/publication-review-requirement.mjs`,
`plugins/pipeline-core/lib/rigor-lifecycle.mjs`,
`plugins/pipeline-core/lib/session-authority-domain-owner.mjs`,
`plugins/pipeline-core/lib/session-authority-registry.mjs`,
`plugins/pipeline-core/lib/session-power-owned-lifecycle.mjs`,
`plugins/pipeline-core/lib/session-power.mjs`,
`plugins/pipeline-core/lib/session-requester-bridge.mjs`,
`plugins/pipeline-core/lib/slice-queue.mjs`,
`plugins/pipeline-core/lib/slice-queue-location.mjs`,
`plugins/pipeline-core/lib/source-digest-memo.mjs`,
`plugins/pipeline-core/lib/staged-observation-doc-classification.mjs`,
`plugins/pipeline-core/lib/verify-owning-controller-route.mjs`,
`plugins/pipeline-core/lib/verify-resume.mjs`,
`plugins/pipeline-core/lib/verify-suite-registration.mjs`,
`plugins/pipeline-core/lib/windows-native-process-observer.mjs`,
`plugins/pipeline-core/lib/windows-owned-authority-backend.mjs`,
`plugins/pipeline-core/lib/windows-authority-readiness.mjs`,
`plugins/pipeline-core/lib/windows-process-identity.mjs`,
`plugins/pipeline-core/lib/windows-requester-runtime.mjs`,
`plugins/pipeline-core/scripts/architecture-baseline.mjs`,
`plugins/pipeline-core/scripts/check-critic-bound-verify.mjs`,
`plugins/pipeline-core/scripts/dispatch-record-write.mjs`,
`plugins/pipeline-core/lib/pipeline-actor-assignment.mjs`,
`plugins/pipeline-core/scripts/onboarding-init.mjs`,
`plugins/pipeline-core/scripts/onboarding-consent-mark.mjs`,
`plugins/pipeline-core/scripts/osv-deadline-disconnect-controls.mjs`,
`plugins/pipeline-core/scripts/osv-guard-refusal-controls.mjs`,
`plugins/pipeline-core/scripts/osv-owned-file-controls.mjs`,
`plugins/pipeline-core/scripts/osv-suite-source-controls.mjs`,
`plugins/pipeline-core/scripts/owning-verification-controller-controls.mjs`,
`plugins/pipeline-core/scripts/owning-verification-controller.mjs`,
`plugins/pipeline-core/scripts/report-interruptions.mjs`,
`plugins/pipeline-core/scripts/session-power-controller.mjs`.
The interruption registry data file (`plugins/pipeline-core/config/interruption-registry.v1.json`)
is also in the array; the doc token form does not cover a `config/` directory.

Closure repair ALF-F1B adds five further modules reached through declared
dynamic-import edges; each executes with kernel authority:
`plugins/pipeline-core/hooks/guard-dispatch.mjs` (the dispatch guard, which
decides whether a dispatch is admitted),
`plugins/pipeline-core/lib/advisor-prohibition-binding.mjs` (binds the advisor
prohibition to the dispatch it governs),
`plugins/pipeline-core/lib/dispatch-briefing-route-record.mjs` (records the
route a dispatch briefing was admitted through),
`plugins/pipeline-core/lib/fanout-ledger.mjs` (the ledger that bounds and
accounts for dispatch fan-out), and
`plugins/pipeline-core/lib/plan-approval-device-rebind.mjs` (rebinds a plan
approval to a device, so it decides what an approval still covers).

G20-58 (2026-11-08) widens what that receipt may rebind by exactly one field: the
PO profile source digest. Only `lib/rebind-approval.mjs` writes such a receipt, and
only after it found the approved source bytes in the repository's own history by
digest and verified that they differ from the current bytes in nothing but the
top-level keys `routing` and `core_registry_sha256`. Every gate, approval, autonomy,
export and release key, the runtime manifest digest, the operator language, the PRD
and the Spec stay bound; the kernel reader in `lib/po-gate-authority-read.mjs`
accepts a receipt only with exactly the device-local fields or exactly those plus
the source digest. `lib/rebind-approval.mjs` gains one import, `lib/yaml-lite.mjs`,
already a kernel path.

G20-64 (2026-11-08) moves that routing-only comparison into the kernel module itself:
`lib/plan-approval-device-rebind.mjs` exports `profileSourceChangedKeys` and gains the
same one import, `lib/yaml-lite.mjs`, already a kernel path; `lib/rebind-approval.mjs`
and the contract readback in `scripts/pipeline-state.mjs` (`acceptedOriginalPolicy`)
both call it, so a PO profile source that differs only in `routing` and
`core_registry_sha256` is judged by one rule in both places and nothing else is
widened.

Dispatch-model enforcement (D84, 2026-10-21) adds
`plugins/pipeline-core/lib/dispatch-model-enforcement.mjs` (decides whether the
tool-layer `model` of a subagent dispatch is one the configured routing selects,
so it decides whether `hooks/guard-dispatch.mjs` lets a dispatch inherit the
session model); the module imports only kernel paths and is itself one.

`plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs` (relocated from `lib/` by the C33
layering work) becomes a kernel path once
`lib/guard/evaluate.mjs` imports it (it re-asks the closed shell grammar and names the one flag
whose removal makes a refused read admitted, so it shapes the text of a guard refusal); it
imports only modules that are already kernel paths. `plugins/pipeline-core/lib/plan-handoff-readiness.mjs`
(decides whether a plan's delivery hand-off is ready, and words the refusal) is a kernel path
because `scripts/pipeline-state.mjs` calls it at `submit-plan` and `present-plan` (PO decision
D85, pulled into 0.7.0 on 2026-10-22); it imports only modules that are already kernel paths.
`plugins/pipeline-core/lib/grammar-denials-core.mjs` (the closed-grammar denial texts and admitted shapes,
moved from `lib/guard/grammar-denials.mjs` by the C33 layering work; the guard file is now a re-export
facade) is a kernel path because that facade imports it; it imports nothing.

Closure repair GMWKC01/GMWKC03 (2026-10-21) adds eight first-party modules that kernel
files import and that were never listed; each executes with kernel authority:
`plugins/pipeline-core/lib/advisory-answered-receipt.mjs` (the answered-Advisor
receipt that `scripts/advisory-host-bridge.mjs` accepts),
`plugins/pipeline-core/lib/dispatch-briefing-build.mjs` (builds the generated
briefing whose admission `hooks/guard-dispatch.mjs` decides),
`plugins/pipeline-core/lib/dispatch-budget-notice.mjs` (the budget notice
`hooks/guard-dispatch-budget.mjs` announces),
`plugins/pipeline-core/lib/parallel-reminder.mjs` (the every-N parallel
reminder `hooks/guard-dispatch-budget.mjs` adds as context, candidate 29e),
`plugins/pipeline-core/lib/node-sandbox-probe.mjs` (the sandbox probe
`scripts/pipeline-start-preflight.mjs` relies on),
`plugins/pipeline-core/lib/pipeline-owned-files.mjs` (which files the push and
commit writers treat as pipeline-owned),
`plugins/pipeline-core/lib/resume-hint-receipt.mjs` (candidate 70, A3: the read-only
resume-hint receipt reader that `lib/pipeline-owned-files.mjs` uses in the clean-tree check of the signing
ceremony; it imports no write function and is in the kernel precisely so the writer
`lib/resume-hint.mjs` never has to be),
`plugins/pipeline-core/lib/session-authority-observers.mjs` (the observers
`lib/native-goldfish-host-state.mjs` reads),
`plugins/pipeline-core/lib/session-authority-orphan-member-step.mjs` (the
orphan-member step of the onboarding continuity), and
`plugins/pipeline-core/lib/session-cleanup-lost-binding.mjs` (releases a lost
or archived session-cleanup binding for `lib/session-cleanup-recovery.mjs`).

ALF-K15 (2026-10-22) adds one more first-party module that a kernel file imports:
`plugins/pipeline-core/lib/onboarding-driver-output.mjs` (the wire shape of the
onboarding driver result that `scripts/onboarding-init.mjs` prints: each published
ask and the primary collect-input action are printed once, with a resolver for
consumers; it imports nothing and executes with kernel authority).

This source closure does not establish protected-source delivery, independent
review, native qualification or activation.

ALF-K32 adds one further first-party module that a kernel file imports and that
executes with kernel authority:
`plugins/pipeline-core/scripts/advisory-admitted-consult.mjs` (the admitted half of
the ordinary Codex consult; `scripts/advisory-host-bridge.mjs` hands it the result of a
sealed host-owned executor, and it reports an answer only when
`lib/advisory-answered-receipt.mjs` binds that result). It has no I/O of its own, imports
only kernel paths and `lib/advisory-lifecycle-v2.mjs` and `lib/advisory-receipt-assurance.mjs`
(both already kernel paths), and is itself one.

ALF-K45 adds one more first-party module that a kernel file imports and that executes with kernel
authority: `plugins/pipeline-core/lib/authority-restore.mjs` (the read-only plan of the typed restore
of an edited, bound PRD/Spec; `scripts/pipeline-state.mjs inspect` calls it to name the
`scripts/authority-restore.mjs` command as the first repair). It reads State and git blobs, writes
nothing, and imports only node built-ins (no first-party module, so it adds no kernel import edge).

Candidates 26 and 27 add two more first-party modules that kernel files import and that execute with
kernel authority: `plugins/pipeline-core/lib/observation-governance-bootstrap.mjs` (the bootstrap
readback of the observation governance status) and `plugins/pipeline-core/lib/critic-round-pass.mjs`
(the one rule deciding whether a Critic round passed). Both are kernel paths now.

Candidate 28c adds the software bill of materials to the feature close and the audit bundle, and
a PO-signed override for an accepted gap in it. `lib/audit-bundle.mjs` and
`scripts/po-human-approval.mjs` (both kernel above) import four first-party modules that therefore
execute with kernel authority: `plugins/pipeline-core/lib/sbom-close.mjs` (the close-time SBOM
check), `plugins/pipeline-core/lib/sbom-manifest.mjs` (the manifest shape and its digest),
`plugins/pipeline-core/lib/sbom-node-adapter.mjs` (the Node dependency reader) and
`plugins/pipeline-core/lib/sbom-override-authority.mjs` (the signed override's verification). All
four are kernel paths now.

Candidate 28d adds the lockfile readers for the remaining common ecosystems (JavaScript, Python,
JVM, .NET, Ruby, PHP, Dart, Swift, Elixir, C/C++ and committed CycloneDX files). `lib/sbom-close.mjs`
imports them from `plugins/pipeline-core/lib/sbom-lockfile-readers.mjs`, which therefore executes
with kernel authority and is a kernel path now. It is pure: it opens no file, runs no process and
uses no network, and it imports only `lib/sbom-manifest.mjs`, itself a kernel path. A reader that
loosened its rules (a git pin read as a registry package, an unknown format read as empty) would
let a close pass with an incomplete SBOM, which is why it cannot be lifted by a window.

Candidate 28e adds the one tool registry and the machine-local deferral of a required tool.
`scripts/toolchain-preflight.mjs` imports `plugins/pipeline-core/lib/toolchain-registry.mjs` (the
version floors it checks and the document pointer it prints) and
`plugins/pipeline-core/lib/toolchain-deferrals.mjs` (whether the person deferred installing a
scanner on this machine), so both execute with kernel authority and are kernel paths now. The
registry is pure data; the deferral module reads and writes only its own file next to the machine
plane and imports only `lib/machine-plane.mjs`, itself a kernel path, and the registry. A loosened
floor would admit a scanner version the close cannot drive, and a deferral read as a pass would
hide a missing scanner, which is why neither can be lifted by a window. A deferral never reaches
the plan or close check: `lib/security-close-status.mjs` reads the preflight result, not the report.

Candidate 28e also added the Spec addendum and made `reopen-design` the PO's own step, and the
kernel imports three leaf modules for them; candidate 29a lists them. The lifecycle guard
(`lib/guard-devplan-policy.mjs`, `lib/guard/denial-route.mjs`) imports
`plugins/pipeline-core/lib/reopen-design-po-step.mjs`, the one wording of the PO-only reopen;
`lib/feature-package-registration.mjs`, `lib/critic-course-admission.mjs`,
`scripts/pipeline-state.mjs` and `scripts/po-human-approval.mjs` import
`plugins/pipeline-core/lib/spec-addendum.mjs`, the reader of the approved addenda; and
`scripts/pipeline-state.mjs` imports `plugins/pipeline-core/lib/feature-id.mjs`, the feature id
grammar. All three import no first-party module. A loosened reopen wording could point an agent
at the void of the design approval, an addendum reader that skipped its approval check would
apply an unapproved Spec correction, and a looser id grammar could address another feature's
state, which is why none of them can be lifted by a window.

Candidate 29c adds four modules that the kernel imports. `hooks/guard-gate-strength.mjs` imports
`plugins/pipeline-core/lib/private-state-write-guard.mjs`, which refuses an agent's own write into
`.git/agent-pipeline/`. `scripts/pipeline-state.mjs` and `scripts/po-human-approval.mjs` import
`plugins/pipeline-core/lib/gate-definition-changes.mjs`, the derived proof of every gate-definition
change in a feature range (ADR-0096), and `plugins/pipeline-core/lib/maintenance-delivery.mjs`,
the red-before proof of a maintenance delivery (ADR-0097), which `lib/native-goldfish-host-state.mjs`
also imports. The change walk imports `plugins/pipeline-core/lib/close-commit-split.mjs` for the
feature range base. Every first-party module these four import is itself a kernel path. A write
guard that admitted private state would let an agent forge a host record, a change walk that missed
a range would hide a weakened gate, a maintenance proof read loosely would admit a dispatch that no
criterion and no red-before proof covers, and a wrong range base would move the walk, which is why
none of them can be lifted by a window.

Candidate 29d (ADR-0100) also adds a kernel import. `scripts/pipeline-state.mjs` and
`scripts/po-human-approval.mjs` import `plugins/pipeline-core/lib/verify-replacement.mjs`, the test
run and the signed subject of a verify-command replacement (ADR-0100). Every first-party module it
imports is itself a kernel path. A replacement builder read loosely would let a red or drifting
command be signed, or bind the signature to other calibration bytes than the ones written, which is
why it cannot be lifted by a window.

Candidate 70 (O, intake G3) adds one more kernel import. `scripts/pipeline-state-c34-13.mjs` (the
set-phase and first configure-verify routes) and `plugins/pipeline-core/lib/verify-replacement.mjs` (the
ADR-0100 replacement route) import `plugins/pipeline-core/lib/verify-command-preflight.mjs`, the one
write-free check that refuses a verify command whose `node --test` form passes a directory, directly or
through a package.json script. It imports only Node built-ins. A preflight read loosely would admit a
command that is red at Verify, or refuse a good one before any signature, which is why it cannot be
lifted by a window.

Candidate 29d (K-34) adds `plugins/pipeline-core/lib/native-goldfish-stop-outcome.mjs`, which
`lib/native-goldfish-host-state.mjs` now imports: when HEAD carries a host commit that no lineage
proof covers, the concurrent commit plan reads the in-flight siblings' stop outcomes and names the
sibling whose failed stop made that commit. The outcome only selects the refusal's name and text;
the commit is refused either way. A reader that a window could loosen could still not admit the
commit, but it could misname the sibling and send the recovery to the wrong dispatch, which is why
it cannot be lifted by a window either.

ALF-K39 (PO decision D110) adds two first-party files that `hooks/guard-dispatch.mjs` reaches
and that execute with kernel authority: `plugins/pipeline-core/scripts/dispatch-record-liveness.mjs`
(the hook spawns it, a spawn edge rather than an import, because the hook sits in a module
cycle that an import of `lib/worktree-lifecycle.mjs` would break) and
`plugins/pipeline-core/lib/dispatch-record-liveness.mjs` (the read-only owner-liveness
readback and the second-writer decision it imports). Both only read: no lock, no registry
write, nothing retired or healed. They import kernel paths only (`lib/dispatch-record.mjs`,
`lib/guard/dispatch-record-lane.mjs`, `lib/worktree-lifecycle.mjs`, `lib/entrypoint.mjs`) and are
themselves kernel paths. A failure of the check is an advisory, never a silent pass and never a
refusal; only an owner judged alive refuses a second writer.

Candidates 33a and 33b add four first-party leaf modules imported by kernel-listed entry points:
`plugins/pipeline-core/lib/critic-po-exception.mjs` (the PO exception request, disclosure and
verification leaf imported by `scripts/po-human-approval.mjs`, `scripts/audit-pack.mjs`,
`scripts/session-critic-finalizer.mjs`, and `lib/review-admission-read.mjs`),
`plugins/pipeline-core/lib/critic-po-exception-host.mjs` (the private approval-store and scratch
ports of `scripts/session-critic-finalizer.mjs`),
`plugins/pipeline-core/lib/critic-dispatch-carry-read.mjs` (the read-only post-review
administration/documentation carry-forward evaluator imported by `lib/review-admission-read.mjs`,
ADR-0112), and `plugins/pipeline-core/lib/security-remote-identity.mjs` (the push-remote
repository digest resolver imported by `scripts/push-init.mjs`). All four import only Node
builtins and existing kernel modules, so no maintenance window can alter PO-exception verification,
carry-forward eligibility, or push-remote scan binding.

Candidate 86 closes two leaf kernel-closure modules (GMWKC01): `plugins/pipeline-core/lib/critic-verdict-diagnose.mjs` (imported by `hooks/guard-dispatch-budget.mjs` and `lib/critic-source-return.mjs` for Critic verdict extraction/validation) and `plugins/pipeline-core/lib/design-review-briefing-verify.mjs` (imported by `lib/dispatch-policy.mjs` and `lib/design-review-briefing.mjs` for generator-stamped readiness-reviewer briefing verification).

Candidate 99 closes two further leaf kernel-closure modules introduced in Candidate 97 (GMWKC01/GMWKC03): `plugins/pipeline-core/lib/architecture-design-followup.mjs` (imported by `lib/architecture-design.mjs` and `lib/mini-express-plan.mjs` for follow-up additive architecture design verification) and `plugins/pipeline-core/lib/mini-express-plan.mjs` (imported by `scripts/pipeline-state-c34-16.mjs` for ADR-0130 mini express plan submission and approval). Both import only Node built-ins and existing kernel modules, so no maintenance window can alter mini express plan submission or follow-up architecture design materialization.

Candidate 103 closes one leaf kernel-closure module introduced for ADR-0131 (GMWKC01/GMWKC03): `plugins/pipeline-core/lib/pr-merge-core.mjs` (imported by `lib/critical-action-approval-card.mjs`, `lib/critical-action-authorization.mjs`, `scripts/po-human-approval.mjs`, `scripts/pipeline-state-c34-15.mjs`, and `scripts/push-prepare-cli-support.mjs` for signed `pr-flow` PR-merge binding, request construction, readiness classification, and atomic merge argv builders). It imports only Node built-ins and existing kernel modules (`lib/po-approval-proof.mjs`, `lib/project-authority.mjs`, `lib/security-remote-identity.mjs`), so no maintenance window can alter PR-merge authorization or binding validation.

## Threats and controls

| Threat | Control |
| --- | --- |
| An agent arms a window itself, or is instructed/injected into arming one | There is no arming step. A window's validity is derived fresh from a signed proof on every guarded call; nothing the agent can run creates or strengthens that proof. |
| A window is used to widen scope beyond GS-6/TP-* | The verifier accepts only rule IDs from the closed set `{GS-6, TP-*}`; any other named rule ID makes the whole window invalid, not partially honored. |
| A GS-6 window covers the code that verifies GS-6 windows (recursive hole) | A hardcoded kernel path list is checked BEFORE any window lookup; kernel paths deny unconditionally regardless of an armed window's scope or claims. |
| A window's effect outlives its TTL (e.g. a config file keeps changed bytes) | Out of reach structurally: GS-1..GS-5/GS-7 (the files whose *bytes* persisting matters) are never in the liftable set, so there is nothing this mechanism can leave behind after expiry except ordinary product-code commits, which are already subject to Verify/Critic/push-approval like any other commit. |
| A malformed or absent expiry is treated as "never expires" | Validity requires a *finite* parsed expiry strictly greater than now; an unparseable or missing timestamp is invalid, inverting the known failure polarity found elsewhere in this codebase (`human-guard-override.mjs`'s `expired = new Date(x).getTime() <= nowMs`, where `NaN <= nowMs` is `false`). |
| A signed window is replayed later, or against a different repository | The signed subject binds a fresh nonce and the physical repository/common-dir identity (not a path string), reusing the existing `topology()` discipline; a proof signed for one physical repository does not verify against another, and a consumed/expired nonce is not reusable. |
| A signed window claims an unbounded or excessive TTL | The verifier clamps effective expiry to `min(signedExpiresAt, openedAt + MAX_TTL)` with a fixed, short `MAX_TTL`; a longer signed value is silently capped, never honored in full. |
| Tampering with the stored window record (edited TTL, scope, or signature) | The record's signature is re-verified against the trust anchor on every read, not cached as a boolean; any byte change invalidates it exactly as tampering with a push-approval proof would. |
| The window is used to plant a change that a later session trusts as "already reviewed" | GMW confers edit permission only. It carries no Verify/Critic/publication authority of any kind — a change made under a window is an ordinary uncommitted-then-committed diff, subject to every downstream gate (Verify, Critic, push-approval) exactly as if GS-6 had never fired. |
| A stale or currently-open window goes unnoticed across sessions | The SessionStart bootstrap check re-derives validity through the same verifier the guards call (never a self-declared status field) and warns — loudly if currently valid, once informationally if expired-but-present — without blocking startup. |
| A same-session worktree/separate-checkout trick bypasses GS-6 without any window or human step at all | Not closed by new guard code in this iteration (see ADR-0058 Follow-up); closed today by discipline — this repository's own delivery convention already requires a human/PO action before a guard-code change becomes live in the enforcing copy, and this feature's own implementation follows that convention. Recorded as a residual risk, not claimed as solved. |
| The trust anchor itself is rewritten to forge future windows | `project/critical-human-proof.json` is GS-2 protected today and is additionally part of the GMW kernel — never in a liftable scope, so no window can ever make its own anchor mutable. |

## Residual risks

Risk owner: Agent-Pipeline maintainers. Review deadline: before any expansion
of the liftable scope beyond GS-6/TP-*, and before this mechanism is reused
for `deploy`/`publication`.

- A process already acting as the same operating-system owner as the PO's
  signing device is a boundary this design does not defend against, identical
  to every other detached-signature primitive in this repository.
- The worktree/separate-checkout bypass path noted above is real and
  unmitigated by guard code; it is mitigated only by the same operational
  discipline this repository already relies on for every other guard-code
  change. A dedicated guard closing it is tracked as follow-up work, not
  claimed here.
- The bootstrap tree-hash comparison (ADR-0058 point 6) states a fact
  ("the plugin root changed during this window") without judging whether that
  change was reviewed; a human still has to look.
