// C72 W2-R0 check: the held patch exists and touches only the two restated test files.
// It does not git-apply: the patch is a delta on the C72 wave-1 chain (11 held patches c72-w1*).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c72-w2r0-pins-follow-the-wave-1-behaviour.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/hooks/hook-governance-scope.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(readFileSync(patchPath, "utf8").length > 0);
});

test("the patch touches only the two restated test files", () => {
  const files = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in patch: ${file}`);
  assert.equal(new Set(files).size, ALLOWED.size, "both files are touched");
});
