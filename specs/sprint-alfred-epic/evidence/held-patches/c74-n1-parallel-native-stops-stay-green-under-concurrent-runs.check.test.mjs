// SPDX-License-Identifier: SUL-1.0
// C74 N1 held-patch check: the patch exists, applies to the repository root and touches only the files its slice may touch.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../../../..");
const patch = join(import.meta.dirname, "c74-n1-parallel-native-stops-stay-green-under-concurrent-runs.patch");
const ALLOWED = [/^plugins\/pipeline-core\/lib\//u, /^plugins\/pipeline-core\/scripts\//u, /^harness\/config\/verify-case-completion-augmentations\.v1\.json$/u];

test("the patch exists and is not empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

test("the patch applies to the repository root", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("the patch touches only the native stop, session-authority and augmentation files", () => {
  const run = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const files = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.some((pattern) => pattern.test(file)), `outside the write scope: ${file}`);
  assert.ok(files.includes("plugins/pipeline-core/lib/native-goldfish-host-parallel-stops.test.mjs"));
});
