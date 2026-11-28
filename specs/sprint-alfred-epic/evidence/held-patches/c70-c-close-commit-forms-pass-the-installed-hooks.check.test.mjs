// SPDX-License-Identifier: SUL-1.0
// C70-C: the held patch exists, applies to the repository HEAD and touches only the one suite.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c70-c-close-commit-forms-pass-the-installed-hooks.patch");
const ALLOWED = ["plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs"];

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(statSync(PATCH).size > 0);
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the commit-msg hook install suite", () => {
  const result = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter((line) => line.trim() !== "").map((line) => line.split("\t")[2]).sort();
  assert.deepEqual(touched, ALLOWED);
});
