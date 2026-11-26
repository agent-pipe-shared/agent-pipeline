// C67 TF1C check: the held patch exists, applies to the repository HEAD, and touches only the briefed files.
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c67-tf1c-partial-route-names-its-flag.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/critic-split-merge.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer-cli-support.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/skills/critic-review/SKILL.md",
]);

test("C67 TF1C the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

test("C67 TF1C the patch applies to the repository root", () => {
  const result = spawnSync("git", ["apply", "--check", patch], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(result.status, 0, result.stderr);
});

test("C67 TF1C the patch touches only the briefed files", () => {
  const result = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(result.status, 0, result.stderr);
  const files = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});
