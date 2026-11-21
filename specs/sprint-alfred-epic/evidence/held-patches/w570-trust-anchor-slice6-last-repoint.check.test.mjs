// SPDX-License-Identifier: SUL-1.0
// Check file of held patch w570 (candidate 33, trust-anchor slice 6, ADR-0108): plain node:test, no product run.
// Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
// The patch is stacked on the candidate 33 chain (slice 5), so it does not apply to a plain checkout: the apply case is SKIPPED, never failed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w570-trust-anchor-slice6-last-repoint.patch");
const AUDIT = join(HERE, "w570-entry-point-audit.md");
const ALLOWED = Object.freeze([
  "plugins/pipeline-core/lib/architecture-prospective-companion.test.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity.mjs",
  "plugins/pipeline-core/lib/session-authority-registry.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
]);

/** The patch split per file: { file, added: [lines], removed: [lines] } from the unified diff text. */
function patchFiles() {
  const files = [];
  let current = null;
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const head = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
    if (head) { current = { file: head[2], added: [], removed: [] }; files.push(current); continue; }
    if (!current || line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) current.added.push(line.slice(1));
    else if (line.startsWith("-")) current.removed.push(line.slice(1));
  }
  return files;
}

test("w570 (a) the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(readFileSync(PATCH).length > 0, "the patch file is not empty");
  assert.ok(patchFiles().length > 0, "the patch names at least one file");
});

test("w570 (b) the patch touches only the files of the write list", () => {
  assert.deepEqual(patchFiles().map((entry) => entry.file).sort(), [...ALLOWED].sort());
});

test("w570 (c) after the patch the registry and the continuity owner import no scripts/ module, the lib inversion list is empty, and the audit names the companion test", () => {
  const byFile = Object.fromEntries(patchFiles().map((entry) => [entry.file, entry]));
  for (const file of ["plugins/pipeline-core/lib/session-authority-registry.mjs", "plugins/pipeline-core/lib/onboarding-continuity.mjs"]) {
    const entry = byFile[file];
    assert.ok(entry, `${file} is in the patch`);
    assert.ok(entry.removed.some((line) => /^import\b/u.test(line) || /\bfrom\s+["']\.\.\/scripts\/pipeline-state\.mjs["']/u.test(line)), `${file}: a facade import is removed`);
    assert.equal(entry.removed.filter((line) => /\.\.\/scripts\/pipeline-state\.mjs/u.test(line)).length, 1, `${file}: exactly one line naming the facade import is removed`);
    for (const line of entry.added) assert.doesNotMatch(line, /["']\.\.\/(scripts|hooks)\//u, `${file}: no added line imports scripts/ or hooks/: ${line}`);
  }
  const registry = byFile["plugins/pipeline-core/lib/session-authority-registry.mjs"];
  assert.deepEqual(registry.added, ["import * as state from './pipeline-state-authority-core.mjs';"], "the registry takes the owner core under the name `state`");
  const continuity = byFile["plugins/pipeline-core/lib/onboarding-continuity.mjs"].added.join("\n");
  for (const target of ["pipeline-state-authority-core.mjs", "pipeline-state-authority-lock-core.mjs", "pipeline-state-core.mjs", "pipeline-state-accepted-contract-core.mjs"])
    assert.ok(continuity.includes(`"./${target}"`), `the continuity owner imports ${target}`);
  const boundary = byFile["plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs"];
  assert.ok(boundary.added.includes("const LIB_INVERSION_OFFENDERS = Object.freeze([]);"), "LIB_INVERSION_OFFENDERS becomes empty (the case stays)");
  assert.ok(boundary.added.some((line) => /^test\("N1 \(registry form/u.test(line)), "N1 gains its registry form");
  assert.ok(existsSync(AUDIT), "the entry-point audit exists");
  assert.match(readFileSync(AUDIT, "utf8"), /lib\/architecture-prospective-companion\.test\.mjs/u, "the audit names the companion test");
});

test("w570 (d) the patch applies to the real HEAD", { skip: "stacked patch: its base is the candidate 33 chain at slice 5, not a plain checkout, so the apply case is skipped by rule and never failed" }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
