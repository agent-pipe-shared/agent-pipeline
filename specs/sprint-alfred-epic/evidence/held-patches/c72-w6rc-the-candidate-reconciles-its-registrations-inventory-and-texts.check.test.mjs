// SPDX-License-Identifier: SUL-1.0
// C72 W6-RC (criterion binding AC-264, closest accepted criterion): shape check of the held patch.
// The patch is a delta on top of the full C72 chain through W6-DC1, so it is NOT applied here (git apply
// is not run against the repository); this file only proves the patch exists and stays inside its scope.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w6rc-the-candidate-reconciles-its-registrations-inventory-and-texts.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-b.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/agy-native-goldfish.mjs",
  "plugins/pipeline-core/lib/routine-repair.mjs",
  "plugins/pipeline-core/lib/git-null-device-sites.test.mjs",
  "harness/config/sync-spawn-stdin-baseline.json",
  "scripts/hook-bench.mjs",
  "scripts/receipt-ctime-bench.mjs",
  "harness/config/verify-case-completion.v1.json",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "docs/product-capability-inventory.json",
  "plugins/pipeline-core/reader-inputs/product-capability-inventory.json",
  "docs/enforcement.md",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/hooks/native-goldfish-host.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs",
  "plugins/pipeline-core/lib/trivy-baseline.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
]);

const NEW_KERNEL_MODULES = [
  "critic-verify-lifecycle-read.mjs",
  "critic-generic-batch-read.mjs",
  "worktree-discovery-read.mjs",
  "pipeline-state-accepted-contract-read.mjs",
  "dispatch-budget-binding-read.mjs",
  "hardened-read-only-fd.mjs",
  "dispatch-budget-launch-observation-read.mjs",
];

function patchText() {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  return readFileSync(PATCH, "utf8");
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

test("the held patch lists every new first-party kernel module and removes no kernel path", () => {
  const text = patchText();
  for (const name of NEW_KERNEL_MODULES) {
    assert.match(text, new RegExp(`^\\+.*plugins/pipeline-core/lib/${name.replaceAll(".", "\\.")}`, "mu"), `${name} is added to the kernel path list`);
  }
  assert.doesNotMatch(text, /^-\s*"plugins\/pipeline-core\/[^"]+",?$/mu, "no kernel path line is removed");
});

test("the held patch never raises a sync-spawn baseline entry", () => {
  const text = patchText();
  const section = text.split(/^diff --git /mu).find((part) => part.startsWith("a/harness/config/sync-spawn-stdin-baseline.json "));
  assert.ok(section, "the baseline file is in the patch");
  const added = [...section.matchAll(/^\+\s*"([^"]+)":\s*(\d+)/gmu)].map((m) => [m[1], Number(m[2])]);
  const removed = new Map([...section.matchAll(/^-\s*"([^"]+)":\s*(\d+)/gmu)].map((m) => [m[1], Number(m[2])]));
  for (const [name, value] of added) {
    if (removed.has(name)) assert.ok(value <= removed.get(name), `${name} is not raised`);
  }
});
