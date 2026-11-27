// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-s1-private-root-through-common-dir (candidate 68, consumer finding 1, AC-108).
// It proves the patch exists, applies to the repository HEAD and touches only the briefed files; the behaviour is pinned by the cases the
// patch adds to the Antigravity preflight, pretool guard, start hint, handover-rotate and model-role-bootstrap suites.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c68-s1-private-root-through-common-dir.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/pipeline-start-preflight-hooks-core.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-start-hint.mjs",
  "plugins/pipeline-core/lib/agy-start-hint.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/scripts/verify-evidence-producer.mjs",
  "plugins/pipeline-core/scripts/check-private-identifiers.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-9.mjs",
  "plugins/pipeline-core/scripts/handover-rotate.mjs",
  "plugins/pipeline-core/scripts/codex-host-repository-init.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight-antigravity-hard-enforcement.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-start-hint.test.mjs",
  "plugins/pipeline-core/scripts/handover-rotate.test.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies to the repository HEAD", { timeout: 60000 }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
