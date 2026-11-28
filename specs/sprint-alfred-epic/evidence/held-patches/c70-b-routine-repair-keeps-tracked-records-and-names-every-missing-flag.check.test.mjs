// SPDX-License-Identifier: SUL-1.0
//
// c70-b: the held patch exists, applies to the repository HEAD and touches only the three routine-repair files.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c70-b-routine-repair-keeps-tracked-records-and-names-every-missing-flag.patch");
const ALLOWED = ["plugins/pipeline-core/lib/routine-repair.mjs", "plugins/pipeline-core/scripts/routine-repair.mjs", "plugins/pipeline-core/lib/routine-repair.test.mjs"];

test("c70-b the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch) && statSync(patch).size > 0);
});

test("c70-b git apply --check of the patch against the repository root exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("c70-b the patch touches only the three routine-repair files", () => {
  const run = spawnSync("git", ["apply", "--numstat", patch], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const touched = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]).sort();
  assert.deepEqual(touched, [...ALLOWED].sort());
});
