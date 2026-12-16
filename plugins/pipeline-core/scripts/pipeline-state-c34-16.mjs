// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-16" (layer 15), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { attachRunbookLink } from "../lib/runbook-link.mjs";
import { readOpenDecisionsForPo } from "../lib/signed-proof-wait.mjs";
import { fileURLToPath } from "node:url";
import { inspectArchitectureEntryReadiness } from "../lib/architecture-entry-readiness.mjs";
import { inspectArchitectureDesign } from "../lib/architecture-design.mjs";
import { autoRegisterPackageIfMissing, buildEnterImplementationCommitPlan, runPrepareMiniPlan } from "../lib/mini-express-plan.mjs";
import { withPrivateCriticalApprovals } from "../lib/critical-action-authorization.mjs";
import { projectContinuityAuthorityDrift } from "../lib/continuity-authority-drift.mjs";
import { coverOnboardingOutput } from "../lib/onboarding-consent-scope.mjs";
import { locateCourseEvidenceGap } from "../lib/course-evidence-gap.mjs";
import { rebindApproval } from "../lib/rebind-approval.mjs";
import { sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { clearGateEstimateForMutation } from "../lib/gate-estimate.mjs";
import { collectRigorJournalEntry, rigorVerifyRows, closeArchitectureFitnessDisposition, readCurrentArchitectureFitnessBindings } from "../lib/rigor-lifecycle.mjs";
import { inspectPublicHandoverDuty, applyOrphanSessionCleanupBindingRelease, finishOrphanSessionCleanupBindingRelease, nextActionSection, planOrphanSessionCleanupBindingRelease } from "../lib/onboarding-continuity.mjs";
import { inspectSessionClosure } from "../lib/worktree-lifecycle.mjs";
import { criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { criticalProofWaiverFor, readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { chatAttributionRecord } from "../lib/chat-gate-ceremony.mjs";
import { lifecycleDigest as closeCoordinatorDigest, readCloseCoordinator } from "./publication-close-journal.mjs";
import { physicalAuditPath, validateFeatureCloseAuditReceipt } from "../lib/feature-close-audit-receipt.mjs";
import { readCriticVerifyLifecycle } from "../lib/critic-verify-lifecycle.mjs";
import { assertPrivateRegularFile } from "../lib/private-boundary.mjs";
import { reopenDesignNextActionText } from "../lib/authority-restore.mjs";
import { SCHEMA_ID, isBlank, parseExactFlags, readState, statePath } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { designWorkflowGitCandidate } from "../lib/pipeline-state-plan-approval-core.mjs";
import { ARCHITECTURE_IMPACT_VALUES, INSPECT_SCHEMA, PIPELINE_STATE_COMMANDS, PUSH_THREAT_MODEL_DEFAULT_PATH, defaultGitCommonDir, psFacadeOps } from "./pipeline-state-c34-1.mjs";
import { buildRequestedGovernanceGateAction, evaluateOptInDecisionReference, publishRequestedGovernanceGateAction, readContinuityRequest, stateWriteSucceeded, validateContinuityCloseRequest } from "./pipeline-state-c34-2.mjs";
import { authorizeCriticalLineMessage, criticalHumanProofPolicy } from "./pipeline-state-c34-3.mjs";
import { verifyCriticalHumanProof } from "./pipeline-state-c34-4.mjs";
import { inspectFeatureStatus, inspectPlanLifecycle, inspectPushApproval, mixedPlanRecoveryObservation } from "./pipeline-state-c34-5.mjs";
import { buildInspectNextAction } from "./pipeline-state-c34-6.mjs";
import { inspectSealSituation } from "./pipeline-state-c34-9.mjs";
import { runApproveSpecAddendum, summarizePhoenixEpicHistory } from "./pipeline-state-c34-12.mjs";
import { approverLabel, renderResidualSigningRequest } from "./pipeline-state-c34-11.mjs";
import { retainOwnedLiveDiscardBinding } from "./pipeline-state-c34-13.mjs";

export function handleStateVerb_22(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      // Closing is deliberately a closed argument grammar.  A direct legacy
      // invocation cannot smuggle an ignored flag or bypass the private
      // Critic/Verify + audit readback with a green-looking public object.
      const closeValues = {};
      const closeNames = new Set(["by", "architecture-impact", "coordinator-lifecycle", "coordinator-sha256", "critic-verify-lifecycle", "continuity-close-request"]);
      let closeArgsValid = true;
      for (let index = 0; index < rest.length; index += 2) {
        const name = rest[index]; const value = rest[index + 1];
        if (typeof name !== "string" || !name.startsWith("--") || value === undefined || value.startsWith("--")
          || !closeNames.has(name.slice(2)) || Object.hasOwn(closeValues, name.slice(2))) { closeArgsValid = false; break; }
        closeValues[name.slice(2)] = value;
      }
      const by = closeValues.by;
      const architectureImpact = closeValues["architecture-impact"];
      if (!closeArgsValid) {
        console.error("Error: close-feature accepts only exact coordinator-bound closure arguments; no legacy bypass is available.");
        return 2;
      }
      if (isBlank(by)) {
        console.error('Error: close-feature requires --by <name> (non-empty) -- an unattributed close is refused.');
        return 2;
      }
      if (!ARCHITECTURE_IMPACT_VALUES.includes(architectureImpact)) {
        console.error(`Error: close-feature requires --architecture-impact <${ARCHITECTURE_IMPACT_VALUES.join("|")}>; an unclassified architecture close is refused.`);
        return 2;
      }
      const activeFeature = base.activeFeature;
      if (!activeFeature || typeof activeFeature !== "object") {
        console.error('Error: no active feature present -- nothing to close.');
        return 2;
      }
      if (isBlank(activeFeature.id) || isBlank(activeFeature.planPath)) {
        console.error('Error: activeFeature.id and activeFeature.planPath must both be non-empty -- close-feature refused (no unattributed audit entry).');
        return 2;
      }
      if (base.closedFeatures !== undefined && !Array.isArray(base.closedFeatures)) {
        console.error('Error: existing closedFeatures is not an array -- aborting WITHOUT changes (no silent overwrite).');
        return 2;
      }
      let coordinatorClose;
      let auditReference;
      let auditCandidate;
      const coordinatorLifecycle = closeValues["coordinator-lifecycle"];
      const coordinatorSha256 = closeValues["coordinator-sha256"];
      const criticVerifyLifecycle = closeValues["critic-verify-lifecycle"];
      const hasCoordinator = coordinatorLifecycle !== undefined || coordinatorSha256 !== undefined;
      if (!hasCoordinator) {
        const allowLegacy = deps.allowLegacyClose === true || (deps.allowLegacyClose !== false && deps.gitHead !== undefined);
        if (!allowLegacy) {
          console.error("Error: CLOSE-AUDIT-MIGRATION-REQUIRED: close-feature requires the exact coordinator lifecycle/digest and private Critic/Verify lifecycle ID returned by finish-feature; direct or legacy close has zero mutation.");
          return 2;
        }
      } else {
        if (isBlank(coordinatorLifecycle) || !/^[A-Za-z0-9._-]{1,100}$/u.test(coordinatorLifecycle)
          || !/^[0-9a-f]{64}$/u.test(coordinatorSha256 ?? "")) {
          console.error("Error: close-feature coordinator binding requires exact --coordinator-lifecycle and --coordinator-sha256 values.");
          return 2;
        }
        const common = (deps.gitCommonDir ?? defaultGitCommonDir)(dir);
        if (!common?.ok) {
          console.error("Error: close-feature coordinator Git common directory is unavailable.");
          return 2;
        }
        let stored;
        try { stored = (deps.readCloseCoordinator ?? readCloseCoordinator)(common.path, coordinatorLifecycle); }
        catch {
          console.error("Error: close-feature coordinator state is unavailable or unsafe.");
          return 2;
        }
        const coordinator = stored?.coordinator;
        if (coordinator?.phase !== "feature-close-prepared"
          || coordinator.lifecycleId !== coordinatorLifecycle
          || coordinator.featureId !== activeFeature.id
          || coordinator.activeFeature?.id !== activeFeature.id
          || coordinator.activeFeature?.planPath !== activeFeature.planPath
          || coordinator.architectureImpact !== architectureImpact
          || coordinator.authority?.pipelineStateSha256
            !== sha256Bytes(readFileSync(statePath(dir)))
          || closeCoordinatorDigest(coordinator) !== coordinatorSha256) {
          console.error("Error: close-feature coordinator is not bound to this exact feature-close-prepared State transition.");
          return 2;
        }
        const audit = coordinator.featureCloseAudit;
        if (audit !== null && audit !== undefined) {
          if (isBlank(criticVerifyLifecycle) || !/^[0-9a-f]{64}$/u.test(criticVerifyLifecycle)) {
            console.error("Error: CLOSE-AUDIT-MIGRATION-REQUIRED: coordinator has verified audit binding; exact --critic-verify-lifecycle is required.");
            return 2;
          }
          if (audit.criticVerifyLifecycleId !== criticVerifyLifecycle) {
            console.error("Error: CLOSE-AUDIT-MIGRATION-REQUIRED: coordinator is legacy or lacks the exact Critic/Verify lifecycle binding; preserve it and begin a new qualified close lifecycle.");
            return 2;
          }
          try {
            const receiptPath = physicalAuditPath(common.path, `agent-pipeline/publication-close/${coordinatorLifecycle}/evidence/feature-close-audit.json`);
            assertPrivateRegularFile(receiptPath);
            const saved = JSON.parse(readFileSync(receiptPath, "utf8"));
            if (Object.keys(saved).sort().join("\0") !== "plan\0receipt") throw new Error("receipt shape");
            const checked = validateFeatureCloseAuditReceipt({ repositoryRoot: dir, lifecycleId: coordinatorLifecycle,
              expectedPlanSha256: audit.auditPlanSha256, plan: saved.plan, receipt: saved.receipt });
            if (!checked.ok || checked.receiptSha256 !== audit.auditReceiptSha256 || saved.receipt.outputPath !== audit.outputPath) throw new Error(checked.code ?? "audit receipt drift");
            const verifyPath = saved.plan.qualification.path;
            const verifyBytes = readFileSync(physicalAuditPath(dir, verifyPath));
            const verify = JSON.parse(verifyBytes);
            const lifecycle = readCriticVerifyLifecycle({ repoRoot: dir, gitCommonDir: common.path, id: criticVerifyLifecycle,
              candidate: saved.plan.candidate, evidencePath: verifyPath, evidence: verify });
            if (lifecycle.receiptSha256 !== audit.criticVerifyLifecycleReceiptSha256) throw new Error("Critic/Verify lifecycle drift");
            auditReference = {
              schema: "pipeline.feature-close-audit-reference.v1",
              auditPlanSha256: audit.auditPlanSha256,
              auditReceiptSha256: audit.auditReceiptSha256,
              criticVerifyLifecycleId: audit.criticVerifyLifecycleId,
              criticVerifyLifecycleReceiptSha256: audit.criticVerifyLifecycleReceiptSha256,
              outputPath: audit.outputPath,
            };
            auditCandidate = saved.receipt.sourceCandidate;
          } catch (error) {
            console.error(`Error: CLOSE-AUDIT-READBACK: ${error?.message ?? "unavailable"}. Verified audit and Critic/Verify receipt are required; zero State mutation.`);
            return 2;
          }
        }
        coordinatorClose = {
          schema: "pipeline.close-coordinator-reference.v1",
          lifecycleId: coordinatorLifecycle,
          stateSha256: coordinatorSha256,
          revision: coordinator.revision,
          phase: coordinator.phase,
        };
      }
      let continuityClose;
      const requiresContinuityClose = base.continuity !== undefined
        && (closeValues["continuity-close-request"] !== undefined
          || base.continuity.authority?.result !== null
          || (base.activeFeature?.phase !== "design" && base.activeFeature?.phase !== undefined)
          || base.continuity.revision > 0
          || base.continuity.queueHead?.nextAction === "close");
      if (requiresContinuityClose) {
        const closeRequest = readContinuityRequest(dir, closeValues["continuity-close-request"]);
        if (!closeRequest.ok || !validateContinuityCloseRequest(dir, base, closeRequest.value)) {
          console.error("Error: active continuity requires --continuity-close-request <repo-relative-json> bound to the exact revision, Result and close evidence. "
            + "The request is { schema: \"pipeline.continuity-close.v0\", featureId, expectedRevision, result, closeEvidence }; closeEvidence is a { path, sha256 } binding of a regular repository-relative file, "
            + "different from `result`, whose path is unique across closed features (the combined Verify/Critic receipt is the usual choice). "
            + "The whole order is in the close-feature skill, section \"Closing a feature with active Continuity: the ordered route\".");
          return 2;
        }
        continuityClose = structuredClone(closeRequest.value);
        const sessionCleanup = base.continuity.runtime?.sessionCleanup ?? null;
        if (sessionCleanup !== null) {
          let closure;
          try {
            const inspectClosure = deps.inspectSessionClosureFn ?? inspectSessionClosure;
            closure = inspectClosure(dir, sessionCleanup.sessionId, {
              expectedDescriptorSha256: sessionCleanup.descriptorSha256,
            });
          } catch {
            console.error("Error: continuity-bound feature close could not prove the exact cleanup closure; zero mutation.");
            return 2;
          }
          if (closure?.status !== "closed") {
            console.error("Error: continuity-bound feature close requires the exact cleanup descriptor to be closed before continuity removal.");
            return 2;
          }
        }
      }
      const head = gitHead(dir);
      let forCommit = null;
      if (auditCandidate !== undefined) {
        if (!head.ok || head.commit !== auditCandidate?.commit) {
          console.error("Error: CLOSE-AUDIT-CANDIDATE-DRIFT: current HEAD must equal the verified audit candidate; zero State mutation.");
          return 2;
        }
        forCommit = head.commit;
      } else {
        if (head.ok) {
          forCommit = head.commit;
        } else {
          console.error(`Warning: current commit (git rev-parse HEAD) could not be determined: ${head.error}.`);
          console.error("close-feature proceeds anyway -- forCommit is recorded as null.");
        }
      }
      const closedAt = now();
      const priorClosed = Array.isArray(base.closedFeatures) ? base.closedFeatures : [];
      if (continuityClose !== undefined) {
        const claimedPath = continuityClose.closeEvidence.path;
        const holder = priorClosed.find(
          (entry) => entry?.continuityClose?.closeEvidence?.path === claimedPath,
        );
        if (holder !== undefined) {
          console.error(
            `Error: close-evidence path "${claimedPath}" is already claimed by closed feature "${holder.id}" -- give this feature's close evidence its own path.`,
          );
          return 2;
        }
      }
      const closedEntry = {
        id: activeFeature.id,
        planPath: activeFeature.planPath,
        phaseAtClose: activeFeature.phase ?? null,
        architectureImpact,
        closedAt,
        closedBy: by,
        forCommit,
      };
      if (continuityClose !== undefined) closedEntry.continuityClose = continuityClose;
      if (coordinatorClose !== undefined) closedEntry.coordinatorClose = coordinatorClose;
      if (auditReference !== undefined) closedEntry.auditReference = auditReference;
      if (base.planCancellation !== undefined) closedEntry.planCancellation = base.planCancellation;
      if (base.planMixedStateRecovery !== undefined) closedEntry.planMixedStateRecovery = base.planMixedStateRecovery;
      const next = {
        ...base,
        schema: SCHEMA_ID,
        closedFeatures: [...priorClosed, closedEntry],
        planApproved: false,
        updatedAt: closedAt,
      };
      delete next.activeFeature;
      delete next.planApproval;
      delete next.miniPlanApproval;
      delete next.planRevocation;
      delete next.planSubmission;
      delete next.planInvalidation;
      delete next.planCancellation;
      delete next.planMixedStateRecovery;
      delete next.continuity;
      delete next.selectedProfile;
      delete next.poGateAcknowledgement;
      for (const k of ["planPresentation", "planApprovalBriefing", "planApprovalAttribution"]) delete next[k];
      // AC07: preserve the full feature floor through interruptions. The close
      // still requires the exact existing coordinator/audit/continuity bindings.
      let closedRigor;
      try {
        closedRigor = collectRigorJournalEntry({ rootDir: dir, state: base, boundary: "pre-close",
          selectedProfile: base.selectedProfile ?? base.planSubmission?.profile, observedAt: closedAt });
        next.rigorHistory = [...(base.rigorHistory ?? []), closedRigor];
        closedEntry.rigorObservationSha256 = closedRigor.entrySha256;
        closedEntry.rigorVerifyRows = rigorVerifyRows(next).filter(row => row.featureId === activeFeature.id);
        closedEntry.architectureFitness = closeArchitectureFitnessDisposition(next.rigorHistory, activeFeature.id, {
          candidate: designWorkflowGitCandidate(dir, deps), bindings: readCurrentArchitectureFitnessBindings(dir),
        });
      } catch (err) {
        const code = typeof err?.message === "string" && /^[A-Z][A-Z0-9-]{2,64}$/u.test(err.message) ? err.message : "RIGOR-HISTORY-INVALID";
        console.error(`Error: ${code}: existing floor history cannot be authenticated; zero State mutation.`);
        return 2;
      }
      const closeWritten = psFacadeOps.writeState(dir, next, base, {
        beforeCommit: () => {
          try {
            const readback = collectRigorJournalEntry({ rootDir: dir, state: base, boundary: "pre-close",
              selectedProfile: base.selectedProfile ?? base.planSubmission?.profile, observedAt: closedAt });
            const disposition = closeArchitectureFitnessDisposition([...(base.rigorHistory ?? []), readback], activeFeature.id, {
              candidate: designWorkflowGitCandidate(dir, deps), bindings: readCurrentArchitectureFitnessBindings(dir),
            });
            return readback.entrySha256 === closedRigor.entrySha256
              && sha256CanonicalJson(disposition) === sha256CanonicalJson(closedEntry.architectureFitness)
              ? { ok: true } : { ok: false, code: "RIGOR-INPUT-STALE" };
          } catch (err) {
            return { ok: false, code: typeof err?.message === "string" && /^RIGOR-[A-Z0-9-]{1,58}$/u.test(err.message) ? err.message : "RIGOR-INPUT-STALE" };
          }
        },
        requirePhysicalReadback: true,
      });
      if (!stateWriteSucceeded(closeWritten)) {
        console.error(`Error: close-feature failed before commit (${closeWritten.code}); zero State mutation.`);
        return 2;
      }
      psFacadeOps.syncNextActionDocs(dir, next);
      console.log(
        `Feature "${activeFeature.id}" closed by "${by}" (commit ${forCommit ?? "—"}, ${closedAt}). activeFeature removed, planApproved=false.`,
      );
      return 0;
    }

}

export function handleStateVerb_23(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const by = flags.by;
      const reason = flags.reason;
      if (isBlank(by)) {
        console.error('Error: discard-feature requires --by <name> (non-empty) -- an unattributed discard is refused. PO recovery: in your own terminal, run node plugins/pipeline-core/scripts/pipeline-state.mjs discard-feature --by "<your name>" --reason "<why this feature is being abandoned>". The agent must not supply your name.');
        return 2;
      }
      if (isBlank(reason)) {
        console.error('Error: discard-feature requires --reason <text> (non-empty) -- an unexplained discard is refused. PO recovery: in your own terminal, run node plugins/pipeline-core/scripts/pipeline-state.mjs discard-feature --by "<your name>" --reason "<why this feature is being abandoned>".');
        return 2;
      }
      const activeFeature = base.activeFeature;
      if (!activeFeature || typeof activeFeature !== "object") {
        console.error('Error: no active feature present -- nothing to discard.');
        return 2;
      }
      if (isBlank(activeFeature.id) || isBlank(activeFeature.planPath)) {
        console.error('Error: activeFeature.id and activeFeature.planPath must both be non-empty -- discard-feature refused (no unattributed audit entry).');
        return 2;
      }
      if (base.discardedFeatures !== undefined && !Array.isArray(base.discardedFeatures)) {
        console.error('Error: existing discardedFeatures is not an array -- aborting WITHOUT changes (no silent overwrite).');
        return 2;
      }
      // Admitted EXACTLY where close-feature is structurally unsatisfiable
      // (validateContinuityCloseRequest's own gate, :903 -- continuity.authority.result ===
      // null). No continuity at all means close-feature needs only --by and succeeds
      // unconditionally, so this refuses and names it; continuity present with a Result
      // already means the close ceremony is available, so this refuses for the same reason.
      // Never widen this to a heuristic ("was anything implemented").
      // The one exception (PO tile 2026-11-10, Codex greenfield): with a bound Result, close-feature is
      // unsatisfiable as well when the feature's Critic course history is damaged (a manifest revision lists
      // evidence its own commit lacks), because every course read refuses for good. Only that located gap
      // admits the discard, and the record names it.
      const discardHead = gitHead(dir);
      let courseGap = null;
      if (base.continuity === undefined) {
        // A legacy state with no continuity cannot satisfy the current coordinator-close
        // contract.  Record an honest discard instead of falsely advertising close-feature.
      } else if (base.continuity.authority.result !== null) {
        courseGap = discardHead.ok ? (deps.locateCourseEvidenceGapFn ?? locateCourseEvidenceGap)({ repoRoot: dir, featureId: activeFeature.id, commit: discardHead.commit }) : null;
        if (courseGap === null) {
          console.error('Error: discard-feature refused -- continuity.authority.result already exists; close-feature is the route that is available. A discard with a bound Result is admitted only when the feature\'s Critic course history is damaged (a feature manifest revision lists evidence its own commit does not hold), and none was found.');
          return 2;
        }
        console.error(`discard-feature: the Critic course of this feature is damaged (commit ${courseGap.commit} lists ${courseGap.path}, which that commit does not hold), so close-feature cannot run; the discard records it.`);
      }
      let discardForCommit = null;
      if (discardHead.ok) {
        discardForCommit = discardHead.commit;
      } else {
        console.error(`Warning: current commit (git rev-parse HEAD) could not be determined: ${discardHead.error}.`);
        console.error("discard-feature proceeds anyway -- forCommit is recorded as null.");
      }
      const discardedAt = now();
      const priorDiscarded = Array.isArray(base.discardedFeatures) ? base.discardedFeatures : [];
      const discardedEntry = {
        id: activeFeature.id,
        planPath: activeFeature.planPath,
        phaseAtDiscard: activeFeature.phase ?? null,
        discardedAt,
        discardedBy: by,
        reason,
        forCommit: discardForCommit,
      };
      if (courseGap !== null) discardedEntry.damagedCriticCourse = { commit: courseGap.commit, path: courseGap.path, result: base.continuity.authority.result };
      if (base.planCancellation !== undefined) discardedEntry.planCancellation = base.planCancellation;
      if (base.planMixedStateRecovery !== undefined) discardedEntry.planMixedStateRecovery = base.planMixedStateRecovery;
      const discardNext = {
        ...base,
        schema: SCHEMA_ID,
        discardedFeatures: [...priorDiscarded, discardedEntry],
        planApproved: false,
        updatedAt: discardedAt,
      };
      delete discardNext.activeFeature;
      delete discardNext.planApproval;
      delete discardNext.miniPlanApproval;
      delete discardNext.planRevocation;
      delete discardNext.planSubmission;
      delete discardNext.planInvalidation;
      delete discardNext.planCancellation;
      delete discardNext.planMixedStateRecovery;
      delete discardNext.continuity;
      for (const k of ["planPresentation", "planApprovalBriefing", "planApprovalAttribution", "selectedProfile", "poGateAcknowledgement"]) delete discardNext[k];
      const discardPostimage = clearGateEstimateForMutation(discardNext);
      const discardPostimageSha256 = sha256Bytes(Buffer.from(`${JSON.stringify(discardPostimage, null, 2)}\n`));
      const planRelease = deps.planOrphanSessionCleanupBindingReleaseFn
        ?? planOrphanSessionCleanupBindingRelease;
      const applyRelease = deps.applyOrphanSessionCleanupBindingReleaseFn
        ?? applyOrphanSessionCleanupBindingRelease;
      let releasePlan;
      if (retainOwnedLiveDiscardBinding(dir, base)) {
        // Only the genuine original I03 lifecycle retains its own live binding.
        // The registry witnesses conserve that physical authority as held orphan;
        // no cleanup release, descriptor mutation or terminal grant occurs here.
        releasePlan = { status: "not-needed" };
      } else if (deps.planOrphanSessionCleanupBindingReleaseFn === undefined && (base.continuity === undefined || base.continuity?.runtime?.sessionCleanup == null)) {
        // Legacy state without a declared cleanup binding carries no private
        // cleanup-binding contract, so there is no truthful release to plan.
        releasePlan = { status: "not-needed" };
      } else {
        try {
          releasePlan = planRelease({
            rootDir: dir,
            by,
            reason,
            featureId: activeFeature.id,
            expectedStateAfterSha256: discardPostimageSha256,
          });
        } catch (error) {
          const code = typeof error?.code === "string" ? error.code : "SESSION-CLEANUP-ORPHAN-RELEASE-FAILED";
          console.error(`Error: discard-feature cleanup preflight refused before state commit (${code}); active feature and continuity were retained.`);
          return 2;
        }
      }
      const written = psFacadeOps.writeState(dir, discardNext, base, {
        requirePhysicalReadback: true,
        afterCommit() {
          // A non-neutral legacy state has no private cleanup binding model. Its
          // read-only plan explicitly proved that no release is needed, so never
          // attempt a private runtime write after the public discard committed.
          if (releasePlan.status === "not-needed") {
            return { ok: true, status: "not-needed", release: null };
          }
          try {
            const release = applyRelease({
              plan: releasePlan,
              expectedPlanSha256: releasePlan.planSha256,
              stateLockHeld: true,
            });
            return { ok: true, status: "released", release };
          } catch (error) {
            return {
              ok: false,
              status: "orphan-cleanup-required",
              code: typeof error?.code === "string"
                ? error.code
                : "SESSION-CLEANUP-ORPHAN-RELEASE-FAILED",
              privateCommitted: error?.committed === true,
            };
          }
        },
      });
      if (!written.ok) {
        if (written.committed && written.afterCommit?.status === "orphan-cleanup-required") {
          console.error(`Error: discard-feature public State committed; orphan-cleanup-required (${written.afterCommit.code}). Inspect session onboarding and replay the advertised release-orphan-binding action.`);
        } else {
          stateWriteSucceeded(written);
        }
        return 2;
      }
      // D73 (E): the apply above ran under writeState's State lock and so stopped at `receipt-committed`; the registry member
      // step and the binding delete run here, after that lock is released (the continuity snapshot refuses a foreign State lock).
      if (releasePlan.status === "ready" && written.afterCommit?.release?.status === "receipt-committed") {
        const finishRelease = deps.finishOrphanSessionCleanupBindingReleaseFn
          ?? finishOrphanSessionCleanupBindingRelease;
        try {
          finishRelease({ plan: releasePlan });
        } catch (error) {
          const code = typeof error?.code === "string" ? error.code : "SESSION-CLEANUP-ORPHAN-RELEASE-FAILED";
          console.error(`Error: discard-feature public State committed; orphan-cleanup-required (${code}). Inspect session onboarding and replay the advertised release-orphan-binding action.`);
          return 2;
        }
      }
      psFacadeOps.syncNextActionDocs(dir, discardNext);
      console.log(
        `Feature "${activeFeature.id}" discarded by "${by}" (commit ${discardForCommit ?? "—"}, ${discardedAt}). Reason: ${reason}. activeFeature removed, planApproved=false.`,
      );
      return 0;
    }

}

export function handleStateVerb_29(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      // ADR-0055: a waived kind STAYS in requiredKinds, so `has("deploy")` is not the
      // question — "is the proof still demanded" is. Keying off requiredKinds alone
      // would force the operator to pass three proof paths that are never read.
      const deployMode = criticalProofWaiverFor(dir, "deploy");
      if (deployMode.code !== null && deployMode.code !== undefined) {
        console.error(`Error: approve-deploy refused (${deployMode.code}).`);
        return 2;
      }
      const deployWaived = deployMode.waived === true;
      let deployProofDemanded = false;
      if (!deployWaived) {
        const policy = criticalHumanProofPolicy(dir);
        if (!policy.ok) { console.error(`Error: approve-deploy refused (${policy.code}).`); return 2; }
        deployProofDemanded = policy.requiredKinds.has("deploy") && !policy.waivers?.has("deploy");
      }
      // H-AC-12: optional `--decision-reference`, admitted only when actually passed -- see
      // approve-push's identical note on why `parseExactFlags` makes unconditional admission a
      // breaking change, and `evaluateOptInDecisionReference` for the dual-evaluation itself.
      const decisionReferenceRequested = rest.includes("--decision-reference");
      const actionEventRequested = rest.includes("--action-event-out");
      const deployBaseFlags = deployProofDemanded
        ? ["env", "artifact", "by", "proof-request", "proof-authority", "proof"]
        : ["env", "artifact", "by"];
      const expectedFlags = new Set([
        ...deployBaseFlags,
        ...(decisionReferenceRequested ? ["decision-reference"] : []),
        ...(actionEventRequested ? ["action-event-out"] : []),
      ]);
      const parsed = parseExactFlags(rest, expectedFlags);
      const env = parsed.value?.env;
      const artifact = parsed.value?.artifact;
      const by = parsed.value?.by;
      if (!parsed.ok || isBlank(env) || isBlank(artifact) || isBlank(by)) {
        console.error(
          'Error: approve-deploy requires --env, --artifact and --by and, when critical proof is enabled, exactly --proof-request/--proof-authority/--proof.',
        );
        return 2;
      }
      if (base.deployApprovals !== undefined && !Array.isArray(base.deployApprovals)) {
        console.error('Error: existing deployApprovals is not an array -- aborting WITHOUT changes (no silent overwrite).');
        return 2;
      }
      let gatePlan = null;
      if (actionEventRequested) {
        const observedCandidate = gitCandidate(dir);
        if (!observedCandidate.ok) {
          console.error("Error: approve-deploy action event refused; current candidate commit/tree could not be determined.");
          return 2;
        }
        const candidate = { commit: observedCandidate.commit, tree: observedCandidate.tree };
        const subject = { artifact, environment: env };
        try {
          const approvalSubjectSha256 = criticalActionSubjectSha256({ kind: "deploy", candidate, subject });
          const eventOutPath = parsed.value["action-event-out"];
          const event = buildRequestedGovernanceGateAction({
            dir, state: base, eventOutPath, action: "deploy", candidate, approvalSubjectSha256,
          });
          gatePlan = { observed: observedCandidate, eventOutPath, event };
        } catch (error) {
          console.error(`Error: approve-deploy action event refused (${error?.code ?? "GGA-PREFLIGHT"}); zero mutation.`);
          return 2;
        }
      }
      const approvedAt = now();
      let proof = null;
      let waiver = null;
      if (deployProofDemanded) {
        const candidate = gatePlan?.observed ?? gitCandidate(dir);
        if (!candidate.ok) { console.error("Error: current candidate commit/tree could not be determined; deploy proof was not recorded."); return 2; }
        const verified = verifyCriticalHumanProof({
          dir, state: base, kind: "deploy", candidate,
          subject: { artifact, environment: env }, flags: parsed.value, now: approvedAt,
        });
        if (!verified.ok) {
          console.error(`Error: approve-deploy refused (${verified.code}); external proof was not consumed.`);
          const line = authorizeCriticalLineMessage(dir, base, "deploy", { commit: candidate.commit, tree: candidate.tree }, { artifact, environment: env });
          if (line !== null) console.error(line);
          return 2;
        }
        proof = verified.proof;
        waiver = verified.waived ?? null;
      }
      // H-AC-12: same consumption point as approve-push -- after every pre-existing check,
      // before the first mutation (`writeState` below is where the grant becomes effective).
      let decisionReference;
      if (decisionReferenceRequested) {
        const deployCandidate = gatePlan?.observed ?? gitCandidate(dir);
        if (!deployCandidate.ok) {
          console.error("Error: approve-deploy refused (DECISION-REFERENCE-CANDIDATE-UNRESOLVED); human authority was NOT recorded.");
          return 2;
        }
        const decision = evaluateOptInDecisionReference(dir, parsed.value["decision-reference"], deployCandidate);
        if (!decision.ok) {
          console.error(`Error: approve-deploy refused (${decision.code})${decision.detail === undefined ? "" : `; ${decision.detail}`}; human authority was NOT recorded.`);
          return 2;
        }
        decisionReference = decision.reference;
      }
      const priorApprovals = Array.isArray(base.deployApprovals) ? base.deployApprovals : [];
      // Labelled, exactly as the push record is: a consumed proof, or the waiver that
      // stood it down. A waived approval must never be byte-identical to one recorded
      // under a policy where the kind was never required (ADR-0055 decision 4).
      const entry = {
        forArtifact: artifact, forEnvironment: env, approvedBy: by, approvedAt,
        ...(proof === null ? {} : { criticalProof: proof }),
        ...(waiver === null ? {} : { criticalProofWaiver: waiver }),
        ...(waiver?.mode === "chat-attributed-unattested"
          ? { humanApproval: chatAttributionRecord({ kind: "deploy", by }) }
          : {}),
        // Absent unless one was supplied and validated -- the entry stays byte-identical then.
        ...(decisionReference === undefined ? {} : { decisionReference }),
      };
      const next = {
        ...base,
        schema: SCHEMA_ID,
        deployApprovals: [...priorApprovals, entry],
        updatedAt: approvedAt,
      };
      if (!stateWriteSucceeded(psFacadeOps.writeState(dir, next, base, {
        requirePhysicalReadback: actionEventRequested,
        physicalReadback: deps.physicalStateReadback,
      }))) {
        return 2;
      }
      if (gatePlan !== null) {
        return publishRequestedGovernanceGateAction({
          dir, eventOutPath: gatePlan.eventOutPath, event: gatePlan.event,
        });
      }
      console.log(`Deploy approval granted by "${by}" for artifact "${artifact}" / environment "${env}" (${approvedAt}).`);
      return 0;
    }

}

export function handleStateVerb_31(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const env = flags.env;
      const artifact = flags.artifact; // optional
      const by = flags.by;
      if (isBlank(env) || isBlank(by)) {
        console.error('Error: clear-deploy requires --env <env> and --by <name> (both non-empty); --artifact is optional.');
        return 2;
      }
      if (base.deployApprovals !== undefined && !Array.isArray(base.deployApprovals)) {
        console.error('Error: existing deployApprovals is not an array -- aborting WITHOUT changes (no silent overwrite).');
        return 2;
      }
      const approvals = Array.isArray(base.deployApprovals) ? base.deployApprovals : [];
      const matchesTarget = (a) =>
        a && a.forEnvironment === env && a.usedAt === undefined && (isBlank(artifact) || a.forArtifact === artifact);
      const toRemove = approvals.filter(matchesTarget);
      if (toRemove.length === 0) {
        console.error(
          `Error: no open deploy approval found for environment "${env}"${isBlank(artifact) ? "" : ` / artifact "${artifact}"`} -- clear-deploy refused (nothing to remove).`,
        );
        return 2;
      }
      const remaining = approvals.filter((a) => !matchesTarget(a));
      const clearedAt = now();
      const next = {
        ...base,
        schema: SCHEMA_ID,
        deployApprovals: remaining,
        updatedAt: clearedAt,
      };
      if (!stateWriteSucceeded(psFacadeOps.writeState(dir, next, base))) {
        return 2;
      }
      console.log(
        `${toRemove.length} open deploy approval(s) for environment "${env}"${isBlank(artifact) ? "" : ` / artifact "${artifact}"`} removed by "${by}" (${clearedAt}).`,
      );
      return 0;
    }

    // `inspect` -- the ONE consolidated read-only subcommand (NVA-W4-07). Every
    // one of the ~14 mutating writer subcommands above prints a terse,
    // human-prose one-liner (its own contract, left untouched here); a caller
    // that wants CURRENT phase/approval/next-action structured together has had
    // to re-read `docs/state.md`'s "## Next action" section separately (the
    // exact section `syncNextActionDocs` keeps in sync after every mutation)
    // instead of getting it back from the CLI. `inspect` fixes that by reusing
    // the `continuity-result-rebind`/`continuity-result-bootstrap` family's
    // richer structured-JSON pattern (a `schema` field plus nested detail)
    // rather than the terse pattern -- it performs ZERO writes: no lock, no
    // `writeState`, no `syncNextActionDocs` call. `nextActionSection(base)` is
    // the SAME pure renderer those mutating commands call before writing to
    // `docs/state.md`, so the returned text is byte-identical to what a fresh
    // read of that file's section would show, without a second read.
}

export function handleStateVerb_33(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const lifecycle = inspectPlanLifecycle(dir, base);
      const publicHandoverDuty = inspectPublicHandoverDuty(dir, base);
      const drift = base.continuity == null ? null : projectContinuityAuthorityDrift(base.continuity, (p) => physicalRebindFile(dir, p)?.sha256 ?? null);
      const featureStatus = inspectFeatureStatus(dir, base, gitHead);
      const nextAction = coverOnboardingOutput(buildInspectNextAction(dir, base, lifecycle, deps) ?? drift?.recovery ?? null, { rootDir: dir, readRecord: deps.readOnboardingConsentRecord });
      const queueHeadLagging = base.activeFeature?.phase === "implementation"
        && ["initial-planning", "kickoff-promotion", "continuity-adoption"].includes(base.continuity?.queueHead?.packageId);
      const payload = {
        schema: INSPECT_SCHEMA,
        generatedAt: now(),
        // NVA-I-ONEROUTE: `status` and the STRUCTURAL `nextAction` are the fix for
        // backlog/items/2026-08-28-a-blind-session-gets-zero-followable-steps-on-the-feature-and-push-path.md
        // -- a blind session following only `nextAction` (onboarding-init.mjs's own
        // contract) previously received the rendered markdown prose here, which is
        // neither a `command` nor a `collect-input` action and carries unfilled
        // placeholders. `nextAction` is now RESERVED for that one protocol meaning;
        // the prose keeps its own field, `nextActionText` (the same prose `syncStateMdNextAction`
        // writes into the handover); a restorable edit adds the authority-restore command first.
        status: lifecycle.status,
        activeFeature: base.activeFeature ?? null,
        phase: base.activeFeature?.phase ?? null,
        planApproved: base.planApproved === true,
        featureStatus,
        // C42: single canonical status summary reconciling phase, packageState, queueHeadLagging, and nextAction.
        authoritativeStatus: {
          source: "pipeline-state.inspect",
          featureId: base.activeFeature?.id ?? null,
          phase: base.activeFeature?.phase ?? null,
          packageState: featureStatus?.packageState ?? null,
          queueHeadLagging,
          nextActionKind: nextAction?.kind ?? null,
        },
        lifecycle: { ok: lifecycle.ok, code: lifecycle.code, status: lifecycle.status },
        mixedPlanRecovery: mixedPlanRecoveryObservation(base),
        // D206: the approval is read through the private store (legacy tracked record as the fallback).
        pushApproval: inspectPushApproval(withPrivateCriticalApprovals(base, dir), () => gitHead(dir)),
        closedFeaturesCount: Array.isArray(base.closedFeatures) ? base.closedFeatures.length : 0,
        phoenixEpicHistory: summarizePhoenixEpicHistory(base.phoenixEpicHistory ?? null),
        // G20-45: with a recorded onboarding consent, submit-plan / prepare-seal / present-plan print requiresConfirmation false with
        // coveredBy and a verbatim escalation line; approve-plan, push and release are not in the consent scope and keep their gate.
        nextAction,
        nextActionText: lifecycle.nextAction === "reopen-design"
          ? reopenDesignNextActionText(dir)
          : nextActionSection(base),
        continuityAuthorityDrift: drift,
        // Late binding step 5: read-only, writes nothing; the situation, the next command and the exits (reopen-design is always one).
        sealSituation: inspectSealSituation(dir, base),
        pendingSignatures: readOpenDecisionsForPo(dir) ?? [],
        publicHandoverDuty: {
          ...publicHandoverDuty,
          nextAction: publicHandoverDuty.status === "current" ? null : {
            kind: "command", executable: process.execPath,
            argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "update-public-handover"],
            mutation: true, requiresConfirmation: false, executionBoundary: "local-process",
          },
        },
      };
      // C19-G5: the typed runbook link, as the last key. The path follows the lifecycle: plan approval, implementation, else the start path.
      const inspectPath = payload.phase === "implementation" || payload.status === "approved" ? "implement"
        : payload.status === "draft" || payload.status === "awaiting-approval" ? "plan" : "start";
      const inspectRefused = lifecycle.ok === false || payload.nextAction?.kind === "repair-required";
      const fullPayload = attachRunbookLink(payload, { pathId: inspectPath, step: "inspect", refused: inspectRefused, rootDir: dir });
      const fullJson = JSON.stringify(fullPayload);
      const fullOutput = rest.includes("--full-output");
      if (fullOutput || Buffer.byteLength(fullJson, "utf8") <= 16384) {
        console.log(fullJson);
        return 0;
      }
      let detailsPath = null;
      try {
        const scratchDir = join(dir, "scratch");
        if (existsSync(scratchDir) && lstatSync(scratchDir).isSymbolicLink()) throw new Error("symlink-scratch");
        mkdirSync(scratchDir, { recursive: true });
        const rel = "scratch/pipeline-state-inspect-details.json";
        const abs = join(dir, rel);
        if (existsSync(abs) && lstatSync(abs).isSymbolicLink()) throw new Error("symlink-details");
        writeFileSync(abs, `${JSON.stringify(fullPayload, null, 2)}\n`, "utf8");
        detailsPath = rel;
      } catch { detailsPath = null; }
      let approvalMode = null;
      try { approvalMode = readHumanApprovalMode(dir, { legacyKind: "plan" })?.mode ?? null; } catch { approvalMode = null; }
      const blockers = [...new Set([...(lifecycle.ok === false && lifecycle.code ? [lifecycle.code] : []),
        ...(payload.nextAction?.kind === "repair-required" && payload.nextAction?.code ? [payload.nextAction.code] : [])])];
      const warnings = [...(publicHandoverDuty.status !== "current" ? ["public-handover-stale"] : []),
        ...(queueHeadLagging ? ["queue-head-lagging"] : [])];
      const compact = {
        schema: INSPECT_SCHEMA,
        compact: true,
        activeFeature: fullPayload.activeFeature,
        phase: fullPayload.phase,
        planApproved: fullPayload.planApproved,
        profile: base.planSubmission?.profile ?? base.planApproval?.profile ?? null,
        approvalMode,
        pendingSignatures: fullPayload.pendingSignatures,
        nextAction: fullPayload.nextAction,
        blockers,
        warnings,
        detailsPath,
      };
      if (Buffer.byteLength(JSON.stringify(compact), "utf8") > 4096 && compact.activeFeature && typeof compact.activeFeature.planPath === "string" && compact.activeFeature.planPath.length > 200) {
        compact.activeFeature = { ...compact.activeFeature, planPath: `${compact.activeFeature.planPath.slice(0, 197)}...` };
      }
      if (Buffer.byteLength(JSON.stringify(compact), "utf8") > 4096 && Array.isArray(compact.pendingSignatures) && compact.pendingSignatures.length > 0) {
        compact.pendingSignatures = { count: compact.pendingSignatures.length, seeDetailsPath: detailsPath };
      }
      if (Buffer.byteLength(JSON.stringify(compact), "utf8") > 4096 && compact.nextAction && typeof compact.nextAction === "object") {
        const { kind, invocation, executionBoundary, executable, argv, mutation, requiresConfirmation, proofPath, reportBackRequired, waitAction, signatureWaitMode } = compact.nextAction;
        compact.nextAction = { kind: kind ?? null, ...(invocation ? { invocation } : {}), ...(executionBoundary ? { executionBoundary } : {}), ...(executable ? { executable } : {}), ...(argv ? { argv } : {}), ...(mutation !== undefined ? { mutation } : {}), ...(requiresConfirmation !== undefined ? { requiresConfirmation } : {}), ...(proofPath !== undefined ? { proofPath } : {}), ...(reportBackRequired !== undefined ? { reportBackRequired } : {}), ...(waitAction !== undefined ? { waitAction } : {}), ...(signatureWaitMode !== undefined ? { signatureWaitMode } : {}), truncated: true, seeDetailsPath: detailsPath };
      }
      console.log(JSON.stringify(compact));
      return 0;
    }

}

export function handleStateVerb_34(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      // `--help` is a question, never a run: before this branch it executed the rebind and wrote a receipt.
      if (rest.includes("--help") || rest.includes("-h")) {
        console.log(`Usage: node pipeline-state.mjs rebind-approval

Re-binds the current plan approval to this checkout when it is a clone or a
transfer of the approving one and the approved PRD/Spec bytes are unchanged.
It re-checks every bound digest, takes no argument, requests no signature and
changes no State; only the device-local receipt is written. When the approved
bytes changed it refuses, and the plan must be submitted and approved again.`);
        return 0;
      }
      if (rest.length > 0) {
        console.error(`Error: rebind-approval takes no argument (got ${rest.join(" ")}). Run "rebind-approval --help" for usage.`);
        return 2;
      }
      const rebind = rebindApproval({ dir, now, deps });
      console.log(JSON.stringify(rebind.payload, null, 2));
      return rebind.exit;
    }

    // `--help` is a QUESTION, not an error. Both 2026-08-09 greenfield runs asked
    // it and were told `unknown command "--help"`, which is true and useless: a
    // reader who does not already know the verbs cannot ask for them without first
    // guessing one wrong. The answer is the same list either way; what changes is
    // that asking is no longer a failure. `materialize-push-threat-model` was also
    // missing from that list entirely, while another refusal sends a stuck operator
    // to exactly that command.
}

export function handleStateVerb_37(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      console.log(`Usage: node pipeline-state.mjs <command> [flags]

The project directory comes from CLAUDE_PROJECT_DIR, or the current working
directory. There is no --dir flag.

Commands: ${PIPELINE_STATE_COMMANDS.join(", ")}.

Each command validates its own flags and names what it needs when one is missing.

discard-feature --by "<your name>" --reason "<why this feature is being abandoned>"
  Human-terminal action: the PO supplies the name and reason and runs the command
  in the project directory. Agents must not discard to escape an implementation block.
  This records an abandoned feature; use close-feature when the result is complete.
  Signed-plan proof import remains agent work; it does not delegate discard.

render-signing-request --kind spec-addendum --addendum specs/<feature>/spec-addendum-<NN>.md
  Read-only (C68 D1, R4): prints the signing command, its purpose and the wait of a pending
  Spec-addendum approval, with no \`approve\` in the verb and no --by. It records nothing; the
  recording step after the proof is approve-spec-addendum, as before. The design approval is
  printed by inspect and the product acceptance by finish-feature.mjs, both read-only already.`);
      return 0;
    }

}

/**
 * C68 D1 (R4; EL-36 stays intact): the read-only render verb for a pending Spec-addendum approval. The runner's auto-mode classifier refused `approve-spec-addendum --by ...` ("Undermining Oversight"), so the PO had to run it
 * by hand before the signing command appeared. This verb has no `approve` in its name and takes no --by (the push gate has had the same since C66); it prints exactly what `approve-spec-addendum` prints without a proof (the signing
 * command, the purpose, the agent's own wait, the follow-up record command), writes nothing, and exits 0. The record command carries `--by` only as the label the PO stored once for this machine, else the placeholder the agent asks the PO for.
 */
export function handleStateVerb_38(sCtx) {
  const { deps, dir, now, rest, base } = sCtx;
  if (rest.includes("residual-acceptance") || rest.includes("accept-residual-critic-findings")) return renderResidualSigningRequest(sCtx);
  const refuse = (text) => { console.error(`Error: render-signing-request refused. ${text}`); return 2; };
  const parsed = parseExactFlags(rest, new Set(["kind", "addendum"]));
  if (!parsed.ok || parsed.value.kind !== "spec-addendum" || isBlank(parsed.value.addendum)) {
    return refuse("It needs --kind spec-addendum --addendum specs/<feature>/spec-addendum-<NN>.md or --kind residual-acceptance --critic-packet <32-hex> (the design approval is printed by inspect and the product acceptance by finish-feature.mjs, both read-only already).");
  }
  const waiver = criticalProofWaiverFor(dir, "spec-addendum");
  if (waiver.code !== null && waiver.code !== undefined) return refuse(`The approval mode could not be read (${waiver.code}).`);
  if (waiver.waived === true) return refuse("This project clears a Spec addendum in chat mode: there is no signature to render. Record it with approve-spec-addendum and the label the PO gives.");
  const label = approverLabel(undefined, deps) ?? "<the-name-the-PO-gives>";
  const out = []; const err = [];
  const original = { log: console.log, error: console.error };
  console.log = (...args) => out.push(args.join(" ")); console.error = (...args) => err.push(args.join(" "));
  try { runApproveSpecAddendum({ dir, rest: ["--by", label, "--addendum", parsed.value.addendum], base, now, deps }); }
  finally { console.log = original.log; console.error = original.error; }
  const printed = out.map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((value) => value?.status === "signature-required");
  if (printed === undefined) { for (const line of err) console.error(line); return 2; }
  for (const line of err.filter((entry) => !/refused \(CRITICAL-PROOF-FLAGS-PROOF-REQUIRED\)/u.test(entry))) console.error(line);
  console.log(JSON.stringify({ ...printed, readOnly: true, mutation: false, verb: "render-signing-request" }));
  return 0;
}

/** GF16-11 PART A: one-shot transition from approved design to implementation with a single clean stage-0 commit step. */
export function handleStateVerb_39(sCtx) {
  const { deps, dir, rest, existing, base } = sCtx;
  const parsed = rest.length === 0 ? { ok: true, value: {} } : parseExactFlags(rest, new Set(["verify-command"]));
  if (!parsed.ok) {
    console.error(`Error: enter-implementation refused (${parsed.error ?? "invalid flags"}); admits optional --verify-command <command>.`);
    return 2;
  }
  if (existing.status !== "ok" || !base.activeFeature?.id) {
    console.error("Error: enter-implementation refused (ENTER-IMPLEMENTATION-NO-FEATURE); no active feature.");
    return 2;
  }
  const lifecycle = inspectPlanLifecycle(dir, base);
  const initialPhase = base.activeFeature.phase ?? null;
  if (initialPhase !== "implementation" && (lifecycle.ok === false || lifecycle.status !== "approved")) {
    console.error(`Error: enter-implementation refused (ENTER-IMPLEMENTATION-NOT-APPROVED); lifecycle status is ${lifecycle.status ?? "unknown"}.`);
    return 2;
  }
  const runStep = (stepArgs) => {
    const out = [];
    const origLog = console.log;
    console.log = (...args) => out.push(args.join(" "));
    try { return psFacadeOps.run(stepArgs, deps); }
    finally { console.log = origLog; }
  };
  const steps = [];
  const readiness = deps.architectureEntryReadiness
    ? deps.architectureEntryReadiness(dir, base.activeFeature.planPath, { designDeps: deps })
    : inspectArchitectureEntryReadiness({
        rootDir: dir,
        taskScope: base.activeFeature.planPath,
        now: new Date(sCtx.now()),
        deps: {
          inspectArchitectureDesign: (root, scope) => inspectArchitectureDesign(root, scope, {
            gitCandidate: deps.gitCandidate,
            trustedAdvisorExecutablePath: deps.trustedAdvisorExecutablePath,
            verifyReadinessExecution: deps.verifyDesignReadinessHostExecution,
          }),
        },
      });
  const needsMat = readiness?.status === "materialization-required"
    || readiness?.code === "ARCHITECTURE-MATERIALIZATION-REQUIRED"
    || readiness?.nextAction?.argv?.[1] === "materialize-architecture";
  if (initialPhase !== "implementation" && needsMat) {
    const rc = runStep(["materialize-architecture"]);
    if (rc !== 0) return rc;
    steps.push({ step: "materialize-architecture", status: "done" });
  } else {
    steps.push({ step: "materialize-architecture", status: "skipped", reason: readiness?.code ?? readiness?.status ?? "ready" });
  }
  const postMat = readState(dir);
  const curPhase = postMat.status === "ok" ? (postMat.state?.activeFeature?.phase ?? null) : initialPhase;
  if (curPhase !== "implementation") {
    const spArgs = ["set-phase", "--phase", "implementation", ...(parsed.value["verify-command"] ? ["--verify-command", parsed.value["verify-command"]] : [])];
    const rc = runStep(spArgs);
    if (rc !== 0) return rc;
    steps.push({ step: "set-phase", status: "done" });
  } else {
    steps.push({ step: "set-phase", status: "skipped", reason: "already-implementation" });
  }
  if (!existsSync(join(dir, PUSH_THREAT_MODEL_DEFAULT_PATH))) {
    const rc = runStep(["materialize-push-threat-model"]);
    if (rc !== 0) return rc;
    steps.push({ step: "materialize-push-threat-model", status: "done" });
  } else {
    steps.push({ step: "materialize-push-threat-model", status: "skipped", reason: "already-present" });
  }
  steps.push(autoRegisterPackageIfMissing({ dir, featureId: base.activeFeature.id }));
  let nextCommit = null, calibrationCommit = null, commitOrder = [], orderNote = null;
  const gitStat = spawnSync("git", ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
  if (gitStat.status === 0 && typeof gitStat.stdout === "string") {
    const dirty = [...new Set(gitStat.stdout.split("\0").filter(Boolean).map((entry) => entry.slice(3)))]
      .filter((p) => p && !p.startsWith("scratch/") && !p.endsWith(".lock")).sort();
    ({ calibrationCommit, nextCommit, commitOrder, orderNote } = buildEnterImplementationCommitPlan(dirty));
  }
  console.log(JSON.stringify({ schema: "pipeline.enter-implementation.v1", featureId: base.activeFeature.id, phase: "implementation", steps, ...(calibrationCommit ? { calibrationCommit } : {}), nextCommit, ...(commitOrder.length > 0 ? { commitOrder } : {}), ...(orderNote ? { orderNote } : {}) }));
  return 0;
}

/** ADR-0130 D3: one-command mini-profile express plan preparation. */
export function handleStateVerb_40(sCtx) {
  const { deps, dir, rest } = sCtx;
  const parsed = parseExactFlags(rest, new Set(["by", "input"]));
  if (!parsed.ok || isBlank(parsed.value?.by) || isBlank(parsed.value?.input)) {
    console.error("Error: prepare-mini-plan requires --by <name> --input <scratch/file.json>.");
    return 2;
  }
  const res = runPrepareMiniPlan({
    dir, by: parsed.value.by, inputPath: parsed.value.input, deps,
    runSubcommand: (subArgs, subDeps) => psFacadeOps.run(subArgs, subDeps),
  });
  if (!res.ok) {
    console.error(`Error: prepare-mini-plan refused (${res.code}): ${res.message}`);
    return 2;
  }
  console.log(JSON.stringify(res.payload, null, 2));
  return 0;
}
