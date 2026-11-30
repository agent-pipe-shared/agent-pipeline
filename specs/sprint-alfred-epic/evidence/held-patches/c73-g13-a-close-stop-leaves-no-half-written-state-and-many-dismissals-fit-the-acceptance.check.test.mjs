// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-g13-a-close-stop-leaves-no-half-written-state-and-many-dismissals-fit-the-acceptance (C73 G13; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the c73-int2 head e2d2cf092, so it does NOT apply to the repository root until that head is applied first (see the notes file for the order); this check
// therefore runs no `git apply` against the repository and no producer or product run. It asserts that the patch exists, is non-empty and touches only the briefed files.
// The behaviour is pinned by the cases inside the patch (finish-feature.test.mjs, security-triage-receipt.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-g13-a-close-stop-leaves-no-half-written-state-and-many-dismissals-fit-the-acceptance.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/lib/finish-feature-close-messages.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.test.mjs",
  "plugins/pipeline-core/lib/security-close-status.mjs",
  "plugins/pipeline-core/scripts/finish-feature-stop-is-atomic.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/finish-feature-support.mjs"), "the stop restore is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/security-triage-receipt.mjs"), "the aggregation is part of the patch");
});
