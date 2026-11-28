// Check for the held patch c70-h2-verify-security-matches-the-close-scan.patch (AC-264). Plain node:test: it does not run git apply
// (the patch is a delta on C70 waves 1 to 3 (A, B, C, G, D, E, A3, H, I, J and their registration commits), so it does not apply to the repository until those waves are applied first).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const patchPath = join(dirname(fileURLToPath(import.meta.url)), "c70-h2-verify-security-matches-the-close-scan.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/security-close-check.mjs",
  "plugins/pipeline-core/lib/pins/security-close-chain-is-hard-per-calibration.test.mjs",
]);

test("the patch exists and is not empty", () => {
  assert.equal(existsSync(patchPath), true);
  assert.ok(statSync(patchPath).size > 0);
});

test("the patch touches only the two named files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path ${path}`);
  assert.deepEqual([...new Set(touched)].sort(), [...ALLOWED].sort());
});
