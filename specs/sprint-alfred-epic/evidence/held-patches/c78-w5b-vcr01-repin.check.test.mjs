// SPDX-License-Identifier: SUL-1.0
// Held-patch check (C78 W5b, AC-264): the patch and notes exist, apply cleanly to HEAD, and re-pin only the 4 VCR01 counts in harness/scripts/check-verify-case-completion.test.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c78-w5b-vcr01-repin.patch");
const NOTES = join(import.meta.dirname, "c78-w5b-vcr01-repin.notes.md");
const ALLOWED = new Set(["harness/scripts/check-verify-case-completion.test.mjs"]);

test("the patch and notes exist and are non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(existsSync(NOTES));
  assert.ok(statSync(NOTES).size > 0);
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only check-verify-case-completion.test.mjs and re-pins the 4 VCR01 counts", () => {
  const result = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: REPO, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.deepEqual(touched, [...ALLOWED]);

  const patchText = readFileSync(PATCH, "utf8");
  assert.match(patchText, /^\+.*\["critic-dispatch-preflight-tests",[^\n]+,807\]/mu);
  assert.match(patchText, /^\+.*\["design-course-coordinator-tests",[^\n]+,27\]/mu);
  assert.match(patchText, /^\+.*\["devplan-shell-sanctioned-recovery-tests",[^\n]+,94\]/mu);
  assert.match(patchText, /^\+.*\["g23-read-help-tests",[^\n]+,109\]/mu);
});
