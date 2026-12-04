// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const repoRoot = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c76-fv-c-the-verify-suite-history-walk-accepts-the-recorded-c75-squash-and-the-critic-preimage-is-repinned.patch");
const chainClone = join(repoRoot, "scratch", "clones", "c76");
const checkRoot = existsSync(chainClone) ? chainClone : repoRoot;
const ALLOWED = [
  "harness/scripts/check-verify-suite-append.mjs",
  "harness/scripts/check-verify-suite-append.test.mjs",
  "harness/verify-suite-history-recovery.json",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json",
];

test("the held patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the held patch applies cleanly", () => {
  const result = spawnSync("git", ["apply", "--check", patch], { cwd: checkRoot, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the held patch touches only the named files", () => {
  const result = spawnSync("git", ["apply", "--numstat", patch], { cwd: checkRoot, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const files = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]).sort();
  for (const file of files) assert.ok(ALLOWED.includes(file), `unexpected file ${file}`);
  assert.ok(files.includes("harness/verify-suite-history-recovery.json"));
  assert.ok(files.includes("plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json"));
});

test("the held patch records the squash commit once and re-pins only the SKILL.md digest", () => {
  const text = readFileSync(patch, "utf8");
  assert.equal(text.split('+      "commit": "80cc5ca3412553d40d9187e8cdd09bbff0c171e8"').length - 1, 1);
  const preimage = text.split("\n").filter((line) => /^[+-] +"rawSha256"/u.test(line));
  assert.deepEqual(preimage.map((line) => line.replace(/"rawSha256": "[a-f0-9]{8}[a-f0-9]+"/u, (match) => match.slice(0, 22))), [
    '-      "rawSha256": "a7138d82',
    '+      "rawSha256": "c64486ed',
  ]);
});
