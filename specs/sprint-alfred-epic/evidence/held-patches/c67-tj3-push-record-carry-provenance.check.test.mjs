// SPDX-License-Identifier: SUL-1.0
/** C67-TJ3 held-patch check: the patch exists, applies to the repository root and touches only the two briefed files. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c67-tj3-push-record-carry-provenance.patch");
const ALLOWED = [
  "plugins/pipeline-core/lib/pre-push-hook-install-core.mjs",
  "plugins/pipeline-core/lib/push-gate-real-decision-carry.test.mjs",
];

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository root", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the two briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.includes(path), `unexpected path ${path}`);
  for (const path of ALLOWED) assert.ok(touched.includes(path), `missing ${path}`);
});
