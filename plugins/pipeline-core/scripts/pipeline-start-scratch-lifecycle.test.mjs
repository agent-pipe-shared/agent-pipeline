#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * The BOOTSTRAP wiring of the scratch-descriptor lifecycle — the event, not the mechanism.
 *
 * `session-cleanup-binding.test.mjs` already covers bind/release/retire as functions. That
 * suite stayed green while nothing in a live flow called any of them, which is precisely how
 * the gap survived (backlog: 2026-08-08-the-scratch-cleanup-mechanism-exists-but-no-event-
 * calls-it.md). So these cases pin the wiring instead: that a bootstrap sweeps what a
 * PREVIOUS session's descriptor claims and nothing else, and that it never mints a session id
 * it was not given. A test exercising bind-then-release inside ONE session would reproduce
 * the close-path assumption the PO rejected, and is deliberately not written here.
 *
 * Run: node --test plugins/pipeline-core/scripts/pipeline-start-scratch-lifecycle.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  HGO_REQUEST_SWEEP_SCHEMA,
  runBootstrapHgoRequestSweep,
  runBootstrapScratchLifecycle,
  runBootstrapWorktreeSweep,
  SCRATCH_LIFECYCLE_SCHEMA,
  WORKTREE_SWEEP_SCHEMA,
} from "./pipeline-start-preflight.mjs";
import { bindScratchDescriptor, resolveRunnerHostPid } from "../lib/session-cleanup-recovery.mjs";

/** A descriptor directory lives under the git common dir, so a fixture needs a real repo. */
function freshRepo() {
  const root = mkdtempSync(join(tmpdir(), "preflight-scratch-"));
  const init = spawnSync("git", ["init", "--quiet"], { cwd: root, encoding: "utf8" });
  assert.equal(init.status, 0, "fixture repository could not be initialised");
  return root;
}

// A recorded processIdentity of null keeps the liveness verdict on the injected
// isProcessAliveFn alone, instead of this machine's real boot-id for a pid it never owned.
const ANONYMOUS_OWNER = { processIdentityFn: () => null };

/** `git worktree add` needs a real commit to check out -- freshRepo() alone has none. */
function commitOne(root) {
  writeFileSync(join(root, "seed.txt"), "seed\n");
  const config1 = spawnSync("git", ["config", "user.email", "fixture@example.invalid"], { cwd: root, encoding: "utf8" });
  assert.equal(config1.status, 0);
  const config2 = spawnSync("git", ["config", "user.name", "Fixture"], { cwd: root, encoding: "utf8" });
  assert.equal(config2.status, 0);
  const add = spawnSync("git", ["add", "seed.txt"], { cwd: root, encoding: "utf8" });
  assert.equal(add.status, 0);
  const commit = spawnSync("git", ["commit", "--quiet", "-m", "seed"], { cwd: root, encoding: "utf8" });
  assert.equal(commit.status, 0, `fixture commit failed: ${commit.stderr}`);
}

test("a bootstrap retires exactly what a previous session's descriptor claims, then binds its own", () => {
  const root = freshRepo();
  const previous = bindScratchDescriptor({ rootDir: root, sessionId: "previous-session", deps: ANONYMOUS_OWNER });
  const previousDirectory = join(root, previous.scratchRelativePath);
  // A sibling under scratch/ that NO descriptor claims: the sweep runs against a tree whose
  // other contents it did not create, and must leave every one of them alone.
  const unclaimed = join(root, "scratch", "not-descriptor-bound");
  mkdirSync(unclaimed, { recursive: true });
  assert.equal(existsSync(previousDirectory), true);

  const result = runBootstrapScratchLifecycle({
    rootDir: root,
    env: { PIPELINE_SCRATCH_SESSION_ID: "current-session" },
    deps: { ...ANONYMOUS_OWNER, isProcessAliveFn: () => false },
  });

  assert.equal(result.schema, SCRATCH_LIFECYCLE_SCHEMA);
  assert.deepEqual(result.faults, []);
  assert.equal(result.sweep.retiredCount, 1);
  assert.equal(existsSync(previousDirectory), false, "the previous session's claimed directory survives the sweep");
  assert.equal(existsSync(unclaimed), true, "the sweep removed a directory no descriptor claimed");
  assert.equal(result.binding.status, "bound");
  assert.equal(existsSync(join(root, result.binding.scratchRelativePath)), true);
});

test("a live previous session is never swept out from under itself", () => {
  const root = freshRepo();
  const live = bindScratchDescriptor({ rootDir: root, sessionId: "live-session", deps: ANONYMOUS_OWNER });
  const result = runBootstrapScratchLifecycle({
    rootDir: root,
    env: {},
    deps: { ...ANONYMOUS_OWNER, isProcessAliveFn: () => true },
  });
  assert.equal(result.sweep.retiredCount, 0);
  assert.equal(result.sweep.retainedCount, 1);
  assert.equal(existsSync(join(root, live.scratchRelativePath)), true);
});

test("a bootstrap with no session identity sweeps and binds nothing, rather than minting an id", () => {
  const root = freshRepo();
  // This case exercises the "no session identity" path specifically, not the "scratch/ does
  // not exist yet" skip path pinned separately below -- so the fixture pre-creates scratch/.
  mkdirSync(join(root, "scratch"), { recursive: true });
  const result = runBootstrapScratchLifecycle({
    rootDir: root,
    env: {},
    deps: { ...ANONYMOUS_OWNER, isProcessAliveFn: () => false },
  });
  assert.equal(result.binding.status, "unbound-no-session-identity");
  assert.equal(result.sweep.retiredCount, 0);
  assert.deepEqual(result.faults, []);
});

test("a bootstrap skips the sweep entirely when scratch/ does not already exist, and creates nothing", () => {
  const root = freshRepo();
  const scratchPath = join(root, "scratch");
  assert.equal(existsSync(scratchPath), false);

  const result = runBootstrapScratchLifecycle({
    rootDir: root,
    env: { PIPELINE_SCRATCH_SESSION_ID: "current-session" },
    deps: { ...ANONYMOUS_OWNER, isProcessAliveFn: () => false },
  });

  assert.equal(result.schema, SCRATCH_LIFECYCLE_SCHEMA);
  assert.deepEqual(result.faults, []);
  assert.equal(result.sweep, null);
  assert.equal(result.binding.status, "skipped-no-scratch-directory");
  assert.equal(existsSync(scratchPath), false, "the bootstrap must not create scratch/ when it did not already exist");
  const status = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
  assert.equal(status.status, 0);
  assert.equal(status.stdout, "", "the bootstrap must not dirty the git tree when scratch/ did not already exist");
});

test("a bootstrap still sweeps and binds as before when scratch/ already exists", () => {
  const root = freshRepo();
  const previous = bindScratchDescriptor({ rootDir: root, sessionId: "previous-session", deps: ANONYMOUS_OWNER });
  const previousDirectory = join(root, previous.scratchRelativePath);
  assert.equal(existsSync(join(root, "scratch")), true);

  const result = runBootstrapScratchLifecycle({
    rootDir: root,
    env: { PIPELINE_SCRATCH_SESSION_ID: "current-session" },
    deps: { ...ANONYMOUS_OWNER, isProcessAliveFn: () => false },
  });

  assert.equal(result.schema, SCRATCH_LIFECYCLE_SCHEMA);
  assert.deepEqual(result.faults, []);
  assert.equal(result.sweep.retiredCount, 1);
  assert.equal(existsSync(previousDirectory), false, "the previous session's claimed directory survives the sweep");
  assert.equal(result.binding.status, "bound");
  assert.equal(existsSync(join(root, result.binding.scratchRelativePath)), true);
});

// D54 (backlog: 2026-10-19-session-scratch-binding-stays-unbound.md): the preflight runs in the
// session's own shell, which carries CLAUDE_CODE_SESSION_ID but no PIPELINE_SCRATCH_SESSION_ID,
// and both binders anchored to a process that is gone seconds later.

const descriptorFile = (root, sessionId) => join(root, ".git", "agent-pipeline", "scratch-descriptors", `${sessionId}.json`);

test("D54: the session's own CLAUDE_CODE_SESSION_ID binds when PIPELINE_SCRATCH_SESSION_ID is absent", () => {
  const root = freshRepo();
  mkdirSync(join(root, "scratch"), { recursive: true });
  const sessionId = "bbbbbbbb-1111-2222-3333-444444444444";
  const result = runBootstrapScratchLifecycle({
    rootDir: root,
    env: { CLAUDE_CODE_SESSION_ID: sessionId },
    deps: { ...ANONYMOUS_OWNER, pidFn: () => 4242, isProcessAliveFn: () => true },
  });
  assert.deepEqual(result.faults, []);
  assert.equal(result.binding.status, "bound");
  assert.match(result.binding.scratchRelativePath, new RegExp(`^scratch/${sessionId}-`, "u"));
});

test("D54: the sweep keeps the current session's own descriptor even when its anchor is dead, and the bind re-anchors it in place", () => {
  const root = freshRepo();
  const own = bindScratchDescriptor({ rootDir: root, sessionId: "current-session", deps: { ...ANONYMOUS_OWNER, pidFn: () => 4242 } });
  const ownDirectory = join(root, own.scratchRelativePath);
  writeFileSync(join(ownDirectory, "kept.txt"), "kept\n");
  const result = runBootstrapScratchLifecycle({
    rootDir: root,
    env: { PIPELINE_SCRATCH_SESSION_ID: "current-session" },
    deps: { ...ANONYMOUS_OWNER, pidFn: () => 4343, isProcessAliveFn: () => false },
  });
  assert.deepEqual(result.faults, []);
  assert.equal(result.sweep.retiredCount, 0, "the sweep retired the session that is running it");
  assert.equal(result.binding.status, "reanchored");
  assert.equal(result.binding.scratchRelativePath, own.scratchRelativePath);
  assert.equal(readFileSync(join(ownDirectory, "kept.txt"), "utf8"), "kept\n");
  assert.equal(JSON.parse(readFileSync(descriptorFile(root, "current-session"), "utf8")).pid, 4343);
});

test("D54: a descriptor whose directory an earlier sweep removed is replaced by a fresh bind", () => {
  const root = freshRepo();
  const own = bindScratchDescriptor({ rootDir: root, sessionId: "current-session", deps: ANONYMOUS_OWNER });
  rmSync(join(root, own.scratchRelativePath), { recursive: true, force: true });
  const result = runBootstrapScratchLifecycle({
    rootDir: root,
    env: { PIPELINE_SCRATCH_SESSION_ID: "current-session" },
    deps: { ...ANONYMOUS_OWNER, isProcessAliveFn: () => true },
  });
  assert.deepEqual(result.faults, []);
  assert.equal(result.binding.status, "bound");
  assert.ok(existsSync(join(root, result.binding.scratchRelativePath)));
});

test("D54: without an injected anchor the bootstrap records the runner host, never its own one-shot pid", () => {
  const root = freshRepo();
  mkdirSync(join(root, "scratch"), { recursive: true });
  runBootstrapScratchLifecycle({
    rootDir: root,
    env: { PIPELINE_SCRATCH_SESSION_ID: "anchor-default" },
    deps: ANONYMOUS_OWNER,
  });
  const descriptor = JSON.parse(readFileSync(descriptorFile(root, "anchor-default"), "utf8"));
  assert.notEqual(descriptor.pid, process.pid);
  assert.equal(descriptor.pid, resolveRunnerHostPid());
});

test("D54: the runner host anchor skips one-shot shells, and keeps the start pid off Linux or when /proc cannot be read", () => {
  // The fields after comm, as /proc/<pid>/stat has them: state, ppid, pgrp, session, fifteen more, starttime.
  const stat = (pid, comm, ppid) => `${pid} (${comm}) S ${ppid} ${pid} ${pid} ${"0 ".repeat(15)}777 0 0`;
  const tree = {
    300: stat(300, "bash", 200),
    200: stat(200, "claude", 100),
    100: stat(100, "Relay(100)", 1),
    410: stat(410, "sh", 400),
    400: stat(400, "bash", 1),
  };
  const readStat = (pid) => { if (!tree[pid]) throw Object.assign(new Error("absent"), { code: "ENOENT" }); return tree[pid]; };
  assert.equal(resolveRunnerHostPid({ startPid: 300, platform: "linux", readStat }), 200, "the walk stops at the first process that is not a shell");
  assert.equal(resolveRunnerHostPid({ startPid: 200, platform: "linux", readStat }), 200, "a runner host as the parent is kept");
  assert.equal(resolveRunnerHostPid({ startPid: 410, platform: "linux", readStat }), 410, "shells all the way up keep the start pid");
  assert.equal(resolveRunnerHostPid({ startPid: 999, platform: "linux", readStat }), 999, "an unreadable /proc keeps the start pid");
  // Restated 2026-11-04 (candidate 19, E2, QG-04, own hunk; intent kept: a platform with no process-table reader keeps the start pid): this case
  // used platform "win32", which now walks the Windows process table, so the keep-the-start-pid case moves to a platform with no reader.
  assert.equal(resolveRunnerHostPid({ startPid: 300, platform: "darwin", readStat }), 300, "off Linux and Windows the start pid is kept");
});

test("E2: on Windows the runner host anchor skips one-shot shells by image name, and keeps the start pid when the process table cannot be read", () => {
  const table = {
    5300: { parentPid: 5200, name: "bash.exe" },
    5200: { parentPid: 5100, name: "bash.exe" },
    5100: { parentPid: 4000, name: "claude.exe" },
    4000: { parentPid: 4, name: "explorer.exe" },
    6300: { parentPid: 6200, name: "PowerShell.exe" },
    6200: { parentPid: 6100, name: "cmd.exe" },
    6100: { parentPid: 6000, name: "conhost.exe" },
    6000: { parentPid: 5900, name: "sh.exe" },
    5900: { parentPid: 5800, name: "bash.exe" },
    5800: { parentPid: 5700, name: "bash.exe" },
    5700: { parentPid: 5600, name: "bash.exe" },
    5600: { parentPid: 5500, name: "bash.exe" },
    5500: { parentPid: 5400, name: "bash.exe" },
  };
  const readWindowsProcess = (pid) => { if (!table[pid]) throw new Error("absent"); return table[pid]; };
  assert.equal(resolveRunnerHostPid({ startPid: 5300, platform: "win32", readWindowsProcess }), 5100, "the walk passes both shells and stops at the runner host");
  assert.equal(resolveRunnerHostPid({ startPid: 5100, platform: "win32", readWindowsProcess }), 5100, "a runner host as the parent is kept");
  assert.equal(resolveRunnerHostPid({ startPid: 6300, platform: "win32", readWindowsProcess }), 6300, "shells beyond the depth bound keep the start pid");
  assert.equal(resolveRunnerHostPid({ startPid: 7777, platform: "win32", readWindowsProcess }), 7777, "an unreadable process keeps the start pid");
  assert.equal(resolveRunnerHostPid({ startPid: 5300, platform: "win32", readWindowsProcess: () => ({ parentPid: "x", name: 3 }) }), 5300, "a malformed row keeps the start pid");
  assert.equal(resolveRunnerHostPid({ startPid: 4, platform: "win32", readWindowsProcess }), 4, "the system process is never walked");
  assert.equal(resolveRunnerHostPid({ startPid: 5300, platform: "win32", readWindowsProcess: (pid) => ({ ...table[pid], name: table[pid].name.toUpperCase() }) }), 5100, "image names compare case-insensitively");
});

test("E2: the default Windows process reader asks the CIM process table once per process, parses its line, and fails closed", () => {
  const calls = [];
  const rows = { 5300: "5200 bash.exe\r\n", 5200: "5100 bash.exe\r\n", 5100: "4000 claude.exe\r\n" };
  const spawn = (executable, args, options) => {
    calls.push({ executable, args, options });
    const pid = /ProcessId=(\d+)/u.exec(args.at(-1))?.[1];
    return rows[pid] === undefined ? { status: 3, stdout: "" } : { status: 0, stdout: rows[pid] };
  };
  assert.equal(resolveRunnerHostPid({ startPid: 5300, platform: "win32", spawn }), 5100);
  assert.equal(calls.length, 3, "one process-table read per step of the walk");
  assert.equal(calls[0].executable, "powershell.exe");
  assert.deepEqual(calls[0].args.slice(0, 3), ["-NoProfile", "-NonInteractive", "-Command"]);
  assert.equal(calls[0].options.timeout, 5000, "the read is bounded");
  assert.equal(resolveRunnerHostPid({ startPid: 9999, platform: "win32", spawn }), 9999, "a process that is not in the table keeps the start pid");
  assert.equal(resolveRunnerHostPid({ startPid: 5300, platform: "win32", spawn: () => ({ status: 0, stdout: "garbage" }) }), 5300, "an unparsable line keeps the start pid");
  assert.equal(resolveRunnerHostPid({ startPid: 5300, platform: "win32", spawn: () => ({ error: new Error("ENOENT") }) }), 5300, "no PowerShell keeps the start pid");
});

test("the lifecycle is fail-open: an unusable root is a typed fault, never a throw", () => {
  const result = runBootstrapScratchLifecycle({
    rootDir: join(tmpdir(), "preflight-scratch-does-not-exist-", `${process.pid}`),
    env: {},
  });
  assert.equal(result.schema, SCRATCH_LIFECYCLE_SCHEMA);
  assert.equal(result.sweep, null);
  assert.equal(result.faults.length, 1);
  // The code travels; the message and the path deliberately do not.
  assert.match(result.faults[0], /^sweep:[A-Za-z0-9_-]+$/u);
});

// NVA-SCRATCHSWEEP-1: runBootstrapWorktreeSweep -- the bootstrap EVENT wiring for
// `.claude/worktrees/` (backlog: 2026-08-27-stale-worktree-directories-accumulate-with-no-
// sweep.md). Deliberately a separate function/schema from runBootstrapScratchLifecycle above
// so none of that function's own pinned assertions (immediately above) needed to change.
// The underlying safety predicate (never remove a git-known worktree; never remove a
// directory without a genuine worktree `.git` pointer) is unit-tested directly against
// `planOrphanWorktreeDirectories`/`retireOrphanWorktreeDirectories` in
// `lib/session-cleanup-recovery.test.mjs`; these cases pin only the bootstrap wiring itself.

test("runBootstrapWorktreeSweep retires exactly an orphaned worktree directory and reports zero faults", () => {
  const root = freshRepo();
  commitOne(root);
  const worktreePath = join(root, ".claude", "worktrees", "orphaned-one");
  const add = spawnSync("git", ["worktree", "add", "--detach", worktreePath], { cwd: root, encoding: "utf8" });
  assert.equal(add.status, 0, `fixture git worktree add failed: ${add.stderr}`);
  const pointerRaw = readFileSync(join(worktreePath, ".git"), "utf8");
  const pointerMatch = /^gitdir:\s*(.+)$/mu.exec(pointerRaw);
  assert.ok(pointerMatch, "fixture worktree must carry a gitdir pointer file");
  const adminDir = pointerMatch[1].trim();
  assert.equal(existsSync(adminDir), true);
  rmSync(adminDir, { recursive: true, force: true });
  assert.equal(existsSync(worktreePath), true, "the working directory itself must still be present");

  const result = runBootstrapWorktreeSweep({ rootDir: root });

  assert.equal(result.schema, WORKTREE_SWEEP_SCHEMA);
  assert.deepEqual(result.faults, []);
  assert.equal(result.sweep.retiredCount, 1);
  assert.equal(existsSync(worktreePath), false, "the orphaned worktree directory must be removed by the sweep");
});

test("runBootstrapWorktreeSweep never removes a worktree directory git still knows about", () => {
  const root = freshRepo();
  commitOne(root);
  const worktreePath = join(root, ".claude", "worktrees", "live-one");
  const add = spawnSync("git", ["worktree", "add", "--detach", worktreePath], { cwd: root, encoding: "utf8" });
  assert.equal(add.status, 0, `fixture git worktree add failed: ${add.stderr}`);

  const result = runBootstrapWorktreeSweep({ rootDir: root });

  assert.equal(result.schema, WORKTREE_SWEEP_SCHEMA);
  assert.deepEqual(result.faults, []);
  assert.equal(result.sweep.retiredCount, 0);
  assert.equal(existsSync(worktreePath), true, "a git-known worktree must survive the sweep");
});

test("runBootstrapWorktreeSweep is fail-open: an unusable root is a typed fault, never a throw -- proving a sweep failure cannot block bootstrap", () => {
  const result = runBootstrapWorktreeSweep({
    rootDir: join(tmpdir(), "preflight-worktree-sweep-does-not-exist-", `${process.pid}`),
  });
  assert.equal(result.schema, WORKTREE_SWEEP_SCHEMA);
  assert.equal(result.sweep, null);
  assert.equal(result.faults.length, 1);
  assert.match(result.faults[0], /^sweep:[A-Za-z0-9_-]+$/u);
});

test("runBootstrapWorktreeSweep does nothing and creates nothing when .claude/worktrees does not exist", () => {
  const root = freshRepo();
  const result = runBootstrapWorktreeSweep({ rootDir: root });
  assert.equal(result.schema, WORKTREE_SWEEP_SCHEMA);
  assert.deepEqual(result.faults, []);
  assert.equal(result.sweep.retiredCount, 0);
  assert.equal(existsSync(join(root, ".claude", "worktrees")), false);
});

// NVA-B-WTLIVE-2 (PO decision): runBootstrapWorktreeSweep also wires retireRegisteredWorktrees
// with restrictToPipelineOwnedPaths: true -- the redo of bb8347e4 (reverted d818dcf1 after a T1
// Critic FAIL) now scoped to Pipeline-owned paths only. The mechanism's own admission predicate
// (the five AC-2 conditions plus the sixth, opt-in path restriction) is unit-tested directly
// against evaluateWorktreeCandidate/planRegisteredWorktreeRetirement/retireRegisteredWorktrees in
// lib/session-cleanup-recovery.test.mjs; these two cases pin only the bootstrap wiring itself,
// mirroring the orphan-directory wiring cases immediately above. Liveness-backdating helper
// mirrored from lib/session-cleanup-recovery.test.mjs's own worktreeReflogPath/
// backdateWorktreeLiveness rather than imported cross-file, matching that file's own disclosed
// reasoning (avoiding a fixture-shape coupling between two independently-maintained test files).

function worktreeReflogPath(wt) {
  const result = spawnSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-path", "logs/HEAD"],
    { cwd: wt, encoding: "utf8", shell: false },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function backdateWorktreeLiveness(wt, ageMs) {
  const old = new Date(Date.now() - ageMs);
  utimesSync(worktreeReflogPath(wt), old, old);
}

test("runBootstrapWorktreeSweep also retires a REGISTERED worktree under a Pipeline-owned prefix once it is stale (NVA-B-WTLIVE-2 wiring)", () => {
  const root = freshRepo();
  commitOne(root);
  const tip = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
  const worktreePath = join(root, ".claude", "worktrees", "stale-registered");
  const add = spawnSync("git", ["worktree", "add", "--detach", worktreePath, tip], { cwd: root, encoding: "utf8" });
  assert.equal(add.status, 0, `fixture git worktree add failed: ${add.stderr}`);
  backdateWorktreeLiveness(worktreePath, 7 * 60 * 60 * 1000);

  const result = runBootstrapWorktreeSweep({ rootDir: root });

  assert.equal(result.schema, WORKTREE_SWEEP_SCHEMA);
  assert.deepEqual(result.faults, []);
  assert.equal(result.registeredWorktreeSweep.retiredCount, 1);
  assert.equal(existsSync(worktreePath), false, "a stale registered worktree under a Pipeline-owned prefix must be retired by the wired sweep");
});

test("F1 regression (wired sweep): a stale registered worktree OUTSIDE any Pipeline-owned prefix is never retired by the unattended sweep", () => {
  const root = freshRepo();
  commitOne(root);
  const tip = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
  const worktreePath = join(root, "elsewhere", "stale-outside");
  const add = spawnSync("git", ["worktree", "add", "--detach", worktreePath, tip], { cwd: root, encoding: "utf8" });
  assert.equal(add.status, 0, `fixture git worktree add failed: ${add.stderr}`);
  backdateWorktreeLiveness(worktreePath, 7 * 60 * 60 * 1000);

  const result = runBootstrapWorktreeSweep({ rootDir: root });

  assert.equal(result.schema, WORKTREE_SWEEP_SCHEMA);
  assert.deepEqual(result.faults, []);
  assert.equal(result.registeredWorktreeSweep.retiredCount, 0);
  assert.equal(existsSync(worktreePath), true, "a stale registered worktree outside every Pipeline-owned prefix must survive the unattended sweep -- this is the exact bb8347e4/F1 gap");
});

// NVA-B-WTLIVE-3 (T1 Critic finding, minor): the spec's acceptance criterion 3 ("wired... with a
// test that a just-created worktree is declined") had no test driving an actual just-created
// worktree through the WIRED runBootstrapWorktreeSweep path -- only through the unwired mechanism
// (planRegisteredWorktreeRetirement, lib/session-cleanup-recovery.test.mjs) or through backdated
// reflog wiring cases (the two tests directly above, both already-stale fixtures). This closes
// that gap end to end: a real, freshly `git worktree add`-created registered worktree, still
// brand new (no backdating -- its own reflog is as fresh as it gets), run through the ACTUAL wired
// event, is declined immediately after creation, before any commit.

test("runBootstrapWorktreeSweep declines a just-created registered worktree immediately after creation, before any commit (wiring-level, mirrors the mechanism-level fresh-worktree tests)", () => {
  const root = freshRepo();
  commitOne(root);
  const tip = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
  const worktreePath = join(root, ".claude", "worktrees", "just-created");
  const add = spawnSync("git", ["worktree", "add", "--detach", worktreePath, tip], { cwd: root, encoding: "utf8" });
  assert.equal(add.status, 0, `fixture git worktree add failed: ${add.stderr}`);
  // Deliberately NO backdateWorktreeLiveness call: this worktree's own gitdir reflog is as fresh
  // as `git worktree add` itself just left it, exactly the danger window the fifth AC-2 condition
  // (NVA-B-WTLIVE-1) exists to catch -- proven at the mechanism level already; this test proves the
  // WIRED bootstrap event reaches that same protection, not a second, differently-designed one.

  const result = runBootstrapWorktreeSweep({ rootDir: root });

  assert.equal(result.schema, WORKTREE_SWEEP_SCHEMA);
  assert.deepEqual(result.faults, []);
  assert.equal(result.registeredWorktreeSweep.retiredCount, 0);
  assert.equal(existsSync(worktreePath), true, "a just-created registered worktree must survive the wired bootstrap sweep, before any commit");
});

test("C115: runBootstrapHgoRequestSweep skips below threshold, sweeps when at/above threshold, and stays fail-open", () => {
  const root = freshRepo();
  commitOne(root);
  assert.equal(runBootstrapHgoRequestSweep({ rootDir: root, threshold: 2 }), null, "absent requests dir skips");
  const reqDir = join(root, ".git", "agent-pipeline", "human-guard-overrides", "requests");
  mkdirSync(reqDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(reqDir, `${"a".repeat(64)}.json`), "{}\n", { mode: 0o600 });
  assert.equal(runBootstrapHgoRequestSweep({ rootDir: root, threshold: 2 }), null, "below threshold skips without invoking sweep");

  writeFileSync(join(reqDir, `${"b".repeat(64)}.json`), "{}\n", { mode: 0o600 });
  let called = 0;
  const swept = runBootstrapHgoRequestSweep({
    rootDir: root,
    threshold: 2,
    deps: {
      sweepAllFn: () => {
        called += 1;
        return { status: "swept", runs: 1, removed: 2, retained: 0, remainingEligible: 0 };
      },
    },
  });
  assert.equal(called, 1);
  assert.equal(swept?.schema, HGO_REQUEST_SWEEP_SCHEMA);
  assert.equal(swept?.status, "swept");
  assert.equal(swept?.removed, 2);
  assert.deepEqual(swept?.faults, []);

  const faulted = runBootstrapHgoRequestSweep({
    rootDir: root,
    threshold: 2,
    deps: {
      sweepAllFn: () => {
        const err = new Error("simulated lock");
        err.code = "HGO-SWEEP-HELD";
        throw err;
      },
    },
  });
  assert.equal(faulted?.schema, HGO_REQUEST_SWEEP_SCHEMA);
  assert.equal(faulted?.status, "unavailable");
  assert.deepEqual(faulted?.faults, ["HGO-SWEEP-HELD"]);
});
