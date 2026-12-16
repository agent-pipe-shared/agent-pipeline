// SPDX-License-Identifier: SUL-1.0

import test from "node:test";
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createCloseCoordinator,
  advanceCloseCoordinator,
  COORDINATOR_PHASES,
  lifecycleDigest,
  storeCloseCoordinator,
  readCloseCoordinator,
  syncPublicationCloseDirectory,
} from "./publication-close-journal.mjs";
import { writePrivateJsonAtomic } from "../lib/private-boundary.mjs";
import { buildCleanupReceipt, closeCleanupStopText } from "../lib/close-cleanup-receipt.mjs";
import { startSessionDescriptor } from "../lib/worktree-lifecycle.mjs";
import { main as sessionCleanupMain } from "./session-cleanup.mjs";
import { invokingRunnerFromEnv, resolveOwnSessionDescriptor } from "../lib/own-session-descriptor.mjs";
import { CURRENT_APPROVAL_SCHEMA, PLAN_SUBMISSION_SCHEMA, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";

const h = (c, n = 64) => c.repeat(n);
const CLI = fileURLToPath(new URL("./close-coordinator.mjs", import.meta.url));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
function executorReceipt(candidateOid, candidateTree, destinationRef = "refs/heads/main") {
  const body = {
    schema: "pipeline.publication-executor-result.v1",
    status: "closed",
    code: "PX-CLOSED",
    channel: "neutral-public",
    transactionId: "close-delivery",
    destinationDigest: h("9"),
    destinationRef,
    candidateOid,
    candidateTree,
    authorityRawSha256: h("8"),
    publicationReceiptDigest: h("a"),
    executorSha256: h("7"),
    pushAttempted: true,
    readback: {
      repositoryKind: "fresh-disposable",
      alternatesDisabled: true,
      oid: candidateOid,
      tree: candidateTree,
    },
  };
  return { ...body, receiptSha256: digest(canonical(body)) };
}
const childEnv = () => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
};
function authority() {
  return {
    implementationResultSha256: null,
    pipelineStateSha256: h("1"),
    planSha256: h("2"),
    prdSha256: h("3"),
    specSha256: h("4"),
  };
}
function fresh() {
  return createCloseCoordinator({
    lifecycleId: `f-${Math.random().toString(16).slice(2)}`,
    featureId: "feature",
    activeFeature: { id: "feature", planPath: "specs/feature/plan.md", phase: "implementation" },
    authority: authority(),
  });
}
function step(s, phase, extra = {}) {
  const candidate = phase === "final-verify-green"
    ? { candidateOid: s.candidateOid, candidateTree: s.candidateTree }
    : {};
  const completionAuthority = phase === "feature-close-prepared" && s.authority.implementationResultSha256 === null
    ? { authority: { ...s.authority, implementationResultSha256: h("9"), pipelineStateSha256: h("8") } }
    : {};
  return advanceCloseCoordinator(s, {
    expectedRevision: s.revision,
    expectedStateSha256: lifecycleDigest(s),
    phase,
    inputDigest: h("a"),
    observedDigest: h("b"),
    operationSha256: h("f"),
    ...(phase === "feature-close-prepared" ? { architectureImpact: "architecture-conforms", featureCloseAudit: null } : {}),
    ...candidate,
    ...completionAuthority,
    ...extra,
  });
}
function publication(s, readbackReceiptDigest = null) {
  return {
    channel: "neutral-public",
    destinationDigest: h("5"),
    ref: "refs/heads/main",
    oid: s.candidateOid,
    tree: s.candidateTree,
    publicationReceiptDigest: h("6"),
    readbackReceiptDigest,
  };
}
function publicationAuthorization() {
  return {
    channel: "neutral-public",
    destinationDigest: h("5"),
    evidenceSha256: h("8"),
  };
}
test("active checkpoint preserves activeFeature", () => assert.deepEqual(step(fresh(), "checkpointed").activeFeature, { id: "feature", planPath: "specs/feature/plan.md", phase: "implementation" }));
test("completion separates closure completion from workflow terminality", () => {
  const local = JSON.parse(spawnSync(process.execPath, [CLI, "next", "closed-local"], { encoding: "utf8" }).stdout);
  assert.equal(local.schema, "pipeline.close-coordinator.next.v2");
  assert.deepEqual(local.next, ["release-eligible"]);
  assert.equal(local.terminal, false);
  assert.deepEqual(local.completion, {
    scope: "feature-closure", state: "complete", phase: "closed-local",
    next: ["release-eligible"], workflowTerminal: false,
  });
  const promoted = JSON.parse(spawnSync(process.execPath, [CLI, "next", "promoted"], { encoding: "utf8" }).stdout);
  assert.equal(promoted.terminal, true);
  assert.equal(promoted.completion.state, "complete");
  assert.equal(promoted.completion.workflowTerminal, true);
});
for (const [i, phase] of ["feature-close-prepared", "tracked-close-finalized", "candidate-frozen", "final-verify-green"].entries()) test(`ordered phase ${i}`, () => { let s = fresh(); for (const p of ["checkpointed", "feature-close-prepared", "tracked-close-finalized", "candidate-frozen", "final-verify-green"]) { if (p === "candidate-frozen") s = step(s, p, { candidateOid: h("c", 40), candidateTree: h("d", 40) }); else if (p !== "final-verify-green" || phase === p) s = step(s, p); if (p === phase) break; } assert.equal(s.phase, phase); });
test("candidate required", () => { let s = fresh(); for (const p of ["checkpointed", "feature-close-prepared", "tracked-close-finalized"]) s = step(s, p); assert.throws(() => step(s, "candidate-frozen"), /candidate/); });
test("candidate replacement denied", () => { let s = fresh(); for (const p of ["checkpointed", "feature-close-prepared", "tracked-close-finalized"]) s = step(s, p); s = step(s, "candidate-frozen", { candidateOid: h("c", 40), candidateTree: h("d", 40) }); assert.throws(() => step(s, "final-verify-green", { candidateOid: h("e", 40) }), /replacement/); });
test("publication authorization required", () => { let s = fresh(); for (const p of ["checkpointed", "feature-close-prepared", "tracked-close-finalized"]) s = step(s, p); s = step(s, "candidate-frozen", { candidateOid: h("c", 40), candidateTree: h("d", 40) }); s = step(s, "final-verify-green"); assert.throws(() => step(s, "publication-authorized"), /authorization/); });
test("publication exact candidate", () => { let s = fresh(); for (const p of ["checkpointed", "feature-close-prepared", "tracked-close-finalized"]) s = step(s, p); s = step(s, "candidate-frozen", { candidateOid: h("c", 40), candidateTree: h("d", 40) }); s = step(s, "final-verify-green"); s = step(s, "publication-authorized", { authorization: true, publicationAuthorization: publicationAuthorization() }); assert.throws(() => step(s, "published", { publication: { ...publication(s), oid: h("e", 40) } }), /mismatch/); });
test("cleanup uncertainty recoverable", () => { let s = fresh(); for (const p of ["checkpointed", "feature-close-prepared", "tracked-close-finalized"]) s = step(s, p); s = step(s, "candidate-frozen", { candidateOid: h("c", 40), candidateTree: h("d", 40) }); s = step(s, "final-verify-green"); s = step(s, "cleanup-complete", { cleanupStatus: "uncertain", cleanupEvidenceDigest: h("e") }); s = advanceCloseCoordinator(s, { expectedRevision: s.revision, expectedStateSha256: lifecycleDigest(s), phase: "cleanup-complete", inputDigest: h("a"), observedDigest: h("b"), operationSha256: h("c"), cleanupStatus: "complete", cleanupEvidenceDigest: h("f") }); assert.equal(s.cleanup.status, "complete"); });
test("local terminal", () => { let s = fresh(); for (const p of ["checkpointed", "feature-close-prepared", "tracked-close-finalized"]) s = step(s, p); s = step(s, "candidate-frozen", { candidateOid: h("c", 40), candidateTree: h("d", 40) }); s = step(s, "final-verify-green"); s = step(s, "cleanup-complete", { cleanupEvidenceDigest: h("e") }); assert.equal(step(s, "closed-local").phase, "closed-local"); });
test("release/promotion descendants require independent authorization", () => { let s = fresh(); for (const p of ["checkpointed", "feature-close-prepared", "tracked-close-finalized"]) s = step(s, p); s = step(s, "candidate-frozen", { candidateOid: h("c", 40), candidateTree: h("d", 40) }); s = step(s, "final-verify-green"); s = step(s, "cleanup-complete", { cleanupEvidenceDigest: h("e") }); s = step(s, "closed-local"); assert.throws(() => step(s, "release-eligible"), /authorization/); s = step(s, "release-eligible", { authorization: true }); assert.throws(() => step(s, "promoted"), /authorization/); assert.equal(step(s, "promoted", { authorization: true }).phase, "promoted"); });
test("delivery requires exact publication and readback receipts", () => {
  let s = fresh();
  for (const p of ["checkpointed", "feature-close-prepared", "tracked-close-finalized"]) s = step(s, p);
  s = step(s, "candidate-frozen", { candidateOid: h("c", 40), candidateTree: h("d", 40) });
  s = step(s, "final-verify-green");
  s = step(s, "publication-authorized", { authorization: true, publicationAuthorization: publicationAuthorization() });
  s = step(s, "published", { publication: publication(s) });
  assert.throws(() => step(s, "readback-confirmed", { publication: { ...publication(s), ref: "refs/heads/other", readbackReceiptDigest: h("7") } }), /mismatch/);
  s = step(s, "readback-confirmed", { publication: publication(s, h("7")) });
  s = step(s, "cleanup-complete", { cleanupEvidenceDigest: h("8") });
  assert.equal(step(s, "delivered").phase, "delivered");
});
test("authority and active-feature identities are closed", () => {
  assert.throws(() => createCloseCoordinator({ lifecycleId: "x", featureId: "feature", activeFeature: { id: "other", planPath: "x", phase: "implementation" }, authority: authority() }), /activeFeature/);
  assert.throws(() => createCloseCoordinator({ lifecycleId: "x", featureId: "feature", activeFeature: { id: "feature", planPath: "../escape", phase: "implementation" }, authority: authority() }), /activeFeature/);
  assert.throws(() => createCloseCoordinator({ lifecycleId: "x", featureId: "feature", activeFeature: { id: "feature", planPath: "plan.md", phase: "implementation" }, authority: {} }), /authority/);
});
test("architecture impact is required at feature-close preparation and remains durable", () => {
  let state = step(fresh(), "checkpointed");
  assert.throws(() => advanceCloseCoordinator(state, {
    expectedRevision: state.revision,
    expectedStateSha256: lifecycleDigest(state),
    phase: "feature-close-prepared",
    inputDigest: h("a"),
    observedDigest: h("b"),
    operationSha256: h("f"),
    authority: { ...state.authority, implementationResultSha256: h("9"), pipelineStateSha256: h("8") },
  }), /architecture impact/);
  state = step(state, "feature-close-prepared");
  assert.equal(state.architectureImpact, "architecture-conforms");
  assert.throws(() => advanceCloseCoordinator(state, {
    expectedRevision: state.revision,
    expectedStateSha256: lifecycleDigest(state),
    phase: "tracked-close-finalized",
    inputDigest: h("a"),
    observedDigest: h("b"),
    operationSha256: h("f"),
    architectureImpact: "no-architecture-impact",
  }), /architecture impact phase invalid/);
});
test("published close-coordinator schema tracks the executable phase contract", () => {
  const schema = JSON.parse(readFileSync(
    new URL("./close-coordinator.schema.json", import.meta.url),
    "utf8",
  ));
  assert.deepEqual(schema.properties.phase.enum, COORDINATOR_PHASES);
  assert.deepEqual(
    schema.properties.effects.items.properties.phase.enum,
    COORDINATOR_PHASES.slice(1),
  );
  assert.deepEqual(schema.required, [
    "schema", "lifecycleId", "revision", "priorStateSha256", "phase",
    "featureId", "activeFeature", "authority", "architectureImpact", "candidateOid", "candidateTree",
    "effects", "publicationAuthorization", "publication", "cleanup",
  ]);
  assert.deepEqual(schema.properties.effects.items.required, [
    "phase", "inputDigest", "observedDigest", "operationSha256",
  ]);
});
test("durable replay", () => { const dir = mkdtempSync(join(tmpdir(), "h5-")); const s = fresh(); const st = storeCloseCoordinator({ gitCommonDir: dir, coordinator: s, expectedRawSha256: null }); assert.equal(storeCloseCoordinator({ gitCommonDir: dir, coordinator: s, expectedRawSha256: st.rawDigest }).written, false); assert.equal(readCloseCoordinator(dir, s.lifecycleId).coordinator.phase, "active"); rmSync(dir, { recursive: true, force: true }); });
test("publication-close directory durability is typed only for native Windows limitations", () => {
  const problem = (code) => Object.assign(new Error(code), { code });
  assert.deepEqual(syncPublicationCloseDirectory("C:\\private", {
    platform: "win32",
    open: () => { throw problem("EPERM"); },
  }), { status: "unsupported", stage: "open", code: "EPERM" });
  let closed = false;
  assert.deepEqual(syncPublicationCloseDirectory("C:\\private", {
    platform: "win32",
    open: () => 7,
    fsync: () => { throw problem("EINVAL"); },
    close: (fd) => { assert.equal(fd, 7); closed = true; },
  }), { status: "unsupported", stage: "fsync", code: "EINVAL" });
  assert.equal(closed, true);
  assert.throws(() => syncPublicationCloseDirectory("C:\\private", {
    platform: "win32",
    open: () => { throw problem("ENOENT"); },
  }), /ENOENT/u);
  assert.throws(() => syncPublicationCloseDirectory("/private", {
    platform: "linux",
    open: () => { throw problem("EPERM"); },
  }), /EPERM/u);
});
for (const [name, args] of [["missing activate", []], ["wrong digest", ["--activate", "--plan-sha256", h("0")]], ["unknown phase", ["--activate"]]]) test(`CLI rejects ${name}`, () => { const r = spawnSync(process.execPath, [new URL("./close-coordinator.mjs", import.meta.url), "apply-transition", ...args], { encoding: "utf8" }); assert.notEqual(r.status, 0); });
for (let i = 0; i < 10; i++) test(`replay/CAS guard ${i}`, () => { const s = fresh(); assert.throws(() => advanceCloseCoordinator(s, { expectedRevision: 9, expectedStateSha256: h("0"), phase: "checkpointed", inputDigest: h("a"), observedDigest: h("b"), operationSha256: h("f") }), /CAS/); });

function git(root, args) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    env: childEnv(),
  });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function invoke(args, expectedStatus = 0) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    env: childEnv(),
  });
  assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
  assert.notEqual(result.stdout, "", JSON.stringify({
    status: result.status,
    signal: result.signal,
    error: result.error?.message ?? null,
    stderr: result.stderr,
    argv: args,
  }));
  return JSON.parse(result.stdout);
}

function invokeAction(action, expectedStatus = 0) {
  const result = spawnSync(action.executable, action.argv, {
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    env: childEnv(),
  });
  assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function processFixture(name, options = {}) {
  const root = mkdtempSync(join(tmpdir(), `h5-${name}-`));
  mkdirSync(join(root, ".claude"), { recursive: true });
  mkdirSync(join(root, "specs", "feature"), { recursive: true });
  mkdirSync(join(root, "evidence"), { recursive: true });
  const paths = {
    prd: "specs/feature/prd.md",
    spec: "specs/feature/spec.md",
    result: "specs/feature/result.md",
    closeEvidence: "evidence/close.txt",
    closeRequest: "evidence/close-request.json",
    tracked: "evidence/tracked.json",
  };
  for (const [path, bytes] of [
    [paths.prd, "# PRD\n"],
    [paths.spec, "# Spec\n"],
    [paths.result, "# Result\n"],
    [paths.closeEvidence, "closed resources\n"],
  ]) writeFileSync(join(root, path), bytes);
  const prdSha256 = digest(readFileSync(join(root, paths.prd)));
  const specSha256 = digest(readFileSync(join(root, paths.spec)));
  const resultSha256 = digest(readFileSync(join(root, paths.result)));
  const closeEvidenceSha256 = digest(readFileSync(join(root, paths.closeEvidence)));
  const activeFeature = { id: "feature", planPath: paths.prd, phase: "implementation" };
  // These process cases exercise close mechanics for a current mini course.
  // Registered rigor-1 packages still require the real Critic/Verify audit.
  const profileSha256 = h("a");
  const planSubmission = { schema: PLAN_SUBMISSION_SCHEMA, featureId: activeFeature.id,
    planPath: paths.prd, planSha256: prdSha256, specPath: paths.spec, specSha256,
    profile: "mini", profileSha256, submittedBy: "fixture", submittedAt: "2026-10-24T00:00:00.000Z" };
  const state = {
    schema: "pipeline.state.v0",
    activeFeature,
    planApproved: true,
    planSubmission,
    planApproval: {
      schema: CURRENT_APPROVAL_SCHEMA,
      approvedBy: "fixture", approvedAt: "2026-10-24T00:01:00.000Z",
      submissionSha256: sha256CanonicalJson(planSubmission), profileSha256,
      priorInvalidationSha256: null, designApprovalBinding: null, designApproval: null,
      poGateAuthority: {
        schema: "pipeline.po-gate-authority.v2", humanFacing: "en",
        sourceSha256: h("b"), runtimeSha256: h("c"), receiptSha256: h("d"), repositoryFingerprint: h("e"),
        planPath: paths.prd,
        planSha256: prdSha256,
        specPath: paths.spec,
        specSha256,
      },
    },
    continuity: {
      revision: 7,
      authority: {
        prd: { path: paths.prd, sha256: prdSha256 },
        spec: { path: paths.spec, sha256: specSha256 },
        result: null,
      },
      queueHead: { nextAction: "work", dispatch: null },
      blocker: null,
      decisionTxn: null,
    },
  };
  writeJson(join(root, ".claude", "pipeline-state.json"), state);
  git(root, ["init", "-b", "main"]);
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=H5 Test", "-c", "user.email=h5@example.invalid", "commit", "-m", "fixture"]);

  const lifecycle = `close-${name}`;
  const refusedRestart = invoke(["plan-start", "--root", root, "--lifecycle", lifecycle, "--actor", "PO"], 2);
  assert.equal(refusedRestart.code, "CLOSE-INTENT");
  assert.equal(existsSync(join(root, ".git", "agent-pipeline")), false, "missing close intent must not create private state");
  const plan = invoke(["plan-start", "--root", root, "--lifecycle", lifecycle, "--actor", "PO", "--close-intent", "durable-stop"]);
  assert.equal(plan.closeIntent, "durable-stop");
  assert.ok(plan.nextAction.argv.includes("--close-intent"));
  assert.ok(plan.nextAction.argv.includes("durable-stop"));
  assert.equal(existsSync(join(root, ".git", "agent-pipeline")), false, "plan-start mutated private state");
  const started = invokeAction(plan.nextAction);
  assert.equal(started.status, "applied");
  assert.equal(invokeAction(plan.nextAction).status, "replayed");

  function transition(phase, extra = []) {
    const planned = invoke([
      "plan-transition", "--root", root, "--lifecycle", lifecycle,
      "--actor", "PO", "--phase", phase,
      ...(phase === "feature-close-prepared"
        ? ["--architecture-impact", "architecture-conforms"]
        : []),
      ...extra,
    ]);
    const applied = invokeAction(planned.nextAction);
    return { planned, applied };
  }

  transition("checkpointed");
  state.continuity.authority.result = { path: paths.result, sha256: resultSha256 };
  state.continuity.queueHead.nextAction = "close";
  writeJson(join(root, ".claude", "pipeline-state.json"), state);
  writeJson(join(root, paths.closeRequest), {
    schema: "pipeline.continuity-close.v0",
    featureId: activeFeature.id,
    expectedRevision: state.continuity.revision,
    result: state.continuity.authority.result,
    closeEvidence: { path: paths.closeEvidence, sha256: closeEvidenceSha256 },
  });
  if (options.beforePrepared) options.beforePrepared({ root, paths, state, lifecycle });
  if (options.expectPreparedRefusal) {
    const refused = invoke([
      "plan-transition", "--root", root, "--lifecycle", lifecycle, "--actor", "PO",
      "--phase", "feature-close-prepared", "--architecture-impact", "architecture-conforms",
      "--continuity-close-request", paths.closeRequest,
    ], 2);
    assert.equal(refused.code, options.expectPreparedRefusal);
    return { root, lifecycle, refused };
  }
  const prepared = transition("feature-close-prepared", [
    "--continuity-close-request", paths.closeRequest,
  ]);
  assert.deepEqual(
    prepared.applied.nextAction.argv.slice(-2),
    ["--continuity-close-request", paths.closeRequest],
  );
  assert.ok(prepared.applied.nextAction.argv.includes("architecture-conforms"));
  if (options.afterPrepared) options.afterPrepared({ prepared, invokeAction, root });

  const coordinatorSha256 = prepared.applied.stateSha256;
  const closedState = {
    schema: "pipeline.state.v0",
    planApproved: false,
    closedFeatures: [{
      id: activeFeature.id,
      planPath: activeFeature.planPath,
      phaseAtClose: activeFeature.phase,
      architectureImpact: "architecture-conforms",
      closedAt: "2026-07-29T12:00:00.000Z",
      closedBy: "PO",
      forCommit: git(root, ["rev-parse", "HEAD"]),
      coordinatorClose: {
        schema: "pipeline.close-coordinator-reference.v1",
        lifecycleId: lifecycle,
        stateSha256: coordinatorSha256,
        revision: 2,
        phase: "feature-close-prepared",
      },
    }],
  };
  writeJson(join(root, ".claude", "pipeline-state.json"), closedState);
  const closedStateSha256 = digest(readFileSync(join(root, ".claude", "pipeline-state.json")));
  writeJson(join(root, paths.tracked), {
    schema: "pipeline.close-tracked-effects.v1",
    resultSha256,
    backlogSha256: h("1"),
    handoverSha256: h("2"),
    historySha256: h("3"),
    telemetrySha256: h("4"),
    retrospectiveSha256: h("5"),
    pipelineStateSha256: closedStateSha256,
    ...(options.trackedExtra ?? {}),
  });
  transition("tracked-close-finalized", ["--evidence", paths.tracked]);
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=H5 Test", "-c", "user.email=h5@example.invalid", "commit", "-m", "final tracked close"]);
  transition("candidate-frozen");
  const candidateOid = git(root, ["rev-parse", "HEAD"]);
  const candidateTree = git(root, ["rev-parse", "HEAD^{tree}"]);
  if (options.stopAfterFreeze) {
    return { root, lifecycle, transition, invoke, candidateOid, candidateTree, evidenceDirectory: started.evidenceDirectory, featureId: activeFeature.id };
  }
  const verifyPath = join(started.evidenceDirectory, "final-verification.json");
  writePrivateJsonAtomic(verifyPath, {
    schema: "pipeline.close-final-verification.v1",
    candidateOid,
    candidateTree,
    verifyStatus: "green",
    verifySha256: h("6"),
    securityStatus: "green",
    securitySha256: h("7"),
  });
  transition("final-verify-green", ["--evidence", verifyPath]);
  return {
    root,
    lifecycle,
    transition,
    prepared,
    candidateOid,
    candidateTree,
    evidenceDirectory: started.evidenceDirectory,
    trackedPath: join(root, paths.tracked),
  };
}

test("process: tracked effects may mark an empty digest by name; a mark on a real digest is refused", () => {
  const empty = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const marked = processFixture("empty-mark", { stopAfterFreeze: true, trackedExtra: { backlogSha256: empty, emptyInputs: ["backlogSha256"] } });
  assert.equal(typeof marked.root, "string");
  assert.throws(() => processFixture("empty-mark-false", { stopAfterFreeze: true, trackedExtra: { emptyInputs: ["backlogSha256"] } }));
});

// Candidate 16a (consumer blocker): fixes found after the freeze (security remediation) need a new candidate. A freeze can be renewed to a
// successor commit; the close artefacts earlier phases bound must stay unchanged, and the renewal is one more recorded effect.
test("process: a frozen candidate can be renewed to a successor commit, and only then", () => {
  const f = processFixture("refreeze", { stopAfterFreeze: true });
  const commit = (message) => {
    git(f.root, ["add", "."]);
    git(f.root, ["-c", "user.name=H5 Test", "-c", "user.email=h5@example.invalid", "commit", "-m", message]);
    return git(f.root, ["rev-parse", "HEAD"]);
  };
  const planFreeze = (code = undefined) => f.invoke(["plan-transition", "--root", f.root, "--lifecycle", f.lifecycle, "--actor", "PO", "--phase", "candidate-frozen"], code);
  assert.equal(planFreeze(2).code, "CLOSE-REFREEZE", "nothing changed since the freeze: nothing to renew");
  writeFileSync(join(f.root, "security-fix.txt"), "dependency bumped\n");
  const fix = commit("fix: bump a dependency");
  const renewed = f.transition("candidate-frozen");
  assert.equal(renewed.applied.status, "applied");
  const inspected = f.invoke(["inspect", "--root", f.root, "--lifecycle", f.lifecycle]);
  assert.equal(inspected.coordinator.phase, "candidate-frozen");
  assert.equal(inspected.coordinator.candidateOid, fix);
  assert.notEqual(fix, f.candidateOid);
  assert.deepEqual(inspected.coordinator.effects.slice(-2).map((effect) => effect.phase), ["candidate-frozen", "candidate-frozen"], "both freezes stay in the history");
  assert.equal(f.invoke(["plan-transition", "--root", f.root, "--lifecycle", f.lifecycle, "--actor", "PO", "--phase", "candidate-frozen"], 2).code, "CLOSE-REFREEZE");
  mkdirSync(join(f.root, "specs", f.featureId), { recursive: true });
  writeFileSync(join(f.root, "specs", f.featureId, "late-edit.md"), "a bound artefact changed\n");
  commit("late edit of a bound artefact");
  const refused = planFreeze(2);
  assert.equal(refused.code, "CLOSE-REFREEZE");
  assert.match(refused.message, /close artefacts/u);
  assert.equal(f.invoke(["inspect", "--root", f.root, "--lifecycle", f.lifecycle]).coordinator.candidateOid, fix, "a refused renewal changes nothing");
});

test("process: after a renewed freeze the final Verify binds the new candidate, not the old one", () => {
  const f = processFixture("refreeze-verify", { stopAfterFreeze: true });
  writeFileSync(join(f.root, "security-fix.txt"), "dependency bumped\n");
  git(f.root, ["add", "."]);
  git(f.root, ["-c", "user.name=H5 Test", "-c", "user.email=h5@example.invalid", "commit", "-m", "fix: bump a dependency"]);
  f.transition("candidate-frozen");
  const oid = git(f.root, ["rev-parse", "HEAD"]), tree = git(f.root, ["rev-parse", "HEAD^{tree}"]);
  const evidence = (candidateOid, candidateTree, name) => {
    const path = join(f.evidenceDirectory, name);
    writePrivateJsonAtomic(path, { schema: "pipeline.close-final-verification.v1", candidateOid, candidateTree, verifyStatus: "green", verifySha256: h("6"), securityStatus: "green", securitySha256: h("7") });
    return path;
  };
  const stale = f.invoke(["plan-transition", "--root", f.root, "--lifecycle", f.lifecycle, "--actor", "PO", "--phase", "final-verify-green", "--evidence", evidence(f.candidateOid, f.candidateTree, "stale.json")], 2);
  assert.equal(stale.code, "CLOSE-VERIFY", "evidence for the earlier candidate is refused");
  assert.equal(f.transition("final-verify-green", ["--evidence", evidence(oid, tree, "renewed.json")]).applied.phase, "final-verify-green");
});

// AC-175 part A (D209/D210): the close course writes the generated audit index next to the close evidence on the
// feature-close-prepared transition, names it in the close result, and lists a missing source instead of refusing.
test("process: feature-close-prepared writes the audit index next to the close evidence and names it in the result", () => {
  const f = processFixture("audit-index");
  const named = f.prepared.applied.auditIndex;
  assert.ok(named, "the close result names the audit index");
  assert.equal(named.status, "written");
  assert.equal(named.file, "audit-index.json");
  const bytes = readFileSync(join(f.evidenceDirectory, "audit-index.json"));
  assert.equal(named.sha256, digest(bytes));
  const index = JSON.parse(bytes);
  assert.equal(index.schema, "pipeline.audit-index.v1");
  assert.deepEqual(index.sources.map((s) => s.path), ["specs/feature/prd.md", "specs/feature/result.md", "specs/feature/spec.md"]);
  assert.ok(index.sources.every((s) => s.status === "present" && /^[0-9a-f]{64}$/u.test(s.sha256)));
  assert.equal(index.commit.status, "present");
  assert.equal(index.complete, false, "the fixture has no Verify receipt or delivery course");
  assert.ok(index.missingSteps.some((m) => m.step === "gate:verify"), JSON.stringify(index.missingSteps));
  assert.equal(named.complete, false);
  assert.equal(named.missingSteps, index.missingSteps.length);
  const text = bytes.toString("utf8");
  assert.ok(!text.includes(f.root), "no absolute path in the index");
  assert.equal(index.manifest.schema, "pipeline.audit-index-manifest.v1");
});

test("process: a replayed feature-close-prepared apply still names the audit index and the close is never refused for a missing source", () => {
  let again;
  let first;
  processFixture("audit-index-replay", {
    afterPrepared({ prepared, invokeAction: replay, root }) {
      first = prepared.applied.auditIndex;
      // A source moves after the close was prepared: a re-collection would now record a different index under another digest.
      const prd = join(root, "specs/feature/prd.md");
      const original = readFileSync(prd);
      appendFileSync(prd, "edited after the close was prepared\n");
      try { again = replay(prepared.planned.nextAction); } finally { writeFileSync(prd, original); }
    },
  });
  assert.equal(again.status, "replayed");
  assert.deepEqual(again.auditIndex, first, "a replay reports the index the first apply wrote, with the same digest");
  assert.equal(again.auditIndex.status, "written");
  assert.equal(again.auditIndex.file, "audit-index.json");
});

test("process: registered package digest drift blocks close preparation before any transition", () => {
  const f = processFixture("package-drift", {
    beforePrepared({ root, paths }) {
      for (const name of ["acceptance.md", "candidate-evidence.md"]) writeFileSync(join(root, "specs/feature", name), `${name}\n`);
      const artifact = (kind, path, authority, mutability) => ({ class: kind, path, sha256: digest(readFileSync(join(root, path))), authority, mutability, retention: "active" });
      writeJson(join(root, "specs/feature/lifecycle.json"), {
        schema: "pipeline.feature-package.v1", feature: { id: "feature", rigor: 1 }, state: "implementing",
        artifacts: [
          artifact("prd", paths.prd, true, "mutable"), artifact("spec", paths.spec, true, "immutable"),
          artifact("acceptance", "specs/feature/acceptance.md", true, "mutable"),
          { ...artifact("result", paths.result, true, "append-only"), sha256: h("f") },
          artifact("candidate-evidence", "specs/feature/candidate-evidence.md", false, "immutable"),
        ], candidate: null, supersedes: null,
      });
    },
    expectPreparedRefusal: "CLOSE-PACKAGE",
  });
  assert.equal(f.refused.code, "CLOSE-PACKAGE");
});

// C30I-S7 (AC-110): the same refusal names the entry, both digests and the sanctioned route (the PO-signed reconcile for an append-only Result entry), never a hand edit of the manifest.
test("process: a stale registered package at the close names the entry, both digests and the PO-signed reconcile route", () => {
  const f = processFixture("package-drift-route", {
    beforePrepared({ root, paths }) {
      writeFileSync(join(root, "specs/feature", "acceptance.md"), "acceptance.md\n");
      writeFileSync(join(root, "specs/feature", "candidate-evidence.md"), "candidate-evidence.md\n");
      const artifact = (kind, path, authority, mutability) => ({ class: kind, path, sha256: digest(readFileSync(join(root, path))), authority, mutability, retention: "active" });
      writeJson(join(root, "specs/feature/lifecycle.json"), {
        schema: "pipeline.feature-package.v1", feature: { id: "feature", rigor: 1 }, state: "implementing",
        artifacts: [
          artifact("prd", paths.prd, true, "mutable"), artifact("spec", paths.spec, true, "immutable"),
          artifact("acceptance", "specs/feature/acceptance.md", true, "mutable"),
          { ...artifact("result", paths.result, true, "append-only"), sha256: h("f") },
          artifact("candidate-evidence", "specs/feature/candidate-evidence.md", false, "immutable"),
        ], candidate: null, supersedes: null,
      });
    },
    expectPreparedRefusal: "CLOSE-PACKAGE",
  });
  const manifest = JSON.parse(readFileSync(join(f.root, "specs/feature/lifecycle.json"), "utf8"));
  const result = manifest.artifacts[3];
  const message = f.refused.message;
  assert.match(message, /FTP-ARTIFACT-3: digest does not bind file bytes/u, "the finding is still printed as it was");
  for (const expected of [result.path, h("f"), digest(readFileSync(join(f.root, result.path))), "feature-package-reconcile", "continuity-result-bootstrap-plan"]) assert.ok(message.includes(expected), `names ${expected}: ${message}`);
  assert.match(message, /PO's own signature[\s\S]*attended terminal/u);
  assert.match(message, /never edited by hand/u);
  assert.doesNotMatch(message, /feature-package-rebind-mutable/u, "no mutable entry is stale, so no rebind verb is named");
});

// N31/N32 (D210): the refusal for a Continuity close request that is not bound to the close-ready State names the rule
// that failed (the three closeEvidence rules) and the skill section that carries the whole ordered route.
test("process: a close request whose closeEvidence is the Result is refused with the closeEvidence rules and the skill section named", () => {
  const f = processFixture("close-evidence-is-result", {
    beforePrepared({ root, paths, state }) {
      writeJson(join(root, paths.closeRequest), {
        schema: "pipeline.continuity-close.v0",
        featureId: state.activeFeature.id,
        expectedRevision: state.continuity.revision,
        result: state.continuity.authority.result,
        closeEvidence: state.continuity.authority.result,
      });
    },
    expectPreparedRefusal: "CLOSE-CONTINUITY",
  });
  assert.equal(f.refused.code, "CLOSE-CONTINUITY");
  assert.match(f.refused.message, /closeEvidence/u);
  assert.match(f.refused.message, /different from (?:the )?`?result/u);
  assert.match(f.refused.message, /unique across closed features/u);
  assert.match(f.refused.message, /regular repository-relative file/u);
  assert.match(f.refused.message, /close-feature skill/u);
  assert.match(f.refused.message, /not bound to the exact close-ready State/u, "the original wording stays, the rule text is appended");
});

test("process: local close is read-only planned, replay-safe, candidate-bound and never pushes", () => {
  const fixture = processFixture("local");
  const originalTracked = readFileSync(fixture.trackedPath);
  appendFileSync(fixture.trackedPath, "drift\n");
  const refused = invoke([
    "plan-transition", "--root", fixture.root, "--lifecycle", fixture.lifecycle,
    "--actor", "PO", "--phase", "cleanup-complete",
    "--evidence", join(fixture.evidenceDirectory, "missing.json"),
  ], 2);
  assert.equal(refused.code, "CLOSE-CANDIDATE-DRIFT");
  writeFileSync(fixture.trackedPath, originalTracked);
  const cleanupPath = join(fixture.evidenceDirectory, "cleanup.json");
  writePrivateJsonAtomic(cleanupPath, {
    schema: "pipeline.close-cleanup-receipt.v1",
    status: "uncertain",
    evidenceDigest: h("8"),
    candidateOid: fixture.candidateOid,
    candidateTree: fixture.candidateTree,
  });
  fixture.transition("cleanup-complete", ["--evidence", cleanupPath]);
  const uncertainTerminal = invoke([
    "plan-transition", "--root", fixture.root, "--lifecycle", fixture.lifecycle,
    "--actor", "PO", "--phase", "closed-local",
  ], 2);
  assert.equal(uncertainTerminal.code, "CLOSE-CLEANUP");
  assert.match(uncertainTerminal.message, /cleanup status is "[a-z-]+"/u, "the refusal names the status it saw");
  // C73 S8 (E1): the placeholders `<repository-root>` and `<id>` this line pinned are replaced by the real root and lifecycle id (a stricter pin: the verb with its real flags).
  assert.match(uncertainTerminal.message, new RegExp(`write-cleanup-receipt --root \\S+ --lifecycle ${fixture.lifecycle}`, "u"), "and the verb that writes the receipt, with the real root and lifecycle id");
  assert.doesNotMatch(uncertainTerminal.message, /<repository-root>|<id>/u);
  assert.match(uncertainTerminal.message, /session-cleanup\.mjs status/u, "and the command that lists the remaining sessions");
  writePrivateJsonAtomic(cleanupPath, {
    schema: "pipeline.close-cleanup-receipt.v1",
    status: "complete",
    evidenceDigest: h("9"),
    candidateOid: fixture.candidateOid,
    candidateTree: fixture.candidateTree,
  });
  const cleanup = fixture.transition("cleanup-complete", ["--evidence", cleanupPath]);
  assert.equal(invokeAction(cleanup.planned.nextAction).status, "replayed");
  fixture.transition("closed-local");
  const releasePath = join(fixture.evidenceDirectory, "release-authorization.json");
  writePrivateJsonAtomic(releasePath, {
    schema: "pipeline.close-release-eligible-authorization.v1",
    candidateOid: fixture.candidateOid,
    candidateTree: fixture.candidateTree,
    authorizedBy: "PO",
    authorizedAt: "2026-07-29T13:00:00.000Z",
    authorizationDigest: h("a"),
  });
  const releaseWithoutGate = invoke([
    "plan-transition", "--root", fixture.root, "--lifecycle", fixture.lifecycle,
    "--actor", "PO", "--phase", "release-eligible", "--evidence", releasePath,
  ], 2);
  assert.equal(releaseWithoutGate.code, "CLOSE-AUTHORIZATION");
  fixture.transition("release-eligible", ["--evidence", releasePath, "--authorized"]);
  const promotionPath = join(fixture.evidenceDirectory, "promotion-authorization.json");
  writePrivateJsonAtomic(promotionPath, {
    schema: "pipeline.close-promoted-authorization.v1",
    candidateOid: fixture.candidateOid,
    candidateTree: fixture.candidateTree,
    authorizedBy: "PO",
    authorizedAt: "2026-07-29T14:00:00.000Z",
    authorizationDigest: h("b"),
  });
  fixture.transition("promoted", ["--evidence", promotionPath, "--authorized"]);
  const inspected = invoke([
    "inspect", "--root", fixture.root, "--lifecycle", fixture.lifecycle,
  ]);
  assert.equal(inspected.coordinator.phase, "promoted");
  const terminalDrive = invoke(["drive", "--root", fixture.root, "--lifecycle", fixture.lifecycle, "--actor", "PO"]);
  assert.equal(terminalDrive.status, "terminal");
  assert.match(terminalDrive.message, /already closed \(phase promoted\)/u, "a closed lifecycle says so instead of returning a bare status");
  assert.match(terminalDrive.message, /nothing further to drive/u);
  assert.equal(git(fixture.root, ["status", "--porcelain=v1"]), "");
  rmSync(fixture.root, { recursive: true, force: true });
});

// Candidate 16d: the producer for the cleanup receipt. The closing session's own descriptor cannot answer for itself (it is still running, so its
// owner status is `unavailable`); it is excluded and named, and only OTHER active descriptors decide complete versus uncertain.
test("cleanup receipt: the closing session's own descriptor is excluded and named, other sessions decide", () => {
  const oid = h("c", 40); const tree = h("d", 40);
  const own = { sessionId: "claude-11111111-aaaa", descriptorSha256: h("1"), status: "unavailable" };
  const other = { sessionId: "codex-22222222", descriptorSha256: h("2"), status: "live" };
  const alone = buildCleanupReceipt({ descriptors: [own], ownSessionId: own.sessionId, candidateOid: oid, candidateTree: tree });
  assert.equal(alone.receipt.status, "complete");
  assert.deepEqual(Object.keys(alone.receipt).sort(), ["candidateOid", "candidateTree", "evidenceDigest", "schema", "status"]);
  assert.equal(alone.receipt.evidenceDigest, alone.observationSha256);
  assert.deepEqual(alone.observation.excludedOwnSession, own);
  assert.deepEqual(alone.observation.otherActiveDescriptors, []);
  const none = buildCleanupReceipt({ descriptors: [], ownSessionId: null, candidateOid: oid, candidateTree: tree });
  assert.equal(none.receipt.status, "complete", "a project without any descriptor is complete, and says so in its observation");
  assert.equal(none.observation.excludedOwnSession, null);
  assert.equal(none.observation.ownSessionDerived, false);
  const crowded = buildCleanupReceipt({ descriptors: [other, own], ownSessionId: own.sessionId, candidateOid: oid, candidateTree: tree });
  assert.equal(crowded.receipt.status, "uncertain");
  assert.deepEqual(crowded.observation.otherActiveDescriptors, [other]);
  assert.deepEqual(crowded.observation.excludedOwnSession, own);
  const reordered = buildCleanupReceipt({ descriptors: [own, other], ownSessionId: own.sessionId, candidateOid: oid, candidateTree: tree });
  assert.equal(reordered.receipt.evidenceDigest, crowded.receipt.evidenceDigest, "the digest does not depend on listing order");
  // Without a derivable own session nothing is excluded: the descriptor counts, and the receipt cannot claim complete.
  const unknownOwn = buildCleanupReceipt({ descriptors: [own], ownSessionId: null, candidateOid: oid, candidateTree: tree });
  assert.equal(unknownOwn.receipt.status, "uncertain");
  // A different status of the same other session is a different observation.
  const changed = buildCleanupReceipt({ descriptors: [{ ...other, status: "not-live" }, own], ownSessionId: own.sessionId, candidateOid: oid, candidateTree: tree });
  assert.notEqual(changed.receipt.evidenceDigest, crowded.receipt.evidenceDigest);
  for (const bad of [
    { descriptors: "x" },
    { descriptors: [{ ...own, status: "dead" }] },
    { descriptors: [{ ...own, descriptorSha256: "zz" }] },
    { descriptors: [own, own] },
    { candidateOid: "abc" },
    { ownSessionId: "" },
  ]) {
    assert.throws(() => buildCleanupReceipt({ descriptors: [], ownSessionId: null, candidateOid: oid, candidateTree: tree, ...bad }), /invalid/u);
  }
});

test("process: write-cleanup-receipt produces the private receipt the coordinator accepts, and only from a phase that can use it", () => {
  const frozen = processFixture("receipt-phase", { stopAfterFreeze: true });
  const early = frozen.invoke(["write-cleanup-receipt", "--root", frozen.root, "--lifecycle", frozen.lifecycle], 2);
  assert.equal(early.code, "CLOSE-CLEANUP-PHASE");
  const fixture = processFixture("receipt");
  const written = invoke(["write-cleanup-receipt", "--root", fixture.root, "--lifecycle", fixture.lifecycle]);
  assert.equal(written.schema, "pipeline.close-coordinator.cleanup-receipt.v1");
  assert.equal(written.status, "complete");
  assert.equal(written.receiptPath, join(fixture.evidenceDirectory, "cleanup-receipt.json"));
  assert.deepEqual(written.otherActiveDescriptors, []);
  const receipt = JSON.parse(readFileSync(written.receiptPath, "utf8"));
  assert.equal(receipt.candidateOid, fixture.candidateOid);
  assert.equal(receipt.evidenceDigest, written.evidenceDigest);
  assert.equal(digest(canonical(JSON.parse(readFileSync(written.observationPath, "utf8")))), receipt.evidenceDigest, "the digest is that of the stored observation");
  fixture.transition("cleanup-complete", ["--evidence", written.receiptPath]);
  fixture.transition("closed-local");
  // Candidate 17 (Toolbox): after closed-local the producer refuses and says there is no way back, instead of only naming the phase.
  const late = invoke(["write-cleanup-receipt", "--root", fixture.root, "--lifecycle", fixture.lifecycle], 2);
  assert.equal(late.code, "CLOSE-CLEANUP-PHASE");
  assert.match(late.message, /closed-local/u);
  assert.match(late.message, /no way back/u);
  assert.match(late.message, /nothing was written/u);
  assert.equal(readFileSync(written.receiptPath, "utf8"), `${JSON.stringify(receipt, null, 2)}\n`, "the recorded receipt is untouched");
  rmSync(fixture.root, { recursive: true, force: true });
  rmSync(frozen.root, { recursive: true, force: true });
});

test("C55: write-cleanup-receipt and drive re-run cleanup-complete when cleanup.status is uncertain, then allow closed-local", () => {
  const fx = processFixture("receipt-uncertain-retry");
  try {
    const uncertainPath = join(fx.evidenceDirectory, "uncertain-cleanup.json");
    writeFileSync(uncertainPath, `${JSON.stringify({
      schema: "pipeline.close-cleanup-receipt.v1",
      status: "uncertain",
      candidateOid: fx.candidateOid,
      candidateTree: fx.candidateTree,
      evidenceDigest: "b".repeat(64),
    }, null, 2)}\n`, { mode: 0o600 });
    fx.transition("cleanup-complete", ["--evidence", uncertainPath]);
    // Once orphans are cleared, write-cleanup-receipt is admitted from cleanup-complete (uncertain).
    const rewritten = invoke(["write-cleanup-receipt", "--root", fx.root, "--lifecycle", fx.lifecycle]);
    assert.equal(rewritten.status, "complete");
    // And drive --phase cleanup-complete --apply upgrades cleanup.status to complete cleanly.
    const driven = invoke(["drive", "--root", fx.root, "--lifecycle", fx.lifecycle, "--actor", "po", "--phase", "cleanup-complete", "--apply"]);
    assert.equal(driven.status, "applied");
    assert.equal(driven.phaseAfter, "cleanup-complete");
    // Once cleanup.status is already complete, write-cleanup-receipt refuses with CLOSE-CLEANUP-PHASE.
    const redundant = invoke(["write-cleanup-receipt", "--root", fx.root, "--lifecycle", fx.lifecycle], 2);
    assert.equal(redundant.code, "CLOSE-CLEANUP-PHASE");
    // closed-local now succeeds.
    fx.transition("closed-local");
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
});

// Candidate 17 (runner neutrality): the closing session's own descriptor is derived for the runner that is closing. It used to be hard-coded to
// claude, so on Codex the own `codex-<id>` descriptor counted as foreign and the receipt could never become complete.
function runnerEnv(overrides) {
  const env = childEnv();
  for (const key of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_SESSION_ID", "CODEX_THREAD_ID", "ANTIGRAVITY_AGENT", "AI_AGENT"]) delete env[key];
  return { ...env, ...overrides };
}
function receiptAs(fixture, overrides) {
  const result = spawnSync(process.execPath, [CLI, "write-cleanup-receipt", "--root", fixture.root, "--lifecycle", fixture.lifecycle], { encoding: "utf8", shell: false, windowsHide: true, env: runnerEnv(overrides) });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

test("17 cleanup receipt: each runner names how its own session was derived, and Antigravity says it cannot", () => {
  const fixture = processFixture("receipt-runners");
  try {
    const claude = receiptAs(fixture, { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "11111111-aaaa-bbbb-cccc-222222222222" });
    assert.equal(claude.runner, "claude");
    assert.equal(claude.ownSessionDerivation, "observed");
    const codex = receiptAs(fixture, { CODEX_THREAD_ID: "33333333-aaaa-bbbb-cccc-444444444444" });
    assert.equal(codex.runner, "codex");
    assert.equal(codex.ownSessionDerivation, "observed");
    const codexBlind = receiptAs(fixture, {});
    assert.equal(codexBlind.runner, "codex", "without any marker the default is the same as session-cleanup's");
    assert.equal(codexBlind.ownSessionDerivation, "unavailable");
    assert.match(codexBlind.ownSessionReason, /did not expose a usable session id/u);
    const agy = receiptAs(fixture, { ANTIGRAVITY_AGENT: "1" });
    assert.equal(agy.runner, "antigravity");
    assert.equal(agy.ownSessionDerivation, "unavailable");
    assert.match(agy.ownSessionReason, /antigravity hook recorded no current conversation/u);
    // no descriptor exists in this fixture, so every runner is complete; what differs is that the observation says who derived what
    for (const written of [claude, codex, codexBlind, agy]) assert.equal(written.status, "complete");
    assert.equal(new Set([claude, codex, codexBlind, agy].map((written) => written.evidenceDigest)).size, 4, "the runner and the derivation are part of what the digest binds");
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("C21E Antigravity: the pretool hook records the conversation of a close command and the cleanup receipt derives the own session from it", async () => {
  const { recordAntigravityCloseConversation: record } = await import("../hooks/antigravity-pretool-guard.mjs");
  const { readAntigravityCloseSession: read, ANTIGRAVITY_CLOSE_SESSION_TTL_MS: ttl } = await import("../lib/antigravity-close-session.mjs");
  const fixture = processFixture("receipt-agy-hook");
  const commonDir = join(fixture.root, ".git");
  const conversationId = "1a41c1ed-bb39-40db-b45a-866595bab590";
  try {
    const call = (command, overrides = {}) => record({ input: { conversationId }, command, projectRoot: fixture.root, toolName: "Bash", ...overrides });
    call("git status --short");
    call("node /plugin/scripts/finish-feature.mjs --one-shot", { toolName: "Read" });
    assert.equal(read({ commonDir }), null, "only an admitted shell command that starts a close is recorded");
    call("node /plugin/scripts/finish-feature.mjs --one-shot --root x --by PO");
    assert.equal(read({ commonDir }), conversationId);
    assert.equal(read({ commonDir, now: Date.now() + ttl + 1000 }), null, "a record of an earlier close proves nothing");
    const agy = receiptAs(fixture, { ANTIGRAVITY_AGENT: "1" });
    assert.equal(agy.ownSessionDerivation, "observed", JSON.stringify(agy));
    assert.match(agy.ownSessionReason, /recorded by the pretool hook/u);
    const own = resolveOwnSessionDescriptor({ runner: "antigravity", env: {}, commonDir });
    assert.equal(own.descriptorSessionId, `antigravity-${conversationId}`);
    const descriptorSha256 = "a".repeat(64);
    const built = buildCleanupReceipt({ descriptors: [{ sessionId: own.descriptorSessionId, descriptorSha256, status: "unavailable" }], ownSessionId: own.descriptorSessionId, candidateOid: "b".repeat(40), candidateTree: "c".repeat(40), ownSession: own });
    assert.equal(built.receipt.status, "complete", "the closing conversation's own descriptor no longer counts as another session");
    const foreign = buildCleanupReceipt({ descriptors: [{ sessionId: own.descriptorSessionId, descriptorSha256, status: "unavailable" }, { sessionId: "antigravity-99999999-aaaa", descriptorSha256, status: "unavailable" }], ownSessionId: own.descriptorSessionId, candidateOid: "b".repeat(40), candidateTree: "c".repeat(40), ownSession: own });
    assert.equal(foreign.receipt.status, "uncertain", "another conversation's descriptor still counts");
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("17 the invoking runner: an explicit valid runner wins, otherwise the ambient markers, otherwise codex", () => {
  assert.equal(invokingRunnerFromEnv({ CLAUDECODE: "1" }), "claude");
  assert.equal(invokingRunnerFromEnv({ ANTIGRAVITY_AGENT: "1" }), "antigravity");
  assert.equal(invokingRunnerFromEnv({ AI_AGENT: "antigravity" }), "antigravity");
  assert.equal(invokingRunnerFromEnv({}), "codex");
  assert.equal(invokingRunnerFromEnv({ CLAUDECODE: "1" }, "codex"), "codex", "an explicit runner beats the ambient marker");
  assert.equal(invokingRunnerFromEnv({}, "bogus"), null, "an unknown explicit runner is not silently replaced");
});

test("17 the own descriptor id is derived per runner and is never guessed", () => {
  const id = "11111111-aaaa-bbbb-cccc-222222222222";
  assert.deepEqual(resolveOwnSessionDescriptor({ runner: "claude", env: { CLAUDE_CODE_SESSION_ID: id } }),
    { runner: "claude", descriptorSessionId: `claude-${id}`, derivation: "observed", reason: "claude session id read from the process environment" });
  assert.equal(resolveOwnSessionDescriptor({ runner: "codex", env: { CODEX_THREAD_ID: id } }).descriptorSessionId, `codex-${id}`);
  assert.equal(resolveOwnSessionDescriptor({ runner: "codex", env: { CODEX_SESSION_ID: id } }).descriptorSessionId, `codex-${id}`);
  const conflict = resolveOwnSessionDescriptor({ runner: "codex", env: { CODEX_SESSION_ID: id, CODEX_THREAD_ID: "99999999-aaaa" } });
  assert.equal(conflict.descriptorSessionId, null, "two Codex variables that disagree derive nothing");
  assert.equal(conflict.derivation, "unavailable");
  assert.equal(resolveOwnSessionDescriptor({ runner: "claude", env: { CODEX_THREAD_ID: id } }).descriptorSessionId, null, "a Claude process never reads Codex variables");
  assert.equal(resolveOwnSessionDescriptor({ runner: "codex", env: { CLAUDE_CODE_SESSION_ID: id } }).descriptorSessionId, null, "a Codex process never reads Claude variables");
  const odd = resolveOwnSessionDescriptor({ runner: "claude", env: { CLAUDE_CODE_SESSION_ID: "abc_defghij.klm" } });
  assert.equal(odd.descriptorSessionId, null);
  assert.match(odd.reason, /does not form a session descriptor id/u, "a valid session identity that cannot form a descriptor id is reported, not silently dropped");
  const agy = resolveOwnSessionDescriptor({ runner: "antigravity", env: { CLAUDE_CODE_SESSION_ID: id, CODEX_THREAD_ID: id } });
  assert.equal(agy.descriptorSessionId, null);
  assert.match(agy.reason, /antigravity hook recorded no current conversation/u);
  assert.equal(resolveOwnSessionDescriptor({ runner: "other", env: { CLAUDE_CODE_SESSION_ID: id } }).descriptorSessionId, null);
  assert.equal(resolveOwnSessionDescriptor({}).descriptorSessionId, null);
});

test("17 cleanup receipt: an own session that could not be derived is a typed result, not 'other sessions remain'", () => {
  const oid = h("c", 40); const tree = h("d", 40);
  const stranger = { sessionId: "codex-22222222", descriptorSha256: h("2"), status: "unavailable" };
  const blind = { runner: "codex", derivation: "unavailable", reason: "codex did not expose a usable session id to this process" };
  const underived = buildCleanupReceipt({ descriptors: [stranger], ownSessionId: null, candidateOid: oid, candidateTree: tree, ownSession: blind });
  assert.equal(underived.receipt.status, "uncertain");
  assert.equal(underived.ownSessionCode, "CLOSE-CLEANUP-OWN-SESSION-UNDERIVED");
  assert.equal(underived.observation.ownSessionDerivation, "unavailable");
  const derived = buildCleanupReceipt({ descriptors: [stranger], ownSessionId: stranger.sessionId, candidateOid: oid, candidateTree: tree, ownSession: { runner: "codex", derivation: "observed", reason: "x" } });
  assert.equal(derived.receipt.status, "complete");
  assert.equal(derived.ownSessionCode, null);
  const foreign = buildCleanupReceipt({ descriptors: [stranger, { ...stranger, sessionId: "codex-33333333" }], ownSessionId: stranger.sessionId, candidateOid: oid, candidateTree: tree, ownSession: { runner: "codex", derivation: "observed", reason: "x" } });
  assert.equal(foreign.receipt.status, "uncertain");
  assert.equal(foreign.ownSessionCode, null, "a derived own session with a real foreign session left is the ordinary 'others remain' result");
  const nothing = buildCleanupReceipt({ descriptors: [], ownSessionId: null, candidateOid: oid, candidateTree: tree, ownSession: blind });
  assert.equal(nothing.ownSessionCode, null, "no descriptor at all is complete, nothing to be unsure about");
  // an old caller that says nothing about the runner keeps its exact observation shape
  const legacy = buildCleanupReceipt({ descriptors: [stranger], ownSessionId: null, candidateOid: oid, candidateTree: tree });
  assert.equal(Object.hasOwn(legacy.observation, "runner"), false);
  assert.equal(legacy.ownSessionCode, null);
});

// LOOP-A2 (Antigravity greenfield 2026-11-09): a close stopped at CLOSE-CLEANUP-OWN-SESSION-UNDERIVED although the only descriptor was its own.
// The hook record is the observation; when it is missing, exactly ONE antigravity descriptor in the listing of a close that the Antigravity
// hook admitted can only be the closing conversation's own. It is labelled inferred in what the digest binds. Several are never guessed between.
test("C22 A2 cleanup receipt: one Antigravity descriptor is the closing session, several are named and never guessed", () => {
  const oid = h("c", 40); const tree = h("d", 40);
  const agy = { runner: "antigravity", derivation: "unavailable", reason: "the antigravity hook recorded no current conversation for this close" };
  const own = { sessionId: "antigravity-1a41c1ed-bb39-40db-b45a-866595bab590", descriptorSha256: h("1"), status: "unavailable" };
  const other = { sessionId: "antigravity-99999999-aaaa-bbbb-cccc-dddddddddddd", descriptorSha256: h("2"), status: "unavailable" };
  const build = (descriptors, ownSession = agy, ownSessionId = null) => buildCleanupReceipt({ descriptors, ownSessionId, candidateOid: oid, candidateTree: tree, ownSession });

  const inferred = build([own]);
  assert.equal(inferred.receipt.status, "complete");
  assert.equal(inferred.ownSessionCode, null);
  assert.equal(inferred.observation.ownSessionDerived, true);
  assert.equal(inferred.observation.ownSessionDerivation, "inferred-single-antigravity-descriptor");
  assert.equal(inferred.observation.excludedOwnSession.sessionId, own.sessionId, "the exclusion is named, never silent");
  assert.deepEqual(inferred.observation.otherActiveDescriptors, []);
  assert.equal(inferred.ownSession.derivation, "inferred-single-antigravity-descriptor", "the caller prints the derivation that was really used");
  const observed = build([own], { runner: "antigravity", derivation: "observed", reason: "x" }, own.sessionId);
  assert.notEqual(inferred.observationSha256, observed.observationSha256, "an inferred own session is not digest-equal to an observed one");

  const several = build([own, other]);
  assert.equal(several.receipt.status, "uncertain");
  assert.equal(several.ownSessionCode, "CLOSE-CLEANUP-OWN-SESSION-UNDERIVED");
  assert.equal(several.observation.ownSessionDerived, false);
  assert.deepEqual(several.ownSessionCandidates, [own.sessionId, other.sessionId].sort());
  for (const id of several.ownSessionCandidates) assert.ok(several.ownSessionHint.includes(id), several.ownSessionHint);
  assert.match(several.ownSessionHint, /session-cleanup\.mjs status/u);
  assert.match(several.ownSessionHint, /directly as a shell command/u, "the hint names the exact way the hook records the closing conversation");

  const foreignRunner = build([own, { sessionId: "codex-33333333", descriptorSha256: h("3"), status: "unavailable" }]);
  assert.equal(foreignRunner.receipt.status, "uncertain", "a non-Antigravity descriptor still counts as another session");
  assert.equal(foreignRunner.observation.excludedOwnSession.sessionId, own.sessionId);
  assert.equal(foreignRunner.ownSessionCode, null, "the own session is inferred, so what remains is the ordinary 'others remain' result");

  assert.equal(build([own], { ...agy, runner: "codex" }).ownSessionCode, "CLOSE-CLEANUP-OWN-SESSION-UNDERIVED", "only an Antigravity close infers");
  assert.equal(build([{ ...own, status: "live" }]).ownSessionCode, "CLOSE-CLEANUP-OWN-SESSION-UNDERIVED", "a descriptor that answers as live is not the still-running closing session");
  assert.equal(build([{ ...own, status: "not-live" }]).receipt.status, "uncertain");
  assert.equal(build([own], agy, own.sessionId).observation.ownSessionDerivation, "unavailable", "a derived own session leaves the observation as the caller reported it");
});

test("process: drive names the missing input, plans without writing, applies one step, writes the cleanup receipt itself and stops at a human gate", () => {
  const f = processFixture("drive", { stopAfterFreeze: true });
  const drive = (extra, status = 0) => f.invoke(["drive", "--root", f.root, "--lifecycle", f.lifecycle, "--actor", "PO", ...extra], status);
  const phaseNow = () => f.invoke(["inspect", "--root", f.root, "--lifecycle", f.lifecycle]).coordinator.phase;

  const missing = drive([]);
  assert.equal(missing.status, "inputs-missing");
  assert.deepEqual(missing.missing, ["evidence"]);
  assert.equal(missing.phase, "candidate-frozen");
  assert.equal(missing.chain.remaining[0].phase, "final-verify-green");

  // C29e T4: the coverage label is optional (earlier closes wrote none) but, when present, one of the closed words.
  const badCoveragePath = join(f.evidenceDirectory, "drive-verify-bad-coverage.json");
  writePrivateJsonAtomic(badCoveragePath, { schema: "pipeline.close-final-verification.v1", candidateOid: f.candidateOid, candidateTree: f.candidateTree, verifyStatus: "green", verifySha256: h("6"), securityStatus: "green", securitySha256: h("7"), securityCoverage: "all-passed" });
  assert.equal(drive(["--evidence", badCoveragePath], 2).code, "CLOSE-VERIFY");
  const verifyPath = join(f.evidenceDirectory, "drive-verify.json");
  writePrivateJsonAtomic(verifyPath, { schema: "pipeline.close-final-verification.v1", candidateOid: f.candidateOid, candidateTree: f.candidateTree, verifyStatus: "green", verifySha256: h("6"), securityStatus: "green", securitySha256: h("7"), securityCoverage: "empty-plan" });
  const planned = drive(["--evidence", verifyPath]);
  assert.equal(planned.status, "planned");
  assert.match(planned.planSha256, /^[0-9a-f]{64}$/u);
  assert.equal(phaseNow(), "candidate-frozen", "a planned step changes nothing");

  const applied = drive(["--evidence", verifyPath, "--apply"]);
  assert.equal(applied.status, "applied");
  assert.equal(applied.phaseAfter, "final-verify-green");
  assert.equal(applied.chainAfter.current, "final-verify-green");
  assert.equal(phaseNow(), "final-verify-green");

  const gate = drive([]);
  assert.equal(gate.status, "human-gate", "the first branch after a green Verify is the publication authorization");
  assert.equal(gate.step.phase, "publication-authorized");
  assert.equal(drive(["--authorized"], 2).code, "CLOSE-ARGS", "the driver has no way to pass the human's authorization");
  assert.equal(drive(["--phase", "promoted"], 2).code, "CLOSE-ORDER");

  const would = drive(["--phase", "cleanup-complete"]);
  assert.equal(would.status, "would-write-cleanup-receipt");
  assert.equal(existsSync(join(f.evidenceDirectory, "cleanup-receipt.json")), false, "a read-only drive writes no receipt");
  const cleaned = drive(["--phase", "cleanup-complete", "--apply"]);
  assert.equal(cleaned.status, "applied");
  assert.equal(cleaned.cleanupReceipt.status, "complete");
  assert.equal(cleaned.phaseAfter, "cleanup-complete");

  assert.equal(drive(["--apply"]).phaseAfter, "closed-local");
  const release = drive([]);
  assert.equal(release.status, "human-gate");
  assert.equal(release.step.phase, "release-eligible");
  rmSync(f.root, { recursive: true, force: true });
});

test("process: AC-264 drive lists every action with who, ends at the next human gate, and --dry-run reports feasibility without any write", () => {
  const f = processFixture("drivedry", { stopAfterFreeze: true });
  const drive = (extra, status = 0) => f.invoke(["drive", "--root", f.root, "--lifecycle", f.lifecycle, "--actor", "PO", ...extra], status);
  const phaseNow = () => f.invoke(["inspect", "--root", f.root, "--lifecycle", f.lifecycle]).coordinator.phase;

  const listed = drive([]);
  assert.equal(listed.actions.schema, "pipeline.close-coordinator.actions.v1");
  assert.equal(listed.actions.nextHumanGate, "publication-authorized");
  assert.match(listed.actions.resumeCommand, /drive --root .* --lifecycle /u);

  const dry = drive(["--dry-run"]);
  assert.equal(dry.status, "dry-run");
  assert.equal(dry.feasibility.state, "blocked");
  assert.equal(dry.feasibility.code, "CLOSE-INPUTS-MISSING");
  assert.deepEqual(dry.feasibility.missing, ["evidence"]);
  assert.equal(dry.actions.nextHumanGate, "publication-authorized");

  const refused = drive(["--dry-run", "--apply"], 2);
  assert.equal(refused.code, "CLOSE-ARGS");

  assert.equal(phaseNow(), "candidate-frozen", "a dry run changes nothing");
  const verifyPath = join(f.evidenceDirectory, "dry-verify.json");
  writePrivateJsonAtomic(verifyPath, { schema: "pipeline.close-final-verification.v1", candidateOid: f.candidateOid, candidateTree: f.candidateTree, verifyStatus: "green", verifySha256: h("6"), securityStatus: "green", securitySha256: h("7") });
  const readyStep = drive(["--dry-run", "--evidence", verifyPath]);
  assert.equal(readyStep.feasibility.state, "ready");
  assert.equal(phaseNow(), "candidate-frozen", "a ready dry run applies nothing");
  assert.equal(drive(["--evidence", verifyPath, "--apply"]).phaseAfter, "final-verify-green");
  const gate = drive(["--dry-run"]);
  assert.equal(gate.feasibility.state, "po-only");
  assert.equal(gate.feasibility.step, "publication-authorized");
  const cleanup = drive(["--dry-run", "--phase", "cleanup-complete"]);
  assert.equal(cleanup.feasibility.state, "ready");
  assert.equal(existsSync(join(f.evidenceDirectory, "cleanup-receipt.json")), false, "a dry run writes no receipt");
  assert.equal(phaseNow(), "final-verify-green");
  rmSync(f.root, { recursive: true, force: true });
});

test("process: AC-264 drive and --dry-run list materialize-push-threat-model before the Close commit only when the push gate requires approval and the file is missing", () => {
  const seen = {};
  const MANIFEST = "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\nphases:\n  - name: design\n    enabled: true\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n";
  processFixture("tmodel", {
    afterPrepared({ root }) {
      const lifecycle = "close-tmodel";
      const listing = (extra = []) => invoke(["drive", "--root", root, "--lifecycle", lifecycle, "--actor", "PO", ...extra]).actions.actions;
      const find = (list) => list.find((a) => a.id === "materialize-push-threat-model");
      seen.noGate = [find(listing()), find(listing(["--dry-run"]))];
      mkdirSync(join(root, ".claude"), { recursive: true });
      writeFileSync(join(root, ".claude", "pipeline.yaml"), MANIFEST);
      seen.missing = listing();
      seen.missingDry = listing(["--dry-run"]);
      seen.materialized = existsSync(join(root, "project", "push-threat-model.md"));
      mkdirSync(join(root, "project"), { recursive: true });
      writeFileSync(join(root, "project", "push-threat-model.md"), "# threat model\n");
      seen.present = [find(listing()), find(listing(["--dry-run"]))];
      rmSync(join(root, "project"), { recursive: true, force: true });
      rmSync(join(root, ".claude", "pipeline.yaml"), { force: true });
    },
  });
  assert.deepEqual(seen.noGate, [undefined, undefined], "no push gate configured: nothing is listed");
  for (const list of [seen.missing, seen.missingDry]) {
    const ids = list.map((a) => a.id);
    const entry = list.find((a) => a.id === "materialize-push-threat-model");
    assert.ok(entry, "the action is listed");
    assert.equal(entry.who, "agent");
    assert.equal(entry.commitWith, "project/push-threat-model.md");
    assert.match(entry.command, /pipeline-state\.mjs materialize-push-threat-model$/u);
    assert.ok(ids.indexOf("materialize-push-threat-model") < ids.indexOf("candidate-frozen"));
  }
  assert.deepEqual(seen.present, [undefined, undefined], "the file exists: nothing is listed");
  assert.equal(seen.materialized, false, "drive materializes nothing");
});

// D4a (candidate 19): the close refuses to start the Critic/audit step (feature-close-prepared) while an active push approval has no usable threat model.
const D4A_MANIFEST = "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\nphases:\n  - name: design\n    enabled: true\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n";
for (const [name, content, code] of [["missing", null, "PUSH-THREAT-MODEL-MISSING"], ["empty", "", "PUSH-THREAT-MODEL-EMPTY"]]) {
  test(`process: D4a feature-close-prepared is refused with ${code} while the push approval is active and the threat model is ${name}, and the refusal leaves no coordinator change`, () => {
    const seen = {};
    const result = processFixture(`d4a${name}`, {
      expectPreparedRefusal: code,
      beforePrepared({ root, lifecycle }) {
        writeFileSync(join(root, ".claude", "pipeline.yaml"), D4A_MANIFEST);
        if (content !== null) { mkdirSync(join(root, "project"), { recursive: true }); writeFileSync(join(root, "project", "push-threat-model.md"), content); }
        seen.phaseBefore = invoke(["drive", "--root", root, "--lifecycle", lifecycle, "--actor", "PO", "--dry-run"]).phase;
      },
    });
    assert.match(JSON.stringify(result.refused), /materialize-push-threat-model|default-push-threat-model/u, "the refusal names the repair");
    assert.match(JSON.stringify(result.refused), /project\/push-threat-model\.md/u);
    const after = invoke(["drive", "--root", result.root, "--lifecycle", result.lifecycle, "--actor", "PO", "--dry-run"]).phase;
    assert.equal(after, seen.phaseBefore, "a refused plan changes nothing");
    rmSync(result.root, { recursive: true, force: true });
  });
}

test("process: D4a a usable threat model, or no active push approval, lets the close reach feature-close-prepared exactly as before", () => {
  processFixture("d4aok", {
    beforePrepared({ root }) {
      writeFileSync(join(root, ".claude", "pipeline.yaml"), D4A_MANIFEST);
      mkdirSync(join(root, "project"), { recursive: true });
      writeFileSync(join(root, "project", "push-threat-model.md"), "# Threat model\n\nwhat the signature binds\n");
    },
    afterPrepared({ prepared, root }) {
      assert.ok(prepared.applied.nextAction.argv.includes("architecture-conforms"));
      rmSync(join(root, "project"), { recursive: true, force: true });
      rmSync(join(root, ".claude", "pipeline.yaml"), { force: true });
    },
  });
  processFixture("d4anogate", { afterPrepared({ prepared }) { assert.ok(prepared.applied.nextAction.argv.includes("architecture-conforms")); } });
});

test("process: AC-239 drive and --dry-run print qualityReadback, a missing row is an agent action before the freeze, and audit-index prints the index and writes nothing", () => {
  const seen = {};
  const status = (root) => spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8" }).stdout;
  processFixture("quality", {
    afterPrepared({ root }) {
      const lifecycle = "close-quality";
      const run = (args) => invoke([...args, "--root", root, "--lifecycle", lifecycle, ...(args[0] === "drive" ? ["--actor", "PO"] : [])]);
      const before = status(root);
      seen.drive = run(["drive"]);
      seen.dry = run(["drive", "--dry-run"]);
      mkdirSync(join(root, "evidence"), { recursive: true });
      writeFileSync(join(root, "evidence", "security-latest.v2.json"), "{}\n");
      writeFileSync(join(root, "evidence", "security-latest.v2.verdict.json"), "{}\n");
      seen.afterScan = run(["drive"]);
      rmSync(join(root, "evidence", "security-latest.v2.json"), { force: true });
      rmSync(join(root, "evidence", "security-latest.v2.verdict.json"), { force: true });
      seen.dirtyBefore = status(root);
      seen.index = run(["audit-index"]);
      seen.dirtyAfter = status(root);
      seen.cleanBefore = before;
    },
  });
  for (const out of [seen.drive, seen.dry]) {
    // QG-04 restatement (C20 G20-27, AC-108): the five original ids keep their order; the readback gained an appended sixth row, "journey-coverage".
    // QG-04 restatement (C30K K16): the readback gained an appended seventh row, "risk-trace" (report-only, unknown when the Spec cannot be read).
    // QG-04 restatement (candidate 32): the readback gained an appended eighth row, "readme-filled" (report-only hint).
    assert.deepEqual(out.qualityReadback.map((r) => r.id), ["security-scan", "adr-decision", "architecture-fitness", "critic-report-file", "handover-freshness", "journey-coverage", "risk-trace", "readme-filled"]);
    const scan = out.qualityReadback.find((r) => r.id === "security-scan");
    assert.equal(scan.status, "missing");
    const ids = out.actions.actions.map((a) => a.id);
    assert.ok(ids.includes("quality-security-scan"));
    assert.ok(ids.indexOf("quality-security-scan") < ids.indexOf("candidate-frozen"), "the quality action stands before the freeze");
    assert.match(out.actions.actions.find((a) => a.id === "quality-security-scan").command, /security-scan\.mjs/u);
  }
  assert.equal(seen.afterScan.qualityReadback.find((r) => r.id === "security-scan").status, "present");
  assert.equal(seen.afterScan.actions.actions.some((a) => a.id === "quality-security-scan"), false);
  assert.equal(seen.index.schema, "pipeline.close-audit-package-index.v1");
  assert.deepEqual(seen.index.entries.map((e) => e.id), ["prd", "spec", "plan", "verify-evidence", "critic-reports", "security-scan-evidence", "fitness-evidence", "push-threat-model"]);
  const prd = seen.index.entries.find((e) => e.id === "prd");
  assert.equal(prd.sha256, digest("# PRD\n"));
  assert.equal(seen.index.qualityRows.length, 8); // QG-04 restatement (C30K K16, candidate 32): the five original rows plus the appended journey-coverage, risk-trace and readme-filled rows
  assert.equal(seen.dirtyAfter, seen.dirtyBefore, "audit-index writes no file");
});

// AC-112 (candidate 31 lane L4, stage 1): the close injects the draft-state reader, so the adr-decision row of a real drive shows the state of a draft
// for a slug the design promised, matches an accepted record of the same slug by slug, and writes nothing.
test("process: AC-112 the adr-decision row shows the draft state of a promised slug and matches an accepted record by slug, report-only", () => {
  const seen = {};
  const status = (root) => spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8" }).stdout;
  processFixture("adrdraft", {
    afterPrepared({ root }) {
      const run = () => invoke(["drive", "--dry-run", "--root", root, "--lifecycle", "close-adrdraft", "--actor", "PO"]).qualityReadback.find((r) => r.id === "adr-decision");
      mkdirSync(join(root, "architecture", "map"), { recursive: true });
      writeFileSync(join(root, "architecture", "map", "index.md"), "# Map\n");
      writeFileSync(join(root, "architecture", "map", "storage.md"), ["---", "type: Governed Module", "id: storage", "responsibility: Keeps the data.", "nonResponsibilities: []", "ownedPaths:", "  - src/storage/**", "publicContracts:", "  - src/storage/index.mjs", "allowedDependencies: []", "authorityEffects: []", "verificationEntryPoints:", "  - tests/storage.test.mjs", "adrReferences:", "  - docs/adr/0003-storage.md", "---", "", "# Module: storage", ""].join("\n"));
      seen.noDraft = run();
      const created = spawnSync(process.execPath, [fileURLToPath(new URL("./create-adr.mjs", import.meta.url)), "--root", root, "--slug", "storage", "--title", "Storage"], { encoding: "utf8", env: childEnv() });
      assert.equal(created.status, 0, created.stderr || created.stdout);
      seen.beforeDraftStatus = status(root);
      seen.draft = run();
      seen.afterDraftStatus = status(root);
      writeFileSync(join(root, "docs", "adr", "0001-storage.md"), "# Storage\n");
      writeFileSync(join(root, "docs", "adr", "0001-storage.json"), `${JSON.stringify({ id: "0001-storage", status: "accepted" })}\n`);
      seen.accepted = run();
    },
  });
  assert.equal(seen.noDraft.status, "missing", JSON.stringify(seen.noDraft));
  assert.match(seen.noDraft.remedy, /create-adr\.mjs --root <root> --slug storage --title "Storage"/u);
  assert.equal(seen.draft.status, "missing");
  assert.match(seen.draft.evidence, /drafts: docs\/adr\/draft-storage\.md: unbound/u);
  assert.doesNotMatch(seen.draft.remedy, /--slug storage --title/u);
  assert.equal(seen.afterDraftStatus, seen.beforeDraftStatus, "the readback writes no file");
  assert.equal(seen.accepted.status, "present", JSON.stringify(seen.accepted));
  assert.match(seen.accepted.evidence, /docs\/adr\/0003-storage\.md: exists as docs\/adr\/0001-storage\.md/u);
});

test("process: authorization, failed publication, exact readback and cleanup stay distinct", () => {
  const fixture = processFixture("delivery");
  const authorizationPath = join(fixture.evidenceDirectory, "publication-authorization.json");
  writePrivateJsonAtomic(authorizationPath, {
    schema: "pipeline.close-publication-authorization.v1",
    candidateOid: fixture.candidateOid,
    candidateTree: fixture.candidateTree,
    channel: "neutral-public",
    destinationDigest: h("9"),
    authorizedBy: "PO",
    authorizedAt: "2026-07-29T12:00:00.000Z",
  });
  const withoutAuthorization = invoke([
    "plan-transition", "--root", fixture.root, "--lifecycle", fixture.lifecycle,
    "--actor", "PO", "--phase", "publication-authorized",
    "--evidence", authorizationPath,
  ], 2);
  assert.equal(withoutAuthorization.code, "CLOSE-AUTHORIZATION");
  fixture.transition("publication-authorized", ["--evidence", authorizationPath, "--authorized"]);
  const afterFailedPush = invoke([
    "inspect", "--root", fixture.root, "--lifecycle", fixture.lifecycle,
  ]);
  assert.equal(afterFailedPush.coordinator.phase, "publication-authorized");

  const publicationPath = join(fixture.evidenceDirectory, "publication.json");
  writePrivateJsonAtomic(publicationPath, executorReceipt(fixture.candidateOid, fixture.candidateTree));
  fixture.transition("published", ["--publication", publicationPath]);
  const readbackPath = join(fixture.evidenceDirectory, "readback.json");
  writePrivateJsonAtomic(readbackPath, executorReceipt(fixture.candidateOid, fixture.candidateTree, "refs/heads/other"));
  const mismatch = invoke([
    "plan-transition", "--root", fixture.root, "--lifecycle", fixture.lifecycle,
    "--actor", "PO", "--phase", "readback-confirmed",
    "--publication", readbackPath,
  ], 2);
  assert.equal(mismatch.code, "CLOSE-PUBLICATION");
  writeFileSync(readbackPath, `${JSON.stringify(executorReceipt(fixture.candidateOid, fixture.candidateTree), null, 2)}\n`, { mode: 0o600 });
  fixture.transition("readback-confirmed", ["--publication", readbackPath]);
  const cleanupPath = join(fixture.evidenceDirectory, "cleanup.json");
  writePrivateJsonAtomic(cleanupPath, {
    schema: "pipeline.close-cleanup-receipt.v1",
    status: "complete",
    evidenceDigest: h("c"),
    candidateOid: fixture.candidateOid,
    candidateTree: fixture.candidateTree,
  });
  fixture.transition("cleanup-complete", ["--evidence", cleanupPath]);
  fixture.transition("delivered");
  const inspected = invoke([
    "inspect", "--root", fixture.root, "--lifecycle", fixture.lifecycle,
  ]);
  assert.equal(inspected.coordinator.phase, "delivered");
  rmSync(fixture.root, { recursive: true, force: true });
});

// C30K-K15 (AC-112 binding, stage 1): the coordinator no longer drops the gaps of collectAuditProofs. The audit route has no unit seam (it needs a registered package, a Critic/Verify lifecycle
// and a candidate; the existing audit-lifecycle suite does not reach the gap path), so this pins the hand-over at the source and the behaviour it hands over to is pinned in lib/audit-bundle.test.mjs against the same helper.
test("C30K-K15: the close hands the gaps of collectAuditProofs on as the audit evidence input key approvalGaps", () => {
  const source = readFileSync(fileURLToPath(new URL("./close-coordinator.mjs", import.meta.url)), "utf8");
  assert.match(source, /import \{[^}]*auditApprovalGaps[^}]*collectAuditProofs[^}]*\} from "\.\.\/lib\/audit-proof-collection\.mjs"/u, "the one mapping of a collector gap to an item shape is imported, not re-written here");
  assert.match(source, /const approvalGaps = auditApprovalGaps\(collectedProofs\);\s*\n\s*if \(approvalGaps\.length > 0\) options\.evidence = \{ \.\.\.\(options\.evidence \?\? \{\}\), approvalGaps \};/u);
  assert.equal(source.indexOf("auditApprovalGaps(collectedProofs)") < source.indexOf("planFeatureCloseAudit(options)"), true, "the gaps are on the options before the audit plan reads them");
  // the second collection (with the Critic acknowledgement's packet) hands on a gap it adds, and re-plans when the gap list grew even if the proofs did not
  assert.match(source, /const acknowledgementGaps = auditApprovalGaps\(withAcknowledgement\);[^\n]*\n\s*const gapsGrew = acknowledgementGaps\.length > approvalGaps\.length;\s*\n\s*if \(gapsGrew\) options\.evidence = \{ \.\.\.\(options\.evidence \?\? \{\}\), approvalGaps: acknowledgementGaps \};\s*\n\s*if \(withAcknowledgement\.proofs\.length > \(options\.proofs\?\.length \?\? 0\) \|\| gapsGrew\) \{/u);
});

test("C54: dated-spec-folder Result split aligns future bootstraps and passes close-coordinator audit without a new commit", async (t) => {
  const { resultBootstrapManifestPath, resultBootstrapPath } = await import("./pipeline-state-c34-6.mjs");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "c54-dated-result-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const featureId = "sample-dated";
  const prdPath = `specs/2026-10-26-${featureId}/prd_${featureId}.md`;
  mkdirSync(join(dir, `specs/2026-10-26-${featureId}`), { recursive: true });
  writeFileSync(join(dir, prdPath), "# PRD\n");
  // Without a registered feature package manifest, resultBootstrapPath keeps the PRD folder.
  assert.equal(resultBootstrapPath(dir, prdPath, featureId), `specs/2026-10-26-${featureId}/result.md`);
  assert.equal(resultBootstrapManifestPath(dir, prdPath, featureId), `specs/2026-10-26-${featureId}/lifecycle.json`);
  // Once specs/<featureId>/lifecycle.json registers the dated PRD and specs/<featureId>/result.md, future bootstraps align to specs/<featureId>/result.md.
  mkdirSync(join(dir, `specs/${featureId}`), { recursive: true });
  writeFileSync(join(dir, `specs/${featureId}/result.md`), "# Stub\n");
  writeFileSync(join(dir, `specs/${featureId}/lifecycle.json`), JSON.stringify({
    schema: "pipeline.feature-package.v1",
    feature: { id: featureId, rigor: 1 },
    state: "implementing",
    artifacts: [
      { class: "prd", path: prdPath, sha256: h("1"), authority: true, mutability: "mutable", retention: "active" },
      { class: "result", path: `specs/${featureId}/result.md`, sha256: h("2"), authority: false, mutability: "immutable", retention: "active" },
    ],
    candidate: null,
    supersedes: null,
  }));
  assert.equal(resultBootstrapManifestPath(dir, prdPath, featureId), `specs/${featureId}/lifecycle.json`);
  assert.equal(resultBootstrapPath(dir, prdPath, featureId), `specs/${featureId}/result.md`);
  // Two-argument legacy callers remain unchanged.
  assert.equal(resultBootstrapPath(dir, prdPath), `specs/2026-10-26-${featureId}/result.md`);
  // Coordinator passes authoritativeResult on the dated-folder stub split before calling planFeatureCloseAudit.
  const coordSource = readFileSync(fileURLToPath(new URL("./close-coordinator.mjs", import.meta.url)), "utf8");
  assert.match(coordSource, /options\.authoritativeResult = \{ path: continuityResult\.path, sha256: observed\.authority\.implementationResultSha256 \};/u);
  assert.ok(coordSource.indexOf("options.authoritativeResult =") < coordSource.indexOf("let auditPlan = await planFeatureCloseAudit(options);"));
});

// C71-P (W-T10, AC-264): one CLOSE-ARGS refusal names every missing or invalid flag with its form and ends in the usage line of the called subcommand only.
test("C71-P: a close-coordinator argument refusal names every missing and invalid flag at once with the usage line of that subcommand", () => {
  const cases = [
    [["inspect"], "CLOSE-ARGS", ["--root <repository-root> is missing", "--lifecycle <id: 1-100 letters, digits, . _ -> is missing"], "close-coordinator.mjs inspect --root"],
    [["inspect", "--root", "r", "--lifecycle", "not a valid id!"], "CLOSE-ARGS", ["--lifecycle <id: 1-100 letters, digits, . _ -> is invalid (got \"not a valid id!\")"], "close-coordinator.mjs inspect --root"],
    [["drive"], "CLOSE-ARGS", ["--root <repository-root> is missing", "--lifecycle <id> is missing", "--actor <name> is missing"], "close-coordinator.mjs drive --root"],
    [["drive", "--bogus", "x", "--apply", "--apply"], "CLOSE-ARGS", ["unknown flag --bogus", "--apply is given twice", "--root <repository-root> is missing", "--actor <name> is missing"], "close-coordinator.mjs drive --root"],
    [["critic-standing", "--packet", "xyz"], "CLOSE-ARGS", ["--root <repository-root> is missing", "--packet <32-hex packet id> is invalid (got \"xyz\")"], "close-coordinator.mjs critic-standing --root <repository-root> --packet <32-hex packet id>"],
    [["plan-transition"], "CLOSE-ARGS", ["--root <repository-root> is missing", "--lifecycle <id> is missing", "--actor <name> is missing", "--phase <phase> is missing"], "close-coordinator.mjs plan-transition --root"],
    [["plan-start", "--close-intent", "forever"], "CLOSE-INTENT", ["--root <repository-root> is missing", "--actor <name> is missing", "--close-intent <durable-stop|runtime-transfer> is invalid (got \"forever\")"], "close-coordinator.mjs plan-start --root"],
  ];
  for (const [argv, code, findings, usage] of cases) {
    const refused = invoke(argv, 2);
    assert.equal(refused.code, code, argv.join(" "));
    for (const finding of findings) assert.ok(refused.message.includes(finding), `${argv.join(" ")}: ${finding} in ${refused.message}`);
    assert.ok(refused.message.includes(`; usage: ${usage}`), `${argv.join(" ")}: the usage line of the called subcommand`);
    assert.equal(refused.message.includes("close-coordinator.mjs --help"), false, "only the called subcommand's usage line");
  }
  // a mutually exclusive pair keeps its own refusal, and a correct argument set is not refused by the argument check
  assert.equal(invoke(["next", "candidate-frozen"]).phase, "candidate-frozen");
});

// C72 W5-B item 4 (B22, AC-264 closest accepted criterion): the close coordinator's critic-addenda derivation on a repository where a slice is covered TWICE, by the first (passed) round's own reviewed range
// and, through the registered course chain, by the course's last round. The binding rule accepts both receipts; W4-K4's preferOwnRangeCover picks the round whose own range holds the commit. The fixture is the
// real chain (attested records, preflight, admission, finalizer, lineage), reduced from lib/pins/close-coordinator-refuses-a-required-critic-without-evidence.test.mjs, whose helpers are not importable.
const B22_FEATURE = "held-feature", B22_SPEC = `specs/${B22_FEATURE}/spec.md`, B22_COURSE = "specs/feature/slice-queue.json";
const B22_GUARDRAILS = [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"];
const b22Env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }; delete b22Env.NODE_TEST_CONTEXT;
const b22Git = (root, args) => { const r = spawnSync("git", ["-c", "user.name=pin", "-c", "user.email=pin@example.invalid", ...args], { cwd: root, encoding: "utf8", shell: false, env: b22Env }); assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
const b22Put = (root, path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const b22Commit = (root, paths, message) => { b22Git(root, ["add", "-f", "--", ...paths]); b22Git(root, ["commit", "-qm", message]); return b22Git(root, ["rev-parse", "HEAD"]); };
const b22Cli = (script, args) => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], { encoding: "utf8", shell: false, env: b22Env });
  const text = (r.stdout.trim() !== "" ? r.stdout : r.stderr).trim();
  let body = null; try { body = JSON.parse(text.split("\n")[0]); } catch { /* a plain-text refusal */ }
  return { status: r.status, body, text };
};
const b22Required = () => ({ schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" });
const b22Packet = (round) => `a${(round + 9).toString(16)}`.repeat(16);
async function b22Course(label, slices) {
  const { produceCriticDiagnostic } = await import("../lib/critic-diagnostic-producer.mjs");
  const { addCriticDeltaRequest } = await import("../lib/feature-package-registration.mjs");
  const { admitSessionCriticReview, finalizeSessionCriticReview } = await import("./session-critic-finalizer.mjs");
  const { parseCriticDispatchPreflightArgs } = await import("./critic-dispatch-preflight.mjs");
  const { SLICE_QUEUE_SCHEMA } = await import("../lib/slice-queue.mjs");
  const root = mkdtempSync(join(tmpdir(), `b22-${label}-`));
  b22Git(root, ["init", "-q", "-b", "main"]);
  b22Put(root, ".claude/pipeline.yaml", "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: standing-approved\n");
  b22Put(root, "governance/guidelines/review.md", "Review changed code.\n");
  b22Put(root, "governance/policies/checklist.md", "- verify\n");
  b22Put(root, ".gitignore", "/project/pipeline-state.json\n/.claude/pipeline-state.json\n/scratch/\n/evidence/*-targeted-*.log\n");
  b22Put(root, "project/pipeline.json", JSON.stringify({ handover: "docs/state.md", criticFindingRecordPaths: ["docs/findings.md"] }, null, 2));
  b22Put(root, "docs/state.md", "state v1\n"); b22Put(root, "docs/findings.md", "findings quoted here\n");
  b22Put(root, "pipeline.user.yaml", "gates:\n  human_approval: chat\n");
  b22Put(root, "evidence/close.txt", "closed resources\n"); // the dispatch-record writer needs the folder
  // The closing feature's State (gitignored), as the existing close pins build it: critic-addenda reads the active feature and its delivery course.
  const closing = { prd: "specs/feature/prd.md", spec: "specs/feature/spec.md", result: "specs/feature/result.md" };
  for (const [key, path] of Object.entries(closing)) b22Put(root, path, `# ${key}\n`);
  const prdSha256 = digest(readFileSync(join(root, closing.prd))), specSha256 = digest(readFileSync(join(root, closing.spec))), resultBound = { path: closing.result, sha256: digest(readFileSync(join(root, closing.result))) };
  const planSubmission = { schema: PLAN_SUBMISSION_SCHEMA, featureId: "feature", planPath: closing.prd, planSha256: prdSha256, specPath: closing.spec, specSha256, profile: "mini", profileSha256: "a".repeat(64), submittedBy: "fixture", submittedAt: "2026-10-24T00:00:00.000Z" };
  b22Put(root, ".claude/pipeline-state.json", `${JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "feature", planPath: closing.prd, phase: "implementation" }, planSubmission, planApproved: true,
    planApproval: { schema: CURRENT_APPROVAL_SCHEMA, approvedBy: "fixture", approvedAt: "2026-10-24T00:01:00.000Z", submissionSha256: sha256CanonicalJson(planSubmission), profileSha256: "a".repeat(64),
      poGateAuthority: { schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: "b".repeat(64), runtimeSha256: "c".repeat(64), receiptSha256: "d".repeat(64), repositoryFingerprint: "e".repeat(64), planPath: closing.prd, planSha256: prdSha256, specPath: closing.spec, specSha256 },
      priorInvalidationSha256: null, designApprovalBinding: null, designApproval: null },
    continuity: { revision: 7, authority: { prd: { path: closing.prd, sha256: prdSha256 }, spec: { path: closing.spec, sha256: specSha256 }, result: resultBound }, queueHead: { nextAction: "close", dispatch: null }, blocker: null, decisionTxn: null } }, null, 2)}\n`);
  b22Put(root, B22_COURSE, `${JSON.stringify({ schema: SLICE_QUEUE_SCHEMA, feature: "feature", slices: slices.map((id) => ({ id, title: `slice ${id}`, state: "ready", dependsOn: [], writeScope: [`src/${id}.mjs`], readScope: [], tier: "implementor", commitMode: "host-commit", loadClass: "light" })) }, null, 2)}\n`);
  b22Commit(root, ["."], "base");
  const prefix = `specs/${B22_FEATURE}`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  b22Put(root, B22_SPEC, "# Complete behavior\nAC-1: deliver complete behavior\n");
  b22Put(root, unitPath, JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one complete behavior", specPath: B22_SPEC, logicalWorkIds: ["scope-one", "scope-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: b22Git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
  const sha = (path) => digest(readFileSync(join(root, path)));
  const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
    const path = `${prefix}/${rel}`; b22Put(root, path, `${klass}\n`); return { class: klass, path, sha256: sha(path), authority, mutability, retention };
  });
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id: B22_FEATURE, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
    { class: "spec", path: B22_SPEC, sha256: sha(B22_SPEC), authority: true, mutability: "mutable", retention: "active" },
    { class: "design", path: unitPath, sha256: sha(unitPath), authority: false, mutability: "immutable", retention: "retain" }, ...topo] };
  b22Put(root, manifestPath, JSON.stringify(manifest));
  const genesis = b22Commit(root, [prefix], "declare feature review unit");
  const sliceCommits = {};
  for (const id of slices) {
    b22Put(root, `src/${id}.mjs`, `export const ${id.replaceAll("-", "_")} = 1;\n`);
    sliceCommits[id] = b22Commit(root, [`src/${id}.mjs`], `feat(x): ${id}\n\nAI-Assisted: true\nDispatch: ${id} (goldfish)`);
    b22Put(root, `scratch/briefing-${id}.md`, `<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify({ schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: id, candidateCommit: b22Git(root, ["rev-parse", `${sliceCommits[id]}^`]), runner: "claude", role: "pipeline-core:goldfish-deep", agentType: "goldfish-deep", model: "sonnet", effort: "high", rulesetSha: "0.7.0+claude.20261031060558.62b553e", allowedPaths: [`src/${id}.mjs`], criticDecision: b22Required() })}\n-->\n`);
    b22Put(root, `scratch/handback-${id}.txt`, `Slice ${id} delivered; host committed.\n`);
    b22Put(root, `evidence/${id}-red-evidence.txt`, "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError [ERR_ASSERTION]: expected behavior\n--- stderr ---\n");
    b22Put(root, `scratch/attested-${id}.json`, `${JSON.stringify({ schema: "pipeline.dispatch-attested-request.v1", briefingPath: `scratch/briefing-${id}.md`, handbackPath: `scratch/handback-${id}.txt`, commits: [sliceCommits[id]] }, null, 2)}\n`);
    const written = b22Cli("./dispatch-record-write.mjs", ["--repo-root", root, "--attested-request", `scratch/attested-${id}.json`]);
    assert.equal(written.status, 0, `attested record ${id}: ${written.text}`);
  }
  b22Put(root, B22_SPEC, "# Complete behavior\nAC-1: deliver complete behavior\nImplemented behavior.\n");
  manifest.artifacts[0].sha256 = sha(B22_SPEC);
  b22Put(root, manifestPath, JSON.stringify(manifest));
  let head = b22Commit(root, [B22_SPEC, manifestPath, ...slices.map((id) => `evidence/dispatch-record-${id}.json`)], "integrate feature behavior and persist the slice records");
  // Two passed rounds: round 1 is the full round whose own range holds every slice commit; round 2 is the delta round of the correction, the LAST round of the course chain.
  const packets = [], candidates = [];
  let previousCandidate = head;
  for (const n of [1, 2]) {
    const tag = `r${n}`, packetId = b22Packet(n);
    let candidate = head;
    if (n > 1) { b22Put(root, `src/fix${n}.mjs`, `export const fix${n} = ${n};\n`); b22Put(root, "docs/state.md", `state v${n}\n`); candidate = b22Commit(root, [`src/fix${n}.mjs`, "docs/state.md"], `fix: round ${n} correction`); }
    const manifestFile = JSON.parse(readFileSync(join(root, manifestPath), "utf8"));
    const logPath = `${prefix}/evidence/targeted-${tag}.log`, diagnosticPath = `${prefix}/evidence/diagnostic-${tag}.json`, capturedPath = `evidence/${B22_FEATURE}-targeted-${tag}.log`;
    const produced = produceCriticDiagnostic({ root, candidate, specPath: B22_SPEC, guardrailPaths: B22_GUARDRAILS, command: [process.execPath, "-e", "process.exit(0)"], logPath: capturedPath });
    b22Put(root, logPath, readFileSync(join(root, capturedPath))); produced.targeted.log.path = logPath; b22Put(root, diagnosticPath, JSON.stringify(produced));
    for (const path of [logPath, diagnosticPath]) manifestFile.artifacts.push({ class: "candidate-evidence", path, sha256: sha(path), authority: false, mutability: "immutable", retention: "retain" });
    writeFileSync(join(root, manifestPath), JSON.stringify(manifestFile));
    let registration = b22Commit(root, [manifestPath, logPath, diagnosticPath], `register the ${tag} diagnostic`);
    let deltaRequestPath = null;
    if (n > 1) {
      const base = { changedBehaviorClaims: ["fix-2"], coordinatorImpactConfirmed: true, trustBoundaryChanged: false, impactAmbiguous: false };
      b22Put(root, "scratch/delta-input.json", JSON.stringify({ ...base, pathInvariantMap: { "placeholder.mjs": ["inv-one"] } }));
      const first = addCriticDeltaRequest({ root, inputPath: "scratch/delta-input.json" });
      assert.equal(first.code, "FPR-DELTA-MAP", JSON.stringify(first));
      b22Put(root, "scratch/delta-input.json", JSON.stringify({ ...base, pathInvariantMap: Object.fromEntries(first.changedPaths.map((path) => [path, ["inv-one"]])) }));
      const added = addCriticDeltaRequest({ root, inputPath: "scratch/delta-input.json" });
      assert.equal(added.status, "delta-request-added", JSON.stringify(added));
      registration = b22Commit(root, added.commitPaths, "register the delta request"); deltaRequestPath = added.deltaRequestPath;
    }
    const base = n === 1 ? genesis : previousCandidate;
    let bindingsPath = null;
    if (n > 1) { bindingsPath = `scratch/bindings-${tag}.json`; const derived = b22Cli("./critic-correction-input-bindings.mjs", ["derive", "--root", root, "--base", base, "--head", candidate, "--out", bindingsPath]); assert.equal(derived.status, 0, derived.text); }
    const argv = ["--root", root, "--base", base, "--candidate", candidate, "--spec", B22_SPEC, "--evidence", diagnosticPath, "--registration-commit", registration,
      ...(deltaRequestPath === null ? [] : ["--delta-request", deltaRequestPath]), ...(bindingsPath === null ? [] : ["--correction-input-bindings", bindingsPath])];
    const preflight = b22Cli("./critic-dispatch-preflight.mjs", argv);
    assert.equal(preflight.body?.status, "packet-ready", `preflight ${tag}: ${preflight.text}`);
    const taskId = `critic-round-${n}`;
    b22Put(root, `evidence/dispatch-record-${taskId}.json`, JSON.stringify({ schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [candidate], candidateCommit: candidate, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: [B22_SPEC] }, criticRequired: b22Required() }));
    const request = { preflightInput: parseCriticDispatchPreflightArgs(argv), taskId, projectId: "pipeline", sessionId: `session-${n}`, packetId,
      route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" },
      verdict: { deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "candidate evidence inspected", briefing_violations: [], findings: [], pass: true } };
    admitSessionCriticReview(request, {});
    const finalized = finalizeSessionCriticReview(request, { readOriginalSourceReturnFn: (q) => ({ schema: "pipeline.session-critic-source-return.v1", issuer: "source", packetId: q.packetId, packetDigest: q.packetDigest, claimant: q.claimant, sessionId: q.sessionId, verdictSha256: q.verdictSha256, issuedAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 60000 }) });
    assert.equal(finalized.status, "completed", `finalize ${tag}: ${JSON.stringify(finalized)}`);
    head = b22Commit(root, finalized.lineage.commitPaths, `register lineage of round ${n}`);
    previousCandidate = candidate; packets.push(packetId); candidates.push(candidate);
  }
  return { root, packets, candidates, sliceCommits };
}

test("C72 W5-B B22: a slice covered by the first round's own range AND by the course's last round gets its addendum bound to the first round; an addendum whose receipt is not consumed and task-bound is refused", async () => {
  const fx = await b22Course("split", ["TASK-ONE", "TASK-TWO"]);
  try {
    const { root, packets, candidates } = fx;
    const head = b22Git(root, ["rev-parse", "HEAD"]);
    // The premise, asked of the same binding rule the derivation asks (close-coordinator.mjs, deriveCriticAddenda): the first round binds TASK-ONE by its own range, and the last round binds it too through the registered course chain.
    const { criticAddendumBindingFinding } = await import("./check-critic-skip-coverage.mjs");
    const { canonicalJson, readConsumedCandidateReceipt } = await import("./critic-packet-preflight.mjs");
    const { CRITIC_DISPOSITION_ADDENDUM_SCHEMA } = await import("../lib/critic-disposition-addendum.mjs");
    const { CRITIC_EVIDENCE_SCHEMA } = await import("../lib/critic-skip-decision.mjs");
    const controlRoot = join(root, b22Git(root, ["rev-parse", "--git-common-dir"]), "agent-pipeline", "critic-packets");
    const recordPath = "evidence/dispatch-record-TASK-ONE.json", recordBytes = readFileSync(join(root, recordPath)), record = JSON.parse(recordBytes.toString("utf8"));
    const draftFor = (index) => ({ schema: CRITIC_DISPOSITION_ADDENDUM_SCHEMA, recordPath, recordSha256: digest(recordBytes), taskId: "TASK-ONE", candidateCommit: record.candidateCommit, reviewCandidateCommit: candidates[index],
      criticPacketId: packets[index], criticReceiptSha256: digest(canonicalJson(readConsumedCandidateReceipt({ controlRoot, packetId: packets[index] }).receipt)),
      criticEvidence: { schema: CRITIC_EVIDENCE_SCHEMA, taskId: "TASK-ONE", candidateCommit: record.candidateCommit, path: recordPath, sha256: digest(recordBytes) } });
    const finding = (index, options) => criticAddendumBindingFinding({ root, addendum: draftFor(index), record, recordBytes, ...(options === undefined ? {} : { options }) });
    assert.equal(finding(0), null, "the first round binds the slice");
    assert.equal(finding(1), null, "the last round binds it too, through the course chain: two covers");
    assert.equal(finding(0, { readCourseHistory: () => null }), null, "the first round holds the commit in its own reviewed range");
    assert.equal(typeof finding(1, { readCourseHistory: () => null }), "string", "the last round does not: only the first round decides");
    const first = b22Cli("./close-coordinator.mjs", ["critic-addenda", "--root", root]);
    assert.equal(first.status, 0, first.text);
    assert.equal(first.body.status, "written", `the double cover is not ambiguous: ${first.text}`);
    assert.equal(b22Git(root, ["rev-parse", "HEAD"]), head, "the verb commits nothing");
    const addenda = first.body.commitPaths.filter((path) => /^evidence\/dispatch-critic-addendum-/u.test(path));
    assert.deepEqual(addenda, ["evidence/dispatch-critic-addendum-TASK-ONE.json", "evidence/dispatch-critic-addendum-TASK-TWO.json"], first.text);
    for (const path of addenda) {
      const addendum = JSON.parse(readFileSync(join(root, path), "utf8"));
      assert.equal(addendum.criticPacketId, packets[0], `${addendum.taskId}: bound to the round whose own range holds the slice, not to the last round (${packets[1]})`);
      assert.equal(addendum.candidateCommit, fx.sliceCommits[addendum.taskId]);
    }
    // The writer verifies the binding again: a hand-authored addendum naming a receipt that is not consumed (an unknown packet, or the right packet with another receipt digest) is refused and writes nothing.
    const original = JSON.parse(readFileSync(join(root, addenda[0]), "utf8"));
    for (const [label, change] of [["a packet that was never consumed", { criticPacketId: "f".repeat(32) }], ["another receipt digest", { criticReceiptSha256: "0".repeat(64) }]]) {
      rmSync(join(root, addenda[0]), { force: true }); b22Put(root, "scratch/addendum-request.json", `${JSON.stringify({ ...original, ...change }, null, 2)}\n`);
      const refused = b22Cli("./dispatch-record-write.mjs", ["--repo-root", root, "--critic-addendum", "scratch/addendum-request.json"]);
      assert.notEqual(refused.status, 0, `${label}: ${refused.text}`);
      assert.match(refused.text, /addendum-unbound|not bound by a consumed/u, `${label}: refused for its binding: ${refused.text}`);
      assert.equal(existsSync(join(root, addenda[0])), false, `${label}: nothing was written`);
    }
    // Positive control: the unchanged request is accepted by the same verb, so the refusals above are about the binding and nothing else.
    b22Put(root, "scratch/addendum-request.json", `${JSON.stringify(original, null, 2)}\n`);
    const accepted = b22Cli("./dispatch-record-write.mjs", ["--repo-root", root, "--critic-addendum", "scratch/addendum-request.json"]);
    assert.equal(accepted.status, 0, accepted.text);
    assert.equal(existsSync(join(root, addenda[0])), true, "the bound addendum is written");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C110-B2: deriveCriticAddenda with onlyPacketId+ownRangeOnly never writes course-chain addenda for earlier rounds and writes only the current round's own-range slices", async () => {
  const { deriveCriticAddenda } = await import("./close-coordinator-support.mjs");
  const fx = await b22Course("c110-b2", ["TASK-ONE", "TASK-TWO"]);
  try {
    const { root, packets } = fx;
    // R2 covers TASK-ONE/TASK-TWO only via course-chain, NOT in R2's own range: ownRangeOnly+onlyPacketId must write NOTHING.
    const r2Own = deriveCriticAddenda(root, ["TASK-ONE", "TASK-TWO"], { failOnWriteError: false, onlyPacketId: packets[1], ownRangeOnly: true });
    assert.deepEqual(r2Own, { written: [], commitPaths: [] }, "R2 ownRangeOnly must never bind R1 slices via course chain");
    assert.equal(existsSync(join(root, "evidence/dispatch-critic-addendum-TASK-ONE.json")), false);
    // Contrast: without ownRangeOnly, R2 WOULD bind them via course chain (proving ownRangeOnly is what prevents premature stale binding).
    const r2Chain = deriveCriticAddenda(root, ["TASK-ONE", "TASK-TWO"], { failOnWriteError: false, onlyPacketId: packets[1], ownRangeOnly: false });
    assert.equal(r2Chain.written.length, 2, "without ownRangeOnly, R2 course-chain covers both slices");
    assert.equal(r2Chain.written[0].criticPacketId, packets[1]);
    for (const p of r2Chain.commitPaths) rmSync(join(root, p), { force: true });
    // Positive own-range check: R1's own range holds TASK-ONE and TASK-TWO, so onlyPacketId=R1 + ownRangeOnly=true writes both bound to R1.
    const r1Own = deriveCriticAddenda(root, ["TASK-ONE", "TASK-TWO"], { failOnWriteError: false, onlyPacketId: packets[0], ownRangeOnly: true });
    assert.equal(r1Own.written.length, 2);
    assert.deepEqual(r1Own.written.map((w) => w.criticPacketId), [packets[0], packets[0]]);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C73 S8 (AC-264, greenfield 2026-11-30 E1): the CLOSE-CLEANUP stop names its exact ordered commands (plugin script path, real root and lifecycle id,
// the flags each script takes) instead of `<repository-root>` / `<id>` placeholders; <operator> and <reason> stay placeholders (EL-36: never fill --by).
const E1_SCRIPTS = "/plugin/scripts", E1_ROOT = "/work/project", E1_LIFECYCLE = "onboarding-abc-close", E1_SHA = "a".repeat(64);
const e1Text = (listing, extra = {}) => closeCleanupStopText({ scripts: E1_SCRIPTS, root: E1_ROOT, lifecycle: E1_LIFECYCLE, status: "uncertain", runner: "codex", ownSessionId: "codex-own", listing, ...extra });
test("C73 S8 E1: the stop names write-cleanup-receipt with the real root and lifecycle id and the rerun, in that order, with no placeholder left", () => {
  const text = e1Text({ candidates: [], refusals: [] });
  assert.match(text, /the cleanup status is "uncertain"/u);
  const receipt = `node ${E1_SCRIPTS}/close-coordinator.mjs write-cleanup-receipt --root ${E1_ROOT} --lifecycle ${E1_LIFECYCLE}`;
  assert.ok(text.includes(receipt), text);
  assert.ok(text.indexOf(receipt) < text.search(/rerun the identical command/u), "the receipt comes before the rerun");
  assert.doesNotMatch(text, /<repository-root>|<id>/u);
  assert.doesNotMatch(text, /archive-orphan/u, "no descriptor remains, so nothing is archived");
});
test("C73 S8 E1: other descriptors are listed in the stop: an orphan of this runner gets its exact archive line, a live one and another runner's orphan never do, the closing session's own is left out", () => {
  const archive = (id) => `node ${E1_SCRIPTS}/session-cleanup.mjs archive-orphan --repo ${E1_ROOT} --session-descriptor ${id} --expected-descriptor-sha256 ${E1_SHA} --by "<operator>" --reason "<reason>"`;
  const text = e1Text({
    candidates: [{ sessionId: "codex-orphan-1", descriptorSha256: E1_SHA, ownerStatus: "unavailable" }, { sessionId: "claude-orphan-2", descriptorSha256: E1_SHA, ownerStatus: "unavailable" }],
    refusals: [{ sessionId: "codex-live-3", descriptorSha256: E1_SHA, ownerStatus: "live", code: "WT-ORPHAN-ARCHIVE-OWNER-OBSERVABLE" }, { sessionId: "codex-own", descriptorSha256: E1_SHA, code: "WT-ORPHAN-ARCHIVE-OWN-SESSION" }],
  });
  assert.ok(text.includes(archive("codex-orphan-1")), text);
  assert.ok(text.indexOf(archive("codex-orphan-1")) < text.indexOf("write-cleanup-receipt"), "archive first, receipt second");
  assert.ok(text.indexOf("write-cleanup-receipt") < text.search(/rerun the identical command/u), "rerun last");
  assert.doesNotMatch(text, /archive-orphan[^\n]*claude-orphan-2/u, "another runner's orphan is named, not archived from here");
  assert.match(text, /claude-orphan-2/u);
  assert.match(text, /codex-live-3[^\n]*live[^\n]*(?:never|not) archive/u, "a live session is named as live and never archived");
  assert.doesNotMatch(text, /archive-orphan[^\n]*codex-live-3/u);
  assert.doesNotMatch(text, /codex-own/u, "the closing session's own descriptor is left out");
  for (const by of text.matchAll(/--by (\S+)/gu)) assert.equal(by[1], '"<operator>"', "--by is never filled in");
  for (const reason of text.matchAll(/--reason (\S+)/gu)) assert.equal(reason[1], '"<reason>"');
});
test("C73 S8 E1: when the closing session's own descriptor could not be derived, no archive line is offered for a descriptor of this runner (it may be the session itself)", () => {
  const text = e1Text({ candidates: [{ sessionId: "codex-maybe-own", descriptorSha256: E1_SHA, ownerStatus: "unavailable" }], refusals: [] }, { ownSessionId: null });
  assert.doesNotMatch(text, /session-cleanup\.mjs archive-orphan --repo/u, text);
  assert.match(text, /codex-maybe-own[^\n]*may be its own/u);
  assert.ok(text.includes(`write-cleanup-receipt --root ${E1_ROOT} --lifecycle ${E1_LIFECYCLE}`));
});
test("C73 S8 E1: an unreadable listing falls back to the status command with its real flag", () => {
  const text = e1Text(null);
  assert.ok(text.includes(`node ${E1_SCRIPTS}/session-cleanup.mjs status --repo ${E1_ROOT}`), text);
  assert.ok(text.includes(`write-cleanup-receipt --root ${E1_ROOT} --lifecycle ${E1_LIFECYCLE}`));
});
test("C73 S8 E1: the process stop carries the real root, lifecycle id and plugin script path, and names a real orphan descriptor of this runner", () => {
  const fixture = processFixture("e1-stop");
  try {
    startSessionDescriptor(fixture.root, { sessionId: "codex-e1-orphan-aaaa", ownerRuntime: null });
    const cleanupPath = join(fixture.evidenceDirectory, "cleanup.json");
    writePrivateJsonAtomic(cleanupPath, { schema: "pipeline.close-cleanup-receipt.v1", status: "uncertain", evidenceDigest: h("8"), candidateOid: fixture.candidateOid, candidateTree: fixture.candidateTree });
    fixture.transition("cleanup-complete", ["--evidence", cleanupPath]);
    const env = runnerEnv({ CODEX_THREAD_ID: "55555555-aaaa-bbbb-cccc-666666666666" });
    const stopped = spawnSync(process.execPath, [CLI, "plan-transition", "--root", fixture.root, "--lifecycle", fixture.lifecycle, "--actor", "PO", "--phase", "closed-local"], { encoding: "utf8", shell: false, windowsHide: true, env });
    assert.equal(stopped.status, 2, stopped.stderr || stopped.stdout);
    const refusal = JSON.parse(stopped.stdout);
    assert.equal(refusal.code, "CLOSE-CLEANUP");
    const scripts = dirname(CLI);
    assert.match(refusal.message, new RegExp(`node ${scripts.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}/close-coordinator\\.mjs write-cleanup-receipt --root \\S+ --lifecycle ${fixture.lifecycle}`, "u"), refusal.message);
    assert.match(refusal.message, /session-cleanup\.mjs archive-orphan --repo \S+ --session-descriptor codex-e1-orphan-aaaa --expected-descriptor-sha256 [0-9a-f]{64} --by "<operator>" --reason "<reason>"/u, refusal.message);
    assert.doesNotMatch(refusal.message, /<repository-root>|<id>/u);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("C73 S8 E1: the uncertain receipt's own next step is the same exact list, with the plan-transition continuation after it", () => {
  const fixture = processFixture("e1-receipt");
  try {
    startSessionDescriptor(fixture.root, { sessionId: "codex-e1-receipt-bbbb", ownerRuntime: null });
    const written = receiptAs(fixture, { CODEX_THREAD_ID: "77777777-aaaa-bbbb-cccc-888888888888" });
    assert.equal(written.status, "uncertain");
    assert.match(written.next, /session-cleanup\.mjs archive-orphan --repo \S+ --session-descriptor codex-e1-receipt-bbbb --expected-descriptor-sha256 [0-9a-f]{64} --by "<operator>" --reason "<reason>"/u, written.next);
    assert.match(written.next, new RegExp(`write-cleanup-receipt --root \\S+ --lifecycle ${fixture.lifecycle}`, "u"));
    assert.match(written.next, /plan-transition --root \S+ --lifecycle \S+ --actor <name> --phase cleanup-complete --evidence \S+cleanup-receipt\.json/u);
    assert.ok(written.next.indexOf("archive-orphan") < written.next.indexOf("plan-transition"), "the archive comes before the continuation");
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

// C73 S8 (AC-264, greenfield 2026-11-30 E2): session-cleanup.mjs took only --repo while every other Pipeline script takes --root. --root is an exact alias.
function sessionCleanup(argv) {
  const written = [];
  try { sessionCleanupMain(argv, {}, { listActiveSessionDescriptorsFn: () => [], planOrphanDescriptorArchiveFn: (input) => ({ schema: "x", status: "none-eligible", root: input.rootDir, candidates: [], refusals: [] }), writeFn: (value) => written.push(value) }); }
  catch (error) { return { threw: error.message, written }; }
  return { threw: null, written };
}
test("C73 S8 E2: session-cleanup takes --root as an exact alias of --repo for every verb grammar, and refuses two different values naming both", () => {
  for (const verb of ["status", "plan-archive-orphan"]) {
    const viaRoot = sessionCleanup([verb, "--root", "/r"]);
    const viaRepo = sessionCleanup([verb, "--repo", "/r"]);
    assert.equal(viaRoot.threw, null, `${verb}: ${viaRoot.threw}`);
    assert.deepEqual(viaRoot.written, viaRepo.written, `${verb}: --root reads exactly what --repo reads`);
    assert.equal(sessionCleanup([verb, "--root", "/r", "--repo", "/r"]).threw, null, `${verb}: both naming the same path are one`);
    const different = sessionCleanup([verb, "--root", "/a", "--repo", "/b"]);
    assert.match(different.threw ?? "", /--root[\s\S]*--repo|--repo[\s\S]*--root/u, `${verb}: both different is refused naming both`);
    assert.deepEqual(different.written, [], `${verb}: nothing is read when it is refused`);
    assert.match(sessionCleanup([verb, "--root"]).threw ?? "", /Usage|Missing|--root/u, `${verb}: a --root without a value is a usage error`);
  }
  assert.match(sessionCleanup(["status", "--root", "/r", "--root", "/r"]).threw ?? "", /Duplicate|Unknown/u, "a repeated --root is still refused");
  assert.match(sessionCleanup(["status"]).threw ?? "", /Missing --repo/u, "no path at all keeps the old refusal");
});
test("C73 S8 E2: the usage names --root once and session-cleanup.mjs stays within the file-length bound", () => {
  const usage = sessionCleanup(["bogus"]).threw ?? "";
  assert.match(usage, /--repo <checkout> \(or --root\)/u);
  assert.equal(usage.split("(or --root)").length - 1, 1, "the alias is named once, in the first line that takes the flag");
  assert.ok(readFileSync(fileURLToPath(new URL("./session-cleanup.mjs", import.meta.url)), "utf8").split("\n").length <= 1001, "session-cleanup.mjs stays at or below 1000 lines");
});

// C89-7 (AC-264): mandatory Critic minor clearing on feature/epic (mini stays backlog), architecture-fitness gap audit & epic/high-risk close block, and tracked close quality snapshot.
async function c897ConsumedPacket(root, packetId, findings) {
  const { RECORD_SCHEMA, bindingsFor, canonicalJson, recordBody, sha256 } = await import("../lib/critic-packet-preflight-read.mjs");
  const gitCommon = join(root, b22Git(root, ["rev-parse", "--git-common-dir"]));
  const controlRoot = join(gitCommon, "agent-pipeline", "critic-packets");
  const packetDir = join(controlRoot, packetId);
  mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  mkdirSync(packetDir, { recursive: true, mode: 0o700 });
  const head = b22Git(root, ["rev-parse", "HEAD"]);
  const tree = b22Git(root, ["rev-parse", "HEAD^{tree}"]);
  const base = { candidate: { base: head, commit: head, tree }, request: { taskId: "task-1" }, diffPaths: [], governance: {}, schema: "pipeline.critic-candidate-packet.v1", packetId, createdAt: "2026-12-10T00:00:00.000Z" };
  const packet = { ...base, bindings: bindingsFor(base) };
  const ts = "2026-12-10T00:01:00.000Z";
  const resultState = recordBody(packet, 3, h("1"), "result-recorded", { verdict: { findings, pass: true } }, ts);
  const resultRecord = { ...resultState, schema: RECORD_SCHEMA };
  const stateRecord = recordBody(packet, 4, sha256(canonicalJson(resultState)), "consumed", { reviewPass: true }, ts);
  const receiptRecord = { ...stateRecord, schema: RECORD_SCHEMA };
  writeFileSync(join(packetDir, "packet.json"), canonicalJson(packet), { mode: 0o600 });
  writeFileSync(join(packetDir, "result.json"), canonicalJson(resultRecord), { mode: 0o600 });
  writeFileSync(join(packetDir, "receipt.json"), canonicalJson(receiptRecord), { mode: 0o600 });
  writeFileSync(join(packetDir, "state.json"), canonicalJson(stateRecord), { mode: 0o600 });
}

function c897Repo({ profile = "feature", riskClass = "medium", rigorHistory = [], criticStanding = { status: "passed", minors: 0 } } = {}) {
  const root = mkdtempSync(join(tmpdir(), "c89-7-"));
  b22Git(root, ["init", "-q", "-b", "main"]);
  b22Put(root, "pipeline.user.yaml", "gates:\n  human_approval: chat\n");
  b22Put(root, "specs/feat-a/spec.md", `# Spec\n\n| Field | Value |\n|---|---|\n| Risk class | ${riskClass} |\n`);
  b22Put(root, "specs/feat-a/prd.md", "# PRD\n");
  b22Put(root, "specs/feat-a/result.md", "# Result\n");
  b22Put(root, ".claude/pipeline-state.json", JSON.stringify({
    schema: "pipeline.state.v0",
    activeFeature: { id: "feat-a", planPath: "specs/feat-a/prd.md", phase: "implementation" },
    planSubmission: { profile, specPath: "specs/feat-a/spec.md", planPath: "specs/feat-a/prd.md" },
    rigorHistory,
  }));
  b22Commit(root, ["pipeline.user.yaml", "specs/feat-a"], "init");
  const packetId = "b".repeat(32);
  mkdirSync(join(root, ".git/agent-pipeline/critic-packets", packetId), { recursive: true, mode: 0o700 });
  const runner = (exe, argv) => {
    if (exe === "git") return spawnSync("git", argv, { cwd: root, encoding: "utf8", shell: false, env: b22Env });
    const script = String(argv[0] ?? "").split("/").at(-1);
    const sub = argv[1];
    if (script === "close-coordinator.mjs" && sub === "critic-standing") return { status: 0, stdout: JSON.stringify(criticStanding), stderr: "" };
    if (script === "close-coordinator.mjs" && sub === "critic-independence") return { status: 0, stdout: JSON.stringify({ status: "satisfied" }), stderr: "" };
    if (script === "close-coordinator.mjs" && sub === "gate-changes") return { status: 0, stdout: JSON.stringify({ status: "proven", changes: 0, record: { schema: "pipeline.gate-definition-changes.v1", status: "proven", changes: [], unproven: [] } }), stderr: "" };
    if (script === "close-coordinator.mjs" && sub === "critic-addenda") return { status: 0, stdout: JSON.stringify({ status: "none" }), stderr: "" };
    if (script === "verify-evidence-producer.mjs") {
      const head = b22Git(root, ["rev-parse", "HEAD"]);
      const tree = b22Git(root, ["rev-parse", "HEAD^{tree}"]);
      const outPath = argv[argv.indexOf("--out") + 1];
      b22Put(root, outPath, JSON.stringify({ schema: "pipeline.verify-evidence.v0", mode: "candidate", exitCode: 0, commit: head, tree, candidate: { commit: head, tree } }));
      const lcDir = join(root, ".git/agent-pipeline/critic-verify-lifecycle");
      mkdirSync(lcDir, { recursive: true });
      writeFileSync(join(lcDir, `${"c".repeat(64)}.json`), JSON.stringify({ critic: { packetId } }));
      return { status: 0, stdout: JSON.stringify({ status: "passed" }), stderr: "" };
    }
    if (script === "register-feature-package.mjs") return { status: 0, stdout: JSON.stringify({ status: "registered" }), stderr: "" };
    if (script === "pipeline-state.mjs" && sub === "feature-package-plan") return { status: 0, stdout: JSON.stringify({ planSha256: "d".repeat(64) }), stderr: "" };
    if (script === "pipeline-state.mjs" && sub === "feature-package-apply") return { status: 0, stdout: JSON.stringify({ status: "applied" }), stderr: "" };
    return { status: 0, stdout: "{}", stderr: "" };
  };
  return { root, packetId, runner, input: { rootDir: root, by: "PO", architectureImpact: "no-architecture-impact", criticPacketId: packetId } };
}

test("C89-7a: close-coordinator critic-standing emits minors count on passed rounds (0 when none, N when minors exist)", async () => {
  const fx0 = c897Repo();
  const fx2 = c897Repo();
  try {
    const p0 = "1".repeat(32);
    const p2 = "2".repeat(32);
    await c897ConsumedPacket(fx0.root, p0, []);
    await c897ConsumedPacket(fx2.root, p2, [
      { id: "M-1", severity: "minor", summary: "first minor" },
      { id: "M-2", severity: "minor", summary: "second minor" },
    ]);
    const s0 = b22Cli("./close-coordinator.mjs", ["critic-standing", "--root", fx0.root, "--packet", p0]);
    assert.equal(s0.status, 0, s0.text);
    assert.equal(s0.body.status, "passed");
    assert.equal(s0.body.minors, 0);
    const s2 = b22Cli("./close-coordinator.mjs", ["critic-standing", "--root", fx2.root, "--packet", p2]);
    assert.equal(s2.status, 0, s2.text);
    assert.equal(s2.body.status, "passed");
    assert.equal(s2.body.minors, 2);
  } finally {
    rmSync(fx0.root, { recursive: true, force: true });
    rmSync(fx2.root, { recursive: true, force: true });
  }
});

test("C89-7b / C112 CX111-1 Option A: criticMinorsClearingStop requires minor clearing or PO residual acceptance on epic, while feature and mini proceed directly with explicit PO acceptance disclosure", async () => {
  const { CRITIC_MINORS_DISCLOSURE_PREFIX, criticMinorsClearingStop, criticMinorsDisclosureLine } = await import("../lib/close-quality-readback.mjs");
  const { oneShotClose } = await import("./finish-feature.mjs");
  assert.equal(typeof criticMinorsClearingStop, "function", "criticMinorsClearingStop must be exported");
  const pkt = "b".repeat(32);
  const stopEpic = criticMinorsClearingStop({ profile: "epic", packet: pkt, standing: { status: "passed", minors: 2 }, residualAccepted: false, stateWriter: "pipeline-state.mjs", root: "/repo", rerunCommand: `finish-feature.mjs --one-shot --critic-packet-id ${pkt}` });
  assert.equal(stopEpic?.code, "ONESHOT-CRITIC-MINORS-CLEARING-REQUIRED");
  assert.equal(stopEpic?.stage, "critic-standing");
  assert.match(stopEpic?.repair ?? "", /delta/iu);
  assert.match(stopEpic?.repair ?? "", new RegExp(`render-signing-request --root /repo --kind residual-acceptance --critic-packet ${pkt}`, "u"));
  assert.match(stopEpic?.repair ?? "", new RegExp(`approve-residual-acceptance.*--critic-packet ${pkt}`, "u"));
  assert.doesNotMatch(stopEpic?.repair ?? "", /--critic-packet-id\s+\S+\s+--critic-packet-id/u, "C110-B3: repair command must never duplicate --critic-packet-id");
  assert.equal(criticMinorsClearingStop({ profile: "feature", packet: pkt, standing: { status: "passed", minors: 2 }, residualAccepted: false, stateWriter: "pipeline-state.mjs", rerunBase: "finish-feature.mjs --one-shot", again: null }), null);
  assert.equal(criticMinorsClearingStop({ profile: "mini", packet: pkt, standing: { status: "passed", minors: 2 }, residualAccepted: false, stateWriter: "pipeline-state.mjs", rerunBase: "finish-feature.mjs --one-shot", again: null }), null);
  assert.equal(criticMinorsClearingStop({ profile: "epic", packet: pkt, standing: { status: "passed", minors: 0 }, residualAccepted: false, stateWriter: "pipeline-state.mjs", rerunBase: "finish-feature.mjs --one-shot", again: null }), null);
  assert.equal(criticMinorsClearingStop({ profile: "epic", packet: pkt, standing: { status: "passed", minors: 2 }, residualAccepted: true, stateWriter: "pipeline-state.mjs", rerunBase: "finish-feature.mjs --one-shot", again: null }), null);
  const disclosure = criticMinorsDisclosureLine({ standing: { status: "passed", minors: 2 }, packet: pkt, residualAccepted: false });
  assert.ok(disclosure?.startsWith(CRITIC_MINORS_DISCLOSURE_PREFIX));
  assert.match(disclosure ?? "", new RegExp(`2 open minor\\(s\\).*${pkt}.*docs/state\\.md and backlog/items/`, "u"));
  assert.equal(criticMinorsDisclosureLine({ standing: { status: "passed", minors: 2 }, packet: pkt, residualAccepted: true }), null);

  const { recordAcceptanceOpenItems } = await import("./finish-feature-support.mjs");
  const { writeAcceptanceRecord } = await import("../lib/close-acceptance-record.mjs");
  const { readdirSync } = await import("node:fs");
  const dedupRoot = mkdtempSync(join(tmpdir(), "c112-minor-disclosure-"));
  try {
    mkdirSync(join(dedupRoot, "backlog", "items"), { recursive: true });
    writeAcceptanceRecord({ root: dedupRoot, featureId: "feat-a", record: { candidate: "a".repeat(40), answer: "yes", openChecks: [disclosure] } });
    recordAcceptanceOpenItems({ root: dedupRoot, featureId: "feat-a", handoverPath: "docs/state.md" });
    assert.deepEqual(readdirSync(join(dedupRoot, "backlog", "items")), [], "disclosure line must not create a duplicate open-minor-ochk backlog item");
  } finally { rmSync(dedupRoot, { recursive: true, force: true }); }

  for (const [profile, residual, expectedCode, expectDisclosure] of [
    ["feature", false, "ONESHOT-ACCEPTANCE-REQUIRED", true],
    ["epic", false, "ONESHOT-CRITIC-MINORS-CLEARING-REQUIRED", false],
    ["epic", true, "ONESHOT-ACCEPTANCE-REQUIRED", false],
    ["feature", true, "ONESHOT-ACCEPTANCE-REQUIRED", false],
    ["mini", false, "ONESHOT-ACCEPTANCE-REQUIRED", true],
  ]) {
    const fx = c897Repo({ profile, criticStanding: { status: "passed", minors: 2 } });
    try {
      const res = oneShotClose(fx.input, { runCommand: fx.runner, residualAcceptedFn: () => residual });
      assert.equal(res.stop?.code, expectedCode, `${profile} residual=${residual}: ${JSON.stringify(res).slice(0, 300)}`);
      if (expectDisclosure) assert.match(res.stop?.reason ?? "", /Critic minor findings \(carried to backlog\): 2 open minor\(s\)/u);
      else if (expectedCode === "ONESHOT-ACCEPTANCE-REQUIRED") assert.doesNotMatch(res.stop?.reason ?? "", /Critic minor findings \(carried to backlog\):/u);
    } finally { rmSync(fx.root, { recursive: true, force: true }); }
  }
});

test("C89-7c: readArchitectureFitnessGaps/acceptanceQualityGaps surface non-pass classes and architectureFitnessCloseStop blocks epic/high-risk unless declared", async () => {
  const { acceptanceQualityGaps, architectureFitnessCloseStop, readArchitectureFitnessGaps } = await import("../lib/close-quality-readback.mjs");
  const { oneShotClose } = await import("./finish-feature.mjs");
  assert.equal(typeof readArchitectureFitnessGaps, "function", "readArchitectureFitnessGaps must be exported");
  assert.equal(typeof architectureFitnessCloseStop, "function", "architectureFitnessCloseStop must be exported");
  const outcomes = [
    { classId: 1, propertyId: "p-pass", outcome: "pass" },
    { classId: 2, propertyId: "p-na", outcome: "not-applicable" },
    { classId: 3, propertyId: "p-find", outcome: "finding" },
    { classId: 4, propertyId: "p-unver", outcome: "unverified" },
    { classId: 5, propertyId: "p-unavail", outcome: "unavailable" },
  ];
  const state = { rigorHistory: [{ body: { featureId: "feat-a", fitnessProjection: { outcomes } } }] };
  const gaps = readArchitectureFitnessGaps({ state, featureId: "feat-a" });
  assert.equal(gaps.open.length, 3);
  assert.equal(gaps.hasBlockingGap, true);
  const gapSummary = acceptanceQualityGaps({ architectureFitnessGaps: gaps.open });
  assert.match(gapSummary?.line ?? "", /^signing accepts: .*finding.*unverified.*unavailable/u);

  const nonBlockingOnly = readArchitectureFitnessGaps({ state: { rigorHistory: [{ body: { featureId: "feat-a", fitnessProjection: { outcomes: [{ classId: 5, propertyId: "p-unavail", outcome: "unavailable" }] } } }] }, featureId: "feat-a" });
  assert.equal(nonBlockingOnly.open.length, 1);
  assert.equal(nonBlockingOnly.hasBlockingGap, false);

  assert.equal(architectureFitnessCloseStop({ profile: "epic", riskClass: "medium", fitnessGaps: gaps, openChecks: [], rerunCommand: "cmd" })?.code, "ONESHOT-ARCHITECTURE-FITNESS-UNRESOLVED");
  assert.equal(architectureFitnessCloseStop({ profile: "feature", riskClass: "high", fitnessGaps: gaps, openChecks: [], rerunCommand: "cmd" })?.code, "ONESHOT-ARCHITECTURE-FITNESS-UNRESOLVED");
  assert.equal(architectureFitnessCloseStop({ profile: "feature", riskClass: "medium", fitnessGaps: gaps, openChecks: [], rerunCommand: "cmd" }), null);
  assert.equal(architectureFitnessCloseStop({ profile: "mini", riskClass: "low", fitnessGaps: gaps, openChecks: [], rerunCommand: "cmd" }), null);
  assert.equal(architectureFitnessCloseStop({ profile: "epic", riskClass: "medium", fitnessGaps: gaps, openChecks: ["Architecture fitness unverified; manual review"], rerunCommand: "cmd" }), null);
  assert.equal(architectureFitnessCloseStop({ profile: "epic", riskClass: "high", fitnessGaps: nonBlockingOnly, openChecks: [], rerunCommand: "cmd" }), null);

  const epicBlocked = c897Repo({ profile: "epic", riskClass: "medium", rigorHistory: state.rigorHistory });
  try {
    const res = oneShotClose(epicBlocked.input, { runCommand: epicBlocked.runner });
    assert.equal(res.stop?.code, "ONESHOT-ARCHITECTURE-FITNESS-UNRESOLVED");
  } finally { rmSync(epicBlocked.root, { recursive: true, force: true }); }

  const epicDeclared = c897Repo({ profile: "epic", riskClass: "medium", rigorHistory: state.rigorHistory });
  try {
    const res = oneShotClose({ ...epicDeclared.input, openChecks: ["architecture fitness finding accepted for manual check"] }, { runCommand: epicDeclared.runner });
    assert.equal(res.stop?.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.ok(res.qualityGaps?.some((g) => /finding/u.test(g) && /unverified/u.test(g)), JSON.stringify(res.qualityGaps));
  } finally { rmSync(epicDeclared.root, { recursive: true, force: true }); }

  const featureReportOnly = c897Repo({ profile: "feature", riskClass: "medium", rigorHistory: state.rigorHistory });
  try {
    const res = oneShotClose(featureReportOnly.input, { runCommand: featureReportOnly.runner });
    assert.equal(res.stop?.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.ok(res.qualityGaps?.some((g) => /finding/u.test(g) && /unverified/u.test(g)), JSON.stringify(res.qualityGaps));
  } finally { rmSync(featureReportOnly.root, { recursive: true, force: true }); }
});

test("C89-7d: writeTrackedCloseEvidenceSnapshot persists close-quality-snapshot.json and copies root browser-verifier report into tracked specs/<feature>/evidence/", async () => {
  const { writeTrackedCloseEvidenceSnapshot } = await import("../lib/close-quality-readback.mjs");
  assert.equal(typeof writeTrackedCloseEvidenceSnapshot, "function", "writeTrackedCloseEvidenceSnapshot must be exported");
  for (const reportName of ["browser-verifier-report.md", "browser-verification.md"]) {
    const fx = c897Repo({ profile: "feature", rigorHistory: [{ body: { featureId: "feat-a", fitnessProjection: { outcomes: [{ classId: 3, propertyId: "p-find", outcome: "finding" }] } } }] });
    try {
      b22Put(fx.root, `evidence/${reportName}`, `# Browser Report (${reportName})\n`);
      writeTrackedCloseEvidenceSnapshot({ root: fx.root, featureId: "feat-a", state: JSON.parse(readFileSync(join(fx.root, ".claude/pipeline-state.json"), "utf8")), handoverPath: "docs/state.md" });
      const snapPath = join(fx.root, "specs/feat-a/evidence/close-quality-snapshot.json");
      assert.equal(existsSync(snapPath), true, "close-quality-snapshot.json must exist");
      const snap = JSON.parse(readFileSync(snapPath, "utf8"));
      assert.equal(snap.schema, "pipeline.close-quality-snapshot.v1");
      assert.equal(snap.featureId, "feat-a");
      assert.ok(Array.isArray(snap.rows) && snap.rows.length > 0);
      assert.equal(snap.architectureFitnessGaps?.open?.length, 1);
      const copiedPath = join(fx.root, "specs/feat-a/evidence/browser-verifier-report.md");
      assert.equal(existsSync(copiedPath), true, `${reportName} must be copied to tracked evidence`);
      assert.equal(readFileSync(copiedPath, "utf8"), `# Browser Report (${reportName})\n`);
    } finally { rmSync(fx.root, { recursive: true, force: true }); }
  }
  const existingFx = c897Repo({ profile: "feature" });
  try {
    b22Put(existingFx.root, "evidence/browser-verifier-report.md", "# Root Report\n");
    b22Put(existingFx.root, "specs/feat-a/evidence/browser-verifier-report.md", "# Already Tracked\n");
    writeTrackedCloseEvidenceSnapshot({ root: existingFx.root, featureId: "feat-a", state: {}, handoverPath: "docs/state.md" });
    assert.equal(readFileSync(join(existingFx.root, "specs/feat-a/evidence/browser-verifier-report.md"), "utf8"), "# Already Tracked\n", "existing tracked report is preserved");
  } finally { rmSync(existingFx.root, { recursive: true, force: true }); }
});

test("C99-B2 (a) preferOwnRangeCover tie-breaks multi-cover ambiguity with preferredPacketId and stays null without it or on mismatch", async () => {
  const { preferOwnRangeCover } = await import("../lib/review-admission-read-support-1.mjs");
  const p1 = "a".repeat(32), p2 = "b".repeat(32), p3 = "c".repeat(32);
  const covers = [{ packetId: p1 }, { packetId: p2 }];
  // Single cover always returns itself regardless of options
  assert.deepEqual(preferOwnRangeCover([{ packetId: p1 }], () => false), { packetId: p1 });
  assert.deepEqual(preferOwnRangeCover([{ packetId: p1 }], () => false, { preferredPacketId: p2 }), { packetId: p1 });
  // Unique own-range wins verbatim
  assert.deepEqual(preferOwnRangeCover(covers, (c) => c.packetId === p1, { preferredPacketId: p2 }), { packetId: p1 });
  // Ambiguous own-range (both true or both false): stays null without preferredPacketId, selects match with preferredPacketId, returns null on mismatch
  assert.equal(preferOwnRangeCover(covers, () => true), null);
  assert.equal(preferOwnRangeCover(covers, () => false), null);
  assert.deepEqual(preferOwnRangeCover(covers, () => true, { preferredPacketId: p2 }), { packetId: p2 });
  assert.deepEqual(preferOwnRangeCover(covers, () => false, { preferredPacketId: p1 }), { packetId: p1 });
  assert.equal(preferOwnRangeCover(covers, () => true, { preferredPacketId: p3 }), null);
  assert.equal(preferOwnRangeCover(covers, () => true, { preferredPacketId: "" }), null);
});

test("C99-B2 (b) close-coordinator critic-addenda tie-breaks two independent full-range Critic receipts via --critic-packet-id", async () => {
  const { produceCriticDiagnostic } = await import("../lib/critic-diagnostic-producer.mjs");
  const { admitSessionCriticReview, finalizeSessionCriticReview } = await import("./session-critic-finalizer.mjs");
  const { parseCriticDispatchPreflightArgs } = await import("./critic-dispatch-preflight.mjs");
  const { SLICE_QUEUE_SCHEMA } = await import("../lib/slice-queue.mjs");
  const root = mkdtempSync(join(tmpdir(), "c99-b2-addenda-"));
  try {
    b22Git(root, ["init", "-q", "-b", "main"]);
    b22Put(root, ".claude/pipeline.yaml", "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    b22Put(root, "governance/guidelines/review.md", "Review changed code.\n");
    b22Put(root, "governance/policies/checklist.md", "- verify\n");
    b22Put(root, ".gitignore", "/project/pipeline-state.json\n/.claude/pipeline-state.json\n/scratch/\n/evidence/*-targeted-*.log\n");
    b22Put(root, "evidence/close.txt", "seed\n");
    const closing = { prd: "specs/feature/prd.md", spec: "specs/feature/spec.md", result: "specs/feature/result.md" };
    for (const [k, p] of Object.entries(closing)) b22Put(root, p, `# ${k}\n`);
    const prdSha256 = digest(readFileSync(join(root, closing.prd))), specSha256 = digest(readFileSync(join(root, closing.spec)));
    const planSubmission = { schema: PLAN_SUBMISSION_SCHEMA, featureId: "feature", planPath: closing.prd, planSha256: prdSha256, specPath: closing.spec, specSha256, profile: "mini", profileSha256: h("a"), submittedBy: "fixture", submittedAt: "2026-10-24T00:00:00.000Z" };
    b22Put(root, ".claude/pipeline-state.json", `${JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature: { id: "feature", planPath: closing.prd, phase: "implementation" },
      planSubmission,
      planApproved: true,
    }, null, 2)}\n`);
    b22Put(root, B22_COURSE, `${JSON.stringify({ schema: SLICE_QUEUE_SCHEMA, feature: "feature", slices: [{ id: "TASK-ONE", title: "slice TASK-ONE", state: "ready", dependsOn: [], writeScope: ["src/TASK-ONE.mjs"], readScope: [], tier: "implementor", commitMode: "host-commit", loadClass: "light" }] }, null, 2)}\n`);
    b22Commit(root, ["."], "base");

    const prefix = `specs/${B22_FEATURE}`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
    const prefix2 = `specs/${B22_FEATURE}-2`, specPath2 = `${prefix2}/spec.md`, manifestPath2 = `${prefix2}/lifecycle.json`, unitPath2 = `${prefix2}/design/critic-review-unit.json`;
    const sha = (p) => digest(readFileSync(join(root, p)));
    const initPkg = (px, sp, mp, up, workIds) => {
      b22Put(root, sp, "# Complete behavior\nAC-1: deliver complete behavior\n");
      b22Put(root, up, JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one behavior", specPath: sp, logicalWorkIds: workIds, criterionIds: ["AC-1"], deliveryBoundary: { mainRef: b22Git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
      const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
        const p = `${px}/${rel}`; b22Put(root, p, `${klass}\n`); return { class: klass, path: p, sha256: sha(p), authority, mutability, retention };
      });
      const m = { schema: "pipeline.feature-package.v1", feature: { id: px.slice("specs/".length), rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
        { class: "spec", path: sp, sha256: sha(sp), authority: true, mutability: "mutable", retention: "active" },
        { class: "design", path: up, sha256: sha(up), authority: false, mutability: "immutable", retention: "retain" }, ...topo] };
      b22Put(root, mp, JSON.stringify(m));
      return m;
    };
    initPkg(prefix, B22_SPEC, manifestPath, unitPath, ["scope-one", "scope-two"]);
    initPkg(prefix2, specPath2, manifestPath2, unitPath2, ["scope-three", "scope-four"]);
    const genesis = b22Commit(root, [prefix, prefix2], "declare feature review units");

    b22Put(root, "src/TASK-ONE.mjs", "export const taskOne = 1;\n");
    const taskCommit = b22Commit(root, ["src/TASK-ONE.mjs"], "feat(x): TASK-ONE\n\nAI-Assisted: true\nDispatch: TASK-ONE (goldfish)");
    b22Put(root, "scratch/briefing-TASK-ONE.md", `<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify({ schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: "TASK-ONE", candidateCommit: genesis, runner: "claude", role: "pipeline-core:goldfish-deep", agentType: "goldfish-deep", model: "sonnet", effort: "high", rulesetSha: "0.7.0+claude.20261031060558.62b553e", allowedPaths: ["src/TASK-ONE.mjs"], criticDecision: b22Required() })}\n-->\n`);
    b22Put(root, "scratch/handback-TASK-ONE.txt", "Slice TASK-ONE delivered; host committed.\n");
    b22Put(root, "evidence/TASK-ONE-red-evidence.txt", "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError\n--- stderr ---\n");
    b22Put(root, "scratch/attested-TASK-ONE.json", `${JSON.stringify({ schema: "pipeline.dispatch-attested-request.v1", briefingPath: "scratch/briefing-TASK-ONE.md", handbackPath: "scratch/handback-TASK-ONE.txt", commits: [taskCommit] }, null, 2)}\n`);
    const written = b22Cli("./dispatch-record-write.mjs", ["--repo-root", root, "--attested-request", "scratch/attested-TASK-ONE.json"]);
    assert.equal(written.status, 0, written.text);
    b22Commit(root, ["evidence/dispatch-record-TASK-ONE.json"], "persist slice record");

    const packets = [];
    for (const [n, px, sp, mp] of [[1, prefix, B22_SPEC, manifestPath], [2, prefix2, specPath2, manifestPath2]]) {
      const tag = `ind${n}`, packetId = `c${n}`.repeat(16);
      b22Put(root, `src/extra-${n}.mjs`, `export const extra${n} = ${n};\n`);
      const candidate = b22Commit(root, [`src/extra-${n}.mjs`], `feat: extra ${n}`);
      const manifestFile = JSON.parse(readFileSync(join(root, mp), "utf8"));
      const logPath = `${px}/evidence/targeted-${tag}.log`, diagnosticPath = `${px}/evidence/diagnostic-${tag}.json`, capturedPath = `evidence/${B22_FEATURE}-${n}-targeted-${tag}.log`;
      const produced = produceCriticDiagnostic({ root, candidate, specPath: sp, guardrailPaths: B22_GUARDRAILS, command: [process.execPath, "-e", "process.exit(0)"], logPath: capturedPath });
      b22Put(root, logPath, readFileSync(join(root, capturedPath))); produced.targeted.log.path = logPath; b22Put(root, diagnosticPath, JSON.stringify(produced));
      for (const p of [logPath, diagnosticPath]) manifestFile.artifacts.push({ class: "candidate-evidence", path: p, sha256: sha(p), authority: false, mutability: "immutable", retention: "retain" });
      writeFileSync(join(root, mp), JSON.stringify(manifestFile));
      const registration = b22Commit(root, [mp, logPath, diagnosticPath], `register ${tag}`);
      const argv = ["--root", root, "--base", genesis, "--candidate", candidate, "--spec", sp, "--evidence", diagnosticPath, "--registration-commit", registration];
      const preflight = b22Cli("./critic-dispatch-preflight.mjs", argv);
      assert.equal(preflight.body?.status, "packet-ready", `preflight ${tag}: ${preflight.text}`);
      const taskId = `critic-ind-${n}`;
      b22Put(root, `evidence/dispatch-record-${taskId}.json`, JSON.stringify({ schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [candidate], candidateCommit: candidate, resultSha256: h("a"), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: [sp] }, criticRequired: b22Required() }));
      const request = { preflightInput: parseCriticDispatchPreflightArgs(argv), taskId, projectId: "pipeline", sessionId: `session-ind-${n}`, packetId,
        route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" },
        verdict: { deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "candidate evidence inspected", briefing_violations: [], findings: [], pass: true } };
      admitSessionCriticReview(request, {});
      const finalized = finalizeSessionCriticReview(request, { readOriginalSourceReturnFn: (q) => ({ schema: "pipeline.session-critic-source-return.v1", issuer: "source", packetId: q.packetId, packetDigest: q.packetDigest, claimant: q.claimant, sessionId: q.sessionId, verdictSha256: q.verdictSha256, issuedAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 60000 }) });
      assert.equal(finalized.status, "completed", `finalize ${tag}: ${JSON.stringify(finalized)}`);
      b22Commit(root, finalized.lineage.commitPaths, `register lineage ${tag}`);
      packets.push(packetId);
    }

    const ambiguous = b22Cli("./close-coordinator.mjs", ["critic-addenda", "--root", root]);
    assert.equal(ambiguous.status, 0, ambiguous.text);
    assert.equal(ambiguous.body.status, "unknown", `without --critic-packet-id, two own-range covers stay ambiguous: ${ambiguous.text}`);
    assert.equal(existsSync(join(root, "evidence/dispatch-critic-addendum-TASK-ONE.json")), false);

    const badArg = b22Cli("./close-coordinator.mjs", ["critic-addenda", "--root", root, "--critic-packet-id", "not-32-hex"]);
    assert.equal(badArg.status, 2, badArg.text);
    assert.equal(badArg.body?.code, "CLOSE-ARGS", badArg.text);

    const chosen = packets[0];
    const resolved = b22Cli("./close-coordinator.mjs", ["critic-addenda", "--root", root, "--critic-packet-id", chosen]);
    assert.equal(resolved.status, 0, resolved.text);
    assert.equal(resolved.body.status, "written", resolved.text);
    const addendum = JSON.parse(readFileSync(join(root, "evidence/dispatch-critic-addendum-TASK-ONE.json"), "utf8"));
    assert.equal(addendum.criticPacketId, chosen);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C99-B2 (c) architecture-impact enum lists match across close-coordinator, finish-feature-support, and antigravity-feature-close.md", async () => {
  const { ARCHITECTURE_IMPACTS } = await import("./close-coordinator-support.mjs");
  const { IMPACT, FINISH_HELP, parseOneShot, parse } = await import("./finish-feature-support.mjs");
  const expected = [...ARCHITECTURE_IMPACTS];
  assert.equal(expected.length, 5);
  assert.deepEqual([...IMPACT].sort(), [...expected].sort());
  assert.equal(IMPACT.has("architecture-changed"), false);
  for (const val of expected) {
    assert.ok(FINISH_HELP.includes(val), `FINISH_HELP missing ${val}`);
  }
  const agyCloseMd = readFileSync(fileURLToPath(new URL("../skills/pipeline-start/references/antigravity-feature-close.md", import.meta.url)), "utf8");
  for (const val of expected) {
    assert.ok(agyCloseMd.includes(val), `antigravity-feature-close.md missing ${val}`);
  }
  assert.equal(agyCloseMd.includes("architecture-changed"), false, "antigravity-feature-close.md must not list architecture-changed");
  assert.throws(() => parseOneShot(["--bad"]), (err) => expected.every((val) => err.message.includes(val)));
  assert.throws(() => parse(["--bad"]), (err) => expected.every((val) => err.message.includes(val)));

  const root = mkdtempSync(join(tmpdir(), "c99-b2-impact-"));
  try {
    b22Git(root, ["init", "-q", "-b", "main"]);
    b22Put(root, ".claude/pipeline.yaml", "schema: pipeline.manifest.v0\n");
    b22Put(root, ".claude/pipeline-state.json", JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "feat-x", planPath: "specs/feat-x/prd.md", phase: "implementation" } }));
    b22Commit(root, [".claude/pipeline.yaml"], "init");
    const res = b22Cli("./close-coordinator.mjs", ["plan-transition", "--root", root, "--lifecycle", "lc-1", "--actor", "PO", "--phase", "feature-close-prepared", "--architecture-impact", "architecture-changed"]);
    assert.equal(res.status, 2, res.text);
    assert.equal(res.body?.code, "CLOSE-ARCHITECTURE-IMPACT", res.text);
    for (const val of expected) {
      assert.ok(res.body.message.includes(val), `CLOSE-ARCHITECTURE-IMPACT missing ${val}: ${res.body.message}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C105-S1 (3): extractBrowserUnavailableReason avoids Browser kind chrome on failed smoke report, and readArchitectureFitnessGaps filters historyless greenfield Class 9/10 unavailable", async () => {
  const { readArchitectureFitnessGaps, writeTrackedCloseEvidenceSnapshot } = await import("../lib/close-quality-readback.mjs");

  // 3a: failed system-browser smoke report surfaces concrete error reason, never "Browser kind: chrome"
  const fx1 = c897Repo({ profile: "feature" });
  try {
    b22Put(fx1.root, "specs/feat-a/evidence/browser-smoke-report.md", [
      "# System Browser Smoke Report",
      "",
      "Status: FAILED",
      "",
      "- Browser kind: chrome",
      "- Smoke dir: src",
      "- Entry: index.html",
      "- DOM bytes: 0",
      "- Title: (none)",
      "- Exit status: 1",
      "- Stderr excerpt: Failed to launch headless browser",
      "",
      "Browser check: not executed (system-browser smoke failed).",
    ].join("\n"));
    writeTrackedCloseEvidenceSnapshot({ root: fx1.root, featureId: "feat-a", state: JSON.parse(readFileSync(join(fx1.root, ".claude/pipeline-state.json"), "utf8")) });
    const snap1 = JSON.parse(readFileSync(join(fx1.root, "specs/feat-a/evidence/close-quality-snapshot.json"), "utf8"));
    assert.equal(snap1.sandboxVerifierStatus, "not-executed");
    assert.doesNotMatch(snap1.sandboxVerifierReason, /Browser kind/iu);
    assert.match(snap1.sandboxVerifierReason, /Failed to launch headless browser/u);

    // Without Stderr excerpt, Exit status / not executed is surfaced instead of Browser kind
    b22Put(fx1.root, "specs/feat-a/evidence/browser-smoke-report.md", [
      "# System Browser Smoke Report",
      "Status: FAILED",
      "- Browser kind: chrome",
      "- Smoke dir: src",
      "- Entry: index.html",
      "- DOM bytes: 0",
      "- Title: (none)",
      "- Report path: specs/feat-a/evidence/browser-smoke-report.md",
      "- Exit status: 127",
      "Browser check: not executed (system-browser smoke failed).",
    ].join("\n"));
    writeTrackedCloseEvidenceSnapshot({ root: fx1.root, featureId: "feat-a", state: JSON.parse(readFileSync(join(fx1.root, ".claude/pipeline-state.json"), "utf8")) });
    const snap2 = JSON.parse(readFileSync(join(fx1.root, "specs/feat-a/evidence/close-quality-snapshot.json"), "utf8"));
    assert.doesNotMatch(snap2.sandboxVerifierReason, /Browser kind|Smoke dir|Entry|DOM bytes|Title|Report path/iu);
    assert.match(snap2.sandboxVerifierReason, /127|not executed/iu);

    // Metadata bullets alone fall back to Status: UNAVAILABLE rather than Browser kind
    b22Put(fx1.root, "specs/feat-a/evidence/browser-smoke-report.md", [
      "# System Browser Smoke Report",
      "Status: UNAVAILABLE",
      "- Browser kind: chrome",
      "- Report path: specs/feat-a/evidence/browser-smoke-report.md",
    ].join("\n"));
    writeTrackedCloseEvidenceSnapshot({ root: fx1.root, featureId: "feat-a", state: JSON.parse(readFileSync(join(fx1.root, ".claude/pipeline-state.json"), "utf8")) });
    const snap3 = JSON.parse(readFileSync(join(fx1.root, "specs/feat-a/evidence/close-quality-snapshot.json"), "utf8"));
    assert.equal(snap3.sandboxVerifierReason, "Status: UNAVAILABLE");
  } finally { rmSync(fx1.root, { recursive: true, force: true }); }

  // 3b: readArchitectureFitnessGaps excludes historyless greenfield Class 9 & 10 unavailable while keeping real gaps
  const state = {
    rigorHistory: [{
      body: {
        featureId: "feat-gf",
        fitnessProjection: {
          outcomes: [
            { classId: 1, propertyId: "module-identity-ownership", outcome: "pass" },
            { classId: 3, propertyId: "boundary-check", outcome: "finding" },
            { classId: 5, propertyId: "navigation-currency", outcome: "unavailable" },
            { classId: 9, propertyId: "profile-drift", outcome: "unavailable", evidence: { source: "approved-design-package" } },
            { classId: 10, propertyId: "calibrated-friction-thresholds", outcome: "unavailable", evidence: { status: "unavailable", required: ["measured-calibration", "explicit-threshold-promotion"] } },
            { classId: 10, propertyId: "calibrated-friction-thresholds", outcome: "unavailable", evidence: { telemetryUnavailable: true, reason: "ledger-missing" } },
          ],
        },
      },
    }],
  };
  const gaps = readArchitectureFitnessGaps({ state, featureId: "feat-gf" });
  assert.equal(gaps.open.length, 3, JSON.stringify(gaps.open));
  assert.equal(gaps.hasBlockingGap, true);
  assert.equal(gaps.open.some((o) => o.classId === 9), false);
  assert.equal(gaps.open.some((o) => o.classId === 10 && o.evidence?.telemetryUnavailable === true), true);
  assert.equal(gaps.open.some((o) => o.classId === 5 && o.outcome === "unavailable"), true);
});

test("C106-S1: close-coordinator-support uses spawnSyncClosed and keeps CLOSE-GIT + git <subcmd> failed with host-boundary retry hint on EPERM/EACCES", async () => {
  const { git } = await import("./close-coordinator-support.mjs");
  const source = readFileSync(new URL("./close-coordinator-support.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /import\s*\{\s*spawnSync\s*\}\s*from\s*["']node:child_process["']/u);
  assert.match(source, /spawnSyncClosed/u);

  const root = mkdtempSync(join(tmpdir(), "c106-s1-close-git-"));
  try {
    for (const code of ["EPERM", "EACCES"]) {
      assert.throws(
        () => git(root, ["status", "--porcelain"], {
          spawn: () => ({ status: null, stdout: "", stderr: "", error: Object.assign(new Error(`spawnSync git ${code}`), { code }) }),
        }),
        (err) => {
          assert.equal(err.code, "CLOSE-GIT");
          assert.match(err.message, /git status failed/u);
          assert.match(err.message, new RegExp(code, "u"));
          assert.match(err.message, /sandbox|host/iu);
          return true;
        },
      );
    }

    assert.throws(
      () => git(root, ["rev-parse", "HEAD"], { spawn: () => ({ status: 128, stdout: "", stderr: "fatal" }) }),
      (err) => {
        assert.equal(err.code, "CLOSE-GIT");
        assert.equal(err.message, "git rev-parse failed");
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C112 (CX111-1 Option A Reallauf): feature-profile Critic PASS with open minors runs end-to-end through signed finish-feature --one-shot, backlog/state carry, audit-bundle verify, release verify-evidence-producer, and push-init", async () => {
  const { readdirSync } = await import("node:fs");
  const { generateKeyPairSync } = await import("node:crypto");
  const { basename } = await import("node:path");
  const { produceCriticDiagnostic } = await import("../lib/critic-diagnostic-producer.mjs");
  const { admitSessionCriticReview, finalizeSessionCriticReview } = await import("./session-critic-finalizer.mjs");
  const { parseCriticDispatchPreflightArgs } = await import("./critic-dispatch-preflight.mjs");
  const { issueCriticSourceReturn } = await import("../lib/critic-source-return.mjs");
  const { runHumanApproval } = await import("./po-human-approval.mjs");
  const { SLICE_QUEUE_SCHEMA } = await import("../lib/slice-queue.mjs");
  const { buildRootProjectCalibrationIdentity } = await import("../lib/project-calibration-identity.mjs");
  const { prepareConsumerVerify } = await import("../lib/consumer-verify.mjs");

  const root = mkdtempSync(join(tmpdir(), "c112-opt-a-reallauf-repo-"));
  const origin = mkdtempSync(join(tmpdir(), "c112-opt-a-reallauf-origin-"));
  const keyDir = mkdtempSync(join(tmpdir(), "c112-opt-a-reallauf-keys-"));
  const fakeHome = mkdtempSync(join(tmpdir(), "c112-opt-a-reallauf-home-"));
  const vepTmpBase = join(fileURLToPath(new URL("../../..", import.meta.url)), "scratch");
  mkdirSync(vepTmpBase, { recursive: true, mode: 0o700 });
  const vepTmp = mkdtempSync(join(vepTmpBase, "c112-reallauf-vep-"));
  const featureId = "feat-opt-a";
  const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, PIPELINE_VERIFY_TMP_ROOT: vepTmp, PIPELINE_TEST_NONINTERACTIVE: "1" };
  const cli = (scriptRel, args) => {
    const scriptPath = fileURLToPath(new URL(scriptRel, import.meta.url));
    const res = spawnSync(process.execPath, [scriptPath, ...args], { cwd: root, env, encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
    let body = null;
    const stdout = String(res.stdout ?? "").trim();
    try { body = JSON.parse(stdout); } catch {
      const idx = stdout.indexOf("{");
      if (idx >= 0) { try { body = JSON.parse(stdout.slice(idx)); } catch { body = null; } }
    }
    return { status: res.status, stdout, stderr: String(res.stderr ?? ""), body, text: `${stdout}\n${res.stderr ?? ""}` };
  };

  try {
    // 1. Seed real consumer repo + bare origin remote + real Ed25519 keypair + trust anchor
    b22Git(origin, ["init", "--bare", "-q", "-b", "main"]);
    b22Git(root, ["init", "-q", "-b", "main"]);
    b22Git(root, ["config", "user.name", "Reallauf"]);
    b22Git(root, ["config", "user.email", "reallauf@example.invalid"]);
    b22Git(root, ["remote", "add", "origin", origin]);
    const passphrase = "c112-reallauf-test-passphrase";
    const { publicKey: pubPem, privateKey: privPem } = generateKeyPairSync("ed25519", {
      privateKeyEncoding: { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const pubSha = digest(pubPem);
    const keyRef = "po-reallauf-key";
    writeFileSync(join(keyDir, "po-private.pem"), privPem, { mode: 0o600 });
    writeFileSync(join(keyDir, "po-public.pem"), pubPem, { mode: 0o644 });
    writeFileSync(join(keyDir, "trust-policy.json"), `${JSON.stringify({ keyReference: keyRef, publicKeySha256: pubSha, humanName: "PO" }, null, 2)}\n`, { mode: 0o600 });
    mkdirSync(join(fakeHome, ".agent-pipeline"), { recursive: true, mode: 0o700 });
    writeFileSync(join(fakeHome, ".agent-pipeline", "machine.json"), `${JSON.stringify({
      schema: "pipeline.machine-plane.v1",
      poKeyDirectory: keyDir,
      pushApprovalDefault: "signature",
      routing: null,
      language: null,
      session: null,
      usage: null,
      updatedAt: "2026-12-15T10:00:00.000Z",
    }, null, 2)}\n`, { mode: 0o600 });

    b22Put(root, ".claude/pipeline.yaml", [
      "schema: pipeline.manifest.v0",
      "governance:",
      "  guidelines_path: governance/guidelines",
      "  policies_path: governance/policies",
      "",
    ].join("\n"));
    const identity = buildRootProjectCalibrationIdentity({ rootDir: root });
    const projectIdentity = { schema: identity.schema, kind: identity.kind, rootSha256: identity.rootSha256 };
    b22Put(root, ".claude/pipeline.json", `${JSON.stringify({
      project: basename(root),
      projectIdentity,
      verify: "node --test tests/app.test.mjs",
    }, null, 2)}\n`);
    prepareConsumerVerify({ rootDir: root });
    b22Put(root, "project/critical-human-proof.json", `${JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v3",
      requiredKinds: ["push"],
      waivedKinds: [],
      trustAnchors: [{ keyReference: keyRef, publicKeySha256: pubSha }],
    }, null, 2)}\n`);
    b22Put(root, "project/push-threat-model.md", "# Push Threat Model\n\nAll pushes require signed PO approval.\n");
    b22Put(root, "governance/guidelines/review.md", "Review changed code carefully.\n");
    b22Put(root, "governance/policies/checklist.md", "- verify all criteria\n");
    b22Put(root, ".gitignore", "/scratch/\n/evidence/\n");
    b22Put(root, "README.md", "# Reallauf App\n\nMinimal consumer app for Option A verification.\n");
    b22Put(root, "docs/state.md", "# Project State\n\n## Next action\n\nImplement feat-opt-a.\n");
    b22Put(root, "telemetry/costs.md", "# Telemetry\n");
    b22Put(root, "src/app.mjs", "export const greeting = () => 'hello';\n");
    b22Put(root, "tests/app.test.mjs", "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greeting } from '../src/app.mjs';\ntest('greeting', () => assert.equal(greeting(), 'hello'));\n");

    const prdPath = `specs/${featureId}/prd.md`;
    const specPath = `specs/${featureId}/spec.md`;
    const planPath = `specs/${featureId}/plan.md`;
    const resultPath = `specs/${featureId}/result.md`;
    const unitPath = `specs/${featureId}/design/critic-review-unit.json`;
    const manifestPath = `specs/${featureId}/lifecycle.json`;
    b22Put(root, prdPath, "# Feature Option A PRD\n\nDeliver greeting improvement.\n");
    b22Put(root, specPath, "# Feature Option A Spec\n\n## Acceptance criteria\n\n- AC-1: WHEN greeting() is called, THE SYSTEM SHALL return 'hello world'.\n");
    b22Put(root, planPath, "# Feature Option A Plan\n\nUpdate src/app.mjs and tests/app.test.mjs.\n");
    b22Put(root, resultPath, "# Feature Option A Result\n\nImplemented greeting improvement.\n");
    const prdSha = digest(readFileSync(join(root, prdPath)));
    const specSha = digest(readFileSync(join(root, specPath)));
    const planSubmission = {
      schema: PLAN_SUBMISSION_SCHEMA, featureId, planPath: prdPath, planSha256: prdSha, specPath, specSha256: specSha,
      profile: "feature", profileSha256: h("f"), submittedBy: "fixture", submittedAt: "2026-12-15T10:00:00.000Z",
    };
    const resultSha = digest(readFileSync(join(root, resultPath)));
    b22Put(root, ".claude/pipeline-state.json", `${JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature: { id: featureId, planPath: prdPath, phase: "implementation" },
      planSubmission,
      planApproval: {
        schema: CURRENT_APPROVAL_SCHEMA,
        approvedBy: "PO",
        approvedAt: "2026-12-15T10:05:00.000Z",
        submissionSha256: sha256CanonicalJson(planSubmission),
        profileSha256: h("f"),
        poGateAuthority: {
          schema: "pipeline.po-gate-authority.v2",
          humanFacing: "en",
          sourceSha256: h("b"),
          runtimeSha256: h("c"),
          receiptSha256: h("d"),
          repositoryFingerprint: h("e"),
          planPath: prdPath,
          planSha256: prdSha,
          specPath,
          specSha256: specSha,
        },
        priorInvalidationSha256: null,
        designApprovalBinding: null,
        designApproval: null,
      },
      continuity: {
        schema: "pipeline.continuity.v0",
        featureId,
        revision: 1,
        runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null },
        authority: { prd: { path: prdPath, sha256: prdSha }, spec: { path: specPath, sha256: specSha }, result: { path: resultPath, sha256: resultSha } },
        queueHead: { packageId: "P1", actionId: "continuity-state", nextAction: "close", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null },
        blocker: null,
        acknowledgedFinal: null,
        resume: { mode: "immediate", sourceRevision: 1, reasonCode: "active-turn" },
        recovery: null,
        decisionTxn: null,
        closeTransition: null,
        capacity: { concurrencyLimit: 3, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
      },
      planApproved: true,
    }, null, 2)}\n`);
    b22Put(root, B22_COURSE, `${JSON.stringify({
      schema: SLICE_QUEUE_SCHEMA, feature: featureId,
      slices: [{ id: "OPT-A-1", title: "greeting update", state: "ready", dependsOn: [], writeScope: ["src/app.mjs", "tests/app.test.mjs"], readScope: [], tier: "implementor", commitMode: "host-commit", loadClass: "light" }],
    }, null, 2)}\n`);
    b22Put(root, unitPath, JSON.stringify({
      schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver greeting update",
      specPath, logicalWorkIds: ["OPT-A-1", "OPT-A-2"], criterionIds: ["AC-1"],
      deliveryBoundary: { mainRef: "refs/heads/main" }, singletonRationale: null,
    }));
    const sha = (p) => digest(readFileSync(join(root, p)));
    b22Put(root, `specs/${featureId}/acceptance.md`, "# Pending\n");
    b22Put(root, `specs/${featureId}/evidence/seed.json`, "{\"seed\":true}\n");
    const manifest = {
      schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 1 }, state: "approved", candidate: null, supersedes: null,
      artifacts: [
        { class: "prd", path: prdPath, sha256: sha(prdPath), authority: true, mutability: "mutable", retention: "active" },
        { class: "spec", path: specPath, sha256: sha(specPath), authority: true, mutability: "mutable", retention: "active" },
        { class: "design", path: unitPath, sha256: sha(unitPath), authority: false, mutability: "immutable", retention: "retain" },
        { class: "acceptance", path: `specs/${featureId}/acceptance.md`, sha256: sha(`specs/${featureId}/acceptance.md`), authority: false, mutability: "mutable", retention: "active" },
        { class: "result", path: resultPath, sha256: sha(resultPath), authority: false, mutability: "mutable", retention: "active" },
        { class: "candidate-evidence", path: `specs/${featureId}/evidence/seed.json`, sha256: sha(`specs/${featureId}/evidence/seed.json`), authority: false, mutability: "immutable", retention: "retain" },
      ],
    };
    b22Put(root, manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const genesis = b22Commit(root, ["."], "chore: seed consumer repo");

    // 2. Real Goldfish product commit + attested dispatch record
    b22Put(root, "src/app.mjs", "export const greeting = () => 'hello world';\n");
    b22Put(root, "tests/app.test.mjs", "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greeting } from '../src/app.mjs';\ntest('greeting', () => assert.equal(greeting(), 'hello world'));\n");
    const candidate = b22Commit(root, ["src/app.mjs", "tests/app.test.mjs"], "feat(app): update greeting\n\nAI-Assisted: true\nDispatch: OPT-A-1 (goldfish)");
    b22Put(root, "scratch/briefing-OPT-A-1.md", `<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify({ schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: "OPT-A-1", candidateCommit: genesis, runner: "claude", role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor", model: "sonnet", effort: "medium", rulesetSha: "0.7.0+claude.20261215000000.abcdef1", allowedPaths: ["src/app.mjs", "tests/app.test.mjs"], criticDecision: b22Required() })}\n-->\n`);
    b22Put(root, "scratch/handback-OPT-A-1.txt", "Delivered OPT-A-1 greeting update.\n");
    b22Put(root, "evidence/OPT-A-1-red-evidence.txt", "command: node --test tests/app.test.mjs\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError\n--- stderr ---\n");
    b22Put(root, "scratch/attested-OPT-A-1.json", `${JSON.stringify({ schema: "pipeline.dispatch-attested-request.v1", briefingPath: "scratch/briefing-OPT-A-1.md", handbackPath: "scratch/handback-OPT-A-1.txt", commits: [candidate] }, null, 2)}\n`);
    const written = cli("./dispatch-record-write.mjs", ["--repo-root", root, "--attested-request", "scratch/attested-OPT-A-1.json"]);
    assert.equal(written.status, 0, written.text);
    b22Git(root, ["add", "-f", "--", "evidence/dispatch-record-OPT-A-1.json"]);
    b22Git(root, ["-c", "user.name=Reallauf", "-c", "user.email=reallauf@example.invalid", "commit", "-q", "-m", "chore(evidence): persist OPT-A-1 dispatch record"]);
    const reviewCandidate = b22Git(root, ["rev-parse", "HEAD"]);

    // 3. Real full Verify (--mode critic) + diagnostic + preflight + admit + real source-issued PASS verdict with 2 OPEN MINORS (NO approve-residual-acceptance!)
    const criticVerifyPath = `specs/${featureId}/evidence/critic-verify-${reviewCandidate.slice(0, 12)}.json`;
    const cvRun = cli("./verify-evidence-producer.mjs", ["--root", root, "--mode", "critic", "--base", reviewCandidate, "--commit", reviewCandidate, "--out", criticVerifyPath]);
    assert.equal(cvRun.status, 0, cvRun.text);
    const logPath = `specs/${featureId}/evidence/targeted-r1.log`;
    const diagnosticPath = `specs/${featureId}/evidence/diagnostic-r1.json`;
    const capturedPath = `evidence/${featureId}-targeted-r1.log`;
    const produced = produceCriticDiagnostic({ root, candidate: reviewCandidate, specPath, guardrailPaths: B22_GUARDRAILS, command: [process.execPath, "--test", "tests/app.test.mjs"], logPath: capturedPath, fullVerifyPath: criticVerifyPath });
    b22Put(root, logPath, readFileSync(join(root, capturedPath)));
    produced.targeted.log.path = logPath;
    b22Put(root, diagnosticPath, JSON.stringify(produced));
    const manifestObj = JSON.parse(readFileSync(join(root, manifestPath), "utf8"));
    for (const p of [criticVerifyPath, logPath, diagnosticPath]) manifestObj.artifacts.push({ class: "candidate-evidence", path: p, sha256: sha(p), authority: false, mutability: "immutable", retention: "retain" });
    writeFileSync(join(root, manifestPath), `${JSON.stringify(manifestObj, null, 2)}\n`);
    const registration = b22Commit(root, [manifestPath, criticVerifyPath, logPath, diagnosticPath], "chore(evidence): register critic verify and diagnostic");
    const preflightArgv = ["--root", root, "--base", genesis, "--candidate", reviewCandidate, "--spec", specPath, "--evidence", diagnosticPath, "--registration-commit", registration];
    const preflight = cli("./critic-dispatch-preflight.mjs", preflightArgv);
    assert.equal(preflight.body?.status, "packet-ready", preflight.text);

    const packetId = "e1".repeat(16);
    const minorVerdict = {
      pass: true,
      findings: [
        { severity: "minor", spec_ref: "AC-1", gap: "Greeting function lacks JSDoc comment.", risk: "Minor readability gap.", evidence: "src/app.mjs:1" },
        { severity: "minor", spec_ref: "AC-1", gap: "Test does not assert non-empty return type explicitly.", risk: "Minor test clarity gap.", evidence: "tests/app.test.mjs:4" },
      ],
      deliberately_not_flagged: ["runtime behavior verified by tests/app.test.mjs"],
      briefing_violations: [],
      trajectory_verdict: "consistent",
      trajectory_evidence: "Verified targeted test run and diff.",
    };
    const criticReq = {
      preflightInput: parseCriticDispatchPreflightArgs(preflightArgv),
      taskId: "OPT-A-1", projectId: "reallauf", sessionId: "session-opt-a-1", packetId,
      route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" },
      verdict: minorVerdict,
    };
    admitSessionCriticReview(criticReq, {});
    const srcRet = issueCriticSourceReturn({
      commonDir: join(root, ".git"), runner: "codex",
      input: { hook_event_name: "SubagentStop", agent_type: "critic", last_assistant_message: `Review complete.\n\`\`\`json\n${JSON.stringify(minorVerdict, null, 2)}\n\`\`\`\n` },
    });
    assert.equal(srcRet.status, "issued", JSON.stringify(srcRet));
    const finalized = finalizeSessionCriticReview(criticReq, {});
    assert.equal(finalized.status, "completed", JSON.stringify(finalized));
    assert.equal(finalized.independence, "source-issued-origin", JSON.stringify(finalized));
    b22Commit(root, finalized.lineage.commitPaths, "chore(critic): register passing round with 2 minors");

    // 4. REAL CLI finish-feature.mjs --one-shot (Stop 1: must NOT stop at ONESHOT-CRITIC-MINORS-CLEARING-REQUIRED; must stop at ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED with minor disclosure!)
    const stop1 = cli("./finish-feature.mjs", ["--one-shot", "--root", root, "--by", "PO", "--architecture-impact", "architecture-conforms", "--critic-packet-id", packetId]);
    assert.equal(stop1.body?.status, "stopped", stop1.text);
    assert.equal(stop1.body?.stop?.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", `expected signature stop (not minors clearing), got: ${stop1.text}`);
    const reqRel = stop1.body?.acceptanceRequest;
    assert.ok(typeof reqRel === "string" && reqRel.startsWith("scratch/acceptance-request-"), stop1.text);
    const reqJson = JSON.parse(readFileSync(join(root, reqRel), "utf8"));
    const expectedDisclosure = `Critic minor findings (carried to backlog): 2 open minor(s) from passed Critic round ${packetId} (carried to docs/state.md and backlog/items/)`;
    assert.ok(reqJson.openChecks.includes(expectedDisclosure), `missing disclosure in request.openChecks: ${JSON.stringify(reqJson.openChecks)}`);

    // 5. REAL po-human-approval.mjs sign-intent (real OpenSSL Ed25519 signing + verify rendered human disclosure!)
    const capturedChunks = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    let signed;
    process.stdout.write = (chunk, ...rest) => {
      capturedChunks.push(String(chunk));
      return true;
    };
    try {
      signed = runHumanApproval(
        ["sign-intent", "--repo-root", root, "--directory", keyDir, "--request", reqRel],
        {
          isTTY: true,
          spawn: (cmd, args, opts) => {
            const list = Array.isArray(args) ? [...args] : [];
            if (list.includes("pkeyutl") && list.includes("-sign")) list.push("-passin", `pass:${passphrase}`);
            return spawnSync(cmd, list, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
          },
        },
      );
    } finally {
      process.stdout.write = origWrite;
    }
    assert.equal(signed.ok, true, JSON.stringify(signed));
    assert.equal(signed.code, "PO-HUMAN-SIGN-INTENT-READY", JSON.stringify(signed));
    const signOutput = capturedChunks.join("");
    assert.ok(signOutput.includes(expectedDisclosure), `PO signing terminal must disclose open minors:\n${signOutput}`);
    const proofRel = reqRel.replace("request", "proof");
    assert.equal(existsSync(join(root, proofRel)), true, `proof file missing: ${proofRel}`);

    // 6. REAL CLI finish-feature.mjs --one-shot --acceptance-proof -> closed-local!
    const close2 = cli("./finish-feature.mjs", ["--one-shot", "--root", root, "--by", "PO", "--architecture-impact", "architecture-conforms", "--critic-packet-id", packetId, "--acceptance-proof", proofRel]);
    assert.equal(close2.status, 0, close2.text);
    assert.equal(close2.body?.status, "closed-local", close2.text);

    // Verify docs/state.md + backlog/items/ + acceptance.md (2 minor items, ZERO bogus duplicate open-minor-ochk item!)
    const stateMd = readFileSync(join(root, "docs/state.md"), "utf8");
    assert.ok(stateMd.includes("Greeting function lacks JSDoc comment."), `docs/state.md missing minor 1:\n${stateMd}`);
    assert.ok(stateMd.includes("Test does not assert non-empty return type explicitly."), `docs/state.md missing minor 2:\n${stateMd}`);
    const backlogDir = join(root, "backlog/items");
    assert.equal(existsSync(backlogDir), true, "backlog/items must exist");
    const minorFiles = readdirSync(backlogDir).filter((f) => f.includes("open-minor"));
    assert.equal(minorFiles.length, 2, `expected exactly 2 open-minor backlog items (no duplicate ochk), got: ${JSON.stringify(minorFiles)}`);
    assert.equal(minorFiles.some((f) => f.includes("open-minor-ochk")), false, `unexpected duplicate ochk item: ${JSON.stringify(minorFiles)}`);
    const accMd = readFileSync(join(root, `specs/${featureId}/acceptance.md`), "utf8");
    assert.ok(accMd.includes(expectedDisclosure), `acceptance.md missing minor disclosure:\n${accMd}`);

    // 7. REAL CLI audit-bundle.mjs verify -> verified!
    const bundleParent = join(root, "audit-bundles", featureId);
    assert.equal(existsSync(bundleParent), true, "audit-bundles/<feature> must exist");
    const bundleDirs = readdirSync(bundleParent);
    assert.equal(bundleDirs.length, 1, JSON.stringify(bundleDirs));
    const bundlePath = join(bundleParent, bundleDirs[0]);
    const verified = cli("./audit-bundle.mjs", ["verify", "--bundle", bundlePath]);
    assert.equal(verified.status, 0, verified.text);
    assert.equal(verified.body?.status, "verified", verified.text);

    // 8. REAL CLI verify-evidence-producer.mjs --mode release -> exit 0!
    const vep = cli("./verify-evidence-producer.mjs", ["--root", root, "--mode", "release", "--critic-packet-id", packetId, "--critic-evidence-feature-id", featureId, "--out", "evidence/verify-latest.json"]);
    assert.equal(vep.status, 0, vep.text);

    // 9. REAL CLI push-init.mjs -> reaches signature-required with ZERO critic-bound-verify / CVL / RESIDUAL blockers!
    const push = cli("./push-init.mjs", ["--root", root, "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"]);
    assert.equal(push.body?.outcome, "signature-required", `push-init must reach signature-required cleanly: ${push.text}`);
    assert.equal(push.body?.ready, true, push.text);
    const failedChecks = (push.body?.checks ?? []).filter((c) => c.ok === false);
    assert.deepEqual(failedChecks, [], `unexpected failing push-init checks: ${JSON.stringify(failedChecks)}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(origin, { recursive: true, force: true });
    rmSync(keyDir, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(vepTmp, { recursive: true, force: true });
  }
});
