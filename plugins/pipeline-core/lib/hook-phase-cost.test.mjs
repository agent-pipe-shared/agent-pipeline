// SPDX-License-Identifier: SUL-1.0
/**
 * C71-I (ADR-0127 Decision 1): the heavy phases of the Agent dispatch guard and of the SubagentStop host commit do the same checks
 * with less repeated work. Every case counts process spawns of ONE phase, so a regression to the repeated work turns it red; the
 * verdicts, codes and messages stay pinned by the existing suites of those hooks.
 *
 * The two hook-level cases run the real hook with a preload that logs every child-process spawn of the hook process tree
 * (command, git arguments, the call sites inside plugins/pipeline-core, start and exit of asynchronous children).
 * Phase attribution of the same run is `PIPELINE_AUTHORITY_TRACE=1` + `PIPELINE_AUTHORITY_TRACE_FILE` (lib/authority-trace-hook.mjs);
 * `HOOK_PHASE_COST_REPORT=<file>` additionally writes the per-phase table of the guard run (wall ms, git spawns, node spawns).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assessAgyHostCommit, captureAgyHostCommitBaseline } from "./agy-host-commit-admission.mjs";
import { commitAdmittedNativeGoldfishReturn } from "./agy-host-commit-execution.mjs";
import { recordConsentGiven } from "./onboarding-consent-marker.mjs";
import { nativeContractFixtureParent, prepareApprovedItemCourseFixture } from "./test-item-approved-course-fixture.mjs";
import { runDispatchBriefing } from "../scripts/dispatch-briefing.mjs";
import { startLivenessCheck } from "../hooks/guard-dispatch-host-support.mjs";

const GUARD = fileURLToPath(new URL("../hooks/guard-dispatch.mjs", import.meta.url));
const HOST = fileURLToPath(new URL("../hooks/native-goldfish-host.mjs", import.meta.url));
const sub = (args) => args.find((arg) => !arg.startsWith("-"));
const scratch = (label) => realpathSync(mkdtempSync(join(tmpdir(), `hook-phase-cost-${label}-`)));

// ---- the SubagentStop host commit: the git calls of commitAdmittedReturn --------------------------------------------------------
test("HPC1 a host commit of three paths stages, checks and reads back with the fewest git calls (one stage read, one commit-object readback)", () => {
  const root = scratch("commit");
  try {
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
    git("init", "-q"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid"); git("config", "commit.gpgsign", "false");
    const names = ["a.txt", "b.txt", "c.txt"];
    for (const name of names) writeFileSync(join(root, name), "before\n");
    git("add", "--", ...names); git("commit", "-q", "-m", "fixture baseline");
    const parent = git("rev-parse", "HEAD");
    const baseline = captureAgyHostCommitBaseline({ root, candidateCommit: parent, resultPath: "scratch/native-return.json" });
    assert.equal(baseline.ok, true, baseline.code);
    for (const name of names) writeFileSync(join(root, name), "after\n");
    const input = { baseline: baseline.baseline, final: { outcome: "succeeded", changedPaths: names }, allowedPaths: names };
    const priorAdmission = assessAgyHostCommit(input);
    assert.equal(priorAdmission.ok, true, priorAdmission.code);
    const calls = [];
    const result = commitAdmittedNativeGoldfishReturn({ ...input, runner: "claude", taskId: "HPC-1", priorAdmission }, { spawnSync(command, args, options) { calls.push(args.slice(2)); return spawnSync(command, args, options); } });
    assert.equal(result.ok, true, result.code);
    assert.equal(result.parent, parent);
    assert.deepEqual(result.paths, names);
    assert.equal(result.tree, git("rev-parse", "HEAD^{tree}"));
    assert.equal(calls.filter((args) => sub(args) === "ls-files").length, 1, "the staged blobs of all admitted paths are read with one ls-files, not one per path");
    assert.equal(calls.filter((args) => sub(args) === "rev-parse" && args.some((arg) => arg === "HEAD^" || arg === "HEAD^{tree}")).length, 0, "parent and tree come from the one commit-object read");
    assert.equal(calls.filter((args) => sub(args) === "cat-file").length, 1);
    assert.ok(calls.length <= 13, `a three-path host commit makes at most 13 git calls (was 17), made ${calls.length}: ${calls.map((args) => sub(args)).join(" ")}`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---- the side-by-side liveness start returns what the blocking spawn returned ------------------------------------------------------
test("HPC2 startLivenessCheck settles with the status and stderr of the child, feeds stdin, and reports a killed or timed-out child as status null", async () => {
  const dir = scratch("liveness");
  try {
    const echo = join(dir, "echo.mjs"), idle = join(dir, "idle.mjs");
    writeFileSync(echo, "import { readFileSync } from 'node:fs';const input=process.argv.includes('stdin')?readFileSync(0,'utf8'):'';process.stderr.write('seen '+process.argv.slice(2).join(',')+' '+input);process.exitCode=2;");
    writeFileSync(idle, "setTimeout(() => {}, 60000);");
    const refused = await startLivenessCheck(echo, ["--scope-overlap", "stdin"], { input: "[1]" }).done;
    assert.deepEqual(refused, { status: 2, stderr: "seen --scope-overlap,stdin [1]" });
    const plain = await startLivenessCheck(echo, ["--second-writer", "A"]).done;
    assert.deepEqual(plain, { status: 2, stderr: "seen --second-writer,A " });
    const slow = await startLivenessCheck(idle, [], { timeoutMs: 300 }).done;
    assert.equal(slow.status, null, "a child that outlives its timeout has no status, as with the blocking spawn");
    const unwanted = startLivenessCheck(idle, []);
    unwanted.kill();
    assert.equal((await unwanted.done).status, null, "a child whose result is no longer needed is ended");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- the hook-level cases: a preload logs the spawns of the hook process tree ------------------------------------------------------
const PRELOAD = `import cp from "node:child_process";import fs from "node:fs";import { syncBuiltinESMExports } from "node:module";import { basename } from "node:path";
const LOG = process.env.HOOK_PHASE_COST_LOG, append = fs.appendFileSync;
const log = (row) => { try { append(LOG, JSON.stringify({ pid: process.pid, at: Date.now(), ...row }) + "\\n"); } catch {} };
if (LOG) {
  for (const name of ["spawnSync", "spawn", "execFileSync", "execFile", "execSync"]) {
    const original = cp[name];
    cp[name] = function wrapped(...args) {
      Error.stackTraceLimit = 60;
      const sites = String(new Error().stack).split("\\n").filter((line) => line.includes("plugins/pipeline-core")).map((line) => /([^/\\\\]+:\\d+):\\d+\\)?$/u.exec(line)?.[1] ?? "?");
      const row = { k: "spawn", fn: name, cmd: basename(String(args[0])), args: (Array.isArray(args[1]) ? args[1] : []).map(String).filter((arg, index, all) => arg !== "-c" && all[index - 1] !== "-c"), sites };
      if (name !== "spawn") { log(row); return original.apply(this, args); }
      const child = original.apply(this, args);
      log({ ...row, childPid: child.pid });
      child.once("exit", () => log({ k: "exit", childPid: child.pid }));
      return child;
    };
  }
  syncBuiltinESMExports();
}
`;

function runHook(script, hookArgs, payload, { cwd, projectDir, label, env: extraEnv = {} }) {
  const dir = scratch(label);
  try {
    const preload = join(dir, "preload.mjs"), spawnLog = join(dir, "spawns.jsonl"), trace = process.env.HOOK_PHASE_COST_REPORT ? join(dir, "trace.jsonl") : undefined;
    writeFileSync(preload, PRELOAD); writeFileSync(spawnLog, "");
    const env = { ...process.env, ...extraEnv, CLAUDE_PROJECT_DIR: projectDir, HOOK_PHASE_COST_LOG: spawnLog, NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`,
      ...(trace ? { PIPELINE_AUTHORITY_TRACE: "1", PIPELINE_AUTHORITY_TRACE_FILE: trace } : {}) };
    const res = spawnSync(process.execPath, [script, ...hookArgs], { input: JSON.stringify(payload), encoding: "utf8", env, cwd, timeout: 120000 });
    const rows = readFileSync(spawnLog, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    if (trace) appendFileSync(process.env.HOOK_PHASE_COST_REPORT, `${label}\n${existsSync(trace) ? readFileSync(trace, "utf8") : ""}${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
    return { status: res.status, stderr: res.stderr ?? "", rows };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const spawns = (rows) => rows.filter((row) => row.k === "spawn");
const gitCalls = (rows) => spawns(rows).filter((row) => row.cmd === "git");

function itemFixture() {
  const root = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), "hook-phase-cost-")));
  prepareApprovedItemCourseFixture({ root, calibrationExtra: { handover: "docs/state.md" } });
  recordConsentGiven({ rootDir: root });
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch", "pkg.json"), JSON.stringify({
    id: "HPC-ITEM", item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", modelId: "claude-sonnet-5-5", modelWhy: "role default",
    check: "src/change.test.mjs", paths: ["src/change.mjs"], spec: "specs/unit/spec.md", title: "Fixture title", ac: "AC-1", goal: "Fixture goal text.",
    context: ["`src/change.mjs` -- the module."], targeted: ["`node --test src/change.test.mjs` (green)"], forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
  }));
  const built = runDispatchBriefing(["build", "--root", root, "--package", "scratch/pkg.json"], {
    observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "c".repeat(64) } } }),
    resolveBaseline: () => ({ status: "ready", entries: [] }),
    claudeRoute: (taskRoute) => ({ taskRoute, runner: "claude", role: "worker", state: "default", selector: { kind: "alias", value: "sonnet" }, effort: "medium" }),
  });
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 300));
  return { root, text: built.text };
}

// One real guard run (one generated, item-governed Claude dispatch) answers the three guard cases below.
let guardRunMemo = null;
function guardRun() {
  if (guardRunMemo) return guardRunMemo;
  const { root, text } = itemFixture();
  try {
    const payload = { cwd: root, session_id: "hpc-session", tool_name: "Agent", tool_use_id: "hpc-tool", tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: text } };
    guardRunMemo = runHook(GUARD, [], payload, { cwd: root, projectDir: root, label: "guard" });
  } finally { rmSync(root, { recursive: true, force: true }); }
  assert.equal(guardRunMemo.status, 0, guardRunMemo.stderr.slice(0, 400));
  return guardRunMemo;
}

// C71-I2 (ADR-0127 Decision 1, item 5): C71-I started the two checks side by side (two Node processes); one process now answers both modes. The
// C71-I wording of this case ("two children, the second starts before the first exits") described the two-process design that this slice replaces
// on purpose; what it protected (asynchronous start, second-writer judged first) is kept below, the process count is the new assertion.
test("HPC3 the dispatch guard starts ONE liveness process for both checks, asynchronously, the second-writer verdict first", () => {
  const run = guardRun();
  const live = spawns(run.rows).filter((row) => /^node/u.test(row.cmd) && row.args.some((arg) => /dispatch-record-liveness\.mjs$/u.test(arg)));
  assert.equal(live.length, 1, `the guard starts ${live.length} liveness processes, expected one`);
  assert.equal(live[0].fn, "spawn", "asynchronous start");
  const second = live[0].args.indexOf("--second-writer"), scope = live[0].args.indexOf("--scope-overlap");
  assert.ok(second >= 0 && scope > second, `the one process carries both modes, second-writer first: ${live[0].args.join(" ")}`);
});

test("HPC4 the dispatch guard asks git for the common dir once in its body", () => {
  const commonDir = gitCalls(guardRun().rows).filter((row) => row.args.includes("--git-common-dir") && row.sites[0]?.startsWith("guard-dispatch-budget-core.mjs") && row.sites[1]?.startsWith("guard-dispatch.mjs"));
  assert.equal(commonDir.length, 1, `asked ${commonDir.length} times (${commonDir.map((row) => row.sites[1]).join(", ")})`);
});

test("HPC5 the dispatch guard does not resolve the governed queue read-only before the preparation that resolves it again", () => {
  const lines = readFileSync(GUARD, "utf8").split("\n");
  // The guard's own line that started each git call (the innermost guard-dispatch.mjs frame: the line that called into the library),
  // read from the hook file that ran. The outermost frame is the body's caller whenever no await has run yet, and then names the wrong line.
  const started = gitCalls(guardRun().rows).map((row) => lines[Number(/^guard-dispatch\.mjs:(\d+)$/u.exec(row.sites.find((site) => site.startsWith("guard-dispatch.mjs:")) ?? "")?.[1]) - 1] ?? "");
  assert.ok(started.some((line) => line.includes("prepareGovernedItemQueue(")), "the probe attributes the preparation's git calls to the guard's own line");
  assert.deepEqual(started.filter((line) => line.includes("resolveGovernedItemQueue(")), [], "no git call starts at a read-only resolve of the queue");
});

test("HPC6 a SubagentStop reads the git common dir once in the hook body, not once per consumer", () => {
  const root = scratch("stop");
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    mkdirSync(join(root, ".claude"), { recursive: true });
    recordConsentGiven({ rootDir: root });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0" }));
    const payload = { hook_event_name: "SubagentStop", session_id: "hpc-stop-session", cwd: root, agent_id: "hpc-agent", agent_type: "Explore", last_assistant_message: "done" };
    const run = runHook(HOST, ["--runner", "claude"], payload, { cwd: root, projectDir: root, label: "stop" });
    assert.equal(run.status, 0, run.stderr.slice(0, 400));
    const body = gitCalls(run.rows).filter((row) => row.args.includes("--git-common-dir") && row.sites[0]?.startsWith("po-key-directory.mjs") && row.sites[1]?.startsWith("native-goldfish-host.mjs"));
    assert.ok(body.length <= 1, `the hook body asks git for the common dir at most once, asked ${body.length} times (${body.map((row) => row.sites[1]).join(", ")})`);
    assert.ok(gitCalls(run.rows).filter((row) => row.args.includes("--git-common-dir")).length >= 1, "the probe saw the hook's own git calls (the preload is live)");
    // C71-I2: the repository inspection (git-common-dir, object format, worktree list) of the stop runs once per process.
    assert.ok(inspections(run.rows).length <= 1, `a stop inspects the repository at most once, inspected ${inspections(run.rows).length} times`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---- C71-I2 (ADR-0127 Decision 1, items 1, 2 and 5) ----------------------------------------------------------------------------------
// One repository inspection is `discoverRepository`: `rev-parse --git-common-dir`, `rev-parse --show-object-format` and `worktree list --porcelain -z`.
// Its object-format read is the once-per-inspection row counted here.
const inspections = (rows) => gitCalls(rows).filter((row) => row.args.includes("--show-object-format") && row.sites[0]?.startsWith("worktree-lifecycle-support.mjs"));
const NATIVE_STATE = fileURLToPath(new URL("./native-goldfish-host-state.mjs", import.meta.url));
const SUPPORT_URL = new URL("./worktree-lifecycle-support.mjs", import.meta.url).href;

test("HPC7 the dispatch guard inspects the repository a handful of times, not once per registry boundary entry (was 42)", () => {
  const found = inspections(guardRun().rows);
  assert.ok(found.length >= 1, "the probe saw the guard's repository inspection");
  assert.ok(found.length <= 4, `the guard inspected the repository ${found.length} times, expected at most 4 (was 42)`);
  const lists = gitCalls(guardRun().rows).filter((row) => row.args.includes("worktree") && row.args.includes("list") && row.sites[0]?.startsWith("worktree-lifecycle-support.mjs"));
  assert.ok(lists.length <= 4, `the guard listed the worktrees ${lists.length} times from the lifecycle support, expected at most 4`);
});

test("HPC8 the dispatch guard prepares the governed item queue once: the native preparation takes the guard's prepared queue", () => {
  const nativeLines = readFileSync(NATIVE_STATE, "utf8").split("\n"), guardLines = readFileSync(GUARD, "utf8").split("\n");
  const startedAt = (row, file, lines) => row.sites.some((site) => { const [name, line] = site.split(":"); return name === file && /prepareGovernedItemQueue\(/u.test(lines[Number(line) - 1] ?? "") && !/function prepareGovernedItemQueue/u.test(lines[Number(line) - 1] ?? ""); });
  const git = gitCalls(guardRun().rows);
  const viaGuard = git.filter((row) => startedAt(row, "guard-dispatch.mjs", guardLines)), viaNative = git.filter((row) => startedAt(row, "native-goldfish-host-state.mjs", nativeLines));
  assert.ok(viaGuard.length > 0, "the probe attributes the guard's own preparation's git calls to its line");
  assert.equal(viaNative.length, 0, `the native preparation prepared the queue again (${viaNative.length} git calls)`);
});

// A child process runs one scripted sequence of repository changes and inspections; the preload logs every git spawn, the script logs phase marks.
const MEMO_SCRIPT = `import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
const support = await import(process.env.HPC_SUPPORT), root = process.env.HPC_ROOT, log = process.env.HOOK_PHASE_COST_LOG;
const mark = (name, extra = {}) => appendFileSync(log, JSON.stringify({ k: "mark", name, ...extra }) + "\\n");
const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
const out = {};
const phase = (name, fn) => { mark("begin:" + name); const value = fn(); mark("end:" + name); return value; };
const paths = (repo) => repo.worktrees.map((entry) => entry.path).sort();
phase("first", () => { support.discoverRepository(root); });
phase("repeat", () => { support.discoverRepository(root); support.discoverRepository(root); });
git("worktree", "add", "-q", "--detach", join(root, "branch", "outside"));
out.afterOutsideAdd = phase("outside-add", () => paths(support.discoverRepository(root)));
support.runGit(root, ["worktree", "add", "-q", "--detach", join(root, "branch", "inside")]);
out.afterRunGitAdd = phase("run-git-add", () => paths(support.discoverRepository(root)));
support.runGit(root, ["worktree", "remove", "--force", join(root, "branch", "inside")]);
out.afterRunGitRemove = phase("run-git-remove", () => paths(support.discoverRepository(root)));
phase("hit", () => { support.discoverRepository(root); });
phase("fresh", () => { support.discoverRepository(root, { fresh: true }); });
git("commit", "--allow-empty", "-q", "-m", "second");
out.headFollows = phase("head-moved", () => support.discoverRepository(root).worktrees[0].HEAD === git("rev-parse", "HEAD"));
const first = support.discoverRepository(root); first.worktrees.length = 0; first.worktrees.push({ path: "mutated" });
out.copyIsolated = phase("copy", () => paths(support.discoverRepository(root)).length > 0 && !paths(support.discoverRepository(root)).includes("mutated"));
mark("results", { out });
`;

test("HPC11 dispatch-record-liveness answers both guard modes in one run: the stderr and the exit code of the two runs, second-writer first", async () => {
  const { runDispatchRecordLiveness } = await import("../scripts/dispatch-record-liveness.mjs");
  const root = scratch("liveness-both");
  try {
    const run = (argv, input) => { let err = ""; const code = runDispatchRecordLiveness(argv, () => {}, { cwd: root, err: (text) => { err += text; }, readInput: () => input, env: {} }); return { code, err }; };
    const overlap = JSON.stringify([{ id: "S-ONE", scope: ["src/a/x.mjs"] }, { id: "S-TWO", scope: ["src/a/"] }]), disjoint = JSON.stringify([{ id: "A", scope: ["src/a/"] }, { id: "B", scope: ["src/b/"] }]);
    for (const [label, input, scopeCode] of [["overlap", overlap, 2], ["disjoint", disjoint, 0], ["unusable stdin", "not json", 0]]) {
      const second = run(["--root", root, "--second-writer", "-"], input), scope = run(["--root", root, "--scope-overlap", "stdin"], input);
      assert.equal(second.code, 0, "the second-writer check of a directory that is no repository is an advisory");
      assert.equal(scope.code, scopeCode, label);
      const both = run(["--root", root, "--second-writer", "-", "--scope-overlap", "stdin"], input);
      assert.deepEqual(both, { code: scopeCode, err: second.err + scope.err }, `${label}: one run gives the output of the two runs in the same order and the exit code of the last one that ran`);
    }
    assert.match(run(["--root", root, "--second-writer", "-", "--scope-overlap", "elsewhere"], "[]").err, /GUARD-DISPATCH-SCOPE-UNJUDGED/u, "a malformed scope-overlap value is still an unjudged advisory");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("HPC10 a repository inspection is answered from a per-process memo and re-read after anything that can change it", () => {
  const root = scratch("memo"), dir = scratch("memo-script");
  try {
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
    git("init", "-q"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid"); git("config", "commit.gpgsign", "false");
    writeFileSync(join(root, "a.txt"), "one\n"); git("add", "--", "a.txt"); git("commit", "-q", "-m", "first");
    const script = join(dir, "memo.mjs"); writeFileSync(script, MEMO_SCRIPT);
    const run = runHook(script, [], {}, { cwd: root, projectDir: root, label: "memo", env: { HPC_SUPPORT: SUPPORT_URL, HPC_ROOT: root } });
    assert.equal(run.status, 0, run.stderr.slice(0, 600));
    const count = (name) => { const begin = run.rows.findIndex((row) => row.k === "mark" && row.name === `begin:${name}`), end = run.rows.findIndex((row) => row.k === "mark" && row.name === `end:${name}`); assert.ok(begin >= 0 && end > begin, `phase ${name} ran`); return inspections(run.rows.slice(begin, end)).length; };
    const results = run.rows.find((row) => row.k === "mark" && row.name === "results")?.out;
    assert.ok(results, "the script ran to its end");
    assert.deepEqual(["first", "repeat", "hit"].map(count), [1, 0, 0], "the first inspection reads the repository, a repeat is answered from the memo");
    assert.equal(count("fresh"), 1, "an explicit fresh inspection reads the repository again");
    assert.equal(count("outside-add"), 1, "a worktree added by another process is seen (the memo is checked against the files git reads)");
    assert.equal(count("run-git-add"), 1, "a worktree added through runGit drops the memo");
    assert.equal(count("run-git-remove"), 1, "a worktree removed through runGit drops the memo");
    assert.deepEqual([results.afterOutsideAdd.length, results.afterRunGitAdd.length, results.afterRunGitRemove.length], [2, 3, 2]);
    assert.equal(results.headFollows, true, "the HEAD of the worktree rows follows a commit");
    assert.equal(count("head-moved"), 1, "a moved HEAD changes what the worktree list says, so it is read again");
    assert.equal(results.copyIsolated, true, "a caller that changes the returned object does not change the memo");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); }
});
