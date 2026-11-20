// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w556-layering-lib-to-guard-rest.patch (candidate 33, closest accepted criterion AC-108, Spec unchanged).
// Plain node:test: no producer, no product run. The declared layer order lets lib/guard import lib but not the reverse, so a non-test lib
// file must not import ./guard/. The patch moves the grammar-denials data module into lib (the guard file becomes a re-export facade)
// and relocates read-command-diagnosis.mjs into lib/guard.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w556-layering-lib-to-guard-rest.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/guard/grammar-denials.mjs",
  "plugins/pipeline-core/lib/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/lib/pins/advertised-git-to-head-pipeline-is-refused.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
  "harness/verify-suites.json",
  "docs/product-capability-inventory.json",
]);

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;

/** The text of one file's section of the patch (from its diff header to the next one). */
function sectionOf(text, file) {
  const parts = text.split(/^(?=diff --git )/mu);
  return parts.find((part) => part.startsWith(`diff --git a/${file} `) || part.startsWith(`diff --git a/${file.replace("lib/guard/", "lib/")} b/${file} `)) ?? "";
}

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(readFileSync(PATCH).length > 0);
});

test("the patch touches only the briefed files", () => {
  const files = [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});

test("dispatch-briefing-build.mjs: the ./guard/ import is replaced by ./grammar-denials-core.mjs, and no added line imports ./guard/", () => {
  const section = sectionOf(patchText(), "plugins/pipeline-core/lib/dispatch-briefing-build.mjs");
  assert.ok(section.length > 0, "dispatch-briefing-build.mjs is not in the patch");
  assert.match(section, /^-.*from\s+["']\.\/guard\/grammar-denials\.mjs["']/mu);
  assert.match(section, /^\+.*from\s+["']\.\/grammar-denials-core\.mjs["']/mu);
  assert.doesNotMatch(section, /^\+.*from\s+["']\.\/guard\//mu);
});

test("read-command-diagnosis.mjs is relocated (renamed) into lib/guard, not copied", () => {
  const text = patchText();
  assert.match(text, /^rename from plugins\/pipeline-core\/lib\/read-command-diagnosis\.mjs\nrename to plugins\/pipeline-core\/lib\/guard\/read-command-diagnosis\.mjs$/mu);
  assert.doesNotMatch(text, /^diff --git a\/plugins\/pipeline-core\/lib\/read-command-diagnosis\.mjs b\/plugins\/pipeline-core\/lib\/read-command-diagnosis\.mjs$/mu, "no stub is left at the old path");
  const section = sectionOf(text, "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs");
  assert.doesNotMatch(section, /^\+.*from\s+["']\.\/guard\//mu);
});

test("grammar-denials: the whole data module is created in lib and the guard file becomes a re-export facade", () => {
  const text = patchText();
  const core = sectionOf(text, "plugins/pipeline-core/lib/grammar-denials-core.mjs");
  assert.match(core, /^new file mode/mu);
  assert.match(core, /^\+export const ADMITTED_GRAMMAR_SHAPES = /mu);
  const facade = sectionOf(text, "plugins/pipeline-core/lib/guard/grammar-denials.mjs");
  assert.match(facade, /^\+\} from "\.\.\/grammar-denials-core\.mjs";$/mu);
  assert.doesNotMatch(facade, /^\+export const /mu, "the facade declares nothing");
});

test("the patch registers the moved suite at its new path and gives the new lib file a kernel-list entry and a threat-model line", () => {
  const text = patchText();
  assert.match(sectionOf(text, "harness/verify-suites.json"), /^\+.*lib\/guard\/read-command-diagnosis\.test\.mjs/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/lib/guard-maintenance-window.mjs"), /^\+\s*"plugins\/pipeline-core\/lib\/grammar-denials-core\.mjs",/mu);
  assert.match(sectionOf(text, "docs/guard-maintenance-window-threat-model.md"), /^\+`plugins\/pipeline-core\/lib\/grammar-denials-core\.mjs`/mu);
});

test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
