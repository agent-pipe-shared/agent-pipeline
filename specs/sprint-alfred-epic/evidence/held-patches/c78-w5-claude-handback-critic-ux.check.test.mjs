// SPDX-License-Identifier: SUL-1.0
// Held-patch check (C78 W5-2, AC-264): the patch and notes exist, are non-empty, and touch only the six expected handback/critic-preflight/usage-ledger files.
// It stacks on C78 W1-W4, so it is checked by patch structure rather than applying directly to unstacked HEAD.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c78-w5-claude-handback-critic-ux.patch");
const NOTES = join(import.meta.dirname, "c78-w5-claude-handback-critic-ux.notes.md");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/pins/claude-background-goldfish-is-host-committed-at-subagent-stop.test.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
]);

test("the patch and notes exist and are non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(existsSync(NOTES));
  assert.ok(statSync(NOTES).size > 0);
});

test("the patch touches only the six named files and carries all three CLD17 fixes", () => {
  const result = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: REPO, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path ${path}`);
  for (const required of ALLOWED) assert.ok(touched.includes(required), `missing expected path ${required}`);

  const patchText = readFileSync(PATCH, "utf8");
  assert.match(patchText, /32 \* 1024 \* 1024/u);
  assert.match(patchText, /"too-large"/u);
  assert.match(patchText, /"json-parse-error"/u);
  assert.match(patchText, /recommendedAgentType/u);
  assert.match(patchText, /agentTypeGuidance/u);
  assert.match(patchText, /idleMs: counting\?\.idleMs \?\? null/u);
  assert.match(patchText, /idle \(>10m\)/u);
});
