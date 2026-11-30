// SPDX-License-Identifier: SUL-1.0
// C72b D1 held-patch check (criterion AC-264, closest existing accepted criterion; PRD and Spec unchanged).
// The patch is a delta on candidate 72 applied plus the C72b guard-run fix, so it is NOT applied to the repository here:
// this file only reads the patch text and checks that it exists and touches nothing but the briefed files.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c72b-d1-refusals-name-the-profile-repair-and-a-dispatch-declares-what-it-releases.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/calibration-verify-commit-transition.mjs",
  "plugins/pipeline-core/lib/pipeline-state-plan-approval-core.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/rebind-approval.mjs",
  "plugins/pipeline-core/lib/pins/stale-approval-repair-names-rebind-approval.test.mjs",
  "plugins/pipeline-core/scripts/rebind-approval.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-return.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-return.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/slice-queue-support.mjs",
  "plugins/pipeline-core/lib/slice-queue.mjs",
  "plugins/pipeline-core/lib/slice-queue.test.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/scripts/slice-queue.test.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.test.mjs",
  "plugins/pipeline-core/scripts/module-slice-proposal.mjs",
  "plugins/pipeline-core/lib/commit-msg-guard.mjs",
]);

test("the C72b D1 patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch is a regular file");
  assert.ok(statSync(patchPath).size > 0, "the patch is not empty");
});

test("the C72b D1 patch touches only the briefed files", () => {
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
