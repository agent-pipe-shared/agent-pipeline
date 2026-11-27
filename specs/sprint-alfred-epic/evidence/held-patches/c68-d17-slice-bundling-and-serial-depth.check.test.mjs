// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d17-slice-bundling-and-serial-depth (candidate 68, bundle D17, AC-224 is the closest existing accepted criterion).
// It proves the patch exists and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on the
// landed held patch c68-s7+c68-s1+c68-d1..d6+c68-d8..d16+integration and applies only after it (see the notes). The behaviour is pinned by the cases
// the patch adds to module-slice-proposal.test.mjs (MSP3, MSP7 to MSP11), lib/slice-queue.test.mjs (SQ41 to SQ43) and scripts/slice-queue.test.mjs (SC31 to SC33).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d17-slice-bundling-and-serial-depth.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/module-slice-proposal.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.test.mjs",
  "plugins/pipeline-core/scripts/module-slice-proposal.mjs",
  "plugins/pipeline-core/lib/slice-queue.mjs",
  "plugins/pipeline-core/lib/slice-queue.test.mjs",
  "plugins/pipeline-core/lib/slice-queue-support.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/scripts/slice-queue.test.mjs",
  "plugins/pipeline-core/lib/parallel-dispatch-planner.mjs",
  "plugins/pipeline-core/lib/parallel-dispatch-planner.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
  "plugins/pipeline-core/skills/pipeline-start/references/design-course.md",
  "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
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
