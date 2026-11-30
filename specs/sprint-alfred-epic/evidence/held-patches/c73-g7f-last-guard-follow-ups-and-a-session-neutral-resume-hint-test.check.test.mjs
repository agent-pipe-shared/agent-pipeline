// SPDX-License-Identifier: SUL-1.0
// C73 G7f check: the held patch exists and touches only the five briefed files.
// It does not run git apply: the patch is a delta on the c73-int2 head 9bd18af3c.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c73-g7f-last-guard-follow-ups-and-a-session-neutral-resume-hint-test.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/resume-hint.test.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  "plugins/pipeline-core/lib/guard/denial-telemetry.mjs",
  "plugins/pipeline-core/lib/guard/c73-guard-follow-ups.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch touches only the briefed files", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in patch: ${file}`);
});
