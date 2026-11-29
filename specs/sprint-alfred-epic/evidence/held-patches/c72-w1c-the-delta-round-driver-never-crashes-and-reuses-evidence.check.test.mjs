// SPDX-License-Identifier: SUL-1.0
// C72 W1-C held-patch check (AC-264 is the closest accepted criterion): the patch exists, applies to the repository root, and touches only the files of the slice.
// No producer or product run: the behaviour is pinned by the suites the patch changes.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c72-w1c-the-delta-round-driver-never-crashes-and-reuses-evidence.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/critic-delta-round.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.test.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.test.mjs",
  "plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs",
  "plugins/pipeline-core/scripts/verify-evidence-producer.mjs",
  "plugins/pipeline-core/scripts/verify-evidence-producer.test.mjs",
  "plugins/pipeline-core/scripts/register-feature-package.mjs",
  "plugins/pipeline-core/lib/feature-package-registration.mjs",
  "plugins/pipeline-core/scripts/register-feature-package-readback.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

test("the held patch applies to the repository root", () => {
  const checked = spawnSync("git", ["-C", REPO_ROOT, "apply", "--check", PATCH], { encoding: "utf8", timeout: 30000 });
  assert.equal(checked.status, 0, `${checked.stdout}${checked.stderr}`);
});

test("the held patch touches only the files of the slice", () => {
  const listed = spawnSync("git", ["-C", REPO_ROOT, "apply", "--numstat", "-z", PATCH], { encoding: "utf8", timeout: 30000 });
  assert.equal(listed.status, 0, listed.stderr);
  // --numstat -z: "<added>\t<deleted>\t<path>\0" per file (a rename carries two further NUL-separated paths; this patch renames nothing)
  const paths = listed.stdout.split("\0").filter(Boolean).map((entry) => entry.split("\t")[2]);
  assert.ok(paths.length > 0, "the patch names files");
  const outside = paths.filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
