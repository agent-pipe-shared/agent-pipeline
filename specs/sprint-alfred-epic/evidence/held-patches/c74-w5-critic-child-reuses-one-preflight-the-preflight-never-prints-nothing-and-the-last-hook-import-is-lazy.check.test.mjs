// SPDX-License-Identifier: SUL-1.0
// C74 W5: the held patch exists, is non-empty and touches only the briefed files. It does not apply the patch (it is a delta on c74-int head 80549f549, candidate 74).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c74-w5-critic-child-reuses-one-preflight-the-preflight-never-prints-nothing-and-the-last-hook-import-is-lazy.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.continuity-drift.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/lib/guard/denial-telemetry.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch-latency.test.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "harness/scripts/check-verify-case-completion.test.mjs",
]);

test("C74 W5: the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("C74 W5: the patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^\+\+\+ b\/(.+)$/gmu)].map((match) => match[1]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual(touched.filter((path) => !ALLOWED.has(path)), []);
});
