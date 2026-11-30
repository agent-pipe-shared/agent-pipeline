// SPDX-License-Identifier: SUL-1.0
// C73 G12b: the held patch exists, is non-empty and touches only the files of its slice. The patch is a delta on c73-int2 head e2d2cf092, so it is NOT applied to the repository here.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patch = fileURLToPath(new URL("./c73-g12b-agy-parallel-writes-and-parallel-critic-rounds-do-not-collide.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard-core.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard-parallel.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the files of the slice", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});
