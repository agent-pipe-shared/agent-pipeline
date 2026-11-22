// SPDX-License-Identifier: SUL-1.0
// Guard module "session-cleanup-recovery-support-2" (layer 1), split out of session-cleanup-recovery.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { readOnboardingSessionCleanupBinding, previewOnboardingSessionCleanupRelease } from "./onboarding-continuity.mjs";
import { inspectSessionRetirement, inspectExternallyArchivedSession, inspectSessionClosure, listActiveSessionDescriptors, loadSessionDescriptor, archiveOrphanSessionDescriptor, inspectOrphanArchiveEligibility } from "./worktree-lifecycle.mjs";
import { digest, recoveryBinding, releaseArchivedOrphanBinding } from "./session-cleanup-lost-binding.mjs";
import { DEFAULT_SCRIPT, ORPHAN_ARCHIVE_APPLY_SCHEMA, ORPHAN_ARCHIVE_PLAN_SCHEMA, SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA, SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA, SHA256, descriptorRecoveryBinding, fail, observeWriterIdentity } from "./session-cleanup-recovery-support-1.mjs";

function readyRecoveryPlan(partial, scriptPath) {
  const planSha256 = digest(recoveryBinding(partial));
  const status = partial.recovery === "bind-orphan"
    ? "rebound"
    : new Set([
      "retire-orphans",
      "retire-externally-archived-orphans",
      "retire-mixed-orphans",
    ]).has(partial.recovery)
      ? "retired"
      : "recovered";
  const applyAction = {
    kind: "command",
    executable: "node",
    argv: [
      scriptPath,
      "apply-recovery",
      "--repo",
      partial.root,
      "--plan-sha256",
      planSha256,
      "--activate",
    ],
    mutation: true,
    // Auto-executed per the PO's explicit 2026-08-18 decision (backlog item
    // pipeline.self-healing-local-cleanup-recovery): ALL SIX typed recovery
    // kinds this function backs (bind-orphan; retire-orphans /
    // retire-externally-archived-orphans / retire-mixed-orphans;
    // retire-orphans-release-lost-binding; release-lost-binding;
    // release-closed-feature; quarantine-private-receipt) share this one
    // applyAction construction site, so flipping this flag here covers all
    // of them at once. The safety net required in place of the removed gate
    // is `.bak` snapshotting every private file a recovery is about to
    // mutate -- see backupBeforeMutation/backupOnboardingPrivateState below,
    // called unconditionally before each underlying mutating call.
    requiresConfirmation: false,
    executionBoundary: "local-process",
    expected: {
      schema: SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA,
      statuses: [status],
    },
  };
  const plan = { ...partial, applyAction };
  return {
    ...plan,
    status: "ready",
    planSha256: digest(recoveryBinding(plan)),
  };
}

function externalRetirementBinding(entry) {
  return {
    sessionId: entry.sessionId,
    descriptorSha256: entry.descriptorSha256,
    ownerStatus: entry.ownerStatus,
    manifestSha256: entry.manifestSha256,
    resources: entry.resources,
  };
}

/**
 * A historical root may retain more than one orphan descriptor.  Some may
 * have been externally archived under the exceptional worktree procedure,
 * while other capability-only descriptors have no manifest and are normally
 * retirable.  Treat every descriptor independently: a missing worktree alone
 * never authorizes retirement, and a regular descriptor never inherits the
 * external-archive exception from a neighbour.
 */
function planExactOrphanRetirement({
  binding,
  activeDescriptors,
  orphanDescriptors,
  externalRetirements,
  scriptPath,
}) {
  const external = externalRetirements.filter((entry) => entry.status === "ready");
  const externallyArchivedIds = new Set(external.map((entry) => entry.sessionId));
  const eligible = orphanDescriptors.every((descriptor) => externallyArchivedIds.has(descriptor.sessionId)
    || descriptor.status === "retirable");
  if (!eligible) return null;
  const recovery = external.length === 0
    ? "retire-orphans"
    : external.length === activeDescriptors.length
      ? "retire-externally-archived-orphans"
      : "retire-mixed-orphans";
  return readyRecoveryPlan({
    schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
    root: binding.root,
    stateSha256: binding.stateSha256,
    revision: binding.revision,
    sessionCleanup: null,
    closure: recovery === "retire-externally-archived-orphans"
      ? "unbound-externally-archived-orphans"
      : recovery === "retire-mixed-orphans"
        ? "unbound-mixed-orphans"
        : "unbound-orphans",
    activeDescriptorCount: activeDescriptors.length,
    recovery,
    expectedBindingStatus: binding.status,
    orphanDescriptors: orphanDescriptors.map(descriptorRecoveryBinding),
    ...(external.length > 0 ? { externalRetirements: external.map(externalRetirementBinding) } : {}),
    applyAction: null,
  }, scriptPath);
}

/**
 * Plan only closed crash residues. A single validated unbound active
 * descriptor can be rebound. Multiple exact descriptors may be retired only
 * when each one either has no cleanup manifest and is independently
 * retirable, or carries the separate external-archive proof. A bound handle
 * whose private descriptor and closure receipt are both absent can be
 * released. Active bound descriptors still require ordinary cleanup and
 * closed ones release-binding.
 *
 * SUPERSEDED 2026-08-18 (PO decision, backlog item
 * pipeline.self-healing-local-cleanup-recovery): this comment used to call
 * the single-unbound-descriptor (bind-orphan) case above "a Human-only,
 * digest-bound recovery rather than an automatic cleanup." That no longer
 * controls. All six typed recovery kinds readyRecoveryPlan() produces --
 * including bind-orphan -- now carry requiresConfirmation: false and
 * auto-execute, deliberately wider than a prior design analysis's narrower
 * recommendation. The safety net required in its place is a `.bak` snapshot
 * of every private file about to be mutated, written unconditionally before
 * the mutating call (backupBeforeMutation / backupOnboardingPrivateState,
 * defined below). Only the untyped plan-human-recovery escape hatch --
 * reached when no typed plan exists at all -- remains a human decision.
 */
export function planSessionCleanupRecovery({
  rootDir,
  scriptPath = DEFAULT_SCRIPT,
  requesterOwnerNonce = null,
  requesterSessionId = null,
  deps = {},
} = {}) {
  // Latency: each active-descriptor listing spawns one private-path probe per
  // descriptor, and the base plan plus the archive offer both list. Memoize the
  // listing for the duration of THIS call only (per exact argument tuple; a
  // throw is memoized and re-thrown to each consumer).
  //
  // The default inspectors (retirement, external-archive, orphan-archive
  // eligibility, and the listing) each re-load every descriptor, and every load
  // runs a private-path probe. Hand them one call-scoped loader (same memo
  // discipline: exact argument tuple, a throw re-thrown identically). An
  // inspector the caller supplied is left untouched.
  const loadOnce = loadOnceMemo(deps.loadSessionDescriptorFn ?? loadSessionDescriptor);
  const withLoader = (fn) => (root, id, options = {}) => fn(root, id, {
    ...options,
    loadSessionDescriptorFn: loadOnce,
  });
  const effectiveDeps = {
    ...deps,
    listActiveSessionDescriptorsFn: memoizeListing(
      deps.listActiveSessionDescriptorsFn
        ?? ((root, options = {}) => listActiveSessionDescriptors(root, {
          ...options,
          loadSessionDescriptorFn: loadOnce,
          // PF-50: a runner hook identity anchor is not a cleanup session.
          excludeHookIdentity: true,
        })),
    ),
    inspectSessionRetirementFn: deps.inspectSessionRetirementFn
      ?? withLoader(inspectSessionRetirement),
    inspectExternallyArchivedSessionFn: deps.inspectExternallyArchivedSessionFn
      ?? withLoader(inspectExternallyArchivedSession),
    inspectOrphanArchiveEligibilityFn: deps.inspectOrphanArchiveEligibilityFn
      ?? withLoader(inspectOrphanArchiveEligibility),
  };
  const plan = planSessionCleanupRecoveryBase({ rootDir, scriptPath, deps: effectiveDeps });
  if (!ARCHIVE_OFFER_STATUSES.has(plan.status)) return plan;
  let offer = null;
  try {
    offer = planOrphanDescriptorArchive({
      rootDir,
      scriptPath,
      requesterOwnerNonce,
      requesterSessionId,
      deps: effectiveDeps,
    });
  } catch {
    offer = null;
  }
  if (offer === null || offer.candidates.length === 0) return plan;
  return { ...plan, archiveOrphan: { schema: offer.schema, candidates: offer.candidates } };
}

function loadOnceMemo(loadFn) {
  const results = new Map();
  return (startPath, sessionId, options = {}) => {
    // The loader seam itself is not part of the key (functions do not serialize).
    const key = JSON.stringify([startPath, sessionId, options]);
    let entry = results.get(key);
    if (entry === undefined) {
      try {
        entry = { ok: true, value: loadFn(startPath, sessionId, options) };
      } catch (error) {
        entry = { ok: false, error };
      }
      results.set(key, entry);
    }
    if (!entry.ok) throw entry.error;
    return entry.value;
  };
}

function memoizeListing(listFn) {
  const results = new Map();
  return (...args) => {
    const key = JSON.stringify(args);
    let entry = results.get(key);
    if (entry === undefined) {
      try {
        entry = { ok: true, value: listFn(...args) };
      } catch (error) {
        entry = { ok: false, error };
      }
      results.set(key, entry);
    }
    if (!entry.ok) throw entry.error;
    return entry.value;
  };
}

// RF2A (ALFRED-RF2A-20261004): the two states that used to be a dead end for an
// orphaned descriptor whose owner can never be observed (a V2 `ownerRuntime:
// null` is `unavailable`, a V1 descriptor `unobserved`). A ready typed plan
// keeps precedence and is never extended, so no planSha256 changes.
const ARCHIVE_OFFER_STATUSES = new Set(["cleanup-required", "orphan-recovery-unavailable"]);

function orphanArchiveAction(scriptPath, root, candidate) {
  return {
    kind: "command",
    executable: "node",
    argv: [
      scriptPath,
      "archive-orphan",
      "--repo",
      root,
      "--session-descriptor",
      candidate.sessionId,
      "--expected-descriptor-sha256",
      candidate.descriptorSha256,
      "--by",
      "<operator>",
      "--reason",
      "<reason>",
    ],
    mutation: true,
    requiresConfirmation: false,
    requiresInput: ["--by", "--reason"],
    executionBoundary: "local-process",
    expected: { schema: ORPHAN_ARCHIVE_APPLY_SCHEMA, statuses: ["archived", "already-archived"] },
  };
}

/**
 * Read-only: list every active descriptor that the zero-authority ARCHIVE tier
 * may clear without a signature (unobservable owner, no cleanup manifest, not
 * the requester's own session), with the digest the apply step is bound to.
 * Everything else is reported with the typed refusal code naming its route.
 */
export function planOrphanDescriptorArchive({
  rootDir,
  scriptPath = DEFAULT_SCRIPT,
  requesterOwnerNonce = null,
  requesterSessionId = null,
  deps = {},
} = {}) {
  const listDescriptors = deps.listActiveSessionDescriptorsFn ?? listActiveSessionDescriptors;
  const inspectEligibility = deps.inspectOrphanArchiveEligibilityFn ?? inspectOrphanArchiveEligibility;
  const readBinding = deps.readOnboardingSessionCleanupBindingFn ?? readOnboardingSessionCleanupBinding;
  let descriptors = [];
  let observationCode = null;
  try {
    descriptors = listDescriptors(rootDir);
  } catch (error) {
    observationCode = typeof error?.code === "string" ? error.code : "WT-SESSION-OBSERVATION";
  }
  let boundTuple = null;
  try {
    const binding = readBinding({ rootDir });
    if (binding?.status === "bound") boundTuple = binding.sessionCleanup;
  } catch {
    boundTuple = null;
  }
  const candidates = [];
  const refusals = [];
  for (const descriptor of descriptors) {
    let verdict;
    try {
      verdict = inspectEligibility(rootDir, descriptor.sessionId, {
        expectedDescriptorSha256: descriptor.descriptorSha256,
        requesterOwnerNonce,
        requesterSessionId,
      });
    } catch (error) {
      refusals.push({
        sessionId: descriptor.sessionId,
        descriptorSha256: descriptor.descriptorSha256,
        code: typeof error?.code === "string" ? error.code : "WT-ORPHAN-ARCHIVE-OBSERVATION",
      });
      continue;
    }
    if (verdict.status !== "eligible") {
      refusals.push({
        sessionId: descriptor.sessionId,
        descriptorSha256: descriptor.descriptorSha256,
        ownerStatus: verdict.ownerStatus,
        code: verdict.code,
      });
      continue;
    }
    const bindingState = boundTuple === null
      ? "unbound"
      : boundTuple.sessionId === descriptor.sessionId
        && boundTuple.descriptorSha256 === descriptor.descriptorSha256
        ? "bound-to-descriptor"
        : "bound-elsewhere";
    const candidate = {
      sessionId: descriptor.sessionId,
      descriptorSha256: descriptor.descriptorSha256,
      ownerStatus: verdict.ownerStatus,
      bindingState,
      resume: verdict.resume === true,
    };
    candidates.push({ ...candidate, action: orphanArchiveAction(scriptPath, rootDir, candidate) });
  }
  return {
    schema: ORPHAN_ARCHIVE_PLAN_SCHEMA,
    status: candidates.length === 0 ? "none-eligible" : "ready",
    root: rootDir,
    mutation: false,
    candidates,
    refusals,
    ...(observationCode === null ? {} : { observationCode }),
  };
}

/**
 * Archive one exact zero-authority orphan descriptor (never deleting it) and
 * release the cleanup binding to that exact descriptor, if there is one, under
 * the existing State CAS. Eligibility is re-proven by the archive writer at
 * apply time; a crash between the two steps is recoverable by the existing
 * lost-binding recovery and by re-running this action.
 */
export function applyOrphanDescriptorArchive({
  rootDir,
  sessionId,
  expectedDescriptorSha256,
  by,
  reason,
  requesterOwnerNonce = null,
  requesterSessionId = null,
  deps = {},
} = {}) {
  const readBinding = deps.readOnboardingSessionCleanupBindingFn ?? readOnboardingSessionCleanupBinding;
  const archive = deps.archiveOrphanSessionDescriptorFn ?? archiveOrphanSessionDescriptor;
  // Observe the binding BEFORE mutating so an unreadable State fails closed.
  readBinding({ rootDir });
  const archived = archive(rootDir, {
    sessionId,
    expectedDescriptorSha256,
    by,
    reason,
    requesterOwnerNonce,
    requesterSessionId,
  });
  const binding = readBinding({ rootDir });
  let bindingReleased = false;
  if (binding.status === "bound"
    && binding.sessionCleanup?.sessionId === sessionId
    && binding.sessionCleanup?.descriptorSha256 === expectedDescriptorSha256) {
    if (deps.releaseOnboardingSessionCleanupFn) {
      deps.releaseOnboardingSessionCleanupFn({ rootDir, expectedStateSha256: binding.stateSha256, expectedRevision: binding.revision, sessionCleanup: binding.sessionCleanup });
    } else releaseArchivedOrphanBinding({ rootDir, archived, deps });
    bindingReleased = true;
  }
  return {
    schema: ORPHAN_ARCHIVE_APPLY_SCHEMA,
    status: archived.status,
    sessionId: archived.sessionId,
    descriptorSha256: archived.descriptorSha256,
    ownerStatus: archived.ownerStatus,
    archivePath: archived.archivePath,
    bindingReleased,
    mutated: archived.mutated || bindingReleased,
  };
}

/**
 * D112: a descriptor LISTED a moment ago may be retired by its owner before an inspector loads it. The listing
 * already skips such a name; the inspectors' required load reports it as WT-SESSION-MISSING. That is a
 * descriptor that is already removed, not an observation failure: it leaves the result. Every other failure
 * (malformed, binding or digest mismatch) still throws, so a descriptor that is still present keeps its
 * fail-closed verdict. The result arrays are index-aligned over the descriptors that remain.
 */
function inspectListedDescriptors(root, listed, { inspectRetirement, inspectExternal = null }) {
  const skipIfRetired = (inspect) => {
    try {
      return inspect();
    } catch (error) {
      if (error?.code === "WT-SESSION-MISSING") return null;
      throw error;
    }
  };
  const options = (descriptor) => ({ expectedDescriptorSha256: descriptor.descriptorSha256 });
  const retirements = listed.map((descriptor) => skipIfRetired(
    () => inspectRetirement(root, descriptor.sessionId, options(descriptor)),
  ));
  const externals = listed.map((descriptor, index) => (retirements[index] === null || inspectExternal === null
    ? undefined
    : skipIfRetired(() => inspectExternal(root, descriptor.sessionId, options(descriptor)))));
  const kept = listed.map((_, index) => index)
    .filter((index) => retirements[index] !== null && externals[index] !== null);
  return {
    activeDescriptors: kept.map((index) => listed[index]),
    orphanDescriptors: kept.map((index) => retirements[index]),
    externalRetirements: kept.map((index) => externals[index]),
  };
}

function planSessionCleanupRecoveryBase({
  rootDir,
  scriptPath = DEFAULT_SCRIPT,
  deps = {},
} = {}) {
  const readBinding = deps.readOnboardingSessionCleanupBindingFn
    ?? readOnboardingSessionCleanupBinding;
  const inspectClosure = deps.inspectSessionClosureFn ?? inspectSessionClosure;
  const inspectRetirement = deps.inspectSessionRetirementFn
    ?? inspectSessionRetirement;
  const listDescriptors = deps.listActiveSessionDescriptorsFn
    ?? listActiveSessionDescriptors;
  const binding = readBinding({ rootDir });
  if (binding.status === "released") {
    return {
      schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
      status: "not-needed",
    };
  }
  if (binding.status === "closed-receipt-invalid") {
    const activeDescriptors = listDescriptors(binding.root);
    if (activeDescriptors.length !== 0 || !SHA256.test(binding.privateReceiptSha256 ?? "")) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "closed-recovery-unavailable",
      };
    }
    return readyRecoveryPlan({
      schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
      root: binding.root,
      stateSha256: binding.stateSha256,
      revision: binding.revision,
      sessionCleanup: null,
      closure: "private-receipt-invalid",
      activeDescriptorCount: 0,
      recovery: "quarantine-private-receipt",
      expectedBindingStatus: "closed-unbound",
      privateReceiptRecoverySha256: binding.privateReceiptSha256,
      applyAction: null,
    }, scriptPath);
  }
  if (binding.status === "orphan-bound") {
    return {
      schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
      status: "orphan-cleanup-required",
      nextAction: {
        kind: "command",
        executable: "node",
        argv: [
          scriptPath,
          "release-orphan-binding",
          "--repo",
          binding.root,
          "--by",
          "<operator>",
          "--reason",
          "release orphan session cleanup binding for discarded feature",
        ],
        mutation: true,
        requiresConfirmation: false,
        executionBoundary: "local-process",
        expected: { statuses: ["complete"] },
      },
    };
  }
  if (new Set(["closed-unbound", "design-unbound"]).has(binding.status)) {
    const activeDescriptors = listDescriptors(binding.root);
    if (activeDescriptors.length === 0) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "not-needed",
      };
    }
    const inspected = inspectListedDescriptors(binding.root, activeDescriptors, {
      inspectRetirement,
      inspectExternal: deps.inspectExternallyArchivedSessionFn ?? inspectExternallyArchivedSession,
    });
    if (inspected.activeDescriptors.length === 0) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "not-needed",
      };
    }
    const { orphanDescriptors, externalRetirements } = inspected;
    const remainingDescriptors = inspected.activeDescriptors;
    const plan = planExactOrphanRetirement({
      binding,
      activeDescriptors: remainingDescriptors,
      orphanDescriptors,
      externalRetirements,
      scriptPath,
    });
    if (plan !== null) return plan;
    if (orphanDescriptors.some((descriptor) => descriptor.status !== "retirable")) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "orphan-recovery-unavailable",
        activeDescriptorCount: remainingDescriptors.length,
      };
    }
    fail("WT-SESSION-RECOVERY-PLAN", "orphan retirement proof was not constructible");
  }
  if (binding.status === "closed-bound") {
    const closure = inspectClosure(binding.root, binding.sessionCleanup.sessionId, {
      expectedDescriptorSha256: binding.sessionCleanup.descriptorSha256,
    });
    if (closure.status === "active") {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "cleanup-required",
        nextAction: {
          kind: "command",
          executable: "node",
          argv: [
            scriptPath,
            "cleanup",
            "--repo",
            binding.root,
            "--session-descriptor",
            binding.sessionCleanup.sessionId,
            "--expected-descriptor-sha256",
            binding.sessionCleanup.descriptorSha256,
          ],
          mutation: true,
          requiresConfirmation: false,
          executionBoundary: "local-process",
          expected: { statuses: ["complete"] },
        },
      };
    }
    if (closure.status !== "closed" || !SHA256.test(closure.receiptSha256 ?? "")) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "closed-recovery-unavailable",
      };
    }
    const privateCoordinatorRelease = binding.releaseProof === undefined;
    if (privateCoordinatorRelease && !SHA256.test(binding.coordinatorCloseSha256 ?? "")) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "closed-recovery-unavailable",
      };
    }
    const partial = {
      schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
      root: binding.root,
      stateSha256: binding.stateSha256,
      revision: binding.revision,
      // A neutral closed-state release is authenticated again under the State
      // lock from private storage.  Do not leak its session tuple into the
      // portable recovery plan.
      sessionCleanup: privateCoordinatorRelease ? null : binding.sessionCleanup,
      closure,
      activeDescriptorCount: 0,
      recovery: "release-closed-feature",
      releaseProof: binding.releaseProof ?? null,
      ...(privateCoordinatorRelease ? {
        coordinatorCloseSha256: binding.coordinatorCloseSha256,
        expectedBindingStatus: "closed-unbound",
      } : { expectedBindingStatus: "released" }),
      applyAction: null,
    };
    const preliminary = readyRecoveryPlan(partial, scriptPath);
    const privateReceiptNeedsRecovery = privateCoordinatorRelease
      && binding.privateReceiptStatus !== undefined
      && (binding.privateReceiptStatus !== "valid"
        || binding.releasePlanSha256 !== preliminary.planSha256);
    if (!privateReceiptNeedsRecovery) return preliminary;
    if (!SHA256.test(binding.privateReceiptSha256 ?? "")) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "closed-recovery-unavailable",
      };
    }
    return readyRecoveryPlan({
      ...partial,
      privateReceiptRecoverySha256: binding.privateReceiptSha256,
    }, scriptPath);
  }
  if (binding.status === "unbound") {
    const listedDescriptors = listDescriptors(binding.root);
    if (listedDescriptors.length === 0) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "not-needed",
      };
    }
    const {
      activeDescriptors,
      orphanDescriptors,
      externalRetirements,
    } = inspectListedDescriptors(binding.root, listedDescriptors, {
      inspectRetirement,
      inspectExternal: deps.inspectExternallyArchivedSessionFn ?? inspectExternallyArchivedSession,
    });
    if (activeDescriptors.length === 0) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "not-needed",
      };
    }
    if (activeDescriptors.length > 1 || externalRetirements.some((entry) => entry.status === "ready")) {
      const plan = planExactOrphanRetirement({
        binding,
        activeDescriptors,
        orphanDescriptors,
        externalRetirements,
        scriptPath,
      });
      if (plan !== null) return plan;
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "orphan-recovery-unavailable",
        activeDescriptorCount: activeDescriptors.length,
      };
    }
    if (activeDescriptors.length !== 1) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "orphan-recovery-unavailable",
        activeDescriptorCount: activeDescriptors.length,
      };
    }
    return readyRecoveryPlan({
      schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
      root: binding.root,
      stateSha256: binding.stateSha256,
      revision: binding.revision,
      sessionCleanup: activeDescriptors[0],
      closure: "active",
      activeDescriptorCount: 1,
      recovery: "bind-orphan",
      applyAction: null,
    }, scriptPath);
  }
  if (binding.status !== "bound") {
    fail("WT-SESSION-RECOVERY-BINDING", "cleanup recovery binding status is invalid");
  }
  const closure = inspectClosure(binding.root, binding.sessionCleanup.sessionId, {
    expectedDescriptorSha256: binding.sessionCleanup.descriptorSha256,
  });
  if (closure.status === "active") {
    return {
      schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
      status: "cleanup-required",
    };
  }
  if (closure.status === "closed") {
    return {
      schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
      status: "release-ready",
      nextAction: {
        kind: "command",
        executable: "node",
        argv: [scriptPath, "release-binding", "--repo", binding.root],
        mutation: true,
        requiresConfirmation: false,
        executionBoundary: "local-process",
        expected: { codes: ["WT-SESSION-BINDING-RELEASED"] },
      },
    };
  }
  const inspectedBound = inspectListedDescriptors(binding.root, listDescriptors(binding.root), { inspectRetirement });
  const activeDescriptors = inspectedBound.activeDescriptors;
  if (activeDescriptors.length !== 0) {
    const orphanDescriptors = inspectedBound.orphanDescriptors
      .sort((left, right) => left.sessionId.localeCompare(right.sessionId));
    if (orphanDescriptors.some((descriptor) => descriptor.status !== "retirable")) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "orphan-recovery-unavailable",
        activeDescriptorCount: activeDescriptors.length,
      };
    }
    const writerIdentity = observeWriterIdentity(scriptPath, deps);
    if (writerIdentity === null) {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "orphan-recovery-unavailable",
        activeDescriptorCount: activeDescriptors.length,
      };
    }
    let postimage;
    try {
      const preview = deps.previewOnboardingSessionCleanupReleaseFn
        ?? previewOnboardingSessionCleanupRelease;
      postimage = preview({
        rootDir: binding.root,
        expectedStateSha256: binding.stateSha256,
        expectedRevision: binding.revision,
        sessionCleanup: binding.sessionCleanup,
      });
      if (postimage.status !== "previewed"
        || !new Set([binding.revision, binding.revision + 1]).has(postimage.revision)
        || !SHA256.test(postimage.stateSha256 ?? "")) {
        throw new Error("invalid cleanup release preview");
      }
    } catch {
      return {
        schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
        status: "orphan-recovery-unavailable",
        activeDescriptorCount: activeDescriptors.length,
      };
    }
    return readyRecoveryPlan({
      schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
      root: binding.root,
      stateSha256: binding.stateSha256,
      revision: binding.revision,
      sessionCleanup: binding.sessionCleanup,
      closure: "unknown",
      activeDescriptorCount: activeDescriptors.length,
      recovery: "retire-orphans-release-lost-binding",
      expectedBindingStatus: "bound",
      expectedPostStateSha256: postimage.stateSha256,
      expectedPostRevision: postimage.revision,
      writerIdentity,
      orphanDescriptors: orphanDescriptors.map((descriptor) => ({
        sessionId: descriptor.sessionId,
        descriptorSha256: descriptor.descriptorSha256,
        ownerStatus: descriptor.ownerStatus,
      })),
      applyAction: null,
    }, scriptPath);
  }
  const partial = {
    schema: SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA,
    root: binding.root,
    stateSha256: binding.stateSha256,
    revision: binding.revision,
    sessionCleanup: binding.sessionCleanup,
    closure: "unknown",
    activeDescriptorCount: 0,
    recovery: "release-lost-binding",
    applyAction: null,
  };
  return readyRecoveryPlan(partial, scriptPath);
}

// ---------------------------------------------------------------------------
// In-repository scratch descriptor binding (backlog item
// 2026-08-07-session-scratchpad-is-unwritable-under-the-cross-repo-guard.md,
// Candidate 2). A scratch directory is the SAME lifecycle problem the
// composite recovery machinery above solves for worktrees -- "does this
// claimed resource still belong to a live session, and can it be reclaimed
// safely when it does not" -- with a simpler target: one plain directory
// under the project's own `scratch/` (inside the guard's project-root
// containment boundary, so no guard exception is needed). This comment used to
// assert the directory was "already gitignored"; it was not, in any consumer
// project, until onboarding began seeding a `.gitignore` on 2026-08-09 -- and it
// still is not in a project that already owns one, which onboarding does not
// touch. Cleanup does not depend on the ignore rule, so the correction is to the
// claim, not to the mechanism. This is deliberately NOT routed through
// worktree-lifecycle.mjs's
// typed registerTemporaryIntent/finalizeTemporaryResource/cleanupSession
// resource system: that system's allowedRootFor() hard-binds every
// "scratch-file"/"scratch-directory" resource to the OS temp root
// (tmpdir()), which is exactly the host-temp placement this backlog item
// exists to move away from, and widening that binding touches
// worktree-lifecycle.mjs, outside this change's file scope. Instead this
// reuses THIS file's own already-proven primitives -- securePrivateDirectory/
// safePrivateFile/writeAtomicPrivate for crash-safe private state, and the
// same pid+processIdentity liveness check acquireCompositeLock already uses
// for stale-lock detection -- rather than inventing an unrelated second
// cleanup mechanism.
export const SCRATCH_DESCRIPTOR_SCHEMA = "pipeline.scratch-descriptor.v1";

export const SAFE_SCRATCH_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/u;
