// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c71-k-observed-read-shapes-admitted-or-refused-with-a-working-form (candidate 71, slice K, toil rows W-T11 and T11; AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the
// held patch candidate 70, the first C71 slices and ADRs, and C71-A, C, F, H and J (the clone base commit), so it applies only after those (see the notes file for the order); the behaviour is pinned by
// plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs (RCD28 to RCD31) and plugins/pipeline-core/lib/guard/g23-read-help.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c71-k-observed-read-shapes-admitted-or-refused-with-a-working-form.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue-core.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/guard/find-or-operator-read.test.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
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
