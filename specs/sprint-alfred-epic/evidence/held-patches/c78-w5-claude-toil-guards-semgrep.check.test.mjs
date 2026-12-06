// SPDX-License-Identifier: SUL-1.0
// Held-patch check (C78 W5-1, AC-264): validates the patch artifact, notes, file boundaries, line cap, key hunks, and clean git apply --check.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c78-w5-claude-toil-guards-semgrep.patch");
const NOTES = join(import.meta.dirname, "c78-w5-claude-toil-guards-semgrep.notes.md");

const ALLOWED = new Set([
  "harness/scripts/generate-agent-obligations.mjs",
  "plugins/pipeline-core/config/security/semgrep-default-rules.test.mjs",
  "plugins/pipeline-core/lib/finish-feature-close-messages.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-1-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/scripts/guard-human-override.test.mjs",
  "plugins/pipeline-core/security/semgrep/pipeline.yml",
  "plugins/pipeline-core/templates/prompts/agent-obligations.md",
  "templates/prompts/agent-obligations.md",
]);

const FORBIDDEN = new Set([
  "plugins/pipeline-core/hooks/guard-git.test.mjs",
  "plugins/pipeline-core/hooks/guard-push.test.mjs",
  "plugins/pipeline-core/hooks/guard-push-v2.test.mjs",
  "harness/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/lib/doc-reader-documentation-snapshot.mjs",
]);

test("the patch and notes exist, are non-empty, and stay <= 1000 lines", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(existsSync(NOTES));
  assert.ok(statSync(NOTES).size > 0);
  assert.ok(readFileSync(PATCH, "utf8").split("\n").length - 1 <= 1000);
  assert.ok(readFileSync(NOTES, "utf8").split("\n").length - 1 <= 1000);
});

test("the patch touches only allowed files, carries all 4 CLD17 fixes, and passes git apply --check", () => {
  const numstat = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: REPO, encoding: "utf8" });
  assert.equal(numstat.status, 0, numstat.stderr);
  const touched = numstat.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0);
  for (const path of touched) {
    assert.ok(!FORBIDDEN.has(path), `forbidden path in patch: ${path}`);
    assert.ok(!path.startsWith("plugins/pipeline-core/reader-inputs/"), `reader-inputs must not be touched: ${path}`);
    assert.ok(ALLOWED.has(path), `unexpected path in patch: ${path}`);
  }
  for (const required of ALLOWED) assert.ok(touched.includes(required), `missing expected path: ${required}`);

  const patchText = readFileSync(PATCH, "utf8");
  assert.match(patchText, /BroadcastChannel/u);
  assert.match(patchText, /DEFAULT_TTL_MS = 120 \* 60_000/u);
  assert.match(patchText, /compound or unparseable shell command/u);
  assert.match(patchText, /GOVERNANCE_OR_DOC_PATH/u);
  assert.match(patchText, /bounded read-only `&&` chains/u);

  const check = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO, encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr || check.stdout);
});
