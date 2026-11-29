// SPDX-License-Identifier: SUL-1.0
// C71-Y-S4 (ADR-0127 Decision 2, design slice S4, extraction only) delivery check: the held patch exists and touches only the three briefed files.
// It does not run git apply: the patch is a delta on candidate 70, the first C71 slices and ADRs, every C71 slice through C71-T, the ADR-0127
// addendum of 2026-11-29, C71-U and C71-V (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-y-s4-git-and-push-guards-expose-an-evaluator.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-git.mjs",
  "plugins/pipeline-core/hooks/guard-push.mjs",
  "plugins/pipeline-core/hooks/guard-evaluate-equality-s4.test.mjs",
]);

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the three briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
  for (const path of ALLOWED) assert.ok(touched.includes(path), `${path} must be in the patch`);
});

test("the equality suite is the only new file; hooks.json, the table, the dispatcher and the kernel lists are untouched", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.equal([...text.matchAll(/^new file mode /gmu)].length, 1, "exactly the equality suite is new");
  assert.match(text, /^new file mode \d+\n(?:index [^\n]+\n)?--- \/dev\/null\n\+\+\+ b\/plugins\/pipeline-core\/hooks\/guard-evaluate-equality-s4\.test\.mjs$/mu);
  assert.doesNotMatch(text, /^diff --git a\/\S*(?:hooks\.json|pretool-guard-table|pretool-dispatch|kernel-paths)/mu);
});
