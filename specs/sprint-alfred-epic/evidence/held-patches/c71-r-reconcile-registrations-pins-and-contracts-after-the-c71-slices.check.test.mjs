// SPDX-License-Identifier: SUL-1.0
// C71-R (AC-264): checks the held patch of this slice. It does not run git apply against the repository: the patch is a delta on candidate 70, the first C71 slices and ADRs,
// and every C71 slice through C71-P and C71-I2, which must be applied first.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";

const PATCH = new URL("./c71-r-reconcile-registrations-pins-and-contracts-after-the-c71-slices.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-dispatch-host-support.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.test.mjs",
  "plugins/pipeline-core/lib/dispatch-policy.test.mjs",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.test.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "harness/verify-suites.json",
  "docs/product-capability-inventory.json",
  "architecture/map/pipeline-core-lib.md",
  "architecture/map/pipeline-core-guard.md",
  "architecture/map/pipeline-core-scripts.md",
  "architecture/map/pipeline-core-hooks.md",
  "plugins/pipeline-core/templates/prompts/critic-review.md",
  "plugins/pipeline-core/roles/critic.md",
  "scripts/transcript-cost-profile.mjs",
  "scripts/hook-bench.mjs",
  "docs/operating-tools.md",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the files of the slice and carries its core changes", () => {
  const paths = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(paths.length > 0, "the patch holds at least one file diff");
  for (const path of paths) assert.ok(ALLOWED.has(path), `${path} is outside the slice`);
  for (const core of ["plugins/pipeline-core/hooks/guard-dispatch-host-support.mjs", "plugins/pipeline-core/hooks/guard-dispatch.test.mjs", "harness/verify-suites.json", "scripts/hook-bench.mjs", "scripts/transcript-cost-profile.mjs"]) {
    assert.ok(paths.includes(core), `${core} is part of the patch`);
  }
  assert.ok(!paths.includes("architecture/baseline.json"), "the contract-bypass ratchet is never raised");
});
