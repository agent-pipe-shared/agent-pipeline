// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s8-a-close-and-push-stop-names-its-exact-steps-with-the-flags-each-script-takes (C73 S8; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the integration state c73-int2 (C72b + S1, S1b, S2, S3, S5a, S5c, R2, S4b, S4a, S4c, S5b, S5d, S6 + int stage-0 46df07859), so it does NOT apply to the repository
// root until that state is applied first (see the notes). This check therefore runs no `git apply`, no producer and no product run: it asserts that the patch exists, is non-empty and
// touches only the briefed files. The behaviour is pinned by the cases inside the patch (gh-cmd.test.mjs, close-coordinator.test.mjs, human-guard-override.test.mjs, push-init.test.mjs and the others).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s8-a-close-and-push-stop-names-its-exact-steps-with-the-flags-each-script-takes.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/close-coordinator.mjs",
  "plugins/pipeline-core/scripts/close-coordinator-support.mjs",
  "plugins/pipeline-core/scripts/close-coordinator.test.mjs",
  "plugins/pipeline-core/lib/close-cleanup-receipt.mjs",
  "plugins/pipeline-core/lib/close-chain-guide.mjs",
  "plugins/pipeline-core/scripts/session-cleanup.mjs",
  "plugins/pipeline-core/scripts/session-cleanup.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/lib/finish-feature-close-messages.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/gh-cmd.mjs",
  "plugins/pipeline-core/lib/gh-cmd.test.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-3-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override.test.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/gh-cmd.mjs"), "the gh delivery classifier change is part of the patch");
});
