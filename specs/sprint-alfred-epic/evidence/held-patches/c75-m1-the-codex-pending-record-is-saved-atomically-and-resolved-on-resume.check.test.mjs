// SPDX-License-Identifier: SUL-1.0
// C75 M1 held-patch check: the patch exists, applies to the repository root, and touches only the named files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c75-m1-the-codex-pending-record-is-saved-atomically-and-resolved-on-resume.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-native-worker.test.mjs",
]);
const ALLOWED_PREFIXES = ["plugins/pipeline-core/lib/pins/"];

test("the patch exists and is not empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

// Coordinator decision (C75 M1): the patch is a delta against the applied chain (base 16ecb5ee3), so its apply check runs in the chain clone, not in the real HEAD, which lacks the chain.
test("git apply --check of the patch against the chain clone exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: join(root, "scratch", "clones", "c75b"), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("the patch touches only the named files", () => {
  const touched = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path) || ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix)), `unexpected path ${path}`);
});
