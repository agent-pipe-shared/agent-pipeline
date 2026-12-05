// SPDX-License-Identifier: SUL-1.0
// C77 W2 TDD check: the held patch exists, applies cleanly to the base candidate, and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c77-w2-tdd-red-binding.patch", import.meta.url));
const repoRoot = resolve(import.meta.dirname, "../../../..");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/critic-verify-lifecycle-read.mjs",
  "plugins/pipeline-core/lib/critic-verify-lifecycle.mjs",
  "plugins/pipeline-core/lib/critic-verify-lifecycle.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
]);

test("c77-w2-tdd: the patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("c77-w2-tdd: the patch touches only the briefed files", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch carries at least one file diff");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed scope");
  for (const path of ALLOWED) assert.ok(touched.includes(path), `${path} is part of the patch`);
});

test("c77-w2-tdd: git apply --check passes on the repository", () => {
  const res = spawnSync("git", ["apply", "--check", patchPath], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(res.status, 0, res.stderr || res.stdout);
});
