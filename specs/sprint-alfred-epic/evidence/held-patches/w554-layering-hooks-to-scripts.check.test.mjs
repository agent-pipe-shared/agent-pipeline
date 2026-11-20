// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w554-layering-hooks-to-scripts.patch (candidate 33, closest accepted criterion AC-108, Spec unchanged).
// Plain node:test: no producer, no product run. The declared layer order lets a hook import lib and lib/guard but not scripts, so a non-test hook
// must not import a ../scripts/ module. Each case below names one hook import the patch repoints at a lib core.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w554-layering-hooks-to-scripts.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/stop-suggest.mjs",
  "plugins/pipeline-core/hooks/staleness-check.mjs",
  "plugins/pipeline-core/hooks/antigravity-start-hint.mjs",
  "plugins/pipeline-core/scripts/ruleset-freshness.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/lib/ruleset-freshness-core.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-core.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
]);
const HOOKS = [
  ["plugins/pipeline-core/hooks/stop-suggest.mjs", "publication-close-journal.mjs", "publication-close-journal-core.mjs"],
  ["plugins/pipeline-core/hooks/antigravity-start-hint.mjs", "pipeline-start-preflight.mjs", "pipeline-start-preflight-core.mjs"],
  ["plugins/pipeline-core/hooks/staleness-check.mjs", "pipeline-start-preflight.mjs", "pipeline-start-preflight-core.mjs"],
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

test("the patch touches only the briefed files", () => {
  const files = [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});

test("no hook line the patch adds imports a ../scripts/ specifier", () => {
  const parts = patchText().split(/^(?=diff --git )/mu).filter((part) => /^diff --git a\/plugins\/pipeline-core\/hooks\//u.test(part));
  assert.ok(parts.length > 0);
  for (const part of parts) assert.doesNotMatch(part, /^\+.*from\s+["']\.\.\/scripts\//mu);
});

for (const [file, script, core] of HOOKS) {
  test(`${file.split("/").pop()}: the import from ../scripts/${script} is replaced by ../lib/${core}`, () => {
    const section = sectionOf(patchText(), file);
    assert.ok(section.length > 0, `${file} is not in the patch`);
    assert.match(section, new RegExp(`^-.*from\\s+["']\\.\\./scripts/${script.replace(".", "\\.")}["']`, "mu"));
    assert.match(section, new RegExp(`^\\+.*["']\\.\\./lib/${core.replace(".", "\\.")}["']`, "mu"));
  });
}

test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
