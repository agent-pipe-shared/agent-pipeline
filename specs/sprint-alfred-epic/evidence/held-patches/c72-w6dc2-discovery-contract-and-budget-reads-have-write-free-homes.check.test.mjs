// SPDX-License-Identifier: SUL-1.0
// C72 W6-DC2 held-patch check (criterion AC-264, closest existing accepted criterion; PRD and Spec unchanged).
// The patch is a delta on the C72 chain through W5-A, so it is NOT applied to the repository here:
// this file only reads the patch text and checks that it exists and touches nothing but the briefed files.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c72-w6dc2-discovery-contract-and-budget-reads-have-write-free-homes.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/worktree-lifecycle-support.mjs",
  "plugins/pipeline-core/lib/worktree-lifecycle.mjs",
  "plugins/pipeline-core/lib/worktree-discovery-read.mjs",
  "plugins/pipeline-core/lib/pipeline-state-accepted-contract-core.mjs",
  "plugins/pipeline-core/lib/pipeline-state-accepted-contract-read.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-binding.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-binding-read.mjs",
  "plugins/pipeline-core/lib/guard-dispatch-budget-core.mjs",
  "plugins/pipeline-core/lib/hardened-read-only-fd.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-launch-observation.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-launch-observation-read.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.test.mjs",
]);

test("the W6-DC2 patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch is a regular file");
  assert.ok(statSync(patchPath).size > 0, "the patch is not empty");
});

test("the W6-DC2 patch touches only the briefed files", () => {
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
