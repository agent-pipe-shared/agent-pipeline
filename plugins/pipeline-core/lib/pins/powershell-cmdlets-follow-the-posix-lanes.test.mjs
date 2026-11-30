// SPDX-License-Identifier: SUL-1.0
/**
 * powershell-cmdlets-follow-the-posix-lanes.test.mjs -- C72 W2-G1 (intake row C53; AC-264 is the closest accepted criterion).
 *
 * Field run, Antigravity on Windows: `Set-Content -Path app/probe-ps.txt -Value probe -WhatIf` passed every PreToolUse guard (exit 0) while
 * `echo probe > app/probe-guard.txt` was refused, and `Get-Content ..\<neighbour>\index.html -TotalCount 1` read outside the project root.
 * Antigravity's `run_command`, Codex's shell and Claude's Bash on Windows all arrive as tool `Bash`, so PowerShell syntax meets the POSIX lanes,
 * where a cmdlet was neither a write (GUARD-DEVPLAN-SHELL) nor a read outside the root (GUARD-READ-SCOPE-OUTSIDE-ROOT).
 *
 * Pinned here, through each runner's own payload and the shared evaluator: a PowerShell write cmdlet on a product path is refused with the dev-plan
 * shell lane's code and names the cmdlet and the path, a cmdlet read outside the root is refused with the read-scope code and names both, and a
 * cmdlet inside the admitted scope keeps its verdict. Claude's PowerShell tool stays refused for every one of them (its own, closed grammar).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../governance-scope.mjs";
import { runAdapterGuard } from "../adapter-guard-evaluate.mjs";
import { evaluateLifecycleReadyGuard, isReadOnlyDiagnosticCommand } from "../../hooks/guard-lifecycle-ready.mjs";
import { antigravityGuardPayload, normalizeAntigravityToolInput } from "../../hooks/antigravity-pretool-guard-core.mjs";

const cleanup = [];
after(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }); });

// An enrolled git project in a draft phase (an active feature whose plan is not approved): a product-path write is refused, a scratch/ write is not.
const container = realpathSync(mkdtempSync(join(tmpdir(), "ps-cmdlets-")));
cleanup.push(container);
const root = join(container, "project");
mkdirSync(join(root, "app"), { recursive: true });
mkdirSync(join(root, "scratch"), { recursive: true });
mkdirSync(join(container, "neighbour"), { recursive: true });
writeFileSync(join(root, "app", "a.txt"), "x\n");
writeFileSync(join(root, "scratch", "s.txt"), "x\n");
writeFileSync(join(container, "neighbour", "index.html"), "<html></html>\n");
execFileSync("git", ["init", "--quiet", "-b", "main", root]);
{
  const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "ps cmdlet fixture" });
  assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
}
mkdirSync(join(root, ".claude"), { recursive: true });
writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify({
  schema: "pipeline.state.v0", activeFeature: { id: "ps-cmdlet-feature", planPath: "docs/plan.md", phase: "design" }, planApproved: false,
}));

const ready = { projectDir: root, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };

/** One payload per runner, built the way the runner's own adapter builds it (Antigravity through its real envelope normalizer). */
const RUNNERS = {
  "claude Bash": (command) => ({ input: { tool_name: "Bash", tool_input: { command } }, deps: { ...ready, runner: "claude" } }),
  "claude Bash on win32": (command) => ({ input: { tool_name: "Bash", tool_input: { command } }, deps: { ...ready, runner: "claude", platform: "win32" } }),
  codex: (command) => ({ input: { tool_name: "Bash", tool_input: { command }, cwd: root }, deps: { ...ready, runner: "codex" } }),
  antigravity: (command) => {
    const normalized = normalizeAntigravityToolInput({ toolCall: { name: "run_command", args: { CommandLine: command, Cwd: root } } });
    assert.equal(normalized.toolName, "Bash", "Antigravity run_command is evaluated as tool Bash");
    return { input: antigravityGuardPayload({}, normalized, root), deps: { ...ready, runner: "antigravity", platform: "win32" } };
  },
};
const POWERSHELL_TOOL = (command) => ({ input: { tool_name: "PowerShell", tool_input: { command } }, deps: { ...ready, runner: "claude" } });
const run = ({ input, deps }) => evaluateLifecycleReadyGuard(input, deps);
const codeOf = (result) => /\bGUARD-[A-Z0-9-]+/u.exec(String(result.stderr))?.[0] ?? "";
const describeResult = (result) => `exit ${result.exitCode} ${codeOf(result)}: ${String(result.stderr).slice(0, 300)}`;

// ---- writes on a product path (app/ is not exempt) ------------------------------------------------------------------------------------------------------
const PRODUCT_WRITES = [
  ["Set-Content", "Set-Content -Path app/probe-ps.txt -Value probe -WhatIf", "app/probe-ps.txt"],
  ["Set-Content", "Set-Content app\\probe-ps.txt probe", "app\\probe-ps.txt"],
  ["Set-Content", "Set-Content -LiteralPath app/p.txt -Value x", "app/p.txt"],
  ["Set-Content", "Set-Content -Pa app/x.txt -Va y", "app/x.txt"],
  ["Set-Content", "Set-Content -Path:app/x.txt -Value y", "app/x.txt"],
  ["Add-Content", "Add-Content -Path app/a.txt -Value x -WhatIf", "app/a.txt"],
  ["Add-Content", "Add-Content app/a.txt x", "app/a.txt"],
  ["Out-File", "Out-File -FilePath app/o.txt", "app/o.txt"],
  ["Out-File", "Out-File app/o.txt -WhatIf", "app/o.txt"],
  ["Clear-Content", "Clear-Content app/a.txt", "app/a.txt"],
  ["New-Item", "New-Item -ItemType File -Path app/n.txt -WhatIf", "app/n.txt"],
  ["New-Item", "New-Item app/n.txt -ItemType File", "app/n.txt"],
  ["New-Item", "New-Item -Path app -Name n.txt -ItemType File", "app/n.txt"],
  ["ni", "ni app/n.txt", "app/n.txt"],
  ["Copy-Item", "Copy-Item scratch/s.txt app/b.txt", "app/b.txt"],
  ["Copy-Item", "Copy-Item -Path scratch/s.txt -Destination app/b.txt -WhatIf", "app/b.txt"],
  ["Move-Item", "Move-Item scratch/s.txt app/b.txt", "app/b.txt"],
  ["Move-Item", "Move-Item app/a.txt scratch/a-moved.txt", "app/a.txt"],
  ["Remove-Item", "Remove-Item app/a.txt", "app/a.txt"],
  ["Remove-Item", "Remove-Item -Path app/a.txt -WhatIf", "app/a.txt"],
  ["Remove-Item", "Remove-Item -Recurse -Force app", "app"],
  ["Rename-Item", "Rename-Item app/a.txt b.txt", "app/a.txt"],
  ["Set-Content", "echo probe | Set-Content app/piped.txt", "app/piped.txt"],
  // A path behind a parameter the classifier does not know, a common-parameter alias, a comma list and an alias of Set-Content/Add-Content are still seen.
  ["Set-Content", "Set-Content -ev scratch/x app/evil.txt y", "app/evil.txt"],
  ["Set-Content", "Set-Content -Foo scratch/x app/evil.txt y", "app/evil.txt"],
  ["Remove-Item", "Remove-Item scratch/old.txt, app/a.txt", "app/a.txt"],
  ["Remove-Item", "Remove-Item -Path scratch/old.txt, app/a.txt", "app/a.txt"],
  ["sc", "sc app/x.txt y", "app/x.txt"],
  ["ac", "ac app/x.txt y", "app/x.txt"],
  ["New-Item", "New-Item -Type File app/n.txt", "app/n.txt"], // -Type is the documented alias of -ItemType
];

describe("a PowerShell write cmdlet on a product path is refused like its POSIX form", () => {
  for (const [runnerName, build] of Object.entries(RUNNERS)) {
    for (const [cmdlet, command, path] of PRODUCT_WRITES) {
      test(`${runnerName}: ${command}`, () => {
        const result = run(build(command));
        assert.equal(result.exitCode, 2, describeResult(result));
        assert.equal(codeOf(result), "GUARD-DEVPLAN-SHELL", describeResult(result));
        assert.ok(String(result.stderr).includes(cmdlet), `the refusal names the cmdlet ${cmdlet}: ${result.stderr}`);
        assert.ok(String(result.stderr).includes(path), `the refusal names the path ${path}: ${result.stderr}`);
      });
    }
  }
  test("the POSIX twin of a cmdlet write is refused with the same lane and code", () => {
    const twin = run(RUNNERS["claude Bash"]("cp scratch/s.txt app/b.txt"));
    assert.equal(twin.exitCode, 2, describeResult(twin));
    assert.equal(codeOf(twin), "GUARD-DEVPLAN-SHELL");
    assert.equal(codeOf(run(RUNNERS.codex("Copy-Item scratch/s.txt app/b.txt"))), codeOf(twin));
  });
  for (const [, command] of PRODUCT_WRITES) {
    test(`claude PowerShell tool stays refused: ${command}`, () => {
      const result = run(POWERSHELL_TOOL(command));
      assert.equal(result.exitCode, 2, describeResult(result));
    });
  }
  for (const command of ["[IO.File]::WriteAllText('app/a.txt','x')", "[System.IO.File]::WriteAllText(\"app/a.txt\", \"x\")"]) {
    test(`a .NET file write stays refused on every runner: ${command}`, () => {
      for (const [name, build] of [...Object.entries(RUNNERS), ["claude PowerShell", POWERSHELL_TOOL]]) {
        const result = run(build(command));
        assert.equal(result.exitCode, 2, `${name}: ${describeResult(result)}`);
      }
    });
  }
});

// ---- reads outside the project root ----------------------------------------------------------------------------------------------------------------------
const DRIVE_PATH = `${"C"}:\\neighbour\\index.html`; // a drive-letter path, built so this file carries no literal host path
const OUTSIDE_READS = [
  ["Get-Content", "Get-Content ..\\neighbour\\index.html -TotalCount 1", "..\\neighbour\\index.html"],
  ["Get-Content", "Get-Content ../neighbour/index.html", "../neighbour/index.html"],
  ["Get-Content", `Get-Content ${DRIVE_PATH}`, DRIVE_PATH],
  ["Get-Content", "Get-Content -ea SilentlyContinue ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["Get-Content", "Get-Content -Foo ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["Get-Content", "Get-Content app/a.txt, ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["Get-Content", "Get-Content -Path ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["Get-Content", "Get-Content -LiteralPath ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["Get-Content", "Get-Content -Path:..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["Get-Content", "Get-Content ~\\notes.txt", "~\\notes.txt"],
  ["Get-Content", "Get-Content $env:USERPROFILE\\notes.txt", "$env:USERPROFILE\\notes.txt"],
  ["gc", "gc ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["type", "type ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["Select-String", "Select-String -Path ..\\neighbour\\index.html -Pattern x", "..\\neighbour\\index.html"],
  ["Select-String", "Select-String x ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["Get-ChildItem", "Get-ChildItem ..\\neighbour", "..\\neighbour"],
  ["gci", "gci ..", ".."],
  ["Get-Item", "Get-Item ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
  ["Test-Path", "Test-Path ..\\neighbour", "..\\neighbour"],
  ["Get-FileHash", "Get-FileHash ..\\neighbour\\index.html", "..\\neighbour\\index.html"],
];

describe("a PowerShell read cmdlet outside the project root is refused like its POSIX form", () => {
  for (const [runnerName, build] of Object.entries(RUNNERS)) {
    for (const [cmdlet, command, path] of OUTSIDE_READS) {
      test(`${runnerName}: ${command}`, () => {
        assert.equal(isReadOnlyDiagnosticCommand(command, root), false, "the Codex fast path must not skip the lifecycle guard for this command");
        const result = run(build(command));
        assert.equal(result.exitCode, 2, describeResult(result));
        assert.equal(codeOf(result), "GUARD-READ-SCOPE-OUTSIDE-ROOT", describeResult(result));
        assert.ok(String(result.stderr).includes(cmdlet), `the refusal names the cmdlet ${cmdlet}: ${result.stderr}`);
        assert.ok(String(result.stderr).includes(path), `the refusal names the path ${path}: ${result.stderr}`);
      });
    }
  }
  // The POSIX read lane admits an EXISTING exact passive file outside the root (passive-read policy, D96/D108) and refuses one it cannot see; the cmdlet lane refuses
  // every path outside the root, the stricter reading the field finding asks for. The twin below therefore uses a path that does not exist.
  test("the POSIX twin of a cmdlet read is refused with the same code", () => {
    const twin = run(RUNNERS["claude Bash"]("cat ../nonexistent/index.html"));
    assert.equal(twin.exitCode, 2);
    assert.equal(codeOf(twin), "GUARD-READ-SCOPE-OUTSIDE-ROOT");
  });
  // The PowerShell tool keeps its own verdicts. It admits one exact, EXISTING host-visible path outside the root on purpose (the existing case "greenfield passive PowerShell and
  // native reads accept host-visible paths" in guard-lifecycle-ready.test.mjs owns that admission and the change leaves it). These rows therefore name a neighbour that does not
  // exist, which the tool refuses on every host whatever `\` means there.
  for (const [, command] of OUTSIDE_READS) {
    const missing = command.replaceAll("neighbour", "missing-neighbour");
    test(`claude PowerShell tool stays refused: ${missing}`, () => {
      const result = run(POWERSHELL_TOOL(missing));
      assert.equal(result.exitCode, 2, describeResult(result));
    });
  }
});

// ---- the same refusals through the adapter route (runAdapterGuard runs guard-lifecycle-ready in the adapter's own process) ---------------------------------
// The fixture project is not onboarded, so the readiness gate would refuse everything that reaches it; both refusals below are decided BEFORE that gate, which is why
// the code of the lane (not "not ready") is what is asserted, and why an in-scope cmdlet must not carry either code.
describe("the adapter route returns the same lane codes", () => {
  const ADAPTER_RUNNERS = {
    claude: (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: root }),
    codex: (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: root }),
    antigravity: (command) => antigravityGuardPayload({}, normalizeAntigravityToolInput({ toolCall: { name: "run_command", args: { CommandLine: command, Cwd: root } } }), root),
  };
  const viaAdapter = async (runner, command) => {
    const env = { ...process.env, CLAUDE_PROJECT_DIR: root, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: "1", PIPELINE_SUBAGENT_CALL: "0" };
    return runAdapterGuard({
      guardFile: "guard-lifecycle-ready.mjs", raw: JSON.stringify(ADAPTER_RUNNERS[runner](command)), projectRoot: root, env, runner, timeoutMs: 60_000,
      spawnGuard: () => { throw new Error("the spawn route must not be used"); },
    });
  };
  for (const runner of Object.keys(ADAPTER_RUNNERS)) {
    test(`${runner}: a product write cmdlet is GUARD-DEVPLAN-SHELL and names the cmdlet`, async () => {
      const result = await viaAdapter(runner, "Set-Content -Path app/probe-ps.txt -Value probe -WhatIf");
      assert.equal(result.route, "in-process");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /GUARD-DEVPLAN-SHELL/u);
      assert.ok(result.stderr.includes("Set-Content") && result.stderr.includes("app/probe-ps.txt"), result.stderr);
    });
    test(`${runner}: a cmdlet read outside the root is GUARD-READ-SCOPE-OUTSIDE-ROOT and names the cmdlet and the path`, async () => {
      const result = await viaAdapter(runner, "Get-Content ..\\neighbour\\index.html -TotalCount 1");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /GUARD-READ-SCOPE-OUTSIDE-ROOT/u);
      assert.ok(result.stderr.includes("Get-Content") && result.stderr.includes("..\\neighbour\\index.html"), result.stderr);
    });
    test(`${runner}: an in-scope cmdlet carries neither code`, async () => {
      for (const command of ["Set-Content -Path scratch/ok.txt -Value probe", "Get-Content app/a.txt"]) {
        const result = await viaAdapter(runner, command);
        assert.doesNotMatch(result.stderr, /GUARD-DEVPLAN-SHELL|GUARD-READ-SCOPE-OUTSIDE-ROOT/u, `${command}: ${result.stderr}`);
      }
    });
  }
});

// ---- the admitted scope keeps today's verdict ------------------------------------------------------------------------------------------------------
const ADMITTED_WRITES = [
  "Set-Content -Path scratch/ok.txt -Value probe",
  "Set-Content scratch\\ok.txt probe -WhatIf",
  "New-Item -ItemType Directory -Path scratch/dir",
  "New-Item -Type Directory -Path scratch/dir",
  "New-Item scratch/n.txt -Type File",
  "Out-File scratch/o.txt",
  "Copy-Item app/a.txt scratch/a-copy.txt",
  "Move-Item scratch/s.txt scratch/s2.txt",
  "Remove-Item scratch/old.txt",
];
const ADMITTED_READS = [
  "Get-Content app/a.txt",
  "Get-Content .\\app\\a.txt -TotalCount 1",
  "Get-Content -Path app/a.txt",
  "Get-ChildItem app",
  "Get-ChildItem",
  "Select-String -Path app/a.txt -Pattern x",
  "Select-String x app\\a.txt",
  "Test-Path app",
  "gc app/a.txt",
];

describe("a cmdlet inside the admitted scope keeps its verdict", () => {
  for (const [runnerName, build] of Object.entries(RUNNERS)) {
    for (const command of [...ADMITTED_WRITES, ...ADMITTED_READS]) {
      test(`${runnerName}: ${command} stays admitted`, () => {
        const result = run(build(command));
        assert.equal(result.exitCode, 0, describeResult(result));
      });
    }
  }
  test("claude PowerShell tool: the three in-scope reads and the scratch write keep their verdict", () => {
    for (const command of ["Get-Content app/a.txt", "Get-ChildItem app", "Set-Content -Path scratch/ok.txt -Value probe"]) {
      const result = run(POWERSHELL_TOOL(command));
      assert.equal(result.exitCode, 0, `${command}: ${describeResult(result)}`);
    }
    // QG-04 restated (C72b G2, C10; intent kept: the PowerShell tool's grammar stays closed and no other cmdlet shape is widened): `rg` is not on every Windows PATH, so the tool admits the
    // ONE search it can prove (one literal, contained file, -Path or -LiteralPath, -Pattern, two switches); every other Select-String spelling is still refused, pinned in
    // lib/pins/reads-stay-in-the-root-and-refusals-fit-the-shell.test.mjs.
    assert.equal(run(POWERSHELL_TOOL("Select-String -Path app/a.txt -Pattern x")).exitCode, 0, "one literal contained file and one pattern is admitted");
    assert.equal(run(POWERSHELL_TOOL("Select-String x app\\a.txt")).exitCode, 2, "the positional spelling stays outside the PowerShell tool's closed grammar (unchanged)");
    assert.equal(run(POWERSHELL_TOOL("Select-String -Path app/a.txt -Pattern x -Include *.txt")).exitCode, 2, "any other parameter is refused");
  });
});
