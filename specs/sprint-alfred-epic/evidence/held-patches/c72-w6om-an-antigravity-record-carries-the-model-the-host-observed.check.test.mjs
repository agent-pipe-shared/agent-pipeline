// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w6om-an-antigravity-record-carries-the-model-the-host-observed (C72 W6-OM; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 chain through W5-B, so it is NOT applied here: it applies only after that chain (no git apply in this check).
// This check asserts the patch exists, is non-empty and touches only files the briefing allows (a subset is fine: an item that needed a file outside the scope is a follow-up, not a patch entry).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w6om-an-antigravity-record-carries-the-model-the-host-observed.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/lib/agy-native-goldfish.mjs",
  "plugins/pipeline-core/lib/agy-host-observed-store.mjs",
  "plugins/pipeline-core/lib/agy-host-observed-store.test.mjs",
  "plugins/pipeline-core/lib/dispatch-record.mjs",
  "plugins/pipeline-core/lib/dispatch-record.test.mjs",
  "plugins/pipeline-core/lib/dispatch-record-write-core.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0);
  assert.ok(text.startsWith("diff --git "), "a git diff");
});

test("the patch touches only the allowed files", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)];
  assert.ok(files.length > 0);
  for (const [, from, to] of files) {
    assert.equal(from, to, `no rename or copy: ${from} -> ${to}`);
    assert.ok(ALLOWED.has(to), `${to} is outside the briefed scope`);
  }
});
