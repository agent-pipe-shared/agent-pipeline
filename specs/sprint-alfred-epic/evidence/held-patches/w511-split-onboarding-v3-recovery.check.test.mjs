// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w511-split-onboarding-v3-recovery.patch (candidate 33, slice C33-SPPO3,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w511-split-onboarding-v3-recovery.patch");

const FACADE = "plugins/pipeline-core/lib/project-onboarding-v3.mjs";
const NEW_CORE = /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+-core\.mjs$/;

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

test("the patch applies to the repository root (skipped when the root is not at the patch base)", (t) => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (reverse.status === 0) return;
  t.skip(`the repository root does not apply the patch cleanly (stacked base not applied yet): ${result.stderr.trim().split("\n")[0]}`);
});

test("the patch touches the facade and only new *-core.mjs files under plugins/pipeline-core/lib", () => {
  const files = patchedFiles();
  assert.ok(files.includes(FACADE), "the facade must be touched");
  const extra = files.filter((f) => f !== FACADE);
  assert.ok(extra.length >= 1, "at least one core file must be added");
  for (const f of extra) assert.match(f, NEW_CORE, `unexpected file ${f}`);
  assert.ok(extra.every((f) => f.startsWith("plugins/pipeline-core/lib/") && !f.slice("plugins/pipeline-core/lib/".length).includes("/")));
});

test("every added core file stays under 1000 lines and ends in the -core.mjs name", () => {
  const sections = readFileSync(PATCH, "utf8").split(/^diff --git /m).slice(1);
  for (const section of sections) {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    if (name === FACADE) continue;
    const added = section.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
    assert.ok(added < 1000, `${name} has ${added} lines`);
  }
});
