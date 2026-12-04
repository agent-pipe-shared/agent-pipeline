// SPDX-License-Identifier: SUL-1.0
// C76 CI-A3 held-patch check: the patch exists, applies, and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO = join(HERE, "..", "..", "..", "..");
const CLONE = join(REPO, "scratch", "clones", "c76");
const CHECK_ROOT = existsSync(CLONE) ? CLONE : REPO;
const PATCH = join(HERE, "c76-ci-a3-the-passive-read-fixtures-live-outside-localappdata-on-windows.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/passive-read-policy.test.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/lib/win32-fixture-base-test-support.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(statSync(PATCH).size > 0);
});

test("git apply --check of the patch exits 0", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: CHECK_ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the briefed files", () => {
  const result = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: CHECK_ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0);
  for (const file of touched) assert.ok(ALLOWED.has(file), `unexpected file in patch: ${file}`);
});
