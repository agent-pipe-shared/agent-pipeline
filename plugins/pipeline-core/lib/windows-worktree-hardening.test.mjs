// SPDX-License-Identifier: SUL-1.0
/**
 * C68 D9 item 3 (F2, draft ADR "the Pipeline hardens the private folder of a Goldfish worktree it registered"): the class predicate and the
 * repair. Nothing here ran on Windows; every path is Windows-shaped and every reader, the lister and the two ACL functions are injected,
 * as the D3 readiness cases do. The ACL repair itself is never called for real.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { assessGoldfishWorktreeClass, hardenGoldfishWorktree, parseWorktreeList } from "./windows-worktree-hardening.mjs";

const PRIMARY = "D:\\Work\\proj";
const WORKTREE = "C:\\Users\\dev\\.gemini\\antigravity-cli\\worktrees\\proj-ab12";
const PROJECT = `${WORKTREE}\\project`;
const SLICE = "C68-D9-ROLES";
const RECORD_FILE = `${PRIMARY}\\evidence\\dispatch-record-${SLICE}.json`;
const record = (over = {}) => ({ operationId: "a".repeat(32), sliceId: SLICE, worktreePath: WORKTREE, branch: "subagent-ab12", ...over });
const entry = (kind) => ({ isDirectory: () => kind === "dir", isFile: () => kind === "file", isSymbolicLink: () => kind === "link" });
const key = (path) => path.replaceAll("\\", "/").toLowerCase();

// A healthy world: both worktrees listed (git prints forward slashes), the worktree and its project folder are physical directories, the record exists.
function world(over = {}) {
  const entries = new Map(Object.entries({ [WORKTREE]: "dir", [PROJECT]: "dir", [RECORD_FILE]: "file", ...(over.entries ?? {}) }).map(([path, kind]) => [key(path), kind]));
  const calls = { lstat: [], list: 0, harden: [], assess: [], armed: 0 };
  return {
    calls,
    args: {
      record: record(over.record), primaryRoot: over.primaryRoot ?? PRIMARY, platform: over.platform ?? "win32",
      // C68 D15: the fourth condition is the bound armed operation itself, judged by the caller's verifier (default: it still holds).
      armedOperation: "armedOperation" in over ? over.armedOperation : () => { calls.armed += 1; return true; },
      listWorktrees: () => { calls.list += 1; if (over.listThrows) throw new Error("git failed"); return over.listed ?? ["D:/Work/proj", "c:/users/dev/.gemini/antigravity-cli/worktrees/proj-ab12"]; },
      lstat: (path) => { calls.lstat.push(path); const kind = entries.get(key(path)); if (kind === undefined || kind === null) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); return entry(kind); },
      harden: (path) => { calls.harden.push(path); return over.hardenResult ?? { status: "secure" }; },
      assess: (path) => { calls.assess.push(path); return "assessResult" in over ? over.assessResult : { status: "secure", rootPath: path }; },
    },
  };
}

test("F2-1 all four conditions hold: the project folder is hardened once and read back with the root assessment", () => {
  const { args, calls } = world();
  const verdict = assessGoldfishWorktreeClass(args);
  assert.equal(verdict.ok, true, JSON.stringify(verdict));
  // C68 D15, restated in place (AC-146 closest criterion; PO tile 2026-11-27): the fourth condition is the bound armed operation, a fact that exists at the child's first call,
  // not `evidence/dispatch-record-<slice>.json`, which on the Antigravity route exists only when the host finalizes the run. The other three are unchanged.
  assert.deepEqual(verdict.conditions, { recorded: true, listed: true, physical: true, armedOperation: true });
  const second = world();
  const done = hardenGoldfishWorktree(second.args);
  assert.equal(done.status, "hardened");
  assert.deepEqual(second.calls.harden, [PROJECT], "only the project folder of the worktree is hardened, once");
  assert.deepEqual(second.calls.assess, [PROJECT], "and the result is read back");
  assert.equal(done.readBack.status, "secure");
  assert.equal(calls.harden.length, 0, "the pure predicate hardens nothing");
});

test("F2-2 a worktree that fails ANY one condition is reported and never repaired (zero hardening calls)", () => {
  const cases = [
    ["recorded: no path", { record: { worktreePath: undefined } }, "recorded"],
    ["recorded: empty path", { record: { worktreePath: "" } }, "recorded"],
    ["recorded: relative path", { record: { worktreePath: "worktrees\\proj-ab12" } }, "recorded"],
    ["recorded: traversal", { record: { worktreePath: "C:\\Users\\dev\\..\\..\\Windows" } }, "recorded"],
    ["recorded: a POSIX path is no drive path", { record: { worktreePath: "/home/dev/wt" } }, "recorded"],
    ["recorded: the path is the primary checkout", { record: { worktreePath: PRIMARY } }, "recorded"],
    ["recorded: the primary checkout with a trailing slash and another case", { record: { worktreePath: "d:/work/PROJ/" } }, "recorded"],
    ["recorded: unsafe slice id", { record: { sliceId: "..\\..\\x" } }, "recorded"],
    ["recorded: empty slice id", { record: { sliceId: "" } }, "recorded"],
    ["recorded: no operation id", { record: { operationId: undefined } }, "recorded"],
    ["listed: not in the list", { listed: ["D:/Work/proj"] }, "listed"],
    ["listed: another drive, same tail", { listed: ["D:/Work/proj", "D:/users/dev/.gemini/antigravity-cli/worktrees/proj-ab12"] }, "listed"],
    ["listed: only a prefix of it is listed", { listed: ["D:/Work/proj", "c:/users/dev/.gemini/antigravity-cli/worktrees"] }, "listed"],
    ["listed: the lister fails", { listThrows: true }, "listed"],
    ["listed: nothing listed", { listed: [] }, "listed"],
    ["physical: absent", { entries: { [WORKTREE]: null } }, "physical"],
    ["physical: a junction or link", { entries: { [WORKTREE]: "link" } }, "physical"],
    ["physical: a file", { entries: { [WORKTREE]: "file" } }, "physical"],
    // C68 D15, restated in place: the three `dispatch record` cases (absent, a directory, a link) became the armed-operation cases below; the user-made worktree they stood for
    // is still refused, because it has no bound armed operation.
    ["armed operation: the verifier does not confirm it (a user-made worktree, a settled or ambiguous operation)", { armedOperation: () => false }, "armedOperation"],
    ["armed operation: the verifier answers something else than true", { armedOperation: () => "yes" }, "armedOperation"],
    ["armed operation: the verifier throws", { armedOperation: () => { throw new Error("journal unreadable"); } }, "armedOperation"],
    ["armed operation: no verifier is supplied (fail closed)", { armedOperation: undefined }, "armedOperation"],
  ];
  for (const [label, over, failed] of cases) {
    const { args, calls } = world(over);
    const verdict = assessGoldfishWorktreeClass(args);
    assert.equal(verdict.ok, false, label);
    assert.equal(verdict.conditions[failed], false, `${label}: the named condition is the failed one: ${JSON.stringify(verdict.conditions)}`);
    const fresh = world(over);
    const result = hardenGoldfishWorktree(fresh.args);
    assert.equal(result.status, "not-in-class", label);
    assert.deepEqual(result.failed.includes(failed), true, label);
    assert.deepEqual([fresh.calls.harden, fresh.calls.assess], [[], []], `${label}: never repaired`);
    assert.equal(calls.harden.length, 0, label);
  }
});

test("F2-2b C68-D15 the dispatch record file no longer decides: its absence, a directory or a link there changes nothing; the verifier is asked only for a recorded, listed, physical worktree", () => {
  for (const kind of [null, "dir", "link"]) {
    const { args, calls } = world({ entries: { [RECORD_FILE]: kind } });
    assert.equal(assessGoldfishWorktreeClass(args).ok, true, String(kind));
    assert.equal(calls.armed, 1, "one question to the verifier");
  }
  const unrecorded = world({ record: { sliceId: "" } });
  assert.equal(assessGoldfishWorktreeClass(unrecorded.args).conditions.armedOperation, false, "a record that fails `recorded` never reaches the verifier");
  assert.equal(unrecorded.calls.armed, 0);
});

test("F2-3 the slice id is validated before any path is built from it", () => {
  const { args, calls } = world({ record: { sliceId: "..\\..\\Windows" } });
  assert.equal(assessGoldfishWorktreeClass(args).conditions.recorded, false);
  assert.equal(calls.lstat.some((path) => path.includes("..")), false, "no lstat of a traversal path");
});

test("F2-4 drive paths compare after normalising slashes, case-insensitively, trailing separators ignored", () => {
  const spellings = ["C:/Users/dev/.gemini/antigravity-cli/worktrees/proj-ab12/", "c:\\USERS\\dev\\.gemini\\antigravity-cli\\worktrees\\proj-AB12", "C:\\Users\\dev\\.gemini\\antigravity-cli\\worktrees\\proj-ab12\\"];
  for (const worktreePath of spellings) {
    const { args } = world({ record: { worktreePath } });
    const verdict = assessGoldfishWorktreeClass(args);
    assert.equal(verdict.conditions.listed, true, worktreePath);
    assert.equal(verdict.conditions.recorded, true, worktreePath);
  }
});

test("F2-5 the primary checkout is never in the class, even when it is listed, physical and has its own record", () => {
  const { args, calls } = world({ record: { worktreePath: PRIMARY }, entries: { [PRIMARY]: "dir", [`${PRIMARY}\\project`]: "dir" } });
  const result = hardenGoldfishWorktree(args);
  assert.equal(result.status, "not-in-class");
  assert.equal(calls.harden.length, 0);
});

test("F2-6 an absent project folder is reported and never created; a linked project folder is never hardened", () => {
  const absent = world({ entries: { [PROJECT]: null } });
  assert.equal(hardenGoldfishWorktree(absent.args).status, "project-folder-absent");
  assert.equal(absent.calls.harden.length, 0);
  const linked = world({ entries: { [PROJECT]: "link" } });
  assert.equal(hardenGoldfishWorktree(linked.args).status, "project-folder-linked");
  assert.equal(linked.calls.harden.length, 0);
  const file = world({ entries: { [PROJECT]: "file" } });
  assert.equal(hardenGoldfishWorktree(file.args).status, "project-folder-absent", "a file named project is no directory to harden");
  assert.equal(file.calls.harden.length, 0);
});

test("F2-7 a failed read-back stays windows-authority-unavailable; a throwing repair never escapes", () => {
  for (const assessResult of [{ status: "insecure", reason: "foreign principal" }, { status: "unavailable", reason: "DACL observation is unavailable" }, undefined, null, {}]) {
    const { args, calls } = world({ assessResult });
    const result = hardenGoldfishWorktree(args);
    assert.equal(result.status, "windows-authority-unavailable", JSON.stringify(assessResult));
    assert.equal(calls.harden.length, 1, "the repair ran once, the read-back judged it");
  }
  const thrower = world();
  thrower.args.harden = () => { throw new Error("icacls refused"); };
  const result = hardenGoldfishWorktree(thrower.args);
  assert.equal(result.status, "windows-authority-unavailable");
  assert.match(result.reason, /icacls refused/u);
  assert.equal(thrower.calls.assess.length, 0, "nothing is read back after a repair that threw: it is reported");
});

test("F2-8 off Windows nothing is called: not-applicable", () => {
  for (const platform of ["linux", "darwin"]) {
    const { args, calls } = world({ platform });
    assert.equal(hardenGoldfishWorktree(args).status, "not-applicable");
    assert.deepEqual([calls.list, calls.lstat.length, calls.harden.length, calls.assess.length], [0, 0, 0, 0]);
  }
});

test("F2-9 parseWorktreeList reads `git worktree list --porcelain`: paths with spaces, CRLF, bare and prunable entries", () => {
  const text = ["worktree D:/Work/proj", "HEAD abc", "branch refs/heads/main", "", "worktree C:/Users/dev/My Worktrees/wt 1", "HEAD def", "detached", "prunable gitdir file points to non-existent location", "", "worktree D:/bare", "bare", ""].join("\r\n");
  assert.deepEqual(parseWorktreeList(text), ["D:/Work/proj", "C:/Users/dev/My Worktrees/wt 1", "D:/bare"]);
  assert.deepEqual(parseWorktreeList(""), []);
  assert.deepEqual(parseWorktreeList(null), []);
});
