// SPDX-License-Identifier: SUL-1.0
// C70 H check: the held patch exists, is non-empty and touches only files of the briefed clone scope. It does not run `git apply` against the
// repository: the patch is a delta on the held patch of C70 waves 1 and 2 (see the notes file for the required apply order).
// The briefed scope also names the early-scan files (the preflight, its test, the new module, the new pin); this patch delivers only items 2 and 3
// (see the notes: the early scan was stopped), so the check asserts a subset, not equality.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c70-h-secret-scan-before-the-first-critic-round.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/critic-first-round-secret-scan.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks-reproduction-gate.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks-reproduction-gate.test.mjs",
  "plugins/pipeline-core/lib/gitleaks-core.mjs",
  "plugins/pipeline-core/skills/close-feature/references/close-feature-detail.md",
  "plugins/pipeline-core/lib/pins/close-secret-scan-runs-before-the-first-critic-round.test.mjs",
  "plugins/pipeline-core/lib/pins/security-close-chain-is-hard-per-calibration.test.mjs",
]);
const DELIVERED = [
  "plugins/pipeline-core/lib/gitleaks-core.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks-reproduction-gate.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks-reproduction-gate.test.mjs",
  "plugins/pipeline-core/skills/close-feature/references/close-feature-detail.md",
];

test("c70-h: the patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("c70-h: the patch touches only files of the briefed clone scope, and the preflight stays untouched", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch carries at least one file diff");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed scope");
  for (const path of DELIVERED) assert.ok(touched.includes(path), `${path} is part of the patch`);
  assert.ok(!touched.includes("plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs"), "the stopped early scan did not edit the write-free preflight");
});
