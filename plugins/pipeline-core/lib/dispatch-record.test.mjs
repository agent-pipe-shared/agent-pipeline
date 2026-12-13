// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { openSync } from "node:fs";
import { declaredPaths, dispatchRecordSha256, isTerminalOutcome, missingBriefingFields, normalizeDispatchRecordPath, reportSha256, validateDispatchRecord, validateLegacyDispatchRecord, validatePreviousDispatchRecord } from "./dispatch-record.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { CRITIC_REQUIRED_SCHEMA, CRITIC_SKIP_SCHEMA, CRITIC_TRIGGER_INPUT_SCHEMA } from "./critic-skip-decision.mjs";
import { devNull } from "node:os";

const SHA = "a".repeat(40);
const trigger = (overrides = {}) => ({ schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 0, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false }, ...overrides });
const skip = () => ({ schema: CRITIC_SKIP_SCHEMA, trigger: trigger(), appliedRow: "T5", reason: "no mandatory review trigger" });
const opening = () => ({ schema: "pipeline.dispatch-record.v3", taskId: "NVA-B-1", agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium", rulesetSha: "0.6.2+local", dispatcher: "Elephant", candidateCommit: SHA, resultSha256: null, outcome: "in-progress", commits: [], log: [], report: null, criticSkip: skip() });
const terminal = () => ({ ...opening(), candidateCommit: "b".repeat(40), resultSha256: "d".repeat(64), outcome: "completed", commits: ["b".repeat(40)], log: [{ phase: "verify", toolUseCount: 12, note: "focused checks passed" }], report: { text: "Done.", changedFiles: ["plugins/pipeline-core/lib/x.mjs - implementation", { path: "plugins/pipeline-core/lib/x.test.mjs" }] } });

const cases = [];
function check(name, run) {
  cases.push({ id: `DRC${String(cases.length + 1).padStart(2, "0")}`, name, run });
}

check("opening and terminal records share the strict closed contract", () => {
  assert.deepEqual(validateDispatchRecord(opening()), opening());
  assert.deepEqual(validateDispatchRecord(terminal()), terminal());
  assert.match(dispatchRecordSha256(terminal()), /^[a-f0-9]{64}$/u);
  const withAllowance = {
    ...terminal(),
    closingAllowance: {
      schema: "pipeline.dispatch-closing-allowance.v1",
      taskId: terminal().taskId,
      committed: ["b".repeat(40)],
      verifiedGreen: [{ name: "test-suite", exitCode: 0 }],
      remainsUndone: ["remaining-check"],
      nextBriefingAdjustments: ["increase budget by 10"],
    },
  };
  assert.deepEqual(validateDispatchRecord(withAllowance), withAllowance);
});
check("v2 is explicit read-only legacy evidence while v3 requires exactly one Critic disposition", () => {
  const legacy = { ...opening(), schema: "pipeline.dispatch-record.v2" };
  delete legacy.criticSkip;
  assert.deepEqual(validateLegacyDispatchRecord(legacy), legacy);
  assert.throws(() => validateDispatchRecord(legacy));
  const missing = opening(); delete missing.criticSkip;
  assert.throws(() => validateDispatchRecord(missing), (error) => error?.code === "record-critic-disposition");
  assert.throws(() => validateDispatchRecord({ ...opening(), criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId: "NVA-B-1", candidateCommit: SHA, path: "evidence/critic-NVA-B-1.json", sha256: "e".repeat(64) } }), (error) => error?.code === "record-critic-disposition");
});
check("required Critic disposition is valid while pending and must be replaced by evidence", () => {
  const pending = opening(); delete pending.criticSkip;
  pending.criticRequired = { schema: CRITIC_REQUIRED_SCHEMA, trigger: trigger({ rigorLevel: 2 }), appliedRow: "T3" };
  assert.deepEqual(validateDispatchRecord(pending), pending);
  const complete = terminal(); delete complete.criticSkip;
  complete.criticEvidence = { schema: "pipeline.critic-evidence-reference.v1", taskId: complete.taskId, candidateCommit: complete.candidateCommit, path: "evidence/critic-NVA-B-1.json", sha256: "e".repeat(64) };
  assert.deepEqual(validateDispatchRecord(complete), complete);
});
check("no-delivery is terminal observation only and cannot claim delivery or automatic Critic skip", () => {
  const noDelivery = terminal();
  noDelivery.outcome = "completed-no-delivery";
  noDelivery.commits = [];
  noDelivery.report = { text: "Observed no delivered changes.", changedFiles: [], orchestratorAddedFiles: [] };
  delete noDelivery.criticSkip;
  noDelivery.criticRequired = { schema: CRITIC_REQUIRED_SCHEMA, trigger: trigger({ rigorLevel: 2 }), appliedRow: "T3" };
  assert.deepEqual(validateDispatchRecord(noDelivery), noDelivery);
  assert.throws(() => validateDispatchRecord({ ...noDelivery, commits: ["b".repeat(40)] }), (error) => error?.code === "record-no-delivery");
  assert.throws(() => validateDispatchRecord({ ...noDelivery, report: { ...noDelivery.report, changedFiles: ["src/x.mjs"] } }), (error) => error?.code === "record-no-delivery");
  // Neither legacy top-level claims nor nested claims may hide behind the other.
  for (const orchestratorAddedFiles of [["src/x.mjs"], [{ path: "src/x.mjs" }]]) {
    assert.throws(() => validateDispatchRecord({ ...noDelivery, orchestratorAddedFiles }), (error) => error?.code === "record-no-delivery");
    assert.throws(() => validateDispatchRecord({ ...noDelivery, orchestratorAddedFiles: [], report: { ...noDelivery.report, orchestratorAddedFiles } }), (error) => error?.code === "record-no-delivery");
  }
  const closingAllowance = { schema: "pipeline.dispatch-closing-allowance.v1", taskId: noDelivery.taskId, committed: [], verifiedGreen: [], remainsUndone: [], nextBriefingAdjustments: [] };
  assert.deepEqual(validateDispatchRecord({ ...noDelivery, orchestratorAddedFiles: [], closingAllowance }), { ...noDelivery, orchestratorAddedFiles: [], closingAllowance });
  for (const committed of [["b".repeat(40)], ["claimed authored work"]]) assert.throws(() => validateDispatchRecord({ ...noDelivery, closingAllowance: { ...closingAllowance, committed } }), (error) => error?.code === "record-no-delivery");
  const automaticSkip = { ...noDelivery, criticSkip: skip() };
  delete automaticSkip.criticRequired;
  assert.throws(() => validateDispatchRecord(automaticSkip), (error) => error?.code === "record-no-delivery");
});
check("v4 distinguishes read-only and stopped non-authoring terminal returns", () => {
  const report = { text: "Observed without authored commit.", changedFiles: [] };
  for (const [kind, outcome] of [["read-only", "read-only-completed"], ["stopped-without-commit", "stopped-without-commit"]]) {
    const value = { ...terminal(), schema: "pipeline.dispatch-record.v4", resultSha256: reportSha256(report.text), outcome, outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind }, commits: [], report };
    assert.deepEqual(validateDispatchRecord(value), value);
    assert.throws(() => validateDispatchRecord({ ...value, commits: [value.candidateCommit] }), (error) => error?.code === "record-commit-binding");
    assert.throws(() => validateDispatchRecord({ ...value, resultSha256: "d".repeat(64) }), (error) => error?.code === "record-result-binding");
  }
  const forged = { ...terminal(), schema: "pipeline.dispatch-record.v4", resultSha256: reportSha256(report.text), outcome: "read-only-completed", outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" }, report };
  assert.throws(() => validateDispatchRecord(forged), (error) => error?.code === "record-outcome-classification");
  const undelivered = { ...opening(), schema: "pipeline.dispatch-record.v4", outcome: "completed-no-delivery", outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "completed-undelivered" }, observationIdentity: { dispatchId: "dispatch-1", attemptId: "attempt-1" } };
  delete undelivered.criticSkip;
  undelivered.criticRequired = { schema: CRITIC_REQUIRED_SCHEMA, trigger: trigger({ rigorLevel: 2 }), appliedRow: "T3" };
  assert.deepEqual(validateDispatchRecord(undelivered), undelivered);
  const agyObservation = { ...undelivered, runner: "antigravity", model: "gemini-3.8-flash-high" };
  assert.deepEqual(validateDispatchRecord(agyObservation), agyObservation);
  assert.throws(() => validateDispatchRecord({ ...agyObservation, runner: "untrusted-runner" }), (error) => error?.code === "record-runner");
  assert.throws(() => validatePreviousDispatchRecord({ ...terminal(), runner: "antigravity" }), (error) => error?.code === "record-shape");
  for (const change of [
    { resultSha256: "d".repeat(64) }, { commits: [SHA] },
    { report: { text: "Agent completed.", changedFiles: [] } },
    { orchestratorAddedFiles: ["src/x.mjs"] },
    { outcome: "stopped-without-commit" },
  ]) assert.throws(() => validateDispatchRecord({ ...undelivered, ...change }), (error) => error?.code === "record-no-delivery");
  for (const invalid of [
    { ...undelivered, observationIdentity: { dispatchId: "dispatch-1", attemptId: "../attempt" } },
    { ...undelivered, observationIdentity: { dispatchId: "dispatch/path", attemptId: "attempt-1" } },
    { ...undelivered, observationIdentity: { dispatchId: "d".repeat(129), attemptId: "attempt-1" } },
    { ...undelivered, observationIdentity: undefined },
    { ...undelivered, criticSkip: skip(), criticRequired: undefined },
  ]) assert.throws(() => validateDispatchRecord(invalid));
  assert.throws(() => validateDispatchRecord({ ...undelivered, closingAllowance: { schema: "pipeline.dispatch-closing-allowance.v1", taskId: undelivered.taskId, committed: ["false"], verifiedGreen: [], remainsUndone: [], nextBriefingAdjustments: [] } }), (error) => error?.code === "record-no-delivery");
});
check("skip cannot falsely claim T5 when A/G/S, high-risk or rigor triggers require review", () => {
  for (const triggerInput of [
    trigger({ diff: { mechanical: false, architecture: true, guardrails: false, security: false } }),
    trigger({ diff: { mechanical: false, architecture: false, guardrails: true, security: false } }),
    trigger({ diff: { mechanical: false, architecture: false, guardrails: false, security: true } }),
    trigger({ riskClass: "high" }),
    trigger({ rigorLevel: 2 }),
    trigger({ rigorLevel: 1 }),
  ]) assert.throws(() => validateDispatchRecord({ ...opening(), criticSkip: { ...skip(), trigger: triggerInput } }), (error) => error?.code === "record-critic-trigger");
});
check("Critic evidence is bound to this task, candidate and repository-local artifact digest", () => {
  const evidenced = opening();
  delete evidenced.criticSkip;
  evidenced.criticEvidence = { schema: "pipeline.critic-evidence-reference.v1", taskId: evidenced.taskId, candidateCommit: evidenced.candidateCommit, path: "backlog/evidence/critic-NVA-B-1.md", sha256: "e".repeat(64) };
  assert.deepEqual(validateDispatchRecord(evidenced), evidenced);
  for (const criticEvidence of [
    { ...evidenced.criticEvidence, taskId: "OTHER" },
    { ...evidenced.criticEvidence, candidateCommit: "f".repeat(40) },
    { ...evidenced.criticEvidence, path: "docs/critic.md" },
    { ...evidenced.criticEvidence, sha256: "bad" },
  ]) assert.throws(() => validateDispatchRecord({ ...evidenced, criticEvidence }), (error) => error?.code === "record-critic-binding");
});
check("terminality and legacy briefing/path extraction retain verifier semantics", () => {
  assert.equal(isTerminalOutcome("stopped-tool-budget"), true);
  assert.equal(isTerminalOutcome("in progress"), false);
  assert.deepEqual(missingBriefingFields({ model: "x", rulesetSha: "y", report: {} }), ["report"]);
  assert.deepEqual(declaredPaths(terminal()), ["plugins/pipeline-core/lib/x.mjs", "plugins/pipeline-core/lib/x.test.mjs"]);
});
check("missing, unknown and malformed fields fail closed", () => {
  for (const value of [
    { ...opening(), model: "" }, { ...opening(), effort: "" }, { ...opening(), candidateCommit: "abc" },
    { ...opening(), outcome: "In Progress" }, { ...opening(), unknown: true }, { ...opening(), taskId: "../x" },
    { ...opening(), outcome: "completed" },
    { ...terminal(), resultSha256: null }, { ...terminal(), resultSha256: "bad" },
    { ...terminal(), commits: [] },
    { ...terminal(), candidateCommit: "c".repeat(40) },
    { ...terminal(), commits: ["b".repeat(40), "c".repeat(40)], candidateCommit: "b".repeat(40) },
  ]) assert.throws(() => validateDispatchRecord(value));
});
check("computed, escaping and duplicate paths are rejected", () => {
  for (const path of ["../x", "/tmp/x", "src\\x", "src/$NAME", "src/$(pwd)", "src/*.mjs", "src//x", ":(top)src/x", "src/{a,b}", "src/a?.ts"])
    assert.throws(() => normalizeDispatchRecordPath(path));
  // K-32 (Glossover, 29c): framework route folders are literal paths; git calls take them with --literal-pathspecs.
  for (const path of ["src/app/(payload)/cms-api/[...slug]/route.ts", "src/app/(group)/page.tsx", "src/[id].ts"])
    assert.equal(normalizeDispatchRecordPath(path), path);
  assert.deepEqual(declaredPaths({ report: { changedFiles: ["src/app/(payload)/cms-api/[...slug]/route.ts - the route"] } }), ["src/app/(payload)/cms-api/[...slug]/route.ts"]);
  for (const changedFiles of [["../x"], ["src/$NAME"], ["src/x", { path: "src/x" }], [{ path: "src/x", extra: true }]])
    assert.throws(() => validateDispatchRecord({ ...terminal(), report: { text: "Done.", changedFiles } }));
});
check("durable prose rejects private Unix, Windows and WSL absolute paths", () => {
  for (const text of [
    "read /home/alice/private/report.json", "opened C:\\Users\\Alice\\secret.txt",
    "copied from /mnt/c/Users/Alice/OneDrive/key.pem", "visited \\\\wsl.localhost\\Ubuntu\\home\\alice\\src",
    "ran under /root/private/repo", "macOS cache /private/var/folders/xy/cache",
    "/root", "/private/var",
  ]) {
    assert.throws(() => validateDispatchRecord({ ...terminal(), report: { ...terminal().report, text } }), /private absolute path/u);
    assert.throws(() => validateDispatchRecord({ ...terminal(), log: [{ phase: "x", toolUseCount: 1, note: text }] }), /private absolute path/u);
    assert.throws(() => validateDispatchRecord({ ...terminal(), modelOverride: { model: "x", effort: "high", rationale: text } }), /private absolute path/u);
  }
  assert.doesNotThrow(() => validateDispatchRecord({
    ...terminal(),
    report: { text: "repo-relative neighbors root, rooted, private/var, and private/variant are fine", changedFiles: ["root/private/file.mjs", "rooted/file.mjs", "private/var/cache.txt", "private/variant/cache.txt"] },
  }));
});

check("every persisted string lane rejects Unix, Windows, WSL and UNC private paths", () => {
  const paths = [
    "/home/alice/private/report.json",
    "C:\\Users\\Alice\\secret.txt",
    "/mnt/c/Users/Alice/OneDrive/key.pem",
    "\\\\wsl.localhost\\Ubuntu\\home\\alice\\src",
    "/root/private/repo",
    "/private/var/folders/xy/cache",
    "/root",
    "/private/var",
  ];
  const lanes = [
    ["schema", (value, path) => ({ ...value, schema: path, outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" } })],
    ["taskId", (value, path) => ({ ...value, taskId: path })],
    ["agentType", (value, path) => ({ ...value, agentType: path })],
    ["model", (value, path) => ({ ...value, model: path })],
    ["effort", (value, path) => ({ ...value, effort: path })],
    ["rulesetSha", (value, path) => ({ ...value, rulesetSha: path })],
    ["dispatcher", (value, path) => ({ ...value, dispatcher: path })],
    ["candidateCommit", (value, path) => ({ ...value, candidateCommit: path })],
    ["outcome", (value, path) => ({ ...value, outcome: path })],
    ["commits[]", (value, path) => ({ ...value, commits: [path] })],
    ["log.phase", (value, path) => ({ ...value, log: [{ phase: path, toolUseCount: 1 }] })],
    ["log.note", (value, path) => ({ ...value, log: [{ phase: "done", toolUseCount: 1, note: path }] })],
    ["report.text", (value, path) => ({ ...value, report: { ...value.report, text: path } })],
    ["changedFiles annotation", (value, path) => ({ ...value, report: { ...value.report, changedFiles: [`src/x.mjs - ${path}`] } })],
    ["changedFiles path", (value, path) => ({ ...value, report: { ...value.report, changedFiles: [{ path }] } })],
    ["orchestratorAddedFiles annotation", (value, path) => ({ ...value, report: { ...value.report, orchestratorAddedFiles: [`src/y.mjs - ${path}`] } })],
    ["top-level orchestratorAddedFiles path", (value, path) => ({ ...value, orchestratorAddedFiles: [{ path }] })],
    ["modelOverride.model", (value, path) => ({ ...value, modelOverride: { model: path, effort: "high", rationale: "reviewed" } })],
    ["modelOverride.effort", (value, path) => ({ ...value, modelOverride: { model: "claude-opus-5", effort: path, rationale: "reviewed" } })],
    ["modelOverride.rationale", (value, path) => ({ ...value, modelOverride: { model: "claude-opus-5", effort: "high", rationale: path } })],
    ["criticSkip.schema", (value, path) => ({ ...value, criticSkip: { ...skip(), schema: path } })],
    ["criticSkip.reason", (value, path) => ({ ...value, criticSkip: { ...skip(), reason: path } })],
  ];
  for (const [lane, inject] of lanes) {
    for (const path of paths) {
      assert.throws(
        () => validateDispatchRecord(inject(terminal(), path)),
        (error) => error?.code === "record-private-path",
        `${lane} accepted ${path}`,
      );
    }
  }
});

check("v4 authored reports accept bounded multiline prose while v3 metadata rules stay unchanged", () => {
  const text = `Implemented the admitted change.\n${"Verified exact paths. ".repeat(80)}`;
  const value = { ...terminal(), schema: "pipeline.dispatch-record.v4", runner: "antigravity",
    model: "gemini-observed", outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" },
    resultSha256: reportSha256(text), report: { text, changedFiles: ["src/x.mjs"] } };
  assert.deepEqual(validateDispatchRecord(value), value);
  const previous = { ...value, schema: "pipeline.dispatch-record.v3" };
  delete previous.runner;
  delete previous.outcomeClassification;
  assert.throws(() => validateDispatchRecord(previous),
    (error) => error?.code === "record-field");
  for (const invalid of ["x".repeat(16385), "x\r\ny", "x\0y"]) {
    assert.throws(() => validateDispatchRecord({ ...value, resultSha256: reportSha256(invalid),
      report: { ...value.report, text: invalid } }));
  }
  const atBound = "x".repeat(16384);
  assert.equal(validateDispatchRecord({ ...value, resultSha256: reportSha256(atBound),
    report: { ...value.report, text: atBound } }).report.text.length, 16384);
});

// D56 slice 1: the orchestrator-attested record kind (the orchestrator wrote the commit and says so; weaker than a
// host-observed authored commit). The attestation is a new closed top-level key, never a classification field.
const ATTESTED_KIND = { schema: "pipeline.dispatch-outcome-classification.v1", kind: "orchestrator-attested" };
const ATTESTATION = () => ({ schema: "pipeline.dispatch-orchestrator-attestation.v1", assurance: "orchestrator-attested", briefingSha256: "e".repeat(64), handbackSha256: "f".repeat(64) });
const attested = () => {
  const report = { text: "Orchestrator-committed hand-back.", changedFiles: ["src/x.mjs"] };
  const { criticSkip: _skip, ...rest } = terminal();
  return { ...rest, schema: "pipeline.dispatch-record.v4", outcome: "completed-orchestrator-attested", resultSha256: reportSha256(report.text), report,
    log: [{ phase: "orchestrator-attested", toolUseCount: 0, note: "tool-use count and worker model not observed" }],
    criticRequired: { schema: CRITIC_REQUIRED_SCHEMA, trigger: trigger({ rigorLevel: 2 }), appliedRow: "T3" },
    outcomeClassification: ATTESTED_KIND, attestation: ATTESTATION() };
};
check("DRC-A1 an orchestrator-attested terminal v4 record with the closed attestation validates and round-trips", () => {
  const value = attested();
  assert.deepEqual(validateDispatchRecord(value), value);
});
check("DRC-A2 an attestation on any other kind is refused, and the attested kind without one is refused", () => {
  assert.throws(() => validateDispatchRecord({ ...attested(), outcomeClassification: { ...ATTESTED_KIND, kind: "authored-commit" }, outcome: "completed" }), (error) => error?.code === "record-outcome-classification");
  const { attestation: _drop, ...without } = attested();
  assert.throws(() => validateDispatchRecord(without), (error) => error?.code === "record-outcome-classification");
});
check("DRC-A3 the attestation object is closed and its assurance and digests are checked", () => {
  for (const change of [{ assurance: "host-observed" }, { briefingSha256: "short" }, { handbackSha256: undefined }, { extra: true }]) {
    const value = attested();
    value.attestation = { ...value.attestation, ...change };
    if (change.handbackSha256 === undefined && Object.hasOwn(change, "handbackSha256")) delete value.attestation.handbackSha256;
    assert.throws(() => validateDispatchRecord(value), (error) => ["record-attestation", "record-shape"].includes(error?.code), JSON.stringify(change));
  }
});
check("DRC-A4 the attested kind binds the final commit like an authored commit and carries criticRequired, not criticSkip", () => {
  assert.throws(() => validateDispatchRecord({ ...attested(), commits: [] }), (error) => error?.code === "record-commit-binding");
  const skipped = attested();
  delete skipped.criticRequired;
  skipped.criticSkip = skip();
  assert.throws(() => validateDispatchRecord(skipped), (error) => error?.code === "record-critic-disposition");
});
check("DRC-A5 existing kinds are unchanged: authored-commit v4 without attestation still validates", () => {
  const report = { text: "Done.", changedFiles: ["src/x.mjs"] };
  const value = { ...terminal(), schema: "pipeline.dispatch-record.v4", resultSha256: reportSha256(report.text), report,
    outcomeClassification: { ...ATTESTED_KIND, kind: "authored-commit" } };
  assert.deepEqual(validateDispatchRecord(value), value);
});

// C72 W6-OM (C54; AC-264 closest criterion): a second attestation value, `observed`, for an Antigravity record whose host observed the child's model.
const agyAttested = (attestation) => ({ ...attested(), runner: "antigravity", model: "flash", log: [{ phase: "orchestrator-attested", toolUseCount: 0, note: "tool-use count not observed" }], attestation: { ...ATTESTATION(), ...attestation } });
check("DRC-A6 an Antigravity attestation may say observed and then carries exactly the observed model id; declared-unobserved stays admitted and carries none", () => {
  const observed = agyAttested({ modelAssurance: "observed", observedModel: "gemini-4-neon-tiered-high" });
  assert.deepEqual(validateDispatchRecord(observed), observed);
  const declared = agyAttested({ modelAssurance: "declared-unobserved" });
  assert.deepEqual(validateDispatchRecord(declared), declared);
  const codexDeclared = { ...declared, runner: "codex" };
  assert.deepEqual(validateDispatchRecord(codexDeclared), codexDeclared, "the existing codex label is unchanged");
});
check("DRC-A7 observed is refused without the model id, with a malformed one, for any runner but antigravity, and declared-unobserved refuses a model id", () => {
  const refused = (value, label) => assert.throws(() => validateDispatchRecord(value), (error) => ["record-attestation", "record-shape", "record-private-path"].includes(error?.code), label);
  refused(agyAttested({ modelAssurance: "observed" }), "no id");
  for (const bad of ["", "has space", 7, null, "x".repeat(300), "/home/someone/m"]) refused(agyAttested({ modelAssurance: "observed", observedModel: bad }), JSON.stringify(bad));
  for (const runner of ["claude", "codex"]) refused({ ...agyAttested({ modelAssurance: "observed", observedModel: "gemini-4-neon-high" }), runner }, runner);
  refused(agyAttested({ modelAssurance: "declared-unobserved", observedModel: "gemini-4-neon-high" }), "label says unobserved but names a model");
  refused(agyAttested({ modelAssurance: "host-observed", observedModel: "gemini-4-neon-high" }), "another value");
  refused(agyAttested({ observedModel: "gemini-4-neon-high" }), "a model id with no label");
});

check("C105-S3B tightened UNC regex admits JS regex escape sequences while rejecting real UNC host paths", () => {
  for (const okText of [
    String.raw`Stripped comments with /\\x3c!--[\\s\\S]*?--\\x3e/g.`,
    String.raw`Regex \\x3c!--[\s\S]*?--\\x3e in report prose.`,
  ]) {
    const value = { ...terminal(), report: { ...terminal().report, text: okText } };
    assert.doesNotThrow(() => validateDispatchRecord(value), okText);
  }
  for (const uncPath of [
    String.raw`\\server\share\file`,
    String.raw`\\?\C:\Users\alice\secret.txt`,
    String.raw`\\.\pipe\test`,
    String.raw`\\wsl.localhost\Ubuntu\home\alice\src`,
  ]) {
    assert.throws(
      () => validateDispatchRecord({ ...terminal(), report: { ...terminal().report, text: `read ${uncPath}` } }),
      (error) => error?.code === "record-private-path",
      uncPath,
    );
  }
});

assert.equal(cases.length, 21,"the complete dispatch-record corpus must be registered before execution begins");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({
  cases: cases,
  fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
});
