// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c72-w1g-guard-refusals-name-the-token-and-scripts-cannot-read-outside (candidate 72, slice W1-G; AC-264 is the closest existing accepted criterion, Spec unchanged).
// It proves the patch exists, is not empty, applies to the repository (git apply --check, no write) and touches only the briefed files. The behaviour is pinned by the cases the patch adds to
// lib/guard/scratch-script-write-scan.test.mjs, lib/guard/g23-read-help.test.mjs and hooks/guard-lifecycle-ready.test.mjs, which run in the slice clone.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c72-w1g-guard-refusals-name-the-token-and-scripts-cannot-read-outside.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/lifecycle-gate.mjs",
  "plugins/pipeline-core/lib/guard/denial-route.mjs",
  "plugins/pipeline-core/lib/guard/denial-telemetry.mjs",
  "plugins/pipeline-core/lib/guard/denial-telemetry.test.mjs",
  "plugins/pipeline-core/scripts/repair-map.mjs",
  "plugins/pipeline-core/scripts/repair-map.test.mjs",
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.mjs",
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.test.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies to the repository (git apply --check)", { timeout: 60000 }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stderr}${run.stdout}`);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
