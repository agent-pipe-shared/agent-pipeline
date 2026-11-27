// SPDX-License-Identifier: SUL-1.0
// C67 TN1B delivery check: the held patch exists and touches only the briefed files. It is a delta on the held patch
// c67-tn2-settled-members-and-records-retire, so it is NOT applied to the repository here (see the notes: apply TN2 first).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c67-tn1b-terminal-routes-retire-the-member.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-3.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/scripts/agy-native-integrate.mjs",
  "plugins/pipeline-core/lib/agy-item-delivery.test.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.test.mjs",
  "plugins/pipeline-core/lib/routine-repair.mjs",
]);

test("C67-TN1B the held patch exists and is not empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("C67-TN1B the held patch touches only the briefed files", () => {
  const run = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(run.status, 0, run.stderr);
  const touched = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0, "the patch changes something");
  const outside = touched.filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed scope: ${outside.join(", ")}`);
});
