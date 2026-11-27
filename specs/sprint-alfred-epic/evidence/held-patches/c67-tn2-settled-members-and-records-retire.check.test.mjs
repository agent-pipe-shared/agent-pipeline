// SPDX-License-Identifier: SUL-1.0
// C67 TN2 delivery check: the held patch exists, applies to the repository root, and touches only the briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c67-tn2-settled-members-and-records-retire.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/session-authority-registry-part-1.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-part-2.mjs",
  "plugins/pipeline-core/lib/session-authority-registry.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-leftover.test.mjs",
  "plugins/pipeline-core/lib/routine-repair.mjs",
  "plugins/pipeline-core/lib/routine-repair.test.mjs",
  "plugins/pipeline-core/scripts/routine-repair.mjs",
  "plugins/pipeline-core/lib/dispatch-record-liveness.mjs",
  "plugins/pipeline-core/lib/dispatch-record-liveness.test.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.test.mjs",
]);

test("C67-TN2 the held patch exists and is not empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("C67-TN2 the held patch applies to the repository root (git apply --check)", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(run.status, 0, run.stderr);
});

test("C67-TN2 the held patch touches only the briefed files", () => {
  const run = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(run.status, 0, run.stderr);
  const touched = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0, "the patch changes something");
  const outside = touched.filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed scope: ${outside.join(", ")}`);
});
