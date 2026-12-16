// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-13" (layer 12), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { measureDesignSize } from "../lib/design-size-budget.mjs";
import { featureIdProblem } from "../lib/feature-id.mjs";
import { dirname, join, resolve, sep } from "node:path";
import { DESIGN_REVIEW_OBSERVATION_RUNNERS, isHostObservedDesignReview, parseDesignReviewReceipt } from "../lib/design-review-receipt.mjs";
import { createDesignApprovalBinding, createDesignApprovalRequest } from "../lib/design-approval-binding.mjs";
import { inspectApprovedDesignDecisionBindings } from "../lib/design-decision-bindings.mjs";
import { entryGateRepair, renderImplementationEntryGate, runImplementationEntryGate } from "../lib/implementation-entry-gate.mjs";
import { awaitSignatureFields, readSignatureWaitMode } from "../lib/signed-proof-wait.mjs";
import { fileURLToPath } from "node:url";
import { withGovernanceRetirementScopeLock } from "../lib/governance-scope.mjs";
import { inspectPlanDeliveryHandoff, planHandoffRefusal } from "../lib/plan-handoff-readiness.mjs";
import { observeEnrollmentRetirementIntake, retireEnrollmentIntake, withEnrollmentRetirementIntakeLock, isOwnedOnboardingContinuityCompanionContextHandle, readOnboardingSessionCleanupBinding } from "../lib/onboarding-continuity.mjs";
import { observeEnrollmentRetirementConsent, retireEnrollmentConsent } from "../lib/onboarding-consent-marker.mjs";
import { retirementArchiveEntry, prepareEnrollmentRetirement, advanceEnrollmentRetirement, bindEnrollmentFreshConsent, retirementResult } from "../lib/enrollment-retirement-coordinator.mjs";
import { inspectArchitectureEntryReadiness, summarizePlanningDecisionApplicability } from "../lib/architecture-entry-readiness.mjs";
import { inspectArchitectureDesign } from "../lib/architecture-design.mjs";
import { previewArchitectureBoundaries } from "./architecture-boundary-check.mjs";
import { renderPoTerminalCommand } from "../lib/copy-safe-command.mjs";
import { signatureHandoverPurpose } from "../lib/critical-action-approval-card.mjs";
import { cancelMixedPlanState, cancelSubmittedPlan, derivePlanLifecycle, enterPlanImplementation, retireEnrollmentPlan, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { clearGateEstimateForMutation } from "../lib/gate-estimate.mjs";
import { CLOSED_BLOCK_BEGIN, CLOSED_BLOCK_END, closedHandoverLines } from "../lib/close-acceptance-record.mjs";
import { parseStrictJson } from "../lib/governance-event.mjs";
import { custodyInspectionStats } from "../lib/worktree-lifecycle.mjs";
import { inspectSourceOwnedCurrentAuthorityContext } from "../lib/session-requester-bridge.mjs";
import { readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { nativeObservationStats } from "../lib/windows-private-state.mjs";
import { nativeAuthorityStats } from "../lib/windows-owned-authority-backend.mjs";
import { prepareCalibrationVerifyCommitTransition, completeCalibrationVerifyCommitTransition, abandonCalibrationVerifyCommitTransition, rollbackCalibrationVerifyCommitTransition, inspectCommittedCalibrationVerifyLayout, inspectReplayableCalibrationVerifyLayout, inspectCurrentCalibrationVerifyReady, configureVerifyRepair } from "../lib/calibration-verify-commit-transition.mjs";
import { SCHEMA_ID, classifyVerifyCommand, isBlank, parseExactFlags, readState, statePath } from "../lib/pipeline-state-core.mjs";
import { sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { PLAN_PRESENTATION_DESIGN_SCHEMA, PLAN_PRESENTATION_SCHEMA, SHA256_RE, buildMiniPlanApprovalRequest, designWorkflowGitCandidate, isLateVerifyRecoveryLifecycle, observeDesignApprovalRequest, writeMiniPlanApprovalRequest } from "../lib/pipeline-state-plan-approval-core.mjs";
import { stateAuthorityFailure } from "../lib/pipeline-state-authority-core.mjs";
import { acquireContinuityLock } from "../lib/pipeline-state-authority-lock-core.mjs";
import { ACTIVE_FEATURE_PHASES, advanceRegisteredPackageToImplementing, printVerificationTierCommit, psFacadeOps } from "./pipeline-state-c34-1.mjs";
import { sameJson, stateWriteSucceeded } from "./pipeline-state-c34-2.mjs";
import { parseAllowedOptionalFlags, readCalibrationVerifyStatus, writeCalibrationVerifyCommand } from "./pipeline-state-c34-4.mjs";
import { inspectSelectedPlanProfile, securityScannerEntryCheck } from "./pipeline-state-c34-5.mjs";
import { runApproveResidualAcceptance, runConfigureVerifyReplace } from "./pipeline-state-c34-11.mjs";
import { verifyCommandConfigurationProblem } from "../lib/verify-command-preflight.mjs";
import { beforeSignatureEntryGate, enrollmentJournal, enrollmentPublishArchive, enrollmentPublishJournal, enrollmentReadArchive, enrollmentTransactionPaths, retirementReadFile } from "./pipeline-state-c34-12.mjs";

function enrollmentStateSnapshot(root){
 const path=statePath(root),bytes=retirementReadFile(path,1048576);
 if(bytes===null)return {slot:'state',path,bytes:null,identity:null,state:null};
 const state=parseStrictJson(bytes.toString('utf8')),read=readState(root);
 if(read.status!=='ok'||sha256CanonicalJson(state)!==sha256CanonicalJson(read.state))throw Error('ER-STATE-MALFORMED');
 const st=lstatSync(path);return {slot:'state',path,bytes,identity:{dev:String(st.dev),ino:String(st.ino)},state};
}

export function runEnrollmentRetirement(sub,rest){
 const flags=parseExactFlags(rest,new Set(['root','scope-key','barrier-sha256','by']));
 if(!flags.ok||Object.keys(flags.value).length!==4)return 2;
 const root=resolve(flags.value.root),scopeKey=flags.value['scope-key'],barrierSha256=flags.value['barrier-sha256'],by=flags.value.by;
 if(!SHA256_RE.test(scopeKey??'')||!SHA256_RE.test(barrierSha256??'')||isBlank(by)||by.length>256||/[\x00-\x1f]/u.test(by)||realpathSync(root)!==root)return 2;
 try{
  const prior=enrollmentJournal(root),resumeActive=sub==='activate-enrollment'?prior.value?.activeScopeSha256:null;
  return withGovernanceRetirementScopeLock({rootDir:root,scopeKey,barrierSha256,activeScopeSha256:resumeActive},scope=>{
   return withEnrollmentRetirementIntakeLock({rootDir:root},capability=>{
   const lock=acquireContinuityLock(root,'pipeline-enrollment-retirement-v1');if(!lock.ok)return 2;
   try{
    let current=enrollmentJournal(root),journal=current.value,raw=current.raw;
    const publish=next=>{raw=enrollmentPublishJournal(root,raw,next,lock.ownerNonce);journal=next;};
    if(journal!==null&&journal.phase!=='active'&&(journal.barrierSha256!==barrierSha256||journal.scopeKey!==scopeKey))throw Error('ER-PENDING-DRIFT');
    if(sub==='retire-enrollment'&&(journal===null||journal.phase==='active')){
     if(scope.state!=='declined')throw Error('ER-DECLINED-REQUIRED');
     const state=enrollmentStateSnapshot(root),intake=observeEnrollmentRetirementIntake({rootDir:root}),consent=observeEnrollmentRetirementConsent({rootDir:root});
     const prepared=prepareEnrollmentRetirement({root,rootIdentity:scope.rootIdentity,commonIdentity:scope.commonIdentity,scopeKey,barrierSha256,priorGenerationSha256:journal?.generationSha256??null,by,at:new Date().toISOString(),entries:[retirementArchiveEntry(state),retirementArchiveEntry({slot:'intake',...intake}),retirementArchiveEntry({slot:'consent',...consent})]});
     const paths=enrollmentTransactionPaths(root,true);enrollmentPublishArchive(paths,prepared.archive,lock.ownerNonce);publish(prepared.journal);
    }
    if(journal===null||journal.scopeKey!==scopeKey||JSON.stringify(journal.rootIdentity)!==JSON.stringify(scope.rootIdentity)||JSON.stringify(journal.commonIdentity)!==JSON.stringify(scope.commonIdentity))throw Error('ER-GENERATION-BINDING');
    const archive=enrollmentReadArchive(enrollmentTransactionPaths(root),journal);
    const archived=slot=>archive.entries.find(e=>e.slot===slot);
    if(sub==='activate-enrollment'){
     if(journal.phase==='active'){console.log(JSON.stringify(retirementResult(journal,'active')));return 0;}
     if(journal.phase!=='pending')throw Error('ER-NOT-RETIRED');
     const state=enrollmentStateSnapshot(root),life=state.state===null?null:derivePlanLifecycle(state.state);
     if((journal.retiredStateSha256!==null&&(state.bytes===null?null:sha256Bytes(state.bytes))!==journal.retiredStateSha256)||(life!==null&&(!life.ok||life.approvalCurrent||life.submissionCurrent)))throw Error('ER-STATE-REACTIVATION');
     const intake=observeEnrollmentRetirementIntake({rootDir:root});
     const bound=bindEnrollmentFreshConsent(journal,intake.value,intake.sha256),expected=sha256Bytes(Buffer.from(scope.activePostimage({by:journal.by,at:journal.at})));
     if(journal.activeScopeSha256!==null&&journal.activeScopeSha256!==expected)throw Error('ER-ACTIVATION-CAS');
     publish({...bound,activeScopeSha256:expected});
     if(scope.state!=='active')scope.activate({by:journal.by,at:journal.at,expectedSha256:expected});
     publish(advanceEnrollmentRetirement(journal,{phase:'active',postimageSha256:expected}));
     console.log(JSON.stringify(retirementResult(journal,'active')));return 0;
    }
    if(journal.phase==='prepared'){
     const state=enrollmentStateSnapshot(root),entry=archived('state');
     if(state.bytes===null){if(entry.sha256!==null)throw Error('ER-STATE-MISSING');publish(advanceEnrollmentRetirement(journal,{phase:'state-retired'}));}
     else{
      const planned=retireEnrollmentPlan({state:state.state,expectedStateSha256:sha256CanonicalJson(state.state),by:journal.by,at:journal.at});if(!planned.ok)throw Error(planned.code);
      const post=planned.replay?planned.state:clearGateEstimateForMutation({...planned.state,updatedAt:journal.at});
      const archiveState=entry.bytesBase64===null?null:parseStrictJson(Buffer.from(entry.bytesBase64,'base64').toString('utf8'));
      if(archiveState===null)throw Error('ER-STATE-APPEARED');
      const original=retireEnrollmentPlan({state:archiveState,expectedStateSha256:sha256CanonicalJson(archiveState),by:journal.by,at:journal.at});if(!original.ok)throw Error(original.code);
      const expected=original.replay?archiveState:clearGateEstimateForMutation({...original.state,updatedAt:journal.at});
      if(sha256Bytes(state.bytes)!==entry.sha256&&sha256CanonicalJson(state.state)!==sha256CanonicalJson(expected))throw Error('ER-STATE-CAS');
      if(sha256Bytes(state.bytes)===entry.sha256&&!planned.replay){const result=psFacadeOps.writeState(root,undefined,state.state,{reuseLock:lock,requirePhysicalReadback:true,transition:()=>({...planned,state:post}),beforeCommit:()=>({ok:sha256Bytes(retirementReadFile(statePath(root)))===entry.sha256})});if(!stateWriteSucceeded(result))throw Error('ER-STATE-WRITE');}
      const readback=enrollmentStateSnapshot(root),lifecycle=derivePlanLifecycle(readback.state);if(!lifecycle.ok||lifecycle.approvalCurrent||lifecycle.submissionCurrent||sha256CanonicalJson(readback.state)!==sha256CanonicalJson(expected))throw Error('ER-STATE-READBACK');
      publish(advanceEnrollmentRetirement(journal,{phase:'state-retired',postimageSha256:sha256Bytes(readback.bytes)}));
     }
    }
    if(journal.phase==='state-retired'){const result=retireEnrollmentIntake({rootDir:root,generationSha256:journal.generationSha256,expectedSha256:archived('intake').sha256,at:journal.at,capability});publish(advanceEnrollmentRetirement(journal,{phase:'intake-retired',postimageSha256:result.sha256}));}
    if(journal.phase==='intake-retired'){retireEnrollmentConsent({rootDir:root,expectedSha256:archived('consent').sha256});publish(advanceEnrollmentRetirement(journal,{phase:'consent-retired'}));}
    if(journal.phase==='consent-retired'){
     const state=enrollmentStateSnapshot(root),intake=observeEnrollmentRetirementIntake({rootDir:root}),consent=observeEnrollmentRetirementConsent({rootDir:root});
     if((state.bytes===null?null:sha256Bytes(state.bytes))!==journal.retiredStateSha256||intake.sha256!==journal.retiredIntakeSha256||consent.sha256!==null)throw Error('ER-RETIRED-POSTIMAGES');
     publish(advanceEnrollmentRetirement(journal,{phase:'pending'}));
    }
    if(journal.phase!=='pending')throw Error('ER-PHASE');
    // No retirement step runs on a pending replay: freshly collected consent survives.
    console.log(JSON.stringify(retirementResult(journal,'retired')));return 0;
   }finally{psFacadeOps.releaseContinuityLock(lock);}
   });
  });
 }catch(error){console.error(`Enrollment retirement refused: ${error.code??error.message}`);return 2;}
}

/**
 * W6: the explicit `update-public-handover` also keeps the handover's "## Current state" section consistent with the "## Next
 * action" block it just updated, and dates the handover. Two managed lines lead the section: a `**Last updated:** YYYY-MM-DD` date
 * (the field the bootstrap confirmation line prints) and the same `**Lifecycle phase:**` marker the Next action block carries. The
 * generated kickoff sentence "Feature `id` is active in <phase>" follows the phase for the same feature. Everything else in the
 * section stays byte for byte. A handover without that section is not touched. Returns "updated", "current" or "absent".
 */
export function syncPublicCurrentState(dir, state, handoverPath, nowIso) {
  const path = join(dir, handoverPath);
  let markdown;
  try { markdown = readFileSync(path, "utf8"); } catch { return "absent"; }
  const lines = markdown.split("\n");
  const start = lines.findIndex(line => line.trim() === "## Current state");
  if (start < 0) return "absent";
  const following = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  const end = following < 0 ? lines.length : following;
  const feature = state?.activeFeature;
  const active = feature && typeof feature.id === "string" && typeof feature.phase === "string";
  const marker = active ? `**Lifecycle phase:** feature \`${feature.id}\` · phase \`${feature.phase}\`` : "**Lifecycle phase:** no active feature";
  const date = String(nowIso ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return "absent";
  // C22 (CGF-12, CGF-29): with no active feature and a closed one, the section states the closed-local state, the candidate and, as three different facts, the technical close, the product acceptance and the push
  // (generated lines between their own markers, from the feature's package and acceptance record). The stale "is active in <phase>" sentence of that feature goes; a new active feature removes the block.
  const closedId = !active && /^[a-z][a-z0-9-]{2,63}$/u.test(state?.closedFeatures?.at?.(-1)?.id ?? "") ? state.closedFeatures.at(-1).id : null;
  const closedIds = new Set([...(Array.isArray(state?.closedFeatures) ? state.closedFeatures.map((entry) => entry?.id) : []), closedId].filter((id) => typeof id === "string" && /^[a-z][a-z0-9-]{2,63}$/u.test(id) && id !== feature?.id));
  const closedEntry = closedId === null ? null : state.closedFeatures.at(-1);
  const publicClosedEntry = closedEntry && typeof closedEntry === "object"
    ? {
      ...closedEntry,
      ...(typeof closedEntry.closedBy === "string" && closedEntry.closedBy.trim() !== ""
        ? { closedBy: ["PO", "Maintainer"].includes(closedEntry.closedBy.trim()) ? closedEntry.closedBy.trim() : "PO" }
        : {}),
    }
    : closedEntry;
  const closedLines = closedId === null ? null : closedHandoverLines(dir, closedId, publicClosedEntry);
  const cr = markdown.includes("\r\n") ? "\r" : "";
  const sectionLines = lines.slice(start + 1, end); const blockFrom = sectionLines.findIndex(line => line.trim() === CLOSED_BLOCK_BEGIN);
  const blockTo = blockFrom < 0 ? -1 : sectionLines.findIndex((line, index) => index > blockFrom && line.trim() === CLOSED_BLOCK_END);
  const withoutBlock = blockFrom >= 0 && blockTo >= 0 ? [...sectionLines.slice(0, blockFrom), ...sectionLines.slice(blockTo + 1)] : sectionLines;
  const body = withoutBlock
    .filter(line => !line.startsWith("**Lifecycle phase:**") && !line.startsWith("**Last updated:**"))
    .filter(line => closedId === null || new RegExp(`^Feature \`${closedId}\` is active in [a-z-]+( \\(PO profile: \`[^\`]+\`\\))?\\.\\r?$`, "u").exec(line) === null)
    .filter(line => { const m = /^(?:PRD|Technical specification|Design input this package was promoted from):\s+.*\bspecs\/([a-z][a-z0-9-]{2,63})\//u.exec(line); return m === null || !closedIds.has(m[1]); })
    .map(line => {
      const match = active ? /^Feature `([^`]+)` is active in [a-z-]+( \(PO profile: `[^`]+`\))?\.$/u.exec(line) : null;
      return match !== null && match[1] === feature.id ? `Feature \`${feature.id}\` is active in ${feature.phase}${match[2] ?? ""}.` : line;
    });
  while (body.length > 0 && body[0] === "") body.shift();
  const closedBlock = closedLines === null ? [] : [CLOSED_BLOCK_BEGIN + cr, ...closedLines.map(line => line + cr), CLOSED_BLOCK_END + cr, ""];
  const rebuilt = [...lines.slice(0, start + 1), "", `**Last updated:** ${date}`, marker, "", ...closedBlock, ...body, ...(body.length === 0 ? [""] : []), ...lines.slice(end)].join("\n");
  if (rebuilt === markdown) return "current";
  try { writeFileSync(path, rebuilt, "utf8"); } catch { return "absent"; }
  return "updated";
}

// The refusal line of the state authority route. A typed error (string reason) prints exactly as before; an error
// without one names its class, message and at most two bare frames instead of hiding behind the default code.
// Diagnostics only: the elapsed time is appended after the repair sentence.
export function authorityRefusalFrames(error) {
  const frames = [];
  for (const line of String(error?.stack ?? "").split("\n")) {
    const match = /^\s*at (?:(.+?) \()?(.+?):(\d+):\d+\)?\s*$/u.exec(line);
    if (!match) continue;
    const file = match[2].replace(/^file:\/\/\/?/u, "").split(/[\\/]/u).pop();
    const fn = (match[1] ?? "<anonymous>").replace(/[\\/]/gu, "_");
    frames.push(`${fn} (${file}:${match[3]})`);
    if (frames.length === 2) break;
  }
  return frames;
}

export const STATE_AUTHORITY_OWNER_CLAIM_WHY = Object.freeze({
  "PS-AUTHORITY-OWNER-INVALID": "the claim of the State writer's owner slot had the wrong shape",
  "PS-AUTHORITY-OWNER-FOREIGN": "the claim of the State writer's owner slot came from another file than this plugin's State writer",
  "PS-AUTHORITY-OWNER-CONFLICT": "a different State writer had already claimed the owner slot in this process",
});

// G20-66: the sanctioned writers whose protected output (State, lifecycle, audit bundle, result) their own commit must be able
// to publish without a human-guard-override signature. After a successful run each arms the commit of exactly the files it
// wrote (lib/writer-commit-capability.mjs) and prints that commit as its next step on stderr.
// ADR-0096: materialize-architecture writes the fitness model (GS-17) and arms that commit through the closed writer map.
export const WRITER_COMMIT_COMMANDS = new Set(["approve-plan", "close-feature", "materialize-architecture"]);

// Opt-in (PIPELINE_AUTHORITY_TRACE=1) one-line trace on stderr: counts and milliseconds of git reads (custody
// inspections) and of native Windows spawns. Diagnostics only; nothing is printed when the variable is unset.
export function writeAuthorityTrace(elapsedMs, outcome) {
  console.error(`AUTHORITY-TRACE ${JSON.stringify(buildAuthorityTrace(elapsedMs, outcome))}`);
}

// Pure builder of the trace object (exported for the memo-counter case). `authorityMemo` was added to
// pipeline.authority-trace.v1 as a compatible extra key; every existing key keeps its meaning.
export function buildAuthorityTrace(elapsedMs, outcome) {
  const custody = custodyInspectionStats(), observed = nativeObservationStats(), authority = nativeAuthorityStats();
  const trace = {
    schema: "pipeline.authority-trace.v1",
    elapsedMs,
    custodyInspections: { count: custody.count, ms: custody.ms, maxMs: custody.maxMs },
    nativeObservations: {
      count: observed.count + authority.count,
      ms: observed.ms + authority.ms,
      maxMs: Math.max(observed.maxMs, authority.maxMs),
      failed: observed.failed + authority.failed,
      byOperation: authority.byOperation,
    },
    authorityMemo: {
      hits: Number.isInteger(authority.authorityMemoHits) ? authority.authorityMemoHits : 0,
      misses: Number.isInteger(authority.authorityMemoMisses) ? authority.authorityMemoMisses : 0,
      size: Number.isInteger(authority.authorityMemoSize) ? authority.authorityMemoSize : 0,
    },
    outcome,
  };
  return trace;
}

export function retainOwnedLiveDiscardBinding(dir, base) {
  const frame = psFacadeOps.currentPortFrame();
  if (!frame?.executingCompanion || frame.sub !== "discard-feature") return false;
  const data = frame.executingCompanion;
  if (data.entry !== "discard-feature" || data.frame !== frame
    || !isOwnedOnboardingContinuityCompanionContextHandle(data.contextHandle,{repository:frame.repository,entry:data.entry})) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS","discard-owning-context-changed");
  }
  const current = inspectSourceOwnedCurrentAuthorityContext({repository:frame.repository});
  const binding = readOnboardingSessionCleanupBinding({rootDir:dir});
  const requester = current.currentRequester;
  const tuple = requester && {sessionId:requester.sessionId,descriptorSha256:requester.descriptorSha256};
  if (current.status !== "bound" || !tuple || binding.status !== "bound"
    || binding.root !== frame.repository.primaryRoot
    || binding.stateSha256 !== sha256Bytes(readFileSync(statePath(dir)))
    || sha256CanonicalJson(binding.sessionCleanup) !== sha256CanonicalJson(tuple)) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS","discard-original-live-binding-changed");
  }
  return true;
}

/**
 * D247 (PO tile 2026-11-13, label per runner): the present-plan line that names how one review round's reviewer model is
 * known -- observed by the host, or unobserved on a runner with no observation route. Read from the receipt file itself; an
 * unreadable receipt prints nothing here (the entry gate has already refused anything that matters).
 */
function designReviewObservationLine(dir, receiptPath) {
  try {
    const parsed = parseDesignReviewReceipt(readFileSync(join(dir, receiptPath)));
    if (!parsed.ok) return null;
    const receipt = parsed.receipt;
    const head = `Reviewer model: ${receiptPath} (round ${receipt.round}, ${receipt.reviewer.runner})`;
    if (isHostObservedDesignReview(receipt)) return `${head}: ${receipt.reviewer.model}, ${receipt.reviewerObservation.assurance} -- observed by the host, not attested by the provider.`;
    const why = DESIGN_REVIEW_OBSERVATION_RUNNERS.includes(receipt.reviewer.runner)
      ? "not observed by the host" : `unobserved -- this runner has no host observation route; the receipt names ${receipt.reviewer.model}`;
    return `${head}: ${why}.`;
  } catch { return null; }
}

export function handleStateVerb_0(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const id = flags.id;
      const planPath = flags["plan-path"];
      if (isBlank(id) || isBlank(planPath)) {
        console.error('Error: set-feature requires --id <id> and --plan-path <path> (both non-empty).');
        return 2;
      }
      const idProblem = featureIdProblem("--id", id);
      if (idProblem) {
        console.error(`Error: set-feature ${idProblem}`);
        return 2;
      }
      const hasActiveContinuity = base.continuity !== undefined
        && !(base.continuity.revision === 0
          && (base.activeFeature?.phase === "design" || base.activeFeature?.phase === undefined)
          && base.continuity.authority?.result === null
          && (base.continuity.queueHead?.dispatch === null || base.continuity.queueHead === null));
      if (hasActiveContinuity) {
        console.error("Error: set-feature cannot replace an active continuity feature; close it through the revision/evidence-bound close gate first.");
        return 2;
      }
      const timestamp = now();

      let prdSha256 = null;
      let specSha256 = null;
      let resolvedSpecPath = flags["spec-path"] ?? (dirname(planPath) === "." ? "spec.md" : join(dirname(planPath), "spec.md").split(sep).join("/"));

      const auth = poGateAuthority({ repoRoot: dir });
      if (auth?.ok && auth.value?.planPath === planPath) {
        resolvedSpecPath = auth.value.specPath;
        prdSha256 = auth.value.planSha256;
        specSha256 = auth.value.specSha256;
      }
      const readFile = deps.readFile ?? readFileSync;
      if (!prdSha256) {
        try {
          const content = readFile(resolve(dir, planPath));
          prdSha256 = createHash("sha256").update(content).digest("hex");
        } catch {
          prdSha256 = "0".repeat(64);
        }
      }
      if (!specSha256) {
        try {
          const content = readFile(resolve(dir, resolvedSpecPath));
          specSha256 = createHash("sha256").update(content).digest("hex");
        } catch {
          specSha256 = "0".repeat(64);
        }
      }

      const initialContinuity = {
        schema: "pipeline.continuity.v0",
        featureId: id,
        revision: 0,
        runtime: {
          humanFacingLanguage: "en",
          activeDuty: "Coordinator",
          sessionCleanup: null,
        },
        authority: {
          prd: { path: planPath, sha256: prdSha256 },
          spec: { path: resolvedSpecPath, sha256: specSha256 },
          result: null,
        },
        queueHead: {
          packageId: "continuity-adoption",
          actionId: "review-active-feature",
          nextAction: "review",
          productRetryCount: 0,
          environmentRerouteCount: 0,
          dispatch: null,
        },
        blocker: null,
        acknowledgedFinal: null,
        resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" },
        recovery: null,
        decisionTxn: null,
        closeTransition: null,
        capacity: {
          concurrencyLimit: 4,
          reservedCriticSlots: 1,
          reservedRecoverySlots: 1,
          fallbackPolicy: "defer",
        },
      };

      const next = {
        ...base,
        schema: SCHEMA_ID,
        activeFeature: { id, planPath, phase: "design" },
        planApproved: false,
        continuity: initialContinuity,
        updatedAt: timestamp,
      };
      delete next.planApproval;
      delete next.miniPlanApproval;
      delete next.planRevocation;
      delete next.planSubmission;
      delete next.planInvalidation;
      delete next.planCancellation;
      delete next.planMixedStateRecovery;
      if (Array.isArray(base.closedFeatures) && base.closedFeatures.length > 0) {
        delete next.selectedProfile;
        delete next.poGateAcknowledgement;
      }
      delete next.phase; // F1 fix: strip any legacy top-level `phase` left over from a
      // pre-fix file -- phase now lives exclusively at activeFeature.phase.
      if (!stateWriteSucceeded(psFacadeOps.writeState(dir, next, base))) {
        return 2;
      }
      psFacadeOps.syncNextActionDocs(dir, next);
      console.log(`Feature "${id}" set. Plan path: ${planPath}. planApproved=false, phase="design".`);
      return 0;
    }

}

export function handleStateVerb_2(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const phase = flags.phase;
      if (!ACTIVE_FEATURE_PHASES.has(phase)) {
        console.error('Error: set-phase requires --phase <design|implementation>.');
        return 2;
      }
      const entrySelection = phase === "implementation" ? inspectSelectedPlanProfile(dir, base) : { ok: true };
      const entrySelectionRefusal = entrySelection.ok ? null : `set-phase implementation refused (${entrySelection.code}); persisted profile authority must agree before implementation.`;
      const lifecycle = derivePlanLifecycle(base);
      if (!lifecycle.ok || lifecycle.status === null) {
        console.error(`Error: set-phase rejected invalid lifecycle state (${lifecycle.code}).`);
        return 2;
      }
      if (phase === "design") {
        if (base.activeFeature.phase !== "design" || !new Set(["draft", "awaiting-approval"]).has(lifecycle.status)) {
          console.error("Error: use reopen-design --by <name> before leaving an approved or implementing lifecycle; that is the PO's own step, in the PO's own terminal (preview it with --dry-run). A Spec correction during implementation needs no reopen: use a Spec addendum (ADR-0095).");
          return 2;
        }
        console.log('Phase already "design"; zero-write replay accepted.');
        return 0;
      }
      if (lifecycle.status === "implementing" && flags["verify-command"] !== undefined) {
        if (entrySelectionRefusal !== null) { console.error(`Error: ${entrySelectionRefusal}`); return 2; }
        // A stopped phase writer may have committed State already. Re-enter the
        // current configured-command Source route; no old journal supplies State.
        return psFacadeOps.runStateSource(["configure-verify","--verify-command",flags["verify-command"]],
          {...deps,sourceBoundary:sCtx.getSourceBoundary()});
      }
      if (lifecycle.status === "implementing" && flags["verify-command"] === undefined) {
        if (entrySelectionRefusal !== null) { console.error(`Error: ${entrySelectionRefusal}`); return 2; }
        console.log('Phase already "implementation"; zero-write replay accepted.');
        return 0;
      }
      // NVA-CF-VERIFYDEADLOCK: a requested command uses the guarded calibration
      // transition under the State writer's validated, lock-held companion step.
      // Without a command, an already configured or baseline-only contract can
      // enter implementation; release readiness still checks the latter.
      const requestedVerifyCommand = flags["verify-command"];
      if (requestedVerifyCommand !== undefined && classifyVerifyCommand(requestedVerifyCommand) !== "configured") {
        console.error('Error: --verify-command must be a real, non-blank verification command -- not the plugin\'s UNCONFIGURED_VERIFY placeholder text.');
        return 2;
      }
      if (requestedVerifyCommand !== undefined) {
        const verifyProblem = verifyCommandConfigurationProblem(requestedVerifyCommand, dir);
        if (verifyProblem !== null) { console.error(verifyProblem); return 2; }
      }
      let calibrationNeeded = false;
      let architecture = null;
      // The entry gate (PO 2026-11-08): every condition of the implementation phase, all open points in one output, nothing written before it is clear.
      const implementationEntry = runImplementationEntryGate({ stage: "before-implementation", checks: [
        { id: "security-scanners", run: () => securityScannerEntryCheck(dir, deps) },
        { id: "profile", run: () => (entrySelectionRefusal === null ? null : { code: entrySelection.code, text: entrySelectionRefusal }) },
        { id: "architecture-entry", run: () => {
          architecture = (deps.architectureEntryReadiness ?? inspectArchitectureEntryReadiness)({
            rootDir: dir,
            taskScope: base.activeFeature?.planPath ?? null,
            now: new Date(now()),
            deps: { inspectArchitectureDesign: (root, scope) => inspectArchitectureDesign(root, scope, {
              gitCandidate: deps.gitCandidate,
              trustedAdvisorExecutablePath: deps.trustedAdvisorExecutablePath,
              verifyReadinessExecution: deps.verifyDesignReadinessHostExecution,
            }) },
          });
          return architecture.status === "ready" ? null : { code: architecture.code, text: `set-phase implementation refused (${architecture.code}); ${architecture.message}` };
        } },
        { id: "calibration", run: () => {
          if (requestedVerifyCommand === undefined) {
            const verifyStatus = readCalibrationVerifyStatus(dir);
            return new Set(["configured", "baseline-only"]).has(verifyStatus.status) ? null : { code: "VERIFY-COMMAND-UNCONFIGURED",
              text: `set-phase implementation refused -- project/pipeline.json's verify command is still ${verifyStatus.status === "missing" ? "missing" : "the seeded UNCONFIGURED_VERIFY placeholder"}. Supply the project's real verification command with set-phase --phase implementation --verify-command "<command>" (for example its test suite) before entering implementation.` };
          }
          // Early read-only diagnosis. The writer rechecks all of this under its
          // lock before either companion or State mutation.
          const committed = inspectReplayableCalibrationVerifyLayout({rootDir:dir,verifyCommand:requestedVerifyCommand,phaseEntry:true});
          if (["baseline-only","partial-current","configured-current","committed-configured"].includes(committed.status)) {
            calibrationNeeded = committed.status !== "committed-configured";
            return null;
          }
          // G20-51 (live Claude greenfield 2026-11-07): the preflight reads the accepted delivery contract, so an unregistered
          // envelope surfaces here as CAC-*. The generic calibration text sent the agent to commit calibration files that were
          // already committed, twice; name the registration step instead (agent work, no PO step).
          if (["CAC-REGISTRATION-INVALID","CAC-ENVELOPE-UNAVAILABLE"].includes(committed.code)) {
            const register = `node ${fileURLToPath(new URL("./register-feature-package.mjs", import.meta.url))} --root ${dir}`;
            return { code: committed.code, text: `set-phase implementation refused (${committed.code}): the approved plan's accepted delivery contract is not registered in the feature manifest (specs/<feature>/lifecycle.json). State and calibration unchanged.\nRepair (agent, no PO step): run \`${register}\`, commit exactly the commitPaths it prints (alone, in one commit), then rerun this set-phase command unchanged.` };
          }
          return { code: committed.code ?? committed.status, text: `set-phase implementation refused calibration commit preflight (${committed.code ?? committed.status}); State and calibration unchanged. Commit the baseline calibration through normal hooks, then retry.` };
        } },
        { id: "model-policy-binding", run: () => {
          if (!base.planApproval?.designApprovalBinding) return null;
          const modelPolicy = inspectApprovedDesignDecisionBindings({ rootDir: dir, area: "model-policy" });
          return modelPolicy.ok ? null : { code: modelPolicy.code, path: modelPolicy.path ?? null, repair: entryGateRepair(modelPolicy.code) };
        } },
      ] });
      if (implementationEntry.status !== "ready") {
        console.error(renderImplementationEntryGate({ verb: "set-phase implementation", result: implementationEntry, recorded: "State and calibration are unchanged." }));
        if (architecture !== null && architecture.status !== "ready") console.log(JSON.stringify({ schema: architecture.schema, code: architecture.code, nextAction: architecture.nextAction }));
        return 2;
      }
      let preparedCalibration = null;
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          const transition = enterPlanImplementation({
            state: observed,
            expectedStateSha256: sha256CanonicalJson(observed),
            at: now(),
          });
          return transition.ok
            ? { ...transition, state: { ...transition.state, updatedAt: now() } }
            : transition;
        },
        afterValidation: !calibrationNeeded ? undefined : ({ sourceWitness }) => {
          const prepared = prepareCalibrationVerifyCommitTransition({ rootDir: dir, verifyCommand: requestedVerifyCommand, phaseEntry: true, sourceWitness });
          if (!prepared?.ok || !prepared.preparedHandle) return { ok: false, code: prepared?.code ?? "CVCT-PREPARE-UNAVAILABLE" };
          const result = writeCalibrationVerifyCommand(dir, requestedVerifyCommand, prepared.entries);
          if (result.ok) preparedCalibration = prepared.preparedHandle;
          else {
            const abandoned = abandonCalibrationVerifyCommitTransition({ preparedHandle: prepared.preparedHandle });
            if (!abandoned.ok) console.error(`Error: calibration preparation remains held (${abandoned.code}); inspect private transition before retrying.`);
          }
          return result;
        },
      });
      if (!stateWriteSucceeded(written)) {
        if (preparedCalibration && written.committed === false) {
          const rollback = rollbackCalibrationVerifyCommitTransition({ preparedHandle: preparedCalibration });
          if (!rollback.ok) console.error(`Error: calibration rollback remains incomplete (${rollback.code}); retry the same set-phase command after this process exits.`);
        }
        if (written.externalMutation === true) {
          console.error(`Error: set-phase implementation failed after possible calibration mutation (${written.code}); State was not reported committed. Inspect both tiers before recovery. No configured commit is claimed.`);
          return 2;
        }
        if (written.code?.startsWith("PS-CALIBRATION-")) {
          console.error(`Error: set-phase implementation refused invalid calibration (${written.code}); zero mutation.`);
          return 2;
        }
        console.error(`Error: set-phase implementation requires an exact approved submission (${written.code}).`);
        return 2;
      }
      let calibrationCommitPaths = null;
      if (calibrationNeeded) {
        const ready = completeCalibrationVerifyCommitTransition({ preparedHandle: preparedCalibration });
        if (!ready?.ok || ready.code !== "CVCT-COMMIT-READY") {
          console.error(`Error: implementation State and calibration were written, but the commit-ready transition failed (${ready?.code ?? "CVCT-COMPLETE-UNAVAILABLE"}); inspect State and both calibration tiers. No configured commit is claimed.`);
          return 2;
        }
        calibrationCommitPaths = Array.isArray(ready.paths) ? ready.paths : null;
      }
      psFacadeOps.syncNextActionDocs(dir, written.transition.state);
      console.log('Phase set: "implementation"; lifecycle="implementing".');
      const advanced = (deps.advanceRegisteredPackageToImplementing ?? advanceRegisteredPackageToImplementing)(dir, written.transition.state?.activeFeature?.planPath, deps);
      if (advanced?.status === "applied") {
        // C20b: the verification-tier clause only when that block actually follows.
        const tiersFollow = calibrationCommitPaths !== null && calibrationCommitPaths.length > 0;
        console.log(`Feature package: ${advanced.manifest} moved approved -> implementing; commit it with the other implementation-entry files${tiersFollow ? " (a separate commit from the verification tiers below)" : ""}.`);
      } else if (advanced?.status === "refused") {
        console.error(`Warning: the feature package ${advanced.manifest} stays "approved" (${advanced.code}); the close path needs it at "implementing". Repair (agent, no PO step): ${advanced.repair}.`);
      }
      // C20 G20-46: the verify command now sits in the protected calibration tiers (GS-10/GS-11). The pre-commit hook admits
      // them without any human step ONLY as their own commit: the staged set must be exactly these paths. A live Antigravity
      // run staged docs/state.md with them, lost the route silently and spent a PO override signature. Name the step here,
      // in the same walkable shape configure-verify prints (pinned by configure-verify-output-lacks-a-walkable-commit-route).
      if (calibrationCommitPaths !== null && calibrationCommitPaths.length > 0) {
        console.log("Next (agent, no PO step): commit the verification tiers ALONE, as the next commit, before staging anything else:");
        console.log(`git add -- ${calibrationCommitPaths.join(" ")}`);
        printVerificationTierCommit();
        console.log("Stage no other path with them (docs/state.md included): the hook admits exactly this set against the approved plan; commit the other files in a separate commit afterwards.");
      }
      // Live Codex run on 20j: docs/state.md was committed after the briefing was built, HEAD moved and the worker stopped.
      console.log("Before building a dispatch briefing, commit everything of this entry, docs/state.md included: the briefing binds HEAD, and a later commit stops the worker.");
      const implProfile = written.transition.state?.planSubmission?.profile ?? written.transition.state?.selectedProfile ?? null;
      const implPrd = written.transition.state?.activeFeature?.planPath ?? written.transition.state?.planSubmission?.planPath ?? "<plan path>";
      if (implProfile !== "mini") console.log(`Next (slicing): run \`node <plugin-root>/scripts/module-slice-proposal.mjs --prd ${implPrd} --root <root>\` before building the first briefing; after the vertical slice lands, prepare independent sibling modules together via \`prepare-dispatch.mjs wave\` (default \`goldfish-implementor\`) and dispatch them in parallel.`);
      const decisionSummary = summarizePlanningDecisionApplicability(architecture.artifacts?.decisionApplicability);
      if (decisionSummary !== null) console.log(`Architecture decisions: ${JSON.stringify(decisionSummary)}`);
      return 0;
    }

}

export function handleStateVerb_3(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      console.error("Error: the unshipped journal recovery route is unavailable; retry the original set-phase or configure-verify command with its exact verify command.");
      return 2;
    }

    // NVA-GF-LATEVERIFY-1: an intentionally baseline-only project can enter
    // implementation before its real test command is known. This is the one
    // later, typed recovery -- deliberately separate from set-phase so it
    // cannot turn an unrelated lifecycle transition into a calibration writer.
    // It never repairs a missing, malformed or diverged twin, and an already
    // configured contract is accepted only as an exact zero-write replay.
}

export function handleStateVerb_4(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      // ADR-0100: an explicit --replace takes the replacement route; without it the configured-tier refusal below is unchanged.
      if (rest.filter((arg) => arg === "--replace").length === 1) return runConfigureVerifyReplace({ dir, rest: rest.filter((arg) => arg !== "--replace"), base, now, deps });
      if (rest.includes("--root")) {
        console.error('Error: configure-verify does not accept --root; run it from the repository root with --verify-command "<command>" (or add --replace --by <label> to replace an already-configured verify command).');
        return 2;
      }
      const parsed = parseExactFlags(rest, new Set(["verify-command"]));
      if (!parsed.ok || classifyVerifyCommand(parsed.value["verify-command"]) !== "configured") {
        console.error('Error: configure-verify requires exactly --verify-command <real, non-blank verification command>; the seeded UNCONFIGURED_VERIFY placeholder is refused.');
        return 2;
      }
      const verifyProblem = verifyCommandConfigurationProblem(parsed.value["verify-command"], dir);
      if (verifyProblem !== null) { console.error(verifyProblem); return 2; }
      const lifecycle = derivePlanLifecycle(base);
      if (!isLateVerifyRecoveryLifecycle(lifecycle)) {
        console.error(`Error: configure-verify requires an established implementing lifecycle (${lifecycle.code ?? "PS-LIFECYCLE-NOT-IMPLEMENTING"}); zero calibration write.`);
        return 2;
      }
      const command = parsed.value["verify-command"];
      // A different command cannot replay an already committed configured
      // contract. Classify it from the validated, clean committed layout so
      // callers receive the established configured-tier refusal without
      // preparing a transition or writing either calibration tier.
      const committedLayout = inspectCommittedCalibrationVerifyLayout({rootDir:dir});
      if (committedLayout.status === "configured" && committedLayout.command !== command) {
        console.error("Error: configure-verify refused calibration tiers (configured); zero calibration write. To replace the configured command during implementation run the same command with --replace and --by <the label the PO gave>: the new command runs once, then one PO signature covers both calibration files (ADR-0100). No override.");
        return 2;
      }
      const twins = inspectReplayableCalibrationVerifyLayout({rootDir:dir,verifyCommand:command});
      if (["baseline-only","partial-current","configured-current"].includes(twins.status)
        && !psFacadeOps.retireDeadCalibrationContinuityLock({dir,sourceBoundary:deps.sourceBoundary})) {
        console.error("Error: a live or unknown State writer lock remains; no calibration success is claimed.");
        return 2;
      }
      if (twins.status === "committed-configured"
        || (twins.status === "configured-current"
          && inspectCurrentCalibrationVerifyReady({rootDir:dir,verifyCommand:command}).ok)) {
        console.log("Verify command already configured; exact zero-write replay accepted.");
        return 0;
      }
      if (!["baseline-only","partial-current","configured-current"].includes(twins.status)) {
        if (twins.status === "unavailable" && committedLayout.status === "unavailable") {
          console.error("Error: configure-verify refused calibration tiers (unavailable); zero calibration write.");
        } else {
          console.error(`Error: configure-verify requires exact committed baseline or this command's verify-field delta (${twins.code??twins.status}); zero calibration write; repair: ${configureVerifyRepair(twins.code??twins.status)}`);
        }
        return 2;
      }
      const commitTransition = prepareCalibrationVerifyCommitTransition({rootDir: dir, verifyCommand: command, sourceBoundary:deps.sourceBoundary});
      if (!commitTransition?.ok || !commitTransition.preparedHandle
        || !sameJson(commitTransition.paths, twins.paths)) {
        console.error(`Error: configure-verify commit route unavailable (${commitTransition?.code ?? "CVCT-PREPARE-UNAVAILABLE"}); zero calibration write; repair: ${configureVerifyRepair(commitTransition?.code ?? "CVCT-PREPARE-UNAVAILABLE")}`);
        return 2;
      }
      const written = writeCalibrationVerifyCommand(dir, command, commitTransition.entries);
      if (!written.ok
        || !sameJson(written.written, commitTransition.paths)) {
        // The full write set was validated immediately above. This defensive
        // failure is retained for an unexpected filesystem race; callers must
        // inspect the durable files rather than treating an incomplete result
        // as a successful recovery.
        console.error("Error: configure-verify could not write the exact committed calibration tiers; calibration mutation is possible. Inspect both tiers before retrying.");
        return 2;
      }
      const commitReady = completeCalibrationVerifyCommitTransition({preparedHandle: commitTransition.preparedHandle});
      if (!commitReady?.ok || commitReady.code !== "CVCT-COMMIT-READY"
        || !Array.isArray(commitReady.paths)
        || !sameJson(commitReady.paths, commitTransition.paths)) {
        console.error(`Error: verify twins were configured, but their normal commit route is unavailable (${commitReady?.code ?? "CVCT-COMPLETE-UNAVAILABLE"}); calibration mutation occurred. Inspect the twins before retrying; no commit seal is reported.`);
        return 2;
      }
      console.log("Verify command configured for the established implementation lifecycle.");
      console.log("Commit exactly the selected verification tiers through the normal hooks:");
      console.log(`git add -- ${commitReady.paths.join(" ")}`);
      printVerificationTierCommit();
      console.log("Keep the private State untracked; the normal hook rechecks this exact transition at commit time.");
      console.log('Tip: run the configured verify command once now to confirm it passes on this runtime; if it ever needs changing later, use `configure-verify --replace --by <label> --verify-command "<command>"`.');
      return 0;
    }

}

export function handleStateVerb_6(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const parsed = parseExactFlags(rest, new Set(["by", "submission-sha256"]));
      const by = parsed.ok ? parsed.value.by : undefined;
      const expectedSubmissionSha256 = parsed.ok ? parsed.value["submission-sha256"] : undefined;
      if (!parsed.ok || isBlank(by) || !SHA256_RE.test(expectedSubmissionSha256 ?? "")) {
        console.error("Error: cancel-submitted-plan requires exactly --by <name> --submission-sha256 <64-lowercase-hex>.");
        return 2;
      }
      const prior = base.planCancellation;
      const retainedReplayTimestamp = prior !== null && typeof prior === "object"
        && prior.submissionSha256 === expectedSubmissionSha256 && prior.cancelledBy === by
        ? prior.cancelledAt
        : null;
      let cancelledAt;
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          cancelledAt = retainedReplayTimestamp ?? now();
          const selection = inspectSelectedPlanProfile(dir, observed);
          if (!selection.ok) return selection;
          const transition = cancelSubmittedPlan({
            state: observed,
            expectedStateSha256: sha256CanonicalJson(observed),
            expectedSubmissionSha256,
            by,
            at: cancelledAt,
          });
          return transition.ok && !transition.replay
            ? { ...transition, state: { ...transition.state, ...(selection.profile === null ? {} : { selectedProfile: selection.profile }), updatedAt: cancelledAt } }
            : transition;
        },
        allowContinuityAdvance: true,
        requirePhysicalReadback: true,
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: cancel-submitted-plan failed before commit (${written.code}); no cancellation was recorded.`);
        return 2;
      }
      if (!written.replay) psFacadeOps.syncNextActionDocs(dir, written.transition.state);
      console.log(written.replay
        ? "Submitted plan is already cancelled; exact zero-write replay accepted."
        : `Submitted plan cancelled by \"${by}\" on ${cancelledAt}; lifecycle=\"draft\".`);
      return 0;
    }

}

export function handleStateVerb_7(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const parsed = parseExactFlags(rest, new Set([
        "by", "reason", "submission-sha256", "approval-sha256", "invalidation-sha256",
      ]));
      const value = parsed.ok ? parsed.value : {};
      if (!parsed.ok || isBlank(value.by) || isBlank(value.reason)
        || !SHA256_RE.test(value["submission-sha256"] ?? "")
        || !SHA256_RE.test(value["approval-sha256"] ?? "")
        || !SHA256_RE.test(value["invalidation-sha256"] ?? "")) {
        console.error("Error: cancel-mixed-plan-state requires exactly --by <name> --reason <text> --submission-sha256 <64-lowercase-hex> --approval-sha256 <64-lowercase-hex> --invalidation-sha256 <64-lowercase-hex>.");
        return 2;
      }
      const prior = base.planMixedStateRecovery;
      const retainedReplayTimestamp = prior !== null && typeof prior === "object"
        && prior.submissionSha256 === value["submission-sha256"]
        && prior.approvalSha256 === value["approval-sha256"]
        && prior.invalidationSha256 === value["invalidation-sha256"]
        && prior.recoveredBy === value.by
        && prior.reason === value.reason
        ? prior.recoveredAt
        : null;
      let recoveredAt;
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          recoveredAt = retainedReplayTimestamp ?? now();
          const selection = inspectSelectedPlanProfile(dir, observed);
          if (!selection.ok) return selection;
          const transition = cancelMixedPlanState({
            state: observed,
            expectedStateSha256: sha256CanonicalJson(observed),
            expectedSubmissionSha256: value["submission-sha256"],
            expectedApprovalSha256: value["approval-sha256"],
            expectedInvalidationSha256: value["invalidation-sha256"],
            by: value.by,
            at: recoveredAt,
            reason: value.reason,
          });
          return transition.ok && !transition.replay
            ? { ...transition, state: { ...transition.state, ...(selection.profile === null ? {} : { selectedProfile: selection.profile }), updatedAt: recoveredAt } }
            : transition;
        },
        allowContinuityAdvance: true,
        requirePhysicalReadback: true,
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: cancel-mixed-plan-state failed before commit (${written.code}); no recovery was recorded.`);
        return 2;
      }
      if (!written.replay) psFacadeOps.syncNextActionDocs(dir, written.transition.state);
      console.log(written.replay
        ? "Mixed plan state is already cancelled; exact zero-write replay accepted."
        : `Mixed plan state cancelled by "${value.by}" on ${recoveredAt}; lifecycle="draft".`);
      return 0;
    }
    // NVA-R22-PLANSHOWN: the mechanical record that the plan/design content was
    // actually rendered to the human before approval -- run after submit-plan,
    // before approve-plan. See the PLAN_PRESENTATION_SCHEMA doc comment above for
    // why this is a caller attestation bound to the exact current submission
    // rather than a hash of rendered bytes or a passive side-effect flag.
}

/**
 * C67 TF2W (ADR-0123, AC-175): the Critic fallback acknowledgement a presented design binding carries, as the optional `createDesignApprovalBinding` input.
 * The route is probed for the runner of this session (read-only; Codex reads the sandbox receipt the caller names, no child process). `{ criticFallbackAck }`
 * only when the probe shows the fallback will be needed; `{}` for a native or sandboxed route and whenever nothing decides, so those bindings stay byte-identical.
 * No file fixes where the host's sandbox receipt lives, so production passes none (`criticReceiptPath` is an injection seam) and a Codex probe answers unknown.
 * It lives here, not in lib/pipeline-state-plan-approval-core.mjs: that module is in the guard kernel's import closure (GMWKC01), this script is not. Never throws.
 */
export function criticFallbackAckForPresentation(deps) {
  // C68 D1 (PO decision 2026-11-27, docs/adr/draft-two-signatures-at-the-end.md; ADR-0123 Decision 2 retired): the design signature no longer carries a Critic fallback acknowledgement, so no new binding gets the
  // key. The product-acceptance request names the Critic disposition instead. The early route probe (`probeCriticRoute`, lib/critic-route-assurance.mjs, ADR-0123 Decision 1) stays as a status warning with no signature;
  // a binding an older run signed still carries and verifies the key (lib/design-approval-binding.mjs). Both presentation builders keep asking this one helper, so a later producer needs no new call site.
  return {};
}

// C68 D8 R14: the one line this verb prints for the agent after the PO's signing command. The PO sees only the agent's own message text, never this output, so "the command above" was
// read as already handed over and the wait started at once (GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN on a correct flow). Order: the command into the message text, then the background wait,
// started by the agent itself without being asked; the PO reports nothing back.
// C72 W2-E (B10): the signing command and its exact wait are printed as ONE pair (awaitSignatureFields' signAndWaitPair, the block every other signing step prints), so the command and the wait cannot be separated
// and a wait refused for an unshown command is issued again at once instead of ending the turn. The wait stays on one line of its own at the end of the block.
export function signAndWaitBlock({ root, proofPath, signCommandText, actionKind = null, env = process.env }) {
  const { mode } = readSignatureWaitMode(root, { env });
  const fields = awaitSignatureFields({ root, proofPath, signCommand: signCommandText, actionKind, signatureWaitMode: mode, env });
  if (mode === "off") return `Agent: the PO sees only your own chat message text, never this output. Hand the signing block below verbatim (with its action banner and both POSIX and PowerShell commands) into your final visible message, then stop your turn and wait for the PO's chat reply; never start any background wait script.\n${fields.poNow}`;
  return `Agent: the PO sees only your own chat message text, never this output. Signature Waiter v2 (gates.signature_wait: auto): on Claude Code/Antigravity, start Step 1 (proof-wait.mjs) FIRST (run_in_background: true / WaitMsBeforeAsync: 500), then hand poNow verbatim as your final visible message; on Codex, emit poNow verbatim FIRST, then run Step 1 as ONE foreground exec_command (yield_time_ms >= 600000).\n${fields.signAndWaitPair}`;
}

export function handleStateVerb_8(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      if (rest.includes("--design-workflow-package")) { console.error("DWP-PRESENT-RETIRED: use present-plan --review-receipt"); return 2; }
      const reviewPaths = [], presentationArgv = [];
      for (let index = 0; index < rest.length; index++) {
        if (rest[index] === "--review-receipt" && typeof rest[index + 1] === "string" && !rest[index + 1].startsWith("--")) reviewPaths.push(rest[++index]);
        else presentationArgv.push(rest[index]);
      }
      const parsedPresentation = parseAllowedOptionalFlags(presentationArgv, new Set(["by"]));
      if (!parsedPresentation.ok) {
        console.error("Error: present-plan accepts only --by <name> and --review-receipt <repo-relative-json-path> (every receipt of the review chain, initial first, for epic/feature; none for mini).");
        return 2;
      }
      const presentationFlags = parsedPresentation.value;
      const by = presentationFlags.by;
      if (isBlank(by)) {
        console.error('Error: present-plan requires --by <name> (non-empty) -- an unattributed presentation is refused.');
        return 2;
      }
      const lifecycle = derivePlanLifecycle(base);
      if (!lifecycle.ok || lifecycle.status !== "awaiting-approval"
        || !SHA256_RE.test(lifecycle.submissionSha256 ?? "")) {
        console.error(`Error: present-plan requires an exact current submitted plan (${lifecycle.code}); run submit-plan first.`);
        return 2;
      }
      const submissionSha256 = lifecycle.submissionSha256;
      const submitted = base.planSubmission;
      const requiresWorkflowPackage = ["epic", "feature"].includes(submitted?.profile);
      if (!requiresWorkflowPackage && reviewPaths.length) { console.error("Error: mini-profile present-plan does not accept review receipts."); return 2; }
      const hasMiniArchitectureSurface = !requiresWorkflowPackage && (existsSync(join(dir, "architecture", "fitness-model.json"))
        || /^```pipeline-architecture-design\r?\n/mu.test((() => { try { return (deps.readFile ?? readFileSync)(join(dir, submitted.planPath), "utf8"); } catch { return ""; } })()));
      let approvalRequestPath = null, approvalReview = null, boundDecisionDraft = null;
      if (requiresWorkflowPackage || hasMiniArchitectureSurface) {
        // C68 D8 R5 / C93-1: the tracked tree is checked against the PROPOSED architecture design of the PRD before the plan is shown (architecture-boundary-check --preview-prd), because a
        // design that forbids a load the Spec requires cost a signature round and a Critic finding in the field. Only a real finding refuses; a preview that cannot decide does not.
        const preview = (deps.previewArchitectureBoundaries ?? previewArchitectureBoundaries)({ rootDir: dir, prd: submitted.planPath });
        if (preview?.status === "findings" || preview?.status === "policy-invalid") {
          const shown = (preview.violations ?? []).slice(0, 8).map((violation) => `${violation.rule} ${violation.module ?? ""} ${violation.file ?? ""}${violation.target ? ` -> ${violation.target}` : ""}`.replace(/\s+/gu, " ").trim());
          console.error(`Error: present-plan refused (ARCHITECTURE-BOUNDARY-PREVIEW-REFUSED): the tracked tree violates the proposed architecture design of ${submitted.planPath} (${preview.status}${preview.counts ? `, ${preview.counts.violations} violations` : ""}). ${[...shown, ...(preview.errors ?? [])].join("; ")}. Correct the design block of the PRD (or the code) and run again; the full list: node ${fileURLToPath(new URL("./architecture-boundary-check.mjs", import.meta.url))} --root . --preview-prd ${submitted.planPath}`);
          return 2;
        }
        // C72 (Antigravity existing-repository report): a design block that is present but invalid failed only at materialize-architecture, AFTER the PO signed (a reopen-design and a
        // second signature). It is refused here, before the request exists, with the field the parser names.
        if (preview?.status === "design-invalid") {
          console.error(`Error: present-plan refused (ARCHITECTURE-DESIGN-INVALID-BEFORE-SIGNATURE): the architecture design block of ${submitted.planPath} is not valid (${preview.code}${preview.field ? `, field ${preview.field}` : ""}${preview.rejectedValue !== undefined ? `, value ${preview.rejectedValue}` : ""}${preview.expected ? `; expected ${preview.expected}` : ""}). Correct the block in the PRD, run submit-plan again, then present-plan.`);
          return 2;
        }
      }
      if (requiresWorkflowPackage) {
        // The entry gate: every condition the signature will later meet, all at once, before a request exists (PO 2026-11-08: no reopen-design in the happy path).
        const presentHandoffVerdict = (deps.inspectPlanDeliveryHandoff ?? inspectPlanDeliveryHandoff)({ rootDir: dir, specPath: submitted.specPath, expectedSpecSha256: submitted.specSha256 });
        const presentHandoff = planHandoffRefusal("present-plan", presentHandoffVerdict);
        // C71 S advisories of a ready hand-off: one line each, never a refusal.
        for (const advisory of Array.isArray(presentHandoffVerdict?.advisories) ? presentHandoffVerdict.advisories : []) console.error(`Advisory (${advisory?.code}): ${String(advisory?.message ?? "").replace(/\s+/gu, " ").trim()}`);
        const entry = beforeSignatureEntryGate(dir, base, submitted, reviewPaths, deps, { handoffRefusal: presentHandoff, submissionSha256 });
        if (entry.result.status !== "ready") { console.error(renderImplementationEntryGate({ verb: "present-plan", result: entry.result })); return 2; }
        const { inputs, sealGate, decisionDraft } = entry;
        boundDecisionDraft = decisionDraft ?? null;
        const binding = createDesignApprovalBinding({ featureId: submitted.featureId, receipts: inputs.receipts, currentSources: inputs.currentSources,
          ...(sealGate.draft ? { sealPlanSha256: sealGate.plan.planSha256 } : {}),
          // C67 TF2W (ADR-0123): the Critic route probed before the design approval; only a needed fallback adds the acknowledgement the one signature covers.
          ...criticFallbackAckForPresentation(deps) });
        if (!binding.ok) { console.error(binding.code); return 2; }
        const result = createDesignApprovalRequest({ binding: binding.binding, candidate: designWorkflowGitCandidate(dir, deps) });
        if (!result.ok) { console.error(result.code); return 2; }
        const persisted = psFacadeOps.writeDesignWorkflowApprovalRequest(dir, result.request);
        if (!persisted.ok) { console.error(persisted.message ? `${persisted.code}: ${persisted.message}` : persisted.code); return 2; }
        approvalRequestPath = persisted.path;
        approvalReview = binding.binding;
      }
      let presentedAt;
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          presentedAt = now();
          return {
            ok: true,
            state: {
              ...observed,
              planPresentation: {
                schema: requiresWorkflowPackage ? PLAN_PRESENTATION_DESIGN_SCHEMA : PLAN_PRESENTATION_SCHEMA,
                submissionSha256,
                presentedBy: by,
                presentedAt,
                ...(requiresWorkflowPackage ? {
                  designApprovalBinding: approvalReview,
                  designApprovalRequestPath: approvalRequestPath,
                } : {}),
              },
              updatedAt: presentedAt,
            },
          };
        },
        beforeCommit: () => {
          if (!requiresWorkflowPackage) return { ok: true };
          const current = observeDesignApprovalRequest({ dir, presentation: { schema: PLAN_PRESENTATION_DESIGN_SCHEMA, submissionSha256,
            presentedBy: by, presentedAt: presentedAt, designApprovalBinding: approvalReview, designApprovalRequestPath: approvalRequestPath }, submission: submitted, deps });
          return current.ok ? { ok: true } : current;
        },
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: present-plan failed before commit (${written.code}); no presentation was recorded.`);
        return 2;
      }
      psFacadeOps.syncNextActionDocs(dir, written.transition.state);
      console.log(`Plan presentation recorded by "${by}" on ${presentedAt}; bound to submission ${submissionSha256.slice(0, 12)}....`);
      if (approvalReview !== null) {
        // C68 D18 (AC-191): one advisory line on design size against a budget scaled by profile, modules and criteria (lib/design-size-budget.mjs; read-only, never throws). It never refuses, never
        // changes the exit code and writes no state; a document it cannot read prints `Design size: not measured (<reason>)`.
        console.log(measureDesignSize({ root: dir, prdPath: submitted.planPath, specPath: submitted.specPath, profile: submitted.profile }).line);
        // K128 (PO decision 2026-10-23, batch 12, row 41): a receipt produced on the typed fallback route is named here, so the
        // presented plan never passes a single-review fallback off as an independent native review.
        for (const entry of approvalReview.reviewReceipts) {
          // D247 (PO tile 2026-11-13, label per runner): each round names how its reviewer model is known, before the PO signs.
          // Read from the receipt itself; the binding summary never carries it, so the signed bytes are unchanged.
          if (entry.fallback === undefined) {
            const line = designReviewObservationLine(dir, entry.path);
            if (line !== null) console.log(line);
          }
          if (entry.fallback !== undefined) console.log(`Review route: ${entry.path} ran on the fallback-self-dispatch route (${entry.fallback.reasonCode}; requested ${entry.fallback.requestedRoute}, observed ${entry.fallback.observedIdentity}) -- a single-review fallback, not an independent native review.`);
        }
        console.log(`Design package sources: PRD ${submitted.planPath} (${approvalReview.sources.prd.sha256.slice(0, 12)}...), Spec ${submitted.specPath} (${approvalReview.sources.spec.sha256.slice(0, 12)}...).`);
        const boundAdrs = boundDecisionDraft?.prospective?.decisions ?? [];
        if (boundAdrs.length > 0) {
          console.log(`Bound ADR proposals (${boundAdrs.length}, covered by this one design approval):`);
          for (const row of boundAdrs) {
            const draftPath = row.draftPath ?? `docs/adr/draft-${row.entry.id.slice(5)}.md`;
            const sup = row.record?.supersedes ? `, supersedes ${row.record.supersedes}` : "";
            console.log(`  - proposed ${row.entry.id} (${draftPath}): ${row.record?.title ?? row.entry.id}${sup} -> materializes as ${row.entry.markdown.path}`);
          }
        }
        console.log("Complete bounded design-workflow review (still pending PO approval):");
        console.log(JSON.stringify(approvalReview, null, 2));
        console.log(`Exact PO request: ${approvalRequestPath}.`);
        const mode = (deps.readHumanApprovalMode ?? readHumanApprovalMode)(dir, { spawn: deps.spawn });
        // G20-16: the PO's step is rendered for the PO's own terminal, bounded, never as one long line.
        // G20-30: the agent waits for the signature itself; the PO is not asked to report back (C72 W2-E: the command and the wait are printed as one pair).
        if (mode?.mode === "signature") { console.log(`Purpose: ${signatureHandoverPurpose({ kind: "design-approval", language: base?.continuity?.runtime?.humanFacingLanguage }).text}`);
          const signText = (deps.renderPoTerminalCommand ?? renderPoTerminalCommand)({ label: "PO signs the design approval",
            executable: process.execPath,
            argv: [fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url)), "sign-intent", "--repo-root", resolve(dir), "--request", resolve(dir, approvalRequestPath)] }).text;
          console.log(signAndWaitBlock({ root: resolve(dir), proofPath: approvalRequestPath.replace("request-", "proof-"), signCommandText: signText })); }
        else console.log(`Next: approve-plan --by <name> --design-approval-request ${approvalRequestPath}`);
        console.log("The request is pending only; it does not approve the package or unlock implementation.");
      } else {
        const mode = (deps.readHumanApprovalMode ?? readHumanApprovalMode)(dir, { spawn: deps.spawn });
        if (mode?.mode === "signature" && (mode?.scope === "global" || existsSync(join(dir, "project", "critical-human-proof.json")))) {
          const miniBuilt = buildMiniPlanApprovalRequest({ dir, submission: submitted });
          const miniPersisted = miniBuilt.ok ? writeMiniPlanApprovalRequest(dir, miniBuilt) : miniBuilt;
          if (!miniPersisted.ok) {
            console.error(`Error: present-plan failed to write mini-plan approval request (${miniPersisted.code}).`);
            return 2;
          }
          console.log(`Exact PO request: ${miniPersisted.path}.`);
          console.log(`Purpose: ${signatureHandoverPurpose({ kind: "design-approval", language: base?.continuity?.runtime?.humanFacingLanguage }).text}`);
          const signText = (deps.renderPoTerminalCommand ?? renderPoTerminalCommand)({ label: "PO signs the mini plan approval",
            executable: process.execPath,
            argv: [fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url)), "sign-intent", "--repo-root", resolve(dir), "--request", resolve(dir, miniPersisted.path)] }).text;
          console.log(signAndWaitBlock({ root: resolve(dir), proofPath: miniPersisted.path.replace("request-", "proof-"), signCommandText: signText }));
          console.log("The request is pending only; it does not approve the plan or unlock implementation.");
        } else {
          console.log('Next: run `approve-plan --by <name>` once the PO has confirmed \'approved\'.');
        }
      }
      return 0;
    }

}

export function handleStateVerb_24(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  
      return runApproveResidualAcceptance({ dir, rest, base, now, gitCandidate, deps });
}
