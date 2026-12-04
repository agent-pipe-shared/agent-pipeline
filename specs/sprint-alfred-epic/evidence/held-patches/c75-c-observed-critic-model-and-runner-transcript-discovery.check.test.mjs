// C75-C check (AC-264, bounded attempt): the held patch exists, applies to the repository HEAD and touches only the ten files of its write scope.
// Plain node:test, no producer and no product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

const HERE = import.meta.dirname;
const REPOSITORY_ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c75-c-observed-critic-model-and-runner-transcript-discovery.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/usage-ledger.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.test.mjs",
  "plugins/pipeline-core/lib/agy-native-goldfish.mjs",
  "plugins/pipeline-core/lib/dispatch-record-write-core.mjs",
  "plugins/pipeline-core/lib/dispatch-record.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPOSITORY_ROOT, encoding: "utf8", shell: false, timeout: 50_000 });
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
