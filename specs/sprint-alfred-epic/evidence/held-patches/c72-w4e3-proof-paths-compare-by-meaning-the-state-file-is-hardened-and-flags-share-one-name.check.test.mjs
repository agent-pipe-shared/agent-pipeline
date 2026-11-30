// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w4e3-proof-paths-compare-by-meaning-the-state-file-is-hardened-and-flags-share-one-name (C72 W4-E3; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 chain through W3-R1, so it is NOT applied here: it applies only after that chain (the notes state the order).
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w4e3-proof-paths-compare-by-meaning-the-state-file-is-hardened-and-flags-share-one-name.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-state-c34-4.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/lib/windows-private-state.test.mjs",
  "plugins/pipeline-core/lib/critic-po-exception-host.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/lib/po-human-approval-core.mjs",
  "plugins/pipeline-core/lib/runner-switch.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-1.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-approve-push-argv-closure.test.mjs",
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

test("the patch carries the meaning comparison, the state-file hardening and the new pin", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["proofPathSameMeaning", "proofFlagsMatchMirror", "hardenWindowsPrivateFile", "PS-CONTINUITY-COMMITTED-PRIVATE-STATE-NOT-SECURE", "a-proof-path-compares-by-meaning-on-windows.test.mjs"]) {
    assert.ok(text.includes(needle), needle);
  }
});
