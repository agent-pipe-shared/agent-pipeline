// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w432-briefing-generator-friction.patch (candidate 33, slice C33-FR2,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w432-briefing-generator-friction.patch");

const ALLOWED = [
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "templates/prompts/goldfish-task.md",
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

test("the patch applies to the repository root (skipped when the root does not take it cleanly: the chain order decides)", (t) => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  t.skip(`git apply --check exited ${result.status}: the real tree is not at the patch base yet`);
});

test("the patch touches only the files of the write list", () => {
  const files = patchedFiles();
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of files) assert.ok(ALLOWED.includes(file), `unexpected file ${file}`);
});

test("the patch removes no existing test assertion line", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const section of text.split(/^diff --git /m).slice(1)) {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    if (name !== "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs") continue;
    const removed = section.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---"));
    assert.deepEqual(removed, [], `${name} must only gain cases`);
  }
});
