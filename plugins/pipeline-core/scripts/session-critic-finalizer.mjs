#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { readDispatchBudgetLaunchObservation } from "../lib/dispatch-budget-launch-observation.mjs";
import { readConsumedCandidateResult } from "../lib/critic-packet-preflight-read.mjs";
import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { criticRoundDisplay } from "../lib/critic-round-pass.mjs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { isSafeTaskId } from "../lib/dispatch-record.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { republishGenericCriticBatchIndex, inspectGenericCriticBatchRecovery, recoverGenericCriticBatchEmptyStore, inspectFeatureCourseTakeover, supersedeFeatureCourseTakeover } from "../lib/critic-generic-batch.mjs";
import { admittedPacketForRange, keptReturnsOfReleasedPackets, releaseCriticPacket } from "../lib/critic-packet-release.mjs";
import { CRITIC_SOURCE_RETURN_VERDICT_FILE, formatCriticHostContaminationLine, formatCriticObservedModelLine, readAdmittedSplit, readCriticHostContamination, readCriticObservedModels, readCriticSourceReturn, readCriticSplitSourceReturns, settleSplitReturns } from "../lib/critic-source-return.mjs";
import { admittedSplitCoverageProblem, buildCriticSplit, criticSplitDigest, isDeltaCriticResult, supersedeEarlierAttempts } from "../lib/critic-split.mjs";
import { deriveCriticDeltaTargets, readPacketDeltaScope, writePacketDeltaScope, constrainDeltaVerdictToDiffHunks } from "../lib/critic-delta-targets.mjs";
import { GOVERNANCE_REVIEW_SOURCE_SCHEMA, buildGovernanceReviewAction, buildGovernanceReviewRetry, preflightGovernanceReviewActionOutput, writeGovernanceReviewAction } from "../lib/governance-review-action.mjs";
import { preflightCriticDispatch } from "./critic-dispatch-preflight.mjs";
import { criticDutyForZones } from "../lib/critic-route-v3.mjs";
import { candidateBytes, gitOrNull, packetEvidencePathsForPreflight, resolveLocalDispatchBindingWithBackfill } from "../lib/critic-dispatch-preflight-cli-support.mjs";
import { resolveAuthorityArtifactPath } from "../lib/project-authority-read.mjs";
import { addCriticReviewLineage } from "../lib/feature-package-registration.mjs";
import { createLocalDispatchEvidenceBinding, evaluateSignedQualityImportReviewAdmission } from "./check-critic-skip-coverage.mjs";
import { registerGenericCriticBatch, appendGenericCriticBatchCorrection, reserveGenericCriticBatchAdmission, readReservedGenericCriticBatchAdmission, SESSION_PACKET_BINDING_SCHEMA, canonicalJson, claimCandidatePacket, cleanupCandidatePacket, consumeCandidatePacket, inspectClaimedSessionAdmission, inspectClaimedCandidatePacket, inspectCandidatePacket, packetDigestMatches, prepareCandidatePacket, publishClaimedSessionAdmission, readConsumedCandidateReceipt, recordCandidateResult, sha256 } from "./critic-packet-preflight.mjs";
import { SESSION_CRITIC_ASSURANCE, PACKET_ID, SHA256, OID, SAFE_ID, SessionCriticFinalizerError, fail, record, exact, validateSessionCriticReceipt, admitRequestPlaceholderPaths, describeOpenPlaceholders } from "../lib/session-critic-finalizer-read.mjs";
import { criticPoExceptionDisplay, criticPoExceptionResultFields, runCriticPoExceptionVerb } from "../lib/critic-po-exception.mjs";
import { criticPoExceptionHostPorts, criticPoExceptionSignFields, criticPoExceptionSignaturePurpose } from "../lib/critic-po-exception-host.mjs";
import { SESSION_CRITIC_RESULT_SCHEMA, assertVerdict, validateResult, receiptFor } from "../lib/critic-session-result.mjs";
import { loadedRulesetId } from "../lib/critic-briefing-build.mjs";
import { CLI_HELP, EVENT_KEYS, GENERIC_BATCH_CORRECTION_REQUEST_SCHEMA, GENERIC_BATCH_REGISTRATION_REQUEST_SCHEMA, REQUEST_KEYS, REVIEW_KEYS, ROUTE_KEYS, SCF_REQUEST_SHAPE, SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, SESSION_CRITIC_BATCH_RECOVERY_REQUEST_SCHEMA, SESSION_CRITIC_CLI_ERROR_SCHEMA, SESSION_CRITIC_EVIDENCE_INDEX_SCHEMA, SESSION_CRITIC_EXPORT_REQUEST_SCHEMA, SESSION_CRITIC_EXPORT_RESULT_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA, SESSION_CRITIC_FINALIZE_RESULT_SCHEMA, SESSION_CRITIC_RELEASE_REQUEST_SCHEMA, SESSION_CRITIC_TAKEOVER_INSPECT_REQUEST_SCHEMA, SESSION_CRITIC_TAKEOVER_SUPERSEDE_REQUEST_SCHEMA, SIGNED_IMPORT_REVIEW_ANCHOR_SCHEMA, SUCCESSOR_FEATURE_ID, actionIdentity, candidateFor, controlRootFor, featureReservationFor, genericBatchFor, genericCourseFor, originGate, readBoundedJson, readPhysicalRequest, rebindStaleRoute, repoPath, routeBindingMessage, routeDifferences, routeFor, selectedSessionCriticModelRole, sessionId, takeoverRequestRepair, takeoverTarget, takeoverVerbHelp } from "./session-critic-finalizer-cli-support.mjs";

export { GENERIC_BATCH_CORRECTION_REQUEST_SCHEMA, GENERIC_BATCH_REGISTRATION_REQUEST_SCHEMA, SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, SESSION_CRITIC_BATCH_RECOVERY_REQUEST_SCHEMA, SESSION_CRITIC_CLI_ERROR_SCHEMA, SESSION_CRITIC_EVIDENCE_INDEX_SCHEMA, SESSION_CRITIC_EXPORT_REQUEST_SCHEMA, SESSION_CRITIC_EXPORT_RESULT_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA, SESSION_CRITIC_FINALIZE_RESULT_SCHEMA, SESSION_CRITIC_RELEASE_REQUEST_SCHEMA, SESSION_CRITIC_TAKEOVER_INSPECT_REQUEST_SCHEMA, SESSION_CRITIC_TAKEOVER_SUPERSEDE_REQUEST_SCHEMA, SIGNED_IMPORT_REVIEW_ANCHOR_SCHEMA, featureCourseInputFor, splitChildMissingMessage, takeoverIdentityDetail, takeoverVerbHelp } from "./session-critic-finalizer-cli-support.mjs";
export { SESSION_CRITIC_RECEIPT_SCHEMA, SESSION_CRITIC_ASSURANCE, SessionCriticFinalizerError, validateSessionCriticReceipt } from "../lib/session-critic-finalizer-read.mjs";
export { SESSION_CRITIC_RESULT_SCHEMA, validateSessionCriticResult, sessionCriticReceiptForResult } from "../lib/critic-session-result.mjs";

function validateCliRequest(value) {
  // G20-69: a `<FILL ...>` placeholder the preflight printed and the caller left in the file is named, not reported as a shape mismatch.
  const openPlaceholders = admitRequestPlaceholderPaths(value);
  if (openPlaceholders.length > 0) fail("SCF-REQUEST-PLACEHOLDER", `unfilled placeholders: ${describeOpenPlaceholders(openPlaceholders)}; replace each whole "<FILL path: hint>" string in the request file with the real value its hint names${openPlaceholders.includes("taskId") ? "; taskId is the preflight's --task-id (or critic-round prepare --auto)" : "; or critic-round prepare --auto"}`);
  const version3 =value?.schema === SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA;
  const version2 = value?.schema === SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA;
  const hasSignedImportAnchor = record(value) && Object.hasOwn(value, "signedQualityImportAnchor");
  // C66 CD1 (2): the optional Coordinator yes to a new FULL round after a released round that kept usable returns (admit only; a boolean).
  const hasConfirmFullRound = record(value) && Object.hasOwn(value, "confirmFullRound");
  // C66 TF1B: the optional explicit opt-in to finalize a split round whose children partly returned (a boolean; the unreviewed entries are then recorded, never a pass).
  const hasAcceptPartial = record(value) && Object.hasOwn(value, "acceptPartial");
  const hasRangeGapBackfill = !version2 && !version3 && record(value.review) && Object.hasOwn(value.review, "rangeGapBackfill");
  if (!exact(value, [...REQUEST_KEYS, ...(hasSignedImportAnchor ? ["signedQualityImportAnchor"] : []), ...(hasConfirmFullRound ? ["confirmFullRound"] : []), ...(hasAcceptPartial ? ["acceptPartial"] : [])]) || (hasConfirmFullRound && typeof value.confirmFullRound !== "boolean") || (hasAcceptPartial && typeof value.acceptPartial !== "boolean") || ![SESSION_CRITIC_FINALIZE_REQUEST_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA].includes(value.schema)
    || !isSafeTaskId(value.taskId) || !SAFE_ID.test(value.projectId ?? "")
    || !SAFE_ID.test(value.sessionId ?? "") || !PACKET_ID.test(value.packetId ?? "")
    || !["T0", "T1", "T2", "T3"].includes(value.trigger)
    || !exact(value.route, ROUTE_KEYS) || !exact(value.review, [...(version2 ? [...REVIEW_KEYS, "courseContext"] : version3 ? [...REVIEW_KEYS, "genericBatchRef"] : REVIEW_KEYS), ...(record(value.review) && Object.hasOwn(value.review, "correctionInputBindings") ? ["correctionInputBindings"] : []), ...(hasRangeGapBackfill ? ["rangeGapBackfill"] : [])])
    || (hasRangeGapBackfill && value.review.rangeGapBackfill !== true)
    || (Object.hasOwn(value.review, "correctionInputBindings") && (typeof value.review.correctionInputBindings !== "string" || value.review.correctionInputBindings === ""))
    || typeof value.review.base !== "string" || typeof value.review.candidate !== "string"
    || typeof value.review.specPath !== "string" || !Array.isArray(value.review.guardrailPaths)
    || !Array.isArray(value.review.evidencePaths)
    || !(value.review.priorCriticEvidencePath === null || typeof value.review.priorCriticEvidencePath === "string")
    || typeof value.verdictPath !== "string"
    || !(value.event === null || (exact(value.event, EVENT_KEYS)
      && typeof value.event.eventOutPath === "string"
      && (typeof value.event.featureId === "string" || value.event.featureId === null)))) fail("SCF-REQUEST", SCF_REQUEST_SHAPE);
  if (version2 && value.review.courseContext !== null && (!exact(value.review.courseContext, ["featureId", "registrationCommit", "acceptedReference", "criterionLocator", "deltaRequestPath", ...(record(value.review.courseContext) && Object.hasOwn(value.review.courseContext, "successorOf") ? ["successorOf"] : [])])
    || (Object.hasOwn(value.review.courseContext, "successorOf") && !(typeof value.review.courseContext.successorOf === "string" && SUCCESSOR_FEATURE_ID.test(value.review.courseContext.successorOf))))) fail("SCF-REQUEST", SCF_REQUEST_SHAPE);
  if (version3 && (!exact(value.review.genericBatchRef, ["batchId", "registrationSha256", "memberSha256"])
    || !PACKET_ID.test(value.review.genericBatchRef.batchId) || !SHA256.test(value.review.genericBatchRef.registrationSha256) || !SHA256.test(value.review.genericBatchRef.memberSha256))) fail("SCF-REQUEST", SCF_REQUEST_SHAPE);
  if (hasSignedImportAnchor) {
    const anchor = value.signedQualityImportAnchor;
    if (!exact(anchor, ["schema", "intentSha256", "integrationCommit"])
      || anchor.schema !== SIGNED_IMPORT_REVIEW_ANCHOR_SCHEMA || !SHA256.test(anchor.intentSha256 ?? "")
      || !OID.test(anchor.integrationCommit ?? "")
      || value.taskId !== `signed-import-${anchor.intentSha256}`) fail("SCF-IMPORT-ANCHOR");
  }
  return value;
}

function referencesFor(preflight, taskId, signedQualityImportAnchor = undefined) {
  if (!isSafeTaskId(taskId)) fail("SCF-TASK");
  return [
    { kind: "spec", path: preflight.spec.path },
    ...preflight.guardrails.map(({ path }) => ({ kind: "guardrail", path })),
  ].filter((entry, index, all) => all.findIndex((candidate) => candidate.kind === entry.kind && candidate.path === entry.path) === index);
}

function signedImportAnchorFor(preflight, requestAnchor, taskId) {
  if (requestAnchor === undefined) return undefined;
  if (!exact(requestAnchor, ["schema", "intentSha256", "integrationCommit"])
    || requestAnchor.schema !== SIGNED_IMPORT_REVIEW_ANCHOR_SCHEMA || !SHA256.test(requestAnchor.intentSha256 ?? "")
    || !OID.test(requestAnchor.integrationCommit ?? "") || taskId !== `signed-import-${requestAnchor.intentSha256}`) fail("SCF-IMPORT-ANCHOR");
  const baseCommit = candidateFor(preflight).base;
  if (typeof baseCommit !== "string" || !OID.test(baseCommit) || !OID.test(preflight.candidate.commit)) fail("SCF-IMPORT-ANCHOR");
  return Object.freeze({ schema: SIGNED_IMPORT_REVIEW_ANCHOR_SCHEMA,
    intentSha256: requestAnchor.intentSha256, integrationCommit: requestAnchor.integrationCommit,
    baseCommit, candidateCommit: preflight.candidate.commit, taskId });
}

function courseDigestsFor(preflight) {
  const course = preflight.coordinatorOnly.courseAdmission;
  if (course !== null && course !== undefined) {
    if (!SHA256.test(course.sourceSha256) || !SHA256.test(course.decisionSha256)) fail("SCF-COURSE");
    return { courseSourceSha256: course.sourceSha256, courseDecisionSha256: course.decisionSha256 };
  }
  const backfill = preflight.coordinatorOnly?.rangeGapBackfill;
  if (backfill !== null && backfill !== undefined) {
    const subject = { kind: "range-gap-backfill", ...backfill };
    return {
      courseSourceSha256: sha256(canonicalJson(subject)),
      courseDecisionSha256: sha256(canonicalJson({ ...subject, decision: "range-gap-backfill" })),
    };
  }
  // Legacy non-feature-package reviews have no Nova A5 course authority.
  // Bind that explicit absence to this exact candidate; never call it PASS.
  const subject = { kind: "unversioned-review", candidate: preflight.candidate, base: preflight.base ?? null };
  return {
    courseSourceSha256: sha256(canonicalJson(subject)),
    courseDecisionSha256: sha256(canonicalJson({ ...subject, decision: "course-not-applicable" })),
  };
}

/**
 * C71 F2 (ADR-0024 addendum 2026-11-29): the Critic duty of this review is the SAME zone decision as the dispatch preflight (critic-dispatch-preflight.mjs
 * `criticZoneSelection`): the high-risk duty only for a zone of the SIGNED Spec that the reviewed range touches, read from the candidate commit; a trigger never
 * selects it. Any fault (unreadable state, Spec or diff) is "no zone": the normal duty.
 */
export function criticDutyForPreflight({ root, preflight }) {
  let state = null;
  try { state = JSON.parse(readFileSync(resolve(root, resolveAuthorityArtifactPath("state", { rootDir: root }).relPath), "utf8")); } catch { state = null; }
  const { base, commit } = candidateFor(preflight);
  const names = gitOrNull(root, ["diff", "--name-only", base, commit]);
  return criticDutyForZones({ state, readBlob: (path) => candidateBytes(root, commit, path), fallbackSpecPath: preflight.dispatch?.reviewerInput?.specPath ?? null,
    changedPaths: names === null ? [] : names.split("\n").filter((line) => line !== "") }).dutyId;
}

function admittedRouteFor(packet, requestedRoute, dutyId, preflightSha256) {
  const binding = packet.request.sessionBinding;
  const role = binding?.modelRole;
  if (role === undefined) return routeFor(requestedRoute, preflightSha256);
  const taskRoute = `duty.${dutyId}`;
  if (!exact(role, ["schema", "runner", "taskRoute", "modelId", "effort", "readbackSha256", "receiptSha256"])
    || role.schema !== "pipeline.session-critic-model-role.v1"
    || role.runner !== requestedRoute.runner || role.taskRoute !== taskRoute
    || role.effort !== requestedRoute.effortTier
    || typeof role.modelId !== "string" || role.modelId.length === 0
    || !SHA256.test(role.readbackSha256) || !SHA256.test(role.receiptSha256)) fail("SCF-MODEL-ROLE");
  // The model was selected before launch and sealed in the claimed packet.
  // Finalization checks that admission; it must not reselect or compare the
  // exact admitted model with the older V3 selector in the caller's request.
  return routeFor({ ...requestedRoute, modelTier: role.modelId }, preflightSha256);
}

/**
 * D60: a packet of this exact task and candidate that an earlier failed admit left behind is resumed BEFORE the
 * preflight, because the preflight would refuse the held packet itself. Generic-batch requests only (a feature
 * request needs the preflight to know its course); anything that does not match falls through to the normal path,
 * where a different task or candidate stays refused.
 */
function resumeHeldGenericPacket(options, deps) {
  if (options?.genericBatchRef === undefined || !PACKET_ID.test(options.packetId ?? "")) return null;
  const root = realpathSync(resolve(options.preflightInput.root));
  const controlRoot = controlRootFor(root);
  if (!existsSync(join(controlRoot, options.packetId))) return null;
  const packetId = options.packetId;
  let packet;
  try { ({ packet } = inspectClaimedCandidatePacket({ controlRoot, packetId }, deps.packetDependencies)); }
  catch {
    try { ({ packet } = inspectCandidatePacket({ controlRoot, packetId }, deps.packetDependencies)); } catch { return null; }
  }
  const head = spawnSync("git", ["rev-parse", "--verify", `${options.preflightInput.candidate}^{commit}`], { cwd: root, encoding: "utf8", shell: false });
  if (!isSuccessfulSpawn(head) || head.stdout.trim() !== packet.candidate?.commit || packet.request?.taskId !== options.taskId) return null;
  const preflightSha256 = packet.request?.sessionBinding?.preflightSha256;
  if (!SHA256.test(preflightSha256 ?? "")) return null;
  // C72 W2-K1 (B21): a held packet answers already-admitted only for the route it was admitted with; an unlaunched one with another route is released and admitted afresh by the caller (null), a launched one refuses naming both values.
  const heldRole = packet.request?.sessionBinding?.modelRole;
  if (rebindStaleRoute({ controlRoot, packetId, route: heldRole === undefined ? options.route : { ...options.route, modelTier: heldRole.modelId }, deps })) return null;
  const reference = options.genericBatchRef;
  if (!exact(reference, ["batchId", "registrationSha256", "memberSha256"])) return null;
  const genericBatch = { batchRef: { batchId: reference.batchId, registrationSha256: reference.registrationSha256 }, memberSha256: reference.memberSha256 };
  // D60 c3: the same-task, same-candidate packet was found by its directory above; its batch index may have been lost.
  try { republishGenericCriticBatchIndex({ controlRoot, batchRef: genericBatch.batchRef }); }
  catch (error) {
    // D60 c4: another batch owns a logical or origins entry; surface it typed instead of falling to the preflight.
    if (error?.code === "CGB-CONFLICT") throw error;
    return null;
  }
  try {
    const current = inspectClaimedSessionAdmission({ controlRoot, packetId }, deps.packetDependencies);
    const retained = readReservedGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
    const course = genericCourseFor(retained.reservation);
    if (current.admission.courseSourceSha256 !== course.courseSourceSha256 || current.admission.courseDecisionSha256 !== course.courseDecisionSha256) fail("SCF-PRELAUNCH-BINDING");
    return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, status: "already-admitted", packetId,
      packetDigest: current.admission.packetDigest, admissionSha256: sha256(canonicalJson(current.admission)), replay: true });
  } catch (error) {
    if (error instanceof SessionCriticFinalizerError) throw error;
  }
  // Half-finished: finish what the failed attempt left (claim, reservation, admission), in the same order admit uses.
  try {
    try { inspectClaimedCandidatePacket({ controlRoot, packetId }, deps.packetDependencies); }
    catch {
      claimCandidatePacket({ controlRoot, packetId, adapter: packet.route.adapter,
        claimantNonce: (deps.randomBytesFn ?? randomBytes)(32).toString("hex") }, deps.packetDependencies);
    }
    const reservation = reserveGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
    const admission = (deps.publishClaimedSessionAdmissionFn ?? publishClaimedSessionAdmission)({
      controlRoot, packetId, preflightSha256, ...genericCourseFor(reservation.reservation),
    }, deps.packetDependencies);
    return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, status: "admitted", packetId,
      packetDigest: sha256(canonicalJson(packet)), admissionSha256: sha256(canonicalJson(admission.admission)), resumed: true });
  } catch (error) {
    if (error instanceof SessionCriticFinalizerError) throw error;
    return null;
  }
}

/** Prepare and claim the exact session packet before any fresh Critic spawn. */
export function admitSessionCriticReview(options, deps = {}) {
  const resumed = resumeHeldGenericPacket(options, deps);
  if (resumed !== null) return resumed;
  const preflight =(deps.preflightCriticDispatchFn ?? preflightCriticDispatch)(options.preflightInput);
  if (preflight?.status !== "packet-ready" || preflight.dispatch?.requiredNextGate !== "session-critic-dispatch") fail("SCF-PREFLIGHT");
  const root = realpathSync(resolve(options.preflightInput.root));
  const id = sessionId(options.sessionId);
  if (options.eventOutPath !== undefined) {
    (deps.preflightGovernanceReviewActionOutputFn ?? preflightGovernanceReviewActionOutput)({ rootDir: root, eventOutPath: options.eventOutPath });
    if (!actionIdentity(options.featureId ?? { state: "not-applicable" })) fail("SCF-EVENT-FEATURE");
  }
  const packetId = options.packetId;
  if (!PACKET_ID.test(packetId ?? "")) fail("SCF-PACKET-ID");
  const preflightSha256 = sha256(canonicalJson(preflight));
  // G20-72: the split of a range above the bound is rebuilt here from the repository, never taken from the request, and bound into the admission.
  const split = buildCriticSplit({ root, result: preflight });
  const signedImportAnchor = signedImportAnchorFor(preflight, options.signedQualityImportAnchor, options.taskId);
  // The model-role selector still derives its task route from a trigger (session-critic-finalizer-cli-support.mjs, T1/T2 = high-risk); the zone decision is handed to it as
  // the equivalent trigger until that mapping itself follows the zone (named in the C71 F2 notes).
  const dutyId = (deps.criticDutyFn ?? criticDutyForPreflight)({ root, preflight });
  const modelRole = selectedSessionCriticModelRole(root, dutyId === "critic_high_risk" ? "T1" : "T3", options.route, deps);
  const route = routeFor(modelRole === null ? options.route
    : { ...options.route, modelTier: modelRole.modelId }, preflightSha256);
  const genericBatch = genericBatchFor(options, preflight);
  const controlRoot = controlRootFor(root);
  const reboundRoute = existsSync(join(controlRoot, packetId)) && rebindStaleRoute({ controlRoot, packetId, route, deps });
  if (!reboundRoute && existsSync(join(controlRoot, packetId))) {
    const retained = genericBatch === null ? featureReservationFor(options,preflight,root,controlRoot,packetId,preflightSha256)
      : readReservedGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
    const course = retained === null ? courseDigestsFor(preflight) : genericCourseFor(retained.reservation);
    let current;
    try { current = inspectClaimedSessionAdmission({ controlRoot, packetId }, deps.packetDependencies); }
    catch (error) {
      // D60 c7: a feature-request packet left claimed without admission by a failed first admit is completed here, only
      // for the same task, candidate and preflight; anything else keeps the original refusal.
      if (genericBatch !== null || error?.code !== "CPP-SESSION-ADMISSION") throw error;
      let held;
      try { ({ packet: held } = inspectClaimedCandidatePacket({ controlRoot, packetId }, deps.packetDependencies)); } catch { throw error; }
      if (held.candidate?.commit !== preflight.candidate.commit || held.request?.taskId !== options.taskId
        || held.request?.sessionBinding?.preflightSha256 !== preflightSha256) throw error;
      const admission = (deps.publishClaimedSessionAdmissionFn ?? publishClaimedSessionAdmission)({ controlRoot, packetId, preflightSha256, ...course, ...(split === null ? {} : { split }) }, deps.packetDependencies);
      return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, status: "admitted", packetId,
        packetDigest: sha256(canonicalJson(held)), admissionSha256: sha256(canonicalJson(admission.admission)), resumed: true });
    }
    if (current.admission.courseSourceSha256 !== course.courseSourceSha256 || current.admission.courseDecisionSha256 !== course.courseDecisionSha256
      || (current.admission.splitSha256 ?? null) !== (split === null ? null : criticSplitDigest(split))) fail("SCF-PRELAUNCH-BINDING");
    return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, status: "already-admitted", packetId,
      packetDigest: current.admission.packetDigest, admissionSha256: sha256(canonicalJson(current.admission)), replay: true });
  }
  // C33A PR-2 + C50: one full round per range. Open packets always block duplicate admission; released packets block only an unchanged full round
  // (never a correction-diff delta round or a re-admission whose preflight/split changed after a briefing/exclusion fix).
  const isCorrectionDiff = Number.isSafeInteger(preflight?.course?.round) && preflight.course.round > 1 && preflight.course.fallbackFull !== true;
  const splitSha256 = split === null ? null : criticSplitDigest(split);
  // C66 CD1 (2): a released packet of this spec that held usable Source returns kept them as lineage. A new FULL round over the spec would discard them silently, so it needs the explicit yes
  // (`confirmFullRound: true` in the admit request); a correction-diff round continues the course and is never gated here.
  if (!isCorrectionDiff && options.confirmFullRound !== true) {
    const kept = keptReturnsOfReleasedPackets({ controlRoot, specPath: preflight.spec?.path ?? null });
    if (kept.length > 0) {
      const packets = [...new Set(kept.map(({ packetId: id }) => id))];
      fail("SCF-PARTIAL-ROUND-FULL-REPEAT", `released packet ${packets.join(", ")} kept ${kept.length} usable Critic return(s) (entries ${[...new Set(kept.map(({ entryId }) => entryId))].join(", ")}) of this spec; a new full round would discard them. Repair: continue that review as a delta round over the corrected paths (register-feature-package.mjs --add-delta-request) when its round is registered, or, when a full round is meant, say so with --confirm-full-round on the critic-round prepare command (it writes "confirmFullRound": true into the admit request), or with "confirmFullRound": true in this admit request`);
    }
  }
  const prior = admittedPacketForRange({
    controlRoot,
    base: candidateFor(preflight).base,
    candidate: preflight.candidate.commit,
    packetId,
    courseSourceSha256: genericBatch === null ? courseDigestsFor(preflight).courseSourceSha256 ?? null : null,
    preflightSha256,
    splitSha256,
    isCorrectionDiff,
  });
  if (prior !== null) fail("SCF-RANGE-ALREADY-ADMITTED", `packet ${prior.packetId}${prior.released ? " (released)" : ""} already reviewed this exact range; one full round per range: ${prior.released ? "request the next round as a correction-diff review (register-feature-package.mjs --add-delta-request) from the last reviewed candidate" : "continue that packet: dispatch a fresh Critic only for each entry without a usable return, then merge and finalize it with its own packet id"}`);
  const prepared = (deps.prepareCandidatePacketFn ?? prepareCandidatePacket)({
    repoRoot: root,
    controlRoot,
    packetId,
    taskId: options.taskId,
    projectId: options.projectId,
    baseCommit: candidateFor(preflight).base,
    candidateCommit: preflight.candidate.commit,
    rulesetOid: preflight.dispatch.reviewerInput.rulesetSha,
    // C72 W3-K3 (C55): the loaded ruleset id (the one the Critic's briefing names), its own packet field next to the object id; none when it cannot be resolved (never a failure).
    ...(() => { const rulesetId = (deps.rulesetIdFn ?? loadedRulesetId)(root); return typeof rulesetId === "string" ? { rulesetId } : {}; })(),
    trigger: options.trigger ?? "T1",
    route,
    references: referencesFor(preflight, options.taskId, signedImportAnchor),
    ...(signedImportAnchor === undefined ? {} : { signedQualityImportAnchor: signedImportAnchor }),
    ...(packetEvidencePathsForPreflight(preflight, options.preflightInput.evidencePaths) === undefined ? {} : { evidencePaths: packetEvidencePathsForPreflight(preflight, options.preflightInput.evidencePaths) }),
    ...(preflight.coordinatorOnly?.rangeGapBackfill?.headCommit ? { admissionCandidateCommit: preflight.coordinatorOnly.rangeGapBackfill.headCommit } : {}),
    sessionBinding: {
      schema: SESSION_PACKET_BINDING_SCHEMA,
      sessionId: id,
      preflightSha256,
      assurance: SESSION_CRITIC_ASSURANCE,
      freshContext: true,
      historyInherited: false,
      mayDelegate: false,
      ...(modelRole === null ? {} : { modelRole }),
    },
  }, deps.packetDependencies);
  (deps.claimCandidatePacketFn ?? claimCandidatePacket)({
    controlRoot, packetId, adapter: prepared.packet.route.adapter,
    claimantNonce: (deps.randomBytesFn ?? randomBytes)(32).toString("hex"),
  }, deps.packetDependencies);
  const genericReservation = genericBatch === null ? null : reserveGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
  if(genericBatch===null)featureReservationFor(options,preflight,root,controlRoot,packetId,preflightSha256);
  const course = genericReservation === null ? courseDigestsFor(preflight) : genericCourseFor(genericReservation.reservation);
  const admission = (deps.publishClaimedSessionAdmissionFn ?? publishClaimedSessionAdmission)({
    controlRoot, packetId, preflightSha256, ...course, ...(split === null ? {} : { split }),
  }, deps.packetDependencies);
  if (isDeltaCriticResult(preflight)) {
    const deltaScope = deriveCriticDeltaTargets({
      root,
      base: candidateFor(preflight).base,
      candidate: preflight.candidate.commit,
      round: preflight.coordinatorOnly?.courseAdmission?.round ?? 2,
      controlRoot,
    });
    writePacketDeltaScope(join(controlRoot, packetId), deltaScope);
  }
  return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA,
    status: "admitted", packetId, packetDigest: prepared.packetDigest,
    admissionSha256: sha256(canonicalJson(admission.admission)) });
}

function buildResult({ packet, packetDigest, session, verdict, independence, splitSha256 = undefined, unreviewedEntries = undefined, poException = undefined }) {
  const fallback = independence === "caller-authored-fallback";
  return Object.freeze({
    ...(splitSha256 === undefined ? {} : { splitSha256 }),
    // C66 TF1B: the entries of a partly finalized split round that no usable child reviewed (validateResult accepts exactly this optional key).
    ...(Array.isArray(unreviewedEntries) && unreviewedEntries.length > 0 ? { unreviewedEntries } : {}),
    schema: SESSION_CRITIC_RESULT_SCHEMA,
    packetId: packet.packetId,
    packetDigest,
    session: poException === undefined ? { id: session, freshContext: !fallback, historyInherited: fallback, mayDelegate: false } : poException.session,
    independence,
    candidate: { base: packet.candidate.base, commit: packet.candidate.commit, tree: packet.candidate.tree },
    reviewRange: { base: packet.diff.base, commit: packet.diff.commit, diffSha256: packet.diff.sha256 },
    rulesetSha: packet.ruleset.oid,
    ...(packet.ruleset.id === undefined ? {} : { rulesetId: packet.ruleset.id }),
    assurance: SESSION_CRITIC_ASSURANCE,
    // C33A: a round-scope PO exception has no verdict; the fragment says what it is (lib/critic-po-exception.mjs).
    ...(poException === undefined ? {} : { poException: poException.poException }),
    ...(poException?.poException.scope.kind === "round" ? {} : { verdict: assertVerdict(verdict) }),
  });
}

/**
 * D223 (slice 1): when a Critic round finishes, the lineage of that round is WRITTEN into the working tree by the very function
 * `register-feature-package.mjs --add-review-lineage --packet <id>` calls (addCriticReviewLineage; its derivation is not duplicated).
 * It writes the manifest and the lineage file; it NEVER stages and NEVER commits. It is idempotent (a second call reports
 * `already-registered` and changes nothing) and it never throws: a lineage that cannot be written (no registered feature package, not a
 * course path, a refusal of addCriticReviewLineage) comes back as `{ status: "not-written", code, detail }`, because the round evidence
 * the caller holds must never be lost over a lineage write.
 */
export function writeCriticRoundLineage({ root, packetId } = {}, deps = {}) {
  let outcome;
  try { outcome = (deps.addCriticReviewLineageFn ?? addCriticReviewLineage)({ root, packetId }); }
  catch (error) {
    const code = typeof error?.code === "string" && /^[A-Z][A-Z0-9-]{1,63}$/u.test(error.code) ? error.code : "SCF-LINEAGE-UNAVAILABLE";
    return Object.freeze({ status: "not-written", code, detail: "the lineage write failed before it produced a verdict; the round evidence is unaffected", packetId: packetId ?? null });
  }
  if (outcome?.status === "lineage-added") {
    const paths = outcome.commitPaths.join(" ");
    return Object.freeze({
      status: "written", packetId, reviewId: outcome.reviewId, manifestPath: outcome.manifestPath, lineagePath: outcome.lineagePath,
      commitPaths: Object.freeze([...outcome.commitPaths]), commitMessageHint: outcome.commitMessageHint,
      commitInstruction: `The lineage of this round was written into the working tree and nothing was staged or committed. Commit these paths (optionally bundled with this round's bound Critic export and registered candidate evidence under specs/<feature>/evidence/ into ONE single evidence-only commit) BEFORE the next correction commit: git add -f -- ${paths}; then git commit (suggested subject: ${outcome.commitMessageHint}).`,
    });
  }
  if (outcome?.status === "already-registered") {
    return Object.freeze({ status: "already-registered", packetId, manifestPath: outcome.manifestPath, lineagePath: outcome.lineagePath,
      detail: "the lineage of this round is already registered in the manifest; nothing was changed. If it is not committed yet, commit the manifest and the lineage file BEFORE the next correction commit." });
  }
  const code = typeof outcome?.code === "string" && /^[A-Z][A-Z0-9-]{1,63}$/u.test(outcome.code) ? outcome.code : "SCF-LINEAGE-UNAVAILABLE";
  return Object.freeze({ status: "not-written", code, detail: String(outcome?.reason ?? "the lineage write produced no verdict").slice(0, 2000), packetId: packetId ?? null });
}

/**
 * C68 D11 (X10): what an earlier finalize of this packet left behind, for the refusal of a replay. Read-only (the lineage probe runs with
 * `dryRun`, it writes nothing) and it never throws: null means nothing is known (the packet was never consumed, or the probe failed).
 */
export function recordedRoundOutcome({ root, packetId } = {}, deps = {}) {
  try {
    const probe = (deps.addCriticReviewLineageFn ?? addCriticReviewLineage)({ root, packetId, dryRun: true });
    if (probe?.status === "already-registered" && typeof probe.lineagePath === "string") return Object.freeze({ status: "recorded", lineagePath: probe.lineagePath, manifestPath: probe.manifestPath });
    if (probe?.status === "lineage-registrable") return Object.freeze({ status: "consumed-unregistered" });
  } catch { /* the refusal keeps its plain text */ }
  return null;
}

/** Complete one fresh session against its *pre-existing* prelaunch admission. */
export function finalizeSessionCriticReview(options, deps = {}) {
  const preflight = (deps.preflightCriticDispatchFn ?? preflightCriticDispatch)(options.preflightInput);
  if (preflight?.status !== "packet-ready" || preflight.dispatch?.requiredNextGate !== "session-critic-dispatch") fail("SCF-PREFLIGHT");
  const root = realpathSync(resolve(options.preflightInput.root));
  const id = sessionId(options.sessionId);
  // C33A: `options.poException` is `{ request, approval }` of a cleared PO exception (lib/critic-po-exception.mjs); a round-scope one has no verdict.
  const exception = options.poException ?? null;
  const poRound = exception?.request.scope.kind === "round";
  if (!poRound) assertVerdict(options.verdict);
  const preflightSha256 = sha256(canonicalJson(preflight));
  const packetId = options.packetId;
  if (!PACKET_ID.test(packetId)) fail("SCF-PACKET-ID");
  const eventRequested = options.eventOutPath !== undefined;
  if (eventRequested) {
    (deps.preflightGovernanceReviewActionOutputFn ?? preflightGovernanceReviewActionOutput)({ rootDir: root, eventOutPath: options.eventOutPath });
    const featureId = options.featureId ?? { state: "not-applicable" };
    if (!actionIdentity(featureId)) fail("SCF-EVENT-FEATURE");
    if (!poRound && !options.verdict.pass && options.verdict.findings.length === 0) fail("SCF-EVENT-VERDICT");
  }
  const controlRoot = controlRootFor(root);
  let admitted;
  try {
    admitted = (deps.inspectClaimedSessionAdmissionFn ?? inspectClaimedSessionAdmission)({ controlRoot, packetId }, deps.packetDependencies);
  } catch (error) {
    const cause = typeof error?.code === "string" && /^[A-Z0-9-]+$/u.test(error.code) ? error.code : undefined;
    const failure = new SessionCriticFinalizerError("SCF-PRELAUNCH-ADMISSION");
    if (cause !== undefined) { failure.cause = cause; failure.message = `Session Critic finalization is invalid (admission cause: ${cause}).`; }
    // C68 D11 (X10): a replay stays refused; the refusal names what the first run already recorded.
    const earlier = recordedRoundOutcome({ root, packetId }, deps);
    if (earlier !== null) {
      // Short and path-free on purpose: the CLI prints only the first 200 characters of a message with paths redacted; the paths travel in `recordedLineage`.
      failure.recordedLineage = earlier.status === "recorded" ? earlier : Object.freeze({ ...earlier, command: `register-feature-package.mjs --root <root> --add-review-lineage --packet ${packetId}` });
      failure.message = `${failure.message} This round was already finalized and no repeated finalize is needed; ${earlier.status === "recorded" ? "its recorded lineage is the result (see recordedLineage)" : "its lineage is not registered yet (see recordedLineage.command)"}.`;
    }
    throw failure;
  }
  const packet = admitted.packet;
  const signedImportAnchor = signedImportAnchorFor(preflight, options.signedQualityImportAnchor, options.taskId);
  if (packet.candidate.base !== candidateFor(preflight).base
    || packet.candidate.commit !== preflight.candidate.commit
    || packet.candidate.tree !== preflight.candidate.tree) fail("SCF-PRELAUNCH-BINDING");
  if (signedImportAnchor !== undefined) {
    const authority = (deps.evaluateSignedQualityImportReviewAdmissionFn ?? evaluateSignedQualityImportReviewAdmission)({ root, anchor: signedImportAnchor });
    if (!authority?.ok || authority.code !== "signed-quality-import-review-admitted") fail("SCF-IMPORT-ANCHOR");
  } else {
    let currentLocalBinding;
    try {
      currentLocalBinding = resolveLocalDispatchBindingWithBackfill({ createBinding: deps.createLocalDispatchEvidenceBindingFn ?? createLocalDispatchEvidenceBinding, root, taskId: options.taskId, candidateCommit: preflight.candidate.commit, backfillHead: preflight.coordinatorOnly?.rangeGapBackfill?.headCommit ?? null });
    } catch { fail("SCF-LOCAL-DISPATCH-EVIDENCE"); }
    if (canonicalJson(currentLocalBinding) !== canonicalJson(packet.coordinatorOnly?.localDispatchEvidence)) fail("SCF-LOCAL-DISPATCH-EVIDENCE");
  }
  const expectedReferences = referencesFor(preflight, options.taskId, signedImportAnchor).sort((left, right) => {
    const a = `${left.kind}:${left.path}`;
    const b = `${right.kind}:${right.path}`;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const actualReferences = packet.references.map(({ kind, path }) => ({ kind, path }));
  const genericBatch = genericBatchFor(options, preflight);
  const genericReservation = genericBatch === null ? null : readReservedGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
  if(genericBatch===null)featureReservationFor(options,preflight,root,controlRoot,packetId,preflightSha256);
  const expectedCourse = genericReservation === null ? courseDigestsFor(preflight) : genericCourseFor(genericReservation.reservation);
  const routeGap = routeDifferences(packet.route, admittedRouteFor(packet, options.route, (deps.criticDutyFn ?? criticDutyForPreflight)({ root, preflight }), preflightSha256));
  if (routeGap.length > 0) fail("SCF-PRELAUNCH-BINDING", routeBindingMessage(routeGap, "run critic-round close (recovery re-binds)"));
  if (admitted.admission.preflightSha256 !== preflightSha256
    || admitted.admission.courseSourceSha256 !== expectedCourse.courseSourceSha256
    || admitted.admission.courseDecisionSha256 !== expectedCourse.courseDecisionSha256
    || packet.request.taskId !== options.taskId || packet.request.projectId !== options.projectId
    || canonicalJson(packet.coordinatorOnly?.signedQualityImportAnchor ?? null) !== canonicalJson(signedImportAnchor ?? null)
    || packet.request.trigger !== (options.trigger ?? "T1")
    || packet.request.sessionBinding?.sessionId !== id
    || packet.candidate.base !== candidateFor(preflight).base
    || packet.candidate.commit !== preflight.candidate.commit
    || packet.candidate.tree !== preflight.candidate.tree
    || packet.ruleset.oid !== preflight.dispatch.reviewerInput.rulesetSha
    || canonicalJson(packet.route) !== canonicalJson(admittedRouteFor(packet, options.route,
      (deps.criticDutyFn ?? criticDutyForPreflight)({ root, preflight }), preflightSha256))
    || canonicalJson(actualReferences) !== canonicalJson(expectedReferences)) fail("SCF-PRELAUNCH-BINDING");
  // The packet view may carry a normalized legacy binding; the receipt binds the digest of the packet as it lies on disk
  // (the admission digest, already verified against the raw packet), which is what every consumed-packet reader recomputes.
  const prepared = { packet, packetDigest: admitted.admission?.packetDigest ?? sha256(canonicalJson(packet)) };

  let event = null;
  // G20-72: an admission that carries a split bound it; finalize reads exactly that split, checks it against the repository, and gates the origin over every child.
  // C37-ENFORCE-SURGICAL-CRITIC-DELTA: apply idempotent hunk confinement before `originGate` and `buildResult` so
  // out-of-hunk findings opened on untouched code during a Delta round cannot fail the round or open new lineage blockers,
  // while matching the exact `verdictSha256` sealed by `critic-source-return.mjs`.
  let effectiveVerdict = options.verdict;
  let quarantinedOutOfScopeCount = 0;
  if (!poRound) {
    const deltaScope = readPacketDeltaScope(join(controlRoot, packetId));
    if (deltaScope !== null) {
      const constrained = constrainDeltaVerdictToDiffHunks(effectiveVerdict, deltaScope);
      effectiveVerdict = constrained.verdict;
      quarantinedOutOfScopeCount = constrained.quarantinedOutOfScopeCount;
    }
  }
  let splitContext = null;
  if (admitted.admission.splitSha256 !== undefined) {
    const split = readAdmittedSplit(join(controlRoot, packetId), admitted.admission.splitSha256);
    // C33A: the split is the one the admission bound (readAdmittedSplit checks its digest); a plugin update may cut a new split differently, so an admitted split
    // that is not rebuilt byte-identically is still accepted when it covers this range under the bound it was admitted under (lib/critic-split.mjs).
    const rebuilt = buildCriticSplit({ root, result: preflight });
    if (split === undefined || ((rebuilt === null || criticSplitDigest(rebuilt) !== admitted.admission.splitSha256)
      && admittedSplitCoverageProblem({ root, result: preflight, split }) !== null)) fail("SCF-PRELAUNCH-BINDING");
    splitContext = { split, splitSha256: admitted.admission.splitSha256, verdict: effectiveVerdict, acceptPartial: options.acceptPartial === true, ...(exception?.request.scope.kind === "entries" ? { poExceptionEntries: exception.request.scope.entries } : {}) };
  }
  // C33A: a round exception has no Critic to attribute; an entries exception still gates every other entry's own return (splitOriginGate) and then carries the po-exception label.
  // C75-B R-1: the origin gate reads the child returns through `readSplitSourceReturnsFn`; a return that declares a later attempt (`scope:<entry> attempt:N`) replaces the earlier return(s) of its entry here, the same
  // shared rule and the same ORDER the merge script applies (settleSplitReturns, then lib/critic-split.mjs supersedeEarlierAttempts), so the gate re-derives the same merge. The superseded records stay in the packet untouched.
  const gateDeps = splitContext === null ? deps : { ...deps, readSplitSourceReturnsFn: (query) => supersedeEarlierAttempts(settleSplitReturns((deps.readSplitSourceReturnsFn ?? ((q) => readCriticSplitSourceReturns({ controlRoot, packetId: q.packetId })))(query) ?? [], splitContext.split)).items };
  const independence = poRound ? Object.freeze({ independence: "po-exception", origin: "po-exception", nativeAttestation: false })
    : originGate({ packetId, packetDigest: prepared.packetDigest,
      claimant: { runner: options.route?.runner, adapter: options.route?.adapter },
      sessionId: id, verdictSha256: sha256(canonicalJson(assertVerdict(effectiveVerdict))) }, options, gateDeps, controlRoot, splitContext);
  if (exception !== null && independence.independence !== "po-exception") fail("SCF-PO-EXCEPTION-SCOPE");
  const result = buildResult({ packet: prepared.packet, packetDigest: prepared.packetDigest, session: id, verdict: effectiveVerdict, independence: independence.independence,
    splitSha256: splitContext?.splitSha256, unreviewedEntries: independence.unreviewedEntries, ...(exception === null ? {} : { poException: criticPoExceptionResultFields(exception) }) });
  validateResult(result, prepared.packet, prepared.packetDigest);
  const expectedReceipt = validateSessionCriticReceipt(receiptFor(result));
  const recorded = (deps.recordCandidateResultFn ?? recordCandidateResult)({ controlRoot: controlRootFor(root), packetId, result }, deps.packetDependencies);
  const receipt = validateSessionCriticReceipt(receiptFor(recorded.record.body));
  if (canonicalJson(receipt) !== canonicalJson(expectedReceipt)) fail("SCF-RECEIPT-BINDING");
  const display = exception === null ? criticRoundDisplay(effectiveVerdict)
    : criticPoExceptionDisplay(receipt.poException, receipt.reviewPass, poRound ? null : criticRoundDisplay(effectiveVerdict));
  // A PO exception or backfill round registers no course lineage.
  const backfill = preflight.coordinatorOnly?.rangeGapBackfill ?? null;
  const lineageOf = () => (exception !== null
    ? Object.freeze({ status: "not-written", code: "SCF-PO-EXCEPTION-NO-LINEAGE", detail: "a PO exception round registers no review lineage; the receipt and its approval are the record", packetId })
    : backfill !== null
      ? Object.freeze({ status: "not-written", code: "SCF-BACKFILL-NO-LINEAGE", detail: "a range-gap backfill round is append-only and seals range-gap-backfill.json instead of modifying course lineage", packetId })
      : writeCriticRoundLineage({ root, packetId }, deps));
  const consumed =(deps.consumeCandidatePacketFn ?? consumeCandidatePacket)({ controlRoot: controlRootFor(root), packetId, receipt }, deps.packetDependencies);
  if (consumed.replay === true) fail("SCF-FIRST-CONSUME-REPLAY");
  const readback = (deps.consumeCandidatePacketFn ?? consumeCandidatePacket)({ controlRoot: controlRootFor(root), packetId, receipt }, deps.packetDependencies);
  if (readback.replay !== true || canonicalJson(readback.record.body) !== canonicalJson(receipt)) fail("SCF-RECEIPT-READBACK");
  if (backfill !== null) {
    const markerPath = join(controlRootFor(root), packetId, "range-gap-backfill.json");
    const marker = {
      schema: "pipeline.critic-range-gap-backfill-receipt.v1",
      packetId,
      featureId: backfill.featureId,
      genesisBase: backfill.genesisBase,
      baseCommit: backfill.baseCommit,
      candidateCommit: backfill.candidateCommit,
      reviewPass: receipt.reviewPass,
      receiptSha256: sha256(canonicalJson(receipt)),
    };
    writeFileSync(markerPath, canonicalJson(marker), { flag: "wx", mode: 0o600 });
    if (process.platform !== "win32") chmodSync(markerPath, 0o600);
  }

  if (eventRequested) {
    event = (deps.buildGovernanceReviewActionFn ?? buildGovernanceReviewAction)({
      schema: GOVERNANCE_REVIEW_SOURCE_SCHEMA,
      receiptSha256: sha256(canonicalJson(readback.record.body)),
      verdictSha256: receipt.verdictSha256,
      candidate: { commit: receipt.candidate.commit, tree: receipt.candidate.tree },
      featureId: options.featureId ?? { state: "not-applicable" },
      sessionId: receipt.session.id,
      reviewPass: receipt.reviewPass,
      findingCount: receipt.findingCount,
    });
    try {
      (deps.writeGovernanceReviewActionFn ?? writeGovernanceReviewAction)({ rootDir: root, eventOutPath: options.eventOutPath, event });
    } catch (error) {
      try { (deps.cleanupCandidatePacketFn ?? cleanupCandidatePacket)({ controlRoot: controlRootFor(root), packetId, cleanupCapability: prepared.packet.cleanupCapability }, deps.packetDependencies); } catch { /* receipt and retry remain authoritative */ }
      return Object.freeze({
        schema: SESSION_CRITIC_FINALIZE_RESULT_SCHEMA,
        status: "source-complete/event-unavailable",
        receipt,
        display,
        ...independence,
        code: error?.code ?? "GRA-OUTPUT-UNAVAILABLE",
        retry: buildGovernanceReviewRetry({ eventOutPath: options.eventOutPath, event }),
        lineage: lineageOf(),
      });
    }
  }
  try {
    (deps.cleanupCandidatePacketFn ?? cleanupCandidatePacket)({ controlRoot: controlRootFor(root), packetId, cleanupCapability: prepared.packet.cleanupCapability }, deps.packetDependencies);
  } catch { fail("SCF-CLEANUP"); }
  return Object.freeze({
    schema: SESSION_CRITIC_FINALIZE_RESULT_SCHEMA,
    status: "completed",
    receipt,
    display,
    ...independence,
    ...(quarantinedOutOfScopeCount > 0 ? { quarantinedOutOfScopeCount } : {}),
    ...(event === null ? {} : { event }),
    lineage: lineageOf(),
  });
}

const EXPORT_REQUEST_KEYS = Object.freeze(["schema", "packetId", "reportPath", "outDir"]);

const EXPORT_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;

const EXPORT_MAX_REPORT_BYTES = 1024 * 1024;

/** The git common directory read from the filesystem alone; the export route itself never needs git (the lineage write that follows it, D223, does and degrades to a typed `not-written` when git is absent). */
function commonDirWithoutGit(root) {
  try {
    const dotGit = join(root, ".git");
    const info = lstatSync(dotGit);
    if (info.isSymbolicLink()) return null;
    if (info.isDirectory()) return realpathSync(dotGit);
    if (!info.isFile() || info.size > 4096) return null;
    const pointer = /^gitdir: (.+)$/mu.exec(readFileSync(dotGit, "utf8"));
    if (pointer === null) return null;
    const gitDir = resolve(root, pointer[1].trim());
    let common = gitDir;
    try {
      const declared = readFileSync(join(gitDir, "commondir"), "utf8").trim();
      if (declared.length > 0) common = resolve(gitDir, declared);
    } catch { /* a gitdir without commondir is its own common directory */ }
    return realpathSync(common);
  } catch { return null; }
}

function exportRelative(value, code) {
  if (typeof value !== "string" || value.length === 0 || value.length > 256 || value.trim() !== value
    || value.includes("\\") || value.includes("\0") || isAbsolute(value) || value.startsWith("./") || value.endsWith("/")
    || value.split("/").some((part) => part === "" || part === "." || part === "..")) fail(code);
  return value;
}

/** `specs/<segment>/evidence/critic/<packetId>`; no existing ancestor may be a symlink. */
function exportOutDir(root, packetId, value) {
  exportRelative(value, "SCF-EXPORT-PATH");
  const parts = value.split("/");
  if (parts.length !== 5 || parts[0] !== "specs" || !EXPORT_SEGMENT.test(parts[1]) || parts[1].includes("..")
    || parts[2] !== "evidence" || parts[3] !== "critic" || parts[4] !== packetId) fail("SCF-EXPORT-PATH");
  let cursor = root;
  for (const part of parts.slice(0, 4)) {
    cursor = join(cursor, part);
    let info;
    try { info = lstatSync(cursor); }
    catch (error) { if (error?.code === "ENOENT") break; fail("SCF-EXPORT-PATH"); }
    if (info.isSymbolicLink() || !info.isDirectory()) fail("SCF-EXPORT-PATH");
  }
  return resolve(root, value);
}

function exportReportBytes(root, value) {
  exportRelative(value, "SCF-EXPORT-PATH");
  if (value.split("/")[0] === ".git") fail("SCF-EXPORT-PATH");
  let bytes;
  try {
    const fd = openSync(repoPath(root, value, "SCF-EXPORT-PATH"), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.size > EXPORT_MAX_REPORT_BYTES) fail("SCF-EXPORT-PATH");
      bytes = readFileSync(fd);
    } finally { closeSync(fd); }
  } catch (error) {
    if (error instanceof SessionCriticFinalizerError) throw error;
    fail("SCF-EXPORT-REPORT-MISSING");
  }
  if (bytes.length === 0) fail("SCF-EXPORT-REPORT-MISSING");
  return bytes;
}

/**
 * Export one consumed session Critic review as tracked project evidence. The Critic
 * stays read-only: this reads the private journal and the report, then creates `outDir`
 * exclusively with receipt.json, report.md and index.json. It stages and commits nothing.
 */
export function exportSessionCriticEvidence({ root: rootInput, packetId, reportPath, reportBytes, skipLineage = false, outDir }, deps = {}) {
  const root = realpathSync(resolve(rootInput));
  if (!PACKET_ID.test(packetId ?? "")) fail("SCF-EXPORT-REQUEST");
  const target = exportOutDir(root, packetId, outDir);
  const report = reportBytes ?? exportReportBytes(root, reportPath);
  const common = commonDirWithoutGit(root);
  if (common === null) fail("SCF-EXPORT-UNCONSUMED");
  let consumedReview;
  try {
    consumedReview = (deps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({
      controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId });
  } catch { fail("SCF-EXPORT-UNCONSUMED"); }
  const { packet, receipt } = consumedReview ?? {};
  try { validateSessionCriticReceipt(receipt); } catch { fail("SCF-EXPORT-UNCONSUMED"); }
  // Same binding the Verify lifecycle demands, minus its pass gate: a review with findings is evidence too.
  if (!record(packet) || packet.packetId !== packetId || receipt.packetId !== packetId
    || !packetDigestMatches(packet, receipt.packetDigest)
    || packet.candidate?.base !== receipt.candidate.base || packet.candidate?.commit !== receipt.candidate.commit
    || packet.candidate?.tree !== receipt.candidate.tree || packet.diff?.base !== receipt.reviewRange.base
    || packet.diff?.commit !== receipt.reviewRange.commit
    || packet.diff?.sha256 !== receipt.reviewRange.diffSha256) fail("SCF-EXPORT-UNCONSUMED");
  const receiptBytes = Buffer.from(canonicalJson(receipt), "utf8");
  const index = {
    schema: SESSION_CRITIC_EVIDENCE_INDEX_SCHEMA,
    packetId,
    candidate: { commit: receipt.candidate.commit, tree: receipt.candidate.tree },
    receiptSha256: sha256(receiptBytes),
    reportSha256: sha256(report),
    reviewPass: receipt.reviewPass,
    findingCount: receipt.findingCount,
  };
  const indexBytes = Buffer.from(canonicalJson(index), "utf8");
  const files = [["receipt.json", receiptBytes], ["report.md", report], ["index.json", indexBytes]];
  try { mkdirSync(resolve(target, ".."), { recursive: true }); } catch { fail("SCF-EXPORT-WRITE"); }
  try { mkdirSync(target); }
  catch (error) { fail(error?.code === "EEXIST" ? "SCF-EXPORT-EXISTS" : "SCF-EXPORT-WRITE"); }
  try {
    for (const [name, bytes] of files) writeFileSync(join(target, name), bytes, { flag: "wx", mode: 0o644 });
  } catch {
    try { rmSync(target, { recursive: true, force: true }); } catch { /* the directory is ours alone; best effort */ }
    fail("SCF-EXPORT-WRITE");
  }
  // The close exports a round after the package moved; its lineage was settled long before, and the close commit is the only commit that follows.
  if (skipLineage) return Object.freeze({ schema: SESSION_CRITIC_EXPORT_RESULT_SCHEMA, status: "exported", packetId, outDir, paths: files.map(([name]) => `${outDir}/${name}`), receiptSha256: index.receiptSha256, reportSha256: index.reportSha256, indexSha256: sha256(indexBytes) });
  // D223: the exported evidence is on disk first; the lineage write after it can only add to the result, never undo or alter the export.
  const lineage = writeCriticRoundLineage({ root, packetId }, deps);
  const next = lineage.status === "not-written"
    ? `The lineage of this round could not be written (${lineage.code}). If more review rounds follow, register the lineage of this round NOW, before the next correction commit: register-feature-package.mjs --root <root> --add-review-lineage --packet ${packetId}; then commit the manifest and the lineage file it names. If correction commits already follow this round, the lineage can no longer be registered: continue with session-critic-finalizer.mjs inspect-course-takeover and supersede-course-takeover and rerun round 1 on the course path (section "Continuing a Critic course" of the critic-review skill gives the full order).`
    : lineage.status === "written"
      ? `The lineage of this round is written in the working tree (${lineage.commitPaths.join(", ")}); nothing was staged or committed. Commit those paths, and the exported evidence under ${outDir}, BEFORE the next correction commit.`
      : `The lineage of this round is already registered (${lineage.lineagePath}); nothing was changed. If the manifest and the lineage file are not committed yet, commit them BEFORE the next correction commit.`;
  return Object.freeze({
    schema: SESSION_CRITIC_EXPORT_RESULT_SCHEMA,
    status: "exported",
    packetId,
    outDir,
    paths: files.map(([name]) => `${outDir}/${name}`),
    receiptSha256: index.receiptSha256,
    reportSha256: index.reportSha256,
    indexSha256: sha256(indexBytes),
    lineage,
    next,
  });
}

/** The report of a round nobody exported by hand: the verdict the journal holds, and nothing else. The Critic's working notes never enter it. */
function renderJournalCriticReport(packetId, receipt, verdict, observedModels = null, hostContamination = null) {
  const text = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
  const findings = Array.isArray(verdict.findings) ? verdict.findings : [];
  const display = criticRoundDisplay(verdict);
  const lines = [
    `# Critic round ${packetId}`, "",
    "Generated by the close from the private Critic journal. The verdict matches the digest in `receipt.json`. The Critic's working notes are not part of this report.", "",
    `- Candidate: \`${receipt.candidate.commit}\``,
    `- Reviewed range: \`${receipt.reviewRange.base}..${receipt.reviewRange.commit}\``,
    `- Review passed: ${receipt.reviewPass ? "yes" : "no"}`,
    ...(observedModels === null ? [] : [formatCriticObservedModelLine(observedModels)].filter(Boolean)), ...(hostContamination === null ? [] : [formatCriticHostContaminationLine(hostContamination)].filter(Boolean)),
    `- Model verdict: pass ${display.modelVerdict.pass}; policy decision: ${display.policyDecision.reviewPass ? "passed" : "did not pass"} (${display.policyDecision.reason}); findings remaining: ${display.remainingFindings.total}`,
    `- Trajectory: ${text(verdict.trajectory_verdict)}${text(verdict.trajectory_evidence) === "" ? "" : ` (${text(verdict.trajectory_evidence)})`}`,
    `- Findings: ${findings.length}`,
  ];
  findings.forEach((finding, position) => {
    lines.push("", `## Finding ${position + 1} (${text(finding.severity)})`, "", text(finding.gap), "", `- Risk: ${text(finding.risk)}`, `- Evidence: ${text(finding.evidence)}`, `- Spec reference: ${text(finding.spec_ref)}`);
  });
  return Buffer.from(`${lines.join("\n")}\n`, "utf8");
}

/**
 * The close's own export of one consumed round (PO tile 2026-11-10): the verdict comes from the private journal, is checked
 * against the digest the receipt binds, and lands as tracked evidence. The caller keeps the round named with no report when this throws.
 */
export function exportCriticRoundFromJournal({ root: rootInput, packetId, outDir }, deps = {}) {
  const root = realpathSync(resolve(rootInput));
  if (!PACKET_ID.test(packetId ?? "")) fail("SCF-EXPORT-REQUEST");
  const common = commonDirWithoutGit(root);
  if (common === null) fail("SCF-EXPORT-UNCONSUMED");
  let consumed;
  try {
    consumed = (deps.readConsumedCandidateResultFn ?? readConsumedCandidateResult)({ controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId });
  } catch { fail("SCF-EXPORT-UNCONSUMED"); }
  const verdict = consumed?.result?.verdict;
  if (!record(verdict) || !record(consumed?.receipt) || sha256(canonicalJson(verdict)) !== consumed.receipt.verdictSha256) fail("SCF-EXPORT-UNCONSUMED");
  return exportSessionCriticEvidence({ root, packetId, outDir, reportBytes: renderJournalCriticReport(packetId, consumed.receipt, verdict, (deps.readCriticObservedModelsFn ?? readCriticObservedModels)({ controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId }), (deps.readCriticHostContaminationFn ?? readCriticHostContamination)({ controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId })), skipLineage: true }, deps);
}

/** The additive `export` verb: its own usage and request vocabulary, so the other verbs' dispatch stays untouched. */
function runSessionCriticExportCli(argv, deps) {
  if (argv.length !== 5 || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-EXPORT-USAGE");
  const root = realpathSync(resolve(argv[2]));
  let raw;
  try { raw = readPhysicalRequest(root, argv[4]); } catch { fail("SCF-EXPORT-REQUEST-FILE"); }
  if (!exact(raw, EXPORT_REQUEST_KEYS) || raw.schema !== SESSION_CRITIC_EXPORT_REQUEST_SCHEMA
    || !PACKET_ID.test(raw.packetId ?? "") || typeof raw.reportPath !== "string"
    || typeof raw.outDir !== "string") fail("SCF-EXPORT-REQUEST");
  return Object.freeze({ exitCode: 0, output: exportSessionCriticEvidence({
    root, packetId: raw.packetId, reportPath: raw.reportPath, outDir: raw.outDir }, deps) });
}

/**
 * `--stage` (C28c, PO decision 2026-11-11), the last argument of `export` and `finalize`: stage exactly the paths the verb prints (the exported
 * evidence and the lineage commitPaths), nothing else. The verb still never commits: the commit stays the caller's one `git commit -F`. A path that
 * cannot be staged stops the staging and is named in `stageRefused`, with the paths staged so far in `staged`.
 */
export function stageExactPaths(root, paths) {
  const run = (args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 10_000 });
  const staged = [];
  for (const path of [...new Set(paths)]) {
    if (typeof path !== "string" || path === "" || isAbsolute(path) || path.split("/").includes("..")) return { staged, stageRefused: String(path) };
    const ignored = run(["check-ignore", "-q", "--", path]).status === 0;
    if (run(["add", ...(ignored ? ["-f"] : []), "--", path]).status !== 0) return { staged, stageRefused: path };
    staged.push(path);
  }
  return { staged };
}

function runStagedFinalizerCli(argv, deps) {
  const result = runSessionCriticFinalizerCli(argv, deps);
  if (result.exitCode !== 0 || result.output === null || typeof result.output !== "object") return result;
  const root = realpathSync(resolve(argv[2]));
  const paths = [...(Array.isArray(result.output.paths) ? result.output.paths : []), ...(Array.isArray(result.output.lineage?.commitPaths) ? result.output.lineage.commitPaths : [])];
  return Object.freeze({ ...result, output: Object.freeze({ ...result.output, ...stageExactPaths(root, paths) }) });
}

/** Closed CLI adapter. The request and verdict stay as bounded local files. */
export function runSessionCriticFinalizerCli(argv, deps = {}) {
  if (Array.isArray(argv) && argv.length > 1 && argv.at(-1) === "--stage" && (argv[0] === "export" || argv[0] === "finalize")) {
    return runStagedFinalizerCli(argv.slice(0, -1), deps);
  }
  try {
    // The opt-in is a sixth argv token on `finalize` only; it is never read from the request file.
    const optIn = Array.isArray(argv) && argv.length === 6 && argv[0] === "finalize" && argv[5] === "--allow-caller-authored-fallback";
    if (Array.isArray(argv) && argv.includes("--allow-caller-authored-fallback") && !optIn) fail("SCF-USAGE");
    if (Array.isArray(argv) && argv[0] === "export") return runSessionCriticExportCli(argv, deps);
    // D61: sanctioned recovery of an abandoned transaction lock over an EMPTY generic batch store. Inspect is read-only;
    // recover takes the inspected digest and still judges the recorded owner itself. A partial store is never touched.
    if (Array.isArray(argv) && argv[0] === "inspect-batch-recovery") {
      if (argv.length !== 3 || argv[1] !== "--root") fail("SCF-USAGE");
      return Object.freeze({ exitCode: 0, output: inspectGenericCriticBatchRecovery({ controlRoot: controlRootFor(realpathSync(resolve(argv[2]))) }) });
    }
    if (Array.isArray(argv) && argv[0] === "recover-batch") {
      if (argv.length !== 5 || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-USAGE");
      const recoverRoot = realpathSync(resolve(argv[2]));
      const rawRecover = readPhysicalRequest(recoverRoot, argv[4]);
      if (!exact(rawRecover, ["schema", "digestSha256"]) || rawRecover.schema !== SESSION_CRITIC_BATCH_RECOVERY_REQUEST_SCHEMA) fail("SCF-BATCH-RECOVERY-REQUEST");
      return Object.freeze({ exitCode: 0, output: recoverGenericCriticBatchEmptyStore({ controlRoot: controlRootFor(recoverRoot), digestSha256: rawRecover.digestSha256 }) });
    }
    if (Array.isArray(argv) && (argv[0] === "inspect-course-takeover" || argv[0] === "supersede-course-takeover")) {
      if (argv.length !== 5 || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-USAGE");
      const takeoverRoot = realpathSync(resolve(argv[2]));
      const rawTakeover = readPhysicalRequest(takeoverRoot, argv[4]);
      const supersede = argv[0] === "supersede-course-takeover";
      if (!exact(rawTakeover, supersede ? ["schema", "featureId", "digestSha256", "reason"] : ["schema", "featureId"])
        || rawTakeover.schema !== (supersede ? SESSION_CRITIC_TAKEOVER_SUPERSEDE_REQUEST_SCHEMA : SESSION_CRITIC_TAKEOVER_INSPECT_REQUEST_SCHEMA)) fail("SCF-TAKEOVER-REQUEST", takeoverRequestRepair(supersede));
      const target = takeoverTarget(takeoverRoot, rawTakeover.featureId, supersede);
      const common = { repoRoot: takeoverRoot, controlRoot: controlRootFor(takeoverRoot), ...target };
      return Object.freeze({ exitCode: 0, output: supersede
        ? supersedeFeatureCourseTakeover({ ...common, digestSha256: rawTakeover.digestSha256, reason: rawTakeover.reason })
        : inspectFeatureCourseTakeover(common) });
    }
    if (Array.isArray(argv) && argv[0] === "release") {
      if (argv.length !== 5 || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-USAGE");
      const releaseRoot = realpathSync(resolve(argv[2]));
      const rawRelease = readPhysicalRequest(releaseRoot, argv[4]);
      if (!exact(rawRelease, ["schema", "packetId", "reason"]) || rawRelease.schema !== SESSION_CRITIC_RELEASE_REQUEST_SCHEMA) fail("SCF-RELEASE-REQUEST");
      return Object.freeze({ exitCode: 0, output: releaseCriticPacket({ controlRoot: controlRootFor(releaseRoot), packetId: rawRelease.packetId, reason: rawRelease.reason }) });
    }
    if (!Array.isArray(argv) || (argv.length !== 5 && !optIn) || !["admit", "finalize", "register-batch", "append-correction", "po-exception-request", "po-exception-finalize"].includes(argv[0]) || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-USAGE", "usage: session-critic-finalizer.mjs <admit|finalize|register-batch|append-correction|po-exception-request|po-exception-finalize> --root <repo> --request <scratch file> (export: own usage)");
    const root = realpathSync(resolve(argv[2]));
    const raw = readPhysicalRequest(root, argv[4]);
    if (argv[0] === "register-batch") {
      if (!exact(raw, ["schema", "declaration"]) || raw.schema !== GENERIC_BATCH_REGISTRATION_REQUEST_SCHEMA) fail("SCF-REVIEW-UNIT-REQUEST");
      return Object.freeze({ exitCode: 0, output: registerGenericCriticBatch({ repoRoot: root, controlRoot: controlRootFor(root), declaration: raw.declaration }) });
    }
    if (argv[0] === "append-correction") {
      if (!exact(raw, ["schema", "batchRef", "parent", "correction"]) || raw.schema !== GENERIC_BATCH_CORRECTION_REQUEST_SCHEMA) fail("SCF-REVIEW-UNIT-REQUEST");
      return Object.freeze({ exitCode: 0, output: appendGenericCriticBatchCorrection({ repoRoot: root, controlRoot: controlRootFor(root), batchRef: raw.batchRef, parent: raw.parent, correction: raw.correction }) });
    }
    // C33A: the two PO exception verbs take one spec file whose `finalize` member is the ordinary finalize request (lib/critic-po-exception.mjs).
    const poSpec = argv[0].startsWith("po-exception-") ? raw : null;
    const request = validateCliRequest(poSpec === null ? raw : poSpec?.finalize);
    const common = {
      preflightInput: { root, base: request.review.base, candidate: request.review.candidate, specPath: request.review.specPath, guardrailPaths: request.review.guardrailPaths, evidencePaths: request.review.evidencePaths, priorCriticEvidencePath: request.review.priorCriticEvidencePath,
        ...(request.schema === SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA ? { courseContext: request.review.courseContext } : {}),
        ...(request.review.correctionInputBindings === undefined ? {} : { correctionInputBindings: request.review.correctionInputBindings }),
        ...(request.review.rangeGapBackfill === true ? { rangeGapBackfill: true } : {}) },
      ...(request.schema === SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA ? { genericBatchRef: request.review.genericBatchRef } : {}),
      taskId: request.taskId, projectId: request.projectId, sessionId: request.sessionId, packetId: request.packetId, trigger: request.trigger, route: request.route,
      ...(request.signedQualityImportAnchor === undefined ? {} : { signedQualityImportAnchor: request.signedQualityImportAnchor }),
      ...(request.confirmFullRound === undefined ? {} : { confirmFullRound: request.confirmFullRound }),
      ...(request.acceptPartial === undefined ? {} : { acceptPartial: request.acceptPartial }),
      ...(request.event === null ? {} : { eventOutPath: request.event.eventOutPath, featureId: request.event.featureId ?? { state: "not-applicable" } }),
    };
    if (argv[0] === "admit") return Object.freeze({ exitCode: 0, output: admitSessionCriticReview(common, deps) });
    if (poSpec !== null) {
      const admitted = inspectClaimedSessionAdmission({ controlRoot: controlRootFor(root), packetId: request.packetId }, deps.packetDependencies);
      const outcome = runCriticPoExceptionVerb({ verb: argv[0], spec: poSpec, packet: admitted.packet, admission: admitted.admission,
        ...criticPoExceptionHostPorts({ root, readJson: (path) => readBoundedJson(root, path, "SCF-PO-EXCEPTION-PROOF"), ...(deps.readApprovalModeFn ? { readMode: deps.readApprovalModeFn } : {}) }),
        finalize: (exception) => finalizeSessionCriticReview({ ...common, ...(exception.request.scope.kind === "round" ? {} : { verdict: (() => { try { return readBoundedJson(root, request.verdictPath, "SCF-VERDICT-FILE"); } catch { fail("SCF-PO-EXCEPTION-MERGE-FIRST", "the exception is cleared and recorded; merge with critic-split-merge.mjs --packet <id> --po-exception <request file> --out <verdict file>, then run this verb again"); } })() }), poException: exception }, deps) });
      return Object.freeze({ exitCode: outcome.ok === true && (outcome.finalization === undefined || outcome.finalization.status === "completed") ? 0 : 2,
        output: outcome.ok === true ? { schema: SESSION_CRITIC_FINALIZE_RESULT_SCHEMA, ...outcome, ...(outcome.status === "request-written" && outcome.mode === "signature" ? { ...criticPoExceptionSignFields({ root, requestPath: outcome.requestPath }), signaturePurpose: criticPoExceptionSignaturePurpose({ root }) } : {}) } : { schema: SESSION_CRITIC_CLI_ERROR_SCHEMA, status: "rejected", code: outcome.code, detail: outcome.message } });
    }
    const verdict = readFinalizeVerdict(root, request.verdictPath, request.packetId);
    const result = finalizeSessionCriticReview({ ...common, verdict, ...(optIn ? { allowCallerAuthoredFallback: true } : {}) }, deps);
    return Object.freeze({ exitCode: result.status === "completed" ? 0 : 2, output: result });
  } catch (error) {
    const typed = error instanceof SessionCriticFinalizerError || error?.name === "GenericCriticBatchError", detail = describeCliError(error);
    return Object.freeze({ exitCode: 2, output: Object.freeze({
      schema: SESSION_CRITIC_CLI_ERROR_SCHEMA, status: "rejected", code: typed ? error.code : "SCF-INTERNAL",
      ...(detail === null ? {} : { detail }),
      ...(typed && error.recordedLineage !== undefined ? { recordedLineage: error.recordedLineage } : {}), // C68 D11 (X10): a replay names the lineage the first run recorded
    }) });
  }
}

function readFinalizeVerdict(root, verdictPath, packetId) {
  if (typeof verdictPath !== "string" || verdictPath.length === 0 || verdictPath.length > 256 || verdictPath.trim() !== verdictPath || verdictPath.includes("\\") || verdictPath.includes("\0") || isAbsolute(verdictPath) || verdictPath.startsWith("./") || verdictPath.endsWith("/") || verdictPath.split("/").some((p) => p === "" || p === "." || p === "..")) fail("SCF-VERDICT-FILE");
  const target = resolve(root, verdictPath), rel = relative(root, target);
  if (target === root || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail("SCF-VERDICT-FILE");
  let cursor = root, exists = true;
  for (const part of rel.split(sep)) {
    cursor = resolve(cursor, part);
    try { if (lstatSync(cursor).isSymbolicLink()) fail("SCF-VERDICT-FILE"); } catch (e) { if (e?.code !== "ENOENT") fail("SCF-VERDICT-FILE"); exists = false; break; }
  }
  if (exists) return readBoundedJson(root, verdictPath, "SCF-VERDICT-FILE");
  const controlRoot = controlRootFor(root);
  let sourceReturn = null;
  try { sourceReturn = readCriticSourceReturn({ controlRoot, packetId }); } catch { sourceReturn = null; }
  if (sourceReturn !== null && sourceReturn.packetId === packetId) {
    let fd;
    try {
      const sidecarPath = join(controlRoot, packetId, CRITIC_SOURCE_RETURN_VERDICT_FILE), info = lstatSync(sidecarPath);
      if (!info.isSymbolicLink() && info.isFile() && info.size > 0 && info.size <= 1024 * 1024) {
        fd = openSync(sidecarPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        const st = fstatSync(fd), parsed = st.isFile() && st.size > 0 && st.size <= 1024 * 1024 ? JSON.parse(readFileSync(fd, "utf8")) : null;
        if (record(parsed) && sha256(canonicalJson(parsed)) === sourceReturn.verdictSha256) return parsed;
      }
    } catch { /* fall through to typed refusal */ } finally { if (fd !== undefined) closeSync(fd); }
  }
  fail("SCF-VERDICT-FILE", "no verdict file at verdictPath and no verified Source-return sidecar in the private control area; repair: run prepare-dispatch.mjs critic-round close instead of hand-writing verdict.json");
}

const CLI_ERROR_CODE = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)+$/u;

/** Pure: a bounded, path-free cause line for a CLI rejection, or null when none is worth adding. */
export function describeCliError(error) {
  const typed = error instanceof SessionCriticFinalizerError || error?.name === "GenericCriticBatchError";
  let rawCode = null;
  let rawMessage = null;
  try {
    rawCode = error?.code;
    rawMessage = error?.message;
  } catch { /* a hostile getter yields no detail source */ }
  const message = typeof rawMessage === "string" ? rawMessage : "";
  const first = message.split(/\r?\n/u)[0]
    .replace(/(?:[A-Za-z]:\\|\/)[^\s'"`]*/gu, "<path>")
    .replace(/\s+/gu, " ").trim().slice(0, 200);
  if (typed) {
    if (first === "" || message === rawCode) return null;
    return typeof rawCode === "string" && CLI_ERROR_CODE.test(rawCode) ? `${rawCode}: ${first}` : first;
  }
  const code = typeof rawCode === "string" && CLI_ERROR_CODE.test(rawCode) ? rawCode : null;
  if (code !== null) return first === "" ? code : `${code}: ${first}`;
  if (first !== "") return first;
  let name = "unknown";
  try { name = typeof error?.constructor?.name === "string" && error.constructor.name !== "" ? error.constructor.name : "unknown"; } catch { /* keep unknown */ }
  return `untyped error: ${name}`;
}

export const __test = Object.freeze({ buildResult, receiptFor, validateResult });

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === "--help") {
    process.stdout.write(`${CLI_HELP}\n`);
  } else if (argv.length === 2 && argv[1] === "--help" && (argv[0] === "inspect-course-takeover" || argv[0] === "supersede-course-takeover")) {
    process.stdout.write(`${takeoverVerbHelp(argv[0])}\n`);
  } else {
    const result = runSessionCriticFinalizerCli(argv);
    process.stdout.write(`${JSON.stringify(result.output)}\n`); if (typeof result.output?.poCommand === "string") process.stderr.write(`${result.output.poCommand}\n`);
    process.exitCode = result.exitCode;
  }
}

/** Source-owned fresh checks around genuine terminal journal operations. */
export function finalizeSessionCriticReviewWithLaunchContext(input, options) {
  if (options === undefined || exact(options, [])
    || (exact(options, ["hostDispatchContext"]) && options.hostDispatchContext === undefined)) {
    throw new SessionCriticFinalizerError("DBLO-CURRENT-HOST-UNAVAILABLE");
  }
  if (!exact(options, ["hostDispatchContext"])) throw new SessionCriticFinalizerError("DBLO-HANDLE-INVALID");
  const observe = () => {
    const observed = readDispatchBudgetLaunchObservation({ rootDir: input?.preflightInput?.root,
      hostDispatchContext: options.hostDispatchContext });
    if (!observed.ok) throw new SessionCriticFinalizerError(observed.code);
    if (observed.value.status !== "working" && observed.value.status !== "not-applicable") {
      throw new SessionCriticFinalizerError(observed.value.code);
    }
  };
  observe();
  return finalizeSessionCriticReview(input, {
    recordCandidateResultFn: (request) => { observe(); return recordCandidateResult(request); },
    consumeCandidatePacketFn: (request) => { observe(); return consumeCandidatePacket(request); },
  });
}
