// SPDX-License-Identifier: SUL-1.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { auditFixture } from "./feature-close-audit-test-fixture.mjs";
import { planFeatureCloseAudit } from "./feature-close-audit-preflight.mjs";
import { buildAuditBundle } from "./audit-bundle.mjs";
import { executeFeatureCloseAudit, syncAuditBundleFile } from "./feature-close-audit-executor.mjs";
import * as executor from "./feature-close-audit-executor.mjs";

test("executor creates real local bundle and durable receipt; identical retry is a no-write replay", async t => {
  const f = auditFixture(t), plan = await planFeatureCloseAudit(f.options);
  const input = { options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: plan.planSha256, activate: true };
  const first = await executeFeatureCloseAudit(input);
  assert.equal(first.status, "verified-pending-close", JSON.stringify(first)); assert.equal(first.featureClosed, false);
  const before = readFileSync(first.receiptPath), replay = await executeFeatureCloseAudit(input);
  assert.equal(replay.status, "replayed", JSON.stringify(replay)); assert.deepEqual(readFileSync(first.receiptPath), before);
  assert.equal(existsSync(join(f.root, "project/pipeline-state.json")), false);
  writeFileSync(join(f.root, plan.outputPath, "README.md"), "tampered");
  assert.equal((await executeFeatureCloseAudit(input)).status, "blocked");
  assert.deepEqual(readFileSync(first.receiptPath), before);
});

test("preflight/digest/activation failures write no bundle or coordinator state", async t => {
  const f = auditFixture(t), plan = await planFeatureCloseAudit(f.options);
  for (const extra of [{ activate: false }, { expectedPlanSha256: "0".repeat(64) }, { options: { ...f.options, packs: [] } }]) {
    const result = await executeFeatureCloseAudit({ options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: plan.planSha256, activate: true, ...extra });
    assert.equal(result.status, "blocked");
    assert.equal(existsSync(join(f.root, "audit-bundles")), false);
    assert.equal(existsSync(join(f.root, ".git/agent-pipeline")), false);
  }
});

test("crashes at completed build/verify/receipt boundaries recover without duplicate or overwrite", async t => {
  for (const point of ["before-build", "after-build", "after-verify", "after-receipt"]) {
    const f = auditFixture(t), plan = await planFeatureCloseAudit(f.options);
    const input = { options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: plan.planSha256, activate: true };
    const failed = await executeFeatureCloseAudit({ ...input, fault: at => { if (at === point) throw new Error("simulated"); } });
    assert.equal(failed.status, "blocked", point); assert.equal(failed.featureClosed, false);
    const retry = await executeFeatureCloseAudit(input);
    assert.ok(["verified-pending-close", "replayed"].includes(retry.status), JSON.stringify(retry));
  }
});

test("partial output remains untouched; candidate drift after build creates no receipt", async t => {
  const f = auditFixture(t), plan = await planFeatureCloseAudit(f.options);
  const input = { options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: plan.planSha256, activate: true };
  mkdirSync(join(f.root, plan.outputPath), { recursive: true }); writeFileSync(join(f.root, plan.outputPath, "foreign"), "keep");
  assert.equal((await executeFeatureCloseAudit(input)).status, "blocked");
  assert.equal(readFileSync(join(f.root, plan.outputPath, "foreign"), "utf8"), "keep");
  const other = auditFixture(t), otherPlan = await planFeatureCloseAudit(other.options);
  const failed = await executeFeatureCloseAudit({ options: other.options, lifecycleId: "close-fixture", expectedPlanSha256: otherPlan.planSha256, activate: true, fault: at => { if (at === "after-build") other.git(["commit", "--allow-empty", "-qm", "changed candidate"]); } });
  assert.equal(failed.code, "FCA-POSTBUILD-DRIFT");
  assert.equal(existsSync(join(other.root, ".git/agent-pipeline")), false);
});

test("windows file flush: write-capable handle first, a read-only or refused flush is tolerated, other errors still fail", () => {
  const eperm = Object.assign(new Error("operation not permitted"), { code: "EPERM" });
  const eio = Object.assign(new Error("input/output error"), { code: "EIO" });
  const calls = [];
  const spy = (open = () => 7, fsync = () => {}) => ({ open: (p, m) => { calls.push(["open", m]); return open(p, m); }, fsync: fd => { calls.push(["fsync", fd]); return fsync(fd); }, close: fd => { calls.push(["close", fd]); } });
  assert.deepEqual(syncAuditBundleFile("x", { platform: "win32", ...spy() }), { status: "synced" });
  assert.deepEqual(calls.slice(0, 3), [["open", "r+"], ["fsync", 7], ["close", 7]]);
  assert.deepEqual(syncAuditBundleFile("x", { platform: "win32", ...spy(() => { throw eperm; }) }), { status: "unsupported", stage: "open", code: "EPERM" });
  assert.deepEqual(syncAuditBundleFile("x", { platform: "win32", ...spy(undefined, () => { throw eperm; }) }), { status: "unsupported", stage: "fsync", code: "EPERM" });
  assert.throws(() => syncAuditBundleFile("x", { platform: "win32", ...spy(undefined, () => { throw eio; }) }), /input\/output/);
  calls.length = 0;
  assert.deepEqual(syncAuditBundleFile("x", { platform: "linux", ...spy() }), { status: "synced" });
  assert.equal(calls[0][1], "r");
  assert.throws(() => syncAuditBundleFile("x", { platform: "linux", ...spy(undefined, () => { throw eperm; }) }), /not permitted/);
});

// C75 Z (AC-264 closest, Spec unchanged; C75 W open item 1): the close passes the run facts of the usage ledger to the bundle step, so the run audit manifest of a real close
// names the runner and the token counters instead of null-with-reason. The ledger is read through the ledger's exported core (no subprocess, no second transcript reader); an
// unreadable ledger leaves the null-with-reason manifest and never stops the close. The phase times have no source in the state the executor reads, so they stay null-with-reason.
const manifestOf = (f, plan) => JSON.parse(readFileSync(join(f.root, plan.outputPath, "run-audit-manifest.json"), "utf8"));
const LEDGER_DIGEST = { status: "available", summary: { recordCount: 3, toolCallCount: 2, toolsByName: {}, refusalsByCode: {}, firstTimestamp: "2026-12-03T09:00:00.000Z", lastTimestamp: "2026-12-03T09:00:10.000Z", completeness: "complete", incompleteReasons: [],
  usage: { status: "available", observations: 2, counters: { input_tokens: 11, output_tokens: 7, cache_creation_input_tokens: 3, cache_read_input_tokens: 5 } }, childSessions: [] }, records: [] };
const readableAudit = (options) => (options.sessionId === undefined ? { status: "available", runner: "claude", total: 1, sessions: [{ sessionId: "s1" }] } : LEDGER_DIGEST);

test("C75 Z close with a readable ledger: the run audit manifest names the runner and the token counters, and the close still verifies and replays", async t => {
  assert.equal(typeof executor.closeRunFacts, "function", "the close reads the ledger through one exported reader");
  const f = auditFixture(t), plan = await planFeatureCloseAudit(f.options);
  const input = { options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: plan.planSha256, activate: true, readRunFacts: root => executor.closeRunFacts(root, { audit: readableAudit, env: {} }) };
  const first = await executeFeatureCloseAudit(input);
  assert.equal(first.status, "verified-pending-close", JSON.stringify(first));
  const manifest = manifestOf(f, plan);
  assert.equal(manifest.runner, "claude"); assert.equal(manifest.runnerReason, null);
  assert.deepEqual(manifest.roles.find(role => role.id === "main-session").tokens, { input: 11, cacheRead: 5, cacheWrite: 3, output: 7 });
  // GF17-1b: ramAssemble merges bundle-unobserved reasons (child tokens, phase timings, readiness model), so manifest.ledger.completeness is "partial".
  assert.equal(manifest.ledger.completeness, "partial");
  assert.deepEqual(manifest.ledger.incompleteReasons, ["child-tokens-unobserved", "phase-timings-unobserved", "readiness-model-unobserved"]);
  for (const phase of manifest.phases) { assert.equal(phase.netAgentMs, null); assert.equal(typeof phase.reason, "string", "no phase source exists in the close: null with its reason"); }
  assert.equal((await executeFeatureCloseAudit(input)).status, "replayed");
});

test("C75 Z close with an unreadable ledger: the manifest stays null-with-reason and the close continues", async t => {
  for (const readRunFacts of [() => { throw new Error("ledger unreadable"); }, async () => { throw new Error("ledger unreadable"); }, root => executor.closeRunFacts(root, { audit: () => ({ status: "unavailable", reason: "no-sessions-directory" }), env: {} }),
    root => executor.closeRunFacts(root, { audit: () => { throw new Error("boom"); }, env: {} }), root => executor.closeRunFacts(root, { audit: options => (options.sessionId === undefined ? { status: "available", runner: "claude", total: 0, sessions: [] } : LEDGER_DIGEST), env: {} })]) {
    const f = auditFixture(t), plan = await planFeatureCloseAudit(f.options);
    const done = await executeFeatureCloseAudit({ options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: plan.planSha256, activate: true, readRunFacts });
    assert.equal(done.status, "verified-pending-close", JSON.stringify(done));
    const manifest = manifestOf(f, plan);
    assert.equal(manifest.runner, null); assert.equal(manifest.runnerReason, "runner-not-supplied"); assert.equal(manifest.ledger, null);
    assert.equal(manifest.roles.find(role => role.id === "main-session").tokens, null);
  }
});

// C75 AJ (follow-up of AD; closest accepted criterion AC-264): the build receipt's open items (the README's report-only test-first gaps) reach the close result: the executor returns them and keeps them privately beside the receipt
// so a replay and the one-shot close can read them. An open item, never a gate. Written before the change.
test("C75 AJ the close names the build receipt's open items next to the receipt, keeps them for a replay, and a build without any adds no key", async t => {
  const f = auditFixture(t), plan = await planFeatureCloseAudit(f.options);
  const item = "TEST-FIRST-NO-REASON d1: no RED and no reason recorded (report-only, never a gate); repair: record a no-RED reason in the dispatch record, or attach its RED evidence";
  const input = { options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: plan.planSha256, activate: true, buildBundle: async (build) => ({ ...(await buildAuditBundle(build)), openItems: [item] }) };
  const first = await executeFeatureCloseAudit(input);
  assert.equal(first.status, "verified-pending-close", JSON.stringify(first)); assert.deepEqual(first.openItems, [item], "the close result carries the receipt's open item");
  const replay = await executeFeatureCloseAudit(input); assert.equal(replay.status, "replayed"); assert.deepEqual(replay.openItems, [item], "a replay still names it");
  const g = auditFixture(t), planG = await planFeatureCloseAudit(g.options);
  const plain = await executeFeatureCloseAudit({ options: g.options, lifecycleId: "close-fixture", expectedPlanSha256: planG.planSha256, activate: true });
  assert.equal(plain.status, "verified-pending-close", JSON.stringify(plain)); assert.equal(Object.hasOwn(plain, "openItems"), false, "no open item, no key");
});

test("a failure inside the build names its cause instead of hiding it", async t => {
  const f = auditFixture(t), plan = await planFeatureCloseAudit(f.options);
  const failed = await executeFeatureCloseAudit({ options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: plan.planSha256, activate: true,
    fault: at => { if (at === "after-build") throw Object.assign(new Error("operation not permitted, fsync"), { code: "EPERM" }); } });
  assert.equal(failed.code, "FCA-BUILD-OR-RECEIPT-FAILED");
  assert.match(failed.detail, /Cause: EPERM operation not permitted, fsync/);
  // The consumer's retry: the verified bundle is left behind, a fresh plan reuses it, no rebuild, the receipt is written.
  const retryPlan = await planFeatureCloseAudit(f.options);
  assert.equal(retryPlan.status, "reuse-verified", JSON.stringify(retryPlan));
  const retried = await executeFeatureCloseAudit({ options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: retryPlan.planSha256, activate: true });
  assert.equal(retried.status, "verified-pending-close", JSON.stringify(retried));
});

test("C91-2b1: extractStatePhaseTimings populates runFacts.phases from project/pipeline-state.json (and .claude fallback) without throwing", async t => {
  assert.equal(typeof executor.extractStatePhaseTimings, "function");
  const f = auditFixture(t);
  assert.deepEqual(executor.extractStatePhaseTimings(join(f.root, "nonexistent"), f.options.featureId), {});
  mkdirSync(join(f.root, "project"), { recursive: true });
  writeFileSync(join(f.root, "project", "pipeline-state.json"), "{malformed json");
  assert.deepEqual(executor.extractStatePhaseTimings(f.root, f.options.featureId), {});

  writeFileSync(join(f.root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    activeFeature: { id: f.options.featureId, phase: "implementation" },
    planSubmission: { featureId: f.options.featureId, submittedAt: "2026-12-03T08:00:00.000Z" },
    planApproval: { approvedAt: "2026-12-03T08:30:00.000Z" },
    updatedAt: "2026-12-03T09:15:00.000Z",
  }));
  assert.deepEqual(executor.extractStatePhaseTimings(f.root, f.options.featureId), {
    "Design/Plan": { start: "2026-12-03T08:00:00.000Z", end: "2026-12-03T08:30:00.000Z" },
    "Implementation": { start: "2026-12-03T08:30:00.000Z", end: "2026-12-03T09:15:00.000Z" },
  });

  const plan = await planFeatureCloseAudit(f.options);
  const done = await executeFeatureCloseAudit({
    options: f.options,
    lifecycleId: "close-fixture",
    expectedPlanSha256: plan.planSha256,
    activate: true,
    readRunFacts: root => executor.closeRunFacts(root, { audit: readableAudit, env: {} }),
  });
  assert.equal(done.status, "verified-pending-close", JSON.stringify(done));
  const manifest = manifestOf(f, plan);
  assert.deepEqual(manifest.phases.find(p => p.phase === "Design/Plan"), {
    phase: "Design/Plan",
    start: "2026-12-03T08:00:00.000Z",
    end: "2026-12-03T08:30:00.000Z",
    netAgentMs: null,
    reason: "net-agent-time-not-observed",
  });
  assert.deepEqual(manifest.phases.find(p => p.phase === "Implementation"), {
    phase: "Implementation",
    start: "2026-12-03T08:30:00.000Z",
    end: "2026-12-03T09:15:00.000Z",
    netAgentMs: null,
    reason: "net-agent-time-not-observed",
  });

  // Fallback to .claude/pipeline-state.json + closedFeatures[].closedAt + works when ledger is unavailable (readRunFacts returns null).
  const f2 = auditFixture(t);
  mkdirSync(join(f2.root, ".claude"), { recursive: true });
  writeFileSync(join(f2.root, ".claude", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    closedFeatures: [{ id: f2.options.featureId, closedAt: "2026-12-03T10:00:00.000Z" }],
    planSubmission: { featureId: f2.options.featureId, submittedAt: "2026-12-03T08:00:00.000Z" },
    planApproval: { approvedAt: "2026-12-03T08:30:00.000Z" },
    updatedAt: "2026-12-03T10:05:00.000Z",
  }));
  const plan2 = await planFeatureCloseAudit(f2.options);
  const done2 = await executeFeatureCloseAudit({
    options: f2.options,
    lifecycleId: "close-fixture",
    expectedPlanSha256: plan2.planSha256,
    activate: true,
    readRunFacts: () => null,
  });
  assert.equal(done2.status, "verified-pending-close", JSON.stringify(done2));
  const manifest2 = manifestOf(f2, plan2);
  assert.equal(manifest2.runner, null);
  assert.equal(manifest2.ledger, null);
  assert.deepEqual(manifest2.phases.find(p => p.phase === "Design/Plan"), {
    phase: "Design/Plan",
    start: "2026-12-03T08:00:00.000Z",
    end: "2026-12-03T08:30:00.000Z",
    netAgentMs: null,
    reason: "net-agent-time-not-observed",
  });
  assert.deepEqual(manifest2.phases.find(p => p.phase === "Implementation"), {
    phase: "Implementation",
    start: "2026-12-03T08:30:00.000Z",
    end: "2026-12-03T10:00:00.000Z",
    netAgentMs: null,
    reason: "net-agent-time-not-observed",
  });

  // Does not overwrite runFacts.phases when already supplied.
  const f3 = auditFixture(t);
  mkdirSync(join(f3.root, "project"), { recursive: true });
  writeFileSync(join(f3.root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    activeFeature: { id: f3.options.featureId, phase: "implementation" },
    planSubmission: { featureId: f3.options.featureId, submittedAt: "2026-12-03T08:00:00.000Z" },
    planApproval: { approvedAt: "2026-12-03T08:30:00.000Z" },
    updatedAt: "2026-12-03T09:15:00.000Z",
  }));
  const plan3 = await planFeatureCloseAudit(f3.options);
  const done3 = await executeFeatureCloseAudit({
    options: f3.options,
    lifecycleId: "close-fixture",
    expectedPlanSha256: plan3.planSha256,
    activate: true,
    readRunFacts: () => ({ runner: "claude", ledger: null, phases: { Verify: { start: "2026-12-03T09:00:00.000Z", end: "2026-12-03T09:05:00.000Z", netAgentMs: 1000 } } }),
  });
  assert.equal(done3.status, "verified-pending-close", JSON.stringify(done3));
  const manifest3 = manifestOf(f3, plan3);
  assert.deepEqual(manifest3.phases.find(p => p.phase === "Verify"), {
    phase: "Verify",
    start: "2026-12-03T09:00:00.000Z",
    end: "2026-12-03T09:05:00.000Z",
    netAgentMs: 1000,
    reason: null,
  });
  assert.equal(manifest3.phases.find(p => p.phase === "Design/Plan").reason, "phase-timing-not-supplied");
});

test("C107-W2-TRANSCRIPT-PERF: executeFeatureCloseAudit caches telemetry-run-summary.json (0o600) and readCloseTelemetryRunCache validates schema, lifecycleId, and symlink safety", async t => {
  assert.equal(typeof executor.readCloseTelemetryRunCache, "function", "readCloseTelemetryRunCache must be exported");
  const f = auditFixture(t), plan = await planFeatureCloseAudit(f.options);
  const input = { options: f.options, lifecycleId: "close-fixture", expectedPlanSha256: plan.planSha256, activate: true, readRunFacts: root => executor.closeRunFacts(root, { audit: readableAudit, env: {} }) };
  const first = await executeFeatureCloseAudit(input);
  assert.equal(first.status, "verified-pending-close", JSON.stringify(first));
  const evidenceDirectory = join(f.root, ".git/agent-pipeline/publication-close/close-fixture/evidence");
  const cachePath = join(evidenceDirectory, "telemetry-run-summary.json");
  assert.equal(existsSync(cachePath), true, "telemetry-run-summary.json should be written beside feature-close-audit.json");
  assert.equal(statSync(cachePath).mode & 0o777, 0o600);
  const raw = JSON.parse(readFileSync(cachePath, "utf8"));
  assert.equal(raw.schema, "pipeline.close-telemetry-run-cache.v1");
  assert.equal(raw.lifecycleId, "close-fixture");

  const cached = executor.readCloseTelemetryRunCache(evidenceDirectory, "close-fixture");
  assert.deepEqual(cached, {
    runner: "claude",
    countingRule: null,
    sessions: 1,
    toolCalls: 2,
    guardRefusals: null,
    scriptStops: null,
    tokens: { input: 11, output: 7, cacheWrite: 3, cacheRead: 5 },
    activeMs: null,
    completeness: "complete",
  });
  assert.equal(executor.readCloseTelemetryRunCache(evidenceDirectory, "wrong-lifecycle"), null);
  assert.equal(executor.readCloseTelemetryRunCache(join(f.root, "missing"), "close-fixture"), null);
  assert.equal(executor.readCloseTelemetryRunCache(undefined, "close-fixture"), null);

  // Symlinked cache file must be refused.
  const f2 = auditFixture(t), plan2 = await planFeatureCloseAudit(f2.options);
  await executeFeatureCloseAudit({ options: f2.options, lifecycleId: "close-fixture", expectedPlanSha256: plan2.planSha256, activate: true });
  const ev2 = join(f2.root, ".git/agent-pipeline/publication-close/close-fixture/evidence");
  const outside = join(f2.root, "outside-cache.json");
  writeFileSync(outside, readFileSync(cachePath));
  symlinkSync(outside, join(ev2, "telemetry-run-summary.json"));
  assert.equal(executor.readCloseTelemetryRunCache(ev2, "close-fixture"), null);
});
