// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w4g3-the-guard-holds-a-timed-out-wait-and-every-guard-follow-up-lands (C72 W4-G3; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 chain through W3-R1, so it is NOT applied here: it applies only after that chain (see the notes file).
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w4g3-the-guard-holds-a-timed-out-wait-and-every-guard-follow-up-lands.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs",
  "plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-1.mjs",
  "plugins/pipeline-core/hooks/guard-push.mjs",
  "plugins/pipeline-core/hooks/guard-push.test.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/lib/guard-command-grammar-core.mjs",
  "plugins/pipeline-core/lib/pins/in-project-searches-with-file-filters-are-admitted.test.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/powershell-cmdlet-writes.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.mjs",
  "plugins/pipeline-core/lib/guard/gate-strength-lane.mjs",
  "plugins/pipeline-core/lib/guard/guard-split-contract.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0);
  assert.ok(text.startsWith("diff --git "), "a git diff");
});

test("the patch touches only the allowed files, with no rename or copy", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)];
  assert.ok(files.length > 0);
  for (const [, from, to] of files) {
    assert.equal(from, to, `no rename or copy: ${from} -> ${to}`);
    assert.ok(ALLOWED.has(to), `${to} is outside the briefed scope`);
  }
});

test("the patch carries the six items", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["awaiting-signature", "GUARD-PUSH-FORGED-OVERRIDE", "commit-pipeline-owned", "module-slice-proposal", "SHARED_PATH", "classifyPowerShellCmdlets"]) {
    assert.ok(text.includes(needle), needle);
  }
});
