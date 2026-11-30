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

test("C49-2 two filters the grammar does not admit are named by value, and the refusal never says the directory is outside the project", () => withFixture(({ project }) => {
  const result = run("rg --files docs/adr --glob '0*.md' --glob '1*.md'", project);
  assert.equal(result.exitCode, 2, result.text);
  assert.match(result.text, /GUARD-READ-COMMAND-UNSUPPORTED/u);
  assert.match(result.text, /0\*\.md/u, result.text);
  assert.doesNotMatch(result.text, OUTSIDE_TEXT, result.text);
}));

test("C49-3 one admitted and one unadmitted filter: the unadmitted value is named, not the directory", () => withFixture(({ project }) => {
  const result = run("rg --files docs/adr --glob '*.md' --glob '**/0*.md'", project);
  assert.equal(result.exitCode, 2, result.text);
  assert.match(result.text, /\*\*\/0\*\.md/u, result.text);
  assert.doesNotMatch(result.text, OUTSIDE_TEXT, result.text);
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
