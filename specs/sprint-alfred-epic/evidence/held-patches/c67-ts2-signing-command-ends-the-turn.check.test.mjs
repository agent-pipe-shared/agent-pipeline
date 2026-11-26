// SPDX-License-Identifier: SUL-1.0
// C67 TS2 (AC-175): the held patch exists, applies to the repository head, and touches only the files its delivery names.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c67-ts2-signing-command-ends-the-turn.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/push-approval.md",
  "plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs",
  "plugins/pipeline-core/hooks/claude-task-output-scope-posttool.mjs",
  "plugins/pipeline-core/hooks/claude-task-output-scope-posttool.test.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
]);

test("C67 TS2: the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

test("C67 TS2: the held patch applies to the repository head", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
  assert.equal(result.status, 0, result.stderr);
});

test("C67 TS2: the held patch touches only the named files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch carries at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `${path} is outside the delivery's file list`);
  assert.ok(touched.includes("plugins/pipeline-core/lib/signed-proof-wait.mjs"), "the instruction change is in the patch");
  assert.ok(touched.includes("plugins/pipeline-core/hooks/claude-task-output-scope-posttool.mjs"), "the hook change is in the patch");
});
