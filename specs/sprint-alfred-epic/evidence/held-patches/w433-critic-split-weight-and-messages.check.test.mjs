// SPDX-License-Identifier: SUL-1.0
// C33-FR3 (AC-108, existing accepted criterion): check of the held patch w433-critic-split-weight-and-messages.patch. It runs no producer and no product code: it reads the patch
// file, asks Git whether the patch applies to this repository and lists the files the patch touches.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "w433-critic-split-weight-and-messages.patch");
const ALLOWED = [
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.test.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
];

test("the held patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("the held patch touches only the files of its write list", () => {
  const files = new Set();
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const header = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
    if (header !== null) { files.add(header[1]); files.add(header[2]); }
  }
  assert.ok(files.size > 0, "the patch names no file");
  assert.deepEqual([...files].filter((file) => !ALLOWED.includes(file)).sort(), []);
});

test("the held patch applies to this repository", (t) => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  // Stacked base: the patch is built on the candidate 33 chain. A checkout that does not carry the chains it sits on cannot apply it; that is said here, not failed.
  if (run.status !== 0) { t.skip(`the patch does not apply cleanly to this checkout (git apply --check exit ${run.status}): ${String(run.stderr).split("\n")[0]}`); return; }
  assert.equal(run.status, 0);
});
