// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c71-f-critic-normal-on-the-review-tier-high-risk-only-by-signed-zone (candidate 71, slice F, ADR-0024 addendum 2026-11-29, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the
// held patch candidate 70 and the first candidate 71 slices and ADRs (the clone base commit), so it applies only after those (see the notes file for the order); the behaviour is pinned by
// plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs, plugins/pipeline-core/lib/dispatch-model-enforcement.test.mjs and plugins/pipeline-core/lib/critic-zone.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c71-f-critic-normal-on-the-review-tier-high-risk-only-by-signed-zone.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/config/runner-profiles-v3.json",
  "plugins/pipeline-core/agents/critic.md",
  "plugins/pipeline-core/agents/critic-high-risk.md",
  "plugins/pipeline-core/lib/dispatch-model-enforcement.mjs",
  "plugins/pipeline-core/lib/dispatch-model-enforcement.test.mjs",
  "plugins/pipeline-core/lib/critic-zone.mjs",
  "plugins/pipeline-core/lib/critic-zone.test.mjs",
  "roles/critic.md",
  "harness/review-protocol.md",
  "templates/prompts/critic-review.md",
  "policies/model-policy.md",
  "plugins/pipeline-core/skills/critic-review/SKILL.md",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
