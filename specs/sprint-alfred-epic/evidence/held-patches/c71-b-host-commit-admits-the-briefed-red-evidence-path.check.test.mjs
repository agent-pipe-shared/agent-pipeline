import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c71-b-host-commit-admits-the-briefed-red-evidence-path.patch", import.meta.url));
const ALLOWED = [
  "plugins/pipeline-core/lib/agy-host-commit-admission.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the held patch touches only the briefed admission files", () => {
  const files = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.includes(file), `unexpected file in patch: ${file}`);
});
