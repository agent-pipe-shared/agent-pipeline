// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-c34-3" (layer 2), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { hasCodexHostControlLayout, hasCodexRuntimeControlMount, observeCodexHostRepositoryInitAdmission } from "./codex-host-layout.mjs";
import { isSessionCapabilityFailurePhase } from "./codex-onboarding-capabilities.mjs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { inspectRunnerProfileMigrationV3 } from "./runner-profile-migration-v3.mjs";
import { CodexOnboardingRuntimeError } from "./codex-onboarding-runtime.mjs";
import { validateV3BootstrapAuthority } from "./v3-bootstrap-authority-core.mjs";
import { applySessionCleanupRecovery, ORPHAN_ARCHIVE_PLAN_SCHEMA, planOrphanDescriptorArchive, planSessionCleanupRecovery, SessionCleanupRecoveryError } from "./session-cleanup-recovery.mjs";
import { classifyActiveSessionDescriptors } from "./worktree-lifecycle.mjs";
import { LEGACY_STATE, LEGACY_STATE_BLANK_REPAIR_COMMAND } from "./project-authority-read.mjs";
import { ONBOARDING_SCRIPT, SCHEMA, SOURCE, commandAction, deps, diagnostic, lifecycleArgv, lifecycleDiagnostic, safePath, safeRoot } from "./project-onboarding-v3-core.mjs";
import { LEGACY_SCHEMA, SESSION_CLEANUP_SCRIPT, hasOwnRuntime, projectAuthorityPaths, requireRunner, rootEntries } from "./project-onboarding-v3-c34-1.mjs";
import { CLEANUP_RECOVERY_DEFERRED_MESSAGE, isAdoptableUnmanagedRoot, isHostControlLayout, isUnbornEmptyGit, runnerPermissionsReadback } from "./project-onboarding-v3-c34-2.mjs";

export function gitCapability(fs, root) {
  const observation = fs.spawnSync("git", ["--version"], { cwd: root, encoding: "utf8" });
  if (!isSuccessfulSpawn(observation)) return { ok: false, reason: "git --version failed" };
  const match = String(observation.stdout ?? "").match(/git version (\d+)\.(\d+)(?:\.(\d+))?/u);
  if (!match) return { ok: false, reason: "Git version is not recognizable" };
  const major = Number(match[1]); const minor = Number(match[2]);
  if (major < 2 || (major === 2 && minor < 28)) return { ok: false, reason: "Git 2.28 or newer is required for --initial-branch" };
  return { ok: true, version: match[0] };
}

export function legacyInspection(rootDir, fs) {
  let root;
  try { root = safeRoot(rootDir, fs); } catch (error) { return { schema: LEGACY_SCHEMA, status: "unsafe", diagnostics: [diagnostic("$.root", "unsafe_root", error.message, "supply a real non-symlink directory")] }; }
  let entries;
  try { entries = rootEntries(root, fs); } catch (error) { return { schema: LEGACY_SCHEMA, status: "unsafe", root, diagnostics: [diagnostic("$.root", "root_unreadable", error.message, "repair root access before onboarding")] }; }
  const link = entries.find((entry) => entry.symlink);
  if (link) return { schema: LEGACY_SCHEMA, status: "unsafe", root, diagnostics: [diagnostic(`$.entries.${link.name}`, "symlink_entry", "fresh onboarding rejects symbolic links", "use a real empty directory")], entries: entries.map((entry) => entry.name) };
  if (entries.length === 0 || isUnbornEmptyGit(root, entries, fs)) return { schema: LEGACY_SCHEMA, status: "fresh", root, diagnostics: [], entries: entries.map((entry) => entry.name) };
  if (isHostControlLayout(root, entries, fs)) {
    return {
      schema: LEGACY_SCHEMA,
      status: "fresh-host-managed",
      root,
      diagnostics: [diagnostic(
        "$.entries",
        "host_managed_fresh_root",
        "Codex owns the empty, non-writable .git and .codex control paths (plus .agents when present); onboarding will create only portable project authority outside them",
        "review the host-managed plan and activate it; do not remove, overwrite, chmod, or relocate the reserved paths",
      )],
      entries: entries.map((entry) => entry.name),
    };
  }
  const sourcePath = safePath(root, SOURCE, fs);
  if (fs.existsSync(sourcePath)) {
    const migrated = inspectRunnerProfileMigrationV3({ rootDir: root, deps: fs });
    if (migrated.status === "ready" && ["v0", "v1", "v2"].includes(migrated.sourceKind)) {
      return { schema: LEGACY_SCHEMA, status: "migration-required", root, sourceKind: migrated.sourceKind, diagnostics: [diagnostic("$.source", "legacy_source", "the root has a legacy pipeline authority", "use runner-profile-migration-v3 inspect, plan, then apply --activate")], entries: entries.map((entry) => entry.name) };
    }
    if (migrated.status === "ready" && migrated.sourceKind === "v3-refresh") {
      return { schema: LEGACY_SCHEMA, status: "migration-required", root, sourceKind: migrated.sourceKind, diagnostics: [diagnostic("$.source", "stale_generated_projection", "the V3 source uses a recognized older generated registry projection", "review and apply the closed V3 registry refresh")], entries: entries.map((entry) => entry.name) };
    }
    if (migrated.status === "ready" && migrated.sourceKind === "v3") {
      const authority = validateV3BootstrapAuthority({ rootDir: root, deps: fs });
      if (["projection-current", "restart-required", "ready"].includes(authority.status)
        || authority.runtimeProjection === "noop") {
        return { schema: LEGACY_SCHEMA, status: "ready", root, diagnostics: [], entries: entries.map((entry) => entry.name) };
      }
    }
  }
  let runtimePresent;
  try { runtimePresent = hasOwnRuntime(root, fs); }
  catch (error) {
    return { schema: LEGACY_SCHEMA, status: "unsafe", root, diagnostics: [diagnostic("$.runtime", "unsafe_runtime_path", error.message, "remove symbolic links before onboarding")], entries: entries.map((entry) => entry.name) };
  }
  if (!runtimePresent && !fs.existsSync(sourcePath) && isAdoptableUnmanagedRoot(entries, root, fs)) {
    return {
      schema: LEGACY_SCHEMA,
      status: "existing-unmanaged",
      root,
      diagnostics: [diagnostic(
        "$.root",
        "adoption_required",
        "the root contains an existing project without Pipeline authority; only absent, conflict-free Pipeline targets may be added after explicit activation",
        "review the adoption plan and pass apply --activate; existing project files and Git history stay untouched",
      )],
      entries: entries.map((entry) => entry.name),
    };
  }
  const code = runtimePresent || fs.existsSync(sourcePath) ? "partial_v3_state" : "unrelated_entries";
  return { schema: LEGACY_SCHEMA, status: "partial", root, diagnostics: [diagnostic("$.root", code, "the root is not a brand-new empty project directory", "do not overwrite it; inspect or repair its existing authority explicitly")], entries: entries.map((entry) => entry.name) };
}

// The closed set of warning codes a ready result may carry. The ready gate (project-onboarding-ready-gate.mjs) must
// admit exactly this set; its test pins the equality. 2026-10-30, live in a consumer: the producer emitted
// `cleanup_recovery_deferred` on a ready result that the gate did not know, which locked every governed write.
export const READY_RESULT_WARNING_CODES = Object.freeze(["cleanup_recovery_deferred", "cleanup_residue_foreign", "legacy_state_empty_leftover"]);

export const CLEANUP_RECOVERY_DEFERRED_GUIDANCE = "nothing has to be repaired for dispatch";

// C75 AN: the closed texts of the empty-legacy-State advisory. The ready gate admits an entry only when it equals this builder's output.
export const LEGACY_STATE_EMPTY_LEFTOVER_GUIDANCE = "nothing has to be repaired for dispatch; the neutral State is the one in use";
export function legacyStateEmptyLeftoverMessage() {
  return `Advisory: ${LEGACY_STATE} is an empty leftover (harmless). Remove it with exactly: ${LEGACY_STATE_BLANK_REPAIR_COMMAND}`;
}
// `current` is the project-authority read; only its legacyStateLeftover marker (blank legacy State beside neutral authority) yields the warning.
export function legacyStateEmptyLeftoverWarning(current) {
  if (current?.legacyStateLeftover !== LEGACY_STATE) return null;
  return {
    path: LEGACY_STATE,
    code: "legacy_state_empty_leftover",
    message: legacyStateEmptyLeftoverMessage(),
    guidance: LEGACY_STATE_EMPTY_LEFTOVER_GUIDANCE,
    severity: "warning",
    repairCommand: LEGACY_STATE_BLANK_REPAIR_COMMAND,
  };
}

// The only way a warning reaches a ready result; a code outside READY_RESULT_WARNING_CODES is a producer defect.
export function pushReadyWarning(observation, warning) {
  if (!READY_RESULT_WARNING_CODES.includes(warning?.code)) {
    throw new Error(`ready-result warning code is not in READY_RESULT_WARNING_CODES: ${String(warning?.code)}`);
  }
  observation.warnings.push(warning);
}

export function emptyRuntime(status = "not-observed") {
  return { status, sourceSha256: null, targetsSha256: null, barrierSha256: null, readbackSha256: null };
}

const RUNTIME_FAILURES = Object.freeze({
  "runtime-executable-unavailable": {
    code: "runtime_executable_unavailable",
    message: "the trusted Codex runtime executable is unavailable",
    guidance: "install or expose the physical platform executable before retrying",
  },
  "runtime-executable-unsafe": {
    code: "runtime_executable_unsafe",
    message: "the discovered Codex runtime executable is unsafe",
    guidance: "remove linked or wrapper candidates and expose the physical platform executable",
  },
  "private-state-assurance-unavailable": {
    code: "private_state_assurance_unavailable",
    message: "private restart-state assurance is unavailable",
    guidance: "restore the platform owner/access inspector before retrying",
  },
  "private-state-object-unsafe": {
    code: "private_state_object_unsafe",
    message: "a private restart-state object is unsafe",
    guidance: "repair the owner-only physical private-state boundary before retrying",
  },
  "writer-lock-unavailable": {
    code: "writer_lock_unavailable",
    message: "the private restart-state writer lock is unavailable",
    guidance: "inspect the typed writer-lock state before retrying",
  },
});

export function runtimeFailureResult(base, error, {
  phase,
  code,
  message,
  guidance,
} = {}) {
  const typed = error instanceof CodexOnboardingRuntimeError ? RUNTIME_FAILURES[error.code] : null;
  const failurePhase = error instanceof CodexOnboardingRuntimeError ? error.phase : phase;
  const failure = typed ?? { code, message, guidance };
  return lifecycleResult({
    status: "runtime-readback-unavailable",
    root: base.root,
    runner: base.runner,
    intent: base.intent,
    repository: base.repository,
    runtime: emptyRuntime("readback-unavailable"),
    nextAction: null,
    diagnostics: [lifecycleDiagnostic(
      `$.runtime.${failurePhase}`,
      failure.code,
      failure.message,
      failure.guidance,
    )],
  });
}

export function emptyContinuity() { return { status: "unavailable", stateSha256: null, handoverSha256: null, historySha256: null }; }

export function emptyAppServer() { return { required: false, status: "not-requested", code: null }; }

function cleanupHumanRecoveryAction(root) {
  return {
    kind: "command",
    executable: "node",
    argv: [SESSION_CLEANUP_SCRIPT, "plan-human-recovery", "--repo", root],
    mutation: false,
    requiresConfirmation: false,
    expected: {
      schema: "pipeline.session-cleanup-human-recovery-plan.v1",
      statuses: ["decision-required"],
    },
  };
}

// RF2B (ALFRED-RF2B-20261004): the read-only typed plan that lists, per exact
// descriptor and digest, the zero-authority orphans the signature-free archive
// tier may clear.
function orphanArchivePlanAction(root) {
  return {
    kind: "command",
    executable: "node",
    argv: [SESSION_CLEANUP_SCRIPT, "plan-archive-orphan", "--repo", root],
    mutation: false,
    requiresConfirmation: false,
    expected: { schema: ORPHAN_ARCHIVE_PLAN_SCHEMA, statuses: ["ready"] },
  };
}

// RF2B: a retained cleanup binding whose descriptors are ALL foreign
// zero-authority orphans (unobservable owner, no manifest/resources/intents,
// not the requester's own) is a warning, not a lock. Anything else -- a
// descriptor with authority, the requester's own, an unreadable observation --
// yields null and keeps today's blocking behaviour. The requester's own
// capability is read only to REFUSE treating its own descriptor as foreign.
function foreignOrphanResidueWarning({ root, deps = {} }) {
  try {
    const planArchive = deps.planOrphanDescriptorArchive ?? planOrphanDescriptorArchive;
    const nonce = deps.requesterOwnerNonce ?? process.env.PIPELINE_SESSION_OWNER_NONCE ?? null;
    const offer = planArchive({
      rootDir: root,
      scriptPath: SESSION_CLEANUP_SCRIPT,
      requesterOwnerNonce: typeof nonce === "string" && nonce !== "" ? nonce : null,
    });
    if (offer?.status !== "ready"
      || !Array.isArray(offer.candidates) || offer.candidates.length === 0
      || !Array.isArray(offer.refusals) || offer.refusals.length !== 0
      || offer.observationCode !== undefined) return null;
    return {
      ...lifecycleDiagnostic(
        "$.authority.sessionCleanup",
        "cleanup_residue_foreign",
        "retained cleanup residue belongs to a foreign session and carries no authority",
        "archive it with the exact digest-bound archive-orphan action when convenient; it does not block this session",
      ),
      severity: "warning",
      nextAction: orphanArchivePlanAction(root),
      archiveActions: offer.candidates.map((candidate) => candidate.action),
    };
  } catch {
    return null;
  }
}

// ALFRED-RDY-20261005 (PO decision "Readiness root fix", 2026-10-05, superseding RF2B's "descriptors
// with resources keep blocking"): SESSION readiness depends only on the requesting session's own
// descriptor. A FOREIGN descriptor -- any producer, live or dead, with or without resources or a
// cleanup manifest, owner observable or not -- never makes the session `partial`; it is one typed
// `cleanup_residue_foreign` warning on the ready result, carrying the read-only plan-archive-orphan
// action plus one digest-bound archive-orphan action per descriptor the zero-authority tier may clear
// (an authority-bearing foreign descriptor has none: its own signed route stays the only way to clear it).
// The requester is identified by PIPELINE_SESSION_OWNER_NONCE (or `deps.requesterOwnerNonce`); with no
// nonce no descriptor is the requester's own, exactly as in RF2B. The requester's own descriptor, a mix
// containing it, and every unobservable case (any read failure) keep today's blocking result.
const FOREIGN_RESIDUE_DOWNGRADABLE_ACTIONS = new Set(["plan-human-recovery", "cleanup"]);

const FOREIGN_RESIDUE_KEPT_CODES = new Set(["cleanup_recovery_observation_unavailable"]);

// Exported only as the unit-test seam of the decision (real descriptors, no onboarding fixture).
export function foreignDescriptorResidueWarning({ root, deps = {} }) {
  try {
    const nonce = deps.requesterOwnerNonce ?? process.env.PIPELINE_SESSION_OWNER_NONCE ?? null;
    const requesterOwnerNonce = typeof nonce === "string" && nonce !== "" ? nonce : null;
    const classify = deps.classifyActiveSessionDescriptors ?? classifyActiveSessionDescriptors;
    const { own, foreign } = classify(root, { requesterOwnerNonce });
    if (!Array.isArray(own) || !Array.isArray(foreign) || own.length !== 0 || foreign.length === 0) return null;
    let archiveActions = [];
    try {
      const planArchive = deps.planOrphanDescriptorArchive ?? planOrphanDescriptorArchive;
      const offer = planArchive({ rootDir: root, scriptPath: SESSION_CLEANUP_SCRIPT, requesterOwnerNonce });
      if (Array.isArray(offer?.candidates) && offer.observationCode === undefined) {
        archiveActions = offer.candidates.map((candidate) => candidate.action);
      }
    } catch { archiveActions = []; }
    return {
      ...lifecycleDiagnostic(
        "$.authority.sessionCleanup",
        "cleanup_residue_foreign",
        "retained cleanup residue belongs to a foreign session and does not block this session",
        "inspect it with the read-only plan-archive-orphan action; archive a zero-authority orphan with its exact digest-bound archive-orphan action; an authority-bearing one is cleared only through its own signed route",
      ),
      severity: "warning",
      nextAction: orphanArchivePlanAction(root),
      archiveActions,
    };
  } catch {
    return null;
  }
}

// FLAP2 (readiness flap): listing the active session descriptors reads each one by name, so a
// concurrent session creating or retiring its own descriptor makes the read throw a transient
// typed/filesystem error for a moment (measured: malformed JSON mid-write, not-a-private-regular-
// file mid-rename, descriptor gone between readdir and load). The observation is therefore
// retried a bounded number of times -- 3 attempts, sleeping 50 ms then 100 ms -- before it is
// given up as unobservable. Only these codes are retried; any other error, and exhaustion, still
// reach the fail-closed catch below, so a persistently corrupt or unreadable descriptor blocks
// exactly as before and a failed observation is never read as authority.
const CLEANUP_RECOVERY_OBSERVATION_BACKOFF_MS = Object.freeze([50, 100]);

const CLEANUP_RECOVERY_TRANSIENT_CODES = new Set([
  "WT-SESSION-DESCRIPTOR",
  "WT-SESSION-MISSING",
  "EBUSY",
  "EPERM",
  "EACCES",
  "ENOENT",
  "EAGAIN",
]);

function sleepSyncDefault(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function observeCleanupRecoveryBounded(observe, deps) {
  const sleepSync = deps.sleepSync ?? sleepSyncDefault;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return observe();
    } catch (error) {
      if (attempt >= CLEANUP_RECOVERY_OBSERVATION_BACKOFF_MS.length
        || !CLEANUP_RECOVERY_TRANSIENT_CODES.has(error?.code)) throw error;
      sleepSync(CLEANUP_RECOVERY_OBSERVATION_BACKOFF_MS[attempt]);
    }
  }
}

export function partialCleanupRecoveryResult(args) {
  const { root, intent, observation = null, deps = {} } = args;
  const warningsBefore = observation?.warnings?.length ?? 0;
  const result = partialCleanupRecoveryResultCore(args);
  if (result === null && intent === "session" && observation !== null
    && observation.warnings.slice(warningsBefore).some((entry) => entry?.code === "cleanup_recovery_deferred")) {
    // D48 deferral (ee9416a25) answers "the requester's own binding is created later"; it must not hide a
    // FOREIGN zero-authority residue that ALFRED-RDY-20261005 (0b9af703a) reports as its own typed
    // cleanup_residue_foreign warning with the digest-bound archive actions. Both warnings are true,
    // both are admitted by the ready gate (READY_RESULT_WARNING_CODES), so both are carried.
    const foreign = foreignDescriptorResidueWarning({ root, deps });
    if (foreign !== null) pushReadyWarning(observation, foreign);
    return null;
  }
  if (result === null || intent !== "session" || observation === null) return result;
  // Only a descriptor-caused block (the typed human-recovery / cleanup actions) is downgraded; a
  // binding-hygiene action (release-binding, release-orphan-binding) or an unobservable cleanup state
  // stays exactly as it was.
  if (!FOREIGN_RESIDUE_DOWNGRADABLE_ACTIONS.has(result.nextAction?.argv?.[1])
    || FOREIGN_RESIDUE_KEPT_CODES.has(result.diagnostics?.[0]?.code)) return result;
  const warning = foreignDescriptorResidueWarning({ root, deps });
  if (warning === null) return result;
  pushReadyWarning(observation, warning);
  return null;
}

// Exported only as the unit-test seam of the bounded cleanup-recovery re-observation (injected
// plan/apply/sleep deps, no onboarding fixture); production callers go through
// partialCleanupRecoveryResult above.
export function partialCleanupRecoveryResultCore({
  root,
  runner,
  intent,
  repository,
  runtime = emptyRuntime(),
  deps = {},
  strict = false,
  observation = null,
}) {
  requireRunner(runner, "partialCleanupRecoveryResult");
  try {
    const planCleanupRecovery = deps.planSessionCleanupRecovery
      ?? planSessionCleanupRecovery;
    const recovery = observeCleanupRecoveryBounded(() => planCleanupRecovery({
      rootDir: root,
      scriptPath: SESSION_CLEANUP_SCRIPT,
    }), deps);
    // Per the PO's explicit 2026-08-18 decision (backlog item
    // pipeline.self-healing-local-cleanup-recovery), a "ready" typed recovery
    // plan is auto-applied here rather than surfaced as a PO selection
    // question -- readyRecoveryPlan()'s applyAction now carries
    // requiresConfirmation: false for all six typed recovery kinds. Only an
    // apply failure (the plan's own digest/readback proofs did not hold) or
    // the untyped plan-human-recovery path below still asks a human.
    if (recovery.status === "ready") {
      const applyCleanupRecovery = deps.applySessionCleanupRecovery
        ?? applySessionCleanupRecovery;
      try {
        applyCleanupRecovery({
          rootDir: root,
          expectedPlanSha256: recovery.planSha256,
          activate: true,
          scriptPath: SESSION_CLEANUP_SCRIPT,
        });
        return null;
      } catch (error) {
        // D48: the only thing missing is a session-power-controlled invocation, which a governed
        // dispatch does not need. Typed code + reason decide, never the message text.
        if (observation !== null
          && error?.code === "SDC-AUTHORITY-UNAVAILABLE"
          && error?.reason === "continuity-invocation-unbound") {
          pushReadyWarning(observation, {
            ...lifecycleDiagnostic(
              "$.authority.sessionCleanup",
              "cleanup_recovery_deferred",
              CLEANUP_RECOVERY_DEFERRED_MESSAGE,
              CLEANUP_RECOVERY_DEFERRED_GUIDANCE,
            ),
            severity: "warning",
          });
          return null;
        }
        const typed = error instanceof SessionCleanupRecoveryError;
        return lifecycleResult({
          status: "partial",
          root,
          runner,
          intent,
          repository,
          runtime,
          nextAction: cleanupHumanRecoveryAction(root),
          diagnostics: [lifecycleDiagnostic(
            "$.authority.sessionCleanup",
            typed ? error.code : "cleanup_recovery_apply_failed",
            typed
              ? error.message
              // PF-44: name the underlying failure instead of swallowing it.
              : `an automatic, digest-bound cleanup recovery attempt did not converge (${String(error?.code ?? error?.name ?? "error").replace(/[^A-Za-z0-9_.:-]+/gu, "").slice(0, 80) || "error"}: ${String(error?.message ?? "").replace(/[\u0000-\u001f\u007f]+/gu, " ").slice(0, 200)})`,
            "retain the state and request an explicit authority decision; do not guess, replace, or delete a descriptor",
          )],
        });
      }
    }
    // An orphan binding already has a bounded, CAS-backed release command.
    // Do not hide it behind the generic human-recovery planner: that forces a
    // PO into a no-op choice while the exact remediation is available.
    let nextAction = new Set(["cleanup-required", "release-ready", "orphan-cleanup-required"]).has(recovery.status)
      ? recovery.nextAction ?? null
      : null;
    if (intent === "session" && recovery.status === "cleanup-required") {
      // RF2B: monotone. The count of residues never decides (two used to lock
      // LESS than one); only whether every one of them is a foreign
      // zero-authority orphan does. That case is a typed warning carried on
      // the ready result; everything else blocks exactly as one residue did.
      // The warning applies only to the bare bound-and-active residue (the
      // plan carries no typed action of its own) and only when the caller can
      // carry it on its ready result: a closed-bound plan with its own typed
      // `cleanup` action, or a caller without an observation (the legacy
      // partial-authority paths), is never downgraded to a warning.
      const warning = nextAction === null && observation !== null
        ? foreignOrphanResidueWarning({ root, deps })
        : null;
      if (warning === null) {
        nextAction = cleanupHumanRecoveryAction(root);
      } else {
        pushReadyWarning(observation, warning);
      }
    }
    if (nextAction !== null) {
      return lifecycleResult({
        status: "partial",
        root,
        runner,
        intent,
        repository,
        runtime,
        nextAction,
        diagnostics: [lifecycleDiagnostic(
          "$.authority.sessionCleanup",
          "cleanup_recovery_required",
          "exact retained cleanup residue blocks authority completion",
          "apply only the descriptor- and digest-bound cleanup recovery action",
        )],
      });
    }
    if (new Set([
      "closed-recovery-unavailable",
      "orphan-cleanup-required",
      "orphan-recovery-unavailable",
    ]).has(recovery.status)) {
      return lifecycleResult({
        status: "partial",
        root,
        runner,
        intent,
        repository,
        runtime,
        nextAction: cleanupHumanRecoveryAction(root),
        diagnostics: [lifecycleDiagnostic(
          "$.authority.sessionCleanup",
          "cleanup_recovery_unavailable",
          "cleanup residue lacks sufficient exact recovery proof",
          "retain the state and request an explicit authority decision; do not guess, replace, or delete a descriptor",
        )],
      });
    }
  } catch (error) {
    if (strict) {
      return lifecycleResult({
        status: "partial",
        root,
        runner,
        intent,
        repository,
        runtime,
        nextAction: cleanupHumanRecoveryAction(root),
        diagnostics: [lifecycleDiagnostic(
          "$.authority.sessionCleanup",
          "cleanup_recovery_observation_unavailable",
          `cleanup recovery authority could not be observed safely (cause: ${error?.code ?? error?.cause?.code ?? error?.name ?? "unknown"})`,
          "repair private cleanup-state read access before retrying",
        )],
      });
    }
    // Other partial-authority states remain owned by their existing typed
    // source/manifest diagnostics. Never infer cleanup authority from failure.
  }
  return null;
}

export function runtimeTargetReadOnlyResult({ root, runner, intent, repository }) {
  requireRunner(runner, "runtimeTargetReadOnlyResult");
  return lifecycleResult({
    status: "runtime-target-read-only",
    root,
    runner,
    intent,
    repository,
    runtime: emptyRuntime("target-read-only"),
    nextAction: null,
    diagnostics: [lifecycleDiagnostic(
      "$.runtime",
      "runtime_target_read_only",
      "a selected Codex runtime target cannot support the required reversible transaction",
      "repair target or parent permissions before planning runtime changes",
    )],
  });
}

export function unavailableRepository(intent) {
  return {
    status: "unavailable",
    mode: "unknown",
    gitVersion: null,
    initializesGit: false,
    rootWritable: "not-observed",
    sessionCapability: ["onboarding", "bootstrap"].includes(intent) ? "not-required" : "not-observed",
    worktreeCapability: intent === "dispatch" ? "not-observed" : "not-required",
  };
}

const REPOSITORY_KEYS = [
  "status", "mode", "gitVersion", "initializesGit", "rootWritable", "sessionCapability", "worktreeCapability",
];

const SESSION_CAPABILITY_FAILURE_PHASE_KEY = "sessionCapabilityFailurePhase";

const REPOSITORY_STATUSES = new Set([
  "local-valid-writable", "local-uninitialized", "host-managed", "control-path-read-only", "control-path-invalid",
  "git-unavailable", "root-read-only", "session-capability-unavailable", "worktree-capability-unavailable", "unavailable",
]);

function validRepositoryComponent(value) {
  const phasePresent = value && typeof value === "object" && !Array.isArray(value)
    && Object.prototype.hasOwnProperty.call(value, SESSION_CAPABILITY_FAILURE_PHASE_KEY);
  const expectedKeys = phasePresent
    ? [...REPOSITORY_KEYS, SESSION_CAPABILITY_FAILURE_PHASE_KEY]
    : REPOSITORY_KEYS;
  return value && typeof value === "object" && !Array.isArray(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expectedKeys].sort())
    && REPOSITORY_STATUSES.has(value.status)
    && new Set(["local", "host-managed", "unknown"]).has(value.mode)
    && (value.gitVersion === null || (typeof value.gitVersion === "string" && value.gitVersion.length > 0))
    && typeof value.initializesGit === "boolean"
    && new Set(["passed", "failed", "not-observed"]).has(value.rootWritable)
    && new Set(["passed", "failed", "not-required", "not-observed"]).has(value.sessionCapability)
    && new Set(["passed", "failed", "not-required", "not-observed"]).has(value.worktreeCapability)
    && (!phasePresent || (value.status === "session-capability-unavailable"
      && value.sessionCapability === "failed"
      && isSessionCapabilityFailurePhase(value[SESSION_CAPABILITY_FAILURE_PHASE_KEY])));
}

export function observeRepositoryCapability(rootDir, fs, intent, willInitializeGit = false) {
  try {
    const observed = fs.observeCodexOnboardingCapabilities({
      rootDir,
      intent,
      willInitializeGit,
      deps: { spawnSync: fs.spawnSync },
    });
    return validRepositoryComponent(observed) ? observed : unavailableRepository(intent);
  } catch {
    return unavailableRepository(intent);
  }
}

export function persistedHostManagedLayout(root, fs) {
  try {
    const calibrationPath = projectAuthorityPaths(root, fs).calibration;
    const calibration = JSON.parse(fs.readFileSync(safePath(root, calibrationPath, fs), "utf8"));
    return calibration?.repositoryMode === "host-managed" && hasCodexHostControlLayout(root, {
      access: fs.accessSync, fsConstants: fs.constants, lstat: fs.lstatSync, readdir: fs.readdirSync,
    });
  } catch { return false; }
}

export function pluginManagedCodexRuntime(root, fs) {
  const reserved = hasCodexRuntimeControlMount(root, {
    access: fs.accessSync,
    fsConstants: fs.constants,
    lstat: fs.lstatSync,
    readdir: fs.readdirSync,
  });
  if (!reserved) return null;
  const admission = observeCodexHostRepositoryInitAdmission(root, {
    lstat: fs.lstatSync,
    readFile: fs.readFileSync,
    platform: fs.process?.platform,
  });
  if (admission.status === "valid") return "receipt-attested";
  return admission.status === "invalid" ? "receipt-invalid" : "reserved-unattested";
}

export function pluginManagedAdmissionDriftResult({ root, runner, intent, repository, sourceSha256 }) {
  requireRunner(runner, "pluginManagedAdmissionDriftResult");
  return lifecycleResult({
    status: "projection-drift",
    root,
    runner,
    intent,
    repository,
    runtime: {
      ...emptyRuntime("projection-drift"),
      sourceSha256: sourceSha256 ?? null,
    },
    nextAction: null,
    diagnostics: [lifecycleDiagnostic(
      "$.runtime",
      "projection_drift",
      "an existing Codex host-initialization receipt is invalid or no longer bound to the current authority",
      "repair the host-initialization receipt and control layout before retrying; do not repeat initialization",
    )],
  });
}

/**
 * NVA-W12-COPYSAFE: exported (previously module-private) so copy-safe-command.mjs
 * can quote the real argv values of a command that also carries an unresolved
 * placeholder (e.g. "<plan-sha256>") without re-implementing this quoting --
 * the placeholder text itself bypasses shellWord() entirely (see
 * copy-safe-command.mjs's placeholder()), this export only covers the REAL
 * values sitting alongside it in the same argv. Behavior is unchanged for
 * every existing caller of renderProjectOnboardingAction(), which still calls
 * this the same way it always has.
 */
export function shellWord(value) {
  if (typeof value !== "string" || value.includes("\0")) {
    throw new TypeError("command arguments must be NUL-free strings");
  }
  if (/^[A-Za-z0-9_@%+=:,./-]+$/u.test(value)) return value;
  if (/[\r\n]/u.test(value)) {
    const escaped = value
      .replaceAll("\\", "\\\\")
      .replaceAll("'", "\\'")
      .replaceAll("\r", "\\r")
      .replaceAll("\n", "\\n");
    return `$'${escaped}'`;
  }
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

/** Render an exact command/restart action as one copy-safe shell line. */
export function renderProjectOnboardingAction(action) {
  let executable;
  let argv;
  if (action?.kind === "command") {
    executable = action.executable;
    argv = action.argv;
  } else if (action?.kind === "restart-process") {
    executable = action.launch?.executable;
    argv = action.launch?.argv;
  } else {
    throw new TypeError("only command and restart-process actions are renderable");
  }
  if (typeof executable !== "string" || !Array.isArray(argv) || !argv.every((part) => typeof part === "string")) {
    throw new TypeError("action executable/argv is invalid");
  }
  return [executable, ...argv].map(shellWord).join(" ");
}

export const COPY_COMMAND_MAX_COLUMNS = 72;

export function singleQuoted(value, powershell = false) {
  return powershell
    ? `'${value.replaceAll("'", "''")}'`
    : `'${value.replaceAll("'", "'\"'\"'")}'`;
}

export function boundedAssignmentLines(name, value, renderer = "posix") {
  if (/[\r\n]/u.test(value)) throw new TypeError("copy command values cannot contain line breaks");
  const powershell = renderer === "powershell";
  const cmd = renderer === "cmd";
  if (!new Set(["posix", "powershell", "cmd"]).has(renderer)) {
    throw new TypeError("copy command renderer is invalid");
  }
  // cmd.exe expands %, ! and several metacharacters before executing SET.
  // Refuse rather than emit a seemingly copy-safe command for those roots.
  if (cmd && /[%!"^&|<>()]/u.test(value)) {
    throw new TypeError("cmd copy command value is unsafe");
  }
  const lines = [];
  let remaining = value;
  do {
    const prefix = cmd
      ? `set \"${name}=${lines.length === 0 ? "" : `%${name}%`}`
      : powershell
        ? `${name}${lines.length === 0 ? " = " : " += "}`
        : `${name}=${lines.length === 0 ? "" : `\${${name}}`}`;
    let length = remaining.length;
    while (length > 0
      && `${prefix}${cmd ? remaining.slice(0, length) : singleQuoted(remaining.slice(0, length), powershell)}${cmd ? "\"" : ""}`.length > COPY_COMMAND_MAX_COLUMNS) {
      length -= 1;
    }
    if (length === 0 && remaining.length > 0) throw new TypeError("copy command value cannot be bounded");
    // NVA-B-COPYSAFE (backlog/items/2026-08-31-copy-safe-renderer-wrap-point-
    // is-path-length-sensitive.md): the greedy column-fit loop above chunks
    // purely by character count, so a filesystem path or script filename
    // embedded in the opaque value can land astride a wrap boundary --
    // whether that happens depended only on the value's total length modulo
    // the per-line budget, i.e. on checkout path length, not on anything a
    // human did wrong. Prefer to back the cut off to the nearest preceding
    // DELIMITER -- a space (the boundary between two space-separated command
    // tokens) or a path separator ("/" or "\\", the boundary between two
    // path segments) -- so a command token, and separately the FILENAME
    // segment of a longer path that itself does not fit on one line, both
    // stay contiguous, greppable strings wherever a delimiter-aligned break
    // makes that possible. This can only shrink the chunk (never grow it
    // past the already-verified bound) and strictly reduces `length`, so
    // termination is unaffected. Only a single path segment WIDER than one
    // whole line (no delimiter anywhere in the reachable prefix) falls back
    // to the prior mid-token split, unavoidably: reconstruction still stays
    // byte-exact via plain concatenation either way (copy-safe-command.test.mjs
    // pins both the common case and this fallback).
    const isDelimiter = (ch) => ch === " " || ch === "/" || ch === "\\";
    if (length < remaining.length && !isDelimiter(remaining[length - 1]) && !isDelimiter(remaining[length])) {
      let delimiterIndex = -1;
      for (let index = length - 1; index >= 0; index -= 1) {
        if (isDelimiter(remaining[index])) { delimiterIndex = index; break; }
      }
      if (delimiterIndex !== -1) length = delimiterIndex + 1;
    }
    const chunk = remaining.slice(0, length);
    lines.push(`${prefix}${cmd ? chunk : singleQuoted(chunk, powershell)}${cmd ? "\"" : ""}`);
    remaining = remaining.slice(length);
  } while (remaining.length > 0);
  return lines;
}

export function continuityRepairPlanAction(root, runner, intent) {
  return commandAction(
    lifecycleArgv([ONBOARDING_SCRIPT, "plan-repair", "--root", root], runner, intent),
    false,
    false,
    SCHEMA,
    ["continuity-damaged"],
  );
}

export const INTAKE_GIT_AUTHOR_EMAIL_PLACEHOLDER = "<PO_INTAKE_GIT_AUTHOR_EMAIL>";

/**
 * The CLOSED set of statuses a V4 lifecycle observation may carry: `ready` plus every status that blocks (the controlling non-ready ones).
 * The producer owns it (analysis C7 / SM-5): the shared result builder below refuses any other status, and the ready gate imports the
 * non-ready part instead of mirroring it by hand. A static extraction of the literals was tried and fails (a status is computed at some
 * call sites), so the check sits at the one place every status passes through. Adding a status here is the whole change: the gate
 * derives its blocking list from it, so a new status can no longer reach the gate as an "invalid observation" by omission.
 */
export const PROJECT_ONBOARDING_LIFECYCLE_STATUSES = Object.freeze([
  "ready",
  "portable-seed-required",
  "runtime-initialization-required",
  "runtime-attestation-required",
  "restart-required",
  "kickoff-required",
  "host-repository-init-required",
  "enrollment-retirement-required",
  "enrollment-history-recovery-required",
  "enrollment-activation-required",
  "partial",
  "invalid",
  "unsafe",
  "migration-required",
  "adoption-required",
  "repository-mount-read-only",
  "repository-control-path-invalid",
  "git-capability-unavailable",
  "project-root-read-only",
  "repository-mode-unsupported",
  "session-capability-unavailable",
  "worktree-capability-unavailable",
  "runtime-target-read-only",
  "runtime-readback-unavailable",
  "projection-drift",
  "continuity-damaged",
  "repository-observation-unavailable",
  "continuity-observation-unavailable",
  "app-server-execution-denied",
  "app-server-not-running",
  "app-server-unavailable",
  "intake-required",
  "intake-design-questions-required",
  "bootstrap-binding-required",
]);

const LIFECYCLE_STATUS_SET = new Set(PROJECT_ONBOARDING_LIFECYCLE_STATUSES);

/** Returns `status` unchanged when it is in the closed list; throws otherwise, naming the repair. */
export function requireProjectOnboardingLifecycleStatus(status) {
  if (typeof status !== "string" || !LIFECYCLE_STATUS_SET.has(status)) {
    throw new Error(`project onboarding refused a status outside its closed lifecycle status list (${typeof status === "string" ? JSON.stringify(status) : typeof status}); add it to PROJECT_ONBOARDING_LIFECYCLE_STATUSES in plugins/pipeline-core/lib/project-onboarding-v3.mjs (the ready gate then blocks on it without any other change) and run node --test plugins/pipeline-core/lib/project-onboarding-ready-gate.test.mjs`);
  }
  return status;
}

export function lifecycleResult({
  status,
  root,
  runner,
  intent,
  repository,
  runtime,
  continuity = emptyContinuity(),
  appServer = emptyAppServer(),
  runnerPermissions = runnerPermissionsReadback({ runner, repository }),
  nextAction = null,
  diagnostics = [],
}) {
  // Deliberately no `requireRunner` guard here: this is a shared, low-level
  // result-shape builder. Some callers legitimately pass `runner: null` as an
  // explicit "no claim" sentinel for a root that cannot be resolved at all
  // (see `repositoryFailureResult` / the symlink-rejection branch of
  // `v4Inspection` below) -- a different thing from a caller that never
  // received an identity to thread through. Every caller that COULD silently
  // assume "codex" instead of threading its own runner is guarded at its own
  // boundary (`v4Inspection`, `readyLifecycleResult`,
  // `afterRuntimeLifecycleResult`, `runtimeTargetReadOnlyResult`,
  // `pluginManagedAdmissionDriftResult`, `partialCleanupRecoveryResult`, and
  // the exported entry points below), so by the time `runner` reaches here it
  // is already either a validated identity or a deliberate `null`.
  return {
    schema: SCHEMA,
    status: requireProjectOnboardingLifecycleStatus(status),
    root: root ?? null,
    runner,
    intent,
    repository,
    runtime,
    continuity,
    appServer,
    runnerPermissions,
    nextAction,
    diagnostics,
  };
}
