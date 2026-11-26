// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c66-tm-lock-wait-not-refuse (candidate 66, toil T34b, AC-175).
// The patch is a delta on top of the held patch c66-tl (same files), so this check does NOT run `git apply` against the repository:
// it proves the patch exists and touches only the briefed files. Apply order: c66-tc1, c66-tl, then this patch.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c66-tm-lock-wait-not-refuse.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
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
