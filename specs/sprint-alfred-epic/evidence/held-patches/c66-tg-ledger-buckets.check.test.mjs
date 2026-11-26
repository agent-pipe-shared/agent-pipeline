// SPDX-License-Identifier: SUL-1.0
// C66-TG-LEDGER-BUCKETS check: the held patch exists and touches only the three ledger files. It does not apply the patch
// (it is a delta on the held patch c66-int; see the notes for the order).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patch = readFileSync(join(here, "c66-tg-ledger-buckets.patch"), "utf8");

test("the c66-tg patch is non-empty", () => {
  assert.ok(patch.length > 0);
});

test("the c66-tg patch touches only the three briefed ledger files", () => {
  const touched = [...patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const allowed = new Set([
    "plugins/pipeline-core/lib/usage-ledger-core.mjs",
    "plugins/pipeline-core/scripts/usage-ledger.mjs",
    "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
  ]);
  for (const path of touched) assert.ok(allowed.has(path), `unexpected file in the patch: ${path}`);
});
