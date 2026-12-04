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

// C75 M2 (R-20; AC-264 is the closest existing accepted criterion, Spec unchanged). The push step names the SSH identity recorded at push-init as ONE exact form,
// `git -c core.sshCommand="ssh -i <recorded key path> -o IdentitiesOnly=yes" push <remote> <source>:refs/heads/<branch>`. The guard admits THAT form past its identity check only when the
// value equals the identity recorded for the remote of the push; any other identity, an unrecorded one, a second override, an environment override or a calibrated anonymous-public repository
// keeps a refusal that names its code and its repair. This suite hosts the cases because hooks/guard-push.test.mjs and guard-push-v2.test.mjs are protected test paths (TP-5).
// The cases live in this file's active-gate fixture; "admitted" means the identity check passes (no GUARD-PUSH-SSH-IDENTITY code and no "other global repository overrides"
// refusal); the push itself is then judged by the same gates as the plain form, which the last case compares.
function runWithHome(command, dir, home, extraEnv = {}) {
  const res = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
    encoding: "utf8",
    cwd: dir,
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, HOME: home, USERPROFILE: home, GIT_SSH_COMMAND: undefined, GIT_SSH: undefined, ...extraEnv },
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 20000,
  });
  return { code: res.status, stderr: res.stderr ?? "" };
}

test("C75 M2 (R-20): the named SSH identity passes the identity check only when it is the one recorded for the remote; every other form keeps a typed refusal", async () => {
  const { recordPushTransport } = await import("../lib/machine-plane.mjs");
  const dir = activeGateRepo();
  const home = mkdtempSync(join(tmpdir(), "r20-guard-home-"));
  try {
    const key = join(home, ".ssh", "id_fixture_key");
    mkdirSync(join(home, ".ssh"), { recursive: true });
    writeFileSync(key, "");
    recordPushTransport("origin", { kind: "ssh-key", reference: key }, { homedirFn: () => home });
    const identity = `ssh -i ${key} -o IdentitiesOnly=yes`;
    const dest = "HEAD:refs/heads/feat/r20";
    const named = (value, tail = `push origin ${dest}`, before = "") => `git -c core.sshCommand="${value}" ${before}${tail}`;
    const noIdentityCode = /GUARD-PUSH-SSH-IDENTITY/u;
    const today = /other global repository overrides|push target is not unambiguous/u;

    // The exact recorded identity passes the identity check and is judged like the plain push; a -C before push does not change that.
    for (const command of [named(identity), `git -c core.sshCommand="${identity}" -C ${dir} push origin ${dest}`, `git -C ${dir} -c core.sshCommand="${identity}" push origin ${dest}`]) {
      const admitted = runWithHome(command, dir, home);
      assert.doesNotMatch(admitted.stderr, noIdentityCode, `${command}\n${admitted.stderr}`);
      assert.doesNotMatch(admitted.stderr, today, `${command}\n${admitted.stderr}`);
    }
    const plain = runWithHome(`git push origin ${dest}`, dir, home);
    assert.equal(plain.code, 2, "the plain push is refused by the unchanged gates (no approval in the fixture)");
    const admitted = runWithHome(named(identity), dir, home);
    assert.equal(admitted.code, plain.code, "the named form is judged by the same gates, with the same outcome as the plain form");

    // Any other identity, a loosened form or an extra override is refused with the identity code and a repair; nothing echoes the key path or the remote.
    const refused = [
      [named(`ssh -i ${join(home, ".ssh", "id_other")} -o IdentitiesOnly=yes`), "another key path"],
      [named(`ssh -i ${key}`), "no IdentitiesOnly"],
      [named(`ssh -i ${key} -o IdentitiesOnly=yes -o StrictHostKeyChecking=no`), "an extra ssh option"],
      [named(`ssh -o IdentitiesOnly=yes -i ${key}`), "the options in another order"],
      [named(`${identity} `), "a trailing space"],
      [`git -c core.sshCommand="${identity}" push upstream ${dest}`, "a remote with no recorded identity"],
    ];
    for (const [command, why] of refused) {
      const { code, stderr } = runWithHome(command, dir, home);
      assert.equal(code, 2, `${why}: ${command}\n${stderr}`);
      assert.match(stderr, noIdentityCode, `${why}\n${stderr}`);
      assert.match(stderr, /repair|record|push-init/iu, `${why}: the refusal names its repair`);
      assert.equal(stderr.includes(key), false, `${why}: the key path is never echoed`);
    }
    // A second -c, any other global option, a config-env spelling and a prefix assignment never reach the identity check: today's refusal.
    for (const command of [
      `git -c core.sshCommand="${identity}" -c credential.helper=x push origin ${dest}`,
      `git -c core.sshCommand="${identity}" -c core.sshCommand="${identity}" push origin ${dest}`,
      `git -c credential.helper=x push origin ${dest}`,
      `git --config-env=core.sshCommand=VAR push origin ${dest}`,
      `GIT_SSH_COMMAND="${identity}" git push origin ${dest}`,
      `git -c core.sshCommand="${identity}" push --force origin ${dest}`,
      `git -c core.sshCommand="${identity}" push origin +${dest}`,
    ]) {
      const { code, stderr } = runWithHome(command, dir, home);
      assert.equal(code, 2, `${command}\n${stderr}`);
      assert.ok(stderr.length > 0, command);
    }
    // The environment may not carry a second identity next to the named one.
    for (const extra of [{ GIT_SSH_COMMAND: "ssh -i wrong-key" }, { GIT_SSH: "ssh" }]) {
      const { code, stderr } = runWithHome(named(identity), dir, home, extra);
      assert.equal(code, 2, stderr);
      assert.match(stderr, /GUARD-PUSH-SSH-IDENTITY-OVERRIDE/u, stderr);
    }
    // Another recorded transport kind, or no machine record at all, never admits the form.
    recordPushTransport("origin", { kind: "credential-helper", reference: "gh" }, { homedirFn: () => home });
    const helper = runWithHome(named(identity), dir, home);
    assert.equal(helper.code, 2);
    assert.match(helper.stderr, /GUARD-PUSH-SSH-IDENTITY-UNRECORDED/u, helper.stderr);
    const emptyHome = mkdtempSync(join(tmpdir(), "r20-guard-empty-home-"));
    try {
      const none = runWithHome(named(identity), dir, emptyHome);
      assert.equal(none.code, 2);
      assert.match(none.stderr, /GUARD-PUSH-SSH-IDENTITY-UNRECORDED/u, none.stderr);
    } finally { rmSync(emptyHome, { recursive: true, force: true }); }
    // Where no push gate is configured nothing is newly refused: the check sits behind the gate-off exit, so a named identity (even another one) gets the plain push's verdict.
    rmSync(join(dir, ".claude", "pipeline.yaml"));
    const noGatePlain = runWithHome(`git push origin ${dest}`, dir, home);
    assert.equal(noGatePlain.code, 0, noGatePlain.stderr);
    for (const value of [identity, `ssh -i ${join(home, ".ssh", "id_other")} -o IdentitiesOnly=yes`]) {
      const noGate = runWithHome(named(value), dir, home);
      assert.equal(noGate.code, 0, noGate.stderr);
      assert.doesNotMatch(noGate.stderr, noIdentityCode);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});

test("C75 M2 (R-20): a repository calibrated for the anonymous-public SSH host alias never takes a command-line SSH identity", async () => {
  const { recordPushTransport } = await import("../lib/machine-plane.mjs");
  const { LEGACY_CALIBRATION } = await import("../lib/project-authority.mjs");
  const dir = activeGateRepo();
  const home = mkdtempSync(join(tmpdir(), "r20-guard-calibrated-home-"));
  try {
    const key = join(home, ".ssh", "id_fixture_key");
    mkdirSync(join(home, ".ssh"), { recursive: true });
    writeFileSync(key, "");
    recordPushTransport("origin", { kind: "ssh-key", reference: key }, { homedirFn: () => home });
    mkdirSync(join(dir, "project"), { recursive: true });
    writeFileSync(join(dir, LEGACY_CALIBRATION), JSON.stringify({ publicPushIdentity: { schema: "malformed-on-purpose" } }));
    const { code, stderr } = runWithHome(`git -c core.sshCommand="ssh -i ${key} -o IdentitiesOnly=yes" push origin HEAD:refs/heads/feat/r20`, dir, home);
    assert.equal(code, 2, stderr);
    assert.match(stderr, /GUARD-PUSH-SSH-IDENTITY-CALIBRATED/u, stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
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
