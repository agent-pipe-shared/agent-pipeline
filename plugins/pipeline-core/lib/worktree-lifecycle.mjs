#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * Canonical pipeline-owned worktree placement plus session-owned temporary
 * resource registration/cleanup. This module never discovers deletion targets
 * from a prefix or glob: every destructive effect is driven by a mode-0600
 * manifest entry whose physical identity and canary are revalidated first.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, uptime } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { spawnSync } from "node:child_process";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { hasExpectedSpawnStatus, isSuccessfulSpawn } from "./successful-spawn.mjs";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";
import { LEGACY_SESSION_DESCRIPTOR_SCHEMA, ORPHAN_ARCHIVE_AUDIT_SCHEMA, ORPHAN_ARCHIVE_BY, ORPHAN_ARCHIVE_OWNER_STATUSES, ORPHAN_ARCHIVE_RESULT_SCHEMA, ORPHAN_ARCHIVE_STATUS_SCHEMA, SESSION_DESCRIPTOR_SCHEMA, SESSION_EXTERNAL_RETIREMENT_STATUS_SCHEMA, SESSION_OWNER_RUNTIME_SCHEMA, SESSION_OWNER_STATUS_SCHEMA, SESSION_RETIREMENT_STATUS_SCHEMA, SHA256, SIGNED_ROUTE_HINT, WIN32_BOOT_MINUTE_TOLERANCE, appendOrphanArchiveAudit, assertPrivateRegularFile, assureWindowsLocalDirectories, canonicalDetachedTarget, canonicalJson, cleanupManifestPath, cleanupReceiptPath, discoverRepository, ensurePrimaryBranchExclude, ensureSafeId, externalRetirementEligibility, fail, failWorktreeRecord, fileIdentity, fsyncDirectory, gitText, isInside, loadManifest, loadSessionDescriptor, localRoot, makeParentsPhysical, newWorktreeRecord, nowIso, orphanArchivePaths, ownerDigest, parseOrphanArchiveAudit, processExists, publishExclusiveFile, publishWorktreeRecord, rawSha256, repositoryHasActiveCleanupManifest, resolveCommit, runGit, sameIdentity, sessionDescriptorPath, verifyReadyWorktree, win32BootMinute, writeAtomic, writeManifest } from "./worktree-lifecycle-support.mjs";
import { allowedRootFor, assertExistingDirectoryOrFile, assertTemporaryClassification, classifyCleanupFailure, readCanary, removeRegisteredResource, resourceFingerprint, sanitizedCleanupReceipt } from "./worktree-lifecycle-cleanup.mjs";
import { assertOwnedDescriptorLifetimeCapacity, inspectOwnedSessionDescriptorClosure, inspectSignedDescriptorCustodyInputs, inspectSignedDescriptorCustodyRepository, ownedClosureKey, ownedClosureRead, ownedDescriptorClosures, prepareOwnedDescriptorClosure, publishOwnedDescriptorClosure, recordOwnedSessionCleanupCompletion, retainSourceCreatedDescriptorOwner, sourceCreatedDescriptorOwners } from "./worktree-lifecycle-custody.mjs";
export { CLEANUP_MANIFEST_SCHEMA, CLEANUP_RECEIPT_SCHEMA, LEGACY_SESSION_DESCRIPTOR_SCHEMA, ORPHAN_ARCHIVE_AUDIT_SCHEMA, ORPHAN_ARCHIVE_RESULT_SCHEMA, ORPHAN_ARCHIVE_STATUS_SCHEMA, SESSION_DESCRIPTOR_SCHEMA, SESSION_EXTERNAL_RETIREMENT_STATUS_SCHEMA, SESSION_OWNER_RUNTIME_SCHEMA, SESSION_OWNER_STATUS_SCHEMA, SESSION_RETIREMENT_STATUS_SCHEMA, WORKTREE_RECORD_SCHEMA, WorktreeLifecycleError, assureWindowsLocalDirectories, canonicalBranchTarget, canonicalDetachedTarget, canonicalJson, classifyActiveSessionDescriptors, discoverRepository, ensurePrimaryBranchExclude, inspectSessionClosure, isHookIdentityDescriptor, listActiveSessionDescriptors, loadSessionDescriptor, parseWorktreePorcelain, rawSha256, readOrphanArchiveAudit, runGit } from "./worktree-lifecycle-support.mjs";
export { HYGIENE_RECEIPT_SCHEMA, checkSessionHygiene, classifyCanonicalWorktree, createBranchWorktree, migrateBranchWorktree, parseStatusPorcelainPaths } from "./worktree-lifecycle-cleanup.mjs";
export { custodyInspectionStats, inspectOwnedSessionDescriptorClosure, inspectOwnedSessionDescriptorClosureHandle, inspectSignedDescriptorCustodyInputs, inspectSignedDescriptorCustodyRepository, observeOwnedSessionDescriptorClosureHandle, withCustodyTopologyScope } from "./worktree-lifecycle-custody.mjs";

function linuxProcessStartTicks(stat) {
  if (typeof stat !== "string" || !/^\d+ \(/u.test(stat)) return null;
  const closing = stat.lastIndexOf(")");
  if (closing < 0 || stat[closing + 1] !== " ") return null;
  const fields = stat.slice(closing + 2).trim().split(/\s+/u);
  return fields.length >= 20 && /^\d+$/u.test(fields[19] ?? "") ? fields[19] : null;
}

function localProcessStartIdentity(pid, platform = process.platform) {
  if (!Number.isSafeInteger(pid) || pid < 1 || platform !== "linux") return null;
  try {
    return linuxProcessStartTicks(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The advisory leg of `inspectSessionOwnerRuntime`, reached only when no process start identity is
 * available (every non-Linux host). It answers "live" (with `probable: true`) or "reused" ONLY for a
 * caller that opted in with `options.probableLiveness === true` on win32; every other caller keeps the
 * typed "unavailable" it always had, so retirement and orphan-archive decisions are never driven by a
 * probable status.
 */
function probableOwnerStatus(base, ownerRuntime, platform, options) {
  if (options?.probableLiveness !== true || platform !== "win32") return { ...base, status: "unavailable" };
  const current = win32BootMinute(options);
  if (current === null) return { ...base, status: "unavailable" };
  const sameBoot = Math.abs(Number(ownerRuntime.processStartId) - Number(current)) <= WIN32_BOOT_MINUTE_TOLERANCE;
  return sameBoot ? { ...base, status: "live", probable: true } : { ...base, status: "reused" };
}

function localProcessOwnerRuntime(pid = process.pid, options = {}) {
  const platform = options.platform ?? process.platform;
  let processStartId = localProcessStartIdentity(pid, platform);
  if (processStartId === null && platform === "win32" && Number.isSafeInteger(pid) && pid >= 1 && processExists(pid)) {
    processStartId = win32BootMinute(options);
  }
  return processStartId === null ? null : {
    schema: SESSION_OWNER_RUNTIME_SCHEMA,
    pid,
    processStartId,
  };
}

/** Create the local, non-committed capability used by all session cleanup calls. */
export function startSessionDescriptor(startPath, options = {}) {
  const repo = discoverRepository(startPath, options);
  const sessionId = options.sessionId ?? `session-${randomBytes(12).toString("hex")}`;
  ensureSafeId(sessionId, "session ID");
  const path = sessionDescriptorPath(repo, sessionId);
  if (existsSync(path)) fail("WT-SESSION-EXISTS", "session descriptor already exists");
  const ownerNonce = options.ownerNonce ?? randomBytes(32).toString("base64url");
  const descriptor = {
    schema: SESSION_DESCRIPTOR_SCHEMA,
    sessionId,
    primaryRoot: repo.primaryRoot,
    commonDir: repo.commonDir,
    createdAt: nowIso(options.now),
    ownerNonce,
    ownerNonceSha256: ownerDigest(ownerNonce),
    ownerRuntime: options.ownerRuntime === null ? null : localProcessOwnerRuntime(options.ownerPid ?? process.pid, options),
  };
  assertOwnedDescriptorLifetimeCapacity();
  writeAtomic(path, canonicalJson(descriptor));
  retainSourceCreatedDescriptorOwner(repo, path, descriptor);
  return {
    repo,
    path,
    sessionId,
    ownerNonce,
    descriptorSha256: rawSha256(readFileSync(path)),
  };
}

/**
 * Read the local liveness evidence of one descriptor without exposing its
 * nonce, process coordinates, or any runner conversation data. Legacy v1
 * descriptors deliberately remain unobserved rather than being guessed stale.
 */
export function inspectSessionOwnerRuntime(startPath, sessionId, options = {}) {
  const loaded = (options.loadSessionDescriptorFn ?? loadSessionDescriptor)(startPath, sessionId, options);
  const base = {
    schema: SESSION_OWNER_STATUS_SCHEMA,
    sessionId: loaded.sessionId,
    descriptorSha256: loaded.descriptorSha256,
  };
  if (loaded.descriptorSchema === LEGACY_SESSION_DESCRIPTOR_SCHEMA) {
    return { ...base, status: "unobserved" };
  }
  if (loaded.ownerRuntime === null) return { ...base, status: "unavailable" };
  let alive = true;
  try { process.kill(loaded.ownerRuntime.pid, 0); } catch (error) {
    if (error?.code === "ESRCH") alive = false;
    else return { ...base, status: "unavailable" };
  }
  if (!alive) return { ...base, status: "not-live" };
  const platform = options.platform ?? process.platform;
  const observedStartId = localProcessStartIdentity(loaded.ownerRuntime.pid, platform);
  if (observedStartId === null) return probableOwnerStatus(base, loaded.ownerRuntime, platform, options);
  return {
    ...base,
    status: observedStartId === loaded.ownerRuntime.processStartId ? "live" : "reused",
  };
}

/**
 * Determine whether an exact unbound descriptor may enter the explicit Human
 * recovery path. This exposes no nonce or process coordinate. A live or
 * unobservable V2 owner and every active cleanup manifest remain blocking;
 * legacy V1 descriptors are deliberately classified as Human-only
 * `unobserved` rather than guessed dead.
 */
export function inspectSessionRetirement(startPath, sessionId, options = {}) {
  const loaded = (options.loadSessionDescriptorFn ?? loadSessionDescriptor)(startPath, sessionId, options);
  const owner = inspectSessionOwnerRuntime(startPath, sessionId, {
    ...options,
    expectedDescriptorSha256: loaded.descriptorSha256,
  });
  const base = {
    schema: SESSION_RETIREMENT_STATUS_SCHEMA,
    sessionId: loaded.sessionId,
    descriptorSha256: loaded.descriptorSha256,
    ownerStatus: owner.status,
  };
  if (existsSync(cleanupManifestPath(loaded.repo, loaded.sessionId))) {
    return { ...base, status: "cleanup-required" };
  }
  if (owner.status === "live") return { ...base, status: "owner-live" };
  if (owner.status === "unavailable") return { ...base, status: "owner-unavailable" };
  return { ...base, status: "retirable" };
}

/**
 * Read-only proof for the exceptional case where an operator archived
 * registered disposable worktrees outside the repository before the normal
 * session owner could drain them.  It never treats a missing path as ordinary
 * cleanup: callers must surface and bind this exact proof to an explicit PO
 * recovery action.
 */
export function inspectExternallyArchivedSession(startPath, sessionId, options = {}) {
  const loaded = (options.loadSessionDescriptorFn ?? loadSessionDescriptor)(startPath, sessionId, options);
  const owner = inspectSessionOwnerRuntime(startPath, loaded.sessionId, {
    ...options,
    expectedDescriptorSha256: loaded.descriptorSha256,
  });
  const base = {
    schema: SESSION_EXTERNAL_RETIREMENT_STATUS_SCHEMA,
    sessionId: loaded.sessionId,
    descriptorSha256: loaded.descriptorSha256,
    ownerStatus: owner.status,
  };
  if (new Set(["live", "unavailable"]).has(owner.status)) return { ...base, status: "owner-active" };
  if (!existsSync(cleanupManifestPath(loaded.repo, loaded.sessionId))) return { ...base, status: "manifest-absent" };
  const manifest = loadManifest(loaded.repo, loaded.sessionId, loaded.ownerNonce);
  const eligibility = externalRetirementEligibility(loaded.repo, manifest.manifest);
  if (!eligibility.ok) return { ...base, status: "not-eligible", reason: eligibility.reason };
  return {
    ...base,
    status: "ready",
    manifestSha256: rawSha256(readFileSync(manifest.path)),
    resources: manifest.manifest.resources.map((resource) => ({
      resourceId: resource.resourceId,
      type: resource.type,
      classification: resource.contentClass,
    })),
  };
}

/**
 * Retire only the manifest whose missing resources were already externally
 * archived.  This does not delete a filesystem target; the receipt says so in
 * every outcome code and remains a normal completed closure for the exact
 * descriptor lifecycle.
 */
export function retireExternallyArchivedSession(startPath, fields, options = {}) {
  const loaded = loadSessionDescriptor(startPath, fields.sessionId, {
    ...options,
    expectedDescriptorSha256: fields.descriptorSha256 ?? options.expectedDescriptorSha256,
  });
  if (loaded.ownerNonce !== fields.ownerNonce) fail("WT-SESSION-OWNER", "session descriptor owner does not match");
  const releaseLock = acquireManifestLock(loaded.repo, loaded.sessionId, loaded.ownerNonce);
  try {
    const manifest = loadManifest(loaded.repo, loaded.sessionId, loaded.ownerNonce);
    const observedManifestSha256 = rawSha256(readFileSync(manifest.path));
    if (observedManifestSha256 !== fields.expectedManifestSha256) {
      fail("WT-EXTERNAL-RETIREMENT-PLAN", "external retirement manifest changed since planning");
    }
    const eligibility = externalRetirementEligibility(loaded.repo, manifest.manifest);
    if (!eligibility.ok) fail("WT-EXTERNAL-RETIREMENT-PLAN", "external retirement eligibility changed since planning");
    const receipt = sanitizedCleanupReceipt(loaded.sessionId, manifest.manifest.resources.map((resource) => ({
      ...resource,
      status: "removed",
      reason: "WT-EXTERNALLY-ARCHIVED",
    })), "complete", options.now);
    const receiptPath = cleanupReceiptPath(loaded.repo, loaded.sessionId);
    if (existsSync(receiptPath)) fail("WT-SESSION-CLOSED", "a completed cleanup receipt already closes this session ID");
    writeAtomic(receiptPath, canonicalJson(receipt));
    unlinkSync(manifest.path);
    fsyncDirectory(dirname(manifest.path));
    return { receipt, receiptPath };
  } finally {
    releaseLock();
  }
}

/** Remove a descriptor only after the exact holder has finished cleanup. */
export function retireSessionDescriptor(startPath, fields, options = {}) {
  const loaded = loadSessionDescriptor(startPath, fields.sessionId, {
    ...options,
    expectedDescriptorSha256: fields.descriptorSha256 ?? options.expectedDescriptorSha256,
  });
  if (loaded.ownerNonce !== fields.ownerNonce) fail("WT-SESSION-OWNER", "session descriptor owner does not match");
  if (existsSync(cleanupManifestPath(loaded.repo, fields.sessionId))) {
    fail("WT-SESSION-ACTIVE", "session descriptor cannot retire while cleanup manifest is active");
  }
  const releaseOwnedLock = existsSync(cleanupReceiptPath(loaded.repo, loaded.sessionId))
    ? acquireManifestLock(loaded.repo, loaded.sessionId, loaded.ownerNonce, { noReclamation: true })
    : null;
  try {
    const current = loadSessionDescriptor(startPath, loaded.sessionId, { ...options, expectedDescriptorSha256: loaded.descriptorSha256 });
    if (current.ownerNonce !== loaded.ownerNonce || existsSync(cleanupManifestPath(loaded.repo, loaded.sessionId)))
      fail("WT-SESSION-ACTIVE", "session descriptor retirement source changed");
    const ownedClosure = releaseOwnedLock ? prepareOwnedDescriptorClosure(current) : null;
    unlinkSync(current.path);
    fsyncDirectory(dirname(current.path));
    publishOwnedDescriptorClosure(current, ownedClosure);
    return { sessionId: current.sessionId, descriptorSha256: current.descriptorSha256 };
  } finally { if (releaseOwnedLock) releaseOwnedLock(); }
}

/**
 * Read-only eligibility of one exact descriptor for the zero-authority ARCHIVE
 * tier. Returns `{status: "eligible"}` or `{status: "refused", code, reason}`;
 * an unreadable, symlinked or hardlinked descriptor and a digest mismatch throw
 * (the descriptor loader's own typed codes).
 */
export function inspectOrphanArchiveEligibility(startPath, sessionId, options = {}) {
  const { requesterOwnerNonce, requesterSessionId, ...loadOptions } = options;
  const loaded = (loadOptions.loadSessionDescriptorFn ?? loadSessionDescriptor)(startPath, sessionId, loadOptions);
  const owner = inspectSessionOwnerRuntime(startPath, sessionId, {
    ...loadOptions,
    expectedDescriptorSha256: loaded.descriptorSha256,
  });
  const base = {
    schema: ORPHAN_ARCHIVE_STATUS_SCHEMA,
    sessionId: loaded.sessionId,
    descriptorSha256: loaded.descriptorSha256,
    ownerStatus: owner.status,
  };
  const refuse = (code, reason) => ({ ...base, status: "refused", code, reason: `${reason}; ${SIGNED_ROUTE_HINT}` });
  if (!ORPHAN_ARCHIVE_OWNER_STATUSES.has(owner.status)) {
    return refuse("WT-ORPHAN-ARCHIVE-OWNER-OBSERVABLE", `descriptor owner is observable (${owner.status})`);
  }
  if (existsSync(cleanupManifestPath(loaded.repo, sessionId))) {
    return refuse("WT-ORPHAN-ARCHIVE-AUTHORITY", "descriptor has a cleanup manifest (registered resources or temporary intents)");
  }
  const ownNonce = typeof requesterOwnerNonce === "string" && requesterOwnerNonce !== ""
    && timingSafeEqual(
      Buffer.from(rawSha256(Buffer.from(requesterOwnerNonce))),
      Buffer.from(rawSha256(Buffer.from(loaded.ownerNonce))),
    );
  if (ownNonce || requesterSessionId === sessionId) {
    return refuse("WT-ORPHAN-ARCHIVE-OWN-SESSION", "descriptor belongs to the requesting session");
  }
  const paths = orphanArchivePaths(loaded.repo, sessionId, loaded.descriptorSha256);
  let resume = false;
  if (existsSync(paths.target)) {
    const targetInfo = lstatSync(paths.target);
    const audited = parseOrphanArchiveAudit(paths.audit)
      .some((entry) => entry.sessionId === sessionId && entry.descriptorSha256 === loaded.descriptorSha256);
    if (targetInfo.isSymbolicLink() || !targetInfo.isFile() || !audited
      || rawSha256(readFileSync(paths.target)) !== loaded.descriptorSha256) {
      return refuse("WT-ORPHAN-ARCHIVE-TARGET-EXISTS", "an archive target already exists and is not the audited copy of this exact descriptor");
    }
    resume = true;
  }
  // PO decision 2026-10-04: the zero-authority archive is offered only while no
  // cleanup manifest is active for ANY session in the repository. Checked last so
  // the per-descriptor refusals above keep their own typed codes.
  if (repositoryHasActiveCleanupManifest(loaded.repo)) {
    return refuse("WT-ORPHAN-ARCHIVE-AUTHORITY", "a cleanup manifest is active for a session in this repository");
  }
  return { ...base, status: "eligible", resume };
}

/**
 * Archive (never delete) an orphaned zero-authority session descriptor without
 * a PO signature: exclusive-create `archived/<id>.<sha256>.json`, prove the
 * readback equals the original bytes, append one schema-closed audit record,
 * then remove the active name. Eligibility, the digest and the absence of any
 * manifest are re-proven immediately before the active name is removed.
 */
export function archiveOrphanSessionDescriptor(startPath, fields, options = {}) {
  const { sessionId, expectedDescriptorSha256, by, reason } = fields ?? {};
  ensureSafeId(sessionId, "session ID");
  if (typeof expectedDescriptorSha256 !== "string" || !SHA256.test(expectedDescriptorSha256)) {
    fail("WT-ORPHAN-ARCHIVE-ARGUMENT", "an exact expected descriptor sha256 is required");
  }
  if (typeof by !== "string" || !ORPHAN_ARCHIVE_BY.test(by)) {
    fail("WT-ORPHAN-ARCHIVE-ARGUMENT", "--by must name the operator (1..80 plain characters, no placeholder)");
  }
  if (typeof reason !== "string" || reason.trim() === "" || reason.length > 500
    || /[\u0000-\u001f\u007f]/u.test(reason) || /^<[^>]*>$/u.test(reason.trim())) {
    fail("WT-ORPHAN-ARCHIVE-ARGUMENT", "--reason must be a single-line explanation (1..500 characters, no placeholder)");
  }
  const repo = discoverRepository(startPath, options);
  const activePath = sessionDescriptorPath(repo, sessionId);
  const paths = orphanArchivePaths(repo, sessionId, expectedDescriptorSha256);
  const requester = { requesterOwnerNonce: fields.requesterOwnerNonce, requesterSessionId: fields.requesterSessionId };
  if (!existsSync(activePath)) {
    const audited = parseOrphanArchiveAudit(paths.audit)
      .find((entry) => entry.sessionId === sessionId && entry.descriptorSha256 === expectedDescriptorSha256);
    if (audited !== undefined && existsSync(paths.target) && lstatSync(paths.target).isFile()
      && rawSha256(readFileSync(paths.target)) === expectedDescriptorSha256) {
      return {
        schema: ORPHAN_ARCHIVE_RESULT_SCHEMA,
        status: "already-archived",
        sessionId,
        descriptorSha256: expectedDescriptorSha256,
        ownerStatus: audited.ownerStatus,
        archivePath: paths.target,
        mutated: false,
      };
    }
    fail("WT-SESSION-MISSING", "session descriptor is missing and no audited archive exists for the exact digest");
  }
  const verdict = inspectOrphanArchiveEligibility(startPath, sessionId, {
    ...options,
    ...requester,
    expectedDescriptorSha256,
  });
  if (verdict.status !== "eligible") fail(verdict.code, verdict.reason);
  const bytes = readFileSync(activePath);
  if (rawSha256(bytes) !== expectedDescriptorSha256) fail("WT-SESSION-DIGEST", "session descriptor digest changed before archiving");
  if (!verdict.resume) {
    publishExclusiveFile(paths.target, bytes);
    const published = lstatSync(paths.target);
    if (published.isSymbolicLink() || !published.isFile() || published.nlink !== 1
      || !readFileSync(paths.target).equals(bytes)) {
      fail("WT-ORPHAN-ARCHIVE-READBACK", "archived descriptor readback does not equal the original bytes");
    }
  }
  // TOCTOU: the active descriptor must still be the exact planned bytes with no manifest.
  loadSessionDescriptor(startPath, sessionId, { ...options, expectedDescriptorSha256 });
  if (existsSync(cleanupManifestPath(repo, sessionId)) || repositoryHasActiveCleanupManifest(repo)) {
    fail("WT-ORPHAN-ARCHIVE-AUTHORITY", `a cleanup manifest appeared before archiving; ${SIGNED_ROUTE_HINT}`);
  }
  if (!verdict.resume) {
    const entry = {
      schema: ORPHAN_ARCHIVE_AUDIT_SCHEMA,
      sessionId,
      descriptorSha256: expectedDescriptorSha256,
      ownerStatus: verdict.ownerStatus,
      by,
      reason,
      archivedAt: nowIso(options.now),
    };
    appendOrphanArchiveAudit(paths.audit, entry);
    const last = parseOrphanArchiveAudit(paths.audit).at(-1);
    if (JSON.stringify(last) !== JSON.stringify(entry)) {
      fail("WT-ORPHAN-ARCHIVE-READBACK", "archive audit record readback does not equal the appended record");
    }
  }
  unlinkSync(activePath);
  fsyncDirectory(dirname(activePath));
  return {
    schema: ORPHAN_ARCHIVE_RESULT_SCHEMA,
    status: "archived",
    sessionId,
    descriptorSha256: expectedDescriptorSha256,
    ownerStatus: verdict.ownerStatus,
    archivePath: paths.target,
    resumed: verdict.resume === true,
    mutated: true,
  };
}

function processIdentityAlive(pid, startId) {
  if (!Number.isSafeInteger(pid) || pid < 1 || typeof startId !== "string") return true;
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    return true;
  }
  try {
    return processStartIdentity(pid) === startId;
  } catch {
    // Unavailable Linux identity is not evidence that an owner is dead.
    return true;
  }
}

function validateVerifyRunLock(resource, { requireClosed = false } = {}) {
  const run = lstatSync(resource.physicalPath);
  const posixModeViolation = process.platform !== "win32" && ((run.mode & 0o077) !== 0
    || (typeof process.getuid === "function" && run.uid !== process.getuid()));
  const windowsInsecure = process.platform === "win32" && assessWindowsPrivatePath(resource.physicalPath).status !== "secure";
  if (!run.isDirectory() || run.isSymbolicLink() || realpathSync(resource.physicalPath) !== resolve(resource.physicalPath)
    || posixModeViolation || windowsInsecure) fail("WT-VERIFY-RUN-PRIVATE", "Verify run directory is not physical and owner-private");
  const lockPath = join(resource.physicalPath, "run.lock");
  if (!existsSync(lockPath)) fail("WT-VERIFY-RUN-LOCK", "Verify run lock is absent");
  assertPrivateRegularFile(lockPath, "WT-VERIFY-RUN-LOCK", "Verify run lock");
  let lock;
  try { lock = JSON.parse(readFileSync(lockPath, "utf8")); } catch { fail("WT-VERIFY-RUN-LOCK", "Verify run lock is malformed"); }
  const keys = ["schema", "runId", "pid", "processStartId", "owner", "status", "closedAt"];
  if (!lock || typeof lock !== "object" || Array.isArray(lock)
    || JSON.stringify(Object.keys(lock).sort()) !== JSON.stringify([...keys].sort())
    || lock.schema !== "pipeline.verify-run-lock.v1" || lock.runId !== basename(resource.physicalPath)
    || !Number.isSafeInteger(lock.pid) || lock.pid < 1 || typeof lock.processStartId !== "string"
    || !/^(?:\d+|pid-\d+)$/u.test(lock.processStartId) || lock.owner !== "current-os-user"
    || !new Set(["active", "closed"]).has(lock.status)
    || (lock.status === "active" ? lock.closedAt !== null
      : typeof lock.closedAt !== "string" || Number.isNaN(Date.parse(lock.closedAt)))) {
    fail("WT-VERIFY-RUN-LOCK", "Verify run lock binding is invalid");
  }
  if (lock.status === "active" && processIdentityAlive(lock.pid, lock.processStartId)) {
    fail("WT-VERIFY-RUN-ACTIVE", "Verify run still has a live exact writer");
  }
  if (requireClosed && lock.status !== "closed") fail("WT-VERIFY-RUN-INCOMPLETE", "Verify run is not terminally closed");
  return lock;
}

function acquireManifestLock(repo, sessionId, nonce, { noReclamation = false } = {}) {
  const manifestPath = cleanupManifestPath(repo, sessionId);
  const lockPath = `${manifestPath}.lock`;
  if (noReclamation && existsSync(lockPath)) fail("SDC-LOCK-HELD", "preexisting manifest lock cannot be reclaimed by custody");
  const expectedOwner = ownerDigest(nonce);
  const lockParent = dirname(lockPath);
  let existingLockAncestor = lockParent;
  while (!existsSync(existingLockAncestor)) existingLockAncestor = dirname(existingLockAncestor);
  const existingLockAncestorBeforeCreate = resolve(existingLockAncestor);
  mkdirSync(lockParent, { recursive: true, mode: 0o700 });
  if (realpathSync(lockParent) !== resolve(lockParent)) fail("WT-LOCAL-SYMLINK", "cleanup lock directory crosses a symlink");
  if (process.platform === "win32") assureWindowsLocalDirectories(existingLockAncestorBeforeCreate, lockParent, "WT-MANIFEST-LOCK");
  if (existsSync(lockPath)) {
    if (noReclamation) fail("SDC-LOCK-HELD", "custody never reclaims a preexisting lock");
    const stat = lstatSync(lockPath);
    const posixModeViolation = process.platform !== "win32" && (stat.mode & 0o077) !== 0;
    const windowsInsecure = process.platform === "win32" && assessWindowsPrivatePath(lockPath).status !== "secure";
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1 || posixModeViolation || windowsInsecure) {
      fail("WT-MANIFEST-LOCK", "cleanup writer lock is not a private regular file");
    }
    let stale;
    try { stale = JSON.parse(readFileSync(lockPath, "utf8")); } catch { fail("WT-MANIFEST-LOCK", "cleanup writer lock is malformed"); }
    if (stale.schema !== "pipeline.session-cleanup-lock.v1" || stale.sessionId !== sessionId
      || stale.ownerNonceSha256 !== expectedOwner || processIdentityAlive(stale.pid, stale.processStartId)) {
      fail("WT-MANIFEST-LOCK", "cleanup manifest has a live, foreign or untrusted writer lock");
    }
    unlinkSync(lockPath);
    fsyncDirectory(dirname(lockPath));
  }
  const lock = {
    schema: "pipeline.session-cleanup-lock.v1",
    sessionId,
    ownerNonceSha256: expectedOwner,
    pid: process.pid,
    processStartId: processStartIdentity(process.pid),
  };
  const bytes = canonicalJson(lock);
  const fd = openSync(lockPath, "wx", 0o600);
  try {
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  fsyncDirectory(dirname(lockPath));
  const custodyLockIdentity = noReclamation ? lstatSync(lockPath) : null;
  return () => {
    if (custodyLockIdentity) {
      assertPrivateRegularFile(lockPath, "SDC-LOCK-HELD", "custody manifest lock");
      const observed = lstatSync(lockPath);
      if (observed.dev !== custodyLockIdentity.dev || observed.ino !== custodyLockIdentity.ino || observed.mode !== custodyLockIdentity.mode || observed.nlink !== custodyLockIdentity.nlink) fail("SDC-LOCK-HELD", "custody lock identity changed");
    }
    if (!existsSync(lockPath) || rawSha256(readFileSync(lockPath)) !== rawSha256(bytes)) {
      fail("WT-MANIFEST-LOCK", "cleanup writer lock ownership changed");
    }
    unlinkSync(lockPath);
    fsyncDirectory(dirname(lockPath));
  };
}

// P0 2026-10-26: custody never reclaims a session-cleanup manifest lock (noReclamation above), so a hook process
// killed between acquiring and releasing one refused every later custody entry of that session with SDC-LOCK-HELD.
// The repair route observes such locks and retires only one that passes the checks the non-custody path applies
// before it reclaims: a private regular file, the lock schema, its own session id, the owner nonce of that
// session's descriptor, and a writer that is provably gone.
function cleanupLockFindings(repo) {
  const dir = join(localRoot(repo.commonDir), "session-cleanup", "active");
  if (!existsSync(dir)) return [];
  const findings = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json.lock")) continue;
    const sessionId = name.slice(0, -".json.lock".length);
    const path = join(dir, name);
    const finding = { sessionId, path: `.git/${relative(repo.commonDir, path).split(sep).join("/")}`, owner: "untrusted", pid: null };
    findings.push(finding);
    try {
      ensureSafeId(sessionId, "session ID");
      const stat = lstatSync(path);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1 || (process.platform !== "win32" && (stat.mode & 0o077) !== 0)) continue;
      const lock = JSON.parse(readFileSync(path, "utf8"));
      if (lock?.schema !== "pipeline.session-cleanup-lock.v1" || lock.sessionId !== sessionId || !Number.isSafeInteger(lock.pid) || lock.pid < 1
        || typeof lock.processStartId !== "string") continue;
      finding.pid = lock.pid;
      if (processIdentityAlive(lock.pid, lock.processStartId)) { finding.owner = "live"; continue; }
      let nonce = null;
      try { nonce = ownerDigest(loadSessionDescriptor(repo.primaryRoot, sessionId).ownerNonce); } catch { nonce = null; }
      if (nonce !== null && nonce === lock.ownerNonceSha256) finding.owner = "dead";
    } catch { /* an unreadable lock stays untrusted */ }
  }
  return findings;
}
/** Read-only: every session-cleanup manifest lock with its owner verdict (live, dead or untrusted). */
export function inspectSessionCleanupManifestLocks(startPath) {
  return cleanupLockFindings(discoverRepository(startPath));
}
/** Moves every lock whose owner is dead into `asideDir` (retained, never deleted); a live or untrusted one stays. */
export function retireDeadSessionCleanupManifestLocks(startPath, { asideDir }) {
  const repo = discoverRepository(startPath);
  const retired = [];
  for (const finding of cleanupLockFindings(repo)) {
    if (finding.owner !== "dead") continue;
    const path = `${cleanupManifestPath(repo, finding.sessionId)}.lock`;
    mkdirSync(asideDir, { recursive: true, mode: 0o700 });
    try { renameSync(path, join(asideDir, basename(path))); } catch (error) { if (error?.code === "ENOENT") continue; throw error; }
    fsyncDirectory(dirname(path));
    retired.push({ sessionId: finding.sessionId, pid: finding.pid });
  }
  return retired;
}

export function registerTemporaryIntent(startPath, fields, options = {}) {
  const repo = discoverRepository(startPath, options);
  const sessionId = ensureSafeId(fields.sessionId, "session ID");
  const resourceId = ensureSafeId(fields.resourceId, "resource ID");
  assertTemporaryClassification(fields);
  const releaseLock = acquireManifestLock(repo, sessionId, fields.ownerNonce);
  try {
  if (existsSync(cleanupReceiptPath(repo, sessionId))) {
    fail("WT-SESSION-CLOSED", "a completed cleanup receipt already closes this session ID");
  }
  const path = resolve(fields.path);
  const allowedRoot = allowedRootFor(repo, fields.type, path);
  if (!isInside(allowedRoot, path) || path === allowedRoot) fail("WT-TEMP-ROOT", "temporary path is not a child of its allowed root");
  const loaded = loadManifest(repo, sessionId, fields.ownerNonce, { create: true, now: options.now });
  if (loaded.manifest.resources.some((entry) => entry.resourceId === resourceId || entry.physicalPath === path)) {
    fail("WT-TEMP-DUPLICATE", "temporary resource is already registered");
  }
  const resource = {
    resourceId,
    type: fields.type,
    contentClass: fields.contentClass,
    soleCopy: false,
    cleanupPolicy: fields.cleanupPolicy,
    physicalPath: path,
    allowedRoot,
    status: "creating",
    creationIdentity: {
      pid: process.pid,
      processStartId: processStartIdentity(process.pid),
    },
    objectIdentity: null,
    canary: null,
    sealedTreeSha256: null,
    createdAt: nowIso(options.now),
  };
  const manifest = writeManifest(loaded.path, { ...loaded.manifest, resources: [...loaded.manifest.resources, resource] }, options.now);
  return { repo, path: loaded.path, manifest, resource };
  } finally {
    releaseLock();
  }
}

export function finalizeTemporaryResource(startPath, fields, options = {}) {
  const repo = discoverRepository(startPath, options);
  const releaseLock = acquireManifestLock(repo, fields.sessionId, fields.ownerNonce);
  try {
  const loaded = loadManifest(repo, fields.sessionId, fields.ownerNonce);
  const index = loaded.manifest.resources.findIndex((entry) => entry.resourceId === fields.resourceId);
  if (index < 0) fail("WT-TEMP-MISSING", "temporary resource intent is missing");
  const resource = loaded.manifest.resources[index];
  if (resource.status !== "creating") fail("WT-TEMP-PHASE", "temporary resource is not awaiting finalization");
  const physical = assertExistingDirectoryOrFile(resource.physicalPath, resource.type);
  if (physical !== resource.physicalPath) fail("WT-PATH-ALIAS", "temporary resource moved through an alias");
  if (!isInside(realpathSync(resource.allowedRoot), physical)) fail("WT-TEMP-ROOT", "temporary resource escaped its allowed root");
  const canary = readCanary(resource, fields.canaryRelative ?? (resource.type === "disposable-worktree" ? ".git" : null));
  const ready = {
    ...resource,
    status: "ready",
    objectIdentity: fileIdentity(resource.physicalPath),
    canary,
    sealedTreeSha256: resourceFingerprint(resource),
  };
  const resources = [...loaded.manifest.resources];
  resources[index] = ready;
  const manifest = writeManifest(loaded.path, { ...loaded.manifest, resources }, options.now);
  return { repo, path: loaded.path, manifest, resource: ready };
  } finally {
    releaseLock();
  }
}

export function sealTemporaryResource(startPath, fields, options = {}) {
  const repo = discoverRepository(startPath, options);
  const releaseLock = acquireManifestLock(repo, fields.sessionId, fields.ownerNonce);
  try {
  const loaded = loadManifest(repo, fields.sessionId, fields.ownerNonce);
  const index = loaded.manifest.resources.findIndex((entry) => entry.resourceId === fields.resourceId);
  if (index < 0) fail("WT-TEMP-MISSING", "temporary resource is not registered");
  const resource = loaded.manifest.resources[index];
  if (!new Set(["ready", "sealed"]).has(resource.status)) fail("WT-TEMP-PHASE", "temporary resource cannot be sealed in its current phase");
  const refreshScratch = options.refreshScratch === true;
  if (refreshScratch && (resource.status !== "sealed" || resource.type !== "scratch-directory")) {
    fail("WT-TEMP-PHASE", "only a sealed scratch directory may refresh its tree seal");
  }
  validateResourcePhysical(repo, resource, { requireCleanWorktree: false, allowScratchTreeRefresh: refreshScratch });
  const sealed = { ...resource, status: "sealed", sealedTreeSha256: resourceFingerprint(resource) };
  const resources = [...loaded.manifest.resources];
  resources[index] = sealed;
  const manifest = writeManifest(loaded.path, { ...loaded.manifest, resources }, options.now);
  return { repo, path: loaded.path, manifest, resource: sealed };
  } finally {
    releaseLock();
  }
}

/** Read back one sealed temporary resource before granting it to a host. */
export function inspectTemporaryResource(startPath, fields, options = {}) {
  const repo = discoverRepository(startPath, options);
  const releaseLock = acquireManifestLock(repo, fields.sessionId, fields.ownerNonce);
  try {
    const loaded = loadManifest(repo, fields.sessionId, fields.ownerNonce);
    const resource = loaded.manifest.resources.find((entry) => entry.resourceId === fields.resourceId);
    if (!resource) fail("WT-TEMP-MISSING", "temporary resource is not registered");
    if (resource.status !== "sealed") fail("WT-TEMP-PHASE", "temporary resource is not sealed for host use");
    validateResourcePhysical(repo, resource, { requireCleanWorktree: false });
    return { repo, path: loaded.path, resource: structuredClone(resource) };
  } finally {
    releaseLock();
  }
}

export function createDetachedWorktree(startPath, purpose, oidish, fields = {}, options = {}) {
  const repo = discoverRepository(startPath, options);
  const oid = resolveCommit(repo, oidish, options);
  const mapping = canonicalDetachedTarget(repo.primaryRoot, purpose, oid);
  if (existsSync(mapping.target)) fail("WT-TARGET-EXISTS", "canonical detached target already exists");
  const sessionId = ensureSafeId(fields.sessionId, "session ID");
  const ownerNonce = fields.ownerNonce;
  makeParentsPhysical(repo.primaryRoot, dirname(mapping.target));
  ensurePrimaryBranchExclude(repo);
  const record = newWorktreeRecord(repo, {
    lifecycle: "detached-operational",
    physicalPath: mapping.target,
    oid,
    purpose: mapping.purpose,
    sessionId,
  }, options.now);
  publishWorktreeRecord(repo, record);
  registerTemporaryIntent(repo.primaryRoot, {
    sessionId,
    ownerNonce,
    resourceId: fields.resourceId ?? `detached-${mapping.purpose}-${oid.slice(0, 12)}`,
    type: "disposable-worktree",
    contentClass: "disposable-control",
    soleCopy: false,
    cleanupPolicy: "remove-worktree",
    path: mapping.target,
  }, options);
  try {
    runGit(repo.primaryRoot, ["worktree", "add", "--detach", mapping.target, oid], options);
    const verified = verifyReadyWorktree(repo, mapping.target, { oid, ref: null });
    const ready = { ...record, revision: 1, status: "ready", identity: verified.identity, updatedAt: nowIso(options.now) };
    publishWorktreeRecord(repo, ready);
    finalizeTemporaryResource(repo.primaryRoot, {
      sessionId,
      ownerNonce,
      resourceId: fields.resourceId ?? `detached-${mapping.purpose}-${oid.slice(0, 12)}`,
      canaryRelative: ".git",
    }, options);
    return ready;
  } catch (error) {
    failWorktreeRecord(repo, record, error, options.now);
    throw error;
  }
}

function processStartIdentity(pid) {
  if (process.platform !== "linux") return `pid-${pid}`;
  let observed = null;
  try { observed = linuxProcessStartTicks(readFileSync(`/proc/${pid}/stat`, "utf8")); }
  catch { /* the required creation identity remains unavailable */ }
  if (observed === null) fail("WT-PROCESS-IDENTITY-UNAVAILABLE", "Linux process start identity is unavailable");
  return observed;
}

function validateResourcePhysical(repo, resource, { requireCleanWorktree = true, allowScratchTreeRefresh = false } = {}) {
  const physical = assertExistingDirectoryOrFile(resource.physicalPath, resource.type);
  if (physical !== resource.physicalPath || !isInside(realpathSync(resource.allowedRoot), physical)) {
    fail("WT-RESOURCE-ALIAS", "registered resource path no longer resolves exactly inside its allowed root");
  }
  if (!sameIdentity(resource.objectIdentity, fileIdentity(physical))) fail("WT-RESOURCE-IDENTITY", "registered resource identity changed");
  const canary = readCanary(resource, resource.canary.relativePath);
  if (canary.sha256 !== resource.canary.sha256) fail("WT-CANARY-DRIFT", "registered resource canary changed");
  if (resource.type === "scratch-directory" && !allowScratchTreeRefresh && resourceFingerprint(resource) !== resource.sealedTreeSha256) {
    fail("WT-RESOURCE-DRIFT", "registered scratch directory changed after sealing");
  }
  if (resource.type === "scratch-file" && resourceFingerprint(resource) !== resource.sealedTreeSha256) {
    fail("WT-RESOURCE-DRIFT", "registered scratch file changed after sealing");
  }
  if (resource.type === "verify-run-directory") validateVerifyRunLock(resource, { requireClosed: true });
  if (resource.type === "disposable-worktree") {
    const common = realpathSync(gitText(resource.physicalPath, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
    if (common !== repo.commonDir) fail("WT-COMMON-DIR-MISMATCH", "registered worktree changed repositories");
    if (requireCleanWorktree) {
      const dirty = runGit(resource.physicalPath, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).stdout;
      const ignored = runGit(resource.physicalPath, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"]).stdout;
      if (String(dirty).length > 0 || String(ignored).length > 0) fail("WT-WORKTREE-DIRTY", "registered worktree contains dirty, untracked or ignored data");
    }
  }
  return physical;
}

export function cleanupSession(startPath, fields, options = {}) {
  const repo = discoverRepository(startPath, options);
  const releaseLock = acquireManifestLock(repo, fields.sessionId, fields.ownerNonce);
  try {
  const ownedCleanupPreimage = observeOwnedSessionCleanupPreimage(repo, fields);
  if (options.allowAbsent === true && !existsSync(cleanupManifestPath(repo, fields.sessionId))) {
    const receipt = sanitizedCleanupReceipt(fields.sessionId, [], "complete", options.now);
    const receiptPath = cleanupReceiptPath(repo, fields.sessionId);
    if (existsSync(receiptPath)) fail("WT-SESSION-CLOSED", "a completed cleanup receipt already closes this session ID");
    writeAtomic(receiptPath, canonicalJson(receipt));
    recordOwnedSessionCleanupCompletion(repo, fields, receiptPath, ownedCleanupPreimage);
    return { ok: true, receipt, receiptPath };
  }
  const loaded = loadManifest(repo, fields.sessionId, fields.ownerNonce);
  const retainCompletedVerifyRun = options.retainCompletedVerifyRun === true;
  if (retainCompletedVerifyRun && (loaded.manifest.resources.length !== 1
    || loaded.manifest.resources[0].type !== "verify-run-directory"
    || !["ready", "sealed"].includes(loaded.manifest.resources[0].status))) {
    fail("WT-VERIFY-RUN-RETAIN-INELIGIBLE", "only one finalized verify-run directory may be retained while closing a session");
  }
  const preflight = [];
  for (const resource of loaded.manifest.resources) {
    if (resource.status === "removed") continue;
    if (resource.status === "cleanup-intent" && !existsSync(resource.physicalPath)) continue;
    if (resource.status === "creating") {
      // Intent is durable before physical scratch creation. A crash before or
      // during that materialization is still safe to drain by exact manifest
      // identity; no canary/tree claim exists at this phase.
      if (!existsSync(resource.physicalPath)) continue;
      try {
        const physical = assertExistingDirectoryOrFile(resource.physicalPath, resource.type);
        if (physical !== resource.physicalPath || !isInside(realpathSync(resource.allowedRoot), physical)) {
          fail("WT-RESOURCE-ALIAS", "creating resource path no longer resolves exactly inside its allowed root");
        }
        if (resource.type === "verify-run-directory") validateVerifyRunLock(resource);
      } catch (error) {
        preflight.push({ resourceId: resource.resourceId, code: classifyCleanupFailure(error) });
      }
      continue;
    }
    try {
      if (!new Set(["ready", "sealed", "cleanup-intent"]).has(resource.status)) fail("WT-TEMP-PHASE", "temporary resource is not cleanup-ready");
      validateResourcePhysical(repo, resource);
    } catch (error) {
      preflight.push({ resourceId: resource.resourceId, code: classifyCleanupFailure(error) });
    }
  }
  if (preflight.length > 0) {
    const resources = loaded.manifest.resources.map((resource) => {
      const blocked = preflight.find((entry) => entry.resourceId === resource.resourceId);
      return blocked ? { ...resource, reason: blocked.code } : resource;
    });
    return { ok: false, receipt: sanitizedCleanupReceipt(fields.sessionId, resources, "blocked", options.now), manifestPath: loaded.path };
  }

  let manifest = loaded.manifest;
  const inject = (step) => { if (options.faultInjector) options.faultInjector(step); };
  for (let index = 0; index < manifest.resources.length; index += 1) {
    let resource = manifest.resources[index];
    if (resource.status === "removed") continue;
    if (retainCompletedVerifyRun && resource.type === "verify-run-directory") {
      const resources = [...manifest.resources];
      resources[index] = { ...resource, status: "retained", reason: "WT-VERIFY-RUN-RETAINED", objectIdentity: null };
      manifest = writeManifest(loaded.path, { ...manifest, resources }, options.now);
      inject(`resource-retained:${resource.resourceId}`);
      continue;
    }
    if (resource.status !== "cleanup-intent") {
      const resources = [...manifest.resources];
      resource = { ...resource, status: "cleanup-intent", reason: null };
      resources[index] = resource;
      manifest = writeManifest(loaded.path, { ...manifest, resources }, options.now);
      inject(`cleanup-intent:${resource.resourceId}`);
    }
    if (existsSync(resource.physicalPath)) removeRegisteredResource(repo, resource);
    inject(`resource-removed:${resource.resourceId}`);
    const resources = [...manifest.resources];
    resources[index] = { ...resource, status: "removed", reason: null, objectIdentity: null };
    manifest = writeManifest(loaded.path, { ...manifest, resources }, options.now);
    inject(`resource-recorded:${resource.resourceId}`);
  }

  const receipt = sanitizedCleanupReceipt(fields.sessionId, manifest.resources, "complete", options.now);
  const receiptPath = cleanupReceiptPath(repo, fields.sessionId);
  writeAtomic(receiptPath, canonicalJson(receipt));
  unlinkSync(loaded.path);
  fsyncDirectory(dirname(loaded.path));
  recordOwnedSessionCleanupCompletion(repo, fields, receiptPath, ownedCleanupPreimage);
  return { ok: true, receipt, receiptPath };
  } finally {
    releaseLock();
  }
}

/**
 * Close the owning session for one completed Verify journal while retaining the
 * immutable journal directory for receipt reuse and failure diagnostics.
 */
export function releaseCompletedVerifyRunSession(startPath, fields, options = {}) {
  return cleanupSession(startPath, fields, { ...options, retainCompletedVerifyRun: true });
}


/** The exact registration lock namespace, with preexisting locks never reclaimed. */
export function withSignedDescriptorCustodyManifestLock(startPath, sessionId, operation, { archivedDescriptorSha256 = null } = {}) {
  const loaded = inspectSignedDescriptorCustodyInputs(startPath, sessionId, { archivedDescriptorSha256 });
  const release = acquireManifestLock(discoverRepository(startPath), sessionId, loaded.ownerNonce, { noReclamation: true });
  try { return operation(); } finally { release(); }
}

export function withOwnedSessionDescriptorClosureLock({repository,target},callback) {
  if(typeof callback!=='function'||inspectOwnedSessionDescriptorClosure({repository,target}).status!=='closed')
    fail('WT-OWNED-CLOSURE','unavailable source-owned closure');
  const prepared=ownedDescriptorClosures.get(ownedClosureKey(repository,target));
  const descriptor=JSON.parse(ownedClosureRead(prepared.repo,prepared.archivePath).bytes.toString('utf8'));
  const release=acquireManifestLock(prepared.repo,target.sessionId,descriptor.ownerNonce,{noReclamation:true});
  try {
    if(inspectOwnedSessionDescriptorClosure({repository,target}).status!=='closed')
      fail('WT-OWNED-CLOSURE-CAS','owned closure changed under manifest lock');
    const result=callback();
    if(result&&typeof result.then==='function')fail('WT-OWNED-CLOSURE','asynchronous closure lock callback');
    return result;
  } finally { release(); }
}

function observeOwnedSessionCleanupPreimage(repo,fields) {
  try {
    const loaded=loadSessionDescriptor(repo.primaryRoot,fields.sessionId);
    if(loaded.ownerNonce!==fields.ownerNonce)return null;
    const target={sessionId:loaded.sessionId,descriptorSha256:loaded.descriptorSha256,ownerNonceSha256:ownerDigest(loaded.ownerNonce)};
    const owner=sourceCreatedDescriptorOwners.get(ownedClosureKey(repo,target));
    if(!owner||owner.ownerNonce!==loaded.ownerNonce
        ||JSON.stringify(owner.ownerRuntime)!==JSON.stringify(localProcessOwnerRuntime()))return null;
    const original=ownedClosureRead(repo,loaded.path);
    return {repository:inspectSignedDescriptorCustodyRepository(repo.primaryRoot),
      target:{sessionId:fields.sessionId,descriptorSha256:loaded.descriptorSha256,
        ownerNonceSha256:ownerDigest(loaded.ownerNonce)},descriptorRef:original.ref};
  } catch { return null; }
}

export function observeOwnedSessionDescriptorOwnerHandle({repository,target}) {
  const actual = inspectSignedDescriptorCustodyRepository(repository?.primaryRoot);
  if (JSON.stringify(actual) !== JSON.stringify(repository))
    fail('WT-OWNED-CLOSURE-CAS', 'owner candidate changed');
  const owner = sourceCreatedDescriptorOwners.get(ownedClosureKey(actual,target));
  if (!owner || JSON.stringify(owner.target) !== JSON.stringify(target)
      || JSON.stringify(owner.ownerRuntime) !== JSON.stringify(localProcessOwnerRuntime()))
    fail('WT-OWNED-CLOSURE-UNAVAILABLE', 'actual source-created owner capability unavailable');
  return owner.handle;
}

