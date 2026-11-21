#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Read-only generator for the native Goldfish dispatch binding and the six-field briefing
 * skeleton (`binding` subcommand).
 *
 * WHY THIS EXISTS. A first Goldfish dispatch needed four attempts because the ruleset identity
 * and the model id could not be queried and every required field only surfaced as a refusal; a
 * hand-kept dispatcher script then made real mistakes (a hard-coded effort, the binding's
 * opening marker quoted in briefing prose, a stale hard-coded ruleset SHA). Every fact below is
 * therefore READ from the component that owns it and never typed:
 *
 *   candidateCommit / candidateTree  HEAD of --root (read-only git)
 *   effort + model alias             agents/<type>.md through lib/agent-model-registry.mjs
 *   model                            --model-id, checked against the alias's family; with `--runner codex`
 *                                    (default `claude`) against the model the Codex route yields for the
 *                                    role (duty.implement|mechanic|deep of the V3 runner-profile registry)
 *   tool budget                      min(tier cap, maxTurns - 15), the cap read from dispatch-policy
 *   rulesetSha                       the preflight's loaded content identity; when that is
 *                                    unavailable, the installed identity, then the content hash of
 *                                    the loaded plugin root (each fallback is a DBG-RULESET-FALLBACK
 *                                    warning; the host only format-checks the value)
 *   itemDelivery                     the acceptance criterion's own byte span, validated with the
 *                                    host's criterion parser. Two routes: this repository's own
 *                                    Alfred row (`--item` alone, id from the backlog item) or a
 *                                    consumer spec's criterion id (`--criterion`, `AC-<n>` or the
 *                                    compound `AC-E<epic>-<story>-<nn>`, found in the Markdown
 *                                    shapes below, item id `<feature>.<slug>`, no backlog item)
 *
 * PO decision D76: the write scope is admitted only when it is disjoint from every other running dispatch of the
 * checkout (open dispatch record, owner not provably gone); an overlap is DBG-SCOPE-OVERLAP, naming the dispatch,
 * the overlapping paths and the repair. The overlap predicate is the pure `scopesOverlap` of lib/slice-queue.mjs.
 *
 * PO decision D75 (A): a briefing for an item whose earlier attempt the governed queue cancelled as wrong-premise is
 * refused DBG-RECON-REQUIRED unless it carries a recon note (package field `reconNote`, flag `--recon-note`), a
 * non-empty file under scratch/ or specs/; the refusal names the slice, the earlier attempt and the repair. K106: the
 * duty ends once any slice of the same item is delivered (integrated, the lib's only completed-delivery status).
 *
 * The generator calls no model and runs no mutating git command. `binding` writes no file and
 * leaves the judgment fields (goal, context, DoD, forbidden, stop) as template placeholders;
 * `build` (PO decision D78) fills them from a closed package through
 * lib/dispatch-briefing-build.mjs and writes at most the one `--out` file under scratch/.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { closeSync, constants as fsConstants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { renderPointerPrompt } from "../lib/briefing-file-reference.mjs";
import { readSettledPendingPreview } from "../lib/routine-repair.mjs";
import { readSpecAddenda } from "../lib/spec-addendum.mjs";
import { classifyCriticChangedPaths } from "../lib/critic-skip-decision.mjs";

const directInvocation = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const cliArguments = process.argv.slice(2);
const cliHelp = directInvocation && cliArguments.some(argument => argument === "--help" || argument === "-h");
const USAGE = `Usage:
  node <plugin-root>/scripts/dispatch-briefing.mjs --help | -h
  node <plugin-root>/scripts/dispatch-briefing.mjs binding --dispatch-id <id> --item <slug> --agent-type <type> --model-id <model> --check <test-path> [--path <path>]... [--maintenance]
  node <plugin-root>/scripts/dispatch-briefing.mjs build --package <package.json> [--out scratch/<briefing>.md] [--root <directory>]
  node <plugin-root>/scripts/dispatch-briefing.mjs probe --package <package.json> [--root <directory>]

Package fields (JSON object, pipeline.dispatch-briefing-package.v1):
  required strings: id, item, agentType, modelId, check, title, ac, goal
  required lists of strings: paths, context, targeted
  optional strings: schema, modelWhy, broader, spec, criterion, budgetRationale, reconNote, runner, effortEscalation, module, modulePlan, pinUpdateRule
  optional lists of strings: newFiles, forbidden, stops, facts
  optional: estimatedToolCalls (positive integer), visualCheck ({ question, evidencePath })

probe runs every dispatch-time check of that package in dry-run (package fields, binding refusals, plan approval, registry lock),
  writes no file, takes no lock, reserves no slice, and prints ALL failures at once as JSON, each with its repair; exit 0 when ready, 2 otherwise.

binding prints a native dispatch binding and briefing skeleton as JSON; it writes no file.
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
  Optional string arrays: newFiles (files the dispatch creates: exempt from the must-exist check AND added to the write scope), forbidden, stops, facts (coordinator facts rendered in section 1); optional positive integer: estimatedToolCalls.
  Unknown keys are refused. --package is repository-relative. Only --out writes,
  to a repository-relative scratch/*.md file; without --out the text is returned as JSON.

Help must be the only argument and needs no project setup or model store.
Binding/build still validate their project, criterion, model and scope inputs.
Generation does not authorize a dispatch or attest native execution.
`;

if (cliHelp) {
  if (cliArguments.length === 1) process.stdout.write(USAGE);
  else {
    process.stdout.write(`${JSON.stringify({ schema: "pipeline.dispatch-briefing.refusal.v1", ok: false,
      code: "DBG-HELP-ARGUMENTS", message: "--help or -h must be the only argument; run help separately from binding/build." }, null, 2)}\n`);
    process.exitCode = 2;
  }
}

// Help is available before loading builders whose dependency initialization can
// resolve account paths. Ordinary imports and binding/build retain their owners.
const {
  DOCUMENT_CHECK_FILE,
  DOCUMENT_CHECK_PREFIX,
  NATIVE_GOLDFISH_HOST_DIRECTIVE,
  NATIVE_GOLDFISH_ITEM_BRIEFING_SCHEMA,
  parseNativeGoldfishBriefing,
  validateItemDeliveryBriefing,
} = cliHelp ? {} : await import("../lib/native-goldfish-host-return.mjs");
const { acceptedFamilyForms, modelBelongsToFamily, parseAgentFrontmatter, resolveAgentModel } = cliHelp ? {} : await import("../lib/agent-model-registry.mjs");
const { ANTIGRAVITY_NATIVE_MODELS, antigravityNativeTierForTaskRoute, evaluateDispatchModel } = cliHelp ? {} : await import("../lib/dispatch-model-enforcement.mjs");
const { functionalTaskRoutesForRunner, projectFunctionalTaskRoutes } = cliHelp ? {} : await import("../lib/model-role-route-source.mjs");
const {
  BRIEFING_BUILD_SCHEMA,
  BriefingPackageRefusal,
  RECON_NOTE_PREFIXES,
  assertPackagePathsExist,
  budgetDecision,
  isReconNotePath,
  packageAdvisories,
  renderGoldfishBriefing,
  resolveBriefingCalibration,
  resolveBriefingLineBound,
  skeletonToolBudget,
  validateBriefingPackage,
} = cliHelp ? {} : await import("../lib/dispatch-briefing-build.mjs");
const { CRITERION_ID_SOURCE, isCriterionId, parseAcceptedCriticCriterion } = cliHelp ? {} : await import("../lib/critic-accepted-contract.mjs");
const { dispatchBudgetLineForRole, parseDispatchSlice } = cliHelp ? {} : await import("../lib/dispatch-policy.mjs");
const { snapshotPhysicalPluginRoot } = cliHelp ? {} : await import("../lib/public-core-observation.mjs");
const { protectedBaselineRuleFor, resolveProtectedBaseline } = cliHelp ? {} : await import("../lib/protected-baseline.mjs");
const { resolveProjectAuthorityPaths, resolveAuthorityArtifactPath } = cliHelp ? {} : await import("../lib/project-authority.mjs");
const { readConsumerVerifyConfiguration } = cliHelp ? {} : await import("../lib/consumer-verify.mjs");
const { observeGovernedItemIntegrationReadiness, resolveGovernedItemQueue, staleApprovalRepair } = cliHelp ? {} : await import("../lib/native-goldfish-host-state.mjs");
const { observeCurrentPlanApprovalForCalibration } = cliHelp ? {} : await import("./pipeline-state.mjs");
// D76 / K93: "running dispatch" has one reading, shared with guard-dispatch (open record, owner not provably gone, its write scope).
const { resolveGitCommonDir } = cliHelp ? {} : await import("../lib/po-key-directory.mjs");
const { readRunningDispatches, settledIntegratedDispatchIds } = cliHelp ? {} : await import("../lib/dispatch-record-liveness.mjs");
const { CANCEL_CLASS_HELP, CANCEL_CLASSES, scopesOverlap } = cliHelp ? {} : await import("../lib/slice-queue.mjs");
const { observeContinuityAuthorityDrift, observePipelineStartPreflight } = cliHelp ? {} : await import("./pipeline-start-preflight.mjs");
const { continuityAuthorityDriftRefusalText, continuityAuthorityDriftSources } = cliHelp ? {} : await import("../lib/continuity-authority-drift.mjs");
const sessionAuthorityRegistry = cliHelp ? {} : await import("../lib/session-authority-registry.mjs");
const { inspectSignedDescriptorCustodyRepository } = cliHelp ? {} : await import("../lib/worktree-lifecycle.mjs");
const { deliversModuleSlice, moduleDispatchScope, readPrdModules } = cliHelp ? {} : await import("../lib/module-dispatch-scope.mjs");
const { loadMapBundle } = cliHelp ? {} : await import("./module-inventory.mjs");
const { inspectSpecJourneys } = cliHelp ? {} : await import("../lib/spec-journey-coverage.mjs");
const { owningModules } = cliHelp ? {} : await import("./architecture-boundary-check.mjs");
const {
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

const BLOCK_OPEN = "<!-- pipeline-native-goldfish-host-commit:v3";
const BLOCK_CLOSE = "-->";
const AGENT_TYPES = Object.freeze(["goldfish-implementor", "goldfish-mechanic", "goldfish-deep"]);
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
const RUNNERS = Object.freeze(["claude", "codex", "antigravity"]);
const DUTY_ROUTE_OF_AGENT = Object.freeze({
  "goldfish-implementor": "duty.implement", "goldfish-mechanic": "duty.mechanic", "goldfish-deep": "duty.deep",
});
// The environment keys through which `resolveActiveRunner` (pipeline-start-preflight.mjs) learns the runner of a process.
const RUNNER_SIGNAL_KEYS = Object.freeze(["CLAUDECODE", "ANTIGRAVITY_AGENT", "AI_AGENT"]);
const REPEATED_FLAGS = Object.freeze({ "--path": "paths" });
// ADR-0097 (K-28): a flag without a value. `--maintenance` binds a red check that no Spec criterion covers instead of a criterion.
const BOOLEAN_FLAGS = Object.freeze({ "--maintenance": "maintenance" });
const REQUIRED_FLAGS = Object.freeze(["--dispatch-id", "--item", "--agent-type", "--model-id", "--check"]);
const READ_ONLY_GIT = new Set(["rev-parse", "status"]);
const OID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;
const SHA = /^[a-f0-9]{64}$/u;
const ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const MAX_CRITERION_BYTES = 4096;
// D195: the additive check spelling `command:<id>`; <id> is a command id registered in the project calibration (consumer-verify VERIFY_ID).
const COMMAND_CHECK_PREFIX = "command:";
const VERIFY_COMMAND_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const CRITERION_ID_FORMS = "AC-<n> or AC-E<epic>-<story>-<nn>";
// The bold bullet item (`- **<id>:** text`, marker `-`, `+` or `*`, at column 0) and the indented lines that continue it;
// both mirror the host parser's `markdown-acceptance-bullet-item.v1` rendering exactly.
const BOLD_BULLET = new RegExp(`^[-+*] \\*\\*(${CRITERION_ID_SOURCE}):\\*\\* (\\S.*)$`, "u");
const BULLET_CONTINUATION = /^(?: {2,}|\t)\S/u;
const CRITERION_SHAPES = "a Markdown table row whose first cell is exactly the id (criterion = the second cell), "
  + "a bold bullet item `- **<id>:** text` with its indented sub-bullets or wrapped lines (criterion = the text after `:** ` through the last indented line), "
  + "a list item or paragraph beginning `AC-<n>:`, `**AC-<n>**` or `AC-<n> —` (criterion = the rest of that line or list item), "
  + "or a heading that is exactly the id (criterion = the following paragraph)";
const DEFAULT_AGENTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "agents");

/** A typed, caller-visible refusal; the code is always a DBG-* identifier. */
export class BriefingRefusal extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BriefingRefusal";
    this.code = code;
  }
}
const refuse = (code, message) => { throw new BriefingRefusal(code, message); };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Mirrors the host parser's path rule (that function is module-private there). */
function validRepoPath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 240
    && !/[\\\0\r\n]/u.test(value) && !value.startsWith("/") && !/^[A-Za-z]:/u.test(value)
    && value.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part !== ".git");
}

// The native host admits at most 64 exact paths in a binding (lib/native-goldfish-host-return.mjs parseNativeGoldfishBriefing).
const MAX_ALLOWED_PATHS = 64;
/**
 * The regular files below `path` (repository-relative, posix) when it is an existing directory inside `root`, sorted; null when the path
 * is not an existing directory (a file, or a file the dispatch will create). Links are never followed and never listed; `.git` is skipped;
 * a name that would not be a valid exact path is skipped, so the result can always be bound.
 */
function listDirectoryFiles(root, path, limit = MAX_ALLOWED_PATHS) {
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
function defaultCodexRoute(taskRoute, root) {
  try {
    const scoped = functionalTaskRoutesForRunner(projectFunctionalTaskRoutes(root), "codex");
    return scoped.ok ? scoped.taskRoutes.find((entry) => entry.taskRoute === taskRoute) ?? null : null;
  } catch { return null; }
}

/** The Antigravity native model alias of a duty (read-only projection of the project's routing), or null when it yields none. */
function defaultAntigravityRoute(taskRoute, root) {
  try { return antigravityNativeTierForTaskRoute(taskRoute, projectFunctionalTaskRoutes(root)); } catch { return null; }
}

/** The concrete model id the project's routing names for an Antigravity duty, or null. The briefing states it because the alias alone names no model (MP-05). */
function defaultAntigravityRouteModel(taskRoute, root) {
  try {
    const scoped = functionalTaskRoutesForRunner(projectFunctionalTaskRoutes(root), "antigravity");
    const value = scoped.ok ? scoped.taskRoutes.find((entry) => entry.taskRoute === taskRoute)?.selector?.value : null;
    return typeof value === "string" ? value : null;
  } catch { return null; }
}

/** The Claude task route of a duty (read-only projection of the project's routing), or null when it yields none. */
function defaultClaudeRoute(taskRoute, root) {
  try {
    const scoped = functionalTaskRoutesForRunner(projectFunctionalTaskRoutes(root), "claude");
    return scoped.ok ? scoped.taskRoutes.find((entry) => entry.taskRoute === taskRoute) ?? null : null;
  } catch { return null; }
}

const EFFORT_RANK = Object.freeze({ low: 1, medium: 2, high: 3, xhigh: 4, max: 5 });
/** A model id of another provider's family: on the Claude runner that is a wrong runner, never a configuration choice (C23). */
const OTHER_PROVIDER_MODEL = /^(?:gpt|chatgpt|codex|gemini|o[0-9])/iu;
const EFFORT_ESCALATION_ACTS = Object.freeze(["MP-05", "MP-07"]);

/**
 * What the preflight observation receives. Claude: exactly `{ cwd }`, as before this change. Codex: the same call with an
 * environment whose runner signals say Codex (the preflight resolves its runner from the environment of the process, so a
 * Claude or Antigravity marker inherited from the calling shell would otherwise make it observe the wrong runner).
 */
function preflightInputFor(runner, root) {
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
    if (!single && !Object.hasOwn(REPEATED_FLAGS, flag)) refuse("DBG-FLAG-UNKNOWN", `unknown flag ${flag}`);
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

function defaultGit(root, args) {
  if (!READ_ONLY_GIT.has(args[0])) throw new Error(`refusing non-read-only git subcommand ${args[0]}`);
  return execFileSync("git", ["--no-optional-locks", "-C", root, ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000,
  });
}

/** The governed queue row of a slice id, or null outside an approved item course (read-only). */
function defaultQueueRow(root, sliceId) {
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

const defaultRunningDispatches = (root, deps = {}) => readRunningDispatches(root, { queueRowFn: defaultQueueRow, parseBriefing: parseNativeGoldfishBriefing, settledIdsFn: deps.settledDispatchIds ?? defaultSettledDispatchIds });

const STOP_FAILURE_SCHEMA = "pipeline.native-goldfish-host-stop-failure.v1";
// D180b: the diagnostic lives outside the inventoried native Goldfish namespace; the legacy directory is still read.
const STOP_FAILURE_DIR = ["agent-pipeline", "run", "native-goldfish-host-diagnostics"];
const STOP_FAILURE_LEGACY_DIR = ["agent-pipeline", "run", "native-goldfish-host-commit"];
const STOP_FAILURE_NAME = /^stop-failure-[A-Za-z0-9._-]+\.json$/u;

/**
 * E1 (Windows consumer, 2026-11-04): the persisted stop failure carries a stage and a reason (the reason of a commit exception sits in
 * its bounded detail), and the build warning dropped both. Control characters are removed and the text is bounded; the record was
 * scrubbed when it was written, this only keeps one warning line one line.
 */
function stopFailureCauseText(entry) {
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
function defaultStopFailures(root) {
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
function defaultQueueRows(root) {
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
function defaultIntegratedSliceIds(root) {
  try {
    const observed = observeGovernedItemIntegrationReadiness({ root });
    return observed.status === "observed" ? [...observed.integrated] : [];
  } catch { return []; }
}

/** K106: is any row of this item, other than the wrong-premise attempts themselves, an integrated (delivered) slice? Never throws. */
function hasDeliveredSliceOfItem(rows, itemId, wrongPremiseIds, readIntegrated, root) {
  let ids;
  try { ids = readIntegrated(root); } catch { return false; }
  if (!Array.isArray(ids) && !(ids instanceof Set)) return false;
  const delivered = new Set(ids);
  return rows.some((entry) => entry?.delivery?.itemId === itemId && delivered.has(entry.id) && !wrongPremiseIds.includes(entry.id));
}

/** K12: the session-authority registry lock as a reader sees it (never taken), or null when it cannot be observed. */
function defaultRegistryLock(root) {
  try { return sessionAuthorityRegistry.inspectSessionAuthorityLock({ repository: inspectSignedDescriptorCustodyRepository(root) }); } catch { return null; }
}
// The registry's own bound when it exports one (K12); a short fixed default otherwise, so this script never needs the
// registry module and the bound to be changed in the same commit.
const REGISTRY_LOCK_WAIT_MS = Number.isSafeInteger(sessionAuthorityRegistry.SESSION_AUTHORITY_LOCK_WAIT_MS) ? sessionAuthorityRegistry.SESSION_AUTHORITY_LOCK_WAIT_MS : 1500;
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function defaultSpecPathFromState(root) {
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

function activeFeatureIdFromState(root) {
  const id = projectStateFromRoot(root)?.activeFeature?.id;
  return typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(id) ? id : null;
}

/**
 * ADR-0097: read-only. The red observation of the maintenance check at the candidate and the proof that it was red before the
 * feature, derived the way the host derives them. The generator never runs the check: maintenance-red-check.mjs observe does.
 */
function maintenanceReadiness(root, check, candidate, deps, soft) {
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
function readRepoFile(root, rel) {
  try {
    const absolute = resolve(root, rel);
    const inside = relative(root, absolute);
    if (inside === "" || inside.startsWith("..") || realpathSync(absolute) !== absolute) return null;
    const info = lstatSync(absolute);
    return info.isSymbolicLink() || !info.isFile() ? null : readFileSync(absolute);
  } catch { return null; }
}

/** Find the 3-column acceptance-table rows whose Criterion cell names the item; byte spans are exact. */
function findCriterionRows(sourceBytes, needle) {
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
function findCriterionOccurrences(sourceBytes, id) {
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
function requireAcceptedCriterion(specBytes, specPath, locator, describe, featureId = specPath.split("/")[1]) {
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

function toolBudgetFor(agentType, maxTurns) {
  const cap = /≤(\d+) tool uses/u.exec(dispatchBudgetLineForRole(agentType) ?? "");
  if (!cap) refuse("DBG-BUDGET-TIER", `no tool-budget tier cap is defined for ${agentType}`);
  const tierCap = Number(cap[1]);
  const budget = Math.min(tierCap, maxTurns - 15);
  if (!Number.isSafeInteger(budget) || budget < 1) refuse("DBG-BUDGET-TIER", `${agentType} maxTurns ${maxTurns} leaves no tool budget after the 15-call reserve`);
  return { tierCap, budget, checkpoint: Math.floor(budget * 0.8) };
}

/** Invariants the host relies on that no flag combination should be able to break. */
export function assertBindingInvariants(binding) {
  const checks = binding?.itemDelivery?.checks;
  if (!Array.isArray(checks) || checks.length !== 1 || !Array.isArray(binding.allowedPaths)) refuse("DBG-BINDING-INVALID", "the binding must carry exactly one item-delivery check");
  const [check] = checks;
  if (check.command !== undefined || check.verify !== undefined) {
    // D195: the calibration the command is registered in is a dependency, never a write path (the command stays human-approved).
    // ADR-0097: the same for the calibration holding the verify command of a maintenance check.
    const named = check.command !== undefined ? `command check ${check.command}` : `check ${CONFIGURED_VERIFY_CHECK}`;
    if (binding.allowedPaths.includes(check.path)) refuse("DBG-CHECK-COMMAND-PATH-WRITABLE", `the calibration ${check.path} of ${named} must not be among the allowed paths`);
    if (!check.dependencies.includes(check.path)) refuse("DBG-BINDING-INVALID", `the calibration ${check.path} must be a dependency of ${named}`);
  } else if (!binding.allowedPaths.includes(check.path) || !check.dependencies.includes(check.path)) {
    refuse("DBG-CHECK-NOT-IN-PATHS", `check ${check.path} is not among the allowed paths`);
  }
  if (!binding.allowedPaths.every((path) => check.dependencies.includes(path))) refuse("DBG-BINDING-INVALID", "every allowed path must be a dependency of the check");
  const delivery = validateItemDeliveryBriefing(binding.itemDelivery);
  if (!delivery.ok) refuse("DBG-BINDING-INVALID", `item delivery is invalid: ${delivery.code}`);
}

// C33 (change 8): an interface view is one line per allowed dependency, computed here from the map's own data (nothing stored):
// at most 8 dependencies (the report threshold of the bounds verification), a responsibility of at most 240 characters and
// the first 3 public contracts. A module without allowed dependencies adds no line, so its briefing is unchanged.
const INTERFACE_VIEW_MAX_DEPENDENCIES = 8;
const INTERFACE_VIEW_MAX_RESPONSIBILITY = 240;
const INTERFACE_VIEW_MAX_CONTRACTS = 3;

function dependencyInterfaceViews(touchedModules, allModules) {
  const consumers = new Map();
  for (const module of touchedModules) {
    for (const id of module.allowedDependencies) {
      if (!consumers.has(id)) consumers.set(id, []);
      consumers.get(id).push(module.id);
    }
  }
  const ids = [...consumers.keys()];
  const lines = ids.slice(0, INTERFACE_VIEW_MAX_DEPENDENCIES).map((id) => {
    const who = `allowed dependency of ${consumers.get(id).map((c) => `\`${c}\``).join(", ")}`;
    const dependency = allModules.find((m) => m.id === id);
    if (!dependency) return `- Architecture, interface of \`${id}\` (${who}): the map has no module with this id.`;
    const said = dependency.responsibility.trim().replace(/\s+/gu, " ");
    const responsibility = said.length > INTERFACE_VIEW_MAX_RESPONSIBILITY ? `${said.slice(0, INTERFACE_VIEW_MAX_RESPONSIBILITY - 3)}...` : said.replace(/\.?$/u, ".");
    const contracts = dependency.publicContracts;
    const shown = contracts.slice(0, INTERFACE_VIEW_MAX_CONTRACTS).map((p) => `\`${p}\``).join(", ");
    const more = contracts.length > INTERFACE_VIEW_MAX_CONTRACTS ? ` and ${contracts.length - INTERFACE_VIEW_MAX_CONTRACTS} more` : "";
    return `- Architecture, interface of \`${id}\` (${who}): ${responsibility} ${contracts.length ? `Public contracts ${shown}${more}.` : "No public contracts are declared."}`;
  });
  if (ids.length > INTERFACE_VIEW_MAX_DEPENDENCIES) lines.push(`- Architecture: ${ids.length - INTERFACE_VIEW_MAX_DEPENDENCIES} more allowed dependencies are not shown; the map concept files name them.`);
  return lines;
}

/**
 * FB3-PF-54 (D56 (1)): the architecture map's facts for the touched paths, one line per owning
 * module, so a briefing names the boundary instead of leaving it to whoever writes the context.
 * Prose only: no parser reads these lines, and no map is never a refusal.
 */
export function architectureContextLines(root, paths, loadMap = loadMapBundle) {
  if (!existsSync(resolve(root, "architecture/map"))) return ["- Architecture: this project has no architecture map (`architecture/map`)."];
  const bundle = loadMap(root);
  if (!bundle.ok) return [`- Architecture: the map does not load (${bundle.errors.length} error(s)); \`architecture-boundary-check.mjs --root <root>\` names them.`];
  const byModule = new Map();
  const unowned = [];
  for (const path of paths) {
    const owners = owningModules(path, bundle.modules);
    if (owners.length !== 1) { unowned.push(path); continue; }
    if (!byModule.has(owners[0].id)) byModule.set(owners[0].id, { module: owners[0], paths: [] });
    byModule.get(owners[0].id).paths.push(path);
  }
  const lines = [...byModule.values()].sort((a, b) => a.module.id.localeCompare(b.module.id)).map(({ module, paths: owned }) => {
    const deps = module.allowedDependencies.length ? module.allowedDependencies.map((id) => `\`${id}\``).join(", ") : "none";
    const contracts = module.publicContracts.length ? `; public contracts ${module.publicContracts.slice(0, 8).map((p) => `\`${p}\``).join(", ")}${module.publicContracts.length > 8 ? ` and ${module.publicContracts.length - 8} more` : ""}` : "";
    return `- Architecture, module \`${module.id}\` (${owned.map((p) => `\`${p}\``).join(", ")}): ${module.responsibility.trim().replace(/\.?$/u, ".")} Imports only within the module or from: ${deps}${contracts}.`;
  });
  lines.push(...dependencyInterfaceViews([...byModule.values()].sort((a, b) => a.module.id.localeCompare(b.module.id)).map(({ module }) => module), bundle.modules));
  if (unowned.length) lines.push(`- Architecture: no single module owns ${unowned.map((p) => `\`${p}\``).join(", ")}; the boundary check reports such a source file until the map assigns it.`);
  return lines;
}

/**
 * ADR-0095: the approved Spec addenda of the Spec's feature package, one line each, so a correction is read together with the Spec it
 * corrects. Prose only, like the architecture lines: no addendum is an empty list, a package the reader refuses is named, never a refusal.
 */
export function specAddendumContextLines(root, specPath) {
  const featureId = typeof specPath === "string" ? specPath.split("/")[1] : null;
  const manifestPath = featureId ? resolve(root, "specs", featureId, "lifecycle.json") : null;
  if (manifestPath === null || !existsSync(manifestPath)) return [];
  let manifest;
  try { manifest = JSON.parse(readFileSync(manifestPath, "utf8")); } catch { return [`- Spec addenda: \`specs/${featureId}/lifecycle.json\` is not JSON; ask the Coordinator before relying on \`${specPath}\` alone.`]; }
  const read = readSpecAddenda({ root, featureId, manifest });
  if (!read.ok) return [`- Spec addenda: the registered addenda of \`specs/${featureId}\` do not read back (${read.findings.slice(0, 2).join("; ")}); stop and report it, do not implement against the Spec alone.`];
  return read.applied.map((addendum) => `- Spec addendum (ADR-0095, PO-approved, part of the Spec): \`${addendum.path}\` (sha256 \`${addendum.sha256}\`) corrects ${addendum.findingIds.map((id) => `\`${id}\``).join(", ")}; where it and \`${specPath}\` differ, the addendum wins.`);
}

/** Build the binding, its block and the skeleton from parsed options. Throws BriefingRefusal. */
export function generateDispatchBinding(options, deps = {}) {
  const git = deps.git ?? defaultGit;
  const observePreflight = deps.observePreflight ?? observePipelineStartPreflight;
  const resolveBaseline = deps.resolveBaseline ?? resolveProtectedBaseline;
  const defaultSpecPath = deps.defaultSpecPath ?? defaultSpecPathFromState;
  const snapshotPluginRoot = deps.snapshotPluginRoot ?? snapshotPhysicalPluginRoot;
  const agentsDir = deps.agentsDir ?? DEFAULT_AGENTS_DIR;
  const warnings = [];
  // The readiness probe passes a collector: a refusal whose following steps need no value it would have produced is then recorded
  // and the generator goes on. Without a collector (every other caller) this IS refuse, so the refusals are unchanged.
  const soft = deps.softRefusals ? (code, message) => { deps.softRefusals.push({ code, message }); } : refuse;

  const { dispatchId, item, modelId, check } = options;
  // C20 G20-47: the namespaced spelling every refusal and the Claude dispatch call use (pipeline-core:goldfish-*) names the same
  // shipped role; a live Antigravity run lost a round trip on DBG-AGENT-TYPE-UNKNOWN for it. Accept it as its bare role name.
  const agentType = typeof options.agentType === "string" && options.agentType.startsWith("pipeline-core:")
    ? options.agentType.slice("pipeline-core:".length) : options.agentType;
  const runner = options.runner ?? "claude";
  const effortEscalation = options.effortEscalation;
  if (!RUNNERS.includes(runner)) refuse("DBG-RUNNER-UNKNOWN", `unknown runner ${JSON.stringify(runner)}; repair: pass --runner ${RUNNERS.join(" or ")} (default ${RUNNERS[0]}), or omit the flag for a Claude dispatch`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/u.test(dispatchId)) refuse("DBG-DISPATCH-ID", `dispatch id ${JSON.stringify(dispatchId)} must match [A-Za-z0-9][A-Za-z0-9._:-]{0,119}`);
  if (!/^[a-z0-9][a-z0-9-]{0,127}$/u.test(item)) {
    // Candidate 29 (AGY run 3, R6): the refusal did not say what the slug is. It is the bare item slug; the item id is derived from
    // it as <spec folder>.<item>, so a value that already carries the folder prefix names its repair.
    const bare = typeof item === "string" && item.includes(".") ? item.slice(item.lastIndexOf(".") + 1) : null;
    const repair = bare !== null && /^[a-z0-9][a-z0-9-]{0,127}$/u.test(bare)
      ? `; repair: pass --item ${bare} (the part after the dot), not the item id`
      : "; repair: pass the bare slug of the work item, for example the slice or criterion name in lowercase";
    refuse("DBG-ITEM-SLUG", `item slug ${JSON.stringify(item)} must be 1 to 128 lowercase letters, digits and hyphens, starting with a letter or digit. --item is the bare slug: the item id is derived as <spec folder>.<item> (with --criterion) or names the Alfred backlog item${repair}`);
  }
  if (options.criterion !== undefined && !isCriterionId(options.criterion)) refuse("DBG-CRITERION-ID", `criterion ${JSON.stringify(options.criterion)} must be ${CRITERION_ID_FORMS}`);
  if (!AGENT_TYPES.includes(agentType)) refuse("DBG-AGENT-TYPE-UNKNOWN", `unknown agent type ${JSON.stringify(agentType)}; expected one of ${AGENT_TYPES.join(", ")}`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(modelId)) refuse("DBG-MODEL-ID", `model id ${JSON.stringify(modelId)} is not a model identifier`);
  const commandId = check.startsWith(COMMAND_CHECK_PREFIX) ? check.slice(COMMAND_CHECK_PREFIX.length) : null;
  // ADR-0097 (K-28): a maintenance binding names a check that was red before the feature instead of a Spec criterion. Its check may
  // also be `verify:configured`, the calibration's top-level verify command (bound, like a command check, to the calibration file).
  const maintenance = options.maintenance === true;
  const configuredVerify = check === CONFIGURED_VERIFY_CHECK;
  if (configuredVerify && !maintenance) refuse("DBG-CHECK-VERIFY-MAINTENANCE-ONLY", `check ${CONFIGURED_VERIFY_CHECK} exists only in a maintenance binding (--maintenance, ADR-0097); an item that delivers a Spec criterion names a .test file or command:<id>`);
  if (maintenance && options.criterion !== undefined) refuse("DBG-MAINTENANCE-CRITERION", "a maintenance binding repairs a red check that no Spec criterion covers, so it names no --criterion; for work a criterion covers, drop --maintenance");
  const calibrationBound = commandId !== null || configuredVerify;
  // G20-65: `document:<owned path>` names one document of a documentation-only module's write scope as the item check.
  const documentPath = !calibrationBound && check.startsWith(DOCUMENT_CHECK_PREFIX) ? check.slice(DOCUMENT_CHECK_PREFIX.length) : null;
  if (maintenance && documentPath !== null) refuse("DBG-MAINTENANCE-DOCUMENT", "a document check proves a document exists, never that a red check turned green; a maintenance binding names a .test file, command:<id> or verify:configured");
  const checkFile = documentPath ?? check;
  for (const path of [...(calibrationBound ? [] : [checkFile]), ...options.paths]) {
    if (!validRepoPath(path)) refuse("DBG-PATH-INVALID", `path ${JSON.stringify(path)} must be repository-relative without .., ., .git or backslash segments`);
  }
  if (options.reconNote !== undefined && !isReconNotePath(options.reconNote)) {
    refuse("DBG-PATH-INVALID", `recon note ${JSON.stringify(options.reconNote)} must be a repository-relative file path under ${RECON_NOTE_PREFIXES.join(" or ")} without .., ., .git or backslash segments`);
  }
  if (documentPath !== null) {
    if (!DOCUMENT_CHECK_FILE.test(documentPath)) soft("DBG-CHECK-DOCUMENT-KIND", `check ${check} must name a document file (a path ending in .md, .mdx, .txt, .rst or .adoc); repair: name one of the documents of the documentation-only module, or use a .test file or command:<id>`);
    else if (options.documentationModule === undefined) soft("DBG-CHECK-DOCUMENT-MODULE", `check ${check} is the check of a documentation-only module (every owned path a document), and this dispatch names no such module; repair: dispatch through a briefing package that names "module" and "modulePlan" of a documentation-only module, or use a .test.mjs, .test.cjs or .test.js file or command:<id> of a command the project calibration registers under verifyImpact`);
  } else if (!calibrationBound && !/\.test\.(?:mjs|cjs|js)$/u.test(check)) {
    // G20-65: the module is documentation-only (it owns only documents), so the repair names the document form.
    const documentRepair = options.documentationModule !== undefined && DOCUMENT_CHECK_FILE.test(check)
      ? `; module ${options.documentationModule} owns only documents. repair: name ${check} as the check in the document form ${DOCUMENT_CHECK_PREFIX}${check}` : "";
    soft("DBG-CHECK-NOT-TEST", `check ${check} must be a .test.mjs, .test.cjs or .test.js file (or command:<id> of a command the project calibration registers under verifyImpact)${documentRepair === "" ? `; repair: name a .test.mjs file as the check, or, for a check another runner executes (vitest, pgTAP, a script), register it as {"id": "<id>", "command": "<the real command>"} under verifyImpact.baseline in the project calibration (schema pipeline.project-verify-impact.v1), commit that calibration, and name command:<id> as the check` : documentRepair}`);
  }
  if (commandId !== null && !VERIFY_COMMAND_ID.test(commandId)) refuse("DBG-CHECK-COMMAND-UNKNOWN", `check ${check} does not carry a command id of the shape ${VERIFY_COMMAND_ID}`);
  let root;
  try { root = realpathSync(resolve(options.root ?? process.cwd())); } catch { refuse("DBG-ROOT-UNREADABLE", "--root cannot be resolved to a directory"); }
  // 17 (PO 2026-11-01): every route reads `allowedPaths` as EXACT files (this generator, the native host's `includes`, the attested
  // writer), so a directory given as `--path` used to become one useless entry and every file under it was "outside the scope".
  // A directory that exists is resolved here to the regular files it holds today. The expansion is a snapshot: the briefing says so
  // (DBG-DIRECTORY-EXPANDED) and a file created later has to be added by a new binding, not by a looser match.
  const expandedPaths = [];
  const directoryExpansions = [];
  for (const path of options.paths) {
    const listed = listDirectoryFiles(root, path);
    if (listed === null) { expandedPaths.push(path); continue; }
    if (listed.length === 0) refuse("DBG-PATH-EMPTY-DIRECTORY", `path ${path} is a directory without regular files; name the files the dispatch will create, one --path each (a write scope is a list of exact files)`);
    directoryExpansions.push({ path, files: listed });
    expandedPaths.push(...listed);
  }
  const allowedPaths = [...new Set([...(calibrationBound ? [] : [checkFile]), ...expandedPaths])].sort();
  if (allowedPaths.length > MAX_ALLOWED_PATHS) refuse("DBG-SCOPE-TOO-MANY-PATHS", `the write scope holds ${allowedPaths.length} exact files and the native host admits at most ${MAX_ALLOWED_PATHS}${directoryExpansions.length === 0 ? "" : ` (directories expanded: ${directoryExpansions.map((entry) => `${entry.path} -> ${entry.files.length}`).join(", ")})`}; split the work into several dispatches, each with its own exact files`);
  for (const entry of directoryExpansions) {
    warnings.push({ code: "DBG-DIRECTORY-EXPANDED", path: entry.path, files: entry.files, message: `${entry.path} is a directory: the write scope lists its ${entry.files.length} regular file(s) as they exist now. A file created there later is outside the scope; bind it with a new --path (a new binding), never by widening the match` });
  }

  // D195: a command check is bound to the calibration file that registers it; the id must be registered at this commit.
  let commandCheckPath = null;
  if (commandId !== null) {
    commandCheckPath = (deps.calibrationRelPath ?? ((rootDir) => resolveAuthorityArtifactPath("calibration", { rootDir }).relPath))(root);
    let registered = null;
    let why = "";
    try {
      const configuration = (deps.readConsumerVerify ?? readConsumerVerifyConfiguration)(root);
      registered = [...configuration.baseline, ...configuration.areas.flatMap((area) => area.commands)].map((entry) => entry.id);
    } catch (error) { why = ` (${String(error?.message ?? error).slice(0, 160)})`; }
    if (registered === null || !registered.includes(commandId)) {
      soft("DBG-CHECK-COMMAND-UNKNOWN", `command ${commandId} is not registered in the project calibration ${commandCheckPath}${why}. repair: register it as {"id": "${commandId}", "command": "<the real verify command>"} under verifyImpact.baseline in ${commandCheckPath} (schema pipeline.project-verify-impact.v1), commit that calibration so the candidate commit of this briefing carries it, and run this command again`);
    }
    if (allowedPaths.includes(commandCheckPath)) soft("DBG-CHECK-COMMAND-PATH-WRITABLE", `the calibration ${commandCheckPath} that registers command ${commandId} must not be a --path of the same dispatch (the command stays human-approved)`);
  } else if (configuredVerify) {
    commandCheckPath = (deps.calibrationRelPath ?? ((rootDir) => resolveAuthorityArtifactPath("calibration", { rootDir }).relPath))(root);
    let fullCommand = null;
    let why = "";
    try { fullCommand = (deps.readConsumerVerify ?? readConsumerVerifyConfiguration)(root).fullCommand; }
    catch (error) { why = ` (${String(error?.message ?? error).slice(0, 160)})`; }
    if (fullCommand === null) soft("DBG-CHECK-VERIFY-UNCONFIGURED", `the project calibration ${commandCheckPath} has no verify command${why}; ${CONFIGURED_VERIFY_CHECK} names that command. repair: name the red check as a .test file or command:<id> instead`);
    if (allowedPaths.includes(commandCheckPath)) soft("DBG-CHECK-COMMAND-PATH-WRITABLE", `the calibration ${commandCheckPath} that holds the verify command must not be a --path of the same dispatch (the command stays human-approved)`);
  }
  if (maintenance) {
    // ADR-0097 Decision 2: test- or tooling-shaped paths only, never a gate-strength path, never under specs/. The host checks it again.
    const scope = maintenanceScopeRefusal(allowedPaths);
    if (scope !== null) soft("DBG-MAINTENANCE-SCOPE", `${scope.reason}; repair: ${scope.repair}`);
  }

  // Original acceptance: the criterion, its byte span, and (Alfred route only) the backlog item it names.
  const specPath = options.spec ?? defaultSpecPath(root);
  if (typeof specPath !== "string" || specPath === "") refuse("DBG-SPEC-UNRESOLVED", "no --spec was given and the project authority state names no plan spec; pass --spec");
  if (!/^specs\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/[A-Za-z0-9_./-]+$/u.test(specPath) || specPath.split("/").some((part) => part === "." || part === ".." || part === "")) {
    refuse("DBG-SPEC-PATH", `spec path ${JSON.stringify(specPath)} must be specs/<feature>/<file>`);
  }
  const specBytes = readRepoFile(root, specPath);
  if (!specBytes || specBytes.byteLength < 1) refuse("DBG-SPEC-UNREADABLE", `spec ${specPath} is not a readable regular file under --root`);
  let locator;
  let itemId;
  if (maintenance) {
    // No criterion: the item id is derived exactly as for a consumer criterion, <spec folder>.<item>.
    itemId = `${specPath.split("/")[1]}.${item}`;
    if (!ITEM_ID.test(itemId)) refuse("DBG-ITEM-ID", `derived item id ${JSON.stringify(itemId)} does not match ${ITEM_ID}`);
  } else if (options.criterion !== undefined) {
    // Generic route: a consumer's own `AC-<n>`; the item id is derived, no backlog item is involved.
    let occurrences;
    try { occurrences = findCriterionOccurrences(specBytes, options.criterion); } catch { refuse("DBG-SPEC-UNREADABLE", `spec ${specPath} is not valid UTF-8`); }
    if (occurrences.length === 0) refuse("DBG-CRITERION-MISSING", `${options.criterion} is not stated in ${specPath} in a supported shape: ${CRITERION_SHAPES}`);
    if (occurrences.length > 1) refuse("DBG-CRITERION-AMBIGUOUS", `${occurrences.length} places in ${specPath} state ${options.criterion} (${occurrences.map((entry) => entry.shape).join(", ")}); exactly one is required`);
    const [only] = occurrences;
    if (only.endByte - only.startByte > MAX_CRITERION_BYTES) refuse("DBG-CRITERION-TOO-LONG", `${options.criterion} is ${only.endByte - only.startByte} bytes in ${specPath}; the locator span is limited to ${MAX_CRITERION_BYTES}`);
    locator = {
      schema: "pipeline.critic-criterion-locator.v1",
      sourcePath: specPath,
      sourceSha256: sha256(specBytes),
      criterionId: options.criterion,
      startByte: only.startByte,
      endByte: only.endByte,
      excerptSha256: sha256(specBytes.subarray(only.startByte, only.endByte)),
    };
    requireAcceptedCriterion(specBytes, specPath, locator, `${options.criterion} of item ${item}`, activeFeatureIdFromState(root) ?? undefined);
    itemId = `${specPath.split("/")[1]}.${item}`;
    if (!ITEM_ID.test(itemId)) refuse("DBG-ITEM-ID", `derived item id ${JSON.stringify(itemId)} does not match ${ITEM_ID}`);
  } else {
    const needle = `Original Alfred item ${item} is delivered`;
    let rows;
    try { rows = findCriterionRows(specBytes, needle); } catch { refuse("DBG-SPEC-UNREADABLE", `spec ${specPath} is not valid UTF-8`); }
    if (rows.length === 0) refuse("DBG-AC-ROW-MISSING", `no 3-column acceptance row in ${specPath} names "${needle}" (item ${item}); repair: if this is a fresh fix-wave attempt covered by an existing accepted criterion, bind that actual criterion with --criterion AC-<n> and keep its approved Spec text unchanged; otherwise obtain the missing acceptance authority through the normal design route`);
    if (rows.length > 1) refuse("DBG-AC-ROW-AMBIGUOUS", `${rows.length} acceptance rows in ${specPath} name "${needle}" (item ${item})`);
    const [idCell, criterionCell, evidenceCell] = rows[0];
    if (!isCriterionId(idCell.value)) refuse("DBG-AC-ROW-ID", `the row naming item ${item} has id cell ${JSON.stringify(idCell.value)}, not ${CRITERION_ID_FORMS}`);
    locator = {
      schema: "pipeline.critic-criterion-locator.v1",
      sourcePath: specPath,
      sourceSha256: sha256(specBytes),
      criterionId: idCell.value,
      startByte: criterionCell.startByte,
      endByte: criterionCell.endByte,
      excerptSha256: sha256(specBytes.subarray(criterionCell.startByte, criterionCell.endByte)),
    };
    requireAcceptedCriterion(specBytes, specPath, locator, `${idCell.value} of item ${item}`, activeFeatureIdFromState(root) ?? undefined);
    const itemPath = /backlog\/items\/[A-Za-z0-9][A-Za-z0-9._-]*\.md/u.exec(evidenceCell.value)?.[0];
    if (!itemPath) refuse("DBG-ITEM-EVIDENCE-MISSING", `the Evidence cell of ${idCell.value} names no backlog/items/*.md file (item ${item}); repair: put the item's backlog/items/<file>.md path in that row's Evidence cell, or file the item first (backlog/README.md) and name it there`);
    const itemBytes = readRepoFile(root, itemPath);
    if (!itemBytes) refuse("DBG-ITEM-UNREADABLE", `backlog item ${itemPath} named by ${idCell.value} is not a readable regular file`);
    const declaredId = parseAgentFrontmatter(itemBytes.toString("utf8")).id;
    itemId = declaredId;
    if (typeof declaredId !== "string" || !ITEM_ID.test(declaredId)) {
      itemId = `pipeline.${item}`;
      warnings.push({ code: "DBG-ITEM-ID-FALLBACK", path: itemPath, message: `${itemPath} has no usable id: frontmatter; fell back to ${itemId}` });
    }
  }

  // PF-47: a dispatch id that already names a governed queue row must match it; the admission would refuse
  // the drift later under another name, so the binding refuses now and names the row's exact scope.
  const row = (deps.queueRow ?? defaultQueueRow)(root, dispatchId);
  if (row && row.delivery?.status !== "unbound-legacy") {
    if (row.state !== "ready") soft("DBG-QUEUE-ROW-NOT-READY", `slice ${dispatchId} is ${row.state} in the governed queue and cannot be rebound; choose a new --dispatch-id`);
    if (row.delivery?.itemId !== itemId) soft("DBG-QUEUE-ROW-DRIFT", `slice ${dispatchId} belongs to item ${row.delivery?.itemId} in the governed queue, not ${itemId}; choose a new --dispatch-id`);
    const scope = [...(row.writeScope ?? [])].sort();
    if (JSON.stringify(scope) !== JSON.stringify(allowedPaths)) {
      const checks = scope.filter((path) => /\.test\.(?:mjs|cjs|js)$/u.test(path));
      soft("DBG-QUEUE-ROW-DRIFT", `slice ${dispatchId} has the write scope ${scope.join(", ")} in the governed queue; this call gives ${allowedPaths.join(", ")}. Rebind with exactly that scope: --check ${commandId !== null || checks.includes(check) ? check : checks[0] ?? "<one .test file of it>"} (or --check command:<registered id> for a repository without a unit-test runner) and one --path for each other path, or choose a new --dispatch-id (slice-queue.mjs cancel ${dispatchId} --reason "<why>" --class <${CANCEL_CLASSES.join("|")}> first when it still holds a successor; pick the class that says why it ends: ${CANCEL_CLASSES.map((name) => `${name} = ${CANCEL_CLASS_HELP[name]}`).join("; ")})`);
    }
  }

  // AC-175 part A (D209/D210): the bootstrap already observes continuity-source drift; a dispatch built on moved authority bytes
  // is an open recovery, not a silent pass. The same projection (observeContinuityAuthorityDrift), the same recovery, no new verb.
  // A project without a State or continuity, a malformed record, a failing observer and a current record all yield null here, so
  // none of them changes any output byte. A source that cannot be compared at all is a warning (bootstrap's fail-open reading).
  const continuityDrift = (() => {
    try { return (deps.observeContinuityDrift ?? ((rootDir) => observeContinuityAuthorityDrift({ rootDir })))(root) ?? null; } catch { return null; }
  })();
  const driftSources = continuityAuthorityDriftSources(continuityDrift);
  if (driftSources.changed.length > 0) {
    soft("DBG-CONTINUITY-AUTHORITY-DRIFT", continuityAuthorityDriftRefusalText(driftSources.changed, driftSources.unobservable));
  } else if (driftSources.unobservable.length > 0) {
    warnings.push({ code: "DBG-CONTINUITY-AUTHORITY-UNOBSERVABLE", message: `the continuity record binds digests for ${driftSources.unobservable.map((entry) => `${entry.role} ${entry.path}`).join(", ")}, which could not be compared with the checkout (missing, unsafe or not a single regular file); the dispatch was not checked against them. See the bootstrap advisory continuityAuthorityDrift` });
  }

  // D75 (A): a briefing for an item whose earlier attempt the governed queue cancelled as wrong-premise repeats that stop
  // unless it carries a recon note that corrects the premise. Other classes, other items and a repository without a queue
  // are not touched, and nothing in the output changes unless a note is given.
  const queueRows = (deps.queueRows ?? defaultQueueRows)(root) ?? [];
  const wrongPremise = queueRows
    .filter((entry) => entry?.state === "cancelled" && entry.cancelClass === "wrong-premise" && entry.delivery?.itemId === itemId && entry.id !== dispatchId)
    .map((entry) => entry.id).sort();  // K106: the duty ends once a slice of the SAME item was delivered (integrated: the lib's only completed-delivery status).
  // The integration read runs only when a wrong-premise cancel exists; any fault leaves the duty in force.
  const dutyEnded = wrongPremise.length > 0 && hasDeliveredSliceOfItem(queueRows, itemId, wrongPremise, deps.integratedSliceIds ?? defaultIntegratedSliceIds, root);
  if (wrongPremise.length > 0 && !dutyEnded) {
    const readNote = options.reconNote === undefined ? null : readRepoFile(root, options.reconNote);
    if (readNote === null || readNote.toString("utf8").trim() === "") {
      const fault = options.reconNote === undefined ? "none was given" : `${options.reconNote} is not a non-empty regular file under --root`;
      soft("DBG-RECON-REQUIRED", `slice ${dispatchId} re-dispatches item ${itemId}, whose earlier attempt ${wrongPremise.join(", ")} the governed queue cancelled as wrong-premise (${CANCEL_CLASS_HELP["wrong-premise"]}); a new briefing built on the same premise repeats that stop, so it must carry a recon note and ${fault}. repair: write a recon note (what the earlier attempt assumed, what the code or Spec actually shows, the corrected premise) under ${RECON_NOTE_PREFIXES.join(" or ")}, add it to the briefing package as "reconNote": "<repository-relative path>" (for the binding command: --recon-note <path>), and regenerate the briefing. This duty ends once a slice of item ${itemId} has been delivered (integrated into the candidate): after that no recon note is needed for this item`);
    }
  }

  // D196 (R1): warn, never refuse, when another slice of this item is started and unfinished (a running or budget-checkpointed owner).
  // D205: a started slice whose write scope is known and disjoint from this one is a parallel slice, not the owner of this outcome, so it is no warning;
  // an unknown scope or any overlap keeps the warning (the overlap itself is still refused below).
  const startedOwners = (() => { try { const found = (deps.startedOwners ?? defaultStartedOwners)(root); return Array.isArray(found) ? found : []; } catch { return []; } })()
    .filter((entry) => entry && entry.itemId === itemId && entry.dispatchId !== dispatchId && typeof entry.dispatchId === "string")
    .filter((entry) => !(Array.isArray(entry.writeScope) && entry.writeScope.length > 0 && !scopesOverlap(allowedPaths, entry.writeScope)))
    .map((entry) => entry.dispatchId).sort();
  for (const owner of startedOwners) {
    warnings.push({ code: "DBG-CHECKPOINTED-OWNER", dispatchId: owner, message: `slice ${owner} of item ${itemId} is started and not finished, so a fresh dispatch for the same outcome is the successor route. Standard procedure: read its report, grant extra calls with node <plugin>/scripts/dispatch-budget-grant.mjs --agent-id <the agent id of that run> --extra <1..40> --reason "<why>" and resume the SAME agent through the runner's continuation route (SendMessage on Claude; on a runner without a budget counter there is no grant to record, so resume it with a fresh message that restates the remaining steps). A fresh dispatch is meant only for an agent that is lost or has run itself into a corner (successor reason elephant-restart, owner-lost, context-poisoned or new-vertical-outcome). To release the slice instead: node <plugin>/scripts/slice-queue.mjs cancel ${owner} --started --reason "<why>" --class budget. When its scope must change (a check it may not touch, a path outside its scope): cancel it with --class wrong-premise instead, land the diff it left with node <plugin>/scripts/goldfish-host-commit-recover.mjs plan, then brief the successor under a new id` });
  }

  // D76: the write scope is admitted only when it is disjoint from every other running dispatch of this checkout. The check
  // dependencies of this binding are its allowed paths (assertBindingInvariants), so one scope test covers both clauses.
  const others = (deps.runningDispatches ?? ((dir) => defaultRunningDispatches(dir, deps)))(root).filter((entry) => entry.dispatchId !== dispatchId);
  const unreadable = others.filter((entry) => !Array.isArray(entry.writeScope) || entry.writeScope.length === 0);
  for (const entry of others) {
    if (unreadable.includes(entry)) continue;
    const pairs = [];
    for (const path of allowedPaths) for (const theirs of entry.writeScope) if (scopesOverlap([path], [theirs])) pairs.push(path === theirs ? path : `${path} (against ${theirs})`);
    if (pairs.length === 0) continue;
    soft("DBG-SCOPE-OVERLAP", `the write scope of ${dispatchId} overlaps the write scope of running dispatch ${entry.dispatchId} (${entry.record ?? "open dispatch record"}, owner ${entry.verdict ?? "unknown"}) on ${pairs.join(", ")}; two dispatches writing the same paths in one checkout overwrite each other. repair, one of: bind this dispatch with a write scope disjoint from ${entry.dispatchId} (drop or narrow the overlapping --path); wait until ${entry.dispatchId} has a terminal dispatch record and bind again; if ${entry.dispatchId} is abandoned, finalize its record with a terminal outcome through the sanctioned dispatch-record writer; or run this dispatch in its own worktree`);
  }
  if (unreadable.length > 0) {
    warnings.push({ code: "DBG-RUNNING-SCOPE-UNKNOWN", message: `the write scope of running dispatch(es) ${unreadable.map((entry) => entry.dispatchId).join(", ")} could not be read (no governed queue row and no generated briefing under scratch/), so this binding was not checked against them; confirm the scopes are disjoint before dispatching` });
  }

  // PF-61: a background Goldfish whose host commit failed at SubagentStop left a diagnostic nobody else reads (SubagentStop
  // surfaces no stderr). Non-blocking: never refuses and never deletes the file; the next successful completion removes it.
  const stopFailures = (deps.stopFailures ?? defaultStopFailures)(root);
  const stopEntries = (Array.isArray(stopFailures) ? stopFailures : [])
    .filter((entry) => entry && typeof entry === "object" && entry.schema === STOP_FAILURE_SCHEMA && typeof entry.dispatchId === "string" && typeof entry.code === "string")
    .sort((a, b) => String(a.observedAt ?? "").localeCompare(String(b.observedAt ?? "")) || a.dispatchId.localeCompare(b.dispatchId));
  // W7 (PO 2026-10-30): a routine must be used, not only present. The settled pending states of finished dispatches make every authority
  // scan walk them and keep the stop-failure rule from retiring records; the typed step below is the routine-repair heal that clears both.
  // Read-only: this build never runs it.
  const settledPreview = (() => {
    try {
      const found = (deps.settledPending ?? readSettledPendingPreview)(root);
      return found && Number.isSafeInteger(found.settledCount) && found.settledCount >= 0 && Array.isArray(found.leavingDispatchIds) ? found : null;
    } catch { return null; }
  })();
  const leavingIds = new Set(settledPreview?.leavingDispatchIds ?? []);
  const leavingEntries = stopEntries.filter((entry) => leavingIds.has(entry.dispatchId));
  let preDispatch = null;
  if (settledPreview !== null && (settledPreview.settledCount > 0 || leavingEntries.length > 0)) {
    const argv = ["node", fileURLToPath(new URL("./routine-repair.mjs", import.meta.url)), "run", "heal", "--root", root, "--reason", "retire settled pending states before dispatch"];
    preDispatch = [{ kind: "routine-repair", argv, why: `${settledPreview.settledCount} settled pending states, ${leavingEntries.length} stop-failure records` }];
    // C29 (Glossover K-26): the printed command is copied into a shell, so every argument that is not a plain word is single-quoted
    // (the reason has spaces; a bare join split it and routine-repair refused with RR-ARGS).
    const shellWord = (value) => (/^[A-Za-z0-9_./:=@%+,-]+$/u.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);
    warnings.push({ code: "DBG-SETTLED-PENDING-HEAL", message: `${settledPreview.settledCount} settled pending states and ${leavingEntries.length} stop-failure record(s) of settled dispatches remain; run before dispatching: ${argv.map(shellWord).join(" ")}` });
  }
  for (const entry of stopEntries.filter((row) => !leavingIds.has(row.dispatchId) || preDispatch === null)) {
    const name = typeof entry.file === "string" && entry.file !== "" ? entry.file : `stop-failure-${entry.dispatchId}.json`;
    warnings.push({ code: "DBG-HOST-COMMIT-STOP-FAILURE", dispatchId: entry.dispatchId, path: `${[STOP_FAILURE_DIR, STOP_FAILURE_LEGACY_DIR].map((parts) => parts.join("/")).find((rel) => rel === entry.directory) ?? STOP_FAILURE_DIR.join("/")}/${name}`, message: `background Goldfish ${entry.dispatchId} ended without a host commit (${entry.code}, status ${entry.status}, candidate ${entry.commit}, observed ${entry.observedAt}, ${stopFailureCauseText(entry)}); verify its diff, run the recovery plan command, apply with --expect-sha256, then rebuild (a hand commit draws a Critic warning); the diagnostic is removed by the next successful completion`, recovery: ["node", fileURLToPath(new URL("./goldfish-host-commit-recover.mjs", import.meta.url)), "plan", "--root", root, "--dispatch-id", entry.dispatchId] });
  }

  // Agent definition: effort, model alias and the maxTurns cliff.
  const resolved = resolveAgentModel(agentType, { agentsDir });
  if (!resolved) refuse("DBG-AGENT-UNRESOLVED", `no agent definition with a model for ${agentType} under the plugin agents directory`);
  if (typeof resolved.effort !== "string" || resolved.effort === "") refuse("DBG-AGENT-UNRESOLVED", `agent definition ${agentType} declares no effort`);
  // The check protects one thing: the briefed model must be the family the dispatch will really run (MP-29: only the
  // tool-layer `model` parameter of the dispatch call selects it; this flag states and checks the briefed id, nothing more,
  // and no effect on a Codex dispatch beyond that is claimed). Claude: the alias family of the agent definition. Codex: the
  // agent definition's alias is a Claude concept, so the id is checked against the model the Codex route yields for the role.
  let codexRoute = null;
  let modelExceptionUse = null;
  if (runner === "codex") {
    const taskRoute = DUTY_ROUTE_OF_AGENT[agentType];
    codexRoute = (deps.codexRoute ?? defaultCodexRoute)(taskRoute, root);
    if (!codexRoute || codexRoute.state === "unavailable" || typeof codexRoute.selector?.value !== "string") {
      refuse("DBG-MODEL-ROUTE-UNAVAILABLE", `the Codex route ${taskRoute} for ${agentType} is ${codexRoute?.state === "unavailable" ? "unavailable" : "not registered"} in the runner profile registry, so model id ${modelId} cannot be checked against it; repair: pick the --agent-type whose Codex route is available (${Object.entries(DUTY_ROUTE_OF_AGENT).map(([type, route]) => `${type} = ${route}`).join(", ")}; \`node <plugin-root>/scripts/model-role-dispatch-select.mjs --repo-root <repo> --runner codex --task-route ${taskRoute}\` shows the route), or dispatch with --runner claude`);
    }
    const expected = codexRoute.selector.value;
    const matches = codexRoute.selector.kind === "alias" ? modelBelongsToFamily(modelId, expected) : modelId === expected;
    if (!matches) {
      refuse("DBG-MODEL-FAMILY", `model id ${modelId} is not the model the Codex route ${taskRoute} selects for ${agentType} (${expected}); repair: pass --model-id ${expected} together with --runner codex, or omit --runner for a Claude dispatch`);
    }
  } else if (runner === "antigravity") {
    const taskRoute = DUTY_ROUTE_OF_AGENT[agentType];
    const expected = (deps.antigravityRoute ?? defaultAntigravityRoute)(taskRoute, root);
    if (typeof expected !== "string" || !ANTIGRAVITY_NATIVE_MODELS.includes(expected)) {
      refuse("DBG-MODEL-ROUTE-UNAVAILABLE", `the Antigravity route ${taskRoute} for ${agentType} is not registered in the runner profile registry, so model id ${modelId} cannot be checked against it; repair: pick the --agent-type whose Antigravity route is registered (${Object.entries(DUTY_ROUTE_OF_AGENT).map(([type, route]) => `${type} = ${route}`).join(", ")}), or dispatch with --runner claude`);
    }
    if (modelId !== expected) {
      refuse("DBG-MODEL-FAMILY", `model id ${modelId} is not the Antigravity native model alias the route ${taskRoute} selects for ${agentType} (${expected}); the accepted Antigravity aliases are ${ANTIGRAVITY_NATIVE_MODELS.join(", ")} (a Claude or Codex model id belongs to --runner claude or --runner codex); repair: pass --model-id ${expected} together with --runner antigravity, or omit --runner for a Claude dispatch`);
    }
  } else if (OTHER_PROVIDER_MODEL.test(modelId)) {
    // C23 (draft ADR "a project's pipeline.user.yaml owns its routing", decision 5): the Claude runner takes any model the project
    // configures, so only a model of another provider's family is refused: that is a wrong runner, not a configuration choice.
    const forms = acceptedFamilyForms(resolved.model);
    const accepted = forms === null ? "" : ` (for the ${resolved.model} family: accepted prefixes ${forms.prefixes.map((prefix) => `\`${prefix}\``).join(", ")}; for example \`${forms.example}\`)`;
    refuse("DBG-MODEL-FAMILY", `model id ${modelId} is a model of another provider's family, not a Claude model id or alias, and agent definition ${agentType} declares the ${resolved.model} family; repair: pass a Claude --model-id${accepted} (the id the dispatch will really run: the tool-layer \`model\` parameter of the dispatch call selects it, MP-29), or pass the --agent-type whose definition declares the family you mean (${AGENT_TYPES.join(", ")}); or pass --runner codex for a Codex dispatch (its model is then checked against the Codex route)${/^gemini/iu.test(modelId) ? `; a Gemini id belongs to an Antigravity dispatch: pass --runner antigravity with an alias of its route (${ANTIGRAVITY_NATIVE_MODELS.join(", ")}; the generated briefing is then the packet Prompt of the prepare request, references/antigravity-native-dispatch.md)` : ""}`);
  } else if (!modelBelongsToFamily(modelId, resolved.model)) {
    // C30G-M16: a model no configured route selects is admitted when a LIVE PO model exception names it (read-only here: the briefing never consumes; the
    // dispatch guard does, when it admits the dispatch). The generated briefing then says so in its dispatch metadata, so the Goldfish and the audit see it.
    const exceptionDecision = (deps.evaluateModel ?? evaluateDispatchModel)({ root, runner: "claude", subagentType: `pipeline-core:${agentType}`, model: modelId, dispatchId, dispatchKey: dispatchId, warn: () => {} });
    modelExceptionUse = exceptionDecision?.ok === true && exceptionDecision.exceptionUse ? exceptionDecision.exceptionUse : null;
    warnings.push(modelExceptionUse === null
      ? { code: "DBG-MODEL-DIFFERS-FROM-AGENT", message: `model id ${modelId} is not of the ${resolved.model} family that agent definition ${agentType} declares; it is admitted because the configuration names it, and the tool-layer \`model\` parameter of the dispatch call selects it (MP-29)` }
      : { code: "DBG-MODEL-EXCEPTION", message: `model id ${modelId} is not of the ${resolved.model} family that agent definition ${agentType} declares and no configured route selects it; it is admitted under the PO model exception ${modelExceptionUse.id} (alias ${modelExceptionUse.model}, requested by the PO at ${modelExceptionUse.requestedAt}, ${modelExceptionUse.by}); the tool-layer \`model\` parameter of the dispatch call selects it (MP-29) and the dispatch guard consumes the exception when it admits the dispatch` });
  }
  // The effort the run is briefed with: the Codex route's own effort for a Codex dispatch (the agent definition's effort is the Claude one).
  // Claude (C23): the configured route's effort for the duty is the briefed effort and the dispatch call carries it as the Agent tool's
  // per-invocation `effort` (it overrides the frontmatter field). A frontmatter effort that differs is a warning, not a refusal; an explicit
  // MP-05/MP-07 escalation above the route still records the frontmatter pin. An unreadable route keeps the frontmatter effort and says so.
  let effort = typeof codexRoute?.effort === "string" && codexRoute.effort !== "" ? codexRoute.effort : resolved.effort;
  let claudeRouteDuty = null;
  if (effortEscalation !== undefined && !EFFORT_ESCALATION_ACTS.includes(effortEscalation)) {
    refuse("DBG-EFFORT-ESCALATION-UNKNOWN", `--effort-escalation ${JSON.stringify(effortEscalation)} is not a recognised escalation act; repair: pass --effort-escalation ${EFFORT_ESCALATION_ACTS.join(" or ")} (the model-policy act that authorises the above-route effort; in a briefing package the key "effortEscalation"), or omit it`);
  }
  // Antigravity: the agent definition's effort is the briefed effort (no Antigravity effort is selectable; the Claude route is not read).
  if (runner === "claude") {
    const taskRoute = DUTY_ROUTE_OF_AGENT[agentType];
    const route = (deps.claudeRoute ?? defaultClaudeRoute)(taskRoute, root);
    const routeEffort = route && route.state !== "unavailable" && typeof route.effort === "string" && route.effort !== "" ? route.effort : null;
    if (routeEffort === null) {
      warnings.push({ code: "DBG-EFFORT-ROUTE-UNKNOWN", message: `the Claude route ${taskRoute} for ${agentType} could not be read from the runner profile registry, so the effort ${resolved.effort} of the agent definition was not checked against the configured route` });
    } else if (routeEffort === resolved.effort) {
      claudeRouteDuty = taskRoute;
    } else if (effortEscalation !== undefined && (EFFORT_RANK[resolved.effort] ?? 0) > (EFFORT_RANK[routeEffort] ?? Infinity)) {
      claudeRouteDuty = taskRoute;
      warnings.push({ code: "DBG-EFFORT-ESCALATION", message: `${effortEscalation} escalation: agent definition ${agentType} pins effort ${resolved.effort}, above the ${routeEffort} the configured Claude route ${taskRoute} selects; the binding records ${resolved.effort}, the effort the run will really get` });
    } else {
      // C23 (draft ADR "a project's pipeline.user.yaml owns its routing", decision 6): the configured effort is admitted, never refused.
      // The generated dispatch call carries it as the Agent tool's per-invocation `effort`, which overrides the frontmatter field.
      claudeRouteDuty = taskRoute;
      effort = routeEffort;
      warnings.push({ code: "DBG-EFFORT-ROUTE-DIFFERS", message: `agent definition ${agentType} pins effort ${resolved.effort} but the configured Claude route ${taskRoute} selects effort ${routeEffort}; the binding records ${routeEffort} and the dispatch call carries it as the Agent tool's effort parameter (MP-29). A host older than Claude Code v2.1.292, or one with CLAUDE_CODE_EFFORT_LEVEL set, runs another effort (the frontmatter ${resolved.effort} at most): the SubagentStop observation reports the effort that really ran, and unobserved when the host reports none. To make the agent definition agree, align the effort of agents/${agentType}.md with the route` });
    }
  }
  let maxTurns;
  try { maxTurns = Number.parseInt(parseAgentFrontmatter(readFileSync(resolve(agentsDir, `${agentType}.md`), "utf8")).maxTurns, 10); } catch { maxTurns = NaN; }
  if (!Number.isSafeInteger(maxTurns)) refuse("DBG-AGENT-UNRESOLVED", `agent definition ${agentType} declares no integer maxTurns`);
  const budget = toolBudgetFor(agentType, maxTurns);
  const budgetEnforcement = budgetEnforcementFor(runner);
  if (budgetEnforcement !== "enforced") warnings.push({ code: "DBG-BUDGET-UNENFORCED", runner, budgetEnforcement, message: `${runner} has no tool-call counter: the briefing's cap is self-policed and no hook stops the agent at ${budget.budget} calls (a measured Codex child payload would be needed to build one); plan the slice size and the hand-back checkpoint accordingly` });

  // The ruleset identity. The host only format-checks `rulesetSha` (64 hex) and copies it into its
  // receipt and the dispatch record, so a lesser-but-real identity of the same kind is admissible when
  // the loaded one is unavailable (it is, for a Claude local-development install: the preflight derives
  // a loaded identity only from a self-application checkout, a verified receipt or a Codex registry
  // binding). Order: loaded, installed, content hash of the loaded plugin root. Each fallback warns.
  let observation;
  let observationFault = null;
  const observeOnce = () => {
    observationFault = null;
    try { observation = observePreflight(preflightInputFor(runner, root)); } catch (error) { observation = undefined; observationFault = error?.code ?? "observer-threw"; }
  };
  observeOnce();
  let identity = observation?.rulesetSource?.loadedIdentity;
  let identityStatus = observationFault ?? (identity ? String(identity.status) : "absent");
  let rulesetSha = null;
  let rulesetFallback = null;
  let rulesetIdentitySource = "loaded";
  let rulesetFallbackIsWarning = false;
  // K12: a lock-held registry is a transient state, never a reason to settle for a lesser identity. Before any
  // fallback the lock is observed; a live or unjudgeable holder is waited for (bounded), the preflight is
  // observed again once it clears, and a lock that stays held is refused typed, naming the holder and the retry.
  if (!(identityStatus === "available" && typeof identity?.value === "string" && SHA.test(identity.value))) {
    const lockOf = deps.registryLock ?? defaultRegistryLock;
    const pause = deps.pause ?? sleepMs;
    const now = deps.now ?? Date.now;
    const deadline = now() + REGISTRY_LOCK_WAIT_MS;
    let lock = lockOf(root);
    let waited = false;
    while ((lock?.status === "held" && lock.owner !== "dead") && now() < deadline) { pause(50); waited = true; lock = lockOf(root); }
    if (lock?.status === "held") {
      const holder = lock.pid === null || lock.pid === undefined ? "an owner it does not record" : `pid ${lock.pid}`;
      refuse("DBG-RULESET-LOCK-HELD", `the session-authority registry lock is held by ${holder} (${lock.owner}, for ${lock.ageSeconds}s) and no fallback ruleset identity is taken while it is (preflight status: ${identityStatus}); repair: ${lock.owner === "dead"
        ? "the owner is gone, so no wait will clear this: run `node <plugin-root>/scripts/session-authority-repair.mjs heal --root <repo>` (it retires a lock whose owner is provably gone), then retry this command"
        : "this start was not consumed: dispatch starts go one after another, so retry this command (send the same prompt again) after the running start has settled; to wait longer run `node <plugin-root>/scripts/session-authority-repair.mjs wait --root <repo> --timeout 120`; if the owner cannot be judged run `... release-lock --root <repo> --no-pipeline-running --reason \"<why>\"`"}`);
    }
    if (waited || observationFault === "SDC-LOCK-HELD") {
      observeOnce();
      identity = observation?.rulesetSource?.loadedIdentity;
      identityStatus = observationFault ?? (identity ? String(identity.status) : "absent");
      if (observationFault === "SDC-LOCK-HELD") refuse("DBG-RULESET-LOCK-HELD", `the session-authority registry lock was still contended when the ruleset identity was read again, so no fallback identity is taken; repair: retry this command`);
    }
  }
  if (identityStatus === "available" && typeof identity?.value === "string" && SHA.test(identity.value)) rulesetSha = identity.value;
  else {
    const installed = observation?.rulesetSource?.installedIdentity;
    if (installed?.status === "available" && typeof installed.value === "string" && SHA.test(installed.value)) {
      rulesetSha = installed.value;
      rulesetFallback = "installedIdentity.value of the preflight ruleset source";
      rulesetFallbackIsWarning = true; // a recorded identity, not proven to be the loaded plugin's own
    } else if (typeof observation?.pluginRoot === "string" && observation.pluginRoot !== "") {
      try {
        const snapshot = snapshotPluginRoot(observation.pluginRoot);
        if (typeof snapshot?.contentSha256 === "string" && SHA.test(snapshot.contentSha256)) {
          rulesetSha = snapshot.contentSha256;
          rulesetFallback = "content hash of the loaded plugin root (snapshotPhysicalPluginRoot, lib/public-core-observation.mjs)";
        }
      } catch { /* no source exists: refused below */ }
    }
    // The content hash of the loaded plugin root is a deterministic identity of that plugin (the only one a local-development
    // install has): informational via `rulesetIdentitySource`, no warning. Only the lesser installed identity still warns.
    if (rulesetFallback) rulesetIdentitySource = rulesetFallback;
    if (rulesetFallback && rulesetFallbackIsWarning) warnings.push({ code: "DBG-RULESET-FALLBACK", source: rulesetFallback, message: `the loaded ruleset identity is ${identityStatus}; used the ${rulesetFallback}` });
  }
  if (rulesetSha === null) {
    refuse("DBG-RULESET-UNAVAILABLE", `the loaded ruleset identity is not available (status: ${identityStatus}) and no installed identity or plugin-root content hash exists to fall back to`);
  }
  const rulesetVersion = observation.rulesetSource?.selectedPlugin?.version;
  const pipelineVersion = typeof rulesetVersion === "string" && rulesetVersion !== "" ? rulesetVersion : null;

  // Candidate: HEAD of --root, read-only.
  let candidateCommit;
  let candidateTree;
  try {
    candidateCommit = String(git(root, ["rev-parse", "HEAD"])).trim();
    candidateTree = String(git(root, ["rev-parse", "HEAD^{tree}"])).trim();
  } catch { refuse("DBG-GIT-HEAD", "git rev-parse HEAD failed under --root"); }
  if (!OID.test(candidateCommit) || !OID.test(candidateTree)) refuse("DBG-GIT-HEAD", "git returned a malformed commit or tree id");
  if (maintenance) {
    const identity = parseMaintenanceCheckSpelling(check);
    if (identity === null) soft("DBG-MAINTENANCE-CHECK", `check ${check} is not a maintenance check: a .test file, command:<id> or ${CONFIGURED_VERIFY_CHECK}`);
    else maintenanceReadiness(root, identity, { commit: candidateCommit, tree: candidateTree }, deps, soft);
  }
  try {
    if (String(git(root, ["status", "--porcelain", "--", specPath])).trim() !== "") {
      warnings.push({ code: "DBG-SPEC-UNCOMMITTED", path: specPath, message: `${specPath} differs from HEAD; the locator hashes the working-tree bytes, not the candidate's` });
    }
  } catch { warnings.push({ code: "DBG-SPEC-STATE-UNKNOWN", path: specPath, message: `git status failed for ${specPath}` }); }

  // Protected surface: a warning per matching path, naming the rule.
  const baseline = resolveBaseline({ rootDir: root });
  if (baseline?.status !== "ready") {
    warnings.push({ code: "DBG-BASELINE-UNAVAILABLE", message: "the protected baseline could not be resolved; no path was checked against it" });
  } else {
    for (const path of allowedPaths) {
      const rule = protectedBaselineRuleFor(baseline.entries, path);
      if (rule) warnings.push({ code: "DBG-PROTECTED-PATH", path, ruleId: rule.id, message: `${path} matches protected-baseline rule ${rule.id}` });
    }
  }

  const declaredDiff = classifyCriticChangedPaths(allowedPaths);
  const binding = {
    schema: NATIVE_GOLDFISH_ITEM_BRIEFING_SCHEMA,
    dispatchId,
    candidateCommit,
    candidateTree,
    runner,
    role: `pipeline-core:${agentType}`,
    agentType,
    model: modelId,
    effort,
    rulesetSha,
    allowedPaths,
    criticDecision: {
      schema: "pipeline.critic-required-decision.v1",
      trigger: {
        schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
        // C29 (Glossover K-29): guardrails and security are derived from the allowed paths with the classifier the host checks
        // the real diff with (criticDecisionPathFinding), so a write scope under docs/security/** or an auth path is never under-declared.
        diff: { mechanical: false, architecture: true, guardrails: declaredDiff.guardrails, security: declaredDiff.security },
      },
      appliedRow: "T1",
    },
    itemDelivery: {
      schema: "pipeline.item-delivery-briefing.v1",
      sliceId: dispatchId,
      itemId,
      ...(maintenance ? { maintenance: { schema: MAINTENANCE_BINDING_SCHEMA } } : { criterionLocator: locator }),
      checks: [!calibrationBound
        ? { id: `${dispatchId.toLowerCase()}-check`, path: checkFile, ...(documentPath === null ? {} : { document: documentPath }), dependencies: [...allowedPaths] }
        : { id: `${dispatchId.toLowerCase()}-check`, path: commandCheckPath, ...(configuredVerify ? { verify: "configured" } : { command: commandId }), dependencies: [...new Set([...allowedPaths, commandCheckPath])].sort() }],
    },
  };
  assertBindingInvariants(binding);
  // The host's Codex-native v3 shape names the agent by `nativeAgentType: "worker"` instead of `agentType` (the host derives
  // the agent type from the role); the Claude shape is serialised exactly as before.
  const serialised = runner === "codex"
    ? Object.fromEntries(Object.entries(binding).map(([key, value]) => (key === "agentType" ? ["nativeAgentType", "worker"] : [key, value])))
    : binding;

  const block = `${BLOCK_OPEN}\n${JSON.stringify(serialised)}\n${BLOCK_CLOSE}`;
  const field6 = [
    `- Ruleset: ${rulesetVersion ? `\`${rulesetVersion}\` · ` : ""}content identity \`${rulesetSha}\`${rulesetFallback ? ` (fallback: ${rulesetFallback})` : ""}.`,
    runner === "codex"
      ? `- Model/effort: \`${modelId}\` / ${effort} (${agentType}; Codex route \`${DUTY_ROUTE_OF_AGENT[agentType]}\`).`
      : runner === "antigravity"
        ? `- Model/effort: \`${modelId}\` / ${effort} (${agentType}; Antigravity native model alias, route \`${DUTY_ROUTE_OF_AGENT[agentType]}\`, route model \`${(deps.antigravityRouteModel ?? defaultAntigravityRouteModel)(DUTY_ROUTE_OF_AGENT[agentType], root) ?? "not registered"}\`).`
        : `- Model/effort: \`${modelId}\` / ${effort} (${agentType}; agent definition alias \`${resolved.model}\`${claudeRouteDuty === null ? "" : `; Claude route \`${claudeRouteDuty}\``}).`,
    ...(modelExceptionUse === null ? [] : [`- model exception: ${modelExceptionUse.model}, requested by the PO at ${modelExceptionUse.requestedAt} (${modelExceptionUse.by}); no configured route selects this model, it changes only the model of this dispatch, and the exception store (\`list\`) is the audit source.`]),
    `- Tier: ${agentType}. Worktree: {{WORKTREE}}.`,
    // PF-42: governed item admission reads these two lines (parseDispatchSlice); the skeleton carries them.
    `- Slice: ${dispatchId}`,
    `- Write scope: ${allowedPaths.join(", ")}`,
    // 17 (runner neutrality): only the Claude route counts a child's tool calls (hooks/guard-dispatch-budget.mjs). Another runner's briefing
    // says so in a machine-readable line, so the cap is a limit the agent polices itself on, never one described as counted.
    `- **Tool budget (${budgetEnforcement === "enforced" ? "TB-09, hard cap" : `TB-09, self-policed on ${runner}`}):** ≤${budget.budget} tool uses (min(tier cap ${budget.tierCap}, maxTurns ${maxTurns} - 15)). 80 % checkpoint at about call ${budget.checkpoint}: stop editing and end the turn with an interim report naming what remains.`,
    ...(budgetEnforcement === "enforced" ? [] : [`- **Budget enforcement:** \`${budgetEnforcement}\` -- no hook on ${runner} counts your tool calls and none will stop you at the cap, so count them yourself, checkpoint at about call ${budget.checkpoint}, and hand back with a continuation card; a message that tells you to continue is not a grant.`]),
  ];
  const skeleton = [
    block, "", NATIVE_GOLDFISH_HOST_DIRECTIVE, "",
    `## Briefing ${dispatchId}: {{TITLE}}`, "",
    "### 1. Goal", "", "{{GOAL}}", "",
    "### 2. Context files", "", ...architectureContextLines(root, allowedPaths, deps.loadMapBundle), ...specAddendumContextLines(root, specPath), "", "{{CONTEXT_FILES}}", "",
    "### 3. DoD checks", "", "{{DOD_CHECKS}}", "",
    "### 4. Forbidden", "", "{{FORBIDDEN}}", "",
    "### 5. Stop conditions", "", "{{STOP_CONDITIONS}}", "",
    "### 6. Dispatch metadata", "", ...field6, "",
  ].join("\n");

  // Self-check: the host's own parser must accept exactly what is about to be handed out.
  if (skeleton.split(BLOCK_OPEN.slice(0, BLOCK_OPEN.lastIndexOf(":v") + 2)).length !== 2) refuse("DBG-SELFCHECK-MARKER", "the skeleton must contain the binding opening marker exactly once");
  // The host parser admits only claude and codex runners by default (the Claude and Codex host paths rely on that); the generator opts in to
  // antigravity so every field of an Antigravity skeleton is checked by the same parser as for Claude.
  const parsed = parseNativeGoldfishBriefing(skeleton, { runners: RUNNERS });
  if (!parsed.ok) refuse("DBG-SELFCHECK-PARSE", `the host parser rejects the generated skeleton: ${parsed.code}`);
  const { criticDecision: _decision, ...parsedAll } = parsed.binding;
  // The host adds `agentType` and `adapterVersion` to a Codex-native binding it reads back; neither is in the block.
  const { agentType: _derived, adapterVersion: _adapter, ...parsedCodex } = parsedAll;
  const parsedRest = runner === "codex" ? parsedCodex : parsedAll;
  const { criticDecision: _own, ...ownRest } = serialised;
  if (JSON.stringify(parsedRest) !== JSON.stringify(ownRest)) refuse("DBG-SELFCHECK-PARSE", "the host parser read back a different binding than was generated");
  const named = parseDispatchSlice(skeleton);
  if (named.sliceId !== dispatchId || JSON.stringify(named.writeScope) !== JSON.stringify([...allowedPaths])) refuse("DBG-SELFCHECK-SLICE", "the admission parser reads a different slice or write scope from the generated skeleton");

  // A Codex result carries `agentType` beside `nativeAgentType`, as the host's read-back does (renderGoldfishBriefing reads it).
  return { schema: DISPATCH_BINDING_SCHEMA, ok: true, block, binding: runner === "codex" ? { ...serialised, agentType } : binding, budgetEnforcement, skeleton, warnings, pipelineVersion, rulesetIdentitySource, ...(preDispatch === null ? {} : { preDispatch }) };
}

const BUILD_FLAGS = Object.freeze({ "--root": "root", "--package": "package", "--out": "out" });

/** `build --package <repo-relative json> [--out scratch/<file>.md] [--root <dir>]`; the same strict flag rules as `binding`. */
export function parseBuildArgv(argv) {
  const values = {};
  for (let index = 1; index < argv.length; index++) {
    const token = argv[index];
    if (typeof token !== "string" || !Object.hasOwn(BUILD_FLAGS, token)) refuse("DBG-FLAG-UNKNOWN", `unknown build argument ${JSON.stringify(token)}; build takes --package, --out and --root`);
    const value = argv[index + 1];
    if (typeof value !== "string" || value === "" || value.startsWith("--")) refuse("DBG-FLAG-VALUE", `flag ${token} needs a value`);
    index++;
    const key = BUILD_FLAGS[token];
    if (Object.hasOwn(values, key)) refuse("DBG-FLAG-REPEATED", `flag ${token} may be given once`);
    values[key] = value;
  }
  if (values.package === undefined) refuse("DBG-FLAG-MISSING", "required flag --package is missing; repair: name the package JSON file, repository-relative");
  if (!validRepoPath(values.package)) refuse("DBG-PATH-INVALID", `package path ${JSON.stringify(values.package)} must be repository-relative without .., ., .git or backslash segments`);
  if (values.out !== undefined && (!validRepoPath(values.out) || !values.out.startsWith("scratch/") || !values.out.endsWith(".md"))) {
    refuse("DBG-PATH-INVALID", `--out ${JSON.stringify(values.out)} must be a repository-relative scratch/<name>.md path; repair: write the briefing under scratch/`);
  }
  return values;
}

// M1.4 (candidate 19): the exact files an owned-path scope holds today. A scope is a pattern (`src/core/**`), a binding lists EXACT files,
// so the fixed directory prefix of each pattern is listed and the files are kept that the same matcher the cut uses (scopesOverlap) accepts.
const SCOPE_META = /[*?[\]{}()|^$\\+!]/u;
const MODULE_EXPANSION_LIMIT = 4096;
function expandModuleScope(root, writeScope) {
  const found = new Set();
  for (const pattern of writeScope) {
    const fixed = [];
    for (const part of pattern.split("/")) { if (SCOPE_META.test(part)) break; fixed.push(part); }
    const prefix = fixed.join("/");
    if (prefix === "" || !validRepoPath(prefix)) continue;
    const listed = listDirectoryFiles(root, prefix, MODULE_EXPANSION_LIMIT);
    if (listed !== null) { for (const file of listed) found.add(file); continue; }
    try { if (lstatSync(resolve(root, prefix)).isFile()) found.add(prefix); } catch { /* a scope with no file today contributes nothing */ }
  }
  return [...found].filter((file) => scopesOverlap([file], writeScope)).sort();
}

/**
 * M1.4: a package that names a module of the approved architecture design gets its write scope from the module cut and the cut is enforced
 * at dispatch time (lib/module-dispatch-scope.mjs; no second implementation). Returns the package with `paths` filled and the warnings; a
 * package without a module reference is returned untouched. Throws BriefingPackageRefusal with the typed code and the repair.
 */
function resolveModulePackage(root, pkg, deps) {
  if (pkg.module === undefined) return { pkg, warnings: [] };
  const read = readPrdModules(root, pkg.modulePlan);
  if (!read.ok) throw new BriefingPackageRefusal(read.code, read.message);
  let integrated = [];
  try {
    const ids = (deps.integratedSliceIds ?? defaultIntegratedSliceIds)(root);
    if (Array.isArray(ids) || ids instanceof Set) integrated = [...ids];
  } catch { integrated = []; }
  // G20-65: a `document:<path>` check declares the document itself; the module cut judges the form (documentation-only, owned).
  const checkFile = pkg.check.startsWith(DOCUMENT_CHECK_PREFIX) ? pkg.check.slice(DOCUMENT_CHECK_PREFIX.length) : pkg.check;
  const declared = [...(pkg.paths ?? []), ...(pkg.newFiles ?? []), ...(pkg.check.startsWith(COMMAND_CHECK_PREFIX) ? [] : [checkFile])];
  const input = { modules: read.modules, moduleId: pkg.module, integratedSliceIds: integrated };
  const checked = moduleDispatchScope({ ...input, check: pkg.check, ...(declared.length === 0 ? {} : { paths: declared }) });
  if (!checked.ok) throw new BriefingPackageRefusal(checked.code, checked.message);
  // G20-59: the wave order tracks a module by its slice id; a dispatch under another id is delivered and integrated, but the
  // modules waiting for it stay blocked, and the only way out was a second dispatch of the whole module.
  if (!deliversModuleSlice(pkg.id, checked.sliceId, checked.planSliceIds)) {
    throw new BriefingPackageRefusal("DBG-MODULE-SLICE-ID", `dispatch id ${JSON.stringify(String(pkg.id).slice(0, 64))} does not name the slice of module ${pkg.module}; the wave order tracks this module as ${checked.sliceId}, so a delivery under another id never releases the modules that wait for it; repair: set "id" to ${checked.sliceId} (a further attempt on the same module: ${checked.sliceId}-r2, -r3, ...), then build again`);
  }
  // G20-65: the binding learns from the cut that the module is documentation-only (the generator itself cannot see the module).
  const withDocumentation = (value) => (checked.documentationOnly === true ? { ...value, documentationModule: pkg.module } : value);
  const specBytes = (() => { try { return readRepoFile(root, pkg.spec); } catch { return null; } })();
  const vertical = verticalSliceFirstWarning({ moduleId: pkg.module, moduleCount: read.modules.length, planSliceIds: checked.planSliceIds, integrated,
    specText: specBytes === null ? null : specBytes.toString("utf8") });
  const verticalWarnings = vertical === null ? [] : [vertical];
  if (pkg.paths !== undefined) return { pkg: withDocumentation(pkg), warnings: verticalWarnings };
  const derived = declared.length === 0 ? checked : moduleDispatchScope(input);
  const files = expandModuleScope(root, derived.writeScope);
  if (files.length === 0 && (pkg.newFiles ?? []).length === 0) {
    throw new BriefingPackageRefusal("DBG-MODULE-SCOPE-EMPTY", `module ${pkg.module} owns ${derived.writeScope.join(", ")}, which holds no file today, so the derived write scope is empty and a write scope is a list of exact files; repair: list the files the dispatch creates under "newFiles", or declare "paths"`);
  }
  return {
    pkg: withDocumentation({ ...pkg, paths: files }),
    warnings: [{ code: "DBG-MODULE-SCOPE-DERIVED", moduleId: pkg.module, ownedPaths: derived.writeScope, files, message: `the write scope of module ${pkg.module} (${derived.writeScope.join(", ")}) is listed as the ${files.length} regular file(s) it holds now. A file created there later is outside the scope; add it under "newFiles" in a new briefing, never by widening the match` }, ...verticalWarnings],
  };
}

/**
 * C28-PLAN-GATES (AC-108; Codex and WSL greenfield 2026-11): the Spec's plan is sliced vertical first (kickoff-design.md), yet the dispatches went
 * module by module and nothing noticed. PO decision 2026-11-10: a WARNING only, never a refusal. The measurable signal the Pipeline already holds,
 * and nothing more: this is a module dispatch, the design has two or more modules, the Spec names at least one user journey (a criterion with
 * `Journeys:` and `Asserts:`), and no integrated dispatch outside the module cut exists yet. It is a proxy: the Spec has no field that names the
 * planned thin path, so a design that deliberately builds a foundation module first is told it may ignore the warning. Pure; null when it does not apply.
 */
export function verticalSliceFirstWarning({ moduleId, moduleCount, planSliceIds, integrated, specText } = {}) {
  if (!(moduleCount >= 2) || typeof specText !== "string") return null;
  const slices = Array.isArray(planSliceIds) ? planSliceIds : [];
  const done = Array.isArray(integrated) ? integrated : [];
  if (done.some((id) => !slices.some((slice) => deliversModuleSlice(id, slice, slices)))) return null;
  const journeys = inspectSpecJourneys(specText).covered;
  if (journeys.length === 0) return null;
  const named = journeys.slice(0, 5);
  return { code: "DBG-VERTICAL-SLICE-FIRST", moduleId, journeyCriteria: named,
    message: `module ${moduleId} is a module dispatch, the design has ${moduleCount} modules, and no integrated dispatch outside the module cut exists yet (${done.length} module slice(s) integrated so far), although the Spec names a user journey (${named.join(", ")}${journeys.length > named.length ? ", ..." : ""}). `
      + `The plan is sliced vertical first: one thin end-to-end path for the most important journey, then widened, never all of one layer before the next. This is a warning, nothing is refused. `
      + `Next step: if the plan's first slice is that thin path, brief it first as its own package without "module" (paths that run through the modules it needs, the criterion of that journey) and integrate it before the next module; `
      + `if the design deliberately builds this module first (a foundation the path cannot run without), ignore this warning.` };
}

/** The binding options one closed package yields for an agent type (shared by build and probe). */
function packageBindingOptions(root, pkg, agentType) {
  return {
    root, dispatchId: pkg.id, item: pkg.item, agentType, modelId: pkg.modelId,
    // PF-68 (PO decision 2026-10-29): a file the dispatch creates and declares under newFiles is part of the write scope.
    check: pkg.check, paths: [...new Set([...pkg.paths, ...(pkg.newFiles ?? [])])], spec: pkg.spec, criterion: pkg.criterion, reconNote: pkg.reconNote, runner: pkg.runner,
    // The package carries the same escalation act as the --effort-escalation flag; the binding is its only validator.
    ...(pkg.effortEscalation === undefined ? {} : { effortEscalation: pkg.effortEscalation }),
    ...(pkg.documentationModule === undefined ? {} : { documentationModule: pkg.documentationModule }),
  };
}

/** The tool-layer parameters of the Claude Agent call (tool, subagent_type, model family), or null for a Codex dispatch or an unbound tier. */
function dispatchCallBase(pkg, boundTier, effort) {
  const family = CLAUDE_FAMILIES.find((name) => String(pkg.modelId).toLowerCase().includes(name)) ?? null;
  // C23: the Agent tool's `model` accepts only a family alias; an id with no recognisable family is named as configured (and warned about,
  // claudeCallWarnings). The configured `effort` rides next to it (it overrides the frontmatter field, Claude Code v2.1.292 or later).
  return pkg.runner === "codex" || pkg.runner === "antigravity" || typeof boundTier !== "string" ? null
    : { tool: "Agent", subagent_type: `pipeline-core:${boundTier}`, model: family ?? String(pkg.modelId), ...(typeof effort === "string" && effort !== "" ? { effort } : {}) };
}

const CLAUDE_FAMILIES = Object.freeze(["opus", "sonnet", "haiku", "fable"]);

/** What a Claude Agent call cannot carry of the configured model: only the family alias reaches the tool layer. */
function claudeCallWarnings(pkg) {
  if (pkg.runner === "codex" || pkg.runner === "antigravity") return [];
  const id = String(pkg.modelId);
  const family = CLAUDE_FAMILIES.find((name) => id.toLowerCase().includes(name)) ?? null;
  if (family === null) return [{ code: "DBG-MODEL-NO-FAMILY", message: `the configured model ${id} names no Claude family (opus, sonnet, haiku, fable), so the dispatch call carries it as configured; the Agent tool's model parameter accepts family aliases only, so the host may refuse it` }];
  if (id.toLowerCase() === family) return [];
  return [{ code: "DBG-MODEL-ALIAS-ONLY", message: `the configured model ${id} reaches the tool layer only as its family alias ${family}: the Agent tool's model parameter carries no full model id (MP-29), so the host runs the model that alias currently names` }];
}

/** The D196 (R4) estimate warnings of build, as a pure function of the package and the binding's tool budget. */
function estimateWarningsOf(pkg, budget) {
  const estimateWarnings = [];
  if (Number.isSafeInteger(pkg.estimatedToolCalls) && Number.isSafeInteger(budget) && pkg.estimatedToolCalls > budget) {
    if (!/grant/iu.test(String(pkg.budgetRationale ?? ""))) estimateWarnings.push({ code: "DBG-ESTIMATE-ABOVE-BASE", message: `estimatedToolCalls ${pkg.estimatedToolCalls} exceeds the base cap ${budget} and budgetRationale does not say a grant is planned; repair: name the planned grant in budgetRationale (the word grant), or lower the estimate` });
    if (pkg.estimatedToolCalls > 2 * (budget + 30)) estimateWarnings.push({ code: "DBG-ESTIMATE-NEEDS-SPLIT", message: `estimatedToolCalls ${pkg.estimatedToolCalls} is more than twice the base cap ${budget} plus one grant step of 30; repair: split the outcome along independent criteria into slices with disjoint scopes` });
  }
  return estimateWarnings;
}

// G20-75: the obligations file the dispatched agent reads first: the project's own copy when it has one (repository-relative),
// otherwise the plugin's copy (absolute, below the plugin root this script runs from). Null keeps the generic two-path sentence.
const OBLIGATIONS_RELATIVE = "templates/prompts/agent-obligations.md";
function obligationsPathFor(root, deps) {
  const exists = deps.obligationsExists ?? existsSync;
  try {
    if (exists(resolve(root, OBLIGATIONS_RELATIVE))) return OBLIGATIONS_RELATIVE;
    const pluginCopy = resolve(dirname(fileURLToPath(import.meta.url)), "..", OBLIGATIONS_RELATIVE);
    return exists(pluginCopy) ? pluginCopy : null;
  } catch { return null; }
}

/** Renders the complete briefing of one closed package (PO decision D78); writes only the --out file. */
export function buildDispatchBriefing(options, deps = {}) {
  let root;
  try { root = realpathSync(resolve(options.root ?? process.cwd())); } catch { refuse("DBG-ROOT-UNREADABLE", "--root cannot be resolved to a directory"); }
  const bytes = readRepoFile(root, options.package);
  if (!bytes) refuse("DBG-PACKAGE-UNREADABLE", `package ${options.package} is not a readable regular file under --root; repair: write the package there`);
  let pkg;
  try { pkg = JSON.parse(bytes.toString("utf8")); } catch { refuse("DBG-PACKAGE-UNREADABLE", `package ${options.package} is not valid JSON; repair: fix its JSON`); }
  validateBriefingPackage(pkg);
  const moduleScope = resolveModulePackage(root, pkg, deps);
  pkg = moduleScope.pkg;
  assertPackagePathsExist(root, pkg, deps.pathExists);
  const calibration = resolveBriefingCalibration(root, deps.calibration);
  const bind = (agentType) => generateDispatchBinding(packageBindingOptions(root, pkg, agentType), deps);
  // Test-first budget (D193, PO 2026-10-29): an estimate above the tier cap is refused unless the package plans a grant; the tier is never raised silently.
  const generated = bind(pkg.agentType);
  const budget = skeletonToolBudget(generated.skeleton);
  const decision = budgetDecision(pkg, budget);
  // D196 (R4): warnings only. An estimate above the base cap with no planned grant, and one far above a single grant step.
  const estimateWarnings = estimateWarningsOf(pkg, budget);
  const lineBound = resolveBriefingLineBound(root, generated.binding?.allowedPaths ?? [], deps.boundaryPolicy);
  const rendered = renderGoldfishBriefing(pkg, generated, calibration, decision, obligationsPathFor(root, deps), lineBound);
  if (options.out !== undefined) {
    const target = resolve(root, options.out);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, rendered.text, "utf8");
  }
  // The Claude Agent call the dispatcher makes next, so the tool-layer parameters need not be derived from the contract (MP-29):
  // the tier of the (possibly raised) binding, the model family of the package's model id, the briefing passed verbatim.
  const boundTier = generated.binding?.agentType;
  const base = dispatchCallBase(pkg, boundTier, generated.binding?.effort);
  // G20-63: Codex runs no PreToolUse hook for spawn_agent, so its governed admission is the prepare command, run before the call.
  const codexCall = pkg.runner !== "codex" ? null : {
    tool: "spawn_agent", agent_type: "worker",
    prepare: options.out === undefined ? "write the briefing with --out scratch/<briefing>.md first, then run node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing scratch/<briefing>.md"
      : `node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing ${options.out}`,
    message: "the spawn_agent.message that the prepare command prints, verbatim; call spawn_agent only after prepare exited 0 with status prepared",
  };
  const dispatchCall = base === null ? codexCall : {
    ...base,
    prompt: options.out === undefined ? "the `text` field of this result, verbatim" : `the file ${options.out}, verbatim including its final newline`,
    // D183: a Claude Agent dispatch may carry this two-line pointer prompt instead of the full text; guard-dispatch hands the child the verified file bytes.
    ...(options.out === undefined || boundTier === undefined ? {} : { promptPointer: renderPointerPrompt({ text: rendered.text, path: options.out }) }),
  };
  return {
    schema: BRIEFING_BUILD_SCHEMA, ok: true, dispatchId: pkg.id, path: options.out ?? null,
    sha256: rendered.sha256, pipelineVersion: generated.pipelineVersion ?? null, rulesetIdentitySource: generated.rulesetIdentitySource ?? null, warnings: [...moduleScope.warnings, ...generated.warnings, ...packageAdvisories(pkg), ...estimateWarnings, ...(base === null ? [] : claudeCallWarnings(pkg))], dispatchCall, ...(generated.preDispatch === undefined ? {} : { preDispatch: generated.preDispatch }), ...(options.out === undefined ? { text: rendered.text } : {}),
  };
}

export const DISPATCH_PROBE_SCHEMA = "pipeline.dispatch-readiness-probe.v1";
const PROBE_FLAGS = Object.freeze({ "--root": "root", "--package": "package" });

/** `probe --package <repo-relative json> [--root <dir>]`; the same strict flag rules as `build`. */
export function parseProbeArgv(argv) {
  const values = {};
  for (let index = 1; index < argv.length; index++) {
    const token = argv[index];
    if (typeof token !== "string" || !Object.hasOwn(PROBE_FLAGS, token)) refuse("DBG-FLAG-UNKNOWN", `unknown probe argument ${JSON.stringify(token)}; probe takes --package and --root`);
    const value = argv[index + 1];
    if (typeof value !== "string" || value === "" || value.startsWith("--")) refuse("DBG-FLAG-VALUE", `flag ${token} needs a value`);
    index++;
    const key = PROBE_FLAGS[token];
    if (Object.hasOwn(values, key)) refuse("DBG-FLAG-REPEATED", `flag ${token} may be given once`);
    values[key] = value;
  }
  if (values.package === undefined) refuse("DBG-FLAG-MISSING", "required flag --package is missing; repair: name the package JSON file, repository-relative");
  if (!validRepoPath(values.package)) refuse("DBG-PATH-INVALID", `package path ${JSON.stringify(values.package)} must be repository-relative without .., ., .git or backslash segments`);
  return values;
}

/** The text a refusal message carries from its first "repair" on, or the whole message when it names no labelled repair. */
function repairOf(message) {
  const at = String(message).indexOf("repair");
  return at === -1 ? String(message) : String(message).slice(at);
}

/**
 * Readiness probe (backlog: the first dispatch in a consumer repository): the checks a dispatch of one package meets, in dry-run,
 * ALL failures collected instead of the first. Read-only by construction: it writes no file, never takes the session-authority
 * registry lock (it only reads it) and never reserves a slice. Where a binding refusal needs a value the later steps use, it is
 * recorded as the one finding of the binding and the checks that depend on it are named under `skipped`.
 */
export function probeDispatchReadiness(options, deps = {}) {
  let root;
  try { root = realpathSync(resolve(options.root ?? process.cwd())); } catch { refuse("DBG-ROOT-UNREADABLE", "--root cannot be resolved to a directory"); }
  const findings = [];
  const skipped = [];
  const find = (check, code, message, repair, kind = "failure") => { findings.push({ code, check, message, repair, kind }); };
  const failWith = (check, error) => {
    const known = error instanceof BriefingRefusal || error instanceof BriefingPackageRefusal;
    const message = String(error?.message ?? error);
    find(check, known ? error.code : "DBG-INTERNAL", message, repairOf(message));
  };
  const fieldsOk = (() => {
    const bytes = readRepoFile(root, options.package);
    if (!bytes) { find("package-fields", "DBG-PACKAGE-UNREADABLE", `package ${options.package} is not a readable regular file under --root`, "repair: write the package there"); return null; }
    try { return validateBriefingPackage(JSON.parse(bytes.toString("utf8"))); } catch (error) {
      if (error instanceof SyntaxError) find("package-fields", "DBG-PACKAGE-UNREADABLE", `package ${options.package} is not valid JSON`, "repair: fix its JSON");
      else failWith("package-fields", error);
      return null;
    }
  })();
  let pkg = fieldsOk;
  let calibration = null;
  let generated = null;
  let decision = null;
  let warnings = [];
  // M1.4: a refused module reference is one finding and the checks that need the write scope are named under `skipped`.
  let moduleWarnings = [];
  let moduleRefused = false;
  if (pkg !== null) {
    try { const resolved = resolveModulePackage(root, pkg, deps); pkg = resolved.pkg; moduleWarnings = resolved.warnings; } catch (error) { failWith("module-scope", error); moduleRefused = true; }
  }
  if (pkg === null || moduleRefused) skipped.push("package-paths", "calibration", "binding", "tool-budget", "render");
  else {
    try { assertPackagePathsExist(root, pkg, deps.pathExists); } catch (error) { failWith("package-paths", error); }
    try { calibration = resolveBriefingCalibration(root, deps.calibration); } catch (error) { failWith("calibration", error); }
    const softRefusals = [];
    try { generated = generateDispatchBinding(packageBindingOptions(root, pkg, pkg.agentType), { ...deps, softRefusals }); } catch (error) { failWith("binding", error); }
    for (const refusal of softRefusals) find("binding", refusal.code, refusal.message, repairOf(refusal.message));
    if (generated === null) skipped.push("tool-budget", "render");
    else {
      const budget = skeletonToolBudget(generated.skeleton);
      try { decision = budgetDecision(pkg, budget); } catch (error) { failWith("tool-budget", error); }
      warnings = [...moduleWarnings, ...generated.warnings, ...packageAdvisories(pkg), ...estimateWarningsOf(pkg, budget), ...(typeof generated.binding?.agentType === "string" ? claudeCallWarnings(pkg) : [])];
      if (decision !== null && calibration !== null && findings.length === 0) {
        try { renderGoldfishBriefing(pkg, generated, calibration, decision); } catch (error) { failWith("render", error); }
      } else if (findings.length > 0 || decision === null || calibration === null) skipped.push("render");
    }
  }

  // The plan approval the item course needs (read-only reader; the refusal code and the repair of the dispatch itself).
  try {
    const approval = (deps.observePlanApproval ?? observeCurrentPlanApprovalForCalibration)({ rootDir: root });
    if (approval?.status !== "eligible") {
      const code = typeof approval?.code === "string" ? approval.code : `PLAN-APPROVAL-${String(approval?.status ?? "UNKNOWN").toUpperCase()}`;
      find("plan-approval", code, `the current plan approval is ${approval?.status ?? "unreadable"} (${code}${approval?.detail ? `: ${approval.detail}` : ""})`, approval?.repair ?? staleApprovalRepair(code));
    }
  } catch (error) {
    find("plan-approval", "DBG-PROBE-APPROVAL-UNREADABLE", `the plan approval could not be read: ${String(error?.message ?? error).slice(0, 200)}`, "repair: read node <plugin-root>/scripts/pipeline-state.mjs inspect");
  }

  // The registry lock is only READ here (never taken): a holder is a finding, a lock that cannot be observed is reported as skipped.
  let lock = null;
  try { lock = (deps.registryLock ?? defaultRegistryLock)(root); } catch { lock = null; }
  if (lock === null || lock === undefined) {
    find("registry-lock", "DBG-PROBE-LOCK-UNOBSERVED", "the session-authority registry lock could not be observed, so this check was skipped, not passed", "repair: run the probe again inside the repository checkout, or read node <plugin-root>/scripts/session-authority-repair.mjs", "skipped");
  } else if (lock.status === "held") {
    const holder = lock.pid === null || lock.pid === undefined ? "an owner it does not record" : `pid ${lock.pid}`;
    const message = `the session-authority registry lock is held by ${holder} (${lock.owner}, for ${lock.ageSeconds}s)`;
    const repair = lock.owner === "dead"
      ? `repair: its owner is not alive; run node ${fileURLToPath(new URL("./routine-repair.mjs", import.meta.url))} run heal --root ${root} --reason "retire the registry lock of a dead owner before dispatching"`
      : `repair: wait for the owner, node ${fileURLToPath(new URL("./session-authority-repair.mjs", import.meta.url))} wait --root ${root} --timeout 120; if the owner is gone or cannot be judged run the same script with release-lock --root ${root} --no-pipeline-running --reason "<why>"`;
    find("registry-lock", "DBG-PROBE-REGISTRY-LOCK-HELD", message, repair);
  }

  const ready = findings.length === 0;
  const base = ready && pkg !== null ? dispatchCallBase(pkg, generated?.binding?.agentType, generated?.binding?.effort) : null;
  return {
    schema: DISPATCH_PROBE_SCHEMA, ok: ready, ready, findings, warnings,
    pipelineVersion: generated?.pipelineVersion ?? null, rulesetIdentitySource: generated?.rulesetIdentitySource ?? null,
    ...(skipped.length === 0 ? {} : { skipped }),
    ...(ready ? { dispatchCall: base === null ? null : { ...base, prompt: `the briefing file that build --package ${options.package} --out scratch/<briefing>.md writes, verbatim including its final newline` } } : {}),
  };
}

/** Argv in, result object out; never throws for a refusal. */
export function runDispatchBriefing(argv, deps = {}) {
  try {
    if (Array.isArray(argv) && argv[0] === "probe") return probeDispatchReadiness(parseProbeArgv(argv), deps);
    if (Array.isArray(argv) && argv[0] === "build") return buildDispatchBriefing(parseBuildArgv(argv), deps);
    return generateDispatchBinding(parseBindingArgv(argv), deps);
  } catch (error) {
    const code = error instanceof BriefingRefusal || error instanceof BriefingPackageRefusal ? error.code : "DBG-INTERNAL";
    return { schema: DISPATCH_REFUSAL_SCHEMA, ok: false, code, message: String(error?.message ?? error) };
  }
}

if (directInvocation && !cliHelp) {
  const result = runDispatchBriefing(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (!result.ok) process.exitCode = 2;
}
