// SPDX-License-Identifier: SUL-1.0
// C71-V (ADR-0127 Decision 3, design slice S6) delivery check: the held patch exists and touches only the briefed files.
// It does not run git apply against the repository: the patch is a delta on candidate 70, the first C71 slices and ADRs, every
// C71 slice through C71-T and the ADR-0127 addendum, so it applies only on top of those (see the notes file for the order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-v-s6-verdict-receipt-bound-to-file-id-and-ctime.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/verdict-receipt.mjs",
  "plugins/pipeline-core/lib/verdict-receipt.test.mjs",
  "plugins/pipeline-core/lib/windows-private-state.mjs",
  "plugins/pipeline-core/lib/windows-private-state.test.mjs",
  "plugins/pipeline-core/lib/governance-scope.mjs",
  "plugins/pipeline-core/lib/governance-scope.test.mjs",
  "plugins/pipeline-core/lib/installed-plugin-attestation.mjs",
  "plugins/pipeline-core/lib/installed-plugin-attestation.test.mjs",
  "plugins/pipeline-core/lib/guard-gate-strength-core.mjs",
  "scripts/receipt-ctime-bench.mjs",
]);

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
  assert.ok(touched.includes("plugins/pipeline-core/lib/verdict-receipt.mjs"), "the receipt module is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/verdict-receipt.test.mjs"), "the receipt suite is part of the patch");
});
