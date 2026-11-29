// SPDX-License-Identifier: SUL-1.0
// C71 L (W-T9; AC-264): the held patch exists, is non-empty and touches only the two briefed files. It is a delta on candidate 70, the first C71 slices and ADRs, and C71 A, B2, C, F, H, H2, I and J,
// so it is NOT applied to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const patch = join(import.meta.dirname, "c71-l-audit-bundle-carries-a-readable-index.patch");
const allowed = new Set(["plugins/pipeline-core/lib/audit-bundle.mjs", "plugins/pipeline-core/lib/audit-bundle.test.mjs"]);

test("the patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the briefed files and reaches both", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(allowed.has(file), `unexpected file in patch: ${file}`);
  for (const file of allowed) assert.ok(files.includes(file), `missing file in patch: ${file}`);
});
