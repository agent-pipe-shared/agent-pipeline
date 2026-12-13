// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-15" (layer 14), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { DESIGN_REVIEW_MAX_ROUNDS, summarizeDesignReviewReceipt } from "../lib/design-review-receipt.mjs";
import { PUSH_THREAT_MODEL_ANSWER_MAX, PUSH_THREAT_MODEL_PRIVATE_IDENTIFIER_RULE, collectPushThreatModelFacts, completePushThreatModelAnswers, normalizePushThreatModelAnswers, pushThreatModelAnswerPrivateIdentifier, renderPushThreatModel, rewritePushThreatModelAnswers } from "../lib/push-threat-model-materialize.mjs";
import { derivePoGateRepositoryFingerprint } from "../lib/po-gate-authority.mjs";
import { appendExternalPushLedgerConsumption, checkExternalPushLedgerConsumption, externalPushLedgerGate } from "../lib/external-push-ledger.mjs";
import { isCriticalProofConsumedPrivately, readLastPrivateApproval, resolveCriticalApprovalCommonDir, writeCriticalApproval } from "../lib/critical-action-authorization.mjs";
import { resolvePrMergeBindingForPush } from "../lib/pr-merge-core.mjs";
import { inSealScope, readAuthoritySeal } from "../lib/authority-seal-reader.mjs";
import { SEAL_PLAN_PATH, advisoryBindingFromAdmission, buildSealPlan, provenanceUnavailableRefusal, readinessBindingFromSources, unreadableReviewRefusal } from "../lib/authority-seal-plan.mjs";
import { applyDesignInputRecapture, planDesignInputRecapture, readPromotionDesignInputCapture, updatePublicHandoverDuty, KickoffError as OnboardingContinuityKickoffError, inactiveLifecycleTransitionTimestamp } from "../lib/onboarding-continuity.mjs";
import { applyLegacyV2RevocationRecovery, bindPlanSpecApproval, planLegacyV2RevocationRecovery, revokePlanV2, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { discoverRepository } from "../lib/worktree-lifecycle.mjs";
import { criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { criticalProofWaiverFor, readCriticalHumanProofPolicy } from "../lib/critical-human-proof-policy.mjs";
import { criticalActionAuthority } from "../lib/critical-action-authorization-read.mjs";
import { verifyMergedPushRequest } from "../lib/close-acceptance-record.mjs";
import { chatAttributionRecord, requireAttendedChatGateConfirmation } from "../lib/chat-gate-ceremony.mjs";
import { criticalScratchArtifactPaths } from "./po-human-approval.mjs";
import { SCHEMA_ID, isBlank, parseExactFlags, readState } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { writerCommitSteps } from "../lib/writer-commit-capability.mjs";
import { SHA256_RE, readPhysicalScratchJson } from "../lib/pipeline-state-plan-approval-core.mjs";
import { DEFAULT_PUSH_THREAT_MODEL_DOC, PUSH_THREAT_MODEL_DEFAULT_PATH, defaultGitCommonDir, psFacadeOps } from "./pipeline-state-c34-1.mjs";
import { buildRequestedGovernanceGateAction, evaluateOptInDecisionReference, publishRequestedGovernanceGateAction, stateWriteSucceeded } from "./pipeline-state-c34-2.mjs";
import { LEGACY_V2_RECOVERY_PLAN_FLAGS, legacyV2RecoveryApplyAction, legacyV2RecoveryPlanRecord, verifyCriticalHumanProof } from "./pipeline-state-c34-4.mjs";
import { projectV1LegacyApprovalForSpecBind, resolvePushThreatModelArtifact } from "./pipeline-state-c34-5.mjs";
import { currentSealDocuments, printSealRefusal, removeSealPlanFile, writeSealPlanFile } from "./pipeline-state-c34-9.mjs";
import { approvalRecordedUnderProof, approverLabel, criticalProofRefusalHint, expiredMirrorNote, flagNamesWithOptionalBy } from "./pipeline-state-c34-11.mjs";
import { runApproveGateChangeAcknowledgement, runApproveMaintenanceRedCheck } from "./pipeline-state-c34-12.mjs";
import { syncPublicCurrentState } from "./pipeline-state-c34-13.mjs";

/**
 * C68C: does the second consumption record (PHX-2 external push ledger) hold this proof for this repository? `{ ok: true }` when the gate is off
 * (there is no second record) or the ledger entry reads back as exactly this proof and fingerprint; otherwise `{ ok: false, code }` with the
 * ledger's own code (an unresolvable topology counts as not holding it). Reads only; never appends.
 */
function externalLedgerHoldsProof(dir, proofSha256) {
  if (externalPushLedgerGate(dir) === "off") return { ok: true };
  try {
    const repository = discoverRepository(dir, { timeout: 5000 });
    return checkExternalPushLedgerConsumption({
      repositoryFingerprint: derivePoGateRepositoryFingerprint({ gitCommonDir: repository.commonDir, primaryRoot: repository.primaryRoot }),
      proofSha256,
    });
  } catch {
    return { ok: false, code: "PUSH-EXTERNAL-LEDGER-TOPOLOGY-UNRESOLVED" };
  }
}

export function handleStateVerb_13(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const parsed = parseExactFlags(rest, new Set(["by"]));
      if (!parsed.ok || isBlank(parsed.value.by)) {
        console.error("Error: plan-legacy-v2-revocation-recovery requires exactly --by <human-actor>.");
        return 2;
      }
      const preparedAt = now();
      const planned = planLegacyV2RevocationRecovery({
        state: base,
        expectedStateSha256: sha256CanonicalJson(base),
        by: parsed.value.by,
        at: preparedAt,
      });
      if (!planned.ok) {
        console.error(`Error: legacy V2 revocation recovery is unavailable (${planned.code}); no state was changed.`);
        return 2;
      }
      const record = legacyV2RecoveryPlanRecord({
        by: parsed.value.by,
        preparedAt,
        preimageSha256: planned.preimageSha256,
        postimageSha256: planned.postimageSha256,
      });
      const planSha256 = sha256CanonicalJson(record);
      console.log(JSON.stringify({
        ...record,
        planSha256,
        nextAction: {
          kind: "command",
          executable: "node",
          argv: ["plugins/pipeline-core/scripts/pipeline-state.mjs", ...legacyV2RecoveryApplyAction({
            by: parsed.value.by,
            preparedAt,
            preimageSha256: planned.preimageSha256,
            postimageSha256: planned.postimageSha256,
            planSha256,
          })],
          mutation: true,
          requiresConfirmation: true,
          requiresAttendedHumanOverride: true,
          humanAuthority: {
            kind: "one-time-guard-override",
            admission: "the exact non-ready apply remains guard-denied until the central adapter consumes a fresh Human-authorized capability",
            replay: "the capability is consumed before execution; the State writer separately accepts only the matching zero-write replay",
          },
        },
      }));
      return 0;
    }

}

export function handleStateVerb_14(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const parsed = parseExactFlags(rest, LEGACY_V2_RECOVERY_PLAN_FLAGS);
      if (!parsed.ok || parsed.value.activate !== "true" || isBlank(parsed.value.by)) {
        console.error("Error: apply-legacy-v2-revocation-recovery requires the exact planned --by, --prepared-at, --preimage-sha256, --postimage-sha256, --plan-sha256 and --activate true arguments.");
        return 2;
      }
      const value = parsed.value;
      const record = legacyV2RecoveryPlanRecord({
        by: value.by,
        preparedAt: value["prepared-at"],
        preimageSha256: value["preimage-sha256"],
        postimageSha256: value["postimage-sha256"],
      });
      if (sha256CanonicalJson(record) !== value["plan-sha256"]) {
        console.error("Error: legacy V2 revocation recovery plan digest is invalid; no state was changed.");
        return 2;
      }
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => applyLegacyV2RevocationRecovery({
          state: observed,
          expectedPreimageSha256: value["preimage-sha256"],
          expectedPostimageSha256: value["postimage-sha256"],
          by: value.by,
          at: value["prepared-at"],
        }),
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: legacy V2 revocation recovery failed before commit (${written.code}); no recovery was recorded.`);
        return 2;
      }
      const persisted = readState(dir);
      if (persisted.status !== "ok" || sha256CanonicalJson(persisted.state) !== value["postimage-sha256"]) {
        console.error("Error: legacy V2 revocation recovery postimage readback failed; inspect State before retry.");
        return 2;
      }
      psFacadeOps.syncNextActionDocs(dir, written.transition.state);
      console.log(written.replay
        ? "Legacy V2 revocation recovery already applied; zero-write replay accepted."
        : `Legacy V2 revocation recovery applied by "${value.by}"; lifecycle=\"draft\".`);
      return 0;
    }

}

export function handleStateVerb_15(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const by = flags.by;
      if (isBlank(by)) {
        console.error('Error: revoke-plan requires --by <name> (non-empty) -- an unattributed revocation is refused.');
        return 2;
      }
      const expectedPlanSha256 = base.planApproval?.poGateAuthority?.planSha256;
      const expectedSpecSha256 = base.planApproval?.poGateAuthority?.specSha256;
      let revokedAt;
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          revokedAt = observed.planRevocation?.revokedAt ?? now();
          const transition = revokePlanV2({
            state: observed,
            expectedStateSha256: sha256CanonicalJson(observed),
            expectedPlanSha256,
            expectedSpecSha256,
            by,
            at: revokedAt,
          });
          return transition.replay
            ? transition
            : { ...transition, state: { ...transition.state, schema: SCHEMA_ID, updatedAt: revokedAt } };
        },
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: revoke-plan requires a current exact v2 approval (${written.code}); no revocation was recorded.`);
        return 2;
      }
      psFacadeOps.syncNextActionDocs(dir, written.transition.state);
      console.log(written.replay
        ? `Plan revocation by "${by}" on ${revokedAt} already recorded.`
        : `Plan approval revoked by "${by}" on ${revokedAt}.`);
      return 0;
    }

}

export function handleStateVerb_16(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const parsed = parseExactFlags(rest, new Set(["by", "expected-plan-sha256", "expected-spec-sha256"]));
      if (!parsed.ok) {
        console.error("Error: bind-plan-spec requires exactly --by <name> --expected-plan-sha256 <64 lowercase hex> --expected-spec-sha256 <64 lowercase hex>.");
        return 2;
      }
      const by = parsed.value.by;
      const expectedPlanSha256 = parsed.value["expected-plan-sha256"];
      const expectedSpecSha256 = parsed.value["expected-spec-sha256"];
      if (isBlank(by) || !SHA256_RE.test(expectedPlanSha256) || !SHA256_RE.test(expectedSpecSha256)) {
        console.error("Error: bind-plan-spec requires non-blank --by and lowercase SHA-256 Plan and Spec digests.");
        return 2;
      }
      const authority = poGateAuthority({ repoRoot: dir, expectedPlanSha256, expectedSpecSha256 });
      if (
        !authority?.ok
        || typeof authority.value?.planPath !== "string"
        || authority.value.planPath !== base.activeFeature?.planPath
      ) {
        console.error(`Error: bind-plan-spec blocked by ${authority?.code ?? "PO-GATE-AUTHORITY-INVALID"}; repair the repository-scoped PO profile and matching PRD/Spec authority first.`);
        return 2;
      }
      let boundAt;
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          boundAt = observed.planApproval?.specBoundAt ?? now();
          const transitionState = projectV1LegacyApprovalForSpecBind(observed, expectedPlanSha256);
          const transition = bindPlanSpecApproval({
            state: transitionState,
            expectedStateSha256: sha256CanonicalJson(transitionState),
            poGateAuthority: authority.value,
            expectedPlanSha256,
            expectedSpecSha256,
            by,
            at: boundAt,
          });
          return transition.replay
            ? transition
            : { ...transition, state: { ...transition.state, updatedAt: boundAt } };
        },
        beforeCommit: () => {
          const observed = poGateAuthority({ repoRoot: dir, expectedPlanSha256, expectedSpecSha256 });
          return observed?.ok && JSON.stringify(observed.value) === JSON.stringify(authority.value)
            ? { ok: true }
            : { ok: false, code: observed?.code ?? "PO-GATE-AUTHORITY-STALE" };
        },
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: bind-plan-spec refused (${written.code}); no approval migration was recorded.`);
        return 2;
      }
      console.log(written.replay
        ? `Plan approval is already spec-bound for "${by}" on ${boundAt}.`
        : `Plan approval spec-bound by "${by}" on ${boundAt}.`);
      return 0;
    }

}

export function handleStateVerb_17(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      // A push cleared in chat mode (ADR-0056) must not demand proof paths the operator
      // deliberately stood down; every other binding stays exactly as strict as before.
      const pushMode = criticalProofWaiverFor(dir, "push");
      if (pushMode.code !== null && pushMode.code !== undefined) {
        console.error(`Error: approve-push refused (${pushMode.code}).`);
        return 2;
      }
      const pushWaived = pushMode.waived === true;
      // H-AC-12: `--decision-reference` is an OPTIONAL flag, admitted into the exact-flag set
      // ONLY when the caller actually passed it. `parseExactFlags` requires every named flag to
      // be PRESENT (`Object.keys(out).length === names.size`), so admitting it unconditionally
      // would break every existing invocation -- presence detection keeps the absent case's
      // flag set, parse result, approval record and state write byte-for-byte unchanged.
      const decisionReferenceRequested = rest.includes("--decision-reference");
      const actionEventRequested = rest.includes("--action-event-out");
      // C70 Z (T1 S3): `--merged-feature <id>` consumes the ONE merged acceptance-and-push proof the close committed to the feature's evidence, in place of the three proof paths; never in chat mode (the flag is then not admitted).
      const mergedRequested = rest.includes("--merged-feature");
      const prBaseRequested = rest.includes("--pr-base");
      const mergeMethodRequested = rest.includes("--merge-method");
      const deleteRemoteBranchRequested = rest.includes("--delete-remote-branch");
      if (!prBaseRequested && (mergeMethodRequested || deleteRemoteBranchRequested)) {
        console.error("Error: approve-push refuses --merge-method or --delete-remote-branch without --pr-base.");
        return 2;
      }
      if (mergedRequested && prBaseRequested) {
        console.error("Error: approve-push cannot combine --merged-feature with --pr-base.");
        return 2;
      }
      const pushBaseFlags = pushWaived
        ? ["by", "remote", "destination"]
        : mergedRequested ? ["by", "remote", "destination", "merged-feature"] : ["by", "remote", "destination", "proof-request", "proof-authority", "proof"];
      const expectedFlags = new Set([
        ...flagNamesWithOptionalBy(pushBaseFlags, rest), // C68 D1 (X2): without --by the name the PO recorded once for this machine stands in (never invented, EL-36)
        ...(decisionReferenceRequested ? ["decision-reference"] : []),
        ...(actionEventRequested ? ["action-event-out"] : []),
        ...(prBaseRequested ? ["pr-base", ...(mergeMethodRequested ? ["merge-method"] : []), ...(deleteRemoteBranchRequested ? ["delete-remote-branch"] : [])] : []),
      ]);
      const parsed = parseExactFlags(rest, expectedFlags);
      const by = approverLabel(parsed.value?.by, deps);
      if (!parsed.ok || by === null) {
        console.error(pushWaived
          ? 'Error: approve-push requires --by, --remote and --destination (gates.push_approval is "chat"; no external proof is demanded).'
          // NVA-R37-SIGWALKIT (backlog/items/2026-08-28-agents-talk-the-po-out-of-the-
          // signature-instead-of-walking-it.md): this refusal is what a fresh consumer
          // meets first, so it states the TRUE cost and offers exactly ONE route --
          // no "or switch to chat" alternative, no self-push suggestion. Naming an
          // alternative mode here (as an earlier version of this message did) taught an
          // agent to read the gate as a menu instead of a standing PO decision to walk;
          // `gates.push_approval` may only ever change by the PO's own act, never as a
          // route this refusal hands out.
          : 'Error: approve-push requires --by, --remote, --destination, --proof-request, --proof-authority and --proof. '
            + 'The three proof flags are demanded because gates.push_approval is "signature" (its default, and this '
            + 'project\'s configured value). The PO\'s actual part in producing them is ONE command and ONE '
            + 'passphrase: run `node plugins/pipeline-core/scripts/po-human-approval.mjs authorize-critical ...` '
            + '(docs/push-release-flow.md, Layers 2+3) and the PO types `approve`, then their passphrase, at the '
            + 'prompt -- that is the whole human ceremony. Every other value in that command (the subject hash, the '
            + 'candidate binding, the expiry, the --proof-request/--proof-authority/--proof paths it produces) is '
            + 'pure digest computation this agent performs itself first, needing no key at all. Follow '
            + 'docs/push-release-flow.md end to end. There is no other route: an agent must never propose switching '
            + 'the gates.push_approval mode, and must never suggest the PO complete the push without this ceremony '
            + '-- the signature is the one control in this model that is real protection rather than ceremony, and '
            + 'only the PO may change their own gate configuration.');
        return 2;
      }
      const head = gitHead(dir);
      if (!head.ok) {
        console.error(`Error: current commit (git rev-parse HEAD) could not be determined: ${head.error}`);
        console.error("Push approval NOT recorded -- forCommit is meaningless without a known commit.");
        return 2;
      }
      const approvedAt = now();
      // Push approval is an audit mutation, not a new lifecycle transition.
      // Preserve updatedAt only when Source can fully validate the existing
      // closed/discarded boundary; malformed or stale states keep the ordinary
      // mutation timestamp and remain subject to continuity refusal.
      const stateUpdatedAt = inactiveLifecycleTransitionTimestamp(dir, base) ?? approvedAt;
      const remote = parsed.value.remote;
      const destination = parsed.value.destination;
      if (typeof remote !== "string" || !/^[A-Za-z0-9._-]{1,80}$/u.test(remote)
        || typeof destination !== "string" || !/^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u.test(destination)) {
        console.error("Error: approve-push requires a safe --remote and full --destination ref.");
        return 2;
      }
      let prMerge;
      if (prBaseRequested) {
        const resolved = resolvePrMergeBindingForPush({ dir, remote, destination, prBase: parsed.value["pr-base"], ...(mergeMethodRequested ? { mergeMethod: parsed.value["merge-method"] } : {}), ...(deleteRemoteBranchRequested ? { deleteRemoteBranch: parsed.value["delete-remote-branch"] } : {}) });
        if (!resolved.ok) { console.error(`Error: approve-push refused (${resolved.code}); ${resolved.message}.`); return 2; }
        prMerge = resolved.prMerge;
      }
      let gatePlan = null;
      if (actionEventRequested) {
        const observedCandidate = gitCandidate(dir);
        if (!observedCandidate.ok || observedCandidate.commit !== head.commit) {
          console.error("Error: approve-push action event refused; current candidate commit/tree could not be determined.");
          return 2;
        }
        const candidate = { commit: observedCandidate.commit, tree: observedCandidate.tree };
        const threatModel = resolvePushThreatModelArtifact(dir);
        if (!threatModel.ok) {
          console.error(`Error: approve-push action event refused (${threatModel.code}).`);
          return 2;
        }
        const threatModelBinding = { path: threatModel.path, sha256: threatModel.sha256 };
        const subject = { sourceCommit: candidate.commit, remote, destination, threatModel: threatModelBinding, ...(prMerge === undefined ? {} : { prMerge }) };
        try {
          const approvalSubjectSha256 = criticalActionSubjectSha256({ kind: "push", candidate, subject });
          const eventOutPath = parsed.value["action-event-out"];
          const event = buildRequestedGovernanceGateAction({
            dir, state: base, eventOutPath, action: "push", candidate, approvalSubjectSha256,
          });
          gatePlan = { observed: observedCandidate, threatModel, eventOutPath, event };
        } catch (error) {
          console.error(`Error: approve-push action event refused (${error?.code ?? "GGA-PREFLIGHT"}); zero mutation.`);
          return 2;
        }
      }
      // Global chat is intentionally a terminal-free, non-attested attribution
      // route.  It still binds the approval to the exact commit/remote/ref below,
      // but it must not manufacture a challenge or read a TTY: doing either would
      // turn the PO's selected weak posture back into a terminal ceremony.
      if (pushWaived && pushMode.waiver?.mode !== "chat-attributed-unattested") {
        // Preserve the historical, action-local `gates.push_approval: chat`
        // ceremony for unmigrated projects.  Only the new committed global mode
        // intentionally removes this attended-terminal boundary.
        const pending = base?.pendingPushChallenge;
        const hasValidPending = pending && typeof pending.code === "string"
          && pending.forCommit === head.commit
          && pending.remote === remote
          && pending.destination === destination
          && pending.expiresAt && new Date(pending.expiresAt).getTime() > Date.now();
        if (!hasValidPending) {
          const code = `PO-${randomBytes(2).toString("hex").toUpperCase()}`;
          const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
          const challengeState = {
            ...base,
            schema: SCHEMA_ID,
            pendingPushChallenge: { code, forCommit: head.commit, remote, destination, expiresAt },
            updatedAt: stateUpdatedAt,
          };
          psFacadeOps.writeState(dir, challengeState, base);
          console.error(`[PO-CHALLENGE] Human confirmation required for push approval in chat mode.`);
          console.error(`The confirmation code is: ${code}`);
          console.error(`A human must now re-run this EXACT command themselves, directly in their own attended terminal (not through an agent's tool call), and type the code above when prompted:`);
          console.error(`node plugins/pipeline-core/scripts/pipeline-state.mjs approve-push --by ${JSON.stringify(by)} --remote ${JSON.stringify(remote)} --destination ${JSON.stringify(destination)}`);
          return 1;
        }
        const confirmation = requireAttendedChatGateConfirmation({
          summaryLines: [
            "PO PUSH APPROVAL CONFIRMATION -- read before you type the code:",
            `  approved by: ${by}`,
            `  remote/destination: ${remote} -> ${destination}`,
            `  commit: ${head.commit}`,
            `  code: ${pending.code}`,
          ],
          expected: pending.code,
          dependencies: deps,
        });
        if (!confirmation.ok) {
          console.error(confirmation.code === "CHAT-GATE-NOT-ATTENDED"
            ? "Error: approve-push refused (CHAT-GATE-NOT-ATTENDED); this command must be run by the PO directly in their own attended terminal -- an agent's own tool call cannot complete this step."
            : "Error: approve-push refused (CHAT-GATE-CONFIRMATION-MISMATCH); the typed value did not match the confirmation code shown above.");
          return 1;
        }
      }
      const observed = gatePlan?.observed ?? gitCandidate(dir);
      if (!observed.ok || observed.commit !== head.commit) {
        console.error("Error: current candidate commit/tree could not be determined; push proof was not recorded.");
        return 2;
      }
      const threatModel = gatePlan?.threatModel ?? resolvePushThreatModelArtifact(dir);
      if (!threatModel.ok) {
        // AC-3b: a refusal that only names the code leaves a consumer exactly as
        // stuck as they were before this could be materialized at all -- there is
        // exactly one path now, so there is exactly one refusal that means "it does
        // not exist yet", and it names the exact command that creates it. Any other
        // code (an unsafe file already sitting at that path, for instance) gets the
        // plain code: `materialize-push-threat-model` would only refuse again there.
        console.error(threatModel.code === "CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE"
          ? `Error: approve-push refused (${threatModel.code}); no push threat-model artifact exists yet at ` +
            `${PUSH_THREAT_MODEL_DEFAULT_PATH}. Run the "materialize-push-threat-model" subcommand of this ` +
            "script (from the same project directory as this command) to create it, review it, then retry approve-push."
          : `Error: approve-push refused (${threatModel.code}).`);
        return 2;
      }
      const threatModelBinding = { path: threatModel.path, sha256: threatModel.sha256 };
      // C70 Z: the merged route verifies the signed request and proof from HEAD's evidence (acceptance first), then records forCommit = the accepted candidate A and deliveryTip = HEAD, exactly what the push readers rebuild.
      const merged = mergedRequested && !pushWaived ? verifyMergedPushRequest({ root: dir, featureId: parsed.value["merged-feature"], headCommit: head.commit, remote, destination, threatModel: threatModelBinding, now: approvedAt,
        trustAnchors: (() => { const policy = readCriticalHumanProofPolicy(dir); return policy?.ok === true ? (policy.trustAnchors ?? (policy.trustAnchor ? [policy.trustAnchor] : [])) : []; })(),
        authorityOf: (candidateAt) => criticalActionAuthority({ state: base, kind: "push", candidate: candidateAt, projectDir: dir }) }) : null;
      const verified = merged !== null ? (merged.ok ? { ok: true, proof: merged.criticalProof } : { ok: false, code: merged.code }) : verifyCriticalHumanProof({
        dir, state: base, kind: "push", candidate: observed,
        subject: { sourceCommit: observed.commit, remote, destination, threatModel: threatModelBinding, ...(prMerge === undefined ? {} : { prMerge }) }, flags: parsed.value, now: approvedAt, required: true,
      });
      const approvalForCommit = merged?.ok === true ? merged.forCommit : head.commit;
      if (!verified.ok) {
        // Candidate 29 (Codex run 3, T3): name the one in-repository form a push admits, the exact scratch mirror.
        const mirrorCommon = defaultGitCommonDir(dir);
        const mirror = mirrorCommon.ok ? criticalScratchArtifactPaths(dir, mirrorCommon.path, "push") : null;
        // C68 D1 (R14/A7): an expired signature leaves its four fixed-name scratch mirrors behind, and the next wait would see them as the awaited proof: they are set aside first.
        const aside = expiredMirrorNote({ dir, kind: "push", code: verified.code });
        console.error(`Error: approve-push refused (${verified.code}); external proof was not consumed.${aside === "" ? "" : ` ${aside}`}${criticalProofRefusalHint(verified.code, "", mirror, verified.cause)}`);
        return 2;
      }
      const priorConsumption = base.criticalProofConsumption;
      if (priorConsumption !== undefined && (!Array.isArray(priorConsumption)
        || priorConsumption.some((entry) => !entry || typeof entry !== "object" || typeof entry.proofSha256 !== "string"))) {
        console.error("Error: approve-push refused (CRITICAL-PROOF-CONSUMPTION-INVALID).");
        return 2;
      }
      const consumed = Array.isArray(priorConsumption) ? priorConsumption : [];
      if (verified.proof !== null && consumed.some((entry) => entry.proofSha256 === verified.proof.proofSha256)) {
        console.error("Error: approve-push refused (CRITICAL-PROOF-REPLAY); external proof was already consumed.");
        return 2;
      }
      // D206: the approval and the proof consumption are written to the private store under the git
      // common directory, never to the tracked state file. A proof already consumed in the private store
      // (like one in the legacy tracked list above, or in the external ledger below) is a replay.
      const approvalCommon = resolveCriticalApprovalCommonDir(dir);
      if (approvalCommon === null) {
        console.error("Error: approve-push refused (CRITICAL-APPROVAL-STORE-UNAVAILABLE); the git common directory could not be resolved, so no approval can be recorded.");
        return 2;
      }
      if (verified.proof !== null && isCriticalProofConsumedPrivately(approvalCommon, verified.proof.proofSha256)) {
        // C68 D1 (X4): the same proof for the identical push request is the approval already recorded: say so, exit 0, change nothing. A burned proof or any other request stays a replay refusal.
        const already = approvalRecordedUnderProof({ common: approvalCommon, kind: "push", proof: verified.proof });
        if (already !== null && already.approval?.remote === remote && already.approval?.destination === destination && already.approval?.forCommit === approvalForCommit && JSON.stringify(already.approval?.prMerge ?? null) === JSON.stringify(prMerge ?? null)) {
          // C68C: the private store is only ONE of the two consumption records. With the external push ledger gate on, "already recorded" is answered only
          // when the ledger holds this proof for this repository too; a half-written state (approval stored, ledger append failed) stays a replay refusal
          // that names the missing entry. A retry never completes the append: the exclusive `wx` claim is made once, by the ceremony that stored the approval.
          const ledger = externalLedgerHoldsProof(dir, verified.proof.proofSha256);
          if (!ledger.ok) {
            console.error(`Error: approve-push refused (CRITICAL-PROOF-REPLAY); external proof was already consumed. The approval was stored privately but the external push ledger does not hold this proof (${ledger.code}); a retry cannot complete it: recovery is a fresh signing ceremony.`);
            return 2;
          }
          console.log(`push: already recorded (approved by "${already.approval?.approvedBy ?? "unknown"}" under this very proof for remote ${remote} and destination ${destination} at commit ${head.commit}); nothing was changed.`);
          return 0;
        }
        console.error("Error: approve-push refused (CRITICAL-PROOF-REPLAY); external proof was already consumed.");
        return 2;
      }
      // PHX-2 external ledger, resolved and read BEFORE anything is written, so a proof the external ledger
      // already holds is refused with zero mutation (the append below stays the exclusive `wx` claim).
      let externalLedgerFingerprint = null;
      if (verified.proof !== null && externalPushLedgerGate(dir) !== "off") {
        try {
          const repository = discoverRepository(dir, { timeout: 5000 });
          externalLedgerFingerprint = derivePoGateRepositoryFingerprint({
            gitCommonDir: repository.commonDir,
            primaryRoot: repository.primaryRoot,
          });
        } catch {
          // Same >=7-path throw surface as the read side; nothing has been written yet.
          console.error("Error: approve-push refused (PUSH-EXTERNAL-LEDGER-TOPOLOGY-UNRESOLVED).");
          return 2;
        }
        if (checkExternalPushLedgerConsumption({ repositoryFingerprint: externalLedgerFingerprint, proofSha256: verified.proof.proofSha256 }).code !== "PUSH-EXTERNAL-LEDGER-MISSING") {
          console.error("Error: approve-push refused (PUSH-EXTERNAL-LEDGER-ALREADY-CONSUMED).");
          return 2;
        }
      }
      // H-AC-12: the canonical decision ID is referenced and validated HERE -- after every
      // pre-existing check has passed and before the first mutation, since the grant becomes
      // effective only at `writeState` below. Refusing at this point leaves zero mutation.
      let decisionReference;
      if (decisionReferenceRequested) {
        const decision = evaluateOptInDecisionReference(dir, parsed.value["decision-reference"], observed);
        if (!decision.ok) {
          console.error(`Error: approve-push refused (${decision.code})${decision.detail === undefined ? "" : `; ${decision.detail}`}; human authority was NOT recorded.`);
          return 2;
        }
        decisionReference = decision.reference;
      }
      // The record states on its face what backed it: a consumed proof, or the waiver
      // and its reason. There is no third, unlabelled state.
      const approvalRecord = { approvedBy: by, approvedAt, forCommit: approvalForCommit, criticalProof: verified.proof, remote, destination, threatModel: threatModelBinding,
        ...(prMerge === undefined ? {} : { prMerge }),
        ...(merged?.ok === true ? { deliveryTip: merged.deliveryTip, acceptance: merged.acceptance, followUp: merged.followUp } : {}) };
      if (verified.waived?.mode === "chat-attributed-unattested") {
        approvalRecord.humanApproval = chatAttributionRecord({ kind: "push", by });
      }
      if (verified.waived !== undefined) approvalRecord.criticalProofWaiver = verified.waived;
      // Written only when one was supplied and validated, so `hooks/guard-push.mjs`'s own
      // opt-in dual-evaluation (its check (c)) has the reference to re-validate at read time.
      // Absent, the record is byte-identical to what this command wrote before.
      if (decisionReference !== undefined) approvalRecord.decisionReference = decisionReference;
      // D206 (backlog 2026-10-30-signature-approvals-dirty-the-tracked-state-file): the record and the
      // proof consumption go to the PRIVATE store (<git common dir>/agent-pipeline/critical-approvals/,
      // lib/critical-action-authorization.mjs), not into the tracked state file -- the tree stays clean,
      // so nothing between the approval and the push has to be reset by hand, and a reset can no longer
      // drop the replay entry. This record is still written strictly AFTER the signed subject was
      // computed (NVA-PUSHFOLD-1), which is now harmless: it is not in the working tree at all, so there
      // is nothing to fold and no `pendingAuditWrite` hint to carry. The consumption marker is claimed
      // exclusively (`wx`) inside `writeCriticalApproval`; a racing second use of the same proof loses.
      const stored = writeCriticalApproval({ gitCommonDir: approvalCommon, kind: "push", approval: approvalRecord, consumedAt: approvedAt });
      if (!stored.ok) {
        console.error(stored.code === "CRITICAL-PROOF-REPLAY"
          ? "Error: approve-push refused (CRITICAL-PROOF-REPLAY); external proof was already consumed."
          : `Error: approve-push refused (${stored.code}); the approval was not recorded.`);
        return 2;
      }
      if (actionEventRequested) {
        // The governance gate action event is only published against an approval that provably persisted.
        // The injectable state readback (`deps.physicalStateReadback`) is still consulted and still refuses
        // with PS-STATE-POSTIMAGE-READBACK; then the private record itself is read back.
        const stateReadback = (deps.physicalStateReadback ?? readState)(dir);
        if (stateReadback?.status !== "ok") {
          console.error("Error: approve-push refused (PS-STATE-POSTIMAGE-READBACK); the state could not be read back; the approval was recorded privately and no event was published.");
          return 2;
        }
        const readback = readLastPrivateApproval(approvalCommon, "push");
        if (readback?.forCommit !== approvalRecord.forCommit || readback?.approvedAt !== approvalRecord.approvedAt) {
          console.error("Error: approve-push refused (CRITICAL-APPROVAL-STORE-READBACK); the approval could not be read back from the private store.");
          return 2;
        }
      }
      // The ONE remaining tracked write: the action-local `gates.push_approval: chat` ceremony (a
      // `pendingPushChallenge` is present in the tracked state, because that ceremony's challenge step
      // already writes the tracked file). The Source-owned state-push authority observes exactly this
      // write (`statePushAfterWrite`), so it is kept as it was -- including `pendingAuditWrite: true` and
      // the fold in `push-prepare.mjs` -- while the private record above is what every gate reads
      // (private wins). Signature mode and the global chat mode never have a challenge and never reach it.
      if (base.pendingPushChallenge !== undefined) {
        const next = {
          ...base,
          schema: SCHEMA_ID,
          pushApproval: { lastApproved: { ...approvalRecord, pendingAuditWrite: true } },
          criticalProofConsumption: verified.proof === null
            ? consumed
            : [...consumed, { proofSha256: verified.proof.proofSha256, kind: "push", consumedAt: approvedAt }],
          updatedAt: stateUpdatedAt,
        };
        delete next.pendingPushChallenge;
        if (!stateWriteSucceeded(psFacadeOps.writeState(dir, next, base, {
          requirePhysicalReadback: actionEventRequested,
          physicalReadback: deps.physicalStateReadback,
        }))) {
          return 2;
        }
      }
      // PHX-2 additive external ledger (opt-in, see design doc §2/§5). Placed immediately
      // after the local write succeeds, and only when there is a real proof to bind (a
      // `chat`-mode waiver has no `criticalProof`, so `verified.proof` is null and there is
      // nothing to externally consume -- see the design's coverage-boundary note). `dir` is
      // passed to `externalPushLedgerGate`/`discoverRepository` for the same reason as the
      // read side: worktree-invariant roots, not the CLI's worktree-local cwd.
      // The topology was resolved (and the ledger read) before the private write above, so the only
      // way this append refuses now is a racing claim of the same proof; the private marker for it
      // is already burned, and recovery is a fresh signing ceremony, not a retry (design §4).
      if (externalLedgerFingerprint !== null) {
        const appended = appendExternalPushLedgerConsumption({
          repositoryFingerprint: externalLedgerFingerprint,
          proofSha256: verified.proof.proofSha256,
          consumedAt: approvedAt,
        });
        if (!appended.ok) {
          console.error(`Error: approve-push refused (${appended.code}).`);
          return 2;
        }
      }
      if (gatePlan !== null) {
        return publishRequestedGovernanceGateAction({
          dir, eventOutPath: gatePlan.eventOutPath, event: gatePlan.event,
        });
      }
      console.log(merged?.ok === true ? `Push approved by "${by}" under the merged acceptance of candidate ${merged.forCommit}, for its delivery tip ${merged.deliveryTip} (${approvedAt}).` : `Push approved by "${by}" for commit ${head.commit} (${approvedAt}).`);
      return 0;
    }

    // AC-3/AC-3b/AC-3c: materializes the plugin's shipped TEMPLATE
    // (`DEFAULT_PUSH_THREAT_MODEL_DOC`) into the project at the conventional
    // default path (`PUSH_THREAT_MODEL_DEFAULT_PATH`), so a consumer that has
    // configured nothing has something to review and `approve-push` has
    // something to bind. Never overwrites: an existing artifact at that path
    // may already back a recorded proof, and changing its bytes would
    // invalidate that proof (M-2 item 4, evidence/cb-1a-measurement.md) --
    // this command therefore refuses outright rather than offering a
    // --force, so there is no accidental route to that outcome.
    // Late binding step 4. Prepares ONE digest-bound seal plan for a DRAFT package and writes only that plan file (scratch/seal-plan.json,
    // replaced on every run, so a stale or orphaned plan retires itself). It never writes State. The approval is the seal: present-plan
    // puts the plan digest into the request the PO signs, approve-plan applies the plan in its own transaction.
}

export function handleStateVerb_18(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const reviewPaths = [];
      for (let index = 0; index < rest.length; index += 2) {
        if (rest[index] !== "--review-receipt" || typeof rest[index + 1] !== "string" || rest[index + 1].startsWith("--") || reviewPaths.includes(rest[index + 1]) || reviewPaths.length >= DESIGN_REVIEW_MAX_ROUNDS) {
          console.error(`Error: prepare-seal accepts only --review-receipt <repo-relative-json-path> (every receipt of the review chain, at most ${DESIGN_REVIEW_MAX_ROUNDS}), to bind the readiness review it should check.`);
          return 2;
        }
        reviewPaths.push(rest[index + 1]);
      }
      const continuity = base.continuity;
      const seal = readAuthoritySeal(continuity?.authority);
      const profile = typeof base.planSubmission?.profile === "string" ? base.planSubmission.profile : typeof base.selectedProfile === "string" ? base.selectedProfile : null;
      const stop = (refusal) => { printSealRefusal("prepare-seal", refusal); return 2; };
      let documents = null;
      let designInputCapture = null;
      let supersededDesignInputs = [];
      const reviews = [];
      if (seal.status === "draft" && inSealScope(profile)) {
        const docs = currentSealDocuments(dir, seal);
        if (!docs.ok) return stop(docs);
        documents = docs.documents;
        let capture;
        try { capture = (deps.readDesignInputCapture ?? readPromotionDesignInputCapture)({ rootDir: dir }); } catch { capture = { status: "unavailable" }; }
        if (capture?.status === "present") { designInputCapture = { path: capture.path, sha256: capture.sha256 }; supersededDesignInputs = capture.supersededSha256 ?? []; }
        else if (capture?.status === "drift") return stop(provenanceUnavailableRefusal("design-input.md no longer matches the bytes captured when the package was promoted"));
        else if (capture?.status !== "absent" && documents.designInput !== null) return stop(provenanceUnavailableRefusal("the promotion capture record of design-input.md is not readable"));
        const designInputPath = documents.designInput?.path ?? null;
        for (const path of reviewPaths) {
          const file = physicalRebindFile(dir, path);
          const summary = file === null ? { ok: false } : summarizeDesignReviewReceipt({ path, bytes: file.bytes });
          if (!summary.ok) return stop(unreadableReviewRefusal(path));
          reviews.push(readinessBindingFromSources(path, summary.summary.sources, designInputPath));
        }
        const admission = physicalRebindFile(dir, "project/design-advisory-admission.json");
        if (admission !== null) {
          let record = null;
          try { record = JSON.parse(admission.bytes.toString("utf8")); } catch { record = null; }
          const bound = advisoryBindingFromAdmission("project/design-advisory-admission.json", record);
          if (bound !== null) reviews.push(bound);
        }
        for (const extra of (deps.reviewBindings?.() ?? [])) reviews.push(extra);
      }
      const built = buildSealPlan({ authority: continuity?.authority, featureId: continuity?.featureId, revision: continuity?.revision, profile, documents, designInputCapture, reviews, supersededDesignInputs });
      if (!built.ok) {
        // A plan file left on a package that is already sealed is inert but orphaned: this command retires it (it never writes State).
        if (built.code === "PSP-ALREADY-SEALED" && removeSealPlanFile(dir)) console.log("The stray seal plan file (scratch/seal-plan.json) was retired; State was not changed.");
        return stop(built);
      }
      const persisted = writeSealPlanFile(dir, built.plan);
      if (!persisted.ok) { console.error(`Error: prepare-seal refused (${persisted.code}): ${persisted.message}.`); return 2; }
      console.log(JSON.stringify({ schema: "pipeline.authority-seal-prepare.v1", path: SEAL_PLAN_PATH, replay: persisted.replay, plan: built.plan }, null, 2));
      console.log(`Seal plan ${built.planSha256.slice(0, 12)}... prepared for State revision ${built.plan.stateRevision}; State was not changed.`);
      console.log("Next: submit-plan if the plan is not submitted yet (the submission changes the State revision, so prepare-seal runs after it), then present-plan --review-receipt (the request the PO signs now covers this plan digest), then approve-plan: the approval seals the PRD and the Spec. Edited a document? Run prepare-seal again; reopen-design stays available at any time.");
      return 0;
    }

    // Regenerates a generated design-input.md that holds a private identifier and records the new capture (draft packages only). Without
    // flags it prints the plan and writes nothing; with that plan's digest it applies it. State is not written.
}

export function handleStateVerb_19(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const applying = rest.length === 2 && rest[0] === "--plan-sha256" && /^[a-f0-9]{64}$/u.test(rest[1] ?? "");
      if (rest.length !== 0 && !applying) { console.error("Error: recapture-design-input accepts no arguments, or --plan-sha256 <digest> from its plan."); return 2; }
      const refused = (code, reason) => { console.error(`Error: recapture-design-input refused (${code}): ${reason}. Nothing was changed.`); return 2; };
      if (readAuthoritySeal(base.continuity?.authority).status !== "draft" || base.planApproved === true) {
        return refused("DESIGN-INPUT-RECAPTURE-NOT-DRAFT", "only an unapproved draft package may have its design input regenerated");
      }
      try {
        if (!applying) {
          const plan = planDesignInputRecapture({ rootDir: dir });
          console.log(JSON.stringify(plan, null, 2));
          console.log(`Next: review the two digests, then run recapture-design-input --plan-sha256 ${plan.planSha256}. Nothing was changed.`);
          return 0;
        }
        const result = applyDesignInputRecapture({ rootDir: dir, expectedPlanSha256: rest[1] });
        if (result.mutated) removeSealPlanFile(dir);
        console.log(JSON.stringify(result, null, 2));
        console.log(`Next: commit ${result.designInputPath} on its own, then run submit-plan if the plan is not submitted, prepare-seal with no arguments, and present-plan with the same --review-receipt paths as before. The PRD, the Spec and their reviews stay unchanged; their Source lines keep the earlier digest, and the private history records the step from it to the new one.`);
        return 0;
      } catch (error) {
        if (error instanceof OnboardingContinuityKickoffError) return refused(error.code, error.message);
        throw error;
      }
    }

}

export function handleStateVerb_20(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      // C68 D8 R6/A10/X11: either no flag, or the project's four answers to the judgement questions together (the sanctioned writer of the answers, because an
      // Elephant may not edit this file): `--answer-1 .. --answer-4`, or `--answers-file scratch/<name>.json` holding a JSON array of the four texts (free text about pushing
      // is refused by the shell guard inline). The answers replace only the generated, still unanswered judgement block of an existing file; a file that carries answers or was
      // edited around that block is never overwritten.
      const answerFlags = new Set(["answer-1", "answer-2", "answer-3", "answer-4"]);
      // C73 R2: `--rewrite-answers --answers-file scratch/<name>.json` replaces only the writer's own earlier ANSWERED block of an existing file (lib rewritePushThreatModelAnswers); nothing else takes that flag.
      const rewrite = rest[0] === "--rewrite-answers";
      const argsRest = rewrite ? rest.slice(1) : rest;
      const fromFile = argsRest[0] === "--answers-file";
      const parsed = argsRest.length === 0 && !rewrite ? { ok: true, value: {} } : parseExactFlags(argsRest, fromFile ? new Set(["answers-file"]) : answerFlags);
      const fileAnswers = fromFile && parsed.ok ? readPhysicalScratchJson(dir, parsed.value["answers-file"]) : null;
      if (!parsed.ok || (fromFile && !Array.isArray(fileAnswers)) || (rewrite && !fromFile)) {
        // This used to name a `--dir` flag. There is no such flag anywhere in this
        // script -- the project directory comes from CLAUDE_PROJECT_DIR or the cwd
        // (`projectDir()`) -- and `parseExactFlags` is closed, so a consumer who
        // followed the message got this same refusal back for obeying it.
        console.error("Error: materialize-push-threat-model takes no flags, or exactly the four answers together (--answer-1 .. --answer-4, each a non-empty text that does not start with --), or --answers-file scratch/<name>.json (a JSON array of the four texts), or --rewrite-answers --answers-file scratch/<name>.json to replace the answers this writer recorded earlier; run it from the project directory (or with CLAUDE_PROJECT_DIR set).");
        return 2;
      }
      const answers = argsRest.length === 0 ? null : fromFile ? fileAnswers : [...answerFlags].map((name) => parsed.value[name]);
      if (answers !== null && normalizePushThreatModelAnswers(answers) === null) {
        // C73 R2: name the rule when it is the private-identifier rule that refused (an email address, a home path), not the generic length text.
        const category = pushThreatModelAnswerPrivateIdentifier(answers);
        console.error(category !== null
          ? `Error: materialize-push-threat-model refused -- an answer holds a private identifier (${category}); answers are held to ${PUSH_THREAT_MODEL_PRIVATE_IDENTIFIER_RULE}. Rewrite that answer without it; nothing was written.`
          : `Error: materialize-push-threat-model refused -- every answer must be a non-blank text of at most ${PUSH_THREAT_MODEL_ANSWER_MAX} characters; nothing was written.`);
        return 2;
      }
      const target = resolve(dir, PUSH_THREAT_MODEL_DEFAULT_PATH);
      let completed = null;
      if (rewrite) {
        if (!existsSync(target)) {
          console.error(`Error: materialize-push-threat-model refused -- ${PUSH_THREAT_MODEL_DEFAULT_PATH} does not exist, so there is no earlier answered block to rewrite (run it without --rewrite-answers to create it); nothing was written.`);
          return 2;
        }
        try { completed = rewritePushThreatModelAnswers(readFileSync(target, "utf8"), answers); } catch { completed = null; }
        if (completed === null) {
          console.error(`Error: materialize-push-threat-model refused -- ${PUSH_THREAT_MODEL_DEFAULT_PATH} is unanswered or was edited, so it is not this writer's own answered output: an unanswered file takes the same answers without --rewrite-answers, an edited one is never rewritten; nothing was written.`);
          return 2;
        }
      } else if (answers !== null && existsSync(target)) { try { completed = completePushThreatModelAnswers(readFileSync(target, "utf8"), answers); } catch { completed = null; } }
      if (existsSync(target) && completed === null) {
        console.error(
          `Error: materialize-push-threat-model refused -- ${PUSH_THREAT_MODEL_DEFAULT_PATH} already exists. ` +
          "Overwriting it would invalidate every recorded push proof bound to its current bytes; move or " +
          "remove it yourself first if you mean to replace it.",
        );
        return 2;
      }
      let templateBytes;
      try {
        // Candidate 22 (CGF-19): the template stays whole and first; every project-known fact is filled in after it and the agent keeps one
        // marked judgement section, so the file is reported template-unchanged until that is written (lib/push-threat-model-materialize.mjs).
        templateBytes = Buffer.from(completed ?? renderPushThreatModel(readFileSync(DEFAULT_PUSH_THREAT_MODEL_DOC, "utf8"), collectPushThreatModelFacts(dir), answers), "utf8");
      } catch (err) {
        console.error(`Error: materialize-push-threat-model refused -- the plugin's shipped template could not be read (${err.message}).`);
        return 2;
      }
      let fd;
      try {
        mkdirSync(dirname(target), { recursive: true });
        fd = openSync(target, completed !== null ? "w" : "wx", 0o644);
        let offset = 0;
        while (offset < templateBytes.length) offset += writeSync(fd, templateBytes, offset, templateBytes.length - offset);
        fsyncSync(fd);
      } catch (err) {
        console.error(`Error: materialize-push-threat-model refused -- could not write ${PUSH_THREAT_MODEL_DEFAULT_PATH} (${err.message}).`);
        return 2;
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
      console.log(
        `Created ${PUSH_THREAT_MODEL_DEFAULT_PATH} from the plugin's shipped template with this project's known facts filled in. ` +
        (answers !== null
          ? "The project's four answers to the \"Project judgement\" questions are recorded, so it no longer reads template-unchanged. Review it and commit it "
          : "It still reads template-unchanged (a notice outside the critical profile, a refusal in it): answer the questions of its " +
            "\"Project judgement\" section for this project and delete the marker line above them (or record them with --answers-file scratch/<name>.json, a JSON array of the four texts, or --answer-1 .. --answer-4). Then review it and commit it ") +
        "(the exact steps follow) BEFORE running approve-push -- the human's " +
        "signature is meant to bind a file that actually lives inside the pushed project's own tree (M-4); an " +
        "uncommitted file sits only in the working copy and is never part of what git push transmits.",
      );
      // C72 W3-S2 (B4/C25): the exact commit, with its trailers, for the agent and for the PO, so neither ever needs to bypass the commit hook. The agent form is the shared writer step
      // (lib/writer-commit-capability.mjs): `Dispatch: stage-0 (elephant)` is admitted for this writer's one output file (the closed list of lib/stage0-commit-footprint.mjs).
      const commitMessage = "chore(pipeline): commit the materialize-push-threat-model output";
      console.log(["Commit it as an agent (the commit hook admits exactly this form; no hook bypass is needed):", ...writerCommitSteps([PUSH_THREAT_MODEL_DEFAULT_PATH], commitMessage).map((step) => `  ${step}`),
        "Commit it as the PO, in the PO's own terminal (no provenance trailers):",
        `  git add -- ${PUSH_THREAT_MODEL_DEFAULT_PATH}`,
        `  git commit -m "${commitMessage}" -- ${PUSH_THREAT_MODEL_DEFAULT_PATH}`].join("\n"));
      return 0;
    }

    // READ-ONLY. Computes and prints the exact `--subject-sha256` an
    // `authorize-critical`/`prepare-critical` call for a push needs, from the SAME
    // inputs `approve-push` itself verifies against (git HEAD/tree via `gitCandidate`,
    // the committed threat-model artifact via `resolvePushThreatModelArtifact`) and the
    // SAME subject shape (`case "approve-push"` above) and candidate narrowing
    // (`{ commit, tree }`, matching `criticalActionSubjectSha256`'s own validator) -- so
    // the printed digest is guaranteed to match what `approve-push` verifies later. This
    // exists because an agent hand-wrote a throwaway script calling
    // `criticalActionSubjectSha256` itself, after ~10 tool calls hunting for the
    // function, rather than being handed this in one call. Never writes state.
}

export function handleStateVerb_21(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const prBaseRequested = rest.includes("--pr-base");
      const mergeMethodRequested = rest.includes("--merge-method");
      const deleteRemoteBranchRequested = rest.includes("--delete-remote-branch");
      if (!prBaseRequested && (mergeMethodRequested || deleteRemoteBranchRequested)) {
        console.error("Error: prepare-push-subject refuses --merge-method or --delete-remote-branch without --pr-base.");
        return 2;
      }
      const parsed = parseExactFlags(rest, new Set(["by", "remote", "destination", ...(prBaseRequested ? ["pr-base", ...(mergeMethodRequested ? ["merge-method"] : []), ...(deleteRemoteBranchRequested ? ["delete-remote-branch"] : [])] : [])]));
      const by = parsed.value?.by;
      if (!parsed.ok || isBlank(by)) {
        console.error("Error: prepare-push-subject requires --by, --remote and --destination.");
        return 2;
      }
      const remote = parsed.value.remote;
      const destination = parsed.value.destination;
      if (typeof remote !== "string" || !/^[A-Za-z0-9._-]{1,80}$/u.test(remote)
        || typeof destination !== "string" || !/^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u.test(destination)) {
        console.error("Error: prepare-push-subject requires a safe --remote and full --destination ref.");
        return 2;
      }
      let prMerge;
      if (prBaseRequested) {
        const resolved = resolvePrMergeBindingForPush({ dir, remote, destination, prBase: parsed.value["pr-base"], ...(mergeMethodRequested ? { mergeMethod: parsed.value["merge-method"] } : {}), ...(deleteRemoteBranchRequested ? { deleteRemoteBranch: parsed.value["delete-remote-branch"] } : {}) });
        if (!resolved.ok) { console.error(`Error: prepare-push-subject refused (${resolved.code}); ${resolved.message}.`); return 2; }
        prMerge = resolved.prMerge;
      }
      const observed = gitCandidate(dir);
      if (!observed.ok) {
        console.error("Error: prepare-push-subject refused -- current candidate commit/tree could not be determined (git rev-parse failed).");
        return 2;
      }
      const threatModel = resolvePushThreatModelArtifact(dir);
      if (!threatModel.ok) {
        console.error(threatModel.code === "CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE"
          ? `Error: prepare-push-subject refused (${threatModel.code}); no push threat-model artifact exists yet at ` +
            `${PUSH_THREAT_MODEL_DEFAULT_PATH}. Run the "materialize-push-threat-model" subcommand of this ` +
            "script (from the same project directory as this command), commit it, then retry."
          : `Error: prepare-push-subject refused (${threatModel.code}).`);
        return 2;
      }
      const threatModelBinding = { path: threatModel.path, sha256: threatModel.sha256 };
      const candidate = { commit: observed.commit, tree: observed.tree };
      const subject = { sourceCommit: observed.commit, remote, destination, threatModel: threatModelBinding, ...(prMerge === undefined ? {} : { prMerge }) };
      let subjectSha256;
      try {
        subjectSha256 = criticalActionSubjectSha256({ kind: "push", candidate, subject });
      } catch (err) {
        console.error(`Error: prepare-push-subject refused -- the subject could not be hashed (${err.message}).`);
        return 2;
      }
      console.log(JSON.stringify({
        schema: "pipeline.push-subject-preview.v1",
        by,
        kind: "push",
        candidate,
        subject,
        subjectSha256,
      }, null, 2));
      return 0;
    }

}

export function handleStateVerb_27(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  
      return runApproveGateChangeAcknowledgement({ dir, rest, base, now, deps });
}

export function handleStateVerb_28(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  
      return runApproveMaintenanceRedCheck({ dir, rest, base, now, deps });

}

export function handleStateVerb_30(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const env = flags.env;
      const artifact = flags.artifact;
      const by = flags.by;
      if (isBlank(env) || isBlank(artifact) || isBlank(by)) {
        console.error('Error: consume-deploy requires --env <env>, --artifact <ref> and --by <name> (all three non-empty).');
        return 2;
      }
      if (base.deployApprovals !== undefined && !Array.isArray(base.deployApprovals)) {
        console.error('Error: existing deployApprovals is not an array -- aborting WITHOUT changes (no silent overwrite).');
        return 2;
      }
      const approvals = Array.isArray(base.deployApprovals) ? base.deployApprovals : [];
      const idx = approvals.findIndex(
        (a) => a && a.forArtifact === artifact && a.forEnvironment === env && a.usedAt === undefined,
      );
      if (idx === -1) {
        console.error(
          `Error: no open deploy approval found for artifact "${artifact}" / environment "${env}" (absent or already consumed) -- consume-deploy refused (no silent no-op).`,
        );
        return 2;
      }
      const usedAt = now();
      const nextApprovals = approvals.map((a, i) => (i === idx ? { ...a, usedAt } : a));
      const next = {
        ...base,
        schema: SCHEMA_ID,
        deployApprovals: nextApprovals,
        updatedAt: usedAt,
      };
      if (!stateWriteSucceeded(psFacadeOps.writeState(dir, next, base))) {
        return 2;
      }
      console.log(`Deploy approval consumed by "${by}" for artifact "${artifact}" / environment "${env}" (${usedAt}).`);
      return 0;
    }

}

export function handleStateVerb_32(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      if (rest.length !== 0) return 2;
      const result = updatePublicHandoverDuty(dir, base);
      // W6: the Current state section follows the Next action block it was just kept consistent with (and carries the date).
      const currentState = result.status === "current" ? syncPublicCurrentState(dir, base, result.path, now()) : "absent";
      console.log(JSON.stringify({ ...result, currentState }, null, 2));
      return result.status === "current" ? 0 : 2;
    }
}
