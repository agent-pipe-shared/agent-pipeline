// SPDX-License-Identifier: SUL-1.0
// C75 F (R-8, R-9): the held patch exists, applies to the repository HEAD and touches only the named files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

const here = import.meta.dirname;
const root = resolve(here, "..", "..", "..", "..");
const patch = join(here, "c75-f-materialization-and-critic-records-commit-through-the-pipeline-owned-route.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/commit-pipeline-owned.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.test.mjs",
  "plugins/pipeline-core/scripts/architecture-adoption.mjs",
  "plugins/pipeline-core/scripts/architecture-adoption.test.mjs",
  "plugins/pipeline-core/lib/architecture-adoption-state.mjs",
  "plugins/pipeline-core/lib/stage0-commit-footprint.mjs",
]);

test("the patch exists and is not empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the patch applies to the repository HEAD", () => {
  const result = spawnSync("git", ["apply", "--check", patch], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the named files", () => {
  const result = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path ${path}`);
  assert.equal(dirname(patch).endsWith("held-patches"), true);
});
