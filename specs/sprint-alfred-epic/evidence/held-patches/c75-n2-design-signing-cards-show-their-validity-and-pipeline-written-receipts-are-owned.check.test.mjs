// SPDX-License-Identifier: SUL-1.0
// C75 N2 check: the held patch exists, applies to the C75 chain clone (the patch base is the chain tip, not the real HEAD) and touches only the files of the slice (AC-264 is the closest existing accepted criterion).
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const CHAIN_CLONE = resolve(ROOT, "scratch", "clones", "c75b");
const PATCH = resolve(HERE, "c75-n2-design-signing-cards-show-their-validity-and-pipeline-written-receipts-are-owned.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-state-c34-6.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-12.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/lib/architecture-fitness-evaluators.mjs",
  "plugins/pipeline-core/scripts/architecture-fitness.test.mjs",
  "plugins/pipeline-core/lib/dispatch-record-write-core.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.test.mjs",
  "harness/verify-suites.json",
]);

test("C75 N2: the held patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

test("C75 N2: git apply --check of the patch against the chain clone exits 0", () => {
  assert.ok(existsSync(CHAIN_CLONE), "the chain clone scratch/clones/c75b exists");
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: CHAIN_CLONE, encoding: "utf8", timeout: 50_000 });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test("C75 N2: the patch touches only the files of the slice", () => {
  const run = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: ROOT, encoding: "utf8", timeout: 50_000 });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  const touched = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0, "the patch names files");
  for (const file of touched) assert.ok(ALLOWED.has(file), `${file} is outside the slice`);
});
