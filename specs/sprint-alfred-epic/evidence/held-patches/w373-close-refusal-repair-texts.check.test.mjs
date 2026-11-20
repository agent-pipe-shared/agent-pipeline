// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w373-close-refusal-repair-texts.patch (candidate 33, slice C33-GFS3,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w373-close-refusal-repair-texts.patch");

// The three source files the slice changes (text only) ...
const SOURCE = [
  "plugins/pipeline-core/lib/feature-package-topology.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
  "plugins/pipeline-core/lib/critic-verify-lifecycle.mjs",
];
// ... and the two existing registered suites that received the test-first cases (cases added, no assertion changed).
const SUITES = [
  "plugins/pipeline-core/lib/feature-package-topology.test.mjs",
  "plugins/pipeline-core/lib/critic-verify-lifecycle.test.mjs",
];

function patchedFiles() {
  const files = [];
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const m = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
    if (m) files.push(m[2]);
  }
  return files;
}

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository root, or the tree already carries it (chain patch)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(reverse.status, 0, `${result.stderr}\n${reverse.stderr}`);
});

test("the patch touches the three source files and, besides them, only the two suites that received cases", () => {
  const files = patchedFiles();
  for (const source of SOURCE) assert.ok(files.includes(source), `${source} must be touched`);
  for (const file of files) assert.ok([...SOURCE, ...SUITES].includes(file), `unexpected file ${file}`);
});

test("the patch removes no existing test assertion line", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const section of text.split(/^diff --git /m).slice(1)) {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    if (!SUITES.includes(name)) continue;
    const removed = section.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---"));
    assert.deepEqual(removed, [], `${name} must only gain cases`);
  }
});
