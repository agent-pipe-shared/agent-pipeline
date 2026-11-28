// SPDX-License-Identifier: SUL-1.0
// C68B (AC-239): shape check of the held patch c68b-full-verify-reds-and-codex-scaffold.patch. It runs no product code and does not apply the patch: the
// patch is a delta on the already delivered held patch c68b, so it applies only after that one (see the notes file for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c68b-full-verify-reds-and-codex-scaffold.patch", import.meta.url));

const ALLOWED = Object.freeze([
  "plugins/pipeline-core/lib/onboarding-scaffold-paths.mjs",
  "plugins/pipeline-core/lib/stage0-commit-footprint.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
  "plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs",
  "plugins/pipeline-core/scripts/project-onboarding-e2e.test.mjs",
  "harness/scripts/check-reference-paths.mjs",
  "harness/scripts/check-reference-paths.test.mjs",
  "harness/scripts/check-verify-case-completion.test.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks-reproduction-gate.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks-reproduction-gate.test.mjs",
  "plugins/pipeline-core/scripts/critical-human-proof-gate.test.mjs",
  "harness/scripts/pipeline-state-external-push-ledger.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "harness/scripts/pipeline-state.mjs",
]);

function patchText() { return readFileSync(PATCH, "utf8"); }

function touchedFiles(text) {
  const files = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) { files.add(match[1]); files.add(match[2]); }
  return [...files].sort();
}

test("the held patch exists and is not empty", () => {
  const stat = statSync(PATCH);
  assert.equal(stat.isFile(), true);
  assert.ok(stat.size > 0, "the patch is empty");
  assert.match(patchText(), /^diff --git /mu);
});

test("the held patch touches only the named files, and each named change of the briefing is in it", () => {
  const text = patchText();
  const touched = touchedFiles(text);
  assert.ok(touched.length > 0);
  for (const file of touched) assert.ok(ALLOWED.includes(file), `${file} is outside the briefed file set`);
  // The product change (the exact Codex runtime files, one module read by the commit-time check) and the pins that cover it.
  for (const file of [
    "plugins/pipeline-core/lib/onboarding-scaffold-paths.mjs",
    "plugins/pipeline-core/lib/stage0-commit-footprint.mjs",
    "plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs",
    "harness/scripts/check-reference-paths.mjs",
    "harness/scripts/check-reference-paths.test.mjs",
    "harness/scripts/check-verify-case-completion.test.mjs",
    "plugins/pipeline-core/scripts/security-adapters/gitleaks-reproduction-gate.test.mjs",
    "plugins/pipeline-core/scripts/critical-human-proof-gate.test.mjs",
  ]) assert.ok(touched.includes(file), `${file} is missing from the patch`);
});

test("the stage-0 exemption added by the patch is the exact file list, never a directory prefix, and the Edit-time rule is not part of it", () => {
  const text = patchText();
  // Only the two production modules: the pins in the test files legitimately name the directory (for example to filter the manifest's targets).
  const production = text.split(/^(?=diff --git )/mu).filter((section) => /^diff --git a\/plugins\/pipeline-core\/lib\/(onboarding-scaffold-paths|stage0-commit-footprint)\.mjs /u.test(section));
  assert.equal(production.length, 2, "both production modules are in the patch");
  const added = production.join("\n").split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).join("\n");
  for (const path of [".codex/config.toml", ".codex/agents/implementor.toml", ".codex/agents/critic.toml", ".codex/agents/critic-high-risk.toml", ".codex/agents/browser-verifier.toml", ".codex/agents/consult-advisor.toml"]) {
    assert.ok(added.includes(`"${path}"`), `${path} is not listed as an exact file`);
  }
  assert.equal(/["']\.codex\/["']/u.test(added), false, "a broad .codex/ prefix was added");
  assert.equal(/guard-el01-tripwire/u.test(touchedFiles(text).join("\n")), false, "the Edit-time tripwire was touched");
});
