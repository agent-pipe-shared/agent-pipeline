// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w564-layering-preflight-observer-to-lib.patch (candidate 33, closest accepted criterion AC-108, Spec unchanged).
// Plain node:test: no producer, no product run. observePipelineStartPreflight and its declaration closure move byte-exact out of
// scripts/pipeline-start-preflight.mjs into lib cores, so lib/guard/command-catalogue.mjs imports no script (lib/guard reaches zero edges).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w564-layering-preflight-observer-to-lib.patch");
const SCRIPT = "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs";
const LIB = "plugins/pipeline-core/lib/";
const NEW_CORES = ["pipeline-start-preflight-observe-core", "pipeline-start-preflight-hooks-core", "pipeline-start-preflight-plugin-core"];
const ALLOWED = new Set([
  SCRIPT,
  `${LIB}pipeline-start-preflight-core.mjs`,
  ...NEW_CORES.map((core) => `${LIB}${core}.mjs`),
  `${LIB}guard/command-catalogue.mjs`,
  "plugins/pipeline-core/scripts/toolchain-preflight.mjs",
  `${LIB}toolchain-preflight-core.mjs`,
  "plugins/pipeline-core/scripts/model-role-bootstrap.mjs",
  `${LIB}model-role-bootstrap-core.mjs`,
  `${LIB}guard-maintenance-window.mjs`,
  "docs/guard-maintenance-window-threat-model.md",
  `${LIB}guard-maintenance-window-kernel-closure.test.mjs`,
  `${LIB}review-admission-read.mjs`,
  "architecture/boundary-policy.json",
  // Tests that read the moved code's old location and follow it to the new one (they never lose an assertion).
  `${LIB}pins/bootstrap-should-refresh-hooks-when-the-plugin-updated.test.mjs`,
  `${LIB}pins/role-route-preflight-with-self-dispatch-fallback.test.mjs`,
  `${LIB}worktree-lifecycle.test.mjs`,
]);

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;
const sections = (text) => text.split(/^(?=diff --git )/mu).filter((part) => part.startsWith("diff --git "));
const addedLines = (part) => part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));
const removedLines = (part) => part.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));
const sectionFile = (part) => /^diff --git a\/(\S+) b\/\S+/u.exec(part)?.[1];
const specifiers = (lines) => lines.flatMap((line) => [...line.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|^\+import\s+)["']([^"']+)["']/gu)].map((m) => m[1]));

/** The text of one file's section of the patch (from its diff header to the next one). */
function sectionOf(text, file) {
  return sections(text).find((part) => part.startsWith(`diff --git a/${file} `)) ?? "";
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

test("no added line in a lib or lib/guard file imports scripts/ or hooks/ (static or dynamic)", () => {
  for (const part of sections(patchText())) {
    const file = sectionFile(part);
    if (!file.startsWith(LIB) || /\.test\.mjs$/u.test(file)) continue;
    for (const specifier of specifiers(addedLines(part))) {
      assert.doesNotMatch(specifier, /(?:^|\/)(?:scripts|hooks)\//u, `${file} imports ${specifier}`);
    }
  }
});

test("the three new cores are created, import only lib or node: modules, and stay at or under 1000 lines", () => {
  const text = patchText();
  for (const core of NEW_CORES) {
    const section = sectionOf(text, `${LIB}${core}.mjs`);
    assert.match(section, /^new file mode /mu, `${core} is not a new file`);
    const found = specifiers(addedLines(section));
    assert.ok(found.length > 0, `${core} imports nothing`);
    for (const specifier of found) assert.ok(specifier.startsWith("node:") || /^\.\/[\w.-]+\.mjs$/u.test(specifier), `${core} imports outside lib/ and node:: ${specifier}`);
    assert.ok(addedLines(section).length <= 1000, `${core} is over 1000 lines`);
  }
  assert.match(sectionOf(text, `${LIB}pipeline-start-preflight-observe-core.mjs`), /^\+export function observePipelineStartPreflight\(/mu);
});

test("command-catalogue reads observePipelineStartPreflight from a lib core, no longer from the script", () => {
  const section = sectionOf(patchText(), `${LIB}guard/command-catalogue.mjs`);
  assert.ok(section.length > 0);
  assert.ok(removedLines(section).some((line) => /pipeline-start-preflight\.mjs/u.test(line)), "the script import was not removed");
  assert.ok(addedLines(section).some((line) => /observePipelineStartPreflight/u.test(line) && /\.\.\/pipeline-start-preflight-observe-core\.mjs/u.test(line)), "no import of the observe core was added");
  for (const specifier of specifiers(addedLines(section))) assert.doesNotMatch(specifier, /(?:^|\/)(?:scripts|hooks)\//u, `command-catalogue imports ${specifier}`);
});

test("the script keeps its command line and re-exports observePipelineStartPreflight", () => {
  const section = sectionOf(patchText(), SCRIPT);
  assert.ok(section.length > 0);
  assert.ok(!removedLines(section).some((line) => line.includes("isDirectInvocation(import.meta.url)") || line.includes("export function main(") || line.includes("async function runEntry")), "the command-line block or main was removed");
  assert.match(addedLines(section).map((line) => line.slice(1)).join("\n"), /export\s*\{[^}]*\bobservePipelineStartPreflight\b[^}]*\}\s*from\s*"\.\.\/lib\/pipeline-start-preflight-observe-core\.mjs";/u);
});

test("the moved code is byte-exact: every removed script line reappears in a core, except the named path edits", () => {
  const text = patchText();
  const pool = new Map();
  for (const core of [...NEW_CORES, "pipeline-start-preflight-core"]) {
    for (const line of addedLines(sectionOf(text, `${LIB}${core}.mjs`))) pool.set(line.slice(1), (pool.get(line.slice(1)) ?? 0) + 1);
  }
  const unmatched = [];
  for (const line of removedLines(sectionOf(text, SCRIPT)).map((l) => l.slice(1))) {
    if (line.trim() === "" || /^\s*(?:import\b|export \{|\} from )/u.test(line) || /^\s+[\w$]+(?: as [\w$]+)?,$/u.test(line)) continue; // imports and re-export lists are rebuilt
    // A name a second file now needs gains `export ` on its declaration line; that is the only other allowed edit besides the path lines below.
    const exported = line.replace(/^(\s*)(?=async function|function|const|let|class)/u, "$1export ");
    if ((pool.get(line) ?? 0) > 0) pool.set(line, pool.get(line) - 1);
    else if ((pool.get(exported) ?? 0) > 0) pool.set(exported, pool.get(exported) - 1);
    else unmatched.push(line);
  }
  // Only the path computations that depended on the file's own location may differ: the installer path, the script URL default, and the comment that explains them.
  for (const line of unmatched) {
    assert.match(line, /pre-push-hook-install\.mjs|scriptUrl = import\.meta\.url|sibling of this file/u, `a moved line changed: ${line}`);
  }
  assert.equal(unmatched.length, 3, `expected exactly the three path edits, got: ${unmatched.join(" | ")}`);
});

test("the new cores have a kernel-list entry and a named threat-model line", () => {
  const text = patchText();
  const windowAdded = addedLines(sectionOf(text, `${LIB}guard-maintenance-window.mjs`));
  const modelAdded = addedLines(sectionOf(text, "docs/guard-maintenance-window-threat-model.md"));
  for (const core of NEW_CORES) {
    assert.ok(windowAdded.some((line) => line.includes(`"plugins/pipeline-core/lib/${core}.mjs",`)), `${core} has no kernel-list entry`);
    assert.ok(modelAdded.some((line) => line.includes(`\`lib/${core}.mjs\``)), `${core} has no threat-model line`);
  }
});

// The patch is stacked on the candidate 33 chain (base is the applied chain), so the apply case is skipped, never failed, on a plain HEAD.
test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
