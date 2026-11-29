// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w2g1-powershell-cmdlets-and-hidden-push-shapes-are-refused (C72 W2-G1; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 wave-1 chain (the eleven c72-w1* held patches), so it is NOT applied here: it applies only after that chain.
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w2g1-powershell-cmdlets-and-hidden-push-shapes-are-refused.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/git-cmd.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-2.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.test.mjs",
  "plugins/pipeline-core/lib/pins/powershell-cmdlets-follow-the-posix-lanes.test.mjs",
  "plugins/pipeline-core/lib/pins/hidden-push-shapes-are-refused-on-every-runner.test.mjs",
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

test("the patch carries the two pins and the shared classifier", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["powershell-cmdlets-follow-the-posix-lanes.test.mjs", "hidden-push-shapes-are-refused-on-every-runner.test.mjs", "classifyPowerShellCmdlets"]) {
    assert.ok(text.includes(needle), needle);
  }
});
