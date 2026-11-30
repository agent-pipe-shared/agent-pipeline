#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * C23-SHELL-READ-TOIL (AC-108): a read-only rg/grep search whose quoted PATTERN names `git` next to ( ) { $ or a backtick is no push
 * attempt. Before, guard-push classified any command that names git beside such a marker as a push candidate and refused it with
 * "push target is not unambiguous" -- while its advice ("use rg") was exactly what had been run.
 *
 * The positive cases are the two reproductions of the live runs and their single-quote, grep, pipe and `&&` spellings. The negative
 * cases are the ones that must stay refused: a push anywhere in the command, a substitution that the shell would expand, a pipe into
 * git, and a chain that continues with a push. Every refusal is measured against an ACTIVE push gate (manifest plus verify evidence),
 * otherwise the guard would exit 0 before the classifier and a "block" expectation would be vacuous.
 *
 * Run: node --test plugins/pipeline-core/hooks/guard-push-read-search.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import { verifyEvidenceFixture } from "../lib/verify-selection-fixture.mjs";

const GUARD = fileURLToPath(new URL("./guard-push.mjs", import.meta.url));
const REFUSAL = "push target is not unambiguous";

function activeGateRepo() {
  const dir = mkdtempSync(join(tmpdir(), "guard-push-read-search-"));
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  assert.equal(git("init", "-q", "-b", "main").status, 0);
  const controller = createGovernanceScopeController({ hostStateRoot: join(dir, ".git", "fixture-hoststate") });
  const plan = controller.planDecision({ rootDir: dir, decision: "enroll", by: "disposable-guard-fixture" });
  const active = controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  assert.equal(active.requiresEnforcement, true, "fixture governance must be active");
  git("config", "user.email", "goldfish@example.invalid");
  git("config", "user.name", "Goldfish");
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, "docs", "state.md"), "git-guard GIT-03 reads here\nthe (git -C|worktree) note\n");
  writeFileSync(join(dir, "docs", "a.md"), "a git {x} line\n");
  writeFileSync(join(dir, "README.md"), "fixture\n");
  git("add", "README.md", "docs");
  git("commit", "-q", "-m", "init");
  const head = git("rev-parse", "HEAD").stdout.trim();
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n");
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", "verify-latest.json"), JSON.stringify(verifyEvidenceFixture(head)));
  return dir;
}

function run(command, dir) {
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

const ALLOWED = [
  // The two reproductions, double quoted as the live runs wrote them.
  'rg -n "git-guard GIT-03.{0,700}" docs/state.md',
  'rg -n "(git -C|worktree)" docs',
  // The same with single quotes, and with grep.
  "rg -n 'git-guard GIT-03.{0,700}' docs/state.md",
  "rg -n '(git -C|worktree)' docs",
  'grep -n "(git -C|worktree)" docs/state.md',
  // A pattern that holds a dollar sign stands in single quotes and is literal there.
  "rg -n 'git$' docs/state.md",
  // The bounded pipelines and chains the shared grammar admits.
  'rg -n "(git -C|worktree)" docs/state.md | head -5',
  'rg -n "(git -C|worktree)" docs/state.md | rg -n "note"',
  'rg -n "(git" docs/state.md && rg -n "{git" docs/a.md',
];

const REFUSED = [
  // A push in any position is still a push candidate.
  "git push origin main:refs/heads/x",
  "rg -n 'git' docs && git push origin main:refs/heads/x",
  "rg -n 'git' docs ; git push origin main:refs/heads/x",
  "rg -n 'git' docs | git push origin main:refs/heads/x",
  // A substitution the shell would expand runs the push.
  "rg x $(git push origin HEAD)",
  'rg "$(git push)" docs',
  'rg "`git push`" docs',
  // The word git as the executable of any segment is not a pattern.
  "git log -1 --format=%H && rg -n '(git' docs",
];

test("a read-only search that names git only inside a quoted pattern is no push attempt", () => {
  const dir = activeGateRepo();
  try {
    for (const command of ALLOWED) {
      const { code, stderr } = run(command, dir);
      assert.equal(code, 0, `${command}\n${stderr}`);
      assert.equal(stderr.trim(), "", command);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a push anywhere in the command, or a substitution that would run one, stays refused", () => {
  const dir = activeGateRepo();
  try {
    for (const command of REFUSED) {
      const { code, stderr } = run(command, dir);
      assert.equal(code, 2, `${command}\n${stderr}`);
      assert.ok(stderr.length > 0, command);
    }
    // The classic marker refusal keeps its text for a command that is not a search.
    const marker = run("git diff $(git merge-base HEAD main)", dir);
    assert.equal(marker.code, 2);
    assert.ok(marker.stderr.includes(REFUSAL), marker.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// C73 R1 (Codex Critic fa31 87): an inline interpreter program that only reads a git object (`python -c '...git cat-file blob...'`) was classified as a push candidate (a `(` or `"` next to a
// `git` word is a marker) and refused as "push target is not unambiguous", and the Codex adapter then offered the push-destination recovery for it. A push needs the word `push`. The program
// itself stays REFUSED (measured: a ready session's lifecycle guard does not judge it, so guard-push is the refusing lane; nothing here admits an inline program), but as an opaque inline program: the
// refusal makes no push claim and declares that no override exists, so no adapter plans a push recovery for it. Everything that carries a push word, an alias or include key, a backslash, a second
// command or a wrapper shell is still a push refusal.
const INLINE_PROGRAM_REFUSED_AS_OPAQUE = [
  `python -c 'import subprocess; print(subprocess.check_output(["git","cat-file","blob","HEAD:README.md"]))'`,
  `python3 -c 'import os; os.system("git cat-file blob HEAD:README.md")'`,
  `node -e 'require("child_process").execSync("git cat-file blob HEAD:README.md")'`,
  `python -c 'print("(git)")'`,
];
// The blob-hash pipeline a reviewer runs instead: no push marker in it, admitted by the shared read grammar.
const INLINE_PROGRAM_ALLOWED = [
  "git cat-file blob HEAD:README.md | sha256sum",
  "git cat-file -p HEAD:README.md | shasum -a 256",
];
const INLINE_PROGRAM_REFUSED = [
  `python -c 'import subprocess; subprocess.run(["git","push","origin","HEAD:refs/heads/x"])'`,
  `python -c 'import os; os.system("git PUSH origin main:refs/heads/x")'`,
  `python -c 'import os; os.system("git -c alias.p=!true p")'`,
  `python -c 'import os; os.system("git -c include.path=x log")'`,
  `python -c 'print("git p\\x75sh (x)")'`,
  `python -c 'print("(git)")' && git push origin main:refs/heads/x`,
  `python -c 'print("(git)")' | sh`,
  `python -c "import os; os.system('git cat-file blob HEAD:README.md')"`,
  `bash -c 'git push origin HEAD:refs/heads/x'`,
  `sh -c "git push origin main:refs/heads/x"`,
  `PYTHONSTARTUP=x python -c 'print("(git)")'`,
  `python -c 'print("(git)")' 'second'`,
  `python -i -c 'print("(git)")'`,
];

test("an inline interpreter program that names git next to a marker but no push word is refused as an opaque program, not as a push; a push word, an alias, a chain or a wrapper shell stays a push refusal", () => {
  const dir = activeGateRepo();
  try {
    for (const command of INLINE_PROGRAM_ALLOWED) {
      const { code, stderr } = run(command, dir);
      assert.equal(code, 0, `${command}\n${stderr}`);
      assert.equal(stderr.trim(), "", command);
    }
    for (const command of INLINE_PROGRAM_REFUSED_AS_OPAQUE) {
      const { code, stderr } = run(command, dir);
      assert.equal(code, 2, `${command}\n${stderr}`);
      assert.match(stderr, /GUARD-INLINE-PROGRAM-OPAQUE/u, command);
      assert.match(stderr, /needs no human override and none is offered/u, `${command}: the refusal declares that no override exists`);
      assert.doesNotMatch(stderr, /push target is not unambiguous|GUARD-PUSH/u, `${command}: the refusal makes no push claim`);
    }
    for (const command of INLINE_PROGRAM_REFUSED) {
      const { code, stderr } = run(command, dir);
      assert.equal(code, 2, `${command}\n${stderr}`);
      assert.ok(stderr.length > 0, command);
      assert.doesNotMatch(stderr, /GUARD-INLINE-PROGRAM-OPAQUE/u, `${command}: a push candidate is not reported as an opaque program`);
    }
    // Nothing is newly refused: where no push gate is configured the candidate was never refused, and still is not (the new text sits at the old refusal site, after that exit).
    rmSync(join(dir, ".claude", "pipeline.yaml"));
    for (const command of INLINE_PROGRAM_REFUSED_AS_OPAQUE) {
      const { code, stderr } = run(command, dir);
      assert.equal(code, 0, `${command}: no push gate configured\n${stderr}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a git read refused for a backslash says so, and the spelling it names passes", () => {
  const dir = activeGateRepo();
  try {
    const refused = run("git config --local --get-regexp ^user\\.", dir);
    assert.equal(refused.code, 2, refused.stderr);
    assert.match(refused.stderr, /a backslash next to git counts as a possible hidden push/u);
    const respelled = run("git config --local --get-regexp ^user[.]", dir);
    assert.equal(respelled.code, 0, respelled.stderr);
    const push = run("git push origin main\\:refs/heads/x", dir);
    assert.equal(push.code, 2, push.stderr);
    assert.doesNotMatch(push.stderr, /a backslash next to git/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
