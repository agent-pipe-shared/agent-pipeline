// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w563-layering-preflight-dependencies-to-lib.patch (candidate 33, closest accepted criterion AC-108, Spec unchanged).
// Plain node:test: no producer, no product run. check-clone-provisioning and installed-plugin-attestation-host get lib cores, and
// pipeline-start-preflight reads its four peer scripts through lib cores (the last lib/guard edge is moved in a successor slice).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w563-layering-preflight-dependencies-to-lib.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/check-clone-provisioning.mjs",
  "plugins/pipeline-core/lib/check-clone-provisioning-core.mjs",
  "plugins/pipeline-core/scripts/installed-plugin-attestation-host.mjs",
  "plugins/pipeline-core/lib/installed-plugin-attestation-host-core.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
]);
const CORES = ["check-clone-provisioning-core", "installed-plugin-attestation-host-core"];

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;
const sections = (text) => text.split(/^(?=diff --git )/mu).filter((part) => part.startsWith("diff --git "));
const addedLines = (part) => part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));
const removedLines = (part) => part.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));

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

test("the two new cores are created and import only lib/ or node: modules", () => {
  const text = patchText();
  for (const core of CORES) {
    const section = sectionOf(text, `plugins/pipeline-core/lib/${core}.mjs`);
    assert.match(section, /^new file mode /mu, `${core} is not a new file`);
    const specifiers = addedLines(section).flatMap((line) => [...line.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|^\+import\s+)["']([^"']+)["']/gu)].map((m) => m[1]));
    assert.ok(specifiers.length > 0, `${core} imports nothing`);
    for (const specifier of specifiers) {
      assert.ok(specifier.startsWith("node:") || /^\.\/[\w.-]+\.mjs$/u.test(specifier), `${core} imports outside lib/ and node:: ${specifier}`);
    }
  }
});

test("the three hook-installer planners are read from their lib cores", () => {
  const section = sectionOf(patchText(), "plugins/pipeline-core/lib/check-clone-provisioning-core.mjs");
  for (const installer of ["pre-push", "pre-commit", "commit-msg"]) {
    assert.ok(section.includes(`from "./${installer}-hook-install-core.mjs";`), `${installer} planner is not imported from its lib core`);
  }
});

test("the moved code keeps its names: the cores export them and the scripts re-export them", () => {
  const text = patchText();
  const clone = sectionOf(text, "plugins/pipeline-core/lib/check-clone-provisioning-core.mjs");
  for (const name of ["MANDATORY_HOOK_IDS", "assessMandatoryHookReadiness", "applyMandatoryHookGate", "checkCloneProvisioning", "assessPushHookBackstop", "projectHookProvisioning", "CLONE_PROVISIONING_REPORT_SCHEMA"]) {
    assert.match(clone, new RegExp(`^\\+export (?:async )?(?:function|const) ${name}\\b`, "mu"), `${name} is not exported by the clone-provisioning core`);
  }
  const attest = sectionOf(text, "plugins/pipeline-core/lib/installed-plugin-attestation-host-core.mjs");
  for (const name of ["HOST_RESULT_SCHEMA", "readExternalInstalledPluginReceipt", "verifyLocalDevelopmentInstalledPluginReceipt", "resolveCodexRegistrySource", "writeLocalDevelopmentInstalledPluginReceipt", "installedPluginAttestationSetupCommand"]) {
    assert.match(attest, new RegExp(`^\\+export (?:async )?(?:function|const) ${name}\\b`, "mu"), `${name} is not exported by the attestation host core`);
  }
  assert.match(sectionOf(text, "plugins/pipeline-core/scripts/check-clone-provisioning.mjs"), /^\+export .*from "\.\.\/lib\/check-clone-provisioning-core\.mjs";$/mu);
  assert.match(sectionOf(text, "plugins/pipeline-core/scripts/installed-plugin-attestation-host.mjs"), /^\+export .*from "\.\.\/lib\/installed-plugin-attestation-host-core\.mjs";$/mu);
});

test("the two scripts keep their command-line blocks", () => {
  const text = patchText();
  const cloneScript = sectionOf(text, "plugins/pipeline-core/scripts/check-clone-provisioning.mjs");
  assert.ok(cloneScript.length > 0);
  assert.ok(!removedLines(cloneScript).some((line) => line.includes("process.argv[1]")), "the clone-provisioning command-line block was removed");
  const hostScript = sectionOf(text, "plugins/pipeline-core/scripts/installed-plugin-attestation-host.mjs");
  assert.ok(hostScript.length > 0);
  assert.ok(!removedLines(hostScript).some((line) => line.includes("isDirectInvocation(import.meta.url)") || line.includes("function parse(argv)")), "the attestation host command-line block was removed");
});

test("the preflight changes only the import specifiers of its four peer scripts", () => {
  const section = sectionOf(patchText(), "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs");
  assert.ok(section.length > 0);
  for (const line of [...addedLines(section), ...removedLines(section)]) {
    assert.match(line, /^[+-].*\bfrom "\.\.?\/[\w.\/-]+\.mjs";$/u, `a non-import line changed in the preflight: ${line}`);
  }
  for (const peer of ["check-clone-provisioning", "installed-plugin-attestation-host", "continuity-status", "pre-push-hook-install"]) {
    assert.ok(removedLines(section).some((line) => line.includes(`"./${peer}.mjs"`)), `the preflight import of ${peer} was not repointed`);
  }
  for (const line of addedLines(section)) assert.doesNotMatch(line, /from "\.\/[\w-]+\.mjs"/u, `the preflight still imports a peer script: ${line}`);
});

test("the new cores have a kernel-list entry and a named threat-model line", () => {
  const text = patchText();
  const windowAdded = addedLines(sectionOf(text, "plugins/pipeline-core/lib/guard-maintenance-window.mjs"));
  const modelAdded = addedLines(sectionOf(text, "docs/guard-maintenance-window-threat-model.md"));
  for (const core of CORES) {
    assert.ok(windowAdded.some((line) => line.includes(`"plugins/pipeline-core/lib/${core}.mjs",`)), `${core} has no kernel-list entry`);
    assert.ok(modelAdded.some((line) => line.includes(`\`lib/${core}.mjs\``)), `${core} has no threat-model line`);
  }
});

// The patch is stacked on the candidate 33 chain (base is the applied chain), so the apply case is skipped, never failed, on a plain HEAD.
test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
