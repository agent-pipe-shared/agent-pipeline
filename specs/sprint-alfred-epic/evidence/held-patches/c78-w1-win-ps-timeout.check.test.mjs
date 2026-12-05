// SPDX-License-Identifier: SUL-1.0
// C78 W1-1 (AC-264): verifies the held patch and notes exist, are non-empty, and touch only the four named files.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c78-w1-win-ps-timeout.patch", import.meta.url));
const NOTES = fileURLToPath(new URL("./c78-w1-win-ps-timeout.notes.md", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/windows-private-state.mjs",
  "plugins/pipeline-core/lib/windows-private-state.test.mjs",
  "plugins/pipeline-core/lib/test-private-tmp.mjs",
  "plugins/pipeline-core/lib/test-private-tmp.test.mjs",
]);

test("c78-w1-win-ps-timeout patch and notes exist and are non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(statSync(NOTES).size > 0);
});

test("c78-w1-win-ps-timeout patch touches all and only the four scoped files", () => {
  const patchText = readFileSync(PATCH, "utf8");
  const touched = [...patchText.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected file in patch: ${path}`);
  for (const required of ALLOWED) assert.ok(touched.includes(required), `missing scoped file in patch: ${required}`);
  assert.match(patchText, /\+export const WINDOWS_POWERSHELL_TIMEOUT_MS = 20_000;/u);
});
