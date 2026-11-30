// SPDX-License-Identifier: SUL-1.0
// C72 W4-RT3 held-patch check (criterion AC-264, closest existing accepted criterion; PRD and Spec unchanged).
// The patch is a delta on the C72 chain through W3-R1, so it is NOT applied to the repository here:
// this file only reads the patch text and checks that it exists and touches nothing but the briefed files.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c72-w4rt3-a-sibling-lock-race-never-blocks-the-wave.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
  "plugins/pipeline-core/lib/routine-repair.mjs",
  "plugins/pipeline-core/lib/routine-repair.test.mjs",
  "plugins/pipeline-core/lib/settled-pending-plan.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-stop-pair.test.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/scripts/slice-queue.test.mjs",
]);

test("the W4-RT3 patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch is a regular file");
  assert.ok(statSync(patchPath).size > 0, "the patch is not empty");
});

test("the W4-RT3 patch touches only the briefed files", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) {
    touched.add(match[1]);
    touched.add(match[2]);
  }
  assert.ok(touched.size > 0, "the patch names at least one file");
  const outside = [...touched].filter((path) => !ALLOWED.has(path)).sort();
  assert.deepEqual(outside, [], "every file in the patch is a briefed file");
});
