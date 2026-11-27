// SPDX-License-Identifier: SUL-1.0
// C67C-S1 delivery check: the held patch exists, applies to the repository root, and touches only the two briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c67c-s1-recover-repeat-already-recovered.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
]);

test("C67C-S1 the held patch exists and is not empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("C67C-S1 the held patch applies to the repository root", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(run.status, 0, run.stderr);
});

test("C67C-S1 the held patch touches only the briefed files", () => {
  const run = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(run.status, 0, run.stderr);
  const touched = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0, "the patch changes something");
  const outside = touched.filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed scope: ${outside.join(", ")}`);
});
