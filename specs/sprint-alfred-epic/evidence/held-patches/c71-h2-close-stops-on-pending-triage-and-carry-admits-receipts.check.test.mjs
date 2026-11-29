import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c71-h2-close-stops-on-pending-triage-and-carry-admits-receipts.patch", import.meta.url));
// The patch is a delta on candidate 70, the first C71 slices and ADRs, and C71-A, C, F, H and J, so this check does not run git apply against the repository.
const ALLOWED = [
  "plugins/pipeline-core/scripts/security-adapters/semgrep.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/critic-evidence-carry.mjs",
  "plugins/pipeline-core/lib/critic-evidence-carry.test.mjs",
  "plugins/pipeline-core/lib/security-completeness-gate.test.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the held patch touches only the six briefed files", () => {
  const files = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.includes(file), `unexpected file in patch: ${file}`);
});
