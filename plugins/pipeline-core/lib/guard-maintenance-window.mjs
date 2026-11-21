// SPDX-License-Identifier: SUL-1.0
/**
 * Guard Maintenance Window (GMW) — ADR-0058.
 *
 * A PO-signed, time-boxed record that lets a small, closed set of self-protecting
 * guard rules (GS-6, the live plugin root; TP-*, configured protected test paths)
 * honor an additional "allow" path alongside their existing unconditional deny. It
 * grants nothing else: GS-1..GS-5/GS-7 and the hardcoded kernel below stay
 * permanently unreachable through this module, regardless of what a signed payload
 * claims. See docs/adr/0058-guard-maintenance-window.md and
 * docs/guard-maintenance-window-threat-model.md for the decision and its threat
 * model; specs/sprint-nova-epic/design/2026-08-07-guard-maintenance-window-design.md
 * for the concrete contract this file implements.
 *
 * NO IN-SESSION ACTIVATION STEP. `prepare` is agent-safe (produces only a public,
 * digest-bound request). `install` is agent-safe but verify-and-place ONLY: it
 * cannot succeed without a genuine detached Ed25519 proof signed by the PO's own
 * key, structurally identical to the guarantee `po-approval-proof.mjs` already
 * gives push approval. There is no "arm" step: presence of a valid, unexpired,
 * correctly-bound window record *is* the window.
 *
 * DUPLICATION NOTE (read before touching physicalRoot/topology/secureDirectory/
 * safePrivateFile/writeAtomic/pluginTreeSha256 below). `lib/human-guard-override.mjs`
 * implements equivalent helpers, but it is a read-only reference for this module
 * (NOVA-GMW-1 briefing, Forbidden section) — none of them are exported from it in a
 * form this module may import, and this module MUST NOT modify that file. So the
 * small physical-safety primitives below are an intentional, narrow, second
 * definition, not an oversight. Several other lib modules in this plugin already
 * carry their own local `physicalRoot`/`topology` for the same reason (e.g.
 * `private-overlay-activation.mjs`, `onboarding-continuity.mjs`,
 * `codex-onboarding-capabilities.mjs`) — this is the established pattern when a
 * module cannot import the canonical implementation, not a novel shortcut.
 * `livePluginRoots()`/`insideLivePlugin()` from `../hooks/guard-gate-strength.mjs`
 * are the design note's sanctioned reuse point for live-plugin-root detection (do
 * not duplicate that logic) — but this module does NOT import them directly: doing
 * so would create an import cycle, since `guard-gate-strength.mjs`'s own GS-6
 * branch must in turn import `windowCoversRule`/`isNeverLiftableKernelPath` FROM
 * here. Instead, every function here that needs to know "the live plugin root"
 * (`prepareGuardMaintenanceWindowRequest`, `installGuardMaintenanceWindow`,
 * `isNeverLiftableKernelPath`) takes it as an explicit `livePluginRoot` parameter;
 * the one caller that already has `livePluginRoots()` available locally
 * (`guard-gate-strength.mjs` itself, and the CLI, which imports it directly) is
 * responsible for supplying it. `windowCoversRule`/`currentGuardMaintenanceWindow`
 * need no such parameter at all: they only re-verify an already-installed record,
 * never recompute a live tree hash.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";

import { createPoApprovalIntent } from "./po-approval-proof.mjs";
import { USER_SOURCE_PATH, readCriticalHumanProofPolicy, readHumanApprovalMode, verifyAgainstTrustAnchors } from "./critical-human-proof-policy.mjs";
import { chatAttributionRecord } from "./chat-gate-ceremony.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { LEGACY_GUARD_CONFIG, NEUTRAL_GUARD_CONFIG, resolveProjectAuthorityPaths } from "./project-authority.mjs";
import { repositoryPathIdentityOrSelf } from "./repository-path-identity.mjs";

export class GuardMaintenanceWindowError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GuardMaintenanceWindowError";
    this.code = code;
  }
}

function fail(code, message) {
  throw new GuardMaintenanceWindowError(code, message);
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha(value) {
  return createHash("sha256").update(typeof value === "string" || Buffer.isBuffer(value) ? value : canonical(value)).digest("hex");
}

const SHA256 = /^[a-f0-9]{64}$/u;

// ---------------------------------------------------------------------------------
// Constants (design note: "New file: lib/guard-maintenance-window.mjs")
// ---------------------------------------------------------------------------------

/** GS-6 is the only enumerated liftable id; every TP-* id is liftable by prefix. */
export const LIFTABLE_RULE_IDS = Object.freeze(["GS-6"]);
const LIFTABLE_TP_PREFIX = "TP-";

/** True only for "GS-6" or an id starting "TP-" — never for GS-1..GS-5/GS-7 or anything else. */
export function isLiftableRuleId(ruleId) {
  return typeof ruleId === "string" && (LIFTABLE_RULE_IDS.includes(ruleId) || ruleId.startsWith(LIFTABLE_TP_PREFIX));
}

/**
 * Repository-relative paths that are refused unconditionally, before any window
 * lookup at all — the code that verifies windows, that decides whether GS-6 fires,
 * the plugin's own manifest, the grammar/lifecycle guards, and the trust anchor
 * itself. A window covering one of these paths is worthless-by-construction: the
 * calling guard checks this list FIRST and never reaches `windowCoversRule` at all
 * for a kernel path.
 */
export const NEVER_LIFTABLE_KERNEL_PATHS = Object.freeze([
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
  // lib/native-goldfish-host-state.mjs imports a leaf with only `node:` imports; routine-repair.mjs itself stays outside the kernel.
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
  "plugins/pipeline-core/lib/hardened-private-directory.mjs",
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
  "plugins/pipeline-core/lib/critic-verify-readiness.mjs",
  "plugins/pipeline-core/lib/darwin-native-process-observer.mjs",
  "plugins/pipeline-core/lib/design-decision-bindings.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-launch-observation.mjs",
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
  // Candidate 29a (GMWKC01): the leaf modules candidate 28e's Spec addendum and PO-only reopen-design added to kernel imports
  // (lib/guard-devplan-policy.mjs, lib/guard/denial-route.mjs, lib/feature-package-registration.mjs, lib/critic-course-admission.mjs,
  // scripts/pipeline-state.mjs, scripts/po-human-approval.mjs).
  "plugins/pipeline-core/lib/reopen-design-po-step.mjs", "plugins/pipeline-core/lib/spec-addendum.mjs",
  "plugins/pipeline-core/lib/feature-id.mjs",
  // Candidate 29c (GMWKC01): the private-state write guard (hooks/guard-gate-strength.mjs), the gate-definition change walk
  // (ADR-0096) and the maintenance delivery (ADR-0097), imported by scripts/pipeline-state.mjs, scripts/po-human-approval.mjs
  // and lib/native-goldfish-host-state.mjs, plus the commit split the walk imports.
  "plugins/pipeline-core/lib/private-state-write-guard.mjs", "plugins/pipeline-core/lib/gate-definition-changes.mjs",
  "plugins/pipeline-core/lib/maintenance-delivery.mjs", "plugins/pipeline-core/lib/close-commit-split.mjs",
  // Candidate 29d (K-34, GMWKC01): lib/native-goldfish-host-state.mjs reads a sibling's stop outcome to refuse its unproven host commit by name.
  "plugins/pipeline-core/lib/native-goldfish-stop-outcome.mjs",
  // Candidate 29d (ADR-0100, GMWKC01): the verify-command replacement, imported by scripts/pipeline-state.mjs and scripts/po-human-approval.mjs.
  "plugins/pipeline-core/lib/verify-replacement.mjs",
]);

// The "plugins/pipeline-core/..." entries above are written against whatever
// directory CONTAINS the currently-enforcing plugin root's own "plugins/pipeline-core"
// segment. In a self-hosted checkout that anchor is the project root, but in a
// globally-installed marketplace copy the live plugin root is NOT inside `rootDir`
// at all (guard-gate-strength.mjs's own `livePluginRoots()` deliberately decouples
// "the copy that is enforcing right now" from the project directory). Checking only
// against `rootDir` would therefore silently miss every "plugins/pipeline-core/..."
// kernel entry in that layout -- exactly the recursive hole ADR-0058 names ("a GS-6
// window covers the code that verifies GS-6 windows"). So this checks BOTH anchors.
const PLUGIN_KERNEL_SUFFIXES = NEVER_LIFTABLE_KERNEL_PATHS
  .filter((path) => path.startsWith("plugins/pipeline-core/"))
  .map((path) => path.slice("plugins/pipeline-core/".length).toLowerCase());
const PROJECT_KERNEL_PATHS = NEVER_LIFTABLE_KERNEL_PATHS
  .filter((path) => !path.startsWith("plugins/pipeline-core/"))
  .map((path) => path.toLowerCase());

/**
 * Same normalization as `gateStrengthRuleFor`: forward-slashed, case-insensitive, root-relative.
 * Null when `filePath` escapes `anchor`. That includes a path on another win32 volume: there
 * `relative()` has no relative spelling and returns the ABSOLUTE target, which carries no `..`
 * prefix and would otherwise read as "inside the anchor" (GS-6, Ruling 140).
 */
function normalizeRepoRelativePath(anchor, filePath) {
  if (typeof filePath !== "string" || filePath.length === 0) return null;
  let root;
  try { root = resolve(anchor); } catch { return null; }
  const absolute = isAbsolute(filePath) ? resolve(filePath) : resolve(root, filePath);
  const rel = relative(root, absolute);
  if (rel === "" || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) return null;
  return rel.split(sep).join("/").toLowerCase();
}

/**
 * True when `filePath` names a hardcoded kernel path. `livePluginRoot`, when
 * supplied, is checked as its own anchor (its parent directory) IN ADDITION to
 * `rootDir`, so a globally-installed plugin's kernel files are still caught even
 * though they are not inside the governed project.
 */
export function isNeverLiftableKernelPath(filePath, { rootDir, livePluginRoot = null } = {}) {
  const projectRelative = normalizeRepoRelativePath(rootDir, filePath);
  if (projectRelative !== null && PROJECT_KERNEL_PATHS.includes(projectRelative)) return true;
  if (projectRelative !== null && PLUGIN_KERNEL_SUFFIXES.some((suffix) => projectRelative === `plugins/pipeline-core/${suffix}`)) return true;
  if (livePluginRoot) {
    const pluginRelative = normalizeRepoRelativePath(livePluginRoot, filePath);
    if (pluginRelative !== null && PLUGIN_KERNEL_SUFFIXES.includes(pluginRelative)) return true;
  }
  return false;
}

/** Fixed, short ceiling: hours, not days (ADR-0058 point 4). */
export const MAX_WINDOW_TTL_MS = 4 * 60 * 60 * 1000;

const GMW_REQUEST_SCHEMA = "pipeline.guard-maintenance-window-request.v1";
const GMW_WINDOW_SCHEMA = "pipeline.guard-maintenance-window.v1";

// ---------------------------------------------------------------------------------
// Physical-safety / storage primitives (duplicated from human-guard-override.mjs;
// see the DUPLICATION NOTE at the top of this file).
// ---------------------------------------------------------------------------------

function physicalRoot(root) {
  const physical = realpathSync(resolve(root));
  const info = lstatSync(physical);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("GMW-ROOT", "repository root is not physical");
  return physical;
}

function git(root, args, spawn = spawnSync) {
  const result = spawn("git", args, { cwd: root, encoding: "utf8", shell: false, timeout: 5000 });
  if (!isSuccessfulSpawn(result)) {
    const operation = args.map((value) => String(value).replace(/[^A-Za-z0-9._=-]/gu, "_")).join("-").slice(0, 120);
    const outcome = result?.error?.code ?? result?.error?.name ?? result?.signal ?? `exit-${String(result?.status)}`;
    fail("GMW-GIT", `repository identity is unavailable (operation=${operation}, outcome=${outcome})`);
  }
  return String(result.stdout ?? "").trim();
}

function topology(root, spawn = spawnSync) {
  const physical = physicalRoot(root);
  const top = realpathSync(git(physical, ["rev-parse", "--show-toplevel"], spawn));
  if (top !== physical) fail("GMW-ROOT", "window root must be the physical repository top");
  const rawCommon = git(physical, ["rev-parse", "--path-format=absolute", "--git-common-dir"], spawn);
  const common = realpathSync(isAbsolute(rawCommon) ? rawCommon : resolve(physical, rawCommon));
  const info = lstatSync(common);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("GMW-COMMON-DIR", "Git common directory is unsafe");
  return { root: physical, common };
}

function secureDirectory(path, {
  platform = process.platform,
  assessWindowsPrivatePathFn = assessWindowsPrivatePath,
  hardenWindowsPrivateDirectoryFn = hardenWindowsPrivateDirectory,
} = {}) {
  const existed = existsSync(path);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("GMW-STORAGE", "window directory is unsafe");
  if (platform === "win32") {
    const assurance = existed ? assessWindowsPrivatePathFn(path) : hardenWindowsPrivateDirectoryFn(path);
    if (assurance.status !== "secure") fail("GMW-DACL", "window directory DACL is not owner-private");
  } else if ((info.mode & 0o077) !== 0) {
    try { chmodSync(path, 0o700); } catch {}
    if ((lstatSync(path).mode & 0o077) !== 0) fail("GMW-PERMISSIONS", "window directory is not owner-private");
  }
  return path;
}

function safePrivateFile(path, { platform = process.platform, assessWindowsPrivatePathFn = assessWindowsPrivatePath } = {}) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) fail("GMW-STORAGE", "window file is unsafe");
  if (platform === "win32") {
    if (assessWindowsPrivatePathFn(path).status !== "secure") fail("GMW-DACL", "window file DACL is not owner-private");
  } else if ((info.mode & 0o077) !== 0) fail("GMW-PERMISSIONS", "window file is not owner-private");
  return info;
}

function writeExclusive(path, bytes) {
  const fd = openSync(path, "wx", 0o600);
  try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
  safePrivateFile(path);
}

function writeAtomic(path, bytes) {
  const tmp = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeExclusive(tmp, bytes);
    renameSync(tmp, path);
    safePrivateFile(path);
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

/**
 * `create: false` resolves the same paths WITHOUT creating or hardening the directory
 * — for read-only callers (`describeGuardMaintenanceWindowRequest`) that must not leave
 * a directory behind in a repository that has never used a window. The per-file
 * owner-private check (`safePrivateFile`) still runs on every read.
 */
function storagePaths(common, { create = true } = {}) {
  const directory = join(common, "agent-pipeline", "guard-maintenance-window");
  const base = create ? secureDirectory(directory) : directory;
  return { base, request: join(base, "request.json"), window: join(base, "window.json") };
}

/** Same algorithm as human-guard-override.mjs's `pluginSourceTreeSha256` (duplicated; see header). */
function pluginTreeSha256(root) {
  const entries = [];
  const visit = (directory, prefix = "") => {
    const children = readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name));
    for (const child of children) {
      const relativePath = prefix === "" ? child.name : `${prefix}/${child.name}`;
      const absolutePath = join(directory, child.name);
      const info = lstatSync(absolutePath);
      if (info.isSymbolicLink()) fail("GMW-PLUGIN-SOURCE", "live plugin root contains a symbolic link");
      if (info.isDirectory()) { visit(absolutePath, relativePath); continue; }
      if (!info.isFile() || info.nlink !== 1 || realpathSync(absolutePath) !== absolutePath) {
        fail("GMW-PLUGIN-SOURCE", "live plugin root contains an unsafe entry");
      }
      entries.push({ path: relativePath, sha256: sha(readFileSync(absolutePath)) });
    }
  };
  visit(root);
  return sha(entries);
}

/**
 * NVA-GMWFINGERPRINT-1: fold the WSL2 default-automount `/mnt/<drive>/...` spelling
 * and the native Windows `<DRIVE>:\...` spelling of one physical path into a single
 * lower-cased identity before `repoFingerprint()` hashes it -- the SAME construction
 * as `canonicalRepositoryPathIdentity`/`windowsDriveLetterIdentity`
 * (po-gate-authority.mjs) and `fingerprintIdentity`/`windowsDriveLetterFingerprintIdentity`
 * (codex-onboarding-runtime.mjs, NVA-FINGERPRINT-1/1858a21b).
 *
 * NVA-PATHIDENT-1 (2026-08-28): NO LONGER MIRRORED. The three copies were extracted
 * into `lib/repository-path-identity.mjs`, imported above, and this function is now a
 * one-line wrapper over `repositoryPathIdentityOrSelf`. The previous note here
 * argued for keeping a local copy on the grounds that importing
 * codex-onboarding-runtime.mjs would drag that module's launch-ticket/host-adapter
 * import surface into this never-liftable kernel file for ~10 lines of regex. That
 * reasoning was sound and is not overturned -- the extraction answers it instead:
 * the shared module pulls in nothing but `node:path`, so this file's dependency
 * surface does not widen. The house rule this file's own DUPLICATION NOTE states
 * ("small physical-safety primitive stays local") is about primitives with no safe
 * shared home; this one now has one.
 *
 * The shared module is itself a `NEVER_LIFTABLE_KERNEL_PATHS` entry (GMWKC01 would
 * fail otherwise, since this is a kernel file) and is named in
 * docs/guard-maintenance-window-threat-model.md (GMWKC03).
 *
 * `repo.root`/`repo.common` are already realpathSync'd absolute paths by the time
 * `repoFingerprint()` calls this (physicalRoot/topology above), so no further
 * resolving is attempted here -- only the cross-notation fold. A path outside the
 * recognized drive-letter/mount world (the common case: a plain POSIX checkout) is
 * returned byte-for-byte, never lower-cased or otherwise touched: NTFS/DrvFs are
 * case-insensitive so folding case is safe ONLY once a path is recognized as
 * belonging to that world -- a same-string different-case plain POSIX pair can be
 * two genuinely different directories on a case-sensitive filesystem and must never
 * be merged (AC-2).
 */
function repoPathIdentity(path) {
  return repositoryPathIdentityOrSelf(path);
}

function repoFingerprint(repo) {
  return sha({ physicalRoot: repoPathIdentity(repo.root), physicalCommon: repoPathIdentity(repo.common) });
}

/**
 * Pre-NVA-GMWFINGERPRINT-1 formula, kept verbatim (raw `repo.root`/`repo.common`
 * strings, no cross-notation folding) so a request/window record a previous
 * pipeline version already wrote can still be recognized -- read-only lookback,
 * mirrors po-gate-authority.mjs's `derivePoGateRepositoryFingerprintLegacy` /
 * `poGateReceiptFingerprintMatches` split. Never used to WRITE a new record; every
 * write below goes through `repoFingerprint()` above.
 */
function repoFingerprintLegacy(repo) {
  return sha({ physicalRoot: repo.root, physicalCommon: repo.common });
}

/**
 * True when `storedFingerprint` binds `repo`'s physical identity under the current
 * (normalized) formula OR the pre-fix (raw) one -- a request/window record written
 * by older code, from either access-path notation, is still found. Never writes.
 */
function repoFingerprintMatches(storedFingerprint, repo) {
  return typeof storedFingerprint === "string"
    && (storedFingerprint === repoFingerprint(repo) || storedFingerprint === repoFingerprintLegacy(repo));
}

// ---------------------------------------------------------------------------------
// Request shape validation
// ---------------------------------------------------------------------------------

function validSubject(value) {
  return object(value)
    && Array.isArray(value.scopeRuleIds) && value.scopeRuleIds.length > 0
    && value.scopeRuleIds.every((id) => typeof id === "string")
    // `expiresAtMs` is the SIGNED, absolute bound (F1/F2 fix): prepare() computes and
    // clamps it once, install() writes it through verbatim, and currentGuardMaintenanceWindow()
    // derives validity purely from this signed value. It is never recomputed from a
    // relative ttlSeconds interpreted against a later, attacker-influenceable "now".
    && Number.isFinite(value.expiresAtMs) && value.expiresAtMs > 0
    && typeof value.reason === "string" && value.reason.trim() !== ""
    && SHA256.test(value.repoFingerprintSha256 ?? "")
    && SHA256.test(value.openingTreeSha256 ?? "")
    && typeof value.nonce === "string" && value.nonce.length > 0;
}

/** F3 defense in depth: never trust a stored/rebuilt subject's scope claim without re-checking the closed set. */
function validScope(scopeRuleIds) {
  return Array.isArray(scopeRuleIds) && scopeRuleIds.length > 0 && scopeRuleIds.every(isLiftableRuleId);
}

// ---------------------------------------------------------------------------------
// Mandatory stage-0 self-check (PHX-WP-STAGE0-SELFCHECK;
// backlog/items/2026-08-09-elephant-authored-production-diff-closed-its-own-gating-criterion.md).
//
// A signed GMW record only ever authorizes LIFTING FILE PROTECTION (GS-6/TP-*); it
// has never authorized -- and still does not authorize -- an Elephant session to
// author the commit itself instead of dispatching a Goldfish (EL-01/EL-16). The
// backlog item's root cause was exactly this conflation, made as an implicit
// judgment call under TTL time pressure. This block closes that gap by making the
// declaration EXPLICIT, STATED and STRUCTURALLY MANDATORY on every prepare()/
// install() call -- not part of the PO-signed `subject` (the PO's signature
// authorizes a file-protection lift, never an authorship judgment, which stays the
// Elephant's own gate per EL-03(c)), but a caller precondition that fails closed,
// exactly like the F3 scope re-check above, independently in BOTH prepare() and
// install() so a hand-built request cannot bypass prepare()'s own check either.
// ---------------------------------------------------------------------------------

export const AUTHORSHIP_MODES = Object.freeze(["goldfish-dispatch", "elephant-direct"]);

/** Shape/membership only: one of the two closed authorship-mode strings, never omitted or defaulted. */
function validAuthorshipMode(value) {
  return typeof value === "string" && AUTHORSHIP_MODES.includes(value);
}

/** Shape only -- EL-01's stage-0 fast-path definition (roles/elephant.md EL-01): file count, diff-line count, explicit no-test-file confirmation. */
function validStage0Selfcheck(value) {
  return object(value)
    && Number.isInteger(value.filesChanged) && value.filesChanged >= 0
    && Number.isInteger(value.diffLines) && value.diffLines >= 0
    && typeof value.touchesTestFile === "boolean";
}

/** EL-01's stage-0 fast-path arithmetic (ADR-0101): <=3 files, <=60 diff lines; a window never admits a test-file change (ADR-0101 Decision 5). Presumes `validStage0Selfcheck(value)` already passed. */
function stage0Qualifies(value) {
  return value.filesChanged <= 3 && value.diffLines <= 60 && value.touchesTestFile === false;
}

/** Non-throwing counterpart of assertStage0Declaration, for the read path (currentGuardMaintenanceWindow), which reports "absent" rather than throwing. */
function validStage0Declaration(authorshipMode, stage0Selfcheck) {
  if (!validAuthorshipMode(authorshipMode)) return false;
  if (authorshipMode !== "elephant-direct") return true;
  return validStage0Selfcheck(stage0Selfcheck) && stage0Qualifies(stage0Selfcheck);
}

/**
 * Backward-compat variant of validStage0Declaration, used ONLY on the stored-record
 * read path (currentGuardMaintenanceWindow) -- never in assertStage0Declaration,
 * which governs prepare()/install() and must keep demanding an explicit declaration
 * for every window created from here on (PHX-WP-STAGE0-SELFCHECK-BACKCOMPAT).
 *
 * A window record written before this field existed has no `authorshipMode` key at
 * all (JSON.parse yields `undefined`, not `null` or ""): such a record predates the
 * stage-0 declaration requirement and is treated as implicitly valid, exactly as it
 * was before this field was introduced -- re-validating it against a requirement it
 * was never asked to satisfy would silently invalidate an already-active, PO-signed
 * window. Any record that DOES carry an authorshipMode key -- even a malformed or
 * unrecognised one -- is a record written under this requirement (or a tampered
 * one) and gets the full, strict check; only a genuinely absent field is legacy.
 */
function validStoredStage0Declaration(authorshipMode, stage0Selfcheck) {
  if (authorshipMode === undefined) return true;
  return validStage0Declaration(authorshipMode, stage0Selfcheck);
}

/**
 * Mandatory, fail-closed re-check: every call into prepare()/install() must state
 * EXPLICITLY who authors the commit under this window. An "elephant-direct"
 * declaration must also state, and actually satisfy, EL-01's own stage-0 fast-path
 * definition -- a declaration that does not qualify is refused outright, it is
 * never merely flagged. Called independently by both prepare() and install() (the
 * same F3 defense-in-depth pattern already used for scope above).
 */
function assertStage0Declaration(authorshipMode, stage0Selfcheck) {
  if (!validAuthorshipMode(authorshipMode)) {
    fail(
      "GMW-AUTHORSHIP-MODE-INVALID",
      'authorshipMode is required and must be "goldfish-dispatch" or "elephant-direct" -- an explicit, stated declaration of who authors the commit under this window (no implicit default; roles/elephant.md EL-01, backlog/items/2026-08-09-elephant-authored-production-diff-closed-its-own-gating-criterion.md)',
    );
  }
  if (authorshipMode === "elephant-direct") {
    if (!validStage0Selfcheck(stage0Selfcheck)) {
      fail(
        "GMW-STAGE0-SELFCHECK-INVALID",
        'stage0Selfcheck is required for authorshipMode "elephant-direct" and must state { filesChanged, diffLines, touchesTestFile } -- the explicit stage-0 qualification confirmation EL-01 requires before an Elephant session may author the commit itself',
      );
    }
    if (!stage0Qualifies(stage0Selfcheck)) {
      fail(
        "GMW-STAGE0-NOT-QUALIFIED",
        "the declared diff does not meet EL-01's stage-0 fast-path definition under a window (<=3 files, <=60 diff lines, no test-file changes; ADR-0101) -- an Elephant-authored commit to a protected path requires a Goldfish dispatch instead of direct authorship under this window",
      );
    }
  }
}

function validIntentEnvelope(value) {
  return object(value) && object(value.value) && SHA256.test(value.sha256 ?? "");
}

function validRequest(value) {
  // authorshipMode/stage0Selfcheck are deliberately NOT part of this shape check --
  // exactly like validSubject above only checking scopeRuleIds is an array of strings
  // and leaving closed-set membership to the separate validScope() re-check, the
  // stage-0 declaration's full validation (including its closed-set membership and
  // its business-logic "does it actually qualify" question) is owned exclusively by
  // assertStage0Declaration(), called separately and explicitly in both prepare() and
  // install() (F3 defense in depth) so the two paths report the same specific codes.
  return object(value) && value.schema === GMW_REQUEST_SCHEMA && validSubject(value.subject) && validIntentEnvelope(value.intent);
}

/**
 * The ONE re-derivation of a guard-lift intent from a stored envelope, used by
 * `install`, by `prepare`'s reuse check and by `describeGuardMaintenanceWindowRequest`.
 * `kind`/`decision` are hardcoded, never read from the stored value: a record claiming a
 * different kind simply fails to reproduce its own digest.
 */
function rebuildGuardLiftIntent(value, subjectSha256) {
  return createPoApprovalIntent({
    kind: "guard-lift",
    featureId: value?.featureId,
    planSha256: value?.planSha256,
    specSha256: value?.specSha256,
    candidate: value?.candidate,
    policyRevision: value?.policyRevision,
    subjectSha256,
    decision: "lift",
  });
}

/** Reads the durable request file if it is present, well-formed and owner-private; null otherwise. */
function readStoredRequest(path) {
  if (!existsSync(path)) return null;
  try {
    safePrivateFile(path);
    const stored = JSON.parse(readFileSync(path, "utf8"));
    return validRequest(stored) && validScope(stored.subject.scopeRuleIds) ? stored : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------------
// prepare / install / status / cover / close
// ---------------------------------------------------------------------------------

/**
 * True when the request already on disk expresses EXACTLY the intent being prepared
 * again, so re-preparing must hand back the same digest instead of minting a new one
 * (CEREMONY-1 defect B: a signature the PO has already given must not be voided by a
 * second `prepare`, or by anything that happened between the two).
 *
 * Every field the human is shown or that bounds the window is compared: scope, reason,
 * the physical repository, the expiry basis and the absolute signed expiry, plus the
 * whole intent envelope (feature, plan, spec, candidate commit/tree, policy revision)
 * via a full digest re-derivation. Two fields are deliberately NOT compared:
 *   - `nonce`, because it is what would otherwise change on every call, and re-rolling it
 *     for an unchanged intent buys nothing: the absolute signed `expiresAtMs` already
 *     bounds any replay, and install() already documents a repeated install of the same
 *     {request, proof} as safe-by-construction;
 *   - `openingTreeSha256`, because a live-plugin-tree write between two prepares is
 *     exactly the unrelated event that must NOT cost a second signature. It stays bound
 *     in the signed subject (ADR-0058 point 5) as the hash at the moment this intent was
 *     first prepared, and install() records what it observes alongside it.
 * `preparation` is unsigned metadata: tampering with it can only cause a fresh mint or a
 * reuse of a request whose own signed expiry the PO still sees in the confirmation.
 */
function reusablePreparedRequest({ stored, scopeRuleIds, reason, repoFingerprintSha256, ttlSeconds, intentValue, nowMs }) {
  if (stored === null) return false;
  const subject = stored.subject;
  if (subject.reason !== reason) return false;
  if (subject.repoFingerprintSha256 !== repoFingerprintSha256) return false;
  if (subject.scopeRuleIds.length !== scopeRuleIds.length) return false;
  if (subject.scopeRuleIds.some((id, index) => id !== scopeRuleIds[index])) return false;
  if (!object(stored.preparation) || stored.preparation.ttlSeconds !== ttlSeconds) return false;
  // A signed expiry that has passed, or that install() would now refuse as too far out,
  // can never become a usable window — re-preparing must mint a fresh, clamped one.
  if (!(subject.expiresAtMs > nowMs) || subject.expiresAtMs > nowMs + MAX_WINDOW_TTL_MS) return false;
  const subjectSha256 = sha(subject);
  if (subjectSha256 !== stored.intent.value?.subjectSha256) return false;
  let rebuilt;
  try { rebuilt = rebuildGuardLiftIntent(intentValue, subjectSha256); } catch { return false; }
  return rebuilt.sha256 === stored.intent.sha256;
}

/** Agent-safe: produces only public, digest-bound data for external signing. */
export function prepareGuardMaintenanceWindowRequest({
  rootDir,
  scopeRuleIds,
  ttlSeconds,
  reason,
  featureId,
  planSha256,
  specSha256,
  policyRevision,
  livePluginRoot,
  authorshipMode,
  stage0Selfcheck = null,
  nowMs = Date.now(),
  spawn = spawnSync,
} = {}) {
  if (!Array.isArray(scopeRuleIds) || scopeRuleIds.length === 0 || scopeRuleIds.some((id) => !isLiftableRuleId(id))) {
    fail("GMW-SCOPE-INVALID", "scope must name only GS-6 or a TP-* rule id");
  }
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) fail("GMW-TTL-INVALID", "ttlSeconds must be a positive number");
  if (typeof reason !== "string" || reason.trim() === "") fail("GMW-REASON-INVALID", "reason is required");
  if (typeof livePluginRoot !== "string" || livePluginRoot === "") {
    fail("GMW-PLUGIN-SOURCE", "no currently-enforcing live plugin root was supplied (see guard-gate-strength.mjs's livePluginRoots())");
  }
  // Mandatory stage-0 self-check (PHX-WP-STAGE0-SELFCHECK): fails closed before any
  // repo/tree work happens if the caller has not explicitly stated who authors the
  // commit under this window, and (for "elephant-direct") whether that diff actually
  // meets EL-01's own stage-0 fast-path definition.
  assertStage0Declaration(authorshipMode, stage0Selfcheck);

  const repo = topology(rootDir, spawn);
  const repoFingerprintSha256 = repoFingerprint(repo);
  const commit = git(repo.root, ["rev-parse", "HEAD"], spawn);
  const tree = git(repo.root, ["rev-parse", "HEAD^{tree}"], spawn);
  const scope = [...new Set(scopeRuleIds)].sort();
  const trimmedReason = reason.trim();
  const intentValue = { featureId, planSha256, specSha256, candidate: { commit, tree }, policyRevision };
  const paths = storagePaths(repo.common);

  // Idempotent over its own intent: an unchanged request keeps its digest, so an
  // approval the PO has already given still applies (CEREMONY-1 defect B). Any change
  // to scope, expiry basis, reason, feature, plan/spec or candidate falls through to a
  // fresh mint below — and therefore still needs its own signature.
  const stored = readStoredRequest(paths.request);
  if (reusablePreparedRequest({ stored, scopeRuleIds: scope, reason: trimmedReason, repoFingerprintSha256, ttlSeconds, intentValue, nowMs })) {
    return { intent: stored.intent, subject: stored.subject, request: stored, reused: true };
  }

  const openingTreeSha256 = pluginTreeSha256(livePluginRoot);
  const nonce = randomBytes(16).toString("hex");
  // The ABSOLUTE bound is chosen and clamped ONCE, here, and becomes part of the
  // signed subject (F1/F2 fix) -- never a relative ttlSeconds that a later step
  // reinterprets against its own "now".
  const expiresAtMs = Math.min(nowMs + ttlSeconds * 1000, nowMs + MAX_WINDOW_TTL_MS);
  const subject = {
    scopeRuleIds: scope,
    expiresAtMs,
    reason: trimmedReason,
    repoFingerprintSha256,
    openingTreeSha256,
    nonce,
  };
  const subjectSha256 = sha(subject);
  const intent = rebuildGuardLiftIntent(intentValue, subjectSha256);
  // `preparation` is UNSIGNED envelope metadata (never part of `subject`, never part of
  // the digest): it records the expiry basis so a later prepare can tell "same request"
  // from "same expiry by coincidence". Nothing downstream trusts it — install() and
  // currentGuardMaintenanceWindow() never read it.
  // `protectedTestPatterns` (F2 fix, NVA-GMWFIX-4) is likewise UNSIGNED envelope
  // metadata, captured ONCE here from the live guard-config.json this repository
  // currently resolves to -- install()'s tolerance check (intervenedCommitsStayWithinScope)
  // uses ONLY this frozen snapshot for TP-* pattern matching, never a fresh read of the
  // live file, and fails the whole tolerance path closed if the live file has drifted
  // from it by the time install() runs.
  // `authorshipMode`/`stage0Selfcheck` (PHX-WP-STAGE0-SELFCHECK) ride ALONGSIDE `subject`,
  // deliberately unsigned: the PO's signature covers the file-protection lift, never the
  // authorship declaration. `stage0Selfcheck` is recorded only for "elephant-direct" --
  // carrying it for "goldfish-dispatch" would misleadingly imply EL-01 relevance where
  // none applies.
  const protectedTestPatterns = captureProtectedTestPatternsSnapshot(rootDir);
  const request = {
    schema: GMW_REQUEST_SCHEMA,
    subject,
    intent,
    preparation: { ttlSeconds, preparedAtMs: nowMs },
    protectedTestPatterns,
    authorshipMode,
    stage0Selfcheck: authorshipMode === "elephant-direct" ? stage0Selfcheck : null,
  };
  writeAtomic(paths.request, Buffer.from(`${JSON.stringify(request)}\n`, "utf8"));
  return { intent, subject, request, reused: false };
}

// ---------------------------------------------------------------------------------
// NVA-GMWFIX-3 (PO decision, 2026-08-17, Option A): commit-landing tolerance. Extends
// the file-write idempotency (GMW19/NVA-BL-73) to an actual COMMIT landing between
// prepare and install, PROVIDED every file it touches is provably inside the window's
// own already-signed scope. Positive, narrow proof only -- absence of a counter-example
// is never treated as proof of membership -- and fails closed on any uncertainty at all.
// ---------------------------------------------------------------------------------

/**
 * Mirrors guard-testpath.mjs's own `protectedTestPaths` loader (same config field,
 * same explicit-`id`-else-`TP-<n>` convention, same case-insensitive regex) -- reused
 * rather than reinvented, because a commit-scope check that used a DIFFERENT notion of
 * "what TP-3 protects" than the guard that actually enforces TP-3 would be worse than
 * no check at all. Resolves to the physical config path this repository currently uses;
 * `null` when it cannot be resolved at all. Shared by `captureProtectedTestPatternsSnapshot`
 * (prepare-time, frozen) and `liveProtectedTestPatternsConfigSha256` (install-time,
 * drift-detection only -- see the F2 fix note above `intervenedCommitsStayWithinScope`).
 */
function resolveGuardConfigPath(rootDir) {
  try {
    const authority = resolveProjectAuthorityPaths({ rootDir });
    const guardConfigRelPath = authority.status === "ready"
      ? authority.guardConfig
      : (existsSync(join(rootDir, NEUTRAL_GUARD_CONFIG)) ? NEUTRAL_GUARD_CONFIG : LEGACY_GUARD_CONFIG);
    return join(rootDir, guardConfigRelPath);
  } catch { return null; }
}

/**
 * F2 fix (NVA-GMWFIX-4, Critic finding against NVA-GMWFIX-3/c8acb6a6): called ONLY at
 * `prepareGuardMaintenanceWindowRequest` time, this is the ONE read of the live,
 * mutable `guard-config.json` whose result ever governs a TP-* tolerance decision --
 * captured once, persisted onto the request record (`protectedTestPatterns`, an
 * unsigned field, same trust tier as `preparation`: an attacker able to tamper with the
 * owner-private request.json already has a much stronger foothold than editing an
 * ordinarily-writable guard-config.json, and this snapshot's whole purpose is closing
 * the LATTER gap). `configSha256` is the raw config file's own content hash (`null`
 * when the config cannot be resolved/read at all); `patterns` is the resolved
 * `{id, pattern}` list at that moment, same validation as the loader this replaces:
 * entry pattern must be a non-empty string and a constructible RegExp, or it is dropped.
 */
function captureProtectedTestPatternsSnapshot(rootDir) {
  const configPath = resolveGuardConfigPath(rootDir);
  if (configPath === null) return { configSha256: null, patterns: [] };
  let raw;
  try { raw = readFileSync(configPath, "utf8"); } catch { return { configSha256: null, patterns: [] }; }
  const configSha256 = sha(raw);
  const patterns = [];
  try {
    const cfg = JSON.parse(raw);
    const list = Array.isArray(cfg?.protectedTestPaths) ? cfg.protectedTestPaths : [];
    for (const [i, entry] of list.entries()) {
      if (typeof entry?.pattern !== "string" || entry.pattern === "") continue;
      const id = typeof entry?.id === "string" && entry.id !== "" ? entry.id : `TP-${i + 1}`;
      try { new RegExp(entry.pattern, "i"); } catch { continue; } // invalid regex: drop, mirrors the loader this replaces
      patterns.push({ id, pattern: entry.pattern });
    }
  } catch { /* unparsable config -> configSha256 still recorded, patterns stay empty */ }
  return { configSha256, patterns };
}

/**
 * Install-time-only: hashes the raw bytes of the LIVE guard-config.json this repository
 * currently resolves to, for the SOLE purpose of detecting drift against the
 * prepare-time-frozen `configSha256` -- never used to derive the patterns actually
 * matched below. `null` exactly mirrors `captureProtectedTestPatternsSnapshot`'s own
 * null case (unresolvable/unreadable config), so a config absent at both prepare and
 * install time is never reported as drift.
 */
function liveProtectedTestPatternsConfigSha256(rootDir) {
  const configPath = resolveGuardConfigPath(rootDir);
  if (configPath === null) return null;
  try { return sha(readFileSync(configPath, "utf8")); } catch { return null; }
}

/** Compiles a FROZEN `{id, pattern}` list (from a request's `protectedTestPatterns.patterns`,
 * never from a live read) into the `Map<id, RegExp>` shape `pathWithinScope` expects. An
 * unresolvable/malformed entry contributes nothing -- absence of a pattern is never an
 * unbounded match, same posture as the loader this replaces. */
function compileFrozenTestPatterns(patterns) {
  const map = new Map();
  if (!Array.isArray(patterns)) return map;
  for (const entry of patterns) {
    if (!object(entry) || typeof entry.id !== "string" || entry.id === "" || typeof entry.pattern !== "string" || entry.pattern === "") continue;
    try { map.set(entry.id, new RegExp(entry.pattern, "i")); } catch { /* invalid regex: id stays unresolved */ }
  }
  return map;
}

/**
 * True only when `absolutePath`/`repoRelativePath` is provably inside AT LEAST ONE
 * rule this window's OWN `scopeRuleIds` actually grants: GS-6 means "under
 * `livePluginRoot`" (the same anchor `isNeverLiftableKernelPath` above already uses
 * via `normalizeRepoRelativePath`); a `TP-<n>` id means "matches that id's own
 * configured pattern" via `testPatterns`. A rule id this cannot resolve a pattern for
 * contributes nothing -- absence of a pattern is never treated as an unbounded match.
 *
 * F1 fix (NVA-GMWFIX-4, Critic finding against NVA-GMWFIX-3/c8acb6a6): checked FIRST,
 * before and overriding both branches below -- a path that is `isNeverLiftableKernelPath`
 * (this module's own, ADR-0058's, definition of a path no window may ever cover) is OUT
 * of scope unconditionally, regardless of what `scopeRuleIds` claims. Without this, a
 * GS-6-scoped window tolerated a commit rewriting the guard kernel itself: `livePluginRoot`
 * always contains the plugin's own kernel directory, so a bare GS-6 containment check
 * alone calls the guard kernel "in scope"; and a TP-* pattern can equally happen to match
 * a kernel path (e.g. this repository's own TP-4 on `hooks/hooks.json`) without ever
 * being checked against the kernel list at all.
 */
function pathWithinScope(absolutePath, repoRelativePath, { scopeRuleIds, livePluginRoot, testPatterns, rootDir }) {
  if (isNeverLiftableKernelPath(absolutePath, { rootDir, livePluginRoot })) return false;
  if (scopeRuleIds.includes("GS-6") && normalizeRepoRelativePath(livePluginRoot, absolutePath) !== null) return true;
  for (const ruleId of scopeRuleIds) {
    if (ruleId === "GS-6") continue;
    const pattern = testPatterns.get(ruleId);
    if (pattern && pattern.test(repoRelativePath)) return true;
  }
  return false;
}

/**
 * True only when EVERY changed file across every commit strictly between
 * `candidateCommit` (exclusive) and `currentCommit` (inclusive) is provably inside the
 * window's own already-signed `scopeRuleIds`. This is a POSITIVE, narrow proof:
 * absence of a counter-example is never treated as proof of membership. Fails closed
 * -- returns `false` -- on ANY uncertainty at all: `candidateCommit` not a strict,
 * linear ancestor of `currentCommit` (a rebase, a reset, a rewritten history); a merge
 * or root commit anywhere in the range; a diff this cannot cleanly classify (rename
 * detection is forced ON with `-M` specifically so a rename can never masquerade as an
 * ordinary add+delete pair -- any status other than plain `A`/`M`/`D` fails closed,
 * renames included, deliberately, even when both halves of the rename are themselves
 * in-scope); an empty/malformed diff; or any git invocation that does not succeed the
 * way this function expects. Never trusts anything about the new commit besides what
 * `git` itself reports here (no commit message, no author, no other metadata read). A
 * caught exception anywhere in here IS "does not qualify" -- this function's only
 * contract with its caller is a boolean, and the caller's own strict, pre-existing
 * refusal is what stands whenever this returns `false`.
 */
function intervenedCommitsStayWithinScope({ root, spawn, candidateCommit, currentCommit, scopeRuleIds, livePluginRoot, rootDir, frozenProtectedTestPatterns }) {
  try {
    if (typeof candidateCommit !== "string" || candidateCommit === "") return false;
    const spawnGit = (args) => spawn("git", args, { cwd: root, encoding: "utf8", shell: false, timeout: 5000 });

    const ancestor = spawnGit(["merge-base", "--is-ancestor", candidateCommit, currentCommit]);
    if (!isSuccessfulSpawn(ancestor)) return false; // not a strict ancestor, or uncertain

    const revList = spawnGit(["rev-list", "--parents", "--reverse", `${candidateCommit}..${currentCommit}`]);
    if (!isSuccessfulSpawn(revList)) return false;
    const lines = String(revList.stdout ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== "");
    if (lines.length === 0) return false; // inconsistent with the caller's own currentCommit !== candidateCommit check

    // F2 fix (NVA-GMWFIX-4, Critic finding against NVA-GMWFIX-3/c8acb6a6): the TP-*
    // pattern set used below is the FROZEN, prepare-time snapshot persisted onto the
    // request record -- NEVER a fresh read of the live, mutable guard-config.json (that
    // read used to let an intervening config edit -- or an uncommitted working-tree
    // edit, since the old loader read the live file, not a specific commit -- silently
    // re-bind what a signed TP-<n> id means). A live config that has drifted AT ALL
    // since prepare -- even in a way that would not itself change the pattern actually
    // used below -- voids the whole tolerance path (fail closed), rather than silently
    // choosing between the frozen and the live definition.
    const frozen = object(frozenProtectedTestPatterns) ? frozenProtectedTestPatterns : { configSha256: null, patterns: [] };
    const liveConfigSha256 = liveProtectedTestPatternsConfigSha256(rootDir);
    if (liveConfigSha256 !== (frozen.configSha256 ?? null)) return false;
    const testPatterns = compileFrozenTestPatterns(frozen.patterns);

    for (const line of lines) {
      const hashes = line.split(/\s+/u);
      const commit = hashes[0];
      const parents = hashes.slice(1);
      if (parents.length !== 1) return false; // merge commit or root commit: fail closed

      const diff = spawnGit(["diff", "--name-status", "-M", parents[0], commit]);
      if (!isSuccessfulSpawn(diff)) return false;
      const diffLines = String(diff.stdout ?? "").split("\n").map((entry) => entry.trim()).filter((entry) => entry !== "");
      if (diffLines.length === 0) return false; // empty/malformed diff: fail closed

      for (const diffLine of diffLines) {
        const fields = diffLine.split("\t");
        if (fields.length !== 2 || (fields[0] !== "A" && fields[0] !== "M" && fields[0] !== "D")) return false;
        const repoRelativePath = fields[1];
        if (typeof repoRelativePath !== "string" || repoRelativePath === "") return false;
        const absolutePath = resolve(root, repoRelativePath);
        if (!pathWithinScope(absolutePath, repoRelativePath, { scopeRuleIds, livePluginRoot, testPatterns, rootDir })) return false;
      }
    }
    return true;
  } catch { return false; }
}

/** Agent-safe: verify-and-place only. Cannot succeed without a genuine proof. */
export function installGuardMaintenanceWindow({ rootDir, request, trustPolicy, anchors, proof, livePluginRoot, nowMs = Date.now(), spawn = spawnSync } = {}) {
  const configuredApproval = readHumanApprovalMode(rootDir, { spawn });
  const globalChat = configuredApproval.mode === "chat"
    && configuredApproval.scope === "global"
    && configuredApproval.source === USER_SOURCE_PATH;
  // Fail closed on a missing/malformed anchor set. verifyAgainstTrustAnchors() coerces any
  // non-array `anchors` to [] -- which is its MOST permissive posture (an empty set derives
  // the anchor from the proof itself, so any well-formed Ed25519 key verifies). GMW never
  // inherits that posture (NVA-GMWFIX-2): a caller that supplies neither `trustPolicy` nor
  // `anchors` is refused loudly here, before verification is ever attempted.
  //
  // `trustPolicy` is the primary parameter: either a single anchor object -- the shape
  // every pre-existing single-anchor caller supplies -- or a v3 anchor SET (an array).
  // `anchors` is accepted as an equivalent, already-array-shaped alias (e.g. this plugin's
  // own CLI, which already resolves its own set). Whichever is supplied is normalized
  // below into a one-element set when it is a lone object, keeping every existing
  // single-anchor caller's behavior byte-for-byte identical.
  const suppliedTrustPolicy = trustPolicy !== undefined ? trustPolicy : anchors;
  if (!globalChat && (suppliedTrustPolicy === undefined || suppliedTrustPolicy === null)) {
    fail("GMW-ANCHORS-INVALID", "trustPolicy (or anchors) is required; a missing value is refused rather than treated as an empty set");
  }
  if (!validRequest(request)) fail("GMW-REQUEST-INVALID", "window request is malformed");
  // F3 defense in depth: install() re-validates the closed scope set independently of
  // prepare() -- a hand-built request naming a non-liftable id must never install.
  if (!validScope(request.subject.scopeRuleIds)) fail("GMW-SCOPE-INVALID", "scope must name only GS-6 or a TP-* rule id");
  // F3 defense in depth (PHX-WP-STAGE0-SELFCHECK): re-verify the stage-0 authorship
  // declaration independently of prepare() too -- a hand-built request must never
  // install with a missing/invalid declaration, or an "elephant-direct" declaration
  // that does not actually qualify under EL-01's stage-0 fast-path definition.
  assertStage0Declaration(request.authorshipMode, request.stage0Selfcheck);
  if (typeof livePluginRoot !== "string" || livePluginRoot === "") {
    fail("GMW-PLUGIN-SOURCE", "no currently-enforcing live plugin root was supplied (see guard-gate-strength.mjs's livePluginRoots())");
  }
  const repo = topology(rootDir, spawn);
  const repoFingerprintSha256 = repoFingerprint(repo);
  // NVA-GMWFINGERPRINT-1: accepts the signed subject's fingerprint under EITHER the
  // current (normalized) formula or the pre-fix (raw) one -- a request prepared by
  // older code, or from the other access-path notation of this same physical repo,
  // must still install rather than being reported as drift.
  if (!repoFingerprintMatches(request.subject.repoFingerprintSha256, repo)) {
    fail("GMW-DRIFT", "physical repository identity drifted since the request was prepared");
  }
  // Candidate binding: repoFingerprintSha256 above proves this is physically the SAME
  // repository the PO signed for, but says nothing about whether its committed state is
  // still the state the signature covers. `request.intent.value.candidate` is the
  // {commit, tree} prepareGuardMaintenanceWindowRequest() bound into the signed intent
  // (via `git rev-parse HEAD` / `git rev-parse HEAD^{tree}`, the same derivation used
  // here) -- install() must refuse when the repository has moved past it. Checked as an
  // objective fact about reality, independently of and before the cryptographic proof
  // below, exactly like the repoFingerprintSha256 check just above. `git()` itself
  // fails closed (GMW-GIT) on a failed or unusable invocation, so an unresolvable HEAD
  // never falls through to a comparison at all, let alone an admission. Deliberately
  // does NOT restore the live-plugin-TREE equality check `23d93b0` removed -- that
  // compared bytes under `livePluginRoot`, an unrelated directory, and killed a
  // signature on any unrelated write to it; this compares the signed `candidate`
  // against the repository's actual `HEAD`, so uncommitted working-tree bytes (never
  // reflected in `rev-parse HEAD`/`HEAD^{tree}`) are still admitted, exactly the
  // property `23d93b0` established.
  const candidate = request.intent.value?.candidate ?? {};
  const currentCommit = git(repo.root, ["rev-parse", "HEAD"], spawn);
  if (currentCommit !== candidate.commit) {
    // NVA-GMWFIX-3 (PO decision, 2026-08-17, Option A): a commit landing between
    // prepare and install no longer unconditionally voids the signature, PROVIDED it
    // (or a short chain of them) stays entirely within the window's OWN already-signed
    // scope -- the same file-write idempotency reasoning NVA-BL-73/23d93b0a/64450b35
    // already established for an unrelated write, extended here to an actual commit.
    // `intervenedCommitsStayWithinScope` is a POSITIVE, narrow proof: any uncertainty
    // at all (a merge commit, a rename, an unparseable diff, a rewritten history) falls
    // straight through to the strict refusal below, exactly as this guard behaved
    // before this fix existed. When tolerated, the tree check below is skipped
    // entirely and deliberately: the tree necessarily moved along with the tolerated
    // commit(s), so comparing it against the OLD signed candidate.tree would just
    // reintroduce the same refusal through the back door.
    const tolerated = intervenedCommitsStayWithinScope({
      root: repo.root, spawn, candidateCommit: candidate.commit, currentCommit,
      scopeRuleIds: request.subject.scopeRuleIds, livePluginRoot, rootDir: repo.root,
      frozenProtectedTestPatterns: request.protectedTestPatterns,
    });
    if (!tolerated) {
      fail("GMW-CANDIDATE-COMMIT-MISMATCH", "current HEAD commit does not match the signed candidate commit");
    }
  } else {
    // Unchanged commit: the defense-in-depth tree check still applies here, exactly as
    // before this fix -- it guards against a hand-built request that tells the truth
    // about the commit and lies about the tree (GMW23), a shape the tolerance path
    // above is never reached for.
    const currentTree = git(repo.root, ["rev-parse", "HEAD^{tree}"], spawn);
    if (currentTree !== candidate.tree) {
      fail("GMW-CANDIDATE-TREE-MISMATCH", "current HEAD tree does not match the signed candidate tree");
    }
  }
  // The live-plugin tree hash is OBSERVED and RECORDED here, never an admission
  // precondition (CEREMONY-1 defect B). It used to be compared for equality against the
  // hash bound at prepare time, which meant any write into the plugin tree between the
  // two steps — including one by an unrelated process, and including one the window is
  // about to authorize anyway — destroyed a signature the PO had already given, for a
  // reason the PO was never asked about. What it would have protected is already covered
  // by the signed subject (physical repository identity, scope, absolute expiry, reason)
  // and by the intent's candidate commit/tree binding; the working-tree bytes it
  // additionally covered are bytes a GS-6 window exists to let the session change, and
  // the pre-install route to changing them (a same-repo merge/checkout) is the residual
  // risk ADR-0058 explicitly leaves to delivery discipline rather than to this check.
  // The observation is kept, in both directions, so the audit record and bootstrap can
  // still state as fact what the tree looked like when the window was prepared and when
  // it was armed. A tree that cannot be hashed at all (e.g. a symlink appeared) records
  // `null` rather than voiding an approval that has already been given.
  const observedTreeSha256 = (() => {
    try { return pluginTreeSha256(livePluginRoot); } catch { return null; }
  })();

  const subjectSha256 = sha(request.subject);
  if (subjectSha256 !== request.intent.value?.subjectSha256) fail("GMW-REQUEST-INVALID", "request subject does not match its own intent");
  let rebuiltIntent;
  try {
    rebuiltIntent = rebuildGuardLiftIntent(request.intent.value, subjectSha256);
  } catch { fail("GMW-REQUEST-INVALID", "request intent is malformed"); }
  if (rebuiltIntent.sha256 !== request.intent.sha256) fail("GMW-REQUEST-INVALID", "request intent digest does not match its rebuilt preimage");

  // NVA-GMWFIX-2: unlike the four CRITICAL_ACTION_KINDS ceremonies (trustAnchorsFor,
  // lib/critical-action-authorization.mjs), the Guard Maintenance Window does NOT adopt
  // "absent/empty trustAnchors accepts any well-formed key" -- GMW is the ceremony that
  // LIFTS GS-6/TP-* protection in the first place, so that posture here would make the
  // whole ceremony self-serviceable by an agent, with no human involved
  // (docs/adr/0058-guard-maintenance-window.md). `suppliedTrustPolicy` (resolved above) is
  // either a single anchor object -- the shape every pre-existing caller and the CLI's
  // `--authority` branch supply -- or a v3 anchor SET (an array) -- the shape the CLI's
  // default-authority branch supplies when the committed policy carries a non-empty one,
  // or the shape a caller passing `anchors` directly already supplies. Normalizing a lone
  // object into a one-element set before calling verifyAgainstTrustAnchors keeps every
  // existing single-anchor caller's behavior byte-for-byte identical (verifyAgainstTrustAnchors
  // on a one-element, non-empty set is exactly verifyPoApprovalProof against that one
  // anchor). F3-style defense in depth (see "never trust a stored record's scope claim" a
  // few lines above `currentGuardMaintenanceWindow`'s anchor resolution, same pattern): an
  // EMPTY resolved set is refused HERE, before verification is ever attempted, regardless
  // of what shape or source `trustPolicy`/`anchors` came from -- never trust a caller's
  // anchor shape either. Reassigns the `anchors` PARAMETER binding directly (never a
  // `const`/`let` re-declaration -- `anchors` is already a destructured parameter, per the
  // `trustPolicy`/`anchors` alias above) so a caller supplying `anchors` directly is
  // honored identically to one supplying `trustPolicy`.
  let humanApproval;
  if (globalChat) {
    // The global chat posture is deliberately non-attested.  Keep every
    // candidate/scope/expiry invariant above, but do not resolve or consume a
    // key, anchor, or proof on this route.
    proof = null;
    humanApproval = chatAttributionRecord({ kind: "guard-maintenance-window" });
  } else {
    anchors = Array.isArray(suppliedTrustPolicy) ? suppliedTrustPolicy : [suppliedTrustPolicy];
    if (anchors.length === 0) {
      fail("GMW-TRUST-ANCHOR-MISSING", "resolved trust anchor set is empty; the Guard Maintenance Window never treats an empty/absent trustAnchors set as \"any well-formed key\"");
    }
    const verified = verifyAgainstTrustAnchors({ intent: rebuiltIntent, anchors, proof });
    if (!verified.verified) fail("GMW-PROOF-INVALID", verified.code ?? "PO-APPROVAL-PROOF-INVALID");
    humanApproval = { mode: "signature-verified" };
  }

  // The signed `expiresAtMs` is written through VERBATIM -- install() never recomputes
  // or extends it (F1/F2 fix). If it has already passed, there is nothing left to arm.
  if (request.subject.expiresAtMs <= nowMs) fail("GMW-EXPIRED", "the signed window has already expired; nothing left to arm");
  // Critic delta review 2 (Finding 1, bounded to 2bc1fc8): `validSubject` places no
  // upper bound on a hand-built (non-prepare()) subject.expiresAtMs beyond
  // finiteness/positivity -- only prepare()'s OWN clamp bounded it, and a hand-built
  // request bypasses prepare() entirely. Without this check, ONE PO signature over a
  // grossly oversized expiresAtMs (e.g. ~100x MAX_WINDOW_TTL_MS) could be
  // re-submitted to install() every <4h, each call re-anchoring the read-time ceiling
  // (`installedAtMs + MAX_WINDOW_TTL_MS`) forward from a LATER "now" -- walking the
  // effective expiry forward indefinitely (bounded only by the huge signed value)
  // from that single signature, contradicting INV-2 and ADR-0058 point 4's
  // `min(signedExpiresAt, openedAt + MAX_TTL)` formula, where "openedAt" implies a
  // stable, one-time anchor. Rejecting here, at the FIRST install attempt, denies the
  // exploit a foothold: a request only ever installs when its signed expiry is
  // already within one MAX_WINDOW_TTL_MS of the ACTUAL install time, so no later
  // re-install can ever walk the ceiling past what was already true at first install.
  // A normal prepare()-built request always satisfies this (prepare clamps to
  // nowMs_prepare + min(ttl, MAX_TTL), and install happens at or after prepare, so
  // nowMs_install + MAX_TTL >= nowMs_prepare + MAX_TTL >= expiresAtMs); a legitimate
  // repeated install of an already-small-TTL window (GMW09) stays far below this
  // bound on every call.
  if (request.subject.expiresAtMs > nowMs + MAX_WINDOW_TTL_MS) {
    fail("GMW-EXPIRY-TOO-FAR", "the signed expiresAtMs is more than one MAX_WINDOW_TTL_MS beyond the actual install time");
  }
  // `installedAtMs` is informational only (audit: when this record was actually placed)
  // -- it is NOT part of the signed subject and carries no security weight of its own.
  // A defensive read-time ceiling (currentGuardMaintenanceWindow) uses it only to
  // NARROW the effective expiry, never to extend it past the signed bound -- tampering
  // with it post-install can only make the window smaller, never larger than what the
  // PO actually signed. Re-running install() with the identical {request, proof} is
  // therefore safe: it just reinstalls the same signed, already-bounded window rather
  // than resetting a fresh expiry from a later "now" (closes F2's "unlimited renewable"
  // failure mode), and the check above now guarantees this holds even for a hand-built
  // subject that skipped prepare()'s own clamp.
  const installedAtMs = nowMs;
  const record = {
    schema: GMW_WINDOW_SCHEMA,
    root: repo.root,
    repoFingerprintSha256,
    subject: request.subject,
    intent: rebuiltIntent,
    proof,
    humanApproval,
    installedAtMs,
    // Both halves of the tree observation, recorded rather than enforced: what the
    // signed subject bound when the request was prepared, and what was actually there
    // when the window was armed.
    preparedTreeSha256: request.subject.openingTreeSha256,
    observedTreeSha256,
    // Carried through for audit visibility (PHX-WP-STAGE0-SELFCHECK) -- unsigned, same
    // as on the request; the window record is the durable trace that the mandatory
    // self-check was actually stated, not skipped, at install time.
    authorshipMode: request.authorshipMode,
    stage0Selfcheck: request.stage0Selfcheck,
  };
  const paths = storagePaths(repo.common);
  writeAtomic(paths.window, Buffer.from(`${JSON.stringify(record)}\n`, "utf8"));
  return currentGuardMaintenanceWindow({ rootDir, nowMs, spawn });
}

/**
 * `preparedTreeSha256`/`observedTreeSha256` are audit observations, not admission
 * criteria: absent (a record written before CEREMONY-1) or null (the tree could not be
 * hashed) is tolerated, a present value must still look like a digest. They carry no
 * validity weight — the signed subject and the proof do.
 */
function validTreeObservation(value) {
  return value === undefined || value === null || SHA256.test(value);
}

function validWindowRecord(value) {
  // authorshipMode/stage0Selfcheck shape/membership is re-checked separately via
  // validStage0Declaration() below (PHX-WP-STAGE0-SELFCHECK), the same split already
  // applied to validRequest() above and to scope elsewhere in this file.
  const approval = value?.humanApproval;
  const legacySigned = approval === undefined && object(value?.proof);
  const chat = object(approval)
    && approval.mode === "chat-attributed-unattested"
    && approval.kind === "guard-maintenance-window"
    && value?.proof === null;
  const signed = object(approval) && approval.mode === "signature-verified" && object(value?.proof);
  return object(value) && value.schema === GMW_WINDOW_SCHEMA && typeof value.root === "string"
    && SHA256.test(value.repoFingerprintSha256 ?? "") && validSubject(value.subject)
    && object(value.intent) && object(value.intent.value) && SHA256.test(value.intent.sha256 ?? "")
    && (legacySigned || chat || signed) && Number.isFinite(value.installedAtMs)
    && validTreeObservation(value.preparedTreeSha256) && validTreeObservation(value.observedTreeSha256);
}

/**
 * The function every guard calls. Never trusts a cached/self-declared "valid"
 * field: the proof is re-verified fresh on every read, and expiry parsing is
 * fail-closed (`Number.isFinite(parsedMs) && nowMs < parsedMs`, never the inverted
 * `expired = ... <= nowMs` shape that produced a known bug elsewhere in this
 * codebase, human-guard-override.mjs).
 */
export function currentGuardMaintenanceWindow({ rootDir, nowMs = Date.now(), spawn = spawnSync } = {}) {
  let repo;
  try { repo = topology(rootDir, spawn); } catch { return { status: "absent" }; }
  const paths = storagePaths(repo.common);
  if (!existsSync(paths.window)) return { status: "absent" };

  let record;
  try {
    safePrivateFile(paths.window);
    record = JSON.parse(readFileSync(paths.window, "utf8"));
  } catch { return { status: "absent" }; }
  if (!validWindowRecord(record)) return { status: "absent" };
  // F3 defense in depth: never trust a stored record's scope claim, even if every
  // other check below would otherwise pass -- a record naming a non-liftable id is
  // treated as wholly invalid, not partially honored.
  if (!validScope(record.subject.scopeRuleIds)) return { status: "absent" };
  // PHX-WP-STAGE0-SELFCHECK: same posture as the scope re-check immediately above --
  // never partially honor a stored record whose stage-0 authorship declaration is
  // present but malformed, or (for "elephant-direct") does not actually qualify.
  // PHX-WP-STAGE0-SELFCHECK-BACKCOMPAT: uses the legacy-tolerant variant here (read
  // path only) so a window record written before this field existed -- genuinely
  // missing authorshipMode -- is not retroactively invalidated; see
  // validStoredStage0Declaration()'s own doc comment for why this split is safe.
  if (!validStoredStage0Declaration(record.authorshipMode, record.stage0Selfcheck)) return { status: "absent" };

  // NVA-GMWFINGERPRINT-1: both the stored fingerprint fields and the stored plain
  // `root` string are matched under either the current (normalized) or the pre-fix
  // (raw) identity -- a window record written from the other access-path notation
  // of this same physical repo, or by older code, must still read back as active,
  // never silently as "absent" mid-window.
  if (!repoFingerprintMatches(record.repoFingerprintSha256, repo) || repoPathIdentity(record.root) !== repoPathIdentity(repo.root)) {
    return { status: "absent" };
  }
  if (!repoFingerprintMatches(record.subject.repoFingerprintSha256, repo)) return { status: "absent" };

  const configuredApproval = readHumanApprovalMode(repo.root, { spawn });
  const globalChat = configuredApproval.mode === "chat"
    && configuredApproval.scope === "global"
    && configuredApproval.source === USER_SOURCE_PATH;
  const recordedChat = record.humanApproval?.mode === "chat-attributed-unattested";
  // Strengthening the repository back to signature invalidates a previously
  // weak window.  Conversely, a global-chat repository must not need to read an
  // old signature's anchor merely to decide that the old record is unusable.
  if (globalChat !== recordedChat) return { status: "absent" };

  // NVA-GMWFIX-1: this used to read the legacy SINGULAR `policy.trustAnchor` field only,
  // which is permanently `null` once `critical-human-proof.json` carries the v3
  // `trustAnchors` SET -- every window read back `absent`, including the one install()
  // itself performs to build its own return value. NVA-GMWFIX-2: unlike trustAnchorsFor
  // (lib/critical-action-authorization.mjs), GMW does NOT adopt "absent/empty trustAnchors
  // accepts any well-formed key" -- GMW is the ceremony that LIFTS GS-6/TP-* protection in
  // the first place, so that posture here would make the whole ceremony self-serviceable
  // by an agent (docs/adr/0058-guard-maintenance-window.md). A NON-EMPTY v3 set wins
  // whenever the document carries one; an absent OR EMPTY v3 set falls through to the
  // legacy singular field (the fallback for a document that predates v3, or that
  // explicitly carries an empty v3 set), and finally to "absent" -- the SAME posture GMW
  // had before NVA-GMWFIX-1 for the no-anchor-available case. (Merge note, PHX-T-GMW: the
  // sprint_phoenix branch instead treated an explicit empty v3 set as "any well-formed key
  // may sign" -- superseded by NVA-GMWFIX-2 and pinned wrong-then-corrected by GMW28 below;
  // kept out of this merge on that basis.)
  const subjectSha256 = sha(record.subject);
  if (subjectSha256 !== record.intent.value?.subjectSha256) return { status: "absent" }; // tamper: subject/intent disagree
  let rebuiltIntent;
  try {
    rebuiltIntent = rebuildGuardLiftIntent(record.intent.value, subjectSha256);
  } catch { return { status: "absent" }; }
  if (rebuiltIntent.sha256 !== record.intent.sha256) return { status: "absent" }; // tamper
  if (!recordedChat) {
    let anchors;
    try {
      const policy = readCriticalHumanProofPolicy(repo.root);
      if (!policy.ok) return { status: "absent" };
      if (Array.isArray(policy.trustAnchors) && policy.trustAnchors.length > 0) anchors = policy.trustAnchors;
      else if (policy.trustAnchor !== null) anchors = [policy.trustAnchor];
      else return { status: "absent" };
    } catch { return { status: "absent" }; }
    // Defense in depth (belt-and-suspenders with the resolution above): never let an empty
    // anchor set reach verification, regardless of how `anchors` above was resolved.
    if (!Array.isArray(anchors) || anchors.length === 0) return { status: "absent" };
    const verified = verifyAgainstTrustAnchors({ intent: rebuiltIntent, anchors, proof: record.proof });
    if (!verified.verified) return { status: "absent" }; // tamper / revoked anchor
  }

  // Validity is derived PURELY from the signed, digest-verified `expiresAtMs` above
  // (F1/F2 fix) -- fail-closed: `Number.isFinite(...) && nowMs < ...`, never the
  // inverted `expired = ... <= nowMs` shape that produced a known bug elsewhere in
  // this codebase (human-guard-override.mjs). `installedAtMs` (plaintext, unsigned,
  // server-observed at actual install time) adds a purely NARROWING defensive
  // ceiling: `min(signed, installedAtMs + MAX_WINDOW_TTL_MS)` can only ever reduce
  // the effective expiry toward the signed bound, never extend it past what the PO
  // actually signed -- tampering with `installedAtMs` upward cannot exceed
  // `record.subject.expiresAtMs`, and tampering with `expiresAtMs` itself (inside
  // `record.subject`) already fails the subject/intent digest check above.
  const signedExpiresAtMs = record.subject.expiresAtMs;
  const ceilingMs = record.installedAtMs + MAX_WINDOW_TTL_MS;
  const effectiveExpiresAtMs = Number.isFinite(signedExpiresAtMs) ? Math.min(signedExpiresAtMs, ceilingMs) : NaN;
  const active = Number.isFinite(effectiveExpiresAtMs) && nowMs < effectiveExpiresAtMs;

  const shared = {
    scopeRuleIds: record.subject.scopeRuleIds,
    reason: record.subject.reason,
    humanApproval: record.humanApproval ?? { mode: "signature-verified-legacy" },
    openingTreeSha256: record.subject.openingTreeSha256,
    // Audit-only: what the live plugin tree actually hashed to when this window was
    // armed. `null` when the record predates CEREMONY-1 or the tree was unhashable.
    observedTreeSha256: record.observedTreeSha256 ?? null,
    // PHX-WP-STAGE0-SELFCHECK: surfaced for audit -- `status`/CLI callers can see the
    // stated authorship declaration without reading window.json directly.
    authorshipMode: record.authorshipMode,
    stage0Selfcheck: record.stage0Selfcheck,
    // PHX-WP-GMW-LEDGER-EMISSION: surfaced so a `close`-time caller can identify which
    // ledger request/grant this window's own portable decision trail belongs to
    // (`guard-authority-ledger-intake.mjs`'s `requestDecisionId`/`grantDecisionId` are
    // both derived from this digest) WITHOUT re-reading window.json directly or
    // duplicating this function's own validation. Read-only, additive: no change to
    // what is stored, verified, or how install/close narrow or arm capability.
    intentSha256: record.intent.sha256,
  };
  if (!active) {
    return { status: "expired", ...shared, expiresAtMs: Number.isFinite(effectiveExpiresAtMs) ? effectiveExpiresAtMs : null };
  }
  return { status: "active", ...shared, expiresAtMs: effectiveExpiresAtMs, remainingMs: effectiveExpiresAtMs - nowMs };
}

/** Convenience wrapper. Callers refusing a `NEVER_LIFTABLE_KERNEL_PATHS` path never call this at all. */
export function windowCoversRule({ rootDir, ruleId, nowMs = Date.now(), spawn = spawnSync } = {}) {
  const window = currentGuardMaintenanceWindow({ rootDir, nowMs, spawn });
  // F3 defense in depth: `isLiftableRuleId` is re-checked here too, even though
  // currentGuardMaintenanceWindow already refuses a record naming a non-liftable id --
  // never report `covered: true` for GS-1..GS-5/GS-7 or an unknown id through this path.
  const covered = window.status === "active" && isLiftableRuleId(ruleId) && window.scopeRuleIds.includes(ruleId);
  return { covered, window };
}

// ---------------------------------------------------------------------------------
// What a signing command may show the human (CEREMONY-1 defect A, ADR-0061 Decision 4)
// ---------------------------------------------------------------------------------

/**
 * The stated maximum of the disclosure. A summary that can grow without limit is a new
 * place to hide text a human will not read, so every dimension is capped and every cap
 * is enforced on the way out (not merely intended): at most this many lines, each at
 * most this many characters, with the reason and the scope list capped separately and
 * their truncation stated in the line itself.
 */
export const GMW_SUMMARY_MAX_LINES = 8;
export const GMW_SUMMARY_MAX_LINE_CHARS = 240;
export const GMW_SUMMARY_MAX_REASON_CHARS = 160;
export const GMW_SUMMARY_MAX_SCOPE_IDS = 8;

/**
 * Renders one recorded value for a terminal prompt: control characters (newlines
 * included) collapse to spaces, so a recorded string can never add, indent or forge a
 * line of the confirmation; length is capped and the cut is marked.
 */
function displayText(value, limit) {
  const flat = (typeof value === "string" ? value : "").replace(/\p{C}/gu, " ").replace(/\s+/gu, " ").trim();
  return flat.length <= limit
    ? { text: flat, truncated: false, length: flat.length }
    : { text: `${flat.slice(0, limit)}...`, truncated: true, length: flat.length };
}

function displayTimestamp(expiresAtMs) {
  try {
    const iso = new Date(expiresAtMs).toISOString();
    return typeof iso === "string" ? iso : String(expiresAtMs);
  } catch { return String(expiresAtMs); }
}

function clipLines(lines) {
  return lines.slice(0, GMW_SUMMARY_MAX_LINES).map((line) => {
    const flat = String(line).replace(/\p{C}/gu, " ");
    return flat.length <= GMW_SUMMARY_MAX_LINE_CHARS ? flat : `${flat.slice(0, GMW_SUMMARY_MAX_LINE_CHARS - 3)}...`;
  });
}

function unresolvedRequest(code) {
  return { resolved: false, code, lines: [] };
}

/**
 * Resolves the guard-maintenance-window request recorded in this repository for
 * `intentSha256` and renders a bounded, purely-read summary of it.
 *
 * Two properties are the point of this function:
 *
 * 1. **It never fabricates.** Every displayed value is read from the recorded request.
 *    When no record resolves, the caller gets `{ resolved: false, lines: [] }` and must
 *    say exactly that — the honest "no description available" text stays, only the
 *    ignorance goes away.
 * 2. **It never becomes authority.** The summary is shown only when the record
 *    re-derives to exactly the digest about to be signed, through the same
 *    subject/intent derivation `installGuardMaintenanceWindow` performs. Edit any
 *    displayed field and the record stops re-deriving, so it stops being displayed —
 *    it does not start displaying a lie. The signature still covers the digest and
 *    nothing else; this function has no way to change what is signed.
 */
export function describeGuardMaintenanceWindowRequest({ rootDir, intentSha256, spawn = spawnSync } = {}) {
  try {
    if (!SHA256.test(intentSha256 ?? "")) return unresolvedRequest("GMW-RECORD-DIGEST-INVALID");
    let repo;
    try { repo = topology(rootDir, spawn); } catch { return unresolvedRequest("GMW-RECORD-REPOSITORY-UNAVAILABLE"); }
    const paths = storagePaths(repo.common, { create: false });
    const stored = readStoredRequest(paths.request);
    if (stored === null) return unresolvedRequest("GMW-RECORD-ABSENT");
    if (stored.intent.sha256 !== intentSha256) return unresolvedRequest("GMW-RECORD-DIGEST-MISMATCH");

    const subjectSha256 = sha(stored.subject);
    if (subjectSha256 !== stored.intent.value?.subjectSha256) return unresolvedRequest("GMW-RECORD-INCONSISTENT");
    let rebuilt;
    try { rebuilt = rebuildGuardLiftIntent(stored.intent.value, subjectSha256); } catch { return unresolvedRequest("GMW-RECORD-INCONSISTENT"); }
    if (rebuilt.sha256 !== intentSha256) return unresolvedRequest("GMW-RECORD-INCONSISTENT");

    const value = stored.intent.value ?? {};
    const reason = displayText(stored.subject.reason, GMW_SUMMARY_MAX_REASON_CHARS);
    const scopeTotal = stored.subject.scopeRuleIds.length;
    const scopeRuleIds = stored.subject.scopeRuleIds.slice(0, GMW_SUMMARY_MAX_SCOPE_IDS).map((id) => displayText(id, 32).text);
    const scopeNote = scopeTotal > scopeRuleIds.length ? ` [showing ${scopeRuleIds.length} of ${scopeTotal}]` : "";
    const reasonNote = reason.truncated ? ` [truncated to ${GMW_SUMMARY_MAX_REASON_CHARS} of ${reason.length} characters]` : "";
    const expiresAt = displayTimestamp(stored.subject.expiresAtMs);
    const candidate = value.candidate ?? {};

    return {
      resolved: true,
      code: "GMW-RECORD-RESOLVED",
      schema: stored.schema,
      kind: displayText(value.kind, 32).text,
      featureId: displayText(value.featureId, 64).text,
      scopeRuleIds,
      scopeTotal,
      reason: reason.text,
      reasonTruncated: reason.truncated,
      expiresAtMs: stored.subject.expiresAtMs,
      expiresAt,
      candidate: { commit: displayText(candidate.commit, 64).text, tree: displayText(candidate.tree, 64).text },
      lines: clipLines([
        `recorded request: ${displayText(stored.schema, 64).text} (kind ${displayText(value.kind, 32).text}, feature ${displayText(value.featureId, 64).text})`,
        `guard rules this lifts: ${scopeRuleIds.join(", ")}${scopeNote}`,
        `reason recorded with the request: "${reason.text}"${reasonNote}`,
        `window expires at (signed, absolute): ${expiresAt}`,
        `candidate commit: ${displayText(candidate.commit, 64).text}`,
        `candidate tree: ${displayText(candidate.tree, 64).text}`,
        "note: a commit landing after this point, before install, invalidates this signature unless it stays entirely within this window's own already-signed scope",
      ]),
    };
  } catch { return unresolvedRequest("GMW-RECORD-UNREADABLE"); }
}

/** Agent-safe, unauthenticated: closing only narrows capability. No-op if absent. */
export function closeGuardMaintenanceWindow({ rootDir, spawn = spawnSync } = {}) {
  let repo;
  try { repo = topology(rootDir, spawn); } catch { return { status: "absent" }; }
  const paths = storagePaths(repo.common);
  if (!existsSync(paths.window)) return { status: "absent" };
  try { unlinkSync(paths.window); } catch {}
  return { status: "closed" };
}

/** Exposed only for tests that need real fixtures without re-deriving the same primitives (mirrors human-guard-override.mjs's own `humanGuardOverrideInternals`). */
export const guardMaintenanceWindowInternals = {
  canonical,
  sha,
  topology,
  physicalRoot,
  storagePaths,
  pluginTreeSha256,
  repoPathIdentity,
  repoFingerprint,
  repoFingerprintLegacy,
  repoFingerprintMatches,
  validAuthorshipMode,
  validStage0Selfcheck,
  stage0Qualifies,
  validStage0Declaration,
  validStoredStage0Declaration,
};
