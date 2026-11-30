// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s12-a-declined-pipeline-means-native-work-and-is-not-asked-again (C73 S12; AC-264 is the closest accepted criterion).
// The patch is a delta on the repository state PLUS the held patch c73-int2 head 3788f571a, so this check does NOT run `git apply` against the repository: it asserts that the
// patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch (onboarding-consent-mark.test.mjs, pipeline-start-preflight.test.mjs,
// codex-session-start-hint.test.mjs SSH001/SSH010, governance-scope.test.mjs C73-S12).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s12-a-declined-pipeline-means-native-work-and-is-not-asked-again.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/skills/pipeline-start/SKILL.md",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-scope.mjs",
  "plugins/pipeline-core/lib/governance-scope.mjs",
  "plugins/pipeline-core/hooks/codex-session-start-hint.mjs",
  "plugins/pipeline-core/hooks/codex-session-start-hint.test.mjs",
  "plugins/pipeline-core/scripts/onboarding-consent-mark.mjs",
  "plugins/pipeline-core/scripts/onboarding-consent-mark.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/lib/governance-scope.test.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-scope.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/onboarding-consent-mark.mjs"), "the decline recorder is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs"), "the printed declineRecordAction is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/skills/pipeline-start/SKILL.md"), "the skill rule is part of the patch");
});
