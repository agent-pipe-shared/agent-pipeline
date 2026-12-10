// SPDX-License-Identifier: SUL-1.0
// FANOUT slice S4: child-process contract tests for the slice-queue CLI.
// Every case spawns the real script with `process.execPath` inside a fresh sandbox
// directory under the repository `scratch/` (never host temp) and reads the JSON
// the script printed. The private ledger lives in a sandbox `--common-dir`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import { openSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appendEvent, readEvents } from "../lib/fanout-ledger.mjs";
import { CANCEL_CLASS_HELP, CANCEL_CLASSES } from "../lib/slice-queue.mjs";
import * as queueCli from "./slice-queue.mjs";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "slice-queue.mjs");
const SCRATCH = resolve(HERE, "..", "..", "..", "scratch", "FANOUT-S4");
const NOW = "2026-10-05T12:00:00.000Z";
const sandboxes = [];

const cases = [];
function check(name, run) {
  cases.push({ id: `SC${String(cases.length + 1).padStart(2, "0")}`, name, run });
}

function sandbox() {
  mkdirSync(SCRATCH, { recursive: true });
  const dir = mkdtempSync(join(SCRATCH, "cli-"));
  sandboxes.push(dir);
  return dir;
}
function cli(cwd, args, env = {}) {
  const child = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", timeout: 60_000, env: { ...process.env, ...env } });
  let json = null;
  try {
    json = JSON.parse(child.stdout);
  } catch { /* leave null: the assertion that needs it fails loudly */ }
  return { status: child.status, json, stdout: child.stdout, stderr: child.stderr };
}
/** C75 N1: a repository with one commit, so the private approval store has a git common directory and the approval a commit to name. */
function gitInit(dir) {
  for (const args of [["init", "-q"], ["config", "user.name", "Fixture"], ["config", "user.email", "fixture@example.invalid"], ["config", "commit.gpgsign", "false"], ["config", "core.hooksPath", devNull], ["commit", "--allow-empty", "-q", "-m", "fixture"]]) assert.equal(spawnSync("git", ["-C", dir, ...args]).status, 0, args.join(" "));
}
const slice = (id, writeScope, extra = {}) => ({
  id, title: `slice ${id}`, state: "ready", writeScope, tier: "implementor", commitMode: "diff-only", loadClass: "light", ...extra,
});
function queueText(slices, extra = {}) {
  return `${JSON.stringify({ schema: "pipeline.slice-queue.v1", feature: "demo", slices, ...extra }, null, 2)}\n`;
}
function writeQueue(dir, slices, extra = {}, rel = "specs/demo/slice-queue.json") {
  const path = join(dir, ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, queueText(slices, extra));
  return path;
}
const REL = "specs/demo/slice-queue.json";
const ledgerArgs = (dir) => ["--common-dir", join(dir, "git-common"), "--runner", "claude", "--session", "sess-1"];
const codes = (list) => list.map((item) => item.code);

check("validate: a valid queue exits 0 with machine-readable JSON (absolute --queue)", () => {
  const dir = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"])]);
  const result = cli(dir, ["validate", "--queue", path]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.json.ok, true);
  assert.equal(result.json.verb, "validate");
  assert.equal(result.json.status, "valid");
  assert.deepEqual(result.json.errors, []);
});

check("validate: an absent queue exits 4 SQ-NOT-FOUND, an invalid one exits 3 with the library's codes", () => {
  const dir = sandbox();
  const absent = cli(dir, ["validate", "--queue", REL]);
  assert.equal(absent.status, 4);
  assert.equal(absent.json.code, "SQ-NOT-FOUND");
  writeQueue(dir, [slice("A", ["lib/x.mjs"]), slice("B", ["lib/x.mjs"])]);
  const overlap = cli(dir, ["validate", "--queue", REL]);
  assert.equal(overlap.status, 3);
  assert.equal(overlap.json.ok, false);
  assert.ok(codes(overlap.json.errors).includes("SQ-OVERLAP"));
});

check("add: --init-feature creates the queue (relative --queue), a second add appends, the result validates", () => {
  const dir = sandbox();
  const first = cli(dir, ["add", "--queue", REL, "--init-feature", "demo", "--id", "A", "--title", "first", "--write-scope", "a.mjs"]);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(first.json.ok, true);
  const second = cli(dir, ["add", "--queue", REL, "--id", "B", "--title", "second", "--write-scope", "b.mjs", "--write-scope", "b.test.mjs", "--depends-on", "A", "--tier", "mechanic"]);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const stored = JSON.parse(readFileSync(join(dir, ...REL.split("/")), "utf8"));
  assert.equal(stored.schema, "pipeline.slice-queue.v1");
  assert.deepEqual(stored.slices.map((item) => item.id), ["A", "B"]);
  assert.deepEqual(stored.slices[1].writeScope, ["b.mjs", "b.test.mjs"]);
  assert.deepEqual(stored.slices[1].dependsOn, ["A"]);
  assert.equal(stored.slices[1].tier, "mechanic");
  assert.equal(cli(dir, ["validate", "--queue", REL]).status, 0);
});

check("invalid-schema: a refused mutation exits 3 with a typed code and leaves the queue byte-for-byte and no temp file", () => {
  const dir = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"])]);
  const before = readFileSync(path);
  const unknownDep = cli(dir, ["add", "--queue", path, "--id", "B", "--title", "b", "--write-scope", "b.mjs", "--depends-on", "NOPE"]);
  assert.equal(unknownDep.status, 3);
  assert.equal(unknownDep.json.ok, false);
  assert.ok(codes(unknownDep.json.errors).includes("SQ-DEP-UNKNOWN"));
  const duplicate = cli(dir, ["add", "--queue", path, "--id", "A", "--title", "again", "--write-scope", "z.mjs"]);
  assert.equal(duplicate.status, 3);
  assert.ok(codes(duplicate.json.errors).includes("SQ-ID"));
  const shared = cli(dir, ["add", "--queue", path, "--id", "C", "--title", "c", "--write-scope", "docs/state.md"]);
  assert.equal(shared.status, 3);
  assert.ok(codes(shared.json.errors).includes("SQ-SHARED-SURFACE"));
  assert.ok(readFileSync(path).equals(before), "queue file must be unchanged");
  assert.deepEqual(readdirSync(dirname(path)), ["slice-queue.json"], "no temp file may survive a refused write");
});

check("invalid-schema: a corrupt queue file refuses every mutating verb and stays untouched", () => {
  const dir = sandbox();
  const path = join(dir, "q.json");
  writeFileSync(path, `${JSON.stringify({ schema: "pipeline.slice-queue.v1", feature: "demo", dependson: [], slices: [slice("A", ["a.mjs"])] })}\n`);
  const before = readFileSync(path);
  for (const args of [["defer", "A", "--reason", "x"], ["hold", "A", "--po-question", "x"], ["depend", "A", "A"], ["add", "--id", "B", "--title", "b", "--write-scope", "b.mjs"]]) {
    const result = cli(dir, [...args, "--queue", path]);
    assert.equal(result.status, 3, `${args[0]}: ${result.stdout}`);
    assert.ok(codes(result.json.errors).includes("SQ-SCHEMA"));
  }
  writeFileSync(path, "{not json");
  assert.equal(cli(dir, ["validate", "--queue", path]).status, 3);
  assert.equal(readFileSync(path, "utf8"), "{not json");
  assert.deepEqual(readdirSync(dir), ["q.json"]);
  assert.ok(before.length > 0);
});

check("next: returns the first ready slice in queue order, honours dependsOn and --limit", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("Z", ["z.mjs"]), slice("A", ["a.mjs"], { dependsOn: ["Z"] }), slice("M", ["m.mjs"])]);
  const result = cli(dir, ["next", "--queue", REL, "--now", NOW]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.json.ready, ["Z", "M"]);
  assert.equal(result.json.next, "Z");
  assert.equal(result.json.counts.blocked, 1);
  const limited = cli(dir, ["next", "--queue", REL, "--now", NOW, "--limit", "1"]);
  assert.deepEqual(limited.json.ready, ["Z"]);
});

check("next: a terminal dispatch record makes the slice done and unblocks its dependants", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"], { dependsOn: ["A"] })]);
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", "dispatch-record-A.json"), `${JSON.stringify({ taskId: "A", outcome: "completed" })}\n`);
  const result = cli(dir, ["next", "--queue", REL, "--now", NOW]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.json.ready, ["B"]);
  assert.equal(result.json.counts.done, 1);
});

check("defer / hold / depend change the declared state and take the slice out of the ready set", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"]), slice("C", ["c.mjs"]), slice("D", ["d.mjs"])]);
  const deferred = cli(dir, ["defer", "A", "--queue", REL, "--reason", "not now"]);
  assert.equal(deferred.status, 0, deferred.stdout + deferred.stderr);
  const held = cli(dir, ["hold", "B", "--queue", REL, "--po-question", "which shape?"]);
  assert.equal(held.status, 0, held.stdout + held.stderr);
  const dep = cli(dir, ["depend", "C", "D", "--queue", REL]);
  assert.equal(dep.status, 0, dep.stdout + dep.stderr);
  assert.equal(cli(dir, ["depend", "C", "D", "--queue", REL]).status, 0, "depend is idempotent");
  const stored = JSON.parse(readFileSync(join(dir, ...REL.split("/")), "utf8"));
  const byId = Object.fromEntries(stored.slices.map((item) => [item.id, item]));
  assert.equal(byId.A.state, "deferred");
  assert.equal(byId.A.holdReason, "not now");
  assert.equal(byId.B.state, "hold-po");
  assert.equal(byId.B.holdReason, "which shape?");
  assert.deepEqual(byId.C.dependsOn, ["D"]);
  assert.deepEqual(cli(dir, ["next", "--queue", REL, "--now", NOW]).json.ready, ["D"]);
});

check("defer / hold / depend: usage errors exit 2, unknown ids exit 4, a dependency cycle exit 3", () => {
  const dir = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"], { dependsOn: ["A"] })]);
  const before = readFileSync(path);
  assert.equal(cli(dir, ["defer", "A", "--queue", REL]).status, 2, "defer needs --reason");
  assert.equal(cli(dir, ["hold", "A", "--queue", REL]).status, 2, "hold needs --po-question");
  assert.equal(cli(dir, ["defer", "NOPE", "--queue", REL, "--reason", "x"]).status, 4);
  const cycle = cli(dir, ["depend", "A", "B", "--queue", REL]);
  assert.equal(cycle.status, 3);
  assert.ok(codes(cycle.json.errors).includes("SQ-DEP-CYCLE"));
  assert.ok(readFileSync(path).equals(before));
});

check("cancel: a cancelled slice stops holding the slices that waited on it (PF-45)", () => {
  const dir = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"], { dependsOn: ["A"] }), slice("C", ["c.mjs"], { dependsOn: ["A", "B"] })]);
  assert.equal(cli(dir, ["cancel", "A", "--queue", REL, "--class", "superseded"]).status, 2, "cancel needs --reason");
  assert.equal(cli(dir, ["cancel", "NOPE", "--queue", REL, "--reason", "x", "--class", "superseded"]).status, 4);
  const cancelled = cli(dir, ["cancel", "A", "--queue", REL, "--reason", "never started", "--class", "superseded"]);
  assert.equal(cancelled.status, 0, cancelled.stdout + cancelled.stderr);
  assert.deepEqual(cancelled.json.released, ["B", "C"]);
  const byId = Object.fromEntries(JSON.parse(readFileSync(path, "utf8")).slices.map((item) => [item.id, item]));
  assert.equal(byId.A.state, "cancelled");
  assert.equal(byId.A.holdReason, "never started");
  assert.deepEqual(byId.B.dependsOn, []);
  assert.deepEqual(byId.C.dependsOn, ["B"]);
  assert.deepEqual(cli(dir, ["next", "--queue", REL, "--now", NOW]).json.ready, ["B"]);
  assert.equal(cli(dir, ["cancel", "A", "--queue", REL, "--reason", "again", "--class", "superseded"]).status, 3, "an already cancelled slice is refused");
});

check("pause: records a hashed pause event, refuses a window over 4 hours and a missing session", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"])]);
  const ok = cli(dir, ["pause", "--by", "po", "--reason", "lunch", "--until", "2026-10-05T13:00:00.000Z", "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(ok.json.event.type, "pause");
  assert.equal(ok.json.event.by, "po");
  assert.ok(!ok.stdout.includes("lunch"), "the reason sentence must not be echoed into the ledger event");
  const events = readEvents(join(dir, "git-common"), "claude", "sess-1").events;
  assert.deepEqual(events.map((event) => event.type), ["pause"]);
  const tooLong = cli(dir, ["pause", "--by", "elephant", "--reason", "x", "--until", "2026-10-05T17:00:00.000Z", "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(tooLong.status, 2);
  assert.equal(tooLong.json.code, "SQ-USAGE");
  assert.equal(cli(dir, ["pause", "--by", "po", "--reason", "x", "--until", "2026-10-05T13:00:00.000Z", "--now", NOW]).status, 2);
});

check("reap: frees a silent live slice by writing a finish/reap event; unknown id exits 4; reason is mandatory", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"])]);
  const common = join(dir, "git-common");
  appendEvent(common, "claude", "sess-1", { type: "launch", sliceId: "A", agentType: "goldfish-implementor", model: "m", writeScopeHash: "a".repeat(64), commitMode: "diff-only", at: "2026-10-05T10:00:00.000Z" });
  const live = cli(dir, ["next", "--queue", REL, "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(live.status, 0, live.stdout + live.stderr);
  assert.deepEqual(live.json.live.map((entry) => entry.sliceId), ["A"]);
  assert.deepEqual(live.json.ready, ["B"]);
  assert.equal(cli(dir, ["reap", "A", "--queue", REL, ...ledgerArgs(dir)]).status, 2, "reap needs --reason");
  assert.equal(cli(dir, ["reap", "NOPE", "--queue", REL, "--reason", "dead", "--now", NOW, ...ledgerArgs(dir)]).status, 4);
  const reaped = cli(dir, ["reap", "A", "--queue", REL, "--reason", "dead agent", "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(reaped.status, 0, reaped.stdout + reaped.stderr);
  assert.equal(reaped.json.event.how, "reap");
  assert.match(reaped.json.event.reasonSha256, /^[a-f0-9]{64}$/u);
  const after = cli(dir, ["next", "--queue", REL, "--now", NOW, ...ledgerArgs(dir)]);
  assert.deepEqual(after.json.live, []);
  assert.deepEqual(after.json.ready, ["A", "B"]);
});

check("finish: writes a finish event with the chosen --how (default elephant); a bad --how exits 2", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"])]);
  const done = cli(dir, ["finish", "A", "--queue", REL, "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.equal(done.json.event.how, "elephant");
  const notified = cli(dir, ["finish", "A", "--queue", REL, "--how", "notification", "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(notified.json.event.how, "notification");
  assert.equal(cli(dir, ["finish", "A", "--queue", REL, "--how", "bogus", ...ledgerArgs(dir)]).status, 2);
  assert.equal(cli(dir, ["finish", "A", "--queue", REL, "--now", NOW]).status, 2, "finish needs a session");
  assert.deepEqual(readEvents(join(dir, "git-common"), "claude", "sess-1").events.map((event) => event.how), ["elephant", "notification"]);
});

// C67-T27 (AC-175): a finish hands out the slices whose last unmet dependency it was, without waiting for the rest of the wave.
const landRecord = (dir, id) => {
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", `dispatch-record-${id}.json`), `${JSON.stringify({ taskId: id, outcome: "completed" })}\n`);
};
const finishWith = (dir, id) => {
  landRecord(dir, id);
  const result = cli(dir, ["finish", id, "--queue", REL, "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.json;
};

check("finish: chain A->B with an independent C -- finishing A returns nowReady [B] with the dispatch hint while C still runs; finishing C returns []", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"], { dependsOn: ["A"], tier: "mechanic" }), slice("C", ["c.mjs"])]);
  appendEvent(join(dir, "git-common"), "claude", "sess-1", { type: "launch", sliceId: "C", agentType: "goldfish-implementor", model: "m", writeScopeHash: "c".repeat(64), commitMode: "diff-only", at: "2026-10-05T10:00:00.000Z" });
  const first = finishWith(dir, "A");
  assert.deepEqual(first.nowReady.map((member) => member.id), ["B"]);
  assert.equal(first.nowReady[0].agentType, "goldfish-mechanic");
  assert.deepEqual(first.nowReady[0].writeScope, ["b.mjs"]);
  assert.match(first.nowReady[0].probe, /dispatch-briefing\.mjs probe/u);
  assert.deepEqual(finishWith(dir, "C").nowReady, []);
});

check("finish: a slice with two dependencies is in nowReady only on the finish of the second", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("C", ["c.mjs"]), slice("D", ["d.mjs"], { dependsOn: ["A", "C"] })]);
  assert.deepEqual(finishWith(dir, "A").nowReady, []);
  assert.deepEqual(finishWith(dir, "C").nowReady.map((member) => member.id), ["D"]);
});

check("report: summarises the queue and the session ledger as JSON", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"])]);
  const common = join(dir, "git-common");
  appendEvent(common, "claude", "sess-1", { type: "stop-eval", live: 0, target: 2, ready: 2, decision: "block", reason: "FANOUT-UNDERFILLED", mode: "enforce", at: "2026-10-05T11:00:00.000Z" });
  appendEvent(common, "claude", "sess-1", { type: "stop-eval", live: 1, target: 2, ready: 1, decision: "allow", reason: "FANOUT-OK", mode: "enforce", at: "2026-10-05T11:10:00.000Z" });
  appendEvent(common, "claude", "sess-1", { type: "block", reasonCode: "FANOUT-UNDERFILLED", live: 0, target: 2, ready: 2, at: "2026-10-05T11:00:00.000Z" });
  const result = cli(dir, ["report", "--queue", REL, "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.json.verb, "report");
  assert.equal(result.json.queue.size, 2);
  assert.equal(result.json.ledger.events.block, 1);
  assert.equal(result.json.ledger.events["stop-eval"], 2);
  assert.equal(result.json.ledger.slotIdleMinutesWithReady, 20, "10 min x 2 idle slots, then 10 min x 1 idle slot is not counted past the last eval");
  const queueOnly = cli(dir, ["report", "--queue", REL, "--now", NOW]);
  assert.equal(queueOnly.status, 0);
  assert.equal(queueOnly.json.ledger, null);
});

check("usage: an unknown verb, a missing --queue and an unknown flag exit 2 with SQ-USAGE", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"])]);
  for (const args of [["bogus", "--queue", REL], ["validate"], ["validate", "--queue", REL, "--nonsense", "1"], []]) {
    const result = cli(dir, args);
    assert.equal(result.status, 2, JSON.stringify(args));
    assert.equal(result.json.ok, false);
    assert.equal(result.json.code, "SQ-USAGE");
  }
});

check("cancel: --started is a flag without a value, given at most once (D51)", () => {
  const dir = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"])]);
  const before = readFileSync(path);
  for (const args of [["cancel", "A", "--queue", REL, "--reason", "x", "--class", "budget", "--started=yes"], ["cancel", "A", "--queue", REL, "--reason", "x", "--class", "budget", "--started", "--started"]]) {
    const result = cli(dir, args);
    assert.equal(result.status, 2, JSON.stringify(args));
    assert.equal(result.json.code, "SQ-USAGE");
    assert.ok(readFileSync(path).equals(before));
  }
  const cancelled = cli(dir, ["cancel", "A", "--started", "--queue", REL, "--reason", "no longer runs", "--class", "budget"]);
  assert.equal(cancelled.status, 0, cancelled.stdout + cancelled.stderr);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).slices[0].state, "cancelled");
});

// D75 S5: the cancel class. These cases fail on a CLI that accepts a cancel without --class.
check("cancel: --class is required and refused with the five classes and one teaching line each; the queue stays byte for byte (D75)", () => {
  const dir = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"])]);
  const before = readFileSync(path);
  for (const extra of [[], ["--class", "bogus"], ["--class", "unclassified"], ["--class=BUDGET"]]) {
    const result = cli(dir, ["cancel", "A", "--queue", REL, "--reason", "x", ...extra]);
    assert.equal(result.status, 2, JSON.stringify(extra));
    assert.equal(result.json.code, "SQ-CANCEL-CLASS", JSON.stringify(extra));
    assert.match(result.json.message, /--class is required/u);
    for (const name of CANCEL_CLASSES) {
      assert.ok(result.json.message.includes(name) || result.json.repair.includes(name), `${name} is named: ${JSON.stringify(extra)}`);
      assert.ok(result.json.repair.includes(CANCEL_CLASS_HELP[name]), `the teaching line of ${name} is in the repair`);
    }
    assert.deepEqual(result.json.classes, CANCEL_CLASS_HELP, "the refusal carries the vocabulary as data too");
    assert.ok(readFileSync(path).equals(before), "a refused cancel writes nothing");
  }
  assert.equal(cli(dir, ["cancel", "A", "--queue", REL, "--class", "budget"]).json.code, "SQ-USAGE", "a missing --reason is still the usage error");
});

check("cancel: every class is accepted, stored on the slice and echoed (D75)", () => {
  const dir = sandbox();
  const path = writeQueue(dir, CANCEL_CLASSES.map((name) => slice(name, [`${name}.mjs`])));
  for (const name of CANCEL_CLASSES) {
    const result = cli(dir, ["cancel", name, "--queue", REL, "--reason", `ends as ${name}`, "--class", name]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.json.cancelClass, name);
  }
  const stored = JSON.parse(readFileSync(path, "utf8")).slices;
  assert.deepEqual(stored.map((item) => item.cancelClass), [...CANCEL_CLASSES]);
  assert.equal(cli(dir, ["validate", "--queue", REL]).status, 0, "the stored queue validates");
});

check("report: queue.cancelClasses counts cancelled slices per class and counts a legacy cancelled row as unclassified (D75)", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"]), slice("C", ["c.mjs"]), slice("D", ["d.mjs"]),
    slice("OLD", ["old.mjs"], { state: "cancelled", holdReason: "cancelled before classes existed" })]);
  const empty = cli(dir, ["report", "--queue", REL, "--now", NOW]);
  assert.equal(empty.status, 0, empty.stdout + empty.stderr);
  assert.deepEqual(empty.json.queue.cancelClasses, { budget: 0, "wrong-premise": 0, "review-defect": 0, "integrated-elsewhere": 0, superseded: 0, unclassified: 1 });
  for (const [id, name] of [["A", "budget"], ["B", "budget"], ["C", "superseded"]]) assert.equal(cli(dir, ["cancel", id, "--queue", REL, "--reason", "x", "--class", name]).status, 0);
  const counted = cli(dir, ["report", "--queue", REL, "--now", NOW]);
  assert.deepEqual(counted.json.queue.cancelClasses, { budget: 2, "wrong-premise": 0, "review-defect": 0, "integrated-elsewhere": 0, superseded: 1, unclassified: 1 });
});

// PF-66 (report 05): every verb names its repository with --root, so a cancel needs no `cd`.
check("root: --root points every verb at another repository and a relative --queue is read from it", () => {
  const dir = sandbox();
  const elsewhere = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"])]);
  const validated = cli(elsewhere, ["validate", "--root", dir, "--queue", REL]);
  assert.equal(validated.status, 0, validated.stdout + validated.stderr);
  const cancelled = cli(elsewhere, ["cancel", "A", "--root", dir, "--queue", REL, "--reason", "ends elsewhere", "--class", "integrated-elsewhere"]);
  assert.equal(cancelled.status, 0, cancelled.stdout + cancelled.stderr);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).slices[0].state, "cancelled");
  assert.equal(cli(elsewhere, ["report", "--root", dir, "--queue", REL, "--now", NOW]).json.queue.cancelClasses["integrated-elsewhere"], 1);
  const missing = cli(elsewhere, ["validate", "--root", join(dir, "absent"), "--queue", REL]);
  assert.equal(missing.status, 2);
  assert.equal(missing.json.code, "SQ-USAGE");
  assert.equal(cli(elsewhere, ["validate", "--root", dir, "--root", dir, "--queue", REL]).json.code, "SQ-USAGE", "--root given twice is a usage error");
});

// C33-FAN (AC-108): `wave` returns the parallel wave of the ready slices as one prepared, read-only result.
const waveIds = (result) => result.json.wave.map((member) => member.id);

check("wave: two independent ready slices come back as ONE wave with the probe command, the scope and the agent type of each", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"], { briefing: { ref: "scratch/pkg-a.json" } }), slice("B", ["lib/b/**"], { tier: "mechanic" }), slice("C", ["c.mjs"], { state: "deferred", holdReason: "later" })]);
  const result = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.json.ok, true);
  assert.equal(result.json.verb, "wave");
  assert.equal(result.json.waveSchema, "pipeline.slice-queue-wave.v1");
  assert.deepEqual(waveIds(result), ["A", "B"]);
  assert.deepEqual(result.json.serialized, []);
  assert.equal(result.json.reason, null);
  const [a, b] = result.json.wave;
  assert.equal(a.title, "slice A");
  assert.deepEqual(a.writeScope, ["a.mjs"]);
  assert.equal(a.tier, "implementor");
  assert.equal(a.agentType, "goldfish-implementor");
  assert.equal(b.agentType, "goldfish-mechanic");
  assert.equal(a.briefingRef, "scratch/pkg-a.json", "the row's briefing ref is its own field");
  assert.equal(a.probe, "node <plugin-root>/scripts/dispatch-briefing.mjs probe --package <package.json>", "the ref is a briefing file, so the probe names the closed package placeholder");
  assert.equal(b.probe, a.probe);
  assert.equal(b.briefingRef, null);
  assert.match(result.json.instruction, /Dispatch every slice of `wave` now, one Agent call each/u);
  assert.match(result.json.instruction, /after each `finish`, dispatch the slices in its `nowReady` at once, without waiting for the rest of the wave/u);
  assert.match(result.json.instruction, /call `wave` again only to recover the full picture/u);
  assert.match(result.json.instruction, /same turn/u);
  assert.match(result.json.instruction, /defer <id> --reason/u);
});

check("wave: a dependent slice is not in the wave (it is listed as waiting with its dependency) until its dependency is done", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"], { dependsOn: ["A"] }), slice("C", ["c.mjs"])]);
  const before = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.equal(before.status, 0, before.stdout + before.stderr);
  assert.deepEqual(waveIds(before), ["A", "C"]);
  assert.deepEqual(before.json.waiting.map((entry) => entry.sliceId), ["B"]);
  assert.equal(before.json.waiting[0].reasons[0].code, "dependency");
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", "dispatch-record-A.json"), `${JSON.stringify({ taskId: "A", outcome: "completed" })}\n`);
  const after = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.deepEqual(waveIds(after), ["B", "C"]);
  assert.deepEqual(after.json.waiting, []);
});

check("wave: nothing ready returns an EMPTY wave with a reason code and exits 0", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"], { state: "deferred", holdReason: "later" }), slice("B", ["b.mjs"], { dependsOn: ["A"] })]);
  const result = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.json.wave, []);
  assert.deepEqual(result.json.serialized, []);
  assert.equal(result.json.reason.code, "SQW-NO-READY");
  assert.match(result.json.reason.text, /no ready slice/iu);
  assert.deepEqual(waveIds(cli(dir, ["wave", "--queue", REL, "--now", NOW, "--limit", "3"])), []);
});

check("wave: the verb is read-only -- the queue is byte for byte unchanged, no file or directory appears and no ledger is created", () => {
  const dir = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"])]);
  const before = readFileSync(path);
  const listing = () => readdirSync(dir, { recursive: true }).sort();
  const listed = listing();
  const result = cli(dir, ["wave", "--queue", REL, "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(readFileSync(path).equals(before), "queue file must be unchanged");
  assert.deepEqual(listing(), listed, "wave must create nothing");
});

check("wave: --limit keeps the first slices in queue order and serializes the rest with the capacity code; a bad --limit exits 2", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("Z", ["z.mjs"]), slice("A", ["a.mjs"]), slice("M", ["m.mjs"])]);
  const limited = cli(dir, ["wave", "--queue", REL, "--now", NOW, "--limit", "1"]);
  assert.equal(limited.status, 0, limited.stdout + limited.stderr);
  assert.deepEqual(waveIds(limited), ["Z"]);
  assert.deepEqual(limited.json.serialized.map((entry) => [entry.id, entry.code, entry.cause]), [["A", "PDP-BLOCKED-CAPACITY", "capacity"], ["M", "PDP-BLOCKED-CAPACITY", "capacity"]]);
  assert.deepEqual(waveIds(cli(dir, ["wave", "--queue", REL, "--now", NOW])), ["Z", "A", "M"], "queue order, not id order");
  for (const bad of ["0", "x", "-1"]) assert.equal(cli(dir, ["wave", "--queue", REL, "--limit", bad]).status, 2, bad);
});

check("wave: an absent queue exits 4 and names how to create one, a missing --queue and an unknown flag exit 2, an invalid queue exits 3", () => {
  const dir = sandbox();
  const absent = cli(dir, ["wave", "--queue", REL]);
  assert.equal(absent.status, 4);
  assert.equal(absent.json.code, "SQ-NOT-FOUND");
  assert.match(absent.json.repair, /slice-queue\.mjs add --init-feature/u);
  assert.equal(cli(dir, ["wave"]).status, 2);
  assert.equal(cli(dir, ["wave", "--queue", REL, "--nope", "1"]).status, 2);
  writeQueue(dir, [slice("A", ["lib/x.mjs"]), slice("B", ["lib/x.mjs"])]);
  const invalid = cli(dir, ["wave", "--queue", REL]);
  assert.equal(invalid.status, 3);
  assert.ok(codes(invalid.json.errors).includes("SQ-OVERLAP"));
});

check("planWave: an overlapping ready slice (a glob over a literal) is serialized behind the wave member with its reason; two self-commit slices cannot share a wave", () => {
  const row = (id, writeScope, extra = {}) => ({ id, title: `slice ${id}`, writeScope, tier: "implementor", commitMode: "host-commit", loadClass: "light", protected: false, briefingRef: null, ...extra });
  const overlap = queueCli.planWave([row("A", ["lib/**"]), row("B", ["lib/x.mjs"]), row("C", ["docs/c.md"])]);
  assert.deepEqual(overlap.wave.map((member) => member.id), ["A", "C"]);
  assert.equal(overlap.serialized.length, 1);
  assert.equal(overlap.serialized[0].id, "B");
  assert.equal(overlap.serialized[0].code, "PDP-BLOCKED-RESOURCE");
  assert.deepEqual(overlap.serialized[0].blockers, ["A"]);
  assert.match(overlap.serialized[0].reason, /write scope overlaps A/u);
  assert.equal(overlap.serialized[0].cause, "scope-overlap");
  const commits = queueCli.planWave([row("S1", ["a.mjs"], { commitMode: "self-commit" }), row("S2", ["b.mjs"], { commitMode: "self-commit" }), row("H", ["h.mjs"])]);
  assert.deepEqual(commits.wave.map((member) => member.id), ["S1", "H"]);
  assert.deepEqual(commits.serialized.map((entry) => [entry.id, entry.blockers]), [["S2", ["S1"]]]);
  assert.match(commits.serialized[0].reason, /self-commit/u);
  assert.equal(commits.serialized[0].cause, "self-commit");
  const guarded = queueCli.planWave([row("P1", ["a.mjs"], { protected: true }), row("P2", ["b.mjs"], { protected: true })]);
  assert.deepEqual(guarded.wave.map((member) => member.id), ["P1"]);
  assert.match(guarded.serialized[0].reason, /protected/u);
  assert.equal(guarded.serialized[0].cause, "protected");
  assert.deepEqual(queueCli.planWave([]), { wave: [], serialized: [] });
});

check("usage: the verb list, the script header and the help text of the usage error name the wave verb", () => {
  const dir = sandbox();
  const unknown = cli(dir, ["nope"]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.json.message, /\|wave\b/u);
  const header = readFileSync(CLI, "utf8").slice(0, 3000);
  assert.match(header, /wave \[--limit N\]/u);
  assert.match(header, /pipeline\.slice-queue-wave\.v1/u);
});

// C68 D17: slices that share a written file are one slice, and the serial depth of the queue is capped at `add` time only.
const addArgs = (id, scope, dependsOn) => ["add", "--queue", REL, "--id", id, "--title", `slice ${id}`, "--write-scope", scope, ...(dependsOn === undefined ? [] : ["--depends-on", dependsOn])];

check("add: a slice that raises the serial depth above 3 succeeds (exit 0) and emits non-blocking SQ-SERIAL-DEPTH advisory warning; --max-serial-depth raises the threshold and approve-serial-depth stays backward-compatible", () => {
  const dir = sandbox();
  assert.equal(cli(dir, [...addArgs("A", "a.mjs"), "--init-feature", "demo"]).status, 0);
  assert.equal(cli(dir, addArgs("B", "b.mjs", "A")).status, 0);
  assert.equal(cli(dir, addArgs("C", "c.mjs", "B")).status, 0, "depth 3 is at the advisory threshold");
  const path = join(dir, ...REL.split("/"));
  const advised = cli(dir, addArgs("D", "d.mjs", "C"));
  assert.equal(advised.status, 0, advised.stdout + advised.stderr);
  assert.equal(advised.json.ok, true);
  assert.equal(advised.json.added, "D");
  const warning = advised.json.warnings.find((entry) => entry.code === "SQ-SERIAL-DEPTH");
  assert.ok(warning, JSON.stringify(advised.json.warnings));
  assert.equal(warning.serialDepth, 4);
  assert.equal(warning.maxSerialDepth, 3);
  assert.deepEqual(warning.criticalPath, ["A", "B", "C", "D"]);
  assert.match(warning.message, /A -> B -> C -> D/u);
  assert.match(warning.message, /bundl/iu);
  assert.match(warning.message, /provider-before-consumer/u);
  assert.doesNotMatch(warning.message, /refused/u);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).slices.map((item) => item.id), ["A", "B", "C", "D"]);

  // Invalid --max-serial-depth still exits 2 SQ-USAGE without mutating.
  const beforeInvalid = readFileSync(path);
  for (const bad of ["0", "17", "x", "2.5", "-1"]) assert.equal(cli(dir, [...addArgs("E", "e.mjs", "D"), "--max-serial-depth", bad]).status, 2, bad);
  assert.ok(readFileSync(path).equals(beforeInvalid));

  // PO Option A: 4-stage architecture chain (core -> shopping -> meals -> shell) succeeds without PO gate.
  const archDir = sandbox();
  for (const [id, scope, dep] of [["core", "core.mjs"], ["shopping", "shopping.mjs", "core"], ["meals", "meals.mjs", "shopping"], ["shell", "shell.mjs", "meals"]]) {
    const res = cli(archDir, [...addArgs(id, scope, dep), ...(id === "core" ? ["--init-feature", "arch"] : [])]);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    if (id === "shell") {
      const warn4 = res.json.warnings.find((entry) => entry.code === "SQ-SERIAL-DEPTH");
      assert.ok(warn4, JSON.stringify(res.json.warnings));
      assert.deepEqual(warn4.criticalPath, ["core", "shopping", "meals", "shell"]);
    }
  }

  // --max-serial-depth 5 suppresses warning at depth 5, never SQ-SERIAL-DEPTH-PO-REQUIRED; --max-serial-depth 2 warns without blocking.
  const raised = cli(dir, [...addArgs("E", "e.mjs", "D"), "--max-serial-depth", "5"]);
  assert.equal(raised.status, 0, raised.stdout + raised.stderr);
  assert.equal(raised.json.warnings.some((entry) => entry.code === "SQ-SERIAL-DEPTH"), false);
  const stricter = cli(dir, [...addArgs("Z", "z.mjs"), "--max-serial-depth", "2"]);
  assert.equal(stricter.status, 0, stricter.stdout + stricter.stderr);
  assert.equal(stricter.json.warnings.find((entry) => entry.code === "SQ-SERIAL-DEPTH")?.maxSerialDepth, 2);

  // Backward compatibility: approve-serial-depth verb still works cleanly for existing callers without crashing.
  gitInit(dir);
  const sha = "a".repeat(64);
  const approve = (flags, env = {}) => cli(dir, ["approve-serial-depth", "--plan-sha256", sha, ...flags], env);
  const noLabel = { HOME: join(dir, "no-home"), USERPROFILE: join(dir, "no-home") };
  assert.equal(approve(["--depth", "4", "--by", "Pat"]).json.code, "SQ-SERIAL-DEPTH-APPROVAL-UNCONFIRMED");
  assert.equal(approve(["--depth", "4", "--po-confirmed-in-chat"], noLabel).json.code, "SQ-SERIAL-DEPTH-APPROVAL-BY");
  assert.equal(approve(["--depth", "3", "--po-confirmed-in-chat", "--by", "Pat"]).json.code, "SQ-SERIAL-DEPTH-APPROVAL-INPUT");
  assert.equal(cli(dir, ["approve-serial-depth", "--plan-sha256", "abc", "--depth", "4", "--po-confirmed-in-chat", "--by", "Pat"]).json.code, "SQ-SERIAL-DEPTH-APPROVAL-INPUT");
  const approved = approve(["--depth", "4", "--po-confirmed-in-chat", "--by", "Pat"]);
  assert.equal(approved.status, 0, approved.stdout + approved.stderr);
  assert.deepEqual([approved.json.mode, approved.json.approvedBy, approved.json.depth, approved.json.planSha256], ["chat-attributed-unattested", "Pat", 4, sha]);
});

// C72b D1 (B6 feature half, AC-264): `releases` as a queue key and as `add --releases`; the wave and `finish` read the release as the order it is.
check("C72b D1 releases: add --releases orders the released slices after the new one; wave waits, serialDepth counts the edge, and finish names the released slice in nowReady", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("B", ["b.mjs"]), slice("C", ["c.mjs"])]);
  const added = cli(dir, [...addArgs("A", "a.mjs"), "--releases", "B,C"]);
  assert.equal(added.status, 0, added.stdout + added.stderr);
  const stored = JSON.parse(readFileSync(join(dir, ...REL.split("/")), "utf8")).slices;
  assert.deepEqual(stored.find((item) => item.id === "A").releases, ["B", "C"], "the declaration is stored on the releasing slice");
  assert.equal(stored.find((item) => item.id === "B").dependsOn, undefined, "the released slices are not rewritten");
  const wave = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.equal(wave.status, 0, wave.stdout + wave.stderr);
  assert.deepEqual(wave.json.wave.map((member) => member.id), ["A"], "only the releaser is dispatchable");
  assert.deepEqual(wave.json.waiting.map((entry) => entry.sliceId).sort(), ["B", "C"]);
  assert.equal(wave.json.serialDepth, 2);
  assert.deepEqual(wave.json.criticalPath, ["A", "B"]);
  assert.deepEqual(finishWith(dir, "A").nowReady.map((member) => member.id).sort(), ["B", "C"], "the finish of the releaser releases what it declared");
  const unknown = cli(dir, [...addArgs("Q", "q.mjs"), "--releases", "NOPE"]);
  assert.equal(unknown.status, 3, unknown.stdout + unknown.stderr);
  assert.ok(JSON.stringify(unknown.json).includes("SQ-RELEASE-UNKNOWN"), JSON.stringify(unknown.json));
});

check("C72b D1 releases: a release edge counts in serialDepth (non-blocking SQ-SERIAL-DEPTH warning when > 3), and cancelling the releaser frees the slices it released", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"], { dependsOn: ["A"] }), slice("C", ["c.mjs"], { dependsOn: ["B"] })]);
  const path = join(dir, ...REL.split("/"));
  const advised = cli(dir, [...addArgs("D", "d.mjs"), "--releases", "A"]);
  assert.equal(advised.status, 0, advised.stdout + advised.stderr);
  const warn4 = advised.json.warnings.find((entry) => entry.code === "SQ-SERIAL-DEPTH");
  assert.ok(warn4, JSON.stringify(advised.json.warnings));
  assert.equal(warn4.serialDepth, 4);
  assert.match(warn4.message, /D -> A -> B -> C/u);
  assert.equal(cli(dir, [...addArgs("E", "e.mjs"), "--releases", "C"]).status, 0);
  const cancelled = cli(dir, ["cancel", "E", "--queue", REL, "--reason", "not needed", "--class", "superseded"]);
  assert.equal(cancelled.status, 0, cancelled.stdout + cancelled.stderr);
  const after = JSON.parse(readFileSync(path, "utf8")).slices;
  assert.equal(after.find((item) => item.id === "E").releases, undefined, "a cancelled slice no longer holds anything back");
  assert.deepEqual(cancelled.json.released, ["C"]);
});

check("an existing queue over the threshold warns (SQ-SERIAL-DEPTH) on validate, add and depend, always exit 0", () => {
  const dir = sandbox();
  const chain = ["A", "B", "C", "D", "E"].map((id, index, ids) => slice(id, [`${id.toLowerCase()}.mjs`], index === 0 ? {} : { dependsOn: [ids[index - 1]] }));
  writeQueue(dir, [...chain, slice("X", ["x.mjs"]), slice("Y", ["y.mjs"])]);
  const validated = cli(dir, ["validate", "--queue", REL]);
  assert.equal(validated.status, 0, validated.stdout + validated.stderr);
  assert.ok(codes(validated.json.warnings).includes("SQ-SERIAL-DEPTH"), JSON.stringify(validated.json.warnings));
  const unrelated = cli(dir, addArgs("Z", "z.mjs"));
  assert.equal(unrelated.status, 0, unrelated.stdout + unrelated.stderr);
  assert.ok(codes(unrelated.json.warnings).includes("SQ-SERIAL-DEPTH"), "the warning stays visible");
  const shallow = cli(dir, addArgs("W", "w.mjs", "X"));
  assert.equal(shallow.status, 0, "a slice that does not raise the depth succeeds");
  const deeper = cli(dir, addArgs("F", "f.mjs", "E"));
  assert.equal(deeper.status, 0, deeper.stdout + deeper.stderr);
  assert.equal(deeper.json.warnings.find((entry) => entry.code === "SQ-SERIAL-DEPTH")?.serialDepth, 6);
  const depend = cli(dir, ["depend", "Y", "E", "--queue", REL]);
  assert.equal(depend.status, 0, "depend extends the queue and warns: " + depend.stdout + depend.stderr);
  assert.ok(codes(depend.json.warnings).includes("SQ-SERIAL-DEPTH"));
});

// C69 I1 (AC-239): `add` measures the serial depth the way `wave` does, over the slices that are not done or cancelled; a done slice is known by its terminal dispatch record.
check("add: a queue whose first three chained slices are done emits no SQ-SERIAL-DEPTH warning for a fourth chained slice; with nothing done it emits SQ-SERIAL-DEPTH", () => {
  const dir = sandbox();
  const chain = ["A", "B", "C"].map((id, index, ids) => slice(id, [`${id.toLowerCase()}.mjs`], index === 0 ? {} : { dependsOn: [ids[index - 1]] }));
  writeQueue(dir, chain);
  const path = join(dir, ...REL.split("/"));
  const withOpen = cli(dir, addArgs("D", "d.mjs", "C"));
  assert.equal(withOpen.status, 0, withOpen.stdout + withOpen.stderr);
  assert.equal(withOpen.json.warnings.find((entry) => entry.code === "SQ-SERIAL-DEPTH")?.serialDepth, 4);
  writeQueue(dir, chain);
  mkdirSync(join(dir, "evidence"), { recursive: true });
  for (const id of ["A", "B", "C"]) writeFileSync(join(dir, "evidence", `dispatch-record-${id}.json`), `${JSON.stringify({ taskId: id, outcome: "completed" })}\n`);
  const accepted = cli(dir, addArgs("D", "d.mjs", "C"));
  assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
  assert.equal(codes(accepted.json.warnings).includes("SQ-SERIAL-DEPTH"), false, "done slices are not counted in open serial depth");
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).slices.map((item) => item.id), ["A", "B", "C", "D"]);
  // A hand-back is not done: with A and B done and C only handed back (outcome partial), the live chain C -> D has 2, E behind D makes 3 (no warning), F makes 4 (advisory warning, exit 0).
  writeFileSync(join(dir, "evidence", "dispatch-record-C.json"), `${JSON.stringify({ taskId: "C", outcome: "partial" })}\n`);
  const atThree = cli(dir, addArgs("E", "e.mjs", "D"));
  assert.equal(atThree.status, 0, "C -> D -> E is a chain of 3");
  assert.equal(codes(atThree.json.warnings).includes("SQ-SERIAL-DEPTH"), false);
  const deeper = cli(dir, addArgs("F", "f.mjs", "E"));
  assert.equal(deeper.status, 0, deeper.stdout + deeper.stderr);
  const warn4 = deeper.json.warnings.find((entry) => entry.code === "SQ-SERIAL-DEPTH");
  assert.ok(warn4, JSON.stringify(deeper.json.warnings));
  assert.match(warn4.message, /C -> D -> E -> F/u);
});

check("wave: the receipt carries serialDepth (longest dependsOn chain over non-terminal slices) and criticalPath, and they shrink when a slice is done", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"], { dependsOn: ["A"] }), slice("C", ["c.mjs"], { dependsOn: ["B"] }), slice("E", ["e.mjs"])]);
  const before = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.equal(before.status, 0, before.stdout + before.stderr);
  assert.equal(before.json.serialDepth, 3);
  assert.deepEqual(before.json.criticalPath, ["A", "B", "C"]);
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", "dispatch-record-A.json"), `${JSON.stringify({ taskId: "A", outcome: "completed" })}\n`);
  const after = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.equal(after.json.serialDepth, 2);
  assert.deepEqual(after.json.criticalPath, ["B", "C"]);
  writeQueue(dir, [slice("H", ["h.mjs"], { state: "deferred", holdReason: "later" })]);
  const idle = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.equal(idle.json.serialDepth, 1, "a held slice is not terminal");
  assert.deepEqual(idle.json.criticalPath, ["H"]);
  writeQueue(dir, []);
  assert.equal(cli(dir, ["wave", "--queue", REL, "--now", NOW]).json.serialDepth, 0, "an empty queue has depth 0");
  const deep = ["P", "Q", "R", "S"].map((id, index, ids) => slice(id, [`${id.toLowerCase()}.mjs`], index === 0 ? {} : { dependsOn: [ids[index - 1]] }));
  writeQueue(dir, deep);
  const over = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.equal(over.status, 0);
  assert.equal(over.json.serialDepth, 4);
  assert.ok(codes(over.json.warnings).includes("SQ-SERIAL-DEPTH"));
});

// C70-V (X9): a dispatch step that lacks the slice id was answered with a bare positional count; the missing field, the verb and the working next command must be named.
check("usage: a verb that needs a slice id and gets none names the missing id, the verb and the working command; nothing is written (X9)", () => {
  const dir = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"])]);
  const before = readFileSync(path);
  const flagsOf = { defer: ["--reason", "later"], hold: ["--po-question", "q"], cancel: ["--reason", "x", "--class", "budget"], reap: ["--reason", "x"], finish: [], depend: [] };
  for (const [verb, flags] of Object.entries(flagsOf)) {
    const result = cli(dir, [verb, "--queue", REL, ...flags]);
    assert.equal(result.status, 2, verb);
    assert.equal(result.json.code, "SQ-USAGE", verb);
    assert.equal(result.json.verb, verb, `${verb}: the refusal names the verb it refused`);
    assert.match(result.json.message, /slice id/u, `${verb}: the missing field is named`);
    assert.match(result.json.message, /<id>/u, `${verb}: the missing field is named as the placeholder`);
    assert.match(result.json.repair, new RegExp(`slice-queue\\.mjs ${verb} <id>`, "u"), `${verb}: the repair is the working command`);
  }
  const depend = cli(dir, ["depend", "A", "--queue", REL]);
  assert.equal(depend.status, 2);
  assert.match(depend.json.message, /<depends-on-id>/u, "the second missing positional is named too");
  assert.match(depend.json.repair, /slice-queue\.mjs depend <id> <depends-on-id>/u);
  const extra = cli(dir, ["defer", "A", "B", "--queue", REL, "--reason", "x"]);
  assert.equal(extra.status, 2);
  assert.match(extra.json.message, /1 slice id/u, "a surplus positional says how many were expected");
  assert.ok(readFileSync(path).equals(before), "a usage refusal never touches the queue");
});

check("an absent queue and an unknown slice id each carry the working next command (X9: not a bare missing source)", () => {
  const dir = sandbox();
  for (const args of [["next"], ["validate"], ["defer", "A", "--reason", "x"], ["report"]]) {
    const absent = cli(dir, [args[0], ...args.slice(1), "--queue", REL]);
    assert.equal(absent.status, 4, args[0]);
    assert.equal(absent.json.code, "SQ-NOT-FOUND", args[0]);
    assert.match(absent.json.repair, /slice-queue\.mjs add --init-feature/u, `${args[0]}: the repair creates the queue`);
    assert.match(absent.json.repair, /--queue <path>/u, `${args[0]}: the repair also names an existing queue`);
  }
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"])]);
  const unknown = cli(dir, ["defer", "ZZ", "--queue", REL, "--reason", "x"]);
  assert.equal(unknown.status, 4);
  assert.equal(unknown.json.code, "SQ-NOT-FOUND");
  assert.deepEqual(unknown.json.knownSliceIds, ["A", "B"], "the lookup lists the ids it does know");
  assert.match(unknown.json.repair, /slice-queue\.mjs next/u, "the repair names the command that lists the slices");
});

check("C71 J holdModulePackages: without a gate every row stays; with the vertical-slice gate the module cut is held with the typed code and the next step, the rest is planned", () => {
  const row = (id, writeScope) => ({ id, title: `slice ${id}`, writeScope, tier: "implementor", commitMode: "host-commit", loadClass: "light", protected: false, briefingRef: null });
  const rows = [row("slice-core", ["src/core/**"]), row("thin-path", ["src/path/**"]), row("slice-api", ["src/api/**"])];
  assert.deepEqual(queueCli.holdModulePackages(rows, null), { rows, held: [] });
  const gate = { code: "DBG-VERTICAL-SLICE-FIRST", message: "Next step: brief the thin path first", held: (id) => id.startsWith("slice-") };
  const split = queueCli.holdModulePackages(rows, gate);
  assert.deepEqual(split.rows.map((entry) => entry.id), ["thin-path"], "a package with explicit paths and no module stays offered");
  assert.deepEqual(split.held.map((entry) => [entry.id, entry.code, entry.cause]), [["slice-core", "DBG-VERTICAL-SLICE-FIRST", "vertical-slice-first"], ["slice-api", "DBG-VERTICAL-SLICE-FIRST", "vertical-slice-first"]]);
  assert.match(split.held[0].reason, /Next step: /u);
  assert.deepEqual(queueCli.planWave(split.rows).wave.map((member) => member.id), ["thin-path"]);
});

check("C71 J wave: a repository with no readable feature profile offers every ready slice as before", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("slice-core", ["src/core/a.mjs"]), slice("thin-path", ["src/path/a.mjs"])]);
  const result = cli(dir, ["wave", "--queue", REL, "--now", NOW]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.json.wave.map((member) => member.id), ["slice-core", "thin-path"]);
  assert.equal(result.json.serialized.some((entry) => entry.cause === "vertical-slice-first"), false);
});

// C72 W1-B (B6): an empty wave while ready slices are held back says so, instead of "no ready slice".
check("C72 W1-B wave: an empty wave whose ready slices are all held by the vertical-slice gate names them and the next step, never 'no ready slice'", () => {
  const counts = { live: 1, blocked: 0, held: 0, done: 0 };
  const held = [{ id: "slice-core", code: "DBG-VERTICAL-SLICE-FIRST", cause: "vertical-slice-first", reason: "Next step: brief the thin path first" }];
  const answer = queueCli.emptyWaveAnswer({ counts, held });
  assert.equal(answer.reason.code, "SQW-ALL-HELD");
  assert.match(answer.reason.text, /slice-core/u);
  assert.match(answer.reason.text, /Next step: brief the thin path first/u);
  assert.doesNotMatch(answer.instruction, /Nothing is ready/u);
  const none = queueCli.emptyWaveAnswer({ counts, held: [] });
  assert.equal(none.reason.code, "SQW-NO-READY");
  assert.match(none.instruction, /Nothing is ready/u);
});

// C72 W3-R1 (C26/C42): `progress` reads each running dispatch's last recorded progress; nothing is written, no new state file is read or made.
check("C72 W3-R1 progress: a running slice shows its launch, last activity and the last log entry of its dispatch record; the queue file is unchanged", () => {
  const dir = sandbox();
  const path = writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"])]);
  const before = readFileSync(path, "utf8");
  appendEvent(join(dir, "git-common"), "claude", "sess-1", { type: "launch", sliceId: "A", agentType: "goldfish-implementor", model: "m", writeScopeHash: "a".repeat(64), commitMode: "diff-only", at: "2026-10-05T10:00:00.000Z" });
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", "dispatch-record-A.json"), `${JSON.stringify({ taskId: "A", outcome: "in-progress", log: [{ phase: "orient", toolUseCount: 3 }, { phase: "implement", toolUseCount: 41, note: "first suite green" }] })}\n`);
  const result = cli(dir, ["progress", "--queue", REL, "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.json.verb, "progress");
  assert.deepEqual(result.json.running.map((row) => row.sliceId), ["A"]);
  assert.equal(result.json.running[0].launchedAt, "2026-10-05T10:00:00.000Z");
  assert.equal(typeof result.json.running[0].lastActivityAt, "string");
  assert.deepEqual(result.json.running[0].lastLog, { phase: "implement", toolUseCount: 41, note: "first suite green" });
  assert.equal(readFileSync(path, "utf8"), before, "progress never writes the queue");
});

check("C72 W3-R1 progress: without a session it still answers (no ledger rows), and a slice without a record has no lastLog", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"])]);
  const result = cli(dir, ["progress", "--queue", REL, "--now", NOW]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.json.running, []);
  assert.equal(typeof result.json.registry.status, "string", "the registry readback names its status even when no governed course is resolvable");
});

check("C72 W3-R1 requalify: the slice id is required (usage with the working command), and with no governed registry the refusal is typed, never a crash", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"])]);
  const missing = cli(dir, ["requalify", "--queue", REL]);
  assert.equal(missing.status, 2);
  assert.equal(missing.json.code, "SQ-USAGE");
  assert.match(missing.json.repair, /slice-queue\.mjs requalify <id>/u);
  const refused = cli(dir, ["requalify", "A", "--queue", REL]);
  assert.equal(refused.status, 3, refused.stdout + refused.stderr);
  assert.equal(refused.json.ok, false);
  assert.match(refused.json.code, /^(SQ|NGHS)-/u);
});

check("C72 W3-R1 requalify: the item is found by its dispatch id, then by its item id, and an unknown id finds none", () => {
  const items = [{ itemId: "AC-1", dispatchId: "S-1", pendingSha256: "a".repeat(64) }, { itemId: "AC-2", dispatchId: "S-2", pendingSha256: "b".repeat(64) }];
  assert.equal(queueCli.findDeliveryItem(items, "S-2").pendingSha256, "b".repeat(64));
  assert.equal(queueCli.findDeliveryItem(items, "AC-1").pendingSha256, "a".repeat(64));
  assert.equal(queueCli.findDeliveryItem(items, "S-9"), null);
});

// C72 W4-RT3 (AC-264, closest accepted criterion): progress reads the registry without its lock. A read that raced a write is a typed note beside the answer, never a
// failure of the verb (the lock-free read itself is proven against a held registry lock in lib/native-goldfish-host-stop-pair.test.mjs, case W4RT3-4).
check("C72 W4-RT3 progress: the registry part keeps the typed note of a lock-free read that raced a write, and an observation lists only the active items", () => {
  const raced = queueCli.progressRegistry({ status: "refused", code: "SQ-ITEM-READ-RACED", note: "the registry changed while it was read" });
  assert.deepEqual(raced, { status: "refused", code: "SQ-ITEM-READ-RACED", note: "the registry changed while it was read" });
  const plain = queueCli.progressRegistry({ status: "refused", code: "SQ-ITEM-REGISTRY-UNAVAILABLE" });
  assert.deepEqual(plain, { status: "refused", code: "SQ-ITEM-REGISTRY-UNAVAILABLE" });
  const observed = queueCli.progressRegistry({ status: "observed", items: [{ itemId: "AC-1", dispatchId: "S-1", phase: "active", checkpoint: null, pendingSha256: "a".repeat(64) }, { itemId: "AC-2", dispatchId: "S-2", phase: "integrated", checkpoint: null }] });
  assert.deepEqual(observed, { status: "observed", active: [{ itemId: "AC-1", dispatchId: "S-1", phase: "active", checkpoint: null }] });
  // C75 N1 (T-S7 follow-up, AC-264 closest accepted criterion): the verbs print where each done slice's delivery comes from, and the registry repair once, only for a derived read.
  const slices = [{ id: "A", status: "done", delivery: "delivered (derived from commits)" }, { id: "B", status: "done", delivery: "delivered (integration record)" }, { id: "C", status: "ready" }];
  const fault = { code: "SDC-AUTHORITY-UNAVAILABLE", repair: "run the registry repair" };
  assert.deepEqual(queueCli.deliveryReadback({ slices }, fault), { delivered: [{ sliceId: "A", delivery: "delivered (derived from commits)" }, { sliceId: "B", delivery: "delivered (integration record)" }], registryRepair: "run the registry repair" });
  assert.deepEqual(queueCli.deliveryReadback({ slices }, undefined), { delivered: [{ sliceId: "A", delivery: "delivered (derived from commits)" }, { sliceId: "B", delivery: "delivered (integration record)" }] });
  assert.deepEqual(queueCli.deliveryReadback({ slices: [{ id: "C", status: "ready" }] }, fault), {}, "nothing done: nothing printed, not even the repair");
});

// C74 W4b (C26/C42, AC-264 closest accepted criterion): the progress readback of C72 W3-R1 already answers a running slice; a slice whose finish the ledger recorded is no longer listed as running.
check("C74 W4b progress: a finished slice leaves the running list while a still running one keeps its last log entry", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"])]);
  const common = join(dir, "git-common");
  for (const id of ["A", "B"]) appendEvent(common, "claude", "sess-1", { type: "launch", sliceId: id, agentType: "goldfish-implementor", model: "m", writeScopeHash: "a".repeat(64), commitMode: "diff-only", at: "2026-10-05T10:00:00.000Z" });
  appendEvent(common, "claude", "sess-1", { type: "finish", sliceId: "A", how: "record", at: "2026-10-05T10:30:00.000Z" });
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", "dispatch-record-B.json"), `${JSON.stringify({ taskId: "B", outcome: "in-progress", log: [{ phase: "verify", toolUseCount: 90 }] })}\n`);
  const result = cli(dir, ["progress", "--queue", REL, "--now", NOW, ...ledgerArgs(dir)]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.json.running.map((row) => row.sliceId), ["B"], "A finished, B runs");
  assert.deepEqual(result.json.running[0].lastLog, { phase: "verify", toolUseCount: 90 });
});

// C87-W6B (AC-264): atomic pre-spawn wave-check gate validates phase === implementation, materialized architecture, and disjoint write scopes.
check("C87-W6B wave-check: exits 3 (SQ-WAVE-PRECONDITION-FAILED) on non-implementation phase or unmaterialized architecture, writing nothing", () => {
  const dir = sandbox();
  const qPath = writeQueue(dir, [slice("A", ["a.mjs"]), slice("B", ["b.mjs"])]);
  mkdirSync(join(dir, "project"), { recursive: true });
  mkdirSync(join(dir, "architecture", "map"), { recursive: true });
  writeFileSync(join(dir, "architecture", "map", "index.md"), "# Architecture Navigation Map Index\n\n## Governed Modules\n");
  writeFileSync(join(dir, "project", "pipeline-state.json"), `${JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "feat-1", phase: "design" } })}\n`);
  const beforeListing = readdirSync(dir, { recursive: true }).sort();
  const beforeQueue = readFileSync(qPath, "utf8");
  const badPhase = cli(dir, ["wave-check", "--root", dir, "--queue", REL, "--now", NOW]);
  assert.equal(badPhase.status, 3, badPhase.stdout + badPhase.stderr);
  assert.equal(badPhase.json.ok, false);
  assert.equal(badPhase.json.code, "SQ-WAVE-PRECONDITION-FAILED");
  assert.equal(badPhase.json.preconditions.ready, false);
  assert.deepEqual(badPhase.json.preconditions.phase, { status: "design", ok: false });
  assert.ok(badPhase.json.preconditions.blockers.some((b) => b.code === "WAVE-PHASE-NOT-IMPLEMENTATION" && /set-phase --phase implementation/u.test(b.repair)));
  assert.deepEqual(readdirSync(dir, { recursive: true }).sort(), beforeListing, "wave-check must write nothing");
  assert.equal(readFileSync(qPath, "utf8"), beforeQueue);

  writeFileSync(join(dir, "project", "pipeline-state.json"), `${JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "feat-1", phase: "implementation" } })}\n`);
  rmSync(join(dir, "architecture", "map", "index.md"));
  const missingArch = cli(dir, ["wave-check", "--root", dir, "--queue", REL, "--now", NOW]);
  assert.equal(missingArch.status, 3, missingArch.stdout + missingArch.stderr);
  assert.equal(missingArch.json.code, "SQ-WAVE-PRECONDITION-FAILED");
  assert.equal(missingArch.json.preconditions.architecture.ok, false);
  assert.ok(missingArch.json.preconditions.blockers.some((b) => b.code === "WAVE-ARCHITECTURE-NOT-MATERIALIZED" && /pipeline-state\.mjs materialize-architecture/u.test(b.repair)));

  writeFileSync(join(dir, "architecture", "map", "index.md"), "# Architecture Map\n\nStatus: design-pending. Coverage: unknown.\n");
  const pendingScaffold = cli(dir, ["wave-check", "--root", dir, "--queue", REL, "--now", NOW]);
  assert.equal(pendingScaffold.status, 3, pendingScaffold.stdout + pendingScaffold.stderr);
  assert.ok(pendingScaffold.json.preconditions.blockers.some((b) => b.code === "WAVE-ARCHITECTURE-NOT-MATERIALIZED"));
});

check("C87-W6B wave-check & wave: exits 0 with preconditions.ready true when implementation phase, materialized architecture, and disjoint scopes hold; assessWavePreconditions catches scope overlap", () => {
  const dir = sandbox();
  writeQueue(dir, [slice("A", ["src/a.mjs"]), slice("B", ["src/b.mjs"])]);
  mkdirSync(join(dir, "project"), { recursive: true });
  mkdirSync(join(dir, "architecture", "map"), { recursive: true });
  writeFileSync(join(dir, "architecture", "map", "index.md"), "# Architecture Navigation Map Index\n\n## Governed Modules\n");
  writeFileSync(join(dir, "project", "pipeline-state.json"), `${JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "feat-1", phase: "implementation" } })}\n`);
  const checked = cli(dir, ["wave-check", "--root", dir, "--queue", REL, "--now", NOW]);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.equal(checked.json.ok, true);
  assert.equal(checked.json.verb, "wave-check");
  assert.deepEqual(checked.json.preconditions, {
    ready: true,
    phase: { status: "implementation", ok: true },
    architecture: { status: "materialized", ok: true },
    scopeDisjoint: true,
    blockers: [],
  });
  assert.deepEqual(waveIds(checked), ["A", "B"]);
  const waved = cli(dir, ["wave", "--root", dir, "--queue", REL, "--now", NOW]);
  assert.equal(waved.status, 0, waved.stdout + waved.stderr);
  assert.deepEqual(waved.json.preconditions, checked.json.preconditions);

  const overlap = queueCli.assessWavePreconditions(dir, { wave: [{ id: "A", writeScope: ["src/**"] }, { id: "B", writeScope: ["src/b.mjs"] }] });
  assert.equal(overlap.ready, false);
  assert.equal(overlap.scopeDisjoint, false);
  assert.ok(overlap.blockers.some((b) => b.code === "WAVE-SCOPE-OVERLAP"));
});

assert.equal(cases.length, 49,"the complete CLI corpus must be registered before execution begins");
process.on("exit", () => {
  for (const dir of sandboxes) rmSync(dir, { recursive: true, force: true });
});
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({
  cases,
  fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
});
