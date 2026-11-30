// SPDX-License-Identifier: SUL-1.0
// C72 W6-RC2 (criterion binding AC-264, closest accepted criterion): shape check of the held patch.
// The patch is a delta on top of the full C72 chain through W6-RC, so it is NOT applied here (git apply
// is not run against the repository); this file only proves the patch exists and stays inside its scope.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w6rc2-the-kernel-closure-and-sync-spawn-ratchet-are-green-on-the-chain.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-stop-hook.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs",
  "plugins/pipeline-core/lib/close-own-output.mjs",
  "plugins/pipeline-core/lib/critic-verify-readiness-read.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-14.mjs",
  "harness/config/sync-spawn-stdin-baseline.json",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "plugins/pipeline-core/lib/native-goldfish-host-stop-pair.test.mjs",
]);

function patchText() {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  return readFileSync(PATCH, "utf8");
}

function sections(text) {
  return text.split(/^diff --git /mu).slice(1);
}

function touchedPaths(text) {
  const paths = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) { paths.add(match[1]); paths.add(match[2]); }
  return [...paths].sort();
}

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the held patch file is non-empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = touchedPaths(patchText());
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `${path} is outside the briefed scope`);
});

test("the held patch never raises a sync-spawn baseline entry and adds none", () => {
  const section = sections(patchText()).find((part) => part.startsWith("a/harness/config/sync-spawn-stdin-baseline.json "));
  assert.ok(section, "the baseline file is in the patch");
  // The file has two maps (stdin pipe, Node stdout pipe) and one file can sit in both, so values are grouped per name and compared largest to largest.
  const group = (sign) => {
    const byName = new Map();
    for (const m of section.matchAll(new RegExp(`^${sign}\\s*"([^"]+)":\\s*(\\d+)`, "gmu"))) byName.set(m[1], [...(byName.get(m[1]) ?? []), Number(m[2])].sort((a, b) => b - a));
    return byName;
  };
  const added = group("\\+"), removed = group("-");
  assert.ok(removed.size > 0, "the patch lowers or removes at least one entry");
  for (const [name, values] of added) {
    const before = removed.get(name);
    assert.ok(before !== undefined, `${name} is a new entry, never added`);
    values.forEach((value, index) => assert.ok(value < before[index], `${name} is lowered, not kept or raised`));
  }
});

test("the kernel-closure table names every dynamic-import site it declares", () => {
  const section = sections(patchText()).find((part) => part.startsWith("a/plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs "));
  assert.ok(section, "the closure suite is in the patch");
  for (const target of ["../lib/governance-scope.mjs", "../lib/authority-trace-hook.mjs", "./agy-host-observed-store.mjs", "./worktree-lifecycle.mjs", "./windows-worktree-hardening.mjs"]) {
    assert.match(section, new RegExp(`^\\+.*${target.replaceAll(".", "\\.")}`, "mu"), `${target} is added to DYNAMIC_IMPORT_EDGES`);
  }
  assert.match(section, /^\+\s*"plugins\/pipeline-core\/lib\/agy-native-goldfish\.mjs":/mu, "the agy-native-goldfish entry is added");
  assert.doesNotMatch(section, /^-\s+(?!\/\/).*(?:\.mjs|computed)/mu, "no table entry is removed or weakened");
});

test("every changed spawn site uses the closed spawn and no raw spawnSync is left in the changed production files", () => {
  const text = patchText();
  for (const file of ["hooks/antigravity-stop-hook.mjs", "lib/critic-diagnostic-producer.mjs", "lib/close-own-output.mjs", "scripts/dispatch-briefing-support-2.mjs", "scripts/pipeline-state-c34-14.mjs"]) {
    const section = sections(text).find((part) => part.startsWith(`a/plugins/pipeline-core/${file} `));
    assert.ok(section, `${file} is in the patch`);
    assert.match(section, /^\+.*spawnSyncClosed/mu, `${file} uses spawnSyncClosed`);
    assert.doesNotMatch(section, /^\+.*\bspawnSync\(/mu, `${file} adds no raw spawnSync call`);
  }
  // The write-free read module keeps node:child_process and closes stdin with an explicit `ignore` instead (importing lib/sync-process.mjs would put filesystem-write APIs into its closure).
  const read = sections(text).find((part) => part.startsWith("a/plugins/pipeline-core/lib/critic-verify-readiness-read.mjs "));
  assert.ok(read, "the write-free readiness read is in the patch");
  assert.match(read, /^\+.*stdio: \["ignore", "pipe", "pipe"\]/mu, "its git spawn closes stdin with an explicit ignore");
  assert.doesNotMatch(read, /^\+\s*import .*sync-process/mu, "it does not import the helper that holds filesystem-write APIs");
});

test("the heal sentence case pins both targeted repairs and keeps the existing case", () => {
  const section = sections(patchText()).find((part) => part.startsWith("a/plugins/pipeline-core/lib/native-goldfish-host-stop-pair.test.mjs "));
  assert.ok(section, "the stop-pair suite is in the patch");
  assert.match(section, /^\+.*retire-settled-members/mu, "the new case names retire-settled-members");
  assert.match(section, /^\+.*goldfish-host-commit-recover/mu, "the new case names the recovery plan");
  assert.doesNotMatch(section, /^-\s*\{ id: /mu, "no existing case is removed or restated");
});
