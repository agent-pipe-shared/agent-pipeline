// SPDX-License-Identifier: SUL-1.0
// C66 M1 delivery check: the held patch exists, is non-empty and touches only the briefed files.
// It is a delta on the held patch c66b, so it is NOT applied against the repository here.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c66-m1-guidance-messages.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/design-course-coordinator.mjs",
  "plugins/pipeline-core/scripts/design-course-coordinator.test.mjs",
  "plugins/pipeline-core/agents/readiness-reviewer.md",
  "plugins/pipeline-core/hooks/post-compact-reground.mjs",
  "plugins/pipeline-core/hooks/post-compact-reground.test.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity-c34-7.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/SKILL.md",
  "plugins/pipeline-core/skills/pipeline-start/pipeline-start-v3.test.mjs",
]);

test("the C66 M1 patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the C66 M1 patch touches only the briefed files", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected file in the patch: ${path}`);
});
