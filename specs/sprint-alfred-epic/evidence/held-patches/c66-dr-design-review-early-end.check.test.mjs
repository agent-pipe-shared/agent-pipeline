// SPDX-License-Identifier: SUL-1.0
// C66-DR check: the held patch exists and touches only the briefed files. It does not run git apply against the repository:
// the patch is a delta on the held patch c66b and applies only after it (see the notes file).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c66-dr-design-review-early-end.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/design-review-receipt.mjs",
  "plugins/pipeline-core/lib/design-review-receipt.test.mjs",
  "plugins/pipeline-core/lib/design-review-briefing.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-12.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/design-course.md",
]);

test("C66-DR: the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).isFile());
  assert.ok(statSync(PATCH).size > 0);
});

test("C66-DR: the patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of new Set(touched)) assert.ok(ALLOWED.has(path), `unexpected file in the patch: ${path}`);
  assert.ok(touched.includes("plugins/pipeline-core/lib/design-review-receipt.mjs"), "the round policy file is changed");
});
