// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72b-o1-activation-restart-is-one-line-and-resumes-without-reinspection (C72b O1; AC-264 is the closest accepted criterion).
// The patch is a delta on candidate 72 applied plus the C72b guard-run fix, so it is NOT applied here: it applies only after that chain (no git apply in this check).
// This check asserts the patch exists, is non-empty and touches only files the briefing allows (a subset is fine: an item that needed a file outside the scope is a follow-up, not a patch entry).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72b-o1-activation-restart-is-one-line-and-resumes-without-reinspection.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/codex-onboarding-launch.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.test.mjs",
  "plugins/pipeline-core/scripts/onboarding-consent-mark.mjs",
  "plugins/pipeline-core/scripts/onboarding-consent-mark.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/lib/agy-start-hint.mjs",
  "plugins/pipeline-core/hooks/antigravity-start-hint.test.mjs",
  "plugins/pipeline-core/lib/agy-central-snapshot.mjs",
  "plugins/pipeline-core/install-agy.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
  "plugins/pipeline-core/skills/pipeline-start/references/resume-hint.md",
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
