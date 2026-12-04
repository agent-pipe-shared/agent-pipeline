// C75 AO check (AC-264, bounded attempt): the held patch exists, applies and touches only the files of its write scope.
// Plain node:test, no producer and no product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const HERE = import.meta.dirname;
const REPOSITORY_ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c75-ao-mkdir-of-a-product-directory-before-the-plan-approval-is-refused-with-the-approval-route.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/protected-test-paths-core.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.test.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

// The patch is cut against the applied C75 chain (it builds on C75 AE, the draft approval-route text), so it applies to the chain clone, not to a checkout that lacks those chain commits.
const CHAIN = join(REPOSITORY_ROOT, "scratch", "clones", "c75b");
test("git apply --check of the patch against the chain clone exits 0", { skip: existsSync(CHAIN) ? false : "no chain clone in this checkout" }, () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: CHAIN, encoding: "utf8", shell: false, timeout: 50_000 });
  assert.equal(result.status, 0, `${result.stderr ?? ""}${result.error ?? ""}`);
});

test("the patch touches only the files of its write scope", () => {
  const result = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: REPOSITORY_ROOT, encoding: "utf8", shell: false, timeout: 50_000 });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0, "the patch changes at least one file");
  const outside = touched.filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the write scope: ${outside.join(", ")}`);
});
