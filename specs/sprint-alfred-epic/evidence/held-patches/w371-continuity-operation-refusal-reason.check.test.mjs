// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w371-continuity-operation-refusal-reason.patch (candidate 33, slice C33-GFS1,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w371-continuity-operation-refusal-reason.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/onboarding-continuity.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-support.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-session-cleanup.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-session-cleanup-private.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-session-cleanup-release.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-session-cleanup-orphan.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity.test.mjs",
]);

function patchedFiles() {
  const files = [];
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const m = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
    if (m) files.push(m[2]);
  }
  return files;
}

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository root", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the named continuity files", () => {
  const files = patchedFiles();
  assert.ok(files.length >= 1, "the patch must touch at least one file");
  for (const f of files) assert.ok(ALLOWED.has(f), `unexpected file ${f}`);
});
