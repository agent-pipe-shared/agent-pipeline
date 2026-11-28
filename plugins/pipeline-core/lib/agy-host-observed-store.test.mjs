// SPDX-License-Identifier: SUL-1.0
// C68 D13 (F2 a; AC-146 closest criterion): the post-create record of ONE Antigravity child worktree, its binding to the one armed dispatch of the parent session, and the call that
// offers it to the Windows hardening predicate. Real git repository and registered worktree; journal rows seeded as files in the private directory the existing reader reads.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AGY_CHILD_WORKTREE_SCHEMA, bindAgyChildToOneArmedDispatch, publishAgyChildWorktreeRecord, readAgyAuthorityInventory, readAgyChildWorktreeRecords } from "./agy-host-observed-store.mjs";
import { recordNativeChildWorktree, resolveNativeChildGovernance } from "./agy-native-goldfish.mjs";
import { createAgyFamilyDispatchAuthorityProducerPort } from "./agy-session-dispatch.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
const [OP_A, OP_B, OP_C] = ["a", "b", "c"].map((character) => character.repeat(32));
const SHA = (character) => character.repeat(64);
const plain = (value) => JSON.parse(JSON.stringify(value)); // the strict JSON reader returns null-prototype objects

function fixture() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "d13-store-")));
  const root = join(base, "project"); mkdirSync(root);
  git(root, "init", "-q"); writeFileSync(join(root, "a.txt"), "a\n"); git(root, "add", "--", "a.txt"); git(root, "commit", "-q", "-m", "init");
  const worktree = join(base, "worktrees", "subagent-1");
  git(root, "worktree", "add", "-q", "-b", "subagent-branch-1", worktree);
  const repository = inspectSignedDescriptorCustodyRepository(root);
  const journal = join(repository.commonDir, "agent-pipeline", "run", "agy-authority-contexts");
  for (const dir of [join(repository.commonDir, "agent-pipeline"), join(repository.commonDir, "agent-pipeline", "run"), journal]) { mkdirSync(dir, { recursive: true }); chmodSync(dir, dir === journal ? 0o700 : 0o755); }
  /** A journal row reduced to the fields the binding reads. */
  const seed = (operationId, { phase = "armed", revision = 1, sessionId = "parent-1", purpose = "family-dispatch", sliceId = "slice-1" } = {}) => {
    const path = join(journal, `op.${operationId}.${{ armed: 1, running: 2, "terminal-observed": 3 }[phase]}.${revision}.json`);
    writeFileSync(path, `${JSON.stringify({ operationId, phase, revision, bindingSha256: SHA(operationId[0]), basis: { purpose, association: { state: "bound", target: { sessionId, descriptorSha256: SHA("d"), ownerNonceSha256: SHA("e") } }, itemDelivery: sliceId === null ? null : { sliceId } } })}\n`, { mode: 0o600 });
    chmodSync(path, 0o600);
  };
  return { root, worktree, repository, journal, seed, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}
const attributed = (overrides = {}) => ({ parentConversationId: "parent-1", childConversationId: "child-1", typeName: "goldfish-deep", role: "Implementer", spawnStepIndex: 3, ...overrides });
const governedOf = (f) => resolveNativeChildGovernance({ workspacePaths: [f.worktree, f.root] });
const recordDir = (f) => join(f.repository.commonDir, "agent-pipeline", "run", "agy-child-worktrees");
const recordOf = (f, childConversationId, operationId = OP_A) => ({ schema: AGY_CHILD_WORKTREE_SCHEMA, operationId, operationBindingSha256: SHA("a"), parentConversationId: "parent-1", childConversationId, typeName: "goldfish-deep", role: "Implementer", spawnStepIndex: 3,
  worktreePath: f.worktree, branch: "subagent-branch-1", adminDir: join(f.repository.commonDir, "worktrees", "subagent-1"), sliceId: "slice-1", recordedAt: "2026-11-27T00:00:00.000Z" });
const bindOf = (f, parentConversationId = "parent-1") => bindAgyChildToOneArmedDispatch({ repository: f.repository, parentConversationId });

test("D13-S1: the binding names the ONE armed or running family-dispatch operation of the parent session, and says why when there is none or several", () => {
  const f = fixture();
  try {
    assert.deepEqual(bindOf(f), { status: "none" }, "no journal row");
    f.seed(OP_A); f.seed(OP_B, { sessionId: "parent-2" }); f.seed(OP_C, { purpose: "host-observed-publication" });
    assert.deepEqual(bindOf(f), { status: "bound", operationId: OP_A, bindingSha256: SHA("a"), phase: "armed", sliceId: "slice-1" }, "another session's and another purpose's operations are not candidates");
    f.seed(OP_A, { phase: "running", revision: 2 });
    assert.equal(bindOf(f).phase, "running", "the latest row of the operation decides");
    f.seed(OP_B);
    assert.deepEqual(bindOf(f), { status: "ambiguous", operationIds: [OP_A, OP_B] }, "two armed operations: the descriptor cannot choose");
    f.seed(OP_A, { phase: "terminal-observed", revision: 3 }); f.seed(OP_B, { phase: "terminal-observed", revision: 2 });
    assert.deepEqual(bindOf(f), { status: "none" }, "a settled operation is no candidate");
    assert.deepEqual(bindOf(f, "../x"), { status: "none" });
  } finally { f.cleanup(); }
});

test("D13-S2: the record is a separate kind: private bytes, one record per child and per operation, and no journal row is written or changed", () => {
  const f = fixture();
  try {
    f.seed(OP_A);
    const before = readAgyAuthorityInventory({ repository: f.repository, namespaceIds: ["registered-opaque-context-lifetimes"] });
    const names = () => readdirSync(recordDir(f)).sort();
    assert.deepEqual(readAgyChildWorktreeRecords({ repository: f.repository }), [], "no directory yet: no record");
    publishAgyChildWorktreeRecord({ repository: f.repository, record: recordOf(f, "child-1") });
    assert.deepEqual(names(), ["child-1.json", `operation.${OP_A}.json`]);
    for (const name of names()) assert.equal(statSync(join(recordDir(f), name)).mode & 0o777, 0o600, `${name} is private`);
    assert.deepEqual(plain(readAgyChildWorktreeRecords({ repository: f.repository })), [recordOf(f, "child-1")]);
    assert.throws(() => publishAgyChildWorktreeRecord({ repository: f.repository, record: recordOf(f, "child-1") }), { code: "AGY-CHILD-WORKTREE-RECORDED" });
    assert.throws(() => publishAgyChildWorktreeRecord({ repository: f.repository, record: recordOf(f, "child-2") }), { code: "AGY-CHILD-WORKTREE-OPERATION-BOUND" }, "one operation, one child");
    assert.deepEqual(names(), ["child-1.json", `operation.${OP_A}.json`], "the refused second child wrote nothing");
    publishAgyChildWorktreeRecord({ repository: f.repository, record: recordOf(f, "child-3", OP_B) });
    assert.equal(readAgyChildWorktreeRecords({ repository: f.repository }).length, 2);
    for (const bad of [{ ...recordOf(f, "child-4", OP_C), extra: 1 }, { ...recordOf(f, "child-4", OP_C), worktreePath: "relative/path" }, { ...recordOf(f, "child-4", OP_C), operationId: "nope" }, recordOf(f, "../child", OP_C)]) {
      assert.throws(() => publishAgyChildWorktreeRecord({ repository: f.repository, record: bad }), { code: "AGY-CHILD-WORKTREE-RECORD" });
    }
    const after = readAgyAuthorityInventory({ repository: f.repository, namespaceIds: ["registered-opaque-context-lifetimes"] });
    assert.deepEqual(after.entries.map((entry) => entry.fact), before.entries.map((entry) => entry.fact), "the journal rows are byte-identical");
    assert.equal(existsSync(join(f.journal, "child-1.json")), false, "nothing of the record is in the journal namespace");
  } finally { f.cleanup(); }
});

test("D13-S3: the first call of a governed child records its worktree and branch against the one armed dispatch and offers the record to the hardening once; the next call does nothing", async () => {
  const f = fixture();
  try {
    f.seed(OP_A);
    const governed = governedOf(f);
    assert.equal(governed.status, "governed", JSON.stringify(governed));
    const calls = [];
    const harden = (args) => { calls.push(args); return { status: "not-in-class", failed: ["dispatchRecord"] }; };
    const first = await recordNativeChildWorktree({ attributed: attributed(), governed, platform: "win32", deps: { harden } });
    assert.equal(first.status, "recorded", JSON.stringify(first));
    assert.deepEqual([first.record.operationId, first.record.branch, first.record.worktreePath, first.record.sliceId, first.record.parentConversationId, first.record.spawnStepIndex], [OP_A, "subagent-branch-1", governed.worktreeRoot, "slice-1", "parent-1", 3], "the branch is read from the worktree's own HEAD after the binding by operation");
    assert.deepEqual(plain(readAgyChildWorktreeRecords({ repository: f.repository })), [first.record]);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].record, { worktreePath: governed.worktreeRoot, sliceId: "slice-1", operationId: OP_A });
    assert.deepEqual([calls[0].primaryRoot, calls[0].platform, first.hardening.status], [governed.repoRoot, "win32", "not-in-class"], "the spy's verdict is carried, not interpreted");
    assert.deepEqual(await recordNativeChildWorktree({ attributed: attributed(), governed, platform: "win32", deps: { harden } }), { status: "already-recorded" });
    assert.equal(calls.length, 1, "the second call hardens nothing");
  } finally { f.cleanup(); }
});

test("D13-S4: nothing is written and nothing hardened when the child cannot be bound to exactly one armed dispatch, or is no governed code writer; a branch name binds nothing", async () => {
  const f = fixture();
  try {
    const governed = governedOf(f);
    let hardened = 0;
    const deps = { harden: () => { hardened += 1; return { status: "hardened" }; } };
    const run = (options = {}) => recordNativeChildWorktree({ attributed: attributed(), governed, platform: "win32", deps, ...options });
    assert.deepEqual(await run(), { status: "not-bound", reason: "none" }, "no armed dispatch: the registered branch alone binds nothing");
    f.seed(OP_A); f.seed(OP_B);
    assert.deepEqual(await run(), { status: "not-bound", reason: "ambiguous", operationIds: [OP_A, OP_B] }, "several armed dispatches and no operation in the descriptor");
    assert.equal(existsSync(recordDir(f)), false, "no record directory was even created");
    assert.equal((await run({ attributed: attributed({ typeName: "critic" }) })).status, "not-applicable", "a Critic child has no worktree record");
    assert.equal((await run({ governed: { status: "not-worktree" } })).status, "not-applicable");
    assert.equal((await run({ attributed: null })).status, "not-applicable");
    assert.equal(hardened, 0, "the hardening was never offered a record");
    f.seed(OP_A, { phase: "terminal-observed", revision: 2 });
    const bound = await run();
    assert.deepEqual([bound.status, bound.record.operationId, hardened], ["recorded", OP_B, 1], "once one armed operation is left, the same child binds to it");
  } finally { f.cleanup(); }
});

test("D13-S5: off Windows the real hardening is called and calls nothing (not-applicable); a record with no slice id is judged not-in-class on Windows and reported", async () => {
  const f = fixture(), f2 = fixture();
  try {
    f.seed(OP_A, { sliceId: null }); f2.seed(OP_A, { sliceId: null });
    const offWindows = await recordNativeChildWorktree({ attributed: attributed(), governed: governedOf(f), platform: "linux" });
    assert.deepEqual([offWindows.status, offWindows.hardening.status], ["recorded", "not-applicable"]);
    const onWindows = await recordNativeChildWorktree({ attributed: attributed(), governed: governedOf(f2), platform: "win32" });
    assert.equal(onWindows.hardening.status, "not-in-class", "no slice id: the recorded condition fails, the worktree is reported and never repaired");
    assert.ok(onWindows.hardening.failed.includes("recorded"));
  } finally { f.cleanup(); f2.cleanup(); }
});

test("D13-S6: the existing dispatch owner reads its baseline unchanged after a child worktree record was published (its namespace list is closed)", () => {
  const f = fixture();
  try {
    const port = createAgyFamilyDispatchAuthorityProducerPort({ repository: f.repository });
    const before = port.readBaseline();
    publishAgyChildWorktreeRecord({ repository: f.repository, record: { ...recordOf(f, "child-1"), role: null, spawnStepIndex: null, branch: null, sliceId: null } });
    const after = port.readBaseline();
    assert.deepEqual(after.memberships, before.memberships, "no membership of the owner's namespaces changed");
    assert.equal(after.legacyOperations.length, before.legacyOperations.length);
  } finally { f.cleanup(); }
});
