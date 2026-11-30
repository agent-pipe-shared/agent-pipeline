// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72b-f1-a-sibling-host-commit-with-its-red-evidence-is-not-foreign (C72b F1; AC-264 is the closest accepted criterion).
// The patch is a delta on candidate 72 applied plus C72b O2, V1, G2 and D1, so this check does NOT run `git apply` against the repository: it asserts that the patch exists,
// is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch (native-goldfish-host-state.test.mjs NGHS17B/NGHS17C,
// native-goldfish-host-state-fanout.test.mjs NGFO11, agy-host-commit-admission.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c72b-f1-a-sibling-host-commit-with-its-red-evidence-is-not-foreign.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-admission.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-fanout.test.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs"), "the foreign-observation check itself is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs"), "the behavioural regression cases are part of the patch");
});
