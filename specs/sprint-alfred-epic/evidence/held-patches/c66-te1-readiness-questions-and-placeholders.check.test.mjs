// C66 TE1 check: the held patch exists and touches only the briefed files.
// It does not apply the patch (it is a delta on the c66-int patch; see the notes for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c66-te1-readiness-questions-and-placeholders.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/agents/readiness-reviewer.md",
  "plugins/pipeline-core/lib/plan-handoff-readiness.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in patch: ${file}`);
});
