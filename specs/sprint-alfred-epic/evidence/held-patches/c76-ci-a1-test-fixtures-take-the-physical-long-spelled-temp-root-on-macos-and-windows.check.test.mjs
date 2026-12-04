// SPDX-License-Identifier: SUL-1.0
// C76 CI-A1 check: the held patch exists, applies to the repository root and touches only the briefed test files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c76-ci-a1-test-fixtures-take-the-physical-long-spelled-temp-root-on-macos-and-windows.patch");
const ALLOWED = [
  "plugins/pipeline-core/install-agy.test.mjs",
  "plugins/pipeline-core/scripts/antigravity-topology-integration.test.mjs",
  "plugins/pipeline-core/scripts/pre-commit-hook-install.test.mjs",
  "plugins/pipeline-core/scripts/pre-push-hook-install.test.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.test.mjs",
  "plugins/pipeline-core/scripts/scratch-sweep.test.mjs",
  "plugins/pipeline-core/lib/test-private-tmp.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the held patch applies to the repository root", () => {
  // The chain clone carries the applied C75 chain; the repository root is the fallback where it is absent.
  const clone = join(root, "scratch", "clones", "c76");
  const cwd = existsSync(clone) ? clone : root;
  const r = spawnSync("git", ["apply", "--check", patch], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("the held patch touches only the briefed test files", () => {
  const r = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const touched = r.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0);
  for (const file of touched) assert.ok(ALLOWED.includes(file), `unexpected file in the patch: ${file}`);
});
