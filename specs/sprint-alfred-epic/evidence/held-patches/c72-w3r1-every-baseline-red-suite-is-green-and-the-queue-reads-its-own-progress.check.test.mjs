// SPDX-License-Identifier: SUL-1.0
// C72 W3-R1 held-patch check (criterion AC-264, closest existing accepted criterion; PRD and Spec unchanged).
// The patch is a delta on the C72 wave-1 chain plus every wave-2 slice, so it is NOT applied to the repository here:
// this file only reads the patch text and checks that it exists and touches nothing but the briefed files.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c72-w3r1-every-baseline-red-suite-is-green-and-the-queue-reads-its-own-progress.patch");

const ALLOWED = new Set([
  "harness/scripts/check-doc-contracts.mjs",
  "harness/scripts/check-doc-contracts.test.mjs",
  "harness/scripts/check-module-cluster-reachability.mjs",
  "harness/scripts/check-module-cluster-reachability.test.mjs",
  "harness/scripts/check-product-capability-inventory.mjs",
  "harness/scripts/check-product-capability-inventory.test.mjs",
  "plugins/pipeline-core/reader-inputs/product-capability-inventory.json",
  "plugins/pipeline-core/lib/guard/entry-gates.mjs",
  "plugins/pipeline-core/lib/guard/entry-gates-greenfield-pending.test.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.test.mjs",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json",
  "plugins/pipeline-core/lib/hook-phase-cost.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-stop-pair.test.mjs",
  "plugins/pipeline-core/lib/pins/agent-obligations-synopses-match-the-scripts.test.mjs",
  "plugins/pipeline-core/lib/pins/windows-os-temp-root-dacl-fails-private-state-assurance-for-test-fixtures.test.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
  "plugins/pipeline-core/scripts/codex-critic-host.test.mjs",
  "plugins/pipeline-core/scripts/codex-critic-host.mjs",
  "plugins/pipeline-core/scripts/codex-critic-host-part-1.mjs",
  "plugins/pipeline-core/scripts/codex-critic-host-part-2.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/scripts/slice-queue.test.mjs",
  "plugins/pipeline-core/lib/slice-queue.mjs",
  "plugins/pipeline-core/lib/slice-queue-support.mjs",
  "harness/scripts/generate-agent-obligations.mjs",
  "templates/prompts/agent-obligations.md",
  "plugins/pipeline-core/templates/prompts/agent-obligations.md",
]);

test("the W3-R1 patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch is a regular file");
  assert.ok(statSync(patchPath).size > 0, "the patch is not empty");
});

test("the W3-R1 patch touches only the briefed files", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) {
    touched.add(match[1]);
    touched.add(match[2]);
  }
  assert.ok(touched.size > 0, "the patch names at least one file");
  const outside = [...touched].filter((path) => !ALLOWED.has(path)).sort();
  assert.deepEqual(outside, [], "every file in the patch is a briefed file");
});
