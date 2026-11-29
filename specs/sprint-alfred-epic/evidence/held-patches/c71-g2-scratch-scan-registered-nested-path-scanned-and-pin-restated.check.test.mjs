// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c71-g2-scratch-scan-registered-nested-path-scanned-and-pin-restated (candidate 71, slice G2, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the
// held patch candidate 70, the first C71 slices and ADRs and C71-A, B2, C, F, F2, G, H, H2, I, J, L, M and N (the clone base commit), so it applies only after those (see the
// notes file for the order); the behaviour is pinned by the cases the patch adds to the dev-plan hook suite, the scratch-script-write-scan suite and the lifecycle-ready suite.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c71-g2-scratch-scan-registered-nested-path-scanned-and-pin-restated.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.mjs",
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.test.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.test.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-b.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "harness/guard-split-map.json",
  "plugins/pipeline-core/lib/guard/guard-split-contract.test.mjs",
  "harness/verify-suites.json",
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
