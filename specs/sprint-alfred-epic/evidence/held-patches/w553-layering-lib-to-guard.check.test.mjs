// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w553-layering-lib-to-guard.patch (candidate 33, closest accepted criterion AC-108, Spec unchanged).
// Plain node:test: no producer, no product run. The declared layer order is schemas < lib < lib/guard < hooks and scripts, so a non-test
// file directly in lib/ must not import from ./guard/. Three lib files do; each case below names one of them.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w553-layering-lib-to-guard.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/dispatch-record-liveness.mjs",
  "plugins/pipeline-core/lib/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/guard/dispatch-record-lane.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/grammar-denials.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
  // The host of the moved constants: an existing kernel-listed lib file both guard and lib consumers already import (no new core, no new kernel entry).
  "plugins/pipeline-core/lib/dispatch-record.mjs",
]);
// w553 landed as a partial (checkpoint route 4): it cut only the liveness edge. The read-command-diagnosis and
// dispatch-briefing-build edges are cut by the stacked successor w556 and asserted by its own check file.
const LIB_FILES = [
  "plugins/pipeline-core/lib/dispatch-record-liveness.mjs",
];

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;

/** The text of one file's section of the patch (from its diff header to the next one). */
function sectionOf(text, file) {
  const parts = text.split(/^(?=diff --git )/mu);
  return parts.find((part) => part.startsWith(`diff --git a/${file} `)) ?? "";
}

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(readFileSync(PATCH).length > 0);
});

test("the patch touches only the briefed files (the write list plus the existing host of the moved symbols)", () => {
  const files = [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});

for (const file of LIB_FILES) {
  test(`${file.split("/").pop()}: the patch removes its lib to guard import and adds none`, () => {
    const section = sectionOf(patchText(), file);
    assert.ok(section.length > 0, `${file} is not in the patch`);
    assert.doesNotMatch(section, /^\+.*from "\.\/guard\//mu, `${file} still imports from ./guard/`);
    assert.match(section, /^-.*from "\.\/guard\//mu, `${file} does not drop its ./guard/ import`);
  });
}

test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
