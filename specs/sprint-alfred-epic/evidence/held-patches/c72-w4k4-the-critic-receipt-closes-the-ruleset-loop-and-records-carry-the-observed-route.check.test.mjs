// SPDX-License-Identifier: SUL-1.0
// C72 W4-K4 (AC-264 closest accepted criterion): shape check of the held patch. The patch is a DELTA on the C72 chain through W3-R1, so it does NOT apply to the real
// checkout before that chain is applied; this check therefore never runs `git apply` (the notes state the required order). It proves the patch exists, is non-empty and
// touches only the files the briefing names.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PATCH = fileURLToPath(new URL("./c72-w4k4-the-critic-receipt-closes-the-ruleset-loop-and-records-carry-the-observed-route.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/session-critic-finalizer-read.mjs",
  "plugins/pipeline-core/lib/critic-session-result.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/lib/review-admission-read-support-1.mjs",
  "plugins/pipeline-core/scripts/close-coordinator.mjs",
  "plugins/pipeline-core/scripts/close-coordinator.test.mjs",
  "plugins/pipeline-core/agents/critic.md",
  "templates/prompts/critic-review.md",
  "plugins/pipeline-core/templates/prompts/critic-review.md",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.test.mjs",
  "plugins/pipeline-core/scripts/codex-critic-app-server.mjs",
  "plugins/pipeline-core/scripts/codex-critic-host.test.mjs",
  "plugins/pipeline-core/lib/capture-evidence-core.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
]);

test("the W4-K4 patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0, "the patch is empty");
});

test("the W4-K4 patch touches only the files the briefing names", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap(([, from, to]) => [from, to]);
  assert.ok(touched.length > 0, "the patch names no file");
  const foreign = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(foreign, [], `files outside the briefed set: ${foreign.join(", ")}`);
});
