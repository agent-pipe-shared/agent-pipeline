// SPDX-License-Identifier: SUL-1.0
// C72 W3-G2 (intake finding C49, AC-264 binding): an `rg` search with filename filters over a directory INSIDE the project is admitted, and when such a
// search is refused anyway the refusal says why and never claims the directory is outside the project. A filter over a directory OUTSIDE the project
// keeps its own refusal and its own text. Every case runs through the real guard (evaluateLifecycleReadyGuard); nothing under test is mocked.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateLifecycleReadyGuard } from "../../hooks/guard-lifecycle-ready.mjs";

const SCRATCH_ROOT = fileURLToPath(new URL("../../../../scratch/", import.meta.url));
const OUTSIDE_TEXT = /not for a directory outside it/u;

function fixture() {
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  const base = realpathSync(mkdtempSync(join(SCRATCH_ROOT, "c49-")));
  const project = join(base, "project");
  mkdirSync(join(project, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(project, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({
    schema: "pipeline.onboarding-consent-marker.v1",
    status: "consent-given-onboarding-incomplete",
    consentGivenAt: "2026-09-29T00:00:00.000Z",
  }));
  mkdirSync(join(project, "docs", "adr"), { recursive: true });
  writeFileSync(join(project, "docs", "adr", "0001-a.md"), "# a\n");
  mkdirSync(join(project, "plugins", "core"), { recursive: true });
  writeFileSync(join(project, "plugins", "core", "x.mjs"), "export {};\n");
  const outside = join(base, "outside");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "note.md"), "# n\n");
  return { base, project, outside };
}

const withFixture = (fn) => {
  const paths = fixture();
  try { return fn(paths); } finally { rmSync(paths.base, { recursive: true, force: true }); }
};
const run = (command, project) => {
  const r = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, { projectDir: project });
  return { exitCode: r.exitCode, text: String(r.stderr ?? "") };
};
const fwd = (p) => p.replaceAll("\\", "/");

test("C49-1 bounded filename filters over a directory inside the project are admitted, relative or absolute", () => withFixture(({ project }) => {
  for (const command of [
    "rg --files docs/adr --glob '*.md'",
    "rg --files docs/adr -g '*.md'",
    "rg -n needle docs/adr -g '*.md'",
    "rg --files plugins/core -g '*.mjs' -g '!*.test.mjs'",
    "rg --files docs/adr --glob '*.md' --glob '*.json'",
    `rg --files ${fwd(join(project, "docs", "adr"))} --glob '*.md'`,
    "rg -l needle docs/adr -g '*.md' | head -5",
  ]) {
    const result = run(command, project);
    assert.equal(result.exitCode, 0, `${command}\n${result.text}`);
  }
}));

// C72 W4-G3 (C49 widening), restated: C49-2 and C49-3 used `0*.md`, `1*.md` and `**/0*.md` as their example of an UNADMITTED filter. The briefed widening
// admits exactly those bounded in-project basename globs, so the cases keep their point (an unadmitted value is named by value, never blamed on the
// directory) with values that are still refused: a traversal glob (`../*.md`, `/etc/*.md`) and a path-segment glob (`docs/*.md`).
test("C49-2 two filters the grammar does not admit are named by value, and the refusal never says the directory is outside the project", () => withFixture(({ project }) => {
  const result = run("rg --files docs/adr --glob '../*.md' --glob '/etc/*.md'", project);
  assert.equal(result.exitCode, 2, result.text);
  assert.match(result.text, /GUARD-READ-COMMAND-UNSUPPORTED/u);
  assert.match(result.text, /\.\.\/\*\.md/u, result.text);
  assert.doesNotMatch(result.text, OUTSIDE_TEXT, result.text);
}));

test("C49-3 one admitted and one unadmitted filter: the unadmitted value is named, not the directory", () => withFixture(({ project }) => {
  const result = run("rg --files docs/adr --glob '*.md' --glob 'docs/*.md'", project);
  assert.equal(result.exitCode, 2, result.text);
  assert.match(result.text, /docs\/\*\.md/u, result.text);
  assert.doesNotMatch(result.text, OUTSIDE_TEXT, result.text);
}));

test("C49-6 (C72 W4-G3) a bounded basename glob with a leading or inner literal part ('0*.md', '*.test.mjs') is admitted for rg and grep inside the project", () => withFixture(({ project }) => {
  for (const command of [
    "rg --files docs/adr --glob '0*.md'",
    "rg --files docs/adr --glob '0*.md' --glob '1*.md'",
    "rg -n needle docs/adr -g '0*.md'",
    "rg -n needle docs/adr -g '**/0*.md'",
    "rg --files plugins/core -g '*.test.mjs'",
    "rg --files plugins/core -g 'x*.mjs' -g '!y*.mjs'",
    "rg --files docs/adr -g 'a*-*.md'",
    "rg -l needle docs/adr -g '0*.md' | head -5",
    "grep -rn needle docs/adr --include='0*.md' --exclude-dir=.git",
    "grep -rn needle docs/adr --include='*.test.mjs' --exclude-dir=.git",
  ]) {
    const result = run(command, project);
    assert.equal(result.exitCode, 0, `${command}\n${result.text}`);
  }
}));

test("C49-7 (C72 W4-G3) a glob that traverses, names a path, a hidden name or a class stays refused, and so does any filter over a directory outside the project", () => withFixture(({ project, outside }) => {
  for (const glob of ["../*.md", "/etc/*.md", "docs/../*.md", "..*", "0*/*.md", ".*.md", ".*", "{a,b}*.md", "[0-9]*.md", "?*.md", "w130*", "README.md", "0**.md", "*0*0*0*0.md", "-*.md"]) {
    const result = run(`rg --files docs/adr -g '${glob}'`, project);
    assert.equal(result.exitCode, 2, `rg -g '${glob}' must stay refused\n${result.text}`);
    const grepResult = run(`grep -rn needle docs/adr --include='${glob}' --exclude-dir=.git`, project);
    assert.equal(grepResult.exitCode, 2, `grep --include='${glob}' must stay refused\n${grepResult.text}`);
  }
  assert.equal(run(`rg --files ${PLUGIN_LIB} -g '0*.md'`, project).exitCode, 2, "a widened glob over the approved directory outside the project is still refused");
  assert.equal(run(`rg -n needle ${fwd(outside)} -g '0*.md'`, project).exitCode, 2, "an absolute directory outside the project");
  assert.equal(run("rg -n needle ../outside -g '0*.md'", project).exitCode, 2, "a relative directory outside the project");
}));

// The one directory outside the project a read may name is the Pipeline plugin's own tree; a filter over it stays refused, because it would make the
// directory boundary selective (guard-command-grammar-core.mjs, hasExternalRecursiveGlobTarget).
const PLUGIN_LIB = fwd(fileURLToPath(new URL("../", import.meta.url)));

test("C49-4 a filter over an approved directory outside the project stays refused, with the text that is true for that case", () => withFixture(({ project }) => {
  assert.equal(run(`rg --files ${PLUGIN_LIB}`, project).exitCode, 0, "the unfiltered listing of the approved directory is admitted");
  const result = run(`rg --files ${PLUGIN_LIB} -g '*.mjs'`, project);
  assert.equal(result.exitCode, 2, result.text);
  assert.match(result.text, /GUARD-READ-COMMAND-UNSUPPORTED/u);
  assert.match(result.text, OUTSIDE_TEXT, result.text);
}));

test("C49-5 two admitted filters are blamed only for the directory outside the project, never for the same filters inside it", () => withFixture(({ project }) => {
  const result = run(`rg --files ${PLUGIN_LIB} -g '*.md' -g '*.mjs'`, project);
  assert.equal(result.exitCode, 2, result.text);
  assert.match(result.text, OUTSIDE_TEXT, result.text);
  const inside = run("rg --files docs/adr -g '*.md' -g '*.mjs'", project);
  assert.equal(inside.exitCode, 0, inside.text);
}));

test("C101-E negated directory-tree and literal-filename exclusion globs are admitted over an in-project directory, while unsafe negated or positive forms stay refused", () => withFixture(({ project }) => {
  for (const command of [
    "rg --files . -g '!scratch/**'",
    "rg -n needle . -g '!audit-bundles/**'",
    "rg --files . -g '!docs/adr/**'",
    "rg -n needle . -g '!report.md'",
    "rg --files . -g '!package-lock.json'",
    "rg -n needle . -g '!**/report.md'",
    "rg -n needle . -g '!**/*.min.js'",
    "rg --files docs/adr -g '!scratch/**' -g '!report.md'",
  ]) {
    const result = run(command, project);
    assert.equal(result.exitCode, 0, `${command}\n${result.text}`);
  }
  for (const glob of ["!../*", "!docs/../**", "!.*", "!.git/**", "!.env", "!/etc/**", "![a-z]*", "!{a,b}", "scratch/**", "report.md"]) {
    const result = run(`rg --files docs/adr -g '${glob}'`, project);
    assert.equal(result.exitCode, 2, `rg -g '${glob}' must stay refused\n${result.text}`);
  }
}));
