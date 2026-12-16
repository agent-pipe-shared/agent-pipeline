// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import test from "node:test";

import { createHash, generateKeyPairSync, sign as nodeSign } from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { finishFeature, oneShotClose } from "./finish-feature.mjs";
import { gateChangeAcknowledgementRepair } from "../lib/gate-definition-changes.mjs";
import { canonical, createPoApprovalIntent } from "../lib/po-approval-proof.mjs";
import { readHumanApprovalMode } from "../lib/critical-human-proof-policy-read.mjs";
import { humanCommandLine } from "../lib/human-command-render.mjs";
import { renderPoTerminalCommand } from "../lib/copy-safe-command.mjs";
import { validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { closeSbom } from "../lib/sbom-close.mjs";
import { applyAcceptanceSection, createFeatureAcceptanceRequest as d1CreateRequest, describeFeatureAcceptanceRequest, readAcceptanceRecord, renderAcceptanceSection } from "../lib/close-acceptance-record.mjs";
import { syncPublicCurrentState } from "./pipeline-state.mjs";
import { buildAuditBundle, planAuditBundle, verifyAuditBundleSync } from "../lib/audit-bundle.mjs";
import { prepareAuditProofFollowUp } from "../lib/audit-proof-collection.mjs";

function response(value) { return { status: 0, stdout: JSON.stringify(value), stderr: "" }; }
function closeAction(criticVerifyLifecycle) {
  return { executable: process.execPath, argv: [new URL("./pipeline-state.mjs", import.meta.url).pathname,
    "close-feature", "--by", "PO", "--architecture-impact", "no-architecture-impact",
    "--coordinator-lifecycle", "feature-abc", "--coordinator-sha256", "a".repeat(64),
    "--critic-verify-lifecycle", criticVerifyLifecycle] };
}
const POSTIMAGE_PASS = { status: 0, stdout: "{\"schema\":\"pipeline.close-postimage-scan.v1\",\"status\":\"pass\",\"blocking\":false,\"findings\":[]}\n", stderr: "" };
const POSTIMAGE_BLOCK = { status: 2, stdout: "{\"schema\":\"pipeline.close-postimage-scan.v1\",\"status\":\"findings\",\"blocking\":true,\"findings\":[{\"rule\":\"generic-api-key\",\"path\":\"audit-bundles/feature-abc/dispatch-records/briefing-copy.json\",\"line\":7}]}\n", stderr: "" };
function fixture() {
  const criticVerifyLifecycle = "b".repeat(64);
  const calls = [];
  let phase = 0;
  const runner = (executable, argv) => {
    if (argv.includes("--close-postimages")) return POSTIMAGE_PASS; // C29 (C2): the postimage secret check, not part of the call order asserted below
    calls.push([executable, argv]);
    if (argv[0].endsWith("pipeline-state.mjs")) return { status: 0, stdout: "Feature closed", stderr: "" };
    const sub = argv[1];
    if (sub.startsWith("plan-")) {
      phase += 1;
      const planSha256 = `${phase}`.padEnd(64, "a");
      return response({ planSha256, nextAction: { executable: process.execPath, argv: [new URL("./close-coordinator.mjs", import.meta.url).pathname, sub.replace("plan-", "apply-"), ...argv.slice(2), "--plan-sha256", planSha256, "--activate"] } });
    }
    if (sub.startsWith("apply-")) {
      const prepared = sub === "apply-transition" && argv.includes("feature-close-prepared");
      return response({ status: "applied", ...(prepared ? { stateSha256: "a".repeat(64), nextAction: closeAction(criticVerifyLifecycle) } : {}) });
    }
    throw new Error(`unexpected ${sub}`);
  };
  return { calls, runner, criticVerifyLifecycle };
}
test("one-shot driver CAS-plans every close transition then invokes only the bound State action", () => {
  const f = fixture();
  const result = finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle, lifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: f.runner,
  });
  assert.equal(result.status, "closed");
  assert.equal(f.calls.length, 7);
  assert.deepEqual(f.calls.slice(0, 6).map(([, argv]) => argv[1]), ["plan-start", "apply-start", "plan-transition", "apply-transition", "plan-transition", "apply-transition"]);
  for (const [, argv] of f.calls.filter(([, argv]) => argv[1]?.startsWith("apply-"))) {
    assert.equal(argv.at(-1), "--activate", "the coordinator accepts a bare boolean flag, not --activate true");
  }
  assert.equal(f.calls[4][1].at(f.calls[4][1].indexOf("--critic-verify-lifecycle") + 1), f.criticVerifyLifecycle);
  assert.equal(f.calls.at(-1)[1][1], "close-feature");
});

test("C29-C2: a blocking secret in the close outputs stops before the State close (point B); the feature stays open and the rerun resumes", () => {
  const f = fixture();
  const runner = (executable, argv) => (argv.includes("--close-postimages") ? POSTIMAGE_BLOCK : f.runner(executable, argv));
  assert.throws(() => finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle, lifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: runner,
  }), (error) => error.code === "FINISH-CLOSE-POSTIMAGE-SECRET" && error.lifecycleId === "feature-abc"
    && /briefing-copy\.json:7 \(generic-api-key\)/u.test(error.message) && /--resume-lifecycle-id feature-abc/u.test(error.message) && /gitleaks-repair-ignore\.mjs/u.test(error.message));
  assert.equal(f.calls.some(([, argv]) => argv[1] === "close-feature"), false, "the State close never ran");
});

test("resume from a checkpoint reuses the same lifecycle without repeating start or checkpoint effects", () => {
  const f = fixture();
  const runner = (executable, argv) => argv[1] === "inspect"
    ? response({ identity: { lifecycleId: "feature-abc", featureId: "feature-abc" }, coordinator: { phase: "checkpointed" } })
    : f.runner(executable, argv);
  const result = finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle, resumeLifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: runner,
  });
  assert.equal(result.lifecycleId, "feature-abc");
  assert.deepEqual(f.calls.map(([, argv]) => argv[1]), ["plan-transition", "apply-transition", "close-feature"]);
});

test("resume of a prepared close uses only its recorded operation digest and one State action", () => {
  const f = fixture();
  const digest = "d".repeat(64);
  const calls = [];
  const runner = (executable, argv) => {
    if (argv.includes("--close-postimages")) return POSTIMAGE_PASS;
    calls.push(argv);
    if (argv[1] === "inspect") return response({ identity: { lifecycleId: "feature-abc", featureId: "feature-abc" }, coordinator: { phase: "feature-close-prepared", architectureImpact: "no-architecture-impact", featureCloseAudit: { criticVerifyLifecycleId: f.criticVerifyLifecycle }, effects: [{ operationSha256: digest }] } });
    if (argv[1] === "apply-transition") return response({ status: "replayed", stateSha256: "a".repeat(64), nextAction: closeAction(f.criticVerifyLifecycle) });
    if (argv[1] === "close-feature") return { status: 0, stdout: "Feature closed", stderr: "" };
    throw new Error(`unexpected ${argv[1]}`);
  };
  const result = finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle, resumeLifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: runner,
  });
  assert.equal(result.status, "closed");
  assert.deepEqual(calls.map(argv => argv[1]), ["inspect", "apply-transition", "close-feature"]);
  assert.equal(calls[1].at(calls[1].indexOf("--plan-sha256") + 1), digest);
  assert.equal(calls[1].at(-1), "--activate");
});

test("resume rejects a different feature or changed close binding before mutation", () => {
  const f = fixture();
  const calls = [];
  const runner = (_executable, argv) => {
    calls.push(argv);
    return response({ identity: { lifecycleId: "feature-abc", featureId: "another-feature" }, coordinator: { phase: "checkpointed" } });
  };
  assert.throws(() => finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle, resumeLifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: runner,
  }), error => error.code === "FINISH-RESUME-STATE");
  // C23 (Antigravity greenfield C): the refusal names what it would accept.
  assert.throws(() => finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "none", auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle }, { realpathSyncFn: value => value, runCommand: runner }),
    error => error.code === "FINISH-IMPACT" && /no-architecture-impact/u.test(error.message) && /architecture-conforms/u.test(error.message));
  assert.deepEqual(calls.map(argv => argv[1]), ["inspect"]);
});

test("prepared resume refuses a changed architecture disposition or Critic/Verify receipt", () => {
  const f = fixture();
  const calls = [];
  const runner = (_executable, argv) => {
    calls.push(argv);
    return response({ identity: { lifecycleId: "feature-abc", featureId: "feature-abc" },
      coordinator: { phase: "feature-close-prepared", architectureImpact: "architecture-conforms",
        featureCloseAudit: { criticVerifyLifecycleId: f.criticVerifyLifecycle },
        effects: [{ operationSha256: "d".repeat(64) }] } });
  };
  assert.throws(() => finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact",
    auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle,
    resumeLifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: runner,
  }), error => error.code === "FINISH-RESUME-BINDING");
  assert.deepEqual(calls.map(argv => argv[1]), ["inspect"]);
});

test("a plan without the exact coordinator apply argv cannot trigger any apply or State action", () => {
  const f = fixture();
  const runner = (executable, argv) => {
    const reply = f.runner(executable, argv);
    if (argv[1] === "plan-start") {
      const plan = JSON.parse(reply.stdout);
      plan.nextAction.argv.push("true");
      return response(plan);
    }
    return reply;
  };
  assert.throws(() => finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle, lifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: runner,
  }), error => error.code === "FINISH-PLAN-ACTION" && error.lifecycleId === "feature-abc");
  assert.deepEqual(f.calls.map(([, argv]) => argv[1]), ["plan-start"]);
});

test("a denied final State write reports the resumable lifecycle without claiming closed", () => {
  const f = fixture();
  const runner = (executable, argv) => argv[1] === "close-feature"
    ? { status: 2, stdout: "", stderr: "State denied the close" }
    : f.runner(executable, argv);
  assert.throws(() => finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact",
    auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle,
    lifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: runner,
  }), error => error.code === "FINISH-CLOSE" && error.lifecycleId === "feature-abc");
  assert.equal(f.calls.filter(([, argv]) => argv[1] === "apply-transition").length, 2);
});
test("unsafe request paths and unbound final actions fail before State close", () => {
  assert.throws(() => finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "../escape", criticVerifyLifecycle: "b".repeat(64) }, {
    realpathSyncFn: value => value,
  }), error => error.code === "FINISH-AUDIT-REQUEST");
  const f = fixture();
  const broken = (executable, argv) => {
    const reply = f.runner(executable, argv);
    if (argv[1] === "apply-transition" && argv.includes("feature-close-prepared")) return response({ status: "applied", nextAction: { executable: process.execPath, argv: ["untrusted", "close-feature"] } });
    return reply;
  };
  assert.throws(() => finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle, lifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: broken,
  }), error => error.code === "FINISH-CLOSE-ACTION");
});
test("a missing or substituted Critic/Verify lifecycle ID never reaches the coordinator", () => {
  const f = fixture();
  assert.throws(() => finishFeature({ rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "specs/feature/audit-request.json", lifecycleId: "feature-abc" }, {
    realpathSyncFn: value => value,
    readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }),
    runCommand: f.runner,
  }), error => error.code === "FINISH-CRITIC-VERIFY");
  assert.equal(f.calls.length, 0);
});

test("a lost close response resumes from the durable closed State without a second mutation", () => {
  const f = fixture();
  const auditReceiptSha256 = "c".repeat(64);
  const prior = { identity: { lifecycleId: "feature-abc", featureId: "feature-abc" },
    stateSha256: "a".repeat(64), coordinator: { phase: "feature-close-prepared", revision: 3,
      architectureImpact: "no-architecture-impact", featureCloseAudit: {
        auditReceiptSha256, criticVerifyLifecycleId: f.criticVerifyLifecycle,
      } } };
  const state = { closedFeatures: [{ id: "feature-abc", closedBy: "PO",
    architectureImpact: "no-architecture-impact", coordinatorClose: {
      lifecycleId: "feature-abc", stateSha256: prior.stateSha256,
      revision: 3, phase: "feature-close-prepared",
    }, auditReference: { auditReceiptSha256, criticVerifyLifecycleId: f.criticVerifyLifecycle } }] };
  const calls = [];
  const runner = (_executable, argv) => { calls.push(argv); return response(prior); };
  const input = { rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact",
    auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle,
    resumeLifecycleId: "feature-abc" };
  const deps = { realpathSyncFn: value => value, readFileSyncFn: () => JSON.stringify(state), runCommand: runner };
  const result = finishFeature(input, deps);
  assert.equal(result.status, "closed");
  assert.equal(result.closeOutput, "already-closed");
  assert.deepEqual(calls.map(argv => argv[1]), ["inspect"]);
  assert.equal(finishFeature(input, deps).closeOutput, "already-closed");
  assert.deepEqual(calls.map(argv => argv[1]), ["inspect", "inspect"]);
  assert.throws(() => finishFeature({ ...input, resumeLifecycleId: null }, deps),
    error => error.code === "FINISH-FEATURE");
  assert.deepEqual(calls.map(argv => argv[1]), ["inspect", "inspect"]);
});

test("closed-State recovery rejects a mismatched actor, audit, or coordinator without State writes", () => {
  const criticVerifyLifecycle = "b".repeat(64);
  const auditReceiptSha256 = "c".repeat(64);
  const prior = { identity: { lifecycleId: "feature-abc", featureId: "feature-abc" },
    stateSha256: "a".repeat(64), coordinator: { phase: "feature-close-prepared", revision: 3,
      architectureImpact: "no-architecture-impact", featureCloseAudit: {
        auditReceiptSha256, criticVerifyLifecycleId: criticVerifyLifecycle,
      } } };
  const closed = { id: "feature-abc", closedBy: "PO", architectureImpact: "no-architecture-impact",
    coordinatorClose: { lifecycleId: "feature-abc", stateSha256: prior.stateSha256,
      revision: 3, phase: "feature-close-prepared" },
    auditReference: { auditReceiptSha256, criticVerifyLifecycleId: criticVerifyLifecycle } };
  const calls = [];
  const runner = (_executable, argv) => { calls.push(argv); return response(prior); };
  const input = { rootDir: "/repo", by: "PO", architectureImpact: "no-architecture-impact",
    auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle,
    resumeLifecycleId: "feature-abc" };
  for (const changed of [
    { input: { ...input, by: "Another" }, closed },
    { input, closed: { ...closed, auditReference: { ...closed.auditReference, auditReceiptSha256: "d".repeat(64) } } },
    { input, closed: { ...closed, coordinatorClose: { ...closed.coordinatorClose, revision: 2 } } },
  ]) {
    assert.throws(() => finishFeature(changed.input, { realpathSyncFn: value => value,
      readFileSyncFn: () => JSON.stringify({ closedFeatures: [changed.closed] }), runCommand: runner }),
    error => error.code === "FINISH-RESUME-CLOSED-MISMATCH" && error.lifecycleId === "feature-abc");
  }
  assert.deepEqual(calls.map(argv => argv[1]), ["inspect", "inspect", "inspect"]);
});

// ---- P3 (C20D-P3-ONE-SHOT-CLOSE, AC-108): feature close is one agent command up to the commit, then one more call to closed-local ----
const sha256Of = (value) => createHash("sha256").update(value).digest("hex");
const STATE_PATH = ".claude/pipeline-state.json";
const COORD = new URL("./close-coordinator.mjs", import.meta.url).pathname;
const STATE_WRITER = new URL("./pipeline-state.mjs", import.meta.url).pathname;
// C30D-G1: the shape `reconcileSigningRoute` prints (boundedCopySafeCommand's `{ executable, argv, command, copyCommand }` plus the kind, subject and boundary): the PO's line is its `command`.
const SIGNATURE_COMMAND = { executable: "node", argv: ["po-human-approval.mjs", "authorize-critical", "--kind", "feature-package-reconcile"], command: "node po-human-approval.mjs authorize-critical --kind feature-package-reconcile", copyCommand: { maxColumns: 100, posix: null, powershell: null, cmd: null }, kind: "feature-package-reconcile", requiresPoApproval: true, executionBoundary: "attended-external-terminal", executed: false };
// C22 (CGR-06, restated in place, QG-04): the one-shot now asks the human once before its irreversible part, so every fixture input carries the
// human's recorded answer unless a case sets `acceptance: false` to examine the question itself. `handover` / `telemetry` seed the files the
// tracked-effects digest reads; with neither, no handover writer is called and the call lists of the existing cases stay as they were.
function oneShotFixture({ continuity = false, resultBound = true, verifyRed = false, securityBlocking = false, packetOnDisk = true, startPhase = null, closed = false, acknowledgementMissing = false, addendaWritten = false, acceptance = true, handover = false, telemetry = false, criticStanding = { status: "passed" }, residualOnRecord = false, language = null, postimageBlocking = false, gateChangesUnproven = false, bootstrap = "refused", ownerRoute = false, movedAside = false, correctionRound = false, acceptanceMode = "chat", addendaPaths = null } = {}) {
  // C33-ACC-S1 (ADR-0106 stage 1): every acceptance case runs on the chat path, so the fixture COMMITS `gates.human_approval: chat` (what the committed-bytes reader needs to return chat); `acceptanceMode: null` commits no pipeline.user.yaml at all
  // (the reader's fail-closed default, signature), for the cases that write their own pipeline.user.yaml and for the cases of the signature route.
  // C30D-G1: `bootstrap` names what the Result bootstrap stand-ins answer (a refused plan by default, so the cases written before the close ran the bootstrap itself keep their stop); `ownerRoute` gives the repository a session-authority catalogue.
  const independenceChecks = []; const gateChangeChecks = []; const ownerRouteCalls = []; const scanArgvs = []; let retired = false; let bootstrapped = false;
  const root = realpathSync(mkdtempSync(join(tmpdir(), "one-shot-close-")));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  git("init", "-q"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid");
  mkdirSync(join(root, ".claude")); mkdirSync(join(root, "specs/feature-abc/evidence"), { recursive: true });
  writeFileSync(join(root, "specs/feature-abc/result.md"), "# Result\n");
  const resultSha = sha256Of("# Result\n");
  const stateValue = (nextAction) => ({ schema: "pipeline.state.v0", activeFeature: { id: "feature-abc" }, ...(residualOnRecord ? { residualAcceptance: { lastAccepted: { findings: [] } } } : {}),
    ...(continuity ? { continuity: { revision: retired || bootstrapped ? 4 : 3, ...(correctionRound ? { resultRetirements: [{ reason: "declined-acceptance" }] } : {}), ...(language === null ? {} : { runtime: { humanFacingLanguage: language } }), queueHead: { nextAction }, authority: { result: (resultBound || bootstrapped) && !retired ? { path: "specs/feature-abc/result.md", sha256: resultSha } : null } } } : {}) });
  const writeState = (value) => writeFileSync(join(root, STATE_PATH), `${JSON.stringify(value)}\n`);
  writeState(closed ? { schema: "pipeline.state.v0", closedFeatures: [{ id: "feature-abc" }] } : stateValue("review"));
  if (acceptanceMode !== null) writeFileSync(join(root, "pipeline.user.yaml"), `gates:\n  human_approval: ${acceptanceMode}\n`);
  if (handover) { mkdirSync(join(root, "project")); mkdirSync(join(root, "docs")); writeFileSync(join(root, "project/pipeline.json"), `${JSON.stringify({ handover: "docs/state.md" })}\n`); writeFileSync(join(root, "docs/state.md"), "# State\n\n## Current state\n\nFeature `feature-abc` is active in implementation.\n"); }
  if (telemetry) { mkdirSync(join(root, "telemetry")); writeFileSync(join(root, "telemetry/costs.md"), "| session | cost |\n"); }
  git("add", "-A"); git("commit", "-q", "-m", "baseline");
  const packetId = "a".repeat(32); const lifecycleId = "c".repeat(64);
  if (packetOnDisk) mkdirSync(join(root, ".git/agent-pipeline/critic-packets", packetId), { recursive: true });
  if (ownerRoute) { mkdirSync(join(root, ".git/agent-pipeline/session-authority"), { recursive: true }); writeFileSync(join(root, ".git/agent-pipeline/session-authority/catalogue.json"), "{}\n"); mkdirSync(join(root, ".git/agent-pipeline/publication-close/lc-1"), { recursive: true }); }
  // C30I-S7 (AC-110): `movedAside` is the repository after a PO-run `session-authority-repair.mjs move-aside`: the catalogue is gone, the registry sits retained under session-authority-abandoned (the directory name is the one the move-aside writes), and the close lifecycle lc-1 stays open.
  if (movedAside) {
    const aside = join(root, ".git/agent-pipeline/session-authority-abandoned/20261117101500-0a1b2c3d-repair-move-aside");
    mkdirSync(aside, { recursive: true }); writeFileSync(join(aside, "catalogue.json"), "{}\n"); writeFileSync(join(aside, "repair.json"), `${JSON.stringify({ schema: "pipeline.session-authority-repair-move-aside.v1", reason: "fixture", movedAt: "2026-11-17T10:15:00.000Z" })}\n`);
    mkdirSync(join(root, ".git/agent-pipeline/publication-close/lc-1"), { recursive: true });
  }
  const calls = []; let phase = startPhase ?? "none"; let addendaPending = addendaWritten;
  const json = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: "" });
  const flag = (argv, name) => argv[argv.indexOf(name) + 1];
  const runner = (executable, argv) => {
    if (executable === "git") return spawnSync("git", argv, { cwd: root, encoding: "utf8" });
    // The owner route forwards the State argv after `--` to the same State writer stand-ins.
    // C30I-S7: like the real route (COR-NO-CATALOGUE), the stand-in refuses a repository without a catalogue, so a close that picks the owner route there cannot pass green.
    if (argv[0].split("/").at(-1) === "continuity-owner-route.mjs") {
      const inner = argv.slice(argv.indexOf("--") + 1); ownerRouteCalls.push(inner);
      if (!existsSync(join(root, ".git/agent-pipeline/session-authority/catalogue.json"))) return { status: 2, stdout: "", stderr: "COR-NO-CATALOGUE: this project has no session-authority catalogue, so the entry needs no owner: run it on the direct route\n" };
      return runner(executable, [STATE_WRITER, ...inner]);
    }
    const script = argv[0].split("/").at(-1); const sub = argv[1];
    if (script === "close-coordinator.mjs" && sub === "critic-standing") return json(criticStanding);
    if (script === "close-coordinator.mjs" && sub === "critic-independence") { independenceChecks.push(flag(argv, "--packet")); return json(acknowledgementMissing ? { status: "acknowledgement-required", code: "CLOSE-CRITIC-CALLER-AUTHORED", message: "authored by the calling agent; record it with approve-critic-acknowledgement" } : { status: "satisfied" }); }
    if (script === "close-coordinator.mjs" && sub === "critic-addenda") return json(addendaPending ? { status: "written", commitPaths: addendaPaths ?? ["specs/feature-abc/evidence/critic-addendum-r1.json"], subject: "chore(evidence): bind the Critic course to the delivery records", message: "written" } : { status: "none" });
    // ADR-0096: the read-only gate-change readback; a proven range carries its record, which the close writes into the evidence.
    if (script === "close-coordinator.mjs" && sub === "gate-changes") { gateChangeChecks.push(flag(argv, "--root")); return json(gateChangesUnproven
      ? { schema: "pipeline.close-gate-changes.v1", status: "unproven", unproven: ["GS-1 pipeline.user.yaml changed in 0123456789ab: no proof"], repair: "the PO acknowledges the unproven gate-definition changes once for this range: run node pipeline-state.mjs approve-gate-change-acknowledgement --by <the label the PO gives for this command>, which prints the PO's signing command" }
      : { schema: "pipeline.close-gate-changes.v1", status: "proven", changes: 0, record: { schema: "pipeline.gate-definition-changes.v1", status: "proven", base: null, head: git("rev-parse", "HEAD").trim(), changes: [], unproven: [] } }); }
    if (script === "security-scan.mjs" && argv.includes("--close-postimages")) { calls.push("security-scan.mjs --close-postimages"); return postimageBlocking ? POSTIMAGE_BLOCK : POSTIMAGE_PASS; }
    calls.push(script === "verify-evidence-producer.mjs" || script === "security-scan.mjs" || script === "register-feature-package.mjs" || script === "commit-pipeline-owned.mjs" ? script : `${script.replace(".mjs", "")} ${sub}`);
    if (script === "verify-evidence-producer.mjs") {
      if (verifyRed) return { status: 2, stdout: "", stderr: "verify-evidence-producer: VEP-FAILED: suite red\n" };
      const head = git("rev-parse", "HEAD").trim(); const tree = git("rev-parse", "HEAD^{tree}").trim();
      mkdirSync(dirname(join(root, flag(argv, "--out"))), { recursive: true }); // the real producer creates the output directory
      writeFileSync(join(root, flag(argv, "--out")), `${JSON.stringify({ schema: "pipeline.verify-evidence.v0", mode: flag(argv, "--mode"), exitCode: 0, commit: head, tree, candidate: { commit: head, tree } })}\n`);
      if (argv.includes("--critic-packet-id")) { mkdirSync(join(root, ".git/agent-pipeline/critic-verify-lifecycle"), { recursive: true }); writeFileSync(join(root, `.git/agent-pipeline/critic-verify-lifecycle/${lifecycleId}.json`), JSON.stringify({ critic: { packetId: flag(argv, "--critic-packet-id") } })); }
      return json({ status: "passed" });
    }
    if (script === "security-scan.mjs") { scanArgvs.push(argv.slice(1)); mkdirSync(join(root, "evidence"), { recursive: true }); writeFileSync(join(root, "evidence/security-latest.v2.verdict.json"), "{\"verdict\":{\"blocking\":false}}\n"); return { status: securityBlocking ? 1 : 0, stdout: "scan", stderr: "" }; }
    if (script === "register-feature-package.mjs") return json({ status: "registered" });
    // C30D-G1: stand-ins for the Result bootstrap the close now runs itself, and for the commit that owns its outputs (it moves HEAD, as the real one does).
    if (script === "commit-pipeline-owned.mjs") {
      if (bootstrap === "commit-refused") return { status: 2, stdout: JSON.stringify({ schema: "pipeline.commit-pipeline-owned.v1", status: "refused", code: "CPO-FOREIGN-CHANGES", reason: "other files are uncommitted; this command commits only the Pipeline's own state files", others: ["notes.txt"], owned: [STATE_PATH] }), stderr: "" };
      git("add", "--", STATE_PATH); git("commit", "-q", "-m", "chore(state): bind the Implementation Result", "--", STATE_PATH);
      return json({ schema: "pipeline.commit-pipeline-owned.v1", status: "committed", owned: [STATE_PATH], commit: git("rev-parse", "HEAD").trim() });
    }
    if (script === "pipeline-state.mjs") {
      if (sub === "continuity-result-bootstrap-plan") {
        if (bootstrap === "refused") return { status: 2, stdout: "", stderr: "Error: Result bootstrap plan refused (PS-RESULT-BOOTSTRAP-DRIFT); zero mutation.\n" };
        return json({ schema: "pipeline.continuity-result-bootstrap-plan.v1", featureId: "feature-abc", planSha256: "6".repeat(64),
          applyAction: { executable: process.execPath, argv: [STATE_WRITER, "continuity-result-bootstrap-apply", "--feature-id", "feature-abc", "--plan-sha256", "6".repeat(64), "--activate"], mutation: true, requiresConfirmation: true, executionBoundary: "host-authorized-wsl" },
          ...(bootstrap === "plan-signature" ? { signatureCommand: SIGNATURE_COMMAND } : {}) });
      }
      if (sub === "continuity-result-bootstrap-apply") {
        if (bootstrap === "apply-refused") return { status: 2, stdout: "", stderr: "Error: Result bootstrap apply refused (PS-RESULT-BOOTSTRAP-LOCK); zero mutation.\n" };
        // "stuck": the writer reports success but the State still binds no Result (the loop guard's case); the write still dirties the tree, so a commit follows.
        if (bootstrap === "stuck") writeState({ ...stateValue("review"), touched: true }); else { bootstrapped = true; writeState(stateValue("review")); }
        const completion = bootstrap === "completion-signature" ? { state: "reconciliation-pending", signatureCommand: SIGNATURE_COMMAND, reconcileCommand: { executable: process.execPath, argv: [STATE_WRITER, "feature-package-reconcile", "--by", "<po-name>"], requiredInputs: ["by", "proof-request", "proof-authority", "proof"] } }
          : bootstrap === "reconcile" || bootstrap === "reconcile-refused" ? { state: "reconciliation-pending", reconcileCommand: { executable: process.execPath, argv: [STATE_WRITER, "feature-package-reconcile", "--root", root, "--manifest", "specs/feature-abc/lifecycle.json", "--plan-sha256", "5".repeat(64)], requiredInputs: [] } }
            : { scope: "feature-closure", state: "review", workflowTerminal: false };
        return json({ schema: "pipeline.continuity-result-bootstrap-apply.v1", status: "applied", featureId: "feature-abc", mutated: true, completion });
      }
      if (sub === "feature-package-reconcile") return bootstrap === "reconcile-refused" ? { status: 2, stdout: "", stderr: "Error: feature-package-reconcile refused (PS-RECONCILE-DRIFT); zero mutation.\n" } : json({ status: "reconciled" });
      if (sub === "feature-package-plan") return json({ planSha256: "9".repeat(64) });
      if (sub === "feature-package-apply") return json({ status: "applied" });
      // C22 (CGF-12): the existing handover writer; this stand-in rewrites the generated Current state sentence the way the writer does for a closed feature.
      if (sub === "update-public-handover") { writeFileSync(join(root, "docs/state.md"), "# State\n\n## Current state\n\n**Lifecycle phase:** no active feature\nFeature `feature-abc` is closed locally.\n"); return json({ status: "current", path: "docs/state.md", currentState: "updated" }); }
      if (sub === "continuity-result-close-plan") return json({ applyAction: { executable: process.execPath, argv: [STATE_WRITER, "continuity-result-close-apply", "--feature-id", "feature-abc"] } });
      if (sub === "continuity-result-close-apply") { writeState(stateValue("close")); return json({ status: "applied" }); }
      // C28: the decline route's stand-ins for the State transition that retires the bound Result and for the result-only package reconcile it names.
      if (sub === "continuity-result-retire-plan") return json({ planSha256: "7".repeat(64), applyAction: { executable: process.execPath, argv: [STATE_WRITER, "continuity-result-retire-apply", "--feature-id", "feature-abc", "--decline-record", flag(argv, "--decline-record")] } });
      if (sub === "continuity-result-retire-apply") { retired = true; writeState(stateValue("review")); return json({ status: "applied" }); }
      if (sub === "close-feature") { writeState({ schema: "pipeline.state.v0", closedFeatures: [{ id: "feature-abc" }] }); return { status: 0, stdout: "Feature \"feature-abc\" closed", stderr: "" }; }
    }
    if (script === "close-coordinator.mjs") {
      if (sub === "inspect") return json({ identity: { lifecycleId: "lc-1", featureId: "feature-abc" }, coordinator: { phase }, evidenceDirectory: join(root, ".git/agent-pipeline/publication-close/lc-1/evidence") });
      if (sub === "drive") { phase = "cleanup-complete"; return json({ status: "applied", phaseAfter: "cleanup-complete" }); }
      if (sub.startsWith("plan-")) { const planSha256 = `${calls.length}`.padEnd(64, "a"); return json({ planSha256, nextAction: { executable: process.execPath, argv: [COORD, sub.replace("plan-", "apply-"), ...argv.slice(2), "--plan-sha256", planSha256, "--activate"] } }); }
      if (sub.startsWith("apply-")) {
        if (sub === "apply-transition") phase = flag(argv, "--phase");
        if (phase === "feature-close-prepared" && sub === "apply-transition") {
          return json({ status: "applied", stateSha256: "a".repeat(64), nextAction: { executable: process.execPath, argv: [STATE_WRITER, "close-feature", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--coordinator-lifecycle", flag(argv, "--lifecycle"), "--coordinator-sha256", "a".repeat(64), "--critic-verify-lifecycle", lifecycleId, ...(argv.includes("--continuity-close-request") ? ["--continuity-close-request", flag(argv, "--continuity-close-request")] : [])] } });
        }
        return json({ status: "applied" });
      }
    }
    throw new Error(`unexpected ${script} ${sub}`);
  };
  return { root, git, calls, scanArgvs, ownerRouteCalls, independenceChecks, gateChangeChecks, runner, resultSha, packetId, lifecycleId, setPhase: (value) => { phase = value; }, addendaCommitted: () => { addendaPending = false; }, input: { rootDir: root, by: "PO", architectureImpact: "no-architecture-impact", criticPacketId: packetId, ...(acceptance ? { humanAcceptance: "yes, I accept" } : {}) } }; // C28 (QG-04, restated in place): the acceptance is recorded only for the one fixed yes form, so the default answer is exactly that form.
}
const forbidden = (calls) => calls.filter((call) => /approve-push|authorize|sign|push|release/u.test(call));

test("C29-C2: a blocking secret in the generated close outputs stops the one-shot before the close coordinator starts (point A)", () => {
  const f = oneShotFixture({ postimageBlocking: true });
  try {
    const result = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(result.status, "stopped", JSON.stringify(result).slice(0, 400));
    assert.equal(result.stage, "close-postimage-scan");
    assert.equal(result.stop.code, "ONESHOT-CLOSE-POSTIMAGE-SECRET");
    assert.match(result.stop.reason, /briefing-copy\.json:7 \(generic-api-key\)/u);
    assert.match(result.stop.repair, /nothing irreversible was written/u);
    assert.equal(result.postimageScan.blocking, true);
    assert.equal(f.calls.some((call) => call.startsWith("close-coordinator") || call === "pipeline-state close-feature"), false, "no close transition ran");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("P3: one command takes the active feature from the approved candidate to the printed commit, and signs and pushes nothing", () => {
  const f = oneShotFixture();
  try {
    const result = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    assert.ok(result.stages.includes("close-postimage-scan"));
    assert.deepEqual(f.calls, ["verify-evidence-producer.mjs", "register-feature-package.mjs", "pipeline-state feature-package-plan", "pipeline-state feature-package-apply", "pipeline-state feature-package-plan", "pipeline-state feature-package-apply",
      // C29 (C2): the close outputs are secret-checked before the coordinator starts (A) and again, with the audit bundle, before the State close (B).
      "security-scan.mjs --close-postimages",
      "close-coordinator plan-start", "close-coordinator apply-start", "close-coordinator plan-transition", "close-coordinator apply-transition", "close-coordinator plan-transition", "close-coordinator apply-transition",
      "security-scan.mjs --close-postimages", "pipeline-state close-feature",
      // P3: the one-shot reads the coordinator's phase once after the State close (inspect) before it finalizes the tracked effects; the stage order is otherwise as written.
      "close-coordinator inspect", "close-coordinator plan-transition", "close-coordinator apply-transition"]);
    assert.deepEqual(forbidden(f.calls), []);
    const audit = JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), "utf8"));
    assert.equal(audit.schema, "pipeline.feature-close-audit-request.v1"); assert.equal(audit.criticVerifyLifecycleId, f.lifecycleId); assert.deepEqual(audit.packs, ["pipeline-core-baseline"]); assert.match(audit.coreVersion, /^\d+\.\d+\.\d+$/u);
    const tracked = JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/tracked-close.json"), "utf8"));
    assert.equal(tracked.schema, "pipeline.close-tracked-effects.v1"); assert.equal(tracked.resultSha256, f.resultSha); assert.equal(tracked.pipelineStateSha256, sha256Of(readFileSync(join(f.root, STATE_PATH))));
    assert.ok(result.commit.paths.includes(STATE_PATH) && result.commit.paths.includes("specs/feature-abc/evidence/audit-request.json") && result.commit.paths.includes("specs/feature-abc/evidence/tracked-close.json"), result.commit.paths.join());
    assert.match(result.commit.steps[0], /^git add -- /u); assert.match(result.commit.steps[1], /chore\(close\): close feature feature-abc/u); /* restated 2026-11-08 (QG-04, candidate 21): the printed -m form could not pass GIT-03, the step is now a message file */ assert.match(result.commit.steps[2], /^git commit -F scratch\/commit-msg\/writer-output\.txt -- /u);
    assert.ok(result.resumeLifecycleId, "the next call resumes this lifecycle"); assert.match(result.next, /--resume-lifecycle-id/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("P3: a feature with Continuity gets its Result close block and close request written by the same command", () => {
  const f = oneShotFixture({ continuity: true });
  try {
    const result = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    assert.ok(f.calls.indexOf("pipeline-state continuity-result-close-plan") > f.calls.indexOf("pipeline-state feature-package-apply"));
    assert.equal(f.calls[f.calls.indexOf("pipeline-state continuity-result-close-plan") + 1], "pipeline-state continuity-result-close-apply");
    const request = JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/close-request.json"), "utf8"));
    assert.deepEqual(request, { schema: "pipeline.continuity-close.v0", featureId: "feature-abc", expectedRevision: 3, result: { path: "specs/feature-abc/result.md", sha256: f.resultSha }, closeEvidence: { path: "specs/feature-abc/evidence/verify-candidate.json", sha256: sha256Of(readFileSync(join(f.root, "specs/feature-abc/evidence/verify-candidate.json"))) } });
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C30G-D1 (AC-108): a Result that cannot close is named before the close block, with the repair that works ------------------------------------
const RESULT_FILE = "specs/feature-abc/result.md";

test("C30G-D1: a bound Result whose bytes changed after the bootstrap stops the close before Verify and any State write, names the cause and the Git restore, and the stop is gone after that repair", () => {
  const f = oneShotFixture({ continuity: true });
  try {
    writeFileSync(join(f.root, RESULT_FILE), "# Result\n\nChanged after the Result bootstrap bound it.\n");
    f.git("add", "-A"); f.git("commit", "-q", "-m", "change the result after it was bound");
    const stateBefore = readFileSync(join(f.root, STATE_PATH));
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400));
    assert.equal(stopped.stage, "result-close-block");
    assert.equal(stopped.stop.code, "ONESHOT-RESULT-CLOSE-BLOCKED");
    assert.match(stopped.stop.reason, new RegExp(`digest-changed: .*bound ${f.resultSha.slice(0, 12)}, current [0-9a-f]{12}`, "u"));
    assert.match(stopped.stop.reason, /commit or revert of the Result after the Result bootstrap changes the bytes the State binds/u);
    assert.match(stopped.stop.reason, /git restore --source=<commit> -- specs\/feature-abc\/result\.md/u);
    assert.doesNotMatch(`${stopped.stop.reason} ${stopped.stop.repair}`, /rebind/iu, "the rebind route cannot repair a changed digest");
    assert.match(stopped.stop.repair, /git restore -- specs\/feature-abc\/result\.md[\s\S]*git restore --source=<commit> -- specs\/feature-abc\/result\.md[\s\S]*rerun the identical command/u);
    assert.equal(f.calls.includes("verify-evidence-producer.mjs"), false, "stopped before Verify");
    assert.equal(f.calls.some((call) => call.includes("continuity-result-close")), false, "no close plan or apply ran");
    assert.deepEqual(readFileSync(join(f.root, STATE_PATH)), stateBefore, "no State write");
    // The named repair, run as printed: the bound bytes come back from the commit before the change.
    f.git("restore", "--source=HEAD~1", "--", RESULT_FILE);
    assert.equal(readFileSync(join(f.root, RESULT_FILE), "utf8"), "# Result\n");
    f.git("add", "-A"); f.git("commit", "-q", "-m", "restore the bound result");
    const proceeded = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(proceeded.status, "commit-required", JSON.stringify(proceeded).slice(0, 400));
    assert.ok(f.calls.includes("pipeline-state continuity-result-close-apply"), "the close went past the Result close block");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30G-D1: a Result that changes between the first check and the close block is still named at the block, before its plan runs", () => {
  const f = oneShotFixture({ continuity: true });
  try {
    const runner = (executable, argv) => {
      if (argv[1] === "feature-package-apply") writeFileSync(join(f.root, RESULT_FILE), "# Result\n\nChanged by a stage in between.\n");
      return f.runner(executable, argv);
    };
    const stopped = oneShotClose(f.input, { runCommand: runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400));
    assert.equal(stopped.stop.code, "ONESHOT-RESULT-CLOSE-BLOCKED");
    assert.match(stopped.stop.reason, /digest-changed: /u);
    assert.equal(f.calls.some((call) => call.includes("continuity-result-close")), false, "the plan never ran");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30G-D1: a refused close plan or apply on the owner route appends the entry's own refusal text and never dumps the raw envelope", () => {
  const f = oneShotFixture({ continuity: true, ownerRoute: true });
  try {
    const envelope = { schema: "pipeline.continuity-owner-route-result.v1", status: "refused", code: "COR-ENTRY-EXIT", entry: "continuity-result-close-plan", exitCode: 2, message: "Error: Result-close plan refused (PS-RESULT-CLOSE-RESULT: a cause only the entry knows); zero mutation.", released: true };
    const runner = (executable, argv) => {
      if (argv[0].split("/").at(-1) === "continuity-owner-route.mjs" && argv.includes("continuity-result-close-plan")) return { status: 2, stdout: "", stderr: `${JSON.stringify(envelope)}\n` };
      return f.runner(executable, argv);
    };
    const stopped = oneShotClose(f.input, { runCommand: runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400));
    assert.equal(stopped.stage, "result-close-block");
    assert.match(stopped.stop.reason, /COR-ENTRY-EXIT/u);
    assert.match(stopped.stop.reason, /a cause only the entry knows/u);
    assert.doesNotMatch(stopped.stop.reason, /"schema"/u, "the raw envelope is not the message");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C21B: a Continuity feature with no bound Result stops before Verify with the exact bootstrap chain and writes no close evidence", () => {
  // C30D-G1 (QG-04, restated in place): the close now takes the bootstrap plan itself, so the one State call it makes is the plan; this fixture's plan is refused, so the stop, the manual chain and the
  // guarantee that nothing past the plan ran (no Verify, no package stage, no apply, no commit) stay exactly as they were.
  const f = oneShotFixture({ continuity: true, resultBound: false });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400));
    assert.equal(stopped.stop.code, "ONESHOT-RESULT-NOT-BOUND");
    assert.deepEqual(f.calls, ["pipeline-state continuity-result-bootstrap-plan"], "Verify and the package stages must not run");
    assert.match(stopped.stop.reason, /PS-RESULT-BOOTSTRAP-DRIFT[\s\S]*nothing was written/u);
    for (const needle of ["continuity-result-bootstrap-plan", "applyAction", "reconcileCommand", "commit-pipeline-owned.mjs", `--critic-packet-id ${f.packetId}`]) assert.ok(stopped.stop.repair.includes(needle), needle);
    for (const name of ["audit-request.json", "verify-candidate.json", "close-request.json"]) assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence", name)), false, name);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C30D-G1 (AC-108): the one-shot close runs the Result bootstrap itself when it needs agent authority only -------------------------------------
const BOOTSTRAP_PLAN = "pipeline-state continuity-result-bootstrap-plan";
const BOOTSTRAP_APPLY = "pipeline-state continuity-result-bootstrap-apply";
const countOf = (calls, name) => calls.filter((call) => call === name).length;
// C30G-E1 (QG-04, restated in place): the acceptance question now comes after the candidate Verify, its registration and the two package moves, so these calls precede every question stop.
const VERIFY_PATH = "specs/feature-abc/evidence/verify-candidate.json";
const BEFORE_THE_QUESTION = ["verify-evidence-producer.mjs", "register-feature-package.mjs", "pipeline-state feature-package-plan", "pipeline-state feature-package-apply", "pipeline-state feature-package-plan", "pipeline-state feature-package-apply"];

test("C30D-G1: a close that only lacks the Result bootstrap needs no detour: the first call plans, applies, commits and asks the question at the new HEAD, the second reaches the commit step on that HEAD", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "agent", acceptance: false });
  try {
    const before = f.git("rev-parse", "HEAD").trim();
    const asked = oneShotClose(f.input, { runCommand: f.runner });
    const head = f.git("rev-parse", "HEAD").trim();
    assert.notEqual(head, before, "the bootstrap's own commit moved HEAD");
    assert.equal(asked.status, "stopped", JSON.stringify(asked).slice(0, 500)); assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.ok(asked.stop.reason.includes(`candidate ${head}`), "the question names the post-bootstrap HEAD, never the one before it");
    assert.deepEqual(f.calls, [BOOTSTRAP_PLAN, BOOTSTRAP_APPLY, "commit-pipeline-owned.mjs", ...BEFORE_THE_QUESTION], "the bootstrap is settled and the candidate Verify of the post-bootstrap HEAD ran before the question");
    assert.equal(asked.resultBootstrap.commit, head);
    // the human's answer comes with the second call, for the candidate the question named
    const result = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 500));
    assert.equal(f.git("rev-parse", "HEAD").trim(), head, "the second call moved nothing");
    assert.equal(JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/verify-candidate.json"), "utf8")).candidate.commit, head, "the candidate Verify ran on the post-bootstrap HEAD");
    assert.equal(readAcceptanceRecord(f.root, "feature-abc").candidate, head, "the acceptance names the post-bootstrap HEAD");
    const request = JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/close-request.json"), "utf8"));
    assert.equal(request.expectedRevision, 4, "the close request is built from the State read after the bootstrap");
    assert.deepEqual(request.result, { path: "specs/feature-abc/result.md", sha256: f.resultSha });
    assert.equal(countOf(f.calls, BOOTSTRAP_PLAN), 1, "never planned a second time");
    assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30D-G1: an answer given before the candidate existed is not carried over the bootstrap commit, and a decline does not bind a Result only to retire it", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "agent" });
  try {
    const asked = oneShotClose(f.input, { runCommand: f.runner }); // f.input carries --human-acceptance
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(asked).slice(0, 500));
    assert.match(asked.stop.repair, /answer given with --human-acceptance[\s\S]*not carried/u);
    assert.equal(readAcceptanceRecord(f.root, "feature-abc"), null, "no acceptance was recorded for a HEAD the human never saw");
    assert.equal(f.calls.includes("verify-evidence-producer.mjs"), true, "the Verify of the new HEAD ran before the question (C30G-E1)");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "agent" });
  try {
    const { humanAcceptance, ...noAnswer } = g.input;
    const declined = oneShotClose({ ...noAnswer, humanDecline: "it crashes on start" }, { runCommand: g.runner });
    assert.equal(declined.status, "stopped", JSON.stringify(declined).slice(0, 500)); assert.equal(declined.stop.code, "ONESHOT-RESULT-NOT-BOUND");
    assert.match(declined.stop.reason, /decline[\s\S]*nothing was written/u);
    assert.deepEqual(g.calls, [], "no plan, no apply, no commit");
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C30D-G1: a reconcile the agent may run (no proof inputs) is run before the commit; a refused one stops with what is written and not committed", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "reconcile", acceptance: false });
  try {
    const result = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(result.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(result).slice(0, 500));
    assert.deepEqual(f.calls, [BOOTSTRAP_PLAN, BOOTSTRAP_APPLY, "pipeline-state feature-package-reconcile", "commit-pipeline-owned.mjs", ...BEFORE_THE_QUESTION]);
    assert.equal(result.resultBootstrap.reconciled, true);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "reconcile-refused" });
  try {
    const stopped = oneShotClose(g.input, { runCommand: g.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 500)); assert.equal(stopped.stop.code, "ONESHOT-RESULT-BOOTSTRAP-RECONCILE");
    assert.match(stopped.stop.reason, /not committed[\s\S]*PS-RECONCILE-DRIFT/u);
    assert.match(stopped.stop.repair, /feature-package-reconcile[\s\S]*commit-pipeline-owned\.mjs --root [^ ]+ --agent/u);
    assert.deepEqual(g.calls, [BOOTSTRAP_PLAN, BOOTSTRAP_APPLY, "pipeline-state feature-package-reconcile"], "no commit after a refused reconcile");
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C30D-G1: a stop below the block keeps its code and order after the bootstrap, and says what the bootstrap committed", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "agent", acknowledgementMissing: true });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    const head = f.git("rev-parse", "HEAD").trim();
    assert.equal(stopped.stage, "critic-acknowledgement"); assert.equal(stopped.stop.code, "CLOSE-CRITIC-CALLER-AUTHORED");
    assert.deepEqual(f.calls, [BOOTSTRAP_PLAN, BOOTSTRAP_APPLY, "commit-pipeline-owned.mjs"], "the acknowledgement is read after the bootstrap, before Verify");
    assert.equal(f.independenceChecks.length, 1, "the Critic independence check ran once, after the commit");
    assert.match(stopped.stop.repair, new RegExp(`first ran the Result bootstrap and committed it as ${head}[\\s\\S]*counts from that commit on[\\s\\S]*nothing was written;`, "u"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30D-G1: on the owner route the same helper runs the entries through the route, and a later stop says what the bootstrap committed", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "agent", ownerRoute: true, startPhase: "checkpointed", acceptance: false });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    const head = f.git("rev-parse", "HEAD").trim();
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 500));
    assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.deepEqual(f.ownerRouteCalls.map((argv) => argv[0]), ["continuity-result-bootstrap-plan", "continuity-result-bootstrap-apply"], "plan and apply both ran on the owner route");
    assert.ok(stopped.stop.reason.includes(`candidate ${head}`), "the acceptance question names the post-bootstrap HEAD");
    assert.equal(stopped.resultBootstrap.commit, head);
    assert.match(stopped.stop.repair, /first ran the Result bootstrap and committed it[\s\S]*nothing was written[\s\S]*counts from that commit on/u, "the later stop does not claim an untouched tree");
    assert.match(stopped.stop.repair, /--resume-lifecycle-id lc-1/u);
    assert.equal(countOf(f.calls, BOOTSTRAP_PLAN), 1);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30D-G1: on the owner route a refused plan keeps the old wording: the lifecycle may be open, nothing in the work tree was written", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, ownerRoute: true, startPhase: "checkpointed" });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.stop.code, "ONESHOT-RESULT-NOT-BOUND", JSON.stringify(stopped).slice(0, 500));
    assert.match(stopped.stop.reason, /owner route; the Close lifecycle lc-1 it needs is open\. [\s\S]*PS-RESULT-BOOTSTRAP-DRIFT[\s\S]*nothing in the work tree was written/u);
    assert.match(stopped.stop.repair, /continuity-owner-route\.mjs run --root \S+ --lifecycle lc-1 --/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30D-G1: a plan that prints a signatureCommand still stops, names it for the PO and says nothing was written", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "plan-signature" });
  try {
    const before = f.git("rev-parse", "HEAD").trim();
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 500));
    assert.equal(stopped.stage, "result-bootstrap"); assert.equal(stopped.stop.code, "ONESHOT-RESULT-BOOTSTRAP-NEEDS-PO");
    assert.match(stopped.stop.reason, /nothing was written/u);
    assert.match(stopped.stop.repair, /authorize-critical --kind feature-package-reconcile/u);
    assert.equal(stopped.signatureCommand.command, SIGNATURE_COMMAND.command, "the printed line travels unchanged in the result too");
    assert.deepEqual(f.calls, [BOOTSTRAP_PLAN], "nothing was applied, committed or verified");
    assert.equal(f.git("rev-parse", "HEAD").trim(), before); assert.equal(f.git("status", "--porcelain").trim(), "");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30D-G1: a completion that needs the PO's signature stops after the apply, says the writes are not committed and names the signatureCommand", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "completion-signature" });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 500));
    assert.equal(stopped.stop.code, "ONESHOT-RESULT-BOOTSTRAP-NEEDS-PO");
    assert.match(stopped.stop.reason, /applied[\s\S]*not committed/u);
    assert.match(stopped.stop.repair, /authorize-critical --kind feature-package-reconcile[\s\S]*commit-pipeline-owned\.mjs --root [^ ]+ --agent[\s\S]*--critic-packet-id /u);
    assert.match(stopped.stop.repair, /Do not commit or change the tree between the signature and the reconcile/u);
    assert.equal(stopped.signatureCommand.command, SIGNATURE_COMMAND.command);
    assert.deepEqual(f.calls, [BOOTSTRAP_PLAN, BOOTSTRAP_APPLY], "no reconcile, no commit, no Verify");
    assert.notEqual(f.git("status", "--porcelain").trim(), "", "the applied State write is left uncommitted, as the stop says");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30D-G1: a refused applyAction is a typed stop that commits and verifies nothing", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "apply-refused" });
  try {
    const before = f.git("rev-parse", "HEAD").trim();
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 500));
    assert.equal(stopped.stage, "result-bootstrap"); assert.equal(stopped.stop.code, "ONESHOT-RESULT-BOOTSTRAP-APPLY");
    assert.match(stopped.stop.reason, /PS-RESULT-BOOTSTRAP-LOCK/u);
    assert.deepEqual(f.calls, [BOOTSTRAP_PLAN, BOOTSTRAP_APPLY]);
    assert.equal(f.git("rev-parse", "HEAD").trim(), before);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30D-G1: a refused commit stops with the typed refusal and says the applied State is not committed", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "commit-refused" });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 500));
    assert.equal(stopped.stop.code, "ONESHOT-RESULT-BOOTSTRAP-COMMIT");
    assert.match(stopped.stop.reason, /CPO-FOREIGN-CHANGES[\s\S]*not committed/u);
    assert.match(stopped.stop.repair, /commit-pipeline-owned\.mjs --root [^ ]+ --agent/u);
    assert.deepEqual(f.calls, [BOOTSTRAP_PLAN, BOOTSTRAP_APPLY, "commit-pipeline-owned.mjs"]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30D-G1: the loop guard: when the State still binds no Result after the one re-entry the close stops and never plans a second time", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "stuck" });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 500));
    assert.equal(stopped.stop.code, "ONESHOT-RESULT-BOOTSTRAP-LOOP");
    assert.match(stopped.stop.repair, /first ran the Result bootstrap and committed it/u);
    assert.deepEqual(f.calls, [BOOTSTRAP_PLAN, BOOTSTRAP_APPLY, "commit-pipeline-owned.mjs"], "one plan, one apply, one commit, no Verify");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30D-G1: a signed SBOM override is bound to the HEAD it was signed at, so the bootstrap commit asks for a new signature instead of reusing it; a blocked SBOM stops before the bootstrap writes anything", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "agent" });
  try {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pem = publicKey.export({ type: "spki", format: "pem" });
    mkdirSync(join(f.root, "project"), { recursive: true });
    writeFileSync(join(f.root, "project/critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: "po-key", publicKeySha256: createHash("sha256").update(pem).digest("hex") }] }));
    writeFileSync(join(f.root, "Podfile.lock"), "PODS:\n"); f.git("add", "Podfile.lock", "project/critical-human-proof.json"); f.git("commit", "-q", "-m", "pods");
    const stopped = oneShotClose({ ...f.input, humanAcceptance: null }, { runCommand: f.runner });
    assert.equal(stopped.stage, "sbom"); assert.deepEqual(f.calls, [], "the SBOM stop comes before the bootstrap: nothing was planned, applied or committed");
    const requestPath = /(scratch\/sbom-override-request-[a-f0-9]{16}\.json)/u.exec(stopped.stop.repair)[1];
    const proofPath = requestPath.replace("request", "proof");
    const request = JSON.parse(readFileSync(join(f.root, requestPath), "utf8"));
    writeFileSync(join(f.root, proofPath), JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "po-key", publicKey: pem, signatureBase64: nodeSign(null, Buffer.from(request.approvalIntent.sha256, "utf8"), privateKey).toString("base64") }));
    const after = oneShotClose({ ...f.input, sbomOverrideProof: proofPath }, { runCommand: f.runner });
    assert.equal(after.status, "stopped", JSON.stringify(after).slice(0, 400)); assert.equal(after.stage, "sbom"); assert.equal(after.stop.code, "SBOM-ADAPTER-UNSUPPORTED");
    assert.match(after.stop.repair, /first ran the Result bootstrap and committed it/u);
    const newRequest = /(scratch\/sbom-override-request-[a-f0-9]{16}\.json)/u.exec(after.stop.repair)[1];
    assert.notEqual(newRequest, requestPath, "the new request names the new HEAD"); assert.equal(existsSync(join(f.root, newRequest)), true, "the request the stop names exists");
    assert.deepEqual(f.calls, [BOOTSTRAP_PLAN, BOOTSTRAP_APPLY, "commit-pipeline-owned.mjs"], "one bootstrap, no Verify bound to a stale HEAD");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C24: a Critic round that did not pass stops before the Result bootstrap and Verify, names the delta round and says which severities can be accepted", () => {
  const stoppedFor = (criticStanding, options = {}) => {
    const f = oneShotFixture({ continuity: true, resultBound: false, criticStanding, ...options });
    try {
      const result = oneShotClose(f.input, { runCommand: f.runner, residualAcceptedFn: () => options.residualOnRecord === true });
      return { result, calls: [...f.calls], evidence: existsSync(join(f.root, "specs/feature-abc/evidence/audit-request.json")) };
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  };
  const major = stoppedFor({ status: "failed", blockers: 0, majors: 3, minors: 14 });
  assert.equal(major.result.stage, "critic-standing"); assert.equal(major.result.stop.code, "ONESHOT-CRITIC-NOT-PASSED");
  assert.match(major.result.stop.reason, /0 blocker, 3 major, 14 minor[\s\S]*A statement in chat is not an acceptance/u);
  assert.match(major.result.stop.repair, /Critic delta round[\s\S]*--critic-packet-id <new-packet-id>[\s\S]*uncorrectable-past-authorship[\s\S]*has to be corrected/u);
  assert.match(major.result.stop.repair, /--proof-request[\s\S]*authorize-critical --kind accept-residual-critic-findings/u, "a signature gate needs its proof flags named");
  assert.deepEqual(major.calls, [], "nothing runs before the stop"); assert.equal(major.evidence, false);
  assert.match(stoppedFor({ status: "failed", blockers: 1, majors: 0, minors: 0 }).result.stop.repair, /A blocker can never be accepted/u);
  const minor = stoppedFor({ status: "failed", blockers: 0, majors: 0, minors: 2 }).result.stop.repair;
  assert.match(minor, /approve-residual-acceptance --by <name> --critic-packet/u); assert.doesNotMatch(minor, /uncorrectable/u);
  assert.equal(stoppedFor({ status: "failed", blockers: 0, majors: 0, minors: 2 }, { residualOnRecord: true }).result.stop.code, "ONESHOT-RESULT-NOT-BOUND", "a recorded acceptance goes on to the close's own check");
  assert.equal(stoppedFor({ status: "unknown" }).result.stop.code, "ONESHOT-RESULT-NOT-BOUND", "an unreadable standing leaves the close's own check in charge");
});

// C34-G1 (Codex greenfield): approve-residual-acceptance records the acceptance in the private approval store and leaves State alone; the pre-check read only a State field and stopped right after a verified acceptance.
test("C34-G1: the residual acceptance pre-check reads the private approval store through the verified reader, never the old State field", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, residualOnRecord: true, criticStanding: { status: "failed", blockers: 0, majors: 0, minors: 1 } });
  try {
    const asked = [];
    const verified = oneShotClose(f.input, { runCommand: f.runner, residualAcceptedFn: (input) => { asked.push(input); return true; } });
    assert.equal(verified.stop?.code, "ONESHOT-RESULT-NOT-BOUND", "a verified private acceptance goes on to the close's own check");
    assert.equal(asked.length, 1); assert.match(asked[0].criticPacketId, /^[a-f0-9]{32}$/u, "bound to the packet of the round");
    assert.equal(asked[0].projectDir, f.root); assert.equal(typeof asked[0].gitCommonDir, "string");
    const stateOnly = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stateOnly.stop?.code, "ONESHOT-CRITIC-NOT-PASSED", "a State field with no verified private record is no acceptance");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C34-G1: residualAcceptanceVerifiedForPacket admits only a failed receipt the bound reader accepts with a residual", async () => {
  const { residualAcceptanceVerifiedForPacket } = await import("../lib/critic-verify-readiness.mjs");
  const consumed = { packet: { candidate: { commit: "a".repeat(40), tree: "b".repeat(40) } } };
  const base = { readConsumedCandidateReceiptFn: () => consumed, loadFn: () => ({ residualAcceptance: {}, verifyResidualAcceptanceFn: () => ({ authorized: true }) }) };
  const seen = [];
  const input = { gitCommonDir: "/tmp/common", projectDir: "/tmp/project", criticPacketId: "c".repeat(32) };
  assert.equal(residualAcceptanceVerifiedForPacket(input, { ...base, readBoundFn: (args, deps) => { seen.push([args.candidate, deps.readConsumedCandidateReceiptFn()]); return { critic: { reviewPass: false }, residual: { basis: "x" } }; } }), true);
  assert.deepEqual(seen, [[consumed.packet.candidate, consumed]], "bound to the reviewed candidate of the consumed packet");
  assert.equal(residualAcceptanceVerifiedForPacket(input, { ...base, readBoundFn: () => ({ critic: { reviewPass: false }, residual: null }) }), false, "no verified residual");
  assert.equal(residualAcceptanceVerifiedForPacket(input, { ...base, readBoundFn: () => { throw Object.assign(new Error("x"), { code: "CVL-CRITIC-FAILED" }); } }), false, "a refusal of the bound reader");
  assert.equal(residualAcceptanceVerifiedForPacket(input, { ...base, loadFn: () => null, readBoundFn: () => ({ critic: { reviewPass: false }, residual: {} }) }), false, "no private record");
});

test("C29 L1: a passing round with an earlier blocker/major marked fixed without a reviewed code change stops before anything runs and names the finding, its round and the routes", () => {
  const origin = "c".repeat(32);
  const open = [{ findingId: `CRF-${origin}-1`, severity: "major", originPacketId: origin, evidenceSha256: "d".repeat(64), markedFixedInReviewId: "r2" },
    { findingId: `CRF-${origin}-2`, severity: "blocker", originPacketId: origin, evidenceSha256: "e".repeat(64), markedFixedInReviewId: "r2" }];
  const f = oneShotFixture({ continuity: true, resultBound: false, criticStanding: { status: "earlier-findings-open", open, settled: [], repair: `correct the named findings ... A blocker can never be accepted. A major ... node pipeline-state.mjs approve-residual-acceptance --by <name> --critic-packet ${origin} --reason-class uncorrectable-past-authorship.` } });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.stage, "critic-standing"); assert.equal(stopped.stop.code, "ONESHOT-CRITIC-EARLIER-FINDINGS-OPEN");
    assert.match(stopped.stop.reason, new RegExp(`major CRF-${origin}-1 \\(raised in Critic round ${origin}\\), marked fixed by a round that changed only the Spec text, evidence or administration; blocker CRF-${origin}-2`, "u"));
    assert.match(stopped.stop.reason, /A statement in chat is not an acceptance/u);
    assert.match(stopped.stop.repair, /A blocker can never be accepted[\s\S]*approve-residual-acceptance --by <name> --critic-packet c{32} --reason-class uncorrectable-past-authorship/u);
    assert.doesNotMatch(stopped.stop.repair, / node pipeline-state\.mjs /u, "the state writer is named by its path");
    assert.deepEqual(f.calls, [], "nothing runs before the stop");
    assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/audit-request.json")), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C29 L1: a failed round the PO accepted for its own minors does not carry an earlier major past the close", () => {
  const origin = "c".repeat(32);
  const earlierOpen = [{ findingId: `CRF-${origin}-1`, severity: "major", originPacketId: origin, evidenceSha256: "d".repeat(64), state: "still-open", reviewId: "r2" }];
  const f = oneShotFixture({ continuity: true, resultBound: false, residualOnRecord: true, criticStanding: { status: "failed", blockers: 0, majors: 0, minors: 1, earlierOpen, earlierRepair: "correct the named findings ... A blocker can never be accepted." } });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner, residualAcceptedFn: () => true });
    assert.equal(stopped.stop.code, "ONESHOT-CRITIC-EARLIER-FINDINGS-OPEN", JSON.stringify(stopped).slice(0, 400));
    assert.match(stopped.stop.reason, new RegExp(`major CRF-${origin}-1 \\(raised in Critic round ${origin}\\), still open`, "u"));
    assert.match(stopped.stop.repair, /A blocker can never be accepted/u);
    assert.deepEqual(f.calls, [], "nothing runs before the stop");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C29 L1: an earlier major the PO accepted as uncorrectable is named in the acceptance question", () => {
  const origin = "c".repeat(32);
  const f = oneShotFixture({ acceptance: false, criticStanding: { status: "passed", settled: [{ findingId: `CRF-${origin}-1`, severity: "major", originPacketId: origin, evidenceSha256: "d".repeat(64), markedFixedInReviewId: "r2" }] } });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(stopped).slice(0, 400));
    assert.match(stopped.stop.reason, new RegExp(`earlier Critic major CRF-${origin}-1 \\(round ${origin}\\) is not corrected; the PO accepted it as uncorrectable`, "u"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C21C: a missing PO acknowledgement of a caller-authored Critic stops before Verify and writes nothing", () => {
  const f = oneShotFixture({ acknowledgementMissing: true });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400));
    assert.equal(stopped.stage, "critic-acknowledgement"); assert.equal(stopped.stop.code, "CLOSE-CRITIC-CALLER-AUTHORED");
    assert.match(stopped.stop.reason, /approve-critic-acknowledgement/u);
    assert.deepEqual(f.independenceChecks, [f.packetId]); assert.deepEqual(f.calls, [], "Verify, the package and the close must not run");
    for (const name of ["audit-request.json", "verify-candidate.json"]) assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence", name)), false, name);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("ADR-0096: an unproven gate-definition change stops the one-shot before Verify with the acknowledgement as its repair; a proven range travels in the audit request", () => {
  const f = oneShotFixture({ gateChangesUnproven: true });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400));
    assert.equal(stopped.stage, "gate-changes"); assert.equal(stopped.stop.code, "CLOSE-GATE-CHANGE-UNPROVEN");
    assert.match(stopped.stop.reason, /pipeline\.user\.yaml changed in 0123456789ab/u);
    assert.match(stopped.stop.repair, /approve-gate-change-acknowledgement --by/u);
    assert.match(stopped.stop.repair, /rerun the identical command/u);
    assert.deepEqual(f.gateChangeChecks, [f.root]); assert.deepEqual(f.calls, [], "no Verify, package or close stage ran");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = oneShotFixture();
  try {
    oneShotClose(g.input, { runCommand: g.runner });
    const request = JSON.parse(readFileSync(join(g.root, "specs/feature-abc/evidence/audit-request.json"), "utf8"));
    assert.equal(request.evidence.gateChangesRecordPath, "specs/feature-abc/evidence/gate-changes.json");
    assert.equal(JSON.parse(readFileSync(join(g.root, request.evidence.gateChangesRecordPath), "utf8")).schema, "pipeline.gate-definition-changes.v1");
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C21E: the acknowledgement stop names the uncommitted paths before the PO is asked to sign, and says nothing on a clean tree", () => {
  const f = oneShotFixture({ acknowledgementMissing: true });
  try {
    assert.doesNotMatch(oneShotClose(f.input, { runCommand: f.runner }).stop.repair, /uncommitted/u, "a clean tree needs no note");
    writeFileSync(join(f.root, "untracked-note.md"), "note\n");
    writeFileSync(join(f.root, STATE_PATH), `${readFileSync(join(f.root, STATE_PATH), "utf8")} \n`);
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400));
    // C30G-D2 (QG-04, restated in place): the note became the one ordered route shared by every stop whose repair needs a clean tree (the text "first commit ... or move them" is replaced by the three ordered steps).
    assert.match(stopped.stop.repair, /the work tree has 2 uncommitted path\(s\)/u);
    assert.ok(stopped.stop.repair.includes("untracked-note.md") && stopped.stop.repair.includes(STATE_PATH), stopped.stop.repair);
    assert.match(stopped.stop.repair, /rerun the identical command/u);
    assert.deepEqual(f.calls, [], "the note changes no stage order");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C30G-D2 (AC-108): the repair of a stop that needs a clean tree is one ordered route: the Pipeline's own outputs in with commit-pipeline-owned, everything else out, the signature on the clean tree at the current HEAD with nothing committed in between, the identical rerun.
const ORDERED_ROUTE = /\(1\) the Pipeline's own outputs go in with node \S+commit-pipeline-owned\.mjs --root \S+ --agent[\s\S]*everything else is moved out of the work tree[\s\S]*never deleted[\s\S]*\(2\)[\s\S]*clean tree at the current HEAD[\s\S]*nothing between the signature and its command[\s\S]*\(3\)[\s\S]*rerun the identical command/u;
test("C30G-D2: the gate-change stop on a dirty tree lists the dirty paths (bounded to 8) and orders commit-pipeline-owned, the signature on the clean HEAD, the identical rerun; a clean tree keeps the plain repair", () => {
  const clean = oneShotFixture({ gateChangesUnproven: true });
  try {
    const plain = oneShotClose(clean.input, { runCommand: clean.runner }).stop.repair;
    assert.doesNotMatch(plain, /uncommitted|\(1\)/u, "a clean tree needs no route");
    assert.match(plain, /^nothing was written; the PO acknowledges the unproven gate-definition changes once for this range: run node \S+pipeline-state\.mjs approve-gate-change-acknowledgement --by/u);
  } finally { rmSync(clean.root, { recursive: true, force: true }); }
  const f = oneShotFixture({ gateChangesUnproven: true });
  try {
    for (let index = 1; index <= 10; index += 1) writeFileSync(join(f.root, `leftover-${String(index).padStart(2, "0")}.md`), "x\n");
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.stop.code, "CLOSE-GATE-CHANGE-UNPROVEN");
    assert.match(stopped.stop.repair, /the work tree has 10 uncommitted path\(s\)/u);
    assert.ok(stopped.stop.repair.includes("leftover-08.md") && !stopped.stop.repair.includes("leftover-09.md"), "bounded to 8 paths");
    assert.match(stopped.stop.repair, ORDERED_ROUTE);
    assert.match(stopped.stop.repair, /approve-gate-change-acknowledgement --by/u, "the signature step is the coordinator's own repair");
    assert.deepEqual(f.calls, [], "the route changes no stage order");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30G-D2: the real coordinator repair text goes through the gate-change stop with the script paths and the root filled in, and its order sentence is never doubled by the dirty-tree route", () => {
  const real = (f) => (executable, argv) => (argv[1] === "gate-changes" && argv[0]?.endsWith("close-coordinator.mjs")
    ? { status: 0, stdout: JSON.stringify({ schema: "pipeline.close-gate-changes.v1", status: "unproven", unproven: ["GS-1 pipeline.user.yaml changed in 0123456789ab: no proof"], repair: gateChangeAcknowledgementRepair() }), stderr: "" }
    : f.runner(executable, argv));
  const clean = oneShotFixture({ gateChangesUnproven: true });
  try {
    const repair = oneShotClose(clean.input, { runCommand: real(clean) }).stop.repair;
    assert.ok(!repair.includes("<the project root>"), repair);
    assert.ok(repair.includes(`commit-pipeline-owned.mjs --root ${clean.root} --agent`), "the clean-tree repair carries the order sentence with the real root");
    assert.ok(repair.includes(`${STATE_WRITER} approve-gate-change-acknowledgement`));
  } finally { rmSync(clean.root, { recursive: true, force: true }); }
  const f = oneShotFixture({ gateChangesUnproven: true });
  try {
    writeFileSync(join(f.root, "leftover.md"), "x\n");
    const repair = oneShotClose(f.input, { runCommand: real(f) }).stop.repair;
    assert.ok(!repair.includes("<the project root>"), repair);
    assert.equal(repair.split("commit-pipeline-owned.mjs --root").length - 1, 1, "the order is stated once, by the route");
    assert.doesNotMatch(repair, /The signing command refuses a dirty tree: first commit/u);
    assert.match(repair, ORDERED_ROUTE);
    assert.ok(repair.includes(`${STATE_WRITER} approve-gate-change-acknowledgement`));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30G-D2: a refused bootstrap commit carries the typed repair the commit command printed", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "stuck" });
  try {
    const runner = (executable, argv) => (argv[0]?.endsWith("commit-pipeline-owned.mjs")
      ? { status: 2, stdout: JSON.stringify({ schema: "pipeline.commit-pipeline-owned.v1", status: "refused", code: "CPO-MANIFEST-EVIDENCE", reason: "the manifest lists evidence that is gone", repair: "run git restore -- specs/feature-abc/lifecycle.json" }), stderr: "" }
      : f.runner(executable, argv));
    const stopped = oneShotClose(f.input, { runCommand: runner });
    assert.equal(stopped.stop.code, "ONESHOT-RESULT-BOOTSTRAP-COMMIT", JSON.stringify(stopped).slice(0, 400));
    assert.match(stopped.stop.repair, /run git restore -- specs\/feature-abc\/lifecycle\.json/u);
    assert.match(stopped.stop.repair, /commit-pipeline-owned\.mjs --root [^ ]+ --agent/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C30J-J7 (queue C30-24 items 9 and 10, AC-112): the way out of a refusal is named where the refusal happens. Only text and a derived read: no stored status, no gate or signature behaviour changes.
test("C30J-J7: the bootstrap commit stop carries the recovery of a CPO-FOREIGN-CHANGES refusal (deleted evidence back by git restore) in the same way as the manifest one", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "stuck" });
  try {
    const runner = (executable, argv) => (argv[0]?.endsWith("commit-pipeline-owned.mjs")
      ? { status: 2, stdout: JSON.stringify({ schema: "pipeline.commit-pipeline-owned.v1", status: "refused", code: "CPO-FOREIGN-CHANGES", reason: "other files are uncommitted", others: ["specs/feature-abc/evidence/verify-candidate.json"], owned: [STATE_PATH], repair: "put the ORIGINAL bytes back with git restore -- specs/feature-abc/evidence/verify-candidate.json" }), stderr: "" }
      : f.runner(executable, argv));
    const stopped = oneShotClose(f.input, { runCommand: runner });
    assert.equal(stopped.stop.code, "ONESHOT-RESULT-BOOTSTRAP-COMMIT", JSON.stringify(stopped).slice(0, 400));
    assert.match(stopped.stop.repair, /follow it: put the ORIGINAL bytes back with git restore -- specs\/feature-abc\/evidence\/verify-candidate\.json/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30J-J7: the ordered clean-tree route names where a refusal of the owned commit carries its recovery, for a manifest AND for a deleted or modified tracked file", () => {
  const f = oneShotFixture({ acknowledgementMissing: true });
  try {
    writeFileSync(join(f.root, "untracked-note.md"), "note\n");
    const repair = oneShotClose(f.input, { runCommand: f.runner }).stop.repair;
    assert.match(repair, /CPO-MANIFEST-EVIDENCE/u);
    assert.match(repair, /CPO-FOREIGN-CHANGES[^;]*git restore/u, repair);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30J-J7: CLOSE-GATE-CHANGE-UNPROVEN names the way out on a clean and on a dirty tree, and a modified gate-definition file gets its exact restore step; the order hint stays", () => {
  const clean = oneShotFixture({ gateChangesUnproven: true });
  try {
    const stopped = oneShotClose(clean.input, { runCommand: clean.runner });
    assert.equal(stopped.stop.code, "CLOSE-GATE-CHANGE-UNPROVEN");
    assert.match(stopped.stop.repair, /the change is committed history[\s\S]*a revert is a new change that needs its own proof[\s\S]*the acknowledgement above is the one way the close passes with it/u, stopped.stop.repair);
    assert.match(stopped.stop.repair, /Calibration changes belong before the feature starts or in their own block, never while a close is running/u);
    assert.doesNotMatch(stopped.stop.repair, /git restore/u, "no gate-definition file is dirty: no restore is offered");
    assert.match(stopped.stop.repair, /^nothing was written; the PO acknowledges the unproven gate-definition changes once for this range: run node \S+pipeline-state\.mjs approve-gate-change-acknowledgement --by/u, "the acknowledgement stays the first step");
  } finally { rmSync(clean.root, { recursive: true, force: true }); }
  const f = oneShotFixture({ gateChangesUnproven: true, acceptanceMode: null }); // C33-ACC-S1: this case writes and commits its own pipeline.user.yaml, so the fixture commits none
  try {
    writeFileSync(join(f.root, "pipeline.user.yaml"), "gates: {}\n"); f.git("add", "--", "pipeline.user.yaml"); f.git("commit", "-q", "-m", "calibration");
    writeFileSync(join(f.root, "pipeline.user.yaml"), "gates: { changed: true }\n"); writeFileSync(join(f.root, "leftover.md"), "x\n");
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.stop.code, "CLOSE-GATE-CHANGE-UNPROVEN");
    assert.match(stopped.stop.repair, ORDERED_ROUTE, "the ordered route is unchanged");
    assert.match(stopped.stop.repair, /pipeline\.user\.yaml is modified in the work tree and not committed/u, stopped.stop.repair);
    assert.match(stopped.stop.repair, /copy the file outside the work tree first[^.]*git restore -- pipeline\.user\.yaml/u, stopped.stop.repair);
    assert.ok(!stopped.stop.repair.includes("git restore -- leftover.md"), "only the gate-definition file gets the restore");
    assert.deepEqual(f.calls, [], "the way out changes no stage order and writes nothing");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C30J-J7 (analysis C6, SM-4, E2-16): the package record of a correction round is moved back by EVERY one-shot run that finds the State proving the round, not only by the decline call.
// E2-16 settled: before this change a rerun did not retry the move (no `package-correction-round` stage outside the decline branch); the requalify moves after the bootstrap carried a `completed` record forward instead.
function packageRecordFixture(f, packageState) {
  const manifest = join(f.root, "specs/feature-abc/lifecycle.json");
  writeFileSync(manifest, `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-abc" }, state: packageState })}\n`);
  const moves = []; let refuse = false;
  const runner = (executable, argv) => {
    if (argv[0]?.endsWith("pipeline-state.mjs") && argv[1] === "feature-package-plan") { moves.push(`plan ${argv[argv.indexOf("--next-state") + 1]}`); if (refuse) return { status: 2, stdout: "", stderr: "Error: feature-package-plan refused (invalid-current-package)\n" }; }
    if (argv[0]?.endsWith("pipeline-state.mjs") && argv[1] === "feature-package-apply") { moves.push(`apply ${argv[argv.indexOf("--next-state") + 1]}`); writeFileSync(manifest, `${JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), state: argv[argv.indexOf("--next-state") + 1] })}\n`); }
    return f.runner(executable, argv);
  };
  return { runner, moves, state: () => JSON.parse(readFileSync(manifest, "utf8")).state, refuse: (value) => { refuse = value; } };
}
test("C30J-J7 (C6): a rerun that finds the State proving a correction round moves a completed or verifying package record back to implementing first, once (idempotent)", () => {
  for (const from of ["completed", "verifying"]) {
    const f = oneShotFixture({ continuity: true, resultBound: false, correctionRound: true });
    try {
      const p = packageRecordFixture(f, from);
      const first = oneShotClose(f.input, { runCommand: p.runner });
      assert.equal(first.stage, "result-bootstrap", JSON.stringify(first).slice(0, 400));
      assert.deepEqual(p.moves, ["plan implementing", "apply implementing"], `${from}: the admitted move ran first`);
      assert.equal(p.state(), "implementing");
      // The move wrote the manifest, so the stop that follows must not claim that nothing was written: its note says what moved and that it is uncommitted.
      assert.match(first.stop.repair, new RegExp(`^This call first moved the package record specs/feature-abc/lifecycle\\.json from ${from} back to implementing[^.]*; that change is written but not committed yet[\\s\\S]*"nothing was written" below counts from that move on`, "u"), first.stop.repair);
      assert.deepEqual(first.packageBack, { manifest: "specs/feature-abc/lifecycle.json", from, to: "implementing" });
      assert.match(f.git("status", "--porcelain"), /specs\/feature-abc\/lifecycle\.json/u, "the move is the one uncommitted owned output");
      assert.ok(f.calls.indexOf("pipeline-state feature-package-plan") < f.calls.indexOf("pipeline-state continuity-result-bootstrap-plan"), "before the bootstrap");
      const second = oneShotClose(f.input, { runCommand: p.runner });
      assert.equal(second.stage, "result-bootstrap");
      assert.deepEqual(p.moves, ["plan implementing", "apply implementing"], `${from}: a package that is already past this step is left alone`);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

test("C30J-J7 (C6): the move comes first: a correction-round run that stops at an earlier gate (the Critic round did not pass) has moved the record and says so", () => {
  const f = oneShotFixture({ continuity: true, resultBound: false, correctionRound: true, criticStanding: { status: "failed", blockers: 1, majors: 0, minors: 0 } });
  try {
    const p = packageRecordFixture(f, "completed");
    const stopped = oneShotClose(f.input, { runCommand: p.runner });
    assert.equal(stopped.stage, "critic-standing", JSON.stringify(stopped).slice(0, 400)); assert.equal(stopped.stop.code, "ONESHOT-CRITIC-NOT-PASSED");
    assert.deepEqual(p.moves, ["plan implementing", "apply implementing"]); assert.equal(p.state(), "implementing");
    assert.match(stopped.stop.repair, /^This call first moved the package record[\s\S]*not committed yet[\s\S]*nothing was written; correct the findings/u, stopped.stop.repair);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30J-J7 (C6): no move without the State's proof of a correction round, and a refused move is a typed stop with the hand route and the rerun, never a silent lag", () => {
  const first = oneShotFixture({ continuity: true, resultBound: false });
  try {
    const p = packageRecordFixture(first, "completed");
    oneShotClose(first.input, { runCommand: p.runner });
    assert.deepEqual(p.moves, [], "no declined-acceptance retirement in State: the record is not touched");
    assert.equal(p.state(), "completed");
  } finally { rmSync(first.root, { recursive: true, force: true }); }
  const f = oneShotFixture({ continuity: true, resultBound: false, correctionRound: true });
  try {
    const p = packageRecordFixture(f, "completed"); p.refuse(true);
    const stopped = oneShotClose(f.input, { runCommand: p.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400)); assert.equal(stopped.stage, "package-correction-round");
    assert.match(stopped.stop.repair, /feature-package-plan --root \S+ --manifest specs\/feature-abc\/lifecycle\.json --next-state implementing/u);
    assert.match(stopped.stop.repair, /rerun the identical command/u);
    assert.ok(!f.calls.includes("pipeline-state continuity-result-bootstrap-plan"), "nothing else ran");
    assert.equal(p.state(), "completed", "nothing was written");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30G-D2: a candidate Verify that reports status dirty lists the dirty paths and the ordered route instead of 'without committing'; a real red Verify keeps its text", () => {
  const f = oneShotFixture();
  try {
    writeFileSync(join(f.root, "foreign.txt"), "x\n");
    const dirtyVerify = (executable, argv) => (argv[0]?.endsWith("verify-evidence-producer.mjs") ? { status: 1, stdout: JSON.stringify({ status: "dirty", exitCode: 1, steps: [{ name: "candidate-preflight", exitCode: 1 }] }), stderr: "" } : f.runner(executable, argv));
    const stopped = oneShotClose(f.input, { runCommand: dirtyVerify });
    assert.equal(stopped.stage, "verify-candidate"); assert.equal(stopped.stop.code, "ONESHOT-VERIFY-RED");
    assert.match(stopped.stop.reason, /dirty/u);
    assert.doesNotMatch(stopped.stop.reason, /candidate-preflight/u, "the raw evidence JSON is not the reason");
    assert.match(stopped.stop.repair, /the work tree has \d+ uncommitted path\(s\)/u);
    assert.ok(stopped.stop.repair.includes("foreign.txt"), stopped.stop.repair);
    assert.match(stopped.stop.repair, /\(1\) the Pipeline's own outputs go in with node \S+commit-pipeline-owned\.mjs --root \S+ --agent[\s\S]*everything else is moved out of the work tree[\s\S]*never deleted/u);
    assert.match(stopped.stop.repair, /rerun the identical command/u);
    assert.doesNotMatch(stopped.stop.repair, /without committing/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const red = oneShotFixture({ verifyRed: true });
  try {
    const stopped = oneShotClose(red.input, { runCommand: red.runner });
    assert.equal(stopped.stop.code, "ONESHOT-VERIFY-RED");
    assert.match(stopped.stop.reason, /suite red/u);
    assert.match(stopped.stop.repair, /^fix what the Verify output names without committing, then rerun the identical command: /u);
  } finally { rmSync(red.root, { recursive: true, force: true }); }
});

test("C21E: the close writes the Critic addenda before Verify, asks for their commit, and the rerun goes on to Verify", () => {
  const f = oneShotFixture({ addendaWritten: true });
  try {
    const first = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(first.status, "commit-required", JSON.stringify(first).slice(0, 400));
    assert.ok(first.stages.includes("critic-addenda")); assert.deepEqual(first.commit.paths, ["specs/feature-abc/evidence/critic-addendum-r1.json"]);
    assert.match(first.commit.steps[0], /git add -f --/u, "the addenda live below a possibly ignored evidence directory");
    assert.match(first.message, /Do not build addenda by hand/u);
    assert.deepEqual(f.calls, [], "Verify, the package and the close must not run before the addenda are committed");
    f.addendaCommitted();
    const second = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(second.status, "commit-required", JSON.stringify(second).slice(0, 400));
    assert.equal(f.calls[0], "verify-evidence-producer.mjs", "the rerun reaches Verify");
    assert.ok(!second.stages.includes("critic-addenda"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C73 S8 (AC-264 is the closest existing accepted criterion, Spec unchanged; greenfield 2026-11-30 E5, measured): the onboarding ignore seed ignores the root `/evidence/` directory, where the Critic
// disposition evidence and the addenda are written, so a plain `git add` / `git commit` of them fails until they are force-added. The commit-required step of the addenda names `git add -f --` with exactly
// the written paths (never a directory) before the commit line. Already delivered by 76acc9582 (C21E); this pins the evidence shape of the greenfield, with the paths measured as ignored in a real repository.
test("C73 S8 E5: root evidence/ addenda paths that the ignore seed hides are staged with git add -f of exactly those paths before the commit line", () => {
  const paths = Array.from({ length: 10 }, (_, index) => [`evidence/critic-disposition-evidence-TASK-${index}.md`, `evidence/dispatch-critic-addendum-TASK-${index}.json`]).flat().sort();
  const f = oneShotFixture({ addendaWritten: true, addendaPaths: paths });
  try {
    writeFileSync(join(f.root, ".gitignore"), "/evidence/\n");
    f.git("add", "--", ".gitignore"); f.git("commit", "-q", "-m", "ignore seed");
    const ignored = execFileSync("git", ["-C", f.root, "check-ignore", "--", ...paths], { encoding: "utf8" }).split("\n").filter(Boolean).sort();
    assert.deepEqual(ignored, paths, "every listed path is ignored at the root, so the commit would fail without a forced add");
    const first = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(first.status, "commit-required", JSON.stringify(first).slice(0, 300));
    assert.deepEqual(first.commit.paths, paths);
    assert.equal(first.commit.steps[0], `git add -f -- ${paths.join(" ")}`, "the staging step forces exactly the listed paths");
    assert.match(first.commit.steps[2], new RegExp(`^git commit -F \\S+ -- ${paths.map((path) => path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join(" ")}$`, "u"), "the commit line lists the same paths");
    assert.doesNotMatch(first.commit.steps[0], /-- evidence\/?(?: |$)/u, "never widened to the directory");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// The real writer's session authority refuses a group or world accessible entry below the control directory; the stubs above create theirs with default modes.
function privateControlTree(path) {
  if (!existsSync(path)) return;
  chmodSync(path, statSync(path).isDirectory() ? 0o700 : 0o600);
  if (statSync(path).isDirectory()) for (const name of readdirSync(path)) privateControlTree(join(path, name));
}

// The real package verbs and the real planner; only Verify, registration and the coordinator are stubbed.
function withRealPackage(f, { state = "completed" } = {}) {
  const base = "specs/feature-abc";
  const artifact = (klass, name, authority, mutability, retention) => { const path = `${base}/${name}`; const bytes = `${klass}\n`; mkdirSync(dirname(join(f.root, path)), { recursive: true }); writeFileSync(join(f.root, path), bytes); return { class: klass, path, sha256: sha256Of(bytes), authority, mutability, retention }; };
  const artifacts = [artifact("prd", "prd.md", true, "mutable", "active"), artifact("spec", "spec.md", true, "mutable", "active"), artifact("acceptance", "acceptance.md", true, "mutable", "active"),
    { class: "result", path: `${base}/result.md`, sha256: f.resultSha, authority: true, mutability: "append-only", retention: "retain" }, artifact("candidate-evidence", "evidence/verify-old.json", false, "immutable", "retain")];
  const manifestPath = join(f.root, base, "lifecycle.json");
  const read = () => JSON.parse(readFileSync(manifestPath, "utf8"));
  f.git("add", "-A"); f.git("commit", "-q", "-m", "package files");
  const head = f.git("rev-parse", "HEAD").trim(); const tree = f.git("rev-parse", "HEAD^{tree}").trim();
  writeFileSync(manifestPath, `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-abc", rigor: 2 }, state, artifacts, candidate: { commit: head, tree }, supersedes: null }, null, 2)}\n`);
  f.git("add", "-A"); f.git("commit", "-q", "-m", "the close evidence commit moves HEAD past the candidate");
  const packaged = (executable, argv) => {
    const script = String(argv[0]).split("/").at(-1);
    if (script === "pipeline-state.mjs" && String(argv[1]).startsWith("feature-package-")) { f.calls.push(`pipeline-state ${argv[1]}`); privateControlTree(join(f.root, ".git/agent-pipeline")); return spawnSync(process.execPath, argv, { cwd: f.root, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: f.root } }); }
    if (script === "register-feature-package.mjs") {
      f.calls.push(script);
      const path = argv[argv.indexOf("--add-verify-evidence") + 1]; const value = read();
      value.artifacts = [...value.artifacts.filter((entry) => entry.path !== path), { class: "candidate-evidence", path, sha256: sha256Of(readFileSync(join(f.root, path))), authority: false, mutability: "immutable", retention: "retain" }];
      writeFileSync(manifestPath, `${JSON.stringify(value, null, 2)}\n`);
      return { status: 0, stdout: "{\"status\":\"registered\"}", stderr: "" };
    }
    return f.runner(executable, argv);
  };
  return { packaged, read, oldCandidate: head };
}

test("C21C: a resumed close whose package is completed on an older HEAD qualifies the new HEAD and rebinds the package instead of refusing", () => {
  const f = oneShotFixture({ startPhase: "checkpointed" });
  try {
    const { packaged, read, oldCandidate } = withRealPackage(f);
    writeFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), `${JSON.stringify({ criticVerifyLifecycleId: "d".repeat(64) })}\n`);
    mkdirSync(join(f.root, ".git/agent-pipeline/critic-verify-lifecycle"), { recursive: true });
    writeFileSync(join(f.root, `.git/agent-pipeline/critic-verify-lifecycle/${"d".repeat(64)}.json`), JSON.stringify({ critic: { packetId: f.packetId } }));
    const result = oneShotClose({ ...f.input, criticPacketId: null, resumeLifecycleId: "lc-1" }, { runCommand: packaged });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 600));
    const head = f.git("rev-parse", "HEAD").trim();
    assert.notEqual(oldCandidate, head);
    assert.equal(read().state, "completed"); assert.equal(read().candidate.commit, head, "the package is bound to the current HEAD");
    assert.deepEqual(f.independenceChecks, [f.packetId], "the packet comes from the earlier close's own receipt");
    assert.ok(result.stages.includes("requalify-candidate"), result.stages.join());
    assert.equal(JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), "utf8")).criticVerifyLifecycleId, f.lifecycleId, "the audit request names the receipt of the new Verify");
    const moves = f.calls.filter((call) => call.startsWith("pipeline-state feature-package-"));
    assert.deepEqual(moves, ["pipeline-state feature-package-plan", "pipeline-state feature-package-apply", "pipeline-state feature-package-plan", "pipeline-state feature-package-apply"]);
    assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C21C: the owner route names the typed reason of a refused requester instead of only its code", async () => {
  const { ownerRouteRequesterRefusal } = await import("./continuity-owner-route.mjs");
  const platform = ownerRouteRequesterRefusal(Object.assign(new Error("x"), { code: "SDC-AUTHORITY-UNAVAILABLE", reason: "WINDOWS-REQUESTER-STORAGE" }), "/repo");
  assert.match(platform, /\(SDC-AUTHORITY-UNAVAILABLE: WINDOWS-REQUESTER-STORAGE\)/u);
  assert.match(platform, /session-authority-repair\.mjs inspect --root \/repo/u);
  assert.match(ownerRouteRequesterRefusal(Object.assign(new Error("x"), { code: "OSV-REPLAY" }), "/repo"), /\(OSV-REPLAY\)/u, "no reason, no empty colon");
});

test("C21D: every private record name the requester bridge publishes passes the Windows path check", async () => {
  const { WINDOWS_REQUESTER_PRIVATE_REF: check } = await import("../lib/windows-requester-runtime.mjs");
  // Candidate 33: the bridge is a facade over four part files; the published names are read from the facade and its parts.
  const source = ["session-requester-bridge.mjs", "session-requester-bridge-core.mjs", "session-requester-bridge-child.mjs", "session-requester-bridge-continuity.mjs", "session-requester-bridge-owner-route.mjs"].map((name) => readFileSync(new URL(`../lib/${name}`, import.meta.url), "utf8")).join("\n");
  const published = [...source.matchAll(/ensureNamespace\(r\),'(invocations|transports)','([a-z-]+-)'\+randomBytes\(12\)/gu)].map(([, directory, prefix]) => `${directory}/${prefix}`);
  assert.ok(published.length >= 5, `found only: ${published.join(", ")}`);
  for (const name of published) assert.match(`.git/agent-pipeline/run/session-requesters/${name}${"a".repeat(24)}.json`, check, name);
  assert.match(`.git/agent-pipeline/run/session-requesters/controller-${"a".repeat(24)}.1.json`, check, "the binding of a controller session");
  for (const refused of ["invocations/other-", "invocations/../child-", "transports/owner-route-"]) assert.doesNotMatch(`.git/agent-pipeline/run/session-requesters/${refused}${"a".repeat(24)}.json`, check, refused);
  assert.doesNotMatch(`.git/agent-pipeline/run/session-requesters/invocations/owner-route-${"A".repeat(24)}.json`, check, "the hex part stays lower case");
});

function ownerRouteInvocationFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c21d-owner-route-")));
  execFileSync("git", ["init", "-q", root]);
  const commonDir = join(root, ".git");
  const directory = join(commonDir, "agent-pipeline", "run", "session-requesters", "invocations");
  mkdirSync(directory, { recursive: true });
  const repositorySha256 = createHash("sha256").update(canonical({ primaryRoot: root, commonDir })).digest("hex");
  const record = { schema: "pipeline.continuity-owner-route-invocation.v1", repositorySha256, sessionId: "controller-abc", lifecycleId: "close-1", entry: "continuity-result-close-plan", process: { platform: "win32", pid: 4242 } };
  const path = join(directory, `owner-route-${"a".repeat(24)}.json`);
  writeFileSync(path, `${canonical(record)}\n`);
  chmodSync(path, 0o644);
  return { root, path, record };
}

test("C21D: on Windows a killed owner-route call is found through the native reader, without POSIX owner checks", async () => {
  const { inspectSourceOwnedContinuityOwnerRouteInvocation: inspect } = await import("../lib/session-requester-bridge.mjs");
  const f = ownerRouteInvocationFixture();
  try {
    const input = { rootDir: f.root, sessionId: "controller-abc" };
    const reads = [];
    const found = inspect(input, { platform: "win32", readWindows: (path) => { reads.push(path); return readFileSync(path); }, processStatus: (p) => (p.pid === 4242 ? "dead" : "unknown") });
    assert.deepEqual({ ...found }, { status: "found", sessionId: "controller-abc", lifecycleId: "close-1", entry: "continuity-result-close-plan", ownerStatus: "dead" });
    assert.deepEqual(reads, [f.path]);
    const unreadable = inspect(input, { platform: "win32", readWindows: () => { throw new Error("WIN-AUTH"); }, processStatus: () => "dead" });
    assert.equal(unreadable.status, "absent", "a record the native reader refuses proves nothing");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C21D: on POSIX an owner-route record with open permissions stays refused", { skip: process.platform === "win32" }, async () => {
  const { inspectSourceOwnedContinuityOwnerRouteInvocation: inspect } = await import("../lib/session-requester-bridge.mjs");
  const f = ownerRouteInvocationFixture();
  try {
    assert.equal(inspect({ rootDir: f.root, sessionId: "controller-abc" }, { processStatus: () => "dead" }).status, "absent");
    chmodSync(f.path, 0o600);
    assert.equal(inspect({ rootDir: f.root, sessionId: "controller-abc" }, { processStatus: () => "dead" }).status, "found");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C21C: a resumed close past the prepared phase is not requalified", () => {
  const prepared = oneShotFixture({ startPhase: "tracked-close-finalized" });
  try {
    withRealPackage(prepared);
    writeFileSync(join(prepared.root, "specs/feature-abc/evidence/audit-request.json"), `${JSON.stringify({ criticVerifyLifecycleId: "d".repeat(64) })}\n`);
    const result = oneShotClose({ ...prepared.input, resumeLifecycleId: "lc-1" }, { runCommand: prepared.runner });
    assert.equal(result.stages?.includes("requalify-candidate") ?? false, false, JSON.stringify(result).slice(0, 300));
    assert.equal(prepared.calls.includes("verify-evidence-producer.mjs"), false, "no new Verify once the close is past prepared");
    assert.deepEqual(prepared.independenceChecks, []);
  } finally { rmSync(prepared.root, { recursive: true, force: true }); }
});

test("C21C: a first run that finds its package already completed on this HEAD does not move it again", () => {
  const f = oneShotFixture();
  try {
    const { packaged, read } = withRealPackage(f);
    const value = read(); value.candidate = { commit: f.git("rev-parse", "HEAD").trim(), tree: f.git("rev-parse", "HEAD^{tree}").trim() };
    writeFileSync(join(f.root, "specs/feature-abc/lifecycle.json"), `${JSON.stringify(value, null, 2)}\n`);
    const result = oneShotClose(f.input, { runCommand: packaged });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    assert.deepEqual(f.calls.filter((call) => call.startsWith("pipeline-state feature-package-")), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("P3: every stop that needs a human is one typed reason with its exact repair, and nothing later ran", () => {
  const missing = oneShotFixture({ packetOnDisk: false });
  try {
    const stopped = oneShotClose({ ...missing.input, criticPacketId: null }, { runCommand: missing.runner });
    assert.equal(stopped.status, "stopped"); assert.equal(stopped.stop.code, "ONESHOT-CRITIC-PACKET-MISSING"); assert.match(stopped.stop.repair, /--critic-packet-id/u); assert.deepEqual(missing.calls, []);
  } finally { rmSync(missing.root, { recursive: true, force: true }); }
  const red = oneShotFixture({ verifyRed: true });
  try {
    const stopped = oneShotClose(red.input, { runCommand: red.runner });
    assert.equal(stopped.status, "stopped"); assert.equal(stopped.stop.code, "ONESHOT-VERIFY-RED"); assert.match(stopped.stop.repair, /rerun the identical command/u); assert.deepEqual(red.calls, ["verify-evidence-producer.mjs"]);
  } finally { rmSync(red.root, { recursive: true, force: true }); }
  const refused = oneShotFixture();
  try {
    const runner = (executable, argv) => argv[1] === "plan-transition" && argv.includes("feature-close-prepared")
      ? { status: 2, stdout: JSON.stringify({ schema: "pipeline.close-coordinator.error.v1", status: "refused", code: "CLOSE-CRITIC-CALLER-AUTHORED", message: "repair: record the PO acknowledgement with approve-critic-acknowledgement" }), stderr: "" }
      : refused.runner(executable, argv);
    const stopped = oneShotClose(refused.input, { runCommand: runner });
    assert.equal(stopped.status, "stopped"); assert.equal(stopped.stop.code, "CLOSE-CRITIC-CALLER-AUTHORED"); assert.match(stopped.stop.repair, /approve-critic-acknowledgement/u);
    assert.match(stopped.next, /--resume-lifecycle-id /u, "the rerun resumes the started lifecycle and skips the evidence stages");
    assert.match(stopped.next, new RegExp(`--critic-packet-id ${refused.input.criticPacketId} `, "u"), "the printed resume keeps the packet: with two rounds on record it would stop at ONESHOT-CRITIC-PACKET-MISSING");
  } finally { rmSync(refused.root, { recursive: true, force: true }); }
});

test("P3: after the commit the next call continues to closed-local; an uncommitted tree or a blocking scan stops with its repair", () => {
  const f = oneShotFixture({ closed: true, startPhase: "tracked-close-finalized" });
  try {
    writeFileSync(join(f.root, "dirty.txt"), "x\n"); writeFileSync(join(f.root, STATE_PATH), "{\"schema\":\"pipeline.state.v0\",\"closedFeatures\":[{\"id\":\"feature-abc\"},{\"id\":\"x\"}]}\n");
    const pending = oneShotClose({ ...f.input, resumeLifecycleId: "lc-1" }, { runCommand: f.runner });
    assert.equal(pending.status, "stopped"); assert.equal(pending.stop.code, "ONESHOT-COMMIT-PENDING"); assert.match(pending.stop.repair, /git add -- .*pipeline-state\.json/u);
    f.git("checkout", "--", STATE_PATH); rmSync(join(f.root, "dirty.txt"));
    const blocked = oneShotFixture({ closed: true, startPhase: "tracked-close-finalized", securityBlocking: true });
    try {
      const stopped = oneShotClose({ ...blocked.input, resumeLifecycleId: "lc-1" }, { runCommand: blocked.runner });
      assert.equal(stopped.status, "stopped"); assert.equal(stopped.stop.code, "ONESHOT-SECURITY-BLOCKING"); assert.match(stopped.stop.repair, /security-scan\.mjs/u);
    } finally { rmSync(blocked.root, { recursive: true, force: true }); }
    const done = oneShotClose({ ...f.input, resumeLifecycleId: "lc-1" }, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", JSON.stringify(done).slice(0, 400));
    assert.deepEqual(f.calls.slice(f.calls.indexOf("close-coordinator inspect", 1)), ["close-coordinator inspect", "close-coordinator plan-transition", "close-coordinator apply-transition", "verify-evidence-producer.mjs", "security-scan.mjs", "close-coordinator plan-transition", "close-coordinator apply-transition", "close-coordinator drive", "close-coordinator plan-transition", "close-coordinator apply-transition"]);
    // C71c (Antigravity existing-repository report): the frozen-candidate scan reads HEAD's committed bytes, so the evidence/verify-candidate.json the step
    // before it just wrote cannot stop the close as an untracked path in a project whose .gitignore has no /evidence/ yet.
    assert.deepEqual(f.scanArgvs.at(-1).slice(-2), ["--scan-mode", "snapshot"]);
    assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("CFC-2: a rerun rolls back only its own uncommitted outputs of an earlier attempt, and leaves any other dirty tree to the Verify", () => {
  const f = oneShotFixture({ verifyRed: true });
  try {
    const manifest = join(f.root, "specs/feature-abc/lifecycle.json");
    writeFileSync(manifest, "{\"state\":\"implementing\"}\n"); f.git("add", "-A"); f.git("commit", "-q", "-m", "package");
    const leaveAttempt = () => {
      writeFileSync(manifest, "{\"state\":\"completed\"}\n");
      for (const name of ["audit-request.json", "verify-candidate.json"]) writeFileSync(join(f.root, "specs/feature-abc/evidence", name), "{}\n");
    };
    leaveAttempt();
    writeFileSync(join(f.root, "foreign.txt"), "x\n");
    oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(readFileSync(manifest, "utf8"), "{\"state\":\"completed\"}\n", "a foreign dirty path keeps every output");
    assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/audit-request.json")), true);
    rmSync(join(f.root, "foreign.txt"));
    for (const name of ["audit-request.json", "verify-candidate.json"]) rmSync(join(f.root, "specs/feature-abc/evidence", name));
    oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(readFileSync(manifest, "utf8"), "{\"state\":\"completed\"}\n", "a modified package with no evidence of an earlier attempt is not touched");
    leaveAttempt();
    const before = f.calls.length;
    oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(readFileSync(manifest, "utf8"), "{\"state\":\"implementing\"}\n");
    assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/audit-request.json")), false);
    assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/verify-candidate.json")), false);
    assert.deepEqual(f.calls.slice(before), ["verify-evidence-producer.mjs"], "the Verify runs on the rolled back tree");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("CGF-21: closed-local names the Critic-bound push Verify with the packet of the close, argv as the close chain walk runs it", () => {
  const f = oneShotFixture({ closed: true, startPhase: "cleanup-complete" });
  try {
    const resumed = { ...f.input, criticPacketId: null, resumeLifecycleId: "lc-1" };
    assert.equal(oneShotClose(resumed, { runCommand: f.runner }).pushEvidence, undefined, "no readable audit request, so the close names no packet it cannot prove");
    mkdirSync(join(f.root, "specs/feature-abc/evidence"), { recursive: true });
    writeFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), `${JSON.stringify({ criticVerifyLifecycleId: "d".repeat(64) })}\n`);
    mkdirSync(join(f.root, ".git/agent-pipeline/critic-verify-lifecycle"), { recursive: true });
    writeFileSync(join(f.root, `.git/agent-pipeline/critic-verify-lifecycle/${"d".repeat(64)}.json`), JSON.stringify({ critic: { packetId: f.packetId } }));
    const done = oneShotClose(resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", JSON.stringify(done).slice(0, 400));
    assert.deepEqual(done.pushEvidence.argv.slice(1), ["--root", f.root, "--mode", "release", "--critic-packet-id", f.packetId, "--critic-evidence-feature-id", "feature-abc", "--out", "evidence/verify-latest.json"]);
    assert.match(done.pushEvidence.argv[0], /verify-evidence-producer\.mjs$/u);
    assert.doesNotMatch(done.pushEvidence.note, /overwrites|aside/u);
    mkdirSync(join(f.root, "evidence"), { recursive: true }); writeFileSync(join(f.root, "evidence/verify-latest.json"), "{}\n");
    const again = oneShotClose(resumed, { runCommand: f.runner });
    assert.match(again.pushEvidence.note, /overwrites evidence\/verify-latest\.json in place; do not mv or rm it via shell/u);
    assert.doesNotMatch(again.pushEvidence.note, /aside/u);
    assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C22 (AC-108, PO decisions 2026-11-09): the human acceptance question, the effects the close really touched, the closed handover, the Critic reports ----
const ACCEPTANCE_FILE = "specs/feature-abc/acceptance.md"; const SPEC_POINTER = "# Acceptance pointer: feature-abc\n\nThe criteria are the approved Spec's (specs/feature-abc/spec.md).\n";
const EMPTY_DIGEST = sha256Of("");
const headOf = (f) => f.git("rev-parse", "HEAD").trim();
function packageFixture(f, { acceptanceAuthority = false, candidate = { commit: "a".repeat(40), tree: "b".repeat(40) } } = {}) {
  const base = join(f.root, "specs/feature-abc"); const bytes = { "prd.md": "prd\n", "spec.md": "spec\n", "acceptance.md": SPEC_POINTER, "result.md": "# Result\n", "evidence/candidate.json": "{}\n" };
  for (const [name, text] of Object.entries(bytes)) writeFileSync(join(base, name), text);
  const entry = (cls, name, authority, mutability) => ({ class: cls, path: `specs/feature-abc/${name}`, sha256: sha256Of(bytes[name]), authority, mutability, retention: "active" });
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id: "feature-abc", rigor: 1 }, state: "completed", artifacts: [entry("prd", "prd.md", true, "mutable"), entry("spec", "spec.md", true, "mutable"), entry("acceptance", "acceptance.md", acceptanceAuthority, "immutable"), entry("result", "result.md", false, "immutable"), entry("candidate-evidence", "evidence/candidate.json", false, "immutable")], candidate, supersedes: null };
  writeFileSync(join(base, "lifecycle.json"), `${JSON.stringify(manifest, null, 2)}\n`); f.git("add", "-A"); f.git("commit", "-q", "-m", "package");
  return { manifestPath: "specs/feature-abc/lifecycle.json", pointerSha: sha256Of(SPEC_POINTER) };
}

test("C22 CGR-06: the one-shot stops once, after the candidate Verify (C30G-E1), with the one sentence to ask the human; the sentence says the close counts as the acceptance and names the open checks", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const stopped = oneShotClose({ ...f.input, openChecks: ["real device check"] }, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400));
    assert.equal(stopped.stage, "acceptance"); assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.match(stopped.stop.reason, /counts as the human acceptance of this feature package/u); assert.match(stopped.stop.reason, /real device check/u); assert.ok(stopped.stop.reason.includes("feature-abc"));
    assert.match(stopped.stop.repair, /--human-acceptance/u); assert.match(stopped.stop.repair, /--open-check\b/u);
    assert.match(stopped.stop.repair, /how you really started or opened the delivered result[\s\S]*or say plainly that you could not and why/u, "the human decides knowing whether the result was really run");
    assert.deepEqual(f.calls, BEFORE_THE_QUESTION, "the Verify, its registration and the package moves ran; no close stage did"); assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false);
    assert.equal(f.git("status", "--porcelain", "--untracked-files=all").trim(), `?? ${VERIFY_PATH}`, "only the Verify evidence is on disk (the fixture's package stand-ins write nothing)");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C22 CGR-06: the answer is recorded in the feature's acceptance.md with the literal answer, the candidate commit and the open checks, labelled as an attribution record and not a signature", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const head = headOf(f); const answer = "Yes, I accept."; // C28 (QG-04, restated in place): the fixed yes form, normalised for case and closing punctuation; the literal answer is recorded as given.
    const result = oneShotClose({ ...f.input, humanAcceptance: answer, openChecks: ["real device check"] }, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    const text = readFileSync(join(f.root, ACCEPTANCE_FILE), "utf8");
    assert.ok(text.includes(JSON.stringify(answer)), "the literal answer"); assert.ok(text.includes(head), "the candidate commit"); assert.match(text, /real device check/u);
    assert.match(text, /attribution record/u); assert.match(text, /not a signature/u);
    assert.ok(result.commit.paths.includes(ACCEPTANCE_FILE), "the record travels in the one close commit"); assert.deepEqual(forbidden(f.calls), []);
    assert.throws(() => oneShotClose({ ...f.input, humanAcceptance: "  " }, { runCommand: f.runner }), (error) => error.code === "FINISH-ACCEPTANCE");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C22 CGR-06: a rerun with an acceptance recorded for the same candidate does not ask again, and a changed candidate asks again", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const answer = "yes, I accept"; // C28 (QG-04, restated in place): the fixed yes form.
    assert.equal(oneShotClose({ ...f.input, humanAcceptance: answer }, { runCommand: f.runner }).status, "commit-required");
    f.git("checkout", "--", STATE_PATH);
    const again = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(again.status, "commit-required", JSON.stringify(again).slice(0, 400)); assert.ok(readFileSync(join(f.root, ACCEPTANCE_FILE), "utf8").includes(JSON.stringify(answer)), "the recorded answer is kept");
    f.git("add", "-A"); f.git("commit", "-q", "-m", "close outputs"); f.git("checkout", "HEAD~1", "--", STATE_PATH);
    const changed = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(changed.stage, "acceptance"); assert.equal(changed.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C22 CGR-06: a resumed close never asks (the question belongs to the evidence stages before the irreversible part)", () => {
  const f = oneShotFixture({ acceptance: false, startPhase: "checkpointed" });
  try {
    const resumed = oneShotClose({ ...f.input, criticPacketId: null, resumeLifecycleId: "lc-1" }, { runCommand: f.runner });
    assert.notEqual(resumed.stop?.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(resumed).slice(0, 300));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C33-ACC-S1 (ADR-0106 stage 1, slice S1; AC-108 is the closest existing accepted criterion): the chat path is pinned byte for byte BEFORE the signature route exists ----
// In `chat` mode ADR-0106 changes nothing (Decision 3): the fixed yes question, the attribution label, the stops and the decline stay as they are. These cases run the existing flow on a repository that
// COMMITS `gates.human_approval: chat` (the fixture default) and assert stored bytes and exact texts, so the slice that gives the default mode `signature` its own route cannot move the chat path unseen.
const CHAT_YES_TEXT = "\"yes, I accept\", \"yes\", \"yes, accepted\", \"accepted\", \"I accept\", or another plainly positive answer such as \"good\", \"ok\", \"approved\"";
const FINISH_SCRIPT = fileURLToPath(new URL("./finish-feature.mjs", import.meta.url));
const chatRerun = (f, { packet = true } = {}) => `${humanCommandLine({ argv: [FINISH_SCRIPT, "--one-shot", "--root", f.root, "--by", "PO", "--architecture-impact", "no-architecture-impact"] })}${packet ? ` --critic-packet-id ${f.packetId}` : ""}`;
const onTheChatPath = (f) => { const read = readHumanApprovalMode(f.root, { legacyKind: "push" }); assert.deepEqual({ mode: read.mode, source: read.source, scope: read.scope }, { mode: "chat", source: "pipeline.user.yaml", scope: "global" }, "the repository commits the chat mode, so this case runs on the chat path"); };

test("C33-ACC-S1: the fixture commits gates.human_approval: chat by default, and its option off commits no pipeline.user.yaml (the signature default)", () => {
  const f = oneShotFixture();
  try {
    onTheChatPath(f);
    assert.equal(f.git("show", "HEAD:pipeline.user.yaml"), "gates:\n  human_approval: chat\n", "the committed bytes");
    assert.equal(f.git("status", "--porcelain", "--untracked-files=all").trim(), "", "the committed file leaves the tree clean");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const bare = oneShotFixture({ acceptanceMode: null });
  try {
    const read = readHumanApprovalMode(bare.root, { legacyKind: "push" });
    assert.deepEqual({ mode: read.mode, source: read.source }, { mode: "signature", source: "default" }, "no committed file: the reader's own fail-closed default");
    assert.equal(bare.git("ls-tree", "-r", "--name-only", "HEAD").split("\n").includes("pipeline.user.yaml"), false, "measured: the base fixture commits no pipeline.user.yaml");
  } finally { rmSync(bare.root, { recursive: true, force: true }); }
});

test("C33-ACC-S1: the chat acceptance record is stored byte for byte as it is rendered today: literal answer, candidate, open checks, the attribution sentence, nothing else", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    onTheChatPath(f);
    const head = headOf(f);
    const result = oneShotClose({ ...f.input, humanAcceptance: "Yes, I accept.", openChecks: ["real device check"] }, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    const stored = readFileSync(join(f.root, ACCEPTANCE_FILE));
    const expected = ["# Human acceptance", "", "<!-- close-acceptance:begin -->", "## Human acceptance of this feature package", "",
      `- Candidate: \`${head}\``, "- Answer (literal): \"Yes, I accept.\"", "- Open checks:", "  - real device check", "  - any manual or real-device check of the product, which this close does not run",
      "- Record type: an attribution record of the human's answer in the chat, not a signature and not proof; the performed close counts as the human acceptance of this feature package.",
      "<!-- close-acceptance:end -->", ""].join("\n");
    assert.equal(stored.toString("utf8"), expected, "the stored text");
    assert.equal(sha256Of(stored), sha256Of(expected), "the stored bytes");
    assert.deepEqual(readAcceptanceRecord(f.root, "feature-abc"), { candidate: head, answer: "Yes, I accept.", openChecks: ["real device check", "any manual or real-device check of the product, which this close does not run"], path: ACCEPTANCE_FILE, basis: "attribution", signature: null }, "the record reads back with the four fields it always had; since slice S2 the parser also names the basis of a chat record as attribution, without a signature (restated for the stacked chain; the stored bytes above stay pinned)");
    assert.ok(result.commit.paths.includes(ACCEPTANCE_FILE), "the record travels in the one close commit");
    assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/human-acceptance.md")), false, "no second copy and no signature or proof file is written");
    assert.deepEqual(readdirSync(join(f.root, "specs/feature-abc/evidence")).sort(), ["audit-request.json", "close-quality-snapshot.json", "gate-changes.json", "sbom", "tracked-close.json", "verify-candidate.json"], "the evidence directory holds exactly today's files: no signature, proof or request file");
    assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C75 O1 R-16 wiring (AC-264 is the closest existing accepted criterion; PO tile R-16): for a browser product (the Spec requires browser-e2e evidence or names the reserved browser-smoke check) on a host whose browser capability is not ready,
// the device/browser check is a named open item with an owner in the acceptance question, which the signed or chat record then carries. It is never a block: the stop is the ordinary acceptance question.
test("C75 O1 R-16: a browser product without the browser capability names the browser/device check, with its owner, in the acceptance question; a ready capability or a non-browser Spec names none", () => {
  const asked = (spec, state) => {
    const f = oneShotFixture({ acceptance: false });
    try {
      onTheChatPath(f);
      const result = oneShotClose(f.input, { runCommand: f.runner, readSpecFn: () => spec, browserCapability: () => ({ state, code: "BCR-TEST" }) });
      assert.deepEqual({ status: result.status, stage: result.stage, code: result.stop.code }, { status: "stopped", stage: "acceptance", code: "ONESHOT-ACCEPTANCE-REQUIRED" }, JSON.stringify(result).slice(0, 400));
      return result.stop.reason;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  };
  const named = asked("| AC-1 | works | evidence class: browser-e2e |\n", "package-missing");
  assert.match(named, /Checks still open: browser\/device check of the product is not run here \(browser capability: package-missing\); owner: \S+; any manual or real-device check of the product, which this close does not run\./u, named);
  for (const [spec, state] of [["| AC-1 | works | browser-e2e |\n", "ready"], ["| AC-1 | works | unit test |\n", "package-missing"]]) {
    assert.equal(asked(spec, state).includes("browser/device check"), false, `${state}: ${spec}`);
  }
});

// C75 Y (AC-264 is the closest existing accepted criterion; PO tile 2026-12-03, Codex report P2: the tablet check stayed open after the reader rounds): a feature whose diff changes user documentation (README, docs/ except docs/adr/) in a browser product
// (any Spec of the project requires browser-e2e evidence or names the reserved browser-smoke check) opens the SAME named browser/device item with its owner. It never blocks; an unknown or unreadable state yields no item.
test("C75 Y: a user-documentation change of a browser product (an earlier Spec requires browser evidence) names the browser/device check with its owner, a ready capability included; no other change, no browser product or an unreadable state names none", () => {
  const BROWSER = "| AC-1 | works | evidence class: browser-e2e |\n", PLAIN = "| AC-1 | works | unit test |\n";
  const asked = ({ paths, specs = { "earlier-browser-feature": BROWSER }, state = "package-missing", list = ["earlier-browser-feature", "later-plain-feature"] }) => {
    const f = oneShotFixture({ acceptance: false });
    try {
      onTheChatPath(f);
      const result = oneShotClose(f.input, {
        runCommand: f.runner, readSpecFn: (root, id) => specs[id] ?? PLAIN,
        listSpecFeaturesFn: () => { if (list instanceof Error) throw list; return list; },
        changedPathsFn: () => { if (paths instanceof Error) throw paths; return paths; },
        browserCapability: () => ({ state, code: "BCR-TEST" }),
      });
      assert.deepEqual({ status: result.status, stage: result.stage, code: result.stop.code }, { status: "stopped", stage: "acceptance", code: "ONESHOT-ACCEPTANCE-REQUIRED" }, JSON.stringify(result).slice(0, 400));
      return result.stop.reason;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  };
  for (const paths of [["README.md", "src/app.js"], ["docs/usage.md"], ["docs/guide/start.md"], ["packages/web/README.md"]]) {
    assert.match(asked({ paths }), /Checks still open: browser\/device check of the product is not run here \(browser capability: package-missing\); owner: \S+; any manual or real-device check of the product, which this close does not run\./u, JSON.stringify(paths));
  }
  const none = (label, options) => assert.equal(asked(options).includes("browser/device check"), false, label);
  none("source only", { paths: ["src/app.js", "specs/x/spec.md"] });
  none("an ADR only", { paths: ["docs/adr/0001-x.md"] });
  none("no browser product", { paths: ["README.md"], specs: { "earlier-browser-feature": PLAIN } });
  // A ready capability only shows the host could run a browser; no reader of browser evidence of THIS candidate exists, and a documentation change does not make the own Spec's evidence run, so the item stays named.
  assert.match(asked({ paths: ["README.md"], state: "ready" }), /Checks still open: browser\/device check of the product is not run here \(browser capability: ready\); owner: \S+; any manual or real-device check/u);
  none("changed paths unreadable", { paths: new Error("git failed") });
  none("spec list unreadable", { paths: ["README.md"], list: new Error("no specs directory") });
  none("a browser product, no paths", { paths: [] });
});

test("C33-ACC-S1: the stops of the existing flow keep their code, stage and exact text: no active feature, the question after the Verify, and a non-yes answer; none of them writes an acceptance", () => {
  const closed = oneShotFixture({ closed: true });
  try {
    onTheChatPath(closed);
    const stopped = oneShotClose({ ...closed.input, criticPacketId: null }, { runCommand: closed.runner });
    assert.deepEqual({ status: stopped.status, stage: stopped.stage, code: stopped.stop.code, reason: stopped.stop.reason }, { status: "stopped", stage: "preflight", code: "ONESHOT-NO-ACTIVE-FEATURE", reason: "Pipeline State has no active feature, so there is nothing to close." });
    assert.equal(stopped.stop.repair, `if a close was started, rerun with the lifecycle id it printed: ${chatRerun(closed, { packet: false })} --resume-lifecycle-id <id>`);
  } finally { rmSync(closed.root, { recursive: true, force: true }); }
  const f = oneShotFixture({ acceptance: false });
  try {
    onTheChatPath(f);
    const head = headOf(f); const rerun = chatRerun(f);
    const bothWays = `if the human answered with one of the clear yes forms (${CHAT_YES_TEXT}), rerun the identical command: ${rerun} --human-acceptance "<the human's literal answer>". Any other answer (a bug, a change request, a doubt, a question) is a decline, not an acceptance: rerun the identical command with ${rerun} --human-decline "<the human's literal answer>"; the feature then returns to a correction round without reopening the design.`;
    const asked = oneShotClose(f.input, { runCommand: f.runner });
    assert.deepEqual({ status: asked.status, stage: asked.stage, code: asked.stop.code }, { status: "stopped", stage: "acceptance", code: "ONESHOT-ACCEPTANCE-REQUIRED" }, JSON.stringify(asked).slice(0, 400));
    assert.equal(asked.stop.reason, `Do you accept the feature package feature-abc at candidate ${head}? The candidate Verify has passed for this candidate. The performed close counts as the human acceptance of this feature package. Checks still open: any manual or real-device check of the product, which this close does not run. To accept, answer with one of these forms: ${CHAT_YES_TEXT}; when one of them is the first sentence, your next request may follow it (it is recorded, not read as part of the acceptance); any other answer is not an acceptance.`);
    // C66 WP-9 (QG-04, restated in place: the stop text is the briefed S7 correction, it no longer promises a second Verify run; the rest of the text is byte-identical): the first call says its Verify ran, and the rerun text says what it keeps.
    assert.equal(asked.stop.repair, `The candidate Verify ran: no-earlier-verify-evidence. The evidence is written but not committed (${VERIFY_PATH}; the feature package manifest moved to completed): do not commit it. The rerun below discards those uncommitted outputs (stage discard-own-leftovers) and keeps this passing Verify while the candidate commit, the tree, the Critic packet and the private Critic/Verify receipt are unchanged; any change runs the Verify again and names the reason (the producer may also reuse the suite receipts of the same candidate), so leave the tree as it is. In the same message, say in one line how you really started or opened the delivered result and what it showed, whatever kind of result it is, or say plainly that you could not and why, and then also name it with --open-check. Ask the human exactly this one sentence in the chat (reason above), then ${bothWays} If a check you know about is missing from the sentence (for example a real device check), first rerun with --open-check "<check>" so the sentence names it, then ask. The answer is recorded in the feature's acceptance record as an attribution record; nothing is signed.`);
    assert.deepEqual(f.calls, BEFORE_THE_QUESTION); assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false); assert.equal(f.git("status", "--porcelain", "--untracked-files=all").trim(), `?? ${VERIFY_PATH}`);
    const callsAfterQuestion = f.calls.length;
    const notYes = oneShotClose({ ...f.input, humanAcceptance: "no, it crashes" }, { runCommand: f.runner });
    assert.deepEqual({ status: notYes.status, stage: notYes.stage, code: notYes.stop.code }, { status: "stopped", stage: "acceptance", code: "ONESHOT-ACCEPTANCE-NOT-YES" });
    assert.equal(notYes.stop.reason, `The answer given with --human-acceptance is none of the clear yes forms ${CHAT_YES_TEXT} (case, commas, spaces and a closing . or ! do not matter), so it is not recorded as an acceptance.`);
    assert.equal(notYes.stop.repair, `nothing was written by this call; what the asking call's Verify left in the tree (its evidence, the package move) stays uncommitted, do not commit it: the next rerun discards it. ${bothWays} The answer is recorded as an attribution record in the feature's acceptance record only for the yes form; nothing is signed.`);
    assert.equal(f.calls.length, callsAfterQuestion, "the answer is checked before any stage runs"); assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false, "a non-yes answer records nothing");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S1: --human-decline is unchanged: the decline record is stored byte for byte, no acceptance is written, no Verify runs, and the result names the same stages, message and absence of a Result to retire", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    onTheChatPath(f);
    const head = headOf(f); const answer = "no, the start button does nothing";
    const result = oneShotClose({ ...f.input, humanDecline: answer, openChecks: ["real device check"] }, { runCommand: f.runner, nowFn: () => "2026-11-20T09:00:00.000Z" });
    assert.equal(result.status, "declined", JSON.stringify(result).slice(0, 400));
    assert.equal(result.decline.path, `specs/feature-abc/evidence/human-decline-${head.slice(0, 12)}-${sha256Of(answer).slice(0, 8)}.md`);
    const stored = readFileSync(join(f.root, result.decline.path));
    const expected = ["<!-- close-decline:begin -->", "## Human decline of this feature package", "", `- Candidate: \`${head}\``, "- Declined at: 2026-11-20T09:00:00.000Z", `- Answer (literal): ${JSON.stringify(answer)}`,
      "- Open checks:", "  - real device check", "  - any manual or real-device check of the product, which this close does not run",
      "- Record type: an attribution record of the human's answer in the chat. It is not an acceptance and not a signature; the feature returns to a correction round (correction dispatch, Critic delta round, then the close again) without reopening the design.",
      "<!-- close-decline:end -->", ""].join("\n");
    assert.equal(stored.toString("utf8"), expected, "the stored text"); assert.equal(result.decline.sha256, sha256Of(stored), "the digest of the stored bytes");
    assert.deepEqual({ featureId: result.featureId, retired: result.retired, stages: result.stages, candidate: result.decline.candidate }, { featureId: "feature-abc", retired: null, stages: ["decline-record"], candidate: head });
    assert.equal(result.message, "The acceptance was declined: the human's words are recorded (not as an acceptance), the bound Result is retired and the feature returns to a correction round without reopening the design. Nothing was closed, signed or pushed, and this call ran no Verify; any uncommitted outputs of an earlier call's Verify were discarded, and the next close verifies the new candidate again. Follow `next` in order.");
    assert.equal(readAcceptanceRecord(f.root, "feature-abc"), null); assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false);
    assert.deepEqual(f.calls, [], "no State transition and no Verify"); assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C33-ACC-S3 (ADR-0106 stage 1, slice S3; AC-108 is the closest existing accepted criterion): in signature mode the close asks for the PO's signature and records the signed acceptance ----
// Signature mode is the reader's fail-closed answer for everything it cannot prove (no committed file, an invalid value, an uncommitted file); only a committed, valid `chat` takes the chat path.
// Every case asserts stored state (the request file, the record, the evidence files, the tree) or the exact printed repair, never only that some text changed.
const PO_SCRIPT = fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url));
// C34-F1: the PO's signing step as the shared copy-safe block the close hands over (poCommand), never one raw line.
const poSignBlockOf = (f, requestPath, label) => renderPoTerminalCommand({ label, executable: process.execPath, argv: [PO_SCRIPT, "sign-intent", "--repo-root", f.root, "--request", requestPath] }).text;
const SIG_REQUEST_EVIDENCE = "specs/feature-abc/evidence/acceptance-signature-request.json";
const SIG_PROOF_EVIDENCE = "specs/feature-abc/evidence/acceptance-signature-proof.json";
const STANDING_CHECK = "any manual or real-device check of the product, which this close does not run";
const treeOf = (f) => f.git("status", "--porcelain", "--untracked-files=all").trim();
// A repository on the signature path: `acceptanceMode` null commits no pipeline.user.yaml (the default), a value commits that value; the project's trust anchor names a fixture key; scratch/ is ignored, as the anchored /scratch/ rule of onboarding (lib/project-onboarding-v3.mjs) makes it in an onboarded project (the Verify producer lists untracked files, so a project without that rule sees the request file as a dirty path, the same exposure as the SBOM override request).
function signatureFixture({ anchor = true, mode = null, ...rest } = {}) {
  const f = oneShotFixture({ acceptance: false, acceptanceMode: mode, ...rest });
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  f.pem = publicKey.export({ type: "spki", format: "pem" }); f.privateKey = privateKey;
  writeFileSync(join(f.root, ".gitignore"), "/scratch/\n"); const paths = [".gitignore"];
  if (anchor) {
    mkdirSync(join(f.root, "project"), { recursive: true });
    writeFileSync(join(f.root, "project/critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: "po-key", publicKeySha256: createHash("sha256").update(f.pem).digest("hex") }] }));
    paths.push("project/critical-human-proof.json");
  }
  f.git("add", "--", ...paths); f.git("commit", "-q", "-m", "signature mode fixture");
  return f;
}
const requestPathOf = (stop) => /(scratch\/acceptance-request-[a-f0-9]{16}\.json)/u.exec(stop.repair)?.[1];
// What the signing command writes: the proof mirrored next to the request, signed over the intent digest (the SBOM override cases sign the same way).
function signAcceptance(f, requestPath, { key = f.privateKey, reference = "po-key", pem = f.pem, message = null } = {}) {
  const request = JSON.parse(readFileSync(join(f.root, requestPath), "utf8"));
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: reference, publicKey: pem, signatureBase64: nodeSign(null, Buffer.from(message ?? request.approvalIntent.sha256, "utf8"), key).toString("base64") };
  const proofPath = requestPath.replace("request", "proof"); writeFileSync(join(f.root, proofPath), JSON.stringify(proof));
  return { request, proof, proofPath };
}
function signedClose(f, extra = {}) {
  const asked = oneShotClose({ ...f.input, ...extra }, { runCommand: f.runner });
  const requestPath = requestPathOf(asked.stop);
  const signed = signAcceptance(f, requestPath);
  const passed = oneShotClose({ ...f.input, ...extra, acceptanceProof: signed.proofPath }, { runCommand: f.runner });
  return { asked, passed, requestPath, ...signed };
}
const nothingRecorded = (f) => { assert.equal(readAcceptanceRecord(f.root, "feature-abc"), null, "no acceptance is recorded"); for (const path of [ACCEPTANCE_FILE, SIG_REQUEST_EVIDENCE, SIG_PROOF_EVIDENCE]) assert.equal(existsSync(join(f.root, path)), false, `${path} does not exist`); };
const fileHash = (f, path) => sha256Of(readFileSync(join(f.root, path)));
// The stand-in State writer closes the feature when the close runs to its end; a late stage that failed leaves State active. `onlyOwn` also removes the outputs of the later stages, so every dirty path is an own output and the leftover rollback applies.
function rewindClose(f, { onlyOwn = false } = {}) {
  f.git("checkout", "--", STATE_PATH); f.setPhase("none");
  if (onlyOwn) for (const name of ["gate-changes.json", "tracked-close.json"]) rmSync(join(f.root, "specs/feature-abc/evidence", name), { force: true });
}

test("C33-ACC-S3: signature mode, first call: the close stops after the Verify with the signature request under scratch/, one ready sign-intent command and the rerun with --acceptance-proof, and records nothing", () => {
  const f = signatureFixture();
  try {
    const read = readHumanApprovalMode(f.root, { legacyKind: "push" }); assert.deepEqual({ mode: read.mode, source: read.source }, { mode: "signature", source: "default" });
    const head = headOf(f); const tree = f.git("rev-parse", "HEAD^{tree}").trim();
    const asked = oneShotClose(f.input, { runCommand: f.runner });
    assert.deepEqual({ status: asked.status, stage: asked.stage, code: asked.stop.code }, { status: "stopped", stage: "acceptance", code: "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED" }, JSON.stringify(asked).slice(0, 500));
    const requestPath = requestPathOf(asked.stop); assert.ok(requestPath, asked.stop.repair);
    const request = JSON.parse(readFileSync(join(f.root, requestPath), "utf8"));
    assert.equal(request.schema, "pipeline.feature-acceptance-request.v1"); assert.equal(request.featureId, "feature-abc");
    assert.deepEqual(request.candidate, { commit: head, tree }, "the request binds HEAD commit and tree");
    assert.deepEqual(request.openChecks, [STANDING_CHECK]); assert.equal(request.startedNote, null); assert.equal(request.criticCourseKey, null, "the close holds no registration commit and no accepted reference, so the Critic course key is not bound");
    assert.equal(requestPath, `scratch/acceptance-request-${request.intentSha256.slice(0, 16)}.json`);
    assert.notEqual(describeFeatureAcceptanceRequest(request, request.intentSha256), null, "the signing script can describe exactly this request");
    const proofPath = requestPath.replace("request", "proof");
    assert.equal(asked.poCommand, poSignBlockOf(f, requestPath, "PO signs the feature acceptance"), "C34-F1: the one signing step, as the shared copy-safe block");
    assert.ok(asked.poCommand.split("\n").every((line) => line.length <= 72), `C34-F1: no line of the block is wider than the shared bound, so a terminal cannot wrap it: ${asked.poCommand}`);
    assert.equal(asked.awaitSignature?.proofPath, proofPath, "C35: feature acceptance stop attaches awaitSignature for automatic proof-wait readback");
    assert.equal(asked.awaitSignature?.reportBackRequired, false);
    assert.equal(asked.awaitSignature?.waitAction?.argv?.includes("--subject"), false, "C35: subjectSha256 is null so observeProofFile accepts pipeline.feature-acceptance-request.v1");
    assert.doesNotMatch(asked.stop.repair, /sign-intent --repo-root/u, "C34-F1: the repair no longer carries the raw one-line command");
    assert.equal(asked.acceptanceRequest, requestPath);
    assert.ok(asked.stop.repair.includes(`${chatRerun(f)} --acceptance-proof ${proofPath}`), "the rerun names the proof the signing command writes");
    assert.ok(asked.stop.reason.includes(`candidate ${head}`) && asked.stop.reason.includes(STANDING_CHECK), asked.stop.reason);
    assert.deepEqual(f.calls, BEFORE_THE_QUESTION, "the candidate Verify ran before the signature was asked for");
    nothingRecorded(f); assert.equal(treeOf(f), `?? ${VERIFY_PATH}`, "only the Verify output is left; the request is under the ignored scratch/");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: signature mode: a --human-acceptance answer records nothing, whatever it says, and ends in the same signature stop", () => {
  const f = signatureFixture();
  try {
    for (const answer of ["yes, I accept", "no, it crashes"]) {
      const stopped = oneShotClose({ ...f.input, humanAcceptance: answer }, { runCommand: f.runner });
      assert.deepEqual({ status: stopped.status, stage: stopped.stage, code: stopped.stop.code }, { status: "stopped", stage: "acceptance", code: "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED" }, `${answer}: ${JSON.stringify(stopped).slice(0, 300)}`);
      assert.match(stopped.stop.reason, /--human-acceptance/u); assert.ok(requestPathOf(stopped.stop), "the request to sign is printed anyway");
      nothingRecorded(f);
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: signature mode: a valid proof of a trusted key closes and stores the record with basis signature plus the request and the proof next to it; the rerun without the proof finds the acceptance again", () => {
  const f = signatureFixture();
  try {
    const head = headOf(f);
    const { asked, passed, request, proof, proofPath } = signedClose(f);
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 500));
    const intent16 = request.intentSha256.slice(0, 16);
    const record = readAcceptanceRecord(f.root, "feature-abc");
    assert.deepEqual({ candidate: record.candidate, answer: record.answer, basis: record.basis, key: record.signature.keyReference, intent: record.signature.intent, openChecks: record.openChecks }, { candidate: head, answer: `accepted by signature (intent ${intent16})`, basis: "signature", key: "po-key", intent: intent16, openChecks: [STANDING_CHECK] });
    assert.match(record.signature.proof, /^[a-f0-9]{16}$/u);
    assert.match(readFileSync(join(f.root, ACCEPTANCE_FILE), "utf8"), /^- Record type: a signed acceptance by the PO's key; /mu);
    assert.deepEqual(JSON.parse(readFileSync(join(f.root, SIG_REQUEST_EVIDENCE), "utf8")), request, "the tracked copy of the request"); assert.deepEqual(JSON.parse(readFileSync(join(f.root, SIG_PROOF_EVIDENCE), "utf8")), proof, "the tracked copy of the proof");
    for (const path of [ACCEPTANCE_FILE, SIG_REQUEST_EVIDENCE, SIG_PROOF_EVIDENCE]) assert.ok(passed.commit.paths.includes(path), `${path} travels in the one close commit`);
    assert.equal(existsSync(join(f.root, proofPath)), true, "the scratch proof is left alone");
    assert.deepEqual(forbidden(f.calls), []);
    // The rerun without the proof (a late stage failed, or the call is simply repeated): the evidence files are read where the record is read, before the leftovers are discarded, and written again with the record.
    const stored = () => ({ record: fileHash(f, ACCEPTANCE_FILE), request: fileHash(f, SIG_REQUEST_EVIDENCE), proof: fileHash(f, SIG_PROOF_EVIDENCE) });
    const before = stored();
    // (1) a late stage failed: State is active again, the close's later outputs are still in the tree, so nothing is discarded and the record and its files are found where they are.
    rewindClose(f);
    const again = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(again.status, "commit-required", JSON.stringify(again).slice(0, 500)); assert.deepEqual(stored(), before, "the stored record and both evidence files are byte-identical after the rerun");
    assert.ok(!again.stages.includes("discard-own-leftovers") && again.stages.includes("acceptance-record"), JSON.stringify(again.stages));
    // (2) only the close's own outputs are left: the rollback deletes the uncommitted record and both evidence files BEFORE the reuse is decided, so they were read first and are written again byte for byte.
    rewindClose(f, { onlyOwn: true });
    const third = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(third.status, "commit-required", JSON.stringify(third).slice(0, 500)); assert.deepEqual(stored(), before, "byte-identical after the rollback and the rewrite");
    assert.ok(third.stages.includes("discard-own-leftovers") && third.stages.includes("acceptance-record"), JSON.stringify(third.stages));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C68A: an untracked leftover of the close's own baseline-security scan no longer blocks the rerun (discard-own-leftovers)", () => {
  const f = signatureFixture();
  try {
    const { passed } = signedClose(f);
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 300));
    rewindClose(f, { onlyOwn: true });
    for (const name of ["security-latest.json", "security-latest.v2.json", "security-latest.v2.verdict.json", "security-latest.diagnostics.json"]) {
      mkdirSync(join(f.root, "evidence"), { recursive: true }); writeFileSync(join(f.root, "evidence", name), "{}\n");
    }
    const rerun = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(rerun.status, "commit-required", JSON.stringify(rerun).slice(0, 500));
    assert.ok(rerun.stages.includes("discard-own-leftovers"), JSON.stringify(rerun.stages));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: signature mode: a proof for another candidate, other open checks or another note is ACCEPTANCE-PROOF-STALE with a fresh request; the fresh request can then be signed (second action after a refusal)", () => {
  const f = signatureFixture();
  try {
    const asked = oneShotClose(f.input, { runCommand: f.runner }); const oldPath = requestPathOf(asked.stop); const old = signAcceptance(f, oldPath);
    const otherChecks = oneShotClose({ ...f.input, openChecks: ["real device check"], acceptanceProof: old.proofPath }, { runCommand: f.runner });
    assert.equal(otherChecks.stop.code, "ACCEPTANCE-PROOF-STALE"); assert.notEqual(requestPathOf(otherChecks.stop), oldPath, "the fresh request is another file"); nothingRecorded(f);
    assert.ok(otherChecks.stop.repair.includes("--open-check \"real device check\"") && otherChecks.stop.repair.includes(`--acceptance-proof ${requestPathOf(otherChecks.stop).replace("request", "proof")}`));
    writeFileSync(join(f.root, "note.txt"), "a later commit\n"); f.git("add", "--", "note.txt"); f.git("commit", "-q", "-m", "later");
    const moved = oneShotClose({ ...f.input, acceptanceProof: old.proofPath }, { runCommand: f.runner });
    assert.equal(moved.stop.code, "ACCEPTANCE-PROOF-STALE"); const freshPath = requestPathOf(moved.stop); assert.notEqual(freshPath, oldPath);
    assert.equal(JSON.parse(readFileSync(join(f.root, freshPath), "utf8")).candidate.commit, headOf(f), "the fresh request names the moved HEAD"); nothingRecorded(f);
    const fresh = signAcceptance(f, freshPath);
    const passed = oneShotClose({ ...f.input, acceptanceProof: fresh.proofPath }, { runCommand: f.runner });
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 400)); assert.equal(readAcceptanceRecord(f.root, "feature-abc").candidate, headOf(f));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: signature mode: an untrusted key, a wrong signature and an unreadable proof are refused with their own code and a runnable repair; nothing is recorded", () => {
  const f = signatureFixture();
  try {
    const asked = oneShotClose(f.input, { runCommand: f.runner }); const requestPath = requestPathOf(asked.stop); const proofPath = requestPath.replace("request", "proof");
    const run = () => oneShotClose({ ...f.input, acceptanceProof: proofPath }, { runCommand: f.runner });
    const stranger = generateKeyPairSync("ed25519");
    signAcceptance(f, requestPath, { key: stranger.privateKey, reference: "other-key", pem: stranger.publicKey.export({ type: "spki", format: "pem" }) });
    const untrusted = run(); assert.equal(untrusted.stop.code, "ACCEPTANCE-PROOF-KEY-UNTRUSTED"); assert.match(untrusted.stop.repair, /project\/critical-human-proof\.json/u);
    signAcceptance(f, requestPath, { message: "something else" });
    const invalid = run(); assert.equal(invalid.stop.code, "ACCEPTANCE-PROOF-INVALID");
    writeFileSync(join(f.root, proofPath), "{ not json");
    const unreadable = run(); assert.equal(unreadable.stop.code, "ACCEPTANCE-PROOF-UNREADABLE");
    rmSync(join(f.root, proofPath)); assert.equal(run().stop.code, "ACCEPTANCE-PROOF-UNREADABLE", "a missing file is unreadable too");
    for (const stopped of [untrusted, invalid, unreadable]) { assert.equal(stopped.poCommand, poSignBlockOf(f, requestPath, "PO signs the feature acceptance"), "each refusal hands the signing block again"); assert.ok(stopped.stop.repair.includes(`--acceptance-proof ${proofPath}`)); }
    nothingRecorded(f);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACCEPT-HEAL2 (updated by ADR-0117): an untrusted signing key names both heals: the key directory command and rotate-trust-anchor; the code and stop are unchanged", () => {
  const f = signatureFixture();
  try {
    const asked = oneShotClose(f.input, { runCommand: f.runner }); const requestPath = requestPathOf(asked.stop);
    const stranger = generateKeyPairSync("ed25519");
    const signed = signAcceptance(f, requestPath, { key: stranger.privateKey, reference: "other-key", pem: stranger.publicKey.export({ type: "spki", format: "pem" }) });
    const refused = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, { runCommand: f.runner });
    assert.equal(refused.status, "stopped"); assert.equal(refused.stop.code, "ACCEPTANCE-PROOF-KEY-UNTRUSTED");
    assert.match(refused.stop.repair, /project\/critical-human-proof\.json/u);
    assert.match(refused.stop.repair, /po-human-approval\.mjs set-po-key-directory --directory <directory that holds the anchored key>/u);
    assert.match(refused.stop.repair, /\[--replace <current value>\]/u);
    assert.match(refused.stop.repair, /po-human-approval\.mjs rotate-trust-anchor/u);
    assert.match(refused.stop.repair, /--lost-current-key --confirm-recovery/u);
    nothingRecorded(f);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C52-K39: detectUncoveredDispatchChecks emits non-blocking dispatch-checks-not-in-verify notice only when tracked *.check.test.mjs are omitted from verify", async () => {
  const { detectUncoveredDispatchChecks } = await import("./finish-feature-support.mjs");
  const root = mkdtempSync(join(tmpdir(), "ff-dispatch-checks-"));
  try {
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project/pipeline.json"), JSON.stringify({ project: "demo", handover: "docs/state.md", verify: "npm run verify:ci" }));
    const uncovered = detectUncoveredDispatchChecks(root, {
      runGit: () => ({ status: 0, stdout: "src/app.mjs\ntests/item1.check.test.mjs\n" }),
    });
    assert.equal(uncovered?.code, "dispatch-checks-not-in-verify");
    assert.deepEqual(uncovered?.checks, ["tests/item1.check.test.mjs"]);
    assert.match(uncovered.notice, /tests\/item1\.check\.test\.mjs/u);

    // When verify references check.test.mjs or the check file, returns null:
    writeFileSync(join(root, "project/pipeline.json"), JSON.stringify({ project: "demo", handover: "docs/state.md", verify: "node --test tests/item1.check.test.mjs" }));
    assert.equal(detectUncoveredDispatchChecks(root, {
      runGit: () => ({ status: 0, stdout: "src/app.mjs\ntests/item1.check.test.mjs\n" }),
    }), null);

    // When no *.check.test.mjs files exist, returns null:
    assert.equal(detectUncoveredDispatchChecks(root, {
      runGit: () => ({ status: 0, stdout: "src/app.mjs\ntests/unit.test.mjs\n" }),
    }), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C33-ACCEPT-HEAL2 (AC-108 closest): ONESHOT-HEAD-UNREADABLE names the read-only diagnosis, in the signature stop and in the candidate read; code and stop unchanged", () => {
  const f = signatureFixture();
  try {
    for (const spec of [["HEAD^{tree}"], ["HEAD"]]) {
      const runner = (executable, argv) => (executable === "git" && argv[0] === "rev-parse" && argv.length === 2 && argv[1] === spec[0] ? { status: 128, stdout: "", stderr: "fatal" } : f.runner(executable, argv));
      const refused = oneShotClose(f.input, { runCommand: runner });
      assert.equal(refused.status, "stopped", spec[0]); assert.equal(refused.stop.code, "ONESHOT-HEAD-UNREADABLE", spec[0]);
      assert.ok(refused.stop.repair.includes("git rev-parse --verify HEAD^{tree}") && refused.stop.repair.includes("git fsck --no-dangling"), refused.stop.repair);
      assert.match(refused.stop.repair, /then rerun the identical command/u);
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: signature mode without a trust anchor in the project: the signed proof cannot pass (ACCEPTANCE-NO-TRUST-ANCHOR) and the repair names the one-time key setup", () => {
  const f = signatureFixture({ anchor: false });
  try {
    const asked = oneShotClose(f.input, { runCommand: f.runner }); assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
    const signed = signAcceptance(f, requestPathOf(asked.stop));
    const refused = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, { runCommand: f.runner });
    assert.equal(refused.stop.code, "ACCEPTANCE-NO-TRUST-ANCHOR"); assert.match(refused.stop.repair, /po-human-approval\.mjs setup --repo-root /u); assert.ok(refused.stop.repair.includes(`--acceptance-proof ${signed.proofPath}`));
    nothingRecorded(f);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: signature mode: an attribution record for this very candidate does not count; the close asks again, and the signed record then replaces it", () => {
  const f = signatureFixture();
  try {
    const head = headOf(f);
    writeFileSync(join(f.root, ACCEPTANCE_FILE), applyAcceptanceSection(null, renderAcceptanceSection({ candidate: head, answer: "yes, I accept", openChecks: [STANDING_CHECK] })));
    assert.equal(readAcceptanceRecord(f.root, "feature-abc").candidate, head, "the chat record names this candidate");
    const asked = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 300)); assert.deepEqual(f.calls, BEFORE_THE_QUESTION);
    assert.equal(existsSync(join(f.root, SIG_REQUEST_EVIDENCE)), false);
    const signed = signAcceptance(f, requestPathOf(asked.stop));
    const passed = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, { runCommand: f.runner });
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 300)); assert.equal(readAcceptanceRecord(f.root, "feature-abc").basis, "signature");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: signature mode: a signed record whose evidence file is missing or altered, or whose text was edited, does not count; the close asks again and the rollback leaves no record behind", () => {
  const tamper = {
    "the request evidence file is missing": (f) => rmSync(join(f.root, SIG_REQUEST_EVIDENCE)),
    "the proof evidence file is missing": (f) => rmSync(join(f.root, SIG_PROOF_EVIDENCE)),
    "the proof evidence file is altered": (f) => { const proof = JSON.parse(readFileSync(join(f.root, SIG_PROOF_EVIDENCE), "utf8")); proof.signatureBase64 = Buffer.from("not the signature").toString("base64"); writeFileSync(join(f.root, SIG_PROOF_EVIDENCE), `${JSON.stringify(proof, null, 2)}\n`); },
    "the request evidence file names other open checks": (f) => { const request = JSON.parse(readFileSync(join(f.root, SIG_REQUEST_EVIDENCE), "utf8")); request.openChecks = ["a different check"]; writeFileSync(join(f.root, SIG_REQUEST_EVIDENCE), `${JSON.stringify(request, null, 2)}\n`); },
    "the record text names another intent": (f) => { const text = readFileSync(join(f.root, ACCEPTANCE_FILE), "utf8"); writeFileSync(join(f.root, ACCEPTANCE_FILE), text.replace(/intent [0-9a-f]{16}, proof/u, "intent 0000000000000000, proof")); },
  };
  for (const [name, change] of Object.entries(tamper)) {
    const f = signatureFixture();
    try {
      const done = signedClose(f); assert.equal(done.passed.status, "commit-required", `${name}: ${JSON.stringify(done.passed).slice(0, 300)}`);
      rewindClose(f, { onlyOwn: true }); change(f);
      const callsBefore = f.calls.length;
      const asked = oneShotClose(f.input, { runCommand: f.runner });
      assert.equal(asked.stop?.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", `${name}: ${JSON.stringify(asked).slice(0, 300)}`);
      assert.ok(f.calls.length > callsBefore, "the Verify ran again before the question");
      nothingRecorded(f); assert.equal(treeOf(f), `?? ${VERIFY_PATH}`, `${name}: the discard removed every own output`);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

test("C33-ACC-S3: signature mode: --human-decline is unchanged (record bytes, result, no Verify) and discards the signed evidence a rerun would otherwise find", () => {
  const f = signatureFixture();
  try {
    const head = headOf(f); const answer = "no, the start button does nothing";
    const result = oneShotClose({ ...f.input, humanDecline: answer, openChecks: ["real device check"] }, { runCommand: f.runner, nowFn: () => "2026-11-20T09:00:00.000Z" });
    assert.equal(result.status, "declined", JSON.stringify(result).slice(0, 400));
    const expected = ["<!-- close-decline:begin -->", "## Human decline of this feature package", "", `- Candidate: \`${head}\``, "- Declined at: 2026-11-20T09:00:00.000Z", `- Answer (literal): ${JSON.stringify(answer)}`,
      "- Open checks:", "  - real device check", `  - ${STANDING_CHECK}`,
      "- Record type: an attribution record of the human's answer in the chat. It is not an acceptance and not a signature; the feature returns to a correction round (correction dispatch, Critic delta round, then the close again) without reopening the design.",
      "<!-- close-decline:end -->", ""].join("\n");
    assert.equal(readFileSync(join(f.root, result.decline.path), "utf8"), expected, "the same bytes as in chat mode"); assert.deepEqual(f.calls, [], "no Verify");
    nothingRecorded(f);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = signatureFixture();
  try {
    assert.equal(signedClose(g).passed.status, "commit-required"); rewindClose(g);
    const declined = oneShotClose({ ...g.input, humanDecline: "no, it crashes" }, { runCommand: g.runner });
    assert.equal(declined.status, "declined", JSON.stringify(declined).slice(0, 300)); assert.ok(declined.stages.includes("discard-own-leftovers"));
    nothingRecorded(g);
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: the mode decides: a missing, invalid or uncommitted value takes the signature path, a committed chat value (either key) and only that takes the chat path; the reader is injectable", () => {
  const signatureStop = (f, extra = {}, deps = {}) => { const stopped = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept", ...extra }, { runCommand: f.runner, ...deps }); assert.equal(stopped.stop?.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(stopped).slice(0, 300)); nothingRecorded(f); };
  const invalid = signatureFixture({ mode: "banana" });
  try { assert.equal(readHumanApprovalMode(invalid.root, { legacyKind: "push" }).source, "invalid"); signatureStop(invalid); } finally { rmSync(invalid.root, { recursive: true, force: true }); }
  const uncommitted = signatureFixture();
  try { writeFileSync(join(uncommitted.root, "pipeline.user.yaml"), "gates:\n  human_approval: chat\n"); assert.equal(readHumanApprovalMode(uncommitted.root, { legacyKind: "push" }).source, "uncommitted"); signatureStop(uncommitted); } finally { rmSync(uncommitted.root, { recursive: true, force: true }); }
  const legacy = signatureFixture();
  try {
    writeFileSync(join(legacy.root, "pipeline.user.yaml"), "gates:\n  push_approval: chat\n"); legacy.git("add", "--", "pipeline.user.yaml"); legacy.git("commit", "-q", "-m", "legacy chat");
    const chat = oneShotClose({ ...legacy.input, humanAcceptance: "yes, I accept" }, { runCommand: legacy.runner });
    assert.equal(chat.status, "commit-required", JSON.stringify(chat).slice(0, 300)); assert.equal(readAcceptanceRecord(legacy.root, "feature-abc").basis, "attribution"); assert.equal(existsSync(join(legacy.root, SIG_REQUEST_EVIDENCE)), false);
  } finally { rmSync(legacy.root, { recursive: true, force: true }); }
  const injected = signatureFixture();
  try {
    signatureStop(injected, {}, { readApprovalMode: () => { throw new Error("unreadable"); } });
    signatureStop(injected, {}, { readApprovalMode: () => ({ mode: "anything else" }) });
    signatureStop(injected, {}, { readApprovalMode: () => null });
    const chat = oneShotClose({ ...injected.input, humanAcceptance: "yes, I accept" }, { runCommand: injected.runner, readApprovalMode: () => ({ mode: "chat" }) });
    assert.equal(chat.status, "commit-required", JSON.stringify(chat).slice(0, 300)); assert.equal(readAcceptanceRecord(injected.root, "feature-abc").basis, "attribution");
  } finally { rmSync(injected.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: chat mode ignores the new flags: no request, no evidence file, the attribution record as today", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    onTheChatPath(f);
    const result = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept", acceptanceProof: "scratch/acceptance-proof-0123456789abcdef.json", startedNote: "opened it in a browser" }, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 300));
    assert.equal(readAcceptanceRecord(f.root, "feature-abc").basis, "attribution"); assert.equal(existsSync(join(f.root, SIG_REQUEST_EVIDENCE)), false); assert.equal(existsSync(join(f.root, "scratch")), false, "no request file");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: signature mode: a resumed close never asks, and a Result bootstrap re-entry does not carry the proof (it names a commit the bootstrap moved)", () => {
  const resumed = signatureFixture({ startPhase: "checkpointed" });
  try {
    const result = oneShotClose({ ...resumed.input, criticPacketId: null, resumeLifecycleId: "lc-1" }, { runCommand: resumed.runner });
    assert.notEqual(result.stop?.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(result).slice(0, 300)); assert.notEqual(result.stop?.code, "ONESHOT-ACCEPTANCE-REQUIRED"); assert.equal(existsSync(join(resumed.root, "scratch")), false, "no request was written");
  } finally { rmSync(resumed.root, { recursive: true, force: true }); }
  const f = signatureFixture({ continuity: true, resultBound: false, bootstrap: "agent" });
  try {
    const before = headOf(f);
    const stopped = oneShotClose({ ...f.input, acceptanceProof: "scratch/acceptance-proof-0123456789abcdef.json" }, { runCommand: f.runner });
    assert.notEqual(headOf(f), before, "the bootstrap commit moved HEAD");
    assert.equal(stopped.stop?.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(stopped).slice(0, 400)); assert.match(stopped.stop.repair, /The proof given with --acceptance-proof was not carried over/u);
    assert.equal(JSON.parse(readFileSync(join(f.root, requestPathOf(stopped.stop)), "utf8")).candidate.commit, headOf(f), "the request names the post-bootstrap HEAD");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: --started-note is bound into the request, repeated in every printed rerun and shown to the signer; a proof for another note is stale; an unsafe note is refused", () => {
  const f = signatureFixture();
  try {
    const note = "opened it in a browser and pressed start; the board showed one card";
    const { asked, passed, request } = signedClose(f, { startedNote: note });
    assert.equal(request.startedNote, note); assert.ok(asked.stop.repair.includes(`--started-note ${JSON.stringify(note)}`), asked.stop.repair);
    assert.ok(describeFeatureAcceptanceRequest(request, request.intentSha256).lines.some((line) => line.includes(note)), "the signer sees the note");
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 300));
    assert.equal(JSON.parse(readFileSync(join(f.root, SIG_REQUEST_EVIDENCE), "utf8")).startedNote, note);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = signatureFixture();
  try {
    const asked = oneShotClose({ ...g.input, startedNote: "one note" }, { runCommand: g.runner }); const signed = signAcceptance(g, requestPathOf(asked.stop));
    const stale = oneShotClose({ ...g.input, startedNote: "another note", acceptanceProof: signed.proofPath }, { runCommand: g.runner });
    assert.equal(stale.stop.code, "ACCEPTANCE-PROOF-STALE"); nothingRecorded(g);
    for (const bad of ["", " ", "a\nb", "x".repeat(501), "I opened /opt/app/ in a browser", "padded "]) assert.throws(() => oneShotClose({ ...g.input, startedNote: bad }, { runCommand: g.runner }), (error) => error.code === "FINISH-STARTED-NOTE", JSON.stringify(bad));
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: the flags: a proof path of another shape is refused, both flags are in the one-shot usage, and the command line accepts them", () => {
  const f = signatureFixture();
  try {
    for (const bad of ["../outside.json", "scratch/acceptance-proof-XYZ.json", "scratch/sbom-override-proof-0123456789abcdef.json", "scratch/acceptance-proof-0123456789abcdef.json.x", ""]) assert.throws(() => oneShotClose({ ...f.input, acceptanceProof: bad }, { runCommand: f.runner }), (error) => error.code === "FINISH-ACCEPTANCE-PROOF", JSON.stringify(bad));
    const run = (...args) => spawnSync(process.execPath, [FINISH_SCRIPT, "--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", ...args], { encoding: "utf8" });
    const refused = run("--acceptance-proof", "../outside.json"); assert.equal(refused.status, 2); assert.match(refused.stderr, /FINISH-ACCEPTANCE-PROOF/u);
    const accepted = run("--root", f.root, "--acceptance-proof", "scratch/acceptance-proof-0123456789abcdef.json", "--started-note", "opened it"); assert.doesNotMatch(accepted.stderr, /FINISH-USAGE/u, "both flags are in the flag table");
    const usage = run("--bogus-flag", "x"); assert.match(usage.stderr, /--acceptance-proof scratch\/acceptance-proof-<16 hex>\.json/u); assert.match(usage.stderr, /--started-note/u);
    const help = spawnSync(process.execPath, [FINISH_SCRIPT, "--help"], { encoding: "utf8" }); assert.match(help.stdout, /--acceptance-proof scratch\/acceptance-proof-<16 hex>\.json/u); assert.match(help.stdout, /--started-note/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C33-ACC-S3: the closed-local status names the basis of the recorded acceptance (signature or attribution)", () => {
  const f = closedLocalFixture({ acceptanceMode: null });
  try {
    const head = headOf(f);
    writeFileSync(join(f.root, ACCEPTANCE_FILE), applyAcceptanceSection(null, renderAcceptanceSection({ candidate: head, answer: "accepted", openChecks: ["device check"] })));
    assert.equal(oneShotClose(f.resumed, { runCommand: f.runner }).closeStatus.productAcceptance.basis, "attribution");
    const intentSha256 = "a".repeat(64);
    writeFileSync(join(f.root, ACCEPTANCE_FILE), applyAcceptanceSection(null, renderAcceptanceSection({ candidate: head, answer: "accepted by signature (intent aaaaaaaaaaaaaaaa)", openChecks: ["device check"], basis: "signature", authority: { keyReference: "po-key", intentSha256, proofSha256: "b".repeat(64) } })));
    assert.equal(oneShotClose(f.resumed, { runCommand: f.runner }).closeStatus.productAcceptance.basis, "signature");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C30I-S7 (AC-110): a close resumed after a move-aside keeps the owner-route resume behaviour ----
// The first pass wrote the audit request and then stopped before the close request existed (a PO-run move-aside removed the catalogue in between).
const firstPassStopped = (f) => writeFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), `${JSON.stringify({ criticVerifyLifecycleId: "d".repeat(64) })}\n`);
const closeRequestOf = (f) => join(f.root, "specs/feature-abc/evidence/close-request.json");

test("C30I-S7: a resume after a move-aside requalifies and writes the close request on the direct route instead of ending in CLOSE-PATH-MISSING", () => {
  const f = oneShotFixture({ continuity: true, movedAside: true, startPhase: "checkpointed" });
  try {
    firstPassStopped(f);
    assert.equal(existsSync(closeRequestOf(f)), false);
    const result = oneShotClose({ ...f.input, resumeLifecycleId: "lc-1" }, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 600));
    assert.ok(result.stages.includes("requalify-candidate"), result.stages.join());
    assert.equal(existsSync(closeRequestOf(f)), true, "the close request the coordinator reads was written");
    assert.equal(JSON.parse(readFileSync(closeRequestOf(f), "utf8")).schema, "pipeline.continuity-close.v0");
    assert.deepEqual(f.ownerRouteCalls, [], "no catalogue, so the State entries run on the direct route (the owner route refuses COR-NO-CATALOGUE)");
    assert.equal(f.calls.includes("close-coordinator plan-start"), false, "the open lifecycle is continued, never restarted");
    assert.equal(result.resumeLifecycleId, "lc-1");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30I-S7: a run without --resume-lifecycle-id finds the one open lifecycle after a move-aside and continues it instead of starting a second close", () => {
  const f = oneShotFixture({ continuity: true, movedAside: true, startPhase: "checkpointed" });
  try {
    firstPassStopped(f);
    const result = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 600));
    assert.equal(result.resumeLifecycleId, "lc-1", "the open lifecycle was adopted");
    assert.equal(f.calls.includes("close-coordinator plan-start"), false, "no second lifecycle was started");
    assert.equal(existsSync(closeRequestOf(f)), true);
    assert.deepEqual(f.ownerRouteCalls, []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30I-S7: a repository that never had an owner route keeps its direct resume exactly as it was (no requalify, no close request written)", () => {
  const f = oneShotFixture({ continuity: true, startPhase: "checkpointed" });
  try {
    firstPassStopped(f);
    const result = oneShotClose({ ...f.input, resumeLifecycleId: "lc-1" }, { runCommand: f.runner });
    assert.equal(result.stages?.includes("requalify-candidate") ?? false, false, JSON.stringify(result).slice(0, 300));
    assert.equal(f.calls.includes("verify-evidence-producer.mjs"), false);
    assert.equal(existsSync(closeRequestOf(f)), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30I-S7: after a move-aside a lifecycle past the prepared phase, or a first pass that did finish, is not requalified", () => {
  for (const options of [{ startPhase: "tracked-close-finalized" }, { startPhase: "checkpointed", finished: true }]) {
    const f = oneShotFixture({ continuity: true, movedAside: true, startPhase: options.startPhase });
    try {
      firstPassStopped(f);
      if (options.finished) writeFileSync(closeRequestOf(f), "{}\n");
      const result = oneShotClose({ ...f.input, resumeLifecycleId: "lc-1" }, { runCommand: f.runner });
      assert.equal(result.stages?.includes("requalify-candidate") ?? false, false, JSON.stringify(options));
      assert.equal(f.calls.includes("verify-evidence-producer.mjs"), false, JSON.stringify(options));
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

// ---- C28 (AC-108, PO decision 2026-11-10 'Ablehnung im Close'): one fixed yes form, and a decline route that returns the feature to a correction round ----
const GERMAN_BUG_REPORT = "Man kann die raeder in level 2 nicht drehen. sonst gut"; // the answer a Codex greenfield human gave to the acceptance question
test("C28: the acceptance question states the one fixed yes form and the stop names both ways on", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.ok(stopped.stop.reason.includes("\"yes, I accept\""), `the question states the fixed form: ${stopped.stop.reason}`);
    assert.match(stopped.stop.repair, /"yes, I accept", "yes", "yes, accepted", "accepted", "I accept"/u); // C29 (C8, PO tile 2026-11-13): the closed list of clear yes forms replaces the one fixed form.
    assert.match(stopped.stop.repair, /--human-acceptance "<the human's literal answer>"/u); assert.match(stopped.stop.repair, /--human-decline "<the human's literal answer>"/u);
    assert.deepEqual(f.calls, BEFORE_THE_QUESTION); assert.equal(f.git("status", "--porcelain", "--untracked-files=all").trim(), `?? ${VERIFY_PATH}`); // C30G-E1 (QG-04, restated in place): the question comes after the Verify.
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C30G-E1 (AC-108, PO decision 2026-11-17): the human acceptance question is asked AFTER the candidate Verify, so the human sees the Verify result before accepting ----
const QUESTION = /Do you accept|counts as the human acceptance/u;
test("C30G-E1: a red or dirty candidate Verify stops the close with ONESHOT-VERIFY-RED and the human is never asked", () => {
  const f = oneShotFixture({ acceptance: false, verifyRed: true });
  try {
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400)); assert.equal(stopped.stop.code, "ONESHOT-VERIFY-RED");
    assert.doesNotMatch(JSON.stringify(stopped), QUESTION, "no question was put to the human");
    assert.ok(f.calls.includes("verify-evidence-producer.mjs"), "the Verify ran first");
    assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const dirty = oneShotFixture({ acceptance: false });
  try {
    writeFileSync(join(dirty.root, "foreign.txt"), "x\n");
    const dirtyVerify = (executable, argv) => (argv[0]?.endsWith("verify-evidence-producer.mjs") ? { status: 1, stdout: JSON.stringify({ status: "dirty", exitCode: 1 }), stderr: "" } : dirty.runner(executable, argv));
    const stopped = oneShotClose(dirty.input, { runCommand: dirtyVerify });
    assert.equal(stopped.stop.code, "ONESHOT-VERIFY-RED"); assert.doesNotMatch(JSON.stringify(stopped), QUESTION);
  } finally { rmSync(dirty.root, { recursive: true, force: true }); }
});

test("C30G-E1: a green Verify then stops with ONESHOT-ACCEPTANCE-REQUIRED, the question says the Verify passed, and the repair says what is written and uncommitted and what the rerun does", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const head = headOf(f);
    const stopped = oneShotClose({ ...f.input, openChecks: ["real device check"] }, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400)); assert.equal(stopped.stage, "acceptance"); assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.deepEqual(f.calls.slice(0, 2), ["verify-evidence-producer.mjs", "register-feature-package.mjs"], "Verify and its registration ran before the question");
    assert.match(stopped.stop.reason, /candidate Verify has passed/u); assert.ok(stopped.stop.reason.includes(head)); assert.match(stopped.stop.reason, /counts as the human acceptance of this feature package/u);
    assert.equal(existsSync(join(f.root, VERIFY_PATH)), true, "the passing Verify evidence is on disk"); assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false, "no acceptance was recorded");
    assert.doesNotMatch(stopped.stop.repair, /nothing was written/u, "the stop is after writes and must not say otherwise");
    assert.match(stopped.stop.repair, /written but not committed[\s\S]*do not commit[\s\S]*Verify again/u);
    assert.match(stopped.stop.repair, /--human-acceptance "<the human's literal answer>"/u); assert.match(stopped.stop.repair, /--human-decline "<the human's literal answer>"/u);
    const german = oneShotFixture({ acceptance: false, language: "de", continuity: true });
    try { assert.match(oneShotClose(german.input, { runCommand: german.runner }).stop.reason, /Verify[\s\S]*bestanden/u); } finally { rmSync(german.root, { recursive: true, force: true }); }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30G-E1: the rerun with the yes form completes to the close commit step; it discards the uncommitted outputs of the asking call and the acceptance names the candidate", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const head = headOf(f);
    assert.equal(oneShotClose(f.input, { runCommand: f.runner }).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    const result = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 500));
    assert.ok(result.stages.includes("discard-own-leftovers"), "the asking call's uncommitted outputs were rolled back, not refused as a dirty tree");
    assert.equal(countOf(f.calls, "verify-evidence-producer.mjs"), 2, "the rerun repeats the Verify");
    assert.equal(readAcceptanceRecord(f.root, "feature-abc").candidate, head); assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30G-E1: a decline after a green Verify retires the Result, commits none of the Verify leftovers and ends in a state the next close is not refused in", () => {
  const f = oneShotFixture({ acceptance: false, continuity: true });
  try {
    assert.equal(oneShotClose(f.input, { runCommand: f.runner }).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.ok(f.calls.includes("verify-evidence-producer.mjs"), "the Verify had run when the human was asked");
    const declined = oneShotClose({ ...f.input, humanDecline: GERMAN_BUG_REPORT }, { runCommand: f.runner });
    assert.equal(declined.status, "declined", JSON.stringify(declined).slice(0, 500));
    assert.equal(JSON.parse(readFileSync(join(f.root, STATE_PATH), "utf8")).continuity.authority.result, null, "the Result is retired");
    assert.ok(!declined.commit.paths.includes(VERIFY_PATH), `the asking call's Verify evidence does not travel in the decline commit: ${declined.commit.paths}`);
    assert.equal(existsSync(join(f.root, VERIFY_PATH)), false, "the old Verify evidence is not left behind for a candidate that no longer exists");
    f.git("add", "--", ...declined.commit.paths); f.git("commit", "-q", "-m", "decline outputs");
    assert.equal(f.git("status", "--porcelain").trim(), "", "after the decline commit the tree is clean");
    const next = oneShotClose({ ...f.input, humanAcceptance: null }, { runCommand: f.runner });
    assert.equal(next.stop?.code, "ONESHOT-RESULT-NOT-BOUND", `the next close goes to the Result bootstrap, not into a dirty-tree refusal: ${JSON.stringify(next).slice(0, 300)}`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30G-E1: a decline after a green Verify with a foreign dirty path in the tree still commits none of the Verify leftovers and leaves the foreign path alone", () => {
  const f = oneShotFixture({ acceptance: false, continuity: true });
  try {
    assert.equal(oneShotClose(f.input, { runCommand: f.runner }).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    writeFileSync(join(f.root, "foreign.txt"), "x\n"); // the rollback of the asking call's outputs needs a tree of only those outputs, so it would be skipped here
    const declined = oneShotClose({ ...f.input, humanDecline: GERMAN_BUG_REPORT }, { runCommand: f.runner });
    assert.equal(declined.status, "declined", JSON.stringify(declined).slice(0, 500));
    assert.ok(!declined.commit.paths.includes(VERIFY_PATH), `the Verify evidence of a candidate that no longer stands is not committed: ${declined.commit.paths}`);
    assert.equal(existsSync(join(f.root, VERIFY_PATH)), false); assert.equal(existsSync(join(f.root, "foreign.txt")), true, "a foreign path is never touched");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C30G-E1: an acceptance recorded for the same candidate is not asked again after the Verify, and the recorded answer survives the leftover rollback", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    assert.equal(oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, { runCommand: f.runner }).status, "commit-required");
    f.git("checkout", "--", STATE_PATH);
    const before = countOf(f.calls, "verify-evidence-producer.mjs");
    const again = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(again.status, "commit-required", JSON.stringify(again).slice(0, 400)); assert.doesNotMatch(JSON.stringify(again), QUESTION);
    assert.equal(countOf(f.calls, "verify-evidence-producer.mjs"), before + 1, "the Verify ran before the (skipped) question");
    assert.ok(readFileSync(join(f.root, ACCEPTANCE_FILE), "utf8").includes("yes, I accept"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C66 WP-9 (S7 A to C; PO decision 1 of 2026-11-25): a close that already holds a passing candidate Verify of the SAME commit, tree and Critic packet, whose private Critic/Verify receipt still matches, keeps it
// and says so in one line; any drift runs the Verify again and names the reason. The fixture's stand-in producer leaves a one-line receipt, so the reader below stands in for the real binding check
// (identity, Critic packet, evidence digest), which critic-verify-lifecycle.test.mjs owns; a close without this injection reads the real one, which refuses the stand-in receipt (the cases above keep their counts).
const receiptReader = (f, seen = []) => (input) => { seen.push(input); return { receipt: { critic: { packetId: f.packetId } } }; };
const verifyRuns = (f) => countOf(f.calls, "verify-evidence-producer.mjs");

test("C66 WP-9: the first stop, the started-note rerun and the proof rerun of one candidate run the candidate Verify once, and each later call says it reused it", () => {
  const f = signatureFixture();
  try {
    const seen = []; const deps = { runCommand: f.runner, readCriticVerifyLifecycleFn: receiptReader(f, seen) };
    const asked = oneShotClose(f.input, deps);
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 300)); assert.equal(verifyRuns(f), 1);
    assert.deepEqual({ reused: asked.verify.reused, reason: asked.verify.reason }, { reused: false, reason: "no-earlier-verify-evidence" });
    const bytes = readFileSync(join(f.root, VERIFY_PATH), "utf8");
    const noted = oneShotClose({ ...f.input, startedNote: "opened it in a browser" }, deps);
    assert.equal(noted.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(noted).slice(0, 300));
    assert.equal(verifyRuns(f), 1, "the note rerun rewrites the request and stops; it does not verify again");
    assert.equal(noted.verify.reused, true); assert.match(noted.stop.repair, /The candidate Verify of the earlier call was reused/u);
    assert.notEqual(requestPathOf(noted.stop), requestPathOf(asked.stop), "the note changes the request, so a new request is printed");
    assert.equal(readFileSync(join(f.root, VERIFY_PATH), "utf8"), bytes, "the kept evidence is byte-identical");
    const signed = signAcceptance(f, requestPathOf(noted.stop));
    const passed = oneShotClose({ ...f.input, startedNote: "opened it in a browser", acceptanceProof: signed.proofPath }, deps);
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 400));
    assert.equal(verifyRuns(f), 1, "the call that carries the signed proof keeps the Verify of the same candidate");
    assert.ok(passed.stages.includes("verify-candidate-reused") && !passed.stages.includes("verify-candidate"), JSON.stringify(passed.stages));
    assert.equal(seen.length, 2, "each reuse asked the private receipt reader");
    assert.deepEqual({ commit: seen[0].candidate.commit, evidencePath: seen[0].evidencePath }, { commit: headOf(f), evidencePath: VERIFY_PATH });
    assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C66 WP-9: chat mode keeps the asking call's Verify for the rerun with the answer, and a rerun after another commit verifies again and names why", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const seen = []; const deps = { runCommand: f.runner, readCriticVerifyLifecycleFn: receiptReader(f, seen) };
    assert.equal(oneShotClose(f.input, deps).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    const result = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, deps);
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400)); assert.equal(verifyRuns(f), 1);
    assert.ok(result.stages.includes("discard-own-leftovers") && result.stages.includes("verify-candidate-reused"), JSON.stringify(result.stages));
    // a new commit between the calls is another candidate: the earlier evidence is not reused
    const g = oneShotFixture({ acceptance: false });
    try {
      const deps2 = { runCommand: g.runner, readCriticVerifyLifecycleFn: receiptReader(g) };
      assert.equal(oneShotClose(g.input, deps2).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
      writeFileSync(join(g.root, "other.txt"), "x\n"); g.git("add", "--", "other.txt"); g.git("commit", "-q", "-m", "another commit", "--", "other.txt");
      const again = oneShotClose(g.input, deps2);
      assert.equal(again.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(again).slice(0, 300)); assert.equal(verifyRuns(g), 2, "the new candidate is verified");
      assert.deepEqual({ reused: again.verify.reused, reason: again.verify.reason }, { reused: false, reason: "candidate-changed" });
      assert.match(again.stop.repair, /The candidate Verify ran again: candidate-changed/u);
    } finally { rmSync(g.root, { recursive: true, force: true }); }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C66 WP-9: evidence the private receipt does not vouch for, a failed earlier Verify and a tree with a foreign path are never kept", () => {
  const stopped = (f, deps) => { const asked = oneShotClose(f.input, deps); assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED"); return asked; };
  // the receipt reader refuses (a missing, unreadable or changed private receipt): the Verify runs as before and the reason is named
  const f = oneShotFixture({ acceptance: false });
  try {
    const deps = { runCommand: f.runner, readCriticVerifyLifecycleFn: () => { const error = new Error("Verify evidence differs from the private lifecycle binding."); error.code = "CVL-VERIFY-DRIFT"; throw error; } };
    stopped(f, deps);
    const again = oneShotClose(f.input, deps);
    assert.equal(verifyRuns(f), 2); assert.equal(again.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.deepEqual({ reused: again.verify.reused, reason: again.verify.reason }, { reused: false, reason: "private-receipt-mismatch" });
    assert.match(again.stop.repair, /private-receipt-mismatch[\s\S]*CVL-VERIFY-DRIFT/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  // an earlier Verify that did not pass is not a pass, whatever the receipt reader says
  const g = oneShotFixture({ acceptance: false });
  try {
    const deps = { runCommand: g.runner, readCriticVerifyLifecycleFn: receiptReader(g) };
    stopped(g, deps);
    const evidence = JSON.parse(readFileSync(join(g.root, VERIFY_PATH), "utf8")); writeFileSync(join(g.root, VERIFY_PATH), `${JSON.stringify({ ...evidence, exitCode: 1 })}\n`);
    const again = oneShotClose(g.input, deps);
    assert.equal(verifyRuns(g), 2); assert.equal(again.verify.reason, "earlier-verify-not-passing");
  } finally { rmSync(g.root, { recursive: true, force: true }); }
  // a foreign dirty path: the rollback is skipped, the producer judges the tree dirty as it always did, and nothing is kept
  const h = oneShotFixture({ acceptance: false });
  try {
    const deps = { runCommand: h.runner, readCriticVerifyLifecycleFn: receiptReader(h) };
    stopped(h, deps);
    writeFileSync(join(h.root, "foreign.txt"), "x\n");
    const again = oneShotClose(h.input, deps);
    assert.equal(verifyRuns(h), 2, "a tree with a foreign path is verified (and judged) again"); assert.deepEqual({ reused: again.verify.reused, reason: again.verify.reason }, { reused: false, reason: "tree-not-rolled-back" });
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});

test("C66 WP-9: a decline still discards the outputs and keeps nothing of the earlier Verify; the candidate Verify of the close carries --reuse-product", () => {
  const f = oneShotFixture({ acceptance: false, continuity: true });
  try {
    const argvs = []; const runner = (executable, argv) => { if (argv[0]?.endsWith("verify-evidence-producer.mjs")) argvs.push(argv); return f.runner(executable, argv); };
    const deps = { runCommand: runner, readCriticVerifyLifecycleFn: receiptReader(f) };
    assert.equal(oneShotClose(f.input, deps).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.ok(argvs[0].includes("--reuse-product"), "the close's own producer call opts into the receipt of the whole-project suite");
    const declined = oneShotClose({ ...f.input, humanDecline: GERMAN_BUG_REPORT }, deps);
    assert.equal(declined.status, "declined", JSON.stringify(declined).slice(0, 400)); assert.equal(verifyRuns(f), 1, "a decline runs no Verify");
    assert.equal(existsSync(join(f.root, VERIFY_PATH)), false, "the decline discards the outputs and does not put the kept evidence back");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C28: an answer that is not on the closed yes list is never recorded as an acceptance: it is a typed stop that names both ways on and writes nothing, whatever it says", () => {
  for (const answer of [GERMAN_BUG_REPORT, "yes, but the wheels do not turn", "no", "yes, I accept, but fix level 2", "yes, I accept?", "yes yes", "not accepted", "ja", "not good", "maybe ok later"]) { // C29 (C8): a bare "yes" is on the closed list now; "ja" is not an English project's form. C30g (PO 2026-11-17): a bare "ok" is a plainly positive answer on the list now (QG-04 restatement: it left this refusal list); "not good" is no positive form.
    const f = oneShotFixture({ acceptance: false });
    try {
      const stopped = oneShotClose({ ...f.input, humanAcceptance: answer }, { runCommand: f.runner });
      assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 300)); assert.equal(stopped.stage, "acceptance"); assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-NOT-YES", answer);
      assert.match(stopped.stop.repair, /--human-acceptance "<the human's literal answer>"/u); assert.match(stopped.stop.repair, /--human-decline/u);
      assert.deepEqual(f.calls, [], "no Verify, package or close stage ran"); assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false); assert.equal(f.git("status", "--porcelain").trim(), "", `nothing was written for ${JSON.stringify(answer)}`);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

test("C28: the fixed yes form is read normalised for case, surrounding space and closing punctuation, and the literal answer is recorded as given", () => {
  for (const answer of ["  YES, I accept!  ", "Yes, I accept.", "yes, i ACCEPT", "yes", "Yes!", "accepted", "yes accepted", "I accept."]) {
    const f = oneShotFixture({ acceptance: false });
    try {
      assert.equal(oneShotClose({ ...f.input, humanAcceptance: answer }, { runCommand: f.runner }).status, "commit-required", answer);
      assert.ok(readFileSync(join(f.root, ACCEPTANCE_FILE), "utf8").includes(JSON.stringify(answer)), "the literal answer");
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

// C30d (PO decision 2026-11-16, first Antigravity greenfield): a human who accepts and in the same breath names the next job ("yes! now push it") was asked a second time. An answer whose FIRST sentence is
// a form of the closed list is the acceptance; what follows is recorded with it and never read. A comma continues the sentence ("yes, but ..." stays a decline), a question mark never accepts, no keyword is searched.
test("C30d: a first sentence on the closed yes list accepts, the rest of the answer is recorded and never read; a comma, a question or any other first sentence still declines", () => {
  for (const answer of ["Yes, I accept! Now please push the branch.", "yes. then push it to the new branch", "Accepted!\nPlease close the feature and push.", "I accept. What is left?"]) {
    const f = oneShotFixture({ acceptance: false });
    try {
      assert.equal(oneShotClose({ ...f.input, humanAcceptance: answer }, { runCommand: f.runner }).status, "commit-required", answer);
      assert.ok(readFileSync(join(f.root, ACCEPTANCE_FILE), "utf8").includes(JSON.stringify(answer)), "the whole literal answer is recorded");
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
  for (const answer of ["yes, but level 2 is stuck. Then push", "Yes? Then push", "No. Yes, I accept.", "mostly fine! Then please push", "Now push it. Yes, I accept."]) { // C30g (QG-04 restatement): "good!" is a plainly positive first sentence on the list now; "mostly fine!" is not.
    const f = oneShotFixture({ acceptance: false });
    try {
      assert.equal(oneShotClose({ ...f.input, humanAcceptance: answer }, { runCommand: f.runner }).stop.code, "ONESHOT-ACCEPTANCE-NOT-YES", answer);
      assert.equal(f.git("status", "--porcelain").trim(), "", `nothing was written for ${JSON.stringify(answer)}`);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
  const askedFixture = oneShotFixture({ acceptance: false }); // C30G-E1 (QG-04, restated in place): one fixture for input and runner, the question now needs the Verify's lifecycle receipt in the same repository
  try {
    const asked = oneShotClose(askedFixture.input, { runCommand: askedFixture.runner });
    assert.match(asked.stop.reason, /when one of them is the first sentence, your next request may follow it/u, "the question says so");
  } finally { rmSync(askedFixture.root, { recursive: true, force: true }); }
  const de = oneShotFixture({ acceptance: false, continuity: true, language: "de" });
  try {
    assert.equal(oneShotClose({ ...de.input, humanAcceptance: "Ja, ich akzeptiere! Bitte jetzt pushen." }, { runCommand: de.runner }).status, "commit-required");
    // C30G-E1 (QG-04, restated in place): the question needs the Verify's receipt in the SAME repository, so the second call uses a second answerless fixture for both input and runner.
    const deAsk = oneShotFixture({ acceptance: false, continuity: true, language: "de" });
    try { assert.match(oneShotClose(deAsk.input, { runCommand: deAsk.runner }).stop.reason ?? "", /darf danach Ihr nächster Auftrag folgen/u); } finally { rmSync(deAsk.root, { recursive: true, force: true }); }
  } finally { rmSync(de.root, { recursive: true, force: true }); }
});

// C30g (PO decision 2026-11-17: "gut" and every plainly positive answer count as the acceptance; the signature before a push stays the final gate): the closed list grew by positive forms in both languages.
// It is still a closed list: a doubt, a "but", a negation or a free sentence is no acceptance, and the question names only the core forms plus a few examples.
test("C30g: a plainly positive answer on the closed list accepts in the project's language, a negation or a 'but' never does, and the question names examples of the positive forms", () => {
  for (const answer of ["good", "Great!", "ok", "Looks good.", "approved", "yes, perfect", "good! Now please push."]) {
    const f = oneShotFixture({ acceptance: false });
    try { assert.equal(oneShotClose({ ...f.input, humanAcceptance: answer }, { runCommand: f.runner }).status, "commit-required", answer); } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
  for (const answer of ["Gut!", "passt", "Super.", "ja, gut", "Okay", "einverstanden", "sieht gut aus", "gut. Bitte jetzt pushen."]) {
    const f = oneShotFixture({ acceptance: false, continuity: true, language: "de" });
    try { assert.equal(oneShotClose({ ...f.input, humanAcceptance: answer }, { runCommand: f.runner }).status, "commit-required", answer); } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
  for (const answer of ["good, but fix level 2", "nicht gut", "gut, aber Level 2 klemmt", "nicht ok", "gut?", "not approved"]) {
    for (const language of ["en", "de"]) {
      const f = oneShotFixture({ acceptance: false, continuity: language === "de", language });
      try {
        assert.equal(oneShotClose({ ...f.input, humanAcceptance: answer }, { runCommand: f.runner }).stop?.code, "ONESHOT-ACCEPTANCE-NOT-YES", `${language}: ${answer}`);
        assert.equal(f.git("status", "--porcelain").trim(), "", `nothing was written for ${JSON.stringify(answer)}`);
      } finally { rmSync(f.root, { recursive: true, force: true }); }
    }
  }
  const asked = oneShotFixture({ acceptance: false }), askedDe = oneShotFixture({ acceptance: false, continuity: true, language: "de" });
  try {
    assert.match(oneShotClose(asked.input, { runCommand: asked.runner }).stop.repair, /, or another plainly positive answer such as "good", "ok", "approved"/u);
    assert.match(oneShotClose(askedDe.input, { runCommand: askedDe.runner }).stop.repair, / oder eine andere eindeutig zustimmende Antwort wie "gut", "passt", "ok"/u);
  } finally { rmSync(asked.root, { recursive: true, force: true }); rmSync(askedDe.root, { recursive: true, force: true }); }
});

test("C28: the fixed form follows the project's human-facing language so a German-speaking human answers in German, and falls back to English for any other language", () => {
  const de = oneShotFixture({ acceptance: false, continuity: true, language: "de" });
  try {
    const stopped = oneShotClose(de.input, { runCommand: de.runner });
    assert.ok(stopped.stop.reason.includes("\"ja, ich akzeptiere\""), stopped.stop.reason);
    assert.equal(oneShotClose({ ...de.input, humanAcceptance: "yes, I accept" }, { runCommand: de.runner }).stop.code, "ONESHOT-ACCEPTANCE-NOT-YES", "the English form is not the German project's form");
    assert.match(stopped.stop.reason, /^Nehmen Sie das Feature-Paket /u, "C29 (C8): the question itself is asked in the project's language");
    for (const refused of ["yes", "ja, aber Level 2 klemmt", "nein", "ja ja"]) assert.equal(oneShotClose({ ...de.input, humanAcceptance: refused }, { runCommand: de.runner }).stop.code, "ONESHOT-ACCEPTANCE-NOT-YES", refused);
    assert.equal(oneShotClose({ ...de.input, humanAcceptance: "Ja, ich akzeptiere." }, { runCommand: de.runner }).status, "commit-required");
  } finally { rmSync(de.root, { recursive: true, force: true }); }
  const deShort = oneShotFixture({ acceptance: false, continuity: true, language: "de" });
  try { // C29 (C8, Codex run 3): the human answered "ja akzeptiert" and was refused; it is on the closed German list now.
    assert.equal(oneShotClose({ ...deShort.input, humanAcceptance: "ja akzeptiert" }, { runCommand: deShort.runner }).status, "commit-required");
  } finally { rmSync(deShort.root, { recursive: true, force: true }); }
  const fr = oneShotFixture({ acceptance: false, continuity: true, language: "fr" });
  try { assert.ok(oneShotClose(fr.input, { runCommand: fr.runner }).stop.reason.includes("\"yes, I accept\"")); } finally { rmSync(fr.root, { recursive: true, force: true }); }
});

test("C28: --human-acceptance and --human-decline are exclusive, and a decline needs the human's literal words", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    for (const input of [{ humanAcceptance: "yes, I accept", humanDecline: GERMAN_BUG_REPORT }, { humanDecline: "  " }, { humanDecline: "x".repeat(501) }]) {
      assert.throws(() => oneShotClose({ ...f.input, ...input }, { runCommand: f.runner }), (error) => error.code === "FINISH-ACCEPTANCE");
    }
    assert.deepEqual(f.calls, []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C28: a decline records the literal words with the candidate and the time where an acceptance can never be read from, retires the bound Result through the State transition, runs no Verify and returns the correction steps in order", () => {
  const f = oneShotFixture({ acceptance: false, continuity: true });
  try {
    const head = headOf(f); const stateBefore = readFileSync(join(f.root, STATE_PATH), "utf8");
    const result = oneShotClose({ ...f.input, humanDecline: GERMAN_BUG_REPORT, openChecks: ["real device check"] }, { runCommand: f.runner, nowFn: () => "2026-11-10T12:00:00.000Z" });
    assert.equal(result.status, "declined", JSON.stringify(result).slice(0, 600)); assert.equal(result.featureId, "feature-abc");
    assert.match(result.decline.path, /^specs\/feature-abc\/evidence\/human-decline-[0-9a-f]{12}-[0-9a-f]{8}\.md$/u); assert.equal(result.decline.candidate, head);
    const text = readFileSync(join(f.root, result.decline.path), "utf8");
    assert.ok(text.includes(JSON.stringify(GERMAN_BUG_REPORT)), "the literal words"); assert.ok(text.includes(head), "the candidate commit"); assert.ok(text.includes("2026-11-10T12:00:00.000Z"), "the time"); assert.match(text, /not an acceptance/u);
    assert.equal(result.decline.sha256, sha256Of(text), "the digest the State history carries");
    assert.equal(readAcceptanceRecord(f.root, "feature-abc"), null, "a decline is never read as an acceptance, in either place");
    assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false);
    assert.deepEqual(f.calls.filter((call) => call.startsWith("pipeline-state")), ["pipeline-state continuity-result-retire-plan", "pipeline-state continuity-result-retire-apply"], "plan, then apply: the transition restores the Result and the package digest itself, so nothing is left to reconcile");
    assert.ok(!f.calls.includes("verify-evidence-producer.mjs") && !f.calls.some((call) => call.startsWith("close-coordinator")), "no Verify and no close stage ran");
    assert.notEqual(readFileSync(join(f.root, STATE_PATH), "utf8"), stateBefore); assert.equal(JSON.parse(readFileSync(join(f.root, STATE_PATH), "utf8")).continuity.authority.result, null);
    assert.ok(result.commit.paths.includes(result.decline.path), `the decline record travels in its own commit: ${result.commit.paths}`); assert.equal(result.commit.message.includes("git"), false);
    assert.ok(Array.isArray(result.next) && result.next.length >= 4, JSON.stringify(result.next));
    const [commitStep, correction, delta, closeAgain] = result.next;
    assert.match(commitStep, /commit/u); assert.match(correction, /prepare-dispatch\.mjs goldfish/u); assert.match(delta, /prepare-dispatch\.mjs critic --delta-request/u);
    assert.match(closeAgain, /--one-shot[\s\S]*--critic-packet-id <new-packet-id>/u); assert.doesNotMatch(closeAgain, new RegExp(f.packetId, "u"), "the new packet replaces the old one");
    assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C28: a decline in a project with no Continuity binding has no Result to retire and runs no State transition", () => {
  const plain = oneShotFixture({ acceptance: false });
  try {
    const result = oneShotClose({ ...plain.input, humanDecline: GERMAN_BUG_REPORT }, { runCommand: plain.runner });
    assert.equal(result.status, "declined", JSON.stringify(result).slice(0, 400)); assert.equal(result.retired, null);
    assert.deepEqual(plain.calls, [], "no State transition, no Verify");
  } finally { rmSync(plain.root, { recursive: true, force: true }); }
});

test("C28: the decline record is committed by the close's own commit route and is never rolled back by the leftover rule of a later close", () => {
  const f = oneShotFixture({ acceptance: false, continuity: true });
  try {
    const declined = oneShotClose({ ...f.input, humanDecline: GERMAN_BUG_REPORT }, { runCommand: f.runner });
    assert.equal(declined.status, "declined");
    f.git("add", "--", ...declined.commit.paths); f.git("commit", "-q", "-m", "decline outputs");
    assert.equal(f.git("status", "--porcelain").trim(), "", "everything the decline wrote is in the commit");
    assert.ok(readFileSync(join(f.root, declined.decline.path), "utf8").includes(JSON.stringify(GERMAN_BUG_REPORT)));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C22 CGR-06: the generated immutable pointer is replaced by the record WITHOUT a signature: the package entry is rebound with an amendment and the package still validates; an authority entry is never edited", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const { manifestPath, pointerSha } = packageFixture(f);
    assert.equal(oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, { runCommand: f.runner }).status, "commit-required"); // C28 (QG-04, restated in place): the fixed yes form instead of a bare "yes".
    const text = readFileSync(join(f.root, ACCEPTANCE_FILE), "utf8"); assert.ok(text.includes("# Acceptance pointer: feature-abc") && text.includes("\"yes, I accept\""));
    const entry = JSON.parse(readFileSync(join(f.root, manifestPath), "utf8")).artifacts.find((item) => item.class === "acceptance");
    assert.equal(entry.sha256, sha256Of(text)); assert.equal(entry.amendment.previousSha256, pointerSha); assert.equal(entry.mutability, "immutable"); assert.equal(entry.authority, false);
    assert.equal(validateFeaturePackage(f.root, manifestPath).ok, true, JSON.stringify(validateFeaturePackage(f.root, manifestPath).findings));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = oneShotFixture({ acceptance: false });
  try {
    const { manifestPath } = packageFixture(g, { acceptanceAuthority: true }); const before = readFileSync(join(g.root, manifestPath), "utf8");
    assert.equal(oneShotClose({ ...g.input, humanAcceptance: "yes, I accept" }, { runCommand: g.runner }).status, "commit-required");
    assert.equal(readFileSync(join(g.root, ACCEPTANCE_FILE), "utf8"), SPEC_POINTER, "a bound authority acceptance stays byte for byte"); assert.equal(readFileSync(join(g.root, manifestPath), "utf8"), before);
    assert.match(readFileSync(join(g.root, "specs/feature-abc/evidence/human-acceptance.md"), "utf8"), /"yes, I accept"/u);
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C22 CGR-05: the tracked effects hash what exists (the calibrated handover, written by its own writer first, and the telemetry file) and keep the marked empty digest only for the rest", () => {
  const f = oneShotFixture({ handover: true, telemetry: true });
  try {
    const result = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    const tracked = JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/tracked-close.json"), "utf8"));
    assert.equal(tracked.handoverSha256, sha256Of(readFileSync(join(f.root, "docs/state.md"))), "the bytes after the writer ran"); assert.match(readFileSync(join(f.root, "docs/state.md"), "utf8"), /closed locally/u);
    assert.equal(tracked.telemetrySha256, sha256Of(readFileSync(join(f.root, "telemetry/costs.md"))));
    for (const key of ["backlogSha256", "historySha256", "retrospectiveSha256"]) assert.equal(tracked[key], EMPTY_DIGEST, key);
    assert.deepEqual(Object.keys(tracked).sort(), ["backlogSha256", "emptyInputs", "handoverSha256", "historySha256", "pipelineStateSha256", "resultSha256", "retrospectiveSha256", "schema", "telemetrySha256"]);
    assert.deepEqual(tracked.emptyInputs, ["backlogSha256", "historySha256", "retrospectiveSha256"], "an empty input is marked by name");
    assert.ok(f.calls.indexOf("pipeline-state update-public-handover") > f.calls.indexOf("pipeline-state close-feature"), f.calls.join());
    assert.ok(result.commit.paths.includes("docs/state.md"), result.commit.paths.join());
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = oneShotFixture();
  try {
    oneShotClose(g.input, { runCommand: g.runner });
    const tracked = JSON.parse(readFileSync(join(g.root, "specs/feature-abc/evidence/tracked-close.json"), "utf8"));
    for (const key of ["backlogSha256", "handoverSha256", "historySha256", "telemetrySha256", "retrospectiveSha256"]) assert.equal(tracked[key], EMPTY_DIGEST, `a project without the artefact keeps the marked empty digest (${key})`);
    assert.equal(g.calls.includes("pipeline-state update-public-handover"), false);
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C22 CGF-12/CGF-29: after the close the calibrated handover is no longer active in design or implementation and states technical close, product acceptance and push as three facts, through the existing public-handover writer", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "closed-handover-")));
  try {
    mkdirSync(join(dir, "docs")); mkdirSync(join(dir, "specs/feature-abc"), { recursive: true });
    writeFileSync(join(dir, "docs/state.md"), "# State\n\n## Current state\n\nFeature `feature-abc` is active in implementation (PO profile: `light`).\nProject prose stays.\n\n## Decisions\n\nKeep this.\n");
    writeFileSync(join(dir, "specs/feature-abc/lifecycle.json"), `${JSON.stringify({ candidate: { commit: "c".repeat(40), tree: "d".repeat(40) }, artifacts: [] })}\n`);
    const closedState = { schema: "pipeline.state.v0", closedFeatures: [{ id: "feature-abc", closedBy: "PO" }] };
    assert.equal(syncPublicCurrentState(dir, closedState, "docs/state.md", "2026-11-09T10:00:00.000Z"), "updated");
    const text = readFileSync(join(dir, "docs/state.md"), "utf8");
    assert.doesNotMatch(text, /is active in/u); assert.match(text, /closed locally/u); assert.ok(text.includes("c".repeat(40)), "the candidate");
    for (const label of ["Technical close", "Product acceptance", "Push"]) assert.match(text, new RegExp(`^\\*\\*${label}:\\*\\*`, "mu"), label);
    assert.match(text, /^\*\*Product acceptance:\*\* not recorded/mu); assert.ok(text.includes("Project prose stays.") && text.includes("## Decisions\n\nKeep this.\n"));
    assert.equal(syncPublicCurrentState(dir, closedState, "docs/state.md", "2026-11-09T10:00:00.000Z"), "current", "idempotent");
    writeFileSync(join(dir, "specs/feature-abc/acceptance.md"), applyAcceptanceSection(null, renderAcceptanceSection({ candidate: "c".repeat(40), answer: "accepted", openChecks: ["device check"] })));
    assert.equal(syncPublicCurrentState(dir, closedState, "docs/state.md", "2026-11-09T10:00:00.000Z"), "updated");
    assert.match(readFileSync(join(dir, "docs/state.md"), "utf8"), /^\*\*Product acceptance:\*\* recorded/mu);
    const next = { schema: "pipeline.state.v0", activeFeature: { id: "feature-two", phase: "design" }, closedFeatures: closedState.closedFeatures };
    syncPublicCurrentState(dir, next, "docs/state.md", "2026-11-10T10:00:00.000Z");
    assert.doesNotMatch(readFileSync(join(dir, "docs/state.md"), "utf8"), /closed locally|Technical close/u, "a new active feature leaves no stale closed projection");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C22 CGR-12: the audit request carries every Critic round report of the feature, and a round without an exported report is named, not omitted", () => {
  const f = oneShotFixture();
  try {
    const evidence = join(f.root, "specs/feature-abc/evidence"); const exported = "b".repeat(32); const lineageOnly = "c".repeat(32);
    mkdirSync(join(evidence, "critic", exported), { recursive: true }); writeFileSync(join(evidence, "critic", exported, "report.md"), "# report\n");
    writeFileSync(join(evidence, `critic-lineage-${"1".repeat(64)}.json`), `${JSON.stringify({ rounds: [{ packetId: lineageOnly }] })}\n`);
    assert.equal(oneShotClose(f.input, { runCommand: f.runner }).status, "commit-required");
    const request = JSON.parse(readFileSync(join(evidence, "audit-request.json"), "utf8"));
    assert.deepEqual(request.evidence.criticReports, [{ packetId: f.packetId, path: null }, { packetId: exported, path: `specs/feature-abc/evidence/critic/${exported}/report.md` }, { packetId: lineageOnly, path: null }]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C28 (AC-108, WSL run): briefings and dispatch records stayed untracked. The close writes their redacted projection into the feature's evidence directory (so it travels in the
// one close commit) and names it in the audit request; with nothing to project, or an unreadable source, nothing is written and the close is not blocked.
test("C28: the close writes the redacted dispatch projection into the feature's evidence, names it in the audit request and commits it with the close", () => {
  const f = oneShotFixture();
  try {
    const text = "Briefing for /home/someone/src/repo and the plain parts.\n";
    const closeDispatchInputsFn = () => ({ records: [{ record: { taskId: "D-ONE", schema: "pipeline.dispatch-record.v4", runner: "claude", agentType: "goldfish-deep", model: "m", effort: "high", rulesetSha: "r".repeat(64), dispatcher: "elephant", candidateCommit: "a".repeat(40), commits: [], outcome: "succeeded", outcomeClassification: { kind: "authored-commit" }, resultSha256: null, report: { changedFiles: [] } } }],
      briefings: new Map([["D-ONE", [{ sha256: "e".repeat(64), path: "scratch/x.md", text, itemId: null }]]]) });
    const closed = oneShotClose(f.input, { runCommand: f.runner, closeDispatchInputsFn });
    assert.equal(closed.status, "commit-required");
    const path = "specs/feature-abc/evidence/dispatch-projection.json";
    const projection = JSON.parse(readFileSync(join(f.root, path), "utf8"));
    // C28e (Codex test run, PO 2026-11-13): the briefing travels as its digest only, never as text.
    assert.equal(projection.schema, "pipeline.close-dispatch-projection.v1"); assert.equal(projection.dispatches[0].briefing.status, "digest-only"); assert.equal(projection.dispatches[0].briefing.text, null); assert.ok(!JSON.stringify(projection).includes("/home/someone"));
    assert.equal(JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), "utf8")).evidence.dispatchProjectionPath, path);
    assert.ok(closed.commit.paths.includes(path), `the projection travels in the one close commit: ${closed.commit.paths}`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C28c (PO decision 2026-11-11): the SBOM is a standard part of the close. A repository without dependency manifests gets an explicit not-applicable record, a lockfile it can read a complete one,
// and any blocking finding stops the close before the acceptance question or any write; only the human's literal override, recorded in the record, passes it.
test("C28c: the close writes the SBOM record (not-applicable here), names it in the audit request and commits it with the close", () => {
  const f = oneShotFixture();
  try {
    const closed = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(closed.status, "commit-required"); assert.ok(closed.stages.includes("sbom"));
    const path = "specs/feature-abc/evidence/sbom/record.json";
    const record = JSON.parse(readFileSync(join(f.root, path), "utf8"));
    assert.equal(record.status, "not-applicable"); assert.match(record.reason, /no dependency manifest/u);
    assert.equal(JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), "utf8")).evidence.sbomRecordPath, path);
    assert.ok(closed.commit.paths.includes(path), `the record travels in the one close commit: ${closed.commit.paths}`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C28c: a lockfile the close can read gives a complete record with both documents in the close commit", () => {
  const f = oneShotFixture();
  try {
    writeFileSync(join(f.root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/left-pad": { version: "1.3.0" } } }));
    f.git("add", "package-lock.json"); f.git("commit", "-q", "-m", "lock");
    const closed = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(closed.status, "commit-required", JSON.stringify(closed).slice(0, 300));
    assert.equal(JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/sbom/record.json"), "utf8")).status, "complete");
    for (const name of ["record.json", "cyclonedx.json", "spdx.json"]) assert.ok(closed.commit.paths.includes(`specs/feature-abc/evidence/sbom/${name}`), name);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C28c: a lockfile format without a reader stops the close with the repair and writes nothing; only the PO's signed override passes it and is recorded", () => {
  const f = oneShotFixture();
  try {
    // The project's trust anchor names the PO's key (the policy file is committed, so HEAD is final before the request is made).
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pem = publicKey.export({ type: "spki", format: "pem" });
    const anchor = { keyReference: "po-key", publicKeySha256: createHash("sha256").update(pem).digest("hex") };
    mkdirSync(join(f.root, "project"), { recursive: true });
    writeFileSync(join(f.root, "project/critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [anchor] }));
    // C28d: yarn.lock has a reader now; Podfile.lock (CocoaPods) still has none.
    writeFileSync(join(f.root, "Podfile.lock"), "PODS:\n"); f.git("add", "Podfile.lock", "project/critical-human-proof.json"); f.git("commit", "-q", "-m", "pods");
    const stopped = oneShotClose({ ...f.input, humanAcceptance: null }, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped"); assert.equal(stopped.stage, "sbom"); assert.equal(stopped.stop.code, "SBOM-ADAPTER-UNSUPPORTED");
    assert.match(stopped.stop.reason, /Podfile\.lock/u); assert.match(stopped.stop.repair, /SBOM_READERS/u);
    const requestPath = /(scratch\/sbom-override-request-[a-f0-9]{16}\.json)/u.exec(stopped.stop.repair)?.[1];
    assert.ok(requestPath !== undefined, `the stop names the request to sign: ${stopped.stop.repair}`);
    const proofPath = requestPath.replace("request", "proof");
    assert.match(stopped.stop.repair, /sign-intent/u); assert.ok(stopped.stop.repair.includes(`--sbom-override-proof ${proofPath}`)); assert.doesNotMatch(stopped.stop.repair, /literal words/u);
    assert.equal(stopped.poCommand, poSignBlockOf(f, requestPath, "PO signs the SBOM override"), "C34-F1: the SBOM signing step is the shared copy-safe block too"); assert.equal(stopped.sbomOverrideRequest, requestPath);
    assert.equal(stopped.awaitSignature?.proofPath, proofPath, "C35: SBOM override stop attaches awaitSignature");
    assert.equal(stopped.awaitSignature?.reportBackRequired, false);
    assert.doesNotMatch(stopped.stop.repair, /sign-intent --repo-root/u, "C34-F1: no raw one-line signing command in the repair");
    assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/audit-request.json")), false); assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/sbom")), false);
    assert.deepEqual(f.calls, [], "no Verify ran and nothing was asked of the human");
    const request = JSON.parse(readFileSync(join(f.root, requestPath), "utf8"));
    const sign = (key, reference) => ({ schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: reference, publicKey: pem, signatureBase64: nodeSign(null, Buffer.from(request.approvalIntent.sha256, "utf8"), key).toString("base64") });
    // The signing command mirrors the proof next to the request; a proof of a key the project does not name, or of another shape of path, is refused and nothing is recorded.
    const stranger = generateKeyPairSync("ed25519");
    writeFileSync(join(f.root, proofPath), JSON.stringify({ ...sign(stranger.privateKey, "other-key"), publicKey: stranger.publicKey.export({ type: "spki", format: "pem" }) }));
    const untrusted = oneShotClose({ ...f.input, sbomOverrideProof: proofPath }, { runCommand: f.runner });
    assert.equal(untrusted.status, "stopped"); assert.equal(untrusted.stop.code, "SBOM-OVERRIDE-KEY-UNTRUSTED"); assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/sbom")), false);
    const stale = oneShotClose({ ...f.input, sbomOverrideProof: "scratch/sbom-override-proof-0000000000000000.json" }, { runCommand: f.runner });
    assert.equal(stale.stop.code, "SBOM-OVERRIDE-PROOF-STALE");
    assert.throws(() => oneShotClose({ ...f.input, sbomOverrideProof: "../outside.json" }, { runCommand: f.runner }), (error) => error.code === "FINISH-SBOM-OVERRIDE");
    writeFileSync(join(f.root, proofPath), JSON.stringify(sign(privateKey, "po-key")));
    const passed = oneShotClose({ ...f.input, sbomOverrideProof: proofPath }, { runCommand: f.runner });
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 300));
    const record = JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/sbom/record.json"), "utf8"));
    assert.equal(record.status, "overridden"); assert.equal(record.override.actor, "PO"); assert.equal(record.override.blocked[0].path, "Podfile.lock");
    assert.equal(record.override.authority.kind, "po-signature"); assert.equal(record.override.authority.keyReference, "po-key"); assert.equal(record.override.authority.intentSha256, request.intentSha256);
    for (const name of ["override-request.json", "override-proof.json"]) assert.ok(passed.commit.paths.includes(`specs/feature-abc/evidence/sbom/${name}`), `the signed override travels in the close commit: ${name}`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C28c: without a trust anchor in the project a signed override cannot pass, and a words-only flag is no longer a flag", () => {
  const f = oneShotFixture();
  try {
    writeFileSync(join(f.root, "Podfile.lock"), "PODS:\n"); f.git("add", "Podfile.lock"); f.git("commit", "-q", "-m", "pods");
    const stopped = oneShotClose({ ...f.input, humanAcceptance: null }, { runCommand: f.runner });
    const requestPath = /(scratch\/sbom-override-request-[a-f0-9]{16}\.json)/u.exec(stopped.stop.repair)[1];
    const request = JSON.parse(readFileSync(join(f.root, requestPath), "utf8"));
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "po-key", publicKey: publicKey.export({ type: "spki", format: "pem" }), signatureBase64: nodeSign(null, Buffer.from(request.approvalIntent.sha256, "utf8"), privateKey).toString("base64") };
    writeFileSync(join(f.root, requestPath.replace("request", "proof")), JSON.stringify(proof));
    const refused = oneShotClose({ ...f.input, sbomOverrideProof: requestPath.replace("request", "proof") }, { runCommand: f.runner });
    assert.equal(refused.stop.code, "SBOM-OVERRIDE-NO-TRUST-ANCHOR"); assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/sbom")), false);
    const parsed = spawnSync(process.execPath, [fileURLToPath(new URL("./finish-feature.mjs", import.meta.url)), "--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--sbom-override", "words"], { encoding: "utf8" });
    assert.notEqual(parsed.status, 0); assert.match(`${parsed.stdout}${parsed.stderr}`, /FINISH-USAGE/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C28c: a stale SBOM record blocks the close until the record is removed", () => {
  const f = oneShotFixture();
  try {
    writeFileSync(join(f.root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/left-pad": { version: "1.3.0" } } }));
    f.git("add", "package-lock.json"); f.git("commit", "-q", "-m", "lock");
    const text = (path) => { try { return readFileSync(join(f.root, path), "utf8"); } catch { return null; } };
    const recorded = closeSbom({ featureId: "feature-abc", evidenceDir: "specs/feature-abc/evidence", tracked: ["package-lock.json"], read: text });
    for (const file of recorded.files) { mkdirSync(dirname(join(f.root, file.path)), { recursive: true }); writeFileSync(join(f.root, file.path), file.text); }
    writeFileSync(join(f.root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/left-pad": { version: "1.3.1" } } }));
    f.git("add", "package-lock.json"); f.git("commit", "-q", "-m", "lock moved");
    const stopped = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped"); assert.equal(stopped.stage, "sbom"); assert.equal(stopped.stop.code, "SBOM-SOURCE-INPUTS-STALE"); assert.match(stopped.stop.repair, /Remove the sbom directory/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C28: nothing to project, or a source that cannot be read, writes no projection and never stops the close", () => {
  for (const closeDispatchInputsFn of [() => ({ records: [], briefings: new Map() }), () => { throw new Error("unreadable evidence directory"); }]) {
    const f = oneShotFixture();
    try {
      assert.equal(oneShotClose(f.input, { runCommand: f.runner, closeDispatchInputsFn }).status, "commit-required");
      assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/dispatch-projection.json")), false);
      assert.equal(Object.hasOwn(JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), "utf8")).evidence, "dispatchProjectionPath"), false);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

test("the close fetches a missing Critic report itself, inside its own evidence directory, and a failing export only leaves the round named", () => {
  const f = oneShotFixture();
  try {
    const evidence = join(f.root, "specs/feature-abc/evidence"); const seen = [];
    const exportCriticRoundFn = ({ root, packetId, outDir }) => {
      seen.push(packetId);
      if (packetId === f.packetId) throw new Error("no journal for this round");
      mkdirSync(join(root, outDir), { recursive: true }); writeFileSync(join(root, outDir, "report.md"), "# from the journal\n");
    };
    const fetched = "c".repeat(32);
    writeFileSync(join(evidence, `critic-lineage-${"1".repeat(64)}.json`), `${JSON.stringify({ rounds: [{ packetId: fetched }] })}\n`);
    const closed = oneShotClose(f.input, { runCommand: f.runner, exportCriticRoundFn });
    assert.equal(closed.status, "commit-required");
    assert.deepEqual(seen.sort(), [f.packetId, fetched].sort());
    assert.ok(closed.commit.paths.includes(`specs/feature-abc/evidence/critic/${fetched}/report.md`), `the fetched report travels in the one close commit: ${closed.commit.paths}`);
    const request = JSON.parse(readFileSync(join(evidence, "audit-request.json"), "utf8"));
    assert.deepEqual(request.evidence.criticReports, [{ packetId: f.packetId, path: null }, { packetId: fetched, path: `specs/feature-abc/evidence/critic/${fetched}/report.md` }]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C22 CGR-22: the minors of the bound Critic round are listed in the handover inside the close commit, the result names them, and an unreadable packet never blocks", () => {
  const verdict = { verdict: { findings: [{ severity: "minor", gap: "a small gap" }, { severity: "major", gap: "not a minor" }] } };
  const withHandover = () => { const fixture = oneShotFixture(); mkdirSync(join(fixture.root, "docs"), { recursive: true }); writeFileSync(join(fixture.root, "docs/state.md"), "# State\n"); return fixture; };
  const f = withHandover();
  try {
    const result = oneShotClose(f.input, { runCommand: f.runner, readConsumedCandidateResultFn: () => ({ result: verdict }) });
    assert.equal(result.status, "commit-required");
    const text = readFileSync(join(f.root, "docs/state.md"), "utf8");
    assert.ok(text.includes(`CRF-${f.packetId}-1`) && text.includes("a small gap") && !text.includes("not a minor"), text);
    assert.match(result.openMinors, /1 open, 0 accepted/u);
    assert.ok(result.commit.paths.includes("docs/state.md"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const unreadable = withHandover();
  try {
    const result = oneShotClose(unreadable.input, { runCommand: unreadable.runner, readConsumedCandidateResultFn: () => { throw new Error("packet cleaned up"); } });
    assert.equal(result.status, "commit-required");
    assert.match(result.openMinors, /none recorded/u);
  } finally { rmSync(unreadable.root, { recursive: true, force: true }); }
});

test("P3: the CLI prints the result JSON on stdout and, for a stop, the typed repair on stderr with exit 2; a bad flag is a usage refusal", () => {
  const f = oneShotFixture({ closed: true });
  try {
    const script = new URL("./finish-feature.mjs", import.meta.url).pathname;
    const stopped = spawnSync(process.execPath, [script, "--one-shot", "--root", f.root, "--by", "PO", "--architecture-impact", "no-architecture-impact"], { encoding: "utf8" });
    assert.equal(stopped.status, 2, stopped.stderr);
    assert.equal(JSON.parse(stopped.stdout).stop.code, "ONESHOT-NO-ACTIVE-FEATURE");
    // C31-C4 (B2): stdout is exactly one line, the same value as before.
    assert.equal(stopped.stdout.slice(0, -1).includes("\n"), false, "stdout must be a single line");
    assert.equal(stopped.stdout, `${JSON.stringify(JSON.parse(stopped.stdout))}\n`);
    assert.match(stopped.stderr, /ONESHOT-NO-ACTIVE-FEATURE/u); assert.match(stopped.stderr, /^repair: /mu);
    const usage = spawnSync(process.execPath, [script, "--one-shot", "--root", f.root, "--bogus", "x"], { encoding: "utf8" });
    assert.equal(usage.status, 2); assert.match(usage.stderr, /FINISH-USAGE/u);
    const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" }); // measured: a run asked --help and was never told of the one-shot entry
    // C32 (commit 48ca10b0a): a lone --help now prints the usage on stdout and exits zero; the usage still names the one-shot entry.
    assert.equal(help.status, 0, help.stderr); assert.match(help.stdout, /finish-feature\.mjs --one-shot --by/u);
    // Candidate 29 (Codex run 3, T1): --one-shot and --stage are order-independent; the same close in another order
    // reaches the same stop instead of FINISH-USAGE. A doubled --one-shot or --stage is still a usage refusal.
    for (const argv of [["--root", f.root, "--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact"],
      ["--by", "PO", "--architecture-impact", "no-architecture-impact", "--root", f.root, "--one-shot"],
      ["--stage", "--one-shot", "--root", f.root, "--by", "PO", "--architecture-impact", "no-architecture-impact"]]) {
      const reordered = spawnSync(process.execPath, [script, ...argv], { encoding: "utf8" });
      assert.equal(reordered.status, 2, argv.join(" "));
      assert.doesNotMatch(reordered.stderr, /FINISH-USAGE/u, argv.join(" "));
      assert.equal(JSON.parse(reordered.stdout).stop.code, "ONESHOT-NO-ACTIVE-FEATURE", argv.join(" "));
    }
    for (const argv of [["--one-shot", "--one-shot", "--root", f.root], ["--one-shot", "--stage", "--root", f.root, "--stage"]]) {
      const doubled = spawnSync(process.execPath, [script, ...argv], { encoding: "utf8" });
      assert.equal(doubled.status, 2); assert.match(doubled.stderr, /FINISH-USAGE/u, argv.join(" "));
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C33-GFS4 (AC-108, greenfield blocker 7): a one-shot close run in a background shell was silent for its whole length because every stage runs
// through spawnSync and the one JSON line comes last. One stderr line per stage before its runner call; stdout, exit codes and stages stay as they were.
const STAGE_LINE = /^finish-feature: stage ([A-Za-z0-9._-]+(?: [a-z][a-z0-9-]*)?) started, (\d+) s elapsed$/u;
test("C33-GFS4: the one-shot writes one stage line on stderr before each node stage; the result and the stages are unchanged", () => {
  const f = oneShotFixture();
  const realWrite = process.stderr.write; const lines = []; let result;
  try {
    process.stderr.write = (chunk) => { lines.push(String(chunk)); return true; };
    result = oneShotClose(f.input, { runCommand: f.runner });
  } finally { process.stderr.write = realWrite; rmSync(f.root, { recursive: true, force: true }); }
  assert.ok(lines.length >= 2, "at least one line per node stage");
  assert.deepEqual(lines.filter((line) => !line.endsWith("\n")), [], "one line each, newline terminated");
  const stages = lines.map((line) => { const m = STAGE_LINE.exec(line.slice(0, -1)); assert.ok(m, `stage line shape: ${line}`); return m[1]; });
  assert.ok(stages.includes("verify-evidence-producer.mjs"), stages.join(", "));
  assert.ok(stages.includes("close-coordinator.mjs inspect") || stages.some((name) => name.startsWith("close-coordinator.mjs")), stages.join(", "));
  assert.equal(stages.some((name) => name.startsWith("git")), false, "the quick git reads are no stage");
  const seconds = lines.map((line) => Number(STAGE_LINE.exec(line.slice(0, -1))[2]));
  assert.deepEqual(seconds, [...seconds].sort((a, b) => a - b), "elapsed seconds never go backwards");
  assert.equal(lines.some((line) => /[\\/]|[a-f0-9]{32}/u.test(line)), false, "no path and no digest in a stage line");
  assert.equal(result.schema, "pipeline.one-shot-close.v1");
  assert.equal(result.status, "commit-required");
});

test("C33-GFS4: the CLI keeps stdout as exactly one JSON line and the exit code while the stage lines go to stderr", () => {
  const f = oneShotFixture();
  try {
    const script = new URL("./finish-feature.mjs", import.meta.url).pathname;
    const run = spawnSync(process.execPath, [script, "--one-shot", "--root", f.root, "--by", "PO", "--architecture-impact", "no-architecture-impact", "--critic-packet-id", f.packetId], { encoding: "utf8", timeout: 50000 });
    assert.equal(run.stdout.slice(0, -1).includes("\n"), false, `stdout must be a single line: ${run.stdout}`);
    assert.equal(run.stdout, `${JSON.stringify(JSON.parse(run.stdout))}\n`);
    assert.equal(run.status, JSON.parse(run.stdout).status === "stopped" ? 2 : 0, run.stderr);
    const stageLines = run.stderr.split("\n").filter((line) => line.startsWith("finish-feature: stage "));
    assert.ok(stageLines.length >= 1, `a real run writes stage lines: ${run.stderr}`);
    for (const line of stageLines) assert.match(line, STAGE_LINE);
    assert.equal(run.stdout.includes("finish-feature: stage"), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("G20-66: every close stage that writes protected files arms the commit of exactly those bytes, and the result prints the one commit", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const ptp = await import("../lib/protected-test-paths.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "finish-wc-")));
  try {
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
    git("init", "-q"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid");
    mkdirSync(join(root, ".claude"));
    writeFileSync(join(root, ".claude/guard-config.json"), JSON.stringify({ protectedTestPaths: [{ pattern: "(?:lifecycle|audit|state)-fixture\\.json$", reason: "fixture close outputs", id: "TP-1" }] }));
    for (const name of ["lifecycle", "audit", "state"]) writeFileSync(join(root, `${name}-fixture.json`), "{\"v\":0}\n");
    git("add", "-A"); git("commit", "-q", "-m", "baseline");
    const f = fixture();
    const writes = { "apply-start": "audit", "apply-transition": "lifecycle", "close-feature": "state" };
    let prepared = 0;
    const runner = (executable, argv) => {
      const key = argv[0].endsWith("pipeline-state.mjs") ? "close-feature" : argv[1];
      const target = key === "apply-transition" ? (argv.includes("feature-close-prepared") ? "lifecycle" : null) : writes[key];
      if (target) writeFileSync(join(root, `${target}-fixture.json`), `{"v":"${key}-${prepared += 1}"}\n`);
      return f.runner(executable, argv);
    };
    const result = finishFeature({ rootDir: root, by: "PO", architectureImpact: "no-architecture-impact", auditRequest: "specs/feature/audit-request.json", criticVerifyLifecycle: f.criticVerifyLifecycle, lifecycleId: "feature-abc" }, {
      readFileSyncFn: () => JSON.stringify({ activeFeature: { id: "feature-abc" } }), runCommand: runner,
    });
    assert.equal(result.status, "closed");
    assert.equal(result.writerCommit.status, "armed");
    assert.deepEqual(result.writerCommit.paths, ["audit-fixture.json", "lifecycle-fixture.json", "state-fixture.json"]);
    assert.deepEqual(result.writerCommit.stages.map((stage) => [stage.stage, stage.paths]), [["apply-start", ["audit-fixture.json"]], ["apply-prepared", ["lifecycle-fixture.json"]], ["close-feature", ["state-fixture.json"]]]);
    assert.match(result.writerCommit.steps.join("\n"), /git add -- audit-fixture\.json lifecycle-fixture\.json state-fixture\.json/);
    assert.match(result.writerCommit.message, /^chore\(pipeline\): /);
    git("add", "audit-fixture.json", "lifecycle-fixture.json", "state-fixture.json");
    for (const path of result.writerCommit.paths) assert.equal(ptp.writerCommitAdmission(root, path).admitted, true, `${path} is admitted`);
    writeFileSync(join(root, "state-fixture.json"), "{\"v\":\"tampered\"}\n"); git("add", "state-fixture.json");
    const stale = ptp.writerCommitAdmission(root, "state-fixture.json");
    assert.equal(stale.admitted, false); assert.match(stale.stale.rerun, /finish-feature\.mjs/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---- C22B (AC-108): the close reports product and evidence commits of the feature range apart, and its status comes from receipts ----
// CGR-13 (PO decision: the commits stay as they are): a commit is an evidence commit when every path it touches is an administration/documentation path of the
// shared path set, a path under specs/<feature>/evidence/ or audit-bundles/, or a root evidence record; any other path (source, an ADR, the spec text) makes it a product commit.
function commitFile(f, path, text, message) { mkdirSync(dirname(join(f.root, path)), { recursive: true }); writeFileSync(join(f.root, path), text); f.git("add", "-A"); f.git("commit", "-q", "-m", message); }
function closedLocalFixture({ acceptanceMode = "chat" } = {}) {
  const f = oneShotFixture({ closed: true, startPhase: "cleanup-complete", acceptanceMode });
  f.resumed = { ...f.input, criticPacketId: null, resumeLifecycleId: "lc-1" };
  return f;
}
test("C22B CGR-13: closed-local counts the product commits and the evidence commits of the feature range separately, by the touched paths", () => {
  const f = closedLocalFixture({ acceptanceMode: null }); // C33-ACC-S1: a committed pipeline.user.yaml would make the baseline commit (the first commit touching the feature) a product commit; this case counts commits by touched paths and asks no acceptance
  try {
    // the baseline commit (state file and the feature's result.md) is the first commit that touches specs/feature-abc: an evidence commit
    commitFile(f, "src/app.mjs", "export const a = 1;\n", "feat: product");
    commitFile(f, "specs/feature-abc/evidence/run.json", "{}\n", "chore: evidence record");
    commitFile(f, "docs/guide.md", "# guide\n", "docs: a guide");
    commitFile(f, "docs/adr/0002-choice.md", "# decision\n", "docs: an ADR is a decision, so content");
    commitFile(f, `specs/feature-abc/evidence/critic/${"b".repeat(32)}/report.md`, "# report\n", "chore: critic export");
    commitFile(f, "audit-bundles/feature-abc/x/README.md", "# bundle\n", "chore: bundle");
    mkdirSync(join(f.root, "specs/feature-abc/evidence"), { recursive: true }); writeFileSync(join(f.root, "specs/feature-abc/evidence/mixed.json"), "{}\n"); commitFile(f, "src/b.mjs", "export const b = 2;\n", "feat: product plus evidence in one commit");
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", JSON.stringify(done).slice(0, 400));
    assert.equal(done.commits.schema, "pipeline.close-commit-split.v1");
    assert.deepEqual([done.commits.product, done.commits.evidence, done.commits.total], [3, 5, 8], JSON.stringify(done.commits));
    assert.equal(typeof done.commits.rangeSource, "string", "the range names where its base came from");
    assert.match(done.message, /3 product commit\(s\) and 5 evidence commit\(s\)/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("R8: closed-local states what the security result covers, read from the v2 verdict; a missing verdict is typed unavailable and never blocks", () => {
  const f = closedLocalFixture();
  try {
    const none = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(none.status, "closed-local", JSON.stringify(none).slice(0, 400));
    assert.equal(none.securityScope.status, "unavailable");
    assert.match(none.message, /Security scope: unavailable \(the v2 security verdict could not be read\); what the security result covers is open\./u); // C29 (C3): said, not left out.
    // C29e T4, restated in place (QG-04, C31-B4): the close writes the evidence follow-up itself now, so the last sentence says what it did; this fixture has no audit bundle.
    assert.match(none.message, /This feature has no audit bundle, so no evidence follow-up was written\.$/u);
    mkdirSync(join(f.root, "evidence"), { recursive: true });
    // The shape a real scan writes: scanners under capabilityOutcomes, only the checks without a capability under controls.
    writeFileSync(join(f.root, "evidence/security-latest.v2.verdict.json"), JSON.stringify({ schema: "pipeline.security-verdict.v2", exitAuthority: "v1-blocking-logic", plan: { required: ["cap.sast", "cap.secrets"], optional: [] }, verdict: { blocking: false, offendingCapabilities: [] },
      capabilityOutcomes: { "cap.secrets": "pass", "cap.sca": "not-applicable", "cap.sast": "pass" }, controls: [{ control: "license-check", tool: "license-check", capabilityId: null, required: false, runOutcome: "pass" }] }));
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", JSON.stringify(done).slice(0, 400));
    assert.equal(done.securityScope.v2VerdictReportingOnly, true);
    assert.equal(done.securityScope.capabilityPlan.empty, false);
    assert.deepEqual(done.securityScope.checksRan, ["cap.secrets", "cap.sast", "license-check"]);
    assert.deepEqual(done.securityScope.checksNotRun, [{ check: "cap.sca", outcome: "not-applicable", required: false }]);
    assert.match(done.message, /Security scope: the exit is decided by v1-blocking-logic, the v2 policy verdict is reporting only; capability plan: 2 required, 0 optional; checks that ran: cap\.secrets, cap\.sast, license-check; did not run: cap\.sca \(not-applicable\)\./u);
    assert.doesNotMatch(done.message, /plan is empty/u);
    // C29 (C3, Codex run 3): an empty, reporting-only plan is said as open, never as a passed control.
    writeFileSync(join(f.root, "evidence/security-latest.v2.verdict.json"), JSON.stringify({ schema: "pipeline.security-verdict.v2", exitAuthority: "v1-blocking-logic", plan: { required: [], optional: [] }, verdict: { blocking: false, offendingCapabilities: [] }, capabilityOutcomes: {}, controls: [] }));
    const empty = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(empty.securityScope.capabilityPlan.empty, true);
    assert.match(empty.message, /capability plan: empty; checks that ran: none; did not run: none\. The v2 capability plan is empty, so no capability control counts as passed; it stays open\./u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("R9: closed-local names a calibration that still says local-only beside a real remote and says to correct it before the push in the same feature", () => {
  const f = closedLocalFixture();
  try {
    assert.equal(Object.hasOwn(oneShotClose(f.resumed, { runCommand: f.runner }), "repositoryMode"), false, "no remote: nothing to say");
    f.git("remote", "add", "publish", "https://example.invalid/x.git");
    assert.equal(Object.hasOwn(oneShotClose(f.resumed, { runCommand: f.runner }), "repositoryMode"), false, "a remote but no local-only calibration: nothing to say");
    const calibration = join(f.root, ".claude", "pipeline.json");
    const before = existsSync(calibration) ? JSON.parse(readFileSync(calibration, "utf8")) : {};
    mkdirSync(join(f.root, ".claude"), { recursive: true });
    writeFileSync(calibration, JSON.stringify({ ...before, repositoryMode: "local-only" }));
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", JSON.stringify(done).slice(0, 400));
    assert.deepEqual(done.repositoryMode.remotes, ["publish"]);
    assert.match(done.message, /still says local-only although a remote exists \(publish\)/u);
    // QG-04, restated in place (C28-ONBOARDING-QUESTIONS, PO decision 2026-11-10): this pin said "a calibration commit now ends the Critic carry ... leave it for
    // the next feature". The carry now admits exactly the one-token repositoryMode promotion (lib/critic-evidence-carry.mjs), so the close names the correction
    // before the push in the same feature, with the Verify rerun. Same subject (what the close says about the mismatch), same strength.
    assert.match(done.message, /same feature/u);
    assert.match(done.message, /admits exactly that one-token change/u);
    assert.match(done.message, /repository-mode-promote\.mjs/u);
    assert.doesNotMatch(done.message, /next feature|ends the Critic carry/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C22B CGR-13: a range that cannot be read is typed unavailable and never blocks the close", () => {
  const f = closedLocalFixture();
  try {
    const runner = (executable, argv) => (executable === "git" && argv[0] === "log" ? { status: 128, stdout: "", stderr: "fatal" } : f.runner(executable, argv));
    const done = oneShotClose(f.resumed, { runCommand: runner });
    assert.equal(done.status, "closed-local", JSON.stringify(done).slice(0, 400));
    assert.equal(done.commits.status, "unavailable"); assert.equal(typeof done.commits.reason, "string");
    assert.equal(done.commits.product, undefined, "no count is invented");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C22B CGF-12: the closed-local status separates product acceptance, technical close and push and reads the acceptance from its record", () => {
  const f = closedLocalFixture();
  try {
    const none = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(none.status, "closed-local", JSON.stringify(none).slice(0, 400));
    // C28 (QG-04, restated in place): the three statuses stay as they were; `statuses` is the new fourth key, the one four-fact vocabulary the State inspector prints too.
    assert.deepEqual(Object.keys(none.closeStatus).sort(), ["productAcceptance", "push", "statuses", "technicalClose"]);
    assert.equal(none.closeStatus.statuses.schema, "pipeline.feature-status.v1");
    assert.equal(none.closeStatus.statuses.humanAccepted.reached, false, "no acceptance record, no human-accepted");
    assert.match(none.message, /Status: package registered: [^;]+; implementation delivered: (?:yes|no); technically qualified: (?:yes|no); human-accepted: no\./u);
    assert.equal(none.closeStatus.technicalClose.status, "closed-local");
    assert.equal(none.closeStatus.productAcceptance.status, "not-recorded");
    assert.equal(none.closeStatus.push.status, "not-done-by-the-close");
    const head = f.git("rev-parse", "HEAD").trim();
    writeFileSync(join(f.root, "specs/feature-abc/acceptance.md"), applyAcceptanceSection(null, renderAcceptanceSection({ candidate: head, answer: "accepted", openChecks: ["device check"] })));
    const recorded = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(recorded.closeStatus.productAcceptance.status, "recorded"); assert.equal(recorded.closeStatus.productAcceptance.candidate, head);
    assert.deepEqual(recorded.closeStatus.productAcceptance.openChecks, ["device check"]);
    assert.match(recorded.message, /Technical close: closed-local\. Product acceptance: recorded\. Push: not done by the close\./u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C22B CGF-12: the handover's technical-close line is read from the recorded close entry, never stated as done from memory", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "closed-handover-receipt-")));
  try {
    mkdirSync(join(dir, "docs")); mkdirSync(join(dir, "specs/feature-abc"), { recursive: true });
    writeFileSync(join(dir, "docs/state.md"), "# State\n\n## Current state\n\nFeature `feature-abc` is active in implementation.\n");
    writeFileSync(join(dir, "specs/feature-abc/lifecycle.json"), `${JSON.stringify({ candidate: { commit: "c".repeat(40), tree: "d".repeat(40) }, artifacts: [] })}\n`);
    const entry = { id: "feature-abc", closedBy: "PO", closedAt: "2026-11-09T09:00:00.000Z", coordinatorClose: { lifecycleId: "lc-1", phase: "feature-close-prepared" } };
    syncPublicCurrentState(dir, { schema: "pipeline.state.v0", closedFeatures: [entry] }, "docs/state.md", "2026-11-09T10:00:00.000Z");
    const line = readFileSync(join(dir, "docs/state.md"), "utf8").split("\n").find((text) => text.startsWith("**Technical close:**"));
    assert.ok(line.includes("2026-11-09T09:00:00.000Z") && line.includes("lc-1") && line.includes("feature-close-prepared"), line);
    assert.doesNotMatch(line, /\bdone\b/u, "the close continues to freeze, final Verify and cleanup after this text is committed, so it is not claimed as done");
    const bare = { id: "feature-abc", closedBy: "PO" };
    syncPublicCurrentState(dir, { schema: "pipeline.state.v0", closedFeatures: [bare] }, "docs/state.md", "2026-11-09T10:00:00.000Z");
    assert.match(readFileSync(join(dir, "docs/state.md"), "utf8"), /^\*\*Technical close:\*\* .*not readable/mu, "an entry without a readable close time is named, not papered over");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// C30G-D2 (AC-108): a stop with no way on is the dead end this test keeps out. It reads the SOURCE of the one-shot, takes the repair argument of every
// stopResult( call, and requires a runnable command shape or one explicit human-actor phrase in it. A repair written as a name (a helper or a text constant
// defined in the same file) is read through that one definition, because the stop's text is what the definition holds.
function skipQuoted(src, from) {
  const quote = src[from];
  for (let index = from + 1; index < src.length; index += 1) {
    if (src[index] === "\\") { index += 1; continue; }
    if (src[index] === quote) return index + 1;
    if (quote === "`" && src[index] === "$" && src[index + 1] === "{") index = skipBraces(src, index + 1) - 1;
  }
  throw new Error("unterminated string literal");
}
function skipBraces(src, from) {
  let depth = 0;
  for (let index = from; index < src.length;) {
    const char = src[index];
    if (char === "'" || char === "\"" || char === "`") { index = skipQuoted(src, index); continue; }
    if (char === "{") depth += 1;
    if (char === "}") { depth -= 1; if (depth === 0) return index + 1; }
    index += 1;
  }
  throw new Error("unbalanced braces");
}
function stopResultArguments(src) {
  const calls = [];
  for (let at = src.indexOf("stopResult("); at !== -1; at = src.indexOf("stopResult(", at + 1)) {
    if (src.slice(Math.max(0, at - 9), at) === "function ") continue;
    const args = []; let depth = 0; let argStart = at + "stopResult(".length;
    for (let index = argStart; index < src.length;) {
      const char = src[index];
      if (char === "'" || char === "\"" || char === "`") { index = skipQuoted(src, index); continue; }
      if (char === "/" && src[index + 1] === "/") { index = src.indexOf("\n", index); continue; }
      if (char === "(" || char === "[" || char === "{") depth += 1;
      else if (char === ")" && depth === 0) { args.push(src.slice(argStart, index)); break; }
      else if (char === ")" || char === "]" || char === "}") depth -= 1;
      else if (char === "," && depth === 0) { args.push(src.slice(argStart, index)); argStart = index + 1; }
      index += 1;
    }
    calls.push({ at, line: src.slice(0, at).split("\n").length, args: args.map((arg) => arg.trim()) });
  }
  return calls;
}
const RUNNABLE_SHAPE = /\bnode |\bgit |\$\{rerun|\brerun\(/u;
const HUMAN_ACTOR = /\bthe PO\b|\bhand the PO\b/u;
// A stop that cannot satisfy the contract is listed here with its reason, never skipped silently. The test below proves each entry is still needed.
const CONTRACT_EXCEPTIONS = Object.freeze({});
test("C30G-D2: every stop of the one-shot names a way on: a non-empty repair with a runnable command shape or an explicit human actor", () => {
  const source = readFileSync(new URL("./finish-feature.mjs", import.meta.url), "utf8");
  const calls = stopResultArguments(source);
  assert.equal(calls.length, source.split("stopResult(").length - 2, "every call but the definition was read");
  assert.ok(calls.length >= 30, `only ${calls.length} stops were read`);
  // A name is read through the definition nearest BEFORE the call (the same name is bound in several scopes of the file).
  const definition = (name, at) => { const matches = [...source.matchAll(new RegExp(`(?:const|let) ${name.replace(/\$/gu, "\\$")} =`, "gu"))].filter((match) => match.index < at); const match = matches.at(-1); return match === undefined ? "" : source.slice(match.index, source.indexOf(";\n", match.index)); };
  const reached = new Set(); const failing = [];
  for (const call of calls) {
    assert.ok(call.args.length >= 4, `stopResult at line ${call.line} has no repair argument`);
    const repair = call.args[3];
    assert.notEqual(repair, "", `the repair at line ${call.line} is empty`); assert.notEqual(repair, "\"\"", `the repair at line ${call.line} is empty`);
    const text = [repair, ...[...new Set(repair.match(/[A-Za-z_$][\w$]*/gu) ?? [])].map((name) => definition(name, call.at))].join("\n");
    const code = /^"([A-Z0-9-]+)"$/u.exec(call.args[1])?.[1] ?? `line ${call.line}`;
    if (RUNNABLE_SHAPE.test(text) || HUMAN_ACTOR.test(text)) continue;
    failing.push(code);
    if (Object.hasOwn(CONTRACT_EXCEPTIONS, code)) reached.add(code);
  }
  assert.deepEqual(failing.filter((code) => !Object.hasOwn(CONTRACT_EXCEPTIONS, code)), [], "these stops name no runnable command and no human actor: fix their repair text");
  assert.deepEqual([...reached].sort(), Object.keys(CONTRACT_EXCEPTIONS).sort(), "every listed exception is still a real exception");
});

// C31-L9 (AC-112, closest accepted criterion): a command finish-feature prints for the human is built by the shared renderer, never by string concatenation.
test("C31-L9: no printed rerun or signing command of finish-feature is a node-plus-path string template", () => {
  const source = readFileSync(new URL("./finish-feature.mjs", import.meta.url), "utf8");
  assert.match(source, /human-command-render\.mjs/u, "the shared renderer is imported");
  assert.doesNotMatch(source, /`node \$\{fileURLToPath\(import\.meta\.url\)\}/u, "the rerun command is not concatenated");
  assert.doesNotMatch(source, /node \$\{PO_HUMAN_APPROVAL\} sign-intent/u, "the PO signing command is not concatenated");
});

// C31-B4 (AC-112, closest accepted criterion; lane L6 stage 1 of the candidate 31 plan): the close writes the evidence follow-up of the audit bundle at closed-local, as new files next to the
// closed bundle, and prints the commit; it never writes the commit itself. A local-only close never reaches a push, so a push could not be the only trigger.
const BUNDLE_PACK = { schema: "pipeline.organization-policy-pack.v1", packId: "security-baseline", revision: "a".repeat(64),compatibility: { minimumCoreVersion: "0.4.0", maximumCoreVersion: "0.5.0" }, governanceFloors: { requireHumanDecisionLedger: true, allowExternalAuthority: false }, documentClasses: [{ class: "security", mode: "controlled-publication", approvalRequired: true }] };
const FINAL_VERIFY = `${JSON.stringify({ schema: "pipeline.verify-evidence.v0", mode: "candidate", exitCode: 0 })}\n`;
const FINAL_SECURITY = `${JSON.stringify({ schema: "pipeline.security-verdict.v2", verdict: { blocking: false } })}\n`;
async function closedLocalBundleFixture({ bundle = true, finalRecord = true } = {}) {
  const f = closedLocalFixture();
  const candidate = { commit: headOf(f), tree: f.git("rev-parse", "HEAD^{tree}").trim() };
  packageFixture(f, { candidate });
  const dir = `audit-bundles/feature-abc/${candidate.commit}`;
  if (bundle) {
    mkdirSync(join(f.root, "audit-bundles/feature-abc"), { recursive: true });
    const plan = planAuditBundle({ repositoryRoot: f.root, manifestPath: "specs/feature-abc/lifecycle.json", bundleId: "feature-abc", coreVersion: "0.4.7", packs: [BUNDLE_PACK], candidate });
    await buildAuditBundle({ repositoryRoot: f.root, outputPath: dir, plan });
    f.git("add", "-A"); f.git("commit", "-q", "-m", "chore(close): close feature feature-abc");
  }
  const privateDirectory = join(f.root, ".git/agent-pipeline/publication-close/lc-1/evidence");
  if (finalRecord) {
    mkdirSync(privateDirectory, { recursive: true });
    writeFileSync(join(privateDirectory, "final-verify.record.json"), FINAL_VERIFY); writeFileSync(join(privateDirectory, "final-security-verdict.record.json"), FINAL_SECURITY);
    writeFileSync(join(privateDirectory, "final-verification.json"), `${JSON.stringify({ schema: "pipeline.close-final-verification.v1", candidateOid: headOf(f), candidateTree: f.git("rev-parse", "HEAD^{tree}").trim(), verifyStatus: "green", verifySha256: sha256Of(FINAL_VERIFY), securityStatus: "green", securitySha256: sha256Of(FINAL_SECURITY) })}\n`);
  }
  const bundleRoot = join(f.root, dir);
  const readBundle = () => { const files = {}; for (const name of ["manifest.json", "README.md"]) files[name] = readFileSync(join(bundleRoot, name)); for (const name of readdirSync(join(bundleRoot, "artifacts")).sort()) files[`artifacts/${name}`] = readFileSync(join(bundleRoot, "artifacts", name)); return files; };
  const commitFollowUp = (paths) => { f.git("add", "--", ...paths); f.git("commit", "-q", "-m", "chore(close): add the evidence follow-up", "--", ...paths); };
  return { f, dir, bundleRoot, readBundle, commitFollowUp };
}

// C31-B8 (AC-112, closest accepted criterion; PO decision 2026-11-19, restated in place under QG-04): the close commits the written follow-up itself, exactly the written paths, through the
// writer commit route (the same paths, subject, trailers and capability arming as the steps the close used to print). A refusal never blocks: written-uncommitted with the typed reason and the steps.
test("C31-B4/B8: the close writes the typed evidence follow-up at closed-local, verifies, leaves manifest, README and artifacts byte for byte, and commits exactly the written paths itself", async () => {
  const { f, dir, bundleRoot, readBundle } = await closedLocalBundleFixture();
  try {
    const before = readBundle();
    const headBefore = headOf(f);
    assert.equal(verifyAuditBundleSync({ bundleRoot }).status, "verified");
    assert.equal(existsSync(join(bundleRoot, "proofs/follow-up.json")), false, "the closed bundle holds no follow-up before the close ends");
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", JSON.stringify(done).slice(0, 400));
    assert.equal(done.followUp.status, "committed", JSON.stringify(done.followUp));
    const list = JSON.parse(readFileSync(join(bundleRoot, "proofs/follow-up.json"), "utf8"));
    assert.deepEqual(list.proofs, []); assert.deepEqual(list.attributions, []);
    assert.equal(list.approvedCommit, headBefore, "the list names the candidate the final Verify ran on");
    assert.deepEqual(list.evidence.map((entry) => [entry.kind, entry.sha256]), [["final-verify", sha256Of(FINAL_VERIFY)], ["security-verdict", sha256Of(FINAL_SECURITY)]], "the two evidence entries match the private copies of the close");
    for (const entry of list.evidence) assert.equal(sha256Of(readFileSync(join(bundleRoot, entry.path))), entry.sha256);
    assert.equal(verifyAuditBundleSync({ bundleRoot }).status, "verified", JSON.stringify(verifyAuditBundleSync({ bundleRoot })));
    assert.deepEqual(readBundle(), before, "manifest.json, README.md and every artifact are unchanged");
    // the files, and the one commit that holds exactly them
    const written = [`${dir}/proofs/001-final-verify.json`, `${dir}/proofs/002-security-verdict.json`, `${dir}/proofs/follow-up.json`];
    assert.deepEqual(done.followUp.files.map((file) => file.path).sort(), written);
    assert.deepEqual([...done.followUp.commit.paths].sort(), written);
    assert.equal(done.followUp.commit.steps, undefined, "nothing is left for the caller to run");
    const headAfter = headOf(f);
    assert.equal(f.git("rev-parse", "HEAD~1").trim(), headBefore, "exactly one commit was made");
    assert.deepEqual(f.git("show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort(), written, "the commit holds exactly the written paths");
    assert.equal(f.git("status", "--porcelain", "--untracked-files=all", "--", dir).trim(), "", "the working tree is clean for the bundle");
    const body = f.git("log", "-1", "--format=%B", "HEAD").trim().split("\n");
    assert.equal(body[0], "chore(close): add the evidence follow-up of feature feature-abc");
    assert.deepEqual(body.slice(-3), ["", "AI-Assisted: true", "Dispatch: stage-0 (elephant)"], "the standard trailers, after a blank line");
    assert.match(done.next, /pushEvidence/u); assert.match(done.next, /runs AFTER this commit/u); assert.doesNotMatch(done.next, /followUp\.commit\.steps/u);
    assert.match(done.message, /The close wrote the evidence follow-up of the audit bundle \(followUp\)[^]*and committed it[^]*the final Verify at HEAD \(pushEvidence\) runs after that commit\.$/u);
    assert.match(before["README.md"].toString("utf8"), /the close adds the final Verify and Security records at its end, and a push or release approval adds its proofs/u, "the README of a new bundle no longer says only a push adds them");
    assert.deepEqual(forbidden(f.calls), []);
    // a second call at the new HEAD: nothing to carry, no second commit, no later duplicate
    const again = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(again.followUp.status, "nothing-to-carry", JSON.stringify(again.followUp)); assert.equal(again.followUp.commit, undefined); assert.equal(again.next, undefined);
    assert.equal(headOf(f), headAfter, "no second commit");
    assert.match(again.message, /Nothing is left to add to the audit bundle at this close[^]*\.$/u);
    assert.equal(again.commits.total, done.commits.total, "the first close's commit split already counted the follow-up commit (it is made before the split is read)");
    const later = prepareAuditProofFollowUp({ root: f.root, featureId: "feature-abc", approvedCommit: headOf(f), common: join(f.root, ".git"), releaseProof: null, releaseApproval: null });
    assert.equal(later.status, "nothing-to-carry", "a later push follow-up carries no duplicate evidence");
    assert.equal(verifyAuditBundleSync({ bundleRoot }).status, "verified"); assert.deepEqual(readBundle(), before);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C31-B8: a commit the repository refuses leaves a successful close with written-uncommitted, the typed reason and the steps; a rerun commits, with nothing lost", async () => {
  const { f, dir, bundleRoot } = await closedLocalBundleFixture();
  try {
    const headBefore = headOf(f);
    const hook = join(f.root, ".git/hooks/pre-commit");
    mkdirSync(dirname(hook), { recursive: true }); writeFileSync(hook, "#!/bin/sh\necho 'the fixture hook refuses this commit' >&2\nexit 1\n", { mode: 0o755 });
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", "a refused commit never fails the close");
    assert.equal(done.followUp.status, "written-uncommitted", JSON.stringify(done.followUp));
    assert.equal(done.followUp.code, "AB-FOLLOWUP-COMMIT-REFUSED");
    assert.match(done.followUp.reason, /the fixture hook refuses this commit/u);
    assert.match(done.followUp.reason, /followUp\.commit\.steps/u, "the refusal names what to run");
    const written = [`${dir}/proofs/001-final-verify.json`, `${dir}/proofs/002-security-verdict.json`, `${dir}/proofs/follow-up.json`];
    assert.deepEqual([...done.followUp.commit.paths].sort(), written);
    assert.equal(done.followUp.commit.steps[0], `git add -- ${done.followUp.commit.paths.join(" ")}`);
    assert.match(done.followUp.commit.steps.join("\n"), /git commit -F scratch\/commit-msg\/writer-output\.txt -- /u);
    assert.equal(headOf(f), headBefore, "no commit was made");
    assert.equal(f.git("status", "--porcelain", "--untracked-files=all", "--", dir).split("\n").filter(Boolean).length, written.length, "the files are all still there, uncommitted");
    assert.equal(f.git("diff", "--cached", "--name-only").trim(), "", "a refused commit leaves nothing staged");
    assert.equal(verifyAuditBundleSync({ bundleRoot }).status, "verified");
    assert.match(done.next, /followUp\.commit\.steps/u); assert.match(done.next, /runs AFTER that commit/u);
    assert.match(done.message, /could not commit it[^]*followUp\.commit\.steps[^]*runs after that commit\.$/u);
    // the repair is run: a rerun at the same HEAD finds the list already written and commits exactly those files
    rmSync(hook);
    const again = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(again.followUp.status, "committed", JSON.stringify(again.followUp));
    assert.deepEqual([...again.followUp.commit.paths].sort(), written);
    assert.equal(f.git("rev-parse", "HEAD~1").trim(), headBefore);
    assert.deepEqual(f.git("show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort(), written);
    assert.equal(f.git("status", "--porcelain", "--untracked-files=all", "--", dir).trim(), "");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C31-B8: only the written paths are committed; a foreign staged file and a foreign file in the same directory stay where they were", async () => {
  const { f, dir } = await closedLocalBundleFixture();
  try {
    const headBefore = headOf(f);
    writeFileSync(join(f.root, "notes.txt"), "mine\n"); f.git("add", "--", "notes.txt");
    mkdirSync(join(f.root, dir, "proofs"), { recursive: true }); writeFileSync(join(f.root, dir, "proofs/foreign-notes.txt"), "not the close's\n");
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.followUp.status, "committed", JSON.stringify(done.followUp));
    const written = [`${dir}/proofs/001-final-verify.json`, `${dir}/proofs/002-security-verdict.json`, `${dir}/proofs/follow-up.json`];
    assert.deepEqual(f.git("show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort(), written);
    assert.equal(f.git("rev-parse", "HEAD~1").trim(), headBefore);
    assert.equal(f.git("diff", "--cached", "--name-only").trim(), "notes.txt", "the foreign staged file is still staged and was not committed");
    assert.match(f.git("status", "--porcelain", "--untracked-files=all", "--", `${dir}/proofs`), /^\?\? .*foreign-notes\.txt$/mu, "the foreign file is untouched");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C31-B4: a close without a bundle, or without a recorded final record, writes nothing and never blocks", async () => {
  const none = await closedLocalBundleFixture({ bundle: false });
  try {
    const done = oneShotClose(none.f.resumed, { runCommand: none.f.runner });
    assert.equal(done.status, "closed-local"); assert.equal(done.followUp.status, "no-bundle"); assert.equal(done.followUp.commit, undefined); assert.equal(done.next, undefined);
    assert.equal(existsSync(join(none.f.root, "audit-bundles")), false, "no bundle and nothing written");
  } finally { rmSync(none.f.root, { recursive: true, force: true }); }
  const bare = await closedLocalBundleFixture({ finalRecord: false });
  try {
    const done = oneShotClose(bare.f.resumed, { runCommand: bare.f.runner });
    assert.equal(done.status, "closed-local"); assert.equal(done.followUp.status, "nothing-to-carry"); assert.equal(done.followUp.commit, undefined);
    assert.equal(existsSync(join(bare.bundleRoot, "proofs")), false, "no final record, no follow-up");
  } finally { rmSync(bare.f.root, { recursive: true, force: true }); }
});

test("C55: discardConsumedUntrackedResumeHint removes only a consumed untracked card and leaves unconsumed or tracked cards intact", async () => {
  const { discardConsumedUntrackedResumeHint } = await import("./finish-feature-support.mjs");
  const f = oneShotFixture();
  try {
    const hintPath = join(f.root, "project", "resume-hint.json");
    mkdirSync(dirname(hintPath), { recursive: true });
    writeFileSync(hintPath, "{\"schema\":\"pipeline.resume-hint.v1\"}\n");
    // Unconsumed untracked card stays untouched.
    assert.equal(discardConsumedUntrackedResumeHint(f.root, { anyConsumptionReceiptFn: () => ({ outcome: "not-found" }) }), false);
    assert.equal(existsSync(hintPath), true);
    // Consumed untracked card is discarded.
    assert.equal(discardConsumedUntrackedResumeHint(f.root, { anyConsumptionReceiptFn: () => ({ outcome: "found" }) }), true);
    assert.equal(existsSync(hintPath), false);
    // Tracked card is never removed even if consumed.
    writeFileSync(hintPath, "{\"schema\":\"pipeline.resume-hint.v1\"}\n");
    f.git("add", "project/resume-hint.json");
    f.git("commit", "-q", "-m", "track resume hint");
    assert.equal(discardConsumedUntrackedResumeHint(f.root, { anyConsumptionReceiptFn: () => ({ outcome: "found" }) }), false);
    assert.equal(existsSync(hintPath), true);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C55: detectMissingProjectAdrs and closed-local surface a non-blocking notice when docs/adr exists with zero numbered ADRs", async () => {
  const { detectMissingProjectAdrs } = await import("./finish-feature-support.mjs");
  const { f } = await closedLocalBundleFixture({ bundle: false });
  try {
    // Absent docs/adr -> null (no noise for fixtures without docs/adr).
    assert.equal(detectMissingProjectAdrs(f.root), null);
    // Seeded docs/adr with only README.md -> advisory notice, close still succeeds.
    mkdirSync(join(f.root, "docs", "adr"), { recursive: true });
    writeFileSync(join(f.root, "docs", "adr", "README.md"), "# ADRs\n");
    const missing = detectMissingProjectAdrs(f.root);
    assert.equal(missing?.code, "no-project-adrs-recorded");
    assert.equal(missing?.count, 0);
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local");
    assert.equal(done.adrCoverage?.code, "no-project-adrs-recorded");
    assert.match(done.message, /No project ADRs/u);
    // Once a numbered ADR exists -> null and adrCoverage omitted.
    writeFileSync(join(f.root, "docs", "adr", "0001-storage-strategy.md"), "# 0001\n");
    assert.equal(detectMissingProjectAdrs(f.root), null);
    const withAdr = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(withAdr.status, "closed-local");
    assert.equal(withAdr.adrCoverage, undefined);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C68 D6 (A20 rest): a candidate Verify that failed with the transient Windows read code WIN-AUTH-OPEN is rerun once, bounded, and the rerun is recorded;
// any other failure, and a second WIN-AUTH-OPEN, stay ONESHOT-VERIFY-RED at once.
const producerCalls = (f, outputs) => {
  let calls = 0;
  const runner = (executable, argv) => {
    if (argv[0]?.endsWith("verify-evidence-producer.mjs")) { calls += 1; if (calls <= outputs.length) return { status: 1, stdout: "", stderr: outputs[calls - 1] }; }
    return f.runner(executable, argv);
  };
  return { runner, calls: () => calls };
};
const TRANSIENT_OPEN = "verify-evidence-producer: WIN-AUTH-OPEN: the private authority file could not be opened";

test("C68 D6: a candidate Verify that failed once with WIN-AUTH-OPEN is rerun once and the rerun is recorded; the close goes on", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const flaky = producerCalls(f, [TRANSIENT_OPEN]);
    const result = oneShotClose(f.input, { runCommand: flaky.runner });
    assert.equal(flaky.calls(), 2, "one rerun");
    assert.notEqual(result.stop?.code, "ONESHOT-VERIFY-RED", JSON.stringify(result).slice(0, 400));
    assert.equal(result.verify?.rerun, "WIN-AUTH-OPEN", "the rerun is recorded in the Verify report the stop carries");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C68 D6: a second WIN-AUTH-OPEN, or any other failed exit, is ONESHOT-VERIFY-RED without another rerun", () => {
  for (const outputs of [[TRANSIENT_OPEN, TRANSIENT_OPEN], ["verify-evidence-producer: VEP-VERIFY-FAILED: a suite is red"]]) {
    const f = oneShotFixture({ acceptance: false });
    try {
      const flaky = producerCalls(f, outputs);
      const stopped = oneShotClose(f.input, { runCommand: flaky.runner });
      assert.equal(stopped.stop?.code, "ONESHOT-VERIFY-RED", JSON.stringify(stopped).slice(0, 300));
      assert.equal(flaky.calls(), outputs.length === 2 ? 2 : 1, outputs[0]);
      assert.equal(stopped.verify?.rerun, outputs.length === 2 ? "WIN-AUTH-OPEN" : undefined, "the stop after the rerun says the rerun happened; a plain red carries no rerun");
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

test("C68 D6: a close in a project whose own .gitignore lacks /evidence/ names the line to add; the line, or no .gitignore at all, leaves it out", async () => {
  const { f } = await closedLocalBundleFixture({ bundle: false });
  try {
    assert.equal(oneShotClose(f.resumed, { runCommand: f.runner }).evidenceIgnoreGap, undefined, "no .gitignore: onboarding seeds one, nothing to name");
    writeFileSync(join(f.root, ".gitignore"), "node_modules/\n");
    const gap = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(gap.status, "closed-local");
    assert.equal(gap.evidenceIgnoreGap?.code, "PROJECT-IGNORE-EVIDENCE-MISSING");
    assert.equal(gap.evidenceIgnoreGap?.line, "/evidence/");
    assert.match(gap.message, /\/evidence\//u);
    assert.match(gap.message, /\.gitignore/u);
    writeFileSync(join(f.root, ".gitignore"), "node_modules/\r\n/evidence/\r\n");
    assert.equal(oneShotClose(f.resumed, { runCommand: f.runner }).evidenceIgnoreGap, undefined, "the line is present (CRLF tolerated)");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C68 D6: the close reports an untriaged medium DOM-sink finding as an open item with its id and recording command; a receipt, or no such finding, leaves it out", async () => {
  const { securityFindingId, recordTriageReceipt } = await import("../lib/security-triage-receipt.mjs");
  const { f } = await closedLocalBundleFixture({ bundle: false });
  try {
    assert.equal(oneShotClose(f.resumed, { runCommand: f.runner }).securityTriageOpen, undefined, "no scan evidence: nothing to triage");
    const finding = { tool: "semgrep", severity: "medium", rule: "pipeline-default-dom-injection-sink", path: "src/view.js", line: 12, msg: "innerHTML sink" };
    mkdirSync(join(f.root, "evidence"), { recursive: true });
    writeFileSync(join(f.root, "evidence", "security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", findings: [finding], scanners: [] })}\n`);
    const open = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(open.status, "closed-local", "the open item never blocks the close");
    assert.equal(open.securityTriageOpen.length, 1);
    assert.ok(open.securityTriageOpen[0].includes(securityFindingId(finding)));
    assert.match(open.message, /Untriaged medium security finding/u);
    assert.match(open.message, /--record-triage/u);
    recordTriageReceipt({ root: f.root, findingId: securityFindingId(finding), decision: "fixed", reason: "replaced by textContent" });
    assert.equal(oneShotClose(f.resumed, { runCommand: f.runner }).securityTriageOpen, undefined);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C71 H2 (W3/W4 rest of C71 H; ADR-0093 addendum 2026-11-29; AC-264, PRD and Spec unchanged): the close stops BEFORE the product acceptance while a finding at medium or above has no triage receipt, and the
// acceptance card lists the receipts. The candidate Verify writes the scan evidence into the work tree (an own output, uncommitted); the wrapped runner does the same after a green Verify.
const H2_FINDING = { tool: "semgrep", severity: "medium", rule: "pipeline-default-sql-string-build", path: "src/db.js", line: 7, msg: "string-built query" };
const withScanEvidence = (f, findings) => (executable, argv) => {
  const result = f.runner(executable, argv);
  if (argv[0].split("/").at(-1) === "verify-evidence-producer.mjs" && result.status === 0) { mkdirSync(join(f.root, "evidence"), { recursive: true }); writeFileSync(join(f.root, "evidence/security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", findings, scanners: [] })}\n`); }
  return result;
};
const commitReceipt = async (f, finding, extra = {}) => {
  const { securityFindingId, SECURITY_TRIAGE_RECEIPTS_PATH, SECURITY_TRIAGE_RECEIPT_SCHEMA } = await import("../lib/security-triage-receipt.mjs");
  mkdirSync(join(f.root, "project"), { recursive: true });
  writeFileSync(join(f.root, SECURITY_TRIAGE_RECEIPTS_PATH), `${JSON.stringify({ schema: SECURITY_TRIAGE_RECEIPT_SCHEMA, receipts: [{ findingId: securityFindingId(finding), decision: "accepted-with-reason", reason: "the query binds its parameters", recordedAt: "2026-11-29T00:00:00.000Z", ...extra }] })}\n`);
  f.git("add", "--", SECURITY_TRIAGE_RECEIPTS_PATH); f.git("commit", "-q", "-m", "chore(security): record the triage receipt");
  return securityFindingId(finding);
};

test("C71 H2 TH2-1 chat mode: a medium finding without a receipt stops the close before the acceptance question, with the open count and the recording command; nothing is recorded", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const stopped = oneShotClose(f.input, { runCommand: withScanEvidence(f, [H2_FINDING]) });
    assert.deepEqual({ status: stopped.status, stage: stopped.stage, code: stopped.stop.code }, { status: "stopped", stage: "security-triage", code: "ONESHOT-SECURITY-TRIAGE-PENDING" }, JSON.stringify(stopped).slice(0, 500));
    assert.match(stopped.stop.reason, /PASS-PENDING-TRIAGE: 1 finding/u);
    assert.match(stopped.stop.repair, /Untriaged medium security finding sf-[0-9a-f]{16} \(semgrep pipeline-default-sql-string-build at src\/db\.js:7\)/u);
    assert.match(stopped.stop.repair, /--record-triage sf-[0-9a-f]{16} --decision accepted-with-reason/u);
    assert.match(stopped.stop.repair, /project\/security-triage-receipts\.json/u);
    assert.doesNotMatch(JSON.stringify(stopped), /counts as the human acceptance/u, "the acceptance question is not offered");
    assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false, "no acceptance was recorded");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C71 H2 TH2-2 signature mode: the same stop comes before the signature request; no request is written and no card is offered", () => {
  const f = signatureFixture();
  try {
    const stopped = oneShotClose(f.input, { runCommand: withScanEvidence(f, [H2_FINDING, { ...H2_FINDING, tool: "gitleaks", rule: "generic-api-key", path: "src/key.js" }]) });
    assert.deepEqual({ stage: stopped.stage, code: stopped.stop.code }, { stage: "security-triage", code: "ONESHOT-SECURITY-TRIAGE-PENDING" }, JSON.stringify(stopped).slice(0, 500));
    assert.match(stopped.stop.reason, /PASS-PENDING-TRIAGE: 1 finding /u, "the gitleaks finding is never a triage item");
    assert.equal(stopped.signaturePurpose, undefined); assert.equal(stopped.awaitSignature, undefined);
    assert.equal(requestPathOf(stopped.stop), undefined); nothingRecorded(f);
    assert.equal(existsSync(join(f.root, "scratch")), false, "no signature request file was written");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C71 H2 TH2-3 signature mode: with the receipt committed the close reaches the signature stop and the card lists the receipt (id, rule, path, decision, reason); a gitleaks or low finding alone never stops it", async () => {
  const f = signatureFixture();
  try {
    const id = await commitReceipt(f, H2_FINDING);
    const asked = oneShotClose(f.input, { runCommand: withScanEvidence(f, [H2_FINDING]) });
    assert.deepEqual({ stage: asked.stage, code: asked.stop.code }, { stage: "acceptance", code: "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED" }, JSON.stringify(asked).slice(0, 500));
    assert.match(asked.signaturePurpose.text, new RegExp(`The triage receipts of this candidate \\(1; finding, rule, path, decision, reason\\): ${id} pipeline-default-sql-string-build src/db\\.js accepted-with-reason: "the query binds its parameters"`, "u"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const other = signatureFixture();
  try {
    const asked = oneShotClose(other.input, { runCommand: withScanEvidence(other, [{ ...H2_FINDING, tool: "gitleaks", severity: "high" }, { ...H2_FINDING, severity: "low" }]) });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 300));
    assert.doesNotMatch(asked.signaturePurpose.text, /triage receipts/u, "no receipt, no sentence");
  } finally { rmSync(other.root, { recursive: true, force: true }); }
});

test("C71 H2 TH2-4 a plain rerun does not pass the stop: the Verify is reused (it does not run again), the scan evidence survives the rollback of the asking call's outputs, and a rerun with the human's yes records nothing", () => {
  for (const [mode, make] of [["chat", () => oneShotFixture({ acceptance: false })], ["signature", () => signatureFixture()]]) {
    const f = make();
    try {
      const deps = { runCommand: withScanEvidence(f, [H2_FINDING]), readCriticVerifyLifecycleFn: receiptReader(f) }; // the injected receipt reader is what lets a rerun reuse the Verify (C66 WP-9)
      const first = oneShotClose(f.input, deps);
      assert.equal(first.stop.code, "ONESHOT-SECURITY-TRIAGE-PENDING", `${mode}: ${JSON.stringify(first).slice(0, 300)}`);
      for (const extra of [{}, { humanAcceptance: "yes, I accept" }]) {
        const again = oneShotClose({ ...f.input, ...extra }, deps);
        assert.equal(again.stop?.code, "ONESHOT-SECURITY-TRIAGE-PENDING", `${mode} ${JSON.stringify(extra)}: ${JSON.stringify(again).slice(0, 300)}`);
        assert.equal(verifyRuns(f), 1, `${mode}: the candidate Verify ran once; the reruns reused it, so only the kept evidence can keep the stop`);
      }
      assert.equal(existsSync(join(f.root, ACCEPTANCE_FILE)), false, `${mode}: no acceptance was recorded`);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

// C73 S3-A (Claude greenfield 2026-11-30, report F-1; AC-264 closest, PRD and Spec unchanged): the one-shot close stopped twice in two runs (the triage stop, then the signature stop) and the agent dug poNow out of the details file.
// One refusal now lists every unmet prerequisite the close can know, and a stopped result that carries a signing hand-over prints its poNow sentence as a top-level key of the compact stdout.
test("C73 S3-A (5): the triage stop lists every prerequisite still unmet, in order, in signature mode and in chat mode; nothing else changes about it", () => {
  for (const [mode, make, second] of [["signature", () => signatureFixture(), "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED"], ["chat", () => oneShotFixture({ acceptance: false }), "ONESHOT-ACCEPTANCE-REQUIRED"]]) {
    const f = make();
    try {
      const stopped = oneShotClose(f.input, { runCommand: withScanEvidence(f, [H2_FINDING]) });
      assert.equal(stopped.stop.code, "ONESHOT-SECURITY-TRIAGE-PENDING", `${mode}: ${JSON.stringify(stopped).slice(0, 300)}`);
      assert.deepEqual(stopped.unmetPrerequisites.map((entry) => entry.code), ["ONESHOT-SECURITY-TRIAGE-PENDING", second], `${mode}: the triage receipts first, then the acceptance of the new candidate`);
      for (const entry of stopped.unmetPrerequisites) assert.equal(typeof entry.what, "string", entry.code);
      assert.match(stopped.stop.repair, new RegExp(`Still unmet after this stop: .*${second}`, "u"), `${mode}: the repair names the next prerequisite too`);
      assert.deepEqual(w2clCompact(stopped).unmetPrerequisites, stopped.unmetPrerequisites, `${mode}: stdout keeps the list`);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

test("C73 S3-A (6): a stop that hands the PO a signing sentence prints that sentence (poNow) as a top-level key of the compact stdout, beside the copy-safe signing block", () => {
  const f = signatureFixture();
  try {
    const asked = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 300));
    const compact = w2clCompact(asked);
    assert.equal(typeof asked.awaitSignature.poNow, "string");
    assert.equal(compact.poNow, asked.awaitSignature.poNow, "poNow is a top-level key of the stdout object, not only inside awaitSignature or the details file");
    const keys = Object.keys(compact);
    assert.equal(keys.indexOf("poNow"), keys.indexOf("stop") + 1, "it comes right after the stop: a long stdout is cut from the end, and the sentence used to sit after the 2 KB signing block and the purpose");
    assert.equal(compact.awaitSignature.poNow, undefined, "the copy inside awaitSignature is not printed a second time");
    assert.equal(compact.awaitSignature.signAndWaitPair, undefined, "nor the pair, which repeats the signing block");
    assert.deepEqual(compact.awaitSignature.waitAction, asked.awaitSignature.waitAction, "the wait action stays");
    assert.ok(JSON.stringify(compact).length < JSON.stringify(asked).length, "stdout is shorter than the whole result");
    assert.equal(compact.poCommand, asked.poCommand, "the copy-safe sign-intent block stays on stdout");
    assert.ok(compact.poNow.includes("sign-intent"), "the sentence carries the signing command");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const plain = { schema: "pipeline.one-shot-close.v1", status: "stopped", stage: "x", stop: { code: "X", reason: "r", repair: "p" } };
  assert.equal(Object.hasOwn(w2clCompact(plain), "poNow"), false, "a stop without a signing hand-over gains no poNow key");
});

test("C66-CM F17: a local-only close with no remote says no-remote-yet and what to do next; a remote or another mode leaves it out", () => {
  const f = closedLocalFixture();
  try {
    assert.equal(Object.hasOwn(oneShotClose(f.resumed, { runCommand: f.runner }), "remoteSetup"), false, "no local-only calibration: nothing to say");
    const calibration = join(f.root, ".claude", "pipeline.json");
    const before = existsSync(calibration) ? JSON.parse(readFileSync(calibration, "utf8")) : {};
    mkdirSync(join(f.root, ".claude"), { recursive: true });
    writeFileSync(calibration, JSON.stringify({ ...before, repositoryMode: "local-only" }));
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", JSON.stringify(done).slice(0, 400));
    assert.equal(done.remoteSetup.status, "no-remote-yet");
    assert.match(done.message, /no-remote-yet/u);
    assert.match(done.message, /add a remote/u);
    assert.match(done.message, /repository-mode-promote\.mjs/u);
    assert.match(done.message, /scan/u);
    assert.equal(Object.hasOwn(done, "repositoryMode"), false, "the remote-exists notice is a different state");
    f.git("remote", "add", "publish", "https://example.invalid/x.git");
    const withRemote = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(Object.hasOwn(withRemote, "remoteSetup"), false);
    assert.doesNotMatch(withRemote.message, /no-remote-yet/u);
    assert.match(withRemote.message, /still says local-only although a remote exists/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C67-TD (T11, T22, T29) ----------------------------------------------------------------------------------------------------------------------
function c67Repo() {
  const root = mkdtempSync(join(tmpdir(), "c67-td-"));
  const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
  git("init", "-q");
  const commit = (files, subject, trailer = null) => {
    for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
    git("add", "--", ...Object.keys(files));
    git("commit", "-q", "-m", subject, ...(trailer === null ? [] : ["--trailer", "AI-Assisted: true", "--trailer", `Dispatch: ${trailer}`]));
  };
  const runner = (executable, args) => spawnSync(executable, args, { cwd: root, encoding: "utf8" });
  return { root, git, commit, runner };
}

test("C67-TD T11: a stage-0 commit of the feature that adds or changes no test file is listed as a warning; a test, another trailer or an evidence-only commit is not", async () => {
  const { stageZeroCommitsWithoutTest } = await import("../lib/finish-feature-close-messages.mjs");
  const r = c67Repo();
  try {
    r.commit({ "specs/shop-demo/spec.md": "# spec\n" }, "docs: spec");
    assert.equal(stageZeroCommitsWithoutTest({ root: r.root, featureId: "shop-demo", runner: r.runner }), null, "no stage-0 commit: nothing to say");
    r.commit({ "src/a.mjs": "export const a = 1;\n" }, "fix: a without a test", "stage-0 (elephant)");
    r.commit({ "src/b.mjs": "export const b = 1;\n", "src/b.test.mjs": "// t\n" }, "fix: b with a test", "stage-0 (elephant)");
    r.commit({ "src/c.mjs": "export const c = 1;\n" }, "feat: c by a dispatch", "T-1 (goldfish)");
    r.commit({ "specs/shop-demo/evidence/x.json": "{}\n" }, "chore(close): evidence", "stage-0 (elephant)");
    r.commit({ "src/d.mjs": "export const d = 1;\n", "tests/d-case.mjs": "// t\n" }, "fix: d with a test directory file", "stage-0 (elephant)");
    const listed = stageZeroCommitsWithoutTest({ root: r.root, featureId: "shop-demo", runner: r.runner });
    assert.equal(listed?.status, "listed", JSON.stringify(listed));
    assert.deepEqual(listed.commits.map((entry) => entry.subject), ["fix: a without a test"]);
    assert.match(listed.notice, /stage-0/u); assert.match(listed.notice, /no test/u); assert.match(listed.notice, /fix: a without a test/u);
    assert.equal(stageZeroCommitsWithoutTest({ root: r.root, featureId: "unknown-feature", runner: r.runner }), null, "a feature the history does not know: nothing is claimed");
  } finally { rmSync(r.root, { recursive: true, force: true }); }
});

test("C78 W5-1 (CLD17-8): stage-0 governance/docs-only commits are excluded from stageZeroCommitsWithoutTest, while mixed or product-only stage-0 commits without a test still warn", async () => {
  const { stageZeroCommitsWithoutTest } = await import("../lib/finish-feature-close-messages.mjs");
  const r = c67Repo();
  try {
    r.commit({ "specs/shop-demo/spec.md": "# spec\n" }, "docs: spec");
    r.commit({
      "docs/state.md": "# state\n",
      "specs/shop-demo/notes.md": "# notes\n",
      "backlog/items/item.md": "# item\n",
      "architecture/map/index.md": "# map\n",
      "project/pipeline.json": "{}\n",
      "audit-bundles/bundle.json": "{}\n",
      ".claude/settings.json": "{}\n",
      ".codex/config.toml": "# toml\n",
      ".agents/readme.md": "# agents\n",
      "README.md": "# readme\n",
      "AGENTS.md": "# agents\n",
      "CLAUDE.md": "# claude\n",
      "GEMINI.md": "# gemini\n",
      "SETUP.md": "# setup\n",
      "CHANGELOG.md": "# changelog\n",
      "packages/app/README.md": "# pkg\n",
    }, "docs(governance): stage-0 governance and root docs only", "stage-0 (elephant)");
    assert.equal(stageZeroCommitsWithoutTest({ root: r.root, featureId: "shop-demo", runner: r.runner }), null, "governance/docs-only stage-0 commit must not warn");

    r.commit({ "docs/state.md": "# state\n", "src/mixed.mjs": "export const m = 1;\n" }, "fix: mixed doc and product without test", "stage-0 (elephant)");
    r.commit({ "src/prod.mjs": "export const p = 1;\n" }, "fix: product only without test", "stage-0 (elephant)");
    const listed = stageZeroCommitsWithoutTest({ root: r.root, featureId: "shop-demo", runner: r.runner });
    assert.equal(listed?.status, "listed", JSON.stringify(listed));
    assert.deepEqual(listed.commits.map((entry) => entry.subject), ["fix: product only without test", "fix: mixed doc and product without test"]);
  } finally { rmSync(r.root, { recursive: true, force: true }); }
});

test("MAC18-9: stage-0 commits touching only .gitignore, .gitattributes, or .gitleaksignore do not emit a stage-0-without-test warning, while mixed commits still warn", async () => {
  const { stageZeroCommitsWithoutTest } = await import("../lib/finish-feature-close-messages.mjs");
  const r = c67Repo();
  try {
    r.commit({ "specs/shop-demo/spec.md": "# spec\n" }, "docs: spec");
    r.commit({ ".gitignore": "node_modules/\n" }, "chore: gitignore only", "stage-0 (elephant)");
    r.commit({ ".gitattributes": "* text=auto\n", "packages/app/.gitignore": "dist/\n", ".gitleaksignore": "fp-1\n" }, "chore: ignore and attributes dotfiles only", "stage-0 (elephant)");
    assert.equal(stageZeroCommitsWithoutTest({ root: r.root, featureId: "shop-demo", runner: r.runner }), null, "ignore/attribute dotfiles alone must not warn");

    r.commit({ ".gitignore": "tmp/\n", "src/prod.mjs": "export const p = 1;\n" }, "fix: gitignore and product without test", "stage-0 (elephant)");
    const listed = stageZeroCommitsWithoutTest({ root: r.root, featureId: "shop-demo", runner: r.runner });
    assert.equal(listed?.status, "listed", JSON.stringify(listed));
    assert.deepEqual(listed.commits.map((entry) => entry.subject), ["fix: gitignore and product without test"]);
  } finally { rmSync(r.root, { recursive: true, force: true }); }
});

// C68 D13 (T20, AC-146 closest criterion): the close names every dispatch whose note says `testFirstBriefed: yes` without `testFirstEvidence: attested`: a warning, never a refusal.
test("C68-D13 T20: a dispatch briefed test-first without attested RED evidence is listed as a warning; attested, not briefed, unmarked and other-feature dispatches are not", async () => {
  const { testFirstBriefedWithoutEvidence } = await import("../lib/finish-feature-close-messages.mjs");
  const note = (status, briefed) => `Dispatch completed. testFirstEvidence: ${status} (self-attested; evidence file existence only, the order of events was not observed). testFirstBriefed: ${briefed ? "yes" : "no"}.${briefed && status !== "attested" ? " No RED evidence attested for a briefed test-first dispatch (a Critic rubric point, never a gate)." : ""}`;
  const entry = (taskId, text) => ({ record: { taskId, log: [{ phase: "implement", toolUseCount: 3 }, ...(text === null ? [] : [{ phase: "close", toolUseCount: 9, note: text }])] }, source: null });
  const records = [
    entry("T-ABSENT", "Dispatch completed. testFirstEvidence: absent (the return carried no testFirst block). testFirstBriefed: yes. No RED evidence attested for a briefed test-first dispatch (a Critic rubric point, never a gate)."),
    entry("T-HARNESS", note("red-harness-error", true)),
    entry("T-ATTESTED", note("attested", true)),
    entry("T-NOT-BRIEFED", note("absent", false)),
    entry("T-OLD", "Dispatch completed. testFirstEvidence: absent (the return carried no testFirst block)."),
    entry("T-NO-NOTE", null),
    entry("T-OTHER-FEATURE", note("absent", true)),
  ];
  const briefings = new Map([["T-OTHER-FEATURE", [{ itemId: "other-feature.item-1", sha256: "a".repeat(64) }]], ["T-ABSENT", [{ itemId: "shop-demo.item-1", sha256: "b".repeat(64) }]]]);
  const listed = testFirstBriefedWithoutEvidence({ root: "unused", featureId: "shop-demo", readInputs: () => ({ records, briefings }) });
  assert.equal(listed?.status, "listed", JSON.stringify(listed));
  assert.deepEqual(listed.dispatches, ["T-ABSENT", "T-HARNESS"]);
  assert.match(listed.notice, /Warning/u); assert.match(listed.notice, /T-ABSENT/u); assert.match(listed.notice, /T-HARNESS/u); assert.match(listed.notice, /Nothing is refused/u);
  assert.doesNotMatch(listed.notice, /T-ATTESTED|T-NOT-BRIEFED|T-OLD|T-NO-NOTE|T-OTHER-FEATURE/u);
  assert.equal(testFirstBriefedWithoutEvidence({ root: "unused", featureId: "shop-demo", readInputs: () => ({ records: [entry("T-OK", note("attested", true))], briefings: new Map() }) }), null, "nothing to list: nothing is claimed");
  assert.equal(testFirstBriefedWithoutEvidence({ root: "unused", featureId: "shop-demo", readInputs: () => { throw new Error("unreadable"); } }), null, "an unreadable source never stops the close");
  const many = Array.from({ length: 12 }, (_, index) => entry(`T-M${String(index).padStart(2, "0")}`, note("absent", true)));
  const capped = testFirstBriefedWithoutEvidence({ root: "unused", featureId: "shop-demo", readInputs: () => ({ records: many, briefings: new Map() }) });
  assert.equal(capped.dispatches.length, 12); assert.match(capped.notice, /; \.\.\./u, "a long list is cut in the sentence, not in the field");
});

test("C68-D13 T20: real dispatch record files (no injected inputs) keep their log notes through the close's own reader", async () => {
  const { testFirstBriefedWithoutEvidence } = await import("../lib/finish-feature-close-messages.mjs");
  const { CRITIC_SKIP_SCHEMA, CRITIC_TRIGGER_INPUT_SCHEMA } = await import("../lib/critic-skip-decision.mjs");
  const trigger = { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } };
  const record = (taskId, note) => ({ schema: "pipeline.dispatch-record.v3", taskId, agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium", rulesetSha: "0.6.2+local",
    dispatcher: "Elephant", candidateCommit: "b".repeat(40), resultSha256: "d".repeat(64), outcome: "completed", commits: ["b".repeat(40)], log: [{ phase: "done", toolUseCount: 4, note }],
    report: { text: "Done.", changedFiles: ["src/x.mjs"] }, criticSkip: { schema: CRITIC_SKIP_SCHEMA, trigger: { ...trigger, rigorLevel: 0 }, appliedRow: "T5", reason: "fast path" } });
  const root = mkdtempSync(join(tmpdir(), "c68-d13-t20-"));
  try {
    mkdirSync(join(root, "evidence"), { recursive: true }); mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "evidence", "dispatch-record-T-REAL-OPEN.json"), `${JSON.stringify(record("T-REAL-OPEN", "testFirstEvidence: absent (the return carried no testFirst block). testFirstBriefed: yes."))}\n`);
    writeFileSync(join(root, "evidence", "dispatch-record-T-REAL-OK.json"), `${JSON.stringify(record("T-REAL-OK", "testFirstEvidence: attested (self-attested; evidence file existence only, the order of events was not observed). testFirstBriefed: yes."))}\n`);
    const listed = testFirstBriefedWithoutEvidence({ root, featureId: "shop-demo" });
    assert.deepEqual(listed?.dispatches, ["T-REAL-OPEN"], JSON.stringify(listed));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C68-D13 T20: the one-shot close carries the warning in its result and message, and no refusal path reads it", () => {
  const source = readFileSync(fileURLToPath(new URL("./finish-feature.mjs", import.meta.url)), "utf8");
  assert.match(source, /testFirstBriefedWithoutEvidence\(\{ root, featureId: closedFeatureId/u);
  assert.match(source, /\.\.\.\(testFirstOpen === null \? \{\} : \{ testFirstOpen \}\)/u);
  assert.match(source, /\$\{testFirstOpen === null \? "" : ` \$\{testFirstOpen\.notice\}`\}/u);
  assert.doesNotMatch(source, /testFirstOpen[^;\n]*(?:refuse|return Object\.freeze\(\{ status: "refused")/u);
});

test("C67-TD T22: writeReleasedRoundsRecord returns the path it wrote, and null when no round was released", async () => {
  const { writeReleasedRoundsRecord } = await import("../lib/finish-feature-close-messages.mjs");
  const r = c67Repo();
  const writeRepoJson = (root, path, value) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), `${JSON.stringify(value)}\n`); return path; };
  try {
    r.commit({ "a.txt": "a\n" }, "init");
    assert.equal(writeReleasedRoundsRecord({ root: r.root, evidenceDir: "specs/shop-demo/evidence", featureId: "shop-demo", writeRepoJson }), null);
    const packetId = "0123456789abcdef0123456789abcdef";
    const released = join(r.root, ".git", "agent-pipeline", "critic-packets", "released");
    mkdirSync(join(released, packetId), { recursive: true });
    writeFileSync(join(released, "audit.jsonl"), `${JSON.stringify({ packetId, phaseBefore: "x", reason: "superseded", releasedAt: "2026-11-27T00:00:00Z" })}\n`);
    writeFileSync(join(released, packetId, "packet.json"), JSON.stringify({ request: { specPath: "specs/shop-demo/spec.md" }, candidate: { commit: "a".repeat(40), base: null } }));
    const path = writeReleasedRoundsRecord({ root: r.root, evidenceDir: "specs/shop-demo/evidence", featureId: "shop-demo", writeRepoJson });
    assert.equal(path, "specs/shop-demo/evidence/critic/released-rounds.json");
    assert.equal(JSON.parse(readFileSync(join(r.root, path), "utf8")).rounds[0].packetId, packetId);
  } finally { rmSync(r.root, { recursive: true, force: true }); }
});

test("C67-TD T29: --open-checks survive the close as tracked backlog items in the one close commit and as open entries in the handover", () => {
  const f = oneShotFixture(); mkdirSync(join(f.root, "docs"), { recursive: true }); writeFileSync(join(f.root, "docs/state.md"), "# State\n");
  try {
    const result = oneShotClose({ ...f.input, openChecks: ["real-device check of the tile grid"] }, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    const items = result.commit.paths.filter((path) => path.startsWith("backlog/items/"));
    assert.equal(items.length, 1, `one item for the named check (the standing check is not listed): ${result.commit.paths}`);
    assert.match(items[0], /-open-minor-ochk-feature-abc-/u);
    assert.ok(readFileSync(join(f.root, items[0]), "utf8").includes("real-device check of the tile grid"));
    assert.match(readFileSync(join(f.root, "docs/state.md"), "utf8"), /OCHK-feature-abc-[a-f0-9]{8} \(feature feature-abc open check\): real-device check of the tile grid/u);
    assert.match(result.openMinors, /1 open/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C66-CM F28: the close writes one backlog item per open minor into the one close commit (directory created), and keeps the handover section", () => {
  const verdict = { verdict: { findings: [{ severity: "minor", gap: "a small gap" }, { severity: "major", gap: "not a minor" }, { severity: "minor", gap: "another small gap" }] } };
  const f = oneShotFixture(); mkdirSync(join(f.root, "docs"), { recursive: true }); writeFileSync(join(f.root, "docs/state.md"), "# State\n");
  try {
    assert.equal(existsSync(join(f.root, "backlog")), false);
    const result = oneShotClose(f.input, { runCommand: f.runner, readConsumedCandidateResultFn: () => ({ result: verdict }) });
    assert.equal(result.status, "commit-required");
    const items = result.commit.paths.filter((path) => path.startsWith("backlog/items/"));
    assert.equal(items.length, 2, `the commit carries one item per minor: ${result.commit.paths}`);
    assert.ok(items.every((path) => /-open-minor-crf-/u.test(path)));
    const texts = items.map((path) => readFileSync(join(f.root, path), "utf8")).join("\n");
    assert.ok(texts.includes("a small gap") && texts.includes("another small gap") && !texts.includes("not a minor"));
    assert.ok(texts.includes(`specs/feature-abc/evidence/critic/${f.packetId}/report.md`), "links the Critic report path");
    assert.match(readFileSync(join(f.root, "docs/state.md"), "utf8"), /## Open minor findings/u, "the handover section stays");
    assert.match(result.openMinors, /2 open/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C68 D1 (two signatures at the end; AC-264 is the closest existing accepted criterion, Spec unchanged): the acceptance names a reduced-assurance Critic disposition, in its card and in its signed binding ----
// Written from the PO decision (docs/adr/draft-two-signatures-at-the-end.md, Decision 3 and 4) before the producer existed. No separate acknowledgement signature is asked any more.
const D1_DISPOSITION = Object.freeze({ schema: "pipeline.close-critic-disposition.v1", packetId: "1".repeat(32), criticReceiptSha256: "a".repeat(64), route: "caller-authored", independence: "caller-authored-fallback", reason: "no-source-return", reviewPass: true, openFindings: 0 });
const D1_CANDIDATE = Object.freeze({ commit: "a".repeat(40), tree: "b".repeat(40) });
const D1_REQUEST_BASE = Object.freeze({ featureId: "feature-abc", candidate: D1_CANDIDATE, criticCourseKey: null, openChecks: [STANDING_CHECK], startedNote: null });

test("C68-D1 SIG: an acceptance request without a disposition keeps the keys and the subject digest it always had, so an older signed acceptance still verifies; a disposition adds one key and changes the digest", () => {
  const plain = d1CreateRequest(D1_REQUEST_BASE);
  assert.deepEqual(Object.keys(plain), ["schema", "intentSha256", "approvalIntent", "featureId", "criticCourseKey", "openChecks", "startedNote", "candidate"]);
  const oldSubject = createHash("sha256").update(canonical({ schema: "pipeline.feature-acceptance-request.v1", featureId: "feature-abc", criticCourseKey: null, openChecks: [STANDING_CHECK], startedNote: null })).digest("hex");
  const oldIntent = createPoApprovalIntent({ kind: "feature-acceptance", featureId: "feature-abc", planSha256: oldSubject, specSha256: oldSubject, candidate: D1_CANDIDATE, policyRevision: "feature-acceptance-1", subjectSha256: oldSubject, decision: "accept-feature" });
  assert.equal(plain.intentSha256, oldIntent.sha256, "the intent digest of a request without a disposition is the one the earlier plugin computed");
  assert.equal(d1CreateRequest({ ...D1_REQUEST_BASE, criticDisposition: null }).intentSha256, plain.intentSha256, "an explicit null is the same request");
  const named = d1CreateRequest({ ...D1_REQUEST_BASE, criticDisposition: D1_DISPOSITION });
  assert.deepEqual(named.criticDisposition, D1_DISPOSITION, "the binding carries the disposition");
  assert.notEqual(named.intentSha256, plain.intentSha256, "the signature covers the disposition");
  assert.equal(d1CreateRequest({ ...D1_REQUEST_BASE, criticDisposition: { ...D1_DISPOSITION, route: "somewhere-else" } }), null, "a disposition outside the closed shape builds no request");
  assert.equal(d1CreateRequest({ ...D1_REQUEST_BASE, criticDisposition: { ...D1_DISPOSITION, extra: 1 } }), null);
});

test("C68-D1 SIG: the signer is shown the disposition (round, route, reason, open findings) and a request whose disposition was changed after it was written describes nothing", () => {
  const named = d1CreateRequest({ ...D1_REQUEST_BASE, criticDisposition: D1_DISPOSITION });
  const described = describeFeatureAcceptanceRequest(named, named.intentSha256);
  assert.notEqual(described, null);
  const text = described.lines.join("\n");
  assert.match(text, /Critic round: 1{32}/u); assert.match(text, /Critic route: caller-authored/u); assert.match(text, /assurance is reduced because/u); assert.match(text, /open findings: 0/u);
  assert.equal(describeFeatureAcceptanceRequest({ ...named, criticDisposition: { ...D1_DISPOSITION, openFindings: 3 } }, named.intentSha256), null, "a changed disposition no longer re-derives to the signed digest");
  assert.equal(describeFeatureAcceptanceRequest({ ...named, criticDisposition: undefined }, named.intentSha256), null, "a dropped disposition no longer re-derives either");
  assert.doesNotMatch(describeFeatureAcceptanceRequest(d1CreateRequest(D1_REQUEST_BASE), d1CreateRequest(D1_REQUEST_BASE).intentSha256).lines.join("\n"), /Critic route/u, "a full native Critic adds no text");
});

test("C68-D1 SIG: signature mode with a caller-authored Critic: the card and the request name the disposition, the signed record keeps it, a rerun finds the acceptance, and another disposition asks again", () => {
  const f = signatureFixture();
  try {
    const deps = (disposition) => ({ runCommand: f.runner, criticDispositionFn: () => disposition });
    const asked = oneShotClose(f.input, deps(D1_DISPOSITION));
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 400));
    const requestPath = requestPathOf(asked.stop);
    const request = JSON.parse(readFileSync(join(f.root, requestPath), "utf8"));
    assert.deepEqual(request.criticDisposition, D1_DISPOSITION, "the request file binds the disposition");
    assert.match(asked.signaturePurpose.text, /caller-authored/u, "the purpose text names the route");
    assert.match(asked.signaturePurpose.text, /1{32}/u, "the purpose text names the round");
    assert.match(asked.signaturePurpose.text, /reduced/u);
    assert.match(asked.stop.reason, /caller-authored/u, "the stop reason says what the signature accepts");
    const signed = signAcceptance(f, requestPath);
    const passed = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, deps(D1_DISPOSITION));
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 500));
    assert.deepEqual(readAcceptanceRecord(f.root, "feature-abc").criticDisposition, D1_DISPOSITION, "the record keeps the disposition next to the acceptance");
    assert.deepEqual(JSON.parse(readFileSync(join(f.root, SIG_REQUEST_EVIDENCE), "utf8")).criticDisposition, D1_DISPOSITION, "the tracked copy of the request binds it");
    rewindClose(f);
    const again = oneShotClose(f.input, deps(D1_DISPOSITION));
    assert.equal(again.status, "commit-required", "the rerun finds the signed acceptance of this very disposition");
    rewindClose(f, { onlyOwn: true });
    const other = oneShotClose(f.input, deps({ ...D1_DISPOSITION, packetId: "2".repeat(32) }));
    assert.equal(other.stop?.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", "an acceptance of another Critic round does not cover this one: it asks again");
    assert.notEqual(requestPathOf(other.stop), requestPath);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C68-D1 SIG: a full native isolated Critic adds nothing to the request or the card; the request is the one signed before", () => {
  const f = signatureFixture();
  try {
    const asked = oneShotClose(f.input, { runCommand: f.runner, criticDispositionFn: () => null });
    const request = JSON.parse(readFileSync(join(f.root, requestPathOf(asked.stop)), "utf8"));
    assert.equal(Object.hasOwn(request, "criticDisposition"), false);
    assert.doesNotMatch(asked.signaturePurpose.text, /caller-authored|reduced/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C68-D1 SIG: chat mode names the disposition in the question and records it with the answer; an answer recorded for another disposition asks again", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const deps = (disposition) => ({ runCommand: f.runner, criticDispositionFn: () => disposition });
    const asked = oneShotClose(f.input, deps(D1_DISPOSITION));
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(asked).slice(0, 300));
    assert.match(asked.stop.reason, /caller-authored/u); assert.match(asked.stop.reason, /1{32}/u);
    const accepted = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, deps(D1_DISPOSITION));
    assert.equal(accepted.status, "commit-required", JSON.stringify(accepted).slice(0, 400));
    assert.deepEqual(readAcceptanceRecord(f.root, "feature-abc").criticDisposition, D1_DISPOSITION);
    rewindClose(f);
    const other = oneShotClose(f.input, deps({ ...D1_DISPOSITION, openFindings: 2 }));
    assert.equal(other.stop?.code, "ONESHOT-ACCEPTANCE-REQUIRED", "a record of another disposition is not this acceptance");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C70 Z (T1 S3; ADR-0056 addendum 2026-11-28; AC-264 is the closest existing accepted criterion, Spec unchanged): at the acceptance stop the close offers ONE signature that is a product acceptance first and carries the delivery push ----
import { authorizeRecordedPush } from "../lib/critical-action-authorization.mjs";
import * as mgLib from "../lib/close-acceptance-record.mjs";
const describeMergedAcceptanceRequest = (...args) => mgLib.describeMergedAcceptanceRequest(...args); const verifyMergedPushRequest = (...args) => mgLib.verifyMergedPushRequest(...args);
const MG_PURPOSE_EN = "Signing means: I tested this result and accept it, and it may be pushed.";
const MG_NOTE = "started with npm start, the sign-in screen showed";
const MG_NOW = "2026-11-29T08:00:00.000Z"; const MG_EXPIRES = "2026-11-29T20:00:00.000Z";
const mergedRequestPathOf = (stop) => /(scratch\/acceptance-push-request-[a-f0-9]{16}\.json)/u.exec(stop?.repair ?? "")?.[1];
const MG_SPEC = "# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN a user signs in, the system SHALL show the dashboard. | tests/a.test.mjs |\n| AC-2 | WHEN a user signs out, the system SHALL return to the sign-in screen. | tests/a.test.mjs |\n";
const MG_README = "# App\n\n## How to start\n\nRun `npm start` and open the sign-in screen.\n";
// A signature-mode repository whose push target is settled: a remote, the branch's upstream, a remote-tracked calibration, the push threat model and the README and Spec committed.
function mergedFixture({ upstream = true, threatModel = true, repositoryMode = null } = {}) {
  const f = signatureFixture();
  const branch = f.git("symbolic-ref", "--short", "HEAD").trim();
  if (upstream) { f.git("remote", "add", "origin", "https://example.invalid/repo.git"); f.git("config", `branch.${branch}.remote`, "origin"); f.git("config", `branch.${branch}.merge`, "refs/heads/main"); }
  mkdirSync(join(f.root, "project"), { recursive: true });
  if (threatModel) writeFileSync(join(f.root, "project/push-threat-model.md"), "# Push threat model\n\nReviewed by the PO.\n");
  if (repositoryMode !== null) writeFileSync(join(f.root, "project/pipeline.json"), `${JSON.stringify({ repositoryMode })}\n`);
  writeFileSync(join(f.root, "README.md"), MG_README); writeFileSync(join(f.root, "specs/feature-abc/prd.md"), "# PRD\n"); writeFileSync(join(f.root, "specs/feature-abc/spec.md"), MG_SPEC);
  const state = JSON.parse(readFileSync(join(f.root, STATE_PATH), "utf8")); state.activeFeature = { id: "feature-abc", planPath: "specs/feature-abc/prd.md" }; writeFileSync(join(f.root, STATE_PATH), `${JSON.stringify(state)}\n`);
  f.git("add", "-A"); f.git("commit", "-q", "-m", "merged fixture: settled push target, README, Spec");
  return f;
}
const mergedDeps = (f, extra = {}) => ({ runCommand: f.runner, nowFn: () => MG_NOW, ...extra });
const mergedInput = (f, extra = {}) => ({ ...f.input, startedNote: MG_NOTE, openChecks: ["a manual check of the sign-in screen"], ...extra });

test("C70-Z-F1: a feature close in merged-eligible state offers ONE signature: a merged request that is a product acceptance first, with the purpose line and the test list", () => {
  const f = mergedFixture();
  try {
    const head = headOf(f); const tree = f.git("rev-parse", "HEAD^{tree}").trim();
    const asked = oneShotClose(mergedInput(f), mergedDeps(f));
    assert.deepEqual({ status: asked.status, stage: asked.stage, code: asked.stop.code }, { status: "stopped", stage: "acceptance", code: "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED" }, JSON.stringify(asked).slice(0, 400));
    const requestPath = mergedRequestPathOf(asked.stop); assert.ok(requestPath, `a merged request path is printed: ${asked.stop.repair}`);
    const request = JSON.parse(readFileSync(join(f.root, requestPath), "utf8"));
    assert.equal(request.schema, "pipeline.feature-acceptance-push-request.v1"); assert.equal(requestPath, `scratch/acceptance-push-request-${request.intentSha256.slice(0, 16)}.json`);
    assert.deepEqual(request.candidate, { commit: head, tree });
    assert.deepEqual({ remote: request.subject.remote, destination: request.subject.destination, source: request.subject.sourceCommit }, { remote: "origin", destination: "refs/heads/main", source: head });
    assert.deepEqual(request.subject.threatModel, { path: "project/push-threat-model.md", sha256: fileHash(f, "project/push-threat-model.md") });
    assert.deepEqual(request.subject.followUp, { rule: "close-own-paths.v1", featureId: "feature-abc", maxCommits: 3 });
    assert.equal(request.action.expiresAt, MG_EXPIRES, "12 hours from the signature");
    const acceptance = request.subject.acceptance;
    assert.deepEqual(acceptance.start, { path: "README.md", sha256: fileHash(f, "README.md") }); assert.equal(acceptance.startedNote, MG_NOTE);
    assert.deepEqual(acceptance.criteria.ids, ["AC-1", "AC-2"]); assert.equal(acceptance.criteria.specSha256, fileHash(f, "specs/feature-abc/spec.md"));
    assert.ok(acceptance.openChecks.includes("a manual check of the sign-in screen") && acceptance.openChecks.includes(STANDING_CHECK));
    assert.equal(request.approvalIntent.value.planSha256, fileHash(f, "specs/feature-abc/prd.md"), "the plan and spec digests are the closed-feature projection at the candidate"); assert.equal(request.approvalIntent.value.specSha256, fileHash(f, "specs/feature-abc/spec.md"));
    assert.notEqual(describeMergedAcceptanceRequest(request, request.intentSha256), null, "the signing script can describe exactly this request");
    assert.equal(asked.signaturePurpose.kind, "feature-acceptance-push"); assert.equal(asked.signaturePurpose.approves, MG_PURPOSE_EN); assert.doesNotMatch(asked.signaturePurpose.text, /approves no push/u);
    assert.ok(Array.isArray(asked.testList) && asked.testList.length > 0, "the test list the agent must show is part of the result");
    const shown = asked.testList.join("\n");
    for (const token of ["README.md", "AC-1", "AC-2", "a manual check of the sign-in screen", STANDING_CHECK, MG_NOTE]) assert.ok(shown.includes(token), `the test list shows: ${token}`);
    assert.ok(asked.stop.reason.indexOf("accept") >= 0 && asked.stop.reason.indexOf("accept") < asked.stop.reason.indexOf("push"), `acceptance comes first: ${asked.stop.reason}`);
    assert.match(asked.stop.repair, /test list/u, "the repair tells the agent to show the test list before the wait");
    assert.equal(asked.awaitSignature?.proofPath, requestPath.replace("request", "proof")); assert.equal(asked.acceptanceRequest, requestPath);
    assert.equal(asked.poCommand, poSignBlockOf(f, requestPath, "PO tests, accepts and signs"), "the one signing step, as the shared copy-safe block");
    nothingRecorded(f);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C70-Z-F2: every missing precondition keeps today's two signatures: a local-only calibration, no settled push target and an uncommitted threat model each offer the plain feature-acceptance request", () => {
  for (const [what, options] of [["local-only calibration", { repositoryMode: "local-only" }], ["no upstream", { upstream: false }], ["threat model not committed", { threatModel: false }]]) {
    const f = mergedFixture(options);
    try {
      const asked = oneShotClose(mergedInput(f), mergedDeps(f));
      assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", `${what}: ${JSON.stringify(asked).slice(0, 300)}`);
      const requestPath = requestPathOf(asked.stop); assert.ok(requestPath, `${what}: the plain acceptance request path`);
      assert.equal(JSON.parse(readFileSync(join(f.root, requestPath), "utf8")).schema, "pipeline.feature-acceptance-request.v1", what);
      assert.equal(asked.signaturePurpose.kind, "feature-acceptance", what); assert.equal(asked.testList, undefined, what); assert.equal(mergedRequestPathOf(asked.stop), undefined, what);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
  const chat = oneShotFixture({ acceptance: false });
  try { assert.equal(oneShotClose(chat.input, { runCommand: chat.runner }).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED", "chat mode never offers the merged signature"); } finally { rmSync(chat.root, { recursive: true, force: true }); }
});

function signMerged(f, requestPath, options = {}) { return signAcceptance(f, requestPath, options); }
test("C70-Z-F3: the merged proof is the acceptance: the close records it with the merged intent digest, keeps request and proof in evidence, and a rerun hours later keeps the signed expiry", () => {
  const f = mergedFixture();
  try {
    const head = headOf(f);
    const asked = oneShotClose(mergedInput(f), mergedDeps(f)); const requestPath = mergedRequestPathOf(asked.stop);
    const signed = signMerged(f, requestPath);
    const passed = oneShotClose({ ...mergedInput(f), acceptanceProof: signed.proofPath }, mergedDeps(f, { nowFn: () => "2026-11-29T21:30:00.000Z" }));
    assert.equal(passed.status, "commit-required", `the acceptance verifies after the push window: ${JSON.stringify(passed).slice(0, 500)}`);
    const record = readAcceptanceRecord(f.root, "feature-abc"); const intent16 = signed.request.intentSha256.slice(0, 16);
    assert.deepEqual({ candidate: record.candidate, basis: record.basis, key: record.signature.keyReference, intent: record.signature.intent, answer: record.answer }, { candidate: head, basis: "signature", key: "po-key", intent: intent16, answer: `accepted by signature (intent ${intent16})` });
    assert.ok(record.openChecks.includes("a manual check of the sign-in screen") && record.openChecks.includes(STANDING_CHECK), JSON.stringify(record.openChecks));
    assert.deepEqual(JSON.parse(readFileSync(join(f.root, SIG_REQUEST_EVIDENCE), "utf8")), signed.request, "the tracked copy of the merged request");
    assert.deepEqual(JSON.parse(readFileSync(join(f.root, SIG_PROOF_EVIDENCE), "utf8")), signed.proof);
    for (const path of [ACCEPTANCE_FILE, SIG_REQUEST_EVIDENCE, SIG_PROOF_EVIDENCE]) assert.ok(passed.commit.paths.includes(path), `${path} travels in the one close commit`);
    const stored = () => ({ record: fileHash(f, ACCEPTANCE_FILE), request: fileHash(f, SIG_REQUEST_EVIDENCE), proof: fileHash(f, SIG_PROOF_EVIDENCE) }); const before = stored();
    rewindClose(f, { onlyOwn: true });
    const again = oneShotClose(mergedInput(f), mergedDeps(f, { nowFn: () => "2026-11-30T09:00:00.000Z" }));
    assert.equal(again.status, "commit-required", JSON.stringify(again).slice(0, 400)); assert.deepEqual(stored(), before, "a rerun without the proof finds the merged acceptance again, byte for byte");
    assert.deepEqual(forbidden(f.calls), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C70-Z-F4: a merged proof for another request (changed open checks or note) is ACCEPTANCE-PROOF-STALE with a fresh merged request; an untrusted key is refused with its own code; nothing is recorded", () => {
  const f = mergedFixture();
  try {
    const asked = oneShotClose(mergedInput(f), mergedDeps(f)); const requestPath = mergedRequestPathOf(asked.stop); const signed = signMerged(f, requestPath);
    const stale = oneShotClose({ ...mergedInput(f, { openChecks: ["another check"] }), acceptanceProof: signed.proofPath }, mergedDeps(f));
    assert.equal(stale.stop.code, "ACCEPTANCE-PROOF-STALE", JSON.stringify(stale).slice(0, 300)); assert.ok(mergedRequestPathOf(stale.stop) !== undefined && mergedRequestPathOf(stale.stop) !== requestPath, "a fresh merged request is written");
    nothingRecorded(f);
    const other = generateKeyPairSync("ed25519"); const wrong = signMerged(f, requestPath, { key: other.privateKey, reference: "other-key", pem: other.publicKey.export({ type: "spki", format: "pem" }) });
    const refused = oneShotClose({ ...mergedInput(f), acceptanceProof: wrong.proofPath }, mergedDeps(f));
    assert.equal(refused.stop.code, "ACCEPTANCE-PROOF-KEY-UNTRUSTED", JSON.stringify(refused).slice(0, 300)); nothingRecorded(f);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C70-Z-F5: round trip: the record approve-push writes from the merged evidence is accepted by the push reader (signature and rebuilt subject verify; the follow-up rule is reached), forCommit A and deliveryTip H", () => {
  const f = mergedFixture();
  try {
    const A = headOf(f); const treeA = f.git("rev-parse", "HEAD^{tree}").trim();
    const asked = oneShotClose(mergedInput(f), mergedDeps(f)); const signed = signMerged(f, mergedRequestPathOf(asked.stop));
    assert.equal(oneShotClose({ ...mergedInput(f), acceptanceProof: signed.proofPath }, mergedDeps(f)).status, "commit-required");
    f.git("add", "--", "specs/feature-abc"); f.git("commit", "-q", "-m", "chore(close): close feature feature-abc");
    const H = headOf(f);
    const trustAnchors = [{ keyReference: "po-key", publicKeySha256: createHash("sha256").update(f.pem).digest("hex") }];
    const threatModel = { path: "project/push-threat-model.md", sha256: fileHash(f, "project/push-threat-model.md") };
    const common = { root: f.root, featureId: "feature-abc", headCommit: H, remote: "origin", destination: "refs/heads/main", threatModel, trustAnchors };
    const merged = verifyMergedPushRequest({ ...common, now: "2026-11-29T10:00:00.000Z" });
    assert.equal(merged.ok, true, JSON.stringify(merged)); assert.deepEqual({ forCommit: merged.forCommit, deliveryTip: merged.deliveryTip }, { forCommit: A, deliveryTip: H });
    assert.deepEqual(merged.followUp, { rule: "close-own-paths.v1", featureId: "feature-abc", maxCommits: 3 }); assert.equal(merged.acceptance.featureId, "feature-abc");
    assert.equal(merged.criticalProof.intentSha256, signed.request.intentSha256);
    for (const [what, patch, code] of [["another remote", { remote: "elsewhere" }, "MERGED-PUSH-BINDING-MISMATCH"], ["another destination", { destination: "refs/heads/other" }, "MERGED-PUSH-BINDING-MISMATCH"], ["a changed threat model", { threatModel: { ...threatModel, sha256: "9".repeat(64) } }, "MERGED-PUSH-THREAT-MODEL"], ["another feature", { featureId: "feature-xyz" }, "MERGED-PUSH-REQUEST-UNREADABLE"], ["no trust anchor", { trustAnchors: [] }, "ACCEPTANCE-NO-TRUST-ANCHOR"]]) {
      const refused = verifyMergedPushRequest({ ...common, ...patch, now: "2026-11-29T10:00:00.000Z" }); assert.deepEqual([refused.ok, refused.code], [false, code], what);
    }
    assert.deepEqual(verifyMergedPushRequest({ ...common, now: "2026-11-29T21:00:00.000Z" }), { ok: false, code: "MERGED-PUSH-EXPIRED" }, "past the signed expiry no push is approved");
    const approval = { approvedBy: "PO", approvedAt: "2026-11-29T10:00:00.000Z", forCommit: merged.forCommit, deliveryTip: merged.deliveryTip, criticalProof: merged.criticalProof, remote: "origin", destination: "refs/heads/main", threatModel, acceptance: merged.acceptance, followUp: merged.followUp };
    const state = { schema: "pipeline.state.v0", closedFeatures: [{ id: "feature-abc", planPath: "specs/feature-abc/prd.md", forCommit: A, closedAt: "2026-11-29T09:30:00.000Z" }], pushApproval: { lastApproved: approval }, criticalProofConsumption: [{ proofSha256: merged.criticalProof.proofSha256, kind: "push", consumedAt: "2026-11-29T10:00:00.000Z" }] };
    const read = authorizeRecordedPush({ projectDir: f.root, state, candidate: { commit: H, tree: f.git("rev-parse", "HEAD^{tree}").trim() }, remote: "origin", destination: "refs/heads/main", now: "2026-11-29T10:05:00.000Z", remoteTip: null });
    assert.notEqual(read.code, "PUSH-PROOF-SUBJECT-MISMATCH", JSON.stringify(read)); assert.notEqual(read.code, "PUSH-PROOF-INTENT-MISMATCH", JSON.stringify(read)); assert.notEqual(read.code, "PUSH-PROOF-SIGNATURE-MISMATCH", JSON.stringify(read));
    assert.equal(read.followUp?.code, "ACCEPTED-FOLLOWUP-FINAL-VERIFICATION", `the signature and the rebuilt subject verified, the closed rule admitted every path, only the green final verification is missing: ${JSON.stringify(read)}`);
    assert.equal(treeA.length > 0, true);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C71 A (closest accepted criterion AC-264; Claude Code Windows greenfield W5, W7, W15) ----
// W5: the candidate Verify leaves the security record (the v2 envelope and its verdict) in evidence/; the close hands it to the audit bundle through the audit request, also on the rerun that reuses the Verify.
const SECURITY_ENVELOPE_PATH = "evidence/security-latest.v2.json"; const SECURITY_VERDICT_PATH = "evidence/security-latest.v2.verdict.json";
function withVerifySecurityRecord(f) {
  return (executable, argv) => {
    const result = f.runner(executable, argv);
    if (String(argv?.[0]).endsWith("verify-evidence-producer.mjs") && result.status === 0) {
      mkdirSync(join(f.root, "evidence"), { recursive: true });
      writeFileSync(join(f.root, SECURITY_ENVELOPE_PATH), `${JSON.stringify({ schema: "pipeline.security-evidence.v2", input: { commit: f.git("rev-parse", "HEAD").trim(), tree: f.git("rev-parse", "HEAD^{tree}").trim() } })}\n`);
      writeFileSync(join(f.root, SECURITY_VERDICT_PATH), `${JSON.stringify({ schema: "pipeline.security-verdict.v2", verdict: { blocking: false } })}\n`);
    }
    return result;
  };
}
const auditRequestOf = (f) => JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), "utf8"));
test("C71 A W5: the audit request names the Verify security record, also when the rerun rolls the earlier outputs back and reuses the Verify", () => {
  const single = oneShotFixture();
  try {
    assert.equal(oneShotClose(single.input, { runCommand: withVerifySecurityRecord(single) }).status, "commit-required");
    assert.equal(auditRequestOf(single).evidence.securityRecordPath, SECURITY_ENVELOPE_PATH, "the one-call close names the record its Verify left");
  } finally { rmSync(single.root, { recursive: true, force: true }); }
  const f = oneShotFixture({ acceptance: false });
  try {
    const seen = []; const deps = { runCommand: withVerifySecurityRecord(f), readCriticVerifyLifecycleFn: receiptReader(f, seen) };
    assert.equal(oneShotClose(f.input, deps).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    const bytes = { envelope: readFileSync(join(f.root, SECURITY_ENVELOPE_PATH), "utf8"), verdict: readFileSync(join(f.root, SECURITY_VERDICT_PATH), "utf8") };
    const result = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, deps);
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    assert.ok(result.stages.includes("discard-own-leftovers") && result.stages.includes("verify-candidate-reused"), JSON.stringify(result.stages));
    assert.equal(verifyRuns(f), 1, "the Verify of the asking call was reused");
    assert.equal(auditRequestOf(f).evidence.securityRecordPath, SECURITY_ENVELOPE_PATH, "the record the rollback removed is the one the reused Verify produced: it is put back and named");
    assert.deepEqual({ envelope: readFileSync(join(f.root, SECURITY_ENVELOPE_PATH), "utf8"), verdict: readFileSync(join(f.root, SECURITY_VERDICT_PATH), "utf8") }, bytes, "byte for byte");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const none = oneShotFixture();
  try {
    assert.equal(oneShotClose(none.input, { runCommand: none.runner }).status, "commit-required");
    // Changed after the first GREEN with a written justification (AC-264, W5 "never silent"): a Verify that left no record is still named, so the bundle prints the typed gap `security-record: gap (UNREADABLE)` instead of saying nothing about security.
    assert.equal(auditRequestOf(none).evidence.securityRecordPath, SECURITY_ENVELOPE_PATH, "the request names the record even when the Verify left none: the bundle then carries a typed gap, not silence");
    assert.equal(existsSync(join(none.root, SECURITY_ENVELOPE_PATH)), false);
  } finally { rmSync(none.root, { recursive: true, force: true }); }
});

// W7: the Critic exports (critic/), the released-rounds record and gate-changes.json an earlier call of the close left untracked are the close's own outputs, and the bundle and the one close commit read them.
// The rollback that clears the tree for the candidate Verify therefore keeps their bytes and puts them back; it never deletes what a reader reads.
test("C71 A W7: untracked critic/ exports and gate-changes.json of an earlier call no longer stop the leftover rollback, and they are kept and carried by the close commit", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const seen = []; const deps = { runCommand: f.runner, readCriticVerifyLifecycleFn: receiptReader(f, seen) };
    assert.equal(oneShotClose(f.input, deps).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    const dir = "specs/feature-abc/evidence"; const exported = "d".repeat(32);
    const kept = { [`${dir}/critic/${exported}/report.md`]: "# a round exported by an earlier call\n", [`${dir}/critic/released-rounds.json`]: `${JSON.stringify({ schema: "pipeline.critic-released-rounds.v1", featureId: "feature-abc", rounds: [] })}\n` };
    for (const [path, text] of Object.entries({ ...kept, [`${dir}/gate-changes.json`]: "{}\n" })) { mkdirSync(dirname(join(f.root, path)), { recursive: true }); writeFileSync(join(f.root, path), text); }
    const result = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, deps);
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    assert.ok(result.stages.includes("discard-own-leftovers"), `the earlier outputs no longer count as foreign dirt: ${JSON.stringify(result.stages)}`);
    for (const [path, text] of Object.entries(kept)) assert.equal(readFileSync(join(f.root, path), "utf8"), text, `${path} was kept byte for byte`);
    assert.equal(JSON.parse(readFileSync(join(f.root, `${dir}/gate-changes.json`), "utf8")).schema, "pipeline.gate-definition-changes.v1", "the record is written again by this call");
    assert.deepEqual(auditRequestOf(f).evidence.criticReports.find((entry) => entry.packetId === exported), { packetId: exported, path: `${dir}/critic/${exported}/report.md` }, "the bundle reads the kept export");
    for (const path of [...Object.keys(kept), `${dir}/gate-changes.json`]) assert.ok(result.commit.paths.includes(path), `${path} travels in the one close commit`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C71 A W7: a decline keeps the earlier critic/ exports where they are, and a tracked critic export is never rolled back", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    const dir = "specs/feature-abc/evidence"; const tracked = `${dir}/critic/${"b".repeat(32)}/report.md`; const untracked = `${dir}/critic/${"c".repeat(32)}/report.md`;
    mkdirSync(dirname(join(f.root, tracked)), { recursive: true }); writeFileSync(join(f.root, tracked), "# committed\n"); f.git("add", "-A"); f.git("commit", "-q", "-m", "chore: a committed export");
    const seen = []; const deps = { runCommand: f.runner, readCriticVerifyLifecycleFn: receiptReader(f, seen) };
    assert.equal(oneShotClose(f.input, deps).stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    writeFileSync(join(f.root, tracked), "# edited by a person\n"); mkdirSync(dirname(join(f.root, untracked)), { recursive: true }); writeFileSync(join(f.root, untracked), "# untracked export\n");
    const declined = oneShotClose({ ...f.input, humanDecline: "no" }, deps);
    assert.equal(declined.status, "declined", JSON.stringify(declined).slice(0, 300));
    assert.equal(readFileSync(join(f.root, tracked), "utf8"), "# edited by a person\n", "a modified tracked export is a person's work: never checked out");
    assert.equal(readFileSync(join(f.root, untracked), "utf8"), "# untracked export\n", "a decline deletes no export");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// W15: an ADR draft (docs/adr/draft-<slug>.md) with no accepted record is listed by path as an open check of the close result; a materialized or discarded draft is not; the close is never refused.
function adrDraft(root, slug, { status = "proposed" } = {}) {
  const adr = join(root, "docs/adr"); mkdirSync(adr, { recursive: true }); const markdown = `# ${slug}\n`;
  writeFileSync(join(adr, `draft-${slug}.md`), markdown);
  writeFileSync(join(adr, `draft-${slug}.json`), `${JSON.stringify({ schema: "pipeline.architecture-decision.v1", id: `draft-${slug}`, title: slug, status, digest: sha256Of(markdown), scope: "project", date: "2026-11-29" }, null, 2)}\n`);
  return markdown;
}
test("C71 A W15: closed-local lists every ADR draft without an accepted record by path, leaves materialized and discarded drafts out, and never refuses the close", () => {
  const f = closedLocalFixture();
  try {
    const clean = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(clean.status, "closed-local"); assert.equal(clean.adrDrafts, undefined, "no draft, no entry");
    adrDraft(f.root, "storage-strategy"); adrDraft(f.root, "auth-model"); adrDraft(f.root, "already-accepted"); const discarded = adrDraft(f.root, "not-wanted");
    writeFileSync(join(f.root, "docs/adr/0001-already-accepted.md"), "# 0001\n"); writeFileSync(join(f.root, "docs/adr/0001-already-accepted.json"), `${JSON.stringify({ status: "accepted" })}\n`);
    mkdirSync(join(f.root, "docs/adr/discarded"), { recursive: true }); writeFileSync(join(f.root, "docs/adr/discarded/draft-not-wanted.json"), `${JSON.stringify({ schema: "pipeline.adr-draft-discard.v1", id: "draft-not-wanted", markdownSha256: sha256Of(discarded) })}\n`);
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", "an open draft never refuses the close");
    assert.equal(done.adrDrafts.status, "listed");
    assert.deepEqual(done.adrDrafts.drafts.map((entry) => entry.path), ["docs/adr/draft-auth-model.md", "docs/adr/draft-storage-strategy.md"]);
    assert.match(done.message, /docs\/adr\/draft-auth-model\.md/u); assert.match(done.message, /docs\/adr\/draft-storage-strategy\.md/u); assert.doesNotMatch(done.message, /draft-already-accepted|draft-not-wanted/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C72 W1-F1 (PO tile B30, B20/B23, B28, C35, C36; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged) ----
// B30: every finding a triage receipt DISMISSES is listed with its id, decision and reason INSIDE the signed acceptance content (the request's open checks), so the one acceptance signature covers it.
const DISMISSAL_PREFIX = "dismissed security finding";
const writeReceipts = async (f, receipts, { commit = true } = {}) => {
  const { SECURITY_TRIAGE_RECEIPTS_PATH, SECURITY_TRIAGE_RECEIPT_SCHEMA } = await import("../lib/security-triage-receipt.mjs");
  mkdirSync(join(f.root, "project"), { recursive: true });
  writeFileSync(join(f.root, SECURITY_TRIAGE_RECEIPTS_PATH), `${JSON.stringify({ schema: SECURITY_TRIAGE_RECEIPT_SCHEMA, receipts })}\n`);
  if (commit) { f.git("add", "--", SECURITY_TRIAGE_RECEIPTS_PATH); f.git("commit", "-q", "-m", "chore(security): record the triage receipts"); }
};
const receiptOf = (findingId, extra = {}) => ({ findingId, decision: "accepted-with-reason", reason: "the query binds its parameters", recordedAt: "2026-11-29T00:00:00.000Z", ...extra });
// C72 W3-CL2 (W1-F1 follow-up): a receipt whose finding left the current scan is retired, so the dismissals these cases list must be findings of the scan evidence they run on: a LOW finding (it needs no receipt of its own, so no
// triage stop precedes the signature) per number, with the id the evidence reader derives from it.
import { securityFindingId as w3SecurityFindingId } from "../lib/security-triage-receipt.mjs";
const fakeFinding = (n) => ({ tool: "semgrep", severity: "low", rule: `fixture-rule-${n}`, path: `src/fixture-${n}.js`, line: n, msg: "fixture finding" });
const fakeId = (n) => w3SecurityFindingId(fakeFinding(n));
test("C72 W1-F1 B30: the signed acceptance request lists each dismissed finding (id, decision, reason) in its open checks, and the signature then passes", async () => {
  const { securityFindingId } = await import("../lib/security-triage-receipt.mjs");
  const f = signatureFixture();
  try {
    const id = securityFindingId(H2_FINDING);
    // the last receipt of a finding decides: fakeId(4) was dismissed, then fixed, so it is no dismissal any more
    await writeReceipts(f, [receiptOf(id), receiptOf(fakeId(2), { decision: "fixed", reason: "replaced by textContent" }), receiptOf(fakeId(4)), receiptOf(fakeId(4), { decision: "fixed", reason: "fixed later" })]);
    const deps = { runCommand: withScanEvidence(f, [H2_FINDING, fakeFinding(2), fakeFinding(4)]) };
    const asked = oneShotClose(f.input, deps);
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 400));
    const requestPath = requestPathOf(asked.stop);
    const request = JSON.parse(readFileSync(join(f.root, requestPath), "utf8"));
    assert.deepEqual(request.openChecks, [`${DISMISSAL_PREFIX} ${id} (accepted-with-reason) pipeline-default-sql-string-build in src/db.js:7: the query binds its parameters`, STANDING_CHECK], "the dismissal is signed content; a fixed finding is no dismissal");
    assert.ok(describeFeatureAcceptanceRequest(request, request.intentSha256).lines.some((line) => line.includes(`${DISMISSAL_PREFIX} ${id}`)), "the signing card the PO reads shows it");
    const signed = signAcceptance(f, requestPath);
    const passed = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, deps);
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 500));
    assert.deepEqual(readAcceptanceRecord(f.root, "feature-abc").openChecks, request.openChecks, "the record keeps the signed list");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C72 W1-F1 B30: a dismissal that is not in the signed list is refused at close, with nothing recorded; no receipt changes nothing", async () => {
  const { securityFindingId } = await import("../lib/security-triage-receipt.mjs");
  const f = signatureFixture();
  try {
    const id = securityFindingId(H2_FINDING);
    await writeReceipts(f, [receiptOf(id)]);
    const deps = { runCommand: withScanEvidence(f, [H2_FINDING, fakeFinding(3)]) };
    const requestPath = requestPathOf(oneShotClose(f.input, deps).stop);
    const signed = signAcceptance(f, requestPath);
    await writeReceipts(f, [receiptOf(id), receiptOf(fakeId(3), { reason: "added after the signature" })], { commit: false }); // a second dismissal the PO never saw
    const refused = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, deps);
    assert.equal(refused.status, "stopped", JSON.stringify(refused).slice(0, 400));
    assert.equal(refused.stop.code, "ACCEPTANCE-PROOF-STALE", "the request changed (a dismissal joined its open checks), so the old proof does not belong to it");
    assert.match(refused.stop.repair, /open checks/u);
    nothingRecorded(f);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const plain = signatureFixture();
  try {
    const asked = oneShotClose(plain.input, { runCommand: withScanEvidence(plain, []) });
    assert.deepEqual(JSON.parse(readFileSync(join(plain.root, requestPathOf(asked.stop)), "utf8")).openChecks, [STANDING_CHECK], "no receipt: the list is what it always was");
  } finally { rmSync(plain.root, { recursive: true, force: true }); }
});
test("C72 W1-F1 B30: more dismissals than the signed list can hold is a typed stop before any signature, never a silent cut; a long reason is shortened with an ellipsis inside the bound", async () => {
  const many = signatureFixture();
  try {
    await writeReceipts(many, Array.from({ length: 9 }, (_, n) => receiptOf(fakeId(n + 10))));
    const stopped = oneShotClose(many.input, { runCommand: withScanEvidence(many, Array.from({ length: 9 }, (_, n) => fakeFinding(n + 10))) });
    assert.deepEqual({ stage: stopped.stage, code: stopped.stop.code }, { stage: "acceptance", code: "ONESHOT-TRIAGE-RECEIPTS-OVERFLOW" }, JSON.stringify(stopped).slice(0, 400));
    assert.match(stopped.stop.repair, /at most 8/u); assert.equal(requestPathOf(stopped.stop), undefined); nothingRecorded(many);
    assert.equal(existsSync(join(many.root, "scratch")), false, "no request was written");
  } finally { rmSync(many.root, { recursive: true, force: true }); }
  const long = signatureFixture();
  try {
    await writeReceipts(long, [receiptOf(fakeId(20), { reason: `${"very long reason ".repeat(100)}` })]);
    const request = JSON.parse(readFileSync(join(long.root, requestPathOf(oneShotClose(long.input, { runCommand: withScanEvidence(long, [fakeFinding(20)]) }).stop)), "utf8"));
    assert.equal(request.openChecks.length, 2); assert.ok(request.openChecks[0].length <= 200 && request.openChecks[0].endsWith("..."), request.openChecks[0]);
    assert.ok(request.openChecks[0].startsWith(`${DISMISSAL_PREFIX} ${fakeId(20)} (accepted-with-reason) fixture-rule-20 in src/fixture-20.js:20: very long reason`));
  } finally { rmSync(long.root, { recursive: true, force: true }); }
});
test("C72 W1-F1 B30: on the chat path the dismissals are listed in the question and the record, and are never turned into open-check backlog items", async () => {
  const f = oneShotFixture({ handover: true });
  try {
    await writeReceipts(f, [receiptOf(fakeId(30))]);
    const result = oneShotClose({ ...f.input, openChecks: ["real-device check of the tile grid"] }, { runCommand: withScanEvidence(f, [fakeFinding(30)]) });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    assert.ok(readAcceptanceRecord(f.root, "feature-abc").openChecks.some((check) => check.startsWith(`${DISMISSAL_PREFIX} ${fakeId(30)}`)), "listed in the record");
    // C75 AB (PO tile 2026-12-03; restated in place, same subject: the dismissal is still never an OPEN-CHECK item): the filter names the open-check kind (ochk), because a dismissed finding now ALSO becomes its own `open-minor-security` item.
    const items = result.commit.paths.filter((path) => path.startsWith("backlog/items/") && path.includes("-open-minor-ochk-"));
    assert.equal(items.length, 1, `only the real manual check becomes an open-check item: ${items}`);
    assert.doesNotMatch(readFileSync(join(f.root, items[0]), "utf8"), /dismissed security finding/u);
    assert.doesNotMatch(readFileSync(join(f.root, "docs/state.md"), "utf8"), /dismissed security finding/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C75 AB (Claude 070_15 V2, V9, V4 part; PO tile 2026-12-03; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged) ----
const DECISIONS_FILE = "specs/feature-abc/evidence/security-triage-decisions.json";
const decisionsOn = (f) => JSON.parse(readFileSync(join(f.root, DECISIONS_FILE), "utf8")).decisions;
const securityItemsOf = (result) => result.commit.paths.filter((path) => /^backlog\/items\/.*-open-minor-security-/u.test(path));
test("C75 AB V2: signature mode: the signing stop lists the proposed finding and states the proof-wait order; the signed acceptance decides the receipt (decidedBy po-acceptance + the proof digest), and the close commit carries the receipt file and one security backlog item", async () => {
  const f = signatureFixture({ handover: true });
  try {
    const id = fakeId(41);
    await writeReceipts(f, [receiptOf(id)]);
    const deps = { runCommand: withScanEvidence(f, [fakeFinding(41)]) };
    const asked = oneShotClose(f.input, deps);
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 400));
    assert.match(asked.stop.reason, new RegExp(`${id} \\(fixture-rule-41 in src/fixture-41\\.js\\): the query binds its parameters`, "u"), "the card lists id, rule, file and reason");
    assert.match(asked.stop.reason, /proposed by the agent[\s\S]*signature decides/u);
    assert.match(asked.stop.repair, /Signature Waiter v2[\s\S]*awaitSignature\.waitAction[\s\S]*with its signing command block\(s\)[\s\S]*GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "the Waiter v2 proof-wait order, consistent with afterSigning");
    assert.equal(existsSync(join(f.root, DECISIONS_FILE)), false, "nothing is decided before the signature");
    const signed = signAcceptance(f, requestPathOf(asked.stop));
    const passed = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, deps);
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 500));
    const [decided] = decisionsOn(f); const record = readAcceptanceRecord(f.root, "feature-abc");
    assert.deepEqual({ findingId: decided.findingId, by: decided.decidedBy.by, basis: decided.decidedBy.basis }, { findingId: id, by: "po-acceptance", basis: "signature" });
    assert.ok(decided.decidedBy.acceptanceSha256.startsWith(record.signature.proof), "bound to the digest of the signed proof");
    assert.ok(passed.commit.paths.includes(DECISIONS_FILE), `the decision travels in the one close commit: ${passed.commit.paths}`);
    assert.equal(passed.commit.paths.includes("project/security-triage-receipts.json"), false, "the receipts file (outside the follow-up rule's close-own paths) is not part of the close commit");
    const items = securityItemsOf(passed); assert.equal(items.length, 1, passed.commit.paths.join(", "));
    const text = readFileSync(join(f.root, items[0]), "utf8");
    assert.ok(text.includes(id) && text.includes("fixture-rule-41") && text.includes("src/fixture-41.js") && /decided by the PO/u.test(text), text);
    assert.equal(passed.securityTriageOpen, undefined, "a receipt the acceptance covered is no open item");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C75 AB V2: chat path: the acceptance question lists the proposed finding, and the recorded answer decides it as an attribution (not a signature)", async () => {
  const { acceptanceDecisionDigest } = await import("../lib/close-acceptance-record.mjs");
  const f = oneShotFixture({ handover: true, acceptance: false });
  try {
    const id = fakeId(42);
    await writeReceipts(f, [receiptOf(id)]);
    const deps = { runCommand: withScanEvidence(f, [fakeFinding(42)]) };
    const asked = oneShotClose(f.input, deps);
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(asked).slice(0, 400));
    assert.match(asked.stop.reason, new RegExp(`${id} \\(fixture-rule-42 in src/fixture-42\\.js\\): the query binds its parameters`, "u"));
    const done = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, deps);
    assert.equal(done.status, "commit-required", JSON.stringify(done).slice(0, 500));
    const [decided] = decisionsOn(f); const record = readAcceptanceRecord(f.root, "feature-abc");
    assert.deepEqual(decided.decidedBy, { by: "po-acceptance", basis: "attribution", acceptanceSha256: acceptanceDecisionDigest({ basis: "attribution", candidate: record.candidate, answer: record.answer }) });
    assert.ok(done.commit.paths.includes(DECISIONS_FILE));
    assert.equal(securityItemsOf(done).length, 1);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C75 AB V9: a project with backlog/ but no items folder and no handover gets backlog/items/ with the open-check item inside the one close commit; with no backlog/ and no handover no folder is created", async () => {
  const withBacklog = oneShotFixture();
  try {
    mkdirSync(join(withBacklog.root, "backlog"), { recursive: true }); writeFileSync(join(withBacklog.root, "backlog/README.md"), "# Backlog\n");
    withBacklog.git("add", "--", "backlog/README.md"); withBacklog.git("commit", "-q", "-m", "docs(backlog): the backlog folder");
    assert.equal(existsSync(join(withBacklog.root, "docs/state.md")), false); assert.equal(existsSync(join(withBacklog.root, "backlog/items")), false);
    const result = oneShotClose({ ...withBacklog.input, openChecks: ["real-device check of the tile grid"] }, { runCommand: withBacklog.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    const items = result.commit.paths.filter((path) => path.startsWith("backlog/items/"));
    assert.equal(items.length, 1, result.commit.paths.join(", "));
    assert.match(items[0], /-open-minor-ochk-feature-abc-/u);
    assert.ok(readFileSync(join(withBacklog.root, items[0]), "utf8").includes("real-device check of the tile grid"));
  } finally { rmSync(withBacklog.root, { recursive: true, force: true }); }
  const none = oneShotFixture();
  try {
    const result = oneShotClose({ ...none.input, openChecks: ["real-device check of the tile grid"] }, { runCommand: none.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    assert.equal(existsSync(join(none.root, "backlog")), false, "no backlog and no handover: no folder is created");
    assert.equal(result.commit.paths.some((path) => path.startsWith("backlog/")), false);
  } finally { rmSync(none.root, { recursive: true, force: true }); }
});

// C35: the title of a backlog item the close writes carries the kind and the id only; the finding's or check's own text (which may name a person) stays in the description.
test("C72 W1-F1 C35: backlog items written at the close have a neutral title (kind and id); the summary text is kept in the description", async () => {
  const { writeMinorBacklogItems } = await import("../lib/open-minors.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "neutral-title-")));
  try {
    const entries = [{ id: "OCHK-feature-abc-0a1b2c3d", status: "open", scope: "feature feature-abc open check", summary: "Alice Example tests the tile grid on a real device" }, { id: "CRF-0123456789abcdef0123456789abcdef-1", status: "open", scope: "feature feature-abc", summary: "Bob Example saw a gap in the retry path" }];
    const written = writeMinorBacklogItems({ root, entries, reportPath: null, created: "2026-11-29" });
    assert.equal(written.length, 2);
    const titles = written.map((path) => /^# (.*)$/mu.exec(readFileSync(join(root, path), "utf8"))[1]);
    assert.deepEqual(titles, ["Pending manual check OCHK-feature-abc-0a1b2c3d", "Open minor Critic finding CRF-0123456789abcdef0123456789abcdef-1"]);
    for (const [index, path] of written.entries()) assert.ok(readFileSync(join(root, path), "utf8").includes(entries[index].summary), "the text is not lost");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// B20/B23: the close names an ignored lockfile before it asks for any signature.
test("C72 W1-F1 B20: a lockfile ignored by .gitignore while package.json declares dependencies is reported as a warning on the close result, whatever stage it stops at; a plain repository carries no warning key", () => {
  const plain = oneShotFixture();
  try { assert.equal(Object.hasOwn(oneShotClose(plain.input, { runCommand: plain.runner }), "warnings"), false, "no manifest: no warning key"); } finally { rmSync(plain.root, { recursive: true, force: true }); }
  const f = oneShotFixture();
  try {
    writeFileSync(join(f.root, "package.json"), `${JSON.stringify({ name: "app", dependencies: { "left-pad": "^1.3.0" } })}\n`); writeFileSync(join(f.root, ".gitignore"), "package-lock.json\n");
    f.git("add", "-A"); f.git("commit", "-q", "-m", "app with an ignored lockfile");
    const result = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(result.warnings?.length, 1, JSON.stringify(result).slice(0, 500));
    assert.deepEqual({ code: result.warnings[0].code, lockfile: result.warnings[0].lockfile }, { code: "SBOM-LOCKFILE-IGNORED", lockfile: "package-lock.json" });
    assert.match(result.warnings[0].reason, /ignored by \.gitignore/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// B28: the close names the records that bind the acceptance in its audit request.
test("C72 W1-F1 B28: the audit request names the Critic addenda, verify-latest.json and the mirrored approval references that exist; none that does not", () => {
  const f = oneShotFixture();
  try {
    mkdirSync(join(f.root, "evidence"), { recursive: true }); mkdirSync(join(f.root, "audit"), { recursive: true });
    writeFileSync(join(f.root, "evidence/dispatch-critic-addendum-D-ONE.json"), "{}\n"); writeFileSync(join(f.root, "evidence/verify-latest.json"), "{}\n");
    writeFileSync(join(f.root, "audit/approval-push-abc.json"), `${JSON.stringify({ schema: "pipeline.durable-approval-reference.v1", kind: "push" })}\n`); writeFileSync(join(f.root, "audit/verify-abc.json"), `${JSON.stringify({ schema: "pipeline.durable-verify-evidence.v1" })}\n`);
    const result = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    const evidence = JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), "utf8")).evidence;
    assert.deepEqual(evidence.criticAddendumPaths, ["evidence/dispatch-critic-addendum-D-ONE.json"]);
    assert.equal(evidence.verifyLatestPath, "evidence/verify-latest.json");
    assert.deepEqual(evidence.approvalRecordPaths, [{ kind: "push", path: "audit/approval-push-abc.json" }], "only approval references, never the Verify or dispatch mirrors");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const bare = oneShotFixture();
  try {
    assert.equal(oneShotClose(bare.input, { runCommand: bare.runner }).status, "commit-required");
    const evidence = JSON.parse(readFileSync(join(bare.root, "specs/feature-abc/evidence/audit-request.json"), "utf8")).evidence;
    assert.deepEqual(["criticAddendumPaths", "verifyLatestPath", "approvalRecordPaths"].filter((key) => Object.hasOwn(evidence, key)), [], "nothing on disk: no key");
  } finally { rmSync(bare.root, { recursive: true, force: true }); }
});

// C36: the compact default output. Every key a caller reads (close-path-e2e: status, stop, next, commit.paths and message, stages, ids, pushEvidence, followUp, message) stays; each path list is printed once.
test("C72 W1-F1 C36: the compact object keeps the caller keys, moves the report parts to the details file, prints each path list once and is far smaller; a result without them is only given the details key", async () => {
  const { compactOneShotResult, ONE_SHOT_DETAILS_PATH } = await import("./finish-feature-support.mjs");
  const paths = Array.from({ length: 60 }, (_, n) => `specs/feature-abc/evidence/file-${String(n).padStart(2, "0")}.json`);
  const steps = [`git add -- ${paths.join(" ")}`, `git commit -F msg.txt -- ${paths.join(" ")}`];
  const full = { schema: "pipeline.one-shot-close.v1", status: "commit-required", featureId: "feature-abc", lifecycleId: "lc", resumeLifecycleId: "lc", stages: ["verify-candidate"], commit: { paths, excluded: [], capability: null, message: "chore(close): close feature feature-abc", steps }, next: "rerun", message: "Run the commit.",
    closeStatus: { statuses: { summary: "x".repeat(500) } }, securityScope: { a: "y".repeat(500) }, commits: { total: 3 }, dispatchCheckCoverage: { notice: "z".repeat(500) }, adrCoverage: { notice: "w" }, openMinors: "none" };
  const compact = compactOneShotResult(full);
  assert.equal(compact.details, ONE_SHOT_DETAILS_PATH);
  for (const key of ["status", "featureId", "lifecycleId", "resumeLifecycleId", "stages", "next", "message", "openMinors"]) assert.deepEqual(compact[key], full[key], key);
  assert.deepEqual({ paths: compact.commit.paths, message: compact.commit.message, stepCount: compact.commit.stepCount, stepsOn: compact.commit.stepsOn, steps: compact.commit.steps }, { paths, message: full.commit.message, stepCount: 2, stepsOn: "stderr", steps: undefined });
  assert.deepEqual(compact.detailsHold, ["closeStatus", "securityScope", "commits", "dispatchCheckCoverage", "adrCoverage"]);
  for (const key of compact.detailsHold) assert.equal(Object.hasOwn(compact, key), false, key);
  assert.equal(JSON.stringify(compact).split(paths[7]).length - 1, 1, "each path appears once");
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length / 2, "far smaller");
  const stop = { schema: "pipeline.one-shot-close.v1", status: "stopped", stage: "acceptance", stop: { code: "X", reason: "r", repair: "repair text" } };
  assert.deepEqual(compactOneShotResult(stop), { ...stop, stop: { code: "X", reason: "r", repairOn: "stderr" }, details: ONE_SHOT_DETAILS_PATH }); // C72 W2-CL (C36): the repair is on stderr and in the details file, not a third time on stdout
  const pending = { ...stop, stop: { ...stop.stop, repair: `commit: ${steps.join(" && ")}` }, commit: { paths, steps } };
  assert.equal(compactOneShotResult(pending).commit.steps, undefined, "a stop whose repair already prints the steps does not repeat them");
  const kept = { ...stop, commit: { paths, steps } };
  assert.deepEqual(compactOneShotResult(kept).commit.steps, steps, "steps no text prints are never dropped");
});
test("C72 W1-F1 C36: the real CLI prints the compact object and writes the whole result to the details file; --full-output prints the whole object", () => {
  const f = oneShotFixture({ packetOnDisk: false }); // no consumed Critic packet: the real CLI stops at the packet check, before any producer runs
  try {
    const run = (extra) => spawnSync(process.execPath, [fileURLToPath(new URL("./finish-feature.mjs", import.meta.url)), "--one-shot", "--root", f.root, "--by", "PO", "--architecture-impact", "no-architecture-impact", ...extra], { encoding: "utf8" });
    const compact = run([]); const shown = JSON.parse(compact.stdout);
    assert.equal(shown.status, "stopped", compact.stdout.slice(0, 400)); assert.equal(shown.stop.code, "ONESHOT-CRITIC-PACKET-MISSING"); assert.equal(shown.details, "scratch/finish-feature-details.json");
    const detail = JSON.parse(readFileSync(join(f.root, shown.details), "utf8"));
    assert.equal(detail.status, shown.status);
    assert.equal(detail.details, undefined, "the file holds the whole result, not the compact one");
    assert.equal(detail.stop.code, shown.stop.code); assert.match(compact.stderr, /stopped at critic-packet: ONESHOT-CRITIC-PACKET-MISSING/u);
    const whole = JSON.parse(run(["--full-output"]).stdout);
    assert.equal(whole.details, undefined); assert.equal(whole.stop.code, "ONESHOT-CRITIC-PACKET-MISSING");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

import { parseOneShot as w2clParseOneShot, telemetryInputFacts as w2clTelemetryFacts, chosenUnmaterializedAdrDrafts as w2clChosenDrafts, compactOneShotResult as w2clCompact, ONE_SHOT_DETAILS_PATH as w2clDetails } from "./finish-feature-support.mjs";
test("C72 W2-CL B29: a draft ADR the PO chose (a prospective chat selection) and that is still a draft is named; an unchosen, a materialized and a discarded one are not", () => {
  const root = mkdtempSync(join(tmpdir(), "w2cl-adr-"));
  try {
    const adr = join(root, "docs/adr"); mkdirSync(adr, { recursive: true });
    for (const slug of ["chosen-one", "never-chosen", "chosen-and-done"]) {
      const markdown = `# ${slug}\n`; writeFileSync(join(adr, `draft-${slug}.md`), markdown);
      writeFileSync(join(adr, `draft-${slug}.json`), `${JSON.stringify({ schema: "pipeline.architecture-decision.v1", id: `draft-${slug}`, title: slug, status: "proposed", digest: createHash("sha256").update(markdown).digest("hex"), scope: "project", date: "2026-11-29" })}\n`);
    }
    writeFileSync(join(adr, "0001-chosen-and-done.md"), "# 0001\n"); writeFileSync(join(adr, "0001-chosen-and-done.json"), `${JSON.stringify({ status: "accepted" })}\n`);
    assert.deepEqual(w2clChosenDrafts(root), [], "no selection record, nothing chosen");
    mkdirSync(join(root, "specs/feature-abc"), { recursive: true });
    for (const slug of ["chosen-one", "chosen-and-done"]) writeFileSync(join(root, `specs/feature-abc/prospective-chat-selection-${slug}.json`), `${JSON.stringify({ schema: "pipeline.architecture-prospective-chat-selection.v1", id: `draft-${slug}`, decision: "selected" })}\n`);
    assert.deepEqual(w2clChosenDrafts(root).map((entry) => entry.path), ["docs/adr/draft-chosen-one.md"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("C72 W2-CL C36: a stop prints its repair once (stderr); the compact stdout names where it is and keeps the code and reason", () => {
  const stop = { schema: "pipeline.one-shot-close.v1", status: "stopped", stage: "acceptance", stop: { code: "X", reason: "r", repair: "repair text" } };
  assert.deepEqual(w2clCompact(stop), { schema: stop.schema, status: "stopped", stage: "acceptance", stop: { code: "X", reason: "r", repairOn: "stderr" }, details: w2clDetails });
});
test("C72 W2-CL C47: an absent telemetry ledger is named with its reason and the command that fills it; a present one is hashed with no reason", () => {
  const root = mkdtempSync(join(tmpdir(), "w2cl-tel-"));
  try {
    const absent = w2clTelemetryFacts(root);
    assert.equal(absent.empty, true);
    assert.match(absent.reason, /telemetry\/costs\.md/u); assert.match(absent.reason, /usage-ledger\.mjs [^.]*--row/u);
    mkdirSync(join(root, "telemetry")); writeFileSync(join(root, "telemetry", "costs.md"), "| row |\n");
    const present = w2clTelemetryFacts(root);
    assert.equal(present.empty, false); assert.equal(present.reason, null);
    assert.equal(present.sha256, createHash("sha256").update("| row |\n").digest("hex"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
const W2CL_BASE = ["--by", "APS", "--architecture-impact", "none"];
test("C72 W2-CL C56: repeated --open-check values keep a semicolon inside one check", () => {
  const parsed = w2clParseOneShot([...W2CL_BASE, "--open-check", "run a; b on a real device", "--open-check", "second check"]);
  assert.deepEqual(parsed.openChecks, ["run a; b on a real device", "second check"]);
});
test("C72 W2-CL C56: the old --open-checks list still works (still split at a semicolon) and warns on stderr", () => {
  const written = []; const original = process.stderr.write;
  process.stderr.write = (chunk) => { written.push(String(chunk)); return true; };
  let parsed; let legacy; try { parsed = w2clParseOneShot([...W2CL_BASE, "--open-checks", "one check"]); legacy = w2clParseOneShot([...W2CL_BASE, "--open-checks", "a; b"]); } finally { process.stderr.write = original; }
  assert.deepEqual(parsed.openChecks, ["one check"]);
  assert.deepEqual(legacy.openChecks, ["a", " b"]);
  assert.match(written.join(""), /--open-check\b/u);
});
test("C72 W2-CL C56: --open-check and --open-checks together are refused", () => {
  assert.throws(() => w2clParseOneShot([...W2CL_BASE, "--open-check", "a", "--open-checks", "b"]));
});

// ---- C72 W3-CL2 (the close runs once on Windows and reconciles every open minor; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged) ----
const scriptOf = (argv) => argv[0].split("/").at(-1);
const DRIFT_REFUSAL = { status: 2, stdout: JSON.stringify({ code: "SDC-AUTHORITY-CAS", message: "windows-native-identity-drift" }), stderr: "" };
test("W3-CL2 C64a: an identity drift at a close step runs the session-authority repair once inside the same run (bounded) and retries the step once; a second drift stops as today", () => {
  const f = oneShotFixture();
  try {
    let drifts = 1; const repairs = [];
    const runner = (executable, argv) => (scriptOf(argv) === "close-coordinator.mjs" && argv[1] === "plan-start" && drifts-- > 0 ? DRIFT_REFUSAL : f.runner(executable, argv));
    const authorityRepairRun = (executable, argv, options) => { repairs.push({ argv: argv.slice(1), timeout: options.timeout }); return { status: 0, stdout: "{}", stderr: "" }; };
    const result = oneShotClose(f.input, { runCommand: runner, authorityRepairRun });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    assert.equal(repairs.length, 1, "one repair for one drift");
    assert.deepEqual(repairs[0].argv, ["heal", "--root", f.root]);
    assert.ok(Number.isInteger(repairs[0].timeout) && repairs[0].timeout > 0 && repairs[0].timeout <= 120000, `a bounded repair, never a 300 s hang: ${repairs[0].timeout}`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = oneShotFixture();
  try {
    const repairs = [];
    const always = (executable, argv) => (scriptOf(argv) === "close-coordinator.mjs" && argv[1] === "plan-start" ? DRIFT_REFUSAL : g.runner(executable, argv));
    const stopped = oneShotClose(g.input, { runCommand: always, authorityRepairRun: (executable, argv) => { repairs.push(argv); return { status: 0, stdout: "{}", stderr: "" }; } });
    assert.equal(stopped.status, "stopped"); assert.equal(stopped.stop.code, "SDC-AUTHORITY-CAS", "the second drift stops as today");
    assert.equal(repairs.length, 1, "the repair is not repeated");
  } finally { rmSync(g.root, { recursive: true, force: true }); }
  const h = oneShotFixture();
  try {
    const drifting = (executable, argv) => (scriptOf(argv) === "close-coordinator.mjs" && argv[1] === "plan-start" ? DRIFT_REFUSAL : h.runner(executable, argv));
    const timedOut = oneShotClose(h.input, { runCommand: drifting, authorityRepairRun: () => ({ status: null, stdout: "", stderr: "", error: Object.assign(new Error("spawnSync ETIMEDOUT"), { code: "ETIMEDOUT" }) }) });
    assert.equal(timedOut.status, "stopped"); assert.equal(timedOut.stop.code, "ONESHOT-AUTHORITY-REPAIR-TIMEOUT");
    assert.match(`${timedOut.stop.reason} ${timedOut.stop.repair}`, /session-authority-repair\.mjs heal --root/u, "the refusal names the repair");
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});

const writeOwnOutputs = (f) => {
  mkdirSync(join(f.root, "evidence"), { recursive: true }); mkdirSync(join(f.root, "project"), { recursive: true });
  writeFileSync(join(f.root, "evidence/close-note.json"), "{\"own\":true}\n"); writeFileSync(join(f.root, "project/close-note.json"), "{\"own\":true}\n");
  writeFileSync(join(f.root, "specs/feature-abc/result.md"), "# Result\nrebound by the close\n");
};
const dirtyAwareVerify = (f, ownWriter, seen) => (executable, argv) => {
  const script = scriptOf(argv);
  if (script === "close-coordinator.mjs" && argv[1] === "critic-independence") ownWriter();
  if (script === "verify-evidence-producer.mjs") { const dirty = f.git("status", "--porcelain", "--untracked-files=all").trim(); seen.push(dirty); if (dirty !== "") return { status: 1, stdout: JSON.stringify({ status: "dirty" }), stderr: "" }; }
  return f.runner(executable, argv);
};
test("W3-CL2 C64b: the close never turns its own uncommitted output (evidence/, project/, the feature's result.md) into a red Verify, and gives the bytes back after it", () => {
  const f = oneShotFixture(); const seen = [];
  try {
    const result = oneShotClose(f.input, { runCommand: dirtyAwareVerify(f, () => writeOwnOutputs(f), seen) });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 500));
    assert.deepEqual(seen, [""], "the Verify judged a clean tree");
    assert.equal(readFileSync(join(f.root, "evidence/close-note.json"), "utf8"), "{\"own\":true}\n");
    assert.equal(readFileSync(join(f.root, "project/close-note.json"), "utf8"), "{\"own\":true}\n");
    assert.equal(readFileSync(join(f.root, "specs/feature-abc/result.md"), "utf8"), "# Result\nrebound by the close\n", "the rebound Result is back for the one close commit");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("W3-CL2 C64b: a dirty path the close did not write in this run still stops the Verify and is never held, committed or removed", () => {
  const f = oneShotFixture(); const seen = [];
  try {
    writeFileSync(join(f.root, "notes.txt"), "foreign\n");
    const result = oneShotClose(f.input, { runCommand: dirtyAwareVerify(f, () => writeOwnOutputs(f), seen) });
    assert.equal(result.status, "stopped"); assert.equal(result.stop.code, "ONESHOT-VERIFY-RED");
    assert.equal(readFileSync(join(f.root, "notes.txt"), "utf8"), "foreign\n");
    assert.equal(existsSync(join(f.root, "evidence/close-note.json")), true, "nothing was held or removed while a foreign path is dirty");
    assert.match(seen[0], /notes\.txt/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("W3-CL2 C64c: a Result commit refused while the reconcile digest is stale is rebound by the close (read-only re-plan, the fresh reconcile command, once) before it offers commit-pipeline-owned; a foreign change or nothing pending is not retried", () => {
  const refusalOf = (code, reason) => ({ status: 2, stdout: JSON.stringify({ schema: "pipeline.commit-pipeline-owned.v1", status: "refused", code, reason, owned: [STATE_PATH] }), stderr: "" });
  const labelOf = (argv) => ({ "continuity-result-bootstrap-plan": "plan", "continuity-result-bootstrap-apply": "apply", "feature-package-reconcile": "reconcile" }[argv[1]] ?? (scriptOf(argv) === "commit-pipeline-owned.mjs" ? "commit" : null));
  // a fixture whose first commit is refused with `refusal`; after it, the read-only plan answers `afterwards` (null: the fixture's own bootstrap plan)
  const run = (refusal, afterwards) => {
    const f = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "reconcile", acceptance: false }); const seen = []; let refused = false;
    const runner = (executable, argv) => {
      const label = labelOf(argv); if (label !== null) seen.push(label);
      if (label === "commit" && !refused) { refused = true; return refusal; }
      if (label === "plan" && refused && afterwards !== null) return afterwards(f);
      return f.runner(executable, argv);
    };
    try { const result = oneShotClose(f.input, { runCommand: runner }); return { result, seen }; } finally { rmSync(f.root, { recursive: true, force: true }); }
  };
  const pending = (f) => ({ status: 0, stdout: JSON.stringify({ schema: "pipeline.continuity-result-reconcile-pending.v1", status: "pending", reconcileCommand: { executable: process.execPath, argv: [STATE_WRITER, "feature-package-reconcile", "--root", f.root, "--manifest", "specs/feature-abc/lifecycle.json", "--plan-sha256", "8".repeat(64)], requiredInputs: [] }, mutated: false }), stderr: "" });
  const rebound = run(refusalOf("CPO-MANIFEST-EVIDENCE", "the manifest lists evidence whose digest changed"), pending);
  assert.equal(rebound.result.stop?.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(rebound.result).slice(0, 500));
  assert.deepEqual(rebound.seen.slice(0, 7), ["plan", "apply", "reconcile", "commit", "plan", "reconcile", "commit"], "the digest is rebound from the fresh read-only plan, then the commit is tried again once");
  const foreign = run(refusalOf("CPO-FOREIGN-CHANGES", "other files are uncommitted"), pending);
  assert.equal(foreign.result.stop.code, "ONESHOT-RESULT-BOOTSTRAP-COMMIT");
  assert.deepEqual(foreign.seen, ["plan", "apply", "reconcile", "commit"], "a foreign change is not a stale digest: no re-plan, no retry");
  const nothing = run(refusalOf("CPO-MANIFEST-EVIDENCE", "the manifest lists evidence whose digest changed"), null);
  assert.equal(nothing.result.stop.code, "ONESHOT-RESULT-BOOTSTRAP-COMMIT");
  assert.deepEqual(nothing.seen, ["plan", "apply", "reconcile", "commit", "plan"], "nothing pending: the refusal stands after one read-only look");
});

test("W3-CL2 B23: a required security capability that cannot run is named before anything is written, never as a late stop; a plan with nothing missing changes nothing", () => {
  const f = oneShotFixture();
  try {
    const securityPlanFn = () => ({ active: true, required: ["cap.sast", "cap.sca"], missing: [{ capabilityId: "cap.sast", tool: "semgrep", reason: "semgrep is not installed" }] });
    const stopped = oneShotClose(f.input, { runCommand: f.runner, securityPlanFn });
    assert.deepEqual({ stage: stopped.stage, code: stopped.stop.code }, { stage: "security-capabilities", code: "ONESHOT-SECURITY-CAPABILITY-MISSING" }, JSON.stringify(stopped).slice(0, 400));
    assert.match(stopped.stop.reason, /cap\.sast/u); assert.match(stopped.stop.reason, /semgrep is not installed/u);
    assert.match(stopped.stop.repair, /nothing was written/u);
    // C75 GW-17: the repair names the readiness command that prints this machine's fix, and an untrusted location is not told to reinstall.
    assert.match(stopped.stop.repair, /toolchain-preflight\.mjs --environment-readiness/u); assert.match(stopped.stop.repair, /trusted tool roots, not a new install/u);
    assert.deepEqual(f.calls, [], "no Verify, no package move: the stop is early");
    assert.equal(f.git("status", "--porcelain", "--untracked-files=all").trim(), "");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = oneShotFixture();
  try {
    const nothing = oneShotClose(g.input, { runCommand: g.runner, securityPlanFn: () => ({ active: true, required: ["cap.sca"], missing: [] }) });
    assert.equal(nothing.status, "commit-required", JSON.stringify(nothing).slice(0, 400));
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});
test("W3-CL2 B23: a pending triage of the current candidate's own scan evidence stops before the Verify, naming the findings; evidence of another candidate never stops it", () => {
  const f = oneShotFixture();
  try {
    mkdirSync(join(f.root, "evidence"), { recursive: true });
    writeFileSync(join(f.root, "evidence/security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", candidate: { commit: "e".repeat(40), tree: "f".repeat(40) }, findings: [H2_FINDING], scanners: [] })}\n`);
    oneShotClose(f.input, { runCommand: f.runner });
    assert.ok(f.calls.includes("verify-evidence-producer.mjs"), `evidence of another candidate is no early warning for this one, the Verify still runs: ${f.calls}`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = oneShotFixture();
  try {
    const head = g.git("rev-parse", "HEAD").trim(); const tree = g.git("rev-parse", "HEAD^{tree}").trim();
    mkdirSync(join(g.root, "evidence"), { recursive: true });
    writeFileSync(join(g.root, "evidence/security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", candidate: { commit: head, tree }, findings: [H2_FINDING], scanners: [] })}\n`);
    const stopped = oneShotClose(g.input, { runCommand: g.runner });
    assert.deepEqual({ stage: stopped.stage, code: stopped.stop.code }, { stage: "security-triage", code: "ONESHOT-SECURITY-TRIAGE-PENDING" }, JSON.stringify(stopped).slice(0, 400));
    assert.ok(!g.calls.includes("verify-evidence-producer.mjs"), `no Verify ran: ${g.calls}`);
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("W3-CL2 B29: an approved design whose chosen ADR is not materialized refuses the close before anything is written; an unreadable or empty answer never stops it", () => {
  const f = oneShotFixture();
  try {
    const pendingChosenAdrFn = () => ({ ok: true, pending: ["docs/adr/0003-storage.md"], command: "node pipeline-state.mjs materialize-architecture" });
    const stopped = oneShotClose(f.input, { runCommand: f.runner, pendingChosenAdrFn });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 400));
    assert.equal(stopped.stop.code, "ONESHOT-ADR-CHOSEN-NOT-MATERIALIZED");
    assert.match(stopped.stop.reason, /docs\/adr\/0003-storage\.md/u); assert.match(stopped.stop.repair, /materialize-architecture/u);
    assert.deepEqual(f.calls, [], "refused before any stage ran");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  for (const answer of [{ ok: false, code: "DDB-SOURCE-UNAVAILABLE", pending: [] }, { ok: true, pending: [] }]) {
    const g = oneShotFixture();
    try { assert.equal(oneShotClose(g.input, { runCommand: g.runner, pendingChosenAdrFn: () => answer }).status, "commit-required"); } finally { rmSync(g.root, { recursive: true, force: true }); }
  }
});

test("W3-CL2 C70: every open minor of every Critic round of the feature becomes one backlog item and one handover entry, not only the bound round's", () => {
  const round2 = "b".repeat(32);
  const f = oneShotFixture({ handover: true });
  try {
    mkdirSync(join(f.root, "specs/feature-abc/evidence"), { recursive: true });
    writeFileSync(join(f.root, "specs/feature-abc/evidence", `critic-lineage-${"1".repeat(64)}.json`), `${JSON.stringify({ rounds: [{ packetId: round2 }, { packetId: f.packetId }] })}\n`);
    const verdicts = { [round2]: [{ severity: "minor", gap: "an earlier round gap" }], [f.packetId]: [{ severity: "minor", gap: "the last round gap" }] };
    const result = oneShotClose(f.input, { runCommand: f.runner, exportCriticRoundFn: () => { throw new Error("not exported here"); }, readConsumedCandidateResultFn: ({ packetId }) => ({ result: { verdict: { findings: verdicts[packetId] } } }) });
    assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 400));
    const items = readdirSync(join(f.root, "backlog/items")).filter((name) => name.includes("-open-minor-"));
    assert.equal(items.length, 2, `one item per finding id of both rounds: ${items}`);
    assert.ok(items.some((name) => name.includes(`crf-${round2}-1`)) && items.some((name) => name.includes(`crf-${f.packetId}-1`)));
    const handover = readFileSync(join(f.root, "docs/state.md"), "utf8");
    assert.ok(handover.includes(`CRF-${round2}-1`) && handover.includes(`CRF-${f.packetId}-1`), handover);
    assert.match(result.openMinors, /2 open/u);
    for (const name of items) assert.ok(result.commit.paths.includes(`backlog/items/${name}`), `${name} travels in the one close commit`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C73 S5a (Claude and AGY greenfield 2026-11-30; AC-264 closest accepted criterion, PRD and Spec unchanged) -------------------------------------------------------------------
// The report-only quality gaps are named where the human decides, the acceptance limit of the triage receipts is named before the first receipt, and the Pipeline's own transient run files never stop the close.
const README_SKELETON_TEXT = "# Shop\n\nHow to start: Not filled yet.\n";
const commitReadme = (f, text) => { writeFileSync(join(f.root, "README.md"), text); f.git("add", "--", "README.md"); f.git("commit", "-q", "-m", "docs: readme"); };

test("C73 S5a (1): the signature stop names the report-only quality gaps in one line of the poNow sentence, the stop reason and a qualityGaps key; no gap, no line; nothing is refused", () => {
  const f = signatureFixture();
  try {
    commitReadme(f, README_SKELETON_TEXT);
    const asked = oneShotClose(f.input, { runCommand: withScanEvidence(f, []) });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 400));
    assert.deepEqual(asked.qualityGaps, ["README skeleton"]);
    const poNow = asked.awaitSignature.poNow;
    assert.match(poNow, /signing accepts: README skeleton/u);
    assert.ok(poNow.indexOf("signing accepts") < poNow.indexOf("sign-intent"), "the gap line comes before the one signing command, which stays last");
    assert.match(asked.stop.reason, /signing accepts: README skeleton/u);
    assert.match(w2clCompact(asked).poNow, /signing accepts: README skeleton/u, "the compact stdout carries it as well");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const clean = signatureFixture();
  try {
    commitReadme(clean, "# Shop\n\nStart with `npm start`, test with `npm test`.\n");
    const asked = oneShotClose(clean.input, { runCommand: withScanEvidence(clean, []) });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 300));
    assert.equal(asked.qualityGaps, undefined); assert.doesNotMatch(asked.awaitSignature.poNow, /signing accepts/u); assert.doesNotMatch(asked.stop.reason, /signing accepts/u);
  } finally { rmSync(clean.root, { recursive: true, force: true }); }
});

test("C73 S5a (1): the merged-signature stop and the chat-mode question carry the same gap line; a filled README leaves both unchanged", () => {
  const merged = mergedFixture();
  try {
    commitReadme(merged, README_SKELETON_TEXT);
    const asked = oneShotClose(mergedInput(merged), mergedDeps(merged));
    assert.ok(mergedRequestPathOf(asked.stop), `a merged request is offered: ${JSON.stringify(asked).slice(0, 300)}`);
    assert.deepEqual(asked.qualityGaps, ["README skeleton"]);
    assert.match(asked.awaitSignature.poNow, /signing accepts: README skeleton/u); assert.match(asked.stop.reason, /signing accepts: README skeleton/u);
  } finally { rmSync(merged.root, { recursive: true, force: true }); }
  const chat = oneShotFixture({ acceptance: false });
  try {
    commitReadme(chat, README_SKELETON_TEXT);
    const asked = oneShotClose(chat.input, { runCommand: chat.runner });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(asked).slice(0, 300));
    assert.deepEqual(asked.qualityGaps, ["README skeleton"]);
    assert.match(asked.stop.repair, /name the report-only quality gaps this acceptance accepts: README skeleton\./u);
    assert.equal(existsSync(join(chat.root, ACCEPTANCE_FILE)), false, "asking records nothing");
  } finally { rmSync(chat.root, { recursive: true, force: true }); }
  const filled = oneShotFixture({ acceptance: false });
  try {
    commitReadme(filled, "# Shop\n\nStart with `npm start`.\n");
    const asked = oneShotClose(filled.input, { runCommand: filled.runner });
    assert.equal(asked.qualityGaps, undefined); assert.doesNotMatch(asked.stop.repair, /quality gaps/u);
  } finally { rmSync(filled.root, { recursive: true, force: true }); }
});

test("C73 S5a (1): a signature request with a gap is still signable: the gap changes the sentence, never the signed request or the code", () => {
  const f = signatureFixture();
  const g = signatureFixture();
  try {
    commitReadme(f, README_SKELETON_TEXT);
    const gap = oneShotClose(f.input, { runCommand: withScanEvidence(f, []) });
    const none = oneShotClose(g.input, { runCommand: withScanEvidence(g, []) });
    assert.equal(gap.stop.code, none.stop.code);
    const signed = signAcceptance(f, requestPathOf(gap.stop));
    const passed = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, { runCommand: withScanEvidence(f, []) });
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 400));
  } finally { rmSync(f.root, { recursive: true, force: true }); rmSync(g.root, { recursive: true, force: true }); }
});

test("C73 S5a (1): the closed-local summary lists the quality gaps FIRST, as a report-only line, and the three signals stay report-only", async () => {
  const { f } = await closedLocalBundleFixture({ bundle: false });
  try {
    const plain = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(plain.status, "closed-local"); assert.equal(plain.qualityGaps, undefined); assert.match(plain.message, /^The feature is closed locally\./u);
    writeFileSync(join(f.root, "README.md"), README_SKELETON_TEXT);
    const gap = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(gap.status, "closed-local", "a gap never blocks the close");
    assert.deepEqual(gap.qualityGaps, ["README skeleton"]);
    assert.match(gap.message, /^Open quality gaps \(report-only, nothing is refused\): README skeleton\. The feature is closed locally\./u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C73 S5a (2): the security triage stop states the acceptance limit and the count before the first receipt; a count within the limit adds nothing", () => {
  const eleven = Array.from({ length: 11 }, (_, index) => ({ ...H2_FINDING, path: `src/db${index}.js`, line: index + 1 })); // C73 G13: the acceptance lists dismissals per rule AND file, so eleven findings are eleven lines only in eleven files
  const f = signatureFixture();
  try {
    const stopped = oneShotClose(f.input, { runCommand: withScanEvidence(f, eleven) });
    assert.equal(stopped.stop.code, "ONESHOT-SECURITY-TRIAGE-PENDING", JSON.stringify(stopped).slice(0, 300));
    const limit = stopped.stop.repair.indexOf("11 findings need triage; acceptance admits at most 8 accepted-with-reason entries: fix at least 3");
    assert.ok(limit >= 0, stopped.stop.repair.slice(0, 600));
    assert.ok(limit < stopped.stop.repair.indexOf("--record-triage"), "the limit comes before the first recording command");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = signatureFixture();
  try {
    const stopped = oneShotClose(g.input, { runCommand: withScanEvidence(g, [H2_FINDING]) });
    assert.equal(stopped.stop.code, "ONESHOT-SECURITY-TRIAGE-PENDING");
    assert.doesNotMatch(stopped.stop.repair, /acceptance admits at most/u);
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C73 S5a (2): the overflow stop and the triage limit read the same constant, not two literals", async () => {
  const { MAX_ACCEPTED_TRIAGE_ENTRIES } = await import("../lib/security-triage-receipt.mjs");
  assert.equal(MAX_ACCEPTED_TRIAGE_ENTRIES, 8);
  const source = readFileSync(fileURLToPath(new URL("./finish-feature.mjs", import.meta.url)), "utf8");
  assert.match(source, /dismissals\.length \+ others\.length <= MAX_ACCEPTED_TRIAGE_ENTRIES/u);
  assert.ok(source.split("\n").length <= 1000, "finish-feature.mjs stays within its file-length bound");
});

test("C73 S5a (3): the Pipeline's own transient run files are recognised in one place, and a lookalike, a tracked change or another file is not", async () => {
  const messages = await import("../lib/finish-feature-close-messages.mjs");
  const support = await import("./finish-feature-support.mjs");
  assert.equal(typeof messages.isPipelineTransientRunFile, "function", "isPipelineTransientRunFile is exported");
  for (const own of [".agent-pipeline/.proof-wait-stop-codex-3f9a.json", ".claude/.proof-wait-stop-0a1b2c.json", "evidence/verify-candidate.json"]) {
    assert.equal(messages.isPipelineTransientRunFile(own), true, own);
    assert.equal(support.isCloseHeldOutput(own, "specs/feature-abc/evidence"), true, `${own} is held out of the Verify's tree and given back`);
  }
  for (const foreign of [".agent-pipeline/notes.json", ".agent-pipeline/.proof-wait-stop-codex-3f9a.json.bak", ".agent-pipeline/sub/.proof-wait-stop-x.json", "evidence/verify-candidate.json.bak", "src/evidence/verify-candidate.json", "evidence/other.json"]) {
    assert.equal(messages.isPipelineTransientRunFile(foreign), false, foreign);
    assert.equal(support.isCloseHeldOutput(foreign, "specs/feature-abc/evidence"), false, foreign);
  }
});

test("C73 S5a (3): a clean-tree route names the transient run files and their exact cleanup apart from foreign paths, and sends nothing of them to the owned-output commit", async () => {
  const { cleanTreeRouteOf } = await import("../lib/finish-feature-close-messages.mjs");
  const runnerOf = (...lines) => () => ({ status: 0, stdout: `${lines.join("\n")}\n` });
  const base = { root: "/work", stateWriter: "/plugin/scripts/pipeline-state.mjs", refuses: "the candidate Verify", then: "rerun the identical command" };
  const own = ["?? .agent-pipeline/.proof-wait-stop-codex-3f9a.json", "?? evidence/verify-candidate.json"];
  const only = cleanTreeRouteOf({ ...base, runner: runnerOf(...own) });
  assert.match(only, /Pipeline's own run files/u); assert.match(only, /\.agent-pipeline\/\.proof-wait-stop-codex-3f9a\.json/u); assert.match(only, /evidence\/verify-candidate\.json/u);
  assert.doesNotMatch(only, /commit-pipeline-owned/u, "run files are not committed");
  const mixed = cleanTreeRouteOf({ ...base, runner: runnerOf(...own, "?? src/new.js") });
  assert.match(mixed, /Pipeline's own run files/u); assert.match(mixed, /src\/new\.js/u); assert.match(mixed, /commit-pipeline-owned/u);
  for (const foreign of ["?? .agent-pipeline/notes.json", " M evidence/verify-candidate.json"]) {
    const route = cleanTreeRouteOf({ ...base, runner: runnerOf(foreign) });
    assert.doesNotMatch(route, /Pipeline's own run files/u, `${foreign} is not a transient run file`);
    assert.match(route, /uncommitted path/u);
  }
  assert.equal(cleanTreeRouteOf({ ...base, runner: runnerOf() }), null, "a clean tree has no route");
});

test("C73 S5a (3): the frozen-candidate Verify that reports status dirty names the clean-tree route with the transient run file, never 'commit the fix'; a red suite keeps its old text", () => {
  const f = oneShotFixture({ closed: true, startPhase: "tracked-close-finalized" });
  try {
    mkdirSync(join(f.root, ".agent-pipeline"), { recursive: true }); writeFileSync(join(f.root, ".agent-pipeline/.proof-wait-stop-codex-3f9a.json"), '{"proof":"p"}\n');
    const producerReports = (report) => (executable, argv) => (argv[0].split("/").at(-1) === "verify-evidence-producer.mjs" ? { status: 1, stdout: JSON.stringify(report), stderr: "" } : f.runner(executable, argv));
    const dirty = oneShotClose({ ...f.input, resumeLifecycleId: "lc-1" }, { runCommand: producerReports({ status: "dirty" }) });
    assert.deepEqual({ status: dirty.status, stage: dirty.stage, code: dirty.stop?.code }, { status: "stopped", stage: "verify-candidate-frozen", code: "ONESHOT-VERIFY-RED" }, JSON.stringify(dirty).slice(0, 400));
    assert.match(dirty.stop.repair, /Pipeline's own run files \.agent-pipeline\/\.proof-wait-stop-codex-3f9a\.json/u);
    assert.doesNotMatch(dirty.stop.repair, /commit the fix/u, "a run file is never committed");
    const red = oneShotClose({ ...f.input, resumeLifecycleId: "lc-1" }, { runCommand: producerReports({ status: "red" }) });
    assert.match(red.stop.repair, /fix what the Verify output names and commit the fix/u, "a red suite keeps its text");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C73 S5a (3): an untracked proof-wait stop marker and an earlier verify-candidate.json no longer make the rerun refuse as foreign dirt: they are held out of the tree and given back", () => {
  const f = signatureFixture();
  try {
    const { passed } = signedClose(f);
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 300));
    rewindClose(f, { onlyOwn: true });
    const marker = ".agent-pipeline/.proof-wait-stop-codex-3f9a.json";
    mkdirSync(join(f.root, ".agent-pipeline"), { recursive: true }); mkdirSync(join(f.root, "evidence"), { recursive: true });
    writeFileSync(join(f.root, marker), '{"proof":"p"}\n'); writeFileSync(join(f.root, "evidence/verify-candidate.json"), "{}\n");
    const rerun = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(rerun.status, "commit-required", JSON.stringify(rerun).slice(0, 500));
    assert.ok(rerun.stages.includes("discard-own-leftovers"), `the run files did not count as foreign dirt: ${JSON.stringify(rerun.stages)}`);
    assert.equal(readFileSync(join(f.root, marker), "utf8"), '{"proof":"p"}\n', "the marker is given back byte for byte");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C73 S5c (AGY greenfield 2026-11-30, 070_15; AC-264 closest accepted criterion, PRD and Spec unchanged) ---------------------------------------------------------------------------
// A close stopped before the acceptance (triage receipts pending, their overflow) and the agent decided to fix code: the one route back to `implementing` is named in the stop itself, as a command, never a PO override.
const FIX_CODE_LINE = /to fix code instead: node (\S+) feature-package-plan --root (\S+) --manifest specs\/feature-abc\/lifecycle\.json --next-state implementing, then node \S+ feature-package-apply --root \S+ --manifest specs\/feature-abc\/lifecycle\.json --next-state implementing --plan-sha256 <the planSha256 the plan printed>/u;
test("C73 S5c (1): the message module builds the one 'to fix code instead' line from the writer, root and manifest, on one line, without an override or a checkout", async () => {
  const messages = await import("../lib/finish-feature-close-messages.mjs");
  assert.equal(typeof messages.fixCodeInsteadLine, "function", "fixCodeInsteadLine is exported");
  const line = messages.fixCodeInsteadLine({ stateWriter: "/p/pipeline-state.mjs", root: "/r", manifest: "specs/x/lifecycle.json" });
  assert.match(line, /^to fix code instead: node \/p\/pipeline-state\.mjs feature-package-plan --root \/r --manifest specs\/x\/lifecycle\.json --next-state implementing, then node \/p\/pipeline-state\.mjs feature-package-apply --root \/r --manifest specs\/x\/lifecycle\.json --next-state implementing --plan-sha256 <the planSha256 the plan printed>/u);
  assert.doesNotMatch(line, /\n/u, "one line");
  assert.doesNotMatch(line, /override|human-decline/u, "no PO override and no decline (nobody declined) is named as the route");
  assert.match(line, /no acceptance is recorded or signed/u, "the line says when the route applies");
  assert.match(line, /do not commit them/u, "the close's own uncommitted outputs are left alone");
});

test("C73 S5c (1): the security triage stop names the route back to implementing in one line; the first line of the repair still says nothing is signed", () => {
  const f = signatureFixture();
  try {
    const stopped = oneShotClose(f.input, { runCommand: withScanEvidence(f, [H2_FINDING]) });
    assert.equal(stopped.stop.code, "ONESHOT-SECURITY-TRIAGE-PENDING", JSON.stringify(stopped).slice(0, 300));
    const found = FIX_CODE_LINE.exec(stopped.stop.repair);
    assert.ok(found !== null, stopped.stop.repair.slice(0, 900));
    assert.equal(found[1], STATE_WRITER, "the real writer path");
    assert.equal(stopped.stop.repair.split("\n").filter((line) => line.includes("to fix code instead:")).length, 1, "named once, on one line");
    assert.doesNotMatch(stopped.stop.repair, /--human-decline/u, "a decline is the human's answer: it is not the route of an agent that decided to fix code");
    nothingRecorded(f);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C73 S5c (1): the receipts overflow stop names the same route back, and its other wording is unchanged", async () => {
  const many = signatureFixture();
  try {
    await writeReceipts(many, Array.from({ length: 9 }, (_, n) => receiptOf(fakeId(n + 10))));
    const stopped = oneShotClose(many.input, { runCommand: withScanEvidence(many, Array.from({ length: 9 }, (_, n) => fakeFinding(n + 10))) });
    assert.equal(stopped.stop.code, "ONESHOT-TRIAGE-RECEIPTS-OVERFLOW", JSON.stringify(stopped).slice(0, 300));
    assert.ok(FIX_CODE_LINE.test(stopped.stop.repair), stopped.stop.repair.slice(0, 1200));
    assert.match(stopped.stop.repair, /nothing was written; the signed acceptance lists every dismissal and never cuts one/u, "the old wording stays");
    assert.equal(stopped.stop.repair.split("\n").filter((line) => line.includes("to fix code instead:")).length, 1);
    nothingRecorded(many);
  } finally { rmSync(many.root, { recursive: true, force: true }); }
});

test("C73 S5c (1): the file-length bound holds and the new line lives in the message module, not in finish-feature.mjs", () => {
  const source = readFileSync(fileURLToPath(new URL("./finish-feature.mjs", import.meta.url)), "utf8");
  assert.ok(source.split("\n").length <= 1000, "finish-feature.mjs stays within its file-length bound");
  assert.doesNotMatch(source, /to fix code instead:/u, "the sentence is built in lib/finish-feature-close-messages.mjs");
});

// ---- C73 G13 (AG4, AGY greenfield 2026-11-30; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged) -----------------------------------------------------------------
// A close that stops BEFORE the acceptance signature leaves no uncommitted tracked change (the package manifest the stages moved to `completed`), so the next dispatch is admitted; and the acceptance lists dismissals
// aggregated per rule and file, so eleven dismissals fit the cap of 8 lines. The fixture commits a real manifest and its package-apply stand-in really rewrites it (the plain stand-in writes nothing).
const LIFECYCLE_FILE = "specs/feature-abc/lifecycle.json";
function commitManifest(f) { writeFileSync(join(f.root, LIFECYCLE_FILE), `${JSON.stringify({ state: "draft" })}\n`); f.git("add", "--", LIFECYCLE_FILE); f.git("commit", "-q", "-m", "baseline package manifest"); }
const manifestRunner = (f, base, { failApplyTo = null, failRegister = false } = {}) => (executable, argv) => {
  const script = Array.isArray(argv) ? String(argv[0]).split("/").at(-1) : "";
  if (script === "register-feature-package.mjs" && failRegister) { writeFileSync(join(f.root, LIFECYCLE_FILE), `${JSON.stringify({ state: "draft", registered: true })}\n`); return { status: 2, stdout: "", stderr: "register refused\n" }; }
  if (script === "pipeline-state.mjs" && argv[1] === "feature-package-apply") {
    const next = argv[argv.indexOf("--next-state") + 1];
    if (failApplyTo === next) return { status: 2, stdout: "", stderr: "Error: package move refused\n" };
    writeFileSync(join(f.root, LIFECYCLE_FILE), `${JSON.stringify({ state: next, candidate: { commit: f.git("rev-parse", "HEAD").trim() } })}\n`);
  }
  return base(executable, argv);
};
const trackedChanges = (f) => f.git("status", "--porcelain", "--untracked-files=no").trim();
async function assertNextDispatchAdmitted(f) {
  const { evaluateNativeGoldfishParentCall } = await import("../lib/agy-native-goldfish.mjs");
  assert.equal(trackedChanges(f), "", "no tracked path is uncommitted");
  assert.equal(readFileSync(join(f.root, LIFECYCLE_FILE), "utf8"), `${JSON.stringify({ state: "draft" })}\n`, "the manifest is what HEAD holds");
  const verdict = evaluateNativeGoldfishParentCall({ workspacePaths: [f.root] }, [{ TypeName: "goldfish-implementor", Workspace: "branch" }]);
  assert.deepEqual({ ok: verdict.ok, codeWriter: verdict.codeWriter }, { ok: true, codeWriter: true }, JSON.stringify(verdict).slice(0, 300));
}
const mediumIn = (count, pathOf = (index) => `src/view${index}.js`) => Array.from({ length: count }, (_, index) => ({ ...H2_FINDING, rule: "pipeline-default-dom-sink", path: pathOf(index), line: index + 1 }));

test("C73 G13 (1) journey: a close that stops on the pending triage and then on the receipts overflow leaves no uncommitted tracked change, keeps the scan evidence the fixed receipts need, and the next dispatch is admitted; fixing three findings lets the rerun reach the signature", async () => {
  const f = signatureFixture(); commitManifest(f);
  try {
    const findings = mediumIn(11);
    const run = manifestRunner(f, withScanEvidence(f, findings));
    const pending = oneShotClose(f.input, { runCommand: run });
    assert.equal(pending.stop.code, "ONESHOT-SECURITY-TRIAGE-PENDING", JSON.stringify(pending).slice(0, 300));
    await assertNextDispatchAdmitted(f);
    assert.equal(existsSync(join(f.root, "evidence/security-latest.json")), true, "the scan evidence the receipts are recorded against stays");
    await writeReceipts(f, findings.map((finding) => receiptOf(w3SecurityFindingId(finding))));
    const overflow = oneShotClose(f.input, { runCommand: run });
    assert.equal(overflow.stop.code, "ONESHOT-TRIAGE-RECEIPTS-OVERFLOW", JSON.stringify(overflow).slice(0, 300));
    await assertNextDispatchAdmitted(f);
    assert.equal(existsSync(join(f.root, "evidence/security-latest.json")), true, "the scan evidence stays: a fixed receipt is recorded against it");
    await writeReceipts(f, [...findings.map((finding) => receiptOf(w3SecurityFindingId(finding))), ...findings.slice(0, 3).map((finding) => receiptOf(w3SecurityFindingId(finding), { decision: "fixed", reason: "replaced by textContent" }))]);
    const asked = oneShotClose(f.input, { runCommand: run });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 400));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C73 G13 (1): an overflow stop restores the manifest an EARLIER call left at completed (the acceptance-ask stop leaves it by design), and the acceptance-ask stop itself keeps it", async () => {
  const f = signatureFixture(); commitManifest(f);
  try {
    const findings = [...mediumIn(8), fakeFinding(99)]; // the ninth is low: it needs no receipt of its own, a receipt for it is a ninth dismissal
    const run = manifestRunner(f, withScanEvidence(f, findings));
    await writeReceipts(f, findings.slice(0, 8).map((finding) => receiptOf(w3SecurityFindingId(finding)))); // eight lines fit the cap, so the first call reaches the signature stop
    const asked = oneShotClose(f.input, { runCommand: run });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 300));
    assert.equal(JSON.parse(readFileSync(join(f.root, LIFECYCLE_FILE), "utf8")).state, "completed", "the signature stop keeps its evidence for the signed rerun (the PO's step)");
    await writeReceipts(f, findings.map((finding) => receiptOf(w3SecurityFindingId(finding))));
    const overflow = oneShotClose(f.input, { runCommand: run });
    assert.equal(overflow.stop.code, "ONESHOT-TRIAGE-RECEIPTS-OVERFLOW", JSON.stringify(overflow).slice(0, 300));
    await assertNextDispatchAdmitted(f);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C73 G13 (1): every other stop between the first write and the acceptance ask restores the manifest: a refused register, a refused move to completed", async () => {
  for (const options of [{ failRegister: true }, { failApplyTo: "completed" }]) {
    const f = signatureFixture(); commitManifest(f);
    try {
      const stopped = oneShotClose(f.input, { runCommand: manifestRunner(f, withScanEvidence(f, []), options) });
      assert.equal(stopped.status, "stopped", JSON.stringify(stopped).slice(0, 300));
      assert.notEqual(stopped.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(options));
      await assertNextDispatchAdmitted(f);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});

test("C73 G13 (1): a tracked path that is not the close's own output keeps the stop from restoring anything (a person's work is never overwritten)", async () => {
  const f = signatureFixture(); commitManifest(f);
  try {
    const findings = mediumIn(11);
    writeFileSync(join(f.root, "README.md"), "# a person's edit\n"); f.git("add", "--", "README.md"); f.git("commit", "-q", "-m", "readme"); writeFileSync(join(f.root, "README.md"), "# a person's newer edit\n");
    const pending = oneShotClose(f.input, { runCommand: manifestRunner(f, withScanEvidence(f, findings)) });
    assert.equal(pending.stop.code, "ONESHOT-SECURITY-TRIAGE-PENDING", JSON.stringify(pending).slice(0, 300));
    assert.equal(readFileSync(join(f.root, "README.md"), "utf8"), "# a person's newer edit\n", "the foreign edit is untouched");
    assert.equal(JSON.parse(readFileSync(join(f.root, LIFECYCLE_FILE), "utf8")).state, "completed", "with a foreign tracked change in the tree nothing is restored: the stop cannot tell what is whose");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C73 G13 (2) journey: eleven accepted dismissals of one rule in three files are three lines of the signed acceptance; the signature passes, the record keeps the list, and every finding id stays in the receipt file", async () => {
  const f = signatureFixture();
  try {
    const findings = mediumIn(11, (index) => (index < 4 ? "src/a.js" : index < 8 ? "src/b.js" : "src/c.js"));
    const deps = { runCommand: withScanEvidence(f, findings) };
    assert.equal(oneShotClose(f.input, deps).stop.code, "ONESHOT-SECURITY-TRIAGE-PENDING", "the first call writes the scan evidence and stops on the pending triage"); // the real order: scan evidence, then the receipts, then the acceptance
    await writeReceipts(f, findings.map((finding) => receiptOf(w3SecurityFindingId(finding))));
    const asked = oneShotClose(f.input, deps);
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 400));
    const requestPath = requestPathOf(asked.stop);
    const request = JSON.parse(readFileSync(join(f.root, requestPath), "utf8"));
    assert.equal(request.openChecks.length, 4, request.openChecks.join("\n"));
    assert.equal(request.openChecks.filter((check) => check.startsWith(DISMISSAL_PREFIX)).length, 3);
    assert.equal(request.openChecks.at(-1), STANDING_CHECK);
    const signed = signAcceptance(f, requestPath);
    const passed = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, deps);
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 500));
    assert.deepEqual(readAcceptanceRecord(f.root, "feature-abc").openChecks, request.openChecks, "the record keeps the signed list");
    const stored = JSON.parse(readFileSync(join(f.root, "project/security-triage-receipts.json"), "utf8"));
    assert.deepEqual(stored.receipts.map((entry) => entry.findingId).sort(), findings.map((finding) => w3SecurityFindingId(finding)).sort(), "no dismissal is dropped");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---- C73 G3 (AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): the close and the acceptance re-derive their open lists from current evidence ----------------------
test("C73 G3 (CX9): a caller-named 'Verify pending' check is dropped once the close's own candidate Verify passed, named in the result; any other check, a mixed one included, stays", async () => {
  const { refreshOpenChecks } = await import("../lib/close-acceptance-record.mjs");
  assert.equal(typeof refreshOpenChecks, "function", "the refresh exists");
  assert.deepEqual(refreshOpenChecks(["Full Verify pending", "real device check", "Full Verify pending and a real-device check", "final verify: not yet run"]),
    { checks: ["real device check", "Full Verify pending and a real-device check"], dropped: ["Full Verify pending", "final verify: not yet run"] });
  assert.deepEqual(refreshOpenChecks(null), { checks: null, dropped: [] });
  const f = oneShotFixture({ acceptance: false });
  try {
    const stopped = oneShotClose({ ...f.input, openChecks: ["Full Verify pending", "real device check"] }, { runCommand: f.runner });
    assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(stopped).slice(0, 300));
    assert.match(stopped.stop.reason, /real device check/u); assert.doesNotMatch(stopped.stop.reason, /Full Verify pending/u);
    assert.doesNotMatch(stopped.stop.repair, /Full Verify pending/u, "the rerun command does not carry the stale check");
    assert.deepEqual(stopped.verify.staleOpenChecksDropped, ["Full Verify pending"]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

const G3_HISTORY = (round) => [{ verdict: { status: "findings" }, findings: [{ id: `CRF-${round}-1`, priorFindingId: null, severity: "low", status: "open" }] },
  { verdict: { status: "no-findings" }, findings: [{ id: `CRF-${round}-1`, priorFindingId: `CRF-${round}-1`, severity: "low", status: "fixed" }] }];
test("C73 G3 (AG3): a minor that a later passing round marked fixed is not exported as open; one no passing round resolved is; an unreadable course exports everything", () => {
  const round2 = "b".repeat(32);
  const run = (deps) => {
    const f = oneShotFixture({ handover: true });
    try {
      mkdirSync(join(f.root, "specs/feature-abc/evidence"), { recursive: true });
      writeFileSync(join(f.root, "specs/feature-abc/evidence", `critic-lineage-${"1".repeat(64)}.json`), `${JSON.stringify({ rounds: [{ packetId: round2 }, { packetId: f.packetId }] })}\n`);
      const verdicts = { [round2]: [{ severity: "minor", gap: "fixed in a later round" }], [f.packetId]: [{ severity: "minor", gap: "still open" }] };
      const result = oneShotClose(f.input, { runCommand: f.runner, readConsumedCandidateResultFn: ({ packetId }) => ({ result: { verdict: { findings: verdicts[packetId] } } }), ...deps });
      assert.equal(result.status, "commit-required", JSON.stringify(result).slice(0, 300));
      return { result, items: readdirSync(join(f.root, "backlog/items")).filter((name) => name.includes("-open-minor-")), handover: readFileSync(join(f.root, "docs/state.md"), "utf8"), packetId: f.packetId };
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  };
  const reconciled = run({ resolveCriticCourseFn: () => ({ history: G3_HISTORY(round2) }) });
  assert.deepEqual(reconciled.items.map((name) => name.includes(`crf-${reconciled.packetId}-1`)), [true], reconciled.items.join());
  assert.ok(!reconciled.handover.includes(`CRF-${round2}-1`) && reconciled.handover.includes(`CRF-${reconciled.packetId}-1`));
  assert.match(reconciled.result.openMinors, /1 open/u); assert.match(reconciled.result.openMinors, /1 resolved by a later passing Critic round/u);
  for (const resolveCriticCourseFn of [() => { throw new Error("unreadable"); }, () => ({ history: [] }), () => ({ history: [{ verdict: { status: "failed" }, findings: G3_HISTORY(round2)[1].findings }] })]) {
    assert.equal(run({ resolveCriticCourseFn }).items.length, 2, "nothing a passing round resolved is dropped");
  }
});

test("C73 G3 (item 6): review evidence an earlier step left untracked under the feature's evidence directory is held out of the Verify's tree (the close commit carries it); foreign dirt and modified tracked files are not touched", async () => {
  const { holdCloseOwnOutputs } = await import("../lib/close-own-output.mjs");
  const dir = mkdtempSync(join(tmpdir(), "g3-hold-"));
  try {
    const review = "specs/feature-abc/evidence/critic/0123456789abcdef0123456789abcdef/report.md";
    mkdirSync(dirname(join(dir, review)), { recursive: true }); writeFileSync(join(dir, review), "review\n");
    const at = (...lines) => ({ runner: () => ({ status: 0, stdout: `${lines.join("\n")}\n` }), atStart: lines.map((line) => ({ tracked: !line.startsWith("??"), path: line.slice(3) })) });
    const run = (...lines) => holdCloseOwnOutputs({ ...at(...lines), root: dir, featureId: "feature-abc" });
    assert.deepEqual(run(`?? ${review}`).map(({ path }) => path), [review]);
    assert.equal(existsSync(join(dir, review)), false, "held out of the tree for the Verify");
    writeFileSync(join(dir, review), "review\n");
    assert.deepEqual(run(`?? ${review}`, "?? src/new.js"), [], "foreign dirt beside it: nothing is touched");
    assert.deepEqual(run(` M ${review}`), [], "a modified tracked file is a person's work");
    assert.equal(existsSync(join(dir, review)), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C73 G3 (item 4): the clean-tree route and the Verify-dirty stop name each dirty file with its kind (untracked, modified, deleted)", async () => {
  const { cleanTreeRouteOf } = await import("../lib/finish-feature-close-messages.mjs");
  const route = cleanTreeRouteOf({ runner: () => ({ status: 0, stdout: "?? docs/draft.md\n M src/a.js\n D src/b.js\n" }), root: "/work", stateWriter: "/plugin/scripts/pipeline-state.mjs", refuses: "the candidate Verify", then: "rerun" });
  assert.match(route, /the work tree has 3 uncommitted path\(s\) \(untracked docs\/draft\.md, modified src\/a\.js, deleted src\/b\.js\)/u);
  const f = oneShotFixture({ closed: true, startPhase: "tracked-close-finalized" });
  try {
    mkdirSync(join(f.root, "docs"), { recursive: true }); writeFileSync(join(f.root, "docs/draft.md"), "x\n");
    const dirty = oneShotClose({ ...f.input, resumeLifecycleId: "lc-1" }, { runCommand: (executable, argv) => (argv[0].split("/").at(-1) === "verify-evidence-producer.mjs" ? { status: 1, stdout: JSON.stringify({ status: "dirty" }), stderr: "" } : f.runner(executable, argv)) });
    assert.equal(dirty.stop.code, "ONESHOT-VERIFY-RED", JSON.stringify(dirty).slice(0, 300));
    assert.match(dirty.stop.reason, /untracked docs\/draft\.md/u, "the REASON (the compact stdout keeps it, the repair moves to stderr) names the file");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C73 G3 (item 8): the remoteSetup line names the whole push set-up chain in order: remote, promote (own commit), security scan, push-init, and the flow document", async () => {
  const { readRepositoryModeFacts } = await import("../lib/finish-feature-close-messages.mjs");
  const { remoteSetup } = readRepositoryModeFacts({ root: "/work", rawGit: () => "", declaredRepositoryModeFn: () => ({ mode: "local-only" }) });
  assert.match(remoteSetup.next, /git remote add[\s\S]*repository-mode-promote\.mjs[\s\S]*own commit[\s\S]*security-scan[\s\S]*push-init[\s\S]*docs\/push-release-flow\.md/u, remoteSetup.next);
});

import { telemetryRunFacts as w4bTelemetryRun } from "./finish-feature-support.mjs";
test("C74 W4b C47: the close fills its telemetry facts from the usage ledger when it is readable (through the exported core) and keeps the stated reason when it is not", () => {
  const digest = { status: "available", summary: { recordCount: 3, toolCallCount: 7, toolsByName: {}, refusalsByCode: {}, firstTimestamp: "2026-09-01T09:00:00.000Z", lastTimestamp: "2026-09-01T09:00:10.000Z", completeness: "complete", incompleteReasons: [], usage: { status: "unavailable" }, childSessions: [] }, records: [] };
  const audit = (options) => (options.sessionId === undefined ? { status: "available", runner: "claude", total: 1, sessions: [{ sessionId: "s1" }] } : digest);
  const facts = w4bTelemetryRun("/work", { audit, env: {} });
  assert.equal(facts.runner, "claude");
  assert.equal(facts.sessions, 1);
  assert.equal(facts.toolCalls, 7);
  assert.equal(facts.completeness, "complete");
  assert.equal(w4bTelemetryRun("/work", { audit: () => ({ status: "unavailable", reason: "no-sessions-directory" }), env: {} }), null, "an unreadable ledger fills nothing");
  assert.equal(w4bTelemetryRun("/work", { audit: (options) => (options.sessionId === undefined ? { status: "available", runner: "claude", total: 0, sessions: [] } : digest), env: {} }), null, "a ledger with no session fills nothing");
  const f = oneShotFixture();
  try {
    const filled = oneShotClose(f.input, { runCommand: f.runner, telemetryRunFn: () => facts });
    assert.equal(filled.status, "commit-required", JSON.stringify(filled).slice(0, 300));
    assert.deepEqual(filled.telemetryRun, facts, "the result carries the ledger's run facts");
    assert.match(filled.telemetryEmpty, /telemetry\/costs\.md/u, "the file-hash reason stays: no costs.md was hashed");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
  const g = oneShotFixture();
  try {
    const plain = oneShotClose(g.input, { runCommand: g.runner, telemetryRunFn: () => null });
    assert.equal(Object.hasOwn(plain, "telemetryRun"), false);
    assert.match(plain.telemetryEmpty, /usage-ledger\.mjs/u, "the stated reason is kept when the ledger is not readable");
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C74 W4b F:127: the close names the configured push target and the exact push-chain command, read from local git configuration with no network probe", async () => {
  const { readPushTargetFacts } = await import("../lib/finish-feature-close-messages.mjs");
  const calls = [];
  const git = (table) => (args) => { calls.push(args.join(" ")); return table[args.join(" ")] ?? null; };
  const upstream = readPushTargetFacts({ root: "/work", rawGit: git({ "symbolic-ref --short -q HEAD": "feat/x", "config --get branch.feat/x.remote": "upstream", "config --get branch.feat/x.merge": "refs/heads/feat/x", remote: "origin\nupstream" }) });
  assert.equal(upstream.status, "configured");
  assert.equal(upstream.remote, "upstream");
  assert.equal(upstream.destination, "refs/heads/feat/x");
  assert.match(upstream.command, /^node <plugin-root>\/scripts\/push-init\.mjs --root \/work --by <name> --remote upstream --destination refs\/heads\/feat\/x$/u);
  assert.match(upstream.probes, /none/u);
  assert.equal(calls.some((call) => /ls-remote|^gh |--help/u.test(call)), false, calls.join(" | "));
  const sole = readPushTargetFacts({ root: "/work", by: "APS", rawGit: git({ "symbolic-ref --short -q HEAD": "main", remote: "publish" }) });
  assert.equal(sole.remote, "publish");
  assert.equal(sole.destination, "refs/heads/main");
  assert.match(sole.command, /--by APS /u);
  const many = readPushTargetFacts({ root: "/work", rawGit: git({ "symbolic-ref --short -q HEAD": "main", remote: "a\nb" }) });
  assert.equal(many.status, "unconfigured");
  assert.deepEqual(many.remotes, ["a", "b"]);
  assert.equal(readPushTargetFacts({ root: "/work", rawGit: git({}) }).status, "unconfigured");
  const f = closedLocalFixture();
  try {
    assert.equal(Object.hasOwn(oneShotClose(f.resumed, { runCommand: f.runner }), "pushTarget"), false, "no remote: nothing to name");
    f.git("remote", "add", "publish", "https://example.invalid/x.git");
    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local", JSON.stringify(done).slice(0, 300));
    assert.equal(done.pushTarget.remote, "publish");
    assert.match(done.pushTarget.command, /push-init\.mjs --root \S+ --by \S+ --remote publish --destination refs\/heads\/\S+$/u);
    assert.match(done.message, /push target publish/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C77-W2 GF16-3 (1): oneShotClose auto-heals SDC-AUTHORITY-CAS catalogue-source-closure and COR-BINDING-HELD once and retries", () => {
  const f = oneShotFixture();
  try {
    let sawVerify = false;
    const heals = [];
    const runner = (executable, argv) => {
      const script = executable === "git" ? "git" : String(argv?.[0] ?? "").split("/").at(-1);
      if (script === "verify-evidence-producer.mjs" && !sawVerify) {
        sawVerify = true;
        return { status: 2, stdout: JSON.stringify({ code: "SDC-AUTHORITY-CAS", reason: "catalogue-source-closure" }), stderr: "SDC-AUTHORITY-CAS: catalogue-source-closure\n" };
      }
      return f.runner(executable, argv);
    };
    const repairRun = (executable, argv) => {
      heals.push([String(argv?.[0] ?? "").split("/").at(-1), ...argv.slice(1)]);
      return { status: 0, stdout: JSON.stringify({ status: "healed" }), stderr: "" };
    };
    const res = oneShotClose(f.input, { runCommand: runner, authorityRepairRun: repairRun });
    assert.equal(res.status, "commit-required", JSON.stringify(res).slice(0, 400));
    assert.equal(heals.length, 1);
    assert.equal(heals[0][0], "session-authority-repair.mjs");
    assert.equal(heals[0][1], "heal");
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const g = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "agent" });
  try {
    let sawBindingHeld = false;
    const routineHeals = [];
    const runner = (executable, argv) => {
      const script = executable === "git" ? "git" : String(argv?.[0] ?? "").split("/").at(-1);
      if (script === "pipeline-state.mjs" && argv[1] === "continuity-result-bootstrap-plan" && !sawBindingHeld) {
        sawBindingHeld = true;
        return { status: 2, stdout: JSON.stringify({ code: "COR-BINDING-HELD", reason: "stale binding held" }), stderr: "COR-BINDING-HELD: stale binding held\n" };
      }
      if (script === "routine-repair.mjs") {
        routineHeals.push(argv.slice(1));
        return { status: 0, stdout: JSON.stringify({ status: "applied" }), stderr: "" };
      }
      return g.runner(executable, argv);
    };
    const res = oneShotClose(g.input, { runCommand: runner });
    assert.notEqual(res.stop?.code, "COR-BINDING-HELD", JSON.stringify(res).slice(0, 400));
    assert.equal(routineHeals.length, 1);
    assert.deepEqual(routineHeals[0].slice(0, 4), ["run", "heal", "--root", g.root]);
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C77-W2 GF16-3 (2): oneShotClose auto-commits written critic addenda and continues straight to Verify", () => {
  const f = oneShotFixture({ addendaWritten: true });
  try {
    const addendumPath = "specs/feature-abc/evidence/critic-addendum-r1.json";
    writeFileSync(join(f.root, addendumPath), JSON.stringify({ round: 1, passed: true }) + "\n");
    const runner = (executable, argv) => {
      const res = f.runner(executable, argv);
      if (executable !== "git" && argv?.[0]?.endsWith("close-coordinator.mjs") && argv[1] === "critic-addenda" && res.status === 0) {
        f.addendaCommitted();
      }
      return res;
    };
    const res = oneShotClose(f.input, { runCommand: runner });
    assert.equal(res.status, "commit-required", JSON.stringify(res).slice(0, 400));
    assert.ok(f.calls.includes("verify-evidence-producer.mjs"), "auto-committed addenda and continued directly to Verify");
    assert.ok(res.stages.includes("critic-addenda"));
    assert.ok(res.stages.includes("critic-addenda-auto-committed"));
    assert.match(f.git("log", "-n", "2", "--oneline"), /bind the Critic course|critic/iu);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C77-W2 GF16-3 (3): oneShotClose auto-reconciles agent-runnable FPR-MANIFEST-CONFLICT once and retries; PO-signed reconcile still stops", () => {
  const f = oneShotFixture();
  try {
    let conflicted = false;
    const reconciles = [];
    const runner = (executable, argv) => {
      const script = executable === "git" ? "git" : String(argv?.[0] ?? "").split("/").at(-1);
      if (script === "register-feature-package.mjs" && !conflicted) {
        conflicted = true;
        return {
          status: 2,
          stdout: JSON.stringify({
            status: "refused",
            code: "FPR-MANIFEST-CONFLICT",
            manifestPath: "specs/feature-abc/lifecycle.json",
            reason: "Mutable (specs/feature-abc/spec.md): run node pipeline-state.mjs feature-package-rebind-mutable --root " + f.root + " --manifest specs/feature-abc/lifecycle.json (agent-run, no signature)",
          }),
          stderr: "",
        };
      }
      if (script === "pipeline-state.mjs" && argv[1] === "feature-package-rebind-mutable") {
        reconciles.push(argv.slice(1));
        return { status: 0, stdout: JSON.stringify({ status: "rebound" }), stderr: "" };
      }
      return f.runner(executable, argv);
    };
    const res = oneShotClose(f.input, { runCommand: runner });
    assert.equal(res.status, "commit-required", JSON.stringify(res).slice(0, 400));
    assert.equal(reconciles.length, 1);
    assert.ok(res.stages.includes("feature-package-auto-reconciled"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const poGated = oneShotFixture();
  try {
    let reconcileAttempted = false;
    const runner = (executable, argv) => {
      const script = executable === "git" ? "git" : String(argv?.[0] ?? "").split("/").at(-1);
      if (script === "register-feature-package.mjs") {
        return {
          status: 2,
          stdout: JSON.stringify({
            status: "refused",
            code: "FPR-MANIFEST-CONFLICT",
            manifestPath: "specs/feature-abc/lifecycle.json",
            reason: "Immutable or append-only (specs/feature-abc/evidence/verify-old.json): feature-package-reconcile ceremony needs the PO's own signature",
          }),
          stderr: "",
        };
      }
      if (script === "pipeline-state.mjs" && (argv[1] === "feature-package-rebind-mutable" || argv[1] === "feature-package-reconcile")) {
        reconcileAttempted = true;
      }
      return poGated.runner(executable, argv);
    };
    const res = oneShotClose(poGated.input, { runCommand: runner });
    assert.equal(res.status, "stopped", JSON.stringify(res).slice(0, 400));
    assert.equal(res.stage, "register-verify-evidence");
    assert.equal(reconcileAttempted, false, "PO-signed manifest conflict must never auto-reconcile");
  } finally { rmSync(poGated.root, { recursive: true, force: true }); }
});

test("C77-W2 GF16-3 (4): oneShotClose cleans stale untracked self-produced Verify artifacts on dirty failure and retries, while foreign dirty files still stop", () => {
  const f = oneShotFixture();
  try {
    writeFileSync(join(f.root, "specs/feature-abc/evidence/verify-candidate.json"), "{\"stale\":true}\n");
    mkdirSync(join(f.root, "evidence"), { recursive: true });
    writeFileSync(join(f.root, "evidence/stale-verify.json"), "{\"stale\":true}\n");
    const runner = (executable, argv) => {
      const script = executable === "git" ? "git" : String(argv?.[0] ?? "").split("/").at(-1);
      if (script === "verify-evidence-producer.mjs") {
        if (existsSync(join(f.root, "evidence/stale-verify.json"))) {
          return { status: 1, stdout: JSON.stringify({ status: "dirty", dirty: ["evidence/stale-verify.json"] }), stderr: "" };
        }
      }
      return f.runner(executable, argv);
    };
    const res = oneShotClose(f.input, { runCommand: runner });
    assert.equal(res.status, "commit-required", JSON.stringify(res).slice(0, 400));
    assert.ok(res.stages.includes("verify-dirty-self-cleaned"));
    assert.equal(existsSync(join(f.root, "evidence/stale-verify.json")), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const foreign = oneShotFixture();
  try {
    writeFileSync(join(foreign.root, "notes.txt"), "foreign uncommitted edit\n");
    const runner = (executable, argv) => {
      const script = executable === "git" ? "git" : String(argv?.[0] ?? "").split("/").at(-1);
      if (script === "verify-evidence-producer.mjs") {
        return { status: 1, stdout: JSON.stringify({ status: "dirty", dirty: ["notes.txt"] }), stderr: "" };
      }
      return foreign.runner(executable, argv);
    };
    const res = oneShotClose(foreign.input, { runCommand: runner });
    assert.equal(res.status, "stopped", JSON.stringify(res).slice(0, 400));
    assert.equal(res.stop.code, "ONESHOT-VERIFY-RED");
    assert.equal(existsSync(join(foreign.root, "notes.txt")), true, "foreign dirty file is preserved");
  } finally { rmSync(foreign.root, { recursive: true, force: true }); }
});

test("C77-W2 GF16-16: skeleton README blocks close with CLOSE-README-SKELETON for feature/epic when AGENTS.md asks for a current README, stays notice-only for mini, and passes when filled", () => {
  const agents = "# Project\n\nThe root `README.md` says how to start and test the project; keep it current.\n";
  const skeleton = "# Shop\n\n## How to start\n\nNot filled yet.\n\n## How to test\n\nNot filled yet.\n";
  const filled = "# Shop\n\n## How to start\n\nRun `npm start`.\n\n## How to test\n\nRun `npm test`.\n";
  const setProfile = (f, profile) => {
    const cur = JSON.parse(readFileSync(join(f.root, STATE_PATH), "utf8"));
    writeFileSync(join(f.root, STATE_PATH), `${JSON.stringify({ ...cur, planSubmission: { profile } })}\n`);
    writeFileSync(join(f.root, "AGENTS.md"), agents);
    f.git("add", "--", STATE_PATH, "AGENTS.md");
    f.git("commit", "-q", "-m", `chore: set profile ${profile}`);
  };

  for (const profile of ["feature", "epic"]) {
    const blocked = oneShotFixture();
    try {
      setProfile(blocked, profile);
      commitReadme(blocked, skeleton);
      const res = oneShotClose(blocked.input, { runCommand: blocked.runner });
      assert.equal(res.status, "stopped", `${profile}: ${JSON.stringify(res).slice(0, 300)}`);
      assert.equal(res.stage, "readme-gate");
      assert.equal(res.stop.code, "CLOSE-README-SKELETON");
      assert.match(res.stop.reason, /How to start[\s\S]*How to test/u);
      assert.match(res.stop.repair, /How to start[\s\S]*How to test/u);
      assert.deepEqual(blocked.calls, [], "blocks before running Verify");
    } finally { rmSync(blocked.root, { recursive: true, force: true }); }
  }

  const mini = oneShotFixture({ acceptance: false });
  try {
    setProfile(mini, "mini");
    commitReadme(mini, skeleton);
    const res = oneShotClose(mini.input, { runCommand: mini.runner });
    assert.equal(res.stop?.code, "ONESHOT-ACCEPTANCE-REQUIRED", `mini stays non-blocking at readme-gate: ${JSON.stringify(res).slice(0, 300)}`);
    assert.deepEqual(res.qualityGaps, ["README skeleton"]);
  } finally { rmSync(mini.root, { recursive: true, force: true }); }

  const ok = oneShotFixture();
  try {
    setProfile(ok, "feature");
    commitReadme(ok, filled);
    const res = oneShotClose(ok.input, { runCommand: ok.runner });
    assert.equal(res.status, "commit-required", JSON.stringify(res).slice(0, 300));
    assert.equal(res.qualityGaps, undefined);
  } finally { rmSync(ok.root, { recursive: true, force: true }); }
});

test("C80-W4-4B D3: --po-test-note is parsed, validated, recorded as confirmed-by-po-in-chat in acceptance.md and docs/state.md, and stale proof-wait.mjs repair text is removed", async () => {
  const { FINISH_HELP, parseOneShot } = await import("./finish-feature-support.mjs");
  const { isCloseWrittenAcceptanceSection, parseAcceptanceRecord } = await import("../lib/close-acceptance-record-read.mjs");
  assert.match(FINISH_HELP, /--po-test-note/u);
  const parsed = parseOneShot(["--one-shot", "--by", "tester", "--architecture-impact", "no-architecture-impact", "--po-test-note", "PO tested checkout manually"]);
  assert.equal(parsed.poTestNote, "PO tested checkout manually");

  const f = oneShotFixture({ handover: true });
  try {
    assert.throws(() => oneShotClose({ ...f.input, poTestNote: "/Users/private/path" }, { runCommand: f.runner }), (err) => err?.code === "FINISH-PO-TEST-NOTE");
    const res = oneShotClose({ ...f.input, poTestNote: "PO verified flow on staging (v2)" }, { runCommand: f.runner, nowFn: () => "2026-12-06T12:00:00.000Z" });
    assert.equal(res.status, "commit-required", JSON.stringify(res).slice(0, 400));
    const acceptanceText = readFileSync(join(f.root, "specs", "feature-abc", "acceptance.md"), "utf8");
    assert.match(acceptanceText, /\*\*PO manual test confirmation \(confirmed-by-po-in-chat\):\*\* PO verified flow on staging \(v2\) \(2026-12-06T12:00:00\.000Z\)/u);
    assert.equal(isCloseWrittenAcceptanceSection(acceptanceText), true, "close-written acceptance section remains valid with poTestNote");
    const parsedRec = parseAcceptanceRecord(acceptanceText);
    assert.deepEqual(parsedRec.poTestNote, { note: "PO verified flow on staging (v2)", recordedAt: "2026-12-06T12:00:00.000Z" });
    const handoverLines = (await import("../lib/close-acceptance-record.mjs")).closedHandoverLines(f.root, "feature-abc", null);
    assert.ok(handoverLines.some((l) => l.includes("confirmed-by-po-in-chat") && l.includes("PO verified flow on staging (v2)")));
    const src = readFileSync(new URL("./finish-feature.mjs", import.meta.url), "utf8");
    assert.doesNotMatch(src, /proof-wait\.mjs --proof/u, "stale proof-wait.mjs repair instructions are removed");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C81-8: discard-own-leftovers rolls back untracked verify-final.json and untracked evidence/verify-latest.json while preserving CFC-2 foreign and tracked protections", () => {
  const f = oneShotFixture({ verifyRed: true });
  try {
    const manifest = join(f.root, "specs/feature-abc/lifecycle.json");
    const verifyFinal = join(f.root, "specs/feature-abc/evidence/verify-final.json");
    const verifyLatest = join(f.root, "evidence/verify-latest.json");
    writeFileSync(manifest, "{\"state\":\"implementing\"}\n");
    f.git("add", "-A");
    f.git("commit", "-q", "-m", "package");

    // 1. Tracked-modified lifecycle.json + untracked verify-final.json -> rolled back
    writeFileSync(manifest, "{\"state\":\"completed\"}\n");
    writeFileSync(verifyFinal, "{}\n");
    oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(readFileSync(manifest, "utf8"), "{\"state\":\"implementing\"}\n");
    assert.equal(existsSync(verifyFinal), false);

    // 2. Tracked-modified lifecycle.json + untracked evidence/verify-latest.json -> rolled back
    writeFileSync(manifest, "{\"state\":\"completed\"}\n");
    mkdirSync(join(f.root, "evidence"), { recursive: true });
    writeFileSync(verifyLatest, "{}\n");
    oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(readFileSync(manifest, "utf8"), "{\"state\":\"implementing\"}\n");
    assert.equal(existsSync(verifyLatest), false);

    // 3. Foreign dirty file + untracked verify-final.json -> never rolled back
    writeFileSync(manifest, "{\"state\":\"completed\"}\n");
    writeFileSync(verifyFinal, "{}\n");
    writeFileSync(join(f.root, "foreign.txt"), "x\n");
    oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(readFileSync(manifest, "utf8"), "{\"state\":\"completed\"}\n");
    assert.equal(existsSync(verifyFinal), true);
    rmSync(join(f.root, "foreign.txt"));
    rmSync(verifyFinal);

    // 4. Tracked-modified evidence/verify-latest.json + untracked verify-final.json -> tracked verify-latest.json is never discarded
    writeFileSync(manifest, "{\"state\":\"implementing\"}\n");
    writeFileSync(verifyLatest, "{\"committed\":1}\n");
    f.git("add", "specs/feature-abc/lifecycle.json", "evidence/verify-latest.json");
    f.git("commit", "-q", "-m", "track verify-latest");
    writeFileSync(manifest, "{\"state\":\"completed\"}\n");
    writeFileSync(verifyLatest, "{\"localEdit\":2}\n");
    writeFileSync(verifyFinal, "{}\n");
    oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(readFileSync(verifyLatest, "utf8"), "{\"localEdit\":2}\n");
    assert.equal(readFileSync(manifest, "utf8"), "{\"state\":\"completed\"}\n");
    assert.equal(existsSync(verifyFinal), true);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C81-10: testFirstBriefedWithoutEvidence partitions unattested dispatches into presentUnattested and missing", async () => {
  const { testFirstBriefedWithoutEvidence } = await import("../lib/finish-feature-close-messages.mjs");
  const root = mkdtempSync(join(tmpdir(), "c81-10-red-"));
  try {
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence", "T-PRESENT-red-evidence.txt"), "RED output\n");
    const entry = (taskId, note) => ({ record: { taskId, log: [{ phase: "close", toolUseCount: 5, note }] }, source: null });
    const records = [
      entry("T-PRESENT", "testFirstBriefed: yes. testFirstEvidence: absent."),
      entry("T-MISSING", "testFirstBriefed: yes. testFirstEvidence: absent."),
      entry("T-ATTESTED", "testFirstBriefed: yes. testFirstEvidence: attested."),
    ];
    const listed = testFirstBriefedWithoutEvidence({ root, featureId: "shop-demo", readInputs: () => ({ records, briefings: new Map() }) });
    assert.equal(listed?.status, "listed", JSON.stringify(listed));
    assert.deepEqual(listed.dispatches, ["T-MISSING", "T-PRESENT"]);
    assert.deepEqual(listed.presentUnattested, ["T-PRESENT"]);
    assert.deepEqual(listed.missing, ["T-MISSING"]);
    assert.match(listed.notice, /\(1 present on disk under evidence\/\*?-?red-evidence\.txt but unattested; 1 missing\)/u);
    assert.ok(listed.notice.includes("(1 present on disk under evidence/*-red-evidence.txt but unattested; 1 missing)"));

    const missingOnly = testFirstBriefedWithoutEvidence({
      root,
      featureId: "shop-demo",
      readInputs: () => ({ records: [entry("T-MISSING", "testFirstBriefed: yes. testFirstEvidence: absent.")], briefings: new Map() }),
    });
    assert.deepEqual(missingOnly.presentUnattested, []);
    assert.deepEqual(missingOnly.missing, ["T-MISSING"]);
    assert.doesNotMatch(missingOnly.notice, /present on disk/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("PO 1A (C81-W7-1A): web/UI feature requires browser-verifier report or explicit browser/device --open-check before acceptance, while non-UI features and --human-decline are unaffected", () => {
  // (a) web/UI feature committing an .html file without report and without --open-check stops with ONESHOT-BROWSER-VERIFY-UNACCOUNTED
  const uiMissing = oneShotFixture({ acceptance: false });
  try {
    commitFile(uiMissing, "src/index.html", "<!doctype html><h1>App</h1>\n", "feat: add web page");
    const resA = oneShotClose(uiMissing.input, { runCommand: uiMissing.runner });
    assert.equal(resA.status, "stopped", JSON.stringify(resA).slice(0, 400));
    assert.equal(resA.stage, "acceptance");
    assert.equal(resA.stop.code, "ONESHOT-BROWSER-VERIFY-UNACCOUNTED");
    assert.match(resA.stop.repair, /evidence\/browser-verifier-report\.md/u);
    assert.match(resA.stop.repair, /--open-check/u);
    const declined = oneShotClose({ ...uiMissing.input, humanDecline: "needs layout fix" }, { runCommand: uiMissing.runner });
    assert.equal(declined.status, "declined");
  } finally { rmSync(uiMissing.root, { recursive: true, force: true }); }

  // (b) same feature WITH --open-check naming browser/device gap proceeds to acceptance stop
  const uiDisclosed = oneShotFixture({ acceptance: false });
  try {
    commitFile(uiDisclosed, "src/index.html", "<!doctype html><h1>App</h1>\n", "feat: add web page");
    const openCheck = "Browser verification not run automatically (no Chrome in WSL); manual tablet check required";
    const resB = oneShotClose({ ...uiDisclosed.input, openChecks: [openCheck] }, { runCommand: uiDisclosed.runner });
    assert.equal(resB.status, "stopped", JSON.stringify(resB).slice(0, 400));
    assert.equal(resB.stage, "acceptance");
    assert.equal(resB.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.ok(resB.stop.reason.includes(openCheck), resB.stop.reason);
  } finally { rmSync(uiDisclosed.root, { recursive: true, force: true }); }

  // (c) same feature WITH evidence/browser-verifier-report.md present proceeds without needing --open-check
  const uiReported = oneShotFixture({ acceptance: false });
  try {
    commitFile(uiReported, "src/index.html", "<!doctype html><h1>App</h1>\n", "feat: add web page");
    commitFile(uiReported, "evidence/browser-verifier-report.md", "# Browser Verifier Report\nPassed\n", "docs: add browser verifier report");
    const resC = oneShotClose(uiReported.input, { runCommand: uiReported.runner });
    assert.equal(resC.status, "stopped", JSON.stringify(resC).slice(0, 400));
    assert.equal(resC.stage, "acceptance");
    assert.equal(resC.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
  } finally { rmSync(uiReported.root, { recursive: true, force: true }); }

  // (d) non-UI feature (.js/.mjs) is unaffected; already-recorded acceptance is never blocked
  const nonUi = oneShotFixture({ acceptance: false });
  try {
    commitFile(nonUi, "src/app.mjs", "export const ok = true;\n", "feat: add backend module");
    const resD = oneShotClose(nonUi.input, { runCommand: nonUi.runner });
    assert.equal(resD.status, "stopped", JSON.stringify(resD).slice(0, 400));
    assert.equal(resD.stage, "acceptance");
    assert.equal(resD.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
  } finally { rmSync(nonUi.root, { recursive: true, force: true }); }

  const uiAccepted = oneShotFixture({ acceptance: true });
  try {
    commitFile(uiAccepted, "src/index.html", "<!doctype html><h1>App</h1>\n", "feat: add web page");
    const resE = oneShotClose(uiAccepted.input, { runCommand: uiAccepted.runner });
    assert.equal(resE.status, "commit-required", JSON.stringify(resE).slice(0, 400));
  } finally { rmSync(uiAccepted.root, { recursive: true, force: true }); }
});

test("C81B-W1-1 (AC-111): architecture/map/overview.html and backlog/*.html do not trigger browserVerifierUnobservedForFeature or ONESHOT-BROWSER-VERIFY-UNACCOUNTED", async () => {
  const { browserVerifierUnobservedForFeature } = await import("../lib/finish-feature-close-messages.mjs");
  const archHtml = oneShotFixture({ acceptance: false });
  try {
    commitFile(archHtml, "architecture/map/overview.html", "<!doctype html><h1>Architecture Overview</h1>\n", "docs: materialize architecture overview");
    assert.equal(browserVerifierUnobservedForFeature({ root: archHtml.root, featureId: "feature-abc", runner: archHtml.runner }), false);
    const res = oneShotClose(archHtml.input, { runCommand: archHtml.runner });
    assert.equal(res.status, "stopped", JSON.stringify(res).slice(0, 400));
    assert.equal(res.stage, "acceptance");
    assert.equal(res.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
  } finally { rmSync(archHtml.root, { recursive: true, force: true }); }

  const backlogHtml = oneShotFixture({ acceptance: false });
  try {
    commitFile(backlogHtml, "backlog/preview.html", "<!doctype html><h1>Backlog Preview</h1>\n", "docs: add backlog html");
    assert.equal(browserVerifierUnobservedForFeature({ root: backlogHtml.root, featureId: "feature-abc", runner: backlogHtml.runner }), false);
  } finally { rmSync(backlogHtml.root, { recursive: true, force: true }); }
});

test("C86-W1 (AC-264): ONESHOT-BROWSER-VERIFY-UNACCOUNTED fails fast before invoking verify-evidence-producer and restores held close outputs", () => {
  const uiMissing = oneShotFixture({ acceptance: false });
  try {
    commitFile(uiMissing, "src/index.html", "<!doctype html><h1>App</h1>\n", "feat: add web page");
    writeFileSync(join(uiMissing.root, "specs/feature-abc/evidence/verify-candidate.json"), "{}\n");
    mkdirSync(join(uiMissing.root, "specs/feature-abc/evidence/critic"), { recursive: true });
    writeFileSync(join(uiMissing.root, "specs/feature-abc/evidence/critic/round-1.json"), "{\"round\":1}\n");
    const res = oneShotClose(uiMissing.input, { runCommand: uiMissing.runner });
    assert.equal(res.status, "stopped", JSON.stringify(res).slice(0, 400));
    assert.equal(res.stage, "acceptance");
    assert.equal(res.stop.code, "ONESHOT-BROWSER-VERIFY-UNACCOUNTED");
    assert.equal(uiMissing.calls.includes("verify-evidence-producer.mjs"), false, "verify-evidence-producer must not be invoked");
    assert.equal(res.stages?.includes("verify-candidate") ?? false, false, "stages must not contain verify-candidate");
    assert.equal(res.stages?.includes("verify-candidate-reused") ?? false, false, "stages must not contain verify-candidate-reused");
    assert.equal(readFileSync(join(uiMissing.root, "specs/feature-abc/evidence/critic/round-1.json"), "utf8"), "{\"round\":1}\n");
  } finally { rmSync(uiMissing.root, { recursive: true, force: true }); }
});

test("C87-W2 (AC-264): reused SBOM record and documents survive ownOutputs rollback so audit-request sbomRecordPath stays readable", async () => {
  const { writeOneShotSbomAndAudit } = await import("./finish-feature-support.mjs");
  const f = oneShotFixture();
  try {
    writeFileSync(join(f.root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/left-pad": { version: "1.3.0" } } }));
    f.git("add", "package-lock.json"); f.git("commit", "-q", "-m", "lock");
    const first = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(first.status, "commit-required", JSON.stringify(first).slice(0, 300));
    rewindClose(f, { onlyOwn: true });
    const rerun = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(rerun.status, "commit-required", JSON.stringify(rerun).slice(0, 300));
    assert.ok(rerun.stages.includes("discard-own-leftovers"), JSON.stringify(rerun.stages));
    const sbomRecordPath = "specs/feature-abc/evidence/sbom/record.json";
    assert.equal(existsSync(join(f.root, sbomRecordPath)), true, "sbom/record.json must remain present on disk after rollback");
    assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/sbom/cyclonedx.json")), true, "cyclonedx.json must remain present on disk after rollback");
    assert.equal(existsSync(join(f.root, "specs/feature-abc/evidence/sbom/spdx.json")), true, "spdx.json must remain present on disk after rollback");
    assert.equal(JSON.parse(readFileSync(join(f.root, sbomRecordPath), "utf8")).status, "complete");
    assert.equal(JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/audit-request.json"), "utf8")).evidence.sbomRecordPath, sbomRecordPath);
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const isolated = mkdtempSync(join(tmpdir(), "c87-w2-sbom-"));
  try {
    const record = { schema: "pipeline.sbom-close-record.v1", status: "not-applicable", code: "SBOM-NOT-APPLICABLE", reason: "no dependency manifest or lockfile is tracked in this repository", sourceInputs: [], ecosystems: [], componentCount: 0, edges: "not-recorded", documents: [], override: null };
    writeOneShotSbomAndAudit({ root: isolated, evidenceDir: "specs/feature-abc/evidence", manifest: "specs/feature-abc/lifecycle.json", coreVersion: "0.7.0", sbom: { status: "ready", reused: true, files: [], recordPath: "specs/feature-abc/evidence/sbom/record.json", record }, criticVerifyLifecycle: "a".repeat(64), criticReports: [], releasedRoundsPath: null, dispatchProjectionPath: null, gateChangesRecordPath: null, auditRequestPath: "specs/feature-abc/evidence/audit-request.json", miniLowRiskSkip: false, stages: [] });
    assert.equal(existsSync(join(isolated, "specs/feature-abc/evidence/sbom/record.json")), true);
    assert.equal(JSON.parse(readFileSync(join(isolated, "specs/feature-abc/evidence/sbom/record.json"), "utf8")).status, "not-applicable");
  } finally { rmSync(isolated, { recursive: true, force: true }); }
});

test("C87-W2 (AC-264): post-compaction --acceptance-proof reuses bound startedNote and openChecks from sibling request; moved HEAD, grown dismissals, or explicit overrides stay ACCEPTANCE-PROOF-STALE", async () => {
  const { reuseSignedAcceptanceInputs } = await import("./finish-feature-support.mjs");
  const f = signatureFixture();
  try {
    const asked = oneShotClose({ ...f.input, startedNote: "Started app locally and checked main flow", openChecks: ["Verify mobile viewport"] }, { runCommand: f.runner });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
    const requestPath = requestPathOf(asked.stop);
    const signed = signAcceptance(f, requestPath);
    // Post-compaction rerun with ONLY --acceptance-proof (no --started-note, no --open-check)
    const passed = oneShotClose({ ...f.input, acceptanceProof: signed.proofPath }, { runCommand: f.runner });
    assert.equal(passed.status, "commit-required", JSON.stringify(passed).slice(0, 400));
    const rec = readAcceptanceRecord(f.root, "feature-abc");
    assert.ok(rec.openChecks.includes("Verify mobile viewport"), JSON.stringify(rec.openChecks));
    assert.equal(JSON.parse(readFileSync(join(f.root, SIG_REQUEST_EVIDENCE), "utf8")).startedNote, "Started app locally and checked main flow");
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const g = signatureFixture();
  try {
    const asked = oneShotClose({ ...g.input, startedNote: "Started app locally", openChecks: ["Verify mobile viewport"] }, { runCommand: g.runner });
    const requestPath = requestPathOf(asked.stop);
    const signed = signAcceptance(g, requestPath);
    // Explicit override stays ACCEPTANCE-PROOF-STALE
    const explicitNote = oneShotClose({ ...g.input, startedNote: "Different note", acceptanceProof: signed.proofPath }, { runCommand: g.runner });
    assert.equal(explicitNote.stop.code, "ACCEPTANCE-PROOF-STALE");
    const explicitCheck = oneShotClose({ ...g.input, openChecks: ["Different check"], acceptanceProof: signed.proofPath }, { runCommand: g.runner });
    assert.equal(explicitCheck.stop.code, "ACCEPTANCE-PROOF-STALE");
    // Grown dismissals keep ACCEPTANCE-PROOF-STALE
    const head = headOf(g);
    const headTree = g.git("rev-parse", "HEAD^{tree}").trim();
    const grown = reuseSignedAcceptanceInputs({ root: g.root, acceptanceProof: signed.proofPath, startedNote: null, openChecks: [], head, headTree, dismissals: ["Security finding X dismissed"] });
    assert.equal(grown.reused, false);
    // Moved HEAD keeps ACCEPTANCE-PROOF-STALE
    commitFile(g, "extra.txt", "changed\n", "feat: move head");
    const moved = oneShotClose({ ...g.input, acceptanceProof: signed.proofPath }, { runCommand: g.runner });
    assert.equal(moved.stop.code, "ACCEPTANCE-PROOF-STALE");
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C87-W2 (AC-264): acceptance stops emit generic numbered openCheckChecklist and --po-test-note hint in chat and signature modes", () => {
  const chat = oneShotFixture({ acceptance: false });
  try {
    const stopped = oneShotClose({ ...chat.input, openChecks: ["Verify keyboard navigation", "Verify error states"] }, { runCommand: chat.runner });
    assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.deepEqual(stopped.openCheckChecklist, ["1. Verify keyboard navigation", "2. Verify error states", `3. ${STANDING_CHECK}`]);
    assert.match(String(stopped.openCheckChecklistHint ?? ""), /--po-test-note/u);
  } finally { rmSync(chat.root, { recursive: true, force: true }); }

  const sig = signatureFixture();
  try {
    const stopped = oneShotClose({ ...sig.input, openChecks: ["Verify offline fallback"] }, { runCommand: sig.runner });
    assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
    assert.deepEqual(stopped.openCheckChecklist, ["1. Verify offline fallback", `2. ${STANDING_CHECK}`]);
    assert.match(String(stopped.openCheckChecklistHint ?? ""), /--po-test-note/u);
  } finally { rmSync(sig.root, { recursive: true, force: true }); }
});

test("C87-W2 (AC-264): FINISH-ACCEPTANCE-PROOF explicitly names the repository-relative path rule", () => {
  const f = signatureFixture();
  try {
    assert.throws(
      () => oneShotClose({ ...f.input, acceptanceProof: "/abs/path/scratch/acceptance-proof-0123456789abcdef.json" }, { runCommand: f.runner }),
      (error) => error.code === "FINISH-ACCEPTANCE-PROOF" && /repository-relative/iu.test(error.message) && /scratch\/acceptance-proof-<16 hex>\.json/u.test(error.message),
    );
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C89-4b (AC-264): unexecuted browser report still stops with ONESHOT-BROWSER-VERIFY-UNACCOUNTED until --open-check, and signature stop repair honors Waiter v2 auto vs off", () => {
  const uiUnavail = oneShotFixture({ acceptance: false });
  try {
    commitFile(uiUnavail, "src/index.html", "<!doctype html><h1>App</h1>\n", "feat: add web page");
    commitFile(uiUnavail, "evidence/browser-verification.md", "# Browser Verification\nStatus: UNAVAILABLE\nNOT EXECUTED: no browser binary available.\n", "docs: record unavailable browser check");
    const blocked = oneShotClose(uiUnavail.input, { runCommand: uiUnavail.runner });
    assert.equal(blocked.status, "stopped", JSON.stringify(blocked).slice(0, 400));
    assert.equal(blocked.stage, "acceptance");
    assert.equal(blocked.stop.code, "ONESHOT-BROWSER-VERIFY-UNACCOUNTED");

    const openCheck = "Browser verification not run automatically (Status: UNAVAILABLE); manual browser check required";
    const disclosed = oneShotClose({ ...uiUnavail.input, openChecks: [openCheck] }, { runCommand: uiUnavail.runner });
    assert.equal(disclosed.status, "stopped", JSON.stringify(disclosed).slice(0, 400));
    assert.equal(disclosed.stage, "acceptance");
    assert.equal(disclosed.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.ok(disclosed.stop.reason.includes(openCheck), disclosed.stop.reason);
  } finally { rmSync(uiUnavail.root, { recursive: true, force: true }); }

  const sig = signatureFixture();
  try {
    const asked = oneShotClose(sig.input, { runCommand: sig.runner });
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(asked).slice(0, 400));
    assert.equal(asked.awaitSignature.signatureWaitMode, "auto");
    assert.match(asked.stop.repair, /Signature Waiter v2[\s\S]*awaitSignature\.waitAction[\s\S]*with its signing command block\(s\)/u);
    assert.doesNotMatch(asked.stop.repair, /wait for the PO's chat reply|never launch any background wait command/u);
    assert.match(asked.awaitSignature.afterSigning, /run_in_background: true[\s\S]*WaitMsBeforeAsync: 500[\s\S]*exec_command/u);
  } finally { rmSync(sig.root, { recursive: true, force: true }); }

  const sigOff = signatureFixture();
  try {
    writeFileSync(join(sigOff.root, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
    sigOff.git("add", "--", "pipeline.user.yaml"); sigOff.git("commit", "-q", "-m", "chore: signature_wait off");
    const askedOff = oneShotClose(sigOff.input, { runCommand: sigOff.runner });
    assert.equal(askedOff.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", JSON.stringify(askedOff).slice(0, 400));
    assert.equal(askedOff.awaitSignature.signatureWaitMode, "off");
    assert.doesNotMatch(askedOff.stop.repair, /only then start awaitSignature\.waitAction|start awaitSignature\.waitAction/u);
    assert.match(askedOff.stop.repair, /never launch any background wait command/u);
    assert.match(askedOff.stop.repair, /end your turn and wait for the PO's chat reply/u);
    assert.match(askedOff.stop.repair, /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);
    assert.match(askedOff.awaitSignature.afterSigning, /Never launch any background wait command/u);
  } finally { rmSync(sigOff.root, { recursive: true, force: true }); }
});

test("C91-2a1 (AC-264): close-quality-snapshot.json reads fresh post-close pipeline-state after close-feature writes fitnessProjection", () => {
  const f = oneShotFixture();
  try {
    const runner = (executable, argv) => {
      const out = f.runner(executable, argv);
      if (argv[0].split("/").at(-1) === "pipeline-state.mjs" && argv[1] === "close-feature" && out.status === 0) {
        const cur = JSON.parse(readFileSync(join(f.root, STATE_PATH), "utf8"));
        cur.rigorHistory = [{
          kind: "pre-close",
          body: {
            featureId: "feature-abc",
            fitnessProjection: { outcomes: [{ classId: 1, propertyId: "p-boundary", outcome: "pass" }] },
          },
        }];
        writeFileSync(join(f.root, STATE_PATH), `${JSON.stringify(cur)}\n`);
      }
      return out;
    };
    const res = oneShotClose(f.input, { runCommand: runner });
    assert.equal(res.status, "commit-required", JSON.stringify(res).slice(0, 400));
    const snap = JSON.parse(readFileSync(join(f.root, "specs/feature-abc/evidence/close-quality-snapshot.json"), "utf8"));
    const fitnessRow = snap.rows.find((row) => row.id === "architecture-fitness");
    assert.equal(fitnessRow?.status, "present", `expected fresh post-close fitnessProjection to yield present, got ${JSON.stringify(fitnessRow)}`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C91-2a2 (AC-264): one-shot stop bundles additional unmet preconditions into alsoPending/repair and proposedFindingsStopSentence localizes in German", async () => {
  const { collectAlsoPendingCloseChecks, proposedFindingsStopSentence } = await import("./finish-feature-support.mjs");
  const { securityFindingId, SECURITY_TRIAGE_RECEIPTS_PATH, SECURITY_TRIAGE_RECEIPT_SCHEMA } = await import("../lib/security-triage-receipt.mjs");
  assert.equal(typeof collectAlsoPendingCloseChecks, "function", "collectAlsoPendingCloseChecks must be exported");

  const f = oneShotFixture({ packetOnDisk: false, acceptance: false });
  try {
    const cur = JSON.parse(readFileSync(join(f.root, STATE_PATH), "utf8"));
    writeFileSync(join(f.root, STATE_PATH), `${JSON.stringify({ ...cur, planSubmission: { profile: "feature" } })}\n`);
    writeFileSync(join(f.root, "AGENTS.md"), "# Project\n\nKeep README.md current (How to start, How to test).\n");
    writeFileSync(join(f.root, "README.md"), "# App\n\n## How to start\n\nNot filled yet.\n\n## How to test\n\nNot filled yet.\n");
    mkdirSync(join(f.root, "src"), { recursive: true });
    writeFileSync(join(f.root, "src/app.html"), "<!doctype html><h1>App</h1>\n");
    f.git("add", "-A"); f.git("commit", "-q", "-m", "feat: add skeleton readme and ui");

    const direct = collectAlsoPendingCloseChecks({
      root: f.root,
      state: JSON.parse(readFileSync(join(f.root, STATE_PATH), "utf8")),
      featureId: "feature-abc",
      runner: f.runner,
      excludeCode: "ONESHOT-CRITIC-PACKET-MISSING",
    });
    assert.ok(direct.some((item) => item.code === "CLOSE-README-SKELETON"), JSON.stringify(direct));
    assert.ok(direct.some((item) => item.code === "ONESHOT-BROWSER-VERIFY-UNACCOUNTED"), JSON.stringify(direct));

    const stopped = oneShotClose({ ...f.input, criticPacketId: null }, { runCommand: f.runner });
    assert.equal(stopped.status, "stopped");
    assert.equal(stopped.stop.code, "ONESHOT-CRITIC-PACKET-MISSING");
    const alsoCodes = (stopped.alsoPending ?? []).map((entry) => entry.code);
    assert.ok(alsoCodes.includes("CLOSE-README-SKELETON"), `expected CLOSE-README-SKELETON in ${JSON.stringify(stopped.alsoPending)}`);
    assert.ok(alsoCodes.includes("ONESHOT-BROWSER-VERIFY-UNACCOUNTED"), `expected ONESHOT-BROWSER-VERIFY-UNACCOUNTED in ${JSON.stringify(stopped.alsoPending)}`);
    assert.equal(alsoCodes.includes("ONESHOT-CRITIC-PACKET-MISSING"), false);
    assert.match(stopped.stop.repair, /Also pending before close completes:/u);
    assert.match(stopped.stop.repair, /CLOSE-README-SKELETON/u);
    assert.match(stopped.stop.repair, /ONESHOT-BROWSER-VERIFY-UNACCOUNTED/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const g = signatureFixture();
  try {
    mkdirSync(join(g.root, "evidence"), { recursive: true });
    mkdirSync(join(g.root, "project"), { recursive: true });
    writeFileSync(join(g.root, "evidence/security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", findings: [H2_FINDING], scanners: [] })}\n`);
    writeFileSync(join(g.root, SECURITY_TRIAGE_RECEIPTS_PATH), `${JSON.stringify({
      schema: SECURITY_TRIAGE_RECEIPT_SCHEMA,
      receipts: [{ findingId: securityFindingId(H2_FINDING), decision: "accepted-with-reason", reason: "bound query", recordedAt: "2026-12-01T00:00:00.000Z", decidedBy: { by: "agent-proposal" } }],
    })}\n`);
    const deSentence = proposedFindingsStopSentence(g.root, "de");
    const enSentence = proposedFindingsStopSentence(g.root);
    assert.match(deSentence, /Sicherheitsbefunde, vom Agenten vorgeschlagen/u);
    assert.match(deSentence, /Signatur/u);
    assert.match(enSentence, /Security findings proposed by the agent/u);
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C93-2B P0-2: oneShotClose stops with ONESHOT-CRITIC-RANGE-GAP when uncovered Critic-required records or authored product commits precede genesisCandidate.base, and passes when covered", () => {
  // (1) Uncovered Critic-required dispatch record before genesisCandidate.base
  const f1 = oneShotFixture({ acceptance: false });
  try {
    mkdirSync(join(f1.root, "src"), { recursive: true });
    writeFileSync(join(f1.root, "src/early.mjs"), "export const early = 1;\n");
    f1.git("add", "--", "src/early.mjs");
    f1.git("commit", "-q", "-m", "feat: early slice", "--trailer", "Dispatch: TASK-EARLY (goldfish)", "--trailer", "AI-Assisted: true");
    const earlyCommit = f1.git("rev-parse", "HEAD").trim();
    const reportText = "Early slice report\n";
    mkdirSync(join(f1.root, "evidence"), { recursive: true });
    writeFileSync(join(f1.root, "evidence/dispatch-record-TASK-EARLY.json"), `${JSON.stringify({
      schema: "pipeline.dispatch-record.v4", taskId: "TASK-EARLY", runner: "claude", agentType: "goldfish-implementor",
      model: "sonnet", effort: "medium", rulesetSha: "a".repeat(64), dispatcher: "elephant",
      candidateCommit: earlyCommit, resultSha256: sha256Of(reportText), outcome: "succeeded",
      outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" }, commits: [earlyCommit],
      log: [{ phase: "implement", toolUseCount: 2 }],
      report: { text: reportText, changedFiles: ["src/early.mjs"] },
      criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" },
    }, null, 2)}\n`);
    writeFileSync(join(f1.root, "specs/feature-abc/prd.md"), "# PRD\n");
    writeFileSync(join(f1.root, "specs/feature-abc/spec.md"), "# Spec\n");
    writeFileSync(join(f1.root, "specs/feature-abc/lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-abc", rigor: 1 }, state: "implementing", artifacts: [] })}\n`);
    f1.git("add", "-A");
    f1.git("commit", "-q", "-m", "chore: feature package");
    const genesisBase = f1.git("rev-parse", "HEAD").trim();
    writeFileSync(join(f1.root, "src/late.mjs"), "export const late = 2;\n");
    f1.git("add", "--", "src/late.mjs");
    f1.git("commit", "-q", "-m", "feat: late slice");
    const lateCommit = f1.git("rev-parse", "HEAD").trim();
    const resolveCourse = () => ({ history: [{ courseBinding: { genesisCandidate: { base: genesisBase, commit: lateCommit, tree: f1.git("rev-parse", `${lateCommit}^{tree}`).trim() } }, diff: { base: genesisBase }, candidate: { commit: lateCommit } }] });
    const stopped = oneShotClose({ ...f1.input, humanAcceptance: "yes, I accept" }, { runCommand: f1.runner, resolveCriticCourseFn: resolveCourse });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped));
    assert.equal(stopped.stop.code, "ONESHOT-CRITIC-RANGE-GAP");
    assert.match(stopped.stop.reason, /TASK-EARLY/u);
    assert.ok(stopped.stop.reason.includes(earlyCommit.slice(0, 12)), stopped.stop.reason);
    assert.match(stopped.stop.repair, /TASK-EARLY/u);
    assert.ok(stopped.stop.repair.includes(genesisBase.slice(0, 12)), stopped.stop.repair);
  } finally { rmSync(f1.root, { recursive: true, force: true }); }

  // (2) Authored product commit inside featureRangeBase..genesisCandidate.base vs clean design-only base
  const f2 = oneShotFixture({ acceptance: false });
  try {
    writeFileSync(join(f2.root, "specs/feature-abc/prd.md"), "# PRD\n");
    writeFileSync(join(f2.root, "specs/feature-abc/spec.md"), "# Spec\n");
    writeFileSync(join(f2.root, "specs/feature-abc/lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-abc", rigor: 1 }, state: "implementing", artifacts: [] })}\n`);
    f2.git("add", "-A");
    f2.git("commit", "-q", "-m", "docs: design package");
    const designCommit = f2.git("rev-parse", "HEAD").trim();
    mkdirSync(join(f2.root, "src"), { recursive: true });
    writeFileSync(join(f2.root, "src/unreviewed.mjs"), "export const x = 1;\n");
    f2.git("add", "--", "src/unreviewed.mjs");
    f2.git("commit", "-q", "-m", "feat: unreviewed product commit");
    const unreviewedCommit = f2.git("rev-parse", "HEAD").trim();
    writeFileSync(join(f2.root, "specs/feature-abc/lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-abc", rigor: 1 }, state: "verifying", artifacts: [] })}\n`);
    f2.git("add", "--", "specs/feature-abc/lifecycle.json");
    f2.git("commit", "-q", "-m", "chore: bump manifest");
    const lateBase = f2.git("rev-parse", "HEAD").trim();
    writeFileSync(join(f2.root, "src/reviewed.mjs"), "export const y = 2;\n");
    f2.git("add", "--", "src/reviewed.mjs");
    f2.git("commit", "-q", "-m", "feat: reviewed product commit");
    const reviewedCommit = f2.git("rev-parse", "HEAD").trim();

    const gapped = oneShotClose(f2.input, {
      runCommand: f2.runner,
      resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: lateBase, commit: reviewedCommit, tree: f2.git("rev-parse", `${reviewedCommit}^{tree}`).trim() } }, diff: { base: lateBase }, candidate: { commit: reviewedCommit } }] }),
    });
    assert.equal(gapped.status, "stopped");
    assert.equal(gapped.stop.code, "ONESHOT-CRITIC-RANGE-GAP");
    assert.ok(gapped.stop.reason.includes(unreviewedCommit.slice(0, 12)), gapped.stop.reason);
    assert.match(gapped.stop.reason, /src\/unreviewed\.mjs/u);

    const clean = oneShotClose({ ...f2.input, humanAcceptance: "yes, I accept" }, {
      runCommand: f2.runner,
      resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: designCommit, commit: reviewedCommit, tree: f2.git("rev-parse", `${reviewedCommit}^{tree}`).trim() } }, diff: { base: designCommit }, candidate: { commit: reviewedCommit } }] }),
    });
    assert.equal(clean.status, "commit-required", JSON.stringify(clean));
  } finally { rmSync(f2.root, { recursive: true, force: true }); }
});

test("C93-2B P0-2: CDP-REVIEW-ADMISSION surfaces exact readFindings, reason, and path in error message, details, and CLI refusal line", async () => {
  const { preflightCriticDispatch, criticDispatchPreflightRefusalLine, CriticDispatchPreflightError } = await import("./critic-dispatch-preflight.mjs");
  const { planVerifySelection } = await import("../lib/verify-selection.mjs");
  const root = mkdtempSync(join(tmpdir(), "cdp-admission-detail-"));
  try {
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "specs/feature-abc/evidence"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
    git("init", "-q"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.invalid");
    writeFileSync(join(root, ".claude/pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(root, "specs/feature-abc/spec.md"), "# Spec\n");
    git("add", "."); git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");
    writeFileSync(join(root, "specs/feature-abc/spec.md"), "# Spec\nupdated\n");
    git("add", "."); git("commit", "-q", "-m", "candidate");
    const candidate = git("rev-parse", "HEAD");
    const tree = git("rev-parse", "HEAD^{tree}");
    writeFileSync(join(root, "evidence/verify.json"), JSON.stringify({
      schema: "pipeline.verify-evidence.v0", commit: candidate, tree, exitCode: 0,
      steps: [{ name: "fixture-check", exitCode: 0 }],
      selection: planVerifySelection({ mode: "critic", candidateCommit: candidate, registeredSuiteIds: ["fixture-check"], policy: { schema: "pipeline.verify-selection.v1", baseline: ["fixture-check"], areas: [{ id: "all", paths: ["**"], suites: ["fixture-check"] }] } }),
    }));
    const reportText = "Delivered\n";
    writeFileSync(join(root, "evidence/dispatch-record-TASK-STALE.json"), JSON.stringify({
      schema: "pipeline.dispatch-record.v4", taskId: "TASK-STALE", runner: "claude", agentType: "goldfish-implementor",
      model: "sonnet", effort: "medium", rulesetSha: "a".repeat(64), dispatcher: "elephant",
      candidateCommit: candidate, resultSha256: sha256Of(reportText), outcome: "succeeded",
      outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" }, commits: [candidate],
      log: [{ phase: "implement", toolUseCount: 1 }], report: { text: reportText, changedFiles: ["specs/feature-abc/spec.md"] },
      criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" },
    }));
    const staleArtifactPath = "evidence/stale-critic-report.json";
    writeFileSync(join(root, "evidence/dispatch-critic-addendum-TASK-STALE.json"), JSON.stringify({
      schema: "pipeline.critic-disposition-addendum.v1",
      taskId: "TASK-STALE",
      recordPath: "evidence/dispatch-record-TASK-STALE.json",
      recordSha256: sha256Of(readFileSync(join(root, "evidence/dispatch-record-TASK-STALE.json"), "utf8")),
      candidateCommit: candidate,
      criticPacketId: "a".repeat(32),
      reviewCandidateCommit: candidate,
      criticReceiptSha256: "b".repeat(64),
      criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId: "TASK-STALE", candidateCommit: candidate, path: staleArtifactPath, sha256: "c".repeat(64) },
    }));
    let caught = null;
    try {
      preflightCriticDispatch({ root, base, candidate, specPath: "specs/feature-abc/spec.md", guardrailPaths: [], evidencePaths: ["evidence/verify.json"], taskId: "TASK-STALE" });
    } catch (err) { caught = err; }
    assert.ok(caught instanceof CriticDispatchPreflightError);
    assert.equal(caught.code, "CDP-REVIEW-ADMISSION");
    assert.ok(caught.message.includes(staleArtifactPath), caught.message);
    assert.ok(caught.details && Array.isArray(caught.details.readFindings) && caught.details.readFindings.length > 0, JSON.stringify(caught.details));
    assert.ok(typeof caught.details.reason === "string" && caught.details.reason.includes(staleArtifactPath), JSON.stringify(caught.details));
    assert.ok(Array.isArray(caught.details.paths) && caught.details.paths.includes(staleArtifactPath), JSON.stringify(caught.details));
    const parsed = JSON.parse(criticDispatchPreflightRefusalLine(caught));
    assert.equal(parsed.code, "CDP-REVIEW-ADMISSION");
    assert.ok(Array.isArray(parsed.readFindings) && parsed.readFindings.some((f) => f.includes(staleArtifactPath)), JSON.stringify(parsed));
    assert.ok(typeof parsed.reason === "string" && parsed.reason.includes(staleArtifactPath), JSON.stringify(parsed));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C93-W2-3B GAP-3: runAuditProofFollowUp accepts merged follow-up push approval matching deliveryTip", async () => {
  const { runAuditProofFollowUp } = await import("./audit-proof-followup.mjs");
  const { writeCriticalApproval, resolveCriticalApprovalCommonDir } = await import("../lib/critical-action-authorization.mjs");
  const { ACCEPTED_FOLLOW_UP_RULE } = await import("../lib/accepted-candidate-follow-up.mjs");
  const root = mkdtempSync(join(tmpdir(), "gap3-followup-"));
  try {
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "specs/feature-abc/evidence"), { recursive: true });
    writeFileSync(join(root, ".claude/pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(root, ".claude/pipeline-state.json"), `${JSON.stringify({ schema: "pipeline.state.v0", closedFeatures: [{ id: "feature-abc", planPath: "specs/feature-abc/prd.md" }] })}\n`);
    writeFileSync(join(root, "specs/feature-abc/prd.md"), "# PRD\n");
    git("add", "-A");
    git("commit", "-q", "-m", "candidate A");
    const candidateA = git("rev-parse", "HEAD");
    writeFileSync(join(root, "specs/feature-abc/evidence/verify-final.json"), JSON.stringify({ schema: "pipeline.verify-evidence.v0", exitCode: 0 }));
    git("add", "-A");
    git("commit", "-q", "-m", "close commit H");
    const deliveryTipH = git("rev-parse", "HEAD");
    mkdirSync(join(root, `audit-bundles/feature-abc/${deliveryTipH}`), { recursive: true });
    writeFileSync(join(root, `audit-bundles/feature-abc/${deliveryTipH}/manifest.json`), JSON.stringify({ schema: "pipeline.audit-bundle.v1", featureId: "feature-abc", candidate: { commit: deliveryTipH }, proofs: [] }));
    git("update-ref", "refs/remotes/origin/main", deliveryTipH);
    const common = resolveCriticalApprovalCommonDir(root);
    assert.equal(writeCriticalApproval({
      gitCommonDir: common,
      kind: "push",
      approval: {
        forCommit: candidateA,
        deliveryTip: deliveryTipH,
        followUp: { rule: ACCEPTED_FOLLOW_UP_RULE, candidate: candidateA },
        remote: "origin",
        destination: "refs/heads/main",
        approvedAt: "2026-12-11T12:00:00.000Z",
      },
    }).ok, true);
    const result = runAuditProofFollowUp({ root, remote: "origin", destination: "refs/heads/main" });
    assert.notEqual(result.status, "no-push-approval", JSON.stringify(result));
    assert.equal(result.status, "written", JSON.stringify(result));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C93-W2-3B GAP-5: oneShotClose lowers Critic range bound to prior closed feature commit and catches pre-PRD product commits on follow-up features", () => {
  const f = oneShotFixture({ acceptance: false });
  try {
    // Feature 1 closed at c1Close, recorded in state.closedFeatures and specs/feature-one/lifecycle.json
    mkdirSync(join(f.root, "specs/feature-one"), { recursive: true });
    writeFileSync(join(f.root, "specs/feature-one/prd.md"), "# F1\n");
    f.git("add", "-A");
    f.git("commit", "-q", "-m", "feat: feature one");
    const c1Close = f.git("rev-parse", "HEAD").trim();
    writeFileSync(join(f.root, "specs/feature-one/lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-one", rigor: 1 }, candidate: { commit: c1Close } })}\n`);
    f.git("add", "--", "specs/feature-one/lifecycle.json");
    f.git("commit", "-q", "-m", "chore: close feature one");

    // Pre-PRD product commit authored between Feature 1 close and specs/feature-two creation
    mkdirSync(join(f.root, "src"), { recursive: true });
    writeFileSync(join(f.root, "src/pre-prd.mjs"), "export const prePrd = 1;\n");
    f.git("add", "--", "src/pre-prd.mjs");
    f.git("commit", "-q", "-m", "feat: pre-prd product commit");
    const prePrdCommit = f.git("rev-parse", "HEAD").trim();

    // Now create Feature 2 package and product commit
    mkdirSync(join(f.root, "specs/feature-two"), { recursive: true });
    writeFileSync(join(f.root, "specs/feature-two/prd.md"), "# F2 PRD\n");
    writeFileSync(join(f.root, "specs/feature-two/spec.md"), "# F2 Spec\n");
    writeFileSync(join(f.root, "specs/feature-two/result.md"), "# F2 Result\n");
    writeFileSync(join(f.root, "specs/feature-two/lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-two", rigor: 1 }, state: "implementing", artifacts: [] })}\n`);
    writeFileSync(join(f.root, ".claude/pipeline-state.json"), `${JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature: { id: "feature-two", planPath: "specs/feature-two/prd.md", phase: "implementation" },
      closedFeatures: [{ id: "feature-one", planPath: "specs/feature-one/prd.md", closedAt: "2026-12-10T10:00:00.000Z", forCommit: c1Close }],
    }, null, 2)}\n`);
    f.git("add", "-A");
    f.git("commit", "-q", "-m", "docs: feature-two design package");
    const f2PrdCommit = f.git("rev-parse", "HEAD").trim();
    writeFileSync(join(f.root, "src/in-feature2.mjs"), "export const f2 = 2;\n");
    f.git("add", "--", "src/in-feature2.mjs");
    f.git("commit", "-q", "-m", "feat: feature-two work");
    const f2Candidate = f.git("rev-parse", "HEAD").trim();

    // Critic course starts at f2PrdCommit (or prePrdCommit), leaving prePrdCommit unreviewed!
    const stopped = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, {
      runCommand: f.runner,
      resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: f2PrdCommit, commit: f2Candidate, tree: f.git("rev-parse", `${f2Candidate}^{tree}`).trim() } }, diff: { base: f2PrdCommit }, candidate: { commit: f2Candidate } }] }),
    });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped));
    assert.equal(stopped.stop.code, "ONESHOT-CRITIC-RANGE-GAP");
    assert.ok(stopped.stop.reason.includes(prePrdCommit.slice(0, 12)), stopped.stop.reason);
    assert.match(stopped.stop.reason, /src\/pre-prd\.mjs/u);

    // When Critic course starts at c1Close (covering prePrdCommit), no gap!
    const covered = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, {
      runCommand: f.runner,
      resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: c1Close, commit: f2Candidate, tree: f.git("rev-parse", `${f2Candidate}^{tree}`).trim() } }, diff: { base: c1Close }, candidate: { commit: f2Candidate } }] }),
    });
    assert.equal(covered.status, "commit-required", JSON.stringify(covered));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C93-W2-3B GAP-9b: recordAcceptanceOpenItems deduplicates open security backlog items by rule+path+reason across shifted findingIds while recreating when closed, and PROOF_WAIT_ORDER uses block(s) wording", async () => {
  const { PROOF_WAIT_ORDER, recordAcceptanceOpenItems } = await import("./finish-feature-support.mjs");
  const { SECURITY_TRIAGE_RECEIPTS_PATH, SECURITY_TRIAGE_RECEIPT_SCHEMA, dismissalCheckLines, recordPoAcceptance, securityFindingId } = await import("../lib/security-triage-receipt.mjs");
  const { writeAcceptanceRecord, acceptanceDecisionDigest } = await import("../lib/close-acceptance-record.mjs");
  assert.ok(PROOF_WAIT_ORDER.includes("with its signing command block(s)"), PROOF_WAIT_ORDER);
  assert.ok(!PROOF_WAIT_ORDER.includes("with both its POSIX and PowerShell command lines"), PROOF_WAIT_ORDER);

  const root = mkdtempSync(join(tmpdir(), "gap9b-dedup-"));
  try {
    mkdirSync(join(root, "backlog/items"), { recursive: true });
    mkdirSync(join(root, "docs"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    mkdirSync(join(root, "project"), { recursive: true });
    mkdirSync(join(root, "specs/feature-two"), { recursive: true });
    writeFileSync(join(root, "docs/state.md"), "# State\n");
    writeAcceptanceRecord({ root, featureId: "feature-two", record: { candidate: "a".repeat(40), answer: "yes", openChecks: ["any manual or real-device check of the product, which this close does not run"] } });

    const shiftedFinding = { tool: "semgrep", rule: "pipeline-default-dom-sink", severity: "medium", path: "src/a.js", line: 20 };
    const shiftedId = securityFindingId(shiftedFinding);
    writeFileSync(join(root, "evidence/security-latest.json"), JSON.stringify({ findings: [shiftedFinding], execution: null }));
    writeFileSync(join(root, SECURITY_TRIAGE_RECEIPTS_PATH), JSON.stringify({
      schema: SECURITY_TRIAGE_RECEIPT_SCHEMA,
      receipts: [{ findingId: shiftedId, decision: "accepted-with-reason", reason: "sanitized upstream", recordedAt: "2026-12-11T10:00:00.000Z" }],
    }));

    const oldFile = join(root, "backlog/items/2026-12-01-open-minor-security-sf-1111111111111111.md");
    const openItemBody = [
      "---",
      "schema: pipeline.backlog-item.v1",
      "id: pipeline.open-security-sf-1111111111111111",
      "type: defect",
      "owner: pipeline",
      "status: open",
      "created: 2026-12-01",
      "---",
      "",
      "# Dismissed security finding sf-1111111111111111",
      "",
      "## Description",
      "",
      "pipeline-default-dom-sink in src/a.js: sanitized upstream",
      "",
    ].join("\n");
    writeFileSync(oldFile, openItemBody);

    recordAcceptanceOpenItems({ root, featureId: "feature-two", handoverPath: "docs/state.md", created: "2026-12-11" });
    assert.deepEqual(readdirSync(join(root, "backlog/items")), ["2026-12-01-open-minor-security-sf-1111111111111111.md"]);

    // When the prior item is closed (not open), a new open item is created
    writeFileSync(oldFile, openItemBody.replace("status: open", "status: done"));
    recordAcceptanceOpenItems({ root, featureId: "feature-two", handoverPath: "docs/state.md", created: "2026-12-11" });
    assert.deepEqual(
      readdirSync(join(root, "backlog/items")).sort(),
      ["2026-12-01-open-minor-security-sf-1111111111111111.md", `2026-12-11-open-minor-security-${shiftedId}.md`].sort(),
    );
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function makeRealMiniWaiverRepo(prefix, { profile = "mini", mode = "signature", criticalFile = "src/auth/session.mjs", signed = true } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `c94-2-mini-${prefix}-`)));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.invalid");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const pubSha = createHash("sha256").update(pem).digest("hex");
  const featureId = "mini-feat";
  const planPath = `specs/${featureId}/prd.md`, specPath = `specs/${featureId}/spec.md`, resultPath = `specs/${featureId}/result.md`;
  mkdirSync(join(root, `specs/${featureId}/evidence`), { recursive: true });
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, ".gitignore"), "/scratch/\n/evidence/\n");
  writeFileSync(join(root, ".claude/pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(root, "project/pipeline.json"), JSON.stringify({ schema: "pipeline.project.v1", project: "fixture", handover: "docs/state.md", verify: "node --test" }));
  writeFileSync(join(root, "project/push-threat-model.md"), "# Threat Model\n\nScoped entry.\n");
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs/state.md"), "# State\n\n## Current state\n\nFeature `mini-feat` is active.\n");
  writeFileSync(join(root, "pipeline.user.yaml"), `gates:\n  human_approval: ${mode}\n`);
  writeFileSync(join(root, "project/critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: signed ? [{ keyReference: "po-key", publicKeySha256: pubSha }] : [] }));
  const prdText = "<!-- po-language: en -->\n# Mini PRD\n", specText = "# Mini Spec\n\n| Field | Value |\n| --- | --- |\n| Risk class | low |\n", resultText = "# Mini Result\n";
  writeFileSync(join(root, planPath), prdText); writeFileSync(join(root, specPath), specText); writeFileSync(join(root, resultPath), resultText);
  const planSha256 = sha256Of(prdText), specSha256 = sha256Of(specText), resultSha256 = sha256Of(resultText);
  const submission = { schema: "pipeline.plan-submission.v1", featureId, planPath, planSha256, specPath, specSha256, profile, profileSha256: "a".repeat(64), submittedBy: "PO", submittedAt: "2026-12-10T00:00:00.000Z" };
  const poGateAuthority = { schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: "b".repeat(64), runtimeSha256: "c".repeat(64), receiptSha256: "d".repeat(64), repositoryFingerprint: "e".repeat(64), planPath, planSha256, specPath, specSha256 };
  const state = {
    schema: "pipeline.state.v0",
    activeFeature: { id: featureId, planPath, phase: "implementation" },
    planApproved: true,
    planSubmission: submission,
    planApproval: { schema: "pipeline.plan-approval.v8", approvedBy: "PO", approvedAt: "2026-12-10T00:01:00.000Z", submissionSha256: sha256Of(canonical(submission)), profileSha256: "a".repeat(64), poGateAuthority, priorInvalidationSha256: null, designApprovalBinding: null, designApproval: null },
    continuity: {
      schema: "pipeline.continuity.v0",
      featureId,
      revision: 1,
      runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null },
      authority: { prd: { path: planPath, sha256: planSha256 }, spec: { path: specPath, sha256: specSha256 }, result: { path: resultPath, sha256: resultSha256 } },
      queueHead: { packageId: "P1", actionId: "continuity-state", nextAction: "close", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null },
      blocker: null,
      acknowledgedFinal: null,
      resume: { mode: "immediate", sourceRevision: 1, reasonCode: "active-turn" },
      recovery: null,
      decisionTxn: null,
      closeTransition: null,
      capacity: { concurrencyLimit: 3, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
    },
  };
  writeFileSync(join(root, ".claude/pipeline-state.json"), `${JSON.stringify(state, null, 2)}\n`);
  git("add", "-A"); git("commit", "-q", "-m", "chore: seed mini fixture");
  if (criticalFile) {
    mkdirSync(dirname(join(root, criticalFile)), { recursive: true });
    writeFileSync(join(root, criticalFile), "export const critical = true;\n");
    git("add", "--", criticalFile); git("commit", "-q", "-m", "feat: touch critical surface");
  }
  const flag = (argv, name) => argv[argv.indexOf(name) + 1];
  const runner = (executable, argv) => {
    if (executable === "git") return spawnSync("git", argv, { cwd: root, encoding: "utf8" });
    const script = String(argv[0] ?? "").split("/").at(-1);
    if (script === "verify-evidence-producer.mjs") {
      const head = git("rev-parse", "HEAD").trim(), tree = git("rev-parse", "HEAD^{tree}").trim();
      const outPath = flag(argv, "--out");
      mkdirSync(dirname(join(root, outPath)), { recursive: true });
      writeFileSync(join(root, outPath), `${JSON.stringify({ schema: "pipeline.verify-evidence.v0", mode: flag(argv, "--mode"), exitCode: 0, commit: head, tree, candidate: { commit: head, tree } })}\n`);
      return { status: 0, stdout: JSON.stringify({ status: "passed" }), stderr: "" };
    }
    if (script === "security-scan.mjs") {
      if (argv.includes("--close-postimages")) return POSTIMAGE_PASS;
      mkdirSync(join(root, "evidence"), { recursive: true });
      const head = git("rev-parse", "HEAD").trim(), tree = git("rev-parse", "HEAD^{tree}").trim();
      writeFileSync(join(root, "evidence/security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", candidate: { commit: head, tree }, findings: [], scanners: [] })}\n`);
      writeFileSync(join(root, "evidence/security-latest.v2.verdict.json"), `${JSON.stringify({ verdict: { blocking: false }, coverage: { mode: "none" } })}\n`);
      return { status: 0, stdout: "scan", stderr: "" };
    }
    if (script === "register-feature-package.mjs") return { status: 0, stdout: JSON.stringify({ status: "registered" }), stderr: "" };
    return spawnSync(executable, argv, { cwd: root, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  };
  return { root, git, runner, pem, privateKey, featureId };
}

test("C94-2 (a)+(b): mini critical-surface stop offers PO choice without time numbers; non-mini and conflict flags are refused", async () => {
  const { FINISH_HELP, parse, parseOneShot, splitOneShotArgv } = await import("./finish-feature-support.mjs");
  assert.match(FINISH_HELP, /--waive-mini-critic/u);
  assert.equal(splitOneShotArgv(["--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--waive-mini-critic"]).waiveMiniCritic, true);
  assert.equal(parseOneShot(["--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--waive-mini-critic"]).waiveMiniCritic, true);
  assert.equal(parse(["--by", "PO", "--architecture-impact", "no-architecture-impact", "--waive-mini-critic"]).waiveMiniCritic, true);

  const mini = makeRealMiniWaiverRepo("choice");
  try {
    const stopped = oneShotClose({ rootDir: mini.root, by: "PO", architectureImpact: "no-architecture-impact" }, { runCommand: mini.runner });
    assert.equal(stopped.status, "stopped");
    assert.equal(stopped.stage, "critic-packet");
    assert.equal(stopped.stop.code, "ONESHOT-CRITIC-PACKET-MISSING");
    assert.equal(stopped.miniCriticChoice?.schema, "pipeline.mini-critic-choice.v1");
    assert.equal(stopped.miniCriticChoice?.profile, "mini");
    assert.deepEqual(stopped.miniCriticChoice?.triggers, ["security"]);
    assert.deepEqual(stopped.miniCriticChoice?.triggeredPaths, ["src/auth/session.mjs"]);
    assert.equal(stopped.miniCriticChoice?.totalTriggeredPaths, 1);
    assert.match(stopped.miniCriticChoice?.waiveCommand ?? "", /--waive-mini-critic$/u);
    assert.match(stopped.stop.reason, /security/u);
    assert.match(stopped.stop.reason, /src\/auth\/session\.mjs/u);
    assert.match(stopped.stop.repair, /Option 1/u);
    assert.match(stopped.stop.repair, /Option 2/u);
    assert.match(stopped.stop.repair, /--critic-packet-id <packet-id>/u);
    assert.match(stopped.stop.repair, /--waive-mini-critic/u);
    assert.doesNotMatch(stopped.stop.reason, /\b\d+\s*(?:min|minute|minutes|minuten|hour|hours|stunde|stunden)\b/iu);
    assert.doesNotMatch(stopped.stop.repair, /\b\d+\s*(?:min|minute|minutes|minuten|hour|hours|stunde|stunden)\b/iu);
    assert.throws(() => oneShotClose({ rootDir: mini.root, by: "PO", architectureImpact: "no-architecture-impact", criticPacketId: "a".repeat(32), waiveMiniCritic: true }, { runCommand: mini.runner }), (err) => err.code === "FINISH-MINI-WAIVER-CONFLICT");
  } finally { rmSync(mini.root, { recursive: true, force: true }); }

  for (const profile of ["feature", "epic"]) {
    const nonMini = makeRealMiniWaiverRepo(`non-${profile}`, { profile });
    try {
      assert.throws(() => oneShotClose({ rootDir: nonMini.root, by: "PO", architectureImpact: "no-architecture-impact", waiveMiniCritic: true }, { runCommand: nonMini.runner }), (err) => err.code === "FINISH-MINI-WAIVER-PROFILE");
      assert.throws(() => finishFeature({ rootDir: nonMini.root, by: "PO", architectureImpact: "no-architecture-impact", waiveMiniCritic: true }, { runCommand: nonMini.runner }), (err) => err.code === "FINISH-MINI-WAIVER-PROFILE");
    } finally { rmSync(nonMini.root, { recursive: true, force: true }); }
  }
});

test("C94-2 (c): close-coordinator refuses --waive-mini-critic without verified signed waiver acceptance and on conflict/non-applicable", () => {
  const f = makeRealMiniWaiverRepo("coord-unverified", { profile: "mini", mode: "signature" });
  const coord = fileURLToPath(new URL("./close-coordinator.mjs", import.meta.url));
  const runCoord = (args) => {
    const r = spawnSync(process.execPath, [coord, ...args], { cwd: f.root, encoding: "utf8" });
    return { status: r.status, json: JSON.parse((r.stdout || "{}").trim().split("\n").pop()) };
  };
  try {
    const lc = "c94-2-unverified";
    const s = runCoord(["plan-start", "--root", f.root, "--lifecycle", lc, "--actor", "PO", "--close-intent", "durable-stop"]);
    assert.equal(runCoord(["apply-start", "--root", f.root, "--lifecycle", lc, "--actor", "PO", "--close-intent", "durable-stop", "--plan-sha256", s.json.planSha256, "--activate"]).status, 0);
    const cp = runCoord(["plan-transition", "--root", f.root, "--lifecycle", lc, "--actor", "PO", "--phase", "checkpointed"]);
    assert.equal(runCoord(["apply-transition", "--root", f.root, "--lifecycle", lc, "--actor", "PO", "--phase", "checkpointed", "--plan-sha256", cp.json.planSha256, "--activate"]).status, 0);
    const head = f.git("rev-parse", "HEAD").trim();
    writeFileSync(join(f.root, "specs/mini-feat/close-req.json"), JSON.stringify({ schema: "pipeline.continuity-close.v0", featureId: f.featureId, expectedRevision: 1, result: { path: "specs/mini-feat/result.md", sha256: sha256Of("# Mini Result\n") }, closeEvidence: { path: "specs/mini-feat/prd.md", sha256: sha256Of("<!-- po-language: en -->\n# Mini PRD\n") } }));
    // Unsigned chat attribution record in signature mode must still fail CLOSE-MINI-WAIVER-UNVERIFIED.
    writeFileSync(join(f.root, "specs/mini-feat/acceptance.md"), renderAcceptanceSection({ candidate: head, answer: "yes", openChecks: ["any manual or real-device check of the product, which this close does not run"], basis: "attribution", criticDisposition: { schema: "pipeline.close-critic-disposition.v1", route: "po-waived-mini", reason: "po-waived-mini-critical-surface", profile: "mini", triggers: ["security"], triggeredPaths: ["src/auth/session.mjs"], totalTriggeredPaths: 1 } }));
    const unverified = runCoord(["plan-transition", "--root", f.root, "--lifecycle", lc, "--actor", "PO", "--phase", "feature-close-prepared", "--architecture-impact", "no-architecture-impact", "--continuity-close-request", "specs/mini-feat/close-req.json", "--waive-mini-critic"]);
    assert.equal(unverified.status, 2);
    assert.equal(unverified.json.code, "CLOSE-MINI-WAIVER-UNVERIFIED");
    const conflict = runCoord(["plan-transition", "--root", f.root, "--lifecycle", lc, "--actor", "PO", "--phase", "feature-close-prepared", "--architecture-impact", "no-architecture-impact", "--continuity-close-request", "specs/mini-feat/close-req.json", "--audit-request", "specs/mini-feat/audit-request.json", "--waive-mini-critic"]);
    assert.equal(conflict.status, 2);
    assert.equal(conflict.json.code, "CLOSE-MINI-WAIVER-CONFLICT");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C94-2 (d)+(e): signature-mode and chat-mode mini closes with --waive-mini-critic bind po-waived-mini, emit waived-by-po-mini, and pass push-prepare", async () => {
  const { pushPrepareReport } = await import("./push-prepare.mjs");
  const { planVerifySelection } = await import("../lib/verify-selection.mjs");
  const { buildMiniCriticWaiverDisposition } = await import("../lib/close-critic-disposition.mjs");
  // (d) Full E2E signature mode -> closed-local -> pushPrepareReport
  const sig = makeRealMiniWaiverRepo("e2e-sig", { profile: "mini", mode: "signature" });
  try {
    const asked = oneShotClose({ rootDir: sig.root, by: "PO", architectureImpact: "no-architecture-impact", waiveMiniCritic: true }, { runCommand: sig.runner });
    assert.equal(asked.status, "stopped", JSON.stringify(asked));
    assert.equal(asked.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
    const reqPath = requestPathOf(asked.stop);
    const reqObj = JSON.parse(readFileSync(join(sig.root, reqPath), "utf8"));
    assert.deepEqual(reqObj.criticDisposition, buildMiniCriticWaiverDisposition({ triggers: ["security"], triggeredPaths: ["src/auth/session.mjs"] }));
    assert.match(asked.signaturePurpose.text, /po-waived-mini/u);
    const signed = signAcceptance(sig, reqPath);
    const prepared = oneShotClose({ rootDir: sig.root, by: "PO", architectureImpact: "no-architecture-impact", waiveMiniCritic: true, acceptanceProof: signed.proofPath }, { runCommand: sig.runner });
    assert.equal(prepared.status, "commit-required", JSON.stringify(prepared));
    assert.match(prepared.next, /--waive-mini-critic/u);
    sig.git("add", "--", ...prepared.commit.paths);
    sig.git("commit", "-q", "-m", prepared.commit.message);
    const closedLocal = oneShotClose({ rootDir: sig.root, by: "PO", architectureImpact: "no-architecture-impact", waiveMiniCritic: true, resumeLifecycleId: prepared.resumeLifecycleId }, { runCommand: sig.runner });
    assert.equal(closedLocal.status, "closed-local", JSON.stringify(closedLocal));
    assert.equal(closedLocal.criticStatus, "waived-by-po-mini");
    const fvPath = join(sig.root, ".git/agent-pipeline/publication-close", closedLocal.lifecycleId, "evidence/final-verification.json");
    assert.equal(JSON.parse(readFileSync(fvPath, "utf8")).criticStatus, "waived-by-po-mini");
    const headCommit = sig.git("rev-parse", "HEAD").trim();
    const pushVerify = { schema: "pipeline.verify-evidence.v0", exitCode: 0, commit: headCommit, selection: planVerifySelection({ mode: "push", baseCommit: "base", candidateCommit: headCommit, changedPaths: ["src/auth/session.mjs"], registeredSuiteIds: ["a"], policy: { schema: "pipeline.verify-selection.v1", baseline: [], areas: [{ id: "source", paths: ["src/**"], suites: ["a"] }] } }) };
    const pushRes = pushPrepareReport(["--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"], {
      dir: sig.root, gitHead: () => headCommit, gitCommonDir: () => join(sig.root, ".git"), gitStatus: () => "",
      ghSpawn: () => ({ status: 1, stdout: "", stderr: "" }),
      exists: (p) => p.endsWith("push-threat-model.md") || p.endsWith("trust-policy.json") || existsSync(p) || existsSync(join(sig.root, p)),
      readFile: (p) => {
        if (p.endsWith("verify-latest.json")) return JSON.stringify(pushVerify);
        if (p.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "po-key", publicKeySha256: "a".repeat(64), humanName: "PO" });
        return readFileSync(p.startsWith("/") ? p : join(sig.root, p), "utf8");
      },
      readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [] }),
      parseHumanArgs: () => ({ directory: "/external/po-dir" }),
      readState: () => ({ status: "ok", state: { activeFeature: { id: sig.featureId, planPath: `specs/${sig.featureId}/prd.md` } } }),
      requiresPublicationReview: () => true,
      checkCriticBoundVerify: () => ({ ok: false, code: "private-critic-binding-unavailable" }),
      isSecurityGateActive: () => false,
      pipelineStateRun: () => { console.log(JSON.stringify({ schema: "pipeline.push-subject-preview.v1", subjectSha256: "b".repeat(64) })); return 0; },
    });
    const cbv = pushRes.report.checks.find((c) => c.id === "critic-bound-verify");
    assert.equal(cbv?.ok, true, JSON.stringify(pushRes.report));
    assert.match(cbv?.message ?? "", /waived-by-po-mini/u);
    assert.equal(pushRes.report.ready, true, JSON.stringify(pushRes.report));
  } finally { rmSync(sig.root, { recursive: true, force: true }); }

  // (e) Chat mode -> closed-local with criticStatus 'waived-by-po-mini'
  const chat = makeRealMiniWaiverRepo("e2e-chat", { profile: "mini", mode: "chat" });
  try {
    const prepared = oneShotClose({ rootDir: chat.root, by: "PO", architectureImpact: "no-architecture-impact", waiveMiniCritic: true, humanAcceptance: "yes" }, { runCommand: chat.runner });
    assert.equal(prepared.status, "commit-required", JSON.stringify(prepared));
    chat.git("add", "--", ...prepared.commit.paths);
    chat.git("commit", "-q", "-m", prepared.commit.message);
    const closedLocal = oneShotClose({ rootDir: chat.root, by: "PO", architectureImpact: "no-architecture-impact", waiveMiniCritic: true, resumeLifecycleId: prepared.resumeLifecycleId }, { runCommand: chat.runner });
    assert.equal(closedLocal.status, "closed-local", JSON.stringify(closedLocal));
    assert.equal(closedLocal.criticStatus, "waived-by-po-mini");
    const fvPath = join(chat.root, ".git/agent-pipeline/publication-close", closedLocal.lifecycleId, "evidence/final-verification.json");
    assert.equal(JSON.parse(readFileSync(fvPath, "utf8")).criticStatus, "waived-by-po-mini");
  } finally { rmSync(chat.root, { recursive: true, force: true }); }
});

test("C95-2: criticCourseRangeGap (in finish-feature-verify-reuse.mjs) skips setup commits, uses --reverse + earliestCommitByAncestry, runs before result-bootstrap, prints --range-gap-backfill, and accepts verified passing backfill packets", async () => {
  const reuse = await import("../lib/finish-feature-verify-reuse.mjs");
  assert.equal(typeof reuse.criticCourseRangeGap, "function", "criticCourseRangeGap must be exported from lib/finish-feature-verify-reuse.mjs");

  const f = oneShotFixture({ continuity: true, resultBound: false, acceptance: false });
  try {
    mkdirSync(join(f.root, "docs/adr"), { recursive: true });
    mkdirSync(join(f.root, "architecture/map"), { recursive: true });
    mkdirSync(join(f.root, "src"), { recursive: true });
    writeFileSync(join(f.root, "specs/feature-abc/prd.md"), "# PRD\n");
    writeFileSync(join(f.root, "specs/feature-abc/spec.md"), "# Spec\n");
    writeFileSync(join(f.root, "specs/feature-abc/lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-abc", rigor: 1 }, state: "implementing", artifacts: [] })}\n`);
    f.git("add", "-A");
    f.git("commit", "-q", "-m", "docs: feature package");
    const pkgBase = f.git("rev-parse", "HEAD").trim();

    // Setup-only commit should NOT be flagged by criticCourseRangeGap
    writeFileSync(join(f.root, "docs/adr/0001-design.md"), "# ADR\n");
    writeFileSync(join(f.root, "architecture/map/index.md"), "# Map\n");
    f.git("add", "-A");
    f.git("commit", "-q", "-m", "chore: setup design and map");
    const setupCommit = f.git("rev-parse", "HEAD").trim();

    // Two uncovered product commits in chronological order: prod1 (oldest) then prod2
    writeFileSync(join(f.root, "src/p1.mjs"), "export const p1 = 1;\n");
    f.git("add", "--", "src/p1.mjs");
    f.git("commit", "-q", "-m", "feat: prod 1");
    const prod1 = f.git("rev-parse", "HEAD").trim();

    writeFileSync(join(f.root, "src/p2.mjs"), "export const p2 = 2;\n");
    f.git("add", "--", "src/p2.mjs");
    f.git("commit", "-q", "-m", "feat: prod 2");
    const prod2 = f.git("rev-parse", "HEAD").trim();
    const genesisBase = prod2;

    writeFileSync(join(f.root, "src/reviewed.mjs"), "export const r = 3;\n");
    f.git("add", "--", "src/reviewed.mjs");
    f.git("commit", "-q", "-m", "feat: reviewed commit");
    const candidateHead = f.git("rev-parse", "HEAD").trim();

    // Verify setupCommit alone before genesisBase produces NO range gap
    const noGapSetupOnly = reuse.criticCourseRangeGap({
      root: f.root, featureId: "feature-abc", candidateHead,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: setupCommit, commit: candidateHead } }, diff: { base: setupCommit } }] }) },
      rerunCmd: "node finish-feature.mjs --one-shot",
      stateWriter: "pipeline-state.mjs", prepareDispatch: "prepare-dispatch.mjs", specPath: "specs/feature-abc/spec.md",
    });
    // Wait: setupCommit has prod1, prod2 after it so use setupCommit..setupCommit -> check with genesis=setupCommit!
    const cleanSetup = reuse.criticCourseRangeGap({
      root: f.root, featureId: "feature-abc", candidateHead,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: setupCommit, commit: prod1 } }, diff: { base: setupCommit } }] }) },
      rerunCmd: "node finish-feature.mjs --one-shot",
      stateWriter: "pipeline-state.mjs", prepareDispatch: "prepare-dispatch.mjs", specPath: "specs/feature-abc/spec.md",
    });
    assert.equal(cleanSetup, null, "setup-only commits before genesisBase must NOT trigger range gap");

    // 1. oneShotClose on continuity feature with resultBound=false stops BEFORE result-bootstrap with zero mutations
    const pubCloseDir = join(f.root, ".git", "agent-pipeline", "publication-close");
    const beforePubClose = existsSync(pubCloseDir) ? readdirSync(pubCloseDir) : [];
    const stopped = oneShotClose({ ...f.input, humanAcceptance: "yes, I accept" }, {
      runCommand: f.runner,
      resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: genesisBase, commit: candidateHead } }, diff: { base: genesisBase } }] }),
    });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped));
    assert.equal(stopped.stage, "critic-range");
    assert.equal(stopped.stop.code, "ONESHOT-CRITIC-RANGE-GAP");
    assert.equal(stopped.resultBootstrap, undefined, "must stop BEFORE result-bootstrap");
    assert.equal(f.git("rev-parse", "HEAD").trim(), candidateHead, "HEAD must not move (zero repo mutation)");
    assert.equal(f.git("status", "--porcelain"), "", "working tree must remain clean");
    const afterPubClose = existsSync(pubCloseDir) ? readdirSync(pubCloseDir) : [];
    assert.deepEqual(afterPubClose, beforePubClose, "no orphan coordinator lifecycle created");
    assert.doesNotMatch(stopped.stop.repair, /supersede the incomplete Critic course/u);
    assert.match(stopped.stop.repair, /--range-gap-backfill/u);
    assert.ok(stopped.stop.repair.includes(`--base ${setupCommit}`), `recommendedBase should be parent of oldest uncovered commit (setupCommit ${setupCommit}), got: ${stopped.stop.repair}`);
    assert.ok(stopped.stop.repair.includes(`--candidate ${genesisBase}`), stopped.stop.repair);

    // 2. Consumed passing backfill packet covering (setupCommit..genesisBase] resolves the gap; tampered marker does not!
    const { canonicalJson, sha256 } = await import("../lib/critic-packet-preflight-read.mjs");
    const controlRoot = join(f.root, ".git", "agent-pipeline", "critic-packets");
    const bfPacketId = "aa".repeat(16);
    const bfDir = join(controlRoot, bfPacketId);
    mkdirSync(bfDir, { recursive: true });
    const bfPacket = { schema: "pipeline.critic-candidate-packet.v1", packetId: bfPacketId, candidate: { base: setupCommit, commit: genesisBase, tree: f.git("rev-parse", `${genesisBase}^{tree}`).trim() }, diff: { base: setupCommit, commit: genesisBase } };
    const bfReceipt = { schema: "pipeline.session-critic-receipt.v1", packetId: bfPacketId, reviewPass: true };
    const bfResult = { verdict: { pass: true, findings: [] } };
    const bfMarker = { schema: "pipeline.critic-range-gap-backfill-receipt.v1", packetId: bfPacketId, featureId: "feature-abc", genesisBase, baseCommit: setupCommit, candidateCommit: genesisBase, reviewPass: true, receiptSha256: sha256(canonicalJson(bfReceipt)) };
    writeFileSync(join(bfDir, "range-gap-backfill.json"), canonicalJson({ ...bfMarker, receiptSha256: "f".repeat(64) }), { mode: 0o600 });
    const tampered = reuse.criticCourseRangeGap({
      root: f.root, featureId: "feature-abc", candidateHead,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: genesisBase, commit: candidateHead } }, diff: { base: genesisBase } }] }), readConsumedCandidateResultFn: () => ({ packet: bfPacket, receipt: bfReceipt, result: bfResult }) },
      rerunCmd: "node finish-feature.mjs --one-shot", stateWriter: "pipeline-state.mjs", prepareDispatch: "prepare-dispatch.mjs", specPath: "specs/feature-abc/spec.md",
    });
    assert.notEqual(tampered, null, "tampered backfill receiptSha256 must NOT close the range gap");

    writeFileSync(join(bfDir, "range-gap-backfill.json"), canonicalJson(bfMarker), { mode: 0o600 });
    const covered = reuse.criticCourseRangeGap({
      root: f.root, featureId: "feature-abc", candidateHead,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: genesisBase, commit: candidateHead } }, diff: { base: genesisBase } }] }), readConsumedCandidateResultFn: () => ({ packet: bfPacket, receipt: bfReceipt, result: bfResult }) },
      rerunCmd: "node finish-feature.mjs --one-shot", stateWriter: "pipeline-state.mjs", prepareDispatch: "prepare-dispatch.mjs", specPath: "specs/feature-abc/spec.md",
    });
    assert.equal(covered, null, "verified passing backfill packet covering setupCommit..genesisBase must clear the range gap");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C95-3: CLI --one-shot defaults autoCommit=true through closed-local + pushEvidenceAuto (feature & mini) and respects --no-auto-commit / --stage / staged-conflict fallback", async () => {
  const { FINISH_HELP, autoCommitCloseOutputs, parseOneShot, splitOneShotArgv } = await import("./finish-feature-support.mjs");
  const reuse = await import("../lib/finish-feature-verify-reuse.mjs");
  assert.equal(typeof reuse.refreshPushEvidenceAtClosedLocal, "function");
  assert.match(FINISH_HELP, /--no-auto-commit/u);
  assert.equal(parseOneShot(["--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact"]).autoCommit, true);
  assert.equal(parseOneShot(["--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--no-auto-commit"]).autoCommit, false);
  assert.equal(parseOneShot(["--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--stage"]).autoCommit, false);
  assert.equal(splitOneShotArgv(["--one-shot", "--by", "PO", "--no-auto-commit"]).noAutoCommit, true);
  assert.throws(() => splitOneShotArgv(["--one-shot", "--no-auto-commit", "--no-auto-commit"]), (err) => err.code === "FINISH-USAGE");

  // 1. autoCommitCloseOutputs allows tracked deletions safely
  const delRoot = realpathSync(mkdtempSync(join(tmpdir(), "c95-3-del-")));
  try {
    const dGit = (...args) => execFileSync("git", ["-C", delRoot, ...args], { encoding: "utf8" });
    dGit("init", "-q"); dGit("config", "user.name", "Test"); dGit("config", "user.email", "test@example.invalid");
    writeFileSync(join(delRoot, "obsolete.txt"), "remove me\n");
    dGit("add", "--", "obsolete.txt");
    dGit("commit", "-q", "-m", "chore: seed file");
    rmSync(join(delRoot, "obsolete.txt"));
    const stages = [];
    const committed = autoCommitCloseOutputs({
      runner: (cmd, args) => spawnSync(cmd, args, { cwd: delRoot, encoding: "utf8" }),
      root: delRoot,
      paths: ["obsolete.txt"],
      message: "chore: delete tracked file",
      stages,
      stageName: "close-auto-committed",
    });
    assert.equal(committed, true, "tracked deletion should auto-commit cleanly");
    assert.deepEqual(stages, ["close-auto-committed"]);
    assert.equal(dGit("status", "--porcelain").trim(), "");
  } finally { rmSync(delRoot, { recursive: true, force: true }); }

  // 2. feature profile: oneShotClose with autoCommit: true reaches closed-local + release pushEvidenceAuto
  const feat = oneShotFixture({ handover: true });
  try {
    const res = oneShotClose({ ...feat.input, autoCommit: true }, { runCommand: feat.runner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    assert.ok(res.stages.includes("close-auto-committed"), JSON.stringify(res.stages));
    assert.ok(res.stages.includes("push-evidence-auto-refreshed"), JSON.stringify(res.stages));
    assert.deepEqual(res.pushEvidenceAuto, { status: "ready", mode: "release", out: "evidence/verify-latest.json" });
    assert.equal(res.next, "The feature is closed locally and push evidence (evidence/verify-latest.json) is ready at HEAD. Run push-init to prepare the push.");
    const latest = JSON.parse(readFileSync(join(feat.root, "evidence/verify-latest.json"), "utf8"));
    assert.equal(latest.mode, "release");
    assert.equal(latest.commit, feat.git("rev-parse", "HEAD").trim());
  } finally { rmSync(feat.root, { recursive: true, force: true }); }

  // 3. mini low-risk (skipped-mini-low-risk): autoCommit: true reaches closed-local + push mode pushEvidenceAuto
  const miniLow = makeRealMiniWaiverRepo("auto-low-risk", { profile: "mini", mode: "chat", criticalFile: null });
  try {
    const res = oneShotClose({ rootDir: miniLow.root, by: "PO", architectureImpact: "no-architecture-impact", humanAcceptance: "yes", autoCommit: true }, { runCommand: miniLow.runner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    assert.equal(res.criticStatus, "skipped-mini-low-risk");
    assert.ok(res.stages.includes("close-auto-committed"), JSON.stringify(res.stages));
    assert.ok(res.stages.includes("push-evidence-auto-refreshed"), JSON.stringify(res.stages));
    assert.deepEqual(res.pushEvidenceAuto, { status: "ready", mode: "push", out: "evidence/verify-latest.json" });
    const latest = JSON.parse(readFileSync(join(miniLow.root, "evidence/verify-latest.json"), "utf8"));
    assert.equal(latest.mode, "push");
    assert.equal(latest.commit, miniLow.git("rev-parse", "HEAD").trim());
  } finally { rmSync(miniLow.root, { recursive: true, force: true }); }

  // 4. mini PO-waived (waived-by-po-mini): autoCommit: true reaches closed-local + push mode pushEvidenceAuto
  const miniWaived = makeRealMiniWaiverRepo("auto-waived", { profile: "mini", mode: "chat" });
  try {
    const res = oneShotClose({ rootDir: miniWaived.root, by: "PO", architectureImpact: "no-architecture-impact", waiveMiniCritic: true, humanAcceptance: "yes", autoCommit: true }, { runCommand: miniWaived.runner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    assert.equal(res.criticStatus, "waived-by-po-mini");
    assert.ok(res.stages.includes("close-auto-committed"), JSON.stringify(res.stages));
    assert.ok(res.stages.includes("push-evidence-auto-refreshed"), JSON.stringify(res.stages));
    assert.deepEqual(res.pushEvidenceAuto, { status: "ready", mode: "push", out: "evidence/verify-latest.json" });
  } finally { rmSync(miniWaived.root, { recursive: true, force: true }); }

  // 5. unrelated staged changes fall back cleanly to commit-required
  const conflict = oneShotFixture({ handover: true });
  try {
    writeFileSync(join(conflict.root, "unrelated.txt"), "staged before close\n");
    conflict.git("add", "--", "unrelated.txt");
    const res = oneShotClose({ ...conflict.input, autoCommit: true }, { runCommand: conflict.runner });
    assert.equal(res.status, "commit-required", JSON.stringify(res));
    assert.equal(res.stages.includes("close-auto-committed"), false);
  } finally { rmSync(conflict.root, { recursive: true, force: true }); }

  // 6. refreshPushEvidenceAtClosedLocal best-effort edge cases
  const skipped = reuse.refreshPushEvidenceAtClosedLocal({
    runner: () => { throw new Error("must not run"); },
    root: "/tmp/unused",
    closedFeatureId: "feature-abc",
    criticPacketId: null,
    packetOfAuditRequest: () => null,
    verifyProducer: "v.mjs",
    securityScan: "s.mjs",
    closedCriticStatus: null,
    followUpStatus: "committed",
    stages: [],
  });
  assert.deepEqual(skipped, { status: "skipped", reason: "no-push-evidence-route" });
  const stagesFail = [];
  const unavailable = reuse.refreshPushEvidenceAtClosedLocal({
    runner: () => ({ status: 2, stdout: "", stderr: "verify red" }),
    root: "/tmp/unused",
    closedFeatureId: "feature-abc",
    criticPacketId: "a".repeat(32),
    packetOfAuditRequest: () => null,
    verifyProducer: "v.mjs",
    securityScan: "s.mjs",
    closedCriticStatus: null,
    followUpStatus: "committed",
    stages: stagesFail,
  });
  assert.equal(unavailable.status, "unavailable");
  assert.match(unavailable.reason, /verify red/u);
  assert.deepEqual(stagesFail, []);
});

test("C99-A: oneShotClose writes close-quality-snapshot.json before finishFeature seals the audit bundle and forwards --critic-packet-id to critic-addenda", async () => {
  const { renderAuditBundleQualitySection } = await import("../lib/close-quality-readback.mjs");
  const { buildAuditBundle, planAuditBundle } = await import("../lib/audit-bundle.mjs");
  const f = oneShotFixture({ handover: true });
  try {
    writeFileSync(join(f.root, "specs/feature-abc/prd.md"), "# PRD\n");
    writeFileSync(join(f.root, "specs/feature-abc/spec.md"), "# Spec\n");
    writeFileSync(join(f.root, "specs/feature-abc/acceptance.md"), "# Acceptance\n");
    writeFileSync(join(f.root, "specs/feature-abc/candidate.json"), "{}\n");
    f.git("add", "--", "specs/feature-abc/prd.md", "specs/feature-abc/spec.md", "specs/feature-abc/acceptance.md", "specs/feature-abc/candidate.json");
    f.git("commit", "-q", "-m", "docs: add feature package docs");
    const head = f.git("rev-parse", "HEAD").trim();
    const tree = f.git("rev-parse", "HEAD^{tree}").trim();
    const artifacts = [
      ...["prd", "spec", "acceptance", "result"].map((name) => ({
        class: name,
        path: `specs/feature-abc/${name}.md`,
        sha256: sha256Of(readFileSync(join(f.root, `specs/feature-abc/${name}.md`))),
        authority: name === "prd" || name === "spec",
        mutability: "mutable",
        retention: "active",
      })),
      {
        class: "candidate-evidence",
        path: "specs/feature-abc/candidate.json",
        sha256: sha256Of(readFileSync(join(f.root, "specs/feature-abc/candidate.json"))),
        authority: false,
        mutability: "immutable",
        retention: "active",
      },
    ];
    writeFileSync(join(f.root, "specs/feature-abc/lifecycle.json"), JSON.stringify({
      schema: "pipeline.feature-package.v1",
      feature: { id: "feature-abc", rigor: 1 },
      state: "completed",
      artifacts,
      candidate: { commit: head, tree },
      supersedes: null,
    }));

    const addendaArgvs = [];
    let snapshotBeforeBundle = false;
    let builtReadmePath = null;
    const runner = (executable, argv) => {
      const script = executable === "git" ? "git" : String(argv?.[0] ?? "").split("/").at(-1);
      const sub = argv?.[1];
      if (script === "close-coordinator.mjs" && sub === "critic-addenda") addendaArgvs.push(argv);
      if (script === "close-coordinator.mjs" && sub === "plan-start") {
        snapshotBeforeBundle = existsSync(join(f.root, "specs/feature-abc/evidence/close-quality-snapshot.json"));
      }
      const res = f.runner(executable, argv);
      if (script === "close-coordinator.mjs" && sub === "apply-transition" && argv.includes("feature-close-prepared") && res.status === 0) {
        const plan = planAuditBundle({
          repositoryRoot: f.root,
          manifestPath: "specs/feature-abc/lifecycle.json",
          bundleId: "feature-abc",
          coreVersion: "0.7.0",
          packs: [{
            schema: "pipeline.organization-policy-pack.v1",
            packId: "pipeline-core-baseline",
            revision: "a".repeat(64),
            compatibility: { minimumCoreVersion: "0.4.0", maximumCoreVersion: "0.9.0" },
            governanceFloors: { requireHumanDecisionLedger: true, allowExternalAuthority: false },
            documentClasses: [{ class: "security", mode: "controlled-publication", approvalRequired: true }],
          }],
        });
        const extraReadmeSection = renderAuditBundleQualitySection({ root: f.root, featureId: "feature-abc", manifest: plan });
        const outputPath = `audit-bundles/feature-abc/${head}`;
        // Seal bundle synchronously via buildAuditBundle helper? buildAuditBundle is async; render README assertion via extraReadmeSection and buildAuditBundle after oneShotClose or check extraReadmeSection.
        builtReadmePath = join(f.root, outputPath, "README.md");
        mkdirSync(join(f.root, outputPath), { recursive: true });
        writeFileSync(builtReadmePath, `# Bundle\n${extraReadmeSection}`);
      }
      return res;
    };
    const res = oneShotClose(f.input, { runCommand: runner });
    assert.equal(res.status, "commit-required", JSON.stringify(res).slice(0, 400));
    assert.equal(addendaArgvs.length, 1);
    const idx = addendaArgvs[0].indexOf("--critic-packet-id");
    assert.notEqual(idx, -1, `expected --critic-packet-id in ${JSON.stringify(addendaArgvs[0])}`);
    assert.equal(addendaArgvs[0][idx + 1], f.packetId);
    assert.equal(snapshotBeforeBundle, true, "close-quality-snapshot.json must exist BEFORE finishFeature starts close-coordinator");
    assert.ok(builtReadmePath !== null && existsSync(builtReadmePath));
    const readme = readFileSync(builtReadmePath, "utf8");
    assert.match(readme, /\| Quality row \| Status \| Evidence \|/u);
    assert.doesNotMatch(readme, /Close quality snapshot: not recorded/u);
    // Also seal a real bundle using buildAuditBundle to confirm full integration.
    const plan = planAuditBundle({
      repositoryRoot: f.root,
      manifestPath: "specs/feature-abc/lifecycle.json",
      bundleId: "feature-abc",
      coreVersion: "0.7.0",
      packs: [{
        schema: "pipeline.organization-policy-pack.v1",
        packId: "pipeline-core-baseline",
        revision: "a".repeat(64),
        compatibility: { minimumCoreVersion: "0.4.0", maximumCoreVersion: "0.9.0" },
        governanceFloors: { requireHumanDecisionLedger: true, allowExternalAuthority: false },
        documentClasses: [{ class: "security", mode: "controlled-publication", approvalRequired: true }],
      }],
    });
    const extraReadmeSection = renderAuditBundleQualitySection({ root: f.root, featureId: "feature-abc", manifest: plan });
    await buildAuditBundle({ repositoryRoot: f.root, outputPath: `audit-bundles/feature-abc/${head}-real`, plan, extraReadmeSection });
    const sealedReadme = readFileSync(join(f.root, `audit-bundles/feature-abc/${head}-real`, "README.md"), "utf8");
    assert.match(sealedReadme, /\| Quality row \| Status \| Evidence \|/u);
    assert.doesNotMatch(sealedReadme, /Close quality snapshot: not recorded/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C100-2 (AC-264): oneShotClose filters Critic packet discovery to active feature across mini choice, mini low-risk skip, single active packet, and multi-active stop", () => {
  const writePacket = (root, id, payload) => {
    const dir = join(root, ".git/agent-pipeline/critic-packets", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "packet.json"), `${JSON.stringify(payload)}\n`);
  };
  const priorA = "1".repeat(32);
  const priorB = "2".repeat(32);
  const activeA = "3".repeat(32);
  const activeB = "4".repeat(32);

  // (a) Active mini feature with critical-zone touch + 2 historical closed-feature packets -> miniCriticChoice stop
  const miniChoice = makeRealMiniWaiverRepo("c100-2-choice", { profile: "mini", mode: "signature", criticalFile: "src/auth/session.mjs" });
  try {
    writePacket(miniChoice.root, priorA, { request: { taskId: "prior-a-task" }, references: [{ kind: "spec", path: "specs/prior-a/spec.md" }] });
    writePacket(miniChoice.root, priorB, { request: { taskId: "prior-b-task" }, references: [{ kind: "spec", path: "specs/prior-b/spec.md" }] });
    const stopped = oneShotClose({ rootDir: miniChoice.root, by: "PO", architectureImpact: "no-architecture-impact" }, { runCommand: miniChoice.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped));
    assert.equal(stopped.stage, "critic-packet");
    assert.equal(stopped.stop.code, "ONESHOT-CRITIC-PACKET-MISSING");
    assert.doesNotMatch(stopped.stop.reason, /Several Critic packets exist/u);
    assert.equal(stopped.miniCriticChoice?.schema, "pipeline.mini-critic-choice.v1");
    assert.deepEqual(stopped.miniCriticChoice?.triggers, ["security"]);
  } finally { rmSync(miniChoice.root, { recursive: true, force: true }); }

  // (b) Active low-risk mini feature + 1 historical closed-feature packet -> enters miniLowRiskSkip cleanly
  const miniLow = makeRealMiniWaiverRepo("c100-2-low", { profile: "mini", mode: "chat", criticalFile: null });
  try {
    writePacket(miniLow.root, priorA, { request: { taskId: "prior-a-task" }, references: [{ kind: "spec", path: "specs/prior-a/spec.md" }] });
    const res = oneShotClose({ rootDir: miniLow.root, by: "PO", architectureImpact: "no-architecture-impact", humanAcceptance: "yes", autoCommit: true }, { runCommand: miniLow.runner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    assert.equal(res.criticStatus, "skipped-mini-low-risk");
  } finally { rmSync(miniLow.root, { recursive: true, force: true }); }

  // (c) Active feature + 2 historical closed-feature packets + 1 active-feature packet -> auto-selects the 1 active packet
  const singleActive = oneShotFixture({ packetOnDisk: false, handover: true });
  try {
    writePacket(singleActive.root, priorA, { request: { taskId: "prior-a-task" }, references: [{ kind: "spec", path: "specs/prior-a/spec.md" }] });
    writePacket(singleActive.root, priorB, { request: { taskId: "mini-direct-prior-b" }, references: [] });
    writePacket(singleActive.root, activeA, { request: { taskId: "active-task" }, references: [{ kind: "spec", path: "specs/feature-abc/spec.md" }] });
    const res = oneShotClose({ ...singleActive.input, criticPacketId: null }, { runCommand: singleActive.runner });
    assert.equal(res.status, "commit-required", JSON.stringify(res));
    assert.deepEqual(singleActive.independenceChecks, [activeA]);
  } finally { rmSync(singleActive.root, { recursive: true, force: true }); }

  // (d) Active feature + 2 historical closed-feature packets + 2 active-feature packets -> stops listing ONLY the 2 active packets
  const multiActive = oneShotFixture({ packetOnDisk: false });
  try {
    writePacket(multiActive.root, priorA, { request: { taskId: "prior-a-task" }, references: [{ kind: "spec", path: "specs/prior-a/spec.md" }] });
    writePacket(multiActive.root, priorB, { coordinatorOnly: { courseContext: { featureId: "prior-b" } }, references: [{ kind: "spec", path: "specs/feature-abc/spec.md" }] });
    writePacket(multiActive.root, activeA, { request: { taskId: "active-a" }, references: [{ kind: "spec", path: "specs/feature-abc/spec.md" }] });
    writePacket(multiActive.root, activeB, { coordinatorOnly: { courseContext: { featureId: "feature-abc" } }, request: { taskId: "active-b" }, references: [] });
    const stopped = oneShotClose({ ...multiActive.input, criticPacketId: null }, { runCommand: multiActive.runner });
    assert.equal(stopped.status, "stopped", JSON.stringify(stopped));
    assert.equal(stopped.stop.code, "ONESHOT-CRITIC-PACKET-MISSING");
    assert.match(stopped.stop.reason, /Several Critic packets exist/u);
    assert.match(stopped.stop.reason, new RegExp(activeA, "u"));
    assert.match(stopped.stop.reason, new RegExp(activeB, "u"));
    assert.doesNotMatch(stopped.stop.reason, new RegExp(priorA, "u"));
    assert.doesNotMatch(stopped.stop.reason, new RegExp(priorB, "u"));
  } finally { multiActive.cleanup ? multiActive.cleanup() : rmSync(multiActive.root, { recursive: true, force: true }); }
});

test("C101-B (1): registerAndAdvanceOneShotPackage advances approved manifest through implementing -> verifying -> completed", async () => {
  const { registerAndAdvanceOneShotPackage } = await import("./finish-feature-support.mjs");
  const root = mkdtempSync(join(tmpdir(), "c101b-approved-pkg-"));
  try {
    mkdirSync(join(root, "specs/feat-a"), { recursive: true });
    writeFileSync(join(root, "specs/feat-a/lifecycle.json"), "{}\n");
    const movesFor = (pkgState, moved = false) => {
      const stages = [];
      const plans = [];
      const runner = (exe, argv) => {
        const script = String(argv[0] ?? "").split("/").at(-1);
        if (script === "register-feature-package.mjs") return { status: 0, stdout: JSON.stringify({ status: "registered" }), stderr: "" };
        if (script === "pipeline-state.mjs" && argv[1] === "feature-package-plan") {
          const next = argv[argv.indexOf("--next-state") + 1];
          plans.push(next);
          return { status: 0, stdout: JSON.stringify({ planSha256: "a".repeat(64) }), stderr: "" };
        }
        if (script === "pipeline-state.mjs" && argv[1] === "feature-package-apply") {
          return { status: 0, stdout: JSON.stringify({ status: "applied" }), stderr: "" };
        }
        throw new Error(`unexpected call: ${exe} ${argv.join(" ")}`);
      };
      const out = registerAndAdvanceOneShotPackage({
        runner,
        root,
        manifest: "specs/feat-a/lifecycle.json",
        verifyPath: "specs/feat-a/evidence/verify-candidate.json",
        miniLowRiskSkip: false,
        packageAt: () => ({ state: pkgState, moved }),
        stages,
        again: null,
        stopResult: (stage, code, reason, repair) => ({ status: "stopped", stage, stop: { code, reason, repair } }),
        repairFor: (err) => err.message,
      });
      assert.equal(out.stop, null);
      return plans;
    };
    assert.deepEqual(movesFor("approved"), ["implementing", "verifying", "completed"]);
    assert.deepEqual(movesFor("implementing"), ["verifying", "completed"]);
    assert.deepEqual(movesFor("verifying", false), ["completed"]);
    assert.deepEqual(movesFor("verifying", true), ["implementing", "verifying", "completed"]);
    assert.deepEqual(movesFor("completed", false), []);
    assert.deepEqual(movesFor("completed", true), ["verifying", "completed"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C101-B (2)+(3): oneShotClose auto-archives unbound zero-authority prior-session orphans before cleanup-complete and records mini criticStatus in close-quality-snapshot.json", async () => {
  const { archiveUnboundZeroAuthorityOrphans } = await import("../lib/finish-feature-close-messages.mjs");
  const { startSessionDescriptor } = await import("../lib/worktree-lifecycle.mjs");
  const fx = makeRealMiniWaiverRepo("c101b-orphan-snap", { profile: "mini", mode: "chat", criticalFile: null });
  try {
    // Seed an unbound zero-authority prior-session orphan descriptor (unavailable owner, no cleanup manifest).
    const prior = startSessionDescriptor(fx.root, { sessionId: "claude-prior-orphan", ownerRuntime: null });
    assert.equal(existsSync(prior.path), true);

    const res = oneShotClose({
      rootDir: fx.root,
      by: "PO",
      architectureImpact: "no-architecture-impact",
      humanAcceptance: "yes",
      autoCommit: true,
    }, { runCommand: fx.runner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    assert.ok(res.stages.includes("archive-unbound-orphans"), `expected archive-unbound-orphans in ${JSON.stringify(res.stages)}`);
    assert.equal(existsSync(prior.path), false, "unbound zero-authority orphan must be archived before cleanup-complete");

    const snap = JSON.parse(readFileSync(join(fx.root, `specs/${fx.featureId}/evidence/close-quality-snapshot.json`), "utf8"));
    const criticRow = snap.rows.find((r) => r.id === "critic-report-file");
    assert.deepEqual(criticRow, { id: "critic-report-file", status: "not-applicable", evidence: "skipped-mini-low-risk", remedy: null });

    // Negative control: descriptor with an active cleanup manifest is NOT archived (fail-open preserves normal CLOSE-CLEANUP stop).
    const manifestOrphan = startSessionDescriptor(fx.root, { sessionId: "claude-manifest-orphan", ownerRuntime: null });
    const manifestDir = join(fx.root, ".git/agent-pipeline/session-cleanup/active");
    mkdirSync(manifestDir, { recursive: true });
    writeFileSync(join(manifestDir, "claude-manifest-orphan.json"), "{}\n");
    const archived = archiveUnboundZeroAuthorityOrphans({ root: fx.root, actor: "PO", commonDir: join(fx.root, ".git"), env: {} });
    assert.equal(archived.archived, 0);
    assert.equal(existsSync(manifestOrphan.path), true, "manifest-bearing descriptor must remain for fail-closed cleanup");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C101-B (3b): oneShotClose with --waive-mini-critic records waived-by-po-mini in close-quality-snapshot.json", () => {
  const fx = makeRealMiniWaiverRepo("c101b-waive-snap", { profile: "mini", mode: "chat", criticalFile: "src/auth/session.mjs" });
  try {
    const res = oneShotClose({
      rootDir: fx.root,
      by: "PO",
      architectureImpact: "no-architecture-impact",
      waiveMiniCritic: true,
      humanAcceptance: "yes",
      autoCommit: true,
    }, { runCommand: fx.runner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    const snap = JSON.parse(readFileSync(join(fx.root, `specs/${fx.featureId}/evidence/close-quality-snapshot.json`), "utf8"));
    assert.deepEqual(snap.rows.find((r) => r.id === "critic-report-file"), {
      id: "critic-report-file",
      status: "not-applicable",
      evidence: "waived-by-po-mini",
      remedy: null,
    });
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C101-B (5): closedHandoverLines and mergedAcceptanceFacts use confirmed publication-readback when remote-tracking ref or branch tracking config is absent", async () => {
  const { closedHandoverLines } = await import("../lib/close-acceptance-record.mjs");
  const { mergedAcceptanceFacts } = await import("./finish-feature-support.mjs");
  const { recordPublicationReadback } = await import("./publication-readback.mjs");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "c101b-prb-")));
  const root = join(base, "work"), bare = join(base, "remote.git");
  try {
    execFileSync("git", ["init", "-q", "--bare", bare]);
    execFileSync("git", ["init", "-q", "-b", "main", root]);
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
    const runGit = (args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    mkdirSync(join(root, "specs/feature-abc"), { recursive: true });
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "README.md"), "# App\n");
    writeFileSync(join(root, "project/push-threat-model.md"), "# Threat\n");
    writeFileSync(join(root, "specs/feature-abc/prd.md"), "# PRD\n");
    writeFileSync(join(root, "specs/feature-abc/spec.md"), "# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN a user acts, THE SYSTEM SHALL respond. | tests/a.test.mjs |\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    const candidateCommit = git("rev-parse", "HEAD");
    writeFileSync(join(root, "specs/feature-abc/lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-abc", rigor: 1 }, candidate: { commit: candidateCommit } })}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "close commit");
    const closeCommit = git("rev-parse", "HEAD");
    const headTree = git("rev-parse", "HEAD^{tree}");
    git("remote", "add", "publish", bare);
    // Push directly without setting branch.main.remote / branch.main.merge and without creating refs/remotes/publish/main.
    git("push", "-q", "publish", "HEAD:refs/heads/main");

    // Before publication-readback: no branch upstream and no remote-tracking ref -> null / default push line.
    assert.equal(mergedAcceptanceFacts({ root, candidate: { commit: closeCommit, tree: headTree }, planPath: "specs/feature-abc/prd.md", repositoryMode: "remote-tracked", runGit }), null);
    assert.match(closedHandoverLines(root, "feature-abc", null).at(-1), /not done by the close/u);

    // Record confirmed publication-readback -> both mergedAcceptanceFacts and closedHandoverLines resolve it.
    const recorded = recordPublicationReadback({ root, remote: "publish", destination: "refs/heads/main" });
    assert.equal(recorded.exitCode, 0);
    assert.equal(recorded.result.status, "confirmed");

    const facts = mergedAcceptanceFacts({ root, candidate: { commit: closeCommit, tree: headTree }, planPath: "specs/feature-abc/prd.md", repositoryMode: "remote-tracked", runGit });
    assert.equal(facts?.remote, "publish");
    assert.equal(facts?.destination, "refs/heads/main");
    // Negative control: local-only repositoryMode stays null.
    assert.equal(mergedAcceptanceFacts({ root, candidate: { commit: closeCommit, tree: headTree }, planPath: "specs/feature-abc/prd.md", repositoryMode: "local-only", runGit }), null);

    const pushLine = closedHandoverLines(root, "feature-abc", null).at(-1);
    assert.doesNotMatch(pushLine, /not done by the close/u);
    assert.match(pushLine, /publish.*refs\/heads\/main/u);
    assert.match(pushLine, new RegExp(closeCommit, "u"));
    assert.match(pushLine, /publication-readback/u);

    // Negative control: advancing local HEAD + recording local-ahead must NOT mark push confirmed in closedHandoverLines.
    writeFileSync(join(root, "README.md"), "# Ahead\n");
    git("add", "README.md");
    git("commit", "-q", "-m", "ahead");
    const ahead = recordPublicationReadback({ root, remote: "publish", destination: "refs/heads/main" });
    assert.equal(ahead.result.status, "local-ahead");
    assert.match(closedHandoverLines(root, "feature-abc", null).at(-1), /not done by the close/u);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("C101-F (AC-264): low-risk and waived mini one-shot closes commit audit-bundles/<feature>/<commit>/README.md without manifest.json and keep followUp no-bundle", () => {
  const miniLow = makeRealMiniWaiverRepo("c101f-low", { profile: "mini", mode: "chat", criticalFile: null });
  try {
    const candidateCommit = miniLow.git("rev-parse", "HEAD").trim();
    const res = oneShotClose({
      rootDir: miniLow.root,
      by: "PO",
      architectureImpact: "no-architecture-impact",
      humanAcceptance: "yes",
      autoCommit: true,
    }, { runCommand: miniLow.runner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    assert.equal(res.criticStatus, "skipped-mini-low-risk");
    assert.deepEqual(res.followUp, { status: "no-bundle" });

    const bundleDir = join(miniLow.root, `audit-bundles/${miniLow.featureId}/${candidateCommit}`);
    const readmeRel = `audit-bundles/${miniLow.featureId}/${candidateCommit}/README.md`;
    assert.equal(existsSync(join(bundleDir, "README.md")), true, "lightweight README.md must be written");
    assert.equal(existsSync(join(bundleDir, "manifest.json")), false, "manifest.json must NOT be written");
    assert.equal(existsSync(join(bundleDir, "run-audit-manifest.json")), false, "run-audit-manifest.json must NOT be written");

    const tracked = miniLow.git("ls-files", "--", readmeRel).trim();
    assert.equal(tracked, readmeRel, "README.md must be committed in the close commit");
    const dirty = miniLow.git("status", "--porcelain", "--", readmeRel).trim();
    assert.equal(dirty, "", "README.md must have no uncommitted diff");

    const md = readFileSync(join(bundleDir, "README.md"), "utf8");
    assert.ok(md.includes("skipped-mini-low-risk"), "README must mention skipped-mini-low-risk");
    assert.ok(md.includes("close-quality-snapshot.json"), "README must mention close-quality-snapshot.json");
  } finally { rmSync(miniLow.root, { recursive: true, force: true }); }

  const miniWaived = makeRealMiniWaiverRepo("c101f-waived", { profile: "mini", mode: "chat" });
  try {
    const candidateCommit = miniWaived.git("rev-parse", "HEAD").trim();
    const res = oneShotClose({
      rootDir: miniWaived.root,
      by: "PO",
      architectureImpact: "no-architecture-impact",
      waiveMiniCritic: true,
      humanAcceptance: "yes",
      autoCommit: true,
    }, { runCommand: miniWaived.runner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    assert.equal(res.criticStatus, "waived-by-po-mini");
    assert.deepEqual(res.followUp, { status: "no-bundle" });

    const bundleDir = join(miniWaived.root, `audit-bundles/${miniWaived.featureId}/${candidateCommit}`);
    assert.equal(existsSync(join(bundleDir, "README.md")), true);
    assert.equal(existsSync(join(bundleDir, "manifest.json")), false);
    const md = readFileSync(join(bundleDir, "README.md"), "utf8");
    assert.ok(md.includes("waived-by-po-mini"));
    assert.ok(md.includes("close-quality-snapshot.json"));
  } finally { rmSync(miniWaived.root, { recursive: true, force: true }); }
});

test("C102-W2 (4,5,6,7,8): criterion 600-char bound, pushTarget fallback, idempotent telemetry row, PO triage wording, auto-register before result-bootstrap, and readmeFreshnessAdvisory", async () => {
  const { mergedAcceptanceFacts, recordAcceptanceOpenItems } = await import("./finish-feature-support.mjs");
  const closeMsgs = await import("../lib/finish-feature-close-messages.mjs");
  const { SECURITY_TRIAGE_RECEIPTS_PATH, SECURITY_TRIAGE_RECEIPT_SCHEMA, dismissalCheckLines, recordPoAcceptance, securityFindingId } = await import("../lib/security-triage-receipt.mjs");
  const { writeAcceptanceRecord, acceptanceDecisionDigest } = await import("../lib/close-acceptance-record.mjs");

  // (4b) 350-char criterion text is preserved through mergedAcceptanceFacts (not truncated at 200)
  const critText = `WHEN a user submits a close, THE SYSTEM SHALL ${"verify persistence and audit trail for every step ".repeat(6)}end`.slice(0, 350);
  const blobMap = {
    "project/push-threat-model.md": "# Threat model\n",
    "specs/f/prd.md": "# PRD\n",
    "specs/f/spec.md": `# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | ${critText} | unit |\n`,
    "README.md": "# App\n\n## How to start\nnode app.js\n",
  };
  const mFacts = mergedAcceptanceFacts({
    root: "/repo",
    candidate: { commit: "a".repeat(40), tree: "b".repeat(40) },
    planPath: "specs/f/prd.md",
    repositoryMode: "remote-tracked",
    runGit: (args) => {
      const cmd = args.join(" ");
      if (cmd === "symbolic-ref -q HEAD") return { status: 0, stdout: "refs/heads/feat/x\n" };
      if (cmd === "config --get branch.feat/x.remote") return { status: 0, stdout: "upstream\n" };
      if (cmd === "config --get branch.feat/x.merge") return { status: 0, stdout: "refs/heads/feat/x\n" };
      if (cmd === "remote") return { status: 0, stdout: "upstream\n" };
      return { status: 1, stdout: "" };
    },
    readBlob: (path) => (blobMap[path] ? Buffer.from(blobMap[path], "utf8") : null),
  });
  assert.equal(mFacts.criteria.rows[0].text, critText);

  // (4a) pushTarget uses signed merged acceptance request when multiple remotes and no upstream
  const multiRemote = closedLocalFixture();
  try {
    multiRemote.git("remote", "add", "origin", "https://example.invalid/origin.git");
    multiRemote.git("remote", "add", "upstream", "https://example.invalid/upstream.git");
    writeFileSync(join(multiRemote.root, "specs/feature-abc/evidence/acceptance-signature-request.json"), JSON.stringify({
      schema: "pipeline.feature-acceptance-push-request.v1",
      subject: { remote: "upstream", destination: "refs/heads/feat/merged" },
    }));
    const done = oneShotClose(multiRemote.resumed, { runCommand: multiRemote.runner });
    assert.equal(done.status, "closed-local");
    assert.equal(done.pushTarget.remote, "upstream");
    assert.equal(done.pushTarget.destination, "refs/heads/feat/merged");
  } finally { rmSync(multiRemote.root, { recursive: true, force: true }); }

  // (5) Idempotent telemetry/costs.md row appended on local close & committed
  assert.equal(typeof closeMsgs.appendCloseTelemetryRow, "function");
  const tel = oneShotFixture({ handover: true, telemetry: true });
  try {
    const res = oneShotClose(tel.input, { runCommand: tel.runner });
    assert.equal(res.status, "commit-required");
    assert.ok(res.commit.paths.includes("telemetry/costs.md"), `expected telemetry/costs.md in ${res.commit.paths}`);
    const costsMd = readFileSync(join(tel.root, "telemetry/costs.md"), "utf8");
    assert.ok(costsMd.includes("| feature-abc |"), costsMd);
    const secondAppend = closeMsgs.appendCloseTelemetryRow({ root: tel.root, featureId: "feature-abc", profile: "feature" });
    assert.equal(secondAppend, false);
  } finally { rmSync(tel.root, { recursive: true, force: true }); }

  // (6) PO-accepted security backlog item clarifies Follow-up Triage
  const secRoot = mkdtempSync(join(tmpdir(), "c102-w2-sec-"));
  try {
    mkdirSync(join(secRoot, "backlog/items"), { recursive: true });
    mkdirSync(join(secRoot, "docs"), { recursive: true });
    mkdirSync(join(secRoot, "evidence"), { recursive: true });
    mkdirSync(join(secRoot, "project"), { recursive: true });
    mkdirSync(join(secRoot, "specs/feature-two/evidence"), { recursive: true });
    writeFileSync(join(secRoot, "docs/state.md"), "# State\n");
    writeAcceptanceRecord({ root: secRoot, featureId: "feature-two", record: { candidate: "a".repeat(40), answer: "yes", openChecks: ["any manual or real-device check of the product, which this close does not run"] } });
    const fObj = { tool: "semgrep", rule: "r-po", severity: "medium", path: "src/x.js", line: 10 };
    const fId = securityFindingId(fObj);
    writeFileSync(join(secRoot, "evidence/security-latest.json"), JSON.stringify({ findings: [fObj], execution: null }));
    writeFileSync(join(secRoot, SECURITY_TRIAGE_RECEIPTS_PATH), JSON.stringify({
      schema: SECURITY_TRIAGE_RECEIPT_SCHEMA,
      receipts: [{ findingId: fId, decision: "accepted-with-reason", reason: "verified safe", recordedAt: "2026-12-12T10:00:00.000Z" }],
    }));
    const accDigest = acceptanceDecisionDigest({ basis: "attribution", candidate: "a".repeat(40), answer: "yes" });
    recordPoAcceptance({ root: secRoot, featureId: "feature-two", acceptanceSha256: accDigest, basis: "attribution", coveredLines: dismissalCheckLines(secRoot) });
    recordAcceptanceOpenItems({ root: secRoot, featureId: "feature-two", handoverPath: "docs/state.md", created: "2026-12-13" });
    const itemText = readFileSync(join(secRoot, `backlog/items/2026-12-13-open-minor-security-${fId}.md`), "utf8");
    assert.match(itemText, /## Follow-up Triage/u);
    assert.match(itemText, /\*\*Prior PO acceptance:\*\* accepted-with-reason on 2026-12-13 \(follow-up triage before expiry\)/u);
  } finally { rmSync(secRoot, { recursive: true, force: true }); }

  // (7) Defensive auto-register before result-bootstrap when planApproved: true and lifecycle.json missing
  const miniAuto = oneShotFixture({ continuity: true, resultBound: false, bootstrap: "ok" });
  try {
    const curState = JSON.parse(readFileSync(join(miniAuto.root, STATE_PATH), "utf8"));
    writeFileSync(join(miniAuto.root, STATE_PATH), `${JSON.stringify({ ...curState, planApproved: true })}\n`);
    assert.equal(existsSync(join(miniAuto.root, "specs/feature-abc/lifecycle.json")), false);
    const res = oneShotClose(miniAuto.input, { runCommand: miniAuto.runner });
    assert.equal(res.status, "stopped");
    assert.ok(miniAuto.calls.includes("register-feature-package.mjs"), miniAuto.calls.join(", "));
    assert.ok(miniAuto.calls.indexOf("register-feature-package.mjs") < miniAuto.calls.indexOf("pipeline-state continuity-result-bootstrap-plan"), miniAuto.calls.join(", "));
  } finally { rmSync(miniAuto.root, { recursive: true, force: true }); }

  // (8) readmeFreshnessAdvisory emitted on product changes without README.md
  assert.equal(typeof closeMsgs.readmeFreshnessAdvisory, "function");
  const adv = oneShotFixture({ acceptance: false });
  try {
    commitFile(adv, "src/feature.mjs", "export const v = 1;\n", "feat: add product code");
    const stopped = oneShotClose(adv.input, { runCommand: adv.runner });
    assert.equal(stopped.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.match(String(stopped.readmeFreshnessAdvisory ?? ""), /README\.md/u);

    const accepted = oneShotClose({ ...adv.input, humanAcceptance: "yes, I accept" }, { runCommand: adv.runner });
    assert.equal(accepted.status, "commit-required");
    adv.git("add", "--", ...accepted.commit.paths);
    adv.git("commit", "-q", "-m", accepted.commit.message);
    const closed = oneShotClose({ ...adv.input, resumeLifecycleId: accepted.lifecycleId }, { runCommand: adv.runner });
    assert.equal(closed.status, "closed-local");
    assert.match(String(closed.readmeFreshnessAdvisory ?? ""), /README\.md/u);
  } finally { rmSync(adv.root, { recursive: true, force: true }); }
});

test("C102-W4 (1): autoCommitCloseOutputsDetailed chunks >40 paths, uses mkdtempSync and commit -F without paths, returns typed fallback reasons, and surfaces autoCommitFallbackReason", async () => {
  const support = await import("./finish-feature-support.mjs");
  const closeMsgs = await import("../lib/finish-feature-close-messages.mjs");
  assert.equal(typeof closeMsgs.autoCommitCloseOutputsDetailed, "function");
  assert.equal(typeof closeMsgs.autoCommitCloseOutputs, "function");
  assert.equal(typeof support.autoCommitCloseOutputsDetailed, "function");

  // 1. Chunked git add (>40 paths -> 3 batches: 40, 40, 5) and commit -q -F <msgPath> without repeating paths
  const batchRoot = realpathSync(mkdtempSync(join(tmpdir(), "c102-w4-batch-")));
  try {
    const bGit = (...args) => execFileSync("git", ["-C", batchRoot, ...args], { encoding: "utf8" });
    bGit("init", "-q"); bGit("config", "user.name", "Test"); bGit("config", "user.email", "test@example.invalid");
    writeFileSync(join(batchRoot, "seed.txt"), "seed\n");
    bGit("add", "--", "seed.txt"); bGit("commit", "-q", "-m", "seed");
    const paths = [];
    for (let i = 0; i < 85; i += 1) {
      const p = `out/file-${String(i).padStart(3, "0")}.txt`;
      mkdirSync(dirname(join(batchRoot, p)), { recursive: true });
      writeFileSync(join(batchRoot, p), `v${i}\n`);
      paths.push(p);
    }
    const gitCalls = [];
    const spyRunner = (cmd, args) => {
      if (cmd === "git") gitCalls.push(args);
      return spawnSync(cmd, args, { cwd: batchRoot, encoding: "utf8" });
    };
    const stages = [];
    const detailed = closeMsgs.autoCommitCloseOutputsDetailed({
      runner: spyRunner, root: batchRoot, paths, message: "chore(close): batched commit", stages, stageName: "close-auto-committed",
    });
    assert.deepEqual(detailed, { ok: true });
    assert.deepEqual(stages, ["close-auto-committed"]);
    const addCalls = gitCalls.filter((args) => args[0] === "add");
    assert.equal(addCalls.length, 3, `expected 3 chunked add calls, got ${addCalls.length}`);
    assert.equal(addCalls[0].slice(addCalls[0].indexOf("--") + 1).length, 40);
    assert.equal(addCalls[1].slice(addCalls[1].indexOf("--") + 1).length, 40);
    assert.equal(addCalls[2].slice(addCalls[2].indexOf("--") + 1).length, 5);
    const commitCalls = gitCalls.filter((args) => args[0] === "commit");
    assert.equal(commitCalls.length, 1);
    assert.equal(commitCalls[0].includes("--"), false, "git commit -F must not repeat all paths");
    assert.equal(bGit("status", "--porcelain").trim(), "");
  } finally { rmSync(batchRoot, { recursive: true, force: true }); }

  // 2. Typed fallback reasons: empty-paths, path-unclean, staged-changes-present, git-add-failed, git-commit-failed (bounded sanitized detail)
  const errRoot = realpathSync(mkdtempSync(join(tmpdir(), "c102-w4-err-")));
  try {
    const eGit = (...args) => execFileSync("git", ["-C", errRoot, ...args], { encoding: "utf8" });
    eGit("init", "-q"); eGit("config", "user.name", "Test"); eGit("config", "user.email", "test@example.invalid");
    writeFileSync(join(errRoot, "seed.txt"), "seed\n");
    eGit("add", "--", "seed.txt"); eGit("commit", "-q", "-m", "seed");
    const realRunner = (cmd, args) => spawnSync(cmd, args, { cwd: errRoot, encoding: "utf8" });

    assert.equal(closeMsgs.autoCommitCloseOutputsDetailed({ runner: realRunner, root: errRoot, paths: [], message: "m" }).reasonCode, "empty-paths");
    assert.equal(closeMsgs.autoCommitCloseOutputsDetailed({ runner: realRunner, root: errRoot, paths: ["../escape.txt"], message: "m" }).reasonCode, "path-unclean");
    assert.equal(closeMsgs.autoCommitCloseOutputsDetailed({ runner: realRunner, root: errRoot, paths: ["missing.txt"], message: "m" }).reasonCode, "path-unclean");

    writeFileSync(join(errRoot, "a.txt"), "a\n");
    writeFileSync(join(errRoot, "staged.txt"), "s\n");
    eGit("add", "--", "staged.txt");
    const stagedFail = closeMsgs.autoCommitCloseOutputsDetailed({ runner: realRunner, root: errRoot, paths: ["a.txt"], message: "m" });
    assert.equal(stagedFail.ok, false);
    assert.equal(stagedFail.reasonCode, "staged-changes-present");
    assert.match(stagedFail.detail, /staged\.txt/u);
    eGit("reset", "-q");

    const addFail = closeMsgs.autoCommitCloseOutputsDetailed({
      runner: (cmd, args) => (cmd === "git" && args[0] === "add" ? { status: 1, stdout: "", stderr: `fatal: ${errRoot}/a.txt failed\nline2` } : realRunner(cmd, args)),
      root: errRoot, paths: ["a.txt"], message: "m",
    });
    assert.equal(addFail.ok, false);
    assert.equal(addFail.reasonCode, "git-add-failed");
    assert.equal(addFail.detail.includes(errRoot), false, "detail must strip absolute root path");
    assert.equal(addFail.detail.includes("\n"), false, "detail must strip newlines");
    assert.ok(addFail.detail.length <= 240);

    const longStderr = `${errRoot}/hook-failed\n${"x".repeat(300)}`;
    let sawReset = false;
    const commitFail = closeMsgs.autoCommitCloseOutputsDetailed({
      runner: (cmd, args) => {
        if (cmd === "git" && args[0] === "commit") return { status: 1, stdout: "", stderr: longStderr };
        if (cmd === "git" && args[0] === "reset") sawReset = true;
        return realRunner(cmd, args);
      },
      root: errRoot, paths: ["a.txt"], message: "m",
    });
    assert.equal(commitFail.ok, false);
    assert.equal(commitFail.reasonCode, "git-commit-failed");
    assert.equal(sawReset, true, "failed git commit must roll back staged index via git reset");
    assert.equal(commitFail.detail.includes(errRoot), false);
    assert.equal(commitFail.detail.includes("\n"), false);
    assert.ok(commitFail.detail.length <= 240);
  } finally { rmSync(errRoot, { recursive: true, force: true }); }

  // 3. oneShotClose includes autoCommitFallbackReason when autoCommit=true and omits it when autoCommit=false
  const conflict = oneShotFixture({ handover: true });
  try {
    writeFileSync(join(conflict.root, "unrelated.txt"), "staged before close\n");
    conflict.git("add", "--", "unrelated.txt");
    const autoRes = oneShotClose({ ...conflict.input, autoCommit: true }, { runCommand: conflict.runner });
    assert.equal(autoRes.status, "commit-required");
    assert.equal(autoRes.autoCommitFallbackReason?.code, "staged-changes-present");
    assert.match(autoRes.autoCommitFallbackReason?.detail ?? "", /unrelated\.txt/u);
  } finally { rmSync(conflict.root, { recursive: true, force: true }); }

  const manual = oneShotFixture({ handover: true });
  try {
    const manualRes = oneShotClose({ ...manual.input, autoCommit: false }, { runCommand: manual.runner });
    assert.equal(manualRes.status, "commit-required");
    assert.equal(Object.hasOwn(manualRes, "autoCommitFallbackReason"), false);
  } finally { rmSync(manual.root, { recursive: true, force: true }); }
});

test("C102-W4 (2): --push-destination and --push-remote validate strictly, thread through parseOneShot, FINISH_HELP, mergedAcceptanceFacts, rerunBase, and closed-local pushTarget", async () => {
  const { FINISH_HELP, mergedAcceptanceFacts, parseOneShot } = await import("./finish-feature-support.mjs");
  const closeMsgs = await import("../lib/finish-feature-close-messages.mjs");
  assert.equal(typeof closeMsgs.normalizePushDestination, "function");
  assert.equal(typeof closeMsgs.validatePushRemote, "function");
  assert.match(FINISH_HELP, /--push-destination/u);
  assert.match(FINISH_HELP, /--push-remote/u);

  const parsedBare = parseOneShot(["--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--push-destination", "main", "--push-remote", "upstream"]);
  assert.equal(parsedBare.pushDestination, "refs/heads/main");
  assert.equal(parsedBare.pushRemote, "upstream");

  const parsedFull = parseOneShot(["--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--push-destination", "refs/heads/feat/v2"]);
  assert.equal(parsedFull.pushDestination, "refs/heads/feat/v2");
  assert.equal(parsedFull.pushRemote, null);

  for (const badDest of ["a..b", "a//b", "feat/", "branch.lock", "feat/a.lock/b", "-branch", ".hidden", "feat/.hidden", "refs/tags/v1", "a\nb", ""]) {
    assert.throws(() => parseOneShot(["--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--push-destination", badDest]), (err) => err.code === "FINISH-USAGE", `expected FINISH-USAGE for dest ${JSON.stringify(badDest)}`);
  }
  for (const badRemote of ["-origin", ".origin", "a/b", "a..b", "origin\nx", ""]) {
    assert.throws(() => parseOneShot(["--one-shot", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--push-remote", badRemote]), (err) => err.code === "FINISH-USAGE", `expected FINISH-USAGE for remote ${JSON.stringify(badRemote)}`);
  }

  // mergedAcceptanceFacts with explicit pushDestination / pushRemote and without upstream branch config
  const blobMap = {
    "project/push-threat-model.md": "# Threat model\n",
    "specs/f/prd.md": "# PRD\n",
    "specs/f/spec.md": "# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN a user acts, THE SYSTEM SHALL pass. | unit |\n",
    "README.md": "# App\n",
  };
  const noUpstreamGit = (args) => {
    const cmd = args.join(" ");
    if (cmd === "symbolic-ref -q HEAD") return { status: 0, stdout: "refs/heads/feat/x\n" };
    if (cmd === "remote") return { status: 0, stdout: "origin\nupstream\n" };
    return { status: 1, stdout: "" };
  };
  const baseFactsOpts = { root: "/repo", candidate: { commit: "a".repeat(40), tree: "b".repeat(40) }, planPath: "specs/f/prd.md", repositoryMode: "remote-tracked", runGit: noUpstreamGit, readBlob: (p) => (blobMap[p] ? Buffer.from(blobMap[p], "utf8") : null) };
  assert.equal(mergedAcceptanceFacts(baseFactsOpts), null, "without overrides or upstream, mergedAcceptanceFacts stays null");
  const overriddenFacts = mergedAcceptanceFacts({ ...baseFactsOpts, pushDestination: "refs/heads/main", pushRemote: "upstream" });
  assert.equal(overriddenFacts?.remote, "upstream");
  assert.equal(overriddenFacts?.destination, "refs/heads/main");
  assert.equal(mergedAcceptanceFacts({ ...baseFactsOpts, pushDestination: "refs/heads/main", pushRemote: "missing-remote" }), null, "non-existent remote must still be rejected");

  // Signature-mode oneShotClose binds merged acceptance request and preserves flags in rerunBase
  const sig = signatureFixture();
  try {
    mkdirSync(join(sig.root, "specs/feature-abc"), { recursive: true });
    writeFileSync(join(sig.root, "specs/feature-abc/prd.md"), "# PRD\n");
    writeFileSync(join(sig.root, "specs/feature-abc/spec.md"), "# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN a user closes, THE SYSTEM SHALL bind push target. | unit |\n");
    writeFileSync(join(sig.root, "project/push-threat-model.md"), "# Threat\n");
    writeFileSync(join(sig.root, "README.md"), "# App\n");
    writeFileSync(join(sig.root, "pipeline.user.yaml"), "repositoryMode: remote-tracked\ngates:\n  human_approval: signature\n");
    const st = JSON.parse(readFileSync(join(sig.root, STATE_PATH), "utf8"));
    writeFileSync(join(sig.root, STATE_PATH), `${JSON.stringify({ ...st, activeFeature: { id: "feature-abc", planPath: "specs/feature-abc/prd.md" } })}\n`);
    sig.git("add", "-A"); sig.git("commit", "-q", "-m", "add remote-tracked spec and threat model");
    sig.git("remote", "add", "origin", "https://example.invalid/origin.git");
    sig.git("remote", "add", "upstream", "https://example.invalid/upstream.git");

    const stopped = oneShotClose({ ...sig.input, pushDestination: "main", pushRemote: "upstream" }, { runCommand: sig.runner });
    assert.equal(stopped.stop?.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
    const req = JSON.parse(readFileSync(join(sig.root, stopped.acceptanceRequest), "utf8"));
    assert.equal(req.schema, "pipeline.feature-acceptance-push-request.v1");
    assert.equal(req.subject.remote, "upstream");
    assert.equal(req.subject.destination, "refs/heads/main");
    assert.match(stopped.stop.repair, /--push-remote upstream/u);
    assert.match(stopped.stop.repair, /--push-destination refs\/heads\/main/u);
  } finally { rmSync(sig.root, { recursive: true, force: true }); }

  // closed-local fallbackTarget uses --push-destination and --push-remote when multiple remotes exist without upstream
  const multi = closedLocalFixture();
  try {
    multi.git("remote", "add", "origin", "https://example.invalid/origin.git");
    multi.git("remote", "add", "upstream", "https://example.invalid/upstream.git");
    const done = oneShotClose({ ...multi.resumed, pushDestination: "feat/target", pushRemote: "upstream" }, { runCommand: multi.runner });
    assert.equal(done.status, "closed-local");
    assert.equal(done.pushTarget?.remote, "upstream");
    assert.equal(done.pushTarget?.destination, "refs/heads/feat/target");
    assert.match(done.pushTarget?.command ?? "", /--remote upstream --destination refs\/heads\/feat\/target/u);
  } finally { rmSync(multi.root, { recursive: true, force: true }); }
});

test("C102-W4 (3): stageZeroCommitsWithoutTest batches into one git log --name-only call with zero git show calls, and oneShotCloseStages memoizes common()", async () => {
  const { stageZeroCommitsWithoutTest } = await import("../lib/finish-feature-close-messages.mjs");
  const r = c67Repo();
  try {
    r.commit({ "specs/shop-demo/spec.md": "# spec\n" }, "docs: spec");
    r.commit({ "src/a.mjs": "export const a = 1;\n" }, "fix: a without test", "stage-0 (elephant)");
    r.commit({ "src/b.mjs": "export const b = 1;\n", "src/b.test.mjs": "// t\n" }, "fix: b with test", "stage-0 (elephant)");
    r.commit({ "docs/notes.md": "notes\n" }, "docs: doc only", "stage-0 (elephant)");
    r.commit({ "specs/shop-demo/evidence/e.json": "{}\n" }, "chore(close): evidence", "stage-0 (elephant)");

    const gitCalls = [];
    const spyRunner = (exe, args) => {
      if (exe === "git") gitCalls.push(args);
      return r.runner(exe, args);
    };
    const listed = stageZeroCommitsWithoutTest({ root: r.root, featureId: "shop-demo", runner: spyRunner });
    assert.equal(listed?.status, "listed");
    assert.deepEqual(listed.commits.map((c) => c.subject), ["fix: a without test"]);
    assert.equal(gitCalls.filter((args) => args.includes("show")).length, 0, "must spawn zero git show calls");
    assert.equal(gitCalls.filter((args) => args.includes("log") && args.includes("--name-only")).length, 1, "must use one batched git log --name-only call");
  } finally { rmSync(r.root, { recursive: true, force: true }); }

  const f = oneShotFixture({ handover: true });
  try {
    let commonDirCalls = 0;
    const spyRunner = (exe, argv) => {
      if (exe === "git" && argv.includes("--git-common-dir")) commonDirCalls += 1;
      return f.runner(exe, argv);
    };
    const res = oneShotClose({ ...f.input, autoCommit: true }, { runCommand: spyRunner });
    assert.equal(res.status, "closed-local");
    assert.ok(commonDirCalls <= 1, `expected at most 1 git rev-parse --git-common-dir call, saw ${commonDirCalls}`);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C102-W5: proofWaitOrder and finish-feature acceptance/SBOM signing stops honor gates.signature_wait auto vs off without proof-wait.mjs --proof", async () => {
  const { PROOF_WAIT_ORDER, proofWaitOrder } = await import("./finish-feature-support.mjs");
  const prevEnv = process.env.PIPELINE_SIGNATURE_WAIT;
  const r = c67Repo();
  try {
    delete process.env.PIPELINE_SIGNATURE_WAIT;
    assert.ok(PROOF_WAIT_ORDER.includes("with its signing command block(s)"), PROOF_WAIT_ORDER);
    assert.doesNotMatch(PROOF_WAIT_ORDER, /proof-wait\.mjs --proof/u);
    assert.equal(proofWaitOrder(r.root), PROOF_WAIT_ORDER);
    assert.match(PROOF_WAIT_ORDER, /Claude Code\/Antigravity[\s\S]*awaitSignature\.waitAction[\s\S]*Codex[\s\S]*awaitSignature\.waitAction/u);

    writeFileSync(join(r.root, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
    const offYaml = proofWaitOrder(r.root);
    assert.ok(offYaml.includes("with its signing command block(s)"), offYaml);
    assert.match(offYaml, /end your turn and wait for the PO's chat reply[\s\S]*never launch any background wait command/u);
    assert.doesNotMatch(offYaml, /proof-wait\.mjs --proof/u);

    process.env.PIPELINE_SIGNATURE_WAIT = "auto";
    assert.equal(proofWaitOrder(r.root), PROOF_WAIT_ORDER);

    rmSync(join(r.root, "pipeline.user.yaml"), { force: true });
    process.env.PIPELINE_SIGNATURE_WAIT = "off";
    assert.match(proofWaitOrder(r.root), /end your turn and wait for the PO's chat reply/u);
  } finally {
    if (prevEnv === undefined) delete process.env.PIPELINE_SIGNATURE_WAIT;
    else process.env.PIPELINE_SIGNATURE_WAIT = prevEnv;
    rmSync(r.root, { recursive: true, force: true });
  }

  // SBOM blocked signing stop uses proofWaitOrder(root) consistently in auto vs off
  const sbomAuto = signatureFixture();
  try {
    delete process.env.PIPELINE_SIGNATURE_WAIT;
    writeFileSync(join(sbomAuto.root, "package-lock.json"), "{ invalid json\n");
    sbomAuto.git("add", "--", "package-lock.json"); sbomAuto.git("commit", "-q", "-m", "chore: bad lockfile");
    const stoppedAuto = oneShotClose(sbomAuto.input, { runCommand: sbomAuto.runner });
    assert.equal(stoppedAuto.stage, "sbom");
    assert.equal(stoppedAuto.awaitSignature.signatureWaitMode, "auto");
    assert.match(stoppedAuto.stop.repair, /Signature Waiter v2[\s\S]*awaitSignature\.waitAction/u);
    assert.doesNotMatch(stoppedAuto.stop.repair, /wait for the PO's chat reply/u);

    process.env.PIPELINE_SIGNATURE_WAIT = "off";
    const stoppedEnvOff = oneShotClose(sbomAuto.input, { runCommand: sbomAuto.runner });
    assert.equal(stoppedEnvOff.stage, "sbom");
    assert.equal(stoppedEnvOff.awaitSignature.signatureWaitMode, "off");
    assert.match(stoppedEnvOff.stop.repair, /end your turn and wait for the PO's chat reply[\s\S]*never launch any background wait command/u);
  } finally {
    if (prevEnv === undefined) delete process.env.PIPELINE_SIGNATURE_WAIT;
    else process.env.PIPELINE_SIGNATURE_WAIT = prevEnv;
    rmSync(sbomAuto.root, { recursive: true, force: true });
  }
});

test("C104-S1: enrichPrFlowPushTarget emits pr-flow prMergeCommand with dynamic base, skips default base/non-pr-flow, and readmeFreshnessAdvisory excludes e2e/", async () => {
  const closeMsgs = await import("../lib/finish-feature-close-messages.mjs");
  assert.equal(typeof closeMsgs.enrichPrFlowPushTarget, "function");

  const nonPrFlow = realpathSync(mkdtempSync(join(tmpdir(), "c104-nonpr-")));
  const prFlow = realpathSync(mkdtempSync(join(tmpdir(), "c104-prflow-")));
  try {
    mkdirSync(join(nonPrFlow, "project"), { recursive: true });
    writeFileSync(join(nonPrFlow, "project", "pipeline.json"), JSON.stringify({ project: "x" }));
    const featTarget = { status: "configured", remote: "origin", destination: "refs/heads/feat/x", command: "node push-init.mjs --root /r --by PO --remote origin --destination refs/heads/feat/x", probes: "none" };
    assert.deepEqual(closeMsgs.enrichPrFlowPushTarget(nonPrFlow, featTarget, () => null), featTarget);

    mkdirSync(join(prFlow, "project"), { recursive: true });
    writeFileSync(join(prFlow, "project", "pipeline.json"), JSON.stringify({ project: "x", branchModel: "pr-flow" }));

    const enrichedMain = closeMsgs.enrichPrFlowPushTarget(prFlow, featTarget, () => null);
    assert.equal(enrichedMain.branchModel, "pr-flow");
    assert.equal(enrichedMain.prMergeCommand, `${featTarget.command} --pr-merge --pr-base refs/heads/main --merge-method merge --delete-remote-branch true`);

    const onMain = { ...featTarget, destination: "refs/heads/main" };
    assert.deepEqual(closeMsgs.enrichPrFlowPushTarget(prFlow, onMain, () => null), onMain);

    const enrichedMaster = closeMsgs.enrichPrFlowPushTarget(prFlow, featTarget, () => "refs/remotes/origin/master");
    assert.equal(enrichedMaster.branchModel, "pr-flow");
    assert.equal(enrichedMaster.prMergeCommand, `${featTarget.command} --pr-merge --pr-base refs/heads/master --merge-method merge --delete-remote-branch true`);

    const onMaster = { ...featTarget, destination: "refs/heads/master" };
    assert.deepEqual(closeMsgs.enrichPrFlowPushTarget(prFlow, onMaster, () => "refs/remotes/origin/master"), onMaster);
  } finally {
    rmSync(nonPrFlow, { recursive: true, force: true });
    rmSync(prFlow, { recursive: true, force: true });
  }

  // readmeFreshnessAdvisory excludes e2e/ files while still flagging product changes
  const e2eRepo = c67Repo();
  try {
    e2eRepo.commit({ "specs/shop-demo/spec.md": "# spec\n" }, "docs: spec");
    e2eRepo.commit({ "e2e/smoke.js": "export const ok = true;\n" }, "test: add e2e smoke");
    assert.equal(closeMsgs.readmeFreshnessAdvisory({ root: e2eRepo.root, featureId: "shop-demo", runner: e2eRepo.runner }), null);
    e2eRepo.commit({ "src/app.js": "export const v = 1;\n" }, "feat: add app");
    assert.match(String(closeMsgs.readmeFreshnessAdvisory({ root: e2eRepo.root, featureId: "shop-demo", runner: e2eRepo.runner }) ?? ""), /README\.md/u);
  } finally {
    rmSync(e2eRepo.root, { recursive: true, force: true });
  }

  // End-to-end closed-local pushTarget enrichment under pr-flow
  const f = closedLocalFixture();
  try {
    mkdirSync(join(f.root, "project"), { recursive: true });
    writeFileSync(join(f.root, "project", "pipeline.json"), JSON.stringify({ project: "x", branchModel: "pr-flow" }));
    f.git("add", "project/pipeline.json");
    f.git("commit", "-q", "-m", "chore: set branchModel pr-flow");
    f.git("remote", "add", "origin", "https://example.invalid/repo.git");

    const done = oneShotClose(f.resumed, { runCommand: f.runner });
    assert.equal(done.status, "closed-local");
    assert.equal(done.pushTarget?.branchModel, "pr-flow");
    assert.equal(done.pushTarget?.prMergeCommand, `${done.pushTarget.command} --pr-merge --pr-base refs/heads/main --merge-method merge --delete-remote-branch true`);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("C105-S1 (1,2): addenda auto-commit carries GIT-03 trailers, pushEvidenceAuto unavailable updates next hint, compactOneShotResult hoists testList/signaturePurpose, and binderEvidenceOf isolates by featureId", async () => {
  const { binderEvidenceOf, compactOneShotResult } = await import("./finish-feature-support.mjs");

  // 1a: autoCommit of derived Critic addenda includes GIT-03 trailers
  const fAdd = oneShotFixture({ addendaWritten: true, handover: true });
  try {
    const addendaRunner = (exe, argv) => {
      const out = fAdd.runner(exe, argv);
      if (argv[0]?.endsWith("close-coordinator.mjs") && argv[1] === "critic-addenda") {
        try {
          const parsed = JSON.parse(out.stdout);
          if (parsed?.status === "written") {
            mkdirSync(join(fAdd.root, "specs/feature-abc/evidence"), { recursive: true });
            writeFileSync(join(fAdd.root, "specs/feature-abc/evidence/critic-addendum-r1.json"), "{}\n");
            fAdd.addendaCommitted();
          }
        } catch { /* ignore */ }
      }
      return out;
    };
    const res = oneShotClose({ ...fAdd.input, autoCommit: true }, { runCommand: addendaRunner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    assert.ok(res.stages.includes("critic-addenda-auto-committed"), JSON.stringify(res.stages));
    const logOut = fAdd.git("log", "--format=%B===END===");
    const addendaCommit = logOut.split("===END===").find((msg) => msg.includes("bind the Critic course"));
    assert.ok(addendaCommit, "expected addenda commit in git log");
    assert.match(addendaCommit, /^AI-Assisted: true$/mu);
    assert.match(addendaCommit, /^Dispatch: stage-0 \(elephant\)$/mu);
  } finally {
    rmSync(fAdd.root, { recursive: true, force: true });
  }

  // 1b: pushEvidenceAuto unavailable does not emit misleading committed/run-pushEvidence next hint
  const fUnavail = oneShotFixture({ handover: true });
  try {
    const wrappedRunner = (exe, argv) => {
      if (argv[0]?.endsWith("verify-evidence-producer.mjs") && argv.includes("--mode") && argv[argv.indexOf("--mode") + 1] === "release") {
        return { status: 2, stdout: "", stderr: "release verify failed in fixture" };
      }
      return fUnavail.runner(exe, argv);
    };
    const res = oneShotClose({ ...fUnavail.input, autoCommit: true }, { runCommand: wrappedRunner });
    assert.equal(res.status, "closed-local", JSON.stringify(res));
    assert.equal(res.pushEvidenceAuto?.status, "unavailable");
    assert.ok(typeof res.next === "string" && !res.next.startsWith("The evidence follow-up is committed."), `unexpected next: ${res.next}`);
    assert.match(res.next, /release verify failed in fixture/u);
    assert.match(res.next, /pushEvidence\.command/u);
    assert.match(res.next, /push-init/u);
  } finally {
    rmSync(fUnavail.root, { recursive: true, force: true });
  }

  // 2a: compactOneShotResult hoists testList and signaturePurpose immediately after stop/poNow
  const withPoNow = compactOneShotResult({
    schema: "pipeline.one-shot-close.v1",
    status: "stopped",
    stage: "acceptance",
    stop: { code: "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", reason: "needs sign", repair: "rep" },
    stages: Array.from({ length: 20 }, (_, i) => `stage-${i}`),
    awaitSignature: { proofPath: "scratch/p.json", poNow: "Sign now", signAndWaitPair: "pair" },
    signaturePurpose: { kind: "feature-acceptance-push", text: "Approves acceptance and push." },
    testList: ["1. Run app", "2. Check flow"],
    message: "m".repeat(500),
  });
  const keys1 = Object.keys(withPoNow);
  assert.ok(keys1.indexOf("poNow") > keys1.indexOf("stop") && keys1.indexOf("poNow") < keys1.indexOf("stages"));
  assert.ok(keys1.indexOf("testList") > keys1.indexOf("poNow") && keys1.indexOf("testList") < keys1.indexOf("stages"));
  assert.ok(keys1.indexOf("signaturePurpose") > keys1.indexOf("testList") && keys1.indexOf("signaturePurpose") < keys1.indexOf("stages"));

  const withoutPoNow = compactOneShotResult({
    schema: "pipeline.one-shot-close.v1",
    status: "stopped",
    stage: "result-bootstrap",
    stop: { code: "ONESHOT-RESULT-BOOTSTRAP-NEEDS-PO", reason: "needs sign", repair: "rep" },
    stages: ["result-bootstrap"],
    signaturePurpose: { kind: "feature-package-reconcile", text: "Approves reconcile." },
    message: "long message",
  });
  const keys2 = Object.keys(withoutPoNow);
  assert.ok(keys2.indexOf("signaturePurpose") > keys2.indexOf("stop") && keys2.indexOf("signaturePurpose") < keys2.indexOf("stages"));

  // 1c + 2b: binderEvidenceOf scopes addenda to featureId while staying backward-compatible without opts
  const isoRoot = realpathSync(mkdtempSync(join(tmpdir(), "c105-binder-iso-")));
  try {
    const iGit = (...args) => execFileSync("git", ["-C", isoRoot, ...args], { encoding: "utf8" }).trim();
    const iRunner = (cmd, args) => spawnSync(cmd, args, { cwd: isoRoot, encoding: "utf8" });
    iGit("init", "-q", "-b", "main");
    iGit("config", "user.name", "Test");
    iGit("config", "user.email", "test@example.invalid");
    mkdirSync(join(isoRoot, ".claude"), { recursive: true });
    mkdirSync(join(isoRoot, "specs/feat-a/evidence/critic", "1".repeat(32)), { recursive: true });
    writeFileSync(join(isoRoot, "specs/feat-a/spec.md"), "# feat-a\n");
    iGit("add", "-A");
    iGit("commit", "-q", "-m", "feat-a work");
    const c1 = iGit("rev-parse", "HEAD");
    writeFileSync(join(isoRoot, ".claude/pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", closedFeatures: [{ id: "feat-a", forCommit: c1 }], activeFeature: { id: "feat-b" } }));
    mkdirSync(join(isoRoot, "specs/feat-b/evidence/critic", "2".repeat(32)), { recursive: true });
    writeFileSync(join(isoRoot, "specs/feat-b/spec.md"), "# feat-b\n");
    iGit("add", "-A");
    iGit("commit", "-q", "-m", "feat-b work");
    const c2 = iGit("rev-parse", "HEAD");
    mkdirSync(join(isoRoot, "evidence"), { recursive: true });
    writeFileSync(join(isoRoot, "evidence/dispatch-critic-addendum-OLD.json"), JSON.stringify({ criticPacketId: "1".repeat(32), candidateCommit: c1 }));
    writeFileSync(join(isoRoot, "evidence/dispatch-critic-addendum-BY-FEAT.json"), JSON.stringify({ featureId: "feat-b", candidateCommit: c1 }));
    writeFileSync(join(isoRoot, "evidence/dispatch-critic-addendum-BY-PKT.json"), JSON.stringify({ criticPacketId: "2".repeat(32) }));
    writeFileSync(join(isoRoot, "evidence/dispatch-critic-addendum-BY-CMT.json"), JSON.stringify({ candidateCommit: c2 }));
    assert.equal(binderEvidenceOf(isoRoot).criticAddendumPaths.length, 4, "no opts keeps backward compatibility");
    assert.deepEqual(binderEvidenceOf(isoRoot, { featureId: "feat-b", runner: iRunner }).criticAddendumPaths, [
      "evidence/dispatch-critic-addendum-BY-CMT.json",
      "evidence/dispatch-critic-addendum-BY-FEAT.json",
      "evidence/dispatch-critic-addendum-BY-PKT.json",
    ]);
    writeFileSync(join(isoRoot, ".claude/pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", closedFeatures: [{ id: "feat-a", forCommit: c1 }, { id: "feat-b", forCommit: c2 }], activeFeature: { id: "feat-c" } }));
    mkdirSync(join(isoRoot, "specs/feat-c"), { recursive: true });
    writeFileSync(join(isoRoot, "specs/feat-c/spec.md"), "# feat-c mini\n");
    iGit("add", "specs/feat-c/spec.md");
    iGit("commit", "-q", "-m", "feat-c mini work");
    assert.equal(binderEvidenceOf(isoRoot, { featureId: "feat-c", runner: iRunner }).criticAddendumPaths, undefined, "feature with zero addenda must not inherit prior feature addenda");
  } finally {
    rmSync(isoRoot, { recursive: true, force: true });
  }
});

test("C106-S2 (CX-16): German acceptance localization, STANDING_OPEN_CHECK_DE filtering, observePushTargetOccupiedAdvisory, and compactOneShotResult advisory preservation", async () => {
  const { STANDING_OPEN_CHECK_DE, writeAcceptanceRecord } = await import("../lib/close-acceptance-record.mjs");
  const closeMsgs = await import("../lib/finish-feature-close-messages.mjs");
  const { compactOneShotResult, oneShotStdout, recordAcceptanceOpenItems } = await import("./finish-feature-support.mjs");
  assert.equal(typeof closeMsgs.observePushTargetOccupiedAdvisory, "function");

  // 1. STANDING_OPEN_CHECK_DE filtered out in recordAcceptanceOpenItems
  const backlogRoot = mkdtempSync(join(tmpdir(), "c106-de-backlog-"));
  try {
    mkdirSync(join(backlogRoot, "backlog/items"), { recursive: true });
    mkdirSync(join(backlogRoot, "docs"), { recursive: true });
    mkdirSync(join(backlogRoot, "specs/feature-de"), { recursive: true });
    writeFileSync(join(backlogRoot, "docs/state.md"), "# State\n");
    writeAcceptanceRecord({ root: backlogRoot, featureId: "feature-de", record: { candidate: "a".repeat(40), answer: "ja", openChecks: [STANDING_OPEN_CHECK_DE] } });
    recordAcceptanceOpenItems({ root: backlogRoot, featureId: "feature-de", handoverPath: "docs/state.md", created: "2026-12-14" });
    assert.deepEqual(readdirSync(join(backlogRoot, "backlog/items")), [], "STANDING_OPEN_CHECK_DE must not create an open-minor-ochk item");
  } finally { rmSync(backlogRoot, { recursive: true, force: true }); }

  // 2. observePushTargetOccupiedAdvisory unit checks
  const occRepo = realpathSync(mkdtempSync(join(tmpdir(), "c106-occ-")));
  try {
    const oGit = (...args) => execFileSync("git", ["-C", occRepo, ...args], { encoding: "utf8" }).trim();
    const oRun = (args) => spawnSync("git", ["-C", occRepo, ...args], { encoding: "utf8" });
    oGit("init", "-q", "-b", "main");
    oGit("config", "user.name", "Test");
    oGit("config", "user.email", "test@example.invalid");
    writeFileSync(join(occRepo, "a.txt"), "1\n");
    oGit("add", "a.txt");
    oGit("commit", "-qm", "c1");
    const c1 = oGit("rev-parse", "HEAD");
    writeFileSync(join(occRepo, "a.txt"), "2\n");
    oGit("add", "a.txt");
    oGit("commit", "-qm", "c2");
    const c2 = oGit("rev-parse", "HEAD");
    oGit("checkout", "-q", "--orphan", "other");
    writeFileSync(join(occRepo, "b.txt"), "other\n");
    oGit("add", "b.txt");
    oGit("commit", "-qm", "other");
    const other = oGit("rev-parse", "HEAD");

    assert.equal(closeMsgs.observePushTargetOccupiedAdvisory({ root: occRepo, remote: "origin", destination: "refs/heads/main", candidateHead: c2, destinationSource: "upstream", remoteCommitFn: null, runGit: oRun }), null);
    assert.equal(closeMsgs.observePushTargetOccupiedAdvisory({ root: occRepo, remote: "origin", destination: "refs/heads/main", candidateHead: c2, destinationSource: "upstream", remoteCommitFn: () => null, runGit: oRun }), null);
    assert.equal(closeMsgs.observePushTargetOccupiedAdvisory({ root: occRepo, remote: "origin", destination: "refs/heads/main", candidateHead: c2, destinationSource: "upstream", remoteCommitFn: () => c2, runGit: oRun }), null);
    assert.equal(closeMsgs.observePushTargetOccupiedAdvisory({ root: occRepo, remote: "origin", destination: "refs/heads/main", candidateHead: c2, destinationSource: "upstream", remoteCommitFn: () => c1, runGit: oRun }), null, "fast-forward upstream ancestor should not warn");

    const fallbackAdv = closeMsgs.observePushTargetOccupiedAdvisory({ root: occRepo, remote: "origin", destination: "refs/heads/main", candidateHead: c2, destinationSource: "fallback", remoteCommitFn: () => c1, runGit: oRun });
    assert.ok(fallbackAdv !== null, "fallback destination occupied by earlier commit must warn");
    assert.match(fallbackAdv.notice, /^Info \(fast-forward on fallback destination\):/u);
    assert.match(fallbackAdv.notice, /--push-destination refs\/heads\/<new-branch>/u);

    const divergedAdv = closeMsgs.observePushTargetOccupiedAdvisory({ root: occRepo, remote: "origin", destination: "refs/heads/main", candidateHead: c2, destinationSource: "upstream", remoteCommitFn: () => other, runGit: oRun });
    assert.ok(divergedAdv !== null, "diverged remote commit must warn");
    assert.match(divergedAdv.notice, /^Warning:/u);
    assert.match(divergedAdv.notice, /--push-destination refs\/heads\/<new-branch>/u);
  } finally { rmSync(occRepo, { recursive: true, force: true }); }

  // 3. German merged signature stop + pushTargetOccupiedAdvisory wiring
  const sigDe = signatureFixture({ continuity: true, language: "de" });
  try {
    mkdirSync(join(sigDe.root, "specs/feature-abc"), { recursive: true });
    writeFileSync(join(sigDe.root, "specs/feature-abc/prd.md"), "# PRD\n");
    writeFileSync(join(sigDe.root, "specs/feature-abc/spec.md"), "# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN a user closes, THE SYSTEM SHALL verify. | unit |\n");
    writeFileSync(join(sigDe.root, "project/push-threat-model.md"), "# Threat\n");
    writeFileSync(join(sigDe.root, "README.md"), "# App\n");
    writeFileSync(join(sigDe.root, "pipeline.user.yaml"), "repositoryMode: remote-tracked\ngates:\n  human_approval: signature\n");
    const st = JSON.parse(readFileSync(join(sigDe.root, STATE_PATH), "utf8"));
    writeFileSync(join(sigDe.root, STATE_PATH), `${JSON.stringify({
      ...st,
      activeFeature: { ...st.activeFeature, planPath: "specs/feature-abc/prd.md" },
    })}\n`);
    sigDe.git("add", "-A");
    sigDe.git("commit", "-q", "-m", "setup de merged");
    const baseHead = sigDe.git("rev-parse", "HEAD").trim();
    sigDe.git("remote", "add", "origin", "https://example.invalid/origin.git");
    sigDe.git("config", "branch.master.remote", "origin");
    sigDe.git("config", "branch.master.merge", "refs/heads/main");
    // Ensure a branch ref exists if branch is main instead of master
    const curBranch = sigDe.git("symbolic-ref", "--short", "HEAD").trim();
    sigDe.git("config", `branch.${curBranch}.remote`, "origin");
    sigDe.git("config", `branch.${curBranch}.merge`, "refs/heads/main");

    // Diverged remote commit injected via checkRemoteDestinationFn
    const fakeRemoteCommit = "f".repeat(40);
    const stopped = oneShotClose(sigDe.input, { runCommand: sigDe.runner, checkRemoteDestinationFn: () => fakeRemoteCommit });
    assert.equal(stopped.stop?.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
    const testListText = stopped.testList.join("\n");
    assert.match(testListText, /der Abschluss hat den Kandidaten-Verify vor der Frage ausgeführt und er war grün/u);
    assert.ok(testListText.includes(STANDING_OPEN_CHECK_DE), testListText);
    assert.ok(stopped.pushTargetOccupiedAdvisory, "expected pushTargetOccupiedAdvisory on merged stop");
    assert.match(stopped.stop.repair, /--push-destination refs\/heads\/<new-branch>/u);
    assert.notEqual(baseHead, fakeRemoteCommit);

    // compactOneShotResult & oneShotStdout preserve both advisories
    const withAdvisories = { ...stopped, readmeFreshnessAdvisory: "Advisory: verify README.md" };
    const compacted = compactOneShotResult(withAdvisories);
    assert.equal(compacted.readmeFreshnessAdvisory, "Advisory: verify README.md");
    assert.deepEqual(compacted.pushTargetOccupiedAdvisory, stopped.pushTargetOccupiedAdvisory);
    const stdoutObj = oneShotStdout(sigDe.root, withAdvisories, false);
    assert.equal(stdoutObj.readmeFreshnessAdvisory, "Advisory: verify README.md");
    assert.deepEqual(stdoutObj.pushTargetOccupiedAdvisory, stopped.pushTargetOccupiedAdvisory);
  } finally { rmSync(sigDe.root, { recursive: true, force: true }); }
});

test("AGY-05: finish-feature stops upfront on ONESHOT-OPEN-CHECK-INVALID before Verify and distinguishes ONESHOT-ACCEPTANCE-REQUEST-INVALID from ONESHOT-HEAD-UNREADABLE", async () => {
  const closeMsgs = await import("../lib/finish-feature-close-messages.mjs");
  assert.equal(typeof closeMsgs.acceptanceRequestFailureStop, "function");

  const headUnreadable = closeMsgs.acceptanceRequestFailureStop({ headTree: null, askedChecks: ["check"], startedNote: null, rerunText: "rerun-cmd" });
  assert.equal(headUnreadable.code, "ONESHOT-HEAD-UNREADABLE");
  assert.match(headUnreadable.reason, /HEAD\^\{tree\}/u);
  assert.match(headUnreadable.repair, /rerun-cmd/u);

  const badNoteStop = closeMsgs.acceptanceRequestFailureStop({ headTree: "a".repeat(40), askedChecks: ["check"], startedNote: "C:\\host\\path", rerunText: "rerun-cmd" });
  assert.equal(badNoteStop.code, "ONESHOT-ACCEPTANCE-REQUEST-INVALID");
  assert.match(badNoteStop.reason, /--started-note/u);

  const badChecksStop = closeMsgs.acceptanceRequestFailureStop({ headTree: "a".repeat(40), askedChecks: Array.from({ length: 10 }, (_, i) => `c${i}`), startedNote: null, rerunText: "rerun-cmd" });
  assert.equal(badChecksStop.code, "ONESHOT-ACCEPTANCE-REQUEST-INVALID");
  assert.match(badChecksStop.reason, /--open-check/u);

  const sig = signatureFixture();
  try {
    const overlong = oneShotClose({ ...sig.input, openChecks: ["x".repeat(201)] }, { runCommand: sig.runner });
    assert.equal(overlong.status, "stopped");
    assert.equal(overlong.stop.code, "ONESHOT-OPEN-CHECK-INVALID");
    assert.equal(existsSync(join(sig.root, "specs/feature-abc/evidence/verify-candidate.json")), false, "must stop before Verify runs");

    const manyChecks = Array.from({ length: 10 }, (_, i) => `manual-check-${i}`);
    const bounded = oneShotClose({ ...sig.input, openChecks: manyChecks }, { runCommand: sig.runner });
    assert.equal(bounded.status, "stopped");
    assert.equal(bounded.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
  } finally { rmSync(sig.root, { recursive: true, force: true }); }
});

test("C107-W2-TRANSCRIPT-PERF: oneShotClose reuses cached telemetry-run-summary.json before falling back to telemetryRunFacts", () => {
  const withCachedTelemetry = (f, makeLifecycleId) => (exe, argv) => {
    const out = f.runner(exe, argv);
    if (argv[0]?.endsWith("close-coordinator.mjs") && argv[1] === "inspect" && out.status === 0) {
      const parsed = JSON.parse(out.stdout);
      const lc = argv[argv.indexOf("--lifecycle") + 1];
      const evidenceDir = parsed.evidenceDirectory;
      mkdirSync(evidenceDir, { recursive: true });
      writeFileSync(join(evidenceDir, "telemetry-run-summary.json"), JSON.stringify({
        schema: "pipeline.close-telemetry-run-cache.v1",
        lifecycleId: makeLifecycleId(lc),
        runner: "codex",
        countingRule: "c75-ag-v1",
        sessions: 4,
        toolCalls: 42,
        guardRefusals: 1,
        scriptStops: 2,
        tokens: { input: 100, output: 50, cacheWrite: 0, cacheRead: 10 },
        activeMs: 12000,
        completeness: "complete",
        incompleteReasons: [],
      }));
      return { status: 0, stdout: JSON.stringify({ ...parsed, identity: { ...parsed.identity, lifecycleId: lc } }), stderr: "" };
    }
    return out;
  };

  const f = oneShotFixture();
  try {
    const savedEnv = { CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
    process.env.CODEX_HOME = join(f.root, "empty-codex");
    process.env.CLAUDE_CONFIG_DIR = join(f.root, "empty-claude");
    try {
      const done = oneShotClose(f.input, { runCommand: withCachedTelemetry(f, (lc) => lc) });
      assert.equal(done.status, "commit-required", JSON.stringify(done).slice(0, 400));
      assert.deepEqual(done.telemetryRun, {
        runner: "codex",
        countingRule: "c75-ag-v1",
        sessions: 4,
        toolCalls: 42,
        guardRefusals: 1,
        scriptStops: 2,
        tokens: { input: 100, output: 50, cacheWrite: 0, cacheRead: 10 },
        activeMs: 12000,
        completeness: "complete",
      });
    } finally {
      if (savedEnv.CODEX_HOME === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = savedEnv.CODEX_HOME;
      if (savedEnv.CLAUDE_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = savedEnv.CLAUDE_CONFIG_DIR;
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const g = oneShotFixture();
  try {
    const savedEnv = { CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
    process.env.CODEX_HOME = join(g.root, "empty-codex");
    process.env.CLAUDE_CONFIG_DIR = join(g.root, "empty-claude");
    try {
      const done = oneShotClose(g.input, { runCommand: withCachedTelemetry(g, () => "other-lifecycle") });
      assert.equal(done.status, "commit-required", JSON.stringify(done).slice(0, 400));
      assert.equal(Object.hasOwn(done, "telemetryRun"), false, "mismatched lifecycleId cache must fall back to telemetryRunFacts");
    } finally {
      if (savedEnv.CODEX_HOME === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = savedEnv.CODEX_HOME;
      if (savedEnv.CLAUDE_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = savedEnv.CLAUDE_CONFIG_DIR;
    }
  } finally { rmSync(g.root, { recursive: true, force: true }); }
});

test("C107-W3-PUSH-CLOSE-ERGO (3): earlyOpenChecksAndBrowserStop stops on invalid openChecks and unaccounted browser UI changes before result-bootstrap and critic-addenda", async () => {
  const closeMsgs = await import("../lib/finish-feature-close-messages.mjs");
  assert.equal(typeof closeMsgs.earlyOpenChecksAndBrowserStop, "function");

  let lazyCalled = 0;
  const invalid = closeMsgs.earlyOpenChecksAndBrowserStop({
    root: "/tmp/unused",
    featureId: "feature-abc",
    runner: () => ({ status: 0, stdout: "" }),
    openChecks: ["x".repeat(201)],
    browserOpenFn: () => { lazyCalled += 1; return {}; },
    rerunText: "rerun-cmd",
    alreadyHasAcceptance: false,
  });
  assert.equal(invalid?.code, "ONESHOT-OPEN-CHECK-INVALID");
  assert.equal(lazyCalled, 0, "browserOpenFn must not be called when openChecks validation fails");

  const alreadyAccepted = closeMsgs.earlyOpenChecksAndBrowserStop({
    root: "/tmp/unused",
    featureId: "feature-abc",
    runner: () => ({ status: 0, stdout: "" }),
    openChecks: null,
    browserOpenFn: () => { lazyCalled += 1; return {}; },
    rerunText: "rerun-cmd",
    alreadyHasAcceptance: true,
  });
  assert.equal(alreadyAccepted, null);
  assert.equal(lazyCalled, 0);

  // Integration: continuity with unbound Result + addendaWritten + HTML file stops BEFORE result-bootstrap, critic-addenda, and verify-candidate
  const uiBootstrap = oneShotFixture({ continuity: true, resultBound: false, addendaWritten: true, acceptance: false });
  try {
    commitFile(uiBootstrap, "src/index.html", "<!doctype html><h1>App</h1>\n", "feat: add web page");
    const resBrowser = oneShotClose(uiBootstrap.input, { runCommand: uiBootstrap.runner });
    assert.equal(resBrowser.status, "stopped", JSON.stringify(resBrowser).slice(0, 400));
    assert.equal(resBrowser.stop.code, "ONESHOT-BROWSER-VERIFY-UNACCOUNTED");
    assert.equal(uiBootstrap.calls.some((c) => c.includes("continuity-result-bootstrap-plan")), false, `must stop before result-bootstrap: ${JSON.stringify(uiBootstrap.calls)}`);
    assert.equal(uiBootstrap.calls.includes("verify-evidence-producer.mjs"), false, "must stop before verify-candidate");
    assert.equal(resBrowser.stages?.includes("critic-addenda") ?? false, false, "must stop before critic-addenda");
    assert.equal(resBrowser.stages?.includes("result-bootstrap") ?? false, false, "must stop before result-bootstrap");

    const resInvalid = oneShotClose({ ...uiBootstrap.input, openChecks: ["x".repeat(201)] }, { runCommand: uiBootstrap.runner });
    assert.equal(resInvalid.status, "stopped");
    assert.equal(resInvalid.stop.code, "ONESHOT-OPEN-CHECK-INVALID");
    assert.equal(uiBootstrap.calls.some((c) => c.includes("continuity-result-bootstrap-plan")), false);
  } finally { rmSync(uiBootstrap.root, { recursive: true, force: true }); }
});

test("C107-W3-PUSH-CLOSE-ERGO (4): closeSignatureWait prepends extraNotice before gapLine and merged acceptance-push stop places PUSH-TARGET-OCCUPIED at front of repair and poNow", async () => {
  const { closeSignatureWait } = await import("./finish-feature-support.mjs");
  const fourArg = closeSignatureWait("/repo", "scratch/acceptance-push-proof-0123456789abcdef.json", "node sign-cmd", "README skeleton");
  const fiveNull = closeSignatureWait("/repo", "scratch/acceptance-push-proof-0123456789abcdef.json", "node sign-cmd", "README skeleton", null);
  assert.deepEqual(fiveNull, fourArg, "4-arg and 5-arg null extraNotice must stay byte-identical");
  const fiveNotice = closeSignatureWait("/repo", "scratch/acceptance-push-proof-0123456789abcdef.json", "node sign-cmd", "README skeleton", "Warning: remote occupied.");
  assert.ok(fiveNotice.poNow.startsWith("Warning: remote occupied.\nReport-only quality gaps, README skeleton.\n"), fiveNotice.poNow);

  const sigDe = signatureFixture({ continuity: true, language: "de" });
  try {
    mkdirSync(join(sigDe.root, "specs/feature-abc"), { recursive: true });
    writeFileSync(join(sigDe.root, "specs/feature-abc/prd.md"), "# PRD\n");
    writeFileSync(join(sigDe.root, "specs/feature-abc/spec.md"), "# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN a user closes, THE SYSTEM SHALL verify. | unit |\n");
    writeFileSync(join(sigDe.root, "project/push-threat-model.md"), "# Threat\n");
    writeFileSync(join(sigDe.root, "README.md"), "# App\n");
    writeFileSync(join(sigDe.root, "pipeline.user.yaml"), "repositoryMode: remote-tracked\ngates:\n  human_approval: signature\n");
    const st = JSON.parse(readFileSync(join(sigDe.root, STATE_PATH), "utf8"));
    writeFileSync(join(sigDe.root, STATE_PATH), `${JSON.stringify({
      ...st,
      activeFeature: { ...st.activeFeature, planPath: "specs/feature-abc/prd.md" },
    })}\n`);
    sigDe.git("add", "-A");
    sigDe.git("commit", "-q", "-m", "setup de merged");
    sigDe.git("remote", "add", "origin", "https://example.invalid/origin.git");
    const curBranch = sigDe.git("symbolic-ref", "--short", "HEAD").trim();
    sigDe.git("config", `branch.${curBranch}.remote`, "origin");
    sigDe.git("config", `branch.${curBranch}.merge`, "refs/heads/main");

    const stopped = oneShotClose(sigDe.input, { runCommand: sigDe.runner, checkRemoteDestinationFn: () => "f".repeat(40) });
    assert.equal(stopped.stop?.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
    assert.equal(stopped.pushTargetOccupiedAdvisory?.code, "PUSH-TARGET-OCCUPIED");
    assert.equal(stopped.stop.repair.startsWith(stopped.pushTargetOccupiedAdvisory.notice), true, `expected PUSH-TARGET-OCCUPIED at front of repair: ${stopped.stop.repair.slice(0, 200)}`);
    assert.equal(stopped.awaitSignature.poNow.startsWith(stopped.pushTargetOccupiedAdvisory.notice), true, `expected PUSH-TARGET-OCCUPIED at front of poNow: ${stopped.awaitSignature.poNow.slice(0, 200)}`);
  } finally { rmSync(sigDe.root, { recursive: true, force: true }); }
});

test("C109 (CL-10): isCloseHeldOutput holds untracked feature browser-verifier reports so resume after PO signature discards leftovers cleanly", async () => {
  const { isCloseHeldOutput } = await import("./finish-feature-support.mjs");
  const evDir = "specs/feature-abc/evidence";
  for (const held of [`${evDir}/browser-verifier-report.md`, `${evDir}/browser-smoke-report.md`, `${evDir}/browser-check.json`]) {
    assert.equal(isCloseHeldOutput(held, evDir), true, `expected held: ${held}`);
  }
  for (const foreign of [`${evDir}/browser-verifier-report.js`, `${evDir}/random-note.md`, "specs/other/evidence/browser-verifier-report.md", "evidence/browser-verifier-report.md"]) {
    assert.equal(isCloseHeldOutput(foreign, evDir), false, `expected foreign: ${foreign}`);
  }
  const f = oneShotFixture({ handover: true, acceptance: false });
  try {
    commitFile(f, "src/index.html", "<!doctype html><h1>App</h1>\n", "feat: add web page");
    const reportRel = "specs/feature-abc/evidence/browser-verifier-report.md";
    const reportBody = "# Browser Check\n\nOpened src/index.html in headless Chromium.\nConsole errors: 0.\nResult: PASS.\n";
    mkdirSync(join(f.root, "specs/feature-abc/evidence"), { recursive: true });
    writeFileSync(join(f.root, reportRel), reportBody);
    const first = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(first.status, "stopped", JSON.stringify(first));
    assert.equal(first.stop.code, "ONESHOT-ACCEPTANCE-REQUIRED");
    assert.equal(existsSync(join(f.root, reportRel)), true, "first run preserves untracked browser-verifier report");

    const resumed = oneShotClose({ ...f.input, humanAcceptance: "yes" }, { runCommand: f.runner });
    assert.equal(resumed.status, "commit-required", JSON.stringify(resumed));
    assert.ok(resumed.stages.includes("discard-own-leftovers"), `expected discard-own-leftovers on resume: ${JSON.stringify(resumed.stages)}`);
    assert.equal(readFileSync(join(f.root, reportRel), "utf8"), reportBody, "resume restores browser-verifier report verbatim");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C110-OPT-2: resolveLatestPassingLineagePacket resolves unique latest passing registered lineage round and returns null when ambiguous or unregistered passing round exists", async () => {
  const { resolveLatestPassingLineagePacket } = await import("../lib/finish-feature-verify-reuse.mjs");
  const [r1, r2, r3, h1, h2] = ["a".repeat(32), "b".repeat(32), "c".repeat(32), "1".repeat(64), "2".repeat(64)];
  const root = mkdtempSync(join(tmpdir(), "c110-opt2-lineage-"));
  const commonDir = join(root, ".git");
  try {
    mkdirSync(join(root, "specs/feat-x/evidence"), { recursive: true });
    writeFileSync(join(root, "specs/feat-x/lifecycle.json"), JSON.stringify({
      schema: "pipeline.feature-package.v1",
      artifacts: [
        { class: "candidate-evidence", path: `specs/feat-x/evidence/critic-lineage-${h1}.json` },
        { class: "candidate-evidence", path: `specs/feat-x/evidence/critic-lineage-${h2}.json` },
      ],
    }));
    writeFileSync(join(root, `specs/feat-x/evidence/critic-lineage-${h1}.json`), JSON.stringify({ course: { reviewRound: 1 }, consumedResult: { packetId: r1 } }));
    writeFileSync(join(root, `specs/feat-x/evidence/critic-lineage-${h2}.json`), JSON.stringify({ course: { reviewRound: 2 }, consumedResult: { packetId: r2 } }));
    const passMap = new Map([[r1, false], [r2, true], [r3, true]]);
    const readConsumed = ({ packetId }) => ({ receipt: { reviewPass: passMap.get(packetId) === true } });
    assert.equal(resolveLatestPassingLineagePacket({ root, commonDir, featureId: "feat-x", packetIds: [r1, r2], readConsumed }), r2);
    passMap.set(r2, false);
    assert.equal(resolveLatestPassingLineagePacket({ root, commonDir, featureId: "feat-x", packetIds: [r1, r2], readConsumed }), null);
    passMap.set(r2, true);
    assert.equal(resolveLatestPassingLineagePacket({ root, commonDir, featureId: "feat-x", packetIds: [r1, r2, r3], readConsumed }), null);
    assert.equal(resolveLatestPassingLineagePacket({ root, commonDir, featureId: "missing-feat", packetIds: [r1, r2], readConsumed }), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C110-CX109-2: consumeMergedPushAtClosedLocal invokes approve-push --merged-feature for committed merged acceptance+push proof and skips plain acceptance", async () => {
  const { consumeMergedPushAtClosedLocal } = await import("../lib/finish-feature-verify-reuse.mjs");
  const { MERGED_ACCEPTANCE_REQUEST_SCHEMA } = await import("../lib/close-acceptance-record.mjs");
  const root = mkdtempSync(join(tmpdir(), "c110-cx109-2-merged-"));
  try {
    mkdirSync(join(root, "specs/feat-m/evidence"), { recursive: true });
    writeFileSync(join(root, "specs/feat-m/evidence/acceptance-signature-request.json"), JSON.stringify({ schema: "pipeline.feature-acceptance-request.v1" }));
    const calls = [];
    const runner = (_exe, argv) => { calls.push(argv); return { status: 0, stdout: "ok", stderr: "" }; };
    assert.equal(consumeMergedPushAtClosedLocal({ runner, root, closedFeatureId: "feat-m", actor: "PO", stateWriter: "pipeline-state.mjs", signatureEvidenceRequest: "acceptance-signature-request.json", mergedRequestSchema: MERGED_ACCEPTANCE_REQUEST_SCHEMA, stages: [] }), null);
    assert.equal(calls.length, 0);
    writeFileSync(join(root, "specs/feat-m/evidence/acceptance-signature-request.json"), JSON.stringify({ schema: MERGED_ACCEPTANCE_REQUEST_SCHEMA, subject: { remote: "origin", destination: "refs/heads/feat-m" } }));
    const stages = [];
    const approved = consumeMergedPushAtClosedLocal({ runner, root, closedFeatureId: "feat-m", actor: "PO", stateWriter: "pipeline-state.mjs", signatureEvidenceRequest: "acceptance-signature-request.json", mergedRequestSchema: MERGED_ACCEPTANCE_REQUEST_SCHEMA, stages });
    assert.deepEqual(approved, { status: "approved", remote: "origin", destination: "refs/heads/feat-m" });
    assert.deepEqual(stages, ["merged-push-approved"]);
    assert.deepEqual(calls[0], ["pipeline-state.mjs", "approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/feat-m", "--merged-feature", "feat-m"]);
    const failed = consumeMergedPushAtClosedLocal({ runner: () => ({ status: 2, stdout: "", stderr: "MERGED-PUSH-ERR" }), root, closedFeatureId: "feat-m", actor: "PO", stateWriter: "pipeline-state.mjs", signatureEvidenceRequest: "acceptance-signature-request.json", mergedRequestSchema: MERGED_ACCEPTANCE_REQUEST_SCHEMA, stages: [] });
    assert.equal(failed.status, "unavailable");
    assert.match(failed.reason, /MERGED-PUSH-ERR/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C111-1: resume honors held browser-verifier report, surfaces ACCEPTANCE-PROOF-STALE instead of false ONESHOT-BROWSER-VERIFY-UNACCOUNTED, and resolves mini project language from pipeline.user.yaml", async () => {
  const { browserVerifierUnobservedForFeature, resolveCloseHumanLanguage } = await import("../lib/finish-feature-close-messages.mjs");
  const f = signatureFixture({ handover: true, acceptance: false });
  try {
    writeFileSync(join(f.root, "pipeline.user.yaml"), "language:\n  human_facing: de\ngates:\n  human_approval: signature\n");
    assert.equal(resolveCloseHumanLanguage(f.root, { continuity: null }), "de");
    assert.equal(resolveCloseHumanLanguage(f.root, { continuity: { runtime: { humanFacingLanguage: "en" } } }), "en");

    commitFile(f, "src/index.html", "<!doctype html><h1>App</h1>\n", "feat: add web page");
    const reportRel = "specs/feature-abc/evidence/browser-verifier-report.md";
    const reportBody = "# Browser Check\n\nOpened src/index.html in headless Chromium.\nConsole errors: 0.\nResult: PASS.\n";
    assert.equal(browserVerifierUnobservedForFeature({ root: f.root, featureId: "feature-abc", runner: f.runner, heldOutputs: [{ path: reportRel, bytes: Buffer.from(reportBody, "utf8") }] }), false);
    assert.equal(browserVerifierUnobservedForFeature({ root: f.root, featureId: "feature-abc", runner: f.runner, heldOutputs: [{ path: reportRel, bytes: Buffer.from("Status: UNAVAILABLE\n", "utf8") }] }), true);

    mkdirSync(join(f.root, "specs/feature-abc/evidence"), { recursive: true });
    writeFileSync(join(f.root, reportRel), reportBody);
    const first = oneShotClose(f.input, { runCommand: f.runner });
    assert.equal(first.status, "stopped", JSON.stringify(first));
    assert.equal(first.stop.code, "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED");
    const proofPath = first.awaitSignature.proofPath;

    // Resuming with a newly added --started-note produces ACCEPTANCE-PROOF-STALE (NOT false ONESHOT-BROWSER-VERIFY-UNACCOUNTED) and restores the held report.
    const stale = oneShotClose({ ...f.input, acceptanceProof: proofPath, startedNote: "Opened in Chromium" }, { runCommand: f.runner });
    assert.equal(stale.status, "stopped", JSON.stringify(stale));
    assert.equal(stale.stop.code, "ACCEPTANCE-PROOF-STALE");
    assert.match(stale.stop.reason, /Do NOT ask the PO to sign again/u);
    assert.equal(readFileSync(join(f.root, reportRel), "utf8"), reportBody);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C114 P0-1/P0-4: cleanTreeRouteOf tells agents to commit untracked .claude/settings.json and .codex/* instead of moving them out of the work tree", async () => {
  const { cleanTreeRouteOf } = await import("../lib/finish-feature-close-messages.mjs");
  const route = cleanTreeRouteOf({
    runner: () => ({ status: 0, stdout: "?? .claude/settings.json\n?? .codex/config.toml\n?? project/push-threat-model.md\n", stderr: "" }),
    root: "/work",
    stateWriter: "/plugin/scripts/pipeline-state.mjs",
    refuses: "the candidate Verify",
    then: "rerun",
  });
  assert.match(route, /must NOT be moved or deleted \(the guard blocks moving \.claude\/settings\.json\)/u);
  assert.match(route, /git add -- \.claude\/settings\.json \.codex\/config\.toml/u);
  assert.match(route, /commit-pipeline-owned\.mjs --root \/work --agent/u);
  // When no protected runtime scaffold files are untracked, legacy step ordering stays byte-compatible.
  const plain = cleanTreeRouteOf({
    runner: () => ({ status: 0, stdout: "?? notes.txt\n", stderr: "" }),
    root: "/work",
    stateWriter: "/plugin/scripts/pipeline-state.mjs",
    refuses: "the candidate Verify",
    then: "rerun",
  });
  assert.doesNotMatch(plain, /must NOT be moved or deleted/u);
});



