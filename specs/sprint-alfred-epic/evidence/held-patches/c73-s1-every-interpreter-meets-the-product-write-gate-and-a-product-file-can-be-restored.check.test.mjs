// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s1-every-interpreter-meets-the-product-write-gate-and-a-product-file-can-be-restored (C73 S1; AC-264 is the closest accepted criterion).
// The patch is a delta on the repository state PLUS the held patch c72b-x2-a-closed-feature-residual-acceptance-binds-its-own-feature-and-its-consumption-time, so this check does
// NOT run `git apply` against the repository: it asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the
// patch (devplan-shell-sanctioned-recovery.test.mjs DLR058..DLR065 and the C73-S1 block of guard-devplan.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s1-every-interpreter-meets-the-product-write-gate-and-a-product-file-can-be-restored.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane-recovery.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs",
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
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs"), "the regression cases are part of the patch");
});
