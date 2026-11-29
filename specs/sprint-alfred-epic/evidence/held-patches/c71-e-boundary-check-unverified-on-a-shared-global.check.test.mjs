// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c71-e-boundary-check-unverified-on-a-shared-global (candidate 71, slice E, finding W12, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the applied and
// stamped candidate 70, so it applies only after that (see the notes file); the behaviour is pinned by plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs (C71E-01..04).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c71-e-boundary-check-unverified-on-a-shared-global.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
