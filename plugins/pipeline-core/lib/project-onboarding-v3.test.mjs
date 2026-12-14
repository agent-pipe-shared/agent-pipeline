#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  chmodSync, closeSync, copyFileSync, cpSync, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, linkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir, devNull } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {observeOnboardingEnrollmentHistory,KickoffError} from "./onboarding-continuity.mjs";
import { SessionCleanupRecoveryError } from "./session-cleanup-recovery.mjs";
import {createGovernanceScopeController,readGovernanceEnrollmentRetirement} from "./governance-scope.mjs";
import { createProjectUninstallController } from "./project-uninstall.mjs";
import { fixture as projectUninstallFixture } from "./project-uninstall.fixture.mjs";
import {derivePlanLifecycle,CURRENT_APPROVAL_SCHEMA,PLAN_SUBMISSION_SCHEMA,sha256CanonicalJson} from "./plan-spec-state-v2.mjs";
import {recordConsentGiven} from "./onboarding-consent-marker.mjs";
import { recordToolDeferral } from "./toolchain-deferrals.mjs";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";
import { DEFAULT_EXEMPT_PREFIXES, isOnboardingScaffoldPath } from "./guard-devplan-policy.mjs";
import { initialGreenfieldProjectDocTargets } from "./architecture-map-scaffold.mjs";

import {
  applyProjectOnboardingManifestRepairV4,
  applyProjectOnboardingKickoffV4,
  applyProjectOnboardingKickoffPromotionV4,
  applyProjectOnboardingLifecycleV4,
  applyProjectOnboardingManifestRepair,
  applyProjectOnboardingV3,
  inspectProjectOnboardingV3 as inspectProjectOnboardingV3Core,
  planProjectOnboardingManifestRepair,
  planProjectOnboardingSourceRecovery,
  planProjectOnboardingKickoffV4,
  planProjectOnboardingKickoffPromotionV4,
  planProjectOnboardingLifecycleV4,
  planProjectOnboardingManifestRepairV4,
  planProjectOnboardingSourceRecoveryV4,
  planProjectOnboardingV3,
  freshManifestBytes,
  planProjectPartialAuthorityAdoption,
  applyProjectPartialAuthorityAdoption,
  applyProjectOnboardingReinstall,
  planProjectOnboardingReinstall,
  planProjectRemoteAdoptionV4,
  applyProjectRemoteAdoptionV4,
  renderProjectOnboardingAction,
  freshCriticalHumanProofPolicyBytes,
  freshSettingsJsonBytes,
  observeLocalTrustAnchorPointer,
  expectedPipelineScriptsRunnerAllowlistEntries,
  pipelineScriptsRunnerAllowlistEntries,
  PROJECT_ONBOARDING_VERIFY_COMMAND_PLACEHOLDER,
} from "./project-onboarding-v3.mjs";
import { ProjectOnboardingReadyError } from "./project-onboarding-ready-gate.mjs";
import { evaluateLifecycleReadyGuard, isSanctionedLifecycleCommand } from "../hooks/guard-lifecycle-ready.mjs";
import { confirmTrustAnchorKey, readCriticalHumanProofPolicy } from "./critical-human-proof-policy.mjs";
import { onboardingScaffoldPaths } from "./onboarding-scaffold-paths.mjs";
import { isStage0CommitExemptPath } from "./stage0-commit-footprint.mjs";
import { applyRunnerProfileMigrationV3, planRunnerProfileMigrationV3 } from "./runner-profile-migration-v3.mjs";
import { main as runnerProfileMigrationCli } from "../scripts/runner-profile-migration-v3.mjs";
import { planInstall as planPrePushHookInstall } from "../scripts/pre-push-hook-install.mjs";
import { applyInstall as applyPreCommitHookInstall, planInstall as planPreCommitHookInstall } from "../scripts/pre-commit-hook-install.mjs";
import { planInstall as planCommitMsgHookInstall } from "../scripts/commit-msg-hook-install.mjs";
import { applySettingsAllowlistMerge, planSettingsAllowlistMerge } from "../scripts/settings-allowlist-merge.mjs";
import { validateV3BootstrapAuthority } from "../scripts/v3-bootstrap-authority.mjs";
import { parseYaml } from "./yaml-lite.mjs";
import { loadRunnerProfilesV3Registry, validatePipelineUserV3 } from "./runner-profiles-v3.mjs";
import { validCurrentPlanApproval, validPreviousCurrentPlanApproval, validPlanSubmission } from "./plan-spec-state-v2.mjs";
import { main as onboardingCli } from "../scripts/project-onboarding-v3.mjs";
import { applyInitialOnboardingAnswers, driveOnboardingInit } from "../scripts/onboarding-init.mjs";
import { main as sessionCleanupCli } from "../scripts/session-cleanup.mjs";
import { run as pipelineStateRun } from "../scripts/pipeline-state.mjs";
import { runRegisterFeaturePackage } from "../scripts/register-feature-package.mjs";
import {
  canonicalJson, CodexOnboardingRuntimeError, consumeRuntimeReadback, issueLaunchTicket, persistRestartBarrier,
  prepareRuntimeRestartBinding, readCurrentRuntimeReadback, readRestartBarrier,
  removeRestartBarrierCas, requiresNativeRuntimeReadback, sha256,
} from "./codex-onboarding-runtime.mjs";
import { observeOnboardingAppServer } from "./codex-onboarding-app-server.mjs";
import {
  applyOnboardingBootstrapBind, applyOnboardingIntakeConsent, applyOnboardingIntakeGenerate, observeBootstrapBindAcknowledgement,
  readOnboardingIntakeMaterialInput,
  observeOnboardingBootstrapAcknowledgementSignature,
  observeOnboardingBootstrapPlanApproval,
  planOnboardingBootstrapBind, planOnboardingBootstrapAcknowledgement, planOnboardingBootstrapAcknowledgementChat, applyOnboardingBootstrapAcknowledgement,
  planOnboardingIntakeGenerate, readOnboardingIntakeCheckpoint,
  readOnboardingSessionCleanupBinding,
} from "./onboarding-continuity.mjs";
import { collectPrdAcknowledgementAction } from "./project-onboarding-v3-c34-4.mjs";
import {
  cleanupSession, listActiveSessionDescriptors, retireSessionDescriptor, startSessionDescriptor,
} from "./worktree-lifecycle.mjs";
import {
  applyProjectAuthoritySessionCleanupRecovery,
  planProjectAuthoritySessionCleanupRecovery,
  readProjectAuthority,
} from "./project-authority.mjs";
import { gateConfig, loadManifest, validateManifest } from "./manifest.mjs";
import { captureResumeHint, discardResumeHint, inspectResumeHint } from "./resume-hint.mjs";
import { inspectObservationGovernanceBootstrap } from "./observation-governance-bootstrap.mjs";
import { PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, validatePoGateAuthorityForRepository } from "./po-gate-authority.mjs";
import { initializePoGateProfileReceipt as initializeActualPoGateProfileReceipt } from "./po-gate-profile-publisher.mjs";
import { isDirectInvocation } from "./entrypoint.mjs";
import { requireProjectOnboardingReady } from "./project-onboarding-ready-gate.mjs";
import { materializeArchitectureDesignFixture } from "./architecture-design-test-fixture.mjs";
import { inspectArchitectureEntryReadiness } from "./architecture-entry-readiness.mjs";
import { createDesignReviewReceipt } from "./design-review-receipt.mjs";
import { writeCurrentDesignReviewReceipt } from "./design-review-receipt-test-support.mjs";
import { createTestCaseCompletionRecorder } from "./test-case-completion.mjs";
// C68 D6: loaded as a namespace so that a missing export fails only the one case that reads it, not every case of the suite.
const c68D6Onboarding = await import("./project-onboarding-v3-c34-1.mjs");

// B8 producer-to-guard property: exercise the real guard against every direct
// session command action reached by this onboarding fixture corpus. The guard
// receives the producer's exact observation, not a reconstructed permission.
const b8ObservedCommandClasses = new Set();
function inspectProjectOnboardingV3(input) {
  const observed = inspectProjectOnboardingV3Core(input);
  const action = observed?.nextAction;
  if (input?.intent === "session" && observed?.schema === "pipeline.project-onboarding.v4"
    && observed.status !== "ready" && action?.kind === "command") {
    const command = [action.executable, ...action.argv].map(JSON.stringify).join(" ");
    const guarded = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, {
      projectDir: observed.root,
      requireProjectOnboardingReadyFn() {
        throw new ProjectOnboardingReadyError("PORG-NOT-READY", "fixture", {
          intent: "session", lifecycleStatus: observed.status,
        });
      },
      inspectProjectOnboardingV3Fn() { return observed; },
    });
    assert.deepEqual(guarded, { exitCode: 0, stderr: "" },
      `B8 producer/guard command drift: ${observed.status} ${action.argv?.[1] ?? "unknown"}`);
    b8ObservedCommandClasses.add(`${observed.status}:${action.argv?.[1] ?? "unknown"}`);
  }
  return observed;
}

// CLI-shaped cases use the same production PATH discovery as onboarding.
// Publish an explicit physical test runtime so the hermetic five-tool CI PATH
// still proves executable binding without relying on a workstation install.
const testRuntimeBin = mkdtempSync(join(tmpdir(), "project-onboarding-runtime-"));
const testRuntimeExecutable = join(testRuntimeBin, process.platform === "win32" ? "codex.exe" : "codex");
const testRuntimeDaemon = {
  status: "running", backend: "fixture", managedCodexPath: testRuntimeExecutable, managedCodexVersion: "0.0.0-test",
  socketPath: join(testRuntimeBin, "app-server.sock"), cliVersion: "0.0.0-test", appServerVersion: "0.0.0-test",
};
writeFileSync(testRuntimeExecutable, `#!${process.execPath}\nconst a=process.argv.slice(2);if(a.length===1&&a[0]==="--version")console.log("codex-cli 0.0.0-test");else if(JSON.stringify(a)===JSON.stringify(["app-server","daemon","version"]))console.log(${JSON.stringify(JSON.stringify(testRuntimeDaemon))});else process.exitCode=2;\n`);
chmodSync(testRuntimeExecutable, 0o755);
// The host-installed Semgrep used by one push-gate fixture asks only for the
// kernel name while building its X509 store. Keep that dependency explicit in
// the fixture rather than widening Verify's five-tool PATH.
const testUnameExecutable = join(testRuntimeBin, process.platform === "win32" ? "uname.exe" : "uname");
writeFileSync(testUnameExecutable, `#!${process.execPath}\nif(process.argv.length===3&&process.argv[2]==="-s")console.log("Linux");else process.exitCode=2;\n`);
chmodSync(testUnameExecutable, 0o755);
process.env.PATH = `${testRuntimeBin}${delimiter}${process.env.PATH ?? ""}`;
process.once("exit", () => rmSync(testRuntimeBin, { recursive: true, force: true }));

// This file is BOTH a 216-case suite and the fixture library other suites borrow
// (`root`, `dispose`, `fakeDeps`, ... are exported below). Until this guard, an
// importer paid for the whole suite as an import side effect: the lifecycle
// recovery contract test needed four helpers and ran every unrelated case to get
// them, which is minutes of wall clock and a confusing double report.
//
// Guarding `test()` rather than extracting the fixtures is deliberate. The
// helpers are woven through the suite's own setup; lifting them into a separate
// module would mean moving code out of a 109-case file to save an import, and a
// mis-lift there is exactly the kind of change whose breakage looks like a
// fixture problem. Imports still execute zero cases. A direct invocation owns
// the full result and distributes the independently rooted cases across fixed
// child-process shards; an explicitly labelled child invocation is only ever a
// partial result and says so in its summary.
// Two sequential chunks keep each of six children to 18 callbacks while the
// direct parent retains custody of all case completions.
const SHARD_COUNT = 6;
const CHUNK_COUNT = 2;
const EXPECTED_CASE_COUNT = 240;
const CASES_PER_CHILD = EXPECTED_CASE_COUNT / (SHARD_COUNT * CHUNK_COUNT);
// Bound each independent chunk without truncating slower Git fixtures. Sized from a measured
// native-Windows run of all 216 cases with no deadline (2026-10-05, working tree and HEAD): the
// slowest child took 2_008_173 ms with the suite's own 6 concurrent children (1_638_876 ms with 3).
// 2_008_173 ms x 1.5, rounded up to the next minute, is 3_060_000 ms. Override for a slower or faster
// host with PIPELINE_TEST_CHILD_DEADLINE_MS (positive integer milliseconds, at most 4 hours).
const CHILD_DEADLINE_DEFAULT_MS = 3_060_000;
const CHILD_DEADLINE_MAX_MS = 4 * 60 * 60 * 1000;
function resolveChildDeadlineMs(raw) {
  if (raw === undefined || raw === "") return CHILD_DEADLINE_DEFAULT_MS;
  assert.ok(/^[1-9][0-9]*$/u.test(raw), "PIPELINE_TEST_CHILD_DEADLINE_MS must be a positive integer");
  const value = Number(raw);
  assert.ok(Number.isSafeInteger(value) && value <= CHILD_DEADLINE_MAX_MS, `PIPELINE_TEST_CHILD_DEADLINE_MS must be at most ${CHILD_DEADLINE_MAX_MS}`);
  return value;
}
const CHILD_DEADLINE_MS = resolveChildDeadlineMs(process.env.PIPELINE_TEST_CHILD_DEADLINE_MS);
const DIRECT_INVOCATION = isDirectInvocation(import.meta.url);
const shardArgument = DIRECT_INVOCATION ? process.argv.slice(2) : [];
function parseShardArgument(args) {
  if (args.length === 0) return null;
  const shardMatch = args.length === 2 ? /^--pipeline-internal-shard=(\d+)\/(\d+)$/u.exec(args[0]) : null;
  const chunkMatch = args.length === 2 ? /^--pipeline-internal-chunk=(\d+)\/(\d+)$/u.exec(args[1]) : null;
  if (shardMatch === null || chunkMatch === null || Number(shardMatch[2]) !== SHARD_COUNT
    || Number(shardMatch[1]) >= SHARD_COUNT || Number(chunkMatch[2]) !== CHUNK_COUNT
    || Number(chunkMatch[1]) >= CHUNK_COUNT) {
    throw new Error("unsupported project-onboarding-v3 test argument");
  }
  return Number(shardMatch[1]);
}
function parseChunkArgument(args) {
  if (args.length === 0) return null;
  parseShardArgument(args);
  return Number(/^--pipeline-internal-chunk=(\d+)\/(\d+)$/u.exec(args[1])[1]);
}
function assignedToChunk(index, shard, chunk) {
  return index % SHARD_COUNT === shard && Math.floor(index / SHARD_COUNT) % CHUNK_COUNT === chunk;
}
function failedShardResults(results) {
  return results.filter((result) => result.code !== 0 || result.signal !== null || result.error !== null);
}
function assertShardControllerContract() {
  assert.equal(parseShardArgument([]), null);
  assert.equal(parseShardArgument(["--pipeline-internal-shard=5/6", "--pipeline-internal-chunk=1/2"]), 5);
  assert.equal(parseChunkArgument(["--pipeline-internal-shard=5/6", "--pipeline-internal-chunk=1/2"]), 1);
  for (const args of [
    ["--pipeline-internal-shard=5/6"],
    ["--pipeline-internal-shard=6/6", "--pipeline-internal-chunk=0/2"],
    ["--pipeline-internal-shard=0/8", "--pipeline-internal-chunk=0/2"],
    ["--pipeline-internal-shard=0/6", "--pipeline-internal-chunk=2/2"],
    ["--pipeline-internal-chunk=0/2", "--pipeline-internal-shard=0/6"],
    ["--pipeline-internal-shard=0/6", "extra"],
  ]) assert.throws(() => parseShardArgument(args), /unsupported project-onboarding-v3 test argument/u);
  const coordinates = Array.from({ length: SHARD_COUNT * CHUNK_COUNT }, (_, ordinal) => ({
    shard: ordinal % SHARD_COUNT, chunk: Math.floor(ordinal / SHARD_COUNT),
  }));
  const covered = coordinates.flatMap(({ shard: selectedShard, chunk: selectedChunk }) =>
    Array.from({ length: EXPECTED_CASE_COUNT }, (_, index) => index)
      .filter((index) => assignedToChunk(index, selectedShard, selectedChunk)));
  assert.equal(covered.length, EXPECTED_CASE_COUNT);
  assert.deepEqual([...covered].sort((a, b) => a - b), Array.from({ length: EXPECTED_CASE_COUNT }, (_, index) => index));
  for (const { shard: selectedShard, chunk: selectedChunk } of coordinates) {
    assert.equal(covered.filter((index) => assignedToChunk(index, selectedShard, selectedChunk)).length, CASES_PER_CHILD);
  }
  const expectedCases = Array.from({ length: EXPECTED_CASE_COUNT }, (_, index) => ({
    index, id: `POV-fixture-${index}`,
  })).filter((entry) => assignedToChunk(entry.index, 0, 0));
  const receipt = {
    schema: "pipeline.onboarding-test-case-results.v1", shard: 0, chunk: 0,
    declaredCount: EXPECTED_CASE_COUNT, assignedIndices: expectedCases.map((entry) => entry.index),
    results: expectedCases.map((entry) => ({ index: entry.index, id: entry.id, disposition: "pass" })),
    classes: [],
  };
  const missing = createShardReceiptReceiver(0, 0, expectedCases);
  assert.throws(() => missing.close(0, null), /child callback receipt missing/u);
  const duplicate = createShardReceiptReceiver(0, 0, expectedCases);
  duplicate.receive(receipt);
  duplicate.receive(receipt);
  assert.throws(() => duplicate.close(0, null), /one terminal callback receipt per child/u);
  assert.throws(() => validateShardReceipt({ ...receipt, chunk: 1 }, 0, 0, expectedCases));
  assert.throws(() => validateShardReceipt({ ...receipt, results: receipt.results.slice(1) }, 0, 0, expectedCases),
    /every assigned callback must finish/u);
  const synthetic = [
    { index: 0, code: 0, signal: null, error: null },
    { index: 1, code: 2, signal: null, error: null },
    { index: 2, code: 0, signal: "SIGTERM", error: null },
    { index: 3, code: null, signal: null, error: new Error("spawn failed") },
  ];
  assert.deepEqual(failedShardResults(synthetic).map(({ index }) => index), [1, 2, 3]);
}
const shard = DIRECT_INVOCATION ? parseShardArgument(shardArgument) : null;
const chunk = shard === null ? null : parseChunkArgument(shardArgument);
const ORCHESTRATING_SHARDS = DIRECT_INVOCATION && shard === null;
const RUNNING_AS_SUITE = DIRECT_INVOCATION;
let declared = 0; let passed = 0; const failures = [];
export const ONBOARDING_TEST_CASES = [];
const assignedCases = [];
function test(name, run) {
  assert.equal(typeof name, "string");
  assert.ok(name.length > 0);
  assert.equal(typeof run, "function");
  const id = `POV-${createHash("sha256").update(name).digest("hex").slice(0, 16)}`;
  assert.ok(!ONBOARDING_TEST_CASES.some((entry) => entry.id === id), "callback names and completion IDs must be unique");
  const index = declared; declared += 1;
  const entry = Object.freeze({ index, id, name, run });
  ONBOARDING_TEST_CASES.push(entry);
  if (!RUNNING_AS_SUITE) return;
  if (ORCHESTRATING_SHARDS || !assignedToChunk(index, shard, chunk)) return;
  assignedCases.push(entry);
}
export async function runAssignedCases(cases = assignedCases) {
  const results = [];
  for (const { index, id, name, run } of cases) {
  const startedAtNs = process.hrtime.bigint();
  const startedAtMonoNs = startedAtNs.toString();
  console.log(`ORIGINAL184 CALLBACK START shard=${shard} index=${index} pid=${process.pid} mono_ns=${startedAtMonoNs}`);
  let outcome = "throw";
  try { await run(); outcome = "pass"; passed += 1; console.log(`PASS  ${name}`); }
  catch (error) { outcome = "throw"; failures.push(`${name}: ${error.message}`); console.log(`FAIL  ${name} -- ${error.message}`); }
  finally {
    const endedAtNs = process.hrtime.bigint();
    const elapsedMs = Number(endedAtNs - startedAtNs) / 1e6;
    results.push({ index, id, disposition: outcome === "pass" ? "pass" : "fail" });
    console.log(`ORIGINAL184 CALLBACK END shard=${shard} index=${index} pid=${process.pid} mono_ns=${endedAtNs.toString()} elapsed_ms=${elapsedMs.toFixed(3)} outcome=${outcome}`);
  }
  }
  return results;
}

function assertClosedKeys(value, keys) {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value));
  assert.deepEqual(Object.keys(value).sort(), [...keys].sort(), "IPC receipt shape must be closed");
}
export function validateShardReceipt(value, index, selectedChunk, expectedCases) {
  assertClosedKeys(value, ["schema", "shard", "chunk", "declaredCount", "assignedIndices", "results", "classes"]);
  assert.equal(value.schema, "pipeline.onboarding-test-case-results.v1");
  assert.equal(value.shard, index);
  assert.equal(value.chunk, selectedChunk);
  assert.equal(value.declaredCount, EXPECTED_CASE_COUNT);
  assert.equal(expectedCases.length, CASES_PER_CHILD, "each child must own exactly 20 callbacks");
  assert.deepEqual(value.assignedIndices, expectedCases.map((entry) => entry.index));
  assert.ok(Array.isArray(value.results));
  assert.equal(value.results.length, expectedCases.length, "every assigned callback must finish");
  for (let ordinal = 0; ordinal < expectedCases.length; ordinal += 1) {
    const result = value.results[ordinal], expected = expectedCases[ordinal];
    assertClosedKeys(result, ["index", "id", "disposition"]);
    assert.equal(result.index, expected.index);
    assert.equal(result.id, expected.id);
    assert.ok(result.disposition === "pass" || result.disposition === "fail");
  }
  assert.ok(Array.isArray(value.classes) && value.classes.length <= 256);
  assert.ok(value.classes.every((name) => typeof name === "string" && name.length > 0 && name.length <= 128));
  assert.deepEqual(value.classes, [...new Set(value.classes)].sort());
  return structuredClone(value);
}
export function validateShardClose(receipt, code, signal) {
  assert.ok(receipt !== null, "child callback receipt missing");
  assert.equal(signal, null, "child terminated before a validated close");
  const expectedCode = receipt.results.some((entry) => entry.disposition === "fail") ? 1 : 0;
  assert.equal(code, expectedCode, "child exit must agree with observed callback outcomes");
}
export function createShardReceiptReceiver(index, selectedChunk, expectedCases) {
  let receipt = null, error = null, messages = 0;
  return {
    receive(value) {
      messages += 1;
      try {
        assert.equal(messages, 1, "one terminal callback receipt per child");
        receipt = validateShardReceipt(value, index, selectedChunk, expectedCases);
      } catch (failure) { error ??= failure; }
    },
    close(code, signal) {
      if (error !== null) throw error;
      validateShardClose(receipt, code, signal);
      return receipt;
    },
  };
}
// Every chunk runs, in order, whether or not an earlier chunk had failing shards:
// a red chunk 0 used to stop the run, so no case of chunk 1 executed in the full
// suite and its reds stayed hidden until someone ran them by hand. The failing
// shards of all chunks are returned together; the parent reports each of them and
// exits non-zero when there is any.
export async function runAllChunks(chunkCount, runChunk) {
  const results = [];
  for (let selectedChunk = 0; selectedChunk < chunkCount; selectedChunk += 1) {
    results.push(...await runChunk(selectedChunk));
  }
  return results;
}
// Controller contract for the rule above, with synthetic chunk results: chunk 0 has
// a failing shard and chunk 1 must still run, and the failing shards of both are
// reported together (in chunk order).
async function assertEveryChunkRunsContract() {
  const ran = [];
  const shardResult = (index, chunk, code) => ({ index, chunk, code, signal: null, error: null });
  const results = await runAllChunks(CHUNK_COUNT, async (chunk) => {
    ran.push(chunk);
    return chunk === 0
      ? [shardResult(0, 0, 0), shardResult(1, 0, 1)]
      : [shardResult(2, 1, 0), shardResult(3, 1, 1)];
  });
  assert.deepEqual(ran, [0, 1], "a failing chunk must not stop the next chunk");
  assert.deepEqual(failedShardResults(results).map(({ chunk, index }) => `${chunk}:${index}`), ["0:1", "1:3"]);
}
async function runShards(recorder) {
  const suitePath = fileURLToPath(import.meta.url);
  // Shards finish in arrival order, but Verify's completion parser requires the DISPOSED records in the declared
  // (sorted) case order, so the parent collects every child's dispositions and records them in that order afterwards.
  const collectedDispositions = new Map();
  const runChunk = async (selectedChunk) => {
    const children = Array.from({ length: SHARD_COUNT }, (_, index) => new Promise((resolvePromise) => {
    const expectedCases = ONBOARDING_TEST_CASES.filter((entry) => assignedToChunk(entry.index, index, selectedChunk));
    assert.equal(expectedCases.length, CASES_PER_CHILD);
    const receiver = createShardReceiptReceiver(index, selectedChunk, expectedCases);
    const childEnv = { ...process.env };
    // fd 3 in this child is IPC, not the parent's inherited completion pipe.
    delete childEnv.PIPELINE_VERIFY_CASE_COMPLETION_FD;
    delete childEnv.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES;
    const child = spawn(process.execPath, [suitePath, `--pipeline-internal-shard=${index}/${SHARD_COUNT}`,
      `--pipeline-internal-chunk=${selectedChunk}/${CHUNK_COUNT}`], {
      cwd: process.cwd(), env: childEnv, shell: false, stdio: ["inherit", "inherit", "inherit", "ipc"],
    });
    const childStartedAtNs = process.hrtime.bigint();
    const childPid = Number.isInteger(child.pid) ? child.pid : 0;
    console.log(`ORIGINAL184 CHILD START chunk=${selectedChunk} shard=${index} index=${index} pid=${childPid} mono_ns=${childStartedAtNs.toString()}`);
    let error = null;
    let coverage = null;
    const deadline = setTimeout(() => {
      error ??= new Error(`child exceeded ${CHILD_DEADLINE_MS}ms deadline`);
      child.kill("SIGKILL");
    }, CHILD_DEADLINE_MS);
    child.on("message", (value) => receiver.receive(value));
    child.once("error", (value) => { error = value; });
    child.once("close", (code, signal) => {
      clearTimeout(deadline);
      if (error === null) {
        try {
          const receipt = receiver.close(code, signal);
          coverage = receipt.classes;
          for (const result of receipt.results) collectedDispositions.set(result.id, result.disposition);
        } catch (failure) { error = failure; }
      }
      const childEndedAtNs = process.hrtime.bigint();
      const elapsedMs = Number(childEndedAtNs - childStartedAtNs) / 1e6;
      const outcome = error !== null ? "spawn-error" : signal !== null ? "signal" : code === 0 ? "pass" : "fail";
      console.log(`ORIGINAL184 CHILD END chunk=${selectedChunk} shard=${index} index=${index} pid=${childPid} mono_ns=${childEndedAtNs.toString()} elapsed_ms=${elapsedMs.toFixed(3)} outcome=${outcome}`);
      resolvePromise({ index, chunk: selectedChunk, code, signal, error, coverage });
    });
    }));
    return Promise.all(children);
  };
  const chunkResults = await runAllChunks(CHUNK_COUNT, runChunk);
  for (const id of ONBOARDING_CASE_IDS) {
    if (collectedDispositions.has(id)) recorder.dispose(id, collectedDispositions.get(id));
  }
  return chunkResults;
}
// `root`, `dispose`, `fakeDeps`, `fakeGit`, `initializeRestartRequiredRoot`,
// `clearRuntimeBarrier`, `completeKickoff` and `PLUGIN_PIPELINE_STATE_SCRIPT`
// are exported below so the contract suite
// (guard-lifecycle-recovery-contract.test.mjs) can drive the REAL,
// dependency-injected `inspectProjectOnboardingV3` through the same
// already-tested fixture this file uses, rather than duplicating ~150 lines
// of fixture setup or hand-typing a result shape (the exact anti-pattern
// backlog item 2026-08-08-the-guard-refuses-the-recovery-the-inspection-
// prescribes.md's AC-8 calls out).
function temporaryBase() {
  for (const candidate of [...new Set([process.env.TMPDIR, process.env.TMP, process.env.TEMP, tmpdir(), "/var/tmp", "/dev/shm"].filter(Boolean))]) {
    let cursor;
    try { cursor = realpathSync(candidate); if (!lstatSync(cursor).isDirectory()) continue; }
    catch { continue; }
    let clean = true;
    while (true) {
      try { lstatSync(join(cursor, ".git")); clean = false; break; }
      catch (error) { if (error?.code !== "ENOENT") { clean = false; break; } }
      const parent = dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
    if (clean) {
      const real = realpathSync(candidate);
      try {
        const probe = mkdtempSync(join(real, ".v3-probe-"));
        rmSync(probe, { recursive: true, force: true });
        return real;
      } catch { continue; }
    }
  }
  throw new Error("no writable temporary parent without an existing Git control is available for V3 fixtures");
}
export function root() { return mkdtempSync(join(temporaryBase(), "project onboarding v3 matrix with spaces-")); }
function spacedRoot() { return mkdtempSync(join(temporaryBase(), "project onboarding v3 with spaces-")); }
export function dispose(path) { rmSync(path, { recursive: true, force: true }); }
export function fakeGit(command, args, options = {}) {
  if (command !== "git") return { status: 1, stderr: "unexpected program" };
  let gitArgs = [...args];
  const fixedGitConfig = [
    "-c", "core.hooksPath=/dev/null",
    "-c", "commit.gpgSign=false",
    "-c", "tag.gpgSign=false",
    "-c", "core.fsmonitor=false",
    "-c", "credential.helper=",
  ];
  if (gitArgs[0] === "-c") {
    if (gitArgs.length < fixedGitConfig.length
      || fixedGitConfig.some((value, index) => gitArgs[index] !== value)) {
      return { status: 1, stderr: "unexpected git arguments" };
    }
    gitArgs = gitArgs.slice(fixedGitConfig.length);
  }
  if (gitArgs[0] === "--version") return { status: 0, stdout: "git version 2.40.1\n", stderr: "" };
  if (gitArgs[0] === "rev-parse" && gitArgs[1] === "--path-format=absolute" && gitArgs[2] === "--git-common-dir") return { status: 0, stdout: `${join(options.cwd, ".git")}\n`, stderr: "" };
  if (gitArgs[0] === "rev-parse" && gitArgs[1] === "--is-inside-work-tree") return { status: 0, stdout: "true\n", stderr: "" };
  if (gitArgs[0] === "init" && gitArgs[1] === "--initial-branch=main") {
    // Successful fixture initialization must satisfy the canonical physical
    // Git owner; failure-specific test adapters still override this branch.
    return spawnSync("git", gitArgs, { ...options, encoding: "utf8", shell: false,
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, LC_ALL: "C" } });
  }
  return { status: 1, stderr: "unexpected git arguments" };
}
// Existing project source is committed before onboarding installs the
// commit-msg hook, so the design fixture finds it already tracked.
function commitExistingProjectSource(rootDir) {
  mkdirSync(join(rootDir, "src"), { recursive: true });
  writeFileSync(join(rootDir, "src", "index.mjs"), "export const ready = true;\n");
  hostGit(rootDir, ["add", "src/index.mjs"]);
  hostGit(rootDir, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-verify", "-m", "existing source", "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]);
}
// The seeded calibration (project/pipeline.json, verify: null) is written but not
// committed by onboarding. `set-phase --phase implementation --verify-command`
// runs the calibration commit preflight (NVA-CF-VERIFYDEADLOCK; pipeline-state.mjs
// -> inspectReplayableCalibrationVerifyLayout -> committedCalibrationPaths), which
// refuses with CVCT-CALIBRATION unless the baseline calibration is tracked at HEAD;
// the refusal's own remedy is "Commit the baseline calibration through normal
// hooks". A consumer does exactly that, with only the calibration paths staged:
// every calibration tier that is physically present has to be tracked (the
// preflight refuses a present-but-untracked peer, e.g. the compatibility twin
// .claude/pipeline.json, with the same code). It must land while the design is
// still a draft: the plan approval and its request bind the HEAD they were made
// at, so a later commit would break the transition.
//
// The accepted-contract reader (readAcceptedDeliveryContract -> acceptedOriginalMode)
// also reads the approval-mode policy, pipeline.user.yaml, at the approval's
// candidate commit, so the seeded policy file is committed with the calibration;
// its bytes do not change, only its tracked state.
function commitBaselineCalibration(rootDir) {
  const paths = ["project/pipeline.json", ".claude/pipeline.json", "pipeline.user.yaml"].filter((path) => existsSync(join(rootDir, path)));
  assert.ok(paths.includes("project/pipeline.json"), "the seeded neutral calibration must exist");
  hostGit(rootDir, ["add", "--", ...paths]);
  hostGit(rootDir, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-verify",
    "-m", "commit the baseline calibration", "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)", "--", ...paths]);
}
// The second gate that stales a set-phase --verify-command fixture: the calibration
// transition reads the plan approval through the accepted delivery contract, which
// resolves its envelope through the feature manifest. `approve-plan` writes the
// envelope but nothing registers it, so the preflight refuses with
// CAC-REGISTRATION-INVALID. The shipped writer is register-feature-package.mjs
// (`--root <root>`); it creates specs/<feature>/lifecycle.json and never commits,
// which matters here because the approval binds the HEAD it was made at.
//
// The third gate: the calibration companion write of `set-phase --phase
// implementation --verify-command` is only admitted on the source-defaults route
// (pipeline-state.mjs `sourceDefaults`: the injected dependencies may only be
// `dir` and `now`), exactly what the shipped command line is. The suite's
// shared `state()` helper also injects `writeError` and a design-advisory
// admission, which makes the write refuse with SDC-AUTHORITY-UNAVAILABLE. The
// verify-command phase entry is therefore run with only `dir` and `now`; its
// standard error is read from the console, as the CLI writes it there.
//
// QG-04 restatement (C75 GW-17): this route cannot take an injected deferral reader, so the C28e deferral the plan gate reads (the person's
// "later" for the scanners this fixture machine may lack) is recorded in a disposable fixture home that stands in for the machine's home
// for the one call, through the real recordToolDeferral. The plan-gate check is untouched; a machine that has the scanners never consults it.
function setPhaseWithVerifyCommand(rootDir, verifyCommand, now) {
  const stderr = [];
  const originalError = console.error;
  const fixtureHome = mkdtempSync(join(tmpdir(), "project-onboarding-deferral-home-"));
  const originalHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  for (const tool of ["gitleaks", "osv-scanner", "semgrep"]) recordToolDeferral(tool, "later", { homedirFn: () => fixtureHome });
  console.error = (...values) => { stderr.push(values.join(" ")); };
  process.env.HOME = fixtureHome;
  process.env.USERPROFILE = fixtureHome;
  let code;
  try {
    code = pipelineStateRun(["set-phase", "--phase", "implementation", "--verify-command", verifyCommand], { dir: rootDir, now });
  } finally {
    console.error = originalError;
    for (const [name, value] of Object.entries(originalHome)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    rmSync(fixtureHome, { recursive: true, force: true });
  }
  return { code, stderr: stderr.join("\n") };
}
function registerApprovedFeaturePackage(rootDir) {
  let printed = "";
  const code = runRegisterFeaturePackage(["--root", rootDir], (text) => { printed += text; });
  assert.equal(code, 0, `register-feature-package refused: ${printed}`);
  const result = JSON.parse(printed);
  assert.ok(["registered", "already-registered"].includes(result.status), printed);
  return result;
}
function hostGit(rootDir, args) {
  const result = spawnSync("git", args, {
    cwd: rootDir,
    encoding: "utf8",
    shell: false,
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE,
      LC_ALL: "C",
    },
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr || `git ${args[0]} failed`);
  return String(result.stdout).trim();
}
function fakeCapabilities({ rootDir, intent, willInitializeGit = false }) {
  const hasGit = existsSync(join(rootDir, ".git"));
  return {
    status: hasGit ? "local-valid-writable" : "local-uninitialized",
    mode: "local",
    gitVersion: "2.40.1",
    initializesGit: !hasGit && intent === "onboarding" && willInitializeGit,
    rootWritable: "passed",
    sessionCapability: ["onboarding", "bootstrap"].includes(intent) ? "not-required" : "passed",
    worktreeCapability: intent === "dispatch" ? "passed" : "not-required",
  };
}
function fakeAppServer({ intent }) {
  return intent === "onboarding"
    ? { required: false, status: "not-requested", code: null }
    : { required: true, status: "running", code: "CAS-READY" };
}
export const fakeDeps = {
  spawnSync: fakeGit,
  environment: {},
  codexExecutable: process.execPath,
  observeCodexOnboardingCapabilities: fakeCapabilities,
  observeOnboardingAppServer: fakeAppServer,
  observePersistedPoAuthority() {
    return { status: "absent" };
  },
  // Deterministic "already asked" by default -- never falls through to the
  // REAL `~/.agent-pipeline/machine.json` on whatever machine the suite
  // happens to run on. Tests for the push-approval-setup ask (regression:
  // installing-consumer-is-never-asked-any-setup-decision.md) override this
  // explicitly to prove both the "unasked" and "already asked" cases.
  readMachinePlane() {
    return {
      status: "valid",
      plane: {
        schema: "pipeline.machine-plane.v1", poKeyDirectory: null, pushApprovalDefault: "signature",
        routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-08T00:00:00.000Z",
      },
    };
  },
  initializePoGateProfileReceipt() {
    return {
      ok: true,
      code: "PO-PROFILE-RECEIPT-INITIALIZED",
      humanFacing: "en",
      receiptSha256: "0".repeat(64),
    };
  },
  planSessionCleanupRecovery() {
    return {
      schema: "pipeline.session-cleanup-recovery-plan.v1",
      status: "not-needed",
    };
  },
};

// QG-04 written justification for the four lifecycle examiners that use the
// helpers below (the seeded dev-plan gate, the per-runner public onboarding
// handover, and NVA-R40-PROJDRIFT). They used to reach plan approval through
// the design-workflow-package route, which ADR-0085 retired (d02409a8a, Elephant
// decision E12). pipeline-state.mjs now refuses that route with three typed
// codes, and a route-compliant setup has to avoid all three:
//   - DWP-PRESENT-RETIRED: `present-plan --design-workflow-package`;
//   - DWP-APPROVAL-REQUEST-RETIRED: `approve-plan --design-workflow-approval-request`;
//   - DWP2-INFLIGHT-PRESENTATION-RETIRED: a pipeline.plan-presentation.v2
//     presentation already recorded in State.
// The replacement is `present-plan --review-receipt <tracked receipt>` followed by
// `approve-plan --design-approval-request <the presentation's own request path>`
// (DAB-REQUEST-PATH refuses any other path). Each case keeps the claim it always
// made; only its setup moved to the live route. Nothing is deleted or weakened:
// the receipt is a REAL, committed, clean review of the final sources (the PRD,
// the spec, two companions and the report), the candidate is the repository's
// real HEAD, and approval is the one cryptographic ceremony the route requires,
// signed here in process with a disposable Ed25519 key whose public anchor is
// committed to project/critical-human-proof.json, exactly as the route's own
// end-to-end test does. The chat mode also exists on this route, but the
// accepted-contract verifier admits it only when the committed
// pipeline.user.yaml selects global chat, which would change the very projection
// source NVA-R40-PROJDRIFT examines, so signature mode is the faithful choice.
// QG-04 restatement (C75 GW-17): the plan gate now names every scanner the close will require (gitleaks, semgrep), and a fixture machine
// (--private-home, a CI worker) may hold none. The fixture records the C28e deferral the onboarding's requiredTool ask offers, so these
// cases read the same on a machine with or without the scanners (the route project-onboarding-e2e.test.mjs takes). The plan-gate check
// itself is untouched; a machine that has the scanners reads them as ready and never consults the deferral.
const C75_FIXTURE_TOOL_DEFERRAL = () => ({ deferredAt: "2026-08-30T12:00:00.000Z", answer: "later" });
const DESIGN_REVIEW_FIXTURE_SIGNERS = new Map();
function materializeDesignReviewReceiptFixture({ rootDir, featureId, planPath, specPath, round = 1 }) {
  const parent = dirname(specPath);
  const companionPaths = [`${parent}/design.md`, `${parent}/traceability.md`];
  const reportPath = `${parent}/review/design-review-${round}.md`;
  const receiptPath = `${parent}/review/design-review-receipt-${round}.json`;
  const put = (path, text) => {
    const target = join(rootDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  put(companionPaths[0], `# Design for ${featureId}\n`);
  put(companionPaths[1], "| ID | Evidence |\n| --- | --- |\n");
  put(reportPath, `# Design review ${round}\nVerdict: pass.\n`);
  const sourceFor = (path) => ({ path, sha256: sha256(readFileSync(join(rootDir, path))) });
  const created = createDesignReviewReceipt({
    featureId,
    previous: null,
    sources: { prd: sourceFor(planPath), spec: sourceFor(specPath), companions: companionPaths.map(sourceFor) },
    reviewer: { runner: "claude", model: "claude-opus-4" },
    reviewerObservation: { assurance: "host-observed-child-transcript", modelsUsed: ["claude-opus-4"], resultSha256: sourceFor(reportPath).sha256 },
    report: sourceFor(reportPath),
    openFindingIds: [],
    reviewedAt: new Date(Date.UTC(2026, 9, 9, 9, 0, round)).toISOString(),
  });
  assert.equal(created.ok, true, `fixture review receipt refused: ${created.code}`);
  put(receiptPath, Buffer.from(created.bytes).toString("utf8"));

  // The project is anchored ONCE per repository: the first round generates the
  // signing key, adds its public anchor and commits the policy; every later round
  // of the same repository reuses that key and anchor, so the policy bytes of a
  // later round never change. This matters because the pre-commit hook the
  // onboarding installed protects project/critical-human-proof.json (GS-2): its
  // only admitted first-commit shape is the initial anchoring, and any later
  // staged change to the file is refused with no consumed human-guard-override
  // (a fixture must never seed or consume one). A second `confirmTrustAnchorKey`
  // per round used to re-modify the already-committed policy and made the second
  // review commit fail.
  const earlierSigner = DESIGN_REVIEW_FIXTURE_SIGNERS.get(rootDir);
  if (!earlierSigner) {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
    const keyReference = `design-review-fixture-${featureId}-${round}`;
    // The anchor is ADDED to the project's trust-anchor set through the policy's
    // own confirmation function, never assigned over it. The architecture design
    // fixture that ran before this one has already anchored the key that signed
    // the adoption disposition; a v1/v2 policy holds one `trustAnchor`, so
    // overwriting it here invalidated that disposition (PO-APPROVAL-PROOF-INVALID,
    // surfaced as ARCHITECTURE-ADOPTION-DISPOSITION-REQUIRED at set-phase
    // implementation). confirmTrustAnchorKey lifts the document to v3, keeps the
    // earlier anchor and appends this one.
    const anchored = confirmTrustAnchorKey(rootDir, { keyReference, publicKey: publicKeyPem });
    assert.equal(anchored.ok, true, `fixture trust anchor refused: ${anchored.code}`);
    DESIGN_REVIEW_FIXTURE_SIGNERS.set(rootDir, { keyReference, publicKeyPem, privateKey });
  }

  // Tracked and clean is the route's own precondition (ADR-0085): commit the
  // final sources, the report, the receipt and, on the anchoring round, the
  // anchored proof policy so the candidate HEAD carries exactly the bytes the
  // receipt and the policy binding name. A later round stages no policy path: the
  // anchor it signs with is already committed, and the only difference left in
  // the working tree is the architecture design fixture's own test-private
  // adoption anchor, which that fixture documents as never committed. The trailer
  // block satisfies the commit-msg hook onboarding installed.
  hostGit(rootDir, ["add", "--", planPath, specPath, ...companionPaths, reportPath, receiptPath, ...(earlierSigner ? [] : ["project/critical-human-proof.json"])]);
  hostGit(rootDir, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit",
    "-m", `design review fixture ${featureId} ${round}`, "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]);
  return receiptPath;
}

// QG-04 restatement (C19 late binding, build step 5): a package in the PRD release scope is an unsealed draft after onboarding, so
// the live route is submit-plan, prepare-seal, present-plan, approve-plan (the one signature seals). The helper runs the extra step
// only for a draft; a sealed package (outside the scope) keeps the old route unchanged.
function prepareSealWhenDraft(state, rootDir, receipt, label = "prepare-seal") {
  const current = JSON.parse(readFileSync(join(rootDir, "project", "pipeline-state.json"), "utf8"));
  if (current.continuity?.authority?.sealed !== false) return;
  const prepared = state(["prepare-seal", "--review-receipt", receipt]);
  assert.equal(prepared.code, 0, `${label}: ${prepared.stderr}`);
}

// The approval half of the live route. The request path is read from the
// presentation (DAB-REQUEST-PATH), the canonical intent is signed in process, and
// the proof lands next to the request, which is where the route reads it.
function designApprovalRequestArgv(rootDir, by = "po") {
  const current = JSON.parse(readFileSync(join(rootDir, "project", "pipeline-state.json"), "utf8"));
  const requestPath = current.planPresentation.designApprovalRequestPath;
  const request = JSON.parse(readFileSync(join(rootDir, requestPath), "utf8"));
  const signer = DESIGN_REVIEW_FIXTURE_SIGNERS.get(rootDir);
  assert.ok(signer, "a review receipt fixture must precede the approval request");
  const proof = {
    schema: "pipeline.po-approval-proof.v1",
    intentSha256: request.approvalIntent.sha256,
    keyReference: signer.keyReference,
    publicKey: signer.publicKeyPem,
    signatureBase64: sign(null, Buffer.from(String(request.approvalIntent.sha256)), signer.privateKey).toString("base64"),
  };
  writeFileSync(join(rootDir, requestPath.replace("request-", "proof-")), `${JSON.stringify(proof, null, 2)}\n`);
  return ["approve-plan", "--by", by, "--design-approval-request", requestPath];
}

const ONBOARDING_SCRIPT = fileURLToPath(new URL("../scripts/project-onboarding-v3.mjs", import.meta.url));
const PROJECT_AUTHORITY_MIGRATION_SCRIPT = fileURLToPath(new URL("../scripts/project-authority-migration.mjs", import.meta.url));
const MIGRATION_SCRIPT = fileURLToPath(new URL("../scripts/runner-profile-migration-v3.mjs", import.meta.url));
const HOST_REPOSITORY_INIT_SCRIPT = fileURLToPath(new URL("../scripts/codex-host-repository-init.mjs", import.meta.url));
const ONBOARDING_LAUNCH_SCRIPT = fileURLToPath(new URL("../scripts/codex-onboarding-launch.mjs", import.meta.url));
const APP_SERVER_HEALTH_SCRIPT = fileURLToPath(new URL("../scripts/codex-app-server-health.mjs", import.meta.url));
const PIPELINE_STATE_SCRIPT = fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url));
export const PLUGIN_PIPELINE_STATE_SCRIPT = fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url));
const SESSION_CLEANUP_SCRIPT = fileURLToPath(new URL("../scripts/session-cleanup.mjs", import.meta.url));
const SESSION_CAPABILITY_DIAGNOSE_SCRIPT = fileURLToPath(new URL("../scripts/session-capability-diagnose.mjs", import.meta.url));
function names(path) { return readdirSync(path).sort(); }
function yaml(value, indent = "") {
  return Object.entries(value).map(([key, child]) => {
    if (child && typeof child === "object") return `${indent}${key}:\n${yaml(child, `${indent}  `)}`;
    return `${indent}${key}: ${typeof child === "string" ? child : String(child)}\n`;
  }).join("");
}
function v0Source() {
  const route = (model, effort) => ({ model, effort });
  return {
    language: { human_facing: "en", agent_facing: "en" }, agent_runtime: "other",
    worktypes: {
      design: { design_phase: route("opus-4.8", "high"), execution_phase: route("opus-4.8", "high"), advisor: "off" },
      feature: { design_phase: route("opus-4.8", "high"), execution_phase: route("sonnet-5", "high"), advisor: "opus-4.8" },
      mini: { design_phase: route("sonnet-5", "high"), execution_phase: route("sonnet-5", "high"), advisor: "opus-4.8" },
    },
    models: { implement: route("sonnet-5", "medium"), mechanic: route("haiku", "medium"), deep: route("sonnet-5", "xhigh"), review: route("sonnet-5", "max") },
    autonomy: { push_policy: "gated", branch_model: "feature-branch", wip_limit: 1 },
    gates: { dev_plan: "blocking", push: "blocking", security: "warn", claude_md_max_lines: 200 },
  };
}

function repositoryCapability(status, intent = "dispatch") {
  const local = !["unavailable", "host-managed"].includes(status);
  return {
    status,
    mode: status === "host-managed" ? "host-managed" : local ? "local" : "unknown",
    gitVersion: local && !["root-read-only", "control-path-invalid"].includes(status) ? "2.40.1" : null,
    initializesGit: false,
    rootWritable: status === "root-read-only" ? "failed" : status === "unavailable" ? "not-observed" : "passed",
    sessionCapability: status === "session-capability-unavailable" ? "failed"
      : status === "worktree-capability-unavailable" ? "passed"
        : intent === "onboarding" || intent === "bootstrap" ? "not-required" : "not-observed",
    worktreeCapability: status === "worktree-capability-unavailable" ? "failed"
      : intent === "dispatch" ? "not-observed" : "not-required",
  };
}

// `runner` defaults to the historical fixture identity ("codex") so every
// existing caller of this shared test setup keeps its exact prior behaviour
// -- this is a test-fixture default, not the library default this task
// removes; project-onboarding-v3.mjs itself never assumes one.
// This fixture has explicit synthetic intake consent; no unresolved profile,
// language, Git identity or signing mode is inferred. Use the existing writers
// and descriptor readback, exactly as first-restart production admission does.
export function captureFirstRestartFixtureInput(path, deps = fakeDeps,
  text = "Fixture project request: exercise the local onboarding lifecycle.\n",
  repositoryCapability = "local") {
  const spawn = deps.spawnSync ?? fakeGit;
  const checkpoint = readOnboardingIntakeCheckpoint({rootDir: path, repositoryCapability, spawn});
  if (checkpoint.status === "present" && checkpoint.value.materialInput.length > 0) {
    const material = readOnboardingIntakeMaterialInput({rootDir: path, repositoryCapability, spawn});
    assert.equal(material.status, "present");
    return checkpoint;
  }
  const consented = applyOnboardingIntakeConsent({rootDir: path, repositoryCapability,
    granted: true, text, activate: true, deps: {...deps, spawn}});
  assert.equal(consented.checkpoint.consent.granted, true);
  const material = readOnboardingIntakeMaterialInput({rootDir: path, repositoryCapability, spawn});
  assert.equal(material.status, "present");
  assert.equal(material.chunks.length, 1);
  assert.equal(material.chunks[0].text, text);
  const captured = readOnboardingIntakeCheckpoint({rootDir: path, repositoryCapability, spawn});
  assert.equal(captured.value.materialInput[0].sha256, sha256(Buffer.from(text, "utf8")));
  return captured;
}

export function initializeRestartRequiredRoot(path, deps = fakeDeps, runner = "codex", materialInput = undefined) {
  const portable = planProjectOnboardingV3({ rootDir: path, deps, runner });
  assert.equal(applyProjectOnboardingV3(portable, { rootDir: path, activate: true, deps }).status, "applied");
  return initializeFirstRestartRuntimeFixture(path, deps, runner, materialInput);
}

function initializeFirstRestartRuntimeFixture(path, deps = fakeDeps, runner = "codex", materialInput = undefined) {
  if (runner === "codex") captureFirstRestartFixtureInput(path, deps, materialInput);
  const runtime = planProjectOnboardingLifecycleV4({ rootDir: path, deps, operation: "runtime", runner });
  const digest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
  const initialized = applyProjectOnboardingLifecycleV4({
    rootDir: path,
    deps,
    operation: "runtime",
    planSha256: digest,
    activate: true,
    runner,
  });
  assert.equal(initialized.status, "restart-required");
  // The public onboarding driver applies runner permissions before it hands a
  // completed runtime back to normal lifecycle inspection. Mirror that local,
  // ignored host artifact in this shared ready-runtime fixture.
  writeFileSync(join(path, ".claude", "settings.local.json"), `${JSON.stringify({
    permissions: { allow: expectedPipelineScriptsRunnerAllowlistEntries() },
  }, null, 2)}\n`);
  return readRestartBarrier({ rootDir: path, spawn: fakeGit });
}

function initializeRuntimeProjectionRoot(path, deps = fakeDeps, runner = "codex") {
  const barrier = initializeRestartRequiredRoot(path, deps, runner);
  clearRuntimeBarrier(path, barrier);
}

export function clearRuntimeBarrier(path, barrier) {
  const issued = issueLaunchTicket({
    rootDir: path,
    barrierSha256: barrier.rawSha256,
    now: 40_000,
    spawn: fakeGit,
    codexExecutable: process.execPath,
  });
  consumeRuntimeReadback({
    rootDir: path,
    ticketId: issued.ticketId,
    token: issued.token,
    now: 40_001,
    spawn: fakeGit,
    codexExecutable: process.execPath,
    receipt: {
      schema: "pipeline.codex-project-runtime-readback.v1",
      barrierSha256: barrier.rawSha256,
      repositoryFingerprint: barrier.barrier.repositoryFingerprint,
      sourceSha256: barrier.barrier.sourceSha256,
      runtimeTargetsSha256: barrier.barrier.runtimeTargetsSha256,
      readerGenerationSha256: sha256(Buffer.alloc(32, 0xa5)),
      effectiveConfigSha256: sha256("effective"),
      validatedAgentsSha256: sha256("agents"),
      ticketId: issued.ticketId,
      observedAtEpochMs: 40_001,
    },
  });
}

export function completeKickoff(path, goal = "Build a safe project", deps = fakeDeps, expectedStatus = "ready", runner = "codex") {
  const plan = planProjectOnboardingKickoffV4({ rootDir: path, goal, deps, runner });
  assert.equal(plan.schema, "pipeline.codex-onboarding-kickoff-plan.v1");
  const result = applyProjectOnboardingKickoffV4({
    rootDir: path,
    goal,
    planSha256: plan.planSha256,
    activate: true,
    deps,
    runner,
  });
  assert.equal(result.status, expectedStatus);
  assert.equal(result.continuity.status, "valid");
  if (result.status === "ready") {
    writeFileSync(join(path, ".claude", "settings.local.json"), `${JSON.stringify({
      permissions: { allow: expectedPipelineScriptsRunnerAllowlistEntries() },
    }, null, 2)}\n`);
  }
  return plan;
}

// Simulates the PO's own out-of-band act (never an agent's, per
// po-gate-authority.mjs's PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER contract) of
// having personally read the active PRD and judged it content-sound and
// Spec-consistent, for a test that needs to reach submit-plan/approve-plan
// (an ACTIVE po-gate-authority validation) on a kickoff-generated PRD.
// Kickoff itself must never add this marker -- only a test simulating a
// completed human review does, deliberately, as a distinct step.
export function acknowledgePoGatePlan(rootDir, planPath) {
  const path = join(rootDir, planPath);
  writeFileSync(path, `${readFileSync(path, "utf8")}${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n`);
}

// C75 Q (GW-12): submit-plan of a feature plan needs a design review receipt over the current PRD and Spec bytes. Feature id and paths come from State.
function writeCurrentReceiptForActiveFeature(rootDir) {
  const current = JSON.parse(readFileSync(join(rootDir, "project", "pipeline-state.json"), "utf8"));
  return writeCurrentDesignReviewReceipt({ root: rootDir, featureId: current.activeFeature.id, prdPath: current.activeFeature.planPath, specPath: current.continuity.authority.spec.path });
}

function assertSingleLineAction(action, expected) {
  assert.deepEqual(action, expected);
  const rendered = renderProjectOnboardingAction(action);
  assert.equal(typeof rendered, "string");
  assert.equal(rendered.includes("\n"), false);
  assert.equal(rendered.includes("\r"), false);
  assert.ok(rendered.length > 0);
  return rendered;
}

function assertPlanLifecycleInspectAction(action) {
  return assertSingleLineAction(action, {
    kind: "command",
    executable: "node",
    argv: [PIPELINE_STATE_SCRIPT, "inspect"],
    mutation: false,
    requiresConfirmation: false,
    expected: { schema: "pipeline.inspect.v1", statuses: ["draft", "awaiting-approval"] },
  });
}

function assertBoundedRestartCopyCommand(action) {
  const copy = action?.launch?.copyCommand;
  // C72b R3: the restart is ONE line the human copies (one short sentence before it), per shell.
  assert.deepEqual(Object.keys(copy).sort(), ["cmd", "instruction", "posix", "powershell"]);
  assert.equal(typeof copy.instruction, "string");
  assert.equal(/[\r\n]/u.test(copy.instruction), false);
  for (const command of [copy.posix, copy.powershell, copy.cmd]) {
    assert.equal(typeof command, "string");
    assert.equal(/[\r\n]/u.test(command), false, "one line");
    assert.ok(command.includes(`--barrier-sha256 ${action.launch.argv[4]} --activate`), "the barrier digest stays required and visible");
  }
  assert.equal(copy.posix.split(" --root . ").length, 2);
  if (process.platform !== "win32") {
    const probe = spawnSync("bash", ["-c", copy.posix.replace(/^node /u, "printf '%s\\0' ")], { encoding: "buffer", shell: false });
    assert.equal(probe.status, 0, String(probe.stderr));
    assert.deepEqual(probe.stdout.toString("utf8").split("\0").slice(0, -1), [
      action.launch.argv[0], "--root", ".", "--barrier-sha256", action.launch.argv[4], "--activate",
    ]);
  }
  assert.ok(copy.powershell.startsWith("& node '"), copy.powershell);
  assert.ok(copy.cmd.startsWith('node "'), copy.cmd);
  return copy;
}

function assertDiagnostic(result, code, extraKeys = []) {
  assert.equal(result.diagnostics.length, 1);
  assert.deepEqual(Object.keys(result.diagnostics[0]).sort(), ["code", "guidance", "message", "path", ...extraKeys].sort());
  assert.equal(result.diagnostics[0].code, code);
  for (const [key, value] of Object.entries(result.diagnostics[0])) {
    if (extraKeys.includes(key)) continue;
    assert.equal(typeof value, "string");
    assert.equal(/[\r\n]/u.test(value), false);
  }
}

/**
 * NVA-SOURCERECOVERY-1, corrected by NVA-RECOVERYDEADEND-1: assert the typed
 * `repairCommand` field a source-recovery "unrepairable" diagnostic now
 * always carries. Every diagnostic this planner emits resolves to
 * `available: false` -- a reason distinct from the diagnostic's own `code`,
 * plus its own human-readable guidance, without duplicating the diagnostic's
 * message. The one route that used to name `plan-source-recovery` itself as
 * an `available: true` repair command was removed entirely
 * (NVA-RECOVERYDEADEND-1): that command is this planner's own single caller
 * (background fact in the briefing), so naming it as a repair pointed a
 * diagnostic at its own producer.
 */
function assertNoAutomatedRepairRoute(repairCommand) {
  assert.deepEqual(Object.keys(repairCommand).sort(), ["available", "guidance", "reason"]);
  assert.equal(repairCommand.available, false);
  assert.equal(repairCommand.reason, "no_automated_repair_route");
  assert.equal(typeof repairCommand.guidance, "string");
  assert.match(repairCommand.guidance, /no automated repair route applies/u);
}

/**
 * NVA-RECOVERYDEADEND-1: assert the additive `underlyingDiagnostics` field --
 * the actual validation diagnostics/errors already present on the
 * `inspectRunnerProfileMigrationV3` result the case-3 branch inspects,
 * carried through so a reader learns why the source was not recognized
 * instead of only that it wasn't. Checked structurally (same
 * `{path, code, message, repair}` shape `diagnostic()` in
 * runner-profile-migration-v3.mjs produces), never against a literal message
 * string, so unrelated wording changes in that module do not fail this test.
 */
function assertUnderlyingDiagnostics(underlyingDiagnostics) {
  assert.ok(Array.isArray(underlyingDiagnostics));
  assert.ok(underlyingDiagnostics.length > 0);
  for (const entry of underlyingDiagnostics) {
    assert.deepEqual(Object.keys(entry).sort(), ["code", "message", "path", "repair"]);
    for (const value of Object.values(entry)) assert.equal(typeof value, "string");
  }
}

function treeSnapshot(rootDir) {
  const output = {};
  const visit = (directory, prefix = "") => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        output[`${relative}/`] = "directory";
        visit(path, relative);
      } else if (entry.isFile()) {
        output[relative] = readFileSync(path).toString("base64");
      } else {
        output[relative] = `other:${lstatSync(path).mode}`;
      }
    }
  };
  visit(rootDir);
  return output;
}

function denied(code) {
  return Object.assign(new Error("synthetic runtime target permission denial"), { code });
}

function runtimeProbeFailureDeps(stage, code) {
  let probeFd;
  let probeClosed = false;
  let fstatFailed = false;
  let closeFailed = false;
  let renamed = false;
  let directoryFsyncFailed = false;
  const probePath = (value) => typeof value === "string" && value.includes(".pipeline-runtime-capability-");
  return {
    ...fakeDeps,
    openSync(path, flags, mode) {
      if (probePath(path) && stage === "create") throw denied(code);
      const fd = openSync(path, flags, mode);
      if (probePath(path)) probeFd = fd;
      return fd;
    },
    fstatSync(fd) {
      if (fd === probeFd && stage === "fstat" && !fstatFailed) {
        fstatFailed = true;
        throw denied(code);
      }
      return fstatSync(fd);
    },
    writeFileSync(target, ...args) {
      if (target === probeFd && stage === "write") throw denied(code);
      return writeFileSync(target, ...args);
    },
    fsyncSync(fd) {
      if (fd === probeFd && stage === "file-fsync") throw denied(code);
      if (renamed && probeClosed && stage === "directory-fsync" && !directoryFsyncFailed) {
        directoryFsyncFailed = true;
        throw denied(code);
      }
      return fsyncSync(fd);
    },
    closeSync(fd) {
      if (fd === probeFd) probeClosed = true;
      const result = closeSync(fd);
      if (fd === probeFd && stage === "close" && !closeFailed) {
        closeFailed = true;
        throw denied(code);
      }
      return result;
    },
    renameSync(source, target) {
      if (probePath(source) && stage === "rename") throw denied(code);
      const result = renameSync(source, target);
      if (probePath(source)) renamed = true;
      return result;
    },
    unlinkSync,
  };
}

test("repository capability failures map exactly and stop before source/runtime inspection", () => {
  const path = spacedRoot();
  const rows = [
    ["control-path-read-only", "repository-mount-read-only", "repository_control_path_read_only"],
    ["control-path-invalid", "repository-control-path-invalid", "repository_control_path_invalid"],
    ["git-unavailable", "git-capability-unavailable", "git_unavailable"],
    ["root-read-only", "project-root-read-only", "project_root_read_only"],
    ["session-capability-unavailable", "session-capability-unavailable", "session_capability_unavailable"],
    ["worktree-capability-unavailable", "worktree-capability-unavailable", "worktree_capability_unavailable"],
    ["unavailable", "repository-observation-unavailable", "repository_observation_unavailable"],
  ];
  try {
    for (const [componentStatus, aggregateStatus, diagnosticCode] of rows) {
      const repository = repositoryCapability(componentStatus);
      const observed = inspectProjectOnboardingV3({ runner: "codex",
        rootDir: path,
        intent: "dispatch",
        deps: {
          ...fakeDeps,
          observeCodexOnboardingCapabilities: () => repository,
          readdirSync: () => { throw new Error("later repository/source stage must not run"); },
        },
      });
      assert.equal(observed.status, aggregateStatus, componentStatus);
      assert.deepEqual(observed.repository, repository, componentStatus);
      assert.equal(observed.diagnostics.length, 1, componentStatus);
      assert.equal(observed.diagnostics[0].code, diagnosticCode, componentStatus);
      if (componentStatus === "session-capability-unavailable") {
        assertSingleLineAction(observed.nextAction, {
          kind: "command",
          executable: "node",
          argv: [SESSION_CAPABILITY_DIAGNOSE_SCRIPT, "--repo", path],
          mutation: true,
          requiresConfirmation: false,
          expected: {
            schema: "pipeline.session-capability-diagnosis.v1",
            statuses: ["ready", "unavailable", "precondition-unavailable"],
          },
        });
      } else {
        assert.equal(observed.nextAction, null, componentStatus);
      }
      assert.deepEqual(observed.continuity, {
        status: "unavailable",
        stateSha256: null,
        handoverSha256: null,
        historySha256: null,
      }, componentStatus);
      assert.deepEqual(observed.runtime, {
        status: "not-observed",
        sourceSha256: null,
        targetsSha256: null,
        barrierSha256: null,
        readbackSha256: null,
      }, componentStatus);
    }
    const roRepo = repositoryCapability("control-path-read-only");
    const codexRo = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "onboarding", deps: { ...fakeDeps, observeCodexOnboardingCapabilities: () => roRepo } });
    assert.match(codexRo.diagnostics[0].guidance, /sandbox_permissions:\s*"require_escalated"/u);
    const claudeRo = inspectProjectOnboardingV3({ runner: "claude", rootDir: path, intent: "onboarding", deps: { ...fakeDeps, observeCodexOnboardingCapabilities: () => roRepo } });
    assert.doesNotMatch(claudeRo.diagnostics[0].guidance, /require_escalated/u);

    const partialRoot = spacedRoot();
    try {
      writeFileSync(join(partialRoot, "README.md"), "existing\n");
      mkdirSync(join(partialRoot, ".codex"));
      const hostNullGit = { ...repositoryCapability("host-managed", "onboarding"), gitVersion: null };
      const codexPartialNull = inspectProjectOnboardingV3({ runner: "codex", rootDir: partialRoot, intent: "onboarding", deps: { ...fakeDeps, observeCodexOnboardingCapabilities: () => hostNullGit } });
      assert.equal(codexPartialNull.status, "partial");
      assert.equal(codexPartialNull.diagnostics[0].code, "partial_authority");
      assert.match(codexPartialNull.diagnostics[0].guidance, /sandbox_permissions:\s*"require_escalated"/u);

      const claudePartialNull = inspectProjectOnboardingV3({ runner: "claude", rootDir: partialRoot, intent: "onboarding", deps: { ...fakeDeps, observeCodexOnboardingCapabilities: () => hostNullGit } });
      assert.equal(claudePartialNull.status, "partial");
      assert.doesNotMatch(claudePartialNull.diagnostics[0].guidance, /require_escalated/u);

      const gitDir = join(partialRoot, ".git");
      mkdirSync(gitDir);
      chmodSync(gitDir, 0o555);
      const hostWithGit = { ...repositoryCapability("host-managed", "onboarding"), gitVersion: "git version 2.43.0" };
      const codexPartialRoGit = inspectProjectOnboardingV3({ runner: "codex", rootDir: partialRoot, intent: "onboarding", deps: { ...fakeDeps, observeCodexOnboardingCapabilities: () => hostWithGit } });
      assert.equal(codexPartialRoGit.status, "partial");
      assert.match(codexPartialRoGit.diagnostics[0].guidance, /sandbox_permissions:\s*"require_escalated"/u);
    } finally {
      try { chmodSync(join(partialRoot, ".git"), 0o755); } catch {}
      dispose(partialRoot);
    }
  } finally { dispose(path); }
});

test("session capability failure phase is optional, closed, and retained only for its matching failure", () => {
  const path = spacedRoot();
  try {
    const phased = { ...repositoryCapability("session-capability-unavailable"), sessionCapabilityFailurePhase: "descriptor-retirement" };
    const observed = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps: {
      ...fakeDeps,
      observeCodexOnboardingCapabilities: () => phased,
    } });
    assert.equal(observed.status, "session-capability-unavailable");
    assert.deepEqual(observed.repository, phased);
    const invalid = { ...phased, sessionCapabilityFailurePhase: "raw-error-must-not-escape" };
    const invalidObserved = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps: {
      ...fakeDeps,
      observeCodexOnboardingCapabilities: () => invalid,
    } });
    assert.equal(invalidObserved.status, "repository-observation-unavailable");
    assert.equal(Object.hasOwn(invalidObserved.repository, "sessionCapabilityFailurePhase"), false);
    const nonSession = { ...repositoryCapability("worktree-capability-unavailable"), sessionCapabilityFailurePhase: "descriptor-retirement" };
    const nonSessionObserved = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps: {
      ...fakeDeps,
      observeCodexOnboardingCapabilities: () => nonSession,
    } });
    assert.equal(nonSessionObserved.status, "repository-observation-unavailable");
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test("host-managed session and dispatch map to repository-mode-unsupported before later stages", () => {
  for (const intent of ["session", "dispatch"]) {
    const path = spacedRoot();
    try {
      const repository = repositoryCapability("host-managed", intent);
      const observed = inspectProjectOnboardingV3({ runner: "codex",
        rootDir: path,
        intent,
        deps: {
          ...fakeDeps,
          observeCodexOnboardingCapabilities: () => repository,
          readdirSync: () => { throw new Error("later repository/source stage must not run"); },
        },
      });
      assert.equal(observed.status, "repository-mode-unsupported", intent);
      assert.deepEqual(observed.repository, repository, intent);
      assert.equal(observed.diagnostics[0].code, "repository_mode_unsupported", intent);
      assert.equal(observed.nextAction, null, intent);
    } finally { dispose(path); }
  }
});

test("host-bound dispatch smoke observes and rolls back real session/worktree capability in a spaced root", () => {
  const path = spacedRoot();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    writeFileSync(join(path, "README.md"), "host-bound integration smoke\n");
    hostGit(path, ["add", "README.md"]);
    hostGit(path, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "fixture"]);
    const refsBefore = hostGit(path, ["for-each-ref", "--format=%(refname)%00%(objectname)"]);
    const worktreesBefore = hostGit(path, ["worktree", "list", "--porcelain", "-z"]);
    const observed = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "dispatch" });
    assert.equal(observed.status, "adoption-required");
    assert.equal(observed.repository.status, "local-valid-writable");
    assert.equal(observed.repository.mode, "local");
    assert.equal(observed.repository.initializesGit, false);
    assert.equal(observed.repository.rootWritable, "passed");
    assert.equal(observed.repository.sessionCapability, "passed");
    assert.equal(observed.repository.worktreeCapability, "passed");
    assert.match(observed.repository.gitVersion, /^\d+\.\d+\.\d+/u);
    assert.equal(hostGit(path, ["for-each-ref", "--format=%(refname)%00%(objectname)"]), refsBefore);
    assert.equal(hostGit(path, ["worktree", "list", "--porcelain", "-z"]), worktreesBefore);
    assert.equal(existsSync(join(path, "branch")), false);
    assert.equal(existsSync(join(path, ".git", "agent-pipeline")), false);
  } finally { dispose(path); }
});

test("App Server is observed only on the ready path and exactly once for required intents", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);

    let onboardingCalls = 0;
    const onboarding = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "onboarding",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer() {
          onboardingCalls += 1;
          throw new Error("onboarding must not request App Server");
        },
      },
    });
    assert.equal(onboarding.status, "ready");
    assert.deepEqual(onboarding.appServer, { required: false, status: "not-requested", code: null });
    assert.equal(onboardingCalls, 0);

    for (const intent of ["bootstrap", "session", "dispatch"]) {
      let calls = 0;
      const observed = inspectProjectOnboardingV3({ runner: "codex",
        rootDir: path,
        intent,
        deps: {
          ...fakeDeps,
          observeOnboardingAppServer(options) {
            calls += 1;
            assert.deepEqual(options, { intent });
            return { required: true, status: "running", code: "CAS-READY" };
          },
        },
      });
      assert.equal(observed.status, "ready", intent);
      assert.deepEqual(observed.appServer, { required: true, status: "running", code: "CAS-READY" }, intent);
      assert.equal(calls, 1, intent);
    }
  } finally { dispose(path); }
});

test("runtime-current bootstrap exposes cleanup recovery before App Server or session start", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const humanRecoveryAction = {
      kind: "command",
      executable: "node",
      argv: [SESSION_CLEANUP_SCRIPT, "plan-human-recovery", "--repo", path],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.session-cleanup-human-recovery-plan.v1",
        statuses: ["decision-required"],
      },
    };
    // Per the PO's explicit 2026-08-18 decision (backlog item
    // pipeline.self-healing-local-cleanup-recovery), a "ready" typed plan is
    // now auto-applied rather than surfaced as a selection question.
    // Ordering (cleanup recovery precedes App Server) is proven here through
    // the apply-failure fallback: `observeOnboardingAppServer` throws if it
    // is ever reached, and it never is, because the auto-apply attempt
    // itself fails first and returns "partial" with the human recovery
    // action -- never the raw apply command.
    const observed = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "session",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer() {
          throw new Error("cleanup recovery must precede App Server observation");
        },
        planSessionCleanupRecovery({ rootDir, scriptPath }) {
          assert.equal(rootDir, path);
          assert.equal(scriptPath.endsWith("/scripts/session-cleanup.mjs"), true);
          return {
            schema: "pipeline.session-cleanup-recovery-plan.v1",
            status: "ready",
            recovery: "retire-orphans",
            planSha256: "a".repeat(64),
          };
        },
        applySessionCleanupRecovery({ rootDir, expectedPlanSha256, activate, scriptPath }) {
          assert.equal(rootDir, path);
          assert.equal(expectedPlanSha256, "a".repeat(64));
          assert.equal(activate, true);
          assert.equal(scriptPath.endsWith("/scripts/session-cleanup.mjs"), true);
          throw new Error("simulated apply failure -- plan digest did not hold");
        },
      },
    });
    assert.equal(observed.status, "partial");
    assert.equal(observed.runtime.status, "readback-current");
    assert.deepEqual(observed.nextAction, humanRecoveryAction);
    assertDiagnostic(observed, "cleanup_recovery_apply_failed");

    // A "ready" plan whose auto-apply SUCCEEDS never surfaces any next
    // action or diagnostic at all -- it converges silently, at most a
    // completion note in the diagnostics, and the flow proceeds straight to
    // App Server exactly like "not-needed" -- never a selection question.
    let readyApplyCalls = 0;
    let readyAppServerCalls = 0;
    const readyAndApplied = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "session",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer(options) {
          readyAppServerCalls += 1;
          return fakeAppServer(options);
        },
        planSessionCleanupRecovery() {
          return {
            schema: "pipeline.session-cleanup-recovery-plan.v1",
            status: "ready",
            recovery: "retire-orphans",
            planSha256: "b".repeat(64),
          };
        },
        applySessionCleanupRecovery({ expectedPlanSha256, activate }) {
          readyApplyCalls += 1;
          assert.equal(expectedPlanSha256, "b".repeat(64));
          assert.equal(activate, true);
          return {
            schema: "pipeline.session-cleanup-recovery-apply.v1",
            status: "retired",
            root: path,
            planSha256: "b".repeat(64),
          };
        },
      },
    });
    assert.equal(readyApplyCalls, 1);
    assert.equal(readyAppServerCalls, 1);
    assert.equal(readyAndApplied.status, "ready");
    assertPlanLifecycleInspectAction(readyAndApplied.nextAction);

    // D48 / AC-160: an apply that is refused ONLY because no session-power-controlled
    // invocation is bound (typed code + reason, never message text) defers the recovery
    // instead of ending the onboarding partial; every other apply failure stays partial.
    let deferredAppServerCalls = 0;
    const inspectWithApplyError = (error) => inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "session",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer(options) {
          deferredAppServerCalls += 1;
          return fakeAppServer(options);
        },
        planSessionCleanupRecovery() {
          return {
            schema: "pipeline.session-cleanup-recovery-plan.v1",
            status: "ready",
            recovery: "bind-orphan",
            planSha256: "c".repeat(64),
          };
        },
        applySessionCleanupRecovery() { throw error; },
      },
    });
    const unboundMessage = "continuity current invocation required before binding";
    const deferred = inspectWithApplyError(new KickoffError(
      "SDC-AUTHORITY-UNAVAILABLE", unboundMessage, { reason: "continuity-invocation-unbound" },
    ));
    assert.equal(deferred.status, "ready");
    assert.equal(deferredAppServerCalls, 1);
    assertPlanLifecycleInspectAction(deferred.nextAction);
    assert.equal(deferred.diagnostics.length, 1);
    assert.deepEqual(Object.keys(deferred.diagnostics[0]).sort(), ["code", "guidance", "message", "path", "severity"]);
    assert.equal(deferred.diagnostics[0].code, "cleanup_recovery_deferred");
    assert.equal(deferred.diagnostics[0].path, "$.authority.sessionCleanup");
    assert.equal(deferred.diagnostics[0].severity, "warning");
    assert.match(deferred.diagnostics[0].message, /next session-power-controlled invocation/u);
    assert.match(deferred.diagnostics[0].message, /governed dispatch does not need it/u);
    // Producer-to-gate contract (2026-10-30, live in a consumer): the ready gate must admit this exact producer result.
    // Each side passed alone with hand-built fixtures, while every governed write stayed locked as PORG-INVALID-OBSERVATION.
    assert.equal(requireProjectOnboardingReady({ rootDir: path, intent: "session", runner: "codex", inspect: () => deferred }).status, "ready");
    for (const error of [
      new KickoffError("SDC-AUTHORITY-UNAVAILABLE", unboundMessage, { reason: "another-reason" }),
      new KickoffError("SDC-AUTHORITY-UNAVAILABLE", unboundMessage),
      new KickoffError("SDC-AUTHORITY-CAS", unboundMessage, { reason: "continuity-invocation-unbound" }),
      Object.assign(new Error(unboundMessage), { code: "SDC-AUTHORITY-UNAVAILABLE" }),
    ]) {
      const kept = inspectWithApplyError(error);
      assert.equal(kept.status, "partial");
      assert.deepEqual(kept.nextAction, humanRecoveryAction);
      assertDiagnostic(kept, "cleanup_recovery_apply_failed");
    }
    const typedKept = inspectWithApplyError(new SessionCleanupRecoveryError("WT-SESSION-RECOVERY-READBACK", "typed readback failure"));
    assert.equal(typedKept.status, "partial");
    assert.deepEqual(typedKept.nextAction, humanRecoveryAction);
    assertDiagnostic(typedKept, "WT-SESSION-RECOVERY-READBACK");

    // RF2B (ALFRED-RF2B-20261004): the retained-binding rule is MONOTONE. It used
    // to key off a descriptor COUNT, so two residues locked LESS than one. Now
    // only whether EVERY active descriptor is a foreign zero-authority orphan
    // (the RF2A archive tier's own eligibility) decides: that is a ready result
    // carrying one typed `cleanup_residue_foreign` warning; anything else --
    // authority, the requester's own descriptor, a mix -- blocks as one did.
    let activeSessionAppServerCalls = 0;
    const orphanCandidate = (sessionId, digestChar) => {
      const descriptorSha256 = digestChar.repeat(64);
      return {
        sessionId,
        descriptorSha256,
        ownerStatus: "unavailable",
        bindingState: "bound-to-descriptor",
        resume: false,
        action: {
          kind: "command",
          executable: "node",
          argv: [SESSION_CLEANUP_SCRIPT, "archive-orphan", "--repo", path, "--session-descriptor", sessionId, "--expected-descriptor-sha256", descriptorSha256, "--by", "<operator>", "--reason", "<reason>"],
          mutation: true,
          requiresConfirmation: false,
          requiresInput: ["--by", "--reason"],
          executionBoundary: "local-process",
          expected: { schema: "pipeline.session-orphan-archive-apply.v1", statuses: ["archived", "already-archived"] },
        },
      };
    };
    const offerOf = (candidates, refusals = []) => ({
      schema: "pipeline.session-orphan-archive-plan.v1",
      status: candidates.length === 0 ? "none-eligible" : "ready",
      root: path,
      mutation: false,
      candidates,
      refusals,
    });
    const retainedBindingDeps = (offer) => ({
      ...fakeDeps,
      observeOnboardingAppServer(options) {
        activeSessionAppServerCalls += 1;
        return fakeAppServer(options);
      },
      planSessionCleanupRecovery() {
        return { schema: "pipeline.session-cleanup-recovery-plan.v1", status: "cleanup-required" };
      },
      planOrphanDescriptorArchive() { return offer; },
    });
    const sessionInspect = (offer) => inspectProjectOnboardingV3({
      runner: "codex", rootDir: path, intent: "session", deps: retainedBindingDeps(offer),
    });

    const foreignOne = sessionInspect(offerOf([orphanCandidate("foreign-1", "a")]));
    assert.equal(foreignOne.status, "ready");
    assertPlanLifecycleInspectAction(foreignOne.nextAction);
    assert.equal(activeSessionAppServerCalls, 1);
    assert.equal(foreignOne.diagnostics.length, 1);
    const [foreignWarning] = foreignOne.diagnostics;
    assert.deepEqual(Object.keys(foreignWarning).sort(), [
      "archiveActions", "code", "guidance", "message", "nextAction", "path", "severity",
    ]);
    assert.equal(foreignWarning.code, "cleanup_residue_foreign");
    assert.equal(foreignWarning.severity, "warning");
    assert.equal(foreignWarning.nextAction.argv[1], "plan-archive-orphan");
    assert.equal(foreignWarning.nextAction.mutation, false);
    assert.equal(foreignWarning.archiveActions.length, 1);
    assert.equal(foreignWarning.archiveActions[0].argv[1], "archive-orphan");

    // Two foreign orphans: monotone -- still ready, one warning, both actions.
    const foreignTwo = sessionInspect(offerOf([orphanCandidate("foreign-1", "a"), orphanCandidate("foreign-2", "b")]));
    assert.equal(foreignTwo.status, "ready");
    assert.equal(foreignTwo.diagnostics.length, 1);
    assert.equal(foreignTwo.diagnostics[0].code, "cleanup_residue_foreign");
    assert.equal(foreignTwo.diagnostics[0].archiveActions.length, 2);

    // ALFRED-RDY2-20261005 -- ADAPTED (superseded rule). This block used to assert that an authority-bearing
    // foreign descriptor, and a mixed set containing one, keep blocking ("descriptors with resources keep
    // blocking", first cut RF2B). The PO decision "Readiness root fix" (2026-10-05) supersedes that: a FOREIGN
    // descriptor -- authority-bearing or not, alone or mixed -- only warns. What still blocks is the requester's
    // OWN descriptor (alone or mixed with foreign ones) and any state that cannot be observed. Ownership is
    // decided by classifyActiveSessionDescriptors, so the cases below inject its verdict through the same dep
    // the production path uses.
    const withResources = { sessionId: "has-resources", descriptorSha256: "c".repeat(64), code: "WT-ORPHAN-ARCHIVE-AUTHORITY" };
    const ownSession = { sessionId: "own", descriptorSha256: "d".repeat(64), code: "WT-ORPHAN-ARCHIVE-OWN-SESSION" };
    const descriptorOf = (sessionId, digitChar) => ({ sessionId, descriptorSha256: digitChar.repeat(64) });
    const sessionInspectClassified = (offer, classify) => inspectProjectOnboardingV3({
      runner: "codex", rootDir: path, intent: "session",
      deps: { ...retainedBindingDeps(offer), classifyActiveSessionDescriptors: classify },
    });
    for (const [offer, foreign] of [
      [offerOf([], [withResources]), [descriptorOf("has-resources", "c")]],
      [offerOf([orphanCandidate("foreign-1", "a")], [withResources]), [descriptorOf("foreign-1", "a"), descriptorOf("has-resources", "c")]],
    ]) {
      const warned = sessionInspectClassified(offer, () => ({ own: [], foreign }));
      assert.equal(warned.status, "ready");
      assert.equal(warned.diagnostics.length, 1);
      assert.equal(warned.diagnostics[0].code, "cleanup_residue_foreign");
      assert.equal(warned.diagnostics[0].severity, "warning");
    }
    for (const [offer, classify] of [
      [offerOf([], [ownSession]), () => ({ own: [descriptorOf("own", "d")], foreign: [] })],
      [offerOf([orphanCandidate("foreign-1", "a")], [ownSession]),
        () => ({ own: [descriptorOf("own", "d")], foreign: [descriptorOf("foreign-1", "a")] })],
      [{ ...offerOf([orphanCandidate("foreign-1", "a")]), observationCode: "WT-SESSION-OBSERVATION" },
        () => { throw new Error("descriptor inventory unobservable"); }],
    ]) {
      const blocked = sessionInspectClassified(offer, classify);
      assert.equal(blocked.status, "partial");
      assert.deepEqual(blocked.nextAction, humanRecoveryAction);
      assertDiagnostic(blocked, "cleanup_recovery_required");
    }
    assert.equal(activeSessionAppServerCalls, 4);

    const unavailable = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "bootstrap",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer() {
          throw new Error("unavailable cleanup recovery must precede App Server observation");
        },
        planSessionCleanupRecovery() {
          return {
            schema: "pipeline.session-cleanup-recovery-plan.v1",
            status: "orphan-recovery-unavailable",
            activeDescriptorCount: 2,
          };
        },
      },
    });
    assert.equal(unavailable.status, "partial");
    assert.deepEqual(unavailable.nextAction, humanRecoveryAction);
    assertDiagnostic(unavailable, "cleanup_recovery_unavailable");

    const orphanReleaseAction = {
      kind: "command",
      executable: "node",
      argv: [SESSION_CLEANUP_SCRIPT, "release-orphan-binding", "--repo", path, "--by", "PO", "--reason", "release discarded binding"],
      mutation: true,
      requiresConfirmation: true,
    };
    const orphanRelease = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "bootstrap",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer() {
          throw new Error("orphan release recovery must precede App Server observation");
        },
        planSessionCleanupRecovery() {
          return {
            schema: "pipeline.session-cleanup-recovery-plan.v1",
            status: "orphan-cleanup-required",
            nextAction: orphanReleaseAction,
          };
        },
      },
    });
    assert.equal(orphanRelease.status, "partial");
    assert.deepEqual(orphanRelease.nextAction, orphanReleaseAction);
    assertDiagnostic(orphanRelease, "cleanup_recovery_required");

    const unobserved = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "bootstrap",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer() {
          throw new Error("failed cleanup observation must precede App Server observation");
        },
        planSessionCleanupRecovery() {
          throw new Error("private cleanup state unreadable");
        },
      },
    });
    assert.equal(unobserved.status, "partial");
    assert.deepEqual(unobserved.nextAction, humanRecoveryAction);
    assertDiagnostic(unobserved, "cleanup_recovery_observation_unavailable");
  } finally { dispose(path); }
});

// End-to-end proof of the same 2026-08-18 PO decision, driven through the
// REAL `planSessionCleanupRecovery`/`applySessionCleanupRecovery` wiring
// against a real Git repository -- not a mocked plan/apply pair. A single
// unbound active descriptor (bind-orphan) is repaired by the top-level
// bootstrap inspection itself, with no next action ever asking anyone to
// pick a recovery (never `requiresConfirmation:true` anywhere in the
// result), at most a completion note.
test("a real orphaned descriptor is repaired automatically through the top-level bootstrap inspection, never as a selection question", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    // The descriptor is created with ownerRuntime null because a live owner is
    // observable and is never offered the zero-authority archive
    // (WT-ORPHAN-ARCHIVE-OWNER-OBSERVABLE).
    const orphan = startSessionDescriptor(path, { sessionId: "session-e2e-bind-orphan", ownerRuntime: null });
    // Unset the suite-wide fakeDeps stub (which always reports "not-needed")
    // so this one test exercises the REAL cleanup-recovery module instead.
    const realCleanupDeps = { ...fakeDeps, planSessionCleanupRecovery: undefined };
    const observed = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "session",
      deps: realCleanupDeps,
    });
    assert.equal(JSON.stringify(observed).includes('"requiresConfirmation":true'), false);
    assert.deepEqual(listActiveSessionDescriptors(path), [
      { sessionId: orphan.sessionId, descriptorSha256: orphan.descriptorSha256 },
    ]);
    // QG-04 -- examiner ADAPTED (superseded rule), not weakened. This assertion used to require that
    // the bind-orphan repair BOUND the unbound descriptor during a `session` inspection.
    // ALFRED-RDY-20261005 (PO decision "Readiness root fix", 2026-10-05; 0b9af703a, see
    // foreignOrphanResidueWarning and partialCleanupRecoveryResultCore in project-onboarding-v3.mjs)
    // supersedes it: SESSION readiness depends only on the requesting session's own descriptor, and a
    // FOREIGN zero-authority residue is one typed `cleanup_residue_foreign` warning on a ready result
    // carrying its digest-bound archive action -- never a binding, never a selection question. This
    // fixture's descriptor is foreign by construction: startSessionDescriptor is given no ownerNonce, so
    // no requester nonce can match it, and it holds no manifest, resources or intents. The auto-apply of
    // a typed "ready" recovery plan keeps its own pin in the readiness case above (readyApplyCalls).
    // Assertions one and two above are unchanged.
    assert.equal(observed.status, "ready", JSON.stringify(observed.diagnostics));
    const foreignResidue = observed.diagnostics.filter((entry) => entry.code === "cleanup_residue_foreign");
    assert.equal(foreignResidue.length, 1, JSON.stringify(observed.diagnostics));
    assert.equal(foreignResidue[0].severity, "warning");
    // The action binds to the descriptor through its argv: the value after --session-descriptor is the
    // session id and the value after --expected-descriptor-sha256 is the descriptor digest.
    const archiveActions = foreignResidue[0].archiveActions;
    assert.equal(Array.isArray(archiveActions) && archiveActions.length, 1, JSON.stringify(archiveActions));
    const archiveArgv = archiveActions[0].argv;
    assert.equal(archiveArgv[archiveArgv.indexOf("--session-descriptor") + 1], orphan.sessionId,
      "the warning carries the digest-bound archive action for this very descriptor");
    assert.equal(archiveArgv[archiveArgv.indexOf("--expected-descriptor-sha256") + 1], orphan.descriptorSha256,
      "the warning carries the digest-bound archive action for this very descriptor");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: path }).sessionCleanup, null,
      "a foreign zero-authority residue is warned about, never bound by a session inspection");
  } finally { dispose(path); }
});

test("PRD/Spec drift exposes only the validated digest-bound PO rebind action", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const writer = PLUGIN_PIPELINE_STATE_SCRIPT;
    const planSha256 = "b".repeat(64);
    const plannedAt = "2026-07-29T09:00:00.000Z";
    const applyArgv = [
      writer,
      "po-authority-rebind-apply",
      "--plan-sha256",
      planSha256,
      "--updated-at",
      plannedAt,
      "--activate",
      "--runner",
      "antigravity",
    ];
    const diagnosticAction = {
      kind: "command",
      executable: process.execPath,
      argv: [writer, "po-authority-rebind-plan"],
      mutation: false,
      requiresConfirmation: false,
      expected: { schema: "pipeline.po-authority-rebind-plan.v1" },
    };
    const observed = inspectProjectOnboardingV3({ runner: "antigravity",
      rootDir: path,
      intent: "dispatch",
      deps: {
        ...fakeDeps,
        validatePoGateAuthorityForRepository() {
          return { ok: false, code: "PO-GATE-PRD-SPEC-MISMATCH" };
        },
        spawnSync(command, args, options) {
          if (command === process.execPath
            && JSON.stringify(args) === JSON.stringify([writer, "po-authority-rebind-plan"])) {
            assert.equal(options.cwd, path);
            assert.equal(options.shell, false);
            assert.equal(options.env.ANTIGRAVITY_AGENT, "1");
            assert.equal(options.env.CLAUDECODE, undefined);
            return {
              status: 0,
              stderr: "",
              stdout: JSON.stringify({
                schema: "pipeline.po-authority-rebind-plan.v1",
                root: path,
                plannedAt,
                planSha256,
                applyAction: {
                  executable: process.execPath,
                  argv: applyArgv,
                  mutation: true,
                  requiresConfirmation: true,
                  requiresHostBoundary: true,
                },
              }),
            };
          }
          return fakeGit(command, args, options);
        },
      },
    });
    assert.equal(observed.status, "partial");
    assertDiagnostic(observed, "po_authority_rebind_required");
    assertSingleLineAction(observed.nextAction, {
      kind: "command",
      executable: process.execPath,
      argv: applyArgv,
      mutation: true,
      requiresConfirmation: true,
      expected: {
        schema: "pipeline.po-authority-rebind-apply.v1",
        statuses: ["applied"],
      },
    });

    const invalidPlan = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "dispatch",
      deps: {
        ...fakeDeps,
        validatePoGateAuthorityForRepository() {
          return { ok: false, code: "PO-GATE-PRD-SPEC-MISMATCH" };
        },
        spawnSync(command, args, options) {
          if (command === process.execPath) {
            return { status: 0, stderr: "", stdout: JSON.stringify({
              schema: "pipeline.po-authority-rebind-plan.v1",
              root: path,
              plannedAt,
              planSha256,
              applyAction: {
                executable: process.execPath,
                argv: [...applyArgv, "--unexpected"],
                mutation: true,
                requiresConfirmation: true,
                requiresHostBoundary: true,
              },
            }) };
          }
          return fakeGit(command, args, options);
        },
      },
    });
    assert.equal(invalidPlan.status, "partial");
    assertSingleLineAction(invalidPlan.nextAction, diagnosticAction);
    assertDiagnostic(invalidPlan, "po_authority_rebind_planner_plan_invalid");

    const rejectedPlan = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "dispatch",
      deps: {
        ...fakeDeps,
        validatePoGateAuthorityForRepository() {
          return { ok: false, code: "PO-GATE-PRD-SPEC-MISMATCH" };
        },
        spawnSync(command, args, options) {
          if (command === process.execPath
            && JSON.stringify(args) === JSON.stringify([writer, "po-authority-rebind-plan"])) {
            assert.equal(options.cwd, path);
            return { status: 2, stderr: "closed preimage mismatch\n", stdout: "" };
          }
          return fakeGit(command, args, options);
        },
      },
    });
    assert.equal(rejectedPlan.status, "partial");
    // backlog: 2026-08-08-the-guard-refuses-the-recovery-the-inspection-prescribes.md
    // (C1, AC-6 branch b). The planner was already run, as part of this same
    // inspection, and rejected; re-offering the identical command as a
    // `nextAction` would prescribe a route already proven to refuse. No action
    // is returned for this exact diagnostic.
    assert.equal(rejectedPlan.nextAction, null);
    assertDiagnostic(rejectedPlan, "po_authority_rebind_planner_rejected");
  } finally { dispose(path); }
});

test("unapproved kickoff state has no PO authority to rebind", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const deps = { ...fakeDeps };
    delete deps.observePersistedPoAuthority;
    const observed = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps });
    assert.equal(observed.status, "ready", JSON.stringify(observed.diagnostics));
    assertPlanLifecycleInspectAction(observed.nextAction);
    assert.equal(observed.diagnostics.length, 0);
    const statePath = join(path, "project/pipeline-state.json");
    const malformedApproved = JSON.parse(readFileSync(statePath, "utf8"));
    malformedApproved.planApproved = true;
    writeFileSync(statePath, `${JSON.stringify(malformedApproved, null, 2)}\n`);
    const rejected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps });
    assert.equal(rejected.status, "partial");
  } finally { dispose(path); }
});

test("V4 exposes only the read-only completed-cleanup recovery planner while authority is nonportable", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const statePath = join(path, "project/pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.continuity.runtime.sessionCleanup = {
      sessionId: "session-legacy-closed",
      descriptorSha256: "a".repeat(64),
    };
    writeFileSync(statePath, `${JSON.stringify(state)}\n`);
    const observed = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "session",
      deps: {
        ...fakeDeps,
        planProjectAuthoritySessionCleanupRecovery() {
          return {
            schema: "pipeline.project-authority-recovery.v1",
            status: "ready",
            operation: "sanitize-completed-session-cleanup",
            targets: [{ path: "project/pipeline-state.json" }],
          };
        },
      },
    });
    assert.equal(observed.status, "invalid");
    assertDiagnostic(observed, "project_authority_invalid");
    assertSingleLineAction(observed.nextAction, {
      kind: "command",
      executable: "node",
      argv: [PROJECT_AUTHORITY_MIGRATION_SCRIPT, "recover", "--root", path],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-authority-recovery.v1",
        statuses: ["ready", "none", "recovery-unavailable", "recovery-required"],
      },
    });
  } finally { dispose(path); }
});

test("completed legacy cleanup recovery returns session V4 to ready after exact apply", () => {
  const path = root();
  try {
    hostGit(path, ["init", "-q"]);
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const descriptor = startSessionDescriptor(path, { sessionId: "session-v4-legacy-closed" });
    assert.equal(cleanupSession(path, {
      sessionId: descriptor.sessionId, ownerNonce: descriptor.ownerNonce,
    }, { allowAbsent: true }).ok, true);
    retireSessionDescriptor(path, {
      sessionId: descriptor.sessionId, ownerNonce: descriptor.ownerNonce, descriptorSha256: descriptor.descriptorSha256,
    });
    const statePath = join(path, "project/pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.continuity.runtime.sessionCleanup = {
      sessionId: descriptor.sessionId,
      descriptorSha256: descriptor.descriptorSha256,
    };
    writeFileSync(statePath, `${JSON.stringify(state)}\n`);
    const blocked = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps: fakeDeps });
    assert.equal(blocked.status, "invalid");
    assertSingleLineAction(blocked.nextAction, {
      kind: "command",
      executable: "node",
      argv: [PROJECT_AUTHORITY_MIGRATION_SCRIPT, "recover", "--root", path],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-authority-recovery.v1",
        statuses: ["ready", "none", "recovery-unavailable", "recovery-required"],
      },
    });
    const plan = planProjectAuthoritySessionCleanupRecovery({ rootDir: path });
    assert.equal(plan.status, "ready");
    assert.equal(applyProjectAuthoritySessionCleanupRecovery(plan, { rootDir: path, activate: true }).status, "recovered");
    const ready = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps: fakeDeps });
    assert.equal(ready.status, "ready", JSON.stringify(ready.diagnostics));
    assertPlanLifecycleInspectAction(ready.nextAction);
  } finally { dispose(path); }
});

test("active historical cleanup binding exposes privatization and returns V4 to ready after confirmed apply", () => {
  const path = root();
  let output = "";
  const invokeCleanup = (args, dependencies = {}) => {
    output = "";
    const status = sessionCleanupCli(args, {}, {
      ...dependencies,
      writeFn(value) { output += value; },
    });
    assert.equal(status, 0);
    return JSON.parse(output);
  };
  try {
    hostGit(path, ["init", "-q"]);
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const descriptor = startSessionDescriptor(path, {
      sessionId: "session-v4-active-private",
      ownerNonce: "session-v4-active-private-owner",
    });
    const statePath = join(path, "project/pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.continuity.runtime.sessionCleanup = {
      sessionId: descriptor.sessionId,
      descriptorSha256: descriptor.descriptorSha256,
    };
    writeFileSync(statePath, `${JSON.stringify(state)}\n`);

    const blocked = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "session",
      deps: fakeDeps,
    });
    assert.equal(blocked.status, "invalid");
    assertSingleLineAction(blocked.nextAction, {
      kind: "command",
      executable: "node",
      argv: [SESSION_CLEANUP_SCRIPT, "plan-privatization", "--repo", path],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.session-cleanup-privatization-plan.v1",
        statuses: ["ready", "noop"],
      },
    });

    const plan = invokeCleanup(["plan-privatization", "--repo", path]);
    assert.equal(plan.status, "ready");
    assert.match(plan.planSha256, /^[a-f0-9]{64}$/u);
    assert.equal(JSON.stringify(plan).includes(descriptor.sessionId), false);
    assert.equal(JSON.stringify(plan).includes(descriptor.descriptorSha256), false);
    const applied = invokeCleanup(plan.applyAction.argv.slice(1));
    assert.equal(applied.status, "applied");
    const portable = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(portable.continuity.runtime.sessionCleanup, null);
    assert.deepEqual(readOnboardingSessionCleanupBinding({ rootDir: path }).sessionCleanup, {
      sessionId: descriptor.sessionId,
      descriptorSha256: descriptor.descriptorSha256,
    });
    const ready = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "session",
      deps: fakeDeps,
    });
    assert.equal(ready.status, "ready", JSON.stringify(ready.diagnostics));
    const reused = invokeCleanup(["start", "--repo", path], {
      requireProjectOnboardingReadyFn() {
        return {
          schema: "pipeline.project-onboarding-ready-gate.v1",
          status: "ready",
          intent: "session",
        };
      },
    });
    assert.equal(reused.code, "WT-SESSION-REUSED");
    assert.equal(reused.sessionId, descriptor.sessionId);
    assert.equal(reused.descriptorSha256, descriptor.descriptorSha256);
  } finally { dispose(path); }
});

test("nonportable cleanup authority keeps a null nextAction when privatization is unavailable", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const statePath = join(path, "project/pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.continuity.runtime.sessionCleanup = {
      sessionId: "session-without-descriptor",
      descriptorSha256: "b".repeat(64),
    };
    writeFileSync(statePath, `${JSON.stringify(state)}\n`);
    for (const privatization of [
      () => { throw new Error("malformed cleanup binding"); },
      () => ({ schema: "pipeline.session-cleanup-privatization-plan.v1", status: "unavailable" }),
    ]) {
      const observed = inspectProjectOnboardingV3({ runner: "codex",
        rootDir: path,
        intent: "session",
        deps: {
          ...fakeDeps,
          planProjectAuthoritySessionCleanupRecovery() {
            return { schema: "pipeline.project-authority-recovery.v1", status: "recovery-unavailable" };
          },
          planOnboardingSessionCleanupPrivatization: privatization,
        },
      });
      assert.equal(observed.status, "invalid");
      assert.equal(observed.nextAction, null);
    }
  } finally { dispose(path); }
});

test("exact revoke-plan v2 postimage keeps repeated PRD and Spec design edits writable", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const statePath = join(path, "project/pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    const planPath = state.activeFeature.planPath;
    const planSha256 = sha256(readFileSync(join(path, planPath)));
    const specPath = planPath.replace(/-prd\.md$/u, "-spec.md");
    const specSha256 = sha256(readFileSync(join(path, specPath)));
    const revokedAt = "2026-07-30T20:51:44.348Z";
    state.continuity.authority.prd = { path: planPath, sha256: planSha256 };
    state.continuity.authority.spec = { path: specPath, sha256: specSha256 };
    state.planApproved = false;
    state.updatedAt = revokedAt;
    state.planApproval = {
      schema: "pipeline.plan-approval.v2",
      approvedBy: "PO",
      approvedAt: "2026-07-29T06:42:02.837Z",
      specBoundBy: "PO",
      specBoundAt: "2026-07-29T17:35:13.045Z",
      poGateAuthority: {
        schema: "pipeline.po-gate-authority.v2",
        humanFacing: "en",
        sourceSha256: "a".repeat(64),
        runtimeSha256: "b".repeat(64),
        receiptSha256: "c".repeat(64),
        repositoryFingerprint: "d".repeat(64),
        planPath,
        planSha256,
        specPath,
        specSha256,
      },
    };
    state.planRevocation = {
      schema: "pipeline.plan-revocation.v2",
      planPath,
      planSha256,
      specPath,
      specSha256,
      revokedBy: "PO",
      revokedAt,
    };
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
    const deps = { ...fakeDeps };
    delete deps.observePersistedPoAuthority;
    const observed = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps });
    assert.equal(observed.status, "ready", JSON.stringify(observed.diagnostics));
    assertPlanLifecycleInspectAction(observed.nextAction);
    assert.deepEqual(observed.diagnostics, []);

    writeFileSync(join(path, planPath), `${readFileSync(join(path, planPath), "utf8")}\nFirst revised product decision.\n`);
    const afterPrdEdit = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps });
    assert.equal(afterPrdEdit.status, "ready", JSON.stringify(afterPrdEdit.diagnostics));
    writeFileSync(join(path, specPath), `${readFileSync(join(path, specPath), "utf8")}\nFirst revised technical contract.\n`);
    writeFileSync(join(path, planPath), `${readFileSync(join(path, planPath), "utf8")}\nSecond revised product decision.\n`);
    const afterRepeatedEdits = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps });
    assert.equal(afterRepeatedEdits.status, "ready", JSON.stringify(afterRepeatedEdits.diagnostics));
    assertPlanLifecycleInspectAction(afterRepeatedEdits.nextAction);

    state.planRevocation.specSha256 = "e".repeat(64);
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
    const rejected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps });
    assert.equal(rejected.status, "partial");
    assertDiagnostic(rejected, "po_authority_rebind_unavailable");
  } finally { dispose(path); }
});

test("general PRD/Spec drift exposes the same neutral read-only decision plan for all intents", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const writer = PLUGIN_PIPELINE_STATE_SCRIPT;
    const planSha256 = "c".repeat(64);
    const plannedAt = "2026-07-29T10:00:00.000Z";
    const selectionArgv = [
      writer,
      "po-authority-decision-select",
      "--plan-sha256",
      planSha256,
      "--planned-at",
      plannedAt,
      "--selection",
      "spec",
      "--runner",
      "claude",
    ];
    const deps = {
      ...fakeDeps,
      validatePoGateAuthorityForRepository() {
        return { ok: false, code: "PO-GATE-PRD-SPEC-MISMATCH" };
      },
      spawnSync(command, args, options) {
        if (command === process.execPath
          && JSON.stringify(args) === JSON.stringify([writer, "po-authority-rebind-plan"])) {
          return { status: 2, stderr: "narrow shape unavailable", stdout: "" };
        }
        if (command === process.execPath
          && JSON.stringify(args) === JSON.stringify([writer, "po-authority-decision-plan"])) {
          assert.equal(options.cwd, path);
          assert.equal(options.env.CLAUDECODE, "1");
          assert.equal(options.env.ANTIGRAVITY_AGENT, undefined);
          return {
            status: 0,
            stderr: "",
            stdout: JSON.stringify({
              schema: "pipeline.po-authority-decision-plan.v1",
              status: "planned",
              root: path,
              plannedAt,
              planSha256,
              candidates: [
                { id: "prd", role: "product-requirements", path: "specs/prd.md", sha256: "d".repeat(64) },
                { id: "spec", role: "technical-specification", path: "specs/spec.md", sha256: "e".repeat(64) },
              ],
              selectionActions: [
                { selectedCandidate: "prd", status: "unavailable", code: "PO-DECISION-REFERENCED-SPEC-BYTES-UNAVAILABLE", mutation: false },
                {
                  selectedCandidate: "spec",
                  status: "available",
                  executable: process.execPath,
                  argv: selectionArgv,
                  mutation: false,
                  requiresConfirmation: true,
                },
              ],
            }),
          };
        }
        return fakeGit(command, args, options);
      },
    };
    for (const intent of ["bootstrap", "session", "dispatch"]) {
      const observed = inspectProjectOnboardingV3({ runner: "claude", rootDir: path, intent, deps });
      assert.equal(observed.status, "partial", intent);
      assertDiagnostic(observed, "po_authority_decision_required");
      assert.deepEqual(observed.nextAction, {
        kind: "command",
        executable: process.execPath,
        argv: [writer, "po-authority-decision-plan"],
        mutation: false,
        requiresConfirmation: false,
        expected: {
          schema: "pipeline.po-authority-decision-plan.v1",
          statuses: ["planned"],
        },
      });
    }
  } finally { dispose(path); }
});

test("runner-permission drift is repaired before a neutral PO authority decision, then exposes that decision again", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "Recover permissions before authority selection", fakeDeps, "ready", "codex");
    const writer = PLUGIN_PIPELINE_STATE_SCRIPT;
    const planSha256 = "7".repeat(64);
    const plannedAt = "2026-09-14T11:00:00.000Z";
    const selectionArgv = [
      writer, "po-authority-decision-select", "--plan-sha256", planSha256,
      "--planned-at", plannedAt, "--selection", "spec", "--runner", "codex",
    ];
    const exactEntries = expectedPipelineScriptsRunnerAllowlistEntries();
    writeFileSync(join(path, ".claude", "settings.local.json"), `${JSON.stringify({
      permissions: { allow: [exactEntries[0]] },
    }, null, 2)}\n`);
    const deps = {
      ...fakeDeps,
      validatePoGateAuthorityForRepository() {
        return { ok: false, code: "PO-GATE-PRD-SPEC-MISMATCH" };
      },
      spawnSync(command, args, options) {
        if (command === process.execPath
          && JSON.stringify(args) === JSON.stringify([writer, "po-authority-rebind-plan"])) {
          return { status: 2, stderr: "narrow shape unavailable", stdout: "" };
        }
        if (command === process.execPath
          && JSON.stringify(args) === JSON.stringify([writer, "po-authority-decision-plan"])) {
          assert.equal(options.cwd, path);
          return {
            status: 0,
            stderr: "",
            stdout: JSON.stringify({
              schema: "pipeline.po-authority-decision-plan.v1",
              status: "planned",
              root: path,
              plannedAt,
              planSha256,
              candidates: [
                { id: "prd", role: "product-requirements", path: "specs/prd.md", sha256: "d".repeat(64) },
                { id: "spec", role: "technical-specification", path: "specs/spec.md", sha256: "e".repeat(64) },
              ],
              selectionActions: [
                { selectedCandidate: "prd", status: "unavailable", code: "PO-DECISION-REFERENCED-SPEC-BYTES-UNAVAILABLE", mutation: false },
                {
                  selectedCandidate: "spec", status: "available", executable: process.execPath,
                  argv: selectionArgv, mutation: false, requiresConfirmation: true,
                },
              ],
            }),
          };
        }
        return fakeGit(command, args, options);
      },
    };

    const afterRepair = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "session", deps });
    assert.equal(afterRepair.status, "partial");
    assert.equal(afterRepair.runnerPermissions.status, "not-applicable");
    assertDiagnostic(afterRepair, "po_authority_decision_required");
    assert.deepEqual(afterRepair.nextAction?.argv, [writer, "po-authority-decision-plan"]);
  } finally { dispose(path); }
});

test("neutral PO decision apply requires all transactional V4 postimage readbacks to become ready", () => {
  const path = root();
  const profile = {
    schema: "pipeline.po-gate-authority-evidence.v1",
    humanFacing: "en",
    sourceSha256: "a".repeat(64),
    runtimeSha256: "b".repeat(64),
    receiptSha256: "c".repeat(64),
    repositoryFingerprint: "d".repeat(64),
  };
  const capture = (invoke) => {
    let stdout = ""; let stderr = "";
    const log = console.log; const error = console.error;
    console.log = (...values) => { stdout += `${values.join(" ")}\n`; };
    console.error = (...values) => { stderr += `${values.join(" ")}\n`; };
    try { return { exit: invoke(), stdout, stderr }; }
    finally { console.log = log; console.error = error; }
  };
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const featureDir = join(path, "specs", "nova-shaped");
    mkdirSync(featureDir, { recursive: true });
    const planPath = "specs/nova-shaped/prd_nova.md";
    const specPath = "specs/nova-shaped/spec.md";
    const oldSpecSha = sha256("# older Spec\n");
    writeFileSync(join(path, specPath), "# current Spec\n");
    const newSpecSha = sha256(readFileSync(join(path, specPath)));
    writeFileSync(join(path, planPath), `<!-- po-language: en -->\n<!-- technical-spec-sha256: ${newSpecSha} -->\n# Nova PRD\n\nReconciled scope.\n`);
    const planSha = sha256(readFileSync(join(path, planPath)));
    const continuity = {
      schema: "pipeline.continuity.v0", featureId: "nova-shaped", revision: 3,
      runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator" },
      authority: { prd: { path: planPath, sha256: planSha }, spec: { path: specPath, sha256: oldSpecSha }, result: null },
      queueHead: { packageId: "nova", actionId: "decision", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null },
      blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null,
      capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
    };
    writeFileSync(join(path, "project/pipeline-state.json"), `${JSON.stringify({
      schema: "pipeline.state.v0", activeFeature: { id: "nova-shaped", planPath, phase: "design" }, planApproved: true,
      planApproval: { schema: "pipeline.plan-approval.v2", approvedBy: "PO", approvedAt: "2026-07-26T14:08:37.500Z", specBoundBy: "PO", specBoundAt: "2026-07-26T14:08:37.500Z", poGateAuthority: { ...profile, schema: "pipeline.po-gate-authority.v2", planPath, planSha256: planSha, specPath, specSha256: oldSpecSha } },
      continuity, updatedAt: "2026-07-26T14:08:37.500Z",
    }, null, 2)}\n`);
    const authority = ({ expectedPlanSha256, expectedSpecSha256 }) => expectedSpecSha256 === newSpecSha
      ? { ok: true, value: { ...profile, schema: "pipeline.po-gate-authority.v2", planPath, planSha256: expectedPlanSha256, specPath, specSha256: newSpecSha } }
      : { ok: false, code: "PO-GATE-AUTHORITY-STALE" };
    const writerDeps = {
      dir: path, now: () => "2026-07-30T10:00:00.000Z", ownerNonce: () => "postimage-red-0001",
      env: { CLAUDECODE: "1" },
      poGateProfile: () => ({ ok: true, value: profile }), poGateAuthority: authority,
    };
    const plan = JSON.parse(capture(() => pipelineStateRun(["po-authority-decision-plan"], writerDeps)).stdout);
    const selectionAction = plan.selectionActions.find((action) => action.selectedCandidate === "spec");
    const selection = JSON.parse(capture(() => pipelineStateRun(selectionAction.argv.slice(1), writerDeps)).stdout);
    const beforePrd = readFileSync(join(path, planPath), "utf8");
    const beforeState = readFileSync(join(path, "project/pipeline-state.json"), "utf8");
    const readbacks = [];
    let postimageEvidence = null;
    const v4Inspection = ({ rootDir, intent, runner, deps: transactionDeps }) => {
      const result = inspectProjectOnboardingV3({ runner,
        rootDir,
        intent,
        deps: {
          ...fakeDeps,
          observePersistedPoAuthority: undefined,
          validatePoGateAuthorityForRepository: authority,
          ...transactionDeps,
        },
      });
      readbacks.push({ intent, runner, status: result.status, predicate: result.diagnostics?.[0]?.code ?? null });
      return result;
    };
    const applied = capture(() => pipelineStateRun(selection.applyAction.argv.slice(1), {
      ...writerDeps,
      v4Inspection,
      observeRebindPostimageEvidence: (evidence) => { postimageEvidence = evidence; },
    }));
    const exact = JSON.stringify(readbacks);
    assert.equal(applied.exit, 0, `decision postimage must be V4-ready; observed ${exact}; writer stderr: ${applied.stderr.trim()}`);
    assert.deepEqual(readbacks, [
      { intent: "bootstrap", runner: "claude", status: "ready", predicate: null },
      { intent: "session", runner: "claude", status: "ready", predicate: null },
      { intent: "dispatch", runner: "claude", status: "ready", predicate: null },
    ]);
    assert.deepEqual(
      postimageEvidence.predicates.v4Intents.map(({ intent, ok, status }) => ({ intent, ok, status })),
      [
        { intent: "bootstrap", ok: true, status: "ready" },
        { intent: "session", ok: true, status: "ready" },
        { intent: "dispatch", ok: true, status: "ready" },
      ],
    );
    assert.equal(Object.values(postimageEvidence.predicates).flat().every((predicate) => predicate.ok), true);
    assert.equal(readFileSync(join(path, planPath), "utf8"), beforePrd);
    assert.notEqual(readFileSync(join(path, "project/pipeline-state.json"), "utf8"), beforeState);
  } finally { dispose(path); }
});

test("V4 authority drift reopens the historical approval instead of rebinding it", () => {
  const path = root();
  const profile = {
    schema: "pipeline.po-gate-authority-evidence.v1", humanFacing: "en",
    sourceSha256: "a".repeat(64), runtimeSha256: "b".repeat(64), receiptSha256: "c".repeat(64), repositoryFingerprint: "d".repeat(64),
  };
  const capture = (invoke) => {
    let stdout = ""; const log = console.log;
    console.log = (...values) => { stdout += `${values.join(" ")}\n`; };
    try { return { exit: invoke(), stdout }; } finally { console.log = log; }
  };
  try {
    // The state-authority route requires a real Git work tree (WT-GIT-FAILED otherwise).
    hostGit(path, ["init", "--initial-branch=main"]);
    mkdirSync(join(path, "project"), { recursive: true });
    const featureDir = join(path, "specs", "v4-drift"); mkdirSync(featureDir, { recursive: true });
    const planPath = "specs/v4-drift/prd_v4.md"; const specPath = "specs/v4-drift/spec.md";
    const oldSpecSha = sha256("# prior Spec\n"); writeFileSync(join(path, specPath), "# changed Spec\n");
    const currentSpecSha = sha256(readFileSync(join(path, specPath)));
    writeFileSync(join(path, planPath), `<!-- po-language: en -->\n<!-- technical-spec-sha256: ${oldSpecSha} -->\n# V4 PRD\n`);
    const planSha = sha256(readFileSync(join(path, planPath)));
    const historicalAuthority = { ...profile, schema: "pipeline.po-gate-authority.v2", planPath, planSha256: planSha, specPath, specSha256: oldSpecSha };
    const submission = { schema: "pipeline.plan-submission.v1", featureId: "v4-drift", planPath, planSha256: planSha, specPath, specSha256: oldSpecSha, profile: "epic", profileSha256: "e".repeat(64), submittedBy: "Coordinator", submittedAt: "2026-08-02T09:00:00.000Z" };
    const continuity = { schema: "pipeline.continuity.v0", featureId: "v4-drift", revision: 3, runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator" }, authority: { prd: { path: planPath, sha256: planSha }, spec: { path: specPath, sha256: oldSpecSha }, result: null }, queueHead: { packageId: "v4", actionId: "review", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null }, blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null, capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" } };
    const approval = { schema: "pipeline.plan-approval.v4", approvedBy: "PO", approvedAt: "2026-08-02T09:05:00.000Z", submissionSha256: sha256(canonicalJson(submission)), profileSha256: submission.profileSha256, poGateAuthority: historicalAuthority, priorInvalidationSha256: null };
    assert.equal(validPlanSubmission(submission), true);
    assert.equal(validPreviousCurrentPlanApproval(approval), true);
    writeFileSync(join(path, "project/pipeline-state.json"), `${JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "v4-drift", planPath, phase: "implementation" }, planApproved: true, planSubmission: submission, planApproval: approval, continuity, updatedAt: "2026-08-02T09:06:00.000Z" }, null, 2)}\n`);
    const authority = ({ expectedPlanSha256, expectedSpecSha256 }) => expectedSpecSha256 === currentSpecSha
      ? { ok: true, value: { ...profile, schema: "pipeline.po-gate-authority.v2", planPath, planSha256: expectedPlanSha256, specPath, specSha256: currentSpecSha } }
      : { ok: false, code: "PO-GATE-AUTHORITY-STALE" };
    const writerDeps = {
      dir: path,
      now: () => "2026-08-02T10:00:00.000Z",
      ownerNonce: () => "v4-reopen-0001",
      env: { CLAUDECODE: "1" },
      poGateProfile: () => ({ ok: true, value: profile }),
      poGateAuthority: authority,
    };
    const result = capture(() => pipelineStateRun(["po-authority-decision-plan"], writerDeps));
    assert.equal(result.exit, 0);
    const plan = JSON.parse(result.stdout);
    const selectionAction = plan.selectionActions.find((action) => action.selectedCandidate === "spec");
    const selection = JSON.parse(capture(() => pipelineStateRun(selectionAction.argv.slice(1), writerDeps)).stdout);
    const observedRunners = [];
    const applied = capture(() => pipelineStateRun(selection.applyAction.argv.slice(1), {
      ...writerDeps,
      v4Inspection: ({ runner }) => { observedRunners.push(runner); return { status: "ready", diagnostics: [] }; },
    }));
    assert.equal(plan.status, "planned"); assert.equal(plan.transition.toPhase, "design");
    assert.equal(selection.selectedCandidate, "spec");
    assert.equal(applied.exit, 0, applied.stdout);
    assert.deepEqual(observedRunners, ["claude", "claude", "claude"]);
    assert.equal(plan.preimage.planApproval.schema, "pipeline.plan-approval.v4");
    const state = JSON.parse(readFileSync(join(path, "project/pipeline-state.json"), "utf8"));
    assert.equal(state.activeFeature.phase, "design");
    assert.equal(state.planApproved, false);
    assert.equal(state.planApproval.schema, "pipeline.plan-approval.v4");
    assert.equal(state.planApproval.poGateAuthority.specSha256, oldSpecSha);
    assert.equal(state.planInvalidation.reason, "reopen-design");
    assert.equal(state.continuity.revision, 4);
  } finally { dispose(path); }
});

test("coherent current documents with stale persisted authority require the same neutral decision for all intents", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const writer = PLUGIN_PIPELINE_STATE_SCRIPT;
    const planSha256 = "8".repeat(64);
    const plannedAt = "2026-07-29T10:30:00.000Z";
    const selectionArgv = [
      writer,
      "po-authority-decision-select",
      "--plan-sha256",
      planSha256,
      "--planned-at",
      plannedAt,
      "--selection",
      "spec",
      "--runner",
      "codex",
    ];
    let validatedExpected = 0;
    const deps = {
      ...fakeDeps,
      observePersistedPoAuthority() {
        return {
          status: "observed",
          planSha256: "1".repeat(64),
          specSha256: "2".repeat(64),
        };
      },
      validatePoGateAuthorityForRepository(options) {
        assert.equal(options.expectedPlanSha256, "1".repeat(64));
        assert.equal(options.expectedSpecSha256, "2".repeat(64));
        validatedExpected += 1;
        return { ok: false, code: "PO-GATE-PLAN-DIGEST-STALE" };
      },
      spawnSync(command, args, options) {
        if (command === process.execPath
          && JSON.stringify(args) === JSON.stringify([writer, "po-authority-decision-plan"])) {
          assert.equal(options.cwd, path);
          assert.equal(options.env.CODEX_SESSION_ID, "project-onboarding-driver");
          return {
            status: 0,
            stderr: "",
            stdout: JSON.stringify({
              schema: "pipeline.po-authority-decision-plan.v1",
              status: "planned",
              root: path,
              plannedAt,
              planSha256,
              candidates: [
                { id: "prd", role: "product-requirements", path: "specs/prd.md", sha256: "3".repeat(64) },
                { id: "spec", role: "technical-specification", path: "specs/spec.md", sha256: "4".repeat(64) },
              ],
              selectionActions: [
                { selectedCandidate: "prd", status: "unavailable", code: "PO-DECISION-REFERENCED-SPEC-BYTES-UNAVAILABLE", mutation: false },
                {
                  selectedCandidate: "spec",
                  status: "available",
                  executable: process.execPath,
                  argv: selectionArgv,
                  mutation: false,
                  requiresConfirmation: true,
                },
              ],
            }),
          };
        }
        return fakeGit(command, args, options);
      },
    };
    for (const intent of ["bootstrap", "session", "dispatch"]) {
      const observed = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent, deps });
      assert.equal(observed.status, "partial", intent);
      assertDiagnostic(observed, "po_authority_decision_required");
      assert.deepEqual(observed.nextAction?.argv, [writer, "po-authority-decision-plan"]);
    }
    assert.equal(validatedExpected, 3);
  } finally { dispose(path); }
});

test("required App-Server failures map to closed aggregates and exact bounded actions", () => {
  const path = root();
  const recover = {
    kind: "command",
    executable: "node",
    argv: [APP_SERVER_HEALTH_SCRIPT, "--recover"],
    mutation: true,
    requiresConfirmation: true,
    expected: {
      schema: "pipeline.codex-app-server-health.v1",
      statuses: ["ready", "unavailable", "stale"],
    },
  };
  const doctor = {
    kind: "command",
    executable: "node",
    argv: [APP_SERVER_HEALTH_SCRIPT, "--doctor"],
    mutation: false,
    requiresConfirmation: false,
    expected: {
      schema: "pipeline.codex-app-server-doctor.v1",
      statuses: ["completed", "failed"],
    },
  };
  const rows = [
    [
      { required: true, status: "execution-denied", code: "CAS-EXECUTION-UNAVAILABLE" },
      "app-server-execution-denied",
      null,
    ],
    [
      { required: true, status: "not-running", code: "CAS-DAEMON-UNREACHABLE" },
      "app-server-not-running",
      recover,
    ],
    [
      { required: true, status: "unavailable", code: "CAS-DAEMON-INVALID-OBSERVATION" },
      "app-server-unavailable",
      recover,
    ],
    [
      { required: true, status: "unavailable", code: "CAS-CODEX-UNAVAILABLE" },
      "app-server-unavailable",
      doctor,
    ],
    [
      { required: true, status: "unavailable", code: "CAS-FUTURE-UNKNOWN" },
      "app-server-unavailable",
      null,
    ],
  ];
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    for (const [component, aggregate, nextAction] of rows) {
      let calls = 0;
      const observed = inspectProjectOnboardingV3({ runner: "codex",
        rootDir: path,
        intent: "bootstrap",
        deps: {
          ...fakeDeps,
          observeOnboardingAppServer({ intent }) {
            calls += 1;
            assert.equal(intent, "bootstrap");
            return component;
          },
        },
      });
      assert.equal(observed.status, aggregate, component.code);
      assert.notEqual(observed.status, "ready", component.code);
      assert.deepEqual(observed.appServer, component, component.code);
      assert.deepEqual(observed.nextAction, nextAction, component.code);
      assertDiagnostic(observed, aggregate === "app-server-execution-denied"
        ? "app_server_execution_denied"
        : aggregate === "app-server-not-running"
          ? "app_server_not_running"
          : "app_server_unavailable");
      if (nextAction !== null) assertSingleLineAction(observed.nextAction, nextAction);
      assert.equal(calls, 1, component.code);
    }
  } finally { dispose(path); }
});

test("repository, source, and runtime gates precede every required App-Server observation", () => {
  const repositoryRoot = root(); const lifecycleRoot = root();
  let calls = 0;
  const neverObserve = {
    ...fakeDeps,
    observeOnboardingAppServer() {
      calls += 1;
      throw new Error("App Server must remain after every earlier gate");
    },
  };
  try {
    const repositoryFailure = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: repositoryRoot,
      intent: "dispatch",
      deps: neverObserve,
    });
    assert.equal(repositoryFailure.status, "repository-control-path-invalid");
    assert.equal(calls, 0);

    const missingSource = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: lifecycleRoot,
      intent: "bootstrap",
      deps: {
        ...neverObserve,
        observeCodexOnboardingCapabilities: () => repositoryCapability("local-valid-writable", "bootstrap"),
      },
    });
    assert.equal(missingSource.status, "portable-seed-required");
    assert.equal(calls, 0);

    const portable = planProjectOnboardingV3({ runner: "codex", rootDir: lifecycleRoot, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(portable, { rootDir: lifecycleRoot, activate: true, deps: fakeDeps }).status, "applied");
    const missingRuntime = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: lifecycleRoot,
      intent: "bootstrap",
      deps: neverObserve,
    });
    assert.equal(missingRuntime.status, "intake-required");
    assert.ok(missingRuntime.diagnostics.some(entry => entry.code === "first_restart_material_capture_required"));
    assert.equal(calls, 0);

    captureFirstRestartFixtureInput(lifecycleRoot, fakeDeps);
    const runtime = planProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: lifecycleRoot,
      deps: fakeDeps,
      operation: "runtime",
    });
    const digest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
    assert.equal(applyProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: lifecycleRoot,
      deps: fakeDeps,
      operation: "runtime",
      planSha256: digest,
      activate: true,
    }).status, "restart-required");
    const restartRequired = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: lifecycleRoot,
      intent: "bootstrap",
      deps: neverObserve,
    });
    assert.equal(restartRequired.status, "restart-required");
    assert.equal(calls, 0);
  } finally { dispose(repositoryRoot); dispose(lifecycleRoot); }
});

test("host-bound ready-path App-Server health smoke is read-only and typed", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    let calls = 0;
    const observed = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "bootstrap",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer(options) {
          calls += 1;
          return observeOnboardingAppServer(options);
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(observed.appServer.required, true);
    assert.ok(["ready", "app-server-execution-denied", "app-server-not-running", "app-server-unavailable"].includes(observed.status));
    assert.ok(["running", "execution-denied", "not-running", "unavailable"].includes(observed.appServer.status));
  } finally { dispose(path); }
});

test("a Claude Code session never observes the Codex App-Server and reports not-applicable", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    let calls = 0;
    const observed = inspectProjectOnboardingV3({
      rootDir: path,
      intent: "bootstrap",
      runner: "claude",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer(options) {
          calls += 1;
          return observeOnboardingAppServer(options);
        },
      },
    });
    assert.equal(calls, 0);
    assert.equal(observed.runner, "claude");
    assert.equal(observed.status, "ready");
    assert.deepEqual(observed.appServer, { required: false, status: "not-applicable", code: null });
  } finally { dispose(path); }
});

// CONTRACT CHANGE, not a loosened pin. This test's predecessor of the same
// name asserted the opposite: that omitting `--runner` silently resolved to
// "codex" and kept the historical Codex App-Server requirement. That premise
// is the defect (backlog: absent-runner-flag-silently-defaults-to-codex,
// decision: candidate 1, fail closed) -- an absent runner must never be
// assumed, because that silent substitution is exactly how a Claude consumer
// once ended up with a Codex project. What is asserted here now is the
// decided replacement: omitting the runner is a caller error.
test("omitting --runner is a caller error, not a silent Codex default", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    assert.throws(() => inspectProjectOnboardingV3({
      rootDir: path,
      intent: "bootstrap",
      deps: fakeDeps,
    }), (error) => {
      assert.equal(error.code, "ONBOARDING-RUNNER-REQUIRED");
      assert.equal(error.caller, "inspectProjectOnboardingV3");
      return true;
    });
  } finally { dispose(path); }
});

// CONTRACT CORRECTION, not a loosened pin. The predecessor of this test
// asserted that a `claude` session still reached `restart-required` behind a
// published barrier, only with the restart rendered as manual guidance. That
// premise is the defect: the barrier's declared targets are frozen to
// `.codex/*` and it clears only through a Codex launch ticket, so the
// rendering was truthful about the launcher and untruthful about the outcome.
// The launcher-versus-manual-rendering concern it protected survives below in
// the unknown-runner case, which still receives the barrier and the manual
// action. What is asserted here now is the positive new contract.
test("a runner without a native runtime readback publishes no barrier and proceeds to the next real step", () => {
  const path = root();
  try {
    const bindings = [];
    const publications = [];
    const observingDeps = {
      ...fakeDeps,
      codexExecutable: join(path, "no-codex-executable-exists-here"),
      prepareRuntimeRestartBinding(options) { bindings.push(options); throw new Error("no Codex executable may be bound for this runner"); },
      persistRestartBarrier(options) { publications.push(options); throw new Error("no barrier may be published for this runner"); },
    };
    const portable = planProjectOnboardingV3({ rootDir: path, deps: observingDeps, runner: "claude" });
    assert.equal(applyProjectOnboardingV3(portable, { rootDir: path, activate: true, deps: observingDeps }).status, "applied");
    const plan = planProjectOnboardingLifecycleV4({ rootDir: path, deps: observingDeps, operation: "runtime", runner: "claude" });
    assert.equal(plan.status, "runtime-initialization-required");
    // The plan must not promise a state its own apply can never reach.
    assert.deepEqual(plan.nextAction.expected.statuses, ["kickoff-required", "intake-required", "intake-design-questions-required", "bootstrap-binding-required", "ready"]);
    const digest = plan.nextAction.argv[plan.nextAction.argv.indexOf("--plan-sha256") + 1];
    const initialized = applyProjectOnboardingLifecycleV4({
      rootDir: path, deps: observingDeps, operation: "runtime", planSha256: digest, activate: true, runner: "claude",
    });
    assert.equal(initialized.runner, "claude");
    assert.equal(initialized.status, "intake-required");
    // Structural, not textual: nothing was bound and nothing was published, so
    // there is no artifact a launch ticket could ever be required to clear.
    assert.deepEqual(bindings, []);
    assert.deepEqual(publications, []);
    const barrier = readRestartBarrier({ rootDir: path, spawn: fakeGit });
    assert.equal(barrier.status, "absent");
    assert.equal(existsSync(barrier.paths.barrier), false);
    assert.equal(existsSync(barrier.paths.tickets), false);
    assert.equal(existsSync(barrier.paths.currentReadback), false);
    assert.deepEqual(initialized.runtime, {
      status: "readback-not-applicable",
      sourceSha256: initialized.runtime.sourceSha256,
      targetsSha256: initialized.runtime.targetsSha256,
      barrierSha256: null,
      readbackSha256: null,
    });
    // The instruction the session receives is the one that actually advances
    // it -- never a restart it cannot make good on.
    assert.equal(initialized.nextAction.kind, "collect-input");
    assert.equal(initialized.nextAction.requiresCurrentProcessExit, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(initialized.nextAction, "launch"), false);
    const serialized = JSON.stringify(initialized);
    assert.equal(serialized.includes("codex-onboarding-launch"), false);
    assert.equal(serialized.includes("restart"), false);
    assert.equal(serialized.includes("ticket"), false);
    // ADR-0057 decision 2a's own test: the runtime targets really were written,
    // with no Codex executable resolvable anywhere on this machine.
    assert.equal(existsSync(join(path, ".claude", "settings.json")), true);
    assert.equal(existsSync(join(path, ".codex", "config.toml")), false,
      "a Claude-only seed does not create a Codex runtime target");
    assert.equal(existsSync(observingDeps.codexExecutable), false);
  } finally { dispose(path); }
});

test("a pending Codex restart barrier never gates a Claude session, and that session leaves it untouched", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    assert.equal(barrier.status, "present");
    const observed = inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, runner: "claude" });
    assert.equal(observed.runner, "claude");
    assert.equal(observed.status, "intake-design-questions-required");
    assert.equal(observed.runtime.status, "readback-not-applicable");
    assert.equal(observed.runtime.barrierSha256, null);
    assert.equal(observed.nextAction.kind, "collect-input");
    assert.equal(JSON.stringify(observed).includes("codex-onboarding-launch"), false);
    // The Codex artifact is not consumed, cleared or removed by the peer
    // runner: a Codex session in the same project still owes its readback.
    const after = readRestartBarrier({ rootDir: path, spawn: fakeGit });
    assert.equal(after.status, "present");
    assert.equal(after.rawSha256, barrier.rawSha256);
    assert.equal(inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, runner: "codex" }).status, "restart-required");
  } finally { dispose(path); }
});

test("the codex runtime apply is unchanged: bound executable, frozen .codex digests, barrier durable before mutation", () => {
  const path = root();
  try {
    const bindings = [];
    const publications = [];
    const observingDeps = {
      ...fakeDeps,
      prepareRuntimeRestartBinding(options) {
        bindings.push({
          runtimeTargets: options.runtimeTargets,
          codexExecutable: options.codexExecutable,
          sourceSha256: options.sourceSha256,
        });
        return prepareRuntimeRestartBinding(options);
      },
      persistRestartBarrier(options) {
        // Durable BEFORE the target transaction: at publication time not one
        // runtime target byte may exist yet.
        publications.push({
          codexTargetWritten: existsSync(join(path, ".codex", "config.toml")),
          claudeTargetWritten: existsSync(join(path, ".claude", "settings.json")),
          runtimeTargetsSha256: options.binding.runtimeTargetsSha256,
        });
        return persistRestartBarrier(options);
      },
    };
    const seed = planProjectOnboardingV3({ rootDir: path, deps: observingDeps, runner: "codex" });
    assert.equal(applyProjectOnboardingV3(seed, { rootDir: path, activate: true, deps: observingDeps }).status, "applied");
    captureFirstRestartFixtureInput(path, observingDeps);
    const plan = planProjectOnboardingLifecycleV4({ rootDir: path, deps: observingDeps, operation: "runtime", runner: "codex" });
    assert.deepEqual(plan.nextAction.expected.statuses, ["restart-required"]);
    const digest = plan.nextAction.argv[plan.nextAction.argv.indexOf("--plan-sha256") + 1];
    const initialized = applyProjectOnboardingLifecycleV4({
      rootDir: path, deps: observingDeps, operation: "runtime", planSha256: digest, activate: true, runner: "codex",
    });
    assert.equal(initialized.status, "restart-required");
    assert.equal(bindings.length, 1);
    assert.equal(publications.length, 1);
    assert.equal(bindings[0].codexExecutable, process.execPath);
    assert.deepEqual(bindings[0].runtimeTargets.map((target) => target.path), [
      // C21H (QG-04, restated in place): the second Codex Critic role is one more frozen .codex target of the runtime apply.
      // C68 D15: the browser-verifier Codex custom agent is one more frozen .codex target of the runtime apply.
      ".codex/agents/browser-verifier.toml", ".codex/agents/consult-advisor.toml", ".codex/agents/critic-high-risk.toml", ".codex/agents/critic.toml", ".codex/agents/implementor.toml", ".codex/config.toml",
    ]);
    assert.equal(publications[0].codexTargetWritten, false);
    assert.equal(publications[0].claudeTargetWritten, false);
    const stored = readRestartBarrier({ rootDir: path, spawn: fakeGit });
    assert.equal(stored.status, "present");
    assert.equal(stored.barrier.state, "restart-required");
    assert.equal(stored.barrier.runtimeTargetsSha256, publications[0].runtimeTargetsSha256);
    assert.equal(stored.barrier.codexExecutablePath, process.execPath);
    assert.equal(stored.rawSha256, initialized.runtime.barrierSha256);
    assert.equal(initialized.nextAction.kind, "restart-process");
    assert.equal(initialized.nextAction.launch.argv[0], ONBOARDING_LAUNCH_SCRIPT);
    // Still ticket-bound: the barrier clears only through the launch ticket.
    clearRuntimeBarrier(path, stored);
    assert.equal(inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, runner: "codex" }).runtime.status, "readback-current");
  } finally { dispose(path); }
});

test("an unknown runner keeps the Codex-strength barrier and a manual action, never the Codex launcher", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    assert.equal(barrier.status, "present");
    assert.equal(requiresNativeRuntimeReadback("some-future-runner"), true);
    // Fail-closed by construction: an unnamed runner does not silently lose the
    // barrier, it only loses the Codex-specific launcher rendering.
    const observed = inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, runner: "some-future-runner" });
    assert.equal(observed.status, "restart-required");
    assert.equal(observed.runtime.barrierSha256, barrier.rawSha256);
    assert.equal(observed.nextAction.kind, "external-operator");
    assert.equal(observed.nextAction.requiresCurrentProcessExit, false);
    assert.equal(observed.nextAction.mutation, false);
    assert.equal(observed.nextAction.requiresConfirmation, true);
    assert.equal(typeof observed.nextAction.guidance, "string");
    assert.ok(observed.nextAction.guidance.length > 0);
    assert.deepEqual(Object.keys(observed.nextAction.expected).sort(), ["schema", "statuses"]);
    assert.equal(observed.nextAction.expected.schema, "pipeline.project-onboarding.v4");
    assert.ok(observed.nextAction.expected.statuses.includes("ready"));
    assert.equal(Object.prototype.hasOwnProperty.call(observed.nextAction, "launch"), false);
    assert.equal(JSON.stringify(observed.nextAction).includes("codex-onboarding-launch"), false);
  } finally { dispose(path); }
});

test("the barrier's runner exemption is the same set the V3 bootstrap authority already exempts", () => {
  const path = root();
  try {
    initializeRestartRequiredRoot(path);
    // Asserted behaviourally, not by reading a private constant: the two sets
    // are equal iff every runner that skips the barrier is exactly the runner
    // the authority reports `runtimeReadback: "not-applicable"` for.
    for (const runner of ["claude", "codex", "some-future-runner", "", null, undefined]) {
      const authority = validateV3BootstrapAuthority({ rootDir: path, deps: fakeDeps, runner });
      assert.equal(
        requiresNativeRuntimeReadback(runner),
        authority.runtimeReadback !== "not-applicable",
        `runner ${JSON.stringify(runner)} disagrees between the barrier exemption and the bootstrap authority`,
      );
    }
  } finally { dispose(path); }
});

test("restart action for the codex runner is unchanged: still the Codex launcher (regression pin)", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    const observed = inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, runner: "codex" });
    assert.equal(observed.status, "restart-required");
    assert.equal(observed.nextAction.kind, "restart-process");
    assert.equal(observed.nextAction.requiresCurrentProcessExit, true);
    assert.equal(observed.nextAction.launch.executable, "node");
    assert.equal(observed.nextAction.launch.argv[0], ONBOARDING_LAUNCH_SCRIPT);
    assert.ok(observed.nextAction.launch.argv.includes(barrier.rawSha256));
    assert.equal(observed.nextAction.launch.codexToolCallPermitted, false);
  } finally { dispose(path); }
});

test("a V3 source enabling only Claude admits a Claude Code session instead of hard-failing as Codex-disabled", () => {
  const path = root();
  try {
    const portable = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(portable, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");
    const sourcePath = join(path, "pipeline.user.yaml");
    const claudeOnlySource = readFileSync(sourcePath, "utf8")
      .replace(/enabled:\n(\s*-\s*"[^"]*"\n)+/u, 'enabled:\n    - "claude"\n')
      .replace(/default: "?codex"?/u, 'default: "claude"');
    writeFileSync(sourcePath, claudeOnlySource);
    const observedClaude = inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, intent: "bootstrap", runner: "claude" });
    assert.notEqual(observedClaude.status, "invalid");
    assert.equal(observedClaude.status, "runtime-initialization-required");
    assert.equal(observedClaude.runner, "claude");
    assert.equal(observedClaude.diagnostics.every((entry) => entry.code !== "source_invalid"), true);
    // The same claude-only source still hard-fails an invoking Codex session:
    // admission is bound to the real invoking runner, not opened up generally.
    const observedCodex = inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, intent: "bootstrap", runner: "codex" });
    assert.equal(observedCodex.status, "invalid");
    assert.equal(observedCodex.runner, "codex");
    assert.equal(observedCodex.diagnostics[0].code, "source_invalid");
    assert.equal(observedCodex.diagnostics[0].message, "codex is not enabled by the source authority");
  } finally { dispose(path); }
});

test("blank real root inspect and plan are read-only", () => {
  const path = root();
  try {
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path });
    assert.equal(inspected.status, "portable-seed-required");
    assert.deepEqual(inspected.repository, {
      status: "local-uninitialized",
      mode: "local",
      gitVersion: inspected.repository.gitVersion,
      initializesGit: true,
      rootWritable: "passed",
      sessionCapability: "not-required",
      worktreeCapability: "not-required",
    });
    assert.deepEqual(Object.keys(inspected).sort(), ["appServer", "continuity", "diagnostics", "intent", "nextAction", "repository", "root", "runner", "runnerPermissions", "runtime", "schema", "status"]);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(plan.status, "ready");
    assert.deepEqual(names(path), []);
    assert.deepEqual(plan.targets.map((target) => target.path), [
      "architecture/map/index.md", "architecture/map/inventory.json", "AGENTS.md", ".gitattributes", ".gitignore", "backlog/README.md" /* C31 L5 */, "docs/adr/README.txt", "docs/adr/templates/adr-template.md", "pipeline.user.yaml", "project/consumer-verify.mjs", "project/critical-human-proof.json",
      "project/pipeline.json", "project/pipeline.yaml", "README.md" /* C31 L5: the create-only root README seed, restated in place */, "telemetry/costs.md" /* C92-A2: create-only telemetry ledger header seed */, "third-party-licenses.json" /* C42: create-only zero-dependency license seed */, "VERSION" /* G20-42: the create-only consumer VERSION seed, restated in place */,
    ]);
  } finally { dispose(path); }
});

test("healthy legacy authority exposes one typed runner-neutral migration action", () => {
  const path = root();
  try {
    initializeRestartRequiredRoot(path);
    rmSync(join(path, "project"), { recursive: true, force: true });
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "bootstrap", deps: fakeDeps });
    assert.equal(inspected.status, "migration-required");
    assertDiagnostic(inspected, "project_authority_migration_required");
    assertSingleLineAction(inspected.nextAction, {
      kind: "command",
      executable: "node",
      argv: [PROJECT_AUTHORITY_MIGRATION_SCRIPT, "plan", "--root", path],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-authority.v1",
        statuses: ["ready", "noop", "recovery-required", "invalid-source"],
      },
    });
  } finally { dispose(path); }
});

test("mixed authority without a vendored package copy is offered the sync, not a dead end", () => {
  const path = root();
  try {
    // The live shape: a neutral manifest beside a real legacy calibration the
    // neutral layer does not have yet, in a project that loads this plugin from
    // the marketplace and therefore has no local copy to prove provenance with.
    initializeRestartRequiredRoot(path);
    writeFileSync(join(path, ".claude/pipeline-state.json"), "{\"schema\":\"pipeline.state.v0\"}\n");
    assert.equal(readProjectAuthority({ rootDir: path }).status, "mixed");
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "bootstrap", deps: fakeDeps });
    assert.equal(inspected.status, "migration-required");
    assertDiagnostic(inspected, "project_authority_vendor_sync_required");
    assertSingleLineAction(inspected.nextAction, {
      kind: "command",
      executable: "node",
      argv: [PROJECT_AUTHORITY_MIGRATION_SCRIPT, "vendor-sync", "--root", path],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-authority-vendor-sync.v1",
        statuses: ["ready", "noop"],
      },
    });
  } finally { dispose(path); }
});

test("bootstrap inspection of a blank local root offers the portable seed instead of rejecting its absent Git control path", () => {
  const path = root();
  try {
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, intent: "bootstrap" });
    assert.equal(inspected.status, "portable-seed-required");
    assert.equal(inspected.repository.status, "local-uninitialized");
    assert.equal(inspected.repository.initializesGit, false);
    assert.equal(inspected.nextAction.kind, "command");
    assert.deepEqual(inspected.nextAction.expected.statuses, ["portable-seed-required"]);
  } finally { dispose(path); }
});

test("a git-only Codex control mount carries host-managed state through the restart barrier", (t) => {
  if (process.platform === "win32") return;
  const path = root();
  const fixtureHome = root();
  const runtimeDeps = { codexExecutable: process.execPath };
  try {
    mkdirSync(join(path, ".git"));
    chmodSync(join(path, ".git"), 0o500);
    const portable = planProjectOnboardingLifecycleV4({ runner: "codex", rootDir: path, operation: "portable", deps: runtimeDeps });
    const portableDigest = portable.nextAction.argv[portable.nextAction.argv.indexOf("--plan-sha256") + 1];
    const seeded = applyProjectOnboardingLifecycleV4({runner: "codex", rootDir: path, operation: "portable", planSha256: portableDigest, activate: true, deps: runtimeDeps});
    assert.equal(seeded.status, "intake-required");
    assert.equal(seeded.repository.mode, "host-managed");
    assert.equal(seeded.nextAction.kind, "command");
    const initial = applyInitialOnboardingAnswers({rootDir: path, runner: "codex",
      gitAuthorName: "Fixture PO", gitAuthorEmail: "fixture@example.invalid",
      pushApproval: "chat", language: "en",
      env: {...process.env, PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE: fixtureHome}});
    assert.equal(initial.ok, true, JSON.stringify(initial));
    captureFirstRestartFixtureInput(path, runtimeDeps,
      "Exercise the host-managed Codex control mount restart barrier.\n", "host-managed");
    const runtime = planProjectOnboardingLifecycleV4({ runner: "codex", rootDir: path, operation: "runtime", deps: runtimeDeps });
    const runtimeDigest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
    const initialized = applyProjectOnboardingLifecycleV4({ runner: "codex", rootDir: path, operation: "runtime", planSha256: runtimeDigest, activate: true, deps: runtimeDeps });
    assert.equal(initialized.status, "restart-required", JSON.stringify(initialized));
    assert.equal(readRestartBarrier({ rootDir: path, repositoryCapability: "host-managed" }).status, "present");
  } finally {
    try { chmodSync(join(path, ".git"), 0o700); } catch {}
    dispose(path);
    dispose(fixtureHome);
  }
});

test("public CLI emits typed inspect, plan, and explicit-apply results", () => {
  const path = root();
  const invoke = (args) => {
    let output = "";
    const code = onboardingCli(args, { deps: fakeDeps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  try {
    let aliasOutput = "";
    const aliasCode = onboardingCli(["apply", "--root", path, "--activate"], {
      deps: fakeDeps,
      write: (chunk) => { aliasOutput += chunk; },
    });
    assert.equal(aliasCode, 2);
    assert.match(aliasOutput, /unknown argument: apply/u);
    assert.deepEqual(names(path), []);

    const inspected = invoke(["inspect", "--root", path, "--runner", "codex"]);
    assert.equal(inspected.code, 0); assert.equal(inspected.result.status, "portable-seed-required");
    const planned = invoke(["plan", "--root", path, "--runner", "codex"]);
    assert.equal(planned.code, 0); assert.equal(planned.result.status, "portable-seed-required");
    assert.deepEqual(names(path), []);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const applied = invoke(["apply-portable-seed", "--root", path, "--plan-sha256", digest, "--activate", "--runner", "codex"]);
    assert.equal(applied.code, 0);
    assert.ok(applied.result.diagnostics.some(entry => entry.code === "first_restart_material_capture_required")); assert.equal(applied.result.status, "intake-required");
  } finally { dispose(path); }
});

// Regression for backlog 2026-08-10-git-identity-ask-step-unreachable-through-
// live-cli-path.md: GF-103's `collect-input` ask-step for a missing commit
// author was correct but unreachable through the real `apply-portable-seed
// --activate` CLI path, because `applyLifecycle()`'s "portable" branch
// discarded `applyProjectOnboardingV3()`'s return value and returned a fresh
// `v4Inspection()` instead. This drives the exact CLI entry point (not a
// direct `applyProjectOnboardingV3()` unit call) and proves the ask now
// surfaces there, additively, without changing the resting status a live
// caller already chains through.
test("apply-portable-seed --activate surfaces the missing-author-identity ask-step through the real CLI path", () => {
  const missing = root();
  const configured = root();
  const invoke = (args, deps) => {
    let output = "";
    const code = onboardingCli(args, { deps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  try {
    // (a) Missing identity: the live CLI apply now carries the ask-step
    // alongside its unchanged resting status and unchanged primary nextAction.
    const planned = invoke(["plan", "--root", missing, "--runner", "codex"], fakeDeps);
    assert.equal(planned.code, 0);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const applied = invoke(["apply-portable-seed", "--root", missing, "--plan-sha256", digest, "--activate", "--runner", "codex"], fakeDeps);
    assert.equal(applied.code, 0);
    assert.ok(applied.result.diagnostics.some(entry => entry.code === "first_restart_material_capture_required"));
    assert.equal(applied.result.status, "intake-required",
      "uncaptured original input precedes the first Codex restart");
    // G15 / D210 (restates: the primary action is the consent collect-input that captures original input
    // before runtime initialization): the first Codex round is ONE merged ask. The primary step is the
    // read-only inspect, and the single pending ask carries the unchanged consent command (with the
    // first project description) as precedingApplyAction, so the original input is still captured
    // before the first restart and no separate consent collect-input sits beside it.
    assert.equal(applied.result.nextAction.kind, "command");
    assert.equal(applied.result.nextAction.pendingAsks.filter((ask) => ask.precedingApplyAction !== undefined).length, 1,
      "the merged first round is the one question");
    assert.equal(applied.result.nextAction.pendingAsks.find((ask) => ask.precedingApplyAction !== undefined)
      .precedingApplyAction.argv.includes("--text-file"), true,
    "the merged round captures original input before runtime initialization");
    assert.equal(applied.result.authorIdentityAction.kind, "collect-input");
    assert.equal(applied.result.authorIdentityAction.mutation, false);
    const fieldNames = applied.result.authorIdentityAction.inputs.map((input) => input.name).sort();
    assert.deepEqual(fieldNames, ["gitAuthorEmail", "gitAuthorName"]);

    // A replay of the exact same apply call (zero-write, same digest) must
    // observe the identical ask-step -- this is the same invariant the
    // existing "portable and runtime apply replays are zero-write with
    // identical canonical responses" test already pins for the rest of the
    // envelope.
    const replayed = invoke(["apply-portable-seed", "--root", missing, "--plan-sha256", digest, "--activate", "--runner", "codex"], fakeDeps);
    assert.deepEqual(replayed.result, applied.result);

    // (b) A repository whose author identity IS resolved gets no ask-step at
    // all -- exactly current behavior, additive only.
    const knowsItsAuthor = {
      ...fakeDeps,
      spawnSync(command, args, options) {
        if (command === "git" && args[0] === "config" && args[1] === "--get") {
          return { status: 0, stdout: "configured\n", stderr: "" };
        }
        return fakeDeps.spawnSync(command, args, options);
      },
    };
    const quietPlanned = invoke(["plan", "--root", configured, "--runner", "codex"], knowsItsAuthor);
    const quietDigest = quietPlanned.result.nextAction.argv[quietPlanned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const quietApplied = invoke(["apply-portable-seed", "--root", configured, "--plan-sha256", quietDigest, "--activate", "--runner", "codex"], knowsItsAuthor);
    assert.equal(quietApplied.code, 0);
    assert.equal(quietApplied.result.status, "intake-required");
    assert.equal(Object.prototype.hasOwnProperty.call(quietApplied.result, "authorIdentityAction"), false,
      "a configured repository must not be asked");
  } finally { dispose(missing); dispose(configured); }
});

// Regression for backlog 2026-08-08-an-installing-consumer-is-never-asked-
// any-setup-decision.md and 2026-08-25-greenfield-onboarding-never-applies-
// the-machine-push-approval-preference.md: nothing in the install path ever
// asked how a push approval is cleared or told the installer a PO signing key
// exists at all -- every setting resolved silently to its strictest default,
// and even where the question WAS asked its answer was never applied to the
// generated file. This drives the real CLI `apply-portable-seed --activate`
// path (same shape as the author-identity regression above) and proves the
// ask surfaces for EVERY repository (`pipeline.user.yaml` is
// repository-scoped config, PO decision 2026-08-25): a first-time machine
// gets the full ceremony guidance (signing key included), a machine with an
// already-answered plane gets a short pre-filled confirm/override instead --
// and never in either case does the ask change the lifecycle's own resting
// status or primary chained nextAction.
test("initial author proposal follows Git author environment and author.* precedence without granting consent", () => {
  const configuredGit = (command, args, options) => {
    if (command === "git" && args[0] === "config" && args[2] === "--get") {
      const values = {
        "--global:author.name": "Configured Author",
        "--local:user.name": "Local User",
        "--global:user.email": "configured@example.invalid",
      };
      const value = values[`${args[1]}:${args[3]}`];
      return value === undefined ? { status: 1, stdout: "" } : { status: 0, stdout: `${value}\n` };
    }
    return fakeGit(command, args, options);
  };
  const inspectFirstAsk = (environment, git = configuredGit) => {
    const path = root();
    try {
      const deps = { ...fakeDeps, spawnSync: git, environment };
      let output = "";
      const planCode = onboardingCli(["plan", "--root", path, "--runner", "codex"], {
        deps, write: (chunk) => { output += chunk; },
      });
      assert.equal(planCode, 0);
      const planned = JSON.parse(output);
      const digest = planned.nextAction.argv[planned.nextAction.argv.indexOf("--plan-sha256") + 1];
      output = "";
      const applyCode = onboardingCli(["apply-portable-seed", "--root", path, "--plan-sha256", digest,
        "--activate", "--runner", "codex"], { deps, write: (chunk) => { output += chunk; } });
      assert.equal(applyCode, 0);
      const result = JSON.parse(output);
      assert.equal(result.nextAction.pendingAsks[0].requiresConfirmation, false);
      return result.nextAction.pendingAsks[0].reviewedDefaults.gitIdentity;
    } finally { dispose(path); }
  };
  const configured = inspectFirstAsk({});
  assert.deepEqual(configured["user.name"], {
    value: "Configured Author", source: "git-config", scope: "global", configKey: "author.name",
  });
  assert.deepEqual(configured["user.email"], {
    value: "configured@example.invalid", source: "git-config", scope: "global", configKey: "user.email",
  });
  const environment = inspectFirstAsk({ GIT_AUTHOR_NAME: "Environment Author", GIT_AUTHOR_EMAIL: "env@example.invalid" });
  assert.deepEqual(environment["user.name"], {
    value: "Environment Author", source: "environment", scope: "GIT_AUTHOR_NAME",
  });
  assert.deepEqual(environment["user.email"], {
    value: "env@example.invalid", source: "environment", scope: "GIT_AUTHOR_EMAIL",
  });
  const emailFallback = inspectFirstAsk({ EMAIL: "fallback@example.invalid" }, fakeGit);
  assert.deepEqual(emailFallback["user.email"], {
    value: "fallback@example.invalid", source: "environment", scope: "EMAIL",
  });
});

test("apply-portable-seed --activate surfaces the push-approval-setup ask-step for every repository, pre-filled from the machine default", () => {
  const unasked = root();
  const asked = root();
  const invoke = (args, deps) => {
    let output = "";
    const code = onboardingCli(args, { deps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  try {
    // (a) A machine with no configuration plane yet: the ask surfaces
    // alongside the unchanged resting status and unchanged primary nextAction.
    const neverAsked = { ...fakeDeps, readMachinePlane() { return { status: "absent", plane: null }; } };
    const planned = invoke(["plan", "--root", unasked, "--runner", "codex"], neverAsked);
    assert.equal(planned.code, 0);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const applied = invoke(["apply-portable-seed", "--root", unasked, "--plan-sha256", digest, "--activate", "--runner", "codex"], neverAsked);
    assert.equal(applied.code, 0);
    assert.ok(applied.result.diagnostics.some(entry => entry.code === "first_restart_material_capture_required"));
    assert.equal(applied.result.status, "intake-required",
      "uncaptured original input precedes the first Codex restart");
    // G15 / D210 (restates: the primary action is the consent collect-input that captures original input
    // before runtime initialization): the first Codex round is ONE merged ask. The primary step is the
    // read-only inspect, and the single pending ask carries the unchanged consent command (with the
    // first project description) as precedingApplyAction, so the original input is still captured
    // before the first restart and no separate consent collect-input sits beside it.
    assert.equal(applied.result.nextAction.kind, "command");
    assert.equal(applied.result.nextAction.pendingAsks.filter((ask) => ask.precedingApplyAction !== undefined).length, 1,
      "the merged first round is the one question");
    assert.equal(applied.result.nextAction.pendingAsks.find((ask) => ask.precedingApplyAction !== undefined)
      .precedingApplyAction.argv.includes("--text-file"), true,
    "the merged round captures original input before runtime initialization");
    assert.equal(applied.result.pushApprovalSetupAction.kind, "collect-input");
    assert.equal(applied.result.pushApprovalSetupAction.mutation, false);
    assert.equal(applied.result.pushApprovalSetupAction.input.name, "humanApprovalMode");
    assert.deepEqual(Object.keys(applied.result.nextAction.pendingAsks[0].reviewedDefaults).sort(), ["advisorExportConsent", "gitIdentity", "humanApproval", "language", "runner"],
      "the bundled initial review publishes one typed defaults envelope");
    assert.deepEqual(applied.result.nextAction.pendingAsks[0].reviewedDefaults.advisorExportConsent, {
      value: "declined", source: "fresh-project-no-export-default", requiresConfirmation: true,
    }, "the synthetic fixture preserves the explicit no-export choice for human confirmation");
    assert.deepEqual(applied.result.nextAction.pendingAsks[0].reviewedDefaults.language, {
      value: "en", source: "fresh-project-default", requiresConfirmation: true,
    });
    assert.equal(applied.result.nextAction.pendingAsks[0].reviewedDefaults.humanApproval.requiresConfirmation, true);
    assert.equal(applied.result.nextAction.pendingAsks[0].reviewedDefaults.gitIdentity["user.name"].source, "absent");
    assert.match(applied.result.pushApprovalSetupAction.guidance, /"signature"/u);
    assert.match(applied.result.pushApprovalSetupAction.guidance, /"chat"/u);
    assert.match(applied.result.pushApprovalSetupAction.guidance, /agent-pipeline-po/u,
      "must propose a default PO key directory, never demand one");
    assert.doesNotMatch(applied.result.pushApprovalSetupAction.guidance, /\bsetup\.mjs\b/u,
      "must never point an installing consumer at the script SETUP.md forbids them to use");
    assert.match(applied.result.pushApprovalSetupAction.guidance, /sibling trust-anchor setup question/u);
    assert.doesNotMatch(applied.result.pushApprovalSetupAction.guidance, /THEMSELVES|outside this session/u,
      "the happy path is the returned public-driver action, not manual terminal choreography");

    // A replay of the exact same apply call (zero-write, same digest) must
    // observe the identical ask-step.
    const replayed = invoke(["apply-portable-seed", "--root", unasked, "--plan-sha256", digest, "--activate", "--runner", "codex"], neverAsked);
    assert.deepEqual(replayed.result, applied.result);

    // (b) A machine whose configuration plane already exists (default
    // `fakeDeps`, `pushApprovalDefault: "signature"`): the ask still fires,
    // for THIS repository, but pre-filled with the machine default and no
    // signing-key ceremony repeated.
    const quietPlanned = invoke(["plan", "--root", asked, "--runner", "codex"], fakeDeps);
    const quietDigest = quietPlanned.result.nextAction.argv[quietPlanned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const quietApplied = invoke(["apply-portable-seed", "--root", asked, "--plan-sha256", quietDigest, "--activate", "--runner", "codex"], fakeDeps);
    assert.equal(quietApplied.code, 0);
    assert.equal(quietApplied.result.status, "intake-required");
    assert.equal(quietApplied.result.pushApprovalSetupAction.kind, "collect-input",
      "a repository onboarded on an already-answered machine is still asked, pre-filled");
    assert.match(quietApplied.result.pushApprovalSetupAction.guidance, /pre-filled/u);
    assert.match(quietApplied.result.pushApprovalSetupAction.guidance, /"signature"/u);
    assert.doesNotMatch(quietApplied.result.pushApprovalSetupAction.guidance, /po-human-approval\.mjs/u,
      "an already-answered machine must not repeat the signing-key ceremony");
  } finally { dispose(unasked); dispose(asked); }
});

// Regression for backlog pipeline.onboarding-must-elicit-the-real-verify-
// contract (NVA-D-VERIFYASK): onboarding never asked what a project's real
// verify command is, so the seeded UNCONFIGURED_VERIFY placeholder
// (deliberately failing) stayed in place unnoticed until the push gate
// discovered it, at push time, after a human had already been asked for a
// signature. Same shape as the author-identity/push-approval regressions
// above: drives the real CLI `apply-portable-seed --activate` path and
// proves the ask surfaces there, additively, without changing the resting
// status or the primary chained nextAction.
test("apply-portable-seed records baseline-only verification without a PO question", () => {
  const withCandidate = root();
  const withoutCandidate = root();
  const invoke = (args, deps) => {
    let output = "";
    const code = onboardingCli(args, { deps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  try {
    // (a) A project whose package.json names a real, distinctive test script:
    // the ask must offer THAT exact script, never a hardcoded default.
    writeFileSync(join(withCandidate, "package.json"), JSON.stringify({
      name: "sample", scripts: { test: "node --test test/onboarding-sample.test.mjs" },
    }, null, 2), "utf8");
    const planned = invoke(["plan", "--root", withCandidate, "--runner", "codex"], fakeDeps);
    assert.equal(planned.code, 0);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const applied = invoke(["apply-portable-seed", "--root", withCandidate, "--plan-sha256", digest, "--activate", "--runner", "codex"], fakeDeps);
    assert.equal(applied.code, 0);
    assert.ok(applied.result.diagnostics.some(entry => entry.code === "first_restart_material_capture_required"));
    assert.equal(applied.result.status, "intake-required",
      "uncaptured original input precedes the first Codex restart");
    // G15 / D210 (restates: the primary action is the consent collect-input that captures original input
    // before runtime initialization): the first Codex round is ONE merged ask. The primary step is the
    // read-only inspect, and the single pending ask carries the unchanged consent command (with the
    // first project description) as precedingApplyAction, so the original input is still captured
    // before the first restart and no separate consent collect-input sits beside it.
    assert.equal(applied.result.nextAction.kind, "command");
    assert.equal(applied.result.nextAction.pendingAsks.filter((ask) => ask.precedingApplyAction !== undefined).length, 1,
      "the merged first round is the one question");
    assert.equal(applied.result.nextAction.pendingAsks.find((ask) => ask.precedingApplyAction !== undefined)
      .precedingApplyAction.argv.includes("--text-file"), true,
    "the merged round captures original input before runtime initialization");
    assert.equal(Object.hasOwn(applied.result, "verifyContractAction"), false);
    assert.equal(Object.hasOwn(applied.result, "verifyContractStatus"), false);
    assert.equal(Object.hasOwn(applied.result, "pushGateSatisfiable"), false);
    assert.equal(applied.result.nextAction.pendingAsks.some((ask) => ask.input?.name === "verifyCommand"), false,
      "the first setup round must not ask for a test command before the project design exists");

    // A replay of the exact same apply call (zero-write, same digest) must
    // observe the identical ask-step.
    const replayed = invoke(["apply-portable-seed", "--root", withCandidate, "--plan-sha256", digest, "--activate", "--runner", "codex"], fakeDeps);
    assert.deepEqual(replayed.result, applied.result);

    // (b) No obvious candidate anywhere: the ask still fires (unsatisfiable
    // stays visible), but never invents a command to offer.
    const noCandidatePlanned = invoke(["plan", "--root", withoutCandidate, "--runner", "codex"], fakeDeps);
    const noCandidateDigest = noCandidatePlanned.result.nextAction.argv[noCandidatePlanned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const noCandidateApplied = invoke(["apply-portable-seed", "--root", withoutCandidate, "--plan-sha256", noCandidateDigest, "--activate", "--runner", "codex"], fakeDeps);
    assert.equal(noCandidateApplied.code, 0);
    assert.equal(Object.hasOwn(noCandidateApplied.result, "verifyContractAction"), false);
    assert.equal(Object.hasOwn(noCandidateApplied.result, "verifyContractStatus"), false);
    assert.equal(Object.hasOwn(noCandidateApplied.result, "pushGateSatisfiable"), false);
  } finally { dispose(withCandidate); dispose(withoutCandidate); }
});

// Load-bearing (Acceptance criterion 3): proves the ask above can never
// become a way to fake a green push gate. Even though a real candidate was
// detected and OFFERED for confirmation, this library never applies it
// itself -- the seeded verify command stays the deliberately-failing
// UNCONFIGURED_VERIFY placeholder until a human actually edits
// project/pipeline.json, so running the SEEDED command exits non-zero.
test("a seeded configuration leaves project verification to the shipped baseline", () => {
  const projectRoot = root();
  const invoke = (args, deps) => {
    let output = "";
    const code = onboardingCli(args, { deps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  try {
    writeFileSync(join(projectRoot, "package.json"), JSON.stringify({
      name: "sample", scripts: { test: "node --test" },
    }, null, 2), "utf8");
    const planned = invoke(["plan", "--root", projectRoot, "--runner", "codex"], fakeDeps);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const applied = invoke(["apply-portable-seed", "--root", projectRoot, "--plan-sha256", digest, "--activate", "--runner", "codex"], fakeDeps);
    assert.equal(applied.code, 0);
    assert.equal(Object.hasOwn(applied.result, "verifyContractAction"), false,
      "a detected command is product configuration, not a PO gate");

    const calibrationPath = existsSync(join(projectRoot, "project", "pipeline.json"))
      ? join(projectRoot, "project", "pipeline.json")
      : join(projectRoot, ".claude", "pipeline.json");
    const calibration = JSON.parse(readFileSync(calibrationPath, "utf8"));
    assert.equal(calibration.verify, null,
      "the detected project command must never be silently adopted");
  } finally { dispose(projectRoot); }
});

// NVA-V13-ASKWINDOW (backlog: the onboarding asks survive past the one call
// that publishes them): every ask above used to surface ONLY through the
// single `apply-portable-seed --activate` call that happened to publish it
// -- a plain, ordinary `inspect` at the exact same still-true status
// reported `pendingAsks: []`. This drives the real CLI `inspect` path (not a
// direct library call) and proves the regression is closed.
test("an ordinary inspect surfaces every pending ask whose condition is still true, not only the apply-portable-seed call", () => {
  const path = root();
  const invoke = (args, deps) => {
    let output = "";
    const code = onboardingCli(args, { deps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  try {
    const planned = invoke(["plan", "--root", path, "--runner", "codex"], fakeDeps);
    assert.equal(planned.code, 0);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const applied = invoke(["apply-portable-seed", "--root", path, "--plan-sha256", digest, "--activate", "--runner", "codex"], fakeDeps);
    assert.equal(applied.code, 0);
    assert.ok(applied.result.diagnostics.some(entry => entry.code === "first_restart_material_capture_required"));
    assert.equal(applied.result.status, "intake-required");
    assert.ok(Array.isArray(applied.result.nextAction?.pendingAsks) && applied.result.nextAction.pendingAsks.length > 0,
      "fixture sanity: at least one ask must be pending after the apply");

    // Live evidence this dispatch closes: a SECOND, ordinary `inspect` at the
    // exact same still-true status must report the same pending asks, not an
    // empty array.
    const inspected = invoke(["inspect", "--root", path, "--runner", "codex"], fakeDeps);
    assert.equal(inspected.code, 0);
    assert.equal(inspected.result.status, "intake-required");
    assert.ok(Array.isArray(inspected.result.nextAction?.pendingAsks),
      "an ordinary inspect must carry the same nextAction.pendingAsks channel a driver already reads");
    assert.ok(inspected.result.nextAction.pendingAsks.length > 0,
      "an ordinary inspect must surface every ask whose condition is still true");

    // Same set of asks the apply-portable-seed response published.
    const appliedSerialized = applied.result.nextAction.pendingAsks.map((ask) => JSON.stringify(ask)).sort();
    const inspectedSerialized = inspected.result.nextAction.pendingAsks.map((ask) => JSON.stringify(ask)).sort();
    assert.deepEqual(inspectedSerialized, appliedSerialized);

    // No duplicate entries within a single result, and re-running the SAME
    // ordinary inspect (a result passing through the composed wrapper a
    // second time) must be idempotent, never additive.
    assert.equal(new Set(inspectedSerialized).size, inspectedSerialized.length,
      "pendingAsks must carry no duplicate entries");
    const reinspected = invoke(["inspect", "--root", path, "--runner", "codex"], fakeDeps);
    assert.deepEqual(reinspected.result, inspected.result);

    // Ordinary inspect must never grow the raw per-field side channels --
    // those are the apply-portable-seed path's own established shape and are
    // NOT in project-onboarding-ready-gate.mjs's closed key sets; leaking
    // them here would fail every non-ready session closed
    // (PORG-INVALID-OBSERVATION) the moment any ask's condition is true.
    for (const key of ["authorIdentityAction", "pushApprovalSetupAction", "verifyContractAction", "verifyContractStatus", "pushGateSatisfiable", "trustAnchorGuidanceAction", "projectIgnoreGapAction"]) {
      assert.equal(Object.prototype.hasOwnProperty.call(inspected.result, key), false,
        `ordinary inspect must not carry the raw side channel "${key}"`);
    }
  } finally { dispose(path); }
});

// Sibling of the test immediately above: an ask whose underlying condition
// has actually been RESOLVED must stop appearing on the next ordinary
// inspect, not linger as a stale entry.
test("an ask whose condition has been resolved stops appearing on the next ordinary inspect", () => {
  const path = root();
  const invoke = (args, deps) => {
    let output = "";
    const code = onboardingCli(args, { deps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  const knowsItsAuthor = {
    ...fakeDeps,
    spawnSync(command, args, options) {
      if (command === "git" && args[0] === "config" && args[1] === "--get") {
        return { status: 0, stdout: "configured\n", stderr: "" };
      }
      return fakeDeps.spawnSync(command, args, options);
    },
  };
  try {
    const planned = invoke(["plan", "--root", path, "--runner", "codex"], knowsItsAuthor);
    assert.equal(planned.code, 0);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const applied = invoke(["apply-portable-seed", "--root", path, "--plan-sha256", digest, "--activate", "--runner", "codex"], knowsItsAuthor);
    assert.equal(applied.code, 0);
    assert.ok(applied.result.diagnostics.some(entry => entry.code === "first_restart_material_capture_required"));
    assert.equal(applied.result.status, "intake-required");
    assert.equal(Object.prototype.hasOwnProperty.call(applied.result, "authorIdentityAction"), false,
      "fixture sanity: a resolved author identity must not be asked by the apply path either");

    const inspected = invoke(["inspect", "--root", path, "--runner", "codex"], knowsItsAuthor);
    assert.equal(inspected.code, 0);
    const names = (inspected.result.nextAction?.pendingAsks ?? [])
      .map((ask) => ask.input?.name ?? (ask.inputs ?? []).map((entry) => entry.name).join(","));
    assert.ok(!names.some((name) => name.includes("gitAuthorName")),
      "a resolved condition must not leave a stale ask behind on the next ordinary inspect");
  } finally { dispose(path); }
});

// The single highest-risk consequence of this dispatch (its own briefing's
// words): the "ready" status must be unaffected, checked against the REAL
// gate function -- an unliftable, fail-closed exactKeys() check. This fixture
// has a draft feature, so its one legitimate non-null action is the closed
// public plan-lifecycle inspect handoff.
test("the ready status observation is unaffected by the ask-window change, checked against the real ready gate", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);

    const observed = inspectProjectOnboardingV3({ rootDir: path, intent: "onboarding", runner: "codex", deps: fakeDeps });
    assert.equal(observed.status, "ready");
    assertPlanLifecycleInspectAction(observed.nextAction);

    const receipt = requireProjectOnboardingReady({
      rootDir: path,
      intent: "onboarding",
      runner: "codex",
      inspect: ({ rootDir: r, intent: i, runner: rn }) => inspectProjectOnboardingV3({ rootDir: r, intent: i, runner: rn, deps: fakeDeps }),
    });
    assert.equal(receipt.status, "ready");
    assert.equal(receipt.schema, "pipeline.project-onboarding-ready-gate.v1");
  } finally { dispose(path); }
});

// The composition itself (DoD: "expressed ONCE"): mechanically guards against
// a future re-inlining of the five-wrapper chain a second time, the exact
// drift this dispatch was told not to add.
test("the five-wrapper pending-asks composition is expressed exactly once in the library source", () => {
  const libDirForPo3 = fileURLToPath(new URL(".", import.meta.url));
  const source = readdirSync(libDirForPo3).filter((n) => /^project-onboarding-v3(?:-c34-\d+|-core|-recovery-core)?\.mjs$/u.test(n)).sort().map((n) => readFileSync(join(libDirForPo3, n), "utf8")).join("\n");
  // W7-R4: the chain is now six wrappers long -- 4ea7a86b7 (the 0.7.0 held-patch bundle) inserted
  // withPendingProjectAttributesGapAsk between the pending-asks merge and the project-ignore ask. The
  // case's intent is unchanged (the composition is spelled out exactly once, through one named helper), so
  // only the pinned spelling follows the current chain; the case keeps its name.
  const composedChain = "withPendingAsksSurfacedOnNextAction(withPendingProjectAttributesGapAsk(withPendingProjectIgnoreGapAsk(withPendingTrustAnchorGuidanceAsk(withPendingVerifyContractAsk(withPendingPushApprovalSetupAsk(withPendingAuthorIdentityAsk(";
  const occurrences = source.split(composedChain).length - 1;
  assert.equal(occurrences, 1,
    "the five-wrapper ask chain must be composed through one named helper, never hand-copied a second time");
});

// D210 / G15 (merged first onboarding round), restated contract for the Codex first-restart
// boundary: while the project material is still to be captured, the primary action is the
// read-only `inspect` step (never a mutation, never a separate consent question), and the ONE
// question the PO is asked rides along as the merged initial-answers ask in nextAction.pendingAsks:
// a collect-input that carries the unchanged `intake-consent-apply` command as its
// precedingApplyAction. Used by the first-restart-ordering assertions of two cases below, whose
// intent (a fresh repository must still be taken through intake before anything else, and the
// progress action must stay exact and copy-safe) is unchanged -- only the old two-round shape
// (a standalone consent collect-input as the primary action) was replaced by the merged round.
function assertMergedFirstRoundOnCodexBoundary(result, label) {
  const primary = result.nextAction;
  assert.equal(primary.kind, "command",
    `${label}: the primary action is the read-only step that leads to the merged first-round ask`);
  assert.equal(primary.argv[1], "inspect", `${label}: the read-only step is the lifecycle inspect`);
  assert.equal(primary.mutation, false, `${label}: the primary step mutates nothing`);
  assert.notEqual(primary.requiresConfirmation, true, `${label}: the primary step needs no confirmation`);
  assert.notEqual(primary.applyAction?.argv?.[1], "intake-consent-apply",
    `${label}: no separate intake-consent question sits beside the merged ask`);
  const asks = primary.pendingAsks ?? [];
  const merged = asks.filter((ask) => ask.kind === "collect-input" && ask.precedingApplyAction?.argv?.[1] === "intake-consent-apply");
  assert.equal(merged.length, 1, `${label}: exactly one merged first-round ask carries the consent command`);
  const names = (merged[0].inputs ?? []).map((entry) => entry.name);
  assert.ok(names.includes("profile") && names.includes("projectDescription"),
    `${label}: the merged ask also collects the consent inputs (profile, projectDescription) -- the PO is still asked`);
  assert.equal(asks.filter((ask) => ask.applyAction?.argv?.[1] === "intake-consent-apply").length, 0,
    `${label}: the consent command is carried only as the merged ask's precedingApplyAction`);
  return merged[0];
}

// Regression for backlog 2026-08-18-po-key-trust-anchor-onboarding.md and
// 2026-08-28-onboarding-must-bootstrap-the-trust-anchor-once.md. A machine
// that already held a signing key used to leave every fresh project on it
// with no propagated trust anchor: the first human-override ceremony then
// discovered the absence as HGO-TRUST-ANCHOR-MISSING, a circularity nothing
// in the flow had explained. Onboarding now MATERIALIZES the anchor in the
// same transaction that writes the rest of the fresh baseline, and the older
// "here is a snippet, paste it yourself" guidance survives only for the one
// case the seed cannot reach -- a repository that already owns a policy file
// (every write site is create-only, `flag: "wx"`) without the anchor.
test("apply-portable-seed --activate seeds the machine's trust anchor into a fresh repository, and still guides one that already owns an anchorless policy", () => {
  const seeded = root();
  const preexisting = root();
  const keyDir = root();
  const invoke = (args, deps) => {
    let output = "";
    const code = onboardingCli(args, { deps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  try {
    const publicKeySha256 = "a".repeat(64);
    writeFileSync(
      join(keyDir, "trust-policy.json"),
      `${JSON.stringify({ keyReference: "po-key-1", publicKeySha256, humanName: "André" }, null, 2)}\n`,
    );
    const machineHasKey = { ...fakeDeps, readMachinePlane() {
      return {
        status: "valid",
        plane: {
          schema: "pipeline.machine-plane.v1", poKeyDirectory: keyDir, pushApprovalDefault: "signature",
          routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-08T00:00:00.000Z",
        },
      };
    } };

    // (a) A fresh repository on a machine that has a key: the anchor is
    // MATERIALIZED, not explained. Nothing is left to ask, so the guidance
    // stays silent -- and seeding it changes neither the lifecycle's own
    // resting status nor the primary chained nextAction.
    const planned = invoke(["plan", "--root", seeded, "--runner", "codex"], machineHasKey);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const applied = invoke(["apply-portable-seed", "--root", seeded, "--plan-sha256", digest, "--activate", "--runner", "codex"], machineHasKey);
    assert.equal(applied.code, 0);
    assert.ok(applied.result.diagnostics.some(entry => entry.code === "first_restart_material_capture_required"));
    assert.equal(applied.result.status, "intake-required",
      "a public trust anchor does not substitute for captured project material");
    // D210/G15: first-restart intake ordering is preserved in the merged-round shape (read-only
    // inspect as the primary step, the one merged ask in pendingAsks), not as a separate consent question.
    assertMergedFirstRoundOnCodexBoundary(applied.result,
      "the returned primary action preserves first-restart intake ordering");
    const policyBytes = readFileSync(join(seeded, "project", "critical-human-proof.json"), "utf8");
    const policy = JSON.parse(policyBytes);
    assert.equal(policy.schema, "pipeline.critical-human-proof-policy.v3");
    assert.deepEqual(policy.requiredKinds, ["push"]);
    assert.deepEqual(policy.trustAnchors, [{ keyReference: "po-key-1", publicKeySha256 }]);
    assert.equal(policyBytes.includes(keyDir), false,
      "the seeded anchor carries the key's public digest and its own reference only -- never the key's filesystem location, which is machine-specific and not this project's to record");
    assert.equal(Object.prototype.hasOwnProperty.call(applied.result, "trustAnchorGuidanceAction"), false,
      "an anchor onboarding itself just materialized leaves nothing to ask about");
    assert.equal(applied.result.pushApprovalSetupAction.kind, "collect-input",
      "the per-repository push-approval confirm is orthogonal to the trust anchor and still fires");

    // (b) A repository that already owns an anchorless policy file. Every
    // write site for these bytes is create-only (`flag: "wx"`), so the seed
    // deliberately never rewrites one -- which is precisely the case the
    // older guidance still exists for. Onboard cleanly first (pre-seeding
    // project/ before "plan" runs confuses the planner into a different
    // repository state, not what this case means to test), then replace the
    // materialized file with an anchorless one and replay the identical
    // apply call (zero-write, same digest): v4Inspection re-reads the actual
    // file fresh each time, so the replay observes the edit exactly as a real
    // PO commit would be observed.
    const quietPlanned = invoke(["plan", "--root", preexisting, "--runner", "codex"], machineHasKey);
    const quietDigest = quietPlanned.result.nextAction.argv[quietPlanned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    const firstApplied = invoke(["apply-portable-seed", "--root", preexisting, "--plan-sha256", quietDigest, "--activate", "--runner", "codex"], machineHasKey);
    assert.equal(firstApplied.code, 0);
    writeFileSync(
      join(preexisting, "project", "critical-human-proof.json"),
      `${JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push"] }, null, 2)}\n`,
    );
    const guided = invoke(["apply-portable-seed", "--root", preexisting, "--plan-sha256", quietDigest, "--activate", "--runner", "codex"], machineHasKey);
    assert.equal(guided.code, 0);
    // QG-04 -- examiner ADAPTED (superseded route), not weakened. A machine that holds a key,
    // onboarding a repository that owns an anchorless policy, used to be handed human-edit guidance
    // (collect-input text carrying the key's digest, reference and human name, plus the GS-2
    // no-agent-write disclosure). The product now routes exactly that state to the fixed
    // Source-owned, read-only public-anchor planner instead: project-onboarding-v3.mjs
    // proposeTrustAnchorMaterializationAction -> `plan-existing-trust-anchor`, introduced in
    // d02409a8a (a checkpoint commit) and documented at withPendingTrustAnchorGuidanceAsk
    // ("routes to the fixed public-only planner ... rather than requiring a done/skip
    // acknowledgment") and at the 2026-08-19 PO-decision block above observeLocalTrustAnchorPointer.
    // That action carries no guidance text, so its shape is pinned instead, including the property
    // the old case also protected: the key's filesystem location is never exposed. Block (c)'s
    // silence assertion below is unchanged.
    const guidedAnchor = guided.result.trustAnchorGuidanceAction;
    assert.equal(guidedAnchor.kind, "command");
    assert.equal(guidedAnchor.argv[1], "plan-existing-trust-anchor");
    assert.ok(guidedAnchor.argv.includes("--root"));
    assert.equal(guidedAnchor.mutation, false);
    assert.notEqual(guidedAnchor.requiresConfirmation, true);
    assert.equal(guidedAnchor.expected.schema, "pipeline.existing-public-trust-anchor-materialization.v1");
    assert.deepEqual(guidedAnchor.expected.statuses, ["planned", "not-required"]);
    assert.equal(JSON.stringify(guidedAnchor).includes(keyDir), false,
      "the planner action never exposes the key's filesystem location as a caller selector");

    // (c) That same repository once the matching anchor is on record: no
    // proposal, silence is correct.
    writeFileSync(
      join(preexisting, "project", "critical-human-proof.json"),
      `${JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: "po-key-1", publicKeySha256 }] }, null, 2)}\n`,
    );
    const quietApplied = invoke(["apply-portable-seed", "--root", preexisting, "--plan-sha256", quietDigest, "--activate", "--runner", "codex"], machineHasKey);
    assert.equal(quietApplied.code, 0);
    assert.equal(Object.prototype.hasOwnProperty.call(quietApplied.result, "trustAnchorGuidanceAction"), false,
      "a repository that already committed the matching anchor must not be asked again");
  } finally { dispose(seeded); dispose(preexisting); dispose(keyDir); }
});

// NVA-V1-KEYDIRPTR (backlog: 2026-08-28-a-dead-key-directory-pointer-is-
// permanent-and-silent.md): observeLocalTrustAnchorPointer distinguishes a
// broken pointer (a directory IS recorded, but trust-policy.json does not
// resolve there -- the exact shape measured live on the development machine,
// scratch/probe-machine-plane.mjs) from a genuine no-key machine (no plane,
// or no directory recorded). These previously folded into ONE
// indistinguishable detectExistingLocalTrustAnchor() null.
// freshCriticalHumanProofPolicyBytes must keep seeding the bare v1 fallback
// in the genuine no-key case either way -- narrowing detection must never
// make an absent key look present.
test("NVA-V1-KEYDIRPTR: observeLocalTrustAnchorPointer distinguishes a broken pointer from a genuine no-key machine, and freshCriticalHumanProofPolicyBytes still seeds bare v1 for the genuine no-key case", () => {
  const deadDirectory = mkdtempSync(join(tmpdir(), "nva-v1-keydirptr-dead-"));
  rmSync(deadDirectory, { recursive: true, force: true }); // simulate the vanished pointer
  const liveDirectory = mkdtempSync(join(tmpdir(), "nva-v1-keydirptr-live-"));
  try {
    // Case 1: no machine plane at all -- genuine no-key.
    const noPlaneFs = { readMachinePlane: () => ({ status: "absent", plane: null }), existsSync, readFileSync };
    const noPlane = observeLocalTrustAnchorPointer(noPlaneFs);
    assert.equal(noPlane.status, "no-plane");
    assert.equal(noPlane.anchor, null);
    assert.equal(JSON.parse(freshCriticalHumanProofPolicyBytes(noPlaneFs)).schema, "pipeline.critical-human-proof-policy.v1");

    // Case 2: a valid plane, but no directory recorded -- also genuine no-key.
    const noDirFs = {
      readMachinePlane: () => ({
        status: "valid",
        plane: { schema: "pipeline.machine-plane.v1", poKeyDirectory: null, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-08T00:00:00.000Z" },
      }),
      existsSync, readFileSync,
    };
    const noDir = observeLocalTrustAnchorPointer(noDirFs);
    assert.equal(noDir.status, "no-directory");
    assert.equal(noDir.anchor, null);
    assert.equal(JSON.parse(freshCriticalHumanProofPolicyBytes(noDirFs)).schema, "pipeline.critical-human-proof-policy.v1");

    // Case 3: a directory IS recorded, but does not resolve -- a REPAIRABLE
    // FAULT, and it must not read as the same status as cases 1/2 above.
    const brokenFs = {
      readMachinePlane: () => ({
        status: "valid",
        plane: { schema: "pipeline.machine-plane.v1", poKeyDirectory: deadDirectory, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-08T00:00:00.000Z" },
      }),
      existsSync, readFileSync,
    };
    const broken = observeLocalTrustAnchorPointer(brokenFs);
    assert.equal(broken.status, "broken-pointer");
    assert.equal(broken.anchor, null);
    assert.notEqual(broken.status, noPlane.status, "a broken pointer must not read as the same status as a genuine no-key machine");
    assert.notEqual(broken.status, noDir.status, "a broken pointer must not read as the same status as a genuine no-key machine");
    // The seed itself is still the bare v1 fallback here too -- this task
    // narrows DETECTION; it never makes an absent key look present.
    assert.equal(JSON.parse(freshCriticalHumanProofPolicyBytes(brokenFs)).schema, "pipeline.critical-human-proof-policy.v1");

    // Case 4 ("found"): a real anchor at a directory that DOES resolve --
    // unchanged behaviour, still surfaced through the same function.
    const publicKeySha256 = "b".repeat(64);
    writeFileSync(join(liveDirectory, "trust-policy.json"), `${JSON.stringify({ keyReference: "po-key-live", publicKeySha256 }, null, 2)}\n`);
    const liveFs = {
      readMachinePlane: () => ({
        status: "valid",
        plane: { schema: "pipeline.machine-plane.v1", poKeyDirectory: liveDirectory, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-08T00:00:00.000Z" },
      }),
      existsSync, readFileSync,
    };
    const found = observeLocalTrustAnchorPointer(liveFs);
    assert.equal(found.status, "found");
    assert.equal(found.anchor.publicKeySha256, publicKeySha256);
    assert.equal(JSON.parse(freshCriticalHumanProofPolicyBytes(liveFs)).trustAnchors[0].publicKeySha256, publicKeySha256);
  } finally {
    rmSync(liveDirectory, { recursive: true, force: true });
  }
});

// NVA-V6-ANCHORREPORT (backlog: 2026-08-28-a-dead-key-directory-pointer-is-
// permanent-and-silent.md, Direction #1): the two dead-pointer statuses
// `observeLocalTrustAnchorPointer()` already distinguishes ("broken-pointer",
// "malformed-policy") must each raise their OWN ask through the real
// apply-portable-seed CLI flow -- not just be typed correctly in isolation
// (the test above), but actually reach `trustAnchorGuidanceAction` instead of
// being swallowed by the `anchor === null` branch a genuine no-key machine
// also takes.
//
// Part (c) below originally pinned "no-directory raises no ask at all" --
// NVA-V17-NOKEYASK (backlog: 2026-08-28-onboarding-must-bootstrap-the-trust-
// anchor-once.md) deliberately supersedes exactly that: a genuine no-key
// machine now raises its OWN distinct, informational ask too (see the
// dedicated NVA-V17-NOKEYASK test below for the full assertion set on that
// ask's shape and its "no-plane" sibling). Part (c) here is updated to match
// -- the two dead-pointer asks (a)/(b) above are untouched by this dispatch.
test("NVA-V6-ANCHORREPORT: a broken pointer and a malformed policy each raise their own distinct, informational ask; a genuine no-key machine now raises its own distinct ask too (NVA-V17-NOKEYASK)", () => {
  const brokenRoot = root();
  const malformedRoot = root();
  const noDirRoot = root();
  const brokenKeyDir = mkdtempSync(join(tmpdir(), "nva-v6-anchorreport-broken-"));
  rmSync(brokenKeyDir, { recursive: true, force: true }); // recorded, but vanished -- broken-pointer
  const malformedKeyDir = mkdtempSync(join(tmpdir(), "nva-v6-anchorreport-malformed-"));
  writeFileSync(join(malformedKeyDir, "trust-policy.json"), `${JSON.stringify({ notAKeyReference: true }, null, 2)}\n`);
  const invoke = (args, deps) => {
    let output = "";
    const code = onboardingCli(args, { deps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  const depsWithKeyDir = (poKeyDirectory) => ({
    ...fakeDeps,
    readMachinePlane() {
      return {
        status: "valid",
        plane: {
          schema: "pipeline.machine-plane.v1", poKeyDirectory, pushApprovalDefault: "signature",
          routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-08T00:00:00.000Z",
        },
      };
    },
  });
  const applyFresh = (rootDir, deps) => {
    const planned = invoke(["plan", "--root", rootDir, "--runner", "codex"], deps);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    return invoke(["apply-portable-seed", "--root", rootDir, "--plan-sha256", digest, "--activate", "--runner", "codex"], deps);
  };
  try {
    // (a) broken-pointer: the directory is recorded but does not resolve.
    const broken = applyFresh(brokenRoot, depsWithKeyDir(brokenKeyDir));
    assert.equal(broken.code, 0);
    const brokenAction = broken.result.trustAnchorGuidanceAction;
    assert.equal(brokenAction.kind, "collect-input");
    assert.equal(brokenAction.mutation, false);
    assert.equal(Object.prototype.hasOwnProperty.call(brokenAction, "executable"), false,
      "informational only -- nothing agent-runnable to repair the pointer");
    assert.equal(Object.prototype.hasOwnProperty.call(brokenAction, "argv"), false,
      "informational only -- nothing agent-runnable to repair the pointer");
    assert.equal(brokenAction.guidance.includes(brokenKeyDir), true, "must name the recorded directory");
    assert.match(brokenAction.guidance, /no readable trust-policy\.json resolves there/u);
    assert.match(brokenAction.guidance, /PO repairs it themselves|repair it themselves/u);

    // (b) malformed-policy: the directory resolves and the file parses, but
    // its shape is invalid -- a DIFFERENT repair from (a), and the message
    // must say so distinctly rather than merging the two.
    const malformed = applyFresh(malformedRoot, depsWithKeyDir(malformedKeyDir));
    assert.equal(malformed.code, 0);
    const malformedAction = malformed.result.trustAnchorGuidanceAction;
    assert.equal(malformedAction.kind, "collect-input");
    assert.equal(malformedAction.mutation, false);
    assert.equal(Object.prototype.hasOwnProperty.call(malformedAction, "executable"), false,
      "informational only -- nothing agent-runnable to repair the policy");
    assert.equal(Object.prototype.hasOwnProperty.call(malformedAction, "argv"), false,
      "informational only -- nothing agent-runnable to repair the policy");
    assert.equal(malformedAction.guidance.includes(malformedKeyDir), true, "must name the recorded directory");
    assert.match(malformedAction.guidance, /do not parse into a valid trust anchor|malformed/u);

    // The two asks must not read as the same message, and must not share
    // their `collect-input` field name either.
    assert.notEqual(brokenAction.guidance, malformedAction.guidance,
      "a missing file and a broken file are different repairs and must not be merged into one message");
    assert.notEqual(brokenAction.input.name, malformedAction.input.name);

    // (c) no-directory: the genuine no-key case (pinned at the ASK level,
    // where the original bug actually lived -- observeLocalTrustAnchorPointer
    // was already typed correctly, this is the caller that used to collapse
    // it back into silence). NVA-V17-NOKEYASK: now raises its own distinct
    // ask, never the same message/input.name as (a)'s broken-pointer or
    // (b)'s malformed-policy ask above.
    const noDir = applyFresh(noDirRoot, depsWithKeyDir(null));
    assert.equal(noDir.code, 0);
    const noDirAction = noDir.result.trustAnchorGuidanceAction;
    assert.equal(noDirAction.kind, "collect-input");
    assert.equal(noDirAction.mutation, false);
    assert.equal(Object.prototype.hasOwnProperty.call(noDirAction, "executable"), false,
      "informational only -- nothing agent-runnable to create a key");
    assert.equal(Object.prototype.hasOwnProperty.call(noDirAction, "argv"), false,
      "informational only -- nothing agent-runnable to create a key");
    assert.match(noDirAction.guidance, /no recorded PO signing key/u);
    assert.equal(noDirAction.applyAction.kind, "command");
    const noDirNames = noDirAction.inputs.map((input) => input.name);
    assert.equal(noDirNames.includes(brokenAction.input.name), false);
    assert.equal(noDirNames.includes(malformedAction.input.name), false);
    assert.notEqual(noDirAction.guidance, brokenAction.guidance);
    assert.notEqual(noDirAction.guidance, malformedAction.guidance);
  } finally {
    dispose(brokenRoot); dispose(malformedRoot); dispose(noDirRoot);
    rmSync(malformedKeyDir, { recursive: true, force: true });
  }
});

// NVA-V17-NOKEYASK (backlog: 2026-08-28-onboarding-must-bootstrap-the-trust-
// anchor-once.md and 2026-08-28-a-v1-trust-anchor-makes-the-signature-push-
// route-functionless.md): a machine with no PO signing key at all -- neither
// status `observeLocalTrustAnchorPointer()` reports for a genuine absence
// ("no-plane": no valid machine plane; "no-directory": a valid plane with no
// poKeyDirectory recorded) -- used to reach `ready` having been told nothing
// about it: `freshCriticalHumanProofPolicyBytes` seeds a bare v1 policy with
// no trust anchor, `pushGateSatisfiable` stays false, and no ask fires. This
// closes that silence with one new informational ask, reachable on BOTH
// statuses and on both the apply-portable-seed and the ordinary inspect
// composition path.
test("NVA-V17-NOKEYASK: a machine with no PO signing key gets one structured public-driver bootstrap action on both absence states and composition paths", () => {
  const noPlaneRoot = root();
  const noDirRoot = root();
  const readyRoot = root();
  const invoke = (args, deps) => {
    let output = "";
    const code = onboardingCli(args, { deps, write: (chunk) => { output += chunk; } });
    return { code, result: JSON.parse(output) };
  };
  const applyFresh = (rootDir, deps) => {
    const planned = invoke(["plan", "--root", rootDir, "--runner", "codex"], deps);
    const digest = planned.result.nextAction.argv[planned.result.nextAction.argv.indexOf("--plan-sha256") + 1];
    return invoke(["apply-portable-seed", "--root", rootDir, "--plan-sha256", digest, "--activate", "--runner", "codex"], deps);
  };
  const noPlaneDeps = { ...fakeDeps, readMachinePlane() { return { status: "absent", plane: null }; } };
  try {
    // (a) no-plane: no valid machine plane at all.
    const noPlane = applyFresh(noPlaneRoot, noPlaneDeps);
    assert.equal(noPlane.code, 0);
    const noPlaneAction = noPlane.result.trustAnchorGuidanceAction;
    assert.ok(noPlaneAction, "a no-plane machine must raise the guided setup ask");
    assert.equal(noPlaneAction.kind, "collect-input");
    assert.equal(noPlaneAction.mutation, false, "collecting answers itself does not mutate");
    assert.deepEqual(noPlaneAction.inputs.map((input) => input.name), [
      "trustAnchorSetupMode", "trustAnchorDirectory", "trustAnchorHumanName", "trustAnchorExistingKeyPath",
    ]);
    assert.equal(noPlaneAction.applyAction.kind, "command");
    assert.equal(noPlaneAction.applyAction.requiresConfirmation, true,
      "the attended setup action cannot execute before the PO confirms its four answers");
    assert.equal(noPlaneAction.applyAction.expected.schema, "pipeline.onboarding-init.v1");
    assert.match(noPlaneAction.applyAction.argv[0], /onboarding-init\.mjs$/u);
    assert.equal(noPlaneAction.applyAction.argv.includes("po-human-approval.mjs"), false);
    assert.equal(noPlaneAction.applyAction.argv[noPlaneAction.applyAction.argv.indexOf("--root") + 1], noPlaneRoot);
    assert.equal(noPlaneAction.applyAction.argv[noPlaneAction.applyAction.argv.indexOf("--runner") + 1], "codex");
    for (const flag of ["--trust-anchor-mode", "--trust-anchor-directory", "--trust-anchor-human-name", "--trust-anchor-existing-key"]) {
      assert.ok(noPlaneAction.applyAction.argv.includes(flag), `${flag} is carried by the one bounded action`);
    }
    assert.doesNotMatch(noPlaneAction.guidance, /THEMSELVES|outside this session/u);
    assert.match(noPlaneAction.guidance, /existing.*new|new.*existing/u);

    // (b) no-directory: a valid plane, but no poKeyDirectory recorded --
    // fakeDeps's own default shape. The same "genuine absence" message, not
    // a distinct one per status: there is nothing status-specific to say.
    const noDir = applyFresh(noDirRoot, fakeDeps);
    assert.equal(noDir.code, 0);
    const noDirAction = noDir.result.trustAnchorGuidanceAction;
    assert.ok(noDirAction, "a no-directory machine must raise the new informational ask");
    assert.deepEqual(
      { ...noDirAction, applyAction: { ...noDirAction.applyAction, argv: noDirAction.applyAction.argv.map((value) => value === noDirRoot ? noPlaneRoot : value) } },
      noPlaneAction,
      "no-plane and no-directory differ only by the repository path bound into applyAction",
    );

    // Distinguishable from the two dead-pointer asks (own input.name).
    assert.equal(noDirAction.inputs.some((input) => input.name === "trustAnchorPointerRepairAcknowledged"), false);
    assert.equal(noDirAction.inputs.some((input) => input.name === "trustAnchorPolicyRepairAcknowledged"), false);

    // The ask reaches the ORDINARY inspect path too (NVA-V13-ASKWINDOW's
    // nextAction.pendingAsks channel), not only apply-portable-seed --
    // the path a re-entrant session actually uses, broken until cceafb06.
    const inspected = invoke(["inspect", "--root", noDirRoot, "--runner", "codex"], fakeDeps);
    assert.equal(inspected.code, 0);
    assert.equal(inspected.result.status, noDir.result.status);
    const pendingNames = (inspected.result.nextAction?.pendingAsks ?? []).flatMap((ask) => (ask.inputs ?? [ask.input]).map((input) => input?.name));
    assert.ok(pendingNames.includes("trustAnchorSetupMode"),
      "an ordinary inspect must surface the same no-key ask apply-portable-seed already published");
    const pendingAsk = inspected.result.nextAction.pendingAsks.find((ask) => ask.inputs?.some((input) => input.name === "trustAnchorSetupMode"));
    assert.equal(pendingAsk.mutation, false);
    assert.equal(pendingAsk.applyAction.kind, "command");

    // The `ready` status is unaffected -- checked against the REAL,
    // unliftable, fail-closed ready gate, not a hand-typed shape assumption.
    // fakeDeps's own default machine plane (poKeyDirectory: null) is exactly
    // the "no-directory" case this dispatch adds an ask for, so this also
    // proves a project with no signing key still reaches "ready" and exposes
    // only the closed inspect handoff for its draft feature.
    const barrier = initializeRestartRequiredRoot(readyRoot);
    clearRuntimeBarrier(readyRoot, barrier);
    completeKickoff(readyRoot);
    const readyObserved = inspectProjectOnboardingV3({ rootDir: readyRoot, intent: "onboarding", runner: "codex", deps: fakeDeps });
    assert.equal(readyObserved.status, "ready");
    assertPlanLifecycleInspectAction(readyObserved.nextAction);
    const readyReceipt = requireProjectOnboardingReady({
      rootDir: readyRoot,
      intent: "onboarding",
      runner: "codex",
      inspect: ({ rootDir: r, intent: i, runner: rn }) => inspectProjectOnboardingV3({ rootDir: r, intent: i, runner: rn, deps: fakeDeps }),
    });
    assert.equal(readyReceipt.status, "ready");
    assert.equal(readyReceipt.schema, "pipeline.project-onboarding-ready-gate.v1");

    // freshCriticalHumanProofPolicyBytes must keep seeding exactly the bare
    // v1 fallback for the genuine no-key case -- this dispatch adds a
    // message, it does not change what is seeded (pinned already by
    // NVA-V1-KEYDIRPTR; re-asserted here at this test's own fixtures too).
    assert.equal(JSON.parse(freshCriticalHumanProofPolicyBytes(noPlaneDeps)).schema, "pipeline.critical-human-proof-policy.v1");
    assert.equal(JSON.parse(freshCriticalHumanProofPolicyBytes(fakeDeps)).schema, "pipeline.critical-human-proof-policy.v1");
  } finally {
    dispose(noPlaneRoot); dispose(noDirRoot); dispose(readyRoot);
  }
});

// NVA-R24-TRUSTANCHOR (backlog: 2026-08-28-onboarding-must-bootstrap-the-trust-
// anchor-once.md): `trustAnchorAvailability` (READY_ONLY_RESULT_FIELD_BUILDERS
// above) is shape-pinned in project-onboarding-ready-gate.test.mjs, but its
// REAL computed value -- for a genuine fresh onboarding, not a hand-typed
// fixture -- was never exercised on either branch. This is the acceptance
// criterion itself: "a fresh repository ends init with either a working
// anchor or a recorded, reported absence".
test("NVA-R24-TRUSTANCHOR: trustAnchorAvailability reports the real absent/present state at the ready gate", () => {
  const noKeyRoot = root();
  const keyedRoot = root();
  const keyDir = root();
  try {
    // (a) absence branch: fakeDeps' own default machine plane has no
    // poKeyDirectory recorded -- the genuine no-key case.
    const noKeyBarrier = initializeRestartRequiredRoot(noKeyRoot);
    clearRuntimeBarrier(noKeyRoot, noKeyBarrier);
    completeKickoff(noKeyRoot);
    const absentObserved = inspectProjectOnboardingV3({ rootDir: noKeyRoot, intent: "onboarding", runner: "codex", deps: fakeDeps });
    assert.equal(absentObserved.status, "ready");
    assert.equal(absentObserved.trustAnchorAvailability, "absent");

    // (b) working-anchor branch: a machine that already holds a signing key.
    const publicKeySha256 = "c".repeat(64);
    writeFileSync(join(keyDir, "trust-policy.json"), `${JSON.stringify({ keyReference: "po-key-ready", publicKeySha256, humanName: "Ready Test" }, null, 2)}\n`);
    const machineHasKey = { ...fakeDeps, readMachinePlane() {
      return {
        status: "valid",
        plane: {
          schema: "pipeline.machine-plane.v1", poKeyDirectory: keyDir, pushApprovalDefault: "signature",
          routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-08T00:00:00.000Z",
        },
      };
    } };
    const keyedBarrier = initializeRestartRequiredRoot(keyedRoot, machineHasKey);
    clearRuntimeBarrier(keyedRoot, keyedBarrier);
    completeKickoff(keyedRoot, "Build a safe project", machineHasKey);
    const presentObserved = inspectProjectOnboardingV3({ rootDir: keyedRoot, intent: "onboarding", runner: "codex", deps: machineHasKey });
    assert.equal(presentObserved.status, "ready");
    assert.equal(presentObserved.trustAnchorAvailability, "present");
  } finally {
    dispose(noKeyRoot); dispose(keyedRoot); dispose(keyDir);
  }
});

// NVA-R24-TRUSTANCHOR (backlog: 2026-08-28-onboarding-must-bootstrap-the-trust-
// anchor-once.md, Direction #1): "an existing key directory is detected and
// reused when present -- never silently overwritten". Every write site for
// `project/critical-human-proof.json` is create-only, so nothing in this
// codebase currently has a write path to `poKeyDirectory` at all -- this test
// pins that as an explicit, observable fact (byte-for-byte, full directory
// listing) rather than leaving it as an absence of a code path nobody
// measured.
test("NVA-R24-TRUSTANCHOR: a pre-existing key directory is reused byte-for-byte, never written to, by the onboarding transaction", () => {
  const keyedRoot = root();
  const keyDir = root();
  try {
    const publicKeySha256 = "d".repeat(64);
    const trustPolicyPath = join(keyDir, "trust-policy.json");
    const originalBytes = `${JSON.stringify({ keyReference: "po-key-byteforbyte", publicKeySha256, humanName: "Byte Test" }, null, 2)}\n`;
    writeFileSync(trustPolicyPath, originalBytes);
    const entriesBefore = readdirSync(keyDir).sort();

    const machineHasKey = { ...fakeDeps, readMachinePlane() {
      return {
        status: "valid",
        plane: {
          schema: "pipeline.machine-plane.v1", poKeyDirectory: keyDir, pushApprovalDefault: "signature",
          routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-08T00:00:00.000Z",
        },
      };
    } };
    const barrier = initializeRestartRequiredRoot(keyedRoot, machineHasKey);
    clearRuntimeBarrier(keyedRoot, barrier);
    completeKickoff(keyedRoot, "Build a safe project", machineHasKey);
    const observed = inspectProjectOnboardingV3({ rootDir: keyedRoot, intent: "onboarding", runner: "codex", deps: machineHasKey });
    assert.equal(observed.status, "ready");
    assert.equal(observed.trustAnchorAvailability, "present",
      "the key directory must actually have been read and reused, not merely left untouched by accident");

    assert.deepEqual(readdirSync(keyDir).sort(), entriesBefore,
      "onboarding must never create or remove any file inside the reused key directory");
    assert.equal(readFileSync(trustPolicyPath, "utf8"), originalBytes,
      "onboarding must never modify the reused key directory's own trust-policy.json bytes");
  } finally {
    dispose(keyedRoot); dispose(keyDir);
  }
});

// NVA-R24-TRUSTANCHOR (backlog: 2026-08-28-onboarding-must-bootstrap-the-trust-
// anchor-once.md, acceptance criterion 3 / DoD check 5): closely simulates the
// exact circularity the item's "What happened" section describes -- the first
// human-override ceremony discovering the anchor's absence as
// HGO-TRUST-ANCHOR-MISSING (human-guard-override.mjs:3157-3168) only because
// `setup` never ran. `authorizeHumanGuardOverrideBySignature()` resolves its
// trust anchors through readCriticalHumanProofPolicy(rootDir) exactly as
// exercised here (human-guard-override.mjs's own resolution branch: a
// non-`ok` policy or an empty/absent `trustAnchors` set both fall straight
// through to that fail); a full signed ceremony additionally needs a real
// Ed25519 proof this test does not fabricate, so this pins the one precondition
// that previously made the ceremony unreachable regardless of proof validity.
//
// This is also the regression pin for the shape defect this dispatch found
// live (scratch/probe-trust-anchor-shape.mjs): the materialized v3 document
// omitted `waivedKinds`, which critical-human-proof-policy.mjs's own
// exactKeys() shape check requires on every v2/v3 document -- so the seeded
// anchor was rejected by its own consumer as CRITICAL-PROOF-POLICY-INVALID,
// reproducing the exact deadlock this function exists to prevent.
test("NVA-R24-TRUSTANCHOR: a freshly bootstrapped anchor is actually accepted by the same resolution the signed override ceremony uses -- no HGO-TRUST-ANCHOR-MISSING deadlock", () => {
  const keyedRoot = root();
  const keyDir = root();
  try {
    const publicKeySha256 = "e".repeat(64);
    writeFileSync(join(keyDir, "trust-policy.json"), `${JSON.stringify({ keyReference: "po-key-hgo", publicKeySha256, humanName: "HGO Test" }, null, 2)}\n`);
    const machineHasKey = { ...fakeDeps, readMachinePlane() {
      return {
        status: "valid",
        plane: {
          schema: "pipeline.machine-plane.v1", poKeyDirectory: keyDir, pushApprovalDefault: "signature",
          routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-08T00:00:00.000Z",
        },
      };
    } };
    const barrier = initializeRestartRequiredRoot(keyedRoot, machineHasKey);
    clearRuntimeBarrier(keyedRoot, barrier);
    completeKickoff(keyedRoot, "Build a safe project", machineHasKey);

    // The exact same read authorizeHumanGuardOverrideBySignature() performs
    // before it would otherwise fail("HGO-TRUST-ANCHOR-MISSING", ...).
    const policy = readCriticalHumanProofPolicy(keyedRoot);
    assert.equal(policy.ok, true, "the seeded policy document must parse as valid, never CRITICAL-PROOF-POLICY-INVALID");
    assert.equal(Array.isArray(policy.trustAnchors) && policy.trustAnchors.length > 0, true,
      "a non-empty resolved trustAnchors set is exactly what keeps authorizeHumanGuardOverrideBySignature() out of the HGO-TRUST-ANCHOR-MISSING branch");
    assert.equal(policy.trustAnchors[0].publicKeySha256, publicKeySha256);
  } finally {
    dispose(keyedRoot); dispose(keyDir);
  }
});

test("shared command renderer derives one copy-safe line from exact argv in a spaced root", () => {
  const path = root();
  try {
    const action = {
      kind: "command",
      executable: "node",
      argv: [
        ONBOARDING_SCRIPT,
        "kickoff",
        "plan",
        "--root",
        path,
        "--goal",
        "Ship safely; keep $(touch nope) as inert text",
      ],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-onboarding.v4",
        statuses: ["kickoff-required"],
      },
    };
    assert.equal(renderProjectOnboardingAction(action), [
      "node",
      ONBOARDING_SCRIPT,
      "kickoff",
      "plan",
      "--root",
      `'${path}'`,
      "--goal",
      "'Ship safely; keep $(touch nope) as inert text'",
    ].join(" "));
    assert.equal(renderProjectOnboardingAction({
      ...action,
      argv: [ONBOARDING_SCRIPT, "--goal", "owner's goal"],
    }), `node ${ONBOARDING_SCRIPT} --goal 'owner'\"'\"'s goal'`);
    const multiline = renderProjectOnboardingAction({
      ...action,
      argv: [ONBOARDING_SCRIPT, "--goal", "line one\nline two"],
    });
    assert.equal(multiline, `node ${ONBOARDING_SCRIPT} --goal $'line one\\nline two'`);
    assert.equal(/[\r\n]/u.test(multiline), false);
    assert.equal(existsSync(join(path, "nope")), false);
  } finally { dispose(path); }
});

test("matrix source/runtime progress actions are exact, diagnostic-bound, and copy-safe", () => {
  const empty = root(); const existing = root(); const legacy = root(); const runtime = root();
  const action = (argv, statuses, schema = "pipeline.project-onboarding.v4") => ({
    kind: "command",
    executable: "node",
    argv,
    mutation: false,
    requiresConfirmation: false,
    expected: { schema, statuses },
  });
  try {
    const portable = inspectProjectOnboardingV3({ runner: "codex", rootDir: empty, deps: fakeDeps });
    assert.equal(portable.status, "portable-seed-required");
    assert.equal(portable.repository.status, "local-uninitialized");
    assertDiagnostic(portable, "portable_seed_missing");
    assertSingleLineAction(portable.nextAction, action(
      [ONBOARDING_SCRIPT, "plan", "--root", empty, "--runner", "codex"],
      ["portable-seed-required"],
    ));

    hostGit(existing, ["init", "--initial-branch=main"]);
    writeFileSync(join(existing, "README.md"), "existing local Git project\n");
    const adoption = inspectProjectOnboardingV3({ runner: "codex", rootDir: existing, deps: fakeDeps });
    assert.equal(adoption.status, "adoption-required");
    assert.equal(adoption.repository.status, "local-valid-writable");
    assertDiagnostic(adoption, "adoption_required");
    assertSingleLineAction(adoption.nextAction, action(
      [ONBOARDING_SCRIPT, "plan", "--root", existing, "--runner", "codex"],
      ["adoption-required"],
    ));

    writeFileSync(join(legacy, "pipeline.user.yaml"), yaml(v0Source()));
    const migration = inspectProjectOnboardingV3({ runner: "codex", rootDir: legacy, deps: fakeDeps });
    assert.equal(migration.status, "migration-required");
    assertDiagnostic(migration, "migration_required");
    assertSingleLineAction(migration.nextAction, action(
      [MIGRATION_SCRIPT, "plan", "--root", legacy],
      ["ready", "noop"],
      "pipeline.runner-profile-migration-plan.v3",
    ));

    const portablePlan = planProjectOnboardingV3({ runner: "codex", rootDir: runtime, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(portablePlan, {
      rootDir: runtime,
      activate: true,
      deps: fakeDeps,
    }).status, "applied");
    const captureRequired = inspectProjectOnboardingV3({runner: "codex", rootDir: runtime, deps: fakeDeps});
    assert.equal(captureRequired.status, "intake-required");
    // D210/G15: the first-restart progress step is the read-only inspect with the one merged ask
    // beside it (the old shape was a standalone consent collect-input); the diagnostic stays bound.
    assertMergedFirstRoundOnCodexBoundary(captureRequired, "matrix capture-required progress action");
    assert.ok(captureRequired.diagnostics.some(entry => entry.code === "first_restart_material_capture_required"));
    assert.equal(renderProjectOnboardingAction(captureRequired.nextAction).includes("\n"), false,
      "the merged-round progress action stays copy-safe on one line");
    captureFirstRestartFixtureInput(runtime, fakeDeps);
    const missing = inspectProjectOnboardingV3({ runner: "codex", rootDir: runtime, deps: fakeDeps });
    assert.equal(missing.status, "runtime-initialization-required");
    assert.equal(missing.runtime.status, "missing");
    assertDiagnostic(missing, "runtime_missing");
    // NVA-V13-ASKWINDOW: "runtime-initialization-required" is one of the
    // statuses an ordinary inspect now surfaces pending asks for (this
    // dispatch's own fix) -- the primary chained command below stays
    // byte-exact unchanged, but this still-unconfigured fixture's envelope
    // additionally carries nextAction.pendingAsks. The exact per-ask content
    // is pinned by the dedicated ask-step tests elsewhere in this file; this
    // assertion proves the primary command fields stay exact and the
    // pendingAsks channel is present, non-empty, and free of duplicates.
    const { pendingAsks, ...primaryNextAction } = missing.nextAction;
    assert.deepEqual(primaryNextAction, action(
      [ONBOARDING_SCRIPT, "plan-runtime", "--root", runtime, "--runner", "codex"],
      ["runtime-initialization-required"],
    ));
    assert.ok(Array.isArray(pendingAsks) && pendingAsks.length > 0,
      "a still-unconfigured fixture must carry at least one pending ask here");
    const askNames = pendingAsks.map((ask) => ask.input?.name ?? (ask.inputs ?? []).map((entry) => entry.name).join(","));
    assert.equal(new Set(askNames).size, askNames.length, "pendingAsks must carry no duplicate entries");
    const rendered = renderProjectOnboardingAction(missing.nextAction);
    assert.equal(typeof rendered, "string");
    assert.equal(rendered.includes("\n"), false);
    assert.ok(rendered.length > 0);
  } finally {
    dispose(empty); dispose(existing); dispose(legacy); dispose(runtime);
  }
});

test("the real legacy V0 frontdoor drives migration plan and exact activation before re-anchoring ready", () => {
  const path = root();
  const runDriverStep = (executable, argv) => {
    let stdout = "";
    let code;
    if (argv[0] === ONBOARDING_SCRIPT) {
      code = onboardingCli(argv.slice(1), {
        deps: fakeDeps,
        write: (chunk) => { stdout += chunk; },
      });
    } else if (argv[0] === MIGRATION_SCRIPT) {
      code = runnerProfileMigrationCli(argv.slice(1), {
        write: (chunk) => { stdout += chunk; },
        writePreview() {},
      });
    } else {
      throw new Error(`unexpected driver action: ${JSON.stringify({ executable, argv })}`);
    }
    return { status: code, stdout, stderr: "" };
  };
  try {
    // Build an actually ready V4 repository first, then replace only its
    // authority source with a real V0 fixture.  This makes the final anchor a
    // genuine readiness readback rather than a hand-written plan response.
    hostGit(path, ["init", "-q"]);
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps }).status, "ready");
    writeFileSync(join(path, "pipeline.user.yaml"), yaml(v0Source()));

    const result = driveOnboardingInit({ rootDir: path, runner: "codex", run: runDriverStep });
    assert.equal(result.outcome, "external-operator", JSON.stringify(result));
    assert.equal(result.externalOperator?.code, "MIGRATION-GATE-FILE-COMMIT-REQUIRED", JSON.stringify(result));
    assert.ok(Array.isArray(result.externalOperator?.uncommittedGateFiles) && result.externalOperator.uncommittedGateFiles.includes("pipeline.user.yaml"), JSON.stringify(result));
    assert.equal(result.stepsExecuted, 4);
    assert.deepEqual(result.steps.map((step) => step.argv), [
      [ONBOARDING_SCRIPT, "inspect", "--root", path, "--runner", "codex"],
      [MIGRATION_SCRIPT, "plan", "--root", path],
      [MIGRATION_SCRIPT, "apply", "--root", path, "--activate"],
      [ONBOARDING_SCRIPT, "inspect", "--root", path, "--runner", "codex"],
    ]);
    assert.equal(result.final?.status, "ready");

    // Simulate the external PO commit prescribed by externalOperator (hook-safe, no --no-verify).
    const commitGit = (args) => spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
      cwd: path,
      encoding: "utf8",
      shell: false,
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, LC_ALL: "C" },
    });
    const staged = commitGit(["add", "--", "pipeline.user.yaml"]);
    assert.equal(staged.status, 0, staged.stderr);
    const committed = commitGit(["commit", "-q", "-m", "chore(pipeline): commit runner-profile v3 migration", "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)", "--", "pipeline.user.yaml"]);
    assert.equal(committed.status, 0, committed.stderr);

    // The migrated authority is truly at rest: a fresh frontdoor inspection
    // remains ready and the real migration planner itself has no reverse
    // changes or activation action to offer.
    const rerun = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(rerun.status, "ready", JSON.stringify(rerun));
    assert.notDeepEqual(rerun.nextAction?.argv, [MIGRATION_SCRIPT, "plan", "--root", path]);
    const noop = planRunnerProfileMigrationV3({ rootDir: path });
    assert.equal(noop.status, "noop", JSON.stringify(noop));
    assert.deepEqual(noop.changes, []);
    assert.equal(noop.nextAction, null);
  } finally { dispose(path); }
});

test("every lifecycle plan exposes the exact digest-bound apply status contract and rendering", () => {
  const portableRoot = root(); const runtimeRoot = root();
  const applyAction = (argv, statuses) => ({
    kind: "command",
    executable: "node",
    argv,
    mutation: true,
    requiresConfirmation: true,
    expected: {
      schema: "pipeline.project-onboarding.v4",
      statuses,
    },
  });
  try {
    const portable = planProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: portableRoot,
      deps: fakeDeps,
      operation: "portable",
    });
    const portableDigest = portable.nextAction.argv[portable.nextAction.argv.indexOf("--plan-sha256") + 1];
    assert.match(assertSingleLineAction(portable.nextAction, applyAction(
      [ONBOARDING_SCRIPT, "apply-portable-seed", "--root", portableRoot, "--plan-sha256", portableDigest, "--activate", "--runner", "codex"],
      ["runtime-initialization-required", "restart-required", "kickoff-required", "intake-required", "intake-design-questions-required", "bootstrap-binding-required"],
    )), /'[^']*with spaces[^']*'/u);

    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: runtimeRoot, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, {
      rootDir: runtimeRoot,
      activate: true,
      deps: fakeDeps,
    }).status, "applied");
    captureFirstRestartFixtureInput(runtimeRoot, fakeDeps);
    const runtime = planProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: runtimeRoot,
      deps: fakeDeps,
      operation: "runtime",
    });
    const runtimeDigest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
    assertSingleLineAction(runtime.nextAction, applyAction(
      [ONBOARDING_SCRIPT, "initialize-runtime", "--root", runtimeRoot, "--plan-sha256", runtimeDigest, "--activate", "--runner", "codex"],
      ["restart-required"],
    ));
    assert.equal(applyProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: runtimeRoot,
      deps: fakeDeps,
      operation: "runtime",
      planSha256: runtimeDigest,
      activate: true,
    }).status, "restart-required");

    const implementor = join(runtimeRoot, ".codex", "agents", "implementor.toml");
    writeFileSync(implementor, readFileSync(implementor, "utf8").replace(/^model = ".*"$/mu, 'model = "repair-contract-drift"'));
    const repair = planProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: runtimeRoot,
      deps: fakeDeps,
      operation: "repair",
    });
    const repairDigest = repair.nextAction.argv[repair.nextAction.argv.indexOf("--plan-sha256") + 1];
    assertSingleLineAction(repair.nextAction, applyAction(
      [ONBOARDING_SCRIPT, "apply-repair", "--root", runtimeRoot, "--plan-sha256", repairDigest, "--activate", "--runner", "codex"],
      ["restart-required", "kickoff-required", "intake-required", "intake-design-questions-required", "bootstrap-binding-required", "ready"],
    ));
  } finally {
    dispose(portableRoot); dispose(runtimeRoot);
  }
});

test("a projection-current upgraded repository must establish a barrier before native readiness", () => {
  const path = root();
  try {
    const oldBarrier = initializeRestartRequiredRoot(path);
    removeRestartBarrierCas({
      rootDir: path,
      expectedRawSha256: oldBarrier.rawSha256,
      spawn: fakeGit,
    });
    assert.equal(validateV3BootstrapAuthority({ rootDir: path, deps: fakeDeps }).status, "projection-current");

    const observed = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(observed.status, "runtime-attestation-required");
    assert.equal(observed.runtime.status, "projection-current");
    assertDiagnostic(observed, "restart_required");
    assert.deepEqual(observed.nextAction.argv, [ONBOARDING_SCRIPT, "plan-readback", "--root", path, "--runner", "codex"]);

    const planned = planProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: path,
      deps: fakeDeps,
      operation: "readback",
    });
    const digest = planned.nextAction.argv[planned.nextAction.argv.indexOf("--plan-sha256") + 1];
    assert.deepEqual(planned.nextAction.argv, [
      ONBOARDING_SCRIPT,
      "apply-readback",
      "--root",
      path,
      "--plan-sha256",
      digest,
      "--activate",
      "--runner",
      "codex",
    ]);
    const beforeRuntime = treeSnapshot(join(path, ".codex"));
    const applied = applyProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: path,
      deps: fakeDeps,
      operation: "readback",
      planSha256: digest,
      activate: true,
    });
    assert.equal(applied.status, "restart-required");
    assert.equal(applied.runtime.status, "restart-required");
    assert.deepEqual(treeSnapshot(join(path, ".codex")), beforeRuntime);
    assert.equal(validateV3BootstrapAuthority({ rootDir: path, deps: fakeDeps }).status, "restart-required");
  } finally {
    dispose(path);
  }
});

test("a stale pending restart binding yields a replaceable readback plan", () => {
  const path = root();
  try {
    const stale = initializeRestartRequiredRoot(path);
    const legacyBarrier = {
      ...stale.barrier,
      launcherSha256: "f".repeat(64),
    };
    delete legacyBarrier.codexExecutablePath;
    writeFileSync(stale.paths.barrier, canonicalJson(legacyBarrier));

    const observed = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(observed.status, "runtime-attestation-required");
    assert.equal(observed.runtime.status, "projection-current");
    assertDiagnostic(observed, "restart_binding_drift");
    assert.deepEqual(observed.nextAction.argv, [
      ONBOARDING_SCRIPT,
      "plan-readback",
      "--root",
      path,
      "--runner",
      "codex",
    ]);

    const planned = planProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: path,
      deps: fakeDeps,
      operation: "readback",
    });
    const digest = planned.nextAction.argv[planned.nextAction.argv.indexOf("--plan-sha256") + 1];
    const applied = applyProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: path,
      deps: fakeDeps,
      operation: "readback",
      planSha256: digest,
      activate: true,
    });
    assert.equal(applied.status, "restart-required");
    const rebound = readRestartBarrier({ rootDir: path, spawn: fakeGit });
    assert.notEqual(rebound.rawSha256, stale.rawSha256);
    assert.notEqual(rebound.barrier.launcherSha256, "f".repeat(64));
    assert.equal(rebound.barrier.codexExecutablePath, stale.barrier.codexExecutablePath);
  } finally {
    dispose(path);
  }
});

const runtimeProbePermissionCodes = ["EACCES", "EPERM", "EROFS"];
const runtimeProbeFailureStages = ["create", "fstat", "write", "file-fsync", "close", "rename", "directory-fsync"];
let runtimeProbeSharedFixture = null;
let runtimeProbeExitCleanupInstalled = false;
let runtimeProbePendingCleanupPaths = [];

function installRuntimeProbeExitCleanup() {
  if (runtimeProbeExitCleanupInstalled) return;
  process.once("exit", () => {
    const paths = [
      ...runtimeProbePendingCleanupPaths,
      ...(runtimeProbeSharedFixture === null ? [] : [runtimeProbeSharedFixture.path]),
    ];
    runtimeProbeSharedFixture = null;
    runtimeProbePendingCleanupPaths = [];
    for (const path of paths) { try { dispose(path); } catch {} }
  });
  runtimeProbeExitCleanupInstalled = true;
}

function prepareRuntimeProbeSharedFixture() {
  installRuntimeProbeExitCleanup();
  const path = root();
  try {
    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, {
      rootDir: path,
      activate: true,
      deps: fakeDeps,
    }).status, "applied");
    const before = Object.freeze(treeSnapshot(path));
    runtimeProbeSharedFixture = Object.freeze({ path, before });
    return runtimeProbeSharedFixture;
  } catch (error) {
    try { dispose(path); } catch { runtimeProbePendingCleanupPaths.push(path); }
    throw error;
  }
}

function runRuntimeProbeFailureScenario(code, stage, plannedIndex, assignedShard, scopeKey, remainingByScope) {
  assert.equal(plannedIndex % SHARD_COUNT, assignedShard);
  if (shard !== null) assert.equal(assignedShard, shard);
  const remaining = remainingByScope.get(scopeKey);
  assert.ok(Number.isSafeInteger(remaining) && remaining > 0);
  let scenarioFailure = null;
  try {
    const fixture = runtimeProbeSharedFixture ?? prepareRuntimeProbeSharedFixture();
    const observed = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: fixture.path,
      deps: runtimeProbeFailureDeps(stage, code),
    });
    assert.equal(observed.status, "runtime-target-read-only", `${code}/${stage}`);
    assert.deepEqual(observed.runtime, {
      status: "target-read-only",
      sourceSha256: null,
      targetsSha256: null,
      barrierSha256: null,
      readbackSha256: null,
    }, `${code}/${stage}`);
    assertDiagnostic(observed, "runtime_target_read_only");
    assert.equal(observed.nextAction, null);
    assert.equal(JSON.stringify(observed).includes("synthetic runtime target"), false);
    const after = treeSnapshot(fixture.path);
    assert.deepEqual(after, fixture.before, `${code}/${stage}`);
    assert.equal(Object.keys(after).some((entry) => entry.includes(".pipeline-runtime-capability-")), false);
  } catch (error) {
    scenarioFailure = error;
    const failedFixture = runtimeProbeSharedFixture;
    runtimeProbeSharedFixture = null;
    if (failedFixture !== null) {
      try { dispose(failedFixture.path); } catch { runtimeProbePendingCleanupPaths.push(failedFixture.path); }
    }
    throw error;
  } finally {
    const left = remaining - 1;
    remainingByScope.set(scopeKey, left);
    if (left === 0 && runtimeProbeSharedFixture !== null) {
      const lastFixture = runtimeProbeSharedFixture;
      runtimeProbeSharedFixture = null;
      try { dispose(lastFixture.path); }
      catch (error) {
        runtimeProbePendingCleanupPaths.push(lastFixture.path);
        if (scenarioFailure === null) throw error;
      }
    }
  }
}

const runtimeProbeScenarios = runtimeProbePermissionCodes.flatMap((code) =>
  runtimeProbeFailureStages.map((stage) => ({ code, stage })));
const firstScenarioIndex = declared;
const plannedScenarios = runtimeProbeScenarios.map((scenario, ordinal) => ({
  ...scenario,
  index: firstScenarioIndex + ordinal,
  shard: (firstScenarioIndex + ordinal) % SHARD_COUNT,
}));
const remainingByScope = new Map(shard === null
  ? [[null, plannedScenarios.length]]
  : [[shard, plannedScenarios.filter((scenario) => assignedToChunk(scenario.index, shard, chunk)).length]]);
for (const scenario of plannedScenarios) {
  const plannedIndex = declared;
  const assignedShard = plannedIndex % SHARD_COUNT;
  if (RUNNING_AS_SUITE) assert.equal(plannedIndex, scenario.index);
  const scopeKey = shard === null ? null : assignedShard;
  test(
    `runtime target preflight maps every reversible probe permission failure without residue `
      + `${scenario.code}/${scenario.stage}`,
    () => runRuntimeProbeFailureScenario(
      scenario.code, scenario.stage, plannedIndex, assignedShard, scopeKey, remainingByScope,
    ),
  );
}

test("a symlinked runtime target parent fails closed without touching its destination", () => {
  const path = root(); const outside = root();
  try {
    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, {
      rootDir: path,
      activate: true,
      deps: fakeDeps,
    }).status, "applied");
    mkdirSync(join(path, ".codex"));
    symlinkSync(outside, join(path, ".codex", "agents"), "dir");
    const projectBefore = treeSnapshot(path);
    const outsideBefore = treeSnapshot(outside);
    const observed = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(observed.status, "runtime-target-read-only", JSON.stringify(observed));
    assertDiagnostic(observed, "runtime_target_read_only");
    assert.equal(observed.nextAction, null);
    assert.deepEqual(treeSnapshot(path), projectBefore);
    assert.deepEqual(treeSnapshot(outside), outsideBefore);
  } finally {
    dispose(path); dispose(outside);
  }
});

test("portable and runtime apply replays are zero-write with identical canonical responses", () => {
  const portableRoot = root(); const runtimeRoot = root();
  try {
    const portablePlan = planProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: portableRoot,
      deps: fakeDeps,
      operation: "portable",
    });
    const portableDigest = portablePlan.nextAction.argv[portablePlan.nextAction.argv.indexOf("--plan-sha256") + 1];
    const portableApplied = applyProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: portableRoot,
      deps: fakeDeps,
      operation: "portable",
      planSha256: portableDigest,
      activate: true,
    });
    const portableBytes = treeSnapshot(portableRoot);
    const portableReplayed = applyProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: portableRoot,
      deps: fakeDeps,
      operation: "portable",
      planSha256: portableDigest,
      activate: true,
    });
    assert.deepEqual(portableReplayed, portableApplied);
    assert.deepEqual(treeSnapshot(portableRoot), portableBytes);

    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: runtimeRoot, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, {
      rootDir: runtimeRoot,
      activate: true,
      deps: fakeDeps,
    }).status, "applied");
    captureFirstRestartFixtureInput(runtimeRoot, fakeDeps);
    const runtimePlan = planProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: runtimeRoot,
      deps: fakeDeps,
      operation: "runtime",
    });
    const runtimeDigest = runtimePlan.nextAction.argv[runtimePlan.nextAction.argv.indexOf("--plan-sha256") + 1];
    const runtimeApplied = applyProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: runtimeRoot,
      deps: fakeDeps,
      operation: "runtime",
      planSha256: runtimeDigest,
      activate: true,
    });
    assert.equal(runtimeApplied.status, "restart-required");
    assert.equal(runtimeApplied.runtime.status, "restart-required");
    const expectedRestart = {
      kind: "restart-process",
      requiresCurrentProcessExit: true,
      launch: {
        executable: "node",
        argv: [
          ONBOARDING_LAUNCH_SCRIPT,
          "--root",
          ".",
          "--barrier-sha256",
          runtimeApplied.runtime.barrierSha256,
          "--activate",
        ],
        executionBoundary: "external-terminal",
        invocation: "user-copy-only",
        codexToolCallPermitted: false,
        copyCommand: assertBoundedRestartCopyCommand(runtimeApplied.nextAction),
      },
      mutation: true,
      requiresConfirmation: true,
      expectedStatuses: runtimeApplied.nextAction.expectedStatuses,
    };
    assertSingleLineAction(runtimeApplied.nextAction, expectedRestart);
    const runtimeBytes = treeSnapshot(runtimeRoot);
    const runtimeReplayed = applyProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: runtimeRoot,
      deps: fakeDeps,
      operation: "runtime",
      planSha256: runtimeDigest,
      activate: true,
    });
    assert.deepEqual(runtimeReplayed, runtimeApplied);
    assert.deepEqual(treeSnapshot(runtimeRoot), runtimeBytes);
  } finally {
    dispose(portableRoot); dispose(runtimeRoot);
  }
});

test("invalid current runtime readback maps exactly and exposes no action", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    const current = readCurrentRuntimeReadback({ rootDir: path, spawn: fakeGit });
    const marker = JSON.parse(readFileSync(current.paths.currentReadback, "utf8"));
    marker.receiptSha256 = sha256("invalid receipt");
    writeFileSync(current.paths.currentReadback, JSON.stringify(marker));
    const observed = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(observed.status, "runtime-readback-unavailable");
    assert.deepEqual(observed.runtime, {
      status: "readback-unavailable",
      sourceSha256: null,
      targetsSha256: null,
      barrierSha256: null,
      readbackSha256: null,
    });
    assertDiagnostic(observed, "native_runtime_readback_unavailable");
    assert.equal(observed.diagnostics[0].path, "$.runtime.native-runtime-readback");
    assert.equal(observed.nextAction, null);
  } finally { dispose(path); }
});

test("runtime initialization preserves the exact executable and private-state failure phase", () => {
  for (const failure of [
    {
      code: "runtime-executable-unavailable",
      phase: "runtime-executable-resolution",
      diagnostic: "runtime_executable_unavailable",
      inject: "prepareRuntimeRestartBinding",
    },
    {
      code: "private-state-assurance-unavailable",
      phase: "private-root-assurance",
      diagnostic: "private_state_assurance_unavailable",
      inject: "persistRestartBarrier",
    },
  ]) {
    const path = root();
    try {
      const seed = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
      assert.equal(applyProjectOnboardingV3(seed, {
        rootDir: path,
        activate: true,
        deps: fakeDeps,
      }).status, "applied");
      captureFirstRestartFixtureInput(path, fakeDeps);
      const plan = planProjectOnboardingLifecycleV4({ runner: "codex",
        rootDir: path,
        deps: fakeDeps,
        operation: "runtime",
      });
      const digest = plan.nextAction.argv[plan.nextAction.argv.indexOf("--plan-sha256") + 1];
      const injectedDeps = {
        ...fakeDeps,
        [failure.inject]() {
          throw new CodexOnboardingRuntimeError(failure.code, failure.phase, "private fixture detail");
        },
      };
      const observed = applyProjectOnboardingLifecycleV4({ runner: "codex",
        rootDir: path,
        deps: injectedDeps,
        operation: "runtime",
        planSha256: digest,
        activate: true,
      });
      assert.equal(observed.status, "runtime-readback-unavailable");
      assert.equal(observed.nextAction, null);
      assert.equal(observed.diagnostics.length, 1);
      assert.equal(observed.diagnostics[0].code, failure.diagnostic);
      assert.equal(observed.diagnostics[0].path, `$.runtime.${failure.phase}`);
      assert.equal(JSON.stringify(observed).includes("private fixture detail"), false);
      assert.equal(existsSync(join(path, ".git", "agent-pipeline", "onboarding", "restart-barrier.json")), false);
    } finally { dispose(path); }
  }
});

test("runtime plan preimage drift preserves external bytes and maps to exact projection repair", () => {
  const path = root();
  try {
    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, {
      rootDir: path,
      activate: true,
      deps: fakeDeps,
    }).status, "applied");
    captureFirstRestartFixtureInput(path, fakeDeps);
    const plan = planProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: path,
      deps: fakeDeps,
      operation: "runtime",
    });
    const digest = plan.nextAction.argv[plan.nextAction.argv.indexOf("--plan-sha256") + 1];
    mkdirSync(join(path, ".codex", "agents"), { recursive: true });
    const external = 'model = "external-owner"\nmodel_reasoning_effort = "low"\n';
    const driftTarget = join(path, ".codex", "agents", "implementor.toml");
    writeFileSync(driftTarget, external);
    const mixedBefore = treeSnapshot(path);
    const mixed = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      deps: runtimeProbeFailureDeps("create", "EACCES"),
    });
    assert.equal(mixed.status, "projection-drift");
    assert.equal(mixed.runtime.status, "projection-drift");
    assertDiagnostic(mixed, "projection_drift");
    assertSingleLineAction(mixed.nextAction, {
      kind: "command",
      executable: "node",
      argv: [ONBOARDING_SCRIPT, "plan-repair", "--root", path, "--runner", "codex"],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-onboarding.v4",
        statuses: ["projection-drift"],
      },
    });
    assert.deepEqual(treeSnapshot(path), mixedBefore);
    const observed = applyProjectOnboardingLifecycleV4({ runner: "codex",
      rootDir: path,
      deps: fakeDeps,
      operation: "runtime",
      planSha256: digest,
      activate: true,
    });
    assert.equal(observed.status, "projection-drift");
    assert.equal(observed.runtime.status, "projection-drift");
    assertDiagnostic(observed, "projection_drift");
    assertSingleLineAction(observed.nextAction, {
      kind: "command",
      executable: "node",
      argv: [ONBOARDING_SCRIPT, "plan-repair", "--root", path, "--runner", "codex"],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-onboarding.v4",
        statuses: ["projection-drift"],
      },
    });
    assert.equal(readFileSync(driftTarget, "utf8"), external);
    assert.equal(readRestartBarrier({ rootDir: path, spawn: fakeGit }).status, "absent");
  } finally { dispose(path); }
});

test("runtime apply permission races roll back every byte and remove the exact restart barrier", () => {
  for (const code of ["EACCES", "EPERM", "EROFS"]) {
    const path = root();
    try {
      const seed = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
      assert.equal(applyProjectOnboardingV3(seed, {
        rootDir: path,
        activate: true,
        deps: fakeDeps,
      }).status, "applied");
      captureFirstRestartFixtureInput(path, fakeDeps);
      const plan = planProjectOnboardingLifecycleV4({ runner: "codex",
        rootDir: path,
        deps: fakeDeps,
        operation: "runtime",
      });
      const digest = plan.nextAction.argv[plan.nextAction.argv.indexOf("--plan-sha256") + 1];
      const before = treeSnapshot(path);
      let injected = false;
      const observed = applyProjectOnboardingLifecycleV4({ runner: "codex",
        rootDir: path,
        operation: "runtime",
        planSha256: digest,
        activate: true,
        deps: {
          ...fakeDeps,
          beforeCommit({ target }) {
            if (!injected && target === ".codex/agents/implementor.toml") {
              injected = true;
              throw denied(code);
            }
          },
        },
      });
      assert.equal(injected, true, code);
      assert.equal(observed.status, "runtime-target-read-only", code);
      assert.deepEqual(observed.runtime, {
        status: "target-read-only",
        sourceSha256: null,
        targetsSha256: null,
        barrierSha256: null,
        readbackSha256: null,
      }, code);
      assertDiagnostic(observed, "runtime_target_read_only");
      assert.equal(observed.nextAction, null);
      assert.equal(JSON.stringify(observed).includes("synthetic runtime target"), false);
      assert.deepEqual(treeSnapshot(path), before, code);
      assert.equal(readRestartBarrier({ rootDir: path, spawn: fakeGit }).status, "absent");
    } finally { dispose(path); }
  }
});

test("public kickoff plan/apply carries goal as one argv element and reconstructs the bound plan", () => {
  const path = root();
  let stderr = "";
  // AGY-CHATADAPTER-2: every kickoff plan/apply call in this test uses
  // --language en, so a fixed attended-confirmation seam (isattyFn/readLineFn)
  // reused across all of them is the correct simulation of a human confirming
  // that same value each time -- not a weakening of the gate under test
  // elsewhere (see project-onboarding-v3-argv-closure.test.mjs).
  const invoke = (args) => {
    let output = "";
    stderr = "";
    const code = onboardingCli(args, {
      deps: { ...fakeDeps, isattyFn: () => true, readLineFn: () => "en" },
      write: (chunk) => { output += chunk; },
      writeError: (chunk) => { stderr += chunk; },
    });
    return { code, result: output ? JSON.parse(output) : null };
  };
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    const pristine = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(pristine.status, "intake-design-questions-required");
    assert.equal(pristine.continuity.status, "absent-pristine");
    assert.equal(pristine.nextAction.kind, "collect-input");

    const goal = "Ship safely; keep $(touch nope) as text";
    const planned = invoke(["kickoff", "plan", "--root", path, "--goal", goal, "--language", "en", "--runner", "codex"]);
    assert.equal(planned.code, 0, stderr);
    assert.equal(planned.result.goal, goal);
    const kickoffId = planned.result.targets.state.value.activeFeature.id;
    const expectedPrd = `specs/${kickoffId}/prd_${kickoffId}.md`;
    const expectedSpec = `specs/${kickoffId}/spec.md`;
    assert.equal(planned.result.targets.prd.path, expectedPrd);
    assert.equal(planned.result.targets.spec.path, expectedSpec);
    assert.equal(planned.result.targets.state.value.activeFeature.planPath, expectedPrd);
    assert.equal(planned.result.targets.state.value.continuity.authority.prd.path, expectedPrd);
    assert.equal(planned.result.targets.state.value.continuity.authority.spec.path, expectedSpec);
    assert.match(planned.result.targets.prd.content, /^<!-- po-language: en -->\n<!-- technical-spec-sha256: [a-f0-9]{64} -->/u);
    assert.equal(planned.result.targets.prd.content.includes(`technical-spec-sha256: ${planned.result.targets.spec.afterSha256}`), true);
    assert.equal(planned.result.targets.spec.content.includes("Initial PRD SHA-256"), false);
    assert.deepEqual(planned.result.applyAction.argv, [
      ONBOARDING_SCRIPT,
      "kickoff", "apply", "--root", path, "--goal", goal, "--language", "en",
      "--runner", "codex",
      "--plan-sha256", planned.result.planSha256, "--activate",
    ]);
    assert.match(renderProjectOnboardingAction(planned.result.applyAction), /'Ship safely; keep \$\(touch nope\) as text'/u);
    assert.equal(existsSync(join(path, "nope")), false);
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps }).status, "intake-design-questions-required");

    const changedGoal = invoke([
      "kickoff", "apply", "--root", path, "--goal", `${goal} changed`, "--language", "en",
      "--plan-sha256", planned.result.planSha256, "--activate",
    ]);
    assert.equal(changedGoal.code, 2);
    assert.match(stderr, /KICKOFF-PLAN-DIGEST/u);
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps }).status, "intake-design-questions-required");

    const wrongDigest = invoke([
      "kickoff", "apply", "--root", path, "--goal", goal, "--language", "en",
      "--plan-sha256", "f".repeat(64), "--activate",
    ]);
    assert.equal(wrongDigest.code, 2);
    assert.match(stderr, /KICKOFF-PLAN-DIGEST/u);
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps }).status, "intake-design-questions-required");

    const applied = invoke(planned.result.applyAction.argv.slice(1));
    assert.equal(applied.code, 0, stderr);
    assert.equal(applied.result.status, "ready");
    assert.equal(applied.result.continuity.status, "valid");

    const replayed = invoke(planned.result.applyAction.argv.slice(1));
    assert.equal(replayed.code, 0, stderr);
    assert.equal(replayed.result.status, "ready");
    assert.equal(replayed.result.continuity.status, "valid");
    assert.equal(existsSync(join(path, "nope")), false);
  } finally { dispose(path); }
});

test("a local kickoff provisions its PO profile inside the confirmed kickoff action", () => {
  const path = root();
  const calls = [];
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "Provision the first local profile", {
      ...fakeDeps,
      initializePoGateProfileReceipt(input) {
        calls.push(input);
        return {
          ok: true,
          code: "PO-PROFILE-RECEIPT-PUBLISHED",
          humanFacing: "en",
          receiptSha256: "1".repeat(64),
        };
      },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].rootDir, path);
    assert.match(String(calls[0].userYamlText), /human_facing: "en"/u);
    assert.match(String(calls[0].runtimeYamlText), /human_facing: en/u);
  } finally { dispose(path); }
});

test("a real fresh local kickoff is immediately a valid canonical PO authority", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    commitExistingProjectSource(path);
    const localDeps = { ...fakeDeps, initializePoGateProfileReceipt: initializeActualPoGateProfileReceipt };
    const barrier = initializeRestartRequiredRoot(path, localDeps);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "Create one canonical fresh feature", localDeps);
    const authority = validatePoGateAuthorityForRepository({ repoRoot: path });
    assert.equal(authority.ok, true, JSON.stringify(authority));
    const kickoffPlanPath = JSON.parse(readFileSync(join(path, "project/pipeline-state.json"), "utf8")).activeFeature.planPath;
    acknowledgePoGatePlan(path, kickoffPlanPath);
    materializeArchitectureDesignFixture({ rootDir: path, planPath: kickoffPlanPath, decisionRef: "TEST-KICKOFF-AUTHORITY", admitSpecCriterion: true });
    writeCurrentReceiptForActiveFeature(path); // C75 Q (GW-12): the PRD and Spec are final, so the design review receipt over them precedes submit-plan
    const stderr = [];
    const exit = pipelineStateRun(["submit-plan", "--by", "coordinator", "--profile", "feature"], {
      dir: path,
      now: () => "2026-08-01T12:00:00.000Z",
      writeError: (value) => stderr.push(value),
    });
    assert.equal(exit, 0, stderr.join(""));
  } finally { dispose(path); }
});

// Regression for backlog: language-selection-scope-is-unclear-and-arrives-too-late
// (GF-079). Portable-seed always defaults pipeline.user.yaml/manifest language
// to "en" before any language question is asked; this reproduces the ordinary
// case where the PO's real first answer at kickoff legitimately differs from
// that silent default, and asserts the whole path reaches a consistent,
// PASSING authority in one kickoff-apply call -- without the
// PO-GATE-PRD-LANGUAGE-MISMATCH -> projection-drift two-tool repair chain
// that used to be required for this exact, ordinary case.
test("kickoff choosing a language different from the portable-seed default reaches a consistent authority without the mismatch/drift repair chain", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    commitExistingProjectSource(path);
    const localDeps = { ...fakeDeps, initializePoGateProfileReceipt: initializeActualPoGateProfileReceipt };
    const barrier = initializeRestartRequiredRoot(path, localDeps);
    clearRuntimeBarrier(path, barrier);
    const seededSource = parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"));
    assert.equal(seededSource.language.human_facing, "en");
    const goal = "Ship the first German-language feature";
    const plan = planProjectOnboardingKickoffV4({ rootDir: path, goal, language: "de", deps: localDeps, runner: "codex" });
    assert.equal(plan.language, "de");
    const applied = applyProjectOnboardingKickoffV4({
      rootDir: path, goal, language: "de", planSha256: plan.planSha256, activate: true, deps: localDeps, runner: "codex",
    });
    assert.equal(applied.status, "ready");
    assert.equal(applied.continuity.status, "valid");
    const correctedSource = parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"));
    assert.equal(correctedSource.language.human_facing, "de");
    assert.match(readFileSync(join(path, ".claude/pipeline.yaml"), "utf8"), /language:\n {2}human_facing: de\n/u);
    assert.match(readFileSync(join(path, "project/pipeline.yaml"), "utf8"), /language:\n {2}human_facing: de\n/u);
    const authority = validatePoGateAuthorityForRepository({ repoRoot: path });
    assert.equal(authority.ok, true, JSON.stringify(authority));
    // No projection-drift either: a subsequent lifecycle inspection must stay
    // "ready", not send the caller through plan-repair/apply-repair to
    // reconcile the runtime manifest the migration owned-keys table tracks.
    assert.equal(inspectProjectOnboardingV3({ rootDir: path, deps: localDeps, runner: "codex" }).status, "ready");
    const kickoffPlanPath = JSON.parse(readFileSync(join(path, "project/pipeline-state.json"), "utf8")).activeFeature.planPath;
    acknowledgePoGatePlan(path, kickoffPlanPath);
    materializeArchitectureDesignFixture({ rootDir: path, planPath: kickoffPlanPath, decisionRef: "TEST-KICKOFF-LANGUAGE", admitSpecCriterion: true });
    writeCurrentReceiptForActiveFeature(path); // C75 Q (GW-12): the PRD and Spec are final, so the design review receipt over them precedes submit-plan
    const stderr = [];
    const exit = pipelineStateRun(["submit-plan", "--by", "coordinator", "--profile", "feature"], {
      dir: path,
      now: () => "2026-08-01T12:00:00.000Z",
      writeError: (value) => stderr.push(value),
    });
    assert.equal(exit, 0, stderr.join(""));
  } finally { dispose(path); }
});

// Regression for backlog: what-the-claude-greenfield-run-adds-to-the-happy-
// path-findings, finding 1 (NVA-BL-70). Unlike the kickoff-time case above,
// here the PO's real answer arrives only at kickoff-design.md's SECOND,
// document-specific language question -- asked, by design, after kickoff --
// so the promoted PRD's own marker legitimately differs from what kickoff
// itself was answered. Before this fix, promotion learned the answer only
// into continuity.runtime.humanFacingLanguage (commit 29380a77); the config
// files PO-GATE-PRD-LANGUAGE-MISMATCH actually reads stayed on the kickoff
// value, so submit-plan still refused several steps after promotion had
// already bound the PRD's bytes. This asserts promotion itself now reaches a
// consistent, PASSING authority -- the mismatch never reaches submit-plan.
test("promoting a PRD whose language differs from kickoff's own answer reaches a consistent authority at promotion, not several steps later at submit-plan", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    // Existing project source is committed before onboarding installs the
    // commit-msg hook, as the other lifecycle examiners in this file do.
    commitExistingProjectSource(path);
    const localDeps = { ...fakeDeps, initializePoGateProfileReceipt: initializeActualPoGateProfileReceipt };
    const barrier = initializeRestartRequiredRoot(path, localDeps);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "Ship the operator-English feature whose document turns out German", localDeps, "ready", "codex");
    const seededSource = parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"));
    assert.equal(seededSource.language.human_facing, "en");

    mkdirSync(join(path, "specs", "promo-lang"), { recursive: true });
    const prdPath = "specs/promo-lang/prd_promo-lang.md";
    const specPath = "specs/promo-lang/spec.md";
    const designInputPath = "specs/promo-lang/design-input.md";
    writeFileSync(join(path, specPath), "# Promo-lang technical specification\n");
    const specSha256 = sha256(readFileSync(join(path, specPath)));
    writeFileSync(join(path, prdPath), [
      "<!-- po-language: de -->",
      `<!-- technical-spec-sha256: ${specSha256} -->`,
      PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
      "",
      "# Promo-lang product requirements",
      "",
    ].join("\n"));
    writeFileSync(join(path, designInputPath), "# Promo-lang design input\n");
    const promotion = {
      rootDir: path, profile: "feature", featureId: "promo-lang-work", planPath: prdPath,
      prdPath, specPath, designInputPath, runner: "codex", deps: localDeps,
    };
    const planned = planProjectOnboardingKickoffPromotionV4(promotion);
    const promoted = applyProjectOnboardingKickoffPromotionV4({
      runner: "codex", ...promotion, planSha256: planned.planSha256, activate: true,
    });
    assert.equal(promoted.status, "ready");
    assert.equal(promoted.continuity.status, "valid");

    const correctedSource = parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"));
    assert.equal(correctedSource.language.human_facing, "de");
    assert.match(readFileSync(join(path, ".claude/pipeline.yaml"), "utf8"), /language:\n {2}human_facing: de\n/u);
    assert.match(readFileSync(join(path, "project/pipeline.yaml"), "utf8"), /language:\n {2}human_facing: de\n/u);

    const authority = validatePoGateAuthorityForRepository({ repoRoot: path });
    assert.equal(authority.ok, true, JSON.stringify(authority));
    // W7-R4 (fixture restated to the current contract, intent unchanged): submit-plan now also requires
    // the governed architecture design package (ARCHITECTURE-FITNESS-NOT-READY). Its scoped PO
    // disposition is bound to the repository candidate commit and tree it was decided on
    // (buildAdoptionSubject in architecture-adoption-authority.mjs), and its scope covers
    // pipeline.user.yaml, which promotion rewrites. The package is therefore materialized after
    // promotion and before submit-plan -- the same order the sibling cases above use after kickoff
    // apply -- instead of before promotion, where it predated the final tree.
    materializeArchitectureDesignFixture({ rootDir: path, planPath: prdPath, decisionRef: "TEST-PROMO-LANG-DESIGN", admitSpecCriterion: true });
    writeCurrentReceiptForActiveFeature(path); // C75 Q (GW-12): the PRD and Spec are final, so the design review receipt over them precedes submit-plan
    const stderr = [];
    const exit = pipelineStateRun(["submit-plan", "--by", "coordinator", "--profile", "feature"], {
      dir: path,
      now: () => "2026-08-01T12:00:00.000Z",
      writeError: (value) => stderr.push(value),
    });
    assert.equal(exit, 0, stderr.join(""));
  } finally { dispose(path); }
});

// Regression for backlog: onboarding-produces-drift-it-then-has-to-repair
// (NVA-W9-DRIFTREPAIR). The two tests above already show a language switch
// alone reaches "ready" without drift. This one proves the OTHER half of the
// fix: when a runtime target UNRELATED to the language marker is ALSO
// drifted at the exact moment the language correction runs -- proven first,
// by asserting a real "projection-drift" status before the kickoff below --
// the SAME correction transaction repairs it too, atomically, rather than
// leaving the caller to discover it on the next inspection and route through
// a separate plan-repair/apply-repair.
test("a kickoff language switch that also finds a drifted runtime target repairs it atomically, without a separate plan-repair/apply-repair (NVA-W9-DRIFTREPAIR)", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const localDeps = { ...fakeDeps, initializePoGateProfileReceipt: initializeActualPoGateProfileReceipt };
    const barrier = initializeRestartRequiredRoot(path, localDeps);
    clearRuntimeBarrier(path, barrier);

    const goal = "Ship the first German-language feature alongside pre-existing drift";
    const plan = planProjectOnboardingKickoffV4({ rootDir: path, goal, language: "de", deps: localDeps, runner: "codex" });
    assert.equal(plan.language, "de");

    // Corrupt a runtime target the language correction's own narrow byte
    // patches never touch, so genuine drift exists for a reason completely
    // independent of the language switch this kickoff apply is about to
    // perform -- after the plan above (which is unaffected: it binds the
    // goal/state transaction, never these bytes), so kickoff apply itself
    // still has an admissible pre-drift status to start from.
    const advisorPath = join(path, ".codex", "agents", "consult-advisor.toml");
    const advisorBefore = readFileSync(advisorPath, "utf8");
    assert.match(advisorBefore, /model = "[^"]+"/u);
    writeFileSync(advisorPath, advisorBefore.replace(/model = "[^"]*"/u, 'model = "corrupted-drift-probe"'));
    assert.equal(
      inspectProjectOnboardingV3({ rootDir: path, deps: localDeps, runner: "codex" }).status,
      "projection-drift",
      "fixture setup must actually produce drift before the language switch runs",
    );

    const applied = applyProjectOnboardingKickoffV4({
      rootDir: path, goal, language: "de", planSha256: plan.planSha256, activate: true, deps: localDeps, runner: "codex",
    });
    assert.equal(applied.status, "ready");
    assert.equal(applied.continuity.status, "valid");

    // The unrelated corruption is gone -- repaired inside the same correction
    // transaction as the language switch, never surfaced as a separate ask.
    assert.doesNotMatch(readFileSync(advisorPath, "utf8"), /corrupted-drift-probe/u);
    const correctedSource = parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"));
    assert.equal(correctedSource.language.human_facing, "de");
    assert.equal(inspectProjectOnboardingV3({ rootDir: path, deps: localDeps, runner: "codex" }).status, "ready");
  } finally { dispose(path); }
});

// Regression for backlog: onboarding-produces-drift-it-then-has-to-repair,
// 2026-08-29 re-investigation's one genuinely untried combination
// (NVA-CF-BL18-COORDINATORPATH). The two tests above already prove the
// legacy kickoff-time and promotion-time language-switch cases reach a
// consistent authority; this is the third, coordinator-sourced route:
// intake-consent-apply -> intake-capture-apply -> intake-design-questions-
// apply -> intake-generate -> bootstrap-bind-plan/apply. The generated PRD's
// own po-language marker (set from intake-consent's --language answer) is
// deliberately overwritten to differ from it, mirroring NVA-BL-70's exact
// technique on the legacy promotion path -- proving whether
// applyOnboardingBootstrapBind's own correctPromotedLanguage call (added for
// NVA-R5-LANGWIRE, onboarding-continuity.mjs) republishes the real,
// non-injectable PO-gate profile receipt after a coordinator-sourced
// mismatch exactly as the legacy path already does.
test("a coordinator-sourced bind whose generated PRD's po-language marker is edited to differ from intake consent's own language reaches a consistent authority at bind (NVA-CF-BL18-COORDINATORPATH)", () => {
  const path = root();
  let stderr = "";
  const localDeps = { ...fakeDeps, initializePoGateProfileReceipt: initializeActualPoGateProfileReceipt };
  const invoke = (args) => {
    let output = "";
    stderr = "";
    const code = onboardingCli(args, {
      deps: localDeps,
      write: (chunk) => { output += chunk; },
      writeError: (chunk) => { stderr += chunk; },
    });
    return { code, result: output ? JSON.parse(output) : null };
  };
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const barrier = initializeRestartRequiredRoot(path, localDeps);
    clearRuntimeBarrier(path, barrier);

    const consented = invoke(["intake-consent-apply", "--root", path, "--granted", "--profile", "mini", "--language", "en", "--activate", "--runner", "codex"]);
    assert.equal(consented.code, 0, stderr);
    const captured = invoke(["intake-capture-apply", "--root", path, "--text", "Ship a safe project.", "--activate", "--runner", "codex"]);
    assert.equal(captured.code, 0, stderr);
    const answers = JSON.stringify([{ question: "What is the primary goal?", answer: "Ship safely." }]);
    const answered = invoke(["intake-design-questions-apply", "--root", path, "--answers-json", answers, "--activate", "--runner", "codex"]);
    assert.equal(answered.code, 0, stderr);

    const genPlan = planOnboardingIntakeGenerate({ rootDir: path, repositoryCapability: "local" });
    const genApplied = applyOnboardingIntakeGenerate({
      rootDir: path, repositoryCapability: "local", expectedPlanSha256: genPlan.planSha256, activate: true,
    });
    assert.equal(genApplied.checkpoint.transactionState, "generated");

    // Deliberately mismatch: the generated PRD's own po-language marker
    // (set from intake-consent's --language en above) is overwritten to
    // "de" -- NVA-BL-70's identical technique, applied to the
    // coordinator-sourced generated PRD instead of a hand-authored one.
    // Editing the bytes also means this draft is no longer the generator's
    // own unmodified playback, so the plan-acknowledgement marker is
    // appended too -- the same combination the NVA-D-ACKASK sibling test
    // above exercises once its own drift-probe edit lands.
    const observation = observeBootstrapBindAcknowledgement({ rootDir: path, repositoryCapability: "local" });
    const prdAbsolutePath = join(path, observation.prd.path);
    // W7-R4 (fixture restated to the current contract, intent unchanged): the bind planner refuses a
    // generated skeleton that is still unauthored (BOOTSTRAP-BIND-DESIGN-AUTHORING-REQUIRED, "author
    // the generated PRD and Spec before binding their bytes"; stagingDesignNeedsAuthoring in
    // onboarding-continuity.mjs). A fixture standing for the coordinator who edited the generated
    // PRD must therefore finish the draft first, exactly as the sibling bootstrap-binding cases do
    // with completeGeneratedStagingDraft(); the language mismatch is then applied on top of it.
    completeGeneratedStagingDraft({ path, observation, intakeDeps: localDeps });
    const prdBefore = readFileSync(prdAbsolutePath, "utf8");
    assert.ok(prdBefore.includes("<!-- po-language: en -->"));
    const prdMismatched = `${prdBefore.replace("<!-- po-language: en -->", "<!-- po-language: de -->")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n`;
    writeFileSync(prdAbsolutePath, prdMismatched);

    const bindPlan = planOnboardingBootstrapBind({ rootDir: path, repositoryCapability: "local" });
    const bindApplied = applyOnboardingBootstrapBind({
      rootDir: path, repositoryCapability: "local", expectedPlanSha256: bindPlan.planSha256, activate: true,
    });
    assert.equal(bindApplied.status, "applied");

    const correctedSource = parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"));
    assert.equal(correctedSource.language.human_facing, "de");
    assert.match(readFileSync(join(path, ".claude/pipeline.yaml"), "utf8"), /language:\n {2}human_facing: de\n/u);
    assert.match(readFileSync(join(path, "project/pipeline.yaml"), "utf8"), /language:\n {2}human_facing: de\n/u);

    const authority = validatePoGateAuthorityForRepository({ repoRoot: path });
    assert.equal(authority.ok, true, JSON.stringify(authority));
  } finally { dispose(path); }
});

// Regression for NVA-CF-ONBOARDKICKOFF: the test above only proves the
// repair happens when a language SWITCH occurs (seed "en" -> requested "de"),
// because that is the one branch that reaches
// correctSeededKickoffLanguage()'s regenerateRuntimeProjection() call.
// correctSeededKickoffLanguage() returns BEFORE ever reaching that call
// whenever the resolved kickoff language equals the already-seeded language
// -- which is "en", the fresh-seed default, and therefore the COMMON case.
// This test drives that exact common case: a kickoff requesting "en" (the
// seed default -- no language change at all) with genuine, unrelated
// pre-existing projection drift. Before the fix, "projection-drift" was
// admitted through apply with no repair ever running, and the drift survived
// uncorrected; this asserts it is actually repaired instead.
test("a kickoff with the seed-default (unchanged) language still repairs genuine pre-existing projection drift (NVA-CF-ONBOARDKICKOFF)", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const localDeps = { ...fakeDeps, initializePoGateProfileReceipt: initializeActualPoGateProfileReceipt };
    const barrier = initializeRestartRequiredRoot(path, localDeps);
    clearRuntimeBarrier(path, barrier);

    // "en" matches the fresh-seed default (v0Source() above) -- requesting it
    // explicitly here means correctSeededKickoffLanguage()'s own
    // seededLanguage === resolvedLanguage check is true, so ITS internal
    // regenerateRuntimeProjection() call is skipped. Any repair the test
    // observes below must come from applyProjectOnboardingKickoffV4's own
    // unconditional call, not as a side effect of a language switch.
    const goal = "Ship an English-language feature alongside pre-existing drift";
    const plan = planProjectOnboardingKickoffV4({ rootDir: path, goal, language: "en", deps: localDeps, runner: "codex" });
    assert.equal(plan.language, "en");
    const preKickoffSource = parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"));
    assert.equal(preKickoffSource.language.human_facing, "en", "fixture setup must start from the seed-default language, not a switch");

    // Same drift-injection technique as the sibling test above: corrupt a
    // runtime target the language correction's own narrow byte patches never
    // touch, so genuine drift exists for a reason completely independent of
    // (and unaffected by) the language staying "en".
    const advisorPath = join(path, ".codex", "agents", "consult-advisor.toml");
    const advisorBefore = readFileSync(advisorPath, "utf8");
    assert.match(advisorBefore, /model = "[^"]+"/u);
    writeFileSync(advisorPath, advisorBefore.replace(/model = "[^"]*"/u, 'model = "corrupted-drift-probe-en"'));
    assert.equal(
      inspectProjectOnboardingV3({ rootDir: path, deps: localDeps, runner: "codex" }).status,
      "projection-drift",
      "fixture setup must actually produce drift before the unchanged-language kickoff apply runs",
    );

    const applied = applyProjectOnboardingKickoffV4({
      rootDir: path, goal, language: "en", planSha256: plan.planSha256, activate: true, deps: localDeps, runner: "codex",
    });
    assert.equal(applied.status, "ready");
    assert.equal(applied.continuity.status, "valid");

    // The unrelated corruption must be gone even though no language switch
    // ever ran the correction's own internal repair call -- this is the exact
    // gap NVA-CF-ONBOARDKICKOFF closes.
    assert.doesNotMatch(
      readFileSync(advisorPath, "utf8"),
      /corrupted-drift-probe-en/u,
      "genuine pre-existing drift must be repaired even when the kickoff language does not change",
    );
    const correctedSource = parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"));
    assert.equal(correctedSource.language.human_facing, "en");
    assert.equal(inspectProjectOnboardingV3({ rootDir: path, deps: localDeps, runner: "codex" }).status, "ready");
  } finally { dispose(path); }
});

// The gate the fresh seed switches on has to be PASSABLE, and that is
// established by driving the whole path rather than by reading it. Both halves
// are the contract: a promoted `feature` whose plan nobody approved is REFUSED
// an implementation write (exit 2 -- exit 1 would let the write proceed, which
// is the reported defect: implementation beginning without the human ever being
// asked). A successful implementation write requires one complete, digest-bound
// package with Advisor disposition and independent readiness, then the single
// final PO approval. The guard's refusal matrix remains covered separately.
test("the seeded dev-plan gate refuses implementation before approval and admits it after", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    // Existing project source is committed before onboarding installs the
    // commit-msg hook (the gate refuses source in a draft phase), exactly as
    // the per-runner handover and NVA-R40-PROJDRIFT examiners already do.
    commitExistingProjectSource(path);
    const localDeps = { ...fakeDeps, initializePoGateProfileReceipt: initializeActualPoGateProfileReceipt };
    const barrier = initializeRestartRequiredRoot(path, localDeps);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "Ship one gated feature", localDeps);

    // A realistic design package: the PRD declares the repository PO language
    // once and binds the neighbouring spec.md digest once -- the two markers the
    // PO gate requires, and exactly what the kickoff seed itself writes.
    // The package directory is named after the feature id (`specs/<featureId>/`),
    // as the feature manifest registration requires of every artifact path.
    mkdirSync(join(path, "specs", "gated-work"), { recursive: true });
    const prdPath = "specs/gated-work/prd_gated.md";
    const specPath = "specs/gated-work/spec.md";
    const designInputPath = "specs/gated-work/design-input.md";
    writeFileSync(join(path, specPath), "# Gated technical specification\n");
    const specSha256 = sha256(readFileSync(join(path, specPath)));
    writeFileSync(join(path, prdPath), [
      "<!-- po-language: en -->",
      `<!-- technical-spec-sha256: ${specSha256} -->`,
      PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
      "",
      "# Gated product requirements",
      "",
    ].join("\n"));
    writeFileSync(join(path, designInputPath), "# Gated design input\n");
    const promotion = {
      rootDir: path, profile: "feature", featureId: "gated-work", planPath: prdPath,
      prdPath, specPath, designInputPath, runner: "codex", deps: localDeps,
    };
    materializeArchitectureDesignFixture({ rootDir: path, planPath: prdPath, decisionRef: "TEST-GATED-DESIGN", admitSpecCriterion: true });
    const planned = planProjectOnboardingKickoffPromotionV4(promotion);
    const promoted = applyProjectOnboardingKickoffPromotionV4({ runner: "codex", ...promotion, planSha256: planned.planSha256, activate: true });
    assert.equal(promoted.status, "ready");
    commitBaselineCalibration(path);
    assert.equal(validatePoGateAuthorityForRepository({ repoRoot: path }).ok, true);

    const attemptWrite = (target) => spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../hooks/guard-devplan.mjs", import.meta.url))],
      {
        cwd: path,
        encoding: "utf8",
        input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: target } }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: path },
      },
    );
    const refused = attemptWrite("src/index.html");
    assert.equal(refused.status, 2, `an unapproved plan must refuse implementation: ${refused.stderr}`);
    assert.match(String(refused.stderr), /lifecycle is "draft"/u);
    // The design package itself stays writable while the gate is closed --
    // refusing the plan the human is meant to review would be the same trap.
    assert.equal(attemptWrite(prdPath).status, 0, "the plan under review must stay writable");

    const state = (argv) => {
      const stderr = [];
      const code = pipelineStateRun(argv, {
        dir: path,
        now: () => "2026-08-01T12:00:00.000Z",
        writeError: (value) => stderr.push(String(value)),
        // This dev-plan regression exercises the phase gate, not the shared
        // acknowledgement ceremony; the approval below runs on the live
        // review-receipt / design-approval-request route with the repository's
        // real approval mode and real HEAD candidate (see the QG-04 note above
        // materializeDesignReviewReceiptFixture).
        designAdvisoryAdmission: () => ({ ok: true, id: "0".repeat(64), mode: "direct" }),
        readToolDeferral: C75_FIXTURE_TOOL_DEFERRAL,
      });
      return { code, stderr: stderr.join("") };
    };
    // The reviewed sources are committed while the design is still a draft: once
    // the plan is submitted the gate treats the submitted PRD/spec as immutable
    // (GUARD-DEVPLAN-LIFECYCLE on the staged path), so the review commit cannot
    // follow submission without reopening the design. The route only needs the
    // receipt tracked and clean by present-plan, which still runs after submit.
    const reviewReceiptPath = materializeDesignReviewReceiptFixture({ rootDir: path, featureId: "gated-work", planPath: prdPath, specPath });
    const submitted = state(["submit-plan", "--by", "po", "--profile", "feature"]);
    assert.equal(submitted.code, 0, submitted.stderr);
    assert.equal(attemptWrite("src/index.html").status, 2, "a submitted but unapproved plan still refuses implementation");
    prepareSealWhenDraft(state, path, reviewReceiptPath);
    const presented = state(["present-plan", "--by", "po", "--review-receipt", reviewReceiptPath]);
    assert.equal(presented.code, 0, presented.stderr);
    const approved = state(designApprovalRequestArgv(path));
    assert.equal(approved.code, 0, approved.stderr);
    registerApprovedFeaturePackage(path);
    const phased = setPhaseWithVerifyCommand(path, `${process.execPath} -e "process.exit(0)"`, () => "2026-08-01T12:00:00.000Z");
    assert.equal(phased.code, 0, phased.stderr);

    const admittedWrite = attemptWrite("src/index.html");
    assert.equal(admittedWrite.status, 0,
      `the complete, PO-approved package contains the Advisor result and independent readiness required for implementation: ${admittedWrite.stderr}`);
  } finally { dispose(path); }
});

// backlog: 2026-08-08-no-design-to-implementation-handover-exists.md, PO
// decision 2026-08-17 (Q2, "Option A"). Before this fix, V4 inspection at
// `ready` returned `nextAction: null` even once the plan lifecycle reached
// `approved` -- the lifecycle stopped exactly at its most consequential
// handover, with nothing telling the operator or an automated caller what
// came next. This is a PROPOSAL, never a gate: `guard-devplan.mjs` (exercised
// directly above) is the sole mechanism that actually refuses implementation
// writes, and it is completely unaffected by whether this proposal exists or
// is ever acted on -- both halves are asserted below.
for (const runner of ["claude", "codex", "antigravity"]) {
  test(`the public onboarding handover is executable for every runner with baseline-only and configured verify ${runner}`, () => {
    const path = root();
    const verifyCommand = `${process.execPath} -e "process.exit(0)"`;
    try {
      hostGit(path, ["init", "--initial-branch=main"]);
      commitExistingProjectSource(path);
      const localDeps = { ...fakeDeps, initializePoGateProfileReceipt: initializeActualPoGateProfileReceipt };

      const portable = planProjectOnboardingV3({ rootDir: path, deps: localDeps, runner });
      assert.equal(applyProjectOnboardingV3(portable, { rootDir: path, activate: true, deps: localDeps }).status, "applied");
      if (runner === "codex") captureFirstRestartFixtureInput(path, localDeps, `Ship one ${runner} handover feature`);
      const runtime = planProjectOnboardingLifecycleV4({ rootDir: path, deps: localDeps, operation: "runtime", runner });
      const runtimeDigest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
      const initialized = applyProjectOnboardingLifecycleV4({
        rootDir: path, deps: localDeps, operation: "runtime",
        planSha256: runtimeDigest, activate: true, runner,
      });
      if (initialized.status === "restart-required") clearRuntimeBarrier(path, readRestartBarrier({ rootDir: path, spawn: fakeGit }));
      else assert.ok(["kickoff-required", "intake-required"].includes(initialized.status), `${runner}: ${initialized.status}`);
      completeKickoff(path, `Ship one ${runner} handover feature`, localDeps, "ready", runner);

      mkdirSync(join(path, "specs", `handover-${runner}`), { recursive: true });
      const prdPath = `specs/handover-${runner}/prd_handover.md`;
      const specPath = `specs/handover-${runner}/spec.md`;
      const designInputPath = `specs/handover-${runner}/design-input.md`;
      writeFileSync(join(path, specPath), `# ${runner} handover technical specification\n`);
      const specSha256 = sha256(readFileSync(join(path, specPath)));
      writeFileSync(join(path, prdPath), [
        "<!-- po-language: en -->",
        `<!-- technical-spec-sha256: ${specSha256} -->`,
        PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
        "",
        `# ${runner} handover product requirements`,
        "",
      ].join("\n"));
      writeFileSync(join(path, designInputPath), `# ${runner} handover design input\n`);
      const promotion = {
        rootDir: path, profile: "feature", featureId: `handover-${runner}`, planPath: prdPath,
        prdPath, specPath, designInputPath, runner, deps: localDeps,
      };
      materializeArchitectureDesignFixture({ rootDir: path, planPath: prdPath, decisionRef: `TEST-HANDOVER-${runner}`, admitSpecCriterion: true });
      const planned = planProjectOnboardingKickoffPromotionV4(promotion);
      const promoted = applyProjectOnboardingKickoffPromotionV4({ ...promotion, planSha256: planned.planSha256, activate: true });
      assert.equal(promoted.status, "ready");
      commitBaselineCalibration(path);
      const architectureReadiness = inspectArchitectureEntryReadiness({ rootDir: path });
      assert.equal(architectureReadiness.status, "ready", `${runner}: design materialization must satisfy the real entry gate: ${JSON.stringify(architectureReadiness)}`);
      // Every presentation gets its own tracked, clean review receipt: a design
      // that was reopened and re-submitted is genuinely re-reviewed, and a fresh
      // receipt keeps each request path distinct (the request embeds HEAD).
      let reviewRound = 0;
      const reviewReceipt = () => materializeDesignReviewReceiptFixture({
        rootDir: path, featureId: `handover-${runner}`, planPath: prdPath, specPath, round: ++reviewRound,
      });

      let tick = 0;
      const state = (argv) => {
        const stderr = [];
        tick += 1;
        const code = pipelineStateRun(argv, {
          dir: path,
          now: () => `2026-08-30T12:00:${String(tick).padStart(2, "0")}.000Z`,
          writeError: (value) => stderr.push(String(value)),
          // Keep this handover test's concern to public lifecycle handoff.
          // The signature/global receipt contract has its own all-runner test.
          designAdvisoryAdmission: () => ({ ok: true, id: "0".repeat(64), mode: "direct" }),
          readToolDeferral: C75_FIXTURE_TOOL_DEFERRAL,
        });
        return { code, stderr: stderr.join("") };
      };
      const approve = () => {
        for (const argv of [["submit-plan", "--by", "po", "--profile", "feature"]]) {
          const result = state(argv);
          assert.equal(result.code, 0, `${runner}: ${argv[0]}: ${result.stderr}`);
        }
        const receiptForPresentation = reviewReceipt();
        prepareSealWhenDraft(state, path, receiptForPresentation, `${runner}: prepare-seal`);
        const presented = state(["present-plan", "--by", "po", "--review-receipt", receiptForPresentation]);
        assert.equal(presented.code, 0, `${runner}: present-plan: ${presented.stderr}`);
        const approved = state(designApprovalRequestArgv(path));
        assert.equal(approved.code, 0, `${runner}: approve-plan: ${approved.stderr}`);
      };
      const publicInspect = () => {
        let stdout = "";
        let stderr = "";
        const code = onboardingCli(["inspect", "--root", path, "--intent", "bootstrap", "--runner", runner], {
          deps: localDeps,
          env: { CLAUDECODE: "1" },
          write: (chunk) => { stdout += chunk; },
          writeError: (chunk) => { stderr += chunk; },
        });
        assert.equal(code, 0, `${runner}: public inspect: ${stderr || stdout}`);
        return JSON.parse(stdout);
      };
      const reenterDriver = () => driveOnboardingInit({
        rootDir: path,
        runner,
        run(executable, argv) {
          // C32: the driver spawns a published bare `node` as its own interpreter (restated pin, was the bare name).
          if (executable !== process.execPath || argv[0] !== ONBOARDING_SCRIPT) {
            return { status: 1, stdout: "{}", stderr: "unexpected driver command" };
          }
          let stdout = "";
          let stderr = "";
          const status = onboardingCli(argv.slice(1), {
            deps: localDeps,
            env: { CLAUDECODE: "1" },
            write: (chunk) => { stdout += chunk; },
            writeError: (chunk) => { stderr += chunk; },
          });
          return { status, stdout, stderr };
        },
      });

      // A ready onboarding envelope must hand draft/awaiting plan lifecycle
      // ownership to pipeline-state's existing public inspect driver.  The
      // action is exact and closed; onboarding does not reproduce any of the
      // submit/present/approve policy itself.
      const draftEntry = publicInspect();
      assert.equal(draftEntry.status, "ready");
      assert.equal(draftEntry.runner, runner);
      assert.deepEqual(draftEntry.nextAction, {
        kind: "command",
        executable: "node",
        argv: [PIPELINE_STATE_SCRIPT, "inspect"],
        mutation: false,
        requiresConfirmation: false,
        expected: { schema: "pipeline.inspect.v1", statuses: ["draft", "awaiting-approval"] },
      });
      // The first review commit happens while the design is still a draft: after
      // submit-plan the gate treats the submitted PRD/spec as immutable, so the
      // staged spec could not be committed then (GUARD-DEVPLAN-LIFECYCLE). Later
      // rounds only add new review files and an unchanged tracked PRD/spec.
      const firstReviewReceipt = reviewReceipt();
      const submitted = state(["submit-plan", "--by", "po", "--profile", "feature"]);
      assert.equal(submitted.code, 0, `${runner}: submit-plan: ${submitted.stderr}`);
      const awaitingEntry = publicInspect();
      assert.deepEqual(awaitingEntry.nextAction, draftEntry.nextAction,
        `${runner}: awaiting approval remains owned by the same public inspect driver`);
      prepareSealWhenDraft(state, path, firstReviewReceipt, `${runner}: prepare-seal`);
      const presented = state(["present-plan", "--by", "po", "--review-receipt", firstReviewReceipt]);
      assert.equal(presented.code, 0, `${runner}: present-plan: ${presented.stderr}`);
      const approved = state(designApprovalRequestArgv(path));
      assert.equal(approved.code, 0, `${runner}: approve-plan: ${approved.stderr}`);

      // Fresh calibration uses the shipped baseline and needs no PO input.
      const baselineOnly = publicInspect();
      assert.equal(baselineOnly.status, "ready");
      assert.equal(baselineOnly.runner, runner);
      assert.equal(baselineOnly.nextAction?.kind, "command");
      assert.deepEqual(baselineOnly.nextAction.argv, [PIPELINE_STATE_SCRIPT, "set-phase", "--phase", "implementation"]);
      const firstPhase = state(baselineOnly.nextAction.argv.slice(1));
      assert.equal(firstPhase.code, 0, `${runner}: baseline-only apply: ${firstPhase.stderr}`);
      assert.equal(reenterDriver().outcome, "ready", `${runner}: baseline-only re-entry`);

      // Return to design through the public writer, approve the unchanged plan
      // again, and prove configured verify retains the exact historical command.
      const reopened = state(["reopen-design", "--by", "po"]);
      assert.equal(reopened.code, 0, `${runner}: reopen: ${reopened.stderr}`);
      // Reopening design changes the governed lifecycle projection.  Re-bind
      // the real architecture adoption authority to that new projection; do
      // not weaken the production profile-drift check to accommodate a stale
      // fixture receipt.
      materializeArchitectureDesignFixture({ rootDir: path, planPath: prdPath, decisionRef: `TEST-HANDOVER-${runner}-CONFIGURED` });
      approve();
      registerApprovedFeaturePackage(path);
      tick += 1;
      const configuredPhase = setPhaseWithVerifyCommand(path, verifyCommand, () => `2026-08-30T12:00:${String(tick).padStart(2, "0")}.000Z`);
      assert.equal(configuredPhase.code, 0, `${runner}: configure verify: ${configuredPhase.stderr}`);
      assert.equal(state(["reopen-design", "--by", "po"]).code, 0);
      materializeArchitectureDesignFixture({ rootDir: path, planPath: prdPath, decisionRef: `TEST-HANDOVER-${runner}-REENTRY` });
      approve();
      const configured = publicInspect();
      assert.equal(configured.nextAction?.kind, "command");
      assert.equal(configured.nextAction.executable, "node");
      assert.deepEqual(configured.nextAction.argv, [PIPELINE_STATE_SCRIPT, "set-phase", "--phase", "implementation"]);
      assert.equal(configured.nextAction.mutation, true);
      assert.equal(configured.nextAction.requiresConfirmation, true);
      const configuredArchitectureReadiness = inspectArchitectureEntryReadiness({ rootDir: path });
      assert.equal(configuredArchitectureReadiness.status, "ready", `${runner}: re-entered design must retain architecture readiness: ${JSON.stringify(configuredArchitectureReadiness)}`);
      const secondPhase = state(configured.nextAction.argv.slice(1));
      assert.equal(secondPhase.code, 0, `${runner}: configured apply: ${secondPhase.stderr}`);
      assert.equal(reenterDriver().outcome, "ready", `${runner}: configured re-entry`);
    } finally {
      dispose(path);
    }
  });
}

// NVA-R40-PROJDRIFT (backlog/items/2026-08-29-projection-drift-fault-after-
// design-implementation-transition-forces-restart.md): a real design->
// implementation phase transition (`set-phase --phase implementation`), via
// the REAL code path in a genuine temp repo, does NOT by itself produce
// `projection-drift` -- this test reproduces the transition cleanly and
// asserts the status stays "ready" throughout, REFUTING the literal
// hypothesis that the transition itself is the trigger. It then reproduces
// the mechanism that actually DOES produce `projection-drift`: an untracked
// edit to `pipeline.user.yaml` (the V3 runtime-projection source) made
// without going through the regeneration/repair tool. The producing
// comparison is `legacyInspection()`'s `legacy.status === "partial"` handler
// in project-onboarding-v3.mjs, specifically the `runtimePlan.status ===
// "ready"` branch that assigns `status: initialize ? "runtime-
// initialization-required" : "projection-drift"` (project-onboarding-
// v3.mjs:3985, runtime built at :3960, diagnostic at :3993) -- reached when
// `planRunnerProfileMigrationV3()` (runner-profile-migration-v3.mjs) finds
// every runtime-projection target already present on disk (`missing` is
// false) but with bytes that no longer match a fresh render from the
// CURRENT `pipeline.user.yaml`. The real-world timing match (drift
// "immediately after" set-phase) is best explained by set-phase being the
// next natural readiness check after such an edit, not by set-phase causing
// it: this test shows the SAME untracked edit produces the identical
// "projection-drift"/"generated runtime bytes differ from the V3
// projection" diagnostic whether performed before or after set-phase.
// Finally, it exercises the documented narrower repair (`plan-repair`/
// `apply-repair`, closed by the 2026-08-09 kickoff-design item) for a
// runner requiring native runtime readback (Codex): even that repair still
// resolves to `restart-required`, not `ready` -- for this runner, "the only
// recovery is effectively a restart" is accurate downstream of the correct
// tool too, because Codex has no way to re-read its own runtime target
// bytes (AGENTS.md/config.toml-equivalent) without a fresh process (ADR-0057
// decision 2a); a narrower non-restart recovery is not available at this
// layer without changing that structural constraint, which is out of scope
// for this item.
test("NVA-R40-PROJDRIFT: set-phase --phase implementation does not itself cause projection-drift; an untracked pipeline.user.yaml edit does, at the very next inspection", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    commitExistingProjectSource(path);
    const runner = "codex";
    const localDeps = { ...fakeDeps, initializePoGateProfileReceipt: initializeActualPoGateProfileReceipt };
    const barrier = initializeRestartRequiredRoot(path, localDeps, runner);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "Ship one probe feature", localDeps, "ready", runner);

    // The package directory is named after the feature id (`specs/<featureId>/`),
    // as the feature manifest registration requires of every artifact path.
    mkdirSync(join(path, "specs", "projdrift-work"), { recursive: true });
    const prdPath = "specs/projdrift-work/prd_projdrift.md";
    const specPath = "specs/projdrift-work/spec.md";
    const designInputPath = "specs/projdrift-work/design-input.md";
    writeFileSync(join(path, specPath), "# Projdrift technical specification\n");
    const specSha256 = sha256(readFileSync(join(path, specPath)));
    writeFileSync(join(path, prdPath), [
      "<!-- po-language: en -->",
      `<!-- technical-spec-sha256: ${specSha256} -->`,
      PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
      "",
      "# Projdrift product requirements",
      "",
    ].join("\n"));
    writeFileSync(join(path, designInputPath), "# Projdrift design input\n");
    const promotion = {
      rootDir: path, profile: "feature", featureId: "projdrift-work", planPath: prdPath,
      prdPath, specPath, designInputPath, runner, deps: localDeps,
    };
    materializeArchitectureDesignFixture({ rootDir: path, planPath: prdPath, decisionRef: "TEST-PROJDRIFT-DESIGN", admitSpecCriterion: true });
    const planned = planProjectOnboardingKickoffPromotionV4(promotion);
    const promoted = applyProjectOnboardingKickoffPromotionV4({ runner, ...promotion, planSha256: planned.planSha256, activate: true });
    assert.equal(promoted.status, "ready");
    commitBaselineCalibration(path);

    const state = (argv) => {
      const stderr = [];
      const code = pipelineStateRun(argv, {
        dir: path,
        now: () => "2026-08-01T12:00:00.000Z",
        writeError: (v) => stderr.push(String(v)),
        // Projection drift is independent from the global acknowledgement
        // policy; the plan is approved on the live review-receipt route with the
        // repository's real approval mode (see the QG-04 note above
        // materializeDesignReviewReceiptFixture), so pipeline.user.yaml stays
        // untouched until the edit this case exists to examine.
        designAdvisoryAdmission: () => ({ ok: true, id: "0".repeat(64), mode: "direct" }),
        readToolDeferral: C75_FIXTURE_TOOL_DEFERRAL,
      });
      return { code, stderr: stderr.join("") };
    };
    // Review commit while still a draft (see the dev-plan case above): the
    // submitted PRD/spec are immutable to the staged lifecycle policy.
    const reviewReceiptPath = materializeDesignReviewReceiptFixture({ rootDir: path, featureId: "projdrift-work", planPath: prdPath, specPath });
    assert.equal(state(["submit-plan", "--by", "po", "--profile", "feature"]).code, 0);
    prepareSealWhenDraft(state, path, reviewReceiptPath);
    const presentedProjdrift = state(["present-plan", "--by", "po", "--review-receipt", reviewReceiptPath]);
    assert.equal(presentedProjdrift.code, 0, presentedProjdrift.stderr);
    const approvedProjdrift = state(designApprovalRequestArgv(path));
    assert.equal(approvedProjdrift.code, 0, approvedProjdrift.stderr);

    const inspect = () => inspectProjectOnboardingV3({ runner, rootDir: path, intent: "bootstrap", deps: localDeps });

    // 1. CLEAN transition: refute the literal "the transition is the trigger"
    // hypothesis directly.
    assert.equal(inspect().status, "ready");
    registerApprovedFeaturePackage(path);
    const phasedProjdrift = setPhaseWithVerifyCommand(path, `${process.execPath} -e "process.exit(0)"`, () => "2026-08-01T12:00:00.000Z");
    assert.equal(phasedProjdrift.code, 0, phasedProjdrift.stderr);
    assert.equal(inspect().status, "ready", "a clean design->implementation transition must not itself produce projection-drift");

    // 2. The ACTUAL mechanism: an untracked edit to pipeline.user.yaml (the
    // runtime-projection source), performed without the regeneration tool,
    // reproduces the exact reported status and diagnostic.
    const sourcePath = join(path, "pipeline.user.yaml");
    const beforeEdit = readFileSync(sourcePath, "utf8");
    assert.match(beforeEdit, /human_facing: "en"/u, "fixture assumption: kickoff seeds an explicit quoted human_facing language");
    writeFileSync(sourcePath, beforeEdit.replace('human_facing: "en"', 'human_facing: "de"'));
    const drifted = inspect();
    assert.equal(drifted.status, "projection-drift");
    assert.deepEqual(drifted.diagnostics, [{
      path: "$.runtime",
      code: "projection_drift",
      message: "generated runtime bytes differ from the V3 projection",
      guidance: "review the lifecycle runtime plan",
    }]);

    // 3. The documented narrower repair for this runner still resolves to
    // restart-required, not ready -- Codex has no way to re-read its own
    // runtime targets without a fresh process.
    const repairPlan = planProjectOnboardingLifecycleV4({ rootDir: path, deps: localDeps, operation: "repair", runner });
    assert.equal(repairPlan.status, "projection-drift");
    const digestIndex = repairPlan.nextAction.argv.indexOf("--plan-sha256");
    const repairApplied = applyProjectOnboardingLifecycleV4({
      rootDir: path, deps: localDeps, operation: "repair",
      planSha256: repairPlan.nextAction.argv[digestIndex + 1], activate: true, runner,
    });
    assert.equal(repairApplied.status, "restart-required");
  } finally { dispose(path); }
});

// PUSHSEED-2. The same standard as the dev-plan test above, for the gate the
// 2026-08-09 seed switches on: the push the guard refuses must be admitted once
// the shipped commands have been run, and every one of those commands must be
// reachable in a project that configured nothing. This is the measurement that
// makes seeding `push: blocking` defensible; without it the seed would be the
// unsatisfiable gate the chapter comment forbids.
//
// The two halves are both the contract. Refusing forever is the deadlock; passing
// with nothing done is the defect the PO found -- a push that succeeded in a
// project whose own calibration said `push: blocking`.
// D214-C: the push review is strict (no independent review, no admission) unless the pushed commit carries an approved plan of
// profile mini, for which the review duty falls away by design (REVIEW-LOW-RIGOR). A consumer doing mini work has exactly this: the
// feature's plan and spec in the pushed tree and a State that records the submission and its approval. The seeded gate chapters used
// to rely on a review waiver that a feature-less State no longer gets. The caller commits the files this writes.
function seedApprovedMiniFeature(path) {
  const planPath = "specs/seeded-feature/prd.md";
  const specPath = "specs/seeded-feature/spec.md";
  mkdirSync(join(path, "specs", "seeded-feature"), { recursive: true });
  writeFileSync(join(path, planPath), "# PRD\n\nSeeded mini feature.\n");
  writeFileSync(join(path, specPath), "# Spec\n\nSeeded mini feature.\n");
  const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const profileSha256 = "a".repeat(64);
  const submission = { schema: PLAN_SUBMISSION_SCHEMA, featureId: "seeded-feature", planPath,
    planSha256: sha(readFileSync(join(path, planPath))), specPath, specSha256: sha(readFileSync(join(path, specPath))),
    profile: "mini", profileSha256, submittedBy: "po", submittedAt: "2026-10-24T00:00:00.000Z" };
  const poGateAuthority = { schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: "b".repeat(64),
    runtimeSha256: "c".repeat(64), receiptSha256: "d".repeat(64), repositoryFingerprint: "e".repeat(64),
    planPath, planSha256: submission.planSha256, specPath, specSha256: submission.specSha256 };
  writeFileSync(join(path, "project", "pipeline-state.json"), `${JSON.stringify({ schema: "pipeline.state.v0",
    activeFeature: { id: "seeded-feature", planPath, phase: "implementation" }, planApproved: true, planSubmission: submission,
    planApproval: { schema: CURRENT_APPROVAL_SCHEMA, approvedBy: "po", approvedAt: "2026-10-24T00:01:00.000Z",
      submissionSha256: sha256CanonicalJson(submission), profileSha256, poGateAuthority, priorInvalidationSha256: null,
      designApprovalBinding: null, designApproval: null } })}\n`);
  hostGit(path, ["add", "-f", "project/pipeline-state.json"]); // the State is gitignored in a consumer; the waiver reads it from the pushed tree
}

test("the seeded push gate refuses an unapproved push and admits it after the shipped commands", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    hostGit(path, ["config", "user.email", "po@example.invalid"]);
    hostGit(path, ["config", "user.name", "PO"]);
    // NVA-R33-SECGATEON: a real remote is required so security-scan.mjs (below) can
    // compute `candidate.repositorySha256` -- without one it stays null and the
    // security bucket refuses with "candidate repository identity is invalid" even
    // after a clean scan. This test's own concern is the PUSH bucket; the security
    // bucket now has to be driven green too since it is a second, independent
    // blocker on the same seeded gate chapter (see SECGATE-1 below for its own
    // dedicated satisfying-path proof).
    hostGit(path, ["remote", "add", "origin", "https://example.invalid/pipeline/fixture.git"]);
    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");

    const attemptPush = () => spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../hooks/guard-push.mjs", import.meta.url))],
      {
        cwd: path,
        encoding: "utf8",
        input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push origin HEAD:refs/heads/feat/x" } }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: path },
      },
    );
    const producer = fileURLToPath(new URL("../scripts/verify-evidence-producer.mjs", import.meta.url));
    const produceEvidence = () => spawnSync(process.execPath, [producer, "--root", path, "--out", "evidence/verify-latest.json", "--mode", "push"], {
      cwd: path, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: path },
    });
    // NVA-R33-SECGATEON: the second, independent bucket the seeded gate chapter now
    // also demands -- see SECGATE-1 below for its own dedicated satisfying-path proof.
    const securityScanScript = fileURLToPath(new URL("../scripts/security-scan.mjs", import.meta.url));
    const produceSecurityEvidence = () => spawnSync(process.execPath, [securityScanScript, "--root", path], {
      cwd: path, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: path },
    });
    // `approve-push`'s chat-mode challenge is written with `console.error`
    // directly (not the `writeError` dep), so this has to intercept the real
    // console method to see it -- same shape as `capturedStderr` in
    // pipeline-state.test.mjs.
    const state = (argv, deps = {}) => {
      const stderr = [];
      const originalError = console.error;
      console.error = (...values) => { stderr.push(values.join(" ")); };
      let code;
      try {
        code = pipelineStateRun(argv, { dir: path, writeError: (value) => stderr.push(String(value)), ...deps });
      } finally {
        console.error = originalError;
      }
      return { code, stderr: stderr.join("") };
    };
    // `gates.push_approval` is read from the COMMITTED bytes, so every step that
    // changes a tracked file has to be committed before the next one observes it.
    // NVA-R39-GENESISWIRE-RETRY (PO decision, 2026-08-29, backlog:
    // 2026-08-29-a-node-script-defeats-every-file-protection-guard.md): `--no-verify`
    // is the sanctioned escape ONLY for a later, already-tracked-file admin edit --
    // distinct from the genesis-commit first-appearance exemption above it, which the
    // FIRST `commit("seeded consumer")` call below still relies on unaided.
    const commit = (message, { noVerify = false } = {}) => {
      hostGit(path, ["add", "-A"]);
      hostGit(path, noVerify
        ? ["commit", "-q", "--no-verify", "-m", message]
        : ["commit", "-q", "--no-verify", "-m", message, "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]);
    };

    commit("seeded consumer");
    // The fresh seed carries only a design-pending map. Add a real bounded
    // concept through the existing fixture helper so the intended push and
    // security evidence refusals are reachable after the genesis commit.
    mkdirSync(join(path, "docs"), { recursive: true });
    writeFileSync(join(path, "docs", "architecture-fixture-plan.md"), "Bounded architecture fixture plan.\n");
    materializeArchitectureDesignFixture({
      rootDir: path,
      planPath: "docs/architecture-fixture-plan.md",
      decisionRef: "PUSHSEED-2-ARCHITECTURE-FIXTURE",
    });
    const refused = attemptPush();
    assert.equal(refused.status, 2, `the seeded gate must refuse an unapproved push: ${refused.stderr}`);
    assert.match(String(refused.stderr), /evidence\/verify-latest\.json missing/u);
    assert.match(String(refused.stderr), /Push approval missing/u);

    // (1) The shipped baseline validates configuration, but cannot turn a
    // missing product command into green push evidence.
    const unconfiguredEvidence = produceEvidence();
    assert.equal(unconfiguredEvidence.status, 2, "missing product verification must fail closed");
    assert.match(String(unconfiguredEvidence.stderr), /VEP-NO-COMMAND/u);
    assert.equal(existsSync(join(path, "evidence", "verify-latest.json")), false);

    // (2) The human configures a real verify command; the producer then writes
    // candidate-bound evidence. Both steps the calibration already demands.
    const calibrationPath = join(path, "project", "pipeline.json");
    const calibration = JSON.parse(readFileSync(calibrationPath, "utf8"));
    calibration.verify = `${JSON.stringify(process.execPath)} -e "process.exit(0)"`;
    writeFileSync(calibrationPath, `${JSON.stringify(calibration, null, 2)}\n`);

    // (3) The human chooses the repository-wide Chat attribution posture.  The
    // seeded global `human_approval: signature` owns the push gate too, so an
    // old push-local change alone must not silently weaken it.  Conversely, a
    // committed global `chat` intentionally needs neither a key nor a TTY.
    const userPath = join(path, "pipeline.user.yaml");
    writeFileSync(userPath, readFileSync(userPath, "utf8").replace(/human_approval: "?signature"?/u, 'human_approval: "chat"'));
    commit("configure verify and global human approval", { noVerify: true });

    // (4) The artifact the approval binds, from the plugin's shipped template.
    assert.equal(state(["materialize-push-threat-model"]).code, 0);
    commit("push threat model");
    seedApprovedMiniFeature(path);
    commit("approved mini feature");
    assert.equal(produceEvidence().status, 0, "a configured, passing verify command must yield evidence");
    const securityEvidence = produceSecurityEvidence();
    assert.equal(securityEvidence.status, 0, `a fresh consumer with no catalog must yield a clean, non-blocking security scan: ${securityEvidence.stderr}${securityEvidence.stdout}`);

    // (5) Global Chat is explicitly non-attested: the recorded Chat answer is
    // enough, with no copy-back challenge and no terminal inspection.
    const approved = state(["approve-push", "--by", "po", "--remote", "origin", "--destination", "refs/heads/feat/x"], {
      isattyFn: () => { throw new Error("global chat must not inspect a terminal"); },
      readLineFn: () => { throw new Error("global chat must not read a terminal"); },
    });
    assert.equal(approved.code, 0, approved.stderr);

    const admitted = attemptPush();
    assert.equal(admitted.status, 0, `the approved push must be admitted: ${admitted.stderr}`);

    // And the approval is bound to THAT commit: one more commit re-closes the gate,
    // which is what stops an approval from becoming a standing licence.
    writeFileSync(join(path, "README.md"), "moved on\n");
    commit("a later commit");
    assert.equal(attemptPush().status, 2, "an approval must not travel to a commit nobody approved");
  } finally { dispose(path); }
});

// SECGATE-1 (NVA-R33-SECGATEON, backlog:
// 2026-08-28-seed-the-security-gate-on-now-that-its-satisfying-path-is-open.md): the
// security gate's own satisfying path, measured end to end in a real onboarded root,
// to the same standard PUSHSEED-2 above measures the push gate's. The push bucket is
// driven fully green FIRST so that whatever still refuses afterward can only be the
// SECURITY bucket -- proving it is a real, independent blocker rather than one that
// merely rides along on the push gate's own refusal. The scan itself is then run with
// an EMPTY environment (no PATH at all, so no external scanner binary is reachable --
// the same isolation shape security-scan.test.mjs's own NVA-R18-SCANBOOT fixture uses),
// establishing the no-external-scanner case by real subprocess measurement rather than
// by assuming the fixture-level proof generalizes to an actual onboarded root's layout.
//
// NOT measured here (disclosed rather than assumed): a true INSTALLED-PLUGIN-style
// deployment (no repo root above the plugin's own scripts/lib directories) for this
// specific push+onboarding flow -- that would need copying the whole onboarding/push/
// security-scan call graph into a rootless fixture tree, out of reach in this dispatch's
// budget. The narrower mechanism this satisfying path actually depends on -- gitleaks
// config resolution from an installed-plugin layout with no repo root at all -- IS
// already measured that way, in security-adapters/gitleaks.test.mjs ("run() resolves
// the plugin-shipped default config from an installed-plugin fixture with no repo root
// anywhere").
test("the seeded security gate refuses a push with missing security evidence and admits it after the shipped scan command runs (SECGATE-1)", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    hostGit(path, ["config", "user.email", "po@example.invalid"]);
    hostGit(path, ["config", "user.name", "PO"]);
    // A real remote is required so security-scan.mjs can compute
    // `candidate.repositorySha256` -- without one it stays null and the gate
    // refuses with "candidate repository identity is invalid" even after a clean
    // scan (same reason PUSHSEED-2 above now needs one too).
    hostGit(path, ["remote", "add", "origin", "https://example.invalid/pipeline/fixture.git"]);
    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");

    const attemptPush = () => spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../hooks/guard-push.mjs", import.meta.url))],
      {
        cwd: path,
        encoding: "utf8",
        input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push origin HEAD:refs/heads/feat/x" } }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: path },
      },
    );
    const verifyProducer = fileURLToPath(new URL("../scripts/verify-evidence-producer.mjs", import.meta.url));
    const produceVerifyEvidence = () => spawnSync(process.execPath, [verifyProducer, "--root", path, "--out", "evidence/verify-latest.json", "--mode", "push"], {
      cwd: path, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: path },
    });
    const securityScanScript = fileURLToPath(new URL("../scripts/security-scan.mjs", import.meta.url));
    const produceSecurityEvidenceNoScanners = () => spawnSync(process.execPath, [securityScanScript, "--root", path], {
      cwd: path, encoding: "utf8", env: {},
    });
    const state = (argv, deps = {}) => {
      const stderr = [];
      const originalError = console.error;
      console.error = (...values) => { stderr.push(values.join(" ")); };
      let code;
      try {
        code = pipelineStateRun(argv, { dir: path, writeError: (value) => stderr.push(String(value)), ...deps });
      } finally {
        console.error = originalError;
      }
      return { code, stderr: stderr.join("") };
    };
    // NVA-R39-GENESISWIRE-RETRY (PO decision, 2026-08-29, backlog:
    // 2026-08-29-a-node-script-defeats-every-file-protection-guard.md): `--no-verify`
    // is the sanctioned escape ONLY for a later, already-tracked-file admin edit --
    // distinct from the genesis-commit first-appearance exemption above it, which the
    // FIRST `commit("seeded consumer")` call below still relies on unaided.
    const commit = (message, { noVerify = false } = {}) => {
      hostGit(path, ["add", "-A"]);
      hostGit(path, noVerify
        ? ["commit", "-q", "--no-verify", "-m", message]
        : ["commit", "-q", "--no-verify", "-m", message, "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]);
    };

    commit("seeded consumer");
    // Keep this independent fresh consumer on the same current-map boundary
    // before isolating the missing security-evidence refusal.
    mkdirSync(join(path, "docs"), { recursive: true });
    writeFileSync(join(path, "docs", "architecture-fixture-plan.md"), "Bounded architecture fixture plan.\n");
    materializeArchitectureDesignFixture({
      rootDir: path,
      planPath: "docs/architecture-fixture-plan.md",
      decisionRef: "SECGATE-1-ARCHITECTURE-FIXTURE",
    });
    const refused = attemptPush();
    assert.equal(refused.status, 2, `the seeded gate must refuse: ${refused.stderr}`);
    assert.match(String(refused.stderr), /evidence\/security-latest\.json missing/u,
      "the security gate's own missing-evidence finding is in the refusal");

    // Drive the PUSH bucket (verify evidence + approval) fully green first.
    const calibrationPath = join(path, "project", "pipeline.json");
    const calibration = JSON.parse(readFileSync(calibrationPath, "utf8"));
    calibration.verify = `${JSON.stringify(process.execPath)} -e "process.exit(0)"`;
    writeFileSync(calibrationPath, `${JSON.stringify(calibration, null, 2)}\n`);
    const userPath = join(path, "pipeline.user.yaml");
    writeFileSync(userPath, readFileSync(userPath, "utf8").replace(/human_approval: "?signature"?/u, 'human_approval: "chat"'));
    commit("configure verify and global human approval", { noVerify: true });
    assert.equal(state(["materialize-push-threat-model"]).code, 0);
    commit("push threat model");
    // C72 C46 (PO decision): the v2 verdict decides the scan's exit, and a project without its own catalogue gets the plugin's default one, whose
    // required capabilities cannot be satisfied with no scanner reachable. This case measures the push gate's refusal and admission shape, so the
    // fixture project ships an EMPTY catalogue (no capability required), committed before the approval that binds HEAD (same shape as security-scan.test.mjs T23).
    mkdirSync(join(path, "governance", "security-controls"), { recursive: true });
    writeFileSync(join(path, "governance", "security-controls", "catalog.json"), JSON.stringify({ controls: [], moduleAttribution: [] }));
    commit("empty security catalogue");
    seedApprovedMiniFeature(path);
    commit("approved mini feature");
    assert.equal(produceVerifyEvidence().status, 0, "a configured, passing verify command must yield evidence");
    const approved = state(["approve-push", "--by", "po", "--remote", "origin", "--destination", "refs/heads/feat/x"], {
      isattyFn: () => { throw new Error("global chat must not inspect a terminal"); },
      readLineFn: () => { throw new Error("global chat must not read a terminal"); },
    });
    assert.equal(approved.code, 0, approved.stderr);

    // QG-04 restatement (C20 G20-25): the normal Verify now runs the configured security gate itself (suite baseline-security),
    // so the push-mode Verify above already wrote the security evidence. That is asserted here as the new duty; the evidence is
    // then removed (evidence/ is ignored, the tree stays clean) so the original duty below stays isolated: with the push bucket
    // satisfied, the security bucket alone refuses missing evidence, and the shipped scan command admits the push again.
    assert.equal(existsSync(join(path, "evidence", "security-latest.json")), true, "the push-mode Verify ran the configured security gate (G20-25)");
    for (const name of ["security-latest.json", "security-latest.v2.json", "security-latest.v2.verdict.json"]) rmSync(join(path, "evidence", name), { force: true });

    // The push bucket is fully satisfied now. Only the security bucket can still refuse.
    const stillRefused = attemptPush();
    assert.equal(stillRefused.status, 2, "the push gate is satisfied, but the security gate alone must still refuse");
    assert.match(String(stillRefused.stderr), /evidence\/security-latest\.json missing/u);
    assert.doesNotMatch(String(stillRefused.stderr), /Push approval missing/u, "only the security bucket should still be complaining");

    // The shipped command the manifest chapter names, run with NO scanner binary
    // reachable at all: a fresh consumer ships no governance/security-controls/
    // catalog.json, so the required-capability plan is empty and the verdict is
    // CLEAN regardless of which scanners are actually present.
    const scanResult = produceSecurityEvidenceNoScanners();
    assert.equal(scanResult.status, 0, `security-scan must exit 0 with no scanners reachable: status=${scanResult.status} signal=${scanResult.signal} error=${scanResult.error?.code ?? ""} stderr=${scanResult.stderr} stdout=${String(scanResult.stdout).slice(0, 1500)}`);
    assert.equal(existsSync(join(path, "evidence", "security-latest.json")), true);
    assert.equal(existsSync(join(path, "evidence", "security-latest.v2.json")), true);
    assert.equal(existsSync(join(path, "evidence", "security-latest.v2.verdict.json")), true);

    const admitted = attemptPush();
    assert.equal(admitted.status, 0, `the fully-satisfied push must be admitted: ${admitted.stderr}`);
  } finally { dispose(path); }
});

// SECGATE-2 (NVA-CF-BL20-SECGATEINSTALLED, backlog:
// 2026-08-28-seed-the-security-gate-on-now-that-its-satisfying-path-is-open.md): SECGATE-1
// above measures the security gate's push-refusal/push-admission shape, but its own dedicated
// scan call runs with an EMPTY environment specifically so gitleaks is never reported
// "installed" -- resolveGitleaksConfigPath() is therefore never invoked at all by that test,
// from this checkout's own location or anywhere else (isInstalled() returns false before
// run() is ever called). That leaves the exact mechanism the backlog item's "Correction"
// section is about -- GITLEAKS_CONFIG_PATH's four-directory climb, which only finds a
// repo-root .gitleaks.toml when the adapter module's OWN on-disk location has one above it --
// entirely unmeasured for the security-scan.mjs orchestration this satisfying path actually
// runs (as opposed to the standalone gitleaks.mjs module, already covered by
// security-adapters/gitleaks.test.mjs's own "installed-plugin fixture" test cited in
// SECGATE-1's comment above).
//
// This test closes that gap: it copies the WHOLE transitive local-import closure of
// security-scan.mjs (traced by hand below, every local `import ... from "./..."` /
// `"../..."` statement followed to its own file, recursively; none of these files imports
// anything else local) into a fresh fixture tree shaped
// `plugins/pipeline-core/{scripts,lib,config,security}/...` with NO repo root anywhere above
// it -- modeling an installed-plugin (marketplace) deployment, the same shape
// gitleaks.test.mjs's own fixture models for the adapter alone. It then imports the FIXTURE's
// own copy of security-scan.mjs (never the real, checkout-resident one) and runs its exported
// `runSecurityScan()` against a real, plain git candidate root, with a stub gitleaks "binary"
// made installed via PIPELINE_GITLEAKS_PATH and trusted via the sanctioned
// `assessTrustedExecutablePath` test seam (mirrors security-scan.test.mjs's own
// mockAssessFixtureBinary) -- so the adapter's real run() path, and therefore its real
// resolveGitleaksConfigPath() call, actually executes from the fixture's own installed-plugin
// location.
//
// Transitive closure (traced 2026-08-29 by following every local import AND re-export
// statement, not only `import` lines -- tool-identity.mjs's own link to
// trusted-tool-resolution.mjs is a bare `export { ... } from "../lib/..."` re-export, caught
// only on a second, broader pass): scripts/security-scan.mjs, scripts/tool-identity.mjs,
// scripts/security-adapters/{gitleaks,osv-scanner,semgrep,license-check}.mjs,
// scripts/pipeline-manifest.schema.json (manifest.mjs's DEFAULT_SCHEMA_PATH, never actually
// read here -- the candidate carries no manifest at all -- copied for completeness),
// lib/manifest.mjs, lib/project-authority.mjs, lib/security-completeness-gate.mjs,
// lib/security-evidence-evaluator.mjs, lib/security-capability-plan-builder.mjs,
// lib/security-policy-resolver.mjs, lib/document-hooks.mjs, lib/yaml-lite.mjs,
// lib/schema-lite.mjs, lib/worktree-lifecycle.mjs, lib/windows-private-state.mjs,
// lib/successful-spawn.mjs, lib/semgrep-baseline.mjs with its closure (close-commit-split.mjs,
// administration-documentation-paths.mjs, record-only-paths.mjs),
// lib/trusted-tool-resolution.mjs, config/security/gitleaks-default.toml,
// config/security/license-allowlist.default.json, security/semgrep/pipeline.yml (the other two
// plugin-shipped scanner defaults -- copied for fixture completeness even though this test's
// own assertions are gitleaks-specific).
//
// NOT measured here (disclosed, same discipline as SECGATE-1's own comment): guard-push.mjs and
// the onboarding/push-approval machinery are NOT copied into the fixture -- guard-push.mjs only
// READS the evidence security-scan.mjs already wrote (SECGATE-1 proves that half end to end),
// and neither onboarding nor push-approval does any directory-walk-up config resolution of its
// own, so both are orthogonal to the installed-plugin gap this test exists to close.
test("the fixture's own security-scan.mjs call graph, deployed with no repo root above it (installed-plugin shape), resolves gitleaks to the plugin-shipped default config and completes a clean scan (SECGATE-2)", async () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "secgate-installed-fixture-"));
  const scanRootDir = root();
  try {
    hostGit(scanRootDir, ["init", "--initial-branch=main"]);
    hostGit(scanRootDir, ["config", "user.email", "po@example.invalid"]);
    hostGit(scanRootDir, ["config", "user.name", "PO"]);
    hostGit(scanRootDir, ["remote", "add", "origin", "https://example.invalid/pipeline/fixture.git"]);
    writeFileSync(join(scanRootDir, "README.md"), "installed-plugin security-scan fixture candidate\n");
    // C72 C46 (PO decision): the v2 verdict decides the exit, and a project without its own catalogue gets the plugin's default one, whose required
    // capabilities (here osv-scanner and semgrep) are missing in this fixture. This case measures gitleaks's config resolution from the installed
    // shape, so the candidate ships an EMPTY project catalogue: no capability is required and the clean scan exits 0 (the same shape as security-scan.test.mjs T23).
    mkdirSync(join(scanRootDir, "governance", "security-controls"), { recursive: true });
    writeFileSync(join(scanRootDir, "governance", "security-controls", "catalog.json"), JSON.stringify({ controls: [], moduleAttribution: [] }));
    hostGit(scanRootDir, ["add", "-A"]);
    hostGit(scanRootDir, ["commit", "-q", "-m", "seed candidate"]);

    const COPY_MAP = [
      ["../scripts/security-scan.mjs", ["plugins", "pipeline-core", "scripts", "security-scan.mjs"]],
      ["../scripts/security-scan-cli-support.mjs", ["plugins", "pipeline-core", "scripts", "security-scan-cli-support.mjs"]],
      ["../scripts/tool-identity.mjs", ["plugins", "pipeline-core", "scripts", "tool-identity.mjs"]],
      // Candidate 33 (layering group 6): scripts/tool-identity.mjs became a facade over lib/tool-identity-core.mjs, so the import closure of this fixture grew by it.
      ["./tool-identity-core.mjs", ["plugins", "pipeline-core", "lib", "tool-identity-core.mjs"]],
      ["./trusted-tool-resolution.mjs", ["plugins", "pipeline-core", "lib", "trusted-tool-resolution.mjs"]],
      ["./security-scanner-diagnostics.mjs", ["plugins", "pipeline-core", "lib", "security-scanner-diagnostics.mjs"]],
      ["./security-scanner-diagnostics-publication.mjs", ["plugins", "pipeline-core", "lib", "security-scanner-diagnostics-publication.mjs"]],
      ["./security-remote-identity.mjs", ["plugins", "pipeline-core", "lib", "security-remote-identity.mjs"]],
      ["../scripts/security-adapters/gitleaks.mjs", ["plugins", "pipeline-core", "scripts", "security-adapters", "gitleaks.mjs"]],
      // Candidate 33 (L3-pub group 2): the gitleaks adapter re-exports its code from lib/gitleaks-core.mjs, so the import closure of this fixture grew by it.
      ["./gitleaks-core.mjs", ["plugins", "pipeline-core", "lib", "gitleaks-core.mjs"]],
      // QG-04 restatement (candidate 22b CGF-06): the gitleaks adapter now reads the known Pipeline schemas from this module, so the import closure of this fixture grew by it.
      ["./generated-artefact-schema.mjs", ["plugins", "pipeline-core", "lib", "generated-artefact-schema.mjs"]],
      ["../scripts/security-adapters/osv-scanner.mjs", ["plugins", "pipeline-core", "scripts", "security-adapters", "osv-scanner.mjs"]],
      ["../scripts/security-adapters/semgrep.mjs", ["plugins", "pipeline-core", "scripts", "security-adapters", "semgrep.mjs"]],
      ["../scripts/security-adapters/license-check.mjs", ["plugins", "pipeline-core", "scripts", "security-adapters", "license-check.mjs"]],
      // QG-04 restatement (C29e T8, ADR-0103): security-scan.mjs imports the Trivy adapter (node: imports only) and lib/trivy-baseline.mjs (local import: semgrep-baseline.mjs, copied below).
      ["../scripts/security-adapters/trivy.mjs", ["plugins", "pipeline-core", "scripts", "security-adapters", "trivy.mjs"]],
      ["./trivy-baseline.mjs", ["plugins", "pipeline-core", "lib", "trivy-baseline.mjs"]],
      ["../scripts/pipeline-manifest.schema.json", ["plugins", "pipeline-core", "scripts", "pipeline-manifest.schema.json"]],
      ["./manifest.mjs", ["plugins", "pipeline-core", "lib", "manifest.mjs"]],
      ["./project-authority.mjs", ["plugins", "pipeline-core", "lib", "project-authority.mjs"]],
      ["./project-authority-read.mjs", ["plugins", "pipeline-core", "lib", "project-authority-read.mjs"]],
      ["./security-completeness-gate.mjs", ["plugins", "pipeline-core", "lib", "security-completeness-gate.mjs"]],
      // QG-04 restatement (C68 D6, A14/X7): security-scan.mjs records the triage receipt through lib/security-triage-receipt.mjs, which the completeness gate also reads (node: imports only), so the import closure of this fixture grew by it.
      ["./security-triage-receipt.mjs", ["plugins", "pipeline-core", "lib", "security-triage-receipt.mjs"]],
      // QG-04 restatement (C19 D4b/E3): the completeness gate now takes the shared freshness verdict, so its local import closure grew by this module (no local imports of its own).
      ["./evidence-freshness-codes.mjs", ["plugins", "pipeline-core", "lib", "evidence-freshness-codes.mjs"]],
      // QG-04 restatement (C20 G20-25): the completeness gate and security-scan.mjs read the four close states from this module (no local imports of its own).
      ["./security-close-status.mjs", ["plugins", "pipeline-core", "lib", "security-close-status.mjs"]],
      // QG-04 restatement (candidate 30f, G3B): the plan-gate scanner refusal names the install route through the toolchain registry, so the close-status module's import closure grew by it (no local imports of its own).
      ["./toolchain-registry.mjs", ["plugins", "pipeline-core", "lib", "toolchain-registry.mjs"]],
      // QG-04 restatement (C75 GW-17/A): security-scan-cli-support.mjs imports scripts/toolchain-preflight.mjs, so the import closure of this fixture grew by it and its static local imports (traced by following every local import; its dynamic imports are lazy and not on the scan path).
      ["../scripts/toolchain-preflight.mjs", ["plugins", "pipeline-core", "scripts", "toolchain-preflight.mjs"]],
      ["./sbom-close.mjs", ["plugins", "pipeline-core", "lib", "sbom-close.mjs"]],
      ["./sbom-node-adapter.mjs", ["plugins", "pipeline-core", "lib", "sbom-node-adapter.mjs"]],
      ["./sbom-manifest.mjs", ["plugins", "pipeline-core", "lib", "sbom-manifest.mjs"]],
      ["./sbom-lockfile-readers.mjs", ["plugins", "pipeline-core", "lib", "sbom-lockfile-readers.mjs"]],
      ["./entrypoint.mjs", ["plugins", "pipeline-core", "lib", "entrypoint.mjs"]],
      ["./toolchain-deferrals.mjs", ["plugins", "pipeline-core", "lib", "toolchain-deferrals.mjs"]],
      ["./machine-plane.mjs", ["plugins", "pipeline-core", "lib", "machine-plane.mjs"]],
      ["../scripts/security-readiness/gitleaks-readiness.mjs", ["plugins", "pipeline-core", "scripts", "security-readiness", "gitleaks-readiness.mjs"]],
      ["../scripts/security-readiness/probe-retry.mjs", ["plugins", "pipeline-core", "scripts", "security-readiness", "probe-retry.mjs"]],
      ["../scripts/security-readiness/osv-scanner-readiness.mjs", ["plugins", "pipeline-core", "scripts", "security-readiness", "osv-scanner-readiness.mjs"]],
      ["../scripts/security-readiness/semgrep-readiness.mjs", ["plugins", "pipeline-core", "scripts", "security-readiness", "semgrep-readiness.mjs"]],
      ["../scripts/security-readiness/trivy-readiness.mjs", ["plugins", "pipeline-core", "scripts", "security-readiness", "trivy-readiness.mjs"]],
      ["./security-evidence-evaluator.mjs", ["plugins", "pipeline-core", "lib", "security-evidence-evaluator.mjs"]],
      ["./security-capability-plan-builder.mjs", ["plugins", "pipeline-core", "lib", "security-capability-plan-builder.mjs"]],
      ["./security-policy-resolver.mjs", ["plugins", "pipeline-core", "lib", "security-policy-resolver.mjs"]],
      ["./document-hooks.mjs", ["plugins", "pipeline-core", "lib", "document-hooks.mjs"]],
      ["./yaml-lite.mjs", ["plugins", "pipeline-core", "lib", "yaml-lite.mjs"]],
      ["./schema-lite.mjs", ["plugins", "pipeline-core", "lib", "schema-lite.mjs"]],
      ["./project-authority-vendor.mjs", ["plugins", "pipeline-core", "lib", "project-authority-vendor.mjs"]],
      ["./worktree-lifecycle.mjs", ["plugins", "pipeline-core", "lib", "worktree-lifecycle.mjs"]],
      ["./worktree-lifecycle-support.mjs", ["plugins", "pipeline-core", "lib", "worktree-lifecycle-support.mjs"]],
      // QG-04 restatement (C72 W6-DC2): worktree-lifecycle-support.mjs imports repository discovery from the write-free worktree-discovery-read.mjs.
      ["./worktree-discovery-read.mjs", ["plugins", "pipeline-core", "lib", "worktree-discovery-read.mjs"]],
      ["./worktree-lifecycle-custody.mjs", ["plugins", "pipeline-core", "lib", "worktree-lifecycle-custody.mjs"]],
      ["./worktree-lifecycle-cleanup.mjs", ["plugins", "pipeline-core", "lib", "worktree-lifecycle-cleanup.mjs"]],
      ["./git-null-device.mjs", ["plugins", "pipeline-core", "lib", "git-null-device.mjs"]],
      ["./windows-private-state.mjs", ["plugins", "pipeline-core", "lib", "windows-private-state.mjs"]],
      ["./successful-spawn.mjs", ["plugins", "pipeline-core", "lib", "successful-spawn.mjs"]],
      // QG-04 restatement (C72): windows-private-state.mjs records its verdicts through lib/verdict-receipt.mjs (local import: private-state-write-guard.mjs, no local imports of its own).
      ["./verdict-receipt.mjs", ["plugins", "pipeline-core", "lib", "verdict-receipt.mjs"]],
      ["./private-state-write-guard.mjs", ["plugins", "pipeline-core", "lib", "private-state-write-guard.mjs"]],
      // QG-04 restatement (C72): close-commit-split.mjs now reads the commit-message policy and the Git command core, so the import closure of this fixture grew by the modules below (traced by following every local import).
      ["./commit-message-policy.mjs", ["plugins", "pipeline-core", "lib", "commit-message-policy.mjs"]],
      ["./critic-skip-decision.mjs", ["plugins", "pipeline-core", "lib", "critic-skip-decision.mjs"]],
      ["./dispatch-record.mjs", ["plugins", "pipeline-core", "lib", "dispatch-record.mjs"]],
      ["./git-cmd-core.mjs", ["plugins", "pipeline-core", "lib", "git-cmd-core.mjs"]],
      ["./git-cmd.mjs", ["plugins", "pipeline-core", "lib", "git-cmd.mjs"]],
      ["./sync-process.mjs", ["plugins", "pipeline-core", "lib", "sync-process.mjs"]],
      // QG-04 restatement (C28e, ADR-0093): security-scan.mjs reads the Semgrep baseline from this module; it resolves the feature range through
      // close-commit-split.mjs, whose own local import closure is the next two modules (record-only-paths.mjs imports nothing local).
      ["./semgrep-baseline.mjs", ["plugins", "pipeline-core", "lib", "semgrep-baseline.mjs"]],
      ["./close-commit-split.mjs", ["plugins", "pipeline-core", "lib", "close-commit-split.mjs"]],
      ["./administration-documentation-paths.mjs", ["plugins", "pipeline-core", "lib", "administration-documentation-paths.mjs"]],
      ["./record-only-paths.mjs", ["plugins", "pipeline-core", "lib", "record-only-paths.mjs"]],
      ["../config/security/gitleaks-default.toml", ["plugins", "pipeline-core", "config", "security", "gitleaks-default.toml"]],
      ["../config/security/license-allowlist.default.json", ["plugins", "pipeline-core", "config", "security", "license-allowlist.default.json"]],
      ["../security/semgrep/pipeline.yml", ["plugins", "pipeline-core", "security", "semgrep", "pipeline.yml"]],
    ];
    for (const [sourceRel, destSegments] of COPY_MAP) {
      const sourcePath = fileURLToPath(new URL(sourceRel, import.meta.url));
      const destPath = join(fixtureRoot, ...destSegments);
      mkdirSync(join(fixtureRoot, ...destSegments.slice(0, -1)), { recursive: true });
      copyFileSync(sourcePath, destPath);
    }
    // Sanity: this fixture models a deployment with NO repo root at all above `plugins/` --
    // the exact shape GITLEAKS_CONFIG_PATH's four-directory climb must fail to find a
    // repo-root .gitleaks.toml in, forcing the plugin-shipped-default branch.
    assert.equal(existsSync(join(fixtureRoot, ".gitleaks.toml")), false, "sanity: fixture must carry no repo-root .gitleaks.toml");

    const fixtureSecurityScanUrl = pathToFileURL(join(fixtureRoot, "plugins", "pipeline-core", "scripts", "security-scan.mjs")).href;
    const fixtureSecurityScan = await import(fixtureSecurityScanUrl);

    const stubGitleaksBinary = join(fixtureRoot, "gitleaks-stub");
    writeFileSync(stubGitleaksBinary, "not a real binary -- fixtureSpawn below is fully substituted\n");

    let invokedConfigArg = "unset (spawnFn never reached --report-path)";
    const fixtureSpawn = (_cmd, args = []) => {
      const reportIdx = args.indexOf("--report-path");
      if (reportIdx === -1) return { status: 0, stdout: "", stderr: "", error: null };
      const configIdx = args.indexOf("--config");
      invokedConfigArg = configIdx === -1 ? null : args[configIdx + 1];
      writeFileSync(args[reportIdx + 1], "[]");
      return { status: 0, stdout: "", stderr: "", error: null };
    };

    const { evidence, exitCode } = await fixtureSecurityScan.runSecurityScan({
      rootDir: scanRootDir,
      env: { PIPELINE_GITLEAKS_PATH: stubGitleaksBinary },
      spawnFn: fixtureSpawn,
      timeoutMs: 20000,
      assessTrustedExecutablePath: () => ({ ok: true, path: stubGitleaksBinary }),
    });

    const expectedFixtureDefault = join(fixtureRoot, "plugins", "pipeline-core", "config", "security", "gitleaks-default.toml");
    assert.equal(invokedConfigArg, expectedFixtureDefault,
      "the fixture's own security-scan.mjs must resolve gitleaks's --config to ITS OWN copy of the plugin-shipped default, never a this-checkout path");
    const realRepoRoot = fileURLToPath(new URL("../../..", import.meta.url));
    assert.ok(!String(invokedConfigArg).startsWith(realRepoRoot),
      `the resolved config must not point back into this repository's real checkout (${realRepoRoot}) at all, got: ${invokedConfigArg}`);

    const gitleaksEntry = evidence.scanners.find((s) => s.tool === "gitleaks");
    assert.equal(gitleaksEntry?.status, "PASS", `gitleaks must actually run and pass from the installed-plugin fixture: ${JSON.stringify(gitleaksEntry)}`);
    assert.equal(exitCode, 0, `a clean scan from the installed-plugin fixture must exit 0: ${JSON.stringify(evidence.scanners)}`);
    assert.equal(existsSync(join(scanRootDir, "evidence", "security-latest.json")), true);
  } finally {
    dispose(scanRootDir);
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

// PUSHPROOF-1. Backlog:
// 2026-08-09-critical-human-proof-not-materialized-for-signature-mode. Before
// this seed existed, a fresh project had NO `project/critical-human-proof.json`
// at all, so the very first `approve-push` in `signature` mode -- this repo's
// own default, and the mode PUSHSEED-2 above does NOT exercise -- refused with
// `CRITICAL-PROOF-POLICY-KIND-REQUIRED` instead of reaching the proof-flag gate
// PUSHSEED-2 measures. The only way out was the full signed Human-Guard-Override
// ceremony just to create the one file that declares `push` as proof-requiring.
//
// Driven end to end in a REAL temporary root, the same standard as PUSHSEED-2,
// for BOTH `gates.push_approval` modes: onboarding must materialize the policy
// file regardless of which mode a project's operator later chooses, because
// that choice is made in `pipeline.user.yaml` -- editable at any point after
// onboarding -- not at onboarding time itself.
//
// `signature` half: `approve-push` in signature mode demands SIX flags
// (--by/--remote/--destination/--proof-request/--proof-authority/--proof) --
// `parseExactFlags` refuses BEFORE `verifyCriticalHumanProof` is ever reached
// if even one is missing, and with the policy file absent that earlier refusal
// fires regardless of this fix. All six MUST be supplied here so the command
// actually reaches the policy-kind check this test exists to pin; fewer flags
// only demonstrates the unrelated flag-parsing refusal and would pass
// unchanged whether or not this fix exists.
//
// `chat` half: the committed global `human_approval: chat` stand-down is read
// BEFORE `requiredKinds` is even consulted, so a chat-mode
// `approve-push` succeeds whether or not `project/critical-human-proof.json`
// exists -- there is no policy-kind refusal to reproduce here, pre- or
// post-fix. This half is therefore driven end to end (PUSHSEED-2's chat
// shape) as a regression guard: the seeded policy file must not break the
// already-satisfiable chat path.
test("onboarding materializes project/critical-human-proof.json declaring push, for both global human approval modes", () => {
  const signatureRoot = root();
  const chatRoot = root();
  try {
    for (const { path, mode } of [{ path: signatureRoot, mode: "signature" }, { path: chatRoot, mode: "chat" }]) {
      hostGit(path, ["init", "--initial-branch=main"]);
      hostGit(path, ["config", "user.email", "po@example.invalid"]);
      hostGit(path, ["config", "user.name", "PO"]);
      const seed = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
      assert.equal(applyProjectOnboardingV3(seed, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");

      // The file exists at onboarding, not after a manual follow-up command.
      const policyPath = join(path, "project", "critical-human-proof.json");
      assert.equal(existsSync(policyPath), true, `${mode}: critical-human-proof.json must be materialized at onboarding`);
      const policy = JSON.parse(readFileSync(policyPath, "utf8"));
      assert.equal(policy.schema, "pipeline.critical-human-proof-policy.v1");
      assert.deepEqual(policy.requiredKinds, ["push"]);

      // A REAL subprocess, not the in-process `run()` entry point: the CLI's
      // refusal text is written with `console.error` directly, which the
      // in-process call has no way to intercept, so pattern-matching the
      // refusal (the whole point of this half) needs the real stderr stream.
      const state = (...args) => spawnSync(process.execPath, [PIPELINE_STATE_SCRIPT, ...args], {
        cwd: path, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: path },
      });
      // `gates.push_approval` is read from COMMITTED bytes (ADR-0056), same as
      // PUSHSEED-2 above.
      const commit = (message) => {
        hostGit(path, ["add", "-A"]);
        hostGit(path, ["commit", "-q", "--no-verify", "-m", message, "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]);
      };
      if (mode === "chat") {
        const userPath = join(path, "pipeline.user.yaml");
        writeFileSync(userPath, readFileSync(userPath, "utf8").replace(/human_approval: "?signature"?/u, 'human_approval: "chat"'));
      }
      commit(`seeded consumer (${mode})`);

      // The artifact `approve-push` binds, for both modes -- required before
      // either can reach its own next real gate (PUSHSEED-2's step (4)).
      assert.equal(state("materialize-push-threat-model").status, 0);
      commit(`push threat model (${mode})`);

      if (mode === "signature") {
        // Before this fix: refused with CRITICAL-PROOF-POLICY-KIND-REQUIRED,
        // because no policy file existed to declare `push` at all. All six
        // flags are supplied (see comment above the test) so the command
        // actually reaches `verifyCriticalHumanProof` rather than refusing
        // earlier at `parseExactFlags` for an unrelated reason. The proof
        // paths are deliberately unresolvable -- reaching the resulting
        // CRITICAL-PROOF-EXTERNAL-PATH refusal (rather than a completed
        // signed approval, which is out of this test's scope) is itself the
        // proof that the policy-kind check was satisfied and passed through.
        const attempted = state(
          "approve-push", "--by", "po", "--remote", "origin", "--destination", "refs/heads/feat/x",
          "--proof-request", "unused-request.json", "--proof-authority", "unused-authority.json", "--proof", "unused-proof.json",
        );
        assert.equal(attempted.status, 2, attempted.stderr);
        assert.doesNotMatch(String(attempted.stderr), /CRITICAL-PROOF-POLICY-KIND-REQUIRED/u,
          "a fresh signature-mode project must not be refused for an undeclared push policy");
        assert.match(String(attempted.stderr), /CRITICAL-PROOF-EXTERNAL-PATH/u,
          "the refusal must be the external-proof gate reached AFTER the policy-kind check, not the policy-kind refusal itself");
        // C67 TB2 restatement, same intent: the relative proof paths above are the not-absolute trigger, and the refusal now names it with its repair.
        assert.match(String(attempted.stderr), /Cause: not-absolute\. A proof path is not an absolute path\. Repair: pass each of the three paths exactly as the signing step printed it, as an absolute path\./u,
          "the external-proof refusal names which of its three triggers fired and the one repair for it");
      } else {
        // Global `chat` stands the private-key proof down before `requiredKinds`
        // is even consulted, so this
        // half exercises `approve-push` to a genuine completed approval
        // (PUSHSEED-2's chat shape) rather than a proxy command: materializing
        // the policy file must not regress the already-satisfiable chat path.
        // No terminal/copy-back confirmation is permitted under this global
        // posture, so the real CLI subprocess must complete directly.
        const approved = state("approve-push", "--by", "po", "--remote", "origin", "--destination", "refs/heads/feat/x");
        assert.equal(approved.status, 0, `global chat approval must be terminal-free: ${approved.stderr}`);
      }
    }
  } finally { dispose(signatureRoot); dispose(chatRoot); }
});

// IGNORESEED-1. Both halves. The Pipeline tells every agent to write into
// `scratch/` and every evidence producer to write into `evidence/`, and ignored
// neither -- the bootstrap skill said so in its own text, which made it a
// documented gap rather than an unknown one. `evidence/` is the one that bites:
// `security-scan.mjs` refuses a dirty working tree, so the evidence the push gate
// demands is what makes the scan producing the rest of it impossible.
// `project/pipeline-state.json` bites the same way from the other direction: it
// changes on nearly every `pipeline-state.mjs` command (including `approve-push`
// itself), so leaving it trackable dirties the tree on every command and can
// invalidate an already-signed, commit-bound push approval if re-committed
// (`docs/state.md`, GF-084).
//
// The other half is the boundary: appending to a `.gitignore` a project already
// owns is a different decision with a different cost, and the seed does not take
// it unasked.
test("onboarding seeds ignore rules for the paths it writes into, and never touches a .gitignore the project owns", () => {
  const fresh = root();
  const owned = root();
  try {
    // A REAL repository, because the second half of this check is what Git itself
    // does with the rules -- an assertion about the file's text alone would not
    // have caught an unanchored rule reaching a nested directory.
    hostGit(fresh, ["init", "--initial-branch=main"]);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: fresh, deps: fakeDeps });
    const freshApplied = applyProjectOnboardingV3(plan, { rootDir: fresh, activate: true, deps: fakeDeps });
    assert.equal(freshApplied.status, "applied");
    // DoD 3: a project with no .gitignore behaves exactly as today -- the
    // from-scratch seed already covers every required pattern, so the
    // owned-.gitignore ask below must never also fire here.
    assert.equal(Object.prototype.hasOwnProperty.call(freshApplied, "projectIgnoreGapAction"), false,
      "a freshly seeded .gitignore already satisfies every required pattern; no ask is needed");
    const seeded = readFileSync(join(fresh, ".gitignore"), "utf8");
    assert.match(seeded, /^\/scratch\/$/mu, "the directory the bootstrap skill sends every agent to");
    assert.match(seeded, /^\/evidence\/$/mu, "the directory the shipped evidence producers write to");
    assert.match(seeded, /^\/project\/pipeline-state\.json$/mu, "pipeline-state.mjs's own working-tree state file");
    // Anchored, so `backlog/evidence/` and friends are NOT swallowed. This exact
    // one-character omission already cost this repository its closure citations.
    assert.equal(seeded.includes("\nevidence/"), false, "the rule must be anchored, never bare `evidence/`");
    assert.equal(seeded.includes("\nscratch/"), false, "the rule must be anchored, never bare `scratch/`");
    // And it is a real ignore, not just a file: Git itself must agree. The seed
    // initializes the repository, so `git check-ignore` runs against the real thing.
    // `hostGit` asserts exit 0, so it cannot express a check whose non-zero exit
    // is the meaningful answer; `check-ignore` is exactly that shape.
    const checkIgnore = (candidate) => spawnSync("git", ["check-ignore", "-q", candidate],
      { cwd: fresh, encoding: "utf8" }).status;
    for (const candidate of [
      "scratch/note.md",
      "evidence/verify-latest.json",
      "project/pipeline-state.json",
      ".claude/worktrees/agent-abc123/note.md",
      ".claude/settings.local.json",
      ".claude/.usage-2026-08-29.json",
      ".claude/.stop-suggest-2026-08-29.json",
      ".claude/.pipeline-install-consent-2026-08-29.json",
      ".claude/.main-session-model-identity-2026-08-29.json",
    ]) {
      assert.equal(checkIgnore(candidate), 0, `git must ignore ${candidate}`);
    }
    // ...and it must NOT reach a nested evidence directory a project may own.
    assert.notEqual(checkIgnore("backlog/evidence/x.md"), 0,
      "an anchored rule must not swallow a nested evidence directory");
    // A dirty `.claude/` session-scratch subpath must never block verify's
    // tree-cleanliness check, but tracked config under `.claude/` (the config
    // this project's own onboarding wrote) must stay unaffected -- never
    // swallowed by a blanket `.claude/` ignore.
    assert.notEqual(checkIgnore(".claude/settings.json"), 0,
      "tracked .claude/ config must never be swallowed by the session-scratch entries");

    // GF-084 regression: the seed is USELESS if `project/pipeline-state.json` can
    // already be tracked before it takes effect. Investigation found no such
    // window in this module -- `pipeline-state.mjs` (out of scope here) is the
    // only writer of that file, and it can only run once onboarding's own
    // authority files exist, i.e. strictly after `applyProjectOnboardingV3` has
    // already written this exact `.gitignore` synchronously. This proves the
    // "in practice" half against a REAL repository rather than trusting that
    // reasoning alone: create the file the way it first appears in the wild (a
    // later writer, simulated directly since `pipeline-state.mjs` is not under
    // test here), then run the real `git add -A` a first commit would use, and
    // confirm the index never picked it up.
    writeFileSync(join(fresh, "project", "pipeline-state.json"), "{}\n");
    hostGit(fresh, ["add", "-A"]);
    const staged = spawnSync("git", ["ls-files", "project/pipeline-state.json"],
      { cwd: fresh, encoding: "utf8" }).stdout.trim();
    assert.equal(staged, "", "project/pipeline-state.json must never be staged by `git add -A` once it exists");

    // A project that already owns one keeps it byte for byte, and gets no target.
    const ownedBytes = "# mine\nnode_modules/\n";
    writeFileSync(join(owned, ".gitignore"), ownedBytes);
    const ownedPlan = planProjectOnboardingV3({ runner: "codex", rootDir: owned, deps: fakeDeps });
    assert.equal(ownedPlan.targets.some((target) => target.path === ".gitignore"), false,
      "a project-owned .gitignore is never a target");
    const ownedApplied = applyProjectOnboardingV3(ownedPlan, { rootDir: owned, activate: true, deps: fakeDeps });
    assert.equal(ownedApplied.status, "applied");
    assert.equal(readFileSync(join(owned, ".gitignore"), "utf8"), ownedBytes,
      "the project's own ignore file is untouched");

    // The boundary is never "rewrite the file", but it must not be silence
    // either (2026-08-28 backlog:
    // the-push-gate-is-unsatisfiable-in-any-installed-plugin-deployment.md):
    // an owned .gitignore missing these exact anchored entries gets a real
    // ask-step, additive alongside "applied" -- never a passive diagnostic
    // (that pattern was already tried once, for author identity, and found
    // insufficient) and never a mutation of the file it is asking about.
    assert.equal(ownedApplied.diagnostics.length, 0, "the ask-step replaces any passive diagnostic entirely");
    assert.equal(ownedApplied.projectIgnoreGapAction.kind, "collect-input");
    assert.equal(ownedApplied.projectIgnoreGapAction.mutation, false);
    assert.match(ownedApplied.projectIgnoreGapAction.guidance, /\/scratch\//u);
    assert.match(ownedApplied.projectIgnoreGapAction.guidance, /\/evidence\//u);
    assert.match(ownedApplied.projectIgnoreGapAction.guidance, /\/project\/pipeline-state\.json/u);
    assert.match(ownedApplied.projectIgnoreGapAction.guidance, /\/\.claude\/worktrees\//u);
    assert.match(ownedApplied.projectIgnoreGapAction.guidance, /\/\.claude\/settings\.local\.json/u);
    assert.equal(readFileSync(join(owned, ".gitignore"), "utf8"), ownedBytes,
      "the ask-step itself must never mutate the file it is asking about");

    // C68 D6 (VEP-DRIFT): the missing /evidence/ line is also a typed finding with the exact line to add (the close names it from the same
    // function); a present line (any surrounding whitespace, CRLF) is none, and a from-scratch seed never yields it.
    const { projectEvidenceIgnoreFinding } = c68D6Onboarding;
    assert.equal(typeof projectEvidenceIgnoreFinding, "function");
    const evidenceFinding = projectEvidenceIgnoreFinding(ownedBytes);
    assert.equal(evidenceFinding.code, "PROJECT-IGNORE-EVIDENCE-MISSING");
    assert.equal(evidenceFinding.line, "/evidence/");
    assert.ok(c68D6Onboarding.PROJECT_IGNORE_SEED.split("\n").includes(evidenceFinding.line), "the line is the seed's own line, not a second copy");
    assert.match(evidenceFinding.notice, /\.gitignore/u);
    assert.match(evidenceFinding.notice, /\/evidence\//u);
    assert.equal(projectEvidenceIgnoreFinding("node_modules/\n  /evidence/  \n"), null);
    assert.equal(projectEvidenceIgnoreFinding("node_modules/\r\n/evidence/\r\n"), null);
    assert.equal(projectEvidenceIgnoreFinding(c68D6Onboarding.PROJECT_IGNORE_SEED), null);
    assert.notEqual(projectEvidenceIgnoreFinding("evidence/\n"), null, "the anchored line is the required one");

    // A project whose owned .gitignore already carries every required entry
    // (just interleaved with its own rules, never in the exact seed layout)
    // gets no ask at all -- the check is content-based, not byte-identity.
    const complete = root();
    try {
      const completeBytes = "# mine\nnode_modules/\n/scratch/\n/evidence/\n/project/pipeline-state.json\n/.claude/worktrees/\n/.claude/settings.local.json\n/.claude/.usage-*.json\n/.claude/.stop-suggest-*.json\n/.claude/.pipeline-install-consent-*.json\n/.claude/.main-session-model-identity-*.json\n/.claude/.proof-wait-stop-*.json\n";
      writeFileSync(join(complete, ".gitignore"), completeBytes);
      const completeApplied = applyProjectOnboardingV3(
        planProjectOnboardingV3({ runner: "codex", rootDir: complete, deps: fakeDeps }),
        { rootDir: complete, activate: true, deps: fakeDeps },
      );
      assert.equal(completeApplied.status, "applied");
      assert.equal(Object.prototype.hasOwnProperty.call(completeApplied, "projectIgnoreGapAction"), false,
        "an owned .gitignore that already covers every required pattern is never asked about");
      assert.equal(readFileSync(join(complete, ".gitignore"), "utf8"), completeBytes,
        "an already-complete owned .gitignore is untouched too");
    } finally { dispose(complete); }
  } finally { dispose(fresh); dispose(owned); }
});

// NVA-R9-PREPUSHHOOK (backlog:
// 2026-08-28-the-pre-push-hook-is-offered-not-installed-so-the-git-backstop-can-be-absent.md).
// The git-porcelain pre-push backstop gets the SAME treatment `.gitignore` seeding
// gets immediately above: installed unconditionally during the first real onboarding
// apply, never behind a separate confirmation step. Proven against a real repository
// (real `.git`, real `execFileSync("git", ...)` inside pre-push-hook-install.mjs's own
// `resolveGitPaths` -- that call is never routed through the injected `fakeDeps`), so a
// pass here means git itself, not just this suite's fixture, agrees the hook exists.
test("onboarding installs the pre-push git hook by default -- no confirmation, no separate offer step", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    // Never asked: `applyProjectOnboardingV3` above took no confirmation input at all,
    // yet the installer's OWN planner now reports a hook it wrote and can upgrade --
    // "ready-to-upgrade" is only reachable when a hook is present AND its content
    // hashes match this installer's own marker (pre-push-hook-install.mjs's
    // `planInstall`), so this is never satisfied by an unrelated file merely existing
    // at that path.
    const postInstallPlan = planPrePushHookInstall({ rootDir: path });
    assert.equal(postInstallPlan.status, "ready-to-upgrade", JSON.stringify(postInstallPlan));
    assert.equal(existsSync(join(path, ".git", "hooks", "pre-push")), true);
  } finally { dispose(path); }
});

test("onboarding installs the pre-commit and commit-msg backstops by default", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    assert.equal(applied.preCommitHookInstall.status, "installed");
    assert.equal(applied.commitMsgHookInstall.status, "installed");
    assert.equal(planPreCommitHookInstall({ rootDir: path }).status, "ready-to-upgrade");
    assert.equal(planCommitMsgHookInstall({ rootDir: path }).status, "ready-to-upgrade");
    assert.equal(existsSync(join(path, ".git", "hooks", "pre-commit")), true);
    assert.equal(existsSync(join(path, ".git", "hooks", "commit-msg")), true);
  } finally { dispose(path); }
});

test("onboarding upgrades an existing managed pre-commit hook from installer v1 to v2", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const seeded = applyPreCommitHookInstall({ rootDir: path });
    assert.equal(seeded.status, "installed");

    const markerPath = join(path, ".git", "agent-pipeline", "pre-commit-hook", "install-marker.json");
    const marker = JSON.parse(readFileSync(markerPath, "utf8"));
    const v1Impl = readFileSync(marker.implPath, "utf8").replace("installer v2", "installer v1");
    writeFileSync(marker.implPath, v1Impl);
    writeFileSync(markerPath, `${JSON.stringify({ ...marker, installerVersion: "1", implSha256: sha256(v1Impl) }, null, 2)}\n`);
    assert.equal(planPreCommitHookInstall({ rootDir: path }).status, "ready-to-upgrade");

    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    assert.equal(applied.preCommitHookInstall.status, "installed");

    const upgradedMarker = JSON.parse(readFileSync(markerPath, "utf8"));
    assert.equal(upgradedMarker.installerVersion, "2");
    const upgradedImpl = readFileSync(upgradedMarker.implPath, "utf8");
    assert.match(upgradedImpl, /guard-maintenance-window\.mjs/u);
    assert.match(upgradedImpl, /isNeverLiftableKernelPath/u);
  } finally { dispose(path); }
});

test("onboarding leaves foreign pre-commit and commit-msg hooks byte-identical", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const hooksDir = join(path, ".git", "hooks");
    mkdirSync(hooksDir, { recursive: true });
    const bytes = "#!/bin/sh\necho 'project-owned hook'\nexit 0\n";
    for (const name of ["pre-commit", "commit-msg"]) {
      writeFileSync(join(hooksDir, name), bytes, { mode: 0o755 });
      chmodSync(join(hooksDir, name), 0o755);
    }
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    assert.equal(applied.preCommitHookInstall.status, "refused-foreign-hook");
    assert.equal(applied.commitMsgHookInstall.status, "refused-foreign-hook");
    for (const name of ["pre-commit", "commit-msg"]) {
      assert.equal(readFileSync(join(hooksDir, name), "utf8"), bytes);
    }
  } finally { dispose(path); }
});

test("the commit-msg hook onboarding installs rejects a structurally broken provenance block", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    const hookPath = join(path, ".git", "hooks", "commit-msg");
    const messagePath = join(path, ".git", "COMMIT_EDITMSG");
    writeFileSync(messagePath, "feat: x\n\nDispatch: stage-0 (elephant)\n\nAI-Assisted: true\n");
    const result = spawnSync(hookPath, [messagePath], { cwd: path, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /GIT-03-DISPATCH-MISSING/u);
    // C68 D12 (R1, AC-239, PO tile 2026-11-27; a body of this callback, the closed partition fixes the callback count): the documented
    // scaffold commit (kickoff-design.md) is admitted by the hook this apply installed. No `--no-verify`: the earlier fixtures committed
    // with it and so hid that the scaffold commit was refused (GIT-03-STAGE0-EXCEEDS-BOUND).
    const commit = (message, paths) => {
      const git = (args) => spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd: path, encoding: "utf8", shell: false, env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, LC_ALL: "C" } });
      const staged = git(["add", "--force", "--", ...paths]);
      assert.equal(staged.status, 0, staged.stderr);
      return git(["commit", "-q", "-m", message, "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]);
    };
    // Two-way pin against the real apply: no written target escapes the commit-time exemption (a small new target would pass the commit
    // bound unnoticed), and every name of the one source is really written (a stale entry would exempt a path the onboarding never writes).
    for (const written of applied.changes) assert.equal(isStage0CommitExemptPath(written), true, `${written} is written by the onboarding but counted by the stage-0 commit check`);
    for (const named of onboardingScaffoldPaths()) assert.ok(applied.changes.includes(named), `${named} is in the scaffold set but not written by a fresh apply: ${JSON.stringify(applied.changes)}`);
    const scaffold = commit("chore: onboarding scaffold", applied.changes);
    assert.equal(scaffold.status, 0, scaffold.stderr);
    writeFileSync(join(path, "big.js"), `${Array.from({ length: 61 }, (_, i) => `export const v${i} = ${i};`).join("\n")}\n`);
    const tooBig = commit("feat: one product file over the bound", ["big.js"]);
    assert.notEqual(tooBig.status, 0);
    assert.match(tooBig.stderr, /GIT-03-STAGE0-EXCEEDS-BOUND/u);
    assert.match(tooBig.stderr, /61 line\(s\)/u);
  } finally { dispose(path); }
});

test("a project that already owns a pre-push hook is never overwritten by onboarding", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const hooksDir = join(path, ".git", "hooks");
    mkdirSync(hooksDir, { recursive: true });
    const foreignHookPath = join(hooksDir, "pre-push");
    const foreignBytes = "#!/bin/sh\necho 'a human already owns this hook'\nexit 0\n";
    writeFileSync(foreignHookPath, foreignBytes, { mode: 0o755 });
    chmodSync(foreignHookPath, 0o755);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    // Onboarding itself must never fail just because a foreign hook already exists --
    // this is a best-effort backstop install, not a precondition for onboarding.
    assert.equal(applied.status, "applied");
    assert.equal(readFileSync(foreignHookPath, "utf8"), foreignBytes,
      "a project-owned pre-push hook must be byte-for-byte untouched by onboarding");
    const postPlan = planPrePushHookInstall({ rootDir: path });
    assert.equal(postPlan.status, "foreign-hook-present", JSON.stringify(postPlan));
  } finally { dispose(path); }
});

// DoD: "the hook, once installed, actually refuses a push that the gate would refuse,
// and admits one it would admit. A hook that installs but never fires is the same
// defect wearing a different hat." This spawns the EXACT hook file onboarding itself
// wrote -- never re-installed by the test -- with a real git pre-push stdin payload,
// exactly as git would invoke it, matching the technique
// pre-push-hook-install.test.mjs's own `runInstalledHook` already uses to prove this
// same generated hook fires correctly in isolation.
test("the hook onboarding installs actually fires: blocks a push the gate would refuse, allows one it would admit", () => {
  const path = root();
  const hostStateRoot = mkdtempSync(join(temporaryBase(), "project onboarding v3 host state-"));
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    // This fixture deliberately replaces the portable manifest to isolate the
    // hook gate. Establish explicit enrollment before that projection changes.
    // The host state root lives outside the fixture repository so the
    // controller's host-state proof file is never staged by the fixture commit.
    const enrollment = createGovernanceScopeController({ hostStateRoot });
    const enrollmentPlan = enrollment.planDecision({ rootDir: path, decision: "enroll", by: "disposable-hook-fixture" });
    assert.equal(enrollment.applyDecision(enrollmentPlan, { activate: true, planSha256: enrollmentPlan.planSha256 }).state, "active");
    assert.equal(existsSync(join(path, "project", "pipeline-state.json")), false);
    assert.equal(existsSync(join(path, ".claude", "pipeline-state.json")), false);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    const installed = planPrePushHookInstall({ rootDir: path });
    assert.equal(installed.status, "ready-to-upgrade");
    const hookPath = installed.hookPath;
    assert.equal(existsSync(hookPath), true);

    // gates.push: blocking, no verify evidence at all -- the gate would refuse this.
    mkdirSync(join(path, "project"), { recursive: true });
    writeFileSync(join(path, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: standing-approved\n");
    hostGit(path, ["add", "-A"]);
    hostGit(path, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-verify", "-m", "manifest", "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]);
    const commit = hostGit(path, ["rev-parse", "HEAD"]);
    const stdin = `refs/heads/main ${commit} refs/heads/main ${"0".repeat(40)}\n`;
    const blocked = spawnSync(hookPath, ["origin", "https://example.invalid/repo.git"], { cwd: path, input: stdin, encoding: "utf8", timeout: 15000 });
    assert.notEqual(blocked.status, 0, `expected the installed hook to block; stderr=${blocked.stderr}`);
    assert.match(blocked.stderr, /BLOCKED/u);

    // Now satisfy the gate -- fresh verify evidence bound to this exact commit.
    mkdirSync(join(path, "evidence"), { recursive: true });
    writeFileSync(join(path, "evidence", "verify-latest.json"), JSON.stringify({ exitCode: 0, commit }));
    const allowed = spawnSync(hookPath, ["origin", "https://example.invalid/repo.git"], { cwd: path, input: stdin, encoding: "utf8", timeout: 15000 });
    assert.equal(allowed.status, 0, `expected the installed hook to allow; stderr=${allowed.stderr}`);
  } finally { dispose(path); dispose(hostStateRoot); }
});

// IGNORESEED-2 (2026-08-28 backlog:
// the-push-gate-is-unsatisfiable-in-any-installed-plugin-deployment.md,
// consumer HA). The ask-step above only NAMES the gap; this drives the
// actual state a push signature needs. HA's dead end happened in two acts:
// first `evidence/verify-latest.json` dirtied the tree, which was still
// escapable by a commit (the entry was missing, so it got added and
// committed BEFORE signing); then the security scan wrote three more
// artifacts AFTER the signature already existed, where no commit was
// permitted and there was no way back. This test fulfills the ask exactly as
// its own guidance says to (ordinary tools, onto the project's own file,
// never onboarding itself) and then drives the second act directly: the
// shipped producers' output shape, written as if a signature already
// existed, must never need a commit to become clean.
test("once an owned .gitignore's ask is fulfilled with ordinary tools, the evidence-circle can never reopen", () => {
  const path = root();
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    writeFileSync(join(path, ".gitignore"), "# mine\nnode_modules/\n");
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    assert.equal(applied.projectIgnoreGapAction.kind, "collect-input");

    // Fulfilling the ask: append, with ordinary tools, exactly the anchored
    // lines the ask's own guidance names (already pinned by the assertions
    // above) -- never a rewrite, an append onto the project's own bytes.
    const gitignorePath = join(path, ".gitignore");
    const beforeAppend = readFileSync(gitignorePath, "utf8");
    writeFileSync(gitignorePath, `${beforeAppend}\n/scratch/\n/evidence/\n/project/pipeline-state.json\n/.claude/worktrees/\n/.claude/settings.local.json\n/.claude/.usage-*.json\n/.claude/.stop-suggest-*.json\n/.claude/.pipeline-install-consent-*.json\n/.claude/.main-session-model-identity-*.json\n/.claude/.proof-wait-stop-*.json\n`);

    // A first commit -- the onboarding scaffold plus the now-repaired
    // .gitignore -- stands in for the candidate a push signature would bind.
    hostGit(path, ["add", "-A"]);
    hostGit(path, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-verify", "-m", "onboarding scaffold", "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]);

    // Act two: the shipped evidence/security producers' output shape,
    // written as if that commit were already signed.
    mkdirSync(join(path, "scratch"), { recursive: true });
    writeFileSync(join(path, "scratch", "note.md"), "agent scratch\n");
    mkdirSync(join(path, "evidence"), { recursive: true });
    writeFileSync(join(path, "evidence", "verify-latest.json"), "{}\n");
    writeFileSync(join(path, "evidence", "security-latest.json"), "{}\n");
    writeFileSync(join(path, "project", "pipeline-state.json"), "{}\n");

    const checkIgnore = (candidate) => spawnSync("git", ["check-ignore", "-q", candidate],
      { cwd: path, encoding: "utf8" }).status;
    for (const candidate of ["scratch/note.md", "evidence/verify-latest.json", "evidence/security-latest.json", "project/pipeline-state.json"]) {
      assert.equal(checkIgnore(candidate), 0, `git must ignore ${candidate} once the ask is fulfilled`);
    }
    hostGit(path, ["add", "-A"]);
    const status = spawnSync("git", ["status", "--porcelain"], { cwd: path, encoding: "utf8" }).stdout;
    assert.equal(status, "", "the tree must never need a commit to become clean once the ask is fulfilled -- "
      + "this is the exact state that was a dead end after HA's signature already existed");
  } finally { dispose(path); }
});

// AUTHORID-1. Both 2026-08-09 greenfield runs lost a PO turn to `Author identity
// unknown` at their first commit. Onboarding initializes the repository and never
// looked at whether anything could commit into it, so the stop landed several
// steps later, mid-implementation, where only the human could answer. A
// warn-only diagnostic (2026-08-09) fixed the discovery timing but sat as one
// passive entry in the generic `diagnostics` array -- easy to miss, never a real
// ask. 2026-08-10 PO instruction: ask and set at setup time instead (backlog:
// 2026-08-10-git-identity-warn-only-diagnostic-does-not-meet-po-expectation.md).
//
// The seed still never configures an identity itself: an author identity is a
// claim about who a human is, and a seed inventing one would put a fabricated
// name in permanent history -- worse than the stop it prevents. Only the
// delivery mechanism changed, from a passive diagnostic to a real ask-step.
//
// AUTHORID-2 (2026-08-17 follow-on refinement, backlog:
// 2026-08-17-git-identity-must-be-set-immediately-before-first-commit-not-at-
// setup-time.md). A live Codex happy-path restart test showed the "ask early"
// half of AUTHORID-1 working as intended, but the agent then ran `git config`
// immediately, before onboarding readiness -- that is the part this refines.
// The ask still fires at the same point and still asks for both fields at
// once; only the guidance text changed, to explicitly defer the `git config`
// write until immediately before the repository's first commit.
test("onboarding asks for a commit author it cannot name, and never invents one", () => {
  const missing = root();
  const configured = root();
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: missing, deps: fakeDeps });
    const applied = applyProjectOnboardingV3(plan, { rootDir: missing, activate: true, deps: fakeDeps });
    // (a) missing identity now triggers a real ask-step, not only a diagnostic.
    assert.equal(applied.status, "applied", "the ask never fails the seed's own transaction");
    assert.equal(applied.diagnostics.length, 0, "the ask-step replaces the passive diagnostic entirely");
    assert.equal(applied.nextAction.kind, "collect-input");
    assert.equal(applied.nextAction.mutation, false);
    assert.equal(applied.nextAction.inputs.length, 2);
    const fieldNames = applied.nextAction.inputs.map((input) => input.name).sort();
    assert.deepEqual(fieldNames, ["gitAuthorEmail", "gitAuthorName"]);
    for (const input of applied.nextAction.inputs) {
      assert.equal(input.singleLine, true);
      assert.equal(input.rejectNul, true);
      assert.equal(input.minBytes, 1);
    }
    assert.match(applied.nextAction.guidance, /user\.(name|email)/u, "the guidance must name what is unset");
    assert.match(applied.nextAction.guidance, /git config user\.name/u);
    assert.match(applied.nextAction.guidance, /git config user\.email/u);
    assert.equal(/config\s+--global/u.test(applied.nextAction.guidance), false,
      "the guidance must never name a --global config command");
    assert.match(applied.nextAction.guidance, /never --global/u,
      "the guidance must explicitly rule global scope out");
    assert.match(applied.nextAction.guidance, /immediately before .*first commit/u,
      "the guidance must defer the git config write to immediately before the first commit, never sooner");
    // Asked, never written: the seed must not have configured an identity itself.
    assert.equal(existsSync(join(missing, ".git", "config")) === false
      || !readFileSync(join(missing, ".git", "config"), "utf8").includes("[user]"), true,
      "the seed must not invent an author identity in the repository it created");

    // (c) A repository that already knows its author is unaffected -- no new
    // prompt, no diagnostic, exactly current behavior. `fakeGit` answers nothing
    // for `config --get`, so the identity probe needs a stub that does --
    // otherwise this half would pass for the wrong reason.
    const knowsItsAuthor = {
      ...fakeDeps,
      spawnSync(command, args, options) {
        if (command === "git" && args[0] === "config" && args[1] === "--get") {
          return { status: 0, stdout: "configured\n", stderr: "" };
        }
        return fakeDeps.spawnSync(command, args, options);
      },
    };
    const quiet = applyProjectOnboardingV3(
      planProjectOnboardingV3({ runner: "codex", rootDir: configured, deps: knowsItsAuthor }),
      { rootDir: configured, activate: true, deps: knowsItsAuthor },
    );
    assert.equal(quiet.status, "applied");
    assert.equal(quiet.diagnostics.length, 0, "a configured repository is not warned");
    assert.equal(Object.prototype.hasOwnProperty.call(quiet, "nextAction"), false,
      "a configured repository is not asked");
  } finally { dispose(missing); dispose(configured); }
});

// (b) Once the PO answers the ask-step above, the values it names as the
// fulfillment mechanism (`git config user.name`/`git config user.email`, no
// `--activate`-shaped apply and no library write path exists for this --
// setting two git-config values is the whole mutation) land in the freshly
// created repository's LOCAL config only. `GIT_CONFIG_GLOBAL` is pointed at a
// throwaway path for the whole test so a regression that ever added `--global`
// is caught here rather than ever touching this machine's real global config.
// Uses a real Git repository (host `git init`, not the suite's `fakeGit` stub,
// whose `.git` is an empty placeholder directory) because the assertions below
// exercise real `git config` read/write semantics.
test("the PO's answered author identity is written to local git config only, never global", () => {
  const path = root();
  const globalConfig = join(path, ".would-be-global-config");
  try {
    hostGit(path, ["init", "--initial-branch=main"]);
    const env = {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: globalConfig,
      LC_ALL: "C",
    };
    const name = "Test PO";
    const email = "test-po@example.invalid";
    // Exactly the two commands named in applied.nextAction.guidance -- no
    // `--global` anywhere.
    const setName = spawnSync("git", ["config", "user.name", name], { cwd: path, encoding: "utf8", env });
    assert.equal(setName.status, 0, setName.stderr);
    const setEmail = spawnSync("git", ["config", "user.email", email], { cwd: path, encoding: "utf8", env });
    assert.equal(setEmail.status, 0, setEmail.stderr);
    const readLocalName = spawnSync("git", ["config", "--local", "--get", "user.name"], { cwd: path, encoding: "utf8", env });
    assert.equal(readLocalName.status, 0);
    assert.equal(readLocalName.stdout.trim(), name);
    const readLocalEmail = spawnSync("git", ["config", "--local", "--get", "user.email"], { cwd: path, encoding: "utf8", env });
    assert.equal(readLocalEmail.status, 0);
    assert.equal(readLocalEmail.stdout.trim(), email);
    assert.equal(existsSync(globalConfig), false, "the answer must never be written to a global config file");
    const localConfig = readFileSync(join(path, ".git", "config"), "utf8");
    assert.match(localConfig, /\[user\]/u);
  } finally { dispose(path); }
});

// A runner without a native runtime readback is onboarded exactly as ADR-0057
// decision 2a describes: portable seed, runtime targets, no barrier, and the
// lifecycle standing at `kickoff-required`. This is the state from which the
// kickoff entry points below are exercised.
function initializeClaudeOnboardedRoot(path, deps = fakeDeps) {
  const portable = planProjectOnboardingV3({ rootDir: path, deps, runner: "claude" });
  assert.equal(applyProjectOnboardingV3(portable, { rootDir: path, activate: true, deps }).status, "applied");
  const runtime = planProjectOnboardingLifecycleV4({ rootDir: path, deps, operation: "runtime", runner: "claude" });
  const digest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
  const initialized = applyProjectOnboardingLifecycleV4({
    rootDir: path, deps, operation: "runtime", planSha256: digest, activate: true, runner: "claude",
  });
  assert.equal(initialized.runner, "claude");
  assert.equal(initialized.status, "intake-required");
  // Runner paths are machine-local state. The production onboarding-init
  // driver applies the same digest-bound merge after this lifecycle step;
  // seed it here so historical ready-state fixtures model that completed
  // host initialization without putting cache paths in settings.json.
  writeFileSync(join(path, ".claude", "settings.local.json"), `${JSON.stringify({
    permissions: { allow: expectedPipelineScriptsRunnerAllowlistEntries() },
  }, null, 2)}\n`);
  return initialized;
}

test("a claude-onboarded root reaches a real kickoff plan instead of runtime-attestation-required", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);
    const goal = "Ship the Claude-onboarded project";
    const planned = planProjectOnboardingKickoffV4({ rootDir: path, goal, runner: "claude", deps: fakeDeps });
    assert.equal(planned.schema, "pipeline.codex-onboarding-kickoff-plan.v1");
    assert.notEqual(planned.status, "runtime-attestation-required");
    assert.match(planned.planSha256, /^[a-f0-9]{64}$/u);
    // Codex still owes its own runtime attestation on this Claude root.
    // Retain the supplied original goal through explicit fixture consent
    // before probing that later gate; consent does not substitute identity.
    captureFirstRestartFixtureInput(path, fakeDeps, goal);
    const substituted = planProjectOnboardingKickoffV4({ runner: "codex", rootDir: path, goal, deps: fakeDeps });
    assert.equal(substituted.schema, "pipeline.project-onboarding.v4");
    assert.equal(substituted.runner, "codex");
    assert.equal(substituted.status, "runtime-attestation-required");
  } finally { dispose(path); }
});

test("a claude-onboarded root completes kickoff apply and becomes a ready lifecycle", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);
    const goal = "Ship the Claude-onboarded project";
    const planned = planProjectOnboardingKickoffV4({ rootDir: path, goal, runner: "claude", deps: fakeDeps });
    const applied = applyProjectOnboardingKickoffV4({
      rootDir: path, goal, runner: "claude", planSha256: planned.planSha256, activate: true, deps: fakeDeps,
    });
    assert.equal(applied.schema, "pipeline.project-onboarding.v4");
    assert.equal(applied.runner, "claude");
    assert.equal(applied.status, "ready");
    assert.equal(applied.continuity.status, "valid");
    assert.equal(applied.runtime.status, "readback-not-applicable");
    assert.equal(applied.runtime.barrierSha256, null);
    assert.equal(existsSync(join(path, "project", "pipeline-state.json")), true);
  } finally { dispose(path); }
});

test("codex kickoff plan and apply are unchanged whether the runner is omitted or explicit", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path); clearRuntimeBarrier(path, barrier);
    const goal = "Codex kickoff regression pin";
    const omitted = planProjectOnboardingKickoffV4({ runner: "codex", rootDir: path, goal, deps: fakeDeps });
    const explicit = planProjectOnboardingKickoffV4({ rootDir: path, goal, runner: "codex", deps: fakeDeps });
    assert.equal(omitted.schema, "pipeline.codex-onboarding-kickoff-plan.v1");
    assert.deepEqual(explicit, omitted);
    const applied = applyProjectOnboardingKickoffV4({
      rootDir: path, goal, runner: "codex", planSha256: omitted.planSha256, activate: true, deps: fakeDeps,
    });
    assert.equal(applied.status, "ready");
    assert.equal(applied.runner, "codex");
    assert.equal(applied.continuity.status, "valid");
  } finally { dispose(path); }
});

// CONTRACT CHANGE, not a loosened pin, mirroring the primary inversion above
// (backlog: absent-runner-flag-silently-defaults-to-codex, decision:
// candidate 1, fail closed). This test's predecessor of the same name pinned
// the opposite: that omitting `--runner` on the kickoff CLI silently resolved
// to Codex. `--runner` is now a caller-supplied requirement for kickoff plan;
// an explicit value still behaves exactly as before (asserted below), while
// an omitted one is now a caller error rather than an assumed identity.
// CONTRACT CORRECTION, not a loosened pin. The predecessor of this test
// asserted the kickoff CLI raised a caller error when --runner was omitted.
// That premise is the defect this dispatch closes: a CLI entry point is
// where "which runner is executing this process" and "which runner is this
// project for" legitimately coincide (see resolveActiveRunner in
// scripts/project-onboarding-v3.mjs), so an omitted --runner now resolves
// from the environment and threads through explicitly -- it never raises,
// and it never passes `undefined` onward to a library helper. Split into two
// tests (RUNDEFAULT-2 field 3, "two levels kept apart"): this one pins the
// non-Claude-Code resolution and keeps the explicit-runner mechanics the
// original test pinned; the sibling below pins the Claude Code resolution.
test("omitting --runner on the kickoff CLI resolves the historical Codex identity outside a Claude Code session, not a caller error", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path); clearRuntimeBarrier(path, barrier);
    const goal = "Codex kickoff CLI regression pin";
    // AGY-CHATADAPTER-2: every kickoff call in this test uses --language en, so
    // a fixed attended-confirmation seam simulates a human confirming that same
    // value each time.
    const invoke = (args, env = {}) => {
      let stdout = ""; let stderr = "";
      const code = onboardingCli(args, {
        deps: { ...fakeDeps, isattyFn: () => true, readLineFn: () => "en" },
        env,
        write: (chunk) => { stdout += chunk; },
        writeError: (chunk) => { stderr += chunk; },
      });
      return { code, stderr, result: stdout ? JSON.parse(stdout) : null };
    };
    const omitted = invoke(["kickoff", "plan", "--root", path, "--goal", goal, "--language", "en"]);
    assert.equal(omitted.code, 0, omitted.stderr);
    assert.equal(omitted.result.schema, "pipeline.codex-onboarding-kickoff-plan.v1");
    assert.deepEqual(omitted.result.applyAction.argv, [
      ONBOARDING_SCRIPT, "kickoff", "apply", "--root", path, "--goal", goal, "--language", "en",
      "--runner", "codex", "--plan-sha256", omitted.result.planSha256, "--activate",
    ]);
    const explicit = invoke(["kickoff", "plan", "--root", path, "--goal", goal, "--language", "en", "--runner", "codex"]);
    assert.deepEqual(explicit.result, omitted.result);
    const applied = invoke(explicit.result.applyAction.argv.slice(1));
    assert.equal(applied.code, 0, applied.stderr);
    assert.equal(applied.result.status, "ready");
    assert.equal(applied.result.runner, "codex");
  } finally { dispose(path); }
});

test("omitting --runner on the kickoff CLI resolves the active Claude identity inside a Claude Code session", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);
    const goal = "Claude kickoff CLI environment resolution";
    // AGY-CHATADAPTER-2: fixed attended-confirmation seam, see the sibling test above.
    const invoke = (args, env) => {
      let stdout = ""; let stderr = "";
      const code = onboardingCli(args, {
        deps: { ...fakeDeps, isattyFn: () => true, readLineFn: () => "en" },
        env,
        write: (chunk) => { stdout += chunk; },
        writeError: (chunk) => { stderr += chunk; },
      });
      return { code, stderr, result: stdout ? JSON.parse(stdout) : null };
    };
    const planned = invoke(["kickoff", "plan", "--root", path, "--goal", goal, "--language", "en"], { CLAUDECODE: "1" });
    assert.equal(planned.code, 0, planned.stderr);
    assert.equal(planned.result.schema, "pipeline.codex-onboarding-kickoff-plan.v1");
    assert.deepEqual(planned.result.applyAction.argv, [
      ONBOARDING_SCRIPT, "kickoff", "apply", "--root", path, "--goal", goal, "--language", "en",
      "--runner", "claude", "--plan-sha256", planned.result.planSha256, "--activate",
    ]);
  } finally { dispose(path); }
});

test("the kickoff CLI applies its closed runner value set: claude is honoured, unknown fails closed", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);
    const goal = "Closed runner value set";
    // AGY-CHATADAPTER-2: fixed attended-confirmation seam for the two kickoff
    // calls below that use --language en; the `refusing`-deps override further
    // down replaces `deps` wholesale and never reaches the gate (an unknown
    // --runner is refused at parse() before the gate runs).
    const invoke = (args, overrides = {}) => {
      let stdout = ""; let stderr = "";
      const code = onboardingCli(args, {
        deps: { ...fakeDeps, isattyFn: () => true, readLineFn: () => "en" },
        write: (chunk) => { stdout += chunk; },
        writeError: (chunk) => { stderr += chunk; },
        ...overrides,
      });
      return { code, stdout, stderr, result: stdout.startsWith("{") ? JSON.parse(stdout) : null };
    };
    const planned = invoke(["kickoff", "plan", "--root", path, "--goal", goal, "--language", "en", "--runner", "claude"]);
    assert.equal(planned.code, 0, planned.stderr);
    assert.equal(planned.result.schema, "pipeline.codex-onboarding-kickoff-plan.v1");
    const applied = invoke([
      "kickoff", "apply", "--root", path, "--goal", goal, "--language", "en",
      "--runner", "claude", "--plan-sha256", planned.result.planSha256, "--activate",
    ]);
    assert.equal(applied.code, 0, applied.stderr);
    assert.equal(applied.result.status, "ready");
    assert.equal(applied.result.runner, "claude");

    // An unknown runner is refused by the same closed value set the other
    // subcommands use, and refused before anything is observed: every dependency
    // this deps object exposes throws the moment it is merged.
    const refusing = {
      get spawnSync() { throw new Error("no inspection may happen for an unknown runner"); },
      get observeCodexOnboardingCapabilities() { throw new Error("no inspection may happen for an unknown runner"); },
      get observeOnboardingAppServer() { throw new Error("no inspection may happen for an unknown runner"); },
    };
    const before = names(path);
    for (const command of ["plan", "apply"]) {
      const refused = invoke(
        ["kickoff", command, "--root", path, "--goal", goal, "--runner", "gemini"],
        { deps: refusing },
      );
      assert.equal(refused.code, 2);
      assert.match(refused.stdout, /--runner must be claude or codex/u);
      assert.equal(refused.stderr, "");
      assert.equal(refused.result, null);
    }
    assert.deepEqual(names(path), before);
  } finally { dispose(path); }
});

// Mechanism A (backlog: kickoff-apply-action-drops-the-runner-the-plan-was-
// made-for). Before this fix neither promotion entry point took a `runner`
// at all and both inspected as the hardcoded default `codex`, so promotion
// was unreachable for every non-Codex runner: a Claude project was told it
// owed a Codex attestation and the promotion aborted before reading anything.
function claudePromotedRoot(path, deps = fakeDeps) {
  initializeClaudeOnboardedRoot(path, deps);
  const goal = "Promote under the claude identity";
  const planned = planProjectOnboardingKickoffV4({ rootDir: path, goal, runner: "claude", deps });
  applyProjectOnboardingKickoffV4({
    rootDir: path, goal, runner: "claude", planSha256: planned.planSha256, activate: true, deps,
  });
  mkdirSync(join(path, "specs", "claude-promoted"), { recursive: true });
  const prdPath = "specs/claude-promoted/prd_claude_promoted.md";
  const specPath = "specs/claude-promoted/spec.md";
  const designInputPath = "specs/claude-promoted/design-input.md";
  writeFileSync(join(path, specPath), "# Claude-promoted specification\n");
  const specSha256 = sha256(readFileSync(join(path, specPath)));
  writeFileSync(join(path, prdPath), [
    "<!-- po-language: en -->",
    `<!-- technical-spec-sha256: ${specSha256} -->`,
    PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
    "",
    "# Claude-promoted product requirements",
    "",
  ].join("\n"));
  writeFileSync(join(path, designInputPath), "# Claude-promoted design input\n");
  return {
    rootDir: path, profile: "feature", featureId: "claude-promoted-work", planPath: prdPath,
    prdPath, specPath, designInputPath, deps,
  };
}

test("a claude-onboarded root completes kickoff promotion and observes the project as claude, not codex", () => {
  const path = root();
  try {
    const args = claudePromotedRoot(path);
    const plan = planProjectOnboardingKickoffPromotionV4({ ...args, runner: "claude" });
    assert.equal(plan.schema, "pipeline.codex-onboarding-kickoff-promotion-plan.v1");
    assert.equal(plan.runner, "claude");
    const runnerIndex = plan.applyAction.argv.indexOf("--runner");
    assert.notEqual(runnerIndex, -1);
    assert.equal(plan.applyAction.argv[runnerIndex + 1], "claude");
    const applied = applyProjectOnboardingKickoffPromotionV4({ ...args, runner: "claude", planSha256: plan.planSha256, activate: true });
    assert.equal(applied.status, "ready");
    assert.equal(applied.runner, "claude");
    assert.equal(applied.continuity.status, "valid");

    // The other half of the same contract, inverted by the later fail-closed
    // decision (backlog: absent-runner-flag-silently-defaults-to-codex):
    // omission is no longer promoted to Codex -- it is a caller error. Before
    // that decision, an omitted runner here silently observed as Codex, which
    // on this claude-onboarded root was the historical Codex-only dead end
    // that made mechanism A a blocker; now the omission itself is refused
    // before any such silent identity is assumed.
    assert.throws(() => planProjectOnboardingKickoffPromotionV4({ ...args, runner: undefined }), (error) => {
      assert.equal(error.code, "ONBOARDING-RUNNER-REQUIRED");
      return true;
    });
  } finally { dispose(path); }
});

// CONTRACT CORRECTION, not a loosened pin. The predecessor of this test
// asserted a direct library-level call with the runner omitted behaved
// identically to one with `runner: "codex"` explicit. That premise is the
// defect this dispatch closes: a library helper called directly with no
// runner now raises (ONBOARDING-RUNNER-REQUIRED), never silently assumes
// "codex". What is asserted here now is the positive new contract, and the
// explicit-runner mechanics the title originally pinned survive unchanged
// below it.
test("omitting the runner on a direct kickoff promotion call is a caller error, not a silent Codex default", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path); clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "Codex promotion regression pin");
    mkdirSync(join(path, "specs", "codex-promoted"), { recursive: true });
    const prdPath = "specs/codex-promoted/prd_codex_promoted.md";
    const specPath = "specs/codex-promoted/spec.md";
    const designInputPath = "specs/codex-promoted/design-input.md";
    writeFileSync(join(path, specPath), "# Codex-promoted specification\n");
    const specSha256 = sha256(readFileSync(join(path, specPath)));
    writeFileSync(join(path, prdPath), [
      "<!-- po-language: en -->",
      `<!-- technical-spec-sha256: ${specSha256} -->`,
      PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
      "",
      "# Codex-promoted product requirements",
      "",
    ].join("\n"));
    writeFileSync(join(path, designInputPath), "# Codex-promoted design input\n");
    const args = {
      rootDir: path, profile: "feature", featureId: "codex-promoted-work", planPath: prdPath,
      prdPath, specPath, designInputPath, deps: fakeDeps,
    };
    assert.throws(() => planProjectOnboardingKickoffPromotionV4(args), (error) => {
      assert.equal(error.code, "ONBOARDING-RUNNER-REQUIRED");
      assert.equal(error.caller, "planProjectOnboardingKickoffPromotionV4");
      return true;
    });
    const explicit = planProjectOnboardingKickoffPromotionV4({ ...args, runner: "codex" });
    assert.equal(explicit.schema, "pipeline.codex-onboarding-kickoff-promotion-plan.v1");
    const applied = applyProjectOnboardingKickoffPromotionV4({ runner: "codex", ...args, planSha256: explicit.planSha256, activate: true });
    assert.equal(applied.status, "ready");
    assert.equal(applied.runner, "codex");
  } finally { dispose(path); }
});

// Mechanism B / direction 1 (same backlog item): the runner now participates
// in the plan digest, so a plan produced for one runner cannot validate an
// apply reconstructed for another -- the digest mismatch is refused, not
// silently substituted.
test("a kickoff plan produced for one runner does not validate an apply for another", () => {
  const path = root();
  try {
    // A root onboarded natively as codex (barrier cleared) reaches
    // kickoff-required for both runners: codex through its own barrier,
    // claude because it never needed one. That makes this a genuine digest
    // comparison, not an earlier observation-layer refusal.
    const barrier = initializeRestartRequiredRoot(path); clearRuntimeBarrier(path, barrier);
    const goal = "Cross-runner kickoff digest mismatch";
    const claudePlanned = planProjectOnboardingKickoffV4({ rootDir: path, goal, runner: "claude", deps: fakeDeps });
    assert.equal(claudePlanned.schema, "pipeline.codex-onboarding-kickoff-plan.v1");
    assert.throws(() => applyProjectOnboardingKickoffV4({
      rootDir: path, goal, runner: "codex", planSha256: claudePlanned.planSha256, activate: true, deps: fakeDeps,
    }), /kickoff plan digest/u);
    assert.equal(inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, runner: "claude" }).status, "intake-design-questions-required");
    const applied = applyProjectOnboardingKickoffV4({
      rootDir: path, goal, runner: "claude", planSha256: claudePlanned.planSha256, activate: true, deps: fakeDeps,
    });
    assert.equal(applied.status, "ready");
    assert.equal(applied.runner, "claude");
  } finally { dispose(path); }
});

test("a promotion plan produced for one runner does not validate an apply for another", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path); clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "Cross-runner promotion digest mismatch");
    mkdirSync(join(path, "specs", "cross-runner"), { recursive: true });
    const prdPath = "specs/cross-runner/prd_cross_runner.md";
    const specPath = "specs/cross-runner/spec.md";
    const designInputPath = "specs/cross-runner/design-input.md";
    writeFileSync(join(path, specPath), "# Cross-runner specification\n");
    const specSha256 = sha256(readFileSync(join(path, specPath)));
    writeFileSync(join(path, prdPath), [
      "<!-- po-language: en -->",
      `<!-- technical-spec-sha256: ${specSha256} -->`,
      PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
      "",
      "# Cross-runner product requirements",
      "",
    ].join("\n"));
    writeFileSync(join(path, designInputPath), "# Cross-runner design input\n");
    const args = {
      rootDir: path, profile: "feature", featureId: "cross-runner-work", planPath: prdPath,
      prdPath, specPath, designInputPath, deps: fakeDeps,
    };
    const claudePlan = planProjectOnboardingKickoffPromotionV4({ ...args, runner: "claude" });
    assert.equal(claudePlan.schema, "pipeline.codex-onboarding-kickoff-promotion-plan.v1");
    assert.throws(() => applyProjectOnboardingKickoffPromotionV4({
      ...args, runner: "codex", planSha256: claudePlan.planSha256, activate: true,
    }), /promotion plan digest/u);
    const applied = applyProjectOnboardingKickoffPromotionV4({
      ...args, runner: "claude", planSha256: claudePlan.planSha256, activate: true,
    });
    assert.equal(applied.status, "ready");
    assert.equal(applied.runner, "claude");
  } finally { dispose(path); }
});

// Mechanism C (same backlog item): `runtime-attestation-required` after an
// apply-shaped command is a failed transaction (nothing was written), and
// must not exit 0 the way the same status legitimately does for inspect/plan.
test("an apply-shaped runtime-attestation-required exits non-zero; the same status stays a resting point for inspect/plan", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);
    const goal = "Exit-code split regression (RUNNERNEUT-1 mechanism C)";
    captureFirstRestartFixtureInput(path, fakeDeps, goal);
    // AGY-CHATADAPTER-2: fixed attended-confirmation seam for the --language en
    // kickoff calls below.
    const invoke = (args) => {
      let stdout = ""; let stderr = "";
      const code = onboardingCli(args, {
        deps: { ...fakeDeps, isattyFn: () => true, readLineFn: () => "en" },
        write: (chunk) => { stdout += chunk; },
        writeError: (chunk) => { stderr += chunk; },
      });
      return { code, stderr, result: stdout ? JSON.parse(stdout) : null };
    };
    // Same precondition as the originally observed defect, now made explicit
    // rather than implicit (backlog: absent-runner-flag-silently-defaults-to-codex):
    // the CLI is explicitly given the codex identity on a claude-onboarded
    // root, and the apply aborts before writing anything.
    const applied = invoke(["kickoff", "apply", "--root", path, "--goal", goal, "--language", "en", "--plan-sha256", "0".repeat(64), "--activate", "--runner", "codex"]);
    assert.equal(applied.result.status, "runtime-attestation-required");
    assert.equal(applied.code, 1, "an apply that wrote nothing must not exit 0");

    const inspected = invoke(["inspect", "--root", path, "--runner", "codex"]);
    assert.equal(inspected.result.status, "runtime-attestation-required");
    assert.equal(inspected.code, 0, "the same status is still a legitimate resting point for inspect");

    const planned = invoke(["kickoff", "plan", "--root", path, "--goal", goal, "--language", "en", "--runner", "codex"]);
    assert.equal(planned.result.status, "runtime-attestation-required");
    assert.equal(planned.code, 0, "and for plan");
  } finally { dispose(path); }
});

test("kickoff promotion replaces only the exact unapproved seed and is replay-safe across profiles", () => {
  for (const profile of ["epic", "feature", "mini"]) {
    const path = root();
    try {
      const barrier = initializeRestartRequiredRoot(path); clearRuntimeBarrier(path, barrier);
      completeKickoff(path, `Promotion ${profile}`);
      mkdirSync(join(path, "specs", profile), { recursive: true });
      const prdPath = `specs/${profile}/prd_${profile}.md`;
      const specPath = `specs/${profile}/spec.md`;
      const designInputPath = `specs/${profile}/design-input.md`;
      writeFileSync(join(path, specPath), `# ${profile} Spec\n`);
      const specSha256 = sha256(readFileSync(join(path, specPath)));
      writeFileSync(join(path, prdPath), [
        "<!-- po-language: en -->",
        `<!-- technical-spec-sha256: ${specSha256} -->`,
        PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
        "",
        `# ${profile} PRD`,
        "",
      ].join("\n"));
      writeFileSync(join(path, designInputPath), `# ${profile} design input\n`);
      const args = {
        rootDir: path, profile, featureId: `${profile}-work`, planPath: prdPath,
        prdPath, specPath, designInputPath, runner: "codex", deps: fakeDeps,
      };
      const plan = planProjectOnboardingKickoffPromotionV4(args);
      assert.equal(plan.schema, "pipeline.codex-onboarding-kickoff-promotion-plan.v1");
      assert.equal(plan.targets.state.value.planApproved, false);
      assert.equal(plan.targets.state.value.planSubmission, undefined);
      const applied = applyProjectOnboardingKickoffPromotionV4({ runner: "codex", ...args, planSha256: plan.planSha256, activate: true });
      assert.equal(applied.status, "ready");
      const state = JSON.parse(readFileSync(join(path, "project", "pipeline-state.json"), "utf8"));
      assert.equal(state.activeFeature.id, `${profile}-work`);
      assert.equal(state.activeFeature.planPath, prdPath);
      assert.equal(state.planApproved, false);
      assert.equal(state.planSubmission, undefined);
      assert.equal(state.planApproval, undefined);
      const replayed = applyProjectOnboardingKickoffPromotionV4({ runner: "codex", ...args, planSha256: plan.planSha256, activate: true });
      assert.equal(replayed.status, "ready");
    } finally { dispose(path); }
  }
});

test("kickoff promotion CLI requires a design-input path", () => {
  const path = root();
  const output = [];
  try {
    const code = onboardingCli([
      "kickoff", "promote", "plan", "--root", path,
      "--profile", "feature", "--id", "evidence-work",
      "--plan-path", "specs/evidence/spec.md", "--prd-path", "specs/evidence/prd.md",
      "--spec-path", "specs/evidence/spec.md",
    ], { write: (chunk) => output.push(chunk) });
    assert.equal(code, 2);
    assert.match(output.join(""), /--design-input-path/u);
  } finally { dispose(path); }
});

test("public cleanup privatization preserves the historical kickoff seed for CLI promotion", () => {
  const path = root();
  let onboardingOutput = "";
  let onboardingError = "";
  let cleanupOutput = "";
  // AGY-CHATADAPTER-2: every kickoff-promote call this closure drives below
  // uses --profile feature, so a fixed attended-confirmation seam simulates a
  // human confirming that same value each time.
  const invokeOnboarding = (args) => {
    onboardingOutput = "";
    onboardingError = "";
    const code = onboardingCli(args, {
      deps: { ...fakeDeps, isattyFn: () => true, readLineFn: () => "feature" },
      write: (chunk) => { onboardingOutput += chunk; },
      writeError: (chunk) => { onboardingError += chunk; },
    });
    return { code, result: onboardingOutput ? JSON.parse(onboardingOutput) : null };
  };
  const invokeCleanup = (args) => {
    cleanupOutput = "";
    const code = sessionCleanupCli(args, {}, {
      writeFn(value) { cleanupOutput += value; },
    });
    return { code, result: cleanupOutput ? JSON.parse(cleanupOutput) : null };
  };
  try {
    hostGit(path, ["init", "-q"]);
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    const kickoff = completeKickoff(path, "Promote the privatized historical kickoff");
    const descriptor = startSessionDescriptor(path, {
      sessionId: "session-kickoff-promote-private",
      ownerNonce: "session-kickoff-promote-private-owner",
    });
    const statePath = join(path, "project", "pipeline-state.json");
    const historical = JSON.parse(readFileSync(statePath, "utf8"));
    historical.continuity.revision = 1;
    historical.continuity.runtime.sessionCleanup = {
      sessionId: descriptor.sessionId,
      descriptorSha256: descriptor.descriptorSha256,
    };
    writeFileSync(statePath, `${JSON.stringify(historical)}\n`);

    const privatization = invokeCleanup(["plan-privatization", "--repo", path]);
    assert.equal(privatization.code, 0);
    assert.equal(privatization.result.status, "ready");
    const privatized = invokeCleanup(privatization.result.applyAction.argv.slice(1));
    assert.equal(privatized.code, 0);
    assert.equal(privatized.result.status, "applied");
    const seed = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(seed.continuity.revision, 1);
    assert.equal(seed.continuity.runtime.sessionCleanup, null);
    assert.equal(seed.continuity.resume.mode, "resume-on-next-turn");
    assert.equal(seed.continuity.resume.sourceRevision, 0);
    const seedSha256 = sha256(readFileSync(statePath));

    mkdirSync(join(path, "specs", "post-private"), { recursive: true });
    const prdPath = "specs/post-private/prd_post_private.md";
    const specPath = "specs/post-private/spec.md";
    const designInputPath = "specs/post-private/design-input.md";
    writeFileSync(join(path, specPath), "# Post-private specification\n");
    const postPrivateSpecSha256 = sha256(readFileSync(join(path, specPath)));
    writeFileSync(join(path, prdPath), [
      "<!-- po-language: en -->",
      `<!-- technical-spec-sha256: ${postPrivateSpecSha256} -->`,
      PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
      "",
      "# Post-private PRD",
      "",
    ].join("\n"));
    writeFileSync(join(path, designInputPath), "# Post-private design input\n");
    const promoteArgs = [
      "kickoff", "promote", "plan", "--root", path,
      "--profile", "feature", "--id", "post-private-work",
      "--plan-path", prdPath, "--prd-path", prdPath, "--spec-path", specPath,
      "--design-input-path", designInputPath,
    ];
    const planned = invokeOnboarding(promoteArgs);
    assert.equal(planned.code, 0, onboardingError);
    assert.equal(planned.result.schema, "pipeline.codex-onboarding-kickoff-promotion-plan.v1");
    assert.equal(planned.result.kickoff.revision, 1);
    assert.equal(planned.result.kickoff.transactionSha256, kickoff.transactionSha256);
    assert.equal(planned.result.targets.state.beforeSha256, seedSha256);
    assert.equal(planned.result.targets.state.value.continuity.revision, 2);
    assert.equal(planned.result.targets.state.value.continuity.resume.sourceRevision, 2);
    assert.equal(planned.result.targets.history.value.transactions[1].beforeStateSha256, seedSha256);
    assert.equal(planned.result.targets.history.value.transactions[1].previousTransactionSha256,
      kickoff.transactionSha256);

    const applied = invokeOnboarding(planned.result.applyAction.argv.slice(1));
    assert.equal(applied.code, 0, onboardingError);
    assert.equal(applied.result.status, "ready");
    assert.equal(applied.result.continuity.status, "valid");
    const after = readFileSync(statePath);
    const promoted = JSON.parse(after.toString("utf8"));
    assert.equal(promoted.activeFeature.id, "post-private-work");
    assert.equal(promoted.continuity.revision, 2);
    assert.equal(promoted.continuity.resume.sourceRevision, 2);

    const replayed = invokeOnboarding(planned.result.applyAction.argv.slice(1));
    assert.equal(replayed.code, 0, onboardingError);
    assert.equal(replayed.result.status, "ready");
    assert.equal(replayed.result.continuity.status, "valid");
    assert.deepEqual(readFileSync(statePath), after);
  } finally { dispose(path); }
});

test("kickoff promotion fails closed for authority drift, a real active feature, and plan replay mismatch", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path); clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "Promotion failures");
    mkdirSync(join(path, "specs"), { recursive: true });
    writeFileSync(join(path, "specs", "spec.md"), "# Spec\n");
    const realSpecSha256 = sha256(readFileSync(join(path, "specs", "spec.md")));
    writeFileSync(join(path, "specs", "prd_real.md"), [
      "<!-- po-language: en -->",
      `<!-- technical-spec-sha256: ${realSpecSha256} -->`,
      PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
      "",
      "# PRD",
      "",
    ].join("\n"));
    writeFileSync(join(path, "specs", "design-input.md"), "# Design input\n");
    const args = { rootDir: path, profile: "feature", featureId: "real-work", planPath: "specs/prd_real.md", prdPath: "specs/prd_real.md", specPath: "specs/spec.md", designInputPath: "specs/design-input.md", runner: "codex", deps: fakeDeps };
    const plan = planProjectOnboardingKickoffPromotionV4(args);
    writeFileSync(join(path, "specs", "spec.md"), "# changed\n");
    assert.throws(() => applyProjectOnboardingKickoffPromotionV4({ runner: "codex", ...args, planSha256: plan.planSha256, activate: true }), /promotion plan digest/u);
    writeFileSync(join(path, "specs", "spec.md"), "# Spec\n");
    const applied = applyProjectOnboardingKickoffPromotionV4({ runner: "codex", ...args, planSha256: plan.planSha256, activate: true });
    assert.equal(applied.status, "ready");
    assert.throws(() => planProjectOnboardingKickoffPromotionV4({ runner: "codex", ...args, featureId: "other-work" }), /exact unapproved kickoff seed/u);
  } finally { dispose(path); }
});

test("current runtime exposes closed continuity outcomes while required App Server failure keeps precedence", () => {
  const pristine = root(); const unavailable = root();
  try {
    for (const path of [pristine, unavailable]) {
      const barrier = initializeRestartRequiredRoot(path);
      clearRuntimeBarrier(path, barrier);
    }

    const kickoff = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: pristine,
      intent: "onboarding",
      deps: fakeDeps,
    });
    assert.equal(kickoff.status, "intake-design-questions-required");
    assert.equal(kickoff.continuity.status, "absent-pristine");
    assert.equal(kickoff.appServer.status, "not-requested");
    assert.equal(kickoff.nextAction.kind, "collect-input");

    const appServerFirst = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: pristine,
      intent: "bootstrap",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer: () => ({
          required: true,
          status: "execution-denied",
          code: "CAS-EXECUTION-UNAVAILABLE",
        }),
      },
    });
    assert.equal(appServerFirst.status, "app-server-execution-denied");
    assert.equal(appServerFirst.continuity.status, "absent-pristine");
    assert.equal(appServerFirst.nextAction, null);

    mkdirSync(join(pristine, "docs"), { recursive: true }); // onboarding seeds docs/adr/ (D80)
    writeFileSync(join(pristine, "docs", "state.md"), "manual handover\n", { flag: "wx" });
    const damaged = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: pristine,
      intent: "onboarding",
      deps: fakeDeps,
    });
    assert.equal(damaged.status, "continuity-damaged");
    assert.equal(damaged.continuity.status, "damaged");
    const continuityAction = {
      kind: "command",
      executable: "node",
      argv: [ONBOARDING_SCRIPT, "plan-repair", "--root", pristine, "--runner", "codex"],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-onboarding.v4",
        statuses: ["continuity-damaged"],
      },
    };
    assert.match(assertSingleLineAction(damaged.nextAction, continuityAction), /'[^']*with spaces[^']*'/u);
    let continuityOutput = "";
    assert.equal(onboardingCli(continuityAction.argv.slice(1), {
      deps: fakeDeps,
      write: (chunk) => { continuityOutput += chunk; },
    }), 1);
    const continuityParsed = JSON.parse(continuityOutput);
    assert.equal(continuityParsed.status, "continuity-damaged");
    // This exact fixture (a real handover, an absent pipeline-state.json) is
    // the third repair case: `pipeline-state.json` itself is absent, so the
    // tool cannot derive which feature it belongs to on its own, and the plan
    // surfaces a real `collect-input` ask instead of the flat `nextAction:
    // null` dead end every other unrepairable continuity shape still returns.
    assert.equal(continuityParsed.nextAction.kind, "collect-input");
    assert.equal(continuityParsed.nextAction.mutation, false);
    assert.deepEqual(continuityParsed.nextAction.inputs.map((input) => input.name).sort(),
      ["featureId", "language", "planPath", "prdPath", "specPath"]);
    assert.equal(continuityParsed.diagnostics.length, 0,
      "the ask-step replaces the passive diagnostic entirely");
    const compound = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: pristine,
      intent: "bootstrap",
      deps: {
        ...fakeDeps,
        observeOnboardingAppServer: () => ({
          required: true,
          status: "execution-denied",
          code: "CAS-EXECUTION-UNAVAILABLE",
        }),
      },
    });
    assert.equal(compound.status, "app-server-execution-denied");
    assert.equal(compound.continuity.status, "damaged");
    assert.equal(compound.nextAction, null);

    writeFileSync(join(unavailable, "project", "pipeline-state.json"), "{broken", { flag: "wx" });
    const unreadable = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: unavailable,
      intent: "onboarding",
      deps: fakeDeps,
    });
    assert.equal(unreadable.status, "continuity-observation-unavailable");
    assert.equal(unreadable.continuity.status, "unavailable");
    assert.equal(unreadable.nextAction, null);
  } finally { dispose(pristine); dispose(unavailable); }
});

// Same third repair case as the fixture above (`pipeline-state.json` absent,
// a real configured handover), driven through the real CLI end to end: the
// bare ask, a caller error for a partial claim, and a full plan/apply cycle
// that threads --id/--plan-path/--prd-path/--spec-path/--language into
// `applyOnboardingContinuityRepair()`'s `operatorAuthority` argument.
test("operator-confirmed continuity repair is a real ask-step end to end through the CLI", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    mkdirSync(join(path, "docs"), { recursive: true });
    writeFileSync(join(path, "docs", "state.md"), "manual handover\n");
    mkdirSync(join(path, "specs", "mature"), { recursive: true });
    writeFileSync(join(path, "specs", "mature", "prd_mature.md"), "# Mature PRD\n");
    writeFileSync(join(path, "specs", "mature", "spec.md"), "# Mature specification\n");

    let bareOutput = "";
    assert.equal(onboardingCli(["plan-repair", "--root", path, "--runner", "codex"], {
      deps: fakeDeps,
      write: (chunk) => { bareOutput += chunk; },
    }), 1);
    assert.equal(JSON.parse(bareOutput).nextAction.kind, "collect-input");

    const partial = onboardingCli(
      ["plan-repair", "--root", path, "--runner", "codex", "--id", "mature-feature"],
      { deps: fakeDeps, write: () => {} },
    );
    assert.equal(partial, 2, "a partial operator claim must be a caller error, never a silent no-op");

    const operatorFlags = [
      "--id", "mature-feature",
      "--plan-path", "specs/mature/prd_mature.md",
      "--prd-path", "specs/mature/prd_mature.md",
      "--spec-path", "specs/mature/spec.md",
      "--language", "en",
    ];
    let planOutput = "";
    assert.equal(onboardingCli(["plan-repair", "--root", path, "--runner", "codex", ...operatorFlags], {
      deps: fakeDeps,
      write: (chunk) => { planOutput += chunk; },
    }), 1);
    const planned = JSON.parse(planOutput);
    assert.equal(planned.status, "continuity-damaged");
    assert.equal(planned.nextAction.kind, "command");
    assert.match(planned.nextAction.argv.join(" "), /apply-repair/u);
    const digest = planned.nextAction.argv[planned.nextAction.argv.indexOf("--plan-sha256") + 1];

    let applyOutput = "";
    const applyArgv = ["apply-repair", "--root", path, "--plan-sha256", digest, "--activate", "--runner", "codex", ...operatorFlags];
    assert.equal(onboardingCli(applyArgv, {
      deps: fakeDeps,
      write: (chunk) => { applyOutput += chunk; },
    }), 0);
    const applied = JSON.parse(applyOutput);
    assert.equal(applied.status, "ready");
    assert.equal(applied.continuity.status, "valid");
    const state = JSON.parse(readFileSync(join(path, "project", "pipeline-state.json"), "utf8"));
    assert.equal(state.activeFeature.id, "mature-feature");
    assert.equal(state.continuity.authority.prd.path, "specs/mature/prd_mature.md");
    assert.equal(state.continuity.authority.spec.path, "specs/mature/spec.md");
  } finally { dispose(path); }
});

test("shared close-evidence continuity damage self-repairs end to end through the exact CLI action", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    mkdirSync(join(path, "docs"), { recursive: true });
    mkdirSync(join(path, "specs", "closed"), { recursive: true });
    writeFileSync(join(path, "docs", "state.md"), "closed handover\n");
    const evidencePath = "specs/closed/shared-evidence.md";
    const evidenceBytes = Buffer.from("new close evidence\n", "utf8");
    writeFileSync(join(path, evidencePath), evidenceBytes);
    const resultBindings = ["old", "new"].map((name) => {
      const resultPath = `specs/closed/${name}-result.md`;
      const bytes = Buffer.from(`${name} result\n`, "utf8");
      writeFileSync(join(path, resultPath), bytes);
      return { path: resultPath, sha256: sha256(bytes) };
    });
    const closedAt = "2026-09-12T09:00:00.000Z";
    const statePath = join(path, "project", "pipeline-state.json");
    writeFileSync(statePath, `${JSON.stringify({
      schema: "pipeline.state.v0",
      planApproved: false,
      updatedAt: closedAt,
      closedFeatures: ["old-feature", "new-feature"].map((id, index) => ({
        id,
        planPath: `specs/${id}/prd.md`,
        phaseAtClose: "implementation",
        closedAt: index === 0 ? "2026-09-12T08:00:00.000Z" : closedAt,
        closedBy: "PO",
        forCommit: null,
        continuityClose: {
          schema: "pipeline.continuity-close.v0",
          featureId: id,
          expectedRevision: index + 1,
          result: resultBindings[index],
          closeEvidence: {
            path: evidencePath,
            sha256: index === 0 ? sha256(Buffer.from("old close evidence\n")) : sha256(evidenceBytes),
          },
        },
      })),
    }, null, 2)}\n`);

    const inspected = inspectProjectOnboardingV3({ rootDir: path, runner: "codex", deps: fakeDeps });
    assert.equal(inspected.status, "continuity-damaged");
    assert.equal(inspected.continuity.diagnosis.code, "CONTINUITY-SHARED-CLOSE-EVIDENCE-PATH");

    let planOutput = "";
    assert.equal(onboardingCli(["plan-repair", "--root", path, "--runner", "codex"], {
      deps: fakeDeps,
      write: (chunk) => { planOutput += chunk; },
    }), 1);
    const planned = JSON.parse(planOutput);
    assert.equal(planned.nextAction.kind, "command");
    const applyArgv = planned.nextAction.argv.slice(1);
    const evidenceBefore = readFileSync(join(path, evidencePath));
    const stateBefore = readFileSync(statePath);
    let refusalOutput = "";
    const staleArgv = [...applyArgv];
    staleArgv[staleArgv.indexOf("--plan-sha256") + 1] = "0".repeat(64);
    assert.equal(onboardingCli(staleArgv, {
      deps: fakeDeps,
      write: (chunk) => { refusalOutput += chunk; },
    }), 1);
    assert.equal(JSON.parse(refusalOutput).repairRefusal.code, "CONTINUITY-REPAIR-PLAN-DIGEST");
    assert.deepEqual(readFileSync(statePath), stateBefore);

    writeFileSync(`${statePath}.lock`, `${JSON.stringify({
      schema: "pipeline.continuity-lock.v0", token: "foreign-writer", ownerNonce: "foreign-owner", acquiredAtMs: Date.now(),
    })}\n`);
    refusalOutput = "";
    assert.equal(onboardingCli(applyArgv, {
      deps: fakeDeps,
      write: (chunk) => { refusalOutput += chunk; },
    }), 1);
    const locked = JSON.parse(refusalOutput);
    assert.equal(locked.status, "recovery-required");
    assert.equal(locked.repairRefusal.code, "KICKOFF-LOCKED");
    assert.equal(locked.repairRefusal.committed, false);
    assert.equal(locked.nextAction, null);
    assert.deepEqual(readFileSync(statePath), stateBefore);
    rmSync(`${statePath}.lock`);

    let applyOutput = "";
    assert.equal(onboardingCli(applyArgv, {
      deps: fakeDeps,
      write: (chunk) => { applyOutput += chunk; },
    }), 0);
    const applied = JSON.parse(applyOutput);
    assert.equal(applied.status, "ready");
    assert.deepEqual(readFileSync(join(path, evidencePath)), evidenceBefore);
    const repaired = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(repaired.closedFeatures[0].continuityClose, undefined);
    assert.equal(repaired.closedFeatures[1].continuityClose.closeEvidence.sha256, sha256(evidenceBytes));
    assert.equal(repaired.stateRepairs[0].reason, "shared-close-evidence-path");

    // Missing proof stays a typed terminal planning refusal, with the exact
    // claimant location, rather than an action that loops forever.
    writeFileSync(statePath, stateBefore);
    rmSync(join(path, evidencePath));
    planOutput = "";
    assert.equal(onboardingCli(["plan-repair", "--root", path, "--runner", "codex"], {
      deps: fakeDeps,
      write: (chunk) => { planOutput += chunk; },
    }), 1);
    const refused = JSON.parse(planOutput);
    assert.equal(refused.nextAction, null);
    assert.equal(refused.diagnostics[0].repairCode, "CONTINUITY-REPAIR-EVIDENCE-MISSING");
    assert.equal(refused.diagnostics[0].diagnosis.jsonPointer, "/closedFeatures/0/continuityClose/closeEvidence");
  } finally { dispose(path); }
});

test("legacy close-feature refusal preserves a ready feature for the coordinator-backed finish-feature lifecycle", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    for (const authorityPath of [
      join(path, ".claude", "pipeline-state.json"),
      join(path, "docs", "state.md"),
      join(path, ".git", "agent-pipeline", "onboarding", "continuity-history.json"),
    ]) {
      if (existsSync(authorityPath)) unlinkSync(authorityPath);
    }
    const runStateCommand = (...args) => spawnSync(process.execPath, [
      PIPELINE_STATE_SCRIPT,
      ...args,
    ], {
      cwd: path,
      encoding: "utf8",
      shell: false,
      env: { ...process.env, CLAUDE_PROJECT_DIR: path },
    });
    const initial = runStateCommand(
      "set-feature",
      "--id", "previous-feature",
      "--plan-path", "specs/previous/prd.md",
    );
    assert.equal(initial.status, 0, initial.stderr);
    const designBeforeClose = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "bootstrap",
      deps: fakeDeps,
    });
    assert.equal(designBeforeClose.status, "ready");
    assert.equal(designBeforeClose.continuity.status, "valid");

    const statePath = join(path, "project", "pipeline-state.json");
    const beforeLegacyClose = readFileSync(statePath, "utf8");
    const legacyClose = runStateCommand("close-feature", "--by", "PO", "--architecture-impact", "no-architecture-impact");
    assert.equal(legacyClose.status, 2, legacyClose.stderr);
    assert.match(legacyClose.stderr, /CLOSE-AUDIT-MIGRATION-REQUIRED/u);
    assert.equal(readFileSync(statePath, "utf8"), beforeLegacyClose,
      "the legacy close path must not mutate State while finish-feature owns the coordinator-backed close lifecycle");
    const afterLegacyRefusal = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "bootstrap",
      deps: fakeDeps,
    });
    assert.equal(afterLegacyRefusal.status, "ready");
    assert.equal(afterLegacyRefusal.continuity.status, "valid");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: path, spawn: fakeGit }).status, "unbound");
  } finally {
    dispose(path);
  }
});

test("portable seed is manifest-valid, then onboarding owns the runtime initialization transaction", () => {
  const path = root();
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.deepEqual(
      plan.targets.map((target) => target.path),
      [
        "architecture/map/index.md", "architecture/map/inventory.json", "AGENTS.md", ".gitattributes", ".gitignore", "backlog/README.md" /* C31 L5 */, "docs/adr/README.txt", "docs/adr/templates/adr-template.md", "pipeline.user.yaml", "project/consumer-verify.mjs", "project/critical-human-proof.json",
        "project/pipeline.json", "project/pipeline.yaml", "README.md" /* C31 L5: the create-only root README seed, restated in place */, "telemetry/costs.md" /* C92-A2: create-only telemetry ledger header seed */, "third-party-licenses.json" /* C42: create-only zero-dependency license seed */, "VERSION" /* G20-42: the create-only consumer VERSION seed, restated in place */,
      ],
      "fresh onboarding seeds the canonical project authority, the ignore rules for the paths it writes into, and the docs/adr decision-record hint and template (D80); runtime targets are initialized later",
    );
    assert.equal(applyProjectOnboardingV3(plan, { rootDir: path, activate: false, deps: fakeDeps }).status, "activation-required");
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    assert.match(readFileSync(join(path, "architecture/map/index.md"), "utf8"), /design-pending/u);
    assert.match(readFileSync(join(path, "AGENTS.md"), "utf8"), /architecture\/map\/index\.md/u);
    assert.deepEqual(JSON.parse(readFileSync(join(path, "architecture/map/inventory.json"), "utf8")).modules, []);
    // The ignore rules are ANCHORED. An unanchored `evidence/` also matches
    assert.match(readFileSync(join(path, "project/consumer-verify.mjs"), "utf8"), /runConsumerVerifyCheck/u);
    assert.equal(JSON.parse(readFileSync(join(path, "project/pipeline.json"), "utf8")).verify, null);
    // `<anything>/evidence/`, which is how this repository once silently broke the
    // closure citations its own backlog gate demands.
    const ignore = readFileSync(join(path, ".gitignore"), "utf8");
    assert.match(ignore, /^\/scratch\/$/mu);
    assert.match(ignore, /^\/evidence\/$/mu);
    assert.match(ignore, /^\/project\/pipeline-state\.json$/mu);
    assert.equal(existsSync(join(path, ".git")), true);
    assert.equal(existsSync(join(path, ".claude")), false, "portable seed must not create legacy Claude authority files");
    assert.equal(existsSync(join(path, ".codex")), false);
    const beforeCapture = inspectProjectOnboardingV3({runner: "codex", rootDir: path, deps: fakeDeps});
    assert.equal(beforeCapture.status, "intake-required");
    assert.ok(beforeCapture.diagnostics.some(entry => entry.code === "first_restart_material_capture_required"));
    captureFirstRestartFixtureInput(path, fakeDeps, "Exercise portable seeding and the runtime initialization transaction.\n");
    assert.equal(inspectProjectOnboardingV3({runner: "codex", rootDir: path, deps: fakeDeps}).status, "runtime-initialization-required");
    const runtimePlan = planProjectOnboardingLifecycleV4({ runner: "codex", rootDir: path, deps: fakeDeps, operation: "runtime" });
    const digest = runtimePlan.nextAction.argv[runtimePlan.nextAction.argv.indexOf("--plan-sha256") + 1];
    const runtimeApplied = applyProjectOnboardingLifecycleV4({ runner: "codex", rootDir: path, deps: fakeDeps, operation: "runtime", planSha256: digest, activate: true });
    assert.equal(runtimeApplied.status, "restart-required");
    assert.equal(runtimeApplied.runtime.status, "restart-required");
    assert.equal(runtimeApplied.nextAction.kind, "restart-process");
    const sameProcess = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(sameProcess.status, "restart-required", "the writer process cannot clear its own runtime barrier");
    assert.equal(existsSync(join(path, ".codex/agents/implementor.toml")), true);
    assert.equal(existsSync(join(path, ".codex/agents/critic.toml")), true);
    assert.equal(existsSync(join(path, ".codex/agents/consult-advisor.toml")), true);
    assert.match(readFileSync(join(path, ".codex/agents/implementor.toml"), "utf8"), /developer_instructions\s*=/u);
    assert.match(readFileSync(join(path, ".codex/agents/critic.toml"), "utf8"), /developer_instructions\s*=/u);
    // C21H (AC-108, CGF-03): the second Codex Critic role is materialized with the others, with its own effort from the critic_high_risk duty.
    assert.equal(existsSync(join(path, ".codex/agents/critic-high-risk.toml")), true);
    const highRisk = readFileSync(join(path, ".codex/agents/critic-high-risk.toml"), "utf8");
    assert.match(highRisk, /^name = "critic-high-risk"$/mu);
    assert.match(highRisk, /developer_instructions\s*=/u);
    assert.match(highRisk, new RegExp(`^model_reasoning_effort = "${loadRunnerProfilesV3Registry().duties.critic_high_risk.codex.effort}"$`, "mu"));
    assert.equal(readFileSync(join(path, ".codex/agents/critic.toml"), "utf8").includes('model_reasoning_effort = "medium"'), true, "the first role keeps its own effort");
    // An existing project that lacks the new file (it was onboarded before the role existed) is not broken: the plain plan names the absent owned
    // file as a baseline fault exactly like any other missing owned file, the initialization plan adds it as a first-time target, and the
    // existing activation writes it. No new manual step.
    unlinkSync(join(path, ".codex/agents/critic-high-risk.toml"));
    const lacking = planRunnerProfileMigrationV3({ rootDir: path, initializeMissingRuntimeForSlimV3: true });
    assert.equal(lacking.status, "ready", JSON.stringify(lacking.diagnostics));
    assert.deepEqual(lacking.changes.map((change) => change.path), [".codex/agents/critic-high-risk.toml"]);
    assert.deepEqual(lacking.targets.find((target) => target.path === ".codex/agents/critic-high-risk.toml").before, { status: "absent", sha256: null, byteLength: 0 });
    assert.equal(applyRunnerProfileMigrationV3(lacking, { rootDir: path, activate: true }).status, "applied");
    assert.equal(readFileSync(join(path, ".codex/agents/critic-high-risk.toml"), "utf8"), highRisk, "the repaired file is byte-identical to the original projection");
    assert.equal(existsSync(join(path, "setup.mjs")), false);
    assert.equal(existsSync(join(path, ".agent-pipeline/core.lock.json")), false);
    assert.equal(validatePipelineUserV3(parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"))).ok, true);
    assert.equal(validateV3BootstrapAuthority({ rootDir: path, deps: fakeDeps }).status, "restart-required");
    assert.equal(planRunnerProfileMigrationV3({ rootDir: path }).status, "noop");
    const source = parseYaml(readFileSync(join(path, "pipeline.user.yaml"), "utf8"));
    assert.deepEqual(source.runners, { enabled: ["codex"], default: "codex" });
    assert.equal(source.advisor_export.consent, "declined", "the seed cannot claim unasked export consent");
    assert.equal(source.autonomy.push_policy, "gated");
    assert.equal(source.autonomy.branch_model, "feature-branch");
    // NVA-R33-SECGATEON (2026-08-29): `blocking` is now what is true, and the manifest
    // carries a matching chapter (see the dedicated gate-agreement test below) -- the
    // prerequisites that used to make a seeded security gate unsatisfiable (dirty-tree
    // refusal caused by the push gate's own evidence, three external scanners, a
    // license allowlist at a Pipeline-only path, gitleaks config resolution in an
    // installed-plugin deployment) are all closed; see the seeding comment on
    // freshIntent()'s gates literal in project-onboarding-v3.mjs for the full chain.
    assert.equal(source.gates.security, "blocking");
    const calibration = JSON.parse(readFileSync(join(path, "project/pipeline.json"), "utf8"));
    // The project command remains unconfigured while the shipped baseline still
    // provides bounded verification without a PO decision.
    assert.equal(calibration.verify, null);
    assert.equal(calibration.repositoryMode, "local-only");
    assert.equal(existsSync(join(path, "docs/state.md")), false, "handover stays a project decision; normal bootstrap deliberately remains F4 until it exists");
    const barrier = readRestartBarrier({ rootDir: path, spawn: fakeGit });
    const issued = issueLaunchTicket({
      rootDir: path, barrierSha256: barrier.rawSha256, now: 40_000, spawn: fakeGit, codexExecutable: process.execPath,
    });
    consumeRuntimeReadback({
      rootDir: path,
      ticketId: issued.ticketId,
      token: issued.token,
      now: 40_001,
      spawn: fakeGit,
      codexExecutable: process.execPath,
      receipt: {
        schema: "pipeline.codex-project-runtime-readback.v1",
        barrierSha256: barrier.rawSha256,
        repositoryFingerprint: barrier.barrier.repositoryFingerprint,
        sourceSha256: barrier.barrier.sourceSha256,
        runtimeTargetsSha256: barrier.barrier.runtimeTargetsSha256,
        readerGenerationSha256: sha256(Buffer.alloc(32, 0xa5)),
        effectiveConfigSha256: sha256("effective"),
        validatedAgentsSha256: sha256("agents"),
        ticketId: issued.ticketId,
        observedAtEpochMs: 40_001,
      },
    });
    const freshProcess = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps, intent: "bootstrap" });
    assert.equal(freshProcess.status, "intake-design-questions-required");
    assert.equal(freshProcess.runtime.status, "readback-current");
    assert.notEqual(freshProcess.runtime.barrierSha256, freshProcess.runtime.readbackSha256);
    const afterHostAuthority = validateV3BootstrapAuthority({ rootDir: path, deps: fakeDeps });
    assert.equal(afterHostAuthority.status, "ready", JSON.stringify(afterHostAuthority));
    completeKickoff(path);
    assert.equal(inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      deps: fakeDeps,
      intent: "bootstrap",
    }).status, "ready");
  } finally { dispose(path); }
});

test("existing unmanaged projects plan read-only while partial and symlink roots fail closed", () => {
  const unrelated = root(); const partial = root(); const linkedParent = root(); const unsafe = root(); const unsafeClaude = root();
  const aliasParent = root(); const alias = join(aliasParent, "project-alias");
  try {
    writeFileSync(join(unrelated, "README.md"), "existing\n");
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: unrelated }).status, "adoption-required");
    assert.equal(planProjectOnboardingV3({ runner: "codex", rootDir: unrelated, deps: fakeDeps }).status, "ready");
    assert.deepEqual(names(unrelated), ["README.md"]);
    mkdirSync(join(partial, ".codex")); writeFileSync(join(partial, ".codex/config.toml"), "existing\n");
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: partial }).status, "partial");
    symlinkSync(linkedParent, join(unsafe, "linked"));
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: unsafe }).status, "unsafe");
    assert.deepEqual(names(unsafe), ["linked"]);
    symlinkSync(linkedParent, join(unsafeClaude, ".claude"));
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: unsafeClaude }).status, "unsafe");
    assert.equal(planProjectOnboardingV3({ runner: "codex", rootDir: unsafeClaude, deps: fakeDeps }).status, "unsafe");
    assert.deepEqual(names(unsafeClaude), [".claude"]);
    symlinkSync(unrelated, alias, "dir");
    const rootAlias = inspectProjectOnboardingV3({ runner: "codex", rootDir: alias, deps: fakeDeps });
    assert.equal(rootAlias.status, "unsafe");
    assert.equal(rootAlias.root, null);
    assert.equal(rootAlias.diagnostics[0].code, "root_symlink_rejected");
    assert.equal(rootAlias.repository.status, "unavailable");
  } finally { dispose(unrelated); dispose(partial); dispose(linkedParent); dispose(unsafe); dispose(unsafeClaude); dispose(aliasParent); }
});

test("a recognized read-only host control layout receives portable onboarding without an overwrite attempt", () => {
  const path = root();
  try {
    for (const name of [".codex", ".git"]) {
      const target = join(path, name);
      mkdirSync(target);
      chmodSync(target, 0o555);
    }
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path });
    assert.equal(inspected.status, "portable-seed-required");
    assert.equal(inspected.repository.status, "host-managed");
    assert.deepEqual(inspected.runnerPermissions, {
      target: ".claude/settings.local.json",
      status: "not-applicable",
      lanes: [],
      exactEntries: [],
    });
    assertDiagnostic(inspected, "portable_seed_missing");
    assertSingleLineAction(inspected.nextAction, {
      kind: "command",
      executable: "node",
      argv: [ONBOARDING_SCRIPT, "plan", "--root", path, "--runner", "codex"],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-onboarding.v4",
        statuses: ["portable-seed-required"],
      },
    });
    const planned = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(planned.status, "ready");
    assert.equal(planned.state, "fresh-host-managed");
    assert.equal(planned.git.mode, "host-managed");
    assert.equal(planned.git.initializesGit, false);
    assert.deepEqual(planned.runnerPermissions, inspected.runnerPermissions);
    assert.deepEqual(planned.targets.map((target) => target.path), [
      "architecture/map/index.md", "architecture/map/inventory.json", "AGENTS.md", ".gitattributes", ".gitignore", "backlog/README.md" /* C31 L5 */, "docs/adr/README.txt", "docs/adr/templates/adr-template.md", "pipeline.user.yaml", "project/consumer-verify.mjs", "project/critical-human-proof.json",
      "project/pipeline.json", "project/pipeline.yaml", "README.md" /* C31 L5: the create-only root README seed, restated in place */, "telemetry/costs.md" /* C92-A2: create-only telemetry ledger header seed */, "third-party-licenses.json" /* C42: create-only zero-dependency license seed */, "VERSION" /* G20-42: the create-only consumer VERSION seed, restated in place */,
    ]);
    const applied = applyProjectOnboardingV3(planned, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    assert.equal(applied.git.mode, "host-managed");
    assert.deepEqual(applied.runnerPermissions, inspected.runnerPermissions);
    assert.equal(applied.authority.runtimeProjection, "missing");
    const cleanupNotNeededDeps = {
      planSessionCleanupRecovery: fakeDeps.planSessionCleanupRecovery,
    };
    const postSeed = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      deps: cleanupNotNeededDeps,
    });
    assert.equal(postSeed.status, "intake-required");
    assert.equal(postSeed.runtime.status, "plugin-managed-unattested");
    assert.equal(postSeed.nextAction.kind, "command");
    // G15 / D210 (restates the five first-round inputs): the unresolved intake consent values (profile and,
    // on Codex, the first project description) are collected in the same first round.
    assert.deepEqual(postSeed.nextAction.pendingAsks[0].inputs.map((input) => input.name),
      ["gitAuthorName", "gitAuthorEmail", "humanApprovalMode", "advisorExportConsent", "language", "profile", "projectDescription"]);
    const kickoff = completeKickoff(
      path,
      "Build one small HTML game from the supplied design",
      cleanupNotNeededDeps,
      "host-repository-init-required",
    );
    assert.equal(kickoff.repositoryCapability, "host-managed");
    let appServerCalls = 0;
    const postKickoff = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "bootstrap",
      deps: {
        ...cleanupNotNeededDeps,
        observeOnboardingAppServer() {
          appServerCalls += 1;
          throw new Error("pre-init App-Server observation must not run");
        },
      },
    });
    assert.equal(postKickoff.status, "host-repository-init-required");
    assert.equal(postKickoff.repository.status, "host-managed");
    assert.equal(postKickoff.runtime.status, "plugin-managed-unattested");
    assert.equal(postKickoff.continuity.status, "valid");
    assert.deepEqual(postKickoff.appServer, { required: false, status: "not-requested", code: null });
    assert.equal(appServerCalls, 0, "pre-init host handoff does not depend on sandbox App-Server reachability");
    assertSingleLineAction(postKickoff.nextAction, {
      kind: "command",
      executable: "node",
      argv: [HOST_REPOSITORY_INIT_SCRIPT, "plan", "--root", path],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.codex-host-repository-init-plan.v1",
        statuses: ["ready", "not-applicable"],
      },
    });
    assert.deepEqual(names(join(path, ".codex")), []);
    assert.deepEqual(names(join(path, ".git")), []);
    chmodSync(join(path, ".git"), 0o700);
    hostGit(path, ["init", "--initial-branch=main"]);
    appServerCalls = 0;
    const afterHostGit = inspectProjectOnboardingV3({ runner: "codex",
      rootDir: path,
      intent: "session",
      deps: {
        ...cleanupNotNeededDeps,
        observeCodexOnboardingCapabilities: fakeCapabilities,
        classifyOnboardingContinuity: () => postKickoff.continuity,
        observeOnboardingAppServer() {
          appServerCalls += 1;
          throw new Error("unattested pre-init App-Server observation must not run");
        },
      },
    });
    assert.equal(afterHostGit.status, "host-repository-init-required");
    assert.equal(afterHostGit.repository.status, "local-valid-writable");
    assert.equal(afterHostGit.runtime.status, "plugin-managed-unattested");
    assert.equal(afterHostGit.repository.sessionCapability, "passed");
    assert.deepEqual(afterHostGit.appServer, { required: false, status: "not-requested", code: null });
    assert.equal(appServerCalls, 0, "unattested pre-init session does not observe App-Server health");
    const afterHostAuthority = validateV3BootstrapAuthority({ rootDir: path });
    assert.equal(afterHostAuthority.status, "host-init-required");
    assert.equal(afterHostAuthority.runtimeProjection, "plugin-managed-unattested");
  } finally { dispose(path); }
});

// C31 L5 cases are bodies, not callbacks: the suite's closed partition (EXPECTED_CASE_COUNT = SHARD_COUNT x CHUNK_COUNT x CASES_PER_CHILD) fixes the callback count,
// so they run inside this one existing callback, each failure named.
const C31_L5_CASES = [];
const c31L5Case = (name, body) => C31_L5_CASES.push({ name, body });
test("an existing unmanaged project receives an additive adoption plan", () => {
  assert.equal(C31_L5_CASES.length, 3, "the three C31 L5 case bodies are registered before this callback runs");
  for (const { name, body } of C31_L5_CASES) {
    try { body(); } catch (error) { error.message = `[C31 L5 case: ${name}] ${error.message}`; throw error; }
  }
  const path = root();
  try {
    writeFileSync(join(path, "README.md"), "existing project\n");
    const epermAfterSuccessfulGit = (command, args, options) => {
      const result = fakeGit(command, args, options);
      if (args[0] === "--version" || (args[0] === "init" && args[1] === "--initial-branch=main")) {
        return {
          ...result,
          error: Object.assign(new Error("WSL sandbox adapter reported EPERM after Git completed"), { code: "EPERM" }),
        };
      }
      return result;
    };
    const epermDeps = { ...fakeDeps, spawnSync: epermAfterSuccessfulGit };
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: epermDeps });
    assert.equal(inspected.status, "adoption-required");
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: epermDeps });
    assert.equal(plan.status, "ready");
    assert.equal(plan.state, "existing-unmanaged");
    assert.equal(plan.git.initializesGit, true);
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: epermDeps });
    assert.equal(applied.status, "applied");
    assert.equal(readFileSync(join(path, "README.md"), "utf8"), "existing project\n");
    assert.equal(existsSync(join(path, "pipeline.user.yaml")), true);
    assert.equal(existsSync(join(path, ".git")), true);
  } finally { dispose(path); }
});

// C31 L5: a fresh project gets a root README.md and a backlog/README.md skeleton, create-only. The PO condition: the scaffold must NEVER cause a write
// refusal or roll back the onboarding, so (a) every plan target is admitted by the scaffold predicate or an exempt prefix (the structural guard that
// would have caught the VERSION refusal of G20-52 before a live run) and (b) an existing README or backlog entry, in any letter case, gets no seed.
c31L5Case("every onboarding target is admitted by the draft-phase write policy, and the README and backlog seeds are applied create-only with their own kinds", () => {
  const path = root();
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(plan.status, "ready");
    for (const target of plan.targets) {
      const folded = target.path.toLowerCase();
      assert.ok(isOnboardingScaffoldPath(folded) || DEFAULT_EXEMPT_PREFIXES.some((prefix) => folded.startsWith(prefix)),
        `${target.path} would be refused by guard-devplan while the first feature is in draft`);
    }
    const kinds = Object.fromEntries(plan.targets.map((target) => [target.path, target.kind]));
    assert.equal(kinds["README.md"], "project-readme");
    assert.equal(kinds["backlog/README.md"], "project-backlog");
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    for (const seed of initialGreenfieldProjectDocTargets("fresh")) {
      assert.equal(readFileSync(join(path, seed.path), "utf8"), seed.bytes, seed.path);
    }
  } finally { dispose(path); }
});

c31L5Case("a root that already holds a README (any letter case, any extension) or a backlog entry gets no seed for it and onboarding still applies", () => {
  for (const readmeName of ["Readme.md", "readme", "README.rst", "README"]) {
    const path = root();
    try {
      writeFileSync(join(path, readmeName), "the project's own words\n");
      const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
      assert.equal(plan.status, "ready", readmeName);
      assert.equal(plan.greenfieldScaffold.status, "planned", `${readmeName}: a README keeps the root greenfield-equivalent`);
      assert.equal(plan.targets.some((target) => /^readme(\..*)?$/iu.test(target.path)), false, `${readmeName}: no README target`);
      assert.equal(plan.targets.some((target) => target.path === "backlog/README.md"), true, `${readmeName}: the backlog seed is independent`);
      assert.equal(applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied", readmeName);
      assert.equal(readFileSync(join(path, readmeName), "utf8"), "the project's own words\n", readmeName);
      assert.equal(readdirSync(path).filter((name) => /^readme(\..*)?$/iu.test(name)).length, 1, `${readmeName}: no second README beside it`);
    } finally { dispose(path); }
  }
  for (const backlogName of ["backlog", "Backlog"]) {
    const path = root();
    try {
      mkdirSync(join(path, backlogName));
      writeFileSync(join(path, backlogName, "idea.md"), "an idea\n");
      const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
      assert.equal(plan.status, "ready", backlogName);
      assert.equal(plan.targets.some((target) => target.path.toLowerCase().startsWith("backlog/")), false, `${backlogName}: no backlog target`);
      assert.equal(plan.targets.some((target) => target.path === "README.md"), true, `${backlogName}: the README seed is independent`);
      assert.equal(applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied", backlogName);
      assert.equal(readFileSync(join(path, backlogName, "idea.md"), "utf8"), "an idea\n", backlogName);
    } finally { dispose(path); }
  }
});

c31L5Case("an existing project root that is not greenfield-equivalent gets neither the README nor the backlog seed", () => {
  const path = root();
  try {
    writeFileSync(join(path, "package.json"), "{}\n");
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(plan.status, "ready");
    assert.equal(plan.state, "existing-unmanaged");
    assert.equal(plan.targets.some((target) => target.path === "README.md" || target.path === "backlog/README.md"), false);
  } finally { dispose(path); }
});

test("Git capability rejects nonzero, missing-status, and non-EPERM spawn results", () => {
  for (const [name, versionResult] of [
    ["nonzero", { status: 1, stdout: "git version 2.40.1\n", stderr: "refused" }],
    ["missing-status", { stdout: "git version 2.40.1\n", stderr: "" }],
    ["foreign-error-at-zero", {
      status: 0,
      stdout: "git version 2.40.1\n",
      stderr: "",
      error: Object.assign(new Error("EACCES"), { code: "EACCES" }),
    }],
  ]) {
    const path = root();
    try {
      writeFileSync(join(path, "README.md"), "existing project\n");
      const failingDeps = {
        ...fakeDeps,
        spawnSync(command, args, options) {
          return args[0] === "--version" ? versionResult : fakeGit(command, args, options);
        },
      };
      const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: failingDeps });
      assert.equal(plan.status, "unsupported", name);
      assert.equal(plan.diagnostics[0].code, "git_initial_branch_unsupported", name);
    } finally { dispose(path); }
  }
});

test("adoption preserves directory and linked-worktree Git metadata and blocks user-owned reserved paths", () => {
  const adopted = root(); const linked = root(); const reserved = root(); const worktreeOwner = root();
  const linkedDeps = { ...fakeDeps, spawnSync: (command, args, options = {}) => spawnSync(command, args, {
    ...options, env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, LC_ALL: "C" },
  }) };
  try {
    writeFileSync(join(adopted, "README.md"), "existing project\n");
    hostGit(adopted, ["init", "--initial-branch=main"]);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: adopted, deps: fakeDeps });
    assert.equal(plan.status, "ready");
    assert.equal(plan.git.initializesGit, false);
    const applied = applyProjectOnboardingV3(plan, { rootDir: adopted, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    assert.equal(readFileSync(join(adopted, ".git", "HEAD"), "utf8"), "ref: refs/heads/main\n");

    hostGit(worktreeOwner, ["init", "--initial-branch=main"]);
    hostGit(worktreeOwner, ["-c", "user.name=Synthetic fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-m", "Synthetic worktree fixture"]);
    hostGit(worktreeOwner, ["worktree", "add", "-b", "fixture-linked", linked]);
    const linkedControl = readFileSync(join(linked, ".git"), "utf8");
    writeFileSync(join(linked, "README.md"), "linked worktree project\n");
    const linkedPlan = planProjectOnboardingV3({ runner: "codex", rootDir: linked, deps: linkedDeps });
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: linked, deps: linkedDeps }).status, "adoption-required");
    assert.equal(linkedPlan.status, "ready");
    assert.equal(linkedPlan.git.initializesGit, false);
    const linkedApplied = applyProjectOnboardingV3(linkedPlan, { rootDir: linked, activate: true, deps: linkedDeps });
    assert.equal(linkedApplied.status, "applied");
    assert.equal(readFileSync(join(linked, ".git"), "utf8"), linkedControl);

    writeFileSync(join(reserved, "README.md"), "existing project\n");
    mkdirSync(join(reserved, ".codex"));
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: reserved }).status, "partial");
  } finally { dispose(adopted); dispose(linked); dispose(reserved); dispose(worktreeOwner); }
});

test("legacy V0 is migration-required and never receives a fresh fallback", () => {
  const path = root();
  try {
    writeFileSync(join(path, "pipeline.user.yaml"), yaml(v0Source()));
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: path }).status, "migration-required");
    assert.equal(planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps }).status, "migration-required");
    assert.deepEqual(names(path), ["pipeline.user.yaml"]);
  } finally { dispose(path); }
});

test("post-git failure rolls every generated preimage back", () => {
  const path = root(); let writes = 0;
  const failing = {
    ...fakeDeps,
    writeFileSync(target, bytes, options) {
      writes += 1;
      if (writes === 2) throw new Error("synthetic write failure");
      writeFileSync(target, bytes, options);
    },
  };
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: failing });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: failing });
    assert.equal(applied.status, "rolled-back");
    assert.deepEqual(names(path), []);
  } finally { dispose(path); }
});

test("portable rollback preserves a target whose identity changed after exclusive creation", () => {
  const path = root(); let writes = 0; let firstTarget;
  const racing = {
    ...fakeDeps,
    writeFileSync(target, bytes, options) {
      writes += 1;
      if (writes === 1) {
        firstTarget = target;
        writeFileSync(target, bytes, options);
        return;
      }
      const foreign = `${firstTarget}.foreign`;
      writeFileSync(foreign, "foreign bytes\n", { flag: "wx", mode: 0o600 });
      renameSync(foreign, firstTarget);
      throw new Error("synthetic identity race");
    },
  };
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: racing });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: racing });
    assert.equal(applied.status, "rollback-failed");
    assert.equal(readFileSync(firstTarget, "utf8"), "foreign bytes\n");
  } finally { dispose(path); }
});

test("portable rollback preserves foreign content added beneath its Git directory", () => {
  const path = root(); let injected = false;
  const racing = {
    ...fakeDeps,
    writeFileSync(target, bytes, options) {
      if (!injected) {
        injected = true;
        writeFileSync(join(path, ".git", "foreign"), "foreign git bytes\n");
        throw new Error("synthetic Git content race");
      }
      writeFileSync(target, bytes, options);
    },
  };
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: racing });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: racing });
    assert.equal(applied.status, "rollback-failed");
    assert.equal(readFileSync(join(path, ".git", "foreign"), "utf8"), "foreign git bytes\n");
  } finally { dispose(path); }
});

test("a fresh portable seed remains non-ready until its missing Codex runtime is initialized", () => {
  const path = root();
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");
    captureFirstRestartFixtureInput(path, fakeDeps);
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(inspected.schema, "pipeline.project-onboarding.v4");
    assert.equal(inspected.status, "runtime-initialization-required");
    assert.equal(inspected.runtime.status, "missing");
  } finally { dispose(path); }
});

test("Codex bootstrap accepts a dual-runner source whose default runner is Claude", () => {
  const path = root();
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(plan, {
      rootDir: path,
      activate: true,
      deps: fakeDeps,
    }).status, "applied");
    const sourcePath = join(path, "pipeline.user.yaml");
    const seededSource = readFileSync(sourcePath, "utf8");
    const source = seededSource
      .replace('  default: "codex"\n', '  default: "claude"\n')
      .replace('  enabled:\n    - "codex"\n', '  enabled:\n    - "claude"\n    - "codex"\n');
    assert.notEqual(source, seededSource, "fixture must explicitly add Claude before selecting it as the default");
    assert.deepEqual(parseYaml(source).runners, { enabled: ["claude", "codex"], default: "claude" });
    writeFileSync(sourcePath, source);
    captureFirstRestartFixtureInput(path, fakeDeps);
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(inspected.status, "runtime-initialization-required");
    assert.equal(inspected.runtime.status, "missing");
    assert.equal(inspected.runner, "codex");
  } finally { dispose(path); }
});

test("an invalid generated manifest is never accepted as a current fresh authority", () => {
  const path = root();
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");
    writeFileSync(join(path, "project", "pipeline.yaml"), "not: a canonical pipeline manifest\n");
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(inspected.schema, "pipeline.project-onboarding.v4");
    assert.equal(inspected.status, "partial");
    assertDiagnostic(inspected, "manifest_invalid");
    assert.deepEqual(inspected.nextAction.argv, [
      ONBOARDING_SCRIPT,
      "plan-manifest-repair",
      "--root",
      path,
          "--runner",
      "codex",
    ]);
    const disposition = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    assert.equal(disposition.status, "unrepairable");
    assertDiagnostic(disposition, "canonical_manifest_requires_owner_repair");
  } finally { dispose(path); }
});

// Backlog: a-schema-less-project-pipeline-yaml-has-no-known-repair-path. loadManifest()'s
// own unit-level self-heal coverage lives here (project-onboarding-v3.test.mjs, already
// registered in harness/scripts/verify.mjs) rather than a new, separately-registered test
// file, since manifest.mjs otherwise has zero dedicated test coverage of its own.
test("validateManifest offers a repair for a schema-less-but-otherwise-valid manifest, and self-heals only when asked", () => {
  const schemaLess = { language: { human_facing: "en" }, modelRouting: { legacy: { model: "legacy", effort: "low" } } };

  const surfaced = validateManifest(schemaLess);
  assert.equal(surfaced.status, "invalid");
  assert.equal(surfaced.errors.some((e) => e.path === "schema"), true);
  assert.equal(surfaced.repair?.available, true);
  assert.equal(surfaced.repair.kind, "missing-schema-field");
  assert.equal(surfaced.repair.normalizedManifest.schema, "pipeline.manifest.v0");
  assert.equal(surfaced.repair.normalizedManifest.language.human_facing, "en");
  // Read-only offer: the object passed in is never mutated in place.
  assert.equal(Object.hasOwn(schemaLess, "schema"), false);

  const healed = validateManifest(schemaLess, { selfHeal: true });
  assert.equal(healed.status, "ok");
  assert.equal(healed.manifest.schema, "pipeline.manifest.v0");
  assert.equal(healed.errors.length, 0);
  assert.equal(healed.warnings.some((w) => typeof w === "string" && w.includes("schema")), true);
  assert.equal(healed.repair.available, true);
});

test("validateManifest never offers a repair when a second, unrelated defect survives adding schema", () => {
  const result = validateManifest({ not: "a canonical pipeline manifest" });
  assert.equal(result.status, "invalid");
  assert.equal(result.repair, undefined);

  const healedAttempt = validateManifest({ not: "a canonical pipeline manifest" }, { selfHeal: true });
  assert.equal(healedAttempt.status, "invalid");
  assert.equal(healedAttempt.repair, undefined);
});

test("loadManifest offers the same repair from an on-disk schema-less file, and plan-manifest-repair surfaces it instead of the generic dead end", () => {
  const path = root();
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");

    // Exactly the real generator's own output, minus its schema line -- the same class of
    // file the backlog item's traced repair chain produces (a byte-preserved legacy file
    // that never had `schema:` copied verbatim into project/pipeline.yaml).
    const schemaLessBytes = freshManifestBytes().replace("schema: pipeline.manifest.v0\n", "");
    assert.equal(schemaLessBytes.includes("schema:"), false);
    writeFileSync(join(path, "project", "pipeline.yaml"), schemaLessBytes);

    const readback = loadManifest(path, { manifestRelPath: join("project", "pipeline.yaml") });
    assert.equal(readback.status, "invalid");
    assert.equal(readback.repair?.available, true);

    const healed = loadManifest(path, { manifestRelPath: join("project", "pipeline.yaml"), selfHeal: true });
    assert.equal(healed.status, "ok");
    assert.equal(healed.manifest.schema, "pipeline.manifest.v0");

    const disposition = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    assert.equal(disposition.status, "unrepairable");
    assertDiagnostic(disposition, "canonical_manifest_schema_missing_repairable");
  } finally { dispose(path); }
});

test("manifest-only repair is source/preimage/plan bound, confirmed, and read back", () => {
  const path = root();
  try {
    initializeRuntimeProjectionRoot(path);
    const manifestPath = join(path, ".claude", "pipeline.yaml");
    unlinkSync(manifestPath);
    const invalid = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(invalid.status, "runtime-initialization-required");

    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    assert.equal(plan.target.path, ".claude/pipeline.yaml");
    assert.equal(plan.target.preservation, "absent-target-only");
    assert.match(plan.planSha256, /^[a-f0-9]{64}$/u);
    assert.equal(plan.applyAction.mutation, true);
    assert.equal(plan.applyAction.requiresConfirmation, true);
    assert.deepEqual(plan.applyAction.argv, [
      ONBOARDING_SCRIPT,
      "apply-manifest-repair",
      "--root",
      path,
      "--plan-sha256",
      plan.planSha256,
      "--activate",
    ]);

    const wrong = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: "0".repeat(64),
      activate: true,
      deps: fakeDeps,
    });
    assert.equal(wrong.status, "runtime-initialization-required");
    assert.equal(existsSync(manifestPath), false);

    writeFileSync(manifestPath, "foreign: manifest bytes\n");
    const drifted = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: plan.planSha256,
      activate: true,
      deps: fakeDeps,
    });
    assert.equal(drifted.status, "partial");
    assert.equal(readFileSync(manifestPath, "utf8"), "foreign: manifest bytes\n");
    unlinkSync(manifestPath);

    const repaired = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: plan.planSha256,
      activate: true,
      deps: fakeDeps,
    });
    assert.equal(repaired.status, "intake-design-questions-required");
    assert.equal(readFileSync(manifestPath, "utf8").includes("human_facing: en"), true);
  } finally { dispose(path); }
});

test("manifest repair never claims ready when post-publication durability is unavailable", () => {
  const path = root();
  try {
    initializeRuntimeProjectionRoot(path);
    unlinkSync(join(path, ".claude", "pipeline.yaml"));
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    const result = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: plan.planSha256,
      activate: true,
      deps: {
        ...fakeDeps,
        fsyncDirectory() { throw new Error("synthetic durability failure"); },
      },
    });
    assert.equal(result.status, "partial");
    assertDiagnostic(result, "manifest_repair_durability_unavailable");
    assert.equal(existsSync(join(path, ".claude", "pipeline.yaml")), true);
  } finally { dispose(path); }
});

test("manifest repair rejects non-UTF-8 unowned bytes without rewriting them", () => {
  const path = root();
  try {
    initializeRuntimeProjectionRoot(path);
    const manifestPath = join(path, ".claude", "pipeline.yaml");
    const original = Buffer.concat([
      readFileSync(manifestPath),
      Buffer.from("# invalid-unowned-byte: ", "utf8"),
      Buffer.from([0xff]),
      Buffer.from("\n", "utf8"),
    ]);
    writeFileSync(manifestPath, original);
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    assert.equal(plan.status, "unrepairable");
    assertDiagnostic(plan, "manifest_unowned_bytes_unpreservable");
    assert.equal(readFileSync(manifestPath).compare(original), 0);
  } finally { dispose(path); }
});

test("manifest repair rejects source drift before publication and leaves the manifest absent", () => {
  const path = root();
  try {
    initializeRuntimeProjectionRoot(path);
    const manifestPath = join(path, ".claude", "pipeline.yaml");
    const sourcePath = join(path, "pipeline.user.yaml");
    unlinkSync(manifestPath);
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    let injected = false;
    const result = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: plan.planSha256,
      activate: true,
      deps: {
        ...fakeDeps,
        openSync(target, ...args) {
          const fd = openSync(target, ...args);
          if (!injected && String(target).includes(".pipeline-manifest-repair-")) {
            injected = true;
            writeFileSync(sourcePath, `${readFileSync(sourcePath, "utf8")}# concurrent source drift\n`);
          }
          return fd;
        },
      },
    });
    assert.equal(result.status, "runtime-initialization-required");
    assert.equal(existsSync(manifestPath), false);
    assert.equal(injected, true);
  } finally { dispose(path); }
});

test("manifest repair stays inside its pinned parent when the pathname becomes a symlink", () => {
  const path = root();
  const outside = root();
  try {
    initializeRuntimeProjectionRoot(path);
    const parent = join(path, ".claude");
    const displaced = join(path, ".claude-displaced");
    unlinkSync(join(parent, "pipeline.yaml"));
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    let injected = false;
    const result = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: plan.planSha256,
      activate: true,
      deps: {
        ...fakeDeps,
        linkSync(source, target) {
          if (!injected && String(source).includes(".pipeline-manifest-repair-")) {
            injected = true;
            renameSync(parent, displaced);
            symlinkSync(outside, parent, "dir");
          }
          linkSync(source, target);
        },
      },
    });
    assert.equal(result.status, "partial");
    assertDiagnostic(result, "manifest_repair_parent_changed_after_commit");
    assert.equal(injected, true);
    assert.equal(existsSync(join(outside, "pipeline.yaml")), false);
    assert.equal(existsSync(join(displaced, "pipeline.yaml")), false);
    assert.equal(readdirSync(displaced).some((name) => name.startsWith(".pipeline-manifest-repair-quarantine-")), true);
  } finally { dispose(path); dispose(outside); }
});

test("manifest repair quarantines a publication-boundary source race", () => {
  const path = root();
  try {
    initializeRuntimeProjectionRoot(path);
    const manifestPath = join(path, ".claude", "pipeline.yaml");
    const sourcePath = join(path, "pipeline.user.yaml");
    unlinkSync(manifestPath);
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    let injected = false;
    const result = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: plan.planSha256,
      activate: true,
      deps: {
        ...fakeDeps,
        linkSync(source, target) {
          linkSync(source, target);
          if (!injected && String(source).includes(".pipeline-manifest-repair-")) {
            injected = true;
            writeFileSync(sourcePath, `${readFileSync(sourcePath, "utf8")}# publication-boundary drift\n`);
          }
        },
      },
    });
    assert.equal(result.status, "partial");
    assertDiagnostic(result, "manifest_repair_source_changed_after_commit");
    assert.equal(injected, true);
    assert.equal(existsSync(manifestPath), false);
  } finally { dispose(path); }
});

test("manifest repair retains its publication binding through final durability readback", () => {
  const path = root();
  try {
    initializeRuntimeProjectionRoot(path);
    const manifestPath = join(path, ".claude", "pipeline.yaml");
    const sourcePath = join(path, "pipeline.user.yaml");
    unlinkSync(manifestPath);
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    let syncs = 0;
    const result = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: plan.planSha256,
      activate: true,
      deps: {
        ...fakeDeps,
        fsyncDirectory() {
          syncs += 1;
          if (syncs === 2) {
            writeFileSync(sourcePath, `${readFileSync(sourcePath, "utf8")}# final-readback drift\n`);
          }
        },
      },
    });
    assert.equal(result.status, "partial");
    assertDiagnostic(result, "manifest_repair_source_changed_after_commit");
    assert.equal(syncs, 2);
    assert.equal(existsSync(manifestPath), false);
  } finally { dispose(path); }
});

test("manifest repair atomically preserves a target that appears at publication", () => {
  const path = root();
  try {
    initializeRuntimeProjectionRoot(path);
    const manifestPath = join(path, ".claude", "pipeline.yaml");
    unlinkSync(manifestPath);
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    let injected = false;
    const result = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: plan.planSha256,
      activate: true,
      deps: {
        ...fakeDeps,
        linkSync(source, target) {
          if (!injected && String(target).endsWith("/pipeline.yaml")) {
            injected = true;
            writeFileSync(manifestPath, "foreign: publication race\n", { flag: "wx" });
          }
          linkSync(source, target);
        },
      },
    });
    assert.equal(result.status, "partial");
    assert.equal(injected, true);
    assert.equal(readFileSync(manifestPath, "utf8"), "foreign: publication race\n");
  } finally { dispose(path); }
});

test("manifest repair never quarantines a foreign post-publication target", () => {
  const path = root();
  try {
    initializeRuntimeProjectionRoot(path);
    const manifestPath = join(path, ".claude", "pipeline.yaml");
    unlinkSync(manifestPath);
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    let injected = false;
    const result = applyProjectOnboardingManifestRepairV4({ runner: "codex",
      rootDir: path,
      planSha256: plan.planSha256,
      activate: true,
      deps: {
        ...fakeDeps,
        linkSync(source, target) {
          linkSync(source, target);
          if (!injected && String(target).endsWith("/pipeline.yaml")) {
            injected = true;
            unlinkSync(target);
            writeFileSync(manifestPath, "foreign: post-publication swap\n", { flag: "wx" });
          }
        },
      },
    });
    assert.equal(result.status, "partial");
    assertDiagnostic(result, "manifest_repair_rollback_incomplete");
    assert.equal(injected, true);
    assert.equal(readFileSync(manifestPath, "utf8"), "foreign: post-publication swap\n");
    assert.equal(
      readdirSync(join(path, ".claude")).some((name) => name.startsWith(".pipeline-manifest-repair-quarantine-")),
      false,
    );
  } finally { dispose(path); }
});

test("source recovery planner distinguishes invalid authority and unsupported runner transitions", () => {
  const invalid = root(); const unsupported = root();
  try {
    writeFileSync(join(invalid, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
    const observedInvalid = inspectProjectOnboardingV3({ runner: "codex", rootDir: invalid, deps: fakeDeps });
    assert.equal(observedInvalid.status, "invalid");
    assert.deepEqual(observedInvalid.nextAction.argv, [
      ONBOARDING_SCRIPT,
      "plan-source-recovery",
      "--root",
      invalid,
          "--runner",
      "codex",
    ]);
    const invalidPlan = planProjectOnboardingSourceRecoveryV4({ rootDir: invalid, deps: fakeDeps });
    assert.equal(invalidPlan.status, "unrepairable");
    assert.equal(invalidPlan.category, "invalid-authority");
    assertDiagnostic(invalidPlan, "source_authority_unrepairable", ["repairCommand", "underlyingDiagnostics"]);
    // NVA-RECOVERYDEADEND-1: this is the exact live incident -- `invalid`'s
    // pipeline.user.yaml is v3-valid at the top level (recognized schema) but
    // fails a nested constraint, and the diagnostic this produces must not
    // point back at plan-source-recovery (its own single caller); it must
    // instead surface the real validation reason so a reader is not sent in
    // a circle.
    assertNoAutomatedRepairRoute(invalidPlan.diagnostics[0].repairCommand);
    // This diagnostic's own guidance must not point back at
    // plan-source-recovery -- its own single caller (background fact in the
    // briefing) -- unlike the unsupported-runner-transition guidance checked
    // a few lines below, which legitimately names it as a valid next step
    // once a human has externally fixed a *different* problem.
    assert.doesNotMatch(invalidPlan.diagnostics[0].repairCommand.guidance, /\bplan-source-recovery\b/u);
    assertUnderlyingDiagnostics(invalidPlan.diagnostics[0].underlyingDiagnostics);

    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: unsupported, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, { rootDir: unsupported, activate: true, deps: fakeDeps }).status, "applied");
    const sourcePath = join(unsupported, "pipeline.user.yaml");
    const seededSource = readFileSync(sourcePath, "utf8");
    const source = seededSource
      .replace('  default: "codex"\n', '  default: "claude"\n')
      .replace('  enabled:\n    - "codex"\n', '  enabled:\n    - "claude"\n    - "codex"\n');
    assert.notEqual(source, seededSource, "fixture must explicitly enable Claude before selecting it as the default");
    assert.deepEqual(parseYaml(source).runners, { enabled: ["claude", "codex"], default: "claude" });
    writeFileSync(sourcePath, source);
    captureFirstRestartFixtureInput(unsupported, fakeDeps);
    const observedUnsupported = inspectProjectOnboardingV3({ runner: "codex", rootDir: unsupported, deps: fakeDeps });
    assert.equal(observedUnsupported.status, "runtime-initialization-required");
    const unsupportedPlan = planProjectOnboardingSourceRecoveryV4({ rootDir: unsupported, deps: fakeDeps });
    assert.equal(unsupportedPlan.status, "unrepairable");
    assert.equal(unsupportedPlan.category, "unsupported-source-transition");
    assertDiagnostic(unsupportedPlan, "source_runner_transition_unsupported", ["repairCommand"]);
    // NVA-SOURCERECOVERY-1: this planner explicitly refuses to rewrite the
    // runner allowlist itself, so no plan-source-recovery command can help --
    // the typed "no automated route" shape must say so, not point in a circle.
    assertNoAutomatedRepairRoute(unsupportedPlan.diagnostics[0].repairCommand);
  } finally { dispose(invalid); dispose(unsupported); }
});

test("manifest repair admits a Claude-default, Claude-invoked V3 source (NVA-MANIFESTRUNNER-1)", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);
    unlinkSync(join(path, ".claude", "pipeline.yaml"));
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "claude" });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
  } finally { dispose(path); }
});

test("source recovery planner admits a Claude-default, Claude-invoked current V3 source (NVA-MANIFESTRUNNER-1)", () => {
  const path = root();
  try {
    const seed = planProjectOnboardingV3({ runner: "claude", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");
    const plan = planProjectOnboardingSourceRecoveryV4({ rootDir: path, deps: fakeDeps, runner: "claude" });
    // Before the fix, `selectedRunnerIsCodex` unconditionally flagged this
    // source as unsupported (it required `default === "codex"`), even though
    // the source is genuinely current for the invoking Claude session.
    assert.equal(plan.status, "unrepairable");
    assert.equal(plan.category, "current-authority");
    assertDiagnostic(plan, "source_is_current", ["repairCommand"]);
    // NVA-SOURCERECOVERY-1: the source itself is fine here -- this planner is
    // not the controlling issue, so it must say plainly that no
    // plan-source-recovery command is the fix, not hand back a dead command.
    assertNoAutomatedRepairRoute(plan.diagnostics[0].repairCommand);
  } finally { dispose(path); }
});

test("NVA-SOURCERECOVERY-1: the recoverable source-recovery paths are unchanged by the repairCommand fix", () => {
  const legacy = root();
  try {
    writeFileSync(join(legacy, "pipeline.user.yaml"), yaml(v0Source()));
    const plan = planProjectOnboardingSourceRecoveryV4({ runner: "codex", rootDir: legacy, deps: fakeDeps });
    assert.equal(plan.status, "recoverable");
    assert.equal(plan.category, "unsupported-source-transition");
    assert.equal(plan.nextAction?.mutation, false);
    assertDiagnostic(plan, "legacy_source_transition_required");
  } finally { dispose(legacy); }
});

test("owned runtime drift and invalid V3 sources stay in closed lifecycle classifications", () => {
  const drifted = root(); const invalid = root();
  try {
    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: drifted, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, { rootDir: drifted, activate: true, deps: fakeDeps }).status, "applied");
    captureFirstRestartFixtureInput(drifted, fakeDeps);
    const runtime = planProjectOnboardingLifecycleV4({ runner: "codex", rootDir: drifted, deps: fakeDeps, operation: "runtime" });
    const runtimeDigest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
    assert.equal(applyProjectOnboardingLifecycleV4({ runner: "codex", rootDir: drifted, deps: fakeDeps, operation: "runtime", planSha256: runtimeDigest, activate: true }).status, "restart-required");
    const implementor = join(drifted, ".codex", "agents", "implementor.toml");
    writeFileSync(implementor, readFileSync(implementor, "utf8").replace(/^model = ".*"$/mu, "model = \"drifted\""));
    const observedDrift = inspectProjectOnboardingV3({ runner: "codex", rootDir: drifted, deps: fakeDeps });
    assert.equal(observedDrift.status, "projection-drift");
    assert.equal(observedDrift.runtime.status, "projection-drift");
    assertDiagnostic(observedDrift, "projection_drift");
    assertSingleLineAction(observedDrift.nextAction, {
      kind: "command",
      executable: "node",
      argv: [ONBOARDING_SCRIPT, "plan-repair", "--root", drifted, "--runner", "codex"],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.project-onboarding.v4",
        statuses: ["projection-drift"],
      },
    });

    writeFileSync(join(invalid, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
    const observedInvalid = inspectProjectOnboardingV3({ runner: "codex", rootDir: invalid, deps: fakeDeps });
    assert.equal(observedInvalid.status, "invalid");
    assert.equal(observedInvalid.runner, null);
    assert.equal(observedInvalid.diagnostics[0].code, "source_invalid");
    assert.equal(observedInvalid.nextAction.argv[1], "plan-source-recovery");
  } finally { dispose(drifted); dispose(invalid); }
});

test("H3 recovery planners are typed, read-only, and closed on invalid source evidence", () => {
  const path = root();
  try {
    const before = readdirSync(path);
    const source = planProjectOnboardingSourceRecovery({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(source.schema, "pipeline.project-onboarding-source-recovery.v1");
    assert.equal(source.status, "unrepairable");
    assert.equal(source.category, "invalid-authority");
    assert.equal(source.nextAction, null);
    const manifest = planProjectOnboardingManifestRepair({ rootDir: path, deps: fakeDeps });
    assert.equal(manifest.schema, "pipeline.project-onboarding-manifest-repair-plan.v1");
    assert.equal(manifest.status, "unrepairable");
    assert.deepEqual(readdirSync(path), before);
  } finally { dispose(path); }
});

test("H3 manifest repair uses a real V3 authority fixture and returns ready readback", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path, fakeDeps);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path, "H3 manifest repair ready readback", fakeDeps);
    const ready = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps, intent: "bootstrap" });
    assert.equal(ready.status, "ready");
    unlinkSync(join(path, ".claude", "pipeline.yaml"));
    const before = names(path);
    const plan = planProjectOnboardingManifestRepair({ rootDir: path, deps: fakeDeps });
    assert.equal(plan.status, "ready");
    assert.deepEqual(names(path), before);
    const repeat = planProjectOnboardingManifestRepair({ rootDir: path, deps: fakeDeps });
    assert.equal(repeat.planSha256, plan.planSha256);
    const applied = applyProjectOnboardingManifestRepair({ runner: "codex", rootDir: path, planSha256: plan.planSha256, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "ready", JSON.stringify(applied));
    assert.equal(applied.readback.status, "ready");
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps, intent: "bootstrap" }).status, "ready");
  } finally { dispose(path); }
});

function readyManifestFixture() {
  const path = root();
  const barrier = initializeRestartRequiredRoot(path, fakeDeps);
  clearRuntimeBarrier(path, barrier);
  completeKickoff(path, "H3 manifest repair authority", fakeDeps);
  unlinkSync(join(path, ".claude", "pipeline.yaml"));
  return path;
}

test("H3 manifest repair rejects wrong digest and missing activation without writes", () => {
  const path = readyManifestFixture();
  try {
    const plan = planProjectOnboardingManifestRepair({ rootDir: path, deps: fakeDeps });
    const before = names(path);
    assert.equal(applyProjectOnboardingManifestRepair({ runner: "codex", rootDir: path, planSha256: "0".repeat(64), activate: true, deps: fakeDeps }).status, "invalid-plan");
    assert.equal(applyProjectOnboardingManifestRepair({ runner: "codex", rootDir: path, planSha256: plan.planSha256, activate: false, deps: fakeDeps }).status, "activation-required");
    assert.deepEqual(names(path), before);
  } finally { dispose(path); }
});

test("H3 manifest repair rejects source drift without publishing absent target", () => {
  const drift = readyManifestFixture();
  try {
    const plan = planProjectOnboardingManifestRepair({ rootDir: drift, deps: fakeDeps });
    writeFileSync(join(drift, "pipeline.user.yaml"), `${readFileSync(join(drift, "pipeline.user.yaml"), "utf8")}\n# drift\n`);
    const result = applyProjectOnboardingManifestRepair({ runner: "codex", rootDir: drift, planSha256: plan.planSha256, activate: true, deps: fakeDeps });
    assert.equal(result.status, "invalid-plan");
    assert.equal(existsSync(join(drift, ".claude", "pipeline.yaml")), false);
  } finally { dispose(drift); }
});
for (const kind of ["file", "symlink", "hardlink"]) {
  test("H3 manifest repair rejects target appearance race: " + kind, () => {
    const path = readyManifestFixture();
    try {
      const plan = planProjectOnboardingManifestRepair({ rootDir: path, deps: fakeDeps });
      const target = join(path, ".claude", "pipeline.yaml");
      if (kind === "file") writeFileSync(target, "foreign\n");
      else if (kind === "symlink") symlinkSync(join(path, "pipeline.user.yaml"), target);
      else linkSync(join(path, "pipeline.user.yaml"), target);
      const result = applyProjectOnboardingManifestRepair({ runner: "codex", rootDir: path, planSha256: plan.planSha256, activate: true, deps: fakeDeps });
      assert.equal(result.status, "invalid-plan");
      assert.equal(lstatSync(target).isSymbolicLink(), kind === "symlink");
    } finally { dispose(path); }
  });
}

test("H3 manifest repair rolls back owned output on fsync failure", () => {
  const fsyncRoot = readyManifestFixture();
  try {
    const plan = planProjectOnboardingManifestRepair({ rootDir: fsyncRoot, deps: fakeDeps });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    const failing = { ...fakeDeps, fsyncSync() { throw new Error("injected fsync failure"); } };
    const result = applyProjectOnboardingManifestRepair({ runner: "codex", rootDir: fsyncRoot, planSha256: plan.planSha256, activate: true, deps: failing });
    assert.equal(result.status, "rolled-back", JSON.stringify({
      result,
      planned: plan,
      replanned: planProjectOnboardingManifestRepair({ rootDir: fsyncRoot, deps: failing }),
    }));
    assert.equal(existsSync(join(fsyncRoot, ".claude", "pipeline.yaml")), false);
  } finally { dispose(fsyncRoot); }
});
test("H3 manifest repair rolls back owned output on publication race", () => {
  const raceRoot = readyManifestFixture();
  try {
    const plan = planProjectOnboardingManifestRepair({ rootDir: raceRoot, deps: fakeDeps });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    const nativeLink = linkSync; const nativeLstat = lstatSync; let linked = false; let swapped = false;
    const target = join(raceRoot, ".claude", "pipeline.yaml");
    const race = {
      ...fakeDeps,
      linkSync(temp, destination) { nativeLink(temp, destination); linked = true; },
      lstatSync(candidate) {
        const info = nativeLstat(candidate);
        if (linked && !swapped && candidate === target) {
          swapped = true;
          unlinkSync(candidate);
          writeFileSync(candidate, "foreign publication\n");
        }
        return info;
      },
    };
    const result = applyProjectOnboardingManifestRepair({ runner: "codex", rootDir: raceRoot, planSha256: plan.planSha256, activate: true, deps: race });
    assert.equal(result.status, "rolled-back", JSON.stringify({
      result,
      planned: plan,
      replanned: planProjectOnboardingManifestRepair({ rootDir: raceRoot, deps: race }),
    }));
    assert.equal(readFileSync(join(raceRoot, ".claude", "pipeline.yaml"), "utf8"), "foreign publication\n");
  } finally { dispose(raceRoot); }
});

// NVA-B-CIGREEN-1 regression. The publication race above is only detectable by
// `{dev, ino}` while the replacement file happens to get a DIFFERENT inode
// number. On tmpfs it always does (inode numbers come from a monotonic
// counter), on ext4 it commonly does not (the lowest free inode in the block
// group is reallocated immediately) -- which is why the test above passed on a
// tmpfs `/tmp` and failed on the CI runner with `ENOENT` on its own closing
// read: the rollback had deleted the foreign file. This test removes the
// filesystem from the question by injecting the reuse: the replacement is
// reported under the published file's inode number, so the identity check
// necessarily matches and ownership has to be decided on something else.
test("H3 manifest repair preserves foreign content when the published inode number is reused", () => {
  const reuseRoot = readyManifestFixture();
  try {
    const plan = planProjectOnboardingManifestRepair({ rootDir: reuseRoot, deps: fakeDeps });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    const nativeLink = linkSync; const nativeLstat = lstatSync;
    const target = join(reuseRoot, ".claude", "pipeline.yaml");
    let linked = false; let swapped = false; let publishedIno = null;
    const reuse = {
      ...fakeDeps,
      linkSync(temp, destination) { nativeLink(temp, destination); linked = true; },
      lstatSync(candidate) {
        const info = nativeLstat(candidate);
        if (!linked || candidate !== target) return info;
        if (!swapped) {
          swapped = true; publishedIno = info.ino;
          unlinkSync(candidate);
          writeFileSync(candidate, "foreign publication\n");
          return info;
        }
        return {
          dev: info.dev, ino: publishedIno, nlink: info.nlink, mode: info.mode, size: info.size,
          isSymbolicLink: () => info.isSymbolicLink(),
          isFile: () => info.isFile(),
          isDirectory: () => info.isDirectory(),
        };
      },
    };
    const result = applyProjectOnboardingManifestRepair({ runner: "codex", rootDir: reuseRoot, planSha256: plan.planSha256, activate: true, deps: reuse });
    assert.equal(swapped, true);
    assert.equal(result.status, "rolled-back", JSON.stringify(result));
    assert.equal(readFileSync(target, "utf8"), "foreign publication\n");
  } finally { dispose(reuseRoot); }
});

test("H3 manifest repair fails closed on V4 readback failure", () => {
  const path = readyManifestFixture();
  try {
    const plan = planProjectOnboardingManifestRepair({ rootDir: path, deps: fakeDeps });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    const failingReadback = { ...fakeDeps, inspectProjectOnboardingV3() { return { status: "partial", diagnostics: [] }; } };
    const result = applyProjectOnboardingManifestRepair({ runner: "codex", rootDir: path, planSha256: plan.planSha256, activate: true, deps: failingReadback });
    assert.equal(result.status, "rolled-back", JSON.stringify({
      result,
      planned: plan,
      replanned: planProjectOnboardingManifestRepair({ rootDir: path, deps: failingReadback }),
    }));
    assert.equal(existsSync(join(path, ".claude", "pipeline.yaml")), false);
  } finally { dispose(path); }
});
test("H3 manifest repair fails closed on physical-root symlink", () => {
  const real = readyManifestFixture(); const link = `${real}-link`;
  try {
    symlinkSync(real, link);
    const result = planProjectOnboardingManifestRepair({ rootDir: link, deps: fakeDeps });
    assert.equal(result.status, "unrepairable");
  } finally { dispose(real); try { unlinkSync(link); } catch {} }
});

test("H3 source recovery exposes authentic invalid-authority category", () => {
  const invalid = root();
  try { assert.equal(planProjectOnboardingSourceRecovery({ runner: "codex", rootDir: invalid, deps: fakeDeps }).category, "invalid-authority"); } finally { dispose(invalid); }
});
test("H3 source recovery exposes authentic unsupported-source-transition category", () => {
  const unsupported = root();
  try {
    writeFileSync(join(unsupported, "pipeline.user.yaml"), yaml(v0Source()));
    assert.equal(planProjectOnboardingSourceRecovery({ runner: "codex", rootDir: unsupported, deps: fakeDeps }).category, "unsupported-source-transition");
  } finally { dispose(unsupported); }
});
test("H3 source recovery exposes authentic current-authority category", () => {
  const current = root();
  try {
    const barrier = initializeRestartRequiredRoot(current, fakeDeps); clearRuntimeBarrier(current, barrier); completeKickoff(current, "H3 current authority", fakeDeps);
    assert.equal(planProjectOnboardingSourceRecovery({ runner: "codex", rootDir: current, deps: fakeDeps }).category, "current-authority");
  } finally { dispose(current); }
});

test("H3 source recovery distinguishes stale generated projection", () => {
  const stale = root();
  try {
    const barrier = initializeRestartRequiredRoot(stale, fakeDeps);
    clearRuntimeBarrier(stale, barrier);
    completeKickoff(stale, "H3 stale projection authority", fakeDeps);
    unlinkSync(join(stale, ".claude", "pipeline.yaml"));
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: stale, deps: fakeDeps });
    assert.notEqual(inspected.status, "ready", JSON.stringify(inspected));
    const plan = planProjectOnboardingSourceRecovery({ runner: "codex", rootDir: stale, deps: fakeDeps });
    assert.equal(plan.category, "stale-generated-projection");
    assert.equal(plan.status, "ready");
    assert.equal(plan.nextAction?.mutation, false);
  } finally { dispose(stale); }
});
test("H3 source recovery distinguishes unavailable evidence", () => {
  const unavailable = root();
  try {
    const barrier = initializeRestartRequiredRoot(unavailable, fakeDeps);
    clearRuntimeBarrier(unavailable, barrier);
    completeKickoff(unavailable, "H3 unavailable evidence authority", fakeDeps);
    const unavailableDeps = {
      ...fakeDeps,
      classifyOnboardingContinuity: () => ({
        status: "damaged",
        stateSha256: null,
        handoverSha256: null,
        historySha256: null,
      }),
    };
    const inspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: unavailable, deps: unavailableDeps });
    assert.equal(inspected.status, "continuity-damaged", JSON.stringify(inspected));
    const plan = planProjectOnboardingSourceRecovery({ runner: "codex", rootDir: unavailable, deps: unavailableDeps });
    assert.equal(plan.category, "unavailable-evidence");
    assert.equal(plan.status, "unrepairable");
    assert.equal(plan.nextAction, null);
  } finally { dispose(unavailable); }
});

function remoteAdoptionGitFixture({ includesCodex = false, includesAgents = false, failUpstreamBind = false } = {}) {
  const oid = "a".repeat(40); const calls = [];
  const spawn = (command, args, options = {}) => {
    calls.push({ command, args: [...args], cwd: options.cwd });
    if (command !== "git") return { status: 1, stderr: "unexpected program" };
    const cwd = options.cwd;
    if (args[0] === "ls-remote") return { status: 0, stdout: `${oid}\trefs/heads/remote-adoption\n`, stderr: "" };
    if (args[0] === "init") {
      mkdirSync(join(cwd, ".git", "objects"), { recursive: true });
      mkdirSync(join(cwd, ".git", "refs"), { recursive: true });
      writeFileSync(join(cwd, ".git", "HEAD"), "ref: refs/heads/main\n");
      writeFileSync(join(cwd, ".git", "config"), "");
      return { status: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "remote" && args[1] === "add") {
      writeFileSync(join(cwd, ".git", "config"), `[remote \"origin\"]\n\turl = ${args[3]}\n`);
      return { status: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "fetch") {
      mkdirSync(join(cwd, ".git", "refs", "remotes", "origin"), { recursive: true });
      writeFileSync(join(cwd, ".git", "refs", "remotes", "origin", "remote-adoption"), `${oid}\n`);
      return { status: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "rev-parse" && args[1] === "--is-inside-work-tree") return { status: 0, stdout: "true\n", stderr: "" };
    if (args[0] === "rev-parse") return { status: 0, stdout: `${oid}\n`, stderr: "" };
    if (args[0] === "ls-tree") return { status: 0, stdout: includesCodex ? ".codex/config.toml\n" : includesAgents ? ".agents/implementor.toml\n" : "pipeline.user.yaml\n", stderr: "" };
    if (args[0] === "checkout") {
      mkdirSync(join(cwd, ".git", "refs", "heads"), { recursive: true });
      writeFileSync(join(cwd, ".git", "refs", "heads", "remote-adoption"), `${oid}\n`);
      writeFileSync(join(cwd, ".git", "HEAD"), "ref: refs/heads/remote-adoption\n");
      writeFileSync(join(cwd, "pipeline.user.yaml"), yaml(v0Source()));
      return { status: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "branch" && args[1] === "--set-upstream-to") {
      if (failUpstreamBind) return { status: 1, stderr: "injected upstream failure" };
      writeFileSync(join(cwd, ".git", "config"), `${readFileSync(join(cwd, ".git", "config"), "utf8")}[branch \"remote-adoption\"]\n\tremote = origin\n\tmerge = refs/heads/remote-adoption\n`);
      return { status: 0, stdout: "", stderr: "" };
    }
    return { status: 1, stderr: `unexpected git ${args.join(" ")}` };
  };
  return { oid, calls, spawn };
}

test("remote branch adoption plans read-only, preserves .codex, and advances only to the branch authority migration", () => {
  const target = root(); const fixture = remoteAdoptionGitFixture();
  try {
    mkdirSync(join(target, ".codex"));
    writeFileSync(join(target, ".codex", "control.toml"), "reserved = true\n");
    mkdirSync(join(target, ".agents"));
    writeFileSync(join(target, ".agents", "control.toml"), "reserved = true\n");
    const beforeCodex = lstatSync(join(target, ".codex"));
    const beforeAgents = lstatSync(join(target, ".agents"));
    const remoteDeps = { ...fakeDeps, spawnSync: fixture.spawn };
    const plan = planProjectRemoteAdoptionV4({
      rootDir: target, remote: "https://example.test/governed.git", ref: "refs/heads/remote-adoption", deps: remoteDeps,
    });
    assert.equal(plan.schema, "pipeline.project-onboarding-remote-adoption-plan.v1");
    assert.equal(plan.status, "ready");
    assert.deepEqual(names(target), [".agents", ".codex"], "planning must not seed or initialize the target");
    assert.equal(plan.authority.status, "deferred-until-exact-branch-checkout");
    assert.equal(plan.applyAction.mutation, true);
    assert.equal(plan.applyAction.requiresConfirmation, true);
    assert.equal(plan.applyAction.requiresHostBoundary, true);
    const applied = applyProjectRemoteAdoptionV4({ runner: "codex",
      rootDir: target, remote: "https://example.test/governed.git", ref: "refs/heads/remote-adoption",
      planSha256: plan.planSha256, activate: true, deps: remoteDeps,
    });
    assert.equal(applied.status, "migration-required", JSON.stringify(applied));
    assert.equal(readFileSync(join(target, ".git", "refs", "heads", "remote-adoption"), "utf8"), `${fixture.oid}\n`);
    assert.match(readFileSync(join(target, ".git", "config"), "utf8"), /remote = origin/u);
    assert.match(readFileSync(join(target, ".git", "config"), "utf8"), /merge = refs\/heads\/remote-adoption/u);
    const afterCodex = lstatSync(join(target, ".codex"));
    assert.equal(String(afterCodex.dev), String(beforeCodex.dev));
    assert.equal(String(afterCodex.ino), String(beforeCodex.ino));
    assert.equal(readFileSync(join(target, ".codex", "control.toml"), "utf8"), "reserved = true\n");
    const afterAgents = lstatSync(join(target, ".agents"));
    assert.equal(String(afterAgents.dev), String(beforeAgents.dev));
    assert.equal(String(afterAgents.ino), String(beforeAgents.ino));
    assert.equal(readFileSync(join(target, ".agents", "control.toml"), "utf8"), "reserved = true\n");
    assert.equal(existsSync(join(target, "project", "state.json")), false);
    assert.equal(existsSync(join(target, ".claude", "pipeline.json")), false);
  } finally { dispose(target); }
});

test("remote adoption rejects a remote .agents and preserves the target control mount", () => {
  const target = root(); const fixture = remoteAdoptionGitFixture({ includesAgents: true });
  try {
    mkdirSync(join(target, ".agents"));
    writeFileSync(join(target, ".agents", "control.toml"), "reserved = true\n");
    const before = lstatSync(join(target, ".agents"));
    const remoteDeps = { ...fakeDeps, spawnSync: fixture.spawn };
    const plan = planProjectRemoteAdoptionV4({
      rootDir: target, remote: "https://example.test/governed.git", ref: "refs/heads/remote-adoption", deps: remoteDeps,
    });
    const applied = applyProjectRemoteAdoptionV4({ runner: "codex",
      rootDir: target, remote: "https://example.test/governed.git", ref: "refs/heads/remote-adoption",
      planSha256: plan.planSha256, activate: true, deps: remoteDeps,
    });
    assert.equal(applied.status, "remote-adoption-rolled-back", JSON.stringify(applied));
    assert.deepEqual(names(target), [".agents"]);
    const after = lstatSync(join(target, ".agents"));
    assert.equal(String(after.dev), String(before.dev));
    assert.equal(String(after.ino), String(before.ino));
    assert.equal(readFileSync(join(target, ".agents", "control.toml"), "utf8"), "reserved = true\n");
  } finally { dispose(target); }
});

test("remote adoption rejects a remote .codex and rolls back only its owned Git transaction", () => {
  const target = root(); const fixture = remoteAdoptionGitFixture({ includesCodex: true });
  try {
    mkdirSync(join(target, ".codex"));
    writeFileSync(join(target, ".codex", "control.toml"), "reserved = true\n");
    const remoteDeps = { ...fakeDeps, spawnSync: fixture.spawn };
    const plan = planProjectRemoteAdoptionV4({
      rootDir: target, remote: "https://example.test/governed.git", ref: "refs/heads/remote-adoption", deps: remoteDeps,
    });
    const applied = applyProjectRemoteAdoptionV4({ runner: "codex",
      rootDir: target, remote: "https://example.test/governed.git", ref: "refs/heads/remote-adoption",
      planSha256: plan.planSha256, activate: true, deps: remoteDeps,
    });
    assert.equal(applied.status, "remote-adoption-rolled-back", JSON.stringify(applied));
    assert.deepEqual(names(target), [".codex"]);
    assert.equal(readFileSync(join(target, ".codex", "control.toml"), "utf8"), "reserved = true\n");
  } finally { dispose(target); }
});

test("remote adoption rolls back the checked-out branch when its owned upstream bind fails", () => {
  const target = root(); const fixture = remoteAdoptionGitFixture({ failUpstreamBind: true });
  try {
    mkdirSync(join(target, ".codex"));
    writeFileSync(join(target, ".codex", "control.toml"), "reserved = true\n");
    const remoteDeps = { ...fakeDeps, spawnSync: fixture.spawn };
    const plan = planProjectRemoteAdoptionV4({
      rootDir: target, remote: "https://example.test/governed.git", ref: "refs/heads/remote-adoption", deps: remoteDeps,
    });
    const applied = applyProjectRemoteAdoptionV4({ runner: "codex",
      rootDir: target, remote: "https://example.test/governed.git", ref: "refs/heads/remote-adoption",
      planSha256: plan.planSha256, activate: true, deps: remoteDeps,
    });
    assert.equal(applied.status, "remote-adoption-rolled-back", JSON.stringify(applied));
    assert.deepEqual(names(target), [".codex"]);
    assert.equal(existsSync(join(target, "pipeline.user.yaml")), false);
  } finally { dispose(target); }
});

test("remote adoption refuses a normal initialized Git repository before remote observation", () => {
  const target = root(); const fixture = remoteAdoptionGitFixture();
  try {
    mkdirSync(join(target, ".git", "objects"), { recursive: true });
    mkdirSync(join(target, ".git", "refs"), { recursive: true });
    writeFileSync(join(target, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(target, ".git", "config"), "");
    const planned = planProjectRemoteAdoptionV4({
      rootDir: target, remote: "https://example.test/governed.git", ref: "refs/heads/remote-adoption",
      deps: { ...fakeDeps, spawnSync: fixture.spawn },
    });
    assert.equal(planned.status, "target-not-fresh");
    assert.equal(planned.diagnostics[0]?.code, "git_control_not_host_reserved");
    assert.equal(fixture.calls.some(({ args }) => args[0] === "ls-remote"), false);
  } finally { dispose(target); }
});

test("partial authority planner requires an explicit V3 selection and hashes preserved user projections", () => {
  const path = root();
  try {
    mkdirSync(join(path, ".claude"));
    writeFileSync(join(path, ".claude", "pipeline.json"), '{"project":"legacy"}\n');
    mkdirSync(join(path, ".agents"));
    writeFileSync(join(path, ".agents", "AGENTS.md"), "user-owned\n");
    const missing = planProjectPartialAuthorityAdoption({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(missing.status, "selection-required");
    const planned = planProjectPartialAuthorityAdoption({ runner: "codex", rootDir: path, profile: "epic", source: "canonical-fresh-v3", deps: fakeDeps });
    assert.equal(planned.status, "ready");
    assert.match(planned.planSha256, /^[a-f0-9]{64}$/u);
    assert.deepEqual(planned.artifacts.map((entry) => entry.path), [".agents", ".claude"]);
    assert.equal(planned.mutation, false);
    // F1: this reconstruction route seeds the identical blocking `push` gate
    // chapter as the primary onboarding flow (freshGateChapter), so it must
    // also plan the matching proof policy -- otherwise a reconstructed
    // project's first `approve-push` refuses with
    // CRITICAL-PROOF-POLICY-KIND-REQUIRED, the exact defect this policy
    // exists to remove.
    assert.equal(planned.targets.some((target) => target.path === "project/critical-human-proof.json"), true,
      "the partial-authority plan must include the critical-human-proof policy target");
  } finally { dispose(path); }
});

test("partial authority apply creates only absent owned targets and preserves user projections", () => {
  const path = root();
  try {
    mkdirSync(join(path, ".claude"));
    writeFileSync(join(path, ".claude", "pipeline.json"), '{"project":"legacy"}\n');
    mkdirSync(join(path, ".agents"));
    writeFileSync(join(path, ".agents", "AGENTS.md"), "user-owned\n");
    mkdirSync(join(path, ".codex"));
    writeFileSync(join(path, ".codex", "hooks.json"), "user-owned\n");
    const plan = planProjectPartialAuthorityAdoption({ runner: "codex", rootDir: path, profile: "feature", source: "canonical-fresh-v3", deps: fakeDeps });
    const applied = applyProjectPartialAuthorityAdoption({ runner: "codex", rootDir: path, profile: "feature", source: "canonical-fresh-v3", planSha256: plan.planSha256, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied", JSON.stringify(applied));
    assert.equal(existsSync(join(path, "pipeline.user.yaml")), true);
    assert.equal(existsSync(join(path, ".claude", "pipeline.yaml")), true);
    assert.equal(existsSync(join(path, "project", "pipeline.yaml")), true);
    assert.equal(readFileSync(join(path, ".claude", "pipeline.json"), "utf8"), '{"project":"legacy"}\n');
    assert.equal(readFileSync(join(path, ".agents", "AGENTS.md"), "utf8"), "user-owned\n");
    assert.equal(readFileSync(join(path, ".codex", "hooks.json"), "utf8"), "user-owned\n");
    // F1: materialized by activation, not merely planned, and with the same
    // shape (`requiredKinds: ["push"]`) the primary onboarding route seeds --
    // this route seeds the identical blocking `push` gate chapter, so the
    // reconstructed project's first `approve-push` must not refuse with
    // CRITICAL-PROOF-POLICY-KIND-REQUIRED.
    const policyPath = join(path, "project", "critical-human-proof.json");
    assert.equal(existsSync(policyPath), true, "critical-human-proof.json must be materialized by partial-authority activation");
    const policy = JSON.parse(readFileSync(policyPath, "utf8"));
    assert.equal(policy.schema, "pipeline.critical-human-proof-policy.v1");
    assert.deepEqual(policy.requiredKinds, ["push"]);
  } finally { dispose(path); }
});

test("reinstall quarantines only current V3 authority and leaves legacy calibration intact", () => {
  const path = root();
  try {
    assert.equal(spawnSync("git", ["init", "--initial-branch=main"], { cwd: path }).status, 0);
    const realDeps = { ...fakeDeps, spawnSync };
    const portable = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: realDeps });
    assert.equal(applyProjectOnboardingV3(portable, { rootDir: path, activate: true, deps: realDeps }).status, "applied");
    captureFirstRestartFixtureInput(path, realDeps);
    const runtime = planProjectOnboardingLifecycleV4({ runner: "codex", rootDir: path, deps: realDeps, operation: "runtime" });
    const runtimeDigest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
    assert.equal(applyProjectOnboardingLifecycleV4({ runner: "codex", rootDir: path, deps: realDeps, operation: "runtime", planSha256: runtimeDigest, activate: true }).status, "restart-required");
    const legacy = readFileSync(join(path, ".claude", "pipeline.json"), "utf8");
    const plan = planProjectOnboardingReinstall({ rootDir: path, deps: realDeps });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    const applied = applyProjectOnboardingReinstall({ rootDir: path, planSha256: plan.planSha256, activate: true, deps: realDeps });
    assert.equal(applied.status, "applied", JSON.stringify(applied));
    assert.equal(existsSync(join(path, "pipeline.user.yaml")), false);
    assert.equal(existsSync(join(path, ".claude", "pipeline.yaml")), false);
    assert.equal(readFileSync(join(path, ".claude", "pipeline.json"), "utf8"), legacy);
    assert.equal(existsSync(join(path, ".git", "agent-pipeline", "reinstall-quarantine", plan.planSha256, "receipt.json")), true);
  } finally { dispose(path); }
});

test("resume hint is a post-seed, non-authoritative restart aid that fails open", () => {
  const path = root();
  const basis = { featureId: "kickoff-demo", planSha256: "a".repeat(64), specSha256: "b".repeat(64) };
  const context = {
    intent: "Build a two-level browser puzzle.",
    scope: ["Static browser game", "Two short puzzles"],
    constraints: ["No server or account", "Plugin installation is deferred"],
    questions: ["Should fog obscure part of level two?"],
  };
  try {
    assert.throws(() => captureResumeHint({ rootDir: path, context }), /RH-PROJECT-UNINITIALIZED/);
    mkdirSync(join(path, "project"));
    writeFileSync(join(path, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    const hint = captureResumeHint({ rootDir: path, context, basis, createdAt: "2026-08-01T12:00:00.000Z" });
    assert.equal(hint.nonAuthoritative, true);
    assert.equal(inspectResumeHint({ rootDir: path, basis, now: Date.parse("2026-08-02T12:00:00.000Z") }).status, "available");
    assert.equal(inspectResumeHint({ rootDir: path, basis: { ...basis, planSha256: "c".repeat(64) }, now: Date.parse("2026-08-02T12:00:00.000Z") }).status, "challenged-stale");
    writeFileSync(join(path, "project", "resume-hint.json"), "not json\n");
    assert.equal(inspectResumeHint({ rootDir: path, basis }).status, "ignored-invalid");
    assert.equal(discardResumeHint({ rootDir: path }).status, "discarded");
    assert.equal(discardResumeHint({ rootDir: path }).status, "absent");
    assert.throws(() => captureResumeHint({ rootDir: path, context: { ...context, intent: "User: paste every command" } }), /RH-SCHEMA/);
    assert.throws(() => captureResumeHint({ rootDir: path, context: { ...context, constraints: ["Use token sk-example"] } }), /RH-SCHEMA/);
    assert.throws(() => captureResumeHint({ rootDir: path, context: { ...context, scope: ["Open /home/operator/private"] } }), /RH-SCHEMA/);
    assert.throws(() => captureResumeHint({ rootDir: path, context: { ...context, scope: ["Review(/home/operator/private)"] } }), /RH-SCHEMA/);
    const awsLikeLongTermKeyId = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
    const awsLikeTemporaryKeyId = ["ASIA", "IOSFODNN7EXAMPLE"].join("");
    assert.throws(() => captureResumeHint({ rootDir: path, context: { ...context, constraints: [awsLikeLongTermKeyId] } }), /RH-SCHEMA/);
    assert.throws(() => captureResumeHint({ rootDir: path, context: { ...context, constraints: [awsLikeTemporaryKeyId] } }), /RH-SCHEMA/);
    assert.throws(() => captureResumeHint({ rootDir: path, context: { ...context, constraints: ["xASIAAAAAAAAAAAAAAAAA"] } }), /RH-SCHEMA/);
    assert.throws(() => captureResumeHint({ rootDir: path, context: { ...context, questions: ["Use Ab9Qx2Lm8Vw4Ze7Rt1Yu?"] } }), /RH-SCHEMA/);
    const helper = fileURLToPath(new URL("../scripts/resume-hint.mjs", import.meta.url));
    const cardPath = join(path, "resume-card.json");
    writeFileSync(cardPath, JSON.stringify(context));
    const captured = spawnSync(process.execPath, [helper, "capture", "--root", path, "--card-file", cardPath], { encoding: "utf8" });
    assert.equal(captured.status, 0, captured.stderr);
    writeFileSync(cardPath, JSON.stringify({ ...context, constraints: ["Bearer sk-secret"] }));
    const rejected = spawnSync(process.execPath, [helper, "capture", "--root", path, "--card-file", cardPath], { encoding: "utf8" });
    assert.equal(rejected.status, 2);
    assert.match(rejected.stderr, /RH-SCHEMA/);
    assert.equal(rejected.stderr.includes("sk-secret"), false);
  } finally { dispose(path); }
});

test("observation governance applies only to the Pipeline source checkout, never a fresh consumer", () => {
  const consumer = root();
  try {
    assert.deepEqual(inspectObservationGovernanceBootstrap({ rootDir: consumer }), {
      schema: "pipeline.observation-governance-bootstrap.v1", status: "not-applicable", sourceCheckout: false, checker: null,
    });
    const source = fileURLToPath(new URL("../../..", import.meta.url));
    const observed = inspectObservationGovernanceBootstrap({ rootDir: source });
    assert.equal(observed.status, "required");
    assert.equal(observed.sourceCheckout, true);
    const helper = fileURLToPath(new URL("../scripts/observation-governance-bootstrap.mjs", import.meta.url));
    const invoked = spawnSync(process.execPath, [helper, "--root", consumer], { encoding: "utf8" });
    assert.equal(invoked.status, 0, invoked.stderr);
    assert.equal(JSON.parse(invoked.stdout).status, "not-applicable");
  } finally { dispose(consumer); }
});

test("a freshly seeded project is honest about its authority tier, its verify contract and its gates", () => {
  const path = root();
  const legacyPath = root();
  try {
    const seed = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(seed, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");

    // (a) The seed lands in the neutral authority tier and NOT in the legacy
    // compatibility tier a brand-new repository has no history to migrate from.
    assert.equal(existsSync(join(path, "project", "pipeline.json")), true, "the seed writes the neutral calibration");
    assert.equal(existsSync(join(path, ".claude", "pipeline.json")), false, "the seed never writes calibration into the legacy compatibility tier");
    const authority = readProjectAuthority({ rootDir: path });
    assert.equal(authority.status, "ready");
    assert.equal(authority.source, "neutral");
    assert.equal(authority.calibration, "project/pipeline.json");
    assert.equal(authority.manifest, "project/pipeline.yaml");

    // (b) A project that already carries the legacy tier keeps resolving
    // exactly as before: this is a change to what is newly written, never a
    // migration of what exists.
    mkdirSync(join(legacyPath, ".claude"));
    writeFileSync(join(legacyPath, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(legacyPath, ".claude", "pipeline.json"), `${JSON.stringify({ project: "legacy", verify: "npm test" }, null, 2)}\n`);
    const legacyAuthority = readProjectAuthority({ rootDir: legacyPath });
    assert.equal(legacyAuthority.status, "ready");
    assert.equal(legacyAuthority.source, "legacy");
    assert.equal(legacyAuthority.calibration, ".claude/pipeline.json");
    assert.equal(JSON.parse(readFileSync(join(legacyPath, ".claude", "pipeline.json"), "utf8")).verify, "npm test");

    // (c) The project-specific command is absent until configured; this state is
    // explicit and leaves bounded checks to the shipped consumer baseline.
    const calibration = JSON.parse(readFileSync(join(path, "project", "pipeline.json"), "utf8"));
    assert.equal(calibration.verify, null);

    // (d) The seeded manifest carries a gate chapter, and it is a LIVE gate --
    // for the profile-neutral greenfield seed and for each of the three PO
    // profiles the kickoff flow collects.
    const seeded = parseYaml(readFileSync(join(path, "project", "pipeline.yaml"), "utf8"));
    assert.deepEqual(seeded.gates, {
      "dev-plan": { mode: "blocking", type: "human" },
      // The gate this test's own title claims: the calibration seeds
      // `gates.push: blocking`, so a manifest without a push chapter makes the
      // project DECLARE a gate that guard-push.mjs then never enforces (it reads
      // the manifest and exits 0 on an absent gate). That is what let a push
      // succeed unapproved in both 2026-08-09 greenfield runs. Seeded only once
      // the satisfying path was measured end to end -- see the chapter comment in
      // project-onboarding-v3.mjs and PUSHSEED-2 below.
      push: { mode: "blocking", type: "human" },
      // NVA-R33-SECGATEON (2026-08-29): same reasoning, same standard -- seeded only
      // once the satisfying path was measured end to end (see the dedicated
      // satisfying-path test below and the chapter comment in
      // project-onboarding-v3.mjs). `automated`, not `human`: there is no separate
      // approval step, only the scan itself.
      security: { mode: "blocking", type: "automated" },
    });
    for (const profile of ["epic", "feature", "mini"]) {
      for (const name of ["dev-plan", "push"]) {
        const gate = gateConfig(parseYaml(freshManifestBytes(profile)), name);
        assert.notEqual(gate, null, `${profile} seeds a ${name} gate`);
        assert.equal(gate.mode, "blocking", `${profile} seeds an ENFORCING ${name} gate`);
        assert.equal(gate.type, "human");
      }
      const securityGate = gateConfig(parseYaml(freshManifestBytes(profile)), "security");
      assert.notEqual(securityGate, null, `${profile} seeds a security gate`);
      assert.equal(securityGate.mode, "blocking", `${profile} seeds an ENFORCING security gate`);
      assert.equal(securityGate.type, "automated", `${profile} seeds an AUTOMATED security gate, not a human approval step`);
    }
    // The enforcing artifact names the command sequence out of its own refusal,
    // because the refusal reports the lifecycle state but not the whole path.
    const chapter = freshManifestBytes("feature");
    for (const command of ["submit-plan", "approve-plan", "set-phase --phase implementation",
      "verify-evidence-producer", "materialize-push-threat-model", "approve-push", "gates.push_approval",
      "security-scan"]) {
      assert.equal(chapter.includes(command), true, `the seeded gate names ${command}`);
    }
    // The calibration and the manifest must not disagree about the push gate:
    // the disagreement IS the defect, not a detail of it.
    const userIntent = readFileSync(join(path, "pipeline.user.yaml"), "utf8");
    assert.match(userIntent, /push: "?blocking"?/, "the calibration declares the push gate");
    assert.match(userIntent, /push_approval: "?signature"?/,
      "the calibration states how a human clears a push, so `chat` is discoverable without reading plugin source");
    // NVA-R33-SECGATEON: the calibration must not promise a gate nothing enforces, in
    // EITHER direction -- `warn` while the manifest carried none was the original
    // defect, and a calibration/manifest disagreement of any shape is the same defect
    // by construction. The prerequisites that used to make `blocking` unsatisfiable
    // (dirty-tree self-poisoning, three external scanners, a Pipeline-only license
    // allowlist path, gitleaks config resolution in an installed-plugin deployment)
    // are all closed -- see the seeding comment in project-onboarding-v3.mjs for the
    // full chain and the dedicated satisfying-path test below for the end-to-end proof.
    assert.match(userIntent, /security: "?blocking"?/,
      "the calibration declares the security gate live, matching the manifest chapter it now carries");
    const seededSecurityGate = gateConfig(parseYaml(freshManifestBytes()), "security");
    assert.notEqual(seededSecurityGate, null, "and the manifest must carry one too -- the two must agree");
    assert.equal(seededSecurityGate.mode, "blocking");

    // (e) guard-devplan.mjs no longer exits 0 by default, and no longer merely
    // reports: with the seeded gate chapter and an active feature whose design
    // was never approved, a write to a non-exempt implementation path is
    // REFUSED (exit 2, `blocking`). Exit 1 would leave the write to proceed,
    // which is the reported defect -- implementation beginning without the
    // human ever being asked. The satisfying path for this gate is measured
    // end to end by the dedicated test above; see the gate chapter comment in
    // project-onboarding-v3.mjs.
    writeFileSync(join(path, "project", "pipeline-state.json"), `${JSON.stringify({ activeFeature: { id: "F-001", planPath: "docs/plan.md" } }, null, 2)}\n`);
    const guard = spawnSync(process.execPath, [fileURLToPath(new URL("../hooks/guard-devplan.mjs", import.meta.url))], {
      cwd: path,
      encoding: "utf8",
      input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: "src/index.js" } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: path },
    });
    assert.equal(guard.status, 2, `the seeded dev-plan gate must refuse, not merely report: ${guard.stderr}`);
    assert.match(String(guard.stderr), /guard-devplan/);
  } finally { dispose(path); dispose(legacyPath); }
});

test("an ordinary consumer project's runtime initialization never seeds the private overlay's own calibration", () => {
  const path = root();
  try {
    // Full greenfield order: portable seed, then runtime initialization --
    // the exact sequence the defect this pins was found in.
    initializeRestartRequiredRoot(path);
    const legacyCalibrationPath = join(path, ".claude", "pipeline.json");
    assert.equal(existsSync(legacyCalibrationPath), true, "runtime initialization must seed the legacy compatibility calibration");
    const bytes = readFileSync(legacyCalibrationPath, "utf8");
    // Pin, both ways: neither the private overlay's project identity nor its
    // always-green verify command may reach an ordinary consumer project.
    assert.equal(bytes.includes("agent-pipeline-private-overlay"), false, "a consumer project must never carry the private overlay's project identity");
    const calibration = JSON.parse(bytes);
    assert.notEqual(calibration.project, "agent-pipeline-private-overlay");
    assert.equal(calibration.verify, null);
    // Both tiers of one fresh project must agree that no project-specific command
    // has been configured; the shipped baseline remains available independently.
    const neutralCalibration = JSON.parse(readFileSync(join(path, "project", "pipeline.json"), "utf8"));
    assert.equal(calibration.verify, neutralCalibration.verify);
  } finally { dispose(path); }
});

// Backlog: greenfield-onboarding-writes-mixed-authority-tiers. Both prior
// regressions above prove PIECES of this in isolation -- that the seeded
// legacy manifest/calibration are honest, and (in runner-profile-migration-
// v3.test.mjs) that the two manifest tiers are byte-identical. Neither one
// asks the actual question the backlog item raised: once a fresh greenfield
// onboarding has populated BOTH tiers with live files, does the authority
// RESOLVER still read it as one coherent authority, or does it fall into the
// `mixed` status the resolver is designed to reject (project-authority.mjs,
// `readLayer`/`classify`)? This exercises the exact real sequence (portable
// seed, then runtime initialization) and asks the resolver directly, instead
// of inferring an answer from what got written.
test("a fresh greenfield onboarding populates both manifest tiers without ever reaching a mixed authority status", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);

    // Enumerate exactly what runtime initialization left under .claude/: the
    // two dual-owned authority mirrors (manifest, calibration) plus Claude
    // Code's own settings file, which project-authority.mjs never tracks at
    // all -- never the lifecycle State or guard files onboarding does not own.
    const legacyManifestPath = join(path, ".claude", "pipeline.yaml");
    const legacyCalibrationPath = join(path, ".claude", "pipeline.json");
    assert.equal(existsSync(legacyManifestPath), true);
    assert.equal(existsSync(legacyCalibrationPath), true);
    assert.equal(existsSync(join(path, ".claude", "settings.json")), true);
    assert.equal(existsSync(join(path, ".claude", "pipeline-state.json")), false, "onboarding must never write legacy lifecycle State");
    assert.equal(existsSync(join(path, ".claude", "guard-config.json")), false, "onboarding must never write the legacy guard config");
    assert.equal(existsSync(join(path, ".claude", "guard-override.log.jsonl")), false, "onboarding must never write the legacy guard audit log");

    // Both dual-owned files are byte-identical across tiers, not merely
    // present at both -- the actual invariant commit 7a99a18 protects.
    assert.equal(readFileSync(legacyManifestPath, "utf8"), readFileSync(join(path, "project", "pipeline.yaml"), "utf8"));
    assert.equal(readFileSync(legacyCalibrationPath, "utf8"), readFileSync(join(path, "project", "pipeline.json"), "utf8"));

    // The question this test exists to answer: the resolver, not an inference
    // from what got written.
    const authority = readProjectAuthority({ rootDir: path });
    assert.equal(authority.status, "ready");
    assert.equal(authority.source, "neutral");
    assert.equal(authority.manifest, "project/pipeline.yaml");
    assert.equal(authority.calibration, "project/pipeline.json");
  } finally { dispose(path); }
});

// Wave 4 onboarding coordinator, step 6 (design SSa.4/SSa.5/SSe;
// NVA-W5-COORD-STEP6-1). The four cases below are this dispatch's own DoD:
// the three new v4Inspection statuses a genuinely fresh repository now
// settles into, plus the two regressions design SSe requires (a mid-kickoff
// repository and an already-ready repository both completely unaffected).

test("v4Inspection routes a genuinely fresh repository through the full intake coordinator lifecycle (intake-required -> intake-design-questions-required -> bootstrap-binding-required)", () => {
  const path = root();
  let stderr = "";
  // onboarding-continuity.mjs's intake-checkpoint functions read `deps.spawn`
  // (singular), not `deps.spawnSync` -- the convention every OTHER call in
  // this file's own fakeDeps object satisfies. Without it, `deps.spawn` is
  // undefined and falls back to the real spawnSync, which fails against this
  // fixture's fake (mkdirSync-only) `.git` directory. Both names point at the
  // same fakeGit, so every other simulated git behaviour stays identical.
  const intakeDeps = { ...fakeDeps, spawn: fakeGit };
  const invoke = (args) => {
    let output = "";
    stderr = "";
    const code = onboardingCli(args, {
      deps: intakeDeps,
      write: (chunk) => { output += chunk; },
      writeError: (chunk) => { stderr += chunk; },
    });
    return { code, result: output ? JSON.parse(output) : null };
  };
  try {
    const portable = planProjectOnboardingV3({rootDir: path, deps: fakeDeps, runner: "codex"});
    assert.equal(applyProjectOnboardingV3(portable, {rootDir: path, activate: true, deps: fakeDeps}).status, "applied");

    // Before the first runtime barrier there is no checkpoint: collect actual consent.
    const fresh = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(fresh.status, "intake-required");
    assert.equal(fresh.continuity.status, "absent-pristine");
    // G15 / D210 (restates: the first Codex step is a separate consent collect-input carrying the author inputs):
    // consent travels in the merged first-round ask and the primary step is the read-only inspect. The consent
    // command is that ask's precedingApplyAction: the Git author is collected by the same ask (its own initial
    // command applies it), the language shares the one <de|en> placeholder, and the argv shape is otherwise unchanged.
    assert.equal(fresh.nextAction.kind, "command");
    assert.deepEqual(fresh.nextAction.expected, { schema: "pipeline.project-onboarding.v4", statuses: ["intake-required"] });
    const mergedFresh = fresh.nextAction.pendingAsks.find((ask) => ask.precedingApplyAction !== undefined);
    assert.ok(mergedFresh.inputs.some((input) => input.name === "gitAuthorName"));
    assert.deepEqual(mergedFresh.precedingApplyAction.argv, [
      ONBOARDING_SCRIPT, "intake-consent-apply", "--root", path, "--granted",
      "--language", "<de|en>",
      "--profile", "<PO_INTAKE_PROFILE>",
      "--text-file", "scratch/onboarding-intake.txt", "--activate", "--runner", "codex",
    ]);
    assert.equal(mergedFresh.precedingApplyAction.argv.includes("--text"), false,
      "the multiline-safe returned action uses exactly one of --text/--text-file");
    assert.deepEqual(mergedFresh.precedingExistingFileApplyAction.argv, [
      ONBOARDING_SCRIPT, "intake-consent-apply", "--root", path, "--granted",
      "--language", "<de|en>", "--profile", "<PO_INTAKE_PROFILE>",
      "--text-file", "<existing-repository-file>", "--text-file-sha256", "<sha256-of-existing-file>",
      "--activate", "--runner", "codex",
    ]);

    // Consent recorded, no material captured yet: still intake-required, but
    // nextAction switches to intake-capture-apply.
    const consented = invoke(["intake-consent-apply", "--root", path, "--granted", "--language", "en", "--profile", "feature", "--activate", "--runner", "codex"]);
    assert.equal(consented.code, 0, stderr);
    const afterConsent = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(afterConsent.status, "intake-required");
    assert.equal(afterConsent.nextAction.kind, "collect-input");
    assert.equal(afterConsent.nextAction.input.name, "text");
    assert.deepEqual(afterConsent.nextAction.applyAction.argv, [
      ONBOARDING_SCRIPT, "intake-capture-apply", "--root", path,
      "--text-file", "scratch/onboarding-intake.txt", "--activate", "--runner", "codex",
    ]);
    assert.equal(afterConsent.nextAction.applyAction.argv.includes("--text"), false);
    assert.deepEqual(afterConsent.nextAction.existingFileApplyAction.argv, [
      ONBOARDING_SCRIPT, "intake-capture-apply", "--root", path,
      "--text-file", "<existing-repository-file>", "--text-file-sha256", "<sha256-of-existing-file>",
      "--activate", "--runner", "codex",
    ]);

    // First material chunk captured: intake-design-questions-required,
    // nextAction asks for the one bundled design-question round.
    const captured = invoke(["intake-capture-apply", "--root", path, "--text", "Ship a safe project.", "--activate", "--runner", "codex"]);
    assert.equal(captured.code, 0, stderr);
    const beforeRuntime = inspectProjectOnboardingV3({runner: "codex", rootDir: path, deps: fakeDeps});
    assert.equal(beforeRuntime.status, "runtime-initialization-required");
    assert.equal(readOnboardingIntakeCheckpoint({rootDir: path, spawn: fakeGit}).value.materialInput.length, 1);
    const runtime = planProjectOnboardingLifecycleV4({rootDir: path, deps: fakeDeps, operation: "runtime", runner: "codex"});
    const runtimeSha = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
    assert.equal(applyProjectOnboardingLifecycleV4({rootDir: path, deps: fakeDeps, operation: "runtime", runner: "codex", planSha256: runtimeSha, activate: true}).status, "restart-required");
    clearRuntimeBarrier(path, readRestartBarrier({rootDir: path, spawn: fakeGit}));
    const afterCapture = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(afterCapture.status, "intake-design-questions-required");
    assert.equal(afterCapture.nextAction.kind, "collect-input");
    assert.equal(afterCapture.nextAction.input.name, "answersJson");
    assert.deepEqual(afterCapture.nextAction.applyAction.argv, [
      ONBOARDING_SCRIPT, "intake-design-questions-apply", "--root", path,
      "--answers-json", "<PO_INTAKE_DESIGN_ANSWERS_JSON>", "--activate", "--runner", "codex",
    ]);

    // Design questions answered: still intake-design-questions-required (SSa.4:
    // "until step 4 runs"), but nextAction is now a real, ready-to-run
    // intake-generate-plan command -- no PO input left to collect.
    const answers = JSON.stringify([{ question: "What is the primary goal?", answer: "Ship safely." }]);
    const answered = invoke(["intake-design-questions-apply", "--root", path, "--answers-json", answers, "--activate", "--runner", "codex"]);
    assert.equal(answered.code, 0, stderr);
    const afterAnswers = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(afterAnswers.status, "intake-design-questions-required");
    assert.equal(afterAnswers.nextAction.kind, "command");
    assert.equal(afterAnswers.nextAction.argv[1], "intake-generate-plan");
    assert.ok(afterAnswers.diagnostics.some((entry) =>
      typeof entry.guidance === "string" && entry.guidance.includes("intake-design-questions-replace")),
    "the ready-to-generate diagnostic exposes the explicit correction command");

    const correctedAnswers = JSON.stringify([{ question: "What is the primary goal?", answer: "Ship safely and accessibly." }]);
    const corrected = invoke(["intake-design-questions-replace", "--root", path, "--answers-json", correctedAnswers, "--activate", "--runner", "codex"]);
    assert.equal(corrected.code, 0, stderr);
    assert.equal(readOnboardingIntakeCheckpoint({ rootDir: path, spawn: fakeGit }).value.designQuestions[0].answer, "Ship safely and accessibly.");

    // Staging generated: bootstrap-binding-required, nextAction requests
    // authoring before the real bootstrap-bind-plan command. Called directly
    // (not through onboardingCli):
    // planOnboardingIntakeGenerate/applyOnboardingIntakeGenerate take `spawn`
    // as their own top-level parameter, never nested under `deps` -- the CLI
    // wrapper's `{ rootDir, deps }` call shape never actually threads a test's
    // injected spawn through to these two specific functions (harmless in real
    // usage, where the untouched default falls back to real git against a real
    // repository; this fixture's git is fakeGit-simulated, so the default's
    // real spawnSync fails against it). A CLI-level regression in this exact
    // wiring is separately covered by project-onboarding-v3-argv-closure.test.mjs.
    const genPlan = planOnboardingIntakeGenerate({ rootDir: path, repositoryCapability: "local", spawn: fakeGit });
    assert.match(genPlan.targets.prd.content, /<!-- DRAFT TEMPLATE: replace every REPLACE value/u,
      "the generated PRD carries the architecture authoring aid before its content digest is bound");
    assert.match(genPlan.targets.spec.content, /## Acceptance criteria[\s\S]*## Traceability/u,
      "the generated Spec carries acceptance and traceability sections before its content digest is bound");
    assert.equal(createHash("sha256").update(genPlan.targets.prd.content).digest("hex"), genPlan.targets.prd.afterSha256);
    assert.equal(createHash("sha256").update(genPlan.targets.spec.content).digest("hex"), genPlan.targets.spec.afterSha256);
    const genApplied = applyOnboardingIntakeGenerate({
      rootDir: path, repositoryCapability: "local", expectedPlanSha256: genPlan.planSha256, activate: true,
      deps: { spawn: fakeGit, prepareBoundDesignLineEndings: () => ({ ok: true, code: "FIXTURE-LINE-ENDINGS-READY" }) },
    });
    assert.equal(genApplied.checkpoint.transactionState, "generated");
    const afterGenerate = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(afterGenerate.status, "bootstrap-binding-required");
    assert.equal(afterGenerate.continuity.status, "absent-pristine");
    assert.equal(afterGenerate.nextAction.kind, "design-authoring-required");
    assert.equal(afterGenerate.nextAction.prdPath, genApplied.targets.prd.path);
    assert.equal(afterGenerate.nextAction.specPath, genApplied.targets.spec.path);
    const beforeBindRefusal = readOnboardingIntakeCheckpoint({ rootDir: path, spawn: fakeGit });
    for (const bind of [
      () => planOnboardingBootstrapBind({ rootDir: path, spawn: fakeGit }),
      () => applyOnboardingBootstrapBind({ rootDir: path, expectedPlanSha256: "a".repeat(64), activate: true, deps: { spawn: fakeGit } }),
    ]) assert.throws(bind, error => error?.code === "BOOTSTRAP-BIND-DESIGN-AUTHORING-REQUIRED");
    assert.deepEqual(readOnboardingIntakeCheckpoint({ rootDir: path, spawn: fakeGit }), beforeBindRefusal,
      "direct plan/apply cannot freeze generated bytes or lose retained answers");
    assert.equal(inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps }).continuity.status, "absent-pristine");

    // Final-package profiles skip the early PO acknowledgement, but the
    // generated PRD's technical Spec digest still has to be repaired before
    // bind. Exercise the exact later re-entry boundary that previously
    // surfaced the CLI's plain usage text to the JSON-only onboarding driver.
    const generatedSpec = join(path, genApplied.targets.spec.path);
    writeFileSync(generatedSpec, `${readFileSync(generatedSpec, "utf8")}\nAgent-authored design detail.\n`);
    const repairRequired = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(repairRequired.status, "bootstrap-binding-required");
    assert.equal(repairRequired.nextAction.kind, "command");
    assert.equal(repairRequired.nextAction.executable, process.execPath);
    assert.equal(repairRequired.nextAction.argv[1], "intake-spec-marker-apply");
    assert.equal(repairRequired.nextAction.requiresConfirmation, false,
      "the technical digest repair is mechanical and does not add a PO decision");
    assert.equal(repairRequired.nextAction.expected.schema, "pipeline.onboarding-intake-spec-marker-apply.v1");
    assert.deepEqual(repairRequired.nextAction.expected.statuses, ["applied", "already-current"]);
    assert.ok(repairRequired.nextAction.argv.includes("--plan-sha256"));
    assert.ok(repairRequired.nextAction.argv.includes("--activate"));
    const markerRepairSha = repairRequired.nextAction.argv[
      repairRequired.nextAction.argv.indexOf("--plan-sha256") + 1
    ];
    const markerRepair = invoke(["intake-spec-marker-apply", "--root", path,
      "--plan-sha256", markerRepairSha, "--activate", "--runner", "codex"]);
    assert.equal(markerRepair.code, 0, stderr);
    assert.equal(markerRepair.result.schema, "pipeline.onboarding-intake-spec-marker-apply.v1");
    const afterMarkerRepair = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(afterMarkerRepair.nextAction.kind, "design-authoring-required");
  } finally { dispose(path); }
});

test("a confirmed first-round language is visible as a default, not forced on later intake", () => {
  const paths = [];
  try {
    for (const runner of ["claude", "codex", "antigravity"]) {
      const path = root();
      paths.push(path);
      // Inspect the fresh consent action before a checkpoint captures material.
      const portable = planProjectOnboardingV3({rootDir: path, deps: fakeDeps, runner});
      assert.equal(applyProjectOnboardingV3(portable, {rootDir: path, activate: true, deps: fakeDeps}).status, "applied");
      if (runner !== "codex") {
        const runtime = planProjectOnboardingLifecycleV4({rootDir: path, deps: fakeDeps, operation: "runtime", runner});
        const digest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
        assert.equal(applyProjectOnboardingLifecycleV4({rootDir: path, deps: fakeDeps, operation: "runtime", runner, planSha256: digest, activate: true}).status, "intake-required");
      }
      mkdirSync(join(path, ".git", "agent-pipeline"), { recursive: true });
      writeFileSync(join(path, ".git", "agent-pipeline", "onboarding-initial-answers.json"), JSON.stringify({
        schema: "pipeline.onboarding-initial-answers.v1",
        root: path,
        runner,
        pushApprovalPreference: "chat",
        language: "de",
        gitAuthorName: "Confirmed PO",
        gitAuthorEmail: "confirmed@example.invalid",
        updatedAt: "2026-09-24T00:00:00.000Z",
      }));
      const observed = inspectProjectOnboardingV3({ rootDir: path, runner, deps: fakeDeps });
      assert.equal(observed.status, "intake-required", runner);
      assert.equal(observed.nextAction.inputs.some((input) => input.name === "language"), true, runner);
      assert.deepEqual(observed.nextAction.reviewedDefaults.language, {
        value: "de", source: "confirmed-initial-answer", requiresConfirmation: true,
      }, runner);
      const argv = observed.nextAction.applyAction.argv;
      assert.equal(argv[argv.indexOf("--language") + 1], "<PO_INTAKE_LANGUAGE>", runner);
    }
  } finally {
    for (const path of paths) dispose(path);
  }
});

for (const runner of ["claude", "codex", "antigravity"]) {
  test(`all three runners execute the exact returned consent and design-question actions without repeating durable Git identity ${runner}`, () => {
    const path = root();
    try {
      const portable = planProjectOnboardingV3({rootDir: path, deps: fakeDeps, runner});
      assert.equal(applyProjectOnboardingV3(portable, {rootDir: path, activate: true, deps: fakeDeps}).status, "applied");
      // Non-Codex retains its established runtime-first fixture setup.
      if (runner !== "codex") {
        const runtime = planProjectOnboardingLifecycleV4({rootDir: path, deps: fakeDeps, operation: "runtime", runner});
        const digest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
        const initialized = applyProjectOnboardingLifecycleV4({rootDir: path, deps: fakeDeps, operation: "runtime", runner, planSha256: digest, activate: true});
        assert.ok(["intake-required", "kickoff-required"].includes(initialized.status));
      }
      const configuredGit = (command, args, options) => {
        if (command === "git" && args[0] === "config" && args[1] === "--get") {
          return { status: 0, stdout: args[2] === "user.name" ? "Durable PO\n" : "durable@example.invalid\n", stderr: "" };
        }
        return fakeGit(command, args, options);
      };
      const intakeDeps = { ...fakeDeps, spawnSync: configuredGit, spawn: configuredGit };
      const invokeReturned = (action, replacements) => {
        const materialized = action.applyAction.argv.map((value) => replacements.get(value) ?? value);
        assert.equal(materialized[0], ONBOARDING_SCRIPT);
        let output = "";
        let stderr = "";
        const code = onboardingCli(materialized.slice(1), {
          deps: intakeDeps,
          write: (chunk) => { output += chunk; },
          writeError: (chunk) => { stderr += chunk; },
        });
        assert.equal(code, 0, `${runner}: ${stderr}`);
        return JSON.parse(output);
      };

      const publishedFirst = inspectProjectOnboardingV3({ rootDir: path, runner, deps: intakeDeps }).nextAction;
      // G15 / D210 (restates: the Codex first-restart boundary publishes a separate consent collect-input):
      // on Codex the consent values travel in the merged first-round ask, whose precedingApplyAction is the
      // unchanged consent command (sharing the one <de|en> language placeholder). Claude and Antigravity still
      // publish the consent action here once the initial answers are in. The assertions below run unchanged.
      const mergedFirst = publishedFirst.kind === "collect-input" ? null
        : publishedFirst.pendingAsks.find((ask) => ask.precedingApplyAction !== undefined);
      const consent = mergedFirst === null ? publishedFirst : {
        inputs: mergedFirst.inputs.filter((input) => ["language", "profile", "projectDescription"].includes(input.name)),
        applyAction: { ...mergedFirst.precedingApplyAction,
          argv: mergedFirst.precedingApplyAction.argv.map((value) => value === "<de|en>" ? "<PO_INTAKE_LANGUAGE>" : value) },
      };
      const consentNames = consent.inputs.map((input) => input.name);
      assert.equal(consentNames.includes("gitAuthorName"), false, `${runner}: local Git already resolved the name`);
      assert.equal(consentNames.includes("gitAuthorEmail"), false, `${runner}: local Git already resolved the email`);
      // The Claude runner deliberately omits the project description input and
      // the --text-file flag: its material arrives through a separate capture action.
      assert.deepEqual(consentNames, runner === "claude" ? ["language", "profile"] : ["language", "profile", "projectDescription"]);
      assert.deepEqual(consent.applyAction.argv, [
        ONBOARDING_SCRIPT, "intake-consent-apply", "--root", path, "--granted",
        "--language", "<PO_INTAKE_LANGUAGE>", "--profile", "<PO_INTAKE_PROFILE>",
        ...(runner === "claude" ? [] : ["--text-file", "scratch/onboarding-intake.txt"]),
        "--activate", "--runner", runner,
      ]);
      mkdirSync(join(path, "scratch"));
      writeFileSync(join(path, "scratch", "onboarding-intake.txt"), "Build one local mini HTML game.\nKeyboard only.\n");
      invokeReturned(consent, new Map([
        ["<PO_INTAKE_LANGUAGE>", "en"],
        ["<PO_INTAKE_PROFILE>", "feature"],
      ]));

      if (runner === "claude") {
        // The Claude runner captures its material in a separate step after
        // consent; with no native text-turn reference, the returned
        // existing-file action takes the scratch intake file and its digest.
        const capture = inspectProjectOnboardingV3({ rootDir: path, runner, deps: intakeDeps }).nextAction;
        assert.equal(capture.kind, "collect-input");
        assert.equal(capture.input.name, "textTurnRef");
        const intakeFile = readFileSync(join(path, "scratch", "onboarding-intake.txt"));
        invokeReturned({ applyAction: capture.existingFileApplyAction }, new Map([
          ["<existing-repository-file>", "scratch/onboarding-intake.txt"],
          ["<sha256-of-existing-file>", sha256(intakeFile)],
        ]));
      }

      if (runner === "codex") {
        const runtime = planProjectOnboardingLifecycleV4({rootDir: path, deps: intakeDeps, operation: "runtime", runner});
        const digest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
        assert.equal(applyProjectOnboardingLifecycleV4({rootDir: path, deps: intakeDeps, operation: "runtime", runner, planSha256: digest, activate: true}).status, "restart-required");
        clearRuntimeBarrier(path, readRestartBarrier({rootDir: path, spawn: configuredGit}));
      }
      const design = inspectProjectOnboardingV3({ rootDir: path, runner, deps: intakeDeps }).nextAction;
      assert.equal(design.kind, "collect-input");
      assert.equal(design.input.name, "answersJson");
      assert.deepEqual(design.applyAction.argv, [
        ONBOARDING_SCRIPT, "intake-design-questions-apply", "--root", path,
        "--answers-json", "<PO_INTAKE_DESIGN_ANSWERS_JSON>", "--activate", "--runner", runner,
      ]);
      const answers = JSON.stringify([{ question: "Controls?", answer: "Keyboard." }]);
      invokeReturned(design, new Map([["<PO_INTAKE_DESIGN_ANSWERS_JSON>", answers]]));
      const after = inspectProjectOnboardingV3({ rootDir: path, runner, deps: intakeDeps });
      assert.equal(after.nextAction.kind, "command");
      assert.equal(after.nextAction.argv[1], "intake-generate-plan");
    } finally {
      dispose(path);
    }
  });
}

// 7f37cc916 (BOOTSTRAP-ACK-PLACEHOLDER-CONTENT, onboarding-continuity.mjs
// bootstrapAcknowledgementPlan): the acknowledgement planner refuses a generated
// staging PRD or specification that still carries one of the generator's
// unfinished-draft shapes. A fixture standing for a human-authored staging
// package must therefore complete the draft first. This mirrors the planner's own
// `unfinished()` predicate shape by shape, so the refusal itself is still proven
// by the cases that call the planner on the unmodified draft. Editing the
// specification also leaves the PRD's technical Spec marker stale; the same
// mechanical repair the final-package re-entry case above drives is applied so
// the package stays valid.
const GENERATED_DRAFT_BANNER = "<!-- DRAFT TEMPLATE: replace every REPLACE value and all example paths.";
const GENERATED_DRAFT_AC_LINE = /^(?:- AC-01: WHEN <trigger>, the system SHALL <observable result>\.|\| AC-1 \| WHEN <trigger>, the system SHALL <observable result>\. \| REPLACE: test path and case \|)$/gmu;
const generatedDraftIsUnfinished = (text) => text.includes(GENERATED_DRAFT_BANNER)
  || /^\s*[-|].*REPLACE: (?:input reference|requirement|test path and case)/mu.test(text)
  || /"(?:responsibility|rationale|profileId)"\s*:\s*"REPLACE: /u.test(text)
  || new RegExp(GENERATED_DRAFT_AC_LINE.source, "mu").test(text);
const completeGeneratedDraftText = (text) => text
  .replaceAll(GENERATED_DRAFT_BANNER, "<!-- Reviewed draft: every value and all example paths were completed.")
  .replaceAll(GENERATED_DRAFT_AC_LINE, "| AC-1 | WHEN the PO reviews the staging package, the system SHALL bind exactly the reviewed bytes. | Reviewed: test path and case |")
  .replaceAll("REPLACE: ", "Reviewed: ");
function completeGeneratedStagingDraft({ path, observation, intakeDeps }) {
  for (const relativePath of [observation.prd.path, observation.spec.path]) {
    const absolutePath = join(path, relativePath);
    const completed = completeGeneratedDraftText(readFileSync(absolutePath, "utf8"));
    assert.equal(generatedDraftIsUnfinished(completed), false,
      `${relativePath} still carries an unfinished-draft shape the acknowledgement planner refuses`);
    writeFileSync(absolutePath, completed, "utf8");
  }
  const reinspected = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
  if (reinspected.nextAction?.argv?.[1] !== "intake-spec-marker-apply") return;
  const argv = reinspected.nextAction.argv;
  const code = onboardingCli(["intake-spec-marker-apply", "--root", path,
    "--plan-sha256", argv[argv.indexOf("--plan-sha256") + 1], "--activate", "--runner", "codex"],
  { deps: intakeDeps, write: () => {}, writeError: () => {} });
  assert.equal(code, 0, "the stale technical Spec marker is repaired mechanically after the draft is completed");
}

test("bootstrap-binding-required routes a hand-authored staging PRD through its policy-selected acknowledgement and then binds", () => {
  const path = root();
  hostGit(path, ["init", "--initial-branch=main"]);
  let stderr = "";
  const intakeDeps = { ...fakeDeps, spawn: fakeGit };
  const invoke = (args, deps = intakeDeps) => {
    let output = "";
    stderr = "";
    const code = onboardingCli(args, {
      deps,
      write: (chunk) => { output += chunk; },
      writeError: (chunk) => { stderr += chunk; },
    });
    return { code, result: output ? JSON.parse(output) : null };
  };
  try {
    const portable = planProjectOnboardingV3({rootDir: path, deps: fakeDeps, runner: "codex"});
    assert.equal(applyProjectOnboardingV3(portable, {rootDir: path, activate: true, deps: fakeDeps}).status, "applied");
    // Unlike the lifecycle-routing test above, this fixture supplies a
    // --profile so a real bootstrap-bind-plan/apply can actually be
    // exercised below -- reproducing the exact "generated" state the
    // backlog measured, not merely a nextAction label. The profile is `mini`,
    // as in the chat-acknowledgement case below: `feature` and `epic` are
    // final-package profiles whose approval belongs to the later complete
    // package, so v4Inspection deliberately binds them first (1bd1d7bf6,
    // project-onboarding-v3.mjs finalPackageProfile). This case's premise is
    // the policy-selected early acknowledgement of a hand-authored staging PRD,
    // which only a non-final-package profile selects.
    const consented = invoke(["intake-consent-apply", "--root", path, "--granted", "--profile", "mini", "--language", "en", "--activate", "--runner", "codex"]);
    assert.equal(consented.code, 0, stderr);
    const captured = invoke(["intake-capture-apply", "--root", path, "--text", "Ship a safe project.", "--activate", "--runner", "codex"]);
    assert.equal(captured.code, 0, stderr);
    const barrier = initializeFirstRestartRuntimeFixture(path, fakeDeps, "codex", "Ship a safe project.");
    clearRuntimeBarrier(path, barrier);
    const answers = JSON.stringify([{ question: "What is the primary goal?", answer: "Ship safely." }]);
    const answered = invoke(["intake-design-questions-apply", "--root", path, "--answers-json", answers, "--activate", "--runner", "codex"]);
    assert.equal(answered.code, 0, stderr);
    const genPlan = planOnboardingIntakeGenerate({ rootDir: path, repositoryCapability: "local", spawn: fakeGit });
    const genApplied = applyOnboardingIntakeGenerate({
      rootDir: path, repositoryCapability: "local", expectedPlanSha256: genPlan.planSha256, activate: true,
      deps: { spawn: fakeGit },
    });
    assert.equal(genApplied.checkpoint.transactionState, "generated");

    // A generated PRD is now subject to the same policy-selected acknowledgement as
    // an authored one. Otherwise a runner can bind the generator draft, change it,
    // and later reach the legacy `approve-plan --by` path under signature mode.
    const exemptObservation = observeBootstrapBindAcknowledgement({ rootDir: path, repositoryCapability: "local", spawn: fakeGit });
    assert.equal(exemptObservation.acknowledged, false, "the marker is genuinely absent");
    assert.equal(exemptObservation.exempt, false, "generated bytes are not exempt from the shared human gate");
    const exemptInspect = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(exemptInspect.status, "bootstrap-binding-required");
    assert.notEqual(exemptInspect.nextAction.argv?.[1], "bootstrap-bind-plan", "an unauthored draft must not bind before authoring");
    assert.throws(() => planOnboardingBootstrapBind({ rootDir: path, repositoryCapability: "local", spawn: fakeGit }),
      (error) => error?.code === "BOOTSTRAP-BIND-DESIGN-AUTHORING-REQUIRED");

    // An authored change keeps the same acknowledgement requirement and must get a
    // new intent if it is made after the earlier signature plan.
    const prdAbsolutePath = join(path, exemptObservation.prd.path);
    // More than one final newline is legitimate authored content. The signed
    // acknowledgement receipt must survive binding without normalizing that
    // preimage away.
    completeGeneratedStagingDraft({ path, observation: exemptObservation, intakeDeps });
    writeFileSync(prdAbsolutePath, `${readFileSync(prdAbsolutePath, "utf8")}\nOne line of prose nobody reviewed.\n\n\n`, "utf8");
    materializeArchitectureDesignFixture({
      rootDir: path,
      planPath: exemptObservation.prd.path,
      decisionRef: "TEST-BOOTSTRAP-BIND-ACKNOWLEDGEMENT",
    });

    // Chat posture has exactly one PO decision: the in-chat confirmation.  Its
    // digest-bound apply is then ordinary agent work, consistently for every
    // runner; it must not manufacture a second terminal ceremony.
    const before = observeBootstrapBindAcknowledgement({ rootDir: path, repositoryCapability: "local", spawn: fakeGit });
    assert.equal(before.acknowledged, false);
    assert.equal(before.exempt, false, "a hand-edited draft is no longer exempt");
    const chatDeps = {
      ...fakeDeps,
      spawn: fakeGit,
      readHumanApprovalMode: () => ({ mode: "chat", source: "test", key: "gates.human_approval", scope: "global" }),
    };
    let chatAction = null;
    for (const runner of ["claude", "codex", "antigravity"]) {
      const beforeAck = inspectProjectOnboardingV3({ runner, rootDir: path, deps: chatDeps });
      assert.equal(beforeAck.status, "bootstrap-binding-required", runner);
      assert.equal(beforeAck.nextAction.kind, "command", runner);
      assert.equal(beforeAck.nextAction.executionBoundary, "local-process", runner);
      assert.equal(beforeAck.nextAction.requiresConfirmation, false, runner);
      assert.equal(beforeAck.nextAction.argv[1], "bootstrap-acknowledge-chat-apply", runner);
      if (chatAction === null) chatAction = beforeAck.nextAction;
      else {
        // The digest-bound operation is runner-neutral; lifecycleArgv appends
        // the runner identity so the guard can evaluate the caller's own lane.
        assert.deepEqual(beforeAck.nextAction.argv.slice(0, -2), chatAction.argv.slice(0, -2), `${runner}: identical cross-runner chat operation argv`);
      }
      assert.deepEqual(beforeAck.nextAction.argv.slice(-2), ["--runner", runner]);
    }

    // DoD 5: in chat mode, bootstrap-bind-plan's own direct refusal for a caller
    // that skips the ask is unchanged -- still a hard exit 2, still the exact
    // KICKOFF-PROMOTION-PRD-ACKNOWLEDGEMENT-MARKER-MISSING code.
    const userYamlPath = join(path, "pipeline.user.yaml");
    const hadUserYaml = existsSync(userYamlPath);
    const prevUserYaml = hadUserYaml ? readFileSync(userYamlPath, "utf8") : null;
    const chatPolicyYaml = "schema: pipeline.user.v3\ngates:\n  human_approval: chat\n";
    writeFileSync(userYamlPath, chatPolicyYaml, "utf8");
    const chatGit = (cmd, args, opts = {}) => {
      if (cmd === "git" && args[0] === "-C" && args[2] === "rev-parse" && args[3] === "--show-toplevel") {
        return { status: 0, stdout: `${realpathSync(path)}\n`, stderr: "" };
      }
      if (cmd === "git" && args[0] === "-C" && args[2] === "show" && args[3] === "HEAD:pipeline.user.yaml") {
        return { status: 0, stdout: Buffer.from(chatPolicyYaml, "utf8"), stderr: "" };
      }
      return fakeGit(cmd, args, opts);
    };
    try {
      assert.throws(
        () => planOnboardingBootstrapBind({ rootDir: path, repositoryCapability: "local", spawn: chatGit }),
        (error) => error?.code === "KICKOFF-PROMOTION-PRD-ACKNOWLEDGEMENT-MARKER-MISSING",
      );
    } finally {
      if (hadUserYaml) writeFileSync(userYamlPath, prevUserYaml, "utf8");
      else rmSync(userYamlPath, { force: true });
    }

    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
    const publicKeySha256 = createHash("sha256").update(publicKeyPem).digest("hex");
    const signatureDeps = {
      ...intakeDeps,
      readMachinePlane: () => ({ status: "valid", plane: { poKeyDirectory: "/external/po-key" } }),
      readHumanApprovalMode: () => ({ mode: "signature", source: "test", key: "gates.human_approval", scope: "global" }),
      readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [{ keyReference: "test-po-key", publicKeySha256 }] }),
      readConfiguredPoTrustAnchor: () => ({ status: "present", anchor: { keyReference: "test-po-key", publicKeySha256 } }),
    };
    // `po-human-approval setup --directory` persists its preferred key
    // directory in the repository's Git-common-dir, ahead of the machine
    // plane. The acknowledgement planner must use that same ordinary path.
    const repoCommonDir = join(path, "repo-key-directory-fixture");
    const repoScopedDirectory = "/external/repo-scoped-po-key";
    mkdirSync(join(repoCommonDir, "agent-pipeline"), { recursive: true });
    writeFileSync(join(repoCommonDir, "agent-pipeline", "po-key-directory.json"), `${JSON.stringify({
      schema: "pipeline.po-key-directory.v1", poKeyDirectory: repoScopedDirectory, updatedAt: "2026-09-13T00:00:00.000Z",
    })}\n`);
    const repoScopedPlan = planOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit,
      deps: { ...signatureDeps, gitCommonDirFn: () => repoCommonDir },
    });
    assert.equal(repoScopedPlan.nextAction.argv.includes("--directory"), false);
    assert.equal(repoScopedPlan.nextAction.argv.includes(repoScopedDirectory), false);
    assert.equal(repoScopedPlan.nextAction.argv.includes("/external/po-key"), false);
    // The planner must refuse before writing a request or offering an attended
    // terminal action when the machine-selected signing directory cannot prove
    // that it carries one of this project's declared trust anchors.
    assert.throws(() => planOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit,
      deps: { ...signatureDeps, readConfiguredPoTrustAnchor: () => ({ status: "unavailable" }) },
    }), (error) => error?.code === "BOOTSTRAP-ACK-SIGNER-POLICY-UNAVAILABLE");
    assert.throws(() => planOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit,
      deps: {
        ...signatureDeps,
        readConfiguredPoTrustAnchor: () => ({ status: "present", anchor: { keyReference: "other-key", publicKeySha256: "b".repeat(64) } }),
      },
    }), (error) => error?.code === "BOOTSTRAP-ACK-SIGNER-TRUST-MISMATCH");
    // AC-264: under `--profile mini` in signature mode, inspect skips onboarding
    // chat acknowledgement and proceeds directly to bootstrap-bind-plan (leaving
    // the single Ed25519 signature at present-plan), while bootstrap-acknowledge-plan
    // uses signature mode rather than forcing chat mode.
    const miniAckPlanRun = invoke([
      "bootstrap-acknowledge-plan", "--root", path, "--activate", "--runner", "codex",
    ], signatureDeps);
    assert.equal(miniAckPlanRun.code, 0, stderr);
    assert.equal(miniAckPlanRun.result.status, "signature-required");
    assert.equal(miniAckPlanRun.result.nextAction.argv[1], "sign-intent");
    for (const runner of ["claude", "codex", "antigravity"]) {
      const miniInspect = inspectProjectOnboardingV3({ runner, rootDir: path, deps: signatureDeps });
      assert.equal(miniInspect.nextAction.kind, "command", runner);
      assert.equal(miniInspect.nextAction.argv[1], "bootstrap-bind-plan", runner);
    }

    // Signature posture uses the existing shared proof module; non-mini callers of
    // planOnboardingBootstrapAcknowledgement and collectPrdAcknowledgementAction
    // expose its external sign action to every runner rather than an in-session ack.
    const acknowledgementPlan = planOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit, deps: signatureDeps,
    });
    assert.equal(acknowledgementPlan.status, "signature-required");
    assert.equal(acknowledgementPlan.nextAction.argv.at(-1), acknowledgementPlan.requestPath);
    const proof = {
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: acknowledgementPlan.intentSha256,
      keyReference: "test-po-key",
      publicKey: publicKeyPem,
      signatureBase64: sign(null, Buffer.from(acknowledgementPlan.intentSha256, "utf8"), privateKey).toString("base64"),
    };
    const proofAbsolute = join(path, acknowledgementPlan.proofPath);
    const sigInspect = (runner, depsObj = signatureDeps) => {
      const sigObs = (depsObj.observeOnboardingBootstrapAcknowledgementSignature ?? observeOnboardingBootstrapAcknowledgementSignature)({
        rootDir: path, repositoryCapability: "local", spawn: fakeGit, deps: depsObj,
      });
      return { nextAction: collectPrdAcknowledgementAction(path, runner, "onboarding", before.prd, before.spec, sigObs, true, fakeGit) };
    };
    for (const runner of ["claude", "codex", "antigravity"]) {
      const awaitingHuman = sigInspect(runner);
      assert.equal(awaitingHuman.nextAction.kind, "external-operator", runner);
      assert.equal(awaitingHuman.nextAction.executionBoundary, "attended-external-tool", runner);
      assert.equal(awaitingHuman.nextAction.action.argv[1], "sign-intent", runner);
      assert.equal(awaitingHuman.nextAction.requiresConfirmation, true, runner);
      assert.equal(typeof awaitingHuman.nextAction.action.command, "string", runner);
      assert.equal(typeof awaitingHuman.nextAction.action.copyCommand?.posix, "string", runner);
      assert.equal(typeof awaitingHuman.nextAction.action.copyCommand?.powershell, "string", runner);
      assert.equal(awaitingHuman.nextAction.action.copyCommand.maxColumns, 72, runner);
      assert.ok(!awaitingHuman.nextAction.action.argv.includes("--directory"), runner);
      assert.match(awaitingHuman.nextAction.guidance, /signing the reviewed staging PRD/u, runner);
      assert.match(awaitingHuman.nextAction.guidance, /specification/u, runner);
      assert.match(awaitingHuman.nextAction.guidance, /design-to-implementation transition/u, runner);
      assert.match(awaitingHuman.nextAction.guidance, /does not authorize a remote push/u, runner);
      assert.match(awaitingHuman.nextAction.guidance, /configured local approval directory/u, runner);
      assert.match(awaitingHuman.nextAction.guidance, /without printing its private path/u, runner);
      assert.match(awaitingHuman.nextAction.guidance, /only human command/u, runner);
    }
    const beforeRequest = sigInspect("codex", {
      ...signatureDeps,
      observeOnboardingBootstrapAcknowledgementSignature: () => ({ requestStatus: "absent" }),
    });
    assert.equal(beforeRequest.nextAction.argv[1], "bootstrap-acknowledge-plan");
    assert.match(beforeRequest.nextAction.guidance, /completed and internally reviewed the full design package/u);
    assert.match(beforeRequest.nextAction.guidance, /sole approval for the later design-to-implementation transition/u);
    assert.match(beforeRequest.nextAction.guidance, /not a request to sign an unfinished scaffold/u);
    for (const runner of ["claude", "codex", "antigravity"]) {
      const missingSigningDirectory = sigInspect(runner, { ...signatureDeps, readMachinePlane: () => ({ status: "valid", plane: {} }) });
      assert.equal(missingSigningDirectory.nextAction.kind, "command", runner);
      assert.equal(missingSigningDirectory.nextAction.argv[1], "bootstrap-acknowledge-plan", runner);
    }
    for (const runner of ["claude", "codex", "antigravity"]) {
      const mismatchedSigningDirectory = sigInspect(runner, {
        ...signatureDeps,
        readConfiguredPoTrustAnchor: () => ({ status: "present", anchor: { keyReference: "other-key", publicKeySha256: "b".repeat(64) } }),
      });
      assert.equal(mismatchedSigningDirectory.nextAction.kind, "command", runner);
      assert.equal(mismatchedSigningDirectory.nextAction.argv[1], "bootstrap-acknowledge-plan", runner);
    }
    const unrestrictedSignatureDeps = {
      ...signatureDeps,
      readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [] }),
    };
    const unrestrictedPlan = planOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit, deps: unrestrictedSignatureDeps,
    });
    assert.equal(unrestrictedPlan.status, "signature-required");
    for (const runner of ["claude", "codex", "antigravity"]) {
      const unrestricted = sigInspect(runner, unrestrictedSignatureDeps);
      assert.equal(unrestricted.nextAction.kind, "external-operator", runner);
      assert.equal(unrestricted.nextAction.action.argv[1], "sign-intent", runner);
      assert.equal(unrestricted.nextAction.requiresConfirmation, true, runner);
    }
    const unsafePolicyDirectory = mkdtempSync(join(tmpdir(), "bootstrap-ack-unsafe-policy-"));
    const unsafePolicyTarget = join(unsafePolicyDirectory, "outside-policy.json");
    writeFileSync(unsafePolicyTarget, JSON.stringify({ keyReference: "test-po-key", publicKeySha256: "a".repeat(64) }));
    symlinkSync(unsafePolicyTarget, join(unsafePolicyDirectory, "trust-policy.json"));
    const unsafePolicyDeps = {
      ...signatureDeps,
      readMachinePlane: () => ({ status: "valid", plane: { poKeyDirectory: unsafePolicyDirectory } }),
    };
    delete unsafePolicyDeps.readConfiguredPoTrustAnchor;
    assert.throws(() => planOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit, deps: unsafePolicyDeps,
    }), (error) => error?.code === "BOOTSTRAP-ACK-SIGNER-POLICY-UNAVAILABLE");
    for (const runner of ["claude", "codex", "antigravity"]) {
      const unsafePolicy = sigInspect(runner, unsafePolicyDeps);
      assert.equal(unsafePolicy.nextAction.kind, "command", runner);
      assert.equal(unsafePolicy.nextAction.argv[1], "bootstrap-acknowledge-plan", runner);
    }
    rmSync(unsafePolicyDirectory, { recursive: true, force: true });
    assert.throws(() => applyOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit, activate: true,
      expectedPlanSha256: "f".repeat(64), proofPath: acknowledgementPlan.proofPath,
    }), (error) => error?.code === "BOOTSTRAP-ACK-PLAN-DRIFT");
    const prdPreimage = readFileSync(prdAbsolutePath, "utf8");
    writeFileSync(proofAbsolute, JSON.stringify({ ...proof, signatureBase64: "AAAA" }), "utf8");
    for (const runner of ["claude", "codex", "antigravity"]) {
      const invalidProof = sigInspect(runner);
      assert.equal(invalidProof.nextAction.kind, "external-operator", runner);
      assert.equal(invalidProof.nextAction.action.argv[1], "sign-intent", runner);
    }
    assert.throws(() => applyOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit, activate: true,
      expectedPlanSha256: acknowledgementPlan.intentSha256, proofPath: acknowledgementPlan.proofPath,
      deps: { readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [{ keyReference: "test-po-key", publicKeySha256: createHash("sha256").update(publicKeyPem).digest("hex") }] }) },
    }), (error) => error?.code === "BOOTSTRAP-ACK-PROOF-INVALID");
    writeFileSync(proofAbsolute, JSON.stringify(proof), "utf8");
    for (const runner of ["claude", "codex", "antigravity"]) {
      const signed = sigInspect(runner);
      assert.equal(signed.nextAction.kind, "command", runner);
      assert.equal(signed.nextAction.argv[1], "bootstrap-acknowledge-apply", runner);
      assert.equal(signed.nextAction.argv.includes(acknowledgementPlan.intentSha256), true, runner);
    }
    const proofPolicy = {
      readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [{ keyReference: "test-po-key", publicKeySha256: createHash("sha256").update(publicKeyPem).digest("hex") }] }),
    };
    // A valid proof never authorizes bytes that changed after the plan. Restore
    // the exact preimage afterwards so the same proof can complete its one
    // legitimate acknowledgement.
    writeFileSync(prdAbsolutePath, `${prdPreimage}\nUnreviewed drift.\n`, "utf8");
    assert.throws(() => applyOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit, activate: true,
      expectedPlanSha256: acknowledgementPlan.intentSha256, proofPath: acknowledgementPlan.proofPath,
      deps: proofPolicy,
    }), (error) => error?.code === "BOOTSTRAP-ACK-PRD-DRIFT");
    writeFileSync(prdAbsolutePath, prdPreimage, "utf8");
    // A failed replacement must not destroy the signed preimage. Force the
    // exclusively-created sibling temporary name to collide, then prove the
    // original PRD remains byte-identical and the legitimate apply can retry.
    const acknowledgementTemporarySuffix = "a".repeat(32);
    const acknowledgementTemporaryPath = join(
      dirname(prdAbsolutePath),
      `.${basename(prdAbsolutePath)}.bootstrap-ack-${acknowledgementTemporarySuffix}.tmp`,
    );
    writeFileSync(acknowledgementTemporaryPath, "occupied", "utf8");
    assert.throws(() => applyOnboardingBootstrapAcknowledgement({
      rootDir: path, repositoryCapability: "local", spawn: fakeGit, activate: true,
      expectedPlanSha256: acknowledgementPlan.intentSha256, proofPath: acknowledgementPlan.proofPath,
      deps: { ...proofPolicy, randomUUID: () => acknowledgementTemporarySuffix },
    }), (error) => error?.code === "BOOTSTRAP-ACK-WRITE");
    assert.equal(readFileSync(prdAbsolutePath, "utf8"), prdPreimage);
    unlinkSync(acknowledgementTemporaryPath);
    const acknowledgementApplyRun = invoke([
      "bootstrap-acknowledge-apply", "--root", path, "--plan-sha256", acknowledgementPlan.intentSha256,
      "--proof", acknowledgementPlan.proofPath, "--activate", "--runner", "codex",
    ], signatureDeps);
    assert.equal(acknowledgementApplyRun.code, 0, stderr);
    const acknowledgementApplied = acknowledgementApplyRun.result;
    assert.equal(acknowledgementApplied.status, "applied");
    assert.equal(acknowledgementApplied.acknowledgementMode, "signature");
    assert.equal(readFileSync(prdAbsolutePath, "utf8").includes(PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER), true);

    // DoD 2: once the marker is present, nextAction is bootstrap-bind-plan
    // exactly as today, and the bind succeeds.
    const after = observeBootstrapBindAcknowledgement({ rootDir: path, repositoryCapability: "local", spawn: fakeGit });
    assert.equal(after.acknowledged, true);
    const afterAck = inspectProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(afterAck.status, "bootstrap-binding-required");
    assert.equal(afterAck.nextAction.kind, "command");
    assert.equal(afterAck.nextAction.argv[1], "bootstrap-bind-plan");
    const bindPlan = planOnboardingBootstrapBind({ rootDir: path, repositoryCapability: "local", spawn: fakeGit });
    // NVA-M-PORECEIPT: applyOnboardingBootstrapBind now also ensures a local
    // PO-gate profile receipt post-commit (onboarding-continuity.mjs). This
    // fixture's ".git" is fakeGit's own directory-only stand-in, not a real
    // repository real `git` can answer topology questions against -- exactly
    // what fakeDeps.initializePoGateProfileReceipt exists to stand in for
    // everywhere else in this suite, so it is injected here too rather than
    // exercising the concrete receipt publisher against a fixture it was
    // never meant to run against.
    const bindApplied = applyOnboardingBootstrapBind({
      rootDir: path, repositoryCapability: "local", expectedPlanSha256: bindPlan.planSha256, activate: true,
      deps: { spawn: fakeGit, initializePoGateProfileReceipt: fakeDeps.initializePoGateProfileReceipt },
    });
    assert.equal(bindApplied.status, "applied");
    const promoted = JSON.parse(readFileSync(join(path, "project", "pipeline-state.json"), "utf8"));
    assert.equal(promoted.bootstrapAcknowledgementRequired, undefined,
      "C81-6 (M3-A): mini profile uses chat start and must not persist bootstrapAcknowledgementRequired");
    const carriedProof = observeOnboardingBootstrapPlanApproval({
      rootDir: path,
      authority: { planPath: promoted.activeFeature.planPath, specPath: promoted.continuity.authority.spec.path },
      deps: proofPolicy,
    });
    assert.equal(carriedProof.status, "verified",
      "the same signed acknowledgement must remain verifiable after promotion");
    assert.equal(carriedProof.proofPath, acknowledgementPlan.proofPath);
  } finally { dispose(path); }
});

test("chat acknowledgement consumes the one in-chat PO decision without a second terminal confirmation", () => {
  const path = root();
  try {
    const portable = planProjectOnboardingV3({rootDir: path, deps: fakeDeps, runner: "codex"});
    assert.equal(applyProjectOnboardingV3(portable, {rootDir: path, activate: true, deps: fakeDeps}).status, "applied");
    const intakeDeps = { ...fakeDeps, spawn: fakeGit };
    const consent = onboardingCli([
      "intake-consent-apply", "--root", path, "--granted", "--profile", "mini", "--language", "en", "--activate", "--runner", "codex",
    ], { deps: intakeDeps, write: () => {}, writeError: () => {} });
    assert.equal(consent, 0);
    const capture = onboardingCli([
      "intake-capture-apply", "--root", path, "--text", "Ship a safe project.", "--activate", "--runner", "codex",
    ], { deps: intakeDeps, write: () => {}, writeError: () => {} });
    assert.equal(capture, 0);
    const barrier = initializeFirstRestartRuntimeFixture(path, fakeDeps, "codex", "Ship a safe project.");
    clearRuntimeBarrier(path, barrier);
    const answers = JSON.stringify([{ question: "What is the primary goal?", answer: "Ship safely." }]);
    const answer = onboardingCli([
      "intake-design-questions-apply", "--root", path, "--answers-json", answers, "--activate", "--runner", "codex",
    ], { deps: intakeDeps, write: () => {}, writeError: () => {} });
    assert.equal(answer, 0);
    const generated = planOnboardingIntakeGenerate({ rootDir: path, repositoryCapability: "local", spawn: fakeGit });
    applyOnboardingIntakeGenerate({
      rootDir: path, repositoryCapability: "local", expectedPlanSha256: generated.planSha256, activate: true, deps: { spawn: fakeGit },
    });
    const observation = observeBootstrapBindAcknowledgement({ rootDir: path, repositoryCapability: "local", spawn: fakeGit });
    const prdPath = join(path, observation.prd.path);
    // 7f37cc916: the acknowledgement planner refuses a generated draft that still carries
    // placeholders (BOOTSTRAP-ACK-PLACEHOLDER-CONTENT), so the reviewed package is completed first.
    completeGeneratedStagingDraft({ path, observation, intakeDeps });
    writeFileSync(prdPath, `${readFileSync(prdPath, "utf8")}\nHuman-reviewed change.\n`, "utf8");
    const plan = planOnboardingBootstrapAcknowledgementChat({ rootDir: path, repositoryCapability: "local", spawn: fakeGit });
    assert.equal(plan.nextAction.kind, "command");
    assert.equal(plan.nextAction.executionBoundary, "local-process");
    const preimage = readFileSync(prdPath, "utf8");
    const common = {
      rootDir: path,
      repositoryCapability: "local",
      spawn: fakeGit,
      expectedPlanSha256: plan.intentSha256,
      attendedChat: true,
      activate: true,
    };
    assert.throws(() => applyOnboardingBootstrapAcknowledgement({
      ...common, expectedPlanSha256: "f".repeat(64),
    }), (error) => error?.code === "BOOTSTRAP-ACK-PLAN-DRIFT");
    assert.equal(readFileSync(prdPath, "utf8"), preimage);
    const applied = applyOnboardingBootstrapAcknowledgement({ ...common });
    assert.equal(applied.status, "applied");
    assert.equal(applied.acknowledgementMode, "chat");
    assert.equal(readFileSync(prdPath, "utf8").includes(PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER), true);
  } finally { dispose(path); }
});

test("regression: a repository recognisedKickoff() already recognizes as mid-kickoff is completely unaffected by the intake-coordinator routing", () => {
  const path = root();
  try {
    const args = claudePromotedRoot(path);
    // Immediately after kickoff-apply (before promotion), this is exactly the
    // mid-kickoff shape recognisedKickoff() (onboarding-continuity.mjs,
    // untouched by this dispatch) recognizes. v4Inspection reports it exactly
    // as it always has: continuity becomes "valid" the instant kickoff-apply
    // writes its provisional state, so it never reaches the absent-pristine
    // branch this dispatch changed at all -- "ready" here is pre-existing,
    // unchanged behaviour, not a new claim this dispatch introduces.
    const midKickoff = inspectProjectOnboardingV3({ rootDir: path, deps: args.deps, runner: "claude" });
    assert.equal(midKickoff.status, "ready");
    assert.equal(midKickoff.continuity.status, "valid");
    // recognisedKickoff() itself still recognizes this exact seed: proven by
    // driving the real (non-replay) kickoff-sourced promotion plan/apply
    // through to completion, which internally requires
    // recognisedKickoff() to succeed (buildKickoffPromotionPlan's
    // kickoff-sourced branch, onboarding-continuity.mjs).
    const plan = planProjectOnboardingKickoffPromotionV4({ ...args, runner: "claude" });
    assert.equal(plan.schema, "pipeline.codex-onboarding-kickoff-promotion-plan.v1");
    const applied = applyProjectOnboardingKickoffPromotionV4({ ...args, runner: "claude", planSha256: plan.planSha256, activate: true });
    assert.equal(applied.status, "ready");
    assert.equal(applied.continuity.status, "valid");
  } finally { dispose(path); }
});

test("regression: a repository already at ready (kickoff-apply's provisional authority) is completely unaffected by the intake-coordinator routing", () => {
  const path = root();
  try {
    const barrier = initializeRestartRequiredRoot(path);
    clearRuntimeBarrier(path, barrier);
    completeKickoff(path);
    const observed = inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, runner: "codex" });
    assert.equal(observed.status, "ready");
    assert.equal(observed.continuity.status, "valid");
  } finally { dispose(path); }
});

test("source and arbitrary paths cannot mint runner permissions", () => {
  // A project source tree, a relative path, and a fabricated cache-like path
  // must not create executable permissions. Only the exact installed plugin
  // cache lineage may produce the narrow push-init entries at runtime.
  for (const candidate of [
    "D:\\Dev\\proj\\plugins\\pipeline-core\\scripts",
    "scripts",
    "/home/dev/proj/plugins/pipeline-core/scripts",
  ]) assert.deepEqual(pipelineScriptsRunnerAllowlistEntries(candidate), []);
  assert.deepEqual(expectedPipelineScriptsRunnerAllowlistEntries(), []);
});

test("fresh lifecycle keeps project settings portable and reports local runner permissions", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);
    const expectedBytes = freshSettingsJsonBytes();
    assert.equal(readFileSync(join(path, ".claude", "settings.json"), "utf8"), expectedBytes);
    assert.equal(expectedBytes, "{}\n");
    const expectedEntries = expectedPipelineScriptsRunnerAllowlistEntries();
    const observed = inspectProjectOnboardingV3({
      rootDir: path,
      deps: fakeDeps,
      runner: "claude",
    });
    assert.deepEqual(observed.runnerPermissions, {
      target: ".claude/settings.local.json",
      status: "current",
      lanes: ["Bash", "PowerShell"],
      exactEntries: expectedEntries,
    });
  } finally { dispose(path); }
});

test("a source consumer never receives an automatic runner-permission repair", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);
    completeKickoff(path, "Source permissions stay ungranted", fakeDeps, "ready", "claude");
    const settings = join(path, ".claude", "settings.local.json");
    const bytes = "{\n  \"permissions\": {\n    \"allow\": [\n      \"Bash(git status *)\"\n    ]\n  }\n}\n";
    writeFileSync(settings, bytes);
    const observed = inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, runner: "claude" });
    assert.equal(observed.status, "ready");
    assert.equal(observed.runnerPermissions.status, "current");
    assert.deepEqual(observed.runnerPermissions.exactEntries, []);
    assert.equal(readFileSync(settings, "utf8"), bytes);
  } finally { dispose(path); }
});

test("a ready consumer with malformed permission shapes receives only the typed read-only repair plan", () => {
  for (const permissions of ["allow everything", null, { allow: "Bash(node *)" }]) {
    const path = root();
    try {
      initializeClaudeOnboardedRoot(path);
      completeKickoff(path, "Reject malformed runner permissions", fakeDeps, "ready", "claude");
      const settings = join(path, ".claude", "settings.local.json");
      const bytes = `${JSON.stringify({ unrelated: true, permissions }, null, 2)}\n`;
      writeFileSync(settings, bytes);
      const observed = inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, runner: "claude" });
      assert.equal(observed.status, "projection-drift");
      assert.equal(observed.runnerPermissions.status, "unavailable");
      assert.equal(observed.nextAction.executable, "node");
      assert.equal(observed.nextAction.argv[1], "plan-runner-permissions");
      assert.equal(observed.nextAction.mutation, false);
      assert.equal(readFileSync(settings, "utf8"), bytes);
    } finally { dispose(path); }
  }
});

test("source runner permission observation preserves lifecycle actions and ready-only fields", () => {
  const path = root();
  try {
    initializeClaudeOnboardedRoot(path);
    completeKickoff(path, "No source permission repair", fakeDeps, "ready", "claude");
    writeFileSync(join(path, ".claude", "settings.local.json"), "{\n  \"permissions\": {\n    \"allow\": [\n      \"Bash(git status *)\"\n    ]\n  }\n}\n");
    for (const intent of ["bootstrap", "session"]) {
      const observed = inspectProjectOnboardingV3({ rootDir: path, deps: fakeDeps, intent, runner: "claude" });
      assert.equal(observed.status, "ready");
      assert.equal(observed.runnerPermissions.status, "current");
      assert.deepEqual(observed.runnerPermissions.exactEntries, []);
      assert.equal(Object.prototype.hasOwnProperty.call(observed, "pushApprovalMode"), true);
      assert.equal(Object.prototype.hasOwnProperty.call(observed, "trustAnchorAvailability"), true);
      assert.deepEqual(requireProjectOnboardingReady({ rootDir: path, intent, runner: "claude", inspect: () => observed }), { schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent });
    }
  } finally { dispose(path); }
});

// NVA-B-ROUNDL-F4 regression, one test per remaining delete site. The
// ownership predicate `ownsPublishedOutput()` was wired into the manifest
// publication rollback only; three further sites still decided "this file is
// mine, delete it" from `{dev, ino}` alone. Identity alone cannot carry that
// decision: ext4 reallocates the lowest free inode number in the block group,
// so a file created immediately after an `unlink` commonly inherits the freed
// number, and the delete then destroys content the transaction never wrote.
// tmpfs draws inode numbers from a monotonic counter and never reuses one --
// which is exactly why this is invisible on a tmpfs `/tmp` and reproducible on
// the CI runner. Note what is NOT being tested here: two of these sites throw
// when the identity does not match, and that is no protection at all, because
// under reuse the identity DOES match. Each test therefore injects the reuse --
// the replacement file is reported under the inode number the transaction
// wrote -- so the identity check necessarily passes and ownership has to be
// decided on the bytes. Each test also pins the ordinary path: a file the site
// genuinely did write is still cleaned up, so the fix cannot trade a
// data-destruction bug for a leak.

test("F4 runtime probe cleanup preserves foreign content when the probe inode number is reused", () => {
  const path = root();
  try {
    const portable = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps });
    assert.equal(applyProjectOnboardingV3(portable, { rootDir: path, activate: true, deps: fakeDeps }).status, "applied");
    captureFirstRestartFixtureInput(path, fakeDeps);
    const runtime = planProjectOnboardingLifecycleV4({ rootDir: path, deps: fakeDeps, operation: "runtime", runner: "codex" });
    const digest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
    const nativeLstat = lstatSync;
    let probePath = null; let swapped = false; let probeIno = null;
    const reuse = {
      ...fakeDeps,
      renameSync(from, to) {
        renameSync(from, to);
        if (probePath === null && typeof to === "string" && to.includes(".pipeline-runtime-capability-")) probePath = to;
      },
      lstatSync(candidate) {
        const info = nativeLstat(candidate);
        if (probePath === null || candidate !== probePath) return info;
        if (!swapped) {
          swapped = true; probeIno = info.ino;
          unlinkSync(candidate);
          writeFileSync(candidate, "foreign probe content\n");
          return info;
        }
        return {
          dev: info.dev, ino: probeIno, nlink: info.nlink, mode: info.mode, size: info.size,
          isSymbolicLink: () => info.isSymbolicLink(),
          isFile: () => info.isFile(),
          isDirectory: () => info.isDirectory(),
        };
      },
    };
    const observed = applyProjectOnboardingLifecycleV4({
      rootDir: path, deps: reuse, operation: "runtime", planSha256: digest, activate: true, runner: "codex",
    });
    assert.equal(swapped, true, "the inode-reuse injection never fired");
    assert.equal(existsSync(probePath), true,
      `the probe cleanup deleted foreign content it never wrote: ${JSON.stringify(observed)}`);
    assert.equal(readFileSync(probePath, "utf8"), "foreign probe content\n");
  } finally { dispose(path); }
  // Ordinary path: a probe file this transaction really did write is still
  // removed, in every selected runtime target parent.
  const owned = root();
  try {
    initializeRuntimeProjectionRoot(owned);
    for (const directory of [owned, join(owned, ".codex"), join(owned, ".claude")]) {
      if (!existsSync(directory)) continue;
      assert.deepEqual(readdirSync(directory).filter((entry) => entry.includes("pipeline-runtime-capability")), [],
        `a runtime capability probe leaked into ${directory.slice(owned.length) || "the project root"}`);
    }
  } finally { dispose(owned); }
});

test("F4 manifest repair temporary cleanup preserves foreign content when the temporary inode number is reused", () => {
  const repairTemporaries = (rootPath) => {
    const directory = join(rootPath, ".claude");
    if (!existsSync(directory)) return [];
    return readdirSync(directory)
      .filter((entry) => entry.includes(".pipeline-manifest-repair-") && entry.endsWith(".tmp")).sort();
  };
  const path = root();
  try {
    initializeRuntimeProjectionRoot(path);
    const manifestPath = join(path, ".claude", "pipeline.yaml");
    unlinkSync(manifestPath);
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: path, deps: fakeDeps, runner: "codex" });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    const nativeLstat = lstatSync;
    let temporaryPath = null; let swapped = false; let temporaryIno = null;
    const reuse = {
      ...fakeDeps,
      openSync(target, ...args) {
        const fd = openSync(target, ...args);
        if (typeof target === "string" && target.includes(".pipeline-manifest-repair-") && target.endsWith(".tmp")) {
          temporaryPath = target;
        }
        return fd;
      },
      linkSync() {
        // The temporary is fully written and identity-bound at this point, so
        // the swap models a reuse race observed after the transaction's own
        // last write to it and before the failure path deletes it.
        swapped = true; temporaryIno = nativeLstat(temporaryPath).ino;
        unlinkSync(temporaryPath);
        writeFileSync(temporaryPath, "foreign temporary content\n");
        throw new Error("synthetic publication failure");
      },
      lstatSync(candidate) {
        const info = nativeLstat(candidate);
        if (!swapped || candidate !== temporaryPath) return info;
        return {
          dev: info.dev, ino: temporaryIno, nlink: info.nlink, mode: info.mode, size: info.size,
          isSymbolicLink: () => info.isSymbolicLink(),
          isFile: () => info.isFile(),
          isDirectory: () => info.isDirectory(),
        };
      },
    };
    const result = applyProjectOnboardingManifestRepairV4({
      runner: "codex", rootDir: path, planSha256: plan.planSha256, activate: true, deps: reuse,
    });
    // The publication temporary is addressed fd-relatively
    // (`/proc/self/fd/<n>/<name>`, see `boundDirectoryEntry`) and that
    // directory fd is closed before the call returns, so `temporaryPath` is
    // only usable DURING the transaction, for the injection above. Whether the
    // file survived is asked of the real directory instead -- a stale
    // fd-relative path answers "absent" for a file that is still on disk, and
    // would make this assertion pass no matter what the rollback did.
    assert.equal(swapped, true, "the inode-reuse injection never fired");
    const leftovers = repairTemporaries(path);
    assert.equal(leftovers.length, 1,
      `the temporary cleanup deleted foreign content it never wrote: ${JSON.stringify({ result, leftovers })}`);
    assert.equal(readFileSync(join(path, ".claude", leftovers[0]), "utf8"), "foreign temporary content\n");
    assert.equal(existsSync(manifestPath), false);
  } finally { dispose(path); }
  // Ordinary path: the same failure without the reuse still removes the
  // temporary this transaction wrote itself.
  const owned = root();
  try {
    initializeRuntimeProjectionRoot(owned);
    unlinkSync(join(owned, ".claude", "pipeline.yaml"));
    const plan = planProjectOnboardingManifestRepairV4({ rootDir: owned, deps: fakeDeps, runner: "codex" });
    let observed = false;
    const failing = {
      ...fakeDeps,
      openSync(target, ...args) {
        const fd = openSync(target, ...args);
        if (typeof target === "string" && target.includes(".pipeline-manifest-repair-") && target.endsWith(".tmp")) {
          observed = true;
        }
        return fd;
      },
      linkSync() { throw new Error("synthetic publication failure"); },
    };
    applyProjectOnboardingManifestRepairV4({
      runner: "codex", rootDir: owned, planSha256: plan.planSha256, activate: true, deps: failing,
    });
    assert.equal(observed, true, "the repair temporary was never observed");
    assert.deepEqual(repairTemporaries(owned), [],
      "the failure path must still delete the temporary it wrote itself");
  } finally { dispose(owned); }
});

// NVA-B-ROUNDN F-B. `applyProjectOnboardingManifestRepair` is the V3 twin of
// the V4 transaction above, and its catch block deleted the publication
// temporary on NOTHING -- not content, not even identity -- on the line
// directly above the site that already calls `ownsPublishedOutput()`. The
// commit that claimed to "decide delete ownership by content at every rollback
// site" left it untouched. Same injection as above, for the same reason: under
// inode reuse the replacement file is reported under the temporary's own inode
// number, so an identity check would necessarily pass and ownership has to be
// decided on the bytes. Both directions are pinned, so the fix cannot trade a
// data-destruction bug for a leak.
test("F-B V3 manifest repair temporary cleanup preserves foreign content when the temporary inode number is reused", () => {
  const repairTemporaries = (rootPath) => {
    const directory = join(rootPath, ".claude");
    if (!existsSync(directory)) return [];
    return readdirSync(directory)
      .filter((entry) => entry.includes(".pipeline-manifest-repair-") && entry.endsWith(".tmp")).sort();
  };
  const path = readyManifestFixture();
  try {
    const plan = planProjectOnboardingManifestRepair({ rootDir: path, deps: fakeDeps });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    const nativeLstat = lstatSync;
    let temporaryPath = null; let swapped = false; let temporaryIno = null;
    const reuse = {
      ...fakeDeps,
      writeFileSync(target, bytes, options) {
        writeFileSync(target, bytes, options);
        if (typeof target === "string" && target.includes(".pipeline-manifest-repair-") && target.endsWith(".tmp")) {
          temporaryPath = target;
        }
      },
      linkSync() {
        // The temporary is fully written and identity-bound at this point, so
        // the swap models a reuse race observed after the transaction's own
        // last write to it and before the failure path deletes it.
        swapped = true; temporaryIno = nativeLstat(temporaryPath).ino;
        unlinkSync(temporaryPath);
        writeFileSync(temporaryPath, "foreign temporary content\n");
        throw new Error("synthetic publication failure");
      },
      lstatSync(candidate) {
        const info = nativeLstat(candidate);
        if (!swapped || candidate !== temporaryPath) return info;
        return {
          dev: info.dev, ino: temporaryIno, nlink: info.nlink, mode: info.mode, size: info.size,
          isSymbolicLink: () => info.isSymbolicLink(),
          isFile: () => info.isFile(),
          isDirectory: () => info.isDirectory(),
        };
      },
    };
    const result = applyProjectOnboardingManifestRepair({
      runner: "codex", rootDir: path, planSha256: plan.planSha256, activate: true, deps: reuse,
    });
    assert.equal(swapped, true, "the inode-reuse injection never fired");
    assert.equal(result.status, "rolled-back", JSON.stringify(result));
    const leftovers = repairTemporaries(path);
    assert.equal(leftovers.length, 1,
      `the temporary cleanup deleted foreign content it never wrote: ${JSON.stringify({ result, leftovers })}`);
    assert.equal(readFileSync(join(path, ".claude", leftovers[0]), "utf8"), "foreign temporary content\n");
    assert.equal(existsSync(join(path, ".claude", "pipeline.yaml")), false);
  } finally { dispose(path); }
  // Ordinary path: the same failure WITHOUT the reuse still removes the
  // temporary this transaction wrote itself.
  const owned = readyManifestFixture();
  try {
    const plan = planProjectOnboardingManifestRepair({ rootDir: owned, deps: fakeDeps });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    let observed = false;
    const failing = {
      ...fakeDeps,
      writeFileSync(target, bytes, options) {
        writeFileSync(target, bytes, options);
        if (typeof target === "string" && target.includes(".pipeline-manifest-repair-") && target.endsWith(".tmp")) {
          observed = true;
        }
      },
      linkSync() { throw new Error("synthetic publication failure"); },
    };
    const result = applyProjectOnboardingManifestRepair({
      runner: "codex", rootDir: owned, planSha256: plan.planSha256, activate: true, deps: failing,
    });
    assert.equal(observed, true, "the repair temporary was never written");
    assert.equal(result.status, "rolled-back", JSON.stringify(result));
    assert.deepEqual(repairTemporaries(owned), [],
      "the failure path must still delete the temporary it wrote itself");
    assert.equal(existsSync(join(owned, ".claude", "pipeline.yaml")), false);
  } finally { dispose(owned); }
});

// NVA-B-UNLINK-1. `applyProjectOnboardingManifestRepair` used to assign
// `published` only AFTER `fs.unlinkSync(temp)` returned, on the same crammed
// line as the `fs.linkSync` that made the target live
// (`fs.linkSync(temp, target); fs.unlinkSync(temp); temp = null; published =
// target;`). A throwing `unlinkSync(temp)` right there left `published` at
// its initial `null`, so the catch had nothing to roll back while the target
// was in fact live at its path -- the function returned `status:
// "rolled-back"` for a manifest that was genuinely published. This asserts
// the item's own Acceptance invariant in typed form: whatever status is
// reported, it must match what is actually on disk.
test("NVA-B-UNLINK-1 V3 manifest repair does not claim rolled-back while a throwing temporary unlink leaves the target published", () => {
  const path = readyManifestFixture();
  try {
    const plan = planProjectOnboardingManifestRepair({ rootDir: path, deps: fakeDeps });
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    const throwing = {
      ...fakeDeps,
      unlinkSync(candidate) {
        if (typeof candidate === "string" && candidate.includes(".pipeline-manifest-repair-") && candidate.endsWith(".tmp")) {
          throw new Error("synthetic temporary-unlink failure");
        }
        return unlinkSync(candidate);
      },
    };
    const result = applyProjectOnboardingManifestRepair({
      runner: "codex", rootDir: path, planSha256: plan.planSha256, activate: true, deps: throwing,
    });
    const target = join(path, ".claude", "pipeline.yaml");
    const targetIsOurs = existsSync(target) && sha256(readFileSync(target, "utf8")) === plan.generated.sha256;
    // The item's own Acceptance point 1, typed: a "rolled-back" claim must
    // never coexist with the target still holding this transaction's own
    // published bytes.
    if (result.status === "rolled-back") {
      assert.equal(targetIsOurs, false,
        `status claims rolled-back but the target is still published with this transaction's own content: ${JSON.stringify(result)}`);
    }
    // The concrete shape this fix produces: publication is real and stays
    // real (the transaction cannot safely delete a target while its
    // temporary is still hard-linked to it -- nlink stays 2, so the existing
    // content-bound ownsPublishedOutput() correctly refuses), and the status
    // says so instead of claiming a rollback that did not happen.
    assert.equal(targetIsOurs, true, `the target should still be published with the generated bytes: ${JSON.stringify(result)}`);
    assert.equal(result.status, "rollback-failed", JSON.stringify(result));
  } finally { dispose(path); }
});

test("F4 portable rollback preserves foreign content when a created target's inode number is reused", () => {
  const path = root();
  const nativeLstat = lstatSync;
  let writes = 0; let firstTarget = null; let firstIno = null; let swapped = false;
  const reuse = {
    ...fakeDeps,
    writeFileSync(target, bytes, options) {
      writes += 1;
      if (writes === 1) { firstTarget = target; writeFileSync(target, bytes, options); return; }
      firstIno = nativeLstat(firstTarget).ino;
      unlinkSync(firstTarget);
      writeFileSync(firstTarget, "foreign target bytes\n");
      swapped = true;
      throw new Error("synthetic inode-reuse race");
    },
    lstatSync(candidate) {
      const info = nativeLstat(candidate);
      if (!swapped || candidate !== firstTarget) return info;
      return {
        dev: info.dev, ino: firstIno, nlink: info.nlink, mode: info.mode, size: info.size,
        isSymbolicLink: () => info.isSymbolicLink(),
        isFile: () => info.isFile(),
        isDirectory: () => info.isDirectory(),
      };
    },
  };
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: reuse });
    const applied = applyProjectOnboardingV3(plan, { rootDir: path, activate: true, deps: reuse });
    assert.equal(swapped, true, "the inode-reuse injection never fired");
    assert.equal(applied.status, "rollback-failed", JSON.stringify(applied));
    assert.equal(existsSync(firstTarget), true, "the rollback deleted foreign content it never wrote");
    assert.equal(readFileSync(firstTarget, "utf8"), "foreign target bytes\n");
  } finally { dispose(path); }
  // Ordinary path: a rollback over targets this transaction really did write
  // still removes every one of them. (`post-git failure rolls every generated
  // preimage back` above covers the same site from the other direction.)
  const ownedRoot = root(); let ownedWrites = 0;
  const failingLate = {
    ...fakeDeps,
    writeFileSync(target, bytes, options) {
      ownedWrites += 1;
      if (ownedWrites === 3) throw new Error("synthetic late write failure");
      writeFileSync(target, bytes, options);
    },
  };
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: ownedRoot, deps: failingLate });
    const applied = applyProjectOnboardingV3(plan, { rootDir: ownedRoot, activate: true, deps: failingLate });
    assert.equal(applied.status, "rolled-back", JSON.stringify(applied));
    assert.deepEqual(names(ownedRoot), [], "the rollback must still delete every target it wrote itself");
  } finally { dispose(ownedRoot); }
});

// D47 (PO decision 2026-10-27): digest-bound evidence bytes must survive a checkout with
// core.autocrlf=true. Onboarding seeds line-ending attributes for the evidence paths into a
// project that owns no .gitattributes, and only ASKS (mutation:false) for a project that does.
const D47_ATTRIBUTE_LINES = ["specs/**/evidence/** text eol=lf", "evidence/** text eol=lf"];
const D47_ATTRIBUTE_SEED = `${D47_ATTRIBUTE_LINES.join("\n")}\n`;
const GF16_26_LINGUIST_LINES = ["evidence/** linguist-generated=true", "specs/**/evidence/** linguist-generated=true"];
const GF16_26_FULL_ATTRIBUTE_SEED = `${[...D47_ATTRIBUTE_LINES, ...GF16_26_LINGUIST_LINES].join("\n")}\n`;
const d47Apply = (path) => applyProjectOnboardingV3(
  planProjectOnboardingV3({ runner: "codex", rootDir: path, deps: fakeDeps }),
  { rootDir: path, activate: true, deps: fakeDeps },
);

test("D47-GA-1 a fresh onboarding seeds .gitattributes with exactly the evidence line-ending lines, and git agrees", async () => {
  const { appendEvidenceLinguistAttributes } = await import("./onboarding-scaffold-paths.mjs");
  assert.equal(typeof appendEvidenceLinguistAttributes, "function", "GF16-26: onboarding-scaffold-paths exports appendEvidenceLinguistAttributes");
  const once = appendEvidenceLinguistAttributes("* text=auto\n");
  assert.equal(once, `* text=auto\n${GF16_26_LINGUIST_LINES.join("\n")}\n`);
  assert.equal(appendEvidenceLinguistAttributes(once), once, "GF16-26: appending linguist-generated lines is idempotent");
  assert.equal(
    appendEvidenceLinguistAttributes("evidence/** linguist-generated=true\n"),
    "evidence/** linguist-generated=true\nspecs/**/evidence/** linguist-generated=true\n",
    "GF16-26: existing line is not duplicated",
  );
  const fresh = root();
  try {
    hostGit(fresh, ["init", "--initial-branch=main"]);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: fresh, deps: fakeDeps });
    assert.equal(plan.targets.some((target) => target.path === ".gitattributes"), true, "a project without .gitattributes gets a seed target");
    const applied = applyProjectOnboardingV3(plan, { rootDir: fresh, activate: true, deps: fakeDeps });
    assert.equal(applied.status, "applied");
    assert.equal(readFileSync(join(fresh, ".gitattributes"), "utf8"), GF16_26_FULL_ATTRIBUTE_SEED, "GF16-26: seeded .gitattributes carries eol=lf and linguist-generated=true lines");
    assert.equal(Object.prototype.hasOwnProperty.call(applied, "projectAttributesGapAction"), false, "a fresh seed needs no ask");
    const attr = (candidate) => spawnSync("git", ["check-attr", "text", "eol", "linguist-generated", "--", candidate], { cwd: fresh, encoding: "utf8" }).stdout;
    for (const candidate of ["specs/f1/evidence/a.log", "specs/f1/evidence/sub/b.json", "evidence/c.log"]) {
      assert.match(attr(candidate), /text: set/u, `git must set text for ${candidate}`);
      assert.match(attr(candidate), /eol: lf/u, `git must set eol=lf for ${candidate}`);
      assert.match(attr(candidate), /linguist-generated: true/u, `GF16-26: git must set linguist-generated=true for ${candidate}`);
    }
    assert.match(attr("src/app.js"), /text: unspecified/u, "unrelated paths stay untouched");
    assert.match(attr("src/app.js"), /linguist-generated: unspecified/u, "unrelated paths keep linguist-generated unspecified");
  } finally { dispose(fresh); }
});

test("D47-GA-2 a root holding only the seeded .gitattributes is planned without rewriting it: no target, no duplicate lines, bytes unchanged", () => {
  const fresh = root();
  try {
    writeFileSync(join(fresh, ".gitattributes"), D47_ATTRIBUTE_SEED);
    const applied = d47Apply(fresh);
    assert.equal(applied.status, "applied");
    const after = readFileSync(join(fresh, ".gitattributes"), "utf8");
    assert.equal(after, D47_ATTRIBUTE_SEED);
    assert.equal(after.split("\n").filter((line) => line === D47_ATTRIBUTE_LINES[0]).length, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(applied, "projectAttributesGapAction"), false);
  } finally { dispose(fresh); }
});

test("D47-GA-6 an empty owned .gitattributes is asked for both exact lines and stays empty", () => {
  const owned = root();
  try {
    writeFileSync(join(owned, ".gitattributes"), "");
    const applied = d47Apply(owned);
    for (const line of D47_ATTRIBUTE_LINES) assert.ok(applied.projectAttributesGapAction.guidance.includes(line));
    assert.equal(readFileSync(join(owned, ".gitattributes"), "utf8"), "");
  } finally { dispose(owned); }
});

test("D47-GA-7 the plan target for a fresh root is kind project-attributes and sorts before .gitignore", () => {
  const fresh = root();
  try {
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: fresh, deps: fakeDeps });
    const paths = plan.targets.map((target) => target.path);
    assert.ok(paths.indexOf(".gitattributes") >= 0 && paths.indexOf(".gitattributes") < paths.indexOf(".gitignore"));
    assert.equal(plan.targets.find((target) => target.path === ".gitattributes").kind, "project-attributes");
  } finally { dispose(fresh); }
});

test("D47-GA-8 surrounding whitespace on an owned line still counts as present", () => {
  const owned = root();
  try {
    writeFileSync(join(owned, ".gitattributes"), `  ${D47_ATTRIBUTE_LINES[0]}  \n\t${D47_ATTRIBUTE_LINES[1]}\n`);
    assert.equal(Object.prototype.hasOwnProperty.call(d47Apply(owned), "projectAttributesGapAction"), false);
  } finally { dispose(owned); }
});

test("D47-GA-9 the ask is an acknowledgment input named projectAttributesGapAcknowledged", () => {
  const owned = root();
  try {
    writeFileSync(join(owned, ".gitattributes"), "* text=auto\n");
    const ask = d47Apply(owned).projectAttributesGapAction;
    assert.equal(ask.input.name, "projectAttributesGapAcknowledged");
    assert.equal(ask.requiresConfirmation, false);
  } finally { dispose(owned); }
});

test("D47-GA-10 an owned .gitattributes does not stop .gitignore from being seeded", () => {
  const owned = root();
  try {
    writeFileSync(join(owned, ".gitattributes"), "* text=auto\n");
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: owned, deps: fakeDeps });
    assert.equal(plan.targets.some((target) => target.path === ".gitattributes"), false);
    assert.equal(plan.targets.some((target) => target.path === ".gitignore"), true);
  } finally { dispose(owned); }
});

test("D47-GA-11 a fresh apply seeds both .gitattributes and .gitignore and neither appears as an ask", () => {
  const fresh = root();
  try {
    const applied = d47Apply(fresh);
    assert.equal(existsSync(join(fresh, ".gitattributes")), true);
    assert.equal(existsSync(join(fresh, ".gitignore")), true);
    assert.equal(Object.prototype.hasOwnProperty.call(applied, "projectAttributesGapAction"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(applied, "projectIgnoreGapAction"), false);
  } finally { dispose(fresh); }
});

test("D47-GA-12 a line with different inner spacing is not the exact line and is asked for", () => {
  const owned = root();
  try {
    writeFileSync(join(owned, ".gitattributes"), "evidence/**  text eol=lf\nspecs/**/evidence/** text  eol=lf\n");
    const ask = d47Apply(owned).projectAttributesGapAction;
    for (const line of D47_ATTRIBUTE_LINES) assert.ok(ask.guidance.includes(line));
  } finally { dispose(owned); }
});

test("D47-GA-3 an owned .gitattributes that already carries the lines gets no ask and stays byte-identical", () => {
  const complete = root();
  try {
    const bytes = `* text=auto\n${D47_ATTRIBUTE_LINES[1]}\n*.sh text eol=lf\n${D47_ATTRIBUTE_LINES[0]}\n`;
    writeFileSync(join(complete, ".gitattributes"), bytes);
    const applied = d47Apply(complete);
    assert.equal(applied.status, "applied");
    assert.equal(Object.prototype.hasOwnProperty.call(applied, "projectAttributesGapAction"), false);
    assert.equal(readFileSync(join(complete, ".gitattributes"), "utf8"), bytes);
  } finally { dispose(complete); }
});

test("D47-GA-4 an owned .gitattributes that lacks the lines gets a mutation:false ask naming the exact lines, bytes untouched", () => {
  const owned = root();
  try {
    const bytes = "* text=auto\n";
    writeFileSync(join(owned, ".gitattributes"), bytes);
    const applied = d47Apply(owned);
    assert.equal(applied.status, "applied");
    const ask = applied.projectAttributesGapAction;
    assert.equal(ask.kind, "collect-input");
    assert.equal(ask.mutation, false);
    for (const line of D47_ATTRIBUTE_LINES) assert.ok(ask.guidance.includes(line), `the ask names ${line}`);
    assert.equal(readFileSync(join(owned, ".gitattributes"), "utf8"), bytes, "the ask never mutates the file it asks about");
  } finally { dispose(owned); }
});

test("D47-GA-5 an owned .gitattributes with other content is never rewritten, and a partial file is asked for only the missing line", () => {
  const owned = root();
  try {
    const bytes = `*.sh text eol=lf\r\n${D47_ATTRIBUTE_LINES[1]}\r\n`;
    writeFileSync(join(owned, ".gitattributes"), bytes);
    const plan = planProjectOnboardingV3({ runner: "codex", rootDir: owned, deps: fakeDeps });
    assert.equal(plan.targets.some((target) => target.path === ".gitattributes"), false, "an owned file is never a target");
    const applied = applyProjectOnboardingV3(plan, { rootDir: owned, activate: true, deps: fakeDeps });
    assert.equal(readFileSync(join(owned, ".gitattributes"), "utf8"), bytes, "byte-identical, CRLF included");
    const ask = applied.projectAttributesGapAction;
    assert.ok(ask.guidance.includes(D47_ATTRIBUTE_LINES[0]));
    // line [1] is a suffix of line [0], so look for it as a standalone token only
    assert.doesNotMatch(ask.guidance, /(?<![\w/*])evidence\/\*\* text eol=lf/u, "the line already present is not asked for again");
  } finally { dispose(owned); }
});

export const FRESH_ENROLLMENT_REGRESSION_CASES = [
  {id:"FRB001",name:"fresh public portable apply in empty and existing Git roots creates no retirement",run:()=>{
    for(const initialized of [false,true]){const path=root();try{
      if(initialized)assert.equal(spawnSync("git",["init","--initial-branch=main"],{cwd:path}).status,0);
      assert.equal(observeOnboardingEnrollmentHistory({rootDir:path}).retained,false);
      const plan=planProjectOnboardingV3({rootDir:path,runner:"codex"});assert.equal(plan.status,"ready");
      const result=applyProjectOnboardingV3(plan,{rootDir:path,activate:true});assert.equal(result.status,"applied",JSON.stringify(result));
      assert.equal(result.governanceEnrollment.state,"active");assert.equal(readGovernanceEnrollmentRetirement({rootDir:path}),null);
      assert.equal(readOnboardingIntakeCheckpoint({rootDir:path}).status,"absent");
      assert.equal(existsSync(join(path,".agent-pipeline/enrollment-git-creation-barrier.json")),false);
    }finally{dispose(path);}}
  }},
  {id:"FRB002",name:"retained non-Git public bootstrap refuses before mutation and offers explicit recovery",run:()=>{
    const path=root();try{mkdirSync(join(path,".agent-pipeline"));const retained=join(path,".agent-pipeline/onboarding-consent.json"),bytes=Buffer.from('{"retained":"fixture"}\n');writeFileSync(retained,bytes);
      const plan=planProjectOnboardingV3({rootDir:path,runner:"codex"});assert.equal(plan.status,"ready");
      const result=applyProjectOnboardingV3(plan,{rootDir:path,activate:true});assert.equal(result.status,"activation-required",JSON.stringify(result));
      assert.equal(result.diagnostics[0].code,"retained_enrollment_history");assert.ok(result.nextAction.argv.includes("plan-enrollment-git-creation"));
      assert.equal(existsSync(join(path,".git")),false);assert.deepEqual(readFileSync(retained),bytes);assert.deepEqual(readdirSync(path),[".agent-pipeline"]);
    }finally{dispose(path);}
  }},
  {id:"FRB003",name:"real retired public route requires fresh consent and cannot restore old approval",run:()=>{
    const path=root();try{
      const plan=planProjectOnboardingV3({rootDir:path,runner:"codex"});assert.equal(applyProjectOnboardingV3(plan,{rootDir:path,activate:true}).status,"applied");
      const statePath=join(path,"project/pipeline-state.json"),state={schema:"pipeline.state.v0",activeFeature:{id:"offline-fixture",planPath:"specs/offline-fixture/prd.md",phase:"implementation"},planApproved:true,planApproval:{approvedBy:"disposable-fixture",approvedAt:"2026-09-29T00:00:00.000Z"}};writeFileSync(statePath,JSON.stringify(state)+"\n");
      const controller=createGovernanceScopeController({hostStateRoot:join(path,"unused-host")}),decision=controller.planDecision({rootDir:path,decision:"decline",by:"disposable-fixture"});const declined=controller.applyDecision(decision,{activate:true,planSha256:decision.planSha256});assert.equal(declined.state,"declined");
      const config=readFileSync(join(path,".git/config")),digest=createHash("sha256").update(config).digest("hex"),writer=PLUGIN_PIPELINE_STATE_SCRIPT;
      const args=["--root",path,"--scope-key",declined.scopeKey,"--barrier-sha256",digest,"--by","disposable-fixture"];
      // Host fact (measured): retire-enrollment fails WT-GIT-FAILED on a Git root with no HEAD commit.
      const firstBase=spawnSync("git",["-c","user.name=fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-m","test: fixture base","-m","AI-Assisted: true\nDispatch: ALF-C-P7-05C (goldfish)"],{cwd:path,encoding:"utf8"});assert.equal(firstBase.status,0,firstBase.stderr);
      const retired=spawnSync(process.execPath,[writer,"retire-enrollment",...args],{cwd:path,encoding:"utf8"});assert.equal(retired.status,0,retired.stderr);
      const stateBytes=readFileSync(statePath),checkpoint=readOnboardingIntakeCheckpoint({rootDir:path});assert.equal(derivePlanLifecycle(JSON.parse(stateBytes)).approvalCurrent,false);assert.equal(checkpoint.value.consent,null);
      const observed=inspectProjectOnboardingV3Core({rootDir:path,runner:"codex",intent:"bootstrap"});assert.equal(observed.status,"intake-required",JSON.stringify(observed));
      const declinedActivation=spawnSync(process.execPath,[writer,"activate-enrollment",...args],{cwd:path,encoding:"utf8"});assert.equal(declinedActivation.status,2);assert.match(declinedActivation.stderr,/ER-FRESH-CONSENT/);
      const repeat=planProjectOnboardingV3({rootDir:path,runner:"codex"});applyProjectOnboardingV3(repeat,{rootDir:path,activate:true});
      assert.equal(controller.observe({rootDir:path}).state,"declined");assert.deepEqual(readFileSync(statePath),stateBytes);assert.equal(readOnboardingIntakeCheckpoint({rootDir:path}).sha256,checkpoint.sha256);assert.equal(readGovernanceEnrollmentRetirement({rootDir:path}).phase,"pending");
    }finally{dispose(path);}
    const readyPath=root();try{
      const portable=planProjectOnboardingV3({rootDir:readyPath,runner:"claude"});assert.equal(applyProjectOnboardingV3(portable,{rootDir:readyPath,activate:true}).status,"applied");
      // Host fact (measured): writer routes (discard-feature) fail WT-GIT-FAILED on a Git root with no HEAD commit; the active GIT-03 commit-msg hook requires the trailer block.
      const baseCommit=spawnSync("git",["-c","user.name=fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-m","test: fixture base","-m","AI-Assisted: true\nDispatch: ALF-C-P7-05C (goldfish)"],{cwd:readyPath,encoding:"utf8"});assert.equal(baseCommit.status,0,baseCommit.stderr);
      const runtime=planProjectOnboardingLifecycleV4({rootDir:readyPath,runner:"claude",operation:"runtime"}),runtimeDigest=runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256")+1];
      assert.equal(applyProjectOnboardingLifecycleV4({rootDir:readyPath,runner:"claude",operation:"runtime",planSha256:runtimeDigest,activate:true}).status,"intake-required");
      const idleStatePath=join(readyPath,"project/pipeline-state.json");writeFileSync(idleStatePath,JSON.stringify({schema:"pipeline.state.v0",activeFeature:{id:"retirement-fixture",planPath:"specs/retirement-fixture/prd.md",phase:"design"},planApproved:false})+"\n");
      const discarded=spawnSync(process.execPath,[PLUGIN_PIPELINE_STATE_SCRIPT,"discard-feature","--by","disposable-fixture","--reason","retirement regression idle transition"],{cwd:readyPath,encoding:"utf8"});assert.equal(discarded.status,0,discarded.stderr);
      assert.equal(inspectProjectOnboardingV3Core({rootDir:readyPath,runner:"claude",intent:"bootstrap"}).status,"ready");
      const controller=createGovernanceScopeController({hostStateRoot:join(readyPath,"unused-host")}),decision=controller.planDecision({rootDir:readyPath,decision:"decline",by:"disposable-fixture"}),declined=controller.applyDecision(decision,{activate:true,planSha256:decision.planSha256});
      const digest=createHash("sha256").update(readFileSync(join(readyPath,".git/config"))).digest("hex"),args=["--root",readyPath,"--scope-key",declined.scopeKey,"--barrier-sha256",digest,"--by","disposable-fixture"];
      const retired=spawnSync(process.execPath,[PLUGIN_PIPELINE_STATE_SCRIPT,"retire-enrollment",...args],{cwd:readyPath,encoding:"utf8"});assert.equal(retired.status,0,retired.stderr);
      const pending=readGovernanceEnrollmentRetirement({rootDir:readyPath});assert.equal(pending.phase,"pending");assert.equal(readOnboardingIntakeCheckpoint({rootDir:readyPath}).value.consent,null);
      const refused=spawnSync(process.execPath,[PLUGIN_PIPELINE_STATE_SCRIPT,"activate-enrollment",...args],{cwd:readyPath,encoding:"utf8"});assert.equal(refused.status,2);assert.match(refused.stderr,/ER-FRESH-CONSENT/);
      recordConsentGiven({rootDir:readyPath});const consent=applyOnboardingIntakeConsent({rootDir:readyPath,granted:true,language:"en",profile:"feature",text:"Explicit disposable reenrollment request.",activate:true});assert.equal(consent.checkpoint.consent.granted,true);
      const observed=inspectProjectOnboardingV3Core({rootDir:readyPath,runner:"claude",intent:"bootstrap"});assert.equal(observed.status,"enrollment-activation-required",JSON.stringify(observed));
      const action=observed.nextAction;assert.equal(action.mutation,true);assert.equal(action.requiresConfirmation,true);assert.ok(action.argv.includes("activate-enrollment"));
      assert.equal(isSanctionedLifecycleCommand(renderProjectOnboardingAction(action),readyPath,{runner:"claude"}),true);
      const activated=spawnSync(action.executable,action.argv,{cwd:readyPath,encoding:"utf8"});assert.equal(activated.status,0,activated.stderr);assert.equal(JSON.parse(activated.stdout).status,"active");
      assert.equal(controller.observe({rootDir:readyPath}).state,"active");assert.equal(readGovernanceEnrollmentRetirement({rootDir:readyPath}).phase,"active");const idleState=JSON.parse(readFileSync(idleStatePath));assert.equal(idleState.planApproved,false);assert.equal(idleState.planApproval,undefined);assert.notEqual(derivePlanLifecycle(idleState).approvalCurrent,true);
      assert.equal(inspectProjectOnboardingV3Core({rootDir:readyPath,runner:"claude",intent:"bootstrap"}).status,"ready");assert.equal(readOnboardingIntakeCheckpoint({rootDir:readyPath}).value.consent.granted,true);
    }finally{dispose(readyPath);}
  }},
  {id:"FRB004",name:"fresh rollback restores owned empty root and preserves foreign concurrent Git bytes",run:()=>{
    for(const concurrent of [false,true]){const path=root();try{
      const failing={writeFileSync:(target,bytes,options)=>{if(concurrent)writeFileSync(join(path,".git/concurrent-fixture"),"foreign exact bytes");throw new Error("directed scaffold write failure");}};
      const plan=planProjectOnboardingV3({rootDir:path,runner:"codex",deps:failing});const result=applyProjectOnboardingV3(plan,{rootDir:path,activate:true,deps:failing});assert.equal(result.status,concurrent?"rollback-failed":"rolled-back",JSON.stringify(result));
      if(concurrent){assert.equal(readFileSync(join(path,".git/concurrent-fixture"),"utf8"),"foreign exact bytes");assert.match(result.diagnostics[0].message,/created Git control tree changed/);}else assert.deepEqual(readdirSync(path),[]);
    }finally{dispose(path);}}
  }},
  // standalone: not registered in the 216-callback sharded suite (216 = 6 shards x 2 chunks x 18 is a closed partition
  // contract, EXPECTED_CASE_COUNT); executed by plugins/pipeline-core/lib/pins/first-enrollment-enters-retirement-before-consent.test.mjs.
  {id:"OBC298",standalone:true,name:"first enrollment of a never-enrolled repository never enters retirement before consent",run:()=>{
    for(const initialized of [false,true]){const path=root();try{
      if(initialized)assert.equal(spawnSync("git",["init","--initial-branch=main"],{cwd:path}).status,0);
      assert.equal(observeOnboardingEnrollmentHistory({rootDir:path}).retained,false);assert.equal(readGovernanceEnrollmentRetirement({rootDir:path}),null);
      const plan=planProjectOnboardingV3({rootDir:path,runner:"claude"});assert.equal(plan.status,"ready");
      const result=applyProjectOnboardingV3(plan,{rootDir:path,activate:true});assert.equal(result.status,"applied",JSON.stringify(result));
      assert.equal(result.governanceEnrollment.state,"active");
      const controller=createGovernanceScopeController({hostStateRoot:join(path,"unused-host")});assert.equal(controller.observe({rootDir:path}).state,"active");
      assert.equal(readGovernanceEnrollmentRetirement({rootDir:path}),null);assert.equal(readOnboardingIntakeCheckpoint({rootDir:path}).status,"absent");
      assert.equal(existsSync(join(path,".agent-pipeline/enrollment-git-creation-barrier.json")),false);
    }finally{dispose(path);}}
  }},
];
for(const entry of FRESH_ENROLLMENT_REGRESSION_CASES)if(entry.standalone!==true)test(entry.name,entry.run);

// Reinstall after project-uninstall (W7-REINSTALL-AFTER-UNINSTALL; backlog item
// 2026-10-30-no-route-back-to-install-after-project-uninstall, decision D206).
// Twelve callbacks so the closed partition (SHARD_COUNT x CHUNK_COUNT = 12) keeps
// an integer CASES_PER_CHILD: 228 + 12 = 240 = 12 x 20.
const RIU_OWNED_PATHS = [".claude/pipeline.json", ".claude/pipeline.yaml", "project/pipeline.json", "project/pipeline.yaml"];
const RIU_STATE = { schema: "pipeline.state.v0", activeFeature: { id: "riu-fixture", planPath: "specs/riu-fixture/prd.md", phase: "design" }, planApproved: false, closedFeatures: [{ id: "closed-before-uninstall" }] };
const riuOnboardedRoot = ({ withState = false } = {}) => {
  const path = root();
  const portable = planProjectOnboardingV3({ rootDir: path, runner: "claude" });
  assert.equal(applyProjectOnboardingV3(portable, { rootDir: path, activate: true }).status, "applied");
  const base = spawnSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-m", "test: fixture base", "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"], { cwd: path, encoding: "utf8" });
  assert.equal(base.status, 0, base.stderr);
  const runtime = planProjectOnboardingLifecycleV4({ rootDir: path, runner: "claude", operation: "runtime" });
  const digest = runtime.nextAction.argv[runtime.nextAction.argv.indexOf("--plan-sha256") + 1];
  assert.equal(applyProjectOnboardingLifecycleV4({ rootDir: path, runner: "claude", operation: "runtime", planSha256: digest, activate: true }).status, "intake-required");
  let stateBytes = null;
  if (withState) { stateBytes = `${JSON.stringify(RIU_STATE)}\n`; writeFileSync(join(path, "project/pipeline-state.json"), stateBytes); }
  return { path, stateBytes };
};
// The consumer sequence: onboard, project-uninstall plan, project-uninstall apply.
const riuUninstalledRoot = (options) => {
  const onboarded = riuOnboardedRoot(options);
  const before = Object.fromEntries(RIU_OWNED_PATHS.map((relative) => [relative, readFileSync(join(onboarded.path, relative), "utf8")]));
  const controller = createProjectUninstallController({ hostStateRoot: join(onboarded.path, "unused-host") });
  const uninstallPlan = controller.plan({ rootDir: onboarded.path });
  assert.deepEqual(uninstallPlan.conflicts, []);
  const uninstalled = controller.apply(uninstallPlan, { activate: true, planSha256: uninstallPlan.planSha256 });
  assert.equal(uninstalled.status, "uninstalled");
  return { ...onboarded, before, uninstallPlan, journalPath: uninstalled.journalPath };
};
const riuInspect = (path, runner = "claude") => inspectProjectOnboardingV3Core({ rootDir: path, runner, intent: "bootstrap" });
const riuRead = (path, relative) => readFileSync(join(path, relative), "utf8");
const riuInvalidateManifests = (path) => {
  for (const relative of [".claude/pipeline.yaml", "project/pipeline.yaml"]) {
    const text = riuRead(path, relative);
    assert.ok(text.includes("    mode: blocking"));
    writeFileSync(join(path, relative), text.replace("    mode: blocking", "    mode: not-a-mode"));
  }
  const loaded = loadManifest(path);
  assert.equal(loaded.status, "invalid");
  assert.notEqual(loaded.repair?.available, true);
};
// Follow the controlling actions the way an operator does: run each non-mutating one, take the action it names next.
const riuFollow = (path, first) => {
  const verbs = [first.argv[1]]; let action = first;
  for (let step = 0; step < 6 && action.mutation !== true; step += 1) {
    const verb = action.argv[1];
    const out = verb === "plan-reinstall" ? planProjectOnboardingReinstall({ rootDir: path })
      : verb === "plan-manifest-repair" ? planProjectOnboardingManifestRepairV4({ rootDir: path, runner: "claude" })
        : verb === "plan-source-recovery" ? planProjectOnboardingSourceRecoveryV4({ rootDir: path, runner: "claude" })
          : verb === "inspect" ? riuInspect(path) : null;
    assert.ok(out !== null, `unexpected controlling verb ${verb}`);
    const next = out.nextAction ?? out.applyAction ?? null;
    if (next === null) return { verbs, terminal: out, action: null };
    verbs.push(next.argv[1]); action = next;
  }
  return { verbs, terminal: null, action };
};
const REINSTALL_AFTER_UNINSTALL_CASES = [
  { name: "RIU-01 anchor: after project-uninstall inspect names the reinstall route and its apply regenerates exactly the pre-uninstall projections", run: () => {
    const f = riuUninstalledRoot(); try {
      const inspected = riuInspect(f.path);
      assert.equal(inspected.status, "partial"); assert.equal(inspected.diagnostics[0].code, "manifest_invalid");
      assert.equal(inspected.nextAction.argv[1], "plan-reinstall"); assert.equal(inspected.nextAction.mutation, false);
      const plan = planProjectOnboardingReinstall({ rootDir: f.path });
      assert.equal(plan.status, "ready", JSON.stringify(plan)); assert.equal(plan.case, "after-uninstall"); assert.equal(plan.mutation, false);
      assert.equal(plan.uninstall.planSha256, f.uninstallPlan.planSha256);
      assert.deepEqual(plan.targets.map((target) => target.path).sort(), RIU_OWNED_PATHS);
      for (const key of ["--root", "--plan-sha256", "--activate"]) assert.ok(plan.applyAction.argv.includes(key));
      assert.equal(plan.applyAction.argv[1], "apply-reinstall"); assert.equal(plan.applyAction.argv.includes("--runner"), false); assert.equal(plan.applyAction.mutation, true);
      assert.equal(riuRead(f.path, ".claude/pipeline.yaml").includes("modelRouting"), false, "the plan must not write");
      const applied = applyProjectOnboardingReinstall({ rootDir: f.path, planSha256: plan.planSha256, activate: true, runner: "claude" });
      assert.equal(applied.status, "applied", JSON.stringify(applied));
      assert.deepEqual([...applied.changes].sort(), RIU_OWNED_PATHS);
      for (const relative of RIU_OWNED_PATHS) assert.equal(riuRead(f.path, relative), f.before[relative], relative);
      assert.equal(loadManifest(f.path).status, "ok");
      const after = riuInspect(f.path);
      assert.equal(after.diagnostics.some((entry) => entry.code === "manifest_invalid"), false, JSON.stringify(after));
      assert.notEqual(after.nextAction?.argv?.[1], "plan-reinstall"); assert.notEqual(after.nextAction?.argv?.[1], "plan-manifest-repair");
    } finally { dispose(f.path); }
  } },
  { name: "RIU-02 the retained state with closedFeatures is restored by the reinstall and its private copy is kept", run: () => {
    const f = riuUninstalledRoot({ withState: true }); try {
      assert.equal(existsSync(join(f.path, "project/pipeline-state.json")), false);
      const plan = planProjectOnboardingReinstall({ rootDir: f.path });
      assert.equal(plan.status, "ready", JSON.stringify(plan));
      assert.deepEqual(plan.retainedState.map((entry) => [entry.path, entry.disposition]), [["project/pipeline-state.json", "restore"]]);
      const applied = applyProjectOnboardingReinstall({ rootDir: f.path, planSha256: plan.planSha256, activate: true, runner: "claude" });
      assert.equal(applied.status, "applied", JSON.stringify(applied));
      assert.deepEqual(applied.restoredState.map((entry) => entry.path), ["project/pipeline-state.json"]);
      assert.equal(riuRead(f.path, "project/pipeline-state.json"), f.stateBytes);
      assert.deepEqual(JSON.parse(riuRead(f.path, "project/pipeline-state.json")).closedFeatures, RIU_STATE.closedFeatures);
      assert.ok(readdirSync(join(dirname(f.journalPath), "retained")).some((name) => name.startsWith("metadata-")), "the private retained copy stays");
    } finally { dispose(f.path); }
  } },
  { name: "RIU-03 a file the user edited after the uninstall is a typed conflict and is never overwritten", run: () => {
    const f = riuUninstalledRoot(); try {
      const edited = `${riuRead(f.path, "project/pipeline.yaml")}# user edit after uninstall\n`;
      writeFileSync(join(f.path, "project/pipeline.yaml"), edited);
      const plan = planProjectOnboardingReinstall({ rootDir: f.path });
      assert.equal(plan.status, "conflict", JSON.stringify(plan)); assert.equal(plan.case, "after-uninstall");
      assert.deepEqual(plan.conflicts.map((entry) => [entry.path, entry.code]), [["project/pipeline.yaml", "reinstall_postimage_edited"]]);
      assert.equal(plan.applyAction ?? null, null);
      assert.equal(plan.diagnostics[0].code, "reinstall_postimage_edited");
      assert.equal(riuRead(f.path, "project/pipeline.yaml"), edited);
      const refused = applyProjectOnboardingReinstall({ rootDir: f.path, planSha256: "0".repeat(64), activate: true, runner: "claude" });
      assert.equal(refused.status, "invalid-plan");
      assert.equal(riuRead(f.path, "project/pipeline.yaml"), edited); assert.equal(riuRead(f.path, ".claude/pipeline.yaml").includes("modelRouting"), false);
    } finally { dispose(f.path); }
  } },
  { name: "RIU-04 an uninstall journal that belongs to another root is ignored", run: () => {
    const other = riuUninstalledRoot(); const own = riuOnboardedRoot(); try {
      cpSync(join(other.path, ".git/pipeline-uninstall"), join(own.path, ".git/pipeline-uninstall"), { recursive: true });
      riuInvalidateManifests(own.path);
      const inspected = riuInspect(own.path);
      assert.equal(inspected.nextAction.argv[1], "plan-manifest-repair");
      const plan = planProjectOnboardingReinstall({ rootDir: own.path });
      assert.notEqual(plan.case, "after-uninstall"); assert.equal(plan.uninstall, undefined);
    } finally { dispose(other.path); dispose(own.path); }
  } },
  { name: "RIU-05 a merely invalid manifest without a journal keeps the owner-repair route and its refusal names the command", run: () => {
    const f = riuOnboardedRoot(); try {
      riuInvalidateManifests(f.path);
      assert.equal(riuInspect(f.path).nextAction.argv[1], "plan-manifest-repair");
      const repair = planProjectOnboardingManifestRepairV4({ rootDir: f.path, runner: "claude" });
      assert.equal(repair.status, "unrepairable"); assertDiagnostic(repair, "canonical_manifest_requires_owner_repair");
      assert.match(repair.diagnostics[0].guidance, /project-onboarding-v3\.mjs/u); assert.match(repair.diagnostics[0].guidance, /plan-manifest-repair/u);
      assert.equal(riuFollow(f.path, riuInspect(f.path).nextAction).terminal?.status, "unrepairable");
    } finally { dispose(f.path); }
  } },
  { name: "RIU-06 plan-manifest-repair in the uninstalled state names the reinstall route instead of an owner-repair dead end", run: () => {
    const f = riuUninstalledRoot(); try {
      const repair = planProjectOnboardingManifestRepairV4({ rootDir: f.path, runner: "claude" });
      assert.equal(repair.status, "unrepairable"); assert.equal(repair.diagnostics[0].code, "canonical_manifest_stripped_by_uninstall");
      assert.equal(repair.nextAction.argv[1], "plan-reinstall"); assert.equal(repair.nextAction.mutation, false);
      assert.match(repair.diagnostics[0].guidance, /plan-reinstall/u);
    } finally { dispose(f.path); }
  } },
  { name: "RIU-07 plan-source-recovery in the uninstalled state names the reinstall route instead of sending back to inspect", run: () => {
    const f = riuUninstalledRoot(); try {
      const recovery = planProjectOnboardingSourceRecoveryV4({ rootDir: f.path, runner: "claude" });
      assert.equal(recovery.status, "unrepairable"); assert.equal(recovery.diagnostics[0].code, "source_is_current");
      assert.equal(recovery.nextAction.argv[1], "plan-reinstall");
      assert.doesNotMatch(recovery.diagnostics[0].guidance, /rerun the V4 lifecycle inspection/u);
    } finally { dispose(f.path); }
  } },
  { name: "RIU-08 no controlling action returned by inspect, manifest repair, reinstall or source recovery leads back to inspect without a mutation", run: () => {
    const f = riuUninstalledRoot(); try {
      for (const first of [riuInspect(f.path).nextAction, planProjectOnboardingManifestRepairV4({ rootDir: f.path, runner: "claude" }).nextAction, planProjectOnboardingSourceRecoveryV4({ rootDir: f.path, runner: "claude" }).nextAction]) {
        const walked = riuFollow(f.path, first);
        assert.equal(new Set(walked.verbs).size, walked.verbs.length, `circle: ${walked.verbs.join(" > ")}`);
        assert.equal(walked.verbs.slice(1).includes("inspect"), false, walked.verbs.join(" > "));
        assert.equal(walked.action?.argv?.[1], "apply-reinstall", walked.verbs.join(" > "));
      }
    } finally { dispose(f.path); }
  } },
  { name: "RIU-09 the lifecycle guard admits the reinstall plan action from inspect and the apply action from the plan", run: () => {
    const f = riuUninstalledRoot(); try {
      const route = riuInspect(f.path).nextAction;
      assert.equal(isSanctionedLifecycleCommand(renderProjectOnboardingAction(route), f.path, { runner: "claude" }), true);
      const plan = planProjectOnboardingReinstall({ rootDir: f.path });
      assert.equal(isSanctionedLifecycleCommand(renderProjectOnboardingAction(plan.applyAction), f.path, { runner: "claude" }), true);
      assert.equal(isSanctionedLifecycleCommand(renderProjectOnboardingAction({ ...plan.applyAction, argv: plan.applyAction.argv.filter((token) => token !== "--activate") }), f.path, { runner: "claude" }), false);
    } finally { dispose(f.path); }
  } },
  { name: "RIU-10 the apply refuses without activation, on a stale digest and after the planned files drifted, and writes nothing", run: () => {
    const f = riuUninstalledRoot(); try {
      const plan = planProjectOnboardingReinstall({ rootDir: f.path });
      const stripped = Object.fromEntries(RIU_OWNED_PATHS.map((relative) => [relative, riuRead(f.path, relative)]));
      assert.equal(applyProjectOnboardingReinstall({ rootDir: f.path, planSha256: plan.planSha256, activate: false }).status, "activation-required");
      assert.equal(applyProjectOnboardingReinstall({ rootDir: f.path, planSha256: "f".repeat(64), activate: true }).status, "invalid-plan");
      writeFileSync(join(f.path, ".claude/pipeline.json"), `${stripped[".claude/pipeline.json"]}\n`);
      assert.equal(applyProjectOnboardingReinstall({ rootDir: f.path, planSha256: plan.planSha256, activate: true }).status, "invalid-plan");
      for (const relative of RIU_OWNED_PATHS) if (relative !== ".claude/pipeline.json") assert.equal(riuRead(f.path, relative), stripped[relative], relative);
    } finally { dispose(f.path); }
  } },
  { name: "RIU-11 the same builder serves a Codex-enabled source: foreign bytes survive and the regenerated projections are a fixpoint of the source", run: () => {
    const cleanups = []; const f = projectUninstallFixture({ after: (run) => cleanups.push(run) }, { hooks: false });
    try {
      const owned = [".claude/pipeline.json", ".claude/pipeline.yaml", ".codex/agents/critic.toml", ".codex/agents/implementor.toml"];
      const uninstallPlan = f.controller.plan({ rootDir: f.root }); assert.deepEqual(uninstallPlan.conflicts, []);
      assert.equal(f.controller.apply(uninstallPlan, { activate: true, planSha256: uninstallPlan.planSha256 }).status, "uninstalled");
      const stripped = Object.fromEntries(owned.map((relative) => [relative, riuRead(f.root, relative)]));
      const plan = planProjectOnboardingReinstall({ rootDir: f.root });
      assert.equal(plan.status, "ready", JSON.stringify(plan)); assert.equal(plan.case, "after-uninstall");
      for (const relative of owned) assert.ok(plan.targets.some((target) => target.path === relative), relative);
      assert.equal(applyProjectOnboardingReinstall({ rootDir: f.root, planSha256: plan.planSha256, activate: true, runner: "codex" }).status, "applied");
      assert.match(riuRead(f.root, ".claude/pipeline.yaml"), /unowned_language_sentinel: exact/u); assert.match(riuRead(f.root, ".claude/pipeline.yaml"), /foreign: keep-exact/u);
      assert.match(riuRead(f.root, ".codex/agents/implementor.toml"), /# foreign comment/u);
      assert.notEqual(riuRead(f.root, ".claude/pipeline.yaml"), stripped[".claude/pipeline.yaml"]);
      const again = planProjectOnboardingReinstall({ rootDir: f.root });
      assert.notEqual(again.case, "after-uninstall", "an applied reinstall leaves nothing for the same journal to regenerate");
    } finally { for (const run of cleanups) run(); }
  } },
  { name: "RIU-12 after the reinstall the old journal no longer controls: a later invalid manifest falls back to the owner-repair route", run: () => {
    const f = riuUninstalledRoot(); try {
      const plan = planProjectOnboardingReinstall({ rootDir: f.path });
      assert.equal(applyProjectOnboardingReinstall({ rootDir: f.path, planSha256: plan.planSha256, activate: true, runner: "claude" }).status, "applied");
      riuInvalidateManifests(f.path);
      const inspected = riuInspect(f.path);
      assert.equal(inspected.nextAction.argv[1], "plan-manifest-repair");
      assert.notEqual(planProjectOnboardingReinstall({ rootDir: f.path }).case, "after-uninstall");
      assert.equal(planProjectOnboardingManifestRepairV4({ rootDir: f.path, runner: "claude" }).diagnostics[0].code, "canonical_manifest_requires_owner_repair");
    } finally { dispose(f.path); }
  } },
];
for (const entry of REINSTALL_AFTER_UNINSTALL_CASES) test(entry.name, entry.run);
Object.freeze(ONBOARDING_TEST_CASES);
export const ONBOARDING_CASE_IDS = Object.freeze(ONBOARDING_TEST_CASES.map((entry) => entry.id).sort());
if (DIRECT_INVOCATION) {
  assert.equal(declared, EXPECTED_CASE_COUNT, "the suite must declare all 240 stable callbacks");
  if (shard !== null) assert.equal(assignedCases.length, CASES_PER_CHILD, "each child must execute 20 callbacks");
}

if (ORCHESTRATING_SHARDS) {
  const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
    ? openSync(devNull, "w")
    : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
  const recorder = createTestCaseCompletionRecorder({
    caseIds: ONBOARDING_CASE_IDS, fd: completionFd,
    maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
  });
  assertShardControllerContract();
  await assertEveryChunkRunsContract();
  console.log("project-onboarding-v3 controller: malformed coordinates, partition coverage, and child failure outcomes fail closed");
  const results = await runShards(recorder);
  const failed = failedShardResults(results);
  if (failed.length === 0) {
    assert.equal(results.length, SHARD_COUNT * CHUNK_COUNT, "all 12 child receipts are required");
    const completion = recorder.snapshot();
    assert.equal(completion.disposedCount, EXPECTED_CASE_COUNT, "all 240 callbacks must be reported");
    assert.equal(completion.terminal, true, "the parent must emit the terminal completion record");
    const classes = new Set(results.flatMap((result) => result.coverage));
    assert.ok(classes.size > 0, "B8 corpus must reach at least one real session command");
    console.log(`B8 producer/guard command classes across all shards: ${classes.size}`);
  }
  console.log(`\nproject-onboarding-v3: ${declared} cases across ${CHUNK_COUNT} sequential chunks of ${SHARD_COUNT} shards, ${failed.length} shards failed`);
  if (failed.length > 0) {
    for (const result of failed) console.error(`chunk ${result.chunk} shard ${result.index}: ${result.error?.stack ?? result.signal ?? `exit ${result.code}`}`);
    process.exitCode = 1;
  }
} else if (shard !== null) {
  assert.equal(typeof process.send, "function", "internal chunk invocation requires parent IPC");
  const results = await runAssignedCases();
  await new Promise((resolvePromise, rejectPromise) => process.send({
    schema: "pipeline.onboarding-test-case-results.v1", shard, chunk, declaredCount: declared,
    assignedIndices: assignedCases.map((entry) => entry.index), results,
    classes: [...b8ObservedCommandClasses].sort(),
  }, (error) => error ? rejectPromise(error) : resolvePromise()));
  process.disconnect();
  console.log(`B8 producer/guard command classes in shard: ${b8ObservedCommandClasses.size}`);
  console.log(`\nproject-onboarding-v3 chunk ${chunk + 1}/${CHUNK_COUNT} shard ${shard + 1}/${SHARD_COUNT}: ${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.error(failures.join("\n")); process.exitCode = 1; }
}
