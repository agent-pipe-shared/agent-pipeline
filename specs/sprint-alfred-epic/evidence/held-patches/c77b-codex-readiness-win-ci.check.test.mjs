// SPDX-License-Identifier: SUL-1.0
// C77b held-patch check: the patch and notes exist, are non-empty, and touch only the eight briefed files.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c77b-codex-readiness-win-ci.patch", import.meta.url));
const NOTES = fileURLToPath(new URL("./c77b-codex-readiness-win-ci.notes.md", import.meta.url));
const ALLOWED = [
  "plugins/pipeline-core/agents/readiness-reviewer.md",
  "plugins/pipeline-core/install-agy.test.mjs",
  "plugins/pipeline-core/lib/design-review-briefing.mjs",
  "plugins/pipeline-core/lib/onboarding-initial-answers-transaction.mjs",
  "plugins/pipeline-core/lib/onboarding-initial-answers-transaction.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/design-course.md",
];

test("the patch and notes exist and are non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(statSync(NOTES).size > 0);
});

test("the patch touches only the eight briefed files and carries both hotfixes", () => {
  const patchText = readFileSync(PATCH, "utf8");
  const files = [...patchText.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of files) assert.ok(ALLOWED.includes(file), `unexpected file in the patch: ${file}`);
  for (const file of ALLOWED) assert.ok(files.includes(file), `the patch must change ${file}`);
  assert.match(patchText, /agent_type:\s*"explorer"/u);
  assert.match(patchText, /fork_turns:\s*"none"/u);
  assert.match(patchText, /CODEX READ-ONLY ACCESS:/u);
  assert.match(patchText, /USERPROFILE/u);
  assert.match(patchText, /hardenWindowsPrivateFile/u);
  assert.match(patchText, /INITIAL-ANSWERS-JOURNAL-UNSAFE/u);
});
