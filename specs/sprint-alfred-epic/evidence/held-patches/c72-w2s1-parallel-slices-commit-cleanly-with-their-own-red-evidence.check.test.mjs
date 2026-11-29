// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w2s1-parallel-slices-commit-cleanly-with-their-own-red-evidence (C72 W2-S1; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 wave-1 chain plus W2-R0, so it is NOT applied here: it applies only after that chain.
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w2s1-parallel-slices-commit-cleanly-with-their-own-red-evidence.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/agy-host-commit-admission.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-return.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.mjs",
  "plugins/pipeline-core/hooks/native-goldfish-host.mjs",
  "plugins/pipeline-core/lib/stage0-commit-footprint.mjs",
  "plugins/pipeline-core/lib/commit-message-policy.mjs",
  "plugins/pipeline-core/scripts/land-wave.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-return.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.test.mjs",
  "plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs",
  "plugins/pipeline-core/scripts/land-wave.test.mjs",
  "plugins/pipeline-core/lib/pins/parallel-host-commits-carry-their-own-red-evidence.test.mjs",
  "docs/adr/0101-the-stage-0-fast-path-admits-small-changes-with-tests-at-any-rigor.md",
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

test("the patch carries the pin and the runner-neutral code helper", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["parallel-host-commits-carry-their-own-red-evidence.test.mjs", "neutralHostCommitFailure", "isStage0WriterOutputPath"]) {
    assert.ok(text.includes(needle), needle);
  }
});
