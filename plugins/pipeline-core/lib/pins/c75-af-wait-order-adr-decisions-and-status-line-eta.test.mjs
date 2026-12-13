// SPDX-License-Identifier: SUL-1.0
// C75 AF (Claude 070_15 report V4, V6, V13; PO tiles 2026-12-03; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged):
//   V4  the proof-wait order (command in the visible text first, then the wait, a refused wait reissued unchanged) stated in the skill, not only in two producers;
//   V6  a detail question inside an approved ADR is decided by the Elephant, not put to the PO (15.6 h stall on "move pwa.js to core?" with ADR-0003 already deciding the cut);
//   V13 the status line carries slices done/open and a rough remaining time marked `estimate`, from the finished slices of the feature, read-only.
// Namespace imports: a missing export fails one case with an assertion, never the whole file at load.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as queueLib from "../slice-queue.mjs";

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
const REFERENCES = "../../skills/pipeline-start/references/";

test("C75 AF V4 push-approval.md and happy-path.md state the signing command handoff under Signature Waiter v2 (auto and off)", () => {
  const pushApproval = read(`${REFERENCES}push-approval.md`).replace(/\s+/gu, " ");
  assert.match(pushApproval, /hands over `poNow` verbatim once[\s\S]*Signature Waiter v2 \(`gates\.signature_wait: auto`, default\)[\s\S]*Claude Code \(`run_in_background: true`\) and Antigravity \(`run_command` with `WaitMsBeforeAsync: 500`\) start `proof-wait\.mjs` in the background first and emit `poNow` as their final visible message[\s\S]*Codex emits `poNow` verbatim in commentary first and then runs `proof-wait\.mjs` as one foreground `exec_command`/u, "push-approval.md: Signature Waiter v2 auto handoff");
  assert.match(pushApproval, /`gates\.signature_wait: off` in `pipeline\.user\.yaml` or `PIPELINE_SIGNATURE_WAIT=off` opts out to chat-reply mode \(emit `poNow` in the final visible message, stop without launching `proof-wait\.mjs`, and wait for the PO's chat reply\)/u, "push-approval.md: Signature Waiter v2 off opt-out");
  const happyPath = read(`${REFERENCES}happy-path.md`).replace(/\s+/gu, " ");
  assert.match(happyPath, /same message gives the PO the exact signing command, relayed verbatim/u, "happy-path.md: signing command relayed verbatim");
});

test("C75 AF V6 roles/elephant.md carries the rule for decisions inside an approved ADR, and the vendored copy is the same file", () => {
  const canon = read("../../../../roles/elephant.md");
  const section = canon.slice(canon.indexOf("### EL-12 (MUST)"), canon.indexOf("### EL-12 (MUST)") + 3000).replace(/\s+/gu, " ");
  assert.match(section, /detail question that falls inside an approved ADR/u);
  assert.match(section, /decides it itself, states the reason in the dispatch record or the handover/u);
  assert.match(section, /names it in the next status line/u);
  assert.match(section, /asks the PO only when the question contradicts the ADR or leaves its approved scope/u);
  assert.equal(read("../../roles/elephant.md"), canon, "plugins/pipeline-core/roles/elephant.md is byte-identical to roles/elephant.md");
});

const MIN = 60_000;
const T0 = Date.parse("2026-12-03T08:00:00.000Z");
const at = (minute) => new Date(T0 + minute * MIN).toISOString();
const launch = (sliceId, minute) => ({ type: "launch", sliceId, at: at(minute) });
const finish = (sliceId, minute, how = "elephant") => ({ type: "finish", sliceId, at: at(minute), how });
const slice = (id, status) => ({ id, status });
const counts = (overrides = {}) => ({ ready: 0, live: 0, held: 0, blocked: 0, done: 0, cancelled: 0, ...overrides });

test("C75 AF V13 the progress of a queue names done and open slices, and a rough remaining time marked estimate after two finished slices", () => {
  assert.equal(typeof queueLib.sliceProgress, "function", "the pure progress reader is exported");
  const events = [launch("a", 0), finish("a", 40), launch("b", 5), finish("b", 55), launch("c", 10), finish("c", 70)];
  const slices = [slice("a", "done"), slice("b", "done"), slice("c", "done"), slice("d", "ready")];
  const one = queueLib.sliceProgress({ slices, counts: counts({ done: 3, ready: 1 }), events });
  assert.deepEqual(one, { done: 3, open: 1, finishedWithDuration: 3, estimate: "~50 min (estimate)" }, "median 50 min times 1 open slice");
  const three = queueLib.sliceProgress({ slices, counts: counts({ done: 3, ready: 1, live: 1, blocked: 1 }), events });
  assert.equal(three.open, 3);
  assert.equal(three.estimate, "~2.5 h (estimate)", "150 min reads as hours from 120 min on");
});

test("C75 AF V13 fewer than two finished slices, or nothing open, give no estimate and still name done and open", () => {
  assert.equal(typeof queueLib.sliceProgress, "function");
  const slices = [slice("a", "done"), slice("b", "ready"), slice("c", "ready")];
  const lone = queueLib.sliceProgress({ slices, counts: counts({ done: 1, ready: 2 }), events: [launch("a", 0), finish("a", 30)] });
  assert.deepEqual(lone, { done: 1, open: 2, finishedWithDuration: 1, estimate: null });
  assert.deepEqual(queueLib.sliceProgress({ slices, counts: counts({ done: 1, ready: 2 }), events: [] }), { done: 1, open: 2, finishedWithDuration: 0, estimate: null }, "no ledger events");
  const drained = queueLib.sliceProgress({ slices: [slice("a", "done"), slice("b", "done")], counts: counts({ done: 2 }), events: [launch("a", 0), finish("a", 30), launch("b", 0), finish("b", 30)] });
  assert.equal(drained.open, 0);
  assert.equal(drained.estimate, null, "nothing open, nothing to estimate");
});

test("C75 AF V13 only a done slice with a launch and a completed finish counts; a reap, a slice done from commits and a cancelled slice do not; a relaunch uses its last pair", () => {
  assert.equal(typeof queueLib.sliceProgress, "function");
  const slices = [slice("a", "done"), slice("b", "done"), slice("derived", "done"), slice("gone", "cancelled"), slice("reaped", "done"), slice("next", "ready")];
  const events = [
    launch("a", 0), finish("a", 100, "reap"), launch("a", 200), finish("a", 230), // relaunched: the last pair, 30 min
    launch("b", 0), finish("b", 50),
    launch("gone", 0), finish("gone", 500),
    launch("reaped", 0), finish("reaped", 5, "reap"),
    finish("derived", 1), // a finish with no launch: no duration
  ];
  const result = queueLib.sliceProgress({ slices, counts: counts({ done: 4, cancelled: 1, ready: 1 }), events });
  assert.equal(result.finishedWithDuration, 2, "a and b only");
  assert.equal(result.estimate, "~40 min (estimate)", "median of 30 and 50 is 40 min, one open slice");
});

test("C75 AF V13 a damaged event list never throws and never refuses: no estimate", () => {
  assert.equal(typeof queueLib.sliceProgress, "function");
  const slices = [slice("a", "done"), slice("b", "done"), slice("n", "ready")];
  const damaged = [{ type: "launch", sliceId: "a", at: "not a time" }, { type: "finish", sliceId: "a", at: at(3) }, launch("b", 10), finish("b", 5), null, "x", { type: "finish" }];
  const result = queueLib.sliceProgress({ slices, counts: counts({ done: 2, ready: 1 }), events: damaged });
  assert.deepEqual(result, { done: 2, open: 1, finishedWithDuration: 0, estimate: null });
  for (const events of [undefined, null, "events", 7]) assert.equal(queueLib.sliceProgress({ slices, counts: counts({ done: 2, ready: 1 }), events }).estimate, null);
});

test("C75 AF V13 the report verb carries the progress, the continuation reference tells the status line to quote it, and nothing writes state", () => {
  const verb = read("../../scripts/slice-queue.mjs");
  const report = verb.slice(verb.indexOf("function verbReport"), verb.indexOf("/** C72 W3-R1: the last `log` entry"));
  assert.match(report, /sliceProgress\(\{ slices: status\.slices, counts: status\.counts, events: ledgerEvents \}\)/u, "report computes the progress from the status and the ledger events it already reads");
  assert.match(report, /counts: status\.counts, progress,/u, "report answers queue.progress");
  assert.doesNotMatch(report, /writeFileSync|appendEvent|ledgerAppend|writeWorkingQueue/u, "the progress is a pure read");
  const continuation = read(`${REFERENCES}implementation-continuation.md`).replace(/\s+/gu, " ");
  assert.match(continuation, /`slice-queue\.mjs report --queue/u);
  assert.match(continuation, /`queue\.progress`/u);
  assert.match(continuation, /\(estimate\)/u);
  assert.match(continuation, /fewer than two/u);
});
