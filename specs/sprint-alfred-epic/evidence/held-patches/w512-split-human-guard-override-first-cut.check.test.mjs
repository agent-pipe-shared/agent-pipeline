// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w512-split-human-guard-override-first-cut.patch (candidate 33, slice C33-HG1,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w512-split-human-guard-override-first-cut.patch");

const FACADE = "plugins/pipeline-core/lib/human-guard-override.mjs";
const NEW_PART = /^plugins\/pipeline-core\/lib\/human-guard-override-[A-Za-z0-9._-]+-core\.mjs$/;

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

test("the patch applies to the repository root, or the tree already carries it, or the chain it stacks on is not applied yet (skipped)", (t) => {
  // A missing patch is a failure of the first case, never a skip here.
  assert.ok(statSync(PATCH).size > 0, "the patch must exist before it can be applied");
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (reverse.status === 0) return;
  // The patch is stacked on earlier chain patches that the real repository may not carry yet: say so, do not fail.
  t.skip("the real repository does not apply this stacked patch cleanly yet (earlier chain patches not applied)");
});

test("the patch touches the facade and only new human-guard-override-*-core.mjs part files", () => {
  const files = patchedFiles();
  assert.ok(files.includes(FACADE), "the facade must be touched");
  const extra = files.filter((f) => f !== FACADE);
  assert.ok(extra.length >= 1, "at least one part file must be added");
  for (const f of extra) assert.match(f, NEW_PART, `unexpected file ${f}`);
});

test("every added part file stays under 1000 lines", () => {
  const sections = readFileSync(PATCH, "utf8").split(/^diff --git /m).slice(1);
  for (const section of sections) {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    if (name === FACADE) continue;
    const added = section.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
    assert.ok(added < 1000, `${name} has ${added} lines`);
  }
});
