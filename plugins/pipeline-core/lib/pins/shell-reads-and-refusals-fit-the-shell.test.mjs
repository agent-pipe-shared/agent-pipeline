// SPDX-License-Identifier: SUL-1.0
/**
 * shell-reads-and-refusals-fit-the-shell.test.mjs -- C72b G2 / G2b (AC-264 is the closest accepted criterion; PRD and Spec unchanged).
 *
 * Field findings (C72 audit, 070_15 runs): (1) PO decision D96 stands: a shell read of an ORDINARY file outside the project is admitted (C72b G2 had added a containment
 * check; G2b removed it again); only credentials are refused. (2) `ls -la` of a
 * directory the grammar lists as names only was refused, and the PowerShell guidance sent a Windows agent to `rg`, which is not on its PATH. (3) A refusal of the
 * PowerShell tool printed its whole grammar table every time.
 *
 * Pinned here: the Bash lane of every runner admits an ordinary outside file for the single-command readers, the bounded cat pipeline, sed, find, nl, sha256sum and ls,
 * and refuses an outside credential file; the PowerShell tool keeps its own, separately pinned
 * host-visible rule for the cmdlets it already admitted; the names-only `ls` lane takes the long and human-readable flags; the PowerShell tool lists with
 * `Get-ChildItem -Force`, searches one literal file with `Select-String`, never suggests rg, and prints its grammar table once per scope.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, test } from "node:test";

import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../governance-scope.mjs";
import { evaluateLifecycleReadyGuard, isReadOnlyDiagnosticCommand } from "../../hooks/guard-lifecycle-ready.mjs";
import { antigravityGuardPayload, normalizeAntigravityToolInput } from "../../hooks/antigravity-pretool-guard-core.mjs";
import * as grammar from "../guard/shell-grammar.mjs";
import * as denials from "../guard/grammar-denials.mjs";
import { recursiveGrepHint } from "../guard/read-command-diagnosis.mjs";

const cleanup = [];
after(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }); });

const container = realpathSync(mkdtempSync(join(tmpdir(), "reads-root-")));
cleanup.push(container);
const root = join(container, "project");
const neighbour = join(container, "neighbour");
mkdirSync(join(root, "docs"), { recursive: true });
mkdirSync(join(root, "src"), { recursive: true });
mkdirSync(neighbour, { recursive: true });
writeFileSync(join(root, "docs", "a.md"), "alpha needle\n");
writeFileSync(join(root, "docs", "b.md"), "beta\n");
writeFileSync(join(root, ".gitignore"), "node_modules\n");
writeFileSync(join(root, "src", "x.js"), "x\n");
writeFileSync(join(neighbour, "index.html"), "<html></html>\n");
symlinkSync(join(root, "docs", "a.md"), join(root, "docs", "inner-link.md"));
symlinkSync(neighbour, join(root, "docs", "link-out"));
symlinkSync(root, join(container, "linkroot"));
execFileSync("git", ["init", "--quiet", "-b", "main", root]);
{
  const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "reads stay in the root fixture" });
  assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
}
const outsideFile = join(neighbour, "index.html");
const pluginFile = fileURLToPath(new URL("../guard/constants.mjs", import.meta.url));
const admitted = (command, rootDir = root, extra = []) => isReadOnlyDiagnosticCommand(command, rootDir, extra);

// The credential sits in its own sibling directory so the ordinary neighbour tree stays a clean recursive read.
mkdirSync(join(container, "keys"), { recursive: true });
writeFileSync(join(container, "keys", "id_rsa"), "synthetic fixture\n");
const outsideCredential = join(container, "keys", "id_rsa");

describe("a read operand of an ordinary file outside the project root stays admitted on the Bash lane (PO decision D96); a credential file is refused", () => {
  const outside = [
    "cat ../neighbour/index.html", `cat ${outsideFile}`, "cat docs/a.md ../neighbour/index.html", "cat docs/../../neighbour/index.html",
    "head -n 3 ../neighbour/index.html", "tail -n 3 ../neighbour/index.html", "wc -l ../neighbour/index.html", "file ../neighbour/index.html",
    "stat ../neighbour/index.html", "sed -n 1p ../neighbour/index.html", "nl ../neighbour/index.html", "sha256sum ../neighbour/index.html",
    "find ../neighbour -name '*.html'", "ls ../neighbour", "ls -1 ../neighbour", "ls -la ../neighbour", "cat ../neighbour/index.html | head -n 3",
    "cat docs/link-out/index.html", "cat docs/link-out/index.html docs/a.md", "head -n 2 docs/link-out/index.html",
  ];
  for (const command of outside) test(`admitted: ${command}`, () => assert.equal(admitted(command), true, command));
  for (const command of ["cat ../keys/id_rsa", `cat ${outsideCredential}`, `head -n 2 ${outsideCredential}`]) {
    test(`credential refused: ${command}`, () => assert.equal(admitted(command), false, command));
  }
});

describe("the same readers stay admitted inside the root, through a link that stays inside, in the plugin root and in an approved extra root", () => {
  const inside = [
    "cat docs/a.md", "cat docs/a.md docs/b.md", "cat -n docs/a.md docs/b.md", "cat .gitignore", "cat .gitignore docs/a.md", `cat ${join(root, "docs", "a.md")}`,
    "cat docs/inner-link.md", "head -n 3 docs/a.md", "tail -n 3 docs/a.md", "wc -l docs/a.md docs/b.md", "file docs/a.md", "stat docs/a.md",
    "sed -n 1p docs/a.md", "nl docs/a.md", "sha256sum docs/a.md", "find docs -name '*.md'", "ls docs", "ls -la docs", "ls -la", "cat docs/a.md | head -n 3",
    "rg -n needle docs/a.md", `cat ${pluginFile}`, `head -n 3 ${pluginFile}`,
  ];
  for (const command of inside) test(`admitted: ${command}`, () => assert.equal(admitted(command), true, command));
  test("an approved extra root (a session read root) admits its own file", () => {
    // A `..` spelling into an extra root stays refused by the passive-read policy itself (unchanged); the absolute spelling is the admitted one.
    assert.equal(admitted(`cat ${outsideFile}`, root, [neighbour]), true);
    assert.equal(admitted(`cat ${outsideFile}`, root, []), true);
  });
  test("a project root spelled through a link still admits its own files and the ordinary neighbour file, never a credential", () => {
    const linked = join(container, "linkroot");
    assert.equal(admitted("cat docs/a.md docs/b.md", linked), true);
    assert.equal(admitted("ls -la docs", linked), true);
    assert.equal(admitted("cat ../neighbour/index.html", linked), true);
    assert.equal(admitted("cat ../keys/id_rsa", linked), false);
  });
});

/** One payload per runner, built the way the runner's own adapter builds it (Antigravity through its real envelope normalizer). */
const ready = { projectDir: root, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };
const RUNNERS = {
  "claude Bash": (command) => ({ input: { tool_name: "Bash", tool_input: { command } }, deps: { ...ready, runner: "claude" } }),
  codex: (command) => ({ input: { tool_name: "Bash", tool_input: { command }, cwd: root }, deps: { ...ready, runner: "codex" } }),
  antigravity: (command) => {
    const normalized = normalizeAntigravityToolInput({ toolCall: { name: "run_command", args: { CommandLine: command, Cwd: root } } });
    return { input: antigravityGuardPayload({}, normalized, root), deps: { ...ready, runner: "antigravity", platform: "win32" } };
  },
};
const run = ({ input, deps }) => evaluateLifecycleReadyGuard(input, deps);
const codeOf = (result) => /\bGUARD-[A-Z0-9-]+/u.exec(String(result.stderr))?.[0] ?? "";
const describeResult = (result) => `exit ${result.exitCode} ${codeOf(result)}: ${String(result.stderr).slice(0, 300)}`;
const POWERSHELL_TOOL = (command, session = undefined) => ({ input: { tool_name: "PowerShell", tool_input: { command }, ...(session ? { session_id: session } : {}) }, deps: { ...ready, runner: "claude" } });

describe("through every runner an ordinary existing file outside the root is admitted (D96) and a credential file outside is refused; a file inside is admitted", () => {
  for (const [runnerName, build] of Object.entries(RUNNERS)) {
    for (const command of ["cat ../neighbour/index.html", `cat ${outsideFile}`, "cat docs/a.md ../neighbour/index.html", "head -n 2 ../neighbour/index.html"]) {
      test(`${runnerName}: ${command} is admitted`, () => {
        const result = run(build(command));
        assert.equal(result.exitCode, 0, describeResult(result));
      });
    }
    for (const command of ["cat ../keys/id_rsa", `cat ${outsideCredential}`]) {
      test(`${runnerName}: credential ${command} is refused`, () => {
        const result = run(build(command));
        assert.equal(result.exitCode, 2, describeResult(result));
      });
    }
    for (const command of ["cat docs/a.md docs/b.md", "cat docs/a.md", "ls -la docs", "cat docs/missing.md"]) {
      test(`${runnerName}: ${command} is admitted`, () => {
        const result = run(build(command));
        assert.equal(result.exitCode, 0, describeResult(result));
      });
    }
  }
  test("the PowerShell tool keeps its separately pinned host-visible rule for an exact existing path (unchanged, see hooks/guard-lifecycle-ready.test.mjs)", () => {
    const result = run(POWERSHELL_TOOL("Get-Content ../neighbour/index.html"));
    assert.equal(result.exitCode, 0, describeResult(result));
  });
});

describe("the names-only ls lane takes the long and the human-readable flags, and nothing recursive", () => {
  const namesOnly = (args) => grammar.isNamesOnlyLsArgs?.(args, root) === true;
  for (const args of [["-la", "docs"], ["-l", "docs"], ["-lh", "docs"], ["-lah", "docs"], ["-al", "docs"], ["-a", "-l", "docs"], ["-1", "docs"], ["-A", "docs"], ["-la", "--", "docs"], ["-la", "../neighbour"]]) {
    test(`admitted: ls ${args.join(" ")}`, () => assert.equal(namesOnly(args), true));
  }
  for (const args of [["-R", "docs"], ["-lR", "docs"], ["-laR", "docs"], ["-S", "docs"], ["--all", "docs"], ["-la"], ["-R", "../neighbour"], ["-l", "-l-", "docs"], ["-lx", "docs"]]) {
    test(`refused: ls ${args.join(" ")}`, () => assert.equal(namesOnly(args), false));
  }
});

describe("the PowerShell tool lists with Get-ChildItem -Force, searches one literal file with Select-String and never points at rg", () => {
  const verdict = (command) => run(POWERSHELL_TOOL(command)).exitCode;
  for (const command of ["Get-ChildItem -Force docs", "Get-ChildItem docs -Force", "Get-ChildItem -Force -Name docs", "Get-ChildItem -Force",
    "Select-String -Path docs/a.md -Pattern needle", "Select-String -Path ../neighbour/index.html -Pattern x", "Select-String -LiteralPath docs/a.md -Pattern needle -CaseSensitive", "Select-String -Path docs/a.md -Pattern needle -SimpleMatch"]) {
    test(`admitted: ${command}`, () => assert.equal(verdict(command), 0, command));
  }
  test("-Force changes nothing about WHICH paths are admitted: it has the verdict of the same listing without it", () => {
    for (const target of ["../neighbour", "docs", "docs/missing-dir"]) {
      assert.equal(verdict(`Get-ChildItem -Force ${target}`), verdict(`Get-ChildItem ${target}`), target);
    }
  });
  for (const command of ["Select-String -Path ../keys/id_rsa -Pattern x", "Select-String -Path docs/*.md -Pattern x",
    "Select-String -Path docs/a.md", "Select-String -Path docs/a.md -Pattern x -Include *.md", "Select-String -Path docs/a.md -Pattern x -Path docs/b.md",
    "Select-String -Path docs -Pattern x", "Get-ChildItem -Force -Force docs", "ls -R docs", "ls -la ../neighbour"]) {
    test(`refused: ${command}`, () => assert.equal(verdict(command), 2, command));
  }
  test("the refusal of an ls spelling names the PowerShell spelling and no rg", () => {
    const result = run(POWERSHELL_TOOL("ls -la docs"));
    assert.equal(result.exitCode, 2);
    assert.equal(codeOf(result), "GUARD-POWERSHELL-GRAMMAR");
    assert.match(String(result.stderr), /Get-ChildItem -Force docs/u);
  });
  test("the admitted-forms table names the two new forms and says rg is not on every PATH; every example of it is admitted", () => {
    const shapes = denials.POWERSHELL_ADMITTED_SHAPES ?? [];
    const text = shapes.map((entry) => `${entry.spelling}\n${entry.example}`).join("\n");
    assert.match(text, /Select-String/u);
    assert.match(text, /Get-ChildItem -Force/u);
    assert.match(text, /not on (?:every|the) .{0,40}PATH/u);
    for (const entry of shapes) {
      if (!/^(?:Get-ChildItem|Select-String)\b/u.test(entry.example)) continue;
      assert.equal(verdict(entry.example.replaceAll("<plugin-root>", ".")), 0, entry.example);
    }
  });
  test("a refused recursive grep of a tree is answered with a grep or rg spelling in the POSIX dialect and with none in the PowerShell dialect", () => {
    mkdirSync(join(root, "tree", ".git"), { recursive: true });
    writeFileSync(join(root, "tree", ".git", "config"), "x\n");
    writeFileSync(join(root, "tree", "f.txt"), "needle\n");
    assert.equal(recursiveGrepHint("grep -rn needle tree", root), "grep -rn needle tree --exclude-dir=.git", "default dialect unchanged");
    assert.equal(recursiveGrepHint("grep -rn needle tree", root, { dialect: "posix" }), "grep -rn needle tree --exclude-dir=.git");
    assert.equal(recursiveGrepHint("grep -rn needle tree", root, { dialect: "powershell" }), null);
  });
});

describe("a repeated refusal of the PowerShell tool prints the grammar table once per scope and keeps its one typed retry action", () => {
  test("first refusal prints the table, the second prints a pointer and the same retry action", () => {
    const session = "reads-root-ps-repeat";
    const first = run(POWERSHELL_TOOL("ls -R docs", session));
    const second = run(POWERSHELL_TOOL("ls -R src", session));
    assert.equal(first.exitCode, 2);
    assert.equal(second.exitCode, 2);
    // QG-04 (ADR-0128 D3): compact first PowerShell refusal points to obligations §1; repeat trims to the pointer and stays shorter.
    assert.match(String(first.stderr), /templates\/prompts\/agent-obligations\.md §1/u);
    assert.doesNotMatch(String(second.stderr), /templates\/prompts\/agent-obligations\.md §1/u);
    assert.match(String(second.stderr), /already printed on an earlier grammar refusal/u);
    assert.match(String(second.stderr), /Working example: /u);
    for (const text of [String(first.stderr), String(second.stderr)]) {
      const envelope = text.split("\n").find((line) => line.startsWith("{\"schema\":\"pipeline.guard-retry-actions.v1\""));
      assert.equal(JSON.parse(envelope).retryActions.length, 1);
    }
    assert.ok(String(second.stderr).length < String(first.stderr).length, "the repeat is shorter than the first compact refusal");
  });
});
