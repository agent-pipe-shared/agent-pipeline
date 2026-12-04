// SPDX-License-Identifier: SUL-1.0
// C75 X held-patch check: the patch exists, applies to the repository root, and touches only the named files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c75-x-onboarding-asks-one-form-after-a-writability-probe.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/onboarding-init.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.test.mjs",
  "plugins/pipeline-core/lib/onboarding-init-first-form.mjs",
  "plugins/pipeline-core/lib/onboarding-writability-probe.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-scope.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
]);

test("the patch exists and is not empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("the patch touches only the named files, and both new support modules are part of it", () => {
  const touched = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path ${path}`);
  for (const path of ["plugins/pipeline-core/lib/onboarding-init-first-form.mjs", "plugins/pipeline-core/lib/onboarding-writability-probe.mjs", "plugins/pipeline-core/scripts/onboarding-init.mjs"]) {
    assert.ok(touched.includes(path), `the patch must carry ${path}`);
  }
});
