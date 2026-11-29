// SPDX-License-Identifier: SUL-1.0
// Checks the held patch c72-w2k2 exists and touches only its briefed files. It does not apply the patch
// (the patch is a delta on the C72 wave-1 chain plus W2-R0, see the notes file).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const patch = new URL("./c72-w2k2-the-critic-briefing-is-compact-and-a-small-correction-gets-a-narrow-delta.patch", import.meta.url);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the briefed files", () => {
  const files = new Set();
  for (const line of readFileSync(patch, "utf8").split("\n")) {
    const match = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
    if (match) { files.add(match[1]); files.add(match[2]); }
  }
  const allowed = new Set([
    "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
    "plugins/pipeline-core/lib/critic-briefing-build.mjs",
    "templates/prompts/critic-review.md",
    "plugins/pipeline-core/templates/prompts/critic-review.md",
    "plugins/pipeline-core/scripts/critic-delta-round.mjs",
    "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs",
    "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
    "plugins/pipeline-core/lib/critic-briefing-build.test.mjs",
    "plugins/pipeline-core/scripts/critic-delta-round.test.mjs",
    "plugins/pipeline-core/lib/pins/critic-receipt-carries-the-loaded-ruleset-id.test.mjs",
  ]);
  assert.ok(files.size > 0);
  for (const file of files) assert.ok(allowed.has(file), file);
});
