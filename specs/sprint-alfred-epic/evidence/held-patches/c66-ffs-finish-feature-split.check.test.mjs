// SPDX-License-Identifier: SUL-1.0
// C66 FFS held-patch check (AC-175, closest accepted criterion): the delta patch exists, is non-empty and touches only the three briefed files.
// It is a delta on the c66-int chain, so it is NOT applied against the repository here; the notes state the required apply order.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = join(dirname(fileURLToPath(import.meta.url)), "c66-ffs-finish-feature-split.patch");
const ALLOWED = [
  "plugins/pipeline-core/lib/finish-feature-close-messages.mjs",
  "plugins/pipeline-core/lib/finish-feature-verify-reuse.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.equal(existsSync(patchPath), true, "c66-ffs-finish-feature-split.patch is missing");
  assert.ok(statSync(patchPath).size > 0, "the patch is empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "no file diff found in the patch");
  assert.deepEqual([...new Set(touched)].sort(), ALLOWED);
});
