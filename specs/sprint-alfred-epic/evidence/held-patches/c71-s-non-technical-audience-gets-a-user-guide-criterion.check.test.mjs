// SPDX-License-Identifier: SUL-1.0
// C71-S (W-U4, ADR-0105 addendum) delivery check: the held patch exists and touches only the briefed files.
// It does not run git apply: the patch is a delta on candidate 70, the first C71 slices and ADRs and every C71 slice through C71-P and C71-I2.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-s-non-technical-audience-gets-a-user-guide-criterion.patch", import.meta.url);
const ALLOWED = new Set([
  "templates/prd.md",
  "templates/spec.md",
  "plugins/pipeline-core/lib/spec-user-guide-duty.mjs",
  "plugins/pipeline-core/lib/spec-user-guide-duty.test.mjs",
  "plugins/pipeline-core/lib/plan-handoff-readiness.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.test.mjs",
  "docs/adr/0105-a-prd-may-name-its-user-documentation-the-review-asks-and-the-close-offers-one-reader-review.md",
]);

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
  for (const path of ["plugins/pipeline-core/lib/spec-user-guide-duty.mjs", "plugins/pipeline-core/lib/spec-user-guide-duty.test.mjs"]) assert.ok(touched.includes(path), `${path} missing from the patch`);
});
