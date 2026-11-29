// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c72-w1e1-the-signature-wait-always-starts (candidate 72, slice W1-E1, PO tile B10; AC-264 is the closest existing accepted criterion, Spec unchanged).
// It proves the patch exists, is not empty, applies to the repository (git apply --check, no write) and touches only the briefed files. The behaviour is pinned by the cases the patch adds to
// lib/signed-proof-wait.test.mjs and hooks/proof-wait-stop-check.test.mjs, which run in the slice clone.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c72-w1e1-the-signature-wait-always-starts.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/scripts/proof-wait.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs",
  "plugins/pipeline-core/hooks/hooks.json",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.test.mjs",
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
