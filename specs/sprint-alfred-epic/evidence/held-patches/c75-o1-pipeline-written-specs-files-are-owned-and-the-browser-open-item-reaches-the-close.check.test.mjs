// SPDX-License-Identifier: SUL-1.0
// C75 O1 check: the held patch exists, applies to the repository HEAD and touches only the files of the slice (AC-264 is the closest existing accepted criterion).
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = resolve(HERE, "c75-o1-pipeline-written-specs-files-are-owned-and-the-browser-open-item-reaches-the-close.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/architecture-fitness-evaluators.mjs",
  "plugins/pipeline-core/scripts/architecture-fitness.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/architecture-public-greenfield-route.test.mjs",
]);

test("C75 O1: the held patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

test("C75 O1: git apply --check of the patch against the repository root exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", timeout: 50_000 });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test("C75 O1: the patch touches only the files of the slice", () => {
  const run = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: ROOT, encoding: "utf8", timeout: 50_000 });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  const touched = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0, "the patch names files");
  for (const file of touched) assert.ok(ALLOWED.has(file), `${file} is outside the slice`);
});
