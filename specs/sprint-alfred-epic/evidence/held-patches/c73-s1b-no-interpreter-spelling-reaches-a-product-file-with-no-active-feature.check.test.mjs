// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s1b-no-interpreter-spelling-reaches-a-product-file-with-no-active-feature (C73 S1b; AC-264 is the closest accepted criterion).
// The patch is a delta on the repository state PLUS the held patch c73-s1-every-interpreter-meets-the-product-write-gate-and-a-product-file-can-be-restored (it edits the same files), so this check
// does NOT run `git apply` against the repository: it asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch
// (devplan-shell-sanctioned-recovery.test.mjs DLR066..DLR070, the C73-S1b block of guard-devplan.test.mjs and the D64 control of the lifecycle-coordination pin).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s1b-no-interpreter-spelling-reaches-a-product-file-with-no-active-feature.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane-recovery.test.mjs",
  "plugins/pipeline-core/lib/pins/lifecycle-coordination-commands-refused-as-implementation-writes.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs"), "the lane change itself is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/pins/lifecycle-coordination-commands-refused-as-implementation-writes.test.mjs"), "the D64 control pin follows the admitted restore");
});
