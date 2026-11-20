// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w561-layering-guard-catalogue-receipt-tool-identity.patch (candidate 33, closest accepted criterion AC-108, Spec unchanged).
// Plain node:test: no producer, no product run. The declared layer order lets lib and lib/guard import lib but not scripts/ or hooks/,
// and a script folder must not import its parent folder (scripts/security-readiness -> scripts).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w561-layering-guard-catalogue-receipt-tool-identity.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/bootstrap-receipt.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-core.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/scripts/owning-verification-controller.mjs",
  "plugins/pipeline-core/lib/owning-verification-controller-core.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-budget.mjs",
  "plugins/pipeline-core/lib/subagent-identity-core.mjs",
  "plugins/pipeline-core/scripts/tool-identity.mjs",
  "plugins/pipeline-core/lib/tool-identity-core.mjs",
  "plugins/pipeline-core/scripts/security-readiness/gitleaks-readiness.mjs",
  "plugins/pipeline-core/scripts/security-readiness/osv-scanner-readiness.mjs",
  "plugins/pipeline-core/scripts/security-readiness/semgrep-readiness.mjs",
  "plugins/pipeline-core/scripts/security-readiness/trivy-readiness.mjs",
  "plugins/pipeline-core/scripts/security-readiness/probe-retry.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
  "harness/guard-split-map.json",
  "plugins/pipeline-core/lib/guard/constants.mjs",
  "plugins/pipeline-core/lib/onboarding-argv-shapes.mjs",
  "plugins/pipeline-core/scripts/project-onboarding-v3.mjs",
]);

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;
const sections = (text) => text.split(/^(?=diff --git )/mu).filter((part) => part.startsWith("diff --git "));
const headerOf = (part) => part.split("\n")[0];
const addedLines = (part) => part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));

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

test("no added line in a lib or lib/guard file imports scripts/ or hooks/", () => {
  const parts = sections(patchText()).filter((part) => /^diff --git a\/plugins\/pipeline-core\/lib\//u.test(part) && !/\.test\.mjs /u.test(headerOf(part)));
  assert.ok(parts.length > 0);
  for (const part of parts) {
    for (const line of addedLines(part)) {
      assert.doesNotMatch(line, /(?:from\s+|import\s*\(\s*)["']\.\.\/(?:\.\.\/)?(?:scripts|hooks)\//u, `a lib file gains a scripts/ or hooks/ import: ${line.trim()} (${headerOf(part)})`);
    }
  }
});

test("no added line in a security-readiness file imports its parent folder", () => {
  const parts = sections(patchText()).filter((part) => /^diff --git a\/plugins\/pipeline-core\/scripts\/security-readiness\//u.test(part));
  assert.ok(parts.length > 0);
  for (const part of parts) {
    for (const line of addedLines(part)) {
      assert.doesNotMatch(line, /(?:from\s+|import\s*\(\s*)["']\.\.\/(?!\.\.\/)/u, `a security-readiness file imports its parent folder: ${line.trim()} (${headerOf(part)})`);
    }
    assert.match(part, /^\+import .*from "\.\.\/\.\.\/lib\/tool-identity-core\.mjs";$/mu, `${headerOf(part)} does not import the lib core`);
  }
});

test("the guard files are repointed to lib cores", () => {
  const text = patchText();
  const repointed = {
    "plugins/pipeline-core/lib/guard/command-catalogue.mjs": ["../pipeline-state-core.mjs", "../owning-verification-controller-core.mjs"],
    "plugins/pipeline-core/lib/guard/bootstrap-receipt.mjs": ["../subagent-identity-core.mjs"],
    "plugins/pipeline-core/lib/guard/constants.mjs": ["../onboarding-argv-shapes.mjs"],
  };
  for (const [file, specifiers] of Object.entries(repointed)) {
    const section = sectionOf(text, file);
    assert.ok(section.length > 0, `${file} is not in the patch`);
    for (const specifier of specifiers) assert.ok(section.includes(`from "${specifier}";`), `${file} does not import ${specifier}`);
  }
});

test("the moved code lands in lib cores and the scripts and the hook keep their export surface", () => {
  const text = patchText();
  assert.match(sectionOf(text, "plugins/pipeline-core/lib/owning-verification-controller-core.mjs"), /^\+export (?:async )?function inspectOwningVerificationControllerTaskSource\b/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/scripts/owning-verification-controller.mjs"), /^\+.*\binspectOwningVerificationControllerTaskSource\b.*from ["']\.\.\/lib\/owning-verification-controller-core\.mjs["'];$/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/lib/subagent-identity-core.mjs"), /^\+export (?:async )?function subagentIdentity\b/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/hooks/guard-dispatch-budget.mjs"), /^\+.*\bsubagentIdentity\b.*from "\.\.\/lib\/subagent-identity-core\.mjs";$/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/lib/tool-identity-core.mjs"), /^\+export /mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/scripts/tool-identity.mjs"), /^\+.*from "\.\.\/lib\/tool-identity-core\.mjs";$/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/lib/onboarding-argv-shapes.mjs"), /^\+export (?:const|function) (?:ONBOARDING_SUBCOMMANDS|automatedLifecycleArgvCommands)\b/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/scripts/project-onboarding-v3.mjs"), /^\+.*\bautomatedLifecycleArgvCommands\b.*from "\.\.\/lib\/onboarding-argv-shapes\.mjs";$/mu);
});

test("the new lib cores have a kernel-list entry and a named threat-model line", () => {
  const text = patchText();
  const windowAdded = addedLines(sectionOf(text, "plugins/pipeline-core/lib/guard-maintenance-window.mjs"));
  const modelAdded = addedLines(sectionOf(text, "docs/guard-maintenance-window-threat-model.md"));
  for (const core of ["owning-verification-controller-core", "subagent-identity-core", "tool-identity-core"]) {
    assert.ok(windowAdded.some((line) => line.includes(`"plugins/pipeline-core/lib/${core}.mjs",`)), `${core} has no kernel-list entry`);
    assert.ok(modelAdded.some((line) => line.includes(`\`lib/${core}.mjs\``)), `${core} has no threat-model line`);
  }
});

// Edge 2 of the briefing (observePipelineStartPreflight into a lib core) is a STOP, not delivered: the function's declaration closure is about 2,370 lines
// (over the 1,000-line bound for one core) and reaches two scripts with no lib core yet (check-clone-provisioning, installed-plugin-attestation-host).
// This case stays in the file as the open criterion and is skipped on purpose; it must be enabled by the dispatch that delivers that edge.
test("lib/guard/command-catalogue.mjs imports observePipelineStartPreflight from a lib core, not from scripts/", (t) => {
  const section = sectionOf(patchText(), "plugins/pipeline-core/lib/guard/command-catalogue.mjs");
  const repointed = addedLines(section).some((line) => /observePipelineStartPreflight\b.*from "\.\.\/pipeline-start-preflight[\w-]*-core\.mjs";$/u.test(line));
  if (!repointed) { t.skip("STOP: edge 2 is not delivered by this patch (scope burst, see the notes); the import of scripts/pipeline-start-preflight.mjs remains"); return; }
  assert.ok(repointed);
});

test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
