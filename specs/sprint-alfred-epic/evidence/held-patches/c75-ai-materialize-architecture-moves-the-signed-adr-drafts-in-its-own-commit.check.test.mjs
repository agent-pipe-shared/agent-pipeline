// SPDX-License-Identifier: SUL-1.0
// C75 AI held-patch check: the patch exists, applies to the chain clone it was saved against (scratch/clones/c75b: it builds on the C75 AC patch, which the repository root does not hold), and touches only the named files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const chainClone = join(root, "scratch", "clones", "c75b");
const patch = join(import.meta.dirname, "c75-ai-materialize-architecture-moves-the-signed-adr-drafts-in-its-own-commit.patch");
const lib = "plugins/pipeline-core/lib";
const scripts = "plugins/pipeline-core/scripts";
const ALLOWED = new Set([
  `${lib}/design-decision-bindings.mjs`, `${lib}/design-decision-bindings.test.mjs`,
  `${lib}/design-approval-binding.mjs`, `${lib}/design-approval-binding.test.mjs`,
  `${lib}/architecture-design.mjs`, `${lib}/architecture-design.test.mjs`,
  `${lib}/architecture-prospective-materialization.mjs`, `${lib}/architecture-prospective-materialization.test.mjs`,
  `${lib}/pipeline-owned-files.mjs`, `${lib}/pipeline-owned-files.test.mjs`,
  `${scripts}/commit-pipeline-owned.mjs`, `${scripts}/commit-pipeline-owned.test.mjs`,
  `${scripts}/pipeline-state-c34-13.mjs`, `${scripts}/pipeline-state-c34-13.test.mjs`,
  // The two further readers of a signed draft companion (item 1 of the briefing: "any other reader"): the advisory admission re-hashes the signed sources, the accepted-contract reader re-binds them.
  `${lib}/guard-devplan-policy.mjs`, `${lib}/guard-devplan-policy.test.mjs`,
  `${lib}/pipeline-state-accepted-contract-read.mjs`, `${lib}/pipeline-state-accepted-contract-read.test.mjs`,
  `${lib}/pipeline-state-plan-approval-core.mjs`, `${lib}/pipeline-state-plan-approval-core.test.mjs`,
]);

test("the patch exists and is not empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

test("git apply --check of the patch against the chain clone exits 0", () => {
  assert.ok(existsSync(chainClone), "the chain clone scratch/clones/c75b is the check root of this patch");
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: chainClone, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("the patch touches only the named files, and carries the mover wiring, the reader fallback and the commit rule", () => {
  const touched = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path ${path}`);
  for (const path of [`${lib}/design-decision-bindings.mjs`, `${lib}/architecture-design.mjs`, `${lib}/pipeline-owned-files.mjs`, `${scripts}/commit-pipeline-owned.mjs`, `${lib}/architecture-prospective-materialization.test.mjs`]) {
    assert.ok(touched.includes(path), `the patch must carry ${path}`);
  }
});
