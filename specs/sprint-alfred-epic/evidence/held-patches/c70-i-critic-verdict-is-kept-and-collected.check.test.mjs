// SPDX-License-Identifier: SUL-1.0
// C70 I: the held patch exists, is non-empty and touches only the briefed files. It is a delta on the C70 wave 1 and 2 patches (A, B, C, G, D, E, A3 and their
// registration commits), so it is NOT applied to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const patch = join(import.meta.dirname, "c70-i-critic-verdict-is-kept-and-collected.patch");
const allowed = new Set([
  "plugins/pipeline-core/lib/critic-source-return.mjs",
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the briefed files", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(allowed.has(file), `unexpected file in patch: ${file}`);
});
