// SPDX-License-Identifier: SUL-1.0
// c66 WP-12 (AC-175) delivery check: the held patch exists, is non-empty, and touches only the four files of the briefed write scope.
// No product run and no `git apply` against the repository: the patch is a delta on the already delivered c66b patch, so it applies only
// after c66b (see the notes file for the order). The cases of the change itself live in the patch (hooks/antigravity-pretool-guard.test.mjs,
// scripts/antigravity-native-dispatch-prepare.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c66-wp12-agy-admission.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/scripts/antigravity-native-dispatch-prepare.mjs",
  "plugins/pipeline-core/scripts/antigravity-native-dispatch-prepare.test.mjs",
]);

test("the c66 WP-12 patch exists and is a non-empty regular file", () => {
  const info = statSync(patchPath);
  assert.equal(info.isFile(), true);
  assert.ok(info.size > 0);
});

test("the c66 WP-12 patch touches only the four files of its write scope, and all four", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `outside the write scope: ${path}`);
  assert.deepEqual([...new Set(touched)].sort(), [...ALLOWED].sort());
});
