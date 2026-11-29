import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c71-d-ledger-counts-an-open-question-as-human-wait.patch", import.meta.url));
const ALLOWED = [
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the held patch touches only the three briefed files", () => {
  const files = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.includes(file), `unexpected file in patch: ${file}`);
});
