// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c70-v-continuity-head-after-compaction (candidate 70, slice V, intake X8 and X9, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the
// held patch C70 waves 1 to 7 + the ADR-0056 T1 addendum (the clone base commit), so it applies only after those (see the notes file for the order); the behaviour is pinned by
// the cases named in the notes file.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c70-v-continuity-head-after-compaction.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/post-compact-reground.mjs",
  "plugins/pipeline-core/hooks/post-compact-reground.test.mjs",
  "plugins/pipeline-core/lib/continuity-state.mjs",
  "plugins/pipeline-core/lib/continuity-state-support.mjs",
  "plugins/pipeline-core/lib/continuity-state.test.mjs",
  "plugins/pipeline-core/lib/continuity-status.mjs",
  "plugins/pipeline-core/lib/continuity-status.test.mjs",
  "plugins/pipeline-core/lib/slice-queue.mjs",
  "plugins/pipeline-core/lib/slice-queue.test.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/scripts/slice-queue.test.mjs",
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
