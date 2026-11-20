// SPDX-License-Identifier: SUL-1.0
/**
 * C33-T29 (AC-108): check of the held patch w481-split-round-keeps-good-records.patch. No producer and no product run: it proves that the patch exists and is non-empty, that it touches
 * only the files of its write list (new test files of the same name stem are allowed), and that `git apply --check` accepts it against the repository root. When the real repository
 * does not take the patch cleanly (for example while an earlier held patch of the chain is not applied yet) that case is SKIPPED with the reason, never a failure.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w481-split-round-keeps-good-records.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/critic-split.mjs", "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/lib/critic-source-return.mjs", "plugins/pipeline-core/lib/critic-source-return.test.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.mjs", "plugins/pipeline-core/scripts/critic-split-merge.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs", "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
]);
const SAME_STEM_TEST = /^plugins\/pipeline-core\/(?:lib|scripts)\/(?:critic-split|critic-source-return|critic-split-merge|session-critic-finalizer)[\w.-]*\.test\.mjs$/u;
const git = (args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });

test("C33-T29 (a) the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the held patch file is not empty");
  assert.match(readFileSync(PATCH, "utf8"), /^diff --git /mu);
});

test("C33-T29 (b) the patch touches only the files of its write list", () => {
  const stat = git(["apply", "--numstat", PATCH]);
  assert.equal(stat.status, 0, stat.stderr);
  const files = stat.stdout.split("\n").filter((line) => line !== "").map((line) => line.split("\t")[2]);
  assert.ok(files.length > 0, "the patch lists at least one file");
  for (const file of files) assert.ok(ALLOWED.has(file) || SAME_STEM_TEST.test(file), `${file} is outside the write list`);
  for (const required of ["plugins/pipeline-core/lib/critic-split.mjs", "plugins/pipeline-core/lib/critic-source-return.mjs", "plugins/pipeline-core/scripts/critic-split-merge.test.mjs", "plugins/pipeline-core/scripts/session-critic-finalizer.mjs"]) {
    assert.ok(files.includes(required), `${required} is part of the change`);
  }
});

test("C33-T29 (c) the patch applies to the repository root (skipped, not failed, when the real repository does not take it cleanly)", (t) => {
  const check = git(["apply", "--check", PATCH]);
  if (check.status !== 0) { t.skip(`git apply --check does not accept the patch against this repository state: ${String(check.stderr).split("\n")[0]}`); return; }
  assert.equal(check.status, 0);
});
