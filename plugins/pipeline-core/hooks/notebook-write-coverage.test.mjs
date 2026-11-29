#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * A write-capable tool that no matcher names is not gated at all.
 *
 * Found 2026-08-06 while auditing the PO's requirement that only a genuinely successful
 * bootstrap may leave repository write access behind. `NotebookEdit` writes `.ipynb` files
 * and appeared in NO `hooks.json` matcher, so it reached none of the four write guards. It
 * had a second, independent half: every path guard reads `tool_input.file_path`, while
 * NotebookEdit names its target `notebook_path` -- so widening the matcher alone would
 * still have produced an empty path and a fail-open exit 0.
 *
 * Both halves are asserted here, because the recurring failure in this repository is a
 * control that is correct but unreachable, or reachable but blind.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
function enrollFixtureGovernance(root) {
  const initialized = spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
  if (initialized.status !== 0) throw new Error("fixture git init failed: " + initialized.stderr);
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, ".git", "fixture-hoststate") });
  const inactive = controller.observe({ rootDir: root });
  if (inactive.state !== "inactive" || inactive.requiresEnforcement) throw new Error("fixture scope was not initially inactive");
  const plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "disposable-hook-fixture" });
  const active = controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  if (active.state !== "active" || !active.requiresEnforcement) throw new Error("fixture enrollment did not activate enforcement");
}

import { writeTargetPath } from "../lib/tool-write-target.mjs";
import { guardIdsReaching } from "./pretool-guard-table.mjs";

const WRITE_GUARDS = ["dispatch-budget", "worktree-isolation", "lifecycle-ready", "gate-strength", "testpath", "devplan", "consent-lock", "el01-tripwire", "handover-size"];

const HOOKS = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(HOOKS, "..");
const roots = [];

/** A repository the Pipeline governs, but with no ready onboarding behind it. */
function governedNotReady() {
  const base = mkdtempSync(join(tmpdir(), "notebook-coverage-"));
  roots.push(base);
  writeFileSync(join(base, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\n');
  enrollFixtureGovernance(base);
  return base;
}

function ask(guard, toolName, toolInput, root, argv = []) {
  const result = spawnSync(process.execPath, [join(HOOKS, guard), ...argv], {
    input: JSON.stringify({ tool_name: toolName, tool_input: toolInput, cwd: root }),
    encoding: "utf8",
    cwd: root,
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  });
  return { blocked: result.status !== 0, status: result.status, stderr: result.stderr ?? "" };
}

/** Executable text only -- these assertions are about behaviour, not about prose. */
function code(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//u.test(line))
    .join("\n");
}

let passed = 0;
let failed = 0;
function check(name, callback) {
  try { callback(); console.log(`PASS ${name}`); passed += 1; }
  catch (error) { console.error(`FAIL ${name}: ${error.message}`); failed += 1; }
}

function matcherTokens(matcher) {
  return String(matcher).split("|");
}

function writeMatchersMissingNotebookEdit(entries) {
  return entries
    .map((entry) => matcherTokens(entry.matcher))
    .filter((tokens) => tokens.includes("Edit") || tokens.includes("Write") || tokens.includes("NotebookEdit"))
    .filter((tokens) => !tokens.includes("NotebookEdit"));
}

try {
  check("NB01 writeTargetPath prefers file_path, accepts notebook_path, else empty", () => {
    assert.equal(writeTargetPath({ file_path: "a.mjs" }), "a.mjs");
    assert.equal(writeTargetPath({ notebook_path: "a.ipynb" }), "a.ipynb");
    assert.equal(writeTargetPath({ file_path: "a.mjs", notebook_path: "b.ipynb" }), "a.mjs");
    // With the calling tool known, the key that tool actually writes wins outright. A
    // NotebookEdit payload carrying a stray file_path would otherwise make all four
    // guards judge a path the call is not about to touch -- a fail-open in the exact
    // tool this module exists to cover.
    assert.equal(writeTargetPath({ file_path: "a.mjs", notebook_path: "b.ipynb" }, "NotebookEdit"), "b.ipynb");
    assert.equal(writeTargetPath({ file_path: "a.mjs", notebook_path: "b.ipynb" }, "Edit"), "a.mjs");
    assert.equal(writeTargetPath({ file_path: "a.mjs", notebook_path: "b.ipynb" }, "Write"), "a.mjs");
    assert.equal(writeTargetPath({ notebook_path: "b.ipynb" }, "Edit"), "");
    assert.equal(writeTargetPath({ file_path: "a.mjs" }, "NotebookEdit"), "");
    // An empty or non-string file_path must not shadow a usable notebook_path.
    assert.equal(writeTargetPath({ file_path: "", notebook_path: "b.ipynb" }), "b.ipynb");
    assert.equal(writeTargetPath({ file_path: 7, notebook_path: "b.ipynb" }), "b.ipynb");
    for (const value of [null, undefined, "", 0, [], { command: "ls" }]) {
      assert.equal(writeTargetPath(value), "", `input ${JSON.stringify(value)}`);
    }
  });

  check("NB02 every write matcher in hooks.json names NotebookEdit", () => {
    // The half that did not exist: correct guards that the tool call never reached.
    const hooks = JSON.parse(readFileSync(join(HOOKS, "hooks.json"), "utf8"));
    const entries = hooks.hooks?.PreToolUse ?? [];
    const writeMatchers = entries
      .map((entry) => matcherTokens(entry.matcher))
      .filter((tokens) => tokens.includes("Edit") || tokens.includes("Write") || tokens.includes("NotebookEdit"));
    // S3 (ADR-0127 Decision 2): the nine write guards used to sit in several matchers (the old floor was "at least 3 write matchers");
    // they now sit behind one dispatcher entry, so the floor is restated per cell: every one of the nine guards is reached for every
    // write tool (27 cells, matcher AND table, `guardIdsReaching`) -- stronger than a count of matchers, and true of both wirings.
    assert.ok(writeMatchers.length >= 1, `expected the write matchers, found ${writeMatchers.length}`);
    for (const tool of ["Edit", "Write", "NotebookEdit"]) {
      const reached = guardIdsReaching(entries, tool);
      for (const guard of WRITE_GUARDS) assert.ok(reached.includes(guard), `${tool} does not reach the ${guard} guard`);
    }
    const missing = guardIdsReaching([{ matcher: "Edit|Write", hooks: [{ command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/pretool-dispatch.mjs" --runner claude' }] }], "NotebookEdit");
    assert.deepEqual(missing, [], "RED proof: a write family matcher without NotebookEdit reaches no guard for it");
    assert.deepEqual(writeMatchersMissingNotebookEdit(entries), [], "a declared file-write matcher omits NotebookEdit");
    assert.deepEqual(writeMatchersMissingNotebookEdit([{ matcher: "Edit|Write" }]), [["Edit", "Write"]],
      "an actual Edit/Write registration without NotebookEdit must fail coverage");
    const slicingAdvisory = entries.find((entry) => entry.matcher === "Task|Agent|Workflow|TodoWrite");
    assert.ok(slicingAdvisory, "expected the TodoWrite slicing advisory registration");
    assert.deepEqual(writeMatchersMissingNotebookEdit([slicingAdvisory]), [],
      "TodoWrite is an advisory dispatch token, not a file-write registration");
  });

  check("NB03 a NotebookEdit in a governed repo without a ready bootstrap is refused", () => {
    // This is the PO requirement stated as a test: no ready bootstrap, no write.
    const root = governedNotReady();
    const notebook = ask("guard-lifecycle-ready.mjs", "NotebookEdit",
      { notebook_path: join(root, "analysis.ipynb") }, root, ["--runner", "claude"]);
    assert.equal(notebook.blocked, true, "NotebookEdit reached the disk without a ready bootstrap");
    assert.match(notebook.stderr, /GUARD-LIFECYCLE-NOT-READY/u);
  });

  check("NB04 NotebookEdit is treated exactly like Edit by the admission gate", () => {
    const root = governedNotReady();
    const target = join(root, "analysis.ipynb");
    const edit = ask("guard-lifecycle-ready.mjs", "Edit", { file_path: target }, root, ["--runner", "claude"]);
    const notebook = ask("guard-lifecycle-ready.mjs", "NotebookEdit", { notebook_path: target }, root, ["--runner", "claude"]);
    assert.equal(notebook.status, edit.status, "NotebookEdit and Edit disagree on the same target");
    assert.equal(notebook.stderr, edit.stderr, "NotebookEdit and Edit give different reasons");
  });

  check("NB05 a NotebookEdit with no usable path fails closed rather than allowing", () => {
    const root = governedNotReady();
    for (const toolInput of [{}, { notebook_path: "" }, { notebook_path: 42 }]) {
      const result = ask("guard-lifecycle-ready.mjs", "NotebookEdit", toolInput, root, ["--runner", "claude"]);
      assert.equal(result.blocked, true, `${JSON.stringify(toolInput)} was allowed`);
    }
  });

  check("NB06 guard-gate-strength sees a NotebookEdit target (GS-6)", () => {
    const base = mkdtempSync(join(tmpdir(), "notebook-gs6-"));
    roots.push(base);
    enrollFixtureGovernance(base);
    const { blocked, stderr } = ask("guard-gate-strength.mjs", "NotebookEdit",
      { notebook_path: join(PLUGIN_ROOT, "hooks", "notes.ipynb") }, base);
    assert.equal(blocked, true, "a notebook inside the live plugin root must be refused");
    assert.match(stderr, /GS-6/u);
  });

  check("NB07 no write guard reads tool_input.file_path directly any more", () => {
    // Stops the class returning one guard at a time: a bare file_path read is blind to
    // NotebookEdit, and blindness here means fail-open.
    for (const name of ["guard-testpath.mjs", "guard-devplan.mjs", "guard-gate-strength.mjs", "guard-lifecycle-ready.mjs"]) {
      const GUARD_LIB = join(HOOKS, "..", "lib", "guard");
      const source = code(readFileSync(join(HOOKS, name), "utf8")
        + (name === "guard-lifecycle-ready.mjs" ? readdirSync(GUARD_LIB).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs")).map((f) => readFileSync(join(GUARD_LIB, f), "utf8")).join("\n") : ""));
      assert.ok(source.includes("writeTargetPath"), `${name} does not use the shared write-target reader`);
      assert.doesNotMatch(source, /tool_input\?\.file_path|tool_input\.file_path/u,
        `${name} still reads tool_input.file_path directly`);
    }
  });

  check("NB08 the shared reader is the only place naming notebook_path", () => {
    const owners = readdirSync(HOOKS)
      .filter((name) => name.endsWith(".mjs") && !name.endsWith(".test.mjs"))
      .filter((name) => code(readFileSync(join(HOOKS, name), "utf8")).includes("notebook_path"));
    assert.deepEqual(owners, [], `hooks should read the target through the lib, not inline: ${owners}`);
  });

  console.log(`\nnotebook-write-coverage: ${passed} passed, ${failed} failed`);
} finally {
  for (const entry of roots) rmSync(entry, { recursive: true, force: true });
}
process.exit(failed === 0 ? 0 : 1);
