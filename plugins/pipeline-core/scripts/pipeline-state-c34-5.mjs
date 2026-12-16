// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-5" (layer 4), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { featureStatusVocabulary, readAcceptanceRecord } from "../lib/close-acceptance-record.mjs";
import { spawnSync } from "node:child_process";
import { isCriticalStakes, readCalibrationStakes, readScannerExceptions, scannerEntryReadiness } from "../lib/security-close-status.mjs";
import { manifestWithCloseScannerDefaults, runToolchainPreflight } from "./toolchain-preflight.mjs";
import { loadManifest } from "../lib/manifest.mjs";
import { readToolDeferral } from "../lib/toolchain-deferrals.mjs";
import { tmpdir as hostTmpdir } from "node:os";
import { readPipelineActorAssignment } from "../lib/pipeline-actor-assignment.mjs";
import { readMachineOperatorLabel } from "../lib/machine-plane.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { nonInteractiveLsRemoteEnv, readConfiguredSshCommand } from "../lib/push-prepare-core.mjs";
import { fileURLToPath } from "node:url";
import { planLegacyContinuityAdoption, applyLegacyContinuityAdoption, LEGACY_CONTINUITY_ADOPTION as LEGACY_ADOPTION, validateContinuityState } from "../lib/continuity-state.mjs";
import { validatePoGateProfileForRepository } from "../lib/po-gate-authority.mjs";
import { verifyDesignWorkflowPackageApproval } from "../lib/design-workflow-approval.mjs";
import { boundedCopySafeCommand, placeholder } from "../lib/copy-safe-command.mjs";
import { cancelMixedPlanState, derivePlanLifecycle, sha256CanonicalJson, validPlanSubmission } from "../lib/plan-spec-state-v2.mjs";
import { RESULT_RECONCILIATION_FENCE, validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { clearGateEstimateForMutation } from "../lib/gate-estimate.mjs";
import { USER_SOURCE_PATH, readCriticalHumanProofPolicy, readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { readOnboardingIntakeCheckpoint } from "../lib/onboarding-continuity.mjs";
import { SCHEMA_ID, isBlank, parseExactFlags, readState } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE, designWorkflowGitCandidate, readPhysicalScratchJson, stateRelativePath } from "../lib/pipeline-state-plan-approval-core.mjs";
import { LEGACY_WRITER_LOCK_TOKEN, acquireContinuityLock } from "../lib/pipeline-state-authority-lock-core.mjs";
import { EXTERNAL_PUBLIC_ARTIFACT_MAX_BYTES, INSPECT_SCHEMA, LEGACY_PLAN_APPROVAL_KEYS, LEGACY_PO_GATE_AUTHORITY_KEYS, PLUGIN_ROOT, PUSH_THREAT_MODEL_DEFAULT_PATH, RESULT_REBIND_APPLY_SCHEMA, RESULT_REBIND_LOCK_TOKEN, RESULT_REBIND_PLAN_SCHEMA, exactObjectKeys, psFacadeOps, readStateRaw, safeIso } from "./pipeline-state-c34-1.mjs";
import { parseExpectedRevision, readContinuityRequest, sameJson } from "./pipeline-state-c34-2.mjs";

/**
 * HAW-0's frozen transition accepts the pre-authority two-field approval. The
 * prior writer also persisted its now-superseded v1 PO snapshot, so recognize
 * only that exact historical envelope and project its original attribution for
 * the one-time replacement. The lock/CAS still binds the unprojected State.
 */
export function projectV1LegacyApprovalForSpecBind(state, expectedPlanSha256) {
  const approval = state?.planApproval;
  const authority = approval?.poGateAuthority;
  if (
    !exactObjectKeys(approval, LEGACY_PLAN_APPROVAL_KEYS)
    || !exactObjectKeys(authority, LEGACY_PO_GATE_AUTHORITY_KEYS)
    || authority.schema !== "pipeline.po-gate-authority-evidence.v1"
    || (authority.humanFacing !== "de" && authority.humanFacing !== "en")
    || !SHA256_RE.test(authority.sourceSha256)
    || !SHA256_RE.test(authority.runtimeSha256)
    || !SHA256_RE.test(authority.receiptSha256)
    || !SHA256_RE.test(authority.repositoryFingerprint)
    || authority.planPath !== state?.activeFeature?.planPath
    || authority.planSha256 !== expectedPlanSha256
  ) return state;
  return {
    ...state,
    planApproval: { approvedBy: approval.approvedBy, approvedAt: approval.approvedAt },
  };
}

// The persisted approval is an audit record, not an inspect API. In particular
// its detached proof and remote coordinates must not be copied into a routine
// bootstrap readback. Candidate equality is only a freshness observation;
// push authorization remains the responsibility of the push guard.
export function inspectPushApproval(state, readHead) {
  if (state.pushApproval === undefined) return { present: false, relevance: "absent" };
  const approval = state.pushApproval?.lastApproved;
  if (!approval || typeof approval !== "object" || Array.isArray(approval)
    || typeof approval.forCommit !== "string" || !/^[0-9a-f]{40,64}$/u.test(approval.forCommit)
    || !safeIso(approval.approvedAt)) return { present: true, relevance: "malformed" };
  const head = readHead();
  if (!head?.ok || typeof head.commit !== "string" || !/^[0-9a-f]{40,64}$/u.test(head.commit)) {
    return { present: true, relevance: "head-unavailable" };
  }
  const matchesHead = approval.forCommit === head.commit
    || (typeof approval.deliveryTip === "string" && /^[0-9a-f]{40,64}$/u.test(approval.deliveryTip) && approval.deliveryTip === head.commit);
  return { present: true, relevance: matchesHead ? "candidate-match" : "stale-candidate" };
}

// The global selector is deliberately weaker only when its exact committed source
// says so.  Every other reader outcome (default, invalid, unsafe, unreadable or
// uncommitted) retains the route's existing, stricter posture.
export function committedGlobalChatHumanApproval(dir, deps = {}) {
  try {
    const approval = readHumanApprovalMode(dir, { spawn: deps.spawnSync ?? deps.spawn });
    return approval.mode === "chat"
      && approval.source === USER_SOURCE_PATH
      && approval.scope === "global";
  } catch {
    return false;
  }
}

function boundRepositoryArtifact(dir, relativePath) {
  const root = realpathSync(resolve(dir));
  const path = resolve(root, relativePath);
  if (relative(root, path).startsWith(`..${sep}`) || !path.startsWith(`${root}${sep}`)) {
    return { ok: false, code: "CRITICAL-PROOF-BOUND-ARTIFACT-PATH" };
  }
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > EXTERNAL_PUBLIC_ARTIFACT_MAX_BYTES) {
      return { ok: false, code: "CRITICAL-PROOF-BOUND-ARTIFACT-UNSAFE" };
    }
    return { ok: true, path: relativePath, sha256: sha256Bytes(readFileSync(path)) };
  } catch {
    return { ok: false, code: "CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE" };
  }
}

/**
 * Resolves the artifact `approve-push` binds into the signed subject. See the
 * comment above `PUSH_THREAT_MODEL_DEFAULT_PATH` for why this is the single
 * fixed path, for every project, and never configurable. Goes through
 * `boundRepositoryArtifact` unchanged, so the artifact's containment/shape
 * rules and the M-4 property they exist to guarantee are exactly the rules
 * every other bound artifact already has.
 */
export function resolvePushThreatModelArtifact(dir) {
  return boundRepositoryArtifact(dir, PUSH_THREAT_MODEL_DEFAULT_PATH);
}

// NVA-I-ONEROUTE: the STRUCTURAL `nextAction` `inspect` publishes for the
// feature/push happy path (draft -> awaiting-approval -> approved ->
// implementing), in the SAME two shapes already established elsewhere in
// this plugin: `kind: "command"` with a ready-to-run `{ executable, argv }`
// (`intakeGenerateApplyAction()`, lib/onboarding-continuity.mjs) and
// `kind: "collect-input"` for a genuine human decision, carrying NO
// `input`/`inputs` when there is nothing an agent may fill in on the
// human's behalf (`collectPrdAcknowledgementAction()`,
// lib/project-onboarding-v3.mjs). A driver that only reads `nextAction`
// (onboarding-init.mjs's own contract) gets exactly one such step here,
// never the rendered prose `nextActionSection()` still returns under
// `nextActionText` below (see `case "inspect"`).
//
// Two of the four statuses are genuine human decisions and MUST NEVER gain
// a driver-executable satisfying action (backlog:
// 2026-08-28-a-blind-session-gets-zero-followable-steps-on-the-feature-and-push-path.md):
//   - `awaiting-approval` -- plan approval is a judgement about a document;
//     the plan/spec are named by path and sha256, exactly
//     `collectPrdAcknowledgementAction()`'s own shape.
//   - `implementing` -- the push signature is a detached Ed25519 proof made
//     with a key kept outside this repository. Until the threat-model
//     artifact exists there is nothing yet to review, so this state first
//     offers the ordinary, agent-runnable `materialize-push-threat-model`
//     command; once the artifact exists, the collect-input names it and
//     points at the real ceremony (docs/push-release-flow.md), again with
//     no fillable input.
// `draft` needs two values this command genuinely cannot derive from
// `project/pipeline-state.json` -- who is submitting (`--by`) and which
// delivery profile applies (`--profile`, `epic|feature|mini`); neither is
// invented (onboarding-init.mjs's own "NEVER INVENTS A VALUE" contract),
// matching `intakeConsentAction()`'s "ask once, then call the apply command
// with the answers" shape.
/** Delivery profiles `submit-plan --profile` accepts; mirrors the case handler's own literal. */
export const DRAFT_PLAN_PROFILES = new Set(["epic", "feature", "mini"]);

export const MIXED_PLAN_RECOVERY_BY_PLACEHOLDER = "<MIXED_PLAN_RECOVERY_ACTOR>";

export const MIXED_PLAN_RECOVERY_REASON_PLACEHOLDER = "<MIXED_PLAN_RECOVERY_REASON>";

/**
 * NVA-Q2-DRAFTDERIVE: the `draft` gate previously always asked a human for
 * `--by`/`--profile`, even though onboarding already collected both and
 * recorded them -- the profile in the intake checkpoint's `values.profile`
 * (`applyOnboardingIntakeConsent`, lib/onboarding-continuity.mjs), the
 * submitter in this repository's own local Git config (onboarding applies the
 * PO's answer there). This derives both, NEVER inventing a value: a missing,
 * malformed, or out-of-vocabulary source resolves to `null` here, which the
 * caller below treats exactly like "onboarding never ran".
 *
 * The Git read is deliberately scoped to `dir`'s OWN local config, not
 * whatever repository a upward directory walk happens to land on:
 * `GIT_CEILING_DIRECTORIES` is set to `dir`'s parent so discovery stops
 * before ascending past `dir` itself. Without this, a `dir` that is not
 * itself a Git repository (an adopted project, a fixture nested inside a
 * larger checkout) would silently pick up an ENCLOSING repository's
 * unrelated `user.name` instead of correctly reporting the submitter absent.
 */
// NVA-CF-PUSHDRIVERFINISH: extracted from resolveDraftPlanSubmissionDefaults()
// below so the same local-Git-config-only submitter derivation can also back
// the push-init.mjs discoverability action further down (`implementing`
// branch of buildInspectNextAction) without duplicating the
// GIT_CEILING_DIRECTORIES scoping this function's own header comment
// explains. No behavior change to the draft branch: this is the exact same
// spawn call it always made, only named and reusable.
// C27 (PO decision 2026-11-10, EL-36 amended): the name recorded once for this machine comes first; Git's local user.name stays the fallback.
export function resolveRecordedActorName(dir, deps = {}) {
  return readMachineOperatorLabel({ homedirFn: deps.homedirFn }) ?? resolveLocalGitUserName(dir, deps);
}

function resolveLocalGitUserName(dir, deps = {}) {
  const spawn = deps.spawn ?? spawnSync;
  const gitResult = spawn("git", ["config", "--local", "--get", "user.name"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(dir) },
  });
  if (isSuccessfulSpawn(gitResult) && typeof gitResult.stdout === "string") {
    const trimmed = gitResult.stdout.trim();
    if (trimmed !== "") return trimmed;
  }
  return null;
}

// A profile is a persisted PO course choice. Only the existing attended
// acknowledgement transaction may change it; its audit is data integrity,
// not cryptographic human identity. Initial selection survives cancellation.
export function validProfileChangeReason(value) {
  return typeof value === "string" && value.trim() !== ""
    && Buffer.byteLength(value, "utf8") <= 2048 && !/[\x00-\x1f\x7f]/u.test(value);
}

export function validProfileChangeBinding(binding) {
  const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
  const document = (value) => exactObjectKeys(value, ["path", "sha256"])
    && typeof value.path === "string" && value.path !== "" && !isAbsolute(value.path)
    && !value.path.includes("\\") && !value.path.split("/").some(part => part === "" || part === "." || part === "..")
    && SHA256_RE.test(value.sha256);
  return exactObjectKeys(binding, ["featureId", "from", "to", "reason", "candidate", "stateSha256", "continuityRevision", "intakeProfile", "intakeSha256", "prd", "spec"])
    && !isBlank(binding.featureId) && DRAFT_PLAN_PROFILES.has(binding.from) && DRAFT_PLAN_PROFILES.has(binding.to)
    && binding.from !== binding.to && validProfileChangeReason(binding.reason)
    && exactObjectKeys(binding.candidate, ["commit", "tree"]) && oid.test(binding.candidate.commit) && oid.test(binding.candidate.tree)
    && SHA256_RE.test(binding.stateSha256) && Number.isSafeInteger(binding.continuityRevision) && binding.continuityRevision >= 0
    && (binding.intakeProfile === null || DRAFT_PLAN_PROFILES.has(binding.intakeProfile))
    && (binding.intakeSha256 === null || SHA256_RE.test(binding.intakeSha256))
    && document(binding.prd) && document(binding.spec);
}

/**
 * One entry-gate check, the same before the signature and at set-phase implementation (PO 2026-11-09): a scanner the close will need is named now,
 * so it is installed now. Every project that has not opted the security gate out can be refused (PO 2026-11-16; unset stakes read as standard),
 * only for a tool a person can provide; a committed exception or, outside a critical calibration, a deferral recorded on this machine answers it.
 * The start itself is never blocked: only the two callers below run this. If the check itself cannot run it stays silent: a sandboxed session
 * that cannot look must not be stopped by not looking.
 */
export function securityScannerEntryCheck(dir, deps) {
  let readiness;
  try {
    const critical = isCriticalStakes(readCalibrationStakes(dir));
    // C75 GW-17: the scanners the close will require, read the close's way (an absent manifest entry is enabled; osv-scanner only where the project carries package sources), so the plan gate names them.
    const report = (deps.toolchainPreflight ?? runToolchainPreflight)({ rootDir: dir, tempDir: hostTmpdir(), manifestResult: manifestWithCloseScannerDefaults(loadManifest(realpathSync(resolve(dir))), realpathSync(resolve(dir))) });
    readiness = scannerEntryReadiness(report, {
      critical,
      exceptions: readScannerExceptions(dir),
      deferred: (tool) => (deps.readToolDeferral ?? readToolDeferral)(tool, deps.deferralDependencies ?? {}) !== null,
    });
  } catch {
    return null;
  }
  for (const notice of readiness.notices) console.error(notice);
  return readiness.refusals;
}

export function inspectSelectedPlanProfile(dir, state) {
  const hasClosedFeature = Array.isArray(state.closedFeatures) && state.closedFeatures.length > 0;
  const closedFeatureIds = new Set(
    hasClosedFeature
      ? state.closedFeatures.map((entry) => entry?.id).filter((id) => typeof id === "string" && id !== "")
      : [],
  );
  const activeFeatureId = typeof state.activeFeature?.id === "string" && state.activeFeature.id !== ""
    ? state.activeFeature.id : null;
  const choices = new Set();
  const add = (value) => {
    if (!DRAFT_PLAN_PROFILES.has(value)) return false;
    choices.add(value);
    return true;
  };
  if (Object.hasOwn(state, "selectedProfile") && !DRAFT_PLAN_PROFILES.has(state.selectedProfile)) {
    return { ok: false, code: "PROFILE-AUTHORITY-INVALID" };
  }
  let intakeProfile = null;
  let intakeSha256 = null;
  try {
    const checkpoint = readOnboardingIntakeCheckpoint({ rootDir: dir });
    intakeProfile = checkpoint.status === "present" ? checkpoint.value?.values?.profile : null;
    intakeSha256 = checkpoint.status === "present" ? checkpoint.sha256 : null;
    if (intakeProfile !== null && !DRAFT_PLAN_PROFILES.has(intakeProfile)) return { ok: false, code: "PROFILE-AUTHORITY-INVALID" };
  } catch {
    return { ok: false, code: "PROFILE-AUTHORITY-INVALID" };
  }
  const history = state.poGateAcknowledgement?.profileChanges;
  let activeHistory = null;
  if (history !== undefined) {
    if (!Array.isArray(history) || history.length === 0) return { ok: false, code: "PROFILE-AUTHORITY-INVALID" };
    let previous = null;
    for (const event of history) {
      if (!exactObjectKeys(event, ["by", "at", "binding", "bindingSha256"])
        || isBlank(event.by) || !canonicalIso(event.at) || !validProfileChangeBinding(event.binding)
        || event.bindingSha256 !== sha256CanonicalJson(event.binding)
        || (previous !== null && (event.binding.from !== previous.to || event.binding.intakeProfile !== previous.intakeProfile))) {
        return { ok: false, code: "PROFILE-AUTHORITY-INVALID" };
      }
      previous = event.binding;
    }
    const staleClosedHistory = hasClosedFeature
      && closedFeatureIds.has(previous.featureId)
      && previous.featureId !== activeFeatureId;
    if (!staleClosedHistory) activeHistory = history;
  }
  if (activeHistory !== null) {
    const initial = activeHistory[0].binding;
    const latest = activeHistory.at(-1).binding;
    if ((!hasClosedFeature && ((initial.intakeProfile !== null && initial.from !== initial.intakeProfile)
      || intakeProfile !== initial.intakeProfile))
      || state.selectedProfile !== latest.to) {
      return { ok: false, code: "PROFILE-AUTHORITY-CONFLICT" };
    }
    const submission = state.planSubmission;
    if (submission != null && submission.profile !== latest.to) {
      const lifecycle = derivePlanLifecycle(state);
      if (!validPlanSubmission(submission) || !lifecycle.ok || lifecycle.status !== "draft"
        || state.planApproved !== false || state.activeFeature?.phase !== "design"
        || state.planInvalidation?.invalidatedSubmissionSha256 !== sha256CanonicalJson(submission)
        || state.planInvalidation.invalidatedApprovalSha256 !== (state.planApproval === undefined ? null : sha256CanonicalJson(state.planApproval))) {
        return { ok: false, code: "PROFILE-AUTHORITY-CONFLICT" };
      }
    }
    return { ok: true, profile: latest.to, intakeProfile, intakeSha256 };
  }
  // Once at least one feature has closed, each new feature chooses its own
  // profile at its first submit-plan instead of staying locked to the initial
  // onboarding intake profile or a pre-C57 leftover selectedProfile.
  const activeFeatureProfileBound = !hasClosedFeature
    || state.planSubmission != null
    || state.planApproval != null
    || state.planCancellation != null
    || state.planInvalidation != null
    || state.planMixedStateRecovery != null;
  if (Object.hasOwn(state, "selectedProfile") && activeFeatureProfileBound) {
    add(state.selectedProfile);
  }
  if (!hasClosedFeature && intakeProfile !== null) add(intakeProfile);
  if (state.planSubmission != null && !add(state.planSubmission.profile)) {
    return { ok: false, code: "PROFILE-AUTHORITY-INVALID" };
  }
  return choices.size > 1
    ? { ok: false, code: "PROFILE-AUTHORITY-CONFLICT" }
    : { ok: true, profile: choices.values().next().value ?? null, intakeProfile, intakeSha256 };
}

export function resolveDraftPlanSubmissionDefaults(dir, deps = {}) {
  // A label the PO assigned for this verb is attribution they already gave; asking again was the Antigravity greenfield's EL-36 collision.
  let actorLabel = null;
  try {
    const actor = readPipelineActorAssignment(dir);
    if (actor?.scopes.includes("submit-plan")) actorLabel = actor.label;
  } catch { actorLabel = null; }
  const by = actorLabel ?? resolveRecordedActorName(dir, deps);
  let profile = null;
  try {
    const state = readState(dir);
    const selection = inspectSelectedPlanProfile(dir, state.status === "ok" ? state.state : {});
    if (selection.ok) profile = selection.profile;
  } catch {
    // A malformed checkpoint is not a value this command may invent a
    // reading from -- treat it exactly like "no checkpoint": ask.
    profile = null;
  }
  return { by, profile };
}

/**
 * NVA-R34-BLINDPUSHPATH: `submit-plan` also requires a valid, current PO
 * profile receipt (`validatePoGateProfileForRepository`,
 * lib/po-gate-authority.mjs) -- a precondition the `draft` branch below
 * never checked before this fix, so a derived-looking `submit-plan` command
 * could still exit 2 on an undiscoverable `PO-PROFILE-RECEIPT-*` code (see
 * backlog/items/2026-08-28-a-blind-session-gets-zero-followable-steps-on-the-feature-and-push-path.md,
 * "Progress and the next wall"). Diagnosis, with file/line references: the
 * receipt check itself lives at lib/po-gate-authority.mjs (`loadReceipt`,
 * `validatePoGateProfileSnapshot`, PO-PROFILE-RECEIPT-INVALID/-STALE); the
 * ONLY writer of that receipt is `po-gate-profile-repair.mjs` (sibling of
 * this file, `apply --activate` -> `publishPoGateProfileReceipt`), and
 * nothing in the deterministic onboarding chain
 * (`ONBOARDING_SUBCOMMANDS`, scripts/project-onboarding-v3.mjs:140-199)
 * ever invokes it -- confirmed empirically: a freshly onboarded ("ready")
 * consumer project has no receipt and no automated way to have produced
 * one. This is reading 1 from the item (an onboarding gap), refined: the
 * repair mechanism already exists as a script, it is simply never wired in.
 * `po-gate-profile-repair.mjs apply --activate` is a MECHANICAL republish of
 * bytes already on disk (no new human judgement -- unlike the two genuine
 * human gates this same function guards below), so surfacing it here as a
 * real, driver-executable `command` -- never a silent, unnamed failure --
 * is in scope for this fix; wiring it into onboarding's own apply chain, or
 * into `po-gate-profile-repair.mjs` itself, is not (both files are outside
 * this fix's briefed scope).
 */
export function resolveDraftProfileReceiptAction(dir, deps = {}) {
  const check = (deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)))({ repoRoot: dir });
  if (check?.ok) return null;
  const repairScript = join(PLUGIN_ROOT, "scripts", "po-gate-profile-repair.mjs");
  const spawn = deps.spawn ?? spawnSync;
  let planned = null;
  try {
    const result = spawn(process.execPath, [repairScript, "plan", "--root", dir], { encoding: "utf8" });
    if (isSuccessfulSpawn(result) && typeof result.stdout === "string") planned = JSON.parse(result.stdout);
  } catch {
    planned = null;
  }
  const applyAction = planned?.applyAction;
  if (applyAction && typeof applyAction.executable === "string" && Array.isArray(applyAction.argv)) {
    return { kind: "command", ...applyAction };
  }
  // The repair script itself could not be planned (missing, malformed
  // pipeline.user.yaml/runtime pair, or a topology it refuses) -- name the
  // exact precondition and its own repair text rather than inventing one.
  // NVA-CF-MINORPUSH-RETRY: when `check.repair` itself is absent, the
  // fallback command below used to be a hand-assembled, naively-quoted
  // template string that also echoed the resolved absolute `dir` (the
  // project root) straight into this machine-consumed JSON `guidance`
  // field -- describeFailedPostimagePredicates() above already states the
  // "never absolute host paths" contract for this file's human-facing
  // output; this fallback now matches it. The command is rendered through
  // copy-safe-command.mjs's own quoting (the same renderer this plugin uses
  // for every other human-facing command line), with the project root
  // carried as a genuine unresolved template slot (`<project-root>`)
  // rather than the real path -- exactly the shape `check.repair` itself
  // already uses (see PROFILE_REPAIR in lib/po-gate-authority.mjs and the
  // "draft next-action names the profile-receipt precondition explicitly"
  // test, which asserts an unfilled `<root>` placeholder).
  const fallbackCommand = boundedCopySafeCommand({
    executable: process.execPath,
    argv: [repairScript, "plan", "--root", placeholder("<project-root>")],
  }).command;
  return {
    kind: "collect-input",
    mutation: false,
    requiresConfirmation: false,
    guidance: `no plan can be submitted yet: submit-plan is blocked by ${check?.code ?? "PO-PROFILE-AUTHORITY-UNAVAILABLE"}`
      + ` (${check?.reason ?? "the PO profile receipt is unavailable"}). ${check?.repair ?? `Run: ${fallbackCommand}`}`,
    expected: { schema: INSPECT_SCHEMA, statuses: ["draft"] },
  };
}

export function mixedPlanRecoveryObservation(state) {
  if (state?.activeFeature?.phase !== "design" || state.planApproved !== false
    || state.planSubmission === null || typeof state.planSubmission !== "object"
    || state.planApproval === null || typeof state.planApproval !== "object"
    || state.planInvalidation === null || typeof state.planInvalidation !== "object") return null;
  try {
    const observation = {
      submissionSha256: sha256CanonicalJson(state.planSubmission),
      approvalSha256: sha256CanonicalJson(state.planApproval),
      invalidationSha256: sha256CanonicalJson(state.planInvalidation),
    };
    const eligible = cancelMixedPlanState({
      state,
      expectedStateSha256: sha256CanonicalJson(state),
      expectedSubmissionSha256: observation.submissionSha256,
      expectedApprovalSha256: observation.approvalSha256,
      expectedInvalidationSha256: observation.invalidationSha256,
      by: "pipeline-state inspection",
      at: "1970-01-01T00:00:00.000Z",
      reason: "read-only mixed-plan recovery eligibility probe",
    });
    return eligible.ok && !eligible.replay ? observation : null;
  } catch {
    return null;
  }
}

// Inspect observes the same current Plan/Spec authority as the write guard.
// Missing/unreadable paths are explicit null observations, never omitted and
// mistaken for the structural-only "current" projection.
export function inspectPlanLifecycle(dir, state) {
  const submitted = state.planSubmission;
  const authority = state.planApproval?.poGateAuthority;
  const planPath = typeof submitted?.planPath === 'string' ? submitted.planPath : authority?.planPath;
  const specPath = typeof submitted?.specPath === 'string' ? submitted.specPath : authority?.specPath;
  return derivePlanLifecycle(state, {
    ...(typeof planPath === 'string' ? { planSha256: physicalRebindFile(dir, planPath)?.sha256 ?? null } : {}),
    ...(typeof specPath === 'string' ? { specSha256: physicalRebindFile(dir, specPath)?.sha256 ?? null } : {}),
  });
}

// C28 (AC-108): the four statuses of the active feature, read from the package's lifecycle record, the State and the acceptance record through the one vocabulary function.
export function inspectFeatureStatus(dir, state, headOf) {
  const feature = state.activeFeature;
  if (feature === null || typeof feature !== "object" || typeof feature.id !== "string" || typeof feature.planPath !== "string" || isAbsolute(feature.planPath) || feature.planPath.split(/[\\/]/u).includes("..")) return null;
  let packageState = null;
  try { const value = JSON.parse(readFileSync(join(dir, dirname(feature.planPath), "lifecycle.json"), "utf8")).state; packageState = typeof value === "string" ? value : null; } catch { packageState = null; }
  let acceptedCandidate = null;
  try { acceptedCandidate = readAcceptanceRecord(dir, feature.id)?.candidate ?? null; } catch { acceptedCandidate = null; }
  // HEAD is read only when an acceptance exists to compare it with (a project without one is never probed).
  const head = acceptedCandidate === null ? null : headOf(dir);
  return featureStatusVocabulary({ packageState, phase: feature.phase ?? null, resultBound: state.continuity?.authority ? state.continuity.authority.result != null : null, acceptedCandidate, headCandidate: head === null ? null : head?.ok === true ? head.commit : "" });
}

function legacyRegularArtifact(dir, artifact, expectedPath, expectedSha) {
  if (!artifact || artifact.path !== expectedPath || artifact.sha256 !== expectedSha) return false;
  const absolute = resolve(dir, artifact.path);
  if (relative(resolve(dir), absolute).startsWith(`..${sep}`) || !absolute.startsWith(`${resolve(dir)}${sep}`)) return false;
  try {
    const st = lstatSync(absolute);
    if (!st.isFile()) return false;
    return sha256Bytes(readFileSync(absolute)) === expectedSha;
  } catch { return false; }
}

function exactLegacyRequest(request) {
  return request && typeof request === "object" && !Array.isArray(request)
    && Object.keys(request).length === 6
    && ["expectedRevision", "currentPrd", "spec", "result", "closeEvidence", "history"]
      .every((key) => Object.prototype.hasOwnProperty.call(request, key));
}

function legacyGitObservation(dir, deps = {}) {
  if (deps.legacyGitObservation) return deps.legacyGitObservation(dir);
  let lsRemoteEnv;
  const getLsRemoteEnv = () => {
    if (lsRemoteEnv === undefined) {
      const configuredSshCommand = (process.env.GIT_SSH_COMMAND || process.env.GIT_SSH) ? null : readConfiguredSshCommand(dir);
      lsRemoteEnv = nonInteractiveLsRemoteEnv(process.env, { configuredSshCommand });
    }
    return lsRemoteEnv;
  };
  const runGit = (args) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", timeout: args[0] === "ls-remote" ? 30_000 : 5_000, ...(args[0] === "ls-remote" ? { env: getLsRemoteEnv() } : {}) });
    return isSuccessfulSpawn(r) ? r.stdout.trim() : null;
  };
  const tagObject = runGit(["rev-parse", "v0.4.6^{tag}"]);
  const head = runGit(["rev-parse", "HEAD"]);
  const commit = runGit(["rev-parse", "v0.4.6^{}"]);
  const tree = commit ? runGit(["rev-parse", `${commit}^{tree}`]) : null;
  const remote = runGit(["ls-remote", "origin", "refs/heads/main"]);
  const remoteTag = runGit(["ls-remote", "origin", "refs/tags/v0.4.6"]);
  const remoteTagDeref = runGit(["ls-remote", "origin", "refs/tags/v0.4.6^{}"]);
  const historicalRaw = spawnSync("git", ["show", "7a62a4ef9febba844cf5be8a659177b37c6a5:specs/2026-07-25-codex-onboarding-0.4.5/prd_codex-onboarding-0.4.5.md"], { cwd: dir, encoding: null, timeout: 5_000 });
  return { tagObject, head, commit, tree, remoteCommit: remote ? remote.split(/\s+/)[0] : null,
    remoteTagObject: remoteTag ? remoteTag.split(/\s+/)[0] : null,
    remoteTagCommit: remoteTagDeref ? remoteTagDeref.split(/\s+/)[0] : null,
    historicalPrdSha256: isSuccessfulSpawn(historicalRaw) ? sha256Bytes(historicalRaw.stdout) : null };
}

function validateLegacyAdoptionEnvironment(dir, state, request, deps = {}) {
  const authority = state.planApproval?.poGateAuthority;
  const af = state.activeFeature;
  const a = LEGACY_ADOPTION;
  const authorityKeys = ["schema","humanFacing","sourceSha256","runtimeSha256","receiptSha256","repositoryFingerprint","planPath","planSha256","specPath","specSha256"];
  const rootKeys = ["schema","activeFeature","planApproved","updatedAt","planApproval","continuity"];
  if (Object.keys(state).length !== rootKeys.length || !rootKeys.every((key) => Object.hasOwn(state, key))) return { ok: false, code: "CS-LEGACY-ROOT" };
  if (!exactObjectKeys(af, ["id","planPath","phase"])
    || !exactObjectKeys(state.planApproval, ["schema","approvedBy","approvedAt","specBoundBy","specBoundAt","poGateAuthority"])) return { ok: false, code: "CS-LEGACY-ROOT" };
  if (state.schema !== SCHEMA_ID || !af || af.id !== a.featureId
    || af.planPath !== a.currentPrdPath || af.phase !== "implementation" || state.planApproved !== true
    || !authority || Object.keys(authority).length !== authorityKeys.length || !authorityKeys.every((key) => Object.hasOwn(authority, key))
    || state.updatedAt !== "2026-07-26T14:08:37.500Z"
    || state.planApproval.schema !== "pipeline.plan-approval.v2"
    || state.planApproval.approvedBy !== "PO" || state.planApproval.approvedAt !== "2026-07-26T14:08:37.500Z"
    || state.planApproval.specBoundBy !== "PO" || state.planApproval.specBoundAt !== "2026-07-26T14:08:37.500Z"
    || authority.schema !== "pipeline.po-gate-authority.v2" || authority.humanFacing !== "en"
    || authority.sourceSha256 !== "2a0f69551b46963d6d49ef0faaf9db5c28d27c4f681a9d4dd0be1a81b297da10"
    || authority.runtimeSha256 !== "071b0236f6054bbeea2140830320a88d1c6a9e733d7294ad0bb976fd2e28c897"
    || authority.receiptSha256 !== "c4fc5171dc507a81908b30137bbf537355626f957d1ccbb9bee3a8ae9db02aa2"
    || authority.repositoryFingerprint !== "6af2655d04c85a0e2faff67dedc2116a845874502dbe31c20e4c28372ea7885f"
    || authority.planPath !== af.planPath || authority.planSha256 !== a.currentPrdSha256
    || authority.specPath !== a.specPath
    || authority.specSha256 !== a.specSha256
    || ![authority.sourceSha256, authority.runtimeSha256, authority.receiptSha256, authority.repositoryFingerprint, authority.planSha256, authority.specSha256].every((v) => SHA256_RE.test(v))) return { ok: false, code: "CS-LEGACY-ROOT" };
  const req = request || {};
  if (!exactLegacyRequest(req)) return { ok: false, code: "CS-LEGACY-REQUEST" };
  if (!legacyRegularArtifact(dir, req.currentPrd, a.currentPrdPath, a.currentPrdSha256)
    || !legacyRegularArtifact(dir, req.spec, a.specPath, a.specSha256)
    || !legacyRegularArtifact(dir, req.result, a.resultPath, a.resultSha256)
    || !legacyRegularArtifact(dir, req.closeEvidence, a.closeEvidencePath, a.closeEvidenceSha256)) return { ok: false, code: "CS-LEGACY-ARTIFACT" };
  const historical = req.history;
  if (!exactObjectKeys(historical, ["commit", "path", "sha256"])
    || historical.commit !== a.historicalPrdCommit || historical.path !== a.currentPrdPath || historical.sha256 !== a.prdSha256) return { ok: false, code: "CS-LEGACY-HISTORY" };
  const observed = legacyGitObservation(dir, deps);
  // The candidate checkout may legitimately be ahead of the released v0.4.6
  // commit.  The adoption proof binds the tag, dereferenced tag, tree, remote
  // branch/tag observations and historical PRD -- not the candidate HEAD.
  if (!observed || observed.tagObject !== a.releaseTagObject || observed.commit !== a.releaseCommit || observed.tree !== a.releaseTree || observed.remoteCommit !== a.releaseCommit || observed.remoteTagObject !== a.releaseTagObject || observed.remoteTagCommit !== a.releaseCommit || observed.historicalPrdSha256 !== a.prdSha256) return { ok: false, code: "CS-LEGACY-RELEASE" };
  return { ok: true, observed };
}

function buildLegacyAdoptionPlan(dir, request, deps, existing) {
  const proposal = planLegacyContinuityAdoption(existing.state.continuity, request);
  if (!proposal.ok) return proposal;
  const environment = validateLegacyAdoptionEnvironment(dir, existing.state, request, deps);
  if (!environment.ok) return environment;
  const payload = {
    schema: "pipeline.continuity-result-adoption-plan.v0",
    root: realpathSync(dir),
    stateSha256: sha256Bytes(existing.raw),
    stateUpdatedAt: existing.state.updatedAt ?? null,
    expectedRevision: existing.state.continuity.revision,
    request,
    artifacts: { currentPrd: request.currentPrd, spec: request.spec, result: request.result, closeEvidence: request.closeEvidence, history: request.history },
    release: environment.observed,
  };
  return { ok: true, payload, planSha256: sha256Bytes(JSON.stringify(payload)) };
}

export function runLegacyAdoptionCommand(sub, flags, deps) {
  const dir = deps.dir;
  const existing = readStateRaw(dir);
  if (existing.status !== "ok" || !existing.state.continuity) {
    console.error("Error: legacy continuity adoption requires a valid active continuity state.");
    return 2;
  }
  if (isBlank(flags["request-file"])) {
    console.error(`Error: ${sub} requires --request-file <repo-relative-json>.`);
    return 2;
  }
  const request = readContinuityRequest(dir, flags["request-file"]);
  if (!request.ok || !request.value || typeof request.value !== "object") {
    console.error("Error: legacy adoption request refused.");
    return 2;
  }
  const planned = buildLegacyAdoptionPlan(dir, request.value, deps, existing);
  if (!planned.ok) { console.error(`Error: legacy adoption refused (${planned.code}); zero mutation.`); return 2; }
  const planPayload = planned.payload;
  const planSha256 = planned.planSha256;
  if (sub === "continuity-adoption-plan") {
    console.log(JSON.stringify({ ...planPayload, planSha256, applyAction: {
      executable: process.execPath, argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "continuity-adoption-apply", "--request-file", flags["request-file"], "--plan-sha256", planSha256, "--activate"], mutation: true, requiresConfirmation: true, requiresHostBoundary: true,
    } }, null, 2));
    return 0;
  }
  if (!Object.hasOwn(flags, "activate") || flags["plan-sha256"] !== planSha256) {
    console.error("Error: legacy adoption apply requires the exact plan digest and --activate confirmation.");
    return 2;
  }
  const lock = acquireContinuityLock(dir, flags["lock-token"] ?? LEGACY_WRITER_LOCK_TOKEN, deps);
  if (!lock.ok) { console.error(`Error: continuity writer refused (${lock.code}).`); return 2; }
  try {
    const current = readStateRaw(dir);
    if (current.status !== "ok" || !current.state.continuity) { console.error("Error: state changed during adoption; zero mutation."); return 2; }
    const rebuilt = buildLegacyAdoptionPlan(dir, request.value, deps, current);
    if (!rebuilt.ok || rebuilt.planSha256 !== planSha256) { console.error("Error: legacy adoption plan is stale; zero mutation."); return 2; }
    const applied = applyLegacyContinuityAdoption(current.state.continuity, request.value, current.state.activeFeature?.id);
    if (!applied.ok) { console.error(`Error: legacy adoption refused (${applied.code}); zero mutation.`); return 2; }
    const writeUpdatedAt = deps.now?.() ?? new Date().toISOString();
    const expectedPostimage = clearGateEstimateForMutation({ ...current.state, continuity: applied.state, updatedAt: writeUpdatedAt });
    const written = psFacadeOps.atomicWriteContinuityState(dir, expectedPostimage, lock, deps);
    if (!written.ok) {
      if (written.committed === false) console.error(`Error: legacy adoption refused before commit (${written.code}); zero mutation.`);
      else if (written.committed === true) console.error(`Error: legacy adoption committed but directory durability is indeterminate (${written.code}); inspect before retry.`);
      else console.error(`Error: legacy adoption commit disposition is indeterminate (${written.code}); inspect before retry.`);
      return 2;
    }
    const persisted = deps.readLegacyAdoptionPostimage?.(dir) ?? readStateRaw(dir);
    if (persisted.status !== "ok" || !sameJson(persisted.state, expectedPostimage)) {
      console.error("Error: legacy adoption postimage could not be freshly validated; persisted outcome is unresolved. Inspect before retry.");
      return 2;
    }
    console.log(`${applied.code}: continuity revision ${applied.state.revision} written.`);
    return 0;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

// ---- Closed lossless Result.md/result.md authority rebind (AC-047-151--154) ----

export function resultRebindCandidates(dir, prdPath) {
  if (typeof prdPath !== "string" || !/^specs\/[A-Za-z0-9._:-]+\/prd_[A-Za-z0-9._:-]+\.md$/u.test(prdPath)) return null;
  const base = dirname(prdPath).split(sep).join("/");
  const upper = physicalRebindFile(dir, `${base}/Result.md`);
  const lower = physicalRebindFile(dir, `${base}/result.md`);
  if (upper === null || lower === null || upper.path === lower.path
    || upper.identity.dev === lower.identity.dev && upper.identity.ino === lower.identity.ino) return null;
  return { upper, lower };
}

export function resultRebindInventory(dir, state, prd, spec) {
  const continuity = state.continuity;
  const bindings = [];
  const add = (artifact, status, detail = undefined) => bindings.push({ artifact, status, ...(detail === undefined ? {} : { detail }) });
  const submission = state.planSubmission;
  if (submission === undefined) add("planSubmission", "not-present");
  else if (submission?.planPath === prd.path && submission?.planSha256 === prd.sha256 && submission?.specPath === spec.path && submission?.specSha256 === spec.sha256) add("planSubmission", "validated-immutable");
  else add("planSubmission", "rejected", "direct PRD/Spec binding is stale or unknown");
  const approval = state.planApproval;
  if (approval === undefined) add("planApproval", "not-present");
  else if (approval?.poGateAuthority?.planPath === prd.path && approval?.poGateAuthority?.planSha256 === prd.sha256 && approval?.poGateAuthority?.specPath === spec.path && approval?.poGateAuthority?.specSha256 === spec.sha256) add("planApproval", "validated-immutable");
  else add("planApproval", "rejected", "direct PRD/Spec binding is stale or unknown");
  if (continuity.authority.prd.path === prd.path && continuity.authority.prd.sha256 === prd.sha256 && continuity.authority.spec.path === spec.path && continuity.authority.spec.sha256 === spec.sha256) add("continuity.authority.prd-spec", "validated-immutable");
  else add("continuity.authority.prd-spec", "rejected", "direct PRD/Spec binding is stale or unknown");
  const manifestPath = `${dirname(prd.path).split(sep).join("/")}/lifecycle.json`;
  const manifest = physicalRebindFile(dir, manifestPath);
  if (manifest === null) {
    try { lstatSync(resolve(dir, manifestPath)); add("lifecycle.json", "rejected", "optional direct package binding is unsafe"); }
    catch { add("lifecycle.json", "not-present"); }
  } else {
    const checked = validateFeaturePackage(dir, manifestPath);
    add("lifecycle.json", "rejected", checked.ok ? "case collision is incompatible with package topology" : "optional direct package binding is invalid");
  }
  return bindings;
}

function resultRebindEligible(state, prd, spec, target, candidates) {
  const continuity = state?.continuity;
  const lifecycle = derivePlanLifecycle(state, { planSha256: prd.sha256, specSha256: spec.sha256 });
  if (!state?.activeFeature || state.schema !== SCHEMA_ID || state.gateEstimate !== undefined || !lifecycle.ok || lifecycle.status !== "implementing" || !validateContinuityState(continuity, state.activeFeature.id).ok || continuity.featureId !== state.activeFeature.id || continuity.queueHead === null || continuity.queueHead.dispatch !== null || continuity.blocker !== null || continuity.acknowledgedFinal !== null || continuity.recovery !== null || continuity.decisionTxn !== null || continuity.closeTransition != null || continuity.revision >= Number.MAX_SAFE_INTEGER || continuity.authority.result === null || state.activeFeature.planPath !== prd.path || target.path === continuity.authority.result.path) return false;
  const current = continuity.authority.result.path === candidates.upper.path ? candidates.upper : continuity.authority.result.path === candidates.lower.path ? candidates.lower : null;
  return current !== null && continuity.authority.result.sha256 === current.sha256;
}

function resultRebindNextState(state, target, updatedAt) {
  const next = structuredClone(state);
  next.continuity.revision += 1;
  next.continuity.authority.result = { path: target.path, sha256: target.sha256 };
  next.continuity.resume = { ...next.continuity.resume, sourceRevision: next.continuity.revision };
  next.updatedAt = updatedAt;
  return next;
}

function buildResultRebindPlan(dir, existing, selectedPath, updatedAt) {
  if (existing.status !== "ok" || !canonicalIso(updatedAt) || typeof selectedPath !== "string") return { ok: false, code: "PS-RESULT-REBIND-STATE" };
  const state = existing.state;
  const stateFile = physicalRebindFile(dir, stateRelativePath(dir));
  if (stateFile === null || stateFile.sha256 !== sha256Bytes(existing.raw)) return { ok: false, code: "PS-RESULT-REBIND-STATE-IDENTITY" };
  const prd = physicalRebindFile(dir, state?.continuity?.authority?.prd?.path);
  const spec = physicalRebindFile(dir, state?.continuity?.authority?.spec?.path);
  if (prd === null || spec === null) return { ok: false, code: "PS-RESULT-REBIND-AUTHORITY" };
  let prdText;
  try { prdText = new TextDecoder("utf-8", { fatal: true }).decode(prd.bytes); } catch { return { ok: false, code: "PS-RESULT-REBIND-PRD-MARKER" }; }
  const marker = rebindMarker(prdText);
  if (marker === null || marker.digest !== spec.sha256) return { ok: false, code: "PS-RESULT-REBIND-PRD-MARKER" };
  const candidates = resultRebindCandidates(dir, prd.path);
  if (candidates === null) return { ok: false, code: "PS-RESULT-REBIND-COLLISION" };
  const target = selectedPath === candidates.upper.path ? candidates.upper : selectedPath === candidates.lower.path ? candidates.lower : null;
  if (target === null) return { ok: false, code: "PS-RESULT-REBIND-TARGET" };
  const inventory = resultRebindInventory(dir, state, prd, spec);
  if (inventory.some((entry) => entry.status === "rejected")) return { ok: false, code: "PS-RESULT-REBIND-AUTHORITY-CLOSURE", inventory };
  if (!resultRebindEligible(state, prd, spec, target, candidates)) return { ok: false, code: "PS-RESULT-REBIND-CONTINUITY", inventory };
  const nextState = resultRebindNextState(state, target, updatedAt);
  if (!validateContinuityState(nextState.continuity, state.activeFeature.id).ok) return { ok: false, code: "PS-RESULT-REBIND-POSTIMAGE", inventory };
  const payload = {
    schema: RESULT_REBIND_PLAN_SCHEMA, root: realpathSync(resolve(dir)), featureId: state.activeFeature.id,
    selectedAuthorityTarget: { path: target.path, sha256: target.sha256, identity: target.identity }, authorityClosure: inventory,
    preimage: { state: { sha256: sha256Bytes(existing.raw), identity: stateFile.identity, updatedAt: state.updatedAt ?? null }, continuity: { revision: state.continuity.revision, authority: state.continuity.authority, resume: state.continuity.resume }, prd: { path: prd.path, sha256: prd.sha256, identity: prd.identity, technicalSpecSha256: marker.digest }, spec: { path: spec.path, sha256: spec.sha256, identity: spec.identity }, resultCandidates: [candidates.upper, candidates.lower].map((candidate) => ({ path: candidate.path, sha256: candidate.sha256, identity: candidate.identity })) },
    postimage: { stateSha256: sha256Bytes(Buffer.from(JSON.stringify(nextState, null, 2) + "\n", "utf8")), revision: nextState.continuity.revision, updatedAt, authorityResult: nextState.continuity.authority.result, resume: nextState.continuity.resume },
    assurance: { regularFilesOnly: true, singleLinkOnly: true, resultFilesUntouched: true, archiveMoveDelete: false },
  };
  return { ok: true, payload, planSha256: sha256CanonicalJson(payload), nextState };
}

function parseResultRebindPlan(argv) {
  const parsed = parseExactFlags(argv, new Set(["result-path"]));
  return parsed.ok && typeof parsed.value["result-path"] === "string" && !isBlank(parsed.value["result-path"]) ? parsed.value["result-path"] : null;
}

function parseResultRebindApply(argv) {
  if (argv.length !== 15 || argv[0] !== "--feature-id" || isBlank(argv[1]) || argv[2] !== "--result-path" || isBlank(argv[3]) || argv[4] !== "--expected-revision" || !parseExpectedRevision(argv[5]).ok || argv[6] !== "--expected-state-sha256" || !SHA256_RE.test(argv[7]) || argv[8] !== "--expected-post-state-sha256" || !SHA256_RE.test(argv[9]) || argv[10] !== "--updated-at" || !canonicalIso(argv[11]) || argv[12] !== "--plan-sha256" || !SHA256_RE.test(argv[13]) || argv[14] !== "--activate") return null;
  return { featureId: argv[1], resultPath: argv[3], expectedRevision: Number(argv[5]), expectedStateSha256: argv[7], expectedPostStateSha256: argv[9], updatedAt: argv[11], planSha256: argv[13] };
}

export function runResultRebindCommand(sub, rest, deps) {
  if (sub === "continuity-result-rebind-plan") {
    const selectedPath = parseResultRebindPlan(rest);
    if (selectedPath === null) { console.error("Error: Result rebind plan requires exactly --result-path <explicit Result.md|result.md target>."); return 2; }
    const planned = buildResultRebindPlan(deps.dir, readStateRaw(deps.dir), selectedPath, deps.now());
    if (!planned.ok) { console.error(`Error: Result rebind plan refused (${planned.code}); zero mutation.`); return 2; }
    const writer = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    console.log(JSON.stringify({ ...planned.payload, planSha256: planned.planSha256, applyAction: { executable: process.execPath, argv: [writer, "continuity-result-rebind-apply", "--feature-id", planned.payload.featureId, "--result-path", selectedPath, "--expected-revision", String(planned.payload.preimage.continuity.revision), "--expected-state-sha256", planned.payload.preimage.state.sha256, "--expected-post-state-sha256", planned.payload.postimage.stateSha256, "--updated-at", planned.payload.postimage.updatedAt, "--plan-sha256", planned.planSha256, "--activate"], mutation: true, requiresConfirmation: true, executionBoundary: "host-authorized-wsl", expected: { schema: RESULT_REBIND_APPLY_SCHEMA, statuses: ["applied", "replayed"] } } }, null, 2));
    return 0;
  }
  const apply = parseResultRebindApply(rest);
  if (apply === null) { console.error("Error: Result rebind apply requires the complete returned action and --activate confirmation."); return 2; }
  const lock = acquireContinuityLock(deps.dir, RESULT_REBIND_LOCK_TOKEN, deps);
  if (!lock.ok) { console.error(`Error: Result rebind apply refused (${lock.code}); zero mutation.`); return 2; }
  try {
    const current = readStateRaw(deps.dir);
    if (current.status !== "ok") { console.error("Error: Result rebind State is unavailable or malformed; zero mutation."); return 2; }
    if (sha256Bytes(current.raw) === apply.expectedPostStateSha256) {
      const prd = physicalRebindFile(deps.dir, current.state.continuity?.authority?.prd?.path);
      const candidates = prd === null ? null : resultRebindCandidates(deps.dir, prd.path);
      if (current.state.activeFeature?.id !== apply.featureId || current.state.updatedAt !== apply.updatedAt || current.state.continuity?.revision !== apply.expectedRevision + 1 || current.state.continuity?.authority?.result?.path !== apply.resultPath || candidates === null || ![candidates.upper, candidates.lower].some((candidate) => candidate.path === apply.resultPath && candidate.sha256 === current.state.continuity.authority.result.sha256)) { console.error("Error: Result rebind replay postimage is invalid; zero mutation."); return 2; }
      console.log(JSON.stringify({ schema: RESULT_REBIND_APPLY_SCHEMA, status: "replayed", featureId: apply.featureId, revision: current.state.continuity.revision, stateSha256: apply.expectedPostStateSha256, result: current.state.continuity.authority.result, mutated: false })); return 0;
    }
    const planned = buildResultRebindPlan(deps.dir, current, apply.resultPath, apply.updatedAt);
    if (sha256Bytes(current.raw) !== apply.expectedStateSha256 || !planned.ok || planned.planSha256 !== apply.planSha256 || planned.payload.featureId !== apply.featureId || planned.payload.preimage.continuity.revision !== apply.expectedRevision || planned.payload.postimage.stateSha256 !== apply.expectedPostStateSha256) { console.error("Error: Result rebind apply inputs are stale or conflicting; zero mutation."); return 2; }
    const before = planned.payload.preimage.resultCandidates;
    const written = psFacadeOps.atomicWriteContinuityState(deps.dir, planned.nextState, lock, deps);
    if (!written.ok) { console.error(`Error: Result rebind State write unresolved (${written.code}); mutation disposition is not success.`); return 2; }
    const persisted = readStateRaw(deps.dir);
    const prd = physicalRebindFile(deps.dir, current.state.continuity.authority.prd.path);
    const after = prd === null ? null : resultRebindCandidates(deps.dir, prd.path);
    const unchanged = after !== null && before.every((entry) => [after.upper, after.lower].some((candidate) => candidate.path === entry.path && candidate.sha256 === entry.sha256 && sameJson(candidate.identity, entry.identity)));
    if (persisted.status !== "ok" || sha256Bytes(persisted.raw) !== apply.expectedPostStateSha256 || !sameJson(persisted.state, planned.nextState) || !unchanged) { console.error("Error: Result rebind postimage readback is unresolved; inspect persisted State before retry."); return 2; }
    console.log(JSON.stringify({ schema: RESULT_REBIND_APPLY_SCHEMA, status: "applied", featureId: apply.featureId, revision: persisted.state.continuity.revision, stateSha256: apply.expectedPostStateSha256, result: persisted.state.continuity.authority.result, mutated: true })); return 0;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

// ---- C28 (AC-108): retire the bound Result of a declined acceptance ----
// The one-shot close asks the human for the acceptance AFTER the Result bootstrap, so every decline happens with a bound Result, and nothing else could
// retire it: the bootstrap requires null, `continuity-result-rebind-*` only switches between Result.md and result.md, and submit-plan refuses
// PLAN-SUBMIT-CONTINUITY-BUSY while one is bound. This pair (modelled on the rebind pair) sets continuity.authority.result to null, keeps the retired binding in
// continuity.resultRetirements and restores result.md to the text the bootstrap accepts (it refuses a Result that already holds a pipeline-result block).
// The State is written first and the file second; an identical apply replays and completes the file step.

export const RESULT_RETIRE_PLAN_SCHEMA = "pipeline.continuity-result-retire-plan.v1";

export const RESULT_RETIRE_APPLY_SCHEMA = "pipeline.continuity-result-retire-apply.v1";

export const RESULT_RETIRE_LOCK_TOKEN = "pipeline-result-retire-v1";

export const RESULT_RETIRE_REASON = "declined-acceptance";

const DECLINE_RECORD_MARKER = "<!-- close-decline:begin -->";

export function resultRetireDeclineRecord(dir, featureId, declinePath) {
  const prefix = `specs/${featureId}/evidence/`;
  if (typeof declinePath !== "string" || !declinePath.startsWith(prefix) || !/^human-decline-[0-9a-f]{12}-[0-9a-f]{8}\.md$/u.test(declinePath.slice(prefix.length))) return null;
  const file = physicalRebindFile(dir, declinePath);
  return file === null || !file.bytes.toString("utf8").includes(DECLINE_RECORD_MARKER) ? null : { path: file.path, sha256: file.sha256 };
}

export function caseMigrationNextState(state, target, updatedAt) {
  return resultRebindNextState(state, target, updatedAt);
}

export function canonicalResultBootstrapBytes() {
  return Buffer.from(`${RESULT_RECONCILIATION_FENCE}\`\`\`pipeline-result\n{"courseDecisionIntents":[],"courseDecisionReceipts":[],"decisionBriefs":[],"finalIntegrations":[]}\n\`\`\`\n`, "utf8");
}

const TECHNICAL_SPEC_MARKER_RE = /^<!-- technical-spec-sha256: ([a-f0-9]{64}) -->$/gmu;

export function rebindMarker(text) {
  const markers = [...text.matchAll(TECHNICAL_SPEC_MARKER_RE)];
  return markers.length === 1 ? { digest: markers[0][1], index: markers[0].index, length: markers[0][0].length } : null;
}

export function canonicalIso(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

/**
 * Resolve the invoking runner for the rebind-apply recovery (ADR-0051 class)
 * at this CLI entry boundary: an explicit --runner (already validated by
 * parsePoRebindApply) always wins; absent one, the ambient CLAUDECODE /
 * ANTIGRAVITY_AGENT / AI_AGENT / CODEX_SESSION_ID / CODEX_THREAD_ID markers
 * are the legitimate source here,
 * mirroring worktree-create.mjs's resolveRunner. The in-transaction V4
 * inspection itself never reads the environment -- it only receives this
 * already-resolved value.
 *
 * Fails closed (backlog/items/2026-08-30-runner-fallback-defaults-to-codex-
 * without-explicit-signal.md): when none of --runner / CLAUDECODE /
 * ANTIGRAVITY_AGENT / AI_AGENT / CODEX_SESSION_ID / CODEX_THREAD_ID is present, this is a human typing the
 * command directly in a plain terminal, not one of the three supported AI
 * runners -- returning a silent "codex" default here mis-attributed that
 * human to the wrong runner with no warning. All three call sites resolve
 * this BEFORE any state mutation (either before acquireContinuityLock, or
 * inside a try/finally whose finally always releases the lock), so refusing
 * here is safe: zero mutation, lock released normally, no legitimate
 * automated caller depended on the old "codex" fallback (every AI runner
 * path already sets one of the three env markers).
 */
export function resolvePoRebindRunner(explicitRunner, env) {
  if (explicitRunner) return { ok: true, runner: explicitRunner };
  if (env.CLAUDECODE === "1") return { ok: true, runner: "claude" };
  if (env.ANTIGRAVITY_AGENT === "1" || env.AI_AGENT === "antigravity") return { ok: true, runner: "antigravity" };
  if (["CODEX_SESSION_ID", "CODEX_THREAD_ID"].some((key) => typeof env[key] === "string" && env[key].trim().length > 0)) {
    return { ok: true, runner: "codex" };
  }
  return { ok: false, code: "PO-REBIND-RUNNER-UNKNOWN" };
}

function designWorkflowApprovalProofPath(requestPath) {
  const name = typeof requestPath === "string" ? requestPath.slice("scratch/".length) : "";
  if (!/^design-workflow-approval-request-[a-f0-9]{64}\.json$/u.test(name)) return null;
  return `scratch/${name.replace("request-", "proof-")}`;
}

export function observeDesignWorkflowSignatureApproval({ dir, presentation, submission, authority, deps = {} }) {
  const requestPath = presentation?.designWorkflowApprovalRequestPath;
  const proofPath = designWorkflowApprovalProofPath(requestPath);
  if (proofPath === null) return { ok: false, code: "DWP-APPROVAL-REQUEST-PATH" };
  const request = readPhysicalScratchJson(dir, requestPath);
  const proof = readPhysicalScratchJson(dir, proofPath);
  if (request === null || proof === null) return { ok: false, code: "DWP-APPROVAL-PROOF-UNAVAILABLE", requestPath, proofPath };
  const policy = (deps.readCriticalHumanProofPolicy ?? readCriticalHumanProofPolicy)(dir);
  if (!policy?.ok) return { ok: false, code: policy?.code ?? "DWP-APPROVAL-TRUST-POLICY" };
  const anchors = policy.trustAnchors ?? (policy.trustAnchor === null ? [] : [policy.trustAnchor]);
  const verified = verifyDesignWorkflowPackageApproval({
    repoRoot: dir,
    request,
    proof,
    anchors,
    packagePath: presentation.designWorkflowPackagePath,
    featureId: submission.featureId,
    planPath: authority.planPath,
    planSha256: authority.planSha256,
    specPath: authority.specPath,
    specSha256: authority.specSha256,
    readCandidate: () => designWorkflowGitCandidate(dir, deps),
    trustedAdvisorExecutablePath: deps.trustedAdvisorExecutablePath,
    allowUnrelatedCommits: true,
  });
  return verified.ok
    ? { ...verified, requestPath, proofPath }
    : { ...verified, requestPath, proofPath };
}
