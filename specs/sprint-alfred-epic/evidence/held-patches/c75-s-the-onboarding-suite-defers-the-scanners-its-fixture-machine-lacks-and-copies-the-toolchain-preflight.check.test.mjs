// SPDX-License-Identifier: SUL-1.0
/**
 * C75 S (GW-17 and C75 A follow-up; AC-264 is the closest existing accepted criterion): check of the held patch c75-s-the-onboarding-suite-defers-the-scanners-its-fixture-machine-lacks-and-copies-the-toolchain-preflight.patch.
 * Plain node:test, no producer or product run: the patch exists and is non-empty, it applies to the repository root (`git apply --check`), and it touches only the briefed file.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c75-s-the-onboarding-suite-defers-the-scanners-its-fixture-machine-lacks-and-copies-the-toolchain-preflight.patch");
const ALLOWED = new Set(["plugins/pipeline-core/lib/project-onboarding-v3.test.mjs"]);

test("C75-S the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("C75-S the held patch applies to the repository root (git apply --check)", () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test("C75-S the held patch touches only the briefed file", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names no file");
  for (const path of new Set(touched)) assert.ok(ALLOWED.has(path), `${path} is outside the briefed write scope`);
  assert.equal(dirname(PATCH).endsWith("held-patches"), true);
});
