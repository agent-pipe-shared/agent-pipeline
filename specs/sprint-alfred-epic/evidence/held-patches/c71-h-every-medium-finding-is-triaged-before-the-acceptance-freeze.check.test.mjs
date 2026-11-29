import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c71-h-every-medium-finding-is-triaged-before-the-acceptance-freeze.patch", import.meta.url));
const ALLOWED = [
  "plugins/pipeline-core/lib/security-triage-receipt.mjs",
  "plugins/pipeline-core/scripts/security-scan.test.mjs",
  "plugins/pipeline-core/lib/security-completeness-gate.mjs",
  "plugins/pipeline-core/lib/security-completeness-gate.test.mjs",
  "plugins/pipeline-core/lib/critical-action-approval-card.mjs",
  "plugins/pipeline-core/lib/critical-action-approval-card.test.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the held patch touches only the six briefed files", () => {
  const files = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.includes(file), `unexpected file in patch: ${file}`);
});
