#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * G20-35 (candidate 20): the path from a finished implementation to the release preflight is walked end to end, once per runner identity
 * (claude, codex, antigravity), through the real sanctioned commands of a consumer project fixture. No network, no real key: the scanner
 * observation is injected the way the security pins do it, approvals use the existing test signing fixtures.
 *
 * Source finding (Codex greenfield report): "a real end-to-end test must enable start -> independent return evidence -> consume ->
 * identical readback -> release". No greenfield run reached that part, so it was unproven on every runner.
 *
 * Walk (each step asserts exit code and the typed output the next step consumes):
 *   1 fixture consumer project + implementation commit
 *   2 work Verify (verify-evidence-producer.mjs, baseline-security included)
 *   3 Critic: register-batch, admit, finalize (consume + identical readback), export
 *   4 close: close-coordinator chain to final-verify-green, then the State writer's close-feature
 *   5 push gate decision for the candidate commit (guard-push), then release-preflight (createReleasePreflight over the facts of the walk)
 *
 * STATUS (w266): the whole walk is GREEN on all three runner identities. The course is the sanctioned feature course (rigor >= 1): Critic on the
 * feature course, the audit route (Verify evidence registered under specs/<feature>/evidence/, package to verifying and completed, audit request,
 * feature-close-prepared with --audit-request and --critic-verify-lifecycle), the close to closed-local, the Critic-bound push Verify, push-prepare
 * `ready`, the push guard (blocked before approve-push, admitted after, bound to its destination), and the release preflight, which is the
 * Pipeline's own publication gate and refuses a consumer fixture precisely (RPC-INPUT, no record written). No stand-in remains at the finalize
 * call: the Critic Source return record is issued by the runner's own hook on every identity (G20-39 stop hook for Claude and Codex, G20-41
 * PreToolUse hook on the Critic child's send_message for Antigravity); a fourth, shorter walk keeps the PO acknowledgement bridge for a stop that issued nothing.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import { applyInstall } from "./pre-push-hook-install.mjs";
import { runSecurityScan } from "./security-scan.mjs";
import { runSessionCriticFinalizerCli } from "./session-critic-finalizer.mjs";
import { writePrivateJsonAtomic } from "../lib/private-boundary.mjs";

import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { dirname, resolve } from "node:path";
import { createCriticalActionApprovalRequest } from "../lib/critical-action-approval-request.mjs";
import { prepareConsumerVerify } from "../lib/consumer-verify.mjs";
import { buildRootProjectCalibrationIdentity } from "../lib/project-calibration-identity.mjs";
import { readState, run } from "./pipeline-state.mjs";
import { initialGreenfieldAgentEntryTarget, initialGreenfieldMapTargets } from "../lib/architecture-map-scaffold.mjs";
import { createDesignReviewReceipt } from "../lib/design-review-receipt.mjs";
import { readAcceptanceRecord } from "../lib/close-acceptance-record.mjs";
import { validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import { NEUTRAL_MANIFEST } from "../lib/project-authority.mjs";
import * as po from "../lib/po-gate-authority.mjs";
import { nativeContractFixtureParent } from "../lib/test-item-approved-course-fixture.mjs";
import { closedFeatureArtifactDenial, evaluateStagedDevPlanPaths } from "../lib/guard-devplan-policy.mjs";
import { inspectSignedDescriptorCustodyRepository } from "../lib/worktree-lifecycle.mjs";
import { createSessionAuthorityParticipantPorts } from "../lib/session-authority-observers.mjs";
import { initializeSessionAuthorityRegistry } from "../lib/session-authority-registry.mjs";
import { sanctionedModelRoleBootstrapArgs } from "../lib/guard/command-catalogue-core.mjs";
import { evaluateLifecycleReadyGuard } from "../lib/guard/evaluate.mjs";
import { sanctionedPipelineStateArgs } from "../lib/guard/sanctioned-args-scripts.mjs";
import { ProjectOnboardingReadyError } from "../lib/project-onboarding-ready-gate.mjs";
import { consumeRuntimeReadback, issueLaunchTicket, readRestartBarrier } from "../lib/codex-onboarding-runtime.mjs";

const SCRIPTS = fileURLToPath(new URL(".", import.meta.url));
const script = (name) => join(SCRIPTS, name);

export const RUNNER_IDENTITIES = Object.freeze([
  Object.freeze({ runner: "claude", provider: "anthropic", adapter: "session-functional-equivalent" }),
  Object.freeze({ runner: "codex", provider: "openai", adapter: "session-functional-equivalent" }),
  Object.freeze({ runner: "antigravity", provider: "google", adapter: "session-functional-equivalent" }),
]);

const FEATURE_ID = "e2e";
const GUARD_PUSH = fileURLToPath(new URL("../hooks/guard-push.mjs", import.meta.url));
const RUNNER_MARKERS = Object.freeze({
  claude: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "11111111-aaaa-bbbb-cccc-222222222222" },
  codex: { CODEX_THREAD_ID: "33333333-aaaa-bbbb-cccc-444444444444" },
  antigravity: { ANTIGRAVITY_AGENT: "1" },
});
/** The ambient environment of one runner: its own markers only, never another runner's, and the project dir the State writer reads. */
function runnerEnv(runner, root) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  for (const key of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_SESSION_ID", "CODEX_THREAD_ID", "ANTIGRAVITY_AGENT", "AI_AGENT", "NODE_TEST_CONTEXT"]) delete env[key];
  return { ...env, ...RUNNER_MARKERS[runner] };
}
let walkEnv = process.env;

/** Run one real command and keep its transcript so a failing step reports the exact command, code and output. */
function step(log, label, executable, args, { cwd, env = walkEnv, expectedStatus = 0 } = {}) {
  const result = spawnSync(executable, args, { cwd, env, encoding: "utf8", shell: false, windowsHide: true, maxBuffer: 1 << 26 });
  log.push({ label, command: [basename(executable), ...args.map((a) => String(a).replaceAll(tmpdir(), "<tmp>"))].join(" "), status: result.status });
  assert.equal(result.status, expectedStatus, `${label}: exit ${result.status} (expected ${expectedStatus})\n${result.stdout}\n${result.stderr}`);
  return result;
}
const json = (result) => {
  try { return JSON.parse(result.stdout); } catch { return JSON.parse(result.stdout.trim().split("\n").filter(Boolean).at(-1)); }
};
const git = (log, root, args) => step(log, `git ${args[0]}`, "git", ["-C", root, ...args]).stdout.trim();
function commit(log, root, message) {
  git(log, root, ["add", "."]);
  git(log, root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]);
  return git(log, root, ["rev-parse", "HEAD"]);
}
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

const AT = "2026-10-10T10:00:00.000Z";
const PLAN = `specs/${FEATURE_ID}/prd_${FEATURE_ID}.md`;
const SPEC = `specs/${FEATURE_ID}/spec.md`;
const MANIFEST = `specs/${FEATURE_ID}/lifecycle.json`;
const RECEIPT = `specs/${FEATURE_ID}/review/design-review-receipt-1.json`;
const REPORT = `specs/${FEATURE_ID}/review/design-review-1.md`;
const COMPANIONS = [`specs/${FEATURE_ID}/design.md`, `specs/${FEATURE_ID}/traceability.md`];
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ARCHITECTURE = { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield", disposition: { decision: "approved-scoped", scope: ["specs/", "architecture/", "src/", "tests/"], rationale: "Synthetic scoped method fixture; no new material decision" }, modules: [{ id: "unit", responsibility: "Own synthetic unit", nonResponsibilities: ["No external authority"], ownedPaths: ["src/**", "tests/**"], publicContracts: ["src/index.mjs"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/unit.test.mjs"], adrReferences: [] }], implementationSurface: ["src/index.mjs"], fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "synthetic-unit", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { decision: "bounded" } } };

/**
 * A consumer project whose plan was approved through the SANCTIONED course (set-feature, continuity-init, submit-plan --profile feature,
 * present-plan --review-receipt, approve-plan --design-approval-request, materialize-architecture, set-phase implementation; approval mode chat),
 * then registered with register-feature-package.mjs. A trimmed port of lib/pins/consumer-approved-plan-reaches-the-first-item-host-commit.test.mjs
 * `buildConsumer`. The plan-submission rigor row is therefore recorded the way a real course records it (the start state of the first
 * version of this walk was built with library transitions and had none: w265 finding 1). The State-writing verbs of the course run in-process
 * (the same `run` the CLI wraps), under the test process's own markers; everything from the registration on runs as child processes.
 */
function consumerFixture(log, identity) {
  const parent = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), `g2035-${identity.runner}-`)));
  const root = join(parent, "repo");
  mkdirSync(root);
  process.env.GIT_CEILING_DIRECTORIES = parent;
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: parent };
  const gitOk = (...args) => { const out = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 60000, env }); assert.equal(out.status, 0, `SETUP git ${args[0]}: ${out.stderr}`); return out.stdout.trim(); };
  const write = (path, bytes) => { const target = join(root, path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, bytes); };
  const read = (path) => readFileSync(join(root, path));
  const lifecycle = (argv) => {
    const logs = [];
    const old = { log: console.log, error: console.error, warn: console.warn };
    for (const name of Object.keys(old)) console[name] = (...args) => { logs.push(args.map(String).join(" ")); };
    let status;
    try { status = run(argv, { dir: root, now: () => AT }); } finally { Object.assign(console, old); }
    assert.equal(status, 0, `SETUP ${argv[0]}: ${logs.join("\n")}`);
    return logs;
  };
  gitOk("init", "-q", "-b", "main");
  gitOk("config", "user.email", "goldfish@example.invalid");
  gitOk("config", "user.name", "Goldfish");
  gitOk("config", "core.autocrlf", "false");
  assert.equal(realpathSync(root), root);
  write("README.md", "# Consumer fixture\n");
  write(".gitignore", "scratch/\n/evidence/\nproject/pipeline-state.json\n.claude/pipeline-state.json\n");
  // G20-42: onboarding creates the tracked VERSION file (0.1.0) in its sanctioned commit route; the fixture stands in for that route.
  write("VERSION", "0.1.0\n");
  const calibration = buildRootProjectCalibrationIdentity({ rootDir: root });
  const baseline = { schema: "pipeline.project.v1", project: basename(root), verify: 'node -e "process.exit(0)"', autonomy: "gated", handover: "docs/state.md",
    projectIdentity: { schema: calibration.schema, kind: calibration.kind, rootSha256: calibration.rootSha256 } };
  for (const twin of ["project/pipeline.json", ".claude/pipeline.json"]) write(twin, `${JSON.stringify(baseline, null, 2)}\n`);
  prepareConsumerVerify({ rootDir: root });
  gitOk("add", ".");
  gitOk("commit", "-q", "-m", "seed baseline verification");
  const governance = createGovernanceScopeController({ hostStateRoot: join(parent, "host-state") });
  const enrollment = governance.planDecision({ rootDir: root, decision: "enroll", by: "g2035-fixture" });
  assert.equal(governance.applyDecision(enrollment, { activate: true, planSha256: enrollment.planSha256 }).state, "active", "SETUP real governance decision");
  write("pipeline.user.yaml", "schema: pipeline.user.v1\nlanguage:\n  human_facing: en\n  agent_facing: en\ngates:\n  human_approval: chat\n");
  gitOk("add", "--", "pipeline.user.yaml");
  gitOk("commit", "-q", "-m", "selected approval mode");
  // The push gate is configured from the start (the PO-gate profile receipt below binds these exact bytes): blocking, human, approval required.
  write(".claude/pipeline.yaml", "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n");
  write(NEUTRAL_MANIFEST, read(".claude/pipeline.yaml"));
  for (const target of initialGreenfieldMapTargets("fresh")) write(target.path, target.bytes);
  const pointer = initialGreenfieldAgentEntryTarget("fresh");
  write(pointer.path, pointer.bytes);
  write("docs/adr/.gitkeep", "");
  // The control catalog the v2 security envelope sources its capability plan from (seeded the way the security integration suite seeds it).
  write("governance/security-controls/catalog.json", readFileSync(new URL("../../../governance/security-controls/catalog.json", import.meta.url)));
  write(SPEC, "# Synthetic Test Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | The package must receive a PASS verdict from an independent Critic before acceptance. | Synthetic candidate-bound review |\n");
  write(PLAN, `${po.PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${po.PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${sha256(read(SPEC))} -->\n# Synthetic Test PRD\nImplementation surface: \`src/index.mjs\`.\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(ARCHITECTURE)}\n\`\`\`\n`);
  write(COMPANIONS[0], "# Synthetic Design\n");
  write(COMPANIONS[1], "| ID | Evidence |\n| --- | --- |\n");
  write(REPORT, "# Synthetic method review\nVerdict: pass.\n");
  const common = join(root, ".git");
  const profile = po.createPoGateProfileReceipt({ repositoryFingerprint: po.derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: root }), primaryRoot: root, sourceBytes: read("pipeline.user.yaml"), runtimeBytes: read(".claude/pipeline.yaml"), updatedAt: AT });
  const profilePath = resolve(po.poGateProfileReceiptPath(common));
  mkdirSync(dirname(profilePath), { recursive: true, mode: 0o700 });
  writeFileSync(profilePath, po.serializePoGateProfileReceipt(profile), { mode: 0o600 });
  const source = (path) => ({ path, sha256: sha256(read(path)) });
  const review = createDesignReviewReceipt({ featureId: FEATURE_ID, previous: null, sources: { prd: source(PLAN), spec: source(SPEC), companions: COMPANIONS.map(source) }, reviewer: { runner: "claude", model: "claude-opus-4" }, reviewerObservation: { assurance: "host-observed-child-transcript", modelsUsed: ["claude-opus-4"], resultSha256: source(REPORT).sha256 }, report: source(REPORT), openFindingIds: [], reviewedAt: AT });
  assert.ok(review.ok, `SETUP actual review producer: ${review.code}`);
  write(RECEIPT, Buffer.from(review.bytes));
  const keyPair = generateKeyPairSync("ed25519");
  const publicKeyPem = keyPair.publicKey.export({ type: "spki", format: "pem" }).toString();
  write("project/critical-human-proof.json", `${JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: "test-key", publicKeySha256: sha256(publicKeyPem) }] }, null, 2)}\n`);
  // The push approval is active (the manifest above), so submit-plan refuses PUSH-THREAT-MODEL-MISSING until the sanctioned verb
  // materializes the threat model; its repair names it, and it must be in the same draft commit (before the item binding).
  lifecycle(["materialize-push-threat-model"]);
  gitOk("add", ".");
  gitOk("commit", "-q", "-m", "finished design");
  // The public lifecycle route, in order; each step is the real verb. No lifecycle.json and no State is written by hand.
  lifecycle(["set-feature", "--id", FEATURE_ID, "--plan-path", PLAN]);
  const continuity = { schema: "pipeline.continuity.v0", featureId: FEATURE_ID, revision: 0, runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null }, authority: { prd: source(PLAN), spec: source(SPEC), result: null }, queueHead: { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null }, blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null, capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" } };
  write("scratch/continuity-init-request.json", `${JSON.stringify(continuity, null, 2)}\n`);
  lifecycle(["continuity-init", "--expected-revision", "absent", "--request-file", "scratch/continuity-init-request.json", "--lock-token", "g2035-fixture-token"]);
  lifecycle(["submit-plan", "--by", "synthetic-author", "--profile", "feature"]);
  lifecycle(["present-plan", "--by", "synthetic-presenter", "--review-receipt", RECEIPT]);
  const current = () => { const observed = readState(root); assert.equal(observed.status, "ok"); return observed.state; };
  lifecycle(["approve-plan", "--by", "synthetic-po", "--design-approval-request", current().planPresentation.designApprovalRequestPath]);
  assert.equal(current().planApproval.schema, "pipeline.plan-approval.v9");
  // G20-51 (candidate 20b): materialize-architecture registers the feature package itself and names its files in the commit step.
  // ADR-0096: the writer now also names the commit it armed (the fitness model, GS-17) after its JSON readback.
  const materializeLines = lifecycle(["materialize-architecture"]);
  assert.ok(materializeLines.some((line) => /writer commit capability/u.test(line)), "materialize-architecture arms the commit of what it wrote");
  const materialized = JSON.parse(materializeLines.findLast((line) => line.startsWith("{")));
  assert.equal(materialized.featurePackage?.status, "registered", `materialize-architecture registers the package: ${JSON.stringify(materialized).slice(0, 600)}`);
  const setPhaseLogs = lifecycle(["set-phase", "--phase", "implementation"]).join("\n");
  // G20-54 (candidate 20b): set-phase names the package step, and points at the verification tiers "below" only when they follow.
  assert.match(setPhaseLogs, /moved approved -> implementing/u, setPhaseLogs.slice(0, 600));
  assert.equal(/verification tiers below/u.test(setPhaseLogs), /commit the verification tiers ALONE/u.test(setPhaseLogs), setPhaseLogs.slice(0, 600));
  assert.match(setPhaseLogs, /the briefing binds HEAD/u); // live Codex run: a commit after the briefing stopped the worker
  assert.ok(current().rigorHistory.some((row) => (row.body ?? row).boundary === "plan-submission"), "the plan-submission rigor row exists (recorded by submit-plan)");
  // A fixture signature for a critical action, made the way the PO's terminal makes it (Ed25519 over the approval intent digest) with the
  // test key whose public digest is the policy's trust anchor. No real key exists or is needed.
  const signProof = ({ kind, subjectSha256, candidate, expiresAt }) => {
    const request = createCriticalActionApprovalRequest({ candidate, featureId: FEATURE_ID, planBytes: read(PLAN), specBytes: read(SPEC), action: { kind, subjectSha256, expiresAt } });
    const files = { request: join(parent, `${kind}-request.json`), authority: join(parent, `${kind}-authority.json`), proof: join(parent, `${kind}-proof.json`) };
    writeFileSync(files.request, JSON.stringify(request));
    writeFileSync(files.authority, JSON.stringify({ keyReference: "test-key", publicKeySha256: sha256(publicKeyPem) }));
    writeFileSync(files.proof, JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey: publicKeyPem,
      signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keyPair.privateKey).toString("base64") }));
    return files;
  };
  return { root, parent, env, gitOk, read, write, current, signProof, materializedPackage: materialized.featurePackage };
}

/** The authored dispatch record a Critic review binds to (shape of the record the host commit route persists). */
function dispatchRecord(taskId, commitSha) {
  return {
    schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "fixture-model", effort: "medium",
    rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed",
    commits: [commitSha], candidateCommit: commitSha, resultSha256: "a".repeat(64), log: [{ phase: "verify", toolUseCount: 1 }],
    report: { text: "done", changedFiles: ["src/index.mjs"] },
    criticRequired: { schema: "pipeline.critic-required-decision.v1",
      trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true,
        diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" },
  };
}

// Injected scanner observation (no network, no real scanner): fixture binaries reached through PIPELINE_<TOOL>_PATH, the trust assessment mocked,
// exactly as scripts/security-scan-v2-integration.test.mjs does it. The spawned Verify CLI cannot take the trust mock, so the frozen candidate's
// scan runs in-process through the same exported engine the security-scan CLI wraps.
const SCANNER_DIR = mkdtempSync(join(tmpdir(), "g2035-scanners-"));
after(() => rmSync(SCANNER_DIR, { recursive: true, force: true }));
function scannerBinary(name, body) {
  const path = join(SCANNER_DIR, name);
  writeFileSync(path, `#!/usr/bin/env node\n${body}`);
  chmodSync(path, 0o755);
  return path;
}
const scannerEnv = {
  PIPELINE_GITLEAKS_PATH: scannerBinary("gitleaks-clean", `import { writeFileSync } from "node:fs";\nconst a = process.argv.slice(2);\nwriteFileSync(a[a.indexOf("--report-path") + 1], "[]");\n`),
  PIPELINE_OSV_SCANNER_PATH: scannerBinary("osv-clean", `if (process.argv.includes("--version")) { process.stdout.write("osv-scanner version: 2.0.3\\n"); process.exit(0); }\nprocess.stdout.write(JSON.stringify({ results: [] }));\n`),
  PIPELINE_SEMGREP_PATH: scannerBinary("semgrep-clean", `process.stdout.write(JSON.stringify({ results: [] }));\n`),
};
const scannerSpawn = (cmd, args, opts) => spawnSync(cmd, args, { ...opts, shell: false });
const assessScannerFixture = (path) => (typeof path === "string" && path.startsWith(SCANNER_DIR) ? { ok: true, path } : { ok: false, status: "untrusted_path" });

// G20-41: how the Critic Source return record is issued on each walk. Claude and Codex: the subagent STOP hook (G20-39). Antigravity: its PreToolUse hook
// on the Critic child's final send_message to its parent (G20-41). "none": a runner stop that issued nothing; that walk keeps the PO acknowledgement
// bridge (G20-39) and ends at the admitted close preparation.
const ANTIGRAVITY_IDENTITY = RUNNER_IDENTITIES.find((entry) => entry.runner === "antigravity");
const WALKS = Object.freeze([
  ...RUNNER_IDENTITIES.map((identity) => Object.freeze({ identity, criticReturn: identity === ANTIGRAVITY_IDENTITY ? "send-message" : "stop-hook" })),
  Object.freeze({ identity: ANTIGRAVITY_IDENTITY, criticReturn: "none" }),
  // The native Goldfish route creates the session-authority catalogue on its first governed item, so a Claude project reaches its close with one.
  Object.freeze({ identity: RUNNER_IDENTITIES.find((entry) => entry.runner === "claude"), criticReturn: "stop-hook", catalogue: true }),
]);

// C22 (CGF-04): the walk body is one function so the same fixture, Critic course and close prerequisites serve the manual coordinator walks (below) and the one-shot close walk.
async function walkTheClosePath({ identity, criticReturn, catalogue, oneShot = false, noAutoCommit = false, decline = false, route = "push-then-release", selfExport = false }) {
  {
    const log = [];
    const fx = consumerFixture(log, identity);
    walkEnv = runnerEnv(identity.runner, fx.root);
    try {
      // 0 the feature package of the approved plan, registered through the sanctioned verb (manifest, Result, Acceptance, review unit, envelope)
      // QG-04 restatement (candidate 20b, G20-51): materialize-architecture already registered the package, so the sanctioned verb is
      // the readback here (already-registered, byte-stable); the commit carries every file both outputs name, as the agent's commit
      // step does.
      const registeredPackage = json(step(log, `${identity.runner}: register-feature-package`, process.execPath, [script("register-feature-package.mjs"), "--root", fx.root], { cwd: fx.root }));
      assert.equal(registeredPackage.status, "already-registered", JSON.stringify(registeredPackage).slice(0, 600));
      registeredPackage.commitPaths = [...new Set([...fx.materializedPackage.commitPaths, ...registeredPackage.commitPaths])];
      const commitPaths = (message, paths) => {
        git(log, fx.root, ["add", "-f", "--", ...paths]);
        git(log, fx.root, ["commit", "-qm", message]);
        return git(log, fx.root, ["rev-parse", "HEAD"]);
      };
      const base = commitPaths("chore: register the feature package", registeredPackage.commitPaths);

      // 1 implementation commit, then the authored dispatch record of the slice that produced it
      mkdirSync(join(fx.root, "src"), { recursive: true });
      writeFileSync(join(fx.root, "src", "index.mjs"), "export const value = 'expected';\n");
      // G20-42 (3): the release-notes entry is written with the feature, so it is part of the Critic-reviewed candidate (a later non-evidence commit
      // would not be carried by the Critic-bound push Verify). The entry names the closed feature id, its title, the criteria met and the version.
      writeFileSync(join(fx.root, "RELEASE-NOTES.md"), `# Release notes\n\n## v0.1.0\n\n- Feature ${FEATURE_ID}: Synthetic Test PRD\n  - AC-1: The package must receive a PASS verdict from an independent Critic before acceptance.\n`);
      const implementation = commit(log, fx.root, "feat: implementation");
      const taskId = `g2035-${identity.runner}`;
      mkdirSync(join(fx.root, "evidence"), { recursive: true });
      writeJson(join(fx.root, "evidence", `dispatch-record-${taskId}.json`), dispatchRecord(taskId, implementation));
      // evidence/ is ignored in the fixture; the record is committed by force like the host commit route does for its record.
      git(log, fx.root, ["add", "-f", `evidence/dispatch-record-${taskId}.json`]);
      git(log, fx.root, ["commit", "-qm", "chore: persist the dispatch record"]);
      const candidate = git(log, fx.root, ["rev-parse", "HEAD"]);
      const tree = git(log, fx.root, ["rev-parse", `${candidate}^{tree}`]);
      assert.match(candidate, /^[a-f0-9]{40}$/u);
      assert.match(tree, /^[a-f0-9]{40}$/u);

      // 2 work Verify, baseline-security included
      const verify = step(log, `${identity.runner}: work verify`, process.execPath,
        [script("verify-evidence-producer.mjs"), "--root", fx.root, "--mode", "work", "--out", "evidence/verify-work.json"], { cwd: fx.root });
      const evidence = JSON.parse(readFileSync(join(fx.root, "evidence", "verify-work.json"), "utf8"));
      assert.equal(evidence.candidate.commit, candidate, `${identity.runner}: work Verify binds the candidate`);
      assert.ok(evidence.steps.some((s) => s.name === "baseline-security" && s.exitCode === 0), `${identity.runner}: baseline-security ran green`);
      assert.equal(verify.status, 0);

      // 3 Critic on the FEATURE COURSE (critic-review skill, diagnostic evidence route): full Verify evidence (critic mode), diagnostic evidence, its registration commit, the preflight,
      // admit, finalize (consume + identical readback), export, lineage registration. This is the round that can be carried across the close.
      const criticVerifyPath = `specs/${FEATURE_ID}/evidence/critic-verify.json`;
      step(log, `${identity.runner}: critic full verify`, process.execPath,
        [script("verify-evidence-producer.mjs"), "--root", fx.root, "--mode", "critic", "--base", candidate, "--commit", candidate, "--out", criticVerifyPath], { cwd: fx.root });
      const diagnosticPath = `specs/${FEATURE_ID}/evidence/diagnostic.json`;
      step(log, `${identity.runner}: critic diagnostic evidence`, process.execPath,
        [script("critic-diagnostic-evidence.mjs"), "--root", fx.root, "--spec", SPEC, "--log", `specs/${FEATURE_ID}/evidence/targeted.log`, "--out", diagnosticPath,
          "--candidate", candidate, "--guardrail", ".claude/pipeline.yaml", "--full-verify", criticVerifyPath, "--", process.execPath, "-e", "process.exit(0)"], { cwd: fx.root });
      const diagnosticRegistered = json(step(log, `${identity.runner}: register diagnostic evidence`, process.execPath,
        [script("register-feature-package.mjs"), "--root", fx.root, "--add-diagnostic-evidence", diagnosticPath], { cwd: fx.root }));
      const registrationCommit = commitPaths("chore: register the Critic diagnostic evidence", diagnosticRegistered.commitPaths);
      const preflight = json(step(log, `${identity.runner}: critic preflight`, process.execPath,
        [script("critic-dispatch-preflight.mjs"), "--root", fx.root, "--base", base, "--candidate", candidate, "--spec", SPEC, "--guardrail", ".claude/pipeline.yaml",
          "--evidence", diagnosticPath, "--registration-commit", registrationCommit, "--task-id", taskId], { cwd: fx.root }));
      assert.equal(preflight.status, "packet-ready", JSON.stringify(preflight).slice(0, 600));
      assert.equal(preflight.verifyEvidenceStatus, "candidate-verify-present", JSON.stringify(preflight).slice(0, 600));
      const finalizer = (verb, request) => {
        mkdirSync(join(fx.root, "scratch"), { recursive: true });
        writeJson(join(fx.root, "scratch", `${verb}-request.json`), request);
        return step(log, `${identity.runner}: critic ${verb}`, process.execPath,
          [script("session-critic-finalizer.mjs"), verb, "--root", fx.root, "--request", `scratch/${verb}-request.json`], { cwd: fx.root });
      };
      const packetId = "1".repeat(32);
      const finalizeRequest = {
        schema: "pipeline.session-critic-finalization-request.v2", taskId, projectId: "consumer-fixture", sessionId: `${identity.runner}-critic-1`, packetId, trigger: "T1",
        route: { routeId: "session-critic", runner: identity.runner, adapter: identity.adapter, provider: identity.provider, modelTier: "higher-capability", effortTier: "xhigh" },
        review: { base, candidate, specPath: SPEC, guardrailPaths: [".claude/pipeline.yaml"], evidencePaths: [diagnosticPath], priorCriticEvidencePath: null,
          courseContext: { featureId: FEATURE_ID, registrationCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath: null } },
        verdictPath: "evidence/critic-verdict.json", event: null,
      };
      const admitted = json(finalizer("admit", finalizeRequest));
      assert.equal(admitted.packetId, packetId);
      const criticVerdict = { findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent",
        trajectory_evidence: "candidate evidence inspected", briefing_violations: [], pass: true };
      writeJson(join(fx.root, "evidence", "critic-verdict.json"), criticVerdict);
      if (criticReturn === "stop-hook") {
        // G20-39: the Critic subagent's stop is what issues the Source return record, never the calling agent. The stop hook runs as the runner runs
        // it (a child process fed the stop payload on stdin) with the Critic's final message carrying the verdict; the CLI finalize below then reads
        // the record from the private control area and the close gate admits it at rigor >= 1.
        const stop = spawnSync(process.execPath, [fileURLToPath(new URL("../hooks/native-goldfish-host.mjs", import.meta.url)), "--runner", identity.runner],
          { input: JSON.stringify({ hook_event_name: "SubagentStop", session_id: RUNNER_MARKERS[identity.runner].CLAUDE_CODE_SESSION_ID ?? RUNNER_MARKERS[identity.runner].CODEX_THREAD_ID,
            agent_id: `critic-${identity.runner}-1`, agent_type: "pipeline-core:critic", cwd: fx.root, stop_hook_active: false,
            last_assistant_message: `Review finished; notes are in the notes file.\n\n\`\`\`json\n${JSON.stringify(criticVerdict, null, 2)}\n\`\`\`\n` }),
          cwd: fx.root, env: walkEnv, encoding: "utf8", timeout: 60_000 });
        assert.equal(stop.status, 0, `${identity.runner}: the Critic stop hook never blocks: ${stop.stderr}`);
        assert.equal(stop.stdout, "", `${identity.runner}: a stop hook's stdout is read as a decision and stays empty`);
        assert.match(stop.stderr, /Critic Source return issued for packet/u, `${identity.runner}: ${stop.stderr}`);
        assert.equal(existsSync(join(fx.root, ".git", "agent-pipeline", "critic-packets", packetId, "source-return.json")), true);
      } else if (criticReturn === "send-message") {
        // G20-41: the Critic CHILD ends by sending its verdict to its parent conversation (measured, M4c). The real PreToolUse hook runs as a child process
        // fed a payload shaped like the measured one: the child's own conversationId, artifactDirectoryPath = <brain>/<child id>, modelName, stepIdx,
        // toolCall {name, args {Message, Recipient}}, transcriptPath, workspacePaths; the host-written descriptor sits under the PARENT's brain directory.
        const parentId = "7d1f0c52-2b7e-4a39-9f0e-3a5c1b8d2e41";
        const childId = "c3a9e6b4-51d8-4f27-8a60-0e9b7d4c1f25";
        const brain = join(fx.parent, "brain");
        mkdirSync(join(brain, parentId, ".system_generated", "subagents"), { recursive: true });
        mkdirSync(join(brain, childId), { recursive: true });
        writeJson(join(brain, parentId, ".system_generated", "subagents", `${childId}.json`), { conversationId: childId,
          subagentDescriptor: { typeName: "critic", role: "critic" }, state: "SUBAGENT_STATE_ALIVE", spawnStepIndex: 3, workspaceUris: [] });
        const sendMessage = JSON.stringify({ conversationId: childId, artifactDirectoryPath: join(brain, childId), modelName: "gemini-3-pro", stepIdx: 9,
          toolCall: { name: "send_message", args: { Message: `Review finished; notes are in the notes file.\n\n\`\`\`json\n${JSON.stringify(criticVerdict, null, 2)}\n\`\`\`\n`, Recipient: parentId } },
          transcriptPath: join(brain, childId, "transcript.jsonl"), workspacePaths: [fx.root, fx.root] });
        const fire = () => spawnSync(process.execPath, [fileURLToPath(new URL("../hooks/antigravity-pretool-guard.mjs", import.meta.url))],
          { input: sendMessage, cwd: fx.root, env: walkEnv, encoding: "utf8", timeout: 60_000 });
        const recordPath = join(fx.root, ".git", "agent-pipeline", "critic-packets", packetId, "source-return.json");
        const first = fire();
        assert.equal(first.status, 0, `${identity.runner}: the hook never blocks the Critic's final message: ${first.stderr}`);
        assert.equal(first.stdout.trim(), JSON.stringify({ decision: "allow" }));
        assert.match(first.stderr, /code=critic-source-return status="issued"/u, `${identity.runner}: ${first.stderr}`);
        assert.equal(existsSync(recordPath), true);
        const issuedBytes = readFileSync(recordPath, "utf8");
        // The hook fires twice per tool call (the child worktree cwd, then the main repository cwd): the second firing finds the record and changes nothing.
        const second = fire();
        assert.equal(second.status, 0, second.stderr);
        assert.equal(second.stdout.trim(), JSON.stringify({ decision: "allow" }));
        assert.match(second.stderr, /status="already-issued"/u, second.stderr);
        assert.equal(readFileSync(recordPath, "utf8"), issuedBytes);
      }
      const finalized = json(finalizer("finalize", finalizeRequest));
      assert.equal(finalized.status, "completed", `${identity.runner}: the Critic return is consumed and read back identically`);
      assert.equal(finalized.independence, criticReturn === "none" ? "caller-authored-fallback" : "source-issued-origin", `${identity.runner}: ${criticReturn}`);
      assert.equal(finalized.receipt.session.id, `${identity.runner}-critic-1`);
      // Candidate 28e (Antigravity test run 2026-11-12): `selfExport` walks the one-shot close WITHOUT a prior export, so the close exports the
      // round from the private journal itself, inside its one close commit (PO tile 2026-11-10), as a runner that never ran the export verb does.
      if (!selfExport) {
      writeFileSync(join(fx.root, "evidence", "critic-report.md"), "# Critic report\n\nNo findings.\n");
      const exported = json(finalizer("export", {
        schema: "pipeline.session-critic-export-request.v1", packetId, reportPath: "evidence/critic-report.md", outDir: `specs/${FEATURE_ID}/evidence/critic/${packetId}`,
      }));
      assert.equal(exported.status, "exported");
      // The round's lineage is registered by the export itself (no separate registration is needed); the verb reads it back as already registered.
      const lineage = json(step(log, `${identity.runner}: read back the review lineage`, process.execPath,
        [script("register-feature-package.mjs"), "--root", fx.root, "--add-review-lineage", "--packet", packetId], { cwd: fx.root }));
      assert.equal(lineage.status, "already-registered", JSON.stringify(lineage).slice(0, 400));

      // 4 close: the coordinator chain through the real CLI, the State writer action the coordinator returns, no hand-written close state
      // One commit holds exactly what the export produced: the export files, the lineage file and the manifest entry that lists it.
      // criticExportOnlyCommit admits that form since w265 finding 4 (before, only the export files alone; the combined commit was refused
      // VEP-CVL-CARRY-CONTENT-CHANGED by the Critic-bound candidate Verify below).
      const exportCommit = commit(log, fx.root, "docs: exported Critic evidence and its registered lineage");
      assert.notEqual(exportCommit, candidate, "the exported evidence follows the reviewed candidate");
      }
      const lifecycle = `close-${identity.runner}`;
      const coordinator = (verb, extra) => json(step(log, `${identity.runner}: close-coordinator ${verb}`, process.execPath,
        [script("close-coordinator.mjs"), verb, "--root", fx.root, "--lifecycle", lifecycle, ...extra], { cwd: fx.root }));
      const runAction = (label, action) => json(step(log, `${identity.runner}: ${label}`, action.executable, action.argv, { cwd: fx.root }));
      // C22 (CGF-04): the one-shot walk lets finish-feature.mjs start the close itself, so the hand-driven start and checkpoint are the manual walks' only.
      const started = oneShot ? null : coordinator("plan-start", ["--actor", "PO", "--close-intent", "durable-stop"]);
      const startedApplied = oneShot ? null : runAction("apply-start", started.nextAction);
      if (!oneShot) assert.equal(startedApplied.status, "applied");
      const transition = (phase, extra = []) => runAction(`apply ${phase}`, coordinator("plan-transition", ["--actor", "PO", "--phase", phase, ...extra]).nextAction);
      if (!oneShot) transition("checkpointed");
      // C22 (CGF-04): the real one-shot CLI, one call per stop. Its result is typed JSON on stdout (exit 0 for a result, 2 for a stop); every assertion below reads stored state or a typed code.
      const oneShotCli = (extra = []) => {
        const out = spawnSync(process.execPath, [script("finish-feature.mjs"), "--one-shot", "--root", fx.root, "--by", "Fixture PO", "--architecture-impact", "architecture-conforms", "--critic-packet-id", packetId, ...(noAutoCommit ? ["--no-auto-commit"] : []), ...extra],
          { cwd: fx.root, env: walkEnv, encoding: "utf8", shell: false, windowsHide: true, timeout: 300_000, maxBuffer: 1 << 26 });
        log.push({ label: `${identity.runner}: finish-feature --one-shot ${extra.join(" ")}`.trim(), status: out.status });
        let result;
        try { result = json(out); } catch { assert.fail(`${identity.runner}: finish-feature printed no JSON (exit ${out.status})\n${out.stdout}\n${out.stderr}`); }
        return { status: out.status, result, code: result.status === "stopped" ? result.stop.code : result.status };
      };
      const porcelain = () => git(log, fx.root, ["status", "--porcelain=v1", "--untracked-files=all"]);
      // The Result is bound to the Continuity state and the queue head says close (the work package's own output); the close request names the
      // exported Critic receipt as its close evidence, which the skill names as the usual choice.
      const STATE = "project/pipeline-state.json"; // the project authority tier (the baseline twin project/pipeline.json selects it)
      const statePath = join(fx.root, STATE);
      const fileSha = (rel) => createHash("sha256").update(readFileSync(join(fx.root, rel))).digest("hex");
      const resultPath = `specs/${FEATURE_ID}/result.md`;
      const stateWriter = (label, verb, extra = []) => step(log, `${identity.runner}: ${label}`, process.execPath, [script("pipeline-state.mjs"), verb, ...extra], { cwd: fx.root });
      // C23 (Codex greenfield F25): a project whose catalogue exists before the Result is bound (the native Goldfish route creates it) takes the owner route the stop names.
      if (oneShot && catalogue) {
        const repository = inspectSignedDescriptorCustodyRepository(fx.root);
        assert.equal(initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository })).status, "initialized");
      }
      let ownerLifecycle = null;
      let boundAtBootstrap = null;
      if (oneShot) {
        // C30d (QG-04, restated in place; was C22 CGF-04 "first stop of the real CLI ONESHOT-RESULT-NOT-BOUND"): a Continuity feature with no bound Result no longer stops the close with a repair chain, because
        // every step of that chain is agent authority. The first call of the real CLI runs the bootstrap plan, its apply action (owner route when the project has a catalogue), the agent-run reconcile and the
        // owned commit itself, and ends at the acceptance question for the HEAD that commit produced; the Result is then bound. The manual chain stays walked by the plain (not one-shot) run of this walk.
        const treeBefore = porcelain();
        const headBefore = git(log, fx.root, ["rev-parse", "HEAD"]);
        const bound = oneShotCli();
        assert.equal(bound.status, 2, JSON.stringify(bound.result).slice(0, 600));
        assert.equal(bound.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(bound.result).slice(0, 600));
        assert.ok(bound.result.resultBootstrap?.commit, `the close reports the bootstrap it ran: ${JSON.stringify(bound.result).slice(0, 600)}`);
        assert.notEqual(git(log, fx.root, ["rev-parse", "HEAD"]), headBefore, "the bootstrap commit moved HEAD before the question was asked");
        // the owned commit (commit-pipeline-owned --agent, the same step 4 of the old repair chain) takes every pipeline-owned path that was waiting, so the tree is clean, not just unchanged
        // C30G-E1 (QG-04, restated in place): the question now follows the candidate Verify, so the tree holds the close's own uncommitted Verify outputs under specs/<feature> and nothing else (the bootstrap itself is committed).
        const ownDirty = porcelain().split("\n").filter((line) => line.trim() !== "").map((line) => line.replace(/^\s*\S+\s+/u, "")); // the helper trims its output, so the status column is not at a fixed offset
        assert.ok(ownDirty.length > 0 && ownDirty.every((path) => path.startsWith(`specs/${FEATURE_ID}/`)), `${identity.runner}: the bootstrap is committed and the question left only the Verify's own outputs under specs/${FEATURE_ID} (before: ${JSON.stringify(treeBefore)}; now: ${JSON.stringify(ownDirty)})`);
        assert.notEqual(JSON.parse(readFileSync(join(fx.root, "project", "pipeline-state.json"), "utf8")).continuity.authority.result, null, "the Result is bound");
        // C30G-D1 (Part D, root cause): the committed Result file carries exactly the digest the State binds and the package validates, so the normal flow does not leave the state in which a bound Result cannot close.
        boundAtBootstrap = JSON.parse(readFileSync(join(fx.root, "project", "pipeline-state.json"), "utf8")).continuity.authority.result.sha256;
        assert.equal(fileSha(resultPath), boundAtBootstrap, `${identity.runner}: the Result file the bootstrap committed is the bound digest`);
        const packageAfterBootstrap = validateFeaturePackage(fx.root, MANIFEST);
        assert.equal(packageAfterBootstrap.ok, true, `${identity.runner}: the package validates after the bootstrap commit: ${JSON.stringify(packageAfterBootstrap.findings)}`);
      }
      const ownerRoute = (label, entryArgv) => step(log, `${identity.runner}: owner route ${label}`, process.execPath, [script("continuity-owner-route.mjs"), "run", "--root", fx.root, "--lifecycle", ownerLifecycle, "--", ...entryArgv], { cwd: fx.root });
      // C28 (QG-04, restated in place): the Result binding is one function because a declined acceptance retires the bound Result and the second close binds it again through the very same verbs.
      const bindResult = (first) => {
      const bootstrap = ownerLifecycle === null ? json(stateWriter("continuity-result-bootstrap-plan", "continuity-result-bootstrap-plan")) : json(ownerRoute("continuity-result-bootstrap-plan", ["continuity-result-bootstrap-plan"]));
      const bootstrapApplied = ownerLifecycle === null
        ? step(log, `${identity.runner}: continuity-result-bootstrap-apply (the action the plan returned)`, bootstrap.applyAction.executable, bootstrap.applyAction.argv, { cwd: fx.root })
        : ownerRoute("continuity-result-bootstrap-apply", bootstrap.applyAction.argv.slice(1));
      // Measured (w265 finding 2): a REGISTERED package lags the Result the bootstrap just bound. G20-38 (PO decision 2026-11-07), restated
      // from the w265 walk, which signed this reconcile with the fixture's own test key: the plan moves only the Result entry, so every other
      // artifact keeps the digest the approved manifest pins and the agent runs the reconcile itself, with no proof flags and no signature.
      const completion = JSON.parse(bootstrapApplied.stdout).completion;
      assert.equal(completion.state, "reconciliation-pending");
      assert.equal(completion.preview.requiredAuthority, "agent");
      assert.equal(completion.signatureCommand, undefined, "no signing command is printed for an unchanged approved package");
      assert.deepEqual(completion.reconcileCommand.requiredInputs, []);
      const manifestRel = completion.manifest;
      if (first) {
      // The other side of the rule: when a non-result entry also drifted, the plan names the PO and the same command without a proof is refused.
      const driftEntry = JSON.parse(readFileSync(join(fx.root, manifestRel), "utf8")).artifacts.find((entry) => !["result", "prd", "spec"].includes(entry.class));
      assert.ok(driftEntry, "the registered package holds a non-result, non-authority artifact to drift");
      const driftPath = join(fx.root, driftEntry.path); const driftOriginal = readFileSync(driftPath);
      writeFileSync(driftPath, Buffer.concat([driftOriginal, Buffer.from("\ndrifted after the approval\n")]));
      const mixed = ownerLifecycle === null
        ? json(stateWriter("continuity-result-bootstrap-plan (a non-result entry also drifted)", "continuity-result-bootstrap-plan"))
        : json(ownerRoute("continuity-result-bootstrap-plan (a non-result entry also drifted)", ["continuity-result-bootstrap-plan"]));
      assert.equal(mixed.preview.requiredAuthority, "po");
      assert.equal(mixed.signatureCommand.kind, "feature-package-reconcile", "the PO-signed route still prints its signing command");
      const unsigned = step(log, `${identity.runner}: feature-package-reconcile without a proof is refused when a non-result entry drifted`, process.execPath,
        [script("pipeline-state.mjs"), "feature-package-reconcile", "--root", fx.root, "--manifest", manifestRel, "--plan-sha256", mixed.planSha256], { cwd: fx.root, expectedStatus: 2 });
      assert.match(unsigned.stderr, /FTP-RECONCILE-APPROVAL-REJECTED/);
      writeFileSync(driftPath, driftOriginal); // the approved bytes are back: the plan is the result-only one again
      }
      const reconciled = step(log, `${identity.runner}: feature-package-reconcile (agent-run, result-only)`, completion.reconcileCommand.executable, completion.reconcileCommand.argv, { cwd: fx.root });
      assert.deepEqual(JSON.parse(reconciled.stdout).approval, { basis: "agent-result-only-reconcile-no-po-proof", poProof: false });
      commit(log, fx.root, "chore: bind the Result and reconcile the feature package");
      };
      if (!oneShot) bindResult(true); // C30d: the one-shot close bound the Result itself above
      if (oneShot) {
        if (decline) {
          // C28 (AC-108, PO decision 2026-11-10 'Ablehnung im Close'): the whole chain of a declined acceptance on the real fixture, real Git and the real State writer. The Critic round is the fixture's own
          // (its stop hook ran above); a correction here is an evidence-only commit, which the Critic-bound Verify carries, because a new Critic delta round cannot run in a test (stated in the notes).
          const stateText = () => readFileSync(join(fx.root, "project", "pipeline-state.json"), "utf8");
          const stateJson = () => JSON.parse(stateText());
          const bug = "Man kann die raeder in level 2 nicht drehen. sonst gut"; // the answer the Codex greenfield human gave, in German
          const question = oneShotCli();
          assert.equal(question.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(question.result).slice(0, 600));
          assert.match(question.result.stop.reason, /"yes, I accept"/u); assert.equal(question.result.stop.repairOn, "stderr", "C72 W2-CL (C36): stdout names where the repair is instead of repeating it"); assert.match(JSON.parse(readFileSync(join(fx.root, question.result.details), "utf8")).stop.repair, /--human-decline/u);
          const boundResult = stateJson().continuity.authority.result;
          assert.ok(boundResult !== null, "the Result is bound at the acceptance question: every decline happens with a bound Result");
          // a non-yes answer through --human-acceptance stops and records nothing
          const treeBeforeAnswer = porcelain(); const stateBeforeAnswer = stateText();
          const notYes = oneShotCli(["--human-acceptance", bug]);
          assert.equal(notYes.status, 2, JSON.stringify(notYes.result).slice(0, 600)); assert.equal(notYes.code, "ONESHOT-ACCEPTANCE-NOT-YES", JSON.stringify(notYes.result).slice(0, 600));
          assert.equal(porcelain(), treeBeforeAnswer, "a non-yes answer wrote nothing"); assert.equal(stateText(), stateBeforeAnswer); assert.equal(readAcceptanceRecord(fx.root, FEATURE_ID), null);
          // reopen-design with a bound Result refuses before any write and names the decline route
          const reopen = step(log, `${identity.runner}: reopen-design with a bound Result is refused`, process.execPath, [script("pipeline-state.mjs"), "reopen-design", "--by", "Fixture PO"], { cwd: fx.root, expectedStatus: 2 });
          assert.match(reopen.stderr, /PLAN-REOPEN-RESULT-BOUND[\s\S]*--human-decline/u, reopen.stderr);
          assert.equal(stateText(), stateBeforeAnswer, "the refused reopen wrote nothing"); assert.equal(porcelain(), treeBeforeAnswer);
          // the decline records, retires the Result and returns the correction steps
          const declined = oneShotCli(["--human-decline", bug]);
          assert.equal(declined.status, 0, JSON.stringify(declined.result).slice(0, 1200)); assert.equal(declined.code, "declined", JSON.stringify(declined.result).slice(0, 1200));
          const after = stateJson();
          assert.equal(after.continuity.authority.result, null, "the bound Result is retired");
          // C28 (PO decision 2026-11-11, measured here) and C30G-E1: the acceptance question now comes AFTER the package moved to verifying/completed (uncommitted), but the decline first discards those
          // uncommitted outputs of the asking call (discard-own-leftovers), so the record says implementing again at the decline and nothing is moved back (packageBack null). The exit completed -> implementing
          // stays the safety net for a package that is further along (see feature-package-topology.test.mjs).
          assert.equal(JSON.parse(readFileSync(join(fx.root, MANIFEST), "utf8")).state, "implementing", "the package record says implementing during the correction round");
          assert.equal(declined.result.packageBack, null, JSON.stringify(declined.result.packageBack));
          assert.equal(after.continuity.revision, JSON.parse(stateBeforeAnswer).continuity.revision + 1, "one revision step");
          const retirement = after.continuity.resultRetirements.at(-1);
          assert.deepEqual({ path: retirement.path, sha256: retirement.sha256 }, boundResult, "the retired binding stays in history");
          assert.equal(retirement.reason, "declined-acceptance"); assert.equal(typeof retirement.retiredAt, "string");
          assert.equal(retirement.declineRecord.path, declined.result.decline.path); assert.equal(retirement.declineRecord.sha256, sha256(readFileSync(join(fx.root, declined.result.decline.path))));
          assert.ok(readFileSync(join(fx.root, declined.result.decline.path), "utf8").includes(JSON.stringify(bug)), "the literal words");
          assert.equal(readAcceptanceRecord(fx.root, FEATURE_ID), null, "a decline is never an acceptance");
          assert.deepEqual(declined.result.next.length >= 4, true, JSON.stringify(declined.result.next));
          assert.match(declined.result.next[1], /prepare-dispatch\.mjs goldfish/u); assert.match(declined.result.next[2], /prepare-dispatch\.mjs critic --delta-request/u); assert.match(declined.result.next[3], /--critic-packet-id <new-packet-id>/u);
          // zero mutation on a stale plan, a replay changes nothing
          const afterBytes = stateText();
          const action = declined.result.retired.apply;
          // like the rebind pair, an apply whose expected post-state digest is the persisted one replays; any other digest matches neither the replay nor a plan, so it is refused with zero mutation
          const stale = action.argv.map((token, index) => (action.argv[index - 1] === "--expected-post-state-sha256" ? `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}` : token));
          step(log, `${identity.runner}: retire apply with a stale post-state digest is refused`, action.executable, stale, { cwd: fx.root, expectedStatus: 2 });
          assert.equal(stateText(), afterBytes, "a mismatch changes nothing");
          const replay = step(log, `${identity.runner}: retire apply replays`, action.executable, action.argv, { cwd: fx.root });
          assert.equal(json(replay).status, "replayed"); assert.equal(stateText(), afterBytes);
          // the declined outputs are committed by the paths the decline named, then the correction commit
          commitPaths(declined.result.commit.message, declined.result.commit.paths);
          assert.equal(porcelain(), "", "everything the decline wrote is committed");
          const correction = `specs/${FEATURE_ID}/evidence/correction-note.md`;
          writeFileSync(join(fx.root, correction), "# Correction of the declined acceptance\n");
          commitPaths("fix: correct the declined acceptance", [correction]);
          // the second close runs the Result bootstrap again for the new candidate
          // C30d (QG-04, restated in place): it binds the Result itself (the retired one is not carried) and ends at the question for the new HEAD
          const again = oneShotCli();
          assert.equal(again.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(again.result).slice(0, 800));
          assert.ok(again.result.resultBootstrap?.commit, JSON.stringify(again.result).slice(0, 800));
          assert.notEqual(stateJson().continuity.authority.result.sha256, undefined, "a freshly bound Result");
        }
        // C22 (CGF-04): the whole close through the real one-shot CLI, one call per stop. The question for the human comes once, after the candidate Verify (C30G-E1: the Verify's own uncommitted outputs are in the tree, no acceptance is recorded); the answer is recorded for exactly the HEAD it was
        // given at; every commit the close asks for is made from the paths it names (so the close's own evidence commits are part of the walk); a resume never asks again and never lands in
        // FCA-PACKAGE or in a second commit request for the same outputs. The final gates (freeze, Verify, scan) are read from the typed codes the CLI ends on.
        const stateOf = () => JSON.parse(readFileSync(join(fx.root, "project", "pipeline-state.json"), "utf8"));
        const treeBefore = porcelain();
        const asked = oneShotCli();
        assert.equal(asked.status, 2, JSON.stringify(asked.result).slice(0, 600));
        assert.equal(asked.code, "ONESHOT-ACCEPTANCE-REQUIRED", JSON.stringify(asked.result).slice(0, 600));
        // C30G-E1 (QG-04, restated in place): the question follows the candidate Verify; what it left in the tree is only the close's own uncommitted Verify outputs under specs/<feature>, and no acceptance was recorded.
        const askedDirty = porcelain().split("\n").filter((line) => line.trim() !== "").map((line) => line.replace(/^\s*\S+\s+/u, ""));
        assert.ok(askedDirty.length > 0 && askedDirty.every((path) => path.startsWith(`specs/${FEATURE_ID}/`)), `${identity.runner}: the question left only the Verify's own outputs (before: ${JSON.stringify(treeBefore)}; now: ${JSON.stringify(askedDirty)})`);
        assert.equal(readAcceptanceRecord(fx.root, FEATURE_ID), null);
        assert.deepEqual(stateOf().closedFeatures ?? [], [], "the close has not started");
        const candidateAsked = git(log, fx.root, ["rev-parse", "HEAD"]);
        const answer = "yes, I accept"; // C28 (QG-04, restated in place): the acceptance is recorded only for the one fixed yes form.
        const seen = [asked.code];
        let args = ["--human-acceptance", answer];
        let last = null;
        for (let turn = 0; turn < 6; turn += 1) {
          last = oneShotCli(args);
          seen.push(last.code);
          if (turn === 0) {
            const record = readAcceptanceRecord(fx.root, FEATURE_ID);
            assert.equal(record?.answer, answer, `${identity.runner}: the literal answer is recorded: ${JSON.stringify(last.result).slice(0, 800)}`);
            assert.equal(record.candidate, candidateAsked, "the acceptance binds the HEAD it was given at");
            if (noAutoCommit) {
              assert.equal(last.code, "commit-required", JSON.stringify(last.result).slice(0, 800));
              assert.ok(last.result.commit.paths.includes(record.path), `the close commit carries the acceptance record ${record.path}: ${last.result.commit.paths}`);
            } else {
              assert.equal(last.code, "closed-local", JSON.stringify(last.result).slice(0, 800));
              assert.equal(git(log, fx.root, ["ls-files", "--", record.path]), record.path, `the auto-commit tracked the acceptance record ${record.path}`);
            }
            assert.equal(stateOf().closedFeatures.at(-1).id, FEATURE_ID, "the State close happened once, before the commit");
          }
          if (last.code !== "commit-required") break;
          commitPaths(last.result.commit.message, last.result.commit.paths);
          if (turn === 0) {
            // CGF-04: the evidence a human step needs (a signature needs a clean tree) lands as its OWN commit between the close commit and the resume, so HEAD moves past the commit the close named.
            const note = `specs/${FEATURE_ID}/evidence/post-close-note.md`;
            writeFileSync(join(fx.root, note), "# Evidence committed between the close commit and the resume\n");
            commitPaths("docs: evidence committed between the close commit and the resume", [note]);
          }
          args =["--resume-lifecycle-id", last.result.resumeLifecycleId];
        }
        assert.ok(!seen.includes("FCA-PACKAGE"), `${identity.runner}: the close never becomes unresolvable through its own evidence commits: ${seen}`);
        assert.equal(seen.filter((code) => code === "ONESHOT-ACCEPTANCE-REQUIRED").length, 1, `the human is asked once: ${seen}`);
        assert.equal(seen.filter((code) => code === "ONESHOT-COMMIT-PENDING").length, 0, `no close output is left uncommitted after its commit: ${seen}`);
        if (noAutoCommit) {
          assert.deepEqual(seen, ["ONESHOT-ACCEPTANCE-REQUIRED", "commit-required", "closed-local"], `${identity.runner}: --no-auto-commit keeps one question, one commit request and the end at closed-local: ${JSON.stringify(last.result).slice(0, 800)}`);
        } else {
          assert.deepEqual(seen, ["ONESHOT-ACCEPTANCE-REQUIRED", "closed-local"], `${identity.runner}: default --one-shot closes to closed-local in one call after acceptance: ${JSON.stringify(last.result).slice(0, 800)}`);
          for (const stage of ["close-auto-committed", "push-evidence-auto-refreshed"]) assert.ok(last.result.stages.includes(stage), `${identity.runner}: default --one-shot ran ${stage}: ${last.result.stages}`);
          assert.equal(last.result.pushEvidenceAuto?.status, "ready", JSON.stringify(last.result.pushEvidenceAuto));
          const verifyLatest = JSON.parse(readFileSync(join(fx.root, "evidence", "verify-latest.json"), "utf8"));
          assert.equal(verifyLatest.commit, git(log, fx.root, ["rev-parse", "HEAD"]), "evidence/verify-latest.json binds HEAD");
        }
        for (const stage of ["verify-candidate-frozen", "security-scan", "final-verify-green", "cleanup-complete", "closed-local"]) assert.ok(last.result.stages.includes(stage), `${identity.runner}: the resumed close ran ${stage}: ${last.result.stages}`);
        assert.match(last.result.pushEvidence?.command ?? "", /--mode release --critic-packet-id/u, "the push boundary names the Critic-bound Verify, which the close never writes itself");
        // C29e T4: the private final record says what the green security result covers, one closed word.
        const finalRecord = JSON.parse(readFileSync(join(fx.root, ".git", "agent-pipeline", "publication-close", last.result.lifecycleId, "evidence", "final-verification.json"), "utf8"));
        assert.ok(["required-checks", "optional-checks-only", "empty-plan", "unavailable"].includes(finalRecord.securityCoverage), `${identity.runner}: coverage label ${finalRecord.securityCoverage}`);
        // C31-B4/B8 (QG-04, restated in place): the old sentence said the audit bundle holds no security evidence until the next push. The close now writes the evidence follow-up of the bundle and commits exactly
        // those files itself (PO decision 2026-11-19), so the result says so and HEAD is that commit; the push-evidence command below runs at that moved HEAD.
        assert.equal(last.result.followUp?.status, "committed", `${identity.runner}: ${JSON.stringify(last.result.followUp).slice(0, 800)}`);
        assert.match(last.result.message, /and committed it[^]*the final Verify at HEAD \(pushEvidence\) runs after that commit\.$/u);
        assert.deepEqual(git(log, fx.root, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean).sort(), [...last.result.followUp.commit.paths].sort(), `${identity.runner}: HEAD is the follow-up commit and holds exactly the written paths`);
        assert.equal(git(log, fx.root, ["status", "--porcelain", "--untracked-files=all", "--", last.result.followUp.bundleDir]).trim(), "", `${identity.runner}: the working tree is clean for the bundle`);
        // C30G-D1 (Part D): no stage between the bootstrap and the end of the close (acceptance, Verify, package moves, audit request, Result close block, close) changed the Result the State binds.
        if (!decline && boundAtBootstrap !== null) assert.equal(fileSha(resultPath), boundAtBootstrap, `${identity.runner}: the Result file is unchanged from the bootstrap to the end of the close`);
        assert.equal(stateOf().closedFeatures.filter((entry) => entry.id === FEATURE_ID).length, 1, "the feature is closed exactly once");
        if (selfExport) {
          const exportDir = `specs/${FEATURE_ID}/evidence/critic/${packetId}`;
          assert.deepEqual(git(log, fx.root, ["ls-files", "--", exportDir]).split("\n").filter(Boolean).map((path) => path.slice(exportDir.length + 1)).sort(),
            ["index.json", "receipt.json", "report.md"], `${identity.runner}: the close exported the round itself and committed it`);
        }
        // Candidate 28e (Antigravity test run 2026-11-12): the push-evidence command the close printed runs green on the closed candidate. It
        // carries the Critic across the close commit, including a close commit that holds the close's own Critic export.
        const pushVerify = spawnSync(process.execPath, last.result.pushEvidence.argv,
          { cwd: fx.root, env: walkEnv, encoding: "utf8", timeout: 300_000, maxBuffer: 1 << 26 });
        assert.equal(pushVerify.status, 0, `${identity.runner}: the printed push-evidence command: ${pushVerify.stdout.slice(-1500)}\n${pushVerify.stderr.slice(-1500)}`);
        return;
      }
      const bound = JSON.parse(readFileSync(statePath, "utf8"));
      // review -> close through the sanctioned Result-close verb (plan, then the action it returns); no hand edit of the Continuity state
      const closePlan = json(stateWriter("continuity-result-close-plan", "continuity-result-close-plan", ["--feature-id", FEATURE_ID,
        "--expected-revision", String(bound.continuity.revision), "--result-path", bound.continuity.authority.result.path, "--result-sha256", bound.continuity.authority.result.sha256]));
      step(log, `${identity.runner}: continuity-result-close-apply (the action the plan returned)`, closePlan.applyAction.executable, closePlan.applyAction.argv, { cwd: fx.root });
      const workState = JSON.parse(readFileSync(statePath, "utf8"));
      assert.equal(workState.continuity.queueHead.nextAction, "close");
      const receiptPath = `specs/${FEATURE_ID}/evidence/critic/${packetId}/receipt.json`;
      writeJson(join(fx.root, "evidence", "close-request.json"), { schema: "pipeline.continuity-close.v0", featureId: FEATURE_ID,
        expectedRevision: workState.continuity.revision, result: workState.continuity.authority.result, closeEvidence: { path: receiptPath, sha256: fileSha(receiptPath) } });
      // w265 finding 1 (measured on the realistic course): submit-plan recorded a plan-submission rigor row whose retained profile is feature, so the
      // coordinator demands the candidate-bound Critic/Verify audit route BEFORE the close (and not the bare close that a library-built start state allowed).
      const bare = step(log, `${identity.runner}: close-coordinator plan-transition without the audit route`, process.execPath,
        [script("close-coordinator.mjs"), "plan-transition", "--root", fx.root, "--lifecycle", lifecycle, "--actor", "PO", "--phase", "feature-close-prepared",
          "--architecture-impact", "architecture-conforms", "--continuity-close-request", "evidence/close-request.json"], { cwd: fx.root, expectedStatus: 2 });
      assert.equal(json(bare).code, "CLOSE-QUALIFICATION-REQUIRED", bare.stdout);
      // The audit route (close-feature skill, Step 2): candidate Verify bound to the Critic packet (records the Critic/Verify lifecycle), registered into
      // the package, the package driven to verifying and completed for exactly HEAD, then the audit request.
      const verifyPath = `specs/${FEATURE_ID}/evidence/verify-candidate.json`;
      // The Verify evidence goes under specs/<feature>/evidence/ (w266 finding 2): the registered course reads candidate evidence only from there.
      const lifecycleVerify = step(log, `${identity.runner}: candidate verify bound to the Critic packet`, process.execPath,
        [script("verify-evidence-producer.mjs"), "--root", fx.root, "--mode", "candidate", "--critic-packet-id", packetId, "--critic-evidence-feature-id", FEATURE_ID, "--out", verifyPath], { cwd: fx.root });
      // The carry-forward from the Critic-reviewed candidate to HEAD held across the evidence, lineage and reconcile commits (w265 finding 4).
      assert.equal(lifecycleVerify.status, 0);
      assert.ok(existsSync(join(fx.root, verifyPath)), `${identity.runner}: the Critic-bound candidate Verify evidence was written`);
      // Package side, nothing committed in between (close-feature skill, Step 2): register the Verify evidence, then drive the package to
      // verifying and completed for exactly HEAD with the sanctioned plan/apply pair.
      step(log, `${identity.runner}: register the candidate Verify evidence`, process.execPath,
        [script("register-feature-package.mjs"), "--root", fx.root, "--add-verify-evidence", verifyPath], { cwd: fx.root });
      for (const nextState of ["verifying", "completed"]) {
        const planned = json(step(log, `${identity.runner}: feature-package-plan ${nextState}`, process.execPath,
          [script("pipeline-state.mjs"), "feature-package-plan", "--root", fx.root, "--manifest", MANIFEST, "--next-state", nextState], { cwd: fx.root }));
        assert.match(String(planned.planSha256), /^[a-f0-9]{64}$/u, JSON.stringify(planned).slice(0, 500));
        step(log, `${identity.runner}: feature-package-apply ${nextState}`, process.execPath,
          [script("pipeline-state.mjs"), "feature-package-apply", "--root", fx.root, "--manifest", MANIFEST, "--next-state", nextState, "--plan-sha256", planned.planSha256], { cwd: fx.root });
      }
      // The Critic/Verify lifecycle receipt the candidate Verify recorded privately (its file name is the lifecycle id), then the audit request.
      const lifecycleDir = join(fx.root, ".git", "agent-pipeline", "critic-verify-lifecycle");
      const lifecycleIds = readdirSync(lifecycleDir).filter((name) => /^[a-f0-9]{64}\.json$/u.test(name)).map((name) => name.slice(0, -5));
      assert.equal(lifecycleIds.length, 1, `${identity.runner}: exactly one Critic/Verify lifecycle receipt: ${lifecycleIds}`);
      writeJson(join(fx.root, "evidence", "audit-request.json"), { schema: "pipeline.feature-close-audit-request.v1", manifestPath: MANIFEST, coreVersion: "0.7.0",
        packs: ["pipeline-core-baseline"], criticVerifyLifecycleId: lifecycleIds[0] });
      if (criticReturn === "none") {
        // G20-39 bridge, kept (G20-41): a runner stop that issued no Source return record finalizes as caller-authored-fallback and the close gate
        // refuses it at rigor >= 1. The refusal names ONE runnable repair, the PO acknowledgement of exactly this
        // packet and candidate, recorded through the human-approval route (the fixture selects chat); then the IDENTICAL close command is admitted.
        const closeArgs = ["plan-transition", "--root", fx.root, "--lifecycle", lifecycle, "--actor", "PO", "--phase", "feature-close-prepared", "--audit-request", "evidence/audit-request.json",
          "--critic-verify-lifecycle", lifecycleIds[0], "--architecture-impact", "architecture-conforms", "--continuity-close-request", "evidence/close-request.json"];
        const refusedClose = step(log, `${identity.runner}: close without the acknowledgement`, process.execPath, [script("close-coordinator.mjs"), ...closeArgs], { cwd: fx.root, expectedStatus: 2 });
        // C68 D1 restatement (PO decision 2026-11-27, two signatures): the refusal is the typed CLOSE-CRITIC-DISPOSITION-NOT-ACCEPTED, whose repair re-renders the acceptance request instead of asking a separate acknowledgement. The
        // bridge itself stays at equal strictness: an unnamed disposition is refused, an acknowledgement of another packet does not admit it, and an acknowledgement an older run recorded for THIS packet still admits (below).
        assert.equal(json(refusedClose).code, "CLOSE-CRITIC-DISPOSITION-NOT-ACCEPTED", refusedClose.stdout);
        assert.match(refusedClose.stdout, /re-render the acceptance request/u);
        assert.doesNotMatch(refusedClose.stdout, /approve-critic-acknowledgement --by/u, "the separate acknowledgement is no longer asked");
        const wrongPacket = step(log, `${identity.runner}: acknowledgement of a packet that does not exist`, process.execPath,
          [script("pipeline-state.mjs"), "approve-critic-acknowledgement", "--by", "Fixture PO", "--critic-packet", "2".repeat(32)], { cwd: fx.root, expectedStatus: 2 });
        assert.match(wrongPacket.stderr, /refused/u);
        const stillRefused = step(log, `${identity.runner}: close after an acknowledgement of another packet`, process.execPath, [script("close-coordinator.mjs"), ...closeArgs], { cwd: fx.root, expectedStatus: 2 });
        assert.equal(json(stillRefused).code, "CLOSE-CRITIC-DISPOSITION-NOT-ACCEPTED");
        const acknowledged = step(log, `${identity.runner}: approve-critic-acknowledgement (the command the refusal named)`, process.execPath,
          [script("pipeline-state.mjs"), "approve-critic-acknowledgement", "--by", "Fixture PO", "--critic-packet", packetId], { cwd: fx.root });
        assert.match(acknowledged.stdout, /acknowledged/u);
      }
      if (catalogue) {
        const repository = inspectSignedDescriptorCustodyRepository(fx.root);
        assert.equal(initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository })).status, "initialized");
      }
      const prepared = transition("feature-close-prepared", ["--audit-request", "evidence/audit-request.json", "--critic-verify-lifecycle", lifecycleIds[0], "--architecture-impact", "architecture-conforms", "--continuity-close-request", "evidence/close-request.json"]);
      assert.equal(prepared.phase, "feature-close-prepared");
      // Without a record the acknowledgement walk ends here: the identical close command above was admitted only after it. The rest of the close
      // (identical on every route) is walked by the three issuing identities.
      if (criticReturn === "none") return;
      assert.ok(prepared.nextAction.argv.includes("--continuity-close-request"), `the returned close-feature action keeps the Continuity flag: ${JSON.stringify(prepared.nextAction.argv.slice(1))}`);
      // The State writer prints a plain sentence, not JSON.
      const closed = step(log, `${identity.runner}: close-feature (State writer action returned by the coordinator)`, prepared.nextAction.executable, prepared.nextAction.argv, { cwd: fx.root });
      assert.match(closed.stdout, /^Feature "/u, closed.stdout);
      const closedState = JSON.parse(readFileSync(statePath, "utf8"));
      assert.equal(closedState.closedFeatures.at(-1).id, FEATURE_ID);

      // 4d tracked close effects with the real digests, one final commit, then the freeze
      const emptySha = createHash("sha256").update("").digest("hex");
      writeJson(join(fx.root, "evidence", "tracked.json"), { schema: "pipeline.close-tracked-effects.v1", resultSha256: fileSha(resultPath), backlogSha256: emptySha,
        handoverSha256: emptySha, historySha256: emptySha, telemetrySha256: emptySha, retrospectiveSha256: emptySha, pipelineStateSha256: fileSha(STATE) });
      transition("tracked-close-finalized", ["--evidence", "evidence/tracked.json"]);
      // The commit hook's staged policy over the close's real output: the package the writers moved to its final state stays committable.
      git(log, fx.root, ["add", "."]);
      const stagedClose = git(log, fx.root, ["diff", "--cached", "--name-only", "--no-renames"]).split("\n").filter(Boolean);
      const stagedVerdict = evaluateStagedDevPlanPaths({ projectDir: fx.root, stagedPaths: stagedClose });
      assert.equal(stagedVerdict.ok, true, `${identity.runner}: ${JSON.stringify(stagedVerdict.findings).slice(0, 800)}`);
      const closeCommit = commit(log, fx.root, "chore: final tracked close");
      transition("candidate-frozen");
      const frozenTree = git(log, fx.root, ["rev-parse", `${closeCommit}^{tree}`]);
      assert.match(frozenTree, /^[a-f0-9]{40}$/u);

      // 4e candidate Verify, injected security observation, final Verify evidence built from the producers' own output
      step(log, `${identity.runner}: candidate verify`, process.execPath,
        [script("verify-evidence-producer.mjs"), "--root", fx.root, "--mode", "candidate", "--out", "evidence/verify-candidate.json"], { cwd: fx.root });
      const candidateVerify = JSON.parse(readFileSync(join(fx.root, "evidence", "verify-candidate.json"), "utf8"));
      assert.equal(candidateVerify.candidate.commit, closeCommit, `${identity.runner}: candidate Verify binds the frozen candidate`);
      const scan = await runSecurityScan({ rootDir: fx.root, env: scannerEnv, spawnFn: scannerSpawn, timeoutMs: 5000, assessTrustedExecutablePath: assessScannerFixture });
      assert.equal(scan.exitCode, 0, `${identity.runner}: the injected clean scanners pass the frozen candidate`);
      assert.equal(scan.verdictV2.verdict.blocking, false);
      const finalEvidence = join(startedApplied.evidenceDirectory, "final-verification.json");
      writePrivateJsonAtomic(finalEvidence, { schema: "pipeline.close-final-verification.v1", candidateOid: closeCommit, candidateTree: frozenTree,
        verifyStatus: "green", verifySha256: fileSha("evidence/verify-candidate.json"), securityStatus: "green", securitySha256: fileSha("evidence/security-latest.v2.verdict.json") });
      transition("final-verify-green", ["--evidence", finalEvidence]);
      const driven = coordinator("drive", ["--actor", "PO", "--phase", "cleanup-complete", "--apply"]);
      assert.equal(driven.status, "applied", JSON.stringify(driven).slice(0, 600));
      transition("closed-local");
      const readback = coordinator("drive", ["--actor", "PO"]);
      const rowStatus = Object.fromEntries(readback.qualityReadback.map((row) => [row.id, row.status]));
      assert.equal(rowStatus["security-scan"], "present", JSON.stringify(readback.qualityReadback));
      assert.equal(rowStatus["critic-report-file"], "present", JSON.stringify(readback.qualityReadback));

      // 5 push boundary. push-prepare's own remedy (N24): a Critic-bound push Verify is produced with --mode release plus the Critic inputs, as
      // evidence/verify-latest.json. It carries the Critic bound at the reviewed candidate across the close's own commits to the pushed commit
      // (criticCloseCommit admits the close commit; w266 finding 2 is the Verify evidence path that used to break exactly this).
      // G20-42: a local bare repository stands in for origin (no network), so the push really happens and refs/remotes/origin/main exists.
      const bareRemote = join(fx.parent, "origin.git");
      step(log, `${identity.runner}: bare remote`, "git", ["init", "-q", "--bare", "-b", "main", bareRemote]);
      git(log, fx.root, ["remote", "add", "origin", bareRemote]);
      const pushVerify = step(log, `${identity.runner}: push-boundary verify (release mode, Critic-bound)`, process.execPath,
        [script("verify-evidence-producer.mjs"), "--root", fx.root, "--mode", "release", "--critic-packet-id", packetId, "--critic-evidence-feature-id", FEATURE_ID, "--out", "evidence/verify-latest.json"], { cwd: fx.root });
      assert.equal(pushVerify.status, 0);
      const spawned = spawnSync(process.execPath, [script("push-prepare.mjs"), "--root", fx.root, "--by", "Fixture PO", "--remote", "origin", "--destination", "refs/heads/main"],
        { cwd: fx.root, env: walkEnv, encoding: "utf8", timeout: 120_000 });
      const pushPrepared = JSON.parse(spawned.stdout);
      assert.equal(pushPrepared.ready, true, JSON.stringify(pushPrepared.checks.filter((c) => c.ok !== true)).slice(0, 3000));
      // The push guard as the runner's hook runs it (a child process fed the tool call on stdin). The push gate is configured `approval: required`
      // in the fixture manifest, so a push with no recorded approval is blocked; then the approval route push-prepare printed (chat mode: the
      // fixture's pipeline.user.yaml selects chat) records the approval for exactly this commit, and the same push is admitted.
      const guardPush = (command) => spawnSync(process.execPath, [GUARD_PUSH], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
        encoding: "utf8", cwd: fx.root, env: walkEnv, timeout: 60_000 });
      const pushCommand = "git push origin HEAD:refs/heads/main";
      const before = guardPush(pushCommand);
      assert.equal(before.status, 2, `${identity.runner}: the guard blocks the push before any approval is recorded\n${before.stderr}`);
      // G20-42: the consumer release preflight refuses until its prerequisites exist, each refusal naming the one missing step and leaving no record.
      const releaseArgs = [script("release-preflight-cli.mjs"), "--root", fx.root, "--base", base, "--lifecycle", MANIFEST];
      const releasePreflight = () => spawnSync(process.execPath, releaseArgs, { cwd: fx.root, env: walkEnv, encoding: "utf8", timeout: 120_000 });
      // PO tiles 2026-11-10: the two routes with one signature after the design, each through the real generated pre-push hook and a real push to the local bare remote.
      const hookedCommit = (paths, message) => {
        git(log, fx.root, ["add", "--", ...paths]);
        git(log, fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", message, "--", ...paths]);
      };
      const hookedPush = (label, ...refspec) => step(log, `${identity.runner}: ${label}`, "git", ["-C", fx.root, "push", "-q", "origin", ...refspec]);
      const verifyBundle = (bundleDir) => JSON.parse(step(log, `${identity.runner}: audit-bundle verify`, process.execPath, [script("audit-bundle.mjs"), "verify", "--bundle", join(fx.root, bundleDir)], { cwd: fx.root }).stdout);
      if (route === "release-only") {
        assert.equal(applyInstall({ rootDir: fx.root }).status, "installed");
        const version = "v0.1.0"; const approved = git(log, fx.root, ["rev-parse", "HEAD"]);
        const released = releasePreflight();
        assert.equal(released.status, 0, `${identity.runner}: a release needs no earlier push\n${released.stdout}${released.stderr}`);
        const result = JSON.parse(released.stdout); const followUp = result.auditProofFollowUp;
        assert.equal(followUp.status, "written", released.stdout);
        const tagPushCommand = `git push origin refs/tags/${version}`;
        const approvePush = result.nextActions[1];
        assert.match(approvePush, /approve-push --by <name> --remote origin --destination refs\/heads\/main$/u, "a chat-mode release names the attributed human act of its push");
        assert.deepEqual(result.nextActions, [`git tag -a ${version} -m "version tag" ${approved}`, approvePush, pushCommand, ...followUp.commit.steps, pushCommand, tagPushCommand]);
        step(log, `${identity.runner}: annotated version tag`, "git", ["-C", fx.root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "tag", "-a", version, "-m", "version tag", approved]);
        assert.equal(guardPush(pushCommand).status, 2, `${identity.runner}: a chat-mode release approval is no human act, so it does not stand in for the push approval`);
        step(log, `${identity.runner}: approve-push (the human act a chat-mode release keeps)`, process.execPath, [script("pipeline-state.mjs"), "approve-push", "--by", "Fixture PO", "--remote", "origin", "--destination", "refs/heads/main"], { cwd: fx.root });
        const included = guardPush(pushCommand);
        assert.equal(included.status, 0, `${identity.runner}: with the attributed approval the push of the released commit is admitted\n${included.stderr}`);
        hookedPush("the approved push of the released commit", "HEAD:refs/heads/main");
        hookedCommit(followUp.paths, followUp.commit.message);
        const followed = guardPush(pushCommand);
        assert.equal(followed.status, 0, `${identity.runner}: the follow-up needs no further approval\n${followed.stderr}`);
        hookedPush("the follow-up push", "HEAD:refs/heads/main");
        const tagAllowed = guardPush(tagPushCommand);
        assert.equal(tagAllowed.status, 0, tagAllowed.stderr);
        hookedPush("the version tag push", `refs/tags/${version}`);
        assert.equal(verifyBundle(followUp.bundleDir).status, "verified");
        const list = JSON.parse(readFileSync(join(fx.root, followUp.bundleDir, "proofs", "follow-up.json"), "utf8"));
        assert.deepEqual(list.evidence.map((entry) => entry.kind).sort(), ["final-verify", "security-verdict"], JSON.stringify(list));
        assert.match(git(log, fx.root, ["ls-remote", "origin"]), /refs\/tags\/v0\.1\.0\^\{\}/u);
        return;
      }
      if (route === "branch-followup") {
        assert.equal(applyInstall({ rootDir: fx.root }).status, "installed");
        const branch = "refs/heads/feat-x"; const branchPush = `git push origin HEAD:${branch}`;
        step(log, `${identity.runner}: approve-push for the feature branch`, process.execPath, [script("pipeline-state.mjs"), "approve-push", "--by", "Fixture PO", "--remote", "origin", "--destination", branch], { cwd: fx.root });
        assert.equal(guardPush(branchPush).status, 0);
        hookedPush("the approved branch push", `HEAD:${branch}`);
        const followUpRun = () => JSON.parse(step(log, `${identity.runner}: audit-proof-followup`, process.execPath, [script("audit-proof-followup.mjs"), "--root", fx.root, "--remote", "origin", "--destination", branch], { cwd: fx.root }).stdout);
        const followUp = followUpRun();
        assert.equal(followUp.status, "written", JSON.stringify(followUp));
        hookedCommit(followUp.paths, followUp.commit.message);
        const admitted = guardPush(branchPush);
        assert.equal(admitted.status, 0, `${identity.runner}: the follow-up reaches the same branch with no further approval\n${admitted.stderr}`);
        hookedPush("the follow-up push", `HEAD:${branch}`);
        assert.equal(verifyBundle(followUp.bundleDir).status, "verified");
        const list = JSON.parse(readFileSync(join(fx.root, followUp.bundleDir, "proofs", "follow-up.json"), "utf8"));
        assert.deepEqual(list.evidence.map((entry) => entry.kind).sort(), ["final-verify", "security-verdict"], `the close's two recorded results travel, and nothing else: ${JSON.stringify(list.evidence)}`);
        assert.equal(followUpRun().status, "no-push-approval", "the follow-up commit itself carries no approval, so nothing can chain onto it");
        return;
      }
      if (catalogue) {
        // The close reached the push boundary. A chat approval stays refused in a catalogue project and names the signature route (K52).
        const refusedChat = spawnSync(process.execPath, [script("pipeline-state.mjs"), "approve-push", "--by", "Fixture PO", "--remote", "origin", "--destination", "refs/heads/main"],
          { cwd: fx.root, env: walkEnv, encoding: "utf8", timeout: 120_000 });
        assert.equal(refusedChat.status, 2, refusedChat.stdout);
        assert.match(refusedChat.stderr, /state-push-source-requester[\s\S]*--proof-request/u);
        return;
      }
      step(log, `${identity.runner}: approve-push (the line push-prepare printed)`, process.execPath,
        [script("pipeline-state.mjs"), "approve-push", "--by", "Fixture PO", "--remote", "origin", "--destination", "refs/heads/main"], { cwd: fx.root });
      const admitted5 = guardPush(pushCommand);
      assert.equal(admitted5.status, 0, `${identity.runner}: the guard admits the push of the final candidate\n${admitted5.stderr}`);
      const elsewhere = guardPush("git push origin HEAD:refs/heads/other");
      assert.equal(elsewhere.status, 2, `${identity.runner}: the approval is bound to its destination\n${elsewhere.stderr}`);

      // 5b the approved push really happens (the local bare repository is origin), which creates refs/remotes/origin/main: the published channel.
      step(log, `${identity.runner}: the approved push`, "git", ["-C", fx.root, "push", "-q", "origin", "HEAD:refs/heads/main"]);

      // 6 consumer release (G20-42, PO decision 2026-11-07: a release is a version tag). w266 finding 3 measured that the release preflight was the
      // Pipeline's own publication gate and refused a consumer with RPC-INPUT; the consumer mode of the same route is decided from the project's
      // shape (no Pipeline plugin manifests) and is `ready` only for a closed, pushed, approved, Critic-carried, Verify-green candidate.
      const tag = "v0.1.0";
      step(log, `${identity.runner}: annotated version tag`, "git", ["-C", fx.root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "tag", "-a", tag, "-m", "version tag"]);
      const tagPush = `git push origin refs/tags/${tag}`;
      const tagBefore = guardPush(tagPush);
      assert.equal(tagBefore.status, 2, `${identity.runner}: the guard refuses the release tag before the release approval\n${tagBefore.stderr}`);
      assert.match(tagBefore.stderr, /release-preflight-cli\.mjs/u, `${identity.runner}: the refusal names the release command\n${tagBefore.stderr}`);
      const released = releasePreflight();
      assert.equal(released.status, 0, `${identity.runner}: ${released.stdout}${released.stderr}`);
      const releaseResult = JSON.parse(released.stdout);
      assert.equal(releaseResult.status, "ready", released.stdout);
      assert.equal(releaseResult.tag, tag);
      // C20E-AP (AC-108), QG-04 restated in place: this walk closed an audit bundle, so the ready release now also adds the approval record of the approved commit
      // to it (new files only; this fixture is chat mode, so an ATTRIBUTION record and no proof file) and the printed next actions become: the tag, the commit step
      // of exactly those files, the push of that one evidence-only commit, then the tag push. They used to be the tag and its push alone.
      const approvedCommit = git(log, fx.root, ["rev-parse", "HEAD"]);
      const followUp = releaseResult.auditProofFollowUp;
      assert.equal(followUp.status, "written", released.stdout);
      assert.deepEqual(followUp.paths.filter((path) => !/proofs\/[0-9]{3}-(?:final-verify|security-verdict)\.json$/u.test(path)), [`${followUp.bundleDir}/proofs/follow-up.json`], `${identity.runner}: a chat-mode approval is an attribution record, never a proof file; next to it only the final records travel`);
      assert.deepEqual(releaseResult.nextActions, [`git tag -a ${tag} -m "version tag" ${approvedCommit}`, ...followUp.commit.steps, pushCommand, `git push origin refs/tags/${tag}`]);
      const bundleVerify = () => JSON.parse(step(log, `${identity.runner}: audit-bundle verify`, process.execPath, [script("audit-bundle.mjs"), "verify", "--bundle", join(fx.root, followUp.bundleDir)], { cwd: fx.root }).stdout);
      const followUpList = JSON.parse(readFileSync(join(fx.root, followUp.bundleDir, "proofs", "follow-up.json"), "utf8"));
      assert.ok(followUpList.attributions.some((entry) => entry.kind === "release-preflight"), "the release approval is carried as an attribution record");
      assert.equal(followUpList.approvedCommit, approvedCommit);
      assert.equal(bundleVerify().status, "verified", `${identity.runner}: the bundle verifies with the follow-up file present`);
      const commitFollowUp = (extra = []) => {
        git(log, fx.root, ["add", "--", ...followUp.paths, ...extra]);
        git(log, fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", followUp.commit.message, ...(extra.length === 0 ? ["--", ...followUp.paths] : [])]);
      };
      // a follow-up commit that ALSO touches another path is not the evidence-only commit: the full gate refuses it (a raw main push has no approval for it)
      writeFileSync(join(fx.root, "stray.txt"), "not evidence\n");
      commitFollowUp(["stray.txt"]);
      assert.equal(guardPush(pushCommand).status, 2, `${identity.runner}: a follow-up commit that touches any other path falls through to the full gate`);
      git(log, fx.root, ["reset", "-q", "--soft", "HEAD~1"]); git(log, fx.root, ["reset", "-q", "--", "stray.txt"]); rmSync(join(fx.root, "stray.txt"));
      commitFollowUp();
      const admittedFollowUp = guardPush(pushCommand);
      assert.equal(admittedFollowUp.status, 0, `${identity.runner}: the one evidence-only follow-up commit is pushed without a second approval\n${admittedFollowUp.stderr}`);
      step(log, `${identity.runner}: the follow-up push`, "git", ["-C", fx.root, "push", "-q", "origin", "HEAD:refs/heads/main"]);
      assert.equal(bundleVerify().status, "verified", `${identity.runner}: the bundle verifies after the follow-up commit`);
      // C20E-AP, restated in place: HEAD has moved to the evidence-only follow-up commit by now; the record still binds the commit that was approved (read above).
      assert.equal(JSON.parse(readFileSync(join(fx.root, "evidence", "release-preflight.json"), "utf8")).candidate.commit, approvedCommit);
      const tagAdmitted = guardPush(tagPush);
      assert.equal(tagAdmitted.status, 0, `${identity.runner}: the guard admits exactly the approved version tag\n${tagAdmitted.stderr}`);
      step(log, `${identity.runner}: another annotated tag`, "git", ["-C", fx.root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "tag", "-a", "v9.9.9", "-m", "version tag"]);
      const otherTag = guardPush("git push origin refs/tags/v9.9.9");
      assert.equal(otherTag.status, 2, `${identity.runner}: any other release tag stays refused\n${otherTag.stderr}`);
      step(log, `${identity.runner}: the version tag push`, "git", ["-C", fx.root, "push", "-q", "origin", `refs/tags/${tag}`]);
      assert.match(git(log, fx.root, ["ls-remote", "--tags", "origin"]), /refs\/tags\/v0\.1\.0\^\{\}/u, `${identity.runner}: the tag reached the remote`);
    } finally {
      rmSync(fx.parent, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

test("G20-35: the close path from implementation to release preflight is walked end to end on every runner identity", { timeout: 600_000 }, async () => {
  for (const walk of WALKS) await walkTheClosePath(walk);
});

test("PO tile 2026-11-10: a release with no earlier push includes it, and tag, push, follow-up and tag push go through the real pre-push hook", { timeout: 600_000 }, async () => {
  await walkTheClosePath({ identity: RUNNER_IDENTITIES[0], criticReturn: "stop-hook", route: "release-only" });
});

test("PO tile 2026-11-10: a push to a feature branch is followed by the one evidence commit with the proof and the final records, through the real pre-push hook", { timeout: 600_000 }, async () => {
  await walkTheClosePath({ identity: RUNNER_IDENTITIES[0], criticReturn: "stop-hook", route: "branch-followup" });
});

test("C22 CGF-04: the one-shot close CLI walks the whole close on the real fixture: its stops, the acceptance question, the commits the close asks for, and the resume", { timeout: 600_000 }, async () => {
  await walkTheClosePath({ identity: RUNNER_IDENTITIES[0], criticReturn: "stop-hook", oneShot: true });
});

test("C28e (Antigravity test run): a one-shot close without a prior export exports the Critic round itself in its close commit, and the push-evidence command it prints runs green", { timeout: 600_000 }, async () => {
  await walkTheClosePath({ identity: RUNNER_IDENTITIES[0], criticReturn: "stop-hook", oneShot: true, selfExport: true });
});

test("C28 AC-108: a declined acceptance returns the feature to a correction round: a non-yes answer records nothing, the decline retires the bound Result, and the second close binds a Result again, asks again for the new candidate, and closes on a yes", { timeout: 900_000 }, async () => {
  await walkTheClosePath({ identity: RUNNER_IDENTITIES[0], criticReturn: "stop-hook", oneShot: true, decline: true });
});

test("C28 AC-108: the same declined-acceptance chain in a project with a session-authority catalogue runs the State entry on the owner route and reuses the Close lifecycle the one-shot opened", { timeout: 900_000 }, async () => {
  await walkTheClosePath({ identity: RUNNER_IDENTITIES[0], criticReturn: "stop-hook", oneShot: true, catalogue: true, decline: true });
});

test("C23 F25: in a project with a catalogue from the start the one-shot close binds the Result on the owner route and closes without a detour", { timeout: 600_000 }, async () => {
  await walkTheClosePath({ identity: RUNNER_IDENTITIES[0], criticReturn: "stop-hook", oneShot: true, catalogue: true });
});

test("C95-3: explicit --no-auto-commit keeps commit-required -> manual commit + post-close-note.md -> --resume-lifecycle-id -> closed-local", { timeout: 600_000 }, async () => {
  await walkTheClosePath({ identity: RUNNER_IDENTITIES[0], criticReturn: "stop-hook", oneShot: true, noAutoCommit: true });
});

// C28e (Claude test run, PO 2026-11-13; updated C105-S4/S5): the real approve -> materialize -> set-phase route, then every planned surface written and
// committed: a second implementation entry (the one a re-approved design asks for) evaluates class 9 profile-drift deterministically
// against the materialized design-materialization.json targets and passes with authorityMode 'approved-design-package'.
test("C28e (Claude test run): a design-package project re-enters implementation after every planned surface is written; class 9 passes, not blocking", { timeout: 300_000 }, async () => {
  const fx = consumerFixture([], RUNNER_IDENTITIES[0]);
  walkEnv = runnerEnv(RUNNER_IDENTITIES[0].runner, fx.root);
  try {
    fx.write("src/index.mjs", "export const ready = true;\n");
    fx.write("tests/unit.test.mjs", "import { ready } from \"../src/index.mjs\";\nif (ready !== true) throw new Error(\"not ready\");\n");
    fx.gitOk("add", "--", "src/index.mjs", "tests/unit.test.mjs");
    fx.gitOk("commit", "-q", "-m", "implementation surfaces");
    const { evaluateArchitectureFitness } = await import("./architecture-fitness.mjs");
    const { architectureFitnessAuthorityVerdict } = await import("../lib/guard/entry-gates.mjs");
    const { PIPELINE_STATE_SCRIPT } = await import("../lib/guard/constants.mjs");
    const seen = [];
    const verdict = architectureFitnessAuthorityVerdict(fx.root, `node '${PIPELINE_STATE_SCRIPT}' set-phase --phase implementation`,
      { evaluateArchitectureFitnessFn: (input) => { const result = evaluateArchitectureFitness(input); seen.push(result); return result; } });
    assert.equal(seen.length, 1, "the guard evaluated planning fitness once");
    const class9 = seen[0].outcomes.find((outcome) => outcome.classId === 9);
    assert.equal(class9.outcome, "pass", JSON.stringify(class9));
    assert.equal(class9.evidence?.authorityMode, "approved-design-package", "the measured class 9 names the approved design package as its authority mode");
    assert.deepEqual(seen[0].outcomes.filter((outcome) => outcome.classId !== 9 && outcome.classId !== 10 && outcome.outcome !== "pass").map((outcome) => outcome.propertyId), [],
      "every other blocking class passes with all planned surfaces written");
    assert.equal(verdict, null, verdict === null ? "" : verdict.stderr);
  } finally {
    rmSync(fx.parent, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("AC-264: closedFeatureArtifactDenial blocks any file under a closed feature's evidence directory", () => {
  const state = {
    closedFeatures: [
      { id: "feat-alpha", planPath: "specs/feat-alpha/prd.md" },
      { id: "feat-legacy", planPath: "specs/custom-legacy/prd.md" },
    ],
  };
  for (const relPath of [
    "specs/feat-alpha/evidence/fake-passed.json",
    "specs/feat-alpha/evidence/critic/fake.json",
    "specs/custom-legacy/evidence/nested/fake.txt",
  ]) {
    const denial = closedFeatureArtifactDenial(relPath, state);
    assert.equal(typeof denial, "string", `${relPath} must be denied`);
    assert.match(denial, /GUARD-CLOSED-FEATURE-ARTIFACT/u);
    assert.match(denial, /evidence files/u);
  }
  assert.equal(closedFeatureArtifactDenial("specs/feat-beta/evidence/ok.json", state), null);
});

test("AC-264: sanctionedPipelineStateArgs admits order-free approve-plan flags and refuses invalid spellings", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c85-w3b-approve-")));
  try {
    mkdirSync(join(root, "scratch"), { recursive: true });
    const designReq = `scratch/design-approval-request-${"a".repeat(64)}.json`;
    const workflowReq = `scratch/design-workflow-approval-request-${"b".repeat(64)}.json`;
    const miniReq = `scratch/mini-plan-approval-request-${"c".repeat(64)}.json`;
    for (const rel of [designReq, workflowReq, miniReq]) writeFileSync(join(root, rel), "{}\n");

    for (const argv of [
      ["approve-plan", "--by", "Alice", "--design-approval-request", designReq],
      ["approve-plan", "--design-approval-request", designReq, "--by", "Alice"],
      ["approve-plan", "--design-approval-request", designReq],
      ["approve-plan", "--by", "Alice", "--design-workflow-approval-request", workflowReq],
      ["approve-plan", "--design-workflow-approval-request", workflowReq, "--by", "Alice"],
    ]) {
      assert.equal(sanctionedPipelineStateArgs(argv, root), true, `expected admit: ${argv.join(" ")}`);
    }

    for (const argv of [
      ["approve-plan", "--design-workflow-approval-request", workflowReq],
      ["approve-plan", "--by", "Alice", "--mini-plan-approval-request", miniReq],
      ["approve-plan", "--mini-plan-approval-request", miniReq, "--by", "Alice"],
      ["approve-plan", "--by", "--extra", "--design-approval-request", designReq],
      ["approve-plan", "--design-approval-request", designReq, "--by", "--extra"],
      ["approve-plan", "--by", "Alice", "--design-workflow-approval-request", `scratch/design-workflow-approval-request-${"d".repeat(64)}.json`],
      ["approve-plan", "--design-workflow-approval-request", `scratch/design-workflow-approval-request-${"d".repeat(64)}.json`, "--by", "Alice"],
      ["approve-plan", "--by", "Alice", "--by", "Bob"],
      ["approve-plan", "--design-approval-request", designReq, "--design-approval-request", designReq],
      ["approve-plan", "--design-approval-request", designReq, "--by", "Alice", "--root", root],
      ["approve-plan", "--design-approval-request", designReq, "--by", "Alice", "--unknown", "yes"],
      ["approve-plan", "--design-approval-request", `scratch/../${designReq}`, "--by", "Alice"],
    ]) {
      assert.equal(sanctionedPipelineStateArgs(argv, root), false, `expected refuse: ${argv.join(" ")}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("AC-264 C86-W4: sanctionedModelRoleBootstrapArgs admits optional trailing --non-interactive and refuses misplaced or duplicate forms", () => {
  const root = "/tmp/c86-w4-model-role-root";
  for (const argv of [
    ["--repo-root", root, "--runner", "antigravity"],
    ["--repo-root", root, "--runner", "antigravity", "--non-interactive"],
    ["--repo-root", root, "--runner", "claude", "--non-interactive"],
    ["--repo-root", root, "--runner", "codex", "--non-interactive"],
    ["--repo-root", root, "--runner", "antigravity", "--host-session-id", "sess-1234"],
    ["--repo-root", root, "--runner", "antigravity", "--host-session-id", "sess-1234", "--non-interactive"],
  ]) {
    assert.equal(sanctionedModelRoleBootstrapArgs(argv, root), true, `expected admit: ${argv.join(" ")}`);
  }

  for (const argv of [
    ["--repo-root", root, "--runner", "antigravity", "--non-interactive", "--non-interactive"],
    ["--repo-root", root, "--runner", "antigravity", "--host-session-id", "sess-1234", "--non-interactive", "--non-interactive"],
    ["--repo-root", root, "--runner", "antigravity", "--non-interactive", "--host-session-id", "sess-1234"],
    ["--non-interactive", "--repo-root", root, "--runner", "antigravity"],
    ["--repo-root", "--non-interactive", "--runner", "antigravity"],
    ["--repo-root", root, "--runner", "antigravity", "--host-session-id", "--non-interactive"],
    ["--repo-root", root, "--runner", "antigravity", "--host-session-id", "--non-interactive", "--non-interactive"],
    ["--repo-root", root, "--runner", "bogus", "--non-interactive"],
    ["--repo-root", "/tmp/other-root", "--runner", "antigravity", "--non-interactive"],
  ]) {
    assert.equal(sanctionedModelRoleBootstrapArgs(argv, root), false, `expected refuse: ${argv.join(" ")}`);
  }
});

test("AC-264 C86-W4: read-only architecture-boundary-check.mjs is admitted during bootstrap-binding-required while writers and foreign roots stay refused", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "c86-w4-bbr-")));
  const project = join(base, "project");
  const foreign = join(base, "foreign");
  const home = join(base, "home");
  const common = join(base, "common");
  try {
    for (const dir of [join(project, ".claude"), join(project, "specs", "f"), foreign, home, common]) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(join(project, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(project, "specs", "f", "prd.md"), "# PRD\n");
    const dependencies = {
      projectDir: project,
      homedirFn: () => home,
      resolveGitCommonDirFn: () => common,
      observeGovernanceScopeFn: () => ({ requiresEnforcement: true }),
      resolveRebaseAuthorityFn: () => null,
      inspectProjectOnboardingV3Fn: () => ({ status: "ready", lifecycleStatus: "bootstrap-binding-required" }),
      requireProjectOnboardingReadyFn: () => {
        throw new ProjectOnboardingReadyError("PORG-NOT-READY", "synthetic bootstrap-binding-required", {
          intent: "session",
          lifecycleStatus: "bootstrap-binding-required",
        });
      },
      consumeHumanGuardOverrideFn: () => ({ status: "absent" }),
      recordHumanGuardDenialFn: () => ({ status: "unavailable" }),
      readHumanApprovalModeFn: () => ({ mode: "signature" }),
    };
    const boundaryCheck = script("architecture-boundary-check.mjs");
    for (const command of [
      `node ${boundaryCheck} --root ${project} --preview-prd specs/f/prd.md`,
      `node ${boundaryCheck} --root ${project}`,
      `node ${boundaryCheck} --root ${project} --json`,
    ]) {
      assert.deepEqual(
        evaluateLifecycleReadyGuard({ tool_name: "Bash", cwd: project, tool_input: { command } }, dependencies),
        { exitCode: 0, stderr: "" },
        `expected admit: ${command}`,
      );
    }
    for (const command of [
      `node ${boundaryCheck} --root ${project} --write-policy`,
      `node ${boundaryCheck} --root ${project} --record-contract-bypass-baseline`,
      `node ${boundaryCheck} --root ${foreign} --preview-prd specs/f/prd.md`,
      `node ${boundaryCheck} --root ${project} --preview-prd ../outside.md`,
    ]) {
      const res = evaluateLifecycleReadyGuard({ tool_name: "Bash", cwd: project, tool_input: { command } }, dependencies);
      assert.equal(res.exitCode, 2, `expected refuse: ${command}\n${res.stderr}`);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("AC-264 C86-W4: antigravity-pretool-guard emits exactly one Human override available for this exact action block when editing pipeline.user.yaml", () => {
  const root = mkdtempSync(join(tmpdir(), "c86-w4-agy-dedup-"));
  const home = join(root, "fixture-home");
  mkdirSync(home, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE: home };
  const onboardingScript = script("project-onboarding-v3.mjs");
  const adapter = join(SCRIPTS, "..", "hooks", "antigravity-pretool-guard.mjs");
  const invoke = (...args) => {
    const result = spawnSync(process.execPath, [onboardingScript, ...args], { cwd: root, env, encoding: "utf8", shell: false });
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    return JSON.parse(result.stdout);
  };
  const follow = (result, name) => {
    assert.equal(result.nextAction?.argv?.[1], name, JSON.stringify(result));
    return invoke(...result.nextAction.argv.slice(1));
  };
  const collect = (result, values, material = null) => {
    assert.equal(result.nextAction?.kind, "collect-input", JSON.stringify(result));
    const argv = result.nextAction.applyAction.argv.map((value) => values[value] ?? value);
    const index = argv.indexOf("--text-file");
    if (material !== null && index >= 0) {
      const path = join(root, argv[index + 1]);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, material);
    }
    return invoke(...argv.slice(1));
  };
  try {
    follow(invoke("plan", "--root", root, "--runner", "antigravity"), "apply-portable-seed");
    const initialized = spawnSync(process.execPath, [script("onboarding-init.mjs"), "--root", root, "--runner", "antigravity", "--git-author-name", "Test Fixture", "--git-author-email", "fixture@example.invalid", "--human-approval", "chat", "--advisor-export-consent", "declined", "--language", "en"], { cwd: root, env, encoding: "utf8", shell: false });
    assert.equal(initialized.status, 0, `${initialized.stderr}\n${initialized.stdout}`);
    for (const args of [["config", "user.name", "Test Fixture"], ["config", "user.email", "fixture@example.invalid"], ["add", "pipeline.user.yaml"], ["commit", "-m", "test fixture policy", "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]]) {
      const gitRes = spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
      assert.equal(gitRes.status, 0, gitRes.stderr);
    }
    const barrier = readRestartBarrier({ rootDir: root });
    if (barrier.status === "present") {
      const issued = issueLaunchTicket({ rootDir: root, barrierSha256: barrier.rawSha256 });
      consumeRuntimeReadback({ rootDir: root, ticketId: issued.ticketId, token: issued.token, receipt: { schema: "pipeline.codex-project-runtime-readback.v1", barrierSha256: barrier.rawSha256, repositoryFingerprint: barrier.barrier.repositoryFingerprint, sourceSha256: barrier.barrier.sourceSha256, runtimeTargetsSha256: barrier.barrier.runtimeTargetsSha256, readerGenerationSha256: sha256("test-agy-readback"), effectiveConfigSha256: sha256("test-agy-config"), validatedAgentsSha256: sha256("test-agy-agents"), ticketId: issued.ticketId, observedAtEpochMs: Date.now() } });
    }
    collect(invoke("inspect", "--root", root, "--runner", "antigravity"), { "<PO_INTAKE_GIT_AUTHOR_NAME>": "Test Fixture", "<PO_INTAKE_GIT_AUTHOR_EMAIL>": "fixture@example.invalid", "<PO_INTAKE_LANGUAGE>": "en", "<PO_INTAKE_PROFILE>": "mini" }, "AGY test fixture material.\n");
    collect(invoke("inspect", "--root", root, "--runner", "antigravity"), { "<PO_INTAKE_DESIGN_ANSWERS_JSON>": JSON.stringify([{ question: "Scope?", answer: "AGY fixture." }]) });
    const generated = follow(invoke("inspect", "--root", root, "--runner", "antigravity"), "intake-generate-plan");
    invoke("intake-generate-apply", "--root", root, "--plan-sha256", generated.planSha256, "--activate", "--runner", "antigravity");
    const prdFile = join(root, generated.targets.prd.path);
    const language = readFileSync(prdFile, "utf8").match(/^<!-- po-language: ([a-z]{2}) -->/u)[1];
    writeFileSync(join(root, generated.targets.spec.path), "# Completed AGY fixture specification\n\n## Acceptance criteria\n- AC-01: WHEN the AGY adapter fixture is acknowledged, the system SHALL bind its exact final document bytes.\n");
    writeFileSync(prdFile, `<!-- po-language: ${language} -->\n<!-- technical-spec-sha256: ${generated.targets.spec.afterSha256} -->\n# Completed AGY fixture design\n\n## Goal\nExercise override deduplication.\n\n## Scope\nFixture only.\n\n## Acceptance\nObservable outcome.\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(ARCHITECTURE)}\n\`\`\`\n`);
    const markerPlan = invoke("intake-spec-marker-plan", "--root", root, "--runner", "antigravity");
    invoke("intake-spec-marker-apply", "--root", root, "--plan-sha256", markerPlan.planSha256, "--activate", "--runner", "antigravity");
    follow(invoke("inspect", "--root", root, "--runner", "antigravity"), "bootstrap-acknowledge-chat-apply");
    const bind = follow(invoke("inspect", "--root", root, "--runner", "antigravity"), "bootstrap-bind-plan");
    follow(bind, "bootstrap-bind-apply");
    const permissionsDrift = invoke("inspect", "--root", root, "--runner", "antigravity");
    if (permissionsDrift.status === "projection-drift") {
      const permissionsApplied = spawnSync(permissionsDrift.nextAction.executable, permissionsDrift.nextAction.argv, { cwd: root, env, encoding: "utf8", shell: false });
      assert.equal(permissionsApplied.status, 0, `${permissionsApplied.stderr}\n${permissionsApplied.stdout}`);
    }
    const inputPath = join(root, "hook-input.json");
    writeFileSync(inputPath, JSON.stringify({
      workspacePaths: [root],
      toolCall: {
        name: "replace_file_content",
        args: { TargetFile: join(root, "pipeline.user.yaml"), TargetContent: "chat", ReplacementContent: "signature" },
      },
    }));
    const inputFd = openSync(inputPath, "r");
    let hookRes;
    try {
      hookRes = spawnSync(process.execPath, [adapter], {
        cwd: root,
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
        encoding: "utf8",
        stdio: [inputFd, "pipe", "pipe"],
        timeout: 8_000,
      });
    } finally {
      closeSync(inputFd);
    }
    const res = hookRes.status === 2
      ? { decision: "deny", reason: hookRes.stderr }
      : (() => {
        assert.equal(hookRes.status, 0, `${hookRes.stdout}\n${hookRes.stderr}`);
        return JSON.parse(hookRes.stdout.trim());
      })();
    assert.equal(res.decision, "deny", JSON.stringify(res));
    assert.match(res.reason, /guard-gate-strength|Rule ID: GS-1\b/u);
    const actionMatches = res.reason.match(/Human override available for this exact action/gu) ?? [];
    assert.equal(actionMatches.length, 1, `expected exactly 1 Antigravity override block, got ${actionMatches.length}:\n${res.reason}`);
    assert.doesNotMatch(res.reason, /Human override available for this exact edit/u, `duplicate child override footer leaked:\n${res.reason}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
