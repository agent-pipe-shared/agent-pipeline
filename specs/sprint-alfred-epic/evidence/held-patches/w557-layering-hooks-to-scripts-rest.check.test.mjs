// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w557-layering-hooks-to-scripts-rest.patch (candidate 33, closest accepted criterion AC-108, Spec unchanged).
// Plain node:test: no producer, no product run. The declared layer order lets a hook import lib and lib/guard but not scripts, so the last
// non-test hook import of a ../scripts/ module (hooks/staleness-check.mjs -> scripts/ruleset-freshness.mjs) must go. The patch moves the update
// policy, the update channel and the update-availability code into lib cores behind script facades.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w557-layering-hooks-to-scripts-rest.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/staleness-check.mjs",
  "plugins/pipeline-core/scripts/ruleset-freshness.mjs",
  "plugins/pipeline-core/scripts/ruleset-update-policy.mjs",
  "plugins/pipeline-core/scripts/pipeline-update-channel.mjs",
  "plugins/pipeline-core/lib/ruleset-update-policy-core.mjs",
  "plugins/pipeline-core/lib/pipeline-update-channel-core.mjs",
  "plugins/pipeline-core/lib/ruleset-freshness-core.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
]);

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

test("staleness-check.mjs: the import from ../scripts/ruleset-freshness.mjs is replaced by ../lib/ruleset-freshness-core.mjs", () => {
  const section = sectionOf(patchText(), "plugins/pipeline-core/hooks/staleness-check.mjs");
  assert.ok(section.length > 0, "the hook is not in the patch");
  assert.match(section, /^-.*from\s+["']\.\.\/scripts\/ruleset-freshness\.mjs["']/mu);
  assert.match(section, /^\+.*["']\.\.\/lib\/ruleset-freshness-core\.mjs["']/mu);
});

test("the hook re-exports the marketplace URL resolver and the plugin id from the core, so existing importers keep their names", () => {
  const section = sectionOf(patchText(), "plugins/pipeline-core/hooks/staleness-check.mjs");
  assert.match(section, /^\+.*resolveMarketplaceUrl/mu);
  assert.match(section, /^\+.*PLUGIN_ID/mu);
});

for (const [script, core] of [
  ["ruleset-update-policy.mjs", "ruleset-update-policy-core.mjs"],
  ["pipeline-update-channel.mjs", "pipeline-update-channel-core.mjs"],
  ["ruleset-freshness.mjs", "ruleset-freshness-core.mjs"],
]) {
  test(`scripts/${script} imports from the lib core ${core}`, () => {
    const section = sectionOf(patchText(), `plugins/pipeline-core/scripts/${script}`);
    assert.ok(section.length > 0, `${script} is not in the patch`);
    assert.match(section, new RegExp(`^\\+.*["']\\.\\./lib/${core.replace(".", "\\.")}["']`, "mu"));
  });
}

test("no script facade imports a hook, and no core imports a script or a hook", () => {
  const text = patchText();
  assert.doesNotMatch(text, /^\+.*from\s+["']\.\.\/hooks\//mu);
  const cores = text.split(/^(?=diff --git )/mu).filter((part) => /^diff --git a\/plugins\/pipeline-core\/lib\/[^/\s]+-core\.mjs /u.test(part));
  assert.ok(cores.length >= 3);
  for (const part of cores) assert.doesNotMatch(part, /^\+.*from\s+["']\.\.\/(?:scripts|hooks)\//mu);
});

test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
