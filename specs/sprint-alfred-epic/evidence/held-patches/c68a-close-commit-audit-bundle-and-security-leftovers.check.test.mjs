// Check for the held patch c68a-close-commit-audit-bundle-and-security-leftovers.patch (AC-239). Plain node:test: it does not run git apply
// (the patch is a delta on the earlier c68a patch, so it does not apply to the repository until that one is applied first).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const patchPath = join(dirname(fileURLToPath(import.meta.url)), "c68a-close-commit-audit-bundle-and-security-leftovers.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/stage0-commit-footprint.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
]);

test("the patch exists and is not empty", () => {
  assert.equal(existsSync(patchPath), true);
  assert.ok(statSync(patchPath).size > 0);
});

test("the patch touches only the four named files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path ${path}`);
  assert.deepEqual([...new Set(touched)].sort(), [...ALLOWED].sort());
});
