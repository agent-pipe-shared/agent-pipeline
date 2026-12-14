// SPDX-License-Identifier: SUL-1.0
/** Attended new-session functional-model bootstrap; existing V3 routing stays authoritative until admission. */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { stdout } from "node:process";
import { isatty } from "node:tty";
import { readModelRoleApprovedPolicy } from "../lib/model-role-approved-policy.mjs";
import { resolveModelRoleHostSessionIdentity } from "../lib/model-role-host-identity.mjs";
import { collectModelRoleHostObservations } from "../lib/model-role-host-observations.mjs";
import { admitModelRoleHostBootstrap, prepareModelRoleHostBootstrap } from "../lib/model-role-host-session.mjs";
import { createModelRoleHostStore } from "../lib/model-role-host-store.mjs";
import { functionalTaskRoutesForRunner, registeredFunctionalTaskRoutes } from "../lib/model-role-route-source.mjs";
import { deriveV3BaselinePolicies } from "../lib/model-role-v3-baseline.mjs";
import { createModelFamilyInvocationEntry } from "../lib/model-family-invocation.mjs";
import { createModelFamilyRuntimeHost } from "../lib/model-family-runtime-host.mjs";
import { registeredModelFamilyTaskRoutes } from "../lib/model-family-route-source.mjs";
import { resolveGitCommonDir } from "../lib/guard-dispatch-budget-core.mjs";
import { resolvePluginManifestVersion } from "./pipeline-start-preflight.mjs";
import { renderHumanCopySafeCommand } from "../lib/copy-safe-command.mjs";

const OID = /^[a-f0-9]{40}$/u;
const AGY_SESSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const AGY_HOOK_WINDOW_MS = 30 * 60 * 1000;
const fail = (code) => ({ ok: false, code, status: "unavailable" });
// C73 S5b: a repository whose first commit does not exist yet is not "git is missing"; it needs its own sentence.
const NO_COMMIT_CODE = "MODEL-ROLE-BOOTSTRAP-NO-COMMIT-YET";
const NO_COMMIT_NOTICE = "This repository has no commit yet: the model-role bootstrap runs once the first commit exists (run this again after the first commit); this is a deferred state, not a failure, and nothing is degraded meanwhile (the existing V3 routing stays authoritative).";
// C75 R-21 / GW-4: a read-only file system (a sandboxed Codex run) is repaired by running the same command escalated, never by waiting.
const EROFS_NOTICE = "The file system refused a write (EROFS, read-only): rerun the same command escalated (outside the sandbox), which the onboarding consent covers; nothing was recorded and the existing V3 routing stays authoritative.";
export function modelRoleBootstrapFailureFromError(error) {
  const erofs = error?.code === "EROFS" || /\bEROFS\b/u.test(String(error?.message ?? ""));
  return erofs ? { ...fail("MODEL-ROLE-BOOTSTRAP-UNAVAILABLE"), cause: "EROFS", notice: EROFS_NOTICE } : fail("MODEL-ROLE-BOOTSTRAP-UNAVAILABLE");
}
function resolveTtyFlag(isTTY, input) {
  if (typeof isTTY === "function") return Boolean(isTTY());
  if (typeof isTTY === "boolean") return isTTY;
  if (input === process.stdin) return isatty(0);
  if (typeof input?.isTTY === "boolean") return input.isTTY;
  return true;
}

/** C75 R-5: without a TTY nothing is read from stdin: no prompt is built and the answer is empty, so the digest check fails typed instead of waiting.
 * MAC18-5: when interactive stdin prompting would run on a non-TTY stdin, fail fast instead of hanging. */
export function createModelRoleBootstrapQuestion({ interactive, input, output, createPrompt = createInterface, isTTY } = {}) {
  if (interactive !== true) return async () => "";
  return async (text) => {
    if (!resolveTtyFlag(isTTY, input)) {
      throw Object.assign(
        new Error("Interactive confirmation requires a TTY stdin; run the attended command in an interactive terminal."),
        { code: "MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE" },
      );
    }
    const prompt = createPrompt({ input, output });
    try { return await prompt.question(text); } finally { prompt.close(); }
  };
}
const NO_COMMIT_FAMILY_NOTICE = "This repository has no commit yet: run this again after the first commit; the model-family bootstrap cannot be prepared before it.";
const gitStateFailure = (error, { family }) => (error?.code === NO_COMMIT_CODE
  ? (family ? { ...fail(NO_COMMIT_CODE), notice: NO_COMMIT_FAMILY_NOTICE }
    : { ok: false, code: NO_COMMIT_CODE, status: "deferred", deferred: true, notice: NO_COMMIT_NOTICE })
  : fail("MODEL-ROLE-BOOTSTRAP-GIT-UNAVAILABLE"));
/** Optional model-role admission cannot turn an otherwise-ready V3 lifecycle partial. A missing signed policy is expected where routes live in pipeline.user.yaml: it is information, and still exits 0. */
export function modelRoleBootstrapCliResult(result) {
  if (result?.ok) return result;
  if (result?.fallbackForbidden === true) return result;
  if (result?.code === "MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE") return result;
  const shown = { ...result, fallback: "legacy-v3", lifecycleImpact: "none" };
  // C73 G1 (CX23) + C92-B3 (Rune_agy §4.4): mark both POLICY-REQUIRED and NO-COMMIT-YET as informational with no action needed before the first commit.
  if (result?.code === "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED") {
    return { notice: "Notice, no action needed: expected where the model route is configured in pipeline.user.yaml and each dispatch names its model; it blocks nothing and needs no action unless a role has no route there",
      ...shown, status: "informational", informational: true };
  }
  if (result?.code === NO_COMMIT_CODE) {
    return { ...shown, informational: true };
  }
  return shown;
}

export function modelRoleBootstrapExitCode(result) {
  if (result?.code === "MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE") return 2;
  return result?.ok || (result?.fallback === "legacy-v3" && result.lifecycleImpact === "none") ? 0 : 1;
}

/** Transfer an observed session to an attended terminal; this never confirms its mapping. */
export function modelRoleBootstrapTerminalIdentity({ runner, env = process.env,
  hostHookSessionId = null, interactive = false } = {}) {
  if (runner === "antigravity" || hostHookSessionId === null) {
    return resolveModelRoleHostSessionIdentity({ runner, env, hostHookSessionId });
  }
  if (!interactive) return fail("MODEL-ROLE-ATTENDED-SESSION-REQUIRES-TERMINAL");
  const transferredEnv = runner === "codex"
    ? { CODEX_SESSION_ID: hostHookSessionId, CODEX_THREAD_ID: hostHookSessionId }
    : runner === "claude" ? { CLAUDE_CODE_SESSION_ID: hostHookSessionId } : {};
  const transferred = resolveModelRoleHostSessionIdentity({ runner, env: transferredEnv });
  if (!transferred.ok) return transferred;
  const keys = runner === "codex" ? ["CODEX_SESSION_ID", "CODEX_THREAD_ID"] : ["CLAUDE_CODE_SESSION_ID"];
  if (keys.some((key) => env[key] !== undefined && env[key] !== transferred.sessionId)) {
    return fail("MODEL-ROLE-SESSION-IDENTITY-CONFLICT");
  }
  return transferred;
}

export function modelRoleBootstrapAttendedAction({ rootDir, runner, sessionId,
  executable = process.execPath, scriptPath = fileURLToPath(import.meta.url) } = {}) {
  const identity = modelRoleBootstrapTerminalIdentity({ runner, env: {},
    hostHookSessionId: sessionId, interactive: true });
  if (!identity.ok || !isAbsolute(rootDir ?? "") || !isAbsolute(scriptPath ?? "")
    || !isAbsolute(executable ?? "")) return null;
  const command = renderHumanCopySafeCommand({ label: "confirm model mapping in an attended terminal",
    executable, argv: [scriptPath, "--repo-root", rootDir, "--runner", runner,
      "--host-session-id", identity.sessionId] });
  return { kind: "command", executionBoundary: "attended-terminal", mutation: true,
    requiresHumanConfirmation: true, sessionId: identity.sessionId, runner, rootDir, ...command };
}

/** Host-owned terminal input is compared with the displayed proposal, once. */
export async function confirmModelRoleMapping(readback, { question, write, retryAction = null } = {}) {
  write(`${JSON.stringify(readback, null, 2)}\n`);
  if (retryAction) write(`If this terminal closes before you see a result, run the same attended command again. A recorded mapping returns MODEL-ROLE-BOOTSTRAP-REUSED; an unrecorded mapping asks for its current digest.\n${retryAction.text}\n`);
  const entered = await question(
    `Paste this exact 64-character mapping digest to confirm: ${readback.readbackSha256}\nDigest: `,
  );
  if (typeof entered === "string" && entered.trim() === readback.readbackSha256) return true;
  write(`Mapping not confirmed: the input must match the exact 64-character digest shown above.\nExpected digest: ${readback.readbackSha256}\nRun the attended command again and paste its current digest; no confirmation was recorded.\n`);
  return false;
}

/** The same terminal transport is exercised by the CLI and disposable tests. */
export async function runModelRoleBootstrapTransport({ rootDir, runner, env = process.env,
  hostHookSessionId = null, interactive = false, isTTY, question, write = () => {},
  bootstrapOptions = {} } = {}) {
  const identity = modelRoleBootstrapTerminalIdentity({ runner, env, hostHookSessionId, interactive });
  if (!identity.ok) return modelRoleBootstrapCliResult(fail(identity.code));
  // Only the explicitly transferred, validated identity is carried into the normal
  // bootstrap resolver. Ambient conflicts were rejected above, never overwritten.
  const identityEnv = runner === "codex"
    ? { ...env, CODEX_SESSION_ID: identity.sessionId, CODEX_THREAD_ID: identity.sessionId }
    : runner === "claude" ? { ...env, CLAUDE_CODE_SESSION_ID: identity.sessionId } : env;
  const attendedAction = modelRoleBootstrapAttendedAction({ rootDir, runner,
    sessionId: identity.sessionId });
  let nonInteractiveRefusal = null;
  const confirm = interactive
    ? async (readback) => {
      if (isTTY === false || (typeof isTTY === "function" && !isTTY())) {
        nonInteractiveRefusal = {
          ok: false,
          status: "refused",
          code: "MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE",
          reason: "Interactive confirmation requires a TTY stdin; run the attended command in an interactive terminal.",
          attendedAction,
        };
        return false;
      }
      try {
        return await confirmModelRoleMapping(readback, { question, write, retryAction: attendedAction });
      } catch (error) {
        if (error?.code === "MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE") {
          nonInteractiveRefusal = {
            ok: false,
            status: "refused",
            code: "MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE",
            reason: error.message,
            attendedAction,
          };
          return false;
        }
        throw error;
      }
    }
    : null;
  const result = await runModelRoleBootstrap({ ...bootstrapOptions, rootDir, runner,
    env: identityEnv, hostHookSessionId: runner === "antigravity" ? identity.sessionId : null,
    confirm });
  if (nonInteractiveRefusal !== null) {
    if (attendedAction) write(`${nonInteractiveRefusal.reason}\n${attendedAction.text}\n`);
    return nonInteractiveRefusal;
  }
  const diagnostic = modelRoleBootstrapCliResult(result);
  if (result.status === "confirmation-required") {
    if (attendedAction) {
      diagnostic.attendedAction = attendedAction;
      diagnostic.retryGuidance = "Run the attended command again; READY means recorded, REUSED means already recorded. Only the current displayed digest can confirm a pending mapping.";
      // C73 S5b: a stop that names its own repair also says who runs it.
      diagnostic.confirmedBy = "human";
      write(`Human mapping confirmation requires an attended terminal for session ${identity.sessionId}.\nWho runs it: the human, once, in their own terminal; an agent cannot answer the digest prompt, and nothing is recorded until the human does.\n${diagnostic.retryGuidance}\n${attendedAction.text}\n`);
    }
  } else if (result.ok && result.status === "ready") {
    write(`Model mapping result: ${result.code}. If the terminal closes before you can read this result, rerun the same attended command; MODEL-ROLE-BOOTSTRAP-REUSED confirms the recorded mapping.\n`);
  }
  return diagnostic;
}

/** A lock is a bounded local hook observation, not provider attestation. */
export function observeAgyModelRoleHookSession({ rootDir, sessionId,
  pluginRoot = resolve(fileURLToPath(new URL("..", import.meta.url))),
  nowEpochMs = Date.now() } = {}) {
  if (typeof rootDir !== "string" || !isAbsolute(rootDir)
    || !AGY_SESSION.test(sessionId ?? "") || !Number.isFinite(nowEpochMs)) {
    return fail("MODEL-ROLE-AGY-HOOK-IDENTITY");
  }
  const expected = resolvePluginManifestVersion(pluginRoot, "antigravity");
  if (typeof expected !== "string" || expected.length === 0) {
    return fail("MODEL-ROLE-AGY-HOOK-VERSION");
  }
  // In a Git worktree `.git` is a pointer file: the private state lives under the Git common directory (C68 S1).
  const dotGit = join(rootDir, ".git");
  const gitDir = lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(rootDir) ?? dotGit) : dotGit;
  const target = join(gitDir, "agent-pipeline", "run",
    `session-${sessionId}`, "requires-bootstrap.lock");
  try {
    const info = lstatSync(target);
    const age = nowEpochMs - info.mtimeMs;
    if (!info.isFile() || info.isSymbolicLink() || info.size > 4096
      || age < 0 || age > AGY_HOOK_WINDOW_MS || realpathSync(target) !== target) {
      return fail("MODEL-ROLE-AGY-HOOK-UNAVAILABLE");
    }
    const value = JSON.parse(readFileSync(target, "utf8"));
    return value?.locked === true && value?.version === expected
      ? { ok: true, code: "MODEL-ROLE-AGY-HOOK-OBSERVED", sessionId }
      : fail("MODEL-ROLE-AGY-HOOK-UNAVAILABLE");
  } catch { return fail("MODEL-ROLE-AGY-HOOK-UNAVAILABLE"); }
}

/** HEAD names a branch that has no commit yet (git ran, the repository exists): a first-commit-pending repository. */
function headIsUnborn(rootDir) {
  try {
    for (const args of [["rev-parse", "--git-dir"], ["symbolic-ref", "--quiet", "HEAD"]]) {
      execFileSync("git", args, { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    }
    return true;
  } catch { return false; }
}

function realGitState(rootDir) {
  let commit;
  try {
    commit = execFileSync("git", ["rev-parse", "--verify", "HEAD^{commit}"],
      { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch (error) {
    if (error?.code !== "ENOENT" && headIsUnborn(rootDir)) throw Object.assign(new Error(NO_COMMIT_CODE), { code: NO_COMMIT_CODE });
    throw error;
  }
  const common = execFileSync("git", ["rev-parse", "--git-common-dir"],
    { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const tree = execFileSync("git", ["rev-parse", "--verify", "HEAD^{tree}"],
    { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (!OID.test(commit) || !OID.test(tree) || common.length === 0) throw new Error("MODEL-ROLE-GIT-STATE");
  return { candidateCommit: commit, candidateTree: tree, commonDir: realpathSync(resolve(rootDir, common)) };
}

export async function prepareFamilyBootstrapProjection({ familyInvocationEntry,
  familyRouteSource = registeredModelFamilyTaskRoutes(), runner, sessionId, candidateCommit, candidateTree,
  makeInvocationId = randomUUID } = {}) {
  if (!familyRouteSource?.ok || !Array.isArray(familyRouteSource.taskRoutes)
    || typeof familyInvocationEntry?.prepareModelFamilyInvocation !== "function") {
    return { ...fail("MODEL-FAMILY-BOOTSTRAP-SOURCE"), fallbackForbidden: true };
  }
  const launchable = familyRouteSource.taskRoutes.filter((route) => route.runner === runner && route.state !== "unavailable");
  if (launchable.length === 0) return { ...fail("MODEL-FAMILY-BOOTSTRAP-PROJECTION-EMPTY"), fallbackForbidden: true };
  const receipts = [];
  for (const route of launchable) {
    let invocationId;
    try { invocationId = makeInvocationId(); } catch { return { ...fail("MODEL-FAMILY-INVOCATION-ID-UNAVAILABLE"), fallbackForbidden: true }; }
    const prepared = await familyInvocationEntry.prepareModelFamilyInvocation({ kind: "bootstrap", runner,
      taskRoute: route.taskRoute, sessionId, invocationId, candidateCommit, candidateTree });
    if (!prepared?.ok || !prepared.value?.receipt) return { ...fail(prepared?.code ?? "MODEL-FAMILY-BOOTSTRAP-PREPARE-FAILED"),
      fallbackForbidden: true, retryable: prepared?.retryable === true };
    receipts.push(prepared.value.receipt);
  }
  return { ok: true, code: "MODEL-FAMILY-BOOTSTRAP-PROJECTION-READY", status: "ready", family: true,
    runner, sessionId, receipts };
}

/** The confirmation callback must be a host-owned human event, never a model-supplied JSON flag.
 * `readOnly` (Ruling 84 F2) makes a readback write nothing: wherever this would call
 * `admitModelRoleHostBootstrap` (which persists an admission) it returns `admission-pending` instead. A
 * session already recorded (REUSED) still reads `ready`, and a mapping that needs a human acknowledgement still
 * reads `confirmation-required`; the store is only ever inspected and read. */
export async function runModelRoleBootstrap({ rootDir, runner, env = process.env,
  hostHookSessionId = null, role = null, confirm = null, readOnly = false,
  familyInvocationEntry = null,
  familyRouteSource = registeredModelFamilyTaskRoutes(),
  routeSource = registeredFunctionalTaskRoutes(),
  readApprovedPolicy = readModelRoleApprovedPolicy,
  collectObservations = collectModelRoleHostObservations,
  readGitState = realGitState, makeStore = createModelRoleHostStore,
  now = () => new Date().toISOString() } = {}) {
  if (typeof rootDir !== "string" || !isAbsolute(rootDir)) return fail("MODEL-ROLE-BOOTSTRAP-SOURCE");
  familyInvocationEntry ??= createModelFamilyInvocationEntry({
    runtimeHost: createModelFamilyRuntimeHost({ cwd: rootDir }),
  });
  let activation;
  try { activation = familyInvocationEntry.observeActivation(); }
  catch { activation = { ok: false, code: "MODEL-FAMILY-ACTIVATION-UNCERTAIN" }; }
  if (!activation?.ok) return { ...fail(activation?.code ?? "MODEL-FAMILY-ACTIVATION-UNCERTAIN"), fallbackForbidden: true };
  if (activation.status === "active") {
    const identity = resolveModelRoleHostSessionIdentity({ runner, env, hostHookSessionId, role });
    if (!identity.ok) return { ...fail(identity.code), fallbackForbidden: true };
    let gitState;
    try { gitState = readGitState(rootDir); }
    catch (error) { return { ...gitStateFailure(error, { family: true }), fallbackForbidden: true }; }
    if (!OID.test(gitState?.candidateCommit ?? "") || !OID.test(gitState?.candidateTree ?? "")) {
      return { ...fail("MODEL-ROLE-BOOTSTRAP-GIT-UNAVAILABLE"), fallbackForbidden: true };
    }
    return await prepareFamilyBootstrapProjection({ familyInvocationEntry, familyRouteSource, runner,
      sessionId: identity.sessionId, candidateCommit: gitState.candidateCommit, candidateTree: gitState.candidateTree });
  }
  if (activation.status !== "inactive") return { ...fail("MODEL-FAMILY-ACTIVATION-UNCERTAIN"), fallbackForbidden: true };
  if (!routeSource?.ok) return fail("MODEL-ROLE-BOOTSTRAP-SOURCE");
  const identity = resolveModelRoleHostSessionIdentity({ runner, env, hostHookSessionId, role });
  if (!identity.ok) return fail(identity.code);
  // A Codex child's root session is only recorded as its parent, never used as a key.
  const parent = identity.parentSessionId === undefined ? {} : { parentSessionId: identity.parentSessionId };
  const runnerSource = functionalTaskRoutesForRunner(routeSource, runner);
  if (!runnerSource.ok) return fail(runnerSource.code);
  let gitState;
  try { gitState = readGitState(rootDir); }
  catch (error) { return gitStateFailure(error, { family: false }); }
  if (!OID.test(gitState?.candidateCommit ?? "")
    || typeof gitState?.commonDir !== "string" || !isAbsolute(gitState.commonDir)) {
    return fail("MODEL-ROLE-BOOTSTRAP-GIT-UNAVAILABLE");
  }
  let store;
  try { store = makeStore(gitState.commonDir, { rootDir }); }
  catch { return fail("MODEL-ROLE-BOOTSTRAP-STORE-UNAVAILABLE"); }
  const existing = store.inspect(identity.sessionId);
  if (!existing?.ok) return fail("MODEL-ROLE-BOOTSTRAP-STORE-UNAVAILABLE");
  if (existing.status === "present") {
    const held = store.read(identity.sessionId);
    return held?.ok && held.runner === runner
      ? { ok: true, code: "MODEL-ROLE-BOOTSTRAP-REUSED", status: "ready",
      sessionId: identity.sessionId, ...parent, receipts: held.receipts,
      readbackSha256: held.admission.readbackSha256 } : fail("MODEL-ROLE-BOOTSTRAP-STORE-UNAVAILABLE");
  }
  if (existing.status !== "absent") return fail("MODEL-ROLE-BOOTSTRAP-STORE-UNAVAILABLE");
  const previous = store.latest(identity.sessionId, runner);
  if (!previous?.ok) return fail("MODEL-ROLE-BOOTSTRAP-STORE-UNAVAILABLE");
  let observed;
  try { observed = await collectObservations({ routeSource: runnerSource }); }
  catch { observed = { ok: false, code: "MODEL-ROLE-HOST-OBSERVATION-UNAVAILABLE" }; }
  const signed = readApprovedPolicy({ rootDir, routeSource, requiredRunner: runner });
  const v3Baseline = !signed?.ok && observed?.ok
    ? deriveV3BaselinePolicies({ routeSource, runner, observations: observed.observations })
    : null;
  const approved = signed?.ok ? signed : v3Baseline;
  if (!approved?.ok) {
    // A concrete V3 selector is PO-approved as an initial assignment, but
    // neither its compatibility nor the exact ID behind a Claude alias may
    // be inferred from that approval. Keep this diagnostic non-authorizing.
    const baseline = runnerSource.configuredRoutes.map(({ runner, role, effort, selector }) => ({
      runner, role, effort, selector: structuredClone(selector),
      disposition: selector?.kind === "model-id"
        ? "v3-assignment-approved-compatibility-required"
        : "exact-model-approval-required",
    }));
    const observedModelIds = observed?.ok && Array.isArray(observed.observations)
      ? [...new Set(observed.observations.flatMap((entry) => entry.availableModelIds ?? []))].sort()
      : [];
    return { ...fail("MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED"),
      policyCode: signed?.code ?? null, baseline,
      baselineCode: v3Baseline?.code ?? null,
      observationCode: observed?.code ?? "MODEL-ROLE-HOST-OBSERVATION-UNAVAILABLE",
      ...(!observed?.ok ? {
        observationDetailCode: observed?.detailCode ?? null,
        observationRepairHint: observed?.repairHint ?? null,
      } : {}),
      observedModelIds };
  }
  if (!observed?.ok) return { ...fail("MODEL-ROLE-BOOTSTRAP-OBSERVATION-UNAVAILABLE"),
    observationCode: observed?.code ?? null,
    observationDetailCode: observed?.detailCode ?? null,
    observationRepairHint: observed?.repairHint ?? null };
  const proposal = prepareModelRoleHostBootstrap({ sessionId: identity.sessionId,
    candidateCommit: gitState.candidateCommit, observedAt: now(),
    approvedPolicies: approved.approvedPolicies.filter((entry) => entry.runner === runner),
    observations: observed.observations,
    previousReceipts: previous.receipts, routeSource: runnerSource });
  if (!proposal.ok) return { ...fail("MODEL-ROLE-BOOTSTRAP-PROPOSAL-UNAVAILABLE"),
    proposalCode: proposal.code };
  let acknowledgement = null;
  if (proposal.readback.acknowledgementRequired) {
    if (typeof confirm !== "function") {
      return { ok: false, code: "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED",
        status: "confirmation-required", readback: proposal.readback,
        reviewCandidates: proposal.reviewCandidates };
    }
    let confirmed;
    try { confirmed = await confirm(proposal.readback); } catch { confirmed = false; }
    if (confirmed !== true) return { ok: false, code: "MODEL-ROLE-BOOTSTRAP-NOT-CONFIRMED",
      status: "confirmation-required", readback: proposal.readback };
    acknowledgement = { sessionId: identity.sessionId, confirmed: true,
      readbackSha256: proposal.readback.readbackSha256 };
  }
  if (readOnly === true) {
    return { ok: false, code: "MODEL-ROLE-BOOTSTRAP-ADMISSION-PENDING", status: "admission-pending" };
  }
  const admitted = admitModelRoleHostBootstrap({ proposal, acknowledgement, store,
    authority: signed?.ok ? { routeSource, bundle: signed.bundle }
      : { mode: "v3-baseline", routeSource, observations: observed.observations } });
  return admitted.ok ? { ok: true, code: "MODEL-ROLE-BOOTSTRAP-READY", status: "ready",
    sessionId: identity.sessionId, ...parent, readback: proposal.readback,
    reviewCandidates: proposal.reviewCandidates }
    : { ...fail("MODEL-ROLE-BOOTSTRAP-ADMISSION-FAILED"), admissionCode: admitted.code };
}

export async function main(argv = process.argv.slice(2), dependencies = {}) {
  const args = argv;
  const stdoutStream = dependencies.stdout ?? stdout;
  const stderrStream = dependencies.stderr ?? process.stderr;
  const stdinStream = dependencies.stdin ?? process.stdin;
  const env = dependencies.env ?? process.env;
  const hasNonInteractiveFlag = args.at(-1) === "--non-interactive";
  const coreArgs = hasNonInteractiveFlag ? args.slice(0, -1) : args;
  const parsed = { repoRoot: null, runner: null, hostSessionId: null };
  let valid = coreArgs.length === 4 || coreArgs.length === 6;
  for (let i = 0; valid && i < coreArgs.length; i += 2) {
    const token = coreArgs[i];
    const next = coreArgs[i + 1];
    if (typeof next !== "string" || next === "" || next.startsWith("--")) { valid = false; break; }
    if (token === "--repo-root" || token === "--root") {
      if (parsed.repoRoot !== null) { valid = false; break; }
      parsed.repoRoot = next;
    } else if (token === "--runner") {
      if (parsed.runner !== null) { valid = false; break; }
      parsed.runner = next;
    } else if (token === "--host-session-id") {
      if (parsed.hostSessionId !== null) { valid = false; break; }
      parsed.hostSessionId = next;
    } else {
      valid = false;
      break;
    }
  }
  const basic = valid && parsed.repoRoot !== null && parsed.hostSessionId === null
    && ["codex", "claude"].includes(parsed.runner);
  const transferred = valid && parsed.repoRoot !== null && parsed.hostSessionId !== null
    && ["codex", "claude", "antigravity"].includes(parsed.runner);
  const agy = transferred && parsed.runner === "antigravity";
  if (!basic && !transferred) {
    throw new Error("Usage: model-role-bootstrap.mjs --repo-root <absolute-repo> --runner codex|claude|antigravity [--host-session-id <observed-session-id>; Codex/Claude transfer requires an attended terminal, Antigravity requires its native hook] [--non-interactive]. Exit codes: exit 0 = ready, already recorded, or informational (a stop that leaves the V3 routing authoritative: policy required, confirmation pending, no commit yet, an unavailable catalogue); exit 1 = a stop that forbids the legacy fallback (an active model-family bootstrap that failed), or this usage error");
  }
  if (agy) {
    let source;
    try { source = registeredFunctionalTaskRoutes(); }
    catch { source = { ok: false }; }
    if (!functionalTaskRoutesForRunner(source, "antigravity").ok) {
      const diagnostic = modelRoleBootstrapCliResult(fail("MODEL-ROLE-BOOTSTRAP-SOURCE"));
      stdoutStream.write(`${JSON.stringify(diagnostic)}\n`);
      return modelRoleBootstrapExitCode(diagnostic);
    }
    const hook = observeAgyModelRoleHookSession({ rootDir: parsed.repoRoot, sessionId: parsed.hostSessionId });
    if (!hook.ok) {
      const diagnostic = modelRoleBootstrapCliResult(hook);
      stdoutStream.write(`${JSON.stringify(diagnostic)}\n`);
      return modelRoleBootstrapExitCode(diagnostic);
    }
  }
  const nonInteractiveOpt = hasNonInteractiveFlag
    || env.PIPELINE_NON_INTERACTIVE === "1"
    || env.ANTIGRAVITY_AGENT === "1"
    || env.CI === "true"
    || env.CI === "1";
  const forceNonInteractive = nonInteractiveOpt && dependencies.interactive !== true;
  // C75 R-5: the TTY check uses the file descriptors, so a non-TTY run (a pipe held open by the host) never touches or waits on stdin.
  const tty = forceNonInteractive
    ? false
    : typeof dependencies.isTTY === "function"
      ? Boolean(dependencies.isTTY())
      : typeof dependencies.isTTY === "boolean"
        ? dependencies.isTTY
        : (isatty(0) && isatty(1));
  const interactive = forceNonInteractive ? false : (dependencies.interactive ?? tty);
  let result;
  try {
    result = await runModelRoleBootstrapTransport({ rootDir: parsed.repoRoot, runner: parsed.runner, env,
      hostHookSessionId: transferred ? parsed.hostSessionId : null, interactive, isTTY: tty,
      write: (text) => stderrStream.write(text),
      question: dependencies.question ?? createModelRoleBootstrapQuestion({
        interactive, isTTY: tty, input: interactive ? stdinStream : undefined, output: stdoutStream,
      }),
      bootstrapOptions: dependencies.bootstrapOptions ?? {} });
  } catch (error) {
    result = modelRoleBootstrapFailureFromError(error);
  }
  const diagnostic = modelRoleBootstrapCliResult(result);
  stdoutStream.write(`${JSON.stringify(diagnostic)}\n`);
  return modelRoleBootstrapExitCode(diagnostic);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }).catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
