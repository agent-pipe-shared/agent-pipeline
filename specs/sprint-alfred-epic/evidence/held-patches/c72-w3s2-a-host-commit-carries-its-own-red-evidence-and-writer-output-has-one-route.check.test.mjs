// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w3s2-a-host-commit-carries-its-own-red-evidence-and-writer-output-has-one-route (C72 W3-S2; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 wave-1 chain plus all landed wave-2 slices up to W2-S1, so it is NOT applied here: it applies only after that chain.
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w3s2-a-host-commit-carries-its-own-red-evidence-and-writer-output-has-one-route.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-observation.mjs",
  "plugins/pipeline-core/lib/dispatch-record-write-core.mjs",
  "plugins/pipeline-core/lib/dispatch-authorship-verify-core.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "harness/scripts/check-dispatch-provenance.mjs",
  "harness/scripts/check-dispatch-provenance.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs",
  "plugins/pipeline-core/lib/writer-commit-capability.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/pins/stale-approval-repair-names-rebind-approval.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-observation.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-authorship-verify.test.mjs",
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

test("the patch carries the pin and the one shared predicate", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["a-host-commit-carries-only-its-own-red-evidence.test.mjs", "isOwnRedEvidencePath", "ownRedEvidencePath"]) {
    assert.ok(text.includes(needle), needle);
  }
});
