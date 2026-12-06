// SPDX-License-Identifier: SUL-1.0
// C78b P0 security hotfix (AC-264): held patch exists and touches only the slice's scoped files on base c6e5afdcb.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c78b-p0-security-scope-checkpoint-sig.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/governance-scope.mjs",
  "plugins/pipeline-core/lib/governance-scope.test.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "architecture/map/pipeline-core-lib.md",
  "architecture/map/overview.html",
  "harness/config/verify-case-completion-augmentations.v1.json",
]);

test("the c78b-p0 patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the c78b-p0 patch touches only the allowed slice files and excludes reader-inputs and protected test paths", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) {
    assert.ok(ALLOWED.has(path), `unexpected file in patch: ${path}`);
  }
  assert.ok(touched.includes("plugins/pipeline-core/lib/governance-scope.mjs"));
  assert.ok(touched.includes("plugins/pipeline-core/scripts/push-init.mjs"));
  assert.ok(touched.includes("plugins/pipeline-core/lib/governance-scope.test.mjs"));
  assert.ok(touched.includes("plugins/pipeline-core/scripts/push-init.test.mjs"));
});

test("the c78b-p0 patch includes both P0 fixes (unverifiable-active fail-closed and checkpoint signature enforcement)", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.match(text, /standing-approved/u);
  assert.match(text, /legacy-v3-intent/u);
  assert.match(text, /checkpointApprovalMode/u);
  assert.match(text, /checkCheckpointPushApproval/u);
  assert.match(text, /classifyCheckpointPorcelain/u);
  assert.match(text, /signature-required/u);
});
