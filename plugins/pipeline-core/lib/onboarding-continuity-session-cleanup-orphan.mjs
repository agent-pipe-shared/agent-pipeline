// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-session-cleanup-orphan" (layer 2), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectSessionOwnerRuntime, listActiveSessionDescriptors, loadSessionDescriptor, inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { OrphanMemberStepError, runOrphanSessionAuthorityMemberStep } from "./session-authority-orphan-member-step.mjs";
import { KickoffError, SHA256_RE, acquireLock, authorityPaths, canonicalIsoTimestamp, canonicalSha256, continuityAuthorityRepository, defaultGitSpawn, fail, fsyncDirectory, isObject, releaseLock } from "./onboarding-continuity-support.mjs";
import { PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA, SESSION_CLEANUP_BIND_SCHEMA, SESSION_CLEANUP_ORPHAN_RELEASE_PLAN_SCHEMA, deletePrivateCleanupBinding, observeMachineState, observePrivateCleanupReleaseReceipt, privateReleaseReceiptCore, readPrivateCleanupBinding, writePrivateCleanupReleaseReceipt } from "./onboarding-continuity-session-cleanup-private.mjs";

/**
 * Release an orphan private session cleanup binding belonging to a discarded feature.
 * Writes an authenticated private release receipt before unlinking the binding.
 */
function backupPrivateFile(commonDir, label, filePath, deps = {}) {
  if (typeof deps.backupBeforeMutation === "function") {
    return deps.backupBeforeMutation(commonDir, deps, label, filePath);
  }
  let info;
  try {
    info = lstatSync(filePath);
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-BACKUP", "backup source is unsafe");
  }
  const bytes = readFileSync(filePath);
  const backupDir = join(commonDir, "agent-pipeline", "session-cleanup-recovery", "backups");
  mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  try { chmodSync(backupDir, 0o700); } catch {}
  const backupPath = join(backupDir, `${label}.bak`);
  const tempPath = `${backupPath}.tmp-${Date.now()}`;
  writeFileSync(tempPath, bytes, { mode: 0o600 });
  renameSync(tempPath, backupPath);
  fsyncDirectory(backupDir);
  return backupPath;
}

function sameOrphanReleaseReceipt(receipt, expected) {
  return receipt?.schema === PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA
    && canonicalSha256(privateReleaseReceiptCore(receipt)) === canonicalSha256(expected);
}

function observeOrphanReleaseDescriptor(root, privateBinding, deps) {
  const listDescriptors = deps.listActiveSessionDescriptorsFn
    ?? deps.listActiveSessionDescriptors
    ?? listActiveSessionDescriptors;
  const activeDescriptors = listDescriptors(root);
  const matchingDescriptors = activeDescriptors.filter(
    (entry) => entry.sessionId === privateBinding.sessionCleanup.sessionId,
  );
  const unrelatedDescriptors = activeDescriptors.filter(
    (entry) => entry.sessionId !== privateBinding.sessionCleanup.sessionId,
  );
  if (unrelatedDescriptors.length > 0 || matchingDescriptors.length > 1) {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE", "cannot release orphan cleanup binding while unrelated session descriptors are active");
  }
  if (matchingDescriptors.length === 0) return null;
  const matching = matchingDescriptors[0];
  if (matching.descriptorSha256 !== privateBinding.sessionCleanup.descriptorSha256) {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE", "session descriptor digest does not match the private cleanup binding");
  }
  const inspectOwner = deps.inspectSessionOwnerRuntimeFn
    ?? deps.inspectSessionOwnerRuntime
    ?? inspectSessionOwnerRuntime;
  const owner = inspectOwner(root, matching.sessionId, {
    expectedDescriptorSha256: matching.descriptorSha256,
  });
  if (!isObject(owner)
    || owner.schema !== "pipeline.session-owner-status.v1"
    || owner.sessionId !== matching.sessionId
    || owner.descriptorSha256 !== matching.descriptorSha256
    || !new Set(["live", "not-live", "reused", "unavailable", "unobserved"]).has(owner.status)) {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE", "session owner status readback is invalid");
  }
  if (owner.status !== "not-live") {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE", `cannot release orphan cleanup binding while its session descriptor is ${owner.status}`);
  }
  return {
    sessionId: matching.sessionId,
    descriptorSha256: matching.descriptorSha256,
  };
}

function orphanReleasePlanBinding(plan) {
  const { planSha256: _planSha256, ...binding } = plan;
  return binding;
}

/** Read-only exact plan for releasing one private binding after public discard. */
export function planOrphanSessionCleanupBindingRelease({
  rootDir,
  by,
  reason,
  featureId = null,
  expectedStateAfterSha256 = null,
  deps = {},
} = {}) {
  if (typeof by !== "string" || by.trim() === ""
    || typeof reason !== "string" || reason.trim() === ""
    || (featureId !== null && (typeof featureId !== "string" || featureId.length === 0))
    || (expectedStateAfterSha256 !== null && !SHA256_RE.test(expectedStateAfterSha256))) {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-REQUEST", "orphan cleanup release plan request is invalid");
  }
  const spawn = deps.spawn ?? defaultGitSpawn;
  const initial = observeMachineState(rootDir, spawn);
  const privateBinding = initial.privateBinding;
  // Legacy .claude state has no private cleanup binding model.  Do not probe a
  // private Git area that cannot exist there: this makes an honest legacy discard
  // needlessly impossible while modern neutral state remains fully fail-closed.
  const receiptObservation = initial.neutral
    ? observePrivateCleanupReleaseReceipt(initial.root, { spawn })
    : { status: "absent", receipt: null };
  const inferredFeatureId = featureId
    ?? privateBinding?.featureId
    ?? (receiptObservation.receipt?.schema === PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA
      ? receiptObservation.receipt.featureId
      : null);
  if (privateBinding !== null && privateBinding.featureId !== inferredFeatureId) {
    fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup binding names a different feature");
  }
  const discardedEntry = inferredFeatureId === null ? undefined : initial.state.discardedFeatures?.find(
    (entry) => entry.id === inferredFeatureId,
  );
  const activeTarget = inferredFeatureId !== null && initial.state.activeFeature?.id === inferredFeatureId;
  if (privateBinding !== null && !discardedEntry && !activeTarget) {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-NOT-DISCARDED", "orphan cleanup release targets neither the active transition feature nor a discarded feature");
  }
  if (activeTarget && expectedStateAfterSha256 === null) {
    // C66 T31: the digest is that of the State AFTER the discard, which does not exist until discard-feature writes it, and only
    // discard-feature computes it; a hand-supplied digest could not be checked. The route is therefore named, not a digest option.
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-POSTIMAGE", "active-feature release planning requires the exact discarded State postimage digest, and only discard-feature computes it "
      + "(it is the digest of the State after the discard, which does not exist before it). "
      + `Repair: the binding belongs to the active feature, so abandon the feature with the command the PO runs in their own terminal: node ${fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url))} discard-feature --by "<name>" --reason "<why>"; it plans and applies this release itself. `
      + "To keep the feature, leave its binding alone: it is not an orphan.");
  }
  const stateAfterSha256 = expectedStateAfterSha256 ?? initial.stateSha256;
  if (discardedEntry && expectedStateAfterSha256 !== null
    && expectedStateAfterSha256 !== initial.stateSha256) {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-POSTIMAGE", "discarded-feature recovery must bind the current State digest, and the State changed after the digest was computed. "
      + `Repair: release the binding of the already discarded feature without an expected digest, which binds the current State digest: node ${fileURLToPath(new URL("../scripts/session-cleanup.mjs", import.meta.url))} release-orphan-binding --repo ${rootDir} --by "<name>" --reason "<why>".`);
  }

  if (privateBinding === null) {
    if (receiptObservation.status !== "absent") {
      const receipt = receiptObservation.receipt;
      if (receiptObservation.status !== "valid"
        || receipt?.schema !== PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA
        || (inferredFeatureId !== null && receipt.featureId !== inferredFeatureId)
        || receipt.stateSha256 !== stateAfterSha256
      ) {
        fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup release receipt conflicts with the release plan");
      }
    }
    const plan = {
      schema: SESSION_CLEANUP_ORPHAN_RELEASE_PLAN_SCHEMA,
      status: "not-needed",
      root: initial.root,
      featureId: inferredFeatureId,
      by,
      reason,
      stateBeforeSha256: initial.stateSha256,
      stateAfterSha256,
      binding: null,
      descriptor: null,
      receipt: receiptObservation.receipt === null
        ? null
        : privateReleaseReceiptCore(receiptObservation.receipt),
    };
    return { ...plan, planSha256: canonicalSha256(plan) };
  }

  const descriptor = observeOrphanReleaseDescriptor(initial.root, privateBinding, deps);
  let receipt;
  if (receiptObservation.status === "absent") {
    const releasedAt = deps.now ? deps.now() : new Date().toISOString();
    if (!canonicalIsoTimestamp(releasedAt)) {
      fail("SESSION-CLEANUP-ORPHAN-RELEASE-REQUEST", "orphan cleanup release timestamp is invalid");
    }
    receipt = {
      schema: PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA,
      featureId: inferredFeatureId,
      stateSha256: stateAfterSha256,
      bindingSha256: initial.privateBindingSha256,
      by,
      reason,
      releasedAt,
    };
  } else {
    receipt = receiptObservation.receipt === null
      ? null
      : privateReleaseReceiptCore(receiptObservation.receipt);
    const expected = receipt === null ? null : {
      ...receipt,
      schema: PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA,
      featureId: inferredFeatureId,
      stateSha256: stateAfterSha256,
      bindingSha256: initial.privateBindingSha256,
    };
    if (receiptObservation.status !== "valid" || receipt === null
      || !sameOrphanReleaseReceipt(receiptObservation.receipt, expected)) {
      fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup release receipt conflicts with the release plan");
    }
  }
  const plan = {
    schema: SESSION_CLEANUP_ORPHAN_RELEASE_PLAN_SCHEMA,
    status: "ready",
    root: initial.root,
    featureId: inferredFeatureId,
    by,
    reason,
    stateBeforeSha256: initial.stateSha256,
    stateAfterSha256,
    binding: {
      sha256: initial.privateBindingSha256,
      sessionCleanup: structuredClone(privateBinding.sessionCleanup),
    },
    descriptor,
    receipt,
  };
  return { ...plan, planSha256: canonicalSha256(plan) };
}

/** Apply one exact plan after the public discarded State is durable. */
export function applyOrphanSessionCleanupBindingRelease({
  plan,
  expectedPlanSha256,
  stateLockHeld = false,
  deps = {},
} = {}) {
  if (!isObject(plan)
    || plan.schema !== SESSION_CLEANUP_ORPHAN_RELEASE_PLAN_SCHEMA
    || !new Set(["ready", "not-needed"]).has(plan.status)
    || !SHA256_RE.test(plan.planSha256 ?? "")
    || expectedPlanSha256 !== plan.planSha256
    || canonicalSha256(orphanReleasePlanBinding(plan)) !== plan.planSha256
    || !SHA256_RE.test(plan.stateBeforeSha256 ?? "")
    || !SHA256_RE.test(plan.stateAfterSha256 ?? "")
    || typeof stateLockHeld !== "boolean") {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-PLAN", "orphan cleanup release plan is invalid or changed");
  }
  const spawn = deps.spawn ?? defaultGitSpawn;
  const execute = () => {
    let committed = false;
    try {
      const current = observeMachineState(plan.root, spawn);
      if (current.stateSha256 !== plan.stateAfterSha256) {
        fail("SESSION-CLEANUP-RELEASE-CAS", "discarded State postimage does not match the orphan release plan");
      }
      if (plan.featureId !== null
        && !current.state.discardedFeatures?.some((entry) => entry.id === plan.featureId)) {
        fail("SESSION-CLEANUP-ORPHAN-RELEASE-NOT-DISCARDED", "orphan cleanup release postimage does not contain the discarded feature");
      }
      const currentBindingObs = { binding: current.privateBinding, sha256: current.privateBindingSha256 };
      const currentReceiptObs = observePrivateCleanupReleaseReceipt(current.root, { spawn });
      const receiptMatches = currentReceiptObs.status === "valid" && sameOrphanReleaseReceipt(currentReceiptObs.receipt, plan.receipt);
      if (plan.status === "not-needed") {
        if (currentBindingObs.binding !== null || (plan.receipt === null ? currentReceiptObs.status !== "absent" : !receiptMatches)) {
          fail("SESSION-CLEANUP-PRIVATE-CAS", "no-write orphan release plan preimage changed");
        }
        return {
          schema: SESSION_CLEANUP_BIND_SCHEMA,
          status: "released",
          root: current.root,
          stateSha256: current.stateSha256,
          featureId: plan.featureId,
          mutated: false,
        };
      }
      if (currentBindingObs.binding !== null && (currentBindingObs.sha256 !== plan.binding.sha256
        || currentBindingObs.binding.featureId !== plan.featureId
        || canonicalSha256(currentBindingObs.binding.sessionCleanup) !== canonicalSha256(plan.binding.sessionCleanup))) {
        fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup binding changed after release planning");
      }
      if (currentBindingObs.binding === null && !receiptMatches) {
        fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup binding disappeared without the planned receipt");
      }
      if (currentBindingObs.binding !== null
        && canonicalSha256(observeOrphanReleaseDescriptor(current.root, currentBindingObs.binding, deps)) !== canonicalSha256(plan.descriptor)) {
        fail("SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE", "session descriptor changed after release planning");
      }
      if (!receiptMatches) {
        if (currentReceiptObs.status !== "absent") {
          fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup release receipt changed after planning");
        }
        writePrivateCleanupReleaseReceipt(current.root, plan.receipt, { spawn });
        committed = true;
        deps.afterReceiptWrite?.({ root: current.root, receipt: structuredClone(plan.receipt) });
      } else {
        committed = true;
      }

      if (currentBindingObs.binding !== null) {
        const descriptorNow = observeOrphanReleaseDescriptor(current.root, currentBindingObs.binding, deps);
        if (descriptorNow !== null) {
          if (plan.descriptor === null || canonicalSha256(descriptorNow) !== canonicalSha256(plan.descriptor)) {
            fail("SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE", "session descriptor changed after release planning");
          }
          const loadDescriptor = deps.loadSessionDescriptorFn ?? deps.loadSessionDescriptor ?? loadSessionDescriptor;
          const loaded = loadDescriptor(current.root, descriptorNow.sessionId, { expectedDescriptorSha256: descriptorNow.descriptorSha256 });
          const commonDir = loaded.repo.commonDir;
          const manifestPath = join(commonDir, "agent-pipeline", "session-cleanup", "active", `${loaded.sessionId}.json`);
          if (existsSync(manifestPath)) {
            backupPrivateFile(commonDir, `session-cleanup-manifest.${loaded.sessionId}`, manifestPath, deps);
            unlinkSync(manifestPath); fsyncDirectory(dirname(manifestPath));
          }
          backupPrivateFile(commonDir, `session-descriptor.${loaded.sessionId}`, loaded.path, deps);
          unlinkSync(loaded.path); fsyncDirectory(dirname(loaded.path));
          deps.afterDescriptorRetire?.({ root: current.root, sessionId: loaded.sessionId });
        }
      }
      // D73 (E): the binding delete and the final read-back belong to `finishOrphanSessionCleanupBindingRelease`, after the lock.
      return { schema: SESSION_CLEANUP_BIND_SCHEMA, status: "receipt-committed", root: current.root, stateSha256: current.stateSha256, featureId: plan.featureId, mutated: true };
    } catch (error) {
      if (error instanceof KickoffError) {
        fail(error.code, error.message, { committed: committed || error.committed });
      }
      fail("SESSION-CLEANUP-ORPHAN-RELEASE-WRITE", "orphan cleanup release failed", { committed });
    }
  };
  if (stateLockHeld) return execute();
  const lock = acquireLock(`${join(plan.root, authorityPaths(plan.root).state)}.lock`, "pipeline.continuity-lock.v0",
    `session-cleanup-orphan-release-${plan.planSha256.slice(0, 32)}`, { nowMs: deps.nowMs ?? Date.now, lockStaleMs: deps.lockStaleMs ?? 30_000 });
  let applied;
  try { applied = execute(); } finally { releaseLock(lock); }
  return plan.status === "ready" ? finishOrphanSessionCleanupBindingRelease({ plan, deps }) : applied;
}

/**
 * D73 (E): the second half of the orphan release, run after the State lock is released (the continuity snapshot refuses a
 * foreign State lock, so no registry step may run under it). One registry boundary rechecks the binding bytes and the receipt
 * against the plan, releases the registry member FIRST, deletes the private binding under the State lock taken inside the
 * boundary, then heals and reads the registry back strictly. A crash before the delete leaves the binding present: the rerun
 * plans `ready` again, finds the receipt, and the member step returns `none`.
 */
export function finishOrphanSessionCleanupBindingRelease({ plan, deps = {} } = {}) {
  if (!isObject(plan) || plan.schema !== SESSION_CLEANUP_ORPHAN_RELEASE_PLAN_SCHEMA || plan.status !== "ready"
    || !SHA256_RE.test(plan.planSha256 ?? "") || canonicalSha256(orphanReleasePlanBinding(plan)) !== plan.planSha256) {
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-PLAN", "orphan cleanup release plan is invalid or changed");
  }
  const spawn = deps.spawn ?? defaultGitSpawn;
  let current;
  const recheck = () => {
    const bound = readPrivateCleanupBinding(plan.root, { spawn });
    const receipt = observePrivateCleanupReleaseReceipt(plan.root, { spawn });
    if ((bound.binding !== null && bound.sha256 !== plan.binding.sha256) || receipt.status !== "valid" || !sameOrphanReleaseReceipt(receipt.receipt, plan.receipt)) {
      fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup binding or release receipt changed before the orphan release finished", { committed: true });
    }
  };
  const releaseBinding = () => {
    deps.beforeBindingDelete?.({ root: plan.root });
    const lock = acquireLock(`${join(plan.root, authorityPaths(plan.root).state)}.lock`, "pipeline.continuity-lock.v0",
      `session-cleanup-orphan-release-${plan.planSha256.slice(0, 32)}`, { nowMs: deps.nowMs ?? Date.now, lockStaleMs: deps.lockStaleMs ?? 30_000 });
    try {
      current = observeMachineState(plan.root, spawn);
      if (current.stateSha256 !== plan.stateAfterSha256) fail("SESSION-CLEANUP-RELEASE-CAS", "discarded State postimage does not match the orphan release plan", { committed: true });
      const bound = readPrivateCleanupBinding(current.root, { spawn });
      if (bound.binding === null) return;
      if (bound.sha256 !== plan.binding.sha256) fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup binding changed during release", { committed: true });
      deletePrivateCleanupBinding(current.root, plan.binding.sessionCleanup, { spawn });
      deps.afterBindingUnlink?.({ root: current.root });
    } finally { releaseLock(lock); }
  };
  try {
    runOrphanSessionAuthorityMemberStep({ repository: () => continuityAuthorityRepository(inspectSignedDescriptorCustodyRepository(plan.root)),
      target: plan.binding.sessionCleanup, recheck, releaseBinding });
    const finalBinding = readPrivateCleanupBinding(current.root, { spawn });
    const finalReceipt = observePrivateCleanupReleaseReceipt(current.root, { spawn });
    if (finalBinding.binding !== null || finalReceipt.status !== "valid" || !sameOrphanReleaseReceipt(finalReceipt.receipt, plan.receipt)) {
      fail("SESSION-CLEANUP-ORPHAN-RELEASE-READBACK", "orphan cleanup release readback is invalid", { committed: true });
    }
    fsyncDirectory(finalReceipt.paths.directory);
    return { schema: SESSION_CLEANUP_BIND_SCHEMA, status: "released", root: current.root, stateSha256: current.stateSha256,
      featureId: plan.featureId, receipt: finalReceipt.receipt, mutated: true, storage: "private-runtime" };
  } catch (error) {
    if (error instanceof OrphanMemberStepError) fail(error.code, `${error.message}; repair: ${error.repair}`, { committed: true });
    if (error instanceof KickoffError) fail(error.code, error.message, { committed: true });
    fail("SESSION-CLEANUP-ORPHAN-RELEASE-WRITE", "orphan cleanup release failed", { committed: true });
  }
}

export function releaseOrphanSessionCleanupBinding({ rootDir, by, reason, featureId = null, deps = {} } = {}) {
  const plan = planOrphanSessionCleanupBindingRelease({ rootDir, by, reason, featureId, deps });
  return applyOrphanSessionCleanupBindingRelease({ plan, expectedPlanSha256: plan.planSha256, deps });
}
