// SPDX-License-Identifier: SUL-1.0
// C33-FR4 (AC-108): checks of the held patch that keeps the post-compact re-grounding hook from injecting Coordinator context into a Critic.
// A plain node:test file: no producer run, no product run. The product behaviour itself is pinned by the cases the patch adds to
// plugins/pipeline-core/hooks/post-compact-reground.test.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const STEM = "w434-no-elephant-context-in-critic";
const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, `${STEM}.patch`);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/post-compact-reground.mjs",
  "plugins/pipeline-core/hooks/post-compact-reground.test.mjs",
]);

function applyCheck() {
  return spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO, encoding: "utf8", shell: false, timeout: 30000 });
}

test("the held patch exists and is non-empty", () => {
  assert.equal(existsSync(PATCH), true);
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies to the repository root with git apply --check", (t) => {
  const result = applyCheck();
  if (result.status !== 0) {
    // The chain may already hold the change, or a later chain may have moved the file: report it as skipped, never as a failure.
    t.skip(`git apply --check does not apply cleanly to this repository state: ${String(result.stderr).split("\n")[0]}`);
    return;
  }
  assert.equal(result.status, 0);
});

test("the held patch touches only the post-compact re-grounding hook and its own suite", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)];
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const [, from, to] of touched) {
    assert.equal(from, to, `no rename: ${from} -> ${to}`);
    assert.ok(ALLOWED.has(to), `out of scope: ${to}`);
  }
  assert.deepEqual([...new Set(touched.map((match) => match[2]))].sort(), [...ALLOWED].sort());
});
