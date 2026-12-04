// SPDX-License-Identifier: SUL-1.0
// C76 FU1 check: the held patch exists, applies to the chain clone (the repository root where that clone is absent) and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c76-fu1-mkdir-of-a-protected-test-path-and-the-powershell-md-mkdir-aliases-follow-the-write-rules.patch");
const ALLOWED = [
  "plugins/pipeline-core/lib/protected-test-paths-core.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.test.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.test.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.test.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.test.mjs",
  "plugins/pipeline-core/hooks/guard-testpath.test.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
];

test("the held patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the held patch applies to the chain clone (the repository root where that clone is absent)", () => {
  const clone = join(root, "scratch", "clones", "c76");
  const cwd = existsSync(clone) ? clone : root;
  const r = spawnSync("git", ["apply", "--check", patch], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("the held patch touches only the briefed files", () => {
  const r = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const touched = r.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0);
  for (const file of touched) assert.ok(ALLOWED.includes(file), `unexpected file in the patch: ${file}`);
});
