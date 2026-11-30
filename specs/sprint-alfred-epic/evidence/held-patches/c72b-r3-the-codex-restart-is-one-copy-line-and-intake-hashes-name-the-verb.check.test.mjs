// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c72b-r3-the-codex-restart-is-one-copy-line-and-intake-hashes-name-the-verb (C72b slice R3, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of
// the held patch c72b-g2b-shell-reads-outside-the-root-stay-admitted-per-d96 (the clone base commit), so it applies only after that one (see the notes file for the order).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c72b-r3-the-codex-restart-is-one-copy-line-and-intake-hashes-name-the-verb.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-4.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
  "plugins/pipeline-core/scripts/project-onboarding-v3-argv-closure.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/SKILL.md",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
  "plugins/pipeline-core/skills/pipeline-start/references/resume-hint.md",
  "plugins/pipeline-core/hooks/antigravity-start-hint.mjs",
  "plugins/pipeline-core/hooks/antigravity-start-hint.test.mjs",
  "plugins/pipeline-core/lib/claude-intake-prompt-capture.mjs",
  "plugins/pipeline-core/lib/claude-intake-prompt-capture.test.mjs",
  "plugins/pipeline-core/hooks/claude-intake-prompt-capture.mjs",
  "plugins/pipeline-core/hooks/claude-intake-prompt-capture.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
