// SPDX-License-Identifier: SUL-1.0
// C70 S2 (G6, AC-264): the held patch exists and touches only the named files. It is a delta on C70 waves 1 to 7 and the
// ADR-0056 T1 addendum, so it is NOT applied against the repository here (see the notes for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c70-s2-script-synopses-through-the-obligations-generator.patch");
const ALLOWED = new Set([
  "harness/scripts/generate-agent-obligations.mjs",
  "harness/scripts/generate-agent-obligations.test.mjs",
  "templates/prompts/agent-obligations.md",
  "plugins/pipeline-core/templates/prompts/agent-obligations.md",
  "plugins/pipeline-core/lib/pins/agent-obligations-synopses-match-the-scripts.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.test.mjs",
  "plugins/pipeline-core/scripts/agy-native-integrate.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
]);

test("C70-S2 check: the patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("C70-S2 check: the patch touches only the named files", () => {
  const files = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});
