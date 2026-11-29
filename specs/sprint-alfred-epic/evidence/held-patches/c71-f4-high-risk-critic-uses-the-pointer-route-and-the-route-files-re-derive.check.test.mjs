// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c71-f4 (last rest of C71-F3, ADR-0024 addendum 2026-11-29): the patch exists, is non-empty and touches
// only the files its slice may change. It is a delta on candidate 70, the first C71 slices and ADRs, and C71-A, B2, C, F, F2, F3, G, H, H2, I, J, K, L, M, N and O,
// so it is deliberately NOT applied to the repository here; the notes state the required order.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const PATCH = new URL("./c71-f4-high-risk-critic-uses-the-pointer-route-and-the-route-files-re-derive.patch", import.meta.url);

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/briefing-file-reference.mjs",
  "plugins/pipeline-core/lib/runner-profile-migration-v3-support.mjs",
  "plugins/pipeline-core/config/routing-authority.json",
  "plugins/pipeline-core/scripts/check-routing-projections.mjs",
  "plugins/pipeline-core/scripts/check-routing-projections.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.test.mjs",
  "plugins/pipeline-core/lib/pins/source-agent-definition-change-locks-that-agent-until-install.test.mjs",
  ".claude/pipeline.yaml",
  "project/pipeline.yaml",
  "pipeline.user.yaml",
]);

test("C71-F4 the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("C71-F4 the held patch touches only the files its slice may change", () => {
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
