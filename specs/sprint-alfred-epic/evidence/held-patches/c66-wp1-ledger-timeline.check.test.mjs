// SPDX-License-Identifier: SUL-1.0
// C66 WP-1 held patch check: the patch exists and touches only the three briefed files. It does not run git apply: the patch is a delta on top of c66b.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const PATCH = new URL("./c66-wp1-ledger-timeline.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/transcript-forensics.md",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(readFileSync(PATCH, "utf8").length > 0);
});

test("the patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
});
