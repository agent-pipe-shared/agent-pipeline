// SPDX-License-Identifier: SUL-1.0
// C71-AA (ADR-0127 addendum item 1; AC-264) delivery check: the held patch exists and touches only the briefed files.
// It does not run git apply against the repository: the patch is a delta on candidate 70, the first C71 slices and ADRs, every C71 slice
// through C71-T, the ADR-0127 addendum of 2026-11-29, C71-U, C71-V, C71-W and C71-R2 (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-aa-codex-and-antigravity-adapters-run-guard-evaluators-in-process.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard-core.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.test.mjs",
  "plugins/pipeline-core/lib/guard-run.mjs",
]);
const REQUIRED = [
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.test.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files and contains the helper, its suite and both adapters", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
  for (const path of REQUIRED) assert.ok(touched.includes(path), `${path} must be in the patch`);
});

test("the guard files, hooks.json, the table, the dispatcher and the kernel lists are untouched", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.doesNotMatch(text, /^diff --git a\/\S*(?:hooks\/guard-[a-z0-9-]+\.mjs|hooks\.json|pretool-guard-table|pretool-dispatch|kernel-paths)/mu);
});
