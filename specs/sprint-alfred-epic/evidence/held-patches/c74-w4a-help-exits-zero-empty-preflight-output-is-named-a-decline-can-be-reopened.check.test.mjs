// SPDX-License-Identifier: SUL-1.0
// C74 W4a check (AC-264 is the closest accepted criterion): the held patch exists, is non-empty and touches only the briefed files. It does NOT run
// `git apply` against the repository: the patch is a delta on the candidate-73b integration head and applies only after that one.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c74-w4a-help-exits-zero-empty-preflight-output-is-named-a-decline-can-be-reopened.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/repository-mode-promote.mjs",
  "plugins/pipeline-core/scripts/repository-mode-promote.test.mjs",
  "plugins/pipeline-core/scripts/onboarding-consent-mark.mjs",
  "plugins/pipeline-core/scripts/onboarding-consent-mark.test.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-scope.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-scope.test.mjs",
  "plugins/pipeline-core/lib/c73-wiring-follow-ups.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/SKILL.md",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
  "plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs",
  "plugins/pipeline-core/scripts/codex-native-dispatch-prepare.test.mjs",
  "harness/config/verify-case-completion-augmentations.v1.json",
]);

test("C74 W4a: the patch exists and is non-empty", () => {
  assert.equal(existsSync(PATCH), true);
  assert.ok(statSync(PATCH).size > 0);
});

test("C74 W4a: the patch touches only the briefed files and never the preflight itself", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].map((m) => m[2]);
  assert.ok(files.length > 0);
  for (const file of files) assert.equal(ALLOWED.has(file), true, `outside the briefed scope: ${file}`);
  assert.equal(files.some((f) => /pipeline-start-preflight/u.test(f)), false);
});
