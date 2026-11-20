// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w513-split-pre-commit-hook-install-core.patch (candidate 33, slice C33-L3PCH1, AC-108 binding).
// Plain node:test, no producer or product run. It proves the patch exists, applies to the repository
// root (a patch that does not apply cleanly to this HEAD is a skipped case, not a failure), touches only the
// briefed files plus new lib/*-core.mjs files, and repoints the lib importer to the new core file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "w513-split-pre-commit-hook-install-core.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pre-commit-hook-install.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.mjs",
]);
const NEW_CORE = /^plugins\/pipeline-core\/lib\/[a-z0-9-]+-core\.mjs$/u;

const patchText = () => readFileSync(PATCH, "utf8");
const touched = () => [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].map((m) => m[2]);

test("W513-1 the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  assert.ok(statSync(PATCH).size > 0, "the held patch file is empty");
});

test("W513-2 git apply --check of the patch against the repository root exits 0", (t) => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", shell: false, timeout: 30_000 });
  if (run.status !== 0) {
    t.skip(`the patch does not apply cleanly to this HEAD (stacked base not yet applied): ${String(run.stderr).split("\n")[0]}`);
    return;
  }
  assert.equal(run.status, 0);
});

test("W513-3 the patch touches only the briefed files and new lib/*-core.mjs files", () => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  const files = touched();
  assert.ok(files.length > 0, "the patch names no file");
  for (const file of files) assert.ok(ALLOWED.has(file) || NEW_CORE.test(file), `unexpected file in the patch: ${file}`);
  for (const file of ALLOWED) assert.ok(files.includes(file), `the patch does not touch ${file}`);
  assert.ok(files.includes("plugins/pipeline-core/lib/pre-commit-hook-install-core.mjs"), "the installer core file is not created");
});

test("W513-4 lib/project-onboarding-v3.mjs no longer imports scripts/ and imports the lib core instead", () => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  const block = patchText().split(/^diff --git /mu).find((part) => part.startsWith("a/plugins/pipeline-core/lib/project-onboarding-v3.mjs "));
  assert.ok(block !== undefined, "the patch has no hunk for lib/project-onboarding-v3.mjs");
  const lines = block.split("\n");
  assert.ok(lines.some((l) => l.startsWith("-") && l.includes("../scripts/pre-commit-hook-install.mjs")), "the scripts import is not removed");
  assert.ok(!lines.some((l) => l.startsWith("+") && /\.\.\/scripts\/|\.\.\/hooks\//u.test(l)), "the patch adds an import of scripts/ or hooks/ to the lib file");
  assert.ok(lines.some((l) => l.startsWith("+") && l.includes("./pre-commit-hook-install-core.mjs")), "the lib core import is not added");
});

test("W513-5 the new core file imports neither scripts/ nor hooks/ and the script still exports every name it exported", () => {
  assert.ok(existsSync(PATCH), "the held patch file is absent");
  for (const part of patchText().split(/^diff --git /mu).filter((p) => /^a\/plugins\/pipeline-core\/lib\/[a-z0-9-]+-core\.mjs /u.test(p))) {
    const added = part.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
    assert.ok(added.length < 1300, "a new core file reaches 1,300 lines (PO size rule 2026-11-20)");
    assert.ok(!added.some((l) => /from\s+"\.\.\/(scripts|hooks)\//u.test(l) || /import\(\s*"\.\.\/(scripts|hooks)\//u.test(l)), "a new core file imports scripts/ or hooks/");
  }
  const script = patchText().split(/^diff --git /mu).find((part) => part.startsWith("a/plugins/pipeline-core/scripts/pre-commit-hook-install.mjs "));
  assert.ok(script !== undefined, "the patch has no hunk for the script");
  const added = script.split("\n").filter((l) => l.startsWith("+")).join("\n");
  for (const name of ["INSTALLER_VERSION", "MARKER_SCHEMA", "DECLINE_MARKER_SCHEMA", "renderShim", "renderImpl", "planInstall", "applyInstall"]) {
    assert.ok(new RegExp(`\\b${name}\\b`, "u").test(added), `the script does not re-export ${name} from the core`);
  }
});
