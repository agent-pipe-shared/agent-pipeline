// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { join } from "node:path";
import { reportSha256, validateDispatchRecord } from "../lib/dispatch-record.mjs";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { VERDICT, verifyCommit } from "./dispatch-authorship-verify.mjs";
import { writeCriticDispositionAddendumObject, writeDispatchRecord, writeDispatchRecordObject, writeOrchestratorAttestedDispatchRecord } from "./dispatch-record-write.mjs";
import { CRITIC_REQUIRED_SCHEMA, CRITIC_SKIP_SCHEMA, CRITIC_TRIGGER_INPUT_SCHEMA } from "../lib/critic-skip-decision.mjs";
import { CRITIC_DISPOSITION_ADDENDUM_SCHEMA, criticDispositionAddendumPath } from "../lib/critic-disposition-addendum.mjs";
import { evaluateRepositoryCriticSkipCoverage } from "./check-critic-skip-coverage.mjs";

const SHA = "a".repeat(40);
const RESULT_SHA = "d".repeat(64);
const cases = [];
function check(name, run) {
  cases.push({ id: `DRW${String(cases.length + 1).padStart(2, "0")}`, name, run });
}
const skip = { schema: CRITIC_SKIP_SCHEMA, trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 0, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T5", reason: "fast path" };
function record(overrides = {}) { return { schema: "pipeline.dispatch-record.v3", taskId: "NVA-WRITE-1", agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium", rulesetSha: "0.6.2+local", dispatcher: "Elephant", candidateCommit: "b".repeat(40), resultSha256: RESULT_SHA, outcome: "completed", commits: ["b".repeat(40)], log: [{ phase: "done", toolUseCount: 4 }], report: { text: "Done.", changedFiles: ["src/x.mjs"] }, criticSkip: skip, ...overrides }; }
function fixture(value = record(), target = `evidence/dispatch-record-${value.taskId}.json`) {
  const root = mkdtempSync(join(tmpdir(), "dispatch-record-write-"));
  mkdirSync(join(root, "evidence")); mkdirSync(join(root, "requests"));
  writeFileSync(join(root, "requests", "write.json"), `${JSON.stringify({ schema: "pipeline.dispatch-record-write-request.v1", target, record: value })}\n`);
  return root;
}

check("writer validates, atomically publishes exclusively, and returns matching readback digest", () => {
  const root = fixture();
  try {
    const receipt = writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" });
    const raw = readFileSync(join(root, receipt.target));
    const persisted = validateDispatchRecord(JSON.parse(raw));
    assert.deepEqual(persisted, record());
    assert.equal(receipt.bytes, raw.length); assert.match(receipt.sha256, /^[a-f0-9]{64}$/u);
    assert.equal(receipt.taskId, persisted.taskId); assert.equal(receipt.candidateCommit, persisted.candidateCommit);
    assert.equal(receipt.resultSha256, persisted.resultSha256);
    const authorship = verifyCommit("b".repeat(40), {
      readCommitMessage: () => "feat(x): done\n\nDispatch: NVA-WRITE-1 (goldfish)\nAI-Assisted: true\n",
      readChangedPaths: () => ["src/x.mjs"], readRecord: () => persisted,
    });
    assert.equal(authorship.verdict, VERDICT.pass);
    assert.equal(authorship.classification, "bound");
    assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }), /already exists/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("writer persists no-delivery without manufacturing a commit or delivery path", () => {
  const value = record({ taskId: "NVA-NO-DELIVERY", outcome: "completed-no-delivery", commits: [], report: { text: "No delivery.", changedFiles: [], orchestratorAddedFiles: [] }, criticSkip: undefined, criticRequired: { schema: CRITIC_REQUIRED_SCHEMA, trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T3" } });
  const root = fixture(value);
  try {
    const receipt = writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" });
    const persisted = validateDispatchRecord(JSON.parse(readFileSync(join(root, receipt.target))));
    assert.equal(persisted.outcome, "completed-no-delivery");
    assert.deepEqual(persisted.commits, []);
    assert.deepEqual(persisted.report.changedFiles, []);
    const authorship = verifyCommit(value.candidateCommit, { readCommitMessage: () => "docs(x): diagnostic\n\nDispatch: NVA-NO-DELIVERY (goldfish)\nAI-Assisted: true\n", readChangedPaths: () => ["src/x.mjs"], readRecord: () => persisted });
    assert.equal(authorship.verdict, VERDICT.unverifiable);
    assert.equal(authorship.classification, "no-delivery-no-authorship");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C23: a Claude record on a route the configuration names is written, also when the Goldfish stopped without a commit; one nothing names is not", () => {
  const report = { text: "Read-only inspection completed.", changedFiles: [] };
  const value = (taskId, overrides) => record({ schema: "pipeline.dispatch-record.v4", runner: "claude", taskId, agentType: "goldfish-deep", resultSha256: reportSha256(report.text),
    outcome: "read-only-completed", outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "read-only" }, commits: [], report, ...overrides });
  const named = value("NVA-C23-NAMED", { model: "opus", effort: "medium" });
  const namedRoot = fixture(named);
  try { assert.equal(writeDispatchRecordObject({ repoRoot: namedRoot, target: `evidence/dispatch-record-${named.taskId}.json`, record: named }).taskId, named.taskId); }
  finally { rmSync(namedRoot, { recursive: true, force: true }); }
  const unnamed = value("NVA-C23-UNNAMED", { model: "no-route-names-this", effort: "medium" });
  const unnamedRoot = fixture(unnamed);
  try { assert.throws(() => writeDispatchRecordObject({ repoRoot: unnamedRoot, target: `evidence/dispatch-record-${unnamed.taskId}.json`, record: unnamed }), (error) => error.code === "record-model"); }
  finally { rmSync(unnamedRoot, { recursive: true, force: true }); }
});

check("writer publishes a closed v4 read-only receipt without commit authorship", () => {
  const report = { text: "Read-only inspection completed.", changedFiles: [] };
  const value = record({ schema: "pipeline.dispatch-record.v4", taskId: "NVA-V4-READONLY", resultSha256: reportSha256(report.text), outcome: "read-only-completed", outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "read-only" }, commits: [], report });
  const root = fixture(value);
  try {
    const receipt = writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" });
    assert.equal(receipt.schema, "pipeline.dispatch-record-write-receipt.v2");
    assert.deepEqual(receipt.outcomeClassification, value.outcomeClassification);
    assert.deepEqual(validateDispatchRecord(JSON.parse(readFileSync(join(root, receipt.target)))), value);
  } finally { rmSync(root, { recursive: true, force: true }); }
  const undelivered = record({
    schema: "pipeline.dispatch-record.v4", taskId: "NVA-V4-UNDELIVERED",
    outcome: "completed-no-delivery", outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "completed-undelivered" },
    observationIdentity: { dispatchId: "dispatch-1", attemptId: "attempt-1" },
    resultSha256: null, commits: [], report: null,
  });
  delete undelivered.criticSkip;
  undelivered.criticRequired = { schema: CRITIC_REQUIRED_SCHEMA, trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T3" };
  const undeliveredRoot = fixture(undelivered);
  try {
    const receipt = writeDispatchRecord({ repoRoot: undeliveredRoot, requestPath: "requests/write.json" });
    assert.equal(receipt.schema, "pipeline.dispatch-record-write-receipt.v2");
    assert.equal(receipt.resultSha256, null);
    assert.deepEqual(receipt.observationIdentity, undelivered.observationIdentity);
    assert.deepEqual(validateDispatchRecord(JSON.parse(readFileSync(join(undeliveredRoot, receipt.target)))), undelivered);
    assert.throws(() => writeDispatchRecord({ repoRoot: undeliveredRoot, requestPath: "requests/write.json" }), /already exists/u);
  } finally { rmSync(undeliveredRoot, { recursive: true, force: true }); }
});
check("malformed, missing, computed and mismatched records fail before publication", () => {
  const cases = [
    [record({ schema: "pipeline.dispatch-record.v2" }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ criticSkip: undefined }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ effort: "" }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ model: "claude-opus-5" }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ modelOverride: { model: "claude-opus-5", effort: "high", rationale: "MP-05 reviewed exception" } }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ dispatcher: "/home/alice/private/dispatcher.txt" }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ dispatcher: "/root/private/dispatcher.txt" }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ report: { text: "from /private/var/folders/xy/result", changedFiles: ["src/x.mjs"] } }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ commits: [] }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ candidateCommit: SHA }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ resultSha256: null }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ resultSha256: "bad" }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ outcome: "completed", report: null }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record({ report: { text: "Done.", changedFiles: ["src/$FILE"] } }), "evidence/dispatch-record-NVA-WRITE-1.json"],
    [record(), "evidence/dispatch-record-OTHER.json"],
    [record(), "../dispatch-record-NVA-WRITE-1.json"],
  ];
  for (const [value, target] of cases) {
    const root = fixture(value, target);
    try {
      assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }));
      assert.equal(existsSync(join(root, "evidence", "dispatch-record-NVA-WRITE-1.json")), false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

check("writer rejects no-delivery with top-level paths or closing committed claims before publication", () => {
  const value = record({ outcome: "completed-no-delivery", commits: [], report: { text: "No delivery.", changedFiles: [], orchestratorAddedFiles: [] }, criticSkip: undefined, criticRequired: { schema: CRITIC_REQUIRED_SCHEMA, trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T3" } });
  for (const extra of [
    { orchestratorAddedFiles: ["src/claimed-delivery.mjs"] },
    { closingAllowance: { schema: "pipeline.dispatch-closing-allowance.v1", taskId: value.taskId, committed: ["b".repeat(40)], verifiedGreen: [], remainsUndone: [], nextBriefingAdjustments: [] } },
  ]) {
    const root = fixture({ ...value, ...extra });
    try {
      assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }), error => error.code === "record-no-delivery");
      assert.equal(existsSync(join(root, "evidence/dispatch-record-NVA-WRITE-1.json")), false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

check("request and target aliases are rejected without following them", (t) => {
  const root = fixture();
  try {
    try { symlinkSync(join(root, "requests", "write.json"), join(root, "request-link.json")); }
    catch { t.skip("symlinks unavailable"); return; }
    assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "request-link.json" }), /physical/u);
    rmSync(join(root, "evidence"), { recursive: true });
    mkdirSync(join(root, "real-evidence")); symlinkSync(join(root, "real-evidence"), join(root, "evidence"));
    assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }), /physical/u);
    assert.equal(existsSync(join(root, "real-evidence", "dispatch-record-NVA-WRITE-1.json")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("an existing target symlink and duplicate JSON keys are rejected before publication", (t) => {
  const root = fixture();
  try {
    const target = join(root, "evidence", "dispatch-record-NVA-WRITE-1.json");
    const foreign = join(root, "foreign.json"); writeFileSync(foreign, "unchanged\n");
    try { symlinkSync(foreign, target); } catch { t.skip("symlinks unavailable"); return; }
    assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }), /already exists/u);
    assert.equal(readFileSync(foreign, "utf8"), "unchanged\n");
    rmSync(target);
    const raw = readFileSync(join(root, "requests", "write.json"), "utf8");
    writeFileSync(join(root, "requests", "write.json"), raw.replace('"schema":"pipeline.dispatch-record-write-request.v1"', '"schema":"bad","schema":"pipeline.dispatch-record-write-request.v1"'));
    assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }), /duplicate JSON key/u);
    assert.equal(existsSync(target), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("exclusive publication race cannot overwrite another record", () => {
  const root = fixture();
  try {
    const target = join(root, "evidence", "dispatch-record-NVA-WRITE-1.json");
    assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }, {
      linkSync() { writeFileSync(target, "foreign\n", { flag: "wx" }); const error = new Error("exists"); error.code = "EEXIST"; throw error; },
    }));
    assert.equal(readFileSync(target, "utf8"), "foreign\n");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("unsupported directory fsync does not turn a durable file publication into a false failure", () => {
  const root = fixture();
  try {
    const receipt = writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }, {
      openDirectorySync() { const error = new Error("unsupported"); error.code = "EPERM"; throw error; },
    });
    assert.equal(existsSync(join(root, receipt.target)), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("a request-parent swap after inode pinning cannot redirect the read", (t) => {
  const root = fixture(); const external = mkdtempSync(join(tmpdir(), "dispatch-record-external-request-"));
  try {
    writeFileSync(join(external, "write.json"), "{\"schema\":\"attacker\"}\n");
    try {
      const receipt = writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }, {
        afterRequestDirectoryPinned() {
          renameSync(join(root, "requests"), join(root, "requests-pinned"));
          symlinkSync(external, join(root, "requests"));
        },
      });
      assert.equal(existsSync(join(root, receipt.target)), true);
      assert.equal(readFileSync(join(external, "write.json"), "utf8"), "{\"schema\":\"attacker\"}\n");
    } catch (error) { if (["EPERM", "EACCES", "ENOTSUP"].includes(error?.code)) t.skip("directory symlink swap unavailable"); else throw error; }
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(external, { recursive: true, force: true }); }
});

check("a target-parent swap after inode pinning cannot redirect publication outside the repository", (t) => {
  const root = fixture(); const external = mkdtempSync(join(tmpdir(), "dispatch-record-external-target-"));
  try {
    try {
      writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }, {
        afterTargetDirectoryPinned() {
          renameSync(join(root, "evidence"), join(root, "evidence-pinned"));
          symlinkSync(external, join(root, "evidence"));
        },
      });
      assert.equal(existsSync(join(external, "dispatch-record-NVA-WRITE-1.json")), false);
      assert.equal(existsSync(join(root, "evidence-pinned", "dispatch-record-NVA-WRITE-1.json")), true);
    } catch (error) { if (["EPERM", "EACCES", "ENOTSUP"].includes(error?.code)) t.skip("directory symlink swap unavailable"); else throw error; }
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(external, { recursive: true, force: true }); }
});

check("same-inode request mutation during descriptor read is detected before publication", () => {
  const root = fixture();
  try {
    assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }, {
      readFileSync(fd) {
        const raw = readFileSync(fd);
        const path = join(root, "requests", "write.json");
        const text = readFileSync(path, "utf8");
        writeFileSync(path, text.replace("completed", "corrupted"));
        return raw;
      },
    }), /changed while reading/u);
    assert.equal(existsSync(join(root, "evidence", "dispatch-record-NVA-WRITE-1.json")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("target replacement after hard-link admission is detected without reading the replacement", (t) => {
  const root = fixture(); const external = join(root, "external-secret.txt"); writeFileSync(external, "private-canary\n");
  try {
    const targetName = "dispatch-record-NVA-WRITE-1.json";
    try {
      assert.throws(() => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }, {
        syncDirectory() {
          rmSync(targetName);
          symlinkSync(external, targetName);
        },
      }), /readback failed/u);
      assert.equal(readFileSync(external, "utf8"), "private-canary\n");
    } catch (error) { if (["EPERM", "EACCES", "ENOTSUP"].includes(error?.code)) t.skip("target symlink replacement unavailable"); else throw error; }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("in-memory writer publishes Agy non-authoring observation but cannot bypass authored model binding", () => {
  const value = record({
    schema: "pipeline.dispatch-record.v4", taskId: "AGY-UNDELIVERED-1", runner: "antigravity",
    model: "gemini-3.8-flash-high", effort: "high", resultSha256: null,
    outcome: "completed-no-delivery", commits: [], report: null,
    outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "completed-undelivered" },
    observationIdentity: { dispatchId: "agy-dispatch-1", attemptId: "attempt-1" },
  });
  delete value.criticSkip;
  value.criticRequired = { schema: CRITIC_REQUIRED_SCHEMA, trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 0, riskClass: "low", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T4", reason: "An undelivered implementation attempt requires review." };
  const root = fixture(value);
  try {
    const target = `evidence/dispatch-record-${value.taskId}.json`;
    const receipt = writeDispatchRecordObject({ repoRoot: root, target, record: value });
    assert.equal(receipt.schema, "pipeline.dispatch-record-write-receipt.v2");
    assert.equal(receipt.outcomeClassification.kind, "completed-undelivered");
    assert.equal(receipt.resultSha256, null);
    assert.deepEqual(validateDispatchRecord(JSON.parse(readFileSync(join(root, target), "utf8"))), value);
    assert.throws(() => writeDispatchRecordObject({ repoRoot: root, target, record: value }), /already exists/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
  const authored = { ...value, outcome: "completed", outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" }, candidateCommit: "b".repeat(40), commits: ["b".repeat(40)], resultSha256: reportSha256("Done."), report: { text: "Done.", changedFiles: ["src/x.mjs"] } };
  delete authored.observationIdentity;
  const authoredRoot = fixture(authored);
  try {
    assert.throws(() => writeDispatchRecordObject({ repoRoot: authoredRoot, target: `evidence/dispatch-record-${authored.taskId}.json`, record: authored }),
      error => error.code === "record-model" && /trusted host-observed model and consent binding/u.test(error.message));
  } finally { rmSync(authoredRoot, { recursive: true, force: true }); }
  const reportText = "Host observation: interrupted before Final Return.";
  const stopped = { ...value, taskId: "AGY-INTERRUPTED-1", model: "unknown",
    outcome: "stopped-without-commit", resultSha256: reportSha256(reportText),
    report: { text: reportText, changedFiles: [] },
    outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "stopped-without-commit" },
    log: [{ phase: "interrupted", toolUseCount: 1,
      note: `attempt:${"1".repeat(32)};reason:AGY-NONZERO-EXIT` }] };
  delete stopped.observationIdentity;
  const stoppedRoot = fixture(stopped);
  try {
    const target = `evidence/dispatch-record-${stopped.taskId}.json`;
    const receipt = writeDispatchRecordObject({ repoRoot: stoppedRoot, target, record: stopped });
    assert.equal(receipt.outcomeClassification.kind, "stopped-without-commit");
    assert.deepEqual(validateDispatchRecord(JSON.parse(readFileSync(join(stoppedRoot, target), "utf8"))), stopped);
    assert.throws(() => writeDispatchRecordObject({ repoRoot: stoppedRoot,
      target: "evidence/dispatch-record-UNSAFE-STOP.json", record: { ...stopped, taskId: "UNSAFE-STOP",
        criticRequired: undefined, criticSkip: skip } }));
  } finally { rmSync(stoppedRoot, { recursive: true, force: true }); }
});

function undeliveredFixture() {
  const value = record({
    schema: "pipeline.dispatch-record.v4", taskId: "AGY-ADDENDUM-1", runner: "antigravity",
    model: "gemini-3.8-flash-high", effort: "high", resultSha256: null,
    outcome: "completed-no-delivery", commits: [], report: null,
    outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "completed-undelivered" },
    observationIdentity: { dispatchId: "agy-dispatch-1", attemptId: "attempt-1" },
  });
  delete value.criticSkip;
  value.criticRequired = { schema: CRITIC_REQUIRED_SCHEMA, trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 0, riskClass: "low", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T4" };
  const root = fixture(value);
  const recordPath = `evidence/dispatch-record-${value.taskId}.json`;
  const recordReceipt = writeDispatchRecordObject({ repoRoot: root, target: recordPath, record: value });
  const criticPath = `evidence/critic-${value.taskId}.md`;
  const criticBytes = Buffer.from("Independent Critic reviewed the undelivered attempt.\n");
  writeFileSync(join(root, criticPath), criticBytes);
  const addendum = {
    schema: CRITIC_DISPOSITION_ADDENDUM_SCHEMA, recordPath, recordSha256: recordReceipt.sha256,
    taskId: value.taskId, candidateCommit: value.candidateCommit,
    reviewCandidateCommit: "e".repeat(40),
    criticPacketId: "d".repeat(32), criticReceiptSha256: "c".repeat(64),
    criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId: value.taskId,
      candidateCommit: value.candidateCommit, path: criticPath, sha256: createHash("sha256").update(criticBytes).digest("hex") },
  };
  return { root, value, addendum, criticPath };
}

function deliveredV3AddendumFixture(overrides = {}) {
  const value = record({ taskId: "V3-DELIVERED-ADDENDUM", outcome: "completed",
    candidateCommit: "b".repeat(40), commits: ["a".repeat(40), "b".repeat(40)],
    criticSkip: undefined, ...overrides });
  delete value.criticSkip;
  value.criticRequired = { schema: CRITIC_REQUIRED_SCHEMA, trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA,
    rigorLevel: 2, riskClass: "low", riskFlag: true,
    diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T3" };
  const root = fixture(value);
  const recordPath = `evidence/dispatch-record-${value.taskId}.json`;
  const receipt = writeDispatchRecordObject({ repoRoot: root, target: recordPath, record: value });
  const criticPath = `evidence/critic-${value.taskId}.md`;
  const criticBytes = Buffer.from("Independent Critic reviewed the delivered v3 dispatch.\n");
  writeFileSync(join(root, criticPath), criticBytes);
  const addendum = { schema: CRITIC_DISPOSITION_ADDENDUM_SCHEMA, recordPath, recordSha256: receipt.sha256,
    taskId: value.taskId, candidateCommit: value.candidateCommit, reviewCandidateCommit: "e".repeat(40),
    criticPacketId: "d".repeat(32), criticReceiptSha256: "c".repeat(64),
    criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId: value.taskId,
      candidateCommit: value.candidateCommit, path: criticPath,
      sha256: createHash("sha256").update(criticBytes).digest("hex") } };
  return { root, value, addendum, recordPath };
}

check("Critic addendum writer publishes exclusively and coverage reads the exact record bytes", () => {
  const { root, value, addendum } = undeliveredFixture();
  try {
    const receipt = writeCriticDispositionAddendumObject({ repoRoot: root, addendum });
    assert.equal(receipt.target, criticDispositionAddendumPath(value.taskId));
    assert.equal(receipt.recordSha256, addendum.recordSha256);
    const bytes = readFileSync(join(root, receipt.target));
    assert.equal(receipt.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.deepEqual(JSON.parse(bytes), addendum);
    const coverage = evaluateRepositoryCriticSkipCoverage({ root, readChangedPaths: () => [],
      gitRead: (args) => args[1] === "--git-common-dir" ? ".git" : "e".repeat(40) });
    assert.equal(coverage.ok, false, "a byte-bound file is not an independent Critic receipt");
    assert.match(coverage.readFindings.join("\n"), /consumed Critic receipt is unavailable/u);
    assert.throws(() => writeCriticDispositionAddendumObject({ repoRoot: root, addendum }), /already exists/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Critic addendum writer rejects drift and cannot overwrite an occupied target", () => {
  const { root, value, addendum, criticPath } = undeliveredFixture();
  try {
    const target = join(root, criticDispositionAddendumPath(value.taskId));
    for (const invalid of [
      { ...addendum, recordSha256: "f".repeat(64) },
      { ...addendum, candidateCommit: "f".repeat(40) },
      { ...addendum, criticEvidence: { ...addendum.criticEvidence, taskId: "OTHER" } },
    ]) {
      assert.throws(() => writeCriticDispositionAddendumObject({ repoRoot: root, addendum: invalid }));
      assert.equal(existsSync(target), false);
    }
    writeFileSync(join(root, criticPath), "changed review bytes\n");
    assert.throws(() => writeCriticDispositionAddendumObject({ repoRoot: root, addendum }), /digest mismatch/u);
    assert.equal(existsSync(target), false);
    writeFileSync(join(root, criticPath), "Independent Critic reviewed the undelivered attempt.\n");
    writeFileSync(target, "foreign\n");
    assert.throws(() => writeCriticDispositionAddendumObject({ repoRoot: root, addendum }), /already exists/u);
    assert.equal(readFileSync(target, "utf8"), "foreign\n");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("public writer cannot publish authored Claude/Codex v4 without the private native host path", () => {
  // C75 N2 (R-17 follow-up): the record writer only inspects the Codex pending state; since C75 M1 the default read may wait for the lock and late-bind a lost association, so every call here is bind-free.
  const coreSource = readFileSync(new URL("../lib/dispatch-record-write-core.mjs", import.meta.url), "utf8");
  const codexReads = coreSource.match(/readNativeCodexPending\(\{[^;]*?\}\)(?=\s*[:;])/gu) ?? [];
  assert.equal(codexReads.length, 2, "the two Codex pending reads of the record writer");
  assert.ok(codexReads.every((call) => /resolveLostAssociation: false/u.test(call)), "an inspect-only Codex pending read never binds a lost association");
  const report = { text: "Native return was delivered.", changedFiles: ["src/native.mjs"] };
  const value = record({
    schema: "pipeline.dispatch-record.v4", taskId: "NATIVE-PUBLIC-1", runner: "codex",
    model: "gpt-6-luna", effort: "medium", candidateCommit: "b".repeat(40),
    resultSha256: reportSha256(report.text), outcome: "completed", commits: ["b".repeat(40)],
    outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" },
    report,
  });
  const root = fixture(value);
  try {
    assert.throws(() => writeDispatchRecordObject({ repoRoot: root,
      target: `evidence/dispatch-record-${value.taskId}.json`, record: value }),
    (error) => error.code === "record-host-observation");
    assert.equal(existsSync(join(root, `evidence/dispatch-record-${value.taskId}.json`)), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Critic addendum writer accepts a terminal delivered v3 record with candidateCommit last", () => {
  const { root, value, addendum } = deliveredV3AddendumFixture();
  try {
    const receipt = writeCriticDispositionAddendumObject({ repoRoot: root, addendum });
    assert.equal(receipt.recordSha256, addendum.recordSha256);
    assert.deepEqual(JSON.parse(readFileSync(join(root, receipt.target), "utf8")), addendum);
    assert.equal(receipt.candidateCommit, value.candidateCommit);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Critic addendum writer refuses v3 in-progress and zero-commit sources", () => {
  const inProgress = deliveredV3AddendumFixture({ taskId: "V3-ADDENDUM-IN-PROGRESS",
    outcome: "in-progress", commits: [] });
  try {
    assert.throws(() => writeCriticDispositionAddendumObject({ repoRoot: inProgress.root, addendum: inProgress.addendum }),
      (error) => error instanceof TypeError && error.message === "critic addendum does not bind an immutable Critic-required authored v3/v4 record");
    assert.equal(existsSync(join(inProgress.root, criticDispositionAddendumPath(inProgress.value.taskId))), false);
  } finally { rmSync(inProgress.root, { recursive: true, force: true }); }
  const zeroCommit = deliveredV3AddendumFixture({ taskId: "V3-ADDENDUM-ZERO-COMMIT" });
  try {
    const malformed = { ...zeroCommit.value, commits: [] };
    const malformedBytes = Buffer.from(`${JSON.stringify(malformed, null, 2)}\n`);
    writeFileSync(join(zeroCommit.root, zeroCommit.recordPath), malformedBytes);
    zeroCommit.addendum.recordSha256 = createHash("sha256").update(malformedBytes).digest("hex");
    assert.throws(() => writeCriticDispositionAddendumObject({ repoRoot: zeroCommit.root, addendum: zeroCommit.addendum }), /candidateCommit as the final commits entry/u);
    assert.equal(existsSync(join(zeroCommit.root, criticDispositionAddendumPath(zeroCommit.value.taskId))), false);
  } finally { rmSync(zeroCommit.root, { recursive: true, force: true }); }
});

// D56 slice 2: the orchestrator-attested writer. The orchestrator committed the worker's delivery and says so; the generic
// writers never mint this kind, and the attested route reopens the Git objects before it publishes.
const ATT_KIND = { schema: "pipeline.dispatch-outcome-classification.v1", kind: "orchestrator-attested" };
const ATT_COMMIT = "c".repeat(40);
const ATT_BASE = "9".repeat(40);
function attestedRecord(overrides = {}) {
  const report = { text: "Orchestrator-committed hand-back.", changedFiles: ["src/x.mjs"] };
  const { criticSkip: _skip, ...rest } = record({ taskId: "NVA-ATT-1", candidateCommit: ATT_COMMIT, commits: [ATT_COMMIT] });
  return { ...rest, schema: "pipeline.dispatch-record.v4", outcome: "completed-orchestrator-attested", resultSha256: reportSha256(report.text), report,
    log: [{ phase: "orchestrator-attested", toolUseCount: 0, note: "tool-use count and worker model not observed" }],
    criticRequired: { schema: CRITIC_REQUIRED_SCHEMA, trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T3" },
    outcomeClassification: ATT_KIND,
    attestation: { schema: "pipeline.dispatch-orchestrator-attestation.v1", assurance: "orchestrator-attested", briefingSha256: "e".repeat(64), handbackSha256: "f".repeat(64) },
    ...overrides };
}
function gitReaders({ message = "feat(x): delivered\n\nDispatch: NVA-ATT-1 (goldfish)\nAI-Assisted: true\n", paths = ["src/x.mjs"], parents = { [ATT_COMMIT]: [ATT_BASE] } } = {}) {
  return {
    readCommitMessage: (commit) => { if (!parents[commit]) throw new Error("bad object"); return typeof message === "function" ? message(commit) : message; },
    readChangedPaths: (commit) => { if (!parents[commit]) throw new Error("bad object"); return typeof paths === "function" ? paths(commit) : paths; },
    readParents: (commit) => { if (!parents[commit]) throw new Error("bad object"); return parents[commit]; },
  };
}
function attestedRoot() { const root = mkdtempSync(join(tmpdir(), "dispatch-record-attested-")); mkdirSync(join(root, "evidence")); return root; }
function refusedWith(code, run) { assert.throws(run, (error) => error?.code === code, `expected ${code}`); }

check("attested writer: a Git-verified orchestrator delivery is published exclusively and reads back as the attested kind", () => {
  const root = attestedRoot();
  try {
    const value = attestedRecord();
    const receipt = writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: value }, gitReaders());
    const persisted = validateDispatchRecord(JSON.parse(readFileSync(join(root, receipt.target))));
    assert.deepEqual(persisted, value);
    assert.equal(persisted.outcomeClassification.kind, "orchestrator-attested");
    assert.equal(receipt.taskId, "NVA-ATT-1");
    assert.throws(() => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: value }, gitReaders()), /already exists/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("attested writer: the generic object and request writers never mint the attested kind", () => {
  const root = attestedRoot();
  try {
    refusedWith("record-attestation-route", () => writeDispatchRecordObject({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord() }, gitReaders()));
    mkdirSync(join(root, "requests"));
    writeFileSync(join(root, "requests", "write.json"), `${JSON.stringify({ schema: "pipeline.dispatch-record-write-request.v1", target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord() })}\n`);
    refusedWith("record-attestation-route", () => writeDispatchRecord({ repoRoot: root, requestPath: "requests/write.json" }, gitReaders()));
    assert.equal(existsSync(join(root, "evidence/dispatch-record-NVA-ATT-1.json")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("attested writer: a missing, duplicated or foreign Dispatch trailer is refused", () => {
  const root = attestedRoot();
  try {
    for (const message of ["feat(x): delivered\n\nAI-Assisted: true\n",
      "feat(x): delivered\n\nDispatch: NVA-ATT-1 (goldfish)\nDispatch: NVA-ATT-1 (goldfish)\nAI-Assisted: true\n",
      "feat(x): delivered\n\nDispatch: NVA-OTHER (goldfish)\nAI-Assisted: true\n"]) {
      refusedWith("record-attestation-git", () => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord() }, gitReaders({ message })));
    }
    assert.equal(existsSync(join(root, "evidence/dispatch-record-NVA-ATT-1.json")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("attested writer: changed paths must equal the reported files, in either direction", () => {
  const root = attestedRoot();
  try {
    for (const paths of [["src/x.mjs", "src/extra.mjs"], []]) {
      refusedWith("record-attestation-scope", () => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord() }, gitReaders({ paths })));
    }
    assert.equal(existsSync(join(root, "evidence/dispatch-record-NVA-ATT-1.json")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("attested writer: commits must form one linear chain, no merge, each commit readable", () => {
  const root = attestedRoot();
  try {
    const first = "d".repeat(40);
    const chain = attestedRecord({ commits: [first, ATT_COMMIT] });
    // wrong parent: the second commit does not descend from the first
    refusedWith("record-attestation-git", () => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: chain }, gitReaders({ parents: { [first]: [ATT_BASE], [ATT_COMMIT]: [ATT_BASE] }, paths: ["src/x.mjs"] })));
    // merge commit
    refusedWith("record-attestation-git", () => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord() }, gitReaders({ parents: { [ATT_COMMIT]: [ATT_BASE, first] } })));
    // unreadable object
    refusedWith("record-attestation-git", () => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord() }, gitReaders({ parents: {} })));
    // a proper two-commit chain is accepted
    const good = writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: chain }, gitReaders({ parents: { [first]: [ATT_BASE], [ATT_COMMIT]: [first] }, paths: (commit) => (commit === first ? ["src/x.mjs"] : ["src/x.mjs"]) }));
    assert.equal(good.taskId, "NVA-ATT-1");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("attested writer: it refuses any record that is not the attested kind, and a hand-written authored commit still needs the host route", () => {
  const root = attestedRoot();
  try {
    refusedWith("record-attestation-route", () => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-WRITE-1.json", record: record() }, gitReaders()));
    const authored = record({ schema: "pipeline.dispatch-record.v4", runner: "claude", taskId: "NVA-HAND-AUTHORED", resultSha256: reportSha256("Done."), outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" } });
    refusedWith("record-host-observation", () => writeDispatchRecordObject({ repoRoot: root, target: "evidence/dispatch-record-NVA-HAND-AUTHORED.json", record: authored }));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// D56 slice 3: the Elephant-side CLI that RECONSTRUCTS the attested record from the briefing, the hand-back and the commits.
import * as writerModule from "./dispatch-record-write.mjs";
import { spawnSync } from "node:child_process";
const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
function briefingBody(overrides = {}) {
  const block = { schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: "NVA-ATT-1", candidateCommit: ATT_BASE, runner: "claude",
    role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium", rulesetSha: "0.6.2+local",
    allowedPaths: ["src/x.mjs"], criticDecision: attestedRecord().criticRequired, ...overrides };
  return `Read the obligations first.\n\n<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(block)}\n-->\n\n### 1. Goal\nDo it.\n`;
}
function cliFixture({ briefing = briefingBody(), handback = "Delivered x.\n", request = {}, withRed = true } = {}) {
  const root = attestedRoot(); mkdirSync(join(root, "scratch"));
  writeFileSync(join(root, "scratch", "briefing.md"), briefing); writeFileSync(join(root, "scratch", "handback.txt"), handback);
  writeFileSync(join(root, "scratch", "attested-request.json"), JSON.stringify({ schema: "pipeline.dispatch-attested-request.v1", briefingPath: "scratch/briefing.md",
    handbackPath: "scratch/handback.txt", commits: [ATT_COMMIT], ...request }));
  if (withRed) {
    const id = /"dispatchId":"([^"]+)"/u.exec(briefing)?.[1] ?? "NVA-ATT-1";
    writeFileSync(join(root, "evidence", `${id}-red-evidence.txt`), "command: node --test test.mjs\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError [ERR_ASSERTION]: expected missing behaviour\n--- stderr ---\n");
  }
  return root;
}
const runCli = (root, dependencies = gitReaders(), options = {}) => writerModule.runAttestedRequest({ repoRoot: root, attestedRequestPath: "scratch/attested-request.json", ...options }, dependencies);

check("attested CLI: a briefing, a hand-back and one trailer-bearing commit reconstruct a record that validates as orchestrator-attested", () => {
  const root = cliFixture();
  try {
    const receipt = runCli(root);
    assert.equal(receipt.target, "evidence/dispatch-record-NVA-ATT-1.json");
    const persisted = validateDispatchRecord(JSON.parse(readFileSync(join(root, receipt.target))));
    assert.equal(persisted.outcomeClassification.kind, "orchestrator-attested");
    assert.equal(persisted.taskId, "NVA-ATT-1"); assert.equal(persisted.candidateCommit, ATT_COMMIT); assert.deepEqual(persisted.commits, [ATT_COMMIT]);
    assert.deepEqual(persisted.report.changedFiles, ["src/x.mjs"]); assert.equal(persisted.report.text, "Delivered x.\n");
    assert.equal(persisted.attestation.briefingSha256, sha256Hex(readFileSync(join(root, "scratch", "briefing.md"))));
    assert.equal(persisted.attestation.handbackSha256, sha256Hex(readFileSync(join(root, "scratch", "handback.txt"))));
    assert.equal(persisted.runner, "claude"); assert.deepEqual(persisted.criticRequired, attestedRecord().criticRequired);
    assert.equal(persisted.log.length, 1);
    assert.equal(persisted.log[0].phase, "orchestrator-attested");
    assert.equal(persisted.log[0].toolUseCount, 0);
    assert.match(persisted.log[0].note, /^tool-use count and worker model not observed/u);
    assert.match(persisted.log[0].note, /\btestFirstEvidence: attested\b/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
  const json = cliFixture({ handback: JSON.stringify({ report: "From the JSON hand-back." }) });
  try { assert.equal(validateDispatchRecord(JSON.parse(readFileSync(join(json, runCli(json).target)))).report.text, "From the JSON hand-back."); }
  finally { rmSync(json, { recursive: true, force: true }); }
});

check("attested CLI: a commit without the task trailer, or a briefing without the marker or for another task, is refused", () => {
  const root = cliFixture();
  try {
    refusedWith("record-attestation-git", () => runCli(root, gitReaders({ message: "feat(x): delivered\n\nAI-Assisted: true\n" })));
    assert.equal(existsSync(join(root, "evidence/dispatch-record-NVA-ATT-1.json")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
  const noMarker = cliFixture({ briefing: "no marker here\n" });
  try { refusedWith("attested-briefing", () => runCli(noMarker)); } finally { rmSync(noMarker, { recursive: true, force: true }); }
  const foreign = cliFixture({ briefing: briefingBody({ dispatchId: "NVA-OTHER" }) });
  try { refusedWith("record-attestation-git", () => runCli(foreign)); } finally { rmSync(foreign, { recursive: true, force: true }); }
});

check("attested CLI: the recorded digests are computed from the bytes, so a different hand-back cannot carry the same digest", () => {
  const a = cliFixture({ handback: "Delivered x.\n" }); const b = cliFixture({ handback: "Delivered x differently.\n" });
  try {
    const left = JSON.parse(readFileSync(join(a, runCli(a).target))); const right = JSON.parse(readFileSync(join(b, runCli(b).target)));
    assert.notEqual(left.attestation.handbackSha256, right.attestation.handbackSha256);
    assert.equal(left.attestation.briefingSha256, right.attestation.briefingSha256);
    assert.equal(right.attestation.handbackSha256, sha256Hex(Buffer.from("Delivered x differently.\n")));
  } finally { rmSync(a, { recursive: true, force: true }); rmSync(b, { recursive: true, force: true }); }
});

check("attested CLI: unknown request keys, absolute or out-of-tree paths, bad commits and both request flags together are refused", () => {
  for (const [request, code] of [[{ extra: 1 }, "attested-request-shape"], [{ briefingPath: "/etc/passwd" }, "attested-request-path"],
    [{ handbackPath: "src/handback.txt" }, "attested-request-path"], [{ briefingPath: "scratch/../src/b.md" }, "attested-request-path"],
    [{ commits: ["abc"] }, "attested-request-shape"], [{ commits: [] }, "attested-request-shape"]]) {
    const root = cliFixture({ request });
    try { refusedWith(code, () => runCli(root)); assert.equal(existsSync(join(root, "evidence/dispatch-record-NVA-ATT-1.json")), false); }
    finally { rmSync(root, { recursive: true, force: true }); }
  }
  refusedWith("usage", () => writerModule.parseArgs(["--repo-root", "r", "--request", "a.json", "--attested-request", "b.json"]));
  refusedWith("usage", () => writerModule.parseArgs(["--repo-root", "r"]));
  assert.deepEqual(writerModule.parseArgs(["--repo-root", "r", "--attested-request", "b.json"]), { repoRoot: "r", attestedRequestPath: "b.json" });
});

check("attested CLI: the existing host route CLI behaves as before", () => {
  assert.deepEqual(writerModule.parseArgs(["--repo-root", "r", "--request", "a.json"]), { repoRoot: "r", requestPath: "a.json" });
  const root = fixture();
  try {
    const run = spawnSync(process.execPath, [join(import.meta.dirname, "dispatch-record-write.mjs"), "--repo-root", root, "--request", "requests/write.json"], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).taskId, "NVA-WRITE-1");
    const again = spawnSync(process.execPath, [join(import.meta.dirname, "dispatch-record-write.mjs"), "--repo-root", root, "--request", "requests/write.json"], { encoding: "utf8" });
    assert.equal(again.status, 2); assert.match(again.stderr, /DISPATCH-RECORD-WRITE-FAILED: target-exists/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("attested CLI: a second call for the same task is refused and the first record stays untouched", () => {
  const root = cliFixture();
  try {
    const first = runCli(root); const before = readFileSync(join(root, first.target));
    assert.throws(() => runCli(root), /already exists/u);
    assert.deepEqual(readFileSync(join(root, first.target)), before);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// 17 (PO 2026-11-01): the attested route for runners whose model nothing here can observe. A generated Codex briefing names the agent by
// `nativeAgentType` and `role`; the record then carries a visible `declared-unobserved` label instead of being refused, and it never
// satisfies a host-observed predicate.
function codexBriefingBody(overrides = {}) {
  const { agentType: _agentType, ...claudeShape } = JSON.parse(briefingBody().match(/v3\n(.*)\n-->/u)[1]);
  const block = { ...claudeShape, runner: "codex", nativeAgentType: "worker", model: "gpt-5.5", effort: "high", ...overrides };
  return `Read the obligations first.\n\n<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(block)}\n-->\n\n### 1. Goal\nDo it.\n`;
}
check("17 attested CLI: a generated Codex briefing is accepted and the record says its model is declared, not observed", () => {
  const root = cliFixture({ briefing: codexBriefingBody() });
  try {
    const persisted = validateDispatchRecord(JSON.parse(readFileSync(join(root, runCli(root).target))));
    assert.equal(persisted.runner, "codex");
    assert.equal(persisted.agentType, "goldfish-implementor");
    assert.equal(persisted.attestation.modelAssurance, "declared-unobserved");
    assert.equal(persisted.attestation.assurance, "orchestrator-attested");
    assert.match(persisted.log[0].note, /not an observation/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
  const claude = cliFixture();
  try {
    const persisted = JSON.parse(readFileSync(join(claude, runCli(claude).target)));
    assert.equal(Object.hasOwn(persisted.attestation, "modelAssurance"), false, "a Claude record keeps the four-key attestation");
  } finally { rmSync(claude, { recursive: true, force: true }); }
});

check("17 attested CLI: the label is only for a runner other than claude, and no other value is accepted", () => {
  const root = attestedRoot();
  try {
    const label = (modelAssurance) => ({ attestation: { ...attestedRecord().attestation, modelAssurance } });
    refusedWith("record-attestation", () => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord({ runner: "claude", ...label("declared-unobserved") }) }, gitReaders()));
    refusedWith("record-attestation", () => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord({ runner: "codex", ...label("host-observed") }) }, gitReaders()));
    // without the label a Codex record is still refused by the model authority gate: the label is what makes the weaker assurance visible
    refusedWith("record-model", () => writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord({ runner: "codex" }) }, gitReaders()));
    assert.equal(existsSync(join(root, "evidence/dispatch-record-NVA-ATT-1.json")), false);
    // the label never admits an authored Codex record through the generic writers
    refusedWith("record-attestation-route", () => writeDispatchRecordObject({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: attestedRecord({ runner: "codex", ...label("declared-unobserved") }) }, gitReaders()));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// A18-M1B (AC-108): the declared Antigravity route (a native model alias) is recorded in the same shape as the Codex one.
check("A18-M1B attested CLI: a generated Antigravity briefing is accepted and the record says its model alias is declared, not observed", () => {
  const root = cliFixture({ briefing: briefingBody({ runner: "antigravity", model: "flash", effort: "medium" }) });
  try {
    const persisted = validateDispatchRecord(JSON.parse(readFileSync(join(root, runCli(root).target))));
    assert.equal(persisted.runner, "antigravity");
    assert.equal(persisted.model, "flash");
    assert.equal(persisted.attestation.modelAssurance, "declared-unobserved");
    assert.equal(persisted.outcomeClassification.kind, "orchestrator-attested");
    assert.match(persisted.log[0].note, /not an observation/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("17 attested CLI: a Codex briefing without a role to derive the agent from is refused and names the briefing to pass", () => {
  const root = cliFixture({ briefing: codexBriefingBody({ role: "pipeline-core:not-a-goldfish" }) });
  try {
    assert.throws(() => runCli(root), (error) => error?.code === "attested-briefing" && /lacks agentType/u.test(error.message) && /dispatch-briefing\.mjs wrote/u.test(error.message));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("17 attested CLI: a file outside the briefed allowedPaths is refused with the repair recipe", () => {
  const root = cliFixture({ briefing: codexBriefingBody({ allowedPaths: ["screenshots"] }) });
  try {
    assert.throws(() => runCli(root, gitReaders({ paths: ["screenshots/a.png"] })), (error) => error?.code === "attested-scope"
      && /screenshots\/a\.png/u.test(error.message) && /exact files/u.test(error.message) && /dispatch-briefing\.mjs binding/u.test(error.message));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// N33 A+B+C (D212): the sanctioned addendum route. `--critic-addendum <request>` is the command the close gate's refusal names;
// the request file IS the addendum object. The route refuses an addendum that no consumed, passed Critic receipt binds BEFORE it
// publishes, because the publication is exclusive and a wrongly written addendum could never be replaced.
const N33_BASE = "1".repeat(40);
const N33_HEAD = "2".repeat(40);
function n33Fixture({ commits = [ATT_COMMIT] } = {}) {
  const root = attestedRoot();
  const value = attestedRecord({ commits, candidateCommit: commits.at(-1) });
  const parents = Object.fromEntries(commits.map((commit, index) => [commit, [index === 0 ? ATT_BASE : commits[index - 1]]]));
  const receipt = writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: value }, gitReaders({ parents }));
  const criticBytes = Buffer.from("Independent Critic review of the feature course.\n");
  writeFileSync(join(root, "evidence/critic-NVA-ATT-1.md"), criticBytes);
  const addendum = { schema: CRITIC_DISPOSITION_ADDENDUM_SCHEMA, recordPath: "evidence/dispatch-record-NVA-ATT-1.json", recordSha256: receipt.sha256,
    taskId: "NVA-ATT-1", candidateCommit: value.candidateCommit, reviewCandidateCommit: N33_HEAD, criticPacketId: "d".repeat(32), criticReceiptSha256: "c".repeat(64),
    criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId: "NVA-ATT-1", candidateCommit: value.candidateCommit, path: "evidence/critic-NVA-ATT-1.md",
      sha256: createHash("sha256").update(criticBytes).digest("hex") } };
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch/addendum-request.json"), `${JSON.stringify(addendum)}\n`);
  return { root, value, addendum };
}
/** A course receipt of ANOTHER task whose reviewed range is (N33_BASE, N33_HEAD]; ATT_COMMIT lies inside it unless `outside` names it the base. */
function n33CoverageOptions({ outside = false } = {}) {
  return { coverageOptions: {
    gitRead: (args) => {
      if (args[1] === "--git-common-dir") return ".git";
      if (args[0] === "rev-parse") return N33_HEAD;
      if (args[0] === "merge-base" && outside && args[2] === ATT_COMMIT && args[3] === N33_BASE) return "";
      if (args[0] === "merge-base" && args[3] === N33_BASE) { throw Object.assign(new Error("not an ancestor"), { status: 1 }); }
      return "";
    },
    readBoundCriticReceipt: () => ({ packet: { request: { taskId: "FEATURE-COURSE" }, candidate: { base: N33_BASE, commit: N33_HEAD }, references: [] },
      critic: { reviewPass: true, candidate: { base: N33_BASE, commit: N33_HEAD }, reviewRange: { base: N33_BASE, commit: N33_HEAD, diffSha256: "9".repeat(64) } }, criticReceiptSha256: "c".repeat(64) }),
  } };
}

check("N33 addendum writer admits an orchestrator-attested one-commit record and refuses a two-commit one (D212 A)", () => {
  const { root, addendum } = n33Fixture();
  try {
    const receipt = writeCriticDispositionAddendumObject({ repoRoot: root, addendum });
    assert.equal(receipt.target, "evidence/dispatch-critic-addendum-NVA-ATT-1.json");
    assert.deepEqual(JSON.parse(readFileSync(join(root, receipt.target), "utf8")), addendum);
  } finally { rmSync(root, { recursive: true, force: true }); }
  const two = n33Fixture({ commits: ["8".repeat(40), ATT_COMMIT] });
  try {
    assert.throws(() => writeCriticDispositionAddendumObject({ repoRoot: two.root, addendum: two.addendum }), /authored v3\/v4/u);
    assert.equal(existsSync(join(two.root, criticDispositionAddendumPath("NVA-ATT-1"))), false);
  } finally { rmSync(two.root, { recursive: true, force: true }); }
});

check("N33 --critic-addendum is the third mutually exclusive mode and keeps the usage refusals", () => {
  assert.deepEqual(writerModule.parseArgs(["--repo-root", "r", "--critic-addendum", "scratch/a.json"]), { repoRoot: "r", criticAddendumPath: "scratch/a.json" });
  refusedWith("usage", () => writerModule.parseArgs(["--repo-root", "r", "--critic-addendum", "a.json", "--request", "b.json"]));
  refusedWith("usage", () => writerModule.parseArgs(["--repo-root", "r", "--critic-addendum", "a.json", "--attested-request", "b.json"]));
  refusedWith("usage", () => writerModule.parseArgs(["--repo-root", "r", "--critic-addendum", "a.json", "--critic-addendum", "b.json"]));
});

check("N33 --critic-addendum publishes an addendum a course receipt binds, and refuses one it does not bind without writing", () => {
  const bound = n33Fixture();
  try {
    const receipt = writerModule.runCriticAddendumRequest({ repoRoot: bound.root, criticAddendumPath: "scratch/addendum-request.json" }, n33CoverageOptions());
    assert.equal(receipt.schema, "pipeline.critic-disposition-addendum-write-receipt.v1");
    assert.equal(existsSync(join(bound.root, receipt.target)), true);
    refusedWith("target-exists", () => writerModule.runCriticAddendumRequest({ repoRoot: bound.root, criticAddendumPath: "scratch/addendum-request.json" }, n33CoverageOptions()));
  } finally { rmSync(bound.root, { recursive: true, force: true }); }
  const outside = n33Fixture();
  try {
    refusedWith("addendum-unbound", () => writerModule.runCriticAddendumRequest({ repoRoot: outside.root, criticAddendumPath: "scratch/addendum-request.json" }, n33CoverageOptions({ outside: true })));
    assert.equal(existsSync(join(outside.root, criticDispositionAddendumPath("NVA-ATT-1"))), false, "an unbound addendum must never be published");
  } finally { rmSync(outside.root, { recursive: true, force: true }); }
});

// N35 (D217): the same sanctioned route accepts an addendum naming the LAST round of a registered course that was closed through a
// PO residual acceptance, and publishes nothing when no valid residual acceptance binds the failed last receipt.
const N35_GENESIS = "3".repeat(40);
const N35_ROUND_ONE = "4".repeat(40);
function n35CoverageOptions({ residual }) {
  const history = [
    { request: { packetId: "b".repeat(32), mode: "full" }, candidate: { commit: N35_ROUND_ONE }, diff: { base: N35_GENESIS } },
    { request: { packetId: "d".repeat(32), mode: "delta" }, candidate: { commit: N33_HEAD }, diff: { base: N35_ROUND_ONE } },
  ];
  return { coverageOptions: {
    gitRead: (args) => {
      if (args[1] === "--git-common-dir") return ".git";
      if (args[0] === "rev-parse") return N33_HEAD;
      if (args[0] === "merge-base" && args[2] === ATT_COMMIT && args[3] === N35_GENESIS) throw Object.assign(new Error("not an ancestor"), { status: 1 });
      return "";
    },
    loadResidualDeps: () => (residual ? { residualAcceptance: { junk: true }, verifyResidualAcceptanceFn: () => ({ authorized: true, mode: "chat" }) } : null),
    readCourseHistory: () => history,
    readBoundCriticReceipt: (_input, deps) => {
      if (deps?.residualAcceptance === undefined) throw Object.assign(new Error("Critic findings remain unresolved"), { code: "CVL-CRITIC-FAILED" });
      return { packet: { request: { taskId: "FEATURE-COURSE" }, candidate: { base: N35_ROUND_ONE, commit: N33_HEAD }, references: [] },
        critic: { reviewPass: false, candidate: { base: N35_ROUND_ONE, commit: N33_HEAD }, reviewRange: { base: N35_ROUND_ONE, commit: N33_HEAD, diffSha256: "9".repeat(64) } },
        criticReceiptSha256: "c".repeat(64), residual: { basis: "po-acceptance-of-residual-minor-findings", mode: "chat", acceptanceSha256: "7".repeat(64), findings: [] } };
    },
  } };
}
check("N33 --critic-addendum refuses an absolute, out-of-tree or non-JSON request path", () => {
  const { root } = n33Fixture();
  try {
    for (const path of ["/etc/passwd", "src/addendum.json", "scratch/../src/a.json"]) {
      refusedWith("attested-request-path", () => writerModule.runCriticAddendumRequest({ repoRoot: root, criticAddendumPath: path }, n33CoverageOptions()));
    }
    writeFileSync(join(root, "scratch/not-json.json"), "{ nope");
    refusedWith("addendum-shape", () => writerModule.runCriticAddendumRequest({ repoRoot: root, criticAddendumPath: "scratch/not-json.json" }, n33CoverageOptions()));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// N33 D (D212): early detection. A Critic-required record without covering Critic evidence is named when it is written, with the next
// command, instead of first at the feature close. Advisory only: the record is always written and the close gate stays the one refusing gate.
const N33B_COMMAND = "node <plugin-root>/scripts/dispatch-record-write.mjs --repo-root <repo-root> --critic-addendum <request.json>";

check("N33B an attested request writes the record and its result carries a typed, non-refusing advisory naming the record and the next command", () => {
  const root = cliFixture();
  try {
    const receipt = runCli(root);
    assert.equal(existsSync(join(root, receipt.target)), true, "the advisory must never replace the write");
    const advisory = receipt.criticCoverageAdvisory;
    assert.ok(advisory, "an attested Critic-required record without covering evidence must be named when it is written");
    assert.equal(advisory.schema, "pipeline.critic-coverage-advisory.v1");
    assert.equal(advisory.code, "CRITIC-COVERAGE-PENDING");
    assert.equal(advisory.severity, "advisory");
    assert.deepEqual(advisory.records.map((entry) => entry.taskId), ["NVA-ATT-1"]);
    assert.equal(advisory.records[0].recordPath, receipt.target);
    assert.equal(advisory.records[0].recordSha256, receipt.sha256);
    assert.equal(advisory.records[0].candidateCommit, ATT_COMMIT);
    assert.equal(advisory.records[0].appliedRow, "T3");
    assert.equal(advisory.command, N33B_COMMAND);
    assert.equal(writerModule.CRITIC_ADDENDUM_COMMAND, N33B_COMMAND);
    assert.ok(advisory.line.includes("NVA-ATT-1") && advisory.line.includes(N33B_COMMAND) && !advisory.line.includes("\n"), advisory.line);
    assert.match(advisory.nextStep, /passed, consumed Critic receipt/u);
    assert.match(advisory.nextStep, /CLOSE-CRITIC-EVIDENCE-MISSING/u);
    assert.match(advisory.nextStep, /Do not build the addenda by hand now/u); // measured: two runs followed this text and scripted the addenda the close writes itself
    assert.match(advisory.nextStep, /CLOSE-CRITIC-ADDENDA-WRITTEN/u);
    // The feature close names the same command: one spelling, no second version that could drift.
    assert.ok(readFileSync(join(import.meta.dirname, "close-coordinator.mjs"), "utf8").includes(N33B_COMMAND), "close-coordinator.mjs must spell the same command");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("N33B the named command accepts what the advisory names, and a record is silent only once a bound addendum covers it", () => {
  const { root, addendum } = n33Fixture();
  try {
    const before = writerModule.listUncoveredCriticRecords({ root, ...n33CoverageOptions() });
    assert.deepEqual(before.records.map((entry) => entry.taskId), ["NVA-ATT-1"]);
    assert.equal(before.unavailable, null);
    assert.equal(writerModule.criticCoverageAdvisory(before).records[0].recordSha256, addendum.recordSha256);
    // The command the advisory names, run exactly as named, publishes the addendum ...
    const written = writerModule.runCriticAddendumRequest({ repoRoot: root, criticAddendumPath: "scratch/addendum-request.json" }, n33CoverageOptions());
    assert.equal(existsSync(join(root, written.target)), true);
    // ... and the record is covered: no listing, no advisory.
    const after = writerModule.listUncoveredCriticRecords({ root, ...n33CoverageOptions() });
    assert.deepEqual(after.records, []);
    assert.equal(writerModule.criticCoverageAdvisory(after), null);
    // A published addendum whose receipt does not hold the commit is still uncovered.
    const stillUnbound = writerModule.listUncoveredCriticRecords({ root, ...n33CoverageOptions({ outside: true }) });
    assert.deepEqual(stillUnbound.records.map((entry) => entry.taskId), ["NVA-ATT-1"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("N33B a repository with no dispatch records, or only skipped ones, has nothing to name and an advisory builder that says nothing", () => {
  const root = attestedRoot();
  try {
    const none = writerModule.listUncoveredCriticRecords({ root });
    assert.deepEqual(none.records, []);
    assert.equal(writerModule.criticCoverageAdvisory(none), null);
    writeFileSync(join(root, "evidence/dispatch-record-NVA-SKIP-1.json"), `${JSON.stringify(record({ taskId: "NVA-SKIP-1" }))}\n`);
    const skipped = writerModule.listUncoveredCriticRecords({ root });
    assert.deepEqual(skipped.records, []);
    assert.equal(writerModule.criticCoverageAdvisory(skipped), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("N33B an evaluation that cannot run is named as unavailable, never thrown, and never refuses", () => {
  const advisory = writerModule.criticCoverageAdvisory({ records: [], totalCount: 0, unavailable: "the repository root is unreadable" });
  assert.equal(advisory.code, "CRITIC-COVERAGE-UNAVAILABLE");
  assert.equal(advisory.severity, "advisory");
  assert.match(advisory.line, /unreadable/u);
  const listing = writerModule.listUncoveredCriticRecords({ root: join(tmpdir(), "n33b-no-such-root-ever") });
  assert.equal(typeof listing.unavailable, "string");
  assert.deepEqual(listing.records, []);
});

// Appended last so that no existing case id is renumbered (the corpus count above moves from 39 to 40 for this one case).
check("N35 --critic-addendum publishes an addendum for the last round of a residual-accepted course whose union holds the record, and refuses it without the acceptance (D217)", () => {
  const accepted = n33Fixture();
  try {
    const receipt = writerModule.runCriticAddendumRequest({ repoRoot: accepted.root, criticAddendumPath: "scratch/addendum-request.json" }, n35CoverageOptions({ residual: true }));
    assert.equal(existsSync(join(accepted.root, receipt.target)), true);
  } finally { rmSync(accepted.root, { recursive: true, force: true }); }
  const refused = n33Fixture();
  try {
    refusedWith("addendum-unbound", () => writerModule.runCriticAddendumRequest({ repoRoot: refused.root, criticAddendumPath: "scratch/addendum-request.json" }, n35CoverageOptions({ residual: false })));
    assert.equal(existsSync(join(refused.root, criticDispositionAddendumPath("NVA-ATT-1"))), false, "an unbound addendum must never be published");
  } finally { rmSync(refused.root, { recursive: true, force: true }); }
});

// C18-1E (AC-108): the attempt-terminal binding accepts the original parent and, only with the typed movedHead evidence, a descendant parent.
check("the attempt-terminal parent binding accepts the original parent and a typed moved-HEAD descendant, and refuses every other lineage", () => {
  const root = mkdtempSync(join(tmpdir(), "dispatch-record-moved-"));
  try {
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-C", root, ...args], { encoding: "utf8" }).trim();
    git("init", "-q");
    writeFileSync(join(root, "a.txt"), "a\n"); git("add", "a.txt"); git("commit", "-qm", "base");
    const candidate = git("rev-parse", "HEAD");
    writeFileSync(join(root, "b.txt"), "b\n"); git("add", "b.txt"); git("commit", "-qm", "sibling");
    const sibling = git("rev-parse", "HEAD");
    git("checkout", "-q", "--detach", candidate);
    writeFileSync(join(root, "c.txt"), "c\n"); git("add", "c.txt"); git("commit", "-qm", "unrelated branch");
    const other = git("rev-parse", "HEAD");
    const bound = writerModule.nativeAttemptTerminalParentBound;
    assert.equal(typeof bound, "function");
    const binding = { candidateCommit: candidate };
    const v1 = { schema: "pipeline.native-goldfish-host-observation.v1" };
    assert.equal(bound({ receipt: { ...v1, parent: candidate }, binding, root }), true, "original lineage");
    assert.equal(bound({ receipt: { ...v1, parent: sibling }, binding, root }), false, "descendant parent without evidence");
    const mh = { admittedHead: sibling, baselineCommit: candidate };
    assert.equal(bound({ receipt: { ...v1, parent: sibling, movedHead: mh }, binding, root }), true, "typed descendant");
    assert.equal(bound({ receipt: { ...v1, parent: sibling, movedHead: { ...mh, admittedHead: candidate } }, binding, root }), false, "admitted head differs from parent");
    assert.equal(bound({ receipt: { ...v1, parent: sibling, movedHead: { ...mh, baselineCommit: sibling } }, binding, root }), false, "baseline is not the briefing candidate");
    assert.equal(bound({ receipt: { ...v1, parent: sibling, movedHead: { admittedHead: sibling } }, binding, root }), false, "incomplete evidence");
    assert.equal(bound({ receipt: { ...v1, parent: sibling, movedHead: { ...mh, extra: 1 } }, binding, root }), false, "extra evidence key");
    assert.equal(bound({ receipt: { ...v1, parent: other, movedHead: { admittedHead: other, baselineCommit: candidate } }, binding, root }), true, "a sibling-branch commit on the candidate is a descendant");
    const orphan = git("commit-tree", "-m", "orphan", `${candidate}^{tree}`);
    assert.equal(bound({ receipt: { ...v1, parent: orphan, movedHead: { admittedHead: orphan, baselineCommit: candidate } }, binding, root }), false, "not a descendant of the candidate");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C70-S2 --root is an exact alias of --repo-root: same result, same validation, both flags only when equal", () => {
  assert.deepEqual(writerModule.parseArgs(["--root", "r", "--request", "a.json"]), { repoRoot: "r", requestPath: "a.json" });
  assert.deepEqual(writerModule.parseArgs(["--root", "r", "--attested-request", "b.json"]), { repoRoot: "r", attestedRequestPath: "b.json" });
  assert.deepEqual(writerModule.parseArgs(["--root", "r", "--critic-addendum", "c.json"]), { repoRoot: "r", criticAddendumPath: "c.json" });
  assert.deepEqual(writerModule.parseArgs(["--root", "r", "--repo-root", "r", "--request", "a.json"]), { repoRoot: "r", requestPath: "a.json" });
  refusedWith("usage", () => writerModule.parseArgs(["--root", "r", "--repo-root", "s", "--request", "a.json"]));
  refusedWith("usage", () => writerModule.parseArgs(["--root", "r", "--root", "r", "--request", "a.json"]));
  refusedWith("usage", () => writerModule.parseArgs(["--root", "r"]));
  refusedWith("usage", () => writerModule.parseArgs(["--root", "", "--request", "a.json"]));
  refusedWith("usage", () => writerModule.parseArgs(["--root", "r", "--request", "a.json", "--attested-request", "b.json"]));
});

// C72 W6-OM (C54; AC-264 closest criterion): `observed` only when exactly one host child-worktree record of THIS dispatch carries the model the host observed.
const omRecord = (model, sliceId = "NVA-ATT-1") => ({ sliceId, ...(model === null ? {} : { observedModel: { model, observedAt: "2026-11-30T00:00:00.000Z" } }) });
const omRun = (records, { model = "flash", runner = "antigravity" } = {}) => { const root = cliFixture({ briefing: briefingBody({ runner, model, effort: "medium" }) }); let reads = 0;
  try { const target = runCli(root, { ...gitReaders(), readChildWorktreeRecords: () => { reads += 1; if (records instanceof Error) throw records; return records; } }).target; return { persisted: JSON.parse(readFileSync(join(root, target))), reads }; } finally { rmSync(root, { recursive: true, force: true }); } };
const OM_CONV = "11111111-1111-4111-8111-111111111111";
const omTranscriptRun = (models, hostRecords = [], request = { childConversationId: OM_CONV }, { runner = "antigravity", model = "flash" } = {}) => {
  const root = cliFixture({ briefing: briefingBody({ runner, model, effort: "medium" }), request });
  try {
    const receipt = runCli(root, { ...gitReaders(), readChildWorktreeRecords: () => hostRecords, readConversationTranscriptRecords: () => models.map((name, index) => ({ step_index: index, type: "PLANNER_RESPONSE", ...(name === null ? {} : { model: name }) })) });
    return { receipt, persisted: JSON.parse(readFileSync(join(root, receipt.target))) };
  } finally { rmSync(root, { recursive: true, force: true }); }
};
check("W6-OM attested CLI: exactly one host record of this dispatch with an observed model makes the record say observed; a mismatch is recorded as-is with a typed note", () => {
  const same = omRun([omRecord("gemini-4-neon-tiered-high")]).persisted;
  assert.deepEqual([same.attestation.modelAssurance, same.attestation.observedModel, same.model, same.log.length], ["observed", "gemini-4-neon-tiered-high", "flash", 1]);
  assert.doesNotMatch(same.log[0].note, /not an observation/u);
  const other = omRun([omRecord("gemini-4-carbon-high")]).persisted;
  assert.deepEqual([other.attestation.modelAssurance, other.model], ["observed", "flash"], "recorded as-is: nothing corrected, nothing refused");
  assert.deepEqual(other.log[1], { phase: "model-observation", toolUseCount: 0, note: "model-mismatch;declared:flash;observed:gemini-4-carbon-high" });
  // C75-C (R-2, AC-264 closest criterion): without a host record the child's own brain transcript (the step shape usage-ledger-core's step reader reads: `model` on PLANNER_RESPONSE) is the
  // observation, named by `observedConversationId`; a drift is a visible, non-blocking warning on the receipt and the same `model-observation` note.
  const viaTranscript = omTranscriptRun(["gemini-4-carbon-high", "gemini-4-carbon-high"]);
  assert.deepEqual([viaTranscript.persisted.attestation.modelAssurance, viaTranscript.persisted.attestation.observedModel, viaTranscript.persisted.attestation.observedConversationId, viaTranscript.persisted.model], ["observed", "gemini-4-carbon-high", OM_CONV, "flash"]);
  assert.equal(viaTranscript.persisted.log[1].note, "model-mismatch;declared:flash;observed:gemini-4-carbon-high");
  assert.deepEqual([viaTranscript.receipt.modelDrift.blocking, viaTranscript.receipt.modelDrift.declared, viaTranscript.receipt.modelDrift.observed], [false, "flash", "gemini-4-carbon-high"]);
  assert.match(viaTranscript.receipt.modelDrift.text, /^MODEL-DRIFT: declared flash, observed gemini-4-carbon-high;/u);
  const noDrift = omTranscriptRun(["gemini-4-neon-tiered-high"]);
  assert.deepEqual([noDrift.persisted.attestation.modelAssurance, Object.hasOwn(noDrift.receipt, "modelDrift")], ["observed", false]);
  const hostWins = omTranscriptRun(["gemini-4-carbon-high"], [omRecord("gemini-4-neon-tiered-high")]);
  assert.deepEqual([hostWins.persisted.attestation.observedModel, Object.hasOwn(hostWins.persisted.attestation, "observedConversationId")], ["gemini-4-neon-tiered-high", false], "a host record is the stronger source");
});
check("W6-OM attested CLI: no record, an unobserved record, two records, another dispatch's record, an unreadable store and a non-antigravity runner all stay declared-unobserved", () => {
  for (const records of [[], [omRecord(null)], [omRecord("gemini-4-neon-high"), omRecord(null)], [omRecord("gemini-4-neon-high", "OTHER-1")], new Error("unreadable")]) {
    const { persisted } = omRun(records);
    assert.deepEqual([persisted.attestation.modelAssurance, Object.hasOwn(persisted.attestation, "observedModel"), /not an observation/u.test(persisted.log[0].note)], ["declared-unobserved", false, true], JSON.stringify(records));
  }
  const codex = omRun([omRecord("gemini-4-neon-high")], { runner: "codex", model: "gpt-5.5" });
  assert.deepEqual([codex.persisted.attestation.modelAssurance, codex.reads], ["declared-unobserved", 0], "a runner whose host exposes no observation never reads the store");
  // C75-C: a transcript that records no model, several models, or a request without (or with a malformed) conversation id leaves the label; a conversation id for another runner is refused.
  for (const [models, request] of [[[null, null], undefined], [["gemini-4-neon-high", "gemini-4-carbon-high"], undefined], [["gemini-4-neon-high"], {}], [["gemini-4-neon-high"], { childConversationId: "not-a-conversation" }]]) {
    const { persisted } = omTranscriptRun(models, [], request);
    assert.deepEqual([persisted.attestation.modelAssurance, Object.hasOwn(persisted.attestation, "observedModel"), Object.hasOwn(persisted.attestation, "observedConversationId")], ["declared-unobserved", false, false], JSON.stringify([models, request]));
  }
  refusedWith("attested-request-shape", () => omTranscriptRun(["gemini-4-neon-high"], [], { childConversationId: OM_CONV }, { runner: "codex", model: "gpt-5.5" }));
});
check("W6-OM writer: a claimed observed is accepted only when exactly one host record of the task carries that very model", () => {
  const claim = attestedRecord({ runner: "antigravity", model: "flash", attestation: { ...attestedRecord().attestation, modelAssurance: "observed", observedModel: "gemini-4-neon-high" } });
  const write = (records) => { const root = attestedRoot(); try { return writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record: claim }, { ...gitReaders(), readChildWorktreeRecords: () => records }); } finally { rmSync(root, { recursive: true, force: true }); } };
  assert.equal(write([omRecord("gemini-4-neon-high")]).taskId, "NVA-ATT-1");
  for (const records of [[], [omRecord(null)], [omRecord("gemini-4-neon-low")], [omRecord("gemini-4-neon-high"), omRecord("gemini-4-neon-high")], [omRecord("gemini-4-neon-high", "OTHER-1")]]) refusedWith("record-observed-model", () => write(records));
  // C75-C: a claim that names its conversation is re-derived from that conversation's own transcript, never from the store; a record that names a conversation without an observed model is malformed.
  const fromTranscript = attestedRecord({ runner: "antigravity", model: "flash", attestation: { ...attestedRecord().attestation, modelAssurance: "observed", observedModel: "gemini-4-neon-high", observedConversationId: OM_CONV } });
  const writeVia = (rows, record = fromTranscript) => { const root = attestedRoot(); try { return writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: "evidence/dispatch-record-NVA-ATT-1.json", record }, { ...gitReaders(), readChildWorktreeRecords: () => [omRecord("gemini-4-neon-high")], readConversationTranscriptRecords: () => rows }); } finally { rmSync(root, { recursive: true, force: true }); } };
  assert.equal(writeVia([{ type: "PLANNER_RESPONSE", model: "gemini-4-neon-high" }]).taskId, "NVA-ATT-1");
  for (const rows of [[], [{ type: "PLANNER_RESPONSE", model: "gemini-4-neon-low" }], [{ type: "PLANNER_RESPONSE", model: "gemini-4-neon-high" }, { type: "PLANNER_RESPONSE", model: "gemini-4-carbon-high" }]]) refusedWith("record-observed-model", () => writeVia(rows));
  refusedWith("record-attestation", () => writeVia([], attestedRecord({ runner: "antigravity", model: "flash", attestation: { ...attestedRecord().attestation, modelAssurance: "declared-unobserved", observedConversationId: OM_CONV } })));
});

// C77 W2 TDD (GF16-8a/8b, GF16-22): canonical RED path, auto-bind, --no-red-reason enforcement, and harness-error classification.
check("GF16-22 canonicalRedEvidencePath returns the single canonical RED path and rejects unsafe ids", () => {
  assert.equal(typeof writerModule.canonicalRedEvidencePath, "function");
  assert.equal(writerModule.canonicalRedEvidencePath("c77-w2-tdd"), "evidence/c77-w2-tdd-red-evidence.txt");
  for (const bad of ["", ".", "..", "../x", "a/b", "a*", undefined, null, 7]) {
    assert.equal(writerModule.canonicalRedEvidencePath(bad), null);
  }
});

check("GF16-8a auto-binds canonical RED evidence file (root and feature-scoped) when regular non-empty with non-zero exit", () => {
  const root = cliFixture();
  try {
    const receipt = runCli(root);
    assert.equal(receipt.testFirstEvidence, "attested");
    assert.equal(receipt.testFirstEvidencePath, "evidence/NVA-ATT-1-red-evidence.txt");
    const persisted = JSON.parse(readFileSync(join(root, receipt.target), "utf8"));
    assert.match(persisted.log[0].note, /testFirstEvidence: attested/u);
    assert.match(persisted.log[0].note, /evidence\/NVA-ATT-1-red-evidence\.txt/u);
  } finally { rmSync(root, { recursive: true, force: true }); }

  const featRoot = cliFixture({
    withRed: false,
    briefing: briefingBody({ itemDelivery: { criterionLocator: { sourcePath: "specs/my-feat/spec.md" } } }),
  });
  try {
    mkdirSync(join(featRoot, "specs/my-feat/evidence"), { recursive: true });
    writeFileSync(join(featRoot, "specs/my-feat/evidence/NVA-ATT-1-red-evidence.txt"), "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\nERR_ASSERTION\n--- stderr ---\n");
    const receipt = runCli(featRoot);
    assert.equal(receipt.testFirstEvidence, "attested");
    assert.equal(receipt.testFirstEvidencePath, "specs/my-feat/evidence/NVA-ATT-1-red-evidence.txt");
  } finally { rmSync(featRoot, { recursive: true, force: true }); }
});

check("GF16-8b refuses Goldfish dispatch without RED evidence or --no-red-reason with DRW-TEST-FIRST-REQUIRED naming both routes", () => {
  const missingRoot = cliFixture({ withRed: false });
  try {
    assert.throws(
      () => runCli(missingRoot),
      (error) => error?.code === "DRW-TEST-FIRST-REQUIRED"
        && /evidence\/NVA-ATT-1-red-evidence\.txt/u.test(error.message)
        && /capture-evidence\.mjs/u.test(error.message)
        && /--no-red-reason/u.test(error.message),
    );
    assert.equal(existsSync(join(missingRoot, "evidence/dispatch-record-NVA-ATT-1.json")), false);
  } finally { rmSync(missingRoot, { recursive: true, force: true }); }

  const zeroExitRoot = cliFixture({ withRed: false });
  try {
    writeFileSync(join(zeroExitRoot, "evidence/NVA-ATT-1-red-evidence.txt"), "command: node --test\nlabel: green\nexitCode: 0\n--- stdout ---\npass\n--- stderr ---\n");
    refusedWith("DRW-TEST-FIRST-REQUIRED", () => runCli(zeroExitRoot));
  } finally { rmSync(zeroExitRoot, { recursive: true, force: true }); }

  const shortReasonRoot = cliFixture({ withRed: false });
  try {
    refusedWith("DRW-TEST-FIRST-REQUIRED", () => runCli(shortReasonRoot, gitReaders(), { noRedReason: "  abc  " }));
  } finally { rmSync(shortReasonRoot, { recursive: true, force: true }); }
});

check("GF16-8b accepts --no-red-reason with >= 8 non-space chars and records no-RED reason in log note", () => {
  const root = cliFixture({ withRed: false });
  try {
    const receipt = runCli(root, gitReaders(), { noRedReason: "docs and config only slice" });
    assert.equal(receipt.testFirstEvidence, "absent");
    assert.equal(receipt.noRedReason, "docs and config only slice");
    const persisted = validateDispatchRecord(JSON.parse(readFileSync(join(root, receipt.target), "utf8")));
    assert.match(persisted.log[0].note, /no-RED reason: docs and config only slice/u);
    assert.deepEqual(writerModule.parseArgs(["--root", "r", "--attested-request", "b.json", "--no-red-reason", "docs only change"]), {
      repoRoot: "r", attestedRequestPath: "b.json", noRedReason: "docs only change",
    });
    assert.deepEqual(writerModule.parseArgs(["--root", "r", "--request", "a.json", "--dispatch-id", "T1", "--red-evidence", "evidence/T1-red-evidence.txt"]), {
      repoRoot: "r", requestPath: "a.json", dispatchId: "T1", redEvidencePath: "evidence/T1-red-evidence.txt",
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("GF16-8b classifies harness/import errors as red-harness-error and refuses unless --no-red-reason is given", () => {
  const root = cliFixture({ withRed: false });
  try {
    writeFileSync(join(root, "evidence/NVA-ATT-1-red-evidence.txt"), "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\n--- stderr ---\nReferenceError: require is not defined in ES module scope\n");
    const classified = writerModule.classifyRedEvidenceFile(root, "evidence/NVA-ATT-1-red-evidence.txt");
    assert.equal(classified.status, "red-harness-error");
    assert.throws(
      () => runCli(root),
      (error) => error?.code === "DRW-TEST-FIRST-REQUIRED" && /red-harness-error/u.test(error.message),
    );
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("AGY18-P1-4: greenfield ERR_MODULE_NOT_FOUND and Cannot find module classify as attested RED evidence", () => {
  const root = cliFixture({ withRed: false });
  try {
    writeFileSync(join(root, "evidence/NVA-ATT-1-red-evidence.txt"),
      "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\n--- stderr ---\nError [ERR_MODULE_NOT_FOUND]: Cannot find module '/repo/src/new.mjs' imported from /repo/src/new.test.mjs\n");
    const esm = writerModule.classifyRedEvidenceFile(root, "evidence/NVA-ATT-1-red-evidence.txt");
    assert.equal(esm.status, "attested");
    assert.equal(esm.ok, true);
    writeFileSync(join(root, "evidence/NVA-ATT-2-red-evidence.txt"),
      "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\n--- stderr ---\nError: Cannot find module './not-yet-created'\n");
    const cjs = writerModule.classifyRedEvidenceFile(root, "evidence/NVA-ATT-2-red-evidence.txt");
    assert.equal(cjs.status, "attested");
    assert.equal(cjs.ok, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("MAC18-7: attestedInputPath refuses absolute paths and appends a repo-relative repair hint for /scratch/, /evidence/, or /specs/", () => {
  for (const [abs, rel] of [
    ["/abs/repo/scratch/briefing.md", "scratch/briefing.md"],
    ["/abs/repo/evidence/handback.txt", "evidence/handback.txt"],
    ["/abs/repo/specs/feat/handback.md", "specs/feat/handback.md"],
    ["/scratch/briefing.md", "scratch/briefing.md"],
    ["C:\\abs\\repo\\scratch\\briefing.md", "scratch/briefing.md"],
  ]) {
    assert.throws(
      () => writerModule.attestedInputPath(abs, "briefingPath"),
      (error) => error?.code === "attested-request-path"
        && /repository-relative path under scratch\/, evidence\/ or specs\//u.test(error.message)
        && error.message.includes(rel)
        && !error.message.includes("/abs/repo")
        && !error.message.includes("C:\\abs"),
      abs,
    );
  }
  for (const noHint of ["/etc/passwd", "/abs/repo/scratch/../etc/passwd"]) {
    assert.throws(
      () => writerModule.attestedInputPath(noHint, "briefingPath"),
      (error) => error?.code === "attested-request-path" && !/pass the repo-relative path/u.test(error.message),
      noHint,
    );
  }
});

check("C101-G: runAttestedRequest accepts CRLF-delimited briefing marker and fail-open persists evidence/briefing-<dispatchId>.md without overwriting existing", () => {
  const crlfBriefing = briefingBody().replace(/\n/gu, "\r\n");
  const root = cliFixture({ briefing: crlfBriefing });
  try {
    const receipt = runCli(root);
    assert.equal(receipt.target, "evidence/dispatch-record-NVA-ATT-1.json");
    const persistedBriefing = join(root, "evidence", "briefing-NVA-ATT-1.md");
    assert.equal(existsSync(persistedBriefing), true, "attested request persists briefing copy to evidence/briefing-<id>.md");
    assert.deepEqual(readFileSync(persistedBriefing), readFileSync(join(root, "scratch", "briefing.md")));
  } finally { rmSync(root, { recursive: true, force: true }); }

  const existingRoot = cliFixture();
  try {
    const preExisting = join(existingRoot, "evidence", "briefing-NVA-ATT-1.md");
    writeFileSync(preExisting, "pre-existing-briefing\n");
    const receipt = runCli(existingRoot);
    assert.equal(receipt.target, "evidence/dispatch-record-NVA-ATT-1.json");
    assert.equal(readFileSync(preExisting, "utf8"), "pre-existing-briefing\n", "existing evidence/briefing-<id>.md is never overwritten");
  } finally { rmSync(existingRoot, { recursive: true, force: true }); }
});

check("C101-G: runAttestedRequest skips briefing copy when writeFileSync dependency is mocked and never throws on symlink target", () => {
  const root = cliFixture();
  try {
    const mockedWrites = [];
    const deps = {
      ...gitReaders(),
      writeFileSync(filePath, data) { mockedWrites.push(filePath); writeFileSync(filePath, data); },
      fsyncSync() {},
    };
    const receipt = runCli(root, deps);
    assert.equal(receipt.target, "evidence/dispatch-record-NVA-ATT-1.json");
    assert.equal(existsSync(join(root, "evidence", "briefing-NVA-ATT-1.md")), false, "mocked writeFileSync skips evidence briefing copy");
  } finally { rmSync(root, { recursive: true, force: true }); }

  const symRoot = cliFixture();
  try {
    const outside = join(symRoot, "outside.md");
    writeFileSync(outside, "untouched\n");
    try { symlinkSync(outside, join(symRoot, "evidence", "briefing-NVA-ATT-1.md")); } catch { /* skip symlink on restricted host */ }
    const receipt = runCli(symRoot);
    assert.equal(receipt.target, "evidence/dispatch-record-NVA-ATT-1.json");
    assert.equal(readFileSync(outside, "utf8"), "untouched\n", "symlink target is never overwritten");
  } finally { rmSync(symRoot, { recursive: true, force: true }); }
});

// QG-04: 46 -> 47 (a Claude record on a configured route), 47 -> 48 (C70-S2: the --root alias), 48 -> 51 (C72 W6-OM: three cases), 51 -> 56 (C77 W2 TDD: GF16-8a/8b/22), 56 -> 57 (C79 MAC18-7: attestedInputPath hint), 57 -> 58 (AGY18-P1-4: greenfield ERR_MODULE_NOT_FOUND), 58 -> 60 (C101-G: CRLF marker + evidence briefing persistence); the corpus is otherwise unchanged.
assert.equal(cases.length, 60,"the complete dispatch-record writer corpus must be registered before execution begins");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({
  cases: cases,
  fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
});
