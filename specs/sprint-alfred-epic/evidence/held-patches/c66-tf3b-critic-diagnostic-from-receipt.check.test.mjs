// SPDX-License-Identifier: SUL-1.0
// c66 TF3B (AC-175) delivery check: the held patch exists, is non-empty, and touches only files of the briefed write scope.
// No product run and no `git apply` against the repository: the patch is a delta on the already delivered c66-int patch chain, so it applies only
// after c66-int (see the notes file for the order). The cases of the change itself live in the patch (lib/critic-diagnostic-evidence.test.mjs,
// scripts/verify-evidence-producer.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c66-tf3b-critic-diagnostic-from-receipt.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/verify-evidence-producer.mjs",
  "plugins/pipeline-core/scripts/verify-evidence-producer.test.mjs",
  "plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.test.mjs",
]);

test("the c66 TF3B patch exists and is a non-empty regular file", () => {
  const info = statSync(patchPath);
  assert.equal(info.isFile(), true);
  assert.ok(info.size > 0);
});

test("the c66 TF3B patch touches only files of its write scope and carries every one of them", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `outside the write scope: ${path}`);
  for (const path of ALLOWED) assert.ok(touched.includes(path), `a delivered file is missing from the patch: ${path}`);
});
