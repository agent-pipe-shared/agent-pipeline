// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-6" (layer 5), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { createHmac, randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { awaitSignatureFields } from "../lib/signed-proof-wait.mjs";
import { fileURLToPath } from "node:url";
import { validateContinuityState } from "../lib/continuity-state.mjs";
import { readAuthoritySeal } from "../lib/authority-seal-reader.mjs";
import { inspectArchitectureEntryReadiness } from "../lib/architecture-entry-readiness.mjs";
import { architectureDraftRepairGuidance, inspectArchitectureDesign, inspectArchitectureDesignDraft } from "../lib/architecture-design.mjs";
import { initialGreenfieldMapTargets } from "../lib/architecture-map-scaffold.mjs";
import { boundedCopySafeCommand, placeholder, renderPoTerminalCommand } from "../lib/copy-safe-command.mjs";
import { signatureHandoverPurpose } from "../lib/critical-action-approval-card.mjs";
import { derivePlanLifecycle, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { observeOnboardingBootstrapPlanApproval } from "../lib/onboarding-continuity.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { repairOwnedWindowsPrivateDirectory } from "../lib/hardened-private-directory.mjs";
import { SCHEMA_ID, isBlank, parseExactFlags } from "../lib/pipeline-state-core.mjs";
import { checkPoGateAuthority, physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { DESIGN_WORKFLOW_PACKAGE_PATH_RE, PLAN_PRESENTATION_DESIGN_SCHEMA, PLAN_PRESENTATION_DWP_SCHEMA, SHA256_RE, buildMiniPlanApprovalRequest, observeDesignApprovalRequest, observeMiniPlanApproval, stateRelativePath, validPlanPresentation } from "../lib/pipeline-state-plan-approval-core.mjs";
import { acquireContinuityLock, safeUnlink, syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";
import { INSPECT_SCHEMA, PLUGIN_ROOT, RESULT_CASE_MIGRATION_APPLY_SCHEMA, RESULT_CASE_MIGRATION_JOURNAL_SCHEMA, RESULT_CASE_MIGRATION_LOCK_TOKEN, RESULT_CASE_MIGRATION_PLAN_SCHEMA, defaultGitCommonDir, psFacadeOps, readPrivateBootstrap, readStateRaw, writePrivateBootstrap } from "./pipeline-state-c34-1.mjs";
import { assertContinuityLockOwned, parseExpectedRevision, sameJson } from "./pipeline-state-c34-2.mjs";
import { PLAN_APPROVER_NAME_PLACEHOLDER, buildLateVerifyRecoveryAction, readCalibrationVerifyStatus } from "./pipeline-state-c34-4.mjs";
import { MIXED_PLAN_RECOVERY_BY_PLACEHOLDER, MIXED_PLAN_RECOVERY_REASON_PLACEHOLDER, RESULT_RETIRE_APPLY_SCHEMA, RESULT_RETIRE_LOCK_TOKEN, RESULT_RETIRE_PLAN_SCHEMA, RESULT_RETIRE_REASON, canonicalIso, canonicalResultBootstrapBytes, caseMigrationNextState, mixedPlanRecoveryObservation, observeDesignWorkflowSignatureApproval, rebindMarker, resolveDraftPlanSubmissionDefaults, resolveDraftProfileReceiptAction, resolvePoRebindRunner, resolvePushThreatModelArtifact, resolveRecordedActorName, resultRebindCandidates, resultRebindInventory, resultRetireDeclineRecord } from "./pipeline-state-c34-5.mjs";

export function buildInspectNextAction(dir, state, lifecycle, deps = {}) {
  const mixed = mixedPlanRecoveryObservation(state);
  if (mixed !== null) {
    const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    const rendered = boundedCopySafeCommand({
      executable: process.execPath,
      argv: [
        scriptPath, "cancel-mixed-plan-state",
        "--by", placeholder(MIXED_PLAN_RECOVERY_BY_PLACEHOLDER),
        "--reason", placeholder(MIXED_PLAN_RECOVERY_REASON_PLACEHOLDER),
        "--submission-sha256", mixed.submissionSha256,
        "--approval-sha256", mixed.approvalSha256,
        "--invalidation-sha256", mixed.invalidationSha256,
      ],
    });
    return {
      kind: "collect-input",
      inputs: [
        { name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true },
        { name: "reason", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 500, singleLine: true, rejectNul: true },
      ],
      mutation: false,
      requiresConfirmation: false,
      guidance: "State contains a current successor submission plus a retained invalidated historical approval."
        + ` Collect the recovery actor and reason, replace exactly ${MIXED_PLAN_RECOVERY_BY_PLACEHOLDER}`
        + ` and ${MIXED_PLAN_RECOVERY_REASON_PLACEHOLDER} in applyAction.argv, then execute that exact action.`
        + " Ordinary cancel-submitted-plan does not apply to this state.",
      applyAction: {
        kind: "command",
        ...rendered,
        mutation: true,
        requiresConfirmation: true,
      },
      expected: { schema: INSPECT_SCHEMA, statuses: ["draft"] },
    };
  }
  if (lifecycle.nextAction === 'reopen-design') {
    const by = resolveRecordedActorName(dir, deps);
    const argv = [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), 'reopen-design', '--by', by ?? placeholder("<recovery actor's name>")];
    const rendered = boundedCopySafeCommand({ executable: process.execPath, argv });
    const poCommand = (deps.renderPoTerminalCommand ?? renderPoTerminalCommand)({ label: 'PO reopens design', executable: process.execPath, argv }).text;
    const action = { kind: 'command', ...rendered, poCommand, mutation: true, requiresConfirmation: true };
    return by !== null ? action : {
      kind: 'collect-input', inputs: [{ name: 'by', encoding: 'utf8', trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true }],
      mutation: false, requiresConfirmation: false,
      guidance: "Current Plan/Spec authority is stale or unavailable. The returned reopen-design action voids the PO's approval and is the PO's own step: collect the recovery actor from the PO and hand the applyAction to the PO for their own terminal (you may run it with --dry-run as a preview) before resubmission or approval.",
      applyAction: action, expected: { schema: INSPECT_SCHEMA, statuses: ['draft'] },
    };
  }
  if (!lifecycle.ok || lifecycle.status === null) return null;
  if (lifecycle.status === "draft" && state.continuity?.authority?.result != null) {
    // C28 (AC-108): submit-plan would refuse PLAN-SUBMIT-CONTINUITY-BUSY while a Result is bound, so it is not the next action.
    return {
      kind: "repair-required",
      code: "PLAN-SUBMIT-CONTINUITY-BUSY",
      guidance: "The design is open but Continuity still binds an Implementation Result, so submit-plan would refuse PLAN-SUBMIT-CONTINUITY-BUSY. "
        + "If the acceptance was declined, run the one-shot close with --human-decline \"<the human's literal answer>\" (finish-feature.mjs --one-shot): it records the answer and retires the bound Result (continuity-result-retire-plan/-apply), then submit-plan applies.",
    };
  }
  if (lifecycle.status === "draft") {
    const draftProfile = resolveDraftPlanSubmissionDefaults(dir).profile;
    const draftPrdHasBlock = draftProfile === "mini" && typeof state.activeFeature?.planPath === "string" && /^```pipeline-architecture-design\r?\n/mu.test((() => {
      try { return readFileSync(join(dir, state.activeFeature.planPath), "utf8"); } catch { return ""; }
    })());
    const greenfieldMiniDraft = draftProfile === "mini" && (draftPrdHasBlock
      || existsSync(join(dir, "architecture", "design-materialization.json"))
      || initialGreenfieldMapTargets("fresh").every(
        (target) => existsSync(join(dir, target.path)) && readFileSync(join(dir, target.path), "utf8") === target.bytes,
      ));
    if (["epic", "feature"].includes(draftProfile) || greenfieldMiniDraft) {
      const authority = checkPoGateAuthority({ repoRoot: dir }, deps);
      if (authority?.ok && authority.value?.planPath === state.activeFeature?.planPath) {
        const designDraft = inspectArchitectureDesignDraft({ rootDir: dir,
          planPath: authority.value.planPath, expectedPlanSha256: authority.value.planSha256, profile: draftProfile });
        if (!designDraft.ok) return {
          kind: designDraft.code === "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED" ? "architecture-design-required" : "repair-required",
          ...(designDraft.code === "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED" ? { prdPath: designDraft.prdPath } : {}),
          code: designDraft.code,
          // C32 (Claude and Codex greenfields 2026-11-19): the validator already knows the field, the rule and the rejected value; the repair action
          // dropped them, so both agents read the validator source to learn which path rule they had broken.
          ...(typeof designDraft.field === "string" ? { field: designDraft.field, expected: designDraft.expected, rejectedValue: designDraft.rejectedValue } : {}),
          guidance: designDraft.code === "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED"
            ? "Author and validate the architecture design in this exact draft PRD before submit-plan. No PO signature request exists until the completed design and Advisor/readiness package are presented together once."
            : architectureDraftRepairGuidance(designDraft),
        };
      }
    }
    const profileAction = resolveDraftProfileReceiptAction(dir, deps);
    if (profileAction !== null) return profileAction;
    const derived = resolveDraftPlanSubmissionDefaults(dir);
    const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    if (derived.by !== null && derived.profile !== null) {
      return {
        kind: "command",
        executable: process.execPath,
        argv: [scriptPath, "submit-plan", "--by", derived.by, "--profile", derived.profile],
        mutation: true,
        requiresConfirmation: false,
      };
    }
    const inputs = [];
    if (derived.by === null) {
      inputs.push({ name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true });
    }
    if (derived.profile === null) {
      inputs.push({ name: "profile", encoding: "utf8", trim: true, minBytes: 4, maxBytes: 7, singleLine: true, rejectNul: true });
    }
    const byRender = derived.by === null ? "<submitter's name>" : derived.by;
    const profileRender = derived.profile === null ? "<epic|feature|mini>" : derived.profile;
    const command = `${process.execPath} ${scriptPath} submit-plan --by "${byRender}" --profile "${profileRender}"`;
    const askFor = inputs.map((input) => (input.name === "by" ? "who is submitting the plan" : "which delivery profile applies (epic, feature, or mini)")).join(" and ");
    return {
      kind: "collect-input",
      inputs,
      mutation: false,
      requiresConfirmation: false,
      guidance: "no plan has been submitted yet, and this command cannot derive every value it needs -- ask"
        + ` ${askFor}, then fill the missing placeholder(s) and run: ${command}`,
      expected: { schema: INSPECT_SCHEMA, statuses: ["draft"] },
    };
  }
  if (lifecycle.status === "awaiting-approval") {
    const submission = state.planSubmission && typeof state.planSubmission === "object" ? state.planSubmission : {};
    const requiresWorkflowPackage = ["epic", "feature"].includes(submission.profile);
    if (requiresWorkflowPackage) {
      const designDraft = inspectArchitectureDesignDraft({ rootDir: dir, planPath: submission.planPath,
        expectedPlanSha256: submission.planSha256, profile: submission.profile });
      if (!designDraft.ok) {
        const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
        const by = resolveRecordedActorName(dir, deps);
        const cancelArgv = [scriptPath, "cancel-submitted-plan", "--by", by ?? placeholder("<recovery actor's name>"),
          "--submission-sha256", lifecycle.submissionSha256];
        const cancelAction = { kind: "command", ...boundedCopySafeCommand({ executable: process.execPath, argv: cancelArgv }),
          mutation: true, requiresConfirmation: true };
        return by !== null ? {
          kind: "repair-required", code: designDraft.code,
          ...(designDraft.code === "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED" ? { prdPath: designDraft.prdPath } : {}),
          guidance: "This already-submitted PRD is immutable. Cancel exactly this unsigned submission with the sanctioned action, complete the design in draft, then submit and present one final package once.",
          applyAction: cancelAction,
        } : {
          kind: "collect-input",
          inputs: [{ name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true }],
          mutation: false, requiresConfirmation: false,
          guidance: "This already-submitted PRD is immutable. Provide the recovery actor to cancel exactly this unsigned submission, then complete the design in draft and submit once.",
          applyAction: cancelAction,
          expected: { schema: INSPECT_SCHEMA, statuses: ["draft"] },
        };
      }
    }
    // NVA-CF-PRESENTPLANDRIVER: `approve-plan` refuses unseen content (case
    // "approve-plan", ~line 8364) unless a `planPresentation` record exists
    // bound to this EXACT submission's sha256 -- a session following only
    // this next-action would otherwise walk straight into that refusal the
    // first time it reaches approve-plan (the same "blind session gets zero
    // followable steps" failure class fixed once already for the push and
    // onboarding paths). `present-plan --by <name>` is a mechanical/
    // sequencing step (recording that the design was actually shown), not a
    // judgement about the plan's content -- unlike `approve-plan --by`, this
    // one is safe to derive and surface as an agent-runnable `command`,
    // mirroring the `draft` branch's own `--by` derivation pattern exactly.
    if (requiresWorkflowPackage) {
      const script = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
      const presentation = state.planPresentation;
      if (!validPlanPresentation(presentation) || presentation.schema !== PLAN_PRESENTATION_DESIGN_SCHEMA || presentation.submissionSha256 !== lifecycle.submissionSha256) {
        return { kind: "collect-input", mutation: false, requiresConfirmation: false, code: "DAB-REVIEW-RECEIPT-REQUIRED",
          inputs: [{ name: "reviewReceipt", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 240, singleLine: true, rejectNul: true }],
          guidance: "Run present-plan --review-receipt with every tracked review receipt of the chain (initial first), and --by the presenter. No design course or dispatch is required."
            // Late binding step 5: a draft package (PRD release scope) is sealed by the approval, so its plan is prepared first.
            + (readAuthoritySeal(state?.continuity?.authority).status === "draft"
              ? " This package is an unsealed draft: run prepare-seal with no arguments BEFORE present-plan (the approval seals the PRD and the Spec; the review receipts go to present-plan). Before the PO has signed, cancel-submitted-plan is the way back."
              : "") };
      }
      const mode = (deps.readHumanApprovalMode ?? readHumanApprovalMode)(dir, { spawn: deps.spawn });
      const observed = observeDesignApprovalRequest({ dir, presentation, submission, deps, signature: mode?.mode === "signature" });
      if (!observed.ok) {
        if (observed.code !== "DAB-APPROVAL-PROOF-INVALID") return { kind: "repair-required", code: observed.code, mutation: false, requiresConfirmation: false, guidance: "Recheck sources and use present-plan --review-receipt." };
        const signDesign = boundedCopySafeCommand({ executable: process.execPath, argv: [fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url)), "sign-intent", "--repo-root", resolve(dir), "--request", resolve(dir, presentation.designApprovalRequestPath)], forceCopyCommand: true });
        return { kind: "command", ...signDesign, invocation: "user-copy-only", executionBoundary: "human-terminal", mutation: true, requiresConfirmation: true, signaturePurpose: signatureHandoverPurpose({ kind: "design-approval", language: state?.continuity?.runtime?.humanFacingLanguage }),
          // G20-30 / ADR-0128: the signing command and the expected proof path handed over to the PO terminal (no wait-loop).
          ...awaitSignatureFields({ root: resolve(dir), proofPath: presentation.designApprovalRequestPath.replace("request-", "proof-"), signCommand: signDesign }) };
      }
      if (mode?.mode === "signature") return { kind: "command", executable: process.execPath, argv: [script, "approve-plan", "--design-approval-request", presentation.designApprovalRequestPath], mutation: true, requiresConfirmation: false };
      if (mode?.mode !== "chat") return { kind: "repair-required", code: "DAB-APPROVAL-MODE-UNAVAILABLE", mutation: false, requiresConfirmation: false };
      const boundAdrPaths = (observed.decisionBindingsDisclosure?.prospectiveArchitecture?.targets ?? [])
        .map((t) => t.path).filter((p) => p.startsWith("docs/adr/") && p.endsWith(".md"));
      const adrNote = boundAdrPaths.length > 0 ? ` Covers bound ADR proposal(s): ${boundAdrPaths.join(", ")}.` : "";
      return { kind: "collect-input", inputs: [{ name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true }], mutation: false, requiresConfirmation: false,
        guidance: `Collect the PO actor and complete the attended final chat approval.${adrNote}`, applyAction: { kind: "command", executable: process.execPath, argv: [script, "approve-plan", "--by", placeholder(PLAN_APPROVER_NAME_PLACEHOLDER), "--design-approval-request", presentation.designApprovalRequestPath], mutation: true, requiresConfirmation: true } };
    }
    const presentationCurrent = validPlanPresentation(state.planPresentation)
      && state.planPresentation.submissionSha256 === lifecycle.submissionSha256
      && (!requiresWorkflowPackage || state.planPresentation.schema === PLAN_PRESENTATION_DWP_SCHEMA);
    if (!presentationCurrent) {
      const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
      const by = resolveRecordedActorName(dir, deps);
      if (requiresWorkflowPackage) {
        const packagePath = deps.designWorkflowPackagePath;
        if (typeof packagePath === "string" && DESIGN_WORKFLOW_PACKAGE_PATH_RE.test(packagePath)) {
          const presentArgv = [scriptPath, "present-plan", "--by", by ?? placeholder("<presenter's name>"),
            "--design-workflow-package", packagePath];
          const presentAction = { kind: "command", ...boundedCopySafeCommand({ executable: process.execPath, argv: presentArgv }),
            mutation: true, requiresConfirmation: false };
          if (by !== null) return presentAction;
          return { kind: "collect-input",
            inputs: [{ name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true }],
            mutation: false, requiresConfirmation: false,
            guidance: "A complete package path is already available. Collect the presenter's name, then run the exact canonical present-plan action for final package review.",
            applyAction: presentAction, expected: { schema: INSPECT_SCHEMA, statuses: ["awaiting-approval"] } };
        }
        const runner = resolvePoRebindRunner(deps.runner, deps.env ?? process.env);
        if (!runner.ok) return {
          kind: "agent-owned-coordination-required", code: "DESIGN-COURSE-RUNNER-SELECTION-REQUIRED",
          required: "Select the active supported runner from the runtime authority, then inspect the bound design course.",
          mutation: false, requiresConfirmation: false,
        };
        const courseScript = fileURLToPath(new URL("./design-course-session.mjs", import.meta.url));
        const action = { kind: "command", ...boundedCopySafeCommand({ executable: process.execPath,
          argv: [courseScript, "--inspect", "--root", resolve(dir), "--runner", runner.runner] }),
          mutation: false, requiresConfirmation: false,
          expected: { schema: "pipeline.design-course-inspection.v1",
            statuses: ["authoring-dispatch-required", "authoring-required", "advisor-ready"] } };
        return action;
      }
      if (by !== null) {
        return {
          kind: "command",
          executable: process.execPath,
          argv: [scriptPath, "present-plan", "--by", by],
          mutation: true,
          requiresConfirmation: false,
        };
      }
      const byRender = "<submitter's name>";
      const command = `${process.execPath} ${scriptPath} present-plan --by "${byRender}"`;
      return {
        kind: "collect-input",
        inputs: [{ name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true }],
        mutation: false,
        requiresConfirmation: false,
        guidance: "the plan has not yet been presented, and this command cannot derive who is presenting it -- ask"
          + ` who is presenting the plan, then fill the missing placeholder and run: ${command}`,
        expected: { schema: INSPECT_SCHEMA, statuses: ["awaiting-approval"] },
      };
    }
    // Epic/feature presentations already require a complete, physically
    // validated design-workflow package. Its Advisor receipt/disposition (or
    // proposed unavailable exception) and independent readiness are bound by
    // the one final package approval below. Requiring a second public/private
    // Advisor admission here would recreate the approval-order deadlock for an
    // unavailable route: that exception is intentionally approved together
    // with the package, never in an earlier partial lifecycle step. The writer
    // and implementation boundary independently re-read the exact package.
    const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    // A committed repository-wide human approval policy owns plan approval as
    // well as push approval.  Its acknowledgement is the one human decision
    // over the exact PRD/spec; in signature mode the receipt re-verifies the
    // detached proof, and in chat mode it re-verifies the explicit chat
    // receipt.  Do not let an older state without the historical bootstrap
    // flag reopen `approve-plan --by`: that was the signature-mode bypass
    // observed in a fresh Antigravity project.
    let humanMode;
    try { humanMode = (deps.readHumanApprovalMode ?? readHumanApprovalMode)(dir, { spawn: deps.spawn }); } catch { humanMode = null; }
    if (requiresWorkflowPackage && humanMode?.mode === "signature") {
      const signed = observeDesignWorkflowSignatureApproval({ dir, presentation: state.planPresentation, submission, authority: {
        planPath: submission.planPath, planSha256: submission.planSha256,
        specPath: submission.specPath, specSha256: submission.specSha256,
      }, deps });
      if (!signed.ok) {
        const rendered = boundedCopySafeCommand({ executable: process.execPath,
          argv: [fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url)),
            "sign-intent", "--repo-root", dir, "--request", state.planPresentation.designWorkflowApprovalRequestPath],
          forceCopyCommand: true });
        return { kind: "command", ...rendered, invocation: "user-copy-only",
          executionBoundary: "human-terminal", mutation: true, requiresConfirmation: true, signaturePurpose: signatureHandoverPurpose({ kind: "design-approval", language: state?.continuity?.runtime?.humanFacingLanguage }),
          guidance: `The final complete package requires its exact PO signature (${signed.code}). Relay signaturePurpose to the PO first, review the bound package and use the returned copyCommand in your attended terminal. This one approval includes any proposed Advisor-only exception. Then inspect again.`,
          // C72 W3-E2 / ADR-0128: the signing command and its expected proof handover object (the proof sits beside the request under the proof- name).
          ...awaitSignatureFields({ root: resolve(dir), proofPath: state.planPresentation.designWorkflowApprovalRequestPath.replace("request-", "proof-"), signCommand: rendered }),
          expected: { schema: INSPECT_SCHEMA, statuses: ["awaiting-approval"] } };
      }
      return { kind: "command", executable: process.execPath,
        argv: [scriptPath, "approve-plan", "--design-workflow-approval-request", state.planPresentation.designWorkflowApprovalRequestPath],
        mutation: true, requiresConfirmation: false, expected: { schema: INSPECT_SCHEMA, statuses: ["approved"] } };
    }
    // A committed repository-wide policy always owns plan approval. A default
    // signature policy owns it too *once* a bootstrap receipt proves that the
    // project actually took the signed onboarding route. That distinction
    // preserves legacy projects with no shared-policy key and no receipt,
    // while closing the bypass where a fresh default-signature project had a
    // valid proof but inspection reopened `approve-plan --by`.
    const bootstrapReceiptRequired = humanMode?.mode === "signature"
      || state.bootstrapAcknowledgementRequired === true;
    if (!requiresWorkflowPackage && humanMode !== null
      && (humanMode?.scope === "global" || humanMode?.scope === "default")
      && bootstrapReceiptRequired) {
      let acknowledgement;
      try {
        acknowledgement = (deps.observeOnboardingBootstrapPlanApproval ?? observeOnboardingBootstrapPlanApproval)({
          rootDir: dir,
          authority: {
            planPath: submission.planPath,
            specPath: submission.specPath,
          },
          deps,
        });
      } catch { acknowledgement = { status: "unavailable" }; }
      const expectedStatus = humanMode.mode === "signature" ? "verified" : "chat";
      if (acknowledgement?.status === expectedStatus && typeof acknowledgement.receiptPath === "string") {
        const argv = [scriptPath, "approve-plan", "--bootstrap-acknowledgement-receipt", acknowledgement.receiptPath];
        if (requiresWorkflowPackage) argv.push("--design-workflow-approval-request", state.planPresentation.designWorkflowApprovalRequestPath);
        if (humanMode.mode === "chat") argv.push("--by", placeholder(PLAN_APPROVER_NAME_PLACEHOLDER));
        if (requiresWorkflowPackage && humanMode.mode === "signature") {
          const signed = observeDesignWorkflowSignatureApproval({ dir, presentation: state.planPresentation, submission, authority: {
            planPath: submission.planPath, planSha256: submission.planSha256,
            specPath: submission.specPath, specSha256: submission.specSha256,
          }, deps });
          if (!signed.ok) {
            return {
              kind: "collect-input", mutation: false, requiresConfirmation: false,
              guidance: `The complete package is presented and the bootstrap receipt is intact, but its exact final approval proof is ${signed.code}. In the PO terminal, sign exactly: ${process.execPath} ${fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url))} sign-intent --repo-root <absolute-repo> --request ${state.planPresentation.designWorkflowApprovalRequestPath}. Then inspect again; never substitute the earlier bootstrap signature for this package signature.`,
              // C72 W3-E2 / ADR-0128: the same handover object as above, with the signing command rendered for this repository.
              ...awaitSignatureFields({ root: resolve(dir), proofPath: state.planPresentation.designWorkflowApprovalRequestPath.replace("request-", "proof-"),
                signCommand: boundedCopySafeCommand({ executable: process.execPath, argv: [fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url)), "sign-intent", "--repo-root", resolve(dir), "--request", state.planPresentation.designWorkflowApprovalRequestPath], forceCopyCommand: true }) }),
              expected: { schema: INSPECT_SCHEMA, statuses: ["awaiting-approval"] },
            };
          }
        }
        return {
          kind: "command",
          executable: process.execPath,
          argv,
          mutation: true,
          requiresConfirmation: humanMode.mode === "chat",
          expected: { schema: INSPECT_SCHEMA, statuses: ["approved"] },
        };
      }
      if (humanMode.mode === "signature" && (humanMode.scope === "global" || existsSync(join(dir, "project", "critical-human-proof.json")))) {
        const mini = observeMiniPlanApproval({ dir, submission, deps, signature: true });
        if (mini.status === "verified") {
          return {
            kind: "command",
            executable: process.execPath,
            argv: [scriptPath, "approve-plan", "--mini-plan-approval-request", mini.requestPath],
            mutation: true,
            requiresConfirmation: false,
            expected: { schema: INSPECT_SCHEMA, statuses: ["approved"] },
          };
        }
        if (mini.status === "request-missing" || mini.status === "request-invalid") {
          const presenter = state.planPresentation?.presentedBy ?? resolveRecordedActorName(dir, deps);
          if (typeof presenter === "string" && presenter.trim().length > 0) {
            return {
              kind: "command",
              ...boundedCopySafeCommand({ executable: process.execPath, argv: [scriptPath, "present-plan", "--by", presenter] }),
              mutation: true,
              requiresConfirmation: false,
              guidance: "Run present-plan to generate the mini-plan signature request, then hand the signing command to the PO.",
              expected: { schema: INSPECT_SCHEMA, statuses: ["awaiting-approval"] },
            };
          }
        }
        const reqPath = mini.requestPath ?? buildMiniPlanApprovalRequest({ dir, submission }).requestPath;
        if (typeof reqPath === "string") {
          return {
            kind: "collect-input",
            mutation: false,
            requiresConfirmation: false,
            guidance: `Mini profile in signature mode requires the PO's single Ed25519 design-approval signature (${mini.status ?? "unavailable"}). Hand the signing command to the PO, then inspect again.`,
            ...awaitSignatureFields({
              root: resolve(dir),
              proofPath: reqPath.replace("request-", "proof-"),
              signCommand: boundedCopySafeCommand({ executable: process.execPath, argv: [fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url)), "sign-intent", "--repo-root", resolve(dir), "--request", resolve(dir, reqPath)], forceCopyCommand: true }),
            }),
            expected: { schema: INSPECT_SCHEMA, statuses: ["awaiting-approval"] },
          };
        }
      }
      if (humanMode.scope === "global" && state.bootstrapAcknowledgementRequired === true && humanMode.mode !== "signature") {
        return {
          kind: "collect-input",
          mutation: false,
          requiresConfirmation: false,
          guidance: `the configured ${humanMode.mode} human-approval policy requires the exact bootstrap acknowledgement receipt for the submitted PRD/spec. It is ${acknowledgement?.status ?? "unavailable"}; do not replace it with --by attribution or ask the PO for a second approval. Restore the original acknowledgement evidence and rerun inspection.`,
          expected: { schema: INSPECT_SCHEMA, statuses: ["awaiting-approval"] },
        };
      }
    }
    // Legacy repositories without the shared policy retain their established
    // terminal attribution route. Fresh/onboarded repositories never reach it.
    const rendered = boundedCopySafeCommand({
      executable: process.execPath,
      argv: [scriptPath, "approve-plan", "--by", placeholder(PLAN_APPROVER_NAME_PLACEHOLDER),
        ...(requiresWorkflowPackage ? ["--design-workflow-approval-request", state.planPresentation.designWorkflowApprovalRequestPath] : [])],
    });
    return {
      kind: "collect-input",
      input: { name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true },
      mutation: false,
      requiresConfirmation: false,
      guidance: "binding requires the PO's own judgement about the submitted plan and specification -- an"
        + " agent must never supply this on the PO's behalf. Ask the PO to read the plan at"
        + ` ${submission.planPath} (sha256 ${submission.planSha256}) and the specification at`
        + ` ${submission.specPath} (sha256 ${submission.specSha256}); if and only if satisfied, the PO`
        + ` approves it themselves. Replace exactly ${PLAN_APPROVER_NAME_PLACEHOLDER} in applyAction.argv`
        + " with that typed name and execute the exact returned action; do not reconstruct approve-plan."
        + (requiresWorkflowPackage ? " The command reprints the full digest-bound design-workflow review and requires the PO to complete its attended final confirmation." : ""),
      applyAction: {
        kind: "command",
        ...rendered,
        mutation: true,
        requiresConfirmation: true,
      },
      expected: { schema: INSPECT_SCHEMA, statuses: ["awaiting-approval"] },
    };
  }
  if (lifecycle.status === "approved") {
    const architecture = (deps.architectureEntryReadiness ?? inspectArchitectureEntryReadiness)({
      rootDir: dir,
      taskScope: state.activeFeature?.planPath ?? null,
      now: new Date(),
      deps: { inspectArchitectureDesign: (root, scope) => inspectArchitectureDesign(root, scope, {
        gitCandidate: deps.gitCandidate,
        trustedAdvisorExecutablePath: deps.trustedAdvisorExecutablePath,
        verifyReadinessExecution: deps.verifyDesignReadinessHostExecution,
      }) },
    });
    if (architecture.status !== "ready") {
      if (state.planSubmission?.profile === "mini" && (architecture.code === "ARCHITECTURE-MATERIALIZATION-REQUIRED" || architecture.nextAction?.argv?.[1] === "materialize-architecture")) {
        const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
        const verifyStatus = readCalibrationVerifyStatus(dir);
        if (new Set(["configured", "baseline-only"]).has(verifyStatus.status)) {
          return {
            kind: "command",
            executable: process.execPath,
            argv: [scriptPath, "enter-implementation"],
            mutation: true,
            requiresConfirmation: false,
            expected: { schema: INSPECT_SCHEMA, statuses: ["implementing"] },
          };
        }
        const command = boundedCopySafeCommand({
          executable: process.execPath,
          argv: [scriptPath, "enter-implementation", "--verify-command", placeholder("<project verify command>")],
        }).command;
        return {
          kind: "collect-input",
          inputs: [{ name: "verify-command", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 32_768, singleLine: true, rejectNul: true }],
          mutation: false,
          requiresConfirmation: false,
          guidance: `the plan is approved, but implementation is not ready because the project verify command is ${verifyStatus.status}. Ask for this project's real verification command, then replace the one placeholder and run: ${command}`,
          expected: { schema: INSPECT_SCHEMA, statuses: ["approved"] },
        };
      }
      return architecture.nextAction;
    }
    const verifyStatus = readCalibrationVerifyStatus(dir);
    if (!new Set(["configured", "baseline-only"]).has(verifyStatus.status)) {
      const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
      const command = boundedCopySafeCommand({
        executable: process.execPath,
        argv: [
          scriptPath,
          "set-phase", "--phase", "implementation",
          "--verify-command", placeholder("<project verify command>"),
        ],
      }).command;
      return {
        kind: "collect-input",
        inputs: [{
          name: "verify-command",
          encoding: "utf8",
          trim: true,
          minBytes: 1,
          maxBytes: 32_768,
          singleLine: true,
          rejectNul: true,
        }],
        mutation: false,
        requiresConfirmation: false,
        guidance: `the plan is approved, but implementation is not ready because the project verify command is ${verifyStatus.status}. Ask for this project's real verification command, then replace the one placeholder and run: ${command}`,
        expected: { schema: INSPECT_SCHEMA, statuses: ["approved"] },
      };
    }
    return {
      kind: "command",
      executable: process.execPath,
      argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "set-phase", "--phase", "implementation"],
      mutation: true,
      requiresConfirmation: true,
    };
  }
  if (lifecycle.status === "implementing") {
    const lateVerifyRecovery = buildLateVerifyRecoveryAction(dir, state);
    if (lateVerifyRecovery !== null) return lateVerifyRecovery;
    const threatModel = resolvePushThreatModelArtifact(dir);
    if (!threatModel.ok) {
      return {
        kind: "command",
        executable: process.execPath,
        argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "materialize-push-threat-model"],
        mutation: true,
        requiresConfirmation: false,
      };
    }
    // NVA-CF-PUSHDRIVERFINISH: push-init.mjs (backlog:
    // 2026-08-28-the-push-path-has-no-driver-so-its-five-layers-are-walked-by-hand.md,
    // closed, commit 6d0c95ee) already walks doc-reconciliation,
    // push-gate-satisfiability and push-prepare for the caller and hands back
    // the exact authorize-critical command once every precondition is green --
    // but nothing in this file named it anywhere, so a blind session
    // following only `nextAction` had no way to discover it exists (backlog:
    // 2026-08-28-a-blind-session-gets-zero-followable-steps-on-the-feature-and-push-path.md,
    // `grep -c "push-init" pipeline-state.mjs` was 0 before this fix).
    // `--remote`/`--destination` are never derived here -- there is no
    // recorded source for either anywhere in this project's state, and this
    // driver's own "NEVER INVENTS A VALUE" contract (see the `draft` branch
    // above) applies just as much to a push destination as to a submitter
    // name. `--by` is derived the same way the `draft` branch derives it,
    // from the same local Git config (resolveLocalGitUserName()).
    // A source checkout can execute this state reader too.  Its bundled
    // `push-init.mjs` is deliberately NOT interchangeable with the plugin
    // currently loaded by an agent session: the lifecycle guard authorizes
    // only that loaded copy.  Publishing the source-tree path here therefore
    // used to hand an agent a command that it could not execute, and could
    // misclassify the resulting denial as an external boundary.  Only a
    // plugin root outside this project is a runtime entrypoint.  The source
    // case names the ready preflight as the authoritative producer instead of
    // manufacturing an argv from the repository tree.
    const runtimePluginRoot = deps.runtimePluginRoot ?? PLUGIN_ROOT;
    const pluginRelativeToProject = relative(resolve(dir), resolve(runtimePluginRoot));
    const isSourceTreePluginRoot = pluginRelativeToProject === ""
      || (!pluginRelativeToProject.startsWith(`..${sep}`) && pluginRelativeToProject !== ".." && !isAbsolute(pluginRelativeToProject));
    if (isSourceTreePluginRoot) {
      return {
        kind: "collect-input",
        mutation: false,
        requiresConfirmation: false,
        guidance: "the push signature is a detached Ed25519 proof made with a key kept outside this repository"
          + " -- an agent must never produce or supply it. This state reader is running from the project source tree,"
          + " which is not a lifecycle runtime entrypoint. Before the signature, rerun the ready Pipeline start"
          + " preflight from PIPELINE_PLUGIN_ROOT and use only that result's absolute pluginRoot plus"
          + " /scripts/push-init.mjs. Never substitute a repository plugins/pipeline-core path. The loaded driver"
          + " walks doc-reconciliation, push-gate-satisfiability and push-prepare, then stops at the signature.",
        expected: { schema: INSPECT_SCHEMA, statuses: ["implementing"] },
      };
    }
    const pushInitScript = join(runtimePluginRoot, "scripts", "push-init.mjs");
    const pushInitBy = resolveRecordedActorName(dir, deps);
    const pushInitCommand = boundedCopySafeCommand({
      executable: process.execPath,
      argv: [
        pushInitScript,
        "--root", placeholder("<project-root>"),
        "--by", pushInitBy !== null ? pushInitBy : placeholder("<submitter's name>"),
        "--remote", placeholder("<remote>"),
        "--destination", "refs/heads/<branch>",
      ],
    }).command;
    return {
      kind: "collect-input",
      mutation: false,
      requiresConfirmation: false,
      guidance: "the push signature is a detached Ed25519 proof made with a key kept outside this repository"
        + " -- an agent must never produce or supply it, and this driver never asks for it either. Before the"
        + ` signature, run the push driver: ${pushInitCommand} (see push-init.mjs --help for its full usage;`
        + " fill in the project root, remote name and target refs/heads/<branch>). It walks the"
        + " doc-reconciliation, push-gate-satisfiability and push-prepare checks and, once every precondition"
        + " is green, prints the exact authorize-critical command -- it never produces or executes it. Then"
        + " ask the human to review the push threat-model at"
        + ` ${threatModel.path} (sha256 ${threatModel.sha256}), then follow the signing ceremony in`
        + " docs/push-release-flow.md (guard-human-override.mjs plan / prepare-authorization /"
        + " emit-signature-digest, signed outside this session, then authorize-by-signature). There is no"
        + " command that produces this signature on the human's behalf, and none should ever be offered.",
      expected: { schema: INSPECT_SCHEMA, statuses: ["implementing"] },
    };
  }
  return null;
}

/** The bound Result without the canonical bootstrap block, or null when it carries anything else (course decisions, integrations) or the rest would not be accepted by the bootstrap again. */
function resultRetireRestoredBytes(bytes) {
  const suffix = canonicalResultBootstrapBytes();
  if (bytes.byteLength <= suffix.byteLength || !bytes.subarray(bytes.byteLength - suffix.byteLength).equals(suffix)) return null;
  const restored = bytes.subarray(0, bytes.byteLength - suffix.byteLength);
  const text = restored.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(restored) || text.startsWith("﻿") || text.includes("\r") || !text.endsWith("\n") || /^```pipeline-result(?:\n|$)/mu.test(text)) return null;
  return restored;
}

function resultRetireEligible(state, prd, spec, result) {
  const continuity = state?.continuity;
  const lifecycle = derivePlanLifecycle(state, { planSha256: prd.sha256, specSha256: spec.sha256 });
  return Boolean(state?.activeFeature && state.schema === SCHEMA_ID && state.gateEstimate === undefined && lifecycle.ok && lifecycle.status === "implementing"
    && validateContinuityState(continuity, state.activeFeature.id).ok && continuity.featureId === state.activeFeature.id && !isDraftAuthority(continuity)
    && continuity.queueHead !== null && continuity.queueHead.dispatch === null && continuity.queueHead.nextAction !== "close"
    && continuity.blocker === null && continuity.acknowledgedFinal === null && continuity.recovery === null && continuity.decisionTxn === null && continuity.closeTransition == null
    && continuity.revision < Number.MAX_SAFE_INTEGER && state.activeFeature.planPath === prd.path
    && continuity.authority.result !== null && continuity.authority.result.path === result.path && continuity.authority.result.sha256 === result.sha256
    && (continuity.resultRetirements?.length ?? 0) < 16);
}

function resultRetireNextState(state, result, decline, updatedAt) {
  const next = structuredClone(state);
  next.continuity.revision += 1;
  next.continuity.authority.result = null;
  next.continuity.resultRetirements = [...(state.continuity.resultRetirements ?? []), { path: result.path, sha256: result.sha256, retiredAt: updatedAt, reason: RESULT_RETIRE_REASON, declineRecord: { path: decline.path, sha256: decline.sha256 } }];
  next.continuity.resume = { ...next.continuity.resume, sourceRevision: next.continuity.revision };
  next.updatedAt = updatedAt;
  return next;
}

function buildResultRetirePlan(dir, existing, resultPath, declinePath, updatedAt) {
  if (existing.status !== "ok" || !canonicalIso(updatedAt) || typeof resultPath !== "string") return { ok: false, code: "PS-RESULT-RETIRE-STATE" };
  const state = existing.state;
  const stateFile = physicalRebindFile(dir, stateRelativePath(dir));
  if (stateFile === null || stateFile.sha256 !== sha256Bytes(existing.raw)) return { ok: false, code: "PS-RESULT-RETIRE-STATE-IDENTITY" };
  const prd = physicalRebindFile(dir, state?.continuity?.authority?.prd?.path);
  const spec = physicalRebindFile(dir, state?.continuity?.authority?.spec?.path);
  if (prd === null || spec === null) return { ok: false, code: "PS-RESULT-RETIRE-AUTHORITY" };
  let prdText;
  try { prdText = new TextDecoder("utf-8", { fatal: true }).decode(prd.bytes); } catch { return { ok: false, code: "PS-RESULT-RETIRE-PRD-MARKER" }; }
  const marker = rebindMarker(prdText);
  if (marker === null || marker.digest !== spec.sha256) return { ok: false, code: "PS-RESULT-RETIRE-PRD-MARKER" };
  const result = physicalRebindFile(dir, state.continuity?.authority?.result?.path);
  if (result === null || result.path !== resultPath || (result.path !== resultBootstrapPath(dir, prd.path) && result.path !== resultBootstrapPath(dir, prd.path, state.activeFeature?.id))) return { ok: false, code: "PS-RESULT-RETIRE-TARGET" };
  // The rebind inventory also rejects any registered lifecycle.json (its case-collision topology does not apply here: the retire touches one Result file and the package is reconciled afterwards), so that entry is not part of this closure.
  const inventory = resultRebindInventory(dir, state, prd, spec).filter((entry) => entry.artifact !== "lifecycle.json");
  if (inventory.some((entry) => entry.status === "rejected")) return { ok: false, code: "PS-RESULT-RETIRE-AUTHORITY-CLOSURE", inventory };
  if (!resultRetireEligible(state, prd, spec, result)) return { ok: false, code: "PS-RESULT-RETIRE-CONTINUITY", inventory };
  const restored = resultRetireRestoredBytes(result.bytes);
  if (restored === null) return { ok: false, code: "PS-RESULT-RETIRE-RESULT-BYTES", inventory };
  const decline = resultRetireDeclineRecord(dir, state.activeFeature.id, declinePath);
  if (decline === null) return { ok: false, code: "PS-RESULT-RETIRE-DECLINE-RECORD", inventory };
  const nextState = resultRetireNextState(state, result, decline, updatedAt);
  if (!validateContinuityState(nextState.continuity, state.activeFeature.id).ok) return { ok: false, code: "PS-RESULT-RETIRE-POSTIMAGE", inventory };
  const restoredSha256 = sha256Bytes(restored);
  const manifest = resultRetireManifest(dir, prd, result.sha256, restoredSha256, true);
  if (!manifest.ok) return { ok: false, code: "PS-RESULT-RETIRE-PACKAGE", inventory };
  const payload = {
    schema: RESULT_RETIRE_PLAN_SCHEMA, root: realpathSync(resolve(dir)), featureId: state.activeFeature.id,
    retired: { path: result.path, sha256: result.sha256, restoredSha256, identity: result.identity }, declineRecord: decline, authorityClosure: inventory,
    package: manifest.value === null ? null : { manifest: manifest.value.path, sha256: manifest.value.sha256, postSha256: manifest.value.postSha256, identity: manifest.value.file.identity },
    preimage: { state: { sha256: sha256Bytes(existing.raw), identity: stateFile.identity, updatedAt: state.updatedAt ?? null }, continuity: { revision: state.continuity.revision, authority: state.continuity.authority, resume: state.continuity.resume }, prd: { path: prd.path, sha256: prd.sha256, identity: prd.identity, technicalSpecSha256: marker.digest }, spec: { path: spec.path, sha256: spec.sha256, identity: spec.identity } },
    postimage: { stateSha256: sha256Bytes(Buffer.from(JSON.stringify(nextState, null, 2) + "\n", "utf8")), revision: nextState.continuity.revision, updatedAt, resultSha256: restoredSha256 },
    assurance: { regularFilesOnly: true, singleLinkOnly: true, stateWrittenBeforeResultFile: true, resultRestoredToTextBeforeBootstrapBlock: true, archiveMoveDelete: false },
  };
  return { ok: true, payload, planSha256: sha256CanonicalJson(payload), nextState, result, restored, manifest: manifest.value };
}

/**
 * The package manifest side of the retire. The reconcile planner only moves a Result digest FORWARD (the fence before the bootstrap block must hash to the stale digest), so it
 * cannot take the manifest back to the restored text. The retire does exactly that inverse step itself: the one result entry that binds the retired Result gets the digest of the
 * restored text (which is the text the entry bound before the bootstrap), nothing else in the manifest changes, and no authority is lifted or granted. `value` is null for a project
 * with no registered package. With `validate`, the package must be valid before the step (the plan); the replay reads it half-done and does not.
 */
function resultRetireManifest(dir, prd, retiredSha256, restoredSha256, validate) {
  const path = `${dirname(prd.path).split(sep).join("/")}/lifecycle.json`;
  const file = physicalRebindFile(dir, path);
  if (file === null) { try { lstatSync(resolve(dir, path)); return { ok: false }; } catch (error) { return error?.code === "ENOENT" ? { ok: true, value: null } : { ok: false }; } }
  if (validate && !validateFeaturePackage(dir, path).ok) return { ok: false };
  let value; try { value = JSON.parse(file.bytes.toString("utf8")); } catch { return { ok: false }; }
  const results = Array.isArray(value?.artifacts) ? value.artifacts.filter((entry) => entry?.class === "result") : [];
  const entry = results.find((candidate) => candidate.authority === true && candidate.sha256 === retiredSha256);
  if (results.length !== 1 || entry === undefined) return { ok: false };
  const next = structuredClone(value); next.artifacts[value.artifacts.indexOf(entry)] = { ...entry, sha256: restoredSha256 };
  const postBytes = Buffer.from(JSON.stringify(next, null, 2) + "\n", "utf8");
  return { ok: true, value: { path, file, sha256: file.sha256, postBytes, postSha256: sha256Bytes(postBytes) } };
}

function parseResultRetirePlan(argv) {
  const parsed = parseExactFlags(argv, new Set(["result-path", "decline-record"]));
  return parsed.ok && typeof parsed.value["result-path"] === "string" && !isBlank(parsed.value["result-path"]) && typeof parsed.value["decline-record"] === "string" && !isBlank(parsed.value["decline-record"])
    ? { resultPath: parsed.value["result-path"], declinePath: parsed.value["decline-record"] } : null;
}

export function parseResultRetireApply(argv) {
  if (argv.length !== 17 || argv[0] !== "--feature-id" || isBlank(argv[1]) || argv[2] !== "--result-path" || isBlank(argv[3]) || argv[4] !== "--decline-record" || isBlank(argv[5]) || argv[6] !== "--expected-revision" || !parseExpectedRevision(argv[7]).ok || argv[8] !== "--expected-state-sha256" || !SHA256_RE.test(argv[9]) || argv[10] !== "--expected-post-state-sha256" || !SHA256_RE.test(argv[11]) || argv[12] !== "--updated-at" || !canonicalIso(argv[13]) || argv[14] !== "--plan-sha256" || !SHA256_RE.test(argv[15]) || argv[16] !== "--activate") return null;
  return { featureId: argv[1], resultPath: argv[3], declinePath: argv[5], expectedRevision: Number(argv[7]), expectedStateSha256: argv[9], expectedPostStateSha256: argv[11], updatedAt: argv[13], planSha256: argv[15] };
}

export function runResultRetireCommand(sub, rest, deps) {
  if (sub === "continuity-result-retire-plan") {
    const selected = parseResultRetirePlan(rest);
    if (selected === null) { console.error("Error: Result retire plan requires exactly --result-path <the bound result.md> and --decline-record <the decline record>."); return 2; }
    const planned = buildResultRetirePlan(deps.dir, readStateRaw(deps.dir), selected.resultPath, selected.declinePath, deps.now());
    if (!planned.ok) { console.error(`Error: Result retire plan refused (${planned.code}); zero mutation.`); return 2; }
    const writer = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    console.log(JSON.stringify({ ...planned.payload, planSha256: planned.planSha256, applyAction: { executable: process.execPath, argv: [writer, "continuity-result-retire-apply", "--feature-id", planned.payload.featureId, "--result-path", selected.resultPath, "--decline-record", selected.declinePath, "--expected-revision", String(planned.payload.preimage.continuity.revision), "--expected-state-sha256", planned.payload.preimage.state.sha256, "--expected-post-state-sha256", planned.payload.postimage.stateSha256, "--updated-at", planned.payload.postimage.updatedAt, "--plan-sha256", planned.planSha256, "--activate"], mutation: true, requiresConfirmation: true, executionBoundary: "host-authorized-wsl", expected: { schema: RESULT_RETIRE_APPLY_SCHEMA, statuses: ["applied", "replayed"] } } }, null, 2));
    return 0;
  }
  const apply = parseResultRetireApply(rest);
  if (apply === null) { console.error("Error: Result retire apply requires the complete returned action and --activate confirmation."); return 2; }
  const lock = acquireContinuityLock(deps.dir, RESULT_RETIRE_LOCK_TOKEN, deps);
  if (!lock.ok) { console.error(`Error: Result retire apply refused (${lock.code}); zero mutation.`); return 2; }
  try {
    const current = readStateRaw(deps.dir);
    if (current.status !== "ok") { console.error("Error: Result retire State is unavailable or malformed; zero mutation."); return 2; }
    const root = realpathSync(resolve(deps.dir));
    const restoreFile = (file, restored) => psFacadeOps.atomicRepairLegacyResult({ ...file, root, parent: dirname(file.absolute) }, file.bytes, restored, lock, deps);
    if (sha256Bytes(current.raw) === apply.expectedPostStateSha256) {
      const last = current.state.continuity?.resultRetirements?.at(-1);
      if (current.state.activeFeature?.id !== apply.featureId || current.state.updatedAt !== apply.updatedAt || current.state.continuity?.revision !== apply.expectedRevision + 1 || current.state.continuity?.authority?.result !== null || last?.path !== apply.resultPath || last?.declineRecord?.path !== apply.declinePath) { console.error("Error: Result retire replay postimage is invalid; zero mutation."); return 2; }
      const file = physicalRebindFile(deps.dir, apply.resultPath);
      let mutated = false;
      if (file !== null && file.sha256 === last.sha256) {
        const restored = resultRetireRestoredBytes(file.bytes);
        if (restored === null || !restoreFile(file, restored).ok) { console.error("Error: Result retire replay could not complete the Result file step; inspect result.md before retry."); return 2; }
        mutated = true;
      }
      const after = physicalRebindFile(deps.dir, apply.resultPath);
      const prdFile = physicalRebindFile(deps.dir, current.state.continuity.authority.prd.path);
      const pending = after === null || prdFile === null ? { ok: false } : resultRetireManifest(deps.dir, prdFile, last.sha256, after.sha256, false);
      if (pending.ok && pending.value !== null) {
        if (!restoreFile(pending.value.file, pending.value.postBytes).ok) { console.error("Error: Result retire replay could not complete the package manifest step; inspect the manifest before retry."); return 2; }
        mutated = true;
      }
      const manifestPath = prdFile === null ? null : `${dirname(prdFile.path).split(sep).join("/")}/lifecycle.json`;
      if (after === null || after.sha256 === last.sha256 || (manifestPath !== null && physicalRebindFile(deps.dir, manifestPath) !== null && !validateFeaturePackage(deps.dir, manifestPath).ok)) { console.error("Error: Result retire replay found the Result file or the package manifest half-done and could not complete it; inspect both before retry."); return 2; }
      console.log(JSON.stringify({ schema: RESULT_RETIRE_APPLY_SCHEMA, status: "replayed", featureId: apply.featureId, revision: current.state.continuity.revision, stateSha256: apply.expectedPostStateSha256, retired: last, mutated }, null, 2)); return 0;
    }
    const planned = buildResultRetirePlan(deps.dir, current, apply.resultPath, apply.declinePath, apply.updatedAt);
    if (sha256Bytes(current.raw) !== apply.expectedStateSha256 || !planned.ok || planned.planSha256 !== apply.planSha256 || planned.payload.featureId !== apply.featureId || planned.payload.preimage.continuity.revision !== apply.expectedRevision || planned.payload.postimage.stateSha256 !== apply.expectedPostStateSha256) { console.error("Error: Result retire apply inputs are stale or conflicting; zero mutation."); return 2; }
    const written = psFacadeOps.atomicWriteContinuityState(deps.dir, planned.nextState, lock, deps);
    if (!written.ok) { console.error(`Error: Result retire State write unresolved (${written.code}); mutation disposition is not success.`); return 2; }
    const wroteFile = restoreFile(planned.result, planned.restored);
    const wroteManifest = !wroteFile.ok ? wroteFile : planned.manifest === null ? { ok: true } : restoreFile(planned.manifest.file, planned.manifest.postBytes);
    const persisted = readStateRaw(deps.dir);
    const after = physicalRebindFile(deps.dir, apply.resultPath);
    const manifestAfter = planned.manifest === null ? null : physicalRebindFile(deps.dir, planned.manifest.path);
    if (!wroteFile.ok || !wroteManifest.ok || persisted.status !== "ok" || sha256Bytes(persisted.raw) !== apply.expectedPostStateSha256 || !sameJson(persisted.state, planned.nextState) || after === null || after.sha256 !== planned.payload.retired.restoredSha256
      || (planned.manifest !== null && (manifestAfter === null || manifestAfter.sha256 !== planned.manifest.postSha256))) { console.error("Error: Result retire is unresolved after the State write (the Result file step or the readback failed); run the identical apply again to complete it."); return 2; }
    console.log(JSON.stringify({ schema: RESULT_RETIRE_APPLY_SCHEMA, status: "applied", featureId: apply.featureId, revision: persisted.state.continuity.revision, stateSha256: apply.expectedPostStateSha256, retired: persisted.state.continuity.resultRetirements.at(-1), mutated: true }, null, 2)); return 0;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

// ---- Closed Result.md/result.md case-collision migration (Phoenix recovery) ----

function caseMigrationArchivePath(prdPath, inactivePath, archivePath) {
  const base = dirname(prdPath).split(sep).join("/");
  const expected = `${base}/archive/${basename(inactivePath)}`;
  return archivePath === expected ? expected : null;
}

function readCaseLifecycle(dir, manifestPath, source, target, archive) {
  const manifest = physicalRebindFile(dir, manifestPath);
  if (manifest === null) return null;
  let value;
  try { value = JSON.parse(manifest.bytes.toString("utf8")); } catch { return null; }
  if (!Array.isArray(value?.artifacts) || !value?.feature || typeof value.feature.id !== "string") return null;
  const sourceEntries = value.artifacts.filter((entry) => entry?.class === "result" && entry.path === source.path && entry.authority === true && entry.sha256 === source.sha256);
  const targetEntries = value.artifacts.filter((entry) => entry?.class === "result" && entry.path === target.path);
  const allAuthorities = value.artifacts.filter((entry) => entry?.class === "result" && entry.authority === true);
  if (sourceEntries.length !== 1 || targetEntries.length > 1 || allAuthorities.length !== 1) return null;
  const next = structuredClone(value);
  const sourceIndex = next.artifacts.findIndex((entry) => entry?.class === "result" && entry.path === source.path && entry.authority === true && entry.sha256 === source.sha256);
  const targetIndex = next.artifacts.findIndex((entry) => entry?.class === "result" && entry.path === target.path);
  const archived = { ...next.artifacts[sourceIndex], path: archive, authority: false, retention: "archive", sha256: source.sha256 };
  if (targetIndex >= 0) next.artifacts[targetIndex] = { ...next.artifacts[targetIndex], authority: true, retention: "active", sha256: target.sha256 };
  else next.artifacts.push({ ...next.artifacts[sourceIndex], path: target.path, authority: true, retention: "active", sha256: target.sha256 });
  next.artifacts[sourceIndex] = archived;
  const postBytes = Buffer.from(JSON.stringify(next, null, 2) + "\n", "utf8");
  return { manifest, value, postBytes, postSha256: sha256Bytes(postBytes) };
}

function caseMigrationEligible(state, prd, spec, target, source) {
  const continuity = state?.continuity;
  const lifecycle = derivePlanLifecycle(state, { planSha256: prd.sha256, specSha256: spec.sha256 });
  return Boolean(state?.activeFeature && state.schema === SCHEMA_ID && state.gateEstimate === undefined
    && lifecycle.ok && lifecycle.status === "implementing"
    && validateContinuityState(continuity, state.activeFeature.id).ok
    && continuity.featureId === state.activeFeature.id && continuity.queueHead !== null
    && continuity.queueHead.dispatch === null && continuity.blocker === null
    && continuity.acknowledgedFinal === null && continuity.recovery === null
    && continuity.decisionTxn === null && continuity.closeTransition == null
    && continuity.revision < Number.MAX_SAFE_INTEGER && state.activeFeature.planPath === prd.path
    && continuity.authority.prd.path === prd.path && continuity.authority.prd.sha256 === prd.sha256
    && continuity.authority.spec.path === spec.path && continuity.authority.spec.sha256 === spec.sha256
    && continuity.authority.result?.path === target.path && continuity.authority.result.sha256 === target.sha256
    && target.path !== source.path);
}

function buildResultCaseMigrationPlan(dir, existing, selectedPath, archivePath, updatedAt) {
  if (existing.status !== "ok" || !canonicalIso(updatedAt)) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-STATE" };
  const state = existing.state; const prd = physicalRebindFile(dir, state.continuity?.authority?.prd?.path); const spec = physicalRebindFile(dir, state.continuity?.authority?.spec?.path);
  if (prd === null || spec === null || prd.sha256 !== state.continuity.authority.prd.sha256 || spec.sha256 !== state.continuity.authority.spec.sha256) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-AUTHORITY" };
  let prdText; try { prdText = new TextDecoder("utf-8", { fatal: true }).decode(prd.bytes); } catch { return { ok: false, code: "PS-RESULT-CASE-MIGRATION-PRD" }; }
  if (rebindMarker(prdText)?.digest !== spec.sha256) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-PRD" };
  const candidates = resultRebindCandidates(dir, prd.path);
  if (candidates === null) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-CANDIDATES" };
  const target = selectedPath === candidates.upper.path ? candidates.upper : selectedPath === candidates.lower.path ? candidates.lower : null;
  const source = target?.path === candidates.upper.path ? candidates.lower : candidates.upper;
  const archive = target === null ? null : caseMigrationArchivePath(prd.path, source.path, archivePath);
  if (target === null || archive === null || physicalRebindFile(dir, archive) !== null) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-ARCHIVE" };
  try { if (existsSync(resolve(dir, archive))) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-ARCHIVE" }; } catch { return { ok: false, code: "PS-RESULT-CASE-MIGRATION-ARCHIVE" }; }
  if (!caseMigrationEligible(state, prd, spec, target, source)) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-CONTINUITY" };
  const lifecyclePath = `${dirname(prd.path).split(sep).join("/")}/lifecycle.json`;
  const lifecycle = readCaseLifecycle(dir, lifecyclePath, source, target, archive);
  if (lifecycle === null) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-LIFECYCLE" };
  const nextState = caseMigrationNextState(state, target, updatedAt);
  if (!validateContinuityState(nextState.continuity, state.activeFeature.id).ok) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-POSTIMAGE" };
  const nextStateBytes = Buffer.from(JSON.stringify(nextState, null, 2) + "\n", "utf8");
  const payload = {
    schema: RESULT_CASE_MIGRATION_PLAN_SCHEMA, root: realpathSync(resolve(dir)), featureId: state.activeFeature.id,
    selectedAuthorityTarget: { path: target.path, sha256: target.sha256, identity: target.identity },
    archive: { path: archive, preimage: "absent", source: { path: source.path, sha256: source.sha256, identity: source.identity } },
    preimage: { stateSha256: sha256Bytes(existing.raw), revision: state.continuity.revision, prd: { path: prd.path, sha256: prd.sha256, identity: prd.identity }, spec: { path: spec.path, sha256: spec.sha256, identity: spec.identity }, resultCandidates: [candidates.upper, candidates.lower].map((entry) => ({ path: entry.path, sha256: entry.sha256, identity: entry.identity })), lifecycle: { path: lifecycle.manifest.path, sha256: lifecycle.manifest.sha256, identity: lifecycle.manifest.identity } },
    postimage: { stateSha256: sha256Bytes(nextStateBytes), lifecycleSha256: lifecycle.postSha256, revision: nextState.continuity.revision, updatedAt, caseAliasEliminated: true },
  };
  return { ok: true, payload, planSha256: sha256Bytes(JSON.stringify(payload)), nextState, nextStateBytes, lifecycle, source, target, archive };
}

function caseMigrationPrivatePaths(dir, deps = {}) {
  const common = (deps.gitCommonDir ?? defaultGitCommonDir)(dir); if (!common?.ok || typeof common.path !== "string") return null;
  try { const root = realpathSync(common.path); if (root !== resolve(common.path) || !lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) return null; const namespace = join(root, "agent-pipeline"); const base = join(namespace, "result-case-migration"); return { root, namespace, base, key: join(base, "key"), journal: join(base, "journal") }; } catch { return null; }
}

function ensureCaseMigrationDirectory(paths, deps = {}) {
  if (paths === null) return false;
  const platform = deps.platform ?? process.platform;
  const assessWindowsPrivate = deps.assessWindowsPrivate ?? assessWindowsPrivatePath;
  const hardenWindowsPrivate = deps.hardenWindowsPrivate ?? hardenWindowsPrivateDirectory;
  try {
    for (const path of [paths.namespace, paths.base]) {
      let created = false;
      if (!existsSync(path)) { mkdirSync(path, { mode: 0o700 }); created = true; }
      const info = lstatSync(path);
      if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(path) !== path) return false;
      if (platform === "win32") {
        if (created && (deps.hardenWindowsPrivate !== undefined || deps.assessWindowsPrivate === undefined)) {
          if (hardenWindowsPrivate(path)?.status !== "secure") return false;
        } else if (!created && deps.assessWindowsPrivate === undefined && assessWindowsPrivate(path).status !== "secure") {
          repairOwnedWindowsPrivateDirectory(path);
        }
      }
      const secure = platform === "win32" ? assessWindowsPrivate(path).status === "secure" : (info.mode & 0o077) === 0;
      if (!secure) return false;
    }
    return true;
  } catch { return false; }
}

function caseMigrationMac(key, value) { return createHmac("sha256", key).update(JSON.stringify(value)).digest("hex"); }

function loadCaseMigrationJournal(dir, deps = {}) {
  const paths = caseMigrationPrivatePaths(dir, deps); if (!ensureCaseMigrationDirectory(paths, deps)) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-JOURNAL" };
  const raw = readPrivateBootstrap(paths.journal, deps); if (raw === null) return { ok: true, paths, journal: null };
  const key = readPrivateBootstrap(paths.key, deps); if (key === null || key.byteLength !== 32) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-JOURNAL" };
  try { const value = JSON.parse(raw.toString("utf8")); const { mac, ...core } = value; if (value.schema !== RESULT_CASE_MIGRATION_JOURNAL_SCHEMA || !SHA256_RE.test(value.planSha256) || !SHA256_RE.test(value.stateSha256) || !SHA256_RE.test(value.postStateSha256) || !SHA256_RE.test(value.lifecycleSha256) || !SHA256_RE.test(value.postLifecycleSha256) || !value.source || !value.target || !value.archive || typeof value.postStateBase64 !== "string" || typeof value.postLifecycleBase64 !== "string" || !SHA256_RE.test(mac) || caseMigrationMac(key, core) !== mac) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-JOURNAL" }; return { ok: true, paths, journal: value }; } catch { return { ok: false, code: "PS-RESULT-CASE-MIGRATION-JOURNAL" }; }
}

function publishCaseMigrationJournal(dir, plan, deps = {}) {
  const paths = caseMigrationPrivatePaths(dir, deps); if (!ensureCaseMigrationDirectory(paths, deps)) return false;
  let key = readPrivateBootstrap(paths.key, deps); if (key === null) { key = randomBytes(32); if (!writePrivateBootstrap(paths.key, key)) return false; } if (key.byteLength !== 32) return false;
  const core = { schema: RESULT_CASE_MIGRATION_JOURNAL_SCHEMA, planSha256: plan.planSha256, stateSha256: plan.payload.preimage.stateSha256, postStateSha256: plan.payload.postimage.stateSha256, lifecycleSha256: plan.payload.preimage.lifecycle.sha256, postLifecycleSha256: plan.payload.postimage.lifecycleSha256, source: { path: plan.source.path, sha256: plan.source.sha256 }, target: { path: plan.target.path, sha256: plan.target.sha256 }, archive: plan.archive, postStateBase64: plan.nextStateBytes.toString("base64"), postLifecycleBase64: plan.lifecycle.postBytes.toString("base64") };
  return writePrivateBootstrap(paths.journal, Buffer.from(JSON.stringify({ ...core, mac: caseMigrationMac(key, core) }) + "\n", "utf8"), false);
}

function retireCaseMigrationJournal(paths) { try { unlinkSync(paths.journal); return syncDirectory(paths.base).ok; } catch { return false; } }

function atomicCaseMigrationWrite(path, bytes, lock, deps = {}) {
  const tmp = `${path}.tmp.${lock.ownerNonce}`; let fd;
  try { if (!assertContinuityLockOwned(lock)) return false; fd = openSync(tmp, "wx", 0o600); let offset = 0; while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset); fsyncSync(fd); closeSync(fd); fd = undefined; if (!assertContinuityLockOwned(lock)) return false; (deps.renameCaseMigration ?? renameSync)(tmp, path); return (deps.syncCaseMigrationDirectory ?? syncDirectory)(dirname(path)).ok; } catch { return false; } finally { if (fd !== undefined) closeSync(fd); safeUnlink(tmp); }
}

function moveCaseMigrationSource(dir, journal, lock, deps = {}) {
  const source = physicalRebindFile(dir, journal.source.path); const archive = physicalRebindFile(dir, journal.archive);
  if (source === null && archive !== null && archive.sha256 === journal.source.sha256) return true;
  if (source === null || archive !== null || source.sha256 !== journal.source.sha256 || !assertContinuityLockOwned(lock)) return false;
  const parent = dirname(resolve(dir, journal.archive));
  try { mkdirSync(parent, { recursive: true, mode: 0o700 }); const info = lstatSync(parent); if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(parent) !== parent) return false; (deps.renameCaseMigrationSource ?? renameSync)(source.absolute, resolve(dir, journal.archive)); return (deps.syncCaseMigrationDirectory ?? syncDirectory)(dirname(source.absolute)).ok && (deps.syncCaseMigrationDirectory ?? syncDirectory)(parent).ok; } catch { return false; }
}

function recoverCaseMigration(dir, journal, lock, deps = {}) {
  if (!moveCaseMigrationSource(dir, journal, lock, deps)) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-RECOVERY" };
  if (deps.afterCaseMigrationSource?.() === false) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-INTERRUPTED" };
  const lifecycle = physicalRebindFile(dir, `${dirname(journal.target.path)}/lifecycle.json`); if (lifecycle === null || ![journal.lifecycleSha256, journal.postLifecycleSha256].includes(lifecycle.sha256)) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-RECOVERY" };
  if (lifecycle.sha256 === journal.lifecycleSha256 && !atomicCaseMigrationWrite(lifecycle.absolute, Buffer.from(journal.postLifecycleBase64, "base64"), lock, deps)) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-RECOVERY" };
  if (deps.afterCaseMigrationLifecycle?.() === false) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-INTERRUPTED" };
  const current = readStateRaw(dir); if (current.status !== "ok" || ![journal.stateSha256, journal.postStateSha256].includes(sha256Bytes(current.raw))) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-RECOVERY" };
  if (sha256Bytes(current.raw) === journal.stateSha256 && !psFacadeOps.atomicWriteContinuityState(dir, JSON.parse(Buffer.from(journal.postStateBase64, "base64").toString("utf8")), lock, deps).ok) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-RECOVERY" };
  const doneState = readStateRaw(dir); const doneLifecycle = physicalRebindFile(dir, `${dirname(journal.target.path)}/lifecycle.json`); const doneArchive = physicalRebindFile(dir, journal.archive);
  if (doneState.status !== "ok" || sha256Bytes(doneState.raw) !== journal.postStateSha256 || doneLifecycle === null || doneLifecycle.sha256 !== journal.postLifecycleSha256 || doneArchive === null || doneArchive.sha256 !== journal.source.sha256 || physicalRebindFile(dir, journal.source.path) !== null) return { ok: false, code: "PS-RESULT-CASE-MIGRATION-RECOVERY" };
  return { ok: true };
}

function parseCaseMigrationPlan(argv) { return argv.length === 4 && argv[0] === "--result-path" && argv[2] === "--archive-path" && !isBlank(argv[1]) && !isBlank(argv[3]) ? { resultPath: argv[1], archivePath: argv[3] } : null; }

function parseCaseMigrationApply(argv) { if (argv.length !== 17 || argv[0] !== "--feature-id" || isBlank(argv[1]) || argv[2] !== "--result-path" || isBlank(argv[3]) || argv[4] !== "--archive-path" || isBlank(argv[5]) || argv[6] !== "--expected-revision" || !parseExpectedRevision(argv[7]).ok || argv[8] !== "--expected-state-sha256" || !SHA256_RE.test(argv[9]) || argv[10] !== "--expected-post-state-sha256" || !SHA256_RE.test(argv[11]) || argv[12] !== "--updated-at" || !canonicalIso(argv[13]) || argv[14] !== "--plan-sha256" || !SHA256_RE.test(argv[15]) || argv[16] !== "--activate") return null; return { featureId: argv[1], resultPath: argv[3], archivePath: argv[5], expectedRevision: Number(argv[7]), expectedStateSha256: argv[9], expectedPostStateSha256: argv[11], updatedAt: argv[13], planSha256: argv[15] }; }

function isCaseMigrationPostimage(dir, current, apply) {
  if (current.status !== "ok" || sha256Bytes(current.raw) !== apply.expectedPostStateSha256) return false;
  const state = current.state; const target = physicalRebindFile(dir, apply.resultPath); const archive = physicalRebindFile(dir, apply.archivePath);
  if (state.activeFeature?.id !== apply.featureId || state.updatedAt !== apply.updatedAt || state.continuity?.revision !== apply.expectedRevision + 1 || state.continuity?.authority?.result?.path !== apply.resultPath || target === null || archive === null || target.sha256 !== state.continuity.authority.result.sha256 || physicalRebindFile(dir, `${dirname(apply.resultPath)}/result.md`) !== null && physicalRebindFile(dir, `${dirname(apply.resultPath)}/Result.md`) !== null) return false;
  const manifest = physicalRebindFile(dir, `${dirname(apply.resultPath)}/lifecycle.json`); if (manifest === null) return false;
  try { const value = JSON.parse(manifest.bytes.toString("utf8")); const results = value.artifacts?.filter((entry) => entry?.class === "result") ?? []; return results.filter((entry) => entry.path === apply.resultPath && entry.authority === true && entry.sha256 === target.sha256 && entry.retention === "active").length === 1 && results.filter((entry) => entry.path === apply.archivePath && entry.authority === false && entry.sha256 === archive.sha256 && entry.retention === "archive").length === 1; } catch { return false; }
}

export function runResultCaseMigrationCommand(sub, rest, deps) {
  if (sub === "continuity-result-case-migration-plan") { const request = parseCaseMigrationPlan(rest); if (request === null) { console.error("Error: Result case migration plan requires exact --result-path and --archive-path."); return 2; } const plan = buildResultCaseMigrationPlan(deps.dir, readStateRaw(deps.dir), request.resultPath, request.archivePath, deps.now()); if (!plan.ok) { console.error(`Error: Result case migration plan refused (${plan.code}); zero mutation.`); return 2; } const writer = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)); console.log(JSON.stringify({ ...plan.payload, planSha256: plan.planSha256, applyAction: { executable: process.execPath, argv: [writer, "continuity-result-case-migration-apply", "--feature-id", plan.payload.featureId, "--result-path", request.resultPath, "--archive-path", request.archivePath, "--expected-revision", String(plan.payload.preimage.revision), "--expected-state-sha256", plan.payload.preimage.stateSha256, "--expected-post-state-sha256", plan.payload.postimage.stateSha256, "--updated-at", plan.payload.postimage.updatedAt, "--plan-sha256", plan.planSha256, "--activate"], mutation: true, requiresConfirmation: true, executionBoundary: "host-authorized-wsl", expected: { schema: RESULT_CASE_MIGRATION_APPLY_SCHEMA, statuses: ["applied", "replayed"] } } }, null, 2)); return 0; }
  const apply = parseCaseMigrationApply(rest); if (apply === null) { console.error("Error: Result case migration apply requires the complete returned action and --activate confirmation."); return 2; }
  const lock = acquireContinuityLock(deps.dir, RESULT_CASE_MIGRATION_LOCK_TOKEN, deps); if (!lock.ok) { console.error(`Error: Result case migration refused (${lock.code}); zero mutation.`); return 2; }
  try { const current = readStateRaw(deps.dir); if (isCaseMigrationPostimage(deps.dir, current, apply)) { console.log(JSON.stringify({ schema: RESULT_CASE_MIGRATION_APPLY_SCHEMA, status: "replayed", featureId: apply.featureId, revision: current.state.continuity.revision, stateSha256: apply.expectedPostStateSha256, result: current.state.continuity.authority.result, archive: apply.archivePath, mutated: false })); return 0; } const freshPlan = buildResultCaseMigrationPlan(deps.dir, current, apply.resultPath, apply.archivePath, apply.updatedAt); const journal = loadCaseMigrationJournal(deps.dir, deps); if (!journal.ok) { console.error(`Error: Result case migration journal refused (${journal.code}); zero mutation.`); return 2; } let plan = null; if (journal.journal === null) { plan = freshPlan; if (!plan.ok || sha256Bytes(current.raw) !== apply.expectedStateSha256 || plan.planSha256 !== apply.planSha256 || plan.payload.featureId !== apply.featureId || plan.payload.preimage.revision !== apply.expectedRevision || plan.payload.postimage.stateSha256 !== apply.expectedPostStateSha256) { console.error("Error: Result case migration apply inputs are stale or conflicting; zero mutation."); return 2; } if (!publishCaseMigrationJournal(deps.dir, plan, deps)) { console.error("Error: Result case migration journal prepare failed; zero mutation."); return 2; } } else if (journal.journal.planSha256 !== apply.planSha256 || journal.journal.stateSha256 !== apply.expectedStateSha256 || journal.journal.postStateSha256 !== apply.expectedPostStateSha256 || journal.journal.target.path !== apply.resultPath || journal.journal.archive !== apply.archivePath) { console.error("Error: Result case migration journal conflicts; zero new mutation."); return 2; }
    const active = journal.journal ?? loadCaseMigrationJournal(deps.dir, deps).journal; const recovered = recoverCaseMigration(deps.dir, active, lock, deps); if (!recovered.ok) { console.error(`Error: Result case migration recovery unresolved (${recovered.code}); mutation disposition is not success.`); return 2; } if (!retireCaseMigrationJournal(journal.paths)) { console.error("Error: Result case migration committed but journal retirement is unresolved."); return 2; } const state = readStateRaw(deps.dir); console.log(JSON.stringify({ schema: RESULT_CASE_MIGRATION_APPLY_SCHEMA, status: plan === null ? "replayed" : "applied", featureId: apply.featureId, revision: state.state.continuity.revision, stateSha256: apply.expectedPostStateSha256, result: state.state.continuity.authority.result, archive: apply.archivePath, mutated: plan !== null })); return 0;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

export const AUTHORITY_REVISION_REQUEST_INPUT_SCHEMA = "pipeline.continuity-authority-revision-request.v1";

// ---- Elephant-owned first Result-authority bootstrap (AC-047-143--148) ----

export function resultBootstrapManifestPath(dir, prdPath, featureId = null) {
  const prdManifest = `${dirname(prdPath).split(sep).join("/")}/lifecycle.json`;
  if (typeof dir !== "string" || typeof featureId !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(featureId)) return prdManifest;
  const packageManifest = `specs/${featureId}/lifecycle.json`;
  if (packageManifest === prdManifest) return prdManifest;
  try { lstatSync(resolve(dir, prdManifest)); return prdManifest; }
  catch (error) { if (error?.code !== "ENOENT") return prdManifest; }
  try { return lstatSync(resolve(dir, packageManifest)).isFile() ? packageManifest : prdManifest; }
  catch { return prdManifest; }
}

export function resultBootstrapPath(dir, prdPath, featureId = null) {
  if (typeof prdPath !== "string" || !/^specs\/[A-Za-z0-9._:-]+\/prd_[A-Za-z0-9._:-]+\.md$/u.test(prdPath)) return null;
  const prdDir = dirname(prdPath).split(sep).join("/");
  const prdResult = `${prdDir}/result.md`;
  if (typeof dir === "string" && typeof featureId === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(featureId) && prdDir !== `specs/${featureId}`) {
    const manifestPath = resultBootstrapManifestPath(dir, prdPath, featureId);
    if (manifestPath === `specs/${featureId}/lifecycle.json`) {
      const manifestFile = physicalRebindFile(dir, manifestPath);
      if (manifestFile !== null) {
        try {
          const value = JSON.parse(manifestFile.bytes.toString("utf8"));
          const hasPrd = Array.isArray(value?.artifacts) && value.artifacts.some((entry) => entry?.class === "prd" && entry?.authority === true && entry?.path === prdPath);
          const packageResult = `specs/${featureId}/result.md`;
          const hasResult = Array.isArray(value?.artifacts) && value.artifacts.some((entry) => entry?.class === "result" && entry?.path === packageResult);
          if (hasPrd && hasResult) return packageResult;
        } catch { /* fall back to PRD directory */ }
      }
    }
  }
  return prdResult;
}

// Late binding: a draft package (`sealed: false`) binds no PRD/Spec digest. The PO rebind, decision and acknowledge routes compare and
// rewrite bound digests, so they refuse a draft; the refusal keeps its code and adds the typed exits (prepare-seal, reopen-design).
export function isDraftAuthority(continuity) {
  return readAuthoritySeal(continuity?.authority).status === "draft";
}
