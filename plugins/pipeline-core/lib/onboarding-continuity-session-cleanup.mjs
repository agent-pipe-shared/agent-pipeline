// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-session-cleanup" (layer 2), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { validateContinuityState } from "./continuity-state.mjs";
import { LEGACY_STATE, NEUTRAL_STATE, validatePortablePipelineState } from "./project-authority.mjs";
import { inspectSessionClosure, listActiveSessionDescriptors } from "./worktree-lifecycle.mjs";
import { KickoffError, SHA256_RE, acquireLock, authorityPaths, canonicalIsoTimestamp, canonicalJson, canonicalSha256, defaultGitSpawn, exactKeys, expectedStateBytes, fail, fsyncDirectory, isObject, readPhysicalFile, releaseLock, sha256, unlinkOwned, validClosedTransitionState, validDesignTransitionState, validDiscardedTransitionState, validateClosedArtifact, writeExclusiveSynced } from "./onboarding-continuity-support.mjs";
import { DEFAULT_SESSION_CLEANUP_SCRIPT, PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA, PRIVATE_SESSION_CLEANUP_PRIVATIZATION_AUDIT_SCHEMA, PRIVATE_SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA, PRIVATE_SESSION_CLEANUP_RELEASE_QUARANTINE_SCHEMA, SESSION_CLEANUP_BIND_SCHEMA, SESSION_CLEANUP_PRIVATIZATION_APPLY_SCHEMA, SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA, SESSION_CLEANUP_RELEASE_PROOF_SCHEMA, SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA, assertPrivateCleanupFile, cleanupBindingMac, observeMachineState, observePrivateCleanupReleaseReceipt, observeSessionCleanupPrivatization, privateCleanupPaths, readPrivateCleanupBinding, sessionCleanupPrivatizationApplyAction, sessionCleanupPrivatizationConfirmationAction, sessionCleanupPrivatizationPlanCore, sessionCleanupPrivatizationWriter, writePrivateCleanupBinding } from "./onboarding-continuity-session-cleanup-private.mjs";

/**
 * Construct a read-only, identifier-free plan for removing the one historical
 * neutral cleanup tuple. The State digest binds the exact private preimage
 * without projecting its session ID or descriptor digest into public output.
 */
export function planOnboardingSessionCleanupPrivatization({
  rootDir,
  spawn = defaultGitSpawn,
  sessionCleanupScript = DEFAULT_SESSION_CLEANUP_SCRIPT,
} = {}) {
  const observed = observeSessionCleanupPrivatization(rootDir, spawn);
  const writer = sessionCleanupPrivatizationWriter(sessionCleanupScript);
  const core = sessionCleanupPrivatizationPlanCore(observed, writer);
  const planSha256 = sha256(Buffer.from(canonicalJson(core)));
  return {
    ...core,
    planSha256,
    action: observed.status === "ready"
      ? {
        command: "apply-privatization",
        expectedPlanSha256: planSha256,
        requiresActivation: true,
      }
      : null,
    applyAction: observed.status !== "ready" ? null
      : observed.mode === "owner-observation-recovery"
        ? sessionCleanupPrivatizationConfirmationAction(writer, observed.root, planSha256)
        : sessionCleanupPrivatizationApplyAction(writer, observed.root, planSha256, observed.mode),
  };
}

function privatizationConfirmationCore({ planSha256, stateSha256, bindingSha256, acceptedAt }) {
  return {
    schema: PRIVATE_SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA,
    planSha256,
    stateSha256,
    bindingSha256,
    acceptedAt,
  };
}

function readPrivateCleanupPrivatizationConfirmation(root, planSha256, { spawn = defaultGitSpawn } = {}) {
  if (!SHA256_RE.test(planSha256 ?? "")) {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation digest is invalid");
  }
  const observed = readPrivateCleanupBinding(root, { spawn });
  const path = observed.paths.privatizationConfirmation(planSha256);
  if (!existsSync(path)) return null;
  let value;
  try { value = JSON.parse(assertPrivateCleanupFile(path, "private cleanup privatization confirmation").toString("utf8")); }
  catch { fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation is malformed"); }
  if (!exactKeys(value, new Set(["schema", "planSha256", "stateSha256", "bindingSha256", "acceptedAt", "mac"]))
    || value.schema !== PRIVATE_SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA
    || value.planSha256 !== planSha256
    || !SHA256_RE.test(value.stateSha256 ?? "")
    || !SHA256_RE.test(value.bindingSha256 ?? "")
    || !canonicalIsoTimestamp(value.acceptedAt)
    || !SHA256_RE.test(value.mac ?? "")) {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation has an invalid shape");
  }
  const core = privatizationConfirmationCore(value);
  const expected = Buffer.from(cleanupBindingMac(core, observed.key), "hex");
  const actual = Buffer.from(value.mac, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation authentication failed");
  }
  return value;
}

function writePrivateCleanupPrivatizationConfirmation(root, observed, planSha256, {
  now = () => new Date().toISOString(),
  spawn = defaultGitSpawn,
} = {}) {
  if (observed.mode !== "owner-observation-recovery" || !SHA256_RE.test(observed.privateBindingSha256 ?? "")) {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation has no eligible private binding");
  }
  const existing = readPrivateCleanupPrivatizationConfirmation(root, planSha256, { spawn });
  if (existing !== null) {
    if (existing.stateSha256 !== observed.stateSha256 || existing.bindingSha256 !== observed.privateBindingSha256) {
      fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation preimage changed");
    }
    return existing;
  }
  const binding = readPrivateCleanupBinding(root, { spawn });
  const core = privatizationConfirmationCore({
    planSha256,
    stateSha256: observed.stateSha256,
    bindingSha256: observed.privateBindingSha256,
    acceptedAt: now(),
  });
  if (!canonicalIsoTimestamp(core.acceptedAt)) {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation timestamp is invalid");
  }
  const value = { ...core, mac: cleanupBindingMac(core, binding.key) };
  const path = binding.paths.privatizationConfirmation(planSha256);
  try {
    writeFileSync(path, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: "wx" });
    fsyncDirectory(binding.paths.directory);
  } catch {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation could not be persisted");
  }
  const readback = readPrivateCleanupPrivatizationConfirmation(root, planSha256, { spawn });
  if (canonicalJson(readback) !== canonicalJson(value)) {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation readback failed", { committed: true });
  }
  return readback;
}

export function confirmOnboardingSessionCleanupPrivatization({
  rootDir,
  expectedPlanSha256,
  accept = false,
  deps = {},
  sessionCleanupScript = DEFAULT_SESSION_CLEANUP_SCRIPT,
} = {}) {
  if (accept !== true || !SHA256_RE.test(expectedPlanSha256 ?? "")) {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation requires the exact plan digest and acceptance");
  }
  const spawn = deps.spawn ?? defaultGitSpawn;
  const plan = planOnboardingSessionCleanupPrivatization({ rootDir, spawn, sessionCleanupScript });
  if (plan.status !== "ready" || plan.mode !== "owner-observation-recovery" || plan.planSha256 !== expectedPlanSha256) {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation preimage changed");
  }
  const observed = observeSessionCleanupPrivatization(rootDir, spawn);
  const confirmation = writePrivateCleanupPrivatizationConfirmation(observed.root, observed, expectedPlanSha256, {
    now: deps.now ?? (() => new Date().toISOString()),
    spawn,
  });
  return {
    schema: SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA,
    status: "confirmed",
    root: observed.root,
    planSha256: confirmation.planSha256,
    applyAction: sessionCleanupPrivatizationApplyAction(
      sessionCleanupScript,
      observed.root,
      expectedPlanSha256,
      "owner-observation-recovery",
    ),
  };
}

function writePrivateCleanupPrivatizationAudit(root, {
  planSha256,
  beforeStateSha256,
  afterStateSha256,
  bindingSha256,
  now = () => new Date().toISOString(),
  spawn = defaultGitSpawn,
} = {}) {
  if (![planSha256, beforeStateSha256, afterStateSha256, bindingSha256].every((value) => SHA256_RE.test(value ?? ""))) {
    fail("SESSION-CLEANUP-PRIVATIZE-AUDIT", "cleanup privatization audit input is invalid");
  }
  const observed = readPrivateCleanupBinding(root, { spawn });
  if (observed.binding === null || observed.sha256 !== bindingSha256) {
    fail("SESSION-CLEANUP-PRIVATIZE-AUDIT", "cleanup privatization binding changed before audit");
  }
  const auditPath = observed.paths.privatizationAudit(planSha256);
  const core = {
    schema: PRIVATE_SESSION_CLEANUP_PRIVATIZATION_AUDIT_SCHEMA,
    planSha256,
    beforeStateSha256,
    afterStateSha256,
    bindingSha256,
    appliedAt: now(),
  };
  if (!canonicalIsoTimestamp(core.appliedAt)) {
    fail("SESSION-CLEANUP-PRIVATIZE-AUDIT", "cleanup privatization audit timestamp is invalid");
  }
  const value = { ...core, mac: cleanupBindingMac(core, observed.key) };
  try {
    if (existsSync(auditPath)) {
      const existing = JSON.parse(assertPrivateCleanupFile(auditPath, "private cleanup privatization audit").toString("utf8"));
      if (canonicalJson(existing) === canonicalJson(value)) return sha256(Buffer.from(JSON.stringify(existing)));
      fail("SESSION-CLEANUP-PRIVATIZE-AUDIT", "cleanup privatization audit already differs");
    }
    writeFileSync(auditPath, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: "wx" });
    fsyncDirectory(observed.paths.directory);
    const bytes = assertPrivateCleanupFile(auditPath, "private cleanup privatization audit");
    const readback = JSON.parse(bytes.toString("utf8"));
    const expected = Buffer.from(cleanupBindingMac(core, observed.key), "hex");
    const actual = Buffer.from(readback?.mac ?? "", "hex");
    if (canonicalJson(readback) !== canonicalJson(value)
      || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      fail("SESSION-CLEANUP-PRIVATIZE-AUDIT", "cleanup privatization audit readback failed", { committed: true });
    }
    return sha256(bytes);
  } catch (error) {
    if (error instanceof KickoffError) throw error;
    fail("SESSION-CLEANUP-PRIVATIZE-AUDIT", "cleanup privatization audit could not be persisted", { committed: true });
  }
}

/**
 * Move the exact historical neutral tuple behind the authenticated private
 * boundary, then atomically replace portable State with the same shape and a
 * null cleanup slot. A private-prefix interruption is replayable: the next
 * apply accepts only the identical feature/descriptor tuple.
 */
export function applyOnboardingSessionCleanupPrivatization({
  rootDir,
  expectedPlanSha256,
  activate = false,
  deps = {},
  sessionCleanupScript = DEFAULT_SESSION_CLEANUP_SCRIPT,
} = {}) {
  if (!SHA256_RE.test(expectedPlanSha256 ?? "") || activate !== true) {
    fail("SESSION-CLEANUP-PRIVATIZE-ACTIVATION", "cleanup privatization requires the exact plan digest and activation");
  }
  const spawn = deps.spawn ?? defaultGitSpawn;
  const writer = sessionCleanupPrivatizationWriter(sessionCleanupScript);
  const initial = observeSessionCleanupPrivatization(rootDir, spawn);
  const initialCore = sessionCleanupPrivatizationPlanCore(initial, writer);
  const actualPlanSha256 = sha256(Buffer.from(canonicalJson(initialCore)));
  if (actualPlanSha256 !== expectedPlanSha256) {
    fail("SESSION-CLEANUP-PRIVATIZE-CAS", "cleanup privatization plan is stale");
  }
  if (initial.status === "noop") {
    return {
      schema: SESSION_CLEANUP_PRIVATIZATION_APPLY_SCHEMA,
      status: "noop",
      root: initial.root,
      stateSha256: initial.stateSha256,
      planSha256: actualPlanSha256,
      portable: true,
      mutated: false,
    };
  }
  const confirmation = initial.mode === "owner-observation-recovery"
    ? readPrivateCleanupPrivatizationConfirmation(initial.root, expectedPlanSha256, { spawn })
    : null;
  if (initial.mode === "owner-observation-recovery"
    && (confirmation === null || confirmation.stateSha256 !== initial.stateSha256
      || confirmation.bindingSha256 !== initial.privateBindingSha256)) {
    fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery requires a separately persisted exact plan acceptance");
  }

  const lock = acquireLock(
    `${initial.path}.lock`,
    "pipeline.continuity-lock.v0",
    `session-cleanup-privatize-${initial.stateSha256.slice(0, 32)}`,
    {
      nowMs: deps.nowMs ?? Date.now,
      lockStaleMs: deps.lockStaleMs ?? 30_000,
    },
  );
  let temporaryRecord;
  let privateCommitted = initial.privateBinding !== null;
  let stateCommitted = false;
  try {
    const current = observeSessionCleanupPrivatization(initial.root, spawn);
    const currentPlanSha256 = sha256(Buffer.from(canonicalJson(
      sessionCleanupPrivatizationPlanCore(current, writer),
    )));
    if (current.status !== "ready" || currentPlanSha256 !== expectedPlanSha256) {
      fail("SESSION-CLEANUP-PRIVATIZE-CAS", "cleanup privatization preimage changed");
    }
    if (current.mode === "owner-observation-recovery") {
      const lockedConfirmation = readPrivateCleanupPrivatizationConfirmation(current.root, expectedPlanSha256, { spawn });
      if (lockedConfirmation === null || lockedConfirmation.stateSha256 !== current.stateSha256
        || lockedConfirmation.bindingSha256 !== current.privateBindingSha256) {
        fail("SESSION-CLEANUP-PRIVATIZE-CONFIRMATION", "cleanup recovery confirmation changed before apply");
      }
    }
    if (current.privateBinding === null) {
      writePrivateCleanupBinding(current.root, current.featureId, current.leakedBinding, {
        spawn,
        now: deps.now ?? (() => new Date().toISOString()),
        random: deps.randomBytes ?? randomBytes,
      });
      privateCommitted = true;
    }
    const stateBytes = expectedStateBytes(current.portableState);
    const suffixSource = (deps.randomUUID ?? randomUUID)();
    if (typeof suffixSource !== "string" || !/^[a-f0-9-]{32,64}$/iu.test(suffixSource)) {
      fail("SESSION-CLEANUP-PRIVATIZE-RANDOM", "cleanup privatization temporary-name source is invalid");
    }
    const temporary = join(
      dirname(current.path),
      `.${basename(current.path)}.session-cleanup-privatize-${suffixSource.replaceAll("-", "")}.tmp`,
    );
    temporaryRecord = writeExclusiveSynced(temporary, stateBytes, 0o600);
    if (sha256(readPhysicalFile(current.path, "Pipeline machine state")) !== current.stateSha256) {
      fail("SESSION-CLEANUP-PRIVATIZE-CAS", "cleanup privatization State preimage changed");
    }
    renameSync(temporary, current.path);
    temporaryRecord = null;
    stateCommitted = true;
    fsyncDirectory(dirname(current.path));

    const readback = observeMachineState(current.root, spawn);
    const privateReadback = readPrivateCleanupBinding(current.root, { spawn }).binding;
    if (readback.stateSha256 !== sha256(stateBytes)
      || !validatePortablePipelineState(readback.state).ok
      || privateReadback?.featureId !== current.featureId
      || canonicalJson(privateReadback?.sessionCleanup) !== canonicalJson(current.leakedBinding)) {
      fail("SESSION-CLEANUP-PRIVATIZE-READBACK", "cleanup privatization readback is invalid", { committed: true });
    }
    const auditSha256 = current.mode === "owner-observation-recovery"
      ? writePrivateCleanupPrivatizationAudit(current.root, {
        planSha256: actualPlanSha256,
        beforeStateSha256: current.stateSha256,
        afterStateSha256: readback.stateSha256,
        bindingSha256: current.privateBindingSha256,
        now: deps.now ?? (() => new Date().toISOString()),
        spawn,
      })
      : null;
    return {
      schema: SESSION_CLEANUP_PRIVATIZATION_APPLY_SCHEMA,
      status: "applied",
      root: readback.root,
      stateSha256: readback.stateSha256,
      planSha256: actualPlanSha256,
      portable: true,
      mutated: true,
      ...(auditSha256 === null ? {} : {
        recovery: "owner-observation-recovery",
        auditSha256,
      }),
    };
  } catch (error) {
    if (!stateCommitted && temporaryRecord) {
      try { unlinkOwned(temporaryRecord); } catch {}
    }
    if (error instanceof KickoffError) throw error;
    fail("SESSION-CLEANUP-PRIVATIZE-WRITE", "cleanup privatization failed", {
      committed: privateCommitted || stateCommitted,
    });
  } finally {
    releaseLock(lock);
  }
}

function closedReleaseProof(root, state, entry, entryIndex, spawn) {
  if (!isObject(entry)
    || typeof entry.id !== "string"
    || typeof entry.planPath !== "string"
    || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(entry.forCommit ?? "")
    || !isObject(entry.continuityClose)
    || entry.continuityClose.schema !== "pipeline.continuity-close.v0"
    || entry.continuityClose.featureId !== entry.id
    || !Number.isSafeInteger(entry.continuityClose.expectedRevision)
    || !validateClosedArtifact(root, entry.continuityClose.result)
    || !validateClosedArtifact(root, entry.continuityClose.closeEvidence)) return null;
  let result = null;
  for (const statePath of [...new Set([
    authorityPaths(root).state,
    NEUTRAL_STATE,
    LEGACY_STATE,
  ])]) {
    const candidate = spawn(
      "git",
      ["show", `${entry.forCommit}:${statePath}`],
      { cwd: root, encoding: "utf8", shell: false, maxBuffer: 2 * 1024 * 1024 },
    );
    if (isSuccessfulSpawn(candidate)) {
      result = candidate;
      break;
    }
  }
  if (!isSuccessfulSpawn(result)) return null;
  const raw = Buffer.from(String(result.stdout ?? ""), "utf8");
  let prior;
  try { prior = JSON.parse(raw); } catch { return null; }
  if (!isObject(prior)
    || prior.schema !== "pipeline.state.v0"
    || prior.activeFeature?.id !== entry.id
    || prior.activeFeature?.planPath !== entry.planPath
    || !isObject(prior.continuity)
    || prior.continuity.revision !== entry.continuityClose.expectedRevision
    || prior.continuity.authority?.result?.path !== entry.continuityClose.result.path
    || prior.continuity.authority?.result?.sha256 !== entry.continuityClose.result.sha256
    || !validateContinuityState(prior.continuity, entry.id).ok) return null;
  const sessionCleanup = prior.continuity.runtime.sessionCleanup ?? null;
  const closeRequestSha256 = canonicalSha256(entry.continuityClose);
  const closeEntrySha256 = canonicalSha256(entry);
  const proof = {
    schema: SESSION_CLEANUP_RELEASE_PROOF_SCHEMA,
    featureId: entry.id,
    continuityRevision: prior.continuity.revision,
    sessionCleanup: structuredClone(sessionCleanup),
    forCommit: entry.forCommit,
    preimageStateSha256: sha256(raw),
    closeRequestSha256,
    closeEntrySha256,
    closedEntryIndex: entryIndex,
  };
  return { prior, sessionCleanup, proof };
}

function sameReleaseProof(receipt, proof) {
  return isObject(receipt)
    && receipt.schema === SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA
    && receipt.featureId === proof.featureId
    && receipt.continuityRevision === proof.continuityRevision
    && canonicalJson(receipt.sessionCleanup) === canonicalJson(proof.sessionCleanup)
    && receipt.forCommit === proof.forCommit
    && receipt.preimageStateSha256 === proof.preimageStateSha256
    && receipt.closeRequestSha256 === proof.closeRequestSha256
    && receipt.closeEntrySha256 === proof.closeEntrySha256;
}

export function observeSessionCleanupState(rootDir, spawn = defaultGitSpawn) {
  const observed = observeMachineState(rootDir, spawn);
  const { state } = observed;
  if (!isObject(state.activeFeature)
    || typeof state.activeFeature.id !== "string"
    || !isObject(state.continuity)) {
    if (isObject(state.activeFeature) && state.continuity === undefined) {
      if (!validDesignTransitionState(state)) {
        fail("SESSION-CLEANUP-STATE-MALFORMED", "Pipeline machine state cannot prove a cleanup descriptor");
      }
      if (observed.privateBinding !== null) {
        const discardedEntry = Array.isArray(state.discardedFeatures)
          ? state.discardedFeatures.find((entry) => entry.id === observed.privateBinding.featureId)
          : undefined;
        if (!discardedEntry) {
          fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup binding exists for a non-bindable design state");
        }
        return {
          ...observed,
          mode: "active",
          revision: null,
          activeFeatureId: state.activeFeature.id,
          sessionCleanup: null,
          orphanBinding: observed.privateBinding,
          discardedEntry,
        };
      }
      return {
        ...observed,
        mode: "active",
        revision: null,
        activeFeatureId: state.activeFeature.id,
        sessionCleanup: null,
      };
    }
    // BOTH transition shapes, exactly as the projection's own check at the
    // other call site already accepts both. A `discard-feature` deliberately
    // never writes to `closedFeatures` (pipeline-state.mjs, and the comment on
    // validDiscardedTransitionState), so a discard as the MOST RECENT
    // transaction leaves `closedFeatures.at(-1).closedAt` pointing at some
    // earlier close while `updatedAt` carries the discard's own timestamp --
    // an equality validClosedTransitionState can never satisfy. Accepting only
    // the closed shape here therefore made a perfectly ordinary discard an
    // unrecoverable dead end: SESSION-CLEANUP-STATE-MALFORMED, readiness
    // `partial`, and every pipeline script on that repository refused --
    // including the recovery the refusal itself named. Confirmed live in a
    // consumer project 2026-08-28 (incident report S56, B6); the fix belongs
    // here at the call site, not in validClosedTransitionState, whose
    // narrowness is deliberate and is relied on elsewhere.
    if (!validClosedTransitionState(observed.root, state) && !validDiscardedTransitionState(observed.root, state)) {
      fail("SESSION-CLEANUP-STATE-MALFORMED", "Pipeline machine state cannot prove a cleanup descriptor");
    }
    if (observed.neutral && observed.privateBinding !== null) {
      return {
        ...observed,
        mode: "closed",
        revision: null,
        activeFeatureId: observed.privateBinding.featureId,
        sessionCleanup: observed.privateBinding.sessionCleanup,
        releaseProof: null,
        released: false,
      };
    }
    // `?? []`: a repository whose only transition is a discard carries no
    // `closedFeatures` array at all (validDiscardedTransitionState admits its
    // absence), and there is nothing to derive a release proof from -- an
    // empty candidate set, not a crash.
    const candidates = (state.closedFeatures ?? [])
      .map((entry, index) => closedReleaseProof(observed.root, state, entry, index, spawn))
      .filter((entry) => entry !== null);
    const bound = candidates.filter((entry) => entry.sessionCleanup !== null);
    if (bound.length > 1) {
      fail("SESSION-CLEANUP-RELEASE-AMBIGUOUS", "multiple closed cleanup bindings remain provable");
    }
    if (bound.length === 0) {
      return {
        ...observed,
        mode: "closed",
        revision: null,
        activeFeatureId: null,
        sessionCleanup: null,
        releaseProof: null,
        released: false,
      };
    }
    const candidate = bound[0];
    const receipts = Array.isArray(state.cleanupReleases) ? state.cleanupReleases : [];
    const releaseReceipt = receipts.find((receipt) => sameReleaseProof(receipt, candidate.proof)) ?? null;
    return {
      ...observed,
      mode: "closed",
      revision: candidate.prior.continuity.revision,
      activeFeatureId: candidate.prior.activeFeature.id,
      sessionCleanup: candidate.sessionCleanup,
      releaseProof: candidate.proof,
      released: releaseReceipt !== null,
      releaseReceipt,
    };
  }
  const validation = validateContinuityState(state.continuity, state.activeFeature.id);
  if (!validation.ok) {
    fail("SESSION-CLEANUP-CONTINUITY-INVALID", `continuity state rejected cleanup binding (${validation.code})`);
  }
  if (observed.privateBinding !== null
    && observed.privateBinding.featureId !== state.activeFeature.id) {
    if (state.continuity?.runtime?.sessionCleanup === null) {
      const discardedEntry = Array.isArray(state.discardedFeatures)
        ? state.discardedFeatures.find((entry) => entry.id === observed.privateBinding.featureId)
        : undefined;
      if (discardedEntry) {
        return {
          ...observed,
          mode: "active",
          revision: state.continuity.revision,
          activeFeatureId: state.activeFeature.id,
          sessionCleanup: null,
          orphanBinding: observed.privateBinding,
          discardedEntry,
        };
      }
    }
    fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup binding names a different active feature");
  }
  return {
    ...observed,
    mode: "active",
    revision: state.continuity.revision,
    activeFeatureId: state.activeFeature.id,
    sessionCleanup: observed.neutral
      ? observed.privateBinding?.sessionCleanup ?? null
      : state.continuity.runtime.sessionCleanup ?? null,
  };
}

/**
 * Read the exact persisted cleanup tuple and its CAS preimage without writing.
 * The owner nonce remains solely in the repository-private descriptor.
 */
export function readOnboardingSessionCleanupBinding({ rootDir, spawn = defaultGitSpawn } = {}) {
  const observed = observeSessionCleanupState(rootDir, spawn);
  const privateReceiptObservation = observed.neutral
    ? observePrivateCleanupReleaseReceipt(observed.root, { spawn })
    : { status: "absent", sha256: null, receipt: null };
  const privateReleaseReceipt = privateReceiptObservation.receipt;
  const closedEntry = observed.mode === "closed" ? observed.state.closedFeatures?.at(-1) : undefined;
  const coordinatorClose = closedEntry?.coordinatorClose;
  const isOrphanReceipt = privateReleaseReceipt?.schema === PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA;
  const matchingDiscarded = isOrphanReceipt
    ? observed.state.discardedFeatures?.find((entry) => entry.id === privateReleaseReceipt.featureId)
    : undefined;
  const orphanReceiptConflict = isOrphanReceipt
    && observed.neutral
    && (matchingDiscarded === undefined || privateReleaseReceipt.stateSha256 !== observed.stateSha256);
  const closedReceiptConflict = !isOrphanReceipt && observed.neutral && observed.mode === "closed"
    && observed.privateBinding === null && privateReceiptObservation.status === "valid"
    && (privateReleaseReceipt.featureId !== closedEntry?.id
      || privateReleaseReceipt.stateSha256 !== observed.stateSha256
      || coordinatorClose === undefined
      || privateReleaseReceipt.coordinatorCloseSha256 !== canonicalSha256(coordinatorClose));
  const privateReceiptConflict = isOrphanReceipt ? orphanReceiptConflict : closedReceiptConflict;
  const privateReceiptInvalid = privateReceiptObservation.status === "invalid" || privateReceiptConflict;
  const status = observed.mode === "active"
    ? (observed.orphanBinding
      ? "orphan-bound"
      : (observed.revision === null
        ? "design-unbound"
        : observed.sessionCleanup === null ? "unbound" : "bound"))
    : observed.neutral && observed.privateBinding === null && privateReceiptInvalid
      ? "closed-receipt-invalid"
    : (isOrphanReceipt && !orphanReceiptConflict && observed.privateBinding === null)
      ? "released"
    : observed.released
      ? "released"
      : observed.sessionCleanup === null
        ? "closed-unbound"
        : "closed-bound";
  return {
    schema: SESSION_CLEANUP_BIND_SCHEMA,
    status,
    root: observed.root,
    stateSha256: observed.stateSha256,
    revision: observed.revision,
    sessionCleanup: structuredClone(observed.sessionCleanup),
    ...(observed.orphanBinding ? { orphanBinding: structuredClone(observed.orphanBinding) } : {}),
    ...(observed.releaseProof ? { releaseProof: structuredClone(observed.releaseProof) } : {}),
    ...(observed.releaseReceipt ? {
      releasePlanSha256: observed.releaseReceipt.recoveryPlanSha256,
      closureReceiptSha256: observed.releaseReceipt.closureReceiptSha256,
    } : {}),
    ...(privateReceiptObservation.status !== "absent" ? {
      privateReceiptStatus: privateReceiptInvalid
        ? "invalid"
        : privateReceiptObservation.status,
      privateReceiptSha256: privateReceiptObservation.sha256,
    } : {}),
    ...(privateReleaseReceipt && !privateReceiptInvalid ? {
      releasePlanSha256: privateReleaseReceipt.recoveryPlanSha256,
      closureReceiptSha256: privateReleaseReceipt.closureReceiptSha256,
    } : {}),
    ...(privateReceiptObservation.status === "quarantined" ? {
      releasePlanSha256: privateReceiptObservation.quarantine.recoveryPlanSha256,
    } : {}),
    ...(coordinatorClose ? { coordinatorCloseSha256: canonicalSha256(coordinatorClose) } : {}),
  };
}

export function privateClosedReleaseContext(observed, closureReceiptSha256, recoveryPlanSha256, coordinatorCloseSha256) {
  const entry = observed.state.closedFeatures?.at(-1);
  if (!observed.neutral || observed.mode !== "closed" || !entry
    || observed.privateBinding === null
    || observed.privateBinding.featureId !== entry.id
    || entry.continuityClose === undefined
    || entry.coordinatorClose === undefined
    || entry.coordinatorClose.revision !== 2
    || entry.coordinatorClose.phase !== "feature-close-prepared"
    || canonicalSha256(entry.coordinatorClose) !== coordinatorCloseSha256
    || listActiveSessionDescriptors(observed.root).length !== 0) {
    fail("SESSION-CLEANUP-PRIVATE-RELEASE-CAS", "private closed cleanup release preimage changed");
  }
  const closure = inspectSessionClosure(observed.root, observed.privateBinding.sessionCleanup.sessionId, {
    expectedDescriptorSha256: observed.privateBinding.sessionCleanup.descriptorSha256,
  });
  if (closure.status !== "closed" || closure.receiptSha256 !== closureReceiptSha256) {
    fail("SESSION-CLEANUP-PRIVATE-RELEASE-CLOSURE", "private closed cleanup closure proof changed");
  }
  return {
    featureId: entry.id,
    stateSha256: observed.stateSha256,
    coordinatorCloseSha256,
    closureReceiptSha256,
    recoveryPlanSha256,
    bindingSha256: canonicalSha256(observed.privateBinding),
  };
}

export function privateClosedReleaseReplay(root, expectedStateSha256, closureReceiptSha256, recoveryPlanSha256, coordinatorCloseSha256, spawn) {
  const observed = observeSessionCleanupState(root, spawn);
  const privateReceipt = observePrivateCleanupReleaseReceipt(observed.root, { spawn });
  const receipt = privateReceipt.status === "valid" ? privateReceipt.receipt : null;
  const entry = observed.state.closedFeatures?.at(-1);
  if (observed.mode !== "closed" || observed.stateSha256 !== expectedStateSha256
    || observed.privateBinding !== null || receipt === null
    || entry?.id !== receipt.featureId
    || entry?.coordinatorClose === undefined
    || canonicalSha256(entry?.coordinatorClose) !== coordinatorCloseSha256
    || receipt.stateSha256 !== expectedStateSha256
    || receipt.closureReceiptSha256 !== closureReceiptSha256
    || receipt.recoveryPlanSha256 !== recoveryPlanSha256
    || receipt.coordinatorCloseSha256 !== coordinatorCloseSha256) return null;
  return observed;
}

export function quarantineClosedPrivateCleanupReleaseReceipt({
  rootDir,
  expectedStateSha256,
  expectedReceiptSha256,
  recoveryPlanSha256,
  deps = {},
} = {}) {
  if (!SHA256_RE.test(expectedStateSha256 ?? "")
    || !SHA256_RE.test(expectedReceiptSha256 ?? "")
    || !SHA256_RE.test(recoveryPlanSha256 ?? "")) {
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-RECOVERY", "private cleanup receipt recovery request is invalid");
  }
  const spawn = deps.spawn ?? defaultGitSpawn;
  const initial = observeSessionCleanupState(rootDir, spawn);
  if (!initial.neutral || initial.mode !== "closed" || initial.stateSha256 !== expectedStateSha256
    || initial.privateBinding !== null || listActiveSessionDescriptors(initial.root).length !== 0) {
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-CAS", "private cleanup receipt recovery preimage changed");
  }
  const entry = initial.state.closedFeatures?.at(-1);
  if (entry?.coordinatorClose?.revision !== 2
    || entry.coordinatorClose.phase !== "feature-close-prepared") {
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-CAS", "private cleanup receipt recovery has no exact coordinator close");
  }
  const archiveId = canonicalSha256({
    kind: "quarantined-private-release-receipt",
    recoveryPlanSha256,
    receiptSha256: expectedReceiptSha256,
  });
  const archivePath = join(
    privateCleanupPaths(initial.root, { spawn }).directory,
    `session-cleanup-release-receipt.${archiveId}.json`,
  );
  const replay = () => {
    if (!existsSync(archivePath)) return null;
    const bytes = assertPrivateCleanupFile(archivePath, "private cleanup release receipt quarantine");
    if (sha256(bytes) !== expectedReceiptSha256) return null;
    const marker = observePrivateCleanupReleaseReceipt(initial.root, { spawn });
    if (marker.status !== "quarantined"
      || marker.quarantine.stateSha256 !== expectedStateSha256
      || marker.quarantine.receiptSha256 !== expectedReceiptSha256
      || marker.quarantine.recoveryPlanSha256 !== recoveryPlanSha256) return null;
    const current = observeSessionCleanupState(initial.root, spawn);
    return current.neutral && current.mode === "closed"
      && current.stateSha256 === expectedStateSha256 && current.privateBinding === null
      && listActiveSessionDescriptors(current.root).length === 0 ? current : null;
  };
  const replayed = replay();
  if (replayed !== null) {
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA,
      status: "closed-unbound",
      root: replayed.root,
      stateSha256: replayed.stateSha256,
      revision: replayed.revision,
      sessionCleanup: null,
      mutated: false,
      storage: "private-runtime-quarantine",
    };
  }
  const token = `session-cleanup-private-receipt-${expectedStateSha256.slice(0, 32)}`;
  const lock = acquireLock(`${initial.path}.lock`, "pipeline.continuity-lock.v0", token, {
    nowMs: deps.nowMs ?? Date.now,
    lockStaleMs: deps.lockStaleMs ?? 30_000,
  });
  let committed = false;
  try {
    const current = observeSessionCleanupState(initial.root, spawn);
    const receipt = observePrivateCleanupReleaseReceipt(current.root, { spawn });
    if (!current.neutral || current.mode !== "closed" || current.stateSha256 !== expectedStateSha256
      || current.privateBinding !== null || listActiveSessionDescriptors(current.root).length !== 0
      || receipt.status === "absent" || receipt.sha256 !== expectedReceiptSha256) {
      fail("SESSION-CLEANUP-PRIVATE-RECEIPT-CAS", "private cleanup receipt recovery preimage changed");
    }
    if (existsSync(archivePath)) {
      const archived = assertPrivateCleanupFile(archivePath, "private cleanup release receipt quarantine");
      if (!archived.equals(receipt.bytes)) {
        fail("SESSION-CLEANUP-PRIVATE-RECEIPT-CAS", "private cleanup receipt quarantine archive changed");
      }
    } else {
      writeExclusiveSynced(archivePath, receipt.bytes, 0o600);
      fsyncDirectory(receipt.paths.directory);
      const archived = assertPrivateCleanupFile(archivePath, "private cleanup release receipt quarantine");
      if (!archived.equals(receipt.bytes)) {
        fail("SESSION-CLEANUP-PRIVATE-RECEIPT-READBACK", "private cleanup receipt quarantine archive readback failed", {
          committed: true,
        });
      }
    }
    let key;
    if (existsSync(receipt.paths.key)) {
      key = assertPrivateCleanupFile(receipt.paths.key, "private cleanup binding key");
      if (key.length !== 32) fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding key is malformed");
    } else {
      key = randomBytes(32);
      writeExclusiveSynced(receipt.paths.key, key, 0o600);
      fsyncDirectory(receipt.paths.directory);
    }
    const core = {
      schema: PRIVATE_SESSION_CLEANUP_RELEASE_QUARANTINE_SCHEMA,
      stateSha256: expectedStateSha256,
      receiptSha256: expectedReceiptSha256,
      recoveryPlanSha256,
      quarantinedAt: (deps.now ?? (() => new Date().toISOString()))(),
    };
    if (!canonicalIsoTimestamp(core.quarantinedAt)) {
      fail("SESSION-CLEANUP-PRIVATE-RECEIPT-RECOVERY", "private cleanup receipt quarantine timestamp is invalid");
    }
    const marker = { ...core, mac: cleanupBindingMac(core, key) };
    const temporary = `${receipt.paths.releaseReceipt}.${process.pid}.${randomUUID()}.tmp`;
    let temporaryRecord = null;
    try {
      temporaryRecord = writeExclusiveSynced(
        temporary,
        Buffer.from(`${JSON.stringify(marker)}\n`, "utf8"),
        0o600,
      );
      renameSync(temporary, receipt.paths.releaseReceipt);
      fsyncDirectory(receipt.paths.directory);
    } catch (error) {
      try { unlinkOwned(temporaryRecord); } catch {}
      throw error;
    }
    committed = true;
    const readback = replay();
    if (readback === null) {
      fail("SESSION-CLEANUP-PRIVATE-RECEIPT-READBACK", "private cleanup receipt recovery readback failed", {
        committed: true,
      });
    }
    return {
      schema: SESSION_CLEANUP_BIND_SCHEMA,
      status: "closed-unbound",
      root: readback.root,
      stateSha256: readback.stateSha256,
      revision: readback.revision,
      sessionCleanup: null,
      mutated: true,
      storage: "private-runtime-quarantine",
    };
  } catch (error) {
    if (error instanceof KickoffError) throw error;
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-RECOVERY", "private cleanup receipt recovery failed", { committed });
  } finally {
    releaseLock(lock);
  }
}
