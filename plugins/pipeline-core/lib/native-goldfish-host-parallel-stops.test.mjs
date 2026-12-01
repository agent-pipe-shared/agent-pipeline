// SPDX-License-Identifier: SUL-1.0
// C73 G12a (AC-264 closest accepted criterion; PO 2026-11-30 "parallelization was partly broken in the runners"): parallel native Goldfish stops survive a registry lock that stays held
// past one stop's wait budget. Measured live: 8 stops in parallel, one terminal release ran out of its lock wait AFTER its host commit had landed
// (NGHF-AUTHORITY-TERMINAL-RELEASE-EXCEPTION, registry-lock-held), the native namespace then drifted (its post-commit observation file is outside the registry baseline while the
// member is still armed) and every later stop and every new dispatch failed SDC-AUTHORITY-CAS (native-goldfish:namespace-drift) until each dispatch was recovered by hand.
// The journeys below run REAL stops in their own processes; the cases pin: a lost release is finished by the next reader (no drift, no hand recovery), a CAS miss of the terminal
// prepare is looked at again on a fresh read, and the heal texts name the targeted repair before the registry-wide heal.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readdirSync, unlinkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { devNull } from "node:os";
import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { NATIVE_GOLDFISH_HOST_DIRECTIVE } from "./native-goldfish-host-return.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { prepareApprovedItemCourseFixture, nativeContractFixtureParent } from "./test-item-approved-course-fixture.mjs";
import { initializeSessionAuthorityRegistry } from "./session-authority-registry.mjs";
import { createSessionAuthorityParticipantPorts } from "./session-authority-observers.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { createControlledMethodRuntimeFixture } from "./session-requester-bridge.mjs";
import { releasePendingIsFinishable } from "./native-goldfish-stop-outcome.mjs";
import * as registry from "./session-authority-registry.mjs";
import * as nativeState from "./native-goldfish-host-state.mjs";

const prepareNativeGoldfishAuthorityTerminal = (...args) => nativeState.prepareNativeGoldfishAuthorityTerminal(...args);

const FILES = ["change", "second", "third", "fourth", "fifth"];
const CRITERIA = [["AC-2", "second"], ["AC-3", "third"], ["AC-4", "fourth"], ["AC-5", "fifth"]];
const criticDecision = { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
  diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" };
const SAR = new URL("../scripts/session-authority-repair.mjs", import.meta.url).pathname;
const git = (root, ...args) => { const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim(); };

function fixture(run) {
  const parent = nativeContractFixtureParent();
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const root = mkdtempSync(join(parent, "native-goldfish-parallel-stops-"));
  const cleanup = () => rmSync(root, { recursive: true, force: true });
  let out;
  try {
    mkdirSync(join(root, "evidence"), { mode: 0o700 });
    assert.equal(spawnSync("git", ["init", "-q", root]).status, 0, "actual Git topology required by the Source authority observer");
    for (const [name, value] of [["user.name", "Fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", devNull]]) assert.equal(spawnSync("git", ["-C", root, "config", name, value]).status, 0);
    assert.equal(spawnSync("git", ["-C", root, "commit", "--allow-empty", "-q", "-m", "fixture"]).status, 0);
    out = run({ root });
  } catch (error) { cleanup(); throw error; }
  if (typeof out?.then === "function") return out.finally(cleanup);
  cleanup();
  return out;
}

/** An enrolled approved item course with five disjoint original criteria and an initialized registry; every stop runs in its own process (no in-process runtime). */
function setup(root) {
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, "fixture-host") }), plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "fixture explicit original course" });
  assert.equal(controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  mkdirSync(join(root, "src"), { recursive: true });
  for (const name of FILES.slice(1)) {
    writeFileSync(join(root, `src/${name}.mjs`), "export const value='expected';\n");
    writeFileSync(join(root, `src/${name}.test.mjs`), `import test from 'node:test';import assert from 'node:assert/strict';import {value} from './${name}.mjs';test('${name} original criterion',()=>assert.equal(value,'expected'));\n`);
  }
  const original = prepareApprovedItemCourseFixture({ root, additionalCriteria: CRITERIA.map(([id]) => ({ id, text: `The independent ${id} dependency returns expected bytes.` })) });
  const repository = inspectSignedDescriptorCustodyRepository(root);
  initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository }));
  const launch = (index, { id = `SLICE-${index}` } = {}) => {
    const file = FILES[index], locator = index === 0 ? original.criterionLocator : original.criterionLocators[CRITERIA[index - 1][0]];
    const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: id, itemId: id, criterionLocator: locator, checks: [{ id: "original-criterion", path: `src/${file}.test.mjs`, dependencies: [`src/${file}.mjs`, `src/${file}.test.mjs`] }] };
    const binding = { schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: id, candidateCommit: original.candidate.commit, candidateTree: original.candidate.tree, runner: "claude",
      role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor", model: "sonnet", effort: "medium", rulesetSha: "c".repeat(64), allowedPaths: [`src/${file}.mjs`], criticDecision, itemDelivery };
    const prompt = `Goldfish briefing\n<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(binding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\nReturn contract follows.\nSlice: ${id}\nWrite scope: src/${file}.mjs\n`;
    const input = { cwd: root, session_id: `session-${id}`, tool_name: "Task", tool_use_id: `tool-${id}`, tool_input: { subagent_type: "pipeline-core:goldfish-implementor", prompt, run_in_background: false } };
    const returned = { ...input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: binding.model, content: [{ type: "text", text: JSON.stringify({
      schema: "pipeline.native-goldfish-host-return.v1", dispatchId: id, candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "Delivered.", changedPaths: [`src/${file}.mjs`] }) }] } };
    return { id, file: `src/${file}.mjs`, content: `export const value='expected'; // ${id} delivered\n`, binding, input, returned };
  };
  return { original, repository, launch };
}

const runCli = (script, args) => { const r = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" }); let json = null; try { json = JSON.parse(r.stdout); } catch { /* reported with the stderr below */ } return { status: r.status, json, text: `${r.stdout.slice(0, 1500)} ${r.stderr.slice(0, 600)}` }; };
const inspectRegistry = (root) => runCli(SAR, ["inspect", "--root", root]);
const registryProblems = (inspect) => (inspect.json?.registry?.producers ?? []).filter((row) => row.status !== "ok");
function armedDispatches(root) {
  const inspected = inspectRegistry(root).json;
  const members = (inspected?.registry?.producers ?? []).filter((row) => row.producerId === "native-goldfish").flatMap((row) => row.inFlightMembers ?? []);
  return members.map((member) => (inspected.reservations ?? []).find((row) => row.bindingSha256 === member.bindingSha256)?.dispatchId ?? `unmapped:${member.memberId}`).sort();
}

/** One real stop in its own process: own controlled-method runtime, admits its own launch, waits for the start gate, then stops. All stops of a round wait for each other after the
 * terminal preparation and reach the commit lock together. With `lose` the registry lock is held (by this very process, judged live) from the terminal release on, for as long
 * as the release waits (a short explicit budget), exactly as a busy sibling held it live: the host commit has landed, the release gives up. The lock is dropped when the stop returns. */
function stopChild({ root, tag, others, dir, launchPath, returnedPath, lose = false, waitForLoss = false, early = null }) {
  const url = (name) => JSON.stringify(new URL(name, import.meta.url).href);
  const waitOthers = others.map((other) => `wait(join(dir,'prepared-${other}'),60000);`).join("");
  const script = `import {existsSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs';import {join} from 'node:path';import {createHash} from 'node:crypto';import {hostname} from 'node:os';`
    + `import {inspectSignedDescriptorCustodyRepository} from ${url("./worktree-lifecycle.mjs")};`
    + `import {createControlledMethodRuntimeFixture} from ${url("./session-requester-bridge.mjs")};`
    + `import {prepareNativeGoldfishHostState,prepareNativeGoldfishAuthorityTerminal} from ${url("./native-goldfish-host-state.mjs")};`
    + `import {finalizeNativeGoldfishHostReturn} from ${url("./native-goldfish-host-finalizer.mjs")};`
    + `import {commitAdmittedNativeGoldfishReturn} from ${url("./agy-host-commit-execution.mjs")};`
    + `import {writeHostObservedNativeGoldfishDispatchRecord} from ${url("./dispatch-record-write-core.mjs")};`
    + `import {observeLinuxProcess} from ${url("./native-platform-process-observer.mjs")};`
    + `const root=${JSON.stringify(root)},dir=${JSON.stringify(dir)},tag=${JSON.stringify(tag)},lose=${JSON.stringify(lose)};`
    + `const wait=(path,ms)=>{const until=Date.now()+ms;while(!existsSync(path)&&Date.now()<until)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5);};`
    + `const lead=tag.slice(0,-1)+'0';` // the first stop of a round creates its runtime (the shared requester directories) before the others do
    + `const repository=inspectSignedDescriptorCustodyRepository(root);if(tag!==lead)wait(join(dir,'runtime-'+lead),60000);`
    + `const runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/parallel-'+tag),sessionId:'parallel-'+tag+'-owner'});if(tag===lead)writeFileSync(join(dir,'runtime-'+lead),'1');`
    + `const launch=JSON.parse(readFileSync(${JSON.stringify(launchPath)},'utf8')),returned=JSON.parse(readFileSync(${JSON.stringify(returnedPath)},'utf8'));`
    + `const lockPath=join(repository.commonDir,'agent-pipeline/session-authority/registry.lock');let recorded=false,planted=false;`
    + `const plant=()=>{const own=observeLinuxProcess(process.pid);writeFileSync(lockPath,JSON.stringify({schema:'pipeline.session-authority-lock.v2',repositorySha256:'a'.repeat(64),nonce:'d'.repeat(64),owner:{pid:process.pid,hostSha256:createHash('sha256').update(hostname()).digest('hex'),process:{start:own.start,bootSha256:own.bootSha256},acquiredAt:new Date().toISOString()}}),{mode:0o600,flag:'wx'});};`
    + `let result;try{`
    + `const admitted=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input:launch}));if(admitted.ok!==true)throw new Error('admission '+JSON.stringify(admitted));`
    + `writeFileSync(join(dir,'admitted-'+tag),'1');wait(join(dir,'go'),120000);`
    // The stop's own waits keep a long budget; only the wait of the terminal release (read after the record is written) is the short one a busy sibling outlasts.
    // C73 FE1: a stop that does not lose its release gets an explicit generous budget too. Without one every wait of the stop uses a share of the registered stop timeout, a wall-clock bound that three processes contending for the
    // registry lock can outlast on a loaded machine (the NGPS1 flake); the journey asserts what the stops DO, never how fast, so only the lost release keeps a short wait.
    + `const lockWait=lose?{get budgetMs(){return recorded?2500:60000;},get plantHolderAtTerminalRelease(){if(recorded&&!planted){planted=true;plant();}return undefined;}}:{budgetMs:60000};`
    + `result=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned},{`
    + `prepareTerminal:args=>{const done=prepareNativeGoldfishAuthorityTerminal(args);writeFileSync(join(dir,'prepared-'+tag),'1');${waitOthers}${waitForLoss ? "wait(join(dir,'lost-done'),60000);" : ""}return done;},`
    // With a lost release in the round the siblings commit only after the loss happened: that is what the live run did (the siblings met the drifted namespace afterwards).
    + `commit:request=>{Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,300);return commitAdmittedNativeGoldfishReturn(request);},`
    // C74 W9: `early` injects a failure between the private observation and the release stage: 'before' raises before the record is written, 'after' raises once it is written.
    + `writeRecord:request=>{if(${JSON.stringify(early)}==='before')throw new Error('injected-before-record');const written=writeHostObservedNativeGoldfishDispatchRecord(request);if(${JSON.stringify(early)}==='after')throw new Error('injected-after-record');recorded=true;return written;}`
    + `${lose ? ",lockWait" : ""}}));`
    + `}catch(error){result={thrown:String(error?.code??error?.message),reason:error?.reason??null};}`
    + `try{if(planted)unlinkSync(lockPath);}catch{}`
    + `if(lose)writeFileSync(join(dir,'lost-done'),'1');`
    + `writeFileSync(join(dir,'out-'+tag+'.json'),JSON.stringify(result));`;
  return spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "ignore", openSync(join(dir, `stderr-${tag}.log`), "w")] });
}

/** Every launch stops for real, each in its own process; returns the results in launch order. `lost` names the launch indexes whose terminal release meets a held lock. */
async function parallelStops(root, launches, round, lost = [], early = null) {
  const dir = mkdtempSync(join(nativeContractFixtureParent(), "native-goldfish-parallel-markers-")), tags = launches.map((_, index) => `${round}t${index}`);
  const children = launches.map((one, index) => {
    writeFileSync(join(dir, `launch-${index}.json`), JSON.stringify(one.input)); writeFileSync(join(dir, `returned-${index}.json`), JSON.stringify(one.returned));
    return stopChild({ root, tag: tags[index], others: tags.filter((_, other) => other !== index), dir, launchPath: join(dir, `launch-${index}.json`), returnedPath: join(dir, `returned-${index}.json`), lose: lost.includes(index), waitForLoss: lost.length > 0 && !lost.includes(index), early });
  });
  const exits = children.map((child) => new Promise((resolve) => child.once("exit", resolve)));
  try {
    const until = Date.now() + 120000;
    while (!tags.every((tag) => existsSync(join(dir, `admitted-${tag}`)) || existsSync(join(dir, `out-${tag}.json`))) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
    const refused = tags.filter((tag) => !existsSync(join(dir, `admitted-${tag}`)));
    assert.deepEqual(refused, [], `every launch was admitted: ${tags.map((tag) => existsSync(join(dir, `out-${tag}.json`)) ? readFileSync(join(dir, `out-${tag}.json`), "utf8") : "no result").join(" | ")} stderr: ${tags.map((tag) => readFileSync(join(dir, `stderr-${tag}.log`), "utf8").slice(0, 600)).join(" | ")}`);
    for (const one of launches) writeFileSync(join(root, one.file), one.content);
    writeFileSync(join(dir, "go"), "go");
    await Promise.all(exits);
  } finally { for (const child of children) child.kill(); }
  const results = tags.map((tag) => existsSync(join(dir, `out-${tag}.json`)) ? JSON.parse(readFileSync(join(dir, `out-${tag}.json`), "utf8")) : { thrown: "no result written" });
  rmSync(dir, { recursive: true, force: true });
  return results;
}
const listing = (path) => { try { return readdirSync(path); } catch { return []; } };
/** The release-pending markers still on disk. */
const pendingMarkers = (root) => listing(join(root, ".git/agent-pipeline/run/native-goldfish-release-pending")).filter((name) => name.startsWith("release-pending-"));
const landed = (root, id) => git(root, "log", "--format=%H", "--fixed-strings", `--grep=Dispatch: ${id} (goldfish)`).split("\n").filter(Boolean);

const cases = [
  { id: "NGPS0", name: "C73 G12a control: three stops in parallel processes whose releases all succeed commit once each and leave a healthy registry (the journey below differs only by the held lock)", run: () => fixture(async ({ root }) => {
    const { launch } = setup(root);
    const group = [launch(0), launch(1), launch(2)];
    const results = await parallelStops(root, group, "c0");
    results.forEach((result, index) => assert.equal(result.status, "authored-commit-recorded", `${group[index].id}: ${JSON.stringify(result)}`));
    group.forEach((one) => assert.equal(landed(root, one.id).length, 1));
    assert.deepEqual(registryProblems(inspectRegistry(root)), []);
    assert.deepEqual(pendingMarkers(root), [], "every completed release removed its marker (a healthy sibling between its commit and its release is never taken for a lost one)");
  }) },
  { id: "NGPS1", name: "C73 G12a journey: three stops in parallel processes where one terminal release meets a held registry lock leave a registry that admits a fourth launch and lets a fifth stop commit, with no drift and no hand recovery", run: () => fixture(async ({ root }) => {
    const { launch } = setup(root);
    const first = [launch(0), launch(1), launch(2)];
    const results = await parallelStops(root, first, "r1", [2]);
    const summary = JSON.stringify(results.map((result) => ({ status: result.status, code: result.code, commit: result.commit, stage: result.stage, causeCode: result.causeCode, causeReason: result.causeReason, detail: result.detail, thrown: result.thrown })));
    first.forEach((one, index) => assert.equal(landed(root, one.id).length, 1, `${one.id}: its host commit landed once: ${summary}`));
    assert.equal(results[2].commit, landed(root, first[2].id)[0], `the stop whose release met the held lock names its landed commit: ${JSON.stringify(results[2])}`);
    for (const index of [0, 1]) assert.equal(results[index].status, "authored-commit-recorded", `a sibling of the lost release still commits: ${JSON.stringify(results[index])}`);
    // A reader that meets the lost release finishes it: nothing refuses with namespace drift, nothing needs plan/apply recovery.
    const second = [launch(3), launch(4)];
    const again = await parallelStops(root, second, "r2");
    again.forEach((result, index) => assert.equal(result.status, "authored-commit-recorded", `${second[index].id}: ${JSON.stringify(result)}`));
    second.forEach((one) => assert.equal(landed(root, one.id).length, 1));
    const inspected = inspectRegistry(root);
    assert.deepEqual(registryProblems(inspected), [], inspected.text);
    assert.deepEqual(armedDispatches(root), [], "no member of a landed dispatch stays armed");
    assert.deepEqual(pendingMarkers(root), [], "the lost release was finished and its marker removed");
    assert.equal(results[2].causeCode, "SDC-LOCK-HELD", `the release of the third stop really met the held lock: ${summary}`);
  }) },

  { id: "NGPS1B", name: "C73 G12a journey: ONE stop whose release met a held lock, then nothing else running: a new round admits two launches at once (no drift refusal at admission) and both stops commit", run: () => fixture(async ({ root }) => {
    const { launch } = setup(root);
    const lone = [launch(0)];
    const [lost] = await parallelStops(root, lone, "s1", [0]);
    assert.equal(lost.code, "NGHF-AUTHORITY-TERMINAL-RELEASE-EXCEPTION", JSON.stringify(lost));
    assert.equal(lost.causeCode, "SDC-LOCK-HELD", "the loss is the held lock of the live run");
    assert.equal(landed(root, lone[0].id).length, 1, "its host commit landed");
    assert.equal(pendingMarkers(root).length, 1, "the lost release left its durable marker");
    const next = [launch(1), launch(2)];
    const results = await parallelStops(root, next, "s2");
    results.forEach((result, index) => assert.equal(result.status, "authored-commit-recorded", `${next[index].id}: ${JSON.stringify(result)}`));
    next.forEach((one) => assert.equal(landed(root, one.id).length, 1));
    const inspected = inspectRegistry(root);
    assert.deepEqual(registryProblems(inspected), [], inspected.text);
    assert.deepEqual(armedDispatches(root), [], "the lost dispatch's member is not armed any more");
    assert.deepEqual(pendingMarkers(root), [], "the marker was removed when the next stop finished the release");
  }) },

  { id: "NGPS1C", name: "C74 W9: a stop that fails between its private observation and the release stage leaves an early-phase release-pending marker, and the next stop heals the drift (no drift, no armed member, no marker left)", run: () => fixture(async ({ root }) => {
    const { launch } = setup(root);
    const lone = [launch(0)];
    const [failed] = await parallelStops(root, lone, "e1", [], "after");
    assert.equal(failed.stage, "v4-publication", `the stop failed before its release stage: ${JSON.stringify(failed)}`);
    assert.equal(landed(root, lone[0].id).length, 1, "its host commit landed");
    const markers = pendingMarkers(root);
    assert.equal(markers.length, 1, "the early failure left a marker, as a failure inside the release does");
    const marker = JSON.parse(readFileSync(join(root, ".git/agent-pipeline/run/native-goldfish-release-pending", markers[0]), "utf8"));
    assert.equal(marker.phase, "observed", "the marker says how far the stop got: the private observation was stored, the record was not confirmed written");
    assert.equal(marker.state, "lost", "the failed stop marked its own marker lost, no pid wait needed");
    const next = [launch(1), launch(2)];
    const results = await parallelStops(root, next, "e2");
    results.forEach((result, index) => assert.equal(result.status, "authored-commit-recorded", `${next[index].id}: ${JSON.stringify(result)}`));
    const inspected = inspectRegistry(root);
    assert.deepEqual(registryProblems(inspected), [], inspected.text);
    assert.deepEqual(armedDispatches(root), [], "no member of the early-failed dispatch stays armed");
    assert.deepEqual(pendingMarkers(root), [], "the marker was removed when the next stop finished the release");
  }) },

  { id: "NGPS1D", name: "C74 W9: an early-phase marker whose record was never written is not finished (the marker stays, the finisher says why); a live stop's marker is never finishable in any phase", run: () => fixture(async ({ root }) => {
    const { launch } = setup(root);
    const lone = [launch(0)];
    const [failed] = await parallelStops(root, lone, "f1", [], "before");
    assert.equal(landed(root, lone[0].id).length, 1, `its host commit landed: ${JSON.stringify(failed)}`);
    assert.equal(pendingMarkers(root).length, 1, "the early failure left a marker");
    const { finishLostNativeAuthorityReleases } = await import("./native-goldfish-host-finalizer.mjs");
    const finished = finishLostNativeAuthorityReleases({ repository: inspectSignedDescriptorCustodyRepository(root) });
    assert.deepEqual([...finished], [], "nothing was finished: the record the release needs was never written");
    assert.equal(finished.left?.[0]?.reason, "record-not-published", "the finisher says it left the marker to the existing repair route");
    assert.equal(pendingMarkers(root).length, 1, "the marker stays for the repair route");
    for (const phase of ["observed", "record-published", "releasing"]) {
      assert.equal(releasePendingIsFinishable({ state: "releasing", phase, pid: process.pid }), false, `${phase}: a live pid is never finished`);
      assert.equal(releasePendingIsFinishable({ state: "releasing", phase, pid: 2147483646 }), true, `${phase}: a gone pid is`);
    }
  }) },

  { id: "NGPS2", name: "C73 G12a (2): the terminal prepare looks a CAS miss at again on a fresh read, bounded; any other refusal, and a CAS that never clears, are raised", run: () => {
    const cas = () => Object.assign(new Error("native-goldfish:namespace-drift"), { code: "SDC-AUTHORITY-CAS", reason: "native-goldfish:namespace-drift" });
    const repository = { primaryRoot: "/unused" };
    let calls = 0;
    const flaky = { repository, pendingSha256: "a".repeat(64), attemptOnce: () => { calls += 1; if (calls <= 2) throw cas(); return { status: "held" }; }, freshRepository: () => repository, casRetry: { sleep: () => {}, budgetMs: 60_000 } };
    assert.deepEqual(prepareNativeGoldfishAuthorityTerminal(flaky), { status: "held" });
    assert.equal(calls, 3, "two CAS misses were repeated on a fresh read");
    calls = 0;
    assert.throws(() => prepareNativeGoldfishAuthorityTerminal({ ...flaky, attemptOnce: () => { calls += 1; throw cas(); }, casRetry: { sleep: () => {}, budgetMs: 60_000 } }), (error) => error.code === "SDC-AUTHORITY-CAS" && error.reason === "native-goldfish:namespace-drift");
    assert.ok(calls > 1 && calls <= 65,`a CAS that never clears is repeated a bounded number of times, then raised: ${calls}`);
    calls = 0;
    assert.throws(() => prepareNativeGoldfishAuthorityTerminal({ ...flaky, attemptOnce: () => { calls += 1; throw Object.assign(new Error("x"), { code: "SDC-AUTHORITY-CAS", reason: "producer-source-binding" }); } }), (error) => error.reason === "producer-source-binding");
    assert.equal(calls, 1, "an integrity fault (not a namespace or read race) is never repeated");
    calls = 0;
    assert.throws(() => prepareNativeGoldfishAuthorityTerminal({ ...flaky, attemptOnce: () => { calls += 1; throw Object.assign(new Error("x"), { code: "SDC-AUTHORITY-UNAVAILABLE", reason: "other" }); } }), (error) => error.reason === "other");
    assert.equal(calls, 1);
    // The marker of a release that is still being made by a LIVE process is not finishable (it would race the stop's own writes); a lost one, and one whose process is gone, are.
    assert.equal(releasePendingIsFinishable({ state: "releasing", pid: process.pid }), false);
    assert.equal(releasePendingIsFinishable({ state: "releasing", pid: 2 ** 22 + 12345 }, { alive: () => false }), true);
    assert.equal(releasePendingIsFinishable({ state: "lost", pid: process.pid }), true);
    assert.equal(releasePendingIsFinishable({ state: "other", pid: 1 }), false);
  } },

  { id: "NGPS3", name: "C73 G12a (5): a check file that differs from the commit inside the write scope of a dispatch that is still running names that sibling and says to wait for it, and reads as a changed checker only when no running sibling owns it", run: () => fixture(({ root }) => {
    const { launch, repository } = setup(root);
    const runtime = createControlledMethodRuntimeFixture({ repository, fixtureRoot: join(repository.commonDir, "agent-pipeline/controlled-method-fixtures/parallel-owner"), sessionId: "parallel-owner" });
    const one = launch(1);
    assert.equal(runtime.run(() => nativeState.prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })).ok, true, "the sibling is admitted and runs");
    assert.deepEqual(nativeState.inFlightSiblingOwningPath(root, "src/second.mjs"), { sliceId: "SLICE-1", dispatchId: "SLICE-1" }, "its own scope names it");
    assert.equal(nativeState.inFlightSiblingOwningPath(root, "src/third.mjs"), null, "a path no running sibling owns names nobody");
    const refused = { status: "refused", code: "SDC-AUTHORITY-CAS", reason: "item-check-source-not-candidate" };
    const named = nativeState.integrationReadinessRefusal({ ...refused, sibling: { sliceId: "SLICE-1", dispatchId: "SLICE-1" } });
    assert.equal(named.code, "NGHS-ITEM-INTEGRATION-SIBLING-IN-FLIGHT");
    assert.match(named.reason, /SLICE-1/u);
    assert.match(named.repair, /wait-host-commit\.mjs --root <root> --dispatch SLICE-1/u);
    assert.doesNotMatch(named.repair, /move-aside|heal|git status/u, "no registry repair and no checker accusation");
    assert.equal(nativeState.integrationReadinessRefusal(refused).code, "NGHS-ITEM-INTEGRATION-CHECKER-CHANGED", "no running sibling owns the file: still a changed checker");
    assert.equal(nativeState.integrationReadinessCliRefusal({ ...refused, sibling: { sliceId: "SLICE-1", dispatchId: "SLICE-1" } }).code, "NGHS-ITEM-INTEGRATION-SIBLING-IN-FLIGHT", "the slice-queue CLI names it too");
  }) },

  { id: "NGPS4", name: "C73 G12a (6): the lock and the drift repair texts name the targeted repair (the settled member, the recovery plan of a landed commit) before the registry-wide heal", run: () => {
    const lock = registry.registryLockRepairText({ owner: "live", pid: 7, ageSeconds: 141, waitedMs: 0 }, "/repo");
    const cas = registry.sessionAuthorityRefusalRepair("SDC-AUTHORITY-CAS", "windows-native-identity-drift", "/repo");
    for (const [label, text] of [["lock", lock], ["cas", cas]]) {
      const targeted = text.indexOf("retire-settled-members"), plan = text.indexOf("goldfish-host-commit-recover.mjs"), heal = text.search(/routine-repair\.mjs run heal|session-authority-repair\.mjs heal/u);
      assert.ok(targeted > -1 && plan > -1 && heal > -1, `${label} names the member retire, the recovery plan and the heal: ${text}`);
      assert.ok(targeted < heal && plan < heal, `${label}: the targeted repairs come before the registry-wide heal: ${text}`);
      assert.match(text, /--dispatch-id/u, label);
    }
    assert.ok(lock.indexOf("inspect") < lock.indexOf("heal") && lock.indexOf("heal") < lock.indexOf("move-aside"), "the existing inspect, heal, move-aside order of the lock text is kept");
  } },

  { id: "NGPS5", name: "C74 N1: a record published into the native namespace is never seen half-made by a concurrent scan (no domain-private-ownership refusal from a transient second link or a visible temporary), no concurrent suite copies needed", run: () => fixture(async ({ root }) => {
    const common = join(root, ".git"), dir = join(common, "agent-pipeline/run/native-goldfish-host-commit");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // The instants a sibling's exclusive-create publication (temp file, hard link under the final name, temp removed) shows a scan are held open deterministically, then released while the
    // REAL reader every stop uses (the same classifier and read-again) runs in another thread: the scan must come out clean once the instant has passed, never refuse on it.
    const scanner = `const {parentPort,workerData}=require('node:worker_threads');`
      + `import(workerData.support).then(({readNativeManagedInventory})=>{parentPort.postMessage('ready');parentPort.on('message',()=>{`
      + `try{readNativeManagedInventory(workerData.repository,'native-goldfish',{reuseMaxAgeMs:0});parentPort.postMessage('ok');}catch(e){parentPort.postMessage(String(e.reason??e.code??e.message));}});});`;
    const worker = new Worker(scanner, { eval: true, workerData: { repository: inspectSignedDescriptorCustodyRepository(root), support: new URL("./native-managed-authority-support.mjs", import.meta.url).href } });
    const inbox = []; let wake = () => {};
    worker.on("message", (message) => { inbox.push(message); wake(); });
    const next = async () => { while (!inbox.length) await new Promise((resolve) => { wake = resolve; }); return inbox.shift(); };
    assert.equal(await next(), "ready");
    try {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const scanDuring = async (hold, release) => { hold(); worker.postMessage("scan"); await sleep(60); release(); return next(); };
    const name = `authority-owner-${createHash("sha256").update("held").digest("hex")}.json`, owner = { schema: "pipeline.native-goldfish-authority-owner.v1", pendingSha256: "0".repeat(64) };
    nativeState.nativeGoldfishHostStateInternals.writeExclusive(common, name, owner);
    const aside = join(common, "agent-pipeline/run", "second-link-of-the-record");
    assert.equal(await scanDuring(() => linkSync(join(dir, name), aside), () => unlinkSync(aside)), "ok", "a record with a transient second link (the instant between the link and the removal of the temp) is read again, not refused as domain-private-ownership");
    const temp = join(dir, `.${name}.${"a".repeat(32)}.tmp`);
    assert.equal(await scanDuring(() => writeFileSync(temp, "{}\n", { mode: 0o600 }), () => unlinkSync(temp)), "ok", "a visible temporary of a sibling publication is read again, not refused as an unknown entry");
    assert.equal(await scanDuring(() => {}, () => {}), "ok", "the same reader reads the settled namespace");
    } finally { await worker.terminate(); }
  }) },

  { id: "NGPS6", name: "C74 W2-A: the temporary directory entry of an exclusive-create publication is removed right after the link step, so the final file has one directory entry (nlink 1) during the whole readback, not only when writeExclusive returns", run: () => fixture(({ root }) => {
    const common = join(root, ".git");
    const name = `authority-owner-${createHash("sha256").update("window").digest("hex")}.json`;
    const seen = [];
    const realRead = fs.readFileSync, realLink = fs.linkSync;
    // Observe the final file's link count at the moment the readback starts (the first read of the opened target after the link step).
    fs.linkSync = (...args) => { const out = realLink(...args); seen.push({ step: "link", nlink: fs.lstatSync(args[1]).nlink }); return out; };
    fs.readFileSync = (target, ...rest) => { if (typeof target === "number") seen.push({ step: "readback", nlink: fs.fstatSync(target).nlink }); return realRead(target, ...rest); };
    syncBuiltinESMExports();
    try { nativeState.nativeGoldfishHostStateInternals.writeExclusive(common, name, { schema: "pipeline.native-goldfish-authority-owner.v1", pendingSha256: "1".repeat(64) }); }
    finally { fs.linkSync = realLink; fs.readFileSync = realRead; syncBuiltinESMExports(); }
    const readback = seen.find((row) => row.step === "readback");
    assert.ok(readback, "the readback ran");
    assert.equal(readback.nlink, 1, "the temporary entry is already gone when the readback starts: a parallel reader's private-ownership check (nlink 1) accepts the file");
    const dir = join(common, "agent-pipeline/run/native-goldfish-host-commit");
    assert.deepEqual(readdirSync(dir).filter((entry) => entry.endsWith(".tmp")), [], "no temporary is left");
  }) },

];

const fd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases, fd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });

for (const item of cases) await item.run();
process.stdout.write(`${cases.length} native Goldfish parallel-stop cases passed\n`);
