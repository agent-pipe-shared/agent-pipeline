// SPDX-License-Identifier: SUL-1.0
// C71-P (W-T10, C70 T11; AC-264): checks the held patch of this slice. It does not run git apply against the repository: the patch is a delta on candidate 70,
// the first C71 slices and ADRs, and C71-A to O2 including F3 and F4, which must be applied first.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";

const PATCH = new URL("./c71-p-argument-checks-name-every-missing-flag-at-once.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/argument-findings.mjs",
  "plugins/pipeline-core/lib/argument-findings.test.mjs",
  "plugins/pipeline-core/scripts/close-coordinator.mjs",
  "plugins/pipeline-core/scripts/close-coordinator-support.mjs",
  "plugins/pipeline-core/scripts/close-coordinator.test.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.test.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/scripts/module-slice-proposal.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.test.mjs",
  "plugins/pipeline-core/scripts/routine-repair.mjs",
  "plugins/pipeline-core/lib/routine-repair.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the files of the slice", () => {
  const paths = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(paths.length > 0, "the patch holds at least one file diff");
  for (const path of paths) assert.ok(ALLOWED.has(path), `${path} is outside the slice`);
  assert.ok(paths.includes("plugins/pipeline-core/lib/argument-findings.mjs"), "the shared helper is part of the patch");
});
