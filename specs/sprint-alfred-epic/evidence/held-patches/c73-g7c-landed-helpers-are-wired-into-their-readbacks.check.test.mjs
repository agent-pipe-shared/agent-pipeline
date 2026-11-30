// SPDX-License-Identifier: SUL-1.0
// Held-patch check for c73-g7c (AC-264 is the closest accepted criterion): the patch exists, is non-empty and touches only the named files.
// It does not apply the patch: the patch is a delta on c73-int2 head 50844bb5a (see the notes for the required order).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patch = readFileSync(join(here, "c73-g7c-landed-helpers-are-wired-into-their-readbacks.patch"), "utf8");
const touched = () => [...patch.matchAll(/^diff --git a\/(\S+) b\//gm)].map((m) => m[1]);

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/scripts/governance-scope-diagnose.mjs",
  "docs/audit-bundles-technical.md",
  "plugins/pipeline-core/lib/feature-package-registration.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-1.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs",
  "plugins/pipeline-core/lib/c73-wiring-follow-ups.test.mjs",
]);

test("c73-g7c patch exists, is non-empty and touches only the named files", () => {
  assert.ok(patch.length > 0);
  const files = touched();
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `outside the named files: ${file}`);
  assert.ok(files.includes("plugins/pipeline-core/lib/c73-wiring-follow-ups.test.mjs"));
});
