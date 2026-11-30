// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { hostCommitWaitCommand, readNativeGoldfishStopOutcome, writeNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";
import { appendEvent, DEFAULT_STALE_AFTER_MINUTES } from "../lib/fanout-ledger.mjs";
import { waitForHostCommit } from "./wait-host-commit.mjs";

const SCRIPT = fileURLToPath(new URL("./wait-host-commit.mjs", import.meta.url));
const AFTER = "2026-11-10T08:00:00.000Z";
const at = (iso) => () => new Date(iso);
const inside = (body) => { const commonDir = mkdtempSync(join(tmpdir(), "whc-")); try { return body(commonDir); } finally { rmSync(commonDir, { recursive: true, force: true }); } };
const clock = () => { let t = 0; return { now: () => t, pause: (ms) => { t += ms; } }; };
const COMMITTED = { status: "authored-commit-recorded", code: "NGHF-AUTHORED-RECORD-VERIFIED", commit: "a".repeat(40), integration: { status: "integrated" } };

test("a finished stop answers at once with its commit and tells the agent to go on in this turn", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: COMMITTED, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  const { exitCode, result } = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
  assert.equal(exitCode, 0);
  assert.equal(result.status, "committed");
  assert.equal(result.commit, COMMITTED.commit);
  assert.equal(result.integration, "integrated");
  assert.match(result.message, /same turn/u);
}));

// C71 O (AC-264 binding): the follow-ups of a complete return travel in the committed dispatch record; the waiter reads them from there so the Coordinator sees them without a recovery.
const withRecord = (log, body, { taskId = "fix-1", raw = null } = {}) => inside((commonDir) => {
  const root = mkdtempSync(join(tmpdir(), "whc-root-"));
  try { mkdirSync(join(root, "evidence")); writeFileSync(join(root, "evidence", "dispatch-record-fix-1.json"), raw ?? JSON.stringify({ schema: "pipeline.dispatch-record.v4", taskId, log })); return body(commonDir, root); }
  finally { rmSync(root, { recursive: true, force: true }); }
});
const committedAt = (commonDir) => writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: COMMITTED, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
test("C71 O: a committed stop names the follow-ups its dispatch record carries, in order, and says to brief them separately", () => withRecord([
  { phase: "host-dispatch-prepared", toolUseCount: 1, note: "Host launch call observed." },
  { phase: "host-follow-up", toolUseCount: 1, note: "first outside item" }, { phase: "host-follow-up", toolUseCount: 1, note: "second outside item" },
], (commonDir, root) => {
  committedAt(commonDir);
  const { exitCode, result } = waitForHostCommit({ root, dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
  assert.equal(exitCode, 0);
  assert.equal(result.status, "committed");
  assert.deepEqual(result.followUps, ["first outside item", "second outside item"]);
  assert.match(result.message, /2 follow-ups/u);
  assert.match(result.message, /brief/u);
}));
test("C71 O: a committed stop without follow-ups, without a readable record, or with another dispatch's record answers exactly as before, with no followUps key", () => {
  for (const [label, log, options] of [["no entry", [{ phase: "host-return-observed", toolUseCount: 1 }], {}], ["not json", [], { raw: "{" }], ["other task", [{ phase: "host-follow-up", toolUseCount: 1, note: "x" }], { taskId: "fix-2" }]]) {
    withRecord(log, (commonDir, root) => {
      committedAt(commonDir);
      const { result } = waitForHostCommit({ root, dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
      assert.equal(result.status, "committed", label);
      assert.equal(Object.hasOwn(result, "followUps"), false, label);
      assert.doesNotMatch(result.message, /follow-up/u, label);
    }, options);
  }
});

// C71 O2 (AC-264 binding): the stop outcome carries the follow-ups of the committed return itself, so the wait answers them without the dispatch record, and the hook line names their count.
const withFollowUps = (followUps) => ({ ...COMMITTED, followUps });
const writeWith = (commonDir, result) => writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
const waitFix = (commonDir, root = "unused") => waitForHostCommit({ root, dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
test("C71 O2: the stop outcome records the committed return's followUps and the wait answers them from the outcome alone", () => inside((commonDir) => {
  writeWith(commonDir, withFollowUps(["src/a.mjs:3 pins the old text", "check X is red at the base too: case ids a, b"]));
  assert.deepEqual(readNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", after: AFTER }).followUps, ["src/a.mjs:3 pins the old text", "check X is red at the base too: case ids a, b"]);
  const { exitCode, result } = waitFix(commonDir);
  assert.equal(exitCode, 0);
  assert.equal(result.status, "committed");
  assert.deepEqual(result.followUps, ["src/a.mjs:3 pins the old text", "check X is red at the base too: case ids a, b"]);
  assert.match(result.message, /2 follow-ups/u);
  assert.match(result.message, /brief/u);
}));
test("C71 O2: the stored list is bounded and cleaned (10 entries, 500 characters, strings only, blank dropped), and a missing, empty or malformed list reads as none", () => inside((commonDir) => {
  writeWith(commonDir, withFollowUps(["  kept  ", "", "   ", 7, null, ...Array.from({ length: 12 }, (_, index) => `item ${index}`), "x".repeat(600)]));
  const stored = readNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", after: AFTER }).followUps;
  assert.equal(stored.length, 10);
  assert.equal(stored[0], "kept");
  assert.ok(stored.every((entry) => typeof entry === "string" && entry !== "" && entry.length <= 500));
  assert.equal(waitFix(commonDir).result.followUps.length, 10);
  for (const [label, followUps] of [["absent", undefined], ["empty", []], ["not a list", "text"], ["only blanks", ["", "  "]]]) {
    writeWith(commonDir, withFollowUps(followUps));
    const outcome = readNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", after: AFTER });
    assert.equal(Object.hasOwn(outcome, "followUps"), false, `${label}: the stored record keeps its earlier shape`);
    const { result } = waitFix(commonDir);
    assert.equal(Object.hasOwn(result, "followUps"), false, label);
    assert.doesNotMatch(result.message, /follow-up/u, label);
  }
}));
test("C71 O2: a record written before this change (no followUps key) still answers from the dispatch record, and the outcome's list wins when both carry one", () => withRecord([
  { phase: "host-follow-up", toolUseCount: 1, note: "recorded item" },
], (commonDir, root) => {
  committedAt(commonDir);
  assert.deepEqual(waitFix(commonDir, root).result.followUps, ["recorded item"]);
  writeWith(commonDir, withFollowUps(["outcome item"]));
  assert.deepEqual(waitFix(commonDir, root).result.followUps, ["outcome item"], "the outcome is read first and the two lists are not merged");
}));
test("C71 O2: the SubagentStop line names the follow-up count when the committed result carries any, and is byte-identical without", async () => {
  const { nativeGoldfishHookMessage } = await import("../hooks/native-goldfish-host.mjs");
  const base = { status: "authored-commit-recorded", code: "NGHF-AUTHORED-RECORD-VERIFIED", commit: "a".repeat(40), record: { target: "evidence/dispatch-record-fix-1.json" } };
  const plain = nativeGoldfishHookMessage(base);
  assert.doesNotMatch(plain, /follow-up/u);
  assert.equal(nativeGoldfishHookMessage({ ...base, followUps: [] }), plain, "an empty list says nothing");
  assert.match(nativeGoldfishHookMessage({ ...base, followUps: ["one"] }), /1 follow-up\b/u);
  assert.match(nativeGoldfishHookMessage({ ...base, followUps: ["one", "two", "three"] }), /3 follow-ups/u);
  assert.ok(nativeGoldfishHookMessage({ ...base, followUps: ["one"] }).startsWith(plain), "the sentence is appended, the earlier text is unchanged");
});

// Candidate 33 (T28, case (i) of the background-Goldfish pin): a replayed SubagentStop finds the pending state consumed and the receipt present; it must not
// replace the record of the stop that committed, or the waiter answers stop-failed for a delivery that is committed.
test("T28: a replayed stop that finds no pending state or an existing receipt leaves the committed outcome in place", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: COMMITTED, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: { status: "not-applicable", code: "NGHF-PENDING-UNAVAILABLE", commit: null }, message: "replay", now: at("2026-11-10T08:00:40.000Z") });
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: { status: "not-applicable", code: "NGHF-RECEIPT-EXISTS", commit: null }, message: "replay", now: at("2026-11-10T08:00:41.000Z") });
  const { exitCode, result } = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
  assert.equal(exitCode, 0);
  assert.equal(result.status, "committed");
  assert.equal(result.commit, COMMITTED.commit);
}));

test("T28: a stop that really failed after an earlier committed record still replaces it, and a first failure is written as before", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: COMMITTED, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: { status: "recovery-required", code: "NGHF-COMMIT-EXCEPTION", commit: null }, message: "inspect", now: at("2026-11-10T08:00:40.000Z") });
  assert.equal(waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() }).result.status, "stop-failed");
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-2", result: { status: "not-applicable", code: "NGHF-PENDING-UNAVAILABLE", commit: null }, message: "no pending", now: at("2026-11-10T08:00:40.000Z") });
  assert.equal(waitForHostCommit({ root: "unused", dispatch: "fix-2", after: AFTER }, { commonDir, ...clock() }).result.status, "stop-failed");
}));

// C29 K-38 (Glossover): "integration":"refused" came back without a reason, and the Elephant could not tell whether a step was needed.
test("C29 K-38: a refused Main integration names its code and reason and says the delivery is committed and not re-dispatched", () => inside((commonDir) => {
  const refused = { ...COMMITTED, integration: { status: "refused", code: "SDC-AUTHORITY-CAS", reason: "reference-preimage-changed" } };
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: refused, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  const { exitCode, result } = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
  assert.equal(exitCode, 0);
  assert.equal(result.status, "committed");
  assert.equal(result.integration, "refused");
  assert.equal(result.integrationCode, "SDC-AUTHORITY-CAS");
  assert.equal(result.integrationReason, "reference-preimage-changed");
  assert.match(result.message, /refused \(SDC-AUTHORITY-CAS: reference-preimage-changed\)/u);
  assert.match(result.message, /do not re-dispatch/u);
  assert.match(result.message, /Dispatch: fix-1 \(goldfish\)/u);
  assert.match(result.message, /the stop recorded no slice id/u, "without a recorded slice id the release stays conditional");
  // With the recorded slice id the message states the fact: the same id releases the dependents, a different one does not.
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-3", result: { ...refused, delivery: { pendingSha256: "a".repeat(64), sliceId: "fix-3" } }, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  const same = waitForHostCommit({ root: "unused", dispatch: "fix-3", after: AFTER }, { commonDir, ...clock() }).result;
  assert.equal(same.sliceId, "fix-3");
  assert.match(same.message, /names slice fix-3, so the commit evidence releases its dependents/u);
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-4", result: { ...refused, delivery: { pendingSha256: "a".repeat(64), sliceId: "ITEM-B" } }, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  const other = waitForHostCommit({ root: "unused", dispatch: "fix-4", after: AFTER }, { commonDir, ...clock() }).result;
  assert.match(other.message, /names fix-4 but the slice is ITEM-B, so the commit evidence does not release its dependents/u);
  // An integrated stop carries no integration detail and no note.
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-2", result: COMMITTED, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  const clean = waitForHostCommit({ root: "unused", dispatch: "fix-2", after: AFTER }, { commonDir, ...clock() }).result;
  assert.equal(Object.hasOwn(clean, "integrationCode"), false);
  assert.doesNotMatch(clean.message, /refused/u);
}));

test("a stop that finishes during the wait is seen by the next poll", () => inside((commonDir) => {
  const ticking = clock();
  const pause = (ms) => { ticking.pause(ms); if (ticking.now() >= 6_000) writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: COMMITTED, message: "ok", now: at("2026-11-10T08:00:30.000Z") }); };
  const { result } = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER }, { commonDir, now: ticking.now, pause });
  assert.equal(result.status, "committed");
  assert.equal(result.waitedSeconds, 6);
}));

test("neither another dispatch's outcome nor an earlier attempt under the same id answers for this one", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "other", result: COMMITTED, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: COMMITTED, message: "ok", now: at("2026-11-10T07:59:59.000Z") });
  const { exitCode, result } = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER, timeoutSeconds: 3 }, { commonDir, ...clock() });
  assert.equal(exitCode, 0);
  assert.equal(result.status, "still-waiting");
  assert.equal(result.code, "WHC-NO-STOP-OUTCOME-YET");
  assert.match(result.message, /identical command once more/u);
}));

test("a stop without a commit hands over its own recovery and exits non-zero", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: { status: "recovery-required", code: "NGHF-COMMIT-EXCEPTION", commit: null }, message: "inspect the worktree", now: at("2026-11-10T08:00:30.000Z") });
  const { exitCode, result } = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
  assert.equal(exitCode, 1);
  assert.equal(result.status, "stop-failed");
  assert.equal(result.code, "NGHF-COMMIT-EXCEPTION");
  assert.match(result.message, /inspect the worktree/u);
}));

test("a budget checkpoint is its own status and claims no commit", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: { status: "checkpoint-recorded", code: "NGHF-CHECKPOINT-RESERVATION-LIVE", commit: null }, message: "", now: at("2026-11-10T08:00:30.000Z") });
  const { exitCode, result } = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
  assert.equal(exitCode, 0);
  assert.equal(result.status, "checkpoint");
  assert.equal(result.commit, undefined);
  // C29d T3: the four routes with their commands, the scope-change one with the fitting class and a new successor id.
  assert.match(result.message, /slice-queue\.mjs cancel fix-1 --started --reason "<why>" --class budget/u);
  assert.match(result.message, /slice-queue\.mjs cancel fix-1 --started --reason "<why>" --class wrong-premise, then land any diff it left with goldfish-host-commit-recover\.mjs plan\/apply --dispatch-id fix-1, then dispatch a successor briefing under a NEW id/u);
  assert.match(result.message, /complete except an out-of-scope item: land it with goldfish-host-commit-recover\.mjs plan\/apply --dispatch-id fix-1, no cancel/u);
  // The record stays on disk and a continued child gets no new notice: the printed time must step past it.
  assert.equal(result.nextAfter, "2026-11-10T08:00:30.001Z");
  assert.match(result.message, /--after 2026-11-10T08:00:30\.001Z/u);
  const next = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: result.nextAfter, timeoutSeconds: 1 }, { commonDir, ...clock() });
  assert.equal(next.result.status, "still-waiting");
}));

// C67 TO3 (AC-175 binding): a still-waiting answer names the dispatch's latest recorded stop even when it lies before --after, so "no new stop" is told from "a stop was dropped".
const BASE_WAIT = "The stop has not finished yet. Run this identical command once more in this same turn. If it answers still-waiting again, check whether the child is still running; if it has ended, inspect the working tree and recover with scripts/goldfish-host-commit-recover.mjs.";
const stillWaiting = (commonDir, after = "2026-11-10T09:00:00.000Z") => waitForHostCommit({ root: "unused", dispatch: "fix-1", after, timeoutSeconds: 3 }, { commonDir, ...clock() });

test("C67 TO3 (a): a checkpoint before --after is named as the latest stop with its nextAfter, and the answer stays still-waiting", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: { status: "checkpoint-recorded", code: "NGHF-CHECKPOINT-RESERVATION-LIVE", commit: null }, message: "", now: at("2026-11-10T08:00:30.000Z") });
  const { exitCode, result } = stillWaiting(commonDir);
  assert.equal(exitCode, 0);
  assert.equal(result.status, "still-waiting");
  assert.equal(result.code, "WHC-NO-STOP-OUTCOME-YET");
  assert.deepEqual(result.latestStop, { code: "NGHF-CHECKPOINT-RESERVATION-LIVE", status: "checkpoint-recorded", observedAt: "2026-11-10T08:00:30.000Z", nextAfter: "2026-11-10T08:00:30.001Z" });
  assert.match(result.message, /The latest recorded stop of this dispatch is a checkpoint at 2026-11-10T08:00:30\.000Z, before --after: no stop has followed it\. If you continued the child after that stop, it has not stopped again yet, or the continuation did not resume it; a continuation does not start a turn on its own\./u);
}));

test("C67 TO3 (b): an already committed stop before --after is named with its commit and the later-work route", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: COMMITTED, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  const { exitCode, result } = stillWaiting(commonDir);
  assert.equal(exitCode, 0);
  assert.equal(result.status, "still-waiting");
  assert.deepEqual(result.latestStop, { code: "NGHF-AUTHORED-RECORD-VERIFIED", status: "authored-commit-recorded", observedAt: "2026-11-10T08:00:30.000Z", nextAfter: "2026-11-10T08:00:30.001Z", commit: "a".repeat(40) });
  assert.match(result.message, new RegExp(`This dispatch already committed \\(${"a".repeat(40)}\\) at 2026-11-10T08:00:30\\.000Z; a later stop is never committed twice\\. Land later work with goldfish-host-commit-recover\\.mjs or brief a successor\\.`, "u"));
}));

test("C67 TO3 (c): any other earlier stop names only its code and observedAt", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: { status: "recovery-required", code: "NGHF-COMMIT-EXCEPTION", commit: null }, message: "x", now: at("2026-11-10T08:00:30.000Z") });
  const { exitCode, result } = stillWaiting(commonDir);
  assert.equal(exitCode, 0);
  assert.equal(result.status, "still-waiting");
  assert.equal(result.latestStop.code, "NGHF-COMMIT-EXCEPTION");
  assert.equal(result.latestStop.status, "recovery-required");
  assert.equal(result.latestStop.commit, undefined);
  assert.match(result.message, /The latest recorded stop of this dispatch is NGHF-COMMIT-EXCEPTION at 2026-11-10T08:00:30\.000Z\./u);
  assert.doesNotMatch(result.message, /checkpoint at|already committed/u);
}));

test("C67 TO3: with no record at all, or only another dispatch's, the answer is byte-identical to before and carries no latestStop", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "other", result: COMMITTED, message: "ok", now: at("2026-11-10T08:00:30.000Z") });
  const { exitCode, result } = stillWaiting(commonDir);
  assert.equal(exitCode, 0);
  assert.equal(Object.hasOwn(result, "latestStop"), false);
  assert.deepEqual(Object.keys(result), ["schema", "status", "code", "dispatch", "waitedSeconds", "message"]);
  assert.ok(result.message.startsWith(`${BASE_WAIT} The host's pending state records no running dispatch under this id`));
  assert.ok(result.message.endsWith("(only when no Goldfish runs; the registry is retained aside, nothing is deleted)."));
  assert.doesNotMatch(result.message, /latest recorded stop/u);
}));

// C33-FR1 (AC-108; T17 (2)/(5), T23 (2)): the steps after a stop without a commit are always the same three, so the messages print them in order.
const inOrder = (text, patterns) => { let from = 0; for (const pattern of patterns) { const at = text.slice(from).search(pattern); assert.notEqual(at, -1, `${pattern} missing or out of order in: ${text}`); from += at + 1; } };

test("C33-FR1 T17 (5): still-waiting for a child that has ended names the exact recovery commands, in order, and the heal that follows", () => inside((commonDir) => {
  const { exitCode, result } = waitForHostCommit({ root: "/proj/root", dispatch: "fix-1", after: AFTER, timeoutSeconds: 3 }, { commonDir, ...clock() });
  assert.equal(exitCode, 0);
  assert.equal(result.status, "still-waiting");
  assert.match(result.message, /identical command once more/u, "the original wait instruction stays");
  assert.match(result.message, /records no running dispatch under this id/u, "the host's own reading is stated as read-only, not as proof");
  assert.match(result.message, /read-only look at what would be landed/u);
  inOrder(result.message, [
    /goldfish-host-commit-recover\.mjs' plan --root '\/proj\/root' --dispatch-id fix-1/u,
    /goldfish-host-commit-recover\.mjs' apply --root '\/proj\/root' --dispatch-id fix-1 --expect-sha256 <planSha256 printed by plan>/u,
    /routine-repair\.mjs' run heal --no-goldfish-running --root '\/proj\/root' --reason "<why>"/u,
  ]);
  assert.match(result.message, /only when no Goldfish runs/u);
}));

// Written after the first run with a justification tied to item 2 of the slice ("when the child has ended without a host commit"): a dispatch that the host
// still records as running keeps the original sentence byte for byte and gets no landing steps (landing a live child's partial tree is not what the wait offers).
test("C33-FR1 T17 (5): a dispatch that the host still records as running keeps the original wait sentence and no landing steps", () => {
  const root = mkdtempSync(join(tmpdir(), "whc-run-"));
  try {
    const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(git("init", "-q").status, 0);
    const dir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pending-claude-x.json"), JSON.stringify({ runner: "claude", createdAtMs: Date.now(), binding: { dispatchId: "fix-1", candidateCommit: "a".repeat(40), allowedPaths: ["a.txt"] } }));
    const { result } = waitForHostCommit({ root, dispatch: "fix-1", after: AFTER, timeoutSeconds: 3 }, { commonDir: join(root, ".git"), ...clock() });
    assert.equal(result.status, "still-waiting");
    assert.equal(result.message, "The stop has not finished yet. Run this identical command once more in this same turn. If it answers still-waiting again, check whether the child is still running; if it has ended, inspect the working tree and recover with scripts/goldfish-host-commit-recover.mjs.");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C33-FR1 T17 (2)/T23 (2): a checkpoint lists the landing steps in order with the exact placeholders and the refusal that guards them", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: { status: "checkpoint-recorded", code: "NGHF-CHECKPOINT-RESERVATION-LIVE", commit: null }, message: "", now: at("2026-11-10T08:00:30.000Z") });
  const { result } = waitForHostCommit({ root: "/proj/root", dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
  assert.equal(result.status, "checkpoint");
  const landing = result.message.slice(result.message.indexOf("Landing a complete result"));
  assert.ok(landing.length > 0 && result.message.includes("Landing a complete result"), result.message);
  inOrder(landing, [
    /goldfish-host-commit-recover\.mjs' plan --root '\/proj\/root' --dispatch-id fix-1/u,
    /goldfish-host-commit-recover\.mjs' apply --root '\/proj\/root' --dispatch-id fix-1 --expect-sha256 <planSha256 printed by plan>/u,
    /routine-repair\.mjs' run heal --no-goldfish-running --root '\/proj\/root' --reason "<why>"/u,
  ]);
  assert.match(landing, /GHCR-OTHER-GOLDFISH-RUNNING/u);
  // The four routes and the continuation time stay as they were.
  assert.match(result.message, /slice-queue\.mjs cancel fix-1 --started --reason "<why>" --class budget/u);
  assert.equal(result.nextAfter, "2026-11-10T08:00:30.001Z");
}));

test("the launch notice command carries the exact flags and refuses what it cannot quote", () => {
  assert.equal(hostCommitWaitCommand({ root: "/r", dispatchId: "fix-1", after: AFTER, pluginRoot: "/p" }), `node '${join("/p", "scripts", "wait-host-commit.mjs")}' --root '/r' --dispatch fix-1 --after ${AFTER}`);
  assert.equal(hostCommitWaitCommand({ root: "/r'x", dispatchId: "fix-1", after: AFTER, pluginRoot: "/p" }), null);
  assert.equal(hostCommitWaitCommand({ root: "/r", dispatchId: "a b", after: AFTER, pluginRoot: "/p" }), null);
});

// C66 WP-4, S5 change C: a stop failure says what differed. The stop-outcome record carries no detail, so the paths come from the stop-failure
// diagnostic of THIS dispatch and THIS attempt (observedAt not before --after); an earlier attempt's paths never answer for this one.
const MISMATCH = { status: "recovery-required", code: "AGY-HOST-COMMIT-PATH-MISMATCH", commit: null };
const writeFailure = (commonDir, dispatchId, observedAt, detail, name = "stop-failure-0123456789abcdef.json") => {
  const dir = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-stop-failure.v1", dispatchId, toolUseId: "toolu_x", status: "recovery-required", code: MISMATCH.code, stage: null, reason: null, commit: null, detail, observedAt })}\n`);
};

test("C66 S5 C: a stop failure names its code and the extra and missing paths, and a failure of an earlier attempt or another dispatch names none", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: MISMATCH, message: "claim and change set differ", now: at("2026-11-10T08:00:30.000Z") });
  writeFailure(commonDir, "fix-1", "2026-11-10T08:00:30.000Z", { extraPaths: ["evidence/a-red.txt"], missingPaths: ["src/b.mjs", "src/c.mjs"], extraCount: 1, missingCount: 2 });
  const { exitCode, result } = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
  assert.equal(exitCode, 1);
  assert.equal(result.status, "stop-failed");
  assert.equal(result.code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  assert.deepEqual(result.extraPaths, ["evidence/a-red.txt"]);
  assert.deepEqual(result.missingPaths, ["src/b.mjs", "src/c.mjs"]);
  assert.match(result.message, /changed but not claimed evidence\/a-red\.txt/u);
  assert.match(result.message, /claimed but not changed src\/b\.mjs, src\/c\.mjs/u);
  assert.match(result.message, /goldfish-host-commit-recover\.mjs/u, "the recovery command follows the paths");
  // The same failure recorded before this attempt started (--after) is history.
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-2", result: MISMATCH, message: "differ", now: at("2026-11-10T08:00:30.000Z") });
  writeFailure(commonDir, "fix-2", "2026-11-10T07:00:00.000Z", { extraPaths: ["old.txt"], missingPaths: [] }, "stop-failure-fedcba9876543210.json");
  const earlier = waitForHostCommit({ root: "unused", dispatch: "fix-2", after: AFTER }, { commonDir, ...clock() }).result;
  assert.equal(earlier.status, "stop-failed");
  assert.equal(Object.hasOwn(earlier, "extraPaths"), false);
  // Another dispatch's failure record never answers for this one.
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-3", result: MISMATCH, message: "differ", now: at("2026-11-10T08:00:30.000Z") });
  const other = waitForHostCommit({ root: "unused", dispatch: "fix-3", after: AFTER }, { commonDir, ...clock() }).result;
  assert.equal(other.status, "stop-failed");
  assert.equal(Object.hasOwn(other, "extraPaths"), false);
  assert.equal(Object.hasOwn(other, "missingPaths"), false);
}));

test("C66 S5 C: only the side that is known is named, and a stop failure without any diagnostic keeps the old answer", () => inside((commonDir) => {
  writeNativeGoldfishStopOutcome({ commonDir, dispatchId: "fix-1", result: MISMATCH, message: "differ", now: at("2026-11-10T08:00:30.000Z") });
  writeFailure(commonDir, "fix-1", "2026-11-10T08:00:30.000Z", { missingPaths: ["src/b.mjs"] });
  const { result } = waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER }, { commonDir, ...clock() });
  assert.deepEqual(result.missingPaths, ["src/b.mjs"]);
  assert.equal(Object.hasOwn(result, "extraPaths"), false);
  assert.doesNotMatch(result.message, /changed but not claimed/u);
}));

// C66 WP-4, S1 change B: after the bounded window the answer is `stalled` (a notice with the runner's repair, never a kill) once the dispatch was silent past
// the fan-out ledger's stale threshold, else `still-waiting`. The dispatch is found in the session ledgers by its id; the budget counter of its agent
// is the heartbeat. A dispatch the ledger does not know keeps the old answer (no evidence of silence, no stall claim).
const WALL = Date.parse("2026-11-25T12:00:00.000Z");
const minutesBefore = (minutes) => WALL - minutes * 60_000;
// The shape the real writer produces (hooks/guard-dispatch.mjs launchEvents): no agentId. `agentId` is the ledger's optional binding to a budget counter
// (the heartbeat), which no writer sets today; the cases that pass one prove what the wait does when a ledger carries it.
function ledgerLaunch(commonDir, runner, sliceId, atMs, agentId = undefined) {
  appendEvent(commonDir, runner, "session-1", { type: "launch", at: new Date(atMs).toISOString(), sliceId, agentType: "pipeline-core:goldfish-deep", model: "m1", writeScopeHash: "a".repeat(64), commitMode: "host-commit", ...(agentId === undefined ? {} : { agentId }) });
}
function heartbeat(commonDir, agentId, atMs) {
  const dir = join(commonDir, "agent-pipeline", "dispatch-budget");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${agentId}.json`), "{}\n");
  utimesSync(join(dir, `${agentId}.json`), atMs / 1_000, atMs / 1_000);
}
const waitFor = (commonDir, dispatch = "fix-1", after = new Date(minutesBefore(90)).toISOString()) => waitForHostCommit({ root: "unused", dispatch, after, timeoutSeconds: 3 }, { commonDir, ...clock(), wallNow: () => WALL });

test("C66 S1 B: a dispatch silent past the stale threshold answers stalled with the runner's repair, and says it is not a kill", () => inside((commonDir) => {
  ledgerLaunch(commonDir, "antigravity", "fix-1", minutesBefore(80));
  const { exitCode, result } = waitFor(commonDir);
  assert.equal(exitCode, 0, "a notice, not a failure");
  assert.equal(result.status, "stalled");
  assert.equal(result.code, "WHC-DISPATCH-STALLED");
  assert.equal(result.dispatch, "fix-1");
  assert.equal(result.silentMinutes, 80);
  assert.equal(result.basis, "launch", "the real ledger binds no agent, so the silence is counted from the launch");
  assert.match(result.message, /counted from the launch/u, "the answer says plainly that no activity signal exists");
  assert.equal(result.runner, "antigravity");
  assert.equal(result.staleAfterMinutes, DEFAULT_STALE_AFTER_MINUTES);
  assert.match(result.repair, /inspect the child/iu);
  assert.match(result.repair, /message it/iu);
  assert.match(result.repair, /stop it and dispatch it again only if/iu);
  assert.match(result.repair, /legitimate long foreground run/iu);
  assert.match(result.repair, /never stop it because of this notice alone/iu);
  assert.match(result.message, /wait-host-commit\.mjs|identical command/u, "the wait can still be repeated");
}));

test("C66 S1 B: the repair names the runner's own way to reach the child", () => inside((commonDir) => {
  ledgerLaunch(commonDir, "claude", "fix-1", minutesBefore(80));
  const claude = waitFor(commonDir).result;
  assert.equal(claude.status, "stalled");
  assert.equal(claude.runner, "claude");
  assert.match(claude.repair, /SendMessage/u);
  assert.doesNotMatch(claude.repair, /subagent conversation/iu);
  ledgerLaunch(commonDir, "antigravity", "fix-2", minutesBefore(80));
  const agy = waitFor(commonDir, "fix-2").result;
  assert.equal(agy.runner, "antigravity");
  assert.match(agy.repair, /subagent conversation/iu);
  assert.doesNotMatch(agy.repair, /SendMessage/u);
}));

test("C66 S1 B: when the ledger binds the agent, its heartbeat decides: recent still-waiting (exactly as before), silent stalled", () => inside((commonDir) => {
  ledgerLaunch(commonDir, "antigravity", "fix-1", minutesBefore(80), "agent-1");
  heartbeat(commonDir, "agent-1", minutesBefore(2));
  const { exitCode, result } = waitFor(commonDir);
  assert.equal(exitCode, 0);
  assert.equal(result.status, "still-waiting");
  assert.equal(result.code, "WHC-NO-STOP-OUTCOME-YET");
  assert.equal(Object.hasOwn(result, "repair"), false);
  // Exactly at the threshold is not past it (the ledger's rule: more than the threshold).
  heartbeat(commonDir, "agent-1", minutesBefore(DEFAULT_STALE_AFTER_MINUTES));
  assert.equal(waitFor(commonDir).result.status, "still-waiting");
  heartbeat(commonDir, "agent-1", minutesBefore(25));
  const silent = waitFor(commonDir).result;
  assert.equal(silent.status, "stalled");
  assert.equal(silent.basis, "heartbeat");
  assert.equal(silent.silentMinutes, 25);
  assert.equal(silent.staleAfterMinutes, DEFAULT_STALE_AFTER_MINUTES);
  assert.doesNotMatch(silent.message, /counted from the launch/u);
}));

test("C66 S1 B: an agent bound but without a counter, and a codex launch, fall back to the launch time and the answer names it", () => inside((commonDir) => {
  ledgerLaunch(commonDir, "codex", "fix-1", minutesBefore(30), "agent-9");
  const stalled = waitFor(commonDir).result;
  assert.equal(stalled.status, "stalled");
  assert.equal(stalled.basis, "launch");
  assert.equal(stalled.silentMinutes, 30);
  ledgerLaunch(commonDir, "codex", "fix-2", minutesBefore(5), "agent-8");
  assert.equal(waitFor(commonDir, "fix-2").result.status, "still-waiting");
}));

test("C66 S1 B: a dispatch the ledger does not know, a launch of an earlier attempt, and another slice's heartbeat claim no stall", () => inside((commonDir) => {
  assert.equal(waitFor(commonDir).result.status, "still-waiting", "no ledger at all");
  ledgerLaunch(commonDir, "antigravity", "other", minutesBefore(80), "agent-5");
  heartbeat(commonDir, "agent-5", minutesBefore(60));
  assert.equal(waitFor(commonDir).result.status, "still-waiting", "the ledger knows another slice only");
  // A launch older than --after belongs to an earlier attempt: this attempt's silence starts at --after.
  ledgerLaunch(commonDir, "antigravity", "fix-1", minutesBefore(300));
  const recent = waitFor(commonDir, "fix-1", new Date(minutesBefore(3)).toISOString()).result;
  assert.equal(recent.status, "still-waiting");
}));

test("C66 S1 B: a damaged ledger line never breaks the wait", () => inside((commonDir) => {
  ledgerLaunch(commonDir, "antigravity", "fix-1", minutesBefore(80));
  const dir = join(commonDir, "agent-pipeline", "fanout");
  const [file] = readdirSync(dir);
  appendFileSync(join(dir, file), "{ not json\n");
  assert.equal(waitFor(commonDir).result.status, "stalled");
}));

test("the command line: one JSON line, usage is typed, --help is free", () => inside((root) => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  assert.equal(run("--help").status, 0);
  const usage = run("--root", root, "--dispatch", "fix-1");
  assert.equal(usage.status, 2);
  assert.equal(JSON.parse(usage.stdout).code, "WHC-USAGE");
  assert.equal(run("--root", root, "--dispatch", "fix-1", "--after", AFTER, "--timeout-seconds", "171").status, 2);
  const unreadable = run("--root", root, "--dispatch", "fix-1", "--after", AFTER, "--timeout-seconds", "1");
  assert.equal(unreadable.status, 1, unreadable.stdout);
  assert.equal(JSON.parse(unreadable.stdout).code, "WHC-REPOSITORY-UNREADABLE");
}));

test("C72b R5 (F1 follow-up): a stop that met a foreign observation names the sibling, the offending paths and the next step", async () => {
  const { nativeGoldfishHookMessage } = await import("../hooks/native-goldfish-host.mjs");
  const failure = { code: "NGHF-COMMIT-EXCEPTION", status: "recovery-required", dispatchId: "R9-OWN", reason: null, detail: { reason: "native-concurrent-foreign-observation", errorMessage: "native-concurrent-foreign-observation sibling R9-SIBLING path(s) docs/a.md, src/b.mjs and 2 more" } };
  const message = nativeGoldfishHookMessage(null, { stopFailure: failure, root: "/r" });
  assert.match(message, /sibling R9-SIBLING/u, "the sibling dispatch id is named");
  assert.match(message, /docs\/a\.md, src\/b\.mjs and 2 more/u, "the offending paths are named");
  assert.match(message, /wait for that sibling's stop to settle/u, "the next step is named");
  const unreadable = nativeGoldfishHookMessage(null, { stopFailure: { ...failure, detail: { reason: "native-concurrent-foreign-observation", errorMessage: "native-concurrent-foreign-observation sibling R9-SIBLING no readable observation record" } }, root: "/r" });
  assert.match(unreadable, /sibling R9-SIBLING no readable observation record/u);
});

// C73 G1 (AC-264 closest accepted criterion; CX14a): the wait is the runner-neutral readback of a hand-back's host commit. A Codex stop that left a stop-failure record but no
// stop outcome (an unresolved stop) is still answered "not committed", with its cause and the ONE recovery line; a replayed or unrelated record never flips a committed answer.
const stopFailureRecord = (commonDir, over = {}) => {
  const dir = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "stop-failure-aaaa1111.json"), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-stop-failure.v1", dispatchId: "fix-1", toolUseId: null, status: "not-applicable",
    code: "NGHF-PENDING-UNAVAILABLE", stage: null, reason: "NGHS-CODEX-PENDING-MISSING", commit: null, observedAt: "2026-11-10T08:00:30.000Z", ...over })}\n`);
};
const waitShort = (commonDir) => waitForHostCommit({ root: "unused", dispatch: "fix-1", after: AFTER, timeoutSeconds: 2 }, { commonDir, ...clock() });
test("C73 G1 CX14a: a stop-failure record without a stop outcome answers stop-failed with the cause and one recovery line, never still-waiting", () => inside((commonDir) => {
  stopFailureRecord(commonDir);
  const { exitCode, result } = waitShort(commonDir);
  assert.equal(exitCode, 1);
  assert.equal(result.status, "stop-failed");
  assert.equal(result.code, "NGHF-PENDING-UNAVAILABLE");
  assert.equal(result.cause.reason, "NGHS-CODEX-PENDING-MISSING");
  assert.match(result.recovery, /goldfish-host-commit-recover\.mjs' plan --root .* --dispatch-id fix-1 --briefing/u, "the one line: the plan, which finds the recorded hand-back itself");
  assert.match(result.message, /not committed/u);
  assert.match(result.message, /NGHS-CODEX-PENDING-MISSING/u);
}));
test("C73 G1 CX14a: a stop-failure record older than --after, another dispatch's, or one beside a committed outcome never answers stop-failed", () => inside((commonDir) => {
  stopFailureRecord(commonDir, { observedAt: "2026-11-10T07:00:00.000Z" });
  assert.equal(waitShort(commonDir).result.status, "still-waiting", "an earlier attempt");
  stopFailureRecord(commonDir, { dispatchId: "fix-2" });
  assert.equal(waitShort(commonDir).result.status, "still-waiting", "another dispatch");
  stopFailureRecord(commonDir);
  committedAt(commonDir);
  assert.equal(waitShort(commonDir).result.status, "committed", "the committed outcome answers first");
}));
test("C73 G1 CX14a: the stop-failed answer of a recorded stop outcome carries the same one recovery line", () => inside((commonDir) => {
  writeWith(commonDir, { status: "recovery-required", code: "NATIVE-HOST-COMMIT-PATH-MISMATCH", commit: null });
  const { result } = waitFix(commonDir);
  assert.equal(result.status, "stop-failed");
  assert.match(result.recovery, /goldfish-host-commit-recover\.mjs' plan --root .* --dispatch-id fix-1/u);
}));

// C73 G12a (4) (AC-264 closest accepted criterion; F-W1, seen three times: G3, G10a and another): the stop outcome is the LAST thing a stop writes, so a stop whose host commit landed but whose
// outcome was never written (or not yet) answered still-waiting although `Dispatch: <id> (goldfish)` was on HEAD. At the end of the window, and only after the failure-record check,
// the wait reads Git: a host commit of exactly this dispatch id on HEAD's first-parent history after --after is answered committed (the dispatch record supplies the follow-ups).
function inRepo(body) {
  const root = mkdtempSync(join(tmpdir(), "whc-git-")), commonDir = join(root, ".git");
  const run = (args, env = {}) => { const out = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", env: { ...process.env, ...env } }); assert.equal(out.status, 0, out.stderr); return out.stdout.trim(); };
  try {
    run(["init", "-q"]); for (const [k, v] of [["user.name", "Fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"]]) run(["config", k, v]);
    run(["commit", "--allow-empty", "-q", "-m", "fixture base"], { GIT_COMMITTER_DATE: "2026-11-01T00:00:00Z", GIT_AUTHOR_DATE: "2026-11-01T00:00:00Z" });
    const land = (id, { date = "2026-11-10T08:05:00Z", trailer = `Dispatch: ${id} (goldfish)`, subject = `feat: ${id}` } = {}) => {
      run(["commit", "--allow-empty", "-q", "-m", subject, "-m", "AI-Assisted: true", "-m", trailer], { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date });
      return run(["rev-parse", "HEAD"]);
    };
    return body({ root, commonDir, run, land });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const waitGit = (root, commonDir, over = {}) => waitForHostCommit({ root, dispatch: "fix-1", after: AFTER, timeoutSeconds: 2, ...over }, { commonDir, ...clock() });
test("C73 G12a (4): no stop outcome but the host commit of this dispatch on HEAD after --after answers committed with that commit, never still-waiting", () => inRepo(({ root, commonDir, land }) => {
  const commit = land("fix-1");
  const { exitCode, result } = waitGit(root, commonDir);
  assert.equal(exitCode, 0, JSON.stringify(result));
  assert.equal(result.status, "committed", JSON.stringify(result));
  assert.equal(result.commit, commit);
  assert.equal(result.dispatch, "fix-1");
  assert.match(result.message, /host commit is in/iu);
  assert.match(result.message, /read from Git/u, "the answer says its source: no stop outcome was written");
}));
test("C73 G12a (4): the dispatch record of the committed work supplies the follow-ups", () => inRepo(({ root, commonDir, land }) => {
  land("fix-1");
  mkdirSync(join(root, "evidence"), { recursive: true });
  writeFileSync(join(root, "evidence", "dispatch-record-fix-1.json"), JSON.stringify({ taskId: "fix-1", log: [{ phase: "host-follow-up", note: "brief the docs separately" }] }));
  const { result } = waitGit(root, commonDir);
  assert.equal(result.status, "committed", JSON.stringify(result));
  assert.deepEqual(result.followUps, ["brief the docs separately"]);
}));
test("C73 G12a (4): a trailer of another dispatch (a prefix or a longer id), a commit before --after, or a trailer that is not a Dispatch (goldfish) line never answers for this one", () => inRepo(({ root, commonDir, land }) => {
  land("fix-12"); land("fix-1-extra"); land("fix-10");
  land("fix-1", { trailer: "Dispatch: fix-1 (critic)" });
  land("fix-1", { subject: "docs: mentions Dispatch: fix-1 (goldfish) in the subject only", trailer: "Reviewed-by: nobody" });
  land("fix-1", { date: "2026-11-09T08:05:00Z" });
  assert.equal(waitGit(root, commonDir).result.status, "still-waiting");
  land("fix-1");
  assert.equal(waitGit(root, commonDir).result.status, "committed", "the exact trailer after --after answers");
}));
test("C73 G12a (4): the stop outcome and the stop-failure record keep answering first; the Git fallback reads only what HEAD contains", ()=> inRepo(({ root, commonDir, run, land }) => {
  land("fix-1");
  stopFailureRecord(commonDir, { observedAt: "2026-11-10T08:06:00.000Z" });
  assert.equal(waitGit(root, commonDir).result.status, "stop-failed", "a recorded failure of this attempt is answered before Git is read");
  rmSync(join(commonDir, "agent-pipeline"), { recursive: true, force: true });
  writeWith(commonDir, { status: "recovery-required", code: "NATIVE-HOST-COMMIT-PATH-MISMATCH", commit: null });
  assert.equal(waitGit(root, commonDir).result.status, "stop-failed", "an outcome is answered as recorded");
  rmSync(join(commonDir, "agent-pipeline"), { recursive: true, force: true });
  // A commit that HEAD does not contain (another branch) does not count.
  const base = run(["rev-parse", "HEAD~1"]);
  run(["checkout", "-q", "--detach", base]);
  const side = land("fix-1", { date: "2026-11-10T09:00:00Z" });
  run(["checkout", "-q", "-B", "main2", "HEAD"]);
  assert.equal(run(["rev-parse", "HEAD"]), side);
  run(["checkout", "-q", "--detach", base]);
  assert.equal(waitGit(root, commonDir).result.status, "still-waiting", "a commit that HEAD does not contain never answers");
}));
