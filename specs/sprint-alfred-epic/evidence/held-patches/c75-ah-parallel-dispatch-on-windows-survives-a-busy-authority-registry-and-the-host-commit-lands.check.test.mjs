// C75 AH check: the held patch exists, applies and touches only the briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c75-ah-parallel-dispatch-on-windows-survives-a-busy-authority-registry-and-the-host-commit-lands.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/windows-owned-authority-backend.mjs",
  "plugins/pipeline-core/lib/windows-owned-authority-native.ps1",
  "plugins/pipeline-core/lib/windows-requester-runtime.mjs",
  "plugins/pipeline-core/lib/windows-authority-readiness.mjs",
  "plugins/pipeline-core/lib/windows-node-authority-reads.test.mjs",
  "plugins/pipeline-core/scripts/win-authority-rest.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.test.mjs",
  "plugins/pipeline-core/lib/admission-deadline.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-3.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-fanout.test.mjs",
]);
// The session-authority registry modules and their existing tests (only for an indexed or settled-skipping read).
const ALLOWED_REGISTRY = /^plugins\/pipeline-core\/lib\/session-authority-registry[A-Za-z0-9._-]*\.mjs$/u;

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

// The patch is cut against the applied C75 chain (not in the real HEAD until the chain is applied): it is checked in the chain clone where that exists, else at the repository root.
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
  for (const file of files) assert.ok(ALLOWED.has(file) || ALLOWED_REGISTRY.test(file), `unexpected file in patch: ${file}`);
});
