// SPDX-License-Identifier: SUL-1.0
// C67-TB2 check: the held patch exists, applies to the repository HEAD and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const HERE = import.meta.dirname;
const PATCH = resolve(HERE, "c67-tb2-external-proof-names-its-cause.patch");
const REPO_ROOT = resolve(HERE, "..", "..", "..", "..");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-state-c34-4.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-12.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs",
  "plugins/pipeline-core/lib/verify-replacement.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
]);

test("C67-TB2: the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).isFile());
  assert.ok(statSync(PATCH).size > 0);
});

test("C67-TB2: git apply --check of the patch against the repository exits 0", () => {
  const checked = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(checked.status, 0, checked.stderr);
});

test("C67-TB2: the patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of new Set(touched)) assert.ok(ALLOWED.has(path), `unexpected file in the patch: ${path}`);
});
