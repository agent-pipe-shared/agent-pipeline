// SPDX-License-Identifier: SUL-1.0
// Purpose: pins the c70-y1b held patch: it exists, is non-empty and touches only the case-completion checker, its test file,
// the completion registry and the verify-command-preflight test. It does not run git apply: the patch is a delta on the C70 waves 1 to 7
// and the ADR-0056 T1 addendum, so it applies only after them (see the notes file).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchUrl = new URL("./c70-y1b-case-completion-classifier-masks-regex-literals-with-registry.patch", import.meta.url);
const ALLOWED = [
  "harness/config/verify-case-completion.v1.json",
  "harness/scripts/check-verify-case-completion.mjs",
  "harness/scripts/check-verify-case-completion.test.mjs",
  "plugins/pipeline-core/lib/verify-command-preflight.test.mjs",
];

test("c70-y1b patch exists and is non-empty", () => {
  assert.ok(statSync(fileURLToPath(patchUrl)).size > 0);
});

test("c70-y1b patch touches only the checker, its test, the registry and the preflight test", () => {
  const text = readFileSync(patchUrl, "utf8");
  const files = [...new Set([...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]))].sort();
  assert.ok(files.length > 0);
  assert.deepEqual(files.filter((file) => !ALLOWED.includes(file)), []);
  assert.ok(files.includes("harness/scripts/check-verify-case-completion.mjs"), "the classifier fix is part of the patch");
  assert.ok(files.includes("harness/scripts/check-verify-case-completion.test.mjs"), "the pins move with the classifier");
});
