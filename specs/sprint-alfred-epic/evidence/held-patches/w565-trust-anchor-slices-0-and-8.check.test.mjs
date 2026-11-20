// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w565 (trust-anchor slices 0 rest and 8). Plain node:test, no product run.
// Criterion binding: AC-108 (closest existing accepted criterion; PRD and Spec unchanged).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = import.meta.dirname ?? dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w565-trust-anchor-slices-0-and-8.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/calibration-verify-commit-transition.mjs",
  "plugins/pipeline-core/lib/pre-commit-hook-install-core.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
]);

function patchText() {
  return readFileSync(PATCH, "utf8");
}
function fileSections(text) {
  return text.split(/^diff --git /m).slice(1).map((s) => ({ head: s.split("\n")[0], body: s }));
}

test("a) the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(statSync(PATCH).size > 0);
});

test("b) the patch touches only the three briefed files", () => {
  const files = fileSections(patchText()).map((s) => s.head.match(/^a\/(\S+) b\/(\S+)$/)?.[1]);
  assert.ok(files.length > 0);
  for (const f of files) assert.ok(ALLOWED.has(f), `unexpected file ${f}`);
});

test("c) the unused name leaves the import; the dynamic import no longer names the facade", () => {
  const sections = fileSections(patchText());
  const cvct = sections.find((s) => s.head.includes("calibration-verify-commit-transition.mjs"));
  assert.ok(cvct);
  const removed = cvct.body.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---")).join("\n");
  const added = cvct.body.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).join("\n");
  assert.match(removed, /retireDeadCalibrationContinuityLock/);
  assert.doesNotMatch(added, /retireDeadCalibrationContinuityLock/);
  assert.match(added, /inspectValidatedCalibrationSourceWitness/);

  const pch = sections.find((s) => s.head.includes("pre-commit-hook-install-core.mjs"));
  assert.ok(pch);
  const pAdded = pch.body.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).join("\n");
  assert.doesNotMatch(pAdded, /pipeline-state\.mjs/);
  assert.match(pAdded, /pipeline-state-plan-approval-core\.mjs/);

  const kc = sections.find((s) => s.head.includes("guard-maintenance-window-kernel-closure.test.mjs"));
  assert.ok(kc);
  const kAdded = kc.body.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).join("\n");
  assert.match(kAdded, /\.\/pipeline-state-plan-approval-core\.mjs/);
});

// The patch is stacked on the candidate 33 chain, so it does not apply to a plain checkout:
// the apply case is reported as skipped, never failed (APPLY RULE).
test("d) apply case is skipped (stacked patch)", { skip: "stacked on the candidate 33 chain; does not apply to the plain HEAD" }, () => {
  const r = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO });
  assert.equal(r.status, 0);
});
