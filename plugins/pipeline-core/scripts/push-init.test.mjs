#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Regression suite for push-init.mjs (NVA-V4-PUSHDRIVER).
 *
 * Fixtures live under temporary directories (`scratch/push-init-*`), never against the real
 * repository state, EXCEPT the one test explicitly marked "real repo" below -- mirroring
 * push-prepare.test.mjs's own D3 exception: it runs check-doc-reconciliation.mjs for real,
 * as a real subprocess, against this repository's own real HEAD, to prove the one genuinely
 * spawned step actually runs end to end rather than merely being spelled correctly.
 *
 * `satisfiabilityDeps`/`prepareDeps` mirror push-prepare.test.mjs's own `readyDeps()` idiom
 * exactly (mocked git/filesystem/PO-approval-directory reads), so "all preconditions met"
 * never needs a real Git working tree with real evidence files or a real PO approval
 * directory.
 *
 * Run: node --test plugins/pipeline-core/scripts/push-init.test.mjs
 */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { criticalActionSha256, criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { createPoApprovalIntent } from "../lib/po-approval-proof.mjs";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildPushInitArgv, buildReconciliationArgv, driveCheckpointPushInit, drivePushInit, main, parseArgs, RECONCILIATION_SCRIPT_RELATIVE_PATH, usage } from "./push-init.mjs";
import { observeCurrentPlanApprovalForCalibration, readState, run as pipelineStateRun } from "./pipeline-state.mjs";
import { compileDecisionSummary } from "./architecture-baseline.mjs";
import { checkVerifyContractConfigured } from "./push-gate-satisfiability.mjs";
import { verifyEvidenceFixture } from "../lib/verify-selection-fixture.mjs";
import { fixtureGit } from "./architecture-adoption-test-fixture.mjs";
import { initialGreenfieldAgentEntryTarget, initialGreenfieldMapTargets } from "../lib/architecture-map-scaffold.mjs";
import { createDesignReviewReceipt } from "../lib/design-review-receipt.mjs";
import { PROOF_WAIT_MAX_WINDOWS } from "../lib/signed-proof-wait.mjs";
import { validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import { NEUTRAL_MANIFEST } from "../lib/project-authority.mjs";
import { derivePlanLifecycle } from "../lib/plan-spec-state-v2.mjs";
import * as po from "../lib/po-gate-authority.mjs";
import { hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { createWindowsOwnedAuthorityDirectory, createWindowsOwnedAuthorityExclusiveFile } from "../lib/windows-owned-authority-backend.mjs";
import { chmodSync, existsSync } from "node:fs";
import { renderImpl, renderShim } from "./pre-push-hook-install.mjs";
import { writeCriticalApproval } from "../lib/critical-action-authorization.mjs";
import { canonicalJson as packetCanonicalJson } from "./critic-packet-preflight.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SCRATCH = join(REPO_ROOT, "scratch");
mkdirSync(SCRATCH, { recursive: true });
const FIXTURE_DIR = mkdtempSync(join(SCRATCH, "push-init-"));
after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));

const HEAD = "1a757618133eb27b62f1e427b2fb55895da42d85";

// ---------------------------------------------------------------------------
// parseArgs
// ---------------------------------------------------------------------------

test("parseArgs: accepts a well-formed --root/--by/--remote/--destination, --base optional", () => {
  const full = parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/main"]);
  assert.equal(full.error, undefined);
  assert.equal(full.base, undefined);
  const withBase = parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/main", "--base", "HEAD~1"]);
  assert.equal(withBase.base, "HEAD~1");
});

test("parseArgs: refuses a missing required flag", () => {
  assert.ok(parseArgs(["--by", "t", "--remote", "origin", "--destination", "refs/heads/main"]).error);
  assert.ok(parseArgs(["--root", "/x", "--remote", "origin", "--destination", "refs/heads/main"]).error);
});

test("parseArgs: refuses an unknown argument and a flag with no value", () => {
  assert.ok(parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/main", "--nope", "x"]).error);
  assert.ok(parseArgs(["--root", "/x", "--by"]).error);
});

test("parseArgs: accepts the explicit checkpoint selector without weakening the ordinary path", () => {
  const parsed = parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/checkpoint", "--checkpoint"]);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.checkpoint, true);
});

// ---------------------------------------------------------------------------
// buildPushInitArgv / buildReconciliationArgv -- shape sanity (guard-admission is proven
// against these same functions in guard-lifecycle-ready.test.mjs, NVA-V4-PUSHDRIVER)
// ---------------------------------------------------------------------------

test("buildPushInitArgv: preserves every optional reconciliation selector in a retry", () => {
  const withoutBase = buildPushInitArgv({ root: "/x", by: "t", remote: "origin", destination: "refs/heads/main" });
  assert.equal(withoutBase.includes("--base"), false);
  const withSelectors = buildPushInitArgv({
    root: "/x", by: "t", remote: "origin", destination: "refs/heads/main",
    base: "HEAD~1", candidate: "candidate-S", recordRef: "record-R",
  });
  assert.deepEqual(withSelectors.slice(-6), ["--base", "HEAD~1", "--candidate", "candidate-S", "--record-ref", "record-R"]);
});

test("driveCheckpointPushInit: accepts only the configured exact feature source/destination with clean candidate and intent", () => {
  const run = (_command, argv) => {
    const last = argv.at(-1);
    if (argv.includes("symbolic-ref")) return { status: 0, stdout: "refs/heads/feat/checkpoint\n" };
    if (argv.includes("status")) return { status: 0, stdout: "" };
    if (last === "HEAD") return { status: 0, stdout: "remote backup before refactor\n" };
    throw new Error(`unexpected argv: ${JSON.stringify(argv)}`);
  };
  const load = () => ({
    status: "ok",
    manifest: {
      gates: { push: { mode: "blocking", type: "human", approval: "required" } },
      pushDestinationPolicy: { schema: "pipeline.push-destination-policy.v1", checkpointNamespace: "refs/heads/feat/" },
    },
  });
  const waiverFor = () => ({ waived: true, code: null });
  const ready = driveCheckpointPushInit({ rootDir: "/fixture", by: "tester", remote: "origin", destination: "refs/heads/feat/checkpoint", run, load, waiverFor });
  assert.equal(ready.outcome, "checkpoint-ready", JSON.stringify(ready));
  assert.equal(ready.gitPushLine, "git -C /fixture push origin refs/heads/feat/checkpoint:refs/heads/feat/checkpoint");
  const quotedRoot = driveCheckpointPushInit({ rootDir: "/fixture with space", by: "tester", remote: "origin", destination: "refs/heads/feat/checkpoint", run, load, waiverFor });
  assert.equal(quotedRoot.outcome, "checkpoint-ready", JSON.stringify(quotedRoot));
  assert.equal(quotedRoot.gitPushLine, "git -C '/fixture with space' push origin refs/heads/feat/checkpoint:refs/heads/feat/checkpoint");
  const protectedDestination = driveCheckpointPushInit({ rootDir: "/fixture", by: "tester", remote: "origin", destination: "refs/heads/main", run, load, waiverFor });
  assert.equal(protectedDestination.outcome, "precondition-unmet");
  assert.equal(protectedDestination.checks.find((check) => check.id === "checkpoint-destination").ok, false);
});

test("driveCheckpointPushInit: absent or off push gate fails closed", () => {
  const run = (_command, argv) => {
    if (argv.includes("symbolic-ref")) return { status: 0, stdout: "refs/heads/feat/checkpoint\n" };
    if (argv.includes("status")) return { status: 0, stdout: "" };
    return { status: 0, stdout: "remote backup\n" };
  };
  const policy = { schema: "pipeline.push-destination-policy.v1", checkpointNamespace: "refs/heads/feat/" };
  for (const manifest of [
    { pushDestinationPolicy: policy },
    { gates: { push: { mode: "off", type: "human", approval: "required" } }, pushDestinationPolicy: policy },
  ]) {
    const result = driveCheckpointPushInit({ rootDir: "/fixture", by: "tester", remote: "origin", destination: "refs/heads/feat/checkpoint", run, load: () => ({ status: "ok", manifest }) });
    assert.equal(result.outcome, "precondition-unmet");
    assert.equal(result.checks.find((check) => check.id === "checkpoint-push-gate").ok, false);
  }
});

test("driveCheckpointPushInit: unsafe command inputs never reach checkpoint-ready", () => {
  const run = (_command, argv) => {
    if (argv.includes("symbolic-ref")) return { status: 0, stdout: "refs/heads/feat/checkpoint\n" };
    if (argv.includes("status")) return { status: 0, stdout: "" };
    return { status: 0, stdout: "remote backup\n" };
  };
  const load = () => ({ status: "ok", manifest: { gates: { push: { mode: "blocking", type: "human", approval: "required" } }, pushDestinationPolicy: { schema: "pipeline.push-destination-policy.v1", checkpointNamespace: "refs/heads/feat/" } } });
  for (const [remote, destination] of [["origin;touch", "refs/heads/feat/checkpoint"], ["origin", "refs/heads/feat/checkpoint with-space"], ["origin", "refs/heads/feat/"]]) {
    const result = driveCheckpointPushInit({ rootDir: "/fixture", by: "tester", remote, destination, run, load });
    assert.notEqual(result.outcome, "checkpoint-ready");
    assert.equal(Object.hasOwn(result, "gitPushLine"), false);
  }
});

test("buildReconciliationArgv: candidate and record-ref are explicit caller inputs, never invented (NVA-B-PUSHINIT-1)", () => {
  const withoutRecordRef = buildReconciliationArgv({ scriptPath: "/x/check-doc-reconciliation.mjs", base: "HEAD~1", candidate: "abc123", root: "/proj" });
  assert.deepEqual(withoutRecordRef, ["/x/check-doc-reconciliation.mjs", "--base", "HEAD~1", "--candidate", "abc123", "--root", "/proj"]);
  const withRecordRef = buildReconciliationArgv({ scriptPath: "/x/check-doc-reconciliation.mjs", base: "HEAD~1", candidate: "abc123", root: "/proj", recordRef: "HEAD" });
  assert.deepEqual(withRecordRef, ["/x/check-doc-reconciliation.mjs", "--base", "HEAD~1", "--candidate", "abc123", "--root", "/proj", "--record-ref", "HEAD"]);
});

// ---------------------------------------------------------------------------
// drivePushInit -- deps fixtures (mirrors push-prepare.test.mjs's readyDeps())
// ---------------------------------------------------------------------------

function satisfiabilityDepsAllGreen(overrides = {}) {
  return {
    resolveHeadCommit: () => HEAD,
    exists: (path) => path.endsWith("push-threat-model.md") || path.endsWith("trust-policy.json"),
    readFile: (path) => {
      if (path.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "k", publicKeySha256: "a".repeat(64), humanName: "Tester" });
      if (path.endsWith("verify-latest.json")) return JSON.stringify(verifyEvidenceFixture(HEAD));
      if (path === "/fake/calibration.json") return JSON.stringify({ verify: "node harness/scripts/verify.mjs" });
      throw new Error(`unexpected read: ${path}`);
    },
    resolveAuthorityArtifactPath: () => ({ exists: true, path: "/fake/calibration.json" }),
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [] }),
    parseHumanArgs: () => ({ directory: "/external/po-dir" }),
    resolveGitCommonDir: () => null,
    now: () => new Date("2026-08-16T20:00:00.000Z"),
    ...overrides,
  };
}

function prepareDepsAllGreen(overrides = {}) {
  return {
    gitHead: () => HEAD,
    gitStatus: () => "",
    exists: (path) => path.endsWith("push-threat-model.md") || path.endsWith("trust-policy.json"),
    readFile: (path) => {
      if (path.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "k", publicKeySha256: "a".repeat(64), humanName: "Tester" });
      if (path.endsWith("verify-latest.json")) return JSON.stringify(verifyEvidenceFixture(HEAD));
      if (path.endsWith("security-latest.json")) return JSON.stringify({ exitCode: 0, commit: HEAD });
      throw new Error(`unexpected read: ${path}`);
    },
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [] }),
    parseHumanArgs: () => ({ directory: "/external/po-dir" }),
    readState: () => ({ status: "ok", state: { activeFeature: { id: "nova-push-init", planPath: "specs/sprint-nova-epic/plans/nova-push-init.md" } } }),
    gitCommonDir: () => "/external/po-dir/.fake-common",
    derivePoGateRepositoryFingerprint: () => "0123456789ab",
    now: () => new Date("2026-08-16T20:00:00.000Z"),
    // Fixture roots never carry a Critic/Verify binding, so the publication review gate (push-prepare critic-bound-verify, CBV-ROOT) is neutralised through its existing seam; all-green cases are not about that gate.
    requiresPublicationReview: () => false,
    checkCriticBoundVerify: () => ({ ok: true }),
    pipelineStateRun: () => {
      console.log(JSON.stringify({ schema: "pipeline.push-subject-preview.v1", subjectSha256: "7fefc0ada3b7726f39460bf7e001ed4b71ad66c173f0132d00fcbd0648f5601a" }));
      return 0;
    },
    // Deliberately NOT overridden: the REAL authorizeCriticalPushCommand (po-human-
    // approval.mjs) must be what builds the presented signature command, or the
    // "never driver-executable" property this suite checks would prove nothing real.
    ...overrides,
  };
}

function freshFixtureRoot() {
  return mkdtempSync(join(SCRATCH, "push-init-case-"));
}

function writeLateVerifyFixture(root) {
  const verify = "node -e \"console.error('pipeline: the verify contract of this project is not configured'); process.exit(1)\"";
  const calibration = { project: "push-init-late-verify", verify, handover: "docs/state.md" };
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify(calibration, null, 2)}\n`);
  writeFileSync(join(root, ".claude", "pipeline.json"), `${JSON.stringify(calibration, null, 2)}\n`);
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    activeFeature: { id: "push-init-late-verify", planPath: "specs/push-init-late-verify/prd.md", phase: "design" },
    planApproved: true,
    planApproval: { approvedBy: "PO", approvedAt: "2026-09-18T12:00:00.000Z" },
  }, null, 2));
}

// configure-verify refuses (CVCT-APPROVAL-UNAVAILABLE) unless the genuine plan-approval reader sees an eligible,
// candidate-bound approval, so a hand-written State cannot stand in for it. This fixture reaches the approved
// implementation State through the PUBLIC step sequence only (set-feature, continuity-init, submit-plan,
// present-plan, approve-plan, materialize-architecture, package validation, set-phase implementation). It is the
// minimum of lib/pins/configure-verify-output-lacks-a-walkable-commit-route.test.mjs fixture(), copied rather than
// imported: every approval, submission, authority and accepted-contract record is written by its real producer.
// The approval mode is `chat` (a committed pipeline.user.yaml); no proof is ever signed.
const LIFECYCLE_AT = "2026-10-10T10:00:00.000Z";
const LIFECYCLE_NOW = "2026-10-16T12:00:00.000Z";
const LIFECYCLE_SEEDED_VERIFY = "node -e \"console.error('pipeline: the verify contract of this project is not configured'); process.exit(1)\"";
const LIFECYCLE_TWINS = ["project/pipeline.json", ".claude/pipeline.json"];
const LIFECYCLE_FEATURE = "e2e";
const LIFECYCLE_PLAN = "specs/e2e/prd_e2e.md";
const LIFECYCLE_SPEC = "specs/e2e/spec.md";
const LIFECYCLE_COMPANIONS = ["specs/e2e/design.md", "specs/e2e/traceability.md"];
const LIFECYCLE_REPORT = "specs/e2e/review/design-review-1.md";
const LIFECYCLE_RECEIPT = "specs/e2e/review/design-review-receipt-1.json";
const LIFECYCLE_ARCHITECTURE = { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield", disposition: { decision: "approved-scoped", scope: ["specs/", "architecture/", "src/", "tests/"], rationale: "Synthetic scoped method fixture; no new material decision" }, modules: [{ id: "unit", responsibility: "Own synthetic unit", nonResponsibilities: ["No external authority"], ownedPaths: ["src/**", "tests/**"], publicContracts: ["src/index.mjs"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/unit.test.mjs"], adrReferences: [] }], implementationSurface: ["src/index.mjs"], fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "synthetic-unit", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { decision: "bounded" } } };

// `parent` is an exclusively owned, realpath'd directory; the repository is `<parent>/repo`. The caller restores
// GIT_CEILING_DIRECTORIES, which this sets so no git call in this process can resolve above the fixture.
function provisionApprovedImplementationFixture(parent, { planProfile = "feature", stopAfterSubmit = false } = {}) {
  const digestHex = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const root = join(parent, "repo");
  mkdirSync(root);
  process.env.GIT_CEILING_DIRECTORIES = parent;
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: parent };
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 60000, env });
  const gitOk = (...args) => { const out = git(...args); assert.equal(out.status, 0, `SETUP git ${args[0]}: ${out.stderr}`); return out.stdout.trim(); };
  const write = (path, bytes) => { const target = join(root, path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, bytes); };
  const read = (path) => readFileSync(join(root, path));
  const writeJson = (path, value) => write(path, `${JSON.stringify(value, null, 2)}\n`);
  // The repository is initialised BEFORE the first git write, so no git call can ever resolve above the fixture.
  gitOk("init", "-q", "-b", "main");
  gitOk("config", "user.email", "goldfish@example.invalid");
  gitOk("config", "user.name", "Goldfish");
  gitOk("config", "core.autocrlf", "false");
  assert.equal(realpathSync(root), root);
  assert.equal(realpathSync(gitOk("rev-parse", "--show-toplevel")), root, "the fixture is its own repository");
  const lifecycle = (argv) => {
    const logs = [];
    const old = { log: console.log, error: console.error, warn: console.warn };
    for (const name of Object.keys(old)) console[name] = (...args) => { logs.push(args.map(String).join(" ")); };
    let status;
    try { status = pipelineStateRun(argv, { dir: root, now: () => LIFECYCLE_AT, ...(planProfile === "mini" ? { architectureEntryReadiness: () => ({ status: "ready" }) } : {}) }); } finally { Object.assign(console, old); }
    assert.equal(status, 0, `SETUP ${argv[0]}: ${logs.join("\n")}`);
  };

  write("README.md", "Synthetic push-init late-verify fixture\n");
  write(".gitignore", "scratch/\nproject/pipeline-state.json\n.claude/pipeline-state.json\n");
  const baseline = { schema: "pipeline.project.v1", project: "push-init-late-verify", verify: LIFECYCLE_SEEDED_VERIFY, autonomy: "gated", handover: "docs/state.md" };
  for (const twin of LIFECYCLE_TWINS) writeJson(twin, baseline);
  gitOk("add", "--", "README.md", ".gitignore", ...LIFECYCLE_TWINS);
  gitOk("commit", "-q", "-m", "seed baseline verification");
  // Enroll BEFORE the State file exists: a present project/pipeline-state.json is "retained enrollment history"
  // (governance-scope.mjs enrollmentHistory) and would turn this activation into a declined retirement route.
  const governance = createGovernanceScopeController({ hostStateRoot: join(parent, "host-state") });
  const enrollment = governance.planDecision({ rootDir: root, decision: "enroll", by: "push-init-fixture" });
  assert.equal(governance.applyDecision(enrollment, { activate: true, planSha256: enrollment.planSha256 }).state, "active", "SETUP real governance decision");
  write("pipeline.user.yaml", "schema: pipeline.user.v1\nlanguage:\n  human_facing: de\n  agent_facing: en\ngates:\n  human_approval: chat\n");
  gitOk("add", "--", "pipeline.user.yaml");
  gitOk("commit", "-q", "-m", "selected approval mode");
  write(".claude/pipeline.yaml", "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: de\n");
  write(NEUTRAL_MANIFEST, read(".claude/pipeline.yaml"));
  for (const target of initialGreenfieldMapTargets("fresh")) write(target.path, target.bytes);
  const pointer = initialGreenfieldAgentEntryTarget("fresh");
  write(pointer.path, pointer.bytes);
  write("docs/adr/.gitkeep", "");
  write("specs/e2e/acceptance.md", "# Synthetic acceptance\n");
  write("specs/e2e/result.md", "# Synthetic result\n");
  write(LIFECYCLE_SPEC, "# Synthetic Test Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | The package must receive a PASS verdict from an independent Critic before acceptance. | Synthetic candidate-bound review |\n");
  write(LIFECYCLE_PLAN, `${po.PO_GATE_PRD_LANGUAGE_MARKER("de")}\n${po.PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${digestHex(read(LIFECYCLE_SPEC))} -->\n# Synthetic Test PRD\nImplementation surface: \`src/index.mjs\`.\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(LIFECYCLE_ARCHITECTURE)}\n\`\`\`\n`);
  write(LIFECYCLE_COMPANIONS[0], "# Synthetic Design\n");
  write(LIFECYCLE_COMPANIONS[1], "| ID | Evidence |\n| --- | --- |\n");
  write(LIFECYCLE_REPORT, "# Synthetic method review\nVerdict: pass.\n");
  // The profile receipt is written by the real po-gate producer, bound to this repository's exact path.
  const writePoGateProfileReceipt = () => {
    const common = join(root, ".git");
    const profile = po.createPoGateProfileReceipt({ repositoryFingerprint: po.derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: root }), primaryRoot: root, sourceBytes: read("pipeline.user.yaml"), runtimeBytes: read(".claude/pipeline.yaml"), updatedAt: LIFECYCLE_AT });
    const profilePath = resolve(po.poGateProfileReceiptPath(common));
    if (process.platform === "win32") {
      rmSync(profilePath, { force: true });
      createWindowsOwnedAuthorityDirectory({ path: join(common, "agent-pipeline") });
      createWindowsOwnedAuthorityDirectory({ path: dirname(profilePath) });
      createWindowsOwnedAuthorityExclusiveFile({ path: profilePath, bytes: Buffer.from(po.serializePoGateProfileReceipt(profile)) });
    } else {
      mkdirSync(dirname(profilePath), { recursive: true, mode: 0o700 });
      writeFileSync(profilePath, po.serializePoGateProfileReceipt(profile), { mode: 0o600 });
    }
  };
  writePoGateProfileReceipt();
  const source = (path) => ({ path, sha256: digestHex(read(path)) });
  const review = createDesignReviewReceipt({ featureId: LIFECYCLE_FEATURE, previous: null, sources: { prd: source(LIFECYCLE_PLAN), spec: source(LIFECYCLE_SPEC), companions: LIFECYCLE_COMPANIONS.map(source) }, reviewer: { runner: "claude", model: "claude-opus-4" }, reviewerObservation: { assurance: "host-observed-child-transcript", modelsUsed: ["claude-opus-4"], resultSha256: source(LIFECYCLE_REPORT).sha256 }, report: source(LIFECYCLE_REPORT), openFindingIds: [], reviewedAt: LIFECYCLE_AT });
  assert.ok(review.ok, `SETUP actual review producer: ${review.code}`);
  write(LIFECYCLE_RECEIPT, Buffer.from(review.bytes));
  // Only the PUBLIC half of a throwaway key is used: the policy needs a trust anchor, no proof is ever signed.
  const publicKey = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" });
  writeJson("project/critical-human-proof.json", { schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: "synthetic-push-init-key", publicKeySha256: digestHex(publicKey) }] });
  gitOk("add", "--", LIFECYCLE_PLAN, LIFECYCLE_SPEC, ...LIFECYCLE_COMPANIONS, LIFECYCLE_REPORT, LIFECYCLE_RECEIPT, "project/critical-human-proof.json", "specs/e2e/acceptance.md", "specs/e2e/result.md", "architecture/map/index.md", "architecture/map/inventory.json", "AGENTS.md", "docs/adr/.gitkeep", NEUTRAL_MANIFEST);
  gitOk("commit", "-q", "-m", "finished design");

  if (process.platform === "win32") {
    // The private State file inherits project/'s ACL; production hardens such directories before the State exists.
    const hardened = hardenWindowsPrivateDirectory(join(root, "project"));
    assert.equal(hardened.status, "secure", `SETUP harden the State parent: ${JSON.stringify(hardened)}`);
  }
  // The public lifecycle route, in order; each step is the real CLI verb.
  lifecycle(["set-feature", "--id", LIFECYCLE_FEATURE, "--plan-path", LIFECYCLE_PLAN]);
  const continuity = { schema: "pipeline.continuity.v0", featureId: LIFECYCLE_FEATURE, revision: 0, runtime: { humanFacingLanguage: "de", activeDuty: "Coordinator", sessionCleanup: null }, authority: { prd: source(LIFECYCLE_PLAN), spec: source(LIFECYCLE_SPEC), result: null }, queueHead: { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null }, blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null, capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" } };
  writeJson("continuity-init-request.json", continuity);
  lifecycle(["continuity-init", "--expected-revision", "absent", "--request-file", "continuity-init-request.json", "--lock-token", "push-init-fixture-token"]);
  lifecycle(["submit-plan", "--by", "synthetic-author", "--profile", planProfile]);
  if (stopAfterSubmit) return { root, lifecycle, write, gitOk, writePoGateProfileReceipt };
  if (planProfile === "mini") {
    // C68 D8 F4: the mini route has no design package, no accepted contract and no review receipt; the approval is the plain attributed chat approval.
    lifecycle(["present-plan", "--by", "synthetic-presenter"]);
    lifecycle(["approve-plan", "--by", "synthetic-po"]);
    lifecycle(["set-phase", "--phase", "implementation"]);
    return root;
  }
  lifecycle(["present-plan", "--by", "synthetic-presenter", "--review-receipt", LIFECYCLE_RECEIPT]);
  const readCurrent = () => { const observed = readState(root); assert.equal(observed.status, "ok"); return observed.state; };
  const requestPath = readCurrent().planPresentation.designApprovalRequestPath;
  const request = JSON.parse(read(requestPath));
  lifecycle(["approve-plan", "--by", "synthetic-po", "--design-approval-request", requestPath]);
  const approved = readCurrent();
  assert.equal(approved.planApproval.schema, "pipeline.plan-approval.v9");
  lifecycle(["materialize-architecture"]);
  const compiled = compileDecisionSummary(root, { now: LIFECYCLE_AT });
  assert.equal(compiled.count, 0);
  assert.equal(compiled.authorityStatus, "source-validated");
  const artifact = (kind, path, authority, mutability, retention) => ({ class: kind, path, sha256: digestHex(read(path)), authority, mutability, retention });
  // Synthetic project input, then the actual topology validator registers its real envelope.
  writeJson("specs/e2e/lifecycle.json", { schema: "pipeline.feature-package.v1", feature: { id: LIFECYCLE_FEATURE, rigor: 2 }, state: "approved", artifacts: [artifact("prd", LIFECYCLE_PLAN, true, "mutable", "active"), artifact("spec", LIFECYCLE_SPEC, true, "mutable", "active"), artifact("acceptance", "specs/e2e/acceptance.md", true, "mutable", "active"), artifact("result", "specs/e2e/result.md", true, "mutable", "active"), artifact("candidate-evidence", approved.planApproval.acceptedContract.path, false, "immutable", "retain")], candidate: structuredClone(request.approvalIntent.value.candidate), supersedes: null });
  const packageRead = validateFeaturePackage(root, "specs/e2e/lifecycle.json");
  assert.ok(packageRead.ok, `SETUP registered package: ${JSON.stringify(packageRead.findings)}`);
  lifecycle(["set-phase", "--phase", "implementation"]);
  assert.equal(derivePlanLifecycle(readCurrent()).status, "implementing");
  // The genuine approval reader must see this State as eligible BEFORE the test exercises configure-verify.
  const observed = observeCurrentPlanApprovalForCalibration({ rootDir: root });
  assert.equal(observed.status, "eligible", `SETUP genuine default approval reader: ${JSON.stringify(observed)}`);
  return root;
}

function pushInitGateReport() {
  return {
    ok: true,
    report: {
      satisfiable: true,
      checks: [{ id: "verify-contract-configured", status: "baseline-only", ok: true, message: "baseline contract" }],
    },
  };
}

function chatPrepareResult(humanApproval) {
  return {
    ok: true,
    report: { ready: true, humanApproval, checks: [] },
    lines: { authorize: [], approvePush: ["Step: agent approve-push", "chat confirmation"], gitPush: "Step: agent push" },
  };
}

// ---------------------------------------------------------------------------
// DoD 1: chains consecutive command steps without a human turn between them
// ---------------------------------------------------------------------------

test("drivePushInit: baseline-only implementation publishes configure-verify and proceeds after its exact apply action", () => {
  const root = freshFixtureRoot();
  const ceilingBefore = process.env.GIT_CEILING_DIRECTORIES;
  let lifecycleParent = null;
  try {
    writeLateVerifyFixture(root);
    fixtureGit(root, ["init", "-q"]);
    fixtureGit(root, ["add", "-A"]);
    fixtureGit(root, ["commit", "-qm", "fixture base", "--allow-empty"]);
    const missingReadiness = pipelineStateRun(["set-phase", "--phase", "implementation"], {
      dir: root,
      now: () => "2026-09-18T12:00:00.000Z",
    });
    assert.equal(missingReadiness, 2, "a late-verify fixture without architecture evidence must fail closed");
    // The positive path runs on a repository whose approved implementation State was reached through the
    // product's own lifecycle writers (set-phase implementation included, with no readiness stub).
    lifecycleParent = realpathSync(mkdtempSync(join(tmpdir(), "push-init-lifecycle-")));
    const lifecycleRoot = provisionApprovedImplementationFixture(lifecycleParent);
    const stateDeps = {
      dir: lifecycleRoot,
      now: () => LIFECYCLE_NOW,
      // This test isolates the verify deadlock; architecture readiness has its
      // own physical-map and signed-authority coverage in pipeline-state tests.
      architectureEntryReadiness: () => ({ status: "ready" }),
    };

    const blocked = drivePushInit({
      rootDir: lifecycleRoot, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: {},
      assessPushGateSatisfiability: () => pushInitGateReport(),
      pushPrepareReport: () => ({ ok: true, report: { ready: false, checks: [{ id: "verify-evidence-bound", ok: false, message: "baseline has no release evidence" }] } }),
    });
    assert.equal(blocked.outcome, "precondition-unmet", JSON.stringify(blocked, null, 2));
    assert.equal(blocked.recovery.actions.length, 1);
    const action = blocked.recovery.actions[0];
    assert.equal(action.kind, "collect-input");
    assert.deepEqual(action.inputs.map((input) => input.name), ["verify-command"]);
    assert.equal(action.requiresConfirmation, false,
      "the push driver only collects the command at its read-only recovery boundary");
    assert.equal(action.applyAction.requiresConfirmation, true,
      "the exact protected calibration write requires fresh attended confirmation");
    assert.deepEqual(action.applyAction.argv.slice(1, 3), ["configure-verify", "--verify-command"],
      "push-init must return the sanctioned CLI action rather than a reconstructed shell command");
    assert.equal(action.applyAction.argv.slice(2).some((value) => String(value).includes("scratch") || String(value).includes("guard-human-override")), false,
      "the recovery arguments after the pipeline-state script have no scratch-file or HGO path");

    const command = `${process.execPath} --test harness/scripts/check-consumer-safe-paths.test.mjs`;
    assert.equal(pipelineStateRun(["configure-verify", "--verify-command", command], stateDeps), 0);
    assert.equal(checkVerifyContractConfigured(lifecycleRoot).ok, true,
      "the exact late recovery replaces the baseline contract for push readiness");
    const ready = drivePushInit({
      rootDir: lifecycleRoot, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: {},
      assessPushGateSatisfiability: () => pushInitGateReport(),
      pushPrepareReport: () => ({
        ok: true,
        report: { ready: true, subjectSha256: "a".repeat(64), checks: [] },
        lines: { authorize: ["human command"], approvePush: ["approve command"], gitPush: "git push" },
      }),
    });
    assert.equal(ready.outcome, "signature-required", JSON.stringify(ready, null, 2));
    assert.equal(Object.hasOwn(ready, "recovery"), false,
      "once configured, ordinary push-init can continue into its existing signature boundary");
  } finally {
    if (ceilingBefore === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = ceilingBefore;
    if (lifecycleParent !== null) rmSync(lifecycleParent, { recursive: true, force: true, maxRetries: 3 });
    rmSync(root, { recursive: true, force: true });
  }
});

// C68 D8 F4 (AC-191 binding; finding 4 of the Windows consumer findings): a mini plan approved in chat mode left the Goldfish blocked with
// CVCT-ORIGINAL-APPROVAL-UNAVAILABLE, because the calibration reader accepted for a chat mini approval only the onboarding bootstrap receipt.
test("C68-D8 F4: a mini plan approved in chat mode is an eligible approval labelled chat, bound to the exact submission and read against the candidate commit; a signature repository, a missing label and another actor's label stay refused", () => {
  const ceilingBefore = process.env.GIT_CEILING_DIRECTORIES;
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "push-init-mini-chat-")));
  try {
    const root = provisionApprovedImplementationFixture(parent, { planProfile: "mini" });
    const observed = observeCurrentPlanApprovalForCalibration({ rootDir: root });
    assert.equal(observed.status, "eligible", JSON.stringify(observed));
    assert.equal(observed.approvalBasis, "chat-attributed-unattested", "the chat basis stays labelled, never presented as a signature");
    assert.match(observed.candidate.commit, /^[0-9a-f]{40,64}$/u, "the reader observed the exact candidate commit the calibration is bound to");
    assert.ok(observed.sourceRefs.some((ref) => ref.path === "pipeline.user.yaml"), "the chat policy source is retained in the bound refs");
    const read = readState(root);
    // The stored approval is bound to the exact submission (and through it to the PRD and Spec digests); the reader binds it to the candidate commit and tree it observed.
    assert.equal(read.state.planApproval.submissionSha256, observed.submissionSha256, "the approval is bound to the exact current submission");
    assert.equal(read.state.planApproval.approvedBy, "synthetic-po");
    assert.deepEqual(read.state.planApprovalAttribution, { mode: "chat-attributed-unattested", kind: "plan", by: "synthetic-po" });
    // A chat approval without its chat label is not an approval in a chat project.
    const statePath = join(root, "project", "pipeline-state.json");
    const stored = JSON.parse(readFileSync(statePath, "utf8"));
    const { planApprovalAttribution, ...unlabelled } = stored;
    void planApprovalAttribution;
    writeFileSync(statePath, `${JSON.stringify(unlabelled, null, 2)}\n`, { mode: 0o600 });
    assert.equal(observeCurrentPlanApprovalForCalibration({ rootDir: root }).code, "CVCT-ORIGINAL-APPROVAL-UNAVAILABLE");
    // A label that names another actor than the approval does not vouch for it.
    writeFileSync(statePath, `${JSON.stringify({ ...stored, planApprovalAttribution: { ...stored.planApprovalAttribution, by: "someone-else" } }, null, 2)}\n`, { mode: 0o600 });
    assert.equal(observeCurrentPlanApprovalForCalibration({ rootDir: root }).code, "CVCT-ORIGINAL-APPROVAL-UNAVAILABLE");
    writeFileSync(statePath, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
    assert.equal(observeCurrentPlanApprovalForCalibration({ rootDir: root }).status, "eligible");
    // The same State in a repository whose committed policy is signature never counts a chat approval.
    writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v1\nlanguage:\n  human_facing: de\n  agent_facing: en\ngates:\n  human_approval: signature\n");
    fixtureGit(root, ["add", "--", "pipeline.user.yaml"]);
    fixtureGit(root, ["commit", "-qm", "signature mode"]);
    // The committed yaml is bound into the approval's authority, so this variant is refused as stale before the mini branch is reached; the branch itself is guarded by
    // `mode.mode === "chat"` (not exercised separately: a signature-mode fixture would need a real signature).
    const switched = observeCurrentPlanApprovalForCalibration({ rootDir: root });
    assert.equal(switched.status, "unavailable", "a chat mini approval is never accepted in signature mode");
    assert.equal(switched.code, "CVCT-AUTHORITY-STALE");
  } finally {
    if (ceilingBefore === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = ceilingBefore;
    rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
  }
});

// C68 D8 R14 (rest): the line a signing step printed for the agent said "after handing over the signing command above" next to the exact proof-wait command. The agent never
// shows the PO a tool output, so it read "above" as already shown, started the wait at once and met GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN on a correct flow. The step now says
// that the command has to be copied into the agent's own message text first, and that the agent then starts the wait itself, in the background, without being asked.
test("C68-D8 R14 present-plan names the order for the signing command and starts nothing before it: command text first, then the background wait, started by the agent itself", () => {
  const ceilingBefore = process.env.GIT_CEILING_DIRECTORIES;
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "push-init-mini-sig-")));
  try {
    const { root, write, gitOk, writePoGateProfileReceipt } = provisionApprovedImplementationFixture(parent, { planProfile: "feature", stopAfterSubmit: true });
    write("pipeline.user.yaml", "schema: pipeline.user.v1\nlanguage:\n  human_facing: de\n  agent_facing: en\ngates:\n  human_approval: signature\n");
    gitOk("add", "--", "pipeline.user.yaml");
    gitOk("commit", "-q", "-m", "signature mode");
    writePoGateProfileReceipt();
    const logs = [];
    const old = { log: console.log, error: console.error };
    console.log = (...args) => { logs.push(args.map(String).join(" ")); };
    console.error = (...args) => { logs.push(args.map(String).join(" ")); };
    let status;
    try { status = pipelineStateRun(["present-plan", "--by", "synthetic-presenter", "--review-receipt", LIFECYCLE_RECEIPT], { dir: root, now: () => LIFECYCLE_AT }); } finally { Object.assign(console, old); }
    const out = logs.join("\n");
    assert.equal(status, 0, out);
    assert.match(out, /sign-intent/u, "the PO's signing command is printed");
    const agentLine = logs.find((line) => /^Agent[:,]/u.test(line));
    assert.ok(agentLine, `an agent instruction line follows the command: ${out}`);
    assert.doesNotMatch(agentLine, /signing command above/u, "the PO never sees this output, so 'above' is no hand-over");
    assert.match(agentLine, /Signature Waiter v2/u, "Waiter v2 default instruction");
    assert.match(agentLine, /final visible message/u, "the command is copied into the agent's own visible message");
    assert.match(agentLine, /run_in_background: true/u);
    assert.match(agentLine, /WaitMsBeforeAsync: 500/u);
    assert.match(agentLine, /exec_command/u);
    assert.match(out, /proof-wait\.mjs/u, "Waiter v2 signAndWaitPair includes Step 1 wait command");

    // Opt-out via gates.signature_wait: off restores chat-reply handoff without wait script:
    rmSync(join(root, "scratch"), { recursive: true, force: true });
    write("pipeline.user.yaml", "schema: pipeline.user.v1\nlanguage:\n  human_facing: de\n  agent_facing: en\ngates:\n  human_approval: signature\n  signature_wait: off\n");
    gitOk("add", "--", "pipeline.user.yaml");
    gitOk("commit", "-q", "-m", "signature_wait off");
    writePoGateProfileReceipt();
    const offLogs = [];
    const oldOff = { log: console.log, error: console.error };
    console.log = (...args) => { offLogs.push(args.map(String).join(" ")); };
    console.error = (...args) => { offLogs.push(args.map(String).join(" ")); };
    let offStatus;
    try { offStatus = pipelineStateRun(["present-plan", "--by", "synthetic-presenter", "--review-receipt", LIFECYCLE_RECEIPT], { dir: root, now: () => LIFECYCLE_AT }); } finally { Object.assign(console, oldOff); }
    assert.equal(offStatus, 0, offLogs.join("\n"));
    const offAgentLine = offLogs.find((line) => /^Agent[:,]/u.test(line));
    assert.match(offAgentLine, /wait for the PO's chat reply/u, "off mode stops and waits for the PO's chat reply");
    assert.match(offAgentLine, /never start any background wait script/iu, "off mode drops background proof-wait");
  } finally {
    if (ceilingBefore === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = ceilingBefore;
    rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
  }
});

// C68 D8 R5 (AC-191 binding), through the real preview (no injected seam): a tracked source file that no module of the PRD's proposed design owns refuses present-plan before any request exists.
test("C68-D8 R5 present-plan refuses on the real boundary preview of the proposed design and writes no request", () => {
  const ceilingBefore = process.env.GIT_CEILING_DIRECTORIES;
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "push-init-preview-")));
  try {
    const { root, write, gitOk } = provisionApprovedImplementationFixture(parent, { stopAfterSubmit: true });
    write("lib/rogue.mjs", "export const rogue = 1;\n");
    gitOk("add", "--", "lib/rogue.mjs");
    gitOk("commit", "-q", "-m", "an unowned source file");
    const logs = [];
    const old = { log: console.log, error: console.error };
    console.log = (...args) => { logs.push(args.map(String).join(" ")); };
    console.error = (...args) => { logs.push(args.map(String).join(" ")); };
    let status;
    try { status = pipelineStateRun(["present-plan", "--by", "synthetic-presenter", "--review-receipt", LIFECYCLE_RECEIPT], { dir: root, now: () => LIFECYCLE_AT }); } finally { Object.assign(console, old); }
    const out = logs.join("\n");
    assert.equal(status, 2, out);
    assert.match(out, /ARCHITECTURE-BOUNDARY-PREVIEW-REFUSED/u);
    assert.match(out, /lib\/rogue\.mjs/u, "the finding names the file");
    assert.equal(readState(root).state.planPresentation, undefined, "no presentation is recorded");
  } finally {
    if (ceilingBefore === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = ceilingBefore;
    rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
  }
});

// C68 D8 R6/A10/X11 (AC-191 binding): the sanctioned writer of the push threat model answers, through the public CLI route. Free text about pushing is refused inline by the shell guard,
// so the answers also come from a scratch file; the writer replaces only the generated, still unanswered judgement block and never rewrites an answered or otherwise edited file.
test("C68-D8 R6 materialize-push-threat-model records the four answers from a file or flags, replaces only the generated block and never rewrites an answered or edited file", async () => {
  const { PUSH_THREAT_MODEL_UNCHANGED_MARKER } = await import("../lib/push-threat-model-materialize.mjs");
  const { pushThreatModelFileUnchanged } = await import("../lib/push-threat-model-gate.mjs");
  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "project"), { recursive: true });
    mkdirSync(join(root, "scratch"), { recursive: true });
    const target = join(root, "project", "push-threat-model.md");
    const run = (argv) => {
      const logs = [];
      const old = { log: console.log, error: console.error };
      console.log = (...args) => { logs.push(args.map(String).join(" ")); };
      console.error = (...args) => { logs.push(args.map(String).join(" ")); };
      let status;
      try { status = pipelineStateRun(argv, { dir: root, now: () => LIFECYCLE_AT }); } finally { Object.assign(console, old); }
      return { status, text: logs.join("\n") };
    };
    const answers = ["Releases the site (public) to origin/main for $users", "Only `the owner` depends on it (no deploy)", "Revert the commit; push again", "None beyond the table"];
    writeFileSync(join(root, "scratch", "answers.json"), JSON.stringify(answers));
    assert.equal(run(["materialize-push-threat-model"]).status, 0);
    assert.ok(readFileSync(target, "utf8").includes(PUSH_THREAT_MODEL_UNCHANGED_MARKER));
    // A fact line the project corrected by hand survives the answers: only the generated judgement block is replaced.
    const corrected = readFileSync(target, "utf8").replace(/^- Branch when this file was created: .*$/mu, "- Branch when this file was created: `corrected-by-hand`");
    writeFileSync(target, corrected.replace(/\n/gu, "\r\n"));
    const done = run(["materialize-push-threat-model", "--answers-file", "scratch/answers.json"]);
    assert.equal(done.status, 0, done.text);
    const written = readFileSync(target, "utf8");
    for (const answer of answers) assert.ok(written.includes(answer), `the answer is recorded: ${answer}`);
    assert.ok(written.includes("corrected-by-hand"), "a corrected fact line is kept");
    assert.ok(!written.includes(PUSH_THREAT_MODEL_UNCHANGED_MARKER), "no marker once answered");
    assert.equal(written.split("\n").length, written.split("\r\n").length, "the line endings are kept: no bare LF in a CRLF file");
    assert.equal(pushThreatModelFileUnchanged(root), false, "an answered model does not read template-unchanged");
    // Answered: never rewritten, by flags or by file.
    for (const argv of [["materialize-push-threat-model", "--answers-file", "scratch/answers.json"], ["materialize-push-threat-model", "--answer-1", "a", "--answer-2", "b", "--answer-3", "c", "--answer-4", "d"]]) {
      const again = run(argv);
      assert.equal(again.status, 2, again.text);
      assert.match(again.text, /already exists/u);
      assert.equal(readFileSync(target, "utf8"), written, "an answered file stays byte for byte untouched");
    }
    // A file edited around the generated block is never rewritten either.
    rmSync(target);
    assert.equal(run(["materialize-push-threat-model"]).status, 0);
    const edited = readFileSync(target, "utf8").replace("Answer each question for this project in plain words", "Answer them later");
    writeFileSync(target, edited);
    const refused = run(["materialize-push-threat-model", "--answers-file", "scratch/answers.json"]);
    assert.equal(refused.status, 2, refused.text);
    assert.equal(readFileSync(target, "utf8"), edited, "an edited file stays byte for byte untouched");
    // Invalid answers write nothing: a file that is not four texts, a path outside scratch/, a partial flag set, a blank answer.
    rmSync(target);
    writeFileSync(join(root, "scratch", "three.json"), JSON.stringify(["one", "two", "three"]));
    writeFileSync(join(root, "scratch", "blank.json"), JSON.stringify(["one", "two", "three", "  "]));
    for (const argv of [["--answers-file", "scratch/three.json"], ["--answers-file", "scratch/blank.json"], ["--answers-file", "project/answers.json"], ["--answers-file", "scratch/missing.json"], ["--answer-1", "only one"]]) {
      const bad = run(["materialize-push-threat-model", ...argv]);
      assert.equal(bad.status, 2, `${argv.join(" ")}: ${bad.text}`);
      assert.ok(!existsSync(target), `${argv.join(" ")} writes nothing`);
    }
    // No file yet: the writer creates it with the answers (the design intake runs it before the first feature).
    assert.equal(run(["materialize-push-threat-model", "--answers-file", "scratch/answers.json"]).status, 0);
    assert.ok(readFileSync(target, "utf8").includes(answers[3]));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C73 S3-A (Claude greenfield 2026-11-30, report F-1; AC-264 closest, PRD and Spec unchanged): the four answers carried the git-config email, the pre-commit private-identifier check blocked the file, and the writer refused to overwrite
// it, so the agent edited it by hand. The answers are checked up front by the same rule (email, home-directory path) and the writer's own earlier answered output can be replaced by a typed rewrite.
test("C73 S3-A (7): answers holding an email address or a home-directory path are refused up front, by the rule of the pre-commit private-identifier check, in the library and through the CLI; nothing is written", async () => {
  const lib = await import("../lib/push-threat-model-materialize.mjs");
  const clean = ["Releases the site to origin/main", "Only the owner depends on it", "Revert the commit", "None beyond the table"];
  assert.deepEqual(lib.normalizePushThreatModelAnswers(clean), clean);
  for (const [dirty, category] of [["Contact owner@example.com for rollbacks", "email"], ["The deploy script lives in /home/someone/site/deploy.sh", "home-path"], ["Reads C:\\Users\\someone\\site", "home-path"], ["See /Users/someone/site", "home-path"]]) {
    const answers = [clean[0], dirty, clean[2], clean[3]];
    assert.equal(lib.normalizePushThreatModelAnswers(answers), null, dirty);
    assert.equal(lib.pushThreatModelAnswerPrivateIdentifier(answers), category, dirty);
    assert.throws(() => lib.renderPushThreatModel("# T\n", {}, answers), TypeError, "the renderer refuses them too");
  }
  assert.equal(lib.pushThreatModelAnswerPrivateIdentifier(clean), null);
  const remote = [clean[0], "A push reaches git@github.com:org/site.git on the main branch", clean[2], clean[3]];
  assert.deepEqual(lib.normalizePushThreatModelAnswers(remote), remote, "an scp-style git remote is no email address");
  assert.equal(lib.normalizePushThreatModelAnswers([clean[0], "Mail git@github.com:org/x.git or owner@example.com", clean[2], clean[3]]), null, "a real address beside a remote is still refused");
  assert.match(lib.PUSH_THREAT_MODEL_PRIVATE_IDENTIFIER_RULE, /pre-commit private-identifier check/u, "the refusal can name the rule it applies");
  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "scratch"), { recursive: true }); mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "scratch", "answers.json"), JSON.stringify([clean[0], "Contact owner@example.com", clean[2], clean[3]]));
    const logs = []; const old = { log: console.log, error: console.error };
    console.log = (...args) => { logs.push(args.map(String).join(" ")); }; console.error = console.log;
    let status; try { status = pipelineStateRun(["materialize-push-threat-model", "--answers-file", "scratch/answers.json"], { dir: root, now: () => LIFECYCLE_AT }); } finally { Object.assign(console, old); }
    assert.equal(status, 2, logs.join("\n"));
    assert.ok(!existsSync(join(root, "project", "push-threat-model.md")), "nothing was written");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C73 S3-A (8): a typed rewrite replaces the writer's own earlier answered block and nothing else; an unanswered, edited or invalid file is never rewritten", async () => {
  const lib = await import("../lib/push-threat-model-materialize.mjs");
  const first = ["One a", "Two a", "Three a", "Four a"]; const second = ["One b", "Two b", "Three b", "Four b"];
  const written = lib.renderPushThreatModel("# Template\nText\n", { project: "demo", remotes: ["origin"] }, first);
  const rewritten = lib.rewritePushThreatModelAnswers(written, second);
  assert.equal(typeof rewritten, "string");
  for (const answer of second) assert.ok(rewritten.includes(answer), answer);
  for (const answer of first) assert.ok(!rewritten.includes(answer), `${answer} is gone`);
  assert.equal(lib.rewritePushThreatModelAnswers(rewritten, first), written, "everything outside the answered block is byte for byte the same");
  const crlf = written.replace(/\n/gu, "\r\n");
  assert.equal(lib.rewritePushThreatModelAnswers(crlf, second), rewritten.replace(/\n/gu, "\r\n"), "line endings are kept");
  assert.equal(lib.rewritePushThreatModelAnswers(lib.renderPushThreatModel("# Template\n", {}, null), second), null, "an unanswered file has no answered block of its own");
  assert.equal(lib.rewritePushThreatModelAnswers(written.replace("The project answered each question below", "The team answered"), second), null, "a file edited around the block is not rewritten");
  assert.equal(lib.rewritePushThreatModelAnswers(written.replace("   Answer: Two a", "   Answer: Two a, edited\n   An extra line"), second), null, "an edited answer block is not rewritten");
  assert.equal(lib.rewritePushThreatModelAnswers(written, [second[0], "mail me at owner@example.com", second[2], second[3]]), null, "the private-identifier rule applies to a rewrite too");
  assert.equal(lib.rewritePushThreatModelAnswers(written, second.slice(0, 3)), null, "all four answers together");
});

// C73 R2 (follow-up of C73 S3-A; AC-264 is the closest existing accepted criterion, Spec unchanged): the typed flag `--rewrite-answers --answers-file scratch/<name>.json` of the writer, and the refusal that names its rule.
test("C73 R2 (1): materialize-push-threat-model --rewrite-answers replaces only the writer's own answered block; an unanswered, edited, missing or invalid file is refused with its reason and nothing is written", async () => {
  const { PUSH_THREAT_MODEL_UNCHANGED_MARKER, PUSH_THREAT_MODEL_PRIVATE_IDENTIFIER_RULE } = await import("../lib/push-threat-model-materialize.mjs");
  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "project"), { recursive: true }); mkdirSync(join(root, "scratch"), { recursive: true });
    const target = join(root, "project", "push-threat-model.md");
    const run = (argv) => {
      const logs = []; const old = { log: console.log, error: console.error };
      console.log = (...args) => { logs.push(args.map(String).join(" ")); }; console.error = console.log;
      let status; try { status = pipelineStateRun(argv, { dir: root, now: () => LIFECYCLE_AT }); } finally { Object.assign(console, old); }
      return { status, text: logs.join("\n") };
    };
    const first = ["Releases the site to origin/main", "Only the owner depends on it", "Revert the commit", "None beyond the table"];
    const second = ["Releases the site to the staging remote", "The owner and one tester", "Revert and push again", "A stale cache for a minute"];
    writeFileSync(join(root, "scratch", "first.json"), JSON.stringify(first)); writeFileSync(join(root, "scratch", "second.json"), JSON.stringify(second));
    writeFileSync(join(root, "scratch", "mail.json"), JSON.stringify([first[0], "Contact owner@example.com", first[2], first[3]]));
    const rewrite = (file) => run(["materialize-push-threat-model", "--rewrite-answers", "--answers-file", file]);
    const refusedUntouched = (file, pattern, label) => { const before = existsSync(target) ? readFileSync(target, "utf8") : null; const result = rewrite(file); assert.equal(result.status, 2, `${label}: ${result.text}`); assert.match(result.text, pattern, label); assert.equal(existsSync(target) ? readFileSync(target, "utf8") : null, before, `${label}: nothing written`); };
    refusedUntouched("scratch/second.json", /does not exist|no .*push-threat-model/iu, "no file yet");
    assert.equal(run(["materialize-push-threat-model"]).status, 0);
    refusedUntouched("scratch/second.json", /unanswered|without --rewrite-answers/iu, "an unanswered file");
    assert.equal(run(["materialize-push-threat-model", "--answers-file", "scratch/first.json"]).status, 0);
    const answered = readFileSync(target, "utf8");
    assert.ok(!answered.includes(PUSH_THREAT_MODEL_UNCHANGED_MARKER));
    const done = rewrite("scratch/second.json");
    assert.equal(done.status, 0, done.text);
    const rewritten = readFileSync(target, "utf8");
    for (const answer of second) assert.ok(rewritten.includes(answer), answer);
    for (const answer of first) assert.ok(!rewritten.includes(answer), `${answer} is gone`);
    refusedUntouched("scratch/mail.json", /private-identifier/u, "an answer holding an email address");
    assert.match(rewrite("scratch/mail.json").text, /email/u, "the category is named");
    // Hand edit around the block: refused, untouched.
    const hand = rewritten.replace("   Answer: Revert and push again", "   Answer: Revert and push again\n   An extra line");
    assert.notEqual(hand, rewritten, "fixture edit applied");
    writeFileSync(target, hand); refusedUntouched("scratch/first.json", /edited|not the writer/iu, "an answer block with a hand-added line");
    // The flag takes the answers file and nothing else.
    for (const argv of [["--rewrite-answers"], ["--rewrite-answers", "--answer-1", "a", "--answer-2", "b", "--answer-3", "c", "--answer-4", "d"], ["--rewrite-answers", "--answers-file", "project/x.json"]]) {
      const bad = run(["materialize-push-threat-model", ...argv]); assert.equal(bad.status, 2, argv.join(" ")); assert.equal(readFileSync(target, "utf8"), hand);
    }
    // A first-time write with an email names the rule too, not the generic length text.
    rmSync(target);
    const first_time = run(["materialize-push-threat-model", "--answers-file", "scratch/mail.json"]);
    assert.equal(first_time.status, 2, first_time.text);
    assert.ok(first_time.text.includes(PUSH_THREAT_MODEL_PRIVATE_IDENTIFIER_RULE), "the refusal names the rule that refused");
    assert.ok(!existsSync(target), "nothing written");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C73 R2 (2): the shell guard admits materialize-push-threat-model --rewrite-answers --answers-file scratch/<file> exactly, and no other form beyond the verb alone", async () => {
  const { sanctionedPipelineStateArgs } = await import("../lib/guard/sanctioned-args-scripts.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "push-init-admission-")));
  try {
    mkdirSync(join(root, "scratch"), { recursive: true }); writeFileSync(join(root, "scratch", "answers.json"), "[]");
    const verb = "materialize-push-threat-model";
    assert.equal(sanctionedPipelineStateArgs([verb], root), true, "the verb alone stays admitted");
    assert.equal(sanctionedPipelineStateArgs([verb, "--rewrite-answers", "--answers-file", "scratch/answers.json"], root), true);
    for (const args of [[verb, "--rewrite-answers"], [verb, "--rewrite-answers", "--answers-file"], [verb, "--rewrite-answers", "--answers-file", "project/answers.json"], [verb, "--rewrite-answers", "--answers-file", "scratch/missing.json"], [verb, "--rewrite-answers", "--answers-file", "scratch/answers.json", "--extra"], [verb, "--answers-file", "scratch/answers.json", "--rewrite-answers"], [verb, "--rewrite-answers", "--answer-1", "a", "--answer-2", "b", "--answer-3", "c", "--answer-4", "d"], [verb, "--force"]]) {
      assert.equal(sanctionedPipelineStateArgs(args, root), false, args.join(" "));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("AGY18-P1-6: the shell guard admits materialize-push-threat-model --answers-file scratch/<file>", async () => {
  const { sanctionedPipelineStateArgs } = await import("../lib/guard/sanctioned-args-scripts.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agy18-p1-6-threat-")));
  try {
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "scratch", "answers.json"), "{}");
    const verb = "materialize-push-threat-model";
    assert.equal(sanctionedPipelineStateArgs([verb, "--answers-file", "scratch/answers.json"], root), true);
    assert.equal(sanctionedPipelineStateArgs([verb, "--answers-file", "project/answers.json"], root), false);
    assert.equal(sanctionedPipelineStateArgs([verb, "--answers-file", "scratch/missing.json"], root), false);
    assert.equal(sanctionedPipelineStateArgs([verb, "--answers-file"], root), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C68 D8 R14 (b), second producer: the guard forgets a shown signing command whenever a later tool result holds `proof-present` and the proof path. The awaitSignature readback of
// inspect, push-init and push-prepare holds both (`waitAction.expected.statuses: ["proof-present"]` and `proofPath`), so a readback taken AFTER the command was shown, before the
// wait, made a correct flow meet GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN. Only the wait's own completed result (`"status":"proof-present"`) is a finished ceremony.
test("C68-D8 R14 the guard keeps a shown signing command across a readback that merely names proof-present, and still resets after a completed wait", async () => {
  const { claudeProofWaitVisibilityRefusal } = await import("../lib/guard/po-commands.mjs");
  const { awaitSignatureFields, commandText, proofWaitCommand } = await import("../lib/signed-proof-wait.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "push-init-guard-")));
  try {
    mkdirSync(join(root, "scratch"), { recursive: true });
    const proof = "scratch/critical-push-proof-0123456789ab.json";
    const wait = commandText(proofWaitCommand(root, proof, 570));
    const transcriptPath = join(root, "claude-session.jsonl");
    const write = (records) => writeFileSync(transcriptPath, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
    const said = (text) => ({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "text", text }] } });
    const result = (text) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: text }] } });
    const shown = "Now from you: run this one command in your own terminal.\nnode /plugin/scripts/po-human-approval.mjs authorize-critical --kind push --repo-root /p";
    const readback = JSON.stringify({ awaitSignature: awaitSignatureFields({ root, proofPath: proof, signCommand: "node sign-this" }) });
    assert.ok(readback.includes("proof-present") && readback.includes(proof), "the readback names both tokens");
    const refusal = (records) => { write(records); return claudeProofWaitVisibilityRefusal({ input: { tool_name: "Bash", tool_input: { command: wait, run_in_background: true }, transcript_path: transcriptPath }, command: wait, root, toolName: "Bash", runner: "claude" }); };
    assert.equal(refusal([said(shown), result(readback)]), null, "a readback taken after the command was shown does not make the PO's command unseen");
    assert.equal(refusal([said(shown), result(JSON.stringify({ status: "refused", code: "PROOF-WAIT-TIMEOUT", proofPath: proof })), result(readback)]), null, "nor does one after a silent timeout");
    assert.equal(refusal([said(shown), result(JSON.stringify({ status: "proof-present", proofPath: proof }))]), null, "ADR-0128 Decision 2 retired proof-wait visibility refusal");
    assert.equal(refusal([result(readback)]), null, "ADR-0128 Decision 2 retired proof-wait visibility refusal");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C73 S8 (AC-264 is the closest existing accepted criterion, Spec unchanged; greenfield 2026-11-30 E4): the printed signing and wait commands named the absolute interpreter path (process.execPath) while every other step says `node`.
// The printed text (signAndWaitPair, poNow) says `node`; the structured waitAction keeps the absolute executable because a runner that spawns an action without a shell may not resolve a bare `node` (the Codex sandbox EPERM
// measured in the onboarding actions, pinned across the repository as "never a hardcoded node").
test("C73 S8 E4: the printed signing and wait commands say node while the structured waitAction keeps the absolute interpreter, and the guard still reads the printed wait", async () => {
  const { claudeProofWaitVisibilityRefusal } = await import("../lib/guard/po-commands.mjs");
  const { awaitSignatureFields, commandText, proofWaitCommand } = await import("../lib/signed-proof-wait.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "push-init-node-text-")));
  try {
    mkdirSync(join(root, "scratch"), { recursive: true });
    const proof = "scratch/push-proof-0123456789abcdef.json";
    const fields = awaitSignatureFields({ root, proofPath: proof });
    assert.equal(fields.waitAction.executable, process.execPath, "the structured action keeps the absolute interpreter");
    assert.match(fields.signAndWaitPair, /proof-wait\.mjs/u, "Waiter v2 auto includes proof-wait.mjs in signAndWaitPair");
    assert.doesNotMatch(awaitSignatureFields({ root, proofPath: proof, signatureWaitMode: "off" }).signAndWaitPair, /proof-wait\.mjs/u, "off mode drops proof-wait.mjs from signAndWaitPair");
    const unwrap = (text) => text.replace(/'\nCMD=\$\{CMD\}'/gu, "");
    assert.match(unwrap(fields.signAndWaitPair), /po-human-approval\.mjs['"]?\s+sign-intent/u, "the derived signing line names sign-intent");
    assert.match(unwrap(fields.poNow), /po-human-approval\.mjs['"]?\s+sign-intent/u, "poNow names sign-intent");
    const unwrapPs = (text) => text.replace(/'\r?\n\$CMD \+= '/gu, "");
    const isWsl = process.platform !== "win32" && typeof process.env.WSL_DISTRO_NAME === "string" && /^[A-Za-z0-9._-]{1,64}$/u.test(process.env.WSL_DISTRO_NAME);
    if (process.execPath !== "node") {
      for (const text of [fields.commands.posix, commandText(fields.waitAction)]) assert.equal(text.includes(process.execPath), false, "no absolute interpreter path in POSIX or waitAction printed text");
      if (isWsl) assert.equal(unwrapPs(fields.commands.windows).includes(process.execPath), true, "WSL PowerShell command keeps the absolute WSL node path");
      else for (const text of [fields.signAndWaitPair, fields.poNow, fields.commands.windows]) assert.equal(text.includes(process.execPath), false, "no absolute interpreter path in non-WSL printed text");
    }
    assert.equal(commandText({ executable: "git", argv: ["status"] }), "git status", "another executable is printed as it is");
    const wait = commandText(fields.waitAction);
    assert.ok(wait.startsWith("node "), wait);
    assert.equal(wait, commandText(proofWaitCommand(root, proof, Number(fields.waitAction.argv[fields.waitAction.argv.indexOf("--timeout") + 1]))));
    const transcriptPath = join(root, "claude-session.jsonl");
    writeFileSync(transcriptPath, `${JSON.stringify({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "text", text: fields.poNow }] } })}\n`);
    const refusal = claudeProofWaitVisibilityRefusal({ input: { tool_name: "Bash", tool_input: { command: wait, run_in_background: true }, transcript_path: transcriptPath }, command: wait, root, toolName: "Bash", runner: "claude" });
    assert.equal(refusal, null, "the printed wait with node is admitted once the signing command is in the visible text");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: chains all three steps (reconciliation, gate-satisfiability, push-prepare) in one call, reaches signature-required", () => {
  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "harness", "scripts"), { recursive: true });
    writeFileSync(join(root, "harness", "scripts", "check-doc-reconciliation.mjs"), "// fixture placeholder, never executed -- run is injected\n");
    let reconciliationCalls = 0;
    const run = (executable, argv) => {
      reconciliationCalls += 1;
      return { status: 0, stdout: "Doc reconciliation: fixture pass.\n", stderr: "" };
    };
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main", base: "HEAD~1", candidate: "HEAD",
      run, satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
    });
    assert.equal(result.outcome, "signature-required", JSON.stringify(result, null, 2));
    assert.equal(reconciliationCalls, 1, "reconciliation must run exactly once, not zero, not repeated");
    assert.equal(result.steps.length, 3);
    assert.deepEqual(result.steps.map((step) => step.id), ["doc-reconciliation", "push-gate-satisfiability", "push-prepare"]);
    for (const step of result.steps) assert.equal(step.ok, true, JSON.stringify(step));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: blocking push with a declined, foreign, or absent pre-push backstop fails before approval preparation", () => {
  const root = freshFixtureRoot();
  try {
    for (const hookStatus of ["install", "decline", "foreign-owner", "unresolved"]) {
      let prepareCalls = 0;
      const result = drivePushInit({
        rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
        assessPushHookBackstop: () => ({
          blocking: true, backed: false, code: "UNBACKED_GATE",
          message: "UNBACKED_GATE: gates.push is blocking, but the generated pre-push backstop is not current.",
          remedy: "install or resolve ownership", hook: { status: hookStatus },
        }),
        pushPrepareReport: () => { prepareCalls += 1; throw new Error("must not prepare approval"); },
      });
      assert.equal(result.outcome, "precondition-unmet", hookStatus);
      assert.deepEqual(result.steps.map((step) => step.id), ["push-hook-backstop"]);
      assert.equal(result.checks[0].status, "UNBACKED_GATE");
      assert.equal(result.checks[0].hook.status, hookStatus);
      assert.equal(prepareCalls, 0, hookStatus);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: terminal-free global chat preparation returns chat-ready without signature ceremony", () => {
  const root = freshFixtureRoot();
  try {
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(),
      prepareDeps: prepareDepsAllGreen({ readHumanApprovalMode: () => ({ mode: "chat", scope: "global" }) }),
      pushPrepareReport: () => chatPrepareResult("chat-attributed-unattested"),
    });
    assert.equal(result.outcome, "chat-ready", JSON.stringify(result));
    assert.equal(result.humanApproval, "chat-attributed-unattested");
    assert.deepEqual(result.approvePushLines, ["Step: agent approve-push", "chat confirmation"]);
    assert.equal(result.gitPushLine, "Step: agent push");
    assert.equal(Object.hasOwn(result, "signatureCommand"), false);
    assert.equal(Object.hasOwn(result, "followOn"), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: legacy attended chat preparation returns chat-ready and preserves chat mode", () => {
  const root = freshFixtureRoot();
  try {
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(),
      pushPrepareReport: () => chatPrepareResult("chat"),
    });
    assert.equal(result.outcome, "chat-ready", JSON.stringify(result));
    assert.equal(result.humanApproval, "chat");
    assert.deepEqual(result.approvePushLines, ["Step: agent approve-push", "chat confirmation"]);
    assert.equal(Object.hasOwn(result, "signatureCommand"), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: signature preparation keeps the existing signature-required output", () => {
  const root = freshFixtureRoot();
  try {
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
    });
    assert.equal(result.outcome, "signature-required", JSON.stringify(result));
    assert.ok(result.signatureCommand.lines.length > 0);
    assert.equal(Object.hasOwn(result, "approvePushLines"), false);
    assert.match(result.humanGate, /end the turn/u, "CGF-07/22: the wait for a human is named as a stop, not as something to poll");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// AC-108 (closest accepted criterion), CGR-19 / CGF-19: the named notices of the prepare report (a repository mode that does not match the push
// target, an unchanged threat-model template) reach the driver's result; they are advice, so the outcome stays what it was.
test("drivePushInit: the prepare report's notices are carried into the result and move neither the outcome nor the checks", async () => {
  const { pushPrepareReport: real } = await import("./push-prepare.mjs");
  const notices = [{ id: "repository-mode", code: "PUSH-REPOSITORY-MODE-MISMATCH", message: "named notice" }];
  const root = freshFixtureRoot();
  try {
    const drive = (withNotices) => drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
      pushPrepareReport: (...args) => {
        const prepared = real(...args);
        if (withNotices) prepared.report.notices = notices; else delete prepared.report.notices;
        return prepared;
      },
    });
    const noted = drive(true);
    assert.equal(noted.outcome, "signature-required", JSON.stringify(noted));
    assert.deepEqual(noted.notices, notices);
    assert.equal(Object.hasOwn(drive(false), "notices"), false, "no notice, no field");
    const unmet = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      assessPushGateSatisfiability: () => ({ ok: true, report: { satisfiable: true, checks: [] } }),
      pushPrepareReport: () => ({ ok: true, report: { ready: false, notices, checks: [{ id: "working-tree-clean", ok: false, message: "dirty" }] } }),
    });
    assert.equal(unmet.outcome, "precondition-unmet");
    assert.deepEqual(unmet.notices, notices, "a refused preparation still shows its notices");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C28-ONBOARDING-QUESTIONS (AC-108), friction 4 (PO decision 2026-11-10): the transport of the push (which SSH key, or the credential helper) is asked ONCE at the
// first push setup and remembered in the machine-local file, never in a tracked file; every later push-init reads it. Fixture values are fake.
test("C28-ONBOARDING-QUESTIONS: the push transport is asked once, remembered machine-locally and read back by later pushes; the outcome never moves", async () => {
  const { readMachinePlane } = await import("../lib/machine-plane.mjs");
  const root = freshFixtureRoot();
  const home = realpathSync(mkdtempSync(join(tmpdir(), "c28-transport-home-")));
  try {
    const transportDeps = { homedirFn: () => home };
    const drive = (extra = {}) => drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(), transportDeps, ...extra,
    });
    const asked = drive();
    assert.equal(asked.outcome, "signature-required", "advice: the outcome is the one it was");
    assert.equal(asked.transport.status, "unasked");
    assert.equal(asked.transport.remote, "origin");
    assert.match(asked.transport.question, /once/u);
    assert.match(asked.transport.question, /SSH key|credential helper/u);
    const flagAt = asked.transport.applyAction.argv.indexOf("--transport-kind");
    assert.ok(flagAt > 0 && asked.transport.applyAction.argv[0].endsWith("push-init.mjs"), "the answer is one run of this same driver");
    assert.ok(asked.transport.applyAction.argv.includes("--transport-reference"));
    assert.equal(asked.transport.applyAction.mutation, true);
    assert.equal(readMachinePlane(transportDeps).status, "absent", "asking writes nothing");
    const keyFile = join(home, ".ssh", "id_fixture_key");
    mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, "");
    const answered = drive({ transport: { kind: "ssh-key", reference: keyFile } });
    assert.equal(answered.outcome, "signature-required");
    assert.equal(answered.transport.status, "recorded-now");
    assert.deepEqual(readMachinePlane(transportDeps).plane.pushTransport.origin, { kind: "ssh-key", reference: keyFile });
    const later = drive();
    assert.equal(later.transport.status, "recorded");
    assert.equal(later.transport.kind, "ssh-key");
    assert.equal(later.transport.reference, keyFile);
    assert.equal(Object.hasOwn(later.transport, "question"), false, "asked once, never again");
    assert.equal(drive({ transport: { kind: "ssh-key", reference: "" } }).transport.status, "refused", "a refused answer is typed and writes nothing");
    assert.equal(readMachinePlane(transportDeps).plane.pushTransport.origin.reference, keyFile);
    const missingKey = drive({ transport: { kind: "ssh-key", reference: join(home, ".ssh", "missing_key") } });
    assert.equal(missingKey.outcome, "precondition-unmet");
    assert.equal(missingKey.transport.code, "PUSH-TRANSPORT-KEY-MISSING");
    assert.equal(readMachinePlane(transportDeps).plane.pushTransport.origin.reference, keyFile, "a missing key path writes nothing");
    // The fixture root has no .git; whatever repository files exist must not carry the transport (it lives only in the machine file).
    const gitConfig = join(root, ".git", "config");
    if (existsSync(gitConfig)) assert.doesNotMatch(readFileSync(gitConfig, "utf8"), /id_fixture_key/u, "nothing about the transport lands in the repository");
    assert.equal(readFileSync(join(home, ".agent-pipeline", "machine.json"), "utf8").includes("id_fixture_key"), true, "it lives in the machine-local file");
    // The checkpoint lane does not carry the question.
    assert.equal(Object.hasOwn(driveCheckpointPushInit({ rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/x", run: () => ({ status: 0, stdout: "" }) }), "transport"), false);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});

// C75 M2 (R-20; AC-264 is the closest existing accepted criterion, Spec unchanged). In the Codex greenfield the push needed a temporary SSH config and a narrower hand-made form although push-init had
// recorded the key. When the recorded transport is an SSH key, every push line this driver prints carries that identity as ONE named form; any other transport, or none, leaves the line as it was.
test("C75 M2 (R-20): a recorded SSH key is named in the printed push line as one exact form; no record, another transport or an unsafe key path leaves the line unchanged", async () => {
  const { recordPushTransport } = await import("../lib/machine-plane.mjs");
  const root = freshFixtureRoot();
  const home = realpathSync(mkdtempSync(join(tmpdir(), "r20-transport-home-")));
  try {
    const transportDeps = { homedirFn: () => home };
    const drive = (extra = {}) => drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(), transportDeps, ...extra,
    });
    const plain = drive();
    const { renderHumanCopySafeCommand, boundedCopySafeCommand } = await import("../lib/copy-safe-command.mjs");
    const { tokenizeArgv } = await import("../lib/git-cmd.mjs");
    const plainLine = plain.followOn.gitPushLine;
    const render = (argv) => renderHumanCopySafeCommand({ label: "agent push", executable: "git", argv }).text;
    assert.equal(plainLine, render(["push", "origin", "HEAD:refs/heads/main"]), "the fixture's own push line is the plain agent push block");
    assert.equal(Object.hasOwn(plain, "pushIdentity"), false, "no record, no named identity");
    const keyFile = join(home, ".ssh", "id_fixture_key");
    mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, "");
    const identity = `ssh -i ${keyFile} -o IdentitiesOnly=yes`;
    const named = drive({ transport: { kind: "ssh-key", reference: keyFile } });
    assert.equal(named.outcome, "signature-required", "advice only: the outcome never moves");
    const namedArgv = ["-c", `core.sshCommand=${identity}`, "push", "origin", "HEAD:refs/heads/main"];
    assert.equal(named.followOn.gitPushLine, render(namedArgv));
    assert.notEqual(named.followOn.gitPushLine, plainLine);
    // The single-line form of that exact argv is what the guard reads: one -c option whose value is the exact identity, then push <remote> <source>:<ref>.
    assert.deepEqual(tokenizeArgv(boundedCopySafeCommand({ executable: "git", argv: namedArgv }).command), ["git", ...namedArgv]);
    assert.deepEqual(named.pushIdentity, { status: "named", form: "git -c core.sshCommand", sshCommand: identity, remote: "origin" });
    assert.equal(JSON.stringify(named).includes("PRIVATE KEY"), false, "a key's content is never read");
    // The same step prints its readback: target identity (where it can be derived) and the pushed candidate are checked by one record command.
    assert.equal(named.readback.executable, "node");
    assert.ok(named.readback.argv[0].endsWith("publication-readback.mjs"), JSON.stringify(named.readback));
    const noIdentity = drive({ prepareDeps: { ...prepareDepsAllGreen(), resolveSecurityRemoteIdentity: () => ({ ok: false, reason: "remote-missing" }) } });
    assert.deepEqual(noIdentity.readback.argv.slice(1), ["record", "--root", noIdentity.root, "--remote", "origin", "--destination", "refs/heads/main"], "no derivable target identity: the flag is omitted, never invented");
    const withTarget = drive({ prepareDeps: { ...prepareDepsAllGreen(), resolveSecurityRemoteIdentity: () => ({ ok: true, repositorySha256: "a".repeat(64) }) } });
    assert.deepEqual(withTarget.readback.argv.slice(-2), ["--target-sha256", "a".repeat(64)]);
    assert.equal(withTarget.readback.argv.includes("--candidate"), false, "an ordinary push is read back against HEAD");
    assert.equal(drive().followOn.gitPushLine, named.followOn.gitPushLine, "a later run reads the record back");
    // A home-relative reference is printed resolved, never as `~`.
    recordPushTransport("origin", { kind: "ssh-key", reference: "~/.ssh/id_fixture_key" }, transportDeps);
    assert.equal(drive().pushIdentity.sshCommand, identity);
    // Another transport, and a key path the form cannot carry, keep today's line and say why in a typed field.
    recordPushTransport("origin", { kind: "credential-helper", reference: "gh" }, transportDeps);
    const helper = drive();
    assert.equal(helper.followOn.gitPushLine, plainLine);
    assert.equal(Object.hasOwn(helper, "pushIdentity"), false);
    const spaced = join(home, "key dir", "id_fixture_key");
    mkdirSync(dirname(spaced), { recursive: true });
    writeFileSync(spaced, "");
    recordPushTransport("origin", { kind: "ssh-key", reference: spaced }, transportDeps);
    const unsafe = drive();
    assert.equal(unsafe.followOn.gitPushLine, plainLine);
    assert.equal(unsafe.pushIdentity.status, "no-named-form");
    assert.match(unsafe.pushIdentity.repair, /configured route|no space/u);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});

// C75 AJ (follow-up of AD, PO tile A8; closest accepted criterion AC-264): where an independent evidence store is configured, the printed readback command carries --audit-store; without one it is the command it always was. Written before the change.
test("C75 AJ push-init prints --audit-store in the readback command when a store is configured and omits it otherwise", async () => {
  const root = freshFixtureRoot(); const store = join(tmpdir(), "aj-push-init-evidence-store");
  try {
    const drive = (extra = {}) => drivePushInit({ rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main", satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(), ...extra });
    const plain = drive(); assert.equal(plain.readback.argv.includes("--audit-store"), false, "no store configured: the command is unchanged");
    const withStore = drive({ auditStore: store }); assert.equal(withStore.outcome, plain.outcome, "advice only: the outcome never moves");
    assert.deepEqual(withStore.readback.argv.slice(-2), ["--audit-store", store]);
    assert.deepEqual(withStore.readback.argv.slice(0, -2), plain.readback.argv, "the store flag is appended, nothing else changed");
    for (const bad of ["relative/store", "", `${root}/inside`, 7]) assert.equal(drive({ auditStore: bad }).readback.argv.includes("--audit-store"), false, `${bad}: an unusable store is never printed`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C75 AK2 (PO tile 2026-12-03; closest accepted criterion AC-264): the store of the machine plane is printed when no store is passed. Written before the change.
test("C75 AK2 push-init prints the machine-plane audit store in the readback command, an explicit store wins, an invalid setting prints none", async () => {
  const outsideAuditStore = (name) => {
    const candidate = join(tmpdir(), name);
    for (let probe = candidate; ; probe = dirname(probe)) {
      if (existsSync(join(probe, ".git"))) return join(parse(candidate).root, name);
      if (dirname(probe) === probe) return candidate;
    }
  };
  const root = freshFixtureRoot(); const store = outsideAuditStore("ak2-push-init-plane-store"); const home = realpathSync(mkdtempSync(join(tmpdir(), "ak2-push-init-home-")));
  const plane = (auditStore) => { mkdirSync(join(home, ".agent-pipeline"), { recursive: true }); writeFileSync(join(home, ".agent-pipeline", "machine.json"), `${JSON.stringify({ schema: "pipeline.machine-plane.v1", poKeyDirectory: null, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: "2026-12-03T00:00:00.000Z", auditStore })}\n`); };
  const saved = process.env.PIPELINE_AUDIT_STORE; delete process.env.PIPELINE_AUDIT_STORE;
  try {
    const drive = (extra = {}) => drivePushInit({ rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main", satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(), machinePlaneDeps: { homedirFn: () => home }, ...extra });
    assert.equal(drive().readback.argv.includes("--audit-store"), false, "no setting: the command is unchanged");
    plane(store); assert.deepEqual(drive().readback.argv.slice(-2), ["--audit-store", store]);
    const other = outsideAuditStore("ak2-push-init-flag-store"); assert.deepEqual(drive({ auditStore: other }).readback.argv.slice(-2), ["--audit-store", other], "the explicit option wins");
    plane("relative/store"); assert.equal(drive().readback.argv.includes("--audit-store"), false, "an invalid setting is never printed");
  } finally { if (saved !== undefined) process.env.PIPELINE_AUDIT_STORE = saved; rmSync(root, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});

// C73 G2 (CX11; AC-264 is the closest existing accepted criterion, Spec unchanged). Measured in a Codex run: the SSH key failed, HTTPS through the GitHub CLI credential helper worked, and push-init only asked "SSH key or credential helper".
// The one read-only probe is `gh auth status`, taken as an exit status only (its text names the account and is never read), bounded in time, and only where the question is asked.
test("C73 G2 (CX11): where the GitHub CLI is signed in, the transport question leads with the working credential helper; no gh, a failing gh or a throwing probe leave the question as it was, and the probe never leaks its output", async () => {
  const root = freshFixtureRoot();
  const home = realpathSync(mkdtempSync(join(tmpdir(), "c73-g2-transport-home-")));
  try {
    const drive = (ghAuthStatus) => drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(), transportDeps: { homedirFn: () => home, ...(ghAuthStatus === undefined ? {} : { ghAuthStatus }) },
    });
    let calls = 0;
    const signedIn = drive(() => { calls += 1; return { status: 0, stdout: "Logged in to github.com account LEAKED-ACCOUNT-NAME (keyring)" }; });
    assert.equal(calls, 1);
    assert.equal(signedIn.transport.status, "unasked");
    assert.match(signedIn.transport.question, /^The GitHub CLI is signed in on this machine \(`gh auth status` exited 0\)/u);
    assert.ok(signedIn.transport.question.indexOf("credential helper") < signedIn.transport.question.indexOf("SSH key"), "the working transport comes first");
    assert.deepEqual(signedIn.transport.workingTransport, { kind: "credential-helper", reference: "gh" });
    assert.equal(JSON.stringify(signedIn).includes("LEAKED-ACCOUNT-NAME"), false, "the probe's text is never read into the result");
    assert.ok(signedIn.transport.applyAction.argv.includes("--transport-kind"), "the answer is still the one run of this driver");
    for (const [name, probe] of [["gh signed out", () => ({ status: 1 })], ["gh absent", () => ({ status: null, error: new Error("ENOENT") })], ["a throwing probe", () => { throw new Error("boom"); }]]) {
      const plain = drive(probe);
      assert.equal(plain.transport.status, "unasked", name);
      assert.match(plain.transport.question, /^Ask the PO once, now/u, name);
      assert.equal(Object.hasOwn(plain.transport, "workingTransport"), false, name);
    }
    drivePushInit({ rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main", satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(), transport: { kind: "configured-default", reference: null }, transportDeps: { homedirFn: () => home, ghAuthStatus: () => { calls += 1; return { status: 0 }; } } });
    assert.equal(calls, 1, "an answered question does not probe again");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});

test("C28-ONBOARDING-QUESTIONS: --transport-kind / --transport-reference parse as one answer or not at all", () => {
  const base = ["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/main"];
  const ok = parseArgs([...base, "--transport-kind", "ssh-key", "--transport-reference", "/home/f/.ssh/id_fixture"]);
  assert.deepEqual(ok.transport, { kind: "ssh-key", reference: "/home/f/.ssh/id_fixture" });
  assert.deepEqual(parseArgs([...base, "--transport-kind", "configured-default"]).transport, { kind: "configured-default", reference: null });
  assert.deepEqual(parseArgs([...base, "--transport-kind", "credential-helper", "--transport-reference", "manager"]).transport, { kind: "credential-helper", reference: "manager" });
  assert.equal(parseArgs(base).transport, undefined);
  for (const extra of [["--transport-kind", "ssh-key"], ["--transport-reference", "k"], ["--transport-kind", "password", "--transport-reference", "k"],
    ["--transport-kind", "configured-default", "--transport-reference", "k"], ["--transport-kind", "ssh-key", "--transport-reference", "--root"]]) {
    assert.ok(parseArgs([...base, ...extra]).error, JSON.stringify(extra));
  }
  const seen = [];
  main([...base, "--transport-kind", "ssh-key", "--transport-reference", "id_fixture"], { write: () => {}, writeError: () => {}, drive: (options) => { seen.push(options); return { outcome: "usage-error" }; } });
  assert.deepEqual(seen[0].transport, { kind: "ssh-key", reference: "id_fixture" });
});

test("C30K-K23: a missing --transport-reference says what the value is per kind and shows one example; usage explains it", () => {
  const base = ["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/main"];
  const ssh = parseArgs([...base, "--transport-kind", "ssh-key"]).error;
  assert.match(ssh, /^ssh-key requires --transport-reference/);
  assert.match(ssh, /path of the private key file/);
  assert.match(ssh, /never its content/);
  assert.match(ssh, /--transport-kind ssh-key --transport-reference <path-to-private-key-file>/);
  const helper = parseArgs([...base, "--transport-kind", "credential-helper"]).error;
  assert.match(helper, /^credential-helper requires --transport-reference/);
  assert.match(helper, /name of the configured Git credential helper/);
  assert.match(helper, /--transport-kind credential-helper --transport-reference <helper-name>/);
  assert.equal(parseArgs([...base, "--transport-kind", "configured-default", "--transport-reference", "k"]).error, "configured-default takes no --transport-reference");
  assert.match(usage(), /ssh-key: path of the private key file/);
  assert.match(usage(), /credential-helper: name of the configured Git credential helper/);
});

test("drivePushInit: a proof that can be watched is handed over with its wait action, so the human reports nothing back; without one the turn ends", async () => {
  const { pushPrepareReport: real } = await import("./push-prepare.mjs");
  const waitAction = { executable: "node", argv: ["proof-wait.mjs"] };
  const root = freshFixtureRoot();
  try {
    const drive = (awaitSignature) => drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
      pushPrepareReport: (...args) => {
        const prepared = real(...args);
        if (awaitSignature) prepared.report.awaitSignature = { waitAction }; else delete prepared.report.awaitSignature;
        return prepared;
      },
    });
    const watched = drive(true);
    assert.equal(watched.outcome, "signature-required", JSON.stringify(watched));
    assert.deepEqual(watched.awaitSignature.waitAction, waitAction);
    // C102-W5 (Waiter v2): push-init delegates humanGate wait guidance to pushPrepareWaitGuidance (auto default and off opt-out).
    assert.match(watched.humanGate, /run_in_background: true/u);
    assert.match(watched.humanGate, /WaitMsBeforeAsync: 500/u);
    assert.match(watched.humanGate, /exec_command/u);
    assert.match(watched.humanGate, /yield_time_ms >= 600000/u);
    assert.match(watched.humanGate, /nothing to paste back/iu);
    assert.equal(PROOF_WAIT_MAX_WINDOWS, 1);
    assert.match(watched.humanGate, /Polling ends after this one timeout/u);
    assert.match(watched.humanGate, /end the turn with one line/u, "a wait that ended without a proof still stops");
    const unwatched = drive(false);
    assert.equal(Object.hasOwn(unwatched, "awaitSignature"), false);
    assert.doesNotMatch(unwatched.humanGate, /waitAction/u);
    assert.match(unwatched.humanGate, /end the turn/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C68 D1 (R14 + A17; AC-264 is the closest existing accepted criterion, Spec unchanged): the push step that prints the signing command also hands over the wait in the order the guard needs, and says plainly that nothing is pasted back.
test("C68-D1 R14 drivePushInit: the signature stop names the order (command text first, then the background wait) and that the PO pastes nothing back", async () => {
  const { pushPrepareReport: real } = await import("./push-prepare.mjs");
  const { awaitSignatureFields } = await import("../lib/signed-proof-wait.mjs");
  const root = freshFixtureRoot();
  try {
    const driveMode = (signatureWaitMode) => drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
      pushPrepareReport: (...args) => { const prepared = real(...args); prepared.report.awaitSignature = awaitSignatureFields({ root, proofPath: "scratch/critical-push-proof-0123456789ab.json", signCommand: "node sign-this", signatureWaitMode }); return prepared; },
    });
    const watched = driveMode(undefined);
    assert.equal(watched.outcome, "signature-required", JSON.stringify(watched));
    assert.equal(watched.awaitSignature.signatureWaitMode, "auto");
    assert.match(watched.humanGate, /awaitSignature\.poNow[^.]*message/u, "the command text comes first");
    assert.match(watched.humanGate, /run_in_background: true/u);
    assert.match(watched.humanGate, /WaitMsBeforeAsync: 500/u);
    assert.equal(watched.signatureCommand.executedByDriver, false);
    assert.match(watched.humanGate, /nothing to paste back/iu);
    assert.match(watched.awaitSignature.afterSigning, /paste back the proof/iu);
    const offMode = driveMode("off");
    assert.equal(offMode.awaitSignature.signatureWaitMode, "off");
    assert.match(offMode.humanGate, /end your turn and wait for the PO's chat reply/u);
    assert.match(offMode.humanGate, /Never launch any background or blocking foreground proof-wait command/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C73 G2 (CX5, B10 rest; AC-264 is the closest existing accepted criterion, Spec unchanged): the push stop's gate text names the Codex form of the wait and the exit code of a timed-out wait wherever it prints the status.
test("C73 G2 (CX5, B10 rest) drivePushInit: the signature stop names the Codex foreground wait and that a timed-out wait is status awaiting-signature with exit code 0", async () => {
  const { pushPrepareReport: real } = await import("./push-prepare.mjs");
  const { awaitSignatureFields } = await import("../lib/signed-proof-wait.mjs");
  const root = freshFixtureRoot();
  try {
    const watched = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
      pushPrepareReport: (...args) => { const prepared = real(...args); prepared.report.awaitSignature = awaitSignatureFields({ root, proofPath: "scratch/critical-push-proof-0123456789ab.json", signCommand: "node sign-this" }); return prepared; },
    });
    assert.equal(watched.outcome, "signature-required", JSON.stringify(watched));
    assert.match(watched.humanGate, /foreground exec_command/u);
    assert.match(watched.humanGate, /yield_time_ms >= 600000/u);
    assert.match(watched.humanGate, /570s window/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C72 W2-E (B10 rest; PO tile B10, AC-264 is the closest existing accepted criterion, Spec unchanged): waiting for the PO is the expected state of this step, so the result says `awaiting-signature` and the exit stays 0,
// and a wait that ran out (PROOF-WAIT-TIMEOUT) is named as that same state, never as a failure of the push step.
test("C72 W2-E B10: the signature stop ends with status awaiting-signature, exit 0, and says a timed-out wait is the same state", async () => {
  const { pushPrepareReport: real } = await import("./push-prepare.mjs");
  const { awaitSignatureFields } = await import("../lib/signed-proof-wait.mjs");
  const root = freshFixtureRoot();
  try {
    const watched = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
      pushPrepareReport: (...args) => { const prepared = real(...args); prepared.report.awaitSignature = awaitSignatureFields({ root, proofPath: "scratch/critical-push-proof-0123456789ab.json", signCommand: "node sign-this" }); return prepared; },
    });
    assert.equal(watched.outcome, "signature-required");
    assert.equal(watched.status, "awaiting-signature");
    assert.match(watched.humanGate, /proof-present arrives/u);
    assert.match(watched.humanGate, /Polling ends after this one timeout/u);
    const out = [];
    const status = main(["--root", root, "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], { write: (text) => out.push(text), writeError: () => {}, drive: () => watched });
    assert.equal(status, 0, "an expected waiting state is no failing exit");
    assert.equal(JSON.parse(out.join("")).status, "awaiting-signature");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: precondition failure remains precondition-unmet and has no chat or signature terminal output", () => {
  const root = freshFixtureRoot();
  try {
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      assessPushGateSatisfiability: () => ({ ok: true, report: { satisfiable: true, checks: [] } }),
      pushPrepareReport: () => ({ ok: true, report: { ready: false, checks: [{ id: "working-tree-clean", ok: false, message: "dirty" }] } }),
    });
    assert.equal(result.outcome, "precondition-unmet", JSON.stringify(result));
    assert.equal(Object.hasOwn(result, "signatureCommand"), false);
    assert.equal(Object.hasOwn(result, "approvePushLines"), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("push-init CLI exit status accepts chat-ready and signature-required, but rejects precondition-unmet", () => {
  const args = ["--root", "/fixture", "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"];
  for (const [outcome, expectedStatus] of [["chat-ready", 0], ["signature-required", 0], ["precondition-unmet", 1]]) {
    let stdout = "";
    const status = main(args, {
      write: (value) => { stdout += value; },
      writeError: () => {},
      drive: () => ({ schema: "pipeline.push-init.v1", outcome }),
    });
    assert.equal(status, expectedStatus, `${outcome}: ${stdout}`);
    // QG-04 restatement (C19-G5): the result now carries the additive typed `runbook` link of the push path. Every
    // pre-existing field is still compared exactly; the link is checked for its own shape and stripped before that.
    const { runbook, ...printed } = JSON.parse(stdout);
    assert.equal(runbook.path, "runbooks/push-path.v1.json");
    assert.equal(runbook.step, "driver");
    assert.match(runbook.digest, /^[0-9a-f]{64}$/u);
    assert.deepEqual(printed, { schema: "pipeline.push-init.v1", outcome });
  }
});

test("drivePushInit: reconciliation accepts WSL EPERM only after status zero, while non-zero and status-less results stop fail-closed", () => {
  const eperm = Object.assign(new Error("sandbox transport completed late"), { code: "EPERM" });
  const cases = [
    { run: () => ({ status: 0, stdout: "pass\n", stderr: "", error: eperm }), outcome: "signature-required" },
    { run: () => ({ status: 1, stdout: "", stderr: "failed" }), outcome: "precondition-unmet" },
    { run: () => ({ status: 2, stdout: "ADR-0001: unreconciled\n", stderr: "findings", error: eperm }), outcome: "precondition-unmet", retainedOutput: "findings\nADR-0001: unreconciled" },
    { run: () => ({ stdout: "", stderr: "missing status" }), outcome: "precondition-unmet" },
  ];
  for (const { run, outcome, retainedOutput } of cases) {
    const root = freshFixtureRoot();
    try {
      mkdirSync(join(root, "harness", "scripts"), { recursive: true });
      writeFileSync(join(root, "harness", "scripts", "check-doc-reconciliation.mjs"), "// fixture\n");
      const result = drivePushInit({
        rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main", base: "HEAD~1", candidate: "HEAD",
        run, satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
      });
      assert.equal(result.outcome, outcome, JSON.stringify(result));
      if (retainedOutput) assert.equal(result.checks[0].message, retainedOutput);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test("drivePushInit: layer 1b is skipped, not failed, when the project has no harness/scripts/check-doc-reconciliation.mjs", () => {
  const root = freshFixtureRoot();
  try {
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
    });
    assert.equal(result.outcome, "signature-required", JSON.stringify(result, null, 2));
    // No reconciliation step was pushed at all -- nothing to run against.
    assert.deepEqual(result.steps.map((step) => step.id), ["push-gate-satisfiability", "push-prepare"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: missing reconciliation base reports it with policy checks and stops before the later commit report", () => {
  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "harness", "scripts"), { recursive: true });
    writeFileSync(join(root, "harness", "scripts", "check-doc-reconciliation.mjs"), "// fixture\n");
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
    });
    assert.equal(result.outcome, "precondition-unmet");
    assert.equal(result.checks[0].id, "doc-reconciliation");
    assert.equal(result.checks[0].status, "base-required");
    assert.deepEqual(result.steps.map((step) => step.id), ["push-gate-satisfiability"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: harness/scripts/check-doc-reconciliation.mjs present, --base supplied but --candidate omitted reports that precondition and never invents HEAD (NVA-B-PUSHINIT-1)", () => {
  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "harness", "scripts"), { recursive: true });
    writeFileSync(join(root, "harness", "scripts", "check-doc-reconciliation.mjs"), "// fixture\n");
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main", base: "HEAD~1",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
    });
    assert.equal(result.outcome, "precondition-unmet");
    assert.equal(result.checks[0].id, "doc-reconciliation");
    assert.equal(result.checks[0].status, "candidate-required");
    assert.deepEqual(result.steps.map((step) => step.id), ["push-gate-satisfiability"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// DoD 2 -- THE MOST IMPORTANT PROPERTY: the driver stops at the signature and cannot
// pass it. Guard-level backstop for the exact same command lives in
// guard-lifecycle-ready.test.mjs (NVA-V4-PUSHDRIVER); this is the driver's own structural
// half of the property.
// ---------------------------------------------------------------------------

test("drivePushInit: the signature-required outcome never carries a driver-executable action, for the real authorize-critical command", () => {
  const root = freshFixtureRoot();
  try {
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
    });
    assert.equal(result.outcome, "signature-required");
    assert.equal(result.signatureCommand.executedByDriver, false);
    assert.equal(result.followOn.executedByDriver, false);
    // The command IS the real one (proves this is not a no-op stub) --
    assert.ok(result.signatureCommand.lines.some((line) => line.includes("po-human-approval.mjs")));
    assert.ok(result.signatureCommand.lines.some((line) => line.includes("authorize-critical")));
    // -- and nothing in `steps` (the property actually EXECUTED) ever names it.
    for (const step of result.steps) {
      assert.equal(JSON.stringify(step).includes("po-human-approval"), false, JSON.stringify(step));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: push-init.mjs's own source never imports or spawns po-human-approval.mjs -- no code path could reach it", () => {
  const source = readFileSync(fileURLToPath(new URL("./push-init.mjs", import.meta.url)), "utf8");
  // The header comment names it in prose ("THE SIGNATURE BOUNDARY"); a real `import`/spawn
  // reference would additionally show up as the literal module specifier below -- absent here.
  assert.doesNotMatch(source, /["'`]\.\/po-human-approval\.mjs["'`]/u, "push-init.mjs must never import po-human-approval.mjs directly");
});

// ---------------------------------------------------------------------------
// DoD 3: a failing precondition stops the driver with that precondition named, rather than
// proceeding. Four named cases: dirty tree, stale verify evidence, missing threat model,
// unavailable trust anchor.
// ---------------------------------------------------------------------------

test("drivePushInit: dirty working tree stops at push-prepare's own check, named, even though gate-satisfiability does not check it", () => {
  const root = freshFixtureRoot();
  try {
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(),
      prepareDeps: prepareDepsAllGreen({ gitStatus: () => " M dirty.mjs\n" }),
    });
    assert.equal(result.outcome, "precondition-unmet");
    assert.equal(result.checks.length, 1);
    assert.equal(result.checks[0].id, "working-tree-clean");
    assert.equal(result.checks[0].ok, false);
    assert.equal(result.steps.map((step) => step.id).includes("push-prepare"), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: stale verify evidence is reported by the cheap preflight while push-prepare still collects its independent checks", () => {
  const root = freshFixtureRoot();
  try {
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen({
        readFile: (path) => {
          if (path.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "k", publicKeySha256: "a".repeat(64), humanName: "Tester" });
          if (path.endsWith("verify-latest.json")) return JSON.stringify({ exitCode: 0, commit: "stale-commit-sha" });
          if (path === "/fake/calibration.json") return JSON.stringify({ verify: "node harness/scripts/verify.mjs" });
          throw new Error(`unexpected read: ${path}`);
        },
      }),
      prepareDeps: prepareDepsAllGreen(),
    });
    assert.equal(result.outcome, "precondition-unmet");
    // The ONLY failing check -- proves this fixture isolates exactly the one precondition
    // under test, not a side effect of an unrelated fixture gap.
    assert.deepEqual(result.checks.map((check) => check.id), ["verify-evidence-bound"], JSON.stringify(result.checks));
    assert.deepEqual(result.steps.map((step) => step.id), ["push-gate-satisfiability", "push-prepare"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: missing push-threat-model.md is reported while push-prepare still collects its independent checks", () => {
  const root = freshFixtureRoot();
  try {
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen({ exists: (path) => path.endsWith("trust-policy.json") }),
      prepareDeps: prepareDepsAllGreen(),
    });
    assert.equal(result.outcome, "precondition-unmet");
    assert.equal(result.checks.some((check) => check.id === "push-threat-model-materialized"), true, JSON.stringify(result.checks));
    assert.deepEqual(result.steps.map((step) => step.id), ["push-gate-satisfiability", "push-prepare"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: one run returns failures from satisfiability and push-prepare together", () => {
  const root = freshFixtureRoot();
  try {
    let prepareOptions = null;
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      assessPushGateSatisfiability: () => ({
        ok: true,
        report: {
          satisfiable: false,
          checks: [
            { id: "verify-contract-configured", ok: false, message: "verify missing" },
            { id: "push-threat-model-materialized", ok: false, message: "threat model missing" },
          ],
        },
      }),
      pushPrepareReport: (_argv, _deps, options) => {
        prepareOptions = options;
        return {
          ok: true,
          report: {
            ready: false,
            checks: [
              { id: "working-tree-clean", ok: false, message: "tree dirty" },
              { id: "security-evidence", ok: false, message: "security evidence missing" },
            ],
          },
        };
      },
    });
    assert.equal(result.outcome, "precondition-unmet");
    assert.deepEqual(result.steps.map((step) => step.id), ["push-gate-satisfiability", "push-prepare"]);
    assert.deepEqual(result.checks.map((check) => check.id), [
      "verify-contract-configured",
      "push-threat-model-materialized",
      "working-tree-clean",
      "security-evidence",
    ]);
    assert.deepEqual(prepareOptions, { foldPendingApprovalWrite: false });
    assert.equal(result.recovery.schema, "pipeline.push-init-recovery.v1");
    assert.equal(result.recovery.status, "action-required");
    assert.deepEqual(result.recovery.blockers.map((check) => check.id), result.checks.map((check) => check.id));
    assert.deepEqual(result.recovery.retryAction.argv.slice(1), [
      "--root", root, "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main",
    ]);
    assert.equal(result.recovery.retryAction.mutation, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit: an onboarding-set machine-plane anchor resolves the key directory without disclosing it in the signature instructions", () => {
  const root = freshFixtureRoot();
  try {
    let satisfiabilityAnchorReads = 0;
    let prepareAnchorReads = 0;
    const tofuPolicy = () => ({ ok: true, trustAnchor: null, trustAnchors: null });
    const machinePlane = () => ({
      status: "valid",
      plane: { poKeyDirectory: "/external/po-dir" },
    });
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen({
        readCriticalHumanProofPolicy: tofuPolicy,
        resolveLocalOperatorKeyAnchor: () => {
          satisfiabilityAnchorReads += 1;
          return { keyReference: "fixture-operator-key", publicKeySha256: "a".repeat(64) };
        },
        readMachinePlane: machinePlane,
      }),
      prepareDeps: prepareDepsAllGreen({
        readCriticalHumanProofPolicy: tofuPolicy,
        resolveLocalOperatorKeyAnchor: () => {
          prepareAnchorReads += 1;
          return { keyReference: "fixture-operator-key", publicKeySha256: "a".repeat(64) };
        },
        readMachinePlane: machinePlane,
      }),
    });
    assert.equal(result.outcome, "signature-required", JSON.stringify(result, null, 2));
    assert.deepEqual(result.steps.map((step) => step.id), ["push-gate-satisfiability", "push-prepare"]);
    assert.equal(satisfiabilityAnchorReads, 1, "the cheap preflight must resolve the onboarding-set operator anchor");
    assert.equal(prepareAnchorReads, 1, "push-prepare must independently resolve the same operator anchor");
    assert.equal(result.signatureCommand.executedByDriver, false);
    const instructions = result.signatureCommand.lines.join("\n");
    assert.ok(instructions.includes("The configured approval directory is resolved automatically."), JSON.stringify(result.signatureCommand));
    assert.equal(instructions.includes("/external/po-dir"), false, JSON.stringify(result.signatureCommand));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// DoD 4: re-entrancy -- running the driver twice from the same state does not double-
// execute a step. Every underlying check is read-only by construction (see push-init.mjs's
// own header comment), so this is a stronger, byte-identity property, not merely "no
// crash on retry".
// ---------------------------------------------------------------------------

test("drivePushInit: re-entrant -- two consecutive calls from unchanged state produce byte-identical results, and each runs the spawned step exactly once", () => {
  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "harness", "scripts"), { recursive: true });
    writeFileSync(join(root, "harness", "scripts", "check-doc-reconciliation.mjs"), "// fixture\n");
    let calls = 0;
    const run = () => { calls += 1; return { status: 0, stdout: "ok\n", stderr: "" }; };
    const args = {
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main", base: "HEAD~1", candidate: "HEAD",
      run, satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen(),
    };
    const first = drivePushInit(args);
    const second = drivePushInit(args);
    assert.deepEqual(first, second);
    assert.equal(calls, 2, "exactly one reconciliation spawn per invocation -- 2 invocations, 2 calls, never more");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// Real-repo integration: the one genuinely spawned step (check-doc-reconciliation.mjs),
// run for real, against this repository's own real HEAD -- mirrors push-prepare.test.mjs's
// own D3 exception. This repository's own reconciliation state can legitimately change over
// time (it did: commit b84fd343 turned a real finding this check used to fail into a pass),
// so this test asserts the INVARIANT that holds either way rather than one fixed shape:
// step 1 is always the real spawn, argv[0] always names the real script, and the driver's
// own verdict must be retained, never guessed. A failure remains named and the commit-neutral
// satisfiability preflight still runs. The later record-commit preparation does not run until
// reconciliation is green, so one result never mixes substantive S and record R findings.
// A pass must never reappear as a failing reconciliation check.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Reproduce-first regression: NVA-B-PUSHINIT-1. The checker's own contract requires
// --candidate and --record-ref to be able to differ (a record naming candidate X cannot
// live inside X's own tree). Before the fix, drivePushInit has no `candidate`/`recordRef`
// input at all -- buildReconciliationArgv() always emits the literal "HEAD" and never
// emits --record-ref, so the two collapse onto the same commit and the check is
// unsatisfiable by construction. This fixture is a REAL, already-reconciled range in this
// repository's own history (commit 8681046622... is the candidate named in an existing
// docs/doc-reconciliation.md section, and it is an ancestor of the current real HEAD, which
// serves as --record-ref by the checker's own default) -- proving the check CAN pass when
// given the two refs it actually needs, which the driver could not previously supply.
// ---------------------------------------------------------------------------

test("drivePushInit: real repo -- an explicit candidate distinct from the record-ref lets layer 1b actually pass (NVA-B-PUSHINIT-1 regression)", () => {
  const result = drivePushInit({
    rootDir: REPO_ROOT, by: "tester", remote: "origin", destination: "refs/heads/main",
    base: "56e91858d96f9d58db75c306424b79c256c1fe74",
    candidate: "8681046622dc23956b760ba93552793b3d983193",
    // record-ref intentionally omitted: defaults to HEAD, which descends from the candidate
    // above and carries the already-reconciled record for it.
  });
  const reconciliationStep = result.steps[0];
  assert.equal(reconciliationStep.id, "doc-reconciliation", JSON.stringify(result, null, 2));
  assert.equal(reconciliationStep.exitCode, 0, JSON.stringify(reconciliationStep));
  assert.equal(reconciliationStep.ok, true, JSON.stringify(reconciliationStep));
});

test("drivePushInit: real repo -- layer 1b actually spawns check-doc-reconciliation.mjs and surfaces ITS real verdict, never a guess", () => {
  const result = drivePushInit({ rootDir: REPO_ROOT, by: "tester", remote: "origin", destination: "refs/heads/main", base: "HEAD~1", candidate: "HEAD" });
  // Layer 1b is always step 1, and it is a real spawn against the real script, not a guess --
  // true regardless of the reconciliation outcome.
  assert.ok(result.steps.length >= 1, "layer 1b must always run and be recorded as step 1");
  const reconciliationStep = result.steps[0];
  assert.equal(reconciliationStep.id, "doc-reconciliation");
  assert.equal(reconciliationStep.executable, "node");
  assert.equal(reconciliationStep.argv[0], join(REPO_ROOT, RECONCILIATION_SCRIPT_RELATIVE_PATH));
  assert.equal(typeof reconciliationStep.exitCode, "number", "a real subprocess always reports a numeric exit code");

  if (reconciliationStep.ok === false) {
    // The real script's own real failure is surfaced with the commit-neutral policy preflight;
    // the R-bound push preparation is intentionally deferred.
    assert.equal(result.outcome, "precondition-unmet", JSON.stringify(result, null, 2));
    assert.deepEqual(result.steps.map((step) => step.id), ["doc-reconciliation", "push-gate-satisfiability"]);
    const surfaced = result.checks.find((check) => check.id === "doc-reconciliation");
    assert.equal(surfaced?.ok, false);
    assert.equal(typeof surfaced?.message, "string");
    assert.ok(surfaced.message.length > 0, "the surfaced verdict must carry the real script's own message, not a placeholder");
  } else {
    // The real script's own real pass: the driver must have continued past layer 1b on the
    // strength of THAT verdict -- never stopping at step 1 as though it failed, and never
    // re-reporting doc-reconciliation as a failing check further down.
    assert.equal(reconciliationStep.exitCode, 0);
    assert.ok(result.steps.length > 1, "a passing real verdict must let the driver continue past layer 1b, never stop as if it failed");
    assert.ok(["precondition-unmet", "error", "signature-required"].includes(result.outcome), result.outcome);
    if (result.outcome === "precondition-unmet") {
      assert.equal(result.checks.some((check) => check.id === "doc-reconciliation"), false, "layer 1b already passed; it must not resurface as a failing check");
    }
  }
});

test("drivePushInit: a failed S-to-R reconciliation never invokes the R-bound preparation report", () => {
  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "harness", "scripts"), { recursive: true });
    writeFileSync(join(root, "harness", "scripts", "check-doc-reconciliation.mjs"), "// fixture\n");
    let prepareCalls = 0;
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      base: "base", candidate: "substantive-S", recordRef: "record-R",
      run: () => ({ status: 2, stdout: "", stderr: "unreconciled" }),
      satisfiabilityDeps: satisfiabilityDepsAllGreen(),
      pushPrepareReport: () => { prepareCalls += 1; throw new Error("must not run"); },
    });
    assert.equal(result.outcome, "precondition-unmet");
    assert.equal(prepareCalls, 0);
    assert.deepEqual(result.steps.map((step) => step.id), ["doc-reconciliation", "push-gate-satisfiability"]);
    assert.equal(result.checks[0].id, "doc-reconciliation");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// N25 / D208: the final guard-push architecture currency check, asked early through the same function.
test("drivePushInit (N25): a stale architecture map is its own failed check naming contract, concept map and remedy, and approval preparation cannot fold", () => {
  const root = freshFixtureRoot();
  try {
    const staleContracts = [{ type: "architecture-map-stale", module: "core", target: "architecture/map/core.md", contract: "src/contract.mjs", contractCommit: "a".repeat(40), mapCommit: "b".repeat(40) }];
    let prepareOptions = null;
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      inspectArchitectureCurrency: () => ({ ok: true, applicable: true, stale: true, stalenessDebt: [], staleContracts }),
      satisfiabilityDeps: satisfiabilityDepsAllGreen(),
      pushPrepareReport: (argv, deps, options) => { prepareOptions = options; return chatPrepareResult("chat"); },
    });
    assert.equal(result.outcome, "precondition-unmet", JSON.stringify(result));
    const check = result.checks.find((entry) => entry.id === "architecture-map-currency");
    assert.ok(check, JSON.stringify(result.checks));
    assert.equal(check.ok, false);
    assert.equal(check.status, "architecture-map-stale");
    assert.ok(check.message.includes("src/contract.mjs") && check.message.includes("architecture/map/core.md"), check.message);
    assert.match(check.remedy, /update the concept map in architecture\/map\/core\.md/u);
    assert.deepEqual(prepareOptions, { foldPendingApprovalWrite: false }, "a stale map must not let preparation commit onto HEAD");
    assert.ok(result.recovery.blockers.some((blocker) => blocker.id === "architecture-map-currency" && /src\/contract\.mjs/u.test(blocker.message)));
    assert.equal(result.recovery.retryAction.argv.includes("--root"), true, "the retry is the same push-init invocation");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit (N25): only the stale verdict is an early check -- a structurally unverifiable map stays the final guard's refusal; a never-adopted repository adds no check and no step", () => {
  const root = freshFixtureRoot();
  try {
    const unverifiable = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      inspectArchitectureCurrency: () => ({ ok: false, reason: "candidate architecture map has no concepts" }),
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), pushPrepareReport: () => chatPrepareResult("chat"),
    });
    assert.equal(unverifiable.outcome, "chat-ready", JSON.stringify(unverifiable));
    assert.equal(unverifiable.steps.some((step) => /architecture/u.test(step.id)), false);
    const none = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      inspectArchitectureCurrency: () => ({ ok: true, applicable: false, commit: HEAD, tree: HEAD, stalenessDebt: [] }),
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), pushPrepareReport: () => chatPrepareResult("chat"),
    });
    assert.equal(none.outcome, "chat-ready", JSON.stringify(none));
    assert.equal(none.steps.some((step) => /architecture/u.test(step.id)), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// N33 D (D212): early detection. push-init names every Critic-required dispatch record that has no covering Critic evidence, with the
// next command, before the push gates (and the feature close) do. Advisory only: the outcome, the exit status and every check are unchanged.
// ---------------------------------------------------------------------------

const N33B_COMMAND = "node <plugin-root>/scripts/dispatch-record-write.mjs --repo-root <repo-root> --critic-addendum <request.json>";
function n33bRequiredRecord(root, taskId, commitSha) {
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [commitSha], candidateCommit: commitSha, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["a.txt"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  mkdirSync(join(root, "evidence"), { recursive: true });
  writeFileSync(join(root, `evidence/dispatch-record-${taskId}.json`), `${JSON.stringify(record)}\n`);
}
/** A real, remote-less repository with two commits, so the default coverage inspection derives its range from git. */
function n33bPushRepo() {
  const root = freshFixtureRoot();
  const git = (...args) => { const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); };
  git("init", "-q");
  const commit = (name) => { writeFileSync(join(root, "a.txt"), `${name}\n`); git("add", "a.txt"); git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", name); return git("rev-parse", "HEAD"); };
  const first = commit("first");
  const second = commit("second");
  return { root, first, second };
}
const n33bDrive = (root, extra = {}) => drivePushInit({
  rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
  satisfiabilityDeps: satisfiabilityDepsAllGreen(), pushPrepareReport: () => chatPrepareResult("chat"),
  inspectArchitectureCurrency: () => ({ ok: true, applicable: false }), assessPushHookBackstop: () => ({ blocking: false }), ...extra,
});

test("drivePushInit (N33 D): an injected inspection result is carried as one advisory line on the ready outcome and on the refused one, and changes neither", () => {
  const root = freshFixtureRoot();
  try {
    const listing = { records: [{ taskId: "N33B-ONE", recordPath: "evidence/dispatch-record-N33B-ONE.json", recordSha256: "d".repeat(64), candidateCommit: "e".repeat(40), appliedRow: "T1" }], totalCount: 1, unavailable: null };
    const plain = n33bDrive(root);
    assert.equal(plain.outcome, "chat-ready", JSON.stringify(plain));
    assert.equal(Object.hasOwn(plain, "criticCoverageAdvisory"), false, "a repository with nothing uncovered is silent");
    const ready = n33bDrive(root, { inspectCriticCoverage: () => listing });
    assert.equal(ready.outcome, "chat-ready");
    assert.deepEqual(ready.steps, plain.steps, "advisory, not a step");
    assert.equal(ready.criticCoverageAdvisory.code, "CRITIC-COVERAGE-PENDING");
    assert.deepEqual(ready.criticCoverageAdvisory.records.map((entry) => entry.taskId), ["N33B-ONE"]);
    assert.equal(ready.criticCoverageAdvisory.command, N33B_COMMAND);
    assert.ok(ready.criticCoverageAdvisory.line.includes("N33B-ONE") && ready.criticCoverageAdvisory.line.includes(N33B_COMMAND) && !ready.criticCoverageAdvisory.line.includes("\n"));
    const { criticCoverageAdvisory: _advisory, ...rest } = ready;
    assert.deepEqual(rest, plain);
    const refused = n33bDrive(root, { inspectCriticCoverage: () => listing, pushPrepareReport: () => ({ ok: true, report: { ready: false, checks: [{ id: "working-tree-clean", ok: false, message: "dirty" }] }, lines: {} }) });
    assert.equal(refused.outcome, "precondition-unmet");
    assert.deepEqual(refused.checks.map((check) => check.id), ["working-tree-clean"], "the advisory is never a check and never a blocker");
    assert.ok(refused.criticCoverageAdvisory, "the refused outcome carries it too");
    assert.equal(refused.recovery.blockers.some((blocker) => /critic-coverage/iu.test(blocker.id)), false);
    const unavailable = n33bDrive(root, { inspectCriticCoverage: () => { throw new Error("evaluation exploded"); } });
    assert.equal(unavailable.outcome, "chat-ready", "an evaluation that cannot run never flips the outcome");
    assert.equal(unavailable.criticCoverageAdvisory.code, "CRITIC-COVERAGE-UNAVAILABLE");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit (N33 D): the default inspection runs the shared coverage evaluation, names the uncovered record with the next command, and is re-entrant", () => {
  const repo = n33bPushRepo();
  try {
    n33bRequiredRecord(repo.root, "N33B-PUSH-1", repo.second);
    const first = n33bDrive(repo.root);
    assert.equal(first.outcome, "chat-ready", JSON.stringify(first));
    assert.deepEqual(first.criticCoverageAdvisory.records.map((entry) => entry.taskId), ["N33B-PUSH-1"]);
    assert.equal(first.criticCoverageAdvisory.records[0].recordPath, "evidence/dispatch-record-N33B-PUSH-1.json");
    assert.equal(first.criticCoverageAdvisory.command, N33B_COMMAND);
    assert.deepEqual(n33bDrive(repo.root), first, "two calls from unchanged state are byte-identical");
  } finally { rmSync(repo.root, { recursive: true, force: true }); }
});

test("drivePushInit (N33 D): with --base only the records of base..HEAD are named", () => {
  const repo = n33bPushRepo();
  try {
    n33bRequiredRecord(repo.root, "N33B-BEFORE-BASE", repo.first);
    n33bRequiredRecord(repo.root, "N33B-IN-RANGE", repo.second);
    const ranged = n33bDrive(repo.root, { base: repo.first, candidate: repo.second });
    assert.deepEqual(ranged.criticCoverageAdvisory.records.map((entry) => entry.taskId), ["N33B-IN-RANGE"]);
    const unbounded = n33bDrive(repo.root);
    assert.deepEqual(unbounded.criticCoverageAdvisory.records.map((entry) => entry.taskId).sort(), ["N33B-BEFORE-BASE", "N33B-IN-RANGE"]);
  } finally { rmSync(repo.root, { recursive: true, force: true }); }
});

test("drivePushInit (N33 D): a usage error carries no advisory, and the printed ready result carries it and keeps exit status 0", () => {
  const repo = n33bPushRepo();
  try {
    n33bRequiredRecord(repo.root, "N33B-PUSH-1", repo.second);
    const usage = drivePushInit({ rootDir: repo.root, by: "", remote: "origin", destination: "refs/heads/main" });
    assert.equal(usage.outcome, "usage-error");
    assert.equal(Object.hasOwn(usage, "criticCoverageAdvisory"), false);
    let printed = "";
    const code = main(["--root", repo.root, "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], {
      write: (text) => { printed += text; }, writeError: () => {},
      drive: (options) => n33bDrive(options.rootDir),
    });
    assert.equal(code, 0);
    assert.equal(JSON.parse(printed).criticCoverageAdvisory.records[0].taskId, "N33B-PUSH-1");
  } finally { rmSync(repo.root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// N27b / D206: delivery of the verified candidate when HEAD is ahead only by handover or Critic-export commits.
// ---------------------------------------------------------------------------

const VERIFIED = "c".repeat(40);
const DELIVERY_ELIGIBLE = {
  eligible: true, verifiedCommit: VERIFIED, headCommit: HEAD, approvalBound: true,
  laterCommits: [{ commit: "d".repeat(40), kind: "handover" }, { commit: "e".repeat(40), kind: "critic-export" }],
};
const staleVerifiedDeps = () => satisfiabilityDepsAllGreen({
  readFile: (path) => {
    if (path.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "k", publicKeySha256: "a".repeat(64), humanName: "Tester" });
    if (path.endsWith("verify-latest.json")) return JSON.stringify(verifyEvidenceFixture(VERIFIED));
    if (path === "/fake/calibration.json") return JSON.stringify({ verify: "node harness/scripts/verify.mjs" });
    throw new Error(`unexpected read: ${path}`);
  },
});

test("drivePushInit (N27b): a stale verified candidate that the delivery assessment accepts returns the typed outcome naming the exact push of the verified commit", () => {
  const root = freshFixtureRoot();
  try {
    let prepareCalls = 0;
    const asked = [];
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: staleVerifiedDeps(),
      assessVerifiedCandidateDelivery: (input) => { asked.push(input); return DELIVERY_ELIGIBLE; },
      pushPrepareReport: () => { prepareCalls += 1; throw new Error("must not run: the verified commit is not HEAD"); },
    });
    assert.equal(result.outcome, "deliver-verified-candidate", JSON.stringify(result));
    assert.equal(asked.length, 1);
    assert.equal(asked[0].remote, "origin");
    assert.equal(asked[0].destination, "refs/heads/main");
    assert.equal(prepareCalls, 0);
    assert.equal(result.verifiedCommit, VERIFIED);
    assert.equal(result.headCommit, HEAD);
    assert.deepEqual(result.pushAction, { executable: "git", argv: ["-C", resolve(root), "push", "origin", `${VERIFIED}:refs/heads/main`] });
    assert.ok(result.gitPushLine.includes(`push origin ${VERIFIED}:refs/heads/main`), result.gitPushLine);
    assert.deepEqual(result.laterCommits.map((entry) => entry.kind), ["handover", "critic-export"]);
    assert.match(result.laterCommitsRoute, /keep their own route/u);
    assert.equal(result.checks, undefined, "an accepted delivery is not a failed precondition");
    assert.equal(result.recovery, undefined);
    assert.equal(result.signatureCommand, undefined, "the driver still never presents a signature for a commit it did not prepare");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("drivePushInit (N27b): without an accepted delivery assessment, or with any OTHER failed check, today's precondition refusal is unchanged", () => {
  const root = freshFixtureRoot();
  try {
    const ineligible = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: staleVerifiedDeps(), prepareDeps: prepareDepsAllGreen(),
      assessVerifiedCandidateDelivery: () => ({ eligible: false, reason: "a code commit lies between" }),
    });
    assert.equal(ineligible.outcome, "precondition-unmet", JSON.stringify(ineligible));
    assert.equal(ineligible.checks.some((check) => check.id === "verify-evidence-bound" && check.status === "stale-commit"), true, JSON.stringify(ineligible.checks));
    const other = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: { ...staleVerifiedDeps(), exists: (path) => path.endsWith("trust-policy.json") }, prepareDeps: prepareDepsAllGreen(),
      assessVerifiedCandidateDelivery: () => DELIVERY_ELIGIBLE,
    });
    assert.equal(other.outcome, "precondition-unmet", "a missing threat model also blocks the push of the verified commit: not offered");
    assert.equal(other.checks.some((check) => check.id === "push-threat-model-materialized"), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C70 X (T1 S2; AC-264): a HEAD that the recorded merged approval (one signature over the accepted candidate) admits is ready to push with no signature to present.
test("drivePushInit (C70 X): a HEAD admitted by the recorded merged approval reaches the typed merged-ready outcome with the push line and no signature command", () => {
  const root = freshFixtureRoot();
  try {
    const merged = { acceptedCommit: "a".repeat(40), deliveryTip: HEAD, featureId: "demo-feature" };
    const result = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen({ mergedFollowUpAdmission: () => merged }),
    });
    assert.equal(result.outcome, "merged-ready", JSON.stringify(result));
    assert.deepEqual(result.mergedFollowUp, merged);
    assert.match(result.gitPushLine, /Step: agent push/u);
    assert.equal(Object.hasOwn(result, "signatureCommand"), false, "no second signature is presented");
    assert.equal(Object.hasOwn(result, "subjectSha256"), false);
    const other = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(), prepareDeps: prepareDepsAllGreen({ mergedFollowUpAdmission: () => null }),
    });
    assert.equal(other.outcome, "signature-required", "a HEAD the approval does not admit keeps the signing step");
    let stdout = "";
    const status = main(["--root", "/fixture", "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], { write: (value) => { stdout += value; }, writeError: () => {}, drive: () => ({ schema: "pipeline.push-init.v1", outcome: "merged-ready" }) });
    assert.equal(status, 0, stdout);
    const refused = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: staleVerifiedDeps(), prepareDeps: prepareDepsAllGreen(), assessVerifiedCandidateDelivery: () => ({ eligible: false }),
    });
    assert.ok(refused.recovery.retryAction.expected.outcomes.includes("merged-ready"), JSON.stringify(refused.recovery.retryAction.expected));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("push-init CLI (N27b): the delivery outcome is a ready-to-act result and exits 0; the retry action lists it among the outcomes a retry may reach", () => {
  const args = ["--root", "/fixture", "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"];
  let stdout = "";
  const status = main(args, { write: (value) => { stdout += value; }, writeError: () => {}, drive: () => ({ schema: "pipeline.push-init.v1", outcome: "deliver-verified-candidate" }) });
  assert.equal(status, 0, stdout);
  const root = freshFixtureRoot();
  try {
    const refused = drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: staleVerifiedDeps(), prepareDeps: prepareDepsAllGreen(),
      assessVerifiedCandidateDelivery: () => ({ eligible: false }),
    });
    assert.ok(refused.recovery.retryAction.expected.outcomes.includes("deliver-verified-candidate"), JSON.stringify(refused.recovery.retryAction.expected));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// The anchor: one replay of the consumer sequence in a temporary repository with a local bare remote and the REAL generated
// pre-push hook as the gate. Trust assumption: a commit reachable from the local remote-tracking refs of the same remote
// counts as published (what a push or fetch recorded there).
const EXPORT_PACKET = "a".repeat(32);
function deliveryRepo(label, { codeCommitBetween = false } = {}) {
  const base = mkdtempSync(join(SCRATCH, `push-init-delivery-${label}-`));
  const remote = join(base, "remote.git");
  const root = join(base, "work");
  const sh = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  mkdirSync(remote); mkdirSync(root);
  sh(remote, "init", "-q", "--bare", "-b", "main");
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.email", "goldfish@example.invalid");
  sh(root, "config", "user.name", "Goldfish");
  const commitFile = (path, text, message) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    sh(root, "add", path);
    sh(root, "commit", "-q", "-m", message);
    return sh(root, "rev-parse", "HEAD");
  };
  writeFileSync(join(root, ".git", "info", "exclude"), "/.claude/\n/evidence/\n");
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n");
  writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({ project: "fixture", handover: "docs/state.md", verify: "node verify.mjs" }));
  // QG-04 restatement (C19 D4a): the fixture has an active push approval, so the push threat model must exist before the push gate; it
  // belongs to the init commit, ahead of the verified candidate, exactly where the gate's repair text asks for it.
  commitFile("project/push-threat-model.md", "# Push threat model\n\nFixture threat model for the delivery anchor.\n", "docs: push threat model");
  const preMerge = commitFile("README.md", "fixture\n", "init");
  sh(root, "remote", "add", "origin", remote);
  sh(root, "push", "-q", "origin", "main");
  // The generated hook, from the live library, as the git-level gate (the hook is installed after the bootstrap push).
  const hookDir = join(root, ".git", "agent-pipeline", "pre-push-hook");
  mkdirSync(hookDir, { recursive: true });
  const implPath = join(hookDir, "impl.mjs");
  writeFileSync(implPath, renderImpl(join(REPO_ROOT, "plugins", "pipeline-core", "lib")));
  writeFileSync(join(root, ".git", "hooks", "pre-push"), renderShim(implPath));
  chmodSync(join(root, ".git", "hooks", "pre-push"), 0o755);
  const approve = (forCommit, destination) => {
    writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", pushApproval: { lastApproved: { forCommit, destination, remote: "origin" } } }));
  };
  const verify = (commit) => {
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence", "verify-latest.json"), JSON.stringify({ exitCode: 0, commit }));
  };
  const verified = commitFile("src/feature.txt", "reviewed feature\n", "feat: the verified candidate");
  verify(verified); approve(verified, "refs/heads/staging");
  const push = (...refspecs) => spawnSync("git", ["-C", root, "push", "origin", ...refspecs], { encoding: "utf8", timeout: 60000 });
  const staging = push(`${verified}:refs/heads/staging`);
  const record = { stagingPush: staging };
  if (codeCommitBetween) commitFile("src/extra.txt", "an unreviewed code change\n", "fix: a code commit after the candidate");
  commitFile("docs/state.md", "handover after the staging push\n", "docs: handover");
  const tree = sh(root, "rev-parse", `${verified}^{tree}`);
  const receipt = { packetId: EXPORT_PACKET, candidate: { commit: verified, tree }, reviewPass: true, findingCount: 0 };
  const receiptBytes = packetCanonicalJson(receipt);
  const report = "# Critic\n\nNo findings.\n";
  const exportDir = `specs/anchor-feature/evidence/critic/${EXPORT_PACKET}`;
  mkdirSync(join(root, exportDir), { recursive: true });
  writeFileSync(join(root, exportDir, "receipt.json"), receiptBytes);
  writeFileSync(join(root, exportDir, "report.md"), report);
  writeFileSync(join(root, exportDir, "index.json"), packetCanonicalJson({
    schema: "pipeline.session-critic-evidence-index.v1", packetId: EXPORT_PACKET, candidate: receipt.candidate,
    receiptSha256: createHash("sha256").update(receiptBytes).digest("hex"), reportSha256: createHash("sha256").update(report).digest("hex"),
    reviewPass: true, findingCount: 0,
  }));
  sh(root, "add", exportDir);
  sh(root, "commit", "-q", "-m", "docs: export the consumed Critic review");
  return {
    base, root, remote, preMerge, verified, sh, push, record, approve, verify, receipt,
    head: sh(root, "rev-parse", "HEAD"),
    readCriticReceipt: () => ({ receipt }),
    drive: (extra = {}) => drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      assessPushHookBackstop: () => ({ blocking: true, backed: true }),
      inspectArchitectureCurrency: () => ({ ok: true, applicable: false }),
      readCriticReceipt: () => ({ receipt }),
      satisfiabilityDeps: satisfiabilityDepsAllGreen({
        resolveHeadCommit: () => sh(root, "rev-parse", "HEAD"),
        readFile: (path) => {
          if (path.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "k", publicKeySha256: "a".repeat(64), humanName: "Tester" });
          if (path.endsWith("verify-latest.json")) return JSON.stringify(verifyEvidenceFixture(verified));
          if (path === "/fake/calibration.json") return JSON.stringify({ verify: "node harness/scripts/verify.mjs" });
          throw new Error(`unexpected read: ${path}`);
        },
      }),
      prepareDeps: prepareDepsAllGreen({ gitHead: () => sh(root, "rev-parse", "HEAD") }),
      ...extra,
    }),
  };
}

test("N27 anchor: staging push, handover and Critic-export commits, rollback tag, then push-init for main names the verified-commit push and that push passes", () => {
  const repo = deliveryRepo("anchor");
  try {
    assert.equal(repo.record.stagingPush.status, 0, `staging push of the verified candidate must pass the hook: ${repo.record.stagingPush.stderr}`);
    // The rollback tag on the pre-merge main commit: already published, so no Verify and no approval for that old commit.
    repo.sh(repo.root, "tag", "rollback/2026-10-30-block1", repo.preMerge);
    const tag = repo.push("refs/tags/rollback/2026-10-30-block1");
    assert.equal(tag.status, 0, `the rollback tag must pass the generated hook without an operator route: ${tag.stderr}`);
    assert.equal(spawnSync("git", ["--git-dir", repo.remote, "rev-parse", "refs/tags/rollback/2026-10-30-block1^{commit}"], { encoding: "utf8" }).stdout.trim(), repo.preMerge);
    // The approval for main is bound to the verified candidate; HEAD has moved on by two evidence-only commits.
    repo.approve(repo.verified, "refs/heads/main");
    const result = repo.drive();
    assert.equal(result.outcome, "deliver-verified-candidate", JSON.stringify(result, null, 2));
    assert.equal(result.verifiedCommit, repo.verified);
    assert.equal(result.headCommit, repo.head);
    assert.deepEqual(result.laterCommits.map((entry) => entry.kind), ["handover", "critic-export"]);
    const delivered = spawnSync(result.pushAction.executable, result.pushAction.argv, { encoding: "utf8", timeout: 60000 });
    assert.equal(delivered.status, 0, `the named push of the verified commit must pass the generated hook: ${delivered.stderr}`);
    assert.equal(spawnSync("git", ["--git-dir", repo.remote, "rev-parse", "refs/heads/main"], { encoding: "utf8" }).stdout.trim(), repo.verified);
    // No circle: once the verified commit is on the remote, the later commits keep their own route and push-init no longer offers it.
    const again = repo.drive({ prepareDeps: prepareDepsAllGreen({ gitHead: () => repo.head }) });
    assert.notEqual(again.outcome, "deliver-verified-candidate", JSON.stringify(again, null, 2));
  } finally { rmSync(repo.base, { recursive: true, force: true }); }
});

test("C69-I7 push-init offers the verified-commit delivery for destination A after destination B was approved later (ADR-0077 D2)", () => {
  const repo = deliveryRepo("per-destination");
  try {
    const at = Date.now();
    const store = (destination, offsetMs) => {
      const written = writeCriticalApproval({
        gitCommonDir: join(repo.root, ".git"), kind: "push",
        approval: { approvedBy: "Human", approvedAt: new Date(at + offsetMs).toISOString(), forCommit: repo.verified, remote: "origin", destination },
      });
      assert.equal(written.ok, true, JSON.stringify(written));
    };
    store("refs/heads/main", 0);
    store("refs/heads/other", 1000);
    const result = repo.drive();
    assert.equal(result.outcome, "deliver-verified-candidate", JSON.stringify(result, null, 2));
    assert.equal(result.verifiedCommit, repo.verified);
    const third = repo.drive({ destination: "refs/heads/third" });
    assert.notEqual(third.outcome, "deliver-verified-candidate", JSON.stringify(third, null, 2));
  } finally { rmSync(repo.base, { recursive: true, force: true }); }
});

test("N27 negative pins: a code commit between the verified candidate and HEAD keeps stale-commit; a release tag stays refused, published or not", () => {
  const repo = deliveryRepo("negative", { codeCommitBetween: true });
  try {
    repo.approve(repo.verified, "refs/heads/main");
    const result = repo.drive();
    assert.equal(result.outcome, "precondition-unmet", JSON.stringify(result, null, 2));
    assert.equal(result.checks.some((check) => check.id === "verify-evidence-bound" && check.status === "stale-commit"), true, JSON.stringify(result.checks));
    assert.equal(result.pushAction, undefined);
    repo.sh(repo.root, "tag", "v1.2.3", repo.head);
    const unpublished = repo.push("refs/tags/v1.2.3");
    assert.notEqual(unpublished.status, 0, "a release tag on an unpublished commit stays refused");
    assert.match(unpublished.stderr, /BLOCKED \(agent-pipeline pre-push hook\)/);
    repo.sh(repo.root, "tag", "v1.2.4", repo.preMerge);
    const published = repo.push("refs/tags/v1.2.4");
    assert.notEqual(published.status, 0, "a release tag stays gated even on a published commit");
    repo.sh(repo.root, "tag", "rollback/2026-10-30-unpublished", repo.head);
    assert.notEqual(repo.push("refs/tags/rollback/2026-10-30-unpublished").status, 0, "a rollback tag on an unpublished commit stays refused");
  } finally { rmSync(repo.base, { recursive: true, force: true }); }
});

test("C33b F6: push-init refuses local-only or mismatched-remote v1 security-latest.json before signature preparation and names security-scan.mjs --remote", () => {
  const root = freshFixtureRoot();
  try {
    const driveWithSec = (secObj, remoteIdentity = { ok: true, repositorySha256: "b".repeat(64) }) => drivePushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(),
      prepareDeps: {
        ...prepareDepsAllGreen(),
        loadManifest: () => ({ status: "ok", manifest: { gates: { push: { mode: "blocking", type: "human", approval: "required" }, security: { mode: "blocking" } } } }),
        readFile: (p) => {
          if (p.endsWith("security-latest.json")) return JSON.stringify(secObj);
          return prepareDepsAllGreen().readFile(p);
        },
        resolveSecurityRemoteIdentity: () => remoteIdentity,
      },
    });
    const localOnly = driveWithSec({ schema: "pipeline.security-evidence.v1", exitCode: 0, commit: HEAD, candidate: { destination: "local-only", repositorySha256: null } });
    assert.equal(localOnly.outcome, "precondition-unmet");
    assert.ok(localOnly.checks.some((c) => c.id === "security-evidence-remote" && c.status === "security-local-only" && /--remote origin/u.test(c.remedy)));
    const mismatch = driveWithSec({ schema: "pipeline.security-evidence.v1", exitCode: 0, commit: HEAD, candidate: { destination: "remote", repositorySha256: "c".repeat(64) } });
    assert.equal(mismatch.outcome, "precondition-unmet");
    assert.ok(mismatch.checks.some((c) => c.id === "security-evidence-remote" && c.status === "security-remote-mismatch"));
    const matching = driveWithSec({ schema: "pipeline.security-evidence.v1", exitCode: 0, commit: HEAD, candidate: { destination: "remote", repositorySha256: "b".repeat(64) } });
    assert.equal(matching.outcome, "signature-required");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C74 W4b F:127: --target answers the push target from the repository's own configuration (one local read, no network probe) and prints the exact push-init command", () => {
  const parsed = parseArgs(["--target", "--root", "/work"]);
  assert.equal(parsed.target, true);
  assert.equal(parsed.error, undefined, "--target needs only --root: remote and destination are what it answers");
  assert.match(parseArgs(["--target"]).error, /--root is required/u);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "push-init-target-")));
  try {
    const git = (...args) => spawnSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "feat/x");
    const printed = [];
    const none = main(["--target", "--root", root], { write: (text) => printed.push(text) });
    assert.equal(none, 1, "no remote configured: not ready");
    assert.equal(JSON.parse(printed.join("")).status, "unconfigured");
    git("remote", "add", "upstream", "https://example.invalid/x.git");
    git("config", "branch.feat/x.remote", "upstream");
    git("config", "branch.feat/x.merge", "refs/heads/feat/x");
    const out = [];
    const code = main(["--target", "--root", root, "--by", "APS"], { write: (text) => out.push(text) });
    assert.equal(code, 0);
    const answer = JSON.parse(out.join(""));
    assert.equal(answer.status, "configured");
    assert.equal(answer.remote, "upstream");
    assert.equal(answer.destination, "refs/heads/feat/x");
    assert.equal(answer.command, `node <plugin-root>/scripts/push-init.mjs --root ${root} --by APS --remote upstream --destination refs/heads/feat/x`);
    assert.match(answer.probes, /none/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C102-W1: push-init --target falls back to confirmed publication-readback.jsonl when branch.main.merge is unset, while explicit branch.main.merge wins", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "push-init-target-readback-")));
  try {
    const git = (...args) => spawnSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("remote", "add", "origin", "https://example.invalid/x.git");
    const prbDir = join(root, ".git", "agent-pipeline", "publication-readback");
    mkdirSync(prbDir, { recursive: true });
    const rec = {
      schema: "pipeline.publication-readback.v1",
      previousSha256: null,
      status: "confirmed",
      remote: "origin",
      destination: "refs/heads/custom-branch",
      head: "a".repeat(40),
    };
    const prbPath = join(prbDir, "records.jsonl");
    writeFileSync(prbPath, `${JSON.stringify(rec)}\n`);

    const out = [];
    const code = main(["--target", "--root", root, "--by", "APS"], { write: (text) => out.push(text) });
    assert.equal(code, 0);
    const answer = JSON.parse(out.join(""));
    assert.equal(answer.status, "configured");
    assert.equal(answer.remote, "origin");
    assert.equal(answer.destination, "refs/heads/custom-branch");

    // Explicit branch.main.merge still wins over publication-readback fallback
    git("config", "branch.main.remote", "origin");
    git("config", "branch.main.merge", "refs/heads/main");
    const explicitOut = [];
    assert.equal(main(["--target", "--root", root, "--by", "APS"], { write: (text) => explicitOut.push(text) }), 0);
    assert.equal(JSON.parse(explicitOut.join("")).destination, "refs/heads/main");

    // Broken hash chain in records.jsonl is ignored safely
    git("config", "--unset", "branch.main.remote");
    git("config", "--unset", "branch.main.merge");
    const brokenRec = { ...rec, previousSha256: "f".repeat(64) };
    writeFileSync(prbPath, `${JSON.stringify(brokenRec)}\n`);
    const brokenOut = [];
    assert.equal(main(["--target", "--root", root, "--by", "APS"], { write: (text) => brokenOut.push(text) }), 0);
    assert.equal(JSON.parse(brokenOut.join("")).destination, "refs/heads/main");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C77-GF16-10B: push-init CLI compacts stdout > 4 KB to scratch/push-init-details.json while preserving status, code, ready, signing commands, and nextAction; --full-output prints full JSON", () => {
  const root = mkdtempSync(join(SCRATCH, "push-init-compact-"));
  try {
    const parsedFull = parseArgs(["--root", root, "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main", "--full-output"]);
    assert.equal(parsedFull.error, undefined, "--full-output must be accepted by parseArgs");
    assert.equal(parsedFull.fullOutput, true);

    const largeDriveResult = {
      schema: "pipeline.push-init.v1",
      root,
      outcome: "signature-required",
      status: "awaiting-signature",
      code: "PUSH-SIGN-NEEDED",
      nextAction: { kind: "human-sign", command: "node po-human-approval.mjs authorize-critical" },
      steps: Array.from({ length: 40 }, (_, i) => ({ id: `step-${i}`, ok: true, detail: "x".repeat(120) })),
      signatureCommand: { executedByDriver: false, lines: ["node po-human-approval.mjs authorize-critical --request scratch/req.json"] },
      humanGate: "Hand the signature command to the human once.",
      followOn: { executedByDriver: false, gitPushLine: "git push origin HEAD:refs/heads/main" },
    };

    const compactChunks = [];
    const exitCompact = main(["--root", root, "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], {
      write: (t) => compactChunks.push(t),
      writeError: () => {},
      drive: () => largeDriveResult,
    });
    assert.equal(exitCompact, 0);
    const compactOut = JSON.parse(compactChunks.join(""));
    assert.equal(compactOut.detailsPath, "scratch/push-init-details.json");
    assert.equal(compactOut.ready, true);
    assert.equal(compactOut.status, "awaiting-signature");
    assert.equal(compactOut.code, "PUSH-SIGN-NEEDED");
    assert.deepEqual(compactOut.signatureCommand, largeDriveResult.signatureCommand);
    assert.deepEqual(compactOut.nextAction, largeDriveResult.nextAction);
    assert.equal(Object.hasOwn(compactOut, "steps"), false, "bulky steps array moved to details file");
    assert.ok(Buffer.byteLength(compactChunks.join(""), "utf8") < Buffer.byteLength(JSON.stringify(largeDriveResult, null, 2), "utf8"));
    const saved = JSON.parse(readFileSync(join(root, "scratch/push-init-details.json"), "utf8"));
    assert.equal(saved.steps.length, 40, "details file retains full payload");

    const fullChunks = [];
    const exitFull = main(["--root", root, "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main", "--full-output"], {
      write: (t) => fullChunks.push(t),
      writeError: () => {},
      drive: () => largeDriveResult,
    });
    assert.equal(exitFull, 0);
    const fullOut = JSON.parse(fullChunks.join(""));
    assert.equal(Object.hasOwn(fullOut, "detailsPath"), false);
    assert.equal(fullOut.steps.length, 40);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C78b-P0-2a: driveCheckpointPushInit enforces signature mode (returns signature-required without top-level gitPushLine, preserves standing-approved)", () => {
  const root = freshFixtureRoot();
  try {
    const run = (_command, argv) => {
      if (argv.includes("symbolic-ref")) return { status: 0, stdout: "refs/heads/feat/checkpoint\n" };
      if (argv.includes("status")) return { status: 0, stdout: "" };
      if (argv.includes("rev-parse") && argv.at(-1) === "HEAD^{commit}") return { status: 0, stdout: `${HEAD}\n` };
      if (argv.includes("rev-parse") && argv.at(-1) === "HEAD^{tree}") return { status: 0, stdout: `${"e".repeat(40)}\n` };
      if (argv.at(-1) === "HEAD") return { status: 0, stdout: "remote backup before refactor\n" };
      throw new Error(`unexpected argv: ${JSON.stringify(argv)}`);
    };
    const load = (approval = "required") => () => ({
      status: "ok",
      manifest: {
        gates: { push: { mode: "blocking", type: "human", approval } },
        pushDestinationPolicy: { schema: "pipeline.push-destination-policy.v1", checkpointNamespace: "refs/heads/feat/" },
      },
    });
    const waiverFor = () => ({ waived: false, code: null });
    const fakePrepare = (ready = true) => (_argv, _deps, options) => {
      assert.equal(options.profile, "feature-checkpoint");
      assert.equal(options.foldPendingApprovalWrite, false);
      if (!ready) {
        return { ok: true, report: { schema: "pipeline.push-prepare-report.v1", ready: false, checks: [{ id: "push-threat-model", ok: false, message: "missing" }] }, lines: null };
      }
      return {
        ok: true,
        report: {
          schema: "pipeline.push-prepare-report.v1",
          ready: true,
          profile: "feature-checkpoint",
          subjectSha256: "f".repeat(64),
          signaturePurpose: { lines: ["Purpose: checkpoint push"] },
        },
        lines: {
          authorize: ["node /plugin/scripts/po-human-approval.mjs authorize-critical --request scratch/req.json"],
          approvePush: ["node /plugin/scripts/pipeline-state.mjs approve-push --by tester --remote origin --destination refs/heads/feat/checkpoint"],
          gitPush: `git -C ${root} push origin refs/heads/feat/checkpoint:refs/heads/feat/checkpoint`,
        },
      };
    };

    const unsigned = driveCheckpointPushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/feat/checkpoint",
      run, load: load("required"), waiverFor, prepareDeps: { readState: () => ({ status: "absent" }) }, pushPrepareReport: fakePrepare(true),
    });
    assert.equal(unsigned.outcome, "signature-required", JSON.stringify(unsigned));
    assert.equal(unsigned.status, "awaiting-signature");
    assert.equal(unsigned.lane, "feature-checkpoint");
    assert.equal(unsigned.subjectSha256, "f".repeat(64));
    assert.equal(unsigned.signatureCommand.executedByDriver, false);
    assert.ok(unsigned.signatureCommand.lines.some((line) => /authorize-critical/u.test(line)));
    assert.equal(unsigned.followOn.executedByDriver, false);
    assert.ok(unsigned.followOn.gitPushLine.includes("git -C"));
    assert.equal(Object.hasOwn(unsigned, "gitPushLine"), false, "unsigned signature-mode checkpoint must never emit top-level gitPushLine");

    const unmet = driveCheckpointPushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/feat/checkpoint",
      run, load: load("required"), waiverFor, prepareDeps: { readState: () => ({ status: "absent" }) }, pushPrepareReport: fakePrepare(false),
    });
    assert.equal(unmet.outcome, "precondition-unmet");
    assert.equal(unmet.checks.some((c) => c.id === "push-threat-model" && c.ok === false), true);
    assert.equal(Object.hasOwn(unmet, "gitPushLine"), false);

    const standing = driveCheckpointPushInit({
      rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/feat/checkpoint",
      run, load: load("standing-approved"), waiverFor,
    });
    assert.equal(standing.outcome, "checkpoint-ready");
    assert.equal(typeof standing.gitPushLine, "string");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C78b-P0-2b: real repo checkpoint signature flow tolerates single dirty state record only after valid Ed25519 signature", () => {
  const root = freshFixtureRoot();
  const poDir = freshFixtureRoot();
  const home = realpathSync(mkdtempSync(join(tmpdir(), "push-init-ckpt-home-")));
  try {
    const git = (...args) => spawnSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgSign=false", ...args], { encoding: "utf8" });
    const put = (rel, text) => { const p = join(root, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
    const sha256 = (t) => createHash("sha256").update(t).digest("hex");
    const canon = (v) => Array.isArray(v) ? `[${v.map(canon).join(",")}]` : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}` : JSON.stringify(v);
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const keySha = sha256(publicPem);

    git("init", "-q", "-b", "main");
    put("README.md", "base\n");
    git("add", "README.md");
    git("commit", "-q", "-m", "init");
    git("checkout", "-q", "-b", "feat/checkpoint");
    put(".claude/pipeline.yaml", "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\npushDestinationPolicy:\n  schema: pipeline.push-destination-policy.v1\n  checkpointNamespace: refs/heads/feat/\n");
    put("project/critical-human-proof.json", JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v1",
      requiredKinds: ["push"],
      trustAnchor: { keyReference: "po-key-1", publicKeySha256: keySha },
    }, null, 2));
    put("project/push-threat-model.md", "# threat model\n");
    const planSha = "c".repeat(64);
    const specSha = "d".repeat(64);
    const baseState = {
      schema: "pipeline.state.v0",
      activeFeature: { id: "feat-ckpt", planPath: "specs/feat-ckpt/plan.md", specPath: "specs/feat-ckpt/spec.md" },
      planApproval: { poGateAuthority: { planSha256: planSha, specSha256: specSha } },
    };
    put(".claude/pipeline-state.json", `${JSON.stringify(baseState, null, 2)}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "checkpoint candidate\n\nCheckpoint-Intent: remote backup before refactor");
    const head = git("rev-parse", "HEAD").stdout.trim();
    const tree = git("rev-parse", "HEAD^{tree}").stdout.trim();

    mkdirSync(join(poDir, ".agent-pipeline"), { recursive: true });
    writeFileSync(join(poDir, "trust-policy.json"), JSON.stringify({ keyReference: "po-key-1", publicKeySha256: keySha, humanName: "PO" }));
    const prepareDeps = {
      parseHumanArgs: () => ({ directory: poDir }),
      homedirFn: () => home,
      pipelineStateRun: () => {
        console.log(JSON.stringify({ schema: "pipeline.push-subject-preview.v1", subjectSha256: "7fefc0ada3b7726f39460bf7e001ed4b71ad66c173f0132d00fcbd0648f5601a" }));
        return 0;
      },
    };

    const unsigned = drivePushInit({ rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/feat/checkpoint", checkpoint: true, prepareDeps });
    assert.equal(unsigned.outcome, "signature-required", JSON.stringify(unsigned));
    assert.equal(unsigned.status, "awaiting-signature");
    assert.equal(unsigned.lane, "feature-checkpoint");
    assert.equal(unsigned.signatureCommand.executedByDriver, false);
    assert.ok(unsigned.signatureCommand.lines.some((line) => /authorize-critical/u.test(line)));
    assert.equal(Object.hasOwn(unsigned, "gitPushLine"), false);

    const candidate = { commit: head, tree };
    const threatModel = { path: "project/push-threat-model.md", sha256: sha256("# threat model\n") };
    const action = {
      kind: "push",
      subjectSha256: criticalActionSubjectSha256({ kind: "push", candidate, subject: { sourceCommit: head, remote: "origin", destination: "refs/heads/feat/checkpoint", threatModel } }),
      expiresAt: "2099-01-01T00:00:00.000Z",
    };
    const intent = createPoApprovalIntent({
      kind: "critical-action", featureId: "feat-ckpt", planSha256: planSha, specSha256: specSha, candidate,
      policyRevision: "critical-human-proof-v1", subjectSha256: criticalActionSha256(action), decision: "approved",
    });
    const proof = {
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: intent.sha256,
      keyReference: "po-key-1",
      publicKey: publicPem,
      signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), privateKey).toString("base64"),
    };
    const proofSha256 = sha256(canon(proof));
    put(".claude/pipeline-state.json", `${JSON.stringify({
      ...baseState,
      pushApproval: {
        lastApproved: {
          approvedBy: "PO", approvedAt: "2026-10-01T00:00:00.000Z", forCommit: head,
          criticalProof: { proofSha256, intentSha256: intent.sha256, action, proof },
          remote: "origin", destination: "refs/heads/feat/checkpoint", threatModel,
        },
      },
      criticalProofConsumption: [{ proofSha256, kind: "push", consumedAt: "2026-10-01T00:00:00.000Z" }],
    }, null, 2)}\n`);

    const signed = driveCheckpointPushInit({ rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/feat/checkpoint", now: () => "2026-10-02T00:00:00.000Z" });
    assert.equal(signed.outcome, "checkpoint-ready", JSON.stringify(signed));
    assert.equal(signed.lane, "feature-checkpoint");
    assert.equal(signed.humanApproval, "signature");
    assert.equal(signed.approvalBound, true);
    assert.equal(signed.gitPushLine, `git -C ${root} push origin refs/heads/feat/checkpoint:refs/heads/feat/checkpoint`);

    put("extra-dirty.txt", "dirty\n");
    const dirty = driveCheckpointPushInit({ rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/feat/checkpoint", now: () => "2026-10-02T00:00:00.000Z" });
    assert.equal(dirty.outcome, "precondition-unmet");
    assert.equal(dirty.checks.find((c) => c.id === "working-tree-clean").ok, false);
    assert.equal(Object.hasOwn(dirty, "gitPushLine"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(poDir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("C103-S4 (1): push-init parseArgs and buildPushInitArgv handle PR-merge flags and enforce refusals", () => {
  const legacy = parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/a"]);
  assert.equal(legacy.error, undefined);
  assert.equal(legacy.prMerge, undefined);

  const parsed = parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/a", "--pr-merge", "--merge-method", "squash", "--delete-remote-branch", "true"]);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.prMerge, true);
  assert.equal(parsed.prBase, "refs/heads/main");
  assert.equal(parsed.mergeMethod, "squash");
  assert.equal(parsed.deleteRemoteBranch, true);

  assert.ok(parseArgs(["--target", "--root", "/x", "--pr-merge"]).error);
  assert.ok(parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/a", "--checkpoint", "--pr-merge"]).error);
  assert.match(parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/main", "--pr-merge"]).error, /PR-MERGE-SELF-TARGET/u);
  assert.ok(parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/a", "--pr-merge", "--merge-method", "invalid"]).error);
  assert.ok(parseArgs(["--root", "/x", "--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/a", "--pr-merge", "--delete-remote-branch", "maybe"]).error);

  const withoutPrMerge = buildPushInitArgv({ root: "/x", by: "t", remote: "origin", destination: "refs/heads/feat/a" });
  assert.equal(withoutPrMerge.includes("--pr-merge"), false);
  const withPrMerge = buildPushInitArgv({
    root: "/x", by: "t", remote: "origin", destination: "refs/heads/feat/a",
    prMerge: true, prBase: "refs/heads/main", mergeMethod: "squash", deleteRemoteBranch: true,
  });
  assert.deepEqual(withPrMerge.slice(-7), ["--pr-merge", "--pr-base", "refs/heads/main", "--merge-method", "squash", "--delete-remote-branch", "true"]);
});

test("C103-S4 (2): drivePushInit forwards PR-merge flags, includes prMerge/prMergeFollowOn in chat-ready & signature-required, and preserves prMerge in compact stdout", async () => {
  const { formatPushInitStdout } = await import("./push-init.mjs");
  const root = freshFixtureRoot();
  const prMerge = { schema: "pipeline.pr-merge-binding.v1", baseRef: "refs/heads/main", mergeMethod: "squash", deleteRemoteBranch: true, repositoryFingerprint: "a".repeat(64) };
  const prMergeFollowOn = { prCreate: "gh pr create --base main --head feat/a", prMergeExecute: "node pr-merge-executor.mjs execute" };
  const stub = (mode) => {
    let seenArgv = null;
    const fn = (argv) => {
      seenArgv = argv;
      return {
        ok: true,
        report: {
          schema: "pipeline.push-prepare-report.v1",
          ready: true,
          humanApproval: mode,
          subjectSha256: "b".repeat(64),
          signaturePurpose: { kind: "push-pr-merge", lines: ["Purpose: push+merge"] },
          prMerge,
        },
        lines: {
          authorize: ["node po-human-approval.mjs authorize-critical"],
          approvePush: ["node pipeline-state.mjs approve-push --pr-base refs/heads/main"],
          gitPush: "git push origin HEAD:refs/heads/feat/a",
          prMergeFollowOn,
        },
      };
    };
    return { fn, getArgv: () => seenArgv };
  };
  const shared = {
    rootDir: root, by: "tester", remote: "origin", destination: "refs/heads/feat/a",
    prMerge: true, prBase: "refs/heads/main", mergeMethod: "squash", deleteRemoteBranch: true,
    exists: () => false,
    assessPushHookBackstop: () => ({ blocking: false, backed: true }),
    assessPushGateSatisfiability: () => ({ ok: true, report: { satisfiable: true, checks: [] } }),
    inspectArchitectureCurrency: () => ({ ok: true, applicable: false }),
    inspectCriticCoverage: () => ({ records: [], totalCount: 0 }),
  };

  const sigStub = stub("signature");
  const sigRes = drivePushInit({ ...shared, pushPrepareReport: sigStub.fn });
  assert.equal(sigRes.outcome, "signature-required");
  assert.deepEqual(sigStub.getArgv().slice(-6), ["--pr-base", "refs/heads/main", "--merge-method", "squash", "--delete-remote-branch", "true"]);
  assert.deepEqual(sigRes.prMerge, prMerge);
  assert.deepEqual(sigRes.followOn.prMergeFollowOn, prMergeFollowOn);

  const compactSig = formatPushInitStdout(sigRes, { root, ready: true, thresholdBytes: 64 });
  assert.deepEqual(compactSig.prMerge, prMerge);
  assert.deepEqual(compactSig.followOn.prMergeFollowOn, prMergeFollowOn);

  const chatStub = stub("chat");
  const chatRes = drivePushInit({ ...shared, pushPrepareReport: chatStub.fn });
  assert.equal(chatRes.outcome, "chat-ready");
  assert.deepEqual(chatRes.prMerge, prMerge);
  assert.deepEqual(chatRes.prMergeFollowOn, prMergeFollowOn);
});

test("C103-S4 (3): push-init --target emits pr-flow branchModel and prMergeCommand when calibrated for pr-flow on a non-main branch", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "push-init-target-prflow-")));
  try {
    const git = (...args) => spawnSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "feat/prflow");
    git("remote", "add", "origin", "https://example.invalid/x.git");
    git("config", "branch.feat/prflow.remote", "origin");
    git("config", "branch.feat/prflow.merge", "refs/heads/feat/prflow");
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ branchModel: "pr-flow" }));

    const out = [];
    assert.equal(main(["--target", "--root", root, "--by", "APS"], { write: (text) => out.push(text) }), 0);
    const answer = JSON.parse(out.join(""));
    assert.equal(answer.branchModel, "pr-flow");
    assert.equal(answer.prMergeCommand, `${answer.command} --pr-merge --pr-base refs/heads/main --merge-method merge --delete-remote-branch true`);

    // On refs/heads/main, no prMergeCommand is emitted
    git("checkout", "-q", "-b", "main");
    git("config", "branch.main.remote", "origin");
    git("config", "branch.main.merge", "refs/heads/main");
    const mainOut = [];
    assert.equal(main(["--target", "--root", root, "--by", "APS"], { write: (text) => mainOut.push(text) }), 0);
    const mainAnswer = JSON.parse(mainOut.join(""));
    assert.equal(mainAnswer.prMergeCommand, undefined);

    // Dynamic refs/remotes/origin/HEAD -> refs/remotes/origin/master emits --pr-base refs/heads/master on feature branch and skips on master
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/master");
    git("checkout", "-q", "feat/prflow");
    const dynOut = [];
    assert.equal(main(["--target", "--root", root, "--by", "APS"], { write: (text) => dynOut.push(text) }), 0);
    const dynAnswer = JSON.parse(dynOut.join(""));
    assert.equal(dynAnswer.branchModel, "pr-flow");
    assert.equal(dynAnswer.prMergeCommand, `${dynAnswer.command} --pr-merge --pr-base refs/heads/master --merge-method merge --delete-remote-branch true`);

    git("checkout", "-q", "-b", "master");
    git("config", "branch.master.remote", "origin");
    git("config", "branch.master.merge", "refs/heads/master");
    const masterOut = [];
    assert.equal(main(["--target", "--root", root, "--by", "APS"], { write: (text) => masterOut.push(text) }), 0);
    const masterAnswer = JSON.parse(masterOut.join(""));
    assert.equal(masterAnswer.prMergeCommand, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C105-S2: precondition-unmet without --checkpoint includes --checkpoint hint when destination matches checkpointNamespace", () => {
  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(
      join(root, ".claude", "pipeline.yaml"),
      [
        "schema: pipeline.manifest.v0",
        "gates:",
        "  push:",
        "    mode: blocking",
        "    type: human",
        "    approval: required",
        "pushDestinationPolicy:",
        "  schema: pipeline.push-destination-policy.v1",
        "  checkpointNamespace: refs/heads/feat/",
        "",
      ].join("\n"),
      "utf8",
    );
    const shared = {
      rootDir: root,
      by: "tester",
      remote: "origin",
      exists: () => false,
      assessPushHookBackstop: () => ({ blocking: false, backed: true }),
      assessPushGateSatisfiability: () => ({ ok: true, report: { satisfiable: true, checks: [] } }),
      inspectArchitectureCurrency: () => ({ ok: true, applicable: false }),
      inspectCriticCoverage: () => ({ records: [], totalCount: 0 }),
      pushPrepareReport: () => ({
        ok: true,
        report: {
          schema: "pipeline.push-prepare-report.v1",
          ready: false,
          checks: [{ id: "security-evidence", ok: false, message: "security evidence missing" }],
        },
      }),
    };

    const match = drivePushInit({ ...shared, destination: "refs/heads/feat/my-branch" });
    assert.equal(match.outcome, "precondition-unmet");
    assert.match(match.recovery?.summary ?? "", /--checkpoint/u);
    assert.match(match.recovery?.summary ?? "", /refs\/heads\/feat\//u);

    const nonMatch = drivePushInit({ ...shared, destination: "refs/heads/main" });
    assert.equal(nonMatch.outcome, "precondition-unmet");
    assert.doesNotMatch(nonMatch.recovery?.summary ?? "", /--checkpoint/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C107-W3-PUSH-CLOSE-ERGO (1): archiveStaleCriticalPushMirrors archives stale mirrors without overwrite, preserves same-subject mirrors, and skips symlinks", async () => {
  const { existsSync, symlinkSync } = await import("node:fs");
  const { archiveStaleCriticalPushMirrors } = await import("../lib/push-prepare-core.mjs");
  assert.equal(typeof archiveStaleCriticalPushMirrors, "function");

  const fp = "0123456789ab";
  const oldSubj = "1".repeat(64);
  const newSubj = "2".repeat(64);
  const proofPath = `scratch/critical-push-proof-${fp}.json`;

  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "scratch"), { recursive: true });
    // Absent proof -> no-op
    assert.deepEqual(archiveStaleCriticalPushMirrors({ root, proofPath, subjectSha256: newSubj }), { archived: [] });
    // Non-matching proofPath / invalid subject -> no-op
    assert.deepEqual(archiveStaleCriticalPushMirrors({ root, proofPath: "scratch/other-proof.json", subjectSha256: newSubj }), { archived: [] });
    assert.deepEqual(archiveStaleCriticalPushMirrors({ root, proofPath, subjectSha256: "short" }), { archived: [] });

    const roles = ["request", "proof", "authority", "signer"];
    const writeMirror = (subj) => {
      writeFileSync(join(root, `scratch/critical-push-request-${fp}.json`), JSON.stringify({ action: { subjectSha256: subj } }));
      writeFileSync(join(root, `scratch/critical-push-proof-${fp}.json`), JSON.stringify({ proofFor: subj }));
      writeFileSync(join(root, `scratch/critical-push-authority-${fp}.json`), JSON.stringify({ authFor: subj }));
      writeFileSync(join(root, `scratch/critical-push-signer-${fp}.json`), JSON.stringify({ signerFor: subj }));
    };

    // Idempotent for same subject
    writeMirror(newSubj);
    assert.deepEqual(archiveStaleCriticalPushMirrors({ root, proofPath, subjectSha256: newSubj }), { archived: [] });
    for (const r of roles) assert.equal(existsSync(join(root, `scratch/critical-push-${r}-${fp}.json`)), true);

    // Stale subject -> renames all 4 to critical-push-prev-<oldTag>-<role>-<fp>.json
    writeMirror(oldSubj);
    const first = archiveStaleCriticalPushMirrors({ root, proofPath, subjectSha256: newSubj });
    assert.equal(first.archived.length, 4);
    for (const r of roles) {
      assert.equal(existsSync(join(root, `scratch/critical-push-${r}-${fp}.json`)), false);
      assert.equal(existsSync(join(root, `scratch/critical-push-prev-${oldSubj.slice(0, 12)}-${r}-${fp}.json`)), true);
    }

    // Collision -> adds -${n} suffix without overwriting earlier archive
    writeMirror(oldSubj);
    writeFileSync(join(root, `scratch/critical-push-proof-${fp}.json`), JSON.stringify({ proofFor: "second-stale" }));
    const second = archiveStaleCriticalPushMirrors({ root, proofPath, subjectSha256: newSubj });
    assert.equal(second.archived.length, 4);
    assert.equal(JSON.parse(readFileSync(join(root, `scratch/critical-push-prev-${oldSubj.slice(0, 12)}-proof-${fp}.json`), "utf8")).proofFor, oldSubj);
    const suffixedProof = second.archived.find((p) => p.includes("-proof-") && /-\d+\.json$/u.test(p));
    assert.ok(suffixedProof, `expected numbered archive path in ${JSON.stringify(second.archived)}`);
    assert.equal(JSON.parse(readFileSync(join(root, suffixedProof), "utf8")).proofFor, "second-stale");

    // Corrupt/missing request -> oldTag 'stale', symlink authority skipped, symlink proof skipped
    writeFileSync(join(root, "scratch/target.json"), "{}");
    symlinkSync(join(root, "scratch/target.json"), join(root, `scratch/critical-push-proof-${fp}.json`));
    assert.deepEqual(archiveStaleCriticalPushMirrors({ root, proofPath, subjectSha256: newSubj }), { archived: [] });
    rmSync(join(root, `scratch/critical-push-proof-${fp}.json`));

    writeFileSync(join(root, `scratch/critical-push-proof-${fp}.json`), JSON.stringify({ proofFor: "no-req" }));
    symlinkSync(join(root, "scratch/target.json"), join(root, `scratch/critical-push-authority-${fp}.json`));
    const noReq = archiveStaleCriticalPushMirrors({ root, proofPath, subjectSha256: newSubj });
    assert.equal(noReq.archived.length, 1);
    assert.ok(noReq.archived[0].includes(`critical-push-prev-stale-proof-${fp}.json`), JSON.stringify(noReq.archived));
    assert.equal(existsSync(join(root, `scratch/critical-push-authority-${fp}.json`)), true, "symlink must not be archived");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C107-W3-PUSH-CLOSE-ERGO (2): drivePushInit archives stale push mirror before signature-required, places awaitSignature before signatureCommand in compact stdout, and includes --subject in humanGate", async () => {
  const { existsSync } = await import("node:fs");
  const { pushPrepareReport: real } = await import("./push-prepare.mjs");
  const { awaitSignatureFields } = await import("../lib/signed-proof-wait.mjs");
  const { formatPushInitStdout } = await import("./push-init.mjs");

  const root = freshFixtureRoot();
  try {
    mkdirSync(join(root, "scratch"), { recursive: true });
    const fp = "0123456789ab";
    const oldSubj = "1".repeat(64);
    writeFileSync(join(root, `scratch/critical-push-request-${fp}.json`), JSON.stringify({ action: { subjectSha256: oldSubj } }));
    writeFileSync(join(root, `scratch/critical-push-proof-${fp}.json`), JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: "a".repeat(64) }));
    writeFileSync(join(root, `scratch/critical-push-authority-${fp}.json`), JSON.stringify({ schema: "a" }));
    writeFileSync(join(root, `scratch/critical-push-signer-${fp}.json`), JSON.stringify({ signer: "old" }));

    const res = drivePushInit({
      rootDir: root,
      by: "tester",
      remote: "origin",
      destination: "refs/heads/main",
      satisfiabilityDeps: satisfiabilityDepsAllGreen(),
      prepareDeps: prepareDepsAllGreen(),
      pushPrepareReport: (...args) => {
        const prepared = real(...args);
        prepared.report.awaitSignature = awaitSignatureFields({
          root,
          proofPath: `scratch/critical-push-proof-${fp}.json`,
          subjectSha256: prepared.report.subjectSha256,
          signCommand: "node sign-this",
        });
        return prepared;
      },
    });
    assert.equal(res.outcome, "signature-required");
    assert.equal(existsSync(join(root, `scratch/critical-push-proof-${fp}.json`)), false, "stale proof must be archived");
    assert.equal(existsSync(join(root, `scratch/critical-push-prev-${oldSubj.slice(0, 12)}-proof-${fp}.json`)), true);
    assert.match(res.humanGate, /awaitSignature\.waitAction verbatim/u);
    assert.ok(res.humanGate.includes(`--subject ${res.subjectSha256}`), `expected --subject in humanGate: ${res.humanGate}`);

    const compact = formatPushInitStdout(res, { root, ready: true, thresholdBytes: 64 });
    const keys = Object.keys(compact);
    assert.ok(keys.includes("awaitSignature") && keys.includes("signatureCommand"));
    assert.ok(keys.indexOf("awaitSignature") < keys.indexOf("signatureCommand"), `expected awaitSignature before signatureCommand in ${JSON.stringify(keys)}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


