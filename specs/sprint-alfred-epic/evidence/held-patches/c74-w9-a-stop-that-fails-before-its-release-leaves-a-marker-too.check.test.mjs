// SPDX-License-Identifier: SUL-1.0
// C74 W9 (AC-264): the held patch makes a native Goldfish stop that fails between its private observation and the release stage leave the same finisher marker a failure inside the release leaves.
// Plain node:test file; it reads the patch text only (the patch is a delta on c74-int head fda42330e, so it is not applied here).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = join(dirname(fileURLToPath(import.meta.url)), "c74-w9-a-stop-that-fails-before-its-release-leaves-a-marker-too.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-parallel-stops.test.mjs",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "harness/scripts/check-verify-case-completion.test.mjs",
]);

test("C74W9-1 the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

const text = () => readFileSync(PATCH, "utf8");

test("C74W9-2 the patch touches only the finalizer, the parallel-stops suite, its case ids and its VCR01 pin", () => {
  const files = [...text().matchAll(/^diff --git a\/(\S+) b\/\S+$/gmu)].map((m) => m[1]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
  for (const file of ALLOWED) assert.ok(files.includes(file), `expected file missing from the patch: ${file}`);
});

test("C74W9-3 the marker is written before the record write with a phase, and the finisher heals an early phase", () => {
  const body = text();
  assert.match(body, /^\+.*phase: "observed"/mu);
  assert.match(body, /^\+.*phase: "record-published"/mu);
  assert.match(body, /^\+.*record-not-published/mu);
  assert.match(body, /^\+.*"NGPS1C"/mu);
});
