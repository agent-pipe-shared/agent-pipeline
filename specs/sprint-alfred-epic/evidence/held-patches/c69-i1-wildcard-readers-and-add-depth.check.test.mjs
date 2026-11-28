// SPDX-License-Identifier: SUL-1.0
// C69 I1 (AC-239 binding): the held patch exists, is not empty and touches only the seven files of its write scope.
// It does not run `git apply` against the repository: the patch is the delta on top of the held patch c69 (see the notes for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";

const PATCH = new URL("./c69-i1-wildcard-readers-and-add-depth.patch", import.meta.url);
const ALLOWED = [
  "plugins/pipeline-core/lib/architecture-fitness-core.mjs",
  "plugins/pipeline-core/lib/architecture-fitness-evaluators.mjs",
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/scripts/architecture-fitness.test.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/scripts/slice-queue.test.mjs",
];

test("C69 I1 the patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).isFile());
  assert.ok(statSync(PATCH).size > 0);
});

test("C69 I1 the patch touches only the named files, and each of them", () => {
  const touched = new Set();
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const header = /^diff --git a\/(.+) b\/(.+)$/u.exec(line);
    if (header !== null) { touched.add(header[1]); touched.add(header[2]); }
  }
  assert.deepEqual([...touched].filter((file) => !ALLOWED.includes(file)), [], "a file outside the write scope");
  assert.deepEqual([...touched].sort(), ALLOWED);
});
