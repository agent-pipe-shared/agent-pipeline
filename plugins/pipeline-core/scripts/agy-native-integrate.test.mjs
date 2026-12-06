// SPDX-License-Identifier: SUL-1.0
// C72 W2-AW (C58): a clean one-commit child branch off the unchanged HEAD integrates on a Windows working tree that holds CRLF while the index
// holds LF (core.autocrlf=false, `git ls-files --eol` shows i/lf w/crlf). The LF patch built from the blobs must never be checked against the
// CRLF working tree before the fast-forward and replay facts are read; a real content conflict still refuses.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as agyi from "./agy-native-integrate.mjs";

const { apply, plan } = agyi;

const git = (cwd, ...args) => {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", shell: false });
  assert.equal(res.status, 0, `git ${args.join(" ")}: ${res.stderr}`);
  return String(res.stdout).trim();
};
const FILE = "allowed/a.txt";
const DISPATCH = "C72-W2AW-FIXTURE";

/** A repository whose index holds LF and whose working tree holds CRLF for FILE, with a clean `git status` (the field state). */
function crlfRepository() {
  const root = mkdtempSync(join(tmpdir(), "agyi-crlf-"));
  git(root, "init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"]]) git(root, "config", key, value);
  mkdirSync(join(root, "allowed"));
  writeFileSync(join(root, FILE), "one\r\ntwo\r\nthree\r\n");
  const past = new Date(Date.now() - 60_000);
  utimesSync(join(root, FILE), past, past);
  git(root, "config", "core.autocrlf", "true");
  git(root, "add", "--", FILE);
  git(root, "commit", "-q", "-m", "chore: base");
  git(root, "config", "core.autocrlf", "false");
  assert.equal(git(root, "status", "--porcelain"), "", "the fixture must be clean before the child commits");
  assert.match(git(root, "ls-files", "--eol", "--", FILE), /i\/lf\s+w\/crlf/u);
  return root;
}

/** A child branch in its own worktree: one commit that replaces the middle line (LF, the way the child's worktree writes it). */
function childBranch(root, branch, { trailers = true, from = "HEAD" } = {}) {
  const worktree = join(root, "..", `${branch}-worktree-${process.pid}`);
  git(root, "worktree", "add", "-q", "-b", branch, worktree, from);
  writeFileSync(join(worktree, FILE), "one\ntwo changed by child\nthree\n");
  git(worktree, "add", "--", FILE);
  git(worktree, "commit", "-q", "-m", "feat: child result", ...(trailers ? ["-m", `AI-Assisted: true\nDispatch: ${DISPATCH} (goldfish)`] : []));
  return { worktree, tip: git(root, "rev-parse", branch) };
}

test("C58: a one-commit child branch off the unchanged HEAD is ready with fast-forward eligible on a CRLF working tree, and lands with its authorship", () => {
  const root = crlfRepository();
  try {
    const { tip } = childBranch(root, "subagent-crlf-ff");
    const planned = plan({ root, branch: "subagent-crlf-ff", allowed: [FILE], expect: null });
    assert.equal(planned.status, "ready", JSON.stringify(planned.refusals));
    assert.equal(planned.fastForward.eligible, true);
    assert.equal(planned.replayAuthorship.eligible, true);
    const landed = apply({ root, branch: "subagent-crlf-ff", allowed: [FILE], expect: planned.planSha256, keepAuthorship: DISPATCH });
    assert.equal(landed.status, "landed", JSON.stringify(landed.refusals));
    assert.equal(git(root, "rev-parse", "HEAD"), tip);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C58: a child branch that cannot keep its authorship (no Dispatch trailer) is still planned, its fallback check reads the index, not the CRLF tree", () => {
  const root = crlfRepository();
  try {
    childBranch(root, "subagent-crlf-fallback", { trailers: false });
    const planned = plan({ root, branch: "subagent-crlf-fallback", allowed: [FILE], expect: null });
    assert.equal(planned.status, "ready", JSON.stringify(planned.refusals));
    assert.equal(planned.fastForward.eligible, false);
    assert.equal(planned.replayAuthorship.eligible, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C58: a real content conflict (HEAD moved on in the same lines) still refuses AGYI-APPLY-CONFLICT", () => {
  const root = crlfRepository();
  try {
    childBranch(root, "subagent-crlf-conflict", { trailers: false });
    writeFileSync(join(root, FILE), "one\r\ntwo changed on HEAD\r\nthree\r\n");
    git(root, "commit", "-q", "-am", "feat: HEAD moved on in the same lines");
    const planned = plan({ root, branch: "subagent-crlf-conflict", allowed: [FILE], expect: null });
    assert.equal(planned.status, "refused");
    assert.equal(planned.code, "AGYI-APPLY-CONFLICT");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("AGY17-3: preserveWorktreeEvidence copies child worktree RED log and briefing before worktree removal, refuses symlinks/oversize, and never overwrites non-empty", () => {
  assert.equal(typeof agyi.preserveWorktreeEvidence, "function", "preserveWorktreeEvidence must be exported");
  const root = crlfRepository();
  let wt = null;
  try {
    const branch = "subagent-red-preserve";
    const child = childBranch(root, branch);
    wt = child.worktree;
    mkdirSync(join(wt, "evidence"), { recursive: true });
    writeFileSync(join(wt, "evidence", `${DISPATCH}-red-evidence.txt`), "RED output line 1\n");
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "scratch", "briefing.md"), "# Briefing text\n");

    const first = agyi.preserveWorktreeEvidence({ root, branch, dispatchId: DISPATCH, briefingPath: "scratch/briefing.md" });
    assert.equal(first.redEvidencePath, `evidence/${DISPATCH}-red-evidence.txt`);
    assert.equal(first.briefingCopyPath, `evidence/briefing-${DISPATCH}.md`);
    assert.equal(readFileSync(join(root, first.redEvidencePath), "utf8"), "RED output line 1\n");
    assert.equal(readFileSync(join(root, first.briefingCopyPath), "utf8"), "# Briefing text\n");

    // Simulate worktree removal — preserved evidence stays on root!
    rmSync(wt, { recursive: true, force: true });
    wt = null;
    assert.equal(existsSync(join(root, "evidence", `${DISPATCH}-red-evidence.txt`)), true);

    // Existing non-empty RED file and briefing copy are never overwritten
    const child2 = childBranch(root, "subagent-red-no-overwrite");
    wt = child2.worktree;
    mkdirSync(join(wt, "evidence"), { recursive: true });
    writeFileSync(join(wt, "evidence", `${DISPATCH}-red-evidence.txt`), "NEW OVERWRITE ATTEMPT\n");
    writeFileSync(join(root, "scratch", "briefing.md"), "# NEW BRIEFING\n");
    const second = agyi.preserveWorktreeEvidence({ root, branch: "subagent-red-no-overwrite", dispatchId: DISPATCH, briefingPath: "scratch/briefing.md" });
    assert.equal(second.redEvidencePath, null);
    assert.equal(second.briefingCopyPath, null);
    assert.equal(readFileSync(join(root, "evidence", `${DISPATCH}-red-evidence.txt`), "utf8"), "RED output line 1\n");
    assert.equal(readFileSync(join(root, "evidence", `briefing-${DISPATCH}.md`), "utf8"), "# Briefing text\n");
    rmSync(wt, { recursive: true, force: true });
    wt = null;

    // Symlink RED evidence is skipped (fail-open)
    const child3 = childBranch(root, "subagent-red-symlink");
    wt = child3.worktree;
    mkdirSync(join(wt, "evidence"), { recursive: true });
    writeFileSync(join(wt, "secret.txt"), "secret");
    symlinkSync(join(wt, "secret.txt"), join(wt, "evidence", "SLINK-red-evidence.txt"));
    const symRes = agyi.preserveWorktreeEvidence({ root, branch: "subagent-red-symlink", dispatchId: "SLINK", briefingPath: null });
    assert.equal(symRes.redEvidencePath, null);
    assert.equal(existsSync(join(root, "evidence", "SLINK-red-evidence.txt")), false);
  } finally {
    if (wt) rmSync(wt, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("AGY17-3: apply with keepAuthorship preserves child worktree RED log on AGYI-LANDED-WITH-AUTHORSHIP and apply with commitDispatchId preserves on AGYI-APPLIED", () => {
  const root = crlfRepository();
  let wt1 = null;
  let wt2 = null;
  try {
    const b1 = "subagent-land-red";
    const c1 = childBranch(root, b1);
    wt1 = c1.worktree;
    mkdirSync(join(wt1, "evidence"), { recursive: true });
    writeFileSync(join(wt1, "evidence", `${DISPATCH}-red-evidence.txt`), "RED on landed branch\n");
    const p1 = plan({ root, branch: b1, allowed: [FILE], expect: null });
    assert.equal(p1.status, "ready", JSON.stringify(p1.refusals));
    const landed = apply({ root, branch: b1, allowed: [FILE], expect: p1.planSha256, keepAuthorship: DISPATCH });
    assert.equal(landed.status, "landed", JSON.stringify(landed.refusals));
    assert.deepEqual(landed.preservedEvidence, { redEvidencePath: `evidence/${DISPATCH}-red-evidence.txt`, briefingCopyPath: null });
    assert.equal(readFileSync(join(root, "evidence", `${DISPATCH}-red-evidence.txt`), "utf8"), "RED on landed branch\n");
    rmSync(wt1, { recursive: true, force: true });
    wt1 = null;

    // Second branch via patch route (--commit-dispatch-id) with a distinct dispatchId
    const id2 = "C78-PATCH-RED";
    const b2 = "subagent-apply-red";
    wt2 = join(root, "..", `${b2}-worktree-${process.pid}`);
    git(root, "worktree", "add", "-q", "-b", b2, wt2, "HEAD");
    writeFileSync(join(wt2, FILE), "one\ntwo changed again\nthree\n");
    git(wt2, "add", "--", FILE);
    git(wt2, "commit", "-q", "-m", "feat: second change");
    mkdirSync(join(wt2, "evidence"), { recursive: true });
    writeFileSync(join(wt2, "evidence", `${id2}-red-evidence.txt`), "RED on patch-applied branch\n");
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "scratch", "b2.md"), "# B2 briefing\n");
    writeFileSync(join(root, "scratch", "h2.md"), "# B2 handback\n");
    const p2 = plan({ root, branch: b2, allowed: [FILE], expect: null });
    assert.equal(p2.status, "ready", JSON.stringify(p2.refusals));
    const applied = apply({ root, branch: b2, allowed: [FILE], expect: p2.planSha256, commitDispatchId: id2, briefing: "scratch/b2.md", handback: "scratch/h2.md" });
    assert.equal(applied.status, "applied", JSON.stringify(applied.refusals));
    assert.deepEqual(applied.preservedEvidence, { redEvidencePath: `evidence/${id2}-red-evidence.txt`, briefingCopyPath: `evidence/briefing-${id2}.md` });
    assert.equal(readFileSync(join(root, "evidence", `${id2}-red-evidence.txt`), "utf8"), "RED on patch-applied branch\n");
    assert.equal(readFileSync(join(root, "evidence", `briefing-${id2}.md`), "utf8"), "# B2 briefing\n");
  } finally {
    if (wt1) rmSync(wt1, { recursive: true, force: true });
    if (wt2) rmSync(wt2, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("C78 W4b-2: preserveWorktreeEvidence never creates evidence/ without child-worktree RED, copies briefing when evidence/ exists, and apply --commit-dispatch-id preserves RED before commitThroughRecovery", () => {
  const root = crlfRepository();
  let wt = null;
  try {
    // 1. Non-worktree branch (childWorktree === null) and absent evidence/: must NOT create evidence/ even when briefingPath is passed
    git(root, "checkout", "-q", "-b", "subagent-no-wt");
    writeFileSync(join(root, FILE), "one\ntwo no wt\nthree\n");
    git(root, "add", "--", FILE);
    git(root, "commit", "-q", "-m", "feat: no wt branch");
    git(root, "checkout", "-q", "main");
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "scratch", "briefing-nowt.md"), "# Briefing no wt\n");
    const noWtRes = agyi.preserveWorktreeEvidence({ root, branch: "subagent-no-wt", dispatchId: "NOWT-1", briefingPath: "scratch/briefing-nowt.md" });
    assert.deepEqual(noWtRes, { redEvidencePath: null, briefingCopyPath: null });
    assert.equal(existsSync(join(root, "evidence")), false, "must not create evidence/ when no child worktree RED exists");

    // 2. Child worktree WITHOUT RED file and absent root/evidence/: must STILL not create evidence/
    const bNoRed = "subagent-wt-nored";
    const cNoRed = childBranch(root, bNoRed, { trailers: false });
    wt = cNoRed.worktree;
    const wtNoRedRes = agyi.preserveWorktreeEvidence({ root, branch: bNoRed, dispatchId: "WT-NORED", briefingPath: "scratch/briefing-nowt.md" });
    assert.deepEqual(wtNoRedRes, { redEvidencePath: null, briefingCopyPath: null });
    assert.equal(existsSync(join(root, "evidence")), false, "must not create evidence/ when child worktree has no RED file");
    rmSync(wt, { recursive: true, force: true });
    wt = null;

    // 3. Patch route (--commit-dispatch-id) with real child worktree RED + valid v3 briefing + handback, starting with absent root/evidence/:
    //    preserveWorktreeEvidence must run BEFORE commitThroughRecovery so the RED file is on disk when dispatch-record-write runs!
    const id = "C78-W4B-PATCH-ATTESTED";
    const bRed = "subagent-w4b-patch-red";
    const headBefore = git(root, "rev-parse", "HEAD");
    wt = join(root, "..", `${bRed}-worktree-${process.pid}`);
    git(root, "worktree", "add", "-q", "-b", bRed, wt, "HEAD");
    writeFileSync(join(wt, FILE), "one\ntwo w4b patch attested\nthree\n");
    git(wt, "add", "--", FILE);
    git(wt, "commit", "-q", "-m", "feat: w4b patch change");
    mkdirSync(join(wt, "evidence"), { recursive: true });
    writeFileSync(
      join(wt, "evidence", `${id}-red-evidence.txt`),
      "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError [ERR_ASSERTION]: expected\n--- stderr ---\n",
    );
    const block = {
      dispatchId: id,
      runner: "antigravity",
      agentType: "goldfish-implementor",
      model: "flash",
      effort: "medium",
      rulesetSha: "r".repeat(64),
      candidateCommit: headBefore,
      allowedPaths: [FILE],
      criticDecision: {
        schema: "pipeline.critic-required-decision.v1",
        trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } },
        appliedRow: "T1",
      },
    };
    writeFileSync(join(root, "scratch", "b-w4b.md"), `<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(block)}\n-->\n`);
    writeFileSync(join(root, "scratch", "h-w4b.txt"), "Delivered cleanly.\n");
    const planned = plan({ root, branch: bRed, allowed: [FILE], expect: null });
    assert.equal(planned.status, "ready", JSON.stringify(planned.refusals));
    const applied = apply({ root, branch: bRed, allowed: [FILE], expect: planned.planSha256, commitDispatchId: id, briefing: "scratch/b-w4b.md", handback: "scratch/h-w4b.txt" });
    assert.equal(applied.status, "applied", JSON.stringify(applied.refusals));
    assert.equal(applied.commit?.status, "committed", JSON.stringify(applied.commit));
    assert.ok(applied.commit?.record, "dispatch record must be written");
    assert.deepEqual(applied.preservedEvidence, { redEvidencePath: `evidence/${id}-red-evidence.txt`, briefingCopyPath: `evidence/briefing-${id}.md` });
    const rec = JSON.parse(readFileSync(join(root, "evidence", `dispatch-record-${id}.json`), "utf8"));
    assert.match(rec.log[0].note, /testFirstEvidence: attested/u, "preserved RED file must be attested by commitThroughRecovery");
    assert.doesNotMatch(rec.log[0].note, /recovery-landing-red-absent/u);
    rmSync(wt, { recursive: true, force: true });
    wt = null;

    // 4. Now root/evidence/ exists: calling preserveWorktreeEvidence with childWorktree === null DOES copy briefingPath without needing RED
    const withDirRes = agyi.preserveWorktreeEvidence({ root, branch: "subagent-no-wt", dispatchId: "NOWT-2", briefingPath: "scratch/briefing-nowt.md" });
    assert.deepEqual(withDirRes, { redEvidencePath: null, briefingCopyPath: "evidence/briefing-NOWT-2.md" });
    assert.equal(readFileSync(join(root, "evidence", "briefing-NOWT-2.md"), "utf8"), "# Briefing no wt\n");
  } finally {
    if (wt) rmSync(wt, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("MAC18-7: parseArgs refuses --worktree with an explicit error naming --branch <subagent-...>", () => {
  for (const argv of [
    ["plan", "--root", "/repo", "--worktree", "/tmp/wt", "--allowed-path", "a.txt"],
    ["apply", "--root", "/repo", "--worktree"],
  ]) {
    const parsed = agyi.parseArgs(argv);
    assert.equal(typeof parsed.error, "string", JSON.stringify(argv));
    assert.match(parsed.error, /--branch <subagent-\.\.\.> instead of --worktree/u);
  }
});
