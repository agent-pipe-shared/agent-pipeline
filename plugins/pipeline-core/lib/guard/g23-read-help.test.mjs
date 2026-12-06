// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerTestCaseCompletion } from "../test-case-completion.mjs";
import { isBoundedSingleRg, parseGuardCommand } from "../../hooks/guard-command-grammar.mjs";
import { isSanctionedLifecycleCommand, SCRIPTS_ANSWERING_HELP, SCRIPTS_PRINTING_USAGE_ON_HELP, scriptHelpRefusalHint } from "./command-catalogue.mjs";
import { isMissingSingleReadTarget, readToolScopeVerdict } from "./read-scope.mjs";
import { isReadOnlyDiagnosticCommand } from "./shell-grammar.mjs";
import * as denials from "./grammar-denials.mjs";
import { evaluateLifecycleReadyGuard } from "./evaluate.mjs";
import { devPlanShellRefusalHit } from "./devplan-shell-lane.mjs";
import { blocked } from "./denial-route.mjs";

const script = fileURLToPath(new URL("../../scripts/po-human-approval.mjs", import.meta.url));
const fixtureBase = resolve("scratch");
const cases = [];
function test(name, run) { cases.push({ id: `G23C${String(cases.length + 1).padStart(3, "0")}`, name, run }); }

test("G23 bounded repeated rg globs preserve hidden and credential exclusions", () => {
  mkdirSync(fixtureBase, { recursive: true });
  // Restated 2026-11-02 (candidate 19, QG-04, own hunk; intent kept: a listing above the project root is refused): `ls -lh ../` is refused only when
  // the parent holds something the passive read policy refuses (a credential-named file), not because it is outside the root. The parent used to be the
  // repository's scratch folder, which holds such files in a long-used checkout and nothing in a fresh clone (green in one, red in the other). The
  // fixture now owns its parent and plants the credential-named file itself.
  const outer = mkdtempSync(join(fixtureBase, "g23-read-"));
  writeFileSync(join(outer, ".env"), "x\n");
  const root = join(outer, "project");
  mkdirSync(root);
  try {
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "a.md"), "safe\n");
    assert.equal(isBoundedSingleRg(["-n", "safe", "docs", "-g", "*.md", "-g", "*.txt"], root), true);
    // D232 restates this case (intent kept: a filter may only narrow): a NEGATED filter excludes and so only narrows, it is admitted;
    // every positive filter outside the closed extension grammar, a hidden name, a traversal and a path pattern stay refused.
    for (const good of ["!*.patch", "!*.min.js", "!**/*.log", "!node_modules", "!scratch/"]) {
      assert.equal(isBoundedSingleRg(["-l", "safe", "docs", "-g", "*.md", "-g", good], root), true, good);
    }
    assert.equal(isBoundedSingleRg(["safe", "docs", "--glob", "!*.patch"], root), true, "negated filter alone, long spelling");
    // PO tile answer 2026-11-01 (restated, intent kept: a filter stays a bounded basename filter): a positive `**/` basename filter and a multi-dot
    // extension (up to three literal segments) are admitted; they name the same files a basename glob already names at any depth.
    for (const good of ["**/*.md", "*.tar.gz", "**/*.d.ts", "**/*.test.mjs", "*.a.b.c"]) {
      assert.equal(isBoundedSingleRg(["safe", "docs", "-g", "*.md", "-g", good], root), true, good);
    }
    for (const bad of [".*", "../*.md", "scratch/*.md", "**/sub/*.md", "**/**/*.md", "**/*", "**/.*", "**/*.{md,txt}", "*.m*", "*.a.b.c.d", "!.*", "!../x", "!/abs", "!a/b", "!*.{md,txt}", "!", "!*", "!-x", "!*.a.b.c.d"]) {
      assert.equal(isBoundedSingleRg(["safe", "docs", "-g", "*.md", "-g", bad], root), false, bad);
    }
    assert.equal(isBoundedSingleRg(["safe", "docs", "-g", "*.md", "--pre", "run"], root), false);
    // D232 measured, not changed: the source grammar already admits `ls -l`, `-h` and their clusters on an admitted directory (the generic
    // read lane takes any flag); only a path outside the project root or a missing operand ends in a refusal. Pinned so it stays.
    for (const good of ["ls -lh docs", "ls -l docs", "ls -h docs", "ls -lah docs", "ls -1 docs", "ls -a docs"]) {
      assert.equal(isReadOnlyDiagnosticCommand(good, root), true, good);
    }
    // Restated by C73 R1 (S2 follow-up 3; intent kept: a credentials path is never listed). C72b G2b (D96) admits a NAMES-ONLY `ls` of a directory outside the root (it shows
    // names, sizes and times of what a plain listing already shows, nothing of the contents), so `ls -lh ../` is admitted even where the parent holds a credential-named file.
    // What stays refused is the credentials path itself: the credential-named file as an operand, and the host's credential directories and the home directory (the passive policy
    // refuses those by name, so the assertion holds on a host where they do not exist too).
    for (const good of ["ls -lh ../", "ls -lh ../project"]) {
      assert.equal(isReadOnlyDiagnosticCommand(good, root), true, `${good}: a names-only listing of an outside directory is admitted (D96)`);
    }
    for (const bad of ["ls -lh ../.env", "ls -lh ~/.ssh", "ls -lh ~/.aws", "ls -lh ~", "ls -lh ../project ~/.ssh", "ls -lh /etc/shadow"]) {
      assert.equal(isReadOnlyDiagnosticCommand(bad, root), false, `${bad}: a credentials path stays refused`);
    }
    // The full command line through the shell grammar: a negated filter in either spelling, and a positive one as before.
    for (const good of ["rg -l safe docs --glob '!*.patch'", "rg -l safe docs -g '!node_modules'", "rg -l safe docs -g '*.md'"]) {
      assert.equal(isReadOnlyDiagnosticCommand(good, root), true, good);
    }
  } finally { rmSync(outer, { recursive: true, force: true }); }
});

test("G23 exact source-owned PO help is a pure CLI route", () => {
  mkdirSync(fixtureBase, { recursive: true });
  const root = mkdtempSync(join(fixtureBase, "g23-help-"));
  try {
    for (const flag of ["--help", "-h"]) {
      assert.equal(isSanctionedLifecycleCommand(`node ${script} ${flag}`, root), true);
      const child = spawnSync(process.execPath, [script, flag], { cwd: root, encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      assert.match(child.stdout, /^Usage: po-human-approval\.mjs /u);
      assert.deepEqual(readdirSync(root), [], "help leaves the fixture root untouched");
    }
    assert.equal(isSanctionedLifecycleCommand(`node ${script} --help --directory /tmp`, root), false);
    assert.equal(isSanctionedLifecycleCommand(`node ${script} approve`, root), false);
    assert.equal(isSanctionedLifecycleCommand(`node ${join(root, "foreign.mjs")} --help`, root), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// One help question in its own empty directory, with a private home and only Node's own directory on PATH.
function askHelp(path, flag, root) {
  const dir = mkdtempSync(join(root, "run-"));
  const child = spawnSync(process.execPath, [path, flag], { cwd: dir, encoding: "utf8", timeout: 60000,
    env: { PATH: dirname(process.execPath), HOME: dir, USERPROFILE: dir, TMPDIR: dir, TEMP: dir, TMP: dir, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) } });
  return { status: child.status, stdout: child.stdout ?? "", stderr: child.stderr ?? "", left: readdirSync(dir) };
}

// PO 2026-11-09: `--help` on a plugin script is admitted in every lifecycle state, but only for a script that really answers it.
test("every plugin script with a help branch is admitted for its own flags and only prints its usage", () => {
  mkdirSync(fixtureBase, { recursive: true });
  const scriptsDir = fileURLToPath(new URL("../../scripts/", import.meta.url));
  // These two hand the flag to the Codex binary; they have no help branch of their own.
  const passesFlagOn = new Set(["codex-critic-isolation.mjs", "codex-isolation-control-decomposition.mjs"]);
  const isSplitHelper = (name) => /-(?:c34-\d+|support(?:-\d+)?|part-\d+|cli-support)\.mjs$/u.test(name);
  const scriptSourceWithParts = (name) => {
    const primary = readFileSync(join(scriptsDir, name), "utf8");
    const extras = [...primary.matchAll(/from\s+["'](\.\.?\/[^"']*support[^"']*\.mjs)["']/gu)]
      .map((match) => resolve(scriptsDir, match[1]))
      .map((target) => { try { return readFileSync(target, "utf8"); } catch { return ""; } });
    return [primary, ...extras].join("\n");
  };
  const withHelpBranch = readdirSync(scriptsDir).filter((name) => name.endsWith(".mjs") && !name.endsWith(".test.mjs") && !passesFlagOn.has(name)
    && !isSplitHelper(name) && /["']--help["']/u.test(scriptSourceWithParts(name)));
  assert.deepEqual(withHelpBranch.filter((name) => !SCRIPTS_ANSWERING_HELP.has(name)), [], "a script with a help branch belongs on the admitted list");
  assert.deepEqual([...SCRIPTS_ANSWERING_HELP.keys()].filter((name) => !withHelpBranch.includes(name)), [], "the admitted list names only scripts with a help branch");
  const root = mkdtempSync(join(fixtureBase, "g23-help-all-"));
  try {
    for (const [name, flags] of SCRIPTS_ANSWERING_HELP) {
      const path = join(scriptsDir, name);
      assert.equal(isSanctionedLifecycleCommand(`node ${path} --help --root x`, root), false, `${name} extra argument`);
      assert.equal(isSanctionedLifecycleCommand(`node ${path} -h`, root), flags.includes("-h"), `${name} short flag`);
      for (const flag of flags) {
        assert.equal(isSanctionedLifecycleCommand(`node ${path} ${flag}`, root), true, `${name} ${flag}`);
        const child = askHelp(path, flag, root);
        assert.equal(child.status, 0, `${name} ${flag}: ${child.stderr}`);
        assert.ok(child.stdout.trim().length > 0, `${name} ${flag} prints its usage`);
        assert.deepEqual(child.left, [], `${name} ${flag} writes nothing`);
      }
    }
    // No help branch, but `--help` is refused as an unknown argument and the refusal carries the usage: admitted for exactly that flag, proven here.
    for (const name of SCRIPTS_PRINTING_USAGE_ON_HELP) {
      assert.equal(SCRIPTS_ANSWERING_HELP.has(name), false, `${name} is on one list only`);
      const path = join(scriptsDir, name);
      assert.equal(isSanctionedLifecycleCommand(`node ${path} --help`, root), true, name);
      assert.equal(isSanctionedLifecycleCommand(`node ${path} -h`, root), false, `${name} short flag`);
      const child = askHelp(path, "--help", root);
      assert.ok(child.status !== 0 && child.status !== null, `${name}: exit ${child.status}`);
      assert.match(`${child.stdout}${child.stderr}`, /usage/iu, `${name} prints its usage`);
      assert.deepEqual(child.left, [], `${name} writes nothing`);
    }
    const running = "pipeline-start-preflight.mjs"; // on no list: no help branch of its own, so a help request is not admitted
    for (const refused of [`node ${join(scriptsDir, running)} --help`, `node ${join(root, "pipeline-state.mjs")} --help`,
      `node ${join(scriptsDir, "..", "scripts", running)} --help`]) {
      assert.equal(isSanctionedLifecycleCommand(refused, root), false, refused);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("G23 missing local targets are distinct from unknown grammar and protected paths", () => {
  mkdirSync(fixtureBase, { recursive: true });
  const root = mkdtempSync(join(fixtureBase, "g23-missing-"));
  const outside = mkdtempSync(join(fixtureBase, "g23-outside-"));
  try {
    mkdirSync(join(root, "docs"));
    mkdirSync(join(root, "vault"));
    symlinkSync(outside, join(root, "alias"), "dir");
    const parse = command => parseGuardCommand(command, root, { platform: "linux" });
    for (const command of ["cat docs/absent.md", "rg -n needle docs/absent.md", "grep needle docs/absent.md"]) {
      assert.equal(isMissingSingleReadTarget(parse(command), root), true, command);
    }
    for (const command of ["rg --column needle docs/absent.md", "cat vault/id_rsa", "cat ../absent.md", "cat docs/*.md", "cat docs/../missing.md", "cat alias/missing.md"]) {
      assert.equal(isMissingSingleReadTarget(parse(command), root), false, command);
    }
    // QG-04 restated (G20-67, 2026-11-08): a native Read of a missing in-root file is an existence probe and is admitted (it reads
    // nothing; the host reports the missing file). The distinctions above are unchanged, and a missing path behind a link that leaves
    // the project is still refused.
    const native = readToolScopeVerdict({ tool_name: "Read", tool_input: { file_path: join(root, "docs", "absent.md") } }, root, {});
    assert.equal(native.exitCode, 0, native.stderr);
    const linked = readToolScopeVerdict({ tool_name: "Read", tool_input: { file_path: join(root, "alias", "missing.md") } }, root, {});
    assert.equal(linked.exitCode, 2, "a missing path whose existing ancestor leaves the project stays refused");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

// C18-8 (AC-239): refusal texts that cost a consumer run time name the working alternative, and every example printed is one the guard admits.
test("C18-8 refusal texts carry one working example per refused shape, each admitted by the guard itself", () => {
  mkdirSync(fixtureBase, { recursive: true });
  const root = mkdtempSync(join(fixtureBase, "c18-8-"));
  try {
    mkdirSync(join(root, "docs"));
    mkdirSync(join(root, "scratch"));
    mkdirSync(join(root, "plugins", "pipeline-core", "lib"), { recursive: true });
    writeFileSync(join(root, "docs", "a.md"), "safe\n");
    writeFileSync(join(root, "plugins", "pipeline-core", "lib", "git-cmd.test.mjs"), "\n");
    const ready = { requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };
    const run = (tool_name, tool_input) => evaluateLifecycleReadyGuard({ tool_name, tool_input }, { projectDir: root, ...ready });
    // (c) `cd <dir> && node --test ... | tail`: refused with the same code, and the text names the one-command-per-call alternative.
    const refused = run("Bash", { command: "cd plugins/pipeline-core && node --test lib/git-cmd.test.mjs | tail -20" });
    assert.equal(refused.exitCode, 2);
    assert.match(refused.stderr, /GUARD-PARSE-UNSUPPORTED/u);
    // QG-04 (ADR-0128 D3): compact first refusal points to obligations §1 and still prints the working alternative example.
    assert.match(refused.stderr, /templates\/prompts\/agent-obligations\.md §1/u);
    assert.ok(denials.GRAMMAR_CD_TEST_ALTERNATIVE_EXAMPLE, "the alternative example is exported");
    assert.ok(refused.stderr.includes(denials.GRAMMAR_CD_TEST_ALTERNATIVE_EXAMPLE), "the printed text carries the example");
    assert.equal(run("Bash", { command: denials.GRAMMAR_CD_TEST_ALTERNATIVE_EXAMPLE }).exitCode, 0, "the example is admitted by the guard");
    // (d) GUARD-READ-TARGET for a glob read names an admitted way; the way named is admitted.
    const glob = run("Glob", { pattern: "../*", path: root });
    assert.equal(glob.exitCode, 2);
    assert.match(glob.stderr, /GUARD-READ-TARGET:/u);
    assert.match(glob.stderr, /exact file path/u);
    assert.match(glob.stderr, /Read/u);
    assert.equal(run("Read", { file_path: join(root, "docs", "a.md") }).exitCode, 0);
    // (d) GUARD-POWERSHELL-GRAMMAR: one working example per refused shape; every example admitted.
    const shapes = denials.POWERSHELL_GRAMMAR_EXAMPLES;
    for (const key of ["literal", "newItem", "contentWrite", "read"]) {
      assert.ok(typeof shapes[key] === "string", key);
      assert.equal(run("PowerShell", { command: shapes[key] }).exitCode, 0, `${key}: ${shapes[key]}`);
    }
    for (const [command, key] of [["Get-Content a.md; Get-Content b.md", "literal"], ["New-Item -Path docs/x -ItemType Directory", "newItem"],
      ["Set-Content -Path docs/x.txt -Value hi", "contentWrite"], ["Get-Content -Foo bar baz", "read"], ["Remove-Item docs/a.md", "literal"]]) {
      const result = run("PowerShell", { command });
      assert.equal(result.exitCode, 2, command);
      assert.match(result.stderr, /GUARD-POWERSHELL-GRAMMAR/u, command);
      // C71 K (W-T11): the example also rides in the typed retryActions envelope as ONE action (a refusal never ends in an empty list); folded into the existing assertion site.
      const envelope = result.stderr.split("\n").find((line) => line.startsWith("{\"schema\":\"pipeline.guard-retry-actions.v1\""));
      assert.ok(result.stderr.includes(shapes[key]) && JSON.parse(envelope ?? "{}").retryActions?.length === 1, `${command}: names the ${key} example and carries one typed retry action`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C72 W1-G (AC-264 closest, Spec unchanged; intake rows C23, C38, C15, B31): a refusal names the token that caused it and the real target, a repeated listing refusal is short,
// and the admitted scratch script cannot read outside the project root. One governed fixture with the dev-plan gate on, with or without an active feature.
const W1G_READY = { requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };
function w1gFixture({ feature = true, gate = true } = {}) {
  mkdirSync(fixtureBase, { recursive: true });
  const root = mkdtempSync(join(fixtureBase, "c72-w1g-"));
  for (const dir of ["docs", ".claude", ".agent-pipeline", "scratch"]) mkdirSync(join(root, dir));
  writeFileSync(join(root, "docs", "a.md"), "alpha beta\n");
  writeFileSync(join(root, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({ schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-09-29T00:00:00.000Z" }));
  if (gate) writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
  if (gate) writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify(feature
    ? { schema: "pipeline.state.v0", activeFeature: { id: "f", planPath: ".claude/plans/f.md", phase: "design" }, planApproved: false }
    : { schema: "pipeline.state.v0" }));
  const run = (command, extra = {}, dependencies = {}) => evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command }, ...extra }, { projectDir: root, ...W1G_READY, ...dependencies });
  return { root, run };
}

test("C72 W1-G (C23): a command the parser denies names the token at which it gave up, under the same code", () => {
  const { root, run } = w1gFixture({ gate: false }); // the dev-plan lane would speak first on a redirect, which is a write
  try {
    for (const [command, element] of [
      ['rg -n "alpha|beta$" docs/a.md', /Rejected element: a "\$" inside the double-quoted word "alpha\|beta\$"/u],
      ['rg -n "alpha|`beta`" docs/a.md', /Rejected element: a "`" inside the double-quoted word "alpha\|`beta`"/u],
      ["rg -n (alpha|beta) docs/a.md", /Rejected element: the unquoted "\("/u],
      ["rg -n 'alpha|beta docs/a.md", /Rejected element: an unterminated single quote starting at "'alpha\|beta docs\/a\.md"/u],
      ["rg -n alpha docs/a.md &", /Rejected element: the operator "&"/u],
      ["rg -n alpha docs/a.md || echo no", /Rejected element: the operator "\|\|"/u],
      ["rg -n alpha docs/a.md; rg -n beta docs/a.md", /Rejected element: the operator ";"/u],
      ["rg -n alpha $HOME", /Rejected element: the variable expansion "\$HOME"/u],
      ["rg -n alpha docs/a.md | ", /Rejected element: the operator "\|" with no command after it/u],
      ["| rg -n alpha docs/a.md", /Rejected element: the operator "\|" with no command before it/u],
      ["cat <<EOF", /Rejected element: the here-document operator "<<"/u],
      ["rg -n alpha docs/a.md >> out.txt", /Rejected element: the redirect operator ">>"/u],
      ["rg -n alpha docs/a.md >", /Rejected element: a redirect operator ">" with no file name after it/u],
      ["rg -n alpha docs/a.md 2>&1", /Rejected element: the redirect "2>&1"/u],
      ["rg -n alpha `echo docs`", /Rejected element: an unquoted backtick/u],
      ["rg -n alpha docs/a.md \\", /Rejected element: a trailing backslash/u],
      ["rg -n $'alpha' docs/a.md", /Rejected element: the ANSI-C quoted word/u],
    ]) {
      const refused = run(command);
      assert.equal(refused.exitCode, 2, command);
      assert.match(refused.stderr, /GUARD-PARSE-UNSUPPORTED/u, command);
      assert.match(refused.stderr, element, command);
    }
    const quoted = run('rg -n "alpha|beta$" docs/a.md');
    assert.ok(quoted.stderr.includes(": rg -n 'alpha|beta$' docs/a.md)"), "the single-quoted spelling of the same search rides along");
    assert.equal(run("rg -n 'alpha|beta$' docs/a.md").exitCode, 0, "and that spelling is admitted");
    assert.equal(run('rg -n "alpha|beta" docs/a.md').exitCode, 0, "a quoted alternation holding no dollar sign was never refused");
    assert.equal(run('rg -n "alpha|beta" docs/a.md 2>/dev/null').exitCode, 0, "the admitted stderr suppressor was never refused");
    // A long word is echoed bounded, and a command the tokenizer takes (`$PWD`) is not blamed for a token it accepts.
    assert.match(run(`rg -n "${"x".repeat(200)}$" docs/a.md`).stderr, /double-quoted word "x{60}\.\.\."/u);
    assert.doesNotMatch(run('rg -n "$PWD" docs/a.md ;').stderr, /"\$" inside the double-quoted word/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C72 W1-G (C38): the refusal of an inline interpreter program names the program, never an option as the file or as the product path", () => {
  for (const feature of [true, false]) {
    const { root, run } = w1gFixture({ feature });
    try {
      for (const command of ["python3 -c 'print(1)'", "python3 -W ignore -c 'print(1)'", "python3 -X dev -c 'print(1)'", "python3 -c 'print(1)' | head -3", "python -u -c 'print(1)'"]) {
        const refused = run(command);
        const where = `${command} (${feature ? "active feature" : "no feature"})`;
        assert.equal(refused.exitCode, 2, where);
        assert.doesNotMatch(refused.stderr, /File: -[A-Za-z]/u, `${where}: an option is never the file`);
        assert.doesNotMatch(refused.stderr, /"-[A-Za-z]" is a product path/u, `${where}: an option is never the product path`);
        assert.match(refused.stderr, /Inline interpreter program: this starts an inline interpreter program/u, where);
        assert.match(refused.stderr, feature ? /File: none \(the command runs inline code/u : /the inline program of `python3? -c` is treated as a product path/u, where);
      }
      assert.equal(run("python3 -c 'print(1)' > out.txt").exitCode, 2, "a real redirect target is still the named path");
      assert.match(run("python3 -c 'print(1)' > out.txt").stderr, /out\.txt/u);
      // C78 W5-1 (CLD17-5/6): compound read+write command stays refused by devPlanShellRefusalHit, names compound/unparseable command (never '"git" is a product path').
      assert.equal(devPlanShellRefusalHit("git status --short && git log -1", root, W1G_READY), null, "bounded read-only && chain stays admitted");
      const compound = devPlanShellRefusalHit("git status --short && rm scratch/probe.txt", root, W1G_READY);
      assert.equal(compound?.verdict, "block", `${feature ? "active feature" : "no feature"}: compound read+write command is refused`);
      assert.doesNotMatch(compound.reason, /"git" is a product path/u);
      assert.doesNotMatch(compound.reason, /File:\s*git\b/u);
      assert.match(compound.reason, /compound(?: or |\/)unparseable shell command/u);
      assert.match(compound.reason, feature ? /File: none \(compound\/unparseable shell command; candidate token 'git' could not be parsed safely\)/u : /run each command as its own tool call/u);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test("C72 W1-G (C15): after the first grammar refusal in a scope every listing code answers with its rejected element, the one-line rule and the pointer", () => {
  const { root, run } = w1gFixture({ gate: false });
  const commonDir = mkdtempSync(join(fixtureBase, "c72-w1g-common-"));
  try {
    const dependencies = { resolveGitCommonDirFn: () => commonDir };
    for (const [command, code] of [
      ["rg -n alpha docs/a.md || echo no", "GUARD-PARSE-UNSUPPORTED"],
      ["rg -n alpha|beta docs/a.md", "GUARD-OPERATOR-UNAPPROVED"],
      ["cat docs/a.md > out.txt", "GUARD-REDIRECT-UNAPPROVED"],
      ["rg --hidden alpha docs/a.md", denials.READ_COMMAND_UNSUPPORTED_CODE],
    ]) {
      const session = { session_id: `c72-w1g-${process.pid}-${code}` };
      const first = run(command, session, dependencies);
      const repeat = run(command, session, dependencies);
      assert.equal(first.exitCode, 2, command);
      assert.equal(repeat.exitCode, 2, command);
      assert.match(repeat.stderr, new RegExp(code, "u"), command);
      // QG-04 (ADR-0128 D3): compact first refusal replaces the full dump with the obligations §1 pointer; repeat shrinks further.
      assert.ok(first.stderr.includes("templates/prompts/agent-obligations.md §1"), `${command}: the first refusal points to obligations §1`);
      assert.ok(!repeat.stderr.includes("templates/prompts/agent-obligations.md §1"), `${command}: the repeat does not repeat the §1 pointer`);
      assert.match(repeat.stderr, /Admitted shapes most often needed: "rg -n needle probe\.txt"/u, `${command}: and still names a working form`);
      assert.match(repeat.stderr, /already printed on an earlier grammar refusal/u, `${command}: and the pointer`);
      assert.ok(repeat.stderr.length < first.stderr.length, `${command}: ${repeat.stderr.length} bytes against ${first.stderr.length}`);
      assert.equal(/Rejected element:/u.test(first.stderr), /Rejected element:/u.test(repeat.stderr), `${command}: the rejected element is kept`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(commonDir, { recursive: true, force: true }); }
});

test("C72 W1-G (B31): through the guard, `node scratch/<name>.mjs` that lists a directory outside the root is refused as a read, and one that reads inside the root is admitted", () => {
  for (const feature of [true, false]) {
    const { root, run } = w1gFixture({ feature });
    try {
      writeFileSync(join(root, "scratch", "ls.mjs"), "import { readdirSync } from \"node:fs\";\nconsole.log(readdirSync(\"/etc\"));\n");
      writeFileSync(join(root, "scratch", "home.mjs"), "import { readdirSync } from \"node:fs\";\nimport { homedir } from \"node:os\";\nimport { join } from \"node:path\";\nconsole.log(readdirSync(join(homedir(), \".ssh\")));\n");
      writeFileSync(join(root, "scratch", "ok.mjs"), "import { readdirSync } from \"node:fs\";\nconsole.log(readdirSync(\"docs\"));\n");
      for (const name of ["ls", "home"]) {
        const refused = run(`node scratch/${name}.mjs`);
        assert.equal(refused.exitCode, 2, `${name} (${feature ? "active feature" : "no feature"})`);
        assert.match(refused.stderr, /GUARD-DEVPLAN-SCRATCH-SCRIPT-READ-OUTSIDE-ROOT/u, name);
        assert.match(refused.stderr, /outside the project root/u, name);
        assert.match(refused.stderr, /native Read tool/u, name);
        assert.doesNotMatch(refused.stderr, /sign-intent|human-guard-override|planned/u, `${name}: no signature route is offered for a read`);
      }
      assert.match(run("node scratch/ls.mjs").stderr, /readdir\("\/etc"\)/u);
      assert.equal(run("node scratch/ok.mjs").exitCode, 0, "a script reading only inside the root stays admitted");
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

// C72 W4-G3 (G23C003 follow-up): commit-pipeline-owned and module-slice-proposal gained a help branch (W1-B): `--help` and `-h` alone print the usage, exit 0, write nothing.
// Appended last so the positional case ids G23C001..G23C009 (G23C001..G23C004 are registered in harness/verify-suites.json) keep their meaning.
test("C72 W4-G3: commit-pipeline-owned and module-slice-proposal answer both help flags and are on the answering list only", () => {
  mkdirSync(fixtureBase, { recursive: true });
  const scriptsDir = fileURLToPath(new URL("../../scripts/", import.meta.url));
  const root = mkdtempSync(join(fixtureBase, "g23-help-c003-"));
  try {
    for (const name of ["commit-pipeline-owned", "module-slice-proposal"]) {
      const file = `${name}.mjs`;
      assert.deepEqual(SCRIPTS_ANSWERING_HELP.get(file), ["--help", "-h"], `${file} is listed with both help flags`);
      assert.equal(SCRIPTS_PRINTING_USAGE_ON_HELP.has(file), false, `${file} left the printing-usage-on-refusal list`);
      for (const flag of ["--help", "-h"]) {
        assert.equal(isSanctionedLifecycleCommand(`node ${join(scriptsDir, file)} ${flag}`, root), true, `${file} ${flag} admitted`);
        const child = askHelp(join(scriptsDir, file), flag, root);
        assert.equal(child.status, 0, `${file} ${flag}: ${child.stderr}`);
        assert.match(child.stdout, new RegExp(`^usage: ${name}\\.mjs `, "u"), `${file} ${flag} prints its usage only`);
        assert.deepEqual(child.left, [], `${file} ${flag} writes nothing`);
      }
      assert.equal(isSanctionedLifecycleCommand(`node ${join(scriptsDir, file)} --help --root x`, root), false, `${file} extra argument`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C73 S2 (greenfield 070_15: `<pipeline script> --help` refused in draft). `--help` is read-only only for a script that answers it (running one that does not would start its main, so no wildcard over
// scripts/ is admitted). Every script under scripts/ is therefore measured here, for BOTH flags: it is admitted, or its refusal names the ONE admitted spelling, and that spelling is itself admitted.
// Appended last so the positional case ids keep their meaning (G23C011).
test("C73 S2: every plugin script answers --help or is refused with the one admitted spelling (head -n 40 <script>, or the flag it answers), and that spelling is admitted in every lifecycle state", () => {
  mkdirSync(fixtureBase, { recursive: true });
  const scriptsDir = fileURLToPath(new URL("../../scripts/", import.meta.url));
  const root = mkdtempSync(join(fixtureBase, "g23-help-c011-"));
  try {
    const names = readdirSync(scriptsDir).filter((name) => name.endsWith(".mjs") && !name.endsWith(".test.mjs"));
    assert.ok(names.length > 100, "the measured set is the whole scripts directory");
    let refusedWithSpelling = 0;
    for (const name of names) {
      const path = join(scriptsDir, name);
      for (const flag of ["--help", "-h"]) {
        const command = `node ${path} ${flag}`;
        if (isSanctionedLifecycleCommand(command, root)) continue;
        const hint = scriptHelpRefusalHint(command, root);
        assert.equal(typeof hint, "string", `${name} ${flag}: a refused help request carries the cause and the admitted spelling`);
        const spelling = hint.includes("head -n 40") ? `head -n 40 ${path}` : `node ${path} --help`;
        assert.match(hint, /not about the feature's lifecycle/u, `${name} ${flag}: the refusal says it is not a lifecycle refusal`);
        assert.equal(isReadOnlyDiagnosticCommand(spelling, root) || isSanctionedLifecycleCommand(spelling, root), true, `${name} ${flag}: the named spelling is admitted: ${spelling}`);
        refusedWithSpelling += 1;
      }
    }
    assert.ok(refusedWithSpelling > 0, "at least the scripts without a help branch are refused with a spelling");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C75 Z (AC-264 closest, Spec unchanged; Codex report #268): four probe scripts the Pipeline prints for an agent to run had no help of their own, so asking one for its usage either
// started its main (and answered a typed refusal or a JSON route) or was refused by the guard. One case per script: `--help` and `-h` alone print the usage and exit 0, write nothing,
// the script is on the answering list with both flags, and an extra argument is not admitted. Appended last so the positional case ids keep their meaning (G23C012..G23C015).
for (const name of ["browser-evidence-preflight", "codex-critic-launch-route", "codex-sandbox-preflight", "design-size-budget"]) {
  test(`C75 Z: ${name} answers both help flags with its usage and is on the answering list only`, () => {
    mkdirSync(fixtureBase, { recursive: true });
    const scriptsDir = fileURLToPath(new URL("../../scripts/", import.meta.url));
    const root = mkdtempSync(join(fixtureBase, "g23-help-c75z-"));
    try {
      const file = `${name}.mjs`;
      assert.deepEqual(SCRIPTS_ANSWERING_HELP.get(file), ["--help", "-h"], `${file} is listed with both help flags`);
      assert.equal(SCRIPTS_PRINTING_USAGE_ON_HELP.has(file), false, `${file} is on one list only`);
      for (const flag of ["--help", "-h"]) {
        assert.equal(isSanctionedLifecycleCommand(`node ${join(scriptsDir, file)} ${flag}`, root), true, `${file} ${flag} admitted`);
        const child = askHelp(join(scriptsDir, file), flag, root);
        assert.equal(child.status, 0, `${file} ${flag}: ${child.stderr}`);
        assert.match(child.stdout, new RegExp(`^usage: ${name}\\.mjs `, "u"), `${file} ${flag} prints its usage only`);
        assert.deepEqual(child.left, [], `${file} ${flag} writes nothing`);
      }
      assert.equal(isSanctionedLifecycleCommand(`node ${join(scriptsDir, file)} --help --root x`, root), false, `${file} extra argument`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

if (cases.length !== 15) throw new Error("G23 read/help case count drift");
registerTestCaseCompletion({ cases, fd: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD ?? "3"), maxBytes: 65536 });
