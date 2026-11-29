// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w2aw-antigravity-on-windows-integrates-and-dispatches-without-false-stops (C72 W2-AW; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 wave-1 chain plus W2-R0, so it is NOT applied here: it applies only after that chain.
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w2aw-antigravity-on-windows-integrates-and-dispatches-without-false-stops.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/agy-native-integrate.mjs",
  "plugins/pipeline-core/scripts/agy-native-integrate.test.mjs",
  "plugins/pipeline-core/lib/agy-native-goldfish.mjs",
  "plugins/pipeline-core/lib/agy-native-implementation-admission.mjs",
  "plugins/pipeline-core/lib/dispatch-model-enforcement.mjs",
  "plugins/pipeline-core/lib/windows-private-state.mjs",
  "plugins/pipeline-core/lib/calibration-verify-commit-transition.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.mjs",
  "plugins/pipeline-core/lib/windows-private-state.test.mjs",
  "plugins/pipeline-core/lib/pins/windows-private-dacl-detail-codes-and-root-only-rule.test.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.test.mjs",
  "plugins/pipeline-core/lib/agy-item-delivery.test.mjs",
  "plugins/pipeline-core/lib/pins/antigravity-branch-start-ignores-the-pipeline-state-file.test.mjs",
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

test("the patch carries the integrate test and the branch-start pin", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["agy-native-integrate.test.mjs", "antigravity-branch-start-ignores-the-pipeline-state-file.test.mjs", "apply\", \"--check\", \"--cached\""]) {
    assert.ok(text.includes(needle), needle);
  }
});
