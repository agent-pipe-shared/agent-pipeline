// SPDX-License-Identifier: SUL-1.0
/**
 * C67C-S3 check (AC-108, closest accepted criterion; PRD and Spec unchanged): the held patch that makes a Critic delta round exclude the committed dispatch
 * records and the pipeline-state files (instead of listing them as source) exists, applies to the repository root, and touches only the four briefed files.
 * No producer or product code runs here; the behavioural cases live in the patched test files.
 * Run: node --test specs/sprint-alfred-epic/evidence/held-patches/c67c-s3-critic-delta-excludes-dispatch-records.check.test.mjs
 */
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

// specs/sprint-alfred-epic/evidence/held-patches/ -> repository root
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const PATCH = "specs/sprint-alfred-epic/evidence/held-patches/c67c-s3-critic-delta-excludes-dispatch-records.patch";
const TOUCHED = Object.freeze([
  "plugins/pipeline-core/lib/critic-correction-input-bindings.mjs",
  "plugins/pipeline-core/lib/critic-evidence-carry.mjs",
  "plugins/pipeline-core/lib/critic-evidence-carry.test.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
]);

const git = (args) => spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" });

test("the patch exists and is non-empty", () => {
  const path = join(REPO_ROOT, PATCH);
  assert.ok(existsSync(path), `${PATCH} exists`);
  assert.ok(statSync(path).isFile(), `${PATCH} is a regular file`);
  assert.ok(statSync(path).size > 0, `${PATCH} is non-empty`);
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const result = git(["apply", "--check", PATCH]);
  assert.equal(result.status, 0, `git apply --check: ${result.stderr}`);
});

test("the patch touches only the briefed files", () => {
  const result = git(["apply", "--numstat", "-z", PATCH]);
  assert.equal(result.status, 0, `git apply --numstat: ${result.stderr}`);
  const paths = result.stdout.split("\0").filter(Boolean).map((record) => record.split("\t").slice(2).join("\t")).sort();
  assert.ok(paths.length > 0, "the patch changes at least one file");
  for (const path of paths) assert.ok(TOUCHED.includes(path), `${path} is a briefed file`);
});
