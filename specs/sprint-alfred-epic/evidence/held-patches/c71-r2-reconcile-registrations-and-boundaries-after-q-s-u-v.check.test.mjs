// SPDX-License-Identifier: SUL-1.0
// C71-R2 (AC-264, closest existing accepted criterion; PRD and Spec unchanged): the held patch exists, is not empty and touches only the registration,
// map, documentation, close-readback and derived files this slice is briefed to change. It does not run `git apply` against the repository: the patch is a delta on
// candidate 70, the first C71 slices and ADRs, every C71 slice through C71-T, the ADR-0127 addendum, C71-U and C71-V (see the notes for the order).
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c71-r2-reconcile-registrations-and-boundaries-after-q-s-u-v.patch", import.meta.url));
// The briefed files, plus the files that the derived-file refresh and the overview generator rewrite after them (inventory capability list and baseline,
// reader inputs and their pinned snapshot digest, case-completion augmentation rows, the generated architecture overview).
const ALLOWED = new Set([
  "harness/verify-suites.json",
  "harness/config/verify-case-completion.v1.json",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "architecture/map/pipeline-core-lib.md",
  "architecture/map/pipeline-core-guard.md",
  "architecture/map/pipeline-core-hooks.md",
  "architecture/map/pipeline-core-scripts.md",
  "architecture/map/overview.html",
  "docs/operating-tools.md",
  "docs/product-capability-inventory.json",
  "plugins/pipeline-core/reader-inputs/manifest.json",
  "plugins/pipeline-core/reader-inputs/product-capability-inventory.json",
  "plugins/pipeline-core/lib/doc-reader-documentation-snapshot.mjs",
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.mjs",
  "plugins/pipeline-core/scripts/close-coordinator-support.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
]);

const patchText = () => readFileSync(patchPath, "utf8");
const touched = () => [...new Set([...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]))].sort();

test("R2-1 the held patch exists and is not empty", () => {
  assert.equal(existsSync(patchPath), true);
  assert.ok(statSync(patchPath).size > 0);
});

test("R2-2 the held patch touches only the briefed and the derived files", () => {
  const files = touched();
  assert.ok(files.length > 0);
  assert.deepEqual(files.filter((file) => !ALLOWED.has(file)), []);
});

test("R2-3 the patch registers the three suites and declares no raise of the architecture baseline", () => {
  const text = patchText();
  for (const name of ["spec-user-guide-duty-tests", "verdict-receipt-tests"]) assert.ok(text.includes(`"name": "${name}"`), name);
  assert.ok(text.includes("pretool-dispatch-parity-tests"));
  assert.equal(touched().includes("architecture/baseline.json"), false);
});
