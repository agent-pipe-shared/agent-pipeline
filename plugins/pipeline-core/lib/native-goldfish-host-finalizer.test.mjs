// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { prepareApprovedItemCourseFixture, nativeContractFixtureParent, nativeContractFixtureRepositoryRoot } from "./test-item-approved-course-fixture.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { hostname } from "node:os";
import { observeLinuxProcess } from "./native-platform-process-observer.mjs";
import { appendGrant } from "./dispatch-budget-core.mjs";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import * as finalizerExports from "./native-goldfish-host-finalizer.mjs";
const readNativeGoldfishStopHandback = (input) => finalizerExports.readNativeGoldfishStopHandback(input);
import { tmpdir, devNull } from "node:os";
import { join } from "node:path";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { HOST_COMMIT_BUDGET_SHARE, HOST_STOP_RESERVE_MS, declaredStopTimeoutMs, finalizeNativeGoldfishHostReturn, hostCommitHoldBoundMs, sanitizeStopFailureDetail, sanitizeStopFailureLock } from "./native-goldfish-host-finalizer.mjs";
import { sessionAuthorityLockFacts } from "./native-goldfish-host-state.mjs";
import { NATIVE_GOLDFISH_HOST_DIRECTIVE, NATIVE_GOLDFISH_RETURN_SCHEMA } from "./native-goldfish-host-return.mjs";
import { inspectSourceOwnedNativeConfiguredRoute, prepareNativeGoldfishHostState, prepareNativeGoldfishAuthorityTerminal } from "./native-goldfish-host-state.mjs";
import { nativeGoldfishHookMessage, readNativeGoldfishStopFailure } from "../hooks/native-goldfish-host.mjs";
import { inspectNativeGoldfishHostObservation, nativeAuthoredRecordBytes, validateNativeGoldfishHostObservation } from "./native-goldfish-host-observation.mjs";
import { createHash } from "node:crypto";
import { canonicalizeJson } from "./governance-event.mjs";
import { writeHostObservedNativeGoldfishDispatchRecord } from "../scripts/dispatch-record-write.mjs";

import { nativeManagedDigest } from "./native-managed-authority-support.mjs";
import { createModelFamilyRuntimeHost } from "./model-family-runtime-host.mjs";
import { fileURLToPath } from "node:url";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { createControlledMethodRuntimeFixture } from "./session-requester-bridge.mjs";
import { initializeSessionAuthorityRegistry } from "./session-authority-registry.mjs";
import { createSessionAuthorityParticipantPorts } from "./session-authority-observers.mjs";
import { commitAdmittedNativeGoldfishReturn } from "./agy-host-commit-execution.mjs";
import { writeNativeGoldfishStopOutcome } from "./native-goldfish-stop-outcome.mjs";
import * as stopOutcomeExports from "./native-goldfish-stop-outcome.mjs";
import { waitForHostCommit } from "../scripts/wait-host-commit.mjs";
import { prepareCodexNativeDispatch } from "../scripts/codex-native-dispatch-prepare.mjs";
import { withSessionAuthorityBoundary } from "./session-authority-registry.mjs";

// Controlled METHOD fixture: genuine Source requester/member custody, not provider-host proof.
function sourceRuntime(root) {
  mkdirSync(join(root,".claude"),{recursive:true,mode:0o700});
  writeFileSync(join(root,".claude/pipeline.yaml"),"schema: pipeline.manifest.v0\n");
  const ref=path=>({path,sha256:"a".repeat(64)});
  const continuity={schema:"pipeline.continuity.v0",featureId:"unit",revision:0,
    runtime:{humanFacingLanguage:"en",activeDuty:"Coordinator",sessionCleanup:null},
    authority:{prd:ref("specs/unit/prd.md"),spec:ref("specs/unit/spec.md"),result:null},
    queueHead:{packageId:"unit-package",actionId:"finalizer-fixture",nextAction:"dispatch",productRetryCount:0,environmentRerouteCount:0,dispatch:null},
    blocker:null,acknowledgedFinal:null,resume:{mode:"immediate",sourceRevision:0,reasonCode:"active-turn"},recovery:null,decisionTxn:null,closeTransition:null,
    capacity:{concurrencyLimit:3,reservedCriticSlots:1,reservedRecoverySlots:1,fallbackPolicy:"defer"}};
  writeFileSync(join(root,".claude/pipeline-state.json"),JSON.stringify({schema:"pipeline.state.v0",activeFeature:{id:"unit",planPath:"specs/unit/prd.md",phase:"design"},planApproved:false,continuity}),{mode:0o600});
  const repository=inspectSignedDescriptorCustodyRepository(root);
  const runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,"agent-pipeline/controlled-method-fixtures/finalizer-owner"),sessionId:"finalizer-original-owner"});
  const ports=createSessionAuthorityParticipantPorts({repository}); for(const row of ports)assert.doesNotThrow(()=>row.port.readBaseline(),row.producerId); const initialized=initializeSessionAuthorityRegistry({repository},ports); assert.equal(initialized.status,"initialized",JSON.stringify(initialized));
  return runtime;
}
function fixtureRoot(prefix) {
  const parent=nativeContractFixtureParent();
  mkdirSync(parent,{recursive:true,mode:0o700}); return mkdtempSync(join(parent,prefix));
}

const COMMIT = "a".repeat(40); const TREE = "b".repeat(40); const POST = "c".repeat(40); const POST_TREE = "d".repeat(40);
const rulesetSha = "e".repeat(64);
const criticDecision = { schema: "pipeline.critic-required-decision.v1",
  trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
    diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" };

// Claude binding effort mirrors the agent definition (owner: agents/<name>.md frontmatter): goldfish-deep declares high (PO decision D184, 2026-10-29; was xhigh), the others medium.
// `options.background` launches the Claude dispatch with an explicit run_in_background: true while the SubagentStop
// completion route is registered, so the pending state carries completionRoute "subagent-stop". The stop-hook fixtures
// (meta files, SubagentStop input) live in a directory OUTSIDE the repository root: the host-commit admission compares
// the working tree to its pre-launch baseline, so nothing the harness itself writes may appear inside the root.
const STOP_ASSURANCE = "host-observed-subagent-stop-correlation-model-not-observed";
const POST_ASSURANCE = "host-observed-tool-use-and-resolved-model-not-provider-attested";
const finalText = (binding, over = {}) => JSON.stringify({ schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: binding.dispatchId,
  candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "Implemented and verified; independent review pending.",
  changedPaths: ["src/change.mjs"], ...over });
const privateDir = (commonDir) => join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
const privateEntries = (commonDir, prefix) => readdirSync(privateDir(commonDir)).filter((name) => name.startsWith(prefix)).sort();
const snapshot = (commonDir) => JSON.stringify(readdirSync(privateDir(commonDir)).sort()
  .map((name) => [name, readFileSync(join(privateDir(commonDir), name), "utf8")]));
const readReceipt = (commonDir) => { const names = privateEntries(commonDir, "observation-claude-"); assert.equal(names.length, 1);
  return JSON.parse(readFileSync(join(privateDir(commonDir), names[0]), "utf8")); };
// PF-83: the stop-failure diagnostics live beside, not inside, the host-commit private directory (D180b).
const diagDir = (commonDir) => join(commonDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics");
const diagEntries = (commonDir) => (existsSync(diagDir(commonDir)) ? readdirSync(diagDir(commonDir)).sort() : []);
const plantDiagnostic = (commonDir, name, content) => { mkdirSync(diagDir(commonDir), { recursive: true, mode: 0o700 }); writeFileSync(join(diagDir(commonDir), name), content); };
// D31/D32 hook-level helper: write a handback transcript with the given outcome, record `grants` budget grants for agent-bg,
// then spawn the real SubagentStop hook script with the stop input on stdin.
const hookScript = join(fileURLToPath(new URL(".", import.meta.url)), "..", "hooks", "native-goldfish-host.mjs");
function spawnStopHook({ root, commonDir, binding, writeMeta, stopInput }, { outcome = "checkpoint", grants = 0, runner = "claude", over = {}, plant = true } = {}) {
  if (plant) {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const transcript = stopInput(binding, "x").transcript_path;
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding, { outcome, report: "Budget reached; continuation card follows." }) } }] } })}\n`);
  }
  const grantFile = join(commonDir, "agent-pipeline", "dispatch-budget", "grants", "agent-bg.json");
  if (grants > 0 && !existsSync(grantFile)) {
    let record = null;
    for (let i = 0; i < grants; i += 1) {
      const appended = appendGrant({ record, agentId: "agent-bg", extra: 20, reason: "unit grant", grantedAt: "2026-10-28T10:00:00Z" });
      assert.equal(appended.ok, true, JSON.stringify(appended)); record = appended.record;
    }
    mkdirSync(join(commonDir, "agent-pipeline", "dispatch-budget", "grants"), { recursive: true });
    writeFileSync(grantFile, JSON.stringify(record));
  }
  const run = spawnSync(process.execPath, [hookScript, "--runner", runner], { input: JSON.stringify(stopInput(binding, undefined, over)),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}
// C23 (AC-108): the PreToolUse hook entry for the child's own SubagentHandback call. The input mirrors a subagent PreToolUse payload: the
// PARENT session id and transcript path, plus the child's agent_id and agent_type (the shape guard-dispatch-budget measured).
const handbackPre = ({ root, binding, stopInput }, message, over = {}) => ({ hook_event_name: "PreToolUse", session_id: "session-claude",
  transcript_path: stopInput(binding, "x").transcript_path, cwd: root, agent_id: "agent-bg", agent_type: binding.role,
  tool_name: "SubagentHandback", tool_use_id: "toolu-handback-1", tool_input: { message }, ...over });
function spawnHandbackHook(root, input, { raw = null, env = {} } = {}) {
  const run = spawnSync(process.execPath, [hookScript, "--runner", "claude"], { input: raw ?? JSON.stringify(input),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...env }, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}
// C73 G1: a Codex worker's SubagentStop as the hook receives it (the worker bound at SubagentStart as session-codex / agent-1; the hand-back is its last message, no transcript).
const codexStop = (text, over = {}) => ({ hook_event_name: "SubagentStop", session_id: "session-codex", agent_id: "agent-1", agent_type: "worker", model: "gpt-6-luna", last_assistant_message: text, ...over });
const cutReturn = (binding, over = {}) => { const full = finalText(binding, over); return full.slice(0, full.indexOf(",\"changedPaths\"")); };
const handbackWriteMeta = (ctx, agentType = "goldfish-implementor") => ctx.writeMeta("agent-bg", { spawnDepth: 1, agentType, toolUseId: "tool-claude" });
const refusalFiles = (commonDir) => diagEntries(commonDir).filter((name) => name.startsWith("handback-refusals-"));
const diagRecord = (dispatchId, toolUseId) => `${JSON.stringify({ schema: "pipeline.native-goldfish-host-stop-failure.v1", dispatchId, toolUseId,
  status: "not-finalized", code: "NGHR-FINAL-JSON", commit: null, observedAt: "2026-10-27T00:00:00.000Z" })}\n`;
// C67 TO2: a background child that stops, is continued by the coordinator's message and stops again. The coordinator message and the next handback are APPENDED to the
// child's own transcript (as the live run's transcript shows), each stop runs the finalizer and records its outcome exactly as the hook's last step does, and the
// waiter reads that record with the `nextAfter` the stop before it printed.
const TO2_EPOCH = "1970-01-01T00:00:00.000Z";
const TO2_COORDINATOR = { type: "user", isMeta: true, message: { role: "user", content: "The coordinator sent a message while you were working: continue.\n\nAddress this before completing your current task." } };
function to2Child({ root, commonDir, binding, writeMeta, stopInput, dependencies }) {
  writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
  const transcript = join(stopInput(binding, "x").transcript_path.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl");
  const append = (record) => appendFileSync(transcript, `${JSON.stringify(record)}\n`);
  let stops = 0;
  return {
    stop(outcome, report) {
      if (stops++ > 0) append(TO2_COORDINATOR);
      append({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding, { outcome, report }) } }] } });
      const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, dependencies);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      if (typeof result.stopDispatchId === "string") writeNativeGoldfishStopOutcome({ commonDir, dispatchId: result.stopDispatchId, result, message: nativeGoldfishHookMessage(result) });
      return result;
    },
    wait(after) { let t = 0; return waitForHostCommit({ root, dispatch: binding.dispatchId, after, timeoutSeconds: 3 }, { commonDir, now: () => t, pause: (ms) => { t += ms; }, wallNow: () => 0 }); },
  };
}
function fixture(run, runner = "claude", adapterVersion = 1, agentName = "goldfish-implementor", options = {}) {
  const root=fixtureRoot("native-goldfish-host-finalizer-"); const commonDir=join(root,".git");
  const stopDir=fixtureRoot("native-goldfish-stop-hook-"); const background=options.background===true;
  const writeMeta=(agentId,meta)=>{mkdirSync(join(stopDir,"session","subagents"),{recursive:true});writeFileSync(join(stopDir,"session","subagents",`agent-${agentId}.meta.json`),JSON.stringify(meta));};
  const stopInput=(binding,text,over={})=>({hook_event_name:"SubagentStop",session_id:"session-claude",transcript_path:join(stopDir,"session.jsonl"),cwd:root,agent_id:"agent-bg",agent_type:binding.role,last_assistant_message:text,...over});
  const git=(...args)=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
  const facts={commits:0,publishedRecord:null,lastCommit:null};
  try {
    git("init","-q");git("config","user.name","Fixture");git("config","user.email","fixture@example.invalid");git("config","commit.gpgsign","false");
    mkdirSync(join(root,"src"));mkdirSync(join(root,"evidence"));
    writeFileSync(join(root,"src/change.mjs"),"export const value='before';\n");
    writeFileSync(join(root,".gitignore"),options.gitignore??"evidence/\n.claude/\n");git("add",".");git("commit","-qm","fixture baseline");
    writeFileSync(join(root,"pipeline.user.yaml"),readFileSync(join(nativeContractFixtureRepositoryRoot(),"pipeline.user.yaml")));
    git("add","pipeline.user.yaml");git("commit","-qm","committed V3 configured route");
    const runtime=sourceRuntime(root);
    return runtime.run(()=> {
      const binding={schema:adapterVersion===2?"pipeline.native-goldfish-host-briefing.v2":"pipeline.native-goldfish-host-briefing.v1",dispatchId:`NGHF-${runner.toUpperCase()}-1`,
        candidateCommit:git("rev-parse","HEAD"),candidateTree:git("rev-parse","HEAD^{tree}"),runner,role:`pipeline-core:${agentName}`,
        ...(adapterVersion===2?{nativeAgentType:"worker"}:{agentType:agentName}),model:options.model??(runner==="claude"?"sonnet":"gpt-6-luna"),effort:options.effort??(runner==="claude"?(agentName==="goldfish-deep"?"high":"medium"):"high"),rulesetSha,allowedPaths:["src/change.mjs"],criticDecision};
      const prompt=`Goldfish task\n<!-- pipeline-native-goldfish-host-commit:v${adapterVersion}\n${JSON.stringify(binding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}`;
      const input=runner==="claude"?{cwd:root,session_id:"session-claude",hook_event_name:"PreToolUse",tool_name:"Agent",tool_use_id:"tool-claude",tool_input:{subagent_type:binding.role,prompt,run_in_background:background}}
        :{cwd:root,session_id:"session-codex",hook_event_name:"PreToolUse",tool_name:"spawn_agent",tool_use_id:"tool-codex",tool_input:{agent_type:binding.nativeAgentType??binding.agentType,message:prompt}};
      const prepared=prepareNativeGoldfishHostState({root,runner,input,...(background?{subagentStopCompletionRegistered:true}:{})});assert.equal(prepared.ok,true,JSON.stringify(prepared));
      // C71 B2: a second, live registered dispatch of the same session (prepared like the first, before this fixture's own change is written), as a parallel sibling Goldfish.
      if(options.sibling){const sibling={...binding,dispatchId:options.sibling,allowedPaths:["src/sibling.mjs"]};
        const siblingPrepared=prepareNativeGoldfishHostState({root,runner,input:{...input,tool_use_id:"tool-claude-sibling",tool_input:{...input.tool_input,prompt:`Goldfish task\n<!-- pipeline-native-goldfish-host-commit:v${adapterVersion}\n${JSON.stringify(sibling)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}`}}});assert.equal(siblingPrepared.ok,true,JSON.stringify(siblingPrepared));}
      if(runner==="codex") {const started=finalizeNativeGoldfishHostReturn({runner,root,input:{...input,hook_event_name:"SubagentStart",agent_id:"agent-1",agent_type:binding.nativeAgentType??binding.agentType,model:binding.model}});assert.equal(started.status,"agent-bound",started.code);}
      writeFileSync(join(root,"src/change.mjs"),"export const value='after';\n");
      const dependencies={commit:request=>{facts.commits++;const actual=commitAdmittedNativeGoldfishReturn(request);facts.lastCommit=actual.commit;return actual;},writeRecord:request=>{facts.publishedRecord=request.record;return writeHostObservedNativeGoldfishDispatchRecord(request);}};
      return run({root,commonDir,binding,input,dependencies,facts,prepared,git,writeMeta,stopInput});
    });
  } finally {rmSync(root,{recursive:true,force:true});rmSync(stopDir,{recursive:true,force:true});}
}

// Smallest item-governed host commit: the approved-course fixture plus a Codex binding carrying itemDelivery (as NGHF07 in the regression suite).
function itemFixture(check, options = {}) {
  const root = fixtureRoot("native-item-checks-");
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  try {
    const controller = createGovernanceScopeController({ hostStateRoot: join(root, "fixture-host") });
    const plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "controlled METHOD explicit selection" }); controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
    const pipelineUserSource = readFileSync(join(nativeContractFixtureRepositoryRoot(), "pipeline.user.yaml"), "utf8").replace("gates:\n", "gates:\n  human_approval: chat\n");
    const original = prepareApprovedItemCourseFixture({ root, pipelineUserSource });
    git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid"); git("config", "commit.gpgsign", "false");
    const repository = inspectSignedDescriptorCustodyRepository(root), runtime = createControlledMethodRuntimeFixture({ repository, fixtureRoot: join(repository.commonDir, "agent-pipeline/controlled-method-fixtures/checks-owner"), sessionId: "checks-owner" });
    assert.equal(initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository })).status, "initialized");
    return runtime.run(() => {
      const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: "CODEX-AC-1", itemId: "AC-1", criterionLocator: original.criterionLocator, checks: [{ id: "original-criterion", path: "src/change.test.mjs", dependencies: ["src/change.mjs", "src/change.test.mjs"] }] };
      const binding = { schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: "CODEX-AC-1", candidateCommit: original.candidate.commit, candidateTree: original.candidate.tree, runner: "codex", role: "pipeline-core:goldfish-implementor", nativeAgentType: "worker", model: "gpt-6-luna", effort: "high", rulesetSha, allowedPaths: ["src/change.mjs"], criticDecision, itemDelivery };
      const prompt = `Goldfish task\n<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(binding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\nSlice: CODEX-AC-1\nWrite scope: src/change.mjs\n`;
      const pre = { cwd: root, session_id: "codex-item-session", hook_event_name: "PreToolUse", tool_name: "spawn_agent", tool_use_id: "codex-item-tool", tool_input: { agent_type: "worker", message: prompt } };
      const prepared = prepareNativeGoldfishHostState({ root, runner: "codex", input: pre }); assert.equal(prepared.ok, true, JSON.stringify(prepared));
      assert.equal(finalizeNativeGoldfishHostReturn({ root, runner: "codex", input: { ...pre, hook_event_name: "SubagentStart", agent_id: "codex-item-worker", agent_type: "worker", model: binding.model } }).status, "agent-bound");
      writeFileSync(join(root, "src/change.mjs"), "// actual approved Codex item change\nexport const value='expected';\n");
      // Planted only after commit admission (an untracked file earlier would fail the path check): right after the record is published.
      const dependencies = { ...(options.preExisting ? { writeRecord: (request) => { const written = writeHostObservedNativeGoldfishDispatchRecord(request);
        writeFileSync(join(root, "evidence/dispatch-checks-CODEX-AC-1.json"), "{\"pre\":\"existing\"}\n"); return written; } } : {}), ...(options.dependencies ? options.dependencies({ root, git }) : {}) };
      options.setup?.({ root, git });
      const text = JSON.stringify({ schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: binding.dispatchId, candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "Authored original criterion; candidate-bound check recorded.", changedPaths: ["src/change.mjs"] });
      const finalized = finalizeNativeGoldfishHostReturn({ root, runner: "codex", input: { hook_event_name: "SubagentStop", session_id: pre.session_id, agent_id: "codex-item-worker", agent_type: "worker", model: binding.model, last_assistant_message: text } }, dependencies);
      return check({ root, finalized, git });
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

// C18-19 (AC-239): the testFirst block of a return is self-attested; the host only checks that each evidence file exists
// (regular, non-empty, inside the repository) and shows a flag. The flag never refuses or delays the commit.
const testFirstCase = (id, name, { testFirst, plant, expected, note = null }) => ({ id, name, run: () => fixture(({ root, binding, dependencies, facts }) => {
  if (plant !== null) writeFileSync(join(root, "evidence/red-run.txt"), plant);
  const text = finalText(binding, testFirst === undefined ? {} : { testFirst });
  const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude",
    tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
    tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text }] } };
  const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
  assert.equal(result.status, "authored-commit-recorded", result.code);
  assert.equal(facts.commits, 1);
  assert.equal(result.testFirstEvidence, expected);
  assert.equal(facts.publishedRecord.log.length, 2);
  assert.match(facts.publishedRecord.log[1].note, new RegExp(`testFirstEvidence: ${expected}`, "u"));
  if (expected !== "absent") assert.match(facts.publishedRecord.log[1].note, /self-attested/u);
  if (note !== null) assert.match(facts.publishedRecord.log[1].note, note);
}) });
// C68 D5 (A9): the secret scan runs over the slice's changed paths at the hand-back, so a gitleaks hit is named (rule, path, line) there instead of at the close gate
// (ONESHOT-VERIFY-RED, a ninth slice and a Critic round). A record, never a gate: the commit lands in every case.
const gitleaksCase = (id, name, { scan = undefined, prepare = () => ({ env: {}, cleanup() {} }), expect }) => ({ id, name, run: () => fixture(({ root, binding, dependencies, facts }) => {
  const { env, cleanup } = prepare();
  const text = finalText(binding, {});
  const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude",
    tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
    tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text }] } };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  let result;
  try { result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, scan === undefined ? dependencies : { ...dependencies, gitleaksScan: scan }); }
  finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } cleanup(); }
  assert.equal(result.status, "authored-commit-recorded", result.code);
  assert.equal(facts.commits, 1, "the commit landed whatever the scan said");
  expect({ result, note: facts.publishedRecord.log[1].note, root });
}) });
function fakeGitleaksBinary() {
  const directory = mkdtempSync(join(tmpdir(), "nghf-gitleaks-"));
  const file = join(directory, "gitleaks");
  writeFileSync(file, `#!/usr/bin/env node
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
const args = process.argv.slice(2), source = args[args.indexOf("--source") + 1], report = args[args.indexOf("--report-path") + 1];
const files = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));
writeFileSync(report, JSON.stringify(files(source).filter((path) => !path.endsWith(".gitleaksignore")).map((path) => ({ RuleID: "generic-api-key", File: relative(source, path), StartLine: 2, StartColumn: 1, EndColumn: 9, Description: "fixture", Match: "m", Secret: "s", Fingerprint: relative(source, path) + ":generic-api-key:2" }))));
`, { mode: 0o755 });
  return { directory, file };
}
const GITLEAKS_CASES = [
  gitleaksCase("NGHF-GL1", "C68 D5 A9: a gitleaks hit in a changed path is reported with rule, path and line at the hand-back, in the result and the record, and the commit still lands", {
    scan: () => ({ status: "FINDINGS", findings: [{ rule: "generic-api-key", path: "src/change.mjs", line: 2 }] }),
    expect: ({ result, note }) => {
      assert.equal(result.gitleaks.status, "FINDINGS");
      assert.deepEqual(result.gitleaks.findings, [{ rule: "generic-api-key", path: "src/change.mjs", line: 2 }]);
      assert.match(note, /gitleaks: 1 finding\(s\) in the slice's changed paths: generic-api-key at src\/change\.mjs:2/u);
    } }),
  gitleaksCase("NGHF-GL2", "C68 D5 A9: a scan that throws or finds nothing never fails the hand-back and adds no finding text", {
    scan: () => { throw new Error("scanner blew up"); },
    expect: ({ result, note }) => { assert.equal(result.gitleaks.status, "ERROR"); assert.doesNotMatch(note, /finding\(s\)/u); } }),
  gitleaksCase("NGHF-GL3", "C68 D5 A9: the default scan copies ONLY the changed paths into a private directory and runs the gitleaks adapter on it", (() => {
    let fake;
    return { prepare: () => { fake = fakeGitleaksBinary(); return { env: { PIPELINE_GITLEAKS_PATH: fake.file }, cleanup: () => rmSync(fake.directory, { recursive: true, force: true }) }; },
      expect: ({ result }) => {
        assert.equal(result.gitleaks.status, "FINDINGS", JSON.stringify(result.gitleaks));
        assert.deepEqual(result.gitleaks.findings.map((finding) => finding.path), ["src/change.mjs"], "nothing but the changed path was scanned");
        assert.equal(result.gitleaks.findings[0].rule, "generic-api-key");
        assert.equal(result.gitleaks.findings[0].line, 2);
      } };
  })()),
];
const TF_BLOCK = { red: [{ command: "node --test src/change.test.mjs", exitCode: 1, evidencePath: "evidence/red-run.txt" }], greenCommand: "node --test src/change.test.mjs" };
// C66 TM: a registry lock held by this very process (judged live), released by a second process after `ms`; the finalizer blocks synchronously, as a hook does.
const tmLockPath = (root) => join(root, ".git/agent-pipeline/session-authority/registry.lock");
function tmWriteLiveLock(root) {
  const own = observeLinuxProcess(process.pid);
  writeFileSync(tmLockPath(root), JSON.stringify({ schema: "pipeline.session-authority-lock.v2", repositorySha256: "a".repeat(64), nonce: "d".repeat(64),
    owner: { pid: process.pid, hostSha256: createHash("sha256").update(hostname()).digest("hex"), process: { start: own.start, bootSha256: own.bootSha256 }, acquiredAt: new Date().toISOString() } }), { mode: 0o600, flag: "wx" });
}
function tmReleaseLater(path, ms) {
  spawn(process.execPath, ["-e", `setTimeout(()=>{try{require('node:fs').unlinkSync(process.argv[1])}catch{}},${ms})`, path], { stdio: "ignore", detached: true }).unref();
}

const cases = [
  ...GITLEAKS_CASES,
  testFirstCase("NGHF-TF1", "AC-239: testFirst with an existing non-empty evidence file is recorded as attested", { testFirst: TF_BLOCK, plant: "FAIL 1 case\n", expected: "attested" }),
  testFirstCase("NGHF-TF2", "AC-239: testFirst naming a missing evidence file is unverifiable and the commit still lands", { testFirst: TF_BLOCK, plant: null, expected: "unverifiable" }),
  testFirstCase("NGHF-TF3", "AC-239: testFirst naming an empty evidence file is unverifiable and the commit still lands", { testFirst: TF_BLOCK, plant: "", expected: "unverifiable" }),
  testFirstCase("NGHF-TF4", "AC-239: a return without testFirst is recorded as absent", { testFirst: undefined, plant: null, expected: "absent" }),
  // C68 D5 (A21/X15): the record also says WHY the RED run failed. A RED that failed in the test harness (`require` in an ES module, a syntax error, a module that cannot
  // be found) proves no missing behaviour and is recorded as red-harness-error, not as test-first evidence. It stays a record: the commit lands in every case.
  testFirstCase("NGHF-TF5", "C68 D5 A21: a RED run that failed on `require` in an ES module is red-harness-error and the commit still lands", { testFirst: TF_BLOCK,
    plant: "node:internal/modules/esm\nReferenceError: require is not defined in ES module scope, you can use import instead\n    at file:///x/src/change.test.mjs:1:1\n", expected: "red-harness-error", note: /not a missing-behaviour assertion/u }),
  testFirstCase("NGHF-TF6", "C68 D5 A21: a RED run that failed on a syntax error or a missing module is red-harness-error", { testFirst: TF_BLOCK, plant: "SyntaxError: Unexpected token '}'\n", expected: "red-harness-error" }),
  testFirstCase("NGHF-TF7", "C68 D5 A21: a RED run that failed on an assertion about behaviour stays attested and names the cause", { testFirst: TF_BLOCK,
    plant: "not ok 1 - a case\n  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n  actual: undefined\n  expected: 'x'\n", expected: "attested", note: /RED cause: behaviour-assertion/u }),
  testFirstCase("NGHF-TF8", "C68 D5 A21: output with both a harness line and a behaviour assertion is attested (a behaviour assertion was seen)", { testFirst: TF_BLOCK,
    plant: "Error: Cannot find module 'x'\nAssertionError [ERR_ASSERTION]: expected 1\n", expected: "attested", note: /RED cause: behaviour-assertion/u }),
  testFirstCase("NGHF-TF9", "C72b D1 C32: a testFirst block with `greenCommands` (several green checks) is recorded exactly like the one-string form", { testFirst: { red: TF_BLOCK.red, greenCommands: ["node --test src/a.test.mjs", "node --test src/b.test.mjs"] },
    plant: "FAIL 1 case\n", expected: "attested" }),
  { id: "NGHF01", name: "Claude valid PostToolUse return commits and publishes a host-observed v4 record last", run: () => fixture(({ root, binding, dependencies, facts }) => {
    const text = JSON.stringify({ schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: binding.dispatchId,
      candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "Implemented and verified; independent review pending.",
      changedPaths: ["src/change.mjs"] });
    const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude",
      tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model],
        content: [{ type: "text", text }] } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.equal(result.commit, facts.lastCommit);
    assert.equal(facts.publishedRecord.runner, "claude");
    assert.equal(facts.publishedRecord.candidateCommit, facts.lastCommit);
    assert.equal(facts.publishedRecord.criticRequired.appliedRow, "T1");
    assert.equal(facts.commits, 1);
    assert.match(nativeGoldfishHookMessage(result), /host commit verified/u);
  }) },
  { id: "NGHF01-DEEP", name: "Claude valid PostToolUse return for a goldfish-deep binding commits and publishes a host-observed v4 record", run: () => fixture(({ root, binding, dependencies, facts }) => {
    const text = JSON.stringify({ schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: binding.dispatchId,
      candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "Implemented and verified; independent review pending.",
      changedPaths: ["src/change.mjs"] });
    const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude",
      tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model],
        content: [{ type: "text", text }] } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    assert.equal(binding.role, "pipeline-core:goldfish-deep");
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.equal(result.commit, facts.lastCommit);
    assert.equal(facts.publishedRecord.agentType, "goldfish-deep");
    assert.equal(facts.commits, 1);
  }, "claude", 1, "goldfish-deep") },
  // C23: a route the project's configuration names is admitted at the briefing and the guard, so the host commit at the END of the work may not refuse it either.
  ...[
    { id: "NGHF01-DEEP-C23A", name: "a configured Claude effort differing from the agent definition reaches the host commit", options: { effort: "medium" }, resolved: "sonnet" },
    { id: "NGHF01-DEEP-C23B", name: "a configured Claude model of another family than the agent definition reaches the host commit, and the record names what really ran", options: { model: "opus" }, resolved: "claude-opus-5-5", note: /claude-opus-5-5/u },
  ].map(({ id, name, options, resolved, note }) => ({ id, name, run: () => fixture(({ root, binding, dependencies, facts }) => {
    const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: resolved, modelsUsed: [resolved], content: [{ type: "text", text: finalText(binding) }] } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", `${result.code} ${JSON.stringify(result).slice(0, 300)}`);
    assert.equal(facts.commits, 1);
    assert.equal(facts.publishedRecord.model, binding.model);
    assert.equal(facts.publishedRecord.effort, binding.effort);
    if (note) assert.match(facts.publishedRecord.log.find((entry) => entry.phase === "host-return-observed").note, note);
  }, "claude", 1, "goldfish-deep", options) })),
  { id: "NGHF01-DEEP-C23C", name: "a model that neither the agent definition nor any configured route names still gets no host commit", run: () => fixture(({ root, binding, dependencies, facts }) => {
    const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding) }] } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    assert.notEqual(result.status, "authored-commit-recorded");
    assert.equal(facts.commits, 0);
  }, "claude", 1, "goldfish-deep", { model: "no-route-names-this" }) },
  { id: "NGHF01-P3", name: "Claude PostToolUse without pending state names the exact reason and the orchestrator route, not the bare code", run: () => fixture(({ root, binding, dependencies, facts }) => {
    const marked = `x\n<!-- pipeline-native-goldfish-host-commit:v1\n${JSON.stringify(binding)}\n-->`;
    const launch = (tool_response, run_in_background) => ({ hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude",
      tool_use_id: "tool-never-prepared", tool_input: { subagent_type: binding.role, prompt: marked, run_in_background }, tool_response });
    const background = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: launch({ status: "async_launched", agentId: "agent-bg" }, true) }, dependencies);
    assert.equal(background.code, "NGHF-PENDING-UNAVAILABLE");
    assert.equal(background.reason, "async-launch");
    const backgroundMessage = nativeGoldfishHookMessage(background);
    assert.match(backgroundMessage, /\(NGHF-PENDING-UNAVAILABLE\)/u);
    assert.match(backgroundMessage, /background/u);
    assert.match(backgroundMessage, /goldfish-host-commit-recover\.mjs plan/u);
    assert.match(backgroundMessage, /one ordinary commit with the dispatch trailer/u);
    assert.match(backgroundMessage, /dispatch-record-write\.mjs/u);
    const unprepared = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: launch({ status: "completed" }, false) }, dependencies);
    assert.equal(unprepared.code, "NGHF-PENDING-UNAVAILABLE");
    assert.equal(unprepared.reason, "no-pending");
    assert.match(nativeGoldfishHookMessage(unprepared), /no pending host-commit state was prepared/u);
    assert.match(nativeGoldfishHookMessage(unprepared), /dispatch-record-write\.mjs/u);
    assert.equal(facts.commits, 0);
  }) },
  { id: "NGHF02", name: "Codex result model drift is rejected before the host commit call", run: () => fixture(({ root, binding, dependencies, facts }) => {
    const stop = { hook_event_name: "SubagentStop", session_id: "session-codex", agent_id: "agent-1",
      agent_type: binding.nativeAgentType ?? binding.agentType, model: "unresolved-model", last_assistant_message: "{}" };
    const result = finalizeNativeGoldfishHostReturn({ runner: "codex", root, input: stop }, dependencies);
    assert.equal(result.status, "not-finalized");
    assert.equal(result.code, "NGHR-CODEX-CORRELATION");
    assert.equal(facts.commits, 0);
  }, "codex") },
  { id: "NGHF03", name: "Codex v2 commits the functional role and writes a versioned private worker observation", run: () => fixture(({ root, commonDir, binding, dependencies, facts }) => {
    const text = JSON.stringify({ schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: binding.dispatchId,
      candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "Implemented and verified; independent review pending.",
      changedPaths: ["src/change.mjs"] });
    const result = finalizeNativeGoldfishHostReturn({ runner: "codex", root, input: { hook_event_name: "SubagentStop",
      session_id: "session-codex", agent_id: "agent-1", agent_type: "worker", model: binding.model,
      last_assistant_message: text } }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.equal(facts.publishedRecord.agentType, "goldfish-implementor");
    const observationDir = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
    const receipts = readdirSync(observationDir).filter((name) => name.startsWith("observation-codex-"));
    assert.equal(receipts.length, 1);
    const receipt = JSON.parse(readFileSync(join(observationDir, receipts[0]), "utf8"));
    assert.equal(receipt.schema, "pipeline.native-goldfish-host-observation.v2");
    assert.equal(receipt.nativeAgentType, "worker");
    assert.equal(receipt.hostMarker, "Native-Host-Observed: v2 (codex)");
    assert.match(receipt.assurance, /native-worker/u);
  }, "codex", 2) },


  { id: "NGHF04", name: "Codex original Source route rejects spoof, foreign candidate/ref, changed committed authority and active-family downgrade", run: () => fixture(({root,commonDir,prepared,git})=>{
    const read=()=>inspectSourceOwnedNativeConfiguredRoute({root,pendingSha256:prepared.sha256});
    const original=read();assert.equal(original.model,"gpt-6-luna");assert.equal(original.effort,"high");
    assert.throws(()=>inspectSourceOwnedNativeConfiguredRoute({root,pendingSha256:prepared.sha256,configuredRoute:{model:"forged"}}),error=>error.reason==="native-configured-input");
    assert.throws(()=>inspectSourceOwnedNativeConfiguredRoute({root,pendingSha256:"f".repeat(64)}));
    const sourcePath=join(root,"pipeline.user.yaml"),bytes=readFileSync(sourcePath);writeFileSync(sourcePath,Buffer.concat([bytes,Buffer.from("\n")]));
    assert.throws(read,error=>error.reason==="native-configured-source-drift");writeFileSync(sourcePath,bytes);
    const ref=git("symbolic-ref","HEAD");git("branch","alias-reference",original.candidateCommit);git("symbolic-ref","HEAD","refs/heads/alias-reference");
    assert.throws(read,error=>error.reason==="native-configured-route-stale");git("symbolic-ref","HEAD",ref);
    writeFileSync(sourcePath,Buffer.concat([bytes,Buffer.from("\n")]));git("add","pipeline.user.yaml");git("commit","-qm","unauthorized source route advance");
    assert.throws(read,error=>error.reason==="native-configured-source-drift");git("reset","--hard",original.candidateCommit);
    const familyDir=join(commonDir,"agent-pipeline/model-family-host");mkdirSync(familyDir,{mode:0o700});
    writeFileSync(join(familyDir,"activation.json"),JSON.stringify({schema:"pipeline.model-family-host-activation.v1",activationId:"a".repeat(64),authoritySha256:"b".repeat(64),createdAt:new Date().toISOString()}),{mode:0o600});
    // Corrupt/missing active state cannot downgrade to static inactive routing.
    assert.throws(read,error=>error.reason==="native-configured-family-uncertain");
    // Same closed on-disk active-state fixture as the existing RuntimeHost examiner.
    // This attests the ACTIVE reader branch, never a real provider adapter or PO adoption.
    mkdirSync(join(familyDir,"receipts"),{mode:0o700});
    const state={schema:"pipeline.model-family-host-state.v1",generation:0,activation:"family-active",authoritySha256:"b".repeat(64),pinStates:[],watermarks:[],invocationIndex:[]};
    const stateSha256=nativeManagedDigest(state),stateFile=`generation-0-${stateSha256}.json`;
    writeFileSync(join(familyDir,stateFile),JSON.stringify(state),{mode:0o600});writeFileSync(join(familyDir,"current.json"),JSON.stringify({schema:"pipeline.model-family-host-state-pointer.v1",generation:0,stateFile,stateSha256}),{mode:0o600});
    const activation=createModelFamilyRuntimeHost({cwd:root,resolveCommonDir:()=>commonDir}).observeActivation();assert.equal(activation.status,"active",JSON.stringify(activation));
    assert.throws(read,error=>error.reason==="native-configured-family-port-required");
    rmSync(familyDir,{recursive:true});assert.deepEqual(read(),original);
  },"codex",2) },

  // NGHF05-NGHF10 -- ALF-G2C2B-SUBAGENT-STOP-FINALIZE: an explicit background Claude launch whose pending state carries
  // completionRoute "subagent-stop" is completed ONLY by the Claude SubagentStop hook, never by a PostToolUse.
  { id: "NGHF05", name: "Claude background launch on the SubagentStop route is a non-consuming no-op, and no PostToolUse ever commits that state", run: () => fixture(({ root, commonDir, binding, dependencies, facts, git }) => {
    const names = privateEntries(commonDir, "pending-claude-");
    assert.equal(names.length, 1);
    assert.equal(JSON.parse(readFileSync(join(privateDir(commonDir), names[0]), "utf8")).completionRoute, "subagent-stop");
    const post = (tool_response) => ({ hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude",
      tool_input: { subagent_type: binding.role, prompt: "marked", run_in_background: true }, tool_response });
    const finalize = (input) => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    const before = snapshot(commonDir);
    const launched = finalize(post({ status: "async_launched", agentId: "agent-bg" }));
    assert.equal(launched.status, "awaiting-subagent-stop", launched.code);
    assert.equal(launched.commit, null);
    assert.equal(launched.record, null);
    assert.match(nativeGoldfishHookMessage(launched), /SubagentStop/u);
    assert.match(nativeGoldfishHookMessage(launched), /No commit or authorship record is claimed/u);
    assert.equal(snapshot(commonDir), before);
    const completed = finalize(post({ status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model],
      content: [{ type: "text", text: finalText(binding) }] }));
    assert.equal(completed.status, "not-applicable", completed.code);
    assert.equal(nativeGoldfishHookMessage(completed), null);
    assert.equal(snapshot(commonDir), before);
    assert.equal(facts.commits, 0);
    assert.equal(git("rev-parse", "HEAD"), binding.candidateCommit);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF06", name: "Claude SubagentStop with a valid final commits exactly once and records the subagent-stop assurance", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    // The stopping agent_type carries the plugin prefix and the meta file does not: both spellings normalize to one role.
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.equal(facts.commits, 1);
    assert.equal(result.commit, facts.lastCommit);
    assert.equal(facts.publishedRecord.runner, "claude");
    assert.equal(facts.publishedRecord.model, binding.model);
    assert.equal(facts.publishedRecord.candidateCommit, facts.lastCommit);
    assert.equal(facts.publishedRecord.log.length, 2);
    assert.match(nativeGoldfishHookMessage(result), /host commit verified/u);
    const receipt = readReceipt(commonDir);
    assert.equal(receipt.assurance, STOP_ASSURANCE);
    assert.equal(receipt.agentId, null);
    assert.equal(receipt.schema, "pipeline.native-goldfish-host-observation.v1");
    assert.equal(receipt.hostMarker, "Native-Host-Observed: v1 (claude)");
    assert.equal(receipt.toolUseId, "tool-claude");
    assert.equal(receipt.commit, facts.lastCommit);
    const readback = inspectNativeGoldfishHostObservation({ root, taskId: binding.dispatchId, record: facts.publishedRecord,
      recordBytes: nativeAuthoredRecordBytes(facts.publishedRecord) });
    assert.equal(readback.ok, true, JSON.stringify(readback));
    assert.equal(readback.assurance, STOP_ASSURANCE);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF07", name: "Claude SubagentStop consumes once: a replayed stop and a later PostToolUse never commit twice", run: () => fixture(({ root, commonDir, binding, dependencies, facts, git, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const finalize = (input) => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    const stop = stopInput(binding, finalText(binding));
    const first = finalize(stop);
    assert.equal(first.status, "authored-commit-recorded", first.code);
    const replay = finalize(stop);
    assert.equal(replay.status, "not-applicable", replay.code);
    assert.equal(replay.code, "NGHF-RECEIPT-EXISTS");
    assert.equal(nativeGoldfishHookMessage(replay), null);
    for (const tool_response of [{ status: "async_launched", agentId: "agent-bg" },
      { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding) }] }]) {
      const later = finalize({ hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude",
        tool_input: { subagent_type: binding.role, prompt: "marked", run_in_background: true }, tool_response });
      assert.notEqual(later.status, "authored-commit-recorded", later.code);
    }
    assert.equal(facts.commits, 1);
    assert.equal(git("rev-parse", "HEAD"), first.commit);
    assert.equal(privateEntries(commonDir, "observation-claude-").length, 1);
    assert.equal(readdirSync(join(root, "evidence")).filter((name) => name.startsWith("dispatch-record-")).length, 1);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF08", name: "Claude SubagentStop refuses a final whose candidate, paths, JSON or working tree do not match, and a refusal consumes nothing", run: () => fixture(({ root, commonDir, binding, dependencies, facts, git, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const attempt = (text) => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, text) }, dependencies);
    const before = snapshot(commonDir);
    for (const [label, text, code] of [
      ["foreign candidate", finalText(binding, { candidateCommit: "f".repeat(40) }), "NGHR-FINAL-SHAPE"],
      ["path outside the allowed paths", finalText(binding, { changedPaths: ["src/other.mjs"] }), "NGHR-FINAL-SHAPE"],
      ["foreign dispatch id", finalText(binding, { dispatchId: "NGHF-OTHER" }), "NGHR-FINAL-SHAPE"],
      ["prose instead of the JSON contract", "All done, no JSON here.", "NGHR-FINAL-JSON"],
    ]) {
      const refused = attempt(text);
      assert.equal(refused.status, "not-finalized", `${label}: ${refused.code}`);
      assert.equal(refused.code, code, label);
      assert.equal(refused.commit, null, label);
    }
    assert.equal(facts.commits, 0);
    assert.equal(snapshot(commonDir), before);
    writeFileSync(join(root, "src/extra.mjs"), "export const extra=1;\n");
    const undeclared = attempt(finalText(binding));
    assert.notEqual(undeclared.status, "authored-commit-recorded", undeclared.code);
    assert.equal(facts.commits, 0);
    assert.equal(git("rev-parse", "HEAD"), binding.candidateCommit);
    rmSync(join(root, "src/extra.mjs"));
    const accepted = attempt(finalText(binding));
    assert.equal(accepted.status, "authored-commit-recorded", accepted.code);
    assert.equal(facts.commits, 1);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF09", name: "Claude SubagentStop for an unmarked, unknown or mismatching child is a silent not-applicable", run: () => fixture(({ root, commonDir, binding, dependencies, facts, git, writeMeta, stopInput }) => {
    const meta = { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" };
    writeMeta("agent-ok", meta);
    writeMeta("agent-type-drift", { ...meta, agentType: "goldfish-deep" });
    writeMeta("agent-other-tool", { ...meta, toolUseId: "tool-never-prepared" });
    writeMeta("agent-top-level", { ...meta, spawnDepth: 0 });
    writeMeta("agent-general", { ...meta, agentType: "general-purpose" });
    const finalize = (input) => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    const text = finalText(binding);
    const before = snapshot(commonDir);
    for (const [label, over] of [
      ["meta agentType differs from the stopping agent", { agent_id: "agent-type-drift" }],
      ["no meta file for the stopping agent", { agent_id: "agent-missing" }],
      ["meta toolUseId names no pending dispatch", { agent_id: "agent-other-tool" }],
      ["meta spawnDepth below one", { agent_id: "agent-top-level" }],
      ["stopping agent is not a Goldfish role", { agent_id: "agent-general", agent_type: "general-purpose" }],
      ["agent_id escapes the meta directory", { agent_id: "../agent-ok" }],
      ["session differs from the pending dispatch", { agent_id: "agent-ok", session_id: "session-other" }],
      ["transcript path is not an absolute .jsonl", { agent_id: "agent-ok", transcript_path: "relative/session.jsonl" }],
    ]) {
      const result = finalize(stopInput(binding, text, over));
      assert.equal(result.status, "not-applicable", `${label}: ${result.code}`);
      assert.equal(nativeGoldfishHookMessage(result), null, label);
    }
    assert.equal(facts.commits, 0);
    assert.equal(git("rev-parse", "HEAD"), binding.candidateCommit);
    assert.equal(snapshot(commonDir), before);
    // The same fixtures with the one child that matches do complete the dispatch.
    const ok = finalize(stopInput(binding, text, { agent_id: "agent-ok" }));
    assert.equal(ok.status, "authored-commit-recorded", ok.code);
    assert.equal(facts.commits, 1);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF10", name: "A foreground pending state is never completed at SubagentStop, and its PostToolUse receipt keeps the original assurance", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const finalize = (input) => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    const stopped = finalize(stopInput(binding, finalText(binding)));
    assert.equal(stopped.status, "not-applicable", stopped.code);
    assert.equal(nativeGoldfishHookMessage(stopped), null);
    assert.equal(facts.commits, 0);
    const completed = finalize({ hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude",
      tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding) }] } });
    assert.equal(completed.status, "authored-commit-recorded", completed.code);
    assert.equal(facts.commits, 1);
    const receipt = readReceipt(commonDir);
    assert.equal(receipt.assurance, POST_ASSURANCE);
    assert.equal(receipt.agentId, null);
  }) },
  { id: "NGHF11", name: "An item-governed host commit publishes an immutable checks file next to the record, bound to the record and the check verdict", run: () => itemFixture(({ root, finalized }) => {
    assert.equal(finalized.status, "authored-commit-recorded", JSON.stringify(finalized));
    assert.equal(finalized.delivery.checkStatus.verdict, "passed");
    const target = "evidence/dispatch-checks-CODEX-AC-1.json";
    assert.deepEqual(finalized.checks, { target, sha256: nativeManagedDigest(readFileSync(join(root, target))) });
    const doc = JSON.parse(readFileSync(join(root, target), "utf8"));
    assert.deepEqual(Object.keys(doc).sort(), ["checkStatus", "commit", "dispatchId", "pendingSha256", "recordSha256", "recordTarget", "schema"]);
    assert.equal(doc.schema, "pipeline.native-goldfish-dispatch-checks.v1");
    assert.equal(doc.dispatchId, "CODEX-AC-1");
    assert.equal(doc.commit, finalized.commit);
    assert.equal(doc.recordTarget, finalized.record.target);
    assert.equal(doc.recordSha256, finalized.record.sha256);
    assert.equal(doc.recordSha256, nativeManagedDigest(readFileSync(join(root, finalized.record.target))));
    assert.equal(doc.pendingSha256, finalized.delivery.pendingSha256);
    assert.deepEqual(doc.checkStatus, finalized.delivery.checkStatus);
  }) },
  { id: "NGHF12", name: "An existing checks file is never overwritten; the typed code is returned alongside the commit", run: () => itemFixture(({ root, finalized, git }) => {
    assert.equal(finalized.status, "recovery-required");
    assert.equal(finalized.code, "NGHF-CHECKS-PUBLICATION-EXCEPTION");
    assert.equal(finalized.commit, git("rev-parse", "HEAD"));
    assert.equal(readFileSync(join(root, "evidence/dispatch-checks-CODEX-AC-1.json"), "utf8"), "{\"pre\":\"existing\"}\n");
  }, { preExisting: true }) },
  { id: "NGHF13", name: "A non-item-governed host commit writes no checks file and returns no checks field", run: () => fixture(({ root, binding, dependencies }) => {
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude",
      tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding) }] } } }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.equal("checks" in result, false);
    assert.deepEqual(readdirSync(join(root, "evidence")).filter((name) => name.startsWith("dispatch-checks-")), []);
  }) },
  // NGHF14-NGHF16 -- PF-83: a stop-failure diagnostic is removed once its dispatch has succeeded, matched by the recorded dispatch id.
  { id: "NGHF14", name: "A handback stop failure leaves a diagnostic; a later success without a handback removes every diagnostic of that dispatch, whatever its tool-use id", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const finalize = (input) => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    const transcript = stopInput(binding, "x").transcript_path;
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"),`${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: "All done, no JSON here." } }] } })}\n`);
    const failed = finalize(stopInput(binding, undefined));
    assert.equal(failed.status, "not-finalized", failed.code);
    assert.equal(diagEntries(commonDir).length, 1, `${failed.code} ${JSON.stringify(failed)}`);
    plantDiagnostic(commonDir, `stop-failure-${"1".repeat(32)}.json`, diagRecord(binding.dispatchId, "tool-earlier-launch"));
    assert.equal(diagEntries(commonDir).length, 2);
    const accepted = finalize(stopInput(binding, finalText(binding)));
    assert.equal(accepted.status, "authored-commit-recorded", accepted.code);
    assert.equal(facts.commits, 1);
    assert.deepEqual(diagEntries(commonDir), []);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF15", name: "A dispatch that succeeded through a foreground PostToolUse never leaves a stop-failure diagnostic behind", run: () => fixture(({ root, commonDir, binding, dependencies }) => {
    plantDiagnostic(commonDir, `stop-failure-${"2".repeat(32)}.json`, diagRecord(binding.dispatchId, "tool-earlier-launch"));
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude",
      tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding) }] } } }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.deepEqual(diagEntries(commonDir), []);
  }) },
  { id: "NGHF16", name: "The success of one dispatch never removes a diagnostic of another dispatch, an unreadable file or one without a dispatch id", run: () => fixture(({ root, commonDir, binding, dependencies }) => {
    plantDiagnostic(commonDir, `stop-failure-${"3".repeat(32)}.json`, diagRecord("NGHF-OTHER", "tool-claude"));
    plantDiagnostic(commonDir, `stop-failure-${"4".repeat(32)}.json`, "{ not json");
    plantDiagnostic(commonDir, `stop-failure-${"5".repeat(32)}.json`, `${JSON.stringify({ schema: "pipeline.native-goldfish-host-stop-failure.v1", toolUseId: "tool-claude" })}\n`);
    plantDiagnostic(commonDir, `stop-failure-${"6".repeat(32)}.json`, diagRecord(binding.dispatchId, "tool-earlier-launch"));
    const before = diagEntries(commonDir);
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude",
      tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding) }] } } }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.deepEqual(diagEntries(commonDir), before.filter((name) => !name.includes("6".repeat(32))));
    assert.equal(diagEntries(commonDir).length, 3);
  }) },
  // NGHF17-NGHF19 -- D31: a budget stop hands back a typed checkpoint outcome; it is neither success nor failure.
  { id: "NGHF17", name: "A checkpoint handback writes no stop-failure diagnostic, and a following success of the same dispatch still completes", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const finalize = (input) => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    const transcript = stopInput(binding, "x").transcript_path;
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding, { outcome: "checkpoint", report: "Budget reached; two of three cases written, continuation card follows." }) } }] } })}\n`);
    const interim = finalize(stopInput(binding, undefined));
    assert.equal(interim.status, "checkpoint-recorded", `${interim.code} ${JSON.stringify(interim)}`);
    assert.equal(interim.code, "NGHF-CHECKPOINT-RESERVATION-LIVE");
    assert.equal(interim.commit, null);
    assert.deepEqual(diagEntries(commonDir), []);
    assert.equal(facts.commits, 0);
    const accepted = finalize(stopInput(binding, finalText(binding)));
    assert.equal(accepted.status, "authored-commit-recorded", accepted.code);
    assert.equal(facts.commits, 1);
    assert.deepEqual(diagEntries(commonDir), []);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF17b", name: "C29 K-36/K-45: a stop before any edit (checkpoint, changedPaths []) is recorded as a checkpoint with no stop-failure diagnostic and no commit", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const transcript = stopInput(binding, "x").transcript_path;
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding, { outcome: "checkpoint", report: "Stopped on a briefed stop condition before any edit. CONTINUATION CARD -- done: recon; remaining: all; next step: coordinator decides.", changedPaths: [] }) } }] } })}\n`);
    const stopped = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, dependencies);
    assert.equal(stopped.status, "checkpoint-recorded", `${stopped.code} ${JSON.stringify(stopped)}`);
    assert.equal(stopped.code, "NGHF-CHECKPOINT-RESERVATION-LIVE");
    assert.equal(stopped.commit, null);
    assert.deepEqual(diagEntries(commonDir), [], "no stop-failure diagnostic, so nothing to heal");
    assert.equal(facts.commits, 0);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF18", name: "A checkpoint leaves the reservation live and names both continuation routes; a repeated checkpoint is idempotent", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const finalize = (input) => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    const transcript = stopInput(binding, "x").transcript_path;
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding, { outcome: "checkpoint", report: "Budget reached; notes follow." }) } }] } })}\n`);
    const before = snapshot(commonDir);
    const first = finalize(stopInput(binding, undefined));
    assert.equal(first.status, "checkpoint-recorded", `${first.code} ${JSON.stringify(first)}`);
    assert.equal(first.reservation, "live");
    assert.deepEqual(first.continuation, { resume: "continuation-card-and-sendmessage", abandon: "slice-queue-cancel-class-budget",
      scopeChange: "slice-queue-cancel-started-class-wrong-premise-then-recover-then-successor-new-id", completeExceptOutOfScope: "goldfish-host-commit-recover-without-cancel" });
    assert.equal(snapshot(commonDir), before, "a checkpoint consumes and changes nothing");
    const second = finalize(stopInput(binding, undefined));
    assert.deepEqual(second, first);
    assert.equal(snapshot(commonDir), before);
    assert.equal(facts.commits, 0);
    assert.deepEqual(diagEntries(commonDir), []);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // PF-70 root cause (2026-10-30): the child often writes one more assistant record after its SubagentHandback (a closing text
  // while its own background work drains). The stop must still find the handback, not validate that later text as the contract.
  { id: "NGHF18b", name: "A handback followed by a later text-only assistant record is still found and completes the dispatch", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const transcript = stopInput(binding, "x").transcript_path;
    const records = [
      { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding) } }] } },
      { type: "user", message: { role: "user", content: [{ type: "tool_result", content: "handed back" }] } },
      { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Waiting for my background run to finish." }] } },
    ];
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), records.map((record) => `${JSON.stringify(record)}\n`).join(""));
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, "Waiting for my background run to finish.") }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", `${result.code} ${JSON.stringify(result)}`);
    assert.equal(facts.commits, 1);
    assert.deepEqual(diagEntries(commonDir), []);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF18c", name: "Of two handbacks the later one counts: an earlier checkpoint followed by a success completes the dispatch", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const transcript = stopInput(binding, "x").transcript_path;
    const handback = (outcome) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding, { outcome, report: `${outcome} report.` }) } }] } });
    const records = [handback("checkpoint"), { type: "user", message: { role: "user", content: [{ type: "text", text: "grant" }] } }, handback("succeeded"),
      { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Done." }] } }];
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), records.map((record) => `${JSON.stringify(record)}\n`).join(""));
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", `${result.code} ${JSON.stringify(result)}`);
    assert.equal(facts.commits, 1);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF19", name: "An outcome other than succeeded and checkpoint still writes the stop-failure diagnostic and is not finalized", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const transcript = stopInput(binding, "x").transcript_path;
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding, { outcome: "failed" }) } }] } })}\n`);
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, dependencies);
    assert.equal(failed.status, "not-finalized", failed.code);
    assert.equal(diagEntries(commonDir).length, 1, JSON.stringify(failed));
    assert.equal(facts.commits, 0);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // NGHF20-NGHF25 -- D31/D32 (PO design 2026-10-28): a checkpoint does not stop the Goldfish while a grant remains.
  { id: "NGHF20", name: "A checkpoint stop with a remaining grant makes the SubagentStop hook block the stop (exit 0, block JSON), once per grant", run: () => fixture((ctx) => {
    const first = spawnStopHook(ctx, { grants: 1 });
    assert.equal(first.status, 0, first.stderr);
    const decision = JSON.parse(first.stdout);
    assert.equal(decision.decision, "block");
    assert.equal(typeof decision.reason, "string");
    assert.match(decision.reason, /continue/iu); assert.match(decision.reason, /cancel/iu);
    const second = spawnStopHook(ctx, { grants: 1, plant: false });
    assert.equal(second.status, 0, second.stderr);
    assert.equal(second.stdout, "", "the one recorded grant is spent: the next checkpoint stop is allowed");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF21", name: "A stop with stop_hook_active true is never blocked, even with a remaining grant", run: () => fixture((ctx) => {
    const run = spawnStopHook(ctx, { grants: 1, over: { stop_hook_active: true } });
    assert.equal(run.status, 0, run.stderr); assert.equal(run.stdout, "");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF22", name: "A checkpoint stop with no remaining grant is not blocked and keeps the checkpoint-recorded message", run: () => fixture((ctx) => {
    const run = spawnStopHook(ctx, { grants: 0 });
    assert.equal(run.status, 0, run.stderr); assert.equal(run.stdout, "");
    assert.match(run.stderr, /NGHF-CHECKPOINT-RESERVATION-LIVE/u);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF23", name: "A non-checkpoint outcome never makes the hook block", run: () => fixture((ctx) => {
    const run = spawnStopHook(ctx, { outcome: "failed", grants: 1 });
    assert.equal(run.status, 0, run.stderr); assert.equal(run.stdout, "");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF24", name: "The Codex runner never makes the hook block", run: () => fixture((ctx) => {
    const run = spawnStopHook(ctx, { grants: 1, runner: "codex" });
    assert.equal(run.status, 0, run.stderr); assert.equal(run.stdout, "");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF25", name: "A blocked checkpoint changes no pending state (slice stays started) and the reason carries no absolute path", run: () => fixture((ctx) => {
    const before = snapshot(ctx.commonDir);
    const run = spawnStopHook(ctx, { grants: 1 });
    const decision = JSON.parse(run.stdout);
    assert.equal(snapshot(ctx.commonDir), before, "the reservation and every pending state file are untouched");
    assert.doesNotMatch(decision.reason, /(?:^|[\s"'(=])(?:\/[A-Za-z0-9_.-]+){2,}|[A-Za-z]:\\/u);
    assert.equal(decision.reason.includes(ctx.root), false);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // NGHF26-NGHF27 -- PF-70: a refusal thrown before the commit leaves its stage and slug reason in the result and the diagnostic.
  ...[["NGHF26", "inspectAttempt", "attempt-inspection"], ["NGHF27", "prepareTerminal", "authority-terminal-prepare"]].map(([id, seam, stage]) => ({ id,
    name: `A stop refused at ${stage} records the stage and the slug reason, and drops a reason that is not a slug`, run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
      writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
      const transcript = stopInput(binding, "x").transcript_path;
      writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
        message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding) } }] } })}\n`);
      const refuse = (reason) => ({ ...dependencies, [seam]: () => { throw Object.assign(new Error("refused"), { code: "SDC-AUTHORITY-UNAVAILABLE", reason }); } });
      const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, refuse("state-write-handle-unavailable"));
      assert.equal(failed.code, "SDC-AUTHORITY-UNAVAILABLE", JSON.stringify(failed));
      assert.equal(failed.stage, stage);
      assert.equal(failed.causeReason, "state-write-handle-unavailable");
      const [entry] = diagEntries(commonDir);
      const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), entry), "utf8"));
      assert.equal(recorded.code, "SDC-AUTHORITY-UNAVAILABLE");
      assert.equal(recorded.stage, stage);
      assert.equal(recorded.reason, "state-write-handle-unavailable");
      assert.equal(facts.commits, 0);
      const unsafe = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, refuse(`${root}/private path`));
      assert.equal(unsafe.causeReason, null, "a reason that is not a bounded slug never travels");
      assert.equal(JSON.parse(readFileSync(join(diagDir(commonDir), entry), "utf8")).reason, null);
    }, "claude", 1, "goldfish-implementor", { background: true }) })),
  // NGHF28-NGHF32 -- AC-164: a failed SubagentStop completion of a marked Goldfish always leaves a bounded stop-failure diagnostic.
  { id: "NGHF28", name: "A valid last_assistant_message (no handback) whose admission fails writes a stop-failure record naming the extra path", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    writeFileSync(join(root, "src/extra.mjs"), "export const extra=1;\n");
    const before = snapshot(commonDir);
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, dependencies);
    assert.equal(failed.code, "NATIVE-HOST-COMMIT-PATH-MISMATCH", JSON.stringify(failed)); assert.equal(failed.detail.legacyCode, "AGY-HOST-COMMIT-PATH-MISMATCH"); // C72 W2-S1 (B1, restated): runner-neutral code, old code as detail.legacyCode
    assert.equal(facts.commits, 0);
    assert.equal(snapshot(commonDir), before, "only the diagnostics directory is written");
    const [entry] = diagEntries(commonDir);
    assert.ok(entry, "a record exists");
    const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), entry), "utf8"));
    assert.equal(recorded.code, "NATIVE-HOST-COMMIT-PATH-MISMATCH"); assert.equal(recorded.detail.legacyCode, "AGY-HOST-COMMIT-PATH-MISMATCH");
    assert.deepEqual(recorded.detail.extraPaths, ["src/extra.mjs"]);
    assert.equal(JSON.stringify(recorded).includes(root), false);
    const read = readNativeGoldfishStopFailure({ commonDir });
    assert.deepEqual(read.detail.extraPaths, ["src/extra.mjs"]);
    assert.match(nativeGoldfishHookMessage(null, { stopFailure: read }), /src\/extra\.mjs/u);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF29", name: "A contract-bearing stop whose meta file cannot be resolved writes a record keyed by session and agent, with the code", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    const before = snapshot(commonDir);
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, dependencies);
    assert.equal(result.status, "not-applicable");
    assert.equal(result.code, "NGHF-STOP-UNRESOLVED");
    assert.equal(snapshot(commonDir), before);
    assert.equal(facts.commits, 0);
    const [entry] = diagEntries(commonDir);
    assert.ok(entry, "a record exists");
    const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), entry), "utf8"));
    assert.equal(recorded.schema, "pipeline.native-goldfish-host-stop-failure.v1");
    assert.equal(recorded.code, "NGHF-STOP-UNRESOLVED");
    assert.equal(recorded.dispatchId, binding.dispatchId);
    assert.equal(readNativeGoldfishStopFailure({ commonDir }).code, "NGHF-STOP-UNRESOLVED");
    // E1 (candidate 19): a stop whose meta file resolves but whose pending state cannot be read records WHY, scrubbed of every path, so a
    // pending state that was never written and one that could not be read no longer look identical.
    writeMeta("agent-orphan", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-never-prepared" });
    const orphan = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding), { agent_id: "agent-orphan" }) }, dependencies);
    assert.equal(orphan.code, "NGHF-PENDING-UNAVAILABLE");
    const unavailable = diagEntries(commonDir).map((name) => JSON.parse(readFileSync(join(diagDir(commonDir), name), "utf8"))).find((entry) => entry.code === "NGHF-PENDING-UNAVAILABLE");
    assert.ok(unavailable, "a record for the unavailable pending state exists");
    assert.match(String(unavailable.reason), /^NGHS-PENDING-MISSING\b/u, "the read failure code travels");
    assert.equal(String(unavailable.reason).length <= 200, true, "the reason is bounded");
    assert.equal(JSON.stringify(unavailable).includes(root), false, "no host path travels");
    assert.equal(readNativeGoldfishStopFailure({ commonDir }).reason === unavailable.reason || diagEntries(commonDir).length === 2, true);
    assert.equal(facts.commits, 0);
    // C19L-W250 (QG-04, extension only): both unresolved marked stops carry the dispatch whose record they just wrote, so the stop hook names that
    // record at this stop (a background pair has no later PostToolUse); the message names the code, the dispatch and the recover command.
    assert.deepEqual(result.unresolvedStop, { dispatchId: binding.dispatchId });
    assert.deepEqual(orphan.unresolvedStop, { dispatchId: binding.dispatchId });
    const own = readNativeGoldfishStopFailure({ commonDir, dispatchId: binding.dispatchId });
    assert.equal(own.dispatchId, binding.dispatchId);
    const shown = nativeGoldfishHookMessage(orphan, { stopFailure: own });
    assert.match(shown, new RegExp(`for ${binding.dispatchId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u"));
    assert.match(shown, /goldfish-host-commit-recover\.mjs plan/u);
    assert.equal(shown.includes(root), false, "no host path in the stop message");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF30", name: "A stop of an unmarked or non-Goldfish child writes no diagnostic at all", run: () => fixture(({ root, commonDir, binding, dependencies, writeMeta, stopInput }) => {
    const finalize = (input) => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    const before = snapshot(commonDir);
    assert.equal(finalize(stopInput(binding, "Done, nothing to hand back.")).status, "not-applicable");
    assert.equal(finalize(stopInput(binding, "Done, nothing to hand back.")).unresolvedStop, undefined, "C19L-W250: an unmarked stop names no record");
    assert.equal(finalize(stopInput(binding, finalText(binding), { agent_type: "general-purpose" })).status, "not-applicable");
    assert.equal(finalize(stopInput(binding, finalText(binding), { agent_type: "general-purpose" })).unresolvedStop, undefined, "C19L-W250: a non-Goldfish stop names no record");
    assert.equal(finalize(stopInput(binding, finalText(binding), { agent_id: "agent-other", session_id: "session-other" })).status, "not-applicable");
    writeMeta("agent-nometa-text", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-never-prepared" });
    assert.equal(finalize(stopInput(binding, "A plain closing text.", { agent_id: "agent-nometa-text" })).status, "not-applicable");
    // Only the contract-bearing Goldfish stop (foreign session, unresolvable) may leave a record; the three others leave none.
    assert.equal(diagEntries(commonDir).length, 1, "the contract-bearing Goldfish stop left one record, the others none");
    assert.equal(snapshot(commonDir), before);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF31", name: "A commit exception keeps its code and records only the error name, its short code and its slug reason", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const boom = { ...dependencies, commit: () => { throw Object.assign(new Error(`boom at ${root}/secret stack`), { code: "SDC-ROOT", reason: "repository-binding-changed" }); } };
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, boom);
    assert.equal(failed.code, "NGHF-COMMIT-EXCEPTION", JSON.stringify(failed));
    // C18-1C (f): the record now also names a bounded message with every path-bearing token replaced; the path itself still never travels.
    assert.deepEqual(failed.detail, { errorName: "Error", errorCode: "SDC-ROOT", reason: "repository-binding-changed", errorMessage: "boom at <path> stack" });
    const [entry] = diagEntries(commonDir);
    const text = readFileSync(join(diagDir(commonDir), entry), "utf8");
    assert.equal(text.includes("secret"), false);
    assert.equal(text.includes(root), false);
    assert.deepEqual(JSON.parse(text).detail, failed.detail);
    assert.equal(facts.commits, 0);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF32", name: "A refused contract shape reaches the stop-failure record with the sub-condition", run: () => fixture(({ root, commonDir, binding, dependencies, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding, { candidateCommit: "f".repeat(40) })) }, dependencies);
    assert.equal(failed.code, "NGHR-FINAL-SHAPE");
    const [entry] = diagEntries(commonDir);
    assert.deepEqual(JSON.parse(readFileSync(join(diagDir(commonDir), entry), "utf8")).detail, { condition: "candidate-commit" });
    assert.match(nativeGoldfishHookMessage(null, { stopFailure: readNativeGoldfishStopFailure({ commonDir }) }), /candidate-commit/u);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // NGHF33-NGHF36 -- C18-1C (AC-108): a sibling stop's registry lock is waited for, a long message is bounded, a moved HEAD is tolerated.
  { id: "NGHF33", name: "A registry lock held by a sibling stop and released within the bound lets the stop succeed", run: () => fixture(({ root, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    let clock = 0, calls = 0;
    const flaky = { ...dependencies, lockWait: { now: () => clock, sleep: (ms) => { clock += ms; } }, prepareTerminal: (request) => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error("held"), { code: "SDC-LOCK-HELD", reason: "registry-lock-held" });
      if (calls === 2) throw Object.assign(new Error("held"), { code: "SDC-AUTHORITY-UNAVAILABLE", reason: "state-push-owner-unavailable" });
      return prepareNativeGoldfishAuthorityTerminal(request);
    } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, flaky);
    assert.equal(result.code, "NGHF-AUTHORED-RECORD-VERIFIED", JSON.stringify(result));
    assert.equal(calls, 3);
    assert.equal(facts.commits, 1);
    assert.ok(clock > 0 && clock < 5000, "the wait is bounded and on the injected clock");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF34", name: "A registry lock held beyond the bound ends in the typed refusal with the stage, and nothing is committed", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    let clock = 0, calls = 0;
    const held = { ...dependencies, lockWait: { budgetMs: 300, now: () => clock, sleep: (ms) => { clock += ms; } }, prepareTerminal: () => {
      calls += 1; throw Object.assign(new Error("held"), { code: "SDC-LOCK-HELD", reason: "registry-lock-held" }); } };
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, held);
    assert.equal(failed.code, "SDC-LOCK-HELD", JSON.stringify(failed));
    assert.equal(failed.stage, "authority-terminal-prepare");
    assert.equal(failed.causeReason, "registry-lock-held");
    assert.ok(calls > 1 && calls < 20, "retried more than once, but bounded");
    assert.ok(clock <= 300);
    assert.equal(facts.commits, 0);
    assert.equal(JSON.parse(readFileSync(join(diagDir(commonDir), diagEntries(commonDir)[0]), "utf8")).code, "SDC-LOCK-HELD");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF35", name: "A commit exception message is bounded to 160 characters and carries no path-bearing token", run: () => fixture(({ root, commonDir, binding, dependencies, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const boom = { ...dependencies, commit: () => { throw new Error(`${"x".repeat(400)} C:\\Users\\a\\b ${root}/p`); } };
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, boom);
    assert.equal(failed.code, "NGHF-COMMIT-EXCEPTION");
    assert.equal(failed.detail.errorName, "Error");
    assert.ok(failed.detail.errorMessage.length > 0 && failed.detail.errorMessage.length <= 160, failed.detail.errorMessage);
    assert.equal(/[\\/]/u.test(failed.detail.errorMessage), false);
    assert.equal(readFileSync(join(diagDir(commonDir), diagEntries(commonDir)[0]), "utf8").includes(root), false);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF36", name: "A sibling host commit on disjoint paths that moved HEAD does not stop the commit; it is made on the current HEAD", run: () => fixture(({ root, binding, dependencies, facts, git, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    writeFileSync(join(root, "src/sibling.mjs"), "export const sibling=1;\n");
    git("add", "--", "src/sibling.mjs"); git("commit", "-qm", "sibling host commit");
    const siblingHead = git("rev-parse", "HEAD");
    assert.notEqual(siblingHead, binding.candidateCommit);
    // C18-1D: the observation validators accept a parent that is the admitted descendant HEAD, so the commit is recorded.
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, dependencies);
    assert.equal(result.code, "NGHF-AUTHORED-RECORD-VERIFIED", JSON.stringify(result));
    assert.equal(facts.commits, 1);
    assert.equal(git("rev-parse", "HEAD^"), siblingHead, "the sibling HEAD is the parent of the host commit");
    assert.equal(git("rev-parse", "HEAD"), result.commit);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // NGHF37-NGHF40 -- C18-1D (AC-108): observation-level binding of a parent that is a descendant of the briefing candidate.
  ...[
    ["NGHF37", "A descendant parent equal to the admitted HEAD is accepted by the observation validator, in the finalizer route and on readback", (ctx) => {
      const { receipt, root, validate } = ctx;
      assert.equal(typeof receipt.movedHead?.admittedHead, "string");
      assert.equal(validate(receipt, { root }), true);
      assert.equal(inspectNativeGoldfishHostObservation({ root, taskId: ctx.binding.dispatchId, record: ctx.facts.publishedRecord,
        recordBytes: nativeAuthoredRecordBytes(ctx.facts.publishedRecord) }).code, "NGHO-LOCAL-READBACK-VERIFIED");
    }],
    ["NGHF38", "A parent that is not the admitted HEAD is refused", (ctx) => {
      const { receipt, root, validate, reseal } = ctx;
      assert.equal(validate(reseal({ ...receipt, movedHead: { ...receipt.movedHead, admittedHead: receipt.candidateCommit } }), { root }), false);
      assert.equal(validate(reseal({ ...receipt, parent: "a".repeat(40) }), { root }), false);
    }],
    ["NGHF39", "A parent that is not a descendant of the candidate is refused even when it equals the admitted HEAD", (ctx) => {
      const { receipt, root, validate, reseal, git } = ctx;
      const orphan = git("commit-tree", `${receipt.candidateTree}`, "-m", "unrelated root");
      assert.equal(validate(reseal({ ...receipt, parent: orphan, movedHead: { ...receipt.movedHead, admittedHead: orphan } }), { root }), false);
    }],
    ["NGHF40", "A moved parent without headMoved evidence is refused", (ctx) => {
      const { receipt, root, validate, reseal } = ctx;
      const { movedHead, ...without } = receipt;
      assert.equal(validate(reseal(without), { root }), false);
      assert.equal(validate(reseal({ ...receipt, movedHead: { admittedHead: receipt.parent } }), { root }), false);
      assert.equal(validate(reseal({ ...receipt, movedHead: { ...receipt.movedHead, baselineCommit: receipt.parent } }), { root }), false);
    }],
  ].map(([id, name, check]) => ({ id, name, run: () => fixture(({ root, commonDir, binding, dependencies, facts, git, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    writeFileSync(join(root, "src/sibling.mjs"), "export const sibling=1;\n");
    git("add", "--", "src/sibling.mjs"); git("commit", "-qm", "sibling host commit");
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, dependencies);
    assert.equal(result.code, "NGHF-AUTHORED-RECORD-VERIFIED", JSON.stringify(result));
    const receipt = readReceipt(commonDir);
    const reseal = (r) => { const { receiptSha256, ...subject } = r; return { ...subject, receiptSha256: createHash("sha256").update(canonicalizeJson(subject)).digest("hex") }; };
    check({ receipt, root, binding, facts, git, reseal, validate: validateNativeGoldfishHostObservation });
  }, "claude", 1, "goldfish-implementor", { background: true }) })),
  // NGHF41-NGHF42 -- E5 (19g Windows measurement): a stop that meets a held registry lock names the holder in its failure, its record and its hook message.
  { id: "NGHF41", name: "E5: a registry lock held beyond the bound leaves the holder pid, acquiredAt, owner, error code and waited ms in the result, the stop-failure record and the hook message", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    let clock = 0;
    const lock = Object.freeze({ owner: "live", pid: 4242, acquiredAt: "2026-11-05T10:00:00.000Z", ageSeconds: 61, waitedMs: 1500, waitBoundMs: 1500 });
    const held = { ...dependencies, lockWait: { budgetMs: 300, now: () => clock, sleep: (ms) => { clock += ms; } }, prepareTerminal: () => {
      throw Object.assign(new Error("held"), { code: "SDC-LOCK-HELD", reason: "registry-lock-held", lock }); } };
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, held);
    assert.equal(failed.code, "SDC-LOCK-HELD", JSON.stringify(failed));
    assert.deepEqual(failed.lock, { errorCode: "SDC-LOCK-HELD", reason: "registry-lock-held", waitedMs: clock, holderPid: 4242, acquiredAt: "2026-11-05T10:00:00.000Z", owner: "live", ageSeconds: 61 });
    assert.ok(clock > 0 && clock <= 300, "the wait was measured on the injected clock");
    const text = readFileSync(join(diagDir(commonDir), diagEntries(commonDir)[0]), "utf8");
    assert.deepEqual(JSON.parse(text).lock, failed.lock);
    assert.equal(text.includes(root), false);
    const notice = nativeGoldfishHookMessage(null, { stopFailure: readNativeGoldfishStopFailure({ commonDir }) });
    assert.match(notice, /held by pid 4242 \(live\) since 2026-11-05T10:00:00\.000Z/u);
    assert.match(notice, /error SDC-LOCK-HELD/u);
    assert.equal(facts.commits, 0);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF42", name: "E5: a failure that is not a lock carries no lock facts, and a hostile lock value is reduced to its closed bounded fields", run: () => {
    assert.equal(sanitizeStopFailureLock(null), null);
    assert.equal(sanitizeStopFailureLock([]), null);
    assert.deepEqual(sanitizeStopFailureLock({ errorCode: "SDC-LOCK-HELD", waitedMs: 12, holderPid: -3, acquiredAt: "not a date", owner: "root", path: "/home/x/y", reason: "a/b" }), { errorCode: "SDC-LOCK-HELD", waitedMs: 12 });
    assert.equal(sessionAuthorityLockFacts(Object.assign(new Error("x"), { code: "NGHS-OTHER" })), null);
    assert.equal(sessionAuthorityLockFacts(Object.assign(new Error("x"), { code: "SDC-AUTHORITY-UNAVAILABLE", reason: "other" })), null);
    const sourcePin = (name) => readFileSync(new URL(`../hooks/${name}`, import.meta.url), "utf8");
    // Both stop-side hooks and the SubagentStart hook install the same authority trace as the guard hooks, with progress marks.
    for (const name of ["native-goldfish-host.mjs", "subagent-start-receipt.mjs"]) {
      const text = sourcePin(name);
      assert.match(text, /PIPELINE_AUTHORITY_TRACE === "1"[^\n]*installHookAuthorityTrace\(\)/u, `${name} installs the authority trace`);
      assert.match(text, /admissionProgress\(`?"?hook-entry/u, `${name} marks its entry`);
      assert.match(text, /process\.once\("exit", \(\) => admissionProgress\("exit"\)\)/u, `${name} marks its exit`);
    }
  } },
  // NGHF43-NGHF49 -- C23 (AC-108): a marked Goldfish's own SubagentHandback is checked while the worker is alive; a broken return is refused with
  // the cause and a repair sentence, every doubt allows, and the stop-failure record keeps the validator's detail.
  { id: "NGHF43", name: "C23: a return cut off after the report value is refused at PreToolUse with the code, the position and the repair sentence, and consumes nothing", run: () => fixture((ctx) => {
    handbackWriteMeta(ctx);
    const cut = cutReturn(ctx.binding);
    const before = snapshot(ctx.commonDir);
    const run = spawnHandbackHook(ctx.root, handbackPre(ctx, cut));
    assert.equal(run.status, 2, `${run.stderr}${run.stdout}`);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /NGHR-FINAL-JSON/u);
    assert.match(run.stderr, new RegExp(`position ${cut.length} of ${cut.length} characters`, "u"));
    assert.match(run.stderr, /json-truncated/u);
    assert.match(run.stderr, /send the complete JSON object again/iu);
    assert.match(run.stderr, /shorten report/iu);
    assert.equal(run.stderr.includes(ctx.root), false, "no host path in the refusal");
    assert.equal(run.stderr.includes("Implemented and verified"), false, "the return text is not echoed back");
    assert.equal(snapshot(ctx.commonDir), before, "the host-commit private state is untouched");
    assert.equal(refusalFiles(ctx.commonDir).length, 1, "the refusal count is kept beside the stop-failure diagnostics");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF44", name: "C23: a misspelled or missing key is named, and a wrong candidate is refused by the same validator the stop uses", run: () => fixture((ctx) => {
    handbackWriteMeta(ctx);
    const { binding } = ctx;
    const full = JSON.parse(finalText(binding));
    const { changedPaths, ...rest } = full;
    const misspelled = spawnHandbackHook(ctx.root, handbackPre(ctx, JSON.stringify({ ...rest, changedPath: changedPaths })));
    assert.equal(misspelled.status, 2, misspelled.stderr);
    assert.match(misspelled.stderr, /NGHR-FINAL-SHAPE/u);
    assert.match(misspelled.stderr, /missing keys changedPaths/u);
    assert.match(misspelled.stderr, /unexpected keys changedPath\b/u);
    const foreign = spawnHandbackHook(ctx.root, handbackPre(ctx, finalText(binding, { candidateCommit: "f".repeat(40) })));
    assert.equal(foreign.status, 2, foreign.stderr);
    assert.match(foreign.stderr, /condition candidate-commit/u);
    // A checkpoint outcome is a valid handback here, exactly as at the stop.
    const checkpoint = spawnHandbackHook(ctx.root, handbackPre(ctx, finalText(binding, { outcome: "checkpoint", report: "Budget stop; continuation card follows." })));
    assert.equal(checkpoint.status, 0, checkpoint.stderr);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF45", name: "C23: a well-formed return passes PreToolUse silently and the later SubagentStop still commits it once", run: () => fixture((ctx) => {
    handbackWriteMeta(ctx);
    const { root, commonDir, binding, dependencies, facts, stopInput } = ctx;
    const message = finalText(binding);
    const run = spawnHandbackHook(root, handbackPre(ctx, message));
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ""); assert.equal(run.stderr, "");
    assert.deepEqual(refusalFiles(commonDir), []);
    const transcript = stopInput(binding, "x").transcript_path;
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message } }] } })}\n`);
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.equal(facts.commits, 1);
    assert.equal(readReceipt(commonDir).assurance, STOP_ASSURANCE);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF46", name: "C23: every doubt allows the call (unmarked child, Critic, other tool, no meta, no or unreadable pending state, foreground state, bad input, unusable root)", run: () => fixture((ctx) => {
    handbackWriteMeta(ctx);
    const { root, commonDir, binding } = ctx;
    const cut = cutReturn(binding);
    const allowed = (label, input, options) => { const run = spawnHandbackHook(root, input, options); assert.equal(run.status, 0, `${label}: ${run.stderr}`); assert.equal(run.stdout, "", label); assert.equal(run.stderr, "", label); };
    // The control: the same broken return of a marked child is refused.
    assert.equal(spawnHandbackHook(root, handbackPre(ctx, cut, { tool_use_id: "toolu-control" })).status, 2);
    for (const file of refusalFiles(commonDir)) rmSync(join(diagDir(commonDir), file));
    allowed("unmarked child", handbackPre(ctx, cut, { agent_type: "general-purpose" }));
    allowed("critic", handbackPre(ctx, cut, { agent_type: "pipeline-core:critic" }));
    allowed("another tool", handbackPre(ctx, cut, { tool_name: "Read" }));
    allowed("no message string", handbackPre(ctx, cut, { tool_input: {} }));
    allowed("message not a string", handbackPre(ctx, cut, { tool_input: { message: 7 } }));
    allowed("no meta file", handbackPre(ctx, cut, { agent_id: "agent-nometa" }));
    allowed("foreign session", handbackPre(ctx, cut, { session_id: "session-other" }));
    allowed("no transcript path", handbackPre(ctx, cut, { transcript_path: undefined }));
    allowed("orchestrator payload", handbackPre(ctx, cut, { agent_id: undefined, agent_type: undefined }));
    allowed("stdin is not JSON", null, { raw: "{not json" });
    allowed("project root does not exist", handbackPre(ctx, cut), { env: { CLAUDE_PROJECT_DIR: join(root, "does-not-exist") } });
    ctx.writeMeta("agent-orphan", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-never-prepared" });
    allowed("no pending state", handbackPre(ctx, cut, { agent_id: "agent-orphan" }));
    const [pendingName] = privateEntries(commonDir, "pending-claude-");
    writeFileSync(join(privateDir(commonDir), pendingName), "{unreadable");
    allowed("unreadable pending state", handbackPre(ctx, cut));
    assert.deepEqual(refusalFiles(commonDir), [], "an allowed call counts nothing");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF47", name: "C23: a foreground pending state is never touched by the handback check", run: () => fixture((ctx) => {
    handbackWriteMeta(ctx);
    const run = spawnHandbackHook(ctx.root, handbackPre(ctx, cutReturn(ctx.binding)));
    assert.equal(run.status, 0, run.stderr); assert.equal(run.stderr, "");
    assert.deepEqual(refusalFiles(ctx.commonDir), []);
  }, "claude", 1, "goldfish-implementor", { background: false }) },
  { id: "NGHF48", name: "C23: after three refusals the fourth attempt is allowed, and the failure stays visible through the stop path with the validator's detail", run: () => fixture((ctx) => {
    handbackWriteMeta(ctx);
    const { root, commonDir, binding, dependencies, facts, stopInput } = ctx;
    const cut = cutReturn(binding);
    const statuses = [1, 2, 3, 4, 5].map(() => spawnHandbackHook(root, handbackPre(ctx, cut)).status);
    assert.deepEqual(statuses, [2, 2, 2, 0, 0]);
    assert.equal(refusalFiles(commonDir).length, 1);
    assert.equal(JSON.parse(readFileSync(join(diagDir(commonDir), refusalFiles(commonDir)[0]), "utf8")).refusals, 3);
    // The allowed fourth message is what the stop reads: today's stop path fails with NGHR-FINAL-JSON, and the record keeps WHY.
    const transcript = stopInput(binding, "x").transcript_path;
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: cut } }] } })}\n`);
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, dependencies);
    assert.equal(failed.code, "NGHR-FINAL-JSON", JSON.stringify(failed));
    assert.equal(facts.commits, 0);
    assert.equal(failed.detail.condition, "json-truncated");
    const recordName = diagEntries(commonDir).find((name) => name.startsWith("stop-failure-"));
    const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), recordName), "utf8"));
    assert.equal(recorded.code, "NGHR-FINAL-JSON");
    assert.deepEqual(recorded.detail, { condition: "json-truncated", errorMessage: `parse failed at position ${cut.length} of ${cut.length} characters` });
    assert.equal(JSON.stringify(recorded).includes(root), false);
    const shown = nativeGoldfishHookMessage(failed, { stopFailure: readNativeGoldfishStopFailure({ commonDir }) });
    assert.match(shown, new RegExp(`position ${cut.length} of ${cut.length} characters`, "u"));
    assert.match(shown, /condition json-truncated/u);
    // The repaired return completes the dispatch; the success removes the stop-failure record and the refusal count of that dispatch.
    writeFileSync(join(transcript.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding) } }] } })}\n`);
    const done = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, dependencies);
    assert.equal(done.status, "authored-commit-recorded", done.code);
    assert.deepEqual(diagEntries(commonDir), [], "no diagnostic of the completed dispatch is left");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF49", name: "C23: the stop-failure detail admits the key lists as bounded slugs and drops everything else", run: () => {
    assert.deepEqual(sanitizeStopFailureDetail({ condition: "fields", missingKeys: ["changedPaths"], unexpectedKeys: ["changedPath", "has space", "a/b", "k3", "k4", "k5", "k6", "k7"] }),
      { condition: "fields", missingKeys: ["changedPaths"], unexpectedKeys: ["changedPath", "k3", "k4", "k5", "k6"] });
    assert.deepEqual(sanitizeStopFailureDetail({ condition: "json-truncated", errorMessage: "parse failed at position 5 of 5 characters" }), { condition: "json-truncated", errorMessage: "parse failed at position 5 of 5 characters" });
    assert.deepEqual(sanitizeStopFailureDetail({ errorMessage: "at /home/x/y" }), null, "a message holding a path separator never travels");
    assert.deepEqual(sanitizeStopFailureDetail({ missingKeys: "changedPaths" }), null);
  } },
  // NGHF50-NGHF51 -- C66 WP-5 (S5 change A, greenfield F1): the same path admission the stop runs is applied to the claimed changedPaths at the child's own handback.
  { id: "NGHF50", name: "C66 WP-5: a hand-back whose claim differs from the working tree is refused with the extra and missing paths named; the corrected claim passes, and so does the stop", run: () => fixture((ctx) => {
    handbackWriteMeta(ctx);
    const { root, commonDir, binding, dependencies, facts, stopInput } = ctx;
    writeFileSync(join(root, "src", "stray.mjs"), "export const stray = 1;\n");
    const before = snapshot(ctx.commonDir);
    // A stray file the claim leaves out (the claim itself stays inside the consent, which the shape check already enforces).
    const refused = spawnHandbackHook(root, handbackPre(ctx, finalText(binding)));
    assert.equal(refused.status, 2, `${refused.stderr}${refused.stdout}`);
    assert.match(refused.stderr, /NATIVE-HOST-COMMIT-PATH-MISMATCH/u);
    assert.match(refused.stderr, /changed but not claimed src\/stray\.mjs/u);
    assert.equal(refused.stderr.includes(root), false, "no host path in the refusal");
    assert.equal(snapshot(commonDir), before, "the host-commit private state is untouched");
    assert.equal(refusalFiles(commonDir).length, 1);
    // A claimed file that did not change, and a checkpoint (never judged).
    rmSync(join(root, "src", "stray.mjs")); ctx.git("checkout", "--", "src/change.mjs");
    const missing = spawnHandbackHook(root, handbackPre(ctx, finalText(binding), { tool_use_id: "toolu-handback-2" }));
    assert.equal(missing.status, 2, missing.stderr);
    assert.match(missing.stderr, /claimed but not changed src\/change\.mjs/u);
    const checkpoint = spawnHandbackHook(root, handbackPre(ctx, finalText(binding, { outcome: "checkpoint", report: "Budget stop; continuation card follows." })));
    assert.equal(checkpoint.status, 0, checkpoint.stderr);
    // The worker makes the claimed change and removes nothing else: the hand-back passes, and the stop commits it once.
    writeFileSync(join(root, "src", "change.mjs"), "export const value='after';\n");
    const message = finalText(binding);
    const passed = spawnHandbackHook(root, handbackPre(ctx, message));
    assert.equal(passed.status, 0, passed.stderr); assert.equal(passed.stderr, "");
    writeFileSync(join(stopInput(binding, "x").transcript_path.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message } }] } })}\n`);
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.equal(facts.commits, 1);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF51", name: "C66 WP-5: the path refusal never traps the worker: after three refusals the fourth attempt is allowed and the stop records the mismatch as before", run: () => fixture((ctx) => {
    handbackWriteMeta(ctx);
    const { root, commonDir, binding, dependencies, stopInput } = ctx;
    ctx.git("checkout", "--", "src/change.mjs");
    const message = finalText(binding);
    for (let attempt = 1; attempt <= 3; attempt += 1) assert.equal(spawnHandbackHook(root, handbackPre(ctx, message)).status, 2, `refusal ${attempt}`);
    assert.equal(spawnHandbackHook(root, handbackPre(ctx, message)).status, 0, "the attempt after the limit is allowed");
    writeFileSync(join(stopInput(binding, "x").transcript_path.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl"), `${JSON.stringify({ type: "assistant",
      message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message } }] } })}\n`);
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, undefined) }, dependencies);
    assert.equal(result.code, "NATIVE-HOST-COMMIT-PATH-MISMATCH"); assert.equal(result.detail.legacyCode, "AGY-HOST-COMMIT-PATH-MISMATCH");
    assert.deepEqual(result.detail.missingPaths, ["src/change.mjs"]);
    assert.equal(diagEntries(commonDir).filter((name) => name.startsWith("stop-failure-")).length, 1);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // NGHF52-NGHF59 -- C66 TM (toil T34b, AC-175; PO tile 2026-11-26 "wait instead of refuse"). A stop that meets a registry lock held by a LIVE owner
  // (normally another stop hook that is committing under the lock) waits for it up to the time its own hook has left, derived from the timeout the hook
  // declares; the host commit itself runs under a time limit below what is left, so a slow commit hook ends the commit instead of the hook holding the lock.
  { id: "NGHF52", name: "C66 TM: a registry lock held by a LIVE owner is waited for past the old 90 s bound, inside the hook timeout, and the stop then succeeds", run: () => fixture(({ root, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    let clock = 0;
    const live = Object.freeze({ owner: "live", pid: 4242, acquiredAt: "2026-11-26T10:00:00.000Z", ageSeconds: 61, waitedMs: 1500, waitBoundMs: 1500 });
    const held = { ...dependencies, lockWait: { now: () => clock, sleep: (ms) => { clock += ms; } }, prepareTerminal: (request) => {
      if (clock < 130_000) throw Object.assign(new Error("held"), { code: "SDC-LOCK-HELD", reason: "registry-lock-held", lock: live });
      return prepareNativeGoldfishAuthorityTerminal(request); } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, held);
    assert.equal(result.code, "NGHF-AUTHORED-RECORD-VERIFIED", JSON.stringify(result));
    assert.equal(facts.commits, 1);
    assert.ok(clock >= 130_000 && clock < 240_000, `the wait outlasted the old 90 s bound and stayed inside the hook budget: ${clock}`);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF53", name: "C66 TM: a live holder that never lets go ends the wait before the hook timeout minus its reserve, in the typed refusal, and the recovery plan command is named", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    let clock = 0;
    const live = Object.freeze({ owner: "live", pid: 4242, acquiredAt: "2026-11-26T10:00:00.000Z", ageSeconds: 61, waitedMs: 1500, waitBoundMs: 1500 });
    const held = { ...dependencies, lockWait: { now: () => clock, sleep: (ms) => { clock += ms; } }, prepareTerminal: () => {
      throw Object.assign(new Error("held"), { code: "SDC-LOCK-HELD", reason: "registry-lock-held", lock: live }); } };
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, held);
    assert.equal(failed.code, "SDC-LOCK-HELD", JSON.stringify(failed));
    assert.equal(failed.stage, "authority-terminal-prepare");
    assert.equal(failed.lock.owner, "live");
    const bound = declaredStopTimeoutMs("claude", "SubagentStop") - HOST_STOP_RESERVE_MS;
    assert.ok(clock > 90_000 && clock <= bound, `waited ${clock} ms: more than the old bound, never past the hook timeout minus the reserve (${bound})`);
    assert.equal(facts.commits, 0);
    const notice = nativeGoldfishHookMessage(null, { stopFailure: readNativeGoldfishStopFailure({ commonDir }), root });
    assert.match(notice, /goldfish-host-commit-recover\.mjs' plan --root/u, "the repair names the recovery plan command");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF54", name: "C66 TM: an owner that is not live, and a hook with no declared timeout, keep the 90 s bound", run: () => fixture(({ root, binding, dependencies, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    for (const [label, owner, hookTimeoutMs] of [["unknown owner", "unknown", undefined], ["no recorded owner", undefined, undefined], ["live owner, no declared timeout", "live", null]]) {
      let clock = 0;
      const lock = owner === undefined ? undefined : Object.freeze({ owner, pid: 4242, acquiredAt: "2026-11-26T10:00:00.000Z", ageSeconds: 61, waitedMs: 1500, waitBoundMs: 1500 });
      const held = { ...dependencies, ...(hookTimeoutMs === undefined ? {} : { hookTimeoutMs }), lockWait: { now: () => clock, sleep: (ms) => { clock += ms; } }, prepareTerminal: () => {
        throw Object.assign(new Error("held"), { code: "SDC-LOCK-HELD", reason: "registry-lock-held", ...(lock ? { lock } : {}) }); } };
      const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, held);
      assert.equal(failed.code, "SDC-LOCK-HELD", `${label}: ${JSON.stringify(failed)}`);
      assert.ok(clock > 0 && clock <= 90_000 + 1000, `${label}: waited ${clock} ms`);
    }
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF55", name: "C66 TM: at the commit stage a live holder is waited for within the time the hook has left, and refused typed beyond it (real lock file, derived bound)", run: () => {
    // C66 TM2: the writes after the commit are limited by the same hook budget, so the variant that must COMPLETE gets a budget that covers the fixture's whole post-commit phase
    // (the item checks take several seconds on a loaded host; 8 s was only enough for the wait and the commit). The variant that must refuse at the commit stage keeps its 8 s.
    for (const [label, holdMs, released, hookLeftMs] of [["released within the bound", 2500, true, 40_000], ["held beyond the bound", 25_000, false, 8000]]) {
      let startedMs = 0, lockPath, headBefore;
      itemFixture(({ root, finalized, git }) => {
        const elapsed = Date.now() - startedMs;
        if (released) {
          assert.equal(finalized.status, "authored-commit-recorded", `${label}: ${JSON.stringify(finalized)}`);
          assert.ok(elapsed >= holdMs - 200 && elapsed < 20_000, `${label}: ${elapsed} ms (the wait ends at the release, then the commit and the record writes follow)`);
        } else {
          assert.equal(finalized.code, "SDC-LOCK-HELD", `${label}: ${JSON.stringify(finalized)}`);
          assert.equal(finalized.stage, "authority-commit-lock");
          assert.equal(finalized.lock.owner, "live");
          assert.ok(elapsed >= 3000 && elapsed < 12_000, `${label}: gave up at the derived bound, not at the old 90 s and not before: ${elapsed} ms`);
          assert.equal(git("rev-parse", "HEAD"), headBefore, "no commit was made");
          assert.equal(existsSync(lockPath), true, "the live holder's lock is never touched");
          rmSync(lockPath, { force: true });
        }
      }, { dependencies: ({ root, git }) => ({
        hookTimeoutMs: HOST_STOP_RESERVE_MS + hookLeftMs,
        prepareTerminal: (request) => {
          const prepared = prepareNativeGoldfishAuthorityTerminal(request);
          headBefore = git("rev-parse", "HEAD"); lockPath = tmLockPath(root); startedMs = Date.now(); tmWriteLiveLock(root); tmReleaseLater(lockPath, holdMs);
          return prepared;
        } }) });
    }
  } },
  { id: "NGHF56", name: "C66 TM: a git commit whose hook runs past the commit time limit is ended, the lock is released and the index restored, and a typed stop failure names the recovery", run: () => {
    let startedMs = 0, headBefore;
    itemFixture(({ root, finalized, git }) => {
      const elapsed = Date.now() - startedMs;
      assert.equal(finalized.code, "NATIVE-HOST-COMMIT-OUTCOME-UNKNOWN", JSON.stringify(finalized));
      assert.equal(finalized.causeReason, "host-commit-time-limit");
      assert.equal(finalized.detail.condition, "git-commit-aborted-at-limit");
      assert.equal(finalized.commit, null, "HEAD never moved, so no commit is claimed");
      assert.ok(elapsed < 14_000, `the commit ended at its own limit (at most half of the 20 s the hook has left), not when the 12 s hook finished: ${elapsed} ms`);
      assert.equal(git("rev-parse", "HEAD"), headBefore, "HEAD did not move");
      assert.equal(git("diff", "--cached", "--name-only"), "", "the admitted paths are not left staged (the recovery plan refuses a staged index)");
      assert.equal(existsSync(join(root, ".git/index.lock")), false);
      assert.equal(existsSync(tmLockPath(root)), false, "the registry lock was released through the normal path");
      const message = nativeGoldfishHookMessage(finalized, { root });
      assert.match(message, /goldfish-host-commit-recover\.mjs' plan --root/u);
      assert.match(message, /host-commit-time-limit/u);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000);
      assert.equal(existsSync(join(root, ".git/tm-hook-finished")), false, "the hook the commit started does not outlive it");
    }, { setup: ({ root, git }) => { writeFileSync(join(root, ".git/hooks/pre-commit"), "#!/bin/sh\nsleep 12\ntouch .git/tm-hook-finished\n", { mode: 0o755 }); headBefore = git("rev-parse", "HEAD"); startedMs = Date.now(); },
      dependencies: () => ({ hookTimeoutMs: HOST_STOP_RESERVE_MS + 20_000 }) });
  } },
  { id: "NGHF57", name: "C66 TM: when the commit landed and only a slow post-commit hook hit the limit, the commit is claimed so the recovery writes only the lost record", run: () => {
    itemFixture(({ root, finalized, git }) => {
      assert.equal(finalized.code, "NATIVE-HOST-COMMIT-OUTCOME-UNKNOWN", JSON.stringify(finalized));
      assert.equal(finalized.causeReason, "host-commit-time-limit");
      assert.equal(finalized.commit, git("rev-parse", "HEAD"), "the host commit exists and is named");
      assert.match(git("log", "-1", "--format=%B"), /Dispatch: CODEX-AC-1 \(goldfish\)/u);
      assert.equal(git("diff", "--cached", "--name-only"), "");
      assert.equal(existsSync(tmLockPath(root)), false);
    }, { setup: ({ root }) => { writeFileSync(join(root, ".git/hooks/post-commit"), "#!/bin/sh\nsleep 12\n", { mode: 0o755 }); },
      dependencies: () => ({ hookTimeoutMs: HOST_STOP_RESERVE_MS + 20_000 }) });
  } },
  { id: "NGHF58", name: "C66 TM: with no time left before the reserve the host commit is refused typed before it stages anything", run: () => {
    let attempted = 0;
    itemFixture(({ finalized, git }) => {
      assert.equal(finalized.code, "NGHF-COMMIT-TIME-BUDGET", JSON.stringify(finalized));
      assert.equal(attempted, 0, "the commit function was not called");
      assert.equal(git("diff", "--cached", "--name-only"), "");
      assert.equal(finalized.commit, null);
    }, { dependencies: () => ({ hookTimeoutMs: HOST_STOP_RESERVE_MS, commit: () => { attempted += 1; return { ok: false, code: "SHOULD-NOT-RUN" }; } }) });
  } },
  { id: "NGHF59", name: "C66 TM: the stop timing is read from the hook registrations of each runner, bounded below the declared timeout, and unavailable without one", run: () => {
    for (const runner of ["claude", "codex"]) {
      const declared = declaredStopTimeoutMs(runner, "SubagentStop");
      assert.equal(declared, 300_000, runner);
      assert.ok(hostCommitHoldBoundMs({ runner }) > 0 && hostCommitHoldBoundMs({ runner }) < declared - HOST_STOP_RESERVE_MS + 1);
    }
    assert.equal(declaredStopTimeoutMs("claude", "PostToolUse"), 300_000);
    assert.equal(declaredStopTimeoutMs("antigravity", "SubagentStop"), null);
    assert.equal(declaredStopTimeoutMs("claude", "NoSuchEvent"), null);
    assert.equal(declaredStopTimeoutMs("claude", "SubagentStop", { hooksDirectory: new URL("file:///nonexistent-hooks-directory/") }), null);
    assert.equal(hostCommitHoldBoundMs({ runner: "claude", timeoutMs: HOST_STOP_RESERVE_MS + 40_000 }), Math.floor(40_000 * HOST_COMMIT_BUDGET_SHARE));
  } },
  // NGHF60-NGHF62 -- C66 TM2 (toil T34c, AC-175). TM bounded the lock waits and the commit; the writes AFTER the commit (record, receipt, terminal release, item-check
  // write) kept the plain per-wait bound, so a live holder met there was waited for past what the hook has left, and a lock acquired with nothing left was used
  // all the same. Every post-commit acquisition now uses what the hook has left (declared timeout - reserve - elapsed), and with nothing left the callback refuses
  // typed before it writes, so the boundary releases the lock in its normal path. The commit already exists then: the stop failure names the recovery that writes only the record.
  { id: "NGHF60", name: "C66 TM2: a live holder met by the writes after the commit is waited for only as long as the hook has left, then the stop fails typed with the commit named and the holder's lock untouched", run: () => {
    // The attempt-terminal association that follows the record write does not wait for a held lock (it fails at once, attempt-terminal-proof), so the holder must appear after it:
    // the finalizer copies `dependencies.lockWait` exactly when it starts the terminal release (the first registry write that waits), which the getter below uses as its trigger.
    let startedMs = 0, lockPath, recorded = false, planted = false;
    itemFixture(({ root, finalized, git }) => {
      const elapsed = Date.now() - startedMs;
      assert.equal(planted, true, "the holder appeared at the terminal release");
      assert.equal(finalized.code, "NGHF-AUTHORITY-TERMINAL-RELEASE-EXCEPTION", JSON.stringify(finalized));
      assert.equal(finalized.stage, "authority-terminal-release");
      assert.equal(finalized.causeCode, "SDC-LOCK-HELD");
      assert.equal(finalized.commit, git("rev-parse", "HEAD"), "the host commit exists and is named");
      assert.ok(elapsed < 25_000, `gave up at what the hook had left (12 s at most, less what the fixture used before), not at the plain per-wait bound or the holder's release at 40 s: ${elapsed} ms`);
      assert.equal(existsSync(lockPath), true, "the live holder's lock is never touched");
      rmSync(lockPath, { force: true });
      const message = nativeGoldfishHookMessage(finalized, { root });
      assert.match(message, /goldfish-host-commit-recover\.mjs' plan --root/u, "the repair names the recovery plan command");
      assert.match(message, /host commit already exists[^.]*writes only the record/iu, "the recovery names that the commit exists");
    }, { dependencies: ({ root }) => ({
      hookTimeoutMs: HOST_STOP_RESERVE_MS + 12_000,
      lockWait: { get plantHolderAtTerminalRelease() { if (recorded && !planted) { planted = true; lockPath = tmLockPath(root); startedMs = Date.now(); tmWriteLiveLock(root); tmReleaseLater(lockPath, 40_000); } return undefined; } },
      writeRecord: (request) => { const written = writeHostObservedNativeGoldfishDispatchRecord(request); recorded = true; return written; } }) });
  } },
  { id: "NGHF61", name: "C66 TM2: a registry lock acquired when the hook has nothing left is released unused: the stop fails typed before any terminal write is made under it", run: () => {
    itemFixture(({ root, finalized, git }) => {
      assert.equal(finalized.code, "NGHF-AUTHORITY-TERMINAL-RELEASE-EXCEPTION", JSON.stringify(finalized));
      assert.equal(finalized.causeCode, "NGHS-STOP-TIME-BUDGET", JSON.stringify(finalized));
      assert.equal(finalized.commit, git("rev-parse", "HEAD"), "the host commit exists and is named");
      assert.equal(existsSync(tmLockPath(root)), false, "the registry lock was released through the normal path");
      const dir = join(root, ".git/agent-pipeline/run/native-goldfish-host-commit");
      assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith("authority-terminal-")), [], "nothing was written under the lock");
      assert.match(nativeGoldfishHookMessage(finalized, { root }), /goldfish-host-commit-recover\.mjs' plan --root/u);
    }, { dependencies: () => ({
      hookTimeoutMs: HOST_STOP_RESERVE_MS + 10_000,
      writeRecord: (request) => { const written = writeHostObservedNativeGoldfishDispatchRecord(request); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 12_000); return written; } }) });
  } },
  { id: "NGHF62", name: "C66 TM2: with the time the hook declares still left, and with no declared timeout at all, the writes after the commit complete as before", run: () => {
    for (const [label, hookTimeoutMs] of [["declared timeout, time left", undefined], ["no declared timeout", null]]) {
      itemFixture(({ finalized, git }) => {
        assert.equal(finalized.status, "authored-commit-recorded", `${label}: ${JSON.stringify(finalized)}`);
        assert.equal(finalized.commit, git("rev-parse", "HEAD"));
      }, { dependencies: () => (hookTimeoutMs === undefined ? {} : { hookTimeoutMs }) });
    }
  } },
  // NGHF63-NGHF66 -- C67 TO2: after a checkpoint and a granted continuation (a message to the same child) the next stop is read and finalized like a first one.
  { id: "NGHF63", name: "C67 TO2: a success after a checkpoint and a continuation is finalized like a first stop, and the waiter reports it with the first stop's nextAfter", run: () => fixture((ctx) => {
    const { root, commonDir, binding, facts, git } = ctx, child = to2Child(ctx);
    const first = child.stop("checkpoint", "Budget reached; continuation card follows.");
    assert.equal(first.status, "checkpoint-recorded", `${first.code} ${JSON.stringify(first)}`);
    const waited = child.wait(TO2_EPOCH).result;
    assert.equal(waited.status, "checkpoint"); assert.equal(waited.dispatch, binding.dispatchId);
    const second = child.stop("succeeded", "Implemented and verified after the continuation.");
    assert.equal(second.status, "authored-commit-recorded", `${second.code} ${JSON.stringify(second)}`);
    assert.equal(facts.commits, 1);
    assert.equal(git("rev-parse", "HEAD"), second.commit);
    assert.equal(privateEntries(commonDir, "observation-claude-").length, 1);
    assert.equal(readdirSync(join(root, "evidence")).filter((name) => name.startsWith("dispatch-record-")).length, 1);
    const reported = child.wait(waited.nextAfter);
    assert.equal(reported.result.status, "committed", JSON.stringify(reported.result));
    assert.equal(reported.result.commit, second.commit);
    assert.equal(reported.exitCode, 0);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF64", name: "C67 TO2: a second checkpoint after a continuation is recorded like the first: reservation live, nothing consumed, a fresh nextAfter, and a later success still completes", run: () => fixture((ctx) => {
    const { commonDir, binding, facts } = ctx, child = to2Child(ctx);
    const before = snapshot(commonDir);
    const first = child.stop("checkpoint", "Budget reached; card one follows.");
    assert.equal(first.status, "checkpoint-recorded", `${first.code} ${JSON.stringify(first)}`);
    const waitedFirst = child.wait(TO2_EPOCH).result;
    assert.equal(waitedFirst.status, "checkpoint");
    const second = child.stop("checkpoint", "Still not complete; card two follows.");
    assert.equal(second.status, "checkpoint-recorded", `${second.code} ${JSON.stringify(second)}`);
    assert.equal(second.reservation, "live"); assert.equal(second.commit, null);
    assert.equal(snapshot(commonDir), before, "a second checkpoint consumes and changes nothing");
    assert.deepEqual(diagEntries(commonDir).filter((name) => name.startsWith("stop-failure-")), []);
    const waitedSecond = child.wait(waitedFirst.nextAfter).result;
    assert.equal(waitedSecond.status, "checkpoint", JSON.stringify(waitedSecond));
    assert.ok(Date.parse(waitedSecond.nextAfter) > Date.parse(waitedFirst.nextAfter), "the second stop's record is newer than the first");
    assert.equal(child.wait(waitedSecond.nextAfter).result.status, "still-waiting", "the second record answers no later wait");
    const third = child.stop("succeeded", "Complete after two continuations.");
    assert.equal(third.status, "authored-commit-recorded", `${third.code} ${JSON.stringify(third)}`);
    assert.equal(facts.commits, 1);
    assert.equal(child.wait(waitedSecond.nextAfter).result.status, "committed");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF65", name: "C67 TO2: after a success a replayed stop, and a stop that follows a further message, never commit twice and never replace the committed outcome", run: () => fixture((ctx) => {
    const { root, commonDir, binding, facts, git } = ctx, child = to2Child(ctx);
    const first = child.stop("succeeded", "Implemented and verified.");
    assert.equal(first.status, "authored-commit-recorded", `${first.code} ${JSON.stringify(first)}`);
    for (const [outcome, report] of [["succeeded", "Implemented and verified."], ["checkpoint", "Another message arrived; card follows."], ["succeeded", "Done again after a message."]]) {
      const replay = child.stop(outcome, report);
      assert.equal(replay.status, "not-applicable", `${outcome}: ${replay.code}`);
      assert.equal(replay.code, "NGHF-RECEIPT-EXISTS");
    }
    assert.equal(facts.commits, 1);
    assert.equal(git("rev-parse", "HEAD"), first.commit);
    assert.equal(privateEntries(commonDir, "observation-claude-").length, 1);
    assert.equal(readdirSync(join(root, "evidence")).filter((name) => name.startsWith("dispatch-record-")).length, 1);
    const reported = child.wait(TO2_EPOCH).result;
    assert.equal(reported.status, "committed", JSON.stringify(reported)); assert.equal(reported.commit, first.commit);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF66", name: "C67 TO2: through the real SubagentStop hook a checkpoint, a continuation and a second checkpoint leave a newer outcome record for the waiter", run: () => fixture((ctx) => {
    const { root, commonDir, binding, writeMeta, stopInput } = ctx;
    const wait = (after) => { let t = 0; return waitForHostCommit({ root, dispatch: binding.dispatchId, after, timeoutSeconds: 3 }, { commonDir, now: () => t, pause: (ms) => { t += ms; }, wallNow: () => 0 }).result; };
    const first = spawnStopHook(ctx, { grants: 0 });
    assert.equal(first.status, 0, first.stderr); assert.match(first.stderr, /NGHF-CHECKPOINT-RESERVATION-LIVE/u);
    const waitedFirst = wait(TO2_EPOCH);
    assert.equal(waitedFirst.status, "checkpoint", JSON.stringify(waitedFirst));
    const transcript = join(stopInput(binding, "x").transcript_path.slice(0, -".jsonl".length), "subagents", "agent-agent-bg.jsonl");
    appendFileSync(transcript, `${JSON.stringify(TO2_COORDINATOR)}\n${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name: "SubagentHandback", input: { message: finalText(binding, { outcome: "checkpoint", report: "Second checkpoint after the continuation." }) } }] } })}\n`);
    const second = spawnStopHook(ctx, { grants: 0, plant: false });
    assert.equal(second.status, 0, second.stderr); assert.match(second.stderr, /NGHF-CHECKPOINT-RESERVATION-LIVE/u);
    const waitedSecond = wait(waitedFirst.nextAfter);
    assert.equal(waitedSecond.status, "checkpoint", JSON.stringify(waitedSecond));
    assert.ok(Date.parse(waitedSecond.nextAfter) > Date.parse(waitedFirst.nextAfter));
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // C68 D9 (T20, PO tile 2026-11-27): a durable testFirstBriefed marker, carried from the stored binding into the dispatch record, no new gate.
  { id: "NGHF67", name: "C68 T20: a briefed test-first dispatch whose return carries no testFirst block still commits, and its record log note says testFirstBriefed: yes with no RED evidence attested", run: () => itemFixture(({ root, finalized, git }) => {
    assert.equal(finalized.status, "authored-commit-recorded", JSON.stringify(finalized));
    assert.equal(finalized.commit, git("rev-parse", "HEAD"), "no refusal was added: the commit landed");
    assert.equal(finalized.testFirstEvidence, "absent");
    assert.equal(finalized.testFirstBriefed, true);
    const record = JSON.parse(readFileSync(join(root, finalized.record.target), "utf8"));
    assert.match(record.log[1].note, /testFirstBriefed: yes\b/u);
    assert.match(record.log[1].note, /testFirstEvidence: absent/u);
    assert.match(record.log[1].note, /No RED evidence attested for a briefed test-first dispatch/u);
    assert.deepEqual(Object.keys(record).filter((key) => /testFirst/u.test(key)), [], "no new top-level record key: the marker rides in the log note");
  }) },
  { id: "NGHF68", name: "C68 T20: a dispatch that was not briefed for test-first records testFirstBriefed: no and no missing-RED sentence", run: () => fixture(({ root, binding, dependencies, facts }) => {
    const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding) }] } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", result.code);
    assert.equal(result.testFirstBriefed, false);
    assert.match(facts.publishedRecord.log[1].note, /testFirstBriefed: no\b/u);
    assert.doesNotMatch(facts.publishedRecord.log[1].note, /No RED evidence attested for a briefed test-first dispatch/u);
  }) },
  // C71 B2 (W6, measured on the Claude Code Windows greenfield run): 13 of 26 returns were refused because a sibling Goldfish running in the same checkout had written its own RED
  // evidence file. The sibling's file belongs to the sibling's own later host commit: this stop commits only its own path, leaves the file untracked, and names it with its owner.
  // The fixture ignores evidence/ (the Pipeline's own records); only the sibling's RED file is left visible, as it is in a project that does not ignore its capture files.
  { id: "NGHF69", name: "C71 B2 W6: the host commit of one Goldfish leaves the RED evidence file of a live sibling dispatch alone, commits only its own path, and names the file with its owner", run: () => fixture(({ root, binding, dependencies, facts, git }) => {
    const sibling = "NGHF-SIBLING-2", redPath = `evidence/${sibling}-red-evidence.txt`;
    writeFileSync(join(root, redPath), "RED output of the sibling\n");
    const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding) }] } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", JSON.stringify(result));
    assert.deepEqual(result.siblingOwnedPaths, [{ path: redPath, dispatchId: sibling }], "the result names the sibling-owned file it left alone, with the owner");
    assert.deepEqual(git("show", "--name-only", "--format=", facts.lastCommit).split("\n").filter(Boolean).sort(), ["src/change.mjs"], "only this dispatch's own path is committed");
    assert.match(git("status", "--short", "-uall", "--", "evidence"), new RegExp(`^\\?\\? ${redPath}$`, "mu"), "the sibling's file stays untracked for its own host commit");
    assert.deepEqual(facts.publishedRecord.report.changedFiles, ["src/change.mjs"], "the record covers only the claimed path");
  }, "claude", 1, "goldfish-implementor", { sibling: "NGHF-SIBLING-2", gitignore: "/evidence/*\n!/evidence/NGHF-SIBLING-2-red-evidence.txt\n.claude/\n" }) },
  // C71 O (AC-264 binding; PO 2026-11-29, recurring for about 20 candidates): a complete return lands by its own host commit. Measured in candidate 71: a sibling's host commit that moved HEAD between this
  // stop's repository inspection and its registry boundary refused the stop SDC-ROOT / repository-binding-changed (C71-B2), and three complete results handed back `checkpoint` only for an out-of-scope item.
  { id: "NGHF70", name: "C71 O: a sibling commit outside the scope that moves HEAD between the stop's repository inspection and the terminal prepare is looked at again on the moved HEAD, and the host commit lands", run: () => {
    let calls = 0, siblingHead = null;
    itemFixture(({ finalized, git }) => {
      assert.equal(finalized.status, "authored-commit-recorded", JSON.stringify(finalized));
      assert.ok(calls >= 2, `the terminal prepare was repeated on a fresh inspection: ${calls}`);
      assert.equal(git("rev-parse", `${finalized.commit}^`), siblingHead, "the host commit sits on the sibling's commit");
      assert.match(git("log", "-1", "--format=%B", finalized.commit), /Dispatch: CODEX-AC-1 \(goldfish\)/u);
    }, { dependencies: ({ root, git }) => ({ prepareTerminal: (request) => {
      calls += 1;
      // The registry refuses the repository this attempt inspected: the sibling's commit moved HEAD after the inspection (the refusal C71-B2 met), before any boundary opened.
      if (calls === 1) { writeFileSync(join(root, "src/sibling.mjs"), "export const sibling=1;\n"); git("add", "--", "src/sibling.mjs"); git("commit", "-qm", "sibling host commit", "--", "src/sibling.mjs"); siblingHead = git("rev-parse", "HEAD");
        throw Object.assign(new Error("repository binding changed"), { code: "SDC-ROOT", reason: "repository-binding-changed" }); }
      return prepareNativeGoldfishAuthorityTerminal(request);
    } }) });
  } },
  { id: "NGHF71", name: "C71 O: a HEAD advance that touches the dispatch's allowed path or a briefed check file is not looked at again: the stop is refused SDC-ROOT as before, nothing is committed", run: () => {
    for (const touched of ["src/change.mjs", "src/change.test.mjs"]) {
      let calls = 0, headBefore = null;
      itemFixture(({ finalized, git }) => {
        assert.equal(finalized.code, "SDC-ROOT", `${touched}: ${JSON.stringify(finalized)}`);
        assert.equal(finalized.stage, "authority-terminal-prepare");
        assert.equal(calls, 1, `${touched}: the terminal prepare ran once, no repeat for an advance that touches the scope`);
        assert.equal(finalized.commit ?? null, null, "no host commit was made");
        assert.equal(git("rev-parse", "HEAD"), headBefore, "HEAD is the advance and nothing was added to it");
      }, { dependencies: ({ root, git }) => ({ prepareTerminal: () => {
        calls += 1;
        // The advance is made with a content other than the Goldfish's own change, and the Goldfish's working-tree content is put back afterwards.
        const own = readFileSync(join(root, "src/change.mjs"), "utf8");
        writeFileSync(join(root, touched), "// advanced by another commit\n"); git("add", "--", touched); git("commit", "-qm", "advance inside the scope", "--", touched); headBefore = git("rev-parse", "HEAD");
        writeFileSync(join(root, "src/change.mjs"), own);
        throw Object.assign(new Error("repository binding changed"), { code: "SDC-ROOT", reason: "repository-binding-changed" });
      } }) });
    }
  } },
  { id: "NGHF72", name: "C71 O: a succeeded return with an out-of-scope follow-up commits like any success; the follow-ups travel in the result and in the committed record, one log entry each, never in a second key", run: () => fixture(({ root, binding, dependencies, facts, git }) => {
    const followUps = ["Brief the hook's one-line text separately (plugins/pipeline-core/hooks/native-goldfish-host.mjs).", "two\nlines  and a   run of spaces", "   ", "third"];
    const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding, { followUps }) }] } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", JSON.stringify(result));
    assert.equal(facts.commits, 1);
    assert.equal(result.commit, git("rev-parse", "HEAD"));
    assert.deepEqual(git("show", "--name-only", "--format=", result.commit).split("\n").filter(Boolean), ["src/change.mjs"], "a follow-up never adds a path to the commit");
    assert.deepEqual(result.followUps, ["Brief the hook's one-line text separately (plugins/pipeline-core/hooks/native-goldfish-host.mjs).", "two lines and a run of spaces", "third"], "normalized to one line each; a blank entry is dropped");
    assert.deepEqual(facts.publishedRecord.log.slice(2), result.followUps.map((note) => ({ phase: "host-follow-up", toolUseCount: 1, note })));
    assert.deepEqual(Object.keys(facts.publishedRecord).filter((key) => /follow/iu.test(key)), [], "no new record key: the follow-ups ride in the log");
    // a return without the key leaves the record exactly as before
    assert.equal(facts.publishedRecord.log.slice(0, 2).map((entry) => entry.phase).join(), "host-dispatch-prepared,host-return-observed");
  }) },
  // NGHF73-NGHF74 -- C72 W4-S3 item 7a (AC-264 fresh bounded attempt): a stop that does not commit keeps its hand-back in the dispatch's existing stop-failure record, so land-wave can read it.
  { id: "NGHF73", name: "C72 W4-S3 7a: a refused stop records the hand-back text in its existing stop-failure record (private file, bounded), the hint reader never shows it, and the recorded-hand-back reader is bound to the dispatch and the attempt", run: () => fixture(({ root, commonDir, binding, dependencies, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    writeFileSync(join(root, "src/extra.mjs"), "export const extra=1;\n");
    const text = finalText(binding);
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, text) }, dependencies);
    assert.equal(failed.code, "NATIVE-HOST-COMMIT-PATH-MISMATCH", JSON.stringify(failed));
    const entries = diagEntries(commonDir);
    assert.equal(entries.length, 1, "the hand-back rides in the existing record: no new file");
    const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), entries[0]), "utf8"));
    assert.equal(recorded.handback, text);
    assert.equal(recorded.schema, "pipeline.native-goldfish-host-stop-failure.v1", "the record keeps its schema");
    if (process.platform !== "win32") assert.equal(statSync(join(diagDir(commonDir), entries[0])).mode & 0o777, 0o600, "private-state assurance is unchanged");
    assert.equal(readNativeGoldfishStopFailure({ commonDir }).handback, undefined, "the stop hint never carries the text");
    const epoch = new Date(0).toISOString();
    assert.equal(readNativeGoldfishStopHandback({ commonDir, dispatchId: binding.dispatchId, after: epoch }), text);
    assert.equal(readNativeGoldfishStopHandback({ commonDir, dispatchId: "NGHF-OTHER", after: epoch }), null, "another dispatch's record never answers");
    assert.equal(readNativeGoldfishStopHandback({ commonDir, dispatchId: binding.dispatchId, after: new Date(Date.now() + 3_600_000).toISOString() }), null, "an earlier attempt's record never answers a later one");
    assert.equal(readNativeGoldfishStopHandback({ commonDir: join(root, "nowhere"), dispatchId: binding.dispatchId, after: epoch }), null);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF74", name: "C72 W4-S3 7a: a hand-back above the bound is not stored (the record keeps its code and reads as before; a checkpoint writes no record at all, NGHF17)", run: () => fixture(({ root, commonDir, binding, dependencies, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    writeFileSync(join(root, "src/extra.mjs"), "export const extra=1;\n");
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding, { report: "r".repeat(60_000) })) }, dependencies);
    assert.equal(failed.status === "recovery-required" || failed.status === "refused" || failed.status === "failed" || typeof failed.code === "string", true, JSON.stringify(failed));
    for (const entry of diagEntries(commonDir)) assert.equal("handback" in JSON.parse(readFileSync(join(diagDir(commonDir), entry), "utf8")), false, "an oversize text is never stored");
    assert.equal(readNativeGoldfishStopHandback({ commonDir, dispatchId: binding.dispatchId, after: new Date(0).toISOString() }), null);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF75", name: "C72 W4-S3 item 1: through the real finalizer a succeeded return commits its own ignored RED evidence file with the claimed change, the record stays claim-only, and another dispatch's ignored file is left alone", run: () => fixture(({ root, binding, dependencies, facts, git }) => {
    const own = `evidence/${binding.dispatchId}-red-evidence.txt`;
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, own), "RED output of this dispatch\n");
    writeFileSync(join(root, "evidence", "NGHF-OTHER-red-evidence.txt"), "RED output of another dispatch\n");
    const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
      tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text: finalText(binding) }] } };
    const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
    assert.equal(result.status, "authored-commit-recorded", JSON.stringify(result));
    assert.deepEqual(git("show", "--name-only", "--format=", facts.lastCommit).split("\n").filter(Boolean).sort(), [own, "src/change.mjs"].sort(), "the claimed path and the own evidence file, nothing else");
    assert.equal(git("ls-files", "evidence"), own, "no other ignored file was staged");
    assert.deepEqual(facts.publishedRecord.report.changedFiles, ["src/change.mjs"], "the record covers only the claimed path");
  }) },
  // NGHF76 -- C72 W5-B item 7a, the checkpoint half (AC-264 closest accepted criterion): a checkpoint writes no stop-failure record (NGHF17/17b/18/64), so its bounded hand-back rides in the
  // EXISTING stop-outcome record; the general reader never returns the text, a dedicated reader is bound to the dispatch and the attempt.
  { id: "NGHF76", name: "C72 W5-B 7a: through the real SubagentStop hook a checkpoint keeps its hand-back in its existing stop-outcome record (private, no new file, no stop-failure record, no commit); only a contract naming the dispatch, within the bound, of a checkpoint is stored", run: () => fixture((ctx) => {
    const { root, commonDir, binding, facts } = ctx;
    const run = spawnStopHook(ctx, { grants: 0 });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /NGHF-CHECKPOINT-RESERVATION-LIVE/u);
    const entries = diagEntries(commonDir);
    assert.deepEqual(entries.filter((name) => name.startsWith("stop-failure-")), [], "a checkpoint still writes no stop-failure record");
    const outcomes = entries.filter((name) => name.startsWith("stop-outcome-"));
    assert.equal(outcomes.length, 1, "the hand-back rides in the existing record: one file");
    const expected = finalText(binding, { outcome: "checkpoint", report: "Budget reached; continuation card follows." });
    const stored = JSON.parse(readFileSync(join(diagDir(commonDir), outcomes[0]), "utf8"));
    assert.equal(stored.handback, expected);
    assert.equal(stored.status, "checkpoint-recorded");
    if (process.platform !== "win32") assert.equal(statSync(join(diagDir(commonDir), outcomes[0])).mode & 0o777, 0o600, "private-state assurance is unchanged");
    assert.equal(facts.commits, 0, "a checkpoint commits nothing");
    const epoch = new Date(0).toISOString();
    assert.equal("handback" in stopOutcomeExports.readNativeGoldfishStopOutcome({ commonDir, dispatchId: binding.dispatchId, after: epoch }), false, "the general reader never hands the text to its other consumers");
    assert.equal(stopOutcomeExports.readNativeGoldfishStopOutcomeHandback({ commonDir, dispatchId: binding.dispatchId, after: epoch }), expected);
    assert.equal(stopOutcomeExports.readNativeGoldfishStopOutcomeHandback({ commonDir, dispatchId: "NGHF-OTHER", after: epoch }), null, "another dispatch never answers");
    assert.equal(stopOutcomeExports.readNativeGoldfishStopOutcomeHandback({ commonDir, dispatchId: binding.dispatchId, after: new Date(Date.now() + 3_600_000).toISOString() }), null, "an earlier attempt never answers a later one");
    // The writer's own bounds, each on its own dispatch id so the files are separate.
    const checkpoint = { status: "checkpoint-recorded", code: "NGHF-CHECKPOINT-RESERVATION-LIVE" };
    const write = (dispatchId, handback, result = checkpoint) => {
      writeNativeGoldfishStopOutcome({ commonDir, dispatchId, result, message: "fixture", handback });
      return stopOutcomeExports.readNativeGoldfishStopOutcomeHandback({ commonDir, dispatchId, after: epoch });
    };
    assert.equal(write("NGHF76-A", finalText({ ...binding, dispatchId: "NGHF76-OTHER" })), null, "a contract naming another dispatch is not stored");
    assert.equal(write("NGHF76-B", finalText({ ...binding, dispatchId: "NGHF76-B" }, { outcome: "checkpoint", report: "r".repeat(60_000) })), null, "a text above 16 KiB is not stored");
    assert.equal(write("NGHF76-C", "not a contract"), null, "a text that is not the contract is not stored");
    const own = finalText({ ...binding, dispatchId: "NGHF76-D" }, { outcome: "checkpoint" });
    assert.equal(write("NGHF76-D", own, { status: "recovery-required", code: "NATIVE-HOST-COMMIT-PATH-MISMATCH" }), null, "only a checkpoint outcome keeps a hand-back (a failed stop has its stop-failure record)");
    assert.equal(write("NGHF76-E", [42, own.replace("NGHF76-D", "NGHF76-E")]), own.replace("NGHF76-D", "NGHF76-E"), "the first valid candidate counts");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // NGHF77-NGHF80 -- C73 G1 (AC-264 closest accepted criterion; CX14b, CX14d, CX14a): a Codex stop that does not commit leaves a record with its cause and its hand-back, on EVERY branch.
  // The Codex route set no `diagnostic.stop`, so no failure after a good pending read (invalid return, admission, commit exception) wrote a stop-failure record, and an unreadable
  // pending state returned silently; the recover plan then said "the stop left no diagnostic". Journeys run through the real SubagentStop hook process with a Codex-shaped stop input.
  { id: "NGHF77", name: "C73 G1 CX14b: through the real Codex hook a stop that does not commit leaves a stop-failure record (cause, hand-back) and a stop outcome, and the wait answers stop-failed with the one recovery line", run: () => fixture((ctx) => {
    const { root, commonDir, binding } = ctx;
    writeFileSync(join(root, "src/extra.mjs"), "export const extra=1;\n");
    const text = finalText(binding), run = spawnStopHook(ctx, { runner: "codex", plant: false, over: codexStop(text) });
    assert.equal(run.status, 0, run.stderr);
    const records = diagEntries(commonDir).filter((name) => name.startsWith("stop-failure-"));
    assert.equal(records.length, 1, `one record: ${diagEntries(commonDir)} / ${run.stderr}`);
    const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), records[0]), "utf8"));
    assert.equal(recorded.dispatchId, binding.dispatchId);
    assert.match(recorded.code, /PATH-MISMATCH/u);
    assert.equal(recorded.handback, text, "the hand-back rides in the record (CX14c, B1)");
    assert.match(run.stderr, /PATH-MISMATCH/u);
    let t = 0;
    const waited = waitForHostCommit({ root, dispatch: binding.dispatchId, after: new Date(0).toISOString(), timeoutSeconds: 1 }, { commonDir, now: () => t, pause: (ms) => { t += ms; } });
    assert.equal(waited.result.status, "stop-failed", JSON.stringify(waited.result));
    assert.match(waited.result.recovery, /goldfish-host-commit-recover\.mjs' plan --root /u);
  }, "codex", 2) },
  { id: "NGHF78", name: "C73 G1 CX14d: a marked Codex stop whose pending state cannot be read leaves a record with the read cause, the dispatch id and the hand-back (and a stop outcome); an unmarked stop leaves nothing", run: () => fixture((ctx) => {
    const { commonDir, binding } = ctx, text = finalText(binding);
    const run = spawnStopHook(ctx, { runner: "codex", plant: false, over: codexStop(text, { agent_id: "agent-unbound" }) });
    assert.equal(run.status, 0, run.stderr);
    const records = diagEntries(commonDir).filter((name) => name.startsWith("stop-failure-"));
    assert.equal(records.length, 1, `${diagEntries(commonDir)} / ${run.stderr}`);
    const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), records[0]), "utf8"));
    assert.deepEqual([recorded.code, recorded.dispatchId, recorded.handback], ["NGHF-PENDING-UNAVAILABLE", binding.dispatchId, text]);
    assert.match(recorded.reason, /^NGHS-CODEX-/u, "the cause of the unreadable state is named");
    assert.equal(diagEntries(commonDir).filter((name) => name.startsWith("stop-outcome-")).length, 1, "the waiter finds the stop");
    const before = diagEntries(commonDir).join();
    assert.equal(spawnStopHook(ctx, { runner: "codex", plant: false, over: codexStop("Done, nothing to hand back.", { agent_id: "agent-other" }) }).status, 0);
    assert.equal(diagEntries(commonDir).join(), before, "an unmarked worker stop leaves nothing");
  }, "codex", 2) },
  { id: "NGHF79", name: "C73 G1 CX14d: a replayed Codex stop after the committed one (its pending state is consumed) leaves no stop-failure record and does not change the committed stop outcome", run: () => fixture((ctx) => {
    const { root, commonDir, binding, dependencies } = ctx, text = finalText(binding);
    const done = finalizeNativeGoldfishHostReturn({ runner: "codex", root, input: codexStop(text) }, dependencies);
    assert.equal(done.status, "authored-commit-recorded", JSON.stringify(done));
    writeNativeGoldfishStopOutcome({ commonDir, dispatchId: binding.dispatchId, result: done, message: "committed" });
    const outcome = () => stopOutcomeExports.readNativeGoldfishStopOutcome({ commonDir, dispatchId: binding.dispatchId, after: new Date(0).toISOString() });
    const first = outcome();
    assert.equal(spawnStopHook(ctx, { runner: "codex", plant: false, over: codexStop(text) }).status, 0);
    assert.deepEqual(diagEntries(commonDir).filter((name) => name.startsWith("stop-failure-")), [], "a replay is no failure");
    assert.deepEqual(outcome(), first);
    assert.equal(first.status, "authored-commit-recorded");
  }, "codex", 2) },
  { id: "NGHF80", name: "C73 G1 CX14d: the pointer-briefing stop (NGHF-BRIEFING-FILE-CHANGED) leaves a stop-failure record through the one exported writer, and the hook calls it on that branch", run: () => fixture(({ commonDir, binding }) => {
    assert.equal(typeof finalizerExports.recordUnresolvedNativeGoldfishStop, "function");
    const text = finalText(binding);
    finalizerExports.recordUnresolvedNativeGoldfishStop({ commonDir, input: codexStop(text), dispatchId: binding.dispatchId, result: { status: "recovery-required", code: "NGHF-BRIEFING-FILE-CHANGED" }, reason: "briefing-file-changed" });
    const [name] = diagEntries(commonDir).filter((entry) => entry.startsWith("stop-failure-"));
    const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), name), "utf8"));
    assert.deepEqual([recorded.code, recorded.dispatchId, recorded.reason, recorded.handback], ["NGHF-BRIEFING-FILE-CHANGED", binding.dispatchId, "briefing-file-changed", text]);
    const hook = readFileSync(hookScript, "utf8"), branch = hook.slice(hook.indexOf("if (changedBriefing)"), hook.indexOf("else try {"));
    assert.match(branch, /recordUnresolvedNativeGoldfishStop\(/u, "the hook's changed-briefing branch records the stop");
  }, "codex", 2) },
  // NGHF81 -- C73 G12a (AC-264 closest accepted criterion; G3): the registry's own reason `<producer>:namespace-drift` carries a colon, and the slug filter cut it to null,
  // so the stop-failure record of a drifted namespace named no cause. A colon is part of the slug alphabet; a path, a space or an upper-case message still is not.
  { id: "NGHF81", name: "C73 G12a (3): a refusal whose reason is `native-goldfish:namespace-drift` keeps its reason in the stop result and in the stop-failure record; a message-shaped reason is still dropped", run: () => fixture(({ root, commonDir, binding, dependencies, facts, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const drifted = { ...dependencies, prepareTerminal: () => { throw Object.assign(new Error("native-goldfish:namespace-drift"), { code: "SDC-AUTHORITY-CAS", reason: "native-goldfish:namespace-drift" }); } };
    const failed = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, drifted);
    assert.equal(failed.code, "SDC-AUTHORITY-CAS", JSON.stringify(failed));
    assert.equal(failed.stage, "authority-terminal-prepare");
    assert.equal(failed.causeReason, "native-goldfish:namespace-drift", "the colon stays in the reason");
    assert.equal(facts.commits, 0);
    const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), diagEntries(commonDir).find((name) => name.startsWith("stop-failure-"))), "utf8"));
    assert.equal(recorded.reason, "native-goldfish:namespace-drift", "the stop-failure record names the cause");
    const messy = { ...dependencies, prepareTerminal: () => { throw Object.assign(new Error("x"), { code: "SDC-AUTHORITY-CAS", reason: "Not A Slug: a message with spaces" }); } };
    const dropped = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, messy);
    assert.equal(dropped.code, "SDC-AUTHORITY-CAS", JSON.stringify(dropped));
    assert.equal(dropped.causeReason, null, "a message-shaped reason is still dropped");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // NGHF82 -- C75 AM (AC-264 closest accepted criterion; PO tile 2026-12-03): a stop whose host commit does not land because of a drift names the cause in its result AND its stop-failure record
  // (a closed `drift` record, read back by the hook reader); a transient cause (an index.lock) is retried within the bound and lands when it clears; a cause nobody will clear is refused at once.
  { id: "NGHF82", name: "C75 AM: a held index.lock is retried 3 times and recorded as index-locked; a staged stray is recorded without a retry; a lock that clears on the second attempt lands the commit", run: () => fixture(({ root, commonDir, binding, dependencies, facts, git, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const lock = join(root, ".git", "index.lock"), sleeps = [];
    let onSleep = () => {};
    const seamed = { ...dependencies, lockWait: { sleep: (ms) => { sleeps.push(ms); onSleep(); }, random: () => 0.5 } };
    const stop = () => finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, seamed);
    writeFileSync(lock, "");
    const held = stop();
    assert.equal(held.code, "NATIVE-HOST-COMMIT-DRIFT", JSON.stringify(held));
    assert.equal(held.drift.cause, "index-locked");
    assert.equal(held.drift.attempts, 3);
    assert.equal(sleeps.length, 2, "three attempts, two waits");
    assert.equal(facts.commits, 0);
    const recorded = JSON.parse(readFileSync(join(diagDir(commonDir), diagEntries(commonDir).find((name) => name.startsWith("stop-failure-"))), "utf8"));
    assert.deepEqual(recorded.drift, held.drift, "the stop-failure record carries the cause");
    assert.equal(readNativeGoldfishStopFailure({ commonDir }).drift.cause, "index-locked", "the hook reader returns it");
    assert.equal(JSON.stringify(recorded).includes(root), false);
    // A staged stray nobody owns: named, not retried.
    rmSync(lock);
    writeFileSync(join(root, "src/stray.mjs"), "export const stray=1;\n");
    git("add", "src/stray.mjs");
    sleeps.length = 0;
    const stray = stop();
    assert.equal(stray.code, "NATIVE-HOST-COMMIT-DRIFT", JSON.stringify(stray));
    assert.deepEqual([stray.drift.cause, stray.drift.paths, stray.drift.attempts, sleeps.length], ["index-staged-foreign", ["src/stray.mjs"], 1, 0]);
    assert.equal(readNativeGoldfishStopFailure({ commonDir }).drift.cause, "index-staged-foreign");
    // A lock that clears during the first wait: the second attempt admits and the commit lands.
    git("reset", "-q", "--", "src/stray.mjs");
    rmSync(join(root, "src/stray.mjs"));
    writeFileSync(lock, "");
    sleeps.length = 0;
    onSleep = () => rmSync(lock, { force: true });
    const landed = stop();
    assert.equal(landed.status, "authored-commit-recorded", JSON.stringify(landed));
    assert.equal(sleeps.length, 1);
    assert.equal(facts.commits, 1);
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  // NGHF83 -- C75 AM: the retry of a commit attempt re-admits. A lock that takes the add (nothing staged) clears during the wait because a sibling's host commit landed on disjoint paths and moved HEAD:
  // the second attempt must admit against the moved HEAD (a stale admission would end in PRIOR-ADMISSION-DRIFT with no cause) and commit on it, beside the sibling's commit.
  { id: "NGHF83", name: "C75 AM: a commit-stage retry re-admits against the HEAD a sibling's commit moved during the wait, and lands on it", run: () => fixture(({ root, binding, dependencies, facts, git, writeMeta, stopInput }) => {
    writeMeta("agent-bg", { spawnDepth: 1, agentType: "goldfish-implementor", toolUseId: "tool-claude" });
    const lock = join(root, ".git", "index.lock"), sleeps = [];
    let calls = 0;
    const seamed = { ...dependencies,
      commit: (request) => { calls += 1; if (calls === 1) writeFileSync(lock, ""); return dependencies.commit(request); },
      lockWait: { random: () => 0.5, sleep: (ms) => { sleeps.push(ms); rmSync(lock, { force: true }); writeFileSync(join(root, "src/sibling.mjs"), "export const s=1;\n"); git("add", "src/sibling.mjs"); git("commit", "-qm", "sibling host commit"); } } };
    const done = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: stopInput(binding, finalText(binding)) }, seamed);
    assert.equal(done.status, "authored-commit-recorded", JSON.stringify(done));
    assert.equal(calls, 2, "the first commit call failed at the add, the second landed");
    assert.equal(sleeps.length, 1);
    assert.equal(git("show", "--name-only", "--format=", "HEAD"), "src/change.mjs");
    assert.equal(git("show", "--name-only", "--format=", "HEAD~1"), "src/sibling.mjs", "the sibling's commit is the parent: this one was made on the moved HEAD");
  }, "claude", 1, "goldfish-implementor", { background: true }) },
  { id: "NGHF84", name: "C76 FU2: the stop notice names the host-commit drift cause, attempts and sibling (with the wait advice) when the stop-failure record carries a valid drift record; no or a malformed record leaves the notice unchanged", run: () => {
    const head = "a".repeat(40);
    const failure = (drift) => ({ code: "NGHF-COMMIT-FAILED", dispatchId: "D-FU2", ...(drift === undefined ? {} : { drift }) });
    const plain = nativeGoldfishHookMessage(null, { stopFailure: failure() });
    const locked = nativeGoldfishHookMessage(null, { stopFailure: failure({ cause: "index-locked", paths: [], headExpected: head, headObserved: head, attempts: 3 }) });
    assert.ok(locked.startsWith(plain), "the existing notice text stays; the sentence is appended");
    assert.match(locked, /Host commit drift: cause index-locked, attempts 3\./u);
    assert.doesNotMatch(locked, /sibling/u);
    const staged = nativeGoldfishHookMessage(null, { stopFailure: failure({ cause: "index-staged-foreign", paths: ["src/x.mjs"], sibling: "D-SIB-1", attempts: 2 }) });
    assert.match(staged, /cause index-staged-foreign, sibling dispatch D-SIB-1, attempts 2\./u);
    assert.match(staged, /Wait for the stop of sibling dispatch D-SIB-1 and rerun wait-host-commit \(.*--dispatch D-SIB-1 --after .*\) before recovering\./u);
    assert.doesNotMatch(staged, /src\/x\.mjs/u, "no path is printed in the notice");
    const withRoot = nativeGoldfishHookMessage(null, { root: "/project/root", stopFailure: failure({ cause: "index-staged-foreign", paths: [], sibling: "D-SIB-1", attempts: 2 }) });
    assert.match(withRoot, /wait-host-commit\.mjs' --root '\/project\/root' --dispatch D-SIB-1 --after /u, "with a root the advice carries the real wait command");
    const unknown = nativeGoldfishHookMessage(null, { stopFailure: failure({ cause: "unknown", paths: [], attempts: 1 }) });
    assert.match(unknown, /Host commit drift: cause unknown, attempts 1\./u);
    assert.doesNotMatch(unknown, /Wait for the stop/u);
    for (const bad of [{ cause: "made-up", attempts: 1 }, "index-locked", [], null]) {
      assert.equal(nativeGoldfishHookMessage(null, { stopFailure: failure(bad) }), plain, JSON.stringify(bad));
    }
  } },
  { id: "NGHF85", name: "GF16-4: typed noOp true return on clean tree records read-only-completed without creating a commit or leaving pending drift (Claude and Codex)", run: () => {
    for (const [runner, version, makeInput] of [
      ["claude", 1, (b, text) => ({ hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude", tool_input: { subagent_type: b.role, prompt: "marked" }, tool_response: { status: "completed", resolvedModel: b.model, content: [{ type: "text", text }] } })],
      ["codex", 2, (_b, text) => codexStop(text)],
    ]) {
      fixture(({ root, commonDir, binding, dependencies, facts, git }) => {
        git("checkout", "--", "src/change.mjs");
        const headBefore = git("rev-parse", "HEAD");
        const text = finalText(binding, { changedPaths: [], noOp: true, report: "No changes needed; already present." });
        const result = finalizeNativeGoldfishHostReturn({ runner, root, input: makeInput(binding, text) }, dependencies);
        assert.equal(result.status, "no-op-recorded", JSON.stringify(result));
        assert.equal(result.code, "NGHF-NOOP-RECORDED");
        assert.equal(result.noOp, true);
        assert.equal(result.commit, null);
        assert.equal(facts.commits, 0);
        assert.equal(git("rev-parse", "HEAD"), headBefore);
        assert.equal(facts.publishedRecord?.outcome, "read-only-completed");
        assert.equal(facts.publishedRecord?.outcomeClassification?.kind, "read-only");
        assert.deepEqual(facts.publishedRecord?.commits, []);
        assert.deepEqual(facts.publishedRecord?.report?.changedFiles, []);
        assert.equal(privateEntries(commonDir, "authority-terminal-").length, 1);
      }, runner, version);
    }
  } },
  { id: "NGHF86", name: "GF16-4: claiming noOp true with actual working-tree changes is strictly refused with path mismatch", run: () => fixture(({ root, binding, dependencies, facts, git, stopInput }) => {
    const headBefore = git("rev-parse", "HEAD");
    const text = finalText(binding, { changedPaths: [], noOp: true, report: "Claimed no-op." });
    const refused = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input: { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude", tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" }, tool_response: { status: "completed", resolvedModel: binding.model, content: [{ type: "text", text }] } } }, dependencies);
    assert.equal(refused.code, "NATIVE-HOST-COMMIT-PATH-MISMATCH", JSON.stringify(refused));
    assert.equal(facts.commits, 0);
    assert.equal(git("rev-parse", "HEAD"), headBefore);
  }, "claude") },
  { id: "NGHF87", name: "GF16-5: terminal Codex pending state on disk does not cause native-configured-route-stale after HEAD moves", run: () => fixture(({ root, binding, dependencies, git }) => {
    const text = finalText(binding);
    const done = finalizeNativeGoldfishHostReturn({ runner: "codex", root, input: codexStop(text) }, dependencies);
    assert.equal(done.status, "authored-commit-recorded", JSON.stringify(done));
    writeFileSync(join(root, "src/later.mjs"), "export const later = 1;\n");
    git("add", "src/later.mjs");
    git("commit", "-qm", "later advance after codex finished");
    const repo = inspectSignedDescriptorCustodyRepository(root);
    assert.doesNotThrow(() => withSessionAuthorityBoundary({ repository: repo }, () => "ok"));
  }, "codex", 2) },
  { id: "NGHF88", name: "GF16-23/37: codex-native-dispatch-prepare diagnoses unborn HEAD and sandbox EPERM cleanly", run: () => {
    const unborn = fixtureRoot("codex-unborn-");
    try {
      execFileSync("git", ["-C", unborn, "init", "-q"]);
      mkdirSync(join(unborn, ".claude"), { recursive: true });
      mkdirSync(join(unborn, "scratch"), { recursive: true });
      writeFileSync(join(unborn, ".claude/pipeline.yaml"), "schema: pipeline.manifest.v0\n");
      const ctrl = createGovernanceScopeController({ hostStateRoot: join(unborn, "fixture-host") });
      const plan = ctrl.planDecision({ rootDir: unborn, decision: "enroll", by: "test" });
      ctrl.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
      writeFileSync(join(unborn, "scratch/b.md"), "briefing\n");
      const emptyRes = prepareCodexNativeDispatch({ root: unborn, briefing: "scratch/b.md", env: { ...process.env, CODEX_THREAD_ID: "thread-unborn" } });
      assert.equal(emptyRes.status, "rejected", JSON.stringify(emptyRes));
      assert.equal(emptyRes.code, "CODEX-PREPARE-UNBORN-HEAD", JSON.stringify(emptyRes));
    } finally { rmSync(unborn, { recursive: true, force: true }); }
    fixture(({ root, binding }) => {
      mkdirSync(join(root, "scratch"), { recursive: true });
      const briefingText = `Goldfish task\n<!-- pipeline-native-goldfish-host-commit:v2\n${JSON.stringify({ ...binding, dispatchId: "NGHF-EPERM-1" })}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}`;
      writeFileSync(join(root, "scratch/b.md"), briefingText);
      const epermRes = prepareCodexNativeDispatch({ root, briefing: "scratch/b.md", env: { ...process.env, CODEX_THREAD_ID: "thread-eperm" },
        spawn: () => ({ status: null, error: Object.assign(new Error("spawnSync EPERM"), { code: "EPERM" }) }) });
      assert.equal(epermRes.status, "rejected", JSON.stringify(epermRes));
      assert.equal(epermRes.code, "CODEX-PREPARE-SANDBOX-EPERM", JSON.stringify(epermRes));
    }, "codex", 2);
  } },
  { id: "NGHF89", name: "GF17-10: absent or red-harness-error testFirst on succeeded outcome emits non-blocking testFirstWarning; attested does not", run: () => {
    const runCase = (testFirst, plant) => fixture(({ root, binding, dependencies, facts }) => {
      if (plant !== null) writeFileSync(join(root, "evidence/red-run.txt"), plant);
      const text = finalText(binding, testFirst === undefined ? {} : { testFirst });
      const input = { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: "session-claude",
        tool_use_id: "tool-claude", tool_input: { subagent_type: binding.role, prompt: "marked" },
        tool_response: { status: "completed", resolvedModel: binding.model, modelsUsed: [binding.model], content: [{ type: "text", text }] } };
      const result = finalizeNativeGoldfishHostReturn({ runner: "claude", root, input }, dependencies);
      return { result, record: facts.publishedRecord };
    });
    const absent = runCase(undefined, null);
    assert.equal(absent.result.status, "authored-commit-recorded");
    assert.equal(absent.result.testFirstWarning, "RED test-first evidence was absent or failed in the test harness; review before Critic");
    assert.deepEqual(Object.keys(absent.record).filter((k) => /testFirst/u.test(k)), []);

    const harnessErr = runCase(TF_BLOCK, "ReferenceError: require is not defined in ES module scope\n");
    assert.equal(harnessErr.result.status, "authored-commit-recorded");
    assert.equal(harnessErr.result.testFirstEvidence, "red-harness-error");
    assert.equal(harnessErr.result.testFirstWarning, "RED test-first evidence was absent or failed in the test harness; review before Critic");

    const attested = runCase(TF_BLOCK, "not ok 1\nAssertionError: expected 1\n");
    assert.equal(attested.result.status, "authored-commit-recorded");
    assert.equal(attested.result.testFirstEvidence, "attested");
    assert.equal(attested.result.testFirstWarning, undefined);
  } },
  testFirstCase("NGHF90", "AGY18-P1-4: greenfield ERR_MODULE_NOT_FOUND / Cannot find module is attested, not red-harness-error", { testFirst: TF_BLOCK,
    plant: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/repo/src/new.mjs'\n", expected: "attested" }),
  { id: "NGHF91", name: "C113: Codex SubagentStop checkpoint (outcome checkpoint, changedPaths []) settles as checkpoint-recorded with no stop-failure, wait-host-commit returns checkpoint, and a later succeeded stop still commits", run: () => fixture((ctx) => {
    const { root, commonDir, binding, dependencies, facts } = ctx;
    const checkpointText = finalText(binding, { outcome: "checkpoint", report: "Continuation card: stopped before edits.", changedPaths: [] });
    const run = spawnStopHook(ctx, { runner: "codex", plant: false, over: codexStop(checkpointText) });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /NGHF-CHECKPOINT-RESERVATION-LIVE/u);
    assert.deepEqual(diagEntries(commonDir).filter((name) => name.startsWith("stop-failure-")), [], "a Codex checkpoint writes no stop-failure record");
    const epoch = new Date(0).toISOString();
    assert.equal(stopOutcomeExports.readNativeGoldfishStopOutcomeHandback({ commonDir, dispatchId: binding.dispatchId, after: epoch }), checkpointText);
    assert.equal(facts.commits, 0, "a checkpoint commits nothing");
    let t = 0;
    const waited = waitForHostCommit({ root, dispatch: binding.dispatchId, after: epoch, timeoutSeconds: 1 }, { commonDir, now: () => t, pause: (ms) => { t += ms; } });
    assert.equal(waited.exitCode, 0, JSON.stringify(waited));
    assert.equal(waited.result.status, "checkpoint", JSON.stringify(waited.result));
    const done = finalizeNativeGoldfishHostReturn({ runner: "codex", root, input: codexStop(finalText(binding)) }, dependencies);
    assert.equal(done.status, "authored-commit-recorded", JSON.stringify(done));
  }, "codex", 2) },
];

const fd =process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases, fd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });

for (const item of cases) item.run();
process.stdout.write(`${cases.length} native Goldfish host-finalizer cases passed\n`);
