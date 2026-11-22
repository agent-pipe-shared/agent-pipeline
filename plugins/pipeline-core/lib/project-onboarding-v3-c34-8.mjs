// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-c34-8" (layer 7), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyOnboardingKickoff, applyOnboardingKickoffPromotion, planOnboardingKickoff, planOnboardingKickoffPromotion, readOnboardingIntakeCheckpoint, reconstructOnboardingKickoffPlan, reconstructOnboardingKickoffPromotionPlan } from "./onboarding-continuity.mjs";
import { initialAnswersReceipt } from "./project-onboarding-v3-author-identity.mjs";
import { correctPromotedLanguage, correctSeededKickoffLanguage, regenerateRuntimeProjection } from "./onboarding-language-correction.mjs";
import { checkVerifyContractConfigured } from "./push-gate-satisfiability-core.mjs";
import { CRITICAL_HUMAN_PROOF_POLICY_PATH, CRITICAL_HUMAN_PROOF_POLICY_V3 } from "./critical-human-proof-policy.mjs";
import { observeGovernanceScope } from "./governance-scope.mjs";
import { readAnsweredIntakeValues, reaskViolations } from "./answered-intake-values.mjs";
import { ONBOARDING_SCRIPT, SCHEMA, commandAction, deps, directoryIdentity, observeLocalTrustAnchorPointer, safePath, safeRoot, sha256 } from "./project-onboarding-v3-core.mjs";
import { ONBOARDING_INIT_DRIVER, REMOTE_ADOPTION_PLAN_SCHEMA, initializeKickoffPoProfile, machinePushApprovalPreference, physicalTreeSnapshot, requireRunner } from "./project-onboarding-v3-c34-1.mjs";
import { activePushApprovalMode, sameDirectoryIdentity } from "./project-onboarding-v3-c34-2.mjs";
import { gitCapability } from "./project-onboarding-v3-c34-3.mjs";
import { TRUST_ANCHOR_DIRECTORY_PLACEHOLDER, TRUST_ANCHOR_EXISTING_KEY_PLACEHOLDER, TRUST_ANCHOR_HUMAN_NAME_PLACEHOLDER, TRUST_ANCHOR_MODE_PLACEHOLDER, detectVerifyCommandCandidate, verifyCommandInput } from "./project-onboarding-v3-c34-4.mjs";
import { PORTABLE_APPLY_IDENTITY_ASK_STATUSES, collectInitialAnswersAction, collectProjectAttributesGapAction, collectProjectIgnoreGapAction, collectPushApprovalPreferenceAction, defaultPoKeyDirectoryHint, missingProjectAttributeLines, missingProjectIgnorePatterns, readProjectAttributesText, readProjectIgnoreText, remoteAdoptionBranch, remoteAdoptionDiagnostic, samePhysicalTree, unresolvedMachinePushApprovalSetup, validRemoteAdoptionRequest } from "./project-onboarding-v3-c34-5.mjs";
import { KICKOFF_PLAN_ADMITTED_STATUSES, remoteAdoptionTarget, runRemoteGit } from "./project-onboarding-v3-c34-6.mjs";
import { ENROLLMENT_GIT_CREATION_SCHEMA, observeRemoteBranch, ownedWorktreeSnapshot, remoteAdoptionPlanDigest, v4Inspection, withPendingAuthorIdentityAsk } from "./project-onboarding-v3-c34-7.mjs";

/**
 * Plan an explicit existing-remote branch adoption.  This is intentionally a
 * read-only remote observation: it does not seed authority, initialize Git,
 * create kickoff/cleanup state, or materialize any runtime target.
 */
export function planProjectRemoteAdoptionV4({ rootDir = process.cwd(), remote, ref, deps: overrides = {} } = {}) {
  const fs = deps(overrides);
  const invalid = validRemoteAdoptionRequest(remote, ref);
  if (invalid) return { schema: REMOTE_ADOPTION_PLAN_SCHEMA, status: "invalid-request", root: null, diagnostics: [remoteAdoptionDiagnostic("invalid_request", invalid, "provide --remote and one existing --ref refs/heads/<branch>")], requiresExplicitActivation: true };
  const target = remoteAdoptionTarget(rootDir, fs);
  if (target.status !== "ready") return { schema: REMOTE_ADOPTION_PLAN_SCHEMA, status: target.status, root: target.root, diagnostics: target.diagnostics, requiresExplicitActivation: true };
  const observed = observeRemoteBranch(fs, target.root, remote, ref);
  if (observed.status !== "ready") return { schema: REMOTE_ADOPTION_PLAN_SCHEMA, status: observed.status, root: target.root, diagnostics: observed.diagnostics, requiresExplicitActivation: true };
  const plan = {
    schema: REMOTE_ADOPTION_PLAN_SCHEMA,
    status: "ready",
    root: target.root,
    remote,
    ref,
    branch: remoteAdoptionBranch(ref),
    revision: { oid: observed.oid, sha256: sha256(observed.oid) },
    target: {
      entries: target.entries,
      initializesGit: target.initializesGit,
      protectedPaths: target.protectedPaths,
      controlIdentities: target.controlIdentities,
      neverMoves: [".agents", ".codex"],
    },
    authority: { status: "deferred-until-exact-branch-checkout" },
    requiresExplicitActivation: true,
  };
  plan.planSha256 = remoteAdoptionPlanDigest(plan);
  plan.applyAction = {
    ...commandAction([ONBOARDING_SCRIPT, "adopt-remote", "apply", "--root", plan.root, "--remote", remote, "--ref", ref, "--plan-sha256", plan.planSha256, "--activate"], true, true, SCHEMA, ["ready", "migration-required", "runtime-initialization-required", "runtime-attestation-required", "restart-required", "kickoff-required", "remote-adoption-rolled-back", "remote-adoption-recovery-required"]),
    requiresHostBoundary: true,
  };
  return plan;
}

function rollbackRemoteAdoption(root, worktree, gitIdentity, gitTree, fs) {
  try {
    const current = ownedWorktreeSnapshot(root, fs);
    if (JSON.stringify(current) !== JSON.stringify(worktree)) throw new Error("remote worktree changed identity before rollback");
    for (const row of [...worktree].sort((a, b) => b.path.localeCompare(a.path))) {
      const path = join(root, row.path);
      if (row.kind === "file") fs.unlinkSync(path);
      else fs.rmdirSync(path);
    }
    const gitPath = join(root, ".git");
    if (gitIdentity) {
      if (!sameDirectoryIdentity(gitIdentity, gitPath, fs) || !samePhysicalTree(gitPath, gitTree, fs)) throw new Error("created Git control path changed before rollback");
      fs.rmSync(gitPath, { recursive: true, force: true });
    }
    return null;
  } catch (error) { return error; }
}

/** Apply an exact remote plan and then classify the branch's own authority. */
export function applyProjectRemoteAdoptionV4({ rootDir = process.cwd(), remote, ref, runner, planSha256, activate = false, deps: overrides = {} } = {}) {
  requireRunner(runner, "applyProjectRemoteAdoptionV4");
  if (!activate) return { schema: REMOTE_ADOPTION_PLAN_SCHEMA, status: "activation-required", diagnostics: [remoteAdoptionDiagnostic("activation_required", "remote adoption requires explicit activation", "review the digest-bound adoption plan and pass --activate")] };
  const fs = deps(overrides);
  const plan = planProjectRemoteAdoptionV4({ rootDir, remote, ref, deps: fs });
  if (plan.status !== "ready" || plan.planSha256 !== planSha256) return plan;
  let gitIdentity = null;
  let gitTree = null;
  let worktree = [];
  let checkedOut = false;
  try {
    if (plan.target.initializesGit) {
      runRemoteGit(fs, plan.root, ["init", "--initial-branch=main"]);
      const gitPath = join(plan.root, ".git");
      gitIdentity = directoryIdentity(fs.lstatSync(gitPath));
      if (!gitIdentity) throw new Error("created Git control directory identity is unavailable");
      gitTree = physicalTreeSnapshot(gitPath, fs);
    }
    runRemoteGit(fs, plan.root, ["remote", "add", "origin", plan.remote]);
    if (gitIdentity) gitTree = physicalTreeSnapshot(join(plan.root, ".git"), fs);
    runRemoteGit(fs, plan.root, ["fetch", "--no-tags", "origin", `${plan.ref}:refs/remotes/origin/${plan.branch}`]);
    if (gitIdentity) gitTree = physicalTreeSnapshot(join(plan.root, ".git"), fs);
    const observed = runRemoteGit(fs, plan.root, ["rev-parse", `refs/remotes/origin/${plan.branch}`]).trim();
    if (observed !== plan.revision.oid) throw new Error("fetched remote branch no longer matches the digest-bound plan");
    const names = runRemoteGit(fs, plan.root, ["ls-tree", "-r", "--name-only", plan.revision.oid]).split(/\r?\n/u);
    if (names.some((name) => [".agents", ".codex"].some((reserved) => name === reserved || name.startsWith(`${reserved}/`)))) {
      throw new Error("remote branch contains a reserved control path; adoption never moves .agents or .codex");
    }
    runRemoteGit(fs, plan.root, ["checkout", "--no-track", "-b", plan.branch, plan.revision.oid]);
    checkedOut = true;
    worktree = ownedWorktreeSnapshot(plan.root, fs);
    if (gitIdentity) gitTree = physicalTreeSnapshot(join(plan.root, ".git"), fs);
    runRemoteGit(fs, plan.root, ["branch", "--set-upstream-to", `origin/${plan.branch}`, plan.branch]);
    return v4Inspection(plan.root, fs, "onboarding", runner);
  } catch (error) {
    // An owned, newly-created Git control tree can be removed only when both
    // the checkout tree and Git identity remain exactly the transaction's.
    // Host-owned control mounts are deliberately left for their owner instead
    // of pretending a generic local rollback is safe.
    if (gitIdentity) {
      const rollbackError = rollbackRemoteAdoption(plan.root, worktree, gitIdentity, gitTree, fs);
      if (!rollbackError) return { schema: REMOTE_ADOPTION_PLAN_SCHEMA, status: "remote-adoption-rolled-back", root: plan.root, diagnostics: [remoteAdoptionDiagnostic("remote_adoption_rolled_back", error.message, "the exact transaction was rolled back; run the read-only plan again before retrying")] };
    }
    return {
      schema: REMOTE_ADOPTION_PLAN_SCHEMA,
      status: "remote-adoption-recovery-required",
      root: plan.root,
      diagnostics: [remoteAdoptionDiagnostic("remote_adoption_recovery_required", error.message, "the target or host-owned Git control path changed during adoption; preserve it and use the Git owner recovery path")],
      nextAction: commandAction([ONBOARDING_SCRIPT, "adopt-remote", "plan", "--root", plan.root, "--remote", plan.remote, "--ref", plan.ref], false, false, REMOTE_ADOPTION_PLAN_SCHEMA, ["ready", "target-not-fresh", "remote-unavailable", "remote-ref-unavailable"]),
    };
  }
}

// Sibling of `withPendingAuthorIdentityAsk()` immediately above -- same
// gating shape (local mode, same three resting statuses, same additive-only
// contract), different question. Kept as its own function rather than folded
// into that one: the two asks have unrelated resolutions -- this one is
// pre-filled from a MACHINE-scoped default (`machinePushApprovalPreference()`)
// but confirmed per REPOSITORY every time (PO decision 2026-08-25:
// `pipeline.user.yaml` is repository-scoped config), while author identity
// resolves purely per-repository -- and a shared name would misdescribe
// whichever concern was not in it.
function withPendingPushApprovalSetupAsk(observed, fs) {
  if (observed.repository?.mode !== "local") return observed;
  if (!PORTABLE_APPLY_IDENTITY_ASK_STATUSES.includes(observed.status)) return observed;
  if (initialAnswersReceipt(observed.root, fs) !== null) return observed;
  return { ...observed, pushApprovalSetupAction: collectPushApprovalPreferenceAction(defaultPoKeyDirectoryHint(fs), machinePushApprovalPreference(fs)) };
}

/**
 * Builds the `collect-input` ask for the real verify command, OFFERING
 * `candidate` (from `detectVerifyCommandCandidate()`) for confirmation when
 * one was found -- never silently adopting it, and never inventing one when
 * `candidate` is `null`. This library never writes the answer itself: same
 * asymmetry as `collectAuthorIdentityAction()`/`collectPushApprovalPreferenceAction()`
 * above -- the caller (with the PO present) edits project/pipeline.json's
 * "verify" field after the PO actually confirms or supplies a command. A
 * "defer" reply is a legitimate answer, not a dead end: `UNCONFIGURED_VERIFY`
 * (which fails on purpose) stays in place, and `withPendingVerifyContractAsk()`
 * below additionally records that the push gate is unsatisfiable while it does.
 */
function collectVerifyContractAction(candidate) {
  return {
    kind: "collect-input",
    input: verifyCommandInput(),
    mutation: false,
    requiresConfirmation: false,
    guidance: candidate
      ? `this project's verify command in project/pipeline.json is still the plugin's UNCONFIGURED_VERIFY placeholder, which fails on purpose -- the push gate cannot be satisfied until it is replaced with this project's real verification command. A candidate was detected from ${candidate.source}: "${candidate.command}". Ask the PO to confirm this exact command, or type a different one to use instead, or reply "defer" to leave the placeholder in place for now. Never adopt the candidate silently -- only the PO's own confirmed answer may replace project/pipeline.json's "verify" field, and the placeholder must never be made to pass. Until this is answered and applied, the push gate stays unsatisfiable.`
      : `this project's verify command in project/pipeline.json is still the plugin's UNCONFIGURED_VERIFY placeholder, which fails on purpose -- the push gate cannot be satisfied until it is replaced with this project's real verification command. No obvious candidate (an npm test script, a Makefile "test" target, or a conventional test script) was detected automatically. Ask the PO for the real verification command for this project (for example its test suite), or reply "defer" to leave the placeholder in place for now. Until this is answered and applied, the push gate stays unsatisfiable.`,
    expected: { schema: SCHEMA, statuses: PORTABLE_APPLY_IDENTITY_ASK_STATUSES },
  };
}

// Sibling of `withPendingPushApprovalSetupAsk()`/`withPendingAuthorIdentityAsk()`
// above -- same gating shape, different question. Closes backlog
// pipeline.onboarding-must-elicit-the-real-verify-contract: nothing before
// this ever asked what a project's real verify command is, so the seeded
// `UNCONFIGURED_VERIFY` placeholder (deliberately failing -- see its own
// definition above) stayed in place unnoticed until the push gate discovered
// it, at push time, after a human had already been asked for a signature.
// Reuses `checkVerifyContractConfigured()` (push-gate-satisfiability.mjs)
// rather than re-deriving the placeholder/missing/configured classification
// a second time. Additive only, same as its siblings: never replaces
// `nextAction`, never changes the lifecycle's resting status, and never
// writes project/pipeline.json itself.
function withPendingVerifyContractAsk(observed) {
  if (observed.repository?.mode !== "local") return observed;
  if (!PORTABLE_APPLY_IDENTITY_ASK_STATUSES.includes(observed.status)) return observed;
  // designToImplementationHandoverAction() already publishes this unresolved
  // value as the PRIMARY action with its atomic apply contract. Adding the
  // older side-channel ask as pendingAsks would ask the same answered field
  // twice and, worse, reintroduce its obsolete raw-calibration guidance.
  if (observed.nextAction?.kind === "collect-input"
    && observed.nextAction.input?.name === "verifyCommand") return observed;
  const check = checkVerifyContractConfigured(observed.root);
  if (check.ok) return observed;
  return {
    ...observed,
    verifyContractAction: collectVerifyContractAction(detectVerifyCommandCandidate(observed.root)),
    // Typed, not prose (Acceptance criterion 2): a caller can branch on this
    // field directly rather than pattern-matching `verifyContractAction`'s
    // human-facing guidance text to learn the push gate cannot be satisfied
    // yet.
    verifyContractStatus: check.status,
    pushGateSatisfiable: false,
  };
}

function withPendingAsksSurfacedOnNextAction(observed, fs) {
  const initialAnswersAction = collectInitialAnswersAction(observed, fs);
  const trustSetupBundled = initialAnswersAction !== null
    && observed.trustAnchorGuidanceAction?.applyAction?.argv?.[0] === ONBOARDING_INIT_DRIVER;
  const publicAnchorPlan = observed.trustAnchorGuidanceAction?.kind === "command"
    && observed.trustAnchorGuidanceAction.argv?.[1] === "plan-existing-trust-anchor"
    ? observed.trustAnchorGuidanceAction : null;
  const pendingAsks = [
    initialAnswersAction ?? observed.authorIdentityAction,
    initialAnswersAction === null ? observed.pushApprovalSetupAction : null,
    trustSetupBundled || publicAnchorPlan !== null ? null : observed.trustAnchorGuidanceAction,
    observed.projectIgnoreGapAction,
    observed.projectAttributesGapAction,
  ].filter(Boolean);
  if (observed.nextAction == null) return observed;
  // G15 / D210: a separate intake-consent question must never sit beside the merged first-round
  // ask (Codex publishes it before its first restart): the merged ask already carries the same
  // values, so the primary step becomes the read-only inspect and the driver stops on the one ask.
  const consentSupersededByMergedRound = initialAnswersAction?.precedingApplyAction !== undefined
    && observed.runtime?.firstRestartIntake?.status === "capture-required"
    && observed.nextAction.kind === "collect-input"
    && observed.nextAction.applyAction?.argv?.[1] === "intake-consent-apply";
  // Keep the current genuine primary question. Once answered, the ordinary
  // inspector exposes this read-only plan ahead of the next command. Other
  // unresolved questions still stop the generic driver before any mutation.
  const nextAction = consentSupersededByMergedRound
    ? commandAction([ONBOARDING_SCRIPT, "inspect", "--root", observed.root, "--runner", observed.runner], false, false, SCHEMA, ["intake-required"])
    : initialAnswersAction === null && publicAnchorPlan !== null
      && observed.nextAction.kind === "command" ? publicAnchorPlan : observed.nextAction;
  if (pendingAsks.length === 0 && nextAction === observed.nextAction) return observed;
  return { ...observed, nextAction: { ...nextAction, ...(pendingAsks.length ? { pendingAsks } : {}) } };
}

// True when THIS repository's own committed trust-anchor policy already
// carries the given digest -- read-only. Absent, unreadable or malformed
// resolves to "not confirmed present" (never blocks the guidance on an
// unparseable file; worst case is a redundant, harmless reminder, never a
// false "already done").
function repositoryAlreadyHasTrustAnchor(root, fs, publicKeySha256) {
  const path = safePath(root, CRITICAL_HUMAN_PROOF_POLICY_PATH, fs);
  if (!fs.existsSync(path)) return false;
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(path, "utf8")); } catch { return false; }
  if (parsed?.schema === CRITICAL_HUMAN_PROOF_POLICY_V3 && Array.isArray(parsed.trustAnchors)) {
    return parsed.trustAnchors.some((anchor) => anchor?.publicKeySha256 === publicKeySha256);
  }
  return parsed?.trustAnchor?.publicKeySha256 === publicKeySha256;
}

// A generous single-line bound for a short acknowledgment token ("done",
// "skip", ...) -- this field exists only to close the collect-input action's
// shape consistently with every other one in this file (all require
// minBytes >= 1); the actual deliverable is the guidance text's snippet.
const TRUST_ANCHOR_ACK_MAX_BYTES = 16;

function proposeTrustAnchorMaterializationAction(root, runner) {
  // Planning derives real authority and policy facts in the fixed Source owner.
  // No directory, key bytes or done/skip answer is exposed as a caller selector.
  return commandAction(
    [ONBOARDING_SCRIPT, "plan-existing-trust-anchor", "--root", root, "--runner", runner],
    false, false, "pipeline.existing-public-trust-anchor-materialization.v1", ["planned", "not-required"],
  );
}

// NVA-V6-ANCHORREPORT (backlog: 2026-08-28-a-dead-key-directory-pointer-is-
// permanent-and-silent.md, Direction #1): a recorded `poKeyDirectory` that no
// longer resolves to a readable, well-formed `trust-policy.json` used to
// collapse into the SAME null `detectExistingLocalTrustAnchor()` returns for
// a genuine no-key machine -- so `withPendingTrustAnchorGuidanceAsk()` below
// stayed silent about it exactly as it does for the machine that never had a
// key at all. A dead pointer is a repairable fault, not an absence, and the
// PO cannot repair what they are never told about. Sibling of
// `proposeTrustAnchorMaterializationAction()` above -- same shape
// (informational `collect-input`, `mutation: false`, no `executable`/`argv`,
// nothing this library or an agent could run to repair the pointer itself:
// the PO repairs it themselves, or the existing signed HGO Edit ceremony
// does), distinct guidance text and distinct `input.name` so the two never
// read as the same message.
function proposeTrustAnchorPointerRepairAction(directory) {
  return {
    kind: "collect-input",
    input: {
      name: "trustAnchorPointerRepairAcknowledged",
      encoding: "utf8",
      trim: true,
      minBytes: 1,
      maxBytes: TRUST_ANCHOR_ACK_MAX_BYTES,
      singleLine: true,
      rejectNul: true,
    },
    mutation: false,
    requiresConfirmation: false,
    guidance: `this machine has a signing-key directory recorded (${directory}), but no readable trust-policy.json resolves there -- the directory may no longer exist, or the file inside it may be missing. This is a dead pointer, not the absence of a key: tell the PO exactly this (name the recorded directory) and let them repair it themselves -- recreate the key directory or its trust-policy.json, or re-run \`po-human-approval.mjs setup\` pointing at the correct location; this library never writes to the key directory or to the machine plane's poKeyDirectory on anyone's behalf. Reply with a short acknowledgment ("done" or "skip") once the PO has seen this, whether or not they acted on it now.`,
    expected: { schema: SCHEMA, statuses: PORTABLE_APPLY_IDENTITY_ASK_STATUSES },
  };
}

// Sibling of `proposeTrustAnchorPointerRepairAction()` immediately above --
// same "dead pointer, PO repairs it" framing, but for the OTHER of the two
// fault statuses `observeLocalTrustAnchorPointer()` distinguishes: here the
// directory resolves and `trust-policy.json` parses, but its shape
// (`keyReference`/`publicKeySha256`) is invalid. Kept as a distinct message
// (distinct `input.name`, distinct guidance) rather than folded into the
// broken-pointer text above -- "the file is not there" and "the file is
// there but broken" are different repairs, and merging them would leave the
// PO diagnosing which one applies from a message that no longer says.
function proposeTrustAnchorPolicyRepairAction(directory) {
  return {
    kind: "collect-input",
    input: {
      name: "trustAnchorPolicyRepairAcknowledged",
      encoding: "utf8",
      trim: true,
      minBytes: 1,
      maxBytes: TRUST_ANCHOR_ACK_MAX_BYTES,
      singleLine: true,
      rejectNul: true,
    },
    mutation: false,
    requiresConfirmation: false,
    guidance: `this machine has a signing-key directory recorded (${directory}), and a trust-policy.json file resolves there, but its contents do not parse into a valid trust anchor (a missing or malformed keyReference/publicKeySha256) -- the file exists but is broken, which is a different repair from the file not being there at all. Tell the PO exactly this (name the recorded directory) and let them repair it themselves -- inspect and fix the file, or re-run \`po-human-approval.mjs setup\` to regenerate it; this library never writes to the key directory or to the machine plane's poKeyDirectory on anyone's behalf. Reply with a short acknowledgment ("done" or "skip") once the PO has seen this, whether or not they acted on it now.`,
    expected: { schema: SCHEMA, statuses: PORTABLE_APPLY_IDENTITY_ASK_STATUSES },
  };
}

function trustAnchorSetupInput(name, maxBytes) {
  return {
    name,
    encoding: "utf8",
    trim: true,
    minBytes: 1,
    maxBytes,
    singleLine: true,
    rejectNul: true,
  };
}

function proposeTrustAnchorAbsentGuidanceAction(root, runner) {
  return {
    kind: "collect-input",
    inputs: [
      trustAnchorSetupInput("trustAnchorSetupMode", 8),
      trustAnchorSetupInput("trustAnchorDirectory", 4096),
      trustAnchorSetupInput("trustAnchorHumanName", 512),
      trustAnchorSetupInput("trustAnchorExistingKeyPath", 4096),
    ],
    mutation: false,
    requiresConfirmation: false,
    guidance: `this environment has no recorded PO signing key for the current process's home. The machine plane is <home>/.agent-pipeline/machine.json: WSL and native Windows shells on the same physical box use distinct key pointers. Ask once in this same onboarding round: (1) import an existing PEM key or create a new key, (2) absolute external destination directory, (3) human name for approval attribution. For "existing", also collect the absolute private-key PEM path. For "new", use literal "none" for trustAnchorExistingKeyPath; the attended command prompts locally for the new key's passphrase. Only after PO confirmation of those answers, replace the four applyAction.argv placeholders with exactly them and execute that one returned action through the public onboarding driver. It sets up, verifies machine and repository directory pointers, materializes this repository's first public trust anchor, and re-enters onboarding. It never returns private-key bytes; a different existing repository anchor is refused as a conflict.`,
    applyAction: {
      kind: "command",
      executable: "node",
      argv: [
        ONBOARDING_INIT_DRIVER,
        "--root", root,
        "--runner", runner,
        "--trust-anchor-mode", TRUST_ANCHOR_MODE_PLACEHOLDER,
        "--trust-anchor-directory", TRUST_ANCHOR_DIRECTORY_PLACEHOLDER,
        "--trust-anchor-human-name", TRUST_ANCHOR_HUMAN_NAME_PLACEHOLDER,
        "--trust-anchor-existing-key", TRUST_ANCHOR_EXISTING_KEY_PLACEHOLDER,
      ],
      mutation: true,
      requiresConfirmation: true,
      expected: {
        schema: "pipeline.onboarding-init.v1",
        outcomes: ["ready", "collect-input", "pending-asks"],
      },
    },
    expected: { schema: SCHEMA, statuses: PORTABLE_APPLY_IDENTITY_ASK_STATUSES },
  };
}

// Sibling of `withPendingPushApprovalSetupAsk()` immediately above -- unlike
// that ask (which now fires unconditionally, every repository), this one
// keeps its own gate and fires ONLY once the machine HAS already answered
// (`unresolvedMachinePushApprovalSetup()` false), proposing
// a repository-scoped materialization snippet instead of the machine-scoped
// question -- EXCEPT for the two genuine-absence statuses below, which fire
// regardless of that gate (see their own paragraph).
//
// NVA-V6-ANCHORREPORT: reads `observeLocalTrustAnchorPointer()` directly
// (not the thin `detectExistingLocalTrustAnchor()` wrapper other callers
// still use unchanged -- see that function's own comment) so the two dead-
// pointer statuses ("broken-pointer", "malformed-policy") can each raise
// their own distinct ask instead of silently matching the `anchor === null`
// branch a genuine no-key machine ("no-plane", "no-directory") also takes.
//
// NVA-V17-NOKEYASK: those two genuine-absence statuses no longer fall
// through to silence -- they raise `proposeTrustAnchorAbsentGuidanceAction()`
// above, checked BEFORE `unresolvedMachinePushApprovalSetup()` deliberately:
// `unresolvedMachinePushApprovalSetup(fs)` reads the exact same machine plane
// `observeLocalTrustAnchorPointer()` does and is true under precisely the
// same condition "no-plane" is (`plane.status !== "valid"`), so checking
// pointer status first, ahead of that gate, changes behaviour ONLY for
// "no-plane" -- every other status ("no-directory", "broken-pointer",
// "malformed-policy", "found") requires a valid plane by construction, so
// `unresolvedMachinePushApprovalSetup(fs)` is already false by the time any
// of those branches below is reached and its later call is a no-op for them,
// byte-for-byte preserving "broken-pointer"/"malformed-policy"/"found"'s
// absence/fault classifications. The found authority's unresolved first
// anchor now routes to the fixed public-only planner after actual initial
// answers, rather than requiring a done/skip acknowledgment.
function withPendingTrustAnchorGuidanceAsk(observed, fs) {
  if (observed.repository?.mode !== "local") return observed;
  if (!PORTABLE_APPLY_IDENTITY_ASK_STATUSES.includes(observed.status)) return observed;
  const answered = initialAnswersReceipt(observed.root, fs);
  if (answered?.pushApprovalPreference === "chat" && activePushApprovalMode(observed.root, fs) === "chat") return observed;
  const pointer = observeLocalTrustAnchorPointer(fs);
  if (pointer.status === "no-plane" || pointer.status === "no-directory") {
    return { ...observed, trustAnchorGuidanceAction: proposeTrustAnchorAbsentGuidanceAction(observed.root, observed.runner) };
  }
  if (unresolvedMachinePushApprovalSetup(fs)) return observed;
  if (pointer.status === "broken-pointer") {
    return { ...observed, trustAnchorGuidanceAction: proposeTrustAnchorPointerRepairAction(pointer.directory) };
  }
  if (pointer.status === "malformed-policy") {
    return { ...observed, trustAnchorGuidanceAction: proposeTrustAnchorPolicyRepairAction(pointer.directory) };
  }
  if (pointer.anchor === null) return observed;
  if (repositoryAlreadyHasTrustAnchor(observed.root, fs, pointer.anchor.publicKeySha256)) return observed;
  return { ...observed, trustAnchorGuidanceAction: proposeTrustAnchorMaterializationAction(observed.root, observed.runner) };
}

// Sibling of `withPendingAuthorIdentityAsk()` above -- same gating shape,
// content-based rather than a re-derived plan check: reads whatever
// `.gitignore` this root actually has on disk right now (2026-08-28 backlog:
// the-push-gate-is-unsatisfiable-in-any-installed-plugin-deployment.md).
// Unreadable or absent resolves to empty text, which
// `missingProjectIgnorePatterns()` then reports as everything missing --
// never a false "nothing to ask" on a probe failure.
function withPendingProjectIgnoreGapAsk(observed, fs) {
  if (observed.repository?.mode !== "local") return observed;
  if (!PORTABLE_APPLY_IDENTITY_ASK_STATUSES.includes(observed.status)) return observed;
  const missing = missingProjectIgnorePatterns(readProjectIgnoreText(observed.root, fs));
  if (missing.length === 0) return observed;
  return { ...observed, projectIgnoreGapAction: collectProjectIgnoreGapAction(missing) };
}

// D47 sibling of withPendingProjectIgnoreGapAsk(): same gating, content-based.
function withPendingProjectAttributesGapAsk(observed, fs) {
  if (observed.repository?.mode !== "local") return observed;
  if (!PORTABLE_APPLY_IDENTITY_ASK_STATUSES.includes(observed.status)) return observed;
  const missing = missingProjectAttributeLines(readProjectAttributesText(observed.root, fs));
  if (missing.length === 0) return observed;
  return { ...observed, projectAttributesGapAction: collectProjectAttributesGapAction(missing) };
}

// NVA-V13-ASKWINDOW (backlog: the onboarding asks survive past the one call
// that publishes them): the five-wrapper ask chain used to be spelled out
// TWICE, verbatim, on the two `applyLifecycle()` "portable" branch return
// lines directly below -- a third and fourth hand-written copy of the same
// composition is exactly the drift this dispatch was told not to add.
// Anything that wants the full, apply-portable-seed-shaped envelope (the
// five per-field side channels -- `authorIdentityAction` etc. -- PLUS the
// `nextAction.pendingAsks` merge) composes through this one function
// instead. Byte-for-byte the same composition the two call sites spelled out
// before this refactor -- a pure extraction, not a behavior change.
export function withAllPendingOnboardingAsksAttached(observed, fs) {
  return withReaskRefusals(withPendingAsksSurfacedOnNextAction(withPendingProjectAttributesGapAsk(withPendingProjectIgnoreGapAsk(withPendingTrustAnchorGuidanceAsk(withPendingVerifyContractAsk(withPendingPushApprovalSetupAsk(withPendingAuthorIdentityAsk(observed, fs), fs)), fs), fs), fs), fs), fs);
}

// C20 G20-30: the last step of the envelope. An ask whose key is already answered (lib/answered-intake-values.mjs) is refused by type,
// never dropped silently: the nextAction keeps its shape and gains `reaskRefusals`, each naming the key, where the answer lives and the repair.
export function withReaskRefusals(observed, fs) {
  if (observed.repository?.mode !== "local" || observed.nextAction == null) return observed;
  const nextAction = observed.nextAction;
  let violations;
  try {
    const answered = readAnsweredIntakeValues({ rootDir: observed.root, deps: {
      readOnboardingIntakeCheckpoint: (args) => (fs.readOnboardingIntakeCheckpoint ?? readOnboardingIntakeCheckpoint)({ ...args, repositoryCapability: observed.repository.mode, spawn: fs.spawnSync }),
    } });
    violations = reaskViolations([nextAction, ...(nextAction.pendingAsks ?? [])], answered);
  } catch { return observed; }
  return violations.length === 0 ? observed : { ...observed, nextAction: { ...nextAction, reaskRefusals: violations } };
}

// Sibling of `withAllPendingOnboardingAsksAttached()` immediately above, for
// a caller that must NOT grow with the five raw per-field side channels:
// `inspectProjectOnboardingV3()` below feeds every intent through
// `project-onboarding-ready-gate.mjs`'s `requireProjectOnboardingReady()`,
// whose `exactKeys()` check enforces a CLOSED top-level key set for EVERY
// status, not only "ready" -- `BASE_RESULT_KEYS` gates every non-ready
// status too. Reusing `withAllPendingOnboardingAsksAttached()`'s shape
// verbatim there would grow the observation with keys that gate does not
// expect the moment any ask's condition is true, failing every intent
// closed (PORG-INVALID-OBSERVATION) -- the single highest-risk regression
// this dispatch must not introduce. This exposes the SAME pending-ask
// computation through the ONE channel a generic caller already reads
// (`nextAction.pendingAsks`; see `onboarding-init.mjs`'s own doc comment),
// returning the ORIGINAL `observed` object with nothing but `nextAction`
// replaced -- the five side channels are computed internally and then
// discarded, never attached to the object this function returns.
export function withPendingOnboardingAsksOnNextActionOnly(observed, fs) {
  const augmented = withAllPendingOnboardingAsksAttached(observed, fs);
  return augmented.nextAction === observed.nextAction ? observed : { ...observed, nextAction: augmented.nextAction };
}

// The kickoff entry points inspect on the caller's behalf, so they must inspect
// as the caller's runner. Substituting one here is the same identity loss the
// consumer chain guards against (ADR-0051, ADR-0057 R1): a runner without a
// native runtime readback would be told it owes a Codex attestation and could
// never reach a kickoff at all. An omitted runner is now a caller error
// (backlog: absent-runner-flag-silently-defaults-to-codex, candidate 1) --
// never a silently promoted `"codex"`.
export function planProjectOnboardingKickoffV4({
  rootDir = process.cwd(),
  goal,
  language,
  runner,
  deps: overrides = {},
} = {}) {
  requireRunner(runner, "planProjectOnboardingKickoffV4");
  const fs = deps(overrides);
  const observed = v4Inspection(rootDir, fs, "onboarding", runner);
  // Wave 4 onboarding coordinator, step 6 (design SSe; NVA-W5-COORD-STEP6-1,
  // widened per explicit PO-equivalent decision after the narrow version
  // broke 53 pre-existing tests that use kickoff-plan/apply purely as an
  // unrelated fixture-setup mechanism): a real session now reaches
  // kickoff-required only through the drift fallback in the absent-pristine
  // branch; every genuinely fresh repo instead reports one of the three new
  // intake-*/bootstrap-binding-required statuses. Kickoff stays alive and
  // reachable exactly as designed (SSe: "not deleted") for a direct/manual/
  // test-fixture caller by accepting those three alongside the original
  // kickoff-required -- `applyOnboardingKickoff`'s own inner precondition
  // (KICKOFF-NOT-PRISTINE, onboarding-continuity.mjs) independently still
  // requires continuity.status === "absent-pristine", which is exactly what
  // all four of these statuses share, so this widening adds no new case the
  // inner layer would not already accept on its own terms.
  if (observed.runtime.firstRestartIntake?.status === "capture-required"
    || !KICKOFF_PLAN_ADMITTED_STATUSES.has(observed.status)) return observed;
  return planOnboardingKickoff({
    rootDir: observed.root,
    goal,
    language,
    runner,
    repositoryCapability: observed.repository.mode,
    onboardingScript: ONBOARDING_SCRIPT,
    spawn: fs.spawnSync,
  });
}

export function applyProjectOnboardingKickoffV4({
  rootDir = process.cwd(),
  goal,
  language,
  runner,
  planSha256,
  activate = false,
  deps: overrides = {},
} = {}) {
  requireRunner(runner, "applyProjectOnboardingKickoffV4");
  const fs = deps(overrides);
  const observed = v4Inspection(rootDir, fs, "onboarding", runner);
  // See KICKOFF_PLAN_ADMITTED_STATUSES above (design SSe; NVA-W5-COORD-STEP6-1):
  // "ready" is kept for the exact same replay-after-apply case it always
  // covered, unrelated to this widening.
  // NVA-W9-DRIFTREPAIR: "projection-drift" is ALSO admitted here -- apply
  // only, never plan; KICKOFF_PLAN_ADMITTED_STATUSES itself stays untouched
  // so planProjectOnboardingKickoffV4's own gate above is unaffected. A
  // project that is otherwise still pristine (continuity.status stays the
  // controlling check right below, completely unchanged) but happens to
  // carry drift in a runtime target unrelated to this kickoff must not be
  // handed back its own drift status here: applyOnboardingKickoff below
  // still runs exactly as before, and the drift is repaired in the same
  // correction transaction, for any drifted V3 runtime target the migration
  // governs -- not special-cased to any one file.
  //
  // NVA-CF-ONBOARDKICKOFF: the repair used to be reached ONLY as a side
  // effect of correctSeededKickoffLanguage()'s own regenerateRuntimeProjection()
  // call, which that function skips via an early return whenever the
  // resolved kickoff language equals the already-seeded language -- the seed
  // default ("en") and therefore the common case. Every same-language
  // kickoff with genuine pre-existing drift was admitted through apply above
  // WITHOUT the repair that was the whole justification for admitting it.
  // `wasProjectionDrift` is latched from the pre-apply observation (the exact
  // status this gate admitted) and used below to call
  // regenerateRuntimeProjection() unconditionally -- never gated behind
  // whether a language change also happens to occur -- so the repair this
  // admission was justified on actually always runs.
  const admittedProjectionDrift = observed.status === "projection-drift";
  if (observed.runtime.firstRestartIntake?.status === "capture-required"
    || (!KICKOFF_PLAN_ADMITTED_STATUSES.has(observed.status) && observed.status !== "ready" && !admittedProjectionDrift)
    || !["absent-pristine", "valid"].includes(observed.continuity.status)) {
    return observed;
  }
  const plan = reconstructOnboardingKickoffPlan({
    rootDir: observed.root,
    goal,
    language,
    runner,
    repositoryCapability: observed.repository.mode,
    onboardingScript: ONBOARDING_SCRIPT,
    spawn: fs.spawnSync,
  });
  applyOnboardingKickoff({
    plan,
    expectedPlanSha256: planSha256,
    activate,
    deps: { ...overrides, spawn: fs.spawnSync },
  });
  if (observed.repository.mode === "local") {
    correctSeededKickoffLanguage(observed.root, plan.language, fs);
    // NVA-CF-ONBOARDKICKOFF: unconditional, regardless of whether the call
    // above just did (or skipped) its own regeneration -- see the comment on
    // `admittedProjectionDrift` above. A no-op when the language-switch
    // branch already regenerated the projection (regenerateRuntimeProjection's
    // own plan.status !== "ready" check makes the second call a no-op once
    // the drift is already gone).
    if (admittedProjectionDrift) regenerateRuntimeProjection(observed.root, fs);
    initializeKickoffPoProfile(observed.root, fs);
  }
  return v4Inspection(rootDir, fs, "onboarding", runner);
}

// The promotion entry points inspect on the caller's behalf exactly as their
// kickoff siblings above do, and were missing the same `runner` parameter
// those siblings' comment already warns about: promotion is unreachable for
// every non-Codex runner without it (backlog:
// kickoff-apply-action-drops-the-runner-the-plan-was-made-for, mechanism A;
// ADR-0051, ADR-0057 R1). An omitted runner is now a caller error for the
// same reason as the kickoff siblings (backlog:
// absent-runner-flag-silently-defaults-to-codex, candidate 1).
export function planProjectOnboardingKickoffPromotionV4({
  rootDir = process.cwd(), profile, featureId, planPath, prdPath, specPath, designInputPath,
  runner, deps: overrides = {},
} = {}) {
  requireRunner(runner, "planProjectOnboardingKickoffPromotionV4");
  const fs = deps(overrides);
  const observed = v4Inspection(rootDir, fs, "onboarding", runner);
  if (observed.status !== "ready" || observed.continuity.status !== "valid") return observed;
  return planOnboardingKickoffPromotion({
    rootDir: observed.root, profile, featureId, planPath, prdPath, specPath, designInputPath, runner,
    repositoryCapability: observed.repository.mode, onboardingScript: ONBOARDING_SCRIPT, spawn: fs.spawnSync,
  });
}

export function applyProjectOnboardingKickoffPromotionV4({
  rootDir = process.cwd(), profile, featureId, planPath, prdPath, specPath, designInputPath,
  runner, planSha256, activate = false, deps: overrides = {},
} = {}) {
  requireRunner(runner, "applyProjectOnboardingKickoffPromotionV4");
  const fs = deps(overrides);
  const observed = v4Inspection(rootDir, fs, "onboarding", runner);
  if (observed.status !== "ready" || observed.continuity.status !== "valid") return observed;
  const plan = reconstructOnboardingKickoffPromotionPlan({
    rootDir: observed.root, profile, featureId, planPath, prdPath, specPath, designInputPath, runner,
    repositoryCapability: observed.repository.mode, onboardingScript: ONBOARDING_SCRIPT, spawn: fs.spawnSync,
  });
  applyOnboardingKickoffPromotion({
    plan, expectedPlanSha256: planSha256, activate, deps: { ...overrides, spawn: fs.spawnSync },
  });
  if (observed.repository.mode === "local") {
    correctPromotedLanguage(observed.root, plan.authority.poLanguage, fs);
  }
  return v4Inspection(rootDir, fs, "onboarding", runner);
}

/** Explicit local Git creation for retained non-Git history. No host capability is inferred. */
export const ENROLLMENT_GIT_PLANS=new WeakMap();

export function enrollmentGitBarrier(root,fs){
 const path=safePath(root,'.agent-pipeline/enrollment-git-creation.json',fs);if(!fs.existsSync(path))return {path,raw:null,value:null};
 const st=fs.lstatSync(path);if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>6291456)throw Error('ER-GIT-BARRIER-FILE');const raw=fs.readFileSync(path),v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
 if(Object.keys(v).sort().join('|')!=='gitIdentity|phase|plan|root|rootIdentity|schema'||v.schema!=='pipeline.enrollment-git-creation-barrier.v1'||v.root!==root||!sameDirectoryIdentity(v.rootIdentity,root,fs)||!['requested','created','retired'].includes(v.phase)||v.plan?.root!==root||v.plan?.planSha256!==sha256(JSON.stringify(Object.fromEntries(Object.entries(v.plan).filter(([k])=>k!=='planSha256')))))throw Error('ER-GIT-BARRIER-BINDING');return {path,raw,value:v};
}

export function publishEnrollmentGitBarrier(root,prior,value,fs){
 const directory=join(root,'.agent-pipeline');if(!fs.existsSync(directory))fs.mkdirSync(directory,{mode:0o700});safePath(root,'.agent-pipeline/enrollment-git-creation.json',fs);
 const actual=enrollmentGitBarrier(root,fs);if((actual.raw===null?null:sha256(actual.raw))!==(prior.raw===null?null:sha256(prior.raw)))throw Error('ER-GIT-BARRIER-CAS');
 const temporary=prior.path+'.'+process.pid+'.'+Date.now()+'.tmp',bytes=Buffer.from(JSON.stringify(value)+'\n');fs.writeFileSync(temporary,bytes,{flag:'wx',mode:0o600});let fd=fs.openSync(temporary,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 if((enrollmentGitBarrier(root,fs).raw===null?null:sha256(enrollmentGitBarrier(root,fs).raw))!==(prior.raw===null?null:sha256(prior.raw)))throw Error('ER-GIT-BARRIER-CAS');fs.renameSync(temporary,prior.path);fd=fs.openSync(directory,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}const next=enrollmentGitBarrier(root,fs);if(!next.raw.equals(bytes))throw Error('ER-GIT-BARRIER-READBACK');publishEnrollmentGitRemovalMarker(root,next.value,fs);return next;
}

export function publishEnrollmentGitRemovalMarker(root,value,fs){
 const path=safePath(root,'.agent-pipeline/enrollment-git-creation-barrier.json',fs),marker={schema:'pipeline.enrollment-git-removal-barrier.v1',root,rootIdentity:value.rootIdentity,planSha256:value.plan.planSha256,phase:value.phase};
 if(fs.existsSync(path)){const prior=JSON.parse(fs.readFileSync(path,'utf8'));if(Object.keys(prior).sort().join('|')!=='phase|planSha256|root|rootIdentity|schema'||prior.root!==root||prior.planSha256!==marker.planSha256||prior.schema!==marker.schema)throw Error('ER-GIT-MARKER-CAS');}
 const temporary=path+'.'+process.pid+'.'+Date.now()+'.tmp',bytes=Buffer.from(JSON.stringify(marker)+'\n');fs.writeFileSync(temporary,bytes,{flag:'wx',mode:0o600});let fd=fs.openSync(temporary,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(temporary,path);fd=fs.openSync(dirname(path),'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}if(!fs.readFileSync(path).equals(bytes))throw Error('ER-GIT-MARKER-READBACK');
}

export function enrollmentGitRetainedSnapshot(root,fs){
 const rows=[];let budget=0;
 for(const relative of ['project/pipeline-state.json','.claude/pipeline-state.json','.agent-pipeline/onboarding-consent.json','pipeline.user.yaml','project/pipeline.yaml','project/pipeline.json','.claude/pipeline.yaml','.claude/pipeline.json']){
  const path=safePath(root,relative,fs);if(!fs.existsSync(path)){rows.push({path:relative,status:'absent',identity:null,sha256:null,bytesBase64:null});continue;}
  const before=fs.lstatSync(path);if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>1048576)throw Error('ER-GIT-RETAINED-FILE');
  const bytes=fs.readFileSync(path),after=fs.lstatSync(path);budget+=bytes.length;if(budget>4194304||before.dev!==after.dev||before.ino!==after.ino||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||bytes.length!==after.size)throw Error('ER-GIT-RETAINED-DRIFT');
  rows.push({path:relative,status:'present',identity:{dev:String(after.dev),ino:String(after.ino)},sha256:sha256(bytes),bytesBase64:bytes.toString('base64')});
 }
 return rows;
}

export function enrollmentGitCreationRefusal(root,code){return {schema:ENROLLMENT_GIT_CREATION_SCHEMA,status:'refused',root,code,plan:null,nextAction:null};}

export function withEnrollmentGitCreationLock(root,planSha256,fs,operation){
 const directory=join(root,'.agent-pipeline');if(!fs.existsSync(directory))fs.mkdirSync(directory,{mode:0o700});const path=safePath(root,'.agent-pipeline/enrollment-git-creation.lock',fs),rootIdentity=directoryIdentity(fs.lstatSync(root));
 const value={schema:'pipeline.enrollment-git-creation-lock.v1',root,rootIdentity,planSha256,pid:process.pid};let fd;
 try{fd=fs.openSync(path,'wx',0o600);}catch(error){
  if(error.code!=='EEXIST')throw error;const before=fs.lstatSync(path);if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>4096)throw Error('ER-GIT-LOCK');const raw=fs.readFileSync(path),prior=JSON.parse(raw.toString('utf8'));
  if(Object.keys(prior).sort().join('|')!=='pid|planSha256|root|rootIdentity|schema'||prior.schema!==value.schema||prior.root!==root||prior.planSha256!==planSha256||!sameDirectoryIdentity(prior.rootIdentity,root,fs)||!Number.isSafeInteger(prior.pid)||prior.pid<=0)throw Error('ER-GIT-LOCK');
  try{process.kill(prior.pid,0);throw Error('ER-GIT-LIVE-LOCK');}catch(e){if(e.code!=='ESRCH')throw e;}
  const recovery=path+'.recover',guard=fs.openSync(recovery,'wx',0o600);
  try{const after=fs.lstatSync(path);if(after.dev!==before.dev||after.ino!==before.ino||!fs.readFileSync(path).equals(raw))throw Error('ER-GIT-LOCK-CAS');fs.unlinkSync(path);fd=fs.openSync(path,'wx',0o600);}finally{fs.closeSync(guard);fs.unlinkSync(recovery);}
 }
 const identity=fs.lstatSync(path);try{fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);return operation();}
 finally{fs.closeSync(fd);const actual=fs.lstatSync(path);if(actual.dev!==identity.dev||actual.ino!==identity.ino)throw Error('ER-GIT-LOCK-CAS');fs.unlinkSync(path);const parent=fs.openSync(directory,'r');try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}}
}

export function planEnrollmentGitCreation({rootDir,runner,deps:overrides={}}={}){
 const fs=deps(overrides);let root;
 try{
  requireRunner(runner);root=safeRoot(rootDir,fs);if(root!==resolve(rootDir))return enrollmentGitCreationRefusal(root,'ER-GIT-ROOT-ALIAS');
  const barrier=enrollmentGitBarrier(root,fs);
  if(barrier.value!==null&&barrier.value.phase!=='retired'){
   if(barrier.value.plan.runner!==runner)return enrollmentGitCreationRefusal(root,'ER-GIT-RUNNER-CAS');
   const plan=barrier.value.plan;ENROLLMENT_GIT_PLANS.set(plan,{root,fs,unsigned:Object.fromEntries(Object.entries(plan).filter(([k])=>k!=='planSha256')),resume:barrier.value.phase});
   return enrollmentGitCreationPlanned(root,runner,plan);
  }
  if(fs.existsSync(join(root,'.git')))return enrollmentGitCreationRefusal(root,'ER-GIT-CONTROL-PRESENT');
  // A mounted/host-managed private history cannot become a local authority merely
  // because its control mount is currently missing. Keep that history untouched.
  if(fs.existsSync(safePath(root,'.claude/.runtime/agent-pipeline/onboarding',fs)))return enrollmentGitCreationRefusal(root,'ER-GIT-HOST-PRIVATE-HISTORY');
  const scope=(fs.enrollmentObserve??observeGovernanceScope)({rootDir:root});if(scope.root!==root||scope.repositoryKind!=='non-git')return enrollmentGitCreationRefusal(root,'ER-GIT-SCOPE');
  if(scope.state==='active')return {schema:ENROLLMENT_GIT_CREATION_SCHEMA,status:'retained',root,code:null,plan:null,nextAction:null};
  if(scope.state==='unverifiable-active')return enrollmentGitCreationRefusal(root,'ER-GIT-UNVERIFIABLE-AUTHORITY');
  const git=gitCapability(fs,root);if(!git.ok)return enrollmentGitCreationRefusal(root,'ER-GIT-CAPABILITY');
  const rootIdentity=directoryIdentity(fs.lstatSync(root)),retained=enrollmentGitRetainedSnapshot(root,fs),entries=fs.readdirSync(root).sort();
  const unsigned={schema:'pipeline.enrollment-git-creation-plan.v1',root,rootIdentity,runner,gitVersion:git.version,scopeSha256:sha256(JSON.stringify(scope)),retained,entries};
  const plan={...unsigned,planSha256:sha256(JSON.stringify(unsigned))};ENROLLMENT_GIT_PLANS.set(plan,{root,fs,unsigned});
  return enrollmentGitCreationPlanned(root,runner,plan);
 }catch(error){return enrollmentGitCreationRefusal(root??resolve(rootDir),error.code??error.message);}
}

function enrollmentGitCreationPlanned(root,runner,plan){return {schema:ENROLLMENT_GIT_CREATION_SCHEMA,status:'planned',root,code:null,plan,nextAction:{kind:'external-operator',guidance:"Run this exact command in your own attended terminal. Confirm the displayed plan digest to explicitly create local Git while preserving retained enrollment history. This confirmation is separate from plan approval. The agent must not execute this step or supply terminal input. After it succeeds, resume public onboarding inspection at the same project root.",executable:process.execPath,argv:[fileURLToPath(new URL('../scripts/project-onboarding-v3.mjs',import.meta.url)),'apply-enrollment-git-creation','--root',root,'--runner',runner,'--plan-sha256',plan.planSha256,'--request-create-git','--activate'],mutation:true,requiresConfirmation:true,expected:{schema:ENROLLMENT_GIT_CREATION_SCHEMA,statuses:['created','retained','refused']}}};}
