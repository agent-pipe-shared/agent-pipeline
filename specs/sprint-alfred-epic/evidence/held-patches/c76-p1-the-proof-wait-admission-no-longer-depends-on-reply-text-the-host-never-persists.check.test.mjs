// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c76-p1-the-proof-wait-admission-no-longer-depends-on-reply-text-the-host-never-persists (candidate 76, live finding P-1; AC-264 is the closest existing accepted criterion, Spec unchanged).
// It proves the patch exists, is not empty, applies (git apply --check, no write) and touches only the briefed files. The behaviour is pinned by the cases the patch adds to the suites it names, which run in the slice clone.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const REPO = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c76-p1-the-proof-wait-admission-no-longer-depends-on-reply-text-the-host-never-persists.patch");
// The patch is the delta on the applied chain, so it is checked against the chain clone where that clone exists, else against the repository root.
const CHAIN_CLONE = join(REPO, "scratch", "clones", "c76");
const CHECK_ROOT = existsSync(join(CHAIN_CLONE, ".git")) ? CHAIN_CLONE : REPO;
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/push-approval.md",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies (git apply --check) to the chain clone, or to the repository root where that clone is absent", { timeout: 60000 }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: CHECK_ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
