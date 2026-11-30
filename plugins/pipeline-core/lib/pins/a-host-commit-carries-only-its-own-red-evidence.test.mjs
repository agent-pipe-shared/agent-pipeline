// SPDX-License-Identifier: SUL-1.0
// C72 W3-S2 (intake B1, C27, C34, item 8; AC-264 fresh bounded attempt, Spec and PRD unchanged): ONE shared predicate recognises exactly the literal path
// `evidence/<this dispatch id>-red-evidence.txt`; the observation reader and the authorship reader admit that one file in a host commit and still refuse every
// other unclaimed path, another dispatch's evidence file and a look-alike name; the briefing prints exactly that path.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { canonicalizeJson } from "../governance-event.mjs";
import { reportSha256 } from "../dispatch-record.mjs";
import { NATIVE_GOLDFISH_RETURN_SCHEMA } from "../native-goldfish-host-return.mjs";
import { CRITIC_SKIP_SCHEMA, CRITIC_TRIGGER_INPUT_SCHEMA } from "../critic-skip-decision.mjs";

// Dynamic imports: a missing export is a failed assertion (missing behaviour), never a harness error.
const observation = () => import("../native-goldfish-host-observation.mjs");
const briefing = () => import("../dispatch-briefing-build.mjs");

const ID = "HC-ONE";
const OWN = `evidence/${ID}-red-evidence.txt`;
const SHA = "6".repeat(40);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function fixture({ paths, changedFiles = ["src/native.mjs"], allowedPaths = ["src/native.mjs"] }) {
  const text = "Host-validated native return.";
  const claimed = [...changedFiles].sort();
  const record = {
    schema: "pipeline.dispatch-record.v4", taskId: ID, agentType: "goldfish-implementor", runner: "claude", model: "claude-sonnet-5", effort: "medium",
    rulesetSha: "a".repeat(64), dispatcher: "Elephant", candidateCommit: SHA, resultSha256: reportSha256(text), outcome: "completed",
    outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" }, commits: [SHA],
    log: [{ phase: "verify", toolUseCount: 1 }], report: { text, changedFiles: claimed },
    criticSkip: { schema: CRITIC_SKIP_SCHEMA, trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 0, riskClass: "low", riskFlag: false,
      diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T5" },
  };
  const binding = { dispatchId: ID, candidateCommit: "5".repeat(40), candidateTree: "4".repeat(40), role: "pipeline-core:goldfish-implementor",
    model: "claude-sonnet-5", effort: "medium", rulesetSha: "a".repeat(64), allowedPaths };
  const state = { runner: "claude", sessionId: "session-1", toolUseId: "tool-1", agentId: null, binding };
  const final = { resultSha256: sha256(Buffer.from(canonicalizeJson({ schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: ID,
    candidateCommit: binding.candidateCommit, outcome: "succeeded", report: text, changedPaths: claimed }), "utf8")), reportSha256: reportSha256(text) };
  const input = { state, observation: { ok: true, runner: "claude", code: "NGHR-FINAL-VALIDATED", final },
    commitReadback: { ok: true, code: "NATIVE-HOST-COMMIT-READBACK-VERIFIED", commit: SHA, parent: binding.candidateCommit, tree: "3".repeat(40), paths: paths },
    record: { ...record, candidateCommit: SHA } };
  return { input, record: input.record, binding };
}

test("HC01 one shared predicate recognises exactly the literal own RED evidence path and nothing that merely looks like it", async () => {
  const mod = await observation();
  assert.equal(typeof mod.ownRedEvidencePath, "function", "the observation module exports the path derivation");
  assert.equal(typeof mod.isOwnRedEvidencePath, "function", "the observation module exports the predicate");
  assert.equal(mod.ownRedEvidencePath(ID), OWN);
  assert.equal(mod.isOwnRedEvidencePath(OWN, ID), true);
  for (const path of [`evidence/OTHER-red-evidence.txt`, `${OWN}.bak`, `x/${OWN}`, `./${OWN}`, `specs/f/${OWN}`, OWN.toUpperCase(), `evidence/${ID}2-red-evidence.txt`,
    `evidence/x/${ID}-red-evidence.txt`, `evidence/${ID}-red-evidence.txt/`, "src/native.mjs", "", undefined, null, 5]) {
    assert.equal(mod.isOwnRedEvidencePath(path, ID), false, String(path));
  }
  for (const id of ["../x", "a/b", "", ".", "..", undefined, null, 5]) assert.equal(mod.isOwnRedEvidencePath(`evidence/${id}-red-evidence.txt`, id), false, String(id));
});

test("HC02 a host commit whose only extra path is its own RED evidence file is observed, bound to the record and keeps its allowed paths unwidened", async () => {
  const { draftNativeGoldfishHostObservation, validateNativeGoldfishHostObservation, nativeAuthoredRecordBytes } = await observation();
  const { input, record, binding } = fixture({ paths: ["src/native.mjs", OWN] });
  const drafted = draftNativeGoldfishHostObservation(input);
  assert.equal(drafted.code, "NGHO-DRAFT-READY", JSON.stringify(drafted));
  assert.deepEqual(drafted.receipt.changedPaths, [OWN, "src/native.mjs"].sort());
  assert.deepEqual(drafted.receipt.allowedPaths, binding.allowedPaths, "the receipt never widens the briefed allowed paths");
  assert.equal(validateNativeGoldfishHostObservation(drafted.receipt, { record, recordBytes: nativeAuthoredRecordBytes(record) }), true);
});

test("HC03 every other unclaimed path is still refused: another dispatch's evidence, a look-alike, a foreign source file, evidence alone, an evidence path the record declares", async () => {
  const { draftNativeGoldfishHostObservation } = await observation();
  const refused = (paths, over = {}) => draftNativeGoldfishHostObservation(fixture({ paths, ...over }).input).code;
  assert.equal(refused(["src/native.mjs", "evidence/OTHER-red-evidence.txt"]), "NGHO-DRAFT-BINDING");
  assert.equal(refused(["src/native.mjs", `${OWN}.bak`]), "NGHO-DRAFT-BINDING");
  assert.equal(refused(["src/native.mjs", `specs/f/${OWN}`]), "NGHO-DRAFT-BINDING");
  assert.equal(refused(["src/native.mjs", "src/foreign.mjs"]), "NGHO-DRAFT-BINDING");
  assert.equal(refused([OWN]), "NGHO-DRAFT-BINDING", "the evidence file alone is not a delivery");
  // the record declares the evidence path as a changed file while the write scope does not allow it: the claim and the commit would no longer agree
  assert.equal(refused(["src/native.mjs", OWN], { changedFiles: ["src/native.mjs", OWN] }), "NGHO-DRAFT-BINDING");
  // the briefed scope itself allowing the path keeps the ordinary route: it is then a claimed path, bound like any other
  assert.equal(refused(["src/native.mjs", OWN], { changedFiles: ["src/native.mjs", OWN], allowedPaths: ["src/native.mjs", OWN] }), "NGHO-DRAFT-READY");
});

test("HC04 the authorship reader covers the own RED evidence file of a native host commit, and only that file, and only for the native route", async () => {
  const verifyModule = await import("../../scripts/dispatch-authorship-verify.mjs");
  const { VERDICT, verifyCommit, readRecordFile } = verifyModule;
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "hc-own-red-"));
  try {
    const { record } = fixture({ paths: [] });
    const nativeRecord = { ...record, taskId: ID, candidateCommit: SHA, commits: [SHA] };
    writeFileSync(join(dir, `dispatch-record-${ID}.json`), `${JSON.stringify(nativeRecord, null, 2)}\n`, "utf8");
    const marker = "Native-Host-Observed: v1 (claude)";
    const message = `feat(claude): done\n\nDispatch: ${ID} (goldfish)\n${marker}\nAI-Assisted: true\n`;
    const verify = (paths, over = {}) => verifyCommit(SHA, { readCommitMessage: () => message, readChangedPaths: () => paths, readRecord: (id) => readRecordFile(dir, id),
      verifyNativeHostObservation: () => ({ ok: true, authority: "host-observed-local" }), ...over });
    assert.equal(verify(["src/native.mjs", OWN]).verdict, VERDICT.pass, JSON.stringify(verify(["src/native.mjs", OWN])));
    for (const extra of ["evidence/OTHER-red-evidence.txt", `${OWN}.bak`, `specs/f/${OWN}`, "src/foreign.mjs"]) {
      const verdict = verify(["src/native.mjs", extra]);
      assert.equal(verdict.verdict, VERDICT.fail, extra);
      assert.equal(verdict.classification, "record-paths-do-not-cover", extra);
      assert.deepEqual(verdict.uncovered, [extra]);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("HC06 B4/C25: the Verify report reads the closed writer-output list of the commit hook, so a writer-only stage-0 commit is not reported; the commit check itself is unchanged for every other commit", async () => {
  const { existsSync } = await import("node:fs");
  const checker = new URL("../../../../harness/scripts/check-dispatch-provenance.mjs", import.meta.url);
  if (!existsSync(checker)) return; // a standalone plugin install carries no harness
  const { stage0CapsMet } = await import(checker.href);
  const writer = { path: "project/push-threat-model.md", added: 80, deleted: 0 };
  assert.equal(stage0CapsMet([writer]).withinCaps, true, "the exact writer file of materialize-push-threat-model, over the line cap");
  assert.equal(stage0CapsMet([writer, { path: "docs/a.md", added: 1, deleted: 0 }]).withinCaps, true, "an already-exempt folder beside it adds nothing the hook counts");
  assert.equal(stage0CapsMet([writer, { path: "src/a.mjs", added: 30, deleted: 0 }]).withinCaps, false, "one product path keeps the whole commit bounded, the writer file counted with it");
  assert.equal(stage0CapsMet([{ path: "project/other.md", added: 80, deleted: 0 }]).withinCaps, false, "the closed list, never the folder");
  assert.equal(stage0CapsMet([{ path: "docs/a.md", added: 61, deleted: 0 }]).withinCaps, false, "a docs-only commit keeps the Verify bound it always had");
  assert.equal(stage0CapsMet([]).withinCaps, true, "an empty listing is unchanged");
});

test("HC06b the Verify report through the real checker on a temp git repository: a writer-only stage-0 commit is not reported, writer output beside product code still is, and the own RED evidence file of a native record is covered, every other path is not", async () => {
  const { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const { join, dirname } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const checker = new URL("../../../../harness/scripts/check-dispatch-provenance.mjs", import.meta.url);
  if (!existsSync(checker)) return; // a standalone plugin install carries no harness
  const { checkDispatchProvenance, checkDispatchRecordShape } = await import(checker.href);
  const root = mkdtempSync(join(tmpdir(), "hc-verify-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const put = (rel, content) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), content); };
  const lines = (n, tag) => `${Array.from({ length: n }, (_, i) => `${tag} ${i}`).join("\n")}\n`;
  const commit = (message) => { git("add", "-A"); git("commit", "-q", "-m", message); return git("rev-parse", "HEAD").trim(); };
  try {
    git("init", "-q"); git("config", "user.email", "fixture@example.invalid"); git("config", "user.name", "Fixture");
    put("src/seed.txt", "seed\n");
    const base = commit("base");
    put("project/push-threat-model.md", lines(80, "model"));
    const writerOnly = commit("chore(pipeline): commit the materialize-push-threat-model output\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
    const clean = checkDispatchProvenance({ root, base, candidate: writerOnly, evidenceDir: join(root, "evidence") });
    assert.equal(clean.ok, true, clean.findings.join("\n"));
    assert.equal(clean.coverage.commitsExempt, 1);
    put("project/push-threat-model.md", lines(90, "model-b")); put("src/beta.mjs", lines(26, "beta"));
    const mixed = commit("fix(x): writer output beside product code\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
    const flagged = checkDispatchProvenance({ root, base: writerOnly, candidate: mixed, evidenceDir: join(root, "evidence") });
    assert.equal(flagged.ok, false);
    assert.ok(flagged.findings.some((f) => f.includes("reason=stage0-claim-caps-exceeded")), flagged.findings.join("\n"));
    // the record-shape reader of the same checker
    const { record } = fixture({ paths: [] });
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence", `dispatch-record-${ID}.json`), `${JSON.stringify(record, null, 2)}\n`);
    const shape = (paths, over = {}) => checkDispatchRecordShape("abc1234", ID, paths, { evidenceDir: join(root, "evidence"), ...over });
    assert.deepEqual(shape(["src/native.mjs", OWN]), []);
    for (const extra of ["evidence/OTHER-red-evidence.txt", `${OWN}.bak`, `specs/f/${OWN}`, "src/foreign.mjs"]) {
      const found = shape(["src/native.mjs", extra]);
      assert.equal(found.length, 1, extra);
      assert.ok(found[0].includes(`does not cover 1 changed path(s): ${extra}`), found[0]);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("HC07 B4: materialize-push-threat-model prints the exact commit steps with the agent trailers and the PO variant, and names no hook bypass", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { run } = await import("../../scripts/pipeline-state.mjs");
  const root = mkdtempSync(join(tmpdir(), "hc-materialize-"));
  const out = []; const log = console.log;
  try {
    assert.equal(spawnSync("git", ["init", "-q", "-b", "main", root], { encoding: "utf8" }).status, 0);
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push", "deploy", "publication"] }));
    writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ project: "fixture-project", stakes: "standard", repositoryMode: "remote-tracked" }));
    writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", planApproved: true,
      activeFeature: { id: "sprint-nova-epic", planPath: "specs/sprint-nova-epic/prd.md", phase: "implementation" } }, null, 2));
    console.log = (...args) => { out.push(args.join(" ")); };
    const status = run(["materialize-push-threat-model"], { dir: root, now: () => "2026-08-08T18:40:00.000Z", gitHead: () => ({ ok: true, commit: "a".repeat(40) }), gitCandidate: () => ({ ok: true, commit: "a".repeat(40), tree: "b".repeat(40) }) });
    console.log = log;
    assert.equal(status, 0);
    const text = out.join("\n");
    assert.match(text, /git add -- project\/push-threat-model\.md/u);
    assert.match(text, /"AI-Assisted: true" and "Dispatch: stage-0 \(elephant\)"/u, "the agent trailers are printed");
    assert.match(text, /git commit -F scratch\/commit-msg\/writer-output\.txt -- project\/push-threat-model\.md/u);
    assert.match(text, /PO's own terminal \(no provenance trailers\):\n  git add -- project\/push-threat-model\.md\n  git commit -m "chore\(pipeline\): commit the materialize-push-threat-model output" -- project\/push-threat-model\.md/u);
    assert.equal(/--no-verify/u.test(text), false);
  } finally { console.log = log; rmSync(root, { recursive: true, force: true }); }
});

// C72 W4-S3 (AC-264 fresh bounded attempt, Spec and PRD unchanged): the INCLUSION. Root `evidence/` is git-ignored, so the own RED evidence file is found as an ignored regular file and staged by
// the host commit with `add -f`; the one shared predicate decides which literal that is. Item 7a (the hand-back of a stop that did not commit is kept) and C25 (writer output under the ignored evidence folder).
test("HC08 W4-S3 item 1: the host commit admits and stages exactly the ignored own RED evidence literal (the shared predicate), never another ignored path", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { captureAgyHostCommitBaseline, assessAgyHostCommit } = await import("../agy-host-commit-admission.mjs");
  const { commitAdmittedNativeGoldfishReturn } = await import("../agy-host-commit-execution.mjs");
  const { isOwnRedEvidencePath } = await observation();
  const root = mkdtempSync(join(tmpdir(), "hc-w4s3-"));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  try {
    git("init", "-q"); git("config", "user.name", "F"); git("config", "user.email", "f@example.invalid"); git("config", "commit.gpgsign", "false");
    mkdirSync(join(root, "src")); writeFileSync(join(root, "src", "native.mjs"), "export const a = 1;\n"); git("add", "--", "src/native.mjs"); git("commit", "-qm", "base");
    writeFileSync(join(root, ".git", "info", "exclude"), "/evidence/*\n");
    const base = git("rev-parse", "HEAD");
    const captured = captureAgyHostCommitBaseline({ root, candidateCommit: base, resultPath: "scratch/r.json" });
    assert.equal(captured.ok, true, captured.code);
    writeFileSync(join(root, "src", "native.mjs"), "export const a = 2;\n");
    mkdirSync(join(root, "evidence"));
    for (const name of [`${ID}-red-evidence.txt`, "OTHER-red-evidence.txt", `${ID}-notes.txt`]) writeFileSync(join(root, "evidence", name), `${name}\n`);
    const input = { baseline: captured.baseline, final: { outcome: "succeeded", changedPaths: ["src/native.mjs"] }, allowedPaths: ["src/native.mjs"], evidencePaths: [OWN], taskId: ID };
    const prior = assessAgyHostCommit(input);
    assert.equal(prior.code, "AGY-HOST-COMMIT-ADMITTED", JSON.stringify(prior));
    assert.deepEqual(prior.ignoredPaths, [OWN]);
    assert.ok(prior.ignoredPaths.every((path) => isOwnRedEvidencePath(path, ID)));
    const done = commitAdmittedNativeGoldfishReturn({ runner: "claude", ...input, priorAdmission: prior });
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.deepEqual(git("show", "--name-only", "--format=", "HEAD").split("\n").sort(), [OWN, "src/native.mjs"]);
    assert.equal(git("ls-files", "evidence"), OWN);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("HC09 W4-S3 C25: writer output under the ignored evidence folder has one closed entry, the exact Critic addendum literal, and nothing else", async () => {
  const capability = await import("../writer-commit-capability.mjs");
  assert.equal(typeof capability.isIgnoredWriterOutputPath, "function", "the closed predicate is exported");
  assert.equal(capability.IGNORED_WRITER_OUTPUTS.length, 1, "one writer, one entry");
  assert.equal(capability.isIgnoredWriterOutputPath("evidence/dispatch-critic-addendum-ADD-1.json"), true);
  for (const path of ["evidence/dispatch-critic-addendum-ADD-1.json.bak", "evidence/dispatch-record-ADD-1.json", "evidence/sub/dispatch-critic-addendum-ADD-1.json", "evidence/dispatch-critic-addendum-.json",
    "specs/f/evidence/dispatch-critic-addendum-ADD-1.json", "./evidence/dispatch-critic-addendum-ADD-1.json", "evidence/dispatch-critic-addendum-../x.json", "evidence/*", "", undefined, 5]) {
    assert.equal(capability.isIgnoredWriterOutputPath(path), false, String(path));
  }
});

test("HC10 W4-S3 item 7a: the stop-failure record's hand-back is read by one exported reader of the finalizer", async () => {
  const finalizer = await import("../native-goldfish-host-finalizer.mjs");
  assert.equal(typeof finalizer.readNativeGoldfishStopHandback, "function");
  assert.equal(finalizer.readNativeGoldfishStopHandback({ commonDir: "/nowhere-at-all", dispatchId: ID, after: new Date(0).toISOString() }), null, "no record reads as none, never as an error");
});

test("HC05 item 8: the briefing prints exactly the evidence path the predicate recognises, in the scope, the test-first paragraph and the capture line", async () => {
  const { redEvidencePath, boundedCaptureLine } = await briefing();
  const { ownRedEvidencePath } = await observation();
  const pkg = { id: "ALF-T1", criterion: "AC-1", spec: "specs/feat-x/spec.md", paths: ["plugins/x/y.test.mjs"] };
  assert.equal(typeof ownRedEvidencePath, "function");
  assert.equal(redEvidencePath(pkg), ownRedEvidencePath("ALF-T1"), "one path per dispatch, with or without a spec folder");
  assert.equal(redEvidencePath({ ...pkg, spec: undefined }), ownRedEvidencePath("ALF-T1"));
  assert.ok(boundedCaptureLine(pkg).includes(`--out ${ownRedEvidencePath("ALF-T1")}`), boundedCaptureLine(pkg));
});
