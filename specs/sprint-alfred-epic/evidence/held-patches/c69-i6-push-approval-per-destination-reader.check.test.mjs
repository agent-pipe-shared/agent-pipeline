// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c69-i6-push-approval-per-destination-reader (candidate 69, ADR-0077 D2/D4, AC-239 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the
// held patch c69b (the clone base commit), so it applies only after c69b (see the notes file for the order); the behaviour is pinned by the cases the patch adds to
// plugins/pipeline-core/lib/critical-action-authorization.test.mjs (I6-1 .. I6-10).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c69-i6-push-approval-per-destination-reader.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/push-approval-for-destination.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization.test.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-1.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-3.mjs",
  "plugins/pipeline-core/lib/checkpoint-push-approval.mjs",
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
