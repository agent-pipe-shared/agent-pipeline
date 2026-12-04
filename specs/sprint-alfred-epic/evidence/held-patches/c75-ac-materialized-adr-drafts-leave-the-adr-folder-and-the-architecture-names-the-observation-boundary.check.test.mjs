// SPDX-License-Identifier: SUL-1.0
// C75 AC held-patch check: the patch exists, applies to the repository root, and touches only the named files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c75-ac-materialized-adr-drafts-leave-the-adr-folder-and-the-architecture-names-the-observation-boundary.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/architecture-prospective-materialization.mjs",
  "plugins/pipeline-core/lib/architecture-prospective-materialization.test.mjs",
  "plugins/pipeline-core/lib/architecture-effective-decisions.mjs",
  "plugins/pipeline-core/lib/architecture-effective-decisions.test.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.test.mjs",
  "plugins/pipeline-core/scripts/create-adr.mjs",
  "plugins/pipeline-core/scripts/create-adr.test.mjs",
  "plugins/pipeline-core/scripts/bind-adr-proposals.mjs",
  "plugins/pipeline-core/scripts/bind-adr-proposals.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.test.mjs",
  "plugins/pipeline-core/lib/architecture-design.mjs",
  "plugins/pipeline-core/lib/architecture-design.test.mjs",
]);

test("the patch exists and is not empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("the patch touches only the named files, and carries the materializer and its test", () => {
  const touched = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path ${path}`);
  for (const path of ["plugins/pipeline-core/lib/architecture-prospective-materialization.mjs", "plugins/pipeline-core/lib/architecture-prospective-materialization.test.mjs"]) {
    assert.ok(touched.includes(path), `the patch must carry ${path}`);
  }
});
