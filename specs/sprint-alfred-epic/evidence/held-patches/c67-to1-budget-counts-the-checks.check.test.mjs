// Delivery check of the held patch c67-to1-budget-counts-the-checks: it exists, applies to the repository root and touches only the briefed files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const repoRoot = resolve(import.meta.dirname, "..", "..", "..", "..");
const patchPath = join(import.meta.dirname, "c67-to1-budget-counts-the-checks.patch");
const ALLOWED = [
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/templates/prompts/goldfish-task.md",
  "templates/prompts/goldfish-task.md",
];

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patchPath));
  assert.ok(statSync(patchPath).size > 0);
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const result = spawnSync("git", ["apply", "--check", patchPath], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the briefed files", () => {
  const touched = new Set();
  for (const line of readFileSync(patchPath, "utf8").split("\n")) {
    const match = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
    if (match) { touched.add(match[1]); touched.add(match[2]); }
  }
  assert.ok(touched.size > 0);
  for (const path of touched) assert.ok(ALLOWED.includes(path), `unexpected file in the patch: ${path}`);
});
