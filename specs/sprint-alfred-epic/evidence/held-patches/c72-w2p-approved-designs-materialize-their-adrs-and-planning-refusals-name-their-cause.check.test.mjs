// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w2p-approved-designs-materialize-their-adrs-and-planning-refusals-name-their-cause (C72 W2-P; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 wave-1 chain plus W2-R0, so it is NOT applied here: it applies only after them (see the notes).
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w2p-approved-designs-materialize-their-adrs-and-planning-refusals-name-their-cause.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-14.mjs",
  "plugins/pipeline-core/lib/architecture-design.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/lib/dispatch-policy.mjs",
  "plugins/pipeline-core/lib/design-review-briefing.mjs",
  "plugins/pipeline-core/lib/antigravity-native-dispatch-coordinator.mjs",
  "plugins/pipeline-core/lib/po-gate-authority-read.mjs",
  "plugins/pipeline-core/lib/design-review-receipt.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.mjs",
  "plugins/pipeline-core/lib/architecture-decision-continuity.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.test.mjs",
  "plugins/pipeline-core/lib/pins/approve-plan-materializes-the-chosen-adrs.test.mjs",
  "docs/adr/0096-a-gate-definition-change-needs-a-bound-proof-at-commit-and-at-close.md",
]);

test("the patch exists and is non-empty", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0);
  assert.ok(text.startsWith("diff --git "), "a git diff");
});

test("the patch touches only the allowed files", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)];
  assert.ok(files.length > 0);
  for (const [, from, to] of files) {
    assert.equal(from, to, `no rename or copy: ${from} -> ${to}`);
    assert.ok(ALLOWED.has(to), `${to} is outside the briefed scope`);
  }
});

test("the patch carries the pin and the approval-transaction publication", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["approve-plan-materializes-the-chosen-adrs.test.mjs", "chosenAdrTargets", "sourceCompanionMaterialization", "pendingChosenAdrMaterialization"]) {
    assert.ok(text.includes(needle), needle);
  }
});
