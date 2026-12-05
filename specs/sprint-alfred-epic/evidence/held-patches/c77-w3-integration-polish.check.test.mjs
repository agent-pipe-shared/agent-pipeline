// SPDX-License-Identifier: SUL-1.0
// Delivery check for held patch c77-w3-integration-polish (1000-line bounds, contract-bypass routing, consumer-safe-paths, GF16-8b, C70-Z-G1 & CDPF108).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const REPO = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c77-w3-integration-polish.patch");
const NOTES = join(HERE, "c77-w3-integration-polish.notes.md");
const CHECK = join(HERE, "c77-w3-integration-polish.check.test.mjs");
const CANDIDATE_COMMIT = "5a4fd9452e0217cdb1882984e976e0e76b3d3737";
const PREREQUISITE_PATCHES = [
  ["c77-w1-ci-win-macos.patch"],
  ["c77-w1-drop-proof-wait.patch"],
  ["c77-w1-p0-bugs-audit.patch"],
  ["c77-w1-token-briefing-slim.patch"],
  ["c77-w1-guard-grammar-refusals.patch"],
  ["c77-w2-tdd-red-binding.patch"],
  ["c77-w2-arch-enter-impl.patch"],
  ["c77-w2-self-healing-close.patch"],
  ["c77-w2-design-critic-auto.patch"],
  ["c77-w2-parallel-noop-codex.patch", "--exclude=plugins/pipeline-core/lib/windows-private-state.mjs"],
  ["c77-w2-agy-witness-polish.patch"],
];

const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/lib/close-own-output.mjs",
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/pins/close-coordinator-refuses-a-required-critic-without-evidence.test.mjs",
  "plugins/pipeline-core/lib/pins/critic-course-consumer-chain-walk.test.mjs",
  "plugins/pipeline-core/lib/po-gate-authority-read.mjs",
  "plugins/pipeline-core/scripts/close-coordinator.test.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
  "plugins/pipeline-core/scripts/orchestrator-commit-record.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.mjs",
]);

function git(cwd, args) {
  return spawnSync("git", args, { cwd, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"] });
}

test("c77-w3-polish: deliverables exist, are non-empty, and stay within 1000 lines", { timeout: 60000 }, () => {
  for (const file of [PATCH, NOTES, CHECK]) {
    assert.ok(existsSync(file), `${file} must exist`);
    assert.ok(statSync(file).size > 0, `${file} must be non-empty`);
    const lines = readFileSync(file, "utf8").split("\n").length;
    assert.ok(lines <= 1000, `${file} exceeds 1000-line bound (${lines} lines)`);
  }
});

test("c77-w3-polish: held patch touches only allowed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "patch must touch at least one file");
  const outside = [...new Set(touched)].filter((file) => !ALLOWED.has(file));
  assert.deepEqual(outside, [], `unexpected files in patch: ${outside.join(", ")}`);
});

test("c77-w3-polish: git apply --check and line-bound assertions succeed cleanly in a temp clone after the 11 Wave-1+2 patches", { timeout: 120000 }, () => {
  const tmp = mkdtempSync(join(tmpdir(), "c77-w3-polish-check-"));
  try {
    const cloned = git(REPO, ["clone", "--shared", "--no-checkout", REPO, tmp]);
    assert.equal(cloned.status, 0, cloned.stderr);
    const checkedOut = git(tmp, ["checkout", "--detach", CANDIDATE_COMMIT]);
    assert.equal(checkedOut.status, 0, checkedOut.stderr);
    for (const [patch, ...flags] of PREREQUISITE_PATCHES) {
      const applied = git(tmp, ["apply", ...flags, join(HERE, patch)]);
      assert.equal(applied.status, 0, `${patch}: ${applied.stderr}`);
    }
    const checked = git(tmp, ["apply", "--check", PATCH]);
    assert.equal(checked.status, 0, checked.stderr);
    const appliedW3 = git(tmp, ["apply", PATCH]);
    assert.equal(appliedW3.status, 0, appliedW3.stderr);
    for (const rel of [
      "plugins/pipeline-core/lib/guard/read-scope.mjs",
      "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
      "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
      "plugins/pipeline-core/scripts/runner-transcript-recovery.mjs",
      "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
    ]) {
      const lines = readFileSync(join(tmp, rel), "utf8").split("\n").length;
      assert.ok(lines <= 1000, `${rel} exceeds 1000 lines after patch (${lines})`);
    }
    assert.equal(readFileSync(join(tmp, "plugins/pipeline-core/scripts/dispatch-record-write.mjs"), "utf8").includes("harness/import"), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
});
