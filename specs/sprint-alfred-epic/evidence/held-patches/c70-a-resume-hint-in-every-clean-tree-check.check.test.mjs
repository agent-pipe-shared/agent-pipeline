// SPDX-License-Identifier: SUL-1.0
// C70 A: the held patch exists, applies to the repository HEAD and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c70-a-resume-hint-in-every-clean-tree-check.patch");
const allowed = new Set([
  "plugins/pipeline-core/lib/pipeline-owned-files.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/po-approval-request.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-prepare-cli-support.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const result = spawnSync("git", ["-C", root, "apply", "--check", patch], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the briefed files", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(allowed.has(file), `unexpected file in patch: ${file}`);
});
