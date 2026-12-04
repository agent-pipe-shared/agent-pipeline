// C75 T check: the held patch exists, applies to the repository root and touches only the briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c75-t-the-guidance-names-the-serial-depth-approval-and-the-derived-delivery-is-proven-end-to-end.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
  "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
  "plugins/pipeline-core/lib/module-slice-proposal.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "templates/prompts/agent-obligations.md",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

// The patch is cut against the applied C75 chain (not in the real HEAD yet): it is checked in the chain clone where that exists, else at the repository root.
const chain = join(root, "scratch", "clones", "c75b");
const target = existsSync(chain) ? chain : root;

test("git apply --check against the chain clone (repository root where absent) exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: target, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("the patch touches only the briefed files", () => {
  const run = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const files = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in patch: ${file}`);
});
