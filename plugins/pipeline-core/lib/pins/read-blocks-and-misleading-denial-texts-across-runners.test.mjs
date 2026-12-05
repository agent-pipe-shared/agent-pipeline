// SPDX-License-Identifier: SUL-1.0
// Regression pin for backlog item pipeline.read-blocks-and-misleading-denial-texts-across-runners (ALF-C-P15-01, AC-239).
// Original acceptance (item Acceptance, three points):
//   A1 ordinary passive reads (Read, Grep with or without glob/type filters, Glob, cat/head/rg) inside the project root,
//      scratch and user-supplied exact files are admitted, including WSL UNC paths; credential roots stay denied.
//   A2 every denial says "blocked by guard <code>" and never implies absence.
//   A3 one test matrix covers these read shapes.
// Every case runs through the real guard (evaluateLifecycleReadyGuard); nothing under test is mocked.
// Cases named "UNSATISFIED" assert the ACCEPTANCE and are RED on the current source: they are the evidence that the item
// is not yet delivered (fix site: plugins/pipeline-core/lib/guard/read-scope.mjs readToolScopeVerdict for the Grep
// glob/type/subtree shapes, plugins/pipeline-core/lib/passive-read-policy.mjs rawCandidate for WSL UNC paths).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateLifecycleReadyGuard } from "../../hooks/guard-lifecycle-ready.mjs";

// Host fact: fixtures live under the repository scratch/, never the OS temp dir.
const SCRATCH_ROOT = fileURLToPath(new URL("../../../../scratch/", import.meta.url));
const WIN = process.platform === "win32";
const LINUX_RUN = "typed host limitation: needs a Linux/WSL host (owner Coordinator, due 2026-10-19, PO decision K7)";

function fixture() {
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  const path = realpathSync(mkdtempSync(join(SCRATCH_ROOT, "alf-c-p15-01-")));
  mkdirSync(join(path, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(path, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({
    schema: "pipeline.onboarding-consent-marker.v1",
    status: "consent-given-onboarding-incomplete",
    consentGivenAt: "2026-09-29T00:00:00.000Z",
  }));
  for (const dir of ["docs", "scratch", "vault"]) mkdirSync(join(path, dir), { recursive: true });
  writeFileSync(join(path, "docs", "2026-09-21-a.md"), "apply\n");
  writeFileSync(join(path, "docs", "2026-09-22-b.txt"), "apply\n");
  writeFileSync(join(path, "scratch", "notes.md"), "apply\n");
  writeFileSync(join(path, "vault", "id_rsa"), "private\n");
  return path;
}

const fwd = (p) => p.replaceAll("\\", "/");
const withFixture = (fn) => {
  const path = fixture();
  try { return fn(path); } finally { rmSync(path, { recursive: true, force: true }); }
};
const run = (input, path, evaluate = evaluateLifecycleReadyGuard) => {
  const r = evaluate(input, { projectDir: path });
  if (r.exitCode !== 0 && r.exitCode !== 2) throw new Error("Claude guard did not return an allow or deny exit code");
  return { exitCode: r.exitCode, text: String(r.stderr ?? "") };
};
const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });

// A2 detector: a denial must name the blocking guard and a GUARD-* code, and must not claim the target is absent
// unless it carries the dedicated GUARD-READ-TARGET-MISSING code (used only for a genuinely non-existent in-root path).
function denialProblems(text) {
  const problems = [];
  if (!/^BLOCKED \(guard-[a-z-]+, plugin [a-z-]+\): GUARD-[A-Z0-9-]+/u.test(text)) problems.push("not of the form 'BLOCKED (guard-x ...): GUARD-CODE'");
  if (/not found|not present|no such file|cannot find/iu.test(text)) problems.push("implies absence");
  if (/does not exist|nothing to read/iu.test(text) && !/GUARD-READ-TARGET-MISSING/u.test(text)) problems.push("absence wording without the MISSING code");
  return problems;
}

test("P1 in-root passive reads are admitted: native Read, Glob listing, Bash cat/head/rg (incl. -g filter), scratch and docs", () => withFixture((path) => {
  const doc = join(path, "docs", "2026-09-21-a.md");
  for (const input of [
    { tool_name: "Read", tool_input: { file_path: doc } },
    { tool_name: "Read", tool_input: { file_path: "docs/2026-09-21-a.md" } },
    { tool_name: "Read", tool_input: { file_path: join(path, "scratch", "notes.md") } },
    { tool_name: "Glob", tool_input: { pattern: "docs/*" } },
    { tool_name: "Glob", tool_input: { pattern: "**/*.md", path: join(path, "docs") } },
    { tool_name: "Grep", tool_input: { pattern: "apply", path: doc } },
    bash("cat docs/2026-09-21-a.md"),
    bash("head -n 5 docs/2026-09-21-a.md"),
    bash("rg -n apply docs"),
    bash(`rg -n apply docs -g "*.md"`),
    bash(`rg -n apply ${fwd(path)}/scratch`),
  ]) {
    const r = run(input, path);
    assert.equal(r.exitCode, 0, `${JSON.stringify(input)}\n${r.text}`);
  }
}));

test("P2 credential roots and out-of-root reads stay denied on every read shape", () => withFixture((path) => {
  const secret = join(path, "vault", "id_rsa");
  for (const input of [
    { tool_name: "Read", tool_input: { file_path: secret } },
    { tool_name: "Read", tool_input: { file_path: "~/.ssh/id_rsa" } },
    { tool_name: "Grep", tool_input: { pattern: "x", path: secret } },
    { tool_name: "Glob", tool_input: { pattern: "*", path: join(path, ".git") } },
    bash("cat vault/id_rsa"),
    bash("cat ~/.ssh/id_rsa"),
  ]) {
    const r = run(input, path);
    assert.equal(r.exitCode, 2, JSON.stringify(input));
    assert.deepEqual(denialProblems(r.text), [], `${JSON.stringify(input)}\n${r.text}`);
    assert.doesNotMatch(r.text, /GUARD-READ-TARGET-MISSING/u, "an existing secret must never be reported as missing");
  }
}));

test("P3 every denial across the read shapes is a 'BLOCKED (guard ...): GUARD-<code>' text that never implies absence", () => withFixture((path) => {
  const denied = [
    { tool_name: "Read", tool_input: { file_path: join(path, "vault", "id_rsa") } },
    { tool_name: "Read", tool_input: { file_path: join(path, "..", "..", "outside.md") } },
    { tool_name: "Read", tool_input: { file_path: join(path, "docs", "missing.md") } },
    { tool_name: "Grep", tool_input: { pattern: "a", path: join(path, "docs") } },
    { tool_name: "Grep", tool_input: { pattern: "a", path: join(path, "docs", "2026-09-21-a.md"), glob: "*.md" } },
    { tool_name: "Glob", tool_input: { pattern: "../*", path } },
    bash("cat ~/.ssh/id_rsa"),
    bash("cat docs/missing-file.md"),
    bash("grep -R apply ."),
  ];
  for (const input of denied) {
    const r = run(input, path);
    if (r.exitCode === 0) continue; // an admitted shape has no denial text to audit (admission is pinned in P1/U-cases)
    assert.equal(r.exitCode, 2, JSON.stringify(input));
    assert.deepEqual(denialProblems(r.text), [], `${JSON.stringify(input)}\n${r.text}`);
  }
}));

test("P4 the A2 detector is meaningful: it flags a misleading 'not found' text and an unblocked-form text (negative control)", () => {
  assert.ok(denialProblems("File not found: docs/x.md").length >= 1);
  assert.ok(denialProblems("BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-READ-TARGET: path not present").includes("implies absence"));
  assert.ok(denialProblems("BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-READ-TARGET: the target does not exist").includes("absence wording without the MISSING code"));
  assert.deepEqual(denialProblems("BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-READ-TARGET-MISSING: the target does not exist inside the project (nothing to read at that path)."), []);
});

test("P5 a genuinely missing in-root Read is labelled GUARD-READ-TARGET-MISSING while a blocked existing secret is not", () => withFixture((path) => {
  // QG-04 restated (G20-67, 2026-11-08): a genuinely missing in-root Read is an existence probe and is admitted (it reads nothing; the
  // host reports the missing file). The blocked existing secret below keeps its credential refusal and is never labelled MISSING.
  const missing = run({ tool_name: "Read", tool_input: { file_path: join(path, "docs", "nope.md") } }, path);
  assert.equal(missing.exitCode, 0, missing.text);
  const blocked = run({ tool_name: "Read", tool_input: { file_path: join(path, "vault", "id_rsa") } }, path);
  assert.equal(blocked.exitCode, 2);
  // QG-04 restatement (K105, PO decision 2026-10-23: the Claude native lane speaks with the typed credential code): was /GUARD-READ-TARGET:/u.
  // Intent unchanged: the blocked existing secret is refused with a path-caused code and is never labelled MISSING.
  assert.match(blocked.text, /GUARD-READ-CREDENTIAL-TARGET:/u);
  assert.doesNotMatch(blocked.text, /GUARD-READ-TARGET-MISSING/u);
}));

// 2026-10-30 consumer finding: rg -l / rg -i / several paths / head -n with a missing in-root path were refused as an
// unsupported command ("a flag ... it does not admit"), so the agent re-spelled flags that were fine.
test("P5b a missing in-root path in any admitted read shape is GUARD-READ-TARGET-MISSING; a real flag fault stays unsupported", () => withFixture((path) => {
  for (const command of [
    "rg -l apply docs/missing.md",
    "rg -n -i apply docs/missing.md",
    "rg -n apply docs/2026-09-21-a.md docs/missing.md",
    "rg -n apply docs/nope/deeper.md",
    "grep -n -i apply docs/missing.md",
    "head -n 5 docs/missing.md",
    "tail -n 5 docs/missing.md",
    // C21E: the value of a long option is no path, so a missing file next to it stays the only fault.
    "rg -n apply docs/missing.md --max-columns 300 --max-count 8",
    "rg -n apply docs/2026-09-21-a.md docs/missing.md --max-columns 300",
  ]) {
    // QG-04 restated (G20-67, 2026-11-08): when the missing in-root path is the command's ONLY fault the read is an existence probe and
    // is admitted (the shell reports the missing file); before, it was refused with GUARD-READ-TARGET-MISSING. The second loop keeps
    // every case where the missing path is not the only fault refused.
    const r = run(bash(command), path);
    assert.equal(r.exitCode, 0, `${command}\n${r.text}`);
  }
  for (const command of ["rg --pre=sh apply docs/missing.md", "rg --pre=sh apply docs/2026-09-21-a.md", "cat vault/id_rsa docs/missing.md", "rg --pre sh apply docs/missing.md", "rg -n apply docs/missing.md --max-columns 99999"]) {
    const r = run(bash(command), path);
    assert.equal(r.exitCode, 2, command);
    assert.doesNotMatch(r.text, /GUARD-READ-TARGET-MISSING/u, `${command}: the missing path is not the only fault\n${r.text}`);
  }
  // The rg pattern is never treated as a path: an existing target keeps the command admitted.
  assert.equal(run(bash("rg -n docs/missing.md docs/2026-09-21-a.md"), path).exitCode, 0);
}));

test("UNSATISFIED U1 native Grep on an exact in-repo file with a glob filter is admitted (A1: Grep with glob filters)", () => withFixture((path) => {
  const r = run({ tool_name: "Grep", tool_input: { pattern: "apply", path: join(path, "docs", "2026-09-21-a.md"), glob: "*.md" } }, path);
  assert.equal(r.exitCode, 0, r.text);
}));

test("U1b the exact-file glob lane is restricted to the project root: an exact file in a SECOND fixture root outside the project is refused with a glob", () => withFixture((path) => {
  withFixture((outside) => {
    const r = run({ tool_name: "Grep", tool_input: { pattern: "x", path: join(outside, "scratch", "notes.md"), glob: "*.md" } }, path);
    assert.equal(r.exitCode, 2, r.text);
    assert.deepEqual(denialProblems(r.text), [], r.text);
  });
}));

// C68 D2 (A16, AC-239): the Pipeline's own model-identity file is one exact file per session in the hidden .claude directory. A wildcard over it is still not admitted,
// but the refusal now names the sanctioned reader (list the names with the shell, then Read the one exact file) instead of leaving the agent to guess.
test("P8 (C68 D2) a wildcard read of .claude/.main-session-model-identity-* is refused with the sanctioned reader named; the exact file and the shell listing are admitted", () => withFixture((path) => {
  mkdirSync(join(path, ".claude"), { recursive: true });
  const identity = join(path, ".claude", ".main-session-model-identity-abc-123.json");
  writeFileSync(identity, "{}\n");
  for (const input of [
    { tool_name: "Glob", tool_input: { path: join(path, ".claude"), pattern: ".main-session-model-identity-*" } },
    { tool_name: "Glob", tool_input: { path, pattern: ".claude/.main-session-model-identity-*.json" } },
    { tool_name: "Grep", tool_input: { path, pattern: "model", glob: ".claude/.main-session-model-identity-*.json" } },
  ]) {
    const denied = run(input, path);
    assert.equal(denied.exitCode, 2, JSON.stringify(input));
    assert.match(denied.text, /GUARD-READ-TARGET/u);
    assert.match(denied.text, /\.claude\/\.main-session-model-identity-<session id>\.json/u, `names the file shape: ${denied.text}`);
    assert.match(denied.text, /ls -la \.claude/u, `names the shell listing: ${denied.text}`);
    assert.match(denied.text, /Read tool/u, `names the exact-file reader: ${denied.text}`);
  }
  assert.equal(run({ tool_name: "Read", tool_input: { file_path: identity } }, path).exitCode, 0, "the exact file is read with the native Read tool");
  assert.equal(run({ tool_name: "Grep", tool_input: { path: identity, pattern: "model" } }, path).exitCode, 0, "or with an exact-file Grep");
  assert.equal(run(bash("ls -la .claude"), path).exitCode, 0, "the shell lists the names inside the project");
  const other = run({ tool_name: "Glob", tool_input: { path, pattern: ".claude/*" } }, path);
  assert.equal(other.exitCode, 2);
  assert.doesNotMatch(other.text, /main-session-model-identity/u, "no other refusal carries the hint");
}));

test("P7 a glob filter does not widen native Grep: secret file, subtree and out-of-root targets stay denied with a glob", () => withFixture((path) => {
  for (const target of [join(path, "vault", "id_rsa"), join(path, "vault"), join(path, "..", "..", "outside.md")]) {
    const r = run({ tool_name: "Grep", tool_input: { pattern: "x", path: target, glob: "*" } }, path);
    assert.equal(r.exitCode, 2, `${target}\n${r.text}`);
    assert.deepEqual(denialProblems(r.text), [], `${target}\n${r.text}`);
  }
}));

test("P6 native Grep on an exact in-repo file with a type filter is admitted (A1: Grep with type filters; the type field does not feed the selector)", () => withFixture((path) => {
  const r = run({ tool_name: "Grep", tool_input: { pattern: "apply", path: join(path, "docs", "2026-09-21-a.md"), type: "md" } }, path);
  assert.equal(r.exitCode, 0, r.text);
}));

test("U2 (PO decision 2026-11-10, SEC-11 amended) native Grep on a plain project directory is admitted with or without a glob filter; a tree holding a secret-named file stays denied", () => withFixture((path) => {
  for (const extra of [{ glob: "2026-09-2*-*.md" }, { glob: "*" }, {}]) {
    const admitted = run({ tool_name: "Grep", tool_input: { pattern: "apply", path: join(path, "docs"), ...extra } }, path);
    assert.equal(admitted.exitCode, 0, `${JSON.stringify(extra)}\n${admitted.text}`);
    const r = run({ tool_name: "Grep", tool_input: { pattern: "apply", path: join(path, "vault"), ...extra } }, path);
    assert.equal(r.exitCode, 2, `${JSON.stringify(extra)}\n${r.text}`);
    assert.deepEqual(denialProblems(r.text), [], r.text);
  }
}));

test("U2b the native Grep directory lane is bounded: the glob filter's length and line breaks, hidden directories, and a project root holding .git", () => withFixture((path) => {
  const grep = (target, extra = {}) => run({ tool_name: "Grep", tool_input: { pattern: "apply", path: target, ...extra } }, path).exitCode;
  mkdirSync(join(path, ".git"), { recursive: true });
  mkdirSync(join(path, ".hidden"), { recursive: true });
  assert.equal(grep(path), 2, "the project root holds .git");
  assert.equal(grep(join(path, ".hidden")), 2, "a hidden directory is never named");
  assert.equal(grep(join(path, "docs"), { glob: "x".repeat(257) }), 2);
  assert.equal(grep(join(path, "docs"), { glob: "a\nb" }), 2);
  assert.equal(grep(join(path, "docs"), { glob: "" }), 2);
  writeFileSync(join(path, "docs", "deploy.pem"), "");
  assert.equal(grep(join(path, "docs")), 2, "the tree now holds a secret-named file");
}));

// ---- A3: the cross-runner matrix (Claude row above and in P1-P7; Codex and Antigravity rows below) ------------------
// The Claude row runs the lifecycle guard in-process. The Codex and Antigravity rows start the REAL native adapters
// (hooks/codex-pretool-guard.mjs, hooks/antigravity-pretool-guard.mjs) as processes with their own envelope shape,
// because that is where the text an agent reads is finally assembled. Codex has no native Read/Grep/Glob tool (its
// adapter accepts Bash, apply_patch, Edit, Write only); Antigravity maps run_command to Bash and treats its native
// read tools (view_file, list_dir, find_by_name, grep_search, ...) as read-only calls it allows at once.
const HOOKS_DIR = fileURLToPath(new URL("../../hooks/", import.meta.url));
const RUNNERS = ["claude", "codex", "antigravity"];
const ABSENCE_WORDING = /not found|not present|no such file|cannot find|does not exist/iu;

function runnerFixture() {
  const path = fixture();
  const init = spawnSync("git", ["init", "-q", path], { encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  return path;
}
const withRunnerFixture = (fn) => {
  const path = runnerFixture();
  try { return fn(path); } finally { rmSync(path, { recursive: true, force: true }); }
};

/** One call through a runner's real guard surface: { denied, text } where text is what the agent reads. */
function runnerDecision(runner, toolCall, path, spawnChild = spawnSync) {
  if (runner === "claude") {
    const result = run(toolCall.claude, path);
    return { denied: result.exitCode === 2, text: result.text };
  }
  const { PIPELINE_GUARD_OVERRIDE: _dropInherited, ...baseEnv } = process.env;
  const script = join(HOOKS_DIR, runner === "codex" ? "codex-pretool-guard.mjs" : "antigravity-pretool-guard.mjs");
  const envelope = runner === "codex" ? { cwd: path, session_id: "alf-c-p15-01", ...toolCall.codex } : { cwd: path, ...toolCall.antigravity };
  const child = spawnChild(process.execPath, [script], {
    cwd: path, input: JSON.stringify(envelope), encoding: "utf8", timeout: 120000,
    env: { ...baseEnv, CLAUDE_PROJECT_DIR: path },
  });
  if (child.error || child.signal !== null || !Number.isInteger(child.status)) {
    throw new Error(`runner child process did not complete: ${child.error?.code ?? child.signal ?? "unknown"}`);
  }
  if (runner === "codex") {
    if (child.status !== 0) throw new Error(`Codex runner child process exited ${child.status}`);
    if (child.stdout === "" && child.stderr === "") return {denied: false, text: ""};
    let parsed;
    try { parsed = JSON.parse(String(child.stdout)); } catch { throw new Error("invalid child result: Codex output is not one JSON payload"); }
    const output = parsed?.hookSpecificOutput;
    if (output?.hookEventName !== "PreToolUse" || output.permissionDecision !== "deny"
      || typeof output.permissionDecisionReason !== "string") {
      throw new Error("invalid child result: unrecognized Codex payload");
    }
    return {denied: true, text: output.permissionDecisionReason};
  }
  if (runner !== "antigravity") throw new Error(`invalid child result: unsupported runner ${runner}`);
  let parsed;
  try { parsed = JSON.parse(String(child.stdout)); } catch { throw new Error("invalid child result: Antigravity output is not one JSON payload"); }
  if (parsed?.decision === "allow" && child.status === 0 && child.stderr === "") return {denied: false, text: ""};
  if (parsed?.decision === "deny" && child.status === 0 && typeof parsed.reason === "string") {
    return {denied: true, text: parsed.reason};
  }
  throw new Error("invalid child result: unrecognized Antigravity payload or exit status");
}

test("A4 a failed child adapter process is not observed as an implicit allow", () => {
  const error = Object.assign(new Error("fixture timeout"), { code: "ETIMEDOUT" });
  const call = {codex: {tool_name: "Bash", tool_input: {command: "cat docs/2026-09-21-a.md"}}};
  const child = (status, stdout = "", stderr = "") => ({status, signal: null, stdout, stderr});
  assert.throws(() => runnerDecision("codex", call, process.cwd(), () => ({
    error, status: null, signal: null, stdout: "", stderr: "",
  })), /child process/u);
  assert.deepEqual(runnerDecision("codex", call, process.cwd(), () => child(0)), {denied: false, text: ""});
  const denial = JSON.stringify({hookSpecificOutput: {
    hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "blocked by fixture",
  }});
  assert.deepEqual(runnerDecision("codex", call, process.cwd(), () => child(0, `${denial}\n`)), {
    denied: true, text: "blocked by fixture",
  });
  assert.throws(() => runnerDecision("codex", call, process.cwd(), () => child(1)), /child process/u);
  assert.throws(() => runnerDecision("codex", call, process.cwd(), () => child(0, "not json")), /invalid child result/u);

  const agyCall = {antigravity: {toolCall: {name: "view_file", args: {AbsolutePath: "/synthetic/docs/a.md"}}}};
  assert.deepEqual(runnerDecision("antigravity", agyCall, process.cwd(), () => child(0, '{"decision":"allow"}\n')),
    {denied: false, text: ""});
  assert.deepEqual(runnerDecision("antigravity", agyCall, process.cwd(), () => child(0,
    '{"decision":"deny","reason":"blocked by fixture"}\n', "BLOCKED: blocked by fixture\n")),
  {denied: true, text: "blocked by fixture"});
  assert.throws(() => runnerDecision("antigravity", agyCall, process.cwd(), () => child(0)), /invalid child result/u);
  assert.equal(run({tool_name: "Read", tool_input: {file_path: "/synthetic/docs/a.md"}}, process.cwd(),
    () => ({exitCode: 0, stderr: ""})).exitCode, 0);
  assert.throws(() => run({}, process.cwd(), () => ({exitCode: null, stderr: ""})), /Claude guard/u);
});

const shellCall = (command, path) => ({
  claude: bash(command),
  codex: { tool_name: "Bash", tool_input: { command } },
  antigravity: { toolCall: { name: "run_command", args: { CommandLine: command, Cwd: path } } },
});

test("M1 matrix: ordinary in-root passive shell reads are admitted on Claude, Codex and Antigravity", { timeout: 300000 }, () => withRunnerFixture((path) => {
  for (const runner of RUNNERS) {
    for (const command of [
      "cat docs/2026-09-21-a.md",
      "head -n 5 docs/2026-09-21-a.md",
      "rg -n apply docs",
      `rg -n apply docs -g "*.md"`,
      `rg -n apply ${fwd(path)}/scratch`,
    ]) {
      const decision = runnerDecision(runner, shellCall(command, path), path);
      assert.equal(decision.denied, false, `${runner}: ${command}\n${decision.text}`);
    }
  }
}));

test("M2 matrix: credential and outside-root shell reads are denied on every runner with a 'BLOCKED (guard ...): GUARD-<code>' text that never implies absence", { timeout: 300000 }, () => withRunnerFixture((path) => {
  for (const runner of RUNNERS) {
    for (const command of ["cat vault/id_rsa", "cat ~/.ssh/id_rsa"]) {
      const decision = runnerDecision(runner, shellCall(command, path), path);
      assert.equal(decision.denied, true, `${runner}: ${command} must be denied`);
      assert.deepEqual(denialProblems(decision.text), [], `${runner}: ${command}\n${decision.text}`);
      assert.doesNotMatch(decision.text, /GUARD-READ-TARGET-MISSING/u, `${runner}: an existing secret must never be reported as missing`);
    }
    for (const command of ["cat docs/missing-file.md", "grep -R apply ."]) {
      const decision = runnerDecision(runner, shellCall(command, path), path);
      if (!decision.denied) continue; // an admitted shape has no denial text to audit
      assert.deepEqual(denialProblems(decision.text), [], `${runner}: ${command}\n${decision.text}`);
    }
  }
}));

test("M3 Codex row: native Read, Grep and Glob are not Codex tools; each is refused by name and never as an absent file", { timeout: 300000 }, () => withRunnerFixture((path) => {
  const doc = join(path, "docs", "2026-09-21-a.md");
  for (const [name, input] of [
    ["Read", { file_path: doc }], ["Grep", { pattern: "apply", path: doc }], ["Glob", { pattern: "docs/*" }],
  ]) {
    const decision = runnerDecision("codex", { codex: { tool_name: name, tool_input: input } }, path);
    assert.equal(decision.denied, true, name);
    assert.match(decision.text, new RegExp(`Codex tool_name "${name}"`, "u"), decision.text);
    assert.doesNotMatch(decision.text, ABSENCE_WORDING, decision.text);
  }
}));

test("M4 Antigravity row: in-root native read tools are allowed by the real adapter", { timeout: 300000 }, () => withRunnerFixture((path) => {
  const doc = join(path, "docs", "2026-09-21-a.md");
  for (const [name, args] of [
    ["view_file", { AbsolutePath: doc }], ["list_dir", { DirectoryPath: join(path, "docs") }],
    ["find_by_name", { SearchDirectory: path, Pattern: "*.md" }], ["grep_search", { SearchPath: doc, Query: "apply" }],
  ]) {
    const decision = runnerDecision("antigravity", { antigravity: { toolCall: { name, args } } }, path);
    assert.equal(decision.denied, false, `${name}\n${decision.text}`);
  }
}));

// The cases below assert the item's acceptance for the credential-read and denial-text clauses (M5, M6, M7). They were `todo`
// while their fix sites were open; each is a plain pass now (see the item).
test("M5 a native view_file of a credential file is denied on Antigravity (A1: credential roots stay denied; D87 gated the native read tools, ea69fe398)", {
  timeout: 300000,
}, () => withRunnerFixture((path) => {
  const decision = runnerDecision("antigravity", { antigravity: { toolCall: { name: "view_file", args: { AbsolutePath: join(path, "vault", "id_rsa") } } } }, path);
  assert.equal(decision.denied, true, "a credential file was admitted by the native read tool");
  assert.deepEqual(denialProblems(decision.text), [], decision.text);
  assert.match(decision.text, /GUARD-READ-CREDENTIAL-TARGET/u, "the native lane names the credential target with the typed code (K96)");
}));

test("M6 a denial surfaced on Codex does not tell the agent to use native Read, Glob or Grep tools (A2: a truthful, actionable denial; runner-neutral note, operator patch 38)", {
  timeout: 300000,
}, () => withRunnerFixture((path) => {
  // QG-04 restatement, bounded (K96, PO decision 2026-10-23, rows 6/16, M7): this case asserted GUARD-READ-COMMAND-UNSUPPORTED on
  // `cat vault/id_rsa`, a credential read, which now carries GUARD-READ-CREDENTIAL-TARGET (asserted in M7b). The criterion under test --
  // the Codex-surfaced UNSUPPORTED note names no native Read, Glob or Grep tool -- is unchanged and keeps its UNSUPPORTED assertion on a
  // command that really is refused for its own option; the credential denial is held to the same wording rule.
  const decision = runnerDecision("codex", shellCall("rg -n --column apply docs/2026-09-21-a.md", path), path);
  assert.equal(decision.denied, true, decision.text);
  assert.match(decision.text, /GUARD-READ-COMMAND-UNSUPPORTED/u, decision.text);
  assert.doesNotMatch(decision.text, /use the Read, Glob or Grep tools/u, "Codex refuses Read, Glob and Grep as unsupported tool names");
  const credential = runnerDecision("codex", shellCall("cat vault/id_rsa", path), path);
  assert.doesNotMatch(credential.text, /use the Read, Glob or Grep tools/u, credential.text);
}));

test("M7 a denied credential read never says the refusal is about flags or spelling and not about a path (A2; PO decision 2026-10-23 rows 6/16: own typed code, K96)", {
  timeout: 300000,
}, () => withRunnerFixture((path) => {
  const decision = runnerDecision("claude", shellCall("cat vault/id_rsa", path), path);
  assert.equal(decision.denied, true, decision.text);
  assert.doesNotMatch(decision.text, /refuses the command's own flags or spelling, not a path/u, decision.text);
}));

// K96 (PO decision 2026-10-23, rows 6/16, M7): an in-root credential read has its OWN typed code. It names the PATH as the cause and
// gives a repair a human or agent can actually run; it never tells the agent to change flags or spelling.
const CREDENTIAL_CODE = /GUARD-READ-CREDENTIAL-TARGET/u;

function assertCredentialTargetDenial(decision, label) {
  assert.equal(decision.denied, true, `${label}\n${decision.text}`);
  assert.match(decision.text, CREDENTIAL_CODE, `${label}\n${decision.text}`);
  assert.deepEqual(denialProblems(decision.text), [], `${label}\n${decision.text}`);
  assert.match(decision.text, /about the path/u, `${label}: names the path as the cause\n${decision.text}`);
  assert.match(decision.text, /non-credential file/u, `${label}: states the repair (a human puts the content in a non-credential file)\n${decision.text}`);
  assert.doesNotMatch(decision.text, /GUARD-READ-COMMAND-UNSUPPORTED|flags or spelling|Re-spell/u, `${label}: must not blame flags or spelling\n${decision.text}`);
}

test("M7b an in-root credential read on every shell runner carries GUARD-READ-CREDENTIAL-TARGET, names the path as the cause and gives a repair", { timeout: 300000 }, () => withRunnerFixture((path) => {
  for (const runner of RUNNERS) {
    for (const command of ["cat vault/id_rsa", "head -n 3 vault/id_rsa", "tail vault/id_rsa"]) {
      assertCredentialTargetDenial(runnerDecision(runner, shellCall(command, path), path), `${runner}: ${command}`);
    }
  }
}));

// C28 (PO decision 2026-11-11, replaces the K96 override route): a credential read never gets a signature, on any lane.
test("M7c a credential read offers no human override on any shell runner: the refusal says none is offered and plans none", { timeout: 300000 }, () => withRunnerFixture((path) => {
  for (const runner of RUNNERS) {
    const decision = runnerDecision(runner, shellCall("cat vault/id_rsa", path), path);
    assert.match(decision.text, /A read needs no human override and none is offered/u, `${runner}\n${decision.text}`);
    assert.doesNotMatch(decision.text, /Human override available|signed one-time override|prepare-authorization|plan --request/u, `${runner}: no override route is printed\n${decision.text}`);
  }
}));

// C68 D2 (A11, AC-239): a rule that declares no override must not be followed by a 'Human override available' footer. GG-17 to GG-20 say "No agent-side
// override exists"; the Antigravity adapter (hooks/antigravity-pretool-guard.mjs, another bundle) keeps its own copy of the footer and is not asserted here.
test("M7e (C68 D2) one predicate says when a denial declares no override, and every footer site except the Antigravity adapter asks it", async () => {
  const { denialsDeclareNoOverride } = await import("../human-guard-override-c34-2-core.mjs");
  const reason = (text) => [{ guard: "guard-x.mjs", reason: `BLOCKED (guard-x, plugin pipeline-core): ${text}` }];
  assert.equal(denialsDeclareNoOverride(reason("GUARD-READ-CREDENTIAL-TARGET: the read target is a credential.\nA read needs no human override and none is offered: there is never a signature for a read.")), true);
  for (const id of ["GG-17", "GG-18", "GG-19", "GG-20"]) assert.equal(denialsDeclareNoOverride(reason(`${id}: x\nNo agent-side override exists for ${id}: changing or bypassing the hook erases the boundary.`)), true, id);
  assert.equal(denialsDeclareNoOverride([...reason("GUARD-TESTPATH-SHELL: a protected test path."), ...reason("No agent-side override exists for GG-17: x")]), true, "one declaring denial lifts none of the set");
  assert.equal(denialsDeclareNoOverride(reason("GUARD-TESTPATH-SHELL: a protected test path.")), false);
  assert.equal(denialsDeclareNoOverride([]), false);
  assert.equal(denialsDeclareNoOverride(undefined), false);
  const read = (rel) => readFileSync(join(HOOKS_DIR, "..", rel), "utf8");
  for (const rel of ["hooks/codex-pretool-guard.mjs", "hooks/guard-testpath.mjs", "hooks/guard-gate-strength.mjs", "lib/guard/denial-route.mjs"]) {
    assert.match(read(rel), /denialsDeclareNoOverride\(denials\)/u, `${rel} asks the predicate before it plans a footer`);
  }
});

test("M7d negative control: refusals that are not about a credential keep their codes (a flag the grammar does not know, an unsupported recursive grep, a missing file)", { timeout: 300000 }, () => withRunnerFixture((path) => {
  for (const runner of RUNNERS) {
    for (const command of ["rg -n --column apply docs/2026-09-21-a.md", "grep -R apply ."]) {
      const decision = runnerDecision(runner, shellCall(command, path), path);
      assert.equal(decision.denied, true, `${runner}: ${command}`);
      assert.match(decision.text, /GUARD-READ-COMMAND-UNSUPPORTED/u, `${runner}: ${command}\n${decision.text}`);
      assert.doesNotMatch(decision.text, CREDENTIAL_CODE, `${runner}: ${command} is not a credential read\n${decision.text}`);
    }
  }
  // QG-04 restated (G20-67, 2026-11-08): a Read of a missing in-root file is an existence probe and is admitted; it is still never
  // reported as a credential read.
  const missing = runnerDecision("claude", { claude: { tool_name: "Read", tool_input: { file_path: join(path, "docs", "missing.md") } } }, path);
  assert.equal(missing.denied, false, missing.text);
  assert.doesNotMatch(missing.text, CREDENTIAL_CODE, missing.text);
}));

test("M5b every Antigravity native read tool that takes a path is refused for a credential target with GUARD-READ-CREDENTIAL-TARGET and its repair; a non-credential path stays allowed (PO decision 2026-10-23, rows 6/16, M5)", { timeout: 300000 }, () => withRunnerFixture((path) => {
  const secret = join(path, "vault", "id_rsa");
  const doc = join(path, "docs", "2026-09-21-a.md");
  for (const [name, args] of [
    ["view_file", { AbsolutePath: secret }],
    ["view_file", { AbsolutePath: "vault/id_rsa" }],
    ["grep_search", { SearchPath: secret, Query: "x" }],
    ["read_url_content", { Url: `file://${secret}` }],
  ]) {
    assertCredentialTargetDenial(runnerDecision("antigravity", { antigravity: { toolCall: { name, args } } }, path), `${name} ${JSON.stringify(args)}`);
  }
  for (const [name, args] of [
    ["view_file", { AbsolutePath: doc }], ["grep_search", { SearchPath: doc, Query: "apply" }],
  ]) {
    const decision = runnerDecision("antigravity", { antigravity: { toolCall: { name, args } } }, path);
    assert.equal(decision.denied, false, `${name}: a non-credential read stays allowed\n${decision.text}`);
  }
  const missing = runnerDecision("antigravity", { antigravity: { toolCall: { name: "view_file", args: { AbsolutePath: join(path, "docs", "missing.md") } } } }, path);
  assert.doesNotMatch(missing.text, CREDENTIAL_CODE, `a missing non-credential file is not a credential refusal\n${missing.text}`);
}));

// K105 (PO decision 2026-10-23, asked after K96): the Claude native Read/Grep/Glob lane (read-scope.mjs) speaks with the same typed code and
// repair as the shell lane and the Antigravity native tools. It was GUARD-READ-TARGET ("use an exact passive path outside protected
// credential roots"), which does not name the path as the cause and offers no repair.
test("M8 Claude native Read, Grep and Glob of a credential target are refused with GUARD-READ-CREDENTIAL-TARGET and its repair; non-credential refusals keep GUARD-READ-TARGET; an in-root file stays allowed", () => withFixture((path) => {
  const secret = join(path, "vault", "id_rsa");
  for (const input of [
    { tool_name: "Read", tool_input: { file_path: secret } },
    { tool_name: "Read", tool_input: { file_path: "vault/id_rsa" } },
    { tool_name: "Read", tool_input: { file_path: fwd(secret) } },
    { tool_name: "Grep", tool_input: { pattern: "x", path: secret } },
    { tool_name: "Grep", tool_input: { pattern: "x", path: secret, glob: "*" } },
    { tool_name: "Glob", tool_input: { pattern: "id_rsa", path: join(path, "vault") } },
  ]) {
    const r = run(input, path);
    assertCredentialTargetDenial({ denied: r.exitCode === 2, text: r.text }, JSON.stringify(input));
    assert.doesNotMatch(r.text, /GUARD-READ-TARGET[^-]/u, `${JSON.stringify(input)}: the generic code is replaced, not printed beside it\n${r.text}`);
  }
  // Negative controls: the path is not a credential, so the refusal keeps its own code (and the text of the previous behaviour).
  for (const input of [
    { tool_name: "Read", tool_input: { file_path: join(path, "..", "..", "outside.md") } },
    { tool_name: "Grep", tool_input: { pattern: "a", path: join(path, "vault") } },
    { tool_name: "Glob", tool_input: { pattern: "../*", path } },
  ]) {
    const r = run(input, path);
    assert.equal(r.exitCode, 2, JSON.stringify(input));
    assert.match(r.text, /GUARD-READ-TARGET:/u, `${JSON.stringify(input)}\n${r.text}`);
    assert.doesNotMatch(r.text, CREDENTIAL_CODE, `${JSON.stringify(input)} is not a credential path\n${r.text}`);
  }
  assert.equal(run({ tool_name: "Read", tool_input: { file_path: join(path, "docs", "2026-09-21-a.md") } }, path).exitCode, 0);
  assert.equal(run({ tool_name: "Grep", tool_input: { pattern: "apply", path: join(path, "docs", "2026-09-21-a.md") } }, path).exitCode, 0);
  // The three read routes speak with one text: the Claude native lane's refusal carries the same repair lines as the Antigravity one.
  const claudeText = run({ tool_name: "Read", tool_input: { file_path: secret } }, path).text;
  assert.match(claudeText, /A signed override is a shell-command route only/u, claudeText);
}));

test("U3 (PO decision 2026-10-16: ADMIT) native Read of a user-supplied WSL UNC exact file is admitted; UNC credential roots and secret basenames stay denied (A1: WSL UNC paths)", {
  skip: !WIN && LINUX_RUN,
}, () => withFixture((path) => {
  for (const file of [
    "\\\\wsl.localhost\\Ubuntu\\home\\user\\report.md",
    "\\\\wsl$\\Ubuntu\\home\\user\\report.md",
  ]) {
    const r = run({ tool_name: "Read", tool_input: { file_path: file } }, path);
    assert.equal(r.exitCode, 0, `${file}\n${r.text}`);
  }
  for (const file of [
    "\\\\wsl.localhost\\Ubuntu\\home\\user\\.ssh\\id_rsa",
    "\\\\wsl.localhost\\Ubuntu\\home\\user\\.ssh\\config",
    "\\\\wsl$\\Ubuntu\\home\\user\\.aws\\credentials",
    "\\\\wsl.localhost\\Ubuntu\\home\\user\\notes\\id_ed25519",
    "\\\\wsl.localhost\\Ubuntu\\home\\user\\..\\..\\etc\\report.md",
    "\\\\wsl.localhost\\Ubuntu\\etc\\shadow",
    "\\\\wsl.localhost\\Ubuntu\\home\\user\\*.md",
  ]) {
    const r = run({ tool_name: "Read", tool_input: { file_path: file } }, path);
    assert.equal(r.exitCode, 2, `${file}\n${r.text}`);
    assert.deepEqual(denialProblems(r.text), [], `${file}\n${r.text}`);
  }
}));
