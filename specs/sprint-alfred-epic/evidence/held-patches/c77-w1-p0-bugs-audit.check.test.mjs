// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c77-w1-p0-bugs-audit (candidate 77; AC-264 is the closest existing accepted criterion, Spec unchanged).
// It proves the patch exists, is not empty, applies (git apply --check, no write) and touches only the briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const REPO = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c77-w1-p0-bugs-audit.patch");
const CHAIN_CLONE = join(REPO, "scratch", "clones", "c77");
const CHECK_ROOT = existsSync(join(CHAIN_CLONE, ".git")) ? CHAIN_CLONE : REPO;
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/agy-native-goldfish.mjs",
  "plugins/pipeline-core/lib/audit-bundle.mjs",
  "plugins/pipeline-core/lib/audit-bundle.test.mjs",
  "plugins/pipeline-core/lib/push-prepare-core.mjs",
  "plugins/pipeline-core/lib/run-audit-manifest.mjs",
  "plugins/pipeline-core/lib/run-audit-manifest.test.mjs",
  "plugins/pipeline-core/lib/usage-counting-rule.mjs",
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/audit-proof-followup.mjs",
  "plugins/pipeline-core/scripts/publication-readback.mjs",
  "plugins/pipeline-core/scripts/publication-readback.test.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.test.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies (git apply --check) to the chain clone, or to the repository root where that clone is absent", { timeout: 60000 }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: CHECK_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(run.status, 0, run.stderr);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
