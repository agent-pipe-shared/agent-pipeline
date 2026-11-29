// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c71-f2 (rest of C71-F, ADR-0024 addendum 2026-11-29): the patch exists, is non-empty and touches
// only the files its slice may change. It is a delta on candidate 70, the first C71 slices and ADRs, and C71-A, C, F, H and J,
// so it is deliberately NOT applied to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const PATCH = new URL("./c71-f2-critic-high-risk-role-registered-and-routes-agree.patch", import.meta.url);

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/model-role-route-source.mjs",
  "plugins/pipeline-core/lib/runner-profiles-v3.test.mjs",
  "plugins/pipeline-core/lib/critic-route-v3.mjs",
  "plugins/pipeline-core/lib/critic-route-v3.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/lib/dispatch-policy.mjs",
  "plugins/pipeline-core/lib/dispatch-policy.test.mjs",
  "plugins/pipeline-core/config/routing-authority.json",
  "plugins/pipeline-core/lib/dispatch-budget-binding.mjs",
  "plugins/pipeline-core/lib/guard-dispatch-budget-core.mjs",
  "templates/spec.md",
]);

test("C71-F2 the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("C71-F2 the held patch touches only the files its slice may change", () => {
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
