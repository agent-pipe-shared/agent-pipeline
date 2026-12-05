// SPDX-License-Identifier: SUL-1.0
// Delivery check for held patch c77-w2-agy-witness-polish (GF16-18, GF16-19, GF16-24, GF16-25/33, GF16-39, GF16-28, C76 AN, Wave-1 pin alignment).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const REPO = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c77-w2-agy-witness-polish.patch");
const NOTES = join(HERE, "c77-w2-agy-witness-polish.notes.md");
const CHECK = join(HERE, "c77-w2-agy-witness-polish.check.test.mjs");
const CANDIDATE_COMMIT = "7a9b46bc72f5eecfefb8b620022dcec631f1da8a";
const WAVE1_PATCHES = [
  "c77-w1-ci-win-macos.patch",
  "c77-w1-drop-proof-wait.patch",
  "c77-w1-p0-bugs-audit.patch",
  "c77-w1-token-briefing-slim.patch",
  "c77-w1-guard-grammar-refusals.patch",
];

const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/antigravity-pretool-guard-core.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/lib/guard/po-only-discard-boundary.test.mjs",
  "plugins/pipeline-core/lib/onboarding-driver-output.mjs",
  "plugins/pipeline-core/lib/onboarding-init-cli-support-1.mjs",
  "plugins/pipeline-core/lib/onboarding-writability-probe.mjs",
  "plugins/pipeline-core/lib/pins/c75-af-wait-order-adr-decisions-and-status-line-eta.test.mjs",
  "plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs",
  "plugins/pipeline-core/lib/push-threat-model-materialize.mjs",
  "plugins/pipeline-core/lib/session-critic-finalizer-read.mjs",
  "plugins/pipeline-core/lib/threat-model.test.mjs",
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.test.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
]);

function git(cwd, args) {
  return spawnSync("git", args, { cwd, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"] });
}

test("c77-w2-agy: deliverables exist, are non-empty, and stay within 1000 lines", { timeout: 60000 }, () => {
  for (const file of [PATCH, NOTES, CHECK]) {
    assert.ok(existsSync(file), `${file} must exist`);
    assert.ok(statSync(file).size > 0, `${file} must be non-empty`);
    const lines = readFileSync(file, "utf8").split("\n").length;
    assert.ok(lines <= 1000, `${file} exceeds 1000-line bound (${lines} lines)`);
  }
});

test("c77-w2-agy: held patch touches only allowed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "patch must touch at least one file");
  const outside = [...new Set(touched)].filter((file) => !ALLOWED.has(file));
  assert.deepEqual(outside, [], `unexpected files in patch: ${outside.join(", ")}`);
});

test("c77-w2-agy: git apply --check succeeds cleanly in a temp clone after the 5 Wave-1 patches", { timeout: 120000 }, () => {
  const tmp = mkdtempSync(join(tmpdir(), "c77-w2-agy-check-"));
  try {
    const cloned = git(REPO, ["clone", "--shared", "--no-checkout", REPO, tmp]);
    assert.equal(cloned.status, 0, cloned.stderr);
    const checkedOut = git(tmp, ["checkout", "--detach", CANDIDATE_COMMIT]);
    assert.equal(checkedOut.status, 0, checkedOut.stderr);
    for (const w1 of WAVE1_PATCHES) {
      const applied = git(tmp, ["apply", join(HERE, w1)]);
      assert.equal(applied.status, 0, `${w1}: ${applied.stderr}`);
    }
    const checked = git(tmp, ["apply", "--check", PATCH]);
    assert.equal(checked.status, 0, checked.stderr);
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
});
