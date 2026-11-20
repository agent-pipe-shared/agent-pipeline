// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w372-result-bootstrap-plan-direct-lane.patch (candidate 33, slice C33-GFS2,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w372-result-bootstrap-plan-direct-lane.patch");

const ALLOWED = [
  "plugins/pipeline-core/scripts/pipeline-state-result-bootstrap.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
];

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

test("the patch applies to the repository root, or the tree already carries it (chain patch)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(reverse.status, 0, `${result.stderr}\n${reverse.stderr}`);
});

test("the patch touches only plugins/pipeline-core/scripts/pipeline-state.mjs and the pipeline-state-result-bootstrap suite", () => {
  assert.deepEqual([...patchedFiles()].sort(), ALLOWED);
});

test("the suite file only gains lines (the case is added, no existing assertion changed or removed)", () => {
  const section = readFileSync(PATCH, "utf8").split(/^diff --git /m).find((s) => s.startsWith("a/plugins/pipeline-core/scripts/pipeline-state-result-bootstrap.test.mjs "));
  assert.ok(section, "the suite file must be touched");
  const removed = section.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---"));
  assert.deepEqual(removed, []);
});
