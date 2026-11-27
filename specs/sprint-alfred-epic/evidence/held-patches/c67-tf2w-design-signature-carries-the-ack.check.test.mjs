// SPDX-License-Identifier: SUL-1.0
// C67 TF2W held-patch check: the patch exists, applies to the repository HEAD and touches only the named files. No producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c67-tf2w-design-signature-carries-the-ack.patch");
const ALLOWED = [
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/lib/pipeline-state-plan-approval-core.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.mjs",
  "plugins/pipeline-core/lib/design-decision-bindings.mjs",
  "plugins/pipeline-core/lib/critic-accepted-contract-core.mjs",
  "plugins/pipeline-core/lib/design-approval-binding.test.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.signing-handoff.test.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the held patch applies to the repository HEAD", () => {
  const result = spawnSync("git", ["apply", "--check", patch], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the held patch touches only the named files", () => {
  const result = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]).sort();
  assert.deepEqual(touched, [...ALLOWED].sort());
  assert.equal(dirname(patch).endsWith("held-patches"), true);
});
