// SPDX-License-Identifier: SUL-1.0
// C19J-W243 (AC-108): the registry names an entry it refuses, and no writer leaves an unindexed file behind under ROOT.
// Windows semantics run on Linux through the registry's platform seam (rename/unlink faults, a fake helper spawn that leaves its temp behind).
//   C19J-W243-1  the refusal for an unindexed entry names the registry-relative path and the parsed schema
//   C19J-W243-2  a member published before a producer publication that fails (rename EPERM) is moved aside, and the publish temp is not left behind
//   C19J-W243-3  a rename that fails with EPERM once on the aside move is retried: the leftover still ends outside the walk
//   C19J-W243-4  a leftover that cannot be moved aside is never kept silently: the refusal names its path
//   C19J-W243-5  a Windows lock create that fails leaves no helper temp (.authority-*.tmp) behind in the registry root (the same sweep serves a failed native publish)
//   C19J-W243-6  a move-aside that faults part-way puts every moved entry back
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { devNull, hostname } from "node:os";
import { dirname, join } from "node:path";
import { canonical } from "./po-approval-proof.mjs";
import { observeLinuxProcess } from "./native-platform-process-observer.mjs";
import { createSessionAuthorityParticipantPorts } from "./session-authority-observers.mjs";
import * as registry from "./session-authority-registry.mjs";
import * as backend from "./windows-owned-authority-backend.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { createControlledMethodRuntimeFixture } from "./session-requester-bridge.mjs";
import { NATIVE_GOLDFISH_HOST_DIRECTIVE } from "./native-goldfish-host-return.mjs";
import { prepareNativeGoldfishHostState } from "./native-goldfish-host-state.mjs";
import { nativeContractFixtureParent, prepareApprovedItemCourseFixture } from "./test-item-approved-course-fixture.mjs";
import { evaluateWindowsPrivateState, evaluateWindowsPrivateFileUnderRoot } from "./windows-private-state.mjs";
import { planSettledPending } from "./settled-pending-plan.mjs";

const { initializeSessionAuthorityRegistry, withSessionAuthorityBoundary } = registry;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const linuxOnly = { skip: process.platform !== "linux" };
const ROOT = "agent-pipeline/session-authority";
const ABANDONED = "agent-pipeline/session-authority-abandoned";
const enter = (repository, callback = () => null) => withSessionAuthorityBoundary({ repository }, callback);
const eperm = (what) => Object.assign(new Error(`injected ${what}`), { code: "EPERM" });

function fixture(run) {
  const parent = nativeContractFixtureParent();
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const root = mkdtempSync(join(parent, "session-authority-leftover-"));
  try {
    mkdirSync(join(root, "evidence"), { mode: 0o700 });
    assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
    for (const [name, value] of [["user.name", "Fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", devNull]]) assert.equal(spawnSync("git", ["-C", root, "config", name, value]).status, 0);
    assert.equal(spawnSync("git", ["-C", root, "commit", "--allow-empty", "-q", "-m", "fixture"]).status, 0);
    const controller = createGovernanceScopeController({ hostStateRoot: join(root, "fixture-host") });
    const plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "fixture explicit course" });
    assert.equal(controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
    const original = prepareApprovedItemCourseFixture({ root });
    const repository = inspectSignedDescriptorCustodyRepository(root);
    assert.equal(initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository })).status, "initialized");
    return run({ root, repository, original });
  } finally { registry.setSessionAuthorityRegistryTestSeam?.(undefined); rmSync(root, { recursive: true, force: true }); }
}

const hostPrompt = (binding) => `Goldfish briefing\n<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(binding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\nReturn contract follows.\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n`;
/** One real native dispatch prepared (it reserves a registry member); the caller sets any seam fault first. */
function dispatchOnce({ root, repository, original }) {
  const runtime = createControlledMethodRuntimeFixture({ repository, fixtureRoot: join(repository.commonDir, "agent-pipeline/controlled-method-fixtures/original-course"), sessionId: "original-course-owner" });
  const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: "ITEM-AC-1", itemId: "AC-1", criterionLocator: original.criterionLocator, checks: [{ id: "criterion-one", path: "src/change.test.mjs", dependencies: ["src/change.mjs", "src/change.test.mjs"] }] };
  const binding = { schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: "DELIVER-AC-1", candidateCommit: original.candidate.commit, candidateTree: original.candidate.tree, runner: "claude", role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor", model: "sonnet", effort: "medium", rulesetSha: "c".repeat(64), allowedPaths: ["src/change.mjs"], itemDelivery,
    criticDecision: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
  const input = { cwd: root, session_id: "native-session-one", tool_name: "Task", tool_use_id: "native-tool-one", tool_input: { subagent_type: "pipeline-core:goldfish-implementor", prompt: hostPrompt(binding), run_in_background: false } };
  try { return runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input })); } catch (error) { return { ok: false, thrown: error?.reason ?? error?.message }; }
}

/** Every file under the registry root, relative to it. */
function walk(repository, dir = join(repository.commonDir, ROOT), base = "") {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name), relative = base ? `${base}/${name}` : name;
    if (lstatSync(path).isDirectory()) out.push(...walk(repository, path, relative)); else out.push(relative);
  }
  return out;
}
/** Files of the native-goldfish member directory that the producer record does not index (what the closure walk would refuse). */
function unindexedMembers(repository) {
  const common = repository.commonDir;
  const producer = JSON.parse(readFileSync(join(common, ROOT, "producers/native-goldfish.json"), "utf8"));
  const indexed = new Set(producer.members.map((entry) => entry.memberRef.path.split("/").pop()));
  const dir = join(common, ROOT, "members/native-goldfish");
  return (existsSync(dir) ? readdirSync(dir) : []).filter((name) => !indexed.has(name));
}
/** True for the publication of the producer record that follows a reservation's member record (an earlier heal also republishes it, so a member must exist already). */
function producerAfterMember(repository, to) {
  if (!String(to).endsWith("producers/native-goldfish.json")) return false;
  const dir = join(repository.commonDir, ROOT, "members/native-goldfish");
  return existsSync(dir) && readdirSync(dir).length > 0;
}
const abandonedNames = (repository, suffix) => { const dir = join(repository.commonDir, ABANDONED); return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(suffix)) : []; };

test("C19J-W243-1 the refusal for an unindexed entry names its registry-relative path and parsed schema", linuxOnly, () => fixture(({ repository }) => {
  const dir = join(repository.commonDir, ROOT, "members/native-goldfish");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "member-stray.7.json"), canonical({ schema: "pipeline.session-authority-member.v1", note: "left behind" }), { mode: 0o600 });
  const read = registry.inspectSessionAuthorityRegistryRead({ repository });
  assert.equal(read.status, "refused", JSON.stringify(read));
  assert.equal(read.code, "SDC-AUTHORITY-UNAVAILABLE");
  assert.match(read.reason, /^unknown-registry-entry\b/u, "the reason keeps the leading word the repair tools classify on");
  assert.ok(read.reason.includes("members/native-goldfish/member-stray.7.json"), `the refusal names the entry: ${read.reason}`);
  assert.ok(read.reason.includes("pipeline.session-authority-member.v1"), `the refusal names the parsed schema: ${read.reason}`);
  writeFileSync(join(repository.commonDir, ROOT, "zz-plain.json"), canonical({ nothing: true }), { mode: 0o600 });
  rmSync(join(dir, "member-stray.7.json"));
  const plain = registry.inspectSessionAuthorityRegistryRead({ repository });
  assert.ok(plain.reason.includes("zz-plain.json") && /schema none/u.test(plain.reason), `an entry without a schema is named too: ${plain.reason}`);
}));

test("C19J-W243-2 a member published before a producer publication that fails is moved aside, and the publish temp does not stay behind", linuxOnly, () => fixture((f) => {
  const { repository } = f;
  const before = walk(repository);
  registry.setSessionAuthorityRegistryTestSeam({ rename: (from, to) => { if (producerAfterMember(repository, to)) throw eperm("rename over the producer record"); return renameSync(from, to); } });
  const prepared = dispatchOnce(f);
  registry.setSessionAuthorityRegistryTestSeam(undefined);
  assert.equal(prepared.ok, false, "the dispatch is refused when its reservation cannot be indexed");
  assert.deepEqual(unindexedMembers(repository), [], "no member record is left that the producer does not index");
  assert.deepEqual(walk(repository).filter((name) => name.includes(".tmp-")), [], "no publish temp is left behind");
  assert.deepEqual(walk(repository), before, "the registry holds exactly the files it held before the refused reservation");
  const asides = abandonedNames(repository, "-unindexed-record");
  assert.equal(asides.length, 1, "the orphan is retained aside, not deleted");
  assert.ok(readdirSync(join(repository.commonDir, ABANDONED, asides[0], "members/native-goldfish")).length === 1);
  assert.equal(registry.inspectSessionAuthorityRegistryRead({ repository }).reason?.startsWith("unknown-registry-entry") ?? false, false, "the read no longer refuses an unknown entry");
}));

test("C19J-W243-3 a rename that fails with EPERM once on the aside move is retried and the leftover still leaves the walk", linuxOnly, () => fixture((f) => {
  const { repository } = f;
  let asideFaults = 0;
  registry.setSessionAuthorityRegistryTestSeam({ rename: (from, to) => {
    if (producerAfterMember(repository, to)) throw eperm("rename over the producer record");
    if (String(to).includes(`${ABANDONED}/`) && String(to).endsWith(".json") && asideFaults < 1) { asideFaults += 1; throw eperm("rename of the orphan"); }
    return renameSync(from, to);
  } });
  const prepared = dispatchOnce(f);
  registry.setSessionAuthorityRegistryTestSeam(undefined);
  assert.equal(prepared.ok, false);
  assert.equal(asideFaults, 1, "the aside move met its EPERM");
  assert.deepEqual(unindexedMembers(repository), [], "the retry moved the orphan");
}));

test("C19J-W243-4 a leftover that cannot be moved aside is not kept silently: the refusal names it", linuxOnly, () => fixture((f) => {
  const { repository } = f;
  registry.setSessionAuthorityRegistryTestSeam({ rename: (from, to) => {
    if (producerAfterMember(repository, to) || String(to).includes(`${ABANDONED}/`)) throw eperm("rename");
    return renameSync(from, to);
  } });
  const prepared = dispatchOnce(f);
  registry.setSessionAuthorityRegistryTestSeam(undefined);
  assert.equal(prepared.ok, false);
  const [orphan] = unindexedMembers(repository);
  assert.ok(orphan, "the orphan could not be moved, so it is still there");
  assert.ok(JSON.stringify(prepared).includes(orphan), `the refusal carries the orphan's name (${orphan}): ${JSON.stringify(prepared).slice(0, 400)}`);
}));

// ---- Windows helper: a failed lock create leaves its temp ---------------------------------------------------------------------------------------
function factsOf(path) {
  const s = lstatSync(path, { bigint: true });
  if (s.isDirectory()) return [s.dev, s.ino, s.nlink, s.mode, 0, "directory", s.mtimeNs, s.ctimeNs, "directory", sha256(path)].join(":");
  return [s.dev, s.ino, s.nlink, s.mode, 0, `0:${s.size}`, s.mtimeNs, s.ctimeNs, `0:${s.birthtimeNs}`, sha256(readFileSync(path))].join(":");
}
/** The helper's documented behaviour on a lost exclusive create: the temp it wrote stays when its own cleanup loses ("Keep an unverified orphan"). */
function emulateLeavingTemp(request) {
  const { operation, path } = request;
  const answer = (facts, bytes, committed) => ({ ok: true, facts, bytes, committed });
  try {
    if (["inspect", "ancestor", "ancestor-above-root"].includes(operation)) return answer(factsOf(path), null, false);
    if (operation === "read" || operation === "read-source") return answer(factsOf(path), readFileSync(path).toString("base64"), false);
    if (operation === "publish") {
      if (request.expectedSha256 === null && existsSync(path)) {
        writeFileSync(join(dirname(path), `.authority-${randomBytes(16).toString("hex")}.tmp`), Buffer.from(request.bytes, "base64"), { mode: 0o600 });
        return { ok: false, code: "WIN-AUTH-EXCLUSIVE-CREATE", committed: false };
      }
      writeFileSync(path, Buffer.from(request.bytes, "base64"), { mode: 0o600 });
      return answer(factsOf(path), null, true);
    }
    if (operation === "remove") { rmSync(path); return answer("removed", null, true); }
    if (operation === "create-directory") { mkdirSync(path, { mode: 0o700 }); return answer(factsOf(path), null, true); }
  } catch { return { ok: false, code: "WIN-AUTH-IO", committed: false }; }
  return { ok: false, code: "WIN-AUTH-OPERATION", committed: false };
}

test("C19J-W243-5 a Windows lock create that fails leaves no helper temp in the registry root", linuxOnly, () => fixture(({ repository }) => {
  const own = observeLinuxProcess(process.pid);
  const holder = { schema: "pipeline.session-authority-lock.v2", repositorySha256: "a".repeat(64), nonce: "d".repeat(64), owner: { pid: process.pid, hostSha256: sha256(hostname()), process: { start: own.start, bootSha256: own.bootSha256 }, acquiredAt: new Date().toISOString() } };
  const lockFile = join(repository.commonDir, ROOT, "registry.lock");
  writeFileSync(lockFile, canonical(holder), { mode: 0o600, flag: "wx" });
  const spawn = (_executable, _args, options) => ({ status: 0, signal: null, stderr: "", stdout: JSON.stringify(emulateLeavingTemp(JSON.parse(options.input))) });
  const previous = process.env.PIPELINE_AUTHORITY_NO_MEMO;
  process.env.PIPELINE_AUTHORITY_NO_MEMO = "1";
  backend.setWindowsOwnedAuthorityBackendTestSeam({ platform: "win32", spawn });
  backend.resetWindowsOwnedAuthorityBackendMemo();
  try {
    registry.setSessionAuthorityRegistryTestSeam({ platform: "win32" });
    assert.throws(() => enter(repository), (error) => error.code === "SDC-LOCK-HELD", "the holder is alive, so the entry waits and is refused");
    const temps = readdirSync(join(repository.commonDir, ROOT)).filter((name) => /^\.authority-.*\.tmp$/u.test(name));
    assert.deepEqual(temps, [], "the helper temps of the lost creates were removed by the writer that made them");
  } finally {
    registry.setSessionAuthorityRegistryTestSeam(undefined);
    backend.setWindowsOwnedAuthorityBackendTestSeam(undefined);
    backend.resetWindowsOwnedAuthorityBackendMemo();
    if (previous === undefined) delete process.env.PIPELINE_AUTHORITY_NO_MEMO; else process.env.PIPELINE_AUTHORITY_NO_MEMO = previous;
  }
}));

test("C19J-W243-6 a move-aside that faults part-way puts every moved entry back", linuxOnly, () => fixture(({ repository }) => {
  const before = walk(repository);
  registry.setSessionAuthorityRegistryTestSeam({ rename: (from, to) => {
    if (String(to).includes(`${ABANDONED}/`) && String(to).endsWith("-repair-move-aside/producers")) throw eperm("rename of producers");
    return renameSync(from, to);
  } });
  try {
    assert.throws(() => registry.moveSessionAuthorityRegistryAside({ repository, reason: "fixture" }), (error) => error.code === "EPERM");
  } finally { registry.setSessionAuthorityRegistryTestSeam(undefined); }
  assert.deepEqual(walk(repository), before, "every entry is back where it was");
  assert.equal(registry.inspectSessionAuthorityRegistryRead({ repository }).status, "readable");
}));

test("C34-NGSP9D an advance or release whose producer update faults after publishing the next member revision restores the member preimage instead of stranding reference-preimage-changed", linuxOnly, async () => {
  const { finalizeNativeGoldfishHostReturn } = await import("./native-goldfish-host-finalizer.mjs");
  return fixture(({ root, repository, original }) => {
    const runtime = createControlledMethodRuntimeFixture({ repository, fixtureRoot: join(repository.commonDir, "agent-pipeline/controlled-method-fixtures/ngsp9d-course"), sessionId: "ngsp9d-course-owner" });
    const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: "ITEM-AC-1", itemId: "AC-1", criterionLocator: original.criterionLocator, checks: [{ id: "criterion-one", path: "src/change.test.mjs", dependencies: ["src/change.mjs", "src/change.test.mjs"] }] };
    const binding = { schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: "DELIVER-AC-1", candidateCommit: original.candidate.commit, candidateTree: original.candidate.tree, runner: "claude", role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor", model: "sonnet", effort: "medium", rulesetSha: "c".repeat(64), allowedPaths: ["src/change.mjs"], itemDelivery,
      criticDecision: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
    const input = { cwd: root, session_id: "native-session-one", tool_name: "Task", tool_use_id: "native-tool-one", tool_input: { subagent_type: "pipeline-core:goldfish-implementor", prompt: hostPrompt(binding), run_in_background: false } };
    const prepared = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input }));
    assert.equal(prepared.ok, true, JSON.stringify(prepared));

    writeFileSync(join(root, "src/change.mjs"), "export const value='expected'; // C34-NGSP9D\n");
    const returned = { ...input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: binding.model, content: [{ type: "text", text: JSON.stringify({
      schema: "pipeline.native-goldfish-host-return.v1", dispatchId: "DELIVER-AC-1", candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "Delivered.", changedPaths: ["src/change.mjs"],
    }) }] } };

    // Fault producer publication once with domain-membership-race during completeNativeGoldfishAuthority
    // (after member-<id>.1.json was overwritten on disk with revision 2, before producers/native-goldfish.json saved).
    // Without preimage rollback, the immediate retry hit SDC-AUTHORITY-CAS reference-preimage-changed and livelocked.
    let faultCalls = 0;
    registry.setSessionAuthorityRegistryTestSeam({ rename: (from, to) => {
      if (faultCalls < 1 && producerAfterMember(repository, to)) {
        faultCalls += 1;
        throw Object.assign(new Error("injected sibling race"), { code: "SDC-AUTHORITY-CAS", reason: "domain-membership-race" });
      }
      return renameSync(from, to);
    } });
    const result = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: returned }));
    registry.setSessionAuthorityRegistryTestSeam(undefined);

    assert.equal(faultCalls, 1, "the producer update faulted once after overwriting member-<id>.1.json");
    assert.equal(result.status, "authored-commit-recorded", JSON.stringify(result));
    assert.equal(registry.inspectSessionAuthorityRegistryRead({ repository: inspectSignedDescriptorCustodyRepository(root) }).status, "readable");
  });
});

// C67-TN2 (AC-175, toil T37): a member-level retire for an armed member whose dispatch is settled, and a read-only inspect that tolerates a dead owner's lock.
const COMMIT_DIR = "agent-pipeline/run/native-goldfish-host-commit";
const memberOf = (repository) => {
  const producer = JSON.parse(readFileSync(join(repository.commonDir, ROOT, "producers/native-goldfish.json"), "utf8"));
  return JSON.parse(readFileSync(join(repository.commonDir, producer.members[0].memberRef.path.replace(/^\.git\//u, "")), "utf8"));
};
test("C67-TN2-1 a settled armed member is retired under the lock (released, prior record retained aside), an unmatched one is kept, and the registry still reads", linuxOnly, () => fixture((f) => {
  const prepared = dispatchOnce(f);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const armed = memberOf(f.repository);
  assert.equal(armed.phase, "armed");
  // The dispatch is settled: its pending state (and authority records) left the namespace, as the settled-pending retirement does.
  const pendingDir = join(f.repository.commonDir, COMMIT_DIR), parked = join(f.root, "parked");
  mkdirSync(parked);
  for (const name of readdirSync(pendingDir)) renameSync(join(pendingDir, name), join(parked, name));
  // A fresh process, as the repair runs: this process's native authority owner still remembers the pending state it scanned, and refuses a registry without it.
  const fresh = (expression) => {
    const script = `import * as r from ${JSON.stringify(new URL("./session-authority-registry.mjs", import.meta.url).href)}; import { inspectSignedDescriptorCustodyRepository as bind } from ${JSON.stringify(new URL("./worktree-lifecycle.mjs", import.meta.url).href)};
      const repository = bind(${JSON.stringify(f.root)}); console.log(JSON.stringify(${expression}));`;
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" }); assert.equal(run.status, 0, run.stderr); return JSON.parse(run.stdout.trim().split("\n").pop());
  };
  const retire = (members) => fresh(`r.withSessionAuthorityBoundary({ repository }, (boundary) => r.retireSettledSessionAuthorityMembers({ boundary, producerId: "native-goldfish", members: ${JSON.stringify(members)}, reason: "fixture: settled" }))`);
  const kept = retire([{ memberId: armed.memberId, bindingSha256: "0".repeat(64) }]);
  assert.deepEqual(kept.retired, [], JSON.stringify(kept));
  assert.equal(memberOf(f.repository).phase, "armed", "a member the caller does not name by its own binding is untouched");
  assert.equal(abandonedNames(f.repository, "-settled-members").length, 0);
  const done = retire([{ memberId: armed.memberId, bindingSha256: armed.bindingSha256 }]);
  assert.deepEqual(done.retired.map((row) => row.memberId), [armed.memberId], JSON.stringify(done));
  assert.equal(memberOf(f.repository).phase, "released");
  assert.equal(fresh("r.inspectSessionAuthorityRegistryRead({ repository })").status, "readable");
  const [aside] = abandonedNames(f.repository, "-settled-members");
  const note = JSON.parse(readFileSync(join(f.repository.commonDir, ABANDONED, aside, "retire.json"), "utf8"));
  assert.equal(note.candidates[0].priorMember.phase, "armed", "the retired member's prior record is retained, not lost");
  assert.deepEqual(retire([{ memberId: armed.memberId, bindingSha256: armed.bindingSha256 }]).retired, [], "a second run finds nothing to retire");
}));

test("C67-TN2-2 the read-only inspect reads past a dead owner's lock and writes nothing; a live or unjudgeable owner's lock still refuses", linuxOnly, () => fixture(({ repository }) => {
  const lock = join(repository.commonDir, ROOT, "registry.lock"), host = sha256(hostname());
  const put = (owner) => writeFileSync(lock, JSON.stringify({ schema: "pipeline.session-authority-lock.v2", repositorySha256: "a".repeat(64), nonce: "e".repeat(64), owner: { hostSha256: host, acquiredAt: new Date().toISOString(), ...owner } }), { mode: 0o600, flag: "wx" });
  const listing = () => [ROOT, ABANDONED].map((dir) => (existsSync(join(repository.commonDir, dir)) ? readdirSync(join(repository.commonDir, dir), { recursive: true }).sort() : null));
  const me = observeLinuxProcess(process.pid);
  put({ pid: process.pid, process: { start: me.start, bootSha256: me.bootSha256 } });
  assert.equal(registry.inspectSessionAuthorityRegistryRead({ repository }).status, "refused", "a live owner's lock refuses");
  rmSync(lock);
  put({ pid: process.pid, process: null });
  assert.equal(registry.inspectSessionAuthorityRegistryRead({ repository }).status, "refused", "an owner that cannot be judged refuses");
  rmSync(lock);
  const gone = spawnSync(process.execPath, ["-e", "0"]).pid;
  put({ pid: gone, process: { start: "1", bootSha256: "b".repeat(64) } });
  const before = listing();
  const read = registry.inspectSessionAuthorityRegistryRead({ repository });
  assert.equal(read.status, "readable", JSON.stringify(read));
  assert.equal(read.lock.owner, "dead"); assert.equal(read.lock.pid, gone);
  assert.match(read.lock.repair, /session-authority-repair\.mjs heal --root /u, "the dead lock is named with the heal route");
  assert.deepEqual(listing(), before, "the read took no lock and wrote nothing: the directory listing is equal before and after");
  assert.equal(existsSync(lock), true, "the dead owner's lock is left for heal");
}));

test("ADR-0128 D1: Windows private-state owner admits elevated BUILTIN\\Administrators only when isElevated and ownerIsElevatedAdminBuiltin are true; ACEs stay strict", () => {
  const base = { currentOwner: "HOST\\Tester", owner: "VORDEFINIERT\\Administratoren", reparsePoint: false, principals: ["host\\tester"], inheritedFlags: [false] };
  assert.equal(evaluateWindowsPrivateState(base).status, "insecure", "absent elevation flags fail closed");
  assert.equal(evaluateWindowsPrivateState({ ...base, isElevated: false, ownerIsElevatedAdminBuiltin: true }).status, "insecure");
  assert.equal(evaluateWindowsPrivateState({ ...base, isElevated: true, ownerIsElevatedAdminBuiltin: false }).status, "insecure");
  assert.equal(evaluateWindowsPrivateState({ ...base, isElevated: true, ownerIsElevatedAdminBuiltin: true }).status, "secure");
  assert.equal(evaluateWindowsPrivateState({ ...base, principals: ["host\\tester", "BUILTIN\\Administrators"], isElevated: true, ownerIsElevatedAdminBuiltin: true }).status, "insecure");
  const rootVerdict = { status: "secure", rootPath: "C:\\repo\\.git\\agent-pipeline" };
  assert.equal(evaluateWindowsPrivateFileUnderRoot(base, rootVerdict).status, "insecure");
  assert.equal(evaluateWindowsPrivateFileUnderRoot({ ...base, isElevated: true, ownerIsElevatedAdminBuiltin: true }, rootVerdict).status, "secure");
});

test("GF16-5: planSettledPending includes matching Codex agent-* associations with pending-codex-* so retiring leaves no native-authority-agent-unresolved", () => {
  const dir = mkdtempSync(join(nativeContractFixtureParent(), "gf16-5-settled-agent-"));
  try {
    const pendingName = `pending-codex-${"a".repeat(64)}.json`;
    const pendingBytes = JSON.stringify({ schema: "pipeline.native-goldfish-host-state.v1" });
    const pendingSha256 = createHash("sha256").update(pendingBytes).digest("hex");
    const agentName = `agent-codex-${"b".repeat(64)}.json`;
    const terminalName = `authority-terminal-${pendingSha256}.json`;
    writeFileSync(join(dir, pendingName), pendingBytes);
    writeFileSync(join(dir, terminalName), JSON.stringify({ pendingSha256 }));
    writeFileSync(join(dir, agentName), JSON.stringify({ schema: "pipeline.native-goldfish-host-agent-binding.v1", pendingFile: pendingName, pendingSha256 }));
    const planned = planSettledPending({ pendingDir: dir, reservations: [{ pending: pendingName, status: "ok", settled: "integrated", dispatchId: "D-1", sliceId: "S-1" }] });
    assert.equal(planned.kept.length, 0);
    assert.equal(planned.retire.length, 1);
    assert.deepEqual(planned.retire[0].siblings, [agentName, terminalName].sort());
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
