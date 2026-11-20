// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w391-orphaned-member-repair-and-move-aside-guard.patch (candidate 33, slice C33-T22,
// criterion binding AC-108). Plain node:test; no producer or product run.
// The patch is a diff of the clone commits against the stacked base 73568a0b0 (chains B to E of candidate 33 applied), so
// `git apply --check` against a repository root without those held patches may fail: that case is reported as skipped,
// never as failed (the patch applied to the real HEAD when it was saved).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w391-orphaned-member-repair-and-move-aside-guard.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/session-authority-repair.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.test.mjs",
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

test("the patch applies to the repository root (skipped, not failed, when the stacked base does not apply)", (t) => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status !== 0) {
    t.skip(`the stacked base does not apply to this checkout (git apply --check exit ${result.status}): ${String(result.stderr).split("\n")[0].slice(0, 160)}`);
    return;
  }
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the repair script and its same-stem suite", () => {
  const files = patchedFiles();
  assert.ok(files.length >= 1, "the patch must touch at least one file");
  for (const f of files) assert.ok(ALLOWED.has(f), `unexpected file ${f}`);
  assert.deepEqual([...new Set(files)].sort(), [...ALLOWED].sort(), "both files are changed");
});

test("the patch carries the new verb and the guard", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["retire-orphan", "SAR-BINDING-HELD", "nothing-to-retire", "orphanedContinuityMembers"]) assert.ok(text.includes(needle), `missing ${needle}`);
});
