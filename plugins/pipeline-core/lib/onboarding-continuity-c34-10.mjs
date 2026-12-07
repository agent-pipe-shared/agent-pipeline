// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-10" (layer 9), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomUUID } from "node:crypto";
import { renderPoTerminalCommand } from "./copy-safe-command.mjs";
import { signatureHandoverPurpose } from "./critical-action-approval-card.mjs";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { projectReadContinuityStatus } from "./continuity-status.mjs";
import { readState as readSanctionedState } from "./continuity-status-core.mjs";
import { PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, PRD_ACKNOWLEDGEMENT_MARKER, poGateProfileProjectionPaths, resolvePoGateRepositoryTopology } from "./po-gate-authority.mjs";
import { initializePoGateProfileReceipt, publishPoGateProfileReceipt } from "./po-gate-profile-publisher.mjs";
import { correctPromotedLanguage } from "./onboarding-language-correction.mjs";
import { readCriticalHumanProofPolicy, readHumanApprovalMode, verifyAgainstTrustAnchors } from "./critical-human-proof-policy.mjs";
import { SHA256_RE, absoluteProjectPath, acquireLock, assertPhysicalChain, canonicalJson, canonicalSha256, continuityAuthorityEqual, continuityAuthorityRepository, defaultGitSpawn, exactKeys, fail, fsyncDirectory, isObject, observeOptionalProjectFile, physicalRoot, readPhysicalFile, releaseLock, resolvePrivate, sha256, unlinkOwned, writeExclusiveSynced } from "./onboarding-continuity-support.mjs";
import { SESSION_CLEANUP_BINDING_BASENAME, promotedPrivateCleanupBinding, readPrivateCleanupBinding, replacePromotedPrivateCleanupBinding } from "./onboarding-continuity-session-cleanup-private.mjs";
import { BOOTSTRAP_ACKNOWLEDGEMENT_APPLY_SCHEMA, BOOTSTRAP_ACKNOWLEDGEMENT_PLAN_SCHEMA, BOOTSTRAP_ACKNOWLEDGEMENT_RECEIPT_SCHEMA, DEFAULT_ONBOARDING_SCRIPT, HISTORY_BASENAME, KICKOFF_APPLY_SCHEMA, KICKOFF_PROMOTION_CLEANUP_RECOVERY_APPLY_SCHEMA, KICKOFF_SUPERSESSION_BASENAME, SimulatedKickoffCrash, observeDetailed } from "./onboarding-continuity-c34-1.mjs";
import { classifyOnboardingContinuity } from "./onboarding-continuity-c34-2.mjs";
import { continuityAuthorityPorts } from "./onboarding-continuity-c34-4.mjs";
import { initialAuthorityPaths } from "./onboarding-continuity-c34-5.mjs";
import { promotionArtifacts, promotionResult, recognisedKickoff } from "./onboarding-continuity-c34-6.mjs";
import { buildKickoffPromotionPlan, currentTarget, readOnboardingIntakeCheckpoint, resolveBootstrapBindInputs, validatePromotionPlan } from "./onboarding-continuity-c34-7.mjs";
import { readIntakeMaterialInputChunks } from "./onboarding-continuity-c34-8.mjs";
import { appendBootstrapAcknowledgementMarker, bootstrapAcknowledgementPlan, bootstrapAcknowledgementReceipt, configuredPoKeyDirectory, decodeBootstrapAcknowledgementPrd, observeConfiguredPoTrustAnchor, onlyBootstrapAcknowledgementPrdDrift, projectTrustAnchors, readBootstrapAcknowledgementRequestByIntent, readExactBootstrapAcknowledgementRequest, writeBootstrapAcknowledgementReceipt, writeBootstrapAcknowledgementRequest } from "./onboarding-continuity-c34-9.mjs";

function configuredSignerMatchesProjectTrust(directory, policy, deps = {}) {
  const observed = observeConfiguredPoTrustAnchor(directory, deps);
  if (observed?.status !== "present" || observed.anchor === null || typeof observed.anchor !== "object") {
    return { status: "unavailable" };
  }
  const anchors = projectTrustAnchors(policy);
  // An empty v3 trust-anchor list deliberately means that the project accepts
  // any otherwise well-formed Ed25519 proof. The planner must mirror the
  // verifier's contract: the configured signer still has to expose a safe,
  // readable identity, but it need not match a deliberately unrestricted set.
  if (anchors.length === 0) return { status: "matched" };
  const matches = anchors.some((anchor) => anchor?.keyReference === observed.anchor.keyReference
    && anchor?.publicKeySha256 === observed.anchor.publicKeySha256);
  return matches ? { status: "matched" } : { status: "mismatch" };
}

function observeBootstrapAcknowledgementProofVerification(plan, deps = {}) {
  const proof = observeOptionalProjectFile(plan.root, plan.proofPath, "signature acknowledgement proof");
  if (proof.status !== "present") return { proof, status: proof.status };
  let value;
  try { value = JSON.parse(proof.raw.toString("utf8")); } catch { return { proof, status: "invalid" }; }
  const policy = (deps.readCriticalHumanProofPolicy ?? readCriticalHumanProofPolicy)(plan.root);
  if (!policy.ok) return { proof, status: "invalid" };
  try {
    const verified = (deps.verifyAgainstTrustAnchors ?? verifyAgainstTrustAnchors)({
      intent: { sha256: plan.intentSha256 }, anchors: projectTrustAnchors(policy), proof: value,
    });
    return { proof, status: verified.verified ? "verified" : "invalid" };
  } catch {
    return { proof, status: "invalid" };
  }
}

function bootstrapAcknowledgementSignAction(plan) {
  let lang = "en"; try { for (const r of [".agent-pipeline/pipeline-state.json", ".claude/pipeline-state.json"]) if (existsSync(join(plan.root, r))) { const v = JSON.parse(readFileSync(join(plan.root, r), "utf8"))?.continuity?.runtime?.humanFacingLanguage; if (v === "de" || v === "en") { lang = v; break; } } } catch {}
  const argv = [join(dirname(DEFAULT_ONBOARDING_SCRIPT), "po-human-approval.mjs"), "sign-intent", "--repo-root", plan.root, "--request", plan.requestPath];
  const rendered = renderPoTerminalCommand({ label: "PO signs bootstrap acknowledgement", executable: process.execPath, argv });
  return {
    kind: "external-operator",
    executionBoundary: "attended-external-tool",
    invocation: "user-copy-only",
    mutation: true,
    requiresConfirmation: true,
    executable: process.execPath,
    argv,
    copyCommand: rendered.copyCommand,
    poCommand: rendered.text,
    signaturePurpose: signatureHandoverPurpose({ kind: "bootstrap-plan-acknowledgement", language: lang }),
    expected: { schema: "pipeline.po-approval-proof.v1", intentSha256: plan.intentSha256 },
  };
}

function bootstrapAcknowledgementChatAction(plan) {
  return {
    // `human_approval: chat` is explicitly the non-attested policy.  The PO's
    // chat response is the one human decision; asking them to retype a derived
    // token in a terminal both duplicates that decision and makes Codex, Claude
    // and Antigravity behave differently.  The returned action is deliberately
    // still digest-bound to the reviewed staging bytes, but is run by the agent
    // after it receives that response.
    kind: "command",
    executionBoundary: "local-process",
    invocation: "agent-tool-call",
    mutation: true,
    requiresConfirmation: false,
    executable: process.execPath,
    argv: [DEFAULT_ONBOARDING_SCRIPT, "bootstrap-acknowledge-chat-apply", "--root", plan.root,
      "--plan-sha256", plan.intentSha256, "--activate"],
    expected: { schema: BOOTSTRAP_ACKNOWLEDGEMENT_APPLY_SCHEMA, statuses: ["applied"] },
  };
}

// Chat-mode acknowledgement has the same PRD/spec and digest binding as the
// signature route.  Its boundary is the PO's explicit in-chat answer, as
// selected by `gates.human_approval: chat`; it never creates a second terminal
// ceremony.
export function planOnboardingBootstrapAcknowledgementChat({
  rootDir, repositoryCapability = "local", spawn = defaultGitSpawn,
} = {}) {
  const plan = bootstrapAcknowledgementPlan({ rootDir, repositoryCapability, spawn });
  return {
    schema: "pipeline.bootstrap-plan-acknowledgement-chat-plan.v1",
    status: "confirmation-required",
    root: plan.root,
    intentSha256: plan.intentSha256,
    prd: plan.action.prd,
    spec: plan.action.spec,
    nextAction: bootstrapAcknowledgementChatAction(plan),
  };
}

export function planOnboardingBootstrapAcknowledgement({
  rootDir, runner = "codex", repositoryCapability = "local", spawn = defaultGitSpawn, deps = {},
} = {}) {
  const plan = bootstrapAcknowledgementPlan({ rootDir, repositoryCapability, spawn });
  const configuredDirectory = configuredPoKeyDirectory(plan.root, deps);
  if (configuredDirectory.status !== "present") fail("BOOTSTRAP-ACK-TRUST-ANCHOR-UNAVAILABLE", "signature acknowledgement requires a valid configured PO signing-key directory");
  const directory = configuredDirectory.directory;
  const policy = (deps.readCriticalHumanProofPolicy ?? readCriticalHumanProofPolicy)(plan.root);
  if (!policy.ok) fail("BOOTSTRAP-ACK-TRUST-POLICY", "signature acknowledgement requires a valid project trust policy before signing");
  const signer = configuredSignerMatchesProjectTrust(directory, policy, deps);
  if (signer.status === "unavailable") fail("BOOTSTRAP-ACK-SIGNER-POLICY-UNAVAILABLE", "the configured PO signing-key directory has no readable valid trust-policy.json");
  if (signer.status !== "matched") fail("BOOTSTRAP-ACK-SIGNER-TRUST-MISMATCH", "the configured PO signing key is not declared by this project's trust policy");
  const request = writeBootstrapAcknowledgementRequest(plan.root, plan);
  return {
    schema: BOOTSTRAP_ACKNOWLEDGEMENT_PLAN_SCHEMA,
    status: "signature-required",
    root: plan.root,
    runner,
    intentSha256: plan.intentSha256,
    prd: plan.action.prd,
    spec: plan.action.spec,
    requestPath: plan.requestPath,
    proofPath: plan.proofPath,
    requestWritten: request.written,
    nextAction: bootstrapAcknowledgementSignAction(plan),
  };
}

export function observeOnboardingBootstrapAcknowledgementSignature({
  rootDir, repositoryCapability = "local", spawn = defaultGitSpawn, deps = {},
} = {}) {
  const plan = bootstrapAcknowledgementPlan({ rootDir, repositoryCapability, spawn });
  const request = readExactBootstrapAcknowledgementRequest(plan.root, plan);
  const proofVerification = observeBootstrapAcknowledgementProofVerification(plan, deps);
  const configuredDirectory = configuredPoKeyDirectory(plan.root, deps);
  const directory = configuredDirectory.directory;
  const policy = (deps.readCriticalHumanProofPolicy ?? readCriticalHumanProofPolicy)(plan.root);
  const signer = configuredDirectory.status !== "present" || !policy.ok
    ? { status: "unavailable" }
    : configuredSignerMatchesProjectTrust(directory, policy, deps);
  return {
    ...plan,
    requestStatus: request.status,
    proofStatus: proofVerification.proof.status,
    proofVerificationStatus: proofVerification.status,
    signAction: request.status === "present" && configuredDirectory.status === "present" && signer.status === "matched"
      ? bootstrapAcknowledgementSignAction(plan)
      : null,
  };
}

export function applyOnboardingBootstrapAcknowledgement({
  rootDir, expectedPlanSha256, proofPath, attendedChat = false, activate = false, repositoryCapability = "local", spawn = defaultGitSpawn, deps = {},
} = {}) {
  if (activate !== true) fail("BOOTSTRAP-ACK-ACTIVATION-REQUIRED", "plan acknowledgement apply requires explicit activation");
  const plan = bootstrapAcknowledgementPlan({ rootDir, repositoryCapability, spawn });
  if (expectedPlanSha256 !== plan.intentSha256) {
    const expectedRequest = typeof expectedPlanSha256 === "string" && /^[a-f0-9]{64}$/u.test(expectedPlanSha256)
      ? readBootstrapAcknowledgementRequestByIntent(plan.root, expectedPlanSha256)
      : { status: "invalid" };
    if (expectedRequest.status === "present" && onlyBootstrapAcknowledgementPrdDrift(expectedRequest.value.action, plan.action)) {
      fail("BOOTSTRAP-ACK-PRD-DRIFT", "the staging PRD changed after the signature plan was created");
    }
    fail("BOOTSTRAP-ACK-PLAN-DRIFT", "the signature acknowledgement plan is no longer current");
  }
  let verified = null;
  if (!attendedChat) {
    if (proofPath !== plan.proofPath) fail("BOOTSTRAP-ACK-PROOF-PATH", "the signature acknowledgement proof path is not the plan-bound scratch path");
    if (readExactBootstrapAcknowledgementRequest(plan.root, plan).status !== "present") fail("BOOTSTRAP-ACK-REQUEST-DRIFT", "the signature acknowledgement request is absent or changed");
    const proof = observeOptionalProjectFile(plan.root, plan.proofPath, "signature acknowledgement proof");
    if (proof.status !== "present") fail("BOOTSTRAP-ACK-PROOF-UNAVAILABLE", "the signed acknowledgement proof is unavailable");
    let proofValue;
    try { proofValue = JSON.parse(proof.raw.toString("utf8")); } catch { fail("BOOTSTRAP-ACK-PROOF-INVALID", "the signed acknowledgement proof is malformed"); }
    const policy = (deps.readCriticalHumanProofPolicy ?? readCriticalHumanProofPolicy)(plan.root);
    if (!policy.ok) fail("BOOTSTRAP-ACK-TRUST-POLICY", "the project trust policy is unavailable");
    const anchors = policy.trustAnchors ?? (policy.trustAnchor === null ? [] : [policy.trustAnchor]);
    verified = (deps.verifyAgainstTrustAnchors ?? verifyAgainstTrustAnchors)({ intent: { sha256: plan.intentSha256 }, anchors, proof: proofValue });
    if (!verified.verified) fail("BOOTSTRAP-ACK-PROOF-INVALID", "the signed acknowledgement proof does not verify for this exact plan");
  }
  // Persist the exact human-decision evidence *before* changing the PRD.  A
  // failed replacement can then be retried against the same receipt; a
  // successful replacement can later carry the one proof into approve-plan.
  // This is intentionally not an authority on its own: every later consumer
  // rechecks the signed request, the proof and the currently authoritative
  // PRD/spec identities.
  const receipt = bootstrapAcknowledgementReceipt(plan, verified, attendedChat);
  const persistedReceipt = writeBootstrapAcknowledgementReceipt(plan.root, plan, receipt);
  const target = absoluteProjectPath(plan.root, plan.action.prd.path, "staging PRD");
  assertPhysicalChain(plan.root, target, { leafMayBeAbsent: false });
  const current = readPhysicalFile(target, "staging PRD");
  if (sha256(current) !== plan.action.prd.sha256) fail("BOOTSTRAP-ACK-PRD-DRIFT", "the staging PRD changed after the signature plan was created");
  const next = appendBootstrapAcknowledgementMarker(current);
  if (next === null) fail("BOOTSTRAP-ACK-PRD-MARKER", "the staging PRD cannot safely receive one acknowledgement marker");
  let fd;
  let temporaryRecord;
  let committed = false;
  try {
    fd = openSync(target, constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd);
    const before = lstatSync(target);
    if (!opened.isFile() || before.isSymbolicLink() || opened.dev !== before.dev || opened.ino !== before.ino) fail("BOOTSTRAP-ACK-PRD-IDENTITY", "the staging PRD identity changed before acknowledgement");
    const suffixSource = (deps.randomUUID ?? randomUUID)();
    if (typeof suffixSource !== "string" || !/^[a-f0-9-]{32,64}$/iu.test(suffixSource)) {
      fail("BOOTSTRAP-ACK-RANDOM-UNAVAILABLE", "signature acknowledgement temporary-name source is invalid");
    }
    const temporary = join(
      dirname(target),
      `.${basename(target)}.bootstrap-ack-${suffixSource.replaceAll("-", "")}.tmp`,
    );
    // The marker is a human-authorized transition. Never truncate its signed
    // preimage in place: a failed write must leave the original document and
    // its plan digest retryable. The same-directory replace is atomic.
    temporaryRecord = writeExclusiveSynced(temporary, next, opened.mode & 0o777);
    assertPhysicalChain(plan.root, target, { leafMayBeAbsent: false });
    if (sha256(readPhysicalFile(target, "staging PRD")) !== plan.action.prd.sha256) {
      fail("BOOTSTRAP-ACK-PRD-DRIFT", "the staging PRD changed before acknowledgement replacement");
    }
    // Windows cannot replace a pathname while this process still holds the
    // target descriptor open.  The descriptor was used only for identity
    // validation (not locking); close it after the final physical-chain and
    // digest readback, before the same-directory atomic replacement.  Keeping
    // it open made every otherwise valid Windows signature acknowledgement
    // collapse into the generic BOOTSTRAP-ACK-WRITE error.
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, target);
    temporaryRecord = null;
    committed = true;
    fsyncDirectory(dirname(target));
  } catch (error) {
    if (error?.code?.startsWith("BOOTSTRAP-ACK-")) throw error;
    fail("BOOTSTRAP-ACK-WRITE", "the staging PRD acknowledgement could not be written safely");
  } finally {
    if (fd !== undefined) closeSync(fd);
    if (!committed && temporaryRecord) {
      try { unlinkOwned(temporaryRecord); } catch {}
    }
  }
  return {
    schema: BOOTSTRAP_ACKNOWLEDGEMENT_APPLY_SCHEMA,
    status: "applied",
    root: plan.root,
    intentSha256: plan.intentSha256,
    prd: { ...plan.action.prd, postSha256: sha256(next) },
    spec: plan.action.spec,
    signer: verified?.signer ?? null,
    proofSha256: verified?.proofSha256 ?? null,
    acknowledgementMode: attendedChat ? "chat" : "signature",
    receiptPath: plan.receiptPath,
    receiptWritten: persistedReceipt.written,
  };
}

function acknowledgementReceiptCandidates(root) {
  const scratch = absoluteProjectPath(root, "scratch", "bootstrap acknowledgement scratch directory");
  if (!existsSync(scratch)) return [];
  try {
    assertPhysicalChain(root, scratch, { leafMayBeAbsent: false });
    const names = readdirSync(scratch);
    // A repository may retain old acknowledgements, but an unbounded directory
    // walk is never an approval primitive.
    if (names.length > 256) return [];
    return names
      .filter((name) => /^bootstrap-plan-acknowledgement-receipt-[a-f0-9]{64}\.json$/u.test(name))
      .map((name) => {
        const path = join(scratch, name);
        try {
          const stat = lstatSync(path);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 65_536) return null;
          return { path, value: JSON.parse(readPhysicalFile(path, "bootstrap acknowledgement receipt").toString("utf8")) };
        } catch { return null; }
      })
      .filter((entry) => entry !== null);
  } catch {
    return [];
  }
}

function validBootstrapAcknowledgementReceipt(value, root) {
  if (!exactKeys(value, new Set(["schema", "intentSha256", "action", "acknowledgementMode", "proofSha256", "signer"]))
    || value.schema !== BOOTSTRAP_ACKNOWLEDGEMENT_RECEIPT_SCHEMA
    || !SHA256_RE.test(value.intentSha256 ?? "")
    || !isObject(value.action)
    || canonicalSha256(value.action) !== value.intentSha256
    || value.action.kind !== "bootstrap-plan-acknowledgement"
    || value.action.root !== root
    || !exactKeys(value.action, new Set(["kind", "decision", "root", "featureId", "checkpoint", "prd", "spec"]))
    || !isObject(value.action.prd) || !isObject(value.action.spec)
    || typeof value.action.prd.path !== "string" || !SHA256_RE.test(value.action.prd.sha256 ?? "")
    || typeof value.action.spec.path !== "string" || !SHA256_RE.test(value.action.spec.sha256 ?? "")
    || !new Set(["chat", "signature"]).has(value.acknowledgementMode)) return false;
  if (value.acknowledgementMode === "chat") return value.proofSha256 === null && value.signer === null;
  return SHA256_RE.test(value.proofSha256 ?? "")
    && exactKeys(value.signer, new Set(["keyReference", "publicKeySha256"]))
    && typeof value.signer.keyReference === "string" && value.signer.keyReference.length > 0
    && SHA256_RE.test(value.signer.publicKeySha256 ?? "");
}

function acknowledgedPreimageMatches(authorityPrd, expectedSha256) {
  const text = decodeBootstrapAcknowledgementPrd(authorityPrd);
  if (text === null || [...text.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)].length !== 1) return false;
  const suffix = `\n\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n`;
  if (!text.endsWith(suffix)) return false;
  // appendBootstrapAcknowledgementMarker preserves the staging preimage byte
  // for byte. Removing its fixed suffix therefore recovers every valid source
  // shape, including one with any number of terminal newlines.
  const prefix = text.slice(0, -suffix.length);
  return sha256(Buffer.from(prefix, "utf8")) === expectedSha256;
}

/**
 * Re-observe the one bootstrap acknowledgement after promotion.  The caller
 * cannot nominate an arbitrary proof: only a receipt whose request, proof,
 * current authority PRD and current authority spec all coincide is usable.
 */
export function observeOnboardingBootstrapPlanApproval({
  rootDir, authority, repositoryCapability = "local", deps = {},
} = {}) {
  let root;
  try { root = physicalRoot(rootDir); } catch { return { status: "unavailable" }; }
  if (!isObject(authority) || typeof authority.planPath !== "string" || typeof authority.specPath !== "string") {
    return { status: "unavailable" };
  }
  const prd = observeOptionalProjectFile(root, authority.planPath, "authoritative PRD");
  const spec = observeOptionalProjectFile(root, authority.specPath, "authoritative specification");
  if (prd.status !== "present" || spec.status !== "present") return { status: "unavailable" };
  const matches = acknowledgementReceiptCandidates(root)
    .filter(({ value }) => validBootstrapAcknowledgementReceipt(value, root));
  const matching = matches.filter(({ value }) => value.action.prd?.path === authority.planPath
    && value.action.spec?.path === authority.specPath
    && value.action.spec?.sha256 === sha256(spec.raw)
    && acknowledgedPreimageMatches(prd.raw, value.action.prd.sha256));
  if (matching.length !== 1) return { status: matching.length === 0 ? "unavailable" : "ambiguous" };
  const { path: receiptPath, value: receipt } = matching[0];
  const proofPath = `scratch/bootstrap-plan-acknowledgement-proof-${receipt.intentSha256}.json`;
  if (receipt.acknowledgementMode === "chat") {
    return { status: "chat", receiptPath: relative(root, receiptPath).split(sep).join("/"), intentSha256: receipt.intentSha256 };
  }
  const proof = observeOptionalProjectFile(root, proofPath, "bootstrap acknowledgement proof");
  if (proof.status !== "present") return { status: "unavailable" };
  let proofValue;
  try { proofValue = JSON.parse(proof.raw.toString("utf8")); } catch { return { status: "invalid" }; }
  const policy = (deps.readCriticalHumanProofPolicy ?? readCriticalHumanProofPolicy)(root);
  if (!policy.ok) return { status: "invalid" };
  const anchors = policy.trustAnchors ?? (policy.trustAnchor === null ? [] : [policy.trustAnchor]);
  const verified = (deps.verifyAgainstTrustAnchors ?? verifyAgainstTrustAnchors)({ intent: { sha256: receipt.intentSha256 }, anchors, proof: proofValue });
  if (!verified.verified || verified.proofSha256 !== receipt.proofSha256
    || canonicalJson(verified.signer) !== canonicalJson(receipt.signer)) return { status: "invalid" };
  return {
    status: "verified",
    proofPath,
    receiptPath: relative(root, receiptPath).split(sep).join("/"),
    intentSha256: receipt.intentSha256,
    signer: verified.signer,
  };
}

export function applyOnboardingBootstrapBind({
  rootDir, repositoryCapability = "local", runner = "codex",
  onboardingScript = DEFAULT_ONBOARDING_SCRIPT, expectedPlanSha256, activate = false, deps = {},
} = {}) {
  if (activate !== true) fail("BOOTSTRAP-BIND-ACTIVATION-REQUIRED", "coordinator-sourced binding apply requires explicit activation");
  const spawn = deps.spawn ?? defaultGitSpawn;
  const resolved = resolveBootstrapBindInputs({ rootDir, repositoryCapability, spawn });
  // Mirrors applyProjectOnboardingKickoffPromotionV4's own convention exactly
  // (lib/project-onboarding-v3.mjs): apply ALWAYS reconstructs its comparison
  // plan with allowAppliedReplay: true, whether this is the first apply (falls
  // through to the ordinary build path, admission deferred to the direct
  // promotionArtifacts() call inside applyOnboardingKickoffPromotion itself) or
  // a replay of an already-committed binding.
  const plan = buildKickoffPromotionPlan({
    rootDir: resolved.root, profile: resolved.profile, featureId: resolved.featureId,
    planPath: resolved.planPath, prdPath: resolved.prdPath, specPath: resolved.specPath,
    designInputPath: resolved.designInputPath, runner, repositoryCapability, onboardingScript, spawn,
    coordinatorSourced: true, allowAppliedReplay: true,
  });
  const result = applyOnboardingKickoffPromotion({
    plan, expectedPlanSha256, activate, deps: { ...deps, spawn },
  });
  // pipeline.po-language-propagated-to-configured-pair (NVA-R5-LANGWIRE): this
  // apply used to return here, leaving language.human_facing (the pair
  // configuredLanguage()/po-gate-authority.mjs reads) on its seeded default
  // even when the PO's real answer was {de, en} -- applyOnboardingKickoffPromotion
  // (shared with the legacy kickoff-promotion wrapper) never touches it, only
  // ensureLocalPromotionPoProfileReceipt's receipt snapshot above, which
  // snapshots whatever those files ALREADY say. The legacy wrapper
  // (applyProjectOnboardingKickoffPromotionV4, lib/project-onboarding-v3.mjs)
  // already closes this with the SAME correction after its own promotion
  // call; this is the identical fix for the coordinator-sourced path. The
  // correction's own {de,en}-vs-else early return (unmodified, see that
  // module) is what keeps a non-{de,en} content language -- documentLanguage,
  // already written correctly by buildCoordinatorSourcedPromotionPlan -- out
  // of this pair entirely.
  //
  // Gated on "local" exactly like the legacy wrapper's own
  // `if (observed.repository.mode === "local")` guard, and additionally on
  // both files actually being present -- the same precondition
  // ensureLocalPromotionPoProfileReceipt already applies immediately above,
  // for the identical reason (this module's own unit tests exercise the
  // promotion machinery on its own, without a real project's early
  // apply-portable-seed having run yet; nothing to correct there).
  if (repositoryCapability === "local") {
    const projection = poGateProfileProjectionPaths(plan.root);
    const source = observeOptionalProjectFile(plan.root, projection.source, "PO profile source");
    const runtime = observeOptionalProjectFile(plan.root, projection.manifest, "PO profile runtime manifest");
    if (source.status === "present" && runtime.status === "present") {
      correctPromotedLanguage(plan.root, plan.authority.poLanguage, {
        readFileSync, writeFileSync, existsSync, lstatSync, openSync, fstatSync, closeSync, constants,
        publishPoGateProfileReceipt,
      });
    }
  }
  return result;
}

export function resultFromPersisted(plan, status, mutated, spawn = defaultGitSpawn) {
  const readback = projectReadContinuityStatus(readSanctionedState(plan.root));
  if (readback.code !== "CS-STATUS-ACTIVE" || readback.continuity.status !== "valid") {
    fail("KICKOFF-READBACK-INVALID", "sanctioned continuity readback rejected kickoff");
  }
  const continuity = classifyOnboardingContinuity({
    rootDir: plan.root,
    repositoryCapability: plan.repositoryCapability,
    spawn,
  });
  if (continuity.status !== "valid"
    || continuity.stateSha256 !== plan.targets.state.afterSha256
    || continuity.handoverSha256 !== plan.targets.handover.afterSha256
    || continuity.historySha256 !== plan.targets.history.afterSha256) {
    fail("KICKOFF-READBACK-INVALID", "kickoff hashes did not validate immediately");
  }
  return {
    schema: KICKOFF_APPLY_SCHEMA,
    status,
    root: plan.root,
    planSha256: plan.planSha256,
    mutated,
    continuity,
    readback,
  };
}

function kickoffSupersessionBytes(plan) {
  return Buffer.from(`${[
    "<!-- pipeline.kickoff-supersession.v1 -->",
    "# Superseded: nothing in this directory is authoritative",
    "",
    "The PRD and the specification here were the provisional bootstrap anchors",
    `of kickoff \`${plan.kickoff.featureId}\`. That kickoff was promoted, and the`,
    "package below replaced them as the digest-bound authority. These files are",
    "stale copies: do not read, cite, or edit them as if they still governed.",
    "",
    `- Feature: \`${plan.feature.id}\``,
    `- Profile: \`${plan.profile}\``,
    `- PRD (the approval subject): \`${plan.authority.prd.path}\``,
    `- Specification: \`${plan.authority.spec.path}\``,
    `- Design input: \`${plan.authority.designInput.path}\``,
    `- Promotion transaction: \`${plan.transactionSha256}\``,
    "",
    "This marker is an advisory annotation written by the promotion transaction",
    "after it commits. No gate reads it, and no record binds it; deleting it",
    "only stops this directory from naming what replaced it.",
    "",
  ].join("\n")}`, "utf8");
}

/**
 * Retire the provisional kickoff anchors by naming their successor.
 *
 * Removal was the other route and this transaction cannot offer it honestly.
 * It has no rollback: publication is roll-forward from a recoverable prefix,
 * and the only rollback in this module belongs to the kickoff apply. A removal
 * placed before the commit point would therefore destroy the very seed a
 * failed promotion is recovered from — `recognisedKickoff` requires both files
 * present — and a removal placed after it is an unrecoverable delete of a
 * directory whose full contents the transaction never knew. Annotation is the
 * retirement that stays inside what the transaction can guarantee.
 *
 * Consequently this runs last, after the State publication and after every
 * fault point: any failure leaves the provisional location byte for byte as it
 * was. It also cannot fail the committed transaction — a marker that could
 * turn a durable promotion into a reported failure would be exactly the trade
 * this route exists to avoid — and it never overwrites: an absent directory
 * (already cleaned) and an existing marker (already retired) are both left
 * alone. The price is bounded and stated: a crash between the State
 * publication and this write is replayed as a completed promotion, and replay
 * is zero-write, so that one promotion stays unmarked.
 */
function publishKickoffSupersession(plan, suffix) {
  if (!/^kickoff-[a-f0-9]{16}$/u.test(plan.kickoff?.featureId ?? "")) return;
  let marker;
  try {
    const provisional = initialAuthorityPaths(plan.kickoff.featureId);
    marker = absoluteProjectPath(plan.root,
      `${dirname(provisional.prd)}/${KICKOFF_SUPERSESSION_BASENAME}`,
      "kickoff supersession marker");
    assertPhysicalChain(plan.root, marker);
  } catch {
    return;
  }
  const directory = dirname(marker);
  if (!existsSync(directory) || existsSync(marker)) return;
  const temporary = join(directory, `.${KICKOFF_SUPERSESSION_BASENAME}.promotion-${suffix}.tmp`);
  try {
    writeExclusiveSynced(temporary, kickoffSupersessionBytes(plan), 0o644);
    if (existsSync(marker)) throw new Error("supersession marker appeared before publication");
    renameSync(temporary, marker);
    fsyncDirectory(directory);
  } catch {
    try {
      if (existsSync(temporary)) unlinkSync(temporary);
    } catch { /* The transaction is committed; the annotation is not worth a throw. */ }
  }
}

// The receipt this publishes must bind exactly the two files the PO-gate
// authority reads back FOR THIS repository -- resolved through that
// authority (`poGateProfileProjectionPaths`), never named here locally. That
// exact shortcut is the recorded past defect po-gate-profile-publisher.mjs's
// callers guard against: a receipt that bound the wrong manifest tier while
// looking correct only because both tiers happened to be seeded
// byte-identical.
//
// Coordinator-sourced promotion (bootstrap-bind-apply) is the measured real
// terminal step of local onboarding and never went through kickoff-apply --
// the one and only site that used to publish this receipt
// (`initializeKickoffPoProfile`, project-onboarding-v3.mjs) -- so a project
// that reaches "ready" through it previously ended with NO receipt at all,
// permanently: `submit-plan` refuses with PO-PROFILE-RECEIPT-INVALID and
// there is no site downstream that ever publishes one. Placing the ensure
// call here, inside the promotion apply BOTH promotion callers share
// (kickoff-promote-apply and bootstrap-bind-apply), closes it at the one
// place every local "ready" project's apply path actually passes through,
// rather than only the measured one -- and is a safe no-op for the
// kickoff-sourced caller, which already has a valid receipt from kickoff by
// the time promotion runs (`initializePoGateProfileReceipt` below is a pure
// readback-and-skip when a receipt is already valid).
//
// `initializePoGateProfileReceipt` is idempotent by construction: a
// currently-valid receipt is left completely untouched (no write, no
// timestamp bump), and only a genuinely absent/invalid one is published --
// atomically, and only if no receipt appears concurrently (link-then-unlink,
// never a blind overwrite) -- so a promotion replay can never duplicate or
// corrupt it.
//
// Local-repository projects only: a plugin-managed or remote project has a
// different profile authority and must never have a receipt forced on it
// from here, mirroring the existing repositoryCapability guard at the
// kickoff site this mirrors.
//
// This runs AFTER the promotion transaction has already committed (or was
// found already committed, on replay): receipt publication failing here must
// never read as "the promotion itself failed to commit". It therefore uses
// the same `{ committed: true }` KickoffError convention every other
// post-commit readback failure in this module already uses (e.g.
// KICKOFF-PROMOTION-PRIVATE-READBACK) instead of a bare throw a caller could
// mistake for "nothing happened, safe to retry blindly without checking
// state" -- a committed promotion left behind a receipt error is a real,
// named outcome here, not an accident of copying the kickoff site's
// unconditional throw. The retry story stays simple regardless: the commit
// itself is already durable and this function is idempotent, so re-running
// the same apply call both replays the commit cleanly and reattempts the
// receipt.
//
// `deps.initializePoGateProfileReceipt` follows the exact same injection
// convention every other collaborator on this apply already uses
// (`deps.spawn ?? defaultGitSpawn`, `deps.randomUUID ?? randomUUID`): a
// caller of the shared `applyOnboardingKickoffPromotion`/
// `applyOnboardingBootstrapBind` apply may already inject a stub for this
// exact dependency (project-onboarding-v3.mjs's own `deps(overrides)` has
// carried an overridable `initializePoGateProfileReceipt` since before this
// function existed, for callers that stub out real Git-topology resolution
// entirely) -- hard-importing the concrete implementation here instead would
// silently reach past that injection and spawn real `git` against whatever
// the caller's own stub was standing in for.
function ensureLocalPromotionPoProfileReceipt(plan, deps = {}) {
  if (plan.repositoryCapability !== "local") return;
  const projection = poGateProfileProjectionPaths(plan.root);
  const source = observeOptionalProjectFile(plan.root, projection.source, "PO profile source");
  const runtime = observeOptionalProjectFile(plan.root, projection.manifest, "PO profile runtime manifest");
  // Both files are seeded early in the real onboarding flow (apply-portable-
  // seed, lib/project-onboarding-v3.mjs) well before any promotion can run,
  // so their absence here means this apply is exercising this module's
  // promotion machinery on its own (as this module's own unit tests do, and
  // as the kickoff-sourced caller's plan-building already requires elsewhere)
  // rather than a real project reaching "ready" -- there is nothing to
  // snapshot yet, and no defect to report from this layer: po-gate-
  // authority.mjs's own validator still fails closed on a missing receipt
  // exactly as it did before this function existed, so skipping here changes
  // no downstream outcome, only defers when the receipt is first attempted.
  if (source.status !== "present" || runtime.status !== "present") return;
  const initialize = deps.initializePoGateProfileReceipt ?? initializePoGateProfileReceipt;
  // Same reasoning, one layer down: the concrete `initializePoGateProfileReceipt`
  // resolves Git topology itself (real `git` by default), so its OWN
  // `resolveTopology` dependency must be pointed at this apply's already-
  // injected `deps.spawn` too -- otherwise an apply running under a fake or
  // stubbed `git` for every other collaborator would still shell out to a
  // real `git` binary here, against a fixture that was never meant to answer
  // one. A caller-supplied `initializePoGateProfileReceipt` stub (the other
  // half of this injection) ignores this second argument entirely, so
  // passing it is harmless when the concrete implementation is not in use.
  const initialized = initialize({
    rootDir: plan.root,
    userYamlText: source.raw,
    runtimeYamlText: runtime.raw,
  }, { resolveTopology: (rootDir) => resolvePoGateRepositoryTopology(rootDir, { spawn: deps.spawn ?? defaultGitSpawn }) });
  if (!initialized?.ok) {
    fail(
      "KICKOFF-PROMOTION-PO-PROFILE-RECEIPT",
      `PO profile receipt initialization failed (${initialized?.code ?? "unavailable"})`,
      { committed: true },
    );
  }
}

/**
 * Apply the public/private promotion under the same continuity locks as
 * kickoff. Publication order is history, private cleanup binding, then State:
 * a crash can only leave a recoverable prefix, never an un-audited identity.
 */
export function applyOnboardingKickoffPromotion({
  plan,
  expectedPlanSha256,
  activate = false,
  deps = {},
} = {}) {
  if (activate !== true) fail("KICKOFF-PROMOTION-ACTIVATION-REQUIRED", "promotion apply requires explicit activation");
  if (!SHA256_RE.test(expectedPlanSha256 ?? "") || plan?.planSha256 !== expectedPlanSha256) {
    fail("KICKOFF-PROMOTION-PLAN-DIGEST", "promotion plan digest does not match");
  }
  const bytes = validatePromotionPlan(plan);
  const privatePaths = resolvePrivate(plan.root, plan.repositoryCapability, {
    create: false, spawn: deps.spawn ?? defaultGitSpawn,
  });
  const paths = {
    state: absoluteProjectPath(plan.root, plan.targets.state.path, "Pipeline machine state"),
    history: join(privatePaths.directory, HISTORY_BASENAME),
    ...(plan.targets.handover === undefined ? {} : {
      handover: absoluteProjectPath(plan.root, plan.targets.handover.path, "configured handover"),
    }),
    ...(plan.targets.cleanupBinding === undefined ? {} : {
      cleanupBinding: join(privatePaths.directory, SESSION_CLEANUP_BINDING_BASENAME),
    }),
  };
  if (paths.handover !== undefined) assertPhysicalChain(plan.root, paths.handover);
  const token = `kickoff-promotion-${plan.planSha256.slice(0, 32)}`;
  const lockOptions = { nowMs: deps.nowMs ?? Date.now, lockStaleMs: deps.lockStaleMs ?? 30_000 };
  const stateLock = acquireLock(`${paths.state}.lock`, "pipeline.continuity-lock.v0", token, lockOptions);
  let privateLock;
  let simulatedCrash = false;
  try {
    privateLock = acquireLock(join(privatePaths.directory, ".kickoff-writer.lock"), "pipeline.codex-onboarding-kickoff-lock.v1", token, lockOptions);
    const state = currentTarget(paths.state, plan.targets.state.afterSha256);
    const history = currentTarget(paths.history, plan.targets.history.afterSha256);
    const cleanupBinding = plan.targets.cleanupBinding === undefined
      ? { status: "exact" }
      : currentTarget(paths.cleanupBinding, plan.targets.cleanupBinding.afterSha256);
    // A plan with no handover target behaves exactly as before: `{status:"exact"}`
    // is the neutral element of every conjunction below, so the three-target
    // algebra is unchanged for a promotion applied before this target existed.
    const handover = plan.targets.handover === undefined
      ? { status: "exact" }
      : currentTarget(paths.handover, plan.targets.handover.afterSha256);
    if (state.status === "exact" && history.status === "exact" && cleanupBinding.status === "exact"
      && handover.status === "exact") {
      const replayed = promotionResult(plan, "replayed", false, deps.spawn ?? defaultGitSpawn);
      ensureLocalPromotionPoProfileReceipt(plan, deps);
      return replayed;
    }
    const stateBefore = currentTarget(paths.state, plan.targets.state.beforeSha256);
    const historyBefore = currentTarget(paths.history, plan.targets.history.beforeSha256);
    const cleanupBindingBefore = plan.targets.cleanupBinding === undefined
      ? { status: "exact" }
      : currentTarget(paths.cleanupBinding, plan.targets.cleanupBinding.beforeSha256);
    const handoverBefore = plan.targets.handover === undefined
      ? { status: "exact" }
      : currentTarget(paths.handover, plan.targets.handover.beforeSha256);
    // Wave 4 onboarding coordinator, step 5 (design SSc.3): a coordinator-sourced
    // plan (`plan.kickoff === null`) has NO preimage at all -- the "before" state
    // of state/history/handover is genuinely absent, never a real prior digest, so
    // `currentTarget`'s "absent" status is what a not-yet-written target looks
    // like, in place of the kickoff-sourced shape's "exact" (matches a real
    // committed prior digest). Kickoff-sourced behaviour is UNCHANGED: for it this
    // reduces to exactly `before.status === "exact"`, the original expression.
    const notYetWritten = (before) => (plan.kickoff === null ? before.status === "absent" : before.status === "exact");
    const exactPreimage = notYetWritten(stateBefore) && notYetWritten(historyBefore)
      && cleanupBindingBefore.status === "exact" && notYetWritten(handoverBefore);
    // The handover joins the recoverable prefix on the same terms as the cleanup
    // binding: either it already carries the postimage (this step completed before
    // the crash) or it still carries the preimage (it did not). Anything else is a
    // third party having written the file, which is drift and must not roll
    // forward over it.
    const recoverPrefix = notYetWritten(stateBefore) && history.status === "exact"
      && (cleanupBinding.status === "exact" || cleanupBindingBefore.status === "exact")
      && (handover.status === "exact" || notYetWritten(handoverBefore))
      && stateLock.recovered === true && privateLock.recovered === true;
    if (!exactPreimage && !recoverPrefix) {
      fail("KICKOFF-PROMOTION-CAS-DRIFT", "promotion target preimage drifted");
    }
    if (exactPreimage && plan.kickoff !== null) {
      const observed = observeDetailed({ rootDir: plan.root, repositoryCapability: plan.repositoryCapability, spawn: deps.spawn ?? defaultGitSpawn });
      const seed = recognisedKickoff(observed, deps.spawn ?? defaultGitSpawn);
      if (seed === null) fail("KICKOFF-PROMOTION-CAS-DRIFT", "promotion kickoff seed drifted");
    }
    // Re-admit marker policy at apply time against the current authority bytes
    // for chat-mode mini/legacy profiles. Signature-mode mini and epic/feature
    // use the final complete DWP/design-approval signature as their single PO
    // decision and remain unapproved after this mechanical bind.
    let miniSignatureFinalPackage = false;
    if (plan.profile === "mini") {
      try {
        const approval = (deps?.readHumanApprovalMode ?? readHumanApprovalMode)(plan.root, { spawn: deps?.spawn ?? defaultGitSpawn });
        miniSignatureFinalPackage = approval?.mode !== "chat";
      } catch {
        miniSignatureFinalPackage = true;
      }
    }
    const authority = promotionArtifacts(plan.root, {
      profile: plan.profile, featureId: plan.feature.id, planPath: plan.feature.planPath,
      prdPath: plan.authority.prd.path, specPath: plan.authority.spec.path,
      designInputPath: plan.authority.designInput.path,
    }, { checkMarkers: !new Set(["epic", "feature"]).has(plan.profile) && !miniSignatureFinalPackage });
    if (authority.prd.sha256 !== plan.authority.prd.sha256 || authority.spec.sha256 !== plan.authority.spec.sha256
      || authority.designInput.sha256 !== plan.authority.designInput.sha256) {
      fail("KICKOFF-PROMOTION-CAS-DRIFT", "promotion authority bytes drifted");
    }
    const suffix = (deps.randomUUID ?? randomUUID)().replaceAll("-", "");
    if (!/^[a-f0-9]{32,64}$/iu.test(suffix)) fail("KICKOFF-PROMOTION-RANDOM-UNAVAILABLE", "promotion temporary-name source is invalid");
    if (notYetWritten(historyBefore)) {
      const temp = join(dirname(paths.history), `.${HISTORY_BASENAME}.promotion-${suffix}.tmp`);
      writeExclusiveSynced(temp, bytes.historyBytes, 0o600);
      // SSc.4: the two earlier boundaries KICKOFF_FAULT_STAGES already tests for
      // applyOnboardingKickoff -- additive, "promotion-history-published" (the
      // directory-fsync boundary below) is unchanged and stays the name every
      // existing test pins.
      if (deps.crashAt === "promotion-history-temp-fsync") {
        simulatedCrash = true;
        throw new SimulatedKickoffCrash("promotion-history-temp-fsync");
      }
      renameSync(temp, paths.history);
      if (deps.crashAt === "promotion-history-rename") {
        simulatedCrash = true;
        throw new SimulatedKickoffCrash("promotion-history-rename");
      }
      fsyncDirectory(dirname(paths.history));
      if (deps.crashAt === "promotion-history-published") {
        simulatedCrash = true;
        throw new SimulatedKickoffCrash("promotion-history-published");
      }
    }
    if (plan.targets.cleanupBinding !== undefined && cleanupBindingBefore.status === "exact") {
      const observedBinding = readPrivateCleanupBinding(plan.root, { spawn: deps.spawn ?? defaultGitSpawn });
      const nextBindingBytes = promotedPrivateCleanupBinding(observedBinding, plan.feature.id);
      if (sha256(nextBindingBytes) !== plan.targets.cleanupBinding.afterSha256) {
        fail("KICKOFF-PROMOTION-CAS-DRIFT", "private cleanup binding postimage drifted");
      }
      replacePromotedPrivateCleanupBinding(plan.root, observedBinding, plan.targets.cleanupBinding.beforeSha256, nextBindingBytes, {
        spawn: deps.spawn ?? defaultGitSpawn,
        suffix,
      });
      if (deps.crashAt === "promotion-cleanup-binding-published") {
        simulatedCrash = true;
        throw new SimulatedKickoffCrash("promotion-cleanup-binding-published");
      }
    }
    // Before the State, deliberately. The State publication is the commit point of
    // this transaction -- `promotionResult` reads back only after it, and
    // `publishKickoffSupersession` runs only after that -- so a handover written
    // ahead of it can never be the artifact that survives a promotion which did
    // not complete. The reverse order would leave a crash between them showing a
    // promoted State beside a handover still naming the kickoff, which is the
    // exact state this target exists to prevent.
    if (plan.targets.handover !== undefined && notYetWritten(handoverBefore)) {
      mkdirSync(dirname(paths.handover), { recursive: true });
      const handoverTemp = join(dirname(paths.handover), `.${basename(paths.handover)}.promotion-${suffix}.tmp`);
      writeExclusiveSynced(handoverTemp, bytes.handoverBytes, 0o644);
      if (deps.crashAt === "promotion-handover-temp-fsync") {
        simulatedCrash = true;
        throw new SimulatedKickoffCrash("promotion-handover-temp-fsync");
      }
      renameSync(handoverTemp, paths.handover);
      if (deps.crashAt === "promotion-handover-rename") {
        simulatedCrash = true;
        throw new SimulatedKickoffCrash("promotion-handover-rename");
      }
      fsyncDirectory(dirname(paths.handover));
      if (deps.crashAt === "promotion-handover-published") {
        simulatedCrash = true;
        throw new SimulatedKickoffCrash("promotion-handover-published");
      }
    }
    const stateTemp = join(dirname(paths.state), `.${basename(paths.state)}.promotion-${suffix}.tmp`);
    writeExclusiveSynced(stateTemp, bytes.stateBytes, 0o600);
    if (deps.crashAt === "promotion-state-temp-fsync") {
      simulatedCrash = true;
      throw new SimulatedKickoffCrash("promotion-state-temp-fsync");
    }
    renameSync(stateTemp, paths.state);
    if (deps.crashAt === "promotion-state-rename") {
      simulatedCrash = true;
      throw new SimulatedKickoffCrash("promotion-state-rename");
    }
    fsyncDirectory(dirname(paths.state));
    if (deps.crashAt === "promotion-state-published") {
      simulatedCrash = true;
      throw new SimulatedKickoffCrash("promotion-state-published");
    }
    // The readback stays the last gate on the commit: the provisional anchors
    // are only named superseded once this promotion has validated itself.
    const result = promotionResult(plan, "applied", true, deps.spawn ?? defaultGitSpawn);
    publishKickoffSupersession(plan, suffix);
    ensureLocalPromotionPoProfileReceipt(plan, deps);
    return result;
  } finally {
    if (!simulatedCrash && privateLock) releaseLock(privateLock);
    if (!simulatedCrash) releaseLock(stateLock);
  }
}

export function kickoffPromotionCleanupRecoveryAction(sessionCleanupScript, root, planSha256) {
  return {
    kind: "command",
    executable: "node",
    argv: [sessionCleanupScript, "apply-recovery", "--repo", root, "--plan-sha256", planSha256, "--activate"],
    mutation: true,
    requiresConfirmation: true,
    executionBoundary: "host-authorized-wsl",
    expected: { schema: KICKOFF_PROMOTION_CLEANUP_RECOVERY_APPLY_SCHEMA, statuses: ["applied", "replayed"] },
  };
}

/** Owner-derived exact consumed intake snapshot; material evidence stays retained. */
export function observeEnrollmentRetirementIntake({rootDir}={}) {
 const observed=readOnboardingIntakeCheckpoint({rootDir});
 if(observed.status==='absent')return {path:observed.paths.checkpoint,bytes:null,identity:null,value:null,sha256:null};
 readIntakeMaterialInputChunks(observed.paths,observed.value);
 const bytes=readPhysicalFile(observed.paths.checkpoint,'enrollment retirement intake'),st=lstatSync(observed.paths.checkpoint);
 return {path:observed.paths.checkpoint,bytes,identity:{dev:String(st.dev),ino:String(st.ino)},value:observed.value,sha256:sha256(bytes)};
}

export function isOwnedOnboardingContinuityAuthorityProducerPort(port,{repository}) {
  const data = continuityAuthorityPorts.get(port);
  return Boolean(data && continuityAuthorityEqual(data.repository,continuityAuthorityRepository(repository)));
}

// D231 (PO decision 2026-11-01, option A): the one closed list of State entries a plain-terminal OWNER ROUTE process may run for
// the process's own direct binding. close-feature is NOT on it (it needs the owner-descriptor retirement and the retired terminal
// for physical-readback, a separate slice): it keeps its present refusal here as well as in scripts/continuity-owner-route.mjs.
export const CONTINUITY_OWNER_ROUTE_ENTRIES = new Set([
  'continuity-result-bootstrap-plan','continuity-result-bootstrap-apply','continuity-result-retire-plan','continuity-result-retire-apply','continuity-result-close-plan','continuity-result-close-apply',
]);
