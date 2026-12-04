// SPDX-License-Identifier: SUL-1.0
/**
 * C75 AJ (follow-up of AD, PO tile 2026-12-03 on assumption A8; AC-264 is the closest existing accepted criterion): check of the held patch
 * c75-aj-the-post-push-manifest-revision-covers-the-proof-and-the-close-names-the-test-first-gaps.patch.
 * Plain node:test, no producer or product run: the patch exists and is non-empty, it applies (`git apply --check`) to the chain clone it was cut from
 * (`scratch/clones/c75b`, the applied C75 chain, which holds lib/run-audit-manifest.mjs) and, where that clone is absent, to the repository root, and it touches only the briefed files.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const CHAIN_CLONE = join(ROOT, "scratch", "clones", "c75b");
const PATCH = join(HERE, "c75-aj-the-post-push-manifest-revision-covers-the-proof-and-the-close-names-the-test-first-gaps.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/audit-proof-followup.mjs",
  "plugins/pipeline-core/scripts/release-preflight-cli.mjs",
  "plugins/pipeline-core/scripts/release-preflight-cli.test.mjs",
  "plugins/pipeline-core/lib/feature-close-audit-executor.mjs",
  "plugins/pipeline-core/lib/feature-close-audit-executor.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/run-audit-manifest.test.mjs", // the existing test that pins the export's guard shape (RAM9); the guard and follow-up cases sit beside it
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
]);

test("C75-AJ the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("C75-AJ the held patch applies to the chain clone it was cut from (git apply --check)", () => {
  const target = existsSync(CHAIN_CLONE) ? CHAIN_CLONE : ROOT;
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: target, encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test("C75-AJ the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names no file");
  for (const path of new Set(touched)) assert.ok(ALLOWED.has(path), `${path} is outside the briefed write scope`);
  assert.equal(dirname(PATCH).endsWith("held-patches"), true);
});
