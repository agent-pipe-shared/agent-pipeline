// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c69-i8: the patch exists, is non-empty and touches only the commit-msg hook install suite.
// It does not run git apply: the patch is a delta on the held patch c69c and applies only after it.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c69-i8-commit-msg-hook-suite-removes-its-fixtures.patch", import.meta.url));

test("the c69-i8 patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the c69-i8 patch touches only the commit-msg hook install suite", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(files)], ["plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs"]);
});
