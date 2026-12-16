// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { chatAttributionRecord } from "./chat-gate-ceremony.mjs";
import { confirmTrustAnchorKey, isRecognizedTrustAnchorKey, readCriticalHumanProofPolicy, verifyAgainstTrustAnchors } from "./critical-human-proof-policy.mjs";
import { isNeverLiftableKernelPath } from "./guard-maintenance-window.mjs";
import { loadProtectedTestPathRules, protectedTestPathRuleFor } from "./protected-test-paths.mjs";
import { verifyPoApprovalProof } from "./po-approval-proof.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { readSourceOwnedAuthorityContext, createSignedCleanupRequesterObserver } from "./session-requester-bridge.mjs";
import * as sessionAuthorityRegistry from "./session-authority-registry.mjs";
import { HumanGuardOverrideError, fail } from "./human-guard-override-patch-core.mjs";
import { CAPABILITY_SCHEMA, HGO_SIGNATURE_REASON, SHA256, canonical, controlPathTopology, exactKeys, git, key, object, safePrivateFile, secureDirectory, sha, storage, toolInputIdentitySha256, topology, writeExclusive } from "./human-guard-override-c34-1-core.mjs";
import { denialDigests, denialRationale, pluginIdentity, policyIdentity, repositoryObservation } from "./human-guard-override-c34-2-core.mjs";
import { capabilityPath, planPath, requestPath } from "./human-guard-override-c34-3-core.mjs";
import { appendAudit, hgoAuthorityPortByCommon, hgoLegacyAuthorityOperations, requireValidAuditState, validatedPlan } from "./human-guard-override-c34-4-core.mjs";
import { capabilityMac, hasAuthorizedAuditEntry, hgoAuthorityDirectory, hgoAuthorityFailure, hgoAuthorityInventory, hgoAuthorityPaths, hgoAuthorityPhysical, hgoAuthorityPlanning, hgoAuthorityRepository, hgoPlanningPublication, hgoPortCallbacks, hgoSweepBoundsState, validatedCapability, validatedRequest } from "./human-guard-override-c34-5-core.mjs";
import { briefedAuthorizationId, briefedTestIntent, buildHumanGuardOverrideSignatureIntent, canonicalBriefedTarget, hgoAuthorityAssociation, hgoAuthorityBriefed, hgoAuthorityDirectReservation, hgoAuthorityExecuting, hgoAuthorityObserved, hgoAuthorityOperation, hgoAuthorityOperations, hgoAuthorityPorts, hgoAuthorityReadHold, hgoAuthorityReference, prepareHumanGuardOverrideAuthorization, recognizedBriefedSigner, validatedDisclosureIndex } from "./human-guard-override-c34-6-core.mjs";
import { authorizeHumanGuardOverrideBySignature, hgoAuthorityTerminals, hgoAuthorityValidatedInventory, hgoRetiredExpired } from "./human-guard-override-c34-7-core.mjs";
import { consumeHumanGuardOverrideCore, createBriefedTestChangeAuthorization, readActiveBriefedTestAuthorizations } from "./human-guard-override-c34-8-core.mjs";

export { HGO_NATIVE_TARGET_PREIMAGES_SCHEMA, HGO_SIGNATURE_REASON } from "./human-guard-override-c34-1-core.mjs";
export { concurrentWorktreeAdvisory } from "./human-guard-override-c34-2-core.mjs";
export { LIFECYCLE_NEXT_ACTION_LINE_PREFIX, classifyNonLiftableGuardDenials } from "./human-guard-override-c34-3-core.mjs";
export { humanGuardAuditLockRecoveryLine, humanGuardRouteUnavailableReason, previewHumanGuardRecovery, readConsumedOverrideCapabilities, recordHumanGuardDenial } from "./human-guard-override-c34-5-core.mjs";
export { BRIEFED_TEST_AUTHORIZATION_SCHEMA, BRIEFED_TEST_CHANGE_KIND, briefedAuthorizationId, buildHumanGuardOverrideSignatureIntent, indexHumanGuardOverrideSelection, planHumanGuardOverride, prepareHumanGuardOverrideAuthorization, prepareHumanGuardOverrideForSignature, refreezeHumanGuardOverridePlan } from "./human-guard-override-c34-6-core.mjs";
export { authorizeHumanGuardOverride, authorizeHumanGuardOverrideBySignature, inspectHumanGuardOverrideAudit, observeHumanGuardOverrideGovernanceConsumption, repairHumanGuardOverrideAudit, verifyHumanGuardOverrideAudit } from "./human-guard-override-c34-7-core.mjs";
export { HGO_TRUST_ANCHOR_NEW_KEY_CONFIRMATION_REQUIRED, createBriefedTestChangeAuthorization, describeHumanGuardOverrideSelection, describeHumanGuardOverrideSignatureRequest, humanGuardOverrideInternals, isPipelineUserYamlOverrideIntent, readActiveBriefedTestAuthorizations } from "./human-guard-override-c34-8-core.mjs";
export { HumanGuardOverrideError, convertPatchEnvelopeToUnifiedDiff } from "./human-guard-override-patch-core.mjs";

const HGO_SIGNATURE_INTENT_KIND = "guard-override";

// AC-258 (unborn HEAD): the typed policy revision and the commit sentinel an intent over an
// unborn repository carries (see signatureIntentCandidate() below).
const HGO_SIGNATURE_INTENT_POLICY_REVISION_UNBORN = "human-guard-override-signature-v1-unborn";

const HGO_SIGNATURE_UNBORN_COMMIT_SENTINEL = "0".repeat(40);

// NVA-HGOHEAD-1: git's own well-known empty-tree object id. A freshly `git init`-ed
// repository with zero commits ("unborn HEAD") is a normal, expected git state, not
// a broken adapter -- but `git rev-parse HEAD` fails on it (exit 128) the exact same
// generic way it fails on a genuinely broken repository, so git()'s uniform HGO-GIT
// handling cannot tell the two apart by itself. This constant, together with a
// defined `head: null` sentinel below, gives the unborn state a fixed, reproducible
// observation instead of an uncaught crash.
const UNBORN_TREE_OID = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export { confirmTrustAnchorKey, isRecognizedTrustAnchorKey };

export function checkBriefedTestChangeAdmitted({
  rootDir,
  targetPath,
  briefingDigest = null,
  nowMs = Date.now(),
  spawn = spawnSync,
} = {}) {
  if (!targetPath) return { admitted: false, code: "NO-TARGET" };
  if (typeof briefingDigest !== "string" || briefingDigest.length === 0) {
    return { admitted: false, code: "BRIEFING-DIGEST-REQUIRED" };
  }
  if (!SHA256.test(briefingDigest)) {
    return { admitted: false, code: "BRIEFING-DIGEST-INVALID" };
  }
  const norm = canonicalBriefedTarget(rootDir, targetPath, spawn);
  if (norm === null) return { admitted: false, code: "TARGET-INVALID" };
  const active = readActiveBriefedTestAuthorizations({ rootDir, targetPath: norm, nowMs, spawn });
  if (active.length === 0) {
    return { admitted: false, code: "NO-AUTHORIZATION" };
  }
  const match = active.find((a) => a.briefingDigest === briefingDigest);
  if (match) return { admitted: true, authorization: match };
  return { admitted: false, code: "BRIEFING-DIGEST-MISMATCH" };
}

export function isBriefedTestChangeEligible(filePath, { rootDir = null, livePluginRoot = null } = {}) {
  if (typeof filePath !== "string" || filePath.trim() === "") return false;
  const normalized = filePath.replace(/\\/g, "/");
  if (rootDir) {
    try {
      if (isNeverLiftableKernelPath(filePath, { rootDir, livePluginRoot })) {
        return false;
      }
    } catch {}
  }
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/iu.test(normalized);
}

const hgoAuthorityExecutions = new WeakMap();

function hgoAuthorityFacts(inventory) {
  return Object.freeze(inventory.memberships.flatMap(row => row.sourceFacts));
}

function hgoAuthorityPathDigest(repository, path) {
  const local = relative(repository.commonDir, path);
  if (local.startsWith("..") || isAbsolute(local)) hgoAuthorityFailure("hgo:planning-outside-common");
  return sha(local.replace(/\\/gu, "/"));
}

export function isOwnedHumanGuardLegacyAuthorityOperation(handle, {primaryRoot, commonDir} = {}) {
  const data = handle && hgoLegacyAuthorityOperations.get(handle);
  if (!data || data.primaryRoot !== primaryRoot || data.commonDir !== commonDir) return false;
  try {
    const actual = controlPathTopology(data.primaryRoot);
    return actual.root === data.primaryRoot && actual.common === data.commonDir;
  } catch { return false; }
}

export function executeOwnedHumanGuardLegacyAuthorityOperation(handle) {
  const data = handle && hgoLegacyAuthorityOperations.get(handle);
  if (!data || data.executed || !isOwnedHumanGuardLegacyAuthorityOperation(handle, data)) hgoAuthorityFailure("hgo:legacy-operation-unowned");
  data.executed = true;
  return data.operation();
}

function isCanonicalRequestRoot(value) {
  return typeof value === "string" && value.length > 0 && !/[\0\r\n]/u.test(value)
    && (isAbsolute(value) || /^[A-Za-z]:[\\/]/u.test(value));
}

function hgoSweepSelection(repository, nowMs) {
  const before = hgoAuthorityInventory(repository), paths = before.paths;
  if (before.groups.get("locks").length) fail("HGO-SWEEP-HELD", "override locks require their original owning settlement");
  if (!before.groups.get("requests").length) return {before, eligible: []};
  const port = hgoAuthorityPortByCommon.get(repository.commonDir)
    ?? hgoPortCallbacks.createPort({repository});
  hgoAuthorityValidatedInventory(port, before);
  const audit = requireValidAuditState(paths, key(paths));
  const referenced = new Set();
  for (const row of before.groups.get("audit")) {
    if (dirname(row.path) !== paths.authorityHolds) continue;
    const {record} = hgoAuthorityReadHold(repository, row.path);
    if (!Array.isArray(record.preimageRefs) || record.preimageRefs.length > 4096) fail("HGO-SWEEP-HELD", "retained authority preimage inventory is unavailable");
    for (const ref of record.preimageRefs) {
      if (!exactKeys(ref, ["path", "sha256", "size"]) || !SHA256.test(ref.sha256 ?? "")
        || !Number.isSafeInteger(ref.size) || ref.size < 0 || typeof ref.path !== "string"
        || !ref.path.startsWith(".git/agent-pipeline/human-guard-overrides/")
        || ref.path.includes("\\") || ref.path.split("/").some(part => !part || part === "." || part === "..")) {
        fail("HGO-SWEEP-HELD", "retained authority preimage is outside its original scope");
      }
      referenced.add(ref.path);
    }
  }
  const capabilities = before.groups.get("capabilities").map(row => {
    // PF-53: a retired capability still holds its request back while it says armed.
    const retired = hgoRetiredExpired(row, nowMs);
    if (retired) return {requestSha256: retired.requestSha256, status: retired.status, retired: true};
    const value = validatedCapability(paths, row.path);
    if (!hasAuthorizedAuditEntry(paths, value)) fail("HGO-SWEEP-HELD", "capability has no authenticated original authorization");
    return value;
  });
  const eligible = [];
  for (const row of before.groups.get("requests")) {
    const digest = basename(row.path).slice(0, -5);
    const retired = hgoRetiredExpired(row, nowMs);
    if (retired) {
      if (isCanonicalRequestRoot(retired.root) && sha(retired) === digest && !referenced.has(row.ref.path)
          && !capabilities.some(value => value.requestSha256 === digest && value.status === "armed")) eligible.push(row);
      continue;
    }
    const request = validatedRequest(paths, digest, JSON.parse(row.bytes.toString("utf8")));
    const expiry = Date.parse(request.expiresAt);
    if (!isCanonicalRequestRoot(request.root) || !Number.isFinite(expiry)
        || new Date(expiry).toISOString() !== request.expiresAt) fail("HGO-SWEEP-REQUEST", "request root or canonical expiry is invalid");
    const matching = capabilities.filter(value => value.requestSha256 === digest);
    if (referenced.has(row.ref.path) || matching.some(value => value.status === "armed")) continue;
    const consumed = matching.length > 0 && matching.every(value => value.status === "consumed"
      && audit.ledger.entries.some(({event}) => event.type === "consumed"
        && event.requestSha256 === digest && event.planSha256 === value.planSha256 && event.at === value.consumedAt));
    if (expiry <= nowMs || consumed) eligible.push(row);
  }
  return {before, eligible};
}

function hgoSweepPhysicalUnlink(repository, row) {
  const observed = hgoAuthorityPhysical(repository, row.path, "requests"), original = safePrivateFile(row.path);
  if (canonical(observed.ref) !== canonical(row.ref) || canonical(observed.fact) !== canonical(row.fact)) fail("HGO-SWEEP-CAS", "request physical preimage changed");
  const parent = dirname(row.path), parentInfo = lstatSync(parent);
  hgoAuthorityDirectory(parent);
  const quarantineDirectory = mkdtempSync(join(parent, ".sweep-"));
  const createdDirectory = lstatSync(quarantineDirectory);
  let ownedDirectory = createdDirectory;
  let quarantine = join(quarantineDirectory, "request.json"), moved = false, removed = false;
  try {
    secureDirectory(quarantineDirectory);
    const securedDirectory = lstatSync(quarantineDirectory);
    for (const field of ["dev", "ino", "uid", "gid"]) if (securedDirectory[field] !== createdDirectory[field]) fail("HGO-SWEEP-CAS", "created quarantine directory changed");
    ownedDirectory = securedDirectory;
    if (!ownedDirectory.isDirectory() || ownedDirectory.isSymbolicLink() || realpathSync(quarantineDirectory) !== quarantineDirectory
        || ownedDirectory.uid !== original.uid || ownedDirectory.gid !== parentInfo.gid) fail("HGO-SWEEP-CAS", "quarantine custody is not the original owner");
    hgoAuthorityDirectory(parent);
    const currentParent = lstatSync(parent);
    for (const field of ["dev", "ino", "mode", "uid", "gid"]) if (currentParent[field] !== parentInfo[field]) fail("HGO-SWEEP-CAS", "original request namespace changed");
    const current = hgoAuthorityPhysical(repository, row.path, "requests"), named = safePrivateFile(row.path);
    for (const field of ["dev", "ino", "mode", "uid", "gid", "nlink", "size"]) if (named[field] !== original[field]) fail("HGO-SWEEP-CAS", "request changed before quarantine");
    if (canonical(current.ref) !== canonical(row.ref) || canonical(current.fact) !== canonical(row.fact)) fail("HGO-SWEEP-CAS", "request changed before quarantine");
    renameSync(row.path, quarantine); moved = true;
    const movedRow = hgoAuthorityPhysical(repository, quarantine, "requests"), movedInfo = safePrivateFile(quarantine);
    for (const field of ["dev", "ino", "mode", "uid", "gid", "nlink", "size"]) if (movedInfo[field] !== original[field]) fail("HGO-SWEEP-CAS", "quarantined request is not the original inode");
    if (movedRow.ref.sha256 !== row.ref.sha256 || movedRow.ref.size !== row.ref.size) fail("HGO-SWEEP-CAS", "quarantined request bytes changed");
    const finalDirectory = lstatSync(quarantineDirectory), finalInfo = safePrivateFile(quarantine);
    hgoAuthorityDirectory(parent);
    const finalParent = lstatSync(parent);
    for (const field of ["dev", "ino", "mode", "uid", "gid"]) if (finalParent[field] !== parentInfo[field]) fail("HGO-SWEEP-CAS", "original request namespace changed before removal");
    for (const field of ["dev", "ino", "mode", "uid", "gid"]) if (finalDirectory[field] !== ownedDirectory[field]) fail("HGO-SWEEP-CAS", "quarantine directory changed");
    for (const field of ["dev", "ino", "mode", "uid", "gid", "nlink", "size"]) if (finalInfo[field] !== original[field]) fail("HGO-SWEEP-CAS", "quarantined request changed before removal");
    if (hgoAuthorityPhysical(repository, quarantine, "requests").ref.sha256 !== row.ref.sha256) fail("HGO-SWEEP-CAS", "quarantined request content changed before removal");
    unlinkSync(quarantine); removed = true;
  } finally {
    const retainedDirectory = lstatSync(quarantineDirectory);
    if (!retainedDirectory.isDirectory() || retainedDirectory.isSymbolicLink() || realpathSync(quarantineDirectory) !== quarantineDirectory) fail("HGO-SWEEP-CAS", "quarantine cleanup path changed");
    for (const field of ["dev", "ino", "mode", "uid", "gid"]) if (retainedDirectory[field] !== ownedDirectory[field]) fail("HGO-SWEEP-CAS", "quarantine cleanup ownership changed");
    if (moved && !removed) {
      // Best-effort same-inode restoration only; never overwrite a replacement
      // or report a rollback when an interrupted prefix remains held.
      try {
        const held = safePrivateFile(quarantine);
        if (!existsSync(row.path) && held.dev === original.dev && held.ino === original.ino
            && held.mode === original.mode && held.uid === original.uid && held.gid === original.gid
            && held.nlink === original.nlink && held.size === original.size
            && hgoAuthorityPhysical(repository, quarantine, "requests").ref.sha256 === row.ref.sha256) {
          linkSync(quarantine, row.path); unlinkSync(quarantine);
        }
      } catch {}
    }
    rmdirSync(quarantineDirectory); // Empty own directory only; unexpected content is retained.
  }
}

function hgoSweepRequestsCore(rootDir) {
  const repo = topology(rootDir), repository = hgoAuthorityRepository(inspectSignedDescriptorCustodyRepository(repo.root));
  const nowMs = Date.now(), {before, eligible} = hgoSweepSelection(repository, nowMs);
  const originalCount = before.groups.get("requests").length;
  if (!eligible.length) return Object.freeze({status: "absent", removed: 0, retained: originalCount, remainingEligible: 0});
  const selected = eligible.slice(0, 61), removedPaths = new Set(), paths = before.paths;
  const inputSha256 = sha({entry: "sweep-requests", nowMs, refs: selected.map(row => row.ref), before: before.memberships});
  return hgoPlanningPublication({repo, paths, entry: "sweep-requests", intendedPath: selected[0].path,
    additionalPaths: selected.slice(1).map(row => row.path), inputSha256}, () => {
    const preLoop = hgoAuthorityInventory(repository);
    for (const [namespace, rows] of before.groups) {
      if (canonical(preLoop.groups.get(namespace).map(item => item.fact)) !== canonical(rows.map(item => item.fact))) {
        fail("HGO-SWEEP-CAS", "source inventory changed before request removal");
      }
    }
    for (const row of selected) {
      hgoSweepPhysicalUnlink(repository, row); removedPaths.add(row.path);
    }
    const current = hgoAuthorityInventory(repository);
    for (const [namespace, rows] of before.groups) {
      if (canonical(current.groups.get(namespace).map(item => item.fact)) !== canonical(rows.filter(item => !removedPaths.has(item.path)).map(item => item.fact))) fail("HGO-SWEEP-CAS", "request cleanup changed unowned source inventory");
    }
    appendAudit(paths, {type: "requests-swept", at: new Date(nowMs).toISOString(),
      requests: selected.map(row => ({requestSha256: basename(row.path).slice(0, -5), sourceSha256: row.ref.sha256, size: row.ref.size}))});
    requireValidAuditState(paths, key(paths));
    return Object.freeze({status: "swept", removed: selected.length, retained: originalCount - selected.length, remainingEligible: eligible.length - selected.length});
  });
}

export function sweepHumanGuardOverrideRequests({rootDir} = {}) {
  const lifted = hgoSweepBoundsState.lifted;
  hgoSweepBoundsState.lifted = true;
  try { return hgoSweepRequestsCore(rootDir); }
  catch (error) {
    if (error instanceof HumanGuardOverrideError) throw error;
    fail("HGO-SWEEP-CAS", "request cleanup did not complete; retain original ownership evidence");
  }
  finally { hgoSweepBoundsState.lifted = lifted; }
}

// AC-160: one-shot sweep. Repeats the same bounded, audited single-batch sweep (at most 61 requests
// per publication) until nothing eligible remains or HGO_SWEEP_ALL_MAX_RUNS publications ran.
// Only requests the single-batch selection already deems eligible (expired, not named by an armed
// capability) are ever removed; every batch keeps its own CAS, audit entry and validation.
const HGO_SWEEP_ALL_MAX_RUNS = 100;

export function sweepHumanGuardOverrideRequestsAll({rootDir} = {}) {
  let runs = 0, removed = 0, last = null;
  while (runs < HGO_SWEEP_ALL_MAX_RUNS) {
    last = sweepHumanGuardOverrideRequests({rootDir});
    if (last.status !== "swept") break;
    runs += 1; removed += last.removed;
    if (last.remainingEligible === 0) break;
  }
  const status = removed === 0 ? "absent" : last.remainingEligible === 0 ? "swept" : "partial";
  return Object.freeze({status, runs, removed, retained: last.retained, remainingEligible: last.remainingEligible});
}

function hgoAuthorityPrepare(port, requesterHandle, entry, input) {
  const {repository} = hgoAuthorityPorts.get(port), paths = hgoAuthorityPaths(repository);
  const association = hgoAuthorityAssociation(repository, requesterHandle);
  const fields = entry === "authorize-signature"
    ? ["pluginRoot", "requestSha256", "planSha256", "proofRef", "scriptPath", "authorSourceRoot"]
    : entry === "authorize-briefed" ? ["targetPath", "briefingDigest", "expiry", "mode", "reason", "proofRef"] : null;
  if (!fields || !exactKeys(input, fields)) hgoAuthorityFailure("hgo:operation-entry-input");
  const ownedInput = JSON.parse(canonical(input));
  const proofObservation = hgoAuthorityReference(repository, ownedInput.proofRef);
  const proof = JSON.parse(proofObservation.bytes.toString("utf8")), preimages = [proofObservation];
  let authorizationPath;
  if (entry === "authorize-signature") {
    if (!SHA256.test(ownedInput.requestSha256) || !SHA256.test(ownedInput.planSha256)
        || !isAbsolute(ownedInput.pluginRoot) || !isAbsolute(ownedInput.scriptPath)
        || !(ownedInput.authorSourceRoot === null || isAbsolute(ownedInput.authorSourceRoot))) hgoAuthorityFailure("hgo:signature-intent-input");
    const planFile = planPath(paths, ownedInput.requestSha256, ownedInput.authorSourceRoot);
    const planned = validatedPlan(planFile), request = validatedRequest(paths, ownedInput.requestSha256);
    if (planned.planSha256 !== ownedInput.planSha256 || request.root !== repository.primaryRoot) hgoAuthorityFailure("hgo:planned-source-binding");
    preimages.push(hgoAuthorityPhysical(repository, requestPath(paths, ownedInput.requestSha256), "requests"),
      hgoAuthorityPhysical(repository, planFile, "plans"));
    const prepared = prepareHumanGuardOverrideAuthorization({rootDir: repository.primaryRoot, ...ownedInput,
      reason: HGO_SIGNATURE_REASON});
    const intent = buildHumanGuardOverrideSignatureIntent({prepared, planned});
    const policy = readCriticalHumanProofPolicy(repository.primaryRoot);
    const anchors = policy.trustAnchor !== null ? [policy.trustAnchor] : policy.trustAnchors;
    if (!policy.ok || !Array.isArray(anchors) || !anchors.some(anchor => anchor?.publicKeySha256 === sha(proof.publicKey ?? ""))
        || !verifyAgainstTrustAnchors({intent, anchors, proof}).verified) hgoAuthorityFailure("hgo:actual-signature-policy");
    authorizationPath = join(paths.capabilities, `${ownedInput.planSha256}.json`);
  } else {
    if (ownedInput.mode !== "signature" || typeof ownedInput.reason !== "string") hgoAuthorityFailure("hgo:briefed-operation-mode");
    const intent = buildBriefedTestChangeAuthorizationIntent({rootDir: repository.primaryRoot, ...ownedInput});
    const signer = recognizedBriefedSigner(repository.primaryRoot, proof);
    if (!signer || !verifyPoApprovalProof({intent, trustPolicy: signer, proof}).verified) hgoAuthorityFailure("hgo:actual-briefed-proof");
    const target = canonicalBriefedTarget(repository.primaryRoot, ownedInput.targetPath);
    authorizationPath = join(paths.briefedAuthorizations, `${briefedAuthorizationId(target, ownedInput.briefingDigest)}.json`);
  }
  if (existsSync(authorizationPath)) hgoAuthorityFailure("hgo:authorization-already-retained");
  const preimageRefs = Object.freeze(preimages.map(row => row.ref)), inputSha256 = sha(ownedInput);
  const bindingSha256 = sha({repository, association, entry, inputSha256, preimageRefs});
  const handle = Object.freeze({});
  hgoAuthorityOperations.set(handle, {port, repository, association, entry, input: ownedInput, proof,
    inputSha256, bindingSha256, preimageRefs, preimageFacts: Object.freeze(preimages.map(row => row.fact)), authorizationPath,
    phase: "reserved", memberHandle: null, memberRef: null, holdPath: null});
  return {status: "prepared", operationHandle: handle, inputSha256, preimageRefs};
}

function hgoAuthorityCurrentReservedPublication(port, member) {
  const cursor = hgoAuthorityDirectReservation.getStore();
  if (!cursor || cursor.lifetime.active !== true) return null;
  const data = cursor.data;
  if (cursor.port !== port || data.port !== port
      || hgoAuthorityOperations.get(cursor.operationHandle) !== data
      || data.phase !== "reserved" || data.memberHandle !== null
      || data.memberRef !== null || data.holdPath !== null
      || member.phase !== "reserved" || member.releaseRef !== null
      || member.bindingSha256 !== data.bindingSha256
      || canonical(member.association) !== canonical(data.association)
      || canonical(member.kinds) !== canonical(["override", "armed-capability"])) return null;
  const repository = hgoAuthorityRepository(data.repository);
  if (canonical(cursor.repository) !== canonical(repository)
      || canonical(hgoAuthorityPorts.get(port)?.repository) !== canonical(repository)) return null;
  const sameBoundary = sessionAuthorityRegistry.withSessionAuthorityBoundary({repository},
    actualBoundary => actualBoundary === cursor.boundary);
  if (!sameBoundary) return null;
  const context = readSourceOwnedAuthorityContext({repository});
  if (context.status !== "bound") hgoAuthorityFailure("hgo:originating-source-context");
  const association = hgoAuthorityAssociation(repository, context.requesterHandle);
  if (canonical(association) !== canonical(data.association)
      || data.inputSha256 !== sha(data.input)
      || data.bindingSha256 !== sha({repository, association: data.association,
        entry: data.entry, inputSha256: data.inputSha256, preimageRefs: data.preimageRefs})) {
    hgoAuthorityFailure("hgo:reserved-publication-binding");
  }
  // Existing observation reopens each exact preimage and rejects arming effects.
  const observed = hgoAuthorityObserved(data);
  if (canonical(observed) !== canonical({association: member.association,
      kinds: member.kinds, phase: member.phase, bindingSha256: member.bindingSha256,
      sourceFacts: member.sourceFacts})) hgoAuthorityFailure("hgo:reserved-publication-source-drift");
  return data;
}

export function consumeHumanGuardOverride(input = {}) {
  return consumeHumanGuardOverrideCore(input);
}

// ---------------------------------------------------------------------------------
// D3: the commit capability of a signed feature-package reconcile (ADR point 3)
// ---------------------------------------------------------------------------------
// The signed apply writes the package manifest (and the Result file a reconcile ratifies); the pre-commit hook then
// refuses to commit a closed feature's `PB-CONTINUITY-*` files without a second override signature. The reconcile's own
// signature already binds those paths and bytes, so the apply deposits ONE capability, in the existing override
// journal (capabilities directory, audit ledger, HMAC), shaped to the hook's own commit-scope consumption
// (toolName Bash, `git commit`, pipelineCommitScope = { schema, head, indexTree, protectedPaths }, denial text
// "PB-GUARD-HOOKS: ... scope <sha>"; scripts/pre-commit-hook-install.mjs commitOverrideCourse). Nothing here is
// new binding logic: head and index tree bind HEAD and the exact staged paths and bytes, so any other path, any
// changed byte, a HEAD move or a tree change finds a different toolInputSha256 and is not admitted; the hook marks
// the capability consumed on first use (once); the window below bounds it in time.
export const RECONCILE_COMMIT_SCOPE_SCHEMA = "pipeline.pre-commit-protected-scope.v1";

export const RECONCILE_COMMIT_WINDOW_MS = 3_600_000;

const RECONCILE_COMMIT_CLASS = "reconcile-commit-scope";

const RECONCILE_COMMIT_HEAL_REPLAN = "run `pipeline-state.mjs continuity-result-bootstrap-plan` for a fresh signing command (a HEAD or tree change needs a fresh signature)";

function reconcileCommitFail(code, message, heal) {
  const error = new HumanGuardOverrideError(code, `${message}; heal: ${heal}`);
  error.heal = heal;
  throw error;
}

/**
 * Arms the commit capability for the files a signed reconcile wrote (`files`: `{ path, sha256 }`, the exact paths and
 * bytes). `dryRun: true` is the read-only precheck the apply runs BEFORE it consumes the proof: it only refuses what
 * would later make arming impossible (HGO-RC-FOREIGN-STAGED) and stages nothing. Returns `{ status: "armed" | "ready" |
 * "not-needed", ... }`; throws HumanGuardOverrideError with `.heal` (the one command that clears it) otherwise.
 */
export function armReconcileCommitCapability({
  rootDir, pluginRoot, files, reconcilePlanSha256 = null, approval = {}, dryRun = false,
  nowMs = Date.now(), windowMs = RECONCILE_COMMIT_WINDOW_MS, spawn = spawnSync,
} = {}) {
  if (!Array.isArray(files) || files.length === 0
    || files.some((file) => !object(file) || typeof file.path !== "string" || file.path === "" || !(dryRun ? file.sha256 === null || SHA256.test(file.sha256 ?? "") : SHA256.test(file.sha256 ?? "")))
    || !(dryRun || SHA256.test(reconcilePlanSha256 ?? ""))) {
    fail("HGO-RC-INPUT", "the reconcile commit capability needs the exact paths and sha256 digests of the files the signed apply wrote");
  }
  const repo = topology(rootDir, spawn);
  const run = (args) => spawn("git", args, { cwd: repo.root, encoding: "utf8", shell: false, timeout: 20000 });
  if (run(["rev-parse", "--verify", "-q", "HEAD"]).status !== 0) return { status: "not-needed", reason: "unborn-head" };
  const head = git(repo.root, ["rev-parse", "HEAD"], spawn);
  const paths = [];
  for (const file of files) {
    const absolute = resolve(repo.root, file.path);
    const rel = relative(repo.root, absolute).replace(/\\/gu, "/");
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) fail("HGO-RC-INPUT", `path ${file.path} is outside the repository`);
    if (!dryRun) {
      let onDisk;
      try { onDisk = sha(readFileSync(absolute)); } catch { onDisk = null; }
      if (onDisk !== file.sha256) {
        reconcileCommitFail("HGO-RC-BYTES", `${rel} no longer holds the bytes the signed apply wrote`, RECONCILE_COMMIT_HEAL_REPLAN);
      }
    }
    paths.push(rel);
  }
  // Only a file that differs from HEAD is part of the commit; one committed before the ceremony is not staged again.
  const changed = paths.filter((rel) => run(["cat-file", "-e", `HEAD:${rel}`]).status !== 0 || run(["diff", "--quiet", "HEAD", "--", rel]).status !== 0).sort();
  const staged = String(run(["diff", "--cached", "--name-only", "-z"]).stdout ?? "").split("\0").filter(Boolean);
  const foreign = staged.filter((rel) => !changed.includes(rel));
  if (foreign.length > 0) {
    reconcileCommitFail("HGO-RC-FOREIGN-STAGED", `the index already stages ${foreign.join(", ")}, which the signed reconcile does not own`,
      `git restore --staged -- ${foreign.join(" ")}`);
  }
  // The hook's own finding rule: a changed path with a protected-path rule that already has history (the first appearance
  // of a path is exempt in the hook). Gate-strength paths are not predicted here; they would carry another rule id.
  const { rules } = loadProtectedTestPathRules({ rootDir: repo.root });
  const findings = changed.map((rel) => ({ rel, rule: protectedTestPathRuleFor(rules, rel) }))
    .filter((row) => row.rule && String(run(["log", "--format=%H", "-1", "--", row.rel]).stdout ?? "").trim() !== "");
  if (findings.length === 0) return { status: "not-needed", reason: "no-protected-path", paths: changed };
  if (dryRun) return { status: "ready", paths: changed };
  if (run(["add", "--", ...changed]).status !== 0) reconcileCommitFail("HGO-RC-STAGE", "git add of the reconcile files failed", `git add -- ${changed.join(" ")}`);
  for (const rel of changed) {
    const indexed = String(run(["rev-parse", `:${rel}`]).stdout ?? "").trim();
    if (indexed === "" || indexed !== String(run(["hash-object", "--", rel]).stdout ?? "").trim()) {
      reconcileCommitFail("HGO-RC-BYTES", `${rel} changed while it was staged`, RECONCILE_COMMIT_HEAL_REPLAN);
    }
  }
  const protectedPaths = [...new Set(findings.map((row) => row.rel))].sort();
  const ruleIds = [...new Set(findings.map((row) => row.rule.id))].sort();
  const indexTree = git(repo.root, ["write-tree"], spawn);
  const scope = { schema: RECONCILE_COMMIT_SCOPE_SCHEMA, head, indexTree, protectedPaths };
  const scopeSha256 = createHash("sha256").update(JSON.stringify(scope)).digest("hex");
  const toolName = "Bash";
  const toolInput = { command: "git commit", pipelineCommitScope: scope };
  const denials = [{ guard: "pre-commit-hook", reason: `PB-GUARD-HOOKS: protected path(s) staged for commit; head ${head}; index tree ${indexTree}; paths ${protectedPaths.join(", ")}; rules ${ruleIds.join(", ")}; scope ${scopeSha256}` }];
  const store = storage(repo.common);
  const authorizedAt = new Date(nowMs).toISOString();
  const humanApproval = approval.mode === "signature" ? { mode: "signature-verified" } : chatAttributionRecord({ kind: "human-guard-override" });
  const reason = `signed feature-package reconcile ${reconcilePlanSha256}: commit exactly ${changed.join(", ")}`;
  const requestSha256 = sha({ kind: RECONCILE_COMMIT_CLASS, scopeSha256 });
  const selectionSha256 = sha({ kind: RECONCILE_COMMIT_CLASS, requestSha256, reconcilePlanSha256, proofSha256: approval.proofSha256 ?? null });
  const planSha256 = sha({ kind: RECONCILE_COMMIT_CLASS, selectionSha256, authorizedAt });
  const reasonSha256 = sha(Buffer.from(reason, "utf8"));
  const capabilityCore = {
    schema: CAPABILITY_SCHEMA, status: "armed", root: repo.root, requestSha256, planSha256, selectionSha256, reasonSha256,
    humanApproval, plugin: pluginIdentity(pluginRoot), repository: repositoryObservation(repo.root, spawn),
    signedCandidate: { commit: head, tree: git(repo.root, ["rev-parse", "HEAD^{tree}"], spawn) },
    toolName, toolInputSha256: toolInputIdentitySha256(toolName, toolInput), commandClass: RECONCILE_COMMIT_CLASS, externalReadOnly: false,
    denials: denialDigests(denials), policy: policyIdentity(repo.root, pluginRoot, denials),
    preview: { guardRationale: denialRationale(denials) }, eligiblePaths: protectedPaths, mode: "standard", authorSourceRoot: null,
    authorizedAt, expiresAt: new Date(nowMs + windowMs).toISOString(), consumedAt: null,
  };
  // A fresh store has no key until its first audit append creates it.
  if (!existsSync(store.audit)) appendAudit(store, { type: "store-opened", at: authorizedAt });
  const capability = { ...capabilityCore, mac: capabilityMac(key(store), capabilityCore) };
  const path = capabilityPath(store, planSha256);
  writeExclusive(path, Buffer.from(`${JSON.stringify(capability)}\n`, "utf8"));
  try {
    appendAudit(store, {
      type: "authorized", at: authorizedAt, requestSha256, planSha256, reasonSha256, selectionSha256, humanApproval,
      mode: capability.mode, authorSourceRoot: null, kind: RECONCILE_COMMIT_CLASS, reconcilePlanSha256, proofSha256: approval.proofSha256 ?? null,
    });
  } catch (error) { try { unlinkSync(path); } catch {} throw error; }
  return { status: "armed", planSha256, scopeSha256, paths: changed, protectedPaths, ruleIds, head, indexTree, expiresAt: capability.expiresAt };
}

export function isOwnedHumanGuardOverrideAuthorityProducerPort(port, {repository} = {}) {
  const data = hgoAuthorityPorts.get(port);
  if (!data) return false;
  try { return canonical(hgoAuthorityRepository(repository)) === canonical(data.repository); }
  catch { return false; }
}

export function createHumanGuardOverrideAuthorityProducerPort({repository: input} = {}) {
  const repository = hgoAuthorityRepository(input);
  const context = readSourceOwnedAuthorityContext({repository});
  let assurance = "physical-readback";
  if (context.status === "bound") {
    const observation = createSignedCleanupRequesterObserver({repository, requesterHandle: context.requesterHandle})({repository});
    if (observation.status !== "bound") hgoAuthorityFailure("hgo:source-context-unavailable");
    assurance = observation.requester.assurance === "controlled-unit-method" ? "controlled-unit-method" : "physical-readback";
  }
  const port = Object.freeze({
    prepareOperation({requesterHandle, entry, input}) {
      return hgoAuthorityPrepare(port, requesterHandle, entry, input);
    },
    async executeOperation({operationHandle, memberHandle, expectedMemberRef}) {
      const operation = hgoAuthorityOperation(port, operationHandle);
      if (operation.phase !== "reserved" || operation.memberHandle) hgoAuthorityFailure("hgo:execution-already-entered");
      sessionAuthorityRegistry.withSessionAuthorityBoundary({repository}, boundary => {
        if (typeof sessionAuthorityRegistry.inspectSourceOwnedSessionAuthorityMember !== "function") hgoAuthorityFailure("hgo:member-inspector-unavailable");
        sessionAuthorityRegistry.inspectSourceOwnedSessionAuthorityMember({boundary, producerPort: port,
          memberHandle, operationHandle, expectedMemberRef});
        hgoAuthorityObserved(operation); // physically reopen every preimage before the writer
        operation.memberHandle = memberHandle; operation.memberRef = {...expectedMemberRef};
      });
      // Exit common custody before the original owner body; its publication
      // helpers reacquire common before any producer-local mutation locks.
      const ownerResult = hgoAuthorityExecuting.run(operation, () => {
          if (operation.entry === "authorize-signature") {
            const {proofRef: ignored, ...input} = operation.input;
            return authorizeHumanGuardOverrideBySignature({rootDir: repository.primaryRoot, ...input, proof: operation.proof});
          }
          const {proofRef: ignored, ...input} = operation.input;
          return createBriefedTestChangeAuthorization({rootDir: repository.primaryRoot, ...input, proof: operation.proof});
        });
      return sessionAuthorityRegistry.withSessionAuthorityBoundary({repository}, boundary => {
        if (!["armed", "granted"].includes(ownerResult?.status) || !operation.holdPath) hgoAuthorityFailure("hgo:actual-publication-unavailable");
        const observed = hgoAuthorityObserved(operation);
        if (observed.phase !== "armed") hgoAuthorityFailure("hgo:actual-armed-readback");
        const advanced = sessionAuthorityRegistry.advanceSessionAuthorityMember({boundary, producerPort: port,
          memberHandle, expectedMemberRef, operationHandle});
        operation.memberRef = advanced.memberRef;
        const executionHandle = Object.freeze({});
        hgoAuthorityExecutions.set(executionHandle, {port, operationHandle, ownerResult});
        return {status: "executed", code: null, executionHandle, memberRef: {...operation.memberRef}, ownerResult,
          sourceRefs: [hgoAuthorityPhysical(repository, operation.authorizationPath,
            operation.entry === "authorize-briefed" ? "briefed-authorizations" : "capabilities").ref,
            hgoAuthorityPhysical(repository, operation.holdPath, "audit").ref]};
      });
    },
    async finishOperation({operationHandle, executionHandle, entry, input, expectedMemberRef}) {
      const operation = hgoAuthorityOperation(port, operationHandle), execution = hgoAuthorityExecutions.get(executionHandle);
      if (!execution || execution.port !== port || execution.operationHandle !== operationHandle || !operation.memberHandle) hgoAuthorityFailure("hgo:unowned-execution-terminal");
      return sessionAuthorityRegistry.withSessionAuthorityBoundary({repository}, boundary => {
        sessionAuthorityRegistry.inspectSourceOwnedSessionAuthorityMember({boundary, producerPort: port,
          memberHandle: operation.memberHandle, operationHandle, expectedMemberRef});
        const observed = hgoAuthorityObserved(operation);
        if (observed.phase !== "armed") hgoAuthorityFailure("hgo:terminal-replay-or-phase");
        if (operation.entry !== "authorize-briefed") {
          if (entry !== "consume" || !exactKeys(input, ["provider", "toolName", "toolInput", "denials"])) hgoAuthorityFailure("hgo:consume-terminal-input");
          const result = hgoAuthorityExecuting.run(operation, () => consumeHumanGuardOverride({rootDir: repository.primaryRoot,
            pluginRoot: operation.input.pluginRoot, ...input}));
          if (result?.status !== "consumed" || result.planSha256 !== operation.input.planSha256) hgoAuthorityFailure("hgo:actual-consumption-refused");
        } else {
          if (entry !== "revoke-briefed" || !exactKeys(input, ["expectedAuthorizationRef"])) hgoAuthorityFailure("hgo:revoke-terminal-input");
          const source = hgoAuthorityReference(repository, input.expectedAuthorizationRef, "briefed-authorizations");
          if (source.path !== operation.authorizationPath) hgoAuthorityFailure("hgo:revoke-foreign-authorization");
          const record = hgoAuthorityBriefed(repository, source.path), paths = hgoAuthorityPaths(repository);
          appendAudit(paths, {type: "briefed-revoked", at: new Date().toISOString(), authorizationId: record.id,
            bindingSha256: operation.bindingSha256, authorizationSha256: source.ref.sha256});
          const retainedPath = source.path.replace(/\.json$/u, ".revoked.json");
          if (existsSync(retainedPath)) hgoAuthorityFailure("hgo:revocation-replay");
          renameSync(source.path, retainedPath);
        }
        const terminalObservation = hgoAuthorityObserved(operation);
        if (terminalObservation.phase !== "terminal-observed") hgoAuthorityFailure("hgo:owning-terminal-unavailable");
        const advanced = sessionAuthorityRegistry.advanceSessionAuthorityMember({boundary, producerPort: port,
          memberHandle: operation.memberHandle, expectedMemberRef, operationHandle});
        operation.memberRef = advanced.memberRef;
        const terminalHandle = Object.freeze({});
        hgoAuthorityTerminals.set(terminalHandle, {port, operationHandle,
          terminal: operation.entry === "authorize-briefed" ? "revoked" : "consumed"});
        const sourcePath = operation.entry === "authorize-briefed" ? operation.authorizationPath.replace(/\.json$/u, ".revoked.json") : operation.authorizationPath;
        return {status: "observed", terminalHandle, sourceRefs: [hgoAuthorityPhysical(repository, sourcePath,
          operation.entry === "authorize-briefed" ? "briefed-authorizations" : "capabilities").ref,
          hgoAuthorityPhysical(repository, operation.holdPath, "audit").ref]};
      });
    },
    recoverOperation({memberRef}) {
      if (typeof memberRef?.path !== "string" || !/^\.git\/agent-pipeline\/session-authority\/members\/human-guard-override\/member-[a-f0-9]{32}\.[1-9][0-9]*\.json$/u.test(memberRef.path)) {
        hgoAuthorityFailure("hgo:recovery-member-path");
      }
      const memberSource = hgoAuthorityReference(repository, memberRef), member = JSON.parse(memberSource.bytes.toString("utf8"));
      if (member.producerId !== "human-guard-override" || !SHA256.test(member.bindingSha256 ?? "") || member.phase === "released") hgoAuthorityFailure("hgo:recovery-member-domain");
      const holdPath = join(hgoAuthorityPaths(repository).authorityHolds, `${member.bindingSha256}.json`);
      const {record} = hgoAuthorityReadHold(repository, holdPath);
      if (record.memberRef.path !== memberRef.path || record.bindingSha256 !== member.bindingSha256
          || canonical(record.association) !== canonical(member.association)) hgoAuthorityFailure("hgo:recovery-owning-association");
      const handle = Object.freeze({}), data = {port, repository, association: record.association,
        entry: record.entry, input: record.input, inputSha256: record.inputSha256, bindingSha256: record.bindingSha256,
        preimageRefs: record.preimageRefs, authorizationPath: join(repository.commonDir, record.authorizationPath),
        phase: "armed", memberHandle: null, memberRef, holdPath};
      hgoAuthorityOperations.set(handle, data);
      const observed = hgoAuthorityObserved(data);
      if (observed.phase !== member.phase || canonical(observed.kinds) !== canonical(member.kinds)
          || canonical(observed.sourceFacts) !== canonical(member.sourceFacts)) hgoAuthorityFailure("hgo:recovery-source-member-cas");
      const recovered = sessionAuthorityRegistry.withSessionAuthorityBoundary({repository}, boundary =>
        sessionAuthorityRegistry.recoverSessionAuthorityMember({boundary, producerPort: port,
          operationHandle: handle, expectedMemberRef: memberRef}));
      data.memberHandle = recovered.memberHandle; data.memberRef = recovered.memberRef;
      const executionHandle = Object.freeze({});
      hgoAuthorityExecutions.set(executionHandle, {port, operationHandle: handle, sourceRecovery: true});
      return {status: "recovered", operationHandle: handle, executionHandle};
    },
    observePlanningOperation(handle) {
      const plan = hgoAuthorityPlanning.get(handle);
      if (!plan || plan.port !== port || plan.executed) hgoAuthorityFailure("hgo:unowned-planning-operation");
      const current = hgoAuthorityInventory(repository);
      if (canonical(current.memberships) !== canonical(plan.before.memberships)) hgoAuthorityFailure("hgo:planning-preimage-drift");
      return Object.freeze({entry: plan.entry, inputSha256: plan.inputSha256,
        allowedNamespaces: Object.freeze(plan.entry === "record-denial" ? ["requests", "audit", "command-offers"]
          : plan.entry === "plan-override" ? ["plans"] : plan.entry === "sweep-requests" ? ["requests", "audit"] : ["plans", "audit"]),
        allowedPathSha256s: Object.freeze(plan.allowedPaths.map(path => hgoAuthorityPathDigest(repository, path))),
        sourceFacts: hgoAuthorityFacts(current)});
    },
    executePlanningOperation(handle) {
      const plan = hgoAuthorityPlanning.get(handle);
      port.observePlanningOperation(handle);
      plan.executed = true; // a failing actual writer cannot be replayed through this handle
      plan.result = plan.publish();
      plan.after = hgoAuthorityInventory(repository);
      return plan.result;
    },
    observePlanningTerminal(handle) {
      const plan = hgoAuthorityPlanning.get(handle);
      if (!plan || plan.port !== port || !plan.executed || !plan.after) hgoAuthorityFailure("hgo:planning-terminal-unavailable");
      const current = hgoAuthorityInventory(repository);
      if (canonical(current.memberships) !== canonical(plan.after.memberships)) hgoAuthorityFailure("hgo:planning-terminal-drift");
      for (const id of ["capabilities", "briefed-authorizations", "locks"]) {
        if (canonical(current.groups.get(id).map(row => row.fact)) !== canonical(plan.before.groups.get(id).map(row => row.fact))) {
          hgoAuthorityFailure("hgo:planning-armed-or-lock-effect");
        }
      }
      const journalRefs = plan.allowedPaths.filter(path => existsSync(path)).map(path => {
        const local = relative(repository.commonDir, path), namespace = local.includes("/requests/") ? "requests"
          : local.includes("/plans/") ? "plans" : path === current.paths.commandOffers ? "command-offers" : "audit";
        const row = hgoAuthorityPhysical(repository, path, namespace);
        if (namespace === "requests") validatedRequest(current.paths, basename(path).slice(0, -5));
        if (namespace === "plans") {
          if (basename(path).endsWith(".disclosure.json")) validatedDisclosureIndex(path);
          else validatedPlan(path);
        }
        return row.ref;
      });
      if (!journalRefs.length) hgoAuthorityFailure("hgo:planning-no-source-readback");
      return Object.freeze({entry: plan.entry, inputSha256: plan.inputSha256, sourceFacts: hgoAuthorityFacts(current),
        journalRefs: Object.freeze(journalRefs), result: plan.result});
    },
    readAssurance() { hgoAuthorityRepository(repository); return assurance; },
    readBaseline() {
      const inventory = hgoAuthorityInventory(repository);
      const {legacyOperations} = hgoAuthorityValidatedInventory(port, inventory);
      return {memberships: inventory.memberships, legacyOperations};
    },
    observeOperation(handle) {
      const operation = hgoAuthorityOperations.get(handle);
      if (!operation || operation.port !== port) hgoAuthorityFailure("hgo:unowned-operation");
      if (operation.entry !== "legacy-authenticated-capability") return hgoAuthorityObserved(operation);
      const paths = hgoAuthorityPaths(repository), observed = hgoAuthorityPhysical(repository, operation.path, "capabilities");
      const capability = validatedCapability(paths, operation.path);
      if (!hasAuthorizedAuditEntry(paths, capability)) hgoAuthorityFailure("hgo:operation-audit-unavailable");
      if (capability.status !== "armed") hgoAuthorityFailure("hgo:legacy-terminal-owner-unavailable");
      return {association: operation.association, kinds: ["override", "armed-capability"], phase: "armed",
        bindingSha256: operation.bindingSha256, sourceFacts: [observed.fact]};
    },
    reconcile({producerRecord, memberRecords, releaseRecords}) {
      if (!producerRecord || !Array.isArray(memberRecords) || !Array.isArray(releaseRecords)) hgoAuthorityFailure("hgo:reconcile-shape");
      const inventory = hgoAuthorityInventory(repository), {indexed} = hgoAuthorityValidatedInventory(port, inventory);
      for (const member of memberRecords) {
        const data = [...indexed.values()].find(row => row.bindingSha256 === member.bindingSha256);
        if (!data) {
          if (hgoAuthorityCurrentReservedPublication(port, member)) continue;
          // A genuine legacy unbound arm stays held while its capability is still armed at its path: it
          // cannot be attributed, and no observer or process liveness discharges it. Only once that
          // capability is no longer armed (consumed, swept, retired after expiry, or gone) is it
          // discharged below, because it can never be consumed again (PF-55).
          if (member.association?.state !== "unbound" || member.phase === "released") hgoAuthorityFailure("hgo:member-without-source-index");
          // PF-55: the legacy binding digest includes the repository's HEAD, so after any commit it no
          // longer matches; the member's own source fact (path, bytes, size) still names its capability.
          const armedAt = row => !hgoRetiredExpired(row) && validatedCapability(inventory.paths, row.path).status === "armed";
          const match = inventory.groups.get("capabilities").find(row => armedAt(row)
            && (sha({repository, association: member.association, capabilitySha256: row.ref.sha256}) === member.bindingSha256
              || canonical([row.fact]) === canonical(member.sourceFacts)));
          if (match) continue;
          // A capability that is no longer armed at that path (consumed, swept, or gone) can never be
          // consumed again, so its legacy arm is discharged. Different armed bytes at the same path are drift.
          const at = new Set((member.sourceFacts ?? []).map(fact => fact.pathSha256));
          if (inventory.groups.get("capabilities").some(row => at.has(row.fact.pathSha256) && armedAt(row))) hgoAuthorityFailure("hgo:legacy-member-source-drift");
          continue;
        }
        const observed = hgoAuthorityObserved(data);
        if (canonical(observed.association) !== canonical(member.association) || canonical(observed.kinds) !== canonical(member.kinds)
            || canonical(observed.sourceFacts) !== canonical(member.sourceFacts)
            || (member.phase !== observed.phase && !(member.phase === "released" && observed.phase === "terminal-observed"))) {
          hgoAuthorityFailure("hgo:member-owning-source-drift");
        }
      }
      for (const release of releaseRecords) {
        const data = [...indexed.values()].find(row => row.bindingSha256 === release.bindingSha256);
        if (!data || hgoAuthorityObserved(data).phase !== "terminal-observed"
            || release.terminal !== (data.entry === "authorize-briefed" ? "revoked" : "consumed")) hgoAuthorityFailure("hgo:release-owning-terminal-drift");
      }
      return inventory.memberships;
    },
    observeTerminal(handle) {
      const terminal = hgoAuthorityTerminals.get(handle);
      if (!terminal || terminal.port !== port) hgoAuthorityFailure("hgo:unowned-terminal");
      const actual = hgoAuthorityObserved(hgoAuthorityOperation(port, terminal.operationHandle));
      if (actual.phase !== "terminal-observed") hgoAuthorityFailure("hgo:retained-owning-authority");
      return {terminal: terminal.terminal, sourceFacts: actual.sourceFacts};
    },
  });
  hgoAuthorityPorts.set(port, {repository, context, assurance});
  hgoAuthorityPortByCommon.set(repository.commonDir, port);
  return port;
}

export function buildBriefedTestChangeAuthorizationIntent({rootDir, targetPath, briefingDigest, expiry} = {}) {
  const normTarget = canonicalBriefedTarget(rootDir, targetPath);
  const expiresAtMs = typeof expiry === "number" ? expiry : Date.parse(expiry);
  if (normTarget === null || !SHA256.test(briefingDigest ?? "") || !Number.isFinite(expiresAtMs)) {
    fail("HGO-BRIEFED-TARGET-INVALID", "briefed intent input is invalid");
  }
  return briefedTestIntent(normTarget, briefingDigest, expiresAtMs);
}

if (true) { hgoPortCallbacks.createPort = createHumanGuardOverrideAuthorityProducerPort; }
