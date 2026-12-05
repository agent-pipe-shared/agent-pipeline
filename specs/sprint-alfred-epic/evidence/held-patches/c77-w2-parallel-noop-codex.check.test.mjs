// SPDX-License-Identifier: SUL-1.0
// C77 Wave 2 (AC-264): validates the held patch artifact, file boundaries, line cap, and stacked git apply --check over Wave 1.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const PATCH = fileURLToPath(new URL("./c77-w2-parallel-noop-codex.patch", import.meta.url));
const NOTES = fileURLToPath(new URL("./c77-w2-parallel-noop-codex.notes.md", import.meta.url));
const W1_PATCH = fileURLToPath(new URL("./c77-w1-guard-grammar-refusals.patch", import.meta.url));
const REPO_ROOT = resolve(dirname(PATCH), "../../../..");

const ALLOWED = new Set([
  "plugins/pipeline-core/agents/readiness-reviewer.md",
  "plugins/pipeline-core/lib/agy-host-commit-admission.mjs",
  "plugins/pipeline-core/lib/dispatch-record-write-core.mjs",
  "plugins/pipeline-core/lib/guard-command-grammar-core.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue-core.mjs",
  "plugins/pipeline-core/lib/guard/denial-telemetry.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-return.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-return.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/native-goldfish-stop-outcome.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-leftover.test.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-part-1.mjs",
  "plugins/pipeline-core/lib/settled-pending-plan.mjs",
  "plugins/pipeline-core/lib/windows-private-state.mjs",
  "plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.mjs",
  "plugins/pipeline-core/templates/prompts/elephant-kickoff.md",
]);

const FORBIDDEN = new Set([
  "plugins/pipeline-core/hooks/guard-git.test.mjs",
  "plugins/pipeline-core/hooks/guard-push.test.mjs",
  "plugins/pipeline-core/hooks/guard-push-v2.test.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.test.mjs",
  "plugins/pipeline-core/lib/pipeline-state.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
]);

function patchTouchedPaths(patchText) {
  return [...new Set([...patchText.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]))];
}

test("c77-w2-parallel-noop-codex deliverables exist, are non-empty, and stay <= 1000 lines", () => {
  for (const file of [PATCH, NOTES, SELF]) {
    assert.ok(statSync(file).size > 0, `empty deliverable: ${file}`);
    const lines = readFileSync(file, "utf8").split("\n").length - 1;
    assert.ok(lines <= 1000, `${file} exceeds 1000 lines: ${lines}`);
  }
});

test("c77-w2-parallel-noop-codex patch touches only allowed slice files and zero protected paths", () => {
  const touched = patchTouchedPaths(readFileSync(PATCH, "utf8"));
  assert.ok(touched.length > 0);
  for (const path of touched) {
    assert.ok(!FORBIDDEN.has(path), `forbidden protected path in patch: ${path}`);
    assert.ok(ALLOWED.has(path), `unexpected file in patch: ${path}`);
  }
  for (const required of [
    "plugins/pipeline-core/lib/native-goldfish-host-return.mjs",
    "plugins/pipeline-core/lib/agy-host-commit-admission.mjs",
    "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
    "plugins/pipeline-core/lib/settled-pending-plan.mjs",
    "plugins/pipeline-core/lib/windows-private-state.mjs",
    "plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs",
    "plugins/pipeline-core/lib/guard-command-grammar-core.mjs",
  ]) {
    assert.ok(touched.includes(required), `missing required file in patch: ${required}`);
  }
});

test("c77-w2-parallel-noop-codex patch passes git apply --check stacked on Wave 1", () => {
  const w1Text = readFileSync(W1_PATCH, "utf8");
  const w2Text = readFileSync(PATCH, "utf8");
  const unionPaths = [...new Set([...patchTouchedPaths(w1Text), ...patchTouchedPaths(w2Text)])];
  const stage = mkdtempSync(join(tmpdir(), "c77-w2-apply-check-"));
  try {
    const git = (args) => {
      const res = spawnSync("git", ["-C", stage, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr || res.stdout}`);
    };
    git(["init", "-q"]);
    git(["config", "user.name", "Check"]);
    git(["config", "user.email", "check@example.invalid"]);
    git(["config", "commit.gpgsign", "false"]);
    for (const rel of unionPaths) {
      const src = join(REPO_ROOT, rel);
      if (!existsSync(src)) continue;
      mkdirSync(dirname(join(stage, rel)), { recursive: true });
      writeFileSync(join(stage, rel), readFileSync(src));
    }
    git(["add", "."]);
    git(["commit", "-qm", "base"]);
    git(["apply", W1_PATCH]);
    git(["add", "."]);
    git(["commit", "-qm", "wave1"]);
    git(["apply", "--check", PATCH]);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});
