// SPDX-License-Identifier: SUL-1.0
// C71-Z-S5 (ADR-0127 Decision 2, design slice S5, extraction only) delivery check: the held patch exists and touches only the briefed files.
// It does not run git apply: the patch is a delta on candidate 70, the first C71 slices and ADRs, every C71 slice through C71-T, the ADR-0127
// addendum of 2026-11-29, C71-U and C71-V (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-z-s5-dispatch-guard-exposes-an-evaluator.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-host-support.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-evaluate.mjs",
  "plugins/pipeline-core/hooks/guard-evaluate-equality-s5.test.mjs",
]);

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
});

test("the evaluator is exported and the new equality suite is added; hooks.json, the table and the dispatcher are untouched", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.match(text, /^\+export async function evaluatePreToolUse\(/mu, "evaluatePreToolUse must be exported by the hook file");
  assert.match(text, /^diff --git a\/plugins\/pipeline-core\/hooks\/guard-evaluate-equality-s5\.test\.mjs b\//mu, "the equality suite must be in the patch");
  assert.equal([...text.matchAll(/^new file mode /gmu)].length >= 1, true, "the equality suite is a new file");
  assert.doesNotMatch(text, /^diff --git a\/\S*(?:hooks\.json|pretool-guard-table\.mjs|pretool-dispatch\.mjs) /mu, "the wiring is a later step");
});
