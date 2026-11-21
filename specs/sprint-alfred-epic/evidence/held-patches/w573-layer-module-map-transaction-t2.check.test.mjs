// SPDX-License-Identifier: SUL-1.0
// Check file of held patch w573 (candidate 33, C33-T2B, map transaction T2 and trust-anchor slice 7): plain node:test, no product run.
// Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
// The patch is stacked on the candidate 33 chain, so it does not apply to a plain checkout: the apply case is SKIPPED, never failed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w573-layer-module-map-transaction-t2.patch");
const ALLOWED = Object.freeze([
  "plugins/pipeline-core/scripts/guard-maintenance-window.mjs",
  "plugins/pipeline-core/scripts/check-protected-path-integrity.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs",
  "plugins/pipeline-core/hooks/native-goldfish-host.mjs",
  "plugins/pipeline-core/lib/native-goldfish-stop-outcome.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "architecture/map/pipeline-core-lib.md",
  "architecture/map/pipeline-core-guard.md",
  "architecture/map/pipeline-core-hooks.md",
  "architecture/map/pipeline-core-scripts.md",
  "architecture/map/pipeline-core.md",
  "architecture/map/harness.md",
  "architecture/map/repo-tools.md",
  "architecture/map/governance.md",
  "architecture/map/schemas.md",
  "architecture/map/backlog.md",
  "architecture/map/index.md",
  "architecture/map/overview.html",
  "architecture/fitness-model.json",
  "architecture/boundary-policy.json",
  "docs/adr/0009-session-hygiene-lifecycle.json",
  "project/architecture-decisions.compiled.json",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/scripts/module-inventory.test.mjs",
  "plugins/pipeline-core/scripts/architecture-fitness.test.mjs",
  "scripts/arch-release-numbers.mjs",
  "scripts/arch-release-numbers.test.mjs",
  "plugins/pipeline-core/protected-baseline.json",
  "plugins/pipeline-core/lib/protected-baseline.test.mjs",
]);
const NEW_CONCEPTS = Object.freeze(["pipeline-core-lib", "pipeline-core-guard", "pipeline-core-hooks", "pipeline-core-scripts"]);

/** The patch split per file: { file, added: [lines], removed: [lines] } from the unified diff text. */
function patchFiles() {
  const files = [];
  let current = null;
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const head = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
    if (head) { current = { file: head[2], added: [], removed: [] }; files.push(current); continue; }
    if (!current || line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) current.added.push(line.slice(1));
    else if (line.startsWith("-")) current.removed.push(line.slice(1));
  }
  return files;
}
const fileOf = (name) => patchFiles().find((entry) => entry.file === name);

test("w573 (a) the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(readFileSync(PATCH).length > 0, "the patch file is not empty");
  assert.ok(patchFiles().length > 0, "the patch names at least one file");
});

test("w573 (b) the patch touches only the files of the write list", () => {
  const touched = patchFiles().map((entry) => entry.file);
  const outside = touched.filter((file) => !ALLOWED.includes(file));
  assert.deepEqual(outside, [], "no file outside the write list");
  for (const id of NEW_CONCEPTS) assert.ok(touched.includes(`architecture/map/${id}.md`), `${id} is touched`);
});

test("w573 (c) the patch adds the four concept files, redistributes the contracts, retires the interim case and adds the slice-7 entry", () => {
  for (const id of NEW_CONCEPTS) {
    const concept = fileOf(`architecture/map/${id}.md`);
    assert.ok(concept && concept.removed.length === 0, `${id}.md is a new file`);
    assert.ok(concept.added.includes(`id: ${id}`), `${id}.md declares its id`);
  }
  const lib = fileOf("architecture/map/pipeline-core-lib.md").added.join("\n");
  assert.match(lib, /plugins\/pipeline-core\/lib\/\*/u, "lib owns lib/*");
  assert.match(lib, /plugins\/pipeline-core\/config\/\*\*/u, "lib owns the config data folder");
  assert.match(lib, /plugins\/pipeline-core\/schemas\/\*\*/u, "lib owns the schemas data folder");
  assert.match(fileOf("architecture/map/pipeline-core-guard.md").added.join("\n"), /plugins\/pipeline-core\/lib\/guard\/\*\*/u, "guard owns lib/guard");
  assert.match(fileOf("architecture/map/pipeline-core-hooks.md").added.join("\n"), /plugins\/pipeline-core\/hooks\/\*\*/u, "hooks owns hooks");
  assert.match(fileOf("architecture/map/pipeline-core-scripts.md").added.join("\n"), /plugins\/pipeline-core\/scripts\/\*\*/u, "scripts owns scripts");

  const core = fileOf("architecture/map/pipeline-core.md");
  assert.ok(core, "pipeline-core.md is edited");
  assert.ok(core.added.includes("  - pipeline-core-lib"), "pipeline-core depends on the lib layer");
  const movedContracts = core.removed.filter((line) => /^ {2}- plugins\/pipeline-core\//u.test(line));
  assert.ok(movedContracts.length > 0, "contract lines leave pipeline-core.md");
  const everywhere = new Set(patchFiles().filter((entry) => entry.file.startsWith("architecture/map/") && entry.file !== "architecture/map/pipeline-core.md").flatMap((entry) => entry.added));
  for (const line of movedContracts) assert.ok(everywhere.has(line), `a moved line is byte-identical in its new concept: ${line}`);

  assert.ok(fileOf("architecture/fitness-model.json"), "the fitness model is edited");
  const policy = fileOf("architecture/boundary-policy.json");
  assert.ok(policy && policy.removed.length > 0 && policy.added.every((line) => /^\s*[\]\[{},]*$/u.test(line)), "the policy only loses entries");

  const boundary = fileOf("plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs");
  assert.ok(boundary.removed.some((line) => /LIB_INVERSION_OFFENDERS/u.test(line)), "the interim offender list is removed");
  assert.ok(!boundary.added.some((line) => /LIB_INVERSION_OFFENDERS/u.test(line)), "and not re-added");

  const baseline = fileOf("plugins/pipeline-core/protected-baseline.json");
  assert.ok(baseline.added.join("\n").includes("pipeline-state-authority-"), "the slice-7 entry names the owner-core files");
});

test("w573 (d) the patch applies to the real HEAD", { skip: "stacked slice, base f6777112" }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
