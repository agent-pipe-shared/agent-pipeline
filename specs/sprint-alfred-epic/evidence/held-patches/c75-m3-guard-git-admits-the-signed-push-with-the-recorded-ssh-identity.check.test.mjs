// SPDX-License-Identifier: SUL-1.0
// C75 M3 (R-20; AC-264 closest): the held patch exists, applies to this repository's HEAD, and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const PATCH_NAME = "c75-m3-guard-git-admits-the-signed-push-with-the-recorded-ssh-identity.patch";
const PATCH = resolve(import.meta.dirname, PATCH_NAME);
const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-git-support.mjs",
  "plugins/pipeline-core/hooks/guard-git.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.test.mjs",
]);
// Only pins that assert the old refusal of every -c push, restated in place with R-20 named.
const ALLOWED_PREFIXES = ["plugins/pipeline-core/lib/pins/"];

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository's HEAD (git apply --check)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", shell: false, timeout: 30_000 });
  assert.equal(result.status, 0, String(result.stderr));
});

test("the patch touches only the briefed files", () => {
  const result = spawnSync("git", ["apply", "--numstat", "-z", PATCH], { cwd: ROOT, encoding: "utf8", shell: false, timeout: 30_000 });
  assert.equal(result.status, 0, String(result.stderr));
  const files = String(result.stdout).split("\0").filter((entry) => entry !== "").map((entry) => entry.slice(entry.lastIndexOf("\t") + 1));
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of files) {
    assert.ok(ALLOWED.has(file) || ALLOWED_PREFIXES.some((prefix) => file.startsWith(prefix)), `unexpected file ${file}`);
  }
});
