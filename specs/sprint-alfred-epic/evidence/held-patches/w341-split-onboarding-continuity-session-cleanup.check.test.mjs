// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w341-split-onboarding-continuity-session-cleanup.patch (candidate 33, slice C33-SPOC1,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w341-split-onboarding-continuity-session-cleanup.patch");

const FACADE = "plugins/pipeline-core/lib/onboarding-continuity.mjs";
const NEW_PART = /^plugins\/pipeline-core\/lib\/onboarding-continuity-[A-Za-z0-9._-]+\.mjs$/;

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

test("the patch applies to the repository root, or the tree already carries it (chain patch 24)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(reverse.status, 0, `${result.stderr}\n${reverse.stderr}`);
});

test("the patch touches the facade and only new onboarding-continuity-*.mjs part files", () => {
  const files = patchedFiles();
  assert.ok(files.includes(FACADE), "the facade must be touched");
  const extra = files.filter((f) => f !== FACADE);
  assert.ok(extra.length >= 1, "at least one part file must be added");
  for (const f of extra) assert.match(f, NEW_PART, `unexpected file ${f}`);
});

test("the facade shrinks and every added part file stays under 1000 lines", () => {
  const text = readFileSync(PATCH, "utf8");
  const sections = text.split(/^diff --git /m).slice(1);
  for (const section of sections) {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    const added = section.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
    const removed = section.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
    if (name === FACADE) assert.ok(removed > added, "the facade must lose more lines than it gains");
    else assert.ok(added < 1000, `${name} has ${added} lines`);
  }
});
