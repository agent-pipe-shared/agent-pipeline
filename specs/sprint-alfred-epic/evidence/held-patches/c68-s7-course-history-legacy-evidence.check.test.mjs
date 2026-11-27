// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-s7-course-history-legacy-evidence (candidate 68, consumer finding 7, AC-108).
// It proves the patch exists, applies to the repository HEAD and touches only the briefed files; the behaviour is pinned by the cases the
// patch adds to critic-course-admission.test.mjs and check-critic-skip-coverage.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c68-s7-course-history-legacy-evidence.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/critic-course-admission-support.mjs",
  "plugins/pipeline-core/lib/review-admission-read-support-1.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.test.mjs",
  "plugins/pipeline-core/scripts/check-critic-skip-coverage.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies to the repository HEAD", { timeout: 60000 }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
