// SPDX-License-Identifier: SUL-1.0
/**
 * pretool-dispatch.parity.test.mjs -- ADR-0127 Decision 2 (addendum 2026-11-29), slice S1: the PreToolUse dispatcher
 * (hooks/pretool-dispatch.mjs, table hooks/pretool-guard-table.mjs, runner lib/guard-run.mjs) is proven against the
 * separate-process union the host runs today (hooks/hooks.json).
 *
 * The reference side (the "oracle") is written here from the host semantics, never from the dispatcher: for a tool call it
 * starts every guard command of every matching hooks.json entry as its own process in file order with the same stdin, env and
 * cwd, and aggregates (exit 2 blocks and its stderr goes to the agent, exit 1 allows with a warning, exit 0 allows). The system
 * under test is then run once on a pristine copy of the same fixture. Per cell the suite asserts: the same block or allow
 * verdict; on a refusal the dispatcher's agent-facing stderr is the FIRST refuser's stderr and nothing else (addendum item 4);
 * on an admitted call the warnings as today; and byte-equal side-effect state (the budget counter and every other file the
 * guards wrote) -- including for a refused call (addendum item 2: the observers, the dispatch-budget guard and the
 * worktree-isolation guard, run for every call, in their table position).
 *
 * Every dispatcher and guard run happens in a child process. This file never imports a guard module (the silent-pass hazard
 * described in guard-dispatch-budget.test.mjs): cells that need an injected guard drive the dispatcher core through a runner
 * script written to a temp file.
 *
 * hooks.json is NOT edited by this slice. After the wiring slice (S3) the oracle reads the dispatcher entries too; the cells
 * stay the acceptance run for S3, S4 and S5.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createHash } from "node:crypto";
import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../lib/governance-scope.mjs";
import { parseNativeGoldfishBriefing } from "../lib/native-goldfish-host-return.mjs";
import { recordConsentGiven } from "../lib/onboarding-consent-marker.mjs";
import { nativeContractFixtureParent, prepareApprovedItemCourseFixture } from "../lib/test-item-approved-course-fixture.mjs";
import { runDispatchBriefing } from "../scripts/dispatch-briefing.mjs";

const HOOKS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HOOKS_DIR, "..", "..", "..");
const SCRATCH_ROOT = join(REPO_ROOT, "scratch");
mkdirSync(SCRATCH_ROOT, { recursive: true });
const DISPATCHER = join(HOOKS_DIR, "pretool-dispatch.mjs");
const TABLE_MODULE = join(HOOKS_DIR, "pretool-guard-table.mjs");
const HOOKS_JSON = join(HOOKS_DIR, "hooks.json");
const GUARD_RUN_MODULE = join(HOOKS_DIR, "..", "lib", "guard-run.mjs");
const DEBUG = process.env.PARITY_DEBUG === "1";

// C71 R3a: a preload that logs the script of every node process started under it. The dispatcher run of a cell carries it, so a guard that is still
// STARTED AS ITS OWN PROCESS (a spawned row) is visible; with every row in-process the dispatcher starts no guard script at all.
const PRELOAD_DIR = mkdtempSync(join(SCRATCH_ROOT, "pretool-parity-preload-"));
const START_LOG_PRELOAD = join(PRELOAD_DIR, "log-starts.cjs");
writeFileSync(START_LOG_PRELOAD, "require('node:fs').appendFileSync(process.env.PTD_START_LOG, `${process.argv[1]}\\n`);\n");
let startLogCounter = 0;
const startedGuardScripts = (log) => (existsSync(log) ? readFileSync(log, "utf8").split("\n") : []).filter((line) => /[\\/]hooks[\\/](?:guard-|native-goldfish-host)[^\\/]*\.mjs$/u.test(line)).map((line) => relative(HOOKS_DIR, line));
let extraNormalize = (text) => text; // set per cell: the admission state names members by random ids and file identities

// ---------------------------------------------------------------- fixtures

function newRepo(label) {
  const root = mkdtempSync(join(SCRATCH_ROOT, `pretool-parity-${label}-`));
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  return root;
}

function enroll(root) {
  const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "pretool parity fixture" });
  assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
}

/** A resolvable, non-budgeted subagent (agents/plan-verifier.md carries maxTurns) so the budget guard counts its calls. */
function seedSubagent(root, agentId = "pt1") {
  const dir = join(root, "session", "subagents");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `agent-${agentId}.meta.json`), JSON.stringify({
    agentType: "pipeline-core:plan-verifier", description: "parity fixture", toolUseId: "toolu_parent", spawnDepth: 1,
  }));
  return { transcript_path: join(dir, `agent-${agentId}.jsonl`), agent_id: agentId, agent_type: "pipeline-core:plan-verifier" };
}

function seedHandoverAtCap(root) {
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ handover: { path: "docs/state.md", maxBytes: 10 } }));
  writeFileSync(join(root, "docs", "state.md"), "0123456789");
}

const FREEHAND_CRITIC_DISPATCH = {
  subagent_type: "pipeline-core:critic", description: "freehand critic", prompt: "Please review everything and tell me what is wrong.",
};

// ---------------------------------------------------------------- the oracle (host semantics over the per-guard wiring)

// The Claude PreToolUse array as it stood before C71-S3 wired the dispatcher families (hooks.json at C71-R3a, comments
// dropped): one host process per guard, in this order, with these arguments and timeouts. It is frozen here on purpose:
// the oracle must not be derived from the table it checks, and hooks.json now names the dispatcher instead of the guards.
// A guard added to the table is added here too, as the separate-process reference it is compared against.
const PER_GUARD_WIRING = Object.freeze([
  ["Task|Agent|Workflow", [["guard-dispatch.mjs", [], 330]]],
  ["advisor", [["guard-advisor-prohibition.mjs", [], 10]]],
  ["SubagentHandback", [["native-goldfish-host.mjs", ["--runner", "claude"], 120]]],
  ["Bash|Edit|Glob|Grep|NotebookEdit|Read|SendMessage|Task|TodoWrite|WebFetch|WebSearch|Write", [["guard-dispatch-budget.mjs", [], 10]]],
  ["Bash|Edit|Glob|Grep|NotebookEdit|Read|Task|Agent|TodoWrite|WebFetch|WebSearch|Write|Workflow", [["guard-worktree-isolation.mjs", [], 10]]],
  ["Bash|PowerShell|Read|Grep|Glob", [["guard-lifecycle-ready.mjs", ["--runner", "claude"], null]]],
  ["Edit|Write|NotebookEdit", [["guard-lifecycle-ready.mjs", ["--runner", "claude"], null]]],
  ["Edit|Write|NotebookEdit", [["guard-gate-strength.mjs", [], null]]],
  ["Bash|PowerShell", [["guard-git.mjs", [], 10], ["guard-push.mjs", [], 30]]],
  ["Edit|Write|NotebookEdit", [["guard-testpath.mjs", [], 20], ["guard-devplan.mjs", [], 20]]],
  ["Edit|Write|NotebookEdit", [["guard-onboarding-consent-lock.mjs", [], 20], ["guard-el01-tripwire.mjs", [], 20]]],
  ["Edit|Write|NotebookEdit", [["guard-handover-size.mjs", [], 10]]],
  ["Task|Agent|Workflow|TodoWrite", [["guard-slicing.mjs", [], 10]]],
].map(([matcher, commands]) => Object.freeze({ matcher, commands: commands.map(([file, args, timeoutSec]) => ({ file, args, timeoutSec })) })));

/** Guard commands the host would start for `tool` under the per-guard wiring, in order: [{ file, args, timeoutSec }]. */
function wiredGuardCommands(tool) {
  return PER_GUARD_WIRING.filter((entry) => new RegExp(`^(?:${entry.matcher})$`, "u").test(tool)).flatMap((entry) => entry.commands);
}

function childEnv(root) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  delete env.PIPELINE_AUTHORITY_TRACE;
  delete env.PIPELINE_AUTHORITY_TRACE_FILE;
  delete env.NODE_TEST_CONTEXT;
  return env;
}

/** `projectDir` is CLAUDE_PROJECT_DIR; it differs from the cwd only in the cell that pins the two root rules apart. */
function runProcess(args, raw, root, projectDir = root, extraEnv = {}) {
  const run = spawnSync(process.execPath, args, { cwd: root, env: { ...childEnv(projectDir), ...extraEnv }, input: raw, encoding: "utf8", timeout: 120000 });
  return { status: run.status, stdout: run.stdout ?? "", stderr: run.stderr ?? "", error: run.error?.code ?? null };
}

/** `onlyFiles` (S2a cells): the oracle starts just those guard scripts of the tool's hooks.json entries, in hooks.json order. */
function runOracle(tool, raw, root, projectDir = root, onlyFiles = null) {
  const runs = wiredGuardCommands(tool).filter((command) => onlyFiles === null || onlyFiles.includes(command.file)).map((command) => ({
    ...command, ...runProcess([join(HOOKS_DIR, command.file), ...command.args], raw, root, projectDir),
  }));
  const refusers = runs.filter((run) => run.status === 2);
  const warnings = runs.filter((run) => run.status === 1);
  return {
    runs, refusers, warnings,
    exitCode: refusers.length > 0 ? 2 : warnings.length > 0 ? 1 : 0,
    stdoutEmitters: runs.filter((run) => run.stdout !== ""),
  };
}

// A refusal that offers a human override embeds a request digest that differs on every run (it is bound to a fresh nonce), split over
// `CMD=${CMD}'<hex>'` lines. Both sides are compared with that digest masked; everything else stays byte for byte.
// The PowerShell and cmd.exe renderings of the same digest are wrapped over two lines the same way (S2a: the test-path guard's refusal carries all three).
const unvolatile = (text) => text.replace(/CMD=\$\{CMD\}'[0-9a-f]+'\n/gu, "CMD=${CMD}'<digest>'\n")
  .replace(/\$CMD \+= '''[0-9a-f]+'\n\$CMD \+= '[0-9a-f]+'''\n/gu, "$$CMD += '''<digest>'''\n")
  .replace(/set "CMD=%CMD%[0-9a-f]{20,}"\r\nset "CMD=%CMD%[0-9a-f]+"\r\n/gu, "set \"CMD=%CMD%<digest>\"\r\n")
  .replace(/\b[0-9a-f]{64}\b/gu, "<sha256>");

// State the guards wrote: every file under the fixture except the git object store, with timestamps masked.
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const rel = relative(root, path).split("\\").join("/");
      if (rel === ".git/objects" || rel === ".git/index" || rel === ".git/hooks" || rel === ".git/logs" || rel === ".git/info" || rel === ".git/refs") continue;
      // ADR-0127 Decision 3 (C71 AB): the verdict receipt is a cache of a native observation, never guard state. Only a hook process that
      // switched recording on writes it (the dispatcher does; the separate-process oracle does not), so its presence is not a guard side
      // effect. This is the ONLY masked path; PTD-47 pins that a cold and a warm receipt give the same verdict.
      if (rel === ".git/agent-pipeline/verdict-receipt") continue;
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (rel.endsWith(".key")) { out[rel] = "<random key material>"; continue; } // generated per run (the override audit key)
      out[extraNormalize(unvolatile(rel))] = extraNormalize(unvolatile(readFileSync(path, "utf8")))
        .replace(/"identity":\{[^}]*\}/gu, "\"identity\":\"<directory identity>\"") // an override request records the project directory's device, inode and mode; the fixture is rebuilt between the two runs
        .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/gu, "<time>")
        .replace(/"(?:pid|atMs|at_ms|updatedAtMs|startedAtMs|observedAtMs)":\s*\d+/gu, "\"<n>\":0");
    }
  };
  walk(root);
  return out;
}

// ---------------------------------------------------------------- one parity cell

// A copy that keeps the modes: the private state of an admission is accepted only as owner-only (no group or other bits), which fs.cpSync does not keep.
function cpSync(from, to) {
  const info = lstatSync(from);
  if (info.isSymbolicLink()) { symlinkSync(readlinkSync(from), to); return; }
  if (info.isDirectory()) {
    mkdirSync(to);
    for (const name of readdirSync(from)) cpSync(join(from, name), join(to, name));
    chmodSync(to, info.mode & 0o7777);
    return;
  }
  copyFileSync(from, to);
  chmodSync(to, info.mode & 0o7777);
}

// The guard script of a table id (the in-process subset cells): S2a names four by hand, every other guard is hooks/guard-<id>.mjs.
const subsetFile = (id) => S2A[id]?.file ?? `guard-${id}.mjs`;

function runCell(cell) {
  const root = cell.makeRoot ? cell.makeRoot() : newRepo(cell.name.replace(/[^a-z0-9]+/giu, "-").slice(0, 24));
  const pristine = `${root}-pristine`;
  // `otherProjectDir`: CLAUDE_PROJECT_DIR names a second, never enrolled repository while the cwd is the enrolled one.
  const projectDir = cell.otherProjectDir === true ? newRepo("other-project") : root;
  const startLog = join(PRELOAD_DIR, `starts-${startLogCounter += 1}.log`);
  const spawnWatch = { NODE_OPTIONS: `--require ${START_LOG_PRELOAD}`, PTD_START_LOG: startLog };
  extraNormalize = cell.normalize ?? ((text) => text);
  try {
    if (cell.enrolled !== false && !cell.makeRoot) enroll(root);
    const extra = cell.setup?.(root) ?? {};
    const toolInput = typeof cell.toolInput === "function" ? cell.toolInput(root) : cell.toolInput;
    const payload = { session_id: "pretool-parity", cwd: root, hook_event_name: "PreToolUse", tool_name: cell.tool, tool_input: toolInput, tool_use_id: "toolu_parity", ...extra };
    const raw = cell.raw ?? JSON.stringify(payload);
    cpSync(root, pristine, { recursive: true, verbatimSymlinks: true });
    const before = snapshot(root);
    const reference = runOracle(cell.tool, raw, root, projectDir, cell.subset ? cell.subset.map(subsetFile) : null);
    const referenceState = snapshot(root);
    rmSync(root, { recursive: true, force: true });
    cpSync(pristine, root, { recursive: true, verbatimSymlinks: true });
    const got = cell.subset ? runSubsetChain(cell.subset, raw, root, projectDir, spawnWatch) : runProcess([DISPATCHER, "--runner", "claude"], raw, root, projectDir, spawnWatch);
    got.spawnedGuards = startedGuardScripts(startLog);
    const gotState = snapshot(root);
    if (DEBUG) console.error(JSON.stringify({ cell: cell.name, reference: reference.runs.map((run) => ({ file: run.file, status: run.status, stderr: run.stderr.slice(0, 160), stdout: run.stdout.slice(0, 80) })), got: { status: got.status, stderr: got.stderr.slice(0, 200), error: got.error } }, null, 1));
    return { reference, got, before, referenceState, gotState };
  } finally {
    extraNormalize = (text) => text;
    rmSync(root, { recursive: true, force: true });
    rmSync(pristine, { recursive: true, force: true });
    if (projectDir !== root) rmSync(projectDir, { recursive: true, force: true });
  }
}

function assertParity(cell) {
  const { reference, got, before, referenceState, gotState } = runCell(cell);
  // C71 R3a: every row runs in-process, so the dispatcher starts no guard script of its own (a spawned row would show here).
  if (cell.allowSpawn !== true) assert.deepEqual(got.spawnedGuards, [], `${cell.name}: the dispatcher started guard scripts as processes instead of running them in-process`);
  // Non-vacuity: the reference side must show what the cell is about.
  if (cell.expectRefusers !== undefined) assert.deepEqual(reference.refusers.map((run) => run.file), cell.expectRefusers, `${cell.name}: reference refusers`);
  if (cell.expectExit !== undefined) assert.equal(reference.exitCode, cell.expectExit, `${cell.name}: reference exit code`);
  if (cell.stateMoves === true) assert.notDeepEqual(referenceState, before, `${cell.name}: the reference run must have moved some state (else the state comparison is vacuous)`);
  assert.equal(got.error, null, `${cell.name}: dispatcher did not start (${got.error}): ${got.stderr.slice(0, 300)}`);
  // Same verdict.
  assert.equal(got.status, reference.exitCode, `${cell.name}: exit code (stderr: ${got.stderr.slice(0, 300)})`);
  if (reference.exitCode === 2) {
    // The agent sees the first refuser's stderr and nothing else.
    assert.equal(unvolatile(got.stderr), unvolatile(reference.refusers[0].stderr), `${cell.name}: agent-facing stderr is the first refuser's`);
    assert.equal(got.stdout, "", `${cell.name}: no stdout on a refusal`);
  } else if (reference.exitCode === 1) {
    assert.equal(got.stderr, reference.warnings.map((run) => run.stderr).join(""), `${cell.name}: warnings as today`);
  } else {
    assert.equal(got.stderr, "", `${cell.name}: silent allow`);
  }
  if (reference.exitCode !== 2 && reference.stdoutEmitters.length === 1) {
    assert.equal(got.stdout, reference.stdoutEmitters[0].stdout, `${cell.name}: a single emitter's stdout passes through byte for byte`);
  }
  // Same side effects, refused calls included.
  assert.deepEqual(gotState, referenceState, `${cell.name}: state written by the guards`);
  return { reference, got, referenceState, before };
}

const FILE_INPUT = (root) => ({ file_path: join(root, "src", "a.mjs"), content: "export const a = 1;\n", old_string: "a", new_string: "b" });

// ---------------------------------------------------------------- the dispatcher exists and is the table's consumer

test("PTD-00 the dispatcher, the table and the runner exist as files (S1 deliverables)", () => {
  for (const file of [DISPATCHER, TABLE_MODULE, GUARD_RUN_MODULE]) assert.ok(existsSync(file), `${relative(REPO_ROOT, file)} is missing`);
});

// ---------------------------------------------------------------- parity cells (separate-process union vs dispatcher)

const WRITE_TOOLS = ["Edit", "Write", "NotebookEdit"];
for (const tool of WRITE_TOOLS) {
  test(`PTD-01 ${tool}: unenrolled repository stands down, silent allow, no state written`, () => {
    assertParity({ name: `unenrolled ${tool}`, tool, enrolled: false, toolInput: tool === "NotebookEdit" ? { notebook_path: "/x/a.ipynb", new_source: "x" } : FILE_INPUT("/x"), expectExit: 0 });
  });
}

for (const tool of WRITE_TOOLS) {
  test(`PTD-02 ${tool}: enrolled, bootstrap not ready -- the lifecycle guard refuses; only its stderr reaches the agent`, () => {
    assertParity({
      name: `lifecycle ${tool}`, tool, toolInput: tool === "NotebookEdit" ? { notebook_path: "/x/a.ipynb", new_source: "x" } : FILE_INPUT("/x"),
      expectExit: 2, expectRefusers: ["guard-lifecycle-ready.mjs"],
    });
  });
}

test("PTD-03 Write onto the handover file at its cap: two guards refuse at once; the agent sees the FIRST refuser only", () => {
  const { reference, got } = assertParity({
    name: "two refusers", tool: "Write", setup: seedHandoverAtCap,
    toolInput: { file_path: "docs/state.md", content: "01234567890" }, expectExit: 2,
  });
  assert.ok(reference.refusers.length >= 2, `fixture must make at least two guards refuse (got ${reference.refusers.map((run) => run.file)})`);
  assert.ok(!got.stderr.includes("HANDOVER-ROTATION-REQUIRED"), "a later refuser's text must not reach the agent when an earlier guard already refused");
});

test("PTD-04 Write onto the handover file at its cap, absolute path, unenrolled: the handover guard stands down", () => {
  assertParity({ name: "handover unenrolled", tool: "Write", enrolled: false, setup: seedHandoverAtCap, toolInput: { file_path: "docs/state.md", content: "01234567890" }, expectExit: 0 });
});

for (const tool of ["Read", "Grep", "Glob"]) {
  test(`PTD-05 ${tool}: enrolled, an unsanctioned read is refused by the lifecycle guard (budget and worktree observers ran first)`, () => {
    const toolInput = tool === "Read" ? { file_path: join(tmpPathOutsideRoot(), "x.txt") } : tool === "Grep" ? { pattern: "x", path: tmpPathOutsideRoot() } : { pattern: "*.txt", path: tmpPathOutsideRoot() };
    assertParity({ name: `read ${tool}`, tool, toolInput });
  });
}

function tmpPathOutsideRoot() { return join(REPO_ROOT, "..", "pretool-parity-outside"); }

test("PTD-06 Bash: an admitted read-only command passes every guard of the shell family", () => {
  assertParity({ name: "bash allow", tool: "Bash", toolInput: { command: "git status --short" } });
});

test("PTD-07 Bash `git push --force`: the lifecycle guard refuses first; the git guard's later refusal does not reach the agent", () => {
  assertParity({ name: "bash force push", tool: "Bash", toolInput: { command: "git push --force origin main" }, expectExit: 2 });
});

test("PTD-08 PowerShell (no budget, no worktree guard in the table: the existing gap is kept bit for bit)", () => {
  assertParity({ name: "powershell", tool: "PowerShell", toolInput: { command: "git status --short" } });
  assertParity({ name: "powershell unenrolled", tool: "PowerShell", enrolled: false, toolInput: { command: "git push --force origin main" } });
});

test("PTD-09 Bash in an unenrolled repository: the git guard still blocks the dangerous union, the other guards stand down", () => {
  assertParity({ name: "bash dangerous unenrolled", tool: "Bash", enrolled: false, toolInput: { command: "git reset --hard HEAD~1 && git push --force origin main" } });
});

test("PTD-10 TodoWrite, WebFetch, WebSearch, SendMessage: the light families agree with the union", () => {
  assertParity({ name: "todowrite", tool: "TodoWrite", toolInput: { todos: [{ content: "a", status: "pending", activeForm: "a" }] } });
  assertParity({ name: "webfetch", tool: "WebFetch", toolInput: { url: "https://example.invalid/", prompt: "x" } });
  assertParity({ name: "websearch", tool: "WebSearch", toolInput: { query: "x" } });
  assertParity({ name: "sendmessage", tool: "SendMessage", toolInput: { to: "someone", message: "hello" } });
});

// -- the observers: the dispatch-budget counter moves for EVERY call, also one that an earlier guard refuses (Task: guard-dispatch is first)

test("PTD-11 BUDGET: a Task call refused by guard-dispatch still moves the dispatch-budget counter and the worktree observer still runs", () => {
  const { reference, referenceState, before } = assertParity({
    name: "task refused budget counted", tool: "Task", setup: (root) => seedSubagent(root), toolInput: FREEHAND_CRITIC_DISPATCH,
    expectExit: 2, expectRefusers: ["guard-dispatch.mjs"], stateMoves: true,
  });
  const counters = Object.keys(referenceState).filter((path) => path.startsWith(".git/agent-pipeline/dispatch-budget/") && path.endsWith("pt1.json"));
  assert.equal(counters.length, 1, `the budget counter file must exist after a refused call (state: ${Object.keys(referenceState).filter((path) => !(path in before)).join(", ")})`);
  assert.equal(JSON.parse(referenceState[counters[0]]).count, 1, "the refused call was counted once");
  assert.equal(reference.runs.map((run) => run.file).filter((file) => file === "guard-dispatch-budget.mjs" || file === "guard-worktree-isolation.mjs").length, 2);
});

test("PTD-12 the worktree observer's state is written for a refused isolation:worktree Agent dispatch", () => {
  assertParity({
    name: "agent refused worktree", tool: "Agent", setup: (root) => seedSubagent(root, "pt2"),
    toolInput: { ...FREEHAND_CRITIC_DISPATCH, isolation: "worktree" }, expectExit: 2, expectRefusers: ["guard-dispatch.mjs"],
  });
});

test("PTD-16 BUDGET AT CAP: the budget guard refuses first (its stderr only), the worktree observer still runs, the lifecycle guard after it does not, and the counter moved in both", () => {
  const atCap = (root) => {
    const identity = seedSubagent(root, "pt3");
    mkdirSync(join(root, ".git", "agent-pipeline", "dispatch-budget"), { recursive: true });
    writeFileSync(join(root, ".git", "agent-pipeline", "dispatch-budget", "pt3.json"), `${JSON.stringify({
      schema: "pipeline.dispatch-budget-counter.v1", agentId: "pt3", agentType: "pipeline-core:plan-verifier", maxTurns: 35, baseCalls: 20, workingCap: 20, count: 20, updatedAt: "2026-11-29T00:00:00.000Z",
    }, null, 2)}\n`);
    return identity;
  };
  const { reference, referenceState } = assertParity({
    name: "budget at cap", tool: "Read", setup: atCap, toolInput: { file_path: join(tmpPathOutsideRoot(), "x.txt") }, expectExit: 2, stateMoves: true,
  });
  assert.equal(reference.refusers[0].file, "guard-dispatch-budget.mjs", "the budget guard is the first refuser");
  assert.equal(JSON.parse(referenceState[".git/agent-pipeline/dispatch-budget/pt3.json"]).count, 21, "the over-cap call was counted");
});

test("PTD-17 the handover guard's two roots: CLAUDE_PROJECT_DIR (stand-down) is a never enrolled repository while the cwd (its own rule) is enrolled and holds a handover at its cap", () => {
  assertParity({
    name: "two roots", tool: "Write", otherProjectDir: true, setup: seedHandoverAtCap, toolInput: { file_path: "docs/state.md", content: "01234567890" }, expectExit: 0,
  });
});

test("PTD-13 Workflow and Agent without a refusal reaching an observer: verdicts equal", () => {
  assertParity({ name: "workflow", tool: "Workflow", toolInput: { script: "export default async () => {}" } });
  assertParity({ name: "agent", tool: "Agent", toolInput: { subagent_type: "general-purpose", description: "x", prompt: "do x" } });
});

// -- input shapes

test("PTD-14 malformed and empty stdin: each guard decides as today (lifecycle refuses, the others fail open)", () => {
  for (const [name, raw] of [["malformed", "{not json"], ["empty", ""]]) {
    const root = newRepo(`stdin-${name}`);
    try {
      enroll(root);
      // No tool name can be read, so the dispatcher runs every guard of the table; the reference runs every guard of the union.
      const union = [...new Set(PER_GUARD_WIRING
        .filter((entry) => !["advisor", "SubagentHandback"].includes(entry.matcher))
        .flatMap((entry) => entry.commands.map((command) => [command.file, ...command.args].join(" "))))];
      const refused = union.map((spec) => runProcess([join(HOOKS_DIR, spec.split(" ")[0]), ...spec.split(" ").slice(1).join(" ").trim().split(/\s+/u).filter(Boolean)], raw, root).status).includes(2);
      const got = runProcess([DISPATCHER, "--runner", "claude"], raw, root);
      assert.equal(got.status === 2, refused, `${name} stdin: verdict (stderr: ${got.stderr.slice(0, 200)})`);
      assert.equal(refused, true, "the lifecycle guard refuses an unreadable payload today, so the union refuses");
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test("PTD-15 an unknown tool name exits 1 with one visible stderr line and writes nothing", () => {
  const root = newRepo("unknown-tool");
  try {
    enroll(root);
    const before = snapshot(root);
    const got = runProcess([DISPATCHER, "--runner", "claude"], JSON.stringify({ tool_name: "NoSuchTool", tool_input: {} }), root);
    assert.equal(got.status, 1);
    assert.equal(got.stderr.trim().split("\n").length, 1);
    assert.match(got.stderr, /NoSuchTool/u);
    assert.deepEqual(snapshot(root), before);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- the table is the single source of truth, derived from hooks.json

const RUNNER_SOURCE = `
import { pathToFileURL } from "node:url";
import { writeFileSync } from "node:fs";
const scenario = JSON.parse(Buffer.from(process.argv[2], "base64").toString("utf8"));
const core = await import(pathToFileURL(scenario.dispatcher).href);
if (scenario.kind === "table") {
  const table = await import(pathToFileURL(scenario.table).href);
  const rows = Object.fromEntries(Object.entries(table.GUARDS).map(([id, row]) => [id, { file: row.file, args: row.args ?? [], timeoutSec: row.timeoutSec, standDown: row.standDown, mustRun: row.mustRun === true, inProcess: typeof row.evaluate === "function" || typeof row.module === "string", module: row.module ?? null }]));
  process.stdout.write(JSON.stringify({ rows, tools: table.TOOLS, forRead: table.guardsForTool("Read"), forNull: table.guardsForTool(null), forUnknown: table.guardsForTool("NoSuchTool"), familySec: { Task: table.familyTimeoutSec("Task"), Edit: table.familyTimeoutSec("Edit") } }));
} else if (scenario.kind === "evaluate") {
  // S2a: the guard's own exported evaluator, called in this process exactly as the dispatcher calls it (no process.exit, no stdin).
  const mod = await import(pathToFileURL(scenario.guard).href);
  if (typeof mod.evaluatePreToolUse !== "function") {
    process.stdout.write(JSON.stringify({ exported: false }));
  } else {
    const verdict = await mod.evaluatePreToolUse(JSON.parse(scenario.raw), { raw: scenario.raw, env: process.env, cwd: process.cwd(), runner: "claude" });
    process.stdout.write(JSON.stringify({ exported: true, verdict }));
  }
} else if (scenario.kind === "subset") {
  // S2a: the dispatcher core over the REAL table rows of the named guards only (the lifecycle guard needs a fully onboarded repository).
  const table = await import(pathToFileURL(scenario.table).href);
  const guards = Object.fromEntries(scenario.ids.map((id) => [id, table.GUARDS[id]]));
  const subset = { GUARDS: guards, TOOLS: { T: scenario.ids }, guardsForTool: () => scenario.ids };
  process.stdout.write(JSON.stringify(await core.runPreToolUseChain({ raw: scenario.raw, runner: "claude", table: subset, env: process.env, cwd: process.cwd() })));
} else if (scenario.kind === "cache") {
  const run = await import(pathToFileURL(scenario.guardRun).href);
  const cache = run.createCallCache();
  let reads = 0;
  const first = cache.memo("json-file", "/a", () => { reads += 1; return { v: 1 }; });
  const second = cache.memo("json-file", "/a", () => { reads += 1; return { v: 2 }; });
  cache.afterWrite("/a");
  const third = cache.memo("json-file", "/a", () => { reads += 1; return { v: 3 }; });
  let refused = null;
  try { cache.memo("verdict", "/a", () => 0); } catch (error) { refused = String(error.message); }
  process.stdout.write(JSON.stringify({ first, second, third, reads, refused }));
} else {
  const log = [];
  const guards = {};
  const tools = { T: [], ALL: [] };
  for (const spec of scenario.guards) {
    const row = { id: spec.id, file: spec.file ?? \`\${spec.id}.mjs\`, timeoutSec: spec.timeoutSec ?? null, standDown: spec.standDown ?? "own", mustRun: spec.mustRun === true, args: spec.args ?? [] };
    if (spec.mode !== "spawn") {
      row.evaluate = async (input, ctx) => {
        log.push(spec.id);
        if (spec.registers) ctx.onCallExit?.((code) => { log.push("exit:" + spec.id + ":" + code); });
        if (spec.sleepMs) { const end = Date.now() + spec.sleepMs; while (Date.now() < end) { /* busy */ } }
        if (spec.mode === "throw") throw new Error(spec.message ?? "boom");
        return { exitCode: spec.exitCode ?? 0, stderr: spec.stderr ?? "", stdout: spec.stdout ?? "" };
      };
    }
    guards[spec.id] = row;
    tools.T.push(spec.id);
    tools.ALL.push(spec.id);
  }
  const table = { GUARDS: guards, TOOLS: tools, guardsForTool: (tool) => (tool === null ? tools.ALL : tools[tool] ?? null) };
  const result = await core.runPreToolUseChain({
    raw: scenario.raw ?? JSON.stringify({ tool_name: "T", tool_input: {} }), runner: "claude", table,
    env: { ...process.env, ...(scenario.env ?? {}) }, cwd: scenario.cwd ?? process.cwd(), hooksDir: scenario.hooksDir, deadlineMs: scenario.deadlineMs ?? null,
  });
  process.stdout.write(JSON.stringify({ ...result, log }));
}
`;
const RUNNER_FILE = join(mkdtempSync(join(SCRATCH_ROOT, "pretool-parity-runner-")), "runner.mjs");
writeFileSync(RUNNER_FILE, RUNNER_SOURCE);

function runScenario(scenario) {
  const run = spawnSync(process.execPath, [RUNNER_FILE, Buffer.from(JSON.stringify({ dispatcher: DISPATCHER, table: TABLE_MODULE, guardRun: GUARD_RUN_MODULE, ...scenario })).toString("base64")], {
    cwd: scenario.cwd ?? SCRATCH_ROOT, encoding: "utf8", env: { ...process.env, ...(scenario.env ?? {}) }, timeout: 120000,
  });
  if (run.status !== 0) throw new Error(`runner failed (${run.status}): ${run.stderr.slice(0, 600)}`);
  return JSON.parse(run.stdout);
}

test("PTD-20 the table lists the per-guard wiring's guards per tool in its order, with its timeouts and arguments, and hooks.json reaches every table tool", () => {
  const { rows, tools } = runScenario({ kind: "table" });
  const idOfFile = Object.fromEntries(Object.entries(rows).map(([id, row]) => [row.file, id]));
  const wiredTools = new Set(PER_GUARD_WIRING.flatMap((entry) => entry.matcher.split("|")));
  const manifestTools = new Set(JSON.parse(readFileSync(HOOKS_JSON, "utf8")).hooks.PreToolUse.flatMap((entry) => entry.matcher.split("|")));
  assert.deepEqual([...manifestTools].sort(), Object.keys(tools).sort(), "every tool a hooks.json PreToolUse matcher names is in the table and vice versa");
  assert.deepEqual([...wiredTools].sort(), Object.keys(tools).sort(), "every tool a PreToolUse matcher names is in the table and vice versa (a tool in no matcher is the NotebookEdit failure again)");
  for (const tool of wiredTools) {
    const wired = wiredGuardCommands(tool);
    assert.deepEqual(tools[tool], wired.map((command) => idOfFile[command.file]), `${tool}: guard order`);
    for (const command of wired) {
      assert.equal(rows[idOfFile[command.file]].timeoutSec, command.timeoutSec, `${command.file}: timeout`);
      assert.deepEqual(rows[idOfFile[command.file]].args, command.args, `${command.file}: arguments of the command`);
      assert.ok(existsSync(join(HOOKS_DIR, command.file)), `${command.file} exists`);
    }
  }
});

test("PTD-21 the observers are marked mustRun in the table (the dispatch-budget guard and the worktree-isolation guard), and only they", () => {
  const { rows } = runScenario({ kind: "table" });
  assert.deepEqual(Object.keys(rows).filter((id) => rows[id].mustRun).sort(), ["dispatch-budget", "worktree-isolation"]);
});

test("PTD-22 the fourteen guards that expose an evaluator run in-process (S1: five; S2a: four; R3a: gate-strength, worktree-isolation, git, push, dispatch); only the native-goldfish-host entry is still started as a process", () => {
  const { rows } = runScenario({ kind: "table" });
  const inProcess = Object.keys(rows).filter((id) => rows[id].inProcess).sort();
  assert.deepEqual(inProcess, ["advisor-prohibition", "consent-lock", "devplan", "dispatch", "dispatch-budget", "el01-tripwire", "gate-strength", "git", "handover-size", "lifecycle-ready", "push", "slicing", "testpath", "worktree-isolation"]);
  assert.deepEqual(Object.keys(rows).filter((id) => !rows[id].inProcess), ["native-goldfish-host"]);
});

test("PTD-48 the five R3a rows name their own file as `module` (lazily loaded) with the stand-down flag their slice notes name", () => {
  const { rows } = runScenario({ kind: "table" });
  const expected = { "gate-strength": ["guard-gate-strength.mjs", "own"], "worktree-isolation": ["guard-worktree-isolation.mjs", "exit0-unenrolled"], git: ["guard-git.mjs", "own"], push: ["guard-push.mjs", "exit0-unenrolled"], dispatch: ["guard-dispatch.mjs", "exit0-unenrolled"] };
  for (const [id, [file, standDown]] of Object.entries(expected)) {
    assert.equal(rows[id].module, file, `${id}: module`);
    assert.equal(rows[id].standDown, standDown, `${id}: stand-down`);
    for (const source of [DISPATCHER, TABLE_MODULE].map((path) => readFileSync(path, "utf8"))) assert.ok(!new RegExp(`from\\s+["']\\./${file.replace(".", "\\.")}["']`, "u").test(source), `${file} is never imported statically`);
  }
  assert.equal(rows["worktree-isolation"].mustRun, true, "the observer stays an observer");
});

test("PTD-23 guardsForTool: null (no readable tool name) is every family guard once, an unknown tool is null; familyTimeoutSec sums declared timeouts only", () => {
  const { rows, forRead, forNull, forUnknown, tools, familySec } = runScenario({ kind: "table" });
  assert.deepEqual(forRead, tools.Read);
  assert.deepEqual([...forNull].sort(), Object.keys(rows).filter((id) => !["advisor-prohibition", "native-goldfish-host"].includes(id)).sort());
  assert.equal(new Set(forNull).size, forNull.length);
  assert.equal(forUnknown, null);
  assert.equal(familySec.Task, 330 + 10 + 10 + 10, "dispatch + budget + worktree + slicing");
  assert.equal(familySec.Edit, null, "lifecycle and gate-strength declare no timeout: the host default is unmeasured, so no family deadline");
});

test("PTD-24 the per-call read cache holds reads only and never a verdict", () => {
  const result = runScenario({ kind: "cache" });
  assert.deepEqual([result.first, result.second, result.third, result.reads], [{ v: 1 }, { v: 1 }, { v: 3 }, 2], "memoised until afterWrite invalidates it");
  assert.match(result.refused, /verdict/u, "a verdict kind is refused at the door");
});

// ---------------------------------------------------------------- chain rules with injected guards (child process, never the real guards)

const guard = (id, extra = {}) => ({ id, ...extra });

test("PTD-30 the first refusal ends the chain: a later non-observer guard does not run, an observer in its position still does", () => {
  const result = runScenario({ kind: "chain", guards: [
    guard("a"), guard("refuser", { exitCode: 2, stderr: "BLOCKED (refuser): no\n" }), guard("late-guard"), guard("observer", { mustRun: true }), guard("after-observer"),
  ] });
  assert.equal(result.exitCode, 2);
  assert.equal(result.stderr, "BLOCKED (refuser): no\n");
  assert.deepEqual(result.log, ["a", "refuser", "observer"]);
});

test("PTD-31 an observer BEFORE the refuser runs (table position), and one that also refuses adds its own text after the first refuser's", () => {
  const result = runScenario({ kind: "chain", guards: [
    guard("observer-first", { mustRun: true }), guard("refuser", { exitCode: 2, stderr: "R\n" }), guard("late", { mustRun: false }), guard("observer-refuses", { mustRun: true, exitCode: 2, stderr: "O\n" }),
  ] });
  assert.equal(result.exitCode, 2);
  assert.equal(result.stderr, "R\nO\n");
  assert.deepEqual(result.log, ["observer-first", "refuser", "observer-refuses"]);
});

test("PTD-32 a guard that exits 1 is a warning: emitted on an admitted call, in order; on a refusal only the refuser's stderr reaches the agent and the warning goes to the authority trace", () => {
  const admitted = runScenario({ kind: "chain", guards: [guard("w1", { exitCode: 1, stderr: "warn one\n" }), guard("ok"), guard("w2", { exitCode: 1, stderr: "warn two\n" })] });
  assert.equal(admitted.exitCode, 1);
  assert.equal(admitted.stderr, "warn one\nwarn two\n");
  const traceDir = mkdtempSync(join(SCRATCH_ROOT, "pretool-parity-trace-"));
  try {
    const traceFile = join(traceDir, "trace.jsonl");
    const refused = runScenario({ kind: "chain", env: { PIPELINE_AUTHORITY_TRACE: "1", PIPELINE_AUTHORITY_TRACE_FILE: traceFile }, guards: [guard("w1", { exitCode: 1, stderr: "warn one\n" }), guard("refuser", { exitCode: 2, stderr: "NO\n" })] });
    assert.equal(refused.exitCode, 2);
    assert.equal(refused.stderr, "NO\n");
    const trace = readFileSync(traceFile, "utf8");
    assert.match(trace, /warn one/u);
    assert.match(trace, /"guard":"w1"/u);
    const silent = runScenario({ kind: "chain", guards: [guard("w1", { exitCode: 1, stderr: "warn one\n" }), guard("refuser", { exitCode: 2, stderr: "NO\n" })] });
    assert.equal(silent.stderr, "NO\n", "without the opt-in trace the warning is dropped, never sent to the agent");
  } finally { rmSync(traceDir, { recursive: true, force: true }); }
});

test("PTD-33 a throwing guard degrades alone (exit 1 + first stack line), the others still run; a throw is never a refusal", () => {
  const result = runScenario({ kind: "chain", guards: [guard("thrower", { mode: "throw", message: "kaboom" }), guard("after")] });
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /thrower/u);
  assert.match(result.stderr, /kaboom/u);
  assert.equal(result.stderr.trim().split("\n").length, 1, "the first stack line only");
  assert.deepEqual(result.log, ["thrower", "after"]);
  const refusedAfter = runScenario({ kind: "chain", guards: [guard("thrower", { mode: "throw", message: "kaboom" }), guard("refuser", { exitCode: 2, stderr: "NO\n" })] });
  assert.equal(refusedAfter.exitCode, 2);
  assert.equal(refusedAfter.stderr, "NO\n");
});

test("PTD-34 a hung guard: the deadline is checked before each guard; the rest are skipped with a visible exit 1 naming them, observers still run", () => {
  const result = runScenario({ kind: "chain", deadlineMs: 40, guards: [guard("slow", { sleepMs: 120 }), guard("skipped-a"), guard("observer", { mustRun: true }), guard("skipped-b")] });
  assert.equal(result.exitCode, 1);
  assert.deepEqual(result.log, ["slow", "observer"]);
  assert.match(result.stderr, /skipped-a/u);
  assert.match(result.stderr, /skipped-b/u);
});

test("PTD-35 stdout: one emitter passes through byte for byte; two additionalContext emitters are joined; a conflicting key fails closed naming both guards; a deny wins", () => {
  const ctx = (text) => JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text } });
  const single = runScenario({ kind: "chain", guards: [guard("a", { stdout: `${ctx("one")}\n` }), guard("b")] });
  assert.equal(single.stdout, `${ctx("one")}\n`);
  const merged = runScenario({ kind: "chain", guards: [guard("a", { stdout: ctx("one") }), guard("b", { stdout: ctx("two") })] });
  assert.equal(merged.exitCode, 0);
  assert.equal(JSON.parse(merged.stdout).hookSpecificOutput.additionalContext, "one\ntwo");
  const conflict = runScenario({ kind: "chain", guards: [guard("a", { stdout: JSON.stringify({ decision: "x" }) }), guard("b", { stdout: JSON.stringify({ decision: "y" }) })] });
  assert.equal(conflict.exitCode, 2);
  assert.match(conflict.stderr, /a/u);
  assert.match(conflict.stderr, /b/u);
  const deny = runScenario({ kind: "chain", guards: [guard("a", { stdout: ctx("one") }), guard("b", { stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "because" } }) })] });
  assert.equal(JSON.parse(deny.stdout).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(JSON.parse(deny.stdout).hookSpecificOutput.additionalContext, "one");
});

test("PTD-36 stand-down: an `exit0-unenrolled` guard is skipped in a repository that does not require enforcement, an `own` guard still runs", () => {
  const root = newRepo("standdown");
  try {
    const result = runScenario({ kind: "chain", cwd: root, env: { CLAUDE_PROJECT_DIR: root }, guards: [guard("stands-down", { standDown: "exit0-unenrolled" }), guard("own-rule", { standDown: "own" })] });
    assert.deepEqual(result.log, ["own-rule"]);
    enroll(root);
    const enrolled = runScenario({ kind: "chain", cwd: root, env: { CLAUDE_PROJECT_DIR: root }, guards: [guard("stands-down", { standDown: "exit0-unenrolled" }), guard("own-rule", { standDown: "own" })] });
    assert.deepEqual(enrolled.log, ["stands-down", "own-rule"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("PTD-37 spawned guards: exit codes 0/1/2 and stdout are carried as the host sees them; a missing script degrades that guard alone; a timeout is a visible exit 1", () => {
  const dir = mkdtempSync(join(SCRATCH_ROOT, "pretool-parity-spawn-"));
  try {
    const script = (name, body) => writeFileSync(join(dir, name), `${body}\n`);
    script("ok.mjs", "process.exit(0);");
    script("warn.mjs", "process.stderr.write('spawned warning\\n'); process.exit(1);");
    script("refuse.mjs", "process.stderr.write('BLOCKED (spawned)\\n'); process.exit(2);");
    script("echo.mjs", "let s=''; process.stdin.on('data', d => s += d); process.stdin.on('end', () => { process.stdout.write(JSON.stringify({ seen: JSON.parse(s).tool_name })); process.exit(0); });");
    script("sleep.mjs", "setTimeout(() => process.exit(0), 5000);");
    const spawned = (id, extra = {}) => guard(id, { mode: "spawn", file: `${id}.mjs`, ...extra });
    const refused = runScenario({ kind: "chain", hooksDir: dir, guards: [spawned("ok"), spawned("warn"), spawned("refuse"), spawned("later")] });
    assert.equal(refused.exitCode, 2);
    assert.equal(refused.stderr, "BLOCKED (spawned)\n");
    const echoed = runScenario({ kind: "chain", hooksDir: dir, guards: [spawned("echo")] });
    assert.deepEqual(JSON.parse(echoed.stdout), { seen: "T" });
    const missing = runScenario({ kind: "chain", hooksDir: dir, guards: [spawned("not-there"), spawned("ok")] });
    assert.equal(missing.exitCode, 1, "a process that cannot start its script exits 1 today: an allow with a warning");
    const timedOut = runScenario({ kind: "chain", hooksDir: dir, guards: [spawned("sleep", { timeoutSec: 1 }), spawned("ok")] });
    assert.equal(timedOut.exitCode, 1);
    assert.match(timedOut.stderr, /sleep/u);
    assert.match(timedOut.stderr, /timed out/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- S2a: the write-family guards expose an in-process evaluator (ADR-0127 D2, design 2 and 6)
//
// Per guard: the evaluator the dispatcher now uses is compared with the guard's own process on a refusing and an admitted input (same exit code, same
// stderr, same stdout, same files written). Then the Edit, Write and NotebookEdit cells of the matrix run the dispatcher core in-process over the REAL
// table rows and the real hooks.json order of these four guards (the lifecycle guard in front of them needs a fully onboarded repository, so it is left out
// of the subset on both sides). The evaluator is only ever called inside a child process, never imported here.

const writeAt = (root, rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
const DEVPLAN_BLOCKING = "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n";
const EL01_STATE = JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "s2a-feature", planPath: "specs/s2a/prd.md", phase: "implementation" } });
const EL01_SPEC = "# Spec\n\n| Field | Value |\n| --- | --- |\n| Risk class | high |\n";
const el01Setup = (root) => { writeAt(root, "project/pipeline-state.json", EL01_STATE); writeAt(root, "specs/s2a/spec.md", EL01_SPEC); };

const S2A = {
  testpath: {
    file: "guard-testpath.mjs", refuse: "tests/protected.test.mjs", admit: "src/a.mjs",
    setup: (root) => writeAt(root, ".claude/guard-config.json", JSON.stringify({ protectedTestPaths: [{ id: "TP-S2A", pattern: "tests/protected\\.test\\.mjs$", reason: "S2a parity fixture" }] })),
  },
  devplan: {
    file: "guard-devplan.mjs", refuse: "src/a.mjs", admit: "docs/a.md",
    setup: (root) => {
      writeAt(root, ".claude/pipeline.yaml", DEVPLAN_BLOCKING);
      writeAt(root, ".claude/pipeline-state.json", JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "s2a-feature", planPath: "specs/s2a/plan.md", phase: "design" }, planApproved: false }));
      writeAt(root, "specs/s2a/spec.md", EL01_SPEC.replace("| high |", "| low |")); // the tripwire reads the same state: a low risk class admits, so only the dev-plan gate refuses
    },
  },
  "consent-lock": {
    file: "guard-onboarding-consent-lock.mjs", refuse: "src/a.mjs", admit: "src/a.mjs",
    setup: (root) => recordConsentGiven({ rootDir: root }), admitSetup: () => {},
  },
  "el01-tripwire": {
    file: "guard-el01-tripwire.mjs", refuse: "src/a.mjs", admit: "src/a.mjs", setup: el01Setup,
    admitSetup: (root) => { el01Setup(root); writeAt(root, "dispatch-record.json", JSON.stringify({ taskId: "S2A", dispatcher: "parity", rulesetSha: "a".repeat(64), outcome: "in-progress", log: [] })); },
  },
};

const s2aEnv = (root) => {
  const env = childEnv(root);
  for (const name of ["PIPELINE_SUBAGENT_CALL", "PIPELINE_APPLY_PATCH_LINES", "PIPELINE_APPLY_PATCH_PATHS", "PIPELINE_BRIEFING_DIGEST", "BRIEFING_DIGEST"]) delete env[name];
  return env;
};

function s2aPayload(root, tool, rel) {
  const toolInput = tool === "NotebookEdit" ? { notebook_path: join(root, rel), new_source: "x" } : { file_path: join(root, rel), content: "x\n", old_string: "a", new_string: "b" };
  return JSON.stringify({ session_id: "s2a", cwd: root, hook_event_name: "PreToolUse", tool_name: tool, tool_input: toolInput, tool_use_id: "toolu_s2a" });
}

function runSubsetChain(ids, raw, root, projectDir = root, extraEnv = {}) {
  const scenario = Buffer.from(JSON.stringify({ kind: "subset", ids, raw, dispatcher: DISPATCHER, table: TABLE_MODULE })).toString("base64");
  const run = spawnSync(process.execPath, [RUNNER_FILE, scenario], { cwd: root, env: { ...childEnv(projectDir), ...extraEnv }, encoding: "utf8", timeout: 120000 });
  if (run.status !== 0) return { status: null, stdout: "", stderr: run.stderr ?? "", error: "RUNNER" };
  const result = JSON.parse(run.stdout);
  return { status: result.exitCode, stdout: result.stdout, stderr: result.stderr, error: null };
}

function evaluateVersusSpawn(id, tool, expectExit) {
  const spec = S2A[id];
  const root = newRepo(`s2a-${id}`.slice(0, 22));
  const pristine = `${root}-pristine`;
  const target = expectExit === 2 ? spec.refuse : spec.admit;
  try {
    enroll(root);
    (expectExit === 2 ? spec.setup : spec.admitSetup ?? spec.setup)(root);
    const raw = s2aPayload(root, tool, target);
    cpSync(root, pristine, { recursive: true });
    const before = snapshot(root);
    const spawned = spawnSync(process.execPath, [join(HOOKS_DIR, spec.file)], { cwd: root, env: s2aEnv(root), input: raw, encoding: "utf8", timeout: 120000 });
    const spawnedState = snapshot(root);
    rmSync(root, { recursive: true, force: true });
    cpSync(pristine, root, { recursive: true });
    const scenario = Buffer.from(JSON.stringify({ kind: "evaluate", dispatcher: DISPATCHER, guard: join(HOOKS_DIR, spec.file), raw })).toString("base64");
    const evaluated = spawnSync(process.execPath, [RUNNER_FILE, scenario], { cwd: root, env: s2aEnv(root), encoding: "utf8", timeout: 120000 });
    assert.equal(evaluated.status, 0, `${id}: the evaluate runner failed: ${evaluated.stderr.slice(0, 400)}`);
    assert.notEqual(evaluated.stdout, "", `${id}: importing ${spec.file} ended the process before the evaluator could be asked (the module runs its rule body at load and exports no evaluatePreToolUse)`);
    const result = JSON.parse(evaluated.stdout);
    assert.equal(result.exported, true, `${id}: ${spec.file} must export evaluatePreToolUse(input, ctx)`);
    const evaluatedState = snapshot(root);
    assert.equal(spawned.status, expectExit, `${id}: the guard's own process must give exit ${expectExit} (stderr: ${(spawned.stderr ?? "").slice(0, 300)})`);
    assert.equal(result.verdict.exitCode, spawned.status, `${id}: exit code`);
    assert.equal(unvolatile(result.verdict.stderr), unvolatile(spawned.stderr), `${id}: stderr`);
    assert.equal(result.verdict.stdout, spawned.stdout, `${id}: stdout`);
    assert.deepEqual(evaluatedState, spawnedState, `${id}: files written`);
    return { before, spawnedState };
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(pristine, { recursive: true, force: true });
  }
}

for (const id of Object.keys(S2A)) {
  test(`PTD-40 ${id}: evaluatePreToolUse equals the guard's own process on a refusing input (exit 2, same stderr, same files written)`, () => {
    const { before, spawnedState } = evaluateVersusSpawn(id, "Edit", 2);
    if (id === "testpath") assert.notDeepEqual(spawnedState, before, "the refusal path of the test-path guard seeds an override request: the files-written comparison is not vacuous");
  });
  test(`PTD-41 ${id}: evaluatePreToolUse equals the guard's own process on an admitted input (exit 0, silent, nothing written)`, () => {
    evaluateVersusSpawn(id, "Write", 0);
  });
}

for (const tool of WRITE_TOOLS) {
  for (const id of Object.keys(S2A)) {
    test(`PTD-42 ${tool} through the dispatcher core, in-process: ${id} refuses; the agent sees that refusal; the files written equal the separate-process union`, () => {
      const spec = S2A[id];
      const { reference } = assertParity({
        name: `s2a ${id} ${tool}`, tool, subset: Object.keys(S2A), setup: spec.setup, expectExit: 2, expectRefusers: [spec.file],
        toolInput: tool === "NotebookEdit" ? { notebook_path: spec.refuse, new_source: "x" } : { file_path: spec.refuse, content: "x\n", old_string: "a", new_string: "b" },
      });
      assert.equal(reference.refusers.length, 1);
    });
  }
  test(`PTD-43 ${tool} through the dispatcher core, in-process: nothing configured, every guard of the subset admits silently`, () => {
    assertParity({ name: `s2a admit ${tool}`, tool, subset: Object.keys(S2A), expectExit: 0, toolInput: tool === "NotebookEdit" ? { notebook_path: "src/a.ipynb", new_source: "x" } : { file_path: "src/a.mjs", content: "x\n", old_string: "a", new_string: "b" } });
  });
}

test("PTD-44 two of the four refuse at once (test path and consent lock): the agent sees the FIRST refuser only; the later guard's refusal text does not reach it", () => {
  const { reference, got } = assertParity({
    name: "s2a two refusers", tool: "Write", subset: Object.keys(S2A), expectExit: 2,
    setup: (root) => { S2A.testpath.setup(root); S2A["consent-lock"].setup(root); },
    toolInput: { file_path: S2A.testpath.refuse, content: "x\n" },
  });
  assert.deepEqual(reference.refusers.map((run) => run.file), ["guard-testpath.mjs", "guard-onboarding-consent-lock.mjs"]);
  assert.ok(!got.stderr.includes("CONSENT-GIVEN-ONBOARDING-INCOMPLETE"), "the consent-lock text must not reach the agent when the test-path guard already refused");
});

test("PTD-46 an unparsable payload (the evaluators receive null) fails open in all four, as their own processes do, even with every refusal fixture seeded", () => {
  for (const raw of ["{not json", ""]) {
    assertParity({
      name: `s2a unparsable ${raw === "" ? "empty" : "garbled"}`, tool: "Write", subset: Object.keys(S2A), raw, expectExit: 0,
      setup: (root) => { for (const spec of Object.values(S2A)) spec.setup(root); },
    });
  }
});

test("PTD-45 the dispatcher and the table load these four guard modules lazily: neither names them in a static import (only the dispatcher's computed import() reaches them)", () => {
  for (const file of [DISPATCHER, TABLE_MODULE]) {
    const source = readFileSync(file, "utf8");
    for (const guardFile of Object.values(S2A).map((spec) => spec.file)) {
      assert.ok(!new RegExp(`from\\s+["']\\./${guardFile.replace(".", "\\.")}["']`, "u").test(source), `${relative(REPO_ROOT, file)} must not import ${guardFile} statically`);
    }
  }
  const { rows } = runScenario({ kind: "table" });
  for (const [id, spec] of Object.entries(S2A)) assert.equal(rows[id].module, spec.file, `${id}: the row names its module`);
});

test("PTD-59 C73 G9b: the five guards that exposed a differently named evaluator are lazily loaded too: no static import of any guard file in the dispatcher or the table, every row names its module", () => {
  for (const file of [DISPATCHER, TABLE_MODULE]) {
    assert.deepEqual([...readFileSync(file, "utf8").matchAll(/from\s+["']\.\/(guard-[^"']+)["']/gu)].map((match) => match[1]), [], `${relative(REPO_ROOT, file)} imports no guard file statically`);
  }
  const { rows } = runScenario({ kind: "table" });
  for (const [id, file] of Object.entries({ "dispatch-budget": "guard-dispatch-budget.mjs", "handover-size": "guard-handover-size.mjs", "lifecycle-ready": "guard-lifecycle-ready.mjs", slicing: "guard-slicing.mjs", "advisor-prohibition": "guard-advisor-prohibition.mjs" })) {
    assert.equal(rows[id].module, file, `${id}: the row names its module`);
  }
});

test("PTD-47 the verdict receipt is a cache: a cold and a warm receipt give the same verdict, stderr and stdout (ADR-0127 Decision 3)", () => {
  const root = newRepo("receipt");
  try {
    enroll(root);
    const tree = join(root, ".git", "agent-pipeline");
    mkdirSync(tree, { recursive: true, mode: 0o700 }); // owner-only, as the Pipeline creates it: a wider mode would be repaired (and warned about) on the first run only
    // The config file the scope receipt binds must be older than the racy window, or nothing is recorded.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2300);
    const raw = JSON.stringify({ session_id: "pretool-parity", cwd: root, hook_event_name: "PreToolUse", tool_name: "Write", tool_input: FILE_INPUT("/x"), tool_use_id: "toolu_parity" });
    const receiptDir = join(tree, "verdict-receipt");
    const cold = runProcess([DISPATCHER, "--runner", "claude"], raw, root);
    assert.equal(cold.error, null, cold.stderr.slice(0, 300));
    assert.equal(cold.status, 2, "the lifecycle guard refuses (non-vacuity: a real verdict is compared)");
    assert.ok(existsSync(receiptDir) && readdirSync(receiptDir).length >= 1, "the dispatcher process recorded the scope observation (non-vacuity: the warm run has a receipt to hit)");
    const entryBytes = () => Object.fromEntries(readdirSync(receiptDir).sort().map((name) => [name, readFileSync(join(receiptDir, name), "utf8")]));
    const recorded = entryBytes();
    const warm = runProcess([DISPATCHER, "--runner", "claude"], raw, root);
    // A hit returns early and records nothing; a miss would drop the entry and record a new one with a later observation time. Equal bytes show the warm run answered from the receipt.
    assert.deepEqual(entryBytes(), recorded, "the warm run answered from the receipt (non-vacuity: it is not a second cold run)");
    assert.equal(warm.status, cold.status);
    assert.equal(unvolatile(warm.stderr), unvolatile(cold.stderr));
    assert.equal(warm.stdout, cold.stdout);
    rmSync(receiptDir, { recursive: true, force: true });
    const again = runProcess([DISPATCHER, "--runner", "claude"], raw, root);
    assert.equal(again.status, cold.status, "cold again, after the receipts were removed");
    assert.equal(unvolatile(again.stderr), unvolatile(cold.stderr));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- C71 R3a: the shell and dispatch families run every guard in-process (ADR-0127 D2)
//
// Every cell below (and every cell above, by assertParity) also asserts that the dispatcher STARTED NO GUARD SCRIPT as a process. Bash and PowerShell cells that
// must reach the git and push guards use the in-process subset of those two rows: in an enrolled, not-ready repository the lifecycle guard in front of them
// refuses first, so the full chain would never run them. Task, Agent and Workflow have no lifecycle guard and run the whole real chain.

const FORCE_PUSH = "git push --force origin HEAD:refs/heads/feature-test";
const PLAIN_PUSH = "git push origin HEAD:refs/heads/feature-test";
const PUSH_MANIFEST = "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n";
const withCommit = (root) => execFileSync("git", ["-c", "user.email=f@example.invalid", "-c", "user.name=F", "commit", "--allow-empty", "-q", "-m", "init"], { cwd: root });

for (const tool of ["Bash", "PowerShell"]) {
  test(`PTD-50 ${tool}: a force push is refused by the git guard in-process; the push guard's later text does not reach the agent`, () => {
    assertParity({ name: `r3a ${tool} force push`, tool, subset: ["git", "push"], setup: (root) => { withCommit(root); writeAt(root, ".claude/pipeline.yaml", PUSH_MANIFEST); }, toolInput: { command: FORCE_PUSH }, expectExit: 2, expectRefusers: ["guard-git.mjs", "guard-push.mjs"] });
  });
  test(`PTD-51 ${tool}: a push without a recorded approval is refused by the push guard in-process (the git guard admits the shape)`, () => {
    assertParity({ name: `r3a ${tool} push no approval`, tool, subset: ["git", "push"], setup: (root) => { withCommit(root); writeAt(root, ".claude/pipeline.yaml", PUSH_MANIFEST); }, toolInput: { command: PLAIN_PUSH }, expectExit: 2, expectRefusers: ["guard-push.mjs"] });
  });
  test(`PTD-52 ${tool}: an admitted command is silent in-process`, () => {
    assertParity({ name: `r3a ${tool} admitted`, tool, subset: ["git", "push"], setup: withCommit, toolInput: { command: "git status --short" }, expectExit: 0 });
  });
}

test("PTD-53 Bash, unenrolled repository WITH a push manifest: the push guard stands down (the table flag replaces its entry gate), the git guard still blocks the dangerous union", () => {
  assertParity({ name: "r3a unenrolled manifest push", tool: "Bash", enrolled: false, subset: ["git", "push"], setup: (root) => { withCommit(root); writeAt(root, ".claude/pipeline.yaml", PUSH_MANIFEST); }, toolInput: { command: PLAIN_PUSH }, expectExit: 0 });
  assertParity({ name: "r3a unenrolled union", tool: "Bash", enrolled: false, subset: ["git", "push"], setup: (root) => { withCommit(root); writeAt(root, ".claude/pipeline.yaml", PUSH_MANIFEST); }, toolInput: { command: "git reset --hard HEAD~1 && git push --force origin main" }, expectExit: 2, expectRefusers: ["guard-git.mjs"] });
});

// An approved-course project and a briefing from the real generator, handed over as a pointer (the shape of the S5 equality fixture).
let goldfish = null;
function goldfishPointerFixture() {
  const root = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), "pretool-parity-goldfish-")));
  prepareApprovedItemCourseFixture({ root, calibrationExtra: { handover: "docs/state.md" } });
  recordConsentGiven({ rootDir: root });
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch", "pkg.json"), JSON.stringify({
    id: "GD-ITEM-BG", item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", modelId: "claude-sonnet-5-5", modelWhy: "role default",
    check: "src/change.test.mjs", paths: ["src/change.mjs"], spec: "specs/unit/spec.md", title: "Fixture title", ac: "AC-1", goal: "Fixture goal text.",
    context: ["`src/change.mjs` -- the module."], targeted: ["`node --test src/change.test.mjs` (green)"], forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
  }));
  const built = runDispatchBriefing(["build", "--root", root, "--package", "scratch/pkg.json"], {
    observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "c".repeat(64) } } }),
    resolveBaseline: () => ({ status: "ready", entries: [] }),
    claudeRoute: (taskRoute) => ({ taskRoute, runner: "claude", role: "worker", state: "default", selector: { kind: "alias", value: "sonnet" }, effort: "medium" }),
  });
  assert.equal(built.ok, true, `the generator must build the fixture briefing -- ${JSON.stringify(built).slice(0, 300)}`);
  assert.equal(parseNativeGoldfishBriefing(built.text).ok, true);
  writeFileSync(join(root, "scratch", "briefing-parity.md"), built.text);
  const marker = built.text.split("\n").find((line) => line.startsWith("<!-- pipeline-briefing-generator:v1 sha256="));
  goldfish = { root, text: built.text, pointer: `${marker}\npipeline-briefing-file: scratch/briefing-parity.md sha256=${createHash("sha256").update(built.text, "utf8").digest("hex")}\n` };
  return root;
}
// The admission names its members by random ids and its files by identity: both are masked on both sides (the same masks as the S5 equality suite).
// A producer lists its source facts in the order of their file identities, which differ between two runs.
const sourceFactsSorted = (text) => {
  try {
    const sorted = (value) => {
      if (Array.isArray(value)) return value.map(sorted);
      if (value === null || typeof value !== "object") return value;
      return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, key === "sourceFacts" && Array.isArray(inner) ? inner.map(sorted).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : sorted(inner)]));
    };
    return JSON.stringify(sorted(JSON.parse(text)));
  } catch { return text; }
};
const admissionNormalize = (text) => sourceFactsSorted(text.replace(/member-[0-9a-f]{32}/gu, "member-<id>").replace(/"(?:dev|ino)":\s*"\d+"/gu, "\"<n>\":\"0\"")
  .replace(/"ownerNonce":\s*"[A-Za-z0-9_-]+"/gu, "\"ownerNonce\":\"<nonce>\"").replace(/"(?:mtimeMs|createdAtMs|expiresAtMs)":\s*\d+/gu, "\"<n>\":0")
  .replace(/("producerRef":\s*\{[^}]*"size":)\s*\d+/gu, "$10"));
const goldfishInput = () => ({ subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: goldfish.pointer });

for (const tool of ["Task", "Agent"]) {
  test(`PTD-54 ${tool}: an admitted Goldfish pointer dispatch, in-process: the same exit code, state and updatedInput byte for byte (the briefing text)`, () => {
    try {
      const { reference, got } = assertParity({ name: `r3a ${tool} goldfish`, tool, makeRoot: goldfishPointerFixture, toolInput: goldfishInput, normalize: admissionNormalize, expectExit: 0, stateMoves: true });
      assert.equal(reference.stdoutEmitters.length, 1, "non-vacuity: only guard-dispatch prints");
      assert.equal(JSON.parse(got.stdout).hookSpecificOutput.updatedInput.prompt, goldfish.text, "the child receives exactly the file bytes");
    } finally { rmSync(goldfish?.root ?? "", { recursive: true, force: true }); }
  });
}

test("PTD-55 Agent: guard-dispatch (updatedInput) and guard-slicing (additionalContext) both print; the dispatcher merges them, updatedInput stays byte-identical", () => {
  try {
    const rows = ["m1", "m2", "m3"].map((id) => ({ message: { id, content: [{ type: "tool_use", name: "Task", id: `tu-${id}`, input: { agentType: "goldfish-implementor" } }] }, timestamp: "t" }));
    const setup = (root) => { writeAt(root, "session/orchestrator.jsonl", `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`); return { transcript_path: join(root, "session", "orchestrator.jsonl") }; };
    const { reference, got } = assertParity({ name: "r3a agent merged stdout", tool: "Agent", makeRoot: goldfishPointerFixture, setup, toolInput: goldfishInput, normalize: admissionNormalize, expectExit: 0 });
    assert.equal(reference.stdoutEmitters.length, 2, "non-vacuity: two guards print");
    const [dispatchOut, slicingOut] = reference.stdoutEmitters.map((run) => JSON.parse(run.stdout));
    assert.deepEqual(reference.stdoutEmitters.map((run) => run.file), ["guard-dispatch.mjs", "guard-slicing.mjs"]);
    const merged = JSON.parse(got.stdout).hookSpecificOutput;
    assert.deepEqual(merged, { ...dispatchOut.hookSpecificOutput, additionalContext: slicingOut.hookSpecificOutput.additionalContext }, "design 3.2 step 5: additionalContext joined, the other keys carried");
    assert.equal(JSON.stringify(merged.updatedInput), JSON.stringify(dispatchOut.hookSpecificOutput.updatedInput), "updatedInput is byte-identical to guard-dispatch's own");
  } finally { rmSync(goldfish?.root ?? "", { recursive: true, force: true }); }
});

test("PTD-56 Task and Agent: a refused freehand Critic prompt and a Workflow call with an agent() dispatch, in-process (the verdict and the files written equal the union)", () => {
  for (const tool of ["Task", "Agent"]) assertParity({ name: `r3a ${tool} refused critic`, tool, toolInput: FREEHAND_CRITIC_DISPATCH, expectExit: 2, expectRefusers: ["guard-dispatch.mjs"] });
  assertParity({ name: "r3a workflow agent dispatch", tool: "Workflow", toolInput: { script: "async function main() {\n  return await agent({ agentType: 'pipeline-core:critic', prompt: 'x', isolation: 'worktree' });\n}\n" } });
});

// -- the exit listeners of a guard belong to the whole call: they run once the dispatcher knows the final verdict

test("PTD-57 a guard's exit listeners (ctx.onCallExit) run ONCE with the exit code of the WHOLE call, also when a later guard refuses and when the stdout merge refuses", () => {
  const code = (result, id) => result.log.filter((entry) => entry.startsWith(`exit:${id}:`));
  const refusedLater = runScenario({ kind: "chain", guards: [guard("reg", { registers: true }), guard("late", { exitCode: 2, stderr: "NO\n" })] });
  assert.deepEqual([refusedLater.exitCode, code(refusedLater, "reg")], [2, ["exit:reg:2"]], "a later refusal puts the earlier guard's admission back");
  const admitted = runScenario({ kind: "chain", guards: [guard("reg", { registers: true }), guard("ok")] });
  assert.deepEqual([admitted.exitCode, code(admitted, "reg")], [0, ["exit:reg:0"]]);
  const warned = runScenario({ kind: "chain", guards: [guard("reg", { registers: true }), guard("w", { exitCode: 1, stderr: "w\n" })] });
  assert.deepEqual([warned.exitCode, code(warned, "reg")], [1, ["exit:reg:1"]]);
  const conflict = runScenario({ kind: "chain", guards: [guard("reg", { registers: true }), guard("a", { stdout: JSON.stringify({ decision: "x" }) }), guard("b", { stdout: JSON.stringify({ decision: "y" }) })] });
  assert.deepEqual([conflict.exitCode, code(conflict, "reg")], [2, ["exit:reg:2"]], "the stdout conflict is a refusal of the whole call");
  const degraded = runScenario({ kind: "chain", guards: [guard("reg", { registers: true }), guard("boom", { mode: "throw" })] });
  assert.deepEqual([degraded.exitCode, code(degraded, "reg")], [1, ["exit:reg:1"]]);
});

// -- the stderr timing of guard-dispatch (Z note a): live on the direct entry, collected in-process

const WRITE_LOG_PRELOAD = join(PRELOAD_DIR, "log-stderr-writes.cjs");
writeFileSync(WRITE_LOG_PRELOAD, "const fs = require('node:fs'); const write = process.stderr.write.bind(process.stderr);\nprocess.stderr.write = (chunk, ...rest) => { fs.appendFileSync(process.env.PTD_WRITE_LOG, `${JSON.stringify(String(chunk))}\\n`); return write(chunk, ...rest); };\n");

test("PTD-58 guard-dispatch's direct entry writes each admission phase mark to stderr as it happens (one write per mark); the in-process route never prints them", () => {
  try {
    const root = goldfishPointerFixture();
    const raw = JSON.stringify({ cwd: root, session_id: "pretool-parity", tool_name: "Agent", tool_use_id: "toolu_parity", tool_input: goldfishInput() });
    const writesOf = (args, name) => {
      const log = join(PRELOAD_DIR, `stderr-${name}.log`);
      const run = spawnSync(process.execPath, ["--require", WRITE_LOG_PRELOAD, ...args], { cwd: root, env: { ...childEnv(root), PTD_WRITE_LOG: log }, input: raw, encoding: "utf8", timeout: 120000 });
      assert.equal(run.status, 0, `${name}: ${run.stderr.slice(0, 300)}`);
      return (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
    };
    cpSync(root, `${root}-twin`);
    const direct = writesOf([join(HOOKS_DIR, "guard-dispatch.mjs")], "direct");
    const marks = direct.filter((chunk) => chunk.startsWith("guard-dispatch: phase "));
    assert.ok(marks.length >= 5, `each phase mark is its own write on the direct entry (got ${direct.length} writes, ${marks.length} marks)`);
    assert.ok(marks.every((chunk) => chunk.split("\n").filter(Boolean).length === 1), "one mark per write, not one blob at the end");
    rmSync(root, { recursive: true, force: true }); // the direct run admitted the dispatch: the in-process run starts from the pristine copy
    cpSync(`${root}-twin`, root);
    rmSync(`${root}-twin`, { recursive: true, force: true });
    const inProcess = writesOf([DISPATCHER, "--runner", "claude"], "in-process");
    assert.deepEqual(inProcess.filter((chunk) => chunk.includes("phase ")), [], "the dispatcher collects the marks and prints nothing of them on an admitted call");
  } finally { rmSync(goldfish?.root ?? "", { recursive: true, force: true }); }
});
