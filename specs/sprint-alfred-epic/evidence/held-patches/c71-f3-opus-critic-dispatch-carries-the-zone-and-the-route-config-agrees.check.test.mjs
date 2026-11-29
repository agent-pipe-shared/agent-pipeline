// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c71-f3 (last rest of C71-F/F2, ADR-0024 addendum 2026-11-29): the patch exists, is non-empty and touches
// only the files its slice may change. It is a delta on candidate 70, the first C71 slices and ADRs, and C71-A, B2, C, F, F2, G, H, H2, I, J, L, M and N,
// so it is deliberately NOT applied to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const PATCH = new URL("./c71-f3-opus-critic-dispatch-carries-the-zone-and-the-route-config-agrees.patch", import.meta.url);

const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-model.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/lib/guard-dispatch-budget-part-1.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-budget.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-budget.test.mjs",
  "plugins/pipeline-core/agents/critic.md",
  "plugins/pipeline-core/lib/pins/opus-critic-only-batched-for-architecture-and-security.test.mjs",
  "plugins/pipeline-core/scripts/check-routing-projections.test.mjs",
  "pipeline.user.yaml",
  "plugins/pipeline-core/roles/critic.md",
  "plugins/pipeline-core/templates/prompts/critic-review.md",
]);

test("C71-F3 the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("C71-F3 the held patch touches only the files its slice may change", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) {
    touched.add(match[1]);
    touched.add(match[2]);
  }
  assert.ok(touched.size > 0, "the patch names no file");
  const outside = [...touched].filter((path) => !ALLOWED.has(path)).sort();
  assert.deepEqual(outside, [], `files outside the slice scope: ${outside.join(", ")}`);
});
