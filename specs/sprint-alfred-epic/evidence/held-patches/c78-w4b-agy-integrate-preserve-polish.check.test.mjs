// SPDX-License-Identifier: SUL-1.0
// Held-patch check (C78 W4b-2, AC-264): the patch and notes exist, are non-empty, and touch only the two agy-native-integrate files.
// It stacks on C78 W1-W4a (specifically 08-cb6dd3181.patch), so it is checked by patch structure rather than applying directly to unstacked HEAD.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c78-w4b-agy-integrate-preserve-polish.patch");
const NOTES = join(import.meta.dirname, "c78-w4b-agy-integrate-preserve-polish.notes.md");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/agy-native-integrate.mjs",
  "plugins/pipeline-core/scripts/agy-native-integrate.test.mjs",
]);

test("the patch and notes exist and are non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(existsSync(NOTES));
  assert.ok(statSync(NOTES).size > 0);
});

test("the patch touches only the named files and carries both preserveWorktreeEvidence fixes", () => {
  const result = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: REPO, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path ${path}`);
  for (const required of ALLOWED) assert.ok(touched.includes(required), `missing expected path ${required}`);

  const patchText = readFileSync(PATCH, "utf8");
  assert.match(patchText, /hasEvidenceDir/u);
  assert.match(patchText, /\n-\s*const commit = commitThroughRecovery\([^\n]+\n\s*const preservedEvidence = preserveWorktreeEvidence\([^\n]+\n\+\s*const commit = commitThroughRecovery\(/u);
  assert.match(patchText, /C78 W4b-2/u);
});
