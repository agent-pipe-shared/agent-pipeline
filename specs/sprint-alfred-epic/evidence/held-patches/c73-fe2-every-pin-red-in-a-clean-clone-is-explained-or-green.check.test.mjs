// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-fe2-every-pin-red-in-a-clean-clone-is-explained-or-green (C73 FE2; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the integration state c73-int2 head ca5f0e3e5, so it does NOT apply to the repository root until that state is applied first (see the notes).
// This check therefore runs no `git apply`, no producer and no product run: it asserts that the patch exists, is non-empty and touches only pin test files
// under plugins/pipeline-core/lib/pins/ (never source-checkout-gate.mjs) and, only if a case id changes, the case-completion augmentations file.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-fe2-every-pin-red-in-a-clean-clone-is-explained-or-green.patch");

const AUGMENTATIONS = "harness/config/verify-case-completion-augmentations.v1.json";

function allowed(path) {
  if (path === AUGMENTATIONS) return true;
  return /^plugins\/pipeline-core\/lib\/pins\/[^/]+\.test\.mjs$/u.test(path);
}

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only pin test files and the augmentations file", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !allowed(path)), [], "no file outside the pin tests is touched");
  assert.ok(!touched.some((path) => path.endsWith("source-checkout-gate.mjs")), "source-checkout-gate.mjs stays unchanged");
});
