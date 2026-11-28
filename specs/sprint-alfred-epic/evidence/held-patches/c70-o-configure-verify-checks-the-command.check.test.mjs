// SPDX-License-Identifier: SUL-1.0
// C70 O (G3): the held patch exists, is non-empty and touches only the briefed files. It is a delta on the C70 waves 1 to 5 patch and the ADR-0056 T1 addendum, so it is NOT
// applied to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const patch = join(import.meta.dirname, "c70-o-configure-verify-checks-the-command.patch");
const allowed = new Set([
  "plugins/pipeline-core/lib/verify-command-preflight.mjs",
  "plugins/pipeline-core/lib/verify-command-preflight.test.mjs",
  "plugins/pipeline-core/lib/verify-replacement.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-b.mjs",
  "docs/guard-maintenance-window-threat-model.md",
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
