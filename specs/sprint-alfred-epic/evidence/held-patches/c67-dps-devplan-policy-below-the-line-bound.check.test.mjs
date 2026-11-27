// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c67-dps-devplan-policy-below-the-line-bound (criterion binding AC-175):
// the patch exists, applies to the repository root, and touches only the four briefed files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

const here = import.meta.dirname;
const repoRoot = resolve(here, "..", "..", "..", "..");
const patchPath = join(here, "c67-dps-devplan-policy-below-the-line-bound.patch");
const ALLOWED = [
  "architecture/map/pipeline-core-lib.md",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-devplan-policy.mjs",
  "plugins/pipeline-core/lib/guard-devplan-rebase-authority.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(patchPath), "patch file is missing");
  assert.ok(statSync(patchPath).size > 0, "patch file is empty");
});

test("the held patch applies to the repository root", () => {
  const result = spawnSync("git", ["apply", "--check", patchPath], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(result.status, 0, `git apply --check failed: ${result.stderr}`);
});

test("the held patch touches only the briefed files and creates the new module", () => {
  const result = spawnSync("git", ["apply", "--numstat", patchPath], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(result.status, 0, `git apply --numstat failed: ${result.stderr}`);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]).sort();
  for (const file of touched) assert.ok(ALLOWED.includes(file), `unexpected file in patch: ${file}`);
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard-devplan-rebase-authority.mjs"), "new module not in patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard-devplan-policy.mjs"), "policy file not in patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs"), "kernel path registration not in patch");
});
