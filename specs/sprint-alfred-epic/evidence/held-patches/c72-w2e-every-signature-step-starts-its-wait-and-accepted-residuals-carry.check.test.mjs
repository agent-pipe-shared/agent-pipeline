// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c72-w2e-every-signature-step-starts-its-wait-and-accepted-residuals-carry (candidate 72, slice W2-E; AC-264 is the closest existing accepted criterion, Spec unchanged).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run git apply against the repository: the patch is the delta on the C72 wave-1 chain plus W2-R0, so it
// applies only after those are applied (see the notes). The behaviour is pinned by the cases the patch adds to the suites it names, which run in the slice clone.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c72-w2e-every-signature-step-starts-its-wait-and-accepted-residuals-carry.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-3-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-4-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-6-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-7-core.mjs",
  "plugins/pipeline-core/scripts/guard-human-override.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.mjs",
  "plugins/pipeline-core/hooks/codex-hooks.json",
  "plugins/pipeline-core/hooks/antigravity-stop-hook.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-2.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-3.mjs",
  "plugins/pipeline-core/lib/critic-verify-readiness.mjs",
  "plugins/pipeline-core/lib/critic-verify-readiness-read.mjs",
  "plugins/pipeline-core/lib/critic-lapsed-findings.mjs",
  "plugins/pipeline-core/lib/review-admission-read-support-1.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  "plugins/pipeline-core/lib/human-guard-override.test.mjs",
  "plugins/pipeline-core/scripts/guard-human-override.test.mjs",
  "plugins/pipeline-core/lib/pins/an-accepted-residual-carries-along-its-finding-lineage.test.mjs",
  "docs/adr/0111-a-residual-accepted-critic-round-resolves-carried-findings-after-a-reviewed-code-correction.md",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
