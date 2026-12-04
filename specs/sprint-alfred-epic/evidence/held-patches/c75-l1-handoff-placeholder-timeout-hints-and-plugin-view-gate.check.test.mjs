// SPDX-License-Identifier: SUL-1.0
/**
 * C75 L1 (R-7, R-10, R-11, T-B27; AC-264 is the closest existing accepted criterion, the PRD and the Spec are unchanged):
 * the held patch exists, applies to the repository root, and touches only the files the slice may touch.
 * Plain node:test, no product run. The behaviour itself is pinned by the suites the patch extends (see the notes file).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const here = import.meta.dirname;
const root = join(here, "..", "..", "..", "..");
const patchPath = join(here, "c75-l1-handoff-placeholder-timeout-hints-and-plugin-view-gate.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/plan-handoff-readiness.mjs",
  "plugins/pipeline-core/lib/pins/acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs",
  "plugins/pipeline-core/scripts/capture-evidence.mjs",
  "plugins/pipeline-core/lib/capture-evidence-core.mjs",
  "plugins/pipeline-core/scripts/capture-evidence.test.mjs",
  "plugins/pipeline-core/lib/verify-command-preflight.mjs",
  "plugins/pipeline-core/lib/verify-command-preflight.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.test.mjs",
  "plugins/pipeline-core/lib/critic-briefing-build.mjs",
]);

test("C75 L1 the held patch exists and is not empty", () => {
  assert.ok(existsSync(patchPath), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("C75 L1 the held patch applies to the repository root (git apply --check exits 0)", () => {
  const result = spawnSync("git", ["apply", "--check", patchPath], { cwd: root, encoding: "utf8", timeout: 30000 });
  assert.equal(result.status, 0, `git apply --check: ${String(result.stderr ?? "").slice(0, 400)}`);
});

test("C75 L1 the held patch touches only the files of the slice", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
