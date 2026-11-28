// SPDX-License-Identifier: SUL-1.0
// C70 L: the held patch exists, is non-empty and touches only the briefed files. It is a delta on the C70 waves 1 to 4 patches (A, B, C, G, D, E, A3, H, I, J,
// I2, K, H2 and their registration commits), so it is NOT applied to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const patch = join(import.meta.dirname, "c70-l-land-wave-guard-and-docs.patch");
const allowed = new Set([
  "plugins/pipeline-core/lib/guard/constants.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-land-wave.mjs",
  "plugins/pipeline-core/hooks/guard-land-wave-catalogue.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/antigravity-native-dispatch.md",
  "plugins/pipeline-core/skills/pipeline-start/references/workflow-dispatch.md",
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
