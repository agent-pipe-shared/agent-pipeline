// SPDX-License-Identifier: SUL-1.0
// C72 W2-AW (C58): a clean one-commit child branch off the unchanged HEAD integrates on a Windows working tree that holds CRLF while the index
// holds LF (core.autocrlf=false, `git ls-files --eol` shows i/lf w/crlf). The LF patch built from the blobs must never be checked against the
// CRLF working tree before the fast-forward and replay facts are read; a real content conflict still refuses.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { apply, plan } from "./agy-native-integrate.mjs";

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
