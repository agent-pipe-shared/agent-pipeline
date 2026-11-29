// SPDX-License-Identifier: SUL-1.0
// C71-U-S1 (ADR-0127 Decision 2, design slice S1) delivery check: the held patch exists and touches only the nine briefed files.
// It does not run git apply: the patch is a delta on candidate 70, the first C71 slices and ADRs, every C71 slice through C71-T and the
// ADR-0127 addendum of 2026-11-29 (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-u-s1-pretool-dispatcher-foundation-not-wired.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/pretool-guard-table.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.parity.test.mjs",
  "plugins/pipeline-core/lib/guard-run.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-b.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "harness/verify-suites.json",
  "scripts/hook-bench.mjs",
]);
const NEW_FILES = [
  "plugins/pipeline-core/hooks/pretool-guard-table.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.parity.test.mjs",
  "plugins/pipeline-core/lib/guard-run.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the nine briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
});

test("the four new production and test files are added, hooks.json is untouched", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const path of NEW_FILES) assert.match(text, new RegExp(`^diff --git a/${path.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&")} b/`, "mu"), `${path} must be in the patch`);
  assert.doesNotMatch(text, /^diff --git a\/\S*hooks\.json /mu, "hooks.json is wired by a later slice, never by this one");
  assert.equal([...text.matchAll(/^new file mode /gmu)].length, NEW_FILES.length, "exactly the four new files are new");
});
