// SPDX-License-Identifier: SUL-1.0
// C78 W4-2 (AC-264): the held patch exists, is non-empty, and touches only the four split/delta-economy files. It stacks on C78 W1-W3, so it is not applied directly to an unstacked checkout.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c78-w4-split-delta-economy.patch", import.meta.url));
const NOTES = fileURLToPath(new URL("./c78-w4-split-delta-economy.notes.md", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
]);

test("c78-w4-split-delta-economy patch and notes exist and are non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(statSync(NOTES).size > 0);
});

test("c78-w4-split-delta-economy patch touches only the four named files and carries PO Decision 2A + 1A changes", () => {
  const patchText = readFileSync(PATCH, "utf8");
  const touched = [...patchText.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected file in patch: ${path}`);
  for (const required of ALLOWED) assert.ok(touched.includes(required), `missing expected file in patch: ${required}`);
  assert.match(patchText, /export const CRITIC_DOC_LINE_WEIGHT = 0\.5;/u);
  assert.match(patchText, /export function isCriticDocPath\(/u);
  assert.match(patchText, /out\.effort = runner === "claude" \? \(out\.delta === true \? "medium" : "high"\) : "medium";/u);
});
