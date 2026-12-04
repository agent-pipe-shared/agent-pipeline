// SPDX-License-Identifier: SUL-1.0
/**
 * C75 B (R-1; AC-264 is the closest existing accepted criterion): check of the held patch c75-b-critic-shard-retry-replaces-its-first-attempt.patch.
 * Plain node:test, no producer or product run: the patch exists and is non-empty, it applies to the repository root (`git apply --check`), and it touches only the briefed files.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c75-b-critic-shard-retry-replaces-its-first-attempt.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/critic-split-merge.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.test.mjs",
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-budget-grant.mjs",
  "plugins/pipeline-core/skills/critic-review/SKILL.md",
  "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
]);

test("C75-B the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("C75-B the held patch applies to the repository root (git apply --check)", () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test("C75-B the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names no file");
  for (const path of new Set(touched)) assert.ok(ALLOWED.has(path), `${path} is outside the briefed write scope`);
  assert.equal(dirname(PATCH).endsWith("held-patches"), true);
});
