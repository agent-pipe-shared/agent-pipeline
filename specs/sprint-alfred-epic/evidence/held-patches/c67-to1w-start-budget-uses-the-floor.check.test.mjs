// Delivery check of the held patch c67-to1w-start-budget-uses-the-floor: it exists, is non-empty and touches only the briefed files.
// It is a delta on c67-to1-budget-counts-the-checks, so it is NOT applied against the repository here (apply that patch first).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const patchPath = join(import.meta.dirname, "c67-to1w-start-budget-uses-the-floor.patch");
const ALLOWED = [
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
];

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patchPath));
  assert.ok(statSync(patchPath).size > 0);
});

test("the patch touches only the briefed files", () => {
  const touched = new Set();
  for (const line of readFileSync(patchPath, "utf8").split("\n")) {
    const match = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
    if (match) { touched.add(match[1]); touched.add(match[2]); }
  }
  assert.ok(touched.size > 0);
  for (const path of touched) assert.ok(ALLOWED.includes(path), `unexpected file in the patch: ${path}`);
});
