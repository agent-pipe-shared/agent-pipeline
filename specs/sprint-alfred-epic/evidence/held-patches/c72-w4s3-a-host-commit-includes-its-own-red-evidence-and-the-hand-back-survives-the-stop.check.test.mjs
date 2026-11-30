// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w4s3-a-host-commit-includes-its-own-red-evidence-and-the-hand-back-survives-the-stop (C72 W4-S3; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 chain through W3-K3, so it is NOT applied here: it applies only after that chain.
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w4s3-a-host-commit-includes-its-own-red-evidence-and-the-hand-back-survives-the-stop.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/agy-host-commit-admission.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-execution.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/scripts/land-wave.mjs",
  "plugins/pipeline-core/scripts/land-wave.test.mjs",
  "plugins/pipeline-core/lib/writer-commit-capability.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.test.mjs",
  "plugins/pipeline-core/lib/pins/a-host-commit-carries-only-its-own-red-evidence.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0);
  assert.ok(text.startsWith("diff --git "), "a git diff");
});

test("the patch touches only the allowed files", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)];
  assert.ok(files.length > 0);
  for (const [, from, to] of files) {
    assert.equal(from, to, `no rename or copy: ${from} -> ${to}`);
    assert.ok(ALLOWED.has(to), `${to} is outside the briefed scope`);
  }
});

test("the patch carries the three items: the forced stage of the own evidence literal, the kept hand-back and the closed writer-output list", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["ignoredOwnRedEvidence", "isOwnRedEvidencePath", "readNativeGoldfishStopHandback", "IGNORED_WRITER_OUTPUTS", "isIgnoredWriterOutputPath"]) {
    assert.ok(text.includes(needle), needle);
  }
});
