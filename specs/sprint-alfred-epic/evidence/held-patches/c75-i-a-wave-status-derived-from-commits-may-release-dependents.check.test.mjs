// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c75-i-a-wave-status-derived-from-commits-may-release-dependents (C75 I, PO tile T-S7; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the applied C75 build clone (982f08ce1). This check runs no producer or product run: it asserts that the patch exists, is non-empty, applies to the repository
// root (`git apply --check`) and touches only the briefed files. The behaviour is pinned by the cases inside the patch (native-goldfish-host-state.test.mjs, NGHSZ01 to NGHSZ05).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c75-i-a-wave-status-derived-from-commits-may-release-dependents.patch");
const repositoryRoot = resolve(here, "..", "..", "..", "..");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-3.mjs",
]);
const FORBIDDEN = [
  "plugins/pipeline-core/lib/slice-queue.mjs",
  "plugins/pipeline-core/lib/slice-queue-support.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
];

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch applies to the repository root", () => {
  const checked = spawnSync("git", ["apply", "--check", patchPath], { cwd: repositoryRoot, encoding: "utf8", shell: false });
  assert.equal(checked.status, 0, `git apply --check: ${checked.stderr}`);
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.deepEqual(touched.filter((path) => FORBIDDEN.includes(path)), [], "the files of the serial-depth dispatch are not touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/native-goldfish-host-state.mjs"), "the readiness observation is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs"), "the cases are part of the patch");
});
