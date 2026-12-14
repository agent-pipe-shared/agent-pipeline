#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// Usage: node plugins/pipeline-core/scripts/onboarding-init.mjs --root <project-dir> [--runner claude|codex|antigravity] [--step-cap <n>]

import { spawnSyncClosed } from "../lib/sync-process.mjs";
import { performance } from "node:perf_hooks";
import { readFileSync, existsSync as actorExistsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { printOnboardingInitResult } from "../lib/onboarding-driver-output.mjs";
import { authorIdentityPreflight, withPipelineActorAsk, withProposalsInFields, withProposedAuthorAndActor } from "../lib/onboarding-init-first-form.mjs";
import { probeOnboardingWritability, writabilityStop } from "../lib/onboarding-writability-probe.mjs";
import { resolveInitialAnswersState } from "../lib/onboarding-initial-answers-state.mjs";
import { heldIdentityChoice, normalizePipelineActorAssignment, writePipelineActorAssignment } from "../lib/pipeline-actor-assignment.mjs";
import { narrowOwnNewPrivateState, windowsPrivateStateCause } from "../lib/windows-authority-readiness.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { openRequiredScannerFindings } from "./toolchain-preflight.mjs";
import { PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA, INITIAL_ROUND_INTAKE_CONSENT_GUIDANCE, INITIAL_ROUND_INTAKE_CONSENT_CLAUDE_GUIDANCE, INITIAL_ROUND_INTAKE_CONSENT_MATERIAL_GUIDANCE, ADVISOR_EXPORT_FOLDED_GUIDANCE, REMOTE_PUSH_PLANNED_GUIDANCE, withFieldsAtOnce, shellWord } from "../lib/project-onboarding-v3.mjs";
import { boundedOpaqueCopyCommand } from "../lib/copy-safe-command.mjs";
import { readActivationResume, writeActivationResume } from "./onboarding-consent-mark.mjs";
import { BOOTSTRAP_TRUST_RECOVERY_SCRIPT_PATH, DEFAULT_RUN_BUDGET_MS, DEFAULT_STEP_CAP, ONBOARDING_SCRIPT_PATH, PUSH_APPROVAL_MODES, SCHEMA, applyTrustAnchorBootstrap, canonicalJson, parseArgs, parseJsonFile, usage } from "../lib/onboarding-init-cli-support-1.mjs";
import { applyInitialOnboardingAnswersCore } from "../lib/onboarding-init-cli-support-2.mjs";

export { DEFAULT_RUN_BUDGET_MS, DEFAULT_STEP_CAP, EXISTING_PUBLIC_TRUST_ANCHOR_SCHEMA, SCHEMA, applyExistingPublicTrustAnchorMaterialization, applyTrustAnchorBootstrap, planExistingPublicTrustAnchorMaterialization } from "../lib/onboarding-init-cli-support-1.mjs";

/**
 * Applies the first driver question as one bounded, replayable transaction. The values
 * remain argv data throughout: no shell string is assembled. Git identity is held in
 * the root-bound private receipt until the first commit, never written to Git config here.
 * The generated source is changed only at its validated approval scalars,
 * and a repo-private receipt makes the per-repository confirmation durable across restart.
 */
const ALLOWED_RISK_MODES = new Set(["auto", "critic", "critic+po", "po"]), DEFAULT_RISK_THRESHOLDS = Object.freeze({ low: "auto", medium: "critic", high: "critic+po" });
/** GF16-33: Normalize configurable risk-class review thresholds for onboarding calibration output. */
export function normalizeRiskReviewThresholds(input = null) { return !input || typeof input !== "object" || Array.isArray(input) ? { ...DEFAULT_RISK_THRESHOLDS } : Object.fromEntries(Object.entries(DEFAULT_RISK_THRESHOLDS).map(([k, d]) => [k, typeof input[k] === "string" && ALLOWED_RISK_MODES.has(input[k]) ? input[k] : d])); }
export function applyInitialOnboardingAnswers(params = {}) {
  const { pipelineActor = null, deliveryTarget = null, riskThresholds = null, ...rest } = params ?? {};
  let label = null;
  if (pipelineActor !== null && pipelineActor !== undefined && pipelineActor !== "none") {
    const normalized = normalizePipelineActorAssignment({ label: pipelineActor });
    if (!normalized.ok) return { ok: false, code: "INITIAL-ANSWERS-ACTOR-INVALID" };
    label = normalized.assignment.label;
  }
  const result = applyInitialOnboardingAnswersCore(rest);
  if (!result?.ok) return result;
  const enrich = (r) => ({ ...r, ...(typeof deliveryTarget === "string" && deliveryTarget.trim() ? { deliveryTarget: deliveryTarget.trim() } : {}), ...(riskThresholds ? { reviewThresholds: normalizeRiskReviewThresholds(riskThresholds) } : {}) });
  if (label === null) return enrich(result);
  const root = resolve(rest.rootDir);
  for (const repositoryCapability of ["local", "host-managed"]) {
    let held = false;
    try { held = actorExistsSync(resolveInitialAnswersState(root, repositoryCapability).receipt); } catch { held = false; }
    if (!held) continue;
    const written = writePipelineActorAssignment({ root, repositoryCapability, label });
    return written.ok ? enrich(result) : { ok: false, code: "INITIAL-ANSWERS-ACTOR-WRITE-FAILED" };
  }
  return { ok: false, code: "INITIAL-ANSWERS-ACTOR-WRITE-FAILED" };
}

/**
 * Runs one onboarding-cli invocation and classifies the outcome. Never throws: every
 * failure mode (the process itself could not start, stdout was not valid JSON, or the
 * process exited non-zero) is folded into a typed `ok: false` result the caller reports
 * rather than crashes on.
 */
// C28-ONBOARDING-QUESTIONS (PO decision 2026-11-10; Codex run: `spawnSync node EPERM` in the middle of the init, only the host route worked). The execution
// route is checked BEFORE the first mutating step and the host route is named in the answer, so nothing fails half way and nothing was changed.
const HOST_ROUTE_CODES = new Set(["EPERM", "EACCES"]);

// C32 (Codex greenfield 2026-11-19: the first inspect step failed with `spawnSync node EPERM` and needed an escalated retry). A published action names the
// bare executable `node`, which a sandboxed child resolves through PATH to a version-manager install it may not start. The Driver is itself running on a node
// that can start, so a bare `node` is spawned as that same interpreter (`process.execPath`); every other executable is spawned exactly as published.
function reachableNode(executable) {
  return executable === "node" ? process.execPath : executable;
}

function isNodeExecutable(executable) {
  const base = String(executable ?? "").split(/[\\/]/u).pop().toLowerCase();
  return executable === process.execPath || base === "node" || base === "node.exe";
}

export function createOnboardingRun(spawn = spawnSyncClosed) {
  return (command, args = [], options = {}) => {
    if (!Array.isArray(args)) { options = args ?? {}; args = []; }
    const opts = options ?? {};
    const nextOptions = isNodeExecutable(command) && opts.stdio === undefined && opts.outputThroughFiles === undefined
      ? { ...opts, outputThroughFiles: true }
      : opts;
    return spawn(command, args, nextOptions);
  };
}

export const defaultOnboardingRun = createOnboardingRun();

/** Default route probe: can this context start the executable at all? Only a refused start (no status, EPERM/EACCES) says no; anything else is the step's own business. */
function probeExecutionRoute(executable) {
  if (!isNodeExecutable(executable)) return { ok: true };
  const result = spawnSyncClosed(reachableNode(executable), ["--version"], { encoding: "utf8", shell: false, timeout: 10_000, windowsHide: true, outputThroughFiles: true });
  const code = result?.error?.code;
  return (result?.status === null || result?.status === undefined) && HOST_ROUTE_CODES.has(code) ? { ok: false, code } : { ok: true };
}

function hostRouteReadback({ root, runner, cause, mutationsExecuted }) {
  return {
    executionBoundary: "host",
    cause,
    mutationsExecuted,
    guidance: `This execution context refuses to start child processes (${cause}), so the onboarding cannot run here. ${mutationsExecuted === 0 ? "Nothing was changed. " : "Earlier steps are on disk; the run resumes from them. "}Run retryAction at the host boundary (outside the sandbox, with the host route this runner offers) from its first call; do not retry it inside the sandbox.`,
    retryAction: {
      kind: "command", executable: process.execPath,
      argv: [fileURLToPath(import.meta.url), "--root", root, ...(runner ? ["--runner", runner] : [])],
      mutation: false, requiresConfirmation: false, executionBoundary: "host",
      expected: { schema: SCHEMA },
    },
  };
}

function runOnboardingStep({ executable, argv, run, env = null, projectRoot = null, timeout }) {
  const options = { encoding: "utf8", shell: false, maxBuffer: 8 * 1024 * 1024, timeout, killSignal: "SIGKILL" };
  // Supplying `env` lets callers override what the spawned
  // `project-onboarding-v3.mjs` CLI resolves its homedir against (see that script's own
  // `PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE` handling), extending across the process
  // boundary the same injected-dependency pattern the in-process library callers already
  // have (lib/machine-plane.mjs `homedirFn`). Explicit-`--root` actions with no supplied
  // environment keep spawnSync's normal environment inheritance unchanged.
  // Some returned project actions intentionally use the pipeline-state CLI,
  // whose project selector is CLAUDE_PROJECT_DIR rather than --root. Bind only
  // that closed, root-less shape: actions that already carry --root preserve
  // their published argv and their normal child environment exactly as before.
  const bindProjectRoot = typeof projectRoot === "string"
    && projectRoot.length > 0
    && Array.isArray(argv)
    && !argv.includes("--root");
  if (env || bindProjectRoot) {
    const inherited = env ?? process.env;
    const homedirOverride = inherited.PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE;
    // The project-onboarding CLI consumes the explicit variable above, while a few
    // machine-plane helpers it delegates to still reach Node's process-level
    // `os.homedir()` default. Keep both reads on the same caller-selected fixture home:
    // POSIX resolves that default through HOME and Windows through USERPROFILE. Without
    // this bridge, a driver call carrying an explicit hermetic home could still seed the
    // real operator's registered key into the disposable project.
    options.env = {
      ...inherited,
      ...(typeof homedirOverride === "string" && homedirOverride.length > 0
        ? { HOME: homedirOverride, USERPROFILE: homedirOverride }
        : {}),
      ...(bindProjectRoot ? { CLAUDE_PROJECT_DIR: projectRoot } : {}),
    };
  }
  const result = run(reachableNode(executable), argv, options);
  if (result?.error?.code === "ETIMEDOUT") {
    return { ok: false, faultCode: "execution-budget-exhausted", exitCode: result.status ?? null, stderr: "The child exceeded the remaining onboarding budget. Its operation may be partial; re-inspect before any retry." };
  }
  if (result?.error && !isSuccessfulSpawn(result)) {
    // C28-ONBOARDING-QUESTIONS: a spawn the sandbox refused before the child started (no exit status, EPERM/EACCES) is a route problem, not a failed command.
    const neverStarted = (result.status === null || result.status === undefined) && HOST_ROUTE_CODES.has(result.error?.code);
    return { ok: false, faultCode: "spawn-failed", exitCode: result.status ?? null, stderr: String(result.error?.message ?? ""), ...(neverStarted ? { hostRouteCause: result.error.code } : {}) };
  }
  const exitCode = result?.status ?? null;
  let parsed = null;
  let parseFailed = false;
  try {
    parsed = JSON.parse(String(result?.stdout ?? ""));
  } catch {
    parseFailed = true;
  }
  if (parseFailed) {
    return {
      ok: false,
      faultCode: "unparseable-output",
      exitCode,
      stdout: String(result?.stdout ?? "").slice(0, 4000),
      stderr: String(result?.stderr ?? "").slice(0, 4000),
    };
  }
  if (exitCode !== 0) {
    return { ok: false, faultCode: "nonzero-exit", exitCode, output: parsed, stderr: String(result?.stderr ?? "").slice(0, 4000) };
  }
  return { ok: true, exitCode, output: parsed };
}

function isPlainSuccessfulCommandOutput(stepResult) {
  if (stepResult?.faultCode !== "unparseable-output" || stepResult.exitCode !== 0) return false;
  const trimmed = String(stepResult.stdout ?? "").trimStart();
  // A JSON-shaped document that failed parsing is malformed protocol output,
  // never a successful human-text command. Empty stdout and ordinary CLI
  // status prose are both legitimate success shapes for a published command
  // whose durable effect is observed by the following fresh inspect.
  return !trimmed.startsWith("{") && !trimmed.startsWith("[");
}

function buildInspectArgv(root, runner) {
  return runner === null
    ? [ONBOARDING_SCRIPT_PATH, "inspect", "--root", root]
    : [ONBOARDING_SCRIPT_PATH, "inspect", "--root", root, "--runner", runner];
}

/**
 * Reads `nextAction.pendingAsks` (the library's own sibling-ask channel;
 * lib/project-onboarding-v3.mjs `withPendingAsksSurfacedOnNextAction()`) generically: this
 * driver holds no knowledge of what any individual ask MEANS, only that a well-formed
 * pending ask is an object carrying a string `kind` -- the same shape every `collect-input`
 * action already uses elsewhere in this protocol, so recognizing it is protocol handling,
 * not domain knowledge. Absent is not malformed -- most `nextAction`s carry none.
 * Present-but-not-an-array, or an array with any entry that is not itself an object with a
 * string `kind`, is malformed: reported rather than either crashed on or silently treated
 * as "no pending asks" (NVA-V3-PENDINGASKS DoD 4).
 */
function extractPendingAsks(nextAction) {
  const raw = nextAction && typeof nextAction === "object" ? nextAction.pendingAsks : undefined;
  if (raw === undefined) return { present: false, malformed: false, asks: [] };
  if (!Array.isArray(raw)) return { present: true, malformed: true, asks: [] };
  const wellShaped = raw.every((entry) => entry !== null && typeof entry === "object" && typeof entry.kind === "string");
  if (!wellShaped) return { present: true, malformed: true, asks: [] };
  return { present: true, malformed: false, asks: raw };
}

// A planner may return an attended external action after the driver has
// executed its safe, repository-local preparation step (for example, writing
// the exact signature request).  Preserve its structured argv, but add the
// shared bounded renderer before returning it to a runner.  Otherwise the
// runner sees a long dynamic signing command without the copy-safe rendering
// that the same action receives when surfaced directly by V4 inspection.
function renderExternalOperatorAction(action) {
  if (typeof action?.executable !== "string"
    || !Array.isArray(action.argv)
    || !action.argv.every((part) => typeof part === "string")) return action;
  try {
    const command = [action.executable, ...action.argv].map(shellWord).join(" ");
    return {
      ...action,
      action: {
        executable: action.executable,
        argv: [...action.argv],
        command,
        copyCommand: boundedOpaqueCopyCommand(command),
      },
    };
  } catch {
    // The underlying external action remains authoritative.  Never substitute
    // an invented rendering when an argv value is not safely renderable.
    return action;
  }
}

const TRUST_ANCHOR_BOOTSTRAP_FLAGS = new Set([
  "--trust-anchor-mode",
  "--trust-anchor-directory",
  "--trust-anchor-human-name",
  "--trust-anchor-existing-key",
]);

function isTrustAnchorAction(action) {
  const argv = action?.applyAction?.argv;
  return Array.isArray(argv) && argv.some((part) => TRUST_ANCHOR_BOOTSTRAP_FLAGS.has(part));
}

function initialAnswersActionWithoutTrustAnchor(action) {
  if (!isTrustAnchorAction(action) || !action.applyAction.argv.includes("--human-approval")) return action;
  const asksLanguage = action.inputs?.some((input) => input?.name === "language") === true;
  // C28-ONBOARDING-QUESTIONS: with the Advisor export folded into the first consent the round no longer asks it; the rewritten guidance says so too.
  const asksAdvisor = action.inputs?.some((input) => input?.name === "advisorExportConsent") === true;
  const trustFollowUp = (action.inputs ?? []).filter((input) => String(input?.name ?? "").startsWith("trustAnchor")).map((input) => ({ name: input.name, default: null }));
  const argv = [];
  for (let index = 0; index < action.applyAction.argv.length; index += 1) {
    const part = action.applyAction.argv[index];
    if (TRUST_ANCHOR_BOOTSTRAP_FLAGS.has(part)) {
      index += 1;
      continue;
    }
    argv.push(part);
  }
  return {
    ...action,
    inputs: (action.inputs ?? []).filter((input) => !String(input?.name ?? "").startsWith("trustAnchor")),
    ...(trustFollowUp.length === 0 ? {} : { followUpIfSignature: trustFollowUp }),
    guidance: `Collect this initial PO round (present any pre-filled reviewedDefaults — including detected git config author, approval mode, language, and declined Advisor export — as one compact default block so the PO can confirm defaults in one reply or change individual items): the repository-local Git author, shared human-approval policy${asksAdvisor ? ", and explicit approved|declined repository-data export consent for the same-runner Advisor" : ""}${asksLanguage ? ", plus an explicit de|en language choice" : "; the already-confirmed intake language is carried forward without another question"}${action.precedingApplyAction === undefined ? "" : ", plus the intake consent values collected in this same round"}. ${asksAdvisor ? "Declined keeps the Advisor disabled; never infer approval from using the Pipeline." : ADVISOR_EXPORT_FOLDED_GUIDANCE} The one signature|chat answer governs design/plan approval as well as push approval; it is not a push-only preference. Replace each placeholder in applyAction.argv with the matching verbatim answer, then execute that exact returned action once. The selected values are held in a repository-bound receipt; approval is written consistently as gates.human_approval and gates.push_approval${action.precedingApplyAction === undefined ? ", and later intake consent reuses the confirmed language without asking again. " : ". "}A selected "chat" route is terminal-free attributed approval and completes without a signing key or trust anchor. A selected "signature" route keeps detached proofs and re-enters this public driver before it surfaces the separate existing/new trust-anchor action. ${action.precedingApplyAction === undefined ? "" : INITIAL_ROUND_INTAKE_CONSENT_GUIDANCE + (action.precedingExistingFileApplyAction === undefined ? INITIAL_ROUND_INTAKE_CONSENT_CLAUDE_GUIDANCE : INITIAL_ROUND_INTAKE_CONSENT_MATERIAL_GUIDANCE)}${REMOTE_PUSH_PLANNED_GUIDANCE}Do not reconstruct git config, machine-plane, intake, or key-setup commands.`,
    applyAction: { ...action.applyAction, argv },
  };
}

function persistedInitialPushApproval(root, repositoryCapability = "local") {
  let receiptPath;
  try { receiptPath = resolveInitialAnswersState(root, repositoryCapability).receipt; }
  catch { return null; }
  const receipt = parseJsonFile(receiptPath, readFileSync);
  return receipt?.schema === PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA
    && receipt.root === root
    && PUSH_APPROVAL_MODES.has(receipt.pushApprovalPreference)
    ? receipt.pushApprovalPreference
    : null;
}

/**
 * C75 X (PO tile 2026-12-03): where the first form would be shown and no initial answer is recorded yet, a probe checks that Git, the Pipeline's state folder, `project/` and
 * `scratch/` are writable (create and remove one file each). A refusal stops here, before the PO answers anything, with the cause per path and the repair for this runner.
 * A host-managed repository keeps `.git` reserved by design, so only its project and scratch folders are probed. Returns null where nothing is refused.
 */
function writabilityStopFor(core, root, options, exists) {
  if (!FIRST_ROUND_OUTCOMES.includes(core.outcome)) return null;
  for (const capability of ["local", "host-managed"]) {
    try { if (exists(resolveInitialAnswersState(root, capability).receipt)) return null; } catch { /* no receipt state yet: nothing was answered */ }
  }
  const causes = probeOnboardingWritability({ root, hostManaged: core.final?.repository?.mode === "host-managed", writeProbe: options.writeProbe });
  const runner = options.runner ?? null;
  return causes.length === 0 ? null : writabilityStop({ core, causes, root, runner, schema: SCHEMA, retryArgv: [fileURLToPath(import.meta.url), "--root", root, ...(runner ? ["--runner", runner] : [])] });
}

// C75 X: `git config` is read with the environment the driver's own steps run in (the fixture-home override included), so a proposal never comes from another home.
function gitConfigReader(env) {
  const base = env ?? process.env;
  const home = base.PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE;
  const gitEnv = typeof home === "string" && home.length > 0 ? { ...base, HOME: home, USERPROFILE: home } : base;
  return { spawnSync: (command, args, options) => spawnSyncClosed(command, args, { ...options, env: gitEnv }) };
}

function normalizeOnboardingDriverOutput(output, root, env = null) {
  const nextAction = output?.nextAction;
  if (!nextAction || typeof nextAction !== "object" || !Array.isArray(nextAction.pendingAsks)) return output;
  const pushApproval = persistedInitialPushApproval(root, output?.repository?.mode ?? "local");
  const gitConfig = gitConfigReader(env);
  const pendingAsks = nextAction.pendingAsks
    .map((action) => withProposalsInFields(withFieldsAtOnce(withProposedAuthorAndActor(withPipelineActorAsk(initialAnswersActionWithoutTrustAnchor(action)), root, gitConfig))))
    .filter((action) => pushApproval !== "chat" || !isTrustAnchorAction(action));
  return pendingAsks.length === nextAction.pendingAsks.length
    && pendingAsks.every((action, index) => action === nextAction.pendingAsks[index])
    ? output
    : { ...output, nextAction: { ...nextAction, pendingAsks } };
}

/**
 * The driver loop itself. `run` (spawnSync-shaped: `(executable, argv, options) =>
 * { status, stdout, stderr, error }`) is the sole injection seam, so tests can either
 * spawn the real onboarding CLI against a real temporary directory, or supply a synthetic
 * responder to exercise the step-cap path without a genuinely non-converging real chain.
 *
 * `env`, when supplied, is threaded into every spawned step's own `options.env`
 * (`runOnboardingStep`) -- a caller-supplied override the default `spawnSync` respects
 * exactly like any other spawn option. Left `null` (the default), a step's options carry
 * no `env` key at all, so the child inherits the real process environment exactly as
 * before this parameter existed. The intended use is threading a fixture `HOME` (via
 * `PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE`, honoured by `project-onboarding-v3.mjs`'s own
 * `main()`) across the process boundary, so this driver's result does not depend on
 * whatever machine-plane state happens to live under the real caller's `$HOME`
 * (backlog: 2026-08-28-a-verify-gate-suite-reads-real-machine-state-through-a-subprocess).
 */
const FIRST_ROUND_OUTCOMES = ["pending-asks", "collect-input"];

// PO decision 2026-11-08: Antigravity only sees a repository that existed when the session started, so `Workspace: "branch"` would fail at the first code
// worker, after the design sign-off. When this driver call created the repository, the run stops here and names the restart, before the first question round.
function antigravityRestartStop(result, root, hadRepository, exists) {
  if (hadRepository || result.runner !== "antigravity" || !FIRST_ROUND_OUTCOMES.includes(result.outcome) || !exists(join(root, ".git"))) return null;
  return {
    schema: SCHEMA, runner: result.runner, root, outcome: "runner-restart-required",
    stepCap: result.stepCap, stepsExecuted: result.stepsExecuted, steps: result.steps,
    restart: {
      reason: "This onboarding created the project's Git repository, and Antigravity only recognizes a repository that existed when the session started. Without a restart the first code worker would be refused.",
      humanAction: "Close Antigravity, open it again on this folder and start the session the normal way. The onboarding continues from the state on disk; no answer is lost, because no question has been asked yet.",
      agentGuidance: "Run the consent record action first if you hold one, tell the human exactly this restart, then stop. Do not ask the onboarding questions in this session; they come after the restart.",
    },
    final: null,
  };
}

// PO decision 2026-11-08: the Windows rights step can only be done by the human, so it stands next to the other first-round questions instead of stopping the run later.
function withWindowsRightsAsk(result, root, platform, privateStateCause) {
  if (platform !== "win32" || !FIRST_ROUND_OUTCOMES.includes(result.outcome)) return result;
  let cause = null;
  try { cause = privateStateCause({ projectRoot: root }); } catch { return result; }
  if (cause?.reason !== "WIN-AUTH-PRIVATE-ROOT") return result;
  const ask = {
    kind: "operator-step", name: "windowsPrivateStateRights", path: cause.path,
    summary: cause.nextAction.summary, commands: cause.nextAction.repairPreview.commands,
    // C68 A4: the cause, the exact command, the consent and the restart as ONE text, relayed to the human in this order before the apply is tried.
    ...(typeof cause.nextAction.bundledStep === "string" && cause.nextAction.bundledStep !== "" ? { bundledStep: cause.nextAction.bundledStep } : {}),
    guidance: "Show this step together with the other questions of this round. The human runs the one command for their shell in their own terminal; the agent never runs it. Afterwards run the same driver command again; the step disappears once the folder is secure.",
  };
  return withFirstRoundAsks(result, [ask]);
}

/** Appends operator asks to a first-round result: the top-level list and both printed copies (collectInput, final.nextAction) carry them. */
function withFirstRoundAsks(result, asks) {
  const extend = (action) => (Array.isArray(action?.pendingAsks) ? { ...action, pendingAsks: [...action.pendingAsks, ...asks] } : action);
  return {
    ...result,
    pendingAsks: [...(Array.isArray(result.pendingAsks) ? result.pendingAsks : []), ...asks],
    ...(result.collectInput ? { collectInput: extend(result.collectInput) } : {}),
    ...(result.final?.nextAction ? { final: { ...result.final, nextAction: extend(result.final.nextAction) } } : {}),
  };
}

/**
 * C75 GW-17 (Claude/Windows 070_15; PO tile 2026-12-02): the start preflight reported osv-scanner installed at an untrusted location, but that finding
 * is non-gating, so the session never asked and the feature close stopped on it hours later. An open required scanner now STOPS the onboarding: each
 * one that cannot run stands beside the first-round questions (so the human sees the step early) and, where the driver's own result would be `ready`,
 * the outcome is `required-tools-missing` instead. Each carries the machine's exact repair verbatim (an untrusted location is told to be trusted, never
 * reinstalled) and its install doc; there is no deferral action, and a deferral recorded on this machine does not lift the stop. A probe that cannot
 * run adds nothing.
 */
function readOpenRequiredTools(root, platform, probe) {
  let open = [];
  try { open = probe({ rootDir: root, platform }); } catch { return []; }
  return (Array.isArray(open) ? open : []).filter((finding) => typeof finding?.tool === "string" && typeof finding.repair?.summary === "string").map((finding) => ({
    tool: finding.tool, cause: finding.cause, summary: finding.repair.summary,
    ...(typeof finding.repair.installDoc === "string" ? { installDoc: finding.repair.installDoc } : {}),
    ...(finding.repair.deferred === true ? { deferredOnThisMachine: true } : {}),
  }));
}

function withRequiredToolAsks(result, tools) {
  if (tools.length === 0 || !FIRST_ROUND_OUTCOMES.includes(result.outcome)) return result;
  return withFirstRoundAsks(result, tools.map((tool) => ({
    kind: "operator-step", name: "requiredTool", ...tool,
    guidance: `Show this tool together with the other questions of this round. The onboarding waits until ${tool.tool} is ready: the human carries out the summary's step in their own terminal (the agent never runs an installer and never edits the trusted-roots file); afterwards run the same driver command again, and the step disappears once ${tool.tool} is ready. A deferral recorded on this machine does not lift it.`,
  })));
}

/** Where the driver's own result would be `ready`, an open required tool makes it `required-tools-missing`; exit code 0, like the other outcomes that wait for the human. */
function withRequiredToolsStop(result, tools) {
  if (tools.length === 0 || result.outcome !== "ready") return result;
  return {
    ...result, outcome: "required-tools-missing", requiredTools: tools,
    nextStep: "The onboarding is not finished: each listed required tool is not ready. The human carries out the listed step for each tool in their own terminal (the agent never installs a tool and never writes the trusted-roots file); afterwards rerun the same driver command. A deferral recorded on this machine does not lift this stop.",
  };
}

/**
 * C68 F3: on Windows `git worktree add` fails with "Filename too long" for the 64-hex evidence names unless the repository-local `core.longpaths` is
 * true (a repository-local setting applies to every worktree). Set after the driver's steps, never inside an apply transaction: the portable seed
 * records the Git control tree it created and refuses its own rollback when that tree changed. Idempotent; the start preflight reports the value.
 * Returns whether the key was written; never throws.
 */
export function setRepositoryLongPaths({ projectRoot, spawn = spawnSyncClosed, exists = actorExistsSync } = {}) {
  try {
    if (!exists(join(projectRoot, ".git"))) return false;
    return spawn("git", ["config", "--local", "core.longpaths", "true"], { cwd: projectRoot, encoding: "utf8", shell: false, windowsHide: true, timeout: 10_000 })?.status === 0;
  } catch { return false; }
}

// C72b O1: the outcomes that prove the driver's own inspect walk got past the restart (the activated state is in place); anything else skips nothing.
const ACTIVATION_VERIFIED_OUTCOMES = new Set(["ready", "required-tools-missing", "collect-input", "pending-asks", "external-operator"]);

/**
 * C72b O1 (Codex 070_15 line ~120, AGY 11-34): a valid Codex activation resume record (written by `codex-onboarding-launch.mjs` right before it starts the new session) says the
 * restart happened. The driver's own inspect anchor has just verified the state, so a verified outcome tells the agent not to run the onboarding inspection again; an outcome that did
 * not get past the restart skips nothing. The Antigravity record is written by the session that STILL has to be closed, so it proves no restart: it is reported as `restart-requested` with
 * nothing to skip, and a session that itself received `runner-restart-required` has not restarted. The record is not authority and changes no readiness: absent, expired, another
 * runner's or unreadable adds no key.
 */
function withActivationResume(result, root, runner, readResume) {
  if (runner !== "codex" && runner !== "antigravity") return result;
  let read = null;
  try { read = readResume({ rootDir: root, runner }); } catch { read = null; }
  if (read?.status !== "valid") return result;
  const status = runner === "antigravity" ? "restart-requested" : ACTIVATION_VERIFIED_OUTCOMES.has(result?.outcome) ? "verified" : "not-verified";
  return { ...result, activationResume: { status, runner, activatedAt: read.record.activatedAt, skipRepeat: status === "verified" ? ["onboarding-inspection"] : [] } };
}

export function driveOnboardingInit(options = {}) {
  const { exists = actorExistsSync, platform = process.platform, privateStateCause = windowsPrivateStateCause, narrowNewPrivateState = narrowOwnNewPrivateState, setLongPaths = setRepositoryLongPaths, readResume = readActivationResume, writeResume = writeActivationResume } = options;
  // C75 GW-17: a caller-selected fixture home (PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE) stands for a disposable machine and an injected step runner
  // for a synthetic chain, so this machine's real scanners are not their state: the default probe stays off there, and an injected probe still runs.
  const fixtureHome = (options.env ?? process.env)?.PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE;
  const synthetic = (typeof fixtureHome === "string" && fixtureHome.length > 0) || typeof options.run === "function";
  const openRequiredTools = options.openRequiredTools ?? (synthetic ? () => [] : openRequiredScannerFindings);
  const hadRepository = options?.rootDir ? exists(join(resolve(options.rootDir), ".git")) : true;
  const hadStateFolder = options?.rootDir ? exists(join(resolve(options.rootDir), "project")) : true;
  const core = driveOnboardingInitCore(options);
  if (!core || typeof core !== "object" || !options?.rootDir) return core;
  const root = resolve(options.rootDir);
  // PO decision 2026-11-09: only a folder this very run created; an existing one stays the human's. The check below reads the result back.
  if (platform === "win32" && !hadStateFolder && exists(join(root, "project"))) {
    try { narrowNewPrivateState({ projectRoot: root }); } catch { /* the readback below still names the human step */ }
  }
  if (platform === "win32") { try { setLongPaths({ projectRoot: root }); } catch { /* the preflight reports a missing value */ } }
  const restart = antigravityRestartStop(core, root, hadRepository, exists);
  const unwritable = restart === null ? writabilityStopFor(core, root, options, exists) : null;
  if (unwritable !== null) return unwritable;
  if (restart !== null) {
    // C72b O1: the human restarts Antigravity once; the record lets the same command after it continue without repeating the inspection.
    let resumeRecorded = false;
    try { resumeRecorded = writeResume({ rootDir: root, runner: "antigravity" })?.ok === true; } catch { resumeRecorded = false; }
    return { ...restart, restart: { ...restart.restart, resumeRecorded } };
  }
  const tools = FIRST_ROUND_OUTCOMES.includes(core.outcome) || core.outcome === "ready" ? readOpenRequiredTools(root, platform, openRequiredTools) : [];
  const result = withActivationResume(withWindowsRightsAsk(withRequiredToolsStop(withRequiredToolAsks(core, tools), tools), root, platform, privateStateCause), root, options.runner ?? null, readResume);
  const identityPreflight = authorIdentityPreflight(root, { spawnSync: gitConfigReader(options.env).spawnSync });
  const withIdentity = identityPreflight.status === "configured" ? { ...result, authorIdentity: { status: "configured", source: identityPreflight.source } } : result;
  for (const repositoryCapability of ["local", "host-managed"]) {
    let choice = null;
    try { choice = heldIdentityChoice(root, repositoryCapability); } catch { choice = null; }
    if (choice !== null) return { ...withIdentity, heldIdentityChoice: choice };
  }
  return withIdentity;
}

function uncommittedMigrationGateStop({ root, runner, stepCap, steps, final, trackedOnly = false }) {
  const dirtyGate = spawnSyncClosed("git", ["-C", root, "status", "--porcelain", "--", "pipeline.user.yaml"], { encoding: "utf8", timeout: 10_000 });
  const lines = dirtyGate.status === 0 && typeof dirtyGate.stdout === "string"
    ? dirtyGate.stdout.split(/\r?\n/u).filter((line) => line.trim() !== "")
    : [];
  const relevant = trackedOnly ? lines.filter((line) => !line.startsWith("??")) : lines;
  if (relevant.length === 0) return null;
  return {
    schema: SCHEMA,
    runner,
    root,
    outcome: "external-operator",
    stepCap,
    stepsExecuted: steps.length,
    steps,
    externalOperator: renderExternalOperatorAction({
      kind: "external-operator",
      code: "MIGRATION-GATE-FILE-COMMIT-REQUIRED",
      uncommittedGateFiles: ["pipeline.user.yaml"],
      executable: "git",
      argv: ["-C", root, "commit", "-m", "chore(pipeline): commit runner-profile v3 migration", "--", "pipeline.user.yaml"],
      guidance: "Runner-profile v3 migration updated pipeline.user.yaml. Because pipeline.user.yaml is gate-strength protected (GS-1 / GUARD-GATE-STRENGTH-SHELL) and uncommitted changes cause fail-closed degradation of gates.human_approval (chat -> signature) and Class-9 modelSha256 drift, the PO must commit pipeline.user.yaml in an external terminal before continuing (run `git add -- pipeline.user.yaml` first if untracked, then the commit command).",
    }),
    final,
  };
}

function driveOnboardingInitCore({ rootDir, runner = null, stepCap = DEFAULT_STEP_CAP, run = defaultOnboardingRun, env = null, runBudgetMs = DEFAULT_RUN_BUDGET_MS, now = () => performance.now(), onStep = () => {}, probeRoute = probeExecutionRoute } = {}) {
  const root = resolve(rootDir);
  const steps = [];
  if (!Number.isSafeInteger(runBudgetMs) || runBudgetMs < 1) throw new Error("runBudgetMs must be a positive safe integer");
  const deadline = now() + runBudgetMs;
  const seenCommandResponses = new Set();
  const recovery = { kind: "command", executable: "node", argv: buildInspectArgv(root, runner), mutation: false, requiresConfirmation: false, guidance: "Re-inspect durable state before retrying; an interrupted command may have partially applied. Never replay its old mutation blindly." };
  let executable = "node";
  let argv = buildInspectArgv(root, runner);

  // `isAnchorStep` marks the step about to run as the bootstrap/re-anchor `inspect` call,
  // as opposed to a `command` action being executed from a previous result. `lastAnchorOutput`
  // holds the most recent anchor's own response (null before the first one completes), for
  // the progress comparison below. `executedSinceAnchor` becomes true once at least one
  // non-anchor step has run since the last anchor -- re-anchoring requires it, so an anchor
  // can never immediately re-anchor itself (see header comment).
  let isAnchorStep = true;
  let lastAnchorOutput = null;
  let executedSinceAnchor = false;
  let completedMigrationActivation = false;
  const completedPostReadyRepairs = new Set();
  const clearAnchorOnFirstPostReadyRepair = (stepArgv) => {
    if (typeof stepArgv[0] === "string"
      && /(?:^|[\\/])po-gate-profile-repair\.mjs$/u.test(stepArgv[0])
      && stepArgv[1] === "apply"
      && stepArgv.includes("--activate")) {
      const key = canonicalJson(stepArgv);
      if (!completedPostReadyRepairs.has(key)) {
        completedPostReadyRepairs.add(key);
        lastAnchorOutput = null;
      }
    }
  };
  // Retain the public action that led to a child failure.  Without this, an
  // agent only receives a generic spawn error when (for example) a newly
  // stamped Codex script permission is missing, even though the preceding
  // inspection published the exact digest-bound repair.  This is diagnostic
  // evidence, not permission to replay a possibly partial mutation: callers
  // must re-inspect and use the newly returned action.
  let attemptedAction = null;
  let routeChecked = false;
  let mutationsExecuted = 0;

  for (let stepIndex = 0; stepIndex < stepCap; stepIndex += 1) {
    const remaining = Math.floor(deadline - now());
    if (remaining < 1) return { schema: SCHEMA, runner, root, outcome: "execution-budget-exhausted", stepCap, stepsExecuted: steps.length, steps, recovery, final: lastAnchorOutput };
    onStep({ step: stepIndex + 1, stepCap, remainingMs: remaining, isAnchor: isAnchorStep });
    // C28-ONBOARDING-QUESTIONS: once, before the first step that mutates, ask whether this context can start the executable at all.
    if (!isAnchorStep && attemptedAction?.mutation === true && !routeChecked) {
      routeChecked = true;
      const probe = probeRoute(executable, env);
      if (probe?.ok === false) {
        return { schema: SCHEMA, runner, root, outcome: "host-route-required", stepCap, stepsExecuted: steps.length, steps, hostRoute: hostRouteReadback({ root, runner, cause: String(probe.code ?? "EPERM"), mutationsExecuted }), final: lastAnchorOutput };
      }
    }
    const stepResult = runOnboardingStep({ executable, argv, run, env, projectRoot: root, timeout: remaining });
    if (!isAnchorStep && attemptedAction?.mutation === true && stepResult.hostRouteCause === undefined) mutationsExecuted += 1;
    steps.push({
      executable,
      argv,
      exitCode: stepResult.exitCode,
      faultCode: stepResult.ok ? null : stepResult.faultCode,
    });

    if (!stepResult.ok) {
      if (!isAnchorStep && isPlainSuccessfulCommandOutput(stepResult)) {
        // A command action is allowed to be an ordinary human-facing CLI, not
        // another JSON protocol endpoint. Exit 0 is the success contract; its
        // durable result is established by re-entering through the public
        // inspect anchor, exactly like a parsed successful command that
        // settles without nextAction. Never apply this to the anchor itself:
        // inspect owns the JSON protocol and malformed/plain output there is
        // still an error.
        steps[steps.length - 1].faultCode = null;
        steps[steps.length - 1].outputKind = "plain-success";
        clearAnchorOnFirstPostReadyRepair(argv);
        executable = "node";
        argv = buildInspectArgv(root, runner);
        isAnchorStep = true;
        continue;
      }
      return {
        schema: SCHEMA,
        runner,
        root,
        outcome: "error",
        stepCap,
        stepsExecuted: steps.length,
        steps,
        ...(stepResult.faultCode === "execution-budget-exhausted" ? { recovery } : {}),
        ...(stepResult.hostRouteCause === undefined ? {} : { hostRoute: hostRouteReadback({ root, runner, cause: stepResult.hostRouteCause, mutationsExecuted }) }),
        error: {
          faultCode: stepResult.faultCode,
          exitCode: stepResult.exitCode,
          stderr: stepResult.stderr ?? null,
          stdout: stepResult.stdout ?? null,
        },
        blockedAction: attemptedAction === null ? null : {
          action: attemptedAction,
          priorStatus: typeof lastAnchorOutput?.status === "string" ? lastAnchorOutput.status : null,
          diagnostics: Array.isArray(lastAnchorOutput?.diagnostics) ? lastAnchorOutput.diagnostics : [],
          guidance: "The returned action could not be executed in this runner context. Re-run the public inspection; if it returns this action again, address its stated diagnostic before retrying. Do not reconstruct or blindly replay a stale mutating action.",
        },
        final: stepResult.output ?? null,
      };
    }

    const output = normalizeOnboardingDriverOutput(stepResult.output, root, env);
    const nextAction = output && typeof output === "object" ? output.nextAction : undefined;

    // A mutation's advertised contract is the point at which a driver must
    // stop. Replanning after an unexpected status can replay an identical
    // digest-bound write indefinitely (or hide a rolled-back transaction).
    if (!isAnchorStep && attemptedAction?.mutation === true
      && Array.isArray(attemptedAction.expected?.statuses)
      && (output?.schema !== attemptedAction.expected.schema
        || !attemptedAction.expected.statuses.includes(output?.status))) {
      return {
        schema: SCHEMA,
        runner,
        root,
        outcome: "error",
        stepCap,
        stepsExecuted: steps.length,
        steps,
        error: { faultCode: "unexpected-mutation-outcome", exitCode: stepResult.exitCode, stderr: stepResult.stderr ?? null, stdout: stepResult.stdout ?? null },
        blockedAction: { action: attemptedAction, priorStatus: lastAnchorOutput?.status ?? null, diagnostics: Array.isArray(output?.diagnostics) ? output.diagnostics : [] },
        final: output,
      };
    }

    const wasAnchorStep = isAnchorStep;
    isAnchorStep = false;
    if (wasAnchorStep) {
      const previousAnchorOutput = lastAnchorOutput;
      lastAnchorOutput = output;
      executedSinceAnchor = false;
      if (previousAnchorOutput !== null && canonicalJson(output) === canonicalJson(previousAnchorOutput)) {
        // The step(s) executed since the previous anchor changed nothing the CLI's own
        // state reports -- stop and say so explicitly rather than spending the remaining
        // step cap re-anchoring at the same non-converging state (see header comment).
        return {
          schema: SCHEMA,
          runner,
          root,
          outcome: "no-progress",
          stepCap,
          stepsExecuted: steps.length,
          steps,
          final: output,
        };
      }
    } else {
      executedSinceAnchor = true;
      clearAnchorOnFirstPostReadyRepair(argv);
      completedMigrationActivation ||= typeof argv[0] === "string"
        && /(?:^|[\\/])runner-profile-migration-v3\.mjs$/u.test(argv[0])
        && argv[1] === "apply"
        && argv.includes("--activate");
    }

    // A V4 `ready` readback after the exact migration activation completes the
    // migration route. It may additionally advertise an optional Pipeline-State
    // handover command, which belongs after this migration and must not obscure
    // its terminal receipt. This exception is intentionally limited to that
    // completed migration route: a greenfield V4 `ready` response still follows
    // every published command nextAction through the generic path below. A
    // required collect-input action is different: it remains on that generic
    // path, as do genuine pending asks attached to the optional command. The
    // flag is set only from the actual migration apply response, so a
    // classification `inspect` can never claim readiness before planning and
    // activation.
    if (completedMigrationActivation
      && wasAnchorStep
      && output?.schema === "pipeline.project-onboarding.v4"
      && output?.status === "ready"
      && nextAction?.kind !== "collect-input") {
      if (nextAction?.kind === "command") {
        const pendingAsksInfo = extractPendingAsks(nextAction);
        if (pendingAsksInfo.malformed) {
          steps[steps.length - 1].pendingAsksFault = "malformed-pending-asks-ignored";
        } else if (pendingAsksInfo.asks.length > 0) {
          return {
            schema: SCHEMA,
            runner,
            root,
            outcome: "pending-asks",
            stepCap,
            stepsExecuted: steps.length,
            steps,
            pendingAsks: pendingAsksInfo.asks,
            final: output,
          };
        }
      }
      const migrationGateStop = uncommittedMigrationGateStop({ root, runner, stepCap, steps, final: output, trackedOnly: false });
      if (migrationGateStop !== null) return migrationGateStop;
      return { schema: SCHEMA, runner, root, outcome: "ready", stepCap, stepsExecuted: steps.length, steps, final: output };
    }

    if (nextAction && typeof nextAction === "object" && nextAction.kind === "command") {
      const pendingAsksInfo = extractPendingAsks(nextAction);
      if (pendingAsksInfo.malformed) {
        // Not stop-worthy -- malformed metadata cannot honestly be presented to a human as
        // a question -- but not silently swallowed either: visible on the step record that
        // is already carried in every terminal return below.
        steps[steps.length - 1].pendingAsksFault = "malformed-pending-asks-ignored";
      } else if (pendingAsksInfo.asks.length > 0) {
        // A published pending ask exists on this exact step -- stop and surface it rather
        // than executing straight past it (NVA-V3-PENDINGASKS). The command itself is left
        // untouched on disk; a re-entrant run continues once the human (or the CLI command
        // the ask names) resolves whatever made it pending.
        return {
          schema: SCHEMA,
          runner,
          root,
          outcome: "pending-asks",
          stepCap,
          stepsExecuted: steps.length,
          steps,
          pendingAsks: pendingAsksInfo.asks,
          final: output,
        };
      }

      const argvValid = typeof nextAction.executable === "string"
        && Array.isArray(nextAction.argv)
        && nextAction.argv.every((part) => typeof part === "string");
      if (!argvValid) {
        return {
          schema: SCHEMA,
          runner,
          root,
          outcome: "error",
          stepCap,
          stepsExecuted: steps.length,
          steps,
          error: { faultCode: "malformed-command-action", exitCode: null, stderr: null, stdout: null },
          final: output,
        };
      }
      // Detect a command chain returning to an identical action and response.
      // Do not replace inspect progress checks or stop a legitimate changing chain.
      const responseKey = canonicalJson({ executable, argv, output });
      if (!wasAnchorStep && seenCommandResponses.has(responseKey)) return { schema: SCHEMA, runner, root, outcome: "no-progress", stepCap, stepsExecuted: steps.length, steps, final: output };
      if (!wasAnchorStep) seenCommandResponses.add(responseKey);
      executable = nextAction.executable;
      argv = nextAction.argv;
      attemptedAction = {
        kind: "command",
        executable: nextAction.executable,
        argv: [...nextAction.argv],
        mutation: nextAction.mutation === true,
        requiresConfirmation: nextAction.requiresConfirmation === true,
        expected: nextAction.expected ?? null,
      };
      continue;
    }

    if (nextAction && typeof nextAction === "object" && nextAction.kind === "collect-input") {
      const pendingAsksInfo = extractPendingAsks(nextAction);
      if (pendingAsksInfo.malformed) {
        steps[steps.length - 1].pendingAsksFault = "malformed-pending-asks-ignored";
      }
      return {
        schema: SCHEMA,
        runner,
        root,
        outcome: "collect-input",
        stepCap,
        stepsExecuted: steps.length,
        steps,
        collectInput: nextAction,
        // A collect-input action can ALSO carry sibling pendingAsks (a genuine question of
        // its own, plus an unrelated pending ask on the same step) -- both are surfaced,
        // neither lost (NVA-V3-PENDINGASKS DoD 3).
        pendingAsks: pendingAsksInfo.asks,
        final: output,
      };
    }

    if (nextAction && typeof nextAction === "object" && nextAction.kind === "external-operator") {
      const externalOperator = renderExternalOperatorAction(nextAction);
      return {
        schema: SCHEMA,
        runner,
        root,
        outcome: "external-operator",
        stepCap,
        stepsExecuted: steps.length,
        steps,
        externalOperator,
        final: output,
      };
    }

    const isUnappliedMigrationPlan = output?.schema === "pipeline.runner-profile-migration-plan.v3"
      && output?.status === "ready"
      && (output?.activation?.required === true || (Array.isArray(output?.changes) && output.changes.length > 0));

    if ((nextAction === null || nextAction === undefined) && isUnappliedMigrationPlan) {
      // A migration plan that still has mutations is not a readiness receipt.  In
      // particular, do not re-anchor here: a later unrelated `inspect` could be
      // ready while the published plan was never activated.  The plan contract
      // requires its exact apply action, so a missing action is a terminal driver
      // fault rather than permission to infer a recovery step.
      return {
        schema: SCHEMA,
        runner,
        root,
        outcome: "error",
        stepCap,
        stepsExecuted: steps.length,
        steps,
        error: { faultCode: "migration-action-missing", exitCode: null, stderr: null, stdout: null },
        final: output,
      };
    }

    if ((nextAction === null || nextAction === undefined)
      && output?.status === "ready"
      && wasAnchorStep
      && !isUnappliedMigrationPlan) {
      // A command action can return its own successful protocol document with
      // `status: "ready"` (for example the digest-bound local settings merge).
      // That is confirmation that the repair wrote successfully, not proof that
      // the onboarding lifecycle is ready. Only a fresh inspect anchor may
      // terminate this driver as ready; every executed command therefore
      // re-enters through inspect below. The driver deliberately accepts its
      // generic test protocol here too: the boundary is whether this was the
      // anchor, not the schema string chosen by a test responder.
      if (mutationsExecuted > 0) {
        const migrationGateStop = uncommittedMigrationGateStop({ root, runner, stepCap, steps, final: output, trackedOnly: true });
        if (migrationGateStop !== null) return migrationGateStop;
      }
      return { schema: SCHEMA, runner, root, outcome: "ready", stepCap, stepsExecuted: steps.length, steps, final: output };
    }

    if (nextAction === null || nextAction === undefined) {
      if (executedSinceAnchor) {
        // A step this driver EXECUTED settled with no `nextAction` and a non-"ready"
        // status -- re-anchor on a fresh `inspect` rather than stopping (see header
        // comment). This is the only place `isAnchorStep`/`argv` are reset outside the
        // initial setup above.
        executable = "node";
        argv = buildInspectArgv(root, runner);
        isAnchorStep = true;
        continue;
      }
      // Reached with no executed step since the last anchor -- the anchoring `inspect`
      // itself rested here (its own resting response, or a re-anchor that already passed
      // the progress check above). Never re-anchor from here: that would re-run the
      // identical anchor command with nothing having executed in between. E.g. a
      // standalone recovery command's own plan response (`plan-partial-authority`'s
      // `"selection-required"`, which uses a `selection` field instead of `nextAction`) --
      // not reachable by a fresh repository's own `inspect` walk, but never guessed at if
      // it somehow is: report and stop.
      return {
        schema: SCHEMA,
        runner,
        root,
        outcome: "no-automatic-next-step",
        stepCap,
        stepsExecuted: steps.length,
        steps,
        final: output,
      };
    }

    // A `nextAction` with a kind this driver does not execute (e.g. `restart-process`,
    // which needs an attended external terminal) -- reported honestly, never attempted.
    return {
      schema: SCHEMA,
      runner,
      root,
      outcome: "unsupported-next-action",
      // Codex greenfield 2026-11-08: the designed stop before a restart read like a failure.
      ...(nextAction?.kind === "restart-process" ? { expectedStop: "This is the designed stop, not a fault: the restart needs an attended terminal. Follow final.nextAction." } : {}),
      stepCap,
      stepsExecuted: steps.length,
      steps,
      final: output,
    };
  }

  return { schema: SCHEMA, runner, root, outcome: "step-cap-exceeded", stepCap, stepsExecuted: steps.length, steps, final: null };
}

export function main(args = process.argv.slice(2), {
  write = process.stdout.write.bind(process.stdout),
  writeError = process.stderr.write.bind(process.stderr),
  env = null,
  applyInitialAnswers = applyInitialOnboardingAnswers,
  applyTrustAnchor = applyTrustAnchorBootstrap,
  drive = driveOnboardingInit,
} = {}) {
  const options = parseArgs(args);
  if (options.help) {
    write(`${usage()}\n`);
    return 0;
  }
  if (options.error) {
    writeError(`${usage()}\n${options.error}\n`);
    return 2;
  }
  let bootstrap = null;
  let initialAnswers = null;
  if (options.pushApproval) {
    initialAnswers = applyInitialAnswers({
      rootDir: options.root,
      runner: options.runner,
      gitAuthorName: options.gitAuthorName ?? null,
      gitAuthorEmail: options.gitAuthorEmail ?? null,
      pipelineActor: options.pipelineActor ?? null,
      deliveryTarget: options.deliveryTarget ?? null,
      riskThresholds: options.riskThresholds ?? null,
      pushApproval: options.pushApproval,
      language: options.language,
      advisorExportConsent: options.advisorExportConsent,
      trustAnchor: options.trustAnchorMode ? {
        mode: options.trustAnchorMode,
        directory: options.trustAnchorDirectory,
        humanName: options.trustAnchorHumanName,
        existingKey: options.trustAnchorExistingKey,
      } : null,
      env,
    });
    if (!initialAnswers.ok) {
      write(`${JSON.stringify({ schema: SCHEMA, runner: options.runner, root: resolve(options.root), outcome: "error", initialAnswers }, null, 2)}\n`);
      return 1;
    }
  } else if (options.trustAnchorMode) {
    bootstrap = applyTrustAnchor({
      rootDir: options.root,
      mode: options.trustAnchorMode,
      directory: options.trustAnchorDirectory,
      humanName: options.trustAnchorHumanName,
      existingKey: options.trustAnchorExistingKey,
      env,
    });
    if (!bootstrap.ok) {
      const recovery = {
        kind: "external-operator",
        code: "BTR-EXTERNAL-ATTENDED-RECOVERY",
        executable: process.execPath,
        argv: [BOOTSTRAP_TRUST_RECOVERY_SCRIPT_PATH, "plan", "--root", resolve(options.root),
          "--mode", options.trustAnchorMode, "--directory", resolve(options.trustAnchorDirectory),
          "--human-name", options.trustAnchorHumanName,
          "--existing-key", options.trustAnchorExistingKey],
        guidance: "The PO runs this plan in an external attended terminal, then its digest-bound apply. Terminal confirmation is audited and does not waive any approval gate.",
      };
      write(`${JSON.stringify({ schema: SCHEMA, runner: options.runner, root: resolve(options.root), outcome: "error", bootstrap, recovery }, null, 2)}\n`);
      return 1;
    }
  }
  const result = drive({ rootDir: options.root, runner: options.runner ?? null, stepCap: options.stepCap, env,
    onStep: ({ step, stepCap, remainingMs, isAnchor }) => writeError(`[onboarding-init] step ${step}/${stepCap}: ${isAnchor ? "inspect" : "published action"}; budget ${remainingMs}ms\n`),
  });
  if (bootstrap) result.bootstrap = bootstrap;
  if (initialAnswers) result.initialAnswers = initialAnswers;
  write(`${JSON.stringify(printOnboardingInitResult(result))}\n`);
  return result.outcome === "ready"
    || result.outcome === "required-tools-missing"
    || result.outcome === "collect-input"
    || result.outcome === "external-operator"
    || result.outcome === "pending-asks"
    || result.outcome === "runner-restart-required"
    || ((initialAnswers !== null || bootstrap !== null) && result.outcome === "unsupported-next-action") ? 0 : 1;
}

if (isDirectInvocation(import.meta.url)) process.exit(main());
