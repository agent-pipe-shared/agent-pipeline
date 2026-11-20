// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-session-cleanup-release" (layer 3), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes, randomUUID } from "node:crypto";
import { renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { bindContinuitySessionCleanup, releaseContinuitySessionCleanup } from "./continuity-state.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { OrphanMemberStepError, runOrphanSessionAuthorityMemberStep } from "./session-authority-orphan-member-step.mjs";
import { KickoffError, SHA256_RE, acquireLock, canonicalJson, canonicalSha256, continuityAuthorityRepository, defaultGitSpawn, expectedStateBytes, fail, fsyncDirectory, isObject, readPhysicalFile, releaseLock, sha256, unlinkOwned, writeExclusiveSynced } from "./onboarding-continuity-support.mjs";
import { PRIVATE_SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA, SESSION_CLEANUP_BIND_SCHEMA, SESSION_CLEANUP_RELEASE_PROOF_SCHEMA, SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA, archiveObservedPrivateCleanupReleaseReceipt, deletePrivateCleanupBinding, observePrivateCleanupReleaseReceipt, readPrivateCleanupBinding, readPrivateCleanupReleaseReceipt, writePrivateCleanupBinding, writePrivateCleanupReleaseReceipt } from "./onboarding-continuity-session-cleanup-private.mjs";
import { observeSessionCleanupState, privateClosedReleaseContext, privateClosedReleaseReplay } from "./onboarding-continuity-session-cleanup.mjs";

/**
 * K80 (extends D73 E to the private closed release): the second half, run after the State lock is released (the continuity
 * snapshot refuses a foreign State lock). One registry boundary rechecks the receipt and the binding bytes against it,
 * releases the registry member FIRST (only a member that names the binding's own session tuple whose descriptor is gone),
 * deletes the private binding under the State lock taken inside, then heals and reads the registry back strictly. A crash
 * before the delete leaves the binding present: the rerun finds the receipt, the member step returns `none`.
 */
function finishPrivateClosedCleanupRelease({
  root, statePath, target, expectedStateSha256, closureReceiptSha256, recoveryPlanSha256, coordinatorCloseSha256, spawn, deps,
}) {
  const replay = () => privateClosedReleaseReplay(
    root, expectedStateSha256, closureReceiptSha256, recoveryPlanSha256, coordinatorCloseSha256, spawn,
  );
  const bound = () => {
    const receipt = observePrivateCleanupReleaseReceipt(root, { spawn });
    const binding = readPrivateCleanupBinding(root, { spawn });
    if (receipt.status !== "valid" || receipt.receipt.schema !== PRIVATE_SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA
      || receipt.receipt.stateSha256 !== expectedStateSha256 || receipt.receipt.closureReceiptSha256 !== closureReceiptSha256
      || receipt.receipt.recoveryPlanSha256 !== recoveryPlanSha256 || receipt.receipt.coordinatorCloseSha256 !== coordinatorCloseSha256
      || (binding.binding !== null && canonicalSha256(binding.binding) !== receipt.receipt.bindingSha256)) {
      fail("SESSION-CLEANUP-PRIVATE-RELEASE-CAS", "private closed cleanup receipt or binding changed before the release finished", { committed: true });
    }
    return binding.binding;
  };
  const releaseBinding = () => {
    deps.beforeBindingDelete?.({ root });
    const lock = acquireLock(`${statePath}.lock`, "pipeline.continuity-lock.v0",
      `session-cleanup-private-closed-release-${expectedStateSha256.slice(0, 32)}`, { nowMs: deps.nowMs ?? Date.now, lockStaleMs: deps.lockStaleMs ?? 30_000 });
    try {
      const current = observeSessionCleanupState(root, spawn);
      if (current.stateSha256 !== expectedStateSha256) fail("SESSION-CLEANUP-PRIVATE-RELEASE-CAS", "private closed cleanup release preimage changed", { committed: true });
      if (bound() === null) return;
      deletePrivateCleanupBinding(root, current.privateBinding.sessionCleanup, { spawn });
      deps.afterBindingUnlink?.({ root });
    } finally { releaseLock(lock); }
  };
  try {
    runOrphanSessionAuthorityMemberStep({ repository: () => continuityAuthorityRepository(inspectSignedDescriptorCustodyRepository(root)),
      target, recheck: bound, releaseBinding, codePrefix: "SESSION-CLEANUP-PRIVATE-RELEASE", rerun: "apply-recovery" });
    const readback = replay();
    if (readback === null) fail("SESSION-CLEANUP-PRIVATE-RELEASE-READBACK", "private closed cleanup release readback is invalid", { committed: true });
    fsyncDirectory(readPrivateCleanupReleaseReceipt(root, { spawn }).paths.directory);
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA, status: "closed-unbound", root: readback.root, stateSha256: readback.stateSha256,
      revision: readback.revision, sessionCleanup: null, mutated: true, storage: "private-runtime",
    };
  } catch (error) {
    if (error instanceof OrphanMemberStepError) fail(error.code, `${error.message}; repair: ${error.repair}`, { committed: true });
    if (error instanceof KickoffError) throw error;
    fail("SESSION-CLEANUP-PRIVATE-RELEASE-WRITE", "private closed cleanup release failed", { committed: true });
  }
}

/**
 * Record that one exact historical close binding has a matching durable
 * closure receipt. This does not recreate continuity or authorize a new
 * descriptor; it only consumes the proof retained by close-feature.
 */
export function recordClosedOnboardingSessionCleanupRelease({
  rootDir,
  expectedStateSha256,
  releaseProof,
  closureReceiptSha256,
  recoveryPlanSha256,
  coordinatorCloseSha256 = null,
  privateReceiptRecoverySha256 = null,
  releasedAt = new Date().toISOString(),
  deps = {},
} = {}) {
  if (!SHA256_RE.test(expectedStateSha256 ?? "")
    || !SHA256_RE.test(closureReceiptSha256 ?? "")
    || !SHA256_RE.test(recoveryPlanSha256 ?? "")
    || !(privateReceiptRecoverySha256 === null || SHA256_RE.test(privateReceiptRecoverySha256))
    || typeof releasedAt !== "string"
    || Number.isNaN(Date.parse(releasedAt))) {
    fail("SESSION-CLEANUP-CLOSED-RELEASE-REQUEST", "closed cleanup release request is invalid");
  }
  const spawn = deps.spawn ?? defaultGitSpawn;
  if (releaseProof === null) {
    if (!SHA256_RE.test(coordinatorCloseSha256 ?? "")) {
      fail("SESSION-CLEANUP-CLOSED-RELEASE-REQUEST", "private closed cleanup release request is invalid");
    }
    const replay = privateClosedReleaseReplay(
      rootDir, expectedStateSha256, closureReceiptSha256, recoveryPlanSha256, coordinatorCloseSha256, spawn,
    );
    if (replay !== null) {
      return {
        schema: SESSION_CLEANUP_BIND_SCHEMA,
        status: "closed-unbound",
        root: replay.root,
        stateSha256: replay.stateSha256,
        revision: replay.revision,
        sessionCleanup: null,
        mutated: false,
        storage: "private-runtime",
      };
    }
    const initial = observeSessionCleanupState(rootDir, spawn);
    if (initial.stateSha256 !== expectedStateSha256) {
      fail("SESSION-CLEANUP-PRIVATE-RELEASE-CAS", "private closed cleanup release preimage changed");
    }
    const token = `session-cleanup-private-closed-release-${expectedStateSha256.slice(0, 32)}`;
    let target = null, root = null;
    const lock = acquireLock(`${initial.path}.lock`, "pipeline.continuity-lock.v0", token, {
      nowMs: deps.nowMs ?? Date.now,
      lockStaleMs: deps.lockStaleMs ?? 30_000,
    });
    let committed = false;
    try {
      const current = observeSessionCleanupState(initial.root, spawn);
      const replayed = privateClosedReleaseReplay(
        current.root, expectedStateSha256, closureReceiptSha256, recoveryPlanSha256, coordinatorCloseSha256, spawn,
      );
      if (replayed !== null) {
        return {
          schema: SESSION_CLEANUP_BIND_SCHEMA, status: "closed-unbound", root: replayed.root,
          stateSha256: replayed.stateSha256, revision: replayed.revision, sessionCleanup: null,
          mutated: false, storage: "private-runtime",
        };
      }
      const core = privateClosedReleaseContext(
        current, closureReceiptSha256, recoveryPlanSha256, coordinatorCloseSha256,
      );
      const existingReceipt = observePrivateCleanupReleaseReceipt(current.root, { spawn });
      if (privateReceiptRecoverySha256 !== null) {
        if (existingReceipt.status === "absent"
          || existingReceipt.sha256 !== privateReceiptRecoverySha256) {
          fail("SESSION-CLEANUP-PRIVATE-RECEIPT-CAS", "private cleanup release receipt changed");
        }
        archiveObservedPrivateCleanupReleaseReceipt(
          existingReceipt,
          canonicalSha256({
            kind: "conflicting-private-release-receipt",
            recoveryPlanSha256,
            receiptSha256: privateReceiptRecoverySha256,
          }),
        );
      } else if (existingReceipt.status === "invalid") {
        fail("SESSION-CLEANUP-PRIVATE-RECEIPT-CAS", "invalid private cleanup release receipt requires a new recovery plan");
      }
      const receipt = writePrivateCleanupReleaseReceipt(current.root, {
        schema: PRIVATE_SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA,
        ...core,
        releasedAt,
      }, { spawn });
      committed = true;
      deps.afterReceiptWrite?.({ root: current.root, receipt: structuredClone(receipt) });
      // K80: the binding delete and the read-back belong to `finishPrivateClosedCleanupRelease`, after the lock.
      target = current.privateBinding.sessionCleanup;
      root = current.root;
    } catch (error) {
      if (error instanceof KickoffError) throw error;
      fail("SESSION-CLEANUP-PRIVATE-RELEASE-WRITE", "private closed cleanup release failed", { committed });
    } finally {
      releaseLock(lock);
    }
    return finishPrivateClosedCleanupRelease({
      root, statePath: initial.path, target, expectedStateSha256, closureReceiptSha256, recoveryPlanSha256,
      coordinatorCloseSha256, spawn, deps,
    });
  }
  if (!isObject(releaseProof) || releaseProof.schema !== SESSION_CLEANUP_RELEASE_PROOF_SCHEMA) {
    fail("SESSION-CLEANUP-CLOSED-RELEASE-REQUEST", "closed cleanup release request is invalid");
  }
  const initial = observeSessionCleanupState(rootDir, spawn);
  if (initial.released
    && canonicalJson(initial.releaseProof) === canonicalJson(releaseProof)
    && initial.releaseReceipt.closureReceiptSha256 === closureReceiptSha256
    && initial.releaseReceipt.recoveryPlanSha256 === recoveryPlanSha256) {
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA,
      status: "released",
      root: initial.root,
      stateSha256: initial.stateSha256,
      revision: initial.revision,
      sessionCleanup: null,
      mutated: false,
    };
  }
  if (initial.mode !== "closed"
    || initial.stateSha256 !== expectedStateSha256
    || canonicalJson(initial.releaseProof) !== canonicalJson(releaseProof)) {
    fail("SESSION-CLEANUP-CLOSED-RELEASE-CAS", "closed cleanup release preimage changed");
  }
  const token = `session-cleanup-closed-release-${expectedStateSha256.slice(0, 32)}`;
  const lock = acquireLock(`${initial.path}.lock`, "pipeline.continuity-lock.v0", token, {
    nowMs: deps.nowMs ?? Date.now,
    lockStaleMs: deps.lockStaleMs ?? 30_000,
  });
  let temporaryRecord;
  let committed = false;
  try {
    const current = observeSessionCleanupState(initial.root, spawn);
    if (current.released
      && canonicalJson(current.releaseProof) === canonicalJson(releaseProof)
      && current.releaseReceipt.closureReceiptSha256 === closureReceiptSha256
      && current.releaseReceipt.recoveryPlanSha256 === recoveryPlanSha256) {
      return {
        schema: SESSION_CLEANUP_BIND_SCHEMA,
        status: "released",
        root: current.root,
        stateSha256: current.stateSha256,
        revision: current.revision,
        sessionCleanup: null,
        mutated: false,
      };
    }
    if (current.stateSha256 !== expectedStateSha256
      || canonicalJson(current.releaseProof) !== canonicalJson(releaseProof)) {
      fail("SESSION-CLEANUP-CLOSED-RELEASE-CAS", "closed cleanup release preimage changed");
    }
    const receipt = {
      schema: SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA,
      featureId: releaseProof.featureId,
      continuityRevision: releaseProof.continuityRevision,
      sessionCleanup: structuredClone(releaseProof.sessionCleanup),
      forCommit: releaseProof.forCommit,
      preimageStateSha256: releaseProof.preimageStateSha256,
      closeRequestSha256: releaseProof.closeRequestSha256,
      closeEntrySha256: releaseProof.closeEntrySha256,
      closureReceiptSha256,
      recoveryPlanSha256,
      releasedAt,
    };
    const next = structuredClone(current.state);
    next.cleanupReleases = [...(Array.isArray(next.cleanupReleases) ? next.cleanupReleases : []), receipt];
    const stateBytes = expectedStateBytes(next);
    const suffixSource = (deps.randomUUID ?? randomUUID)();
    const temporary = join(
      dirname(current.path),
      `.${basename(current.path)}.closed-cleanup-release-${suffixSource.replaceAll("-", "")}.tmp`,
    );
    temporaryRecord = writeExclusiveSynced(temporary, stateBytes, 0o600);
    if (sha256(readPhysicalFile(current.path, "Pipeline machine state")) !== expectedStateSha256) {
      fail("SESSION-CLEANUP-CLOSED-RELEASE-CAS", "closed cleanup release preimage changed");
    }
    renameSync(temporary, current.path);
    temporaryRecord = null;
    committed = true;
    fsyncDirectory(dirname(current.path));
    const readback = observeSessionCleanupState(current.root, spawn);
    if (!readback.released
      || readback.stateSha256 !== sha256(stateBytes)
      || readback.releaseReceipt.closureReceiptSha256 !== closureReceiptSha256
      || readback.releaseReceipt.recoveryPlanSha256 !== recoveryPlanSha256) {
      fail("SESSION-CLEANUP-CLOSED-RELEASE-READBACK", "closed cleanup release readback is invalid", { committed: true });
    }
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA,
      status: "released",
      root: readback.root,
      stateSha256: readback.stateSha256,
      revision: readback.revision,
      sessionCleanup: null,
      mutated: true,
    };
  } catch (error) {
    if (!committed && temporaryRecord) {
      try { unlinkOwned(temporaryRecord); } catch {}
    }
    if (error instanceof KickoffError) throw error;
    fail("SESSION-CLEANUP-CLOSED-RELEASE-WRITE", "closed cleanup release failed", { committed });
  } finally {
    releaseLock(lock);
  }
}

/**
 * Persist the first cleanup descriptor through one narrow, state-lock-bound CAS.
 * Existing bindings are replayable but immutable. No other state field may
 * change, and admitted dispatch/decision/close state rejects a late binding.
 */
export function bindOnboardingSessionCleanupInternal({
  rootDir,
  expectedStateSha256,
  expectedRevision,
  sessionCleanup,
  deps = {},
} = {}) {
  if (!SHA256_RE.test(expectedStateSha256 ?? "")
    || !Number.isSafeInteger(expectedRevision)
    || expectedRevision < 0
    || !isObject(sessionCleanup)) {
    fail("SESSION-CLEANUP-BIND-REQUEST", "cleanup binding request is invalid");
  }
  const initial = observeSessionCleanupState(rootDir);
  if (initial.sessionCleanup !== null
    && canonicalJson(initial.sessionCleanup) === canonicalJson(sessionCleanup)) {
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA,
      status: "reused",
      root: initial.root,
      stateSha256: initial.stateSha256,
      revision: initial.revision,
      sessionCleanup: structuredClone(initial.sessionCleanup),
      mutated: false,
    };
  }
  if (initial.stateSha256 !== expectedStateSha256 || initial.revision !== expectedRevision) {
    fail("SESSION-CLEANUP-BIND-CAS", "cleanup binding preimage changed");
  }

  const token = `session-cleanup-bind-${expectedStateSha256.slice(0, 32)}`;
  const lock = acquireLock(
    `${initial.path}.lock`,
    "pipeline.continuity-lock.v0",
    token,
    {
      nowMs: deps.nowMs ?? Date.now,
      lockStaleMs: deps.lockStaleMs ?? 30_000,
    },
  );
  let temporaryRecord;
  let committed = false;
  try {
    const current = observeSessionCleanupState(initial.root);
    if (current.sessionCleanup !== null
      && canonicalJson(current.sessionCleanup) === canonicalJson(sessionCleanup)) {
      return {
        schema: SESSION_CLEANUP_BIND_SCHEMA,
        status: "reused",
        root: current.root,
        stateSha256: current.stateSha256,
        revision: current.revision,
        sessionCleanup: structuredClone(current.sessionCleanup),
        mutated: false,
      };
    }
    if (current.stateSha256 !== expectedStateSha256 || current.revision !== expectedRevision) {
      fail("SESSION-CLEANUP-BIND-CAS", "cleanup binding preimage changed");
    }
    if (current.neutral) {
      const persisted = writePrivateCleanupBinding(
        current.root,
        current.activeFeatureId,
        sessionCleanup,
        {
          spawn: deps.spawn ?? defaultGitSpawn,
          now: deps.now ?? (() => new Date().toISOString()),
          random: deps.randomBytes ?? randomBytes,
        },
      );
      committed = true;
      const readback = observeSessionCleanupState(current.root, deps.spawn ?? defaultGitSpawn);
      if (readback.stateSha256 !== expectedStateSha256
        || readback.revision !== expectedRevision
        || canonicalJson(readback.sessionCleanup) !== canonicalJson(persisted.sessionCleanup)) {
        fail("SESSION-CLEANUP-BIND-READBACK", "private cleanup binding readback is invalid", { committed: true });
      }
      return {
        schema: SESSION_CLEANUP_BIND_SCHEMA,
        status: "bound",
        root: readback.root,
        stateSha256: readback.stateSha256,
        revision: readback.revision,
        sessionCleanup: structuredClone(readback.sessionCleanup),
        mutated: true,
        storage: "private-runtime",
      };
    }
    const proposal = bindContinuitySessionCleanup(current.state.continuity, {
      expectedRevision,
      sessionCleanup,
    }, current.activeFeatureId);
    if (!proposal.ok) {
      fail(proposal.code, "continuity state rejected cleanup binding");
    }
    if (!proposal.mutated) {
      fail("SESSION-CLEANUP-BIND-REPLAY-INVALID", "cleanup binding replay was not observed in persisted state");
    }

    const next = structuredClone(current.state);
    next.continuity = proposal.state;
    const stateBytes = expectedStateBytes(next);
    const suffixSource = (deps.randomUUID ?? randomUUID)();
    if (typeof suffixSource !== "string" || !/^[a-f0-9-]{32,64}$/iu.test(suffixSource)) {
      fail("SESSION-CLEANUP-BIND-RANDOM", "cleanup binding temporary-name source is invalid");
    }
    const temporary = join(
      dirname(current.path),
      `.${basename(current.path)}.session-cleanup-${suffixSource.replaceAll("-", "")}.tmp`,
    );
    temporaryRecord = writeExclusiveSynced(temporary, stateBytes, 0o600);
    if (sha256(readPhysicalFile(current.path, "Pipeline machine state")) !== expectedStateSha256) {
      fail("SESSION-CLEANUP-BIND-CAS", "cleanup binding state preimage changed");
    }
    renameSync(temporary, current.path);
    temporaryRecord = null;
    committed = true;
    fsyncDirectory(dirname(current.path));

    const readback = observeSessionCleanupState(current.root);
    const expectedAfterSha256 = sha256(stateBytes);
    if (readback.stateSha256 !== expectedAfterSha256
      || readback.revision !== expectedRevision + 1
      || canonicalJson(readback.sessionCleanup) !== canonicalJson(sessionCleanup)) {
      fail("SESSION-CLEANUP-BIND-READBACK", "cleanup binding readback is invalid", { committed: true });
    }
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA,
      status: "bound",
      root: readback.root,
      stateSha256: readback.stateSha256,
      revision: readback.revision,
      sessionCleanup: structuredClone(readback.sessionCleanup),
      mutated: true,
    };
  } catch (error) {
    if (!committed && temporaryRecord) {
      try { unlinkOwned(temporaryRecord); } catch {}
    }
    if (error instanceof KickoffError) throw error;
    fail("SESSION-CLEANUP-BIND-WRITE", "cleanup binding write failed", { committed });
  } finally {
    releaseLock(lock);
  }
}

/**
 * Clear one exact persisted handle after the caller has proved that descriptor
 * closure completed. Unknown or different handles never rotate through this
 * routine.
 */
export function releaseOnboardingSessionCleanupInternal({
  rootDir,
  expectedStateSha256,
  expectedRevision,
  sessionCleanup,
  deps = {},
} = {}) {
  if (!SHA256_RE.test(expectedStateSha256 ?? "")
    || !Number.isSafeInteger(expectedRevision)
    || expectedRevision < 0
    || !isObject(sessionCleanup)) {
    fail("SESSION-CLEANUP-RELEASE-REQUEST", "cleanup release request is invalid");
  }
  const initial = observeSessionCleanupState(rootDir);
  if (initial.sessionCleanup === null) {
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA,
      status: "released",
      root: initial.root,
      stateSha256: initial.stateSha256,
      revision: initial.revision,
      sessionCleanup: null,
      mutated: false,
    };
  }
  if (initial.stateSha256 !== expectedStateSha256
    || initial.revision !== expectedRevision
    || canonicalJson(initial.sessionCleanup) !== canonicalJson(sessionCleanup)) {
    fail("SESSION-CLEANUP-RELEASE-CAS", "cleanup release preimage changed");
  }
  const token = `session-cleanup-release-${expectedStateSha256.slice(0, 32)}`;
  const lock = acquireLock(
    `${initial.path}.lock`,
    "pipeline.continuity-lock.v0",
    token,
    {
      nowMs: deps.nowMs ?? Date.now,
      lockStaleMs: deps.lockStaleMs ?? 30_000,
    },
  );
  let temporaryRecord;
  let committed = false;
  try {
    const current = observeSessionCleanupState(initial.root);
    if (current.sessionCleanup === null) {
      return {
        schema: SESSION_CLEANUP_BIND_SCHEMA,
        status: "released",
        root: current.root,
        stateSha256: current.stateSha256,
        revision: current.revision,
        sessionCleanup: null,
        mutated: false,
      };
    }
    if (current.stateSha256 !== expectedStateSha256
      || current.revision !== expectedRevision
      || canonicalJson(current.sessionCleanup) !== canonicalJson(sessionCleanup)) {
      fail("SESSION-CLEANUP-RELEASE-CAS", "cleanup release preimage changed");
    }
    if (current.neutral) {
      const mutated = deletePrivateCleanupBinding(current.root, sessionCleanup, {
        spawn: deps.spawn ?? defaultGitSpawn,
      });
      committed = mutated;
      const readback = observeSessionCleanupState(current.root, deps.spawn ?? defaultGitSpawn);
      if (readback.stateSha256 !== expectedStateSha256
        || readback.revision !== expectedRevision
        || readback.sessionCleanup !== null) {
        fail("SESSION-CLEANUP-RELEASE-READBACK", "private cleanup release readback is invalid", { committed: true });
      }
      return {
        schema: SESSION_CLEANUP_BIND_SCHEMA,
        status: "released",
        root: readback.root,
        stateSha256: readback.stateSha256,
        revision: readback.revision,
        sessionCleanup: null,
        mutated,
        storage: "private-runtime",
      };
    }
    const proposal = releaseContinuitySessionCleanup(current.state.continuity, {
      expectedRevision,
      sessionCleanup,
    }, current.activeFeatureId);
    if (!proposal.ok || !proposal.mutated) {
      fail(proposal.code, "continuity state rejected cleanup release");
    }
    const next = structuredClone(current.state);
    next.continuity = proposal.state;
    const stateBytes = expectedStateBytes(next);
    const suffixSource = (deps.randomUUID ?? randomUUID)();
    if (typeof suffixSource !== "string" || !/^[a-f0-9-]{32,64}$/iu.test(suffixSource)) {
      fail("SESSION-CLEANUP-RELEASE-RANDOM", "cleanup release temporary-name source is invalid");
    }
    const temporary = join(
      dirname(current.path),
      `.${basename(current.path)}.session-cleanup-release-${suffixSource.replaceAll("-", "")}.tmp`,
    );
    temporaryRecord = writeExclusiveSynced(temporary, stateBytes, 0o600);
    if (sha256(readPhysicalFile(current.path, "Pipeline machine state")) !== expectedStateSha256) {
      fail("SESSION-CLEANUP-RELEASE-CAS", "cleanup release state preimage changed");
    }
    renameSync(temporary, current.path);
    temporaryRecord = null;
    committed = true;
    fsyncDirectory(dirname(current.path));
    const readback = observeSessionCleanupState(current.root);
    if (readback.stateSha256 !== sha256(stateBytes)
      || readback.revision !== expectedRevision + 1
      || readback.sessionCleanup !== null) {
      fail("SESSION-CLEANUP-RELEASE-READBACK", "cleanup release readback is invalid", { committed: true });
    }
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA,
      status: "released",
      root: readback.root,
      stateSha256: readback.stateSha256,
      revision: readback.revision,
      sessionCleanup: null,
      mutated: true,
    };
  } catch (error) {
    if (!committed && temporaryRecord) {
      try { unlinkOwned(temporaryRecord); } catch {}
    }
    if (error instanceof KickoffError) throw error;
    fail("SESSION-CLEANUP-RELEASE-WRITE", "cleanup release write failed", { committed });
  } finally {
    releaseLock(lock);
  }
}

/**
 * Derive the exact cleanup-release postimage without writing it. Composite
 * recovery journals bind this digest before retiring any private descriptor,
 * so a crash after the State rename cannot adopt arbitrary same-shape bytes.
 */
export function previewOnboardingSessionCleanupRelease({
  rootDir,
  expectedStateSha256,
  expectedRevision,
  sessionCleanup,
} = {}) {
  if (!SHA256_RE.test(expectedStateSha256 ?? "")
    || !Number.isSafeInteger(expectedRevision)
    || expectedRevision < 0
    || !isObject(sessionCleanup)) {
    fail("SESSION-CLEANUP-RELEASE-REQUEST", "cleanup release preview request is invalid");
  }
  const current = observeSessionCleanupState(rootDir);
  if (current.stateSha256 !== expectedStateSha256
    || current.revision !== expectedRevision
    || canonicalJson(current.sessionCleanup) !== canonicalJson(sessionCleanup)) {
    fail("SESSION-CLEANUP-RELEASE-CAS", "cleanup release preview preimage changed");
  }
  if (current.neutral) {
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA,
      status: "previewed",
      root: current.root,
      stateSha256: current.stateSha256,
      revision: current.revision,
      sessionCleanup: null,
      mutated: false,
      storage: "private-runtime",
    };
  }
  const proposal = releaseContinuitySessionCleanup(current.state.continuity, {
    expectedRevision,
    sessionCleanup,
  }, current.activeFeatureId);
  if (!proposal.ok || !proposal.mutated) {
    fail(proposal.code, "continuity state rejected cleanup release preview");
  }
  const next = structuredClone(current.state);
  next.continuity = proposal.state;
  return {
    schema: SESSION_CLEANUP_BIND_SCHEMA,
    status: "previewed",
    root: current.root,
    stateSha256: sha256(expectedStateBytes(next)),
    revision: expectedRevision + 1,
    sessionCleanup: null,
    mutated: false,
  };
}
