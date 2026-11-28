// C70 I2 check: the held patch exists, is non-empty and touches only the three named files.
// It does not run git apply: the patch is a delta on C70 waves 1 to 3 (see the notes for the order).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c70-i2-critic-verdict-sidecar-name.patch", import.meta.url));
const ALLOWED = [
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/lib/critic-source-return.mjs",
];

test("C70-I2 the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).isFile());
  assert.ok(statSync(PATCH).size > 0);
});

test("C70-I2 the patch touches only the three named files", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch holds at least one file diff");
  assert.deepEqual([...new Set(files)].sort(), ALLOWED);
});
