// SPDX-License-Identifier: SUL-1.0
// C70 X (T1 S2; AC-264): the held patch exists, is non-empty and touches only the briefed files. It is a delta on C70 waves 1 to 7 (with slices N and U) and the ADR-0056 T1 addendum,
// so it is NOT applied to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const patch = join(import.meta.dirname, "c70-x-push-readers-admit-the-accepted-candidate-follow-up.patch");
const allowed = new Set([
  "plugins/pipeline-core/lib/critical-action-authorization.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization.test.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-1.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-3.mjs",
  "plugins/pipeline-core/hooks/guard-push.test.mjs",
  "plugins/pipeline-core/hooks/guard-push-v2.test.mjs",
  "plugins/pipeline-core/lib/pre-push-hook-install-core.mjs",
  "plugins/pipeline-core/scripts/pre-push-hook-install.test.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
  "plugins/pipeline-core/lib/push-gate-real-decision-carry.test.mjs",
]);
// The readers and the shared decision the slice must reach (the test files named above are optional).
const required = [
  "plugins/pipeline-core/lib/critical-action-authorization.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization.test.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-1.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-3.mjs",
  "plugins/pipeline-core/lib/pre-push-hook-install-core.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
];

test("the patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the briefed files and reaches every reader", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(allowed.has(file), `unexpected file in patch: ${file}`);
  for (const file of required) assert.ok(files.includes(file), `missing file in patch: ${file}`);
});
