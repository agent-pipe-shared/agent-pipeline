// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-g9a-the-usage-ledger-sums-a-whole-run-and-the-audit-sees-child-sessions (C73 G9a; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the c73-int2 head 26d79f26d, so it does NOT apply to the repository root until that head is applied first (see the notes file for the order); this check
// therefore runs no `git apply` against the repository and no producer or product run. It asserts that the patch exists, is non-empty and touches only the briefed files.
// The behaviour is pinned by the cases inside the patch (usage-ledger.test.mjs, runner-transcript-recovery.test.mjs, codex-own-session-audit-export-missing.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-g9a-the-usage-ledger-sums-a-whole-run-and-the-audit-sees-child-sessions.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/usage-ledger.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/lib/runner-own-session-audit.mjs",
  "plugins/pipeline-core/lib/pins/codex-own-session-audit-export-missing.test.mjs",
  "plugins/pipeline-core/lib/runner-transcript-recovery-cli-support.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.test.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery-hosts.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/transcript-forensics.md",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/usage-ledger.mjs"), "the run mode is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/runner-own-session-audit.mjs"), "the phase attribution is part of the patch");
});
