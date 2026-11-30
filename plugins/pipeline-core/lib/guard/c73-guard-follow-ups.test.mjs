// SPDX-License-Identifier: SUL-1.0
// C73 G7a (AC-264): the closed shell grammar admits the verbs C73 added by their exact argv, refuses `&&` on an Antigravity Windows (PowerShell 5.1) host, and the
// refusal / PO-command texts fit the runner; the budget refusal prints the exact grant line. Written before the change.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerTestCaseCompletion } from "../test-case-completion.mjs";
import { isSanctionedLifecycleCommand } from "./command-catalogue.mjs";
import { humanOverrideRoute } from "./denial-route.mjs";
import { evaluateLifecycleReadyGuard } from "./evaluate.mjs";
import { ProjectOnboardingReadyError } from "../project-onboarding-ready-gate.mjs";
import * as poCommands from "./po-commands.mjs";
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

registerTestCaseCompletion({ cases, fd: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD ?? "3"), maxBytes: 65536 });
