// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s5a-the-close-shows-its-quality-gaps-before-the-signature-and-takes-one-triage-batch (C73 S5a; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the repository state PLUS the held patch c73-s3-a-shown-signing-command-is-recognised-and-the-one-shot-names-every-prerequisite, so this check does NOT run `git apply`
// against the repository: it asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch (finish-feature.test.mjs and
// security-scan.test.mjs "C73 S5a" cases, close-quality-readback.test.mjs "C73 S5a" cases).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s5a-the-close-shows-its-quality-gaps-before-the-signature-and-takes-one-triage-batch.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/finish-feature-close-messages.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.test.mjs",
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/scripts/security-scan.test.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/security-triage-receipt.mjs"), "the batch writer and the limit constant are part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/finish-feature.test.mjs"), "the behavioural regression cases are part of the patch");
});
