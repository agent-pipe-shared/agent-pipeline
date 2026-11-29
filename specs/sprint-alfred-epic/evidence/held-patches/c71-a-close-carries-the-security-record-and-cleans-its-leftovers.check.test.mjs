// SPDX-License-Identifier: SUL-1.0
// C71 A (W5, W7, W15, W16; AC-264): the held patch exists, is non-empty and touches only the briefed files. It is a delta on the applied and stamped candidate 70, so it is NOT applied
// to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const patch = join(import.meta.dirname, "c71-a-close-carries-the-security-record-and-cleans-its-leftovers.patch");
const allowed = new Set([
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/audit-bundle.mjs",
  "plugins/pipeline-core/lib/audit-bundle.test.mjs",
  "plugins/pipeline-core/lib/pipeline-owned-files.mjs",
  "plugins/pipeline-core/lib/architecture-prospective-materialization.mjs",
  "plugins/pipeline-core/lib/close-commit-split.mjs",
]);
// The files the four findings cannot be built without: the close, its support, the bundle, the range reader and the cases.
const required = [
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/audit-bundle.mjs",
  "plugins/pipeline-core/lib/audit-bundle.test.mjs",
  "plugins/pipeline-core/lib/close-commit-split.mjs",
];

test("the patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the briefed files and reaches the core ones", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(allowed.has(file), `unexpected file in patch: ${file}`);
  for (const file of required) assert.ok(files.includes(file), `missing file in patch: ${file}`);
});
