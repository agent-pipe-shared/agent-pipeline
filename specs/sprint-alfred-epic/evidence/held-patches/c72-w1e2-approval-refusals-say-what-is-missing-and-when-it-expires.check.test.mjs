// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c72-w1e2-approval-refusals-say-what-is-missing-and-when-it-expires (candidate 72, slice W1-E2, intake rows C18 / B8 / B7, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty, applies to the repository (git apply --check, nothing is written) and touches only the briefed files.
// The behaviour is pinned by the three suites the patch extends (critical-action-signature-round-trip, human-guard-override, guard-gate-strength).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c72-w1e2-approval-refusals-say-what-is-missing-and-when-it-expires.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-state-c34-12.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-3-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-6-core.mjs",
  "plugins/pipeline-core/lib/guard/gate-strength-lane.mjs",
  "plugins/pipeline-core/scripts/critical-action-signature-round-trip.test.mjs",
  "plugins/pipeline-core/lib/human-guard-override.test.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies to the repository (git apply --check)", { timeout: 60000 }, () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
