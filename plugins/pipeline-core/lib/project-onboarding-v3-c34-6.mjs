// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-c34-6" (layer 5), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { stagingDesignAuthoringMarkers, stagingDesignNeedsAuthoring } from "./design-authoring.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { appServerNextAction } from "./codex-onboarding-app-server.mjs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { classifyOnboardingContinuity, explainContinuityUnavailable, INTAKE_CONSENT_APPLY_SCHEMA, observeBootstrapBindAcknowledgement, planOnboardingIntakeSpecMarker, observeOnboardingBootstrapAcknowledgementSignature, readOnboardingIntakeCheckpoint, observeOnboardingEnrollmentHistory } from "./onboarding-continuity.mjs";
import { initialAnswersReceipt, unresolvedAuthorIdentityKeys, withAuthorPrefill } from "./project-onboarding-v3-author-identity.mjs";
import { inspectConfirmedIntakeLanguageProjection } from "./onboarding-later-language.mjs";
import { inspectRunnerProfileMigrationV3 } from "./runner-profile-migration-v3.mjs";
import { loadManifest } from "./manifest.mjs";
import { applyInstall as applyPrePushHookInstallOnboarding } from "./pre-push-hook-install-core.mjs";
import { applyInstall as applyPreCommitHookInstallOnboarding } from "./pre-commit-hook-install-core.mjs";
import { applyInstall as applyCommitMsgHookInstallOnboarding } from "./commit-msg-hook-install-core.mjs";
import { readHumanApprovalMode } from "./critical-human-proof-policy.mjs";
import { recordGovernanceEnrollmentAfterOnboarding, readGovernanceEnrollmentRetirement, prepareGovernanceEnrollmentBeforeIntake, governanceEnrollmentRecoveryAction, observeGovernanceScope } from "./governance-scope.mjs";
import { ONBOARDING_SCRIPT, commandAction, deps, diagnostic, directoryIdentity, fileIdentity, lifecycleDiagnostic, safePath, safeRoot, sha256 } from "./project-onboarding-v3-core.mjs";
import { AUTHENTICATED, HOST_REPOSITORY_INIT_SCRIPT, INTAKE_COORDINATOR_STATUSES, PLAN_SCHEMA, PO_AUTHORITY_REBIND_WRITER, SHA256_RE, observePoAuthorityDecision, observePoAuthorityRebind, physicalTreeSnapshot, requireRunner, rootEntries } from "./project-onboarding-v3-c34-1.mjs";
import { READY_ONLY_RESULT_FIELD_BUILDERS, greenfieldScaffoldDecision, isHostControlLayout, runnerPermissionsReadback } from "./project-onboarding-v3-c34-2.mjs";
import { continuityRepairPlanAction, emptyAppServer, emptyContinuity, gitCapability, legacyStateEmptyLeftoverWarning, lifecycleResult, partialCleanupRecoveryResult, pushReadyWarning } from "./project-onboarding-v3-c34-3.mjs";
import { readProjectAuthority } from "./project-authority-read.mjs";
import { PO_AUTHORITY_REBIND_UNAVAILABLE_DIAGNOSTICS, bootstrapBindPlanAction, collectGoalAction, collectPrdAcknowledgementAction, intakeCaptureAction, intakeConsentAction, intakeDesignQuestionsAction, intakeGeneratePlanAction, observeReadyAppServer, planLifecycleInspectAction } from "./project-onboarding-v3-c34-4.mjs";
import { collectAuthorIdentityAction, collectProjectAttributesGapAction, collectProjectIgnoreGapAction, designToImplementationHandoverAction, ensurePreimage, ensureTargetParents, hostManagedFirstAnswersAction, missingProjectAttributeLines, missingProjectIgnorePatterns, readProjectAttributesText, readProjectIgnoreText, remoteAdoptionDiagnostic, rollback } from "./project-onboarding-v3-c34-5.mjs";

function readyLifecycleResult({ root, runner, intent, repository, runtime, continuity = emptyContinuity() }, fs) {
  requireRunner(runner, "readyLifecycleResult");
  // The fresh protected-mount transition is not a ready-state claim.  Its
  // confirmed host repository initializer must be plannable even when the
  // current workspace sandbox cannot reach the host App-Server control
  // socket.  App-Server health remains mandatory after host initialization,
  // before any bootstrap/session/dispatch result may become ready.
  if (runtime.status === "plugin-managed-unattested" && continuity.status === "valid") {
    return lifecycleResult({
      status: "host-repository-init-required",
      root,
      runner,
      intent,
      repository,
      runtime,
      continuity,
      appServer: emptyAppServer(),
      nextAction: commandAction(
        [HOST_REPOSITORY_INIT_SCRIPT, "plan", "--root", root],
        false,
        false,
        "pipeline.codex-host-repository-init-plan.v1",
        ["ready", "not-applicable"],
      ),
      diagnostics: [lifecycleDiagnostic(
        "$.runtime",
        "plugin_managed_runtime_unattested",
        "the reserved Codex runtime mount is not yet bound to a durable host initialization receipt",
        "review the exact host repository initialization plan",
      )],
    });
  }
  // Cleanup descriptors are meaningful only after local Git and valid
  // continuity authority both exist. A fresh/host-managed bootstrap must first
  // complete its typed repository initialization; probing the protected host
  // control mount here would turn that legitimate transition into a false
  // cleanup-observation failure.
  const residueObservation = { warnings: [] };
  if (repository.mode === "local" && continuity.status === "valid") {
    const cleanupRecovery = partialCleanupRecoveryResult({
      root,
      runner,
      intent,
      repository,
      runtime,
      deps: fs,
      strict: true,
      observation: residueObservation,
    });
    if (cleanupRecovery !== null) return cleanupRecovery;
    // Critic finding F1, 2026-08-19 (dispatch W4-CRITIC-2C): a null return
    // here can mean a recovery kind that MUTATED portable State (three of
    // the six typed kinds release a binding) just committed successfully --
    // the `continuity` this function was called with is the preimage, not
    // the postimage. Re-observe it fresh before anything below reads it,
    // exactly like afterRuntimeLifecycleResult's own first observation
    // (line ~2464) already does; a stale digest silently returned as
    // "ready" is worse than the extra read.
    try {
      continuity = (fs.classifyOnboardingContinuity ?? classifyOnboardingContinuity)({
        rootDir: root,
        repositoryCapability: repository.mode,
        spawn: fs.spawnSync,
      });
    } catch {
      continuity = emptyContinuity();
    }
  }
  // Runtime projection and App-Server health are distinct authorities. A
  // plugin-managed projection still requires the same single, read-only
  // App-Server observation as a project-local projection before bootstrap,
  // session, or dispatch may report ready.
  const appServer = observeReadyAppServer(intent, runner, fs);
  if (appServer.required === true && appServer.status !== "running") {
    const status = appServer.status === "execution-denied"
      ? "app-server-execution-denied"
      : appServer.status === "not-running"
        ? "app-server-not-running"
        : "app-server-unavailable";
    const diagnostic = status === "app-server-execution-denied"
      ? lifecycleDiagnostic(
        "$.appServer",
        "app_server_execution_denied",
        "the required read-only App-Server health observation was denied by the execution boundary",
        "observe App-Server health through the host-authorized local read-only boundary",
      )
      : status === "app-server-not-running"
        ? lifecycleDiagnostic(
          "$.appServer",
          "app_server_not_running",
          "the required local App-Server daemon is not running",
          "review and explicitly confirm the bounded recovery action",
        )
        : lifecycleDiagnostic(
          "$.appServer",
          "app_server_unavailable",
          "the required local App-Server health could not be established",
          "use only the returned bounded doctor or recovery action when one is available",
        );
    return lifecycleResult({
      status,
      root,
      runner,
      intent,
      repository,
      runtime,
      continuity,
      appServer,
      nextAction: appServerNextAction(appServer),
      diagnostics: [diagnostic],
    });
  }
  if (continuity.status === "absent-pristine") {
    // Wave 4 onboarding coordinator, step 6 (design SSa.4/SSe;
    // NVA-W5-COORD-STEP6-1). `applyOnboardingKickoff`'s own precondition is
    // exactly this continuity status (KICKOFF-NOT-PRISTINE,
    // onboarding-continuity.mjs), and it transitions continuity to "valid"
    // the moment it writes the provisional state -- so a repository already
    // mid-kickoff under the OLD model (kickoff-apply already ran,
    // kickoff-promote has not) structurally never reaches this branch at
    // all; it already carries `continuity.status === "valid"` and is routed
    // by the branches below, completely untouched by anything here. SSe's
    // "keep the old track alive and unchanged for mid-kickoff repos" is
    // therefore already true by construction -- this branch only ever sees
    // a repository the old kickoff machinery never started for, so it is
    // routed into the new intake-*/bootstrap-bind-* coordinator instead of
    // the old `kickoff-required` status, based on the private intake
    // checkpoint's own transactionState (private, checkpoint-internal;
    // never itself exposed as the public v4Inspection status -- SSa.4's
    // table).
    const checkpoint = (fs.readOnboardingIntakeCheckpoint ?? readOnboardingIntakeCheckpoint)({
      rootDir: root,
      repositoryCapability: repository.mode,
      spawn: fs.spawnSync,
    });
    const consentMissing = checkpoint.status === "absent" || checkpoint.value.consent === null;
    const transactionState = checkpoint.status === "present" ? checkpoint.value.transactionState : null;
    if (!consentMissing) {
      const languageProjection = inspectConfirmedIntakeLanguageProjection({
        rootDir: root, repositoryCapability: repository.mode, deps: fs,
      });
      if (["required", "pending", "invalid"].includes(languageProjection.status)) {
        const recoverable = languageProjection.status !== "invalid";
        return lifecycleResult({
          status: "intake-required",
          root, runner, intent, repository, runtime, continuity, appServer,
          nextAction: recoverable ? commandAction(
            [ONBOARDING_SCRIPT, "intake-consent-apply", "--root", root, "--granted",
              "--language", languageProjection.language, "--activate", "--runner", runner],
            true, false, INTAKE_CONSENT_APPLY_SCHEMA, ["applied"],
          ) : null,
          diagnostics: [lifecycleDiagnostic(
            "$.continuity", "intake_language_projection_required",
            recoverable
              ? "later confirmed intake language has not reached all source, machine and audit targets"
              : "later intake language projection has invalid or drifting evidence",
            recoverable
              ? "replay the already recorded consent through the exact returned recovery action"
              : "inspect the private language projection marker and target bytes before any further onboarding mutation",
          )],
        });
      }
    }
    if (consentMissing) {
      const firstAnswers = initialAnswersReceipt(root, fs, repository.mode);
      if (repository.mode === "host-managed" && firstAnswers === null) {
        return lifecycleResult({
          status: "intake-required",
          root, runner, intent, repository, runtime, continuity, appServer,
          nextAction: hostManagedFirstAnswersAction(root, runner, repository, fs),
          diagnostics: [lifecycleDiagnostic(
            "$.continuity", "initial_answers_required",
            "host-managed repository has no private first-answer receipt",
            "collect and apply the bundled identity, approval and language answers before separate intake consent",
          )],
        });
      }
      const missingAuthorIdentity = unresolvedAuthorIdentityKeys(root, repository.mode !== "local", fs);
      return lifecycleResult({
        status: "intake-required",
        root, runner, intent, repository, runtime, continuity, appServer,
        nextAction: withAuthorPrefill(intakeConsentAction(root, runner, checkpoint, missingAuthorIdentity, firstAnswers?.language ?? null), root, fs),
        diagnostics: [lifecycleDiagnostic(
          "$.continuity",
          "intake_required",
          checkpoint.status === "absent"
            ? "no private intake checkpoint exists yet"
            : "an intake checkpoint exists but consent has not been recorded",
          "collect consent (and any still-missing git author/language/profile values), then review the read-only intake-consent-apply action",
        )],
      });
    }
    if (transactionState === "collecting") {
      return lifecycleResult({
        status: "intake-required",
        root, runner, intent, repository, runtime, continuity, appServer,
        nextAction: intakeCaptureAction(root, runner),
        diagnostics: [lifecycleDiagnostic(
          "$.continuity",
          "intake_required",
          "consent is recorded but no material input has been captured yet",
          "capture the PO's next message of project material via the read-only intake-capture-apply action",
        )],
      });
    }
    if (transactionState === "design-questions-pending") {
      return lifecycleResult({
        status: "intake-design-questions-required",
        root, runner, intent, repository, runtime, continuity, appServer,
        nextAction: intakeDesignQuestionsAction(root, runner),
        diagnostics: [lifecycleDiagnostic(
          "$.continuity",
          "intake_design_questions_required",
          "material input is captured but the bundled design-question round has not been answered",
          "ask the PO the one bundled design-question round, then review the read-only intake-design-questions-apply action",
        )],
      });
    }
    if (transactionState === "ready-to-generate") {
      return lifecycleResult({
        status: "intake-design-questions-required",
        root, runner, intent, repository, runtime, continuity, appServer,
        nextAction: intakeGeneratePlanAction(root, runner, intent),
        diagnostics: [lifecycleDiagnostic(
          "$.continuity",
          "intake_design_questions_required",
          "the design-question round is answered; staging generation has not run yet",
          "if an answer is wrong, run intake-design-questions-replace before reviewing and applying the read-only intake-generate-plan action",
        )],
      });
    }
    if (transactionState === "generated") {
      // NVA-D-ACKASK: read-only observation of whether the PO's own
      // acknowledgement marker is present on the staging PRD yet -- decides
      // whether nextAction may safely name bootstrap-bind-plan (it would
      // refuse) or must ask the PO instead. Any failure here (a drifted
      // state resolveBootstrapBindInputs()/observeBootstrapBindAcknowledgement()
      // was never designed to see at this checkpoint stage) falls back to
      // today's unchanged behaviour rather than crashing a read-only inspect.
      let acknowledgement = null;
      try {
        acknowledgement = (fs.observeBootstrapBindAcknowledgement ?? observeBootstrapBindAcknowledgement)({
          rootDir: root, repositoryCapability: repository.mode, spawn: fs.spawnSync,
        });
      } catch {
        acknowledgement = null;
      }
      // The acknowledgement is the shared human-approval gate for the exact
      // PRD/Spec pair that enters implementation.  A generated draft is not
      // exempt: it may be expanded before promotion, and an exemption here
      // previously re-opened the unauthenticated `approve-plan --by` path.
      // Epic/feature approval belongs to the later complete v2 package. The
      // generated staging draft is not a separate PO decision; bind it as an
      // unapproved design submission and keep implementation closed until the
      // final package proof is verified by pipeline-state.mjs.
      let humanApprovalMode = "signature";
      try {
        const approval = (fs.readHumanApprovalMode ?? readHumanApprovalMode)(root, { spawn: fs.spawnSync });
        humanApprovalMode = approval?.mode === "chat" ? "chat" : "signature";
      } catch {
        humanApprovalMode = "signature";
      }
      const checkpointProfile = checkpoint.value?.values?.profile ?? null;
      const finalPackageProfile = new Set(["epic", "feature"]).has(checkpointProfile)
        || (checkpointProfile === "mini" && humanApprovalMode === "signature");
      if (acknowledgement === null) {
        return lifecycleResult({ status: "bootstrap-binding-required", root, runner, intent,
          repository, runtime, continuity, appServer, nextAction: null,
          diagnostics: [lifecycleDiagnostic("$.continuity", "intake_design_observation_unavailable",
            "the generated design could not be inspected before binding",
            "repair the generated PRD and Spec observation, then inspect again")],
        });
      }
      const needsAcknowledgement = !finalPackageProfile && acknowledgement !== null
        && acknowledgement.acknowledged === false;
      // The generated Spec marker is a technical hash binding, not a PO
      // decision. Check it independently of the profile-scoped early
      // acknowledgement so final-package profiles receive the same exact
      // mechanical repair before bootstrap-bind-plan can report plain text.
      if ((finalPackageProfile && acknowledgement.acknowledged === false) || needsAcknowledgement) {
        let markerPlan;
        try {
          markerPlan = (fs.planOnboardingIntakeSpecMarker ?? planOnboardingIntakeSpecMarker)({
            rootDir: root, repositoryCapability: repository.mode, spawn: fs.spawnSync,
            runner, intent,
          });
          const action = markerPlan?.nextAction;
          const actionExpected = action?.expected;
          const actionArgv = action?.argv;
          const actionIsBoundMechanicalRepair = markerPlan?.status === "repair-required"
            && SHA256_RE.test(markerPlan.planSha256 ?? "")
            && action?.kind === "command"
            && action.executable === process.execPath
            && action.mutation === true
            && action.requiresConfirmation === false
            && action.executionBoundary === "local-process"
            && action.invocation === "agent-tool-call"
            && Array.isArray(actionArgv)
            && actionArgv.every((part) => typeof part === "string")
            && actionArgv[0] === join(fileURLToPath(new URL("..", import.meta.url)), "scripts", "project-onboarding-v3.mjs")
            && actionArgv[1] === "intake-spec-marker-apply"
            && actionArgv.includes(root)
            && actionArgv.includes(markerPlan.planSha256)
            && actionArgv.includes("--activate")
            && actionExpected?.schema === "pipeline.onboarding-intake-spec-marker-apply.v1"
            && Array.isArray(actionExpected.statuses)
            && actionExpected.statuses.length === 2
            && actionExpected.statuses[0] === "applied"
            && actionExpected.statuses[1] === "already-current";
          if (!markerPlan || !["repair-required", "already-current"].includes(markerPlan.status)
            || (markerPlan.status === "repair-required" && !actionIsBoundMechanicalRepair)
            || (markerPlan.status === "already-current" && markerPlan.nextAction !== null)) {
            throw new Error("invalid marker observation");
          }
        } catch {
          return lifecycleResult({status: "bootstrap-binding-required", root, runner, intent,
            repository, runtime, continuity, appServer, nextAction: null,
            diagnostics: [lifecycleDiagnostic("$.continuity", "intake_spec_marker_observation_unavailable",
              "the staging PRD/Spec marker could not be verified before PO acknowledgement",
              "run the read-only intake-spec-marker-plan action to obtain the exact mechanical repair or its typed refusal")],
          });
        }
        if (markerPlan.status === "repair-required") {
          return lifecycleResult({status: "bootstrap-binding-required", root, runner, intent,
            repository, runtime, continuity, appServer, nextAction: markerPlan.nextAction,
            diagnostics: [lifecycleDiagnostic("$.continuity", "intake_spec_marker_repair_required",
              "the technical Spec marker is stale after design edits",
              "apply the returned digest-bound mechanical repair, then inspect again before requesting PO acknowledgement")],
          });
        }
      }
      let draftIncomplete;
      let draftMarkerLabels = [];
      try {
        const prdText = readFileSync(join(root, acknowledgement.prd.path), "utf8");
        const specText = readFileSync(join(root, acknowledgement.spec.path), "utf8");
        draftIncomplete = stagingDesignNeedsAuthoring(prdText, specText);
        draftMarkerLabels = stagingDesignAuthoringMarkers(prdText, specText);
      } catch {
        return lifecycleResult({ status: "bootstrap-binding-required", root, runner, intent,
          repository, runtime, continuity, appServer, nextAction: null,
          diagnostics: [lifecycleDiagnostic("$.continuity", "intake_design_observation_unavailable",
            "the generated design could not be inspected before binding",
            "repair the generated PRD and Spec observation, then inspect again")],
        });
      }
      if (draftIncomplete) {
        return lifecycleResult({ status: "bootstrap-binding-required", root, runner, intent,
          repository, runtime, continuity, appServer,
          nextAction: { kind: "design-authoring-required", mutation: false, requiresConfirmation: false,
            prdPath: acknowledgement.prd.path, specPath: acknowledgement.spec.path,
            guidance: "Author and review the generated PRD and Spec, then inspect again before bootstrap binding." },
          diagnostics: [lifecycleDiagnostic("$.continuity", "intake_design_authoring_required",
            // C32 F10: name what is still present, so nobody searches the plugin source for the marker that keeps the bind blocked.
            `the generated PRD and Spec still contain draft framing${draftMarkerLabels.length === 0 ? "" : ` (${draftMarkerLabels.join("; ")})`}`,
            "author both documents before bootstrap-bind-plan")],
        });
      }
      let signatureObservation = null;
      let signatureMode = false;
      if (needsAcknowledgement) {
        try {
          const approval = (fs.readHumanApprovalMode ?? readHumanApprovalMode)(root, { spawn: fs.spawnSync });
          signatureMode = approval.mode === "signature";
          if (signatureMode) {
            signatureObservation = (fs.observeOnboardingBootstrapAcknowledgementSignature ?? observeOnboardingBootstrapAcknowledgementSignature)({
              rootDir: root, repositoryCapability: repository.mode, spawn: fs.spawnSync, deps: fs,
            });
          }
        } catch {
          // A missing/unreadable posture must not silently weaken the default
          // signature boundary.
          signatureMode = true;
        }
      }
      return lifecycleResult({
        status: "bootstrap-binding-required",
        root, runner, intent, repository, runtime, continuity, appServer,
        nextAction: needsAcknowledgement
          ? collectPrdAcknowledgementAction(root, runner, intent, acknowledgement.prd, acknowledgement.spec, signatureObservation, signatureMode, fs.spawnSync, checkpointProfile)
          : bootstrapBindPlanAction(root, runner, intent),
        diagnostics: [lifecycleDiagnostic(
          "$.continuity",
          "bootstrap_binding_required",
          needsAcknowledgement
            ? "staging PRD/spec/design-input are generated but the PO has not yet acknowledged the staging PRD"
            : "staging PRD/spec/design-input are generated but not yet bound as authority",
          needsAcknowledgement
            ? (signatureMode
              ? "ask the PO to review the staging PRD and specification, then follow the exact detached-signature acknowledgement action; do not edit an acknowledgement marker manually"
              : "ask the PO to review the staging PRD and specification, then have them run the exact attended-terminal acknowledgement action; do not edit an acknowledgement marker manually")
            : "review the read-only bootstrap-bind-plan action, then apply it",
        )],
      });
    }
    // transactionState "bound" (or any other value SSa.4's table does not
    // name) would mean the checkpoint has already moved past this
    // coordinator's own scope while continuity itself somehow still reads
    // absent-pristine -- a drifted state this design does not describe
    // (SSa.4's table ends at "generated"; "bound" is supposed to coincide
    // with continuity becoming "valid", which is a completely different
    // branch, never this one). Falling back to the pre-existing
    // `kickoff-required` behaviour keeps this an unreachable-in-practice
    // safety net rather than a guess at a new, undesigned status.
    return lifecycleResult({
      status: "kickoff-required",
      root,
      runner,
      intent,
      repository,
      runtime,
      continuity,
      appServer,
      nextAction: collectGoalAction(),
      diagnostics: [lifecycleDiagnostic(
        "$.continuity",
        "continuity_absent_pristine",
        "no sanctioned initial continuity exists",
        "collect and validate the project goal, then review the read-only kickoff plan",
      )],
    });
  }
  if (continuity.status === "damaged") {
    return lifecycleResult({
      status: "continuity-damaged",
      root,
      runner,
      intent,
      repository,
      runtime,
      continuity,
      appServer,
      nextAction: continuityRepairPlanAction(root, runner, intent),
      diagnostics: [lifecycleDiagnostic(
        "$.continuity",
        "continuity_damaged",
        "existing continuity artifacts are inconsistent or invalid",
        "review the bounded continuity repair plan; pristine kickoff is not permitted",
      )],
    });
  }
  if (continuity.status !== "valid") {
    // AC-115 / C19-G3: a bound PRD, Spec or design input that no longer matches its digest
    // is lifted by a typed command, so it is never worded as a dead end. The cause is read
    // beside `continuity` (its pinned shape is untouched); every other cause keeps the
    // wording below exactly.
    let driftCode = null;
    try {
      driftCode = (fs.explainContinuityUnavailable ?? explainContinuityUnavailable)({
        rootDir: root,
        repositoryCapability: repository.mode,
        spawn: fs.spawnSync,
      });
    } catch { driftCode = null; }
    if (driftCode !== null) {
      const restoreScript = fileURLToPath(new URL("../scripts/authority-restore.mjs", import.meta.url));
      return lifecycleResult({
        status: "continuity-observation-unavailable",
        root,
        runner,
        intent,
        repository,
        runtime,
        continuity: { ...continuity, status: "unavailable" },
        appServer,
        diagnostics: [lifecycleDiagnostic(
          "$.continuity",
          "continuity_bound_document_drift",
          `${driftCode}: a bound PRD, Spec or design input no longer matches its recorded digest; this state is not terminal`,
          "two typed commands lift it: re-submit the plan with `submit-plan --by <name> --profile <epic|feature|mini>` "
          + "(it rebinds the edited documents), or return the approved bytes with "
          + `\`node ${restoreScript} restore --root ${root}\`. Do not stop here.`,
        )],
      });
    }
    return lifecycleResult({
      status: "continuity-observation-unavailable",
      root,
      runner,
      intent,
      repository,
      runtime,
      continuity: { ...continuity, status: "unavailable" },
      appServer,
      // The guidance no longer asserts read access as the cause. This branch is a
      // catch-all -- every classification that is neither `valid`, `damaged`, nor
      // `absent-pristine` lands here -- and naming ONE cause for all of them sent
      // the 2026-08-09 session looking for a read-permission problem that did not
      // exist while its actual state was a digest disagreement. Saying what is and
      // is not established costs nothing and stops the wrong hunt.
      diagnostics: [lifecycleDiagnostic(
        "$.continuity",
        "continuity_observation_unavailable",
        "continuity authority could not be established as valid",
        "no cause is established here: the observation may be unreadable, or readable and disagreeing with its recorded digests. "
        + "Inspect the state and the artifacts it binds read-only before changing either.",
      )],
    });
  }
  const poAuthorityRebind = observePoAuthorityRebind(root, fs, runner);
  if (poAuthorityRebind.status === "required") {
    return lifecycleResult({
      status: "partial",
      root,
      runner,
      intent,
      repository,
      runtime,
      continuity,
      appServer,
      nextAction: poAuthorityRebind.nextAction,
      diagnostics: [lifecycleDiagnostic(
        "$.authority.poGate",
        "po_authority_rebind_required",
        "the approved PRD marker and persisted PO authority bind an older neighboring specification",
        "present and apply only the returned digest-bound PO authority rebind action after explicit PO confirmation",
      )],
    });
  }
  if (poAuthorityRebind.status === "unavailable") {
    const poAuthorityDecision = observePoAuthorityDecision(root, fs, runner);
    if (poAuthorityDecision.status === "required") {
      return lifecycleResult({
        status: "partial",
        root,
        runner,
        intent,
        repository,
        runtime,
        continuity,
        appServer,
        nextAction: poAuthorityDecision.nextAction,
        diagnostics: [lifecycleDiagnostic(
          "$.authority.poGate",
          "po_authority_decision_required",
          "the current PRD and specification require an explicit neutral Human authority selection",
          "run only the returned read-only decision plan, present both candidates, then use the exact selected action after Human confirmation",
        )],
      });
    }
    if (poAuthorityDecision.status === "profile-repair-required") {
      return lifecycleResult({
        status: "partial",
        root,
        runner,
        intent,
        repository,
        runtime,
        continuity,
        appServer,
        nextAction: poAuthorityDecision.nextAction,
        diagnostics: [lifecycleDiagnostic(
          "$.authority.poGate.profile",
          "po_profile_repair_required",
          "the machine-local PO profile receipt is missing or stale",
          "apply only the returned digest-bound PO profile repair after explicit PO confirmation, then re-run inspection for the authority decision",
        )],
      });
    }
    const entry = PO_AUTHORITY_REBIND_UNAVAILABLE_DIAGNOSTICS.find((row) => row.reason === poAuthorityRebind.reason)
      ?? PO_AUTHORITY_REBIND_UNAVAILABLE_DIAGNOSTICS.find((row) => row.reason === null);
    return lifecycleResult({
      status: "partial",
      root,
      runner,
      intent,
      repository,
      runtime,
      continuity,
      appServer,
      nextAction: entry.offersPlannerRetry
        ? {
          kind: "command",
          executable: process.execPath,
          argv: [PO_AUTHORITY_REBIND_WRITER, "po-authority-rebind-plan"],
          mutation: false,
          requiresConfirmation: false,
          expected: {
            schema: "pipeline.po-authority-rebind-plan.v1",
          },
        }
        : null,
      diagnostics: [lifecycleDiagnostic(
        "$.authority.poGate",
        entry.code,
        entry.message,
        entry.repair,
      )],
    });
  }
  // Additive-only (spread AFTER the shared builder, never a change to
  // `lifecycleResult()`'s own shape): dozens of other statuses return through
  // that shared, low-level builder, and widening its signature would put a
  // new key on every one of them. `pushApprovalMode` and
  // `trustAnchorAvailability` only make sense once a repository is fully
  // "ready" -- that is the exact moment a session bootstrap inspects and
  // reports on -- so they are attached here, and only here.
  //
  // Built by iterating READY_ONLY_RESULT_FIELD_BUILDERS (declared just below
  // this function) rather than as a second literal object: that map is the
  // one place a ready-only field is ever added, and the exported
  // PROJECT_ONBOARDING_READY_ONLY_RESULT_KEYS is its Object.keys() -- the two
  // cannot drift apart because they are the same object (backlog:
  // pipeline.ready-gate-hand-maintained-shape-mirror).
  // C75 AN: a blank legacy State beside neutral authority (the AA leftover) is named, with its one repair, as a typed warning.
  // The result stays ready; an authority read that fails adds nothing (the guard and the readers report it on their own).
  let authorityRead = null;
  try { authorityRead = readProjectAuthority({ rootDir: root }); } catch { authorityRead = null; }
  const legacyLeftover = legacyStateEmptyLeftoverWarning(authorityRead);
  if (legacyLeftover !== null) pushReadyWarning(residueObservation, legacyLeftover);
  const readyOnlyFields = {};
  for (const [key, build] of Object.entries(READY_ONLY_RESULT_FIELD_BUILDERS)) {
    readyOnlyFields[key] = build(root, fs);
  }
  return {
    ...lifecycleResult({
      status: "ready",
      root,
      runner,
      intent,
      repository,
      runtime,
      continuity,
      appServer,
      nextAction: planLifecycleInspectAction(root, fs)
        ?? designToImplementationHandoverAction(root, fs),
      // RF2B: the only diagnostics a ready result may carry are the typed
      // warnings the cleanup-residue observation recorded above.
      diagnostics: residueObservation.warnings,
    }),
    ...readyOnlyFields,
  };
}

export function afterRuntimeLifecycleResult({ root, intent, repository, runtime, runner }, fs) {
  requireRunner(runner, "afterRuntimeLifecycleResult");
  let continuity;
  try {
    continuity = (fs.classifyOnboardingContinuity ?? classifyOnboardingContinuity)({
      rootDir: root,
      repositoryCapability: repository.mode,
      spawn: fs.spawnSync,
    });
  } catch {
    continuity = emptyContinuity();
  }
  return readyLifecycleResult({ root, runner, intent, repository, runtime, continuity }, fs);
}

export function applyProjectOnboardingV3(plan, { rootDir = plan?.root ?? process.cwd(), activate = false, deps: overrides = {} } = {}) {
  if (!activate) return { schema: PLAN_SCHEMA, status: "activation-required", diagnostics: [diagnostic("$.activate", "activation_required", "apply requires explicit activation", "review the plan and pass --activate")] };
  const state = plan && AUTHENTICATED.get(plan);
  if (!state || state.signature !== JSON.stringify(plan)) return { schema: PLAN_SCHEMA, status: "invalid-plan", diagnostics: [diagnostic("$", "invalid_plan", "apply accepts only an unchanged in-process onboarding plan", "run plan again") ] };
  const fs = deps(overrides); let root; const created = []; const createdDirectories = [];
  let gitIdentity = null; let gitTree = null; let gitWasExpectedAbsent = false;
  try {
    root = safeRoot(rootDir, fs);
    if (root !== state.root) throw new Error("apply root differs from authenticated onboarding plan root");
    ensurePreimage(root, state.state, fs);
    // The scaffold of an `existing-unmanaged` root rests on its contents, which
    // ensurePreimage does not look at: a source file added after planning must not
    // receive a greenfield scaffold.
    if (state.greenfieldFromWalk) {
      const current = greenfieldScaffoldDecision("existing-unmanaged", root, fs);
      if (current.status !== "planned") throw new Error(`root changed since planning (greenfield equivalence lost: ${current.reason}${current.path === null ? "" : ` at ${current.path}`})`);
    }
    for (const target of state.targets) safePath(root, target.path, fs);
    const enrollmentHistory=observeOnboardingEnrollmentHistory({rootDir:root,repositoryCapability:state.hostManaged?"host-managed":"local",spawn:fs.spawnSync});
    if(state.initializesGit&&enrollmentHistory.retained)return {schema:PLAN_SCHEMA,status:"activation-required",root,diagnostics:[diagnostic("$.enrollment","retained_enrollment_history","retained history requires explicit Git-creation recovery before portable bootstrap","inspect the public onboarding recovery action")],nextAction:governanceEnrollmentRecoveryAction({rootDir:root,runner:state.runner})};
    const git = state.hostManaged ? { ok: true } : gitCapability(fs, root); if (!git.ok) throw new Error(git.reason);
    if (state.initializesGit) {
      gitWasExpectedAbsent = true;
      const initialized = fs.spawnSync("git", ["init", "--initial-branch=main"], { cwd: root, encoding: "utf8" });
      if (!isSuccessfulSpawn(initialized)) throw new Error(`git init --initial-branch=main failed: ${String(initialized.stderr ?? initialized.error ?? "unknown error").trim()}`);
      gitIdentity = directoryIdentity(fs.lstatSync(join(root, ".git")));
      if (!gitIdentity) throw new Error("created Git control directory identity is unavailable");
      gitTree = physicalTreeSnapshot(join(root, ".git"), fs);
    }
    if(enrollmentHistory.retained&&!state.hostManaged&&observeGovernanceScope({rootDir:root}).state!=="active")prepareGovernanceEnrollmentBeforeIntake({rootDir:root,controller:fs.governanceScopeController});
    for (const target of state.targets) {
      const path = safePath(root, target.path, fs);
      if (fs.existsSync(path)) throw new Error(`target appeared during activation: ${target.path}`);
      ensureTargetParents(root, path, createdDirectories, fs);
      fs.writeFileSync(path, target.bytes, { encoding: "utf8", flag: "wx", mode: 0o600 });
      const identity = fileIdentity(fs.lstatSync(path));
      if (!identity) throw new Error(`created target identity is unavailable: ${target.path}`);
      // Digest of the bytes actually written -- see the same push in
      // applyProjectPartialAuthorityAdoption (NVA-B-ROUNDL-F4).
      created.push({ path, identity, sha256: sha256(target.bytes) });
    }
    const source = inspectRunnerProfileMigrationV3({ rootDir: root, deps: fs });
    if (source.status !== "ready" || source.sourceKind !== "v3") throw new Error("post-apply portable source validation was not ready");
    const manifest = loadManifest(root);
    if (manifest.status !== "ok") throw new Error("post-apply canonical manifest validation was not ready");
    // Explicit authenticated --activate is enrollment, not plan approval.
    // Preserve existing source/projection provenance; reverse a prior decline.
    // This runs before Git hooks are installed, inside the existing rollback boundary.
    const retiredEnrollment=readGovernanceEnrollmentRetirement({rootDir:root});
    // Portable scaffold activation never supplies a retired generation's
    // fresh consent or its later activation event on the human's behalf.
    const governanceEnrollment = retiredEnrollment!==null&&retiredEnrollment.phase!=="active"
      ? {...observeGovernanceScope({rootDir:root}),enrollmentStatus:"fresh-consent-required"}
      : recordGovernanceEnrollmentAfterOnboarding({rootDir: root, activate: true, controller: fs.governanceScopeController});
    // NVA-R9-PREPUSHHOOK (backlog: pipeline.pre-push-hook-is-offered-not-installed): the
    // git-porcelain pre-push backstop is installed-by-default here -- the same place
    // `.gitignore` is auto-seeded above -- rather than merely offered behind a separate
    // confirmation step. Placed AFTER every earlier throw point in this transaction: an
    // onboarding attempt that still rolls back above never reaches this line, so a rolled-
    // back attempt can never leave an orphaned hook behind. `applyPrePushHookInstallOnboarding`
    // (pre-push-hook-install.mjs's own `applyInstall`) already refuses -- never overwrites --
    // a hook it did not itself write (`planInstall`'s `foreign-hook-present` / hash-mismatch
    // checks), so calling it unconditionally can never touch a project-owned hook. Best-effort
    // and never fatal to onboarding: a host-managed root has no local git control this
    // installer can resolve (skipped outright, matching `unresolvedAuthorIdentityKeys()`'s own
    // host-managed short-circuit above), and any other failure (a real git binary missing, an
    // unresolvable repository root) degrades to a recorded, non-throwing status rather than
    // rolling back a transaction whose scaffold has already durably landed -- this is a
    // backstop, not a precondition for onboarding to succeed.
    const prePushHookInstall = state.hostManaged
      ? { status: "host-managed-skip" }
      : (() => {
          try { return applyPrePushHookInstallOnboarding({ rootDir: root }); }
          catch (error) { return { status: "install-error", detail: String(error?.message ?? error) }; }
        })();
    // NVA-R39-GENESISWIRE (backlog: 2026-08-29-a-node-script-defeats-every-file-protection-
    // guard.md, "Stage 2 partially landed" / "PO decision, 2026-08-29", candidate (b)): mirrors
    // `prePushHookInstall` immediately above, exactly -- install-by-default, unconditional,
    // best-effort, never a reason to roll back a scaffold that already durably landed. Safe to
    // wire in now (an earlier attempt was reverted because it broke this scaffold's own FIRST
    // commit) because `pre-commit-hook-install.mjs`'s installed hook now exempts a protected
    // path's very first appearance in git history -- exactly what onboarding's own
    // scaffold-authoring step above produces.
    const preCommitHookInstall = state.hostManaged
      ? { status: "host-managed-skip" }
      : (() => {
          try { return applyPreCommitHookInstallOnboarding({ rootDir: root }); }
          catch (error) { return { status: "install-error", detail: String(error?.message ?? error) }; }
        })();
    // The finished-message boundary complements PreToolUse: editor commits and a
    // commit spawned by an already-admitted process never expose their message to
    // the command guard. The dedicated installer owns only `commit-msg`, refuses
    // foreign hooks, and is best-effort for the same reasons as the two hook
    // installs above.
    const commitMsgHookInstall = state.hostManaged
      ? { status: "host-managed-skip" }
      : (() => {
          try { return applyCommitMsgHookInstallOnboarding({ rootDir: root }); }
          catch (error) { return { status: "install-error", detail: String(error?.message ?? error) }; }
        })();
    const gitResult = state.hostManaged ? { mode: "host-managed", initialized: false, initialBranch: null, committed: false } : { mode: "local", initialized: gitIdentity !== null, initialBranch: "main", committed: false };
    const authority = { status: "portable-seed", runtimeProjection: "missing" };
    // The transaction (Git init + scaffold writes) is unconditionally done by
    // this point -- an unresolved author identity is never a reason to roll
    // any of it back. It is a separate, additive `nextAction` alongside the
    // same "applied" status: a real ask-the-PO step, never a passive
    // diagnostic entry the caller has to notice on its own (see
    // `unresolvedAuthorIdentityKeys()`'s doc comment for the full history).
    const missingIdentity = unresolvedAuthorIdentityKeys(root, state.hostManaged, fs);
    const runnerPermissions = runnerPermissionsReadback({
      root,
      runner: state.runner,
      repository: { mode: state.hostManaged ? "host-managed" : "local" },
      fs,
    });
    // Same additive side-channel shape as `missingIdentity`'s `nextAction`
    // above, kept as its own field rather than competing for that single
    // slot: host-managed roots are out of scope (their `.git`/scaffold is
    // Codex-owned, mirroring `unresolvedAuthorIdentityKeys()`'s own
    // host-managed short-circuit), and a project that owns no `.gitignore`
    // just got the full seed written above, so this always resolves empty
    // for that case without needing to know which branch produced the file.
    const missingIgnorePatterns = state.hostManaged ? [] : missingProjectIgnorePatterns(readProjectIgnoreText(root, fs));
    const projectIgnoreGap = missingIgnorePatterns.length > 0 ? { projectIgnoreGapAction: collectProjectIgnoreGapAction(missingIgnorePatterns) } : {};
    const missingAttributeLines = state.hostManaged ? [] : missingProjectAttributeLines(readProjectAttributesText(root, fs));
    const projectAttributesGap = missingAttributeLines.length > 0 ? { projectAttributesGapAction: collectProjectAttributesGapAction(missingAttributeLines) } : {};
    if (missingIdentity.length > 0) {
      return { schema: PLAN_SCHEMA, status: "applied", root, changes: plan.changes, git: gitResult, authority, runnerPermissions, prePushHookInstall, preCommitHookInstall, commitMsgHookInstall, governanceEnrollment, nextAction: withAuthorPrefill(collectAuthorIdentityAction(missingIdentity), root, fs), diagnostics: [], ...projectIgnoreGap, ...projectAttributesGap };
    }
    return { schema: PLAN_SCHEMA, status: "applied", root, changes: plan.changes, git: gitResult, authority, runnerPermissions, prePushHookInstall, preCommitHookInstall, commitMsgHookInstall, governanceEnrollment, diagnostics: [], ...projectIgnoreGap, ...projectAttributesGap };
  } catch (error) {
    const rollbackFailures = root ? rollback(root, created, createdDirectories, gitIdentity, gitTree, gitWasExpectedAbsent, fs) : [];
    if (rollbackFailures.length) return { schema: PLAN_SCHEMA, status: "rollback-failed", root, diagnostics: [diagnostic("$.transaction", "rollback_failed", `${error.message}; rollback also failed: ${rollbackFailures[0].message}`, "repair generated paths manually before retrying")] };
    return { schema: PLAN_SCHEMA, status: "rolled-back", root, diagnostics: [diagnostic("$.transaction", "apply_failed", error.message, "repair the root and run inspect then plan again")] };
  }
}

export function remoteAdoptionTarget(rootDir, fs) {
  let root;
  try { root = safeRoot(rootDir, fs); } catch (error) {
    return { status: "unsafe", root: null, diagnostics: [remoteAdoptionDiagnostic("unsafe_root", error.message, "supply one real target directory")] };
  }
  let entries;
  try { entries = rootEntries(root, fs); } catch (error) {
    return { status: "unsafe", root, diagnostics: [remoteAdoptionDiagnostic("target_unreadable", error.message, "repair target access before planning adoption")] };
  }
  const disallowed = entries.find((entry) => entry.symlink || ![".git", ".codex", ".agents"].includes(entry.name));
  if (disallowed) {
    return { status: "target-not-fresh", root, diagnostics: [remoteAdoptionDiagnostic(
      "target_not_fresh",
      `remote adoption accepts only an empty target or reserved control mounts; found ${disallowed.name}`,
      "use a new target directory; remote adoption never merges with user content",
    )] };
  }
  for (const reserved of [".codex", ".agents"]) {
    const entry = entries.find((candidate) => candidate.name === reserved);
    if (entry && (!entry.directory || entry.symlink)) {
      return { status: "unsafe", root, diagnostics: [remoteAdoptionDiagnostic("reserved_control_unsafe", `${reserved} must be a physical directory`, "repair the reserved control mount before planning adoption")] };
    }
  }
  const git = entries.find((entry) => entry.name === ".git");
  if (git && !isHostControlLayout(root, entries, fs)) {
    return { status: "target-not-fresh", root, diagnostics: [remoteAdoptionDiagnostic("git_control_not_host_reserved", "remote adoption never mutates a normal initialized Git repository", "use an empty target or the exact empty host-reserved control layout")] };
  }
  const controlIdentities = [];
  for (const entry of entries) {
    const info = fs.lstatSync(join(root, entry.name));
    const identity = directoryIdentity(info) ?? fileIdentity(info);
    if (!identity) return { status: "unsafe", root, diagnostics: [remoteAdoptionDiagnostic("control_identity_unavailable", `the reserved ${entry.name} control path has no stable physical identity`, "repair the control mount before planning adoption")] };
    controlIdentities.push({ path: entry.name, kind: entry.directory ? "directory" : "file", identity });
  }
  return {
    status: "ready",
    root,
    entries: entries.map((entry) => entry.name),
    initializesGit: !git,
    protectedPaths: entries.filter((entry) => [".codex", ".agents"].includes(entry.name)).map((entry) => entry.name),
    controlIdentities,
    diagnostics: [],
  };
}

export function runRemoteGit(fs, root, args) {
  const result = fs.spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (!isSuccessfulSpawn(result)) {
    const reason = String(result?.stderr ?? result?.error?.message ?? "Git command failed").replace(/[\r\n]+/gu, " ").trim();
    throw new Error(reason || "Git command failed");
  }
  return String(result.stdout ?? "");
}

// Wave 4 onboarding coordinator, step 6 (design SSe; NVA-W5-COORD-STEP6-1).
// See the two usage sites below for the full rationale.
export const KICKOFF_PLAN_ADMITTED_STATUSES = new Set(["kickoff-required", ...INTAKE_COORDINATOR_STATUSES]);
