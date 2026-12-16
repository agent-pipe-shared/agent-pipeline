#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * C115 optimization round regression suite (F-01, F-06, F-10a/b/c, F-12a, F-13, F-14).
 * Covers both positive and fail-closed negative behaviors without modifying TP-13-pinned suites.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { itemCheckSnapshot } from "./native-goldfish-host-state-part-2.mjs";
import { nativeGoldfishHookMessage } from "../hooks/native-goldfish-host.mjs";
import { hasFreshGreenBaselineSecurity } from "./finish-feature-verify-reuse.mjs";
import { prepareCriticRound } from "../scripts/critic-round-cli.mjs";
import { prepareCriticDeltaRound } from "../scripts/critic-delta-round.mjs";
import { renderCriticBriefings } from "./critic-briefing-build.mjs";
import { lastJson, stripVerifyProgressRaw } from "../scripts/prepare-dispatch.mjs";
import { CRITIC_BLOB_HASH_SCHEMA, runCriticCorrectionInputBindingsCli } from "../scripts/critic-correction-input-bindings.mjs";
import { selectModelRoleForTask } from "../scripts/model-role-dispatch-select.mjs";
import { evaluateLifecycleReadyGuard } from "../hooks/guard-lifecycle-ready.mjs";
import { evaluateDispatchBudgetGuard } from "../hooks/guard-dispatch-budget.mjs";
import { READY_RECEIPT_KEYS } from "./guard/constants.mjs";
import {
  createFeatureAcceptanceRequest,
  createMergedAcceptanceRequest,
  describeFeatureAcceptanceRequest,
  describeMergedAcceptanceRequest,
} from "./close-acceptance-record.mjs";
import { buildMiniCriticWaiverDisposition } from "./close-critic-disposition.mjs";
import { canonicalJson, describeMiniPlanApprovalRequest, MINI_PLAN_APPROVAL_REQUEST_SCHEMA } from "../scripts/po-human-approval-part-1.mjs";
import { promoteRepositoryMode } from "../scripts/repository-mode-promote.mjs";
import { INPROCESS_PREPARED_SCRIPTS, runPreparedScriptInProcess } from "../scripts/prepare-dispatch-inprocess.mjs";
import { observeBrowserCapability } from "./browser-capability-readback.mjs";
import { browserVerifyGapStop } from "./finish-feature-close-messages.mjs";
import { renderGoldfishBriefing } from "./dispatch-briefing-build.mjs";
import { evaluateDependencyDirectionCycles } from "./architecture-fitness-evaluators.mjs";

const roots = [];
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });

function makeGitRepo(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  const git = (args) => {
    const out = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", shell: false });
    assert.equal(out.status, 0, `git ${args.join(" ")}: ${out.stderr}`);
    return out.stdout.trim();
  };
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.name", "C115 Test"]);
  git(["config", "user.email", "c115@example.invalid"]);
  return { dir, git };
}

test("C115 F-01: itemCheckSnapshot streams a 5 MiB committed bundle (>4 MiB) cleanly and refuses 1-byte working-tree drift", () => {
  const { dir, git } = makeGitRepo("c115-f01-");
  const bundleRel = "dist/bundle.html";
  const testRel = "tests/bundle.test.mjs";
  const specRel = "specs/demo/spec.md";
  mkdirSync(join(dir, "dist"), { recursive: true });
  mkdirSync(join(dir, "tests"), { recursive: true });
  mkdirSync(join(dir, "specs/demo"), { recursive: true });
  const payload = Buffer.alloc(5 * 1024 * 1024 + 123, 0x41);
  const specText = "# Demo Spec\nAC-1 passes.\n";
  writeFileSync(join(dir, bundleRel), payload);
  writeFileSync(join(dir, testRel), 'import test from "node:test"; test("ok", () => {});\n');
  writeFileSync(join(dir, specRel), specText);
  git(["add", "--", bundleRel, testRel, specRel]);
  git(["commit", "-q", "-m", "feat: add 5 MiB generated bundle"]);
  const commit = git(["rev-parse", "HEAD"]);
  const tree = git(["rev-parse", "HEAD^{tree}"]);
  const expectedSha = createHash("sha256").update(payload).digest("hex");
  const specSha = createHash("sha256").update(specText).digest("hex");
  const itemDelivery = {
    schema: "pipeline.item-delivery-briefing.v1",
    sliceId: "SL-1",
    itemId: "ITEM-1",
    criterionLocator: {
      schema: "pipeline.critic-criterion-locator.v1",
      sourcePath: specRel,
      sourceSha256: specSha,
      criterionId: "AC-1",
      startByte: 0,
      endByte: 10,
      excerptSha256: createHash("sha256").update(specText.slice(0, 10)).digest("hex"),
    },
    checks: [{ id: "chk-1", path: testRel, dependencies: [bundleRel] }],
  };

  const snap = itemCheckSnapshot(dir, itemDelivery, { commit, tree });
  const bundleEntry = snap.files.find((f) => f.path === bundleRel);
  assert.ok(bundleEntry, JSON.stringify(snap.files));
  assert.equal(bundleEntry.sha256, expectedSha);
  assert.equal(bundleEntry.size, payload.length);

  // Tamper 1 byte in working tree after commit: must fail closed with blob mismatch and checkPath
  const tampered = Buffer.from(payload);
  tampered[tampered.length - 1] = 0x42;
  writeFileSync(join(dir, bundleRel), tampered);
  assert.throws(
    () => itemCheckSnapshot(dir, itemDelivery, { commit, tree }),
    (err) => err?.reason === "item-check-source-not-candidate" && err?.checkPath === bundleRel,
  );
});

test("C115 F-01: nativeGoldfishHookMessage surfaces refused checkStatus reason/checkPath and failed check details", () => {
  const refusedMsg = nativeGoldfishHookMessage({
    status: "authored-commit-recorded",
    commit: "a".repeat(40),
    record: { target: "evidence/dispatch-record-T-05.json" },
    delivery: { checkStatus: { status: "refused", reason: "item-check-source", checkPath: "dist/huge.html" } },
    integration: { status: "held", code: "item-checks-refused" },
  });
  assert.match(refusedMsg, /item-check-source on dist\/huge\.html/u);

  const failedMsg = nativeGoldfishHookMessage({
    status: "authored-commit-recorded",
    commit: "b".repeat(40),
    record: { target: "evidence/dispatch-record-T-06.json" },
    delivery: { checkStatus: { status: "recorded", verdict: "failed", evidence: { results: [{ id: "check-1", status: 1 }] } } },
    integration: { status: "held", code: "item-checks-failed" },
  });
  assert.match(failedMsg, /check-1 exit 1/u);
});

test("C115 F-06: hasFreshGreenBaselineSecurity returns true only for fresh non-reused green baseline-security matching HEAD/tree", () => {
  const dir = mkdtempSync(join(tmpdir(), "c115-f06-"));
  roots.push(dir);
  const head = "1".repeat(40);
  const tree = "2".repeat(40);
  mkdirSync(join(dir, "evidence"), { recursive: true });
  const writeGreen = () => {
    writeFileSync(join(dir, "evidence/verify-candidate.json"), JSON.stringify({
      schema: "pipeline.verify-evidence.v0",
      exitCode: 0,
      commit: head,
      tree,
      steps: [{ name: "baseline-security", exitCode: 0, reused: false }],
    }));
    writeFileSync(join(dir, "evidence/security-latest.json"), JSON.stringify({ exitCode: 0, candidate: { commit: head, tree } }));
    writeFileSync(join(dir, "evidence/security-latest.v2.json"), JSON.stringify({ ok: true }));
    writeFileSync(join(dir, "evidence/security-latest.v2.verdict.json"), JSON.stringify({ input: { commit: head, tree }, verdict: { blocking: false }, planFault: false }));
    writeFileSync(join(dir, "evidence/security-latest.diagnostics.json"), JSON.stringify({ ok: true }));
  };
  writeGreen();
  assert.equal(hasFreshGreenBaselineSecurity({ root: dir, verifyPath: "evidence/verify-candidate.json", headCommit: head, headTree: tree }), true);
  // Stale commit must return false
  assert.equal(hasFreshGreenBaselineSecurity({ root: dir, verifyPath: "evidence/verify-candidate.json", headCommit: "3".repeat(40), headTree: tree }), false);
  // Warn-mode exitCode 1 must return false so security-scan still runs
  writeFileSync(join(dir, "evidence/security-latest.json"), JSON.stringify({ exitCode: 1, candidate: { commit: head, tree } }));
  assert.equal(hasFreshGreenBaselineSecurity({ root: dir, verifyPath: "evidence/verify-candidate.json", headCommit: head, headTree: tree }), false);
  // Blocking verdict or planFault must return false
  writeGreen();
  writeFileSync(join(dir, "evidence/security-latest.v2.verdict.json"), JSON.stringify({ input: { commit: head, tree }, verdict: { blocking: true }, planFault: false }));
  assert.equal(hasFreshGreenBaselineSecurity({ root: dir, verifyPath: "evidence/verify-candidate.json", headCommit: head, headTree: tree }), false);
  // Reused baseline-security step must return false
  writeGreen();
  writeFileSync(join(dir, "evidence/verify-candidate.json"), JSON.stringify({
    schema: "pipeline.verify-evidence.v0", exitCode: 0, commit: head, tree,
    steps: [{ name: "baseline-security", exitCode: 0, reused: true }],
  }));
  assert.equal(hasFreshGreenBaselineSecurity({ root: dir, verifyPath: "evidence/verify-candidate.json", headCommit: head, headTree: tree }), false);
});

test("C115 F-10a: critic-round prepare --auto filters auto-derived untracked evidence while preserving explicit --evidence", () => {
  const { dir, git } = makeGitRepo("c115-f10a-");
  mkdirSync(join(dir, ".claude"), { recursive: true });
  mkdirSync(join(dir, "specs/demo/evidence"), { recursive: true });
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, ".claude/pipeline-state.json"), JSON.stringify({
    activeFeature: { id: "demo", planPath: "specs/demo/prd.md", phase: "implementation" },
    planSubmission: { specPath: "specs/demo/spec.md", profile: "feature" },
  }));
  writeFileSync(join(dir, "specs/demo/prd.md"), "# PRD\n");
  writeFileSync(join(dir, "specs/demo/spec.md"), "# Spec\n");
  git(["add", "--", ".claude/pipeline-state.json", "specs/demo/prd.md", "specs/demo/spec.md"]);
  git(["commit", "-q", "-m", "docs: init spec"]);
  const base = git(["rev-parse", "HEAD"]);
  writeFileSync(join(dir, "specs/demo/evidence/tracked-check.json"), '{"ok":true}\n');
  git(["add", "--", "specs/demo/evidence/tracked-check.json"]);
  git(["commit", "-q", "-m", "feat: add tracked check"]);
  const head = git(["rev-parse", "HEAD"]);
  // Untracked root verify-latest.json should be auto-filtered out in --auto mode
  writeFileSync(join(dir, "evidence/verify-latest.json"), '{"schema":"pipeline.verify-evidence.v0","exitCode":0}\n');

  let capturedAuto = null;
  let capturedExplicit = null;
  const host = {
    outcome: (v, s, f) => ({ verb: v, status: s, ...f }),
    stopped: (v, s, val) => ({ verb: v, status: "stopped", stop: val }),
    usageRepair: () => "usage",
    prepareCriticDispatch: (opts) => ({ status: "stopped", stop: { code: "CAPTURE", opts } }),
  };
  const autoRes = prepareCriticRound(
    { root: dir, auto: true, base, candidate: head, spec: "specs/demo/spec.md", taskId: "T1", evidence: [] },
    {},
    { ...host, prepareCriticDispatch: (opts) => { capturedAuto = opts; return { status: "stopped", stop: { code: "CAPTURE" } }; } },
  );
  assert.equal(autoRes.status, "stopped");
  assert.ok(!capturedAuto.evidence.includes("evidence/verify-latest.json"), `auto must filter untracked verify-latest.json: ${JSON.stringify(capturedAuto.evidence)}`);

  prepareCriticRound(
    { root: dir, auto: true, base, candidate: head, spec: "specs/demo/spec.md", taskId: "T1", evidence: ["evidence/verify-latest.json"] },
    {},
    { ...host, prepareCriticDispatch: (opts) => { capturedExplicit = opts; return { status: "stopped", stop: { code: "CAPTURE" } }; } },
  );
  assert.ok(capturedExplicit.evidence.includes("evidence/verify-latest.json"), "explicit --evidence must remain intact for fail-closed CBB-EVIDENCE-UNTRACKED");
});

test("C115 F-10b/c: delta-round detached instructions use --force on worktree remove, and mini Critic briefing accepts diagnostic evidence", async () => {
  const deltaOut = await prepareCriticDeltaRound({
    argv: ["--root", "/repo", "--spec", "specs/demo/spec.md", "--log", "specs/demo/evidence/d1.log", "--out", "specs/demo/evidence/d1.json", "--input", "scratch/delta.json", "--", "node", "--test"],
    deps: {
      exists: () => false,
      pickCandidate: () => ({ candidate: "a".repeat(40), base: "b".repeat(40), followers: [{ subject: "feat: follow" }], evidenceOnly: false }),
      run: () => { throw new Error("must stop before diagnostic"); },
    },
  });
  assert.equal(deltaOut.code, "CDR-FOLLOWERS-NOT-EVIDENCE-ONLY", JSON.stringify(deltaOut));
  assert.ok(deltaOut.next.some((line) => line.includes("git worktree remove --force scratch/critic-candidate-")), JSON.stringify(deltaOut.next));

  const dir = mkdtempSync(join(tmpdir(), "c115-f10c-"));
  roots.push(dir);
  mkdirSync(join(dir, "project"), { recursive: true });
  writeFileSync(join(dir, "project/pipeline-state.json"), JSON.stringify({
    activeFeature: { id: "demo", planPath: "specs/demo/prd.md", phase: "implementation" },
    planApproved: true,
    planSubmission: { profile: "mini" },
  }));
  const tpl = readFileSync(fileURLToPath(new URL("../templates/prompts/critic-review.md", import.meta.url)), "utf8");
  const rendered = renderCriticBriefings({
    preflight: { status: "packet-ready", admitRequest: { trigger: "T1" }, dispatch: { reviewerInput: { baseCommit: "a".repeat(40), candidateCommit: "b".repeat(40), rulesetSha: "c".repeat(64), specPath: "specs/demo/spec.md" } } },
    templateText: tpl, commits: ["a".repeat(40), "b".repeat(40)], runner: "codex", root: dir, projectName: "demo",
  }).briefings[0].text;
  assert.match(rendered, /Passing diagnostic test evidence satisfies Round 1 when standalone Verify is deferred to Close/u);
});

test("C115 F-12a: prepare-dispatch lastJson parses pretty-printed multi-line JSON after warning lines", () => {
  const sample = "Warning: transient probe advisory\nAnother notice\n{\n  \"ok\": false,\n  \"findings\": [\n    { \"code\": \"DBG-TEST\" }\n  ]\n}\n";
  assert.deepEqual(lastJson(sample), { ok: false, findings: [{ code: "DBG-TEST" }] });
  assert.deepEqual(lastJson("noise\n{\"ok\":true}\n"), { ok: true });
  assert.equal(lastJson("plain error without json"), null);
});

test("C115 F-13: DE signing cards localize feature-acceptance, merged criticDisposition, and mini-plan requests while keeping EN default", () => {
  const cand = { commit: "a".repeat(40), tree: "b".repeat(40) };
  const waiver = buildMiniCriticWaiverDisposition({ triggers: ["security"], triggeredPaths: ["src/auth.mjs"] });
  const accReq = createFeatureAcceptanceRequest({ featureId: "demo", candidate: cand, criticCourseKey: null, openChecks: ["manual smoke"], startedNote: "ran app", criticDisposition: waiver });
  const enAcc = describeFeatureAcceptanceRequest(accReq, accReq.intentSha256);
  const deAcc = describeFeatureAcceptanceRequest(accReq, accReq.intentSha256, "de");
  assert.match(enAcc.lines[0], /^action: accept this feature package/u);
  assert.match(deAcc.lines[0], /^Aktion: dieses Feature-Paket als Product Owner abnehmen/u);
  assert.ok(deAcc.lines.some((l) => l.includes("DURCH PO VERZICHTET")), JSON.stringify(deAcc.lines));

  const mergedReq = createMergedAcceptanceRequest({
    featureId: "demo", candidate: cand, planSha256: "c".repeat(64), specSha256: "d".repeat(64),
    remote: "origin", destination: "refs/heads/main", threatModel: { path: "project/push-threat-model.md", sha256: "e".repeat(64) },
    expiresAt: "2026-12-17T12:00:00.000Z", language: "de",
    acceptance: { openChecks: ["manuelle Prüfung"], startedNote: "gestartet", verified: "grün", criteria: { specSha256: "d".repeat(64), ids: ["AC-1"], rows: [{ id: "AC-1", text: "ok" }] }, start: { path: "README.md", sha256: "f".repeat(64) }, criticDisposition: waiver },
  });
  const deMerged = describeMergedAcceptanceRequest(mergedReq, mergedReq.intentSha256);
  assert.ok(deMerged.lines.some((l) => l.includes("DURCH PO VERZICHTET")), JSON.stringify(deMerged.lines));
  assert.ok(!deMerged.lines.some((l) => l.includes("WAIVED BY PO")), "DE merged card must not mix EN Critic waiver lines");

  const action = {
    kind: "mini-plan-approval", decision: "approve-mini-plan", root: "/repo", featureId: "demo",
    submissionSha256: "1".repeat(64),
    prd: { path: "specs/demo/prd.md", sha256: "2".repeat(64) },
    spec: { path: "specs/demo/spec.md", sha256: "3".repeat(64) },
  };
  const intentSha256 = createHash("sha256").update(canonicalJson(action), "utf8").digest("hex");
  const miniReq = { schema: MINI_PLAN_APPROVAL_REQUEST_SCHEMA, intentSha256, action };
  assert.match(describeMiniPlanApprovalRequest(miniReq, intentSha256).lines[0], /^action: approve the submitted mini-profile plan/u);
  assert.match(describeMiniPlanApprovalRequest(miniReq, intentSha256, "de").lines[0], /^Aktion: den eingereichten Mini-Profil-Plan/u);
});

test("C115 F-14: repository-mode-promote names materialize-push-threat-model when project/push-threat-model.md is absent and omits it when present", () => {
  const { dir: noTm, git: git1 } = makeGitRepo("c115-f14-notm-");
  git1(["remote", "add", "origin", "https://example.invalid/repo.git"]);
  mkdirSync(join(noTm, "project"), { recursive: true });
  writeFileSync(join(noTm, "project/pipeline.json"), JSON.stringify({ project: "demo", repositoryMode: "local-only", verify: "node --test" }, null, 2) + "\n");
  const r1 = promoteRepositoryMode({ root: noTm, to: "remote-tracked" });
  assert.equal(r1.status, "promoted");
  assert.match(r1.next, /materialize-push-threat-model/u);
  assert.ok(r1.next.indexOf("materialize-push-threat-model") < r1.next.indexOf("security-scan.mjs"));

  const { dir: withTm, git: git2 } = makeGitRepo("c115-f14-withtm-");
  git2(["remote", "add", "origin", "https://example.invalid/repo.git"]);
  mkdirSync(join(withTm, "project"), { recursive: true });
  writeFileSync(join(withTm, "project/pipeline.json"), JSON.stringify({ project: "demo", repositoryMode: "local-only", verify: "node --test" }, null, 2) + "\n");
  writeFileSync(join(withTm, "project/push-threat-model.md"), "# Threat Model\n");
  const r2 = promoteRepositoryMode({ root: withTm, to: "remote-tracked" });
  assert.equal(r2.status, "promoted");
  assert.doesNotMatch(r2.next, /materialize-push-threat-model/u);
});

test("C115 NEW-1 (AGY Win): critic-correction-input-bindings hash-blob computes binary-safe SHA-256 without emitting bytes, refuses non-blobs, and passes ready+critic guards", () => {
  const { dir, git } = makeGitRepo("c115-new1-blob-");
  const payload = Buffer.from("Äöü-LF-only\nline2\n\x00\x01\x02binary", "utf8");
  writeFileSync(join(dir, "sample.bin"), payload);
  git(["add", "sample.bin"]);
  git(["commit", "-q", "-m", "add binary sample"]);
  const blobOid = git(["rev-parse", "HEAD:sample.bin"]);
  const commitOid = git(["rev-parse", "HEAD"]);
  const expectedSha = createHash("sha256").update(payload).digest("hex");

  const hashed = runCriticCorrectionInputBindingsCli(["hash-blob", "--root", dir, "--blob", blobOid]);
  assert.equal(hashed.schema, CRITIC_BLOB_HASH_SCHEMA);
  assert.equal(hashed.blob, blobOid);
  assert.equal(hashed.sha256, expectedSha);
  assert.equal(hashed.bytes, payload.length);
  assert.ok(!JSON.stringify(hashed).includes("Äöü-LF-only"), "hash-blob must never emit excluded blob bytes");

  assert.throws(() => runCriticCorrectionInputBindingsCli(["hash-blob", "--root", dir, "--blob", commitOid]), (err) => err?.code === "CCI-BLOB");
  assert.throws(() => runCriticCorrectionInputBindingsCli(["hash-blob", "--root", dir, "--blob", "HEAD:sample.bin"]), (err) => err?.code === "CCI-BLOB");

  // Verify templates stay in sync and carry the PowerShell 5.1 binary-safe command
  const canonicalTpl = readFileSync(fileURLToPath(new URL("../../../templates/prompts/critic-review.md", import.meta.url)), "utf8");
  const vendoredTpl = readFileSync(fileURLToPath(new URL("../templates/prompts/critic-review.md", import.meta.url)), "utf8");
  assert.equal(canonicalTpl, vendoredTpl, "canonical and vendored critic-review.md must match");
  assert.match(vendoredTpl, /critic-correction-input-bindings\.mjs hash-blob --root <root> --blob <blob-oid>/u);
  assert.match(vendoredTpl, /Windows PowerShell 5\.1/u);

  // Verify the exact Critic command passes BOTH guard-lifecycle-ready (active ready session) and guard-dispatch-budget (Critic role)
  mkdirSync(join(dir, "project"), { recursive: true });
  writeFileSync(join(dir, "project/pipeline.json"), JSON.stringify({ project: "demo", repositoryMode: "local-only", verify: "node --test" }));
  writeFileSync(join(dir, "project/pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v1",
    activeFeature: { id: "demo", planPath: "specs/demo/spec.md", phase: "implementation" },
    planApproved: true,
    planSubmission: { profile: "mini" },
  }));
  const scriptPath = fileURLToPath(new URL("../scripts/critic-correction-input-bindings.mjs", import.meta.url));
  const cmd = `node "${scriptPath}" hash-blob --root "${dir}" --blob ${blobOid}`;
  const budgetVerdict = evaluateDispatchBudgetGuard({ tool_name: "Bash", tool_input: { command: cmd }, agent_id: "critic-1", agent_type: "pipeline-core:critic" }, { rootDir: dir });
  assert.equal(budgetVerdict.exitCode, 0, `guard-dispatch-budget must admit hash-blob: ${budgetVerdict.stderr ?? ""}`);
  const readyReceipt = Object.fromEntries(READY_RECEIPT_KEYS.map((k) => [k, k === "schema" ? "pipeline.project-onboarding-ready-gate.v1" : k === "status" ? "ready" : k === "intent" ? "session" : "ok"]));
  for (const toolName of ["Bash", "PowerShell"]) {
    const readyVerdict = evaluateLifecycleReadyGuard(
      { tool_name: toolName, tool_input: { command: cmd } },
      { projectDir: dir, requireProjectOnboardingReadyFn: () => readyReceipt },
    );
    assert.equal(readyVerdict.exitCode, 0, `guard-lifecycle-ready (${toolName}) must admit hash-blob in ready repo: ${readyVerdict.stderr ?? ""}`);
  }
});

test("C115 NEW-2 (AGY/All): lastJson skips pipeline.verify-progress.v1 and stripVerifyProgressRaw surfaces failing suite instead of noisy started lines", () => {
  const progressNoise = Array.from({ length: 8 }, (_, i) => JSON.stringify({
    schema: "pipeline.verify-progress.v1", runId: "verify-1", suite: `suite-${i + 1}`, index: i + 1, total: 8, state: i === 6 ? "failed" : "started",
  })).join("\n");
  const withFinalJson = `${progressNoise}\n${JSON.stringify({ status: "failed", code: "VERIFY-SECURITY-FAIL", reason: "gitleaks hit in src/a.js" })}\n`;
  assert.deepEqual(lastJson(withFinalJson), { status: "failed", code: "VERIFY-SECURITY-FAIL", reason: "gitleaks hit in src/a.js" });
  assert.equal(lastJson(progressNoise), null, "progress-only stream must not mask as final JSON");

  const withStderr = `${progressNoise}\nError: security-scan blocked on generic-api-key in src/app.js:42\n`;
  const cleaned = stripVerifyProgressRaw(withStderr);
  assert.match(cleaned, /^Failed verify suite\(s\): suite-7 \(failed\)\./u);
  assert.match(cleaned, /security-scan blocked on generic-api-key/u);
  assert.doesNotMatch(cleaned, /"pipeline\.verify-progress\.v1"/u);
  assert.equal(cleaned.length < 300, true, "cleaned verify failure fits easily inside 1500-char stop.reason cap");
});

test("C115 NEW-3/4/5 (AGY+Claude UX): delta-commit repair never chains with ';', Antigravity model-id/route refusals give concrete session-model guidance, and approve-plan documents enter-implementation flags", () => {
  // NEW-3: delta-round repair must never chain commands with `; `
  const host = {
    SELF: "prepare-dispatch.mjs",
    usageRepair: () => "usage",
    criticArgv: () => ["critic"],
    lastJson,
    stopped: (verb, step, value, fallback, extra = {}) => ({ status: "stopped", verb, stop: { step, code: value?.code ?? fallback, reason: value?.reason, repair: value?.repair }, ...extra }),
    outcome: (verb, status, value) => ({ status, verb, ...value }),
    prepareCriticDispatch: () => { throw new Error("not reached"); },
    prepareCriticFill: () => { throw new Error("not reached"); },
  };
  const stoppedDelta = prepareCriticRound(
    { root: "/repo", spec: "specs/f/spec.md", base: "a".repeat(40), candidate: "b".repeat(40), modelId: "gemini-4-neon-medium", effort: "high", routeId: "session-critic", adapter: "session-functional-equivalent", provider: "google", delta: true, deltaInput: "scratch/d.json", label: "r2", command: ["node", "--test"] },
    { env: { ANTIGRAVITY_AGENT: "1" }, mkdir: () => {}, writeFile: () => {}, runCommand: () => ({ status: 3, stdout: JSON.stringify({ status: "stopped", step: "commit-diagnostic", next: ["git add -f -- specs/f/lifecycle.json", "git commit -F scratch/msg.txt -- specs/f/lifecycle.json"] }), stderr: "" }) },
    host,
  );
  assert.equal(stoppedDelta.stop.code, "PREP-DELTA-COMMIT-DIAGNOSTIC");
  assert.ok(!stoppedDelta.stop.repair.includes("; git "), `repair must not chain with ';': ${stoppedDelta.stop.repair}`);
  assert.match(stoppedDelta.stop.repair, /never chain with ';'/u);
  assert.match(stoppedDelta.stop.repair, /git commit -F scratch\/msg\.txt/u);

  // NEW-4a: `--model-id inherit` refusal explains Antigravity concrete session model id
  const inheritRefusal = prepareCriticRound(
    { root: "/repo", spec: "specs/f/spec.md", base: "a".repeat(40), candidate: "b".repeat(40), modelId: "inherit", effort: "high", routeId: "session-critic", adapter: "session-functional-equivalent", provider: "google" },
    { env: { ANTIGRAVITY_AGENT: "1" }, mkdir: () => {}, writeFile: () => {} },
    host,
  );
  assert.equal(inheritRefusal.stop.code, "PREP-ARGUMENT");
  assert.match(inheritRefusal.stop.reason, /on Antigravity, pass your own concrete session model id/u);

  // NEW-4b: `model-role-dispatch-select` on Antigravity `duty.critic_normal` explains session-model inheritance
  const { dir: selDir } = makeGitRepo("c115-new4b-");
  const agyRoute = selectModelRoleForTask({ rootDir: selDir, runner: "antigravity", taskRoute: "duty.critic_normal" });
  assert.equal(agyRoute.code, "MODEL-ROLE-SELECT-ROUTE-UNAVAILABLE");
  assert.match(agyRoute.nextAction, /Antigravity Critics inherit the session model/u);

  // NEW-5: approve-plan Next line documents enter-implementation [--verify-command] and "takes no --by flag"
  const c34_14 = readFileSync(fileURLToPath(new URL("../scripts/pipeline-state-c34-14.mjs", import.meta.url)), "utf8");
  assert.match(c34_14, /enter-implementation \[--verify-command "<cmd>"\]` — takes no `--by` flag/u);

  // NEW-6 (Codex+AGY MSP-USAGE): every module-slice-proposal.mjs hint includes required --prd flag (never bare --root)
  for (const rel of [
    "../scripts/pipeline-state-c34-13.mjs",
    "../scripts/prepare-dispatch.mjs",
    "../scripts/dispatch-briefing.mjs",
    "../skills/pipeline-start/references/implementation-continuation.md",
  ]) {
    const body = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
    assert.doesNotMatch(body, /module-slice-proposal\.mjs --root/u, `${rel} must not emit bare --root without --prd`);
    assert.match(body, /module-slice-proposal\.mjs --prd /u, `${rel} must include --prd`);
  }
});

test("C115 Driver 1 (Big-Driver Speedup): prepare-dispatch-inprocess matches CLI subprocess parity, isolates CLAUDE_PROJECT_DIR, and falls back safely", () => {
  const { dir } = makeGitRepo("c115-driver1-inproc-");
  const scriptsDir = fileURLToPath(new URL("../scripts", import.meta.url));
  const cases = [
    ["commit-pipeline-owned.mjs", ["--root", dir, "--agent", "--dry-run"]],
    ["register-feature-package.mjs", ["--root", dir, "--add-diagnostic-evidence", "specs/demo/evidence/r1.json"]],
    ["dispatch-briefing.mjs", ["probe", "--package", "scratch/missing.package.json", "--root", dir]],
    ["critic-dispatch-preflight.mjs", ["--root", dir, "--bogus-flag"]],
    ["critic-correction-input-bindings.mjs", ["derive", "--root", dir]],
    ["codex-native-dispatch-prepare.mjs", ["prepare", "--root", dir]],
  ];

  // Fallback boundaries
  assert.equal(INPROCESS_PREPARED_SCRIPTS.size, 7);
  assert.equal(runPreparedScriptInProcess("unknown-script.mjs", ["--root", dir], dir), null);
  assert.equal(runPreparedScriptInProcess("dispatch-briefing.mjs", ["--help"], dir), null);
  assert.equal(runPreparedScriptInProcess("commit-pipeline-owned.mjs", ["--agent", "--dry-run"], dir), null, "missing --root falls back to subprocess");
  assert.equal(runPreparedScriptInProcess("register-feature-package.mjs", ["--root", dir, "--commit"], dir), null, "--commit falls back to subprocess");

  // Opt-out env flag forces fallback
  const prevOptOut = process.env.PIPELINE_PREPARE_DISPATCH_SUBPROCESS;
  process.env.PIPELINE_PREPARE_DISPATCH_SUBPROCESS = "1";
  try {
    assert.equal(runPreparedScriptInProcess("commit-pipeline-owned.mjs", ["--root", dir, "--agent", "--dry-run"], dir), null);
  } finally {
    if (prevOptOut === undefined) delete process.env.PIPELINE_PREPARE_DISPATCH_SUBPROCESS;
    else process.env.PIPELINE_PREPARE_DISPATCH_SUBPROCESS = prevOptOut;
  }

  // Env isolation + byte/schema parity with real subprocess execution
  const prevProjectDir = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = "/sentinel-before";
  try {
    const tIn0 = performance.now();
    const inResults = cases.map(([name, argv]) => runPreparedScriptInProcess(name, argv, dir));
    const tInMs = performance.now() - tIn0;
    assert.equal(process.env.CLAUDE_PROJECT_DIR, "/sentinel-before", "CLAUDE_PROJECT_DIR must be restored after in-process calls");

    const tSub0 = performance.now();
    const subResults = cases.map(([name, argv]) => {
      const r = spawnSync(process.execPath, [join(scriptsDir, name), ...argv], {
        cwd: dir, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      });
      return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    });
    const tSubMs = performance.now() - tSub0;

    for (let i = 0; i < cases.length; i += 1) {
      const [name] = cases[i];
      const a = inResults[i];
      const b = subResults[i];
      assert.ok(a !== null, `${name} should run in-process`);
      assert.equal(a.status, b.status, `${name} exit code parity`);
      assert.equal(a.stdout, b.stdout, `${name} stdout parity`);
      assert.equal(a.stderr, b.stderr, `${name} stderr parity`);
    }
    assert.ok(tInMs < tSubMs, `in-process (${tInMs.toFixed(1)}ms) must be faster than subprocess (${tSubMs.toFixed(1)}ms)`);
  } finally {
    if (prevProjectDir === undefined) delete process.env.CLAUDE_PROJECT_DIR;
    else process.env.CLAUDE_PROJECT_DIR = prevProjectDir;
  }
});

test("C115 Driver 2 (Browser Verifier UX): noticeFor distinguishes system browser fallback from No browser and ONESHOT-BROWSER-VERIFY-UNACCOUNTED names --system-browser-smoke", () => {
  const { dir } = makeGitRepo("c115-driver2-browser-");
  const common = join(dir, ".git");
  const withSys = observeBrowserCapability({
    rootDir: dir, runner: "antigravity", platform: "win32", release: "10.0.22631", nodeVersion: "v22.1.0",
    probe: () => ({ status: "unavailable", code: "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE" }),
    now: () => "2026-12-16T20:00:00.000Z",
    dependencies: { gitCommonDirFn: () => common, findSystemBrowserFn: () => ({ kind: "chrome", executable: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" }) },
  });
  assert.match(withSys.notice, /^No Playwright \(/u);
  assert.match(withSys.notice, /chrome --system-browser-smoke/u);
  assert.doesNotMatch(withSys.notice, /^No browser \(/u);

  const withoutSys = observeBrowserCapability({
    rootDir: dir, runner: "antigravity", platform: "win32", release: "10.0.22631", nodeVersion: "v22.1.0",
    probe: () => ({ status: "unavailable", code: "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE" }),
    now: () => "2026-12-16T20:00:00.000Z",
    dependencies: { gitCommonDirFn: () => common, probeSystemBrowser: false },
  });
  assert.match(withoutSys.notice, /^No browser \(/u);

  // Verify ONESHOT-BROWSER-VERIFY-UNACCOUNTED repair mentions --system-browser-smoke
  mkdirSync(join(dir, "specs", "ui-demo"), { recursive: true });
  writeFileSync(join(dir, "specs", "ui-demo", "lifecycle.json"), JSON.stringify({ featureId: "ui-demo", state: "implementing" }));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>Demo</title>\n");
  spawnSync("git", ["-C", dir, "add", "specs/ui-demo/lifecycle.json", "index.html"], { encoding: "utf8" });
  spawnSync("git", ["-C", dir, "commit", "-q", "-m", "add ui"], { encoding: "utf8" });
  const stop = browserVerifyGapStop({
    root: dir, featureId: "ui-demo", openChecks: [], browserOpen: { browserProduct: true, browserCapabilityState: "ready" },
    rerunCommand: "node finish-feature.mjs --one-shot",
    runner: (exe, args) => spawnSync(exe, ["-C", dir, ...args], { encoding: "utf8" }),
  });
  assert.equal(stop?.code, "ONESHOT-BROWSER-VERIFY-UNACCOUNTED");
  assert.match(stop.repair, /--system-browser-smoke specs\/ui-demo\/evidence\/browser-smoke-report\.md/u);
});

test("C115 Driver 3 (Template Bloat): renderGoldfishBriefing inlines concise report sections so Goldfish need not read 68 KB goldfish-task.md", () => {
  const pkg = {
    id: "feat-1", item: "feat.1", agentType: "goldfish-implementor", modelId: "claude-sonnet-4-6",
    check: "tests/a.test.mjs", title: "Demo slice", ac: "AC-1", goal: "Implement A",
    paths: ["src/a.mjs", "tests/a.test.mjs"], context: ["specs/feat/spec.md"], targeted: ["node --test tests/a.test.mjs"],
    runner: "claude",
  };
  const generated = {
    block: "<!-- binding -->",
    binding: { dispatchId: "feat-1", candidateCommit: "a".repeat(40), allowedPaths: ["src/a.mjs", "tests/a.test.mjs"], agentType: "goldfish-implementor", effort: "medium" },
    skeleton: "### 6. Dispatch metadata\n\n- Worktree: {{WORKTREE}}.\n- Tool budget: 80.\n",
  };
  const rendered = renderGoldfishBriefing(pkg, generated, { path: "project/pipeline.json", project: "demo", handover: "docs/state.md", verify: "node --test" });
  assert.match(rendered.text, /<= 40 lines with `Summary`, `Files changed`, `Checks \(RED->GREEN\)`, `Open risks` \(no need to read `goldfish-task\.md`/u);
});

test("C115 Driver 4 (Claude L2 Class-3 Classic-Script Bundler): evaluateDependencyDirectionCycles discovers unowned tools/build.mjs referencing classic-script modules while staying fail-closed", () => {
  const { dir } = makeGitRepo("c115-driver4-class3-");
  mkdirSync(join(dir, "src/core"), { recursive: true });
  mkdirSync(join(dir, "src/storage"), { recursive: true });
  mkdirSync(join(dir, "src/app"), { recursive: true });
  mkdirSync(join(dir, "spiel/web"), { recursive: true });
  mkdirSync(join(dir, "tools"), { recursive: true });
  // Classic-script browser files (global CM.* namespace, zero ES import statements)
  writeFileSync(join(dir, "src/core/core.js"), "window.CM = window.CM || {}; CM.core = { tick() {} };\n");
  writeFileSync(join(dir, "src/storage/storage.js"), "CM.storage = { save() {} };\n");
  writeFileSync(join(dir, "src/app/app.js"), "CM.app = { start() { CM.core.tick(); CM.storage.save(); } };\n");
  writeFileSync(join(dir, "spiel/web/index.html"), "<!doctype html><html><body><script>/* inlined */</script></body></html>\n");
  const inventory = [
    { id: "core", ownedPaths: ["src/core/**"], allowedDependencies: [] },
    { id: "storage", ownedPaths: ["src/storage/**"], allowedDependencies: ["core"] },
    { id: "app", ownedPaths: ["src/app/**", "spiel/**"], allowedDependencies: ["core", "storage"] },
  ];
  const candidatePaths = ["src/core/core.js", "src/storage/storage.js", "src/app/app.js", "spiel/web/index.html"];

  // Without tools/build.mjs: MUST stay fail-closed `unavailable`
  const withoutBundler = evaluateDependencyDirectionCycles({ rootDir: dir, inventory, candidatePaths });
  assert.equal(withoutBundler.outcome, "unavailable");

  // With unowned tools/build.mjs referencing classic-script modules (including suffix paths like "core/core.js"): MUST pass
  writeFileSync(join(dir, "tools/build.mjs"), `
    import path from "node:path";
    const FILES = ["core/core.js", "storage/storage.js", "app/app.js"];
    export const full = FILES.map((f) => path.join("src", f));
  `);
  const withBundler = evaluateDependencyDirectionCycles({ rootDir: dir, inventory, candidatePaths });
  assert.equal(withBundler.outcome, "pass");

  // Cycle detection MUST still catch allowedDependencies cycles even when tools/build.mjs exists
  const cyclicInventory = [
    { id: "core", ownedPaths: ["src/core/**"], allowedDependencies: ["app"] },
    { id: "storage", ownedPaths: ["src/storage/**"], allowedDependencies: ["core"] },
    { id: "app", ownedPaths: ["src/app/**", "spiel/**"], allowedDependencies: ["core", "storage"] },
  ];
  const cyclic = evaluateDependencyDirectionCycles({ rootDir: dir, inventory: cyclicInventory, candidatePaths });
  assert.equal(cyclic.outcome, "finding");
  assert.ok(cyclic.violations.some((v) => v.ruleId === "dependency-cycle"));
});
