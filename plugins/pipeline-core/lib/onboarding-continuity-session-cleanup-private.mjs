// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-session-cleanup-private" (layer 1), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { NEUTRAL_STATE, validatePortablePipelineState } from "./project-authority.mjs";
import { listActiveSessionDescriptors, loadSessionDescriptor } from "./worktree-lifecycle.mjs";
import { HERE, KickoffError, SAFE_FEATURE_ID, SHA256_RE, absoluteProjectPath, assertPhysicalChain, authorityPaths, canonicalIsoTimestamp, canonicalJson, defaultGitSpawn, exactKeys, fail, fsyncDirectory, isObject, physicalRoot, readPhysicalFile, resolvePrivate, sha256, unlinkOwned, writeExclusiveSynced } from "./onboarding-continuity-support.mjs";

export const SESSION_CLEANUP_BIND_SCHEMA = "pipeline.codex-onboarding-session-cleanup-bind.v1";

export const SESSION_CLEANUP_RELEASE_PROOF_SCHEMA = "pipeline.session-cleanup-release-proof.v1";

export const SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA = "pipeline.session-cleanup-release-receipt.v1";

export const PRIVATE_SESSION_CLEANUP_BINDING_SCHEMA = "pipeline.private-session-cleanup-binding.v1";

export const PRIVATE_SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA = "pipeline.private-session-cleanup-release-receipt.v1";

export const PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA = "pipeline.private-session-cleanup-orphan-release-receipt.v1";

export const SESSION_CLEANUP_ORPHAN_RELEASE_PLAN_SCHEMA = "pipeline.session-cleanup-orphan-release-plan.v1";

export const PRIVATE_SESSION_CLEANUP_RELEASE_QUARANTINE_SCHEMA = "pipeline.private-session-cleanup-release-quarantine.v1";

export const SESSION_CLEANUP_PRIVATIZATION_PLAN_SCHEMA = "pipeline.session-cleanup-privatization-plan.v1";

export const SESSION_CLEANUP_PRIVATIZATION_APPLY_SCHEMA = "pipeline.session-cleanup-privatization-apply.v1";

export const PRIVATE_SESSION_CLEANUP_PRIVATIZATION_AUDIT_SCHEMA = "pipeline.private-session-cleanup-privatization-audit.v1";

export const PRIVATE_SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA = "pipeline.private-session-cleanup-privatization-confirmation.v1";

export const SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA = "pipeline.session-cleanup-privatization-confirmation.v1";

export const DEFAULT_SESSION_CLEANUP_SCRIPT = join(HERE, "..", "scripts", "session-cleanup.mjs");

export const SESSION_CLEANUP_BINDING_BASENAME = "session-cleanup-binding.json";

const SESSION_CLEANUP_KEY_BASENAME = "session-cleanup-binding.key";

const SESSION_CLEANUP_RELEASE_RECEIPT_BASENAME = "session-cleanup-release-receipt.json";

export const SESSION_CLEANUP_PRIVATIZATION_AUDIT_BASENAME = "session-cleanup-privatization-audit";

export const SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_BASENAME = "session-cleanup-privatization-confirmation";

export function privateCleanupPaths(root, { create = false, spawn = defaultGitSpawn } = {}) {
  const privateState = resolvePrivate(root, "local", { create, spawn });
  return {
    directory: privateState.directory,
    binding: join(privateState.directory, SESSION_CLEANUP_BINDING_BASENAME),
    key: join(privateState.directory, SESSION_CLEANUP_KEY_BASENAME),
    releaseReceipt: join(privateState.directory, SESSION_CLEANUP_RELEASE_RECEIPT_BASENAME),
    privatizationAudit: (planSha256) => join(
      privateState.directory,
      `${SESSION_CLEANUP_PRIVATIZATION_AUDIT_BASENAME}.${planSha256}.json`,
    ),
    privatizationConfirmation: (planSha256) => join(
      privateState.directory,
      `${SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_BASENAME}.${planSha256}.json`,
    ),
  };
}

export function assertPrivateCleanupFile(path, label) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1
    || (process.platform !== "win32" && (info.mode & 0o777) !== 0o600)) {
    fail("SESSION-CLEANUP-PRIVATE-UNSAFE", `${label} is unsafe`);
  }
  return readFileSync(path);
}

function cleanupBindingCore(value) {
  return {
    schema: value.schema,
    featureId: value.featureId,
    sessionCleanup: value.sessionCleanup,
    boundAt: value.boundAt,
  };
}

export function cleanupBindingMac(core, key) {
  return createHmac("sha256", key).update(canonicalJson(core)).digest("hex");
}

export function readPrivateCleanupBinding(root, { spawn = defaultGitSpawn } = {}) {
  let paths;
  try { paths = privateCleanupPaths(root, { spawn }); }
  catch { fail("SESSION-CLEANUP-PRIVATE-UNAVAILABLE", "private cleanup binding storage is unavailable"); }
  if (!existsSync(paths.binding) && !existsSync(paths.key)) return { binding: null, paths };
  if (!existsSync(paths.binding) && existsSync(paths.key)) {
    const key = assertPrivateCleanupFile(paths.key, "private cleanup binding key");
    if (key.length !== 32) fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding key is malformed");
    return { binding: null, paths };
  }
  if (!existsSync(paths.key)) {
    fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding storage is incomplete");
  }
  const key = assertPrivateCleanupFile(paths.key, "private cleanup binding key");
  if (key.length !== 32) fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding key is malformed");
  let bytes;
  let value;
  try {
    bytes = assertPrivateCleanupFile(paths.binding, "private cleanup binding");
    value = JSON.parse(bytes.toString("utf8"));
  }
  catch (error) {
    if (error instanceof KickoffError) throw error;
    fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding is malformed");
  }
  if (!exactKeys(value, new Set(["schema", "featureId", "sessionCleanup", "boundAt", "mac"]))
    || value.schema !== PRIVATE_SESSION_CLEANUP_BINDING_SCHEMA
    || typeof value.featureId !== "string" || value.featureId.length === 0
    || !isObject(value.sessionCleanup)
    || typeof value.sessionCleanup.sessionId !== "string"
    || !SHA256_RE.test(value.sessionCleanup.descriptorSha256 ?? "")
    || !canonicalIsoTimestamp(value.boundAt)
    || !SHA256_RE.test(value.mac ?? "")) {
    fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding has an invalid closed shape");
  }
  const expected = Buffer.from(cleanupBindingMac(cleanupBindingCore(value), key), "hex");
  const actual = Buffer.from(value.mac, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    fail("SESSION-CLEANUP-PRIVATE-AUTH", "private cleanup binding authentication failed");
  }
  return { binding: value, paths, bytes, sha256: sha256(bytes), key };
}

export function privateReleaseReceiptCore(value) {
  if (value.schema === PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA) {
    return {
      schema: value.schema,
      featureId: value.featureId,
      stateSha256: value.stateSha256,
      bindingSha256: value.bindingSha256,
      by: value.by,
      reason: value.reason,
      releasedAt: value.releasedAt,
    };
  }
  return {
    schema: value.schema,
    featureId: value.featureId,
    stateSha256: value.stateSha256,
    coordinatorCloseSha256: value.coordinatorCloseSha256,
    closureReceiptSha256: value.closureReceiptSha256,
    recoveryPlanSha256: value.recoveryPlanSha256,
    bindingSha256: value.bindingSha256,
    releasedAt: value.releasedAt,
  };
}

function privateReleaseQuarantineCore(value) {
  return {
    schema: value.schema,
    stateSha256: value.stateSha256,
    receiptSha256: value.receiptSha256,
    recoveryPlanSha256: value.recoveryPlanSha256,
    quarantinedAt: value.quarantinedAt,
  };
}

function parsePrivateReleaseQuarantine(bytes, key) {
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); } catch { return null; }
  if (!exactKeys(value, new Set([
    "schema", "stateSha256", "receiptSha256", "recoveryPlanSha256", "quarantinedAt", "mac",
  ]))
    || value.schema !== PRIVATE_SESSION_CLEANUP_RELEASE_QUARANTINE_SCHEMA
    || !SHA256_RE.test(value.stateSha256 ?? "")
    || !SHA256_RE.test(value.receiptSha256 ?? "")
    || !SHA256_RE.test(value.recoveryPlanSha256 ?? "")
    || !canonicalIsoTimestamp(value.quarantinedAt)
    || !SHA256_RE.test(value.mac ?? "")) return null;
  const expected = Buffer.from(cleanupBindingMac(privateReleaseQuarantineCore(value), key), "hex");
  const actual = Buffer.from(value.mac, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? value : null;
}

export function readPrivateCleanupReleaseReceipt(root, { spawn = defaultGitSpawn } = {}) {
  let paths;
  try { paths = privateCleanupPaths(root, { spawn }); }
  catch { fail("SESSION-CLEANUP-PRIVATE-UNAVAILABLE", "private cleanup receipt storage is unavailable"); }
  if (!existsSync(paths.releaseReceipt)) return { receipt: null, paths };
  if (!existsSync(paths.key)) fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup receipt key is missing");
  const key = assertPrivateCleanupFile(paths.key, "private cleanup binding key");
  if (key.length !== 32) fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding key is malformed");
  let value;
  try { value = JSON.parse(assertPrivateCleanupFile(paths.releaseReceipt, "private cleanup release receipt").toString("utf8")); }
  catch (error) {
    if (error instanceof KickoffError) throw error;
    fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup release receipt is malformed");
  }
  if (value.schema === PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA) {
    if (!exactKeys(value, new Set([
      "schema", "featureId", "stateSha256", "bindingSha256", "by", "reason", "releasedAt", "mac",
    ]))
      || typeof value.featureId !== "string" || value.featureId.length === 0
      || !SHA256_RE.test(value.stateSha256 ?? "")
      || !SHA256_RE.test(value.bindingSha256 ?? "")
      || typeof value.by !== "string" || value.by.trim().length === 0
      || typeof value.reason !== "string" || value.reason.trim().length === 0
      || !canonicalIsoTimestamp(value.releasedAt)
      || !SHA256_RE.test(value.mac ?? "")) {
      fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup release receipt has an invalid orphan shape");
    }
  } else if (!exactKeys(value, new Set([
    "schema", "featureId", "stateSha256", "coordinatorCloseSha256", "closureReceiptSha256",
    "recoveryPlanSha256", "bindingSha256", "releasedAt", "mac",
  ]))
    || value.schema !== PRIVATE_SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA
    || typeof value.featureId !== "string" || value.featureId.length === 0
    || !SHA256_RE.test(value.stateSha256 ?? "")
    || !SHA256_RE.test(value.coordinatorCloseSha256 ?? "")
    || !SHA256_RE.test(value.closureReceiptSha256 ?? "")
    || !SHA256_RE.test(value.recoveryPlanSha256 ?? "")
    || !SHA256_RE.test(value.bindingSha256 ?? "")
    || !canonicalIsoTimestamp(value.releasedAt)
    || !SHA256_RE.test(value.mac ?? "")) {
    fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup release receipt has an invalid closed shape");
  }
  const expected = Buffer.from(cleanupBindingMac(privateReleaseReceiptCore(value), key), "hex");
  const actual = Buffer.from(value.mac, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    fail("SESSION-CLEANUP-PRIVATE-AUTH", "private cleanup release receipt authentication failed");
  }
  return { receipt: value, paths };
}

export function observePrivateCleanupReleaseReceipt(root, { spawn = defaultGitSpawn } = {}) {
  let paths;
  try { paths = privateCleanupPaths(root, { spawn }); }
  catch { fail("SESSION-CLEANUP-PRIVATE-UNAVAILABLE", "private cleanup receipt storage is unavailable"); }
  if (!existsSync(paths.releaseReceipt)) {
    return { status: "absent", sha256: null, receipt: null, bytes: null, paths };
  }
  const bytes = assertPrivateCleanupFile(paths.releaseReceipt, "private cleanup release receipt");
  const receiptSha256 = sha256(bytes);
  if (existsSync(paths.key)) {
    const key = assertPrivateCleanupFile(paths.key, "private cleanup binding key");
    if (key.length !== 32) fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding key is malformed");
    const quarantine = parsePrivateReleaseQuarantine(bytes, key);
    if (quarantine !== null) {
      return {
        status: "quarantined",
        sha256: receiptSha256,
        receipt: null,
        quarantine,
        bytes,
        paths,
      };
    }
  }
  try {
    return {
      status: "valid",
      sha256: receiptSha256,
      receipt: readPrivateCleanupReleaseReceipt(root, { spawn }).receipt,
      bytes,
      paths,
    };
  } catch (error) {
    if (error instanceof KickoffError
      && new Set(["SESSION-CLEANUP-PRIVATE-AUTH", "SESSION-CLEANUP-PRIVATE-DAMAGED"]).has(error.code)) {
      return { status: "invalid", sha256: receiptSha256, receipt: null, bytes, paths };
    }
    throw error;
  }
}

export function archiveObservedPrivateCleanupReleaseReceipt(observed, archiveId) {
  if (observed.status === "absent" || !SHA256_RE.test(archiveId ?? "")) {
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-ARCHIVE", "private cleanup release receipt archive request is invalid");
  }
  const archivePath = join(
    observed.paths.directory,
    `session-cleanup-release-receipt.${archiveId}.json`,
  );
  if (existsSync(archivePath)) {
    const archivedBytes = assertPrivateCleanupFile(archivePath, "private cleanup release receipt archive");
    if (archivedBytes.equals(observed.bytes) && !existsSync(observed.paths.releaseReceipt)) return archivePath;
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-ARCHIVE", "private cleanup release receipt archive already exists");
  }
  try {
    renameSync(observed.paths.releaseReceipt, archivePath);
    fsyncDirectory(observed.paths.directory);
  } catch {
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-ARCHIVE", "private cleanup release receipt could not be archived");
  }
  const archivedBytes = assertPrivateCleanupFile(archivePath, "private cleanup release receipt archive");
  if (!archivedBytes.equals(observed.bytes) || existsSync(observed.paths.releaseReceipt)) {
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-ARCHIVE", "private cleanup release receipt archive readback failed", {
      committed: true,
    });
  }
  return archivePath;
}

function archivePrivateCleanupReleaseReceipt(root, { spawn = defaultGitSpawn } = {}) {
  const observed = observePrivateCleanupReleaseReceipt(root, { spawn });
  if (observed.status === "absent") return null;
  if (!new Set(["valid", "quarantined"]).has(observed.status)) {
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-ARCHIVE", "invalid private cleanup release receipt requires recovery");
  }
  return archiveObservedPrivateCleanupReleaseReceipt(
    observed,
    observed.receipt?.schema === PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA
      ? observed.sha256
      : observed.receipt?.recoveryPlanSha256 ?? observed.quarantine.recoveryPlanSha256,
  );
}

export function writePrivateCleanupReleaseReceipt(root, receipt, { spawn = defaultGitSpawn } = {}) {
  const observed = readPrivateCleanupReleaseReceipt(root, { spawn });
  if (observed.receipt !== null) {
    const expectedCore = privateReleaseReceiptCore(receipt);
    const observedCore = privateReleaseReceiptCore(observed.receipt);
    delete expectedCore.releasedAt;
    delete observedCore.releasedAt;
    if (canonicalJson(observedCore) === canonicalJson(expectedCore)) return observed.receipt;
    fail("SESSION-CLEANUP-PRIVATE-RECEIPT-CAS", "private cleanup release receipt changed");
  }
  const key = assertPrivateCleanupFile(observed.paths.key, "private cleanup binding key");
  if (key.length !== 32) fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding key is malformed");
  const core = privateReleaseReceiptCore(receipt);
  const value = { ...core, mac: cleanupBindingMac(core, key) };
  let record = null;
  try {
    record = writeExclusiveSynced(
      observed.paths.releaseReceipt,
      Buffer.from(`${JSON.stringify(value)}\n`, "utf8"),
      0o600,
    );
    fsyncDirectory(observed.paths.directory);
  } catch {
    try { unlinkOwned(record); } catch {}
    fail("SESSION-CLEANUP-PRIVATE-WRITE", "private cleanup release receipt could not be persisted");
  }
  const readback = readPrivateCleanupReleaseReceipt(root, { spawn }).receipt;
  if (canonicalJson(readback) !== canonicalJson(value)) {
    fail("SESSION-CLEANUP-PRIVATE-READBACK", "private cleanup release receipt readback failed", { committed: true });
  }
  return readback;
}

export function writePrivateCleanupBinding(root, featureId, sessionCleanup, {
  spawn = defaultGitSpawn,
  now = () => new Date().toISOString(),
  random = randomBytes,
} = {}) {
  const paths = privateCleanupPaths(root, { create: true, spawn });
  if (existsSync(paths.binding)) {
    fail("SESSION-CLEANUP-PRIVATE-CONFLICT", "private cleanup binding already exists");
  }
  archivePrivateCleanupReleaseReceipt(root, { spawn });
  let key;
  let createdKey = false;
  if (existsSync(paths.key)) {
    key = assertPrivateCleanupFile(paths.key, "private cleanup binding key");
    if (key.length !== 32) fail("SESSION-CLEANUP-PRIVATE-DAMAGED", "private cleanup binding key is malformed");
  } else {
    key = random(32);
    if (!Buffer.isBuffer(key) || key.length !== 32) {
      fail("SESSION-CLEANUP-PRIVATE-RANDOM", "private cleanup binding key generation failed");
    }
  }
  const core = {
    schema: PRIVATE_SESSION_CLEANUP_BINDING_SCHEMA,
    featureId,
    sessionCleanup: structuredClone(sessionCleanup),
    boundAt: now(),
  };
  const value = { ...core, mac: cleanupBindingMac(core, key) };
  try {
    if (!existsSync(paths.key)) {
      writeFileSync(paths.key, key, { mode: 0o600, flag: "wx" });
      createdKey = true;
    }
    writeFileSync(paths.binding, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: "wx" });
    fsyncDirectory(paths.directory);
  } catch {
    try { if (existsSync(paths.binding)) unlinkSync(paths.binding); } catch {}
    try { if (createdKey && existsSync(paths.key)) unlinkSync(paths.key); } catch {}
    fail("SESSION-CLEANUP-PRIVATE-WRITE", "private cleanup binding could not be persisted");
  }
  const readback = readPrivateCleanupBinding(root, { spawn });
  if (canonicalJson(readback.binding) !== canonicalJson(value)) {
    fail("SESSION-CLEANUP-PRIVATE-READBACK", "private cleanup binding readback failed", { committed: true });
  }
  return readback.binding;
}

export function promotedPrivateCleanupBinding(observed, featureId) {
  if (observed?.binding === null || !Buffer.isBuffer(observed?.key)
    || observed.key.length !== 32 || !SHA256_RE.test(observed.sha256 ?? "")
    || !SAFE_FEATURE_ID.test(featureId ?? "")) {
    fail("KICKOFF-PROMOTION-PRIVATE-BINDING", "private cleanup binding promotion input is invalid");
  }
  const core = {
    ...cleanupBindingCore(observed.binding),
    featureId,
  };
  return Buffer.from(`${JSON.stringify({ ...core, mac: cleanupBindingMac(core, observed.key) })}\n`, "utf8");
}

export function replacePromotedPrivateCleanupBinding(root, observed, expectedBeforeSha256, expectedAfterBytes, {
  spawn = defaultGitSpawn,
  suffix,
} = {}) {
  if (!SHA256_RE.test(expectedBeforeSha256 ?? "") || !Buffer.isBuffer(expectedAfterBytes)) {
    fail("KICKOFF-PROMOTION-PRIVATE-BINDING", "private cleanup binding promotion target is invalid");
  }
  if (observed.binding === null || observed.sha256 !== expectedBeforeSha256) {
    fail("KICKOFF-PROMOTION-CAS-DRIFT", "private cleanup binding preimage drifted");
  }
  if (typeof suffix !== "string" || !/^[a-f0-9]{32,64}$/iu.test(suffix)) {
    fail("KICKOFF-PROMOTION-PRIVATE-BINDING", "private cleanup binding temporary name is invalid");
  }
  const temporary = `${observed.paths.binding}.promotion-${suffix}.tmp`;
  let record;
  try {
    record = writeExclusiveSynced(temporary, expectedAfterBytes, 0o600);
    const current = readPrivateCleanupBinding(root, { spawn });
    if (current.binding === null || current.sha256 !== expectedBeforeSha256
      || canonicalJson(current.binding) !== canonicalJson(observed.binding)) {
      fail("KICKOFF-PROMOTION-CAS-DRIFT", "private cleanup binding preimage drifted");
    }
    renameSync(temporary, observed.paths.binding);
    record = null;
    fsyncDirectory(observed.paths.directory);
    const readback = readPrivateCleanupBinding(root, { spawn });
    if (readback.binding === null || !readback.bytes.equals(expectedAfterBytes)) {
      fail("KICKOFF-PROMOTION-PRIVATE-READBACK", "private cleanup binding readback failed", { committed: true });
    }
    return readback;
  } catch (error) {
    try { unlinkOwned(record); } catch {}
    if (error instanceof KickoffError) throw error;
    fail("KICKOFF-PROMOTION-PRIVATE-WRITE", "private cleanup binding temporary write failed");
  }
}

export function deletePrivateCleanupBinding(root, expected, { spawn = defaultGitSpawn } = {}) {
  const observed = readPrivateCleanupBinding(root, { spawn });
  if (observed.binding === null) return false;
  if (canonicalJson(observed.binding.sessionCleanup) !== canonicalJson(expected)) {
    fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup binding changed");
  }
  unlinkSync(observed.paths.binding);
  fsyncDirectory(observed.paths.directory);
  return true;
}

export function observeMachineState(rootDir, spawn = defaultGitSpawn, {
  allowNeutralCleanupLeak = false,
} = {}) {
  const root = physicalRoot(rootDir);
  const selectedState = authorityPaths(root).state;
  const path = absoluteProjectPath(root, selectedState, "Pipeline machine state");
  assertPhysicalChain(root, path, { leafMayBeAbsent: false });
  const raw = readPhysicalFile(path, "Pipeline machine state");
  let state;
  try {
    state = JSON.parse(raw.toString("utf8"));
  } catch {
    fail("SESSION-CLEANUP-STATE-MALFORMED", "Pipeline machine state is malformed");
  }
  if (!isObject(state) || state.schema !== "pipeline.state.v0") {
    fail("SESSION-CLEANUP-STATE-MALFORMED", "Pipeline machine state is malformed");
  }
  const neutral = selectedState === NEUTRAL_STATE;
  if (neutral) {
    const portability = validatePortablePipelineState(state);
    if (!portability.ok && !allowNeutralCleanupLeak) {
      fail("SESSION-CLEANUP-STATE-NONPORTABLE", "neutral Pipeline machine state contains private cleanup identity");
    }
  }
  const privateBindingObservation = neutral ? readPrivateCleanupBinding(root, { spawn }) : null;
  return {
    root,
    path,
    raw,
    state,
    stateSha256: sha256(raw),
    neutral,
    privateBinding: privateBindingObservation?.binding ?? null,
    privateBindingSha256: privateBindingObservation?.sha256 ?? null,
  };
}

export function observeSessionCleanupPrivatization(rootDir, spawn = defaultGitSpawn) {
  const observed = observeMachineState(rootDir, spawn, { allowNeutralCleanupLeak: true });
  if (!observed.neutral) {
    fail("SESSION-CLEANUP-PRIVATIZE-NEUTRAL-REQUIRED", "cleanup privatization requires neutral project State");
  }
  const portable = validatePortablePipelineState(observed.state);
  if (portable.ok) {
    return {
      ...observed,
      status: "noop",
      featureId: observed.state.activeFeature?.id ?? null,
      leakedBinding: null,
      portableState: observed.state,
    };
  }
  const leakedBinding = observed.state?.continuity?.runtime?.sessionCleanup;
  if (portable.path !== "$.continuity.runtime.sessionCleanup"
    || !isObject(leakedBinding)
    || !exactKeys(leakedBinding, new Set(["sessionId", "descriptorSha256"]))
    || typeof leakedBinding.sessionId !== "string"
    || leakedBinding.sessionId.length === 0
    || !SHA256_RE.test(leakedBinding.descriptorSha256 ?? "")
    || typeof observed.state.activeFeature?.id !== "string"
    || observed.state.activeFeature.id.length === 0) {
    fail("SESSION-CLEANUP-PRIVATIZE-SHAPE", "neutral cleanup leakage is not the exact migratable binding shape");
  }
  const portableState = structuredClone(observed.state);
  portableState.continuity.runtime.sessionCleanup = null;
  const sanitized = validatePortablePipelineState(portableState);
  if (!sanitized.ok) {
    fail("SESSION-CLEANUP-PRIVATIZE-SHAPE", "neutral State contains additional private cleanup identity");
  }
  if (observed.privateBinding !== null
    && (observed.privateBinding.featureId !== observed.state.activeFeature.id
      || canonicalJson(observed.privateBinding.sessionCleanup) !== canonicalJson(leakedBinding))) {
    fail("SESSION-CLEANUP-PRIVATE-CAS", "private cleanup binding conflicts with portable migration input");
  }
  let descriptorObservation = "available";
  let descriptors;
  try {
    descriptors = listActiveSessionDescriptors(observed.root, { spawn });
    if (descriptors.length !== 1
      || descriptors[0].sessionId !== leakedBinding.sessionId
      || descriptors[0].descriptorSha256 !== leakedBinding.descriptorSha256) {
      fail(
        "SESSION-CLEANUP-PRIVATIZE-DESCRIPTOR",
        "cleanup privatization requires exactly the bound active descriptor",
      );
    }
    loadSessionDescriptor(observed.root, leakedBinding.sessionId, {
      spawn,
      expectedDescriptorSha256: leakedBinding.descriptorSha256,
    });
  } catch (error) {
    if (error instanceof KickoffError) throw error;
    // An unavailable descriptor is not an ownership proof.  It can enter the
    // exceptional Human recovery only when the private MAC binding already
    // proves the exact feature/tuple.  Missing, replaced, or multiple
    // descriptors above remain typed hard stops rather than being inferred.
    if (observed.privateBinding === null || !SHA256_RE.test(observed.privateBindingSha256 ?? "")) {
      fail(
        "SESSION-CLEANUP-PRIVATIZE-DESCRIPTOR",
        "cleanup privatization active descriptor is unavailable or inconsistent",
      );
    }
    descriptorObservation = "unavailable";
  }
  return {
    ...observed,
    status: "ready",
    featureId: observed.state.activeFeature.id,
    leakedBinding,
    portableState,
    mode: descriptorObservation === "unavailable" ? "owner-observation-recovery" : "ordinary",
  };
}

export function sessionCleanupPrivatizationWriter(path) {
  if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path) {
    fail("SESSION-CLEANUP-PRIVATIZE-WRITER", "cleanup privatization writer path is invalid");
  }
  let info;
  try {
    info = lstatSync(path);
  } catch {
    fail("SESSION-CLEANUP-PRIVATIZE-WRITER", "cleanup privatization writer is unavailable");
  }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || realpathSync(path) !== path) {
    fail("SESSION-CLEANUP-PRIVATIZE-WRITER", "cleanup privatization writer is unsafe");
  }
  return path;
}

export function sessionCleanupPrivatizationPlanCore(observed, sessionCleanupScript) {
  return {
    schema: SESSION_CLEANUP_PRIVATIZATION_PLAN_SCHEMA,
    status: observed.status,
    root: observed.root,
    statePath: NEUTRAL_STATE,
    stateSha256: observed.stateSha256,
    featureId: observed.featureId,
    privateBindingStatus: observed.privateBinding === null ? "unbound" : "bound",
    mode: observed.mode ?? "noop",
    sessionCleanupScript,
  };
}

export function sessionCleanupPrivatizationApplyAction(sessionCleanupScript, root, planSha256, mode = "ordinary") {
  return {
    kind: "command",
    executable: "node",
    argv: [
      sessionCleanupScript,
      "apply-privatization",
      "--repo",
      root,
      "--plan-sha256",
      planSha256,
      "--activate",
    ],
    mutation: true,
    requiresConfirmation: true,
    executionBoundary: "host-authorized-wsl",
    expected: {
      schema: SESSION_CLEANUP_PRIVATIZATION_APPLY_SCHEMA,
      statuses: mode === "owner-observation-recovery" ? ["blocked"] : ["applied", "noop"],
    },
  };
}

export function sessionCleanupPrivatizationConfirmationAction(sessionCleanupScript, root, planSha256) {
  return {
    kind: "command",
    executable: "node",
    argv: [
      sessionCleanupScript,
      "confirm-privatization",
      "--repo",
      root,
      "--plan-sha256",
      planSha256,
      "--accept",
    ],
    mutation: true,
    requiresConfirmation: true,
    executionBoundary: "host-authorized-wsl",
    expected: {
      schema: SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA,
      statuses: ["confirmed"],
    },
  };
}
