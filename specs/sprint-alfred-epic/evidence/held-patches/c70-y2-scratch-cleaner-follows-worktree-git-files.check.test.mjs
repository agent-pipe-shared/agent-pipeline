// SPDX-License-Identifier: SUL-1.0
// Purpose: pins the c70-y2 held patch: it exists, is non-empty and touches only the cleaner and its test file.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchUrl = new URL("./c70-y2-scratch-cleaner-follows-worktree-git-files.patch", import.meta.url);

test("c70-y2 patch exists and is non-empty", () => {
  assert.ok(statSync(fileURLToPath(patchUrl)).size > 0);
});

test("c70-y2 patch touches only the cleaner and its test file", () => {
  const text = readFileSync(patchUrl, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0);
  assert.deepEqual([...new Set(files)].sort(), ["scripts/clean-repo-scratch.mjs", "scripts/full-verify.test.mjs"]);
});
