// SPDX-License-Identifier: SUL-1.0
// C75 J held-patch check: the patch exists, applies to the repository root, and touches only the named files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c75-j-onboarding-consent-covers-codex-prepare-author-prefilled-no-tty-block.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/onboarding-consent-scope.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-scope.test.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-author-identity.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.test.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.readonly.test.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-part-1.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-5.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-6.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-7.mjs",
  "plugins/pipeline-core/lib/held-git-author.test.mjs",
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

test("the patch touches only the named files", () => {
  const touched = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path ${path}`);
});
