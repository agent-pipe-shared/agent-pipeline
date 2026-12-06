// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { applyRunnerUninstall, planRunnerUninstall } from "./runner-uninstall.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNNER_UNINSTALL_SCRIPT = join(HERE, "..", "scripts", "runner-uninstall.mjs");
const PROJECT_UNINSTALL_SCRIPT = join(HERE, "..", "scripts", "project-uninstall.mjs");

function createAgyFixture(t) {
  const base = mkdtempSync(join(tmpdir(), "runner-uninstall-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "home");
  const geminiConfig = join(home, ".gemini", "config");
  const viewBase = join(home, ".agent-pipeline", "agy-runner-view");
  const viewDir = join(viewBase, "view-" + "a".repeat(64));
  const managedLegacy = join(geminiConfig, "plugins", "pipeline-core");
  const managedCurrent = join(geminiConfig, "plugins", "agent-pipeline-core");
  const keysDir = join(home, ".agent-pipeline", "keys");
  const configKeysDir = join(home, ".config", "agent-pipeline");
  const machineFile = join(home, ".agent-pipeline", "machine.json");
  const userRepo = join(base, "my-repo");
  const foreignPlugin = join(base, "foreign-plugin");

  for (const dir of [geminiConfig, viewDir, managedLegacy, managedCurrent, keysDir, configKeysDir, userRepo, foreignPlugin]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(foreignPlugin, "plugin.json"), JSON.stringify({ name: "other-plugin", version: "1.0.0" }) + "\n");
  writeFileSync(join(viewDir, "plugin.json"), JSON.stringify({ name: "agent-pipeline-core", version: "0.7.0" }) + "\n");
  writeFileSync(join(managedLegacy, "plugin.json"), JSON.stringify({ name: "pipeline-core", version: "0.7.0" }) + "\n");
  writeFileSync(join(managedCurrent, "plugin.json"), JSON.stringify({ name: "agent-pipeline-core", version: "0.7.0" }) + "\n");
  writeFileSync(join(keysDir, "po.key"), "SECRET-PO-KEY-MATERIAL\n");
  writeFileSync(join(configKeysDir, "identity.json"), "{\"keep\":true}\n");
  writeFileSync(machineFile, "{\"schema\":\"pipeline.machine-plane.v1\"}\n");
  writeFileSync(join(userRepo, "README.md"), "# User Repo\n");

  const pluginsJson = ' \n{ "custom": "\\u00df", "entries": [\n  { "path": ' + JSON.stringify(viewDir) + ' },\n  { "path": ' + JSON.stringify(foreignPlugin) + ', "enabled": true }\n] }\n';
  const hooksJson = '{\n  "pipeline-core": {\n    "PreInvocation": [\n      { "type": "command", "command": "node ' + join(viewDir, "hooks", "antigravity-start-hint.mjs") + '", "timeout": 15 }\n    ]\n  },\n  "other-plugin": {\n    "PreToolUse": [\n      { "type": "command", "command": "node /opt/foreign/hook.mjs", "timeout": 5 }\n    ]\n  }\n}\n';
  const externalHooksJson = '{\n  "hooks": [\n    { "type": "command", "command": "node \\"' + join(viewDir, "hooks", "antigravity-pretool-guard.mjs") + '\\"", "timeout": 120 },\n    { "type": "command", "command": "node /opt/foreign/ext.mjs", "timeout": 10 }\n  ]\n}\n';

  writeFileSync(join(geminiConfig, "plugins.json"), pluginsJson);
  writeFileSync(join(geminiConfig, "hooks.json"), hooksJson);
  writeFileSync(join(geminiConfig, "external-hooks.json"), externalHooksJson);

  return { base, home, geminiConfig, viewBase, viewDir, managedLegacy, managedCurrent, keysDir, configKeysDir, machineFile, userRepo, foreignPlugin };
}

test("non-TTY apply is refused with RU-TTY-REQUIRED and mutates nothing (API and CLI)", async (t) => {
  const f = createAgyFixture(t);
  const plan = planRunnerUninstall({ runner: "antigravity", homeDir: f.home });
  const pluginsBefore = readFileSync(join(f.geminiConfig, "plugins.json"), "utf8");

  await assert.rejects(
    () => applyRunnerUninstall(
      { runner: "antigravity", homeDir: f.home, planSha256: plan.planSha256, activate: true },
      { stdinIsTTY: false, stdoutIsTTY: true, confirm: async () => "uninstall" },
    ),
    (err) => err.code === "RU-TTY-REQUIRED",
  );
  assert.equal(readFileSync(join(f.geminiConfig, "plugins.json"), "utf8"), pluginsBefore);
  assert.equal(existsSync(f.viewDir), true);

  const cli = spawnSync(
    process.execPath,
    [RUNNER_UNINSTALL_SCRIPT, "apply", "--runner", "antigravity", "--home", f.home, "--plan-sha256", plan.planSha256, "--activate", "--json"],
    { encoding: "utf8", input: "uninstall\n" },
  );
  assert.equal(cli.status, 1, cli.stdout + cli.stderr);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.status, "refused");
  assert.equal(parsed.code, "RU-TTY-REQUIRED");
  assert.equal(readFileSync(join(f.geminiConfig, "plugins.json"), "utf8"), pluginsBefore);
  assert.equal(existsSync(f.viewDir), true);
});

test("interactive confirmation requires exact 'uninstall' word and aborts cleanly on mismatch", async (t) => {
  const f = createAgyFixture(t);
  const plan = planRunnerUninstall({ runner: "antigravity", homeDir: f.home });
  const pluginsBefore = readFileSync(join(f.geminiConfig, "plugins.json"), "utf8");

  await assert.rejects(
    () => applyRunnerUninstall(
      { runner: "antigravity", homeDir: f.home, planSha256: plan.planSha256, activate: true },
      { stdinIsTTY: true, stdoutIsTTY: true, confirm: async () => "yes" },
    ),
    (err) => err.code === "RU-CONFIRMATION-DECLINED",
  );
  assert.equal(readFileSync(join(f.geminiConfig, "plugins.json"), "utf8"), pluginsBefore);
  assert.equal(existsSync(f.viewDir), true);
});

test("Antigravity plan and apply remove only Pipeline entries while preserving foreign plugins/hooks, PO keys, and user repos", async (t) => {
  const f = createAgyFixture(t);
  const plan = planRunnerUninstall({ runner: "antigravity", homeDir: f.home });
  assert.equal(plan.runner, "antigravity");
  assert.match(plan.planSha256, /^[a-f0-9]{64}$/);
  assert.ok(plan.runners.antigravity.targets.some((entry) => entry.kind === "registry" && entry.removeCount === 1));
  assert.ok(plan.runners.antigravity.directories.includes(f.viewDir));
  assert.ok(plan.runners.antigravity.directories.includes(f.managedLegacy));
  assert.ok(plan.runners.antigravity.directories.includes(f.managedCurrent));

  // plan is strictly read-only
  assert.equal(existsSync(f.viewDir), true);
  assert.equal(existsSync(f.managedLegacy), true);

  const result = await applyRunnerUninstall(
    { runner: "antigravity", homeDir: f.home, planSha256: plan.planSha256, activate: true },
    { stdinIsTTY: true, stdoutIsTTY: true, confirm: async () => "uninstall" },
  );
  assert.equal(result.status, "uninstalled");
  assert.equal(result.planSha256, plan.planSha256);

  const pluginsAfterRaw = readFileSync(join(f.geminiConfig, "plugins.json"), "utf8");
  assert.ok(pluginsAfterRaw.includes('"custom": "\\u00df"'));
  const pluginsAfter = JSON.parse(pluginsAfterRaw);
  assert.deepEqual(pluginsAfter.entries, [{ path: f.foreignPlugin, enabled: true }]);

  const hooksAfter = JSON.parse(readFileSync(join(f.geminiConfig, "hooks.json"), "utf8"));
  assert.deepEqual(hooksAfter["pipeline-core"].PreInvocation, []);
  assert.deepEqual(hooksAfter["other-plugin"].PreToolUse, [{ type: "command", command: "node /opt/foreign/hook.mjs", timeout: 5 }]);

  const externalAfter = JSON.parse(readFileSync(join(f.geminiConfig, "external-hooks.json"), "utf8"));
  assert.deepEqual(externalAfter.hooks, [{ type: "command", command: "node /opt/foreign/ext.mjs", timeout: 10 }]);

  assert.equal(existsSync(f.viewDir), false);
  assert.equal(existsSync(f.managedLegacy), false);
  assert.equal(existsSync(f.managedCurrent), false);

  // PO keys, machine.json, and user repositories stay intact
  assert.equal(readFileSync(join(f.keysDir, "po.key"), "utf8"), "SECRET-PO-KEY-MATERIAL\n");
  assert.equal(readFileSync(join(f.configKeysDir, "identity.json"), "utf8"), "{\"keep\":true}\n");
  assert.equal(readFileSync(f.machineFile, "utf8"), "{\"schema\":\"pipeline.machine-plane.v1\"}\n");
  assert.equal(readFileSync(join(f.userRepo, "README.md"), "utf8"), "# User Repo\n");
});

test("malformed JSON, wrong digest, and symlinked targets refuse before mutation", async (t) => {
  // Wrong digest
  const f1 = createAgyFixture(t);
  const pluginsBefore = readFileSync(join(f1.geminiConfig, "plugins.json"), "utf8");
  await assert.rejects(
    () => applyRunnerUninstall(
      { runner: "antigravity", homeDir: f1.home, planSha256: "0".repeat(64), activate: true },
      { stdinIsTTY: true, stdoutIsTTY: true, confirm: async () => "uninstall" },
    ),
    (err) => err.code === "RU-PLAN-DRIFT",
  );
  assert.equal(readFileSync(join(f1.geminiConfig, "plugins.json"), "utf8"), pluginsBefore);
  assert.equal(existsSync(f1.viewDir), true);

  // Malformed JSON
  const f2 = createAgyFixture(t);
  writeFileSync(join(f2.geminiConfig, "external-hooks.json"), "{ malformed json");
  assert.throws(
    () => planRunnerUninstall({ runner: "antigravity", homeDir: f2.home }),
    (err) => err.code === "RU-MALFORMED-JSON",
  );
  assert.equal(readFileSync(join(f2.geminiConfig, "external-hooks.json"), "utf8"), "{ malformed json");
  assert.equal(existsSync(f2.viewDir), true);

  // Symlinked target (skip if host prohibits symlinks)
  const f3 = createAgyFixture(t);
  const outside = join(f3.base, "outside.json");
  writeFileSync(outside, JSON.stringify({ entries: [] }) + "\n");
  rmSync(join(f3.geminiConfig, "plugins.json"));
  let symlinked = true;
  try {
    symlinkSync(outside, join(f3.geminiConfig, "plugins.json"));
  } catch (err) {
    if (!["EPERM", "EACCES", "ENOSYS", "UNKNOWN"].includes(err.code)) throw err;
    symlinked = false;
  }
  if (symlinked) {
    assert.equal(lstatSync(join(f3.geminiConfig, "plugins.json")).isSymbolicLink(), true);
    assert.throws(
      () => planRunnerUninstall({ runner: "antigravity", homeDir: f3.home }),
      (err) => err.code === "RU-SYMLINK-REFUSED",
    );
    assert.equal(existsSync(f3.viewDir), true);
  }
});

test("Claude and Codex native commands are planned and executed via injectable spawn without touching private cache files", async (t) => {
  const f = createAgyFixture(t);
  const planClaude = planRunnerUninstall({ runner: "claude", scope: "project", includeMarketplace: true, homeDir: f.home });
  assert.deepEqual(
    planClaude.runners.claude.commands.map((c) => [c.cmd, ...c.args]),
    [
      ["claude", "plugin", "uninstall", "pipeline-core@agent-pipeline", "--scope", "project"],
      ["claude", "plugin", "marketplace", "remove", "agent-pipeline"],
    ],
  );
  assert.deepEqual(planClaude.runners.claude.readbackCommand, { cmd: "claude", args: ["plugin", "list", "--json"] });

  const planCodex = planRunnerUninstall({ runner: "codex", includeMarketplace: true, homeDir: f.home });
  assert.deepEqual(
    planCodex.runners.codex.commands.map((c) => [c.cmd, ...c.args]),
    [
      ["codex", "plugin", "remove", "pipeline-core@agent-pipeline"],
      ["codex", "plugin", "marketplace", "remove", "agent-pipeline"],
    ],
  );
  assert.deepEqual(planCodex.runners.codex.readbackCommand, { cmd: "codex", args: ["plugin", "list", "--json"] });

  const calls = [];
  const spawnStub = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args.includes("list")) return { status: 0, stdout: "[]\n", stderr: "" };
    return { status: 0, stdout: "ok\n", stderr: "" };
  };
  const claudeResult = await applyRunnerUninstall(
    { runner: "claude", scope: "project", includeMarketplace: true, homeDir: f.home, planSha256: planClaude.planSha256, activate: true },
    { stdinIsTTY: true, stdoutIsTTY: true, confirm: async () => "uninstall", spawn: spawnStub },
  );
  assert.equal(claudeResult.status, "uninstalled");
  assert.deepEqual(claudeResult.runners.claude.readback.parsed, []);
  assert.deepEqual(calls, [
    ["claude", "plugin", "uninstall", "pipeline-core@agent-pipeline", "--scope", "project"],
    ["claude", "plugin", "marketplace", "remove", "agent-pipeline"],
    ["claude", "plugin", "list", "--json"],
  ]);

  // Unavailable CLI (ENOENT) reports cleanly without throwing
  const planCodexOnly = planRunnerUninstall({ runner: "codex", homeDir: f.home });
  const absentResult = await applyRunnerUninstall(
    { runner: "codex", homeDir: f.home, planSha256: planCodexOnly.planSha256, activate: true },
    {
      stdinIsTTY: true,
      stdoutIsTTY: true,
      confirm: async () => "uninstall",
      spawn: () => ({ status: null, error: Object.assign(new Error("not found"), { code: "ENOENT" }), stdout: "", stderr: "" }),
    },
  );
  assert.equal(absentResult.runners.codex.status, "cli-unavailable");
});

test("all runner mode combines Antigravity, Claude, and Codex under one planSha256 and executes all", async (t) => {
  const f = createAgyFixture(t);
  const plan = planRunnerUninstall({ runner: "all", homeDir: f.home });
  assert.equal(plan.runner, "all");
  assert.match(plan.planSha256, /^[a-f0-9]{64}$/);
  assert.ok(plan.runners.antigravity);
  assert.ok(plan.runners.claude);
  assert.ok(plan.runners.codex);

  const calls = [];
  const res = await applyRunnerUninstall(
    { runner: "all", homeDir: f.home, planSha256: plan.planSha256, activate: true },
    {
      stdinIsTTY: true,
      stdoutIsTTY: true,
      confirm: async () => "uninstall",
      spawn: (cmd, args) => {
        calls.push([cmd, ...args]);
        return { status: 0, stdout: args.includes("list") ? "[]" : "ok", stderr: "" };
      },
    },
  );
  assert.equal(res.status, "uninstalled");
  assert.equal(existsSync(f.viewDir), false);
  assert.ok(calls.some((c) => c[0] === "claude"));
  assert.ok(calls.some((c) => c[0] === "codex"));
});

test("--help and -h on runner-uninstall.mjs and project-uninstall.mjs print usage, safety boundary, and cross-reference", () => {
  for (const flag of ["--help", "-h"]) {
    const ru = spawnSync(process.execPath, [RUNNER_UNINSTALL_SCRIPT, flag], { encoding: "utf8" });
    assert.equal(ru.status, 0, ru.stdout + ru.stderr);
    assert.equal(ru.stderr, "");
    assert.match(ru.stdout, /Usage: runner-uninstall\.mjs/u);
    assert.match(ru.stdout, /PO.*terminal|interactive terminal/iu);
    assert.match(ru.stdout, /PowerShell/iu);
    assert.match(ru.stdout, /project-uninstall\.mjs/u);

    const pu = spawnSync(process.execPath, [PROJECT_UNINSTALL_SCRIPT, flag], { encoding: "utf8" });
    assert.equal(pu.status, 0, pu.stdout + pu.stderr);
    assert.equal(pu.stderr, "");
    const firstLine = pu.stdout.split(/\r?\n/u)[0];
    assert.equal(firstLine, "Usage: project-uninstall.mjs <plan|apply|resume> --root <dir> [--plan-sha256 <64-hex> --activate]");
    assert.match(pu.stdout, /runner-uninstall\.mjs --help/u);
    assert.match(pu.stdout, /PO/u);
  }
});
