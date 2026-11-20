// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w338 (candidate 33, slice C33-AFM, AC-108): the patch exists, applies to the repository root and touches only its write list.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w338-architecture-measuring-scripts-agree-with-the-check.patch");
const SCRIPTS = ["scripts/arch-measure-summary.mjs", "scripts/arch-measure-size.mjs"];
const TESTS = ["scripts/arch-measure-summary.test.mjs", "scripts/arch-measure-size.test.mjs"];

test("w338 the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("w338 git apply --check of the patch against the repository root exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("w338 the patch touches only the two scripts and their two new test files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  for (const file of touched) assert.ok([...SCRIPTS, ...TESTS].includes(file), `unexpected path ${file}`);
  for (const file of SCRIPTS) assert.ok(touched.includes(file), `missing ${file}`);
});
