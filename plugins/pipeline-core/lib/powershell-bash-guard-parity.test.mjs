// SPDX-License-Identifier: SUL-1.0
// C19C-W169 (E7 PowerShell part, W4, W5 of the native Windows runs; AC-108 binding): the PowerShell dialect of guard-lifecycle-ready gives the same
// verdict as the Bash grammar for every command shape both dialects can express, every PowerShell refusal names an admitted alternative, and the
// native read refusal states which roots are protected. Fixtures are the exact commands the Windows run reported.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { evaluateLifecycleReadyGuard } from "./guard/evaluate.mjs";
import { ADMITTED_GRAMMAR_SHAPES } from "./guard/grammar-denials.mjs";
import * as denials from "./guard/grammar-denials.mjs";
import { isReadOnlyDiagnosticCommand } from "./guard/shell-grammar.mjs";
import { HUMAN_OVERRIDE_SCRIPT, PIPELINE_STATE_SCRIPT } from "./guard/constants.mjs";
import { ProjectOnboardingReadyError } from "./project-onboarding-ready-gate.mjs";

const pluginRoot = dirname(dirname(PIPELINE_STATE_SCRIPT));
const scripts = (name) => join(pluginRoot, "scripts", name);
const READY = () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" });
const NOT_READY = () => { throw new ProjectOnboardingReadyError("PORG-NOT-READY", "not ready", { intent: "session", lifecycleStatus: "partial" }); };

function withRoot(body) {
  mkdirSync(resolve("scratch"), { recursive: true });
  const root = mkdtempSync(join(resolve("scratch"), "w169-"));
  try {
    mkdirSync(join(root, "docs"));
    mkdirSync(join(root, "project"));
    writeFileSync(join(root, "docs", "a.md"), "safe\n");
    writeFileSync(join(root, "probe.txt"), "needle\n");
    writeFileSync(join(root, "project", "pipeline.json"), "{}\n");
    const run = (tool_name, tool_input, ready = READY) => evaluateLifecycleReadyGuard(
      { tool_name, tool_input }, { projectDir: root, requireProjectOnboardingReadyFn: ready });
    const ps = (command, ready) => run("PowerShell", { command }, ready);
    return body({ root, run, ps });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

// One row per shape of ADMITTED_GRAMMAR_SHAPES (same order). A shape the PowerShell dialect must refuse says why; the walk fails when a shape is added
// to the Bash table without a row here, so the two dialects cannot drift apart silently.
const SHAPE_DISPOSITION = [
  // E7 (9b0935da5): the PowerShell tool admits a single read-only rg exactly like the Bash grammar, so the plain-singleton shape is admitted in both dialects.
  // cat, head, tail, wc, stat and the other coreutils singletons are not PowerShell commands; reads there are Get-Content, Get-ChildItem or the native
  // Read, Glob and Grep tools. The git part of this shape is walked by the git cases below.
  { bashOnly: "cat, head, tail, wc, stat and the other coreutils singletons are not PowerShell commands (a read-only rg is admitted, E7)", psExitCode: 0 },
  { bashOnly: "a PowerShell pipeline passes objects, not text; the dialect admits no pipe at all" },
  { bashOnly: "a PowerShell pipeline passes objects, not text; the dialect admits no pipe at all" },
  { bashOnly: "a PowerShell pipeline passes objects, not text; the dialect admits no pipe at all" },
  { bashOnly: "a PowerShell pipeline passes objects, not text; the dialect admits no pipe at all" },
  { bashOnly: "the dialect admits one literal command per call (the one literal $env: assignment folded into it is the single exception)" },
  // C21 (AC-108): the table example is a grep context read; grep and ls are not PowerShell commands and stay refused there. The read-only rg forms of the
  // same row (rg --files, rg -C N) are admitted by the dialect like Bash (E7); the C21 case below asserts both halves.
  { bashOnly: "grep and ls are not PowerShell commands (the rg forms of the row are admitted by the dialect, E7)" },
  { bashOnly: "a dollar sign is refused outright in the dialect, quoted or not, because PowerShell expands it" },
  // C73 G7a (9th row, blob-hash pipeline from C73 R1/S7c): a pipe, and git cat-file | sha256sum is a Bash pipeline of text.
  { bashOnly: "a PowerShell pipeline passes objects, not text; the dialect admits no pipe at all" },
];

test("every shape of the Bash grammar table has a disposition, and a Bash-only shape is refused by the PowerShell dialect", () => withRoot(({ root, ps }) => {
  assert.equal(SHAPE_DISPOSITION.length, ADMITTED_GRAMMAR_SHAPES.length, "a shape was added to or removed from ADMITTED_GRAMMAR_SHAPES without a row here");
  ADMITTED_GRAMMAR_SHAPES.forEach((shape, index) => {
    assert.equal(isReadOnlyDiagnosticCommand(shape.example, root), true, `Bash admits its own example: ${shape.example}`);
    assert.equal(typeof SHAPE_DISPOSITION[index].bashOnly, "string");
    const expected = SHAPE_DISPOSITION[index].psExitCode ?? 2;
    assert.equal(ps(shape.example).exitCode, expected, expected === 2 ? `Bash-only shape stays refused: ${shape.example}` : `shape the PowerShell dialect admits like Bash: ${shape.example}`);
  });
}));

// C21 (AC-108): the listing and context forms a worker tries first are named in the printed grammar, every printed example is admitted by Bash, and the
// PowerShell dialect gives the verdict it always gave (it admits a read-only rg like Bash, and none of grep or ls, which are not PowerShell commands).
test("C21 the printed grammar names rg --files, the grep and rg context flags and the ls listing flags; each printed example is admitted by Bash and judged by PowerShell as before", () => withRoot(({ root, ps }) => {
  const printed = denials.GRAMMAR_DENIAL_REMEDY.join("\n");
  for (const needle of ["rg --files", "-A N", "-B N", "-C N", "\"ls\" with -l -a -R -1 -h"]) assert.ok(printed.includes(needle), `the grammar text names ${needle}`);
  const listing = ADMITTED_GRAMMAR_SHAPES.filter((shape) => /rg --files/u.test(shape.spelling));
  assert.ok(listing.length >= 1, "a shape row names the listing and context forms");
  for (const shape of listing) assert.equal(isReadOnlyDiagnosticCommand(shape.example, root), true, shape.example);
  for (const command of ["grep -n -C 5 needle probe.txt", "grep -C5 needle probe.txt", "ls -la docs", "ls -R docs", "rg --files docs", "rg -n -C 2 needle probe.txt"]) {
    assert.equal(isReadOnlyDiagnosticCommand(command, root), true, `Bash admits ${command}`);
  }
  for (const command of ["grep -n -C 5 needle probe.txt", "ls -la docs", "ls -R docs"]) assert.equal(ps(command).exitCode, 2, `PowerShell keeps refusing ${command}`);
  for (const command of ["rg --files docs", "rg -n -C 2 needle probe.txt"]) assert.equal(ps(command).exitCode, 0, `PowerShell admits the read-only rg ${command}`);
}));

// C66 TC1 (T19, AC-175): a repeat grammar refusal said only "already printed" and was retried blind. It now also prints two or three admitted shapes
// (a short list, never the table), each one admitted by the guard itself, and keeps the pointer sentence the refusal pins read.
test("T19 a repeat grammar refusal prints two or three admitted shapes next to the already-printed pointer, never the full table", () => withRoot(({ root }) => {
  const short = denials.GRAMMAR_DENIAL_REMEDY_SHORT.join("\n");
  assert.match(short, /already printed on an earlier grammar refusal in this context window/u);
  const candidates = [...new Set(ADMITTED_GRAMMAR_SHAPES.map((shape) => shape.example))];
  // a quoted match: an example that is only the prefix of another printed example is not a second shape
  const shown = candidates.filter((example) => short.includes(`"${example}"`));
  assert.ok(shown.length >= 2 && shown.length <= 3, `two or three quoted admitted shapes, saw ${JSON.stringify(shown)}`);
  for (const example of shown) assert.equal(isReadOnlyDiagnosticCommand(example, root), true, `a printed repeat shape is admitted: ${example}`);
  assert.ok(short.length < denials.GRAMMAR_DENIAL_REMEDY.join("\n").length / 2, "the repeat form stays a short list, not the full table");
}));

test("read-only git observations get the Bash verdict in the PowerShell dialect, mutating git stays refused", () => withRoot(({ root, ps }) => {
  const mustBeAdmitted = ["git status", "git status --short", "git log", "git log -n 5 --oneline", "git diff --stat", "git diff", "git show HEAD",
    "git rev-parse HEAD", "git ls-files", "git describe", "git for-each-ref", "git branch --show-current", "git tag --list", "git remote -v", "git stash list"];
  const mustBeRefused = ["git commit -m x", "git push", "git add -A", "git reset --hard", "git checkout main", "git fetch", "git stash drop",
    "git branch -D x", "git config user.name x", "git diff --output=out.txt", "git -C .. status", "git status; git log", "git log | head -5"];
  for (const command of [...mustBeAdmitted, ...mustBeRefused]) {
    const expected = mustBeAdmitted.includes(command);
    if (!command.includes(";") && !command.includes("|")) assert.equal(isReadOnlyDiagnosticCommand(command, root), expected, `the Bash grammar verdict this case relies on: ${command}`);
    assert.equal(ps(command).exitCode, expected ? 0 : 2, command);
  }
}));

test("one literal $env: assignment is folded into the one command after it, nothing else is", () => withRoot(({ ps }) => {
  const preflight = "node \"$env:PIPELINE_PLUGIN_ROOT/scripts/pipeline-start-preflight.mjs\"";
  assert.equal(ps(`$env:PIPELINE_PLUGIN_ROOT = "${pluginRoot}"; ${preflight}`).exitCode, 0);
  assert.equal(ps(`$env:PIPELINE_PLUGIN_ROOT = '${pluginRoot}'; ${preflight}`).exitCode, 0);
  assert.equal(ps(`$env:PIPELINE_PLUGIN_ROOT="${pluginRoot}";${preflight}`).exitCode, 0);
  for (const refused of [
    `$env:PATH = "${pluginRoot}"; node "${scripts("pipeline-start-preflight.mjs")}"`,
    `$env:PIPELINE_PLUGIN_ROOT = "${join(pluginRoot, "..")}"; ${preflight}`,
    `$env:PIPELINE_PLUGIN_ROOT = "$env:HOME"; ${preflight}`,
    `$env:PIPELINE_PLUGIN_ROOT = "${pluginRoot}"; ${preflight}; Remove-Item docs/a.md`,
    `$env:PIPELINE_PLUGIN_ROOT = "${pluginRoot}"; Remove-Item docs/a.md`,
    `$env:PIPELINE_PLUGIN_ROOT = "${pluginRoot}"; $env:OTHER = "x"; ${preflight}`,
    `$env:PIPELINE_PLUGIN_ROOT = "${pluginRoot}"`,
  ]) assert.equal(ps(refused).exitCode, 2, refused);
}));

test("sanctioned scripts: --help and the plan, inspect and binding verbs are admitted in a ready session, mutating verbs never", () => withRoot(({ ps }) => {
  const state = (...args) => `node ${PIPELINE_STATE_SCRIPT} ${args.join(" ")}`.trim();
  const admittedWhenReady = [
    state("inspect"), state("--help"), state("continuity-authority-revision-plan", "--help"), state("continuity-result-bootstrap-plan"),
    state("continuity-authority-revision-plan", "--proposal-file", "scratch/p.json"),
    `node ${scripts("dispatch-briefing.mjs")} binding --dispatch-id C19C-X --item some-item --agent-type goldfish-deep --model-id claude-sonnet-5-5 --check lib/x.test.mjs`,
    `node ${scripts("dispatch-briefing.mjs")} --help`, `node ${HUMAN_OVERRIDE_SCRIPT} --help`,
    state("approve-plan", "--help"), // C73 G7a: admitted on purpose since C72b G1 (PIPELINE_STATE_HELP_VERBS); it prints the usage and never runs the verb
  ];
  for (const command of admittedWhenReady) assert.equal(ps(command).exitCode, 0, command);
  // readiness is what differs: the Bash grammar table admits `pipeline-state inspect` and `pipeline-state --help` before readiness too (and so does the
  // dialect, through the same isSanctionedLifecycleCommand); every other route above exists only in a ready session
  // QG-04 restated (PO 2026-11-09): a sanctioned script's --help is admitted before onboarding too; a verb's own --help stays ready-only.
  // C73 G7a: the C72b G1 admission of a pipeline-state verb's own --help (PIPELINE_STATE_HELP_VERBS) holds in every lifecycle state, so approve-plan --help is admitted before readiness as well.
  const beforeReadiness = [state("inspect"), state("--help"), `node ${scripts("dispatch-briefing.mjs")} --help`, `node ${HUMAN_OVERRIDE_SCRIPT} --help`, state("approve-plan", "--help")];
  for (const command of beforeReadiness) assert.equal(ps(command, NOT_READY).exitCode, 0, `not ready: ${command}`);
  for (const command of admittedWhenReady.filter((entry) => !beforeReadiness.includes(entry))) assert.equal(ps(command, NOT_READY).exitCode, 2, `not ready: ${command}`);
  for (const refused of [
    state("configure-verify", "--verify-command", "\"node --test\""), state("approve-push", "--commit", "abc"), state("approve-plan"),
    state("continuity-authority-revision-apply"), state("continuity-result-bootstrap-apply"),
    `node ${scripts("foreign.mjs")} --help`, `node ${join("docs", "a.md")} --help`, `node ${scripts("dispatch-briefing.mjs")} build --dispatch-id x`,
    `node ${PIPELINE_STATE_SCRIPT} inspect | Out-String`, `node ${PIPELINE_STATE_SCRIPT} --help $env:HOME`,
  ]) assert.equal(ps(refused).exitCode, 2, refused);
}));

test("every PowerShell grammar refusal names the admitted alternative for the shape it refused, and every printed alternative is admitted", () => withRoot(({ ps }) => {
  const shapes = denials.POWERSHELL_ADMITTED_SHAPES ?? [];
  assert.ok(shapes.length >= 7, "the dialect publishes its admitted forms as one table");
  const rendered = (text) => text.replaceAll("<plugin-root>", pluginRoot);
  for (const shape of shapes) assert.equal(ps(rendered(shape.example)).exitCode, 0, `the table example is admitted: ${shape.example}`);
  const fixtures = [
    [`$env:PIPELINE_PLUGIN_ROOT = "${join(pluginRoot, "..")}"; node "$env:PIPELINE_PLUGIN_ROOT/scripts/pipeline-start-preflight.mjs"`, /\$env:PIPELINE_PLUGIN_ROOT = ".*"; node "\$env:PIPELINE_PLUGIN_ROOT\/scripts\/pipeline-start-preflight\.mjs"/u],
    [`node ${PIPELINE_STATE_SCRIPT} configure-verify --verify-command "node --test"`, /Working example: node "[^"]*pipeline-state\.mjs" --help/u],
    [`node ${scripts("dispatch-briefing.mjs")} build --dispatch-id x`, /Working example: node "[^"]*dispatch-briefing\.mjs" --help/u],
    ["git commit -m x", /git status --short/u],
    ["git push", /git status --short/u],
    ["Remove-Item docs/a.md", /Get-Content docs\/a\.md/u],
  ];
  for (const [command, expected] of fixtures) {
    const result = ps(command);
    assert.equal(result.exitCode, 2, command);
    assert.match(result.stderr, /GUARD-POWERSHELL-GRAMMAR/u, command);
    assert.match(result.stderr, expected, `${command}\n${result.stderr}`);
    const printed = result.stderr.split("\n").map((line) => /^Working example: (.*)$/u.exec(line)?.[1] ?? /^\s+e\.g\. (.*)$/u.exec(line)?.[1]).filter(Boolean);
    // QG-04 (ADR-0128 D3): compact PowerShell grammar refusal prints its working example and points to templates/prompts/agent-obligations.md §1 instead of dumping the full table.
    assert.ok(printed.length >= 1, `the refusal prints its working example\n${result.stderr}`);
    assert.match(result.stderr, /templates\/prompts\/agent-obligations\.md §1/u, `${command}: points to obligations §1`);
    for (const example of printed) assert.equal(ps(example).exitCode, 0, `the alternative printed for ${command} is admitted: ${example}`);
  }
}));

test("a native read of a project directory that is not a protected root states what is protected and which spelling is admitted", () => withRoot(({ root, run, ps }) => {
  // QG-04 restated (PO 2026-11-10): native Grep on a non-hidden project directory is admitted like rg; a hidden one stays refused and carries the text.
  assert.equal(run("Grep", { pattern: "x", path: join(root, "project") }).exitCode, 0);
  mkdirSync(join(root, ".hidden"));
  const grep = run("Grep", { pattern: "x", path: join(root, ".hidden") });
  assert.equal(grep.exitCode, 2);
  assert.match(grep.stderr, /GUARD-READ-TARGET:/u);
  assert.match(grep.stderr, /Protected roots:/u, grep.stderr);
  assert.match(grep.stderr, /\.ssh/u);
  assert.match(grep.stderr, /secret-named/u);
  assert.match(grep.stderr, /not a protected root/u, grep.stderr);
  assert.match(grep.stderr, /Glob/u);
  assert.match(grep.stderr, /exact file/u);
  // QG-04 restated in place (C21, AC-108): `**/*` over a contained, non-hidden SUBDIRECTORY is now admitted (the one-level `*` always was), so this case no
  // longer refuses it. The refusal whose text it reads is the same listing over the project root, which holds hidden directories and stays refused; the
  // subdirectory form is asserted admitted on the line after the refusal's own assertions.
  const glob = run("Glob", { pattern: "**/*", path: root });
  assert.equal(glob.exitCode, 2);
  assert.match(glob.stderr, /GUARD-READ-TARGET:/u);
  assert.match(glob.stderr, /literal non-credential extension/u, glob.stderr);
  assert.match(glob.stderr, /Protected roots:/u);
  assert.equal(run("Glob", { pattern: "**/*", path: join(root, "project") }).exitCode, 0);
  assert.equal(run("Grep", { pattern: "x", path: join(root, "project", "pipeline.json") }).exitCode, 0);
  assert.equal(run("Glob", { pattern: "*.json", path: join(root, "project") }).exitCode, 0);
  // the PowerShell read refusal says the same, and the project-relative directory read itself is admitted
  assert.equal(ps("Get-ChildItem project").exitCode, 0);
  assert.equal(ps("Get-ChildItem -Name project").exitCode, 0);
  const refused = ps("Get-Content ~/.ssh/id_rsa");
  assert.equal(refused.exitCode, 2);
  assert.match(refused.stderr, /GUARD-READ-TARGET/u);
  assert.match(refused.stderr, /Protected roots:/u, refused.stderr);
  assert.match(refused.stderr, /Get-Content docs\/a\.md|Get-Content -LiteralPath docs\/a\.md/u);
}));

// C75 E2 (GW-9, greenfield 070_15, Claude on Windows; PO tile "hard stop"): Claude Code without a detected Git Bash offers only the PowerShell tool. The PowerShell lane admits read-only git and a few read-only
// Pipeline verbs, so the session did ~30 minutes of design work and ended at the first commit. The stop lives in the PowerShell lane (the one place that sees the tool name; the start preflight cannot see
// which tools the session has): a Claude PowerShell call on win32 before the start is ready is refused with the exact repair, unless CLAUDE_CODE_GIT_BASH_PATH already names an existing file.
const GW9_BASH = "D:\\Tools\\Git\\bin\\bash.exe";
const GW9_GIT = "D:\\Tools\\Git\\ucrt64\\bin\\git.exe";
const gw9 = (extra = {}) => ({ runner: "claude", platform: "win32", env: { PATH: "C:\\Windows\\System32;D:\\Tools\\Git\\ucrt64\\bin" }, existsFn: (path) => [GW9_BASH, GW9_GIT].includes(path), ...extra });
const gw9Call = (root, command, deps, ready = NOT_READY) => evaluateLifecycleReadyGuard({ tool_name: "PowerShell", tool_input: { command } }, { projectDir: root, requireProjectOnboardingReadyFn: ready, ...deps });

test("C75-E2 GW-9: a Claude PowerShell call on Windows before the start is ready is stopped with the exact CLAUDE_CODE_GIT_BASH_PATH repair, probed from the git on PATH", () => withRoot(({ root }) => {
  for (const command of [`node "${scripts("pipeline-start-preflight.mjs")}"`, "node --version", "Get-ChildItem -Force docs"]) {
    const stopped = gw9Call(root, command, gw9());
    assert.equal(stopped.exitCode, 2, command);
    assert.match(stopped.stderr, /GUARD-CLAUDE-BASH-TOOL-MISSING/u, command);
    assert.match(stopped.stderr, /Bash tool/u);
    assert.match(stopped.stderr, /new Claude session/u);
    assert.match(stopped.stderr, /settings/u);
    // The printed settings line is JSON: it parses back to the probed path (<git root>\bin\bash.exe of the git on PATH), backslashes escaped.
    const line = /("env": \{ "CLAUDE_CODE_GIT_BASH_PATH": "(?:[^"\\]|\\.)*" \})/u.exec(stopped.stderr);
    assert.ok(line, `the exact settings line is printed: ${stopped.stderr}`);
    assert.equal(JSON.parse(`{${line[1]}}`).env.CLAUDE_CODE_GIT_BASH_PATH, GW9_BASH);
  }
  // The default Git for Windows install is probed too; with nothing found the line names the placeholder, still the same setting.
  const standard = "C:\\Program Files\\Git\\bin\\bash.exe";
  const found = gw9Call(root, "node --version", gw9({ env: { PATH: "C:\\Windows\\System32", ProgramFiles: "C:\\Program Files" }, existsFn: (path) => path === standard }));
  assert.equal(JSON.parse(`{${/("env": \{ "CLAUDE_CODE_GIT_BASH_PATH": "(?:[^"\\]|\\.)*" \})/u.exec(found.stderr)[1]}}`).env.CLAUDE_CODE_GIT_BASH_PATH, standard);
  const none = gw9Call(root, "node --version", gw9({ env: { PATH: "C:\\Windows\\System32" }, existsFn: () => false }));
  assert.equal(none.exitCode, 2);
  assert.match(none.stderr, /"CLAUDE_CODE_GIT_BASH_PATH": "<path of bash\.exe/u);
}));

test("C75-E2 GW-9: the stop never fires where Bash is known or the call is not the Claude Windows start", () => withRoot(({ root }) => {
  // A valid CLAUDE_CODE_GIT_BASH_PATH: Claude Code has its Bash tool; the PowerShell call is judged by the ordinary lane.
  assert.equal(gw9Call(root, "node --version", gw9({ env: { PATH: "", CLAUDE_CODE_GIT_BASH_PATH: GW9_BASH } })).exitCode, 0);
  // A ready start, another runner, another platform and a session with no runner: the ordinary lane.
  assert.equal(gw9Call(root, "node --version", gw9(), READY).exitCode, 0);
  for (const deps of [gw9({ runner: "codex" }), gw9({ platform: "linux" }), gw9({ runner: undefined })]) assert.equal(gw9Call(root, "node --version", deps).exitCode, 0, JSON.stringify(Object.keys(deps)));
  // A configured path that does not exist is no Bash: the stop still fires and names the repair.
  const stale = gw9Call(root, "node --version", gw9({ env: { PATH: "C:\\Windows\\System32;D:\\Tools\\Git\\ucrt64\\bin", CLAUDE_CODE_GIT_BASH_PATH: "D:\\gone\\bash.exe" } }));
  assert.equal(stale.exitCode, 2);
  assert.match(stale.stderr, /GUARD-CLAUDE-BASH-TOOL-MISSING/u);
}));

test("C91-G1: unquoted git log --format=...(trailers) names the single-quoted remediation", () => withRoot(({ root, run }) => {
  const refused = run("Bash", { command: "git log --format=%H%(trailers) -n 1" });
  assert.equal(refused.exitCode, 2);
  assert.match(refused.stderr, /GUARD-PARSE-UNSUPPORTED/u);
  assert.match(refused.stderr, /single-quote git log format strings/u);
  assert.match(refused.stderr, /--format=%H %an %ae%n%\(trailers\)/u);
}));

test("C91-G2: leading ./ in-root Globs are admitted and READY PowerShell admits diagnostic plugin scripts while keeping sanctioned mutators refused", () => withRoot(({ root, run, ps }) => {
  assert.equal(run("Glob", { pattern: "./docs/*.md", path: root }).exitCode, 0, "./docs/*.md admitted");
  assert.equal(run("Glob", { pattern: "./project/*", path: root }).exitCode, 0, "./project/* admitted");
  assert.equal(run("Glob", { pattern: "./.git/*", path: root }).exitCode, 2, "hidden ./.git/* stays refused");
  assert.equal(ps(`node "${scripts("usage-ledger.mjs")}" --help`).exitCode, 0, "READY PowerShell admits diagnostic plugin script");
  assert.equal(ps(`node "${scripts("architecture-boundary-check.mjs")}" --root "${root}"`).exitCode, 0, "READY PowerShell admits architecture-boundary-check.mjs");
  assert.equal(ps(`node "${scripts("pipeline-state.mjs")}" configure-verify --verify-command "node --test"`).exitCode, 2, "sanctioned mutating verb stays refused in PowerShell");
}));
