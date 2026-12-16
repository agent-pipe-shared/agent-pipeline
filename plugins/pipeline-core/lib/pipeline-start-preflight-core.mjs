// SPDX-License-Identifier: SUL-1.0

/**
 * The two pieces of the pipeline-start preflight that hooks reach: the plugin-manifest
 * version resolver and the bootstrap scratch lifecycle. They live in lib so a hook imports
 * them without reaching into scripts/ (candidate 33 layer order); scripts/pipeline-start-preflight.mjs
 * imports and re-exports the same names.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sweepHumanGuardOverrideRequestsAll } from "./human-guard-override.mjs";
import { resolveModelRoleHostSessionIdentity } from "./model-role-host-identity.mjs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { parseYaml } from "./yaml-lite.mjs";
import {
  bindScratchDescriptor,
  resolveRunnerHostPid,
  retireOrphanScratchDescriptors,
} from "./session-cleanup-recovery.mjs";

/**
 * The ONE place this file resolves "what version is this loaded plugin
 * distribution" -- reads the plugin's own manifest file directly
 * (`.claude-plugin/plugin.json` for Claude, `plugin.json` for Antigravity,
 * and `.codex-plugin/plugin.json` for Codex).
 * `observePipelineStartPreflight` uses this for its own `version` field below;
 * `antigravity-start-hint.mjs` imports it directly for the SAME resolution
 * rather than re-deriving a second one (NVA-ARMEDPROOF-1) -- a lock's
 * recorded version must trace to this exact function, or a drift between two
 * independently-written manifest readers could silently un-bind the proof
 * from the build it is supposed to name.
 */
export function resolvePluginManifestVersion(pluginRoot, runner, read = readFileSync) {
  const manifestRelativePath = runner === "claude"
    ? ".claude-plugin/plugin.json"
    : runner === "antigravity"
      ? "plugin.json"
      : ".codex-plugin/plugin.json";
  try {
    const manifest = JSON.parse(read(resolve(pluginRoot, manifestRelativePath), "utf8"));
    return typeof manifest?.version === "string" && manifest.version.trim() !== "" ? manifest.version : null;
  } catch {
    return null;
  }
}
export const SCRATCH_LIFECYCLE_SCHEMA = "pipeline.bootstrap-scratch-lifecycle.v1";

/**
 * The scratch-descriptor lifecycle's two BOOTSTRAP events, in the order the backlog item
 * (2026-08-08-the-scratch-cleanup-mechanism-exists-but-no-event-calls-it.md) requires after
 * the PO's correction: sweep the PREVIOUS session's orphans first, then bind this session's
 * own directory. Neither event is the close — a close is the least reliable moment to
 * schedule cleanup, because the sessions whose scratch directories most need collecting are
 * exactly the ones that ended abruptly and never reached one. Correctness therefore comes
 * from the sweep alone, and `releaseScratchDescriptor` stays a fast path nothing depends on.
 *
 * The sweep is descriptor-bound, never a wholesale clear: `retireOrphanScratchDescriptors`
 * removes only the exact directory a verified-dead session's own descriptor claims, re-reading
 * and re-validating each descriptor immediately before deleting. A bootstrap runs against a
 * tree whose other contents it did not create, so that binding matters more here, not less.
 *
 * FAIL-OPEN, ALWAYS. This is housekeeping attached to the bootstrap, never a gate on it: any
 * fault is recorded as a typed code and the bootstrap continues. Faults carry the library's
 * own `WT-*` codes only — never a message or a path, which is what would leak a machine-local
 * directory layout into a bootstrap log.
 *
 * SESSION IDENTITY: binding needs a stable per-session id and the preflight has no session
 * identity of its own (it reads no hook stdin, where `session_id` is delivered). A caller
 * that knows its own id supplies it via `PIPELINE_SCRATCH_SESSION_ID`; otherwise the session's
 * own `CLAUDE_CODE_SESSION_ID`, which a Claude session's shell carries, is used (D54, E37 (a):
 * observed, not authenticated, the identity late binding already uses). Without either this
 * reports `unbound-no-session-identity` and performs the sweep only. Inventing an id per
 * invocation is deliberately NOT done — it would mint a fresh descriptor on every bootstrap
 * that no later sweep could ever match to a dead process, which is the unbounded growth this
 * whole mechanism exists to stop. The sweep keeps this session's own descriptor, and the bind
 * anchors it to the runner host rather than this one-shot process (`resolveRunnerHostPid`).
 *
 * NO PRE-EXISTING scratch/, NO SWEEP. Both `retireOrphanScratchDescriptors` and
 * `bindScratchDescriptor` resolve their scratch root via `physicalScratchRoot`, which
 * `mkdirSync`s `scratch/` unconditionally — including in a project where it never existed. A
 * consumer project's `.gitignore` predating onboarding does not ignore `scratch/`, so that
 * unconditional create dirties the tree on the very first bootstrap and can trip
 * `security-scan.mjs`'s dirty-tree refusal. Nothing can be bound to sweep if `scratch/` never
 * existed, so checking existence FIRST and skipping the whole lifecycle when it is absent loses
 * nothing: it only reaches (2) whether `rootDir` itself resolves at all, which the existing
 * fail-open path below still handles unchanged.
 */
export function runBootstrapScratchLifecycle({
  rootDir = process.cwd(),
  env = process.env,
  deps = {},
} = {}) {
  if (existsSync(rootDir) && !existsSync(resolve(rootDir, "scratch"))) {
    return {
      schema: SCRATCH_LIFECYCLE_SCHEMA,
      sweep: null,
      binding: { status: "skipped-no-scratch-directory" },
      faults: [],
    };
  }
  const faults = [];
  const faultCode = (error) => String(error?.code ?? "unknown");
  const sessionId = [env.PIPELINE_SCRATCH_SESSION_ID, env.CLAUDE_CODE_SESSION_ID]
    .find((value) => typeof value === "string" && value !== "") ?? null;
  let sweep = null;
  try {
    const retired = retireOrphanScratchDescriptors({ rootDir, deps, currentSessionId: sessionId });
    sweep = { retiredCount: retired.retiredCount, retainedCount: retired.retained.length };
  } catch (error) {
    faults.push(`sweep:${faultCode(error)}`);
  }
  let binding = { status: "unbound-no-session-identity" };
  if (sessionId !== null) {
    try {
      const bound = bindScratchDescriptor({ rootDir, sessionId, deps: { pidFn: () => resolveRunnerHostPid(), ...deps } });
      binding = { status: bound.status, scratchRelativePath: bound.scratchRelativePath };
    } catch (error) {
      binding = { status: "unavailable" };
      faults.push(`bind:${faultCode(error)}`);
    }
  }
  return { schema: SCRATCH_LIFECYCLE_SCHEMA, sweep, binding, faults };
}

export const PREFLIGHT_ROLE_SCOPE_SCHEMA = "pipeline.preflight-role-scope.v1";

const carriesExecutableAction = (action) => action !== null && typeof action === "object"
  && (typeof action.executable === "string" || (Array.isArray(action.argv) && action.argv.length > 0));

/** A copy of `entries` with every non-null `repairAction` set to null, and whether any was set. */
function withoutRepairActions(entries) {
  if (!Array.isArray(entries)) return { entries, removed: false };
  let removed = false;
  const next = entries.map((entry) => {
    if (entry === null || typeof entry !== "object" || entry.repairAction === null || entry.repairAction === undefined) return entry;
    removed = true;
    return { ...entry, repairAction: null };
  });
  return { entries: next, removed };
}

/**
 * AC-245 / P1-1 (role-dependent preflight). For a Goldfish or Critic the envelope keeps the whole diagnosis
 * (`status`, reason codes, states, advisory text) but carries no executable Elephant/Coordinator action:
 * an action with an `executable` or a non-empty `argv` becomes null (a non-executable advisory stays),
 * `installedPluginAttestation.setupAction`/`terminalTemplate` are dropped, `prePushHook.installCommand` and the
 * `repairAction` strings of the hook reports become null. `roleScope` names what was withheld and routes
 * admitted test commands to the declared execution boundary from the first call. Pure: it builds new objects
 * and never mutates the envelope it is given.
 */
export function scopePreflightToRole(envelope, { role }) {
  const withheld = new Set();
  const scoped = { ...envelope };
  if (carriesExecutableAction(scoped.nextAction)) {
    scoped.nextAction = null;
    withheld.add("nextAction");
  }
  if (scoped.installedPluginAttestation !== null && typeof scoped.installedPluginAttestation === "object") {
    const { setupAction, terminalTemplate, ...rest } = scoped.installedPluginAttestation;
    if (setupAction !== undefined) withheld.add("installedPluginAttestation.setupAction");
    if (terminalTemplate !== undefined) withheld.add("installedPluginAttestation.terminalTemplate");
    if (setupAction !== undefined || terminalTemplate !== undefined) scoped.installedPluginAttestation = rest;
  }
  const prePush = scoped.prePushHook;
  if (prePush !== null && typeof prePush === "object" && prePush.installCommand !== null && prePush.installCommand !== undefined) {
    scoped.prePushHook = { ...prePush, installCommand: null };
    withheld.add("prePushHook.installCommand");
  }
  const orientation = scoped.architectureOrientation;
  if (orientation !== null && typeof orientation === "object" && carriesExecutableAction(orientation.nextAction)) {
    scoped.architectureOrientation = { ...orientation, nextAction: null };
    withheld.add("architectureOrientation.nextAction");
  }
  // C72 W2-RT1 (C29): a child has no authority to act on an orientation block that is unavailable or names an unresolved continuity source; printing it cost every child
  // tokens and read as a problem of its own. The status stays, the detail is withheld (a recorded or adopting orientation is kept whole).
  const current = scoped.architectureOrientation;
  if (current !== null && typeof current === "object" && (current.status === "unavailable" || current.status === "blocked" || JSON.stringify(current).includes("ARCH-CONTINUITY-SOURCE-UNRESOLVED"))) {
    scoped.architectureOrientation = { status: current.status, withheldForRole: role };
    withheld.add("architectureOrientation");
  }
  if (scoped.cloneProvisioning !== null && typeof scoped.cloneProvisioning === "object") {
    const checks = withoutRepairActions(scoped.cloneProvisioning.checks);
    if (checks.removed) {
      scoped.cloneProvisioning = { ...scoped.cloneProvisioning, checks: checks.entries };
      withheld.add("cloneProvisioning.repairAction");
    }
  }
  if (scoped.mandatoryHookReadiness !== null && typeof scoped.mandatoryHookReadiness === "object") {
    for (const key of ["required", "nonGating"]) {
      const list = withoutRepairActions(scoped.mandatoryHookReadiness[key]);
      if (list.removed) {
        scoped.mandatoryHookReadiness = { ...scoped.mandatoryHookReadiness, [key]: list.entries };
        withheld.add("mandatoryHookReadiness.repairAction");
      }
    }
  }
  if (Array.isArray(scoped.staleHookSnapshots) && scoped.staleHookSnapshots.some((entry) => entry?.refreshCommand !== undefined)) {
    scoped.staleHookSnapshots = scoped.staleHookSnapshots.map(({ refreshCommand, ...rest }) => rest);
    withheld.add("staleHookSnapshots.refreshCommand");
  }
  const executionBoundary = scoped.executionBoundary;
  scoped.roleScope = {
    schema: PREFLIGHT_ROLE_SCOPE_SCHEMA,
    role,
    coordinatorActionsWithheld: [...withheld].sort(),
    testCommands: {
      executionBoundary,
      route: executionBoundary === "default" ? "default" : "host-boundary-from-first-call",
    },
  };
  return scoped;
}

export const MODEL_ROLE_BOOTSTRAP_UNAVAILABLE_CODE = "MODEL-ROLE-BOOTSTRAP-UNAVAILABLE";

/** The statuses the readback field carries as their own (Ruling 84 F4). A pending human confirmation or a
 * pending admission is not an outage, so it is reported as itself; everything else folds to `unavailable`. */
const MODEL_ROLE_BOOTSTRAP_PASSTHROUGH_STATUSES = new Set(["ready", "confirmation-required", "admission-pending"]);

/** The readback field: only the bootstrap's own `status` and `code`, folded to a closed shape. */
export function modelRoleBootstrapField(value) {
  const code = typeof value?.code === "string" ? value.code : MODEL_ROLE_BOOTSTRAP_UNAVAILABLE_CODE;
  // C73 S5b: a pending human confirmation is not a refusal. It leads with its status, says who confirms and which command shows the one attended command, and keeps the machine code last.
  if (code === "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED" && value?.status === "confirmation-required") {
    return { notice: "Notice, no action needed: the human confirms the model mapping once per session in an attended terminal; this blocks nothing in a ready preflight and an agent cannot answer it. Run the command: it prints the one attended command, with this session's id, for the human to run",
      status: "pending-confirmation", informational: true, confirmedBy: "human",
      command: "node <plugin-root>/scripts/model-role-bootstrap.mjs --repo-root <project-root> --runner <codex|claude>", code };
  }
  // C73 G1 (CX23): a policy-required field leads with its notice ("Notice, no action needed"), so a worker reading the printed line meets that before the -REQUIRED code. The code is kept: consumers key on it.
  const policyRequired = code === "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED";
  return {
    ...(policyRequired ? { notice: "Notice, no action needed: expected where the model route is configured in pipeline.user.yaml and each dispatch names its model; it blocks nothing and needs no action unless a role has no route there" } : {}),
    status: MODEL_ROLE_BOOTSTRAP_PASSTHROUGH_STATUSES.has(value?.status) ? value.status : "unavailable",
    code,
    // W2: a policy-required refusal states how to fix it instead of leaving the session to guess.
    // C73 S5b: a repository without its first commit is not a missing git; the bootstrap's own sentence travels with the code.
    ...(code === "MODEL-ROLE-BOOTSTRAP-NO-COMMIT-YET" && typeof value?.notice === "string" ? { informational: true, notice: value.notice } : {}),
    ...(policyRequired
      ? { nextAction: "Set the model and effort for this role in pipeline.user.yaml (model routing), or run node scripts/model-role-bootstrap.mjs in the plugin root to see the policy it requires, then rerun the preflight.",
        // C72 W1-I (C13): an expected status where the route is configured in pipeline.user.yaml and the dispatch names its model: read it as information, not as a failure.
        informational: true }
      : {}),
  };
}

/** C72 W1-I (B3): a dispatched child (Goldfish, Critic) whose host identity cannot be bound is never ready: it stops and the coordinator acts. Any other role, code or status passes through unchanged. */
function refuseUnboundChild(attached, args) {
  const role = attached?.roleScope?.role;
  if ((role !== "goldfish" && role !== "critic") || attached.modelRoleBootstrap?.code !== "MODEL-ROLE-SESSION-IDENTITY-CONFLICT") return attached;
  // C72B-X1-A: a Codex native child's root session id and its own thread id differ by design. The readback may have been taken
  // without the role, so the child's own identity is resolved here with it: a bound child is not stopped.
  const bound = resolveModelRoleHostSessionIdentity({ runner: args?.runner, env: args?.env, role });
  if (bound.ok) {
    return { ...attached, childIdentity: { code: "MODEL-ROLE-SESSION-IDENTITY-CHILD-OBSERVED", parentRecorded: bound.parentSessionId !== undefined,
      notice: "this child's own thread id is its identity; the modelRoleBootstrap readback above was taken without the child role, and it does not stop this child" } };
  }
  // Presence only, never the ids themselves.
  const seen = (key) => (args?.env?.[key] === undefined ? "absent" : "present");
  return { ...attached, status: "child-identity-unbound",
    childIdentity: { code: "MODEL-ROLE-SESSION-IDENTITY-CONFLICT", nextAction: `This ${role} runs without a bound session identity (CODEX_SESSION_ID ${seen("CODEX_SESSION_ID")}, CODEX_THREAD_ID ${seen("CODEX_THREAD_ID")}): stop and do not write anything. A coordinator re-bootstrap cannot change a child's environment, so re-running the bootstrap or dispatching the same prepared slice again repairs nothing. The coordinator releases this slice (node <plugin-root>/scripts/slice-queue.mjs cancel <slice> --started --reason "<why>" --class wrong-premise) and prepares it again as <slice>-r2, which starts a new child with a fresh environment; if that child stops the same way, the coordinator reports this refusal to the PO. For the second identical identity stop of the same slice (the -r2 child, or any later one): stop repairing, because a new coordinator session does not help, there is no Goldfish exemption to ask for or grant, and dispatching again repairs nothing; report this refusal (code MODEL-ROLE-SESSION-IDENTITY-CONFLICT, the runner and the presence lines above) to the PO as a Pipeline defect report, then end cleanly.` } };
}

/**
 * Conditional thenable (Ruling 69): a plain bootstrap value attaches synchronously; a thenable makes the
 * return a Promise of the same envelope. A throw or a rejection becomes a present `unavailable` field --
 * never an absent one, and never a change of the envelope's own status.
 */
export function attachModelRoleBootstrap(envelope, runModelRoleBootstrapFn, args) {
  const attach = (value) => ({ ...envelope, modelRoleBootstrap: modelRoleBootstrapField(value) });
  let value;
  // The envelope's role travels with the call, so a bootstrap that resolves identity can bind a child (C72B-X1-A).
  const role = envelope?.roleScope?.role;
  try { value = runModelRoleBootstrapFn(role === undefined ? args : { ...args, role }); }
  catch { return attach(null); }
  if (value !== null && typeof value === "object" && typeof value.then === "function") {
    return value.then((settled) => refuseUnboundChild(attach(settled), args), () => attach(null));
  }
  return refuseUnboundChild(attach(value), args);
}

const MODEL_ENV_BY_RUNNER = Object.freeze({
  claude: ["CLAUDE_MODEL", "ANTHROPIC_MODEL"],
  codex: ["CODEX_MODEL"],
  antigravity: ["AGY_MODEL", "GEMINI_MODEL"],
});

const COORDINATOR_ALIAS_FAMILIES = [
  [/^opus$/iu, /opus/iu],
  [/^sonnet$/iu, /sonnet/iu],
  [/^haiku$/iu, /haiku/iu],
  [/^flash[-_]?lite$/iu, /flash[-_]?lite/iu],
  [/^flash$/iu, /flash/iu],
  [/^pro$/iu, /pro/iu],
];

function coordinatorModelsMatch(declared, observed) {
  if (declared.toLowerCase() === observed.toLowerCase()) return true;
  return COORDINATOR_ALIAS_FAMILIES.some(([alias, family]) =>
    (alias.test(declared) && family.test(observed)) || (alias.test(observed) && family.test(declared))
  );
}

/**
 * Pure fail-open observer for mismatch between declared coordinator model routing and observed
 * session model env vars. Never blocks preflight; returns null when unset, unreadable, or matched.
 */
export function observeCoordinatorModelDrift({ rootDir, runner, env = process.env } = {}) {
  if (typeof rootDir !== "string" || rootDir.trim() === "" || typeof runner !== "string" || runner.trim() === "") return null;
  const keys = ["PIPELINE_SESSION_MODEL", ...(MODEL_ENV_BY_RUNNER[runner] ?? [])];
  const observedModel = keys.map((k) => env?.[k]).find((v) => typeof v === "string" && v.trim() !== "")?.trim() ?? null;
  if (observedModel === null) return null;
  const readYamlObject = (relPath) => {
    try {
      const file = resolve(rootDir, relPath);
      if (!existsSync(file)) return null;
      const parsed = parseYaml(readFileSync(file, "utf8"));
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };
  let declaredModel = null;
  let source = null;
  const userCfg = readYamlObject("pipeline.user.yaml");
  const fromUser = userCfg?.routing?.duties?.coordinator?.[runner]?.selector?.value
    ?? userCfg?.routing?.duties?.elephant?.[runner]?.selector?.value
    ?? userCfg?.modelRouting?.coordinator?.model;
  if (typeof fromUser === "string" && fromUser.trim() !== "") {
    declaredModel = fromUser.trim();
    source = "pipeline.user.yaml";
  } else {
    const manifestCfg = readYamlObject(".claude/pipeline.yaml");
    const fromManifest = manifestCfg?.modelRouting?.coordinator?.model;
    if (typeof fromManifest === "string" && fromManifest.trim() !== "") {
      declaredModel = fromManifest.trim();
      source = ".claude/pipeline.yaml";
    }
  }
  if (declaredModel === null || coordinatorModelsMatch(declaredModel, observedModel)) return null;
  return {
    status: "drift",
    runner,
    declaredModel,
    observedModel,
    source,
    message: `Notice: declared coordinator model (${declaredModel}, from ${source}) differs from observed session model (${observedModel}); host runtime does not enforce coordinator model routing automatically.`,
  };
}

export const HGO_REQUEST_SWEEP_SCHEMA = "pipeline.bootstrap-hgo-request-sweep.v1";
export const HGO_BOOTSTRAP_SWEEP_THRESHOLD = 256;

/**
 * Fail-open bootstrap housekeeping for expired human-guard-override requests.
 * Skips immediately with null when the store is absent or holds fewer than `threshold` files
 * (zero overhead and zero envelope growth on ordinary repositories). When `>= threshold`,
 * sweeps expired/consumed unreferenced requests via `sweepHumanGuardOverrideRequestsAll`.
 */
export function runBootstrapHgoRequestSweep({
  rootDir = process.cwd(),
  threshold = HGO_BOOTSTRAP_SWEEP_THRESHOLD,
  deps = {},
} = {}) {
  let commonDir = typeof deps.commonDir === "string" && deps.commonDir !== "" ? deps.commonDir : null;
  if (commonDir === null) {
    try { commonDir = (deps.discoverRepositoryFn ?? discoverRepository)(rootDir)?.commonDir ?? null; }
    catch { return null; }
  }
  if (!commonDir) return null;
  const requestsDir = join(commonDir, "agent-pipeline", "human-guard-overrides", "requests");
  let count = 0;
  try {
    if (!existsSync(requestsDir)) return null;
    count = readdirSync(requestsDir).length;
  } catch { return null; }
  if (count < threshold) return null;
  try {
    const result = (deps.sweepAllFn ?? sweepHumanGuardOverrideRequestsAll)({ rootDir });
    return {
      schema: HGO_REQUEST_SWEEP_SCHEMA,
      status: result.status,
      removed: result.removed,
      retained: result.retained,
      remainingEligible: result.remainingEligible,
      faults: [],
    };
  } catch (error) {
    return {
      schema: HGO_REQUEST_SWEEP_SCHEMA,
      status: "unavailable",
      removed: 0,
      retained: count,
      remainingEligible: null,
      faults: [String(error?.code ?? "unknown")],
    };
  }
}

/**
 * Fail-open reader for active feature summary in bootstrap facts; returns null when no feature is open or state is unreadable.
 */
export function readActiveFeatureBootstrapSummary(root, read = readFileSync, handoverPresent = false) {
  for (const rel of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
    try {
      const raw = read(resolve(root, ...rel.split("/")));
      const state = JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8"));
      const id = state?.activeFeature?.id;
      if (typeof id === "string" && id.trim() !== "") {
        const featureId = id.trim();
        const phase = typeof state.activeFeature?.phase === "string" && state.activeFeature.phase.trim() !== ""
          ? state.activeFeature.phase.trim()
          : null;
        const planApproved = state?.planApproved === true;
        return {
          activeFeature: { id: featureId, phase, planApproved },
          ...(handoverPresent ? { activeFeatureNotice: `Pipeline State's activeFeature ("${featureId}") takes precedence over any older docs/state.md handover summary.` } : {}),
        };
      }
      return null;
    } catch { /* fail-open, try fallback */ }
  }
  return null;
}
