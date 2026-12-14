#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * ADR-0131 side-finding pin suite (AC-264):
 * 1) Read-only rg/grep searches whose pattern mentions `gh pr` / `gh pr merge` are admitted
 *    when proven read-only searches, while compound commands that pair a search with a refused
 *    `gh` command surface the specific refusal (e.g. DELIVERY-UNSUPPORTED-PLATFORM-MERGE).
 * 2) HGO recovery for non-push DELIVERY-* refusals never falls through to the git main
 *    publication executor (publication-executor.mjs --destination-ref refs/heads/main);
 *    DELIVERY-UNSUPPORTED-PLATFORM-MERGE routes to HGO-PR-MERGE-EXECUTOR-REQUIRED and other
 *    non-push DELIVERY-* codes route to HGO-DELIVERY-GH-REFUSED, while GF-098 main pushes
 *    retain HGO-NARROWER-PUBLICATION-REQUIRED.
 *
 * Run: node --test plugins/pipeline-core/hooks/guard-push-gh-read-search.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import { recordHumanGuardDenial } from "../lib/human-guard-override.mjs";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { verifyEvidenceFixture } from "../lib/verify-selection-fixture.mjs";

const GUARD = fileURLToPath(new URL("./guard-push.mjs", import.meta.url));
const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function activeGateRepo() {
  const dir = mkdtempSync(join(tmpdir(), "guard-push-gh-read-search-"));
  const git = (...args) => {
    const res = spawnSync("git", args, { cwd: dir, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"] });
    assert.equal(res.status, 0, res.stderr);
    return String(res.stdout).trim();
  };
  git("init", "-q", "-b", "main");
  const controller = createGovernanceScopeController({ hostStateRoot: join(dir, ".git", "fixture-hoststate") });
  const plan = controller.planDecision({ rootDir: dir, decision: "enroll", by: "disposable-guard-fixture" });
  const active = controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  assert.equal(active.requiresEnforcement, true, "fixture governance must be active");
  git("config", "user.email", "goldfish@example.invalid");
  git("config", "user.name", "Goldfish");
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, "docs", "state.md"), "raw gh pr merge is blocked; use gh pr view\n");
  writeFileSync(join(dir, "README.md"), "fixture\n");
  git("add", "README.md", "docs");
  git("commit", "-q", "-m", "init");
  const head = git("rev-parse", "HEAD");
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(
    join(dir, ".claude", "pipeline.yaml"),
    "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n",
  );
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", "verify-latest.json"), JSON.stringify(verifyEvidenceFixture(head)));
  return dir;
}

function runGuard(command, dir) {
  const res = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
    encoding: "utf8",
    cwd: dir,
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 20000,
  });
  return { code: res.status, stderr: res.stderr ?? "" };
}

function hgoFixture() {
  const root = mkdtempSync(join(tmpdir(), "hgo-gh-delivery-"));
  const git = (...args) => {
    const res = spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"] });
    assert.equal(res.status, 0, res.stderr);
    return String(res.stdout).trim();
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  writeFileSync(join(root, "README.md"), "fixture\n");
  writeFileSync(join(root, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\ngates:\n  push_approval: "chat"\n');
  git("add", "README.md", "pipeline.user.yaml");
  git("commit", "-q", "-m", "fixture");
  return root;
}

const cases = [
  {
    id: "GPRS01",
    name: 'rg -n "pr merge|gh pr" <path> is allowed by guard-push',
    run: () => {
      const dir = activeGateRepo();
      try {
        for (const command of ['rg -n "pr merge|gh pr" docs/state.md', 'rg -n "pr merge|gh pr" docs/']) {
          const { code, stderr } = runGuard(command, dir);
          assert.equal(code, 0, `${command}\n${stderr}`);
          assert.equal(stderr.trim(), "", command);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "GPRS02",
    name: 'grep -rn "gh pr merge" docs/ is allowed by guard-push',
    run: () => {
      const dir = activeGateRepo();
      try {
        const { code, stderr } = runGuard('grep -rn "gh pr merge" docs/', dir);
        assert.equal(code, 0, stderr);
        assert.equal(stderr.trim(), "");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "GPRS03",
    name: 'rg -n "gh pr merge" docs/ | head -n 20 is allowed by guard-push',
    run: () => {
      const dir = activeGateRepo();
      try {
        const { code, stderr } = runGuard('rg -n "gh pr merge" docs/ | head -n 20', dir);
        assert.equal(code, 0, stderr);
        assert.equal(stderr.trim(), "");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "GPRS04",
    name: 'rg -n "gh pr" docs/ && gh pr merge 12 still refuses with DELIVERY-UNSUPPORTED-PLATFORM-MERGE',
    run: () => {
      const dir = activeGateRepo();
      try {
        const { code, stderr } = runGuard('rg -n "gh pr" docs/ && gh pr merge 12', dir);
        assert.equal(code, 2, stderr);
        assert.match(stderr, /\[guard-push\] DELIVERY-UNSUPPORTED-PLATFORM-MERGE:/u, stderr);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "GPRS05",
    name: "raw gh pr merge 12 and gh api -X PUT repos/o/r/pulls/12/merge still refuse with DELIVERY-UNSUPPORTED-PLATFORM-MERGE",
    run: () => {
      const dir = activeGateRepo();
      try {
        for (const command of ["gh pr merge 12", "gh api -X PUT repos/o/r/pulls/12/merge"]) {
          const { code, stderr } = runGuard(command, dir);
          assert.equal(code, 2, `${command}\n${stderr}`);
          assert.match(stderr, /\[guard-push\] DELIVERY-UNSUPPORTED-PLATFORM-MERGE:/u, `${command}\n${stderr}`);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "GPRS06",
    name: "HGO recovery for DELIVERY-GH-UNCLASSIFIED returns HGO-DELIVERY-GH-REFUSED (never publication-executor.mjs)",
    run: () => {
      const root = hgoFixture();
      try {
        for (const [command, codeName] of [
          ["gh pr frobnicate", "DELIVERY-GH-UNCLASSIFIED"],
          ["gh release upload v1 a.zip", "DELIVERY-UNSUPPORTED-ARTIFACT-HANDOFF"],
        ]) {
          const observed = recordHumanGuardDenial({
            rootDir: root,
            pluginRoot: PLUGIN_ROOT,
            toolName: "Bash",
            toolInput: { command },
            denials: [{ guard: "guard-push.mjs", reason: `[guard-push] ${codeName}: refused` }],
          });
          assert.equal(observed.status, "narrower-recovery-required", command);
          assert.equal(observed.code, "HGO-DELIVERY-GH-REFUSED", command);
          assert.equal(observed.nextAction.kind, "typed-recovery", command);
          assert.equal(observed.nextAction.action.toolName, "Bash", command);
          assert.match(observed.nextAction.action.requiredChange, /gh pr view\|list\|checks\|diff/u, command);
          assert.equal(observed.nextAction.action.repositoryRoot, root, command);
          assert.equal(JSON.stringify(observed).includes("publication-executor.mjs"), false, command);
          assert.equal(JSON.stringify(observed).includes("refs/heads/main"), false, command);
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  },
  {
    id: "GPRS07",
    name: "HGO recovery for DELIVERY-UNSUPPORTED-PLATFORM-MERGE returns HGO-PR-MERGE-EXECUTOR-REQUIRED (never publication-executor.mjs)",
    run: () => {
      const root = hgoFixture();
      try {
        const observed = recordHumanGuardDenial({
          rootDir: root,
          pluginRoot: PLUGIN_ROOT,
          toolName: "Bash",
          toolInput: { command: "gh pr merge 12" },
          denials: [{ guard: "guard-push.mjs", reason: "[guard-push] DELIVERY-UNSUPPORTED-PLATFORM-MERGE: gh pr merge is a platform merge" }],
        });
        assert.equal(observed.status, "narrower-recovery-required");
        assert.equal(observed.code, "HGO-PR-MERGE-EXECUTOR-REQUIRED");
        assert.equal(observed.nextAction.kind, "typed-recovery");
        assert.equal(observed.nextAction.action.toolName, "Bash");
        assert.match(observed.nextAction.action.requiredChange, /pr-merge-executor\.mjs/u);
        assert.equal(observed.nextAction.action.repositoryRoot, root);
        assert.equal(JSON.stringify(observed).includes("publication-executor.mjs"), false);
        assert.equal(JSON.stringify(observed).includes("refs/heads/main"), false);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  },
  {
    id: "GPRS08",
    name: "GF-098 main-push recovery still returns publication-executor.mjs",
    run: () => {
      const root = hgoFixture();
      try {
        const observed = recordHumanGuardDenial({
          rootDir: root,
          pluginRoot: PLUGIN_ROOT,
          toolName: "Bash",
          toolInput: { command: "git push origin HEAD:refs/heads/main" },
          denials: [{ guard: "guard-push.mjs", reason: "PG-CAPABILITY: publication authority required" }],
        });
        assert.equal(observed.status, "narrower-recovery-required");
        assert.equal(observed.code, "HGO-NARROWER-PUBLICATION-REQUIRED");
        assert.equal(observed.nextAction.kind, "typed-recovery");
        assert.match(observed.nextAction.action.argv[0], /publication-executor\.mjs$/u);
        assert.equal(observed.nextAction.action.argv.includes("refs/heads/main"), true);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  },
  {
    id: "GPRS09",
    name: "C105 (Q1): read-only rg/grep targeting a nonexistent in-repo path is allowed by guard-push while escapes, --pre, and redirects stay refused",
    run: () => {
      const dir = activeGateRepo();
      try {
        for (const command of [
          'rg -n "gh pr merge" docs/nonexistent-file.md',
          'grep -rn "gh pr merge" docs/nonexistent-file.md',
          'rg -n "gh pr merge" docs/nonexistent-file.md | head -n 20',
          'rg -n -e "gh pr merge" docs/nonexistent-file.md',
        ]) {
          const { code, stderr } = runGuard(command, dir);
          assert.equal(code, 0, `${command}\n${stderr}`);
          assert.equal(stderr.trim(), "", command);
        }
        for (const command of [
          'rg -n "gh pr merge" ../outside-file.md',
          'rg --pre=sh -n "gh pr merge" docs/nonexistent-file.md',
          'rg -n "gh pr merge" docs/nonexistent-file.md > scratch/out.txt',
        ]) {
          const { code, stderr } = runGuard(command, dir);
          assert.equal(code, 2, `${command}\n${stderr}`);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
];

registerTestCaseCompletion({ cases, fd: 3, maxBytes: 65536 });
