// SPDX-License-Identifier: SUL-1.0
// C75 M2 (R-20; AC-264 closest): the held patch exists, applies to this repository's HEAD, and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const PATCH_NAME = "c75-m2-the-push-step-takes-the-recorded-ssh-identity-as-a-named-parameter.patch";
const PATCH = resolve(import.meta.dirname, PATCH_NAME);
const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/hooks/guard-push.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-1.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-2.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-3.mjs",
  "plugins/pipeline-core/hooks/guard-push-read-search.test.mjs",
  "plugins/pipeline-core/lib/git-cmd-core.mjs",
  "plugins/pipeline-core/lib/git-cmd.test.mjs",
  "plugins/pipeline-core/lib/publication-readback-core.mjs",
  "plugins/pipeline-core/scripts/publication-readback.mjs",
  "plugins/pipeline-core/scripts/publication-readback.test.mjs",
  "docs/push-release-flow.md",
  "plugins/pipeline-core/skills/pipeline-start/references/push-approval.md",
]);
// Only pins that assert the old behaviour of this item, restated in place with R-20 named.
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
