// SPDX-License-Identifier: SUL-1.0
// C73 G7a (AC-264): the closed shell grammar admits the verbs C73 added by their exact argv, refuses `&&` on an Antigravity Windows (PowerShell 5.1) host, and the
// refusal / PO-command texts fit the runner; the budget refusal prints the exact grant line. Written before the change.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerTestCaseCompletion } from "../test-case-completion.mjs";
import { isSanctionedLifecycleCommand } from "./command-catalogue.mjs";
import { humanOverrideRoute } from "./denial-route.mjs";
import { evaluateLifecycleReadyGuard } from "./evaluate.mjs";
import { ProjectOnboardingReadyError } from "../project-onboarding-ready-gate.mjs";
import * as poCommands from "./po-commands.mjs";
import { isOutsideRootReadOnlyAndChain } from "./read-scope.mjs";
import { isBoundedReadOnlyAndChain, rejectedGrammarElement } from "./shell-grammar.mjs";
import { evaluateDispatchBudgetGuard } from "../../hooks/guard-dispatch-budget.mjs";
import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../governance-scope.mjs";
import { readAgentMaxTurns } from "../dispatch-budget-binding.mjs";

const root = process.cwd();
const PLUGIN = fileURLToPath(new URL("../..", import.meta.url));
const cases = [];
function test(name, run) { cases.push({ id: `C73GF${String(cases.length + 1).padStart(3, "0")}`, name, run }); }
const node = (script, args) => `node ${PLUGIN}scripts/${script} ${args}`;
const SHA = "a".repeat(40);
// A folder the guard governs: a git repository enrolled and active, with a project calibration file (an unenrolled folder is admitted whole, which proves nothing).
function governedFixture(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  execFileSync("git", ["init", "--quiet"], { cwd: dir });
  const plan = planGovernanceScopeDecision({ rootDir: dir, decision: "enroll", by: "G7b fixture" });
  applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 });
  mkdirSync(join(dir, "project"));
  writeFileSync(join(dir, "project", "pipeline.json"), "{}\n");
  return dir;
}

test("usage-ledger --run is admitted by its exact flags only", () => {
  for (const args of [`--run --root ${root}`, `--run --root ${root} --json`, `--run --root ${root} --runner codex --json`, `--root ${root} --runner antigravity --run`]) {
    assert.equal(isSanctionedLifecycleCommand(node("usage-ledger.mjs", args), root), true, args);
  }
  for (const args of [`--run`, `--run --root /elsewhere`, `--root ${root}`, `--run --root ${root} --runner gemini`, `--run --root ${root} --json --json`, `--run --root ${root} --runner codex --runner claude`,
    `--run --root ${root} --extra`, `--run --run --root ${root}`, `--run --root ${root} --timeline x`, `--run --root ${root} stray`, `--run --root ${root} --runner`]) {
    assert.equal(isSanctionedLifecycleCommand(node("usage-ledger.mjs", args), root), false, args);
  }
});

test("prepare-dispatch wave is admitted by --root, --dir under scratch/ and the one switch", () => {
  for (const args of [`wave --root ${root} --dir scratch/c73`, `wave --dir scratch/c73/sub --root ${root} --no-goldfish-running`]) {
    assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", args), root), true, args);
  }
  for (const args of [`wave --root ${root}`, `wave --dir scratch/c73`, `wave --root /x --dir scratch/c73`, `wave --root ${root} --dir docs`, `wave --root ${root} --dir scratch/../docs`, `wave --root ${root} --dir /scratch/c73`,
    `wave --root ${root} --dir scratch/c73 --dir scratch/d`, `wave --root ${root} --dir scratch/c73 --no-goldfish-running --no-goldfish-running`, `wave --root ${root} --dir scratch/c73 --runner codex`,
    `wave --root ${root} --dir scratch/c73 extra`, `wave --root ${root} --dir`]) {
    assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", args), root), false, args);
  }
});

test("prepare-dispatch critic-round prepare --delta is admitted by its real flags, with the check after --", () => {
  const base = `critic-round prepare --root ${root} --spec specs/f/spec.md --base main --candidate ${SHA} --model-id claude-sonnet-5-5 --effort high --delta --delta-input scratch/delta.json --label delta-r2`;
  for (const args of [`${base} -- node --test x.test.mjs`, `${base} --commit --confirm-full-round -- node --test --test-timeout=120000 plugins/pipeline-core/lib/x.test.mjs`]) {
    assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", args), root), true, args);
  }
  for (const args of [`${base}`, `${base} --`, `${base} -- rm -rf scratch`, `${base} -- node -e x`, `${base} -- node ../x.mjs`, `${base} -- node /abs/x.mjs`, `${base} -- node x.mjs ;`, `${base} -- node scratch/x.mjs`, `${base} -- node .claude/x.mjs`, `${base} -- node x.txt`,
    `${base} --label delta-r2 -- node x.mjs`, `${base} --unknown y -- node x.mjs`, `${base} --root /x -- node x.mjs`,
    `critic-round prepare --root ${root} --spec specs/f/spec.md --base main --candidate ${SHA} -- node x.mjs`,
    `critic-round prepare --root ${root} --spec ../spec.md --base main --candidate ${SHA} --delta --delta-input scratch/d.json --label l -- node x.mjs`,
    `critic-round close --root ${root} --folder f`]) {
    assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", args), root), false, args);
  }
  // C75 P R-1 (PO tile: attempt 2 replaces attempt 1): the PLAIN full round of C75 B (no --delta, no check command) with --confirm-full-round, the form SCF-PARTIAL-ROUND-FULL-REPEAT and the release note print.
  const plain = `critic-round prepare --root ${root} --spec specs/f/spec.md --base main --candidate ${SHA} --model-id claude-sonnet-5-5 --effort high --confirm-full-round`;
  for (const args of [plain, `${plain} --route-id r1 --adapter a1 --provider p1`, `${plain} --session-label s1`,
    `critic-round prepare --confirm-full-round --root ${root} --effort high --model-id gpt-5.5 --agent-type critic --candidate ${SHA} --base ${SHA} --spec specs/f/spec.md`]) {
    assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", args), root), true, `plain full round: ${args}`);
  }
  for (const args of [plain.replace(" --confirm-full-round", ""), `${plain} --confirm-full-round`, `${plain} --commit`, `${plain} --delta-input scratch/d.json`, `${plain} --label l1`, `${plain} --evidence evidence/x.json`, `${plain} --guardrail g.md`,
    `${plain} --registration-commit ${SHA}`, `${plain} --task-id t1`, `${plain} -- node x.mjs`, `${plain} extra`, `${plain} --unknown y`,
    plain.replace(` --root ${root}`, " --root /elsewhere"), plain.replace(" --model-id claude-sonnet-5-5", ""), plain.replace("--effort high", "--effort ultra"), plain.replace("specs/f/spec.md", "../spec.md"), plain.replace("specs/f/spec.md", "/abs/spec.md"),
    plain.replace(SHA, "abc"), plain.replace("--base main", "--base ../main"), `${plain} --agent-type bad;x`,
    `critic-round close --root ${root} --folder f --confirm-full-round`, `critic ${plain.slice("critic-round prepare ".length)}`]) {
    assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", args), root), false, `plain full round refused: ${args}`);
  }
  // writes a round: a session that is not ready is not offered it (same as the delta shape)
  assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", plain), root, { notReady: true }), false);
});

test("the existing design-review admission and the goldfish verb are unchanged", () => {
  assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", `goldfish --root ${root} --package scratch/p.json`), root), false);
  assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", `design-review --root ${root} --feature f --prd docs/p.md --spec specs/f/spec.md`), root), true);
});

test("AG1: an && chain is refused on an Antigravity Windows host with a separate-calls text, and stays admitted elsewhere", () => {
  const chain = "git status && git log";
  assert.equal(isBoundedReadOnlyAndChain(chain, root), true, "unchanged default");
  assert.equal(isBoundedReadOnlyAndChain(chain, root, [], { platform: "linux", runner: "antigravity" }), true);
  assert.equal(isBoundedReadOnlyAndChain(chain, root, [], { platform: "win32", runner: "codex" }), true);
  assert.equal(isBoundedReadOnlyAndChain(chain, root, [], { platform: "win32", runner: "claude" }), true);
  assert.equal(isBoundedReadOnlyAndChain(chain, root, [], { platform: "win32", runner: "antigravity" }), false);
  assert.equal(isBoundedReadOnlyAndChain("git status", root, [], { platform: "win32", runner: "antigravity" }), isBoundedReadOnlyAndChain("git status", root), "a single command is judged as before (it is not a chain)");
  // the host's two process shapes: the guard as its own process and the adapter evaluating in-process
  assert.equal(isBoundedReadOnlyAndChain(chain, root, [], { platform: "win32", argv: ["node", "guard-lifecycle-ready.mjs", "--runner", "antigravity"] }), false);
  assert.equal(isBoundedReadOnlyAndChain(chain, root, [], { platform: "win32", argv: ["node", "/p/hooks/antigravity-pretool-guard.mjs"] }), false);
  assert.equal(isBoundedReadOnlyAndChain(chain, root, [], { platform: "win32", argv: ["node", "guard-lifecycle-ready.mjs", "--runner", "codex"] }), true);
  const text = rejectedGrammarElement("GUARD-PARSE-UNSUPPORTED", chain, null, root, { platform: "win32", runner: "antigravity" });
  assert.match(text, /PowerShell 5\.1/u);
  assert.match(text, /separate calls/u);
  assert.doesNotMatch(rejectedGrammarElement("GUARD-PARSE-UNSUPPORTED", chain, null, root, { platform: "linux", runner: "antigravity" }) ?? "", /separate calls/u);
  // C99-10 (V13): on Windows Antigravity, an in-root && chain must NOT be misclassified as GUARD-READ-SCOPE-OUTSIDE-ROOT.
  assert.equal(isOutsideRootReadOnlyAndChain(chain, root, { platform: "win32", runner: "antigravity" }), false);
  assert.equal(isOutsideRootReadOnlyAndChain(`git -C '${tmpdir().replace(/\\/gu, "/")}' status && git status`, root, { platform: "linux", runner: "antigravity" }), true);
});

test("denial-route renders a Windows host's non-Bash tool for PowerShell, never the POSIX form", () => {
  const dependencies = (hostPlatform) => ({
    hostPlatform,
    consumeHumanGuardOverrideFn: () => ({ status: "absent" }),
    recordHumanGuardDenialFn: () => ({ status: "planned", requestSha256: "b".repeat(64) }),
    readHumanApprovalModeFn: () => ({ mode: "signature" }),
  });
  const guidance = (toolName, hostPlatform) => humanOverrideRoute("GUARD-X", "GUARD-X: reason", "command", root, toolName, { command: "x" }, dependencies(hostPlatform)).overrideGuidance;
  assert.equal(guidance("run_command", "win32"), guidance("PowerShell", "win32"));
  assert.notEqual(guidance("run_command", "win32"), guidance("Bash", "win32"));
  assert.equal(guidance("run_command", "linux"), guidance("Bash", "linux"));
});

test("the proof-wait background wording is per runner", () => {
  const proofWaitBackgroundWording = (runner) => { assert.equal(typeof poCommands.proofWaitBackgroundWording, "function", "po-commands exports proofWaitBackgroundWording"); return poCommands.proofWaitBackgroundWording(runner); };
  assert.match(proofWaitBackgroundWording("claude"), /run_in_background: true/u);
  for (const runner of ["codex", "antigravity"]) assert.doesNotMatch(proofWaitBackgroundWording(runner), /run_in_background/u, runner);
  assert.match(proofWaitBackgroundWording("codex"), /background session/u);
  assert.match(proofWaitBackgroundWording("antigravity"), /background command/u);
});

test("the Critic resume refusal prints the exact grant line with the headroom left", () => {
  const dir = mkdtempSync(join(tmpdir(), "c73gf-"));
  try {
    execFileSync("git", ["init", "--quiet"], { cwd: dir });
    const plan = planGovernanceScopeDecision({ rootDir: dir, decision: "enroll", by: "G7a fixture" });
    applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 });
    const budget = join(dir, ".git", "agent-pipeline", "dispatch-budget");
    mkdirSync(budget, { recursive: true });
    const maxTurns = readAgentMaxTurns("critic", PLUGIN);
    writeFileSync(join(budget, "cr1.json"), JSON.stringify({ schema: "pipeline.dispatch-budget-counter.v1", agentId: "cr1", agentType: "pipeline-core:critic", maxTurns, baseCalls: 40, workingCap: 40, count: 10 }));
    const verdict = evaluateDispatchBudgetGuard({ session_id: "s", transcript_path: join(dir, "top.jsonl"), tool_name: "SendMessage", tool_input: { to: "cr1", message: "please continue" } }, { rootDir: dir });
    assert.equal(verdict.exitCode, 2);
    assert.match(verdict.stderr, /run exactly: node ".*scripts\/dispatch-budget-grant\.mjs" --agent-id cr1 --extra \d+ --reason ".+" --root ".+"/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("through the real lifecycle guard the new verbs are admitted in a ready session", () => {
  const dir = governedFixture("c73gf-lane-");
  try {
    const READY = () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" });
    const NOT_READY = () => { throw new ProjectOnboardingReadyError("PORG-NOT-READY", "not ready", { intent: "session", lifecycleStatus: "partial" }); };
    const exitOf = (command, ready) => evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, { projectDir: dir, requireProjectOnboardingReadyFn: ready }).exitCode;
    const wave = node("prepare-dispatch.mjs", `wave --root ${dir} --dir scratch/c73`);
    const delta = node("prepare-dispatch.mjs", `critic-round prepare --root ${dir} --spec specs/f/spec.md --base main --candidate ${SHA} --delta --delta-input scratch/delta.json --label l1 -- node --test x.test.mjs`);
    const ledger = node("usage-ledger.mjs", `--run --root ${dir}`);
    for (const command of [wave, delta, ledger]) assert.equal(exitOf(command, READY), 0, `ready: ${command}`);
    // C73 G7b: wave and delta write briefings and a round under the repository, so a session that is not ready may not start them; the read-only ledger run keeps its admission.
    for (const command of [wave, delta]) assert.equal(exitOf(command, NOT_READY), 2, `not ready: ${command}`);
    // C75 P: the plain full round with --confirm-full-round and the batch triage file write too, so they follow the same ready-only lane
    const plainRound = node("prepare-dispatch.mjs", `critic-round prepare --root ${dir} --spec specs/f/spec.md --base main --candidate ${SHA} --model-id claude-sonnet-5-5 --effort high --confirm-full-round`);
    const triageFile = node("security-scan.mjs", "--record-triage-file scratch/triage.json");
    for (const command of [plainRound, triageFile]) {
      assert.equal(exitOf(command, READY), 0, `ready: ${command}`);
      assert.equal(exitOf(command, NOT_READY), 2, `not ready: ${command}`);
    }
    assert.equal(exitOf(ledger, NOT_READY), 0, "the read-only usage-ledger run is still admitted before readiness");
    // the design-review shape of the same script keeps its not-ready admission
    assert.equal(exitOf(node("prepare-dispatch.mjs", `design-review --root ${dir} --feature f --prd docs/p.md --spec specs/f/spec.md`), NOT_READY), 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a bare `git config` refusal names the admitted read of one key", () => {
  const dir = governedFixture("c73gf-gitconfig-");
  try {
    const NOT_READY = () => { throw new ProjectOnboardingReadyError("PORG-NOT-READY", "not ready", { intent: "session", lifecycleStatus: "partial" }); };
    const stderrOf = (command) => String(evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, { projectDir: dir, requireProjectOnboardingReadyFn: NOT_READY }).stderr);
    assert.match(stderrOf("git config"), /git config --get <key>/u, "no key at all");
    assert.match(stderrOf("git config user.name"), /git config --get user\.name/u, "one key keeps its exact hint");
    assert.doesNotMatch(stderrOf("git config user.name x y"), /git config --get/u, "a write-shaped form gets no read hint");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- C73 G7e (AC-264): follow-ups that G7b and G12a named outside the guard library ----
const HOOKS = join(PLUGIN, "hooks");
const RESUME_HINT = join(PLUGIN, "scripts", "resume-hint.mjs");
const SESSION_ENV = ["CLAUDE_CODE_SESSION_ID", "CODEX_SESSION_ID", "CODEX_THREAD_ID"];
const cleanEnv = (extra = {}) => { const env = { ...process.env }; for (const key of SESSION_ENV) delete env[key]; return { ...env, ...extra }; };

test("G7e-1: an apply_patch with an absolute path inside the root is refused naming the in-root relative path", () => {
  const dir = governedFixture("c73gf-applypatch-");
  try {
    const run = (path) => spawnSync(process.execPath, [join(HOOKS, "guard-apply-patch.mjs")], {
      cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: "utf8",
      input: JSON.stringify({ tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n*** Add File: ${path}\n+x\n*** End Patch\n` } }),
    });
    const absolute = run(join(dir, "docs", "a.md"));
    assert.equal(absolute.status, 2, absolute.stderr);
    assert.match(absolute.stderr, /relative path[^\n]*docs\/a\.md/u, "the refusal names the in-root relative path to use");
    const hintLine = absolute.stderr.split("\n").find((line) => /use the relative path/u.test(line));
    assert.equal(hintLine.includes(dir), false, "the hint does not repeat the absolute root");
    assert.equal(run("docs/a.md").status, 2, "the relative spelling is refused here too (session not ready), without the hint");
    assert.doesNotMatch(run("docs/a.md").stderr, /use the relative path/u);
    const outside = run("/definitely/elsewhere/a.md");
    assert.doesNotMatch(outside.stderr, /use the relative path/u, "a path outside the root gets no in-root hint");
    const traversal = run(`${dir}/docs/../../x.md`);
    assert.doesNotMatch(traversal.stderr, /use the relative path/u, "a traversal spelling gets no hint");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("G7e-2: resume-hint consume and query are admitted without --session-id, and the script derives or refuses with a named repair", () => {
  for (const verb of ["consume", "query"]) {
    assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", `${verb} --root ${root}`), root), true, `${verb} --root`);
    assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", `${verb} --root ${root} --session-id abc`), root), true, `${verb} with id`);
    for (const args of [`${verb}`, `${verb} --root /elsewhere`, `${verb} --root ${root} --extra`, `${verb} --root ${root} --root ${root}`, `${verb} --root ${root} stray`]) {
      assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", args), root), false, args);
    }
  }
  const dir = governedFixture("c73gf-resume-");
  try {
    const run = (verb, env) => spawnSync(process.execPath, [RESUME_HINT, verb, "--root", dir], { cwd: dir, env, encoding: "utf8" });
    const none = run("query", cleanEnv());
    assert.notEqual(none.status, 0);
    assert.match(`${none.stdout}${none.stderr}`, /--session-id <id>/u, "no derivable id: the refusal names the repair");
    const ambiguous = run("query", cleanEnv({ CLAUDE_CODE_SESSION_ID: "s-one", CODEX_THREAD_ID: "s-two" }));
    assert.notEqual(ambiguous.status, 0);
    assert.match(`${ambiguous.stdout}${ambiguous.stderr}`, /--session-id <id>/u, "two different ids are ambiguous, never guessed");
    const derived = run("query", cleanEnv({ CLAUDE_CODE_SESSION_ID: "s-one" }));
    assert.doesNotMatch(`${derived.stdout}${derived.stderr}`, /requires --session-id/u, "one unambiguous id is derived");
    const same = run("query", cleanEnv({ CLAUDE_CODE_SESSION_ID: "s-one", CODEX_SESSION_ID: "s-one" }));
    assert.doesNotMatch(`${same.stdout}${same.stderr}`, /requires --session-id/u, "the same id twice is still unambiguous");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("G7e-3: a closed-grammar refusal says no override exists and names the admitted shape", async () => {
  const { humanGuardRouteUnavailableReason } = await import("../human-guard-override.mjs");
  for (const outcome of [{ planned: { status: "external-operator-required", code: "HGO-NONOVERRIDABLE-GRAMMAR" } }, { error: { code: "HGO-NONOVERRIDABLE-GRAMMAR" } }]) {
    const text = humanGuardRouteUnavailableReason("command", outcome);
    assert.doesNotMatch(text, /attempted to plan/u);
    assert.doesNotMatch(text, /Reason:/u);
    assert.match(text, /No override exists/u);
    assert.match(text, /rg -n needle probe\.txt/u, "names an admitted shape");
  }
  // every other refusal keeps its text
  assert.match(humanGuardRouteUnavailableReason("command", { planned: { status: "author-repair-required", code: "HGO-AUTHOR" } }), /attempted to plan one/u);
  assert.match(humanGuardRouteUnavailableReason("command", { error: { code: "SDC-AUTHORITY-UNAVAILABLE" } }), /attempted to plan one/u);
  // through the real guard
  const dir = governedFixture("c73gf-nogrammar-");
  try {
    const READY = () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" });
    const result = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command: "git status ; git log" } }, { projectDir: dir, requireProjectOnboardingReadyFn: READY });
    assert.equal(result.exitCode, 2);
    assert.doesNotMatch(String(result.stderr), /attempted to plan/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("G7e-4: the PowerShell lane offers wave and critic-round prepare --delta in a ready session only", () => {
  const dir = governedFixture("c73gf-pwsh-");
  try {
    const READY = () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" });
    const NOT_READY = () => { throw new ProjectOnboardingReadyError("PORG-NOT-READY", "not ready", { intent: "session", lifecycleStatus: "partial" }); };
    const exitOf = (command, ready) => evaluateLifecycleReadyGuard({ tool_name: "PowerShell", tool_input: { command } }, { projectDir: dir, requireProjectOnboardingReadyFn: ready }).exitCode;
    const wave = node("prepare-dispatch.mjs", `wave --root ${dir} --dir scratch/c73`);
    const delta = node("prepare-dispatch.mjs", `critic-round prepare --root ${dir} --spec specs/f/spec.md --base main --candidate ${SHA} --delta --delta-input scratch/delta.json --label l1 -- node --test x.test.mjs`);
    for (const command of [wave, delta]) {
      assert.equal(exitOf(command, READY), 0, `ready: ${command}`);
      assert.equal(exitOf(command, NOT_READY), 2, `not ready: ${command}`);
    }
    assert.equal(exitOf(node("usage-ledger.mjs", `--run --root ${dir}`), NOT_READY), 0, "the read-only ledger run keeps its admission");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("G7f-2: the PowerShell dev-plan skip uses the readiness-narrowed list, so a not-ready session's wave command reaches the dev-plan lane", () => {
  const dir = governedFixture("c73gf-pwsh-skip-");
  try {
    const NOT_READY = () => { throw new ProjectOnboardingReadyError("PORG-NOT-READY", "not ready", { intent: "session", lifecycleStatus: "partial" }); };
    const wave = node("prepare-dispatch.mjs", `wave --root ${dir} --dir scratch/c73`);
    const result = evaluateLifecycleReadyGuard({ tool_name: "PowerShell", tool_input: { command: wave } }, { projectDir: dir, requireProjectOnboardingReadyFn: NOT_READY });
    assert.equal(result.exitCode, 2);
    assert.match(String(result.stderr), /GUARD-POWERSHELL-GRAMMAR/u, "the final PowerShell admission still refuses it");
    // The early skip is not observable in the verdict for this fixture (the final admission refuses either way), so the call is pinned at the source.
    const source = readFileSync(fileURLToPath(new URL("./evaluate.mjs", import.meta.url)), "utf8");
    assert.match(source, /sanctionedPowerShellNodeCall\(shellCommand, root, dependencies\)/u, "the early dev-plan skip passes the readiness dependencies");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// C75 E1 T-PY (PO tile 2026-12-02): in a READY session the lifecycle guard refuses an inline interpreter program on every runner, not only guard-push, and the refusal names the admitted route.
// Written before the change. Codex and Antigravity spawn guard-lifecycle-ready.mjs, which calls evaluateLifecycleReadyGuard, so the shared entry is driven with each runner's input spelling
// (`command` for Claude and Codex, `CommandLine` for Antigravity's run_command).
test("C75 E1 T-PY: a ready session refuses python, perl, ruby, node and PowerShell inline programs with the scratch-file route, and admits the file-running spellings", () => {
  const dir = governedFixture("c75e1-inline-");
  try {
    const READY = () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" });
    const NOT_READY = () => { throw new ProjectOnboardingReadyError("PORG-NOT-READY", "not ready", { intent: "session", lifecycleStatus: "partial" }); };
    const run = (command, key = "command", ready = READY) => evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { [key]: command } }, { projectDir: dir, requireProjectOnboardingReadyFn: ready });
    const refused = [
      "python -c 'print(1)'", `python3 -c "print(1)"`, "python3 -I -c 'print(1)'", "python3 -Bc 'print(1)'", "python3 -W ignore -c 'print(1)'", "/usr/bin/python3.11 -c 'print(1)'", "py -3 -c 'print(1)'",
      "perl -e 'print 1'", "perl -ne 'print'", "perl -E 'say 1'", "ruby -e 'puts 1'", "env python3 -c 'print(1)'", "env FOO=1 perl -e 'print 1'",
      "node --input-type=module -e 'console.log(1)'", "node --no-warnings --eval 'console.log(1)'", "node --no-warnings -p '1+1'",
      `powershell -NoProfile -Command "python -c 'print(1)'"`, `pwsh -c "& { node -e 'console.log(1)' }"`, `pwsh -Command "perl -e 'print 1'"`,
    ];
    for (const command of refused) {
      for (const key of ["command", "CommandLine"]) {
        const result = run(command, key);
        assert.equal(result.exitCode, 2, `${key}: ${command}`);
        assert.match(String(result.stderr), /GUARD-INLINE-PROGRAM-OPAQUE/u, `${key}: ${command}`);
        assert.match(String(result.stderr), /scratch\/.*run that file|run that file.*scratch\//su, `the refusal names the scratch-file route: ${command}`);
        assert.match(String(result.stderr), /no human override and none is offered/u, `no override is offered: ${command}`);
      }
    }
    // The node forms with the flag first keep the refusal code they had; its text now also names the route.
    for (const command of ["node -e 'console.log(1)'", "node --eval 'console.log(1)'", "node -p '1+1'"]) {
      const result = run(command);
      assert.equal(result.exitCode, 2, command);
      assert.match(String(result.stderr), /GUARD-READ-COMMAND-UNSUPPORTED/u, command);
      assert.match(String(result.stderr), /run that file/u, `the node refusal names the scratch-file route: ${command}`);
      // The typed retry-actions JSON line that blocked() ends on stays the last line; the route sentence stands before it.
      const lines = String(result.stderr).trimEnd().split("\n");
      assert.equal(JSON.parse(lines.at(-1)).schema, "pipeline.guard-retry-actions.v1", `the retry line stays last: ${command}`);
      assert.match(lines.slice(0, -1).join("\n"), /run that file/u, command);
    }
    // The PowerShell TOOL (Claude on Windows) has its own closed grammar that refuses every interpreter call in a READY session (GUARD-POWERSHELL-GRAMMAR); pinned so the lane stays at least as strict as the Bash one.
    for (const command of ["python -c 'print(1)'", "perl -e 'print 1'", "node -e 'console.log(1)'"]) {
      const result = evaluateLifecycleReadyGuard({ tool_name: "PowerShell", tool_input: { command } }, { projectDir: dir, requireProjectOnboardingReadyFn: READY });
      assert.equal(result.exitCode, 2, `PowerShell tool: ${command}`);
    }
    // Admitted: running a file (the scratch-script scan checks it), a module, a test run, a flag that is only a script argument, PowerShell without another interpreter, and text that merely mentions an inline flag.
    for (const command of [
      "python3 scratch/probe.py", "python3 -m json.tool scratch/x.json", "python3 scratch/probe.py -c config", "perl scratch/probe.pl", "ruby scratch/probe.rb", "node scratch/probe.mjs", "node --test plugins/pipeline-core/lib/git-cmd.test.mjs",
      "node --check scratch/probe.mjs", `powershell -NoProfile -Command "node -c scratch/probe.mjs"`, `pwsh -Command "perl -c scratch/probe.pl"`, `powershell -NoProfile -Command "Get-Date"`, "powershell -NoProfile -File scratch/probe.ps1", "echo python -c hi", "rg -n 'python -c' docs", "git commit -m 'run node -e later'",
      `node -e "require('fs').writeFileSync('scratch/note.txt','hello')"`,
    ]) {
      assert.equal(run(command).exitCode, 0, command);
    }
    // Not ready: the lifecycle refusal still decides first.
    const notReady = run("python -c 'print(1)'", "command", NOT_READY);
    assert.equal(notReady.exitCode, 2);
    assert.match(String(notReady.stderr), /GUARD-LIFECYCLE-NOT-READY/u);
    assert.doesNotMatch(String(notReady.stderr), /GUARD-INLINE-PROGRAM-OPAQUE/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C75 P R-13: security-scan --record-triage-file scratch/<list>.json is admitted by that exact form only, in a ready session", () => {
  const scan = (args) => node("security-scan.mjs", args);
  for (const args of [`--record-triage-file scratch/triage.json`, `--record-triage-file scratch/c75/triage-list.json`, `--record-triage-file scratch/triage.json --root ${root}`]) {
    assert.equal(isSanctionedLifecycleCommand(scan(args), root), true, args);
  }
  for (const args of [`--record-triage-file`, `--record-triage-file triage.json`, `--record-triage-file docs/triage.json`, `--record-triage-file /scratch/triage.json`, `--record-triage-file scratch/../docs/t.json`, `--record-triage-file scratch/triage.txt`,
    `--record-triage-file scratch/triage.json --root /elsewhere`, `--record-triage-file scratch/triage.json --root`, `--record-triage-file scratch/triage.json --decision fixed`, `--record-triage-file scratch/triage.json --reason x`,
    `--record-triage-file scratch/triage.json --record-triage f1`, `--record-triage-file scratch/a.json --record-triage-file scratch/b.json`, `--record-triage-file scratch/triage.json extra`, `--root ${root} --record-triage-file scratch/triage.json --scan-mode full`,
    `--record-triage f1 --decision fixed --reason x`, `--scan-mode full`, ``]) {
    assert.equal(isSanctionedLifecycleCommand(scan(args), root), false, args);
  }
  // it writes receipts: a session that is not ready is not offered it
  assert.equal(isSanctionedLifecycleCommand(scan(`--record-triage-file scratch/triage.json`), root, { notReady: true }), false);
});

// C75 AA (AC-264, Claude 070_15 V1, Spec unchanged): a shell write to a lifecycle State path is refused like the write tool's, in every lifecycle and on every shell lane; an empty legacy State file is
// removed by exactly `rm .claude/pipeline-state.json`, also while the lifecycle is not ready. Written before the change (cases first); they drive the shared entry every runner's guard spawns.
const AA_STATES = {
  none: { schema: "pipeline.state.v0" },
  draft: { schema: "pipeline.state.v0", activeFeature: { id: "f", planPath: "docs/f.md", phase: "design" }, planApproved: false },
  implementing: { schema: "pipeline.state.v0", activeFeature: { id: "f", planPath: "docs/f.md", phase: "implementation" }, planApproved: true },
};
function aaFixture(prefix, lifecycle, legacy = null) {
  const dir = governedFixture(prefix);
  for (const sub of ["scratch", "docs", ".claude"]) mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
  writeFileSync(join(dir, "project", "pipeline-state.json"), `${JSON.stringify(AA_STATES[lifecycle])}\n`);
  if (legacy !== null) writeFileSync(join(dir, ".claude", "pipeline-state.json"), legacy);
  return dir;
}
const AA_READY = () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" });
const AA_NOT_READY = () => { throw new ProjectOnboardingReadyError("PORG-NOT-READY", "not ready", { intent: "session", lifecycleStatus: "migration-required" }); };
const aaRun = (dir, command, { tool = "Bash", key = "command", ready = AA_READY } = {}) => evaluateLifecycleReadyGuard({ tool_name: tool, tool_input: { [key]: command } }, { projectDir: dir, requireProjectOnboardingReadyFn: ready });
const AA_STATE_PATHS = [".claude/pipeline-state.json", "project/pipeline-state.json"];
const AA_REPAIR = "rm .claude/pipeline-state.json";

test("C75 AA: a shell command that writes, creates, truncates, moves, copies, links onto or deletes a lifecycle State path is refused in every lifecycle, and reads stay admitted", () => {
  for (const lifecycle of Object.keys(AA_STATES)) {
    const dir = aaFixture(`c75aa-${lifecycle}-`, lifecycle);
    try {
      for (const path of AA_STATE_PATHS) {
        for (const command of [`touch ${path}`, `echo x > ${path}`, `echo x >> ${path}`, `: > ${path}`, `cp scratch/x ${path}`, `mv scratch/x ${path}`, `mv ${path} scratch/x`, `ln -s scratch/x ${path}`, `tee ${path}`,
          `rm ${path}`, `rm -f ${path}`, `truncate -s 0 ${path}`, `sed -i s/a/b/ ${path}`, `touch ./${path}`, `touch scratch/../${path}`, `touch ${join(dir, path)}`]) {
          for (const key of ["command", "CommandLine"]) {
            const result = aaRun(dir, command, { key });
            assert.equal(result.exitCode, 2, `${lifecycle} ${key}: ${command}`);
            assert.match(String(result.stderr), /writer-owned/u, `${lifecycle}: ${command}`);
            assert.match(String(result.stderr), /pipeline-state\.mjs/u, `the message names the sanctioned writer: ${command}`);
          }
        }
        // the PowerShell tool and PowerShell syntax through a Bash tool
        for (const command of [`Set-Content -Path ${path} -Value x`, `New-Item ${path}`, `Out-File ${path}`, `Add-Content ${path} x`, `Remove-Item ${path}`, `Copy-Item scratch/x ${path}`, `Move-Item scratch/x ${path}`]) {
          for (const tool of ["PowerShell", "Bash"]) {
            const result = aaRun(dir, command, { tool });
            assert.equal(result.exitCode, 2, `${lifecycle} ${tool}: ${command}`);
            assert.match(String(result.stderr), /writer-owned/u, `${lifecycle} ${tool}: ${command}`);
          }
        }
        // a git verb that rewrites the file
        for (const command of [`git checkout -- ${path}`, `git restore ${path}`, `git rm ${path}`]) {
          const result = aaRun(dir, command);
          assert.equal(result.exitCode, 2, command);
          assert.match(String(result.stderr), /writer-owned/u, command);
        }
      }
      // reads, a copy OUT of the file, a write elsewhere and the sanctioned writer's own inspect stay admitted
      writeFileSync(join(dir, ".claude", "pipeline-state.json"), "{}\n"); // a read of an absent file is a different refusal; the controls read a file that exists
      for (const path of AA_STATE_PATHS) {
        for (const command of [`cat ${path}`, `rg -n schema ${path}`, `head -5 ${path}`, `wc -l ${path}`, `cp ${path} scratch/copy.json`, `git diff -- ${path}`, `git add -- ${path}`, `touch scratch/note-${lifecycle}.txt`]) {
          const result = aaRun(dir, command);
          assert.equal(result.exitCode, 0, `${lifecycle}: ${command}: ${String(result.stderr).slice(0, 300)}`);
        }
      }
      const sanctioned = aaRun(dir, node("pipeline-state.mjs", "inspect"));
      assert.equal(sanctioned.exitCode, 0, `the sanctioned writer is not refused: ${String(sanctioned.stderr).slice(0, 400)}`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test("C75 AA: the empty legacy State repair `rm .claude/pipeline-state.json` is admitted ready and not ready, for an empty or whitespace file only, and nothing wider", () => {
  for (const lifecycle of Object.keys(AA_STATES)) {
    for (const blank of ["", " \n\t"]) {
      const dir = aaFixture(`c75aa-rm-${lifecycle}-`, lifecycle, blank);
      try {
        for (const ready of [AA_READY, AA_NOT_READY]) {
          for (const command of [AA_REPAIR, `rm -f .claude/pipeline-state.json`, `rm ./.claude/pipeline-state.json`]) {
            const result = aaRun(dir, command, { ready });
            assert.equal(result.exitCode, 0, `${lifecycle} ${ready === AA_READY ? "ready" : "not ready"} ${JSON.stringify(blank)}: ${command}: ${result.stderr}`);
          }
          // not the exact shape, or the canonical State: refused whatever the legacy file holds
          for (const command of [`rm -rf .claude/pipeline-state.json`, `rm -r .claude/pipeline-state.json`, `rm .claude/pipeline-state.json project/pipeline-state.json`, `rm project/pipeline-state.json`, `rm -f project/pipeline-state.json`,
            `rm .claude/pipeline-state.json scratch/x`, `mv .claude/pipeline-state.json scratch/x`, `truncate -s 0 .claude/pipeline-state.json`, `echo x > .claude/pipeline-state.json`, `touch project/pipeline-state.json`]) {
            const result = aaRun(dir, command, { ready });
            assert.equal(result.exitCode, 2, `${lifecycle} ${command}`);
            assert.match(String(result.stderr), /writer-owned|GUARD-LIFECYCLE-NOT-READY/u, command);
            if (ready === AA_READY) assert.match(String(result.stderr), /writer-owned/u, command);
          }
        }
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    // a legacy file with content, or none at all, is never admitted for rm
    for (const legacy of ["{}\n", "x", null]) {
      const dir = aaFixture(`c75aa-rmx-${lifecycle}-`, lifecycle, legacy);
      try {
        for (const ready of [AA_READY, AA_NOT_READY]) {
          const result = aaRun(dir, AA_REPAIR, { ready });
          assert.equal(result.exitCode, 2, `${lifecycle} ${JSON.stringify(legacy)}`);
          if (ready === AA_READY) assert.match(String(result.stderr), /writer-owned/u);
        }
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }
});

test("C75 AA: a ready session names the harmless empty legacy State as a one-line advisory with the repair, and the not-ready refusal names the same command", () => {
  const dir = aaFixture("c75aa-advice-", "none", "");
  const clean = aaFixture("c75aa-clean-", "none");
  try {
    const ready = aaRun(dir, "touch scratch/a.txt");
    assert.equal(ready.exitCode, 0, ready.stderr);
    const lines = String(ready.stderr).split("\n").filter((line) => line.includes(AA_REPAIR));
    assert.equal(lines.length, 1, `one advisory line names the repair: ${ready.stderr}`);
    assert.match(lines[0], /\.claude\/pipeline-state\.json/u);
    assert.equal(aaRun(clean, "touch scratch/a.txt").stderr.includes(AA_REPAIR), false, "no leftover, no advisory");
    const notReady = aaRun(dir, "touch docs/a.txt", { ready: AA_NOT_READY });
    assert.equal(notReady.exitCode, 2);
    assert.match(String(notReady.stderr), /GUARD-LIFECYCLE-NOT-READY/u);
    assert.ok(String(notReady.stderr).includes(AA_REPAIR), "the not-ready refusal names the exact repair command");
    assert.equal(String(aaRun(clean, "touch docs/a.txt", { ready: AA_NOT_READY }).stderr).includes(AA_REPAIR), false, "without the leftover the refusal does not offer it");
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(clean, { recursive: true, force: true }); }
});

test("C79 W1-2: resume-hint discard --root <root> is admitted, and wider spellings stay refused", () => {
  assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", `discard --root ${root}`), root), true, "discard --root");
  for (const args of [
    "discard",
    "discard --root /elsewhere",
    `discard --root ${root} --extra`,
    `discard --root ${root} extra`,
    `--root ${root} discard`,
    `discard --root ${root} --session-id abc`,
  ]) {
    assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", args), root), false, args);
  }
});

test("C79 W1-2: commit-pipeline-owned.mjs --root <root> --agent is admitted, and --human or wider spellings stay refused", () => {
  assert.equal(isSanctionedLifecycleCommand(node("commit-pipeline-owned.mjs", `--root ${root} --agent`), root), true, "--root <root> --agent");
  for (const args of [
    `--root ${root} --human`,
    `--root ${root}`,
    "--agent",
    "--root /elsewhere --agent",
    `--root ${root} --agent --dry-run`,
    `--root ${root} --agent extra`,
    `--agent --root ${root}`,
    `--root ${root} --agent --acknowledge-goldfish t1`,
  ]) {
    assert.equal(isSanctionedLifecycleCommand(node("commit-pipeline-owned.mjs", args), root), false, args);
  }
});

test("C106 CX-04: prepare-dispatch critic-round prepare --auto is admitted with optional route/range flags, while bad flags or notReady stay refused", () => {
  for (const args of [
    `critic-round prepare --root ${root} --auto`,
    `critic-round prepare --root ${root} --auto --model-id gpt-6-sol --effort high`,
    `critic-round prepare --root ${root} --auto --confirm-full-round --allow-missing-verify --route-id r1 --adapter a1 --provider p1`,
    `critic-round prepare --root ${root} --auto --spec specs/f/spec.md --base main --candidate ${SHA}`,
  ]) {
    assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", args), root), true, args);
  }
  for (const args of [
    "critic-round prepare --root /elsewhere --auto",
    `critic-round prepare --root ${root} --auto --auto`,
    `critic-round prepare --root ${root} --auto --effort ultra`,
    `critic-round prepare --root ${root} --auto --spec ../spec.md`,
    `critic-round prepare --root ${root} --auto --candidate abc`,
    `critic-round prepare --root ${root} --auto --delta --delta-input scratch/d.json --label l -- node --test x.test.mjs`,
    `critic-round prepare --root ${root} --spec specs/f/spec.md --base main --candidate ${SHA} --model-id claude-sonnet-5-5 --effort high --confirm-full-round --allow-missing-verify`,
  ]) {
    assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", args), root), false, args);
  }
  assert.equal(isSanctionedLifecycleCommand(node("prepare-dispatch.mjs", `critic-round prepare --root ${root} --auto`), root, { notReady: true }), false);
});

test("C106 CX-06: register-feature-package.mjs trailing --commit is admitted alongside --stage, while invalid combinations stay refused", () => {
  for (const args of [
    `--root ${root} --commit`,
    `--root ${root} --add-review-unit --commit`,
    `--root ${root} --add-diagnostic-evidence specs/f/evidence/d.json --commit`,
    `--root ${root} --add-review-lineage --packet ${"b".repeat(32)} --commit`,
  ]) {
    assert.equal(isSanctionedLifecycleCommand(node("register-feature-package.mjs", args), root), true, args);
  }
  for (const args of [
    "--root /elsewhere --commit",
    `--root ${root} --commit --stage`,
    `--root ${root} --stage --commit`,
    `--root ${root} --commit extra`,
    `--commit --root ${root}`,
  ]) {
    assert.equal(isSanctionedLifecycleCommand(node("register-feature-package.mjs", args), root), false, args);
  }
});

test("C106 AGY-G1: resume-hint consume and query admit both --root/--session-id flag orders and refuse invalid values", () => {
  for (const verb of ["consume", "query"]) {
    assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", `${verb} --root ${root} --session-id sess-1`), root), true, `${verb} root-first`);
    assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", `${verb} --session-id sess-1 --root ${root}`), root), true, `${verb} session-first`);
    assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", `${verb} --session-id bad;id --root ${root}`), root), false, `${verb} bad session`);
    assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", `${verb} --session-id sess-1 --root /elsewhere`), root), false, `${verb} wrong root`);
    assert.equal(isSanctionedLifecycleCommand(node("resume-hint.mjs", `${verb} --session-id sess-1 --root ${root} extra`), root), false, `${verb} extra arg`);
  }
});

registerTestCaseCompletion({ cases, fd: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD ?? "3"), maxBytes: 65536 });
