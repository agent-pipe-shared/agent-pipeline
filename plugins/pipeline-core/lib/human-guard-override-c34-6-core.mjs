// SPDX-License-Identifier: SUL-1.0
// Guard module "human-guard-override-c34-6-core" (layer 5), split out of human-guard-override.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { awaitSignatureFields } from "./signed-proof-wait.mjs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { isWellFormedEd25519PublicKey, readCriticalHumanProofPolicy, readHumanApprovalMode } from "./critical-human-proof-policy.mjs";
import { createPoApprovalIntent, verifyPoApprovalProof } from "./po-approval-proof.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { readSourceOwnedAuthorityContext, createSignedCleanupRequesterObserver } from "./session-requester-bridge.mjs";
import * as sessionAuthorityRegistry from "./session-authority-registry.mjs";
import { fail } from "./human-guard-override-patch-core.mjs";
import { CAPABILITY_SCHEMA, DEFAULT_TTL_MS, HGO_DISCLOSURE_INDEX_SCHEMA, HGO_SIGNATURE_INTENT_DECISION, HGO_SIGNATURE_INTENT_FEATURE_ID, HGO_SIGNATURE_INTENT_PLAN_SHA256, HGO_SIGNATURE_INTENT_SPEC_SHA256, HGO_SIGNATURE_REASON, HGO_SIG_INTENT_KIND_INTERNAL, MAX_REASON_BYTES, NATIVE_CAPABILITY_SCHEMA, NATIVE_PLAN_SCHEMA, PLAN_SCHEMA, SHA256, boundPluginProvider, canonical, controlPathTopology, exactKeys, isNativeRequestSchema, key, localPluginInstallSourceObservation, safePrivateFile, secureDirectory, sha, storage, topology, writeAtomic, writeExclusive } from "./human-guard-override-c34-1-core.mjs";
import { assertNativeTargets, authorEligiblePaths, authorSourceRoot, pluginIdentity, policyIdentity, readHgoBoundedRegularBytes, repositoryObservation, signatureIntentCandidate, signatureIntentPolicyRevision } from "./human-guard-override-c34-2-core.mjs";
import { assertRequestNotExpired, planPath, refreezeInstruction, requestPath } from "./human-guard-override-c34-3-core.mjs";
import { appendAudit, assertNoRequestDrift, assertPlanNotExpired, auditState, hgoAuthorityPortByCommon, readPersistedPlan } from "./human-guard-override-c34-4-core.mjs";
import { capabilityMac, disclosureIndexPath, hasAuthorizedAuditEntry, hgoAuthorityFailure, hgoAuthorityInventory, hgoAuthorityPaths, hgoAuthorityPhysical, hgoAuthorityRepository, hgoLegacyControlOperation, hgoPlanningPublication, hgoPortCallbacks, preflightPatchBeforeSignature, validatedCapability, validatedRequest } from "./human-guard-override-c34-5-core.mjs";

export function buildPlanResult(record, scriptPath) {
  const prepareAuthorizationAction = {
      executable: process.execPath,
      argv: [
        scriptPath,
        "prepare-authorization",
        "--repo",
        record.root,
        "--request-sha256",
        record.requestSha256,
        "--plan-sha256",
        record.planSha256,
        "--reason",
        "<human-reason>",
        ...(record.authorSourceRoot === null ? [] : ["--author-source-root", record.authorSourceRoot]),
      ],
      mutation: false,
      requiresConfirmation: false,
      executionBoundary: "local-process",
      expected: {
        schema: "pipeline.human-guard-override-authorization-selection.v1",
        status: "prepared",
      },
    };
  let approvalMode = "signature";
  try {
    if (readHumanApprovalMode(record.root, { legacyKind: "push" }).mode === "chat") approvalMode = "chat";
  } catch { /* A missing or unreadable policy keeps the signature route. */ }
  const prepareForSignatureAction = {
    executable: process.execPath,
    argv: [scriptPath, "prepare-for-signature", "--repo", record.root,
      "--request-sha256", record.requestSha256,
      ...(record.authorSourceRoot === null ? [] : ["--author-source-root", record.authorSourceRoot])],
    mutation: false,
    requiresConfirmation: false,
    executionBoundary: "local-process",
    expected: { schema: "pipeline.human-guard-override-prepare-for-signature.v1", status: "prepared" },
  };
  return {
    ...record,
    prepareAuthorizationAction,
    approvalMode,
    nextAction: approvalMode === "chat" ? prepareAuthorizationAction : prepareForSignatureAction,
  };
}

/**
 * Part A step 1 (design doc §1.4, Revision 3): get-or-create, not pure. The FIRST
 * successful call for a given (requestSha256, authorSourceRoot) pair takes one
 * repositoryObservation(), checks it narrowly against the frozen `request`
 * (assertNoRequestDrift -- fingerprintSha256 + policyIdentity only), and ALSO
 * checks a freshly-computed `pluginIdentity(pluginRoot)` in FULL against
 * `request.plugin` (frozen at denial, unnarrowed) -- fail closed with the
 * existing `HGO-DRIFT` code on any mismatch. This is not a new check: it
 * restores, at the first call, the exact full-equality comparison the
 * pre-redesign `planHumanGuardOverride` already made unconditionally on every
 * call; dropping it here would let a plugin-code tamper landing between denial
 * and this first call be captured, unverified, as the new persisted-plan
 * baseline (armTimeFreshnessCheck()'s later HGO-PLUGIN-DRIFT check at step 3c
 * only ever compares fresh state against *that same* baseline, so it cannot
 * catch a baseline that was already tampered when captured). On success,
 * persists the full plan payload (including that same freshly-verified
 * `plugin: pluginIdentity()` value) as the new trusted baseline, re-verified
 * only at arm time from here on, exactly mirroring GMW's own architecture
 * where `prepare` is the sole freeze point with nothing earlier to re-check
 * against. Every LATER call for the same pair reads the persisted plan back
 * unchanged -- no new observation, no new comparison -- which is what
 * actually closes design doc §1.1's problem.
 */
export function planHumanGuardOverride({
  rootDir,
  pluginRoot,
  requestSha256,
  nowMs = Date.now(),
  spawn = spawnSync,
  codexSpawn = spawnSync,
  scriptPath,
  authorSourceRoot: selectedAuthorSourceRoot = null,
} = {}) {
  let repo;
  let paths;
  let topologyError = null;
  try {
    repo = topology(rootDir, spawn);
    paths = storage(repo.common);
  } catch (error) {
    topologyError = error;
    repo = controlPathTopology(rootDir);
    paths = storage(repo.common);
  }
  const persisted = readPersistedPlan(paths, requestSha256, selectedAuthorSourceRoot);
  if (persisted !== null) {
    if (topologyError !== null && persisted.mode !== "global-plugin-install") throw topologyError;
    return buildPlanResult(persisted, scriptPath);
  }
  let request;
  try { request = validatedRequest(paths, requestSha256); }
  catch (error) {
    if (topologyError !== null) throw topologyError;
    throw error;
  }
  const isLocalPluginInstall = request.mode === "global-plugin-install";
  if (topologyError !== null && !isLocalPluginInstall) throw topologyError;
  assertRequestNotExpired(request, repo, nowMs, { scriptPath, root: repo.root, requestSha256 });
  const plugin = pluginIdentity(pluginRoot, boundPluginProvider(request.plugin));
  const repository = isLocalPluginInstall
    ? localPluginInstallSourceObservation(repo, { spawn: codexSpawn })
    : repositoryObservation(repo.root, spawn, repo.planningDeadline);
  const policy = policyIdentity(repo.root, pluginRoot, request.denials);
  assertNoRequestDrift(repository, policy, request, { isLocalPluginInstall });
  if (canonical(plugin) !== canonical(request.plugin)) {
    fail("HGO-DRIFT", "override plugin identity drifted before first plan");
  }
  let mode = isLocalPluginInstall ? "global-plugin-install" : "standard";
  let authorSourceRootValue = null;
  if (request.mode === "pipeline-author-repair-candidate") {
    authorSourceRootValue = authorEligiblePaths(repo.root, request.eligiblePaths, selectedAuthorSourceRoot);
    if (authorSourceRootValue === null) {
      fail("HGO-AUTHOR-ROOT", "author repair requires the exact Pipeline source root");
    }
    mode = "pipeline-author-repair";
  } else if (selectedAuthorSourceRoot !== null) {
    fail("HGO-AUTHOR-SCOPE", "author repair root does not match this request");
  }
  if (isNativeRequestSchema(request.schema)) assertNativeTargets(repo.root, request);
  const payload = {
    schema: isNativeRequestSchema(request.schema) ? NATIVE_PLAN_SCHEMA : PLAN_SCHEMA,
    ...(isNativeRequestSchema(request.schema) ? { nativeTargets: request.nativeTargets } : {}),
    status: "planned",
    root: repo.root,
    requestSha256,
    plugin,
    repository,
    toolName: request.toolName,
    toolInputSha256: request.toolInputSha256,
    commandClass: request.commandClass,
    externalReadOnly: request.externalReadOnly,
    denials: request.denials,
    policy: request.policy,
    preview: request.preview,
    eligiblePaths: request.eligiblePaths,
    mode,
    authorSourceRoot: authorSourceRootValue,
    expiresAt: request.expiresAt,
  };
  const planSha256 = sha(payload);
  const record = { ...payload, planSha256 };
  const path = planPath(paths, requestSha256, selectedAuthorSourceRoot);
  return hgoPlanningPublication({repo, paths, entry: "plan-override", intendedPath: path, inputSha256: sha(record)}, () => {
  writeExclusive(path, Buffer.from(`${JSON.stringify(record)}\n`, "utf8"));
  return buildPlanResult(record, scriptPath);
  });
}

/**
 * Part A step 6, Revision 2 (design doc §1.4): the sole non-restart recovery path
 * from an HGO-CANDIDATE-DRIFT refusal. Deliberately a SECOND, explicitly-invoked
 * entry point, never folded into planHumanGuardOverride()'s own get-or-create
 * path above -- `plan` must stay a pure cache read once a plan exists, or the
 * whole point of freezing (design doc §1.1) comes back. This is the only place,
 * other than first-creation above, allowed to WRITE to the `plans` store; it
 * never touches `capabilities` and never arms anything.
 *
 * Revision 4 (design doc §1.4 step 6 / §1.11): re-deriving `plugin` here means
 * the FULL step-1 treatment -- verify-then-persist, not just recompute-then-
 * persist. The freshly-observed `pluginIdentity(pluginRoot)` is checked in
 * full against `request.plugin` (frozen at denial, unnarrowed), failing
 * `HGO-DRIFT` on any mismatch, BEFORE it is accepted into the refreshed
 * baseline -- the identical check Revision 3 added to planHumanGuardOverride's
 * first call, applied here so a plugin-code tamper occurring while an
 * HGO-CANDIDATE-DRIFT recovery is pending cannot be laundered, unverified,
 * into the new trusted baseline.
 */
export function refreezeHumanGuardOverridePlan({
  rootDir,
  pluginRoot,
  requestSha256,
  authorSourceRoot = null,
  nowMs = Date.now(),
  spawn = spawnSync,
} = {}) {
  const repo = topology(rootDir, spawn);
  const paths = storage(repo.common);
  const priorPlan = readPersistedPlan(paths, requestSha256, authorSourceRoot);
  if (priorPlan === null) {
    fail("HGO-PLAN-ABSENT", "no persisted override plan exists for this request; run plan or prepare-for-signature first");
  }
  const request = validatedRequest(paths, requestSha256);
  // An expired request is not an authorization and cannot arm anything. It is,
  // however, still the immutable evidence that binds this explicit recovery to
  // the exact denied tool input, repository fingerprint, policy, plugin identity,
  // paths and denial set. Refreeze therefore permits expiry recovery only after
  // re-validating every one of those bindings below, and grants a new fixed
  // DEFAULT_TTL_MS plan window. The plan digest changes, so every old selection,
  // intent and signature stays unusable and a fresh PO signature is mandatory.
  if (request.root !== repo.root) fail("HGO-EXPIRED", "override request belongs to a different repository");
  const requestExpired = new Date(request.expiresAt).getTime() <= nowMs;
  const repository = repositoryObservation(repo.root, spawn);
  const policy = policyIdentity(repo.root, pluginRoot, request.denials);
  assertNoRequestDrift(repository, policy, request);
  const plugin = pluginIdentity(pluginRoot, boundPluginProvider(request.plugin));
  if (canonical(plugin) !== canonical(request.plugin)) {
    fail("HGO-DRIFT", "override plugin identity drifted before refreeze");
  }
  if (priorPlan.schema === NATIVE_PLAN_SCHEMA) assertNativeTargets(repo.root, priorPlan);
  const refreshedPayload = {
    ...priorPlan,
    plugin,
    repository,
    expiresAt: requestExpired
      ? new Date(nowMs + DEFAULT_TTL_MS).toISOString()
      : priorPlan.expiresAt,
  };
  delete refreshedPayload.planSha256;
  const planSha256 = sha(refreshedPayload);
  const record = { ...refreshedPayload, planSha256 };
  const path = planPath(paths, requestSha256, authorSourceRoot);
  return hgoPlanningPublication({repo, paths, entry: "refreeze-plan", intendedPath: path, inputSha256: sha(record)}, () => {
  writeAtomic(path, Buffer.from(`${JSON.stringify(record)}\n`, "utf8"));
  appendAudit(paths, {
    type: "replanned",
    at: new Date(nowMs).toISOString(),
    requestSha256,
    priorPlanSha256: priorPlan.planSha256,
    planSha256,
    authorSourceRoot,
  });
  return {
    schema: "pipeline.human-guard-override-refreeze-plan.v1",
    status: "refrozen",
    root: repo.root,
    requestSha256,
    priorPlanSha256: priorPlan.planSha256,
    planSha256,
    expiresAt: record.expiresAt,
  };
  });
}

export function prepareHumanGuardOverrideAuthorization({
  rootDir,
  pluginRoot,
  requestSha256,
  planSha256,
  reason,
  nowMs = Date.now(),
  spawn = spawnSync,
  scriptPath,
  authorSourceRoot = null,
} = {}) {
  const reasonBytes = Buffer.from(String(reason ?? ""), "utf8");
  if (reasonBytes.length < 1 || reasonBytes.length > MAX_REASON_BYTES) {
    fail("HGO-REASON", "override reason is invalid");
  }
  const planned = planHumanGuardOverride({
    rootDir,
    pluginRoot,
    requestSha256,
    nowMs,
    spawn,
    scriptPath,
    authorSourceRoot,
  });
  if (planned.planSha256 !== planSha256) {
    fail("HGO-PLAN", "override plan digest does not match");
  }
  const reasonSha256 = sha(reasonBytes);
  const selection = {
    schema: "pipeline.human-guard-override-authorization-selection.v1",
    requestSha256,
    planSha256,
    reasonSha256,
  };
  const selectionSha256 = sha(selection);
  return {
    ...selection,
    status: "prepared",
    selectionSha256,
    expiresAt: planned.expiresAt,
    decisionPreview: planned.preview,
    authorizeAction: {
      executable: process.execPath,
      argv: [
        scriptPath,
        "authorize",
        "--repo",
        planned.root,
        "--request-sha256",
        requestSha256,
        "--plan-sha256",
        planSha256,
        "--selection-sha256",
        selectionSha256,
        "--reason",
        String(reason),
        "--reason-sha256",
        reasonSha256,
        ...(planned.authorSourceRoot === null
          ? []
          : ["--author-source-root", planned.authorSourceRoot]),
        "--activate",
      ],
      mutation: true,
      requiresConfirmation: true,
      executionBoundary: "local-process",
      expected: { schema: planned.schema === NATIVE_PLAN_SCHEMA ? NATIVE_CAPABILITY_SCHEMA : CAPABILITY_SCHEMA, status: "armed" },
    },
  };
}

/**
 * Part C (design doc §3.2/§3.3): collapses `plan` (or reads the already-persisted
 * plan -- design doc §1.4 step 1's own get-or-create semantics; no new
 * persistence implementation, design doc §3.4) -> `prepareHumanGuardOverrideAuthorization()`
 * with the fixed `HGO_SIGNATURE_REASON` -> digest-emission into one call,
 * replicating exactly the recipe `authorizeHumanGuardOverrideBySignature()` itself
 * already proves (its own `createPoApprovalIntent(...)` call below, unchanged).
 * Performs no signature verification and touches no private key -- "pure digest
 * computation against data already in the repository" (ADR-0059 Decision 1),
 * exactly as true of `plan` and `prepare-authorization` today.
 *
 * The `global-plugin-install` mode is not special-cased here the way
 * `authorizeHumanGuardOverrideBySignature()` special-cases it (its own
 * `HGO-SIGNATURE-UNSUPPORTED-MODE` refusal): that mode's `repository` observation
 * carries no `head`/`tree` at all, so `createPoApprovalIntent()`'s own candidate
 * validation already throws for it, caught below as `HGO-SIGNATURE-INTENT-INVALID`
 * -- an extra early check would only rename an already-fail-closed outcome.
 */
export function prepareHumanGuardOverrideForSignature({
  rootDir,
  pluginRoot,
  requestSha256,
  nowMs = Date.now(),
  spawn = spawnSync,
  scriptPath,
  humanApprovalScriptPath,
  authorSourceRoot = null,
  proofDirectory = null,
} = {}) {
  // A signature is a scarce human credential. Authenticate the audit sink before
  // producing any signable material, so a standing ledger fault cannot consume a
  // signature for a ceremony that authorization is guaranteed to reject later.
  const auditRepo = topology(rootDir, spawn);
  const auditPaths = storage(auditRepo.common);
  const signatureAuditState = auditState(auditPaths, key(auditPaths));
  if (signatureAuditState.status === "recoverable-torn-append") {
    fail(
      "HGO-AUDIT",
      `audit ledger has a recoverable torn append (repairPreimageSha256=${signatureAuditState.repairPreimageSha256}); `
        + `run ${process.execPath} ${scriptPath} repair-audit --repo ${auditRepo.root} `
        + `--preimage-sha256 ${signatureAuditState.repairPreimageSha256} --activate in an attended terminal`,
    );
  }
  if (signatureAuditState.status === "terminal-invalid") fail("HGO-AUDIT", signatureAuditState.reason);
  const planned = planHumanGuardOverride({
    rootDir,
    pluginRoot,
    requestSha256,
    nowMs,
    spawn,
    scriptPath,
    authorSourceRoot,
  });
  // AC-264 point 1: dry-run the stored patch against the frozen preimage BEFORE any
  // authorization, intent or signature material exists.
  preflightPatchBeforeSignature(auditRepo, auditPaths, requestSha256, spawn);
  const prepared = prepareHumanGuardOverrideAuthorization({
    rootDir,
    pluginRoot,
    requestSha256,
    planSha256: planned.planSha256,
    reason: HGO_SIGNATURE_REASON,
    nowMs,
    spawn,
    scriptPath,
    authorSourceRoot,
  });
  let intent;
  try {
    intent = createPoApprovalIntent({
      kind: HGO_SIG_INTENT_KIND_INTERNAL,
      featureId: HGO_SIGNATURE_INTENT_FEATURE_ID,
      planSha256: HGO_SIGNATURE_INTENT_PLAN_SHA256,
      specSha256: HGO_SIGNATURE_INTENT_SPEC_SHA256,
      candidate: signatureIntentCandidate(planned.repository),
      policyRevision: signatureIntentPolicyRevision(planned.repository),
      subjectSha256: prepared.selectionSha256,
      decision: HGO_SIGNATURE_INTENT_DECISION,
    });
  } catch {
    fail("HGO-SIGNATURE-INTENT-INVALID", "signed authorization intent could not be built from the current repository observation");
  }
  const indexed = indexHumanGuardOverrideSelection({rootDir,pluginRoot,requestSha256,planSha256:planned.planSha256,authorSourceRoot,nowMs,spawn,scriptPath});
  if (indexed.intentSha256 !== intent.sha256) fail("HGO-DISCLOSURE-INDEX", "prepared disclosure intent conflicts");
  // PO decision 2026-10-27: the operator runs exactly ONE command (sign-intent); the agent imports the
  // proof itself. `sign-intent` writes `proof-<intentSha256>.json` into the resolved key directory
  // (scripts/po-human-approval.mjs), so the full path is derivable here and handed to the agent in the
  // machine-readable result only. Without a resolvable directory there is no path to hand over, and
  // no placeholder is invented: the agent command is null and the key-directory readiness finding
  // carries the repair. A proof inside the repository stays refused at the import (ADR-0059 Decision 1).
  const proofPath = typeof proofDirectory === "string" && isAbsolute(proofDirectory)
    ? join(proofDirectory, `proof-${intent.sha256}.json`) : null;
  return {
    schema: "pipeline.human-guard-override-prepare-for-signature.v1",
    status: "prepared",
    root: planned.root,
    requestSha256,
    planSha256: planned.planSha256,
    selectionSha256: prepared.selectionSha256,
    reasonSha256: prepared.reasonSha256,
    intentSha256: intent.sha256,
    expiresAt: planned.expiresAt,
    // C72 W1-E2 (B8): one plain line before the signing command; the signed disclosure and every digest are untouched.
    windowNotice: `Sign within the window: it is ${Math.max(0, Math.ceil((Date.parse(planned.expiresAt) - nowMs) / 60_000))} minutes from now and ends at ${planned.expiresAt}. `
      + `If it runs out first the agent refreezes the request (${process.execPath} ${scriptPath} refreeze-plan --repo ${planned.root} --request-sha256 ${requestSha256}), which opens a new window; a fresh signature is still required.`,
    signIntentCommand: {
      executable: process.execPath,
      argv: [
        humanApprovalScriptPath,
        "sign-intent",
        "--repo-root",
        planned.root,
        "--intent-sha256",
        intent.sha256,
      ],
      mutation: false,
      requiresConfirmation: true,
      executionBoundary: "attended-external-terminal",
    },
    operatorCommandCount: 1,
    proofPath,
    // G20-30: the agent's own bounded wait on that one proof file (the PO reports nothing back); only when a proof path exists.
    ...(proofPath === null ? {} : awaitSignatureFields({ root: planned.root, proofPath, expiresAt: planned.expiresAt, actionKind: "human-guard-override" })),
    authorizeBySignatureCommand: proofPath === null ? null : {
      executable: process.execPath,
      argv: [
        scriptPath,
        "authorize-by-signature",
        "--repo",
        planned.root,
        "--request-sha256",
        requestSha256,
        "--plan-sha256",
        planned.planSha256,
        "--proof",
        proofPath,
        ...(planned.authorSourceRoot === null
          ? [] : ["--author-source-root", planned.authorSourceRoot]),
      ],
      mutation: true,
      requiresConfirmation: true,
      executionBoundary: "local-process",
    },
  };
}

/**
 * NVA-SIGENTRY-1: the exact intent-building recipe `authorizeHumanGuardOverrideBySignature()`
 * gates arming on, extracted so any other caller that needs the SAME signable digest --
 * the `emit-signature-digest` CLI command, and this module's own
 * `describeHumanGuardOverrideSelection()` -- computes it through this one function
 * rather than a second hand-copy. `prepared`/`planned` are exactly the return values of
 * `prepareHumanGuardOverrideAuthorization()`/`planHumanGuardOverride()` for the same
 * `(requestSha256, planSha256)` pair; this function performs no I/O of its own and calls
 * neither, so a caller that reuses this correctly cannot observe a different digest than
 * the verifier gates on -- there is only the one recipe, never two to drift apart.
 *
 * The `global-plugin-install` exclusion lives HERE, not only in the caller below: that
 * mode's repository observation carries no commit/tree to bind a candidate to (see
 * `localPluginInstallSourceObservation`), so a digest-emission caller that reaches this
 * far without separately checking `planned.mode` still gets the same
 * `HGO-SIGNATURE-UNSUPPORTED-MODE` refusal `authorizeHumanGuardOverrideBySignature()`
 * gives, rather than a confusing `HGO-SIGNATURE-INTENT-INVALID` from a missing candidate
 * field.
 */
export function buildHumanGuardOverrideSignatureIntent({ prepared, planned }) {
  if (planned.mode === "global-plugin-install") {
    fail("HGO-SIGNATURE-UNSUPPORTED-MODE", "signed authorization does not cover the local-plugin-install class; use the chat-mode path");
  }
  try {
    return createPoApprovalIntent({
      kind: HGO_SIG_INTENT_KIND_INTERNAL,
      featureId: HGO_SIGNATURE_INTENT_FEATURE_ID,
      planSha256: HGO_SIGNATURE_INTENT_PLAN_SHA256,
      specSha256: HGO_SIGNATURE_INTENT_SPEC_SHA256,
      candidate: signatureIntentCandidate(planned.repository),
      policyRevision: signatureIntentPolicyRevision(planned.repository),
      subjectSha256: prepared.selectionSha256,
      decision: HGO_SIGNATURE_INTENT_DECISION,
    });
  } catch { fail("HGO-SIGNATURE-INTENT-INVALID", "signed authorization intent could not be built from the current repository observation"); }
}

// ---------------------------------------------------------------------------------
// NVA-SIGENTRY-1: resolves an HGO signature-mode intent digest back to the recorded
// request behind it, so `po-human-approval.mjs sign-intent` can show what it is about
// to authorize instead of falling into "no recorded request resolves for this digest"
// for every HGO selection (backlog/items/2026-08-08-the-signing-ceremony-is-designed-
// for-the-verifier-not-the-signer.md finding 7; ADR-0061 Decision 4). Mirrors
// `describeGuardMaintenanceWindowRequest()`'s (lib/guard-maintenance-window.mjs) return
// shape closely enough that `sign-intent`'s existing `record.resolved ? record.lines :
// [...]` branch needs no restructuring -- only a second resolver attempt when the GMW
// describer itself does not resolve. Never fabricates: every displayed value is read
// from a stored request that RE-DERIVES, through the exact same
// `buildHumanGuardOverrideSignatureIntent()` recipe the verifier uses, to the digest
// about to be signed. A request whose stored bytes no longer re-derive to any digest --
// edited, or simply superseded since -- stops matching; it never starts describing a
// lie. A digest-keyed private index selects exactly one strict request/plan pair.
// The resolver never scans requests or creates a plan while displaying a signature.
// ---------------------------------------------------------------------------------

const HGO_DISCLOSURE_MAX_RECORD_BYTES = 1024 * 1024;

export function boundedDisclosureRecord(path) {
  const before = safePrivateFile(path);
  if (before.size > HGO_DISCLOSURE_MAX_RECORD_BYTES) fail("HGO-DISCLOSURE-BOUND", "disclosure record exceeds its closed bound");
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd); if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino) fail("HGO-DISCLOSURE-DRIFT", "disclosure record changed");
    const bytes = readHgoBoundedRegularBytes(fd, HGO_DISCLOSURE_MAX_RECORD_BYTES, "HGO-DISCLOSURE-BOUND"), after = fstatSync(fd), named = safePrivateFile(path);
    if (bytes.length > HGO_DISCLOSURE_MAX_RECORD_BYTES || bytes.length !== opened.size) fail("HGO-DISCLOSURE-BOUND", "disclosure full read exceeds its closed bound");
    for (const key of ["dev","ino","mode","size","nlink","mtimeMs","ctimeMs"]) if (opened[key] !== after[key] || opened[key] !== named[key]) fail("HGO-DISCLOSURE-DRIFT", "disclosure record changed during read");
    let value; try { value = JSON.parse(bytes.toString("utf8")); } catch { fail("HGO-DISCLOSURE-INDEX", "disclosure record is malformed"); }
    return {value, sha256: sha(bytes), bytes: bytes.length};
  } finally { if (fd !== undefined) closeSync(fd); }
}

export function boundedDisclosureJson(path) { return boundedDisclosureRecord(path).value; }

export function validatedDisclosureIndex(path) {
  const value = boundedDisclosureJson(path);
  if (!exactKeys(value,["schema","root","intentSha256","requestSha256","planSha256","selectionSha256","reasonSha256","authorSourceRoot","expiresAt"])
    || value.schema !== HGO_DISCLOSURE_INDEX_SCHEMA || typeof value.root !== "string"
    || [value.intentSha256,value.requestSha256,value.planSha256,value.selectionSha256,value.reasonSha256].some(digest => !SHA256.test(digest))
    || !(value.authorSourceRoot === null || typeof value.authorSourceRoot === "string")
    || typeof value.expiresAt !== "string" || !Number.isFinite(Date.parse(value.expiresAt))
    || basename(path) !== value.intentSha256 + ".disclosure.json") fail("HGO-DISCLOSURE-INDEX", "disclosure index is not closed");
  return value;
}

export function indexHumanGuardOverrideSelection({rootDir,pluginRoot,requestSha256,planSha256,authorSourceRoot=null,nowMs=Date.now(),spawn=spawnSync,scriptPath}={}) {
  const repo = topology(rootDir,spawn), paths = storage(repo.common);
  const persisted = readPersistedPlan(paths,requestSha256,authorSourceRoot);
  if (persisted === null || persisted.planSha256 !== planSha256) fail("HGO-PLAN", "disclosure requires the exact persisted plan");
  const request = validatedRequest(paths,requestSha256); const refreeze = {scriptPath,root:repo.root,requestSha256};
  // C72 W2-E (B8): a refrozen plan carries its own, later window (refreeze deliberately outlives the request's frozen expiry), so the request's own expiry is judged through the plan's window; the root check stays.
  assertRequestNotExpired(Date.parse(persisted.expiresAt) > Date.parse(request.expiresAt) ? { ...request, expiresAt: persisted.expiresAt } : request,repo,nowMs,refreeze);
  try { assertPlanNotExpired(persisted,nowMs); } catch (error) { if (error?.code === "HGO-EXPIRED") fail("HGO-EXPIRED", `${error.message}${refreezeInstruction(refreeze)}`); throw error; }
  const planned = buildPlanResult(persisted,scriptPath);
  const prepared = prepareHumanGuardOverrideAuthorization({rootDir,pluginRoot,requestSha256,planSha256,reason:HGO_SIGNATURE_REASON,nowMs,spawn,scriptPath,authorSourceRoot});
  const intent = buildHumanGuardOverrideSignatureIntent({prepared,planned});
  const record = {schema:HGO_DISCLOSURE_INDEX_SCHEMA,root:repo.root,intentSha256:intent.sha256,requestSha256,planSha256,
    selectionSha256:prepared.selectionSha256,reasonSha256:prepared.reasonSha256,authorSourceRoot,expiresAt:planned.expiresAt};
  const path = disclosureIndexPath(paths,intent.sha256);
  return hgoPlanningPublication({repo,paths,entry:"plan-override",intendedPath:path,inputSha256:sha(record)},()=>{
    if (existsSync(path)) { if (canonical(validatedDisclosureIndex(path)) !== canonical(record)) fail("HGO-DISCLOSURE-INDEX", "disclosure index conflicts"); }
    else writeExclusive(path,Buffer.from(JSON.stringify(record)+"\n","utf8"));
    return {schema:"pipeline.hgo-disclosure-index-result.v1",status:"indexed",intentSha256:intent.sha256,requestSha256,planSha256};
  });
}

// ---------------------------------------------------------------------------------
// Briefed Test-Change Authorization (WP-B2-1, Spec §5.2 item 1, AC-11)
// ---------------------------------------------------------------------------------
export const BRIEFED_TEST_AUTHORIZATION_SCHEMA = "pipeline.briefed-test-authorization.v1";

export const BRIEFED_TEST_CHANGE_KIND = "briefed-test-change";

export function briefedAuthorizationId(targetPath, briefingDigest) {
  const norm = typeof targetPath === "string" ? targetPath.replace(/\\/g, "/") : "";
  return sha(`${norm}:${briefingDigest}`);
}

export function canonicalBriefedTarget(rootDir, targetPath, spawn = spawnSync) {
  if (typeof targetPath !== "string" || targetPath.trim() === "" || targetPath.includes("\0")) return null;
  let repo;
  try { repo = topology(rootDir, spawn); }
  catch {
    try { repo = controlPathTopology(rootDir); }
    catch { return null; }
  }
  const raw = targetPath.replace(/\\/g, "/");
  const absolute = resolve(repo.root, raw);
  const rel = relative(repo.root, absolute).replace(/\\/g, "/");
  if (rel === "" || rel === "." || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null;
  // Resolve the target when it exists, or the nearest existing ancestor when the
  // leaf is not yet created. This preserves legitimate missing leaves while still
  // validating every existing parent (including symlinks) against the repository.
  let cursor = absolute;
  while (true) {
    try {
      lstatSync(cursor);
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") return null;
      const parent = dirname(cursor);
      if (parent === cursor) return null;
      cursor = parent;
      continue;
    }
    let physical;
    try { physical = realpathSync(cursor); } catch { return null; }
    const physicalRel = relative(repo.root, physical).replace(/\\/g, "/");
    if (physicalRel === ".." || physicalRel.startsWith("../") || isAbsolute(physicalRel)) return null;
    break;
  }
  return rel;
}

export function briefedTestIntent(targetPath, briefingDigest, expiresAtMs) {
  const subjectSha256 = sha({ targetPath, briefingDigest, expiry: new Date(expiresAtMs).toISOString() });
  return createPoApprovalIntent({
    kind: BRIEFED_TEST_CHANGE_KIND,
    featureId: "briefed-test-change",
    planSha256: subjectSha256,
    specSha256: sha(BRIEFED_TEST_AUTHORIZATION_SCHEMA),
    candidate: { commit: "0".repeat(40), tree: "1".repeat(40) },
    policyRevision: "briefed-test-authorization-v1",
    subjectSha256,
    decision: "authorize",
  });
}

export function recognizedBriefedSigner(rootDir, proof) {
  if (!proof || typeof proof !== "object" || !isWellFormedEd25519PublicKey(proof.publicKey)) return null;
  const publicKeySha256 = createHash("sha256").update(proof.publicKey).digest("hex");
  const policy = readCriticalHumanProofPolicy(rootDir);
  const anchors = policy.ok && Array.isArray(policy.trustAnchors) && policy.trustAnchors.length > 0
    ? policy.trustAnchors : policy.ok && policy.trustAnchor !== null ? [policy.trustAnchor] : [];
  const anchor = anchors.find(value => value?.publicKeySha256 === publicKeySha256
    && value?.keyReference === proof.keyReference);
  return anchor ? { keyReference: anchor.keyReference, publicKeySha256 } : null;
}

// AUTH-I04: read-only physical inventory. These paths deliberately do not use
// storage(), whose directory creation is a writer effect.
export const hgoAuthorityPorts = new WeakMap();

export const hgoAuthorityOperations = new WeakMap();

export const hgoAuthorityExecuting = new AsyncLocalStorage();

// Only the original synchronous direct writer can issue this temporary join.
// A retained operation WeakMap row alone never grants a missing-index waiver.
export const hgoAuthorityDirectReservation = new AsyncLocalStorage();

export function hgoAuthorityReference(repository, reference, namespaceId = "audit") {
  if (!exactKeys(reference, ["path", "sha256", "size"]) || !SHA256.test(reference.sha256)
      || !Number.isSafeInteger(reference.size) || reference.size < 0
      || typeof reference.path !== "string" || !reference.path.startsWith(".git/")
      || reference.path.includes("\\") || reference.path.split("/").some(part => part === ".." || part === "." || !part)) {
    hgoAuthorityFailure("hgo:source-reference-shape");
  }
  const actual = hgoAuthorityPhysical(repository, join(repository.commonDir, reference.path.slice(5)), namespaceId);
  if (canonical(actual.ref) !== canonical(reference)) hgoAuthorityFailure("hgo:source-reference-cas");
  return actual;
}

export function hgoAuthorityAssociation(repository, requesterHandle) {
  const context = readSourceOwnedAuthorityContext({repository});
  if (context.status !== "bound" || context.requesterHandle !== requesterHandle) hgoAuthorityFailure("hgo:originating-source-context");
  const actual = createSignedCleanupRequesterObserver({repository, requesterHandle})({repository});
  if (actual.status !== "bound") hgoAuthorityFailure("hgo:requester-observation-unavailable");
  const {sessionId, descriptorSha256, ownerNonceSha256} = actual.requester;
  return Object.freeze({state: "bound", target: Object.freeze({sessionId, descriptorSha256, ownerNonceSha256})});
}

export function hgoAuthorityOperation(port, handle) {
  const data = hgoAuthorityOperations.get(handle);
  if (!data || data.port !== port) hgoAuthorityFailure("hgo:unowned-operation");
  hgoAuthorityRepository(data.repository);
  return data;
}

function hgoAuthorityNoLocks(repository, planSha256 = null) {
  const inventory = hgoAuthorityInventory(repository);
  if (inventory.groups.get("locks").length) hgoAuthorityFailure("hgo:retained-producer-lock");
  // Inventory includes every lock, not just a PID or the current plan's file.
  return inventory;
}

function hgoAuthorityHoldCore(data) {
  return {schema: "pipeline.hgo-session-authority-hold.v1", repository: data.repository,
    association: data.association, entry: data.entry, input: data.input, inputSha256: data.inputSha256,
    bindingSha256: data.bindingSha256, memberRef: data.memberRef, preimageRefs: data.preimageRefs,
    authorizationPath: relative(data.repository.commonDir, data.authorizationPath).replace(/\\/gu, "/")};
}

export function hgoAuthorityWriteHold(data) {
  const paths = hgoAuthorityPaths(data.repository), core = hgoAuthorityHoldCore(data);
  const record = {...core, mac: capabilityMac(key(paths), core)};
  secureDirectory(paths.authorityHolds);
  const path = join(paths.authorityHolds, `${data.bindingSha256}.json`);
  writeExclusive(path, Buffer.from(`${JSON.stringify(record)}\n`, "utf8"));
  data.holdPath = path;
}

export function hgoAuthorityReadHold(repository, path) {
  const observed = hgoAuthorityPhysical(repository, path, "audit"), record = JSON.parse(observed.bytes.toString("utf8"));
  if (!exactKeys(record, ["schema", "repository", "association", "entry", "input", "inputSha256", "bindingSha256",
    "memberRef", "preimageRefs", "authorizationPath", "mac"]) || record.schema !== "pipeline.hgo-session-authority-hold.v1") {
    hgoAuthorityFailure("hgo:hold-schema");
  }
  const {mac: actualMac, ...core} = record;
  if (actualMac !== capabilityMac(key(hgoAuthorityPaths(repository)), core) || canonical(record.repository) !== canonical(repository)
      || !SHA256.test(record.bindingSha256) || basename(path) !== `${record.bindingSha256}.json`
      || typeof record.authorizationPath !== "string" || record.authorizationPath.includes("\\")
      || record.authorizationPath.split("/").some(part => !part || part === ".." || part === ".")) {
    hgoAuthorityFailure("hgo:hold-authentication");
  }
  const allowed = ["authorize-signature", "authorize-chat"].includes(record.entry) ? "agent-pipeline/human-guard-overrides/capabilities/"
    : record.entry === "authorize-briefed" ? "agent-pipeline/human-guard-overrides/briefed-authorizations/" : null;
  if (!allowed || !record.authorizationPath.startsWith(allowed)) hgoAuthorityFailure("hgo:hold-authorization-scope");
  return {record, observed};
}

export function hgoAuthorityBriefed(repository, path) {
  const record = JSON.parse(hgoAuthorityPhysical(repository, path, "briefed-authorizations").bytes.toString("utf8"));
  if (!exactKeys(record, ["schema", "kind", "id", "targetPath", "briefingDigest", "expiry", "expiresAtMs", "grantedAt", "mode", "reason", "signer", "proof"])
      || record.schema !== BRIEFED_TEST_AUTHORIZATION_SCHEMA || record.kind !== BRIEFED_TEST_CHANGE_KIND
      || record.id !== briefedAuthorizationId(record.targetPath, record.briefingDigest)
      || canonicalBriefedTarget(repository.primaryRoot, record.targetPath) !== record.targetPath
      || !SHA256.test(record.briefingDigest) || !Number.isFinite(record.expiresAtMs)
      || record.expiry !== new Date(record.expiresAtMs).toISOString()) hgoAuthorityFailure("hgo:briefed-schema");
  if (record.mode === "signature") {
    const signer = recognizedBriefedSigner(repository.primaryRoot, record.proof);
    if (!signer || canonical(signer) !== canonical(record.signer)
        || !verifyPoApprovalProof({intent: briefedTestIntent(record.targetPath, record.briefingDigest, record.expiresAtMs),
          trustPolicy: signer, proof: record.proof}).verified) hgoAuthorityFailure("hgo:briefed-proof");
  } else if (record.mode !== "chat" || record.proof !== null || record.signer !== null) hgoAuthorityFailure("hgo:briefed-mode");
  // Expiry never discharges retained authority in this owner inventory.
  return record;
}

export function hgoAuthorityObserved(data) {
  const kinds = ["override", "armed-capability"];
  let sourceFacts;
  if (data.phase === "reserved") {
    sourceFacts = data.preimageRefs.map((reference, index) => hgoAuthorityReference(data.repository, reference, data.preimageFacts[index].namespaceId).fact);
    if (existsSync(data.authorizationPath)) hgoAuthorityFailure("hgo:unindexed-arming-effect");
  } else {
    const hold = hgoAuthorityReadHold(data.repository, data.holdPath);
    if (hold.record.bindingSha256 !== data.bindingSha256 || canonical(hold.record.association) !== canonical(data.association)) hgoAuthorityFailure("hgo:operation-hold-binding");
    let path = data.authorizationPath;
    if (data.entry === "authorize-briefed") {
      if (!existsSync(path)) path = path.replace(/\.json$/u, ".revoked.json");
      const record = hgoAuthorityBriefed(data.repository, path), paths = hgoAuthorityPaths(data.repository);
      const audit = auditState(paths, key(paths));
      const revoked = path.endsWith(".revoked.json");
      const type = revoked ? "briefed-revoked" : "briefed-authorized";
      if (audit.status !== "valid" || !audit.ledger.entries.some(row => row.event.type === type
          && row.event.authorizationId === record.id && row.event.bindingSha256 === data.bindingSha256)) hgoAuthorityFailure("hgo:briefed-owning-audit");
      data.phase = revoked ? "terminal-observed" : "armed";
    } else {
      const paths = hgoAuthorityPaths(data.repository), capability = validatedCapability(paths, path);
      if (!hasAuthorizedAuditEntry(paths, capability) || capability.planSha256 !== data.input.planSha256) hgoAuthorityFailure("hgo:capability-owning-binding");
      if (capability.status === "consumed") {
        const audit = auditState(paths, key(paths));
        if (audit.status !== "valid" || !audit.ledger.entries.some(row => row.event.type === "consumed" && row.event.planSha256 === capability.planSha256)) hgoAuthorityFailure("hgo:consume-owning-audit");
        data.phase = "terminal-observed";
      } else if (capability.status === "armed") data.phase = "armed";
      else hgoAuthorityFailure("hgo:unknown-owning-terminal");
    }
    sourceFacts = [hgoAuthorityPhysical(data.repository, path, data.entry === "authorize-briefed" ? "briefed-authorizations" : "capabilities").fact, hold.observed.fact];
    if (data.phase === "terminal-observed") hgoAuthorityNoLocks(data.repository);
  }
  return {association: data.association, kinds, phase: data.phase, bindingSha256: data.bindingSha256, sourceFacts};
}

// A plugin update retires a schema, but never the artifacts an earlier version left behind. An
// expired artifact of a retired schema can no longer be authorized or consumed (every such route
// validates the current schema), so it is kept as an inventory fact without being validated; an
// expired retired request is swept like any other expired request (PF-53).
export const HGO_RETIRED_SCHEMAS = new Set(["pipeline.human-guard-override-request.v2", "pipeline.human-guard-override-plan.v2",
  "pipeline.human-guard-override-capability.v2"]);

export function hgoAuthorityDirectPublication({repository, entry, input, authorizationPath, preimages}, publish, boundary) {
  const context = readSourceOwnedAuthorityContext({repository});
  if (context.status !== "bound") return publish();
  const port = hgoAuthorityPortByCommon.get(repository.commonDir) ?? hgoPortCallbacks.createPort({repository});
  const association = hgoAuthorityAssociation(repository, context.requesterHandle), inputSha256 = sha(input);
  const preimageRefs = Object.freeze(preimages.map(row => row.ref)), operationHandle = Object.freeze({});
  const data = {port, repository, association, entry, input, inputSha256, preimageRefs,
    preimageFacts: preimages.map(row => row.fact), authorizationPath,
    bindingSha256: sha({repository, association, entry, inputSha256, preimageRefs}),
    phase: "reserved", memberHandle: null, memberRef: null, holdPath: null};
  hgoAuthorityOperations.set(operationHandle, data);
  const lifetime = {active: true};
  const cursor = Object.freeze({port, repository, boundary, operationHandle, data, lifetime});
  try {
    return hgoAuthorityDirectReservation.run(cursor, () => {
      const reserved = sessionAuthorityRegistry.reserveSessionAuthorityMember({boundary, producerPort: port,
        association, operationHandle});
      data.memberHandle = reserved.memberHandle; data.memberRef = reserved.memberRef;
      const result = publish();
      if (entry === "authorize-briefed") {
        const record = hgoAuthorityBriefed(repository, authorizationPath), paths = hgoAuthorityPaths(repository);
        appendAudit(paths, {type: "briefed-authorized", at: new Date().toISOString(), authorizationId: record.id,
          bindingSha256: data.bindingSha256, authorizationSha256: sha(readFileSync(authorizationPath))});
      }
      hgoAuthorityWriteHold(data); data.phase = "armed";
      hgoAuthorityObserved(data);
      const advanced = sessionAuthorityRegistry.advanceSessionAuthorityMember({boundary, producerPort: port,
        memberHandle: data.memberHandle, expectedMemberRef: data.memberRef, operationHandle});
      data.memberRef = advanced.memberRef;
      return result;
    });
  } finally {
    // Also revokes any captured asynchronous ALS continuation after return/throw.
    lifetime.active = false;
  }
}

export function hgoPublishAuthorizedAuthority({repo, paths, capabilityCore, pluginRoot}, publish) {
  const legacy = hgoLegacyControlOperation(repo, publish);
  if (legacy.status === "legacy-completed") return legacy.result;
  const active = hgoAuthorityExecuting.getStore();
  const repository = inspectSignedDescriptorCustodyRepository(repo.root);
  return sessionAuthorityRegistry.withSessionAuthorityBoundary({repository}, boundary => {
    if (active) {
      if (active.entry !== "authorize-signature" || canonical(active.repository) !== canonical(repository)
          || active.input.planSha256 !== capabilityCore.planSha256 || !active.memberHandle) hgoAuthorityFailure("hgo:publication-reservation-binding");
      const result = publish();
      hgoAuthorityWriteHold(active); active.phase = "armed";
      return result;
    }
    const entry = capabilityCore.humanApproval.mode === "signature-verified" ? "authorize-signature" : "authorize-chat";
    const input = {pluginRoot, requestSha256: capabilityCore.requestSha256, planSha256: capabilityCore.planSha256,
      authorSourceRoot: capabilityCore.authorSourceRoot, mode: capabilityCore.humanApproval.mode};
    const preimages = [hgoAuthorityPhysical(repository, requestPath(paths, input.requestSha256), "requests"),
      hgoAuthorityPhysical(repository, planPath(paths, input.requestSha256, input.authorSourceRoot), "plans")];
    return hgoAuthorityDirectPublication({repository, entry, input,
      authorizationPath: join(paths.capabilities, `${input.planSha256}.json`), preimages}, publish, boundary);
  });
}
