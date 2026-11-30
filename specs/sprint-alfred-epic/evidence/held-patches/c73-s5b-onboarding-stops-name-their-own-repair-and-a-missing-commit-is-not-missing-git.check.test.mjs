// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s5b-onboarding-stops-name-their-own-repair-and-a-missing-commit-is-not-missing-git (C73 S5b; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the applied C72b repository state (ad02876ef). It asserts that the patch exists, is non-empty, applies to the repository root with `git apply --check`
// (no producer or product run) and touches only the briefed files. The behaviour is pinned by the cases inside the patch (model-role-bootstrap.test.mjs, resume-hint.test.mjs,
// design-review-receipt.test.mjs, po-gate-authority.test.mjs, design-consistency-check.test.mjs, model-role-bootstrap.readonly.test.mjs, pipeline-start-preflight.test.mjs).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(here, "..", "..", "..", "..");
const patchPath = join(here, "c73-s5b-onboarding-stops-name-their-own-repair-and-a-missing-commit-is-not-missing-git.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/po-gate-authority-read-support.mjs",
  "plugins/pipeline-core/lib/po-gate-authority.test.mjs",
  "plugins/pipeline-core/lib/implementation-entry-gate.mjs",
  "plugins/pipeline-core/lib/design-consistency-check.test.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.test.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.readonly.test.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-core.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/scripts/resume-hint.mjs",
  "plugins/pipeline-core/scripts/resume-hint.test.mjs",
  "plugins/pipeline-core/lib/pipeline-owned-files.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch applies to the repository root", () => {
  const checked = spawnSync("git", ["apply", "--check", patchPath], { cwd: repositoryRoot, encoding: "utf8", shell: false, timeout: 30_000 });
  assert.equal(checked.status, 0, `git apply --check: ${String(checked.stderr).slice(0, 400)}`);
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/model-role-bootstrap.mjs"), "the bootstrap change is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/model-role-bootstrap.test.mjs"), "its regression cases are part of the patch");
});
