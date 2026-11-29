// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c71-ab-verdict-receipt-never-writes-from-a-read-only-script (candidate 71, fix of C71-V, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of candidate 70, the first C71
// slices and ADRs, every C71 slice through C71-T, the ADR-0127 addendum, C71-U, C71-V, C71-W, C71-R2 and C71-X (the clone base commit), so it applies only after those (see the notes file for the
// order); the behaviour is pinned by lib/verdict-receipt.test.mjs (VR25 to VR27), hooks/pretool-dispatch.parity.test.mjs (PTD-47) and hooks/guard-gate-strength.test.mjs (GST33).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c71-ab-verdict-receipt-never-writes-from-a-read-only-script.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/verdict-receipt.mjs",
  "plugins/pipeline-core/lib/verdict-receipt.test.mjs",
  "plugins/pipeline-core/lib/verdict-receipt-record.mjs",
  "plugins/pipeline-core/lib/governance-scope.mjs",
  "plugins/pipeline-core/lib/installed-plugin-attestation.mjs",
  "plugins/pipeline-core/lib/windows-private-state.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.parity.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs",
  "docs/guard-maintenance-window-threat-model.md",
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
