// SPDX-License-Identifier: SUL-1.0
// C73 G7b: the held patch exists, is non-empty and touches only the files of its slice. The patch is a delta on c73-int2 head 50844bb5a, so it is NOT applied to the repository here.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patch = fileURLToPath(new URL("./c73-g7b-the-remaining-guard-texts-name-the-real-next-step.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/verdict.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/guard/lifecycle-gate.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/gate-strength-lane.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/lib/guard/c73-guard-follow-ups.test.mjs",
  "plugins/pipeline-core/lib/guard-command-grammar-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-3-core.mjs",
  "plugins/pipeline-core/lib/guard-handoff-offer.mjs",
  "harness/guard-split-map.json",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the files of the slice", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});
