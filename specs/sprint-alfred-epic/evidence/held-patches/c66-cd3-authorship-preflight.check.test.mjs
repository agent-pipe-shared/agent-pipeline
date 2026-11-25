// SPDX-License-Identifier: SUL-1.0
// C66 CD3 check: the held patch exists and touches only the two files of the briefed scope. It does not run `git apply` against the repository:
// the patch is a delta on the held patch c66-wp8 (see the notes file for the required apply order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c66-cd3-authorship-preflight.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
]);

test("c66-cd3: the patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("c66-cd3: the patch touches only the briefed files", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch carries at least one file diff");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed scope");
  for (const path of ALLOWED) assert.ok(touched.includes(path), `${path} is part of the patch`);
});
