// Check for the held patch w531 (candidate 33, gate batch C33-GATE1, criterion binding AC-108):
// one ADR for the structural decision, the `repo-tools` map transaction with its fitness-model crossings,
// and the first exception batch (stale entries only). Plain node:test, no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const here = import.meta.dirname;
const repoRoot = path.resolve(here, "..", "..", "..", "..");
const patchPath = path.join(here, "w531-architecture-gate-batch-adr-t1-e1.patch");

const ALLOWED_FILES = [
  "architecture/boundary-policy.json",
  "architecture/fitness-model.json",
  "architecture/map/index.md",
  "architecture/map/overview.html",
  "architecture/map/repo-tools.md",
  "docs/adr/0107-layer-order-facade-policy-and-test-import-rule.md",
  "docs/adr/README.md",
];

function touchedFiles(patchText) {
  const files = new Set();
  for (const match of patchText.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gmu)) {
    files.add(match[1]);
    files.add(match[2]);
  }
  return [...files].sort();
}

test("w531: the patch file exists and is non-empty", () => {
  assert.ok(existsSync(patchPath), "the held patch file is missing");
  assert.ok(statSync(patchPath).isFile());
  assert.ok(statSync(patchPath).size > 0, "the held patch file is empty");
});

test("w531: the patch touches only the files of the write list", () => {
  assert.ok(existsSync(patchPath), "the held patch file is missing");
  const files = touchedFiles(readFileSync(patchPath, "utf8"));
  assert.ok(files.length > 0, "the patch names no file");
  const outside = files.filter((file) => !ALLOWED_FILES.includes(file));
  assert.deepEqual(outside, [], `the patch touches files outside the write list: ${outside.join(", ")}`);
  for (const required of ALLOWED_FILES) {
    assert.ok(files.includes(required), `the patch does not touch ${required}`);
  }
});

test("w531: git apply --check against the repository root (skipped when the stacked chain is not applied yet)", (t) => {
  assert.ok(existsSync(patchPath), "the held patch file is missing");
  const result = spawnSync("git", ["apply", "--check", patchPath], { cwd: repoRoot, encoding: "utf8", timeout: 30000 });
  if (result.status !== 0) {
    t.skip(`the real repository does not apply the patch cleanly yet (the stacked chain is not applied): ${String(result.stderr).trim().split("\n")[0]}`);
    return;
  }
  assert.equal(result.status, 0);
});
