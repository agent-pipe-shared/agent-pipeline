#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * wait-host-commit.mjs -- wait in the same turn until a background Goldfish's stop has finished, then say how it ended.
 *
 * Usage: node <plugin-root>/scripts/wait-host-commit.mjs --root <project-root> --dispatch <dispatch id> --after <ISO time of the launch> [--timeout-seconds <1..170>]
 *
 * The launch notice of a background Goldfish prints this command complete. Run it when the child's hand-back arrives: the host commit lands 20 to 45 seconds after the hand-back,
 * and Claude Code's "Agent finished" notice starts no turn, so a turn that ends to wait for it stalls until a human writes. The default of 100 seconds fits the shell tool's
 * default time limit; run it a second time on `still-waiting`. After a compaction the launch notice is gone: the dispatch id is in the hand-back, and any time before the child's
 * stop serves as --after, such as the time the hand-back arrived.
 *
 * Runner-neutral (C73 G1): the answer reads the stop records the Claude and the Codex SubagentStop hooks both write, keyed by the dispatch id; run it after any hand-back, whichever runner returned it.
 * Status: `committed`, `checkpoint` (a budget checkpoint, nothing committed), `stop-failed` (the stop ended without a commit; it carries `code`, `cause` (reason, stage) and `recovery` (the one recovery line), and
 * `extraPaths` / `missingPaths` when the stop's failure diagnostic of this attempt names them; a stop that left a failure record but no outcome answers it too), `still-waiting`, `stalled`, `refused`. A `committed` answer carries `followUps` (C71 O) when the return named items outside the write scope: they are read from the
 * committed dispatch record's `host-follow-up` log entries; brief them separately, nothing needs a recovery. C71 O2: the stop outcome carries the same list, which is read first.
 * `stalled` (C66 WP-4, the one runner-neutral wait): the window ended and the ledger of a session knows this dispatch as launched and not finished, and neither its agent's heartbeat (the budget counter),
 * its launch, nor --after is newer than the fan-out ledger's stale threshold (DEFAULT_STALE_AFTER_MINUTES). No writer binds an agent counter to a launch today, so the basis is in practice the launch:
 * the answer names its `basis` and says so. It is a NOTICE with `repair` for the runner (inspect the child, message it, stop it and
 * dispatch again only if it is hung), never a kill: a child in a legitimate long foreground run is silent too. A dispatch the ledger does not know cannot be called stalled and answers `still-waiting`.
 * Output: ONE JSON line. Exit 0 committed, checkpoint, still-waiting or stalled; 1 stop-failed or refused; 2 usage. It reads private records and changes nothing.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { runningGoldfishDispatches } from "../lib/running-goldfish-scope.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { cleanFollowUps, readNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";
import { readNativeGoldfishStopFailure } from "../lib/native-goldfish-host-finalizer.mjs";
import { DEFAULT_STALE_AFTER_MINUTES, FANOUT_EVENT_SCHEMA } from "../lib/fanout-ledger.mjs";

const RESULT_SCHEMA = "pipeline.wait-host-commit-result.v1";
const USAGE = "usage: wait-host-commit.mjs --root <project-root> --dispatch <dispatch id> --after <ISO time of the launch> [--timeout-seconds <1..170>]\nAfter a compaction the launch notice is gone: any time before the child's stop serves as --after, such as the time the hand-back arrived.";
const DISPATCH = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
const DEFAULT_SECONDS = 100, MAX_SECONDS = 170, POLL_MS = 1_500;
const CONTINUE = "Continue in this same turn with the next step; never end the turn to wait for a notice, because the \"Agent finished\" notice starts no turn.";
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

const quoted = (value) => (typeof value === "string" && value !== "" && !value.includes("'") ? `'${value}'` : "<project root>");
const scriptCommand = (name, args) => `node '${fileURLToPath(new URL(`./${name}`, import.meta.url))}' ${args}`;
/**
 * C33-FR1: after a stop that committed nothing the next steps are always the same three, so they are printed in order with their exact commands
 * (the placeholders are the ones the commands themselves print): the plan, the apply with the digest the plan prints, and the heal that follows.
 */
function landingSteps(root, id) {
  const base = `--root ${quoted(root)} --dispatch-id ${id}`;
  return `(1) ${scriptCommand("goldfish-host-commit-recover.mjs", `plan ${base}`)}; `
    + `(2) ${scriptCommand("goldfish-host-commit-recover.mjs", `apply ${base} --expect-sha256 <planSha256 printed by plan>`)}; `
    + `(3) ${scriptCommand("routine-repair.mjs", `run heal --no-goldfish-running --root ${quoted(root)} --reason "<why>"`)} (only when no Goldfish runs; the registry is retained aside, nothing is deleted)`;
}

/**
 * C73 G1 (CX14a): the ONE recovery line of a stop that committed nothing, the same on every runner: the recover plan. It finds the hand-back the stop recorded itself (a Codex or Claude worker's
 * final message), so no file is typed by hand; `--briefing` is the one input left, and with it apply also writes the typed dispatch record.
 */
const recoveryLine = (root, id) => scriptCommand("goldfish-host-commit-recover.mjs", `plan --root ${quoted(root)} --dispatch-id ${id} --briefing <the briefing file of this dispatch>`);

/** The newest stop-failure record of THIS dispatch and THIS attempt (bound to the dispatch, not older than --after, and not followed by a recorded host commit), or null. */
function failureOf(commonDir, dispatch, after) {
  const record = readNativeGoldfishStopFailure({ commonDir, dispatchId: dispatch, strict: true });
  return record !== null && Date.parse(record.observedAt) >= Date.parse(after) ? record : null;
}
/** The reason and stage a stop failure recorded, or null when it recorded neither. */
function failureCause(record) {
  const reason = record?.reason ?? record?.detail?.reason ?? record?.detail?.errorMessage ?? null, stage = record?.stage ?? null;
  return reason === null && stage === null ? null : { ...(reason === null ? {} : { reason }), ...(stage === null ? {} : { stage }) };
}
const causeText = (cause) => (cause === null ? "" : ` Cause: ${[cause.stage ? `stage ${cause.stage}` : null, cause.reason ? `reason ${cause.reason}` : null].filter(Boolean).join(", ")}.`);

const shownPaths = (paths, count) => `${paths.join(", ")}${Number.isSafeInteger(count) && count > paths.length ? ` (+${count - paths.length} more)` : ""}`;
/** C66 S5 C: the paths a stop failure of THIS dispatch and THIS attempt names. The stop-outcome record carries none, so the stop-failure diagnostic is read. */
function failureDifference(record) {
  if (record === null) return null;
  const { extraPaths, missingPaths, extraCount, missingCount } = record.detail ?? {};
  if (extraPaths === undefined && missingPaths === undefined) return null;
  const said = [];
  if (extraPaths !== undefined) said.push(`changed but not claimed ${shownPaths(extraPaths, extraCount)}`);
  if (missingPaths !== undefined) said.push(`claimed but not changed ${shownPaths(missingPaths, missingCount)}`);
  return { ...(extraPaths === undefined ? {} : { extraPaths }), ...(missingPaths === undefined ? {} : { missingPaths }), said: said.join("; ") };
}

/**
 * C71 O: the out-of-scope follow-ups of a complete return. The host commit writes each as one `host-follow-up` log entry of the committed dispatch record, so they are read from there
 * (bound to this dispatch by `taskId`, at most 10 of at most 500 characters). Any record that is missing, unreadable, oversize or another dispatch's yields none: the answer is then as before.
 */
const FOLLOW_UPS_MAX = 10, FOLLOW_UP_MAX_CHARS = 500, RECORD_MAX_BYTES = 1 << 20;
function recordedFollowUps(root, dispatch) {
  try {
    if (typeof root !== "string" || root === "" || !DISPATCH.test(dispatch ?? "")) return [];
    const path = join(root, "evidence", `dispatch-record-${dispatch}.json`), info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > RECORD_MAX_BYTES) return [];
    const record = JSON.parse(readFileSync(path, "utf8"));
    if (record?.taskId !== dispatch || !Array.isArray(record.log)) return [];
    return record.log.filter((entry) => entry?.phase === "host-follow-up" && typeof entry.note === "string" && entry.note !== "").slice(0, FOLLOW_UPS_MAX).map((entry) => entry.note.slice(0, FOLLOW_UP_MAX_CHARS));
  } catch { return []; }
}

/**
 * C73 G12a (4) (F-W1, seen three times: G3, G10a and a third): the stop outcome is the LAST thing a stop writes, so a stop whose host commit landed but that never wrote it (a lost post-commit
 * release, a hook ended at its timeout) answered still-waiting although the commit was on HEAD. The commit itself is the evidence the stop outcome only reports: a commit on HEAD's first-parent
 * history, committed at or after --after, whose message carries the exact line `Dispatch: <id> (goldfish)` (the whole value, so `C73-G1` never answers for `C73-G12A`). Read-only; any fault reads as none.
 */
function hostCommitOnHead(root, dispatch, after) {
  try {
    const afterSeconds = Math.floor(Date.parse(after) / 1_000);
    if (typeof root !== "string" || root === "" || !DISPATCH.test(dispatch ?? "") || !Number.isFinite(afterSeconds)) return null;
    const wanted = `Dispatch: ${dispatch} (goldfish)`;
    // Git narrows the log to the commits that carry the line (a plain substring match), so a long history never overflows the bounded read; the exact-line match below decides.
    const run = spawnSync("git", ["-C", root, "log", "HEAD", "--first-parent", "--fixed-strings", `--grep=${wanted}`, "--max-count=100", "--format=%H%x1f%ct%x1f%B%x1e"], { encoding: "utf8", timeout: 10_000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
    if (run.error || run.status !== 0) return null;
    for (const entry of run.stdout.split("\x1e")) {
      const [commit, seconds, ...body] = entry.replace(/^\s+/u, "").split("\x1f");
      if (!/^[0-9a-f]{40,64}$/u.test(commit ?? "") || !(Number(seconds) >= afterSeconds)) continue;
      if (body.join("\x1f").split("\n").some((line) => line.trimEnd() === wanted)) return commit;
    }
    return null;
  } catch { return null; }
}

/** The `committed` answer of a host commit that Git proves and no stop outcome reports (see hostCommitOnHead); the dispatch record, when readable, supplies the follow-ups. */
function committedFromGit(commit, root, dispatch, waitedSeconds) {
  const followUps = recordedFollowUps(root, dispatch);
  const followUpNote = followUps.length === 0 ? "" : ` The task reported ${followUps.length} follow-up${followUps.length === 1 ? "" : "s"} outside its write scope (followUps): brief ${followUps.length === 1 ? "it" : "them"} separately; nothing needs a recovery.`;
  return { exitCode: 0, result: { schema: RESULT_SCHEMA, status: "committed", code: "WHC-COMMITTED-FROM-GIT", dispatch, waitedSeconds, commit, integration: null, ...(followUps.length > 0 ? { followUps } : {}),
    message: `The host commit is in (read from Git: ${commit.slice(0, 12)} carries "Dispatch: ${dispatch} (goldfish)" on HEAD after --after). The stop wrote no stop outcome, so its post-commit steps (the dispatch record, the registry release, the integration) are not confirmed here: read slice-queue next, and if the registry or a dependent refuses, the targeted repair is goldfish-host-commit-recover.mjs plan, then session-authority-repair.mjs retire-settled-members --dispatch-id ${dispatch}.${followUpNote} ${CONTINUE}` } };
}

const unsafeGuidance = (code, id) => (code === "NGHR-FINAL-REPORT-UNSAFE"
  ? ` Replace private absolute host/plugin paths (/home/..., /Users/..., C:\\Users\\...) in the hand-back with <plugin-root> or repo-relative paths (in scratch/handback-${id}.txt) before recovering.`
  : "");
function fromOutcome(outcome, waitedSeconds, root, record = null) {
  const common = { schema: RESULT_SCHEMA, dispatch: outcome.dispatchId, code: outcome.code, waitedSeconds };
  if (outcome.status === "authored-commit-recorded") {
    // C71 O2: the stop outcome carries the committed return's list itself; a record written before that (or one that carries none) falls back to the dispatch record.
    const fromStop = cleanFollowUps(outcome.followUps);
    const followUps = fromStop.length > 0 ? fromStop : recordedFollowUps(root, outcome.dispatchId);
    const followUpNote = followUps.length === 0 ? "" : ` The task reported ${followUps.length} follow-up${followUps.length === 1 ? "" : "s"} outside its write scope (followUps): brief ${followUps.length === 1 ? "it" : "them"} separately; nothing needs a recovery.`;
    // C29 K-38 (Glossover): a refused Main integration names its code and reason, and what it means. The host commit is in; the commit
    // evidence (D40) counts the slice as integrated for its dependents when the commit's Dispatch trailer names the slice id. Nothing is re-run.
    const refused = outcome.integration === "refused";
    const integrationDetail = refused ? { integrationCode: outcome.integrationCode ?? null, integrationReason: outcome.integrationReason ?? null, sliceId: outcome.sliceId ?? null } : {};
    // The stop records the briefed slice id; the generated briefing makes it the dispatch id (DBG-SELFCHECK-SLICE), so the trailer names it.
    const release = typeof outcome.sliceId !== "string"
      ? `Its dependents are released by the commit evidence when the commit's "Dispatch: ${outcome.dispatchId} (goldfish)" trailer names the slice id; the stop recorded no slice id. Read slice-queue next: if a dependent still lists this slice as held, report that refusal.`
      : outcome.sliceId === outcome.dispatchId
        ? `The commit's "Dispatch: ${outcome.dispatchId} (goldfish)" trailer names slice ${outcome.sliceId}, so the commit evidence releases its dependents. Read slice-queue next to continue.`
        : `The commit's trailer names ${outcome.dispatchId} but the slice is ${outcome.sliceId}, so the commit evidence does not release its dependents. Report this refusal; do not integrate by hand.`;
    const note = refused ? ` The stop's Main integration step was refused (${outcome.integrationCode ?? "no code recorded"}${outcome.integrationReason ? `: ${outcome.integrationReason}` : ""}). The delivery itself is committed; do not re-dispatch it. ${release}` : "";
    return { exitCode: 0, result: { ...common, status: "committed", commit: outcome.commit, integration: outcome.integration, ...integrationDetail, ...(followUps.length > 0 ? { followUps } : {}), message: `The host commit is in and the stop has finished.${note}${followUpNote} ${CONTINUE}` } };
  }
  if (outcome.status === "no-op-recorded") {
    const fromStop = cleanFollowUps(outcome.followUps);
    const followUps = fromStop.length > 0 ? fromStop : recordedFollowUps(root, outcome.dispatchId);
    const followUpNote = followUps.length === 0 ? "" : ` The task reported ${followUps.length} follow-up${followUps.length === 1 ? "" : "s"} outside its write scope (followUps): brief ${followUps.length === 1 ? "it" : "them"} separately; nothing needs a recovery.`;
    return { exitCode: 0, result: { ...common, status: "no-op", commit: null, integration: outcome.integration, ...(followUps.length > 0 ? { followUps } : {}), message: `The no-op return is recorded and the stop has finished cleanly.${followUpNote} ${CONTINUE}` } };
  }
  // A continued child gets no new launch notice, and this record stays on disk: the next wait must start after it or it would answer "checkpoint" again before the real stop.
  if (outcome.status === "checkpoint-recorded") {
    const nextAfter = new Date(Date.parse(outcome.observedAt) + 1).toISOString();
    // C29d T3 (PO tile 2026-11-14): the four routes, named once with their commands, so a scope decision costs no search.
    const id = outcome.dispatchId;
    const routes = `Routes: (1) more budget, same scope: continue this child from its continuation card with SendMessage; `
      + `(2) stop the work: slice-queue.mjs cancel ${id} --started --reason "<why>" --class budget; `
      + `(3) the scope must change (a check it may not touch, a path it needs outside its scope): slice-queue.mjs cancel ${id} --started --reason "<why>" --class wrong-premise, `
      + `then land any diff it left with goldfish-host-commit-recover.mjs plan/apply --dispatch-id ${id}, then dispatch a successor briefing under a NEW id (the id binds the queue row); `
      + `(4) the work is complete except an out-of-scope item: land it with goldfish-host-commit-recover.mjs plan/apply --dispatch-id ${id}, no cancel, and brief the out-of-scope item separately. `
      // C33-FR1 (T17 (2), T23 (2)): a landing moves HEAD, so apply refuses (GHCR-OTHER-GOLDFISH-RUNNING) while another write dispatch runs on the same paths; wait for it first.
      // C68 D5 (R2/X5): a running dispatch whose reserved write scope is disjoint from the landing's paths does not block it.
      + `Landing a complete result, in this order: ${landingSteps(root, id)}. Apply refuses with GHCR-OTHER-GOLDFISH-RUNNING while another write dispatch with an overlapping write scope runs: wait for that dispatch to stop first. A running dispatch with a disjoint write scope does not block the landing.`;
    return { exitCode: 0, result: { ...common, status: "checkpoint", nextAfter, message: `The child stopped at a budget checkpoint and nothing was committed. Follow the checkpoint route of its hand-back, in this same turn. If you continue this same child, wait for its next stop with --after ${nextAfter}. ${routes} ${outcome.message}`.trim() } };
  }
  // C73 G1 (CX14a): every not-committed answer names its cause (from the stop-failure record) and the one recovery line.
  const cause = failureCause(record), recovery = recoveryLine(root, outcome.dispatchId), extra = { ...(cause === null ? {} : { cause }), recovery };
  const difference = failureDifference(record);
  if (difference !== null) {
    const { said, ...paths } = difference;
    return { exitCode: 1, result: { ...common, status: "stop-failed", commit: outcome.commit, ...paths, ...extra, message: `The stop finished without a recorded host commit (${outcome.code}): ${said}. Follow this recovery before committing anything by hand: ${outcome.message} Recovery, in this order: ${landingSteps(root, outcome.dispatchId)}.`.trim() } };
  }
  return { exitCode: 1, result: { ...common, status: "stop-failed", commit: outcome.commit, ...extra, message: `The stop finished without a recorded host commit.${causeText(cause)}${unsafeGuidance(outcome.code, outcome.dispatchId)} Follow this recovery before committing anything by hand: ${outcome.message} Recovery line: ${recovery}`.trim() } };
}

/** C73 G1 (CX14a): a stop that left a failure record but no stop outcome (a stop the hook could not name by dispatch) still answers "not committed", with its cause and the one recovery line. */
function fromFailureRecord(record, root, dispatch, waitedSeconds) {
  const cause = failureCause(record), recovery = recoveryLine(root, dispatch);
  return { exitCode: 1, result: { schema: RESULT_SCHEMA, status: "stop-failed", code: record.code, dispatch, waitedSeconds, commit: record.commit, ...(cause === null ? {} : { cause }), recovery,
    message: `The stop ended and the work is not committed (${record.code}).${causeText(cause)}${unsafeGuidance(record.code, dispatch)} The stop recorded no outcome, but it left its failure record, and the hand-back when the worker returned one. Recovery line: ${recovery} -- the plan reads the recorded hand-back itself; then apply with the digest it prints. Full order: ${landingSteps(root, dispatch)}.` } };
}

// C66 S1 B: how the repair reaches the child on each runner (the runner is the prefix of the session ledger's file name).
const REACH = { claude: "message it with SendMessage", antigravity: "message it in its subagent conversation" };
const stalledRepair = (runner, root, dispatch, silentMinutes) => `This is a notice, not a kill: the child has shown no activity for ${silentMinutes} minutes (the stale threshold is ${DEFAULT_STALE_AFTER_MINUTES}). Inspect the child first: read its latest output and check whether a legitimate long foreground run (a long check or a Full Verify) is in progress, and ${REACH[runner] ?? "message it through the runner's own subagent messaging"} to ask for its state. `
  + `Stop it and dispatch it again only if it is hung; never stop it because of this notice alone. If it has ended without a host commit, recover in this order: ${landingSteps(root, dispatch)}.`;
const MAX_LEDGER_BYTES = 8 * 1024 * 1024;
/**
 * The ledger's reading of this dispatch, or null: the newest launch of the slice across the session ledgers (their file name carries the runner; the wait knows no session), unless a later finish ended it,
 * with the heartbeat of its agent (the budget counter's mtime) when the ledger bound one. Damaged lines and unreadable files are skipped; any fault reads as "not known".
 */
function ledgerReading(commonDir, dispatch) {
  try {
    const directory = join(commonDir, "agent-pipeline", "fanout");
    let launch = null, finishMs = null, agent = null;
    for (const name of readdirSync(directory)) {
      const runner = /^([a-z][a-z0-9-]{0,31})-[0-9a-f]{32}\.jsonl$/u.exec(name)?.[1];
      if (runner === undefined || statSync(join(directory, name)).size > MAX_LEDGER_BYTES) continue;
      for (const line of readFileSync(join(directory, name), "utf8").split("\n")) {
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        const atMs = Date.parse(event?.at);
        if (event?.schema !== FANOUT_EVENT_SCHEMA || event.sliceId !== dispatch || !Number.isFinite(atMs)) continue;
        if (event.type === "launch" && (launch === null || atMs > launch.atMs)) launch = { atMs, runner };
        if (event.type === "finish" && (finishMs === null || atMs > finishMs)) finishMs = atMs;
        if ((event.type === "launch" || event.type === "finish") && typeof event.agentId === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(event.agentId) && !event.agentId.includes("..") && (agent === null || atMs > agent.atMs)) agent = { atMs, id: event.agentId };
      }
    }
    if (launch === null || (finishMs !== null && finishMs >= launch.atMs)) return null;
    let heartbeatMs = null;
    try { if (agent !== null) heartbeatMs = Math.round(statSync(join(commonDir, "agent-pipeline", "dispatch-budget", `${agent.id}.json`)).mtimeMs); } catch { /* no counter: the launch is the basis */ }
    return { runner: launch.runner, launchMs: launch.atMs, heartbeatMs };
  } catch { return null; }
}
/** The `stalled` answer, or null when the ledger does not know the dispatch or its latest sign of life is within the stale threshold. */
function stalledAnswer({ commonDir, root, dispatch, after, nowMs, waitedSeconds }) {
  const reading = ledgerReading(commonDir, dispatch);
  if (reading === null) return null;
  // Latest sign of life wins; on a tie the stronger basis (heartbeat, then launch) is the one named.
  const signs = [["heartbeat", reading.heartbeatMs], ["launch", reading.launchMs], ["after", Date.parse(after)]].filter(([, ms]) => Number.isFinite(ms));
  const [basis, lastMs] = signs.reduce((best, sign) => (sign[1] > best[1] ? sign : best));
  const silentMs = Math.max(0, nowMs - lastMs);
  if (silentMs <= DEFAULT_STALE_AFTER_MINUTES * 60_000) return null;
  const silentMinutes = Math.round(silentMs / 60_000);
  return { exitCode: 0, result: { schema: RESULT_SCHEMA, status: "stalled", code: "WHC-DISPATCH-STALLED", dispatch, runner: reading.runner, waitedSeconds, silentMinutes, staleAfterMinutes: DEFAULT_STALE_AFTER_MINUTES, basis,
    repair: stalledRepair(reading.runner, root, dispatch, silentMinutes),
    message: `The dispatch has shown no activity for ${silentMinutes} minutes (basis: ${basis}).${basis === "heartbeat" ? "" : " The ledger binds no agent counter to this dispatch, so no activity signal exists and the silence is counted from the launch (or from --after): a healthy long run reads the same."} Nothing was stopped. Act on the repair, then run this identical command once more in this same turn.` } };
}

/** `deps` ({ commonDir, now, pause, wallNow }) is for tests: `now` measures the wait, `wallNow` is the wall clock the silence is measured against. */
export function waitForHostCommit({ root, dispatch, after, timeoutSeconds = DEFAULT_SECONDS }, deps = {}) {
  let commonDir = deps.commonDir;
  try { commonDir ??= resolveGitCommonDir(root); } catch { commonDir = null; }
  if (typeof commonDir !== "string" || commonDir === "") return { exitCode: 1, result: { schema: RESULT_SCHEMA, status: "refused", code: "WHC-REPOSITORY-UNREADABLE", reason: "the Git directory could not be read", repair: "repair the repository, then run this again" } };
  const now = deps.now ?? Date.now, pause = deps.pause ?? sleep, started = now();
  for (;;) {
    const elapsed = now() - started;
    const outcome = readNativeGoldfishStopOutcome({ commonDir, dispatchId: dispatch, after });
    if (outcome !== null) {
      const failed = !["authored-commit-recorded", "no-op-recorded", "checkpoint-recorded"].includes(outcome.status);
      return fromOutcome(outcome, Math.round(elapsed / 1_000), root, failed ? failureOf(commonDir, dispatch, after) : null);
    }
    if (elapsed >= timeoutSeconds * 1_000) {
      // C73 G1 (CX14a): the stop that left a failure record of this attempt but no outcome is "not committed", never "still waiting".
      const record = failureOf(commonDir, dispatch, after);
      if (record !== null) return fromFailureRecord(record, root, dispatch, Math.round(elapsed / 1_000));
      // C73 G12a (4): the stop outcome is written last; a host commit of this dispatch on HEAD after --after is the evidence it would have reported.
      const onHead = hostCommitOnHead(root, dispatch, after);
      if (onHead !== null) return committedFromGit(onHead, root, dispatch, Math.round(elapsed / 1_000));
      const stalled = stalledAnswer({ commonDir, root, dispatch, after, nowMs: (deps.wallNow ?? Date.now)(), waitedSeconds: Math.round(elapsed / 1_000) });
      if (stalled !== null) return stalled;
      // C33-FR1 (T17 (5)): the host's own reading (the commit guard's reader) says whether the child is still recorded as running; either way the recovery is printed.
      // A dispatch the host still records as running keeps the original sentence byte for byte: nothing is said about landing a live child's tree.
      const running = runningGoldfishDispatches({ root }).some((entry) => entry.dispatchId === dispatch);
      const base = "The stop has not finished yet. Run this identical command once more in this same turn. If it answers still-waiting again, check whether the child is still running; if it has ended, inspect the working tree and recover with scripts/goldfish-host-commit-recover.mjs.";
      const text = running ? base : `${base} The host's pending state records no running dispatch under this id (this reading is read-only and fails open), so if the child has ended without a host commit, the plan below is a read-only look at what would be landed. Recovery, in this order: ${landingSteps(root, dispatch)}.`;
      // C67 TO3: the record the --after filter hid. Without it the answer cannot tell "no new stop" from "a stop was dropped".
      const latest = readNativeGoldfishStopOutcome({ commonDir, dispatchId: dispatch, after: new Date(0).toISOString() });
      if (latest === null) return { exitCode: 0, result: { schema: RESULT_SCHEMA, status: "still-waiting", code: "WHC-NO-STOP-OUTCOME-YET", dispatch, waitedSeconds: Math.round(elapsed / 1_000), message: text } };
      const observedMs = Date.parse(latest.observedAt);
      const latestStop = { code: latest.code, status: latest.status, observedAt: latest.observedAt, ...(Number.isFinite(observedMs) ? { nextAfter: new Date(observedMs + 1).toISOString() } : {}), ...(typeof latest.commit === "string" ? { commit: latest.commit } : {}) };
      const said = latest.status === "checkpoint-recorded"
        ? `The latest recorded stop of this dispatch is a checkpoint at ${latest.observedAt}, before --after: no stop has followed it. If you continued the child after that stop, it has not stopped again yet, or the continuation did not resume it; a continuation does not start a turn on its own.`
        : latest.status === "authored-commit-recorded"
          ? `This dispatch already committed (${latest.commit}) at ${latest.observedAt}; a later stop is never committed twice. Land later work with goldfish-host-commit-recover.mjs or brief a successor.`
          : `The latest recorded stop of this dispatch is ${latest.code} at ${latest.observedAt}.`;
      return { exitCode: 0, result: { schema: RESULT_SCHEMA, status: "still-waiting", code: "WHC-NO-STOP-OUTCOME-YET", dispatch, waitedSeconds: Math.round(elapsed / 1_000), latestStop, message: `${text} ${said}` } };
    }
    pause(POLL_MS);
  }
}

function parse(argv) {
  const value = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index], next = argv[index + 1];
    if (!["--root", "--dispatch", "--after", "--timeout-seconds"].includes(flag) || next === undefined || next === "" || Object.hasOwn(value, flag)) return null;
    value[flag] = next;
  }
  const timeoutSeconds = value["--timeout-seconds"] === undefined ? DEFAULT_SECONDS : Number(value["--timeout-seconds"]);
  if (value["--root"] === undefined || !DISPATCH.test(value["--dispatch"] ?? "") || !ISO_TIME.test(value["--after"] ?? "") || !Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > MAX_SECONDS) return null;
  let root;
  try { root = realpathSync(value["--root"]); if (!statSync(root).isDirectory()) return null; } catch { return null; }
  return { root, dispatch: value["--dispatch"], after: value["--after"], timeoutSeconds };
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) { process.stdout.write(`${USAGE}\n`); process.exit(0); }
  const input = parse(argv);
  if (input === null) { process.stdout.write(`${JSON.stringify({ schema: RESULT_SCHEMA, status: "usage", code: "WHC-USAGE", message: USAGE })}\n`); process.exit(2); }
  const { exitCode, result } = waitForHostCommit(input);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(exitCode);
}
