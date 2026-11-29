// SPDX-License-Identifier: SUL-1.0
// Pure-function cases of the Full Verify wrapper: the --resume run choice, the resumed count and the summary line (AC-140).
import assert from "node:assert/strict";
import test from "node:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERIFY_HOME_KEEP_DAYS, countResumed, detectCheckoutMutation, isAutoRemovableClonePath, leakedFixtureNames, newestRunId, snapshotCheckoutIntegrity, summarize } from "./full-verify.mjs";
import { AGY_WORKTREE_KEEP_HOURS, PTP_HOME_KEEP_HOURS, isLeftoverName, planLeftovers, sweepLeftovers } from "./clean-test-leftovers.mjs";
import { activeRunsIn, applyPlan, isInsideScratch, planScratch, sweepRepoScratch } from "./clean-repo-scratch.mjs";
import { keepTestHomes, removeTestTree, sweepOldChildren } from "../plugins/pipeline-core/lib/test-home-cleanup.mjs";

test("newestRunId picks the most recently modified safe run directory name", () => {
  assert.equal(newestRunId([{ name: "verify-a", mtimeMs: 1 }, { name: "verify-b", mtimeMs: 3 }, { name: "verify-c", mtimeMs: 2 }]), "verify-b");
  assert.equal(newestRunId([{ name: "../escape", mtimeMs: 9 }, { name: "verify-a", mtimeMs: 1 }]), "verify-a");
  assert.equal(newestRunId([]), null);
  assert.equal(newestRunId(undefined), null);
});

test("countResumed counts only resumed progress lines", () => {
  const line = (state) => JSON.stringify({ schema: "pipeline.verify-progress.v1", state, suite: "s" });
  assert.equal(countResumed([line("started"), line("resumed"), "not json", line("resumed"), line("completed")].join("\n")), 2);
  assert.equal(countResumed(""), 0);
});

// ---- C30-5 (PO 2026-11-15): tests and Verify clean up after themselves; the home folder keeps nothing a run created ----

const HOUR = 3600000;
function fakeHome(t) {
  const home = mkdtempSync(join(tmpdir(), "c30-5-"));
  t.after(() => removeTestTree(home));
  return home;
}
const agedBy = (path, hours) => { const when = new Date(Date.now() - hours * HOUR); utimesSync(path, when, when); };

test("C30-5: removeTestTree removes a tree a fixture made unreadable, never follows a link out, and reports a missing path as gone", (t) => {
  const home = fakeHome(t);
  const tree = join(home, "tree"), outside = join(home, "outside");
  mkdirSync(join(tree, "locked", "inner"), { recursive: true });
  writeFileSync(join(tree, "locked", "inner", "file.txt"), "x");
  mkdirSync(outside); writeFileSync(join(outside, "keep.txt"), "keep");
  symlinkSync(outside, join(tree, "link-out"));
  chmodSync(join(tree, "locked"), 0o000);
  assert.equal(removeTestTree(tree), true);
  assert.equal(existsSync(tree), false);
  assert.equal(existsSync(join(outside, "keep.txt")), true, "the link target is untouched");
  assert.equal(removeTestTree(join(home, "never-existed")), true);
  assert.equal(removeTestTree(""), false);
});

test("C30-5: sweepOldChildren removes only children older than the guard", (t) => {
  const home = fakeHome(t);
  for (const name of ["old-one", "old-two", "young"]) mkdirSync(join(home, name));
  agedBy(join(home, "old-one"), 30); agedBy(join(home, "old-two"), 13);
  const result = sweepOldChildren(home, { minAgeHours: 12 });
  assert.deepEqual(result.removed.sort(), ["old-one", "old-two"]);
  assert.deepEqual(result.kept, ["young"]);
  assert.equal(existsSync(join(home, "young")), true);
});

test("C30-5: the cleaner plans and removes only allowlisted names older than the guard, and leaves live state and every other name alone", (t) => {
  const home = fakeHome(t);
  const leftovers = [".pipeline-signing-method-AbCd12", ".pipeline-existing-public-anchor-Zz9Yy8", "design-route-route-9SUHKj", "pipeline-test-tmp", "fv19g"];
  const live = [".fv", "fvc", ".ptp", ".apsp", ".agent-pipeline", ".claude", ".ssh", "src", "agent-pipeline-local-marketplace", "agent-pipeline-po", "notes.txt"];
  for (const name of [...leftovers, ...live, ".pipeline-signing-method-Young1"]) mkdirSync(join(home, name));
  for (const name of leftovers) agedBy(join(home, name), 40);
  for (const name of live) agedBy(join(home, name), 4000);
  const plan = planLeftovers({ home, minAgeHours: 12 });
  assert.deepEqual(plan.planned.map((item) => item.name).sort(), [...leftovers].sort());
  assert.ok(plan.skipped.some((item) => item.name === ".pipeline-signing-method-Young1" && /younger/u.test(item.reason)), "a young entry may belong to a running suite");
  const dry = sweepLeftovers({ home, apply: false });
  assert.deepEqual([dry.planned, dry.removed], [leftovers.length, 0]);
  const done = sweepLeftovers({ home });
  assert.deepEqual([done.planned, done.removed], [leftovers.length, leftovers.length]);
  for (const name of leftovers) assert.equal(existsSync(join(home, name)), false, name);
  for (const name of [...live, ".pipeline-signing-method-Young1"]) assert.equal(existsSync(join(home, name)), true, `${name} stays`);
  assert.equal(sweepLeftovers({ home }).planned, 0, "a second sweep finds nothing");
});

test("C30-5: finished Full Verify homes and clones are planned only when asked, only their children, and only past the day count", (t) => {
  const home = fakeHome(t);
  for (const path of [".fv/fv29e", ".fv/fv28a", "fvc/c29e", "fvc/c28a"]) mkdirSync(join(home, path), { recursive: true });
  for (const path of [".fv/fv28a", "fvc/c28a"]) agedBy(join(home, path), 24 * 20);
  assert.deepEqual(planLeftovers({ home }).planned, [], "without the flag .fv and fvc are never touched");
  const plan = planLeftovers({ home, verifyHomeDays: 14 });
  assert.deepEqual(plan.planned.map((item) => item.name).sort(), [".fv/fv28a", "fvc/c28a"]);
  assert.equal(sweepLeftovers({ home, verifyHomeDays: 14 }).removed, 2);
  assert.equal(existsSync(join(home, ".fv", "fv29e")), true, "the recent run stays");
  assert.equal(existsSync(join(home, ".fv")), true, "the folder itself stays");
});

test("C30-5: the end-of-run sweep removes the kept home and clone of an earlier red run after the keep days, never a recent one", (t) => {
  assert.equal(VERIFY_HOME_KEEP_DAYS, 3);
  const home = fakeHome(t);
  for (const path of [".fv/fv-old-red", ".fv/fv-recent-red", "fvc/c-old", "fvc/c-recent"]) mkdirSync(join(home, path), { recursive: true });
  for (const path of [".fv/fv-old-red", "fvc/c-old"]) agedBy(join(home, path), 24 * (VERIFY_HOME_KEEP_DAYS + 1));
  for (const path of [".fv/fv-recent-red", "fvc/c-recent"]) agedBy(join(home, path), 24);
  const swept = sweepLeftovers({ home, minAgeHours: 12, apply: true, verifyHomeDays: VERIFY_HOME_KEEP_DAYS });
  assert.equal(swept.removed, 2);
  assert.equal(existsSync(join(home, ".fv", "fv-old-red")), false);
  assert.equal(existsSync(join(home, "fvc", "c-old")), false);
  assert.equal(existsSync(join(home, ".fv", "fv-recent-red")), true, "a recent red home stays for the reruns");
  assert.equal(existsSync(join(home, "fvc", "c-recent")), true);
});

test("C30-5: a new fixture-shaped folder the cleaner does not know is a leak; known names, ordinary new names and old names are not", () => {
  const before = ["src", ".claude", "notes.txt"];
  const after = [...before, ".pipeline-newsuite-Ab12Cd", ".pipeline-signing-method-AbCd12", ".bash_history", "Downloads", ".cache-k79-scan-X37qSd", "plain-name-xyz"];
  assert.deepEqual(leakedFixtureNames({ before, after, isKnownLeftover: isLeftoverName }), [".pipeline-newsuite-Ab12Cd"]);
  assert.deepEqual(leakedFixtureNames({ before: after, after, isKnownLeftover: isLeftoverName }), [], "nothing new, nothing leaked");
});

test("C30-5: the keep switch is PIPELINE_KEEP_TEST_HOMES=1 and nothing else", () => {
  assert.equal(keepTestHomes({ PIPELINE_KEEP_TEST_HOMES: "1" }), true);
  for (const value of [undefined, "", "0", "true", "yes"]) assert.equal(keepTestHomes({ PIPELINE_KEEP_TEST_HOMES: value }), false, String(value));
});

// ---- C30-5 extension: the repository scratch cleaner (scripts/clean-repo-scratch.mjs), on a throwaway root ----

const DAY = 86400000;
function fakeRoot(t) {
  const root = mkdtempSync(join(tmpdir(), "c30-scratch-"));
  t.after(() => removeTestTree(root));
  return root;
}
function scratchDir(root, relative, ageDays = 5) {
  const path = join(root, "scratch", relative);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "data.bin"), "x".repeat(100));
  const when = new Date(Date.now() - ageDays * DAY);
  utimesSync(path, when, when);
  return path;
}

test("C30-5 scratch: old clones and work folders are planned, young ones and the kept names stay", (t) => {
  const root = fakeRoot(t);
  for (const name of ["k1", "k2", "pw-old-0"]) scratchDir(root, `clones/${name}`, 20);
  scratchDir(root, "clones/pw-new-0", 0.2);
  scratchDir(root, "clones/fixtures", 90);
  scratchDir(root, "clones/scratch", 90);
  scratchDir(root, "agent-out/c18", 30);
  scratchDir(root, "agent-out/c29", 30);
  scratchDir(root, "agent-out/c30", 0.1);
  scratchDir(root, "agent-out/w24reh", 0.1);
  scratchDir(root, "agent-out/w24reh/reh29e", 4);
  scratchDir(root, "agent-out/w24reh/reh30", 0.1);
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned.map((item) => item.name).sort(), ["agent-out/c18", "agent-out/w24reh/reh29e", "clones/k1", "clones/k2", "clones/pw-old-0"]);
  const keptNames = kept.map((item) => item.name);
  for (const name of ["clones/pw-new-0", "clones/fixtures", "clones/scratch", "agent-out/c29", "agent-out/c30", "agent-out/w24reh", "agent-out/w24reh/reh30"]) assert.ok(keptNames.includes(name), name);
  assert.ok(planned.every((item) => item.bytes === 100 && item.files === 1));
});

test("C30-5 scratch: files and every other top-level entry of scratch are never considered", (t) => {
  const root = fakeRoot(t);
  scratchDir(root, "clones/k1", 20);
  mkdirSync(join(root, "scratch", "agent-out"), { recursive: true });
  writeFileSync(join(root, "scratch", "agent-out", "mkclone.mjs"), "x");
  writeFileSync(join(root, "scratch", "note.txt"), "x");
  scratchDir(root, "test-tmp-verify2", 20);
  scratchDir(root, "8249e5be-session-folder", 20);
  assert.deepEqual(planScratch({ root, keepDays: 1 }).planned.map((item) => item.name), ["clones/k1"]);
});

test("C30-5 scratch: a symbolic link is skipped, never followed, and the link target stays", (t) => {
  const root = fakeRoot(t);
  const outside = fakeRoot(t);
  writeFileSync(join(outside, "keep.txt"), "keep");
  mkdirSync(join(root, "scratch", "clones"), { recursive: true });
  symlinkSync(outside, join(root, "scratch", "clones", "linked"));
  const { planned, kept } = planScratch({ root, keepDays: 0 });
  assert.deepEqual(planned, []);
  assert.deepEqual(kept.map((item) => [item.name, item.reason]), [["clones/linked", "symbolic link"]]);
  assert.equal(isInsideScratch(root, join(root, "scratch", "clones", "linked")), false);
  assert.equal(existsSync(join(outside, "keep.txt")), true);
});

test("C30-5 scratch: apply removes exactly the plan, makes unreadable trees removable, and a second plan is empty", (t) => {
  const root = fakeRoot(t);
  const old = scratchDir(root, "clones/k9", 20);
  const keep = scratchDir(root, "clones/pw-new-0", 0.1);
  mkdirSync(join(old, "locked"));
  writeFileSync(join(old, "locked", "f"), "x");
  chmodSync(join(old, "locked"), 0o000);
  const aged = new Date(Date.now() - 20 * DAY);
  utimesSync(old, aged, aged); // writing inside the folder refreshed its own time
  const { planned } = planScratch({ root, keepDays: 1 });
  assert.equal(applyPlan(planned), 1);
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(keep), true);
  assert.deepEqual(planScratch({ root, keepDays: 1 }).planned, []);
});

test("C30-5 scratch: a missing scratch folder plans nothing, and an active run is recognised from the command lines", (t) => {
  assert.deepEqual(planScratch({ root: fakeRoot(t) }), { planned: [], kept: [] });
  assert.deepEqual(activeRunsIn(["node scripts/full-verify.mjs /x fv30", "bash"]), ["full-verify.mjs"]);
  assert.deepEqual(activeRunsIn(["node /x/scripts/run-parallel.mjs 4 label"]), ["run-parallel.mjs"]);
  assert.deepEqual(activeRunsIn(["node harness/scripts/verify.mjs --no-reuse"]), ["harness/scripts/verify.mjs"]);
  assert.deepEqual(activeRunsIn(["node scripts/clean-repo-scratch.mjs apply", "claude"]), []);
});

// ---- C69-I9: a clone whose object store a kept clone borrows (git clone --shared alternates) is never planned ----

function gitIn(cwd, args) { return execFileSync("git", args, { cwd, stdio: "pipe" }); }
function makeRepoClone(root, relative, { from, ageDays }) {
  const path = join(root, "scratch", relative);
  mkdirSync(join(root, "scratch", relative, ".."), { recursive: true });
  if (from === undefined) {
    mkdirSync(path);
    gitIn(path, ["init", "-q", "-b", "main"]);
    writeFileSync(join(path, "f.txt"), "x");
    gitIn(path, ["add", "f.txt"]);
    gitIn(path, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "init"]);
  } else gitIn(root, ["clone", "-q", "--shared", from, path]);
  const when = new Date(Date.now() - ageDays * DAY);
  utimesSync(path, when, when);
  return path;
}

test("C69-I9 scratch: an old clone whose object store a younger clone borrows is kept with the borrowed reason", (t) => {
  const root = fakeRoot(t);
  const old = makeRepoClone(root, "agent-out/w24reh/b-old", { ageDays: 5 });
  makeRepoClone(root, "agent-out/a-young", { from: old, ageDays: 0.1 });
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned, []);
  assert.deepEqual(kept.map((item) => [item.name, item.reason]).sort(), [
    ["agent-out/a-young", "younger than 1 d"],
    ["agent-out/w24reh", "kept by name"],
    ["agent-out/w24reh/b-old", "object store borrowed by agent-out/a-young"],
  ].sort());
});

test("C69-I9 scratch: a chain old C <- old B <- young A keeps both B and C", (t) => {
  const root = fakeRoot(t);
  const c = makeRepoClone(root, "clones/c-old", { ageDays: 9 });
  const b = makeRepoClone(root, "clones/b-old", { from: c, ageDays: 8 });
  makeRepoClone(root, "clones/a-young", { from: b, ageDays: 0.1 });
  makeRepoClone(root, "clones/z-old", { ageDays: 7 });
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned.map((item) => item.name), ["clones/z-old"]);
  const reasons = Object.fromEntries(kept.map((item) => [item.name, item.reason]));
  assert.equal(reasons["clones/b-old"], "object store borrowed by clones/a-young");
  assert.equal(reasons["clones/c-old"], "object store borrowed by clones/b-old");
});

test("C69-I9 scratch: an old clone borrowed only by another planned clone is still removed", (t) => {
  const root = fakeRoot(t);
  const b = makeRepoClone(root, "clones/b-old", { ageDays: 8 });
  makeRepoClone(root, "clones/a-old", { from: b, ageDays: 7 });
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned.map((item) => item.name).sort(), ["clones/a-old", "clones/b-old"]);
  assert.deepEqual(kept, []);
});

test("C69-I9 scratch: a relative alternates line is resolved against the objects directory; borrowed paths outside the planned entries and unreadable files change nothing", (t) => {
  const root = fakeRoot(t);
  const old = scratchDir(root, "clones/b-old", 5);
  const young = scratchDir(root, "clones/a-young", 0.1);
  const info = join(young, ".git", "objects", "info");
  mkdirSync(info, { recursive: true });
  writeFileSync(join(info, "alternates"), `# comment\n\n../../../b-old/.git/objects\n${join(root, "elsewhere", "objects")}\n`);
  const lone = scratchDir(root, "clones/lone-old", 5);
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned.map((item) => item.path), [lone]);
  assert.equal(kept.find((item) => item.name === "clones/b-old").reason, "object store borrowed by clones/a-young");
  assert.equal(existsSync(old), true);
});

// ---- C70-Y2: a kept directory whose `.git` is a file (linked worktree, separate git dir) and quoted alternates lines ----

test("C70-Y2 scratch: a kept linked worktree whose common dir borrows from an old clone keeps that clone", (t) => {
  const root = fakeRoot(t);
  const doomed = makeRepoClone(root, "clones/d-old", { ageDays: 6 });
  const common = makeRepoClone(root, "other/m", { from: doomed, ageDays: 6 });
  const worktree = join(root, "scratch", "clones", "w-young");
  gitIn(common, ["worktree", "add", "-q", "--detach", worktree]);
  const when = new Date(Date.now() - 0.1 * DAY);
  utimesSync(worktree, when, when);
  const lone = makeRepoClone(root, "clones/lone-old", { ageDays: 6 });
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned.map((item) => item.path), [lone]);
  assert.equal(kept.find((item) => item.name === "clones/d-old").reason, "object store borrowed by clones/w-young");
});

test("C70-Y2 scratch: a kept linked worktree keeps the old clone that holds its common dir", (t) => {
  const root = fakeRoot(t);
  const common = makeRepoClone(root, "clones/m-old", { ageDays: 6 });
  const worktree = join(root, "scratch", "clones", "w-young");
  gitIn(common, ["worktree", "add", "-q", "--detach", worktree]);
  const when = new Date(Date.now() - 0.1 * DAY);
  utimesSync(worktree, when, when);
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned, []);
  assert.equal(kept.find((item) => item.name === "clones/m-old").reason, "object store borrowed by clones/w-young");
});

test("C70-Y2 scratch: a kept directory with a separate git dir (.git file, no commondir) follows that git dir's alternates", (t) => {
  const root = fakeRoot(t);
  const doomed = makeRepoClone(root, "clones/d-old", { ageDays: 6 });
  const young = join(root, "scratch", "clones", "s-young");
  mkdirSync(join(root, "scratch", "other"), { recursive: true });
  gitIn(root, ["clone", "-q", "--shared", "--separate-git-dir", join(root, "scratch", "other", "sep.git"), doomed, young]);
  const when = new Date(Date.now() - 0.1 * DAY);
  utimesSync(young, when, when);
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned, []);
  assert.equal(kept.find((item) => item.name === "clones/d-old").reason, "object store borrowed by clones/s-young");
});

test("C70-Y2 scratch: a quoted alternates line (C-style escapes, octal bytes) is decoded as git does", (t) => {
  const root = fakeRoot(t);
  const old = makeRepoClone(root, "clones/b-äö old", { ageDays: 6 });
  const young = scratchDir(root, "clones/a-young", 0.1);
  const info = join(young, ".git", "objects", "info");
  mkdirSync(info, { recursive: true });
  const quoted = `${join(old, ".git", "objects")}`.replace(/[äö]/gu, (ch) => [...Buffer.from(ch)].map((byte) => `\\${byte.toString(8)}`).join(""));
  assert.match(quoted, /\\303\\244/u);
  writeFileSync(join(info, "alternates"), `"${quoted}"\n`);
  const lone = makeRepoClone(root, "clones/lone-old", { ageDays: 6 });
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned.map((item) => item.path), [lone]);
  assert.equal(kept.find((item) => item.name === "clones/b-äö old").reason, "object store borrowed by clones/a-young");
});

test("C70-Y2 scratch: a planned directory with an unreadable or malformed .git file is kept and reported; a kept .git file that points nowhere changes nothing", (t) => {
  const root = fakeRoot(t);
  const bad = scratchDir(root, "clones/bad-old", 6);
  writeFileSync(join(bad, ".git"), "nonsense\n");
  utimesSync(bad, new Date(Date.now() - 6 * DAY), new Date(Date.now() - 6 * DAY)); // writing the file refreshed the directory's mtime
  const lone = scratchDir(root, "clones/lone-old", 6);
  const young = scratchDir(root, "clones/a-young", 0.1);
  writeFileSync(join(young, ".git"), "gitdir: ../../nowhere/.git\n");
  const { planned, kept } = planScratch({ root, keepDays: 1 });
  assert.deepEqual(planned.map((item) => item.path), [lone]);
  assert.equal(kept.find((item) => item.name === "clones/bad-old").reason, "unreadable or malformed .git file");
});

test("summarize states the resumed count only when resuming, and keeps the old lines otherwise", () => {
  const record = { steps: [{ name: "a", exitCode: 0 }, { name: "b", exitCode: 1 }] };
  const plain = summarize({ exitCode: 1, seconds: 5, outputPath: "o.txt", record });
  assert.equal(plain.some((entry) => /resumed/u.test(entry)), false);
  assert.deepEqual(plain.slice(0, 2), ["verify exit 1 after 5 s; output in o.txt", "steps 2, red 1"]);
  const resumed = summarize({ exitCode: 1, seconds: 5, outputPath: "o.txt", record, resumed: 3 });
  assert.match(resumed[1], /resumed over 3 suite/u);
});

test("tripwire detects tracked file, git config, and watched control directory mutations in the checkout", (t) => {
  const repo = fakeRoot(t);
  execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"]);
  execFileSync("git", ["-C", repo, "config", "user.name", "Tripwire"]);
  execFileSync("git", ["-C", repo, "config", "user.email", "tripwire@example.test"]);
  writeFileSync(join(repo, "tracked.txt"), "v1\n");
  execFileSync("git", ["-C", repo, "add", "tracked.txt"]);
  execFileSync("git", ["-C", repo, "commit", "-q", "-m", "init"]);
  const watched = join(repo, ".git", "fixture-onboarding");
  const before = snapshotCheckoutIntegrity(repo, { extraDirs: [watched] });
  assert.deepEqual(detectCheckoutMutation(before, snapshotCheckoutIntegrity(repo, { extraDirs: [watched] })), []);

  writeFileSync(join(repo, "tracked.txt"), "mutated\n");
  execFileSync("git", ["-C", repo, "config", "fixture.activation", "declined"]);
  mkdirSync(join(watched, "scopes", "s1"), { recursive: true });
  writeFileSync(join(watched, "scopes", "s1", "checkpoint.json"), "{}\n");
  const after = snapshotCheckoutIntegrity(repo, { extraDirs: [watched] });
  assert.deepEqual(detectCheckoutMutation(before, after), [
    "tracked files changed",
    "git config changed",
    "watched control directories changed",
  ]);
});

// ---- C62: 24h TTL cleanup for Antigravity worktrees, repo scratch clones, and auto-removable green verify clones ----

test("C62: agyWorktreeHours plans and sweeps only stale Antigravity worktree conversation folders, skipping active conversations, young children, symlinks, and brain/config", (t) => {
  assert.equal(AGY_WORKTREE_KEEP_HOURS, 24);
  const home = fakeHome(t);
  const agy = join(home, ".gemini", "antigravity-cli");
  const wtRoot = join(agy, "worktrees");
  const stale = join(wtRoot, "conv-stale");
  const young = join(wtRoot, "conv-young");
  const oldParentYoungChild = join(wtRoot, "conv-mixed");
  const active = join(wtRoot, "conv-active");
  const brain = join(agy, "brain", "conv-stale");
  const outside = join(home, "outside-target");
  for (const dir of [join(stale, "subagent-1"), join(young, "subagent-1"), join(oldParentYoungChild, "subagent-recent"), join(active, "subagent-1"), brain, outside]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(outside, "keep.txt"), "keep\n");
  symlinkSync(outside, join(wtRoot, "conv-link"));
  agedBy(join(stale, "subagent-1"), 36);
  agedBy(stale, 36);
  agedBy(join(active, "subagent-1"), 48);
  agedBy(active, 48);
  agedBy(oldParentYoungChild, 48);
  agedBy(join(oldParentYoungChild, "subagent-recent"), 2);
  agedBy(brain, 72);

  assert.deepEqual(planLeftovers({ home }).planned, [], "without agyWorktreeHours worktrees are untouched");
  const plan = planLeftovers({ home, agyWorktreeHours: 24, keepConversationIds: ["conv-active"] });
  assert.deepEqual(plan.planned.map((item) => item.name), [".gemini/antigravity-cli/worktrees/conv-stale"]);
  assert.ok(plan.skipped.some((item) => item.name.endsWith("/conv-active") && item.reason === "active conversation"));
  assert.ok(plan.skipped.some((item) => item.name.endsWith("/conv-mixed") && /younger/u.test(item.reason)));
  assert.ok(plan.skipped.some((item) => item.name.endsWith("/conv-link") && item.reason === "symbolic link"));

  const swept = sweepLeftovers({ home, agyWorktreeHours: 24, keepConversationIds: ["conv-active"] });
  assert.equal(swept.removed, 1);
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(young), true);
  assert.equal(existsSync(oldParentYoungChild), true);
  assert.equal(existsSync(active), true);
  assert.equal(existsSync(brain), true, "brain/ is never touched");
  assert.equal(existsSync(join(outside, "keep.txt")), true, "symlink target is untouched");
});

test("C66: ptpHours plans and sweeps only stale run-parallel worker folders, skipping the own run, young children and symlinks", (t) => {
  assert.equal(PTP_HOME_KEEP_HOURS, 24);
  const home = fakeHome(t);
  const ptp = join(home, ".ptp");
  const stale = join(ptp, "aaaaaaaa");
  const mixed = join(ptp, "bbbbbbbb");
  const own = join(ptp, "cccccccc");
  const outside = join(home, "outside-target");
  for (const dir of [join(stale, "h0"), join(stale, "t0"), join(mixed, "h0"), join(mixed, "h1"), join(own, "h0"), outside]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(outside, "keep.txt"), "keep\n");
  symlinkSync(outside, join(ptp, "dddddddd"));
  for (const dir of [join(stale, "h0"), join(stale, "t0"), stale]) agedBy(dir, 36);
  agedBy(join(mixed, "h0"), 48);
  agedBy(join(mixed, "h1"), 2);
  agedBy(mixed, 48);
  agedBy(join(own, "h0"), 72);
  agedBy(own, 72);

  assert.deepEqual(planLeftovers({ home }).planned, [], "without ptpHours .ptp is untouched");
  const plan = planLeftovers({ home, ptpHours: 24, keepPtpNames: ["cccccccc"] });
  assert.deepEqual(plan.planned.map((item) => item.name), [".ptp/aaaaaaaa"]);
  assert.ok(plan.skipped.some((item) => item.name === ".ptp/cccccccc" && item.reason === "own run"));
  assert.ok(plan.skipped.some((item) => item.name === ".ptp/bbbbbbbb" && /younger/u.test(item.reason)));
  assert.ok(plan.skipped.some((item) => item.name === ".ptp/dddddddd" && item.reason === "symbolic link"));

  mkdirSync(join(home, "fixtures"));
  agedBy(join(home, "fixtures"), 48);
  const onlyPtp = planLeftovers({ home, ptpHours: 24, keepPtpNames: ["cccccccc"], onlyPtp: true });
  assert.deepEqual(onlyPtp.planned.map((item) => item.name), [".ptp/aaaaaaaa"], "onlyPtp leaves the other leftovers to their own sweep");

  const swept = sweepLeftovers({ home, ptpHours: 24, keepPtpNames: ["cccccccc"], onlyPtp: true });
  assert.equal(swept.removed, 1);
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(mixed), true);
  assert.equal(existsSync(own), true);
  assert.equal(existsSync(join(home, "fixtures")), true);
  assert.equal(existsSync(join(outside, "keep.txt")), true, "symlink target is untouched");
});

test("C62: sweepRepoScratch removes stale clones (>24h) while preserving excluded active clones and reserved names", (t) => {
  const root = fakeRoot(t);
  const stale = scratchDir(root, "clones/c60-stale", 2);
  const active = scratchDir(root, "clones/fv-active", 5);
  const recent = scratchDir(root, "clones/c62-recent", 0.2);
  const fixtures = scratchDir(root, "clones/fixtures", 10);
  const dry = sweepRepoScratch({ root, keepDays: 1, apply: false, excludePaths: [active] });
  assert.deepEqual([dry.planned, dry.removed], [1, 0]);
  const done = sweepRepoScratch({ root, keepDays: 1, apply: true, excludePaths: [active] });
  assert.deepEqual([done.planned, done.removed], [1, 1]);
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(active), true);
  assert.equal(existsSync(recent), true);
  assert.equal(existsSync(fixtures), true);
});

test("C62: isAutoRemovableClonePath admits only direct real child clones under scratch/clones/ or fvc/", (t) => {
  const root = fakeRoot(t);
  const home = fakeHome(t);
  const scratchClone = join(root, "scratch", "clones", "fv-c62");
  const fvcClone = join(home, "fvc", "fv-c62");
  const reserved = join(root, "scratch", "clones", "fixtures");
  const nested = join(root, "scratch", "clones", "fv-c62", "inner");
  const outside = join(home, "my-real-repo");
  for (const dir of [scratchClone, fvcClone, reserved, nested, outside]) mkdirSync(dir, { recursive: true });
  const link = join(root, "scratch", "clones", "linked");
  symlinkSync(outside, link);

  assert.equal(isAutoRemovableClonePath({ clonePath: scratchClone, repoRoot: root, homeDir: home, cwd: root }), true);
  assert.equal(isAutoRemovableClonePath({ clonePath: fvcClone, repoRoot: root, homeDir: home, cwd: root }), true);
  assert.equal(isAutoRemovableClonePath({ clonePath: scratchClone, repoRoot: root, homeDir: home, cwd: scratchClone }), false, "never remove cwd");
  assert.equal(isAutoRemovableClonePath({ clonePath: root, repoRoot: root, homeDir: home, cwd: home }), false, "never remove repoRoot");
  assert.equal(isAutoRemovableClonePath({ clonePath: reserved, repoRoot: root, homeDir: home, cwd: root }), false, "never remove KEEP_NAMES");
  assert.equal(isAutoRemovableClonePath({ clonePath: nested, repoRoot: root, homeDir: home, cwd: root }), false, "must be a direct child");
  assert.equal(isAutoRemovableClonePath({ clonePath: outside, repoRoot: root, homeDir: home, cwd: root }), false, "never remove arbitrary dirs");
  assert.equal(isAutoRemovableClonePath({ clonePath: link, repoRoot: root, homeDir: home, cwd: root }), false, "never remove symlinks");
});
