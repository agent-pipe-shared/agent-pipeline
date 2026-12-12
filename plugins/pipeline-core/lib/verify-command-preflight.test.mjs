// SPDX-License-Identifier: SUL-1.0
/**
 * verify-command-preflight.test.mjs -- C70 O (intake G3, AC-264): every route that records a verify command runs one shared check, and the
 * check sees the multi-path, flag-prefixed and package-script forms of `node --test <directory>` (Node 24: "Cannot find module").
 *
 * Case ids (the suite's case-completion row): VCP-01 .. VCP-11.
 * Run: node --test plugins/pipeline-core/lib/verify-command-preflight.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { uncoveredTestFilesWarning, verifyCommandConfigurationProblem } from "./verify-command-preflight.mjs";
import { runConfigureVerifyReplaceRoute } from "./verify-replacement.mjs";

function fixture(scripts = null) {
  const root = mkdtempSync(join(tmpdir(), "vcp-"));
  mkdirSync(join(root, "tests"), { recursive: true });
  mkdirSync(join(root, "other"), { recursive: true });
  writeFileSync(join(root, "tests", "a.test.mjs"), "// test\n");
  writeFileSync(join(root, "other", "b.test.mjs"), "// test\n");
  writeFileSync(join(root, "single.test.mjs"), "// test\n");
  if (scripts !== null) writeFileSync(join(root, "package.json"), `${JSON.stringify({ name: "fx", scripts }, null, 2)}\n`);
  return root;
}

const snapshot = (root) => JSON.stringify(readdirSync(root, { recursive: true }).sort().map((name) => {
  try { return [name, readFileSync(join(root, name), "utf8")]; } catch { return [name, null]; }
}));

test("VCP-01 the single-directory refusal keeps its text and names the per-test timeout spelling (C75 V, R-10), and files and globs still pass", () => {
  const root = fixture();
  try {
    // Restated under QG-04 (C75 V, R-10 rest): the first half is the unchanged text; the proposal now also names the same glob with `--test-timeout=120000`, so one hanging test fails fast with its own name.
    const expected = (command, dir) => `Error: --verify-command "${command}" passes a directory to \`node --test\`, which fails on Node 24 ("Cannot find module"). Use a glob or explicit test files instead, e.g. \`node --test "${dir}/**/*.test.mjs"\`; give the run a per-test timeout so one hanging test fails fast with its own name: \`node --test --test-timeout=120000 "${dir}/**/*.test.mjs"\`.`;
    assert.equal(verifyCommandConfigurationProblem("node --test tests/", root), expected("node --test tests/", "tests"));
    assert.equal(verifyCommandConfigurationProblem("node --test tests", root), expected("node --test tests", "tests"));
    assert.equal(verifyCommandConfigurationProblem('node --test "tests"', root), expected('node --test "tests"', "tests"));
    // Added after the first draft, with the red-first discipline kept: the original single-path spellings keep their verdict.
    assert.equal(verifyCommandConfigurationProblem("node --test tests\\", root), expected("node --test tests\\", "tests"));
    assert.equal(verifyCommandConfigurationProblem("node --test $DIR/", root), expected("node --test $DIR/", "$DIR"));
    assert.equal(verifyCommandConfigurationProblem("node.exe --test tests/", root), expected("node.exe --test tests/", "tests"));
    assert.equal(verifyCommandConfigurationProblem("node --test single.test.mjs", root), null);
    assert.equal(verifyCommandConfigurationProblem('node --test "tests/**/*.test.mjs"', root), null);
    // Restated under QG-04 (C90-3): bare `node --test` without a path or glob is now refused so scratch/ tests are not swept into Verify (covered in full by C90-3a).
    assert.match(verifyCommandConfigurationProblem("node --test", root), /scratch\//u);
    assert.match(verifyCommandConfigurationProblem("node scripts/verify-evidence-producer.mjs", root), /must name the project's own test command/u);
    assert.equal(verifyCommandConfigurationProblem(undefined, root), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("VCP-02 several path arguments: every directory argument is refused the same way, files pass", () => {
  const root = fixture();
  try {
    assert.match(verifyCommandConfigurationProblem("node --test tests other", root), /passes a directory to `node --test`.*node --test "tests\/\*\*\/\*\.test\.mjs"/u);
    assert.match(verifyCommandConfigurationProblem("node --test single.test.mjs other", root), /node --test "other\/\*\*\/\*\.test\.mjs"/u);
    assert.match(verifyCommandConfigurationProblem("node --test single.test.mjs other/", root), /node --test "other\/\*\*\/\*\.test\.mjs"/u);
    assert.equal(verifyCommandConfigurationProblem("node --test single.test.mjs tests/a.test.mjs other/b.test.mjs", root), null);
    assert.equal(verifyCommandConfigurationProblem('node --test single.test.mjs "other/**/*.test.mjs"', root), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("VCP-03 flags before the paths are skipped and the paths are still checked", () => {
  const root = fixture();
  try {
    assert.match(verifyCommandConfigurationProblem("node --test --test-reporter=spec tests", root), /passes a directory/u);
    assert.match(verifyCommandConfigurationProblem("node --test --test-reporter spec tests", root), /passes a directory/u);
    assert.match(verifyCommandConfigurationProblem("node --test --test-concurrency=1 --experimental-test-coverage tests other", root), /passes a directory/u);
    assert.match(verifyCommandConfigurationProblem("node --test -- tests", root), /passes a directory/u);
    assert.equal(verifyCommandConfigurationProblem("node --test --test-reporter=spec single.test.mjs", root), null);
    assert.equal(verifyCommandConfigurationProblem("node --test --test-reporter spec single.test.mjs", root), null);
    // Restated under QG-04 (C90-3): bare `node --test` with flags only (0 path/glob operands) is refused.
    assert.match(verifyCommandConfigurationProblem("node --test --test-reporter=spec", root), /scratch\//u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

for (const [id, command, scripts, name] of [
  ["npm test", "npm test", { test: "node --test tests" }, "test"],
  ["npm run <name>", "npm run unit", { unit: "node --test --test-reporter=spec tests other" }, "unit"],
  ["pnpm test", "pnpm test", { test: "node --test tests/" }, "test"],
  ["yarn test", "yarn test", { test: "node --test tests" }, "test"],
  ["pnpm run <name>", "pnpm run check", { check: "node --test tests" }, "check"],
  ["yarn run <name>", "yarn run check", { check: "node --test tests" }, "check"],
]) {
  test(`VCP-04 package-script indirection: ${id} naming a node --test directory script is refused with the script and the working spelling`, () => {
    const root = fixture(scripts);
    try {
      const problem = verifyCommandConfigurationProblem(command, root);
      assert.ok(problem !== null, `${command} must be refused`);
      assert.ok(problem.includes(`package.json script "${name}"`), problem);
      assert.ok(problem.includes(`\`${scripts[name]}\``), problem);
      assert.ok(problem.includes('node --test "tests/**/*.test.mjs"'), problem);
      // Restated under QG-04 (C75 V, R-10 rest): the proposal of the script repair names the per-test timeout spelling next to the plain glob.
      assert.ok(problem.includes('node --test --test-timeout=120000 "tests/**/*.test.mjs"'), problem);
      assert.ok(problem.includes("Node 24"), problem);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

test("VCP-05 package-script forms that are fine or undecidable pass unchanged", () => {
  const fine = fixture({ test: "node --test single.test.mjs", glob: 'node --test "tests/**/*.test.mjs"', chained: "node --test tests && echo done", nested: "npm run test", other: "vitest run", noeq: 7 });
  try {
    for (const command of ["npm test", "npm run glob", "npm run chained", "npm run nested", "npm run other", "npm run missing", "npm run noeq", "npm test -- --foo", "npm run", "npm install", "npm"]) {
      assert.equal(verifyCommandConfigurationProblem(command, fine), null, command);
    }
  } finally { rmSync(fine, { recursive: true, force: true }); }
  const none = fixture();
  try { assert.equal(verifyCommandConfigurationProblem("npm test", none), null, "no package.json"); } finally { rmSync(none, { recursive: true, force: true }); }
  const broken = fixture();
  writeFileSync(join(broken, "package.json"), "{ not json");
  try { assert.equal(verifyCommandConfigurationProblem("npm test", broken), null, "unparsable package.json"); } finally { rmSync(broken, { recursive: true, force: true }); }
  const noScripts = fixture();
  writeFileSync(join(noScripts, "package.json"), JSON.stringify({ name: "x" }));
  try { assert.equal(verifyCommandConfigurationProblem("npm test", noScripts), null, "no scripts member"); } finally { rmSync(noScripts, { recursive: true, force: true }); }
});

test("VCP-06 every other form passes unchanged (the preflight never refuses what it cannot decide)", () => {
  const root = fixture();
  try {
    // Restated under QG-04 (C86): nonexistent extensionless targets (like "ghost-dir") are now refused in VCP-11; nonexistent files WITH an extension ("tests/future.test.mjs") still pass.
    for (const command of ["pytest tests", "go test ./...", "cargo test", "make test", "node --test tests && echo ok", "node --test tests | cat", "node --test $DIR",
      "node --test `ls`", "node --test tests; true", "node --test tests > out.txt", "node scripts/run-tests.mjs tests", "node --test tests/future.test.mjs", ""]) {
      assert.equal(verifyCommandConfigurationProblem(command, root), null, JSON.stringify(command));
    }
    // A flag the check does not know, written without `=`, may take the next word as its value: that word is never read as a path.
    for (const command of ["node --test --watch-path other single.test.mjs", "node --test --cpu-prof-dir tests single.test.mjs", "node --test --report-dir other tests/a.test.mjs"]) {
      assert.equal(verifyCommandConfigurationProblem(command, root), null, command);
    }
    assert.equal(verifyCommandConfigurationProblem("node --test tests", undefined), null, "no project root: only a trailing slash is decidable");
    assert.match(verifyCommandConfigurationProblem("node --test tests/", undefined), /passes a directory/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("VCP-07 the preflight writes nothing and runs nothing", () => {
  const root = fixture({ test: "node --test tests", marker: "node -e \"require('fs').writeFileSync('ran.txt','x')\"" });
  try {
    const before = snapshot(root);
    for (const command of ["npm test", "npm run marker", "node --test tests other", "node --test --test-reporter=spec tests"]) verifyCommandConfigurationProblem(command, root);
    assert.equal(snapshot(root), before);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function replaceRoute(root, command) {
  const calls = [];
  const lines = [];
  const original = console.error;
  console.error = (...args) => { lines.push(args.join(" ")); };
  let result;
  try {
    result = runConfigureVerifyReplaceRoute({ dir: root, rest: ["--verify-command", command, "--by", "po"], base: {}, now: () => new Date().toISOString(), deps: {} }, {
      scriptPath: "pipeline-state.mjs",
      criticalProofRefusalHint: () => "",
      criticalProofWaiverFor: () => ({ waived: false, code: null }),
      parseExactFlags: (rest) => { const value = {}; for (let i = 0; i < rest.length; i += 2) value[rest[i].slice(2)] = rest[i + 1]; return { ok: true, value }; },
      isBlank: (value) => typeof value !== "string" || value.trim() === "",
      classifyVerifyCommand: () => "configured",
      derivePlanLifecycle: () => { calls.push("derivePlanLifecycle"); return { ok: false, code: "STUB-LIFECYCLE" }; },
      isLateVerifyRecoveryLifecycle: () => false,
    });
  } finally { console.error = original; }
  return { result, lines: lines.join("\n"), calls };
}

test("VCP-08 the ADR-0100 replacement route runs the check before anything else and refuses a directory form", () => {
  const root = fixture();
  try {
    const refused = replaceRoute(root, "node --test tests other");
    assert.equal(refused.result, 2);
    assert.match(refused.lines, /passes a directory to `node --test`/u);
    assert.deepEqual(refused.calls, [], "the refusal comes before the lifecycle and the test run");
    const control = replaceRoute(root, "node --test single.test.mjs");
    assert.equal(control.result, 2);
    assert.match(control.lines, /STUB-LIFECYCLE/u, "a decidable-good command continues past the preflight");
    assert.deepEqual(control.calls, ["derivePlanLifecycle"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("VCP-09 the replacement route refuses an npm test indirection whose script passes a directory", () => {
  const root = fixture({ test: "node --test tests" });
  try {
    const refused = replaceRoute(root, "npm test");
    assert.equal(refused.result, 2);
    assert.match(refused.lines, /package\.json script "test"/u);
    assert.deepEqual(refused.calls, []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("VCP-10 the first-route state writer no longer carries its own copy of the check", () => {
  const source = readFileSync(new URL("../scripts/pipeline-state-c34-13.mjs", import.meta.url), "utf8");
  assert.ok(/from "\.\.\/lib\/verify-command-preflight\.mjs"/u.test(source), "the writer imports the shared preflight");
  assert.ok(!/NODE_TEST_SINGLE_ARG_RE/u.test(source), "the old single-argument pattern is gone");
  assert.equal([...source.matchAll(/verifyCommandConfigurationProblem\(/gu)].length, 2, "the set-phase route and the configure-verify route");
});

test("VCP-11 (AC-264, C86): greenfield dir without tests/ refuses extensionless directory-like targets while passing extensions, globs, variables, and existing plain files", () => {
  const root = mkdtempSync(join(tmpdir(), "vcp-greenfield-"));
  try {
    writeFileSync(join(root, "plain-file"), "");
    writeFileSync(join(root, "package.json"), `${JSON.stringify({ name: "gf", scripts: { test: "node --test tests" } }, null, 2)}\n`);
    for (const cmd of ["node --test tests", "node --test src/tests", "node --test ghost-dir", "node --test ghost-dir other-ghost"]) {
      const problem = verifyCommandConfigurationProblem(cmd, root);
      assert.ok(problem !== null, `${cmd} must be refused`);
      assert.match(problem, /Cannot find module/u);
      assert.match(problem, /Node 24/u);
    }
    const npmProblem = verifyCommandConfigurationProblem("npm test", root);
    assert.ok(npmProblem !== null, "npm test must be refused");
    assert.match(npmProblem, /Cannot find module/u);
    assert.match(npmProblem, /Node 24/u);
    // Restated under QG-04 (C90-3): bare `node --test` is no longer accepted (covered in C90-3a).
    for (const okCmd of ['node --test "tests/**/*.test.mjs"', "node --test tests/future.test.mjs", "node --test $DIR", "node --test plain-file"]) {
      assert.equal(verifyCommandConfigurationProblem(okCmd, root), null, okCmd);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C90-3a (AC-264): bare node --test without an explicit path or glob is refused directly and through package.json scripts while scoped forms stay accepted", () => {
  const root = fixture({ test: "node --test", unit: "node --test --test-reporter=spec", scoped: 'node --test "tests/**/*.test.mjs"' });
  try {
    for (const cmd of ["node --test", "node --test --test-reporter=spec", "node --test --test-reporter spec", "node.exe --test", "npm test", "npm run unit", "pnpm test", "yarn test"]) {
      const problem = verifyCommandConfigurationProblem(cmd, root);
      assert.ok(problem !== null, `${cmd} must be refused`);
      assert.match(problem, /^Error: --verify-command /u, cmd);
      assert.match(problem, /scratch\//u, cmd);
      assert.ok(problem.includes('node --test "tests/**/*.test.mjs"'), problem);
      assert.ok(problem.includes('node --test --test-timeout=120000 "tests/**/*.test.mjs"'), problem);
    }
    for (const okCmd of ['node --test "tests/**/*.test.mjs"', "node --test tests/a.test.mjs", "node --test --test-reporter=spec single.test.mjs", "npm run scoped"]) {
      assert.equal(verifyCommandConfigurationProblem(okCmd, root), null, okCmd);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("AC-264 C101-C: uncoveredTestFilesWarning flags missed test files, skips ignored dirs, and caps display at 8 paths", () => {
  const root = fixture({
    all: 'node --test "**/*.test.mjs"',
    partial: 'node --test "tests/**/*.test.mjs"',
  });
  try {
    mkdirSync(join(root, "tests", "nested"), { recursive: true });
    writeFileSync(join(root, "tests", "nested", "deep.test.mjs"), "// test\n");
    for (const ignored of [".git", "node_modules", "scratch", "audit-bundles", "specs", "evidence", "dist", "coverage", ".claude", ".codex", ".gemini"]) {
      mkdirSync(join(root, ignored), { recursive: true });
      writeFileSync(join(root, ignored, "ignored.test.mjs"), "// ignored\n");
    }

    assert.equal(uncoveredTestFilesWarning('node --test "**/*.test.mjs"', root), null);
    assert.equal(uncoveredTestFilesWarning("npm run all", root), null);
    assert.equal(uncoveredTestFilesWarning('node --test "tests/**/*.test.mjs" "other/*.test.mjs" single.test.mjs', root), null);
    assert.equal(uncoveredTestFilesWarning("pytest tests", root), null);
    assert.equal(uncoveredTestFilesWarning("node --test", root), null);
    assert.equal(uncoveredTestFilesWarning('node --test "tests/**/*.test.mjs" && echo ok', root), null);

    const missed = uncoveredTestFilesWarning('node --test "tests/*.test.mjs"', root);
    assert.ok(missed !== null, "partial glob must warn on missed files");
    assert.deepEqual(missed.uncovered, ["other/b.test.mjs", "single.test.mjs", "tests/nested/deep.test.mjs"]);
    assert.match(missed.warning, /3/u);
    assert.match(missed.warning, /other\/b\.test\.mjs/u);
    assert.match(missed.warning, /tests\/nested\/deep\.test\.mjs/u);

    const viaPkg = uncoveredTestFilesWarning("npm run partial", root);
    assert.ok(viaPkg !== null);
    assert.deepEqual(viaPkg.uncovered, ["other/b.test.mjs", "single.test.mjs"]);

    for (let i = 1; i <= 10; i += 1) {
      writeFileSync(join(root, "other", `extra-${String(i).padStart(2, "0")}.test.ts`), "// ts test\n");
    }
    const capped = uncoveredTestFilesWarning('node --test "tests/**/*.test.mjs"', root);
    assert.ok(capped !== null);
    assert.equal(capped.uncovered.length, 12);
    assert.match(capped.warning, /\(\+4 more\)/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
