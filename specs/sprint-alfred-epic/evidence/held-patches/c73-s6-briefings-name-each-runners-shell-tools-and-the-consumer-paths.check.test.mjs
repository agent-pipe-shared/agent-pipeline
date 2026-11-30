// C73 S6 held-patch check: the patch exists, is non-empty, and touches only the briefed files.
// It does not run git apply: the patch is a delta on the c72b-x2-a held patch, which must be applied first.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = join(dirname(fileURLToPath(import.meta.url)), "c73-s6-briefings-name-each-runners-shell-tools-and-the-consumer-paths.patch");
const ALLOWED = new Set([
  "harness/scripts/generate-agent-obligations.mjs",
  "harness/scripts/generate-agent-obligations.test.mjs",
  "templates/prompts/agent-obligations.md",
  "templates/prompts/goldfish-task.md",
  "templates/prompts/critic-review.md",
  "plugins/pipeline-core/templates/prompts/agent-obligations.md",
  "plugins/pipeline-core/templates/prompts/goldfish-task.md",
  "plugins/pipeline-core/templates/prompts/critic-review.md",
  "plugins/pipeline-core/skills/pipeline-start/references/antigravity-native-dispatch.md",
  "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json",
]);

test("the C73 S6 patch exists and is non-empty", () => {
  assert.ok(readFileSync(PATCH, "utf8").length > 0);
});

test("the C73 S6 patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].map((match) => match[2]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected file in the patch: ${path}`);
});
