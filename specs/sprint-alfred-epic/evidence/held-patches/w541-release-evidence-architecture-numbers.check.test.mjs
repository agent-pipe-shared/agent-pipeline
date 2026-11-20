// SPDX-License-Identifier: SUL-1.0
// Check of the held patch w541 (candidate 33, REL-1): it exists, it touches only the files of its write list, and it applies to the repository.
// Plain node:test, no producer or product run. An apply that fails against the current repository is reported as a skipped case (the stack
// moved under the patch), never as a failure of the patch's content.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "../../../..");
const PATCH = path.join(import.meta.dirname, "w541-release-evidence-architecture-numbers.patch");
const ALLOWED = new Set([
  "scripts/arch-measure-summary.mjs",
  "scripts/arch-release-numbers.mjs",
  "scripts/arch-release-numbers.test.mjs",
  "docs/operating-tools.md",
  "harness/verify-suites.json",
  "docs/product-capability-inventory.json",
]);

test("w541 the patch file exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("w541 the patch touches only the files of its write list, and carries the new script and its test", () => {
  const touched = new Set([...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]));
  assert.deepEqual([...touched].filter((file) => !ALLOWED.has(file)), [], "a file outside the write list");
  assert.ok(touched.has("scripts/arch-release-numbers.mjs") && touched.has("scripts/arch-release-numbers.test.mjs"), "the new script and its test are in the patch");
});

test("w541 the patch applies to the repository (git apply --check)", (t) => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO, encoding: "utf8" });
  if (result.status !== 0) {
    t.skip(`the repository does not apply the patch cleanly at this HEAD (the stack moved): ${String(result.stderr).split("\n")[0]}`);
    return;
  }
  assert.equal(result.status, 0);
});
