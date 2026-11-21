// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { hostCommitWaitCommand, writeNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";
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
