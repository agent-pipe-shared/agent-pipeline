// SPDX-License-Identifier: SUL-1.0
// Delivery check for held patch c77-w1-drop-proof-wait (ADR-0128 Decision 2: Section F, GF16-9, GF16-31, GF16-32; AC-264).
// Proves the patch exists, is non-empty, applies cleanly (git apply --check) to the repository or chain clone,
// stays within the declared file set (never touching docs/adr/, sibling-owned files, or TP-protected files),
// and stays within the 1000-line file-length bound.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const REPO = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c77-w1-drop-proof-wait.patch");
const CHAIN_CLONE = join(REPO, "scratch", "clones", "c77");
const CHECK_ROOT = existsSync(join(CHAIN_CLONE, ".git")) ? CHAIN_CLONE : REPO;

const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/antigravity-stop-hook.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-6-core.mjs",
  "plugins/pipeline-core/lib/po-approval-proof.mjs",
  "plugins/pipeline-core/lib/runner-switch.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.test.mjs",
  "plugins/pipeline-core/lib/verify-replacement.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-3.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-7.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-12.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-16.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-inspect-continuity-drift.test.mjs",
  "plugins/pipeline-core/scripts/release-preflight-cli.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/push-approval.md",
]);

test("c77-w1-pw: held patch exists, is non-empty, and stays within 1000 lines", { timeout: 60000 }, () => {
  assert.ok(existsSync(PATCH), "patch file must exist");
  assert.ok(statSync(PATCH).size > 0, "patch file must be non-empty");
  const lines = readFileSync(PATCH, "utf8").split("\n").length;
  assert.ok(lines <= 1000, `patch exceeds 1000-line bound (${lines} lines)`);
});

test("c77-w1-pw: git apply --check succeeds cleanly", { timeout: 60000 }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: CHECK_ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("c77-w1-pw: held patch touches only allowed files and never touches docs/adr or sibling-owned files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "patch must touch at least one file");
  const outside = [...new Set(touched)].filter((file) => !ALLOWED.has(file));
  assert.deepEqual(outside, [], `unexpected files in patch: ${outside.join(", ")}`);
});
