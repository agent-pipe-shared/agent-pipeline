// SPDX-License-Identifier: SUL-1.0
// C74 W7b delivery check (AC-264 closest binding): the held patch exists, is non-empty and touches only the briefed files.
// It does NOT run git apply against the repository: the patch is a delta on c74-int head f6c37c541 (candidate 74 with W6); the notes state the order.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const PATCH = join(DIR, "c74-w7b-agy-latency-line-and-the-last-small-text-and-count-fixes.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/lib/copy-safe-command.mjs",
  "plugins/pipeline-core/lib/copy-safe-command.test.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.test.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.test.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.test.mjs",
  "plugins/pipeline-core/lib/feature-package-registration-support.mjs",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "harness/scripts/check-verify-case-completion.test.mjs",
]);

test("the C74 W7b held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the C74 W7b held patch touches only the briefed files and carries the Antigravity latency line", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `${file} is outside the briefed scope`);
  assert.ok(files.includes("plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs"));
  assert.match(text, /PIPELINE_HOOK_LATENCY_FILE/u);
});
