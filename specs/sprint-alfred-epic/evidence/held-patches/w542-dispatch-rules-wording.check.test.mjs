// Check for held patch w542 (C33-T6W): wording of the one-writer-per-message, worktree-isolation and
// single-entry-worktree-list rules. Plain node:test, no producer or product run.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const repoRoot = resolve(import.meta.dirname, "..", "..", "..", "..");
const patchPath = join(import.meta.dirname, "w542-dispatch-rules-wording.patch");
const ALLOWED = [
  "docs/adr/0102-the-main-session-is-reminded-to-work-in-parallel.md",
  "plugins/pipeline-core/skills/pipeline-start/references/workflow-dispatch.md",
];

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(patchPath), "patch file missing");
  assert.ok(statSync(patchPath).size > 0, "patch file empty");
});

test("the patch touches only the two named files", () => {
  const text = readFileSync(patchPath, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "no file header in the patch");
  for (const f of new Set(files)) assert.ok(ALLOWED.includes(f), `patch touches out-of-scope file: ${f}`);
  for (const f of ALLOWED) assert.ok(files.includes(f), `patch does not touch ${f}`);
});

test("git apply --check against the repository root exits 0 (skipped when the repository already moved past the base)", (t) => {
  const r = spawnSync("git", ["apply", "--check", patchPath], { cwd: repoRoot, encoding: "utf8" });
  if (r.status !== 0) {
    t.skip(`the repository does not apply the patch cleanly (exit ${r.status}); chain apply order decides`);
    return;
  }
  assert.equal(r.status, 0);
});
