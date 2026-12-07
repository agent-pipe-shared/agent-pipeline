// SPDX-License-Identifier: SUL-1.0
// C72 W2-P pins (AC-264 binding): approve-plan publishes the chosen ADR drafts inside its own bound transaction (B29), and the planning refusals name their cause
// and the admitted route (B11 rest, C2, C48, C50, C5). Cases come from the intake rows, never from the implementation.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as fxt from "../architecture-prospective-materialization.fixture.mjs";
import * as ps from "../../scripts/pipeline-state.mjs";
import * as c14 from "../../scripts/pipeline-state-c34-14.mjs";
import { psFacadeOps } from "../../scripts/pipeline-state-c34-1.mjs";
import * as policy from "../dispatch-policy.mjs";
import * as briefing from "../design-review-briefing.mjs";
import * as continuity from "../architecture-decision-continuity.mjs";
import { inspectArchitectureDesign } from "../architecture-design.mjs";
import { validatePoGateAuthorityForRepository } from "../po-gate-authority.mjs";
import { readOpenDecisionsForPo } from "../signed-proof-wait.mjs";
import { readEffectiveDesignArchitectureAuthority } from "../design-decision-bindings.mjs";
import { gateDefinitionChangeReadback } from "../gate-definition-changes.mjs";

const approveArgv = (f) => ["approve-plan", "--by", "synthetic-po", "--design-approval-request", f.requestPath];
const refuse = (f, argv, deps = {}) => {
  const logs = [], old = { log: console.log, error: console.error };
  console.log = console.error = (...args) => logs.push(args.map(String).join(" "));
  let status;
  try { status = ps.run(argv, { dir: f.dir, now: () => fxt.AT, ...deps }); } finally { Object.assign(console, old); }
  return { status, text: logs.join("\n") };
};
const row = (f) => f.prospectiveManifest.decisions[0];

test("B29: approve-plan publishes the chosen ADR drafts in the approval transaction", () => {
  const f = fxt.makeAggregateFixture({ stage: "presented" });
  assert(f.outputPaths.every((path) => !existsSync(join(f.dir, path))), "SETUP no output exists before the approval");
  fxt.must(f, approveArgv(f));
  assert.equal(fxt.state(f).planApproved, true);
  for (const path of f.outputPaths) assert(existsSync(join(f.dir, path)), `${path} is published by approve-plan`);
  const outputs = row(f).outputs;
  assert.equal(fxt.hash(fxt.bytes(f, outputs.markdown.path)), outputs.markdown.sha256);
  assert.equal(fxt.hash(fxt.bytes(f, outputs.sidecar.path)), outputs.sidecar.sha256);
  assert.equal(fxt.hash(fxt.bytes(f, outputs.chatSelection.path)), outputs.chatSelection.sha256);
  // The remaining materialization (map, receipt, retained approval reference) is unchanged and still succeeds on top of the published records.
  fxt.must(f, ["materialize-architecture"]);
  assert.equal(inspectArchitectureDesign(f.dir).status, "materialized");
});

test("B29: a failure later in the same transaction leaves no chosen ADR behind (all or nothing)", () => {
  const f = fxt.makeAggregateFixture({ stage: "presented" });
  const result = refuse(f, approveArgv(f), { persistAcceptedContractEnvelope: () => ({ ok: false, code: "TEST-INJECTED" }) });
  assert.notEqual(result.status, 0, result.text);
  assert.notEqual(fxt.state(f).planApproved, true);
  for (const path of f.outputPaths) assert(!existsSync(join(f.dir, path)), `${path} must not survive a refused approval`);
});

test("B29: a drifted target refuses the approval and publishes nothing", () => {
  const f = fxt.makeAggregateFixture({ stage: "presented" });
  writeFileSync(join(f.dir, row(f).outputs.sidecar.path), "{}\n");
  const result = refuse(f, approveArgv(f));
  assert.notEqual(result.status, 0, result.text);
  assert.notEqual(fxt.state(f).planApproved, true);
  for (const path of f.outputPaths.filter((entry) => entry !== row(f).outputs.sidecar.path)) assert(!existsSync(join(f.dir, path)), path);
});

test("B29: the companion check declares exactly the chosen ADR targets as effects of approve-plan", () => {
  const f = fxt.makeAggregateFixture({ stage: "presented" });
  const state = fxt.state(f), binding = state.planPresentation.designApprovalBinding;
  const planned = c14.chosenAdrTargets(f.dir, binding.sources);
  assert.equal(planned.ok, true, JSON.stringify(planned));
  assert.deepEqual(planned.targets.map((target) => target.path).sort(), [...f.outputPaths].sort());
  const frame = { sub: "approve-plan", repository: { primaryRoot: f.dir } };
  const next = { ...state, planApproval: { designApprovalBinding: binding } };
  const effects = psFacadeOps.planValidatedStateCompanionEffects(frame, f.dir, next, { sourceCompanionMaterialization: () => planned }).sourceEffects;
  for (const path of f.outputPaths) assert(effects.some((effect) => effect.scope === "repository" && effect.path === path), `${path} is a declared effect`);
  const without = psFacadeOps.planValidatedStateCompanionEffects(frame, f.dir, next, {}).sourceEffects;
  assert(without.every((effect) => !f.outputPaths.includes(effect.path)), "no target is declared when none is planned");
});

test("B29 follow-up predicate: a chosen draft that is still a draft is named with the command", () => {
  const f = fxt.makeAggregateFixture({ stage: "presented" });
  fxt.must(f, approveArgv(f));
  const settled = c14.pendingChosenAdrMaterialization(f.dir);
  assert.deepEqual({ ok: settled.ok, pending: settled.pending }, { ok: true, pending: [] });
  rmSync(join(f.dir, row(f).outputs.markdown.path));
  const pending = c14.pendingChosenAdrMaterialization(f.dir);
  assert.equal(pending.ok, true, JSON.stringify(pending));
  assert(pending.pending.includes(row(f).outputs.markdown.path), JSON.stringify(pending));
  assert.match(pending.command, /pipeline-state\.mjs materialize-architecture/u);
});

// The live catalogue route (the route the earlier attempt failed on): the actual Source-owned companion bridge, controlled METHOD only (as architecture-prospective-companion.test.mjs).
test("B29: under a live session-authority catalogue approve-plan publishes the chosen ADRs as sealed effects of its one companion write", async () => {
  const { inspectSignedDescriptorCustodyRepository } = await import("../worktree-lifecycle.mjs");
  const { createControlledMethodRuntimeFixture } = await import("../session-requester-bridge.mjs");
  const { createSessionAuthorityParticipantPorts } = await import("../session-authority-observers.mjs");
  const { observeSessionCleanupState } = await import("../onboarding-continuity.mjs");
  const reg = await import("../session-authority-registry.mjs");
  const f = fxt.makeAggregateFixture({ stage: "presented" });
  f.repository = inspectSignedDescriptorCustodyRepository(f.dir);
  f.runtime = createControlledMethodRuntimeFixture({ repository: f.repository, fixtureRoot: join(f.repository.commonDir, "agent-pipeline/controlled-method-fixtures/approve-plan-adrs"), sessionId: "approve-plan-adrs" });
  const ports = createSessionAuthorityParticipantPorts({ repository: f.repository });
  assert.equal(reg.initializeSessionAuthorityRegistry({ repository: f.repository }, ports).status, "initialized");
  f.port = ports.find((row) => row.producerId === "onboarding-continuity").port;
  const member = () => { const bytes = readFileSync(join(f.repository.commonDir, f.memberPath.slice(5))); return { path: f.memberPath, sha256: fxt.hash(bytes), size: bytes.length }; };
  await f.runtime.run(async () => {
    const state = observeSessionCleanupState(f.dir);
    const prepared = f.port.prepareOperation({ requesterHandle: f.runtime.requesterHandle, entry: "bind", input: { expectedStateSha256: state.stateSha256, expectedRevision: state.revision } });
    assert.equal(prepared.status, "prepared", JSON.stringify(prepared));
    const observed = f.port.observeOperation(prepared.operationHandle);
    const reserved = reg.withSessionAuthorityBoundary({ repository: f.repository }, (boundary) => reg.reserveSessionAuthorityMember({ boundary, producerPort: f.port, association: observed.association, operationHandle: prepared.operationHandle }));
    const executed = await f.port.executeOperation({ operationHandle: prepared.operationHandle, memberHandle: reserved.memberHandle, expectedMemberRef: reserved.memberRef });
    assert.equal(executed.status, "executed", JSON.stringify(executed));
    Object.assign(f, { operationHandle: prepared.operationHandle, executionHandle: executed.executionHandle, memberHandle: reserved.memberHandle, memberPath: reserved.memberRef.path });
  });
  const argv = approveArgv(f);
  const result = await f.runtime.run(() => f.port.executeCompanionOperation({ operationHandle: f.operationHandle, executionHandle: f.executionHandle, expectedMemberRef: member(), expectedStateSha256: fxt.hash(fxt.rawState(f)), entry: "approve-plan", argv }));
  assert.equal(result.status, "completed", JSON.stringify(result));
  assert.equal(result.exitCode, 0);
  assert.equal(fxt.state(f).planApproved, true);
  for (const path of f.outputPaths) assert(existsSync(join(f.dir, path)), `${path} is published by the companion approve-plan`);
  await f.runtime.dispose();
});

const authorityError = (reason) => Object.assign(new Error("authority"), { code: "SDC-AUTHORITY-UNAVAILABLE", reason });
test("B11: repair commands are quoted for the shell and the heal hint is dropped when inspect finds nothing", () => {
  const dir = "/tmp/a project";
  const empty = () => ({ ok: true, next: [] });
  for (const reason of ["WIN-AUTH-OPEN", "other-reason"]) {
    const text = ps.describeStateAuthorityRefusal(authorityError(reason), { dir, sub: "submit-plan", inspect: empty });
    assert.doesNotMatch(text, /routine-repair/u, `no heal hint for ${reason} when inspect finds nothing`);
    assert.match(text, /repeat the same command once/u);
    assert.match(text, /--root '\/tmp\/a project'/u);
  }
  const found = ps.describeStateAuthorityRefusal(authorityError("other-reason"), { dir, sub: "submit-plan", inspect: () => ({ ok: true, next: [{ why: "x", command: "y" }] }) });
  assert.match(found, /routine-repair\.mjs run heal/u);
  const unknown = ps.describeStateAuthorityRefusal(authorityError("other-reason"), { dir, sub: "submit-plan", inspect: () => null });
  assert.match(unknown, /routine-repair\.mjs run heal/u, "an inspect that cannot be read keeps the hint");
});

test("C2: a readiness dispatch is not called a critic dispatch and its refusal names the cause", () => {
  const found = policy.dispatchFindings({ subagentType: "pipeline-core:readiness-reviewer", prompt: "Delta readiness review after specs/x/review/design-review-1.receipt.json." });
  const finding = found.findings.find((entry) => entry.code === "DBG-DESIGN-REVIEW-NOT-GENERATED");
  assert(finding);
  assert.match(finding.why, /no generator stamp line/u);
  assert.match(briefing.verifyDesignReviewBriefing("hand written").reason, /pipeline-design-review-briefing/u);
  assert.equal(policy.dispatchFindings({ subagentType: "pipeline-core:readiness-reviewer", prompt: "Delta readiness review after specs/x/review/design-review-1.receipt.json." }).family, "readiness-reviewer");
});

test("C50: ARCH-CONTINUITY-SOURCE-UNRESOLVED names the failing condition", () => {
  const blocked = continuity.composeArchitectureDecisionContinuity({ area: "project", local: { area: "project", status: "blocked", findings: [] }, inherited: { status: "ready", decisions: [], sourceBindings: [], findings: [] } });
  assert.equal(blocked.code, "ARCH-CONTINUITY-SOURCE-UNRESOLVED");
  const unresolved = blocked.findings.find((entry) => entry.code === "source-unresolved");
  assert.match(unresolved.condition, /local decision source is blocked/u);
  const noArea = continuity.composeArchitectureDecisionContinuity({ local: { status: "ready" }, inherited: { status: "ready" } });
  assert.match(noArea.findings.find((entry) => entry.code === "source-unresolved").condition, /area/u);
});

test("C48: the PRD language refusal names the expected and the found language with their sources", () => {
  const f = fxt.makeFixture("signature", { stage: "initialized" });
  writeFileSync(join(f.dir, fxt.PLAN), fxt.bytes(f, fxt.PLAN).toString().replace("po-language: de", "po-language: en"));
  const result = validatePoGateAuthorityForRepository({ repoRoot: f.dir });
  assert.equal(result.code, "PO-GATE-PRD-LANGUAGE-MISMATCH");
  assert.match(result.reason, /expected "de"/u);
  assert.match(result.reason, /found "en"/u);
  assert.match(result.reason, /language\.human_facing/u);
});

const SUBMIT = ["submit-plan", "--by", "synthetic-author", "--profile", "feature"];
const touchSpec = (f) => fxt.write(f, fxt.SPEC, `${fxt.bytes(f, fxt.SPEC)}\nAC-2 is a second synthetic criterion.\n`);
test("C5: submit-plan of a DRAFT package seals the Spec digest into the PRD, and after the commit the refusal is gone", () => {
  const f = fxt.makeFixture("signature", { stage: "initialized" });
  const stateFile = join(f.dir, fxt.stateRelative(f)), recorded = JSON.parse(readFileSync(stateFile));
  recorded.continuity.authority = { sealed: false, prd: { path: fxt.PLAN }, spec: { path: fxt.SPEC }, result: null };
  writeFileSync(stateFile, `${JSON.stringify(recorded, null, 2)}\n`);
  touchSpec(f);
  const stale = fxt.bytes(f, fxt.PLAN).toString();
  const first = refuse(f, SUBMIT);
  const text = fxt.bytes(f, fxt.PLAN).toString();
  assert.notEqual(text, stale, "the PRD marker was rewritten");
  assert(text.includes(`<!-- technical-spec-sha256: ${fxt.hash(fxt.bytes(f, fxt.SPEC))} -->`), first.text);
  assert.equal(text.replace(/<!-- technical-spec-sha256: [a-f0-9]{64} -->/u, ""), stale.replace(/<!-- technical-spec-sha256: [a-f0-9]{64} -->/u, ""), "no other byte of the PRD changed");
  assert.match(first.text, /sealed the Spec digest/u);
  fxt.git(f, "add", "--", fxt.PLAN, fxt.SPEC);
  fxt.git(f, "commit", "-q", "-m", "test: seal the spec digest\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
  assert.doesNotMatch(refuse(f, SUBMIT).text, /PO-GATE-PRD-SPEC-MISMATCH/u);
});

test("C5: a bound (non-draft) PRD is never rewritten; its documented repair stays", () => {
  const f = fxt.makeFixture("signature", { stage: "initialized" });
  touchSpec(f);
  const before = fxt.bytes(f, fxt.PLAN);
  const result = refuse(f, SUBMIT);
  assert.deepEqual(fxt.bytes(f, fxt.PLAN), before);
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.text, /sealed the Spec digest/u);
});

const assertRefusedWithoutOutputs = (f, label) => {
  const result = refuse(f, approveArgv(f));
  assert.notEqual(result.status, 0, `${label}: ${result.text}`);
  assert.notEqual(fxt.state(f).planApproved, true, label);
  for (const path of f.outputPaths) assert(!existsSync(join(f.dir, path)), `${label}: ${path} must not be published`);
};
test("B29 trust boundary: a corrupted proof, a drifted PRD and a drifted manifest each refuse the approval before any ADR is published", () => {
  const corrupted = fxt.makeAggregateFixture({ stage: "presented" });
  const proofFile = join(corrupted.dir, corrupted.requestPath.replace("request-", "proof-")), proof = JSON.parse(readFileSync(proofFile));
  writeFileSync(proofFile, JSON.stringify({ ...proof, signatureBase64: Buffer.alloc(64, 7).toString("base64") }));
  assertRefusedWithoutOutputs(corrupted, "corrupted proof");
  const prd = fxt.makeAggregateFixture({ stage: "presented" });
  writeFileSync(join(prd.dir, fxt.PLAN), `${fxt.bytes(prd, fxt.PLAN)}\nDrift.\n`);
  assertRefusedWithoutOutputs(prd, "drifted PRD");
  const manifest = fxt.makeAggregateFixture({ stage: "presented" });
  writeFileSync(join(manifest.dir, "specs/e2e/prospective-architecture.json"), `${fxt.bytes(manifest, "specs/e2e/prospective-architecture.json")}\n`);
  assertRefusedWithoutOutputs(manifest, "drifted manifest");
});

// C72 W3-P2 (C68): a chosen draft is a SIGNED SOURCE of the approved design (the manifest binds its path and digest), so retiring it (removal, or a superseded mark that changes its digest) breaks
// the approved design itself. approve-plan therefore leaves the draft pair in place; this pins why, so a later attempt to retire at approval meets the evidence instead of rediscovering it.
test("C68: the chosen draft pair is a signed source: approve-plan keeps it, and removing it breaks the approved design and the materialization", () => {
  const f = fxt.makeAggregateFixture({ stage: "presented" });
  fxt.must(f, approveArgv(f));
  const drafts = [row(f).proposedMarkdown.path, row(f).proposedSidecar.path];
  for (const path of drafts) assert(existsSync(join(f.dir, path)), `${path} is kept by approve-plan`);
  for (const path of drafts) rmSync(join(f.dir, path));
  assert.equal(fxt.inspect(f).ok, false);
  const refused = fxt.invoke(f, ["materialize-architecture"]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.text, /DDB-SOURCE-UNAVAILABLE/u);
});

// C72 W5-A (C68 revised, replaces the W4-P3 retirement case): a promoted draft is a signed source that every later read of the closed design re-verifies (design-decision-bindings.mjs
// retainedArchitecture -> verifyBasis -> readSources), so the close KEEPS the pair; the effective decisions of the closed feature stay readable only while it is there.
test("C68 close: the closed feature keeps its promoted draft pair and its effective decisions stay readable; the pair is why (removing it breaks them)", () => {
  const f = fxt.makeFixture("signature", { stage: "approved" });
  const drafts = [row(f).proposedMarkdown.path, row(f).proposedSidecar.path].sort();
  // The close writes the State without the active feature and its plan approval; nothing removes a draft.
  const statePath = join(f.dir, fxt.stateRelative(f)), open = JSON.parse(readFileSync(statePath, "utf8"));
  const { activeFeature, planApproval, planApproved, ...rest } = open;
  writeFileSync(statePath, `${JSON.stringify({ ...rest, planApproved: false, closedFeatures: [{ id: activeFeature.id, planPath: activeFeature.planPath, phaseAtClose: activeFeature.phase ?? null, closedAt: fxt.AT, closedBy: "synthetic-po", forCommit: null }] }, null, 2)}\n`);
  // QG-04 (C75 AI, V10): materialization moves the promoted pair byte for byte to docs/adr/materialized/; the retained pair is that moved copy (intent unchanged: it is kept and is why).
  const kept = drafts.map((path) => (existsSync(join(f.dir, path)) ? path : path.replace("docs/adr/", "docs/adr/materialized/")));
  for (const path of kept) assert(existsSync(join(f.dir, path)), `${path}: the draft pair is retained (moved copy)`);
  const effective = readEffectiveDesignArchitectureAuthority({ rootDir: f.dir });
  assert.equal(effective.ok, true, JSON.stringify(effective));
  assert(effective.decisions.some((decision) => decision.path === row(f).outputs.markdown.path), "the accepted ADR of the promoted draft is an effective decision of the closed feature");
  for (const path of kept) rmSync(join(f.dir, path));
  const broken = readEffectiveDesignArchitectureAuthority({ rootDir: f.dir });
  assert.equal(broken.ok, false);
  assert.equal(broken.code, "DDB-SOURCE-UNAVAILABLE", "a retired draft is an unavailable signed source");
  assert.match(broken.path, /docs\/adr\/(?:materialized\/)?draft-method-egm\.json$/u);
});

// C72 W4-P3 (GS-16): the REAL reader of the approved design (no injection) proves a rewrite of the policy, and an approval that is no longer current proves nothing.
test("GS-16 design-approval proof with the real approved design: the receipt's digest proves the rewrite, a drifted PRD takes the approval away", () => {
  const f = fxt.makeFixture("signature", { stage: "approved" });
  const stale = [{ from: "unit", to: "unit", origin: "design-approval", designDigest: "d".repeat(64) }];
  const policy = { schema: "pipeline.architecture-boundary-policy.v1", lineBound: 1000, excludedPaths: [], exceptions: [] };
  fxt.writeJson(f, "architecture/boundary-policy.json", { ...policy, modulePairs: stale });
  fxt.git(f, "add", "--", "architecture/boundary-policy.json"); fxt.git(f, "commit", "-q", "-m", "test(agd): boundary policy of an earlier design\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
  fxt.writeJson(f, "architecture/boundary-policy.json", policy); // the design declares no dependency: approve-plan's write drops the earlier entries
  fxt.git(f, "add", "--", "architecture/boundary-policy.json"); fxt.git(f, "commit", "-q", "-m", "test(agd): approve-plan rewrites the policy\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
  const readback = () => gateDefinitionChangeReadback({ rootDir: f.dir, featureId: "e2e", commonDir: join(f.dir, ".git"), readOverrides: () => [], readConfigureVerify: () => [], readAcks: () => [] });
  const proven = readback().changes.filter((change) => change.ruleId === "GS-16").at(-1);
  assert.equal(proven.proof?.kind, "design-approval", JSON.stringify(proven));
  assert.equal(proven.proof.ref, fxt.json(f, "architecture/design-materialization.json").designSha256, "the digest is the one the materialization receipt calls designSha256");
  writeFileSync(join(f.dir, fxt.PLAN), `${fxt.bytes(f, fxt.PLAN)}\nDrift.\n`);
  assert.equal(readback().changes.filter((change) => change.ruleId === "GS-16").at(-1).proof, null, "the approval no longer binds the PRD bytes: the override is needed again");
});

// C72 W5-A (GS-16, commit half): the pre-commit hook passes no reader, so the production path reads the REAL approved design. The staged rewrite armed by approve-plan is admitted
// exactly while that approval is current; a drifted PRD takes it away and the human-guard override is needed again.
test("GS-16 commit admission with the real approved design: the staged rewrite armed by approve-plan is admitted, a drifted PRD takes the admission away", async () => {
  const { armWriterCommitCapability } = await import("../writer-commit-capability.mjs");
  const { writerCommitAdmission } = await import("../protected-test-paths.mjs");
  const f = fxt.makeFixture("signature", { stage: "approved" });
  const path = "architecture/boundary-policy.json";
  const stale = [{ from: "unit", to: "unit", origin: "design-approval", designDigest: "d".repeat(64) }];
  const policy = { schema: "pipeline.architecture-boundary-policy.v1", lineBound: 1000, excludedPaths: [], exceptions: [] };
  fxt.writeJson(f, path, { ...policy, modulePairs: stale });
  fxt.git(f, "add", "--", path); fxt.git(f, "commit", "-q", "-m", "test(agd): boundary policy of an earlier design\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
  fxt.writeJson(f, path, policy); // the design declares no dependency: approve-plan's write drops the earlier entries
  armWriterCommitCapability({ rootDir: f.dir, writer: "pipeline-state.mjs approve-plan", rerun: "rerun", files: [{ path, sha256: fxt.hash(fxt.bytes(f, path)) }] });
  fxt.git(f, "add", "--", path);
  assert.equal(writerCommitAdmission(f.dir, path, { gateRuleId: "GS-16" })?.admitted, true, "the current approval proves the rewrite: no override");
  writeFileSync(join(f.dir, fxt.PLAN), `${fxt.bytes(f, fxt.PLAN)}\nDrift.\n`);
  assert.equal(writerCommitAdmission(f.dir, path, { gateRuleId: "GS-16" }), null, "the approval no longer binds the PRD bytes: the override is needed again");
});

// C72 W3-P2 (C33): the State holds ONE presentation, so a request an earlier presentation made is never listed; the one current request is listed until it is booked by approve-plan.
test("C33: proof-wait lists the one current unsigned design approval request and nothing once approve-plan booked it", () => {
  const f = fxt.makeAggregateFixture({ stage: "presented" });
  const listed = readOpenDecisionsForPo(f.dir).filter((entry) => entry.kind === "design-approval-request");
  assert.equal(listed.length, 1);
  assert(listed[0].what.includes(f.requestPath));
  fxt.must(f, approveArgv(f));
  assert.deepEqual(readOpenDecisionsForPo(f.dir).filter((entry) => entry.kind === "design-approval-request"), []);
});

// C72 W3-P2 (B20): the lockfile the project's package manager needs must not be gitignored; `set-phase implementation` warns once, naming the file and the .gitignore line.
const gitIn = (dir, ...argv) => assert.equal(spawnSync("git", ["-C", dir, ...argv], { encoding: "utf8" }).status, 0, argv.join(" "));
function lockfileProject(files) {
  const dir = mkdtempSync(join(tmpdir(), "lockfile-warning-"));
  gitIn(dir, "init", "-q");
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text);
  return dir;
}
const PACKAGE = JSON.stringify({ name: "x", dependencies: { "left-pad": "1.3.0" } });
test("B20: an ignored lockfile of the project's package manager is named with the .gitignore line, a tracked-able one is silent", () => {
  assert.equal(typeof c14.ignoredLockfileWarning, "function");
  const ignored = lockfileProject({ "package.json": PACKAGE, ".gitignore": "node_modules/\npackage-lock.json\n" });
  const warning = c14.ignoredLockfileWarning(ignored);
  assert.match(warning, /package-lock\.json/u);
  assert.match(warning, /\.gitignore:2/u);
  assert(!warning.includes("\n"), "one line");
  assert.equal(c14.ignoredLockfileWarning(lockfileProject({ "package.json": PACKAGE, ".gitignore": "node_modules/\n" })), null);
  assert.equal(c14.ignoredLockfileWarning(lockfileProject({ ".gitignore": "package-lock.json\n" })), null, "no package.json, no package manager");
  assert.equal(c14.ignoredLockfileWarning(lockfileProject({ "package.json": JSON.stringify({ name: "x" }), ".gitignore": "package-lock.json\n" })), null, "no dependencies, no lockfile needed");
  assert.match(c14.ignoredLockfileWarning(lockfileProject({ "package.json": JSON.stringify({ name: "x", packageManager: "pnpm@9.0.0", devDependencies: { a: "1.0.0" } }), ".gitignore": "pnpm-lock.yaml\n" })), /pnpm-lock\.yaml.*\.gitignore:1/u);
  assert.equal(c14.ignoredLockfileWarning(lockfileProject({ "package.json": JSON.stringify({ name: "x", packageManager: "pnpm@9.0.0", dependencies: { a: "1.0.0" } }), ".gitignore": "package-lock.json\n" })), null, "another manager's lockfile is not this project's need");
});
test("B20: set-phase implementation prints the warning and still succeeds", () => {
  const f = fxt.makeAggregateFixture({ stage: "approved-unmaterialized" });
  fxt.must(f, ["materialize-architecture"]);
  fxt.write(f, "package.json", PACKAGE);
  fxt.write(f, ".gitignore", `${fxt.bytes(f, ".gitignore")}package-lock.json\n`);
  const out = fxt.invoke(f, ["set-phase", "--phase", "implementation"]);
  assert.equal(out.status, 0, out.text);
  assert.match(out.text, /package-lock\.json is ignored by \.gitignore:\d+/u);
});

test("C80-W4: present-plan refuses with DDB-BOUND-ADR-NOT-IN-SOURCES when bound ADR drafts are omitted from receipt companions, and passes + materializes when auto-attached", async () => {
  const { createDesignReviewReceipt } = await import("../design-review-receipt.mjs");
  const { main: runBindAdr } = await import("../../scripts/bind-adr-proposals.mjs");
  const { main: runCreateReceipt } = await import("../../scripts/design-review-receipt.mjs");
  const f = fxt.makeFixture("signature", { stage: "draft", withDecisionBindings: false, bindProposals: () => {} });
  // Create a valid draft ADR, bind it with bind-adr-proposals.mjs, then create a receipt that omits the bound companions.
  const draftMd = "# Draft choice\n\n## Decision\nUse bound storage.\n";
  const draftPath = "docs/adr/draft-bound-choice.md";
  const sidecarPath = "docs/adr/draft-bound-choice.json";
  fxt.write(f, draftPath, draftMd);
  fxt.writeJson(f, sidecarPath, {
    schema: "pipeline.architecture-decision.v1",
    id: "draft-bound-choice",
    title: "Bound choice",
    status: "proposed",
    digest: fxt.hash(Buffer.from(draftMd, "utf8")),
    scope: "project",
    date: "2026-10-10",
  });
  fxt.writeJson(f, "specs/e2e/po-selection.json", {
    attributedTo: "PO chat selection 2026-10-10",
    selections: [{ topic: "storage", text: "Use bound storage.", adr: "bound-choice" }],
  });
  assert.equal(runBindAdr(["--root", f.dir, "--feature", "e2e", "--carrier", "specs/e2e/design.md", "--selection", "specs/e2e/po-selection.json", "--draft", "bound-choice"]), 0);
  // Remove fixture traceability.md so only the bound ADR companions are in scope, then create a receipt with no companions.
  fxt.git(f, "rm", "-q", "--", "specs/e2e/traceability.md");
  const source = (p) => ({ path: p, sha256: fxt.hash(fxt.bytes(f, p)) });
  const incompleteReceipt = createDesignReviewReceipt({
    featureId: "e2e",
    previous: null,
    sources: { prd: source(fxt.PLAN), spec: source(fxt.SPEC), companions: [] },
    reviewer: { runner: "claude", model: "claude-opus-4" },
    reviewerObservation: { assurance: "host-observed-child-transcript", modelsUsed: ["claude-opus-4"], resultSha256: source("specs/e2e/review/design-review-1.md").sha256 },
    report: source("specs/e2e/review/design-review-1.md"),
    openFindingIds: [],
    reviewedAt: fxt.AT,
  });
  assert.equal(incompleteReceipt.ok, true, incompleteReceipt.code);
  fxt.write(f, f.reviewReceiptPath, Buffer.from(incompleteReceipt.bytes));
  fxt.git(f, "add", "--", "specs/e2e/", "docs/adr/");
  fxt.git(f, "commit", "-q", "-m", "test(c80): commit bound ADR and incomplete receipt\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
  fxt.must(f, ["continuity-init", "--expected-revision", "absent", "--request-file", "continuity-init-request.json", "--lock-token", "p16-fixture-token"]);
  fxt.must(f, ["submit-plan", "--by", "synthetic-author", "--profile", "feature"]);

  const refused = fxt.invoke(f, ["present-plan", "--by", "synthetic-presenter", "--review-receipt", f.reviewReceiptPath]);
  assert.notEqual(refused.status, 0, refused.text);
  assert.match(refused.text, /DDB-BOUND-ADR-NOT-IN-SOURCES/u);
  assert.match(refused.text, /docs\/adr\/draft-bound-choice\.md/u);
  assert.match(refused.text, /design-review-receipt\.mjs create/u);

  // Now create a receipt omitting --companion so auto-attach binds the prospective companions (with antigravity env so unobserved is allowed in present-plan).
  const autoReceipt = "specs/e2e/review/design-review-auto.receipt.json";
  const created = runCreateReceipt(
    ["create", "--repo", f.dir, "--feature", "e2e", "--report", "specs/e2e/review/design-review-1.md", "--prd", fxt.PLAN, "--spec", fxt.SPEC, "--out", autoReceipt],
    { ANTIGRAVITY_AGENT: "1" },
    { now: () => new Date(fxt.AT), writeFn: () => {} },
  );
  assert.equal(created, 0);
  fxt.git(f, "add", "--", autoReceipt);
  fxt.git(f, "commit", "-q", "-m", "test(c80): commit auto-attached receipt\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
  fxt.must(f, ["present-plan", "--by", "synthetic-presenter", "--review-receipt", autoReceipt]);
  const reqPath = fxt.state(f).planPresentation.designApprovalRequestPath;
  const req = fxt.json(f, reqPath);
  fxt.writeJson(f, reqPath.replace("request-", "proof-"), {
    schema: "pipeline.po-approval-proof.v1",
    intentSha256: req.approvalIntent.sha256,
    keyReference: f.keyReference,
    publicKey: f.publicKey,
    signatureBase64: f.signDigest(req.approvalIntent.sha256),
  });
  fxt.must(f, ["approve-plan", "--by", "synthetic-po", "--design-approval-request", reqPath]);
  assert(existsSync(join(f.dir, "docs/adr/0001-bound-choice.md")), "bound ADR materialized to accepted record");
  assert(existsSync(join(f.dir, "docs/adr/0001-bound-choice.json")), "bound ADR sidecar materialized");
});

test("C81-W1-ADR: bind-adr-proposals without --selection binds drafts as pending-design-approval, present-plan lists them alongside PRD & Spec, and signature approval materializes them", async () => {
  const { main: runBindAdr } = await import("../../scripts/bind-adr-proposals.mjs");
  const { main: runCreateReceipt } = await import("../../scripts/design-review-receipt.mjs");
  const f = fxt.makeFixture("signature", { stage: "draft", withDecisionBindings: false, bindProposals: () => {} });
  const draftMd = "# Use local index\n\n## Decision\nStore index locally.\n";
  const draftPath = "docs/adr/draft-local-index.md";
  const sidecarPath = "docs/adr/draft-local-index.json";
  fxt.write(f, draftPath, draftMd);
  fxt.writeJson(f, sidecarPath, {
    schema: "pipeline.architecture-decision.v1",
    id: "draft-local-index",
    title: "Use local index",
    status: "proposed",
    digest: fxt.hash(Buffer.from(draftMd, "utf8")),
    scope: "project",
    date: "2026-10-10",
  });
  fxt.git(f, "rm", "-q", "--", "specs/e2e/traceability.md");
  assert.equal(runBindAdr(["--root", f.dir, "--feature", "e2e", "--carrier", "specs/e2e/design.md", "--draft", "local-index"]), 0);
  const choice = fxt.json(f, "specs/e2e/prospective-chat-selection-local-index.json");
  assert.equal(choice.schema, "pipeline.architecture-prospective-chat-selection.v1");
  assert.equal(choice.decision, "pending-design-approval");
  assert.equal(choice.attributedTo, null);
  assert.equal(choice.origin, null);
  assert.deepEqual(choice.selections, []);
  assert.equal(fxt.json(f, sidecarPath).status, "proposed", "draft sidecar stays proposed before approval");
  assert.equal(existsSync(join(f.dir, "docs/adr/0001-local-index.md")), false, "no accepted ADR before approval");

  const receiptPath = "specs/e2e/review/design-review-no-sel.receipt.json";
  assert.equal(runCreateReceipt(
    ["create", "--repo", f.dir, "--feature", "e2e", "--report", "specs/e2e/review/design-review-1.md", "--prd", fxt.PLAN, "--spec", fxt.SPEC, "--out", receiptPath],
    { ANTIGRAVITY_AGENT: "1" },
    { now: () => new Date(fxt.AT), writeFn: () => {} },
  ), 0);
  fxt.git(f, "add", "--", "specs/e2e/", "docs/adr/");
  fxt.git(f, "commit", "-q", "-m", "test(c81): commit selectionless bound ADR\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
  fxt.must(f, ["continuity-init", "--expected-revision", "absent", "--request-file", "continuity-init-request.json", "--lock-token", "p16-fixture-token"]);
  fxt.must(f, ["submit-plan", "--by", "synthetic-author", "--profile", "feature"]);

  const presented = fxt.must(f, ["present-plan", "--by", "synthetic-presenter", "--review-receipt", receiptPath]);
  assert.match(presented.text, /specs\/e2e\/prd_e2e\.md/u);
  assert.match(presented.text, /specs\/e2e\/spec\.md/u);
  assert.match(presented.text, /0001-local-index/u);
  assert.match(presented.text, /docs\/adr\/draft-local-index\.md/u);
  assert.match(presented.text, /Use local index/u);

  const reqPath = fxt.state(f).planPresentation.designApprovalRequestPath;
  const req = fxt.json(f, reqPath);
  fxt.writeJson(f, reqPath.replace("request-", "proof-"), {
    schema: "pipeline.po-approval-proof.v1",
    intentSha256: req.approvalIntent.sha256,
    keyReference: f.keyReference,
    publicKey: f.publicKey,
    signatureBase64: f.signDigest(req.approvalIntent.sha256),
  });
  fxt.must(f, ["approve-plan", "--by", "synthetic-po", "--design-approval-request", reqPath]);
  assert.equal(fxt.json(f, "docs/adr/0001-local-index.json").status, "accepted");
  assert.equal(fxt.json(f, "project/architecture-chat-selections/0001-local-index.json").decision, "accepted");
  fxt.must(f, ["materialize-architecture"]);
  assert.equal(inspectArchitectureDesign(f.dir).status, "materialized");
  fxt.must(f, ["set-phase", "--phase", "implementation"]);
  assert.equal(readEffectiveDesignArchitectureAuthority({ rootDir: f.dir }).decisions[0].id, "0001-local-index");
});

test("C81-W1-ADR: chat mode approves and materializes bound ADRs with zero extra approval gates (DDB-WHOLE-DESIGN-SIGNATURE-REQUIRED lifted)", async () => {
  const { main: runBindAdr } = await import("../../scripts/bind-adr-proposals.mjs");
  const { main: runCreateReceipt } = await import("../../scripts/design-review-receipt.mjs");
  const f = fxt.makeFixture("chat", { stage: "draft", withDecisionBindings: false, bindProposals: () => {} });
  // Ensure no signing trust policy is required in chat mode.
  fxt.git(f, "rm", "-q", "--", "project/critical-human-proof.json", "specs/e2e/traceability.md");
  const draftMd = "# Chat ADR choice\n\n## Decision\nPersist state in SQLite.\n";
  fxt.write(f, "docs/adr/draft-sqlite-store.md", draftMd);
  fxt.writeJson(f, "docs/adr/draft-sqlite-store.json", {
    schema: "pipeline.architecture-decision.v1",
    id: "draft-sqlite-store",
    title: "SQLite state store",
    status: "proposed",
    digest: fxt.hash(Buffer.from(draftMd, "utf8")),
    scope: "project",
    date: "2026-10-10",
  });
  assert.equal(runBindAdr(["--root", f.dir, "--feature", "e2e", "--carrier", "specs/e2e/design.md", "--draft", "sqlite-store"]), 0);
  const receiptPath = "specs/e2e/review/design-review-chat.receipt.json";
  assert.equal(runCreateReceipt(
    ["create", "--repo", f.dir, "--feature", "e2e", "--report", "specs/e2e/review/design-review-1.md", "--prd", fxt.PLAN, "--spec", fxt.SPEC, "--out", receiptPath],
    { ANTIGRAVITY_AGENT: "1" },
    { now: () => new Date(fxt.AT), writeFn: () => {} },
  ), 0);
  fxt.git(f, "add", "--", "specs/e2e/", "docs/adr/");
  fxt.git(f, "commit", "-q", "-m", "test(c81): commit chat-mode bound ADR\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
  fxt.must(f, ["continuity-init", "--expected-revision", "absent", "--request-file", "continuity-init-request.json", "--lock-token", "p16-fixture-token"]);
  fxt.must(f, ["submit-plan", "--by", "synthetic-author", "--profile", "feature"]);

  const presented = fxt.must(f, ["present-plan", "--by", "synthetic-presenter", "--review-receipt", receiptPath]);
  assert.doesNotMatch(presented.text, /DDB-WHOLE-DESIGN-SIGNATURE-REQUIRED/u);
  assert.match(presented.text, /0001-sqlite-store/u);
  assert.match(presented.text, /docs\/adr\/draft-sqlite-store\.md/u);
  assert.match(presented.text, /SQLite state store/u);

  const reqPath = fxt.state(f).planPresentation.designApprovalRequestPath;
  fxt.must(f, ["approve-plan", "--by", "synthetic-po", "--design-approval-request", reqPath]);
  const approvedState = fxt.state(f);
  assert.equal(approvedState.planApproved, true);
  assert.equal(approvedState.planApproval.designApproval.mode, "chat");
  assert.equal(approvedState.planApproval.designApproval.proof, null);
  assert.equal(fxt.json(f, "docs/adr/0001-sqlite-store.json").status, "accepted");
  assert.equal(fxt.json(f, "project/architecture-chat-selections/0001-sqlite-store.json").decision, "accepted");
  fxt.must(f, ["materialize-architecture"]);
  assert.equal(inspectArchitectureDesign(f.dir).status, "materialized");
  fxt.must(f, ["set-phase", "--phase", "implementation"]);
  fxt.requireEligible(f);
  const effective = readEffectiveDesignArchitectureAuthority({ rootDir: f.dir });
  assert.equal(effective.ok, true, JSON.stringify(effective));
  assert.deepEqual(effective.decisions.map((d) => d.id), ["0001-sqlite-store"]);
});

test("C81-W1-ADR security control: signature-mode repository still refuses unattested chat approval for bound decision bindings", () => {
  const f = fxt.makeAggregateFixture({ stage: "presented" });
  fxt.write(f, "pipeline.user.yaml", "schema: pipeline.user.v1\nlanguage:\n  human_facing: de\n  agent_facing: en\ngates:\n  human_approval: chat\n");
  // Uncommitted flip to chat must still read as signature mode (fail-closed) and refuse unattested chat approval.
  const refused = refuse(f, ["approve-plan", "--by", "synthetic-po", "--design-approval-request", f.requestPath]);
  assert.notEqual(refused.status, 0);
  assert.notEqual(fxt.state(f).planApproved, true);
});
