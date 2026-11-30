// SPDX-License-Identifier: SUL-1.0
// C74 W6 delivery check (AC-264 closest binding): the held patch exists, is non-empty and touches only the briefed files.
// It does NOT run git apply against the repository: the patch is a delta on c74-int head 697bdfc0d (candidate 74 with W5); the notes state the order.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const PATCH = join(DIR, "c74-w6-read-and-bash-hooks-skip-the-onboarding-graph-and-the-critic-reuse-record-is-private.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/denial-telemetry.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch-latency.test.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.continuity-drift.test.mjs",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "harness/scripts/check-verify-case-completion.test.mjs",
]);

test("the C74 W6 held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the C74 W6 held patch touches only the briefed files and carries the private-tree record", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `${file} is outside the briefed scope`);
  assert.ok(files.includes("plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs"));
  assert.match(text, /agent-pipeline/u);
});
