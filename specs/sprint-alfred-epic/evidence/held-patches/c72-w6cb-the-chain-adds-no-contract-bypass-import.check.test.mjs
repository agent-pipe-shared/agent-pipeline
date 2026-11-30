// SPDX-License-Identifier: SUL-1.0
// C72 W6-CB (criterion binding AC-264, closest accepted criterion): shape check of the held patch.
// The patch is a delta on top of the full C72 chain through W6-RC2, so it is NOT applied here (git apply
// is not run against the repository); this file only proves the patch exists, stays inside the map files
// and promotes only the briefed entry-point modules into the public contracts of pipeline-core-lib.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w6cb-the-chain-adds-no-contract-bypass-import.patch");

const ALLOWED = new Set([
  "architecture/map/pipeline-core-lib.md",
  "architecture/map/pipeline-core-hooks.md",
  "architecture/map/pipeline-core-scripts.md",
  "architecture/map/pipeline-core-guard.md",
  "architecture/map/pipeline-core.md",
  "architecture/map/harness.md",
  "architecture/map/repo-tools.md",
  "architecture/map/index.md",
  "architecture/map/overview.html",
]);

// The files promoted to a public contract of pipeline-core-lib: the two modules the chain added whose only importers are new,
// and the two the briefing names as designed entry points (the closed spawn helper and the signed-proof wait).
const PROMOTED = [
  "plugins/pipeline-core/lib/architecture-boundary-module-pairs.mjs",
  "plugins/pipeline-core/lib/close-own-output.mjs",
  "plugins/pipeline-core/lib/sync-process.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
];

function patchText() {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  return readFileSync(PATCH, "utf8");
}

const sections = (text) => text.split(/^diff --git /mu).slice(1);

function touchedPaths(text) {
  const paths = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) { paths.add(match[1]); paths.add(match[2]); }
  return [...paths].sort();
}

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the held patch file is non-empty");
});

test("the held patch touches only the briefed map files and never the baseline", () => {
  const touched = touchedPaths(patchText());
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `${path} is outside the briefed scope`);
  assert.ok(!touched.includes("architecture/baseline.json"), "the ratchet baseline is never raised or re-recorded");
});

test("the lib map gains exactly the promoted public contracts and loses none", () => {
  const section = sections(patchText()).find((part) => part.startsWith("a/architecture/map/pipeline-core-lib.md "));
  assert.ok(section, "the lib map is in the patch");
  const added = [...section.matchAll(/^\+  - (plugins\/\S+)$/gmu)].map((match) => match[1]);
  for (const file of PROMOTED) assert.ok(added.includes(file), `${file} is added to publicContracts`);
  assert.doesNotMatch(section, /^-  - plugins\//mu, "no existing contract or entry point is removed");
  assert.equal(added.filter((file) => !PROMOTED.includes(file)).length, 0, "no file beyond the briefed entry points is promoted");
});

test("no test-only file becomes a public contract", () => {
  const added = [...patchText().matchAll(/^\+\s+- (\S+\.(?:test|spec)\.\S+)$/gmu)].map((match) => match[1]);
  assert.deepEqual(added, [], "a map list never gains a test file");
});
