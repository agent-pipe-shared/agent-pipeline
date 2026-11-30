// SPDX-License-Identifier: SUL-1.0
// C72 W3-K3 (AC-264 closest accepted criterion): shape check of the held patch. The patch is a DELTA on the C72 wave-1 chain plus every wave-2 slice, so it does NOT apply to
// the real checkout before those are applied; this check therefore never runs `git apply` (the notes state the required order). It proves the patch exists, is non-empty and
// touches only the files the briefing names.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PATCH = fileURLToPath(new URL("./c72-w3k3-the-critic-writes-its-own-verdict-and-its-receipt-carries-the-loaded-ruleset.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard-dispatch-budget-part-1.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/lib/critic-session-result.mjs",
  "plugins/pipeline-core/scripts/critic-packet-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-packet-preflight.test.mjs",
  "plugins/pipeline-core/lib/critic-packet-checkout.mjs",
  "plugins/pipeline-core/scripts/critic-claude-host.mjs",
  "plugins/pipeline-core/lib/critic-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/lib/pins/critic-receipt-carries-the-loaded-ruleset-id.test.mjs",
  "plugins/pipeline-core/lib/pins/a-critic-writes-only-its-own-verdict-path.test.mjs",
]);

test("the W3-K3 patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0, "the patch is empty");
});

test("the W3-K3 patch touches only the files the briefing names", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap(([, from, to]) => [from, to]);
  assert.ok(touched.length > 0, "the patch names no file");
  const foreign = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(foreign, [], `files outside the briefed set: ${foreign.join(", ")}`);
});
