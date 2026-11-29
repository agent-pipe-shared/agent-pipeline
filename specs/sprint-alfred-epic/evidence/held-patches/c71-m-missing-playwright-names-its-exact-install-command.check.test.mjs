import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c71-m-missing-playwright-names-its-exact-install-command.patch", import.meta.url));
// The patch is a delta on candidate 70, the first C71 slices and ADRs, and C71-A, B2, C, F, H, H2, I and J, so this check does not run git apply against the repository.
const ALLOWED = [
  "plugins/pipeline-core/lib/browser-capability-readback.mjs",
  "plugins/pipeline-core/lib/browser-capability-readback.test.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the held patch touches only the four briefed files", () => {
  const files = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.includes(file), `unexpected file in patch: ${file}`);
});
