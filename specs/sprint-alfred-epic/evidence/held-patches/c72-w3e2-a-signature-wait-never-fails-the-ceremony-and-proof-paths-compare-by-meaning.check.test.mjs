// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w3e2-a-signature-wait-never-fails-the-ceremony-and-proof-paths-compare-by-meaning (C72 W3-E2; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 wave-1 chain plus every wave-2 slice, so it is NOT applied here: it applies only after that chain (the notes state the order).
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w3e2-a-signature-wait-never-fails-the-ceremony-and-proof-paths-compare-by-meaning.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/proof-wait.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-6.mjs",
  "plugins/pipeline-core/scripts/critic-po-exception-host.mjs",
  "plugins/pipeline-core/lib/po-human-approval-core.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/lib/verify-replacement.mjs",
  "plugins/pipeline-core/lib/private-boundary.mjs",
  "plugins/pipeline-core/lib/windows-private-state.test.mjs",
  "plugins/pipeline-core/hooks/hook-governance-scope.test.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  "plugins/pipeline-core/lib/pins/a-proof-path-compares-by-meaning-on-windows.test.mjs",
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

test("the patch carries the awaiting-signature status of a timed-out wait", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["awaiting-signature", "PROOF-WAIT-TIMEOUT", "proof-wait.mjs", "signed-proof-wait.mjs"]) {
    assert.ok(text.includes(needle), needle);
  }
});
