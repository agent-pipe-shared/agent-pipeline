// SPDX-License-Identifier: SUL-1.0
// C76 FV-A held patch check (AC-264): the patch exists, applies to the chain clone (the repository root where that clone is
// absent), and touches only the files its notes name.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const patch = path.join(import.meta.dirname, "c76-fv-a-the-c75-full-verify-code-and-pin-reds-are-fixed.patch");
const chainClone = path.join(repoRoot, "scratch/clones/c76");
const applyRoot = existsSync(path.join(chainClone, ".git")) ? chainClone : repoRoot;
const ALLOWED = [
  /^plugins\/pipeline-core\/scripts\/onboarding-init\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/native-goldfish-host-state-part-3\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/run-audit-manifest\.mjs$/u,
  /^harness\/config\/sync-spawn-stdin-baseline\.json$/u,
  /^plugins\/pipeline-core\/lib\/pins\/onboarding-test-runner-reports-async-pass-before-settlement\.test\.mjs$/u,
  /^plugins\/pipeline-core\/skills\/pipeline-start\/references\/[\w.-]+\.md$/u,
  /^harness\/scripts\/check-verify-case-completion\.test\.mjs$/u,
];

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(patch), "patch file missing");
  assert.ok(statSync(patch).size > 0, "patch file empty");
});

test("git apply --check of the held patch exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: applyRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 50_000 });
  assert.equal(run.status, 0, run.stderr);
});

test("the held patch touches only the named files", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "no files in patch");
  for (const f of files) assert.ok(ALLOWED.some((re) => re.test(f)), `unexpected file in patch: ${f}`);
});
