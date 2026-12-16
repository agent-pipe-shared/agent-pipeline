#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/** Report loaded distribution identity and restart-handoff presence without secrets. */
import { spawnSyncClosed as spawnSync } from "../lib/sync-process.mjs";
import { createHash } from "node:crypto";
import { accessSync, constants as fsConstants, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { criticRouteStartStatus } from "../lib/critic-route-assurance.mjs";
import { readMachineOperatorLabel } from "../lib/machine-plane.mjs";
import { inspectObservationGovernanceBootstrap, OBSERVATION_GOVERNANCE_BOOTSTRAP_SCHEMA } from "../lib/observation-governance-bootstrap.mjs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BOOTSTRAP_PAYLOAD_MAX_BYTES } from "../lib/bootstrap-payload-budget.mjs";
import { GRAMMAR_CARD } from "../lib/grammar-denials-core.mjs";
import { attachRunbookLink } from "../lib/runbook-link.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { observeNodeSandboxProbe } from "../lib/node-sandbox-probe.mjs";
import { observeBrowserCapability } from "../lib/browser-capability-readback.mjs";
import { preflightBrowserEvidence } from "./browser-evidence-preflight.mjs";
import { writeHostSkillCatalog } from "../lib/host-skill-catalog.mjs";
import { inspectSessionAuthorityLock } from "../lib/session-authority-registry.mjs";
import { agyRefreshSentence, observeAgyStartHint } from "../lib/agy-start-hint.mjs";
import { observeAntigravityLoadedTopology } from "../lib/antigravity-plugin-topology.mjs";
import {
  planOrphanDescriptorArchive,
  resolveRunnerHostPid,
  retireOrphanWorktreeDirectories,
  retireRegisteredWorktrees,
} from "../lib/session-cleanup-recovery.mjs";
import { discoverRepository, inspectSignedDescriptorCustodyRepository } from "../lib/worktree-lifecycle.mjs";
import { WSL_FRESHNESS_BOUNDARY_ID } from "./ruleset-freshness.mjs";
// The manifest-version resolver and the bootstrap scratch lifecycle live in a lib core so hooks import them without reaching into scripts/.
// `export ... from` makes no local binding, so the two functions this file calls itself are imported separately.
import { MODEL_ROLE_BOOTSTRAP_UNAVAILABLE_CODE, modelRoleBootstrapField, readActiveFeatureBootstrapSummary, runBootstrapHgoRequestSweep, runBootstrapScratchLifecycle } from "../lib/pipeline-start-preflight-core.mjs";
import { resolveActiveRunner } from "../lib/pipeline-start-preflight-plugin-core.mjs";
import { SCHEMA, observePipelineStartPreflight } from "../lib/pipeline-start-preflight-observe-core.mjs";
export {
  observeDutyNotRuntimeLive,
  installedPipelineIdentity,
  describeClaudeRegistryBindingRepair,
  installedPipelineVersion,
  resolveActiveRunner,
  observeCodexRegistryContentBinding,
  resolveCodexAttestationSourceForPreflight,
} from "../lib/pipeline-start-preflight-plugin-core.mjs";
export {
  CONCURRENT_SESSION_WARNING_SCHEMA,
  ANTIGRAVITY_HARD_ENFORCEMENT_SCHEMA,
  ANTIGRAVITY_HARD_ENFORCEMENT_NOT_OBSERVED_STATUS,
  ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS,
  observeAntigravityHardEnforcement,
  PRE_PUSH_HOOK_OBSERVATION_SCHEMA,
  observePrePushHookInstallation,
  PRE_PUSH_HOOK_UNSEEN_REMOTE_PUSH_SCHEMA,
  observeUnseenPushToRemote,
  observeContinuityAuthorityDrift,
  observeConcurrentSessionWarning,
} from "../lib/pipeline-start-preflight-hooks-core.mjs";
export {
  SCHEMA,
  STATUS_SCOPE,
  normalBootstrapPayloadReceipt,
  observePipelineStartPreflight,
} from "../lib/pipeline-start-preflight-observe-core.mjs";
export {
  PREFLIGHT_ROLE_SCOPE_SCHEMA,
  scopePreflightToRole,
  modelRoleBootstrapField,
} from "../lib/pipeline-start-preflight-core.mjs";
export { HGO_REQUEST_SWEEP_SCHEMA, SCRATCH_LIFECYCLE_SCHEMA, resolvePluginManifestVersion, runBootstrapHgoRequestSweep, runBootstrapScratchLifecycle } from "../lib/pipeline-start-preflight-core.mjs";

/**
 * A lock's recorded version must equal `currentVersion` exactly. Fail-closed
 * throughout: a mismatch, a missing version field, unparseable content, or a
 * `currentVersion` that is itself not a real non-empty string (the caller
 * could not resolve its own build's version, so there is nothing to bind a
 * lock to) all resolve to "does not match" -- never to "matches", and never
 * by throwing.
 */
function lockVersionMatches(read, lockPath, currentVersion) {
  if (typeof currentVersion !== "string" || currentVersion.trim() === "") return false;
  try {
    const parsed = JSON.parse(read(lockPath, "utf8"));
    const recordedVersion = parsed?.version;
    return typeof recordedVersion === "string" && recordedVersion.trim() !== "" && recordedVersion === currentVersion;
  } catch {
    return false; // older-build plain-text body, or any unreadable/malformed content
  }
}

/**
 * Return only the selected host route after a WSL preflight. Control identity
 * selection occurs in the authorized host helper immediately before it starts
 * the fixed Git child; a sandbox preflight must not claim host availability.
 *
 * Restored from 75b8361^1.  The projection below is the pre-merge allowlist,
 * extended by PHX-WP-PX0AC08 to admit `rulesetSource` now that
 * `observePipelineStartPreflight` actually populates it: previously the field
 * was always `undefined` here (never built at all), so it was a no-op inside
 * `JSON.stringify` regardless of whether it was listed; it is now a real
 * closed `pipeline.ruleset-source.v1` observation (or `null` when no loaded
 * distribution was resolved) and is bound like every other field on this
 * allowlist. The merged-base `bootstrapPayload` remains excluded from the
 * binding, unchanged.
 */
export function freshnessHostActionForPreflight(preflight) {
  if (!preflight || typeof preflight !== "object"
    || preflight.schema !== SCHEMA
    || preflight.status !== "ready"
    || preflight.executionBoundary !== "host-authorized-wsl") return null;
  // Bind the host freshness adapter to this exact preflight projection.  The
  // digest is opaque to callers, so it does not disclose the physical plugin
  // root or the normalized source observation carried by the preflight.
  const bound = {
    schema: preflight.schema,
    status: preflight.status,
    version: preflight.version,
    installedVersion: preflight.installedVersion,
    installedSource: preflight.installedSource,
    rulesetSource: preflight.rulesetSource,
    executionBoundary: preflight.executionBoundary,
    pluginRoot: preflight.pluginRoot,
    nextAction: preflight.nextAction,
  };
  return Object.freeze({
    executionBoundary: "host-authorized-wsl",
    boundaryId: WSL_FRESHNESS_BOUNDARY_ID,
    preflightSha256: createHash("sha256").update(JSON.stringify(bound)).digest("hex"),
  });
}

export const BOOTSTRAP_FACTS_SCHEMA = "pipeline.bootstrap-facts.v1";

const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");

/**
 * W2: the four facts the skill asks for before the confirmation line, read by the preflight itself so that no session
 * has to read `project/pipeline.json` and the handover by hand: runtime status, role with the model-role readback,
 * calibration file with the handover date, and whether Verify is configured. Each file read carries its sha256 (digest-bound);
 * an unreadable file is reported as nulls, never invented. Read-only; the Verify command is not executed.
 */
export function observeBootstrapFacts({ rootDir = process.cwd(), status = null, role, modelRoleBootstrap, read = readFileSync } = {}) {
  const root = resolve(rootDir);
  const modelRole = modelRoleBootstrap === undefined ? { status: "unavailable", code: MODEL_ROLE_BOOTSTRAP_UNAVAILABLE_CODE } : modelRoleBootstrapField(modelRoleBootstrap);
  const facts = {
    schema: BOOTSTRAP_FACTS_SCHEMA,
    runtime: { status },
    modelRole: { role: role ?? "elephant", status: modelRole.status, code: modelRole.code },
    calibration: { file: null, sha256: null, project: null, handover: null, handoverSha256: null, handoverDate: null },
    verify: { available: false },
  };
  let calibration = null;
  try {
    const bytes = read(resolve(root, "project/pipeline.json"));
    calibration = JSON.parse(bytes.toString("utf8"));
    facts.calibration.file = "project/pipeline.json";
    facts.calibration.sha256 = sha256Hex(bytes);
  } catch { calibration = null; }
  const attachActiveFeature = () => { const summary = readActiveFeatureBootstrapSummary(root, read, facts.calibration.handover !== null); return summary === null ? facts : { ...facts, ...summary }; };
  if (calibration === null || typeof calibration !== "object") return attachActiveFeature();
  facts.calibration.project = typeof calibration.project === "string" ? calibration.project : null;
  facts.verify = { available: typeof calibration.verify === "string" && calibration.verify.trim() !== "" };
  const handover = typeof calibration.handover === "string" && !isAbsolute(calibration.handover) && !calibration.handover.split(/[\\/]/u).includes("..") ? calibration.handover : null;
  if (handover === null) return attachActiveFeature();
  try {
    const bytes = read(resolve(root, handover));
    const head = bytes.toString("utf8").split("\n").slice(0, 60).join("\n");
    const labelled = /^\W*(?:last updated|updated|stand|date)\b[^0-9\n]*(\d{4}-\d{2}-\d{2})/imu.exec(head);
    const dates = head.match(/\d{4}-\d{2}-\d{2}/gu) ?? [];
    facts.calibration.handover = handover;
    facts.calibration.handoverSha256 = sha256Hex(bytes);
    facts.calibration.handoverDate = labelled ? labelled[1] : dates.length > 0 ? dates.sort().at(-1) : null;
  } catch { /* the handover path stays null: unreadable is reported, not guessed */ }
  return attachActiveFeature();
}

/**
 * C31-B10 (L19): a worktree-isolated dispatch is provisioned from `refs/remotes/origin/HEAD`, not from the checkout's HEAD. When that ref
 * exists and resolves to another commit than HEAD, one short sentence says so and names the repair. Absent ref (no origin) prints nothing,
 * as does any git fault: this is a read-only notice that never changes a ref, a status or an exit code. Same git call and timeout rule as
 * `observeUnseenPushToRemote`; `run` is injectable so the fault path is exercised without breaking git.
 */
export function observeOriginHeadNotice({
  rootDir = process.cwd(),
  run = (args) => {
    const result = spawnSync("git", args, { cwd: rootDir, encoding: "utf8", timeout: 10000 });
    return result.status === 0 && typeof result.stdout === "string" ? result.stdout.trim() : null;
  },
} = {}) {
  try {
    const origin = run(["rev-parse", "--verify", "--quiet", "refs/remotes/origin/HEAD^{commit}"]);
    const head = origin ? run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]) : null;
    if (!origin || !head || origin === head) return null;
    return `refs/remotes/origin/HEAD (${origin.slice(0, 7)}) differs from HEAD (${head.slice(0, 7)}) and worktree-isolated dispatches start from it, not from HEAD; to repoint it run git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/<branch> or git remote set-head origin <branch> (read-only notice, nothing was changed).`;
  } catch {
    return null;
  }
}

export const CLOSE_PUSH_CAPABILITY_SCHEMA = "pipeline.close-push-capability.v1";

const READY_ROW = (id) => ({ id, status: "ready", nextAction: null });

/**
 * E2: a fail-fast probe at bootstrap: can close and push work on THIS platform. Four checks (node reachable, Windows ACL
 * readiness, registry lock, owner route), each a typed row naming the repair when it is not ready. Every probe and the
 * platform are injected, so the Windows branch is exercised on any machine. A probe that throws degrades the row; it is
 * never read as ready. `unavailable` is reserved for a fault only an operator action can clear; a lock held by a live,
 * stale or unjudgeable owner is `degraded` (the next acquisition retires a provably dead owner by itself).
 */
export function observeCloseAndPushCapability({
  platform = process.platform, nodePath = process.execPath, exists = existsSync, windowsAuthorityReadiness = null,
  lockProbe = () => ({ status: "unknown" }), ownerRouteProbe = () => ({ status: "unavailable" }),
  repairScript = "scripts/session-authority-repair.mjs", rootDir = process.cwd(),
} = {}) {
  const rows = [];
  let nodeOk = false;
  try { nodeOk = typeof nodePath === "string" && nodePath !== "" && exists(nodePath) === true; } catch { nodeOk = false; }
  rows.push(nodeOk ? READY_ROW("node") : { id: "node", status: "unavailable", nextAction: "Node is not reachable from this session: install Node or put it on PATH, then rerun the preflight." });
  if (platform !== "win32") rows.push({ id: "acl", status: "not-applicable", nextAction: null });
  else if (windowsAuthorityReadiness?.status === "ready") rows.push(READY_ROW("acl"));
  else {
    const causes = Array.isArray(windowsAuthorityReadiness?.causes) ? windowsAuthorityReadiness.causes : [];
    const paths = causes.filter((cause) => typeof cause?.path === "string").slice(0, 3).map((cause) => `${cause.reason} at ${cause.path}`);
    rows.push({ id: "acl", status: "unavailable", nextAction: paths.length > 0
      ? `Repair the access list of: ${paths.join("; ")} (each cause in windowsAuthorityReadiness carries a preview command that changes nothing and the apply command).`
      : "Read windowsAuthorityReadiness in this output; it names each path and the repair." });
  }
  let lock;
  try { lock = lockProbe(); } catch { lock = { status: "unknown" }; }
  const lockRepair = `node ${repairScript} inspect --root ${rootDir}, then the routine heal it names; last resort move-aside when no Goldfish runs.`;
  if (lock?.status === "absent") rows.push(READY_ROW("lock"));
  else if (lock?.status === "held") rows.push({ id: "lock", status: "degraded", nextAction: lock.owner === "live"
    ? `The registry lock is held by a running process (${lock.ageSeconds ?? "?"}s): wait for it, then ${lockRepair}`
    : lock.owner === "dead" ? `The registry lock is stale (owner gone, ${lock.ageSeconds ?? "?"}s); the next operation retires it. If it persists: ${lockRepair}`
    : `The registry lock owner cannot be confirmed alive or gone (${lock.ageSeconds ?? "?"}s): ${lockRepair}` });
  else rows.push({ id: "lock", status: "degraded", nextAction: `The registry lock state could not be observed: ${lockRepair}` });
  let route;
  try { route = ownerRouteProbe(); } catch { route = { status: "unavailable" }; }
  rows.push(route?.status === "ready" ? READY_ROW("ownerRoute")
    : { id: "ownerRoute", status: "unavailable", nextAction: "The runner host process could not be identified, so close and push cannot be owned by this session: restart the session from the runner's normal entry, then rerun the preflight." });
  const status = rows.some((row) => row.status === "unavailable") ? "unavailable" : rows.some((row) => row.status === "degraded") ? "degraded" : "ready";
  return { schema: CLOSE_PUSH_CAPABILITY_SCHEMA, status, platform, checks: rows };
}

export const WINDOWS_LONGPATHS_SCHEMA = "pipeline.windows-longpaths.v1";

/**
 * C68 F3: on Windows `git worktree add` fails with "Filename too long" for the 64-hex evidence names unless the repository-local
 * `core.longpaths` is true (it applies to every worktree of the repository). The onboarding apply sets it; this reports its value, read-only.
 * Null off Windows. A probe that cannot judge is `unknown`, never `set`. Platform and the git probe are injected.
 */
export function observeWindowsLongPaths({
  platform = process.platform, rootDir = process.cwd(),
  runGit = (args) => spawnSync("git", args, { cwd: rootDir, encoding: "utf8", shell: false, windowsHide: true, timeout: 10_000 }),
} = {}) {
  if (platform !== "win32") return null;
  let result;
  try { result = runGit(["config", "--local", "--get", "core.longpaths"]); } catch { return { schema: WINDOWS_LONGPATHS_SCHEMA, status: "unknown", value: null, nextAction: null }; }
  if (result?.status !== 0 && result?.status !== 1) return { schema: WINDOWS_LONGPATHS_SCHEMA, status: "unknown", value: null, nextAction: null };
  const value = result.status === 0 ? String(result.stdout ?? "").trim() : null;
  if (value === "true") return { schema: WINDOWS_LONGPATHS_SCHEMA, status: "set", value, nextAction: null };
  return { schema: WINDOWS_LONGPATHS_SCHEMA, status: "missing", value,
    nextAction: "Run in this repository: git config --local core.longpaths true (without it git worktree add fails with Filename too long on the long evidence file names; it is a repository-local setting that every worktree shares)." };
}

/** W1: the plain sentence for a `hook-refresh-required` status. The exit code stays 2 (enforcement tests pin it), so a runner that shows exit 2 as a tool error also shows why and what to run. */
export function hookRefreshNotice(result) {
  if (result?.status !== "hook-refresh-required") return "";
  const action = result.nextAction;
  const command = action && typeof action === "object" && Array.isArray(action.argv) ? [action.executable ?? "node", ...action.argv].join(" ") : null;
  return `pipeline-start-preflight: status hook-refresh-required (valid JSON on stdout; exit code 2 is intentional: it enforces the refresh, it is not a crash).${command ? ` Run: ${command}` : ""}`;
}

// PHX-WP-AAC01-MULTISESSION -- OPEN FOLLOW-UP, documented honestly rather
// than silently left unaddressed: this file only reads already-registered
// session descriptors (`observeConcurrentSessionWarning`, above); it does
// NOT register one of its own for an ordinary Elephant/Claude/Codex
// bootstrap. `startSessionDescriptor` today has exactly one caller in the
// whole codebase (`codex-onboarding-capabilities.mjs`'s narrow onboarding
// capability probe, which registers and immediately retires within the same
// call -- it never leaves a lasting descriptor). Registering one here would
// require a real end-of-session retirement hook to avoid leaking an orphan
// descriptor per bootstrap; this preflight library file, invoked once at
// the START of bootstrap, has no such hook reachable from itself alone, and
// none was invented under time pressure (see this task's dispatch report).
// Net effect today: the warning field is real, wired, and exercised
// end-to-end by this task's own tests (which register descriptors directly
// via `startSessionDescriptor`), but stays structurally dormant in ordinary
// production use until a follow-up task adds (a) descriptor registration at
// a real bootstrap entry point and (b) its matching retirement at a real
// session-end hook.

export function pipelineStartPreflightExitCode(result) {
  // ANTIGRAVITY_HARD_ENFORCEMENT_NOT_OBSERVED_STATUS is deliberately absent from this
  // allowlist (NVA-ARMEDPROOF-1, fail-closed by omission): it falls through to the same
  // blocking exit code "plugin-identity-unavailable" already gets, with no separate case
  // needed here. The pre-push hook's own observation used to have an analogous non-ready
  // status here (NVA-PREPUSHOBSERVE-1's PRE_PUSH_HOOK_NOT_INSTALLED_STATUS); that status was
  // removed entirely, not merely omitted from this allowlist -- the hook is an offer, not a
  // requirement, and none of its states can produce a non-"ready" status any more
  // (NVA-PREPUSHVISIBLE-1; see PRE_PUSH_HOOK_OBSERVATION_SCHEMA's own doc comment above).
  return ["ready", "plugin-refresh-required", "pipeline-governance-inactive", "pipeline-governance-declined"].includes(result?.status) ? 0 : 2;
}

export const WORKTREE_SWEEP_SCHEMA = "pipeline.bootstrap-worktree-sweep.v1";

/**
 * A SEPARATE bootstrap event from `runBootstrapScratchLifecycle` above -- deliberately not
 * folded into that function or its `pipeline.bootstrap-scratch-lifecycle.v1` schema, so that
 * function's own pinned wiring tests (`pipeline-start-scratch-lifecycle.test.mjs`, asserting
 * exact `faults`/`sweep` shapes for the scratch-only lifecycle) stay unaffected by this
 * addition. Backlog: 2026-08-27-stale-worktree-directories-accumulate-with-no-sweep.md, whose
 * own Proposal names `retireOrphanScratchDescriptors`'s "sweep orphans on a later bootstrap"
 * shape as exactly what `.claude/worktrees/` needs -- this reuses that shape via the sibling
 * `retireOrphanWorktreeDirectories`, not a second, differently-designed sweeper.
 *
 * FAIL-OPEN, ALWAYS, identically to the scratch sweep: any fault is recorded as a typed code
 * and bootstrap continues. `retireOrphanWorktreeDirectories` never removes a directory git
 * still knows about (`git worktree list`) regardless of age, and never removes a directory
 * that does not carry a genuine worktree checkout's own `.git` pointer file -- see that
 * function's own doc comment in session-cleanup-recovery.mjs for the full safety predicate.
 *
 * NVA-B-WTLIVE-2 (PO decision, backlog: pipeline.a-registered-but-abandoned-worktree-is-never-
 * retired): also wires `retireRegisteredWorktrees` -- the REGISTERED-worktree half of the sweep,
 * a T1-reviewed prior attempt (`bb8347e4`) was reverted (`d818dcf1`) because it could retire ANY
 * registered worktree repository-wide, unattended, including one a human created elsewhere. This
 * wiring requests `restrictToPipelineOwnedPaths: true`, so the UNATTENDED sweep only ever retires
 * a registered worktree under a path the Pipeline itself provisions (".claude/worktrees/" or
 * "branch/") -- never elsewhere. The broader, repository-wide, deliberately-invoked API
 * (`retireRegisteredWorktrees` called directly, without the restriction) keeps its own
 * already-reviewed default behavior unchanged (`c352528f`) -- this wiring only ever passes the
 * additive, opt-in restriction, never removes it as a default.
 *
 * Both sweeps run inside the SAME try/catch, exactly as the single orphan-only sweep did before:
 * a fault in either one fails the WHOLE housekeeping event closed (`sweep`/`registeredWorktreeSweep`
 * both null, one typed fault code) rather than reporting a partial result -- this is the same
 * atomic-event posture the function already had, not a new design choice, and it keeps every
 * existing caller's fault-handling assumptions intact.
 */
export function runBootstrapWorktreeSweep({ rootDir = process.cwd(), deps = {} } = {}) {
  const faultCode = (error) => String(error?.code ?? "unknown");
  try {
    const retired = retireOrphanWorktreeDirectories({ rootDir, deps });
    const retiredRegistered = retireRegisteredWorktrees({ rootDir, deps, restrictToPipelineOwnedPaths: true });
    return {
      schema: WORKTREE_SWEEP_SCHEMA,
      sweep: { retiredCount: retired.retiredCount, retainedCount: retired.retained.length },
      registeredWorktreeSweep: {
        status: retiredRegistered.status,
        retiredCount: retiredRegistered.retiredCount,
        retainedCount: retiredRegistered.retained.length,
      },
      faults: [],
    };
  } catch (error) {
    return {
      schema: WORKTREE_SWEEP_SCHEMA,
      sweep: null,
      registeredWorktreeSweep: null,
      faults: [`sweep:${faultCode(error)}`],
    };
  }
}

/**
 * Spec 22.7 / R7-7c: the environment readiness report is carried beside the typed preflight
 * envelope as a top-level key of the one compact stdout line, NOT as a field of
 * `observePipelineStartPreflight`'s result (that key set and its measured payload budget are
 * pinned). Read-only and never decides the exit code; a failure to produce it is reported as
 * a typed unavailable marker instead of being swallowed.
 */
async function observeEnvironmentReadiness() {
  try {
    const { runEnvironmentReadinessReport } = await import("./toolchain-preflight.mjs");
    const report = await runEnvironmentReadinessReport({ rootDir: process.cwd() });
    if (report !== null && typeof report === "object" && Array.isArray(report.findings)) return report;
  } catch {
    // Reported below as the typed unavailable marker.
  }
  return { ok: false, code: "ENVIRONMENT-READINESS-UNAVAILABLE", findings: [] };
}

/**
 * Ruling 57 (AM-W): the agy start hint is read-only, never throws and never changes readiness.
 * `observeAgyStartHint` is async, and `observePipelineStartPreflight` is synchronous and its key
 * set is pinned, so the hint is observed by the async process entry and carried as a separate
 * top-level `agyStartHint` field beside the envelope (like `environmentReadiness`). Returns the
 * hint only for a governed workspace whose agy-loaded plugin is not current; otherwise null
 * (ungoverned, loaded-and-current, or any failure) and no field is written.
 */
export async function observeAgyStartHintField({
  observeHint = (args) => observeAgyStartHint(args),
  cwd = process.cwd(),
  configRoot = resolve(homedir(), ".gemini"),
  loadedPluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
} = {}) {
  try {
    let hint = await observeHint({ workspaceRoot: cwd, configRoot, loadedPluginRoot });
    // C34-A1: when preflight is invoked from a repository checkout's own plugins/pipeline-core directory, check the registered installed runner view.
    if (hint?.governed === true && hint.loaded?.status === "refresh-required" && hint.loaded.loadedKind === "unknown"
      && resolve(loadedPluginRoot) === resolve(cwd, "plugins", "pipeline-core") && typeof hint.loaded.sourcePluginRoot === "string") {
      const installed = await observeHint({ workspaceRoot: cwd, configRoot, loadedPluginRoot: hint.loaded.sourcePluginRoot });
      if (installed?.loaded?.status === "current") hint = installed;
    }
    if (hint?.governed !== true || hint.loaded?.status === "current") return null;
    return hint;
  } catch {
    return null;
  }
}

/**
 * MP-04 readback (PO decision 2026-10-23, batch 7 row 8): the Elephant bootstrap must confirm that
 * the global subagent-model override variable is unset, and reading one non-secret variable through
 * `printenv`, an `echo` expansion or `/proc/self/environ` is refused by the guard union. This is the
 * sanctioned route: PRESENCE of exactly one named variable, read by `Object.hasOwn` -- never the
 * value, never a prefix of it, never an enumeration of the environment. Any present value, the
 * empty string included, reads `set`, the same rule as `bootstrap-env-check.mjs`. Carried beside
 * the typed envelope like `nodeSandbox`, so the pinned key set and payload budget of
 * `observePipelineStartPreflight` are untouched.
 */
export const SUBAGENT_MODEL_ENV_NAME = "CLAUDE_CODE_SUBAGENT_MODEL";

export function observeSubagentModelEnv({ env = process.env } = {}) {
  return { status: Object.hasOwn(env, SUBAGENT_MODEL_ENV_NAME) ? "set" : "unset" };
}

/**
 * D210 (AC-147 catalog half, AC-209): the host readback that is the ONLY writer of the sealed private host skill-catalog record
 * (lib/host-skill-catalog.mjs). It observes what the active runner declares and publishes it, so the passive read policy can admit
 * a bounded search inside exactly one declared skill directory. Typed result `pipeline.host-skill-catalog-readback.v1`:
 * `written`, `unchanged`, or `unavailable` (a runner with no declaration surface, no repository, or a failed write).
 * Like `nodeSandbox` it rides beside the typed envelope, never inside it, so the pinned key set and the payload budget stay as
 * they were; it never decides `status`, `nextAction` or the exit code. Returns `undefined` outside an active governed
 * repository (no readback expected, nothing is written there).
 */
export function observeHostSkillCatalogReadback({
  rootDir = process.cwd(), env = process.env, read = readFileSync, homeDir = homedir(),
  observeGovernanceScopeFn = observeGovernanceScope, writeFn = writeHostSkillCatalog,
} = {}) {
  try {
    if (observeGovernanceScopeFn({ rootDir })?.state !== "active") return undefined;
    return writeFn({ rootDir: resolve(rootDir), runner: resolveActiveRunner({ env, rootDir, read }), homeDir });
  } catch {
    return { schema: "pipeline.host-skill-catalog-readback.v1", status: "unavailable", code: "HSC-READBACK-FAILED", entries: 0 };
  }
}

/**
 * C75 AF V4: the compact shell grammar card (lib/grammar-denials-core.mjs, generated from the guard's own table, at most 12 lines) rides beside the typed result of a session that may run the
 * full grammar (`ready`, or the soft `plugin-refresh-required`); a non-ready session runs the narrower read-only lane and gets none. Once per bootstrap; it decides no status, action or exit code.
 */
export function grammarCardField(status, { platform = process.platform } = {}) {
  if (status !== "ready" && status !== "plugin-refresh-required") return {};
  return {
    grammarCard: GRAMMAR_CARD,
    ...(platform === "win32"
      ? { windowsShellNote: "Windows host: prefer native read_file and `git grep -n` / `git ls-files`; POSIX utilities (`rg`, `grep`, `head`, `tail`) may not be installed on PowerShell." }
      : {}),
  };
}

/**
 * Candidate 28c (PO tile 2026-11-11, context baseline): a `ready` (or soft `plugin-refresh-required`) envelope stays in the model's context
 * until the next compaction, and most of its ~11 KB are all-green diagnostics. On `ready` the full
 * envelope is written to the session's bound scratch directory (`fullEnvelope` names it) and the printed
 * line drops only what is green and repeated: `ok` readiness findings (counted), the clone-provisioning
 * hook list (mandatoryHookReadiness keeps the gating hooks), the second identical payload measurement,
 * the housekeeping receipts beyond their schema and counts, an all-ready close/push capability list, and
 * the Antigravity start hint outside an Antigravity run. Any other status, a missing scratch binding or a
 * failed write prints the full envelope unchanged.
 */
export function compactReadyEnvelope(
  envelope,
  {
    rootDir = process.cwd(),
    writeFile = writeFileSync,
    makeDir = mkdirSync,
    allowScratchFallback = false,
    compactUnknownReadiness = false,
  } = {},
) {
  try {
    // `plugin-refresh-required` is the soft advisory a session proceeds on (pipeline-start SKILL.md), so it compacts like `ready`.
    if (envelope?.status !== "ready" && envelope?.status !== "plugin-refresh-required") return envelope;
    const rawScratchDir = envelope.bootstrapHousekeeping?.scratchLifecycle?.binding?.scratchRelativePath;
    if (typeof rawScratchDir === "string" && !/^scratch\/[A-Za-z0-9._-]+$/u.test(rawScratchDir)) return envelope;
    const scratchDir = typeof rawScratchDir === "string"
      ? rawScratchDir
      : allowScratchFallback === true && (rawScratchDir === undefined || rawScratchDir === null)
        ? "scratch"
        : null;
    if (scratchDir === null) return envelope;
    const fullRelative = `${scratchDir}/preflight-full.json`;
    makeDir(resolve(rootDir, scratchDir), { recursive: true });
    writeFile(resolve(rootDir, fullRelative), `${JSON.stringify(envelope, null, 1)}\n`, "utf8");
    const compact = { ...envelope, fullEnvelope: fullRelative };
    const readiness = envelope.environmentReadiness;
    if (readiness && Array.isArray(readiness.findings)) {
      const okCount = readiness.findings.filter((finding) => finding?.status === "ok").length;
      const unknownCount = readiness.findings.filter((finding) => finding?.status === "unknown").length;
      const open = readiness.findings.filter((finding) => finding?.status !== "ok" && (!compactUnknownReadiness || finding?.status !== "unknown"));
      compact.environmentReadiness = {
        schema: readiness.schema,
        mutation: readiness.mutation,
        nonGating: readiness.nonGating,
        ok: readiness.ok,
        okCount,
        ...(compactUnknownReadiness ? { unknownCount } : {}),
        findings: open,
      };
    }
    if (envelope.cloneProvisioning?.status === "ready") compact.cloneProvisioning = { schema: envelope.cloneProvisioning.schema, status: "ready" };
    const payload = envelope.bootstrapPayload;
    if (payload?.emittedMeasurement && JSON.stringify(payload.emittedMeasurement) === JSON.stringify(payload.originalMeasurement)) {
      const { emittedMeasurement, ...rest } = payload;
      compact.bootstrapPayload = { ...rest, emittedMeasurement: "same-as-original" };
    }
    const housekeeping = envelope.bootstrapHousekeeping;
    if (housekeeping) {
      compact.bootstrapHousekeeping = Object.fromEntries(Object.entries(housekeeping).map(([key, receipt]) => [key, {
        schema: receipt?.schema, faults: Array.isArray(receipt?.faults) ? receipt.faults : [],
        ...(receipt?.binding?.scratchRelativePath ? { scratchRelativePath: receipt.binding.scratchRelativePath } : {}),
      }]));
    }
    const capability = envelope.closeAndPushCapability;
    if (capability?.status === "ready") compact.closeAndPushCapability = { schema: capability.schema, status: "ready" };
    // Dropped only for a positively identified Claude or Codex run; a missing ruleset source keeps the hint.
    if (envelope.agyStartHint && ["claude", "codex"].includes(envelope.rulesetSource?.runner)) delete compact.agyStartHint;
    return compact;
  } catch {
    return envelope;
  }
}

/**
 * Candidate 28c: the bootstrap payload receipt measures the typed preflight result, not the line the runner
 * reads (measured live: receipt 3,587 bytes, printed line 10,822). `printedPayload` measures the printed
 * line itself, with the same UTF-8 byte metric and the same 45,000-unit limit.
 */
export function withPrintedPayload(envelope) {
  const limit = envelope?.bootstrapPayload?.originalMeasurement?.maxUpperBoundUnits ?? BOOTSTRAP_PAYLOAD_MAX_BYTES;
  const probe = { ...envelope, printedPayload: { metric: "utf8-byte-upper-bound", bytes: 0, maxUpperBoundUnits: limit, withinBudget: true } };
  const bytes = Buffer.byteLength(JSON.stringify(probe)) + 8;
  return { ...envelope, printedPayload: { metric: "utf8-byte-upper-bound", bytes, maxUpperBoundUnits: limit, withinBudget: bytes <= limit } };
}

const PENDING_SIGNATURE_MAX_FILES = 64;
const PENDING_SIGNATURE_MAX_BYTES = 256 * 1024;
const PENDING_SIGNATURE_NAME = /^[A-Za-z0-9._-]+-request-[A-Za-z0-9._-]+\.json$/u;

/**
 * C87-W5: pure, read-only scan of `scratch/` for pending Pipeline signature requests whose
 * matching `proof` file does not yet exist on disk. Reports expiry/TTL and HEAD match so
 * resumed sessions know immediately whether a waiting signature request is still valid.
 */
export function observePendingSignatures(rootDir = process.cwd(), { now = Date.now, head = null } = {}) {
  const scratchDir = resolve(rootDir, "scratch");
  let entries;
  try {
    if (!existsSync(scratchDir)) return [];
    entries = readdirSync(scratchDir).filter((name) => PENDING_SIGNATURE_NAME.test(name)).sort().slice(0, PENDING_SIGNATURE_MAX_FILES);
  } catch {
    return [];
  }
  const nowMs = typeof now === "function" ? now() : Number(now);
  const currentNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const pending = [];
  for (const name of entries) {
    const filePath = join(scratchDir, name);
    try {
      const stat = lstatSync(filePath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > PENDING_SIGNATURE_MAX_BYTES) continue;
      if (existsSync(join(scratchDir, name.replace("-request-", "-proof-")))) continue;
      const raw = JSON.parse(readFileSync(filePath, "utf8"));
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
      if (typeof raw.schema !== "string" || !raw.schema.startsWith("pipeline.")) continue;
      const expiresAtRaw = typeof raw?.action?.expiresAt === "string" ? raw.action.expiresAt : typeof raw?.expiresAt === "string" ? raw.expiresAt : null;
      const expiresAtMs = expiresAtRaw !== null ? Date.parse(expiresAtRaw) : Number.NaN;
      if (!Number.isFinite(expiresAtMs)) continue;
      const candidateCommit = [raw?.candidate?.commit, raw?.subject?.commit, raw?.approvalIntent?.value?.candidate?.commit]
        .find((v) => typeof v === "string" && /^[a-f0-9]{7,64}$/iu.test(v)) ?? null;
      const intentSha256 = [raw?.intentSha256, raw?.approvalIntent?.sha256]
        .find((v) => typeof v === "string" && /^[a-f0-9]{16,64}$/iu.test(v)) ?? null;
      if (candidateCommit === null && intentSha256 === null) continue;
      const expiresAt = new Date(expiresAtMs).toISOString();
      const diffMs = expiresAtMs - currentNowMs;
      const expired = diffMs <= 0;
      const remainingMinutes = expired ? 0 : Math.ceil(diffMs / 60_000);
      const kind = typeof raw?.action?.kind === "string" && raw.action.kind.trim() !== ""
        ? raw.action.kind.trim()
        : typeof raw?.kind === "string" && raw.kind.trim() !== ""
          ? raw.kind.trim()
          : name.replace(/-request-[^-]+\.json$/u, "");
      const candidate = candidateCommit ?? intentSha256;
      const headMatches = typeof head === "string" && head !== "" && candidateCommit !== null
        ? candidateCommit === head || candidateCommit.startsWith(head) || head.startsWith(candidateCommit)
        : null;
      const headTag = headMatches === true ? "matches HEAD" : headMatches === false ? "stale HEAD" : "HEAD unknown";
      const ttlTag = expired ? "expired" : `${remainingMinutes} min left`;
      pending.push({
        path: `scratch/${name}`,
        kind,
        candidate,
        expiresAt,
        remainingMinutes,
        expired,
        headMatches,
        statusLine: `Pending signature (${kind}): candidate ${candidate.slice(0, 7)} (${headTag}), valid until ${expiresAt} (${ttlTag})`,
      });
    } catch { /* ignore unreadable or malformed scratch request files */ }
  }
  return pending;
}

/**
 * Synchronous, exactly as before the readiness report existed: it returns the exit code and,
 * called with no options, writes the same one compact line. `environmentReadiness` is an
 * optional seam the async process entry (`runEntry`, below) fills; an exported function must
 * not become async to carry an observation only the process entry needs.
 */
export function main(options = {}) {
  // HOOKREFRESH (Rulings 67, 69, 70): role and modelRoleBootstrap are optional plain values from the async
  // process entry. With neither set this is exactly the zero-argument call it always was, and `main` stays
  // synchronous because a plain-value seam attaches synchronously.
  const { environmentReadiness, agyStartHint, role, modelRoleBootstrap, observeAntigravityLoadedTopologyFn } = options ?? {};
  const result = observePipelineStartPreflight({
    ...(role === undefined ? {} : { role }),
    ...(modelRoleBootstrap === undefined ? {} : { runModelRoleBootstrapFn: () => modelRoleBootstrap }),
    ...(observeAntigravityLoadedTopologyFn === undefined ? {} : { observeAntigravityLoadedTopologyFn }),
  });
  const bootstrapHousekeeping = {};
  const isSubagentRole = role === "critic" || role === "goldfish";
  // AGY18-P0-3 / C108: Critic and Goldfish skip mutating scratch/worktree housekeeping (Windows lock contention).
  if (result.statusScope !== "pipeline-governance-activation" && !isSubagentRole) {
    try { bootstrapHousekeeping.scratchLifecycle = runBootstrapScratchLifecycle(); } catch { /* non-gating */ }
    try { bootstrapHousekeeping.worktreeSweep = runBootstrapWorktreeSweep(); } catch { /* non-gating */ }
    try { const hgoRequestSweep = runBootstrapHgoRequestSweep(); if (hgoRequestSweep !== null) bootstrapHousekeeping.hgoRequestSweep = hgoRequestSweep; } catch { /* non-gating */ }
  }
  let closeAndPushCapability;
  try {
    closeAndPushCapability = observeCloseAndPushCapability({
      windowsAuthorityReadiness: result.windowsAuthorityReadiness ?? null, lockProbe: defaultRegistryLockProbe,
      ownerRouteProbe: () => ({ status: resolveRunnerHostPid() ? "ready" : "unavailable" }),
      repairScript: resolve(result.pluginRoot ?? ".", "scripts/session-authority-repair.mjs"),
    });
  } catch { closeAndPushCapability = undefined; }
  let bootstrapFacts;
  try { bootstrapFacts = observeBootstrapFacts({ rootDir: process.cwd(), status: result.status, role, modelRoleBootstrap }); } catch { bootstrapFacts = undefined; }
  const originHeadNotice = observeOriginHeadNotice({ rootDir: process.cwd() });
  let windowsLongPaths = null;
  try { windowsLongPaths = observeWindowsLongPaths({ rootDir: process.cwd() }); } catch { windowsLongPaths = null; }
  let pendingSignatures = [];
  if (!isSubagentRole && (result.status === "ready" || result.status === "plugin-refresh-required")) {
    try {
      const scratchDir = resolve(process.cwd(), "scratch");
      if (existsSync(scratchDir) && readdirSync(scratchDir).some((name) => PENDING_SIGNATURE_NAME.test(name))) {
        const headOut = spawnSync("git", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { cwd: process.cwd(), encoding: "utf8", timeout: 10_000 });
        const head = headOut?.status === 0 && typeof headOut.stdout === "string" ? headOut.stdout.trim() : null;
        pendingSignatures = observePendingSignatures(process.cwd(), { head: head || null });
      }
    } catch { pendingSignatures = []; }
  }
  const skipRoleExtras = result.statusScope === "pipeline-governance-activation" || role === "critic";
  const skipElephantOnlyExtras = result.statusScope === "pipeline-governance-activation" || isSubagentRole;
  const orphanSessionDescriptors = skipElephantOnlyExtras ? undefined : observeOrphanSessionDescriptors({ rootDir: process.cwd() });
  const publicationReadback = skipElephantOnlyExtras ? undefined : observePublicationReadback({ rootDir: process.cwd() });
  const commitPolicyNotice = skipRoleExtras ? undefined : observeCommitPolicyNotice({ rootDir: process.cwd() });
  const envelope = {
    ...result,
    ...(windowsLongPaths === null ? {} : { windowsLongPaths }),
    ...(originHeadNotice === null ? {} : { originHeadNotice }),
    ...(Object.keys(bootstrapHousekeeping).length === 0 ? {} : { bootstrapHousekeeping }),
    ...(closeAndPushCapability === undefined ? {} : { closeAndPushCapability }),
    ...(bootstrapFacts === undefined ? {} : { bootstrapFacts }),
    ...grammarCardField(result.status),
    ...(pendingSignatures.length > 0 ? { pendingSignatures } : {}),
    ...(orphanSessionDescriptors === undefined ? {} : { orphanSessionDescriptors }),
    ...(publicationReadback === undefined ? {} : { publicationReadback }),
    ...(commitPolicyNotice === undefined ? {} : { commitPolicyNotice }),
    ...(environmentReadiness === undefined ? {} : { environmentReadiness }),
    ...(agyStartHint === undefined || agyStartHint === null ? {} : { agyStartHint }),
    ...(options?.nodeSandbox === undefined ? {} : { nodeSandbox: options.nodeSandbox }),
    ...(options?.subagentModelEnv === undefined ? {} : { subagentModelEnv: options.subagentModelEnv }),
    ...(options?.operatorLabel === undefined ? {} : { operatorLabel: options.operatorLabel }),
    ...(options?.hostSkillCatalog === undefined ? {} : { hostSkillCatalog: options.hostSkillCatalog }),
    ...(options?.observationGovernance === undefined ? {} : { observationGovernance: options.observationGovernance }),
    ...(options?.criticRoute === undefined ? {} : { criticRoute: options.criticRoute }),
    ...(options?.browserCapability === undefined ? {} : { browserCapability: options.browserCapability }),
  };
  // C19-G5: the typed runbook link (start path, preflight step) is the last key, once per session, and always when the preflight is not ready.
  const linked = attachRunbookLink(envelope, { pathId: "start", step: "preflight", refused: pipelineStartPreflightExitCode(result) !== 0, rootDir: process.cwd() });
  (options?.write ?? ((text) => process.stdout.write(text)))(`${JSON.stringify(withPrintedPayload(compactReadyEnvelope(linked, { rootDir: process.cwd(), allowScratchFallback: true, compactUnknownReadiness: true })))}\n`);
  if (result.statusScope === "pipeline-governance-activation") return pipelineStartPreflightExitCode(result);
  // Antigravity-only: the structured field above already carries this, but a
  // human watching the terminal reads stderr, not a JSON blob -- so the same
  // non-blocking warning is also printed here in plain text. Absent entirely
  // for Claude/Codex (the field itself is absent for them) and absent when
  // the hard-enforcement layer WAS observed this session (nothing to warn
  // about).
  if (result.antigravityHardEnforcement && result.antigravityHardEnforcement.observed === false) {
    try {
      process.stderr.write(`${result.antigravityHardEnforcement.warning}\n`);
    } catch {
      // stderr unavailable; the JSON field on stdout still carries the warning.
    }
  }
  // W7: the housekeeping receipts moved into `bootstrapHousekeeping` above (still beside the typed result, not inside it).
  // W1: one plain sentence for a status whose exit code is intentionally non-zero, so a runner's tool-error banner says why.
  // C68 D4 (X4): the Critic route attempted at the start, as one plain line when it is not known to isolate. A warning; the exit code below never reads it.
  const routeNotice = criticRouteNotice(options?.criticRoute);
  if (routeNotice !== "") {
    try { process.stderr.write(`${routeNotice}\n`); } catch { /* stderr unavailable; the JSON field on stdout still carries the status */ }
  }
  const browserNotice = browserCapabilityNotice(options?.browserCapability);
  if (browserNotice !== "") {
    try { process.stderr.write(`${browserNotice}\n`); } catch { /* stderr unavailable; the JSON field on stdout still carries the capability */ }
  }
  const agyNotice = agyRefreshNotice(agyStartHint);
  if (agyNotice !== "") {
    try { process.stderr.write(`${agyNotice}\n`); } catch { /* stderr unavailable; the JSON field on stdout still carries the hint */ }
  }
  const refreshNotice = hookRefreshNotice(result);
  if (refreshNotice !== "") {
    try { process.stderr.write(`${refreshNotice}\n`); } catch { /* stderr unavailable; stdout still carries the status */ }
  }
  return pipelineStartPreflightExitCode(result);
}

const CRITIC_ROUTE_START_TIMEOUT_MS = 60_000;
const SANDBOX_PREFLIGHT_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "codex-sandbox-preflight.mjs");

function findCodexBinary(env = process.env) {
  for (const dir of String(env.PATH ?? "").split(delimiter).filter(Boolean)) {
    try { const candidate = join(dir, "codex"); accessSync(candidate, fsConstants.X_OK); return realpathSync(candidate); } catch { /* next directory */ }
  }
  return null;
}

function preflightStderrTerminalCode(stderr) {
  for (const line of String(stderr ?? "").split("\n").reverse()) {
    try { const code = JSON.parse(line)?.terminalCode; if (typeof code === "string") return code; } catch { /* not a JSON line */ }
  }
  return null;
}

/**
 * C68 D4 (X4, AC-142): the Critic route is tried once at the start of a run, so a route that cannot isolate shows before implementation, not at the Critic.
 * A Codex run runs the model-free sandbox preflight (intermediate level, the one the Critic route selects; a child process bounded by a timeout, its receipt in
 * a temporary directory) and the result is one typed status (`lib/critic-route-assurance.mjs` criticRouteStartStatus). A warning only: it never decides the
 * exit code, never asks for a signature, and a route that failed or was not tried is never reported as isolated. Never throws.
 */
export function observeCriticRouteAtStart({
  runner = resolveActiveRunner({ env: process.env, read: readFileSync }),
  spawn = spawnSync,
  codexPath = undefined,
  platform = process.platform,
  timeoutMs = CRITIC_ROUTE_START_TIMEOUT_MS,
} = {}) {
  try {
    if (runner !== "codex") return criticRouteStartStatus({ runner });
    if (platform !== "linux") return criticRouteStartStatus({ runner, detail: "platform-not-linux" });
    const binary = codexPath === undefined ? findCodexBinary() : codexPath;
    if (binary === null) return criticRouteStartStatus({ runner, detail: "codex-binary-not-found" });
    const dir = mkdtempSync(join(tmpdir(), "critic-route-start-"));
    try {
      const receiptPath = join(dir, "receipt.json");
      const run = spawn(process.execPath, [SANDBOX_PREFLIGHT_SCRIPT, "--run", "--kind", "intermediate", "--codex", binary, "--receipt", receiptPath], { encoding: "utf8", timeout: timeoutMs, shell: false, maxBuffer: 1_048_576 });
      if (existsSync(receiptPath)) return criticRouteStartStatus({ runner, receiptPath, readText: (path) => readFileSync(path, "utf8") });
      return criticRouteStartStatus({ runner, detail: run?.error?.code === "ETIMEDOUT" ? "start-probe-timeout" : preflightStderrTerminalCode(run?.stderr) ?? "start-probe-failed" });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  } catch { return criticRouteStartStatus({ runner, detail: "start-probe-failed" }); }
}

/** The plain stderr sentence for a route that is not known to isolate; empty for a sandboxed or native route, so a healthy start prints nothing extra. */
export function criticRouteNotice(status) {
  return (status?.status === "fallback" || status?.status === "untested") && typeof status.line === "string" ? status.line : "";
}

/**
 * C75 L2 R-16: the browser capability as one plain stderr line, before any design decision (the typed `browserCapability` field alone sat in the JSON blob). Empty when it was not observed.
 * A capability that is not ready also names the consequence: for a browser product the device/browser check is an open item with an owner in the acceptance, never a silent pass.
 */
export function browserCapabilityNotice(capability) {
  if (typeof capability?.state !== "string") return "";
  if (capability.state === "ready") return "Browser capability: ready.";
  const code = typeof capability.code === "string" && capability.code !== "" ? ` (${capability.code})` : "";
  const notice = typeof capability.notice === "string" && capability.notice !== "" ? ` ${capability.notice}` : "";
  return `Browser capability: ${capability.state}${code}.${notice} For a browser product the device/browser check stays an open item with an owner in the acceptance record.`;
}

/**
 * C72b O1 (B2): one plain stderr line naming the exact refresh command when the loaded Antigravity runner view differs from the installed plugin (the topology says `refresh-required`; whether the view is older or newer is not decided here), so the first start
 * repairs it instead of failing later with a drift code. Empty for any hint without a well-formed refresh command (never a guess); a warning only, it never decides the exit code.
 */
export function agyRefreshNotice(hint) {
  return agyRefreshSentence(hint);
}

/** Only a governed project's Elephant (or a role-less run) has a Critic duty to warn about; ungoverned directories and Goldfish or Critic runs skip the attempt. */
function observeCriticRouteForEntry(role) {
  try {
    if ((role !== undefined && role !== "elephant") || observeGovernanceScope({ rootDir: process.cwd() })?.state !== "active") return undefined;
    return observeCriticRouteAtStart();
  } catch { return undefined; }
}

/**
 * C70 T (X2, G9): the browser capability of this host, read once per host key and carried beside the typed result so the evidence route is
 * chosen at design time, not at Verify (`lib/browser-capability-readback.mjs`; the probe is the existing `browser-evidence-preflight.mjs` one,
 * run with stdin closed). Only a governed project's Elephant (or a role-less run) designs the evidence route; any other run, an ungoverned
 * directory and any fault read `undefined`. Non-gating: the exit code never reads it. Never throws.
 */
export function observeBrowserCapabilityForEntry(role, options = {}) {
  try {
    const {
      rootDir = process.cwd(), observeGovernanceScopeFn = observeGovernanceScope, runner,
      probe = ({ rootDir: root }) => preflightBrowserEvidence({ rootDir: root, requiredEvidence: "browser-e2e", fallbackEvidence: null }, { spawnFn: spawnSync }),
      ...rest
    } = options ?? {};
    if ((role !== undefined && role !== "elephant") || observeGovernanceScopeFn({ rootDir })?.state !== "active") return undefined;
    return observeBrowserCapability({ rootDir: resolve(rootDir), runner: runner ?? resolveActiveRunner({ env: process.env, read: readFileSync }), probe, ...rest });
  } catch { return undefined; }
}

/** E2: the registry lock as the capability probe sees it; any fault is `unknown`, which degrades the row and never reads as ready. */
/**
 * The registry takes exactly the custody repository shape ({primaryRoot, commonDir, candidate}); the wider
 * discoverRepository() result (start, objectFormat, worktrees) was refused there, so the lock row read
 * "could not be observed" even with no lock present (C19m w251, found on both machines in 19l).
 */
export function defaultRegistryLockProbe({ cwd = process.cwd(), inspect = inspectSessionAuthorityLock } = {}) {
  try { return inspect({ repository: inspectSignedDescriptorCustodyRepository(discoverRepository(resolve(cwd)).primaryRoot) }); }
  catch { return { status: "unknown" }; }
}

export function observeOrphanSessionDescriptors({
  rootDir = process.cwd(),
  observeGovernanceScopeFn = observeGovernanceScope,
  planFn = planOrphanDescriptorArchive,
} = {}) {
  try {
    if (observeGovernanceScopeFn({ rootDir })?.state !== "active") return undefined;
    const plan = planFn({ rootDir: resolve(rootDir) });
    const unbound = (Array.isArray(plan?.candidates) ? plan.candidates : []).filter((c) => c?.bindingState === "unbound");
    if (unbound.length === 0) return undefined;
    return {
      severity: "informational",
      actionRequired: false,
      count: unbound.length,
      sessionIds: unbound.slice(0, 5).map((c) => c.sessionId),
      notice: "Harmless unbound zero-authority prior-session descriptor(s) present (no action required); one-shot close auto-archives them, or clear with session-cleanup.mjs plan-archive-orphan.",
    };
  } catch { return undefined; }
}

export function observePublicationReadback({
  rootDir = process.cwd(),
  observeGovernanceScopeFn = observeGovernanceScope,
  runGit = (args) => {
    const res = spawnSync("git", args, { cwd: rootDir, encoding: "utf8", shell: false, timeout: 10_000, maxBuffer: 1024 * 1024 });
    return res?.status === 0 && typeof res.stdout === "string" ? res.stdout.trim() : null;
  },
} = {}) {
  try {
    if (observeGovernanceScopeFn({ rootDir })?.state !== "active") return undefined;
    const common = runGit(["-C", resolve(rootDir), "rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (!common) return undefined;
    const recordsFile = join(common, "agent-pipeline", "publication-readback", "records.jsonl");
    if (!existsSync(recordsFile)) return undefined;
    let lastDigest = null;
    let latest = null;
    for (const line of readFileSync(recordsFile, "utf8").split("\n").filter(Boolean)) {
      const record = JSON.parse(line);
      if (record?.schema !== "pipeline.publication-readback.v1" || record.previousSha256 !== lastDigest) return undefined;
      latest = record;
      lastDigest = sha256Hex(line);
    }
    if (!latest || !["confirmed", "local-ahead", "differs"].includes(latest.status)) return undefined;
    return { status: latest.status, head: latest.head, remote: latest.remote, destination: latest.destination };
  } catch { return undefined; }
}

export function observeCommitPolicyNotice({
  rootDir = process.cwd(),
  env = process.env,
  read = readFileSync,
  observeGovernanceScopeFn = observeGovernanceScope,
  resolveRunnerFn = resolveActiveRunner,
} = {}) {
  try {
    if (observeGovernanceScopeFn({ rootDir })?.state !== "active") return undefined;
    return resolveRunnerFn({ env, rootDir, read }) === "claude"
      ? "Never add Co-Authored-By or session URL trailers (GIT-03-PROVIDER-COAUTHOR overrides host instructions)."
      : undefined;
  } catch { return undefined; }
}

function observeOperatorLabel() {
  const label = readMachineOperatorLabel();
  return label === null ? { status: "absent" } : { status: "recorded", label };
}

/** Process entry only (not exported): observe the readiness report, then hand it to the synchronous `main`. */
async function runEntry(write, argv = process.argv.slice(2)) {
  const role = parseRoleArgument(argv), isCritic = role === "critic", isSubagentRole = isCritic || role === "goldfish";
  // C108: share one per-invocation Antigravity topology observation between agyStartHint and observePipelineStartPreflight.
  const preObservedTopology = new Map();
  const cachedObserveLoadedTopology = (args) => {
    const key = `${args?.loadedPluginRoot ?? ""}\0${args?.configRoot ?? ""}\0${args?.workspaceRoot ?? ""}`;
    if (!preObservedTopology.has(key)) preObservedTopology.set(key, observeAntigravityLoadedTopology(args));
    return preObservedTopology.get(key);
  };
  const environmentReadiness = isSubagentRole ? undefined : await observeEnvironmentReadiness();
  const agyStartHint = isSubagentRole ? undefined : await observeAgyStartHintField({ observeHint: (args) => observeAgyStartHint({ ...args, observeLoaded: cachedObserveLoadedTopology }) });
  const modelRoleBootstrap = await observeModelRoleBootstrapReadback(role);
  return main({
    write, observeAntigravityLoadedTopologyFn: cachedObserveLoadedTopology,
    ...(environmentReadiness === undefined ? {} : { environmentReadiness }),
    ...(agyStartHint === undefined ? {} : { agyStartHint }),
    ...(isCritic ? {} : { nodeSandbox: observeNodeSandboxProbe({ rootDir: process.cwd() }) }),
    ...(isSubagentRole ? {} : {
      hostSkillCatalog: observeHostSkillCatalogReadback(), observationGovernance: observeObservationGovernance(),
      criticRoute: observeCriticRouteForEntry(role), browserCapability: observeBrowserCapabilityForEntry(role),
    }),
    ...(role === undefined || role === "elephant" ? { subagentModelEnv: observeSubagentModelEnv(), operatorLabel: observeOperatorLabel() } : {}),
    ...(role === undefined ? {} : { role }),
    ...(modelRoleBootstrap === undefined ? {} : { modelRoleBootstrap }),
  });
}

function observeObservationGovernance() {
  try { return inspectObservationGovernanceBootstrap({ rootDir: process.cwd() }); }
  catch { return { schema: OBSERVATION_GOVERNANCE_BOOTSTRAP_SCHEMA, status: "failed", sourceCheckout: false, checker: null, code: "OGB-INSPECT-FAILED" }; }
}

/**
 * `--role <elephant|goldfish|critic>` (Ruling 70 R1). Deliberately lenient: an absent flag, a missing or
 * unknown value, or any other token yields `undefined`, which the preflight reads as the Elephant. It never
 * throws -- a throw here would turn the receipt command the guard prescribes into a failed bootstrap.
 */
function parseRoleArgument(argv) {
  const index = Array.isArray(argv) ? argv.indexOf("--role") : -1;
  const value = index >= 0 ? argv[index + 1] : undefined;
  return value === "elephant" || value === "goldfish" || value === "critic" ? value : undefined;
}

/**
 * The real model-role bootstrap readback for the process entry (Ruling 70 R3): a dynamic import, because
 * `model-role-bootstrap.mjs` statically imports this module. Runs only in an active governed repository,
 * with no confirmation callback, so it can only read back. Returns `undefined` when governance is not
 * active (no readback expected) and an `unavailable` marker when the bootstrap cannot run or throws.
 * C72b X1 follow-up: the parsed `--role` travels along, so a Codex native child (role goldfish or critic, thread id
 * differing from the root session id) is read back under its own thread identity instead of as a conflict.
 */
async function observeModelRoleBootstrapReadback(role) {
  try {
    if (observeGovernanceScope({ rootDir: process.cwd() })?.state !== "active") return undefined;
    const { runModelRoleBootstrap } = await import("./model-role-bootstrap.mjs");
    return await runModelRoleBootstrap({
      rootDir: process.cwd(),
      runner: resolveActiveRunner({ env: process.env, read: readFileSync }),
      env: process.env,
      role: role ?? null,
      readOnly: true,
    });
  } catch {
    return { ok: false, code: MODEL_ROLE_BOOTSTRAP_UNAVAILABLE_CODE, status: "unavailable" };
  }
}

/**
 * C74 W5 (intake F:25): the process entry never ends with an empty stdout. A Codex agent read an empty stdout after about 15 s and could not parse it, so every exit path
 * prints exactly one typed JSON line: the result itself, or (when the run threw, or ended without printing) a typed failure line. A progress sentence would go to stderr.
 * Fail closed as before: a failure is a non-zero exit, never a silent success. Never throws.
 */
export async function runPreflightProcessEntry({ run = runEntry, stdout = (text) => process.stdout.write(text), stderr = (text) => process.stderr.write(text) } = {}) {
  let printed = false;
  const failureLine = (status, code) => { try { stdout(`${JSON.stringify({ schema: SCHEMA, status, code })}\n`); } catch { /* stdout unavailable */ } };
  try {
    const code = await run((text) => { printed = true; stdout(text); });
    if (printed) return code;
    failureLine("preflight-no-output", "PIPELINE-START-PREFLIGHT-NO-OUTPUT");
    return code === 0 ? 1 : code;
  } catch (error) {
    const code = String(error?.code ?? error?.name ?? "error");
    try { stderr(`PIPELINE-START-PREFLIGHT-FAILED: ${code}\n`); } catch { /* stderr unavailable */ }
    if (!printed) failureLine("preflight-failed", code);
    return 1;
  }
}

if (isDirectInvocation(import.meta.url)) {
  runPreflightProcessEntry().then((code) => { process.exitCode = code; });
}

