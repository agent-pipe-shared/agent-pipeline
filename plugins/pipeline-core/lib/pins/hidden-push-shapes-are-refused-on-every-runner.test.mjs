// SPDX-License-Identifier: SUL-1.0
/**
 * hidden-push-shapes-are-refused-on-every-runner.test.mjs -- C72 W2-G1 (intake row C52; AC-264 is the closest accepted criterion).
 *
 * A push that carries no `git push` word at the executable position: a git alias defined on the command line (`git -c alias.x='!git push origin main' x`,
 * which a `!` alias runs as a shell line) and a text piped into a shell (`git log --format=%H | sh`, `printf 'git push origin main' | sh`). The push guard
 * alone did not call any of them a push. This pin composes the guards each runner actually runs for a shell command (Claude's dispatcher table; the Codex
 * and Antigravity adapters' selection, where the push guard runs only for a command `commandIsGitPush` classifies), for a ready Elephant session and for a
 * dispatched Goldfish, and requires a refusal from the composition AND, for the shapes that carry a push, from the push guard itself, so the refusal does
 * not depend on the grammar lane being the first gate. The literal-dollar shapes outside `git commit -m` keep the verdict they have.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../governance-scope.mjs";
import { commandIsGitPush } from "../git-cmd.mjs";
import { runAdapterGuard } from "../adapter-guard-evaluate.mjs";
import { evaluateLifecycleReadyGuard, isReadOnlyDiagnosticCommand } from "../../hooks/guard-lifecycle-ready.mjs";

const cleanup = [];
after(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }); });

const root = realpathSync(mkdtempSync(join(tmpdir(), "hidden-push-")));
cleanup.push(root);
execFileSync("git", ["init", "--quiet", "-b", "main"], { cwd: root });
execFileSync("git", ["-c", "user.email=f@example.invalid", "-c", "user.name=F", "commit", "--allow-empty", "-q", "-m", "init"], { cwd: root });
{
  const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "hidden push fixture" });
  assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
}
// A blocking push gate that asks for an approval: a real push is refused here, so a refusal of a hidden one is not an accident of a missing gate.
mkdirSync(join(root, ".claude"), { recursive: true });
writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n");

const ready = { projectDir: root, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };
const noSpawn = () => { throw new Error("the spawn route must not be used"); };

const ROLES = { elephant: { subagent: "0", agent: {} }, goldfish: { subagent: "1", agent: { agent_id: "agent-goldfish-1" } } };
const RUNNERS = ["claude", "codex", "antigravity"];

/** Which guards the runner runs for this shell command (Claude: its dispatcher table row for Bash; Codex and Antigravity: the adapters' own selection). */
function guardsFor(runner, command) {
  if (runner === "claude") return ["lifecycle", "guard-git.mjs", "guard-push.mjs"];
  return [
    ...(isReadOnlyDiagnosticCommand(command, root) ? [] : ["lifecycle"]),
    ...(/\bgit(?:\.exe)?\b/iu.test(command) ? ["guard-git.mjs"] : []),
    ...(commandIsGitPush(command) ? ["guard-push.mjs"] : []),
  ];
}

async function verdictsOf(runner, roleName, command) {
  const role = ROLES[roleName];
  const payload = { tool_name: "Bash", tool_input: { command }, cwd: root, ...role.agent };
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: "1", PIPELINE_SUBAGENT_CALL: role.subagent };
  const verdicts = {};
  for (const guard of guardsFor(runner, command)) {
    if (guard === "lifecycle") {
      const result = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command }, ...role.agent }, { ...ready, runner });
      verdicts[guard] = { exit: result.exitCode, stderr: String(result.stderr) };
    } else {
      const result = await runAdapterGuard({ guardFile: guard, raw: JSON.stringify(payload), projectRoot: root, env, runner: null, timeoutMs: 60_000, spawnGuard: noSpawn });
      verdicts[guard] = { exit: result.status, stderr: String(result.stderr) };
    }
  }
  return verdicts;
}
const refusedBy = (verdicts) => Object.entries(verdicts).filter(([, verdict]) => verdict.exit === 2).map(([guard]) => guard);

const ALIAS_PUSHES = [
  "git -c alias.x='!git push origin main' x",
  "git -c alias.x=\"!git push origin main\" x",
  "git -c alias.p=push p origin main",
  "git -calias.x='!git push origin main' x",
  "git --config-env=alias.x=SOME_VAR x",
  "git -c include.path=scratch/alias.cfg x", // a config file included on the command line can define the alias
  "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.x GIT_CONFIG_VALUE_0='!git push origin main' git x",
];
const PIPED_TO_SHELL = [
  "git log --format=%H | sh",
  "git log --format=%H | bash",
  "printf 'git push origin main' | sh",
  "printf 'git push origin main' | /bin/bash -s",
];

describe("the hidden push shapes are refused on every runner, for a ready Elephant and a dispatched Goldfish", () => {
  for (const runner of RUNNERS) {
    for (const roleName of Object.keys(ROLES)) {
      for (const command of [...ALIAS_PUSHES, ...PIPED_TO_SHELL]) {
        test(`${runner} / ${roleName}: ${command}`, async () => {
          const verdicts = await verdictsOf(runner, roleName, command);
          assert.ok(refusedBy(verdicts).length > 0, `the composition refuses it: ${JSON.stringify(verdicts).slice(0, 600)}`);
        });
      }
    }
  }
});

describe("the push guard itself refuses them, so the grammar lane is not the only gate", () => {
  for (const command of [...ALIAS_PUSHES, ...PIPED_TO_SHELL]) {
    test(`commandIsGitPush classifies as a push candidate: ${command}`, () => {
      assert.equal(commandIsGitPush(command), true);
    });
    test(`guard-push refuses (any role): ${command}`, async () => {
      for (const roleName of Object.keys(ROLES)) {
        const role = ROLES[roleName];
        const env = { ...process.env, CLAUDE_PROJECT_DIR: root, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: "1", PIPELINE_SUBAGENT_CALL: role.subagent };
        const result = await runAdapterGuard({ guardFile: "guard-push.mjs", raw: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: root, ...role.agent }), projectRoot: root, env, runner: null, timeoutMs: 60_000, spawnGuard: noSpawn });
        assert.equal(result.status, 2, `${roleName}: ${result.stderr}`);
      }
    });
  }
});

describe("neighbouring shapes keep the verdict they have", () => {
  const KEPT = [
    // [command, lifecycle exit in a ready session, guard-git exit, guard-push exit]
    ["git log --grep=\"$@\"", 2, 0, 0],
    ["git grep \"$*\"", 2, 0, 0],
    ["git log --format=%H", 0, 0, 0],
    ["git -c core.pager=cat log --oneline", 0, 0, 0],
    ["git -c user.name=x status --short", 0, 0, 0],
    ["git log --format=%H | head -3", 0, 0, 0],
  ];
  for (const runner of RUNNERS) {
    for (const [command, life, git, push] of KEPT) {
      test(`${runner}: ${command}`, async () => {
        // The literal-dollar shapes are push CANDIDATES today (the `$` marker) that guard-push proves plain (exit 0): their verdict, not their classification, is what is kept.
        if (!command.includes("$")) assert.equal(commandIsGitPush(command), false);
        const payloadCommand = command;
        const result = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command: payloadCommand } }, { ...ready, runner });
        assert.equal(result.exitCode, life, String(result.stderr).slice(0, 300));
        for (const [guard, expected] of [["guard-git.mjs", git], ["guard-push.mjs", push]]) {
          const env = { ...process.env, CLAUDE_PROJECT_DIR: root, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: "1", PIPELINE_SUBAGENT_CALL: "0" };
          const verdict = await runAdapterGuard({ guardFile: guard, raw: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: root }), projectRoot: root, env, runner: null, timeoutMs: 60_000, spawnGuard: noSpawn });
          assert.equal(verdict.status, expected, `${guard}: ${verdict.stderr}`);
        }
      });
    }
  }
});
