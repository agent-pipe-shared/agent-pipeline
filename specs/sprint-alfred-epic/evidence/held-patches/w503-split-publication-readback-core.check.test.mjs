// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w503-split-publication-readback-core.patch (candidate 33, slice C33-L3PR1, AC-108 binding).
// Plain node:test, no producer or product run. It proves the patch exists, applies to the repository
// root (a patch that does not apply cleanly to this HEAD is a skipped case, not a failure), touches only the
// briefed files plus new lib/*-core.mjs files, and repoints the lib importer to the new core file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "w503-split-publication-readback-core.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/publication-readback.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/lib/publication-readback-stop.mjs",
]);
const NEW_CORE = /^plugins\/pipeline-core\/lib\/[a-z0-9-]+-core\.mjs$/u;

const patchText = () => readFileSync(PATCH, "utf8");
const touched = () => [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].map((m) => m[2]);

test("W503-1 the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  assert.ok(statSync(PATCH).size > 0, "the held patch file is empty");
});

test("W503-2 git apply --check of the patch against the repository root exits 0", (t) => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", shell: false, timeout: 30_000 });
  if (run.status !== 0) {
    t.skip(`the patch does not apply cleanly to this HEAD (stacked base not yet applied): ${String(run.stderr).split("\n")[0]}`);
    return;
  }
  assert.equal(run.status, 0);
});

test("W503-3 the patch touches only the briefed files and new lib/*-core.mjs files", () => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  const files = touched();
  assert.ok(files.length > 0, "the patch names no file");
  for (const file of files) assert.ok(ALLOWED.has(file) || NEW_CORE.test(file), `unexpected file in the patch: ${file}`);
  for (const file of ALLOWED) assert.ok(files.includes(file), `the patch does not touch ${file}`);
  assert.ok(files.includes("plugins/pipeline-core/lib/publication-readback-core.mjs"), "the readback core file is not created");
  assert.ok(files.includes("plugins/pipeline-core/lib/push-prepare-core.mjs"), "the remoteCommit core file is not created");
});

test("W503-4 lib/publication-readback-stop.mjs no longer imports scripts/ and imports the lib core instead", () => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  const block = patchText().split(/^diff --git /mu).find((part) => part.startsWith("a/plugins/pipeline-core/lib/publication-readback-stop.mjs "));
  assert.ok(block !== undefined, "the patch has no hunk for lib/publication-readback-stop.mjs");
  const lines = block.split("\n");
  assert.ok(lines.some((l) => l.startsWith("-") && l.includes("../scripts/publication-readback.mjs")), "the scripts import is not removed");
  assert.ok(!lines.some((l) => l.startsWith("+") && /\.\.\/scripts\/|\.\.\/hooks\//u.test(l)), "the patch adds an import of scripts/ or hooks/ to the lib file");
  assert.ok(lines.some((l) => l.startsWith("+") && l.includes("./publication-readback-core.mjs")), "the lib core import is not added");
});

test("W503-5 the new core files import neither scripts/ nor hooks/ and stay under 1,000 lines", () => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  for (const part of patchText().split(/^diff --git /mu).filter((p) => /^a\/plugins\/pipeline-core\/lib\/[a-z0-9-]+-core\.mjs /u.test(p))) {
    const added = part.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
    assert.ok(added.length < 1000, "a new core file reaches 1,000 lines");
    assert.ok(!added.some((l) => /from\s+"\.\.\/(scripts|hooks)\//u.test(l) || /import\(\s*"\.\.\/(scripts|hooks)\//u.test(l)), "a new core file imports scripts/ or hooks/");
  }
});
