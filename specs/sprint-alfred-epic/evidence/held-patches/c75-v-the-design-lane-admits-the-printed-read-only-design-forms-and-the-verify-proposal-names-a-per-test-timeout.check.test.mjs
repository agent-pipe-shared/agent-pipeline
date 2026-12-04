// SPDX-License-Identifier: SUL-1.0
// C75 V check (R-6 rest, R-10 rest; AC-264 is the closest existing accepted criterion): the held patch exists, applies and touches only the briefed files.
// Plain node:test, no producer or product run.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c75-v-the-design-lane-admits-the-printed-read-only-design-forms-and-the-verify-proposal-names-a-per-test-timeout.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.test.mjs",
  "plugins/pipeline-core/scripts/codex-design-readiness-bootstrap.mjs",
  "plugins/pipeline-core/lib/verify-command-preflight.mjs",
  "plugins/pipeline-core/lib/verify-command-preflight.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

// The patch is cut against the applied C75 chain (not in the real HEAD yet: it edits the region of C75 E2): it is checked in the chain clone where that exists, else at the repository root.
const chain = join(root, "scratch", "clones", "c75b");
const target = existsSync(chain) ? chain : root;

test("git apply --check against the chain clone (repository root where absent) exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: target, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("the patch touches only the briefed files", () => {
  const run = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const files = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in patch: ${file}`);
});
