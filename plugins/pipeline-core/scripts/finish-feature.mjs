#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { humanCommandLine } from "../lib/human-command-render.mjs";
import { signatureHandoverPurpose } from "../lib/critical-action-approval-card.mjs";
import { armWriterCommitCapability, armWrittenSince, captureWorktree, formatWriterCommitNextStep, writerCommitSteps } from "../lib/writer-commit-capability.mjs";
import { ensurePrivateDirectory, writePrivateJsonAtomic } from "../lib/private-boundary.mjs";
import { criticDispositionForPacket } from "../lib/critic-acknowledgement.mjs";
import { criticDispositionSentence, sameCriticDisposition } from "../lib/close-critic-disposition.mjs";
import { FEATURE_ACCEPTANCE_CODES, MERGED_ACCEPTANCE_REQUEST_SCHEMA, acceptanceQuestion, acceptanceTarget, acceptanceYesAnswersText, acceptanceYesForm, closeBrowserBasis, createFeatureAcceptanceRequest, describeMergedAcceptanceRequest, fallbackPublicationPushTarget, featureRangeChangedPaths, isAcceptanceYes, isValidAcceptanceNote, openChecksOf, readAcceptanceRecord, refreshOpenChecks, validateOneShotOpenChecks, verifyFeatureAcceptanceProof, verifyMergedAcceptanceProof, writeAcceptanceRecord, writeDeclineRecord } from "../lib/close-acceptance-record.mjs";
import { readConsumedCandidateResult } from "../lib/critic-packet-preflight-read.mjs";
import { loadResidualAcceptanceDepsForPacket, residualAcceptanceVerifiedForPacket } from "../lib/critic-verify-readiness.mjs";
import { UNREVIEWED_ENTRY_STATE, describeLapsedFinding } from "../lib/critic-lapsed-findings.mjs";
import { CLOSE_COMMIT_SPLIT_SCHEMA, describeCommitSplit, featureRangeCommitSplit } from "../lib/close-commit-split.mjs";
import { openMinorsCloseLine, summarizeOpenMinors } from "../lib/open-minors.mjs";
import { accumulatedOpenMinorsCount, adrMaterializationStop, clearUntrackedClosedResumeHint, commitWithRebind, dirtyEntriesOf, earlyCloseStop, holdCloseOwnOutputs, reconciledMinorsOfEveryRound, recordEveryRoundMinors, withBindingHeldHeal, withIdentityDriftHeal } from "../lib/close-own-output.mjs";
import { pendingChosenAdrMaterialization } from "./pipeline-state-c34-14.mjs";
import { securityCapabilityPlanFacts } from "./security-scan.mjs";
import { closeSecurityScope, closeSecurityCoverage, describeCloseSecurityScope, closeFollowUpSentence } from "../lib/security-close-status.mjs";
import { projectEvidenceIgnoreFinding } from "../lib/project-onboarding-v3-c34-1.mjs";
import { securityTriageOpenItems, securityTriageVerdict } from "../lib/security-completeness-gate.mjs";
import { MAX_ACCEPTED_TRIAGE_ENTRIES, dismissalCheckLines, proposedDismissalRows, triageLimitSentence, triageReceiptRows } from "../lib/security-triage-receipt.mjs";
import { declaredRepositoryMode } from "./repository-freshness.mjs";
import { exportCriticRoundFromJournal } from "./session-critic-finalizer.mjs";
import { FOLLOWUP_EVIDENCE } from "../lib/critical-action-authorization.mjs";
import { closeSbom, sbomFindingHelp } from "../lib/sbom-close.mjs";
import { SBOM_OVERRIDE_CODES, createSbomOverrideRequest, verifySbomOverrideProof } from "../lib/sbom-override-authority.mjs";
import { readCriticalHumanProofPolicy } from "../lib/critical-human-proof-policy.mjs";
import { gateChangeWayOutText, gateDefinitionRuleFor } from "../lib/gate-definition-changes.mjs";
import { diagnoseResultCloseBinding } from "./pipeline-state.mjs";
import { COORDINATOR, EMPTY_SHA256, FEATURE, FINISH_HELP, HEX32, IMPACT, OWNER_ROUTE, PLUGIN_MANIFEST, POSTIMAGE_REPAIR, PO_HUMAN_APPROVAL, PREPARE_DISPATCH, proofWaitOrder, REGISTER_PACKAGE, SBOM_OUTPUTS, SECURITY_RECORD_FILES, SECURITY_RECORD_PATH, SECURITY_SCAN, SIGNATURE_EVIDENCE, STATE_WRITER, VERIFY_PRODUCER, acceptanceBasis, applyBound, autoCommitCloseOutputsDetailed, autoReconcileManifestConflict, binderEvidenceOf, bundleOpenItemsOf, buildMergedOffer, chosenUnmaterializedAdrDrafts, closedMiniCriticStatus, decideTriageByAcceptance, previewPreCloseRigorEntries, proposedFindingsStopSentence, readmeSkeletonCloseGate, recordAcceptanceOpenItems, registerAndAdvanceOneShotPackage, resolveMiniLowRiskFinishInputs, resolveOneShotMissingPacket, resolvePriorClosedLowerBound, runVerifyWithStaleCleanup, undecidedTriageOpenItem, telemetryInputFacts, closePostimageScanStop, closePostimageScanText, closeSignatureWait, command, detectMissingProjectAdrs, detectOpenAdrDrafts, detectUncoveredDispatchChecks, discardConsumedUntrackedResumeHint, fail, flagPairs, holdOutputs, ignoredLockfileWarningsOf, isCloseHeldOutput, mergedAcceptanceFacts, normalizePushDestination, oneShotStdout, openCheckChecklistOf, parse, unmetPrerequisitesAfterTriage, parseOneShot, poSignBlock, preserveReusedSbomFiles, putBackOutputs, readCloseTelemetryRunCache, readFeatureState, readJsonFile, restoreBeforeAcceptanceStop, reuseSignedAcceptanceInputs, sha256Hex, stageOneShotCommit, statePathFor, telemetryRunFacts, trustAnchorsOf, uncoveredChecksSummary, validatePushRemote, withAlsoPendingStop, withEntryRefusalText, withStageProgress, writeOneShotSbomAndAudit, writeRepoJson } from "./finish-feature-support.mjs";
import { RERUN_KEEPS_VERIFY, collectCriticReports, consumeMergedPushAtClosedLocal, criticCourseRangeGap, decideVerifyReuse, filterCriticPacketsForActiveFeature, hasFreshGreenBaselineSecurity, lifecycleFileOf as lifecycleFileFor, packetOfAuditRequestIn, pushEvidenceStepOf, readHeldVerify, refreshPushEvidenceAtClosedLocal, resolveLatestPassingLineagePacket, verifyStatementOf } from "../lib/finish-feature-verify-reuse.mjs";
import { acceptanceRequestFailureStop, appendCloseTelemetryRow, archiveUnboundZeroAuthorityOrphans, browserVerifyGapStop, cleanTreeRouteOf, closeFollowUpOf, closeQualityGaps, commitPaths, dirtyNamesOf, earlyOpenChecksAndBrowserStop, enrichPrFlowPushTarget, fixCodeInsteadLine, observePushTargetOccupiedAdvisory, qualityGapsOf, readCloseStatus, readPushTargetFacts, readRepositoryModeFacts, readmeFreshnessAdvisory, resolveCloseHumanLanguage, stageZeroCommitsWithoutTest, testFirstBriefedWithoutEvidence, writeDispatchProjection, writeGateChangesRecord, writeReleasedRoundsRecord } from "../lib/finish-feature-close-messages.mjs";
export { closePostimageScanStop, closePostimageScanText, splitOneShotArgv, stageOneShotCommit } from "./finish-feature-support.mjs";
import { observeBrowserCapability } from "../lib/browser-capability-readback.mjs"; import { resolveActiveRunner } from "../lib/pipeline-start-preflight-plugin-core.mjs";
import { acceptanceQualityGaps, architectureFitnessCloseStop, criticMinorsClearingStop, mergeQualityGaps, readArchitectureFitnessGaps, standingAcceptanceChecks, writeMiniAuditBundleReadme, writeTrackedCloseEvidenceSnapshot } from "../lib/close-quality-readback.mjs";
const browserOpenOptions = (root, featureId, by, deps) => { try { const basis = closeBrowserBasis({ featureId, readSpec: (id) => (deps.readSpecFn ?? ((r, f) => readFileSync(join(r, "specs", f, "spec.md"), "utf8")))(root, id), listFeatures: () => (deps.listSpecFeaturesFn ?? ((r) => readdirSync(join(r, "specs"))))(root), changedPaths: () => (deps.changedPathsFn ?? ((r, f) => featureRangeChangedPaths({ rootDir: r, featureId: f })))(root, featureId) }); if (basis === null) return {}; return { browserProduct: true, browserEvidenceUnproven: basis === "documentation", browserCapabilityState: (deps.browserCapability ?? (({ rootDir }) => observeBrowserCapability({ rootDir, runner: resolveActiveRunner({ env: process.env, rootDir, read: readFileSync }) })))({ rootDir: root })?.state, owner: by }; } catch { return {}; } }; // C75 Y: a user-documentation change of a project with an earlier browser Spec opens the same item (closeBrowserBasis); C75 O1 R-16: browser product = a Spec requiring browser-e2e evidence or naming the reserved browser-smoke check (the hand-off's own test); state = the cached readback, no browser is launched at a close; any fault yields no option (an open item never blocks)

export function finishFeature({ rootDir = process.cwd(), by, architectureImpact, auditRequest = null, criticVerifyLifecycle = null, continuityCloseRequest = null, lifecycleId = null, resumeLifecycleId = null, waiveMiniCritic = false } = {}, deps = {}) {
  const root = (deps.realpathSyncFn ?? realpathSync)(resolve(rootDir));
  if (typeof by !== "string" || by.trim() === "") fail("FINISH-BY", "Feature close requires a non-empty --by.");
  if (!IMPACT.has(architectureImpact)) fail("FINISH-IMPACT", `Feature close requires a known architecture impact; allowed --architecture-impact values: ${[...IMPACT].join(", ")}.`);
  if (auditRequest !== null && (typeof auditRequest !== "string" || auditRequest.length === 0 || auditRequest.startsWith("/") || auditRequest.includes("\\") || auditRequest.split("/").some(part => part === "" || part === "." || part === ".."))) fail("FINISH-AUDIT-REQUEST", "Feature close requires one safe repository-relative audit request.");
  if (criticVerifyLifecycle !== null && !/^[a-f0-9]{64}$/u.test(criticVerifyLifecycle)) fail("FINISH-CRITIC-VERIFY", "Feature close requires the exact private Critic/Verify lifecycle receipt ID.");
  if (continuityCloseRequest !== null && (typeof continuityCloseRequest !== "string" || continuityCloseRequest.length === 0 || continuityCloseRequest.startsWith("/") || continuityCloseRequest.includes("\\") || continuityCloseRequest.split("/").some(part => part === "" || part === "." || part === ".."))) fail("FINISH-CONTINUITY", "Continuity close request must be safe and repository-relative.");
  if (lifecycleId !== null && resumeLifecycleId !== null) fail("FINISH-LIFECYCLE", "A new lifecycle ID and a resume ID cannot both be supplied.");
  const state = readFeatureState(root, deps);
  const featureId = state.activeFeature?.id;
  const { miniLowRiskSkip, miniCriticWaived } = resolveMiniLowRiskFinishInputs({ root, state, featureId, auditRequest, criticVerifyLifecycle, waiveMiniCritic, deps });
  if (featureId !== undefined && !FEATURE.test(featureId)) fail("FINISH-FEATURE", "A valid active feature is required.");
  if (featureId === undefined && resumeLifecycleId === null) fail("FINISH-FEATURE", "A valid active feature is required.");
  const id = resumeLifecycleId ?? lifecycleId ?? `${featureId}-${(deps.randomBytesFn ?? randomBytes)(12).toString("hex")}`;
  if (!/^[A-Za-z0-9._-]{1,100}$/u.test(id)) fail("FINISH-LIFECYCLE", "Lifecycle ID is invalid.");
  const runner = deps.runCommand ?? withStageProgress((executable, argv) => spawnSync(executable, argv, {
    cwd: root, encoding: "utf8", shell: false, env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  }));
  const base = { root, lifecycle: id, actor: by.trim() };
  const writerCommitStages = [];
  const rerun = humanCommandLine({ argv: [fileURLToPath(import.meta.url), "--root", root, "--by", by.trim(), "--architecture-impact", String(architectureImpact), ...(auditRequest === null ? [] : ["--audit-request", String(auditRequest)]), ...(criticVerifyLifecycle === null ? [] : ["--critic-verify-lifecycle", String(criticVerifyLifecycle)]), ...(continuityCloseRequest === null ? [] : ["--continuity-close-request", continuityCloseRequest]), ...(waiveMiniCritic ? ["--waive-mini-critic"] : []), "--resume-lifecycle-id", id] });
  const armStage = (stage, run, succeeded = () => true) => {
    const before = captureWorktree(root); const out = run();
    if (before === null || !succeeded(out)) return out;
    try { const armed = armWrittenSince({ rootDir: root, before, writer: `finish-feature.mjs ${stage}`, rerun }); if (armed.paths.length > 0) writerCommitStages.push({ stage, status: armed.status, paths: armed.paths }); }
    catch (error) { writerCommitStages.push({ stage, status: "unavailable", paths: [], code: error?.code ?? "WC-FAULT", heal: error?.heal ?? rerun }); }
    return out;
  };
  const writerCommit = () => {
    const paths = [...new Set(writerCommitStages.flatMap((entry) => entry.paths))].sort();
    const message = "chore(pipeline): commit the finish-feature output";
    return { status: writerCommitStages.some((entry) => entry.status === "armed") ? "armed" : "not-needed", paths, stages: writerCommitStages, message, steps: paths.length > 0 ? writerCommitSteps(paths, message) : [], writer: "finish-feature.mjs", rerun };
  };
  const invokeCoordinator = (subcommand, values, code) => command(runner, process.execPath, [COORDINATOR, subcommand, ...flagPairs(values)], code);
  if (featureId === undefined) {
    try {
      const prior = invokeCoordinator("inspect", { root, lifecycle: id }, "FINISH-RESUME-INSPECT");
      const matching = Array.isArray(state.closedFeatures) ? state.closedFeatures.filter((entry) => entry?.coordinatorClose?.lifecycleId === id) : [];
      const closed = matching[0];
      if (matching.length !== 1 || !FEATURE.test(prior?.identity?.featureId ?? "") || prior.identity.lifecycleId !== id || prior.coordinator?.phase !== "feature-close-prepared" || prior.coordinator.architectureImpact !== architectureImpact || prior.coordinator.featureCloseAudit?.criticVerifyLifecycleId !== criticVerifyLifecycle || !/^[a-f0-9]{64}$/u.test(prior.coordinator.featureCloseAudit?.auditReceiptSha256 ?? "") || !/^[a-f0-9]{64}$/u.test(prior.stateSha256 ?? "") || closed?.id !== prior.identity.featureId || closed?.closedBy !== by.trim() || closed?.architectureImpact !== architectureImpact || closed?.coordinatorClose?.stateSha256 !== prior.stateSha256 || closed?.coordinatorClose?.phase !== "feature-close-prepared" || closed?.coordinatorClose?.revision !== prior.coordinator.revision || closed?.auditReference?.auditReceiptSha256 !== prior.coordinator.featureCloseAudit.auditReceiptSha256 || closed?.auditReference?.criticVerifyLifecycleId !== criticVerifyLifecycle) {
        fail("FINISH-RESUME-CLOSED-MISMATCH", "The durable close is not bound to this lifecycle, actor, audit and feature.");
      }
      return Object.freeze({ schema: "pipeline.finish-feature.v1", status: "closed", lifecycleId: id, featureId: closed.id, coordinator: prior, closeOutput: "already-closed" });
    } catch (error) { error.lifecycleId = id; throw error; }
  }
  const apply = (plan, values, code, subcommand) => applyBound(runner, plan, values, code, subcommand);
  const preparedValues = { ...base, phase: "feature-close-prepared", "architecture-impact": architectureImpact, ...(auditRequest === null ? {} : { "audit-request": auditRequest }), ...(criticVerifyLifecycle === null ? {} : { "critic-verify-lifecycle": criticVerifyLifecycle }), "continuity-close-request": continuityCloseRequest, ...(miniCriticWaived ? { "waive-mini-critic": true } : {}) };
  let phase = null; let prior = null;
  try {
  if (!miniLowRiskSkip) {
    const headOut = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", shell: false, timeout: 10000, stdio: ["ignore", "pipe", "pipe"] });
    const headCommit = headOut?.status === 0 ? String(headOut.stdout ?? "").trim() : null;
    const rangeGap = /^[a-f0-9]{40}$/u.test(headCommit ?? "") ? criticCourseRangeGap({ root, featureId, candidateHead: headCommit, deps, rerunCmd: rerun, resolvePriorClosedLowerBoundFn: resolvePriorClosedLowerBound, stateWriter: STATE_WRITER, prepareDispatch: PREPARE_DISPATCH, specPath: state?.planSubmission?.specPath ?? `specs/${featureId}/spec.md` }) : null;
    if (rangeGap !== null) fail("ONESHOT-CRITIC-RANGE-GAP", `${rangeGap.reason} Repair: ${rangeGap.repair}`);
  }
  if (resumeLifecycleId !== null) {
    prior = invokeCoordinator("inspect", { root, lifecycle: id }, "FINISH-RESUME-INSPECT");
    if (prior?.identity?.lifecycleId !== id || prior?.identity?.featureId !== featureId || !new Set(["active", "checkpointed", "feature-close-prepared"]).has(prior?.coordinator?.phase)) {
      fail("FINISH-RESUME-STATE", "The requested lifecycle does not match an unfinished close for the active feature.");
    }
    phase = prior.coordinator.phase;
  }
  let preparedApplied;
    if (phase === null) {
      const start = invokeCoordinator("plan-start", { ...base, "close-intent": "durable-stop" }, "FINISH-START-PLAN");
      armStage("apply-start", () => apply(start, { ...base, "close-intent": "durable-stop" }, "FINISH-START-APPLY", "apply-start"));
      phase = "active";
    }
    if (phase === "active") { const checkpoint = invokeCoordinator("plan-transition", { ...base, phase: "checkpointed" }, "FINISH-CHECKPOINT-PLAN"); armStage("apply-checkpoint", () => apply(checkpoint, { ...base, phase: "checkpointed" }, "FINISH-CHECKPOINT-APPLY", "apply-transition")); phase = "checkpointed"; }
    if (phase === "checkpointed") { const prepared = invokeCoordinator("plan-transition", preparedValues, "FINISH-PREPARE-PLAN"); preparedApplied = armStage("apply-prepared", () => apply(prepared, preparedValues, "FINISH-PREPARE-APPLY", "apply-transition")); }
    else {
      if (prior.coordinator.architectureImpact !== architectureImpact || (prior.coordinator.featureCloseAudit?.criticVerifyLifecycleId ?? null) !== criticVerifyLifecycle || !/^[a-f0-9]{64}$/u.test(prior.coordinator.effects?.at(-1)?.operationSha256 ?? "")) fail("FINISH-RESUME-BINDING", "The prepared close is not bound to these exact inputs.");
      preparedApplied = armStage("replay-prepared", () => invokeCoordinator("apply-transition", { ...preparedValues, "plan-sha256": prior.coordinator.effects.at(-1).operationSha256, activate: true }, "FINISH-PREPARE-REPLAY"));
      if (preparedApplied?.status !== "replayed") fail("FINISH-PREPARE-REPLAY", "The prepared close was not replayed from its durable record.");
    }
  const next = preparedApplied.nextAction;
  const expectedCloseArgv = [STATE_WRITER, "close-feature", "--by", by.trim(), "--architecture-impact", architectureImpact, "--coordinator-lifecycle", id, "--coordinator-sha256", preparedApplied.stateSha256, ...(criticVerifyLifecycle === null ? [] : ["--critic-verify-lifecycle", criticVerifyLifecycle]), ...(continuityCloseRequest === null ? [] : ["--continuity-close-request", continuityCloseRequest])];
  if (!/^[a-f0-9]{64}$/u.test(preparedApplied.stateSha256 ?? "") || next?.executable !== process.execPath || JSON.stringify(next?.argv) !== JSON.stringify(expectedCloseArgv)) {
    fail("FINISH-CLOSE-ACTION", "Coordinator did not return its exact bound close-feature action.");
  }
  // C29 (C2): point B, after the audit bundle exists and before the State close; a rerun replays the prepared phase without rebuilding the bundle.
  const postimageStop = closePostimageScanStop(runner, root, featureId);
  if (postimageStop !== null) fail("FINISH-CLOSE-POSTIMAGE-SECRET", `${closePostimageScanText(postimageStop)} The feature is still open: nothing past the prepared close was written. Repair: ${POSTIMAGE_REPAIR}; then rerun: ${rerun}`);
  const closed = armStage("close-feature", () => runner(next.executable, next.argv), (out) => out?.status === 0);
  if (closed?.status !== 0) fail("FINISH-CLOSE", String(closed?.stderr ?? closed?.stdout ?? "State close failed.").trim() || "State close failed.");
  const finishCriticStatus = miniCriticWaived ? "waived-by-po-mini" : miniLowRiskSkip ? "skipped-mini-low-risk" : null;
  return Object.freeze({ schema: "pipeline.finish-feature.v1", status: "closed", lifecycleId: id, featureId, ...(finishCriticStatus === null ? {} : { criticStatus: finishCriticStatus }), coordinator: preparedApplied, closeOutput: String(closed.stdout ?? "").trim(), writerCommit: writerCommit() });
  } catch (error) { error.lifecycleId = id; throw error; }
}

// C68 D6 (A20): the Verify producer failed with the transient Windows read code (a read of a private authority file refused to open for a moment), not with a red suite.
const failedWithTransientWindowsOpen = (out) => out?.status !== 0 && /\bWIN-AUTH-OPEN\b/u.test(`${out?.stderr ?? ""}\n${out?.stdout ?? ""}`);
function stopResult(stage, code, reason, repair, extra = {}) { return Object.freeze({ schema: "pipeline.one-shot-close.v1", status: "stopped", stage, stop: Object.freeze({ code, reason: String(reason).slice(0, 1200), repair }), ...extra }); }

const stopWithoutRestore = stopResult;
// C72 W1-F1 (B20/B23): the early warning runs once at the entry of every close call, whatever stage the call stops at, and is part of the result only when there is something to say.
export function oneShotClose(options = {}, deps = {}) {
  const warnings = ignoredLockfileWarningsOf(options?.rootDir ?? process.cwd());
  const result = oneShotCloseStages(options, deps);
  return warnings.length === 0 || result?.warnings !== undefined ? result : Object.freeze({ ...result, warnings });
}

function oneShotCloseStages({ rootDir = process.cwd(), by, architectureImpact, criticPacketId = null, resumeLifecycleId = null, humanAcceptance = null, humanDecline = null, openChecks = null, sbomOverrideProof = null, acceptanceProof = null, startedNote = null, poTestNote = null, waiveMiniCritic = false, autoCommit = false, pushDestination = null, pushRemote = null } = {}, deps = {}) {
  const root = (deps.realpathSyncFn ?? realpathSync)(resolve(rootDir));
  if (typeof by !== "string" || by.trim() === "") fail("FINISH-BY", "Feature close requires a non-empty --by.");
  if (!IMPACT.has(architectureImpact)) fail("FINISH-IMPACT", `Feature close requires a known architecture impact; allowed --architecture-impact values: ${[...IMPACT].join(", ")}.`);
  if (criticPacketId !== null && !HEX32.test(criticPacketId)) fail("FINISH-CRITIC-PACKET", "The Critic packet id must be 32 lowercase hex characters.");
  if (criticPacketId !== null && waiveMiniCritic === true) fail("FINISH-MINI-WAIVER-CONFLICT", "--critic-packet-id and --waive-mini-critic cannot both be supplied.");
  if (resumeLifecycleId !== null && !/^[A-Za-z0-9._-]{1,100}$/u.test(resumeLifecycleId)) fail("FINISH-LIFECYCLE", "Lifecycle ID is invalid.");
  if (pushDestination !== null) { pushDestination = normalizePushDestination(pushDestination); if (pushDestination === null) fail("FINISH-USAGE", "--push-destination must be a valid branch name or refs/heads/<branch> ref."); }
  if (pushRemote !== null) { pushRemote = validatePushRemote(pushRemote); if (pushRemote === null) fail("FINISH-USAGE", "--push-remote must be a valid git remote name."); }
  // C22 (CGR-06): the human's literal answer to the acceptance question is recorded as given, so only its presence and size are checked.
  if (humanAcceptance !== null && (typeof humanAcceptance !== "string" || humanAcceptance.trim() === "" || humanAcceptance.length > 500 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(humanAcceptance))) fail("FINISH-ACCEPTANCE", "The human acceptance must be the human's literal answer: non-empty, at most 500 characters, no control characters.");
  // C28: the human's literal words of a decline, held to the same bounds; the two answers exclude each other.
  if (humanDecline !== null && (typeof humanDecline !== "string" || humanDecline.trim() === "" || humanDecline.length > 500 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(humanDecline))) fail("FINISH-ACCEPTANCE", "The human decline must be the human's literal answer: non-empty, at most 500 characters, no control characters.");
  // C28c (PO decision 2026-11-11): accepting a gap in the SBOM needs the PO's signature. The flag names the proof file the signing command mirrored next to the request this close printed; its path is held to that scratch shape.
  if (sbomOverrideProof !== null && (typeof sbomOverrideProof !== "string" || !/^scratch\/sbom-override-proof-[a-f0-9]{16}\.json$/u.test(sbomOverrideProof))) fail("FINISH-SBOM-OVERRIDE", "The SBOM override proof must be the file the signing command wrote next to the printed request: scratch/sbom-override-proof-<16 hex>.json.");
  // C33-ACC-S3 (ADR-0106 stage 1): in signature mode the PO's proof of the acceptance request this close printed (the signing command mirrors it next to the request), and the optional note of how the delivered result was really started,
  // which is bound into the request the PO signs. The note is checked by the request builder itself (at most 500 characters, one line, no control character, no path), so the two can never disagree.
  if (acceptanceProof !== null && (typeof acceptanceProof !== "string" || !/^scratch\/acceptance(?:-push)?-proof-[a-f0-9]{16}\.json$/u.test(acceptanceProof))) fail("FINISH-ACCEPTANCE-PROOF", "The acceptance proof must be a repository-relative path (never an absolute path) to the file the signing command wrote next to the printed request: scratch/acceptance-proof-<16 hex>.json (scratch/acceptance-push-proof-<16 hex>.json for the merged acceptance-and-push request).");
  if (startedNote !== null && createFeatureAcceptanceRequest({ featureId: "feature-abc", candidate: { commit: "a".repeat(40), tree: "b".repeat(40) }, criticCourseKey: null, openChecks: ["check"], startedNote }) === null) fail("FINISH-STARTED-NOTE", "The started note must be one line of at most 500 characters, without a control character, leading or trailing space or a path: say how you really started the delivered result and what it showed.");
  if (poTestNote !== null && !isValidAcceptanceNote(poTestNote)) fail("FINISH-PO-TEST-NOTE", "The PO test note must be one line of at most 500 characters, without a control character, leading or trailing space or a path.");
  if (humanAcceptance !== null && humanDecline !== null) fail("FINISH-ACCEPTANCE", "--human-acceptance and --human-decline are exclusive: the human either accepted (exactly the fixed yes form) or did not.");
  if (openChecks !== null && (!Array.isArray(openChecks) || openChecks.some((value) => typeof value !== "string"))) fail("FINISH-ACCEPTANCE", "The open checks must be a list of texts.");
  // C72 W3-CL2 (C64a): a session-authority identity drift or held binding is healed once inside this run (bounded) and its step retried once.
  const stages = [];
  const baseRunner = withStageProgress(deps.runCommand ?? ((executable, argv) => spawnSync(executable, argv, { cwd: root, encoding: "utf8", shell: false, env: { ...process.env, CLAUDE_PROJECT_DIR: root } })));
  const runner = withIdentityDriftHeal(withBindingHeldHeal(baseRunner, { root, onHeal: (s) => stages.push(s) }), { root, repairRun: deps.authorityRepairRun, timeoutMs: deps.authorityRepairTimeoutMs, onHeal: (s) => stages.push(s) });
  const actor = by.trim();
  const rawGit = (args) => { const out = runner("git", args); return out?.status === 0 ? String(out.stdout ?? "").trim() : null; };
  const dirtyAtStart = dirtyEntriesOf(runner); // C72 W3-CL2 (C64b): what is dirty before this run wrote anything is never the close's own output
  const state = readFeatureState(root, deps);
  const featureId = state.activeFeature?.id;
  const statePath = statePathFor(root);
  const evidenceDir = featureId === undefined ? null : `specs/${featureId}/evidence`;
  // C73 G13 (AG4): a stop before the acceptance is asked restores the tracked package record the stages moved (the shadow keeps every stop below on one path; the acceptance-ask stops keep their evidence).
  let packetForRerun = criticPacketId;
  const stopResult = (stage, code, reason, repair, extra) => { if (featureId !== undefined) restoreBeforeAcceptanceStop({ runner, featureId, stage, code }); const b = featureId === undefined ? { stage, code, reason, repair, extra } : withAlsoPendingStop({ stage, code, reason, repair, extra }, { root, state, featureId, runner, openChecks, browserOpen: () => browserOpenOptions(root, featureId, by, deps), planFn: deps.securityPlanFn ?? securityCapabilityPlanFacts, headTree: () => rawGit(["rev-parse", "HEAD^{tree}"]), criticPacketMissing: packetForRerun === null && !miniLowRiskSkip }); return stopWithoutRestore(b.stage, b.code, b.reason, b.repair, b.extra); };
  const rerunBase = humanCommandLine({ argv: [fileURLToPath(import.meta.url), "--one-shot", "--root", root, "--by", actor, "--architecture-impact", String(architectureImpact), ...(waiveMiniCritic ? ["--waive-mini-critic"] : []), ...(pushRemote === null ? [] : ["--push-remote", pushRemote]), ...(pushDestination === null ? [] : ["--push-destination", pushDestination])] });
  // C24 (Claude greenfield): a resume dropped the packet, and with two Critic rounds on record the printed command stopped at ONESHOT-CRITIC-PACKET-MISSING.
  const rerun = (id) => `${rerunBase}${packetForRerun === null ? "" : ` --critic-packet-id ${packetForRerun}`}${id ? ` --resume-lifecycle-id ${id}` : ""}`;
  const repairFor = (error, id) => `${error.refusalMessage ? `${error.refusalMessage} -- then` : "repair the refusal above, then"} rerun the identical command: ${rerun(id)}`;
  // C30G-D1 (AC-108): a bound Result that cannot close is named read-only, with the repair that works, before the close block ever plans (nothing is written).
  const resultCloseBlocked = (current, id) => {
    const authority = current.continuity?.authority;
    const cause = diagnoseResultCloseBinding(root, authority?.result, authority?.prd?.path, authority?.spec?.path);
    return cause === null ? null : stopResult("result-close-block", "ONESHOT-RESULT-CLOSE-BLOCKED", cause.text, `nothing was written. ${cause.repair} Then rerun the identical command: ${rerun(id)}`);
  };
  const cleanTreeRoute = (args) => cleanTreeRouteOf({ runner, root, stateWriter: STATE_WRITER, ...args });
  // The calibrated handover file (project/pipeline.json `handover`), the same resolution the coordinator's quality readback uses.
  const handoverPath = (() => {
    try { const configured = JSON.parse(readFileSync(resolve(root, "project/pipeline.json"), "utf8")).handover; return typeof configured === "string" && /^[A-Za-z0-9._][A-Za-z0-9._/-]*$/u.test(configured) && !configured.split("/").includes("..") ? configured : "docs/state.md"; } catch { return "docs/state.md"; }
  })();
  if (featureId !== undefined && !FEATURE.test(featureId)) fail("FINISH-FEATURE", "A valid active feature is required.");
  if (featureId === undefined && resumeLifecycleId === null) return stopResult("preflight", "ONESHOT-NO-ACTIVE-FEATURE", "Pipeline State has no active feature, so there is nothing to close.", `if a close was started, rerun with the lifecycle id it printed: ${rerunBase} --resume-lifecycle-id <id>`);
  // C72 W2-CL (B29): a draft ADR the PO chose an option for (a prospective chat selection exists) that is still a draft is a decision nobody recorded: the first call of a close refuses it before anything is written.
  if (featureId !== undefined && resumeLifecycleId === null) {
    const unmaterialized = adrMaterializationStop({ root, pendingFn: deps.pendingChosenAdrFn ?? pendingChosenAdrMaterialization, rerun: rerun(null) }); // C72 W3-CL2 (B29): the approved design's own chosen ADR targets
    if (unmaterialized !== null) return stopResult("adr-drafts", unmaterialized.code, unmaterialized.reason, unmaterialized.repair);
    const chosenDrafts = chosenUnmaterializedAdrDrafts(root);
    if (chosenDrafts.length > 0) return stopResult("adr-drafts", "ONESHOT-ADR-CHOSEN-NOT-MATERIALIZED", `${chosenDrafts.length === 1 ? "An ADR draft" : `${chosenDrafts.length} ADR drafts`} the PO chose an option for ${chosenDrafts.length === 1 ? "is" : "are"} still ${chosenDrafts.length === 1 ? "a draft" : "drafts"}: ${chosenDrafts.map((entry) => entry.path).join(", ")}.`, `nothing was written; materialize the chosen decisions (the approved design package carries them: run node ${STATE_WRITER} materialize-architecture, then the design approval flow if the draft is not bound yet) or discard a draft that was dropped with create-adr.mjs --discard --reason, then rerun the identical command: ${rerun(null)}`);
  }
  let cachedCommon;
  const common = () => { if (cachedCommon !== undefined) return cachedCommon; const value = rawGit(["rev-parse", "--git-common-dir"]); cachedCommon = value === null ? null : resolve(root, value); return cachedCommon; };
  const failedText = (out) => String(out?.stderr ?? "").trim() || String(out?.stdout ?? "").trim() || "no output";
  const packetOfAuditRequest = (path) => packetOfAuditRequestIn(root, common, path);
  const pushEvidenceStep = (closedId) => pushEvidenceStepOf({ root, criticPacketId, closedId, packetOfAuditRequest, verifyProducer: VERIFY_PRODUCER });
  let id = resumeLifecycleId;
  const auditRequestPath = featureId === undefined ? null : `${evidenceDir}/audit-request.json`;
  const closeRequestPath = featureId === undefined ? null : `${evidenceDir}/close-request.json`;
  const verifyPath = featureId === undefined ? null : `${evidenceDir}/verify-candidate.json`;
  let miniLowRiskSkip = false, miniCriticWaived = false, miniCriticWaiver = null;
  if (featureId !== undefined) {
    if (waiveMiniCritic === true && state?.planSubmission?.profile !== "mini") fail("FINISH-MINI-WAIVER-PROFILE", '--waive-mini-critic is only allowed for active features under profile "mini".');
    let criticVerifyLifecycle = null;
    const packageManifest = `specs/${featureId}/lifecycle.json`;
    const fixCode = fixCodeInsteadLine({ stateWriter: STATE_WRITER, root, manifest: packageManifest }); // C73 S5c: the one route back to implementing, named by the stops that happen before the acceptance
    const packageAt = () => { let value = null; try { value = JSON.parse(readFileSync(resolve(root, packageManifest), "utf8")); } catch { return { state: null, moved: false }; } const head = rawGit(["rev-parse", "HEAD"]); return { state: value?.state ?? null, moved: typeof value?.candidate?.commit === "string" && head !== null && head !== value.candidate.commit }; };
    // C28 (PO decision 2026-11-11) and C30J-J7 (analysis C6, SM-4): the package record must not keep saying `verifying` or `completed` while State proves a correction round (a retirement of the reason declined-acceptance, no Result bound).
    // The planner admits `implementing` for exactly that feature (`correctionRoundFeatureId`, proven from State by the writer, which stays the authority); the second move to `verifying` rebinds the candidate as always.
    // Idempotent: a record already past this step (implementing, draft, ...) is left alone, so every run that finds the round may call it. Throws the typed refusal; the callers decide whether it blocks.
    const packageBackToCorrection = () => {
      let packageState = null;
      try { const value = JSON.parse(readFileSync(resolve(root, packageManifest), "utf8")).state; packageState = typeof value === "string" ? value : null; } catch { packageState = null; }
      if (packageState !== "verifying" && packageState !== "completed") return null;
      stages.push("package-correction-round");
      const plan = command(runner, process.execPath, [STATE_WRITER, "feature-package-plan", "--root", root, "--manifest", packageManifest, "--next-state", "implementing"], "ONESHOT-PACKAGE-PLAN");
      if (typeof plan.planSha256 !== "string") fail("ONESHOT-PACKAGE-PLAN", "The package plan for the correction round returned no plan digest.");
      command(runner, process.execPath, [STATE_WRITER, "feature-package-apply", "--root", root, "--manifest", packageManifest, "--next-state", "implementing", "--plan-sha256", plan.planSha256], "ONESHOT-PACKAGE-APPLY");
      return { manifest: packageManifest, from: packageState, to: "implementing" };
    };
    const coordinatorStillBeforePrepared = () => {
      try { return new Set(["active", "checkpointed"]).has(command(runner, process.execPath, [COORDINATOR, "inspect", "--root", root, "--lifecycle", resumeLifecycleId], "ONESHOT-INSPECT")?.coordinator?.phase); } catch { return false; }
    };
    // C23 (Codex greenfield F25): in a project with a session-authority catalogue the Result entries run only on the owner route, which needs a Close lifecycle at
    // checkpointed, so the one-shot opens that lifecycle itself and drives the entries through the route. A rerun finds the open lifecycle again, also one an agent started by hand.
    const coordinatorOf = (lifecycle) => { try { return command(runner, process.execPath, [COORDINATOR, "inspect", "--root", root, "--lifecycle", lifecycle], "ONESHOT-INSPECT"); } catch { return null; } };
    const ownerRouteRequired = (() => { try { return existsSync(join(common(), "agent-pipeline", "session-authority", "catalogue.json")); } catch { return false; } })();
    // C30I-S7 (AC-110): a PO-run `session-authority-repair.mjs move-aside` retains the whole registry, catalogue included, under session-authority-abandoned (the directory name ends in
    // `-repair-move-aside`) and leaves an open Close lifecycle behind. `ownerRouteRequired` is then false, and that is right for the ROUTE (the owner route refuses COR-NO-CATALOGUE; the State entries run
    // directly), but the RESUME of the lifecycle the owner-route close opened must not turn into a direct close of a different kind: it is adopted and requalified exactly as before the move-aside.
    // The signal is the retained aside, so a repository that never had an owner-route close (no such directory) keeps its direct behaviour unchanged.
    const ownerRouteMovedAside = !ownerRouteRequired && (() => { try { return readdirSync(join(common(), "agent-pipeline", "session-authority-abandoned")).some((name) => name.endsWith("-repair-move-aside")); } catch { return false; } })();
    const ownerRouteResume = ownerRouteRequired || ownerRouteMovedAside;
    const onlyOpenLifecycle = () => {
      let names;
      try { names = readdirSync(join(common(), "agent-pipeline", "publication-close")); } catch { return null; }
      const open = names.filter((name) => /^[A-Za-z0-9._-]{1,100}$/u.test(name)).filter((name) => {
        const seen = coordinatorOf(name);
        return seen?.identity?.featureId === featureId && new Set(["active", "checkpointed"]).has(seen?.coordinator?.phase);
      });
      return open.length === 1 ? open[0] : null;
    };
    if (ownerRouteResume && resumeLifecycleId === null) resumeLifecycleId = onlyOpenLifecycle();
    const ensureOwnerLifecycle = () => {
      const lifecycle = resumeLifecycleId ?? `${featureId}-close`;
      const flags = ["--root", root, "--lifecycle", lifecycle, "--actor", actor];
      const runAction = (planned, code) => command(runner, planned?.nextAction?.executable, planned?.nextAction?.argv, code);
      const seen = coordinatorOf(lifecycle);
      if (seen === null) runAction(command(runner, process.execPath, [COORDINATOR, "plan-start", ...flags, "--close-intent", "durable-stop"], "ONESHOT-OWNER-START-PLAN"), "ONESHOT-OWNER-START-APPLY");
      if (seen === null || seen.coordinator?.phase === "active") runAction(command(runner, process.execPath, [COORDINATOR, "plan-transition", ...flags, "--phase", "checkpointed"], "ONESHOT-OWNER-CHECKPOINT-PLAN"), "ONESHOT-OWNER-CHECKPOINT-APPLY");
      resumeLifecycleId = lifecycle;
      return lifecycle;
    };
    // The first pass stopped before it wrote the requests a resume reads (an agent's hand-started lifecycle has none either): the evidence stages still have to run.
    const firstPassUnfinished = () => !existsSync(resolve(root, auditRequestPath)) || (state.continuity !== null && typeof state.continuity === "object" && !existsSync(resolve(root, closeRequestPath)));
    const requalify = resumeLifecycleId !== null && (packageAt().moved || (ownerRouteResume && firstPassUnfinished())) && coordinatorStillBeforePrepared();
    const again = requalify ? resumeLifecycleId : null;
    const resolveWaiverOrMissing = () => { const r = resolveOneShotMissingPacket({ root, state, featureId, runner, rerunBase, again, waiveMiniCritic, deps, stopResult }); if (r.stop !== null) return r.stop; ({ miniLowRiskSkip, miniCriticWaived, miniCriticWaiver } = r); return null; };
    if (resumeLifecycleId === null || requalify) {
      // C30J-J7 (analysis C6, SM-4; E2-16: a rerun did not retry the decline's move): when State proves a correction round (no Result bound, a declined-acceptance retirement on record) a package record still saying `verifying` or
      // `completed` is moved back FIRST, before any other stop of this run can leave the lag standing. The move writes the package manifest, so the call is entered once more (the one re-entry, like the Result bootstrap's)
      // and every stop of it says so: its "nothing was written" counts from the move on. A refused move stops here with the typed refusal and the hand route; the rerun retries it.
      if (deps.packageMovedBack === undefined && humanDecline === null && state.continuity !== null && typeof state.continuity === "object" && !state.continuity.authority?.result
        && Array.isArray(state.continuity.resultRetirements) && state.continuity.resultRetirements.some((entry) => entry?.reason === "declined-acceptance")) {
        let moved = null;
        try { moved = packageBackToCorrection(); } catch (error) {
          return stopResult("package-correction-round", error.refusalCode ?? error.code, `The package record of ${featureId} still says verifying or completed although State proves a correction round (the acceptance was declined and the Result retired), and its move back to implementing was refused: ${error.refusalMessage ?? error.message}`,
            `nothing was written; ${repairFor(error, again)}. To read the typed refusal run: node ${STATE_WRITER} feature-package-plan --root ${root} --manifest ${packageManifest} --next-state implementing (the feature-package-apply it names finishes the move by hand)`);
        }
        if (moved !== null) {
          const note = `This call first moved the package record ${moved.manifest} from ${moved.from} back to implementing, because State proves a correction round; that change is written but not committed yet (the owned commit this close names commits it), and every "nothing was written" below counts from that move on.`;
          const entered = oneShotClose({ rootDir: root, by: actor, architectureImpact, criticPacketId, resumeLifecycleId, humanAcceptance, humanDecline, openChecks, sbomOverrideProof, acceptanceProof, startedNote, poTestNote, waiveMiniCritic, autoCommit, pushDestination, pushRemote }, { ...deps, packageMovedBack: moved });
          if (entered.status === "stopped") return Object.freeze({ ...entered, stop: Object.freeze({ ...entered.stop, repair: `${note} ${entered.stop.repair}` }), packageBack: moved });
          return Object.freeze({ ...entered, ...(Array.isArray(entered.stages) ? { stages: ["package-correction-round", ...entered.stages] } : {}), packageBack: entered.packageBack ?? moved });
        }
      }
      let accepted = null;
      let packet = criticPacketId;
      if (packet === null && requalify) packet = packetOfAuditRequest(auditRequestPath);
      if (waiveMiniCritic === true) { const stop = resolveWaiverOrMissing(); if (stop !== null) return stop; }
      else if (packet === null) {
        let found = [];
        try { const dir = common(); found = filterCriticPacketsForActiveFeature({ commonDir: dir, packetIds: (deps.listCriticPackets ?? ((c) => readdirSync(join(c, "agent-pipeline", "critic-packets"))))(dir).filter((name) => HEX32.test(name)).sort(), featureId, state }); } catch { found = []; }
        if (found.length === 1) packet = found[0];
        else if (found.length === 0) { const stop = resolveWaiverOrMissing(); if (stop !== null) return stop; }
        else if ((packet = resolveLatestPassingLineagePacket({ root, commonDir: common(), featureId, packetIds: found })) === null) {
          return stopResult("critic-packet", "ONESHOT-CRITIC-PACKET-MISSING", `Several Critic packets exist (${found.join(", ")}); the close will not guess which one reviewed this candidate.`,
            `pass the final passing Critic round's packet id from the list above (or finish the Critic review if none passed yet), then run: ${rerunBase}${again === null ? "" : ` --resume-lifecycle-id ${again}`} --critic-packet-id <packet-id>`);
        }
      }
      packetForRerun = packet;
      const early = earlyCloseStop({ root, planFn: deps.securityPlanFn ?? securityCapabilityPlanFacts, headTree: rawGit(["rev-parse", "HEAD^{tree}"]), rerun: rerun(again) }); // C72 W3-CL2 (B23): a missing required capability and a pending triage are named before anything is written
      if (early !== null) return stopResult(early.stage, early.code, early.reason, early.code === "ONESHOT-SECURITY-TRIAGE-PENDING" ? `${early.repair}\n${fixCode}` : early.repair, early.extra); // C73 S5c: the pending-triage stop names the route back to implementing in every place it stops
      const readmeGate = readmeSkeletonCloseGate({ root, state, rerun: rerun(again) });
      if (readmeGate !== null) return stopResult(readmeGate.stage, readmeGate.code, readmeGate.reason, readmeGate.repair);
      const earlyChecksStop = earlyOpenChecksAndBrowserStop({ root, featureId, runner, openChecks, browserOpenFn: () => browserOpenOptions(root, featureId, by, deps), rerunText: `${rerun(again)}${Array.isArray(openChecks) && validateOneShotOpenChecks(openChecks).ok ? openChecks.map((c) => ` --open-check ${JSON.stringify(c)}`).join("") : ""}`, alreadyHasAcceptance: humanDecline !== null || humanAcceptance !== null || acceptanceProof !== null || readAcceptanceRecord(root, featureId) !== null });
      if (earlyChecksStop !== null) return stopResult(earlyChecksStop.stage, earlyChecksStop.code, earlyChecksStop.reason, earlyChecksStop.repair);
      // C28c (PO decision 2026-11-11): the SBOM is a standard part of the close. An existing record is checked, otherwise one is generated from the tracked lockfiles. A finding of any blocking state
      // (stale, invalid, partial, unsupported) stops the close HERE, before the acceptance question or any write, so nothing half-closed is left; only a human's literal override, recorded in the record, lets it pass.
      // Nothing is written yet: the files are written after the candidate Verify, with the other close evidence, from this same result.
      const tracked = runner("git", ["ls-files", "-z"]);
      if (tracked?.status !== 0) return stopResult("sbom", "ONESHOT-SBOM-TRACKED-FILES", failedText(tracked), `rerun the identical command: ${rerun(again)}`);
      const readText = (path) => { try { return readFileSync(resolve(root, path), "utf8"); } catch { return null; } };
      const sbomInput = { featureId, evidenceDir, tracked: String(tracked.stdout ?? "").split("\0").filter((path) => path !== ""), read: readText, existing: readText(`${evidenceDir}/sbom/record.json`), actor };
      let sbom = preserveReusedSbomFiles(root, evidenceDir, closeSbom(sbomInput));
      if (sbom.status === "blocked") {
        const helps = [...new Set(sbom.blocks.map((block) => sbomFindingHelp(block)))];
        const blockedText = sbom.blocks.map((block) => `${block.state} ${block.path}: ${block.reason}`).join("; ");
        // The PO's signature, never a sentence, accepts the gap. The request names the feature, every finding and HEAD, so a changed finding or a moved HEAD needs a new request and a new signature.
        const head = rawGit(["rev-parse", "HEAD"]); const headTree = rawGit(["rev-parse", "HEAD^{tree}"]);
        const request = head === null || headTree === null ? null : createSbomOverrideRequest({ featureId, blocked: sbom.blocks, candidate: { commit: head, tree: headTree } });
        if (request === null) return stopResult("sbom", sbom.blocks[0].code, blockedText, `${helps.join(" ")} The commit (HEAD) could not be read, so a signed override cannot be prepared: repair the repository, then rerun the identical command: ${rerun(again)}`);
        const requestPath = `scratch/sbom-override-request-${request.intentSha256.slice(0, 16)}.json`; const proofPath = requestPath.replace("request", "proof");
        const poCommand = poSignBlock("PO signs the SBOM override", root, requestPath);
        const sbomPurpose = signatureHandoverPurpose({ kind: "sbom-override", language: state.continuity?.runtime?.humanFacingLanguage });
        const sbomWait = closeSignatureWait(root, proofPath, poCommand);
        const sbomStopExtra = { sbomOverrideRequest: requestPath, poCommand, signaturePurpose: sbomPurpose, awaitSignature: sbomWait };
        const signText = `The PO can accept the gap by signature, in their own terminal (never the agent): first state signaturePurpose to the PO, then hand the PO awaitSignature.poNow (containing the copy-safe sign-intent block in poCommand, never re-typed or joined into one line -- it signs the request ${requestPath}, shows the findings and writes the proof to ${proofPath}). ${proofWaitOrder(root)} Once ${proofPath} is present rerun the identical command with the proof added: ${rerun(again)} --sbom-override-proof ${proofPath}. Do not commit or change the tree in between: the signature names the current commit.`;
        if (sbomOverrideProof === null) {
          mkdirSync(resolve(root, "scratch"), { recursive: true }); writeFileSync(resolve(root, requestPath), `${JSON.stringify(request, null, 2)}\n`);
          return stopResult("sbom", sbom.blocks[0].code, blockedText, `${helps.join(" ")} ${signText}`, sbomStopExtra);
        }
        if (sbomOverrideProof !== proofPath) return stopResult("sbom", "SBOM-OVERRIDE-PROOF-STALE", `the proof ${sbomOverrideProof} does not belong to the current findings and commit (${blockedText})`, `${signText}`, sbomStopExtra);
        let proof = null;
        try { proof = JSON.parse(readFileSync(resolve(root, proofPath), "utf8")); } catch { return stopResult("sbom", SBOM_OVERRIDE_CODES.unreadable, `the proof file ${proofPath} could not be read as JSON`, `${signText}`, sbomStopExtra); }
        const policy = readCriticalHumanProofPolicy(root);
        const trustAnchors = policy?.ok === true ? (policy.trustAnchors ?? (policy.trustAnchor ? [policy.trustAnchor] : [])) : [];
        const verified = verifySbomOverrideProof({ featureId, blocked: sbom.blocks, candidate: { commit: head, tree: headTree }, proof, trustAnchors });
        if (verified.verified !== true) return stopResult("sbom", verified.code, `the signed override was refused (${verified.code}): ${blockedText}`, `${verified.code === SBOM_OVERRIDE_CODES.noAnchor || verified.code === SBOM_OVERRIDE_CODES.untrusted ? "the project's trust anchors (project/critical-human-proof.json) do not name the signing key; " : ""}${signText}`, sbomStopExtra);
        sbom = closeSbom({ ...sbomInput, override: `The PO accepted the findings listed here by signature (key ${verified.authority.keyReference}).`, authority: verified.authority });
        if (sbom.status === "ready") sbom.files.push({ path: `${evidenceDir}/sbom/override-request.json`, text: `${JSON.stringify(verified.request, null, 2)}\n` }, { path: `${evidenceDir}/sbom/override-proof.json`, text: `${JSON.stringify(proof, null, 2)}\n` });
        else return stopResult("sbom", sbom.blocks[0].code, sbom.blocks.map((block) => `${block.state} ${block.path}: ${block.reason}`).join("; "), `${helps.join(" ")} Then rerun the identical command: ${rerun(again)}`);
      }
      // C24 (Claude greenfield): a round that did not pass used to surface only inside Verify, after the Result bootstrap, with no way out named, and a run took a PO's word in chat for an acceptance.
      let standing = null;
      if (!miniLowRiskSkip) { try { standing = command(runner, process.execPath, [COORDINATOR, "critic-standing", "--root", root, "--packet", packet], "ONESHOT-CRITIC-STANDING"); } catch { standing = null; } }
      // C34-G1 (Codex greenfield): the acceptance lives in the private approval store (pipeline-state.mjs approve-residual-acceptance), verified like Verify reads it, never a state field.
      if (standing?.status === "failed" && !(deps.residualAcceptedFn ?? residualAcceptanceVerifiedForPacket)({ gitCommonDir: common(), projectDir: root, criticPacketId: packet })) {
        const storedResidual = loadResidualAcceptanceDepsForPacket({ gitCommonDir: common(), projectDir: root, criticPacketId: packet }) !== null;
        const signed = ` Under a signature gate, that step needs --proof-request/--proof-authority/--proof; run node ${STATE_WRITER} render-signing-request --root ${root} --kind residual-acceptance --critic-packet ${packet}${standing.majors > 0 ? " --reason-class uncorrectable-past-authorship" : ""} to print the copy-safe signing command (authorize-critical --kind accept-residual-critic-findings), proof-wait action, and mirror-bound approve-residual-acceptance recordCommand.`;
        const acceptance = standing.earlierOpen?.some((finding) => finding?.state === UNREVIEWED_ENTRY_STATE) ? `This round left entries unreviewed, and a PO acceptance never covers unreviewed code: ${String(standing.earlierRepair).replaceAll("pipeline-state.mjs", STATE_WRITER)}` // C66 TF1B: no acceptance is offered for unreviewed code (the earlier-open check below stops the close either way)
          : standing.blockers > 0 ? "A blocker can never be accepted."
          : standing.majors > 0 ? `A major can be accepted only when no commit can correct it (the PO's own attended step: node ${STATE_WRITER} approve-residual-acceptance --by <name> --critic-packet ${packet} --reason-class uncorrectable-past-authorship); a major that a commit can correct has to be corrected.${signed}`
            : `Only minor findings are open, so the PO may instead accept them in the PO's own attended step: node ${STATE_WRITER} approve-residual-acceptance --by <name> --critic-packet ${packet}.${signed}`;
        const statusClause = storedResidual
          ? "and the recorded PO residual acceptance no longer verifies (most often its --expires-at window has passed, or it does not match the open findings)"
          : "and no PO residual acceptance is on record";
        return stopResult("critic-standing", "ONESHOT-CRITIC-NOT-PASSED", `The Critic round ${packet} did not pass (${standing.blockers} blocker, ${standing.majors} major, ${standing.minors} minor) ${statusClause}, so this candidate cannot close. A statement in chat is not an acceptance.`,
          `nothing was written; correct the findings through a dispatch, run a Critic delta round on the new candidate, then run: ${rerunBase}${again === null ? "" : ` --resume-lifecycle-id ${again}`} --critic-packet-id <new-packet-id>. ${acceptance}`);
      }
      const residualAccepted = standing?.status === "passed" && Number(standing?.minors) > 0 && (deps.residualAcceptedFn ?? residualAcceptanceVerifiedForPacket)({ gitCommonDir: common(), projectDir: root, criticPacketId: packet });
      const minorStop = standing?.status === "passed" && Number(standing?.minors) > 0 ? criticMinorsClearingStop({ profile: state.planSubmission?.profile ?? null, packet, standing, residualAccepted, stateWriter: STATE_WRITER, root, rerunCommand: rerun(again) }) : null;
      if (minorStop !== null) return stopResult(minorStop.stage, minorStop.code, minorStop.reason, minorStop.repair);
      // C29 (Claude greenfield run 3, L1): an earlier blocker/major was marked fixed by a round that changed only the Spec text, evidence or administration, or is still carried open.
      // The same holds after a failed round the PO accepted for its own findings: an earlier finding it carried open is not part of that acceptance.
      const earlierOpen = standing?.status === "earlier-findings-open" ? standing.open : standing?.status === "failed" ? standing.earlierOpen : null;
      if (Array.isArray(earlierOpen) && earlierOpen.length > 0) {
        const named = earlierOpen.map((finding) => finding.state === UNREVIEWED_ENTRY_STATE ? describeLapsedFinding(finding) : `${finding.severity} ${finding.findingId}${finding.originPacketId ? ` (raised in Critic round ${finding.originPacketId})` : ""}${finding.state === "still-open" ? ", still open" : ", marked fixed by a round that changed only the Spec text, evidence or administration"}`).join("; ");
        return stopResult("critic-standing", "ONESHOT-CRITIC-EARLIER-FINDINGS-OPEN", `The bound Critic round ${packet} stands, but ${earlierOpen.length} blocker/major finding(s) of an earlier round were never corrected in a reviewed round: ${named}. A statement in chat is not an acceptance.`,
          `nothing was written; ${String(standing.repair ?? standing.earlierRepair ?? "correct the named findings through a dispatch and run a Critic delta round over the change").replaceAll("pipeline-state.mjs", STATE_WRITER)}; then run: ${rerunBase}${again === null ? "" : ` --resume-lifecycle-id ${again}`} --critic-packet-id <the new round's packet id, or ${packet} after a PO acceptance>.`);
      }
      if (!miniLowRiskSkip) {
        const headForRange = rawGit(["rev-parse", "HEAD"]);
        const namedForRange = openChecks === null ? "" : openChecks.map((check) => ` --open-check ${JSON.stringify(check)}`).join("");
        const rangeGap = /^[a-f0-9]{40}$/u.test(headForRange ?? "") ? criticCourseRangeGap({ root, featureId, candidateHead: headForRange, deps, rerunCmd: `${rerun(again)}${namedForRange}`, resolvePriorClosedLowerBoundFn: resolvePriorClosedLowerBound, stateWriter: STATE_WRITER, prepareDispatch: PREPARE_DISPATCH, specPath: state?.planSubmission?.specPath ?? `specs/${featureId}/spec.md` }) : null;
        if (rangeGap !== null) return stopResult("critic-range", "ONESHOT-CRITIC-RANGE-GAP", rangeGap.reason, rangeGap.repair, { criticRangeGap: rangeGap.detail });
      }
      if (humanDecline === null && typeof featureId === "string" && !existsSync(resolve(root, packageManifest)) && state.planApproved === true) {
        if (runner(process.execPath, [REGISTER_PACKAGE, "--root", root])?.status === 0) stages.push("auto-register-package");
      }
      // C21B: a Continuity feature without a bound Result cannot pass the Result close block below; stop BEFORE Verify, so no partial close evidence has to be cleaned up by hand.
      if (state.continuity !== null && typeof state.continuity === "object" && state.continuity.queueHead?.nextAction !== "close" && !state.continuity.authority?.result) {
        // C30D-G1 (AC-108, first Antigravity greenfield run): every step of the bootstrap is agent authority, so the close runs them itself instead of printing them: plan, apply, the agent-run package reconcile,
        // the Pipeline-owned commit. Only a plan or completion that needs the PO's signature stops. The commit moves HEAD, so the close is entered ONCE more: State and every value derived from HEAD (the
        // addenda, the acceptance, the Verify evidence, the Critic binding) are then read after the commit, never before. `deps.resultBootstrapped` is that one re-entry; a second bootstrap is a typed stop.
        const commitOwned = join(dirname(STATE_WRITER), "commit-pipeline-owned.mjs");
        let lifecycle = null;
        if (deps.resultBootstrapped === undefined && ownerRouteRequired) {
          try { lifecycle = ensureOwnerLifecycle(); } catch (error) { return stopResult("result-bootstrap", error.refusalCode ?? error.code, error.message, repairFor(error, again)); }
        }
        const route = lifecycle === null ? null : [OWNER_ROUTE, "run", "--root", root, "--lifecycle", lifecycle, "--"];
        const routeText = route === null ? "" : `node ${OWNER_ROUTE} run --root ${root} --lifecycle ${lifecycle} --`;
        const commitCommand = `node ${commitOwned} --root ${root} --agent`;
        const manualChain = route === null
          ? `in the project root ${root} (the first command takes no flags and reads the working directory): (1) node ${STATE_WRITER} continuity-result-bootstrap-plan; (2) run the applyAction it returns; (3) when its completion prints a reconcileCommand, run it, and a plan that needs the PO also prints the signatureCommand for the PO; (4) ${commitCommand}; (5) ${rerun(null)}`
          : `in the project root ${root}: (1) ${routeText} continuity-result-bootstrap-plan; (2) run the applyAction it returns on the same route, that is ${routeText} followed by its argv from the second element on; (3) when its completion prints a reconcileCommand, run it, and a plan that needs the PO also prints the signatureCommand for the PO; (4) ${commitCommand}; (5) ${rerun(lifecycle)}`;
        const notBound = (cause) => stopResult("result-bootstrap", "ONESHOT-RESULT-NOT-BOUND", `Continuity authority.result is null, so this feature has no bound Implementation Result.${route === null ? "" : ` This project has a session-authority catalogue, so the State entries run on the owner route; the Close lifecycle ${lifecycle} it needs is open.`} ${cause}; nothing ${route === null ? "was" : "in the work tree was"} written.`, manualChain);
        if (deps.resultBootstrapped !== undefined) {
          return stopResult("result-bootstrap", "ONESHOT-RESULT-BOOTSTRAP-LOOP", "The Result bootstrap ran and was committed, but Continuity authority.result is still null, so the close stops instead of running the bootstrap a second time.", `look at the State after that commit (git log, git status) and repair what keeps the Result unbound; then rerun the identical command: ${rerun(again)}`);
        }
        // A decline belongs to a candidate the human was asked about, which needs a bound Result; binding and committing one only to retire it again is not what the human declined.
        if (humanDecline !== null) return notBound("A decline was given, and the close does not bind a Result only to retire it again (bind the Result first, then ask the question)");
        const commandText = (value) => (typeof value?.command === "string" ? value.command : [value?.executable, ...(Array.isArray(value?.argv) ? value.argv : [])].filter((part) => typeof part === "string").join(" "));
        const needsPo = (value) => Boolean(value?.signatureCommand) || Boolean(value?.signatureUnavailable) || [value?.applyAction, value?.reconcileCommand].some((action) => Array.isArray(action?.requiredInputs) && action.requiredInputs.length > 0);
        const signatureLine = (value) => (value?.signatureCommand ? commandText(value.signatureCommand) : `(no signing command could be rendered: ${String(value?.signatureUnavailable ?? "the printed action needs proof inputs").slice(0, 200)})`);
        const refusalText = (error) => String(error.refusalMessage ? `${error.refusalCode}: ${error.refusalMessage}` : error.message).slice(0, 300);
        let plan = null;
        try { plan = command(runner, process.execPath, route === null ? [STATE_WRITER, "continuity-result-bootstrap-plan"] : [...route, "continuity-result-bootstrap-plan"], "ONESHOT-RESULT-BOOTSTRAP-PLAN"); }
        catch (error) { return notBound(`The Result bootstrap plan was refused (${refusalText(error)})`); }
        // The plan of a null Result prints only its applyAction (the signature need appears in the apply's completion, below); a plan that does name one is never applied.
        if (needsPo(plan)) {
          return stopResult("result-bootstrap", "ONESHOT-RESULT-BOOTSTRAP-NEEDS-PO", "The Result bootstrap plan needs the PO's signature, which the close never takes; nothing was written (no apply, no commit).",
            `first state signaturePurpose to the PO, then hand the PO exactly this one line for their own terminal: ${signatureLine(plan)}; after the PO reports back, ${manualChain}`, plan?.signatureCommand ? { signatureCommand: plan.signatureCommand, signaturePurpose: signatureHandoverPurpose({ kind: "feature-package-reconcile", language: state.continuity?.runtime?.humanFacingLanguage }) } : {});
        }
        if (plan?.schema !== "pipeline.continuity-result-bootstrap-plan.v1" || typeof plan.applyAction?.executable !== "string" || !Array.isArray(plan.applyAction.argv)) return notBound("The Result bootstrap plan returned no apply action the close can run");
        stages.push("result-bootstrap");
        let applied = null;
        try { applied = command(runner, route === null ? plan.applyAction.executable : process.execPath, route === null ? plan.applyAction.argv : [...route, ...plan.applyAction.argv.slice(1)], "ONESHOT-RESULT-BOOTSTRAP-APPLY"); }
        catch (error) { return stopResult("result-bootstrap", error.refusalCode ?? error.code, `The Result bootstrap apply was refused (${refusalText(error)}); nothing was committed. A refused apply reports zero mutation; git status shows what it left.`, repairFor(error, lifecycle ?? again)); }
        const completion = applied?.completion ?? null;
        if (needsPo(completion)) {
          return stopResult("result-bootstrap", "ONESHOT-RESULT-BOOTSTRAP-NEEDS-PO", "The Result bootstrap was applied (the State and the Result are written, not committed), but its package reconcile needs the PO's signature, which the close never takes.",
            `first state signaturePurpose to the PO, then hand the PO exactly this one line for their own terminal: ${signatureLine(completion)}; after the PO reports back run the reconcileCommand the apply printed${completion?.reconcileCommand ? ` (${commandText(completion.reconcileCommand)})` : ""}, then ${commitCommand}, then ${rerun(lifecycle ?? again)}. Do not commit or change the tree between the signature and the reconcile: the signature names the current commit.`, completion?.signatureCommand ? { signatureCommand: completion.signatureCommand, signaturePurpose: signatureHandoverPurpose({ kind: "feature-package-reconcile", language: state.continuity?.runtime?.humanFacingLanguage }) } : {});
        }
        const reconcile = completion?.reconcileCommand ?? null;
        if (reconcile !== null) {
          stages.push("result-reconcile");
          try { command(runner, reconcile.executable, reconcile.argv, "ONESHOT-RESULT-BOOTSTRAP-RECONCILE"); }
          catch (error) { return stopResult("result-bootstrap", error.refusalCode ?? error.code, `The Result bootstrap was applied (the State and the Result are written, not committed), but its package reconcile was refused (${refusalText(error)}).`, `repair the refusal, run ${commandText(reconcile)} again, then ${commitCommand}, then ${rerun(lifecycle ?? again)}`); }
        }
        stages.push("result-commit");
        const { committed, receipt } = commitWithRebind({ runner, root, commitOwned, reconcile, stages, planArgv: route === null ? [STATE_WRITER, "continuity-result-bootstrap-plan"] : [...route, "continuity-result-bootstrap-plan"] }); // C72 W3-CL2 (C64c): a stale reconcile digest is rebound once (read-only re-plan, fresh command) before the commit is offered by hand
        if (committed?.status !== 0 || (receipt?.status !== "committed" && receipt?.status !== "nothing-to-commit")) {
          return stopResult("result-bootstrap", "ONESHOT-RESULT-BOOTSTRAP-COMMIT", `commit-pipeline-owned refused (${receipt?.code ? `${receipt.code}: ${String(receipt.reason ?? "").slice(0, 300)}` : failedText(committed)}), so the applied Result bootstrap is written but not committed.`,
            `${typeof receipt?.repair === "string" && receipt.repair !== "" ? `the refusal carries its own repair, follow it: ${receipt.repair}; then` : "repair what the refusal names, then"} run ${commitCommand}, then ${rerun(lifecycle ?? again)}`);
        }
        const info = Object.freeze({ commit: typeof receipt.commit === "string" ? receipt.commit : null, paths: Object.freeze(Array.isArray(receipt.owned) ? receipt.owned.filter((path) => typeof path === "string") : []), reconciled: reconcile !== null });
        const note = `This call first ran the Result bootstrap and committed it${info.commit === null ? " (nothing was left to commit)" : ` as ${info.commit}`}${info.paths.length === 0 ? "" : ` (${info.paths.join(", ")})`}; every "nothing was written" below counts from that commit on, and the rerun command below does not run the bootstrap again.${humanAcceptance === null ? "" : " The answer given with --human-acceptance was not carried over: it was given before this candidate existed, so the question is asked again for the candidate it names."}${acceptanceProof === null ? "" : " The proof given with --acceptance-proof was not carried over: it names the commit before this one, so the signature is asked for again for the candidate the new request names."}`;
        // The one re-entry: everything the close derived from the old State and HEAD is read again from the committed result.
        // A signed SBOM override names the HEAD it was signed at (its request is derived from the candidate), so the commit above made it stale: it is not carried into the re-entry, which then asks for a new signature.
        const entered = oneShotClose({ rootDir: root, by: actor, architectureImpact, criticPacketId: packet, resumeLifecycleId, humanAcceptance: null, humanDecline: null, openChecks, sbomOverrideProof: null, acceptanceProof: null, startedNote, poTestNote, waiveMiniCritic, autoCommit, pushDestination, pushRemote }, { ...deps, resultBootstrapped: info });
        if (entered.status === "stopped") return Object.freeze({ ...entered, stop: Object.freeze({ ...entered.stop, repair: `${note} ${entered.stop.repair}` }), resultBootstrap: info });
        return Object.freeze({ ...entered, ...(Array.isArray(entered.stages) ? { stages: ["result-bootstrap", ...entered.stages] } : {}), resultBootstrap: info });
      }
      // C30G-D1: the same cause is named here, before Verify and the package moves, so a Result that changed after it was bound costs no partial close evidence.
      if (state.continuity !== null && typeof state.continuity === "object" && state.continuity.queueHead?.nextAction !== "close" && state.continuity.authority?.result) {
        const blocked = resultCloseBlocked(state, again);
        if (blocked !== null) return blocked;
      }
      // C21C: the missing PO acknowledgement of a caller-authored Critic used to surface only inside the close, after Verify and the package move. Its signature needs
      // a clean tree, so the close's evidence had to be committed and the bound candidate went stale. Named here, it stops before anything was written.
      let acknowledgementGap = null;
      if (!miniLowRiskSkip) { try { const independence = command(runner, process.execPath, [COORDINATOR, "critic-independence", "--root", root, "--packet", packet], "ONESHOT-CRITIC-INDEPENDENCE"); if (independence?.status === "acknowledgement-required") acknowledgementGap = String(independence.message ?? ""); } catch { acknowledgementGap = null; } }
      if (acknowledgementGap !== null) {
        // C21E: the signing command behind this acknowledgement refuses a dirty tree, and the PO should not find that out by entering a passphrase. C30G-D2: the same ordered route as every other stop that needs a clean tree.
        const route = cleanTreeRoute({ refuses: "the signing command", sign: "the PO signs the acknowledgement as the reason says", then: `rerun the identical command: ${rerun(again)}` });
        return stopResult("critic-acknowledgement", "CLOSE-CRITIC-CALLER-AUTHORED", acknowledgementGap, `nothing was written; ${route ?? `record the acknowledgement as the reason says, then rerun the identical command: ${rerun(again)}`}`);
      }
      // ADR-0096 (Claude test run 3, L4): a gate-definition change without a proof is named before Verify; its PO acknowledgement also needs a clean tree and the current HEAD.
      let gateChanges = null;
      try { gateChanges = command(runner, process.execPath, [COORDINATOR, "gate-changes", "--root", root], "ONESHOT-GATE-CHANGES"); } catch { gateChanges = null; /* the close keeps its own check */ }
      if (gateChanges?.status === "unproven" && Array.isArray(gateChanges.unproven)) {
        const listed = gateChanges.unproven.slice(0, 8).join("; ");
        const commitOwnedPath = join(dirname(STATE_WRITER), "commit-pipeline-owned.mjs");
        const repairText = String(gateChanges.repair ?? "").replaceAll("pipeline-state.mjs", STATE_WRITER).replaceAll("commit-pipeline-owned.mjs --root <the project root>", `${commitOwnedPath} --root ${root}`);
        // C30G-D2: on a dirty tree the coordinator's own order sentence is replaced by the route below (it names the dirty paths), so the signing step is the repair up to that sentence.
        const route = cleanTreeRoute({ refuses: "the signing command", sign: repairText.split(". The signing command refuses a dirty tree")[0], then: `rerun the identical command: ${rerun(again)}` });
        // C30J-J7 (queue C30-24 item 10): the way out, named on every tree. A gate-definition file that is only modified (tracked, uncommitted) is not in the range the PO signs, so its exact restore is named; derived from the porcelain, nothing is written.
        const dirtyGate = (() => { const out = runner("git", ["status", "--porcelain=v1", "--untracked-files=no"]); return out?.status === 0 ? String(out.stdout ?? "").split("\n").filter((line) => line !== "").map((line) => line.slice(3)).filter((path) => gateDefinitionRuleFor(path) !== null) : []; })();
        const wayOut = gateChangeWayOutText({ restorePaths: dirtyGate });
        return stopResult("gate-changes", "CLOSE-GATE-CHANGE-UNPROVEN", `${gateChanges.unproven.length} change(s) of a gate-definition file in this feature's range carry no proof: ${listed}${gateChanges.unproven.length > 8 ? "; ..." : ""}.`,
          `nothing was written; ${route ?? `${repairText}; then rerun the identical command: ${rerun(again)}`}. ${wayOut}`);
      }
      // C21E: the close writes the Critic addenda itself, and their commit moves HEAD. Doing that here, before Verify, keeps the candidate of the Verify below current.
      let addenda = null;
      if (!miniLowRiskSkip) { try { addenda = command(runner, process.execPath, [COORDINATOR, "critic-addenda", "--root", root, ...(typeof packet === "string" && packet !== "" ? ["--critic-packet-id", packet] : [])], "ONESHOT-CRITIC-ADDENDA"); } catch { addenda = null; } }
      if (addenda?.status === "written") {
        stages.push("critic-addenda");
        const addendaAuto = autoCommitCloseOutputsDetailed({ runner, root, paths: addenda.commitPaths, message: `${addenda.subject}\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)`, forceAdd: true, stages });
        if (!addendaAuto.ok) {
          const steps = writerCommitSteps(addenda.commitPaths, addenda.subject); steps[0] = steps[0].replace("git add --", "git add -f --");
          return Object.freeze({ schema: "pipeline.one-shot-close.v1", status: "commit-required", featureId, lifecycleId: again, resumeLifecycleId: again, stages, commit: { paths: addenda.commitPaths, excluded: [], capability: null, message: addenda.subject, steps }, ...(autoCommit === true ? { autoCommitFallbackReason: { code: addendaAuto.reasonCode, detail: addendaAuto.detail } } : {}), next: rerun(again), message: "The close derived the Critic addenda from the passed review and wrote them; Verify has not run yet. Run the commit, then the next command. Do not build addenda by hand." });
        }
      }
      // C22 (CGR-06): the human acceptance. HEAD is final here (the addenda commit above moved it) and the irreversible State close is still ahead. C30G-E1 (PO decision 2026-11-17): the QUESTION is asked after the
      // candidate Verify (see the stop before `acceptance-record` below), so the human sees the Verify result; the decline and a recorded answer are handled here. A resumed close (past the prepared stages) never enters
      // this branch, so it never asks twice and a close already running is not broken. An acceptance recorded for this very candidate (committed or still uncommitted) is kept; a changed candidate asks again.
      // Nothing is signed: the answer is an attribution record in the feature's acceptance.md.
      const candidateHead = rawGit(["rev-parse", "HEAD"]);
      if (candidateHead === null) return stopResult("acceptance", "ONESHOT-HEAD-UNREADABLE", "The candidate commit (HEAD) could not be read, so the acceptance cannot be bound to it.", `diagnose the repository read-only with \`git rev-parse --verify HEAD^{tree}\` and \`git fsck --no-dangling\`, repair what they name, then rerun the identical command: ${rerun(again)}`);
      // C28 (AC-108, PO decision 2026-11-10 'Ablehnung im Close'): one fixed yes form. An answer that is not exactly that form is never an acceptance and no keyword is searched in it; the way out is the decline.
      const rawHumanLang = resolveCloseHumanLanguage(root, state); const humanLanguage = /^de(?:[-_]|$)/iu.test(rawHumanLang) ? "de" : "en";
      const yesForm = acceptanceYesForm(rawHumanLang);
      const refreshedChecks = refreshOpenChecks(openChecks); openChecks = refreshedChecks.checks; if (refreshedChecks.dropped.length > 0) stages.push("open-checks-refreshed"); // C73 G3 (CX9): every acceptance is asked or signed after the passed candidate Verify, so a named "Verify pending" is stale
      const named = openChecks === null ? "" : openChecks.map((check) => ` --open-check ${JSON.stringify(check)}`).join(""); // C72 W2-CL (C56): one flag per check, a semicolon stays inside its check
      const bothWays = `if the human answered with one of the clear yes forms (${acceptanceYesAnswersText(yesForm)}), rerun the identical command: ${rerun(again)}${named} --human-acceptance "<the human's literal answer>". Any other answer (a bug, a change request, a doubt, a question) is a decline, not an acceptance: rerun the identical command with ${rerun(again)}${named} --human-decline "<the human's literal answer>"; the feature then returns to a correction round without reopening the design.`;
      // C30G-E1 (PO decision 2026-11-17): the answer is checked here, a pure check of the words given (this call writes nothing for it); the QUESTION itself is asked only after the candidate Verify has passed (below).
      // C33-ACC-S3 (ADR-0106 stage 1): in signature mode no answer in words is an acceptance, so the yes forms and this refusal do not exist there (the answer ends in the signature stop below).
      const signatureMode = acceptanceBasis(root, deps) === "signature";
      if (!signatureMode && humanAcceptance !== null && !isAcceptanceYes(humanAcceptance, yesForm)) {
        return stopResult("acceptance", "ONESHOT-ACCEPTANCE-NOT-YES", `The answer given with --human-acceptance is none of the clear yes forms ${acceptanceYesAnswersText(yesForm)} (case, commas, spaces and a closing . or ! do not matter), so it is not recorded as an acceptance.`,
          `nothing was written by this call; what the asking call's Verify left in the tree (its evidence, the package move) stays uncommitted, do not commit it: the next rerun discards it. ${bothWays} The answer is recorded as an attribution record in the feature's acceptance record only for the yes form; nothing is signed.`);
      }
      const recorded = readAcceptanceRecord(root, featureId);
      const accumulatedOpenMinors = !miniLowRiskSkip && standing?.status === "passed" ? accumulatedOpenMinorsCount({ root, evidenceDir, featureId, packet, readResult: deps.readConsumedCandidateResultFn ?? readConsumedCandidateResult, controlRoot: join(common() ?? root, "agent-pipeline", "critic-packets"), candidateCommit: candidateHead, resolveFn: deps.resolveCriticCourseFn }) : null;
      const { checks: standingChecks, minorDisclosure: criticMinorDisclosure } = standingAcceptanceChecks({ standing, packet, residualAccepted, totalOpenMinors: accumulatedOpenMinors }); // C29 L1 + C112 CX111-1 + C116 P0-3
      const dismissals = humanDecline === null ? dismissalCheckLines(root) : []; // C72 W1-F1 (PO tile B30): at most 8 besides standing check
      const requiredAcceptanceLines = criticMinorDisclosure === null ? dismissals : [...dismissals, criticMinorDisclosure];
      const dismissalOverflow = (others) => (dismissals.length === 0 || dismissals.length + others.length <= MAX_ACCEPTED_TRIAGE_ENTRIES ? null : stopResult("acceptance", "ONESHOT-TRIAGE-RECEIPTS-OVERFLOW", `${dismissals.length} acceptance lines of dismissed security findings (one line per rule and file) stand from triage receipts and ${others.length} other open checks are named; the signed acceptance list holds at most ${MAX_ACCEPTED_TRIAGE_ENTRIES} lines besides the standing check, so the acceptance cannot list every dismissal.`,
        `nothing was written; the signed acceptance lists every dismissal and never cuts one: fix the findings that can be fixed and, while the scan evidence still lists them, record a later receipt as fixed with security-scan --record-triage (the last receipt of a finding decides, a fixed finding is no dismissal), and trim the other open checks, so that dismissals and open checks together are at most ${MAX_ACCEPTED_TRIAGE_ENTRIES}, then rerun the identical command: ${rerun(again)}${named}. ${fixCode}`));
      const overflowNow = dismissalOverflow([...standingChecks, ...(openChecks ?? [])]); if (overflowNow !== null) return overflowNow;
      const headTree = signatureMode ? rawGit(["rev-parse", "HEAD^{tree}"]) : null;
      const reusedAcceptance = signatureMode && humanDecline === null ? reuseSignedAcceptanceInputs({ root, acceptanceProof, startedNote, openChecks, head: candidateHead, headTree, dismissals: requiredAcceptanceLines }) : { reused: false, startedNote, openChecks };
      if (reusedAcceptance.reused) startedNote = reusedAcceptance.startedNote;
      const browserOpen = browserOpenOptions(root, featureId, by, deps); let askedChecks = reusedAcceptance.reused ? reusedAcceptance.openChecks : openChecksOf([...dismissals, ...standingChecks, ...(openChecks ?? [])], { ...browserOpen, language: humanLanguage });
      // C68 D1 (two signatures at the end): the Critic disposition of the bound round (null for a full native Critic) is named in the question or the signing card and bound into the signed request; the close admits a caller-authored Critic only on exactly it.
      const criticDisposition = miniCriticWaived ? miniCriticWaiver : miniLowRiskSkip ? null : ((deps.criticDispositionFn ?? ((id) => criticDispositionForPacket({ common: common(), packetId: id })))(packet) ?? null);
      // C33-ACC-S3: a recorded acceptance of this candidate with basis signature counts only while its two evidence files still verify against the trust anchors and the recorded candidate (commit and tree). They are read HERE, with
      // the record and before the rollback below deletes uncommitted own outputs, are carried inside `accepted` and written again with the record, so a rerun without --acceptance-proof still finds its acceptance.
      // C70 Z (T1 S3; ADR-0056 addendum 2026-11-28): when the push target is settled (signature mode, remote-tracked, the branch's upstream, the push threat model committed in A) ONE merged signature is offered instead of the
      // two: a product acceptance first, which also carries the delivery push. Any missing precondition keeps today's request. The uncovered dispatch checks are an open check of this request, computed here, before the stop.
      let mergedFacts = null; let mergedChecks = askedChecks;
      if (signatureMode && headTree !== null && humanDecline === null) {
        let repositoryModeNow = null; try { repositoryModeNow = (deps.declaredRepositoryModeFn ?? declaredRepositoryMode)(root)?.mode ?? null; } catch { repositoryModeNow = null; }
        mergedFacts = mergedAcceptanceFacts({ root, candidate: { commit: candidateHead, tree: headTree }, planPath: state.activeFeature?.planPath, repositoryMode: repositoryModeNow, runGit: (args) => runner("git", args), pushDestination, pushRemote });
        if (mergedFacts !== null) { let coverage = null; try { coverage = detectUncoveredDispatchChecks(root, { runGit: (args) => runner("git", args) }); } catch { coverage = null; } const summary = uncoveredChecksSummary(coverage); const mergedOthers = [...standingChecks, ...(openChecks ?? []), ...(summary === null ? [] : [summary])]; const overflowMerged = dismissalOverflow(mergedOthers); if (overflowMerged !== null && !reusedAcceptance.reused) return overflowMerged; mergedChecks = reusedAcceptance.reused ? reusedAcceptance.openChecks : openChecksOf([...dismissals, ...mergedOthers], { ...browserOpen, language: humanLanguage }); }
      }
      let recordedSigned = null;
      if (humanDecline === null && recorded !== null && recorded.candidate === candidateHead && recorded.basis === "signature" && recorded.signature !== null && headTree !== null) {
        const request = readJsonFile(root, `${evidenceDir}/${SIGNATURE_EVIDENCE.request}`); const proof = readJsonFile(root, `${evidenceDir}/${SIGNATURE_EVIDENCE.proof}`);
        if (request?.schema === MERGED_ACCEPTANCE_REQUEST_SCHEMA && proof !== null) {
          // C70 Z: a recorded merged acceptance counts while its request and proof still verify (no push expiry: the acceptance stands) and name this candidate, this record and the Critic disposition.
          const verified = verifyMergedAcceptanceProof({ request, proof, trustAnchors: trustAnchorsOf(root) });
          if (verified.verified === true && request.candidate.commit === candidateHead && request.candidate.tree === headTree && sameCriticDisposition(request.subject.acceptance.criticDisposition ?? null, criticDisposition) && recorded.signature.keyReference === verified.authority.keyReference
            && recorded.signature.intent === verified.authority.intentSha256.slice(0, 16) && recorded.signature.proof === verified.authority.proofSha256.slice(0, 16) && JSON.stringify(recorded.openChecks) === JSON.stringify(request.subject.acceptance.openChecks)) recordedSigned = { request: verified.request, proof, authority: verified.authority };
        } else if (request !== null && proof !== null) {
          const verified = verifyFeatureAcceptanceProof({ featureId, candidate: { commit: candidateHead, tree: headTree }, criticCourseKey: request.criticCourseKey, openChecks: request.openChecks, startedNote: request.startedNote, criticDisposition: request.criticDisposition ?? null, proof, trustAnchors: trustAnchorsOf(root) });
          if (verified.verified === true && sameCriticDisposition(request.criticDisposition ?? null, criticDisposition) && JSON.stringify(verified.request) === JSON.stringify(request) && recorded.signature.keyReference === verified.authority.keyReference && recorded.signature.intent === verified.authority.intentSha256.slice(0, 16)
            && recorded.signature.proof === verified.authority.proofSha256.slice(0, 16) && JSON.stringify(recorded.openChecks) === JSON.stringify(request.openChecks)) recordedSigned = { request: verified.request, proof, authority: verified.authority };
        }
      }
      // C66 WP-9 (S7 change A; PO decision 1 of 2026-11-25): the candidate Verify evidence an earlier call of this close left uncommitted is read HERE, before the rollback below deletes it. It is kept (written back after the
      // rollback) only when the decision further down proves it is still this candidate's: same commit and tree, passing, same Critic packet, and the private Critic/Verify receipt still vouches for these exact bytes.
      const heldVerify = readHeldVerify(root, verifyPath);
      // CFC-2: a run that stopped after these stages leaves its own uncommitted outputs, the Verify below then reads "dirty", and a Claude run committed them in two commits, which ended the Critic carry-forward
      // (VEP-CVL-CARRY-RANGE; a human had to reset). Only a tree whose every dirty path is such an output, with an evidence file proving an earlier attempt, is rolled back; the stages write the same again.
      // C22: the acceptance record is such an output too (the answer is already held in `recorded` / `accepted`, and written again after the package moves below).
      // C30G-E1: the call that asked the question stopped after its Verify, so its Verify evidence and package move are exactly such leftovers; the rollback runs before the decline as well, so a decline never commits them.
      const verifyFinalPath = `${evidenceDir}/verify-final.json`;
      const ownOutputs = new Set([packageManifest, auditRequestPath, closeRequestPath, verifyPath, verifyFinalPath, acceptanceTarget(root, featureId).path, `specs/${featureId}/acceptance.md`, `${evidenceDir}/human-acceptance.md`, `${evidenceDir}/${SIGNATURE_EVIDENCE.request}`, `${evidenceDir}/${SIGNATURE_EVIDENCE.proof}`, `${evidenceDir}/security-triage-decisions.json`, `${evidenceDir}/dispatch-projection.json`, `${evidenceDir}/close-quality-snapshot.json`, ...["security-latest.json", "security-latest.v2.json", "security-latest.v2.verdict.json", "security-latest.diagnostics.json"].map((name) => `evidence/${name}`), ...SBOM_OUTPUTS.map((name) => `${evidenceDir}/sbom/${name}`)]);
      const isOwnOutput = ({ tracked, path }) => ownOutputs.has(path) || (!tracked && path === "evidence/verify-latest.json");
      const leftovers = runner("git", ["status", "--porcelain=v1", "--untracked-files=all"]);
      const dirtyOutputs = leftovers?.status === 0 ? String(leftovers.stdout ?? "").split("\n").filter((line) => line !== "").map((line) => ({ tracked: !line.startsWith("??"), path: line.slice(3) })) : [];
      // A decline discards exactly the own outputs even beside a foreign dirty path (never that path): its commit sweeps specs/<feature>, and the asking call's Verify evidence and package move must not travel in it.
      // C71 A (W7): the Critic exports and gate-changes.json an earlier call left UNTRACKED are such outputs too, but a reader reads them (the audit request, the bundle, the one close commit): the rollback keeps their bytes
      // and puts them back after the Verify below, never deletes them. A decline keeps them where they are; a modified tracked export is a person's work and stays foreign.
      const keptOutputs = humanDecline === null ? dirtyOutputs.filter(({ tracked, path }) => !tracked && isCloseHeldOutput(path, evidenceDir)).map(({ path }) => path) : [];
      let heldOutputs = []; let heldSecurity = [];
      if (dirtyOutputs.some(({ tracked, path }) => !tracked && (path === auditRequestPath || path === verifyPath || path === verifyFinalPath || path === "evidence/verify-latest.json")) && (humanDecline !== null || dirtyOutputs.every((entry) => isOwnOutput(entry) || keptOutputs.includes(entry.path)))) {
        stages.push("discard-own-leftovers");
        heldOutputs = holdOutputs(root, keptOutputs);
        // C71 A (W5): the Verify security record of the asking call belongs to the Verify the rerun may reuse; held here and put back only when the reuse is decided below.
        // C71 H2: the scan evidence the triage stop reads (evidence/security-latest.json) is held the same way, so a rerun that reuses the Verify still finds the findings and stops again instead of passing the stop.
        heldSecurity = holdOutputs(root, dirtyOutputs.filter(({ tracked, path }) => !tracked && (SECURITY_RECORD_FILES.includes(path) || path === "evidence/security-latest.json")).map(({ path }) => path));
        for (const { tracked, path } of dirtyOutputs.filter((entry) => isOwnOutput(entry) || keptOutputs.includes(entry.path))) {
          if (tracked) runner("git", ["checkout", "--", path]); else rmSync(resolve(root, path), { force: true });
        }
      }
      if (humanDecline !== null) {
        const declineRepair = (error) => `${error.refusalMessage ? `${error.refusalMessage} -- then` : "repair the refusal above, then"} rerun the identical command with --human-decline "<the human's literal answer>": ${rerun(again)}${named}`;
        stages.push("decline-record");
        let decline;
        try { decline = writeDeclineRecord({ root, featureId, record: { candidate: candidateHead, answer: humanDecline, openChecks: openChecksOf(openChecks, { ...browserOpen, language: humanLanguage }) }, ...(deps.nowFn === undefined ? {} : { now: deps.nowFn }) }); }
        catch (error) { return stopResult("decline", "ONESHOT-DECLINE-RECORD", error.message, declineRepair(error)); }
        const bound = state.continuity !== null && typeof state.continuity === "object" ? state.continuity.authority?.result ?? null : null;
        let retired = null; let lifecycle = again;
        if (bound !== null) {
          stages.push("retire-result");
          try {
            const flags = ["--result-path", bound.path, "--decline-record", decline.path];
            let applyAction;
            if (ownerRouteRequired) {
              lifecycle = ensureOwnerLifecycle();
              const route = [OWNER_ROUTE, "run", "--root", root, "--lifecycle", lifecycle, "--"];
              const plan = command(runner, process.execPath, [...route, "continuity-result-retire-plan", ...flags], "ONESHOT-RETIRE-PLAN");
              if (!Array.isArray(plan.applyAction?.argv)) fail("ONESHOT-RETIRE-PLAN", "The Result retire plan returned no apply action.");
              applyAction = { executable: process.execPath, argv: [...route, ...plan.applyAction.argv.slice(1)] };
            } else {
              const plan = command(runner, process.execPath, [STATE_WRITER, "continuity-result-retire-plan", ...flags], "ONESHOT-RETIRE-PLAN");
              if (!Array.isArray(plan.applyAction?.argv)) fail("ONESHOT-RETIRE-PLAN", "The Result retire plan returned no apply action.");
              applyAction = { executable: plan.applyAction.executable, argv: plan.applyAction.argv };
            }
            // The transition also restores result.md to the text before the bootstrap block and takes the package manifest's Result digest back with it: nothing is left to reconcile.
            command(runner, applyAction.executable, applyAction.argv, "ONESHOT-RETIRE-APPLY");
            retired = { path: bound.path, sha256: bound.sha256, apply: applyAction };
          } catch (error) { return stopResult("retire-result", error.refusalCode ?? error.code, error.message, declineRepair(error), { decline: { path: decline.path, sha256: decline.sha256, candidate: candidateHead } }); }
        }
        // C28 (PO decision 2026-11-11, replaces the label-only handling of the record lag): the package record must not keep saying `verifying` or `completed` while the feature is back in a
        // correction round. State now proves the round (a retirement of the reason declined-acceptance, no Result bound), so the planner admits the move to `implementing`; the second
        // move to `verifying` rebinds the candidate as always. Idempotent: a package that is already past this step (implementing, draft, ...) is left alone.
        let packageBack = null;
        try { packageBack = packageBackToCorrection(); } catch (error) {
          // Never a stop: the decline itself (the record and the retired Result) is done and must not be blocked by this side step. The failure is reported in the result, and the next one-shot run (C30J-J7) retries
          // the move before anything else; the four-status projection (`featureStatus.recordLag`) keeps the lagging record visible meanwhile (feature-package-plan / feature-package-apply move it by hand).
          packageBack = { manifest: packageManifest, to: "implementing", error: String(error.refusalCode ?? error.code ?? "ONESHOT-PACKAGE"), detail: String(error.message ?? "").slice(0, 300) };
        }
        // The decline's own outputs travel in one commit through the writer-commit capability the close uses; none of them is an output the leftover rollback below names.
        const status = runner("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", statePath, `specs/${featureId}`]);
        const tokens = (status?.status === 0 ? String(status.stdout ?? "") : "").split("\0").filter((token) => token !== "");
        const paths = []; for (let index = 0; index < tokens.length; index += 1) { const code = tokens[index].slice(0, 2); paths.push(tokens[index].slice(3)); if (/[RC]/u.test(code)) index += 1; }
        paths.sort();
        const message = `chore(close): record the declined acceptance of ${featureId}`;
        let armed = null;
        if (paths.length > 0) { try { armed = armWriterCommitCapability({ rootDir: root, writer: "finish-feature.mjs --one-shot", rerun: rerun(lifecycle), files: paths.filter((path) => existsSync(resolve(root, path))).map((path) => ({ path, sha256: sha256Hex(readFileSync(resolve(root, path))) })) }); } catch { armed = null; } }
        const commit = { paths, excluded: armed?.excluded ?? [], capability: armed?.id ?? null, message, steps: paths.length > 0 ? writerCommitSteps(paths, message) : [] };
        const next = [
          commit.paths.length > 0 ? `commit the decline outputs, nothing else (the pre-commit hook admits exactly these bytes): ${commit.steps.join(" && ")}` : "nothing to commit: the decline wrote no tracked output",
          `correction dispatch: build the Goldfish briefing with node ${PREPARE_DISPATCH} goldfish --root ${root} (the human's literal words, recorded in ${decline.path}, are the correction request), run it, and commit its result`,
          `Critic delta round on the new candidate: node ${PREPARE_DISPATCH} critic --delta-request <the delta request path> --root ${root} (see the critic-review skill); the packet it consumes is the new packet`,
          `then run the identical close command with the new packet: ${rerunBase} --critic-packet-id <new-packet-id>; it runs the Result bootstrap again and asks the acceptance question again for the new candidate`,
        ];
        return Object.freeze({ schema: "pipeline.one-shot-close.v1", status: "declined", featureId, lifecycleId: lifecycle ?? null, resumeLifecycleId: lifecycle ?? null, stages: [...stages], decline: { path: decline.path, sha256: decline.sha256, candidate: candidateHead }, retired, packageBack, commit, next,
          message: "The acceptance was declined: the human's words are recorded (not as an acceptance), the bound Result is retired and the feature returns to a correction round without reopening the design. Nothing was closed, signed or pushed, and this call ran no Verify; any uncommitted outputs of an earlier call's Verify were discarded, and the next close verifies the new candidate again. Follow `next` in order." });
      }
      // C30G-E1: the answer given on this call, or an acceptance recorded for this very candidate (read above, before the rollback removed its uncommitted file). The QUESTION is asked below, after the Verify.
      // C33-ACC-S3: in signature mode only a verified signed record is reused (an attribution record, or a signed one whose evidence no longer verifies, asks again) and an answer in words records nothing.
      const withDisposition = criticDisposition === null ? {} : { criticDisposition };
      // C72 W1-F1: a recorded signature counts only while it covers every dismissal now on record (a dismissal added after the signature asks again).
      if (recorded !== null && recorded.candidate === candidateHead && recordedSigned !== null && requiredAcceptanceLines.every((line) => recorded.openChecks.includes(line))) accepted = { candidate: candidateHead, answer: recorded.answer, openChecks: recorded.openChecks, basis: "signature", authority: recordedSigned.authority, signed: recordedSigned, ...withDisposition };
      else if (recorded !== null && recorded.candidate === candidateHead && !signatureMode && sameCriticDisposition(recorded.criticDisposition ?? null, criticDisposition)) accepted = { candidate: candidateHead, answer: recorded.answer, openChecks: recorded.openChecks, ...withDisposition };
      else if (!signatureMode && humanAcceptance !== null) accepted = { candidate: candidateHead, answer: humanAcceptance, openChecks: askedChecks, ...withDisposition };
      // The request the PO signs binds the feature, the candidate commit and tree, the exact open checks the PO is shown and the note. The Critic course key is NOT bound: `resolveRegisteredCriticCourseIdentity` needs a base commit, a
      // registration commit and an accepted reference of the course, none of which this close holds (it holds only the packet id), so the request carries null ("not bound", the signer is told) and this never stops the close.
      let signaturePending = null;
      if (signatureMode && accepted === null) {
        const mergedOffer = mergedFacts === null ? null : buildMergedOffer({ facts: mergedFacts, featureId, candidate: { commit: candidateHead, tree: headTree }, language: humanLanguage, nowIso: (deps.nowFn ?? (() => new Date().toISOString()))(), acceptanceProof, readRequest: (path) => readJsonFile(root, path),
          acceptance: { openChecks: mergedChecks, startedNote, verified: humanLanguage === "de" ? "der Abschluss hat den Kandidaten-Verify vor der Frage ausgeführt und er war grün" : "the close ran the candidate Verify before asking and it passed", criteria: mergedFacts.criteria, start: mergedFacts.start, ...(criticDisposition === null ? {} : { criticDisposition }) } });
        const request = mergedOffer?.request ?? (headTree === null ? null : createFeatureAcceptanceRequest({ featureId, candidate: { commit: candidateHead, tree: headTree }, criticCourseKey: null, openChecks: askedChecks, startedNote, criticDisposition }));
        if (request !== null) {
          const requestPath = mergedOffer?.requestPath ?? `scratch/acceptance-request-${request.intentSha256.slice(0, 16)}.json`; const proofPath = mergedOffer?.proofPath ?? requestPath.replace("request", "proof");
          signaturePending = { request, requestPath, proofPath, code: "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", refused: null, merged: mergedOffer !== null, language: humanLanguage };
          if (acceptanceProof !== null && acceptanceProof !== proofPath) Object.assign(signaturePending, { code: "ACCEPTANCE-PROOF-STALE", refused: `The proof ${acceptanceProof} does not belong to the current request: the candidate, the open checks or the note changed since the request it was signed for was printed. Do NOT ask the PO to sign again if only --started-note or --open-check differed on this resume: rerun with the exact flags recorded in the original request JSON for ${acceptanceProof}. A fresh request was written.` });
          else if (acceptanceProof !== null) {
            const proof = readJsonFile(root, proofPath);
            if (proof === null) Object.assign(signaturePending, { code: FEATURE_ACCEPTANCE_CODES.unreadable, refused: `The proof file ${proofPath} could not be read as JSON.` });
            else {
              const verified = signaturePending.merged ? verifyMergedAcceptanceProof({ request, proof, trustAnchors: trustAnchorsOf(root) }) : verifyFeatureAcceptanceProof({ featureId, candidate: { commit: candidateHead, tree: headTree }, criticCourseKey: null, openChecks: askedChecks, startedNote, criticDisposition, proof, trustAnchors: trustAnchorsOf(root) });
              if (verified.verified === true) accepted = { candidate: candidateHead, answer: `accepted by signature (intent ${verified.authority.intentSha256.slice(0, 16)})`, openChecks: signaturePending.merged ? mergedChecks : askedChecks, basis: "signature", authority: verified.authority, signed: { request: verified.request, proof }, ...withDisposition };
              else Object.assign(signaturePending, { code: verified.code, refused: `The signed proof was refused (${verified.code}).${verified.code === FEATURE_ACCEPTANCE_CODES.noAnchor ? ` The project's trust anchors (project/critical-human-proof.json) hold no key, so no signature can pass yet: the PO runs the one-time key setup first: node ${PO_HUMAN_APPROVAL} setup --repo-root ${root} --directory <an external directory outside the repository>.` : verified.code === FEATURE_ACCEPTANCE_CODES.untrusted ? ` The project's trust anchors (project/critical-human-proof.json) do not name the signing key. Normal case, the proof was signed from the wrong key directory: node ${PO_HUMAN_APPROVAL} set-po-key-directory --directory <directory that holds the anchored key> [--replace <current value>], then sign the request again and rerun the identical command with the new proof. Lost key or an intended key change: rotate the trust anchor in an attended terminal with node ${PO_HUMAN_APPROVAL} rotate-trust-anchor --repo-root ${root} --new-directory <new-key-dir> --reason "<reason>" (passing --directory <current-key-dir> to sign with the retiring key, or --lost-current-key --confirm-recovery when the old key is lost), then commit project/critical-human-proof.json and evidence/trust-anchor-rotations.ndjson.` : ""}` });
            }
          }
        }
      }
      const browserStop = accepted === null && humanDecline === null && !(acceptanceProof !== null && signaturePending?.refused) ? browserVerifyGapStop({ root, featureId, runner, openChecks, browserOpen, rerunCommand: `${rerun(again)}${named}`, heldOutputs }) : null;
      if (browserStop !== null) { putBackOutputs(root, heldOutputs); return stopResult("acceptance", browserStop.code, browserStop.reason, browserStop.repair); }
      const fitnessGaps = readArchitectureFitnessGaps({ state, featureId, extraRigorEntries: previewPreCloseRigorEntries(root, state, featureId) });
      const fitnessStop = accepted === null && humanDecline === null ? architectureFitnessCloseStop({ profile: state.planSubmission?.profile ?? null, root, specPath: state.planSubmission?.specPath ?? null, featureId, fitnessGaps, openChecks, rerunCommand: `${rerun(again)}${named}` }) : null;
      if (fitnessStop !== null) { putBackOutputs(root, heldOutputs); return stopResult(fitnessStop.stage, fitnessStop.code, fitnessStop.reason, fitnessStop.repair); }
      if (requalify) stages.push("requalify-candidate");
      if (discardConsumedUntrackedResumeHint(root, { runGit: (args) => runner("git", args), ...(deps.anyConsumptionReceiptFn === undefined ? {} : { anyConsumptionReceiptFn: deps.anyConsumptionReceiptFn }) })) stages.push("discard-consumed-resume-hint");
      // C66 WP-9 (S7 A/B, S6 B): ONE candidate Verify per candidate inside a close. The private Critic/Verify receipt of the packet is the anchor, never the file in the work tree; the earlier evidence is kept only when every check below holds,
      // and any difference runs the producer as before and names the reason. A decline returned above; the push-side Verify (ADR-0090) is untouched. The producer call opts into the whole-project suite receipt (--reuse-product: same commit, tree, command).
      const ownHeld = holdCloseOwnOutputs({ runner, root, featureId, atStart: dirtyAtStart }); // C72 W3-CL2 (C64b): only what this run wrote under evidence/, project/ or result.md, held out of the Verify's tree and given back after it
      const lifecycleFileOf = () => lifecycleFileFor({ common, packet });
      const verifyReuse = decideVerifyReuse({ heldVerify, stages, rawGit, candidateHead, verifyPath, packet, root, common, miniLowRiskSkip, readLifecycleFn: deps.readCriticVerifyLifecycleFn });
      const verifyStatement = verifyStatementOf(verifyReuse);
      const verifyReport = { reused: verifyReuse.reused, reason: verifyReuse.reason, detail: verifyReuse.detail, ...(refreshedChecks.dropped.length === 0 ? {} : { staleOpenChecksDropped: refreshedChecks.dropped }) };
      stages.push(verifyReuse.reused ? "verify-candidate-reused" : "verify-candidate"); if (verifyReuse.reused) writeFileSync(resolve(root, verifyPath), heldVerify.bytes);
      const verifyArgv = miniLowRiskSkip ? [VERIFY_PRODUCER, "--root", root, "--mode", "candidate", "--out", verifyPath, "--reuse-product"] : [VERIFY_PRODUCER, "--root", root, "--mode", "candidate", "--critic-packet-id", packet, "--critic-evidence-feature-id", featureId, "--out", verifyPath, "--reuse-product"];
      const verify = runVerifyWithStaleCleanup({ runner, root, featureId, verifyArgv, isReused: verifyReuse.reused, stages, verifyReport, failedWithTransientFn: failedWithTransientWindowsOpen });
      putBackOutputs(root, heldOutputs); putBackOutputs(root, ownHeld); if (verifyReuse.reused) putBackOutputs(root, heldSecurity); // C71 A (W7, W5): after the Verify judged the clean tree, the kept outputs return; the security record only with the Verify it belongs to
      if (verify?.status !== 0) {
        // C30G-D2 (AC-108): the producer reports a dirty tree as status "dirty" (exit 1, no red suite). "Without committing" left a half-closed tree with no way on; the same ordered route as the signature stops names it.
        let reportedDirty = false;
        try { reportedDirty = JSON.parse(String(verify?.stdout ?? "")).status === "dirty"; } catch { reportedDirty = false; }
        if (reportedDirty && !dirtyAtStart.some((entry) => entry.path === verifyPath) && existsSync(resolve(root, verifyPath))) { try { rmSync(resolve(root, verifyPath), { force: true }); } catch { /* best-effort */ } }
        const route = reportedDirty ? cleanTreeRoute({ refuses: "the candidate Verify", then: `rerun the identical command: ${rerun(again)}` }) : null;
        if (route !== null) return stopResult("verify-candidate", "ONESHOT-VERIFY-RED", `The candidate Verify reported status dirty: it judges only a committed candidate, and the work tree holds uncommitted paths (${dirtyNamesOf(runner)}; no suite ran).`, route);
        return stopResult("verify-candidate", "ONESHOT-VERIFY-RED", failedText(verify), `fix what the Verify output names without committing, then rerun the identical command: ${rerun(again)}`, verifyReport.rerun === undefined ? {} : { verify: verifyReport }); // C68 D6: a stop after the one bounded rerun says so
      }
      const manifest = packageManifest;
      const pkgMove = registerAndAdvanceOneShotPackage({ runner, root, manifest, verifyPath, miniLowRiskSkip, packageAt, stages, again, stopResult, repairFor });
      if (pkgMove.stop !== null) return pkgMove.stop;
      if (!miniLowRiskSkip) { const lifecycleFile = verifyReuse.reused ? verifyReuse.lifecycleFile : lifecycleFileOf(); if (lifecycleFile === null) return stopResult("critic-verify-lifecycle", "ONESHOT-LIFECYCLE-MISSING", "The candidate Verify did not leave a Critic/Verify lifecycle receipt for this packet.", `rerun the Verify bound to the packet: node ${VERIFY_PRODUCER} --root ${root} --mode candidate --critic-packet-id ${packet} --critic-evidence-feature-id ${featureId} --out ${verifyPath}`); criticVerifyLifecycle = lifecycleFile.slice(0, -5); }
      let coreVersion = "0.0.0";
      try { coreVersion = String(JSON.parse(readFileSync(PLUGIN_MANIFEST, "utf8")).version).split(/[+-]/u)[0]; } catch { /* the request is refused by the coordinator with its typed code */ }
      // C30G-E1 (PO decision 2026-11-17): the question is asked here, after the candidate Verify passed and its evidence and the package moves are written, so the human sees the Verify result before accepting and a red or dirty
      // Verify never reaches the human. This stop is AFTER writes and says so: the rerun with the answer discards those uncommitted outputs (discard-own-leftovers) and keeps this Verify while the candidate, the Critic packet and the private receipt are unchanged (C66 WP-9).
      // C71 H2 (W3/W4; ADR-0093 addendum 2026-11-29): the triage rule's stop, BEFORE any acceptance is offered (the question, the signature request): a finding at medium or above without a receipt is open, and the receipts are part of the candidate the acceptance binds.
      // Read from the scan evidence the candidate Verify wrote; an unreadable verdict never stops the close (the scan itself still blocks). The receipt commit moves the candidate, the rerun verifies and asks for the new one.
      let triage = null; try { const verdict = securityTriageVerdict({ projectDir: root }); if (verdict.verdict === "PASS-PENDING-TRIAGE") triage = verdict; } catch { triage = null; }
      const triageLimit = triage === null ? null : triageLimitSentence(root, new Date(), standingChecks.length + (openChecks ?? []).length); // C74 W7b follow-up: the earlier-accepted and --open-check lines share the list; C73 S5a: the acceptance limit is named BEFORE the first receipt, not when the acceptance hits it after eleven
      if (triage !== null) return stopResult("security-triage", "ONESHOT-SECURITY-TRIAGE-PENDING", triage.message.split("\n")[0],
        `nothing is signed or recorded, and no acceptance is offered before this. ${triageLimit === null ? "" : `${triageLimit}. `}Record a receipt for each open finding (it never unblocks a blocking finding; one --record-triage call takes several ids with one decision and reason), commit only project/security-triage-receipts.json, and leave everything else uncommitted:\n${triage.items.join("\n")}\nthen rerun the identical command: ${rerun(again)}${named}; the rerun verifies the new candidate again and then asks for the acceptance, whose card lists the receipts.\n${fixCode}\nStill unmet after this stop: ${unmetPrerequisitesAfterTriage(signatureMode).slice(1).map((entry) => `${entry.code} (${entry.what})`).join("; ")}.`, { securityTriageOpen: triage.items, unmetPrerequisites: unmetPrerequisitesAfterTriage(signatureMode) });
      const postDismissals = humanDecline === null ? dismissalCheckLines(root) : [];
      if (accepted === null && JSON.stringify(postDismissals) !== JSON.stringify(dismissals)) {
        if (postDismissals.length > 0 && postDismissals.length + standingChecks.length + (openChecks ?? []).length > MAX_ACCEPTED_TRIAGE_ENTRIES) return stopResult("acceptance", "ONESHOT-TRIAGE-RECEIPTS-OVERFLOW", `${postDismissals.length} acceptance lines of dismissed security findings (one line per rule and file) stand from triage receipts and ${standingChecks.length + (openChecks ?? []).length} other open checks are named; the signed acceptance list holds at most ${MAX_ACCEPTED_TRIAGE_ENTRIES} lines besides the standing check, so the acceptance cannot list every dismissal.`, `nothing was written; fix the findings or trim open checks so dismissals and open checks together are at most ${MAX_ACCEPTED_TRIAGE_ENTRIES}, then rerun: ${rerun(again)}${named}. ${fixCode}`);
        if (!reusedAcceptance.reused) {
          askedChecks = openChecksOf([...postDismissals, ...standingChecks, ...(openChecks ?? [])], { ...browserOpen, language: humanLanguage });
          if (mergedFacts !== null) { let cov = null; try { cov = detectUncoveredDispatchChecks(root, { runGit: (args) => runner("git", args) }); } catch { cov = null; } const sum = uncoveredChecksSummary(cov); mergedChecks = openChecksOf([...postDismissals, ...standingChecks, ...(openChecks ?? []), ...(sum === null ? [] : [sum])], { ...browserOpen, language: humanLanguage }); }
        }
        if (signatureMode && signaturePending !== null && signaturePending.refused === null) {
          const mergedOffer = mergedFacts === null ? null : buildMergedOffer({ facts: mergedFacts, featureId, candidate: { commit: candidateHead, tree: headTree }, language: signaturePending.language, nowIso: (deps.nowFn ?? (() => new Date().toISOString()))(), acceptanceProof, readRequest: (path) => readJsonFile(root, path), acceptance: { openChecks: mergedChecks, startedNote, verified: signaturePending.language === "de" ? "der Abschluss hat den Kandidaten-Verify vor der Frage ausgeführt und er war grün" : "the close ran the candidate Verify before asking and it passed", criteria: mergedFacts.criteria, start: mergedFacts.start, ...(criticDisposition === null ? {} : { criticDisposition }) } });
          const req = mergedOffer?.request ?? createFeatureAcceptanceRequest({ featureId, candidate: { commit: candidateHead, tree: headTree }, criticCourseKey: null, openChecks: askedChecks, startedNote, criticDisposition });
          if (req !== null) { const reqPath = mergedOffer?.requestPath ?? `scratch/acceptance-request-${req.intentSha256.slice(0, 16)}.json`; signaturePending = { ...signaturePending, request: req, requestPath: reqPath, proofPath: mergedOffer?.proofPath ?? reqPath.replace("request", "proof"), merged: mergedOffer !== null }; }
        }
      }
      // C73 S5a: the report-only gaps (briefed test-first without RED, stage-0 without a test, README skeleton) stay a hint, never a gate, and are named where the human decides: one `signing accepts:` line.
      const gaps = accepted === null ? mergeQualityGaps(closeQualityGaps({ root, featureId, runner, profile: state.planSubmission?.profile ?? null }), acceptanceQualityGaps({ architectureFitnessGaps: fitnessGaps.open })) : null; const gapSentence = (gaps === null ? "" : ` Report-only quality gaps, ${gaps.line}.`) + (accepted === null && signatureMode ? proposedFindingsStopSentence(root, state.continuity?.runtime?.humanFacingLanguage) : ""); const gapKey = gaps === null ? {} : { qualityGaps: gaps.items };
      const readmeAdv = accepted === null ? readmeFreshnessAdvisory({ root, featureId, runner }) : null; const readmeAdvKey = readmeAdv === null ? {} : { readmeFreshnessAdvisory: readmeAdv };
      if (accepted === null && signatureMode) {
        // C33-ACC-S3: the signature stop, written like the question after the Verify (its repair says the same about the uncommitted outputs). Every refusal of a proof prints the same two commands again.
        if (signaturePending === null) { const stop = acceptanceRequestFailureStop({ headTree, askedChecks, startedNote, rerunText: `${rerun(again)}${named}` }); return stopResult("acceptance", stop.code, stop.reason, stop.repair); }
        const { request, requestPath, proofPath, code, refused } = signaturePending;
        writeRepoJson(root, requestPath, request);
        const noteArg = startedNote === null ? "" : ` --started-note ${JSON.stringify(startedNote)}`;
        const mergedStop = signaturePending.merged;
        const poCommand = poSignBlock(mergedStop ? "PO tests, accepts and signs" : "PO signs the feature acceptance", root, requestPath);
        const acceptancePurpose = signatureHandoverPurpose({ kind: mergedStop ? "feature-acceptance-push" : "feature-acceptance", language: mergedStop ? signaturePending.language : state.continuity?.runtime?.humanFacingLanguage, criticDisposition, triageReceipts: triageReceiptRows(root) });
        const pushOcc = mergedStop && deps.checkRemoteDestinationFn !== null ? observePushTargetOccupiedAdvisory({ root, remote: request.subject.remote, destination: request.subject.destination, candidateHead, destinationSource: mergedFacts?.destinationSource ?? null, remoteCommitFn: deps.checkRemoteDestinationFn, runGit: (args) => runner("git", args) }) : null;
        const awaitSignature = closeSignatureWait(root, proofPath, poCommand, gaps?.line ?? null, pushOcc?.notice ?? null);
        const lead = refused ?? (humanAcceptance === null ? "" : "The answer given with --human-acceptance was not recorded: in signature mode no sentence is an acceptance, only the PO's signature is. ");
        if (mergedStop) { // C70 Z: ONE signature, a product acceptance first; the test list is shown to the PO before the wait (the guard requires it on every runner)
          const testList = describeMergedAcceptanceRequest(request, request.intentSha256).lines;
          return stopResult("acceptance", code, `${lead}Product acceptance of the feature package ${featureId} at candidate ${candidateHead} needs the PO's signature (this project's approval mode is signature): the PO tests the result and accepts it, and the same signature allows the close's own commits to be pushed to ${request.subject.remote} ${request.subject.destination} until ${request.action.expiresAt}. The candidate Verify has passed for this candidate. ${criticDispositionSentence(criticDisposition)}${criticDisposition === null ? "" : " "}Checks still open: ${mergedChecks.join("; ")}.${gapSentence}`,
            `${refused === null ? "" : `${refused} `}${pushOcc === null ? "" : `${pushOcc.notice} `}${verifyStatement} The evidence is written but not committed (${verifyPath}; the feature package manifest moved to completed): do not commit it and do not change the tree. ${RERUN_KEEPS_VERIFY} so leave the tree as it is. ${startedNote === null ? 'Tell the human in one line in your chat message how you really started or opened the delivered result and what it showed (or that you could not and why) — do not rerun finish-feature just to add --started-note unless you specifically need that line bound inside a replacement card (pass --started-note "<one line>" on the first close call next time; pass --open-check "<check>" only if a known open check is missing).' : `Your --started-note is already bound into this request (${JSON.stringify(startedNote)}); do not rerun before signing.`} This is ONE signature and the PO's act, never the agent's: it is the PO's product acceptance first and it also allows the push. In ONE visible chat message, first print the test list (the result's testList lines, verbatim: how to start the product, the acceptance criteria and every open check) and state signaturePurpose to the PO, then hand the PO awaitSignature.poNow (containing the copy-safe sign-intent block in poCommand, never re-typed or joined into one line -- it signs the request ${requestPath} and writes the proof to ${proofPath}); the guard refuses the wait until that message shows the signing command and the test list. ${proofWaitOrder(root)} Once ${proofPath} is present rerun the identical command with the proof added: ${rerun(again)}${named}${noteArg} --acceptance-proof ${proofPath}. If the human does not accept, no signature is needed: rerun the identical command with ${rerun(again)}${named} --human-decline "<the human's literal answer>"; the feature then returns to a correction round without reopening the design. The signature names this candidate commit and tree: do not commit or change the tree between the signature and the rerun.`,
            { acceptanceRequest: requestPath, poCommand, signaturePurpose: acceptancePurpose, awaitSignature, verify: verifyReport, testList, ...openCheckChecklistOf(mergedChecks), ...gapKey, ...readmeAdvKey, ...(pushOcc === null ? {} : { pushTargetOccupiedAdvisory: pushOcc }) });
        }
        return stopResult("acceptance", code, `${lead}Product acceptance of the feature package ${featureId} at candidate ${candidateHead} needs the PO's signature (this project's approval mode is signature). The candidate Verify has passed for this candidate. ${criticDispositionSentence(criticDisposition)}${criticDisposition === null ? "" : " "}Checks still open: ${askedChecks.join("; ")}.${gapSentence}`,
          `${refused === null ? "" : `${refused} `}${verifyStatement} The evidence is written but not committed (${verifyPath}; the feature package manifest moved to completed): do not commit it and do not change the tree. ${RERUN_KEEPS_VERIFY} so leave the tree as it is. ${startedNote === null ? 'Tell the human in one line in your chat message how you really started or opened the delivered result and what it showed (or that you could not and why) — do not rerun finish-feature just to add --started-note unless you specifically need that line bound inside a replacement card (pass --started-note "<one line>" on the first close call next time; pass --open-check "<check>" only if a known open check is missing).' : `Your --started-note is already bound into this request (${JSON.stringify(startedNote)}); do not rerun before signing.`} The signature is the PO's, never the agent's: first state signaturePurpose to the PO, then hand the PO awaitSignature.poNow (containing the copy-safe sign-intent block in poCommand, never re-typed or joined into one line -- it signs the request ${requestPath}, shows the feature, the candidate, the open checks and the note, and writes the proof to ${proofPath}). ${proofWaitOrder(root)} Once ${proofPath} is present rerun the identical command with the proof added: ${rerun(again)}${named}${noteArg} --acceptance-proof ${proofPath}. If the human does not accept, no signature is needed: rerun the identical command with ${rerun(again)}${named} --human-decline "<the human's literal answer>"; the feature then returns to a correction round without reopening the design. The signature names this candidate commit and tree: do not commit or change the tree between the signature and the rerun.`,
          { acceptanceRequest: requestPath, poCommand, signaturePurpose: acceptancePurpose, awaitSignature, verify: verifyReport, ...openCheckChecklistOf(askedChecks), ...gapKey, ...readmeAdvKey });
      }
      if (accepted === null) {
        return stopResult("acceptance", "ONESHOT-ACCEPTANCE-REQUIRED", acceptanceQuestion({ featureId, candidate: candidateHead, openChecks: askedChecks, form: yesForm, verifyPassed: true, criticDisposition, proposedFindings: proposedDismissalRows(root) }),
          `${verifyStatement} The evidence is written but not committed (${verifyPath}; the feature package manifest moved to completed): do not commit it. ${RERUN_KEEPS_VERIFY} so leave the tree as it is. In the same message, say in one line how you really started or opened the delivered result and what it showed, whatever kind of result it is, or say plainly that you could not and why, and then also name it with --open-check. Ask the human exactly this one sentence in the chat (reason above), then ${bothWays} If a check you know about is missing from the sentence (for example a real device check), first rerun with --open-check "<check>" so the sentence names it, then ask. The answer is recorded in the feature's acceptance record as an attribution record; nothing is signed.${gaps === null ? "" : ` In that same message name the report-only quality gaps this acceptance accepts: ${gaps.items.join("; ")}.`}`, { verify: verifyReport, ...openCheckChecklistOf(askedChecks), ...gapKey, ...readmeAdvKey });
      }
      // C22 (CGR-06): after the Verify and the package moves, so the Verify ran on the tree the candidate names; the record then travels in the one close commit (specs/<feature>).
      stages.push("acceptance-record");
      const { signed, ...record } = accepted;
      writeAcceptanceRecord({ root, featureId, record: poTestNote === null ? record : { ...record, poTestNote }, ...(deps.nowFn === undefined ? {} : { now: deps.nowFn }) }); decideTriageByAcceptance({ root, featureId, accepted }); // C75 AB: the accepted acceptance decides the dismissals its open checks carry (decision file under evidence/)
      // C33-ACC-S3: a signed acceptance travels with its request and its proof in the feature's evidence folder (the close commit sweeps specs/<feature>); a rerun reads them again where the record is read.
      if (signed !== undefined) { writeRepoJson(root, `${evidenceDir}/${SIGNATURE_EVIDENCE.request}`, signed.request); writeRepoJson(root, `${evidenceDir}/${SIGNATURE_EVIDENCE.proof}`, signed.proof); }
      const criticReports = miniLowRiskSkip ? [] : collectCriticReports({ root, evidenceDir, packet, exportCriticRoundFn: deps.exportCriticRoundFn ?? exportCriticRoundFromJournal });
      const releasedRoundsPath = writeReleasedRoundsRecord({ root, evidenceDir, featureId, writeRepoJson });
      const dispatchProjectionPath = writeDispatchProjection({ root, evidenceDir, featureId, readInputs: deps.closeDispatchInputsFn });
      if (dispatchProjectionPath !== null) stages.push("dispatch-projection");
      const gateChangesRecordPath = writeGateChangesRecord({ root, evidenceDir, listGateChanges: () => command(runner, process.execPath, [COORDINATOR, "gate-changes", "--root", root], "ONESHOT-GATE-CHANGES") });
      if (gateChangesRecordPath !== null) stages.push("gate-changes");
      writeOneShotSbomAndAudit({ root, featureId, runner, evidenceDir, manifest, coreVersion, sbom, criticVerifyLifecycle, criticReports, releasedRoundsPath, dispatchProjectionPath, gateChangesRecordPath, auditRequestPath, miniLowRiskSkip, stages }); // C71 A (W5): always named like the SBOM record: a Verify that left none is then a typed gap in the bundle, never a silent absence
      if (state.continuity !== null && typeof state.continuity === "object") {
        let current = state;
        if (state.continuity.queueHead?.nextAction !== "close") {
          stages.push("result-close-block");
          const blockedAtBlock = resultCloseBlocked(state, resumeLifecycleId);
          if (blockedAtBlock !== null) return blockedAtBlock;
          const result = state.continuity.authority?.result;
          try {
            const flags = ["--feature-id", featureId, "--expected-revision", String(state.continuity.revision), "--result-path", result?.path, "--result-sha256", result?.sha256];
            if (ownerRouteRequired) {
              const route = [OWNER_ROUTE, "run", "--root", root, "--lifecycle", ensureOwnerLifecycle(), "--"];
              const plan = command(runner, process.execPath, [...route, "continuity-result-close-plan", ...flags], "ONESHOT-RESULT-CLOSE-PLAN");
              if (!Array.isArray(plan.applyAction?.argv)) fail("ONESHOT-RESULT-CLOSE-PLAN", "The Result close plan returned no apply action.");
              command(runner, process.execPath, [...route, ...plan.applyAction.argv.slice(1)], "ONESHOT-RESULT-CLOSE-APPLY");
            } else {
              const plan = command(runner, process.execPath, [STATE_WRITER, "continuity-result-close-plan", ...flags], "ONESHOT-RESULT-CLOSE-PLAN");
              command(runner, plan.applyAction?.executable, plan.applyAction?.argv, "ONESHOT-RESULT-CLOSE-APPLY");
            }
          } catch (error) {
            return stopResult("result-close-block", error.refusalCode ?? error.code, withEntryRefusalText(error.message), repairFor(error, resumeLifecycleId));
          }
          current = readFeatureState(root, deps);
        }
        stages.push("close-request");
        writeRepoJson(root, closeRequestPath, { schema: "pipeline.continuity-close.v0", featureId, expectedRevision: current.continuity.revision, result: current.continuity.authority.result, closeEvidence: { path: verifyPath, sha256: sha256Hex(readFileSync(resolve(root, verifyPath))) } });
      }
    } else if (waiveMiniCritic === true) {
      const stop = resolveWaiverOrMissing(); if (stop !== null) return stop;
    } else {
      try { criticVerifyLifecycle = JSON.parse(readFileSync(resolve(root, auditRequestPath), "utf8")).criticVerifyLifecycleId; } catch { criticVerifyLifecycle = undefined; }
      if (!/^[a-f0-9]{64}$/u.test(criticVerifyLifecycle ?? "")) return stopResult("resume", "ONESHOT-RESUME-REQUEST-MISSING", `The audit request ${auditRequestPath} written by the first call is missing or unreadable.`, `rerun without --resume-lifecycle-id to produce it again: ${rerunBase}`);
    }
    // C29 (C2): point A, before the close coordinator starts: the generated evidence (dispatch projection, Critic exports, acceptance, SBOM) is checked while nothing is irreversible.
    if (typeof featureId === "string") {
      writeTrackedCloseEvidenceSnapshot({ root, featureId, handoverPath, architectureImpact, evidenceDir: `specs/${featureId}/evidence`, criticStatus: closedMiniCriticStatus({ root, featureId, state, coordinator: criticVerifyLifecycle !== null ? { featureCloseAudit: true } : undefined, miniLowRiskSkip, miniCriticWaived }), extraRigorEntries: previewPreCloseRigorEntries(root, state, featureId) });
      stages.push("close-postimage-scan");
      const postimageStop = closePostimageScanStop(runner, root, featureId);
      if (postimageStop !== null) return stopResult("close-postimage-scan", "ONESHOT-CLOSE-POSTIMAGE-SECRET", closePostimageScanText(postimageStop), `nothing irreversible was written (the feature is still open). ${POSTIMAGE_REPAIR}; then rerun the identical command: ${rerun(resumeLifecycleId)}`, { postimageScan: postimageStop, ...(resumeLifecycleId === null ? {} : { resumeLifecycleId, next: rerun(resumeLifecycleId) }) });
    }
    stages.push("close");
    let closed;
    try { closed = finishFeature({ rootDir: root, by: actor, architectureImpact, auditRequest: miniLowRiskSkip ? null : auditRequestPath, criticVerifyLifecycle, continuityCloseRequest: state.continuity ? closeRequestPath : null, ...(miniCriticWaived ? { waiveMiniCritic: true } : {}), ...(resumeLifecycleId === null ? {} : { resumeLifecycleId }) }, { ...deps, runCommand: runner, realpathSyncFn: (value) => value }); }
    catch (error) { id = error.lifecycleId ?? id; return stopResult("close", error.refusalCode ?? error.code, error.message, repairFor(error, id), { resumeLifecycleId: id ?? null, next: rerun(id) }); }
    id = closed.lifecycleId;
  }

  // ---- after the close: tracked effects, the one commit, then the freeze and the final gates up to closed-local -------------------------------------------
  const coordinate = (subcommand, values, code) => command(runner, process.execPath, [COORDINATOR, subcommand, ...flagPairs(values)], code);
  const inspect = () => coordinate("inspect", { root, lifecycle: id }, "ONESHOT-INSPECT");
  const transition = (phase, extra = {}) => { const values = { root, lifecycle: id, actor, phase, ...extra }; return applyBound(runner, coordinate("plan-transition", values, "ONESHOT-PLAN"), values, "ONESHOT-APPLY", "apply-transition"); };
  const step = (name, fn) => { stages.push(name); try { return { value: fn() }; } catch (error) { return { stop: stopResult(name, error.refusalCode ?? error.code, error.message, repairFor(error, id), { resumeLifecycleId: id, next: rerun(id) }) }; } };
  let observed = step("inspect", inspect); if (observed.stop) return observed.stop;
  const closedFeatureId = featureId ?? observed.value.identity?.featureId;
  const commitOf = (pathspecs, message, only) => commitPaths({ runner, root, rerunText: rerun(id), sha256Hex, pathspecs, message, only });
  const closedResultPath = state.continuity?.authority?.result?.path
    ?? state.closedFeatures?.findLast((entry) => entry?.id === closedFeatureId)?.continuityClose?.result?.path
    ?? null;
  const externalResultPath = typeof closedResultPath === "string" && !closedResultPath.startsWith(`specs/${closedFeatureId}/`) && existsSync(resolve(root, closedResultPath)) ? closedResultPath : null;
  // C22: the calibrated handover is part of the one close commit when the close rewrote it (CGF-12).
  const commitFacts = () => commitOf([statePath, `specs/${closedFeatureId}`, `audit-bundles/${closedFeatureId}`, ...(externalResultPath === null ? [] : [externalResultPath]), ...(existsSync(resolve(root, handoverPath)) ? [handoverPath] : []),
    // C29 (C2): an ignore line added on the close's postimage stop travels in the same one close commit, so the freeze and the final scan see it.
    ...(existsSync(resolve(root, ".gitleaksignore")) ? [".gitleaksignore"] : []),
    ...(existsSync(resolve(root, "telemetry/costs.md")) ? ["telemetry/costs.md"] : []),
    // C66-CM F28: the backlog items the close wrote for the open minors travel in the same commit (also on a rerun in a new process).
    // (C75 AB: the security dismissals' items are `open-minor-security` items, so this one pathspec carries them too.)
    ...(existsSync(resolve(root, "backlog", "items")) ? ["backlog/items/*-open-minor-*.md"] : [])], `chore(close): close feature ${closedFeatureId}`);
  const closeFollowUp = () => closeFollowUpOf({ root, closedFeatureId, runner, rawGit, common, commitOf, failedText });
  let phase = observed.value.coordinator?.phase;
  if (phase === "feature-close-prepared") {
    const resultPath = closedResultPath ?? `specs/${closedFeatureId}/result.md`;
    let resultBytes = null; try { resultBytes = readFileSync(resolve(root, resultPath)); } catch { resultBytes = null; }
    if (resultBytes === null) return stopResult("tracked-close-finalized", "ONESHOT-RESULT-MISSING", `The Result ${resultPath} is missing.`, `restore it, then rerun the identical command: ${rerun(id)}`, { resumeLifecycleId: id, next: rerun(id) });
    const trackedPath = `specs/${closedFeatureId}/evidence/tracked-close.json`;
    // C22 (CGF-12, CGF-29): the calibrated handover is brought to the closed state by its existing writer (pipeline-state.mjs update-public-handover) BEFORE its bytes are digested, so the handover that is
    // committed no longer reads as active in design or implementation. A project whose handover does not exist, or whose layout the writer cannot update, is never blocked: the result names it.
    let handover = null;
    if (existsSync(resolve(root, handoverPath))) {
      stages.push("update-public-handover");
      const updated = runner(process.execPath, [STATE_WRITER, "update-public-handover"]);
      handover = { path: handoverPath, status: updated?.status === 0 ? "current" : "not-updated", ...(updated?.status === 0 ? {} : { reason: failedText(updated).slice(0, 300) }) };
    }
    // C22 (CGR-22): the minors of the Critic round this close is bound to are what the close leaves open (a later round supersedes an earlier one: the lineage marks carried findings fixed on a pass).
    // They go into the calibrated handover before its digest, so they travel in the one close commit. Never blocks: a packet that cannot be read adds nothing, and the line still reports what is listed.
    const miniCriticStatus = closedMiniCriticStatus({ root, featureId: closedFeatureId, state, coordinator: observed.value?.coordinator, miniLowRiskSkip, miniCriticWaived });
    const isMiniLowRiskSkipped = miniCriticStatus !== null;
    let openMinors = null; let resolvedMinors = 0;
    if (existsSync(resolve(root, handoverPath)) && !isMiniLowRiskSkipped) {
      try {
        const bound = criticPacketId ?? packetOfAuditRequest(`specs/${closedFeatureId}/evidence/audit-request.json`);
        // C72 W3-CL2 (C70): the minors of EVERY Critic round of the feature, not only the bound one; each also becomes one backlog item (C66-CM F28), written before the close commit is read (the pathspec below carries them).
        // C73 G3 (AG3): those a later REVIEWED round of the retained Critic course marked fixed are reconciled away (named in the line below); a minor no passing round resolved stays open.
        const { open: entries, resolved } = reconciledMinorsOfEveryRound({ root, evidenceDir: `specs/${closedFeatureId}/evidence`, featureId: closedFeatureId, bound, readResult: deps.readConsumedCandidateResultFn ?? readConsumedCandidateResult, controlRoot: join(common() ?? root, "agent-pipeline", "critic-packets"), candidateCommit: rawGit(["rev-parse", "HEAD"]), ...(deps.resolveCriticCourseFn === undefined ? {} : { resolveFn: deps.resolveCriticCourseFn }) });
        resolvedMinors = resolved.length;
        if (entries.length > 0) recordEveryRoundMinors({ root, handoverPath, entries });
      } catch { /* the close line below reports only what the handover really lists */ }
    }
    // C67-TD T29, C75 AB (V9): the open items of the recorded acceptance (the pending manual checks, not the standing one; every security dismissal) are tracked too, so they survive the close as backlog items; also in a project with a backlog/ folder and no handover.
    try { recordAcceptanceOpenItems({ root, featureId: closedFeatureId, handoverPath }); } catch { /* the close line below reports only what the handover really lists */ }
    if (existsSync(resolve(root, handoverPath))) openMinors = openMinorsCloseLine(summarizeOpenMinors({ root, handoverPath }), handoverPath, resolvedMinors);
    // C22 (CGR-05): hash what exists. Measured, the project-defined files are the calibrated handover and the telemetry ledger the close-feature skill names (telemetry/costs.md); a project has no defined
    // file for backlog, history or retrospective (the backlog is a directory), so those keep the marked empty digest (PO rule 2026-11-01). Only resultSha256 and pipelineStateSha256 are compared by the coordinator.
    const digestOf = (relative) => { try { return sha256Hex(readFileSync(resolve(root, relative))); } catch { return EMPTY_SHA256; } };
    const telemetryRun = deps.telemetryRunFn !== undefined ? deps.telemetryRunFn(root) : (readCloseTelemetryRunCache(observed.value?.evidenceDirectory, id) ?? telemetryRunFacts(root)); // C74 W4b (C47): reuse close audit cache first, else usage ledger's run facts
    appendCloseTelemetryRow({ root, featureId: closedFeatureId, profile: state.planSubmission?.profile ?? null, criticStatus: miniCriticStatus, telemetryRun });
    const telemetryFacts = telemetryInputFacts(root); // C72 W2-CL (C47): an absent telemetry ledger is said with its reason in the result (the coordinator's evidence keys are closed)
    writeTrackedCloseEvidenceSnapshot({ root, featureId: closedFeatureId, handoverPath, architectureImpact, evidenceDir: `specs/${closedFeatureId}/evidence`, criticStatus: miniCriticStatus, extraRigorEntries: previewPreCloseRigorEntries(root, state, closedFeatureId) });
    if (miniCriticStatus !== null) writeMiniAuditBundleReadme({ root, featureId: closedFeatureId, candidateCommit: rawGit(["rev-parse", "HEAD"]), criticStatus: miniCriticStatus, handoverPath, architectureImpact, evidenceDir: `specs/${closedFeatureId}/evidence` });
    const trackedDigests = { resultSha256: sha256Hex(resultBytes), backlogSha256: EMPTY_SHA256, handoverSha256: digestOf(handoverPath), historySha256: EMPTY_SHA256, telemetrySha256: telemetryFacts.sha256, retrospectiveSha256: EMPTY_SHA256, pipelineStateSha256: sha256Hex(readFileSync(resolve(root, statePath))) };
    writeRepoJson(root, trackedPath, { schema: "pipeline.close-tracked-effects.v1", ...trackedDigests, emptyInputs: Object.keys(trackedDigests).filter((key) => trackedDigests[key] === EMPTY_SHA256).sort() });
    const tracked = step("tracked-close-finalized", () => transition("tracked-close-finalized", { evidence: trackedPath })); if (tracked.stop) return tracked.stop;
    const commit = commitFacts();
    let autoCommitFallbackReason = null;
    if (autoCommit === true) {
      const forceAdd = typeof commit.steps?.[0] === "string" && commit.steps[0].startsWith("git add -f --");
      const autoRes = commit.paths.length === 0 ? { ok: true } : autoCommitCloseOutputsDetailed({ runner, root, paths: commit.paths, message: `${commit.message}\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)`, forceAdd, stages, stageName: "close-auto-committed" });
      if (autoRes.ok) phase = "tracked-close-finalized";
      else autoCommitFallbackReason = { code: autoRes.reasonCode, detail: autoRes.detail };
    }
    if (phase === "feature-close-prepared") {
      return Object.freeze({ schema: "pipeline.one-shot-close.v1", status: "commit-required", featureId: closedFeatureId, lifecycleId: id, resumeLifecycleId: id, stages, commit, ...(autoCommitFallbackReason === null ? {} : { autoCommitFallbackReason }), ...(telemetryFacts.reason === null ? {} : { telemetryEmpty: telemetryFacts.reason }), ...(telemetryRun === null ? {} : { telemetryRun }), ...(handover === null ? {} : { handover }), ...(openMinors === null ? {} : { openMinors }),
        next: rerun(id), message: "Run the commit (the pre-commit hook admits exactly these bytes), then run the next command: it continues to closed-local. Nothing here signs or pushes." });
    }
  }
  if (phase === "tracked-close-finalized") {
    const commit = commitFacts();
    if (commit.paths.length > 0) return stopResult("commit", "ONESHOT-COMMIT-PENDING", `The close outputs are not committed yet: ${commit.paths.join(", ")}`, `${commit.steps.join(" && ")} then rerun the identical command: ${rerun(id)}`, { commit, resumeLifecycleId: id, next: rerun(id) });
    const frozen = step("candidate-frozen", () => transition("candidate-frozen")); if (frozen.stop) return frozen.stop;
    phase = "candidate-frozen";
  }
  if (phase === "candidate-frozen") {
    stages.push("verify-candidate-frozen");
    const frozenArgv = [VERIFY_PRODUCER, "--root", root, "--mode", "candidate", "--out", "evidence/verify-candidate.json", "--reuse-product"];
    let verify = runVerifyWithStaleCleanup({ runner, root, featureId: closedFeatureId, verifyArgv: frozenArgv, isReused: false, stages, failedWithTransientFn: (out) => { const yes = failedWithTransientWindowsOpen(out); if (yes) stages.push("verify-candidate-frozen-rerun"); return yes; } });
    let frozenDirty = false; try { frozenDirty = verify?.status !== 0 && JSON.parse(String(verify?.stdout ?? "")).status === "dirty"; } catch { frozenDirty = false; } // C73 S5a: a dirty tree (a run file the Pipeline wrote itself) is not a red suite: the clean-tree route, never "commit the fix"
    const frozenRoute = frozenDirty ? cleanTreeRoute({ refuses: "the candidate Verify", then: `rerun the identical command: ${rerun(id)}` }) : null;
    if (frozenRoute !== null) return stopResult("verify-candidate-frozen", "ONESHOT-VERIFY-RED", `The candidate Verify reported status dirty: it judges only a committed candidate, and the work tree holds uncommitted paths (${dirtyNamesOf(runner)}; no suite ran).`, frozenRoute, { resumeLifecycleId: id, next: rerun(id) });
    if (verify?.status !== 0) return stopResult("verify-candidate-frozen", "ONESHOT-VERIFY-RED", failedText(verify), `fix what the Verify output names and commit the fix (the freeze renews), then rerun the identical command: ${rerun(id)}`, { resumeLifecycleId: id, next: rerun(id) });
    stages.push("security-scan");
    // C71c + C115 F-06: reuse the frozen HEAD scan when baseline-security just ran fresh and green for this exact HEAD/tree; otherwise run snapshot scan.
    const scan = hasFreshGreenBaselineSecurity({ root, verifyPath: "evidence/verify-candidate.json", headCommit: rawGit(["rev-parse", "HEAD"]), headTree: rawGit(["rev-parse", "HEAD^{tree}"]) }) ? { status: 0 } : runner(process.execPath, [SECURITY_SCAN, "--root", root, "--scan-mode", "snapshot"]);
    if (scan?.status !== 0) return stopResult("security-scan", "ONESHOT-SECURITY-BLOCKING", failedText(scan), `the frozen candidate has a blocking finding: fix it and commit, or put it on the scanner's own ignore route with a reason (see the close-feature skill), then rerun the identical command: ${rerun(id)}; the scan is node ${SECURITY_SCAN} --root ${root}`, { resumeLifecycleId: id, next: rerun(id) });
    const final = step("final-verify-green", () => {
      const head = rawGit(["rev-parse", "HEAD"]); const tree = rawGit(["rev-parse", "HEAD^{tree}"]);
      const directory = observed.value.evidenceDirectory;
      const evidencePath = join(directory, "final-verification.json");
      ensurePrivateDirectory(directory);
      // C29e T4 (PO tile 2026-11-14, Claude run 3 L5): "green" for an empty capability plan reads like every control passed; the record also
      // says what the green result covers, from the same v2 verdict whose digest it binds.
      let coverageDocument = null; try { coverageDocument = JSON.parse(readFileSync(resolve(root, "evidence/security-latest.v2.verdict.json"), "utf8")); } catch { coverageDocument = null; }
      writePrivateJsonAtomic(evidencePath, { schema: "pipeline.close-final-verification.v1", candidateOid: head, candidateTree: tree, verifyStatus: "green", verifySha256: sha256Hex(readFileSync(resolve(root, "evidence/verify-candidate.json"))), securityStatus: "green", securitySha256: sha256Hex(readFileSync(resolve(root, "evidence/security-latest.v2.verdict.json"))), securityCoverage: closeSecurityCoverage(closeSecurityScope(coverageDocument)), ...(() => { const cs = closedMiniCriticStatus({ root, featureId: closedFeatureId, state, coordinator: observed.value?.coordinator, miniLowRiskSkip, miniCriticWaived }); return cs === null ? {} : { criticStatus: cs }; })() });
      // PO tile 2026-11-10: the exact bytes those digests name, kept next to the record: a later scan may overwrite the working-tree files, and the evidence follow-up carries these.
      for (const { source, copy } of Object.values(FOLLOWUP_EVIDENCE)) writeFileSync(join(directory, copy), readFileSync(resolve(root, source)), { mode: 0o600 });
      return transition("final-verify-green", { evidence: evidencePath });
    }); if (final.stop) return final.stop;
    phase = "final-verify-green";
  }
  if (phase === "final-verify-green" || (phase === "cleanup-complete" && observed.value?.coordinator?.cleanup?.status === "uncertain")) {
    const archivedOrphans = (() => { try { return (deps.archiveUnboundOrphansFn ?? archiveUnboundZeroAuthorityOrphans)({ root, actor, commonDir: common(), env: process.env }); } catch { return { archived: 0 }; } })();
    if ((archivedOrphans?.archived ?? 0) > 0) stages.push("archive-unbound-orphans");
    const cleanup = step("cleanup-complete", () => { const driven = coordinate("drive", { root, lifecycle: id, actor, phase: "cleanup-complete", apply: true }, "ONESHOT-CLEANUP"); if (driven?.status !== "applied") fail("ONESHOT-CLEANUP", String(driven?.message ?? `cleanup-complete was not applied (${driven?.status})`)); return driven; }); if (cleanup.stop) return cleanup.stop;
    phase = "cleanup-complete";
  }
  if (phase === "cleanup-complete") { const local = step("closed-local", () => transition("closed-local")); if (local.stop) return local.stop; phase = "closed-local"; }
  if (phase === "closed-local" || phase === "delivered" || phase === "release-eligible" || phase === "promoted") {
    // C22B (CGR-13, CGF-12): the commits of the feature range counted by kind (the commits themselves stay as they are), and the three statuses read from what exists: the coordinator's phase, the acceptance
    // record and the fact that this close never pushes. Neither can block the close: a count that cannot be read is typed unavailable.
    // C31-B4/B8: only the close itself writes and commits the follow-up (a rerun in a later phase leaves it to the push's own follow-up); done BEFORE the commit split is read, so the split counts that commit.
    const followUp = phase === "closed-local" ? closeFollowUp() : null;
    let commits; try { commits = featureRangeCommitSplit({ rootDir: root, featureId: closedFeatureId, runGit: (args) => runner("git", args) }); } catch { commits = { schema: CLOSE_COMMIT_SPLIT_SCHEMA, status: "unavailable", reason: "the range could not be read" }; }
    const { acceptance, closeStatus } = readCloseStatus({ root, closedFeatureId, phase });
    let securityDocument = null; try { securityDocument = JSON.parse(readFileSync(resolve(root, "evidence/security-latest.v2.verdict.json"), "utf8")); } catch { securityDocument = null; }
    const securityScope = closeSecurityScope(securityDocument);
    const securitySentence = describeCloseSecurityScope(securityScope);
    const { remotes, repositoryMode, remoteSetup } = readRepositoryModeFacts({ root, rawGit, declaredRepositoryModeFn: declaredRepositoryMode });
    const knownRemotes = pushRemote === null && pushDestination === null ? remotes : String(rawGit(["remote"]) ?? "").split(/\r?\n/u).map((s) => s.trim()).filter(Boolean);
    const fallbackTarget = (() => {
      let base = null;
      try {
        const req = readJsonFile(root, `specs/${closedFeatureId}/evidence/${SIGNATURE_EVIDENCE.request}`);
        if (req?.schema === MERGED_ACCEPTANCE_REQUEST_SCHEMA && typeof req?.subject?.remote === "string" && typeof req?.subject?.destination === "string") base = { remote: req.subject.remote, destination: req.subject.destination };
      } catch { /* fallback below */ }
      if (base === null) base = fallbackPublicationPushTarget(root, (args) => runner("git", args));
      if (pushRemote === null && pushDestination === null) return base;
      const branch = rawGit(["symbolic-ref", "--short", "-q", "HEAD"]);
      const remote = pushRemote ?? base?.remote ?? (branch ? rawGit(["config", "--get", `branch.${branch}.remote`]) : null) ?? (knownRemotes.length === 1 ? knownRemotes[0] : null);
      const destination = pushDestination ?? base?.destination ?? (branch ? rawGit(["config", "--get", `branch.${branch}.merge`]) : null) ?? (branch ? `refs/heads/${branch}` : null);
      return remote !== null && destination !== null ? { remote, destination } : base;
    })();
    const pushTarget = (() => {
      const target = readPushTargetFacts({ root, rawGit, by, fallbackTarget });
      if (pushRemote === null && pushDestination === null) return target.status === "configured" ? enrichPrFlowPushTarget(root, target, rawGit) : null;
      if (fallbackTarget === null || !knownRemotes.includes(fallbackTarget.remote)) return null;
      return enrichPrFlowPushTarget(root, { status: "configured", remote: fallbackTarget.remote, destination: fallbackTarget.destination, command: `node <plugin-root>/scripts/push-init.mjs --root ${root} --by ${by ?? "<name>"} --remote ${fallbackTarget.remote} --destination ${fallbackTarget.destination}`, probes: "none: read from the repository's own git configuration" }, rawGit);
    })(); // C74 W4b (F:127): the configured push target and the exact push-init command, from local git configuration or explicit overrides
    let dispatchCheckCoverage = null; try { dispatchCheckCoverage = detectUncoveredDispatchChecks(root, { runGit: (args) => runner("git", args) }); } catch { dispatchCheckCoverage = null; }
    let adrCoverage = null; try { adrCoverage = detectMissingProjectAdrs(root); } catch { adrCoverage = null; }
    const adrDrafts = detectOpenAdrDrafts(root); // C71 A (W15): a listing, never a refusal
    const stageZeroWithoutTest = stageZeroCommitsWithoutTest({ root, featureId: closedFeatureId, runner, profile: state.planSubmission?.profile ?? null }); // C67-TD T11 + C112 AGY111-8
    const testFirstOpen = testFirstBriefedWithoutEvidence({ root, featureId: closedFeatureId }), bundleOpenItems = bundleOpenItemsOf({ root, lifecycleId: id }); // C68 D13 T20: a warning, never a refusal; C75 AJ: the build receipt's open items, the same
    const qualityGaps = mergeQualityGaps(qualityGapsOf({ root, stageZero: stageZeroWithoutTest, testFirst: testFirstOpen }), acceptanceQualityGaps({ architectureFitnessGaps: readArchitectureFitnessGaps({ state, featureId: closedFeatureId, extraRigorEntries: previewPreCloseRigorEntries(root, state, closedFeatureId) }).open })); // C73 S5a + C116 P0-4
    let evidenceIgnoreGap = null; try { const ignorePath = resolve(root, ".gitignore"); evidenceIgnoreGap = existsSync(ignorePath) ? projectEvidenceIgnoreFinding(readFileSync(ignorePath, "utf8")) : null; } catch { evidenceIgnoreGap = null; }
    let securityTriageOpen = []; try { securityTriageOpen = securityTriageOpenItems({ projectDir: root }); const undecided = undecidedTriageOpenItem(root); if (undecided !== null) securityTriageOpen = [...securityTriageOpen, undecided]; } catch { securityTriageOpen = []; } // C75 AB: a dismissal no acceptance decided is an open item, never accepted
    const closedCriticStatus = closedMiniCriticStatus({ root, featureId: closedFeatureId, state, coordinator: observed.value?.coordinator, miniLowRiskSkip, miniCriticWaived });
    const readmeAdvisory = readmeFreshnessAdvisory({ root, featureId: closedFeatureId, runner });
    clearUntrackedClosedResumeHint(root, runner, stages); // C116 P1-4b
    const pushEvidenceAuto = phase === "closed-local" && autoCommit === true && followUp?.status !== "written-uncommitted" ? refreshPushEvidenceAtClosedLocal({ runner, root, closedFeatureId, criticPacketId, packetOfAuditRequest, verifyProducer: VERIFY_PRODUCER, securityScan: SECURITY_SCAN, closedCriticStatus, followUpStatus: followUp?.status ?? null, stages }) : null;
    const mergedPushApproved = phase === "closed-local" && followUp?.status !== "written-uncommitted" ? consumeMergedPushAtClosedLocal({ runner, root, closedFeatureId, actor, stateWriter: STATE_WRITER, signatureEvidenceRequest: SIGNATURE_EVIDENCE.request, mergedRequestSchema: MERGED_ACCEPTANCE_REQUEST_SCHEMA, stages }) : null;
    return Object.freeze({ schema: "pipeline.one-shot-close.v1", status: "closed-local", featureId: closedFeatureId, lifecycleId: id, ...(closedCriticStatus === null ? {} : { criticStatus: closedCriticStatus }), stages, closeStatus, securityScope, commits, ...(qualityGaps === null ? {} : { qualityGaps: qualityGaps.items }), ...(stageZeroWithoutTest === null ? {} : { stageZeroWithoutTest }), ...(testFirstOpen === null ? {} : { testFirstOpen }), ...(bundleOpenItems === null ? {} : { bundleOpenItems: bundleOpenItems.items }), ...(repositoryMode === null ? {} : { repositoryMode }), ...(remoteSetup === null ? {} : { remoteSetup }), ...(pushTarget === null ? {} : { pushTarget }), ...(dispatchCheckCoverage === null ? {} : { dispatchCheckCoverage }), ...(adrCoverage === null ? {} : { adrCoverage }), ...(adrDrafts === null ? {} : { adrDrafts }), ...(evidenceIgnoreGap === null ? {} : { evidenceIgnoreGap }), ...(securityTriageOpen.length === 0 ? {} : { securityTriageOpen }), ...(readmeAdvisory === null ? {} : { readmeFreshnessAdvisory: readmeAdvisory }), ...pushEvidenceStep(closedFeatureId),
      ...(pushEvidenceAuto === null ? {} : { pushEvidenceAuto }), ...(mergedPushApproved === null ? {} : { mergedPushApproved }),
      ...(followUp === null ? {} : { followUp }),
      ...(pushEvidenceAuto?.status === "ready" ? { next: mergedPushApproved?.status === "approved" ? "The feature is closed locally, push evidence (evidence/verify-latest.json) is ready at HEAD, and the merged acceptance+push approval is ALREADY recorded. Execute push-init, git push, and publication-readback.mjs record directly now without asking the PO for a second confirmation or signature." : "The feature is closed locally and push evidence (evidence/verify-latest.json) is ready at HEAD. Run push-init to prepare the push." }
        : pushEvidenceAuto?.status === "unavailable" ? { next: `Automatic push-evidence refresh failed (${pushEvidenceAuto.reason ?? pushEvidenceAuto.code ?? "unavailable"}). Resolve the failure, run pushEvidence.command when present to refresh evidence/verify-latest.json at HEAD, then run push-init.` }
        : followUp?.status === "committed" ? { next: "The evidence follow-up is committed. Run pushEvidence.command when it is present: the final Verify at HEAD (pushEvidence) runs AFTER this commit, because the commit moved HEAD; then push-init." }
        : followUp?.status === "written-uncommitted" ? { next: "Commit followUp.commit.steps first, then run pushEvidence.command when it is present: the final Verify at HEAD (pushEvidence) runs AFTER that commit, because the commit moves HEAD; then push-init." } : {}),
      message: `${qualityGaps === null ? "" : `Open quality gaps (report-only, nothing is refused): ${qualityGaps.items.join("; ")}. `}The feature is closed locally. Technical close: ${phase}. Product acceptance: ${acceptance === null ? "not recorded" : "recorded"}. Push: not done by the close. Status: ${closeStatus.statuses.summary}. ${describeCommitSplit(commits)} ${securitySentence}${repositoryMode === null ? "" : ` The calibration still says local-only although a remote exists (${remotes.join(", ")}): ${repositoryMode.next}`}${remoteSetup === null ? "" : ` The project is local-only and has no remote yet (${remoteSetup.status}): ${remoteSetup.next}`}${pushTarget === null ? "" : ` The configured push target ${pushTarget.remote} ${pushTarget.destination} needs no probing (${pushTarget.probes}); the push chain starts with: ${pushTarget.command}.`}${dispatchCheckCoverage === null ? "" : ` ${dispatchCheckCoverage.notice}`}${stageZeroWithoutTest === null ? "" : ` ${stageZeroWithoutTest.notice}`}${testFirstOpen === null ? "" : ` ${testFirstOpen.notice}`}${bundleOpenItems === null ? "" : ` ${bundleOpenItems.notice}`}${adrCoverage === null ? "" : ` ${adrCoverage.notice}`}${adrDrafts === null ? "" : ` ${adrDrafts.notice}`}${evidenceIgnoreGap === null ? "" : ` ${evidenceIgnoreGap.notice}`}${securityTriageOpen.map((line) => ` ${line}`).join("")} Publication, push and release are separate human-gated steps and were not touched. To prepare the push, run pushEvidence.command when it is present, then push-init.${followUp === null ? "" : ` ${closeFollowUpSentence(followUp.status)}`}` });
  }
  return stopResult("inspect", "ONESHOT-PHASE-UNEXPECTED", `The close coordinator is in phase ${phase}, which this command does not continue from.`, `inspect it: node ${COORDINATOR} drive --root ${root} --lifecycle ${id} --actor ${JSON.stringify(actor)}`, { resumeLifecycleId: id });
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.length === 3 && ["--help", "-h"].includes(process.argv[2])) {
  process.stdout.write(`${FINISH_HELP}\n`);
} else if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.slice(2).includes("--one-shot")) {
  // P3: the one agent command. JSON on stdout; the commit steps or the stop with its repair on stderr; exit 2 when stopped.
  try {
    if (process.argv.slice(2).filter((entry) => entry === "--one-shot").length !== 1) fail("FINISH-USAGE", "--one-shot may be given once");
    // C72 W1-F1 (C36): `--full-output` (any position, like --stage) keeps the whole object on stdout; by default stdout is the compact object and the whole result goes to the details file.
    const fullOutput = process.argv.slice(2).includes("--full-output");
    const parsed = parseOneShot(process.argv.slice(2).filter((entry) => entry !== "--full-output"));
    const closed = oneShotClose(parsed);
    const rootReal = realpathSync(resolve(parsed.rootDir));
    const result = parsed.stage ? stageOneShotCommit(rootReal, closed) : closed;
    for (const warning of result.warnings ?? []) process.stderr.write(`finish-feature --one-shot: warning ${warning.code}: ${warning.reason}\n`); // C72 W1-F1 (B20/B23): before anything asks for a signature
    process.stdout.write(`${JSON.stringify(oneShotStdout(rootReal, result, fullOutput))}\n`);
    if (result.status === "stopped") { process.stderr.write(`finish-feature --one-shot: stopped at ${result.stage}: ${result.stop.code}: ${result.stop.reason}\nrepair: ${result.stop.repair}\n${typeof result.poCommand === "string" ? `${result.poCommand}\n` : ""}`); process.exitCode = 2; }
    else if (result.status === "commit-required") { if (result.autoCommitFallbackReason) process.stderr.write(`finish-feature --one-shot: auto-commit fallback (${result.autoCommitFallbackReason.code}): ${result.autoCommitFallbackReason.detail}\n`); process.stderr.write(`finish-feature --one-shot: run the commit, then the next command.\n${(result.commit.steps ?? []).join("\n")}\nnext: ${result.next}\n`); }
    else if (result.status === "declined") process.stderr.write(`finish-feature --one-shot: the acceptance was declined; the feature returns to a correction round. Next, in order:\n${result.next.map((line, index) => `${index + 1}. ${line}`).join("\n")}\n`);
  } catch (error) { process.stderr.write(`finish-feature: ${error?.code ?? "FINISH-ERROR"}: ${error.message}\n`); process.exitCode = 2; }
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const result = finishFeature(parse(process.argv.slice(2)));
    process.stdout.write(`${JSON.stringify(result)}\n`);
    // G20-66: the exact commit of what the close wrote, as the next step (stderr; stdout stays the one JSON object).
    if (result.writerCommit?.status === "armed") process.stderr.write(`${formatWriterCommitNextStep({ ...result.writerCommit, id: "per stage, see writerCommit.stages" }).join("\n")}\n`);
  }
  catch (error) { process.stderr.write(`finish-feature: ${error?.code ?? "FINISH-ERROR"}: ${error.message}${error.lifecycleId ? ` (lifecycle-id: ${error.lifecycleId})` : ""}\n`); process.exitCode = 2; }
}
