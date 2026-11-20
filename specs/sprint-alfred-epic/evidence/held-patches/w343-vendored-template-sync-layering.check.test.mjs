// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w343-vendored-template-sync-layering.patch (candidate 33, slice C33-L1,
// criterion binding AC-108). Plain node:test; no producer or product run. It does NOT run git apply
// against the repository: the patch is a delta on the consumer-safe-paths patch 05 of the chain.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "w343-vendored-template-sync-layering.patch");

const WRITE_FILES = new Set([
  "plugins/pipeline-core/scripts/check-vendored-template-sync.mjs",
  "harness/scripts/generate-vendored-canon.mjs",
  // two allowlist entries of the consumer-safe-paths check that named the removed import; patch 05 of the chain added them
  "harness/scripts/check-consumer-safe-paths.mjs",
]);
const NEW_LIB = /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+\.mjs$/;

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

test("the patch touches only the three write files and at most one new lib file", () => {
  const files = patchedFiles();
  assert.ok(files.length >= 3, "all write files must be touched");
  const extra = files.filter((f) => !WRITE_FILES.has(f));
  assert.ok(extra.length <= 1, `unexpected files: ${extra.join(", ")}`);
  for (const f of extra) assert.match(f, NEW_LIB);
  for (const f of WRITE_FILES) assert.ok(files.includes(f), `missing ${f}`);
});

test("the plugin check script no longer imports from harness/", () => {
  const added = readFileSync(PATCH, "utf8")
    .split("\n")
    .filter((l) => l.startsWith("+") && !l.startsWith("+++"));
  assert.ok(!added.some((l) => /^\+\s*(import\s.*from\s|.*\bimport\()\s*["'][^"']*harness\//.test(l)), "no added line may import from harness/");
});
