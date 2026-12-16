// SPDX-License-Identifier: SUL-1.0
// Guard module "human-guard-override-c34-7-core" (layer 6), split out of human-guard-override.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, createHmac } from "node:crypto";
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { CHAT_GATE_CONFIRMATION_MISMATCH, CHAT_GATE_NOT_ATTENDED, chatAttributionRecord, runRegisteredAttendedChatGateConfirmation } from "./chat-gate-ceremony.mjs";
import { isWellFormedEd25519PublicKey, readCriticalHumanProofPolicy, readHumanApprovalMode, verifyAgainstTrustAnchors } from "./critical-human-proof-policy.mjs";
import { verifyPoApprovalProof } from "./po-approval-proof.mjs";
import { buildGovernanceHgoConsumptionSource } from "./governance-hgo-consumption-source.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import * as sessionAuthorityRegistry from "./session-authority-registry.mjs";
import { HumanGuardOverrideError, fail } from "./human-guard-override-patch-core.mjs";
import { AUDIT_REPAIR_SCHEMA, AUDIT_SCHEMA, AUDIT_STATE_SCHEMA, CAPABILITY_SCHEMA, HGO_SIGNATURE_REASON, MAX_REASON_BYTES, NATIVE_CAPABILITY_SCHEMA, NATIVE_PLAN_SCHEMA, SHA256, canonical, controlPathTopology, exactKeys, key, object, safePrivateFile, sha, storage, topology, writeAtomic, writeExclusive } from "./human-guard-override-c34-1-core.mjs";
import { armTimeFreshnessCheck, authorSourceRoot, signatureIntentCandidate } from "./human-guard-override-c34-2-core.mjs";
import { capabilityPath, planPath, refreezeInstruction } from "./human-guard-override-c34-3-core.mjs";
import { acquireAuditLock, appendAudit, assertPlanNotExpired, auditHead, auditState, completedAuditRepair, hgoAuthorityPortByCommon, publicAuditState, readPersistedPlan, releaseOwnedAuditLock, requireValidAuditState, validatedPlan, verifiedAuditEntries } from "./human-guard-override-c34-4-core.mjs";
import { capabilityMac, hasAuthorizedAuditEntry, hgoAuthorityFailure, hgoAuthorityInventory, hgoAuthorityPaths, hgoAuthorityPhysical, hgoAuthorityScopePresent, hgoLegacyControlOperation, hgoPortCallbacks, validatedCapability, validatedRequest } from "./human-guard-override-c34-5-core.mjs";
import { HGO_RETIRED_SCHEMAS, buildHumanGuardOverrideSignatureIntent, buildPlanResult, hgoAuthorityBriefed, hgoAuthorityExecuting, hgoAuthorityObserved, hgoAuthorityOperation, hgoAuthorityOperations, hgoAuthorityPorts, hgoAuthorityReadHold, hgoPublishAuthorizedAuthority, planHumanGuardOverride, prepareHumanGuardOverrideAuthorization, validatedDisclosureIndex } from "./human-guard-override-c34-6-core.mjs";

export function authorizeHumanGuardOverride({
  rootDir,
  pluginRoot,
  requestSha256,
  planSha256,
  selectionSha256,
  reason,
  reasonSha256,
  activate = false,
  nowMs = Date.now(),
  spawn = spawnSync,
  scriptPath,
  authorSourceRoot = null,
  dependencies = {},
} = {}) {
  if (activate !== true) fail("HGO-ACTIVATION", "override authorization requires explicit activation");
  // ADR-0059 Decision 1, defense in depth: this in-session `activate` path is an
  // ordinary command a ready agent session can run itself -- permitted only when
  // the shared, committed global `gates.human_approval` selection is the expressly
  // weak chat posture.  Legacy push-local chat keeps its historical attended-TTY
  // ceremony below.  The calling
  // guards already stop offering this route in that mode (Decision 3), but this
  // function must refuse it outright too, never relying on the caller alone to keep
  // it out of reach.  The shared resolver fails closed to `signature` for anything
  // absent, unreadable, unrecognised or uncommitted.
  let approval = { mode: "signature", scope: "default", source: "default" };
  try { approval = readHumanApprovalMode(rootDir, { legacyKind: "push", spawn }); }
  catch { /* fail-closed default above */ }
  const approvalMode = approval.mode;
  let persistedExternalReadOnlyPlan = null;
  if (approvalMode !== "chat"
    && SHA256.test(requestSha256 ?? "")
    && SHA256.test(planSha256 ?? "")
    && authorSourceRoot === null) {
    try {
      const repo = topology(rootDir, spawn);
      const persisted = readPersistedPlan(storage(repo.common), requestSha256, null);
      if (persisted?.planSha256 === planSha256 && persisted.externalReadOnly === true) {
        persistedExternalReadOnlyPlan = buildPlanResult(persisted, scriptPath);
      }
    } catch {
      // A missing, unsafe, stale, or differently-scoped plan is ordinary
      // signature mode, never an external-read authorization.
    }
  }
  if (approvalMode !== "chat" && persistedExternalReadOnlyPlan === null) {
    fail(
      "HGO-SIGNATURE-MODE-REQUIRED",
      `the in-session activation path is refused while human approval is "${approvalMode}"; use authorizeHumanGuardOverrideBySignature() (CLI: authorize-by-signature) instead`,
    );
  }
  const reasonBytes = Buffer.from(String(reason ?? ""), "utf8");
  if (reasonBytes.length < 1 || reasonBytes.length > MAX_REASON_BYTES || sha(reasonBytes) !== reasonSha256) {
    fail("HGO-REASON", "override reason digest is invalid");
  }
  const prepared = prepareHumanGuardOverrideAuthorization({
    rootDir,
    pluginRoot,
    requestSha256,
    planSha256,
    reason,
    nowMs,
    spawn,
    scriptPath,
    authorSourceRoot,
  });
  if (prepared.selectionSha256 !== selectionSha256
    || prepared.reasonSha256 !== reasonSha256) {
    fail("HGO-SELECTION", "override authorization selection digest does not match");
  }
  const planned = persistedExternalReadOnlyPlan ?? planHumanGuardOverride({
    rootDir,
    pluginRoot,
    requestSha256,
    nowMs,
    spawn,
    scriptPath,
    authorSourceRoot,
  });
  assertPlanNotExpired(planned, nowMs, refreezeInstruction({ scriptPath, root: planned.root ?? rootDir, requestSha256 }));
  const externalReadOnlyPoChat = planned.externalReadOnly === true;
  // AGY-HGOFIX-2: this in-session `activate` path had ZERO attended-terminal check --
  // an agent could run plan -> prepare-authorization -> authorize --activate entirely by
  // itself, computing every required digest itself, with no human step at all. The
  // expected confirmation value is deterministic (derived from `selectionSha256`, itself
  // already bound to requestSha256/planSha256/reasonSha256 by the HGO-SELECTION check
  // above) rather than a random persisted challenge (contrast pipeline-state.mjs's
  // `pendingPushChallenge`): the security property `requireAttendedChatGateConfirmation`
  // provides is TTY-ness of fd 0, not secrecy of the expected string -- same
  // property po-authority-acknowledge-apply's `PO_ACK_APPLY_CONFIRMATION_TOKEN`
  // (pipeline-state.mjs, AGY-CF-BL15) relies on, also fully agent-known.
  // Placed AFTER the mode/reason/selection/plan checks above but BEFORE any capability
  // file is written or audit entry appended, so a failed attempt leaves the pending
  // request/plan/selection fully available for a genuine attended retry.
  const globalChat = approval.scope === "global" && approval.source === "pipeline.user.yaml";
  if (!globalChat && !externalReadOnlyPoChat) {
    const confirmationExpected = `HGO-${selectionSha256.slice(0, 8).toUpperCase()}`;
    const confirmation = runRegisteredAttendedChatGateConfirmation({
      repository: inspectSignedDescriptorCustodyRepository(rootDir),
      summaryLines: [
        "HUMAN GUARD OVERRIDE ACTIVATION CONFIRMATION -- read before you type the value:",
        `  reason: ${reason}`,
        `  request-sha256: ${requestSha256}`,
        `  plan-sha256: ${planSha256}`,
        `  selection-sha256: ${selectionSha256}`,
        `  confirmation value: ${confirmationExpected}`,
      ],
      expected: confirmationExpected,
    });
    if (!confirmation.ok) {
      fail(
        confirmation.code,
        confirmation.code === CHAT_GATE_NOT_ATTENDED
          ? "override activation refused (CHAT-GATE-NOT-ATTENDED); a human must confirm this activation directly, in their own attended terminal -- an agent's own tool call cannot complete this step."
          : confirmation.code === CHAT_GATE_CONFIRMATION_MISMATCH
            ? "override activation refused (CHAT-GATE-CONFIRMATION-MISMATCH); the typed value did not match the confirmation value shown."
            : "override activation refused; the attended confirmation ceremony did not succeed.",
      );
    }
  }
  const repo = planned.mode === "global-plugin-install"
    ? controlPathTopology(rootDir)
    : topology(rootDir, spawn);
  const paths = storage(repo.common);
  // Part A step 3 (design doc §1.4): the one remaining arm-time freshness
  // re-check. `freshRepository` -- not `planned.repository` -- becomes
  // capabilityCore.repository below (design doc §1.4 step 3's own instruction).
  const freshRepository = armTimeFreshnessCheck({ repo, pluginRoot, planned, spawn });
  const capabilityCore = {
    schema: planned.schema === NATIVE_PLAN_SCHEMA ? NATIVE_CAPABILITY_SCHEMA : CAPABILITY_SCHEMA,
    ...(planned.schema === NATIVE_PLAN_SCHEMA ? { nativeTargets: planned.nativeTargets } : {}),
    status: "armed",
    root: repo.root,
    requestSha256,
    planSha256,
    selectionSha256,
    reasonSha256,
    humanApproval: chatAttributionRecord({
      kind: externalReadOnlyPoChat ? "external-read-only-po-chat" : "human-guard-override",
    }),
    plugin: planned.plugin,
    repository: freshRepository,
    // Finding 1 (design doc §1.4 step 5) is scoped to the signature path only --
    // the chat path has no signed-intent concept to bind a candidate to.
    signedCandidate: null,
    toolName: planned.toolName,
    toolInputSha256: planned.toolInputSha256,
    commandClass: planned.commandClass,
    externalReadOnly: planned.externalReadOnly,
    denials: planned.denials,
    policy: planned.policy,
    preview: planned.preview,
    eligiblePaths: planned.eligiblePaths,
    mode: planned.mode,
    authorSourceRoot: planned.authorSourceRoot,
    authorizedAt: new Date(nowMs).toISOString(),
    expiresAt: planned.expiresAt,
    consumedAt: null,
  };
  return hgoPublishAuthorizedAuthority({repo, paths, capabilityCore, pluginRoot}, () => {
  const capability = {
    ...capabilityCore,
    mac: capabilityMac(key(paths), capabilityCore),
  };
  const path = capabilityPath(paths, planSha256);
  if (existsSync(path)) {
    const prior = validatedCapability(paths, path);
    if (canonical(prior) === canonical(capability)) {
      if (!hasAuthorizedAuditEntry(paths, prior)) {
        appendAudit(paths, {
          type: "authorized",
          at: capability.authorizedAt,
          requestSha256,
          planSha256,
          reasonSha256,
          selectionSha256,
          humanApproval: capability.humanApproval,
          mode: capability.mode,
          authorSourceRoot: capability.authorSourceRoot,
        });
      }
      return { schema: capabilityCore.schema, status: "armed", planSha256, requestSha256, mutated: false };
    }
    fail("HGO-REPLAY", "override plan is already used or conflicts");
  }
  writeExclusive(path, Buffer.from(`${JSON.stringify(capability)}\n`, "utf8"));
  const owned = safePrivateFile(path);
  try {
    appendAudit(paths, {
      type: "authorized",
      at: capability.authorizedAt,
      requestSha256,
      planSha256,
      reasonSha256,
      selectionSha256,
      humanApproval: capability.humanApproval,
      mode: capability.mode,
      authorSourceRoot: capability.authorSourceRoot,
    });
  } catch (error) {
    try {
      const observed = safePrivateFile(path);
      if (observed.dev === owned.dev && observed.ino === owned.ino) unlinkSync(path);
    } catch {}
    throw error;
  }
  return { schema: capabilityCore.schema, status: "armed", planSha256, requestSha256, mutated: true };
  });
}

/**
 * ADR-0059 Decision 1: the signed admission path, alongside the existing chat-mode
 * one. Mirrors `authorizeHumanGuardOverride()`'s exact capability-building/audit/
 * persistence shape (prepare -> plan -> build capabilityCore -> mac -> persist), but
 * gates arming on a verified Ed25519 proof instead of `activate === true`. There is
 * no `activate` parameter here at all: a genuine verified proof IS the authorization.
 *
 * `prepareHumanGuardOverrideAuthorization()` and `planHumanGuardOverride()` are
 * reused completely unchanged (Decision 2) -- the only difference from the chat path
 * is what gates the write: a rebuilt `po-approval-proof.mjs` intent bound to the
 * exact `(requestSha256, planSha256)` pair via `prepared.selectionSha256`, verified
 * against a trust anchor that defaults to this repository's own committed
 * `project/critical-human-proof.json` (the same one push approval and GMW already
 * use) when `trustPolicy` is not supplied -- exactly like GMW's CLI defaults
 * `--authority`.
 *
 * External signing recipe (no repository file I/O needed by the signer): run `plan`
 * to obtain `planSha256` and `repository.{head,tree}`, run `prepare-authorization`
 * with the fixed `HGO_SIGNATURE_REASON` text to obtain `selectionSha256`, then sign
 * `createPoApprovalIntent({ kind: "guard-override", featureId: "human-guard-override",
 * planSha256: HGO_SIGNATURE_INTENT_PLAN_SHA256, specSha256: HGO_SIGNATURE_INTENT_SPEC_SHA256,
 * candidate: { commit: repository.head, tree: repository.tree }, policyRevision:
 * "human-guard-override-signature-v1", subjectSha256: selectionSha256, decision:
 * "authorize" }).sha256` with the PO's own Ed25519 key -- or, more directly, run the
 * `emit-signature-digest` CLI command, which computes the identical value through
 * `buildHumanGuardOverrideSignatureIntent()` above.
 *
 * Unborn HEAD (AC-258): when `repository.head` is null and `repository.tree` is the empty
 * tree (`isUnbornObservation()`), the recipe above maps to `candidate: { commit:
 * "0000000000000000000000000000000000000000", tree: repository.tree }` and
 * policyRevision "human-guard-override-signature-v1-unborn" (see
 * `signatureIntentCandidate()` / `signatureIntentPolicyRevision()`); a born repository keeps the recipe above unchanged.
 *
 * Deliberate scope narrowing (reported deviation, not required by ADR-0059's own
 * scope): the `global-plugin-install` denial class carries no commit/tree in its
 * repository observation (see `localPluginInstallSourceObservation`), so it has no
 * `candidate` to bind a po-approval-proof intent to. It keeps its existing
 * chat-mode-only route; extending signed admission to it is a separate, narrower
 * follow-up.
 */
export function authorizeHumanGuardOverrideBySignature({
  rootDir,
  pluginRoot,
  requestSha256,
  planSha256,
  proof,
  trustPolicy = null,
  nowMs = Date.now(),
  spawn = spawnSync,
  scriptPath,
  authorSourceRoot = null,
} = {}) {
  const prepared = prepareHumanGuardOverrideAuthorization({
    rootDir,
    pluginRoot,
    requestSha256,
    planSha256,
    reason: HGO_SIGNATURE_REASON,
    nowMs,
    spawn,
    scriptPath,
    authorSourceRoot,
  });
  const planned = planHumanGuardOverride({
    rootDir,
    pluginRoot,
    requestSha256,
    nowMs,
    spawn,
    scriptPath,
    authorSourceRoot,
  });
  assertPlanNotExpired(planned, nowMs, refreezeInstruction({ scriptPath, root: planned.root ?? rootDir, requestSha256 }));
  const intent = buildHumanGuardOverrideSignatureIntent({ prepared, planned });
  // NVA-HGOFIX-1: this used to read the legacy SINGULAR `policy.trustAnchor` field only,
  // which is permanently `null` once `critical-human-proof.json` carries the v3
  // `trustAnchors` SET -- every signed admission failed with HGO-TRUST-ANCHOR-MISSING,
  // regardless of how correctly it was signed. Same defect class, same fix shape as
  // guard-maintenance-window.mjs's currentGuardMaintenanceWindow() (NVA-GMWFIX-1/
  // NVA-GMWFIX-2): a NON-EMPTY v3 set wins whenever the document carries one; an absent OR
  // EMPTY v3 set falls through to the legacy singular field; and truly nothing configured
  // is a hard fail here -- unlike verifyAgainstTrustAnchors()'s OWN posture for an
  // empty/absent anchor set (accept any well-formed key, deliberate for the four
  // CRITICAL_ACTION_KINDS ceremonies), this call site is the SAME risk class as GMW: a
  // general override of an arbitrary guard denial (ADR-0059), broader than GMW's
  // GS-6/TP-*-only scope, not narrower -- so an empty/absent anchor set here must never be
  // treated as "any key", or the whole override ceremony would become self-serviceable by
  // an agent.
  //
  // PHX merge note (dispatch PHX-HGO): the Phoenix line resolves this differently, treating
  // an explicit empty v3 `trustAnchors` set as "any well-formed key may sign", citing
  // ADR-0056's 2026-08-16 correction. That correction is real and dated, but it names
  // feature-package-reconcile, the Guard Maintenance Window and push approval as its three
  // beneficiaries -- not this broader, arbitrary-guard-denial override -- and this
  // call site's own long-standing comment argues directly against extending the "any key"
  // posture here. Kept on the stricter (fail-closed) side per this merge's security-conflict
  // rule (stricter wins absent a demonstrable, scoped-to-this-call-site later fix); flagged
  // for Elephant/PO review rather than silently resolved either way.
  // Per-Key TOFU Trust Anchors (WP-B2-4):
  // When in signature mode and an unrecognized well-formed Ed25519 key signs an override or critical proof,
  // emit code HGO-TRUST-ANCHOR-NEW-KEY-CONFIRMATION-REQUIRED requiring human confirmation before first use,
  // rather than blindly failing with HGO-TRUST-ANCHOR-MISSING or unconditionally accepting.
  if (!proof || typeof proof !== "object") {
    fail("HGO-PROOF-INVALID", "proof is required");
  }
  if (!isWellFormedEd25519PublicKey(proof?.publicKey)) {
    fail("HGO-PROOF-INVALID", "PO-APPROVAL-PROOF-INVALID");
  }

  const derivedSigner = {
    keyReference: proof.keyReference,
    publicKeySha256: createHash("sha256").update(proof.publicKey).digest("hex"),
  };

  const keySigCheck = verifyPoApprovalProof({ intent, trustPolicy: derivedSigner, proof });
  if (!keySigCheck.verified) {
    fail("HGO-PROOF-INVALID", keySigCheck.code ?? "PO-APPROVAL-PROOF-INVALID");
  }

  let resolvedTrustAnchors;
  if (trustPolicy !== null) {
    resolvedTrustAnchors = [trustPolicy];
    const verified = verifyAgainstTrustAnchors({ intent, anchors: resolvedTrustAnchors, proof });
    if (!verified.verified) fail("HGO-PROOF-INVALID", verified.code ?? "PO-APPROVAL-PROOF-INVALID");
  } else {
    const policy = readCriticalHumanProofPolicy(rootDir);
    if (!policy.ok || (policy.trustAnchor === null && !Array.isArray(policy.trustAnchors))) {
      fail("HGO-TRUST-ANCHOR-MISSING", "project/critical-human-proof.json carries no trustAnchor");
    }
    if (policy.trustAnchor !== null) {
      resolvedTrustAnchors = [policy.trustAnchor];
      const verified = verifyAgainstTrustAnchors({ intent, anchors: resolvedTrustAnchors, proof });
      if (!verified.verified) fail("HGO-PROOF-INVALID", verified.code ?? "PO-APPROVAL-PROOF-INVALID");
    } else {
      resolvedTrustAnchors = policy.trustAnchors;
      const isRecognized = Array.isArray(resolvedTrustAnchors) && resolvedTrustAnchors.some(
        (anchor) => anchor?.publicKeySha256 === derivedSigner.publicKeySha256
      );
      if (!isRecognized) {
        fail(
          "HGO-TRUST-ANCHOR-NEW-KEY-CONFIRMATION-REQUIRED",
          `unrecognized well-formed key ${derivedSigner.publicKeySha256} (${derivedSigner.keyReference}); human confirmation required before first use`,
          { keyReference: derivedSigner.keyReference, publicKeySha256: derivedSigner.publicKeySha256 }
        );
      }
      const verified = verifyAgainstTrustAnchors({ intent, anchors: resolvedTrustAnchors, proof });
      if (!verified.verified) fail("HGO-PROOF-INVALID", verified.code ?? "PO-APPROVAL-PROOF-INVALID");
    }
  }

  // global-plugin-install is already excluded above, so this is always the ordinary
  // physical-repository topology -- exactly what authorizeHumanGuardOverride() also
  // uses for every mode other than global-plugin-install.
  const repo = topology(rootDir, spawn);
  const paths = storage(repo.common);
  // Part A step 3 (design doc §1.4): the same arm-time freshness re-check the chat
  // path runs, placed here AFTER signature verification succeeds, exactly as
  // design doc §1.4 step 3 requires ("after signature verification succeeds for
  // the signed path").
  const freshRepository = armTimeFreshnessCheck({ repo, pluginRoot, planned, spawn });
  // Part A step 5 (design doc §1.4, Finding 1): the exact candidate the PO's
  // signature covers -- plan-persisted, byte-identical to what was signed, never
  // re-derived. Step 5's check: the fresh 3a observation's head/tree must still
  // match it, or a commit landed on HEAD after signing but before this arm call.
  const signedCandidate = signatureIntentCandidate(planned.repository);
  // NVA-CF-HGOCANDIDATEDRIFT (backlog/items/2026-08-30-hgo-candidate-drift-invalidates-
  // ceremony-on-any-concurrent-commit.md): this compares the WHOLE-repository root tree
  // (`git rev-parse HEAD^{tree}`, see repositoryObservation()), not just the target
  // path's own blob -- so ANY commit anywhere in the repository, including one that
  // touches completely unrelated files, drifts `tree` and refuses here, even though the
  // target edit itself is byte-identical to what was signed. This was considered and kept
  // deliberately strict rather than narrowed to the target path alone, for two reasons:
  // (1) `signedCandidate` is not only an internal freshness check -- it is baked into the
  // PO's own Ed25519-signed intent (`candidate: {commit, tree}` in
  // prepareHumanGuardOverrideForSignature()/authorizeHumanGuardOverrideBySignature()'s
  // po-approval-proof.mjs call), so narrowing what it binds to would change what the PO is
  // cryptographically attesting to, not just an internal bookkeeping detail; (2) the frozen
  // `planned` object also freezes a safety analysis of the override being granted
  // (`eligiblePaths`/`preview`/`denials`, see PLAN_KEYS above) that is never recomputed at
  // arm time -- proving that ONLY the target path's bytes can affect that analysis (no
  // interaction via shared directory components, symlink placement, or path
  // classification elsewhere in the tree) is a security claim nobody has verified here, so
  // the cheap, provably-safe whole-tree invariant is kept rather than a narrower one whose
  // safety this file cannot currently demonstrate. See docs/push-release-flow.md ("The
  // identical binding applies to guard-human-override.mjs's general override ceremony")
  // for the operator-facing mitigation and the `plan` command's own advisory output
  // (concurrentWorktreeAdvisory() below) for the partial, best-effort in-flight signal.
  const freshCandidate = signatureIntentCandidate(freshRepository);
  if (freshCandidate.commit !== signedCandidate.commit || freshCandidate.tree !== signedCandidate.tree) {
    fail(
      "HGO-CANDIDATE-DRIFT",
      "a commit landed on HEAD after the PO's signature was computed but before this arm call; "
        + "run refreeze-plan to obtain a new signable candidate bound to the current HEAD, then "
        + "re-run prepare-for-signature, get a fresh PO signature, and retry authorize-by-signature",
    );
  }
  const capabilityCore = {
    schema: planned.schema === NATIVE_PLAN_SCHEMA ? NATIVE_CAPABILITY_SCHEMA : CAPABILITY_SCHEMA,
    ...(planned.schema === NATIVE_PLAN_SCHEMA ? { nativeTargets: planned.nativeTargets } : {}),
    status: "armed",
    root: repo.root,
    requestSha256,
    planSha256,
    selectionSha256: prepared.selectionSha256,
    reasonSha256: prepared.reasonSha256,
    humanApproval: { mode: "signature-verified" },
    plugin: planned.plugin,
    repository: freshRepository,
    signedCandidate,
    toolName: planned.toolName,
    toolInputSha256: planned.toolInputSha256,
    commandClass: planned.commandClass,
    externalReadOnly: planned.externalReadOnly,
    denials: planned.denials,
    policy: planned.policy,
    preview: planned.preview,
    eligiblePaths: planned.eligiblePaths,
    mode: planned.mode,
    authorSourceRoot: planned.authorSourceRoot,
    authorizedAt: new Date(nowMs).toISOString(),
    expiresAt: planned.expiresAt,
    consumedAt: null,
  };
  // C73 G6 AG2: the verified PUBLIC proof (its five fields; a verified one holds no key) rides in the MAC-chained `authorized` ledger event, not in the capability
  // (whose exact key set is pinned), so the audit bundle and the approval trace can carry and re-verify what authorized this override.
  const signatureProof = { schema: proof.schema, intentSha256: proof.intentSha256, keyReference: proof.keyReference, publicKey: proof.publicKey, signatureBase64: proof.signatureBase64 };
  return hgoPublishAuthorizedAuthority({repo, paths, capabilityCore, pluginRoot}, () => {
  const capability = {
    ...capabilityCore,
    mac: capabilityMac(key(paths), capabilityCore),
  };
  const path = capabilityPath(paths, planSha256);
  if (existsSync(path)) {
    const prior = validatedCapability(paths, path);
    if (canonical(prior) === canonical(capability)) {
      if (!hasAuthorizedAuditEntry(paths, prior)) {
        appendAudit(paths, {
          type: "authorized",
          at: capability.authorizedAt,
          requestSha256,
          planSha256,
          reasonSha256: capability.reasonSha256,
          selectionSha256: capability.selectionSha256,
          humanApproval: capability.humanApproval,
          signatureProof,
          mode: capability.mode,
          authorSourceRoot: capability.authorSourceRoot,
        });
      }
      return { schema: capabilityCore.schema, status: "armed", planSha256, requestSha256, mutated: false };
    }
    fail("HGO-REPLAY", "override plan is already used or conflicts");
  }
  writeExclusive(path, Buffer.from(`${JSON.stringify(capability)}\n`, "utf8"));
  const owned = safePrivateFile(path);
  try {
    appendAudit(paths, {
      type: "authorized",
      at: capability.authorizedAt,
      requestSha256,
      planSha256,
      reasonSha256: capability.reasonSha256,
      selectionSha256: capability.selectionSha256,
      humanApproval: capability.humanApproval,
      signatureProof,
      mode: capability.mode,
      authorSourceRoot: capability.authorSourceRoot,
    });
  } catch (error) {
    try {
      const observed = safePrivateFile(path);
      if (observed.dev === owned.dev && observed.ino === owned.ino) unlinkSync(path);
    } catch {}
    throw error;
  }
  return { schema: capabilityCore.schema, status: "armed", planSha256, requestSha256, mutated: true };
  });
}

/**
 * Read back one already-durable, exact-candidate HGO consumption as the only
 * public-safe source shape admitted by ADR-0083 D5. The private capability and
 * authenticated audit ledger remain authoritative; this returns neither of
 * them and hashes their two opaque identifiers behind a domain-separated
 * digest. Candidate-less global-plugin-install capabilities are deliberately
 * ineligible.
 */
export function observeHumanGuardOverrideGovernanceConsumption({
  rootDir,
  planSha256,
  spawn = spawnSync,
} = {}) {
  if (!SHA256.test(planSha256 ?? "")) {
    fail("HGO-GOVERNANCE-CONSUMPTION-PLAN", "a lowercase SHA-256 plan digest is required");
  }
  const repo = topology(rootDir, spawn);
  const paths = storage(repo.common);
  let capability;
  try { capability = validatedCapability(paths, capabilityPath(paths, planSha256)); }
  catch (error) {
    if (error instanceof HumanGuardOverrideError) throw error;
    fail("HGO-GOVERNANCE-CONSUMPTION-ABSENT", "the requested override capability is unavailable");
  }
  if (capability.status !== "consumed" || capability.consumedAt === null) {
    fail("HGO-GOVERNANCE-CONSUMPTION-NOT-CONSUMED", "the requested override capability has not been consumed");
  }
  if (capability.root !== repo.root) {
    fail("HGO-GOVERNANCE-CONSUMPTION-ROOT", "the consumed override belongs to a different physical checkout");
  }
  const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
  const candidate = { commit: capability.repository?.head, tree: capability.repository?.tree };
  if (capability.mode === "global-plugin-install" || !oid.test(candidate.commit ?? "") || !oid.test(candidate.tree ?? "")) {
    fail("HGO-GOVERNANCE-CONSUMPTION-CANDIDATE", "the consumed override has no exact repository candidate");
  }
  const consumedAuditEntry = verifiedAuditEntries(paths, key(paths)).some(({ event }) =>
    event?.type === "consumed"
      && event.requestSha256 === capability.requestSha256
      && event.planSha256 === capability.planSha256
      && event.reasonSha256 === capability.reasonSha256
      && event.mode === capability.mode
      && event.authorSourceRoot === capability.authorSourceRoot
      && event.at === capability.consumedAt);
  if (!consumedAuditEntry) {
    fail("HGO-GOVERNANCE-CONSUMPTION-AUDIT", "no matching authenticated consumption audit entry exists");
  }
  try {
    return buildGovernanceHgoConsumptionSource({
      planSha256: capability.planSha256,
      requestSha256: capability.requestSha256,
      candidate,
    });
  } catch {
    fail("HGO-GOVERNANCE-CONSUMPTION-SOURCE", "the public-safe consumption source could not be derived");
  }
}

function isUninitializedOverrideStore(paths) {
  if (existsSync(paths.key) || existsSync(paths.audit) || existsSync(paths.auditHead)) return false;
  for (const dir of [paths.requests, paths.plans, paths.capabilities, paths.briefedAuthorizations]) {
    try { if (readdirSync(dir).length > 0) return false; } catch { return false; }
  }
  return true;
}

export function verifyHumanGuardOverrideAudit({ rootDir, spawn = spawnSync } = {}) {
  const repo = topology(rootDir, spawn);
  const paths = storage(repo.common);
  if (isUninitializedOverrideStore(paths)) {
    return {
      schema: "pipeline.human-guard-override-audit-verification.v1",
      status: "valid",
      entries: 0,
      lastMac: null,
    };
  }
  const secret = key(paths);
  const entries = verifiedAuditEntries(paths, secret);
  return {
    schema: "pipeline.human-guard-override-audit-verification.v1",
    status: "valid",
    entries: entries.length,
    lastMac: entries.at(-1)?.mac ?? null,
  };
}

export function inspectHumanGuardOverrideAudit({ rootDir, spawn = spawnSync } = {}) {
  try {
    const repo = topology(rootDir, spawn);
    const paths = storage(repo.common);
    return publicAuditState(auditState(paths, key(paths)));
  } catch (error) {
    if (error instanceof HumanGuardOverrideError) {
      return {
        schema: AUDIT_STATE_SCHEMA,
        status: "terminal-invalid",
        reason: error.message,
        code: error.code,
      };
    }
    throw error;
  }
}

export function repairHumanGuardOverrideAudit({
  rootDir,
  expectedPreimageSha256,
  activate = false,
  nowMs = Date.now(),
  spawn = spawnSync,
  dependencies = {},
} = {}) {
  if (!activate || !SHA256.test(expectedPreimageSha256 ?? "")) {
    fail("HGO-AUDIT-REPAIR-CONFIRMATION", "audit repair requires its inspected preimage and explicit activation");
  }
  const repo = topology(rootDir, spawn);
  const paths = storage(repo.common);
  const initialSecret = key(paths);
  const initial = auditState(paths, initialSecret);
  if (initial.status === "terminal-invalid") fail("HGO-AUDIT", initial.reason);
  const idempotentRetry = initial.status === "valid"
    && completedAuditRepair(initial.ledger, initialSecret, expectedPreimageSha256) !== null;
  if (initial.status === "valid" && !idempotentRetry) {
    fail("HGO-AUDIT-REPAIR-NOT-REQUIRED", "audit ledger is already valid");
  }
  if (initial.status !== "valid" && initial.repairPreimageSha256 !== expectedPreimageSha256) {
    fail("HGO-AUDIT-REPAIR-DRIFT", "audit repair preimage no longer matches");
  }
  const challenge = `HGO-AUDIT-${expectedPreimageSha256.slice(0, 12).toUpperCase()}`;
  const confirmation = runRegisteredAttendedChatGateConfirmation({
    repository: inspectSignedDescriptorCustodyRepository(rootDir),
    summaryLines: [
      "Human Guard Override audit repair",
      `Repository: ${repo.root}`,
      `Authenticated head entries: ${initial.status === "valid" ? initial.entries : initial.headEntries}`,
      `Authenticated contiguous tail entries: ${initial.status === "valid" ? 0 : initial.tailEntries}`,
      `Repair preimage: ${expectedPreimageSha256}`,
      `Confirmation: ${challenge}`,
    ],
    expected: challenge,
  });
  if (!confirmation.ok) {
    const code = confirmation.code === CHAT_GATE_NOT_ATTENDED
      ? "HGO-AUDIT-REPAIR-NOT-ATTENDED"
      : "HGO-AUDIT-REPAIR-CONFIRMATION-MISMATCH";
    fail(code, "audit repair requires an attended terminal and exact typed readback");
  }

  let lock;
  try {
    const secret = key(paths);
    lock = acquireAuditLock(paths, secret, { ...dependencies, purpose: "existing" });
    const state = auditState(paths, secret);
    if (state.status === "terminal-invalid") fail("HGO-AUDIT", state.reason);
    if (state.status === "valid") {
      if (completedAuditRepair(state.ledger, secret, expectedPreimageSha256) !== null) {
        return {
          schema: AUDIT_REPAIR_SCHEMA,
          status: "already-repaired",
          entries: state.entries,
          repairPreimageSha256: expectedPreimageSha256,
        };
      }
      fail("HGO-AUDIT-REPAIR-DRIFT", "audit ledger changed before repair");
    }
    if (state.repairPreimageSha256 !== expectedPreimageSha256) {
      fail("HGO-AUDIT-REPAIR-DRIFT", "audit repair preimage no longer matches");
    }

    let entries = state.ledger.entries;
    let ledgerBytes = state.ledger.ledgerBytes;
    if (!state.completionPending) {
      const event = {
        type: "audit-repaired",
        at: new Date(nowMs).toISOString(),
        repairPreimageSha256: expectedPreimageSha256,
        priorHeadEntries: state.headEntries,
        recoveredTailEntries: state.tailEntries,
      };
      const core = {
        schema: AUDIT_SCHEMA,
        sequence: entries.length + 1,
        previousMac: entries.at(-1)?.mac ?? "0".repeat(64),
        event,
      };
      const entry = { ...core, mac: createHmac("sha256", secret).update(canonical(core)).digest("hex") };
      entries = [...entries, entry];
      ledgerBytes = Buffer.concat([ledgerBytes, Buffer.from(`${JSON.stringify(entry)}\n`, "utf8")]);
      // Ledger first is deliberate. If interrupted here, the authenticated old
      // head still binds its exact prefix and the authenticated repair event lets
      // a retry finish the head without appending a second repair event.
      writeAtomic(paths.audit, ledgerBytes);
      dependencies.afterLedgerWriteFn?.();
    }
    writeAtomic(paths.auditHead, Buffer.from(`${JSON.stringify(auditHead(secret, entries, ledgerBytes))}\n`, "utf8"));
    const verified = requireValidAuditState(paths, secret);
    if (completedAuditRepair(verified.ledger, secret, expectedPreimageSha256) === null) {
      fail("HGO-AUDIT", "audit repair readback is invalid");
    }
    return {
      schema: AUDIT_REPAIR_SCHEMA,
      status: state.completionPending ? "completed" : "repaired",
      entries: verified.entries,
      repairPreimageSha256: expectedPreimageSha256,
    };
  } finally {
    releaseOwnedAuditLock(lock);
  }
}

export function hgoRedactDisclosure(value) {
  return (typeof value === "string" ? value : "")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/gu,"[redacted private key]")
    .replace(/(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16})/gu,"[redacted credential]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/giu,"Bearer [redacted]")
    .replace(/((?:token|password|secret|authorization)\s*[:=]\s*)["']?[^\s,;"']+/giu,"$1[redacted]")
    .replace(/(^|[\s"'(])(?:[A-Za-z]:[\\/]|\/)[^\s"')]+/gu,"$1[redacted absolute path]");
}

export const HGO_SUMMARY_MAX_LINES = 8;

export const HGO_SUMMARY_MAX_LINE_CHARS = 240;

export const HGO_SUMMARY_MAX_RATIONALE_CHARS = 160;

export const HGO_SUMMARY_MAX_PATHS = 8;

export function hgoDisplayText(value, limit) {
  const flat = hgoRedactDisclosure(value).replace(/\p{C}/gu, " ").replace(/\s+/gu, " ").trim();
  return flat.length <= limit
    ? { text: flat, truncated: false, length: flat.length }
    : { text: `${flat.slice(0, limit)}...`, truncated: true, length: flat.length };
}

export const hgoAuthorityTerminals = new WeakMap();

function hgoAuthorityLegacyOperation(port, observed, capability) {
  const handle = Object.freeze({}), data = hgoAuthorityPorts.get(port);
  const association = Object.freeze({state: "unbound", target: null});
  hgoAuthorityOperations.set(handle, {port, repository: data.repository, association,
    entry: "legacy-authenticated-capability", path: observed.path, planSha256: capability.planSha256,
    bindingSha256: sha({repository: data.repository, association, capabilitySha256: observed.ref.sha256}),
    phase: "armed", sourceFacts: Object.freeze([observed.fact])});
  return handle;
}

function hgoAuthorityIndexedData(port, holdPath) {
  const {repository} = hgoAuthorityPorts.get(port), {record} = hgoAuthorityReadHold(repository, holdPath);
  if (record.inputSha256 !== sha(record.input)
      || record.bindingSha256 !== sha({repository, association: record.association, entry: record.entry,
        inputSha256: record.inputSha256, preimageRefs: record.preimageRefs})) hgoAuthorityFailure("hgo:hold-binding-digest");
  if (!exactKeys(record.memberRef, ["path", "sha256", "size"]) || typeof record.memberRef.path !== "string"
      || !record.memberRef.path.startsWith(".git/agent-pipeline/session-authority/")
      || record.memberRef.path.includes("\\") || record.memberRef.path.split("/").some(part => !part || part === ".." || part === ".")) {
    hgoAuthorityFailure("hgo:indexed-member-reference");
  }
  const originalMember = hgoAuthorityPhysical(repository, join(repository.commonDir, record.memberRef.path.slice(5)), "audit");
  const member = JSON.parse(originalMember.bytes.toString("utf8"));
  if (member.producerId !== "human-guard-override" || member.bindingSha256 !== record.bindingSha256
      || canonical(member.association) !== canonical(record.association)) hgoAuthorityFailure("hgo:indexed-member-binding");
  return {port, repository, association: record.association, entry: record.entry, input: record.input,
    inputSha256: record.inputSha256, bindingSha256: record.bindingSha256, preimageRefs: record.preimageRefs,
    authorizationPath: join(repository.commonDir, record.authorizationPath), phase: "armed", holdPath,
    memberRef: originalMember.ref, memberHandle: null};
}

export function hgoRetiredExpired(row, nowMs = Date.now()) {
  let value;
  try { value = JSON.parse(row.bytes.toString("utf8")); } catch { return false; }
  if (!object(value) || !HGO_RETIRED_SCHEMAS.has(value.schema) || typeof value.expiresAt !== "string") return false;
  const expiry = Date.parse(value.expiresAt);
  return Number.isFinite(expiry) && new Date(expiry).toISOString() === value.expiresAt && expiry <= nowMs ? value : false;
}

export function hgoAuthorityValidatedInventory(port, inventory) {
  const {repository} = hgoAuthorityPorts.get(port), indexed = new Map();
  for (const observed of inventory.groups.get("audit")) {
    if (dirname(observed.path) !== inventory.paths.authorityHolds) continue;
    if (!/^[a-f0-9]{64}\.json$/u.test(basename(observed.path))) hgoAuthorityFailure("hgo:unknown-hold-index");
    const data = hgoAuthorityIndexedData(port, observed.path);
    if (indexed.has(data.authorizationPath)) hgoAuthorityFailure("hgo:duplicate-authorization-owner");
    hgoAuthorityObserved(data); indexed.set(data.authorizationPath, data);
  }
  for (const row of inventory.groups.get("requests")) {
    if (!/^[a-f0-9]{64}\.json$/u.test(basename(row.path))) hgoAuthorityFailure("hgo:unknown-request");
    if (hgoRetiredExpired(row)) continue;
    validatedRequest(inventory.paths, basename(row.path).slice(0, -5));
  }
  for (const row of inventory.groups.get("plans")) {
    if (hgoRetiredExpired(row)) continue;
    if (basename(row.path).endsWith(".disclosure.json")) {
      const index = validatedDisclosureIndex(row.path);
      if (index.root !== hgoAuthorityPorts.get(port).repository.primaryRoot) hgoAuthorityFailure("hgo:disclosure-index-root");
      continue;
    }
    const planned = validatedPlan(row.path);
    if (row.path !== planPath(inventory.paths, planned.requestSha256, planned.authorSourceRoot)) hgoAuthorityFailure("hgo:unknown-plan-path");
  }
  const legacyOperations = [];
  for (const observed of inventory.groups.get("capabilities")) {
    if (!/^[a-f0-9]{64}\.json$/u.test(basename(observed.path))) hgoAuthorityFailure("hgo:unknown-capability");
    if (hgoRetiredExpired(observed) && !indexed.has(observed.path)) continue;
    const capability = validatedCapability(inventory.paths, observed.path);
    if (!hasAuthorizedAuditEntry(inventory.paths, capability)) hgoAuthorityFailure("hgo:capability-audit-unavailable");
    const data = indexed.get(observed.path);
    if (capability.status === "armed") {
      if (data) { const handle = Object.freeze({}); hgoAuthorityOperations.set(handle, data); legacyOperations.push(handle); }
      else legacyOperations.push(hgoAuthorityLegacyOperation(port, observed, capability));
    }
  }
  for (const observed of inventory.groups.get("briefed-authorizations")) {
    const record = hgoAuthorityBriefed(repository, observed.path), data = indexed.get(observed.path.replace(/\.revoked\.json$/u, ".json"));
    if (!data) hgoAuthorityFailure("hgo:unbound-briefed-authority-held");
    if (basename(observed.path) !== `${record.id}.json` && basename(observed.path) !== `${record.id}.revoked.json`) hgoAuthorityFailure("hgo:unknown-briefed-path");
    if (data.phase === "armed") { const handle = Object.freeze({}); hgoAuthorityOperations.set(handle, data); legacyOperations.push(handle); }
  }
  if (inventory.groups.get("locks").length) hgoAuthorityFailure("hgo:producer-lock-held");
  return {indexed, legacyOperations};
}

export function hgoConsumptionBoundary(repo, consume) {
  const legacy = hgoLegacyControlOperation(repo, consume);
  if (legacy.status === "legacy-completed") return legacy.result;
  const repository = inspectSignedDescriptorCustodyRepository(repo.root);
  return sessionAuthorityRegistry.withSessionAuthorityBoundary({repository}, boundary => {
    const active = hgoAuthorityExecuting.getStore();
    if (active && canonical(active.repository) === canonical(repository) && active.memberHandle) return consume();
    const paths = hgoAuthorityPaths(repository), recovered = [];
    if (hgoAuthorityScopePresent(repository, paths.authorityHolds)) {
      const port = hgoAuthorityPortByCommon.get(repository.commonDir) ?? hgoPortCallbacks.createPort({repository});
      const inventory = hgoAuthorityInventory(repository), {indexed} = hgoAuthorityValidatedInventory(port, inventory);
      for (const data of indexed.values()) {
        if (data.entry === "authorize-briefed" || data.phase !== "armed") continue;
        const actual = port.recoverOperation({memberRef: data.memberRef});
        const operation = hgoAuthorityOperation(port, actual.operationHandle);
        sessionAuthorityRegistry.inspectSourceOwnedSessionAuthorityMember({boundary, producerPort: port,
          memberHandle: operation.memberHandle, operationHandle: actual.operationHandle, expectedMemberRef: operation.memberRef});
        recovered.push({port, operationHandle: actual.operationHandle, operation});
      }
    }
    const result = consume();
    if (result?.status === "consumed") {
      const matches = recovered.filter(row => row.operation.input.planSha256 === result.planSha256);
      if (matches.length > 1) hgoAuthorityFailure("hgo:ambiguous-owning-consumption");
      if (matches.length === 1) {
        const {port, operationHandle, operation} = matches[0], observed = hgoAuthorityObserved(operation);
        if (observed.phase !== "terminal-observed") hgoAuthorityFailure("hgo:consumption-terminal-readback");
        const advanced = sessionAuthorityRegistry.advanceSessionAuthorityMember({boundary, producerPort: port,
          memberHandle: operation.memberHandle, expectedMemberRef: operation.memberRef, operationHandle});
        operation.memberRef = advanced.memberRef;
        const terminalHandle = Object.freeze({});
        hgoAuthorityTerminals.set(terminalHandle, {port, operationHandle, terminal: "consumed"});
        const released = sessionAuthorityRegistry.releaseSessionAuthorityMember({boundary, producerPort: port,
          memberHandle: operation.memberHandle, expectedMemberRef: operation.memberRef, terminalHandle});
        operation.memberRef = released.memberRef;
      }
    }
    return result;
  });
}
