// SPDX-License-Identifier: SUL-1.0
// Guard module "dispatch-briefing-support-1" (layer 0), split out of dispatch-briefing.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { closeSync, constants as fsConstants, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const directInvocation = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(new URL("./dispatch-briefing.mjs", import.meta.url));

export const cliArguments = process.argv.slice(2);

export const cliHelp = directInvocation && cliArguments.some(argument => argument === "--help" || argument === "-h");

export const USAGE = `Usage:
  node <plugin-root>/scripts/dispatch-briefing.mjs --help | -h
   node <plugin-root>/scripts/dispatch-briefing.mjs binding --dispatch-id <id> --item <slug> --agent-type <type> --model-id <model> --check <test-path> [--path <path>]... [--maintenance] [--parallel-correction] [--full-output]
  node <plugin-root>/scripts/dispatch-briefing.mjs build --package <package.json> [--out scratch/<briefing>.md] [--root <directory>] [--full-output]
  node <plugin-root>/scripts/dispatch-briefing.mjs probe --package <package.json> [--root <directory>] [--full-output]

Package fields (JSON object, pipeline.dispatch-briefing-package.v1):
  required strings: id, item, agentType, modelId, check, title, ac, goal
  required lists of strings: paths, context, targeted
  optional strings: schema, modelWhy, broader, spec, criterion, budgetRationale, reconNote, runner, effortEscalation, module, modulePlan, pinUpdateRule
  optional lists of strings: newFiles, forbidden, stops, facts
  optional: estimatedToolCalls (positive integer), visualCheck ({ question, evidencePath }), parallelCorrection (boolean), checkTimeoutSeconds (integer 1 to 3600; the bound of each captured check, default 600)
  optional pair, together or not at all (ADR-0124): generatedPaths (1 to 16 repository-relative files or directory prefixes ending in "/", never in the write scope or a protected path) and buildLast ({ "goldfish": <argv string> } run by the Goldfish as its last step, or { "command": <argv string> } run by the coordinator after integration)

probe runs every dispatch-time check of that package in dry-run (package fields, binding refusals, plan approval, registry lock),
  writes no file, takes no lock, reserves no slice, and prints ALL failures at once as JSON, each with its repair; exit 0 when ready, 2 otherwise.

binding prints a native dispatch binding and briefing skeleton as JSON; it writes no file of the project (one write: a session-authority registry lock whose owner process is provably gone is retired, retained aside, and named in the warnings).
  Required: --dispatch-id, --item, --agent-type, --model-id, --check.
  Types: goldfish-implementor, goldfish-mechanic, goldfish-deep.
  Optional: --root, repeated --path, --spec, --criterion, --recon-note.
  --runner claude|codex|antigravity defaults to claude; the selected model must match its role route (antigravity: a native alias flash_lite|flash|pro).
  --effort-escalation MP-05|MP-07 admits an agent definition effort ABOVE its Claude route effort (otherwise a contradiction is refused).
  --check is included in the write scope. Paths are repository-relative.
  --check command:<id> (D195) names a command the project calibration registers under verifyImpact (baseline or an area) instead of a
    .test file; the calibration becomes a dependency of the check and is not writable by the dispatch.
  --check document:<owned path> (G20-65) names one document a documentation-only module owns (every owned path a document); the host finalize
    verifies that the delivery changed it as a non-empty committed file. A code module keeps a test it owns or command:<id>.
  --criterion selects a consumer Spec criterion (AC-<n> or AC-E<epic>-<story>-<nn>).
  --maintenance (ADR-0097, no value, never with --criterion) binds a check that was red before the feature and that no Spec criterion
    covers. --check is a .test file, command:<id> or verify:configured (the calibration's verify command); the write scope holds only
    test- or tooling-shaped paths. First: maintenance-red-check.mjs observe --root <repo> --check <the same spelling> on the clean HEAD.
    The proof that it was red before the feature is a red Verify receipt at or before the plan approval, else the PO's acknowledgement
    (pipeline-state.mjs approve-maintenance-red-check --by <label>). This generator only reads both; it runs no check.

build reads one closed pipeline.dispatch-briefing-package.v1 JSON object.
  Required strings: id, item, agentType, modelId, check, title, ac, goal.
  Required non-empty string arrays: paths (optional when module is given), context, targeted.
  Optional strings: schema, modelWhy, broader, spec, criterion, budgetRationale, reconNote, runner, effortEscalation (MP-05|MP-07, as the flag), pinUpdateRule (one sentence: which pinned assertion of a write-scope file may be restated in place, and why; printed in the briefing's permission section).
  module + modulePlan (both or neither): the module id and the repository-relative PRD with the approved architecture design; the write scope is
    derived from the module cut (listed as the exact files the module owns today), a path of another module is refused (DBG-MODULE-SCOPE-CROSSES).
  Optional string arrays: newFiles (files the dispatch creates: exempt from the must-exist check AND added to the write scope), forbidden, stops, facts (coordinator facts rendered in section 1); optional positive integer: estimatedToolCalls; optional integer 1 to 3600: checkTimeoutSeconds (the --timeout the briefing prints in the bounded capture form of each check; absent: the CLI default of 600 s).
  generatedPaths + buildLast (both or neither; ADR-0124): declared generated output (files or directory prefixes ending in "/") is not a dirty baseline at dispatch start and is never staged by the host commit; buildLast names the one build-last step that regenerates it ({ "goldfish": <argv string> }: the Goldfish runs it last and names its result; { "command": <argv string> }: the coordinator runs it after integration).
  Package defects (unknown keys, schema, fields, missing paths) are reported together in one answer; the binding-stage checks run once the package is valid.
  Unknown keys are refused. --package is repository-relative. Only --out writes,
  to a repository-relative scratch/*.md file; without --out the text is returned as JSON.

Help must be the only argument and needs no project setup or model store.
Binding/build still validate their project, criterion, model and scope inputs.
Generation does not authorize a dispatch or attest native execution.
`;

// Help is available before loading builders whose dependency initialization can
// resolve account paths. Ordinary imports and binding/build retain their owners.
export const {
  DOCUMENT_CHECK_FILE,
  DOCUMENT_CHECK_PREFIX,
  NATIVE_GOLDFISH_HOST_DIRECTIVE,
  NATIVE_GOLDFISH_ITEM_BRIEFING_SCHEMA,
  generatedPathCovers,
  isGeneratedPathList,
  parseNativeGoldfishBriefing,
  validateItemDeliveryBriefing,
} = cliHelp ? {} : await import("../lib/native-goldfish-host-return.mjs");

export const { acceptedFamilyForms, modelBelongsToFamily, parseAgentFrontmatter, resolveAgentModel } = cliHelp ? {} : await import("../lib/agent-model-registry.mjs");

export const { ANTIGRAVITY_NATIVE_MODELS, antigravityNativeTierForTaskRoute, evaluateDispatchModel } = cliHelp ? {} : await import("../lib/dispatch-model-enforcement.mjs");

const { functionalTaskRoutesForRunner, projectFunctionalTaskRoutes } = cliHelp ? {} : await import("../lib/model-role-route-source.mjs");

export const {
  BRIEFING_BUILD_SCHEMA,
  BriefingPackageRefusal,
  PACKAGE_SKELETON_SOURCES,
  RECON_NOTE_PREFIXES,
  assertPackagePathsExist,
  budgetDecision,
  buildBriefingPackageSkeleton,
  collectBriefingPackageProblems,
  estimateFloor,
  isReconNotePath,
  packageAdvisories,
  renderGoldfishBriefing,
  resolveBriefingCalibration,
  resolveBriefingLineBound,
  skeletonToolBudget,
  validateBriefingPackage,
} = cliHelp ? {} : await import("../lib/dispatch-briefing-build.mjs");

export const { CRITERION_ID_SOURCE, isCriterionId, parseAcceptedCriticCriterion } = cliHelp ? {} : await import("../lib/critic-accepted-contract.mjs");

export const { dispatchBudgetLineForRole, parseDispatchSlice } = cliHelp ? {} : await import("../lib/dispatch-policy.mjs");

export const { snapshotPhysicalPluginRoot } = cliHelp ? {} : await import("../lib/public-core-observation.mjs");

export const { protectedBaselineRuleFor, resolveProtectedBaseline } = cliHelp ? {} : await import("../lib/protected-baseline.mjs");

export const { resolveProjectAuthorityPaths, resolveAuthorityArtifactPath } = cliHelp ? {} : await import("../lib/project-authority.mjs");

export const { readConsumerVerifyConfiguration } = cliHelp ? {} : await import("../lib/consumer-verify.mjs");

export const { isDirectoryScopeRefinement, observeGovernedItemIntegrationReadiness, resolveGovernedItemQueue, staleApprovalRepair } = cliHelp ? {} : await import("../lib/native-goldfish-host-state.mjs");

export const { observeCurrentPlanApprovalForCalibration } = cliHelp ? {} : await import("./pipeline-state.mjs");

// D76 / K93: "running dispatch" has one reading, shared with guard-dispatch (open record, owner not provably gone, its write scope).
const { resolveGitCommonDir } = cliHelp ? {} : await import("../lib/po-key-directory.mjs");

const { readRunningDispatches, settledIntegratedDispatchIds } = cliHelp ? {} : await import("../lib/dispatch-record-liveness.mjs");

export const { CANCEL_CLASS_HELP, CANCEL_CLASSES, scopesOverlap } = cliHelp ? {} : await import("../lib/slice-queue.mjs");

export const { observeContinuityAuthorityDrift, observePipelineStartPreflight } = cliHelp ? {} : await import("./pipeline-start-preflight.mjs");

export const { continuityAuthorityDriftRefusalText, continuityAuthorityDriftSources } = cliHelp ? {} : await import("../lib/continuity-authority-drift.mjs");

const sessionAuthorityRegistry = cliHelp ? {} : await import("../lib/session-authority-registry.mjs");

const { inspectSignedDescriptorCustodyRepository } = cliHelp ? {} : await import("../lib/worktree-lifecycle.mjs");

export const { deliversModuleSlice, moduleDispatchScope, readPrdModules } = cliHelp ? {} : await import("../lib/module-dispatch-scope.mjs");
export const { proposeSlicesFromModules } = cliHelp ? {} : await import("../lib/module-slice-proposal.mjs");

export const { validateParallelCorrectionScope } = cliHelp ? {} : await import("../lib/correction-module-scope.mjs");

export const { evaluateCorrectionWavePolicy } = cliHelp ? {} : await import("../lib/correction-wave-policy.mjs");

export const { loadMapBundle } = cliHelp ? {} : await import("./module-inventory.mjs");

export const { inspectSpecJourneys } = cliHelp ? {} : await import("../lib/spec-journey-coverage.mjs");

export const { owningModules } = cliHelp ? {} : await import("./architecture-boundary-check.mjs");

export const {
  CONFIGURED_VERIFY_CHECK,
  MAINTENANCE_BINDING_SCHEMA,
  describeMaintenanceCheck,
  maintenanceAcknowledgementRepair,
  maintenanceCheckSpelling,
  maintenanceRedProof,
  maintenanceScopeRefusal,
  parseMaintenanceCheckSpelling,
  planApprovalCommit,
  readMaintenanceRedObservation,
} = cliHelp ? {} : await import("../lib/maintenance-delivery.mjs");

const { sha256CanonicalJson } = cliHelp ? {} : await import("../lib/plan-spec-state-v2.mjs");

const MAINTENANCE_RED_CHECK_SCRIPT = fileURLToPath(new URL("./maintenance-red-check.mjs", import.meta.url));

export const DISPATCH_BINDING_SCHEMA = "pipeline.dispatch-briefing.binding.v1";

export const DISPATCH_REFUSAL_SCHEMA = "pipeline.dispatch-briefing.refusal.v1";

export const BLOCK_OPEN = "<!-- pipeline-native-goldfish-host-commit:v3";

export const BLOCK_CLOSE = "-->";

export const AGENT_TYPES = Object.freeze(["goldfish-implementor", "goldfish-mechanic", "goldfish-deep"]);

const ACCEPTED_CRITERION_STATUSES = Object.freeze(["explicit-actual-independent-pass", "no-explicit-criterion"]);

const SINGLE_FLAGS = Object.freeze({
  "--root": "root", "--dispatch-id": "dispatchId", "--item": "item", "--agent-type": "agentType",
  "--model-id": "modelId", "--check": "check", "--spec": "spec", "--criterion": "criterion", "--recon-note": "reconNote",
  "--runner": "runner", "--effort-escalation": "effortEscalation",
});

// K142 (Greenfield finding G1): the runners a binding can be generated for. `claude` is the default and every Claude
// behaviour is unchanged; `codex` checks the model id against the model the Codex route yields for the role, read from
// the V3 runner-profile registry that `model-role-dispatch-select.mjs --runner codex` also reads (this generator never
// calls that selector itself: with the model family active it prepares an invocation, and the generator is read-only).
// A18-M1B: `antigravity` checks the model id against the native alias the V3 registry projects for the role (flash_lite, flash, pro;
// the one list is ANTIGRAVITY_NATIVE_MODELS of lib/dispatch-model-enforcement.mjs). The generated briefing is delivered as the packet
// Prompt of the prepare request; the Prepare guard does not yet require it.
export const RUNNERS = Object.freeze(["claude", "codex", "antigravity"]);

export const DUTY_ROUTE_OF_AGENT = Object.freeze({
  "goldfish-implementor": "duty.implement", "goldfish-mechanic": "duty.mechanic", "goldfish-deep": "duty.deep",
});

// The environment keys through which `resolveActiveRunner` (pipeline-start-preflight.mjs) learns the runner of a process.
const RUNNER_SIGNAL_KEYS = Object.freeze(["CLAUDECODE", "ANTIGRAVITY_AGENT", "AI_AGENT"]);

const REPEATED_FLAGS = Object.freeze({ "--path": "paths" });

// ADR-0097 / ADR-0114: flags without a value (`--maintenance` binds a pre-existing red check; `--parallel-correction` checks module-disjoint correction ownership).
const BOOLEAN_FLAGS = Object.freeze({ "--maintenance": "maintenance", "--parallel-correction": "parallelCorrection" });

const REQUIRED_FLAGS = Object.freeze(["--dispatch-id", "--item", "--agent-type", "--model-id", "--check"]);

const READ_ONLY_GIT = new Set(["rev-parse", "status"]);

export const OID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;

export const SHA = /^[a-f0-9]{64}$/u;

export const ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export const MAX_CRITERION_BYTES = 4096;

// D195: the additive check spelling `command:<id>`; <id> is a command id registered in the project calibration (consumer-verify VERIFY_ID).
export const COMMAND_CHECK_PREFIX = "command:";

export const VERIFY_COMMAND_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export const CRITERION_ID_FORMS = "AC-<n> or AC-E<epic>-<story>-<nn>";

// The bold bullet item (`- **<id>:** text`, marker `-`, `+` or `*`, at column 0) and the indented lines that continue it;
// both mirror the host parser's `markdown-acceptance-bullet-item.v1` rendering exactly.
const BOLD_BULLET = new RegExp(`^[-+*] \\*\\*(${CRITERION_ID_SOURCE}):\\*\\* (\\S.*)$`, "u");

const BULLET_CONTINUATION = /^(?: {2,}|\t)\S/u;

export const CRITERION_SHAPES = "a Markdown table row whose first cell is exactly the id (criterion = the second cell), "
  + "a bold bullet item `- **<id>:** text` with its indented sub-bullets or wrapped lines (criterion = the text after `:** ` through the last indented line), "
  + "a list item or paragraph beginning `AC-<n>:`, `**AC-<n>**` or `AC-<n> —` (criterion = the rest of that line or list item), "
  + "or a heading that is exactly the id (criterion = the following paragraph)";

export const DEFAULT_AGENTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "agents");

/** A typed, caller-visible refusal; the code is always a DBG-* identifier. */
export class BriefingRefusal extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BriefingRefusal";
    this.code = code;
  }
}

export const refuse = (code, message) => { throw new BriefingRefusal(code, message); };

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Mirrors the host parser's path rule (that function is module-private there). */
export function validRepoPath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 240
    && !/[\\\0\r\n]/u.test(value) && !value.startsWith("/") && !/^[A-Za-z]:/u.test(value)
    && value.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part !== ".git");
}

// The native host admits at most 64 exact paths in a binding (lib/native-goldfish-host-return.mjs parseNativeGoldfishBriefing).
export const MAX_ALLOWED_PATHS = 64;

/**
 * The regular files below `path` (repository-relative, posix) when it is an existing directory inside `root`, sorted; null when the path
 * is not an existing directory (a file, or a file the dispatch will create). Links are never followed and never listed; `.git` is skipped;
 * a name that would not be a valid exact path is skipped, so the result can always be bound.
 */
export function listDirectoryFiles(root, path, limit = MAX_ALLOWED_PATHS) {
  const start = resolve(root, path);
  const within = relative(root, start);
  if (within.startsWith("..") || within === "") return null;
  let info;
  try { info = lstatSync(start); } catch { return null; }
  if (info.isSymbolicLink() || !info.isDirectory()) return null;
  const files = [];
  const walk = (directory, prefix) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const next = `${prefix}/${entry.name}`;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { if (files.length <= limit) walk(resolve(directory, entry.name), next); continue; }
      if (entry.isFile() && validRepoPath(next)) files.push(next);
    }
  };
  walk(start, path.replace(/\/+$/u, ""));
  return files.sort();
}

/** The Codex task route of a duty (read-only registry projection), or null when the registry yields none. */
// C23 (draft ADR "a project's pipeline.user.yaml owns its routing"): the four default route readers below read the PROJECT's own
// routing for `root` (the registry, with a warning on stderr, only when its pipeline.user.yaml is absent or invalid).
export function defaultCodexRoute(taskRoute, root) {
  try {
    const scoped = functionalTaskRoutesForRunner(projectFunctionalTaskRoutes(root), "codex");
    return scoped.ok ? scoped.taskRoutes.find((entry) => entry.taskRoute === taskRoute) ?? null : null;
  } catch { return null; }
}

/** The Antigravity native model alias of a duty (read-only projection of the project's routing), or null when it yields none. */
export function defaultAntigravityRoute(taskRoute, root) {
  try { return antigravityNativeTierForTaskRoute(taskRoute, projectFunctionalTaskRoutes(root)); } catch { return null; }
}

/** The concrete model id the project's routing names for an Antigravity duty, or null. The briefing states it because the alias alone names no model (MP-05). */
export function defaultAntigravityRouteModel(taskRoute, root) {
  try {
    const scoped = functionalTaskRoutesForRunner(projectFunctionalTaskRoutes(root), "antigravity");
    const value = scoped.ok ? scoped.taskRoutes.find((entry) => entry.taskRoute === taskRoute)?.selector?.value : null;
    return typeof value === "string" ? value : null;
  } catch { return null; }
}

/** The effort the registry entry of an Antigravity duty names (C72 W5-B: the one reader of that field; the model id's last segment is no source), or null when the entry names none. */
export function defaultAntigravityRouteEffort(taskRoute, root) {
  try {
    const scoped = functionalTaskRoutesForRunner(projectFunctionalTaskRoutes(root), "antigravity");
    const value = scoped.ok ? scoped.taskRoutes.find((entry) => entry.taskRoute === taskRoute)?.effort : null;
    return typeof value === "string" && value !== "" ? value : null;
  } catch { return null; }
}

/** The Claude task route of a duty (read-only projection of the project's routing), or null when it yields none. */
export function defaultClaudeRoute(taskRoute, root) {
  try {
    const scoped = functionalTaskRoutesForRunner(projectFunctionalTaskRoutes(root), "claude");
    return scoped.ok ? scoped.taskRoutes.find((entry) => entry.taskRoute === taskRoute) ?? null : null;
  } catch { return null; }
}

export const EFFORT_RANK = Object.freeze({ low: 1, medium: 2, high: 3, xhigh: 4, max: 5 });

/** A model id of another provider's family: on the Claude runner that is a wrong runner, never a configuration choice (C23). */
export const OTHER_PROVIDER_MODEL = /^(?:gpt|chatgpt|codex|gemini|o[0-9])/iu;

export const EFFORT_ESCALATION_ACTS = Object.freeze(["MP-05", "MP-07"]);

/**
 * What the preflight observation receives. Claude: exactly `{ cwd }`, as before this change. Codex: the same call with an
 * environment whose runner signals say Codex (the preflight resolves its runner from the environment of the process, so a
 * Claude or Antigravity marker inherited from the calling shell would otherwise make it observe the wrong runner).
 */
export function preflightInputFor(runner, root) {
  if (runner !== "codex") return { cwd: root };
  const env = { ...process.env };
  for (const key of RUNNER_SIGNAL_KEYS) delete env[key];
  return { cwd: root, env };
}

/** Strict flag parse: unknown, repeated and valueless flags are refusals, never ignored. */
export function parseBindingArgv(argv) {
  if (!Array.isArray(argv) || argv[0] !== "binding") {
    refuse("DBG-SUBCOMMAND", `the subcommands are "binding", "build" and "probe"; got ${JSON.stringify(argv?.[0] ?? null)}`);
  }
  const values = { paths: [] };
  for (let index = 1; index < argv.length; index++) {
    const token = argv[index];
    if (typeof token !== "string" || !token.startsWith("--")) refuse("DBG-ARGUMENT-UNEXPECTED", `unexpected argument ${JSON.stringify(token)}; every input is a --flag`);
    const equals = token.indexOf("=");
    const flag = equals === -1 ? token : token.slice(0, equals);
    if (Object.hasOwn(BOOLEAN_FLAGS, flag)) {
      if (equals !== -1) refuse("DBG-FLAG-VALUE", `flag ${flag} takes no value`);
      if (Object.hasOwn(values, BOOLEAN_FLAGS[flag])) refuse("DBG-FLAG-REPEATED", `flag ${flag} may be given once`);
      values[BOOLEAN_FLAGS[flag]] = true;
      continue;
    }
    const single = Object.hasOwn(SINGLE_FLAGS, flag);
    if (!single && !Object.hasOwn(REPEATED_FLAGS, flag)) refuse("DBG-FLAG-UNKNOWN", `unknown flag ${flag}; binding takes ${[...Object.keys(SINGLE_FLAGS), ...Object.keys(REPEATED_FLAGS), ...Object.keys(BOOLEAN_FLAGS)].join(", ")}`);
    let value;
    if (equals !== -1) value = token.slice(equals + 1);
    else {
      value = argv[index + 1];
      if (typeof value !== "string" || value.startsWith("--")) refuse("DBG-FLAG-VALUE", `flag ${flag} needs a value`);
      index++;
    }
    if (value === "") refuse("DBG-FLAG-VALUE", `flag ${flag} needs a non-empty value`);
    if (single) {
      const key = SINGLE_FLAGS[flag];
      if (Object.hasOwn(values, key)) refuse("DBG-FLAG-REPEATED", `flag ${flag} may be given once`);
      values[key] = value;
    } else values.paths.push(value);
  }
  for (const flag of REQUIRED_FLAGS) {
    if (!Object.hasOwn(values, SINGLE_FLAGS[flag])) refuse("DBG-FLAG-MISSING", `required flag ${flag} is missing`);
  }
  return values;
}

export function defaultGit(root, args) {
  if (!READ_ONLY_GIT.has(args[0])) throw new Error(`refusing non-read-only git subcommand ${args[0]}`);
  return execFileSync("git", ["--no-optional-locks", "-C", root, ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000,
  });
}

/** The governed queue row of a slice id, or null outside an approved item course (read-only). */
export function defaultQueueRow(root, sliceId) {
  try {
    const governed = resolveGovernedItemQueue({ root });
    return governed.status === "required" ? governed.normalized.slices.find((row) => row.id === sliceId) ?? null : null;
  } catch { return null; }
}

// C30J-J2: the reservation rows `session-authority-repair inspect` already derives (read-only, nothing stored). Any failure throws and
// the reader then drops nothing, so an unjudgeable record is still announced.
function defaultSettledDispatchIds(root) {
  const out = execFileSync(process.execPath, [fileURLToPath(new URL("./session-authority-repair.mjs", import.meta.url)), "inspect", "--root", root], { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "ignore"] });
  return settledIntegratedDispatchIds(JSON.parse(out.trim().split("\n").filter(Boolean).pop()).reservations);
}

export const defaultRunningDispatches = (root, deps = {}) => readRunningDispatches(root, { queueRowFn: defaultQueueRow, parseBriefing: parseNativeGoldfishBriefing, settledIdsFn: deps.settledDispatchIds ?? defaultSettledDispatchIds });

export const STOP_FAILURE_SCHEMA = "pipeline.native-goldfish-host-stop-failure.v1";

// D180b: the diagnostic lives outside the inventoried native Goldfish namespace; the legacy directory is still read.
export const STOP_FAILURE_DIR = ["agent-pipeline", "run", "native-goldfish-host-diagnostics"];

export const STOP_FAILURE_LEGACY_DIR = ["agent-pipeline", "run", "native-goldfish-host-commit"];

const STOP_FAILURE_NAME = /^stop-failure-[A-Za-z0-9._-]+\.json$/u;

/**
 * E1 (Windows consumer, 2026-11-04): the persisted stop failure carries a stage and a reason (the reason of a commit exception sits in
 * its bounded detail), and the build warning dropped both. Control characters are removed and the text is bounded; the record was
 * scrubbed when it was written, this only keeps one warning line one line.
 */
export function stopFailureCauseText(entry) {
  const clean = (value) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/gu, " ").trim().slice(0, 160) : "");
  const reason = clean(entry?.reason) || clean(entry?.detail?.reason);
  const stage = clean(entry?.stage);
  // C23 (AC-108): the validator's bounded detail (a cut-off return names the position, a wrong field set names the keys), so a refused return no longer reads "no reason recorded".
  const detail = entry?.detail !== null && typeof entry?.detail === "object" ? entry.detail : {};
  const keys = (value) => (Array.isArray(value) ? value.filter((key) => typeof key === "string").slice(0, 5).map(clean).filter(Boolean).join(", ") : "");
  const condition = clean(detail.condition), message = clean(detail.errorMessage), missing = keys(detail.missingKeys), unexpected = keys(detail.unexpectedKeys);
  const parts = [stage ? `stage ${stage}` : null, reason ? `reason ${reason}` : null, condition ? `condition ${condition}` : null,
    missing ? `missing keys ${missing}` : null, unexpected ? `unexpected keys ${unexpected}` : null, message ? `message "${message}"` : null].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "no reason recorded";
}

/**
 * PF-61: the persisted stop-failure diagnostics of background Goldfish whose host commit failed at SubagentStop (read-only).
 * At most 20 regular, non-symlink files, each read bounded to 64 KiB; only objects of the stop-failure schema with string
 * dispatchId and code are kept. Any fault yields an empty list. Never deletes, moves or rewrites a file.
 */
export function defaultStopFailures(root) {
  try {
    const common = resolveGitCommonDir(root);
    if (typeof common !== "string") return [];
    const candidates = [];
    const seen = new Set();
    for (const parts of [STOP_FAILURE_DIR, STOP_FAILURE_LEGACY_DIR]) {
      try {
        const directory = resolve(common, ...parts);
        for (const name of readdirSync(directory).filter((entry) => STOP_FAILURE_NAME.test(entry)).sort()) {
          if (seen.has(name)) continue;
          seen.add(name);
          candidates.push({ name, dir: directory, rel: parts.join("/") });
        }
      } catch { /* an absent directory holds no diagnostic */ }
    }
    const kept = [];
    for (const { name, dir, rel } of candidates.slice(0, 20)) {
      try {
        const file = resolve(dir, name);
        const info = lstatSync(file);
        if (!info.isFile() || info.isSymbolicLink()) continue;
        const fd = openSync(file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
        let text;
        try {
          const buffer = Buffer.alloc(65536 + 1);
          const length = readSync(fd, buffer, 0, buffer.length, 0);
          if (length > 65536) continue;
          text = buffer.subarray(0, length).toString("utf8");
        } finally { closeSync(fd); }
        const value = JSON.parse(text);
        if (value && typeof value === "object" && value.schema === STOP_FAILURE_SCHEMA && typeof value.dispatchId === "string" && typeof value.code === "string") kept.push({ ...value, file: name, directory: rel });
      } catch { /* an unreadable entry is no diagnostic */ }
    }
    return kept;
  } catch { return []; }
}

/** Every slice row of the governed queue (read-only); an empty list outside an approved item course or when it cannot be read. */
export function defaultQueueRows(root) {
  try {
    const governed = resolveGovernedItemQueue({ root });
    return governed.status === "required" ? governed.normalized.slices : [];
  } catch { return []; }
}

/**
 * D196 (R1): slices of the governed item course that were started and have not finished. The queue stores no started state
 * (SLICE_STATES is ready|hold-po|blocked-external|deferred|cancelled); a started slice is a native pending state without a terminal
 * record (phase "active"), which is also what a budget checkpoint leaves (the reservation stays live). A fault yields none (warn only).
 * Read straight from the pending files: the full item delivery inspection verifies every historical member and took minutes on a
 * repository with a long dispatch history, which hung every build. Only a slice the governed queue still holds as ready counts:
 * an old dispatch whose pending state was never settled but whose slice was cancelled or never queued is no owner.
 */
export function defaultStartedOwners(root, queueRows = defaultQueueRows(root)) {
  try {
    const live = new Set(queueRows.filter((entry) => entry?.state === "ready").map((entry) => entry.id));
    const scopeOf = new Map(queueRows.filter((entry) => entry?.state === "ready" && Array.isArray(entry.writeScope) && entry.writeScope.length > 0).map((entry) => [entry.id, [...entry.writeScope]]));
    if (live.size === 0) return [];
    // A slice with a commit carrying its Dispatch trailer is delivered (one git call; the full integration read takes tens of seconds).
    const trailers = execFileSync("git", ["-C", root, "log", "--format=%(trailers:key=Dispatch,valueonly,separator=%x0a)"], { encoding: "utf8", maxBuffer: 1 << 26 });
    for (const line of trailers.split("\n")) { const id = /^(\S+) \(goldfish\)$/u.exec(line.trim())?.[1]; if (id) live.delete(id); }
    if (live.size === 0) return [];
    const commonDir = resolve(root, execFileSync("git", ["-C", root, "rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim());
    const dir = resolve(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
    if (!existsSync(dir)) return [];
    const names = readdirSync(dir);
    const started = [];
    for (const name of names.filter((row) => /^pending-(claude|codex)-[a-f0-9]{64}\.json$/u.test(row))) {
      try {
        const bytes = readFileSync(resolve(dir, name));
        if (names.includes(`authority-terminal-${createHash("sha256").update(bytes).digest("hex")}.json`)) continue;
        const value = JSON.parse(bytes.toString("utf8"));
        if (typeof value?.delivery?.itemId === "string" && live.has(value?.binding?.dispatchId)) started.push({ dispatchId: value.binding.dispatchId, itemId: value.delivery.itemId, ...(scopeOf.has(value.binding.dispatchId) ? { writeScope: scopeOf.get(value.binding.dispatchId) } : {}) });
      } catch { /* an unreadable pending file names no owner */ }
    }
    return started;
  } catch { return []; }
}

/**
 * K106: ids of the governed queue slices the lib treats as a completed delivery. The queue stores no delivered state
 * (SLICE_STATES is ready|hold-po|blocked-external|deferred|cancelled); readyAndLive derives status "done" from the
 * integrated ids this observation returns (native integration record or orchestrator commit evidence). A refused
 * observation, a fault or a repository without an item course yields no delivery (the safe direction: the duty stays).
 */
export function defaultIntegratedSliceIds(root) {
  try {
    const observed = observeGovernedItemIntegrationReadiness({ root });
    return observed.status === "observed" ? [...observed.integrated] : [];
  } catch { return []; }
}

/** K106: is any row of this item, other than the wrong-premise attempts themselves, an integrated (delivered) slice? Never throws. */
export function hasDeliveredSliceOfItem(rows, itemId, wrongPremiseIds, readIntegrated, root) {
  let ids;
  try { ids = readIntegrated(root); } catch { return false; }
  if (!Array.isArray(ids) && !(ids instanceof Set)) return false;
  const delivered = new Set(ids);
  return rows.some((entry) => entry?.delivery?.itemId === itemId && delivered.has(entry.id) && !wrongPremiseIds.includes(entry.id));
}

/** K12: the session-authority registry lock as a reader sees it (never taken), or null when it cannot be observed. */
export function defaultRegistryLock(root) {
  try { return sessionAuthorityRegistry.inspectSessionAuthorityLock({ repository: inspectSignedDescriptorCustodyRepository(root) }); } catch { return null; }
}

/**
 * C66 TL (toil T34): retires the registry lock of an owner that is provably gone, for a reader that must not wait on it. The dead-owner
 * test is the registry's own (judgeSessionAuthorityLockOwner, the one heal and every boundary entry use), applied to a fresh observation
 * inside the retirement, and the retirement is the registry's own (the lock moves aside with its retire.json, never deleted; a lock that
 * changed meanwhile is put back). Every other owner (live, unverifiable, another host, none recorded) is answered `kept` and not touched.
 * `retired` | `absent` | `kept`; null when the lock could not be read at all.
 */
export function defaultRetireRegistryLock(root) {
  try {
    const released = sessionAuthorityRegistry.releaseSessionAuthorityLock({ repository: inspectSignedDescriptorCustodyRepository(root),
      reason: "the dispatch briefing build found the owner process of this lock gone",
      judge: (value) => (sessionAuthorityRegistry.judgeSessionAuthorityLockOwner(value) === "dead" ? "dead" : "live") });
    if (released.status === "released") return { status: "retired", aside: released.aside, pid: released.pid };
    return { status: released.status === "absent" ? "absent" : "kept" };
  } catch (error) { return error?.code === "SDC-LOCK-HELD" ? { status: "kept" } : null; }
}

// The registry's own bound when it exports one (K12); a short fixed default otherwise, so this script never needs the
// registry module and the bound to be changed in the same commit.
export const REGISTRY_LOCK_WAIT_MS = Number.isSafeInteger(sessionAuthorityRegistry.SESSION_AUTHORITY_LOCK_WAIT_MS) ? sessionAuthorityRegistry.SESSION_AUTHORITY_LOCK_WAIT_MS : 1500;

export const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function defaultSpecPathFromState(root) {
  try {
    const paths = resolveProjectAuthorityPaths({ rootDir: root });
    if (paths.status !== "ready" || typeof paths.state !== "string") return null;
    const specPath = JSON.parse(readFileSync(resolve(root, paths.state), "utf8"))?.planSubmission?.specPath;
    return typeof specPath === "string" ? specPath : null;
  } catch { return null; }
}

/** The active feature id the host parses the criterion with (K-25), or null when the project state names none. */
function projectStateFromRoot(root) {
  try {
    const paths = resolveProjectAuthorityPaths({ rootDir: root });
    if (paths.status !== "ready" || typeof paths.state !== "string") return null;
    return JSON.parse(readFileSync(resolve(root, paths.state), "utf8"));
  } catch { return null; }
}

export function activeFeatureIdFromState(root) {
  const id = projectStateFromRoot(root)?.activeFeature?.id;
  return typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(id) ? id : null;
}

/**
 * ADR-0097: read-only. The red observation of the maintenance check at the candidate and the proof that it was red before the
 * feature, derived the way the host derives them. The generator never runs the check: maintenance-red-check.mjs observe does.
 */
export function maintenanceReadiness(root, check, candidate, deps, soft) {
  const spelling = maintenanceCheckSpelling(check);
  const state = (deps.projectState ?? projectStateFromRoot)(root);
  const featureId = state?.activeFeature?.id;
  if (typeof featureId !== "string" || featureId === "" || state?.planApproval === null || typeof state?.planApproval !== "object") {
    soft("DBG-MAINTENANCE-NO-APPROVAL", "a maintenance binding belongs to the active feature after its plan approval; the project State names no approved active feature");
    return;
  }
  const commonDir = (deps.gitCommonDir ?? resolveGitCommonDir)(root);
  const observation = commonDir === null ? null : readMaintenanceRedObservation({ commonDir, check, candidate });
  if (observation === null || observation.featureId !== featureId) {
    soft("DBG-MAINTENANCE-RED-UNOBSERVED", `no observation of ${describeMaintenanceCheck(check)} exists at the candidate ${candidate.commit.slice(0, 12)} for feature ${featureId}; repair: commit or restore the tracked changes, run node ${MAINTENANCE_RED_CHECK_SCRIPT} observe --root <repo> --check ${spelling} (it runs the check and records the result), then generate this binding again`);
    return;
  }
  if (!observation.red) {
    soft("DBG-MAINTENANCE-GREEN", `${describeMaintenanceCheck(check)} was observed green at the candidate ${candidate.commit.slice(0, 12)}: there is nothing to repair, so no maintenance dispatch is admitted`);
    return;
  }
  const proof = (deps.maintenanceRedProof ?? maintenanceRedProof)({ commonDir, root, featureId, approvalSha256: sha256CanonicalJson(state.planApproval),
    approvalCommit: planApprovalCommit({ root, state }), check });
  if (proof === null) soft("DBG-MAINTENANCE-RED-UNPROVEN", `nothing proves that ${describeMaintenanceCheck(check)} was red before the feature; repair: ${maintenanceAcknowledgementRepair()}`);
}

/** A regular, non-symlinked file strictly inside the (already real) root, or null. */
export function readRepoFile(root, rel) {
  try {
    const absolute = resolve(root, rel);
    const inside = relative(root, absolute);
    if (inside === "" || inside.startsWith("..") || realpathSync(absolute) !== absolute) return null;
    const info = lstatSync(absolute);
    return info.isSymbolicLink() || !info.isFile() ? null : readFileSync(absolute);
  } catch { return null; }
}

/** Find the 3-column acceptance-table rows whose Criterion cell names the item; byte spans are exact. */
export function findCriterionRows(sourceBytes, needle) {
  const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(sourceBytes);
  const rows = [];
  let byteOffset = 0;
  for (const raw of source.split(/(?<=\n)/u)) {
    const text = raw.replace(/\r?\n$/u, "");
    const lineOffset = byteOffset;
    byteOffset += Buffer.byteLength(raw);
    if (!text.includes(needle)) continue;
    const bars = [];
    for (let index = 0; index < text.length; index++) if (text[index] === "|") bars.push(index);
    if (bars.length !== 4 || text.slice(0, bars[0]).trim() !== "" || text.slice(bars[3] + 1).trim() !== "") continue;
    const cells = [0, 1, 2].map((column) => {
      const cell = text.slice(bars[column] + 1, bars[column + 1]);
      const start = bars[column] + 1 + (cell.length - cell.trimStart().length);
      const value = cell.trim();
      return {
        value,
        startByte: lineOffset + Buffer.byteLength(text.slice(0, start)),
        endByte: lineOffset + Buffer.byteLength(text.slice(0, start + value.length)),
      };
    });
    if (cells[1].value.includes(needle)) rows.push(cells);
  }
  return rows;
}

/**
 * K-31: is line `index` the header of a table the host parser reads as an acceptance table, with its delimiter row next?
 * Mirrors scanAcceptedCriterionRows (lib/critic-accepted-contract.mjs): the exact three-column header `# | Criterion | Evidence`,
 * or a two-column header whose cells are a number label and a criterion label.
 */
function acceptanceTableHeaderAt(lines, index) {
  const header = tableCells(lines[index]?.text ?? "").map((cell) => cell.value);
  const delimiter = tableCells(lines[index + 1]?.text ?? "").map((cell) => cell.value);
  const threeColumn = header.length === 3 && header.join("\0") === "#\0Criterion\0Evidence";
  const twoColumn = header.length === 2 && /^(?:#|nr\.?|id)$/iu.test(header[0])
    && /^(?:kriterium|kriterien|abnahmekriterium|anforderung|criterion|requirement)$/iu.test(header[1]);
  return (threeColumn || twoColumn) && delimiter.length === header.length && delimiter.every((cell) => /^:?-{3,}:?$/u.test(cell));
}

/** Cells of one Markdown table row (leading bar required, escaped bars kept); `from`/`to` index the line. */
function tableCells(text) {
  const bars = [];
  for (let index = 0; index < text.length; index++) if (text[index] === "|" && text[index - 1] !== "\\") bars.push(index);
  if (bars.length === 0 || text.slice(0, bars[0]).trim() !== "") return [];
  const cells = [];
  for (let column = 0; column < bars.length; column++) {
    const start = bars[column] + 1;
    const end = column + 1 < bars.length ? bars[column + 1] : text.length;
    const segment = text.slice(start, end);
    const value = segment.trim();
    if (column + 1 === bars.length && value === "") break;
    const from = start + (segment.length - segment.trimStart().length);
    cells.push({ value, from, to: from + value.length });
  }
  return cells;
}

/**
 * Every place a consumer spec states criterion `id`, in the supported Markdown shapes, with the
 * exact byte span of the criterion text. Fenced code blocks are skipped. A consumer's ordinary
 * criterion id needs no Alfred wording and no backlog item. An id is only ever resolved by exact
 * equality (a longer id that merely starts with it, a heading that merely mentions it and a table
 * cell that merely references it are not occurrences); the host parser still has the last word.
 */
export function findCriterionOccurrences(sourceBytes, id) {
  const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(sourceBytes);
  const lines = [];
  let byteOffset = 0;
  for (const raw of source.split(/(?<=\n)/u)) {
    const text = raw.replace(/\r?\n$/u, "");
    lines.push({ text, offset: byteOffset });
    byteOffset += Buffer.byteLength(raw);
  }
  const span = (startLine, from, endLine, to) => ({
    startByte: startLine.offset + Buffer.byteLength(startLine.text.slice(0, from)),
    endByte: endLine.offset + Buffer.byteLength(endLine.text.slice(0, to)),
  });
  const leading = new RegExp(`^(?<lead>[ \\t]*(?:>[ \\t]*)*(?<marker>(?:[-*+]|[0-9]{1,3}[.)])[ \\t]+)?)(?<open>\\*\\*|__)?${id}(?![0-9A-Za-z_])`, "u");
  const listMarker = /^\s*(?:[-*+]|[0-9]{1,3}[.)])[ \t]/u;
  const found = [];
  let fence = null;
  // K-31 (Glossover, 2026-11-13): a table row is a criterion place only inside a table the host parser reads as an acceptance
  // table (scanAcceptedCriterionRows, lib/critic-accepted-contract.mjs): the header `| # | Criterion | Evidence |` or a two-column
  // `| #/Nr./id | Criterion/Kriterium/... |`, followed by a delimiter row. Any other table (a slice plan whose first column lists
  // criterion ids) is a reference, so the generator no longer counts it as a second place.
  let acceptanceTable = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const fenced = /^\s*(`{3,}|~{3,})/u.exec(line.text);
    if (fenced) { acceptanceTable = false; fence = fence === null ? fenced[1][0] : fence === fenced[1][0] ? null : fence; continue; }
    if (fence !== null) continue;
    if (line.text.trimStart().startsWith("|")) {
      if (!acceptanceTable) {
        acceptanceTable = acceptanceTableHeaderAt(lines, index);
        if (acceptanceTable) index++; // the delimiter row
        continue;
      }
      const cells = tableCells(line.text);
      // A two-column acceptance table (`Nr. | Kriterium`) numbers its rows `n` or `R-n`; the host parser maps both to `AC-n`
      // (scanAcceptedCriterionRows, lib/critic-accepted-contract.mjs), so the generator must find the same row.
      const twoColumnNumber = cells.length === 2 ? /^(?:R-)?([1-9][0-9]*)$/u.exec(cells[0].value)?.[1] : undefined;
      const rowIsId = cells.length >= 2 && (cells[0].value === id || (twoColumnNumber !== undefined && `AC-${twoColumnNumber}` === id));
      if (rowIsId && cells[1].value !== "") {
        found.push({ shape: "table-row", ...span(line, cells[1].from, line, cells[1].to) });
      }
      continue;
    }
    acceptanceTable = false;
    const heading = /^ {0,3}#{1,6}[ \t]+(.*)$/u.exec(line.text);
    if (heading) {
      // The host parser admits a heading only when it IS the id; a heading that merely mentions it is a reference.
      if (heading[1].replace(/(?:\s+#+)?\s*$/u, "") !== id) continue;
      let first = index + 1;
      while (first < lines.length && lines[first].text.trim() === "") first++;
      if (first >= lines.length || /^\s*(?:#{1,6}[ \t]|`{3}|~{3}|\|)/u.test(lines[first].text)) continue;
      let last = first;
      while (last + 1 < lines.length && lines[last + 1].text.trim() !== "" && !/^\s*(?:#{1,6}[ \t]|`{3}|~{3})/u.test(lines[last + 1].text)) last++;
      const from = lines[first].text.length - lines[first].text.trimStart().length;
      found.push({ shape: "heading", ...span(lines[first], from, lines[last], lines[last].text.trimEnd().length) });
      continue;
    }
    const bold = BOLD_BULLET.exec(line.text);
    if (bold) {
      // A bold bullet item owns the indented lines after it (sub-bullets, wrapped text): they are its scope, never separate statements.
      let last = index;
      while (last + 1 < lines.length && BULLET_CONTINUATION.test(lines[last + 1].text)) last++;
      if (bold[1] === id) found.push({ shape: "bold bullet item", ...span(line, line.text.length - bold[2].length, lines[last], lines[last].text.trimEnd().length) });
      index = last;
      continue;
    }
    const lead = leading.exec(line.text);
    if (!lead) continue;
    let consumed = lead[0].length;
    const take = (pattern) => {
      const matched = pattern.exec(line.text.slice(consumed));
      if (matched) consumed += matched[0].length;
      return matched !== null;
    };
    let delimited = take(/^:/u);
    if (lead.groups.open && take(lead.groups.open === "**" ? /^\*\*/u : /^__/u)) delimited = true;
    if (take(/^[ \t]*(?:[:—–]|-(?=[ \t]))/u)) delimited = true;
    if (!delimited) continue;
    const rest = line.text.slice(consumed);
    const from = consumed + (rest.length - rest.trimStart().length);
    const to = line.text.trimEnd().length;
    if (to <= from) continue;
    let last = index;
    if (lead.groups.marker) {
      while (last + 1 < lines.length && /^(?: {2,}|\t)\S/u.test(lines[last + 1].text) && !listMarker.test(lines[last + 1].text)) last++;
    }
    found.push({ shape: "line", ...span(line, from, lines[last], lines[last].text.trimEnd().length) });
  }
  return found;
}

/** The host's own parser must accept the criterion text exactly as the existing Alfred route requires. */
// Candidate 29 (Glossover K-25): the host (lib/native-goldfish-host-state.mjs prepareGovernedItemQueue) parses the
// criterion with the ACTIVE feature id, not the spec's folder name. This check took the folder name, so build and
// probe reported ready for an approved Spec in an earlier dated folder while the dispatch itself was refused. Both now
// pass the same feature id; the folder name is only the fallback when no project state names an active feature.
export function requireAcceptedCriterion(specBytes, specPath, locator, describe, featureId = specPath.split("/")[1]) {
  const criterion = parseAcceptedCriticCriterion({
    sourceBytes: new Uint8Array(specBytes),
    locator,
    packageContext: { featureId, sourceBindings: [{ path: specPath, sha256: locator.sourceSha256, role: "spec" }] },
  });
  if (!ACCEPTED_CRITERION_STATUSES.includes(criterion.status)) {
    refuse("DBG-CRITERION-REFUSED", `the host criterion parser reports ${criterion.status} (${criterion.code}) for ${describe}`);
  }
}

/** `enforced` only where hooks/guard-dispatch-budget.mjs is wired and can identify the child (Claude); `unenforced:<runner>` otherwise. */
export function budgetEnforcementFor(runner) {
  return runner === "claude" ? "enforced" : `unenforced:${runner}`;
}

// C66 TC1 (T16, PO tile 2026-11-26): the start budget follows the briefed estimate: clamp(ceil(1.2 x estimate), the tier default, maxTurns - 15).
// The tier default is the floor and maxTurns - 15 the host ceiling (a ceiling below the tier default still wins, as before); no estimate keeps min(tier default, ceiling).
// C67 TO1 (T38): the input is the larger of the briefed estimate and the package's estimate floor (8 + 3 x paths + 5 x targeted checks), so a package
// with many checks and a low estimate still starts with enough budget; the bounds above are unchanged.
export function toolBudgetFor(agentType, maxTurns, estimatedToolCalls = undefined, floor = undefined) {
  const cap = /≤(\d+) tool uses/u.exec(dispatchBudgetLineForRole(agentType) ?? "");
  if (!cap) refuse("DBG-BUDGET-TIER", `no tool-budget tier cap is defined for ${agentType}`);
  const tierCap = Number(cap[1]);
  const inputs = [estimatedToolCalls, floor].filter((value) => Number.isSafeInteger(value) && value > 0);
  const wanted = inputs.length > 0 ? Math.max(tierCap, Math.ceil(Math.max(...inputs) * 1.2)) : tierCap;
  const budget = Math.min(wanted, maxTurns - 15);
  if (!Number.isSafeInteger(budget) || budget < 1) refuse("DBG-BUDGET-TIER", `${agentType} maxTurns ${maxTurns} leaves no tool budget after the 15-call reserve`);
  return { tierCap, budget, checkpoint: Math.floor(budget * 0.8) };
}

// C33 (change 8): an interface view is one line per allowed dependency, computed here from the map's own data (nothing stored):
// at most 8 dependencies (the report threshold of the bounds verification), a responsibility of at most 240 characters and
// the first 3 public contracts. A module without allowed dependencies adds no line, so its briefing is unchanged.
export const INTERFACE_VIEW_MAX_DEPENDENCIES = 8;

export const INTERFACE_VIEW_MAX_RESPONSIBILITY = 240;

export const INTERFACE_VIEW_MAX_CONTRACTS = 3;
