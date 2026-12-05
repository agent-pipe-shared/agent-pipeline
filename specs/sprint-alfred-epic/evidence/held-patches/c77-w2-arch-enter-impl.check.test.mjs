// SPDX-License-Identifier: SUL-1.0
// Delivery check for held patch c77-w2-arch-enter-impl (ADR-0128 D3/D4, GF16-2, GF16-11, GF16-35; AC-264).
// Proves the patch exists, is non-empty, stays <= 1000 lines, touches only allowed files,
// and applies cleanly (git apply --check) directly on repo/chain or stacked atop c77-w1-drop-proof-wait.patch.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const HERE = import.meta.dirname;
const REPO = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c77-w2-arch-enter-impl.patch");
const W1_PATCH = join(HERE, "c77-w1-drop-proof-wait.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/architecture-boundary-module-pairs.mjs",
  "plugins/pipeline-core/lib/architecture-design.mjs",
  "plugins/pipeline-core/lib/architecture-design.test.mjs",
  "plugins/pipeline-core/lib/architecture-prospective-materialization.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-1.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-6.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-16.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-inspect.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/design-course.md",
  "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
]);

function patchFiles(patchText) {
  return [...new Set([...patchText.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]))];
}

test("c77-w2-arch: held patch exists, is non-empty, and stays within 1000 lines", { timeout: 60000 }, () => {
  assert.ok(existsSync(PATCH), "patch file must exist");
  assert.ok(statSync(PATCH).size > 0, "patch file must be non-empty");
  const lines = readFileSync(PATCH, "utf8").split("\n").length - 1;
  assert.ok(lines <= 1000, `patch exceeds 1000-line bound (${lines} lines)`);
});

test("c77-w2-arch: git apply --check succeeds cleanly atop Wave 1 (or repo)", { timeout: 60000 }, () => {
  const direct = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO, encoding: "utf8" });
  if (direct.status === 0) return;
  assert.ok(existsSync(W1_PATCH), "c77-w1-drop-proof-wait.patch must exist for stacked Wave-2 apply check");
  const w1Text = readFileSync(W1_PATCH, "utf8");
  const w2Text = readFileSync(PATCH, "utf8");
  const stage = mkdtempSync(join(tmpdir(), "c77-w2-arch-check-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: stage, encoding: "utf8" }).status, 0);
    for (const rel of new Set([...patchFiles(w1Text), ...patchFiles(w2Text)])) {
      const src = join(REPO, rel);
      if (!existsSync(src)) continue;
      mkdirSync(dirname(join(stage, rel)), { recursive: true });
      cpSync(src, join(stage, rel));
    }
    const applyW1 = spawnSync("git", ["apply", W1_PATCH], { cwd: stage, encoding: "utf8" });
    assert.equal(applyW1.status, 0, applyW1.stderr);
    const applyW2 = spawnSync("git", ["apply", "--check", PATCH], { cwd: stage, encoding: "utf8" });
    assert.equal(applyW2.status, 0, applyW2.stderr);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});

test("c77-w2-arch: held patch touches only allowed files and never touches docs/adr or sibling-owned files", { timeout: 60000 }, () => {
  const touched = patchFiles(readFileSync(PATCH, "utf8"));
  assert.ok(touched.length > 0, "patch must touch at least one file");
  const outside = touched.filter((file) => !ALLOWED.has(file));
  assert.deepEqual(outside, [], `unexpected files in patch: ${outside.join(", ")}`);
});
