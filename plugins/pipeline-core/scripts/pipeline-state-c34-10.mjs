// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-10" (layer 9), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, fsyncSync, ftruncateSync, realpathSync, renameSync, statSync, writeSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateContinuityState } from "../lib/continuity-state.mjs";
import { PRD_ACKNOWLEDGEMENT_MARKER, validatePoGateAuthorityForRepository, validatePoGateProfileForRepository } from "../lib/po-gate-authority.mjs";
import { inspectProjectOnboardingV3 } from "../lib/project-onboarding-v3.mjs";
import { boundedCopySafeCommand } from "../lib/copy-safe-command.mjs";
import { derivePlanLifecycle, reopenPlanDesign, sha256CanonicalJson, validCurrentPlanApproval, validPreviousCurrentPlanApproval, validPlanSubmission } from "../lib/plan-spec-state-v2.mjs";
import { validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { chatAttributionRecord, isAttendedTerminal, requireAttendedChatGateConfirmation } from "../lib/chat-gate-ceremony.mjs";
import { SCHEMA_ID, isBlank } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { defaultGitCandidate, stateRelativePath } from "../lib/pipeline-state-plan-approval-core.mjs";
import { acquireContinuityLock, syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";
import { restoreAdvice } from "../lib/authority-restore.mjs";
import { featurePackageReadRelative, parseFeaturePackageReadFlags, psFacadeOps, readStateRaw, refuseFeaturePackageRead, writeRebindFile } from "./pipeline-state-c34-1.mjs";
import { sameJson } from "./pipeline-state-c34-2.mjs";
import { DRAFT_PLAN_PROFILES, canonicalIso, committedGlobalChatHumanApproval, inspectSelectedPlanProfile, rebindMarker, resolvePoRebindRunner, validProfileChangeBinding, validProfileChangeReason } from "./pipeline-state-c34-5.mjs";
import { isDraftAuthority } from "./pipeline-state-c34-6.mjs";
import { PO_ACK_PLAN_SCHEMA } from "./pipeline-state-c34-7.mjs";
import { PO_ACK_APPLY_CONFIRMATION_TOKEN, PO_ACK_APPLY_SCHEMA, PO_DECISION_SELECTION_SCHEMA, PO_REBIND_LOCK_TOKEN, PO_REBIND_TXN_SCHEMA, continuityRefusal, rebindTransactionPath, replaceRebindMarker, validCurrentPoProfile } from "./pipeline-state-c34-8.mjs";
import { FEATURE_PACKAGE_REBIND_MUTABLE_FLAGS, FEATURE_PACKAGE_REBIND_MUTABLE_SCHEMA, appendAcknowledgementMarker, buildPoAuthorityDecisionPlan, buildPoAuthorityRebindPlan, clearRebindTransaction, describeFailedPostimagePredicates, eligibleAcknowledgeContinuity, parsePoAcknowledgeFlags, parsePoDecisionApply, parsePoDecisionSelection, parsePoRebindApply, publishRebindTransaction, recoverRebindTransaction, restoreRebindFile } from "./pipeline-state-c34-9.mjs";

// `by` travels via `deps.acknowledgeBy`, never as a positional parameter:
// this function is invoked through the SAME generic `buildPlan(dir, deps,
// existing, plannedAt)` call shape runPoAuthorityRebindApply() shares across
// rebind/decision/acknowledge (pipeline-state.mjs ~4845/4853) -- adding a
// positional `by` here would silently misalign those two other callers'
// `plannedAt` argument instead of failing loudly. Routing it through `deps`
// (already threaded uniformly to every buildPlan call) keeps the shared
// signature intact.
function buildPoAuthorityAcknowledgePlan(dir, deps, existing, plannedAt = deps.now?.() ?? new Date().toISOString()) {
  const by = deps.acknowledgeBy;
  if (isBlank(by)) return { ok: false, code: "PO-ACK-BY-REQUIRED" };
  const runnerResolved = resolvePoRebindRunner(deps.acknowledgeRunner ?? deps.runner, deps.env ?? process.env);
  if (existing.status !== "ok" || !existing.state) return { ok: false, code: "PO-ACK-STATE" };
  const state = existing.state;
  const changingProfile = deps.acknowledgeProfile !== undefined;
  const selection = changingProfile ? inspectSelectedPlanProfile(dir, state) : null;
  if (changingProfile && (!selection.ok || selection.profile === null)) {
    return { ok: false, code: selection.code ?? "PO-ACK-PROFILE-SELECTION-ABSENT" };
  }
  if (changingProfile && (!DRAFT_PLAN_PROFILES.has(deps.acknowledgeProfile)
    || !validProfileChangeReason(deps.acknowledgeReason) || deps.acknowledgeProfile === selection.profile)) {
    return { ok: false, code: "PO-ACK-PROFILE-CHANGE-INVALID" };
  }
  const lifecycle = changingProfile ? derivePlanLifecycle(state) : null;
  if (changingProfile && (!lifecycle.ok || !new Set(["draft", "awaiting-approval", "approved", "implementing"]).has(lifecycle.status))) {
    return { ok: false, code: "PO-ACK-STATE" };
  }
  // A reopened approved plan retains its old submission and approval as
  // historical evidence. Admit the PO ceremony only when the invalidation
  // binds both exact records and the lifecycle is an editable Design/Draft.
  const retainedSubmission = state.planSubmission;
  const retainedApproval = state.planApproval;
  const invalidation = state.planInvalidation;
  const reopenedApprovedDraft = state.activeFeature?.phase === "design"
    && state.planApproved === false
    && validPlanSubmission(retainedSubmission)
    && (validCurrentPlanApproval(retainedApproval) || validPreviousCurrentPlanApproval(retainedApproval))
    && retainedApproval.submissionSha256 === sha256CanonicalJson(retainedSubmission)
    && invalidation?.invalidatedSubmissionSha256 === sha256CanonicalJson(retainedSubmission)
    && invalidation.invalidatedApprovalSha256 === sha256CanonicalJson(retainedApproval)
    && derivePlanLifecycle(state).ok
    && derivePlanLifecycle(state).status === "draft";
  if (state.schema !== SCHEMA_ID || !state.activeFeature || typeof state.activeFeature.planPath !== "string"
    || (!changingProfile && (state.planApproved === true || (state.planSubmission != null && !reopenedApprovedDraft)))) return { ok: false, code: "PO-ACK-STATE" };
  const prd = physicalRebindFile(dir, state.activeFeature.planPath);
  if (prd === null) return { ok: false, code: "PO-ACK-PRD-IDENTITY" };
  const stateFile = physicalRebindFile(dir, stateRelativePath(dir));
  if (stateFile === null || stateFile.sha256 !== sha256Bytes(existing.raw)) return { ok: false, code: "PO-ACK-STATE-IDENTITY" };
  const specPath = `${dirname(state.activeFeature.planPath).split(sep).join("/")}/spec.md`;
  const spec = physicalRebindFile(dir, specPath);
  if (spec === null) return { ok: false, code: "PO-ACK-SPEC-IDENTITY" };
  let prdText;
  try { prdText = new TextDecoder("utf-8", { fatal: true }).decode(prd.bytes); } catch { return { ok: false, code: "PO-ACK-PRD-MARKER" }; }
  const acknowledgementMarkers = [...prdText.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)];
  if (acknowledgementMarkers.length > 1) return { ok: false, code: "PO-ACK-MARKER-DUPLICATE" };
  const marker = rebindMarker(prdText);
  const acknowledgedStaleSpec = acknowledgementMarkers.length === 1
    && marker !== null && marker.digest !== spec.sha256;
  if (!changingProfile && acknowledgementMarkers.length === 1 && !acknowledgedStaleSpec) {
    return { ok: false, code: "PO-ACK-ALREADY-ACKNOWLEDGED" };
  }
  // C68 D12: a profile change on a recorded invalidation (reopenedApprovedDraft, the c34-10:59-67 predicate) is eligible although the PRD was edited after
  // `reopen-design` (the continuity still binds the invalidated submission) or the authority is a draft; every other eligibility condition is unchanged.
  const continuity = eligibleAcknowledgeContinuity(state, prd, spec, reopenedApprovedDraft, changingProfile && reopenedApprovedDraft);
  if (continuity === null) return continuityRefusal("PO-ACK-CONTINUITY", state);
  if (changingProfile && (continuity.authority.result !== null || continuity.acknowledgedFinal !== null
    || continuity.recovery !== null || (marker !== null && marker.digest !== spec.sha256))) {
    return { ok: false, code: "PO-ACK-CONTINUITY" };
  }
  const profile = (deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)))({ repoRoot: dir });
  const currentProfile = validCurrentPoProfile(profile);
  if (currentProfile === null) return { ok: false, code: "PO-ACK-PROFILE" };
  // A draft may retain a genuine PO acknowledgement while its technical Spec
  // marker became stale before the first submission. The same attended,
  // attributed acknowledgement rebinds only that computed marker. When a
  // profile change runs on a fresh PRD that has not been acknowledged yet,
  // append the acknowledgement marker in the same attended ceremony so one
  // PO confirmation suffices; an already acknowledged PRD keeps its bytes.
  const currentPoAuthority = changingProfile && acknowledgementMarkers.length === 0 && deps.poGateAuthority
    ? deps.poGateAuthority({ repoRoot: dir, expectedPlanSha256: prd.sha256, expectedSpecSha256: spec.sha256 })
    : null;
  const prdNeedsAcknowledgement = changingProfile
    && acknowledgementMarkers.length === 0
    && currentPoAuthority?.ok !== true;
  const nextPrdBytes = changingProfile
    ? (prdNeedsAcknowledgement ? appendAcknowledgementMarker(prd.bytes) : Buffer.from(prd.bytes))
    : acknowledgedStaleSpec
      ? replaceRebindMarker(prd.bytes, marker, spec.sha256)
      : appendAcknowledgementMarker(prd.bytes);
  if (nextPrdBytes === null) return { ok: false, code: "PO-ACK-PRD-MARKER" };
  const nextPrdSha256 = sha256Bytes(nextPrdBytes);
  const nextAuthority = {
    schema: "pipeline.po-gate-authority.v2",
    humanFacing: currentProfile.humanFacing,
    sourceSha256: currentProfile.sourceSha256,
    runtimeSha256: currentProfile.runtimeSha256,
    receiptSha256: currentProfile.receiptSha256,
    repositoryFingerprint: currentProfile.repositoryFingerprint,
    planPath: prd.path,
    planSha256: nextPrdSha256,
    specPath: spec.path,
    specSha256: spec.sha256,
  };
  if (!canonicalIso(plannedAt)) return { ok: false, code: "PO-ACK-TIMESTAMP" };
  const nextContinuity = structuredClone(continuity);
  nextContinuity.revision += 1;
  if (!isDraftAuthority(nextContinuity)) { // a draft authority binds no PRD or Spec digest before the seal
    nextContinuity.authority.prd.sha256 = nextPrdSha256;
    nextContinuity.authority.spec.sha256 = spec.sha256;
  }
  if (!validateContinuityState(nextContinuity, state.activeFeature.id).ok) return { ok: false, code: "PO-ACK-CONTINUITY" };
  let profileChange = null;
  let reopened = null;
  if (changingProfile) {
    const candidate = (deps.gitCandidate ?? defaultGitCandidate)(dir);
    if (!candidate?.ok) return { ok: false, code: "PO-ACK-CANDIDATE" };
    profileChange = {
      featureId: state.activeFeature.id, from: selection.profile, to: deps.acknowledgeProfile, reason: deps.acknowledgeReason,
      candidate: { commit: candidate.commit, tree: candidate.tree }, stateSha256: stateFile.sha256,
      continuityRevision: continuity.revision, intakeProfile: selection.intakeProfile, intakeSha256: selection.intakeSha256,
      prd: { path: prd.path, sha256: prd.sha256 }, spec: { path: spec.path, sha256: spec.sha256 },
    };
    if (!validProfileChangeBinding(profileChange)) return { ok: false, code: "PO-ACK-PROFILE-BINDING" };
    if (!reopenedApprovedDraft && (state.planSubmission !== undefined || state.planApproval !== undefined)) { // an already reopened draft is not reopened a second time
      reopened = reopenPlanDesign({ state, expectedStateSha256: sha256CanonicalJson(state), by, at: plannedAt });
      if (!reopened.ok) return reopened;
    }
    nextContinuity.nativeContinuation = null;
    nextContinuity.resume = { mode: "immediate", sourceRevision: nextContinuity.revision, reasonCode: "active-turn" };
  }
  const nextState = structuredClone(reopened?.state ?? state);
  nextState.continuity = nextContinuity;
  nextState.updatedAt = plannedAt;
  // Critic finding F-A, 2026-08-19 (dispatch W4-CRITIC-2B round 2): --by was
  // required and digest-bound (round-1 fix) but never reached a persisted
  // artifact -- accepted at the CLI, then discarded. `planApproval` (the
  // sibling attribution field for approve-plan/bind-plan-spec) is not
  // reusable here: it does not exist yet at acknowledgement time (this route
  // refuses if state.planApproved === true) and its own exactObjectKeys
  // validator is closed to a fixed key set that predates this route. A new,
  // separate top-level field records it durably instead -- `state` itself
  // carries no exact-keys validator in this file (confirmed: only
  // `state.schema` is checked at each call site, never the full key set),
  // so this is additive, not a schema change to anything already validated.
  const closedIds = new Set(
    Array.isArray(state.closedFeatures)
      ? state.closedFeatures.map((entry) => entry?.id).filter((id) => typeof id === "string" && id !== "")
      : [],
  );
  const existingProfileChanges = state.poGateAcknowledgement?.profileChanges;
  const retainedProfileChanges = Array.isArray(existingProfileChanges) && existingProfileChanges.length > 0
    && !(closedIds.size > 0 && closedIds.has(existingProfileChanges.at(-1)?.binding?.featureId)
      && existingProfileChanges.at(-1)?.binding?.featureId !== state.activeFeature.id)
    ? structuredClone(existingProfileChanges)
    : undefined;
  nextState.poGateAcknowledgement = {
    by,
    at: plannedAt,
    ...(retainedProfileChanges === undefined ? {} : { profileChanges: retainedProfileChanges }),
    ...(deps.acknowledgeGlobalHumanApproval === true
      ? { humanApproval: chatAttributionRecord({ kind: "po-plan-acknowledgement", by }) }
      : {}),
  };
  if (changingProfile) {
    nextState.selectedProfile = profileChange.to;
    nextState.planApproved = false;
    nextState.activeFeature.phase = "design";
    nextState.poGateAcknowledgement.profileChanges = [
      ...(nextState.poGateAcknowledgement.profileChanges ?? []),
      { by, at: plannedAt, binding: profileChange, bindingSha256: sha256CanonicalJson(profileChange) },
    ];
    if (!inspectSelectedPlanProfile(dir, nextState).ok || !derivePlanLifecycle(nextState).ok) {
      return { ok: false, code: "PO-ACK-PROFILE-POSTIMAGE" };
    }
  }
  if (nextState.gateEstimate !== undefined) return { ok: false, code: "PO-ACK-STATE" };
  const payload = {
    schema: PO_ACK_PLAN_SCHEMA,
    root: realpathSync(resolve(dir)),
    by,
    ...(runnerResolved.ok ? { runner: runnerResolved.runner } : {}),
    plannedAt,
    ...(profileChange === null ? {} : { profileChange }),
    preimage: {
      state: { sha256: sha256Bytes(existing.raw), identity: stateFile.identity, updatedAt: state.updatedAt ?? null, continuityRevision: continuity.revision },
      prd: { path: prd.path, sha256: prd.sha256, identity: prd.identity },
      spec: { path: spec.path, sha256: spec.sha256, identity: spec.identity },
      continuityAuthority: continuity.authority,
    },
    postimage: {
      prd: { path: prd.path, sha256: nextPrdSha256 },
      state: { sha256: sha256Bytes(JSON.stringify(nextState, null, 2) + "\n"), updatedAt: nextState.updatedAt, continuityRevision: nextContinuity.revision },
      poGateAuthority: nextAuthority,
      continuityAuthority: nextContinuity.authority,
    },
    assurance: { regularFilesOnly: true, linksRejected: true },
  };
  return { ok: true, payload, planSha256: sha256CanonicalJson(payload), nextPrdBytes, nextState };
}

export function runPoAuthorityAcknowledgeCommand(sub, rest, deps) {
  const plan = sub === "po-authority-acknowledge-plan"
    ? parsePoAcknowledgeFlags(rest, { apply: false })
    : null;
  if (sub === "po-authority-acknowledge-plan" && !plan.ok) {
    console.error(`Error: PO authority acknowledge plan arguments are invalid (${plan.error}). Usage: po-authority-acknowledge-plan --by <name> --runner <claude|codex|antigravity> [--root <project-dir>].`);
    return 2;
  }
  const parsedApply = sub === "po-authority-acknowledge-apply"
    ? parsePoAcknowledgeFlags(rest, { apply: true })
    : null;
  if (sub === "po-authority-acknowledge-apply" && !parsedApply.ok) {
    console.error(`Error: PO authority acknowledge apply arguments are invalid (${parsedApply.error}). Usage: po-authority-acknowledge-apply --plan-sha256 <sha256> --updated-at <ISO-8601> --by <name> --activate [--runner claude|codex|antigravity] [--root <project-dir>].`);
    return 2;
  }
  const selectedRoot = sub === "po-authority-acknowledge-plan" ? plan.value.root : parsedApply.value.root;
  deps = selectedRoot === undefined ? deps : { ...deps, dir: resolve(selectedRoot) };
  const planBy = plan?.value.by ?? null;
  const apply = parsedApply?.value ?? null;
  const changingProfile = (plan?.value.profile ?? apply?.profile) !== undefined;
  const changeDeps = changingProfile ? {
    acknowledgeProfile: plan?.value.profile ?? apply.profile,
    acknowledgeReason: plan?.value.reason ?? apply.reason,
  } : {};
  if (sub === "po-authority-acknowledge-plan" && existsSync(rebindTransactionPath(deps.dir))) {
    console.error("Error: PO authority acknowledge recovery is pending; replay the exact previously confirmed apply action.");
    return 2;
  }
  if (sub === "po-authority-acknowledge-apply") {
    // AGY-PRDGATE-1 (docs/adr/0021-prd-po-gate.md addendum; ADR-0061 Decision 2:
    // a new gate must not invent its own ritual). This is an ORDINARY command a
    // ready agent session could otherwise run itself, with --by supplied only by
    // the agent's own claim about what the PO said in chat -- exactly the
    // "gate held != gate fulfilled" risk ADR-0021's R-M14 addendum named but
    // never mechanically enforced. The ordinary/default posture uses the
    // attended-terminal ceremony.  The committed global `human_approval: chat`
    // product choice is explicitly non-attested, so it instead records a clear
    // chat-attributed-unattested marker and must not touch a TTY. Stateless,
    // single-call design (mirrors
    // project-onboarding-v3.mjs's kickoff --language/--profile gate,
    // AGY-CHATADAPTER-2) rather than approve-push's persisted
    // pendingPushChallenge: ADR-0061 Decision 1 forbids "a hash pasted from one
    // output into another input", which rules out planSha256 as the confirmed
    // value; --by is already the value the PO must personally attest to, so
    // there is nothing to generate and no state to hold between calls. Placed
    // as the first statement in this branch, before the lock/transaction below,
    // so an unattended or mismatched attempt touches no lock and no rebind
    // transaction file.
    // Global chat attribution is never a substitute for this separate,
    // deliberate profile decision. The unchanged primitive is the attended
    // step; the runner guard must also exclude agent-created PTYs.
    const globalChat = !changingProfile && committedGlobalChatHumanApproval(deps.dir, deps);
    let confirmationPlan = null;
    if (changingProfile) {
      if (!isAttendedTerminal(deps)) {
        console.error("Error: po-authority-acknowledge-apply refused (CHAT-GATE-NOT-ATTENDED); profile changes require the PO's external attended terminal, including under global chat approval.");
        const action = boundedCopySafeCommand({ executable: process.execPath, argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), ...rest] });
        console.error(JSON.stringify({ schema: PO_ACK_APPLY_SCHEMA, status: "confirmation-required", applyAction: action }));
        return 1;
      }
      if (!existsSync(rebindTransactionPath(deps.dir))) {
        const existing = readStateRaw(deps.dir);
        for (const candidateRunner of apply.runner === undefined ? ["claude", "codex", "antigravity"] : [apply.runner]) {
          const candidatePlan = buildPoAuthorityAcknowledgePlan(deps.dir, {
            ...deps, ...changeDeps, acknowledgeBy: apply.by,
            acknowledgeGlobalHumanApproval: false, acknowledgeRunner: candidateRunner,
          }, existing, apply.plannedAt);
          if (candidatePlan.ok && candidatePlan.planSha256 === apply.planSha256) {
            confirmationPlan = candidatePlan;
            break;
          }
        }
        if (confirmationPlan === null) {
          console.error("Error: PO profile-change acknowledgement plan is stale; zero mutation.");
          return 2;
        }
      }
    }
    if (!globalChat) {
      const binding = confirmationPlan?.payload.profileChange;
      const confirmation = requireAttendedChatGateConfirmation({
        summaryLines: [
          changingProfile ? "PO PROFILE CHANGE CONFIRMATION -- read before you type the value:" : "PO PLAN ACKNOWLEDGEMENT CONFIRMATION -- read before you type the value:",
          `  by: ${apply.by}`,
          `  plan-sha256: ${apply.planSha256}`,
          `  updated-at: ${apply.plannedAt}`,
          ...(binding === undefined ? (changingProfile ? ["  recovery journal pending: exact rollback/revalidation only; no stale profile approval"] : []) : [
            `  selected profile: ${binding.from}`,
            `  requested profile: ${binding.to}`,
            `  reason: ${binding.reason}`,
            `  state-sha256: ${binding.stateSha256}`,
            `  continuity revision: ${binding.continuityRevision}`,
            `  PRD: ${binding.prd.path} (${binding.prd.sha256})`,
            `  Spec: ${binding.spec.path} (${binding.spec.sha256})`,
            `  candidate: ${binding.candidate.commit} / ${binding.candidate.tree}`,
          ]),
          `  confirmation value: ${PO_ACK_APPLY_CONFIRMATION_TOKEN}`,
        ],
        expected: PO_ACK_APPLY_CONFIRMATION_TOKEN,
        dependencies: deps,
      });
      if (!confirmation.ok) {
        if (confirmation.code === "CHAT-GATE-NOT-ATTENDED") {
          console.error(`Error: po-authority-acknowledge-apply refused (CHAT-GATE-NOT-ATTENDED); a human must confirm --by ${apply.by} directly, in their own attended terminal -- an agent's own tool call cannot complete this step.`);
          console.error("Re-run this EXACT command yourself and type the value shown above when prompted:");
          console.error(`node plugins/pipeline-core/scripts/pipeline-state.mjs po-authority-acknowledge-apply --root ${JSON.stringify(realpathSync(resolve(deps.dir)))} --plan-sha256 ${apply.planSha256} --updated-at ${apply.plannedAt} --by ${JSON.stringify(apply.by)} --activate${apply.runner ? ` --runner ${apply.runner}` : ""}`);
        } else {
          console.error(`Error: po-authority-acknowledge-apply refused (${confirmation.code}); the typed value did not match the confirmation value shown above.`);
        }
        return 1;
      }
    }
    let runnerResolved = resolvePoRebindRunner(apply.runner ?? confirmationPlan?.payload.runner, deps.env ?? process.env);
    let runner = runnerResolved.ok ? runnerResolved.runner : null;
    if (!runner && apply.runner === undefined) {
      const existing = readStateRaw(deps.dir);
      for (const candidateRunner of ["claude", "codex", "antigravity"]) {
        const candidateDeps = {
          ...deps,
          ...changeDeps,
          acknowledgeBy: apply.by,
          acknowledgeGlobalHumanApproval: globalChat,
          acknowledgeRunner: candidateRunner,
        };
        const testPlan = buildPoAuthorityAcknowledgePlan(deps.dir, candidateDeps, existing, apply.plannedAt);
        if (testPlan.ok && testPlan.planSha256 === apply.planSha256) {
          runner = testPlan.payload.runner ?? candidateRunner;
          break;
        }
      }
    }
    if (!runner) {
      console.error(`Error: po-authority-acknowledge-apply refused (${runnerResolved.code ?? "PO-REBIND-RUNNER-UNKNOWN"}); no --runner was given and no recognized runner environment marker (CLAUDECODE, ANTIGRAVITY_AGENT, AI_AGENT, CODEX_SESSION_ID, CODEX_THREAD_ID) is set. Re-run with an explicit --runner claude|codex|antigravity instead of relying on a guessed default.`);
      return 2;
    }
    const ackDeps = { ...deps, ...changeDeps, acknowledgeBy: apply.by, acknowledgeGlobalHumanApproval: globalChat, acknowledgeRunner: runner };
    const lock = acquireContinuityLock(ackDeps.dir, PO_REBIND_LOCK_TOKEN, ackDeps);
    if (!lock.ok) { console.error(`Error: PO authority acknowledge refused (${lock.code}); zero mutation.`); return 2; }
    try {
      const io = { replace: ackDeps.replaceRebindPrdFdContents ?? ((fd, bytes) => { ftruncateSync(fd, 0); let offset = 0; while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset, offset); fsyncSync(fd); }), rename: ackDeps.renameRebindPrd ?? renameSync, sync: ackDeps.syncRebindDirectory ?? syncDirectory };
      const stateIo = { replace: ackDeps.replaceRebindStateFdContents ?? io.replace, rename: ackDeps.renameRebindState ?? renameSync, sync: ackDeps.syncRebindDirectory ?? syncDirectory };
      const recovered = recoverRebindTransaction(ackDeps.dir, apply.planSha256, lock.ownerNonce, io, stateIo);
      if (!recovered.ok) { console.error(`Error: PO authority acknowledge recovery refused (${recovered.code}); zero new mutation.`); return 2; }
      if (recovered.kind === "rolled-back") { console.error("Error: PO authority acknowledge recovered its interrupted transaction; regenerate and confirm a new plan."); return 2; }
      return runPoAuthorityRebindApply(apply, ackDeps, lock, io, stateIo, {
        buildPlan: buildPoAuthorityAcknowledgePlan,
        resultSchema: PO_ACK_APPLY_SCHEMA,
        resultCode: "PO-ACK-APPLIED",
        runner,
      });
    } finally { psFacadeOps.releaseContinuityLock(lock); }
  }
  const existing = readStateRaw(deps.dir);
  const runnerResolved = resolvePoRebindRunner(plan.value.runner, deps.env ?? process.env);
  if (!runnerResolved.ok) {
    console.error(`Error: po-authority-acknowledge-plan refused (${runnerResolved.code}); --runner must be claude, codex, or antigravity.`);
    return 2;
  }
  const ackDeps = {
    ...deps,
    ...changeDeps,
    acknowledgeBy: planBy,
    acknowledgeGlobalHumanApproval: !changingProfile && committedGlobalChatHumanApproval(deps.dir, deps),
    acknowledgeRunner: runnerResolved.runner,
  };
  const planned = buildPoAuthorityAcknowledgePlan(ackDeps.dir, ackDeps, existing);
  if (!planned.ok) {
    console.error(`Error: PO authority acknowledge refused (${planned.code}); zero mutation.`);
    return 2;
  }
  const applyArgv = [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "po-authority-acknowledge-apply", "--root", planned.payload.root, "--plan-sha256", planned.planSha256, "--updated-at", planned.payload.plannedAt, "--by", planBy, "--activate", "--runner", runnerResolved.runner,
    ...(changingProfile ? ["--profile", plan.value.profile, "--reason", plan.value.reason] : [])];
  console.log(JSON.stringify({ ...planned.payload, planSha256: planned.planSha256, applyAction: {
    ...boundedCopySafeCommand({ executable: process.execPath, argv: applyArgv }),
    mutation: true, requiresConfirmation: true, requiresHostBoundary: true,
  } }, null, 2));
  return 0;
}

export function runPoAuthorityRebindCommand(sub, rest, deps) {
  if (sub === "po-authority-rebind-plan" && rest.length !== 0) { console.error("Error: PO authority rebind plan takes no arguments."); return 2; }
  const apply = sub === "po-authority-rebind-apply" ? parsePoRebindApply(rest) : null;
  if (sub === "po-authority-rebind-apply" && apply === null) { console.error("Error: PO authority rebind apply requires --plan-sha256 <sha256> --updated-at <ISO-8601> --activate [--runner claude|codex|antigravity]."); return 2; }
  if (sub === "po-authority-rebind-plan" && existsSync(rebindTransactionPath(deps.dir))) {
    console.error("Error: PO authority rebind recovery is pending; replay the exact previously confirmed apply action.");
    return 2;
  }
  if (sub === "po-authority-rebind-apply") {
    const runnerResolved = resolvePoRebindRunner(apply.runner, deps.env ?? process.env);
    if (!runnerResolved.ok) {
      console.error(`Error: po-authority-rebind-apply refused (${runnerResolved.code}); no --runner was given and no recognized runner environment marker (CLAUDECODE, ANTIGRAVITY_AGENT, AI_AGENT, CODEX_SESSION_ID, CODEX_THREAD_ID) is set. Re-run with an explicit --runner claude|codex|antigravity instead of relying on a guessed default.`);
      return 2;
    }
    const runner = runnerResolved.runner;
    const lock = acquireContinuityLock(deps.dir, PO_REBIND_LOCK_TOKEN, deps);
    if (!lock.ok) { console.error(`Error: PO authority rebind refused (${lock.code}); zero mutation.`); return 2; }
    try {
      const io = { replace: deps.replaceRebindPrdFdContents ?? ((fd, bytes) => { ftruncateSync(fd, 0); let offset = 0; while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset, offset); fsyncSync(fd); }), rename: deps.renameRebindPrd ?? renameSync, sync: deps.syncRebindDirectory ?? syncDirectory };
      const stateIo = { replace: deps.replaceRebindStateFdContents ?? io.replace, rename: deps.renameRebindState ?? renameSync, sync: deps.syncRebindDirectory ?? syncDirectory };
      const recovered = recoverRebindTransaction(deps.dir, apply.planSha256, lock.ownerNonce, io, stateIo);
      if (!recovered.ok) { console.error(`Error: PO authority rebind recovery refused (${recovered.code}); zero new mutation.`); return 2; }
      if (recovered.kind === "rolled-back") { console.error("Error: PO authority rebind recovered its interrupted transaction; regenerate and confirm a new plan."); return 2; }
      return runPoAuthorityRebindApply(apply, deps, lock, io, stateIo, { runner });
    } finally { psFacadeOps.releaseContinuityLock(lock); }
  }
  const existing = readStateRaw(deps.dir);
  const planned = buildPoAuthorityRebindPlan(deps.dir, deps, existing, apply?.plannedAt);
  if (!planned.ok) {
    console.error(`Error: PO authority rebind refused (${planned.code}); zero mutation.`);
    return 2;
  }
  if (sub === "po-authority-rebind-plan") {
    const runnerResolved = resolvePoRebindRunner(undefined, deps.env ?? process.env);
    if (!runnerResolved.ok) {
      console.error(`Error: po-authority-rebind-plan refused (${runnerResolved.code}); no recognized runner environment marker (CLAUDECODE, ANTIGRAVITY_AGENT, AI_AGENT, CODEX_SESSION_ID, CODEX_THREAD_ID) is set.`);
      return 2;
    }
    console.log(JSON.stringify({ ...planned.payload, planSha256: planned.planSha256, applyAction: {
      executable: process.execPath,
      argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "po-authority-rebind-apply", "--plan-sha256", planned.planSha256, "--updated-at", planned.payload.plannedAt, "--activate", "--runner", runnerResolved.runner],
      mutation: true, requiresConfirmation: true, requiresHostBoundary: true,
    } }, null, 2));
    return 0;
  }
}

export function runPoAuthorityDecisionCommand(sub, rest, deps) {
  if (sub === "po-authority-decision-plan" && rest.length !== 0) {
    console.error("Error: PO authority decision plan takes no arguments.");
    return 2;
  }
  const selection = sub === "po-authority-decision-select" ? parsePoDecisionSelection(rest) : null;
  const apply = sub === "po-authority-decision-apply" ? parsePoDecisionApply(rest) : null;
  if (sub === "po-authority-decision-select" && selection === null) {
    console.error("Error: PO authority selection requires --plan-sha256 <sha256> --planned-at <ISO-8601> --selection <prd|spec> [--runner claude|codex|antigravity].");
    return 2;
  }
  if (sub === "po-authority-decision-apply" && apply === null) {
    console.error("Error: PO authority decision apply requires --plan-sha256 <sha256> --selection-digest <sha256> --planned-at <ISO-8601> --selection spec --activate [--runner claude|codex|antigravity].");
    return 2;
  }
  if (sub !== "po-authority-decision-apply") {
    if (existsSync(rebindTransactionPath(deps.dir))) {
      console.error("Error: PO authority decision recovery is pending; replay the exact previously confirmed apply action.");
      return 2;
    }
    const existing = readStateRaw(deps.dir);
    const planned = buildPoAuthorityDecisionPlan(deps.dir, deps, existing, selection?.plannedAt);
    if (!planned.ok) {
      console.error(`Error: PO authority decision refused (${planned.code}); zero mutation.`);
      return 2;
    }
    if (selection && selection.planSha256 !== planned.planSha256) {
      console.error("Error: PO authority decision plan is stale; zero mutation.");
      return 2;
    }
    const writer = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    if (sub === "po-authority-decision-plan") {
      const runnerResolved = resolvePoRebindRunner(undefined, deps.env ?? process.env);
      if (!runnerResolved.ok) {
        console.error(`Error: po-authority-decision-plan refused (${runnerResolved.code}); no recognized runner environment marker (CLAUDECODE, ANTIGRAVITY_AGENT, AI_AGENT, CODEX_SESSION_ID, CODEX_THREAD_ID) is set.`);
        return 2;
      }
      const restore = restoreAdvice({ root: deps.dir });
      console.log(JSON.stringify({
        ...planned.payload,
        ...(restore === null ? {} : {
          restoreAction: {
            label: "restore the approved bytes",
            executable: process.execPath,
            argv: [
              fileURLToPath(new URL("./authority-restore.mjs", import.meta.url)),
              "restore",
              "--root",
              planned.payload.root,
            ],
            paths: restore.paths,
            mutation: true,
            requiresConfirmation: false,
          },
        }),
        selectionActions: [
          {
            selectedCandidate: "prd",
            status: "unavailable",
            code: "PO-DECISION-REFERENCED-SPEC-BYTES-UNAVAILABLE",
            mutation: false,
          },
          {
            selectedCandidate: "spec",
            status: "available",
            executable: process.execPath,
            argv: [
              writer,
              "po-authority-decision-select",
              "--plan-sha256",
              planned.planSha256,
              "--planned-at",
              planned.payload.plannedAt,
              "--selection",
              "spec",
              "--runner",
              runnerResolved.runner,
            ],
            mutation: false,
            requiresConfirmation: true,
          },
        ],
      }, null, 2));
      return 0;
    }
    if (selection.selection === "prd") {
      console.error("Error: PO authority PRD selection is not safely formable because the referenced Spec bytes are unavailable; zero mutation.");
      return 2;
    }
    const runnerResolved = resolvePoRebindRunner(selection.runner, deps.env ?? process.env);
    if (!runnerResolved.ok) {
      console.error(`Error: po-authority-decision-select refused (${runnerResolved.code}); no --runner was given and no recognized runner environment marker (CLAUDECODE, ANTIGRAVITY_AGENT, AI_AGENT, CODEX_SESSION_ID, CODEX_THREAD_ID) is set.`);
      return 2;
    }
    console.log(JSON.stringify({
      schema: PO_DECISION_SELECTION_SCHEMA,
      status: "selected",
      root: planned.payload.root,
      planSha256: planned.planSha256,
      selectionDigest: planned.selectionDigest,
      selectedCandidate: "spec",
      applyAction: {
        executable: process.execPath,
        argv: [
          writer,
          "po-authority-decision-apply",
          "--plan-sha256",
          planned.planSha256,
          "--selection-digest",
          planned.selectionDigest,
          "--planned-at",
          planned.payload.plannedAt,
          "--selection",
          "spec",
          "--activate",
          "--runner",
          runnerResolved.runner,
        ],
        mutation: true,
        requiresConfirmation: true,
        requiresHostBoundary: true,
      },
    }, null, 2));
    return 0;
  }
  const lock = acquireContinuityLock(deps.dir, PO_REBIND_LOCK_TOKEN, deps);
  if (!lock.ok) {
    console.error(`Error: PO authority decision refused (${lock.code}); zero mutation.`);
    return 2;
  }
  try {
    const io = {
      replace: deps.replaceRebindPrdFdContents ?? ((fd, bytes) => {
        ftruncateSync(fd, 0);
        let offset = 0;
        while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset, offset);
        fsyncSync(fd);
      }),
      rename: deps.renameRebindPrd ?? renameSync,
      sync: deps.syncRebindDirectory ?? syncDirectory,
    };
    const stateIo = {
      replace: deps.replaceRebindStateFdContents ?? io.replace,
      rename: deps.renameRebindState ?? renameSync,
      sync: deps.syncRebindDirectory ?? syncDirectory,
    };
    const recovered = recoverRebindTransaction(
      deps.dir,
      apply.selectionDigest,
      lock.ownerNonce,
      io,
      stateIo,
    );
    if (!recovered.ok) {
      console.error(`Error: PO authority decision recovery refused (${recovered.code}); zero new mutation.`);
      return 2;
    }
    if (recovered.kind === "rolled-back") {
      console.error("Error: PO authority decision recovered its interrupted transaction; regenerate and confirm a new plan.");
      return 2;
    }
    // The decision-apply caller has no CLI-level --runner flag of its own
    // (parsePoDecisionApply never returns a `runner` field), so this mirrors
    // the rebind path's own absent-flag case exactly: resolvePoRebindRunner
    // falls through to the CLAUDECODE env marker, never to a literal default
    // here. This closes the residue tracked in backlog/items/2026-08-08-the-
    // authority-decision-apply-path-still-defaults-to-codex.md -- the in-
    // transaction V4 readback (bootstrap/session/dispatch) is runner-
    // dependent (sourceEnablesRunner admission, requiresNativeRuntimeReadback,
    // RUNNERS_WITHOUT_APP_SERVER) and gates the postimage readback that must
    // be `ready` for the apply to succeed, so an implicit Codex identity here
    // was reachable and consequential for a Claude-rooted project.
    const runnerResolved = resolvePoRebindRunner(apply.runner, deps.env ?? process.env);
    if (!runnerResolved.ok) {
      console.error(`Error: po-authority-decision-apply refused (${runnerResolved.code}); no --runner was given and no recognized runner environment marker (CLAUDECODE, ANTIGRAVITY_AGENT, AI_AGENT, CODEX_SESSION_ID, CODEX_THREAD_ID) is set. Re-run with an explicit --runner claude|codex|antigravity instead of relying on a guessed default.`);
      return 2;
    }
    const runner = runnerResolved.runner;
    return runPoAuthorityRebindApply(apply, deps, lock, io, stateIo, {
      buildPlan: buildPoAuthorityDecisionPlan,
      resultSchema: "pipeline.po-authority-decision-apply.v1",
      resultCode: "PO-DECISION-APPLIED",
      runner,
    });
  } finally {
    psFacadeOps.releaseContinuityLock(lock);
  }
}

function runPoAuthorityRebindApply(apply, deps, lock, io, stateIo, {
  buildPlan = buildPoAuthorityRebindPlan,
  resultSchema = "pipeline.po-authority-rebind-apply.v1",
  resultCode = "PO-REBIND-APPLIED",
  // Both callers (po-authority-rebind-apply and po-authority-decision-apply)
  // now resolve this explicitly via resolvePoRebindRunner before reaching
  // here; there is no longer a caller that leaves this undefined so a
  // default two layers down (inspectProjectOnboardingV3's own "codex"
  // default) silently applies. See backlog/items/2026-08-08-the-authority-
  // decision-apply-path-still-defaults-to-codex.md.
  runner,
} = {}) {
  const existing = readStateRaw(deps.dir);
  const planned = buildPlan(deps.dir, deps, existing, apply.plannedAt);
  if (!planned.ok || apply.planSha256 !== planned.planSha256
    || (apply.selectionDigest !== undefined && apply.selectionDigest !== planned.selectionDigest)) {
    console.error("Error: PO authority rebind plan is stale; zero mutation."); return 2;
  }
  const transactionDigest = apply.selectionDigest ?? apply.planSha256;
  try {
    const current = readStateRaw(deps.dir);
    const rebuilt = buildPlan(deps.dir, deps, current, apply.plannedAt);
    if (!rebuilt.ok || rebuilt.planSha256 !== apply.planSha256
      || (apply.selectionDigest !== undefined && rebuilt.selectionDigest !== apply.selectionDigest)) {
      console.error("Error: PO authority rebind preimage drifted; zero mutation."); return 2;
    }
    const prdPath = rebuilt.payload.preimage.prd?.path
      ?? rebuilt.payload.candidates?.find((candidate) => candidate.id === "prd")?.path;
    const prePrdSha256 = rebuilt.payload.preimage.prd?.sha256
      ?? rebuilt.payload.candidates?.find((candidate) => candidate.id === "prd")?.sha256;
    const prePrdIdentity = rebuilt.payload.preimage.prd?.identity
      ?? rebuilt.payload.candidates?.find((candidate) => candidate.id === "prd")?.identity;
    const postimage = rebuilt.payload.postimage ?? rebuilt.postimage;
    const prd = physicalRebindFile(deps.dir, prdPath);
    const stateRelative = stateRelativePath(deps.dir);
    const stateFile = physicalRebindFile(deps.dir, stateRelative);
    if (prd === null || stateFile === null || prd.sha256 !== prePrdSha256
      || !sameJson(prd.identity, prePrdIdentity)
      || stateFile.sha256 !== rebuilt.payload.preimage.state.sha256
      || !sameJson(stateFile.identity, rebuilt.payload.preimage.state.identity)) {
      console.error("Error: PO authority rebind preimage identity drifted; zero mutation."); return 2;
    }
    const transaction = { schema: PO_REBIND_TXN_SCHEMA, planSha256: transactionDigest,
      prd: { path: prd.path, sha256: prd.sha256, postSha256: postimage.prd?.sha256 ?? postimage.prdSha256, bytesBase64: prd.bytes.toString("base64"), mode: Number(prd.identity.mode) & 0o777, identity: prd.identity },
      state: { path: stateRelative, sha256: stateFile.sha256, postSha256: postimage.state?.sha256 ?? postimage.stateSha256, bytesBase64: stateFile.bytes.toString("base64"), mode: Number(stateFile.identity.mode) & 0o777, identity: stateFile.identity } };
    const published = publishRebindTransaction(deps.dir, transaction, lock.ownerNonce);
    if (!published.ok) { console.error(`Error: PO authority rebind transaction prepare failed (${published.code}); zero authority mutation.`); return 2; }
    deps.afterRebindTransactionPrepared?.();
    if (deps.acknowledgeProfile !== undefined) {
      const fresh = buildPlan(deps.dir, deps, readStateRaw(deps.dir), apply.plannedAt);
      if (!fresh.ok || fresh.planSha256 !== apply.planSha256) {
        const cleared = clearRebindTransaction(deps.dir);
        console.error(`Error: PO profile-change preimage drifted before authority writes; ${cleared ? "zero new authority mutation" : "recovery journal retained"}.`);
        return 2;
      }
    }
    const prdWriteRequired = Buffer.compare(rebuilt.nextPrdBytes, prd.bytes) !== 0;
    const wrotePrd = prdWriteRequired
      ? writeRebindFile(prd.absolute, rebuilt.nextPrdBytes, prd.identity.mode, lock.ownerNonce, io.replace, io.rename, io.sync)
      : { ok: true, committed: false };
    if (!wrotePrd.ok) {
      const rolledBack = wrotePrd.committed === false || restoreRebindFile(prd.absolute, prd.bytes, prd.identity.mode, lock.ownerNonce, io);
      const cleared = rolledBack && clearRebindTransaction(deps.dir);
      console.error(`Error: PO authority rebind PRD write failed (${wrotePrd.code}); ${rolledBack && cleared ? "rollback verified" : "rollback unresolved"}.`);
      return 2;
    }
    deps.afterRebindPrdWritten?.();
    if (deps.acknowledgeProfile !== undefined) {
      let preStateDrift = false;
      if (!prdWriteRequired) {
        const fresh = buildPlan(deps.dir, deps, readStateRaw(deps.dir), apply.plannedAt);
        preStateDrift = !fresh.ok || fresh.planSha256 !== apply.planSha256;
      } else {
        const binding = rebuilt.payload.profileChange;
        const freshStateRaw = readStateRaw(deps.dir);
        const freshStateFile = physicalRebindFile(deps.dir, stateRelative);
        const freshPrdFile = physicalRebindFile(deps.dir, prd.path);
        const freshSpecFile = physicalRebindFile(deps.dir, binding.spec.path);
        const freshSelection = freshStateRaw.status === "ok" ? inspectSelectedPlanProfile(deps.dir, freshStateRaw.state) : null;
        const freshCandidate = (deps.gitCandidate ?? defaultGitCandidate)(deps.dir);
        preStateDrift = freshStateRaw.status !== "ok"
          || freshStateFile === null || freshStateFile.sha256 !== rebuilt.payload.preimage.state.sha256
          || !sameJson(freshStateFile.identity, rebuilt.payload.preimage.state.identity)
          || freshPrdFile === null || freshPrdFile.sha256 !== (postimage.prd?.sha256 ?? postimage.prdSha256)
          || freshSpecFile === null || freshSpecFile.sha256 !== binding.spec.sha256
          || !sameJson(freshSpecFile.identity, rebuilt.payload.preimage.spec.identity)
          || freshSelection?.ok !== true || freshSelection.intakeSha256 !== binding.intakeSha256
          || freshCandidate?.ok !== true
          || freshCandidate.commit !== binding.candidate.commit || freshCandidate.tree !== binding.candidate.tree;
      }
      if (preStateDrift) {
        const prdRolledBack = !prdWriteRequired || restoreRebindFile(prd.absolute, prd.bytes, prd.identity.mode, lock.ownerNonce, io);
        const cleared = prdRolledBack && clearRebindTransaction(deps.dir);
        console.error(`Error: PO profile-change state/document preimage drifted before State write; ${cleared ? "zero new authority mutation" : "recovery journal retained"}.`);
        return 2;
      }
    }
    const stateBytes = Buffer.from(JSON.stringify(rebuilt.nextState, null, 2) + "\n", "utf8");
    const wroteState = writeRebindFile(stateFile.absolute, stateBytes, stateFile.identity.mode, lock.ownerNonce, stateIo.replace, stateIo.rename, stateIo.sync);
    if (!wroteState.ok) {
      const stateRolledBack = wroteState.committed === false || restoreRebindFile(stateFile.absolute, stateFile.bytes, stateFile.identity.mode, lock.ownerNonce, stateIo);
      const prdRolledBack = !prdWriteRequired || restoreRebindFile(prd.absolute, prd.bytes, prd.identity.mode, lock.ownerNonce, io);
      const cleared = stateRolledBack && prdRolledBack && clearRebindTransaction(deps.dir);
      console.error(`Error: PO authority rebind State write failed (${wroteState.code}); ${stateRolledBack && prdRolledBack && cleared ? "rollback verified" : "rollback unresolved"}.`);
      return 2;
    }
    deps.afterRebindStateWritten?.();
    const postPrd = physicalRebindFile(deps.dir, prd.path);
    const postState = readStateRaw(deps.dir);
    const postStateFile = physicalRebindFile(deps.dir, stateRelativePath(deps.dir));
    const authority = (deps.poGateAuthority ?? ((request) => validatePoGateAuthorityForRepository(request)))({
      repoRoot: deps.dir,
      expectedPlanSha256: postimage.prd?.sha256 ?? postimage.prdSha256,
      expectedSpecSha256: postimage.poGateAuthority?.specSha256 ?? postimage.authority.specSha256,
    });
    // This transaction deliberately retains the sanctioned State lock through
    // postimage validation. The generic cleanup-recovery planner cannot
    // distinguish that live, caller-owned lock from unavailable cleanup
    // evidence, so exclude only that planner from this in-transaction readback.
    // All repository, runtime, Continuity, PO-authority, App Server and intent
    // predicates remain the real V4 inspection.
    const inTransactionV4Deps = {
      planSessionCleanupRecovery: () => ({
        schema: "pipeline.session-cleanup-recovery-plan.v1",
        status: "not-needed",
      }),
    };
    const inspectV4 = deps.v4Inspection
      ?? ((request) => inspectProjectOnboardingV3({ ...request, deps: inTransactionV4Deps }));
    const v4Readbacks = ["bootstrap", "session", "dispatch"]
      .map((intent) => inspectV4({ rootDir: deps.dir, intent, runner, deps: inTransactionV4Deps }));
    const expectedAuthority = postimage.poGateAuthority ?? postimage.authority;
    let profilePostimageOk = true;
    if (rebuilt.payload.profileChange !== undefined) {
      const binding = rebuilt.payload.profileChange;
      const selection = postState.status === "ok" ? inspectSelectedPlanProfile(deps.dir, postState.state) : null;
      const candidate = (deps.gitCandidate ?? defaultGitCandidate)(deps.dir);
      const spec = physicalRebindFile(deps.dir, binding.spec.path);
      profilePostimageOk = selection?.ok === true && selection.profile === binding.to
        && selection.intakeSha256 === binding.intakeSha256
        && candidate?.ok === true && candidate.commit === binding.candidate.commit && candidate.tree === binding.candidate.tree
        && spec?.sha256 === binding.spec.sha256 && sameJson(spec.identity, rebuilt.payload.preimage.spec.identity);
    }
    const postimageEvidence = {
      schema: "pipeline.po-authority-postimage-readback.v1",
      predicates: {
        prdDigest: {
          ok: postPrd?.sha256 === (postimage.prd?.sha256 ?? postimage.prdSha256),
          expected: postimage.prd?.sha256 ?? postimage.prdSha256,
          observed: postPrd?.sha256 ?? null,
        },
        stateFile: { ok: postStateFile !== null, observed: postStateFile === null ? "unavailable" : "regular" },
        stateValue: {
          ok: postState.status === "ok" && sameJson(postState.state, rebuilt.nextState),
          observed: postState.status,
        },
        poAuthority: {
          ok: authority?.ok === true && sameJson(authority.value, expectedAuthority),
          observed: authority?.ok === true ? "ready" : authority?.code ?? "unavailable",
        },
        v4Intents: v4Readbacks.map((readback, index) => ({
          intent: ["bootstrap", "session", "dispatch"][index],
          ok: readback?.status === "ready",
          status: readback?.status ?? "unavailable",
          diagnostics: Array.isArray(readback?.diagnostics)
            ? readback.diagnostics.map((diagnostic) => diagnostic?.code ?? "unknown")
            : [],
        })),
      },
    };
    deps.observeRebindPostimageEvidence?.(postimageEvidence);
    const postOk = postimageEvidence.predicates.prdDigest.ok
      && profilePostimageOk
      && postimageEvidence.predicates.stateFile.ok
      && postimageEvidence.predicates.stateValue.ok
      && postimageEvidence.predicates.poAuthority.ok
      && postimageEvidence.predicates.v4Intents.every((readback) => readback.ok);
    if (!postOk) {
      const stateRollback = restoreRebindFile(stateFile.absolute, stateFile.bytes, stateFile.identity.mode, lock.ownerNonce, stateIo);
      const prdRollback = !prdWriteRequired || restoreRebindFile(prd.absolute, prd.bytes, prd.identity.mode, lock.ownerNonce, io);
      const cleared = stateRollback && prdRollback && clearRebindTransaction(deps.dir);
      const predicateSummary = profilePostimageOk ? describeFailedPostimagePredicates(postimageEvidence) : "profile-change-bound-evidence";
      console.error(`Error: PO authority rebind postimage readback failed (${predicateSummary}); ${stateRollback && prdRollback && cleared ? "rollback verified" : "rollback unresolved"}.`);
      return 2;
    }
    if (!clearRebindTransaction(deps.dir)) {
      const stateRollback = restoreRebindFile(stateFile.absolute, stateFile.bytes, stateFile.identity.mode, lock.ownerNonce, stateIo);
      const prdRollback = !prdWriteRequired || restoreRebindFile(prd.absolute, prd.bytes, prd.identity.mode, lock.ownerNonce, io);
      console.error(`Error: PO authority rebind transaction close failed; ${stateRollback && prdRollback && clearRebindTransaction(deps.dir) ? "rollback verified" : "rollback unresolved"}.`);
      return 2;
    }
    console.log(JSON.stringify({
      schema: resultSchema,
      status: "applied",
      code: resultCode,
      root: rebuilt.payload.root,
      planSha256: rebuilt.planSha256,
      ...(apply.selectionDigest ? { selectionDigest: apply.selectionDigest, selectedCandidate: apply.selection } : {}),
      continuityRevision: rebuilt.nextState.continuity.revision,
      phase: rebuilt.nextState.activeFeature.phase,
    }));
    return 0;
  } catch { console.error("Error: PO authority rebind transaction failed; recovery journal retained."); return 2; }
}

// ---- PHX-WP-MUTABLE-REBIND-EXPLICIT-CLI: the deliberate, out-of-band rebind trigger --------
/**
 * `feature-package-rebind-mutable` (PHX-WP-MUTABLE-ARTIFACT-AUTOREBIND's own remaining design
 * question, per backlog/items/2026-08-17-acceptance-md-edits-repeatedly-drift-lifecycle-json-
 * bound-digest.md: "a dedicated CLI verb an operator or Elephant invokes explicitly").
 *
 * This is the ONLY place in this script that ever passes `autoRebindMutable: true` to
 * `validateFeaturePackage`. It is a deliberate, standalone, operator/Elephant-INITIATED
 * command -- never a silent side effect of `feature-package-apply` / `-reconcile` / `-plan` /
 * `-inspect` / `-status`, which stay exactly as unwired as PHX-WP-AUTOREBIND-WRITEPATH-
 * INVESTIGATE-FINISH left them (see the comment on `runFeaturePackageApplyCommand` above for
 * why: an internal recompute inside a write path that also consumes an approval-bound preview
 * digest cannot distinguish a routine edit from deliberate tampering). Called here, with no
 * preview digest to defeat and no approval gate to bypass, that risk does not apply: the
 * caller sees exactly what was rebound (or that nothing was) in the printed result, same as
 * running the command IS the audit signal.
 *
 * Routed ahead of `readState()`, like the read-only three: this verb's authority is the
 * `--root` repository's own topology, never the operator's local state file. It takes no
 * writer lock and keeps no recovery journal -- `validateFeaturePackage`'s own rebind write is
 * a single atomic `writeFileSync`, not a multi-step transaction, and `immutable`/`append-only`
 * artifacts are never touched by it (the mutability class test lives once, in
 * `autoRebindMutableArtifact`, and is never made configurable from here or anywhere else).
 */
export const FEATURE_PACKAGE_REBIND_MUTABLE_SUBCOMMAND = "feature-package-rebind-mutable";

export function runFeaturePackageRebindMutableCommand(argv) {
  const sub = FEATURE_PACKAGE_REBIND_MUTABLE_SUBCOMMAND;
  const parsed = parseFeaturePackageReadFlags(argv, FEATURE_PACKAGE_REBIND_MUTABLE_FLAGS);
  if (!parsed.ok) return refuseFeaturePackageRead(sub, parsed.error);
  const flags = parsed.value;
  if (flags.root === undefined) return refuseFeaturePackageRead(sub, 'argument "--root <dir>" is required');
  const root = resolve(flags.root);
  let rootStat = null;
  try { rootStat = statSync(root); } catch { rootStat = null; }
  if (rootStat === null || !rootStat.isDirectory()) {
    return refuseFeaturePackageRead(sub, `argument "--root" does not name a readable directory: ${flags.root}`);
  }
  if (flags.manifest === undefined) {
    return refuseFeaturePackageRead(sub, 'argument "--manifest <repo-relative-path>" is required');
  }
  const manifest = featurePackageReadRelative(root, flags.manifest);
  if (manifest === null) {
    return refuseFeaturePackageRead(sub, `argument "--manifest" must be a canonical path inside --root: ${flags.manifest}`);
  }

  const checked = validateFeaturePackage(root, manifest, null, { autoRebindMutable: true });
  if (checked.receipt === null) {
    return refuseFeaturePackageRead(sub, `argument "--manifest" names an unreadable or malformed manifest: ${manifest} (${checked.findings.join("; ")})`);
  }
  const rebinds = Array.isArray(checked.rebinds) ? checked.rebinds : [];
  for (const rebind of rebinds) {
    console.log(`Rebound ${rebind.path} (${rebind.class}): ${rebind.from} -> ${rebind.to}`);
  }
  if (rebinds.length === 0) console.log(`No mutable-class artifact needed rebinding in ${manifest}.`);
  console.log(JSON.stringify({
    schema: FEATURE_PACKAGE_REBIND_MUTABLE_SCHEMA,
    ok: checked.ok,
    manifest: checked.receipt.manifest,
    featureId: checked.receipt.featureId,
    manifestSha256: checked.receipt.manifestSha256,
    rebindCount: rebinds.length,
    rebinds,
    findings: checked.findings,
  }, null, 2));
  return checked.ok ? 0 : 2;
}
