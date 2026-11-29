// SPDX-License-Identifier: SUL-1.0
// C70 Z (T1 S3; AC-264): the held patch exists, is non-empty and touches only the briefed files. It is a delta on C70 waves 1 to 8 and the ADR-0056 T1 addendum (slices N, U, W and X
// included), so it is NOT applied to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const patch = join(import.meta.dirname, "c70-z-merged-acceptance-and-push-ceremony.patch");
const allowed = new Set([
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/lib/critical-action-approval-card.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-1.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-2.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-1.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-b.mjs",
  "docs/guard-maintenance-window-threat-model.md",
]);
// The files the ceremony cannot be built without: the request and its card, the close's offer, the signing display and their cases.
const required = [
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/lib/critical-action-approval-card.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  // The proof-wait guard on the three runners (item 5): the guard rule, the Antigravity transcript path and the per-runner cases.
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
];

test("the patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the briefed files and reaches the ceremony's core", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(allowed.has(file), `unexpected file in patch: ${file}`);
  for (const file of required) assert.ok(files.includes(file), `missing file in patch: ${file}`);
});
