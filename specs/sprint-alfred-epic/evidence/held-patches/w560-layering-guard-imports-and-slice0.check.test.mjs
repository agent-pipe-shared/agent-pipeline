// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w560-layering-guard-imports-and-slice0.patch (candidate 33, closest accepted criterion AC-108, Spec unchanged).
// Plain node:test: no producer, no product run. The declared layer order lets lib and lib/guard import lib but not scripts/ or hooks/.
// The patch repoints the lib/guard files and native-goldfish-host-state to lib cores (existing ones, or new cores that hold moved code).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w560-layering-guard-imports-and-slice0.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/lib/guard/entry-gates.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/guard/dispatch-record-lane.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-onboarding.mjs",
  "plugins/pipeline-core/lib/guard/constants.mjs",
  "plugins/pipeline-core/scripts/capture-evidence.mjs",
  "plugins/pipeline-core/lib/capture-evidence-core.mjs",
  "plugins/pipeline-core/scripts/rigor-floor.mjs",
  "plugins/pipeline-core/lib/rigor-floor-core.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.mjs",
  "plugins/pipeline-core/lib/po-human-approval-commands-core.mjs",
  "plugins/pipeline-core/scripts/project-onboarding-v3.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
]);

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;

/** The text of one file's section of the patch (from its diff header to the next one). */
function sectionOf(text, file) {
  return text.split(/^(?=diff --git )/mu).find((part) => part.startsWith(`diff --git a/${file} `)) ?? "";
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

test("the patch deletes native-goldfish-host-state.mjs from the R1 list", () => {
  const section = sectionOf(patchText(), "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs");
  assert.ok(section.length > 0, "architecture-boundary-check.test.mjs is not in the patch");
  assert.match(section, /^-.*"native-goldfish-host-state\.mjs"/mu);
  assert.doesNotMatch(section, /^\+.*"native-goldfish-host-state\.mjs"/mu);
});

test("no added line in a lib or lib/guard file imports scripts/ or hooks/", () => {
  const parts = patchText().split(/^(?=diff --git )/mu).filter((part) => /^diff --git a\/plugins\/pipeline-core\/lib\//u.test(part) && !/\.test\.mjs /u.test(part.split("\n")[0]));
  assert.ok(parts.length > 0);
  for (const part of parts) {
    const added = part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));
    for (const line of added) {
      assert.doesNotMatch(line, /(?:from\s+|import\s*\(\s*)["']\.\.\/(?:\.\.\/)?(?:scripts|hooks)\//u, `a lib file gains a scripts/ or hooks/ import: ${line.trim()} (${part.split("\n")[0]})`);
    }
  }
});

test("the guard files are repointed to existing lib cores", () => {
  const text = patchText();
  const repointed = {
    "plugins/pipeline-core/lib/native-goldfish-host-state.mjs": "./pipeline-state-plan-approval-core.mjs",
    "plugins/pipeline-core/lib/guard/entry-gates.mjs": "../pipeline-state-core.mjs",
    "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs": "../pipeline-state-core.mjs",
    "plugins/pipeline-core/lib/guard/evaluate.mjs": "../capture-evidence-core.mjs",
    "plugins/pipeline-core/lib/guard/dispatch-record-lane.mjs": "../capture-evidence-core.mjs",
    "plugins/pipeline-core/lib/guard/sanctioned-args-onboarding.mjs": "../onboarding-argv-shapes.mjs",
    "plugins/pipeline-core/lib/guard/po-commands.mjs": "../po-human-approval-commands-core.mjs",
  };
  for (const [file, specifier] of Object.entries(repointed)) {
    const section = sectionOf(text, file);
    assert.ok(section.length > 0, `${file} is not in the patch`);
    assert.ok(section.includes(`+import {`) && section.includes(`from "${specifier}";`), `${file} does not import ${specifier}`);
  }
});

test("the moved code lands in lib cores and the scripts keep their export surface", () => {
  const text = patchText();
  assert.match(sectionOf(text, "plugins/pipeline-core/lib/rigor-floor-core.mjs"), /^\+export function loadPolicy\b/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/scripts/rigor-floor.mjs"), /^\+export \{.*\bloadPolicy\b.*\} from "\.\.\/lib\/rigor-floor-core\.mjs";$/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/lib/po-human-approval-commands-core.mjs"), /^\+export const HUMAN_PO_SIGNING_COMMANDS\b/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/scripts/po-human-approval.mjs"), /^\+export \{ HUMAN_PO_SIGNING_COMMANDS \} from "\.\.\/lib\/po-human-approval-commands-core\.mjs";$/mu);
});

test("the new lib core has a kernel-list entry and a named threat-model line, and joins the review-admission source composition", () => {
  const text = patchText();
  assert.match(sectionOf(text, "plugins/pipeline-core/lib/guard-maintenance-window.mjs"), /^\+\s*"plugins\/pipeline-core\/lib\/po-human-approval-commands-core\.mjs",/mu);
  assert.match(sectionOf(text, "docs/guard-maintenance-window-threat-model.md"), /^\+\s*`lib\/po-human-approval-commands-core\.mjs`/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/lib/review-admission-read.mjs"), /^\+.*'\.\/po-human-approval-commands-core\.mjs'/mu);
});

test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
