// C75 R (GMWKC01, AC-264): check of the held patch that names the usage-ledger chain the kernel really loads.
// Plain node:test, no producer or product run. The patch is written against the chain clone base; it applies to the repository root
// (its three files carry no chain-only context) and, where the chain clone exists, to that clone as well.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c75-r-the-maintenance-window-kernel-names-the-usage-ledger-chain-it-loads.patch");
const CHAIN_CLONE = join(REPO_ROOT, "scratch", "clones", "c75b");

const ALLOWED_FILES = new Set([
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
]);
const CHAIN = [
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/lib/runner-usage-v1.mjs",
  "plugins/pipeline-core/lib/route-receipt.mjs",
  "plugins/pipeline-core/lib/routing-projection.mjs",
];

function applyCheck(cwd) {
  return spawnSync("git", ["apply", "--check", PATCH], { cwd, encoding: "utf8" });
}

test("C75R01 the held patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "the .patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the .patch file is empty");
});

test("C75R02 git apply --check of the patch exits 0 against the repository root", () => {
  const result = applyCheck(REPO_ROOT);
  assert.equal(result.status, 0, `git apply --check failed: ${result.stderr}`);
  if (existsSync(join(CHAIN_CLONE, ".git"))) {
    const onClone = applyCheck(CHAIN_CLONE);
    assert.equal(onClone.status, 0, `git apply --check failed on the chain clone: ${onClone.stderr}`);
  }
});

test("C75R03 the patch touches only the kernel path set, its threat-model prose and (optionally) the closure test", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].map((m) => m[2]);
  assert.ok(files.length > 0, "no file in the patch");
  for (const file of files) assert.ok(ALLOWED_FILES.has(file), `the patch touches a file outside the briefed scope: ${file}`);
  assert.ok(files.includes("plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs"), "the kernel path set is not edited");
  assert.ok(files.includes("docs/guard-maintenance-window-threat-model.md"), "the threat-model prose is not edited");
});

test("C75R04 the patch adds exactly the four usage-ledger chain modules to both the path set and the prose, and removes nothing", () => {
  const text = readFileSync(PATCH, "utf8");
  const added = text.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));
  const removed = text.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));
  assert.deepEqual(removed, [], "the patch removes lines: the set is only widened by the four modules");
  // The path set spells the full repository path; the threat-model prose spells it plugin-relative (`lib/<name>.mjs`).
  for (const mod of CHAIN) {
    const short = mod.replace("plugins/pipeline-core/", "");
    assert.ok(added.some((line) => line.includes(`"${mod}"`)), `${mod} is not added to the path set`);
    assert.ok(added.some((line) => line.includes(`\`${short}\``)), `${short} is not named in the prose`);
  }
  const named = new Set(added.flatMap((line) => line.match(/\blib\/[a-z0-9-]+\.mjs/gu) ?? []).map((p) => `plugins/pipeline-core/${p}`));
  const unexpected = [...named].filter((p) => !CHAIN.includes(p) && !p.endsWith("kernel-paths-a.mjs") && !p.endsWith("dispatch-record-write-core.mjs"));
  assert.deepEqual(unexpected, [], `the patch names a module outside the four: ${unexpected.join(", ")}`);
});
