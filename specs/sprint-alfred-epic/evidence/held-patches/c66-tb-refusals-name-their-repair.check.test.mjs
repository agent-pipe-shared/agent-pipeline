// SPDX-License-Identifier: SUL-1.0
// C66-TB check: the held patch exists and touches only the briefed files. It does not run git apply against the repository:
// the patch is a delta on the held patch c66-int and applies only after it (see the notes file).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c66-tb-refusals-name-their-repair.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-dispatch-host-support.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-4.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.test.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-session-cleanup-orphan.mjs",
  "plugins/pipeline-core/lib/session-cleanup-recovery-support-2.mjs",
  "plugins/pipeline-core/scripts/session-cleanup.mjs",
  "plugins/pipeline-core/scripts/session-cleanup-binding.test.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.test.mjs",
  "plugins/pipeline-core/lib/guard/verdict.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/control-plane-script-scan.test.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.test.mjs",
]);

test("C66-TB: the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).isFile());
  assert.ok(statSync(PATCH).size > 0);
});

test("C66-TB: the patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of new Set(touched)) assert.ok(ALLOWED.has(path), `unexpected file in the patch: ${path}`);
  assert.ok(touched.includes("plugins/pipeline-core/lib/protected-test-paths.mjs"), "the git apply admission is changed");
});
