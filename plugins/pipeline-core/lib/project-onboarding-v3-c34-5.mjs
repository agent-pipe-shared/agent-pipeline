// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-c34-5" (layer 4), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { inspectArchitectureDesign, isArchitectureDesignReopenCode } from "./architecture-design.mjs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { classifyOnboardingContinuity, readOnboardingIntakeCheckpoint, readOnboardingIntakeMaterialInput } from "./onboarding-continuity.mjs";
import { AUTHOR_IDENTITY_FIELD_MAX_BYTES, gitIdentityProvenance, initialAnswersReceipt, unresolvedAuthorIdentityKeys, withAuthorPrefill } from "./project-onboarding-v3-author-identity.mjs";
import { checkVerifyContractConfigured } from "./push-gate-satisfiability-core.mjs";
import { readMachinePlane } from "./machine-plane.mjs";
import { hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { advisorExportConsentFromRecord } from "./onboarding-consent-scope.mjs";
import { ONBOARDING_SCRIPT, SCHEMA, commandAction, diagnostic, directoryIdentity, lifecycleDiagnostic, safePath, safeRoot, sameIdentity, sha256, stable } from "./project-onboarding-v3-core.mjs";
import { INTAKE_COORDINATOR_STATUSES, ONBOARDING_INIT_DRIVER, PLAN_SCHEMA, PO_AUTHORITY_REBIND_WRITER, REMOTE_REF_RE, REQUIRED_PROJECT_ATTRIBUTE_LINES, REQUIRED_PROJECT_IGNORE_PATTERNS, SESSION_CAPABILITY_DIAGNOSE_SCRIPT, machinePushApprovalPreference, persistedPoAuthority, physicalTreeSnapshot, requireRunner } from "./project-onboarding-v3-c34-1.mjs";
import { ownsPublishedOutput, sameDirectoryIdentity } from "./project-onboarding-v3-c34-2.mjs";
import { emptyRuntime, legacyInspection, lifecycleResult } from "./project-onboarding-v3-c34-3.mjs";
import { ADVISOR_EXPORT_FOLDED_GUIDANCE, FIELDS_AT_ONCE_DEFAULT_INPUTS, FIELDS_AT_ONCE_MARK, INITIAL_ADVISOR_EXPORT_CONSENT_PLACEHOLDER, INITIAL_GIT_AUTHOR_EMAIL_PLACEHOLDER, INITIAL_GIT_AUTHOR_NAME_PLACEHOLDER, INITIAL_LANGUAGE_PLACEHOLDER, INITIAL_PUSH_APPROVAL_PLACEHOLDER, INITIAL_ROUND_INTAKE_CONSENT_CLAUDE_GUIDANCE, INITIAL_ROUND_INTAKE_CONSENT_GUIDANCE, INITIAL_ROUND_INTAKE_CONSENT_MATERIAL_GUIDANCE, REMOTE_PUSH_PLANNED_GUIDANCE, TRUST_ANCHOR_DIRECTORY_PLACEHOLDER, TRUST_ANCHOR_EXISTING_KEY_PLACEHOLDER, TRUST_ANCHOR_HUMAN_NAME_PLACEHOLDER, TRUST_ANCHOR_MODE_PLACEHOLDER, collectImplementationVerifyCommandAction, intakeCaptureAction, intakeConsentAction, lifecyclePlanDigest, mergedIntakeConsentFields } from "./project-onboarding-v3-c34-4.mjs";

/**
 * Propose (never gate) the design-to-implementation handover once the plan
 * lifecycle is genuinely `approved` -- backlog:
 * 2026-08-08-no-design-to-implementation-handover-exists.md, PO decision
 * 2026-08-17, Q2 "Option A": the operator stays in control, implementation
 * work must remain possible whether or not this proposal is acted on. This
 * only ever adds a `nextAction` to an otherwise-unchanged `status: "ready"`
 * result; it never changes that status, and the separate `guard-devplan.mjs`
 * lifecycle check (unaffected by this function) is what actually keeps
 * implementation writes refused until `set-phase --phase implementation`
 * genuinely runs.
 *
 * Reuses `persistedPoAuthority`'s exact safe-read (symlink/hardlink/before-
 * after identity checks) and its own `derivePlanLifecycle` projection, the
 * same one `pipeline-state.mjs` and `nextActionSection()` use, rather than
 * re-deriving lifecycle status from scratch. `lifecycleStatus === "approved"`
 * only ever occurs when `activeFeature.phase !== "implementation"` (i.e.
 * still `"design"`, the only other valid phase) AND a current, digest-bound
 * PO approval exists -- exactly the precondition this backlog item's own Q1
 * dependency (2026-08-07-a-promoted-feature-can-never-pass-the-plan-gate.md,
 * resolved 2026-08-11) made reachable.
 *
 * Deliberately calls `persistedPoAuthority` directly rather than through the
 * `fs.observePersistedPoAuthority` override `observePoAuthorityRebind` uses:
 * that hook's single-argument shape and its `{status:"absent"}` test stub
 * both belong to the PO-rebind concern specifically. Reusing it here would
 * silently couple two unrelated observations under one override.
 */
export function designToImplementationHandoverAction(root, fs) {
  const authority = persistedPoAuthority(root, fs);
  const reopenDesignAction = () => {
    const byToken = "<recovery actor's name>";
    return {
      kind: "collect-input",
      inputs: [{ name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true }],
      mutation: false,
      requiresConfirmation: false,
      // A clone or transfer with unchanged approved bytes is repaired by rebind-approval and keeps the approval;
      // reopen-design discards it, so it is named second.
      guidance: "The current approval is stale. If this checkout is a clone or transfer of the approved project with unchanged approved bytes, first run `pipeline-state.mjs rebind-approval`: it re-binds only the device-local fields and keeps the approval. Only if it refuses: the exact reopen-design action voids the approval and is the PO's own step; collect the recovery actor from the PO and hand the applyAction to the PO for their own terminal (you may run it with --dry-run as a preview), before editing the PRD and preparing one final design-workflow approval.",
      applyAction: commandAction([PO_AUTHORITY_REBIND_WRITER, "reopen-design", "--by", byToken], true, true,
        "pipeline.project-onboarding.v4", ["ready"]),
    };
  };
  if (authority.status === "drifted" && authority.nextAction === "reopen-design") {
    // A stale approval offers the approval-keeping repair as a structured alternative next to reopen-design;
    // the invalid-architecture-evidence case below never gets it.
    const action = reopenDesignAction();
    action.alternativeAction = commandAction([PO_AUTHORITY_REBIND_WRITER, "rebind-approval"], true, false,
      "pipeline.rebind-approval.v1", ["verified"]);
    return action;
  }
  if (authority.status !== "observed" || !["approved", "implementing"].includes(authority.lifecycleStatus)) return null;
  // The approved PRD is the sole human decision. Its closed greenfield design
  // package may now be rendered deterministically before implementation; the
  // driver follows this published action and re-enters before it can offer set-phase.
  const architecture = (fs.inspectArchitectureDesign ?? inspectArchitectureDesign)(root, authority.planPath,
    fs.architectureDesignDeps ?? {});
  if (architecture.ok && architecture.status === "materialization-required") return commandAction(
    [PO_AUTHORITY_REBIND_WRITER, "materialize-architecture"],
    true,
    false,
    "pipeline.architecture-design-materialization.v1",
    ["materialized"],
  );
  if (!architecture.ok) {
    // An unreachable/foreign registered worktree is an ENVIRONMENT condition, not verified
    // content drift: never offer reopen-design (it would discard a valid approval).
    if (architecture.code === "DWP2-ENVIRONMENT-UNAVAILABLE") {
      return {
        kind: "architecture-design-required",
        prdPath: authority.planPath,
        code: "DWP2-ENVIRONMENT-UNAVAILABLE",
        guidance: "The approved design is not shown to be invalid: a registered git worktree cannot be resolved from this host (environment condition, not content drift). Do not reopen design. Run the check from the environment that owns that worktree, or remove/prune the stale registration with git, then inspect again.",
      };
    }
    if (["approved", "implementing"].includes(authority.lifecycleStatus)) {
      // AC-174: reopen-design is offered ONLY for a typed, verified content drift/invalid-content code
      // (architecture-design.mjs ARCHITECTURE_DESIGN_REOPEN_CODES). Any other invalid result -- an
      // unexpected exception, a setup/availability/lock/symlink condition -- gets the same typed
      // diagnosis shape as the environment condition above, never a design reopen.
      if (architecture.code === "ARCHITECTURE-DESIGN-EXISTING-ESTATE") {
        // G20-12: a greenfield design package whose architecture/ directory holds anything besides the fresh
        // map scaffold (typically architecture/adoption-state.json from the brownfield adoption route) cannot be
        // materialized. Name the repair the agent can run itself; never send it to adoption or reopen-design.
        return {
          kind: "architecture-design-required",
          prdPath: authority.planPath,
          code: "ARCHITECTURE-DESIGN-EXISTING-ESTATE",
          guidance: "The approved design is valid, but architecture/ holds entries besides the fresh map scaffold (architecture/map/index.md and architecture/map/inventory.json), typically architecture/adoption-state.json left by the brownfield adoption route. Do not reopen design and do not run architecture-adoption.mjs. Move every other entry out of architecture/ into scratch/ (nothing is deleted), inspect again, then run the published materialize-architecture action.",
        };
      }
      if (!isArchitectureDesignReopenCode(architecture.code)) {
        return {
          kind: "architecture-design-required",
          prdPath: authority.planPath,
          code: architecture.code ?? "ARCHITECTURE-DESIGN-INSPECTION-FAILED",
          guidance: "The approved design is not shown to have drifted: architecture inspection failed with a code that is not a verified content drift (an unexpected exception or a setup/availability condition). Do not reopen design. Resolve the diagnosed condition named by this code, then inspect again.",
        };
      }
      const action = reopenDesignAction();
      action.guidance = `The approved PRD is immutable and its architecture evidence is invalid (${architecture.code ?? "ARCHITECTURE-DESIGN-INVALID"}). The exact reopen-design action is the PO's own step: collect the recovery actor from the PO and hand the applyAction to the PO for their own terminal (you may run it with --dry-run as a preview); edit the PRD only after it is a draft and submit/present one complete package for one final approval.`;
      return action;
    }
    return {
      kind: "architecture-design-required",
      prdPath: architecture.prdPath ?? authority.planPath,
      code: architecture.code ?? "ARCHITECTURE-DESIGN-INVALID",
      guidance: architecture.code === "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED"
        ? "Complete the architecture design block in this exact PO-bound draft PRD before the one final design-workflow package approval."
        : "The handover cannot enter implementation until the current PO-bound architecture design and package readback validate; address this exact diagnostic in draft, then inspect again.",
    };
  }
  if (authority.lifecycleStatus === "implementing") return null;
  // NVA-GF-GREENFIELD-UNBORNHEAD-1: set-phase deliberately refuses a fresh
  // project's missing/UNCONFIGURED_VERIFY calibration unless the real command
  // is supplied in the SAME transaction. Publishing the historical bare
  // command in that state therefore advertised an action already known to
  // fail. Make the missing value a primary, driver-readable collect-input
  // boundary and bind its answer to one exact nested apply argv. No direct
  // calibration edit is prescribed or needed; pipeline-state.mjs owns both
  // writes atomically. A configured project retains the historical command
  // byte-for-byte below.
  const verify = checkVerifyContractConfigured(root);
  if (!verify.ok) return collectImplementationVerifyCommandAction(root);
  return commandAction(
    [PO_AUTHORITY_REBIND_WRITER, "set-phase", "--phase", "implementation"],
    true,
    true,
    SCHEMA,
    ["ready"],
  );
}

export function sourceRecoveryCategory(inspected, sourceKind, migrationPlan) {
  if (["continuity-damaged", "recovery-required"].includes(inspected.status)
    || migrationPlan?.status === "recovery-required"
    || (inspected.diagnostics ?? []).some((entry) => ["pending_transaction", "evidence_unavailable"].includes(entry.code))) return "unavailable-evidence";
  if (sourceKind === "v3" && migrationPlan?.status === "ready"
    && migrationPlan.changes?.some((entry) => entry.kind === "runtime")) {
    return "stale-generated-projection";
  }
  if (inspected.status === "ready" && migrationPlan?.status === "noop") return "current-authority";
  if (inspected.status === "migration-required") return ["v0", "v1", "v2"].includes(sourceKind)
    ? "unsupported-source-transition" : "stale-generated-projection";
  if (inspected.status === "adoption-required") return "unsupported-source-transition";
  return "invalid-authority";
}

const REPOSITORY_FAILURES = {
  "control-path-read-only": {
    status: "repository-mount-read-only",
    code: "repository_control_path_read_only",
    path: "$.repository",
    message: "the physical Git control path did not pass its reversible write probe",
    guidance: "remount or repair the repository control path before retrying",
  },
  "control-path-invalid": {
    status: "repository-control-path-invalid",
    code: "repository_control_path_invalid",
    path: "$.repository",
    message: "the repository control path is invalid or escaped its physical authority",
    guidance: "repair the Git control layout before retrying",
  },
  "git-unavailable": {
    status: "git-capability-unavailable",
    code: "git_unavailable",
    path: "$.repository.gitVersion",
    message: "Git 2.28 or newer could not be observed",
    guidance: "install or expose Git 2.28 or newer before retrying",
  },
  "root-read-only": {
    status: "project-root-read-only",
    code: "project_root_read_only",
    path: "$.root",
    message: "the project root did not pass its reversible write probe",
    guidance: "repair project-root write access before retrying",
  },
  "session-capability-unavailable": {
    status: "session-capability-unavailable",
    code: "session_capability_unavailable",
    path: "$.repository.sessionCapability",
    message: "the session cleanup descriptor probe did not complete and roll back",
    guidance: "repair the repository-private session capability before retrying",
  },
  "worktree-capability-unavailable": {
    status: "worktree-capability-unavailable",
    code: "worktree_capability_unavailable",
    path: "$.repository.worktreeCapability",
    message: "the dispatch worktree probe did not complete and roll back",
    guidance: "repair the local Git worktree capability before retrying",
  },
  unavailable: {
    status: "repository-observation-unavailable",
    code: "repository_observation_unavailable",
    path: "$.repository",
    message: "the repository capability could not be observed safely",
    guidance: "supply one physical project root and retry the observation",
  },
};

// `runner` is threaded from the caller (`v4Inspection`, already validated),
// never assumed here. This was previously a hardcoded `"codex"` literal in
// the returned result -- the same defect class as the parameter defaults
// this task removes, just spelled as an object-literal value instead of a
// default (backlog: absent-runner-flag-silently-defaults-to-codex).
export function repositoryFailureResult(rootDir, fs, intent, repository, runner) {
  requireRunner(runner, "repositoryFailureResult");
  let failure = REPOSITORY_FAILURES[repository.status] ?? null;
  if (repository.status === "local-uninitialized" && !["onboarding", "bootstrap"].includes(intent)) {
    failure = REPOSITORY_FAILURES["control-path-invalid"];
  } else if (repository.status === "host-managed"
    && (intent === "dispatch" || (intent === "session"
      && (repository.gitVersion === null || repository.sessionCapability !== "passed")))) {
    failure = {
      status: "repository-mode-unsupported",
      code: "repository_mode_unsupported",
      path: "$.repository.mode",
      message: "host-managed repository mode has not established the capability required by this intent",
      guidance: "complete the exact host repository transition before session work; dispatch still requires a local worktree capability",
    };
  } else if (!failure && !["local-valid-writable", "local-uninitialized", "host-managed"].includes(repository.status)) {
    failure = REPOSITORY_FAILURES.unavailable;
  }
  if (!failure) return null;
  let root = null;
  if (repository.status !== "unavailable") {
    try { root = safeRoot(rootDir, fs); } catch {}
  }
  const sessionCapabilityDiagnostic = repository.status === "session-capability-unavailable" && root !== null
    ? commandAction(
      [SESSION_CAPABILITY_DIAGNOSE_SCRIPT, "--repo", root],
      true,
      false,
      "pipeline.session-capability-diagnosis.v1",
      ["ready", "unavailable", "precondition-unavailable"],
    )
    : null;
  const guidance = repository.status === "control-path-read-only" && runner === "codex"
    ? `${failure.guidance}; on Codex, .git may be mounted read-only by the workspace sandbox — rerun at the host boundary with sandbox_permissions: "require_escalated"`
    : failure.guidance;
  return lifecycleResult({
    status: failure.status,
    root,
    runner: root === null ? null : runner,
    intent,
    repository,
    runtime: emptyRuntime(),
    // A failed descriptor probe is not an authority to alter private state.
    // It is, however, diagnosable through the already sanctioned redacted,
    // reversible probe. Returning that exact action prevents the
    // lifecycle guard from asking callers to repeat an inspection that can
    // never yield a recovery route by itself.
    nextAction: sessionCapabilityDiagnostic,
    diagnostics: [lifecycleDiagnostic(failure.path, failure.code, failure.message, guidance)],
  });
}

// Fresh Codex onboarding must retain project material before publishing or
// displaying its first restart. The API cannot inspect chat: this proves the
// supplied checkpoint bytes, never that an agent selected the right chat turn.
export function firstRestartIntakeBoundary(observed, fs) {
  if (observed.runner !== "codex" || !observed.root
    || !["runtime-initialization-required", "runtime-attestation-required", "projection-drift", "restart-required"].includes(observed.status)) return observed;
  const options = {rootDir: observed.root, repositoryCapability: observed.repository.mode, spawn: fs.spawnSync};
  try {
    const continuity = (fs.classifyOnboardingContinuity ?? classifyOnboardingContinuity)(options);
    if (continuity.status === "valid") return observed;
    if (continuity.status !== "absent-pristine") throw new Error("continuity is damaged or unavailable");
    const checkpoint = (fs.readOnboardingIntakeCheckpoint ?? readOnboardingIntakeCheckpoint)(options);
    let action = null;
    if (checkpoint.status === "absent" || checkpoint.value?.consent === null) {
      // G15 / D210: this consent action is replaced by the merged first-round ask when the pending
      // initial answers are attached afterwards (withPendingAsksSurfacedOnNextAction()).
      const firstAnswers = initialAnswersReceipt(observed.root, fs, observed.repository.mode);
      action = observed.repository.mode === "host-managed" && firstAnswers === null
        ? hostManagedFirstAnswersAction(observed.root, observed.runner, observed.repository, fs)
        : withAuthorPrefill(intakeConsentAction(observed.root, observed.runner, checkpoint,
          unresolvedAuthorIdentityKeys(observed.root, observed.repository.mode !== "local", fs), firstAnswers?.language ?? null), observed.root, fs);
    } else if (checkpoint.status !== "present") throw new Error("intake checkpoint observation unavailable");
    else if (checkpoint.value.materialInput.length === 0) action = intakeCaptureAction(observed.root, observed.runner);
    if (action) {
      action = {...action, guidance: action.guidance + " Before the first Codex restart, reuse the original project request already supplied in this session, including its multiline bytes and trailing whitespace. Do not ask the PO to repeat it, substitute a summary, or infer affirmative consent. Read the captured material back before retrying runtime initialization."};
      return {...observed, status: "intake-required", nextAction: action,
        runtime: {...observed.runtime, firstRestartIntake: {status: "capture-required"}},
        diagnostics: [lifecycleDiagnostic("$.continuity", "first_restart_material_capture_required",
          "original project material has not been verified in the private intake checkpoint before the first Codex restart",
          "use the exact returned consent/capture action with the existing original input, then inspect again")]};
    }
    const material = (fs.readOnboardingIntakeMaterialInput ?? readOnboardingIntakeMaterialInput)(options);
    const after = (fs.readOnboardingIntakeCheckpoint ?? readOnboardingIntakeCheckpoint)(options);
    if (after.status !== "present" || after.sha256 !== checkpoint.sha256 || material.status !== "present"
      || material.chunks.length !== checkpoint.value.materialInput.length || material.chunks.length === 0) throw new Error("intake changed during readback");
    const chunks = material.chunks.map((chunk, index) => {
      const entry = checkpoint.value.materialInput[index];
      if (typeof chunk.text !== "string" || sha256(Buffer.from(chunk.text, "utf8")) !== entry.sha256
        || Buffer.byteLength(chunk.text, "utf8") !== entry.byteLength) throw new Error("intake material identity mismatch");
      return {sha256: entry.sha256, byteLength: entry.byteLength};
    });
    return {...observed, runtime: {...observed.runtime, firstRestartIntake: {status: "captured", binding: {
      schema: "pipeline.first-restart-intake-binding.v1", checkpointSha256: checkpoint.sha256,
      checkpointRevision: checkpoint.value.revision, chunks,
    }}}};
  } catch (error) {
    return {...observed, status: "continuity-observation-unavailable", nextAction: null,
      runtime: {...observed.runtime, firstRestartIntake: {status: "unavailable"}},
      diagnostics: [lifecycleDiagnostic("$.continuity", "first_restart_material_observation_unavailable",
        "the original project material could not be verified before the first Codex restart",
        "preserve the original input and inspect the private intake checkpoint and evidence before retrying")]};
  }
}

export function firstRestartBoundPlanDigest(plan, observed) {
  const runtimePlanSha256 = lifecyclePlanDigest(plan);
  return observed.runtime.firstRestartIntake?.status === "captured"
    ? sha256(JSON.stringify(stable({runtimePlanSha256, firstRestartIntake: observed.runtime.firstRestartIntake.binding})))
    : runtimePlanSha256;
}

/**
 * C28-ONBOARDING-QUESTIONS (PO decision 2026-11-10, Codex run: a second round asked for fields the first answer missed). The first-answer round names
 * every field it needs in ONE list, each with its default where one exists (`default: null` means the PO has to answer it), and the fields a signature
 * answer would otherwise ask in a later round (`followUpIfSignature`). Pure and idempotent: it recomputes from the action's final `inputs`, so the driver
 * can call it again after it adds the actor label or strips the trust-anchor inputs; the guidance sentence is added once. Any other action is returned as is.
 */
export function withFieldsAtOnce(action) {
  if (action === null || typeof action !== "object" || !Array.isArray(action.inputs) || !action.inputs.some((input) => input?.name === "humanApprovalMode")) return action;
  const defaults = action.reviewedDefaults ?? {};
  const defaultFor = (name) => {
    if (name === "pipelineActorLabel") return "none";
    const key = FIELDS_AT_ONCE_DEFAULT_INPUTS[name];
    const value = key === undefined ? undefined : defaults[key]?.value;
    return typeof value === "string" ? value : null;
  };
  const followUp = Array.isArray(action.followUpIfSignature) ? action.followUpIfSignature.map((field) => ({ name: field.name, default: null })) : [];
  const guidance = typeof action.guidance !== "string" || action.guidance.includes(FIELDS_AT_ONCE_MARK) ? action.guidance
    : `${action.guidance} ${FIELDS_AT_ONCE_MARK} in this ONE question, naming each with its default where one is given (a null default means the PO has to answer it), so a single answer completes the round and no second round asks for a field this one missed.${followUp.length === 0 ? "" : " When the approval answer is signature, also ask the followUpIfSignature fields in the same question."}`;
  return { ...action, fieldsAtOnce: action.inputs.map((input) => ({ name: input.name, default: defaultFor(input.name) })), ...(followUp.length === 0 ? {} : { followUpIfSignature: followUp }), guidance };
}

// Same `collect-input` shape as `collectGoalAction()`, asking for both fields
// at once: the PO's own wording asks once for both, never one at a time and
// never a default for whichever key happens to already resolve. The `git
// config` write the guidance describes is deferred to immediately before the
// repository's first commit, not the moment the values are collected -- see
// the 2026-08-17 note on `unresolvedAuthorIdentityKeys()` above.
export function collectAuthorIdentityAction(missing) {
  return {
    kind: "collect-input",
    inputs: [
      { name: "gitAuthorName", encoding: "utf8", trim: true, minBytes: 1, maxBytes: AUTHOR_IDENTITY_FIELD_MAX_BYTES, singleLine: true, rejectNul: true },
      { name: "gitAuthorEmail", encoding: "utf8", trim: true, minBytes: 1, maxBytes: AUTHOR_IDENTITY_FIELD_MAX_BYTES, singleLine: true, rejectNul: true },
    ],
    mutation: false,
    requiresConfirmation: false,
    guidance: `this repository cannot name a commit author (${missing.join(" and ")} unset); ask the PO once now for the author name and email -- where the local or global git configuration holds a value it is proposed as the default (reviewedDefaults, requiresConfirmation) and used only after the PO confirms it -- then hold the confirmed or typed values -- do not set them yet -- and apply them via git config user.name "<name>" and git config user.email "<email>" in THIS repository's local config only, immediately before authoring this repository's first commit, never sooner -- never --global, and never a value the PO did not type or confirm`,
    expected: { schema: PLAN_SCHEMA, statuses: ["applied"] },
  };
}

/**
 * Content-based, not target-based: reads whatever `.gitignore` text a project
 * actually has on disk right now (from-scratch seed already written, or a
 * project's own pre-existing file, or empty if genuinely absent) and reports
 * which of `REQUIRED_PROJECT_IGNORE_PATTERNS` are not present as an exact,
 * trimmed line. A from-scratch seed always satisfies every pattern by
 * construction, so this naturally returns `[]` for that case without needing
 * to know whether onboarding itself wrote the file -- the only case this ever
 * fires for in practice is a project that owns a `.gitignore` onboarding
 * never touched.
 */
export function missingProjectIgnorePatterns(gitignoreText) {
  const present = new Set(String(gitignoreText ?? "").split(/\r?\n/u).map((line) => line.trim()));
  return REQUIRED_PROJECT_IGNORE_PATTERNS.filter((pattern) => !present.has(pattern));
}

// Shared by both call sites that need `missingProjectIgnorePatterns()`'s
// input: `applyProjectOnboardingV3()` itself (this function's direct return)
// and `withPendingProjectIgnoreGapAsk()` (the lifecycle-composition re-probe,
// GF-103's own reason a second call site exists at all for the sibling
// author-identity ask). Unreadable or absent resolves to empty text -- never
// a thrown error out of an ask-surfacing check.
export function readProjectIgnoreText(root, fs) {
  try {
    const path = safePath(root, ".gitignore", fs);
    return fs.existsSync(path) ? fs.readFileSync(path, "utf8") : "";
  } catch {
    return "";
  }
}

/**
 * The ask-step half of the three options the backlog names for an owned
 * `.gitignore` missing these entries (appending with the PO's knowledge, an
 * ask that surfaces the requirement, or having the producers write somewhere
 * already ignored by construction). This module cannot silently rewrite a
 * file the project owns -- same restraint `PROJECT_IGNORE_SEED` already
 * documents -- and it cannot change where the shipped evidence/security
 * producers write (out of this module's scope). So it asks: same
 * `collect-input`, informational-acknowledgment shape
 * `proposeTrustAnchorMaterializationAction()` below uses for a PO-facing
 * proposal nothing here may apply unattended. `mutation: false` is literal --
 * this library never writes to a `.gitignore` it did not just create itself.
 */
const PROJECT_IGNORE_GAP_ACK_MAX_BYTES = 16;

export function collectProjectIgnoreGapAction(missing) {
  return {
    kind: "collect-input",
    input: {
      name: "projectIgnoreGapAcknowledged",
      encoding: "utf8",
      trim: true,
      minBytes: 1,
      maxBytes: PROJECT_IGNORE_GAP_ACK_MAX_BYTES,
      singleLine: true,
      rejectNul: true,
    },
    mutation: false,
    requiresConfirmation: false,
    guidance: `this repository already owns a .gitignore, so onboarding never rewrote it -- but it is missing ${missing.join(" and ")}, exactly the paths the Pipeline's own evidence and security producers write into. Left out, their output can dirty the working tree AFTER a push signature already exists, with no way back: the signature is bound to the exact commit it was produced for, and committing the producers' output moves that commit. Ask the PO, then append these anchored lines to this repository's own .gitignore yourself, with ordinary tools -- onboarding will never write to a file the project owns: ${missing.join(" ")}. Reply with a short acknowledgment ("done" or "skip") once the PO has seen this, whether or not they acted on it now.`,
    expected: { schema: SCHEMA, statuses: PORTABLE_APPLY_IDENTITY_ASK_STATUSES },
  };
}

// D47 siblings of the .gitignore gap functions above: content-based, exact trimmed
// lines, an owned file is only ever asked about, never rewritten.
export function missingProjectAttributeLines(attributesText) {
  const present = new Set(String(attributesText ?? "").split(/\r?\n/u).map((line) => line.trim()));
  return REQUIRED_PROJECT_ATTRIBUTE_LINES.filter((line) => !present.has(line));
}

export function readProjectAttributesText(root, fs) {
  try {
    const path = safePath(root, ".gitattributes", fs);
    return fs.existsSync(path) ? fs.readFileSync(path, "utf8") : "";
  } catch {
    return "";
  }
}

export function collectProjectAttributesGapAction(missing) {
  return {
    kind: "collect-input",
    input: {
      name: "projectAttributesGapAcknowledged",
      encoding: "utf8",
      trim: true,
      minBytes: 1,
      maxBytes: PROJECT_IGNORE_GAP_ACK_MAX_BYTES,
      singleLine: true,
      rejectNul: true,
    },
    mutation: false,
    requiresConfirmation: false,
    guidance: `this repository already owns a .gitattributes, so onboarding never rewrote it -- but it is missing ${missing.join(" and ")}, the line-ending attributes for the paths the Pipeline's digest-bound evidence is written into. Without them a checkout with core.autocrlf=true rewrites those bytes to CRLF and their digests no longer match. Ask the PO, then append these exact lines to this repository's own .gitattributes yourself, with ordinary tools -- onboarding will never write to a file the project owns: ${missing.join(" ")}. Reply with a short acknowledgment ("done" or "skip") once the PO has seen this, whether or not they acted on it now.`,
    expected: { schema: SCHEMA, statuses: PORTABLE_APPLY_IDENTITY_ASK_STATUSES },
  };
}

/**
 * Ask -- for EVERY repository, pre-filled from this machine's remembered
 * preference -- how every participating human approval is cleared, and (only the first time a
 * machine is ever asked) where the PO's signing key lives (backlog:
 * installing-consumer-is-never-asked-any-setup-decision.md; design: this
 * repository's own Nova A epic setup-bootstrap design note, SS3). Every
 * setting an installing consumer needs today resolves silently to its
 * strictest default (`signature`, ADR-0056) with nobody ever telling them a
 * key is required, let alone that one exists. This closes exactly that gap
 * for the two decisions the PO scoped narrow for now -- `gates.push_approval`
 * and the PO key directory -- leaving the rest of the machine/repository
 * split (routing, language, session, usage, the remaining gates, autonomy,
 * critic/advisor export) to the deferred, full-taxonomy treatment.
 *
 * `pipeline.user.yaml` is repository-scoped config (PO architectural
 * decision, 2026-08-25): the question is therefore CONFIRMED per repository,
 * not asked from scratch every time and not silenced after the first machine
 * ever answers it. `machinePushApprovalPreference()` below supplies the
 * pre-fill -- `null` (this machine has never answered) makes the guidance
 * below walk the PO through the full first-time ceremony including the
 * signing key; a resolved value makes it a short per-repository confirm/
 * override instead. `freshIntent()` reads the SAME value to seed the
 * generated `pipeline.user.yaml`, so confirming the pre-fill here needs no
 * further write -- only an explicit override does.
 *
 * Deliberately does NOT write `pipeline.user.yaml`, `machine.json`, or a key
 * directory itself -- same asymmetry as `collectAuthorIdentityAction()`
 * above: this asks and guides, the caller (with the PO present) performs any
 * actual write with ordinary tools afterward. Only the PO ever creates the
 * signing key, in their own terminal (nova-setup-bootstrap.md SS3.3/SS6a) --
 * this library never runs `po-human-approval.mjs setup` on the PO's behalf
 * and never touches key material.
 */
// A generous single-line bound: covers "signature" (9 bytes) and "chat"
// (4 bytes) with ample margin, same role AUTHOR_IDENTITY_FIELD_MAX_BYTES
// plays just above.
const PUSH_APPROVAL_PREFERENCE_MAX_BYTES = 32;

export function collectPushApprovalPreferenceAction(poKeyDirectoryHint, machineDefault) {
  const firstAsk = machineDefault === null;
  return {
    kind: "collect-input",
    input: {
      // This name is intentionally user-facing.  The historical receipt and
      // CLI option stay `pushApprovalPreference` for compatibility, but this
      // initial question seeds both `gates.human_approval` (design/plan) and
      // `gates.push_approval`; calling the prompt “push” caused runners to
      // describe a narrower policy than the one they were actually setting.
      name: "humanApprovalMode",
      encoding: "utf8",
      trim: true,
      minBytes: 1,
      maxBytes: PUSH_APPROVAL_PREFERENCE_MAX_BYTES,
      singleLine: true,
      rejectNul: true,
    },
    mutation: false,
    requiresConfirmation: false,
    guidance: firstAsk
      ? "this machine has not been asked its human-approval mode. ONE shared choice controls every participating human gate, including design/plan and remote push approval. Ask the PO once, in plain language: \"signature\" proves each approval with a detached Ed25519 signature; its private key stays in the PO's own terminal (recommended). \"chat\" records session attribution -- a labelled record, not proof. Accept exactly \"signature\" or \"chat\"; never invent an answer. "
        + `If "signature": the sibling trust-anchor setup question in this same onboarding round collects existing-key reuse or new-key creation, external directory, and human attribution. Execute only its returned applyAction; never reconstruct or copy a separate po-human-approval command. Suggested external directory: ${poKeyDirectoryHint ?? "a directory outside every repository"}; the PO may choose another absolute path outside every checkout. `
        + "The answer automatically seeds both gates.human_approval and gates.push_approval in pipeline.user.yaml; no further repository write is needed. Also record that answer and, for \"signature\", the key directory in the machine-scoped configuration plane (machine-plane.mjs), pre-filling the NEXT repository on this machine."
      : `this repository's shared human-approval policy (gates.human_approval and gates.push_approval in pipeline.user.yaml) is pre-filled from this machine's remembered preference, "${machineDefault}" (machine-plane.mjs). This is a per-repository confirmation, not a one-time machine question -- it is asked again for every new repository, seeded with the machine default so the PO can confirm in one short turn rather than re-typing it from scratch. Ask the PO to confirm "${machineDefault}" for THIS repository, or type the other value ("signature" or "chat") to override it for this repository only -- an override here does not change the machine's own remembered default in machine-plane.mjs, and pipeline.user.yaml is already seeded with the pre-filled value, so only an override needs a further edit to the shared policy. Accept exactly "signature" or "chat" as the answer, never invent one.`,
    expected: { schema: SCHEMA, statuses: PORTABLE_APPLY_IDENTITY_ASK_STATUSES },
  };
}

export function hostManagedFirstAnswersAction(root, runner, repository, fs) {
  const ask = collectInitialAnswersAction({
    root,
    runner,
    repository,
    authorIdentityAction: collectAuthorIdentityAction(["user.name", "user.email"]),
    pushApprovalSetupAction: collectPushApprovalPreferenceAction(
      defaultPoKeyDirectoryHint(fs), machinePushApprovalPreference(fs),
    ),
    trustAnchorGuidanceAction: null,
  }, fs);
  // The driver already has a generic contract for published pending asks on
  // a non-mutating command. It stops before running that command, and on the
  // next invocation the private first-answer receipt moves this branch to
  // the separate, explicit intake-consent question.
  return { ...commandAction(
    [ONBOARDING_SCRIPT, "inspect", "--root", root, "--runner", runner],
    false, false, SCHEMA, ["intake-required"],
  ), pendingAsks: [ask] };
}

/**
 * The proposed default location for the PO's signing key directory
 * (nova-setup-bootstrap.md SS3.3) -- a sibling of the machine-scoped
 * configuration plane's own directory, NEVER inside it. `machine-plane.mjs`'s
 * write carve-out admits exactly one file, `machine.json`; key material must
 * never share that admitted path. This is only ever rendered into
 * human-facing guidance text -- the directory itself is created by the PO, in
 * their own terminal; this library never creates it and never writes into
 * it, mirroring `machinePlaneFilePath()`'s own home-directory derivation.
 */
export function defaultPoKeyDirectoryHint(fs) {
  try {
    const home = (fs.homedir ?? homedir)();
    if (typeof home !== "string" || home.trim().length === 0) return null;
    return join(home, "agent-pipeline-po");
  } catch {
    return null;
  }
}

/**
 * True exactly when THIS MACHINE has never answered the push-approval /
 * PO-key-directory question: the machine-scoped configuration plane
 * (`machine-plane.mjs`) is absent or fails its own validation. Deliberately
 * three-valued-to-boolean, not "absent only" -- an invalid plane is just as
 * unanswered as a missing one, and re-asking is the fail-closed response to
 * either.
 */
export function unresolvedMachinePushApprovalSetup(fs) {
  const readPlane = fs.readMachinePlane ?? readMachinePlane;
  return readPlane().status !== "valid";
}

export function ensurePreimage(root, expectedState, fs) {
  const now = legacyInspection(root, fs);
  if (now.status !== expectedState) throw new Error(`root changed since planning (${now.status})`);
}

export function samePhysicalTree(path, expected, fs) {
  try {
    return JSON.stringify(physicalTreeSnapshot(path, fs)) === JSON.stringify(expected);
  } catch {
    return false;
  }
}

export function ensureTargetParents(root, target, createdDirectories, fs) {
  const missing = [];
  let parent = dirname(target);
  while (parent !== root && !fs.existsSync(parent)) {
    missing.push(parent);
    parent = dirname(parent);
  }
  if (parent !== root) {
    const info = fs.lstatSync(parent);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("target parent is not a physical directory");
  }
  for (const directory of missing.reverse()) {
    if (fs.existsSync(directory)) {
      const info = fs.lstatSync(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("target parent appeared with an unsafe identity");
      continue;
    }
    fs.mkdirSync(directory, { mode: 0o700 });
    const identity = directoryIdentity(fs.lstatSync(directory));
    if (!identity) throw new Error("created target directory identity is unavailable");
    createdDirectories.push({ path: directory, identity });
    // On native Windows, mkdirSync ignores mode 0o700 and inherits parent NTFS ACLs.
    // Harden a newly created `project/` authority directory immediately so the next
    // onboarding step never fails with windows-authority-unavailable (requiring manual icacls).
    if ((fs.platform ?? process.platform) === "win32" && directory === join(root, "project")) {
      const harden = fs.hardenWindowsPrivateDirectoryFn ?? hardenWindowsPrivateDirectory;
      const hardened = harden(directory);
      if (hardened?.status !== "secure") {
        throw new Error(`windows-authority-unavailable: ${hardened?.reason ?? "could not harden newly created project directory"}`);
      }
    }
  }
}

export function rollback(root, created, createdDirectories, gitIdentity, gitTree, gitWasExpectedAbsent, fs) {
  const failures = [];
  for (const entry of [...created].reverse()) {
    try {
      if (!fs.existsSync(entry.path)) continue;
      if (!entry.identity || !sameIdentity(entry.identity, entry.path, fs)) {
        throw new Error("created target changed identity before rollback");
      }
      // NVA-B-ROUNDL-F4: the identity check above is not reuse protection --
      // under inode reuse it is exactly what matches the file that replaced
      // ours. This rollback deletes a target only while its content still IS
      // the bytes this transaction wrote there; anything else is foreign and
      // is left in place, with the failure surfaced rather than swallowed.
      if (!entry.sha256 || !ownsPublishedOutput(entry.identity, entry.sha256, entry.path, fs)) {
        throw new Error("created target content is not this transaction's own before rollback");
      }
      fs.unlinkSync(entry.path);
    } catch (error) { failures.push(error); }
  }
  for (const entry of [...createdDirectories].reverse()) {
    try {
      if (!fs.existsSync(entry.path)) continue;
      if (!entry.identity || !sameDirectoryIdentity(entry.identity, entry.path, fs)) {
        throw new Error("created target directory changed identity before rollback");
      }
      fs.rmdirSync(entry.path);
    } catch (error) { failures.push(error); }
  }
  const gitPath = join(root, ".git");
  if (gitWasExpectedAbsent && fs.existsSync(gitPath)) {
    try {
      if (!gitIdentity || !sameDirectoryIdentity(gitIdentity, gitPath, fs)) {
        throw new Error("created Git control directory changed identity before rollback");
      }
      if (!gitTree || !samePhysicalTree(gitPath, gitTree, fs)) {
        throw new Error("created Git control tree changed before rollback");
      }
      fs.rmSync(gitPath, { recursive: true, force: true });
    } catch (error) { failures.push(error); }
  }
  return failures;
}

export function remoteAdoptionDiagnostic(code, message, guidance) {
  return diagnostic("$.remote", code, message, guidance);
}

export function validRemoteAdoptionRequest(remote, ref) {
  if (typeof remote !== "string" || remote.length === 0 || remote.length > 2048 || remote.startsWith("-") || /[\0\r\n]/u.test(remote)) {
    return "remote must be one non-empty, NUL-free argv value";
  }
  if (!REMOTE_REF_RE.test(ref) || ref.includes("..") || ref.includes("//") || ref.endsWith("/") || ref.endsWith(".lock")) {
    return "ref must be one safe refs/heads/<branch> value";
  }
  return null;
}

export function remoteAdoptionBranch(ref) { return ref.slice("refs/heads/".length); }

// GF-103 built a real `collect-input` ask-step for a missing commit-author
// identity at the `applyProjectOnboardingV3()` function level, but the real
// `apply-portable-seed --activate` CLI path never observes it:
// `applyLifecycle()`'s "portable" branch calls that function and discards its
// return value, then returns a completely fresh `v4Inspection()` instead
// (backlog: 2026-08-10-git-identity-ask-step-unreachable-through-live-cli-
// path.md). This re-surfaces it, ADDITIVELY, on exactly the "portable" apply
// path: never a new terminal status (that would reopen the fakeDeps/fakeGit
// test breakage GF-103 avoided) and never a change to the primary
// `nextAction` a caller already chains through to reach the next lifecycle
// step. The three statuses checked are exactly the ones the portable apply's
// own contract already declares as its resting points a few lines below
// (`["runtime-initialization-required", "restart-required", "kickoff-required"]`)
// -- a root whose portable seed lands directly on a plugin-managed Codex
// runtime reaches "restart-required" or "kickoff-required" without ever
// passing through "runtime-initialization-required", and the ask must reach
// those callers too, not just the common case.
//
// Deliberately re-probed here rather than threading the one-shot result
// `applyProjectOnboardingV3()` itself returned: a zero-write replay of the
// exact same apply call takes the early "plan is no longer ready" return
// below WITHOUT calling `applyProjectOnboardingV3()` again, and the existing
// replay-identity test (`assert.deepEqual(portableReplayed, portableApplied)`)
// requires both call shapes to compute this field identically -- a captured,
// one-shot value would desync the second call from the first.
export const PORTABLE_APPLY_IDENTITY_ASK_STATUSES = ["runtime-initialization-required", "restart-required", "kickoff-required", ...INTAKE_COORDINATOR_STATUSES];

// Closes backlog 2026-08-28-push-approval-mode-is-not-chosen-at-onboarding.md:
// `withPendingAuthorIdentityAsk()`/`withPendingPushApprovalSetupAsk()`/
// `withPendingTrustAnchorGuidanceAsk()` above each publish their own question
// ONLY as a named side-channel envelope field (`authorIdentityAction` etc.),
// never as `nextAction` -- the one field a caller that "follows nextAction"
// (this library's own documented driver contract) actually reads. Two
// resolutions were possible (either promote one of these asks to replace
// `nextAction` outright, or leave the side channel as-is and document it as
// part of the contract); this file picks neither in isolation, because both
// have a real cost here: replacing `nextAction` outright would bury whatever
// real next step `v4Inspection()` already computed for these resting
// statuses (a `collect-input` ask of its own for "kickoff-required", e.g.
// `collectGoalAction()`, or a real blocking command for
// "runtime-initialization-required") -- and `pushApprovalSetupAction`/
// `trustAnchorGuidanceAction` are unconditional, per-repository
// CONFIRMATIONS with no resolved/consumed state this library can observe
// (unlike `authorIdentityAction`, which disappears once `git config` is
// set), so replacing `nextAction` with either of them would never fall away
// and would permanently hide the real step underneath it. Leaving them
// side-channel-only, unchanged, would keep them exactly as unreachable as
// the backlog found them.
//
// The resolution actually applied: MERGE. `nextAction` keeps whatever
// command or ask `v4Inspection()` already decided is the real next step for
// this status -- untouched, so an existing caller reading `nextAction.kind`/
// `.command` sees no behavior change -- and every pending side-channel ask
// (author identity, push approval, verify contract, trust anchor guidance,
// project-ignore gap, in that fixed priority order) is additionally attached
// to THAT SAME object as `nextAction.pendingAsks`, so a caller that follows
// `nextAction` reaches the push-approval question (and the author-identity
// one -- the SAME resolution applied to both, closing the disagreement
// between the two conventions the backlog names) without the real required
// step ever being masked. The original per-field channels
// (`authorIdentityAction` etc.) are left in place, unchanged, for the
// existing tests and any caller already reading them directly.
export function collectInitialAnswersAction(observed, fs) {
  if (!observed.pushApprovalSetupAction) return null;
  let answeredLanguage = null;
  // G15 / D210: while intake consent is still unrecorded, the same round also collects the
  // still-unresolved intake values (profile; off Claude the first project description). An
  // unreadable checkpoint never merges: consent stays its own explicit action.
  let openConsentCheckpoint = null;
  try {
    const checkpoint = (fs.readOnboardingIntakeCheckpoint ?? readOnboardingIntakeCheckpoint)({
      rootDir: observed.root,
      repositoryCapability: observed.repository.mode,
      spawn: fs.spawnSync,
    });
    if (checkpoint.status === "present" && ["de", "en"].includes(checkpoint.value.values.language)) {
      answeredLanguage = checkpoint.value.values.language;
    }
    if (checkpoint.status === "absent" || (checkpoint.status === "present" && checkpoint.value.consent === null)) {
      openConsentCheckpoint = checkpoint;
    }
  } catch {
    // An unavailable private checkpoint never authorizes a guessed answer.
  }
  const mergedConsent = openConsentCheckpoint === null ? null
    : intakeConsentAction(observed.root, observed.runner, openConsentCheckpoint, [], answeredLanguage);
  const authorInputs = observed.authorIdentityAction?.inputs ?? [];
  const trustSetupArgv = observed.trustAnchorGuidanceAction?.applyAction?.argv;
  const trustSetup = trustSetupArgv?.[0] === ONBOARDING_INIT_DRIVER
    && ["--trust-anchor-mode", "--trust-anchor-directory", "--trust-anchor-human-name", "--trust-anchor-existing-key"].every(flag => trustSetupArgv.includes(flag))
    ? observed.trustAnchorGuidanceAction
    : null;
  // C28-ONBOARDING-QUESTIONS (PO decision 2026-11-10): a recorded first consent that names the Advisor export IS the Advisor consent, so this round does not
  // ask it again. Without such a record (none yet, a v1 record, an older v2 record, a no) the question stays exactly as it was and nothing is inferred.
  const advisorFolded = advisorExportConsentFromRecord(observed.root) === "approved";
  const inputs = [
    ...authorInputs,
    observed.pushApprovalSetupAction.input,
    ...(advisorFolded ? [] : [{ name: "advisorExportConsent", encoding: "utf8", trim: true, minBytes: 8, maxBytes: 8, singleLine: true, rejectNul: true }]),
    ...(answeredLanguage === null ? [{ name: "language", encoding: "utf8", trim: true, minBytes: 2, maxBytes: 2, singleLine: true, rejectNul: true }] : []),
    ...(trustSetup?.inputs ?? []),
    // The language is asked once above and fills both commands; consent's other inputs follow.
    ...(mergedConsent?.inputs ?? []).filter((input) => input.name !== "language"),
  ];
  const identityProvenance = gitIdentityProvenance(observed.root, fs);
  const argv = [ONBOARDING_INIT_DRIVER, "--root", observed.root, "--runner", observed.runner];
  if (authorInputs.length > 0) {
    argv.push(
      "--git-author-name", INITIAL_GIT_AUTHOR_NAME_PLACEHOLDER,
      "--git-author-email", INITIAL_GIT_AUTHOR_EMAIL_PLACEHOLDER,
    );
  }
  // `--human-approval` is the public onboarding spelling.  The CLI retains
  // `--push-approval` as a read-compatible alias for old copied commands, but
  // every newly rendered action names the shared policy it actually applies.
  argv.push("--human-approval", INITIAL_PUSH_APPROVAL_PLACEHOLDER);
  argv.push("--advisor-export-consent", advisorFolded ? "approved" : INITIAL_ADVISOR_EXPORT_CONSENT_PLACEHOLDER);
  argv.push("--language", answeredLanguage ?? INITIAL_LANGUAGE_PLACEHOLDER);
  if (trustSetup) {
    argv.push(
      "--trust-anchor-mode", TRUST_ANCHOR_MODE_PLACEHOLDER,
      "--trust-anchor-directory", TRUST_ANCHOR_DIRECTORY_PLACEHOLDER,
      "--trust-anchor-human-name", TRUST_ANCHOR_HUMAN_NAME_PLACEHOLDER,
      "--trust-anchor-existing-key", TRUST_ANCHOR_EXISTING_KEY_PLACEHOLDER,
    );
  }
  return withFieldsAtOnce({
    kind: "collect-input",
    inputs,
    mutation: false,
    requiresConfirmation: false,
    reviewedDefaults: {
      runner: { value: observed.runner, source: "explicit-caller", requiresConfirmation: true },
      language: answeredLanguage === null
        ? { value: "en", source: "fresh-project-default", requiresConfirmation: true }
        : { value: answeredLanguage, source: "confirmed-intake-checkpoint", requiresConfirmation: false },
      gitIdentity: identityProvenance,
      humanApproval: { value: machinePushApprovalPreference(fs) ?? "signature", source: "machine-plane-or-fail-closed-default", requiresConfirmation: true },
      advisorExportConsent: advisorFolded
        ? { value: "approved", source: "onboarding-consent-record", requiresConfirmation: false }
        : { value: "declined", source: "fresh-project-no-export-default", requiresConfirmation: true },
    },
    guidance: `${answeredLanguage === null ? "Collect the initial PO round, including an explicit de|en language choice." : `Collect the initial PO round; the existing intake checkpoint already confirms ${answeredLanguage}, so do not ask language again.`} ${advisorFolded ? ADVISOR_EXPORT_FOLDED_GUIDANCE : "Ask separately within this same round whether scoped repository material may be exported to a same-runner Advisor for a concrete consultation: approved or declined. Declined is preselected and causes no export; do not infer approval from Pipeline installation."} Replace each placeholder in applyAction.argv with the matching verbatim answer, then execute that exact returned action once. It records the repository-local Git author, confirmed language and Advisor choice, applies the shared human-approval policy for design/plan and push, ${trustSetup ? "imports an existing PEM key or creates one new key and materializes its public anchor, " : "reuses the already materialized public anchor, "}and re-enters the public onboarding driver. ${mergedConsent === null ? "Later intake still requires explicit consent when not already recorded, but reuses this language instead of asking it again. " : INITIAL_ROUND_INTAKE_CONSENT_GUIDANCE + (observed.runner === "claude" ? INITIAL_ROUND_INTAKE_CONSENT_CLAUDE_GUIDANCE : INITIAL_ROUND_INTAKE_CONSENT_MATERIAL_GUIDANCE)}${REMOTE_PUSH_PLANNED_GUIDANCE}Do not reconstruct git config, machine-plane, intake, or key-setup commands. The real verify command is intentionally deferred until the approved design-to-implementation handover can offer the project's actual test command.`,
    applyAction: commandAction(
      argv,
      true,
      true,
      "pipeline.onboarding-init.v1",
      ["ready", "collect-input", "pending-asks", "unsupported-next-action"],
    ),
    ...(mergedConsent === null ? {} : mergedIntakeConsentFields(mergedConsent, observed.runner)),
    expected: { schema: "pipeline.onboarding-init.v1", outcomes: ["ready", "collect-input", "pending-asks", "unsupported-next-action"] },
  });
}
