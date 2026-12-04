// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const repoRoot = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c76-ci-b-the-initial-answers-journal-accepts-its-own-marker-on-windows.patch");
const chainClone = join(repoRoot, "scratch", "clones", "c76");
const checkRoot = existsSync(chainClone) ? chainClone : repoRoot;
const ALLOWED = [
  "plugins/pipeline-core/lib/onboarding-initial-answers-transaction.mjs",
  "plugins/pipeline-core/lib/onboarding-initial-answers-transaction.test.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the held patch applies cleanly", () => {
  const result = spawnSync("git", ["apply", "--check", patch], { cwd: checkRoot, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the held patch touches only the two journal files", () => {
  const result = spawnSync("git", ["apply", "--numstat", patch], { cwd: checkRoot, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const files = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]).sort();
  assert.deepEqual(files, [...ALLOWED].sort());
});
