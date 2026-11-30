// SPDX-License-Identifier: SUL-1.0
// C72 W6-DC1 (criterion binding AC-264, closest accepted criterion): shape check of the held patch.
// The patch is a delta on top of the C72 chain through W5-A, so it is NOT applied here (git apply is
// not run against the repository); this file only proves the patch exists and stays inside its scope.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w6dc1-critic-lifecycle-and-batch-reads-have-write-free-homes.patch");

const ALLOWED = new Set([
  "scripts/import-closure-write-scan.mjs",
  "docs/operating-tools.md",
  "plugins/pipeline-core/lib/critic-verify-lifecycle.mjs",
  "plugins/pipeline-core/lib/critic-verify-lifecycle-read.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch-support.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch-read.mjs",
  "plugins/pipeline-core/lib/critic-review-lineage.mjs",
  "plugins/pipeline-core/lib/critic-review-lineage-core.mjs",
]);

function patchText() {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  return readFileSync(PATCH, "utf8");
}

function touchedPaths(text) {
  const paths = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) { paths.add(match[1]); paths.add(match[2]); }
  return [...paths].sort();
}

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the held patch file is non-empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = touchedPaths(patchText());
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `${path} is outside the briefed scope`);
});

test("the held patch adds the tracked closure scan and the Critic lifecycle read home", () => {
  const text = patchText();
  for (const path of ["scripts/import-closure-write-scan.mjs", "plugins/pipeline-core/lib/critic-verify-lifecycle-read.mjs", "plugins/pipeline-core/lib/critic-generic-batch-read.mjs"]) {
    assert.match(text, new RegExp(`^diff --git a/${path.replaceAll(".", "\\.")} b/${path.replaceAll(".", "\\.")}\\nnew file mode`, "mu"), `${path} is a new file in the patch`);
  }
  assert.match(text, /^\+.*import-closure-write-scan\.mjs/mu, "docs/operating-tools.md lists the scan script");
});
