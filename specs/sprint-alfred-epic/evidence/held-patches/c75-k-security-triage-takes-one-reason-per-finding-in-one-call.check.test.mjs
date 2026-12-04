// SPDX-License-Identifier: SUL-1.0
// C75 K (R-13; AC-264 closest accepted criterion): the held patch exists, applies to the repository HEAD and touches only the four named files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const here = import.meta.dirname;
const root = resolve(here, "..", "..", "..", "..");
const patch = join(here, "c75-k-security-triage-takes-one-reason-per-finding-in-one-call.patch");
const ALLOWED = [
  "plugins/pipeline-core/lib/security-triage-receipt.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.test.mjs",
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/scripts/security-scan.test.mjs",
];

test("C75 K: the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch) && statSync(patch).size > 0);
});

test("C75 K: git apply --check of the patch against the repository root exits 0", () => {
  const result = spawnSync("git", ["apply", "--check", patch], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("C75 K: the patch touches only the four named files", () => {
  const result = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]).sort();
  assert.deepEqual(touched, [...ALLOWED].sort());
});
