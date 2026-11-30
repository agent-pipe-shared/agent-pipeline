// SPDX-License-Identifier: SUL-1.0
// C74 W4b: the held patch exists, is non-empty and touches only the briefed files. It does not apply the patch (it is a delta on c73b-int head 169f326e5).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c74-w4b-telemetry-from-the-ledger-no-close-push-probing-progress-readback-one-counter.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/lib/finish-feature-close-messages.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/lib/slice-queue.mjs",
  "plugins/pipeline-core/scripts/slice-queue.test.mjs",
  "plugins/pipeline-core/lib/slice-queue.test.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.test.mjs",
  "plugins/pipeline-core/lib/module-dispatch-scope.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.test.mjs",
  "harness/config/verify-case-completion-augmentations.v1.json",
]);

test("C74 W4b: the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("C74 W4b: the patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^\+\+\+ b\/(.+)$/gmu)].map((match) => match[1]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual(touched.filter((path) => !ALLOWED.has(path)), []);
});
