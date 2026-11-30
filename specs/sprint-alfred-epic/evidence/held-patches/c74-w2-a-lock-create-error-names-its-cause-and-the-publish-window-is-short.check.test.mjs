// SPDX-License-Identifier: SUL-1.0
// C74 W2-A held-patch check: the patch exists and touches only the files its slice may touch. It is a delta on the c73b-int head, so it is not applied here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../../../..");
const patch = join(import.meta.dirname, "c74-w2-a-lock-create-error-names-its-cause-and-the-publish-window-is-short.patch");
const ALLOWED = [
  /^plugins\/pipeline-core\/lib\/session-authority-[a-z0-9.-]+\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/native-goldfish-host-state-part-1\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/native-goldfish-host-parallel-stops\.test\.mjs$/u,
  /^harness\/config\/verify-case-completion-augmentations\.v1\.json$/u,
];

test("the patch exists and is not empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the session-authority, native host state and augmentation files", () => {
  const run = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const files = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.some((pattern) => pattern.test(file)), `outside the write scope: ${file}`);
  assert.ok(files.includes("plugins/pipeline-core/lib/session-authority-registry-part-1.mjs"));
  assert.ok(files.includes("plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs"));
});
