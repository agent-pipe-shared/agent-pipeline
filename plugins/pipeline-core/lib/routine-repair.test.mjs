// SPDX-License-Identifier: SUL-1.0
// D194 / D197: the closed routine-repair list. ONE shared table of the four kinds and the refusals, run against a real temporary git
// repository. Delegated tools (heal, slice-queue cancel, move-aside, inspect) are replaced by a recording stub because their own suites
// own their behaviour; the stop-failure-aside repair and the ledger are real.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ROUTINE_REPAIRS, classifyInspectFindings, planRoutineRepair, runRoutineRepair } from "./routine-repair.mjs";
import { runRoutineRepairCli } from "../scripts/routine-repair.mjs";
import { readDispatchRecordLiveness, readRunningDispatches } from "./dispatch-record-liveness.mjs";
import { bindNativeCodexStart, createNativeGoldfishAuthorityProducerPort, prepareNativeGoldfishHostState } from "./native-goldfish-host-state.mjs";
import { NATIVE_GOLDFISH_HOST_DIRECTIVE } from "./native-goldfish-host-return.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const CLI = fileURLToPath(new URL("../scripts/routine-repair.mjs", import.meta.url));
const scratchParent = join(here, "../../../scratch/routine-repair-fixtures");
const hex = (char, length) => char.repeat(length);

function withRepo(run) {
  mkdirSync(scratchParent, { recursive: true });
  const root = mkdtempSync(join(scratchParent, "repo-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
    return run(root, join(root, ".git", "agent-pipeline"));
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const diagDir = (ap) => join(ap, "run", "native-goldfish-host-diagnostics");
const commitDir = (ap) => join(ap, "run", "native-goldfish-host-commit");
function writeStopFailure(ap, id, dispatchId, { schema = "pipeline.native-goldfish-host-stop-failure.v1" } = {}) {
  mkdirSync(diagDir(ap), { recursive: true });
  const name = `stop-failure-${hex(id, 32)}.json`;
  writeFileSync(join(diagDir(ap), name), JSON.stringify({ schema, dispatchId, code: "NGH-STOP", observedAt: "2026-10-30T00:00:00Z" }));
  return name;
}
function writePending(ap, dispatchId, { settled = false } = {}) {
  mkdirSync(commitDir(ap), { recursive: true });
  const bytes = Buffer.from(JSON.stringify({ binding: { dispatchId } }));
  writeFileSync(join(commitDir(ap), `pending-claude-${hex("a", 64)}.json`), bytes);
  if (settled) writeFileSync(join(commitDir(ap), `authority-terminal-${createHash("sha256").update(bytes).digest("hex")}.json`), "{}");
}
function files(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => relative(dir, join(e.parentPath, e.name)));
}
const ledger = (ap) => (existsSync(join(ap, "routine-repair-ledger.jsonl")) ? readFileSync(join(ap, "routine-repair-ledger.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);

// A recording stand-in for the delegated tools.
// An array of inspect results is answered in order (the last one repeats).
function stub(inspectResult) {
  const calls = [];
  const answers = Array.isArray(inspectResult) ? [...inspectResult] : [inspectResult];
  const spawn = (script, args) => {
    calls.push({ tool: script.split(/[\\/]/u).pop(), args });
    if (args[0] === "inspect") return { status: 0, stdout: `${JSON.stringify(answers.length > 1 ? answers.shift() : answers[0])}\n`, stderr: "" };
    if (args[0] === "cancel") return { status: 0, stdout: `${JSON.stringify({ status: "ok", state: "cancelled" })}\n`, stderr: "" };
    return { status: 0, stdout: `${JSON.stringify({ status: args[0] === "heal" ? "healed" : "moved-aside", retained: ["20261030-aaaa-delegated"] })}\n`, stderr: "" };
  };
  return { calls, spawn };
}
const emptyInspect = { lock: { status: "absent" }, reservations: [], registry: { status: "present", producers: [], read: { status: "ok" } } };
const inspectWith = (producer) => ({ ...emptyInspect, registry: { status: "present", producers: [producer], read: { status: "ok" } } });
// The exact inspect of 2026-10-30 after a returned Goldfish and a heal (SAR-HEAL-INCOMPLETE): one drifted producer and the read refusal.
const driftedLive = { ...emptyInspect, registry: { status: "present", producers: [{ producerId: "onboarding-continuity", status: "ok", drifted: [], inFlight: 0 }, { producerId: "native-goldfish", status: "drifted", drifted: ["native-goldfish-host-commit"], inFlight: 1 }], read: { status: "refused", code: "SDC-AUTHORITY-CAS", reason: "native-goldfish:namespace-drift" } } };

// The ONE shared table. `expect.calls` is the delegated tool + first argv word list; `stopFailures` marks the real repair.
const TABLE = [
  { id: "heal", request: { kind: "heal", reason: "stale lock after a stopped dispatch" }, expect: { exit: 0, code: "healed", calls: [["session-authority-repair.mjs", "inspect"], ["session-authority-repair.mjs", "heal"], ["session-authority-repair.mjs", "inspect"]], retained: ["agent-pipeline/session-authority-abandoned/20261030-aaaa-delegated"] } },
  { id: "slice-cancel budget", request: { kind: "slice-cancel", sliceId: "S-1", cancelClass: "budget", started: true, reason: "budget exhausted" }, expect: { exit: 0, code: "ok", calls: [["slice-queue.mjs", "cancel"]], argvHas: ["S-1", "--class", "budget", "--started"] } },
  { id: "slice-cancel integrated-elsewhere", request: { kind: "slice-cancel", sliceId: "S-2", cancelClass: "integrated-elsewhere", reason: "landed in another commit" }, expect: { exit: 0, code: "ok", calls: [["slice-queue.mjs", "cancel"]], argvHas: ["integrated-elsewhere"] } },
  { id: "stop-failure-aside", request: { kind: "stop-failure-aside", reason: "diagnostic of a settled dispatch" }, setup: (ap) => { writeStopFailure(ap, "1", "D-1"); }, expect: { exit: 0, code: "moved-aside", calls: [], moved: 1 } },
  { id: "move-aside unknown-registry-entry", request: { kind: "move-aside", reason: "unindexed registry entry" }, inspect: inspectWith({ producerId: "p", status: "reconcile-refused", code: "SDC-AUTHORITY-UNAVAILABLE", reason: "unknown-registry-entry" }), expect: { exit: 0, code: "moved-aside", calls: [["session-authority-repair.mjs", "inspect"], ["session-authority-repair.mjs", "move-aside"]], argvHas: ["--no-goldfish-running"] } },
  { id: "D203 move-aside of a producer still reconcile-refused after heal", request: { kind: "move-aside", reason: "member drift heal did not resolve" }, inspect: inspectWith({ producerId: "native", status: "reconcile-refused", code: "native-authority-member-drift", reason: "x" }), expect: { exit: 0, code: "moved-aside", calls: [["session-authority-repair.mjs", "inspect"], ["session-authority-repair.mjs", "heal"], ["session-authority-repair.mjs", "inspect"], ["session-authority-repair.mjs", "move-aside"]], argvHas: ["--no-goldfish-running"] } },
  { id: "D203 move-aside stops after heal when heal resolved the reconcile-refused producer", request: { kind: "move-aside", reason: "member drift" }, inspect: [inspectWith({ producerId: "native", status: "reconcile-refused", code: "native-authority-member-drift", reason: "x" }), emptyInspect], expect: { exit: 0, code: "healed", calls: [["session-authority-repair.mjs", "inspect"], ["session-authority-repair.mjs", "heal"], ["session-authority-repair.mjs", "inspect"]] } },
  { id: "move-aside native-managed-unknown-native-entry", request: { kind: "move-aside", reason: "unknown native entry" }, inspect: inspectWith({ producerId: "p", status: "reconcile-refused", code: "native-managed-unknown-native-entry", reason: "x" }), expect: { exit: 0, code: "moved-aside", calls: [["session-authority-repair.mjs", "inspect"], ["session-authority-repair.mjs", "move-aside"]] } },
  // Refusals.
  { id: "refuse: kind outside the list", request: { kind: "release-lock", reason: "r" }, expect: { exit: 2, code: "RR-OUTSIDE-LIST", calls: [], nextHas: "release-lock" } },
  { id: "refuse: unknown kind", request: { kind: "delete-everything", reason: "r" }, expect: { exit: 2, code: "RR-OUTSIDE-LIST", calls: [], nextHas: "decided by the human" } },
  { id: "refuse: wrong cancel class", request: { kind: "slice-cancel", sliceId: "S-3", cancelClass: "wrong-premise", reason: "r" }, expect: { exit: 2, code: "RR-OUTSIDE-LIST", calls: [], nextHas: "slice-queue.mjs cancel" } },
  { id: "refuse: missing reason", request: { kind: "heal" }, expect: { exit: 2, code: "RR-REASON-REQUIRED", calls: [] } },
  { id: "refuse: blank reason", request: { kind: "stop-failure-aside", reason: "   " }, expect: { exit: 2, code: "RR-REASON-REQUIRED", calls: [] } },
  // QG-04 restatement (D203, live 2026-10-30): this row used a `drifted` producer as "another finding"; heal leaves exactly that state
  // after a returned Goldfish, so it now goes heal first (rows below). Intent unchanged with a finding that is outside the list.
  { id: "refuse: move-aside with another finding", request: { kind: "move-aside", reason: "r" }, inspect: inspectWith({ producerId: "p", status: "unreadable", code: "foreign-format", inFlight: 1 }), expect: { exit: 2, code: "RR-OUTSIDE-LIST", calls: [["session-authority-repair.mjs", "inspect"]], reasonHas: "producer:p" } },
  { id: "D203 move-aside of a producer still drifted after heal, with the registry read refusal it causes (live shape)", request: { kind: "move-aside", reason: "namespace drift after a returned goldfish" }, inspect: driftedLive, expect: { exit: 0, code: "moved-aside", calls: [["session-authority-repair.mjs", "inspect"], ["session-authority-repair.mjs", "heal"], ["session-authority-repair.mjs", "inspect"], ["session-authority-repair.mjs", "move-aside"]], argvHas: ["--no-goldfish-running"] } },
  { id: "refuse: a registry read refusal naming a producer that is not drifted stays outside the list", request: { kind: "move-aside", reason: "r" }, inspect: { ...driftedLive, registry: { ...driftedLive.registry, read: { status: "refused", code: "SDC-AUTHORITY-CAS", reason: "other-producer:namespace-drift" } } }, expect: { exit: 2, code: "RR-OUTSIDE-LIST", calls: [["session-authority-repair.mjs", "inspect"]] } },
  { id: "refuse: move-aside with one allowed and one other finding", request: { kind: "move-aside", reason: "r" }, inspect: { ...emptyInspect, lock: { status: "held", owner: "live" }, registry: { status: "present", producers: [{ producerId: "p", status: "reconcile-refused", reason: "unknown-registry-entry" }], read: { status: "ok" } } }, expect: { exit: 2, code: "RR-OUTSIDE-LIST", calls: [["session-authority-repair.mjs", "inspect"]] } },
  { id: "refuse: move-aside with no finding", request: { kind: "move-aside", reason: "r" }, inspect: emptyInspect, expect: { exit: 2, code: "RR-OUTSIDE-LIST", calls: [["session-authority-repair.mjs", "inspect"]] } },
];

for (const row of TABLE) {
  test(`routine repair: ${row.id}`, () => withRepo((root, ap) => {
    row.setup?.(ap);
    const before = files(ap);
    const { calls, spawn } = stub(row.inspect ?? emptyInspect);
    const { exit, result } = runRoutineRepair({ root, ...row.request }, { spawn, now: () => Date.parse("2026-10-30T12:00:00Z") });
    assert.equal(exit, row.expect.exit);
    assert.equal(result.code, row.expect.code);
    assert.deepEqual(calls.map((call) => [call.tool, call.args[0]]), row.expect.calls);
    if (row.expect.argvHas) for (const word of row.expect.argvHas) assert.ok(calls.at(-1).args.includes(word), `argv has ${word}`);
    if (row.expect.nextHas) assert.match(result.next, new RegExp(row.expect.nextHas.replace(/[.]/gu, "\\.")));
    if (row.expect.reasonHas) assert.match(result.reason, new RegExp(row.expect.reasonHas));
    if (row.expect.retained) assert.deepEqual(result.retained, row.expect.retained);
    if (row.expect.moved !== undefined) assert.equal(result.moved.length, row.expect.moved);
    // The ledger line: written for every run, with the shape D194 names and paths relative to the common dir.
    const lines = ledger(ap);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].schema, "pipeline.routine-repair-record.v1");
    assert.equal(lines[0].kind, row.request.kind);
    assert.equal(lines[0].result, row.expect.code);
    assert.equal(lines[0].at, "2026-10-30T12:00:00.000Z");
    assert.equal(lines[0].reason, row.request.reason?.trim() || null);
    assert.ok([...lines[0].moved.flatMap((m) => [m.from, m.to]), ...lines[0].retained].every((p) => !p.startsWith("/") && !p.includes(root)));
    // Nothing is ever deleted: every file that existed before still exists, in place or moved aside under its own name.
    const after = files(ap);
    for (const name of before) assert.ok(after.includes(name) || after.some((file) => file.endsWith(`/${name.split("/").pop()}`) && file.startsWith("session-authority-abandoned/")), `${name} kept`);
  }));
}

test("D203: heal names the move-aside routine as the next step when a producer is still reconcile-refused after its delegate", () => withRepo((root) => {
  const refused = inspectWith({ producerId: "native", status: "reconcile-refused", code: "native-authority-member-drift", reason: "x" });
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: stub(refused).spawn });
  assert.equal(exit, 0);
  assert.deepEqual(result.stillReconcileRefused, ["producer:native"]);
  assert.match(result.next, /routine-repair\.mjs run move-aside --no-goldfish-running/u);
  assert.match(result.next, /only when no Goldfish runs/u);
  const clean = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: stub(emptyInspect).spawn });
  assert.equal(clean.result.next, undefined);
}));

test("D203 (live 2026-10-30): a heal that ends SAR-HEAL-INCOMPLETE with a drifted producer still names the move-aside routine", () => withRepo((root) => {
  const { spawn: base } = stub(driftedLive);
  const spawn = (script, args) => (args[0] === "heal"
    ? { status: 2, stdout: `${JSON.stringify({ status: "refused", code: "SAR-HEAL-INCOMPLETE", reason: "the registry still does not read after heal: native-goldfish:namespace-drift" })}\n`, stderr: "" }
    : base(script, args));
  const { result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn });
  assert.deepEqual(result.stillReconcileRefused, ["producer:native-goldfish", "registry-read"]);
  assert.match(result.next, /routine-repair\.mjs run move-aside --no-goldfish-running/u);
}));

test("stop-failure-aside moves the record aside under session-authority-abandoned and removes it from the diagnostics directory", () => withRepo((root, ap) => {
  const name = writeStopFailure(ap, "2", "D-2");
  const { exit, result } = runRoutineRepair({ kind: "stop-failure-aside", root, reason: "r" });
  assert.equal(exit, 0);
  assert.equal(files(diagDir(ap)).length, 0);
  const moved = files(join(ap, "session-authority-abandoned"));
  assert.equal(moved.length, 1);
  assert.match(moved[0], new RegExp(`-stop-failure/${name.replace(".", "\\.")}$`));
  assert.equal(result.moved[0].from, `agent-pipeline/run/native-goldfish-host-diagnostics/${name}`.replace(/^agent-pipeline\//u, "agent-pipeline/"));
}));

test("stop-failure-aside keeps the record of a dispatch with an unsettled pending state, and moves it once settled", () => withRepo((root, ap) => {
  const name = writeStopFailure(ap, "3", "D-3");
  writePending(ap, "D-3");
  const first = runRoutineRepair({ kind: "stop-failure-aside", root, reason: "r" });
  assert.equal(first.exit, 0);
  assert.equal(first.result.code, "nothing-to-move");
  assert.match(first.result.keptStopFailures[0].reason, /unsettled pending state/u);
  assert.ok(existsSync(join(diagDir(ap), name)));
  writePending(ap, "D-3", { settled: true });
  const second = runRoutineRepair({ kind: "stop-failure-aside", root, reason: "r" });
  assert.equal(second.result.code, "moved-aside");
  assert.ok(!existsSync(join(diagDir(ap), name)));
  assert.equal(ledger(ap).length, 2);
}));

test("stop-failure-aside never moves a symlink or a record of another schema", () => withRepo((root, ap) => {
  mkdirSync(diagDir(ap), { recursive: true });
  const target = join(root, "target.json");
  writeFileSync(target, JSON.stringify({ schema: "pipeline.native-goldfish-host-stop-failure.v1", dispatchId: "D-4" }));
  symlinkSync(target, join(diagDir(ap), `stop-failure-${hex("4", 32)}.json`));
  writeStopFailure(ap, "5", "D-5", { schema: "something.else.v1" });
  writeFileSync(join(diagDir(ap), `stop-failure-${hex("6", 32)}.json`), "{ not json");
  const { exit, result } = runRoutineRepair({ kind: "stop-failure-aside", root, reason: "r" });
  assert.equal(exit, 0);
  assert.equal(result.code, "nothing-to-move");
  assert.equal(result.keptStopFailures.length, 3);
  assert.equal(files(diagDir(ap)).length, 3);
  assert.ok(existsSync(target));
  assert.equal(result.retained.length, 3);
}));

// W7: a pending state as the host writes it: the name carries a key digest, not the sha256 of the bytes; the terminal and integration
// siblings carry the sha256 of the pending bytes. The reservation row is the one session-authority-repair inspect would report.
function writeNamedPending(ap, dispatchId, { terminal = false, integration = false } = {}) {
  mkdirSync(commitDir(ap), { recursive: true });
  const bytes = Buffer.from(JSON.stringify({ binding: { dispatchId }, delivery: { sliceId: dispatchId, itemId: "I-1" } }));
  const digest = createHash("sha256").update(bytes).digest("hex");
  const name = `pending-claude-${createHash("sha256").update(`key:${dispatchId}`).digest("hex")}.json`;
  writeFileSync(join(commitDir(ap), name), bytes);
  const siblings = [];
  if (terminal) { siblings.push(`authority-terminal-${digest}.json`); writeFileSync(join(commitDir(ap), siblings.at(-1)), "{}"); }
  if (integration) { siblings.push(`authority-integration-${digest}.json`); writeFileSync(join(commitDir(ap), siblings.at(-1)), "{}"); }
  return { name, digest, siblings, dispatchId };
}
const rowOf = (pending, settled) => ({ pending: pending.name, sliceId: pending.dispatchId, dispatchId: pending.dispatchId, settled });
const inspectRows = (...reservations) => ({ ...emptyInspect, reservations });
const SETTLED_DEPS = { now: () => Date.parse("2026-10-30T12:00:00Z") };

test("settled-pending-aside moves the stop-failure record of a retired dispatch into the same aside directory and keeps the one of an unsettled dispatch", () => withRepo((root, ap) => {
  const retired = writeNamedPending(ap, "D-A", { terminal: true });
  const ready = writeNamedPending(ap, "D-C");
  const moved = writeStopFailure(ap, "1", "D-A");
  const kept = writeStopFailure(ap, "2", "D-C");
  const { exit, result } = runRoutineRepair({ kind: "settled-pending-aside", root, reason: "r" }, { spawn: stub(inspectRows(rowOf(retired, "integrated-by-commit"), rowOf(ready, null))).spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.ok(!existsSync(join(diagDir(ap), moved)) && existsSync(join(diagDir(ap), kept)));
  assert.deepEqual(result.retiredStopFailures.map((row) => row.dispatchId), ["D-A"]);
  assert.match(result.keptStopFailures[0].reason, /unsettled pending state/u);
  const aside = files(join(ap, "session-authority-abandoned"));
  assert.equal(new Set(aside.map((file) => file.split("/")[0])).size, 1, "one aside directory");
  assert.ok(aside.every((file) => file.split("/")[0].endsWith("-settled-pending")));
  assert.ok(aside.some((file) => file.endsWith(`/${moved}`)));
}));

test("settled-pending-aside moves settled pending states with their terminal and integration siblings, keeps the rest with reasons, and moves the stop-failure record of a retired dispatch only", () => withRepo((root, ap) => {
  const byCommit = writeNamedPending(ap, "D-A", { terminal: true, integration: true });
  const cancelled = writeNamedPending(ap, "D-B");
  const ready = writeNamedPending(ap, "D-C");
  const unreadable = { name: `pending-claude-${hex("c", 64)}.json` };
  writeFileSync(join(commitDir(ap), unreadable.name), "{ not json");
  const target = join(root, "elsewhere.json");
  writeFileSync(target, "{}");
  const linkName = `pending-codex-${hex("d", 64)}.json`;
  symlinkSync(target, join(commitDir(ap), linkName));
  const { calls, spawn } = stub(inspectRows(rowOf(byCommit, "integrated-by-commit"), rowOf(cancelled, "cancelled"), rowOf(ready, null),
    { pending: unreadable.name, status: "unreadable", reason: "bad json" }, { pending: linkName, sliceId: "D-L", dispatchId: "D-L", settled: "integrated-by-commit" }));
  const { exit, result } = runRoutineRepair({ kind: "settled-pending-aside", root, reason: "retire settled pending states" }, { spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.equal(result.code, "moved-aside");
  assert.deepEqual(calls.map((call) => call.args[0]), ["inspect"]);
  const left = readdirSync(commitDir(ap)).sort();
  assert.ok(!left.includes(byCommit.name) && !left.includes(cancelled.name));
  for (const sibling of byCommit.siblings) assert.ok(!left.includes(sibling), sibling);
  for (const name of [ready.name, unreadable.name, linkName]) assert.ok(left.includes(name), name);
  assert.deepEqual(result.retiredPending.map((row) => row.name).sort(), [byCommit.name, cancelled.name].sort());
  assert.deepEqual(result.keptPending.map((row) => row.name).sort(), [linkName, ready.name, unreadable.name].sort());
  assert.ok(result.keptPending.every((row) => typeof row.reason === "string" && row.reason !== ""));
  const aside = files(join(ap, "session-authority-abandoned"));
  for (const name of [byCommit.name, cancelled.name, ...byCommit.siblings]) assert.ok(aside.some((file) => file.endsWith(`-settled-pending/${name}`)), name);
  assert.ok(existsSync(target));
  assert.equal(ledger(ap).length, 1);
  assert.equal(ledger(ap)[0].kind, "settled-pending-aside");
  // A replay with nothing settled left moves nothing.
  const again = runRoutineRepair({ kind: "settled-pending-aside", root, reason: "again" }, { spawn: stub(inspectRows(rowOf(ready, null))).spawn, ...SETTLED_DEPS });
  assert.equal(again.exit, 0);
  assert.equal(again.result.code, "nothing-to-move");
  assert.equal(again.result.moved.length, 0);
}));

test("settled-pending-aside keeps dispatch id, slice id and integrating commit of every moved pending state in its result and its ledger line", () => withRepo((root, ap) => {
  const byCommit = writeNamedPending(ap, "D-K", { terminal: true });
  const cancelled = writeNamedPending(ap, "D-N");
  const commit = hex("a", 40);
  const rows = [{ ...rowOf(byCommit, "integrated-by-commit"), sliceId: "SLICE-K", commit }, { ...rowOf(cancelled, "cancelled"), sliceId: "SLICE-N", commit: null }];
  const { exit, result } = runRoutineRepair({ kind: "settled-pending-aside", root, reason: "r" }, { spawn: stub(inspectRows(...rows)).spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  const pointer = (row) => ({ dispatchId: row.dispatchId, sliceId: row.sliceId, commit: row.commit });
  const byName = (list, name) => list.find((row) => row.name === name);
  assert.deepEqual(pointer(byName(result.retiredPending, byCommit.name)), { dispatchId: "D-K", sliceId: "SLICE-K", commit });
  assert.deepEqual(pointer(byName(result.retiredPending, cancelled.name)), { dispatchId: "D-N", sliceId: "SLICE-N", commit: null });
  const line = ledger(ap)[0];
  assert.equal(line.schema, "pipeline.routine-repair-record.v1");
  assert.deepEqual(byName(line.retiredPending, byCommit.name), { name: byCommit.name, settled: "integrated-by-commit", dispatchId: "D-K", sliceId: "SLICE-K", commit });
  assert.equal(byName(line.retiredPending, cancelled.name).commit, null);
  assert.match(byName(line.retiredPending, byCommit.name).commit, /^[0-9a-f]{40}$/u);
}));

test("settled-pending-aside keys the siblings by the sha256 of the pending bytes, never by the key digest in the pending name", () => withRepo((root, ap) => {
  const pending = writeNamedPending(ap, "D-M", { terminal: true });
  const nameDigest = /^pending-claude-([a-f0-9]{64})\.json$/u.exec(pending.name)[1];
  assert.notEqual(nameDigest, pending.digest);
  const foreign = `authority-terminal-${nameDigest}.json`;
  writeFileSync(join(commitDir(ap), foreign), "{}");
  const { exit, result } = runRoutineRepair({ kind: "settled-pending-aside", root, reason: "r" }, { spawn: stub(inspectRows(rowOf(pending, "integrated"))).spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(result.retiredPending.map((row) => row.name), [pending.name]);
  const left = readdirSync(commitDir(ap));
  assert.ok(!left.includes(pending.name) && !left.includes(pending.siblings[0]));
  assert.ok(left.includes(foreign), "a sibling named by the key digest stays");
}));

// 2026-10-30, live: heal moved only the terminal and integration records of 246 settled pending states and left their scope,
// checkpoint and recheck records behind; the host state reader then refused every dispatch with native-authority-orphan-prefix.
// The assertion is the reader's own condition: every authority record left names the sha256 of a pending file still present.
test("settled-pending-aside moves every authority record of a retired pending state and every orphaned one, so no authority record names a missing pending file", () => withRepo((root, ap) => {
  const record = (name, pendingSha256, extra = {}) => writeFileSync(join(commitDir(ap), name), JSON.stringify({ pendingSha256, ...extra }));
  const settled = writeNamedPending(ap, "D-S");
  const live = writeNamedPending(ap, "D-L");
  const settledKinds = [`authority-terminal-${settled.digest}.json`, `authority-integration-${settled.digest}.json`, `authority-check-${settled.digest}.json`,
    `authority-scope-${settled.digest}-1.json`, `authority-scope-${settled.digest}-2.json`, `authority-checkpoint-${settled.digest}-1.json`, `authority-recheck-${settled.digest}-1.json`];
  for (const name of settledKinds) record(name, settled.digest);
  const liveKinds = [`authority-scope-${live.digest}-1.json`, `authority-checkpoint-${live.digest}-1.json`];
  for (const name of liveKinds) record(name, live.digest);
  const gone = hex("e", 64);
  const orphans = [`authority-scope-${gone}-1.json`, `authority-recheck-${gone}-3.json`];
  for (const name of orphans) record(name, gone);
  writeFileSync(join(commitDir(ap), `authority-scope-${hex("f", 64)}-1.json`), "{ not json");
  const { exit, result } = runRoutineRepair({ kind: "settled-pending-aside", root, reason: "r" }, { spawn: stub(inspectRows(rowOf(settled, "integrated-by-commit"), rowOf(live, null))).spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  const left = readdirSync(commitDir(ap)).sort();
  for (const name of [settled.name, ...settledKinds, ...orphans]) assert.ok(!left.includes(name), `${name} left`);
  for (const name of [live.name, ...liveKinds]) assert.ok(left.includes(name), `${name} moved`);
  assert.deepEqual(result.retiredPending[0].siblings.sort(), [...settledKinds].sort());
  assert.deepEqual(result.retiredOrphanAuthority.map((row) => row.name).sort(), [...orphans].sort());
  assert.deepEqual(result.keptOrphanAuthority.map((row) => row.name), [`authority-scope-${hex("f", 64)}-1.json`], "an unreadable record is kept, never guessed");
  const present = new Set(left.filter((name) => name.startsWith("pending-")).map((name) => createHash("sha256").update(readFileSync(join(commitDir(ap), name))).digest("hex")));
  for (const name of left.filter((entry) => entry.startsWith("authority-"))) {
    let sha = null;
    try { sha = JSON.parse(readFileSync(join(commitDir(ap), name), "utf8")).pendingSha256; } catch { continue; }
    assert.ok(present.has(sha), `${name} names a missing pending file`);
  }
  const aside = files(join(ap, "session-authority-abandoned"));
  for (const name of [...settledKinds, ...orphans]) assert.ok(aside.some((file) => file.endsWith(`-settled-pending/${name}`)), `${name} retained aside`);
}));

test("heal also moves orphaned authority records when no pending state is settled", () => withRepo((root, ap) => {
  mkdirSync(commitDir(ap), { recursive: true });
  const gone = hex("a", 64);
  writeFileSync(join(commitDir(ap), `authority-checkpoint-${gone}-1.json`), JSON.stringify({ pendingSha256: gone }));
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: stub(emptyInspect).spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(result.settledPending.retiredOrphanAuthority.map((row) => row.name), [`authority-checkpoint-${gone}-1.json`]);
  assert.deepEqual(readdirSync(commitDir(ap)), []);
}));

// Live 2026-11-08 (Codex greenfield): a Codex agent association names its pending file. Heal retired the pending file of the integrated first
// worker and left the association, so the host state reader refused every further dispatch with native-authority-agent-unresolved, and neither
// heal nor move-aside cleared it. The association leaves with the pending file, and one already stranded leaves on the next heal.
test("C21: heal retires the Codex agent association of a retired pending state and one already stranded, and keeps a live or unreadable one", () => withRepo((root, ap) => {
  const association = (seed, pendingFile) => {
    const name = `agent-codex-${hex(seed, 64)}.json`;
    writeFileSync(join(commitDir(ap), name), JSON.stringify({ runner: "codex", pendingFile }));
    return name;
  };
  const settled = writeNamedPending(ap, "D-S");
  const live = writeNamedPending(ap, "D-L");
  const ofSettled = association("1", settled.name);
  const ofLive = association("2", live.name);
  const stranded = association("3", `pending-codex-${hex("9", 64)}.json`);
  const unreadable = `agent-codex-${hex("4", 64)}.json`;
  writeFileSync(join(commitDir(ap), unreadable), "{ not json");
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: stub(inspectRows(rowOf(settled, "integrated"), rowOf(live, null))).spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  const left = readdirSync(commitDir(ap)).sort();
  for (const name of [settled.name, ofSettled, stranded]) assert.ok(!left.includes(name), `${name} left`);
  for (const name of [live.name, ofLive, unreadable]) assert.ok(left.includes(name), `${name} moved`);
  // C77 W2-5 (agentSiblingOf in settled-pending-plan.mjs): ofSettled retires with its settled pending state as a sibling; stranded leaves as an orphan.
  assert.ok(result.settledPending.retiredPending.some((row) => row.name === settled.name && row.siblings.includes(ofSettled)), JSON.stringify(result.settledPending.retiredPending));
  assert.deepEqual(result.settledPending.retiredOrphanAuthority.map((row) => row.name), [stranded]);
  assert.deepEqual(result.settledPending.keptOrphanAuthority.map((row) => row.name), [unreadable], "an unreadable association is kept, never guessed");
  const aside = files(join(ap, "session-authority-abandoned"));
  for (const name of [ofSettled, stranded]) assert.ok(aside.some((file) => file.endsWith(`-settled-pending/${name}`)), `${name} retained aside`);
}));

// The chain of that live refusal against the real owner: a real Codex start writes the association, the pending file leaves, the reader of every
// registry path refuses, a real heal retires the association and the same reader reads again.
test("C21 chain: a stranded Codex association refuses the real authority reader, and a real heal clears it", () => withRepo((root, ap) => {
  const commit = "a".repeat(40), tree = "b".repeat(40), session = "session-c21";
  const dependencies = { git: (_root, args) => (args.at(-1) === "HEAD^{commit}" ? commit : tree), resolveCommonDir: () => join(root, ".git"),
    captureBaseline: ({ root: candidateRoot, candidateCommit, resultPath }) => ({ ok: true, baseline: { schema: "pipeline.agy-host-commit-baseline.v1", root: candidateRoot, candidateCommit, resultPath, untracked: [] } }) };
  const binding = { schema: "pipeline.native-goldfish-host-briefing.v2", dispatchId: "TASK-C21", candidateCommit: commit, candidateTree: tree, runner: "codex",
    role: "pipeline-core:goldfish-implementor", nativeAgentType: "worker", model: "gpt-6-luna", effort: "high", rulesetSha: "c".repeat(64), allowedPaths: ["src/change.mjs"],
    criticDecision: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
      diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
  const message = `<!-- pipeline-native-goldfish-host-commit:v2\n${JSON.stringify(binding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}`;
  const prepared = prepareNativeGoldfishHostState({ root, runner: "codex", input: { cwd: root, session_id: session, tool_name: "spawn_agent", tool_use_id: "tool-c21", tool_input: { agent_type: "worker", message } } }, dependencies);
  assert.equal(prepared.ok, true, prepared.code);
  const started = bindNativeCodexStart({ commonDir: join(root, ".git"), input: { hook_event_name: "SubagentStart", session_id: session, agent_id: "child-c21", agent_type: "worker", model: binding.model } });
  assert.equal(started.ok, true, started.code);
  const pendingFile = readdirSync(commitDir(ap)).find((name) => name.startsWith("pending-codex-"));
  renameSync(join(commitDir(ap), pendingFile), join(ap, "moved-by-the-earlier-heal.json"));
  const readBaseline = () => createNativeGoldfishAuthorityProducerPort({ repository: inspectSignedDescriptorCustodyRepository(root) }).readBaseline();
  assert.throws(readBaseline, (error) => /native-authority-agent-unresolved/u.test(`${error.reason} ${error.message}`));
  const { result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, SETTLED_DEPS);
  assert.ok(result.settledPending.retiredOrphanAuthority.some((row) => row.pendingFile === pendingFile), JSON.stringify(result));
  assert.deepEqual(readdirSync(commitDir(ap)).filter((name) => name.startsWith("agent-codex-")), []);
  assert.doesNotThrow(readBaseline);
}));

test("settled-pending-aside is refused without a reason and when inspect does not report", () => withRepo((root) => {
  assert.equal(runRoutineRepair({ kind: "settled-pending-aside", root }, { spawn: stub(emptyInspect).spawn }).result.code, "RR-REASON-REQUIRED");
  const failing = runRoutineRepair({ kind: "settled-pending-aside", root, reason: "r" }, { spawn: () => ({ status: 1, stdout: "", stderr: "x" }) });
  assert.equal(failing.exit, 2);
  assert.equal(failing.result.code, "RR-INSPECT-FAILED");
}));

test("heal retires settled pending states before its delegate runs, and reports them in its record", () => withRepo((root, ap) => {
  const settled = writeNamedPending(ap, "D-H", { terminal: true });
  const ready = writeNamedPending(ap, "D-R");
  const { calls, spawn } = stub(inspectRows(rowOf(settled, "integrated-by-commit"), rowOf(ready, null)));
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(calls.map((call) => call.args[0]), ["inspect", "heal", "inspect"], "inspect, heal, then the D203 check");
  assert.deepEqual(result.settledPending.retiredPending.map((row) => row.name), [settled.name]);
  assert.deepEqual(result.settledPending.keptPending.map((row) => row.name), [ready.name]);
  assert.ok(!existsSync(join(commitDir(ap), settled.name)) && existsSync(join(commitDir(ap), ready.name)));
}));

const driftedIdle = { ...driftedLive, registry: { ...driftedLive.registry, producers: driftedLive.registry.producers.map((row) => ({ ...row, inFlight: 0 })) } };
// AC-127 / C19: while any producer reports a bound member armed or running, heal does not retire the settled pending states and
// stop-failure records of OTHER dispatches (the 2026-11-02 namespace drift that blocked the next dispatch); it reports them deferred.
const armedProducer = { producerId: "native-goldfish", status: "ok", drifted: [], inFlight: 1 };
const idleProducer = { ...armedProducer, inFlight: 0 };
const withProducer = (producer, ...reservations) => ({ ...emptyInspect, reservations, registry: { status: "present", producers: [producer], read: { status: "ok" } } });

test("C19: heal with a member armed leaves the settled pending states and stop-failure records in place and reports them deferred; a later heal with nothing armed retires them", () => withRepo((root, ap) => {
  const settled = writeNamedPending(ap, "D-DONE", { terminal: true });
  const stopName = writeStopFailure(ap, "5", "D-DONE");
  const armed = stub(withProducer(armedProducer, rowOf(settled, "integrated-by-commit")));
  const first = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: armed.spawn, ...SETTLED_DEPS });
  assert.equal(first.exit, 0, JSON.stringify(first.result));
  assert.deepEqual(armed.calls.map((call) => call.args[0]), ["inspect", "heal", "inspect"]);
  assert.ok(existsSync(join(commitDir(ap), settled.name)) && existsSync(join(commitDir(ap), settled.siblings[0])), "the settled pending state stays");
  assert.ok(existsSync(join(diagDir(ap), stopName)), "the stop-failure record stays");
  assert.deepEqual(files(join(ap, "session-authority-abandoned")), [], "nothing moved aside by the retirement");
  assert.equal(first.result.settledPending.retiredPending, undefined);
  assert.equal(first.result.settledPending.deferred.count, 2);
  assert.match(first.result.settledPending.deferred.reason, /armed or running/u);
  assert.match(first.result.settledPending.deferred.reason, /run heal again/u);
  // Never fully blocking: a member whose dispatch ended without a release stays armed for ever and heal never un-arms it, so "run heal again
  // when nothing is armed" alone would never come true. The deferral also names the one way out for the case that no Goldfish runs.
  // C19K-W248 (QG-04, restated in place): the way out is now heal's own --no-goldfish-running form, an agent step (PO 2026-11-06).
  assert.match(first.result.settledPending.deferred.reason, /run this, an agent step needing no human: node .*routine-repair\.mjs run heal --no-goldfish-running --root <root> --reason "<why>"/u);
  assert.match(first.result.settledPending.deferred.next, /routine-repair\.mjs run heal --no-goldfish-running/u);
  const idle = stub(withProducer(idleProducer, rowOf(settled, "integrated-by-commit")));
  const second = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: idle.spawn, ...SETTLED_DEPS });
  assert.equal(second.exit, 0, JSON.stringify(second.result));
  assert.equal(second.result.settledPending.deferred, undefined);
  assert.deepEqual(second.result.settledPending.retiredPending.map((row) => row.name), [settled.name]);
  assert.ok(!existsSync(join(commitDir(ap), settled.name)) && !existsSync(join(diagDir(ap), stopName)));
}));

test("C19K-W248-1: heal --no-goldfish-running with a member left armed moves the registry aside, then retires the settled pending states and heals", () => withRepo((root, ap) => {
  const settled = writeNamedPending(ap, "D-STALE", { terminal: true });
  const stopName = writeStopFailure(ap, "6", "D-STALE");
  const armed = stub(withProducer(armedProducer, rowOf(settled, "integrated-by-commit")));
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r", noGoldfishRunning: true }, { spawn: armed.spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(armed.calls.map((call) => call.args[0]), ["inspect", "move-aside", "inspect", "heal", "inspect"]);
  assert.ok(armed.calls[1].args.includes("--no-goldfish-running"));
  assert.equal(result.settledPending.deferred, undefined);
  assert.equal(result.settledPending.staleMemberMoveAside.code, "moved-aside");
  assert.deepEqual(result.settledPending.retiredPending.map((row) => row.name), [settled.name]);
  assert.ok(!existsSync(join(commitDir(ap), settled.name)) && !existsSync(join(diagDir(ap), stopName)));
}));

test("C19K-W248-2: without --no-goldfish-running heal still defers and moves nothing aside (a running Goldfish is never disturbed)", () => withRepo((root, ap) => {
  const settled = writeNamedPending(ap, "D-LIVE", { terminal: true });
  const armed = stub(withProducer(armedProducer, rowOf(settled, "integrated-by-commit")));
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: armed.spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.ok(!armed.calls.some((call) => call.args[0] === "move-aside"));
  assert.match(result.settledPending.deferred.next, /run heal --no-goldfish-running/u);
  assert.ok(existsSync(join(commitDir(ap), settled.name)));
}));

// C30J-J4 (SM-9, PO tile E1-5, AC-112): heal derives "nothing is in flight" from what inspect reports: every in-flight member is a native-goldfish
// member that maps (by its binding digest) to one reservation whose dispatch record is judged `gone` (its owner process is dead), and no record is
// judged `alive`. The hand-given --no-goldfish-running stays the fallback for every case without that proof. Written before the production edit.
const BINDING = "b".repeat(64);
const memberOf = (producerId = "native-goldfish", extra = {}) => ({ ...armedProducer, producerId, inFlightMembers: [{ memberId: "member-1", phase: "armed", bindingSha256: BINDING }], ...extra });
const judged = (settled, state, records, producer = memberOf()) => ({ ...withProducer(producer, { ...rowOf(settled, state), bindingSha256: BINDING }), liveness: { records } });
const healDeferred = (result) => assert.match(result.settledPending.deferred.reason, /run this, an agent step needing no human: node .*routine-repair\.mjs run heal --no-goldfish-running/u);

test("C30J-J4: a member left armed whose dispatch record is judged gone is proven not in flight: heal moves the stale registry aside and retires, without the flag", () => withRepo((root, ap) => {
  const settled = writeNamedPending(ap, "D-DEAD", { terminal: true });
  const armed = stub(judged(settled, "integrated-by-commit", [{ taskId: "D-DEAD", verdict: "gone" }]));
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: armed.spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(armed.calls.map((call) => call.args[0]), ["inspect", "move-aside", "inspect", "heal", "inspect"]);
  assert.equal(result.settledPending.deferred, undefined);
  assert.equal(result.settledPending.staleMemberMoveAside.code, "moved-aside");
  assert.deepEqual(result.settledPending.staleMemberMoveAside.proof, [{ memberId: "member-1", dispatchId: "D-DEAD", verdict: "gone" }]);
  assert.deepEqual(result.settledPending.retiredPending.map((row) => row.name), [settled.name]);
}));

test("C30J-J4 KEEP: a record judged alive beats any reservation (a Goldfish that committed by itself may still run), so heal defers and moves nothing aside", () => withRepo((root, ap) => {
  const settled = writeNamedPending(ap, "D-LIVE2", { terminal: true });
  for (const state of ["integrated-by-commit", "integrated", "cancelled", null]) {
    const armed = stub(judged(settled, state, [{ taskId: "D-LIVE2", verdict: "alive" }]));
    const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: armed.spawn, ...SETTLED_DEPS });
    assert.equal(exit, 0, JSON.stringify(result));
    assert.ok(!armed.calls.some((call) => call.args[0] === "move-aside"), `${state}: never proven not in flight`);
    healDeferred(result); assert.match(result.settledPending.deferred.reason, /Not proven that nothing is in flight \(the dispatch record of D-LIVE2 is judged alive, not gone\)/u);
    assert.ok(existsSync(join(commitDir(ap), settled.name)));
  }
}));

test("C30J-J4 KEEP: unjudgeable, an absent record, another alive record, a member of another producer or an unlisted member never prove; the flag stays the fallback", () => withRepo((root, ap) => {
  const settled = writeNamedPending(ap, "D-OPEN", { terminal: true });
  const gone = [{ taskId: "D-OPEN", verdict: "gone" }];
  const cases = [
    ["unjudgeable", judged(settled, "integrated-by-commit", [{ taskId: "D-OPEN", verdict: "unjudgeable" }])],
    ["no open record", judged(settled, "integrated-by-commit", [])],
    ["no liveness reported", { ...judged(settled, "integrated-by-commit", gone), liveness: undefined }],
    ["another record alive", judged(settled, "integrated-by-commit", [...gone, { taskId: "D-OTHER", verdict: "alive" }])],
    ["another record unjudgeable (A7-1: it counts as running)", judged(settled, "integrated-by-commit", [...gone, { taskId: "D-OTHER", verdict: "unjudgeable" }])],
    ["an unsettled reservation with no listed member", { ...judged(settled, "integrated-by-commit", gone), reservations: [{ ...rowOf(settled, "integrated-by-commit"), bindingSha256: BINDING }, { pending: "pending-claude-x.json", sliceId: "S-X", dispatchId: "D-X", settled: null, bindingSha256: "d".repeat(64) }] }],
    ["an unreadable reservation", { ...judged(settled, "integrated-by-commit", gone), reservations: [{ ...rowOf(settled, "integrated-by-commit"), bindingSha256: BINDING }, { pending: "pending-claude-y.json", status: "unreadable", reason: "x" }] }],
    ["member of another producer", judged(settled, "integrated-by-commit", gone, memberOf("onboarding-continuity"))],
    ["member not listed", judged(settled, "integrated-by-commit", gone, memberOf("native-goldfish", { inFlight: 2 }))],
    ["member maps to no reservation", { ...judged(settled, "integrated-by-commit", gone), reservations: [{ ...rowOf(settled, null), bindingSha256: "c".repeat(64) }] }],
  ];
  for (const [label, inspect] of cases) {
    const armed = stub(inspect);
    const { result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: armed.spawn, ...SETTLED_DEPS });
    assert.ok(!armed.calls.some((call) => call.args[0] === "move-aside"), label);
    healDeferred(result);
    assert.ok(existsSync(join(commitDir(ap), settled.name)), label);
  }
  const asserted = stub(judged(settled, "integrated-by-commit", [{ taskId: "D-OPEN", verdict: "alive" }]));
  const forced = runRoutineRepair({ kind: "heal", root, reason: "r", noGoldfishRunning: true }, { spawn: asserted.spawn, ...SETTLED_DEPS });
  assert.equal(forced.result.settledPending.staleMemberMoveAside.code, "moved-aside", "the hand-given assertion still works as before");
}));

test("C19K-W248-3: move-aside is not refused for an open item reservation, and a member left armed with nothing else wrong is moved aside", () => withRepo((root) => {
  const open = { pending: "pending-claude-x.json", sliceId: "S-OPEN", queueState: "ready", settled: null, commit: null };
  const armed = stub(withProducer(armedProducer, open));
  const { exit, result } = runRoutineRepair({ kind: "move-aside", root, reason: "r" }, { spawn: armed.spawn });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(armed.calls.map((call) => call.args[0]), ["inspect", "move-aside"]);
  const idle = stub(withProducer(idleProducer, open));
  const nothing = runRoutineRepair({ kind: "move-aside", root, reason: "r" }, { spawn: idle.spawn });
  assert.equal(nothing.exit, 2);
  assert.equal(nothing.result.code, "RR-OUTSIDE-LIST");
  assert.match(nothing.result.reason, /no blocking finding/u);
}));

test("C19K-W248-4: the CLI admits --no-goldfish-running for heal and move-aside only", () => {
  const out = [];
  const code = runRoutineRepairCli(["run", "stop-failure-aside", "--root", "x", "--reason", "r", "--no-goldfish-running"], (text) => out.push(text));
  assert.equal(code, 2);
  assert.match(JSON.parse(out[0]).reason, /belongs to move-aside and heal only/u);
});

test("C19: a deferred retirement is not 'clear' for the automatic move-aside, so a registry that still does not read is not moved aside while a dispatch runs", () => withRepo((root, ap) => {
  const settled = writeNamedPending(ap, "D-DONE2", { terminal: true });
  const inFlightDrifted = { ...driftedLive, reservations: [rowOf(settled, "integrated-by-commit")] };
  const { calls, spawn: base } = stub(inFlightDrifted);
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: healIncompleteSpawn(base), ...SETTLED_DEPS });
  assert.equal(exit, 2);
  assert.ok(!calls.some((call) => call.args[0] === "move-aside"), "no move-aside ran");
  assert.equal(result.autoMoveAside.attempted, false);
  assert.match(result.autoMoveAside.why, /deferred|armed or running/u);
  assert.ok(existsSync(join(commitDir(ap), settled.name)), "the settled pending state stays");
}));

test("the closed list is frozen, names exactly six kinds, and plan refuses everything else without mutating", () => {
  assert.deepEqual(ROUTINE_REPAIRS.map((row) => row.kind), ["heal", "slice-cancel", "stop-failure-aside", "move-aside", "settled-pending-aside", "stale-record-aside"]);
  assert.ok(Object.isFrozen(ROUTINE_REPAIRS) && ROUTINE_REPAIRS.every((row) => Object.isFrozen(row)));
  assert.throws(() => ROUTINE_REPAIRS.push({ kind: "rm" }), TypeError);
  assert.equal(planRoutineRepair({ kind: "rm", reason: "r", root: "x" }).code, "RR-OUTSIDE-LIST");
  assert.equal(planRoutineRepair({ kind: "heal", reason: "r", root: "x" }).ok, true);
});

test("classifyInspectFindings allows only the two named findings", () => {
  assert.deepEqual(classifyInspectFindings(emptyInspect), []);
  assert.deepEqual(classifyInspectFindings(inspectWith({ producerId: "p", status: "unreadable", reason: "unknown-registry-entry" })).map((r) => r.allowed), [true]);
  assert.deepEqual(classifyInspectFindings({ ...emptyInspect, reservations: [{ sliceId: "S", settled: null }] }).map((r) => r.allowed), [false]);
});

// C30I-S6 (queue C30-21, PO report 2026-11-17): the registry read of a half-way PO ceremony refuses `chat:member-source-drift`, named by the module's
// short prefix while the producer is `chat-gate`; move-aside answered RR-OUTSIDE-LIST for it, so only the human's own command could clear it.
test("C30I-S6: the chat-gate ceremony refusal (short prefix chat:, producer chat-gate) is classified as a reconcile-refused producer, exactly like the other producers", () => {
  const stuck = { ...emptyInspect, registry: { status: "present", producers: [{ producerId: "chat-gate", status: "reconcile-refused", code: "SDC-AUTHORITY-UNAVAILABLE", reason: "chat:member-source-drift", inFlight: 0 }],
    read: { status: "refused", code: "SDC-AUTHORITY-UNAVAILABLE", reason: "chat:member-source-drift" } } };
  const rows = classifyInspectFindings(stuck);
  assert.deepEqual(rows.map((row) => row.source), ["producer:chat-gate", "registry-read"]);
  assert.deepEqual(rows.map((row) => row.reconcileRefused), [true, true], "the read refusal names that producer through its prefix, so move-aside heals first and moves aside only what heal did not resolve");
  // The prefix is a match, not a wildcard: a refusal whose prefix is no producer's first segment stays outside the list.
  const other = { ...stuck, registry: { ...stuck.registry, read: { status: "refused", code: "SDC-AUTHORITY-UNAVAILABLE", reason: "chatty:member-source-drift" } } };
  assert.deepEqual(classifyInspectFindings(other).map((row) => row.reconcileRefused), [true, undefined]);
});

test("CLI: list prints the closed list, an unknown kind is refused outside the list, and a real run writes the ledger", () => withRepo((root, ap) => {
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", shell: false });
  const listed = run("list");
  assert.equal(listed.status, 0);
  assert.deepEqual(JSON.parse(listed.stdout).repairs.map((row) => row.kind), ["heal", "slice-cancel", "stop-failure-aside", "move-aside", "settled-pending-aside", "stale-record-aside"]);
  const unknown = run("run", "release-lock", "--root", root, "--reason", "r");
  assert.equal(unknown.status, 2);
  assert.equal(JSON.parse(unknown.stdout).code, "RR-OUTSIDE-LIST");
  assert.equal(run("run", "stop-failure-aside", "--root", root).status, 2);
  assert.equal(JSON.parse(run("run", "stop-failure-aside", "--root", root).stdout).code, "RR-REASON-REQUIRED");
  writeStopFailure(ap, "7", "D-7");
  const done = run("run", "stop-failure-aside", "--root", root, "--reason", "settled dispatch");
  assert.equal(done.status, 0);
  assert.equal(JSON.parse(done.stdout).code, "moved-aside");
  const lines = ledger(ap);
  assert.deepEqual(lines.map((line) => line.result), ["RR-OUTSIDE-LIST", "RR-REASON-REQUIRED", "RR-REASON-REQUIRED", "moved-aside"]);
  assert.equal(run("list", "extra").status, 2);
}));

// Interim (PO 2026-11-01): heal's own retirement of settled pending states drifts the namespace under a registry member that a dispatch
// ended without releasing. When that is all that is left and nothing can be running, heal finishes with the retained-aside move-aside.
const healIncompleteSpawn = (base, { moveAside } = {}) => (script, args) => {
  if (args[0] === "heal") return { status: 2, stdout: `${JSON.stringify({ status: "refused", code: "SAR-HEAL-INCOMPLETE", reason: "the registry still does not read after heal: native-goldfish:namespace-drift" })}\n`, stderr: "" };
  if (args[0] === "move-aside" && moveAside) return moveAside;
  return base(script, args);
};

test("interim: a heal that ends SAR-HEAL-INCOMPLETE with nothing open or kept moves the registry aside itself, verifies it, and records one ledger line", () => withRepo((root, ap) => {
  const settled = writeNamedPending(ap, "D-AUTO", { terminal: false });
  // QG-04 restatement (C19, AC-127): this case is "nothing can be running"; its fixture carried inFlight 1, which now defers the retirement.
  const withSettled = { ...driftedIdle, reservations: [rowOf(settled, "integrated-by-commit")] };
  const { calls, spawn: base } = stub([withSettled, driftedLive, emptyInspect]);
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "retire settled pending states before dispatch" }, { spawn: healIncompleteSpawn(base), ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.equal(result.code, "healed-by-move-aside");
  assert.deepEqual(calls.map((call) => call.args[0]), ["inspect", "inspect", "move-aside", "inspect"]);
  const argv = calls.find((call) => call.args[0] === "move-aside").args;
  assert.ok(argv.includes("--no-goldfish-running"));
  assert.match(argv[argv.indexOf("--reason") + 1], /retire settled pending states before dispatch/u);
  assert.equal(result.next, undefined);
  assert.equal(result.stillReconcileRefused, undefined);
  assert.deepEqual(result.settledPending.retiredPending.map((row) => row.name), [settled.name]);
  assert.equal(ledger(ap).length, 1);
  assert.equal(ledger(ap)[0].result, "healed-by-move-aside");
  assert.ok(!existsSync(join(commitDir(ap), settled.name)), "the settled pending state left");
}));

test("interim: an unsettled pending state keeps heal from moving the registry aside; it still names the routine for the human", () => withRepo((root, ap) => {
  const open = writeNamedPending(ap, "D-OPEN");
  const withOpen = { ...driftedLive, reservations: [rowOf(open, null)] };
  const { calls, spawn: base } = stub(withOpen);
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: healIncompleteSpawn(base), ...SETTLED_DEPS });
  assert.equal(exit, 2);
  assert.equal(result.code, "SAR-HEAL-INCOMPLETE");
  assert.ok(!calls.some((call) => call.args[0] === "move-aside"), "no move-aside ran");
  assert.equal(result.autoMoveAside.attempted, false);
  assert.match(result.autoMoveAside.why, /pending state was kept|findings|reconcile-refused/u);
  assert.match(result.next, /run move-aside --no-goldfish-running/u);
  assert.ok(existsSync(join(commitDir(ap), open.name)), "the open pending state stays");
}));

test("interim: another finding (a held lock) keeps heal from moving the registry aside", () => withRepo((root) => {
  const held = { ...driftedLive, lock: { status: "held", owner: "live" } };
  const { calls, spawn: base } = stub(held);
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: healIncompleteSpawn(base), ...SETTLED_DEPS });
  assert.equal(exit, 2);
  assert.ok(!calls.some((call) => call.args[0] === "move-aside"));
  assert.match(result.autoMoveAside.why, /other than a reconcile-refused/u);
}));

test("interim: a heal that fails for another reason, or one that succeeded, never moves the registry aside", () => withRepo((root) => {
  const other = (script, args) => (args[0] === "heal"
    ? { status: 2, stdout: `${JSON.stringify({ status: "refused", code: "SAR-LOCK-HELD", reason: "held" })}\n`, stderr: "" }
    : stub(driftedLive).spawn(script, args));
  const failed = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: other, ...SETTLED_DEPS });
  assert.equal(failed.result.code, "SAR-LOCK-HELD");
  assert.equal(failed.result.autoMoveAside, undefined);
  const ok = stub(driftedLive);
  const succeeded = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: ok.spawn, ...SETTLED_DEPS });
  assert.equal(succeeded.exit, 0);
  assert.equal(succeeded.result.code, "healed");
  assert.ok(!ok.calls.some((call) => call.args[0] === "move-aside"));
}));

test("interim: when the move-aside itself fails, or the registry still refuses after it, heal reports that and stays refused", () => withRepo((root) => {
  // QG-04 restatement (C19, AC-127): the auto move-aside is attempted only with nothing in flight; the fixture is the idle variant.
  const refusedMove = { status: 2, stdout: `${JSON.stringify({ status: "refused", code: "SAR-GOLDFISH-ASSERTION", reason: "no" })}\n`, stderr: "" };
  const failed = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: healIncompleteSpawn(stub(driftedIdle).spawn, { moveAside: refusedMove }), ...SETTLED_DEPS });
  assert.equal(failed.exit, 2);
  assert.equal(failed.result.autoMoveAside.attempted, true);
  assert.equal(failed.result.autoMoveAside.code, "SAR-GOLDFISH-ASSERTION");
  const still = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: healIncompleteSpawn(stub(driftedIdle).spawn), ...SETTLED_DEPS });
  assert.equal(still.exit, 2);
  assert.equal(still.result.autoMoveAside.code, "RR-STILL-REFUSED");
}));

test("interim: the move-aside kind carries on to the move-aside after a heal that ends SAR-HEAL-INCOMPLETE (it used to stop there)", () => withRepo((root) => {
  const { calls, spawn: base } = stub(driftedLive);
  const { exit, result } = runRoutineRepair({ kind: "move-aside", root, reason: "namespace drift after a returned goldfish" }, { spawn: healIncompleteSpawn(base), ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.equal(result.code, "moved-aside");
  assert.deepEqual(calls.map((call) => call.args[0]), ["inspect", "inspect", "move-aside"]);
  assert.ok(calls.at(-1).args.includes("--no-goldfish-running"));
}));

// C67-TN2 (AC-175, toil T37): heal retires the armed member of a settled dispatch and an owner-less dispatch record of a settled reservation, each as its
// own reported step, instead of deferring for ever. Written before the production edit.
const OPEN_BINDING = "e".repeat(64);
const tn2Producer = (members) => ({ producerId: "native-goldfish", status: "ok", drifted: [], inFlight: members.length, inFlightMembers: members });
const tn2Row = (id, settled, bindingSha256) => ({ pending: `pending-claude-${hex(id, 64)}.json`, sliceId: `S-${id}`, dispatchId: `D-${id}`, settled, bindingSha256 });
const tn2Inspect = (members, reservations, records) => ({ ...emptyInspect, reservations, registry: { status: "present", producers: [tn2Producer(members)], read: { status: "ok" } }, liveness: { records } });
const SETTLED_MEMBER = { memberId: "m-settled", phase: "armed", bindingSha256: BINDING }, OPEN_MEMBER = { memberId: "m-open", phase: "armed", bindingSha256: OPEN_BINDING };
const tn2Spawn = (answers, calls, sar = {}) => { const base = stub(answers); return (script, args, cwd) => { calls.push(args[0]); return sar[args[0]] ? { status: 0, stdout: `${JSON.stringify(sar[args[0]])}\n`, stderr: "" } : base.spawn(script, args, cwd); }; };

test("C67-TN2-3 heal retires the armed member of a settled dispatch through its own step and keeps the member of an open reservation", () => withRepo((root, ap) => {
  const before = tn2Inspect([SETTLED_MEMBER, OPEN_MEMBER], [tn2Row("1", "cancelled", BINDING), tn2Row("2", null, OPEN_BINDING)], [{ taskId: "D-1", verdict: "unjudgeable", reason: "claim-v1-has-no-owner-process" }]);
  const after = tn2Inspect([OPEN_MEMBER], [tn2Row("2", null, OPEN_BINDING)], []);
  const calls = [], argv = [];
  const retire = { status: "members-retired", retired: [{ memberId: "m-settled", dispatchId: "D-1", settled: "cancelled" }], keptMembers: [{ memberId: "m-open", reason: "not settled" }], retained: ["20261127000000-aa-settled-members"] };
  const inner = tn2Spawn([before, after], calls, { "retire-settled-members": retire });
  const spawn = (script, args, cwd) => { if (args[0] === "retire-settled-members") argv.push(args); return inner(script, args, cwd); };
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(calls, ["inspect", "retire-settled-members", "inspect", "heal", "inspect"]);
  assert.ok(argv[0].includes("--root") && argv[0].includes("--reason"), JSON.stringify(argv));
  assert.deepEqual(result.settledPending.settledMembers.retired.map((row) => row.memberId), ["m-settled"]);
  assert.match(result.settledPending.deferred.reason, /Not proven/u, "the member of the open reservation still defers the retirement of the rest");
  assert.ok(result.retained.includes("agent-pipeline/session-authority-abandoned/20261127000000-aa-settled-members"), JSON.stringify(result.retained));
  // Only an open reservation: nothing is named, no step runs, the old deferral is unchanged.
  const none = []; const kept = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: tn2Spawn(after, none), ...SETTLED_DEPS });
  assert.equal(kept.exit, 0, JSON.stringify(kept.result));
  assert.ok(!none.includes("retire-settled-members") && kept.result.settledPending.settledMembers === undefined && kept.result.settledPending.deferred !== undefined);
  // A record judged alive vetoes the retirement even for a settled reservation.
  const live = []; runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: tn2Spawn(tn2Inspect([SETTLED_MEMBER], [tn2Row("1", "integrated", BINDING)], [{ taskId: "D-1", verdict: "alive", reason: "owner-process-live" }]), live), ...SETTLED_DEPS });
  assert.ok(!live.includes("retire-settled-members"), "an alive dispatch record is never retired under");
}));

test("C67-TN2-4 classifyInspectFindings names the armed member of a settled dispatch as its own finding and nothing for an open one", () => {
  const rows = classifyInspectFindings(tn2Inspect([SETTLED_MEMBER, OPEN_MEMBER], [tn2Row("1", "integrated", BINDING), tn2Row("2", null, OPEN_BINDING)], []));
  assert.deepEqual(rows.filter((row) => row.source === "settled-member").map((row) => row.finding), ["settled-armed-member:m-settled"]);
});

test("C67-TN2-5 heal moves an owner-less dispatch record of a settled reservation aside (retained, never deleted), keeps an unsettled or unjudged-for-another-reason one, and it no longer counts as running", () => withRepo((root, ap) => {
  mkdirSync(join(root, "evidence"));
  const record = (id) => join(root, "evidence", `dispatch-record-${id}.json`);
  for (const id of ["D-1", "D-2", "D-3"]) writeFileSync(record(id), JSON.stringify({ taskId: id, outcome: "in-progress" }));
  const ownerless = (id) => ({ taskId: id, verdict: "unjudgeable", reason: "no-owner-claim" });
  const reservations = [tn2Row("1", "integrated", "f".repeat(64)), tn2Row("2", null, OPEN_BINDING)];
  const before = tn2Inspect([OPEN_MEMBER], reservations, [ownerless("D-1"), ownerless("D-2"), { taskId: "D-3", verdict: "unjudgeable", reason: "claim-invalid" }]);
  const after = tn2Inspect([OPEN_MEMBER], reservations, [ownerless("D-2"), { taskId: "D-3", verdict: "unjudgeable", reason: "claim-invalid" }]);
  const calls = [];
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: tn2Spawn([before, after], calls), ...SETTLED_DEPS });
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(result.settledPending.ownerlessRecords.retired.map((row) => row.taskId), ["D-1"]);
  assert.equal(existsSync(record("D-1")), false); assert.equal(existsSync(record("D-2")), true); assert.equal(existsSync(record("D-3")), true);
  const aside = files(join(ap, "session-authority-abandoned")).filter((file) => file.endsWith("/dispatch-record-D-1.json"));
  assert.equal(aside.length, 1, "the record is retained aside"); assert.match(aside[0], /-settled-dispatch-records\//u);
  assert.equal(readFileSync(join(ap, "session-authority-abandoned", aside[0]), "utf8"), JSON.stringify({ taskId: "D-1", outcome: "in-progress" }));
  assert.deepEqual(result.settledPending.ownerlessRecords.kept.map((row) => row.taskId), ["D-2"], "an owner-less record of an open reservation is kept; a record with another claim problem is not this step's");
  assert.doesNotMatch(result.settledPending.deferred.reason, /D-1/u, "the retired record is not counted as running");
  assert.match(result.settledPending.deferred.reason, /D-2/u);
  assert.ok(ledger(ap)[0].moved.some((row) => row.from === "evidence/dispatch-record-D-1.json"), JSON.stringify(ledger(ap)));
}));

// C69-I3 (PO tile 2026-11-28, AC-239 binding): `stale-record-aside` moves the stale owner-less OPEN dispatch records that have no reservation at all (the
// 73 records of 2026-10) into a retained aside, so the running-scope check sees only real dispatches again. Written before the production edit.
const DAY_MS = 86_400_000;
const STALE_NOW = Date.parse("2026-11-28T12:00:00Z");
const STALE = "stale-record-aside";
const staleRequest = (root, extra = {}) => ({ kind: STALE, root, reason: "stale owner-less dispatch records of 2026-10", noGoldfishRunning: true, olderThanDays: 7, ...extra });
function writeStaleRecord(root, id, { ageDays = 30, fields = {} } = {}) {
  mkdirSync(join(root, "evidence"), { recursive: true });
  const path = join(root, "evidence", `dispatch-record-${id}.json`);
  writeFileSync(path, JSON.stringify({ schema: "pipeline.dispatch-record.v4", taskId: id, outcome: "in-progress", log: [], ...fields }));
  const when = new Date(STALE_NOW - ageDays * DAY_MS);
  utimesSync(path, when, when);
  return path;
}
// The liveness entry of readDispatchRecordLiveness (claimKind included); the inspect of session-authority-repair carries liveness only while a member is armed.
const ownerless = (id, reason = "no-owner-claim") => ({ taskId: id, record: `evidence/dispatch-record-${id}.json`, outcome: "in-progress", claimKind: reason === "no-owner-claim" ? "none" : "attempted-v1", verdict: "unjudgeable", reason });
const BRIEFING_MARKER_LINE = "<!-- pipeline-native-goldfish-host-commit:v3";
const fakeBriefing = (text) => { const match = /"dispatchId":"([^"]+)"/u.exec(text); return match ? { ok: true, binding: { dispatchId: match[1] } } : { ok: false }; };
const staleInspect = ({ reservations = [], members = [] } = {}) => ({ ...emptyInspect, reservations, registry: { status: "present", producers: [tn2Producer(members)], read: { status: "ok" } } });
const staleDeps = (spawn, records, over = {}) => ({ spawn, now: () => STALE_NOW, livenessFn: () => ({ records }), queueFn: () => ({ ids: new Set() }), parseBriefing: fakeBriefing, ...over });
const staleRun = (root, records, { request = {}, deps = {}, reservations, members } = {}) => runRoutineRepair(staleRequest(root, request), staleDeps(stub(staleInspect({ reservations, members })).spawn, records, deps));

test("C69-I3-1 stale-record-aside is on the closed list with a one-line description and the CLI lists it", () => {
  const row = ROUTINE_REPAIRS.find((entry) => entry.kind === STALE);
  assert.ok(row && Object.isFrozen(row), "the kind is a frozen row of the closed list");
  assert.match(row.usage, /--no-goldfish-running/u);
  assert.match(row.usage, /--older-than-days/u);
  assert.ok(row.does.length > 20 && !row.does.includes("\n"));
  const listed = spawnSync(process.execPath, [CLI, "list"], { encoding: "utf8", shell: false });
  assert.equal(JSON.parse(listed.stdout).repairs.find((entry) => entry.kind === STALE)?.does, row.does);
});

test("C69-I3-2 a stale owner-less record is moved into a retained aside byte-identical, one ledger line is written, and the result lists moved and kept records with the reason", () => withRepo((root, ap) => {
  const oldPath = writeStaleRecord(root, "D-OLD", { ageDays: 30 });
  const young = writeStaleRecord(root, "D-YOUNG", { ageDays: 2 });
  const bytes = readFileSync(oldPath);
  const { exit, result } = staleRun(root, [ownerless("D-OLD"), ownerless("D-YOUNG")]);
  assert.equal(exit, 0, JSON.stringify(result));
  assert.equal(result.code, "moved-aside");
  assert.equal(existsSync(oldPath), false);
  assert.equal(existsSync(young), true, "a record that is not older than the threshold stays");
  const aside = files(join(ap, "session-authority-abandoned")).filter((file) => file.endsWith("/dispatch-record-D-OLD.json"));
  assert.equal(aside.length, 1, "the record is retained aside, never deleted");
  assert.match(aside[0], /-stale-dispatch-records\//u);
  assert.deepEqual(readFileSync(join(ap, "session-authority-abandoned", aside[0])), bytes, "the record is moved, never edited");
  assert.deepEqual(result.movedRecords, [{ taskId: "D-OLD", ageDays: 30, ageSource: "file-mtime" }]);
  assert.equal(result.keptRecords.length, 1);
  assert.equal(result.keptRecords[0].taskId, "D-YOUNG");
  assert.match(result.keptRecords[0].reason, /7 days/u);
  const lines = ledger(ap);
  assert.equal(lines.length, 1, "one ledger line per run");
  assert.equal(lines[0].kind, STALE);
  assert.equal(lines[0].result, "moved-aside");
  assert.deepEqual(lines[0].moved.map((row) => row.from), ["evidence/dispatch-record-D-OLD.json"]);
  assert.ok(lines[0].moved[0].to.startsWith("agent-pipeline/session-authority-abandoned/") && !lines[0].moved[0].to.includes(root));
}));

// One case per exclusion criterion of the briefing: each keeps an otherwise stale, owner-less record, whatever its age.
const ID = "D-1";
const EXCLUSIONS = [
  { name: "an owner claim", records: [ownerless(ID, "claim-v1-has-no-owner-process")], reason: /owner claim/u },
  { name: "a governed queue row", deps: { queueFn: () => ({ ids: new Set([ID]) }) }, reason: /queue/u },
  { name: "a generated briefing under scratch/", setup: (root) => { mkdirSync(join(root, "scratch")); writeFileSync(join(root, "scratch", "briefing.md"), `${BRIEFING_MARKER_LINE}\n{"dispatchId":"${ID}"}\n-->\n`); }, reason: /briefing/u },
  { name: "a briefing whose block cannot be parsed but names the dispatch", setup: (root) => { mkdirSync(join(root, "scratch")); writeFileSync(join(root, "scratch", "broken.md"), `${BRIEFING_MARKER_LINE}\n{ ${ID} \n`); }, reason: /briefing/u },
  { name: "a pending host-commit state (settled as well)", setup: (root, ap) => { writePending(ap, ID, { settled: true }); }, reason: /pending host-commit state/u },
  { name: "a pending host-commit state that cannot be read", setup: (root, ap) => { mkdirSync(commitDir(ap), { recursive: true }); writeFileSync(join(commitDir(ap), `pending-claude-${hex("c", 64)}.json`), "not json"); }, reason: /cannot be read/u },
  { name: "a reservation", reservations: [tn2Row("1", "integrated", "f".repeat(64))], reason: /reservation/u },
  { name: "an armed registry member of the dispatch", reservations: [tn2Row("1", null, BINDING)], members: [{ memberId: "m-1", phase: "armed", bindingSha256: BINDING }], reason: /armed/u },
  { name: "an armed registry member that cannot be attributed to any dispatch", members: [{ memberId: "m-x", phase: "armed", bindingSha256: "9".repeat(64) }], reason: /armed/u },
  { name: "an age equal to the threshold (older means strictly older)", age: 7, reason: /7 days/u },
  { name: "an age below the threshold", age: 5, reason: /7 days/u },
  { name: "a recent timestamp of its own, whatever the file mtime says", fields: { updatedAt: "2026-11-27T00:00:00Z" }, reason: /7 days/u },
  { name: "a timestamp of its own in the future", fields: { updatedAt: "2026-12-30T00:00:00Z" }, reason: /future/u },
  { name: "an unreadable record", content: "not json", reason: /cannot be read|unreadable/u },
  { name: "a symlink instead of a regular file", symlink: true, reason: /regular file/u },
];
for (const row of EXCLUSIONS) {
  test(`C69-I3-3 ${row.name} keeps the record, nothing moves, and the result names why`, () => withRepo((root, ap) => {
    let path = writeStaleRecord(root, ID, { ageDays: row.age ?? 40, fields: row.fields });
    if (row.content !== undefined) writeFileSync(path, row.content);
    if (row.symlink) { const target = join(root, "target.json"); renameSync(path, target); symlinkSync(target, path); }
    row.setup?.(root, ap);
    const before = files(ap);
    const { exit, result } = staleRun(root, row.records ?? [ownerless(ID)], { deps: row.deps, reservations: row.reservations, members: row.members });
    assert.equal(exit, 0, JSON.stringify(result));
    assert.equal(result.code, "nothing-to-move");
    assert.deepEqual(result.movedRecords, []);
    assert.deepEqual(result.moved, []);
    assert.equal(result.keptRecords.length, 1);
    assert.equal(result.keptRecords[0].taskId, ID);
    assert.match(result.keptRecords[0].reason, row.reason);
    assert.equal(existsSync(path), true, "the record stays in evidence/");
    assert.deepEqual(files(ap).filter((file) => !before.includes(file) && file !== "routine-repair-ledger.jsonl"), [], "nothing was written aside");
    assert.equal(ledger(ap).length, 1);
  }));
}

test("C69-I3-4 a record's own timestamp decides its age before the file mtime, and the result says which source was used", () => withRepo((root) => {
  const own = writeStaleRecord(root, "D-OWN", { ageDays: 1, fields: { updatedAt: "2026-10-05T00:00:00Z" } });
  const { result } = staleRun(root, [ownerless("D-OWN")]);
  assert.equal(existsSync(own), false);
  assert.deepEqual(result.movedRecords, [{ taskId: "D-OWN", ageDays: 54, ageSource: "record-timestamp:updatedAt" }]);
}));

test("C69-I3-5 a missing --no-goldfish-running and an --older-than-days below 7 or not a whole number are refused with a typed code, nothing runs and nothing moves", () => withRepo((root, ap) => {
  const record = writeStaleRecord(root, ID);
  const missing = staleRun(root, [ownerless(ID)], { request: { noGoldfishRunning: false } });
  assert.equal(missing.exit, 2);
  assert.equal(missing.result.code, "RR-NO-GOLDFISH-RUNNING");
  for (const bad of [6, 0, -7, 7.5, "6", "abc", "7.5", "", undefined, null]) {
    const refused = staleRun(root, [ownerless(ID)], { request: { olderThanDays: bad } });
    assert.equal(refused.exit, 2, `n=${String(bad)}`);
    assert.equal(refused.result.code, "RR-OLDER-THAN-DAYS", `n=${String(bad)}`);
  }
  assert.equal(planRoutineRepair({ ...staleRequest(root), olderThanDays: "7" }).ok, true, "a whole number of days given as text (the CLI form) is admitted");
  assert.equal(planRoutineRepair({ ...staleRequest(root), olderThanDays: 7 }).olderThanDays, 7);
  assert.equal(existsSync(record), true);
  assert.ok(ledger(ap).every((line) => line.result.startsWith("RR-")));
}));

test("C69-I3-6 a second run moves nothing and says so", () => withRepo((root, ap) => {
  writeStaleRecord(root, "D-OLD");
  const first = staleRun(root, [ownerless("D-OLD")]);
  assert.equal(first.result.code, "moved-aside");
  const second = staleRun(root, []);
  assert.equal(second.exit, 0);
  assert.equal(second.result.code, "nothing-to-move");
  assert.deepEqual(second.result.movedRecords, []);
  assert.deepEqual(second.result.keptRecords, []);
  assert.equal(ledger(ap).length, 2);
  assert.equal(files(join(ap, "session-authority-abandoned")).length, 1, "the second run created no second aside");
}));

test("C69-I3-7 an inspect that does not report, a liveness or queue reader that fails and missing readers each refuse and move nothing", () => withRepo((root) => {
  const record = writeStaleRecord(root, ID);
  const dead = (script, args) => ({ status: 1, stdout: "", stderr: "boom" });
  assert.equal(runRoutineRepair(staleRequest(root), staleDeps(dead, [ownerless(ID)])).result.code, "RR-INSPECT-FAILED");
  const noLiveness = staleRun(root, [ownerless(ID)], { deps: { livenessFn: () => { throw new Error("custody repository unreadable"); } } });
  assert.equal(noLiveness.exit, 2);
  assert.equal(noLiveness.result.code, "RR-LIVENESS-UNREADABLE");
  assert.equal(staleRun(root, [ownerless(ID)], { deps: { livenessFn: () => ({ status: "unavailable" }) } }).result.code, "RR-LIVENESS-UNREADABLE");
  const throwing = staleRun(root, [ownerless(ID)], { deps: { queueFn: () => { throw new Error("SQ-DELIVERY-STATE-UNAVAILABLE"); } } });
  assert.equal(throwing.exit, 2);
  assert.equal(throwing.result.code, "RR-QUEUE-UNREADABLE");
  const bare = runRoutineRepair(staleRequest(root), { spawn: stub(staleInspect()).spawn, now: () => STALE_NOW });
  assert.equal(bare.result.code, "RR-READERS-UNAVAILABLE");
  assert.equal(existsSync(record), true);
}));

test("C69-I3-8 after the move readRunningDispatches no longer reports the moved id (real liveness reader, real running-scope reader)", () => withRepo((root) => {
  writeStaleRecord(root, "D-OLD", { ageDays: 40 });
  writeStaleRecord(root, "D-NEW", { ageDays: 1 });
  assert.deepEqual(readRunningDispatches(root).map((row) => row.dispatchId).sort(), ["D-NEW", "D-OLD"], "both count as running before the move");
  assert.ok(readDispatchRecordLiveness(root).records.every((row) => row.claimKind === "none" && row.reason === "no-owner-claim"), "the real reader reports the claim kind the selection needs");
  const { exit, result } = runRoutineRepair(staleRequest(root), staleDeps(stub(staleInspect()).spawn, null, { livenessFn: () => readDispatchRecordLiveness(root) }));
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(result.movedRecords.map((row) => row.taskId), ["D-OLD"]);
  assert.deepEqual(readRunningDispatches(root).map((row) => row.dispatchId), ["D-NEW"]);
  assert.deepEqual(readDispatchRecordLiveness(root).records.map((row) => row.taskId), ["D-NEW"]);
}));

test("C69-I3-9 CLI: flags parse, a missing flag is a typed refusal, --older-than-days belongs to this kind only, and the real readers are wired for a direct run", () => withRepo((root) => {
  const record = writeStaleRecord(root, ID);
  const lines = [];
  const cli = (argv, deps) => { const out = []; const code = runRoutineRepairCli(argv, (text) => out.push(text), deps); lines.push(...out); return { code, json: JSON.parse(out.join("")) }; };
  const base = ["run", STALE, "--root", root, "--reason", "stale records"];
  const deps = staleDeps(stub(staleInspect()).spawn, [ownerless(ID)]);
  assert.equal(cli([...base, "--older-than-days", "9"], deps).json.code, "RR-NO-GOLDFISH-RUNNING");
  assert.equal(cli([...base, "--no-goldfish-running"], deps).json.code, "RR-OLDER-THAN-DAYS");
  assert.equal(cli([...base, "--no-goldfish-running", "--older-than-days", "3"], deps).json.code, "RR-OLDER-THAN-DAYS");
  assert.equal(cli(["run", "heal", "--root", root, "--reason", "r", "--older-than-days", "9"], deps).json.code, "RR-ARGS");
  assert.equal(existsSync(record), true);
  const done = cli([...base, "--no-goldfish-running", "--older-than-days", "9"], deps);
  assert.equal(done.code, 0, JSON.stringify(done.json));
  assert.equal(done.json.code, "moved-aside");
  assert.equal(existsSync(record), false);
  // A direct run loads the real liveness, queue and briefing readers itself (they are not loaded for any other kind), reads the real inspect, and moves the stale
  // record while a young one stays.
  const stale = writeStaleRecord(root, "D-DIRECT", { ageDays: 40 });
  utimesSync(writeStaleRecord(root, "D-FRESH", { ageDays: 0 }), new Date(), new Date());
  const direct = spawnSync(process.execPath, [CLI, ...base, "--no-goldfish-running", "--older-than-days", "9"], { encoding: "utf8", shell: false });
  const directResult = JSON.parse(direct.stdout);
  assert.equal(direct.status, 0, direct.stdout);
  assert.deepEqual(directResult.movedRecords.map((row) => row.taskId), ["D-DIRECT"]);
  assert.deepEqual(directResult.keptRecords.map((row) => row.taskId), ["D-FRESH"]);
  assert.equal(existsSync(stale), false);
}));

// C70-B (AC-239 binding, 2026-11-28 first real run): a git-tracked record is never moved, a call names every missing flag at once, and the CLI output is compact.
const git = (root, ...args) => spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd: root, encoding: "utf8" });
function trackedFixture(root) {
  const a = writeStaleRecord(root, "D-A"), b = writeStaleRecord(root, "D-B"), tracked = writeStaleRecord(root, "D-TRK");
  assert.equal(git(root, "add", "--", "evidence/dispatch-record-D-TRK.json").status, 0);
  assert.equal(git(root, "commit", "-q", "-m", "fixture").status, 0);
  return { a, b, tracked };
}

test("C70-B-1 stale-record-aside keeps a git-tracked record with the reason tracked, moves the untracked ones, and leaves the tree without a deletion", () => withRepo((root, ap) => {
  const { a, b, tracked } = trackedFixture(root);
  const { exit, result } = staleRun(root, [ownerless("D-A"), ownerless("D-B"), ownerless("D-TRK")]);
  assert.equal(exit, 0, JSON.stringify(result));
  assert.deepEqual(result.movedRecords.map((row) => row.taskId).sort(), ["D-A", "D-B"]);
  assert.deepEqual(result.keptRecords, [{ taskId: "D-TRK", reason: "tracked" }]);
  assert.equal(existsSync(a) || existsSync(b), false);
  assert.equal(existsSync(tracked), true, "the committed record stays in the tree");
  assert.equal(git(root, "status", "--porcelain", "--", "evidence/dispatch-record-D-TRK.json").stdout, "");
  assert.deepEqual(ledger(ap)[0].moved.map((row) => row.from).sort(), ["evidence/dispatch-record-D-A.json", "evidence/dispatch-record-D-B.json"]);
}));

test("C70-B-2 a git failure while reading the tracked set refuses the whole run before any move", () => withRepo((root) => {
  const { a, b, tracked } = trackedFixture(root);
  writeFileSync(join(root, ".git", "index"), "not an index");
  const { exit, result } = staleRun(root, [ownerless("D-A"), ownerless("D-B"), ownerless("D-TRK")]);
  assert.equal(exit, 2);
  assert.equal(result.code, "RR-GIT-UNREADABLE");
  assert.deepEqual([a, b, tracked].map((path) => existsSync(path)), [true, true, true]);
}));

test("C70-B-3 a call with several missing or invalid arguments names every one with its expected shape; one wrong argument keeps its code and text", () => {
  const all = planRoutineRepair({ kind: "stale-record-aside" });
  assert.equal(all.code, "RR-REASON-REQUIRED", "the code of the first problem in today's order");
  assert.deepEqual(all.missing.map((row) => row.flag), ["--reason", "--root", "--no-goldfish-running", "--older-than-days"]);
  assert.ok(all.missing.every((row) => typeof row.expected === "string" && row.expected !== ""));
  const two = planRoutineRepair({ kind: "heal" });
  assert.equal(two.code, "RR-REASON-REQUIRED");
  assert.deepEqual(two.missing.map((row) => row.flag), ["--reason", "--root"]);
  const slice = planRoutineRepair({ kind: "slice-cancel", reason: "r", root: "/x" });
  assert.equal(slice.code, "RR-ARGS");
  assert.equal(slice.reason, "slice-cancel needs one <slice id>");
  assert.equal(slice.missing, undefined);
  const noRoot = planRoutineRepair({ kind: "heal", reason: "r" });
  assert.deepEqual([noRoot.code, noRoot.reason, noRoot.missing], ["RR-ARGS", "--root <root> is required", undefined]);
  const noReason = planRoutineRepair({ kind: "heal", root: "/x" });
  assert.equal(noReason.code, "RR-REASON-REQUIRED");
  assert.equal(noReason.missing, undefined);
  const days = planRoutineRepair({ ...staleRequest("/x"), olderThanDays: 3 });
  assert.deepEqual([days.code, days.missing], ["RR-OLDER-THAN-DAYS", undefined]);
  const both = planRoutineRepair({ ...staleRequest("/x"), noGoldfishRunning: false, olderThanDays: 3 });
  assert.equal(both.code, "RR-NO-GOLDFISH-RUNNING");
  assert.deepEqual(both.missing.map((row) => row.flag), ["--no-goldfish-running", "--older-than-days"]);
});

test("C70-B-4 CLI: a call with neither --reason nor --root prints both in one refusal", () => {
  const out = [];
  const code = runRoutineRepairCli(["run", "heal"], (text) => out.push(text));
  const json = JSON.parse(out.join(""));
  assert.equal(code, 2);
  assert.equal(json.code, "RR-REASON-REQUIRED");
  assert.deepEqual(json.missing.map((row) => row.flag), ["--reason", "--root"]);
});

test("C70-B-5 CLI: stale-record-aside prints the aside directory and a count instead of every moved file; the ledger keeps the full list", () => withRepo((root, ap) => {
  for (const id of ["D-A", "D-B", "D-C"]) writeStaleRecord(root, id);
  const out = [];
  const code = runRoutineRepairCli(["run", STALE, "--root", root, "--reason", "stale records", "--no-goldfish-running", "--older-than-days", "9"], (text) => out.push(text), staleDeps(stub(staleInspect()).spawn, ["D-A", "D-B", "D-C"].map((id) => ownerless(id))));
  const json = JSON.parse(out.join(""));
  assert.equal(code, 0, JSON.stringify(json));
  assert.equal(json.movedRecords.length, 3, "movedRecords stays");
  assert.equal(json.moved, undefined, "the per-file list is not printed");
  assert.equal(json.movedCount, 3);
  assert.match(json.asideDir, /^agent-pipeline\/session-authority-abandoned\/[^/]+-stale-dispatch-records$/u);
  assert.equal(ledger(ap)[0].moved.length, 3, "the full list stays in the ledger line");
}));

test("interim: heal on a clean project does exactly what it did before and records no automatic move-aside", () => withRepo((root) => {
  const { calls, spawn } = stub(emptyInspect);
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn, ...SETTLED_DEPS });
  assert.equal(exit, 0);
  assert.equal(result.code, "healed");
  assert.equal(result.autoMoveAside, undefined);
  assert.deepEqual(calls.map((call) => call.args[0]), ["inspect", "heal", "inspect"]);
}));

// C73 G7e (G12a follow-up, AC-264): the durable release-pending marker of a stop that landed its host commit and lost its registry release is finished by heal too, BEFORE heal judges drift.
test("C73 G7e: heal finishes a lost native release before it reads the registry, and reports what it finished", () => withRepo((root) => {
  const { calls, spawn } = stub(emptyInspect);
  const order = [];
  const finish = (arg) => { order.push(`finish:${arg?.root === root}`); return ["D-lost"]; };
  const spawnOrdered = (script, args, cwd) => { order.push(args[0]); return spawn(script, args, cwd); };
  const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn: spawnOrdered, finishLostReleases: finish, ...SETTLED_DEPS });
  assert.equal(exit, 0);
  assert.equal(order[0], "finish:true", "the finisher runs first, with this root");
  assert.deepEqual(order.slice(1), ["inspect", "heal", "inspect"]);
  assert.deepEqual(result.finishedLostReleases, ["D-lost"]);
  assert.deepEqual(calls.map((call) => call.args[0]), ["inspect", "heal", "inspect"]);
}));

test("C73 G7e: a finisher that throws or finds nothing leaves heal exactly as it was", () => withRepo((root) => {
  for (const finish of [() => { throw new Error("boom"); }, () => []]) {
    const { calls, spawn } = stub(emptyInspect);
    const { exit, result } = runRoutineRepair({ kind: "heal", root, reason: "r" }, { spawn, finishLostReleases: finish, ...SETTLED_DEPS });
    assert.equal(exit, 0);
    assert.equal(result.code, "healed");
    assert.equal(result.finishedLostReleases, undefined);
    assert.deepEqual(calls.map((call) => call.args[0]), ["inspect", "heal", "inspect"]);
  }
}));

test("C73 G7e: the session-authority-repair heal verb calls the same finisher before it enters the registry boundary", () => {
  const source = readFileSync(fileURLToPath(new URL("../scripts/session-authority-repair.mjs", import.meta.url)), "utf8");
  const finisher = source.indexOf("finishLostNativeAuthorityReleases({ repository");
  const boundary = source.indexOf("retireAbandonedChatGateCeremonies({ repository, boundary })");
  assert.ok(finisher > 0, "the heal verb calls finishLostNativeAuthorityReleases");
  assert.ok(boundary > finisher, "and does so before the heal boundary");
});

// C71-P (W-T10, AC-264): an argument refusal names every missing or invalid flag at once and carries the usage line of the subcommand that was called.
test("C71-P CLI: a heal call with neither --reason nor --root carries the usage line of heal only", () => {
  const out = [];
  const code = runRoutineRepairCli(["run", "heal"], (text) => out.push(text));
  const json = JSON.parse(out.join(""));
  assert.equal(code, 2);
  assert.equal(json.code, "RR-REASON-REQUIRED");
  assert.deepEqual(json.missing.map((row) => row.flag), ["--reason", "--root"]);
  assert.equal(json.usage, ROUTINE_REPAIRS.find((row) => row.kind === "heal").usage);
});

test("C71-P CLI: an unknown flag and a flag without a value are named together with the usage line, with the code RR-ARGS and exit 2", () => {
  const out = [];
  const code = runRoutineRepairCli(["run", "stop-failure-aside", "--bogus", "--root", "--reason", "r"], (text) => out.push(text));
  const json = JSON.parse(out.join(""));
  assert.equal(code, 2);
  assert.equal(json.code, "RR-ARGS");
  assert.match(json.reason, /unknown argument --bogus/u);
  assert.match(json.reason, /--root needs one value/u);
  assert.equal(json.usage, ROUTINE_REPAIRS.find((row) => row.kind === "stop-failure-aside").usage);
});

test("C71-P CLI: a flag that belongs to another kind is refused RR-ARGS with the usage line of slice-cancel", () => {
  const out = [];
  runRoutineRepairCli(["run", "slice-cancel", "S-1", "--older-than-days", "9", "--started"], (text) => out.push(text));
  const json = JSON.parse(out.join(""));
  assert.equal(json.code, "RR-ARGS");
  assert.match(json.reason, /--older-than-days belongs to stale-record-aside only/u);
  assert.equal(json.usage, ROUTINE_REPAIRS.find((row) => row.kind === "slice-cancel").usage);
});
