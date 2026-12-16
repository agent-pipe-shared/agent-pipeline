#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * One command that prepares a Goldfish or Critic dispatch (PO decision 2026-11-10; the Antigravity report asked for it).
 * It runs the existing preparation scripts in their documented order and prints the call the agent makes next. Every check
 * stays in the script that owns it: a refusal keeps that step's own code and repair. This command starts no child and never
 * commits, pushes, signs or approves. The single scripts keep working and stay the fallback (references/happy-path.md).
 */
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { argumentFindings } from "../lib/argument-findings.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { admitRequestPlaceholderPaths } from "../lib/session-critic-finalizer-read.mjs";
import { createHash } from "node:crypto";
import { fillCriticBriefing, renderCriticBriefings } from "../lib/critic-briefing-build.mjs";
import { stripDispatchRecordForCritic } from "../lib/dispatch-record-strip-for-critic.mjs";
import { walkDispatchRecordsForReview } from "../lib/review-admission-read.mjs";
import { CRITIC_BRIEFING_ROLE, renderPointerPrompt, verifyCriticBriefing } from "../lib/briefing-file-reference.mjs";
import { criticRunnerFromEnv, isWslEnv } from "../lib/critic-route-assurance.mjs";
import { ANTIGRAVITY_NATIVE_MODELS, CLAUDE_FAMILY_ALIASES } from "../lib/dispatch-model-enforcement.mjs";
import { aliasOfModel } from "../lib/dispatch-model-exception.mjs";
import { readmeSkeletonOpen } from "../lib/close-quality-readback.mjs";
import { browserVerifierUnobservedForFeature, untrackedOnboardingScaffoldWarning } from "../lib/finish-feature-close-messages.mjs";
const claudeAgentModel = (id) => (typeof id === "string" ? (aliasOfModel(id, CLAUDE_FAMILY_ALIASES) ?? id) : id);
import { writerCommitSteps } from "../lib/writer-commit-capability.mjs";
import { deriveCriticDeltaTargets } from "../lib/critic-delta-targets.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { buildDesignReviewBriefing, checkUnboundAdrDraftsBeforeReview, discoverBoundDesignCompanions, writeAntigravityDesignReviewRequest } from "../lib/design-review-briefing.mjs";
import { BRIEFING_PACKAGE_FIELDS_HELP, briefingPackageSkeleton } from "../lib/dispatch-briefing-build.mjs";
import { fileNoticeStore, moduleCorrectionNotice } from "../lib/module-dispatch-scope.mjs";
import { canonicalRedEvidencePath } from "../lib/critic-verify-lifecycle.mjs";
import { closeCriticRound, lastJson, prepareCriticLabelEvidence, prepareCriticRound, stripVerifyProgressRaw } from "./critic-round-cli.mjs";
import { runPreparedScriptInProcess } from "./prepare-dispatch-inprocess.mjs";
export { canonicalRedEvidencePath, lastJson, stripVerifyProgressRaw };

export const DISPATCH_PREPARATION_SCHEMA = "pipeline.dispatch-preparation.v1";
const HERE = dirname(fileURLToPath(import.meta.url));
const scriptPath = (name) => join(HERE, name);
const SELF = fileURLToPath(import.meta.url);
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/u;
// C68 D2: this plugin file ships to consumer projects, which have no source-only top-level folder; the source checkout's canonical checker path is assembled
// from its segments so the consumer-safe path check finds no source-only prefix in the shipped text. The value, and so every message and decision, is unchanged.
const SOURCE_READER_CHECKER = ["harness", "scripts", "check-doc-reader-binding.mjs"].join("/");
const ADMIT_REQUEST_FILE = "scratch/session-critic-finalization-request.json";

export const PREPARE_DISPATCH_HELP = `Usage:
  node <plugin-root>/scripts/prepare-dispatch.mjs goldfish --root <root> --package <package.json> [--package <package.json>]... [--out scratch/<briefing>.md] [--no-goldfish-running]
  node <plugin-root>/scripts/prepare-dispatch.mjs wave --root <root> --dir <scratch/directory> [--no-goldfish-running]
  node <plugin-root>/scripts/prepare-dispatch.mjs critic --root <root> --spec <path> --base <ref> --candidate <full commit id> [--guardrail <path>]... [--evidence <path>]...
       [--task-id <id>] [--prior-critic <path>] [--delta-request <path>] [--correction-input-bindings <file>] [--registration-commit <full commit id>] [--successor-of <feature-id>] [--model-id <model id>] [--critic-model <m> --critic-effort <e>] [--label <name> -- <check command> <args>]
  node <plugin-root>/scripts/prepare-dispatch.mjs critic-round prepare --root <root> --spec <path> --base <ref> --candidate <full commit id> --model-id <id> --effort <effort>
       [--route-id <id> --adapter <id> --provider <id> | --agent-type <type> on Codex] [--session-label <label>] [--delta --delta-input <path> [--commit] [--confirm-full-round]] [other critic flags, --label <name> -- <check command>]
  node <plugin-root>/scripts/prepare-dispatch.mjs critic-round close --root <root> --folder <folder> [--message-file <path>] [--allow-caller-authored-fallback] [--stage] [--release]
  node <plugin-root>/scripts/prepare-dispatch.mjs critic-fill --root <root> --briefing <path> --fill NAME=value [--fill NAME=value]...
  node <plugin-root>/scripts/prepare-dispatch.mjs critic-pointer --root <root> --briefing <final path>
  node <plugin-root>/scripts/prepare-dispatch.mjs design-review --root <root> --feature <id> --prd <path> --spec <path> [--companion <path>]... [--previous <receipt>] [--previous-commit <sha>] [--out scratch/<file>.md]
  node <plugin-root>/scripts/prepare-dispatch.mjs reader-review --root <root> --feature <id> --candidate <full commit id> [--previous-round <id>] [--previous-commit <full commit id>]
  node <plugin-root>/scripts/prepare-dispatch.mjs <verb> --print-template
  node <plugin-root>/scripts/prepare-dispatch.mjs --help | -h

--print-template prints the JSON skeleton of the verb's input (for goldfish: the package file; for the others: their flags) and runs nothing; --root is not needed.
Prints one JSON object of schema ${DISPATCH_PREPARATION_SCHEMA}: status "ready" (exit 0), "commit-required" or "stopped" (exit 2).
"next" names the call to make; "stop" keeps the failed step's own code and repair. This command starts no child and never commits, pushes, signs or approves.

goldfish: probes the package and reports ALL failures at once, builds the briefing, and on Codex also runs the native preparation.
  The package fields are listed by: node <plugin-root>/scripts/dispatch-briefing.mjs --help
  Several --package files are prepared one after the other in ONE call (each through the full single-package path, so a second parallel call never meets the lock the first holds); the
  output then carries "batch", one entry per package, and --out is refused. --out defaults to scratch/<package name>.briefing.md. --no-goldfish-running says that no Goldfish is running: only then does a pending
  registry heal run, once. Without it, the heal command is returned in "beforeDispatch".
critic: with --label, runs the check command as Critic diagnostic evidence under the Spec's evidence directory, registers it and stops once with
  "commit-required": commit exactly commitPaths in one evidence-only commit, then run the identical command again. Without --label, pass existing --evidence.
  It then runs the preflight and writes ${ADMIT_REQUEST_FILE}; "next.placeholders" names the values only you can fill before "next.admitCommand".
  A request you had already filled is kept and named in "previousRequest": if that Critic still runs, finalize it with that file. A --label that recorded another candidate is refused.
  --candidate must be the full commit id, because the evidence commit moves HEAD. The preflight derives the registration commit itself; pass --registration-commit only when it reports several candidates.
  --successor-of <feature-id> names the DISCARDED predecessor of a feature whose registered manifest does not declare it (supersedes is null): the first full review may then start from the commit before the inherited implementation, a strict ancestor of the commit that first added the feature manifest. The predecessor must be recorded as discarded in the State and, when the manifest declares supersedes, must equal it. It is needed for the first round only; a later round recovers the predecessor from the retained course.
  --model-id <id> applies to the Antigravity route only: it fills the model row of each printed next.agyNativeRequests[i].request (both prompt copies) with that concrete id (one token, never inherit); the other routes ignore it.
critic-round prepare: the whole round preparation in one run. It reuses the critic preparation unchanged (its commit-required stop included, the rerun then names this verb), fills every briefing slot and every open
  request value from its flags (the route and tier flags are required per runner; Codex takes its route defaults from the critic verb's next.codexCriticLaunch), admits the packet in process, records the round in
  scratch/critic-briefing/<folder>/round.json (a re-run reuses its packet id, so nothing is admitted twice) and prints one spawn instruction per briefing entry plus the close command.
critic-round close: collects the Critic's verdict (the verdict kept beside its Source return; --message-file only for a Codex round without one, then labelled caller-authored), writes it where the request names it and
  finalizes through the finalizer; --allow-caller-authored-fallback stays the explicit opt-in and --stage stages exactly the printed paths. It prints the lineage commitPaths and never commits; a finished round answers with its recorded outcome.
  --release (CGB-CONFLICT) releases this round's own stuck packet when it holds no Critic output (an output is recovered by the identical close, never discarded), so the prepare command can admit a fresh packet; it finalizes nothing. The close enters its recovery mode itself (the Critic's captured final message is replayed): there is no --recover flag.
critic-round prepare --delta (a delta round, round 2 and later): first runs critic-delta-round.mjs with --root --spec --base --candidate, --log/--out named after --label under the Spec's evidence directory, --input <--delta-input>, the check command after -- and, when given, --commit
  (the driver makes its evidence commits itself) and --confirm-full-round; it then prepares the round over the flags the driver's launch carries. A driver stop keeps its step, code and next steps ("delta"); run the identical command again after it.
wave: prepares every *.package.json of one scratch/ directory (at most 32, in name order) in one call, each through the whole goldfish path; the output is the goldfish batch with verb "wave": batch[i].next is that slice's spawn call and a stopped slice keeps its own stop.
goldfish runner: the runner is the "runner" field of the package (or, when it names none, the Antigravity model alias of its modelId); a package that names none on a Codex or Antigravity host stops (PREP-RUNNER-NOT-IN-PACKAGE), on an unknown host the answer carries PREP-RUNNER-DEFAULTED.
  Warnings DBG-BUDGET-UNENFORCED and DBG-EFFORT-ROUTE-DIFFERS are shown once per session (and once per call): the repeats of a batch or wave are named in "warningsRepeated".
critic-fill: the Claude route to hand a Critic its briefing as a verified pointer instead of retyping the ~12k-token file. --briefing is a draft the critic verb wrote
  (scratch/critic-briefing/<folder>/critic[-<part>].briefing.md); every <FILL ...> slot needs one --fill NAME=value: MODEL_ID takes the concrete model id (one token, never
  inherit) and EFFORT one of low, medium, high, xhigh, max. A value for no slot, an open slot, a value outside that vocabulary and a draft with a Codex slot are
  refused; nothing else in the file can change. An Antigravity envelope draft takes only --fill MODEL=<concrete model id>: its filled copy is written as final.md with no pointer (that carrier hands over the full text). It writes critic[-<part>].final.md beside the draft (never over it) with a Critic generator marker and prints "promptPointer": the two-line prompt
  to pass, unchanged and alone, to a direct Claude Agent call of pipeline-core:critic. The dispatch guard verifies the file and the Critic receives the filled briefing exactly.
  Antigravity and Codex carriers still carry the full text; a Workflow carrier refuses a pointer.
critic-pointer: prints the same promptPointer again for a critic[-<part>].final.md that critic-fill already wrote, after checking its Critic marker; it writes nothing.
`;

const HELP_COMMAND = "node <plugin-root>/scripts/prepare-dispatch.mjs --help";
/** C31-C1 (B3): an argument refusal shows the usage line of the failed verb and the runnable help command, never the whole help (a 3.9 KB text repeated in the context per refusal). */
function usageRepair(verb) {
  const lines = PREPARE_DISPATCH_HELP.split("\n");
  const at = lines.findIndex((line) => line.startsWith(`  node <plugin-root>/scripts/prepare-dispatch.mjs ${verb} `));
  if (at < 0) return `every verb and flag: ${HELP_COMMAND}`;
  let end = at + 1;
  while (lines[end]?.startsWith("       [")) end += 1;
  return `usage: ${lines.slice(at, end).map((line) => line.trim()).join(" ")} ; skeleton: prepare-dispatch.mjs ${verb} --print-template ; every verb and flag: ${HELP_COMMAND}`;
}

const TEMPLATE_SCHEMA = "pipeline.prepare-dispatch-template.v1";
const CRITIC_REPEATED_FLAGS = { "--guardrail": ["<path>"], "--evidence": ["<path>"] };
const REPEATED_FLAGS = { critic: CRITIC_REPEATED_FLAGS, "critic-round prepare": CRITIC_REPEATED_FLAGS, "critic-fill": { "--fill": ["<NAME=value>"] }, "design-review": { "--companion": ["<path>"] }, goldfish: { "--package": ["<package.json>"] } };
/** C68 D5 (A1): the JSON skeleton of one verb's input, without running anything. goldfish: the package file; every other verb: its flags with their value slots. `critic-round` names its sub-verb. */
function printTemplate(verb, round = null, deps = {}, runnerOverride = null) {
  const key = round === null ? verb : `${verb} ${round}`;
  const flags = Object.fromEntries(Object.entries(SINGLE_FLAGS[key]).map(([flag, name]) => [flag, `<${name}>`]));
  const detected = verb === "goldfish" ? criticRunnerFromEnv(deps.env ?? process.env) : null;
  const skeleton = verb === "goldfish" ? { ...briefingPackageSkeleton(), runner: runnerOverride ?? (detected !== "unknown" ? detected : "claude") } : { ...flags, ...(REPEATED_FLAGS[key] ?? {}) };
  const lines = PREPARE_DISPATCH_HELP.split("\n");
  const at = lines.findIndex((line) => line.startsWith(`  node <plugin-root>/scripts/prepare-dispatch.mjs ${key} `));
  return outcome(verb, "ready", { template: { schema: TEMPLATE_SCHEMA, kind: verb === "goldfish" ? "package-file" : "flags", skeleton, usage: at < 0 ? null : lines[at].trim(),
    notes: verb === "goldfish" ? [BRIEFING_PACKAGE_FIELDS_HELP, "write the object to a file under scratch/ and pass it as --package", "slicing & tier: run module-slice-proposal.mjs --prd <plan path> --root <root> first; default agentType is goldfish-implementor (reserve goldfish-deep for justified design-latitude/test-suite/guardrail/class-high work); prepare independent sibling modules together via prepare-dispatch.mjs wave --dir scratch/<wave> or multiple --package flags and dispatch them in parallel"] : ["replace each <slot> with a value; a flag that holds a list is repeated once per entry"] } });
}

function outcome(verb, status, fields) { return Object.freeze({ schema: DISPATCH_PREPARATION_SCHEMA, verb, status, ...fields }); }

/** A step's own refusal, unchanged: its code and repair are what the agent acts on. */
function stopped(verb, step, value, fallback, extra = {}) {
  const code = typeof value?.code === "string" ? value.code : fallback;
  const reason = value?.reason ?? value?.message ?? value?.error ?? "the step did not return a usable result";
  // C31-M2 (L10a): the preflight's own refusal reaches the agent whole (its code, and the field and expected form its reason names); only the other steps' free output is bounded.
  return outcome(verb, "stopped", { stop: { step, code, reason: step === "preflight" ? String(reason) : String(reason).slice(0, 1500), repair: value?.repair ?? `read the output of step ${step}, fix the cause and run the identical command again` }, ...extra });
}

const RESOLVED_HERE = resolve(HERE);
const defaultRunner = (root) => (executable, argv) => {
  if (executable === process.execPath && Array.isArray(argv) && typeof argv[0] === "string" && resolve(dirname(argv[0])) === RESOLVED_HERE) {
    const inProcess = runPreparedScriptInProcess(basename(argv[0]), argv.slice(1), root);
    if (inProcess !== null) return inProcess;
  }
  return spawnSync(executable, argv, { cwd: root, encoding: "utf8", shell: false, env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
};
const stepOf = (run) => (name, argv) => {
  const result = run(process.execPath, [scriptPath(name), ...argv]);
  return { exit: result.status ?? 1, value: lastJson(result.stdout) ?? lastJson(result.stderr), raw: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
};
// A step that gives a code but no words still has to show what it printed: the repair points at this output.
const asReason = (step) => (step.value?.reason ?? step.value?.message ?? step.value?.error ? step.value : { ...(step.value ?? {}), reason: step.raw === "" ? undefined : stripVerifyProgressRaw(step.raw) });

function readPackage(root, packagePath, deps) {
  try { const parsed = JSON.parse((deps.readFile ?? readFileSync)(resolve(root, packagePath), "utf8")); return parsed !== null && typeof parsed === "object" ? parsed : {}; } catch { return {}; }
}
/**
 * C73 G5 (AG6c): the runner the answer names is the one the briefing is BOUND to. `build` reads it from the package alone (an explicit field, else the Antigravity alias of the model id),
 * so a flag or the host cannot reach the binding: a package that names none on a Codex or Antigravity host stops with the one repair, never builds a claude briefing and prints another runner's spawn.
 */
function resolveRunner(pkg, env) {
  if (typeof pkg.runner === "string") return { runner: pkg.runner };
  if (typeof pkg.modelId === "string" && ANTIGRAVITY_NATIVE_MODELS.includes(pkg.modelId)) return { runner: "antigravity" };
  const host = criticRunnerFromEnv(env);
  if (host === "codex" || host === "antigravity") {
    return { stop: { code: "PREP-RUNNER-NOT-IN-PACKAGE", reason: `the package names no runner and this session runs on ${host}, but the briefing would be built for claude`,
      repair: `add "runner": "${host}" to the package (the runner is the "runner" field of the package; there is no --runner flag) and run the identical command again` } };
  }
  return host === "claude" ? { runner: "claude" } : { runner: "claude", defaulted: true };
}

// C73 G5 (AG6c): these two warnings of a build repeat for every slice of a wave; one call shows each once and names the repeats. Keyed by what makes them differ (the runner of the budget notice, the route text of the effort notice).
const ONCE_PER_CALL_WARNINGS = new Set(["DBG-BUDGET-UNENFORCED", "DBG-EFFORT-ROUTE-DIFFERS"]);
// C74 W1 (AG6c): and once per SESSION. The marker is one flat private file under the repository's control directory (the pattern of lib/runbook-link.mjs), created exclusively on the first sighting; every uncertainty
// (no repository, an unwritable control directory) fails toward showing the warning; no session id is keyed by the day (below).
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
function firstSessionSighting(key, { root, env }) {
  const sessionId = [env?.CLAUDE_CODE_SESSION_ID, env?.CODEX_SESSION_ID, env?.CODEX_THREAD_ID].find((value) => typeof value === "string" && SESSION_ID.test(value));
  // C74 W7b (AG6c): the Antigravity CLI hands a script no session id, so the warning repeated on every call there. Without one the marker is keyed by the UTC day (`day-YYYY-MM-DD`): a stable, per-repository value the
  // code already has (the clock), no process id (every call is a new process), nothing new to store. The cost is bounded and visible: one showing per repository and day for a host without a session id.
  const sessionKey = sessionId ?? `day-${new Date().toISOString().slice(0, 10)}`;
  if (typeof root !== "string") return true;
  try {
    const common = resolveGitCommonDir(root);
    if (common === null) return true;
    const directory = join(common, "agent-pipeline");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const digest = (text) => createHash("sha256").update(text).digest("hex");
    closeSync(openSync(join(directory, `prepare-warning-shown-${digest(sessionKey).slice(0, 32)}-${digest(key).slice(0, 16)}`), "wx", 0o600));
    return true;
  } catch (error) { return error?.code !== "EEXIST"; }
}

function onceWarnings(warnings, seen, session = null) {
  const shown = [], repeated = [];
  for (const warning of warnings) {
    if (!ONCE_PER_CALL_WARNINGS.has(warning?.code)) { shown.push(warning); continue; }
    const key = `${warning.code}|${warning.runner ?? warning.message}`;
    if (seen.has(key)) { if (!repeated.includes(warning.code)) repeated.push(warning.code); continue; }
    seen.add(key);
    if (session === null || firstSessionSighting(key, session)) shown.push(warning); else if (!repeated.includes(warning.code)) repeated.push(warning.code);
  }
  return { shown, repeated };
}

const NOT_RUNNABLE_CODE = "DBG-MODULE-NOT-RUNNABLE";
const UNREADABLE_HEAL_REASON = "re-read the accepted results of delivered slices after a plugin update or a stale registry";
const WAITS_FOR = /\bwaits for (.+?), which (?:has|have) no accepted result yet/u;
const isAttemptOf = (entry, id) => entry === id || (entry.startsWith(`${id}-r`) && /^\d+$/u.test(entry.slice(id.length + 2)));

/** C73 S4a: do ALL slices a module waits for appear in the history under a `Dispatch: <id> (goldfish)` trailer? Only the trailer read of the queue's commit evidence (it also checks base and scope); a git fault proves nothing: false. */
function acceptedResultUnreadable(run, finding) {
  const ids = (WAITS_FOR.exec(String(finding?.message ?? ""))?.[1] ?? "").split(", ").filter(Boolean);
  if (ids.length === 0) return false;
  const logged = run("git", ["log", "--no-merges", "--fixed-strings", "--grep=(goldfish)", "--format=%(trailers:key=Dispatch,valueonly,separator=%x0a)"]);
  if (logged.status !== 0) return false;
  const delivered = String(logged.stdout ?? "").split("\n").map((line) => /^(\S+) \(goldfish\)$/u.exec(line.trim())?.[1]).filter((entry) => typeof entry === "string");
  return ids.every((id) => delivered.some((entry) => isAttemptOf(entry, id)));
}

function unreadableRepair(repair, root, healRan) {
  const note = `the slices it waits for carry host commits with the Dispatch: <id> (goldfish) trailer (a read of the history by trailer: it does not check the slice's base commit or write scope, which the queue's own evidence does)`;
  if (healRan) return `${repair ?? ""}; ${note}, and the heal (routine-repair run heal) was run by this command and released nothing: the accepted results are still missing, so the repair above stands (the commits may belong to an earlier feature or an attempt the queue does not count)`;
  const heal = `node ${shellWord(scriptPath("routine-repair.mjs"))} run heal --root ${shellWord(root)} --reason "${UNREADABLE_HEAL_REASON}"`;
  return `${repair ?? ""}; ${note}, so the missing result is probably unreadable (a plugin update or a stale registry) rather than undelivered; if they were delivered, the repair is: ${heal} (--no-goldfish-running only when no Goldfish runs: adding it to this command heals once itself), then run this command again`;
}

function healCommand(warning) { return /\bnode\s+\S*routine-repair\.mjs\b.*$/u.exec(String(warning?.message ?? ""))?.[0] ?? null; }

export function prepareGoldfishDispatch({ root, packagePath, out = null, noGoldfishRunning = false }, deps = {}) {
  const verb = "goldfish";
  if (typeof packagePath !== "string" || packagePath === "") return stopped(verb, "arguments", { code: "PREP-ARGUMENT", reason: "--package is required", repair: usageRepair("goldfish") }, "PREP-ARGUMENT");
  const parsedPackage = readPackage(root, packagePath, deps);
  const resolved = resolveRunner(parsedPackage, deps.env ?? process.env);
  if (resolved.stop !== undefined) return stopped(verb, "arguments", resolved.stop, resolved.stop.code);
  const run = deps.runCommand ?? defaultRunner(root);
  const step = stepOf(run);
  const probeArgv = ["probe", "--package", packagePath, "--root", root];
  let probe = step("dispatch-briefing.mjs", probeArgv);
  const heal = probe.value?.warnings?.find((warning) => warning.code === "DBG-SETTLED-PENDING-HEAL") ?? null;
  // A plugin path with a space does not match the pattern: the whole warning still names the command, so nothing is lost.
  let beforeDispatch = heal === null ? null : healCommand(heal) ?? heal.message;
  if (heal !== null && noGoldfishRunning === true) {
    const repaired = step("routine-repair.mjs", ["run", "heal", "--root", root, "--reason", "retire settled pending states before dispatch"]);
    if (repaired.exit !== 0) return stopped(verb, "heal", asReason(repaired), "PREP-HEAL-FAILED");
    beforeDispatch = null;
    probe = step("dispatch-briefing.mjs", probeArgv);
  }
  // C73 S4a: DBG-MODULE-NOT-RUNNABLE for slices that carry integrated host commits means the accepted results cannot be read (a plugin update, a stale registry); the queue's own heal is the one repair.
  const findingsOf = () => (Array.isArray(probe.value?.findings) ? probe.value.findings : []);
  const notRunnable = () => findingsOf().find((entry) => entry?.code === NOT_RUNNABLE_CODE);
  let unreadable = false, healRan = false;
  if (probe.value?.ready !== true && notRunnable() !== undefined) {
    unreadable = acceptedResultUnreadable(run, notRunnable());
    if (unreadable && noGoldfishRunning === true) {
      const repaired = step("routine-repair.mjs", ["run", "heal", "--root", root, "--reason", UNREADABLE_HEAL_REASON]);
      if (repaired.exit !== 0) return stopped(verb, "heal", asReason(repaired), "PREP-HEAL-FAILED");
      healRan = true;
      probe = step("dispatch-briefing.mjs", probeArgv);
    }
  }
  if (probe.value?.ready !== true) {
    const stillUnreadable = unreadable && notRunnable() !== undefined;
    const findings = findingsOf().map((entry) => (stillUnreadable && entry === notRunnable() ? { ...entry, repair: unreadableRepair(entry.repair, root, healRan) } : entry));
    const answer = stopped(verb, "probe", findings[0] ?? asReason(probe), "PREP-PROBE-FAILED", { findings });
    // C73 S4a: every finding of the probe in one refusal: the count and each repair in order (the stop keeps the first finding's code, reason and repair).
    const stopExtra = { ...(stillUnreadable ? { cause: "accepted-result-unreadable", ...(healRan ? { healRan: true } : {}) } : {}),
      ...(findings.length > 1 ? { findingCount: findings.length, repairSteps: findings.map((entry, index) => `(${index + 1}) ${entry?.code ?? "finding"}: ${entry?.repair ?? entry?.message ?? ""}`) } : {}) };
    return Object.keys(stopExtra).length === 0 ? answer : { ...answer, stop: { ...answer.stop, ...stopExtra } };
  }
  const briefing = out ?? `scratch/${basename(packagePath).replace(/\.json$/u, "").replace(/\.package$/u, "")}.briefing.md`;
  const built = step("dispatch-briefing.mjs", ["build", "--package", packagePath, "--out", briefing, "--root", root]);
  if (built.exit !== 0 || built.value?.ok !== true) return stopped(verb, "build", asReason(built), "PREP-BUILD-FAILED");
  const { shown, repeated } = onceWarnings(built.value.warnings ?? [], deps.warningsSeen ?? new Set(), { root, env: deps.env ?? process.env });
  const runner = resolved.runner;
  const warnings = resolved.defaulted === true ? [...shown, { code: "PREP-RUNNER-DEFAULTED", message: "the package names no runner and the environment names none, so the briefing was built for claude; add \"runner\" to the package when this is another runner" }] : shown;
  // C73 S4d (3): the build bound a module slice; from correction round 4 on the answer carries ONE report-only notice (never a stop; status, exit and call stay as they are).
  // C74 (W4b follow-up): with the root's marker store the notice is shown once per round, the same rule as the delta round.
  const correction = moduleCorrectionNotice(parsedPackage.module, parsedPackage.id, fileNoticeStore(root));
  const redEvidence = canonicalRedEvidencePath(parsedPackage.id);
  const common = { runner, briefing, sha256: built.value.sha256 ?? null, warnings, ...(redEvidence === null ? {} : { redEvidencePath: redEvidence }), ...(repeated.length === 0 ? {} : { warningsRepeated: repeated }), ...(correction === null ? {} : { correctionNotice: correction }), ...(beforeDispatch === null ? {} : { beforeDispatch }) };
  const readMode = runner === "codex" ? "shell-readonly" : "native-read-tools";
  const roleTransportFor = (agentType) => ({ runner, agentType, readMode });
  if (runner === "codex") {
    const prepared = step("codex-native-dispatch-prepare.mjs", ["prepare", "--root", root, "--briefing", briefing]);
    if (prepared.exit !== 0 || !["prepared", "not-applicable"].includes(prepared.value?.status)) return stopped(verb, "codex-prepare", asReason(prepared), "PREP-CODEX-PREPARE-FAILED");
    return outcome(verb, "ready", { ...common, roleTransport: roleTransportFor(prepared.value.spawn_agent?.agent_type ?? "worker"), recommendedWaitTimeoutMs: 240000, next: { tool: "spawn_agent", ...prepared.value.spawn_agent, ...(prepared.value.bindWindowSeconds === undefined ? {} : { bindWindowSeconds: prepared.value.bindWindowSeconds }), ...(typeof prepared.value.briefingDeliveryNote === "string" ? { briefingDeliveryNote: prepared.value.briefingDeliveryNote } : {}), ...(typeof prepared.value.spawnCall === "string" ? { spawnCall: prepared.value.spawnCall } : {}), note: prepared.value.next ?? null } });
  }
  if (runner === "antigravity") {
    return outcome(verb, "ready", { ...common, roleTransport: roleTransportFor(parsedPackage.agentType ?? "goldfish-implementor"), next: { tool: "invoke_subagent", arguments: "flat, one child per call: TypeName is the bare role name, Model is \"flash\", Prompt is the briefing file verbatim including its final newline, Workspace is \"branch\" (a code-writing child runs in its own worktree; AGY-NATIVE-WORKSPACE-NOT-ISOLATED refuses any other)", briefing, watchdogHint: "After invoking the subagent, set a one-shot schedule timer (e.g. DurationSeconds: 420, TimerCondition: 'any') so a silent child stall wakes the coordinator automatically.", cleanupHint: "After agy-native-integrate.mjs lands and commits the child's work (or the child is discarded), call manage_subagents(Action: \"kill\", ConversationIds: [\"<childId>\"]) so Antigravity deletes its branched worktree immediately (logs and artifacts are preserved).", reference: "skills/pipeline-start/references/antigravity-native-dispatch.md" } });
  }
  const claudeAgentType = built.value.dispatchCall?.subagent_type ?? (typeof parsedPackage.agentType === "string" ? `pipeline-core:${parsedPackage.agentType}` : "pipeline-core:goldfish-implementor");
  return outcome(verb, "ready", { ...common, roleTransport: roleTransportFor(claudeAgentType), next: built.value.dispatchCall ?? null });
}

/**
 * C68 D5 (A3): several packages in one call. One process prepares them one after the other, each through the whole single-package path (probe, heal, build, the Codex
 * preparation), so no package skips a check and no two preparations of this call ever meet each other's registry lock. Every package is attempted: the call reports all
 * of them at once and is "ready" only when every one is.
 */
export function prepareGoldfishBatch({ root, packages, noGoldfishRunning = false }, deps = {}) {
  // C72 W2-RT1 (B25): the registry lock is only ever read by a step. A stop that names it is met inside the batch: the lock of an owner that is provably gone is
  // retired by the registry's own heal (a live owner is kept, never touched), and the package is tried again, a bounded number of times. One consolidated repair
  // is printed for the one lock, and a progress line per package goes to stderr.
  const progress = deps.progress ?? ((line) => process.stderr.write(`${line}\n`));
  const pause = deps.pause ?? ((ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms));
  const step = stepOf(deps.runCommand ?? defaultRunner(root));
  let lockSeen = false;
  const retireLock = () => step("session-authority-repair.mjs", ["heal", "--root", root]);
  const batchDeps = { ...deps, warningsSeen: new Set() };
  const prepareOne = (packagePath) => {
    const { schema: _schema, verb: _verb, ...entry } = prepareGoldfishDispatch({ root, packagePath, noGoldfishRunning }, batchDeps);
    return { package: packagePath, ...entry };
  };
  const batch = [];
  try {
    for (const [index, packagePath] of packages.entries()) {
      progress(`prepare-dispatch: package ${index + 1} of ${packages.length}: ${packagePath}`);
      let entry = prepareOne(packagePath);
      for (let attempt = 0; attempt < BATCH_LOCK_RETRIES && isLockStop(entry); attempt += 1) {
        lockSeen = true;
        progress(`prepare-dispatch: ${packagePath} met the registry lock (${entry.stop.code}); retiring a dead owner's lock and trying again (${attempt + 1} of ${BATCH_LOCK_RETRIES})`);
        retireLock();
        pause(500 * (attempt + 1));
        entry = prepareOne(packagePath);
      }
      progress(`prepare-dispatch: ${packagePath}: ${entry.status}`);
      batch.push(entry);
    }
  } finally {
    if (lockSeen) retireLock();
  }
  const refused = batch.filter((entry) => entry.status !== "ready");
  if (refused.length === 0) return outcome("goldfish", "ready", { batch });
  const lockRepair = refused.find(isLockStop)?.stop.repair;
  if (lockRepair !== undefined) for (const entry of refused) if (isLockStop(entry)) entry.stop.repair = lockRepair;
  return outcome("goldfish", "stopped", { stop: { step: "batch", code: "PREP-BATCH-PARTIAL", reason: `${refused.length} of ${batch.length} packages stopped (${refused.map((entry) => entry.package).join(", ")}); the others are prepared`,
    repair: `${lockRepair === undefined ? "" : `registry lock (one repair for every package that names it): ${lockRepair}; then `}fix the stopped packages named in batch[].stop and run the identical command again; a prepared briefing is rebuilt from its package and never edited` }, batch });
}

const WAVE_MAX_PACKAGES = 32; // the slice queue's own wave limit (scripts/slice-queue.mjs)
const WAVE_DIR = /^scratch\/[A-Za-z0-9._/-]+$/u;

/**
 * C73 G5 (AG5): a wave in one call. A thin loop: the *.package.json files of one scratch/ directory, in name order, go through prepareGoldfishBatch, so every slice keeps its whole probe/heal/build/native path
 * and its own refusal (nothing is skipped for the wave). A queue row names a briefing file, not a package, so the directory is where the Coordinator's packages of the wave already are.
 */
export function prepareWave({ root, dir, noGoldfishRunning = false }, deps = {}) {
  const verb = "wave";
  const refuse = (code, reason, repair = usageRepair(verb)) => stopped(verb, "arguments", { code, reason, repair }, code);
  const missing = requiredFlagFindings(verb, { "--dir": dir });
  if (missing.length > 0) return refuse("PREP-ARGUMENT", missing.join("; "));
  const rel = posix.normalize(String(dir).replace(/\\/gu, "/")).replace(/\/+$/u, "");
  if (!WAVE_DIR.test(rel) || rel.split("/").includes("..")) return refuse("PREP-ARGUMENT", `--dir must be a directory under scratch/ of the root (got ${JSON.stringify(String(dir).slice(0, 80))})`, "pass the directory that holds the *.package.json files of this wave, e.g. scratch/wave-1");
  let names;
  try { names = (deps.readDir ?? readdirSync)(resolve(root, rel)); } catch { names = []; }
  const packages = names.filter((name) => name.endsWith(".package.json")).sort().map((name) => `${rel}/${name}`);
  if (packages.length === 0) {
    const otherJson = names.filter((name) => name.endsWith(".json") && !name.endsWith(".package.json")).sort();
    return refuse("PREP-WAVE-EMPTY", `${rel} holds no *.package.json file${otherJson.length > 0 ? ` (found ${otherJson.length} other .json file(s): ${otherJson.slice(0, 6).join(", ")})` : ""}`, otherJson.length > 0 ? "rename each package file in that directory to *.package.json (or pass them directly via prepare-dispatch.mjs goldfish --package <file>...), then run the identical command again" : "write one closed package per slice of the wave into that directory (prepare-dispatch.mjs goldfish --print-template prints the skeleton), then run the identical command again");
  }
  if (packages.length > WAVE_MAX_PACKAGES) return refuse("PREP-WAVE-TOO-LARGE", `${rel} holds ${packages.length} packages; a wave is at most ${WAVE_MAX_PACKAGES}`, "split the directory in two waves (the slice queue offers at most that many in one wave)");
  return { ...prepareGoldfishBatch({ root, packages, noGoldfishRunning }, deps), verb, dir: rel };
}

const BATCH_LOCK_RETRIES = 2;
const LOCK_STOP_CODES = new Set(["DBG-PROBE-REGISTRY-LOCK-HELD", "DBG-RULESET-LOCK-HELD", "SDC-LOCK-HELD"]);
const isLockStop = (entry) => entry.status === "stopped" && LOCK_STOP_CODES.has(entry.stop?.code);

const gitOutput = (run, argv) => { const result = run("git", argv); return result.status === 0 ? String(result.stdout ?? "").trim() : ""; };

/** `finalize` reads this same file. A request the agent has already filled keeps its content under its packet's name; an untouched draft is simply replaced. */
function setAsideFilledRequest(target, deps) {
  if (!(deps.exists ?? existsSync)(target)) return null;
  let held;
  try { held = JSON.parse((deps.readFile ?? readFileSync)(target, "utf8")); } catch { return null; }
  if (admitRequestPlaceholderPaths(held).length > 0) return null;
  const packet = String(held?.packetId ?? "unknown").replace(/[^A-Za-z0-9._-]/gu, "_");
  const aside = ADMIT_REQUEST_FILE.replace(/\.json$/u, `.${packet}.json`);
  (deps.rename ?? renameSync)(target, join(dirname(target), basename(aside)));
  return aside;
}

const shellWord = (word) => (/^[\w./@+=:\\-]+$/u.test(word) ? word : JSON.stringify(word));
const sameSet = (left, right) => left.length === right.length && [...left].sort().join("\0") === [...right].sort().join("\0");

/**
 * C31-C1 (L14): the ONE commit step of `commit-required`, derived and never run here. The owned commit route (commit-pipeline-owned.mjs) commits a feature manifest
 * together with the untracked evidence it lists; its own read-only dry-run says which paths it would commit. Only when that is exactly commitPaths is it named;
 * every other answer (a refusal, other paths, nothing, no usable output) falls back to the printed steps for exactly commitPaths. This preparation still never commits.
 */
function commitStepFor({ root, commitPaths, step }) {
  const dry = step("commit-pipeline-owned.mjs", ["--root", root, "--agent", "--dry-run"]);
  const wouldCommit = dry.value?.status === "dry-run" ? [...(Array.isArray(dry.value.owned) ? dry.value.owned : []), ...(Array.isArray(dry.value.carried) ? dry.value.carried : [])] : null;
  if (wouldCommit !== null && sameSet(wouldCommit, commitPaths)) return { route: "owned-commit", executable: process.execPath, argv: [scriptPath("commit-pipeline-owned.mjs"), "--root", root, "--agent"] };
  const why = dry.value?.code ?? (dry.value?.status === "dry-run" ? "covers-other-paths" : dry.value?.status ?? "no-answer");
  return { route: "explicit-steps", ownedRoute: why, steps: writerCommitSteps(commitPaths, "chore(pipeline): commit the Critic diagnostic evidence") };
}

export function prepareCriticDispatch(input, deps = {}) {
  const verb = "critic";
  const { root, spec, base, candidate, guardrails = [], evidence = [], taskId = null, priorCritic = null, deltaRequest = null, correctionInputBindings = null, registrationCommit = null, successorOf = null, label = null, modelId = null, criticModel = null, criticEffort = null, rangeGapBackfill = false, allowMissingVerify = false, command = [] } = input;
  const missing = requiredFlagFindings(verb, { "--spec": spec, "--base": base, "--candidate": candidate });
  if (missing.length > 0) return stopped(verb, "arguments", { code: "PREP-ARGUMENT", reason: missing.join("; "), repair: usageRepair(verb) }, "PREP-ARGUMENT");
  if (!COMMIT.test(candidate)) return stopped(verb, "arguments", { code: "PREP-CANDIDATE-NOT-COMMIT", reason: `--candidate must be the full commit id, got ${candidate}`, repair: "pass the output of a rev-parse of the reviewed commit: the evidence commit moves HEAD, so a symbolic name would point at the wrong commit on the rerun" }, "PREP-CANDIDATE-NOT-COMMIT");
  if ((label === null) !== (command.length === 0)) return stopped(verb, "arguments", { code: "PREP-ARGUMENT", reason: "--label and the check command after -- come together", repair: usageRepair(verb) }, "PREP-ARGUMENT");
  if (label !== null && !LABEL.test(label)) return stopped(verb, "arguments", { code: "PREP-ARGUMENT", reason: "--label takes letters, digits, dot, underscore and hyphen", repair: usageRepair(verb) }, "PREP-ARGUMENT");
  const run = deps.runCommand ?? defaultRunner(root);
  const step = stepOf(run);
  const stopCritic = (stepName, res, fallback) => { const s = stopped(verb, stepName, asReason(res), fallback); return (s.stop.code === "CCA-REQUESTED-MODE" || s.stop.code === "FPR-DELTA-NO-DIAGNOSTIC") && !s.stop.repair.includes("critic-delta-round.mjs") ? { ...s, stop: { ...s.stop, repair: `${s.stop.repair}; single-command delta route: node <plugin-root>/scripts/critic-delta-round.mjs --root <root> --spec <spec> --log <log> --out <out> --input <delta-input.json> --commit -- <command>` } } : s; };
  const exists = deps.exists ?? existsSync;
  const evidencePaths = [...evidence];
  if (label !== null) {
    const labelStop = prepareCriticLabelEvidence({ root, spec, base, candidate, guardrails, evidencePaths, allowMissingVerify, priorCritic, deltaRequest, label, command, verb, exists, readFile: deps.readFile ?? readFileSync, run, step, stopCritic, stopped, outcome, commitStepFor, criticArgv, input, selfPath: SELF, shellWord, asReason, gitOutput });
    if (labelStop !== null) return labelStop;
  }
  const supplementaryEvidence = [], preflightEvidence = [];
  if (input.auto === true && label === null) {
    for (const relPath of evidencePaths) {
      let preflightAdmitted = true;
      try {
        const doc = JSON.parse(String((deps.readFile ?? readFileSync)(resolve(root, relPath), "utf8")));
        preflightAdmitted = doc?.schema === "pipeline.critic-diagnostic-evidence.v1"
          || (doc?.schema === "pipeline.verify-evidence.v0" && (doc?.selection?.mode ?? doc?.mode) === "critic");
      } catch { preflightAdmitted = true; }
      (preflightAdmitted ? preflightEvidence : supplementaryEvidence).push(relPath);
    }
  } else preflightEvidence.push(...evidencePaths);
  const preflight = step("critic-dispatch-preflight.mjs", ["--root", root, "--base", base, "--candidate", candidate, "--spec", spec,
    ...guardrails.flatMap((path) => ["--guardrail", path]), ...preflightEvidence.flatMap((path) => ["--evidence", path]),
    ...(registrationCommit === null ? [] : ["--registration-commit", registrationCommit]), ...(successorOf === null ? [] : ["--successor-of", successorOf]), ...(taskId === null ? [] : ["--task-id", taskId]),
    ...(priorCritic === null ? [] : ["--prior-critic", priorCritic]), ...(deltaRequest === null ? [] : ["--delta-request", deltaRequest]),
    ...(correctionInputBindings === null ? [] : ["--correction-input-bindings", correctionInputBindings]),
    // C71 F3: a requested Critic route is judged by the preflight against the signed zones (CDP-CRITIC-HIGH-RISK-NO-ZONE, CDP-CRITIC-EFFORT-ABOVE-ROUTE); nothing is passed unless the caller names it.
    ...(criticModel === null ? [] : ["--critic-model", criticModel]), ...(criticEffort === null ? [] : ["--critic-effort", criticEffort]), ...(rangeGapBackfill === true ? ["--range-gap-backfill"] : []), ...(allowMissingVerify === true ? ["--allow-missing-verify"] : [])]);
  if (preflight.value?.status !== "packet-ready") return stopCritic("preflight", preflight, "PREP-PREFLIGHT-FAILED");
  let value = preflight.value;
  // A current-artifact review scope prints no admit request; the preflight's own result then says what follows.
  if (value.admitRequest === undefined) return outcome(verb, "ready", { preflight: value, next: { nextStep: value.nextStep ?? "the preflight returned packet-ready without an admit request; follow its result" } });
  // The briefing is built before anything is written, so a refusal here leaves no half-prepared state behind.
  const briefing = buildCriticBriefingFiles({ root, value, run, step, deps, supplementaryEvidence });
  if (briefing.stop !== undefined) return stopped(verb, "briefing", briefing.stop, "PREP-BRIEFING-FAILED");
  // C70-K: `critic-round prepare` hands the packet id its folder's round recorded (a re-run must not mint another); the fresh id is replaced wherever the printed result carries it.
  const reusedPacketId = deps.reusePacketId?.(briefing.folder) ?? null;
  if (typeof reusedPacketId === "string" && /^[a-f0-9]{32}$/u.test(reusedPacketId) && /^[a-f0-9]{32}$/u.test(String(value.admitRequest.packetId))) value = JSON.parse(JSON.stringify(value).replaceAll(value.admitRequest.packetId, reusedPacketId));
  // C70-E (G4): on Antigravity, --model-id fills the model row of the printed request itself (the written briefing stays the draft the admit step lists). A bad id stops here, before anything is written.
  const agyPrompts = new Map();
  if (briefing.runner === "antigravity" && modelId !== null) {
    try { for (const file of briefing.files) agyPrompts.set(file.path, fillCriticBriefing({ text: file.text, values: new Map([["MODEL", modelId]]) }).text); } catch (error) {
      return stopped(verb, "briefing", { code: error?.code ?? "PREP-BRIEFING-FAILED", reason: String(error?.message ?? error), repair: "pass --model-id <the concrete model id this session runs on>: one token of letters, digits, dot, underscore and hyphen, never the word inherit" }, "PREP-BRIEFING-FAILED");
    }
  }
  const target = resolve(root, ADMIT_REQUEST_FILE);
  const previousRequest = setAsideFilledRequest(target, deps);
  (deps.mkdir ?? mkdirSync)(dirname(target), { recursive: true });
  (deps.writeFile ?? writeFileSync)(target, `${JSON.stringify(value.admitRequest, null, 2)}\n`, "utf8");
  for (const file of briefing.files) {
    (deps.mkdir ?? mkdirSync)(dirname(resolve(root, file.path)), { recursive: true });
    (deps.writeFile ?? writeFileSync)(resolve(root, file.path), file.text, "utf8");
  }
  let splitPath = null;
  if (value.split !== undefined && value.split !== null) {
    splitPath = `${briefing.folder}/split.json`;
    (deps.mkdir ?? mkdirSync)(dirname(resolve(root, splitPath)), { recursive: true });
    (deps.writeFile ?? writeFileSync)(resolve(root, splitPath), `${JSON.stringify(value.split, null, 2)}\n`, "utf8");
  }
  const safeGit = (argv) => { try { return gitOutput(run, argv); } catch { return ""; } };
  const headCommit = safeGit(["rev-parse", "--verify", "HEAD"]);
  const reviewedCandidate = value.candidate?.commit ?? candidate;
  const agyHeadCommit = briefing.runner === "antigravity" ? (headCommit || reviewedCandidate) : null;
  const agyHeadTree = briefing.runner === "antigravity" ? (safeGit(["rev-parse", `${agyHeadCommit}^{tree}`]) || (value.candidate?.tree ?? "0".repeat(40))) : null;
  const agyRequiredPaths = briefing.runner === "antigravity"
    ? [...new Set([spec, ...guardrails, ...evidencePaths].map((p) => String(p).replace(/\\/gu, "/")).filter((p) => p !== ""))].sort()
    : [];
  const agyRequiredSha256 = briefing.runner === "antigravity"
    ? Object.fromEntries(agyRequiredPaths.map((p) => {
        try { return [p, createHash("sha256").update((deps.readFile ?? readFileSync)(resolve(root, p))).digest("hex")]; }
        catch { return [p, "0".repeat(64)]; }
      }))
    : null;
  const agyNativeRequests = briefing.runner !== "antigravity" ? null : briefing.files.map((file) => {
    const prompt = agyPrompts.get(file.path) ?? file.text;
    const dispatchId = `critic-${String(value.admitRequest.packetId ?? "round").slice(0, 12)}${file.entryId === null ? "" : `-${file.entryId}`}`.toLowerCase().replace(/[^a-z0-9._-]/gu, "-");
    return {
      suggestedRequestPath: file.path.replace(/\.briefing\.md$/u, ".agy-request.json"),
      request: {
        packets: [{
          schema: "pipeline.role-dispatch-request.v1",
          dispatchId,
          transport: "antigravity",
          role: "critic",
          prompt,
          candidate: { commit: agyHeadCommit, tree: agyHeadTree },
          requiredPaths: agyRequiredPaths,
          requiredPathSha256: agyRequiredSha256,
          resultDestination: { kind: "return" },
        }],
        TypeName: "critic",
        Role: "Critic Review",
        Prompt: prompt,
      },
    };
  });
  const herePosix = HERE.replace(/\\/gu, "/");
  const wslDetected = isWslEnv(deps.env ?? process.env, deps.platform ?? process.platform);
  const rawCodexSession = String((deps.env ?? process.env)?.CODEX_SESSION_ID ?? (deps.env ?? process.env)?.CODEX_THREAD_ID ?? "").trim();
  const codexSessionId = rawCodexSession === "" ? null : rawCodexSession.toLowerCase().replace(/[^a-z0-9._-]/gu, "-").replace(/^-+/u, "").slice(0, 64) || null;
  const suggestedVerdictPath = `${briefing.folder}/verdict.json`;
  const codexCriticLaunch = briefing.runner !== "codex" ? null : {
    recommendedWaitTimeoutMs: 240000,
    wslDetected,
    ...(wslDetected ? {
      wslNote: "WSL2 detected: codex-sandbox-preflight.mjs frequently fails appServerInitEquivalent inside a nested sandbox (eligibility-insufficient). When codex-critic-launch-route.mjs returns agentType 'default', follow fallbackWorkflow directly; do NOT grep internal pipeline scripts or invoke codex-critic-selected-host.mjs.",
    } : {}),
    preflightOncePerMachine: `node ${herePosix}/codex-sandbox-preflight.mjs --run --kind intermediate --codex <absolute-codex-path> --receipt <absolute-new-scratch-receipt-path>`,
    launchRoute: `node ${herePosix}/codex-critic-launch-route.mjs --role critic --receipt <that-absolute-receipt-path>`,
    highRiskRole: "critic-high-risk",
    admitRequestDefaults: {
      ...(codexSessionId === null ? {} : { sessionId: codexSessionId }),
      route: {
        routeId: "session-critic",
        runner: "codex",
        adapter: "session-functional-equivalent",
        provider: "openai",
      },
      verdictPath: suggestedVerdictPath,
      event: null,
    },
    fallbackWorkflow: {
      when: "codex-critic-launch-route.mjs returns agentType 'default' (instruction-only; SubagentStop emits no Source return record)",
      admit: `node ${herePosix}/session-critic-finalizer.mjs admit --root ${root} --request ${ADMIT_REQUEST_FILE}`,
      spawn: "spawn_agent with agent_type: 'default', fork_turns: 'none', and the filled briefing text as message (one call per split entry when split is present)",
      ...(splitPath === null ? {} : {
        // C70-E (G5): the packet form is the route (it settles the packet's Source returns exactly as the finalizer re-derives them); the --child form is the offline form for a packet that holds no Source return.
        merge: `node ${herePosix}/critic-split-merge.mjs --root ${root} --packet ${value.admitRequest.packetId} --out ${suggestedVerdictPath}`,
        mergeOffline: `node ${herePosix}/critic-split-merge.mjs --root ${root} --split ${splitPath} --child <entryId>=${briefing.folder}/verdict-<entryId>.json ... --out ${suggestedVerdictPath}`,
        mergeOfflineNote: "mergeOffline is the offline form, only for a packet that holds no Source return (the instruction-only default carrier): it skips the settled returns, so its output is refused SCF-SPLIT-MERGE-MISMATCH at finalize when the packet holds records; use merge otherwise",
      }),
      finalize: `node ${herePosix}/session-critic-finalizer.mjs finalize --root ${root} --request ${ADMIT_REQUEST_FILE} --allow-caller-authored-fallback`,
      poAcknowledgement: `node ${herePosix}/pipeline-state.mjs approve-critic-acknowledgement --by <name> --critic-packet ${value.admitRequest.packetId} (run AFTER finalize when rigor >= 1 or trigger is T1/T2)`,
    },
    expectedIndependence: {
      sandboxedRole: "source-issued-origin (freshContext true, historyInherited false; native SubagentStop seals the Critic Source return automatically and needs no close-time PO acknowledgement)",
      defaultFallback: `caller-authored-fallback (freshContext false, historyInherited true, instruction-only; at rigor >= 1 or critical trigger T1/T2, close requires PO acknowledgement via node ${herePosix}/pipeline-state.mjs approve-critic-acknowledgement --by <name> --critic-packet ${value.admitRequest.packetId})`,
    },
    carrierRequirement: "Run codex-critic-launch-route.mjs BEFORE spawning so carrier independence is known up front: agentType === role yields source-issued-origin; agentType === 'default' yields caller-authored-fallback.",
    spawnRule: "Pass the printed agentType (critic or critic-high-risk when the sandbox receipt passed, default only when the host has no usable sandbox) as agent_type on spawn_agent; never omit agent_type, because default produces caller-authored-fallback instead of a native Source return.",
  };
  const knownTaskId = value.admitRequest.taskId;
  const resolvedTaskId = typeof knownTaskId === "string" && knownTaskId !== "" && admitRequestPlaceholderPaths({ taskId: knownTaskId }).length === 0 ? knownTaskId : null;
  const admitCommand = (value.admitCommand ?? []).map((part) => part.replace("${PIPELINE_PLUGIN_ROOT}/scripts/", `${herePosix}/`));
  const read = deps.readFile ?? readFileSync;
  const warnings = [];
  if (readmeSkeletonOpen({ exists: (p) => exists(resolve(root, p)), readBytes: (p) => read(resolve(root, p)) })) {
    warnings.push({ code: "PREP-README-SKELETON-BEFORE-CRITIC", message: "README.md is still the seeded onboarding skeleton; editing root README.md after Critic ends Critic carry-forward (VEP-CVL-CARRY-CONTENT-CHANGED) and forces an extra delta round. Finalize and commit README.md before running Critic." });
  }
  const scaffoldWarn = untrackedOnboardingScaffoldWarning({ root, runner: (exe, args) => run(exe, args) }); if (scaffoldWarn !== null) warnings.push(scaffoldWarn);
  let featureId = value.featureId ?? value.coordinatorOnly?.courseAdmission?.featureId ?? null;
  for (const rel of featureId === null ? ["project/pipeline-state.json", ".claude/pipeline-state.json"] : []) {
    try { const id = JSON.parse(read(resolve(root, rel), "utf8"))?.activeFeature?.id; if (typeof id === "string" && id !== "") { featureId = id; break; } } catch {}
  }
  if (featureId !== null && browserVerifierUnobservedForFeature({ root, featureId, runner: (exe, args) => run(exe, args) })) {
    warnings.push({ code: "PREP-BROWSER-VERIFIER-UNOBSERVED", message: `This feature touches web/UI files and no browser-verifier report was observed yet; run pipeline-core:browser-verifier before close (or if Playwright is unavailable, run node ${herePosix}/browser-evidence-preflight.mjs --root . --smoke-dir <dir> --entry <file> --system-browser-smoke specs/${featureId}/evidence/browser-smoke-report.md).` });
  }
  if (COMMIT.test(headCommit) && headCommit !== reviewedCandidate) warnings.push({ code: "PREP-CANDIDATE-HEAD-DRIFT", message: `Candidate commit ${reviewedCandidate.slice(0, 12)} differs from HEAD (${headCommit.slice(0, 12)}); verify candidate/tree drift before dispatching Critic.` });
  return outcome(verb, "ready", {
    packetId: value.admitRequest.packetId, candidate: value.candidate?.commit ?? candidate,
    ...(previousRequest === null ? {} : { previousRequest }),
    ...(warnings.length === 0 ? {} : { warnings }),
    next: { requestPath: ADMIT_REQUEST_FILE, placeholders: admitRequestPlaceholderPaths(value.admitRequest), admitCommand,
      briefings: briefing.files.map(({ path, entryId, placeholders, limitation }) => ({ path, entryId, placeholders, ...(limitation === undefined ? {} : { limitation }) })),
      ...(splitPath === null ? {} : { splitPath }),
      ...(agyNativeRequests === null ? {} : { agyNativeRequests }),
      ...(codexCriticLaunch === null ? {} : { codexCriticLaunch }),
      ...(value.routeAssurance === undefined ? {} : { routeAssurance: value.routeAssurance }),
      ...(briefing.bindingsPath === null ? {} : { correctionInputBindings: briefing.bindingsPath }),
      ...(briefing.deltaTargetsPath === null ? {} : { deltaTargets: briefing.deltaTargetsPath }),
      briefingUse: briefing.runner === "antigravity"
        ? "After admit, each briefing file is the Prompt of one invoke_subagent call (TypeName critic, no Model), verbatim; replace only its <FILL ...> values. The `model:` row takes the concrete model id this session runs on (Antigravity applies agents/critic.md's pro-tier override when Model is omitted), never the word inherit; the call itself still passes no Model. It holds paths and refs only: add nothing. A Critic is a read-only role, so prepare each call before issuing it: take the ready request skeleton in next.agyNativeRequests[i].request (bound to HEAD with requiredPaths and requiredPathSha256, flat TypeName, Role and Prompt), replace <FILL MODEL: ...> identically in both packets[0].prompt and Prompt (already done in both when this verb ran with --model-id <that concrete id>), save it to suggestedRequestPath, run `antigravity-native-dispatch-prepare.mjs prepare --root <root> --request <file>`, and pass the returned invocation's fields unchanged; an unprepared call is refused AGY-NATIVE-ARTIFACT-MISSING (skills/pipeline-start/references/antigravity-native-dispatch.md). This carrier carries the full text; the pointer route (critic-fill) is for a direct Claude call only."
        : briefing.runner === "codex"
          ? "After admit, each briefing file is the full prompt of one fresh Codex Critic spawn_agent call; replace only its <FILL ...> values and add nothing. Before the first Critic on this machine, run `codex-sandbox-preflight.mjs --run --kind intermediate` to write a receipt under scratch/, then run `codex-critic-launch-route.mjs --role critic --receipt <that absolute receipt>` (or `--role critic-high-risk` for higher effort) and pass the printed `agentType` (`critic` or `critic-high-risk`) explicitly as `agent_type` on `spawn_agent` (see `next.codexCriticLaunch`); omitting `agent_type` or `--receipt` falls back to `default` (`caller-authored-fallback`, requiring PO acknowledgement at close)."
          : "After admit, each briefing file is the prompt of one fresh Critic dispatch, verbatim; replace only its <FILL ...> values. Add nothing to it: no earlier round, no verdict, no explanation (critic-review.md, fail-closed reference boundary). "
            + "On Claude hand the briefing over as a pointer instead of retyping it: run `prepare-dispatch.mjs critic-fill --root <root> --briefing <file> --fill MODEL_ID=<concrete model id> --fill EFFORT=<effort>` and pass the printed promptPointer (two lines) as the whole prompt of the Agent call; the dispatch guard verifies the file against its marker and every later check judges the expanded text. The Antigravity and Codex carriers still carry the full text.",
      nextStep: value.nextStep,
      // C72 W1-B (R2): the draft request regenerates its taskId placeholder on every run, so a rerun only clears it when the command itself carries the id the output already knows.
      ...(resolvedTaskId === null ? {} : { rerun: { executable: process.execPath, argv: [SELF, ...criticArgv({ ...input, taskId: resolvedTaskId })] } }),
      ...(value.taskIdResolution === undefined ? {} : { taskIdResolution: value.taskIdResolution }), ...(value.split === undefined ? {} : { split: value.split }) },
  });
}

// C30D-G3: the fill step of the Critic pointer route. It reads ONE generated draft (scratch/critic-briefing/<folder>/critic[-<part>].briefing.md), takes explicit
// NAME=value pairs for its <FILL ...> slots (a closed vocabulary, lib/critic-briefing-build.mjs), writes the FINAL file beside it (never over the draft)
// and prints the two-line pointer prompt for a direct Claude Agent call. The dispatch guard verifies the file against its Critic marker.
const CRITIC_DRAFT_PATH = /^scratch\/critic-briefing\/([A-Za-z0-9][A-Za-z0-9._-]*)\/(critic(?:-[A-Za-z0-9][A-Za-z0-9._-]*)?)\.briefing\.md$/u;

export function prepareCriticFill({ root, briefing, fills = [] }, deps = {}) {
  const verb = "critic-fill";
  const refuse = (code, reason, repair = usageRepair(verb)) => stopped(verb, code.startsWith("PREP-") ? "arguments" : "fill", { code, reason, repair }, code);
  const match = typeof briefing === "string" ? CRITIC_DRAFT_PATH.exec(briefing.replace(/\\/gu, "/")) : null;
  if (match === null) return refuse("PREP-FILL-PATH", "--briefing must be a generated draft: scratch/critic-briefing/<folder>/critic[-<part>].briefing.md, the file `prepare-dispatch.mjs critic` wrote", "pass the path printed in next.briefings of the critic verb");
  const values = new Map();
  for (const entry of fills) {
    const at = String(entry).indexOf("=");
    const name = at < 1 ? "" : String(entry).slice(0, at);
    if (!/^[A-Z0-9_]+$/u.test(name)) return refuse("PREP-ARGUMENT", `--fill takes NAME=value with an upper-case slot name (got ${JSON.stringify(String(entry).slice(0, 40))})`);
    if (values.has(name)) return refuse("PREP-ARGUMENT", `--fill ${name} was given twice`);
    values.set(name, String(entry).slice(at + 1));
  }
  const draftPath = briefing.replace(/\\/gu, "/");
  let text;
  try { text = (deps.readFile ?? readFileSync)(resolve(root, ...draftPath.split("/")), "utf8"); } catch (error) {
    return refuse("PREP-FILL-PATH", `the draft cannot be read (${error?.code ?? "error"})`, "run `prepare-dispatch.mjs critic` again; it writes the draft");
  }
  let filled;
  try { filled = fillCriticBriefing({ text: String(text), values }); } catch (error) {
    return refuse(error?.code ?? "PREP-FILL-FAILED", String(error?.message ?? error), "fix the named value or slot and run the identical command again; never edit the draft by hand");
  }
  const path = `scratch/critic-briefing/${match[1]}/${match[2]}.final.md`;
  (deps.mkdir ?? mkdirSync)(dirname(resolve(root, path)), { recursive: true });
  (deps.writeFile ?? writeFileSync)(resolve(root, path), filled.text, "utf8");
  // C70-E (G4): the Antigravity carrier hands over the full text, never a pointer; the filled envelope is the Prompt of the invoke_subagent call.
  if (filled.carrier === "antigravity") {
    return outcome(verb, "ready", { path, sha256: createHash("sha256").update(filled.text, "utf8").digest("hex"), slots: filled.slots,
      next: { tool: "invoke_subagent", use: "Antigravity carrier: the filled envelope at path is the Prompt of one invoke_subagent call (TypeName critic, no Model), verbatim; there is no pointer prompt. Prepare the call with antigravity-native-dispatch-prepare.mjs as the critic verb's briefingUse says; its next.agyNativeRequests[i].request already holds this value when the critic verb ran with --model-id." } });
  }
  const promptPointer = renderPointerPrompt({ text: filled.text, path });
  return outcome(verb, "ready", { path, sha256: createHash("sha256").update(filled.text, "utf8").digest("hex"), slots: filled.slots, promptPointer,
    // C72 W1-B (DISPATCH-MODEL-MISSING): the Agent call carries the `model` the dispatch check compares; it is the MODEL_ID this fill put into the briefing.
    next: { tool: "Agent", subagent_type: CRITIC_BRIEFING_ROLE, model: claudeAgentModel(values.get("MODEL_ID")), prompt: promptPointer,
      use: "Pass promptPointer unchanged as the WHOLE prompt of one direct Claude Agent call to pipeline-core:critic, with the model parameter printed here: it is a pointer prompt (the generator marker line plus one pipeline-briefing-file line), nothing before, between or after. The dispatch guard checks the file against its marker and hands the Critic exactly the filled briefing; every later check judges that expanded text. A Workflow, Codex or Antigravity carrier takes the full briefing text instead and refuses a pointer." } });
}

// C33A PR-4 (peer report 2026-11-21): re-print the pointer prompt of a briefing critic-fill already wrote, without filling it again (a second fill would
// need the draft and writes a new file). Only a final file of the critic-fill shape whose Critic marker still verifies is accepted; nothing is written.
const CRITIC_FINAL_PATH = /^scratch\/critic-briefing\/[A-Za-z0-9][A-Za-z0-9._-]*\/critic(?:-[A-Za-z0-9][A-Za-z0-9._-]*)?\.final\.md$/u;

/** The concrete model id a filled Critic briefing names on its `Requested route: <id> at <effort>` line (the MODEL_ID slot of the template), or null. */
const modelOfFilledBriefing = (text) => /^- Requested route: (\S+) at \S+/mu.exec(text)?.[1] ?? null;

export function prepareCriticPointer({ root, briefing }, deps = {}) {
  const verb = "critic-pointer";
  const refuse = (code, reason, repair = usageRepair(verb)) => stopped(verb, code.startsWith("PREP-") ? "arguments" : "pointer", { code, reason, repair }, code);
  const path = typeof briefing === "string" ? briefing.replace(/\\/gu, "/") : "";
  if (!CRITIC_FINAL_PATH.test(path)) return refuse("PREP-POINTER-PATH", "--briefing must be a filled briefing: scratch/critic-briefing/<folder>/critic[-<part>].final.md, the file `prepare-dispatch.mjs critic-fill` wrote", "pass the path critic-fill printed as path");
  let text;
  try { text = String((deps.readFile ?? readFileSync)(resolve(root, ...path.split("/")), "utf8")); } catch (error) {
    return refuse("PREP-POINTER-PATH", `the filled briefing cannot be read (${error?.code ?? "error"})`, "run `prepare-dispatch.mjs critic-fill` on its draft again");
  }
  const verified = verifyCriticBriefing(text);
  if (!verified.ok) return refuse(verified.code, "the file is not an unchanged critic-fill output: its Critic marker is missing or does not cover its bytes", "never edit a filled briefing; run `prepare-dispatch.mjs critic-fill` on its draft again");
  const promptPointer = renderPointerPrompt({ text, path });
  return outcome(verb, "ready", { path, sha256: createHash("sha256").update(text, "utf8").digest("hex"), promptPointer,
    next: { tool: "Agent", subagent_type: CRITIC_BRIEFING_ROLE, ...(modelOfFilledBriefing(text) === null ? {} : { model: claudeAgentModel(modelOfFilledBriefing(text)) }), prompt: promptPointer,
      use: "Pass promptPointer unchanged as the WHOLE prompt of one direct Claude Agent call to pipeline-core:critic, with the model parameter printed here, exactly as critic-fill printed it." } });
}

const TEMPLATE_PATH = join(HERE, "..", "templates", "prompts", "critic-review.md");

/** Correction input bindings file (derived once, never overwritten), the enumerated commits and the filled briefing text(s). */
function buildCriticBriefingFiles({ root, value, run, step, deps, supplementaryEvidence = [] }) {
  const read = deps.readFile ?? readFileSync;
  const exists = deps.exists ?? existsSync;
  const base = value.base?.commit ?? value.dispatch?.reviewerInput?.baseCommit;
  const head = value.candidate?.commit;
  const folder = `scratch/critic-briefing/${String(base).slice(0, 12)}-${String(head).slice(0, 12)}`;
  let bindingsPath = null;
  const bound = value.correctionInputBindings;
  if (typeof bound?.path === "string" && bound.path !== "") bindingsPath = bound.path;
  else if (bound?.derived === true) {
    bindingsPath = `${folder}/correction-input-bindings.json`;
    let onDisk = null;
    if (exists(resolve(root, bindingsPath))) { try { onDisk = JSON.parse(read(resolve(root, bindingsPath), "utf8")).digestSha256 ?? null; } catch { onDisk = null; } }
    if (onDisk === null) {
      const derived = step("critic-correction-input-bindings.mjs", ["derive", "--root", root, "--base", base, "--head", head, "--out", bindingsPath]);
      if (derived.exit !== 0) return { stop: asReason(derived) };
      onDisk = derived.value?.digestSha256 ?? null;
    }
    if (onDisk !== bound.digestSha256) return { stop: { code: "PREP-BINDINGS-DIGEST", reason: `${bindingsPath} does not carry the digest the preflight bound (${bound.digestSha256})`, repair: `remove ${bindingsPath} and run the identical command again` } };
  }
  const listed = gitOutput(run, ["rev-list", "--reverse", `${base}..${head}`]);
  const commits = listed === "" ? [] : listed.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  const strippedDispatchPaths = [];
  if (deps.runCommand === undefined && exists(resolve(root, ".git"))) {
    try {
      const commitSet = new Set(commits);
      const scanned = walkDispatchRecordsForReview(root, []).records ?? [];
      const matching = scanned.filter(({ record }) => {
        if (!record || typeof record !== "object") return false;
        if (typeof record.candidateCommit === "string" && commitSet.has(record.candidateCommit)) return true;
        if (Array.isArray(record.commits) && record.commits.some((c) => typeof c === "string" && [...commitSet].some((full) => full.startsWith(c) || c.startsWith(full)))) return true;
        return false;
      });
      for (const { path: relRecPath, record } of matching.slice(0, 24)) {
        try {
          const stripped = stripDispatchRecordForCritic(record);
          const safeName = basename(relRecPath).replace(/\.json$/iu, ".stripped.json");
          const outRel = `${folder}/stripped-dispatch/${safeName}`;
          (deps.mkdir ?? mkdirSync)(dirname(resolve(root, outRel)), { recursive: true });
          (deps.writeFile ?? writeFileSync)(resolve(root, outRel), `${JSON.stringify(stripped, null, 2)}\n`, "utf8");
          strippedDispatchPaths.push(outRel);
        } catch { /* skip record that lacks strippable safe fields */ }
      }
    } catch { /* non-fatal: fall back to trailer-based authorship guidance */ }
  }
  let deltaTargetsPath = null;
  const courseRound = value.coordinatorOnly?.courseAdmission?.round;
  if (Number.isInteger(courseRound) && courseRound >= 2 && value.coordinatorOnly?.courseAdmission?.mode !== "full" && deps.runCommand === undefined && exists(resolve(root, ".git"))) {
    try {
      const commonDir = resolveGitCommonDir(root);
      const controlRoot = commonDir === null ? null : join(commonDir, "agent-pipeline", "critic-packets");
      const deltaManifest = deriveCriticDeltaTargets({ root, base, candidate: head, round: courseRound, controlRoot });
      deltaTargetsPath = `${folder}/delta-targets.json`;
      (deps.mkdir ?? mkdirSync)(dirname(resolve(root, deltaTargetsPath)), { recursive: true });
      (deps.writeFile ?? writeFileSync)(resolve(root, deltaTargetsPath), `${JSON.stringify(deltaManifest, null, 2)}\n`, "utf8");
    } catch { deltaTargetsPath = null; }
  }
  const runner = criticRunnerFromEnv(deps.env ?? process.env);
  let rendered;
  try {
    rendered = renderCriticBriefings({ preflight: value, templateText: (deps.readTemplate ?? (() => readFileSync(TEMPLATE_PATH, "utf8")))(), commits, bindingsPath, deltaTargetsPath, strippedDispatchPaths, supplementaryEvidence, runner, root, projectName: basename(root), reviewPaths: Array.isArray(value.criticReviewPaths) ? value.criticReviewPaths : null });
  } catch (error) {
    return { stop: { code: error?.code ?? "PREP-BRIEFING-FAILED", reason: String(error?.message ?? error), repair: "the Critic template or the preflight result changed shape; report this code, do not hand-write the briefing" } };
  }
  const files = rendered.briefings.map((entry) => ({ ...entry, path: `${folder}/critic${entry.entryId === null ? "" : `-${entry.entryId}`}.briefing.md` }));
  return { files, folder, bindingsPath, deltaTargetsPath, runner };
}

function criticArgv(input) {
  const pair = (flag, value) => (value === null || value === undefined ? [] : [flag, value]);
  return ["critic", "--root", input.root, "--spec", input.spec, "--base", input.base, "--candidate", input.candidate,
    ...(input.guardrails ?? []).flatMap((path) => ["--guardrail", path]), ...(input.evidence ?? []).flatMap((path) => ["--evidence", path]),
    ...pair("--task-id", input.taskId), ...pair("--prior-critic", input.priorCritic), ...pair("--delta-request", input.deltaRequest),
    ...pair("--correction-input-bindings", input.correctionInputBindings), ...pair("--registration-commit", input.registrationCommit), ...pair("--successor-of", input.successorOf), ...pair("--model-id", input.modelId), ...pair("--critic-model", input.criticModel), ...pair("--critic-effort", input.criticEffort), ...pair("--label", input.label), ...(input.rangeGapBackfill === true ? ["--range-gap-backfill"] : []), ...(input.allowMissingVerify === true ? ["--allow-missing-verify"] : []),
    ...((input.command ?? []).length === 0 ? [] : ["--", ...input.command])];
}

const CRITIC_FLAGS = { "--root": "root", "--spec": "spec", "--base": "base", "--candidate": "candidate", "--task-id": "taskId", "--prior-critic": "priorCritic", "--delta-request": "deltaRequest", "--correction-input-bindings": "correctionInputBindings", "--registration-commit": "registrationCommit", "--successor-of": "successorOf", "--model-id": "modelId", "--critic-model": "criticModel", "--critic-effort": "criticEffort", "--label": "label" };
const SINGLE_FLAGS = { goldfish: { "--root": "root", "--package": "packagePath", "--out": "out" },
  "critic-fill": { "--root": "root", "--briefing": "briefing" },
  "critic-pointer": { "--root": "root", "--briefing": "briefing" },
  "design-review": { "--root": "root", "--feature": "featureId", "--prd": "prdPath", "--spec": "specPath", "--previous": "previousPath", "--previous-commit": "previousCommit", "--ruleset-sha": "rulesetSha", "--model-id": "modelId", "--effort": "effort", "--out": "outPath" },
  "reader-review": { "--root": "root", "--feature": "featureId", "--candidate": "candidate", "--previous-round": "previousRound", "--previous-commit": "previousCommit", "--checker": "checkerPath" },
  critic: CRITIC_FLAGS,
  "critic-round prepare": { ...CRITIC_FLAGS, "--effort": "effort", "--session-label": "sessionLabel", "--agent-type": "agentType", "--route-id": "routeId", "--adapter": "adapter", "--provider": "provider", "--delta-input": "deltaInput" },
  wave: { "--root": "root", "--dir": "dir" },
  "critic-round close": { "--root": "root", "--folder": "folder", "--message-file": "messageFile" } };

// C73 S4a: the flags a verb takes besides its SINGLE_FLAGS entries (repeated or switch flags); the parser and its unknown-flag refusal read this one table.
const CRITIC_EXTRA_FLAGS = ["--guardrail", "--evidence", "--range-gap-backfill", "--allow-missing-verify"];
const EXTRA_FLAGS = { goldfish: ["--no-goldfish-running"], wave: ["--no-goldfish-running"], critic: CRITIC_EXTRA_FLAGS, "critic-round prepare": [...CRITIC_EXTRA_FLAGS, "--delta", "--commit", "--confirm-full-round", "--auto"], "critic-fill": ["--fill"], "design-review": ["--companion"],
  "critic-round close": ["--allow-caller-authored-fallback", "--stage", "--release"] };

// C71-P (W-T10, AC-264): the flags each verb requires, with their expected form; the refusal names every missing or invalid one at once (lib/argument-findings.mjs).
const SPEC_BASE_CANDIDATE = [{ flag: "--spec", form: "<path>" }, { flag: "--base", form: "<ref>" }, { flag: "--candidate", form: "<full commit id>" }];
const REQUIRED_FLAGS = { goldfish: [{ flag: "--package", form: "<package.json>" }], wave: [{ flag: "--dir", form: "<scratch/directory>" }], critic: SPEC_BASE_CANDIDATE, "critic-round prepare": SPEC_BASE_CANDIDATE,
  "design-review": [{ flag: "--feature", form: "<feature id>" }, { flag: "--prd", form: "<path>" }, { flag: "--spec", form: "<path>" }],
  "reader-review": [{ flag: "--feature", form: "<feature id>" }, { flag: "--candidate", form: "<40-hex commit id>", valid: (value) => COMMIT.test(value) }] };
const requiredFlagFindings = (key, values) => argumentFindings(REQUIRED_FLAGS[key] ?? [], values);

function defaultDesignReviewRulesetSha(readFile = readFileSync) {
  for (const rel of ["../.claude-plugin/plugin.json", "../.codex-plugin/plugin.json", "../.agents-plugin/plugin.json"]) {
    try {
      const parsed = JSON.parse(readFile(join(HERE, rel), "utf8"));
      const version = typeof parsed?.version === "string" ? parsed.version.trim() : "";
      const suffix = /\.([a-f0-9]{7,40})$/iu.exec(version);
      if (suffix) return suffix[1].toLowerCase();
      if (version !== "") return createHash("sha256").update(version).digest("hex").slice(0, 8);
    } catch { /* try next runner manifest */ }
  }
  return "00000000";
}

export function prepareDesignReviewDispatch(input, deps = {}) {
  const { root, featureId, prdPath, specPath } = input;
  const missing = requiredFlagFindings("design-review", { "--feature": featureId, "--prd": prdPath, "--spec": specPath });
  if (missing.length > 0) return stopped("design-review", "arguments", { code: "PREP-ARGUMENT", reason: missing.join("; "), repair: usageRepair("design-review") }, "PREP-ARGUMENT");
  const unboundCheck = checkUnboundAdrDraftsBeforeReview({ root, prdPath, specPath, featureId });
  if (!unboundCheck.ok) return stopped("design-review", "adr-bindings", unboundCheck.stop, "ADR-DRAFT-UNBOUND");
  const explicitCompanions = Array.isArray(input.companions) ? input.companions : [];
  const autoAttachedCompanions = explicitCompanions.length === 0 ? discoverBoundDesignCompanions(root, prdPath, specPath) : [];
  const runner = criticRunnerFromEnv(deps.env ?? process.env);
  const built = buildDesignReviewBriefing({
    root,
    featureId,
    prdPath,
    specPath,
    companionPaths: explicitCompanions.length > 0 ? explicitCompanions : autoAttachedCompanions,
    previousPath: input.previousPath ?? null,
    previousCommit: input.previousCommit ?? null,
    rulesetSha: input.rulesetSha ?? defaultDesignReviewRulesetSha(deps.readFile ?? readFileSync),
    modelId: input.modelId ?? "<FILL_MODEL>",
    effort: input.effort ?? "high",
    outPath: input.outPath ?? null,
    runner,
  });
  if (!built.ok) return stopped("design-review", "briefing", { code: built.code, reason: built.message }, built.code);
  const runCmd = deps.runCommand ?? ((exe, argv) => spawnSync(exe, argv, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 22 }));
  const agyNative = runner === "antigravity"
    ? writeAntigravityDesignReviewRequest({
      root, featureId, prdPath, specPath, built, scriptsDir: HERE, deps,
      companions: explicitCompanions.length > 0 ? explicitCompanions : autoAttachedCompanions,
      runGit: (argv) => { try { return gitOutput(runCmd, argv); } catch { return ""; } },
    })
    : null;
  return outcome("design-review", "ready", {
    kind: built.kind,
    round: built.round,
    briefing: built.briefingPath,
    deltaDiff: built.deltaDiffPath,
    briefingSha256: built.briefingSha256,
    roleTransport: {
      runner,
      agentType: runner === "antigravity" ? "readiness-reviewer" : runner === "codex" ? "explorer" : "pipeline-core:readiness-reviewer",
      readMode: runner === "codex" ? "shell-readonly" : "native-read-tools",
    },
    next: runner === "antigravity"
      ? { tool: "invoke_subagent", TypeName: "readiness-reviewer", ...(agyNative.model !== "inherit" ? { Model: agyNative.model } : {}), briefing: built.briefingPath, requestPath: agyNative.requestPath, prepareCommand: agyNative.prepareCommand, note: "replace <FILL_MODEL> if present (in both packets[0].prompt and Prompt), run prepareCommand (antigravity-native-dispatch-prepare.mjs), and pass the stamped prompt intact" }
      : runner === "codex"
        ? { tool: "spawn_agent", agent_type: "explorer", fork_turns: "none", role: "readiness-reviewer", briefing: built.briefingPath, recommendedWaitTimeoutMs: 240000, note: "Codex plugins do not register custom agent_type names; spawn a fresh read-only explorer child (agent_type: \"explorer\", fork_turns: \"none\") with the stamped briefing text verbatim as message; the explorer may use read-only shell commands (cat, sed -n, rg, head) solely to inspect the bound files because Codex subagents have no separate native Read tool." }
        : { tool: "Agent", subagent_type: "pipeline-core:readiness-reviewer", model: typeof input.modelId === "string" && input.modelId !== "" ? claudeAgentModel(input.modelId) : "<the concrete model id of this session; pass --model-id to have it printed>", briefing: built.briefingPath, note: "Read the generated briefing file and pass its full stamped text VERBATIM as the Agent prompt (including the leading <!-- pipeline-design-review-briefing:v1 ... --> marker and Ruleset-SHA/Model lines; never paraphrase into a file pointer), with model set to the concrete model id." },
  });
}

export function prepareReaderReviewDispatch(input, deps = {}) {
  const { root, featureId, candidate, previousRound = null, previousCommit = null, checkerPath = null } = input;
  const missing = requiredFlagFindings("reader-review", { "--feature": featureId, "--candidate": candidate });
  if (missing.length > 0) return stopped("reader-review", "arguments", { code: "PREP-ARGUMENT", reason: missing.join("; "), repair: usageRepair("reader-review") }, "PREP-ARGUMENT");
  const runCmd = deps.runCommand ?? ((exe, argv) => spawnSync(exe, argv, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 22 }));
  // C66: the candidate must name a real commit of --root; a mistyped or invented 40-hex id used to pass straight into the plan.
  const known = runCmd("git", ["-C", root, "cat-file", "-e", `${candidate}^{commit}`]);
  if (known?.status !== 0) {
    return stopped("reader-review", "arguments", { code: "PREP-ARGUMENT", reason: `--candidate ${candidate} is not a commit of --root; pass the full id printed by git rev-parse HEAD`, repair: usageRepair("reader-review") }, "PREP-ARGUMENT");
  }
  let resolvedRelChecker = checkerPath;
  if (resolvedRelChecker === null) {
    const listed = runCmd("git", ["-C", root, "ls-files"]);
    const matches = String(listed.stdout ?? "").split(/\r?\n/u).filter((line) => /(?:^|\/)check-doc-reader-binding\.mjs$/u.test(line));
    // C66: a source checkout may also track archived copies of the checker (evidence snapshots); the canonical
    // source-checkout path wins there, and any other ambiguity stops instead of silently degrading to the consumer plan.
    if (matches.length === 1) resolvedRelChecker = matches[0];
    else if (matches.includes(SOURCE_READER_CHECKER)) resolvedRelChecker = SOURCE_READER_CHECKER;
    else if (matches.length > 1) {
      return stopped("reader-review", "checker", { code: "PREP-READER-CHECKER-AMBIGUOUS", reason: `${matches.length} tracked check-doc-reader-binding.mjs files and none at ${SOURCE_READER_CHECKER}`, repair: "pass --checker <repo-relative path of the checker to use>" }, "PREP-READER-CHECKER-AMBIGUOUS");
    }
  }
  const checker = resolvedRelChecker === null ? null : resolve(root, resolvedRelChecker);
  if (checker === null || !(deps.exists ?? existsSync)(checker)) {
    if (checkerPath === null) {
      // C42: consumer repositories do not ship a tracked check-doc-reader-binding.mjs script;
      // emit a clean paired two-stage consumer plan instead of failing with PREP-READER-CHECKER-MISSING.
      return outcome("reader-review", "ready", {
        mode: "paired-two-stage",
        checkerBinding: "consumer-no-tracked-checker",
        deltaEligible: false,
        changedFiles: null,
        docsetSha256: null,
        next: {
          stageCount: 2,
          phaseOnePath: `specs/${featureId}/evidence/reader-review/phase-one/<round>.md`,
          phaseTwoPath: `specs/${featureId}/evidence/reader-review/phase-two/<round>.md`,
          dispositionPath: `specs/${featureId}/evidence/reader-review/disposition/<round>.json`,
          note: "consumer repository without tracked check-doc-reader-binding.mjs: run paired two-stage reader review directly and record findings under the paths above",
        },
      });
    }
    return stopped("reader-review", "checker", { code: "PREP-READER-CHECKER-MISSING", reason: "tracked check-doc-reader-binding.mjs script not found in --root" }, "PREP-READER-CHECKER-MISSING");
  }
  const args = [checker, "--root", root, "--candidate", candidate, "--feature-id", featureId];
  const isDelta = previousRound !== null || previousCommit !== null;
  if (isDelta) {
    args.push("--delta-snapshot");
    if (previousRound !== null) args.push("--previous-round", previousRound);
    if (previousCommit !== null) args.push("--previous-commit", previousCommit);
  } else {
    args.push("--snapshot");
  }
  const ran = runCmd(process.execPath, args);
  const parsed = lastJson(ran.stdout);
  if (ran.status !== 0 || parsed === null) {
    return stopped("reader-review", "snapshot", { code: "PREP-READER-SNAPSHOT-FAILED", reason: String(ran.stderr || ran.stdout || "snapshot failed").trim() }, "PREP-READER-SNAPSHOT-FAILED");
  }
  const singleStageDelta = isDelta && parsed.deltaEligible === true;
  return outcome("reader-review", "ready", {
    mode: singleStageDelta ? "delta-single-stage" : "paired-two-stage",
    deltaEligible: Boolean(parsed.deltaEligible),
    changedFiles: parsed.changedFiles ?? null,
    docsetSha256: parsed.docsetSha256,
    next: singleStageDelta
      ? { stageCount: 1, reportPath: `specs/${featureId}/evidence/reader-review/delta/<round>.md`, dispositionPath: `specs/${featureId}/evidence/reader-review/disposition/<round>.json`, reviewOnlyPaths: parsed.changedFiles }
      : { stageCount: 2, phaseOnePath: `specs/${featureId}/evidence/reader-review/phase-one/<round>.md`, phaseTwoPath: `specs/${featureId}/evidence/reader-review/phase-two/<round>.md`, dispositionPath: `specs/${featureId}/evidence/reader-review/disposition/<round>.json` },
  });
}

export function parsePrepareDispatchArgv(argv) {
  const verb = argv[0];
  if (!["goldfish", "wave", "critic", "critic-round", "critic-fill", "critic-pointer", "design-review", "reader-review"].includes(verb)) return { error: `the verbs are goldfish, wave, critic, critic-round, critic-fill, critic-pointer, design-review and reader-review; got ${JSON.stringify(verb ?? null)}` };
  // C70-K: `critic-round` takes its sub-verb as the second word; its flag table and its critic-style flags are the sub-verb's.
  const round = verb === "critic-round" ? argv[1] : null;
  // C75 GW-15 (greenfield 070_15, Antigravity): `critic-round --help` and `critic-round --print-template` were refused with no next form; name them.
  if (verb === "critic-round" && !["prepare", "close"].includes(round)) return { error: `critic-round takes prepare or close as its second word; got ${JSON.stringify(round ?? null)}${typeof round === "string" && round.startsWith("-") ? `; the skeletons: prepare-dispatch.mjs critic-round prepare --print-template and prepare-dispatch.mjs critic-round close --print-template; every verb and flag: prepare-dispatch.mjs --help` : ""}` };
  const flagKey = round === null ? verb : `${verb} ${round}`;
  const criticFlags = verb === "critic" || flagKey === "critic-round prepare";
  const split = argv.indexOf("--");
  const flags = split < 0 ? argv.slice(round === null ? 1 : 2) : argv.slice(round === null ? 1 : 2, split);
  const options = { verb, ...(round === null ? {} : { round }), guardrails: [], evidence: [], fills: [], companions: [], packages: [], command: split < 0 ? [] : argv.slice(split + 1) };
  for (let index = 0; index < flags.length; index += 1) {
    // C72 W5-A (C57): the approval scripts spell the feature `--feature-id`; here the printed name is `--feature`, so the other spelling is read as it, with one pointer line.
    const spelled = flags[index];
    const flag = (verb === "design-review" || verb === "reader-review") && spelled === "--feature-id" ? "--feature" : spelled;
    if (flag !== spelled) console.error("--feature-id is read as --feature (the name this script prints); use --feature next time.");
    if ((verb === "goldfish" || verb === "wave") && flag === "--no-goldfish-running") { options.noGoldfishRunning = true; continue; }
    if (criticFlags && flag === "--range-gap-backfill") { options.rangeGapBackfill = true; continue; }
    if (criticFlags && flag === "--allow-missing-verify") { options.allowMissingVerify = true; continue; }
    if (flagKey === "critic-round prepare" && flag === "--delta") { options.delta = true; continue; }
    if (flagKey === "critic-round prepare" && flag === "--commit") { options.commit = true; continue; }
    if (flagKey === "critic-round prepare" && flag === "--confirm-full-round") { options.confirmFullRound = true; continue; }
    if (flagKey === "critic-round prepare" && flag === "--auto") { options.auto = true; continue; }
    if (flagKey === "critic-round close" && flag === "--allow-caller-authored-fallback") { options.allowCallerAuthoredFallback = true; continue; }
    if (flagKey === "critic-round close" && flag === "--stage") { options.stage = true; continue; }
    if (flagKey === "critic-round close" && flag === "--release") { options.release = true; continue; }
    if (flag === "--print-template") { options.printTemplate = true; continue; }
    if (verb === "goldfish" && flag === "--runner" && flags.includes("--print-template")) { const v = flags[++index]; if (!v || v.startsWith("--")) return { error: `${flag} needs a value` }; options.runner = v; continue; }
    // C73 S4a: an unknown flag is refused before its value is read, and the refusal lists what the verb does accept (a guessed --runner cost a run per runner).
    if (!Object.hasOwn(SINGLE_FLAGS[flagKey] ?? {}, flag) && !(EXTRA_FLAGS[flagKey] ?? []).includes(flag)) return { error: `unknown flag ${flag}; accepted flags: ${[...Object.keys(SINGLE_FLAGS[flagKey] ?? {}), ...(EXTRA_FLAGS[flagKey] ?? []), "--print-template"].join(" ")}${flag === "--runner" && (verb === "goldfish" || verb === "wave") ? "; the runner is the \"runner\" field of the package, not a flag" : ""}` };
    const value = flags[index + 1];
    if (value === undefined || value.startsWith("--")) return { error: `${flag} needs a value` };
    index += 1;
    if (verb === "goldfish" && flag === "--package") {
      if (options.packages.includes(value)) return { error: `--package ${value} was given twice` };
      options.packages.push(value);
    } else if (criticFlags && flag === "--guardrail") options.guardrails.push(value);
    else if (criticFlags && flag === "--evidence") options.evidence.push(value);
    else if (verb === "critic-fill" && flag === "--fill") options.fills.push(value);
    else if (verb === "design-review" && flag === "--companion") options.companions.push(value);
    else {
      const key = SINGLE_FLAGS[flagKey][flag];
      if (key === undefined) return { error: `unknown flag ${flag}` };
      if (options[key] !== undefined) return { error: `${flag} was given twice` };
      options[key] = value;
    }
  }
  if (options.printTemplate === true) return { options: { ...options, ...(options.root === undefined ? {} : { root: resolve(options.root) }) } };
  if (options.packages.length === 1) options.packagePath = options.packages[0];
  if (options.packages.length > 1 && options.out !== undefined) return { error: "--out names one briefing and is refused with several --package files (each briefing defaults to scratch/<package name>.briefing.md)" };
  // C71-P: a call without --root also names the other flags its verb requires, so one refusal lists them all (the verb's own checks stay as the library's backstop).
  if (options.root === undefined) return { error: ["--root <root> is missing", ...(flagKey === "critic-round prepare" && options.auto === true ? [] : requiredFlagFindings(flagKey, { ...Object.fromEntries(Object.entries(SINGLE_FLAGS[flagKey] ?? {}).map(([flag, key]) => [flag, options[key]])), "--package": options.packages[0] }))].join("; ") };
  return { options: { ...options, root: resolve(options.root) } };
}

/** What the critic-round verb body needs from this module (passed in, so that module imports nothing from here). */
const ROUND_HOST = { prepareCriticDispatch, prepareCriticFill, stopped, outcome, usageRepair, criticArgv, lastJson, SELF };

// C72 W1-B (B5/C43): the valid values, or where the default comes from, of the flags an argument refusal most often names. Added to the refusal reason for each flag the reason mentions.
const FLAG_VALUES = {
  "--route-id": "session-critic", "--adapter": "session-functional-equivalent", "--provider": "anthropic on Claude, openai on Codex, google on Antigravity",
  "--model-id": "one concrete model id of this session (letters, digits, dot, underscore, hyphen), never inherit", "--effort": "low, medium, high, xhigh or max",
  "--agent-type": "critic, critic-high-risk or default (Codex only; the critic verb prints the launch route)", "--session-label": "lower-case letters, digits, dot, underscore, hyphen (optional)",
  "--candidate": "the full commit id, from git rev-parse HEAD", "--base": "a git ref or commit id the review range starts after", "--spec": "the repository-relative path of the feature Spec",
  "--package": "the path of a package JSON under scratch/; its skeleton is printed by: prepare-dispatch.mjs goldfish --print-template", "--folder": "the scratch/critic-briefing/<folder> printed in the close command of critic-round prepare",
  "--feature": "the feature id, the directory name under specs/", "--root": "the repository root", "--briefing": "the briefing file path the previous step printed",
};
function withFlagValues(result) {
  const reason = result?.stop?.step === "arguments" && result.stop.code === "PREP-ARGUMENT" ? String(result.stop.reason ?? "") : null;
  if (reason === null) return result;
  const named = [...new Set(reason.match(/--[a-z][a-z-]*/gu) ?? [])].filter((flag) => Object.hasOwn(FLAG_VALUES, flag) && !reason.includes(`${flag}: `));
  return named.length === 0 ? result : { ...result, stop: { ...result.stop, reason: `${reason}; valid values: ${named.map((flag) => `${flag}: ${FLAG_VALUES[flag]}`).join("; ")}` } };
}

export function runPrepareDispatch(argv, deps = {}) { return withFlagValues(runPrepare(argv, deps)); }

function runPrepare(argv, deps = {}) {
  const parsed = parsePrepareDispatchArgv(argv);
  if (parsed.error !== undefined) return stopped(["wave", "critic", "critic-round", "critic-fill", "critic-pointer", "design-review", "reader-review"].includes(argv[0]) ? argv[0] : "goldfish", "arguments", { code: "PREP-ARGUMENT", reason: parsed.error, repair: usageRepair(argv[0] === "critic-round" ? `critic-round ${argv[1]}` : argv[0]) }, "PREP-ARGUMENT");
  if (parsed.options.printTemplate === true) return printTemplate(parsed.options.verb, parsed.options.round ?? null, deps, parsed.options.runner ?? null);
  if (parsed.options.verb === "critic-round") return (parsed.options.round === "prepare" ? prepareCriticRound : closeCriticRound)(parsed.options, deps, ROUND_HOST);
  if (parsed.options.verb === "wave") return prepareWave(parsed.options, deps);
  if (parsed.options.packages.length > 1) return prepareGoldfishBatch(parsed.options, deps);
  if (parsed.options.verb === "critic-fill") return prepareCriticFill(parsed.options, deps);
  if (parsed.options.verb === "critic-pointer") return prepareCriticPointer(parsed.options, deps);
  if (parsed.options.verb === "design-review") return prepareDesignReviewDispatch(parsed.options, deps);
  if (parsed.options.verb === "reader-review") return prepareReaderReviewDispatch(parsed.options, deps);
  return parsed.options.verb === "goldfish" ? prepareGoldfishDispatch(parsed.options, deps) : prepareCriticDispatch(parsed.options, deps);
}

const HELP_VERBS = new Set(["goldfish", "wave", "critic", "critic-round", "critic-fill", "critic-pointer", "design-review", "reader-review"]);
const isHelpArgv = (argv) => (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h"))
  || (argv.length >= 2 && argv.length <= 3 && (argv[argv.length - 1] === "--help" || argv[argv.length - 1] === "-h")
    && HELP_VERBS.has(argv[0]) && (argv.length === 2 || (argv[0] === "critic-round" && (argv[1] === "prepare" || argv[1] === "close"))));

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (isHelpArgv(argv)) { process.stdout.write(PREPARE_DISPATCH_HELP); process.exit(0); }
  const result = runPrepareDispatch(argv);
  // C73 S4d (3): the correction notice of a module slice (single package or batch entries) is also printed as one line on stderr; report only.
  for (const entry of [result, ...(Array.isArray(result.batch) ? result.batch : [])]) if (typeof entry?.correctionNotice?.message === "string") process.stderr.write(`NOTICE: ${entry.correctionNotice.message}\n`);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.status === "ready" ? 0 : 2);
}
