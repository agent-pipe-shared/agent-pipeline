// C75 W check (AC-264, bounded attempt): the held patch exists, applies and touches only the files of its write scope.
// Plain node:test, no producer and no product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const HERE = import.meta.dirname;
const REPOSITORY_ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c75-w-every-run-has-a-versioned-audit-manifest-exported-to-an-independent-store-and-read-back.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/audit-bundle.mjs",
  "plugins/pipeline-core/lib/audit-bundle.mjs",
  "plugins/pipeline-core/lib/run-audit-manifest.mjs",
  "plugins/pipeline-core/lib/run-audit-manifest.test.mjs",
  "plugins/pipeline-core/scripts/release-preflight-cli.mjs",
  "plugins/pipeline-core/scripts/release-preflight-cli.test.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue-core.mjs",
  "harness/verify-suites.json",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPOSITORY_ROOT, encoding: "utf8", shell: false, timeout: 50_000 });
  assert.equal(result.status, 0, `${result.stderr ?? ""}${result.error ?? ""}`);
});

// The patch is cut against the applied C75 chain: where the chain clone exists it applies there too.
const CHAIN = join(REPOSITORY_ROOT, "scratch", "clones", "c75b");
test("git apply --check of the patch against the chain clone (where it exists) exits 0", { skip: existsSync(CHAIN) ? false : "no chain clone in this checkout" }, () => {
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
