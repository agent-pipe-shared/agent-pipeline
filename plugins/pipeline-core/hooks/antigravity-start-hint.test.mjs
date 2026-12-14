// SPDX-License-Identifier: SUL-1.0
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import { observeAgyStartHint } from "../lib/agy-start-hint.mjs";

const HOOK = fileURLToPath(new URL("./antigravity-start-hint.mjs", import.meta.url));
const PRETOOL = fileURLToPath(new URL("./antigravity-pretool-guard.mjs", import.meta.url));
const TEST_SCRATCH = join(process.cwd(), "scratch/agy-report-hotfixes-20261003/start-hint-test-fixtures");

function testTemp(prefix) {
  mkdirSync(TEST_SCRATCH, { recursive: true });
  return mkdtempSync(join(TEST_SCRATCH, prefix));
}

function initializedRoot() {
  const root = testTemp("agy-start-hint-git-");
  const git = spawnSync("git", ["init", "-q", root], { encoding: "utf8" });
  assert.equal(git.status, 0, git.stderr);
  return root;
}

function markGoverned(root) {
  const controller = createGovernanceScopeController({hostStateRoot:join(root, '.git', 'fixture-host-state')});
  const plan = controller.planDecision({rootDir:root, decision:'enroll', by:'disposable-session-hint-fixture'});
  assert.equal(controller.applyDecision(plan, {activate:true, planSha256:plan.planSha256}).state, 'active');
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: fixture\n");
}

test("antigravity-start-hint: relative workspace paths fail-closed", () => {
  const input = { invocationNum: 1, workspacePaths: ["."] };
  const res = spawnSync("node", [HOOK], { input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.match(res.stderr, /AGY-REPOSITORY-CONTEXT-UNAVAILABLE/);
});

test("antigravity-start-hint: missing workspace paths fail-closed", () => {
  const input = { invocationNum: 1 };
  const res = spawnSync("node", [HOOK], { input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.match(res.stderr, /AGY-REPOSITORY-CONTEXT-UNAVAILABLE/);
});

// The optional-hint delivery marker lives in the machine plane; every fixture gets its own home so no run touches the real one.
function fixtureEnv() {
  const home = testTemp("agy-start-hint-home-");
  return { home, env: { ...process.env, HOME: home, USERPROFILE: home } };
}

test("antigravity-start-hint: absolute ungoverned workspace remains an onboarding hint without creating Git", () => {
  const root = testTemp("agy-start-hint-");
  const { home, env } = fixtureEnv();
  try {
    const input = { invocationNum: 1, workspacePaths: [root], conversationId: "fixture" };
    const res = spawnSync("node", [HOOK], { input: JSON.stringify(input), encoding: "utf8", env });
    assert.equal(res.status, 0, res.stderr);
    const output = JSON.parse(res.stdout);
    assert.equal(typeof output.injectSteps?.[0]?.ephemeralMessage, "string");
    assert.match(output.injectSteps[0].ephemeralMessage, /pipeline-start|Pipeline/u);
    assert.equal(existsSync(join(root, ".git")), false, "an onboarding hint must not manufacture a Git control directory");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("C20 agy: the optional onboarding offer is delivered once per session, not on every turn", () => {
  const root = initializedRoot();
  const { home, env } = fixtureEnv();
  try {
    const run = (session) => spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ invocationNum: 1, workspacePaths: [root], conversationId: session }), encoding: "utf8", env,
    });
    const first = run("optional-once");
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /optional project workflow/u);
    const second = run("optional-once");
    assert.equal(second.status, 0, second.stderr);
    assert.equal(second.stdout.trim(), "{}", "a later turn of the same session repeats no offer");
    const otherSession = run("optional-other");
    assert.match(otherSession.stdout, /optional project workflow/u, "a new session gets the offer again");
    assert.equal(existsSync(join(root, ".git", "agent-pipeline")), false, "the marker never lands in a repository that did not opt in");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("C20 agy: a later turn of a bootstrapped session gets the no-re-bootstrap note instead of the full start context", () => {
  const root = initializedRoot();
  try {
    markGoverned(root);
    const run = () => spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ invocationNum: 0, workspacePaths: [root], conversationId: "agy-turns" }), encoding: "utf8",
    });
    const first = JSON.parse(run().stdout).injectSteps[0].ephemeralMessage;
    assert.match(first, /--runner antigravity --host-session-id/u);
    const beforeConsume = JSON.parse(run().stdout).injectSteps[0].ephemeralMessage;
    assert.match(beforeConsume, /bootstrap is STILL PENDING/u);
    assert.doesNotMatch(beforeConsume, /already bootstrapped/u);
    const consume = spawnSync(process.execPath, [PRETOOL], {
      cwd: root,
      input: JSON.stringify({
        workspacePaths: [root],
        conversationId: "agy-turns",
        toolCall: { name: "run_command", args: { CommandLine: "pwd", Cwd: root } },
      }),
      encoding: "utf8",
    });
    assert.equal(consume.status, 0, consume.stderr);
    assert.equal(JSON.parse(consume.stdout.trim()).decision, "allow", consume.stdout);
    const later = JSON.parse(run().stdout).injectSteps[0].ephemeralMessage;
    assert.match(later, /already bootstrapped/u);
    assert.match(later, /Do not re-run pipeline-start/u);
    assert.doesNotMatch(later, /--host-session-id/u, "the full start context is not repeated");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("antigravity-start-hint: conversationId arms the lock consumed by the pretool guard", () => {
  const root = initializedRoot();
  try {
    markGoverned(root);
    const session = "agy-conversation-1";
    const start = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ invocationNum: 1, workspacePaths: [root], conversationId: session }), encoding: "utf8",
    });
    assert.equal(start.status, 0, start.stderr);
    assert.match(JSON.parse(start.stdout).injectSteps[0].ephemeralMessage,
      /--runner antigravity --host-session-id/u);
    assert.match(JSON.parse(start.stdout).injectSteps[0].ephemeralMessage,
      /agy-conversation-1/u);
    const sessionDir = join(root, ".git", "agent-pipeline", "run", `session-${session}`);
    const proofLock = join(sessionDir, "requires-bootstrap.lock");
    const pendingBarrier = join(sessionDir, "requires-bootstrap.pending");
    assert.equal(existsSync(proofLock), true);
    assert.equal(existsSync(pendingBarrier), true);
    const firstLock = statSync(proofLock);
    const repeatStart = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ invocationNum: 1, workspacePaths: [root], conversationId: session }), encoding: "utf8",
    });
    assert.equal(repeatStart.status, 0, repeatStart.stderr);
    assert.equal(statSync(proofLock).mtimeMs, firstLock.mtimeMs, "a ready inference does not rewrite its session proof lock");
    assert.equal(existsSync(pendingBarrier), true, "the startup barrier remains pending until an allowed bootstrap read");
    const tool = spawnSync(process.execPath, [PRETOOL], {
      cwd: root,
      input: JSON.stringify({
        workspacePaths: [root], conversationId: session,
        toolCall: { name: "run_command", args: { CommandLine: "node scratch/script.mjs" } },
      }),
      encoding: "utf8",
    });
    assert.equal(tool.status, 0, tool.stderr);
    assert.equal(JSON.parse(tool.stdout.trim()).decision, "deny", tool.stdout);
    assert.match(tool.stderr, /Mandatory Session Bootstrap/u);
    const bootstrapRead = spawnSync(process.execPath, [PRETOOL], {
      cwd: root,
      input: JSON.stringify({
        workspacePaths: [root], conversationId: session,
        toolCall: { name: "run_command", args: { CommandLine: "pwd", Cwd: root } },
      }),
      encoding: "utf8",
    });
    assert.equal(bootstrapRead.status, 0, bootstrapRead.stderr);
    assert.equal(existsSync(pendingBarrier), false, "the one-shot barrier is consumed by an admitted bootstrap read");
    assert.equal(existsSync(proofLock), true, "the hook-authored proof lock remains available to preflight");
    const afterReadStart = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ invocationNum: 1, workspacePaths: [root], conversationId: session }), encoding: "utf8",
    });
    assert.equal(afterReadStart.status, 0, afterReadStart.stderr);
    assert.equal(existsSync(pendingBarrier), false, "a ready inference does not manufacture a new pending barrier");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("antigravity-start-hint: path-shaped conversationId cannot create a bootstrap path", () => {
  const root = initializedRoot();
  try {
    markGoverned(root);
    const start = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ invocationNum: 1, workspacePaths: [root], conversationId: "x/../../outside" }),
      encoding: "utf8",
    });
    assert.equal(start.status, 0);
    assert.match(start.stderr, /AGY-SESSION-IDENTITY-UNAVAILABLE/u);
    assert.equal(existsSync(join(root, ".git", "agent-pipeline", "outside")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C68 S1: a REAL `git worktree add` checkout (its `.git` is a pointer FILE); the private state of the repository lives under the primary
// checkout's Git common directory, never under the worktree root.
function worktreePair() {
  const primary = initializedRoot();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (cwd, ...args) => {
    const result = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd, env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  git(primary, "commit", "--allow-empty", "-q", "-m", "base");
  const worktree = `${primary}-worktree`;
  git(primary, "worktree", "add", "-q", "--detach", worktree);
  assert.equal(lstatSync(join(worktree, ".git")).isFile(), true, "the fixture is a real worktree: .git is a pointer file");
  return { primary, worktree, commonDir: join(primary, ".git") };
}

function markWorktreeGoverned(pair) {
  const controller = createGovernanceScopeController({ hostStateRoot: join(pair.commonDir, "fixture-host-state") });
  const plan = controller.planDecision({ rootDir: pair.worktree, decision: "enroll", by: "disposable-session-hint-fixture" });
  assert.equal(controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  mkdirSync(join(pair.worktree, ".claude"), { recursive: true });
  writeFileSync(join(pair.worktree, ".claude", "pipeline.yaml"), "schema: fixture\n");
}

test("C68-S1 (c): the start hint reports a Git worktree as governed through the Git common directory", async () => {
  const pair = worktreePair();
  try {
    const bare = await observeAgyStartHint({ workspaceRoot: pair.worktree });
    assert.equal(bare.governed, false, "no calibration file and no private state: not governed");
    mkdirSync(join(pair.commonDir, "agent-pipeline"), { recursive: true });
    assert.equal((await observeAgyStartHint({ workspaceRoot: pair.worktree })).governed, true, "the primary checkout's private state governs the worktree");
    assert.equal((await observeAgyStartHint({ workspaceRoot: pair.primary })).governed, true, "the primary checkout still reports itself governed");
  } finally {
    rmSync(pair.primary, { recursive: true, force: true });
    rmSync(pair.worktree, { recursive: true, force: true });
  }
});

test("C68-S1 (b): a governed Git worktree arms, enforces and consumes the session bootstrap barrier in the common directory", () => {
  const pair = worktreePair();
  try {
    // The pretool guard governs a registered worktree as its parent repository, so both scopes are enrolled.
    markGoverned(pair.primary);
    markWorktreeGoverned(pair);
    const session = "agy-worktree-session";
    const start = spawnSync(process.execPath, [HOOK], {
      cwd: pair.worktree,
      input: JSON.stringify({ invocationNum: 1, workspacePaths: [pair.worktree], conversationId: session }), encoding: "utf8",
    });
    assert.equal(start.status, 0, start.stderr);
    assert.doesNotMatch(start.stdout, /no initialized Git control path/u, "a worktree is an initialized Git control path");
    assert.match(start.stdout, /--repo-root .* --runner antigravity --host-session-id /u);
    const sessionDir = join(pair.commonDir, "agent-pipeline", "run", `session-${session}`);
    const pendingBarrier = join(sessionDir, "requires-bootstrap.pending");
    assert.equal(existsSync(join(sessionDir, "requires-bootstrap.lock")), true, "the proof lock lands in the common directory");
    assert.equal(existsSync(pendingBarrier), true, "the pending barrier lands in the common directory");
    const pretool = (CommandLine) => spawnSync(process.execPath, [PRETOOL], {
      cwd: pair.worktree,
      input: JSON.stringify({ workspacePaths: [pair.worktree], conversationId: session, toolCall: { name: "run_command", args: { CommandLine, Cwd: pair.worktree } } }),
      encoding: "utf8",
    });
    const blocked = pretool("node scratch/script.mjs");
    assert.equal(blocked.status, 0, blocked.stderr);
    assert.equal(JSON.parse(blocked.stdout.trim()).decision, "deny", blocked.stdout);
    assert.match(blocked.stderr, /Mandatory Session Bootstrap/u, "the pretool guard reads the barrier of the worktree session");
    const bootstrapRead = pretool("pwd");
    assert.equal(bootstrapRead.status, 0, bootstrapRead.stderr);
    assert.equal(existsSync(pendingBarrier), false, "an admitted bootstrap read consumes the barrier in the common directory");
    assert.equal(existsSync(join(sessionDir, "requires-bootstrap.lock")), true, "the proof lock stays available to preflight");
  } finally {
    rmSync(pair.primary, { recursive: true, force: true });
    rmSync(pair.worktree, { recursive: true, force: true });
  }
});

// C72b O1 (B2): an Antigravity runner view older than the installed plugin gets the one refresh command in the hint; the hint stays read-only and runs nothing.
test("C72b O1 B2: a governed workspace whose loaded view is older than the installed plugin carries the one refresh command, and no other state does", async () => {
  const root = initializedRoot();
  try {
    mkdirSync(join(root, ".git", "agent-pipeline"), { recursive: true });
    const source = join(root, "installed-source");
    const loaded = (extra) => () => ({ status: "refresh-required", loadedKind: "managed-copy", sourcePluginRoot: source, ...extra });
    const hint = await observeAgyStartHint({ workspaceRoot: root, observeLoaded: loaded() });
    assert.equal(hint.governed, true);
    assert.deepEqual(hint.refresh, { kind: "command", executable: process.execPath, argv: [join(source, "install-agy.mjs"), "--refresh", "--yes"], mutation: true, requiresConfirmation: true });
    assert.equal((await observeAgyStartHint({ workspaceRoot: root, observeLoaded: loaded({ loadedKind: "direct" }) })).refresh?.argv[0], join(source, "install-agy.mjs"));
    for (const [label, observed] of [
      ["an unknown (foreign) view", loaded({ loadedKind: "unknown" })],
      ["a current view", () => ({ status: "current", loadedKind: "managed-copy", sourcePluginRoot: source })],
      ["an unavailable topology", () => ({ status: "unavailable", reason: "AT-TOPOLOGY-UNVERIFIABLE" })],
      ["a source root that is not a string", loaded({ sourcePluginRoot: undefined })],
      ["a relative source root", loaded({ sourcePluginRoot: "relative/src" })],
    ]) assert.equal((await observeAgyStartHint({ workspaceRoot: root, observeLoaded: observed })).refresh, undefined, label);
    rmSync(join(root, ".git", "agent-pipeline"), { recursive: true });
    assert.equal((await observeAgyStartHint({ workspaceRoot: root, observeLoaded: loaded() })).refresh, undefined, "an ungoverned workspace is never told to refresh");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C72b R3: the first start's hook message carries the one refresh line when the hint names it, and nothing extra otherwise.
test("C72b R3: the start hook message prints the hint's refresh command once, and only when the hint carries one", async () => {
  const { agyStartHookMessage } = await import("./antigravity-start-hint.mjs");
  const root = initializedRoot();
  try {
    mkdirSync(join(root, ".git", "agent-pipeline"), { recursive: true });
    const source = join(root, "installed-source");
    const hint = await observeAgyStartHint({ workspaceRoot: root, observeLoaded: () => ({ status: "refresh-required", loadedKind: "managed-copy", sourcePluginRoot: source }) });
    const base = "BASE CONTEXT";
    const message = agyStartHookMessage(base, hint);
    assert.ok(message.startsWith(`${base}\n`));
    assert.match(message, /differs from the installed plugin; run this once, then restart Agy: /u);
    assert.ok(message.includes(join(source, "install-agy.mjs")), "names the refresh script");
    assert.ok(message.includes("--refresh --yes"), "names the refresh flags");
    assert.equal(message.split("\n").length, 2, "one extra line, no more");
    for (const empty of [undefined, null, {}, { governed: true }, { refresh: { executable: 1, argv: [] } }]) {
      assert.equal(agyStartHookMessage(base, empty), base, JSON.stringify(empty));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("antigravity-start-hint: initialized but ungoverned Git root remains optional", () => {
  const root = initializedRoot();
  const { home, env } = fixtureEnv();
  try {
    const session = "optional-git";
    const start = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ invocationNum: 1, workspacePaths: [root], conversationId: session }),
      encoding: "utf8", env,
    });
    assert.equal(start.status, 0, start.stderr);
    assert.match(start.stdout, /optional project workflow/u);
    assert.equal(existsSync(join(root, ".git", "agent-pipeline", "run", `session-${session}`)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("C99-D2: freshly-armed start hint includes exact read_file path to SKILL.md; already-armed and ungoverned do not", () => {
  const root = initializedRoot();
  const ungoverned = initializedRoot();
  const { home, env } = fixtureEnv();
  try {
    markGoverned(root);
    const expectedSkillPath = join(resolve(dirname(HOOK), ".."), "skills", "pipeline-start", "SKILL.md");
    const runHook = (workspace, conversationId) => spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ invocationNum: 1, workspacePaths: [workspace], conversationId }),
      encoding: "utf8",
      env,
    });
    const first = runHook(root, "agy-c99-skill-path");
    assert.equal(first.status, 0, first.stderr);
    const firstMsg = JSON.parse(first.stdout).injectSteps[0].ephemeralMessage;
    assert.ok(firstMsg.includes(`Bootstrap skill read target: read_file ${expectedSkillPath}`), `expected exact SKILL.md read_file path, got: ${firstMsg}`);

    const consume = spawnSync(process.execPath, [PRETOOL], {
      cwd: root,
      input: JSON.stringify({
        workspacePaths: [root],
        conversationId: "agy-c99-skill-path",
        toolCall: { name: "run_command", args: { CommandLine: "pwd", Cwd: root } },
      }),
      encoding: "utf8",
    });
    assert.equal(consume.status, 0, consume.stderr);
    const second = runHook(root, "agy-c99-skill-path");
    assert.equal(second.status, 0, second.stderr);
    const secondMsg = JSON.parse(second.stdout).injectSteps[0].ephemeralMessage;
    assert.doesNotMatch(secondMsg, /Bootstrap skill read target/u);
    assert.doesNotMatch(secondMsg, /skills\/pipeline-start\/SKILL\.md/u);

    const opt = runHook(ungoverned, "agy-c99-ungoverned");
    assert.equal(opt.status, 0, opt.stderr);
    const optMsg = JSON.parse(opt.stdout).injectSteps[0].ephemeralMessage;
    assert.doesNotMatch(optMsg, /Bootstrap skill read target/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(ungoverned, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("C107-M5: armAntigravityBootstrapSession opportunistically prunes stale (>7d) sibling session-* dirs bounded at 64 per call without touching current or fresh dirs", async () => {
  const { utimesSync, readdirSync, symlinkSync } = await import("node:fs");
  const { armAntigravityBootstrapSession } = await import("./antigravity-bootstrap-lock.mjs");
  const root = testTemp("agy-prune-");
  try {
    const runDir = join(root, ".git", "agent-pipeline", "run");
    mkdirSync(runDir, { recursive: true });
    const now = Date.now();
    const eightDaysAgo = new Date(now - (8 * 24 * 60 * 60 * 1000));
    const twoDaysAgo = new Date(now - (2 * 24 * 60 * 60 * 1000));

    // Create 70 stale (>7d) sibling session-* directories.
    for (let i = 0; i < 70; i += 1) {
      const dir = join(runDir, `session-stale-${i}`);
      mkdirSync(dir, { recursive: true });
      const lock = join(dir, "requires-bootstrap.lock");
      writeFileSync(lock, JSON.stringify({ locked: true, version: "0.7.0" }), "utf8");
      utimesSync(lock, eightDaysAgo, eightDaysAgo);
      utimesSync(dir, eightDaysAgo, eightDaysAgo);
    }
    // Create 2 recent (<7d) sibling session-* directories, 1 non-session dir, and 1 symlink.
    for (const id of ["recent-1", "recent-2"]) {
      const dir = join(runDir, `session-${id}`);
      mkdirSync(dir, { recursive: true });
      const lock = join(dir, "requires-bootstrap.lock");
      writeFileSync(lock, JSON.stringify({ locked: true, version: "0.7.0" }), "utf8");
      utimesSync(lock, twoDaysAgo, twoDaysAgo);
    }
    const otherDir = join(runDir, "other-data");
    mkdirSync(otherDir, { recursive: true });
    const symlinkDir = join(runDir, "session-symlink");
    symlinkSync(otherDir, symlinkDir);

    const currentDir = join(runDir, "session-current-1");
    mkdirSync(currentDir, { recursive: true });
    const armed = armAntigravityBootstrapSession(currentDir, "0.7.0", { nowFn: () => now });
    assert.equal(armed.status, "armed");
    assert.equal(existsSync(join(currentDir, "requires-bootstrap.lock")), true);

    const remainingStaleAfterFirst = readdirSync(runDir).filter((n) => n.startsWith("session-stale-"));
    assert.equal(remainingStaleAfterFirst.length, 6, "first call prunes at most 64 stale sibling session-* dirs");
    assert.equal(existsSync(join(runDir, "session-recent-1")), true, "recent session-1 preserved");
    assert.equal(existsSync(join(runDir, "session-recent-2")), true, "recent session-2 preserved");
    assert.equal(existsSync(otherDir), true, "non-session dir preserved");
    assert.equal(lstatSync(symlinkDir).isSymbolicLink(), true, "symlink entry untouched");

    // Second arm drains the remaining 6 stale dirs.
    const currentDir2 = join(runDir, "session-current-2");
    mkdirSync(currentDir2, { recursive: true });
    armAntigravityBootstrapSession(currentDir2, "0.7.0", { nowFn: () => now });
    assert.equal(readdirSync(runDir).filter((n) => n.startsWith("session-stale-")).length, 0);
    assert.equal(existsSync(join(currentDir, "requires-bootstrap.lock")), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C107-W3: already-armed session with unconsumed pending barrier emits pending-bootstrap reminder instead of already-bootstrapped note", () => {
  const root = initializedRoot();
  try {
    markGoverned(root);
    const session = "agy-pending-turn2";
    const expectedSkillPath = join(resolve(dirname(HOOK), ".."), "skills", "pipeline-start", "SKILL.md");
    const runHook = () => spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ invocationNum: 1, workspacePaths: [root], conversationId: session }),
      encoding: "utf8",
    });
    const turn1 = runHook();
    assert.equal(turn1.status, 0, turn1.stderr);
    const turn2Pending = runHook();
    assert.equal(turn2Pending.status, 0, turn2Pending.stderr);
    const pendingMsg = JSON.parse(turn2Pending.stdout).injectSteps[0].ephemeralMessage;
    assert.match(pendingMsg, /bootstrap is STILL PENDING/u);
    assert.ok(pendingMsg.includes(`read_file ${expectedSkillPath}`), `expected SKILL.md path in pending reminder, got: ${pendingMsg}`);
    assert.doesNotMatch(pendingMsg, /already bootstrapped/u);
    assert.doesNotMatch(pendingMsg, /Do not re-run pipeline-start/u);

    const consume = spawnSync(process.execPath, [PRETOOL], {
      cwd: root,
      input: JSON.stringify({
        workspacePaths: [root],
        conversationId: session,
        toolCall: { name: "read_file", args: { Path: expectedSkillPath } },
      }),
      encoding: "utf8",
    });
    assert.equal(consume.status, 0, consume.stderr);
    assert.equal(JSON.parse(consume.stdout.trim()).decision, "allow", consume.stdout);

    const turn3Ready = runHook();
    assert.equal(turn3Ready.status, 0, turn3Ready.stderr);
    const readyMsg = JSON.parse(turn3Ready.stdout).injectSteps[0].ephemeralMessage;
    assert.match(readyMsg, /already bootstrapped/u);
    assert.doesNotMatch(readyMsg, /STILL PENDING/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
