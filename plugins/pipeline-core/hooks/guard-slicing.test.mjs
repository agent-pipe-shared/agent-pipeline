#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-slicing.mjs -- hook-level suite (NVA-B-SLICINGBUILD-2).
 *
 * Most cases import the module's exported pure functions directly, at the
 * top level -- SAFE here because guard-slicing.mjs's own top-level CLI body
 * is gated behind `isDirectInvocation(import.meta.url)`, exactly like its
 * sibling `guard-dispatch-budget.mjs` (which `guard-dispatch-budget.test.mjs`
 * already imports the same way). A handful of cases that specifically
 * exercise ENTRYPOINT behaviour (malformed stdin, the real end-to-end stdout
 * bytes, a real ledger file on a real git repo) go through `spawnSync`
 * instead, per this dispatch's briefing: "prefer a subprocess probe for
 * anything that exercises entrypoint behaviour."
 */
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
function enrollFixtureGovernance(root) {
  const initialized = spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
  if (initialized.status !== 0) throw new Error("fixture git init failed: " + initialized.stderr);
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, ".git", "fixture-hoststate") });
  const inactive = controller.observe({ rootDir: root });
  if (inactive.state !== "inactive" || inactive.requiresEnforcement) throw new Error("fixture scope was not initially inactive");
  const plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "disposable-hook-fixture" });
  const active = controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  if (active.state !== "active" || !active.requiresEnforcement) throw new Error("fixture enrollment did not activate enforcement");
}

import {
  DISPATCH_TOOL_NAMES,
  LEDGER_EVENT_DISPATCH,
  LEDGER_EVENT_FANOUT,
  LEDGER_EVENT_TODO_PLAN,
  NUDGE_CHANNEL,
  SLICING_THRESHOLD,
  canonicalize,
  classifyGroup,
  computeBatchHash,
  computeTrailingSingleRun,
  evaluateSlicingGuard,
  excludeInFlightGroup,
  groupDispatchMessages,
  ledgerPath,
  readLedgerRecords,
  readTranscriptRows,
  sha256Hex,
} from "./guard-slicing.mjs";
import { deliverAntigravitySlicing, observeAntigravitySlicing, observeCodexSlicing } from "./native-slicing.mjs";

const GUARD = fileURLToPath(new URL("./guard-slicing.mjs", import.meta.url));
const CODEX_NATIVE = fileURLToPath(new URL("./codex-slicing-hint.mjs", import.meta.url));
const ANTIGRAVITY_NATIVE = fileURLToPath(new URL("./antigravity-slicing-hint.mjs", import.meta.url));

const ORCH_TRANSCRIPT = "/fake/session/top.jsonl";
const SUBAGENT_TRANSCRIPT = "/fake/session/subagents/agent-abc.jsonl";
const SUBAGENT_META = "/fake/session/subagents/agent-abc.meta.json";
const COMMON_DIR = "/fake/.git";
const GOVERNANCE_ROOT = mkdtempSync(join(tmpdir(), "slicing-governance-"));
enrollFixtureGovernance(GOVERNANCE_ROOT);
after(() => rmSync(GOVERNANCE_ROOT, { recursive: true, force: true }));

/** An in-memory fs double -- no real disk I/O. Mirrors guard-dispatch-budget.test.mjs's makeStore(). */
function makeStore(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    existsSyncFn: (p) => files.has(p),
    readFileSyncFn: (p) => {
      if (!files.has(p)) { const err = new Error(`ENOENT ${p}`); err.code = "ENOENT"; throw err; }
      return files.get(p);
    },
    mkdirSyncFn: () => {},
    appendFileSyncFn: (p, content) => { files.set(p, (files.get(p) ?? "") + content); },
  };
}

function baseOptions(store, overrides = {}) {
  return {
    rootDir: GOVERNANCE_ROOT,
    resolveGitCommonDirFn: () => COMMON_DIR,
    nowFn: () => "2026-09-06T00:00:00.000Z",
    ...store,
    ...overrides,
  };
}

/** One transcript row carrying a single dispatch tool_use block for the given message id. */
function dispatchRow(msgId, toolName, input = { agentType: "goldfish-implementor" }) {
  return { message: { id: msgId, content: [{ type: "tool_use", name: toolName, id: `tu-${msgId}`, input }] }, timestamp: "t" };
}

/** One transcript row carrying TWO dispatch tool_use blocks under the same message id (a fan-out). */
function fanoutRow(msgId, entries) {
  return {
    message: {
      id: msgId,
      content: entries.map(([toolName, input], i) => ({ type: "tool_use", name: toolName, id: `tu-${msgId}-${i}`, input })),
    },
    timestamp: "t",
  };
}

function transcriptText(rows) {
  return rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
}

// --- Orchestrator vs. subagent targeting --------------------------------

test("GS1: a subagent identity (transcript under subagents/, valid meta) produces no output", () => {
  const store = makeStore({
    [SUBAGENT_META]: JSON.stringify({ agentType: "pipeline-core:goldfish-deep", description: "x", toolUseId: "t1", spawnDepth: 1 }),
  });
  const result = evaluateSlicingGuard(
    { transcript_path: SUBAGENT_TRANSCRIPT, tool_name: "Task", tool_input: { subagent_type: "x", prompt: "y" } },
    baseOptions(store),
  );
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "");
});

test("GS2: an unresolved identity (subagents/ dir, missing meta.json) produces no output, never crashes", () => {
  const store = makeStore({});
  const result = evaluateSlicingGuard(
    { transcript_path: SUBAGENT_TRANSCRIPT, tool_name: "Task", tool_input: {} },
    baseOptions(store),
  );
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "");
});

test("GS3: an orchestrator identity on a tool this hook has no opinion on (Read) produces no output", () => {
  const store = makeStore({});
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, tool_name: "Read", tool_input: { file_path: "x" } },
    baseOptions(store),
  );
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "");
});

// --- Trigger A: consecutive single-dispatch runs -------------------------

test("GS4: two completed single-dispatch turns in history is NOT enough -- no nudge yet", () => {
  const rows = [dispatchRow("m1", "Task"), dispatchRow("m2", "Task")];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const current = { subagent_type: "pipeline-core:goldfish-mechanic", prompt: "third one" };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s1", tool_name: "Task", tool_input: current },
    baseOptions(store),
  );
  assert.equal(result.stdout, "", "two singles must not fire the nudge");
});

test("GS5: three completed single-dispatch turns fires the nudge on the NEXT dispatch call", () => {
  const rows = [dispatchRow("m1", "Task"), dispatchRow("m2", "Task"), dispatchRow("m3", "Task")];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const current = { subagent_type: "pipeline-core:goldfish-mechanic", prompt: "fourth one" };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s1", tool_name: "Task", tool_input: current },
    baseOptions(store),
  );
  assert.notEqual(result.stdout, "");
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.hookSpecificOutput.permissionDecision, "allow");
  assert.match(parsed.hookSpecificOutput.additionalContext, /3 consecutive/);
  assert.match(parsed.hookSpecificOutput.additionalContext, /slice-queue\.mjs wave/, "C33-FAN: the nudge names the command that returns the wave");
});

test("GS5b: SLICING_THRESHOLD is the single source of the count used by trigger A", () => {
  assert.equal(SLICING_THRESHOLD, 3);
});

test("GS5c: trigger A fires ONCE per run -- a continuing run past the threshold does not nudge again", () => {
  // Four completed singles precede the current call (one more than GS5's three).
  // ADR Decision 4: "Fires once per run; any recognized fan-out resets the run" --
  // a nudge on every dispatch of a continuing run would be exactly the "ambient
  // noise" the ADR rejects. This case fails if the comparison regresses from
  // exact equality back to `runLength >= SLICING_THRESHOLD`.
  const rows = [dispatchRow("m1", "Task"), dispatchRow("m2", "Task"), dispatchRow("m3", "Task"), dispatchRow("m4", "Task")];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const current = { subagent_type: "pipeline-core:goldfish-mechanic", prompt: "fifth one, run already spent its nudge" };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s1b", tool_name: "Task", tool_input: current },
    baseOptions(store),
  );
  assert.equal(result.stdout, "", "the run's one nudge already fired at exactly 3 -- the 4th completed single must not fire again");
});

test("GS5d: repeated evaluations of the same transcript emit once, then a reset permits the next run", () => {
  const current = { subagent_type: "pipeline-core:goldfish-mechanic", prompt: "next" };
  const rows = [dispatchRow("m1", "Task"), dispatchRow("m2", "Task"), dispatchRow("m3", "Task")];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const input = { transcript_path: ORCH_TRANSCRIPT, session_id: "s5d", tool_name: "Task", tool_input: current };

  const first = evaluateSlicingGuard(input, baseOptions(store));
  const repeated = evaluateSlicingGuard(input, baseOptions(store));
  assert.notEqual(first.stdout, "", "the first qualifying evaluation emits");
  assert.equal(repeated.stdout, "", "the same run must not emit again when the transcript is unchanged");

  store.files.set(ORCH_TRANSCRIPT, transcriptText([
    ...rows,
    fanoutRow("m4", [["Task", { a: 1 }], ["Agent", { b: 2 }]]),
  ]));
  const afterReset = evaluateSlicingGuard(input, baseOptions(store));
  assert.equal(afterReset.stdout, "", "the reset itself does not emit");

  store.files.set(ORCH_TRANSCRIPT, transcriptText([
    fanoutRow("m4", [["Task", { a: 1 }], ["Agent", { b: 2 }]]),
    dispatchRow("m5", "Task"), dispatchRow("m6", "Task"), dispatchRow("m7", "Task"),
  ]));
  const nextRun = evaluateSlicingGuard(input, baseOptions(store));
  assert.notEqual(nextRun.stdout, "", "a new eligible run emits again after the reset");

  const independentSession = evaluateSlicingGuard(
    { ...input, session_id: "s5d-independent" },
    baseOptions(store),
  );
  assert.notEqual(independentSession.stdout, "", "ledger rate limiting is isolated by session");
});

test("GS5e: a reset and new eligible run observed together is not suppressed by the prior run", () => {
  const current = { subagent_type: "pipeline-core:goldfish-mechanic", prompt: "next" };
  const oldRun = [dispatchRow("m1", "Task"), dispatchRow("m2", "Task"), dispatchRow("m3", "Task")];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(oldRun) });
  const input = { transcript_path: ORCH_TRANSCRIPT, session_id: "s5e", tool_name: "Task", tool_input: current };
  assert.notEqual(evaluateSlicingGuard(input, baseOptions(store)).stdout, "");

  // The hook misses the reset call itself; its next observation sees the reset
  // and all three singles in the new run at once.
  store.files.set(ORCH_TRANSCRIPT, transcriptText([
    ...oldRun,
    fanoutRow("m4", [["Task", { a: 1 }], ["Agent", { b: 2 }]]),
    dispatchRow("m5", "Task"), dispatchRow("m6", "Task"), dispatchRow("m7", "Task"),
  ]));
  const newRun = evaluateSlicingGuard(input, baseOptions(store));
  assert.notEqual(newRun.stdout, "", "the newly observed run must emit despite the prior run's advisory");
});

test("GS5f: compacting an older transcript prefix does not create a repeat advisory", () => {
  const current = { subagent_type: "pipeline-core:goldfish-mechanic", prompt: "next" };
  const prefix = [fanoutRow("old1", [["Task", { a: 0 }], ["Agent", { b: 0 }]])];
  const run = [dispatchRow("m1", "Task"), dispatchRow("m2", "Task"), dispatchRow("m3", "Task")];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText([...prefix, ...run]) });
  const input = { transcript_path: ORCH_TRANSCRIPT, session_id: "s5f", tool_name: "Task", tool_input: current };
  assert.notEqual(evaluateSlicingGuard(input, baseOptions(store)).stdout, "");
  store.files.set(ORCH_TRANSCRIPT, transcriptText(run));
  assert.equal(evaluateSlicingGuard(input, baseOptions(store)).stdout, "", "the same trailing run remains rate limited after prefix compaction");
});

// --- In-flight-turn exclusion (the correctness crux) ---------------------

test("GS6a: in-flight turn already written to the transcript is excluded by identity, not counted as a 4th single", () => {
  // History has 3 real completed singles (m1..m3), PLUS the in-flight call itself already
  // recorded as its own message m4 (one write-timing possibility). Excluding m4 by identity
  // must leave exactly the 3 completed singles -> still fires (not 4, not 0).
  const current = { subagent_type: "pipeline-core:goldfish-implementor", prompt: "in-flight" };
  const rows = [
    dispatchRow("m1", "Task"), dispatchRow("m2", "Task"), dispatchRow("m3", "Task"),
    dispatchRow("m4", "Task", current),
  ];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s2", tool_name: "Task", tool_input: current },
    baseOptions(store),
  );
  assert.notEqual(result.stdout, "", "the in-flight message must be dropped, not counted, leaving exactly 3");
});

test("GS6b: in-flight turn NOT yet written to the transcript (the other write-timing possibility) still fires correctly", () => {
  const current = { subagent_type: "pipeline-core:goldfish-implementor", prompt: "in-flight-not-yet-visible" };
  const rows = [dispatchRow("m1", "Task"), dispatchRow("m2", "Task"), dispatchRow("m3", "Task")];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s3", tool_name: "Task", tool_input: current },
    baseOptions(store),
  );
  assert.notEqual(result.stdout, "", "both write-timing possibilities must produce the same verdict");
});

test("excludeInFlightGroup: only ever inspects the LAST group, never an earlier byte-identical one", () => {
  const current = { subagent_type: "x", prompt: "dup" };
  const groups = groupDispatchMessages([dispatchRow("m1", "Task", current), dispatchRow("m2", "Task")]);
  const { groups: after } = excludeInFlightGroup(groups, "Task", current);
  assert.equal(after.length, 2, "the earlier, non-latest group with identical content must not be dropped");
});

// --- Run resets on fan-out ------------------------------------------------

test("GS7: a message.id fan-out (>=2 Task/Agent blocks in one message) resets the run", () => {
  const rows = [
    dispatchRow("m1", "Task"), dispatchRow("m2", "Task"),
    fanoutRow("m3", [["Task", { a: 1 }], ["Agent", { b: 2 }]]),
    dispatchRow("m4", "Task"), dispatchRow("m5", "Task"),
  ];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const current = { subagent_type: "x", prompt: "sixth" };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s4", tool_name: "Task", tool_input: current },
    baseOptions(store),
  );
  assert.equal(result.stdout, "", "only 2 singles follow the fan-out (m4, m5) -- must not reach threshold 3");
});

test("classifyGroup: a two-Task message is 'reset', a one-Task message is 'single'", () => {
  const single = groupDispatchMessages([dispatchRow("a", "Task")])[0];
  const fanout = groupDispatchMessages([fanoutRow("b", [["Task", {}], ["Task", {}]])])[0];
  assert.equal(classifyGroup(single), "single");
  assert.equal(classifyGroup(fanout), "reset");
});

// --- Run resets on a Workflow call regardless of recovered count ----------

test("GS8: a Workflow call whose script recovers ZERO dispatches still resets the run (the DoD-pinned decision)", () => {
  // A script with ${...} interpolation is, by extractWorkflowDispatches()'s own design,
  // NOT statically resolvable -- it recovers 0 dispatches from this script. The reset must
  // fire anyway, because it is based on the tool NAME "Workflow" being present, never on the
  // recovered count.
  const dynamicScript = "agent({ agentType: `${dynamicRole}`, prompt: `${dynamicPrompt}` })";
  const rows = [
    dispatchRow("m1", "Task"), dispatchRow("m2", "Task"),
    dispatchRow("m3", "Workflow", { script: dynamicScript }),
  ];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const current = { subagent_type: "x", prompt: "after-workflow" };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s5", tool_name: "Task", tool_input: current },
    baseOptions(store),
  );
  assert.equal(result.stdout, "", "the two singles before the Workflow call must not survive its reset");
});

test("GS8b: the ledger's workflowRecoveredCount reflects extractWorkflowDispatches(), for observability only", () => {
  const script = "agent({ agentType: 'pipeline-core:goldfish-mechanic', prompt: `hello` })\n"
    + "agent({ agentType: 'pipeline-core:critic', prompt: `world` })";
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText([dispatchRow("m1", "Task")]) });
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s6", tool_name: "Workflow", tool_input: { script } },
    baseOptions(store),
  );
  const raw = store.files.get(ledgerPath(COMMON_DIR, "s6"));
  const record = JSON.parse(raw.trim().split("\n").pop());
  assert.equal(record.workflowRecoveredCount, 2);
  assert.equal(record.event, LEDGER_EVENT_FANOUT, "a Workflow call is itself recorded as fanout, not plain dispatch");
});

// --- The ledger's `fanout` field must see a Task/Agent fan-out under EITHER
// write timing (NVA-B-SLICINGFANOUT-1). The buggy expression
// (`inFlightSiblingCount >= 2`) can only ever be true when the CURRENT call's
// own content is already matched into the last transcript group -- which
// structurally never happens under the not-yet-written timing, and even
// under the already-written timing only for the LAST sibling of the pair
// (never the first, whose own group cannot yet contain a sibling that has not
// been decided). The fix instead classifies the LAST *completed* group
// (`excluded.groups`, after in-flight exclusion) -- this recognizes the
// fan-out on the first ordinary dispatch call that follows it, consistently
// under both timings. -------------------------------------------------------

test("GS19: an already-completed Task/Agent fan-out is recognized on the NEXT call when that call's own row is already written (favorable timing)", () => {
  // History: one single (m1), then a completed 2-way fan-out (mF), then the
  // CURRENT call's own row already recorded as its own message (m4) --
  // simulating the "own row written before its own hook fires" timing.
  const current = { subagent_type: "x", prompt: "after-the-fanout" };
  const rows = [
    dispatchRow("m1", "Task"),
    fanoutRow("mF", [["Task", { a: 1 }], ["Agent", { b: 2 }]]),
    dispatchRow("m4", "Task", current),
  ];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s19", tool_name: "Task", tool_input: current },
    baseOptions(store),
  );
  const raw = store.files.get(ledgerPath(COMMON_DIR, "s19"));
  const record = JSON.parse(raw.trim().split("\n").pop());
  assert.equal(record.fanout, true, "a completed Task/Agent fan-out immediately behind this call must be recognized");
  assert.equal(record.event, LEDGER_EVENT_FANOUT);
});

test("GS20: an already-completed Task/Agent fan-out is recognized on the NEXT call when that call's own row is NOT yet written (the other write timing)", () => {
  // History: one single (m1), then a completed 2-way fan-out (mF). The
  // CURRENT call's own row is absent -- simulating the "not yet written"
  // timing GS6b names. Nothing in history matches the current call's content.
  const current = { subagent_type: "x", prompt: "after-the-fanout-unwritten" };
  const rows = [
    dispatchRow("m1", "Task"),
    fanoutRow("mF", [["Task", { a: 1 }], ["Agent", { b: 2 }]]),
  ];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s20", tool_name: "Task", tool_input: current },
    baseOptions(store),
  );
  const raw = store.files.get(ledgerPath(COMMON_DIR, "s20"));
  const record = JSON.parse(raw.trim().split("\n").pop());
  assert.equal(record.fanout, true, "a completed Task/Agent fan-out immediately behind this call must be recognized under this timing too");
  assert.equal(record.event, LEDGER_EVENT_FANOUT);
});

// --- Run resets on an Antigravity invoke_subagent fan-out (NVA-B-SLICINGRUNNER-1,
// ADR-0051 runner neutrality). Structurally simpler than Task/Agent: the fan-out width
// is read directly from THIS call's own tool_input.Subagents array, with no transcript
// grouping, no timing, and no in-flight ambiguity -- recognized unconditionally, exactly
// like the Workflow tool name is (GS8 above). -------------------------------------------

test("GS21: an invoke_subagent call with >=2 Subagents entries is a fan-out, recorded in the ledger like any other", () => {
  const store = makeStore({});
  const current = {
    Subagents: [
      { TypeName: "pipeline-core:goldfish-mechanic", Prompt: "one" },
      { TypeName: "pipeline-core:critic", Prompt: "two" },
    ],
  };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s21", tool_name: "invoke_subagent", tool_input: current },
    baseOptions(store),
  );
  assert.equal(result.stdout, "", "a fan-out call with empty preceding history has runLength 0 -- no nudge");
  const raw = store.files.get(ledgerPath(COMMON_DIR, "s21"));
  const record = JSON.parse(raw.trim().split("\n").pop());
  assert.equal(record.fanout, true, "a 2+ entry Subagents array must be recognized as a fan-out");
  assert.equal(record.event, LEDGER_EVENT_FANOUT);
  assert.equal(record.tool, "invoke_subagent");
});

test("GS22: an invoke_subagent call with EXACTLY ONE Subagents entry is NOT treated as a fan-out (the DoD-pinned single-entry case)", () => {
  const store = makeStore({});
  const current = { Subagents: [{ TypeName: "pipeline-core:goldfish-mechanic", Prompt: "solo" }] };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s22", tool_name: "invoke_subagent", tool_input: current },
    baseOptions(store),
  );
  assert.equal(result.stdout, "");
  const raw = store.files.get(ledgerPath(COMMON_DIR, "s22"));
  const record = JSON.parse(raw.trim().split("\n").pop());
  assert.equal(record.fanout, false, "a single-entry Subagents array must not be recognized as a fan-out");
  assert.equal(record.event, LEDGER_EVENT_DISPATCH);
});

test("GS23: an invoke_subagent fan-out is recognized regardless of an unrelated Task/Agent single-run in progress (mirrors GS8's Workflow-regardless-of-recovered-count decision)", () => {
  const rows = [dispatchRow("m1", "Task"), dispatchRow("m2", "Task")];
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText(rows) });
  const current = { Subagents: [{ TypeName: "a", Prompt: "x" }, { TypeName: "b", Prompt: "y" }] };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s23", tool_name: "invoke_subagent", tool_input: current },
    baseOptions(store),
  );
  const raw = store.files.get(ledgerPath(COMMON_DIR, "s23"));
  const record = JSON.parse(raw.trim().split("\n").pop());
  assert.equal(record.fanout, true, "a genuine Antigravity fan-out must be recognized independent of unrelated Task/Agent transcript history");
});

test("GS24: a malformed Subagents entry (missing TypeName) does not inflate the recognized fan-out width -- reuses extractAntigravityDispatches's own validation rather than raw array length", () => {
  const store = makeStore({});
  const current = { Subagents: [{ TypeName: "real", Prompt: "x" }, { Prompt: "no TypeName here" }] };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s24", tool_name: "invoke_subagent", tool_input: current },
    baseOptions(store),
  );
  const raw = store.files.get(ledgerPath(COMMON_DIR, "s24"));
  const record = JSON.parse(raw.trim().split("\n").pop());
  assert.equal(record.fanout, false, "extractAntigravityDispatches recovers only ONE valid entry from this raw 2-entry array -- not a recognized fan-out");
});

test("GS25: a non-array Subagents value on an invoke_subagent call never throws and is not treated as a fan-out", () => {
  const store = makeStore({});
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s25", tool_name: "invoke_subagent", tool_input: { Subagents: "not-an-array" } },
    baseOptions(store),
  );
  assert.equal(result.exitCode, 0);
  const raw = store.files.get(ledgerPath(COMMON_DIR, "s25"));
  const record = JSON.parse(raw.trim().split("\n").pop());
  assert.equal(record.fanout, false);
});

// --- Codex has no dispatch surface: pinned silence (NVA-B-SLICINGRUNNER-1, ADR-0051).
//
// Investigation (read-only per this dispatch's briefing): codex-pretool-guard.mjs is the
// ONLY PreToolUse adapter Codex runs through in this repository, and it enumerates its own
// `supportedTools` as an EXHAUSTIVE allowlist -- Bash, apply_patch, Edit, Write -- denying
// anything else outright ("Unsupported or missing Codex tool_name") before this guard, or any
// other, ever runs. None of those four names match "TodoWrite", "Task", "Agent", "Workflow",
// or "invoke_subagent" -- Codex has no dispatch/subagent tool at all in this repository,
// confirmed structurally rather than by a negative grep alone. evaluateSlicingGuard's routing
// is a positive enumeration, not a blacklist, so every one of Codex's four possible tool names
// already falls through to the silent no-opinion branch by construction. No recognizer was
// built for Codex (per the briefing's explicit instruction); these cases only PIN that the
// existing fallthrough is what actually happens for the shapes Codex's own adapter can produce.
for (const codexToolName of ["Bash", "apply_patch", "Edit", "Write"]) {
  test(`CODEX ${codexToolName}: a Codex-shaped payload produces no nudge, no ledger entry, exit 0`, () => {
    const store = makeStore({});
    const toolInput = codexToolName === "Bash" || codexToolName === "apply_patch"
      ? { command: "echo hi" }
      : { file_path: "/repo/some/file.mjs" };
    const sessionId = `scodex-${codexToolName}`;
    const result = evaluateSlicingGuard(
      { transcript_path: ORCH_TRANSCRIPT, session_id: sessionId, tool_name: codexToolName, tool_input: toolInput },
      baseOptions(store),
    );
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, "");
    assert.equal(
      store.files.has(ledgerPath(COMMON_DIR, sessionId)),
      false,
      `no ledger entry must be written for ${codexToolName} -- a tool Codex's own adapter admits but this guard has no opinion on`,
    );
  });
}

// --- Trigger B: TodoWrite >= threshold pending, rate-limited per batch ----

test("GS9: fewer than SLICING_THRESHOLD pending items does not fire", () => {
  const store = makeStore({});
  const result = evaluateSlicingGuard(
    {
      transcript_path: ORCH_TRANSCRIPT, session_id: "s7", tool_name: "TodoWrite",
      tool_input: { todos: [{ content: "a", status: "pending" }, { content: "b", status: "pending" }] },
    },
    baseOptions(store),
  );
  assert.equal(result.stdout, "");
});

test("GS10: >= SLICING_THRESHOLD pending items fires once, then is rate-limited by batch hash on repeat", () => {
  const store = makeStore({});
  const todos = [
    { content: "a", status: "pending" }, { content: "b", status: "pending" }, { content: "c", status: "pending" },
  ];
  const payload = { transcript_path: ORCH_TRANSCRIPT, session_id: "s8", tool_name: "TodoWrite", tool_input: { todos } };

  const first = evaluateSlicingGuard(payload, baseOptions(store));
  assert.notEqual(first.stdout, "", "first sighting of this batch must fire");
  const parsed = JSON.parse(first.stdout);
  assert.equal(parsed.hookSpecificOutput.permissionDecision, "allow");
  assert.match(parsed.hookSpecificOutput.additionalContext, /3 pending/);
  assert.match(parsed.hookSpecificOutput.additionalContext, /slice-queue\.mjs wave/, "C33-FAN: the nudge names the command that returns the wave");

  const second = evaluateSlicingGuard(payload, baseOptions(store));
  assert.equal(second.stdout, "", "the identical batch must never nudge twice");

  const raw = store.files.get(ledgerPath(COMMON_DIR, "s8"));
  const records = raw.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(records.length, 2);
  assert.equal(records[0].advisoryEmitted, true);
  assert.equal(records[1].advisoryEmitted, false);
  assert.equal(records[0].batchHash, records[1].batchHash);
});

test("GS11: a DIFFERENT pending set (different batch hash) fires again, independent of an earlier rate-limited one", () => {
  const store = makeStore({});
  const first = { content: "a", status: "pending" }, second = { content: "b", status: "pending" }, third = { content: "c", status: "pending" };
  evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s9", tool_name: "TodoWrite", tool_input: { todos: [first, second, third] } },
    baseOptions(store),
  );
  const differentBatch = { content: "d", status: "pending" };
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s9", tool_name: "TodoWrite", tool_input: { todos: [first, second, differentBatch] } },
    baseOptions(store),
  );
  assert.notEqual(result.stdout, "", "a genuinely different pending set is not the same batch");
});

test("computeBatchHash: order-insensitive over the pending set", () => {
  const a = [{ content: "x" }, { content: "y" }];
  const b = [{ content: "y" }, { content: "x" }];
  assert.equal(computeBatchHash(a), computeBatchHash(b));
});

// --- Exact stdout JSON shape ----------------------------------------------

test("the emitted stdout is EXACTLY {hookSpecificOutput:{hookEventName,permissionDecision,additionalContext}}", () => {
  const store = makeStore({});
  const todos = [{ content: "a", status: "pending" }, { content: "b", status: "pending" }, { content: "c", status: "pending" }];
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "sshape", tool_name: "TodoWrite", tool_input: { todos } },
    baseOptions(store),
  );
  const parsed = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(parsed), ["hookSpecificOutput"]);
  assert.deepEqual(
    Object.keys(parsed.hookSpecificOutput).sort(),
    ["additionalContext", "hookEventName", "permissionDecision"].sort(),
  );
  assert.equal(parsed.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(parsed.hookSpecificOutput.permissionDecision, "allow");
  assert.equal(typeof parsed.hookSpecificOutput.additionalContext, "string");
  assert.ok(parsed.hookSpecificOutput.additionalContext.length > 0);
});

// --- Ledger record shape ---------------------------------------------------

test("the ledger record carries every documented field, for a dispatch event", () => {
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText([]) });
  evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "sled", tool_name: "Task", tool_input: { subagent_type: "pipeline-core:goldfish-mechanic", prompt: "x" } },
    baseOptions(store),
  );
  const raw = store.files.get(ledgerPath(COMMON_DIR, "sled"));
  const record = JSON.parse(raw.trim());
  for (const key of [
    "schema", "ts", "sessionId", "event", "tool", "agentType", "fanout",
    "pendingCount", "batchHash", "advisoryEmitted", "channel", "workflowRecoveredCount",
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(record, key), `ledger record missing "${key}"`);
  }
  assert.equal(record.event, LEDGER_EVENT_DISPATCH);
  assert.equal(record.tool, "Task");
  assert.equal(record.sessionId, "sled");
  assert.equal(record.agentType, "pipeline-core:goldfish-mechanic");
});

test("readLedgerRecords: tolerates a corrupt line without losing the valid ones", () => {
  const store = makeStore({
    [ledgerPath(COMMON_DIR, "scorrupt")]: '{"a":1}\nnot json at all\n{"b":2}\n',
  });
  const records = readLedgerRecords(ledgerPath(COMMON_DIR, "scorrupt"), store);
  assert.deepEqual(records, [{ a: 1 }, { b: 2 }]);
});

// --- Fail-open on malformed input classes ----------------------------------

test("GS12: an unreadable transcript file fails open -- no crash, no nudge", () => {
  const store = makeStore({}); // ORCH_TRANSCRIPT deliberately absent -> ENOENT on read
  const rows = readTranscriptRows(ORCH_TRANSCRIPT, store);
  assert.equal(rows, null);
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s10", tool_name: "Task", tool_input: {} },
    baseOptions(store),
  );
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "");
});

test("GS13: malformed JSON lines interleaved with valid ones do not crash the transcript reader", () => {
  const goodRow = dispatchRow("m1", "Task");
  const raw = `${JSON.stringify(goodRow)}\nnot valid json {{{\n\n${JSON.stringify(dispatchRow("m2", "Task"))}\n`;
  const store = makeStore({ [ORCH_TRANSCRIPT]: raw });
  const rows = readTranscriptRows(ORCH_TRANSCRIPT, store);
  assert.equal(rows.length, 2);
  const groups = groupDispatchMessages(rows);
  assert.equal(groups.length, 2);
});

test("GS14: a Task call with an undefined tool_input never throws (hash-failure fail-open)", () => {
  const store = makeStore({ [ORCH_TRANSCRIPT]: transcriptText([dispatchRow("m1", "Task")]) });
  assert.doesNotThrow(() => {
    evaluateSlicingGuard(
      { transcript_path: ORCH_TRANSCRIPT, session_id: "s11", tool_name: "Task", tool_input: undefined },
      baseOptions(store),
    );
  });
});

test("GS15: a TodoWrite call whose tool_input.todos is not an array never throws and counts zero pending", () => {
  const store = makeStore({});
  const result = evaluateSlicingGuard(
    { transcript_path: ORCH_TRANSCRIPT, session_id: "s12", tool_name: "TodoWrite", tool_input: { todos: "not-an-array" } },
    baseOptions(store),
  );
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "");
});

test("GS16: a transcript row with malformed message.content (not an array) is skipped, not fatal", () => {
  const raw = `${JSON.stringify({ message: { id: "m1", content: "not-an-array" } })}\n${JSON.stringify(dispatchRow("m2", "Task"))}\n`;
  const store = makeStore({ [ORCH_TRANSCRIPT]: raw });
  const rows = readTranscriptRows(ORCH_TRANSCRIPT, store);
  const groups = groupDispatchMessages(rows);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].msgId, "m2");
});

test("canonicalize/sha256Hex: key order does not change the hash (canonical, sorted-key semantics)", () => {
  assert.equal(sha256Hex({ a: 1, b: 2 }), sha256Hex({ b: 2, a: 1 }));
  assert.notEqual(canonicalize({ a: 1 }), canonicalize({ a: 2 }));
});

test("DISPATCH_TOOL_NAMES names exactly Task, Agent, Workflow -- no more, no fewer", () => {
  assert.deepEqual([...DISPATCH_TOOL_NAMES].sort(), ["Agent", "Task", "Workflow"]);
});

test("computeTrailingSingleRun: an empty group list is a run of zero, not a crash", () => {
  assert.equal(computeTrailingSingleRun([]), 0);
  assert.equal(computeTrailingSingleRun(undefined), 0);
});

// --- Entrypoint behaviour: subprocess only (per this dispatch's briefing) -

test("GS17 (subprocess): malformed JSON on stdin fails open -- exit 0, empty stdout, no crash", () => {
  const res = spawnSync(process.execPath, [GUARD], { input: "{ not json", encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.equal((res.stdout ?? "").trim(), "");
});

test("GS18 (subprocess): end-to-end real invocation -- exact stdout bytes and a real ledger file, real git, real fs", () => {
  const repo = mkdtempSync(join(tmpdir(), "guard-slicing-e2e-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: repo });
    enrollFixtureGovernance(repo);
    const payload = {
      transcript_path: join(repo, "session.jsonl"),
      session_id: "sess-e2e",
      tool_name: "TodoWrite",
      tool_input: {
        todos: [
          { content: "one", status: "pending", activeForm: "Doing one" },
          { content: "two", status: "pending", activeForm: "Doing two" },
          { content: "three", status: "pending", activeForm: "Doing three" },
        ],
      },
    };
    const res = spawnSync(process.execPath, [GUARD], {
      cwd: repo,
      env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
      input: JSON.stringify(payload),
      encoding: "utf8",
    });
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout.trim());
    assert.equal(parsed.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.equal(parsed.hookSpecificOutput.permissionDecision, "allow");
    assert.match(parsed.hookSpecificOutput.additionalContext, /3 pending/);
    assert.match(parsed.hookSpecificOutput.additionalContext, /slice-queue\.mjs wave/, "C33-FAN: the nudge names the command that returns the wave");

    const ledger = join(repo, ".git", "agent-pipeline", "dispatch-slicing", "sess-e2e.jsonl");
    const record = JSON.parse(readFileSync(ledger, "utf8").trim());
    assert.equal(record.event, LEDGER_EVENT_TODO_PLAN);
    assert.equal(record.advisoryEmitted, true);
    assert.equal(record.pendingCount, 3);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// --- Native Codex / Antigravity delivery (NVA-B-NATIVE-SLICING-1) --------

function initNativeRepo() {
  const repo = mkdtempSync(join(tmpdir(), "native-slicing-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  enrollFixtureGovernance(repo);
  return repo;
}

function runNative(script, args, input, cwd) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: "utf8",
    input: JSON.stringify(input),
  });
}

test("GS31: registered Codex spawn_agent matcher receives raw spawn_agent input and emits one PreToolUse additionalContext after three serial exact call IDs", () => {
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("./codex-hooks.json", import.meta.url)), "utf8"));
  const observer = manifest.hooks.PreToolUse.find((entry) => entry.matcher === "spawn_agent|update_plan");
  assert.match(observer.hooks[0].command, /codex-slicing-hint\.mjs.*PreToolUse/);
  const slicingStart = manifest.hooks.SubagentStart.flatMap((entry) => entry.hooks)
    .find((hook) => /codex-slicing-hint\.mjs/u.test(hook.command));
  assert.ok(slicingStart, "the native slicing observer remains registered alongside host-commit hooks");
  assert.match(slicingStart.command, /codex-slicing-hint\.mjs" SubagentStart/u);
  const repo = initNativeRepo();
  try {
    const base = { cwd: repo, session_id: "codex-native-session", tool_name: "spawn_agent", tool_input: {} };
    for (const id of ["one", "two"]) {
      const result = runNative(CODEX_NATIVE, ["PreToolUse"], { ...base, tool_use_id: id }, repo);
      assert.equal(result.status, 0);
      assert.equal(result.stdout, "");
    }
    const result = runNative(CODEX_NATIVE, ["PreToolUse"], { ...base, tool_use_id: "three" }, repo);
    assert.equal(result.status, 0);
    const output = JSON.parse(result.stdout);
    assert.equal(output.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.match(output.hookSpecificOutput.additionalContext, /disjoint declared write scopes/);
    assert.deepEqual(Object.keys(output.hookSpecificOutput).sort(), ["additionalContext", "hookEventName"], "the advisory cannot deny or request permission");
    assert.equal(runNative(CODEX_NATIVE, ["PreToolUse"], { ...base, tool_use_id: "three" }, repo).stdout, "", "a retry must not duplicate the nudge");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("GS32: Codex native lifecycle overlap resets a serial run without widening the safety bridge", () => {
  const repo = initNativeRepo();
  try {
    const base = { cwd: repo, session_id: "codex-fanout", tool_name: "spawn_agent", tool_input: {} };
    runNative(CODEX_NATIVE, ["PreToolUse"], { ...base, tool_use_id: "one" }, repo);
    runNative(CODEX_NATIVE, ["SubagentStart"], { cwd: repo, session_id: "codex-fanout", agent_id: "child-a" }, repo);
    const reset = runNative(CODEX_NATIVE, ["PreToolUse"], { ...base, tool_use_id: "two" }, repo);
    assert.equal(reset.status, 0);
    assert.equal(reset.stdout, "");
    const safety = JSON.parse(readFileSync(fileURLToPath(new URL("./codex-hooks.json", import.meta.url)), "utf8"));
    const dispatchGuards = safety.hooks.PreToolUse.filter((entry) => entry.matcher === "spawn_agent"
      && entry.hooks[0].command.includes("guard-dispatch.mjs"));
    assert.equal(dispatchGuards.length, 1, "spawn_agent has one separate fail-fast packet guard");
    assert.equal(safety.hooks.PreToolUse.some((entry) => entry.matcher.includes("spawn_agent")
      && entry.hooks[0].command.includes("codex-pretool-guard")), false,
    "the broad safety bridge remains separate from the dispatch packet guard");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("GS32a: Codex update_plan nudges once per distinct pending set", () => {
  const repo = initNativeRepo();
  try {
    const base = { cwd: repo, session_id: "codex-plan-dedup", tool_name: "update_plan" };
    const pending = [
      { step: "one", status: "pending", metadata: { owner: "a", scope: { write: ["one.js"], read: ["shared.js"] } } },
      { step: "two", status: "pending", metadata: { owner: "b", scope: { write: ["two.js"], read: ["shared.js"] } } },
      { step: "three", status: "pending", metadata: { owner: "c", scope: { write: ["three.js"], read: ["shared.js"] } } },
    ];
    const first = runNative(CODEX_NATIVE, ["PreToolUse"], { ...base, tool_input: { explanation: "initial plan", plan: pending } }, repo);
    assert.match(first.stdout, /disjoint declared write scopes/, "the qualifying pending set emits its advisory");
    const explanationOnly = runNative(CODEX_NATIVE, ["PreToolUse"], { ...base, tool_input: { explanation: "edited prose only", plan: pending } }, repo);
    assert.equal(explanationOnly.stdout, "", "an explanation-only edit must not repeat the advisory");
    const sameWorkDifferentKeyOrder = runNative(CODEX_NATIVE, ["PreToolUse"], {
      ...base,
      tool_input: {
        explanation: "same work, different entry key order",
        plan: [
          { status: "pending", step: "one", metadata: { owner: "a", scope: { write: ["one.js"], read: ["shared.js"] } } },
          { status: "pending", step: "two", metadata: { scope: { read: ["shared.js"], write: ["two.js"] }, owner: "b" } },
          { status: "pending", step: "three", metadata: { owner: "c", scope: { write: ["three.js"], read: ["shared.js"] } } },
        ],
      },
    }, repo);
    assert.equal(sameWorkDifferentKeyOrder.stdout, "", "the same pending work with reordered object keys must not repeat the advisory");
    const reordered = runNative(CODEX_NATIVE, ["PreToolUse"], { ...base, tool_input: { explanation: "same work, reordered", plan: [...pending].reverse() } }, repo);
    assert.equal(reordered.stdout, "", "the same pending set in a different order must not repeat the advisory");
    const completedEdit = runNative(CODEX_NATIVE, ["PreToolUse"], {
      ...base,
      tool_input: { explanation: "completed detail changed", plan: [...pending, { step: "already done, revised", status: "completed" }] },
    }, repo);
    assert.equal(completedEdit.stdout, "", "completed-item edits must not repeat the advisory");
    const changedPending = runNative(CODEX_NATIVE, ["PreToolUse"], {
      ...base,
      tool_input: { plan: [...pending.slice(0, 2), { step: "replacement", status: "pending" }] },
    }, repo);
    assert.match(changedPending.stdout, /disjoint declared write scopes/, "a genuinely different pending set emits again");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("GS33: registered Antigravity observer associates PreToolUse events with the preceding PreInvocation and injects one ephemeral nudge", () => {
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../hooks.json", import.meta.url)), "utf8"));
  const pretool = manifest["pipeline-core"].PreToolUse[0].hooks;
  assert.equal(pretool.some((entry) => entry.command === "node hooks/antigravity-slicing-hint.mjs observe"), true);
  assert.equal(manifest["pipeline-core"].PreInvocation.some((entry) => entry.command === "node hooks/antigravity-slicing-hint.mjs deliver"), true);
  const repo = initNativeRepo();
  try {
    const preInvocation = (invocationNum) => ({ workspacePaths: [repo], conversationId: "agy-native-session", invocationNum });
    const call = (stepIdx, prompt) => ({
      workspacePaths: [repo], conversationId: "agy-native-session",
      stepIdx,
      toolCall: { name: "invoke_subagent", args: { Subagents: [{ TypeName: "goldfish-implementor", Prompt: prompt }] } },
    });
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["deliver"], preInvocation(1), repo).stdout, "");
    for (const [number, stepIdx, prompt] of [[2, 1, "one"], [3, 2, "two"], [4, 3, "three"]]) {
      const observed = runNative(ANTIGRAVITY_NATIVE, ["observe"], call(stepIdx, prompt), repo);
      assert.equal(observed.status, 0);
      assert.equal(observed.stdout, "");
      if (number < 4) assert.equal(runNative(ANTIGRAVITY_NATIVE, ["deliver"], preInvocation(number), repo).stdout, "");
    }
    const delivery = runNative(ANTIGRAVITY_NATIVE, ["deliver"], preInvocation(4), repo);
    assert.equal(delivery.status, 0);
    const output = JSON.parse(delivery.stdout);
    assert.match(output.injectSteps[0].ephemeralMessage, /native parallel subagent dispatch/);
    assert.deepEqual(Object.keys(output), ["injectSteps"], "the delivery channel cannot deny, escalate, or launch a child");
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["deliver"], preInvocation(4), repo).stdout, "", "delivery retry must be idempotent");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("GS33a: Antigravity resolves state from workspacePaths when its hook runs outside the consumer repository", () => {
  const repo = initNativeRepo();
  const installationDir = mkdtempSync(join(tmpdir(), "native-slicing-installation-"));
  try {
    const preInvocation = (invocationNum) => ({ workspacePaths: [repo], conversationId: "agy-workspace-root", invocationNum });
    const call = (stepIdx) => ({
      workspacePaths: [repo], conversationId: "agy-workspace-root", stepIdx,
      toolCall: { name: "invoke_subagent", args: { Subagents: [{ TypeName: "goldfish-implementor", Prompt: `slice-${stepIdx}` }] } },
    });
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["deliver"], preInvocation(1), installationDir).stdout, "");
    for (const [number, stepIdx] of [[2, 1], [3, 2], [4, 3]]) {
      assert.equal(runNative(ANTIGRAVITY_NATIVE, ["observe"], call(stepIdx), installationDir).stdout, "");
      if (number < 4) assert.equal(runNative(ANTIGRAVITY_NATIVE, ["deliver"], preInvocation(number), installationDir).stdout, "");
    }
    const delivery = runNative(ANTIGRAVITY_NATIVE, ["deliver"], preInvocation(4), installationDir);
    assert.equal(delivery.status, 0);
    assert.match(delivery.stdout, /native parallel subagent dispatch/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(installationDir, { recursive: true, force: true });
  }
});

test("GS34: native fan-out, malformed envelopes, and storage failures are silent and never deny", () => {
  const repo = initNativeRepo();
  try {
    const fanout = {
      workspacePaths: [repo], conversationId: "agy-fanout", stepIdx: 1,
      toolCall: { name: "invoke_subagent", args: { Subagents: [{ TypeName: "a", Prompt: "one" }, { TypeName: "b", Prompt: "two" }] } },
    };
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["deliver"], { workspacePaths: [repo], conversationId: "agy-fanout", invocationNum: 1 }, repo).stdout, "");
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["observe"], fanout, repo).status, 0);
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["deliver"], { workspacePaths: [repo], conversationId: "agy-fanout", invocationNum: 2 }, repo).stdout, "");
    const sameInvocation = (stepIdx) => ({
      workspacePaths: [repo], conversationId: "agy-grouped", stepIdx,
      toolCall: { name: "invoke_subagent", args: { Subagents: [{ TypeName: "goldfish-implementor", Prompt: "same" }] } },
    });
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["deliver"], { workspacePaths: [repo], conversationId: "agy-grouped", invocationNum: 1 }, repo).stdout, "");
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["observe"], sameInvocation(1), repo).status, 0);
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["observe"], sameInvocation(1), repo).status, 0, "the same step is a retry");
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["observe"], sameInvocation(2), repo).status, 0, "an identical call at a new step is a distinct dispatch");
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["deliver"], { workspacePaths: [repo], conversationId: "agy-grouped", invocationNum: 2 }, repo).stdout, "", "two native dispatch calls in one invocation are fan-out, not serial work");
    assert.equal(runNative(ANTIGRAVITY_NATIVE, ["observe"], { malformed: true }, repo).status, 0);
    const noStorage = observeCodexSlicing(
      { cwd: repo, session_id: "failed-storage", tool_name: "spawn_agent", tool_use_id: "one", tool_input: {} },
      "PreToolUse",
      { resolveGitCommonDirFn: () => "/unwritable", mkdirSyncFn: () => { throw new Error("EACCES"); } },
    );
    assert.equal(noStorage.due, false);
    assert.doesNotThrow(() => deliverAntigravitySlicing({ conversationId: "no-invocation" }, { resolveGitCommonDirFn: () => null }));
    assert.doesNotThrow(() => observeAntigravitySlicing({ conversationId: "no-invocation" }, { resolveGitCommonDirFn: () => null }));
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("GS35: oversized or unknown persisted state is discarded before it can alter a native nudge", () => {
  const writes = [];
  const oversized = JSON.stringify({
    schema: "pipeline.native-slicing-state.v1", runner: "codex", serialRun: 2,
    unknown: "must-not-survive", padding: "x".repeat(70_000), seen: [], activeChildren: [], planBatches: [], groups: [],
  });
  const result = observeCodexSlicing(
    { cwd: GOVERNANCE_ROOT, session_id: "oversized-state", tool_name: "spawn_agent", tool_use_id: "one", tool_input: {} },
    "PreToolUse",
    {
      resolveGitCommonDirFn: () => "/fixture/.git",
      existsSyncFn: () => true,
      readFileSyncFn: () => oversized,
      mkdirSyncFn: () => {},
      writeFileSyncFn: (_path, text) => writes.push(text),
    },
  );
  assert.equal(result.due, false, "oversized persisted serialRun must not manufacture a threshold crossing");
  const saved = JSON.parse(writes[0]);
  assert.equal(Object.hasOwn(saved, "unknown"), false);
  assert.equal(saved.seen.length <= 64, true);
});

test("GS36: corrupt persisted native state fails open as a fresh bounded session", () => {
  const writes = [];
  const result = observeCodexSlicing(
    { cwd: GOVERNANCE_ROOT, session_id: "corrupt-state", tool_name: "spawn_agent", tool_use_id: "one", tool_input: {} },
    "PreToolUse",
    {
      resolveGitCommonDirFn: () => "/fixture/.git",
      existsSyncFn: () => true,
      readFileSyncFn: () => "{corrupt",
      mkdirSyncFn: () => {},
      writeFileSyncFn: (_path, text) => writes.push(text),
    },
  );
  assert.equal(result.due, false);
  assert.equal(JSON.parse(writes[0]).serialRun, 1);
});
