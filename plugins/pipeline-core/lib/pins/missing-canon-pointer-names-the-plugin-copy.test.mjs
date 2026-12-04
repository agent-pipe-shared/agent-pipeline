// SPDX-License-Identifier: SUL-1.0
// C20 w252 (G20-9, Codex greenfield 2026-11-07): Goldfish children in a consumer project read `templates/prompts/agent-obligations.md`
// and `templates/prompts/goldfish-task.md` at the project path, were refused with GUARD-READ-TARGET-MISSING ("check the spelling or
// create it first") and then went looking for the plugin copy. Canon pointers mean the repository file when it exists, else the plugin's
// own copy. The refusal now names that copy. The read itself stays refused; only the text changes.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { missingProjectTargetDenialText, pluginCopyOfMissingProjectPath } from "../guard/read-scope.mjs";
import { readToolScopeVerdict } from "../guard/read-scope.mjs";
import { evaluateLifecycleReadyGuard } from "../../hooks/guard-lifecycle-ready.mjs";

function fixture(fn) {
  const base = mkdtempSync(join(tmpdir(), "c20-w252-g20-9-"));
  const project = join(base, "project");
  const plugin = join(base, "plugin");
  mkdirSync(join(project, "templates"), { recursive: true });
  mkdirSync(join(plugin, "templates", "prompts"), { recursive: true });
  writeFileSync(join(plugin, "templates", "prompts", "agent-obligations.md"), "# obligations\n");
  try { return fn({ project, plugin }); } finally { rmSync(base, { recursive: true, force: true }); }
}

test("a missing project path the plugin ships is named with the plugin copy", () => fixture(({ project, plugin }) => {
  const expected = join(plugin, "templates", "prompts", "agent-obligations.md");
  assert.equal(pluginCopyOfMissingProjectPath("templates/prompts/agent-obligations.md", project, [plugin]), expected);
  assert.equal(pluginCopyOfMissingProjectPath(join(project, "templates", "prompts", "agent-obligations.md"), project, [plugin]), expected, "absolute spelling inside the project");
  const text = missingProjectTargetDenialText("templates/prompts/agent-obligations.md", project, [plugin]);
  assert.match(text, /^BLOCKED \(guard-lifecycle-ready, plugin pipeline-core\): GUARD-READ-TARGET-MISSING: /u, "same code and prefix as before");
  assert.ok(text.includes(expected), text);
  assert.doesNotMatch(text, /check the spelling/u);
}));

test("anything the plugin does not ship keeps the previous text", () => fixture(({ project, plugin }) => {
  mkdirSync(join(plugin, "templates", "prompts", "dir.md"));
  for (const raw of [
    "templates/prompts/goldfish-task.md", // not shipped in this fixture plugin
    "templates/prompts/dir.md", // a directory, not a file
    "templates/../templates/prompts/agent-obligations.md", // dot segment
    ".claude/agent-obligations.md", // hidden segment
    "", // empty
    join(project, "..", "plugin", "templates", "prompts", "agent-obligations.md"), // outside the project
  ]) {
    assert.equal(pluginCopyOfMissingProjectPath(raw, project, [plugin]), null, raw);
    // C75 E2 (R-20) restated (QG-04): the old closing sentence "check the spelling or create it first" told a READ to create the file; it now says the read can follow the step that creates it.
    assert.equal(missingProjectTargetDenialText(raw, project, [plugin]),
      "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-READ-TARGET-MISSING: the target does not exist inside the project (nothing to read at that path); if a step you have not run yet creates it, read it after that step; otherwise check the spelling.\n", raw);
  }
}));

test("a linked plugin entry is not offered as the copy", (t) => fixture(({ project, plugin }) => {
  const target = join(plugin, "templates", "prompts", "agent-obligations.md");
  const linked = join(plugin, "templates", "prompts", "linked.md");
  try { symlinkSync(target, linked, "file"); } catch (error) { t.skip(`host cannot create a file link (${error?.code ?? "unknown"})`); return; }
  assert.equal(pluginCopyOfMissingProjectPath("templates/prompts/linked.md", project, [plugin]), null);
}));

// G20-67 (Antigravity greenfield 2026-11-08, Claude triage run): an existence probe of a missing in-root path was refused, so the agent
// re-spelled a harmless read. A missing in-root path with no plugin copy is now admitted (it reads nothing; the host reports the missing
// file); a canon pointer the plugin ships keeps the refusal that names the copy (the test below), and hidden or outside paths stay refused.
test("G20-67: a Read of a missing in-root path that the plugin does not ship is admitted as an existence probe", () => fixture(({ project }) => {
  for (const raw of [join(project, "docs", "not-yet-written.md"), join(project, "templates", "notes.md")]) {
    const verdict = readToolScopeVerdict({ tool_name: "Read", tool_input: { file_path: raw } }, project, {});
    assert.equal(verdict.exitCode, 0, `${raw}: ${verdict.stderr}`);
  }
  const hidden = readToolScopeVerdict({ tool_name: "Read", tool_input: { file_path: join(project, ".claude", "missing.json") } }, project, {});
  assert.equal(hidden.exitCode, 2, "a hidden segment is never an existence probe");
}));

test("the native Read refusal of a missing canon pointer names the running plugin's copy", () => fixture(({ project }) => {
  const pluginRoot = fileURLToPath(new URL("../..", import.meta.url));
  const verdict = readToolScopeVerdict({ tool_name: "Read", tool_input: { file_path: join(project, "templates", "prompts", "goldfish-task.md") } }, project, {});
  assert.equal(verdict.exitCode, 2, "the read stays refused");
  assert.match(verdict.stderr, /GUARD-READ-TARGET-MISSING/u);
  assert.ok(verdict.stderr.includes(join(pluginRoot, "templates", "prompts", "goldfish-task.md")), verdict.stderr);
}));

// C23 (PO word 2026-11-09, Codex greenfield F17): a shell read of a guessed plugin path read as a scope problem. Run through the real guard.
test("C23 a shell read of a file the plugin does not have says it does not exist and names a listing that works", () => fixture(({ project, plugin: outside }) => {
  mkdirSync(join(project, ".claude"), { recursive: true });
  mkdirSync(join(project, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(project, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({
    schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-09-29T00:00:00.000Z",
  }));
  const pluginRoot = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));
  const hooks = join(pluginRoot, "hooks");
  const guessed = join(hooks, "absent", "guessed.mjs");
  const run = (command) => evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, { projectDir: project });
  for (const command of [`cat ${guessed}`, `rg -n needle ${guessed}`, `head -n 5 ${guessed}`]) {
    const refused = run(command);
    assert.equal(refused.exitCode, 2, command);
    assert.match(refused.stderr, /GUARD-READ-TARGET-MISSING: the file does not exist in the Pipeline plugin \(hooks\/absent\/guessed\.mjs\)/u, command);
    assert.doesNotMatch(refused.stderr, /GUARD-READ-SCOPE-OUTSIDE-ROOT/u, command);
    assert.ok(refused.stderr.includes(`\`ls ${hooks}\``), refused.stderr);
  }
  assert.equal(run(`ls ${hooks}`).exitCode, 0, "the listing the refusal names is admitted");
  const existingOutside = join(outside, "templates", "prompts", "agent-obligations.md");
  for (const command of [`cat ${join(outside, "absent.md")}`, `cat ${guessed} ${existingOutside}`]) {
    const refused = run(command);
    assert.equal(refused.exitCode, 2, command);
    assert.match(refused.stderr, /GUARD-READ-SCOPE-OUTSIDE-ROOT/u, command);
    assert.doesNotMatch(refused.stderr, /does not exist in the Pipeline plugin/u, command);
  }
}));
