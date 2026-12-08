// SPDX-License-Identifier: SUL-1.0
// Guard module "lifecycle-gate" (layer 5), split out of guard-lifecycle-ready.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { ProjectOnboardingReadyError, requireProjectOnboardingReady } from "../project-onboarding-ready-gate.mjs";
import { isSessionCapabilityFailurePhase } from "../codex-onboarding-capabilities.mjs";
import { isBootstrapAcknowledgementMarkerMutation, isBootstrapBindingStagingAuthoringWrite } from "../onboarding-staging-authoring.mjs";
import { hasCodexExistingGitControlMount, readCodexHostRepositoryInitAdmission } from "../codex-host-layout.mjs";
import { rebaseAuthorityPermitsCommand, rebaseAuthorityPermitsPath } from "../rebase-authority.mjs";
import { writeTargetPath } from "../tool-write-target.mjs";
import { HOST_INIT_CROSS_VIEW_STATUSES, INTAKE_LIFECYCLE_STATUSES, LAUNCH_SCRIPT, PLUGIN_ROOT, REBASE_READINESS_LIFECYCLE_STATUSES, RESTART_RESUME_HINT_INPUT_PATH, SCRATCH_LIFECYCLE_STATUSES, WRITE_TOOLS } from "./constants.mjs";
import { join } from "node:path";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { captureIdentities, lookup as receiptLookup, record as receiptRecord } from "../verdict-receipt.mjs";
import { ONBOARDING_SOURCE_PATH } from "../onboarding-scaffold-paths.mjs";
import { consentMarkerPath } from "../onboarding-consent-marker.mjs";
import {
  LEGACY_CALIBRATION, LEGACY_GUARD_AUDIT, LEGACY_GUARD_CONFIG, LEGACY_MANIFEST, LEGACY_STATE,
  NEUTRAL_CALIBRATION, NEUTRAL_GUARD_AUDIT, NEUTRAL_GUARD_CONFIG, NEUTRAL_MANIFEST, NEUTRAL_STATE,
} from "../project-authority-read.mjs";
import { LEGACY_STATE_BLANK_REPAIR_COMMAND, isBlankLegacyState, isEmptyLegacyStateRemoval } from "./state-path-shell-write.mjs";
import { exactReadyReceipt, verdict } from "./verdict.mjs";
import { blocked, externalRestartOnly } from "./denial-route.mjs";
import { isBootstrapBindingScratchWrite, isIntakeLifecycleScratchMkdir, isIntakeLifecycleScratchWrite, isPartialLifecycleIncidentReportWrite, isPartialLifecycleScratchDirCreate, isRestartResumeHintCapture, isRestartResumeHintInputWrite, isRestartResumeHintInspect, restartResumeHintNearMissWrite, isHalfMovedRepairCommand, w04IsNonAuthorityRecordWrite } from "./write-scope.mjs";
import { architectureAdoptionAuthorityVerdict, architectureFitnessAuthorityVerdict, fitnessModelQualificationObservation, minimumRigorObservation } from "./entry-gates.mjs";
import { rootIdentityMismatch } from "./sanctioned-args-onboarding.mjs";
import { LIFECYCLE_NEXT_ACTION_LINE_PREFIX } from "../human-guard-override.mjs";
import { isAuthorIdentityConfigCommand, observedRuntimeInitializationCommand, isSourceOwnedOwningVerificationControllerCommand, isSourceOwnedContinuityVerificationCommand, isExactObservedInstalledPluginAttestationAction, isExactObservedOnboardingNextAction, isExactObservedRunnerPermissionsPlannerAction, isExactObservedRunnerPermissionsRepairAction, isSanctionedGhReadOnlyDiagnostic, isSanctionedLifecycleCommand, scriptHelpRefusalHint } from "./command-catalogue.mjs";
import { isSanctionedGovernanceScopeDiagnosticInvocation } from "./sanctioned-args-scripts.mjs";
import { activeRebaseAuthority, lifecycleRebaseAdmissionNotice } from "./rebase-lane.mjs";
import { isReadOnlyDiagnosticCommand, simpleWords } from "./shell-grammar.mjs";
import { isReadOnlyArchitectureBoundaryCheckCommand } from "./command-catalogue-core.mjs";

// C73 R1 (S2 follow-up 5): a bare `git config <key>` (with or without `-C <dir>`) is not a read in the grammar -- hooks/guard-lifecycle-ready.test.mjs "C23 bootstrap-binding-required" pins its refusal --
// and the refusal named nothing to run instead. The sentence names the read that IS admitted, only for exactly one plain dotted key and only after the grammar admitted that spelling. Prose only; it grants nothing.
const GIT_CONFIG_READ_KEY = /^[A-Za-z][A-Za-z0-9-]{0,40}\.[A-Za-z0-9.-]{1,60}$/u;
export function bareGitConfigReadHint(command, root) {
  const words = simpleWords(command, root);
  if (!words || words[0] !== "git") return null;
  const args = words.slice(1);
  if (args[0] === "-C") args.splice(0, 2);
  // C73 G7b: `git config` with no key at all names the shape of the read that is admitted (nothing is admitted for a listing).
  if (args.length === 1 && args[0] === "config") return !isReadOnlyDiagnosticCommand("git config --get user.name", root) ? null : "A bare `git config` is not a read here; the read of one key that is admitted is `git config --get <key>`, for example `git config --get user.name`.";
  if (args.length !== 2 || args[0] !== "config" || !GIT_CONFIG_READ_KEY.test(args[1])) return null;
  const read = `git config --get ${args[1]}`;
  return isReadOnlyDiagnosticCommand(read, root) ? `A bare \`git config <key>\` is not a read here; the read of one key that is admitted is \`${read}\`.` : null;
}

// C72b G1 (070_15 greenfield): before the bootstrap bind a session asks which tools exist (`which sha256sum`) and which packages the project has (`npm ls`, `npm view`).
// Both only read. Admitted by exact shape in every not-ready session state, like the sanctioned read-only `gh` diagnostics: plain tool names for `which`, and for npm the
// three query verbs with a closed flag list and plain package or field operands (no path, no registry or prefix option, no verb that installs, runs or writes).
const WHICH_TOOL = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/u;
const NPM_QUERY_FLAG = /^(?:--json|--all|-a|--long|-l|--parseable|-p|--production|--prod|--dev|--link|--depth=\d{1,2})$/u;
const NPM_QUERY_OPERAND = /^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*(?:@[A-Za-z0-9._^~*-]{1,64})?$/u;
const NPM_WRITE_WORDS = new Set(["install", "add", "remove", "uninstall", "update", "upgrade", "exec", "init", "run", "i", "rm", "ci"]);
export function isPreBindReadOnlyQuery(command, root) {
  const words = simpleWords(command, root);
  if (!words || words.length < 2 || words.length > 9) return false;
  const [executable, ...args] = words;
  if (executable === "which") return args.every((arg) => WHICH_TOOL.test(arg));
  if (!["npm", "npm.cmd", "npm.exe"].includes(executable) || !["ls", "list", "view"].includes(args[0])) return false;
  const rest = args.slice(1);
  return (args[0] !== "view" || rest.some((arg) => !arg.startsWith("-")))
    && rest.every((arg) => (arg.startsWith("-") ? NPM_QUERY_FLAG.test(arg) : NPM_QUERY_OPERAND.test(arg) && !NPM_WRITE_WORDS.has(arg)));
}

// ALF-C-PARWORK-M3 (backlog: 2026-10-04-parallel-work-in-one-checkout-is-unsafe, failure mode 3 -- transient not-ready):
// session readiness is re-derived LIVE on every governed tool call, so a second agent's ordinary Write could be refused as
// GUARD-LIFECYCLE-NOT-READY (`partial`) for the moment another agent's commit made a private observation transiently
// unavailable, although the very next read reports ready. The first `partial` sample is therefore not final: wait briefly
// (bounded, <= 2 s) and decide on ONE fresh read. Narrow by construction -- only a session-intent PORG-NOT-READY whose
// lifecycleStatus is exactly `partial` is re-read; every other status, every other error and every invalid observation is
// decided on the first read exactly as before; a fresh read that is still not ready is refused through the same branches
// below (nothing is admitted on the first sample, nothing is cached, there is no second re-read).
const PARTIAL_READINESS_REREAD_WAIT_MS = 500;
const PARTIAL_READINESS_REREAD_WAIT_CAP_MS = 2000;

function sleepSyncDefault(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

// C75 H (PO tile T-LAT, ADR-0127 addendum 2026-12-02, AC-264): the full `inspectProjectOnboardingV3` ran on every governed call. A READY result of it is now an
// `onboarding-readiness` verdict receipt, trusted for 15 minutes while the plugin version, the runner, HEAD and the identity (path, file id, ctime, size, mtime) of every
// bound onboarding input are unchanged: the onboarding source, the project authority files (manifest, state, calibration, guard config and audit, both layouts), the handover the
// calibration names, the consent marker (present or absent) and the private onboarding history. Anything the binding cannot see (git configuration, the App-Server and permission
// readbacks) is covered by the lifetime only (the accepted window of addendum item 4). Every doubt is the full inspection: a layout other than a `.git` directory, an unreadable or
// unparseable input, a miss of any kind. A refusal (non-ready, invalid, unavailable) is never recorded and never replaced by a receipt: only the exact ready receipt is reused,
// and exactReadyReceipt() still judges it below. The identity is captured BEFORE the inspection, so a consent marker that the inspection clears is never recorded as bound.
const BOUND_SAFE_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;
const BOUND_REF = /^refs\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;
// onboarding/ -> scopes/ -> <key>/ -> intake-checkpoint-evidence/ -> <file> is depth 4; tickets/ and the evidence directory grow, hence the headroom. A tree over either bound binds nothing (full inspection).
const HISTORY_MAX_ENTRIES = 128;
const HISTORY_MAX_DEPTH = 5;

function historyPaths(path, found = [], depth = 0) {
  if (found.length >= HISTORY_MAX_ENTRIES || depth > HISTORY_MAX_DEPTH) throw new Error("onboarding history too large to bind");
  found.push(path);
  let info;
  try { info = lstatSync(path); } catch (error) { if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return found; throw error; }
  if (info.isDirectory() && !info.isSymbolicLink()) for (const name of readdirSync(path).sort()) historyPaths(join(path, name), found, depth + 1);
  return found;
}

function onboardingReadinessBinding(root, dependencies) {
  try {
    const runner = dependencies.runner;
    if (typeof root !== "string" || typeof runner !== "string" || runner.length === 0) return null;
    const git = join(root, ".git");
    const gitInfo = lstatSync(git);
    if (!gitInfo.isDirectory() || gitInfo.isSymbolicLink()) return null;
    const head = readFileSync(join(git, "HEAD"), "utf8").trim();
    const ref = /^ref: (\S+)$/u.exec(head)?.[1] ?? null;
    if (ref === null ? !/^[0-9a-f]{40,64}$/u.test(head) : !BOUND_REF.test(ref) || ref.split("/").some((part) => part === "." || part === "..")) return null;
    let handover = null;
    for (const calibration of [NEUTRAL_CALIBRATION, LEGACY_CALIBRATION]) {
      try { handover = JSON.parse(readFileSync(join(root, calibration), "utf8")).handover; break; } catch (error) { if (error?.code !== "ENOENT") return null; }
    }
    if (typeof handover !== "string" || !BOUND_SAFE_PATH.test(handover) || handover.split("/").some((part) => part === "." || part === "..")) return null;
    const paths = [
      join(git, "HEAD"), ...(ref === null ? [] : [join(git, ref)]), join(git, "packed-refs"),
      join(root, ONBOARDING_SOURCE_PATH), join(root, handover), consentMarkerPath(root),
      ...[NEUTRAL_MANIFEST, NEUTRAL_STATE, NEUTRAL_CALIBRATION, NEUTRAL_GUARD_CONFIG, NEUTRAL_GUARD_AUDIT,
        LEGACY_MANIFEST, LEGACY_STATE, LEGACY_CALIBRATION, LEGACY_GUARD_CONFIG, LEGACY_GUARD_AUDIT].map((path) => join(root, path)),
      ...historyPaths(join(git, "agent-pipeline", "onboarding")),
    ];
    const identity = captureIdentities(paths, { content: true });
    // ADR-0127 addendum item 5: the inspection clears a present consent marker, so a present marker is never bound; the full inspection runs (and clears it).
    if (identity === null || identity.some((element) => element.path === consentMarkerPath(root) && element.type !== "absent")) return null;
    const subject = [root, git, runner, "session"];
    const treeRoot = join(git, "agent-pipeline");
    const now = Number.isFinite(dependencies.verdictReceipt?.now) ? dependencies.verdictReceipt.now : Date.now();
    const hit = receiptLookup("onboarding-readiness", subject, identity, { treeRoot, now });
    return { subject, identity, treeRoot, now, hit: hit === null ? null : { ...hit.result } };
  } catch { return null; }
}

function readSessionReadiness(root, dependencies) {
  const binding = onboardingReadinessBinding(root, dependencies);
  if (binding?.hit) return binding.hit;
  const ready = (dependencies.requireProjectOnboardingReadyFn ?? requireProjectOnboardingReady)({
    rootDir: root,
    intent: "session",
    runner: dependencies.runner,
  });
  if (binding) receiptRecord("onboarding-readiness", binding.subject, binding.identity, { treeRoot: binding.treeRoot, result: ready, now: binding.now });
  return ready;
}

function readSessionReadinessWithBoundedReread(root, dependencies) {
  try {
    return readSessionReadiness(root, dependencies);
  } catch (first) {
    const transientCandidate = first instanceof ProjectOnboardingReadyError
      && first.code === "PORG-NOT-READY"
      && first.intent === "session"
      && first.lifecycleStatus === "partial";
    if (!transientCandidate) throw first;
    (dependencies.sleepSyncFn ?? sleepSyncDefault)(Math.min(PARTIAL_READINESS_REREAD_WAIT_MS, PARTIAL_READINESS_REREAD_WAIT_CAP_MS));
    return readSessionReadiness(root, dependencies);
  }
}

export function evaluateAfterGrammarAdmission(input, root, toolName, dependencies) {
  if (toolName === "Bash" && isSanctionedGovernanceScopeDiagnosticInvocation(
    input.tool_input.command ?? input.tool_input.CommandLine, root, dependencies,
  )) return verdict(0);
  // The exact resume-hint readback is passive and is itself needed to diagnose
  // which non-ready lifecycle status applies. Admit it by shape before asking
  // readiness, otherwise an earlier repository/runtime observation can make
  // the prescribed diagnostic unreachable.
  if (toolName === "Bash"
    && isRestartResumeHintInspect((input.tool_input.command ?? input.tool_input.CommandLine), root)) {
    return verdict(0);
  }
  if (toolName === "Bash" && (input.tool_input.command ?? input.tool_input.CommandLine).includes(LAUNCH_SCRIPT)) {
    return externalRestartOnly();
  }

  // A physically contained scratch file is a recovery surface in every lifecycle state,
  // including malformed or unavailable readiness observations. All earlier cross-root,
  // protected-path and shell checks have already run. This is restricted to ordinary
  // Write/Edit and a single, parsed mkdir shape; it grants no general shell mutation.
  if (!restartResumeHintNearMissWrite(input, root)
    && (isBootstrapBindingScratchWrite(input, root, dependencies)
    || (toolName === "Bash"
      && isIntakeLifecycleScratchMkdir((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies)))) {
    return verdict(0);
  }

  // Revalidate the live brand at the readiness boundary. It is not a READY
  // receipt: the actual reader below and all ordinary refusal branches stay intact.
  const ownsVerificationContext = dependencies.sourceOwnedVerificationGuardContextHandle !== undefined;
  if (ownsVerificationContext && (toolName !== "Bash"
    || !isSourceOwnedContinuityVerificationCommand(input.tool_input.command ?? input.tool_input.CommandLine, root, dependencies))) {
    return verdict(2, "OSV-GUARD-CONTEXT-INVALID: owning verification context changed before readiness.\n");
  }
  const ownsControllerAdmission = dependencies.sourceOwnedOwningControllerCommandAdmissionHandle !== undefined;
  if (ownsControllerAdmission && (toolName !== "Bash" || !isSourceOwnedOwningVerificationControllerCommand(
    input.tool_input.command ?? input.tool_input.CommandLine, root, dependencies,
  ))) return verdict(2, "OSV-CONTROLLER-INVOCATION-INVALID: fixed Controller inputs changed before readiness.\n");
  let receipt;
  try {
    receipt = readSessionReadinessWithBoundedReread(root, dependencies);
  } catch (error) {
    dependencies.lifecycleReturnedDenial = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY" && error.intent === "session"
      ? {reason: error.code, status: error.lifecycleStatus} : null;
    // NVA-REBDEAD-1 (backlog/items/2026-09-02-the-rebase-authority-is-resolved-and-advertised-but-not-executable.md, decision 2): readiness for the resolved
    // rebase authority's own narrow surface is RE-BASED on orig-head, never lifted outright.
    // The resolver already proved orig-head is validly approved and implementing (Requirement
    // 1, lib/rebase-authority.mjs) before it ever named a conflict path or a permitted
    // command; an action already inside that narrow, deny-by-default surface therefore needs
    // no fresh observation of the CONFLICTED working tree, which is exactly the file this
    // authority exists to let a session repair -- that circularity is the whole defect. Scoped
    // twice over: to a genuine PORG-NOT-READY session-intent refusal (never a
    // PORG-INVALID-OBSERVATION/PORG-INTENT/PORG-RUNNER/PORG-OBSERVATION-UNAVAILABLE fault,
    // which all stay hard failures), and to the resolver's own conflictPaths/command
    // predicates -- never to "a rebase is active" (see activeRebaseAuthority()'s own header
    // and rebaseAuthorityPermitsPath()'s deny-by-default docstring). Neither predicate is
    // re-decided here; both are the resolver's, imported unmodified.
    // NVA-REBDEAD-F5B: widened to the MEASURED set of lifecycleStatus values an
    // unparseable-or-inconsistent lifecycle state file actually produces
    // (REBASE_READINESS_LIFECYCLE_STATUSES above; backlog/evidence/2026-09-02-nva-rebdead-f5-
    // lifecycle-status-measurement.json). The prior narrowing (8f1c0737) admitted only
    // "continuity-damaged", which excludes "continuity-observation-unavailable" -- the status
    // the live incident this whole package exists for (real conflict markers, an unparseable
    // state file) actually produces, re-opening the deadlock 10d11e58 closed. Read
    // "continuity-observation-unavailable" as a catch-all, not as "conflict markers"
    // specifically: per project-onboarding-v3.mjs:2905's own docstring it covers every
    // classification that is neither valid, damaged, nor absent-pristine, digest disagreements
    // included -- the admission surface named here is genuinely wider than "a rebase
    // conflict", bounded only by activeRebaseAuthority() and
    // rebaseAuthorityPermitsPath()'s deny-by-default conflictPaths membership below. No other
    // not-ready status, including restart-required, is swallowed here; restart-required keeps
    // its own narrower sibling exemption further down.
    const sessionNotReady = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && REBASE_READINESS_LIFECYCLE_STATUSES.has(error.lifecycleStatus);
    if (sessionNotReady) {
      const rebase = activeRebaseAuthority(root, dependencies);
      if (rebase !== null) {
        const admitted = WRITE_TOOLS.includes(toolName)
          ? rebaseAuthorityPermitsPath(rebase, writeTargetPath(input.tool_input, toolName))
          : toolName === "Bash"
            && rebaseAuthorityPermitsCommand(rebase, (input.tool_input.command ?? input.tool_input.CommandLine));
        if (admitted) {
          return verdict(0, `${lifecycleRebaseAdmissionNotice(
            rebase, "the onboarding-readiness gate", WRITE_TOOLS.includes(toolName) ? "write" : "command",
          )}\n`);
        }
      }
    }
    // Codex 0.145 may execute PreToolUse against the physical host Git
    // directory while the successful bootstrap command sees protected virtual
    // control mounts. Accept only the explicit host-init admission written by
    // the confirmed lifecycle action and bound to this root, stable authority,
    // and immutable kickoff history, and only when the native observation
    // failed with the two exact repository-control statuses produced by that
    // cross-view mismatch. App Server, runtime, continuity, malformed
    // observations, and unknown exceptions must never inherit this admission.
    // The prepared sprint:NONE follow-up owns replacing this narrow hotfix
    // fallback with one native cross-view session attestation.
    const crossViewRepositoryFailure = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && HOST_INIT_CROSS_VIEW_STATUSES.has(error.lifecycleStatus);
    if (crossViewRepositoryFailure) {
      try {
        const admission = (dependencies.readCodexHostRepositoryInitAdmissionFn
          ?? readCodexHostRepositoryInitAdmission)(root);
        if (admission?.gitVersion) return verdict(0);
      } catch {}
      try {
        const existingControlMount = (dependencies.hasCodexExistingGitControlMountFn
          ?? hasCodexExistingGitControlMount)(root);
        if (existingControlMount === true) return verdict(0);
      } catch {}
    }
    const restartRequired = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && error.lifecycleStatus === "restart-required";
    // C23 (Antigravity greenfield D): the skill demands the card before ANY restart, and the first restart of a new project happens while the
    // lifecycle still reads runtime-initialization-required; material input was refused its one durable route there.
    const resumeCardStatus = restartRequired || (error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && error.lifecycleStatus === "runtime-initialization-required");
    if (resumeCardStatus && (isRestartResumeHintInputWrite(input, root)
      || (toolName === "Bash" && (isRestartResumeHintCapture((input.tool_input.command ?? input.tool_input.CommandLine), root)
        || isRestartResumeHintInspect((input.tool_input.command ?? input.tool_input.CommandLine), root))))) {
      return verdict(0);
    }
    // RESTART_LIFECYCLE_SCRATCH_WRITE (backlog: 2026-08-29-scratch-write-exemption-does-not-
    // cover-restart-required.md): the restart-required twin of intakeLifecycleScratchWrite
    // below -- a session stuck at restart-required could write NOTHING at all besides the one
    // fixed resume-hint-input path above, including its own scratch/ throwaway notes,
    // contradicting the pipeline-start skill's own claim that scratch/ is always safe and
    // leaving a stuck session with no route to persist even a diagnostic note about its own
    // stuck state. Reuses isIntakeLifecycleScratchWrite() / isIntakeLifecycleScratchMkdir()
    // unmodified -- "is this write inside scratch/" does not differ by status. Excludes a
    // restart-resume-hint near miss (restartResumeHintNearMissWrite(), which already returns
    // false unconditionally for non-write tools, so calling it here for a Bash mkdir is safe)
    // so the NVA-MICRO-1 near-miss diagnostic above is never silently swallowed by this wider,
    // generic scratch lane -- a write to `scratch/.resume-hint-input.json` must still surface
    // the specific "wrong directory" hint, not a bare verdict(0) that would make the operator
    // believe the write landed somewhere it is actually read from.
    const scratchLifecycleWrite = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && SCRATCH_LIFECYCLE_STATUSES.has(error.lifecycleStatus)
      && !restartResumeHintNearMissWrite(input, root)
      && (isIntakeLifecycleScratchWrite(input, root, dependencies)
        || (toolName === "Bash" && isIntakeLifecycleScratchMkdir((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies)));
    if (scratchLifecycleWrite) return verdict(0);
    // NVA-BL-INTAKEBIND-1: the one narrow Edit/Write admission that lets a real
    // session perform the design's own intended staging-PRD/spec review step
    // (isBootstrapBindingStagingAuthoringWrite() above), gated on the exact
    // lifecycleStatus a repo sitting at checkpoint transactionState "generated"
    // observes.
    const bootstrapBindingStagingAuthoringWrite = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && error.lifecycleStatus === "bootstrap-binding-required"
      && isBootstrapBindingStagingAuthoringWrite(input, root)
      && !isBootstrapAcknowledgementMarkerMutation(input);
    if (bootstrapBindingStagingAuthoringWrite) return verdict(0);
    const bootstrapBindingScratchWrite = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && error.lifecycleStatus === "bootstrap-binding-required"
      && !restartResumeHintNearMissWrite(input, root)
      && isBootstrapBindingScratchWrite(input, root, dependencies);
    if (bootstrapBindingScratchWrite) return verdict(0);
    // C23 (AC-108): the onboarding asks for the commit author at exactly this status and its guidance says to apply it with
    // `git config user.name|user.email <value>` (local config); refusing that very command left the agent no way to follow it.
    // Admitted by shape only (isAuthorIdentityConfigCommand), Bash only, this one status only; every other status keeps refusing.
    const bootstrapBindingAuthorIdentity = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && error.lifecycleStatus === "bootstrap-binding-required"
      && toolName === "Bash"
      && isAuthorIdentityConfigCommand((input.tool_input.command ?? input.tool_input.CommandLine), root);
    if (bootstrapBindingAuthorIdentity) return verdict(0);
    // AC-264 (C86-W4): read-only architecture-boundary-check.mjs (--preview-prd / plain check) is admitted during bootstrap-binding-required so staging PRD boundary checks work before bind.
    const bootstrapBindingBoundaryCheck = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && error.lifecycleStatus === "bootstrap-binding-required"
      && toolName === "Bash"
      && isReadOnlyArchitectureBoundaryCheckCommand((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies);
    if (bootstrapBindingBoundaryCheck) return verdict(0);
    // ALFRED-W0-4 (backlog 2026-10-04-approved-lifecycle-state-refuses-its-own-recovery-and-backlog-writes):
    // an invalid OBSERVATION says nothing about the lifecycle, so it must not strand a session
    // that only wants to record a defect, a decision or a scratch note. Never keyed on a typed
    // lifecycleStatus (an invalid observation has none) and never for PORG-NOT-READY.
    const invalidObservationRecordWrite = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-INVALID-OBSERVATION"
      && error.intent === "session"
      && WRITE_TOOLS.includes(toolName)
      && !restartResumeHintNearMissWrite(input, root)
      && w04IsNonAuthorityRecordWrite(input, toolName, root, dependencies);
    if (invalidObservationRecordWrite) return verdict(0);
    // W7 Slice B (backlog 2026-10-26-half-moved-feature-directory-locks-every-shell-and-source-write): a half-moved feature
    // directory makes the observation invalid, and nothing could then repair it. Admit exactly `git mv`/`git restore` inside
    // the bound feature directory (isHalfMovedRepairCommand) -- session intent, PORG-INVALID-OBSERVATION, Bash; nothing else.
    const invalidObservationHalfMovedRepair = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-INVALID-OBSERVATION"
      && error.intent === "session"
      && toolName === "Bash"
      && isHalfMovedRepairCommand((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies);
    if (invalidObservationHalfMovedRepair) return verdict(0);
    const exactObservedOnboardingNextAction = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && toolName === "Bash"
      && isExactObservedOnboardingNextAction((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies);
    if (exactObservedOnboardingNextAction) return verdict(0);
    const exactObservedInstalledPluginAttestationAction = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-INVALID-OBSERVATION"
      && error.intent === "session"
      && toolName === "Bash"
      && isExactObservedInstalledPluginAttestationAction((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies);
    if (exactObservedInstalledPluginAttestationAction) return verdict(0);
    const exactObservedRunnerPermissionsRecoveryAction = error instanceof ProjectOnboardingReadyError
      // A well-formed projection-drift observation is deliberately a non-ready
      // lifecycle state.  The old invalid-observation-only condition made the
      // exact recovery route below unreachable for the producer's normal
      // result, so the guard blocked the one repair it had just prescribed.
      // Retain the existing invalid-observation lane for its narrow historical
      // compatibility case, but admit PORG-NOT-READY only for this one typed
      // lifecycle state and only after the full observed-action equality check.
      && ((error.code === "PORG-NOT-READY" && error.lifecycleStatus === "projection-drift")
        || error.code === "PORG-INVALID-OBSERVATION")
      && error.intent === "session"
      && toolName === "Bash"
      && (isExactObservedRunnerPermissionsRepairAction((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies)
        || isExactObservedRunnerPermissionsPlannerAction((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies));
    if (exactObservedRunnerPermissionsRecoveryAction) return verdict(0);
    // NVA-LCREADONLY-1 (backlog: 2026-08-17-partial-lifecycle-blocks-read-only-diagnosis-
    // and-tmp-fallback.md): a session stuck at `partial` has no route at all today to
    // persist a report of its own stuck state -- the in-root write is refused by this very
    // gate as GUARD-LIFECYCLE-NOT-READY, and a `/tmp` fallback is refused separately as
    // GUARD-CROSS-REPO-MUTATION (a governed session may write only inside its own physical
    // project root). Additive to isReadOnlyDiagnosticCommand()'s existing read-only lane,
    // never a widening of it: this is the write side, narrowed to the one scratch-directory
    // creation and the one fixed incident-report file
    // (isPartialLifecycleScratchDirCreate() / isPartialLifecycleIncidentReportWrite()
    // above). Scoped to `lifecycleStatus === "partial"` only -- every OTHER PORG-NOT-READY
    // status is unaffected by THIS branch and keeps refusing both operations exactly as
    // before through it, and this is strictly additive: it never touches GUARDALLOW-1's
    // `plan-partial-authority` branch or any other existing allowlist entry. (restart-required
    // no longer belongs in that "every other status" set as of
    // RESTART_LIFECYCLE_SCRATCH_WRITE above: both `mkdir scratch` and a
    // `scratch/incident-report.md` write are now ALSO admitted at restart-required, via that
    // separate, more general scratch lane -- not via this partial-only one.)
    const partialLifecycleDiagnosisWrite = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && error.lifecycleStatus === "partial"
      && ((toolName === "Bash" && isPartialLifecycleScratchDirCreate((input.tool_input.command ?? input.tool_input.CommandLine), root))
        || isPartialLifecycleIncidentReportWrite(input, root));
    if (partialLifecycleDiagnosisWrite) return verdict(0);
    // NVA-GF-SCRATCH (backlog: 2026-08-28-a-scratch-write-is-refused-during-intake-against-the-
    // documented-exemption.md): a fresh, not-yet-onboarded session sitting at `intake-required`
    // or `intake-design-questions-required` could write NOTHING at all, including its own
    // scratch/ throwaway notes -- contradicting the pipeline-start skill's own claim that
    // scratch/ is always safe, and giving a consumer project (no plugin source to read) no
    // route forward at all. Scoped to INTAKE_LIFECYCLE_STATUSES only -- every other
    // PORG-NOT-READY status is unaffected and keeps refusing both operations exactly as before.
    const intakeLifecycleScratchWrite = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && INTAKE_LIFECYCLE_STATUSES.has(error.lifecycleStatus)
      && (isIntakeLifecycleScratchWrite(input, root, dependencies)
        || (toolName === "Bash" && isIntakeLifecycleScratchMkdir((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies)));
    if (intakeLifecycleScratchWrite) return verdict(0);
    // NVA-MICRO-1 (backlog: 2026-08-09-restart-resume-hint-write-misses-the-project-
    // prefix.md): a restart-required write that already missed the exact admission above
    // (isRestartResumeHintInputWrite) but names the same basename gets the correct path
    // spelled out directly in the denial, instead of only the generic message -- named here,
    // never widening what is actually admitted (verdict(0) is still returned only from the
    // exact-match branch above).
    const restartResumeHintNearMissHint = restartRequired && restartResumeHintNearMissWrite(input, root)
      ? `This write's basename matches the one resume-hint input this gate admits during a `
        + `restart, but the path is wrong. The only path admitted is exactly `
        + `${RESTART_RESUME_HINT_INPUT_PATH} (relative to the project root).`
      : null;
    // NVA-T-READYKEYS: named separately from the "not ready" branch above -- an observation
    // that failed the ready-gate's own shape validation is a different cause from the
    // lifecycle genuinely reporting not-ready, and the two must not render identically.
    const invalidObservation = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-INVALID-OBSERVATION"
      && error.intent === "session";
    const sessionCapabilityFailurePhase = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && error.lifecycleStatus === "session-capability-unavailable"
      && isSessionCapabilityFailurePhase(error.sessionCapabilityFailurePhase)
      ? error.sessionCapabilityFailurePhase
      : null;
    // NVA-R15-ROOTADMIT: same discoverability fix as restartResumeHintNearMissHint above,
    // for a different near miss -- a recognised sanctioned-script invocation refused only
    // because its --root token resolves to a different physical location than this guard's
    // own root. Mutually exclusive with restartResumeHintNearMissHint by construction (one
    // fires only for WRITE_TOOLS, the other only for toolName === "Bash"), so a plain
    // fallback is enough -- never both truthy for the same denial.
    const rootMismatch = toolName === "Bash"
      ? rootIdentityMismatch((input.tool_input.command ?? input.tool_input.CommandLine), root)
      : null;
    const rootIdentityMismatchHint = rootMismatch
      ? `This command's shape is otherwise recognised, but its --root value `
        + `("${rootMismatch.typedValue}", resolving to ${rootMismatch.resolvedTyped}) is not `
        + `the same project root as this guard's own root (${rootMismatch.root}) -- the `
        + "refusal is a root-identity mismatch, not an unadmitted command shape."
      : null;
    // C23 (AC-108): at runtime-initialization-required the refusal named no action. Print the onboarding's own observed nextAction
    // (observedRuntimeInitializationCommand), on one line; nothing is printed when it cannot be observed.
    const runtimeInitializationCommand = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY"
      && error.intent === "session"
      && error.lifecycleStatus === "runtime-initialization-required"
      ? observedRuntimeInitializationCommand(root, dependencies)
      : null;
    // C72 W1-G (C16): before the bootstrap bind the text named `<plugin-root>` and `<project root>` placeholders and no command to run. The read-only inspection that returns the next
    // step is spelled out with this plugin's path and `"$PWD"` for the project root (the guard reads `$PWD` as the root; the project path itself stays out of a denial text, which the
    // pin "non-ready write denials surface only the typed lifecycle status and recovery route" requires). Text only: it is the command bootstrap prints, which the guard already admits.
    const inspectWord = (word) => (/^[A-Za-z0-9_@%+=:,./-]+$/u.test(word) ? word : `'${word.replace(/'/gu, "'\\''")}'`);
    const bootstrapInspectLine = error instanceof ProjectOnboardingReadyError
      && error.code === "PORG-NOT-READY" && error.intent === "session" && error.lifecycleStatus === "bootstrap-binding-required"
      ? `Next command (read-only, run exactly this, from the project root): node ${inspectWord(join(PLUGIN_ROOT, "scripts", "project-onboarding-v3.mjs"))} inspect --root "$PWD" --intent session`
      : null;
    const nextActionLine = runtimeInitializationCommand === null ? bootstrapInspectLine : `${LIFECYCLE_NEXT_ACTION_LINE_PREFIX}${runtimeInitializationCommand}`;
    return toolName === "Bash"
      && (isSanctionedLifecycleCommand((input.tool_input.command ?? input.tool_input.CommandLine), root, { notReady: true })
        // C75 AA: the one repair of an empty legacy State file (it is the file a stray `touch` leaves), admitted whatever made the lifecycle not ready.
        || isEmptyLegacyStateRemoval((input.tool_input.command ?? input.tool_input.CommandLine), root)
        || isSanctionedGhReadOnlyDiagnostic((input.tool_input.command ?? input.tool_input.CommandLine), root)
        || isPreBindReadOnlyQuery((input.tool_input.command ?? input.tool_input.CommandLine), root))
      ? verdict(0)
      : blocked(
        "GUARD-LIFECYCLE-NOT-READY",
        error instanceof ProjectOnboardingReadyError
          && error.code === "PORG-NOT-READY"
          && error.intent === "session"
          ? error.lifecycleStatus
          : null,
        [],
        "",
        null,
        null,
        [restartResumeHintNearMissHint ?? rootIdentityMismatchHint
          ?? (toolName === "Bash" ? scriptHelpRefusalHint((input.tool_input.command ?? input.tool_input.CommandLine), root) : null)
          ?? (toolName === "Bash" ? bareGitConfigReadHint((input.tool_input.command ?? input.tool_input.CommandLine), root) : null),
        nextActionLine, isBlankLegacyState(root) ? emptyLegacyStateLine() : null].filter((line) => line !== null && line !== undefined).join("\n") || null,
        invalidObservation,
        true,
        sessionCapabilityFailurePhase,
      );
  }
  if (!exactReadyReceipt(receipt)) return blocked();
  // D4 / AC-17: readiness proves the session can act, but not that the active
  // work package has a resolved architecture adoption disposition. Enforce at
  // the one command that grants implementation authority, after readiness so
  // an unready session retains its established recovery routes.
  if (toolName === "Bash") {
    const adoptionVerdict = architectureAdoptionAuthorityVerdict(
      root,
      input.tool_input.command ?? input.tool_input.CommandLine,
      dependencies,
    );
    if (adoptionVerdict !== null) return adoptionVerdict;
    const fitnessVerdict = architectureFitnessAuthorityVerdict(
      root,
      input.tool_input.command ?? input.tool_input.CommandLine,
      dependencies,
    );
    if (fitnessVerdict !== null) return fitnessVerdict;
    const qualificationVerdict = fitnessModelQualificationObservation(
      root,
      input.tool_input.command ?? input.tool_input.CommandLine,
      dependencies,
    );
    const rigorVerdict = minimumRigorObservation(
      root,
      input.tool_input.command ?? input.tool_input.CommandLine,
      dependencies,
    );
    if (qualificationVerdict !== null || rigorVerdict !== null) {
      return verdict(0, `${qualificationVerdict?.stderr ?? ""}${rigorVerdict?.stderr ?? ""}`);
    }
  }
  if (ownsVerificationContext && !isSourceOwnedContinuityVerificationCommand(
    input.tool_input.command ?? input.tool_input.CommandLine, root, dependencies,
  )) return verdict(2, "OSV-GUARD-CONTEXT-INVALID: owning verification context changed before final admission.\n");
  if (ownsControllerAdmission && !isSourceOwnedOwningVerificationControllerCommand(
    input.tool_input.command ?? input.tool_input.CommandLine, root, dependencies,
  )) return verdict(2, "OSV-CONTROLLER-INVOCATION-INVALID: fixed Controller inputs changed before final admission.\n");
  // C75 AA: a leftover empty legacy State file does not make the lifecycle not ready; it is named once, with its repair. (The ready gate admits no diagnostic of its own for it, so the guard looks.)
  return isBlankLegacyState(root) ? verdict(0, `${emptyLegacyStateLine()}\n`) : verdict(0);
}

function emptyLegacyStateLine() {
  return `Advisory: ${LEGACY_STATE} is an empty leftover (harmless; the neutral State is the one in use). Remove it with exactly: ${LEGACY_STATE_BLANK_REPAIR_COMMAND}`;
}
