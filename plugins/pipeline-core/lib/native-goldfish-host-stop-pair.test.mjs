// SPDX-License-Identifier: SUL-1.0
// C19J-W242 (candidate 19j, AC-108): (A) the second stop of a simultaneous pair lands its host commit on top of its sibling's commit
// instead of refusing native-managed-repository-drift, and a sibling advance that touches its own scope still refuses with a named cause;
// (B) a refused admission leaves the governed queue exactly as it was, whatever a sibling wrote meanwhile.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { nativeGoldfishHookMessage } from "../hooks/native-goldfish-host.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { inspectNativeGoldfishItemDelivery, prepareNativeGoldfishHostState, resolveGovernedItemQueue, restoreWrittenQueueRows } from "./native-goldfish-host-state.mjs";
import { planSettledMembers } from "./routine-repair.mjs";
import { finalizeNativeGoldfishHostReturn } from "./native-goldfish-host-finalizer.mjs";
import { NATIVE_GOLDFISH_HOST_DIRECTIVE } from "./native-goldfish-host-return.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { prepareApprovedItemCourseFixture, nativeContractFixtureParent } from "./test-item-approved-course-fixture.mjs";
import { sliceQueueLocation, readSliceQueueSource, writeWorkingQueue } from "./slice-queue-location.mjs";
import { initializeSessionAuthorityRegistry } from "./session-authority-registry.mjs";
import { createSessionAuthorityParticipantPorts } from "./session-authority-observers.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { createControlledMethodRuntimeFixture } from "./session-requester-bridge.mjs";
import { writeNativeGoldfishStopOutcome } from "./native-goldfish-stop-outcome.mjs";

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const FILES = ["change", "second", "third", "fourth"];
const CRITERIA = [["AC-2", "second"], ["AC-3", "third"], ["AC-4", "fourth"]];
const criticDecision = { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
  diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" };

function fixture(run) {
  const parent = nativeContractFixtureParent();
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const root = mkdtempSync(join(parent, "native-goldfish-stop-pair-"));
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

const git = (root, ...args) => { const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim(); };

/** An enrolled approved item course with four disjoint original criteria and an initialized registry; the runtime is the in-process owner. */
function setup(root, { ownRuntime = true } = {}) {
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, "fixture-host") }), plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "fixture explicit original course" });
  assert.equal(controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  mkdirSync(join(root, "src"), { recursive: true });
  for (const name of FILES.slice(1)) {
    writeFileSync(join(root, `src/${name}.mjs`), "export const value='expected';\n");
    writeFileSync(join(root, `src/${name}.test.mjs`), `import test from 'node:test';import assert from 'node:assert/strict';import {value} from './${name}.mjs';test('${name} original criterion',()=>assert.equal(value,'expected'));\n`);
  }
  const original = prepareApprovedItemCourseFixture({ root, additionalCriteria: CRITERIA.map(([id]) => ({ id, text: `The independent ${id} dependency returns expected bytes.` })) });
  const repository = inspectSignedDescriptorCustodyRepository(root);
  const runtime = ownRuntime ? createControlledMethodRuntimeFixture({ repository, fixtureRoot: join(repository.commonDir, "agent-pipeline/controlled-method-fixtures/stop-pair-owner"), sessionId: "stop-pair-owner" }) : null;
  initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository }));
  /** One launch: slice `id` writing src/<file>.mjs, bound to `candidate` (default the original), as a foreground Task call. */
  const launch = (index, { id = `SLICE-${index}`, candidate = original.candidate, role = "pipeline-core:goldfish-implementor", bindingRole = "pipeline-core:goldfish-implementor" } = {}) => {
    const file = FILES[index], locator = index === 0 ? original.criterionLocator : original.criterionLocators[CRITERIA[index - 1][0]];
    const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: id, itemId: id, criterionLocator: locator, checks: [{ id: "original-criterion", path: `src/${file}.test.mjs`, dependencies: [`src/${file}.mjs`, `src/${file}.test.mjs`] }] };
    const binding = { schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: id, candidateCommit: candidate.commit, candidateTree: candidate.tree, runner: "claude",
      role: bindingRole, agentType: "goldfish-implementor", model: "sonnet", effort: "medium", rulesetSha: "c".repeat(64), allowedPaths: [`src/${file}.mjs`], criticDecision, itemDelivery };
    const prompt = `Goldfish briefing\n<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(binding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\nReturn contract follows.\nSlice: ${id}\nWrite scope: src/${file}.mjs\n`;
    const input = { cwd: root, session_id: `session-${id}`, tool_name: "Task", tool_use_id: `tool-${id}`, tool_input: { subagent_type: role, prompt, run_in_background: false } };
    const returned = { ...input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: binding.model, content: [{ type: "text", text: JSON.stringify({
      schema: "pipeline.native-goldfish-host-return.v1", dispatchId: id, candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "Delivered.", changedPaths: [`src/${file}.mjs`] }) }] } };
    return { id, file: `src/${file}.mjs`, content: `export const value='expected'; // ${id} delivered\n`, binding, input, returned };
  };
  return { original, repository, runtime, launch };
}

const location = (root) => sliceQueueLocation({ root, planDir: "specs/unit" });
/** The queue as a reader sees it: the working copy's bytes (or absence) and the resolved digest. */
const queueState = (root) => ({ working: existsSync(location(root).workingPath) ? readFileSync(location(root).workingPath).toString("base64") : null, sha256: resolveGovernedItemQueue({ root }).sha256 });
const rowIds = (root) => resolveGovernedItemQueue({ root }).queue.slices.map((row) => row.id);
/** A sibling writer appends a disjoint ready row (compare-and-swap on what it read). */
function siblingRow(root, id, scope) {
  const source = readSliceQueueSource(location(root)), queue = JSON.parse(source.bytes.toString("utf8"));
  const template = queue.slices.find((row) => row.tier === "implementor");
  queue.slices.push({ ...structuredClone(template), id, title: id, dependsOn: [], writeScope: [scope] });
  writeWorkingQueue(location(root), Buffer.from(JSON.stringify(queue)), source);
}
const realGit = (root, args) => { const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }); return run.error || run.status !== 0 ? null : run.stdout.trim(); };
/** A HEAD that is no descendant of any briefing candidate, so the candidate-git check refuses. */
const foreignHead = (root, args) => args.join(" ") === "rev-parse --verify HEAD^{commit}" ? "f".repeat(40) : realGit(root, args);

// C19K-W245: the registry as a LATER, separate process reads it (the inspect and heal commands each start with no in-memory operations).
const SAR = new URL("../scripts/session-authority-repair.mjs", import.meta.url).pathname, ROUTINE = new URL("../scripts/routine-repair.mjs", import.meta.url).pathname;
const runCli = (script, args) => { const r = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" }); let json = null; try { json = JSON.parse(r.stdout); } catch { /* reported with the stderr below */ } return { status: r.status, json, text: `${r.stdout.slice(0, 1500)} ${r.stderr.slice(0, 600)}` }; };
const inspectRegistry = (root) => runCli(SAR, ["inspect", "--root", root]);
const registryProblems = (inspect) => (inspect.json?.registry?.producers ?? []).filter((row) => row.status !== "ok");
// C72 W4-RT3: the recovery command, the dispatch ids whose native member is armed or running (as a later process reads the registry), and a sibling's host-style commit.
const RECOVER = new URL("../scripts/goldfish-host-commit-recover.mjs", import.meta.url).pathname;
function armedDispatches(root) {
  const inspected = inspectRegistry(root).json;
  const members = (inspected?.registry?.producers ?? []).filter((row) => row.producerId === "native-goldfish").flatMap((row) => row.inFlightMembers ?? []);
  return members.map((member) => (inspected.reservations ?? []).find((row) => row.bindingSha256 === member.bindingSha256)?.dispatchId ?? `unmapped:${member.memberId}`).sort();
}
function landCommit(root, one, trailer) {
  writeFileSync(join(root, one.file), one.content); git(root, "add", "--", one.file);
  git(root, "commit", "-q", "-m", `feat: ${one.id}`, ...(trailer ? ["-m", `Dispatch: ${one.id} (goldfish)`] : []));
  return git(root, "rev-parse", "HEAD");
}
/** C19K-W246: the receipt of the later stop of a pair names the earlier stop's host commit as its sibling proof (the settle keeps the lineage). */
function assertSiblingProof(repository, commit) {
  const dir = join(repository.commonDir, "agent-pipeline/run/native-goldfish-host-commit");
  const proofs = readdirSync(dir).filter((name) => name.startsWith("observation-")).map((name) => JSON.parse(readFileSync(join(dir, name), "utf8"))).flatMap((row) => row.foreignCommits ?? []);
  assert.ok(proofs.some((row) => row.commit === commit), `a receipt names the first stop's commit as foreign: ${JSON.stringify(proofs)}`);
}
/** Two admitted launches that both land their host commits, one after the other in the given order (the second one lands on top of the first's commit). */
function landPair(runtime, root, pair) {
  for (const one of pair) { const admitted = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })); assert.equal(admitted.ok, true, `${one.id} admitted: ${JSON.stringify(admitted).slice(0, 900)}`); }
  for (const one of pair) writeFileSync(join(root, one.file), one.content);
  return pair.map((one) => { const result = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: one.returned })); assert.equal(result.status, "authored-commit-recorded", `${one.id}: ${JSON.stringify(result)}`); return result; });
}

/** One real stop in its own process: own controlled-method runtime, admits its own launch, waits for the start gate, then stops. Both stops of a pair wait for
 * each other after the terminal preparation and then reach the commit lock together; the commit is held 300 ms inside the lock so the second one meets it. */
function stopChild({ root, tag, dir, other, launchPath, returnedPath, mode = "sync" }) {
  // C19K-W246 (A): mode "early" stops without waiting for the other and marks its host commit; mode "late" starts its terminal preparation (on the repository the
  // finalizer inspected before) only once the early stop has finished (its host commit moved HEAD), so it holds a repository inspected before that commit. Waiting for the early stop's own post-commit writes keeps this case off the separate authority-terminal-release race (see the notes).
  const prepareTerminal = mode === "late" || mode === "late-sim" ? `args=>{wait(join(dir,${mode === "late" ? "'out-'+other+'.json'" : "'committed-'+other"}),60000);return prepareNativeGoldfishAuthorityTerminal(args);}`
    : mode === "early" || mode === "fail-after-commit" ? `args=>prepareNativeGoldfishAuthorityTerminal(args)`
    : `args=>{const done=prepareNativeGoldfishAuthorityTerminal(args);writeFileSync(join(dir,'prepared-'+tag),'1');wait(join(dir,'prepared-'+other),60000);return done;}`;
  const commit = mode === "early" || mode === "fail-after-commit" ? `request=>{const landed=commitAdmittedNativeGoldfishReturn(request);writeFileSync(join(dir,'committed-'+tag),'1');return landed;}`
    : `request=>{Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,300);return commitAdmittedNativeGoldfishReturn(request);}`;
  const url = (name) => JSON.stringify(new URL(name, import.meta.url).href);
  const script = `import {existsSync,readFileSync,writeFileSync} from 'node:fs';import {join} from 'node:path';`
    + `import {inspectSignedDescriptorCustodyRepository} from ${url("./worktree-lifecycle.mjs")};`
    + `import {createControlledMethodRuntimeFixture} from ${url("./session-requester-bridge.mjs")};`
    + `import {prepareNativeGoldfishHostState,prepareNativeGoldfishAuthorityTerminal} from ${url("./native-goldfish-host-state.mjs")};`
    + `import {finalizeNativeGoldfishHostReturn} from ${url("./native-goldfish-host-finalizer.mjs")};`
    + `import {commitAdmittedNativeGoldfishReturn} from ${url("./agy-host-commit-execution.mjs")};`
    + `import {writeNativeGoldfishStopOutcome} from ${url("./native-goldfish-stop-outcome.mjs")};`
    + `const root=${JSON.stringify(root)},dir=${JSON.stringify(dir)},tag=${JSON.stringify(tag)},other=${JSON.stringify(other)};`
    + `const wait=(path,ms)=>{const until=Date.now()+ms;while(!existsSync(path)&&Date.now()<until)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5);};`
    + `const lead=tag.slice(0,-1)+'0';` // the first stop of a round ("t0", or "r2t0" in a later round) creates its runtime first
    + `const repository=inspectSignedDescriptorCustodyRepository(root);if(tag!==lead)wait(join(dir,'runtime-'+lead),60000);`
    + `const runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/stop-pair-'+tag),sessionId:'stop-pair-'+tag+'-owner'});if(tag===lead)writeFileSync(join(dir,'runtime-'+lead),'1');`
    + `const launch=JSON.parse(readFileSync(${JSON.stringify(launchPath)},'utf8')),returned=JSON.parse(readFileSync(${JSON.stringify(returnedPath)},'utf8'));`
    + `let result;try{`
    + `const admitted=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input:launch}));if(admitted.ok!==true)throw new Error('admission '+JSON.stringify(admitted));`
    + `writeFileSync(join(dir,'admitted-'+tag),'1');wait(join(dir,'go'),120000);`
    + `result=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned},{`
    + `prepareTerminal:${prepareTerminal},`
    // K-34: "fail-after-commit" fails right after its host commit where Glossover's platform stop did (the record draft refuses with the
    // K-29 code), so it never writes the lineage proof, and then writes its stop outcome the way the hook's last step does.
    + (mode === "fail-after-commit" ? `draftRecord:()=>({ok:false,code:'NGHF-CRITIC-PATH-DISPOSITION'}),` : "")
    + `commit:${commit}}));`
    + (mode === "fail-after-commit" ? `writeNativeGoldfishStopOutcome({commonDir:repository.commonDir,dispatchId:launch.tool_use_id.replace(/^tool-/,''),result:{...result,status:'recovery-required'},message:'fixture'});` : "")
    + `}catch(error){result={thrown:String(error?.code??error?.message)};}`
    + `writeFileSync(join(dir,'out-'+tag+'.json'),JSON.stringify(result));`;
  return spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "ignore", openSync(join(dir, `stderr-${tag}.log`), "w")] });
}

/** Both launches stop for real, each in its own process (see stopChild); `round` keeps the runtimes of a later pair apart from an earlier one's. Returns both results. */
async function concurrentPair(root, launches, round = "", { staged = false } = {}) {
  // The markers live outside the repository: the host-commit admission compares the working tree to its baseline and must not see them.
  const dir = mkdtempSync(join(nativeContractFixtureParent(), "native-goldfish-stop-pair-markers-")), tags = launches.map((_, index) => `${round}t${index}`);
  const children = launches.map((one, index) => {
    writeFileSync(join(dir, `launch-${index}.json`), JSON.stringify(one.input)); writeFileSync(join(dir, `returned-${index}.json`), JSON.stringify(one.returned));
    return stopChild({ root, tag: tags[index], dir, other: tags[(index + 1) % tags.length], launchPath: join(dir, `launch-${index}.json`), returnedPath: join(dir, `returned-${index}.json`), mode: staged ? (index === 0 ? (staged === "sibling-fails" ? "fail-after-commit" : "early") : staged === "simultaneous" ? "late-sim" : "late") : "sync" });
  });
  const exits = children.map((child) => new Promise((resolve) => child.once("exit", resolve)));
  try {
    const until = Date.now() + 120000;
    while (!tags.every((tag) => existsSync(join(dir, `admitted-${tag}`))) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(tags.every((tag) => existsSync(join(dir, `admitted-${tag}`))), `both launches were admitted: ${tags.map((tag) => existsSync(join(dir, `out-${tag}.json`)) ? readFileSync(join(dir, `out-${tag}.json`), "utf8") : "no result").join(" | ")} stderr: ${tags.map((tag) => readFileSync(join(dir, `stderr-${tag}.log`), "utf8").slice(0, 600)).join(" | ")}`);
    for (const one of launches) writeFileSync(join(root, one.file), one.content);
    writeFileSync(join(dir, "go"), "go");
    await Promise.all(exits);
  } finally { for (const child of children) child.kill(); }
  const results = tags.map((tag) => existsSync(join(dir, `out-${tag}.json`)) ? JSON.parse(readFileSync(join(dir, `out-${tag}.json`), "utf8")) : { thrown: "no result written" });
  rmSync(dir, { recursive: true, force: true });
  return results;
}

const cases = [
  { id: "NGSP1", name: "C19J-W242 (A): two real stops of one reply with disjoint scopes both land their host commits, the second on top of the first even though the first moved HEAD while the second waited for the commit lock", run: () => fixture(async ({ root }) => {
    const { repository, launch, original } = setup(root, { ownRuntime: false });
    const results = await concurrentPair(root, [launch(0), launch(1)]);
    for (const result of results) assert.equal(result.status, "authored-commit-recorded", JSON.stringify(results));
    const first = results.find((result) => git(root, "rev-parse", `${result.commit}^`) === original.candidate.commit), second = results.find((result) => result !== first);
    assert.ok(first && second, "one stop landed on the original candidate and the other on top of it");
    assert.equal(git(root, "rev-parse", `${first.commit}^`), original.candidate.commit, "the first stop landed on the original candidate");
    assert.equal(git(root, "rev-parse", `${second.commit}^`), first.commit, "the second stop landed on top of the first's host commit");
    assert.equal(git(root, "rev-parse", "HEAD"), second.commit);
    assertSiblingProof(repository, first.commit);
  }) },

  { id: "NGSP2", name: "C19J-W242 (A): a sibling advance that touches this slice's own scope is still refused, and the stop-failure result names the cause", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const one = launch(0);
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })).ok, true);
    // Another writer lands a commit on the slice's own path after the admission.
    writeFileSync(join(root, one.file), "export const value='expected'; // foreign change\n");
    git(root, "add", "--", one.file); git(root, "commit", "-q", "-m", "foreign change on the slice scope");
    writeFileSync(join(root, one.file), one.content);
    const result = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: one.returned }));
    assert.notEqual(result.status, "authored-commit-recorded", JSON.stringify(result));
    assert.equal(result.commit === "unknown" || result.commit === null || result.commit === undefined, true, JSON.stringify(result));
    assert.equal(result.detail?.reason, "native-concurrent-advance-touches-scope", JSON.stringify(result));
  }) },

  { id: "NGSP2R", name: "C28-HOST-COMMIT-RECOVERY (AC-108): after that refusal the failure text names the recovery command with the real root and dispatch id, the command lands the result on the advanced HEAD from the real pending state, and a second run changes nothing", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const one = launch(0);
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })).ok, true);
    writeFileSync(join(root, one.file), "export const value='expected'; // the Elephant's evidence commit inside the running scope\n");
    git(root, "add", "--", one.file); git(root, "commit", "-q", "-m", "docs: evidence written while the Goldfish ran");
    const advanced = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, one.file), one.content);
    const result = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: one.returned }));
    assert.notEqual(result.status, "authored-commit-recorded", JSON.stringify(result));
    assert.equal(result.detail?.reason, "native-concurrent-advance-touches-scope", JSON.stringify(result));
    // The text of that very failure names the one sanctioned command, complete.
    const dispatchId = one.input.tool_input.prompt.match(/"dispatchId":"([^"]+)"/u)?.[1];
    assert.ok(dispatchId, "the launch prompt names its dispatch");
    assert.match(nativeGoldfishHookMessage({ ...result, stopDispatchId: dispatchId }, { root }), new RegExp(`goldfish-host-commit-recover\\.mjs' plan --root '${root.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}' --dispatch-id ${dispatchId}`, "u"));
    // The recovery from the real pending state: plan, apply, apply again.
    const script = fileURLToPath(new URL("../scripts/goldfish-host-commit-recover.mjs", import.meta.url));
    const recover = (verb, ...rest) => { const out = spawnSync(process.execPath, [script, verb, "--root", root, ...rest], { encoding: "utf8" }); return { status: out.status, json: JSON.parse(out.stdout) }; };
    const plan = recover("plan").json;
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    assert.equal(plan.headAdvance?.touchesScope, true, JSON.stringify(plan));
    assert.equal(plan.headAdvance.to, advanced);
    const args = ["--dispatch-id", plan.dispatchId, ...plan.paths.flatMap((path) => ["--path", path]), "--expect-sha256", plan.planSha256];
    const applied = recover("apply", ...args);
    assert.equal(applied.json.status, "committed", JSON.stringify(applied.json));
    assert.equal(git(root, "rev-parse", `${applied.json.commit}^`), advanced);
    const again = recover("apply", ...args);
    assert.equal(again.status, 0, JSON.stringify(again.json));
    assert.equal(again.json.status, "already-recovered", JSON.stringify(again.json));
    assert.equal(git(root, "rev-parse", "HEAD"), applied.json.commit, "the second run made no commit");
  }) },

  { id: "NGSP3", name: "C19J-W242 (B): an admission refused at candidate-git after its queue row was written leaves the queue bytes unchanged, and a successor with an overlapping scope is admitted", run: () => fixture(({ root }) => {
    const { runtime, launch, original } = setup(root);
    const before = queueState(root);
    // QG-04, candidate 23 (PO tile 2026-11-09): a commit outside the slice's paths now admits (NGSP3A), so the candidate-git check is reached
    // with a HEAD the briefing cannot descend to. The intent of this case, the rollback of the row after that refusal, is unchanged.
    writeFileSync(join(root, "unrelated.txt"), "unrelated\n"); git(root, "add", "--", "unrelated.txt"); git(root, "commit", "-q", "-m", "unrelated");
    const refused = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: launch(0).input }, { git: foreignHead }));
    assert.equal(refused.ok, false, JSON.stringify(refused)); assert.equal(refused.code, "NGHS-CANDIDATE-MISMATCH", JSON.stringify(refused));
    assert.deepEqual(queueState(root), before, "the refused admission left the queue exactly as it was");
    const candidate = { commit: git(root, "rev-parse", "HEAD"), tree: git(root, "rev-parse", "HEAD^{tree}") };
    const successor = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: launch(0, { id: "SLICE-0B", candidate }).input }));
    assert.equal(successor.ok, true, JSON.stringify(successor));
    void original;
  }) },

  { id: "NGSP3A", name: "candidate 23 (PO tile 2026-11-09): a briefing behind a checkout that advanced only outside its paths is admitted, and its host commit lands on that advance", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const one = launch(0);
    writeFileSync(join(root, "unrelated.txt"), "unrelated\n"); git(root, "add", "--", "unrelated.txt"); git(root, "commit", "-q", "-m", "unrelated");
    const advanced = git(root, "rev-parse", "HEAD");
    const admitted = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input }));
    assert.equal(admitted.ok, true, JSON.stringify(admitted));
    writeFileSync(join(root, one.file), one.content);
    const result = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: one.returned }));
    assert.equal(result.status, "authored-commit-recorded", JSON.stringify(result));
    assert.equal(git(root, "rev-parse", `${result.commit}^`), advanced, "the host commit sits on the advanced checkout");
  }) },

  { id: "NGSP3A2", name: "candidate 23: an advance that touches the briefing's own path stays refused before anything is admitted", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const one = launch(0);
    writeFileSync(join(root, one.file), "export const value='foreign';\n"); git(root, "add", "--", one.file); git(root, "commit", "-q", "-m", "foreign change on the slice scope");
    const refused = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input }));
    assert.equal(refused.ok, false, JSON.stringify(refused));
    assert.equal(refused.code, "SQ-ITEM-CANDIDATE-DRIFT", JSON.stringify(refused));
  }) },

  { id: "NGSP3B", name: "C19J-W242 (B): an admission refused at the role check after its queue row was written leaves the queue bytes unchanged, and the same slice is admitted again", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const before = queueState(root);
    const refused = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: launch(0, { role: "pipeline-core:goldfish-deep" }).input }));
    assert.equal(refused.ok, false, JSON.stringify(refused)); assert.equal(refused.code, "NGHS-ROLE-MISMATCH", JSON.stringify(refused));
    assert.deepEqual(queueState(root), before, "the refused admission left the queue exactly as it was");
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: launch(0, { id: "SLICE-0B" }).input })).ok, true, "a successor on the same scope is not held");
  }) },

  { id: "NGSP4", name: "C19J-W242 (B): a sibling's queue row written between the refused admission's write and its rollback is never removed by the rollback, and the admission's own row is", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    writeFileSync(join(root, "unrelated.txt"), "unrelated\n"); git(root, "add", "--", "unrelated.txt"); git(root, "commit", "-q", "-m", "unrelated");
    let wrote = false;
    const refused = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: launch(0).input }, {
      // QG-04, candidate 23: the refusal is reached through a foreign HEAD, see NGSP3.
      git: (rootArg, args) => { if (!wrote) { wrote = true; siblingRow(root, "SIBLING-ROW", "src/second.mjs"); } return foreignHead(rootArg, args); } }));
    assert.equal(refused.code, "NGHS-CANDIDATE-MISMATCH", JSON.stringify(refused));
    assert.equal(wrote, true, "the sibling wrote its row after the admission's row");
    const ids = rowIds(root);
    assert.equal(ids.includes("SIBLING-ROW"), true, `the sibling's row survives: ${JSON.stringify(ids)}`);
    assert.equal(ids.includes("SLICE-0"), false, `the refused admission's own row is gone: ${JSON.stringify(ids)}`);
    assert.equal(ids.includes("BATCH-CRITIC"), false, `no critic row the admission added stays: ${JSON.stringify(ids)}`);
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: launch(0, { id: "SLICE-0B", candidate: { commit: git(root, "rev-parse", "HEAD"), tree: git(root, "rev-parse", "HEAD^{tree}") } }).input })).ok, true);
  }) },

  { id: "NGSP5", name: "C19J-W242 (B): a rollback that leaves the row behind for any reason (lock held, row changed, queue invalid) is counted and named, and receives the rollback window", run: () => {
    const window = { startMs: Date.now(), budgetMs: 300000 }, seen = [];
    const outcomes = [{ status: "restored" }, { status: "refused", code: "SDC-LOCK-HELD" }, { status: "unchanged", code: "SQ-ROLLBACK-CHANGED" }, { status: "unchanged", code: "SQ-ROLLBACK-INVALID" }, { status: "unchanged", code: "SQ-ROLLBACK-ROW-ABSENT" }];
    const retained = restoreWrittenQueueRows(outcomes.map((_, index) => index), { rollback: window }, (row, deadline) => { seen.push(deadline); return outcomes[row]; });
    assert.equal(retained, 3, "the lock, changed and invalid outcomes leave a row behind; a restored row and an already absent row do not");
    assert.equal(seen.every((deadline) => deadline === window), true, "every rollback receives the rollback window to wait within");
  } },

  // C19K-W245 (AC-108): the receipt of the second stop of a pair names its sibling's pending state. A registry read in a process that holds no operation
  // yet used to look that sibling up before the scan had reached it, so whether the registry stayed readable depended on the order of two file names.
  // Both orders of one pair run, so exactly one of them has the receipt-bearing state ahead of its sibling's.
  { id: "NGSP6", name: "C19K-W245: after a pair whose second stop landed on its sibling's commit, a later process reads the registry, in either order of the two pending states", run: () => {
    for (const order of [[0, 1], [1, 0]]) fixture(({ root }) => {
      const { runtime, launch } = setup(root), launches = [launch(0), launch(1)];
      landPair(runtime, root, order.map((index) => launches[index]));
      const inspect = inspectRegistry(root);
      assert.equal(inspect.status, 0, `order ${order}: ${inspect.text}`);
      assert.deepEqual(registryProblems(inspect), [], `order ${order}: the registry stays readable after the pair: ${inspect.text}`);
    });
  } },

  { id: "NGSP7", name: "C19K-W245: with no registry member left for the settled pending states of a pair (registry initialized anew) a later admission is not refused, and the ordinary heal keeps the registry readable across another pair", run: () => fixture(async ({ root }) => {
      const { launch, repository } = setup(root, { ownRuntime: false });
      for (const result of await concurrentPair(root, [launch(0), launch(1)], "a")) assert.equal(result.status, "authored-commit-recorded", JSON.stringify(result));
      // The settled pending states stay while the registry holds no member for them: it is initialized anew, as after a move-aside.
      const registry = join(repository.commonDir, "agent-pipeline/session-authority");
      rmSync(registry, { recursive: true, force: true });
      const current = inspectSignedDescriptorCustodyRepository(root); // HEAD moved with the pair
      initializeSessionAuthorityRegistry({ repository: current }, createSessionAuthorityParticipantPorts({ repository: current }));
      const empty = inspectRegistry(root);
      assert.deepEqual(registryProblems(empty), [], `a registry without members for the settled pending states reads: ${empty.text}`);
      // A second pair over the leftovers: each later pair is bound to the commit the earlier one left.
      const next = () => ({ candidate: { commit: git(root, "rev-parse", "HEAD"), tree: git(root, "rev-parse", "HEAD^{tree}") } });
      for (const result of await concurrentPair(root, [launch(2, next()), launch(3, next())], "b")) assert.equal(result.status, "authored-commit-recorded", JSON.stringify(result));
      const over = inspectRegistry(root);
      assert.deepEqual(registryProblems(over), [], `readable after a pair over the leftover settled pending states: ${over.text}`);
      // The ordinary heal retires the settled pending states on its own, and the registry stays readable across one more pair.
      const healed = runCli(ROUTINE, ["run", "heal", "--root", root, "--reason", "C19K-W245 heal after pairs"]);
      assert.equal(healed.status, 0, healed.text);
      assert.ok((healed.json?.settledPending?.retiredPending ?? []).length >= 4, `heal retired the settled pending states: ${healed.text}`);
      assert.deepEqual(registryProblems(inspectRegistry(root)), [], "readable after the ordinary heal");
      for (const result of await concurrentPair(root, [launch(0, { id: "SLICE-0C", ...next() }), launch(1, { id: "SLICE-1C", ...next() })], "c")) assert.equal(result.status, "authored-commit-recorded", JSON.stringify(result));
      const after = inspectRegistry(root);
      assert.deepEqual(registryProblems(after), [], `readable after the heal and another pair: ${after.text}`);
  }) },

  // The lineage check is the one the scan runs for a receipt that names a sibling: a receipt whose sibling pending state is gone still refuses by name.
  { id: "NGSP8", name: "C19K-W245: a receipt that names a sibling pending state which is not there still refuses the registry read by name (the check is not weakened)", run: () => fixture(({ root }) => {
    const { runtime, launch, repository } = setup(root);
    landPair(runtime, root, [launch(0), launch(1)]);
    const dir = join(repository.commonDir, "agent-pipeline/run/native-goldfish-host-commit"), names = readdirSync(dir);
    const proof = names.filter((name) => name.startsWith("observation-")).map((name) => JSON.parse(readFileSync(join(dir, name), "utf8"))).flatMap((row) => row.foreignCommits ?? [])[0];
    assert.ok(proof, "the second stop's receipt names its sibling");
    const sibling = names.filter((name) => name.startsWith("pending-")).find((name) => createHash("sha256").update(readFileSync(join(dir, name))).digest("hex") === proof.pendingSha256);
    assert.ok(sibling, "the sibling's pending state is on disk");
    for (const name of names) if (name === sibling || (name.startsWith("authority-") && name.includes(proof.pendingSha256))) rmSync(join(dir, name));
    const inspect = inspectRegistry(root);
    assert.deepEqual(registryProblems(inspect).map((row) => [row.producerId, row.reason]), [["native-goldfish", "native-concurrent-receipt-lineage"]], inspect.text);
  }) },

  // C19K-W246 (AC-108): a HEAD advance that touches none of the slice's write scope, check or dependency paths is accepted wherever it comes from.
  { id: "NGSP9", name: "C19K-W246 (A): a second stop whose terminal preparation holds a repository inspected before the first stop's host commit moved HEAD rebinds and lands its own host commit on top", run: () => fixture(async ({ root }) => {
    const { launch, original } = setup(root, { ownRuntime: false });
    const results = await concurrentPair(root, [launch(0), launch(1)], "", { staged: true });
    for (const result of results) assert.equal(result.status, "authored-commit-recorded", JSON.stringify(results));
    assert.equal(git(root, "rev-parse", `${results[0].commit}^`), original.candidate.commit, "the early stop landed on the original candidate");
    assert.equal(git(root, "rev-parse", `${results[1].commit}^`), results[0].commit, "the late stop landed on top of the early stop's host commit");
    assert.equal(git(root, "rev-parse", "HEAD"), results[1].commit);
  }) },

  { id: "NGSP9B", name: "C19K-W246 (B): an ordinary commit on another path between the slice's base and its stop (not a Goldfish host commit) does not stop the host commit", run: () => fixture(({ root }) => {
    const { runtime, launch, original } = setup(root);
    const one = launch(0);
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })).ok, true);
    writeFileSync(join(root, "plan-note.txt"), "an ordinary orchestrator commit\n"); git(root, "add", "--", "plan-note.txt"); git(root, "commit", "-q", "-m", "plan document");
    const advanced = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, one.file), one.content);
    const result = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: one.returned }));
    assert.equal(result.status, "authored-commit-recorded", JSON.stringify(result));
    assert.equal(git(root, "rev-parse", `${result.commit}^`), advanced, "the host commit sits on the advanced HEAD");
    assert.notEqual(advanced, original.candidate.commit);
    assert.deepEqual(registryProblems(inspectRegistry(root)), [], "the registry reads after a host commit on an advanced HEAD without sibling proof");
  }) },

  { id: "NGSP9C", name: "C19K-W246 (B): an ordinary commit that touches the slice's check path still refuses with a named stop-failure record, and commits nothing", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const one = launch(0);
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })).ok, true);
    writeFileSync(join(root, "src/change.test.mjs"), "// an ordinary commit on the slice's check\n"); git(root, "add", "--", "src/change.test.mjs"); git(root, "commit", "-q", "-m", "ordinary commit on the check");
    const head = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, one.file), one.content);
    const result = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: one.returned }));
    assert.notEqual(result.status, "authored-commit-recorded", JSON.stringify(result));
    assert.equal(result.detail?.reason, "native-concurrent-advance-touches-scope", JSON.stringify(result));
    assert.equal(git(root, "rev-parse", "HEAD"), head, "nothing was committed on top of the advance");
  }) },

  // C28-MIXED-LINEAGE (AC-108, PO tile 2026-11-11): a history that holds BOTH a sibling's proven host commit and an ordinary commit of the orchestrator used to
  // refuse native-concurrent-unowned-head (live, twice, candidate 28 build). Each kind is admitted alone; the mix is admitted when every commit is disjoint from this
  // slice's write scope, check and dependency paths (the receipt then takes the moved-head form, no sibling lineage is claimed).
  { id: "NGSP9C2", name: "C28-MIXED-LINEAGE: a sibling's host commit followed by an ordinary commit of the orchestrator on another path does not stop the next host commit", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const [first, second] = [launch(0), launch(1)];
    for (const one of [first, second]) assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })).ok, true, one.id);
    for (const one of [first, second]) writeFileSync(join(root, one.file), one.content);
    const landedFirst = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: first.returned }));
    assert.equal(landedFirst.status, "authored-commit-recorded", JSON.stringify(landedFirst));
    writeFileSync(join(root, "plan-note.txt"), "an ordinary orchestrator commit after the sibling\n"); git(root, "add", "--", "plan-note.txt"); git(root, "commit", "-q", "-m", "plan document");
    const advanced = git(root, "rev-parse", "HEAD");
    const landedSecond = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: second.returned }));
    assert.equal(landedSecond.status, "authored-commit-recorded", JSON.stringify(landedSecond));
    assert.equal(git(root, "rev-parse", `${landedSecond.commit}^`), advanced, "the host commit sits on the mixed history");
    assert.equal(git(root, "show", "-s", "--format=%s", landedFirst.commit).length > 0, true);
    assert.deepEqual(registryProblems(inspectRegistry(root)), [], "the registry reads after a host commit on a mixed history");
  }) },

  { id: "NGSP9C3", name: "C28-MIXED-LINEAGE: an ordinary commit followed by a sibling's host commit that sits on it does not stop the next host commit either", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const [first, second] = [launch(0), launch(1)];
    for (const one of [first, second]) assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })).ok, true, one.id);
    writeFileSync(join(root, "plan-note.txt"), "an ordinary orchestrator commit before the sibling\n"); git(root, "add", "--", "plan-note.txt"); git(root, "commit", "-q", "-m", "plan document");
    for (const one of [first, second]) writeFileSync(join(root, one.file), one.content);
    const landedFirst = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: first.returned }));
    assert.equal(landedFirst.status, "authored-commit-recorded", JSON.stringify(landedFirst));
    const landedSecond = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: second.returned }));
    assert.equal(landedSecond.status, "authored-commit-recorded", JSON.stringify(landedSecond));
    assert.equal(git(root, "rev-parse", `${landedSecond.commit}^`), landedFirst.commit, "the host commit sits on the sibling's commit, which sits on the ordinary one");
    assert.deepEqual(registryProblems(inspectRegistry(root)), [], "the registry reads after that mixed history");
  }) },

  { id: "NGSP9C4", name: "C28-MIXED-LINEAGE: in a mixed history an ordinary commit that touches this slice's check path is still refused by name and nothing is committed", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const [first, second] = [launch(0), launch(1)];
    for (const one of [first, second]) assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })).ok, true, one.id);
    for (const one of [first, second]) writeFileSync(join(root, one.file), one.content);
    const landedFirst = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: first.returned }));
    assert.equal(landedFirst.status, "authored-commit-recorded", JSON.stringify(landedFirst));
    writeFileSync(join(root, "src/second.test.mjs"), "// an ordinary commit on the second slice's check\n"); git(root, "add", "--", "src/second.test.mjs"); git(root, "commit", "-q", "-m", "ordinary commit on the check");
    const head = git(root, "rev-parse", "HEAD");
    const landedSecond = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: second.returned }));
    assert.notEqual(landedSecond.status, "authored-commit-recorded", JSON.stringify(landedSecond));
    assert.equal(git(root, "rev-parse", "HEAD"), head, "nothing was committed on top of the mixed history");
  }) },

  // The real Windows case: the second stop starts its terminal preparation while the first stop is inside, and then finishing, its host commit.
  { id: "NGSP9D", name: "C19K-W246 (A): simultaneous: a second stop whose terminal preparation starts once the first stop's host commit moved HEAD, while that stop is still writing, lands its own host commit with the first one as its sibling proof", run: () => fixture(async ({ root }) => {
    const { repository, launch, original } = setup(root, { ownRuntime: false });
    const results = await concurrentPair(root, [launch(0), launch(1)], "", { staged: "simultaneous" });
    for (const result of results) assert.equal(result.status, "authored-commit-recorded", JSON.stringify(results));
    assert.equal(git(root, "rev-parse", `${results[0].commit}^`), original.candidate.commit);
    assert.equal(git(root, "rev-parse", `${results[1].commit}^`), results[0].commit, "the late stop landed on top of the early stop's host commit");
    assertSiblingProof(repository, results[0].commit);
    assert.deepEqual(registryProblems(inspectRegistry(root)), [], "the registry reads after the simultaneous pair");
  }) },
  { id: "NGSP9E", name: "K-34: three real stops of one reply with disjoint scopes all land their host commits in one linear chain, although each later one meets HEAD moved by a sibling's host commit", run: () => fixture(async ({ root }) => {
    const { launch, original } = setup(root, { ownRuntime: false });
    const results = await concurrentPair(root, [launch(0), launch(1), launch(2)]);
    for (const result of results) assert.equal(result.status, "authored-commit-recorded", JSON.stringify(results).slice(0, 3000));
    const chain = git(root, "rev-list", "--reverse", `${original.candidate.commit}..HEAD`).split("\n").filter(Boolean);
    assert.deepEqual([...chain].sort(), results.map((result) => result.commit).sort(), "the three host commits are exactly the new history");
    assert.deepEqual(registryProblems(inspectRegistry(root)), [], "the registry reads after the three stops");
  }) },
  { id: "NGSP9F", name: "K-34: a sibling stop that made its host commit and then failed leaves no lineage proof; the next stop refuses at once by name (sibling and commit) instead of waiting out its settle budget, and commits nothing", run: () => fixture(async ({ root }) => {
    // Two real stops in their own processes, as in Glossover's run: the first commits and then fails after the commit (its platform stop
    // did with the K-29 code), writes its stop outcome and never writes the lineage proof; the second starts its terminal preparation only then.
    const { launch, original } = setup(root, { ownRuntime: false });
    const first = launch(0), started = Date.now();
    const [failed, second] = await concurrentPair(root, [first, launch(1)], "", { staged: "sibling-fails" });
    const elapsed = Date.now() - started;
    assert.notEqual(failed.status, "authored-commit-recorded", JSON.stringify(failed));
    assert.match(String(failed.commit), /^[0-9a-f]{40}$/u, `the first stop made its host commit before it failed: ${JSON.stringify(failed)}`);
    assert.equal(git(root, "rev-parse", `${failed.commit}^`), original.candidate.commit);
    assert.equal(second.code, "NGHF-COMMIT-EXCEPTION", JSON.stringify(second));
    assert.equal(second.detail?.reason, "native-concurrent-sibling-commit-unrecorded", JSON.stringify(second));
    assert.equal(git(root, "rev-parse", "HEAD"), failed.commit, "the second stop committed nothing");
    assert.ok(elapsed < 60000, `refused without waiting out the settle budget (${elapsed} ms for the whole pair)`);
    const message = nativeGoldfishHookMessage(second, { root });
    assert.match(message, new RegExp(`host commit of ${first.id} \\(host commit ${failed.commit.slice(0, 12)}\\)`), message);
    assert.match(message, /Recover that sibling first/u, message);
  }) },

  // C30K-K14 (AC-112, closest accepted criterion): a recovery commit of the Coordinator on a path of a lane that is still unsettled (no integrated or cancelled queue row)
  // stays refused for a running sibling's host commit: it may be that lane's own host commit whose proof is not written yet (the settle rule of C19K-W246).
  { id: "NGSPK14A", name: "C30K-K14 (AC-112): a sibling that is still unsettled keeps refusing an ordinary commit on its paths by name, and nothing is committed", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const [first, second] = [launch(0), launch(1)];
    for (const one of [first, second]) assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: one.input })).ok, true, one.id);
    writeFileSync(join(root, first.file), first.content); git(root, "add", "--", first.file); git(root, "commit", "-q", "-m", "docs: a commit on the running lane's path");
    const head = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, second.file), second.content);
    const refused = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: second.returned }, { lockWait: { budgetMs: 0 } }));
    assert.notEqual(refused.status, "authored-commit-recorded", JSON.stringify(refused));
    assert.equal(refused.detail?.reason, "native-concurrent-unowned-head", JSON.stringify(refused));
    assert.equal(git(root, "rev-parse", "HEAD"), head, "nothing was committed on top of the commit");
  }) },

  // C72 W4-RT3 (AC-264, the closest accepted criterion): one lost registry-lock race must not serialize a whole parallel wave. Each case below is one repair route.
  // Measured on the C72 build: a Goldfish whose host commit landed but whose terminal release was lost keeps its member armed (W3-R1); a sibling whose stop failed
  // before its commit, recovered by the recovery command, kept its member armed too (W3-CL2).
  { id: "W4RT3-1", name: "C72 W4-RT3 (1): the recovery command's repeat for a dispatch whose host commit landed releases exactly that dispatch's armed member and no other; the recovery landing of the uncommitted sibling retires its own member", run: () => fixture(async ({ root }) => {
    const { launch } = setup(root, { ownRuntime: false });
    const first = launch(0), second = launch(1);
    const [failed, refused] = await concurrentPair(root, [first, second], "", { staged: "sibling-fails" });
    assert.match(String(failed.commit), /^[0-9a-f]{40}$/u, `the first stop made its host commit before it failed: ${JSON.stringify(failed)}`);
    assert.equal(refused.detail?.reason, "native-concurrent-sibling-commit-unrecorded", JSON.stringify(refused));
    assert.deepEqual(armedDispatches(root), [first.id, second.id], "both members are still armed after the two stops");
    // W3-R1: the commit exists and only its release was lost; the repeat names that and releases that member only.
    const repeat = runCli(RECOVER, ["apply", "--root", root, "--dispatch-id", first.id, "--expect-sha256", "0".repeat(64)]);
    assert.equal(repeat.json?.status, "already-recovered", repeat.text);
    assert.equal(repeat.json.memberRetire?.status, "retired", repeat.text);
    assert.deepEqual(armedDispatches(root), [second.id], "only the member of the proven dispatch was released; the sibling's member is untouched");
    // W3-CL2: the recovery commit of the uncommitted sibling retires the member it settled.
    const planned = runCli(RECOVER, ["plan", "--root", root, "--dispatch-id", second.id]);
    assert.equal(planned.json?.status, "ready", planned.text);
    const applied = runCli(RECOVER, ["apply", "--root", root, "--dispatch-id", second.id, ...planned.json.paths.flatMap((path) => ["--path", path]), "--expect-sha256", planned.json.planSha256]);
    assert.equal(applied.json?.status, "committed", applied.text);
    assert.equal(applied.json.memberRetire?.status, "retired", applied.text);
    assert.deepEqual(armedDispatches(root), [], "no member is left armed once both commits are proven");
  }) },
  { id: "W4RT3-2", name: "C72 W4-RT3 (2): routine-repair heal without --no-goldfish-running releases the member of a dispatch whose host commit landed while another Goldfish still runs, and leaves the live member armed", run: () => fixture(async ({ root }) => {
    const { launch } = setup(root, { ownRuntime: false });
    const first = launch(0), second = launch(1);
    const [failed] = await concurrentPair(root, [first, second], "", { staged: "sibling-fails" });
    assert.match(String(failed.commit), /^[0-9a-f]{40}$/u, JSON.stringify(failed));
    assert.deepEqual(armedDispatches(root), [first.id, second.id]);
    const healed = runCli(ROUTINE, ["run", "heal", "--root", root, "--reason", "w4rt3: a lost terminal release left the member of a landed dispatch armed"]);
    assert.deepEqual(healed.json?.settledPending?.settledMembers?.retired?.map((row) => row.dispatchId), [first.id], healed.text);
    assert.deepEqual(armedDispatches(root), [second.id], "the live dispatch's member stays armed");
  }) },
  { id: "W4RT3-2P", name: "C72 W4-RT3 (2): planSettledMembers lifts the live-record veto only for a reservation settled by a commit that is present; a native integration, a cancellation, a missing commit and an open reservation keep it", run: () => {
    const sha = (letter) => letter.repeat(64), commit = "a".repeat(40);
    const members = ["A", "B", "C", "D", "E"].map((letter) => ({ memberId: `m-${letter}`, phase: "armed", bindingSha256: sha(letter.toLowerCase()) }));
    const row = (letter, settled, extra = {}) => ({ pending: `pending-claude-${sha(letter.toLowerCase())}.json`, bindingSha256: sha(letter.toLowerCase()), dispatchId: `D-${letter}`, sliceId: `D-${letter}`, settled, commit: null, ...extra });
    const reservations = [row("A", "integrated-by-commit", { commit }), row("B", "integrated-by-commit"), row("C", "integrated"), row("D", "cancelled"), row("E", null)];
    const liveness = { records: ["A", "B", "C", "D", "E"].map((letter) => ({ taskId: `D-${letter}`, verdict: "alive" })) };
    const plan = planSettledMembers({ members, reservations, liveness });
    assert.deepEqual(plan.retire.map((entry) => entry.dispatchId), ["D-A"], JSON.stringify(plan));
    assert.deepEqual(plan.kept.map((entry) => entry.memberId).sort(), ["m-B", "m-C", "m-D", "m-E"], JSON.stringify(plan));
    const quiet = planSettledMembers({ members, reservations, liveness: { records: [] } });
    assert.deepEqual(quiet.retire.map((entry) => entry.dispatchId), ["D-A", "D-B", "D-C", "D-D"], "without a live record the rule is unchanged");
  } },
  { id: "W4RT3-3A", name: "C72 W4-RT3 (3): an admission refused native-concurrent-unowned-head by the host commit of a sibling that is settled and still armed names the exact retire-settled-members repair for that dispatch", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const [first, third] = [launch(0), launch(2)];
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: first.input })).ok, true);
    landCommit(root, first, true);
    const refused = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: third.input }));
    assert.equal(refused.ok, false, JSON.stringify(refused));
    assert.equal(refused.reason, "native-concurrent-unowned-head", JSON.stringify(refused));
    assert.match(String(refused.repair).slice(0, 800), new RegExp(`session-authority-repair\\.mjs retire-settled-members --root \\S+ --reason "[^"]+" --dispatch-id ${first.id}\\b`, "u"), String(refused.repair));
  }) },
  { id: "W4RT3-3B", name: "C72 W4-RT3 (3): the same refusal for a sibling that is still unsettled (a live lane) never names the retire", run: () => fixture(({ root }) => {
    const { runtime, launch } = setup(root);
    const [first, third] = [launch(0), launch(2)];
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: first.input })).ok, true);
    landCommit(root, first, false);
    const refused = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: third.input }));
    assert.equal(refused.ok, false, JSON.stringify(refused));
    assert.equal(refused.reason, "native-concurrent-unowned-head", JSON.stringify(refused));
    assert.doesNotMatch(String(refused.repair ?? ""), /retire-settled-members/u, String(refused.repair));
  }) },
  { id: "W4RT3-3C", name: "C72 W4-RT3 (3): native-concurrent-sibling-commit-unrecorded for a settled armed sibling names the retire of that dispatch; for an unsettled one it names the recovery command of that dispatch", run: () => fixture(({ root }) => {
    const { repository, runtime, launch } = setup(root);
    const [first, third] = [launch(0), launch(2)];
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: first.input })).ok, true);
    const commit = landCommit(root, first, true);
    assert.equal(writeNativeGoldfishStopOutcome({ commonDir: repository.commonDir, dispatchId: first.id, result: { status: "recovery-required", commit }, message: "fixture" }), true);
    const settled = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: third.input }));
    assert.equal(settled.reason, "native-concurrent-sibling-commit-unrecorded", JSON.stringify(settled));
    assert.match(String(settled.repair).slice(0, 800), new RegExp(`retire-settled-members --root \\S+ --reason "[^"]+" --dispatch-id ${first.id}\\b`, "u"), String(settled.repair));
  }) },
  { id: "W4RT3-3D", name: "C72 W4-RT3 (3): an unsettled failed sibling's refusal names the recovery command with that dispatch id", run: () => fixture(({ root }) => {
    const { repository, runtime, launch } = setup(root);
    const [first, third] = [launch(0), launch(2)];
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: first.input })).ok, true);
    const commit = landCommit(root, first, false);
    assert.equal(writeNativeGoldfishStopOutcome({ commonDir: repository.commonDir, dispatchId: first.id, result: { status: "recovery-required", commit }, message: "fixture" }), true);
    const refused = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: third.input }));
    assert.equal(refused.reason, "native-concurrent-sibling-commit-unrecorded", JSON.stringify(refused));
    assert.match(String(refused.repair).slice(0, 800), new RegExp(`goldfish-host-commit-recover\\.mjs plan --root \\S+ --dispatch-id ${first.id}\\b`, "u"), String(refused.repair));
    assert.doesNotMatch(String(refused.repair), /retire-settled-members/u, String(refused.repair));
  }) },
  { id: "W4RT3-4", name: "C72 W4-RT3 (4): the item-delivery readback that slice-queue progress uses answers while another process holds the registry lock when it is asked lock-free, and a read that races a write is a typed note, not a refusal of the verb", run: () => fixture(async ({ root }) => {
    const { repository, runtime, launch } = setup(root);
    const first = launch(0);
    assert.equal(runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input: first.input })).ok, true);
    const dir = mkdtempSync(join(nativeContractFixtureParent(), "native-goldfish-lock-holder-"));
    const holder = spawn(process.execPath, ["--input-type=module", "-e",
      `import {existsSync,writeFileSync} from 'node:fs';import {join} from 'node:path';`
      + `import {inspectSignedDescriptorCustodyRepository} from ${JSON.stringify(new URL("./worktree-lifecycle.mjs", import.meta.url).href)};`
      + `import {withSessionAuthorityBoundary} from ${JSON.stringify(new URL("./session-authority-registry.mjs", import.meta.url).href)};`
      + `const dir=${JSON.stringify(dir)};const repository=inspectSignedDescriptorCustodyRepository(${JSON.stringify(root)});`
      + `withSessionAuthorityBoundary({repository},()=>{writeFileSync(join(dir,'held'),'1');const until=Date.now()+60000;while(!existsSync(join(dir,'release'))&&Date.now()<until)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);});`],
    { stdio: ["ignore", "ignore", openSync(join(dir, "holder.log"), "w")] });
    const exited = new Promise((resolve) => holder.once("exit", resolve));
    try {
      const until = Date.now() + 30000;
      while (!existsSync(join(dir, "held")) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 25));
      assert.ok(existsSync(join(dir, "held")), `the holder took the registry lock: ${readFileSync(join(dir, "holder.log"), "utf8").slice(0, 600)}`);
      // Control: the held lock blocks the locked readback (refused after the bounded wait), so the lock-free answers below prove something.
      const locked = inspectNativeGoldfishItemDelivery({ root });
      assert.equal(locked.status, "refused", JSON.stringify(locked));
      // The verb itself, in a fresh process on the governed course, while the lock is held.
      const verb = spawnSync(process.execPath, [new URL("../scripts/slice-queue.mjs", import.meta.url).pathname, "progress", "--root", root], { cwd: root, encoding: "utf8", timeout: 60000 });
      let progress = null; try { progress = JSON.parse(verb.stdout); } catch { /* asserted below */ }
      assert.equal(progress?.registry?.status, "observed", `${verb.stdout.slice(0, 800)} ${verb.stderr.slice(0, 400)}`);
      assert.deepEqual(progress.registry.active.map((item) => item.dispatchId), [first.id]);
      const free = inspectNativeGoldfishItemDelivery({ root, lockFree: true });
      assert.equal(free.status, "observed", JSON.stringify(free));
      assert.deepEqual(free.items.map((item) => [item.dispatchId, item.phase]), [[first.id, "active"]]);
      // A scan whose catalogue generation moves for as long as the budget lasts is a read that raced a write: a typed note, never a thrown refusal.
      let tick = 0;
      const raced = inspectNativeGoldfishItemDelivery({ root, lockFree: true, generationOf: () => `g${tick++}`, lockWait: { budgetMs: 0 } });
      assert.equal(raced.status, "refused", JSON.stringify(raced));
      assert.equal(raced.code, "SQ-ITEM-READ-RACED", JSON.stringify(raced));
      assert.match(String(raced.note), /write|race/iu, JSON.stringify(raced));
    } finally { writeFileSync(join(dir, "release"), "1"); await exited; holder.kill(); rmSync(dir, { recursive: true, force: true }); }
    assert.ok(repository.commonDir.length > 0);
  }) },
  // C72 W6-RC2 (AC-264 is the closest existing accepted criterion; placed here because case ids stay in ascending order): the heal sentence of the unrecorded sibling commit names the targeted repairs of THAT sibling before the registry-wide heal. A fixed result, no real concurrency; it sits next to NGSP9F in meaning (NGSP9F pins the sentence "Recover that sibling first" through two real stops).
  { id: "W6RC2-HEAL", name: "C72 W6-RC2: the heal sentence of native-concurrent-sibling-commit-unrecorded names the recovery plan and retire-settled-members --dispatch-id of the named sibling, both before the registry-wide heal", run: () => {
    const siblingId = "C72-SIBLING-ONE";
    const message = nativeGoldfishHookMessage({ status: "failed", code: "NGHF-COMMIT-EXCEPTION", dispatchId: "C72-SECOND", detail: { reason: "native-concurrent-sibling-commit-unrecorded", errorMessage: `HEAD was moved by sibling ${siblingId} commit 0123456789abcdef` } }, { root: "/project" });
    const recover = message.indexOf(`goldfish-host-commit-recover.mjs plan --root <root> --dispatch-id ${siblingId} `);
    const retire = message.indexOf(`session-authority-repair.mjs retire-settled-members --root <root> --reason "<why>" --dispatch-id ${siblingId}`);
    const heal = message.indexOf("routine-repair.mjs run heal");
    assert.ok(recover >= 0 && retire > recover && heal > retire, `the sentence names the recovery, then the retire, then the registry-wide heal, in that order: ${message}`);
    assert.match(message, /Recover that sibling first/u, message);
    assert.match(message, new RegExp(`host commit of ${siblingId} \\(host commit 0123456789abcdef\\)`, "u"), message);
  } },
  // C73 G1 item 7 (B25 rest; AC-264 closest accepted criterion): the same order for native-concurrent-unowned-head: this dispatch's recovery plan, then the targeted retire, and the
  // registry-wide heal last (and only as the last resort). Any other cause names no heal at all, so there is nothing to reorder there.
  { id: "WG1-HEAL", name: "C73 G1: the heal sentence of native-concurrent-unowned-head names this dispatch's recovery plan and the targeted retire before the registry-wide heal; another cause names no heal", run: () => {
    const message = nativeGoldfishHookMessage({ status: "failed", code: "NGHF-COMMIT-EXCEPTION", dispatchId: "C73-OWN", causeReason: "native-concurrent-unowned-head" }, { root: "/project" });
    const recover = message.indexOf("goldfish-host-commit-recover.mjs plan --root <root> --dispatch-id C73-OWN ");
    const retire = message.indexOf("session-authority-repair.mjs retire-settled-members --root <root> --reason \"<why>\" --dispatch-id <sibling dispatch id>");
    const heal = message.indexOf("routine-repair.mjs run heal");
    assert.ok(recover >= 0 && retire > recover && heal > retire, `recovery plan, then the targeted retire, then the registry-wide heal: ${message}`);
    assert.match(message, /last resort/u, message);
    assert.equal(nativeGoldfishHookMessage({ status: "failed", code: "NGHF-COMMIT-EXCEPTION", dispatchId: "C73-OWN", causeReason: "some-other-cause" }, { root: "/project" }).includes("routine-repair.mjs run heal"), false);
  } },
];

const fd =process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w") : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases, fd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
