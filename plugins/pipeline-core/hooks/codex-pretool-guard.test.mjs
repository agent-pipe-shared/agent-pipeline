#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import {
  chmodSync,
  closeSync,
  cpSync,
  mkdtempSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fork, spawnSync } from "node:child_process";
import { main as guardHumanOverrideMain } from "../scripts/guard-human-override.mjs";
import { planGovernanceScopeDecision, applyGovernanceScopeDecision, observeGovernanceScope } from "../lib/governance-scope.mjs";
import { externalPoSigningOnly } from "../lib/guard/po-commands.mjs";
import { consumeRuntimeReadback, issueLaunchTicket, readRestartBarrier, sha256 } from "../lib/codex-onboarding-runtime.mjs";
import { NATIVE_GOLDFISH_ALLOWED_ENTRY_RE } from "../lib/native-managed-authority-support.mjs";
import { writeNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";
import { NATIVE_GOLDFISH_HOST_DIRECTIVE } from "../lib/native-goldfish-host-return.mjs";
import { prepareCodexNativeDispatch } from "../scripts/codex-native-dispatch-prepare.mjs";

const hookDir = dirname(fileURLToPath(import.meta.url));
const pluginRoot = join(hookDir, "..");
const adapter = join(hookDir, "codex-pretool-guard.mjs");
const humanOverrideScript = join(pluginRoot, "scripts", "guard-human-override.mjs");
const onboardingScript = join(pluginRoot, "scripts", "project-onboarding-v3.mjs");
let passed = 0;

// Exercise the production PATH resolver even when Verify supplies only its
// five core tools. The physical test executable is explicit fixture state;
// no installed Codex binary or relaxed runtime validation is assumed.
const testRuntimeBin = mkdtempSync(join(tmpdir(), "codex-pretool-runtime-"));
const testRuntimeExecutable = join(testRuntimeBin, process.platform === "win32" ? "codex.exe" : "codex");
const testRuntimeDaemon = {
  status: "running", backend: "fixture", managedCodexPath: testRuntimeExecutable, managedCodexVersion: "0.0.0-test",
  socketPath: join(testRuntimeBin, "app-server.sock"), cliVersion: "0.0.0-test", appServerVersion: "0.0.0-test",
};
writeFileSync(testRuntimeExecutable, `#!${process.execPath}\nconst a=process.argv.slice(2);if(a.length===1&&a[0]==="--version")console.log("codex-cli 0.0.0-test");else if(JSON.stringify(a)===JSON.stringify(["app-server","daemon","version"]))console.log(${JSON.stringify(JSON.stringify(testRuntimeDaemon))});else process.exitCode=2;\n`);
chmodSync(testRuntimeExecutable, 0o755);
process.env.PATH = `${testRuntimeBin}${delimiter}${process.env.PATH ?? ""}`;
process.once("exit", () => rmSync(testRuntimeBin, { recursive: true, force: true }));
const checkFilter = process.env.PIPELINE_CODEX_PRETOOL_TEST_FILTER ?? "";
const shardIndex = Number.parseInt(process.env.PIPELINE_CODEX_PRETOOL_TEST_SHARD ?? "", 10);
const shardCount = 3;
const totalChecks = 59; // C90-2 added bounded prepare wait and CODEX-SUBAGENT-UNBOUND diagnosis checks; GF17-4a added omitted-timeout_ms refusal while live workers run; C75 Y added three busy-poll retry-action checks; C73 G2 added the reference-read and wait_agent-cap checks; C68 D5 added the X9 check; C71 AA added the shared-helper wiring check; C72 W3-G2 added the C6 transport check; C73 R1 added the same-tail twin check; C73 S7b added the audit and land-wave --dispatch admission check
const shardResults = [];
const readyLifecycleEnvByRoot = new Map();
const readyLifecycleExternalParents = new Set();
if (Number.isInteger(shardIndex) && (shardIndex < 0 || shardIndex >= shardCount)) {
  throw new Error(`PIPELINE_CODEX_PRETOOL_TEST_SHARD must be between 0 and ${shardCount - 1}`);
}
if (Number.isInteger(shardIndex) && typeof process.send !== "function") {
  throw new Error("PIPELINE_CODEX_PRETOOL_TEST_SHARD is internal and requires the controller IPC channel");
}

// This integration suite intentionally starts the production adapter and its nested
// guards as real processes. Its cases use isolated temporary repositories, so the
// default entry point can safely execute three balanced workers concurrently. A
// named filter keeps the old single-process path for focused debugging.
if (!Number.isInteger(shardIndex) && checkFilter === "") {
  const testPath = fileURLToPath(import.meta.url);
  const forged = spawnSync(process.execPath, [testPath], {
    cwd: process.cwd(),
    env: { ...process.env, PIPELINE_CODEX_PRETOOL_TEST_SHARD: "0" },
    encoding: "utf8",
    timeout: 5_000,
  });
  if (forged.status === 0 || !String(forged.stderr).includes("requires the controller IPC channel")) {
    throw new Error("internal shard mode is reachable without its controller");
  }
  const workers = Array.from({ length: shardCount }, (_, index) => new Promise((resolveWorker) => {
    const child = fork(testPath, [], {
      cwd: process.cwd(),
      env: { ...process.env, PIPELINE_CODEX_PRETOOL_TEST_SHARD: String(index) },
      silent: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => resolveWorker({ index, code: 1, signal: null, stdout, stderr: `${stderr}${error.stack}\n` }));
    child.on("close", (code, signal) => resolveWorker({ index, code, signal, stdout, stderr }));
  }));
  const outcomes = await Promise.all(workers);
  const results = [];
  let failed = false;
  for (const outcome of outcomes) {
    if (outcome.stderr !== "") process.stderr.write(outcome.stderr);
    try {
      const parsed = JSON.parse(outcome.stdout);
      results.push(...parsed.results);
    } catch {
      failed = true;
      process.stderr.write(`not ok - shard ${outcome.index} returned invalid output\n${outcome.stdout}\n`);
    }
    if (outcome.code !== 0 || outcome.signal !== null) failed = true;
  }
  results.sort((left, right) => left.ordinal - right.ordinal);
  if (results.length !== totalChecks
    || results.some((result, index) => result.ordinal !== index)
    || new Set(results.map(({ ordinal }) => ordinal)).size !== results.length) {
    failed = true;
    process.stderr.write(`not ok - shards returned incomplete or duplicate coverage (${results.length}/${totalChecks})\n`);
  }
  for (const [index, result] of results.entries()) {
    process.stdout.write(`${result.ok ? "ok" : "not ok"} ${index + 1} - ${result.name}\n`);
    if (!result.ok) failed = true;
  }
  process.stdout.write(`1..${totalChecks}\n`);
  process.exit(failed ? 1 : 0);
}

/**
 * authorizeHumanGuardOverride()'s chat-mode/pipeline-author-repair activation now requires
 * a genuine attended terminal (lib/chat-gate-ceremony.mjs, AGY-HGOFIX-2) -- unreachable from
 * a real detached `spawnSync` subprocess by design; that is the property the fix exists to
 * guarantee. Call the CLI's own exported `main()` in-process instead, injecting the same
 * test-only `dependencies` seam AGY-HGOFIX-2/3 already use in human-guard-override.test.mjs
 * and guard-lifecycle-ready.test.mjs, so this still exercises the real `authorize` command
 * logic end to end. `argv[0]` is the script path (see authorizeAction.argv's own shape in
 * human-guard-override.mjs); `main()` expects argv starting from the subcommand.
 */
function activateAuthorization(authorizeAction, selectionSha256) {
  let stdout = "";
  let stderr = "";
  const status = guardHumanOverrideMain(authorizeAction.argv.slice(1), {
    write: (text) => { stdout += text; }, writeError: (text) => { stderr += text; },
  }, { dependencies: { isattyFn: () => true, readLineFn: () => `HGO-${selectionSha256.slice(0, 8).toUpperCase()}` } });
  return { status, stdout, stderr };
}

// K150: the adapter's scope-only admission (hook-governance-admission.mjs, b8d4b4019) exits 0 with empty
// stdout on a root that is not governance-enrolled, so a case that expects a guard decision must enroll
// its temporary root. The exact consent marker is the smallest recognized positive enrollment (same
// shape as the Antigravity twin's fixture()); unenrolledFixture() keeps the passive, un-enrolled root.
function unenrolledFixture() {
  const root = mkdtempSync(join(tmpdir(), "codex-pretool-"));
  mkdirSync(join(root, ".claude"), { recursive: true });
  return root;
}

function enrollFixtureRoot(root) {
  mkdirSync(join(root, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(root, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({
    schema: "pipeline.onboarding-consent-marker.v1",
    status: "consent-given-onboarding-incomplete",
    consentGivenAt: "2026-10-02T00:00:00.000Z",
  }));
  return root;
}

function fixture() {
  return enrollFixtureRoot(unenrolledFixture());
}

function validPipelineUser(mode = "signature") {
  return readFileSync(join(pluginRoot, "..", "..", "pipeline.user.yaml"), "utf8")
    .replace('push_approval: "signature"', `push_approval: "${mode}"`);
}

function writeCanonicalManifest(root) {
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.yaml"),
    readFileSync(join(pluginRoot, "..", "..", "project", "pipeline.yaml"), "utf8"));
}

function lifecycleCommand(root, ...args) {
  const result = spawnSync(process.execPath, [onboardingScript, ...args], {
    cwd: root,
    // A shard is a Node `fork()` child.  Do not let its internal IPC markers
    // become input for the nested lifecycle CLI: Node reserves these values
    // for its own fork bootstrap and they are not part of that CLI's contract.
    env: {
      ...(readyLifecycleEnvByRoot.get(root) ?? process.env),
      NODE_CHANNEL_FD: undefined,
      NODE_UNIQUE_ID: undefined,
    },
    encoding: "utf8",
    shell: false,
  });
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
  return JSON.parse(result.stdout);
}

function followLifecycleAction(root, result, name) {
  assert.equal(result.nextAction?.argv?.[1], name, JSON.stringify(result));
  return lifecycleCommand(root, ...result.nextAction.argv.slice(1));
}

function executeFixtureAction(root, action, replacements, env = process.env) {
  const result = spawnSync(action.executable, action.argv.map((value) => replacements[value] ?? value), { cwd: root, env, encoding: "utf8", shell: false });
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
  return JSON.parse(result.stdout);
}

function refreshReadyFixtureVendorCopy(root) {
  const inspection = lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex");
  assert.equal(inspection.status, "migration-required", JSON.stringify(inspection));
  assert.ok(inspection.diagnostics.some((entry) => entry.code === "project_authority_vendor_sync_required"));
  writeFileSync(join(root, ".gitignore"), "/plugins/pipeline-core/\n");
  const env = readyLifecycleEnvByRoot.get(root);
  const plan = executeFixtureAction(root, inspection.nextAction, {}, env);
  assert.equal(plan.status, "ready", JSON.stringify(plan));
  assert.equal(plan.nextAction?.argv?.[1], "vendor-sync");
  const applied = executeFixtureAction(root, plan.nextAction, {}, env);
  assert.equal(applied.status, "applied", JSON.stringify(applied));
  let ready = lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex");
  if (ready.status === "migration-required"
    && ready.diagnostics.some((entry) => entry.code === "project_authority_remote_adoption_required")) {
    const adoptionPlan = executeFixtureAction(root, ready.nextAction, {}, env);
    assert.equal(adoptionPlan.status, "ready", JSON.stringify(adoptionPlan));
    assert.equal(adoptionPlan.nextAction?.argv?.[1], "apply");
    const adoptionApplied = executeFixtureAction(root, adoptionPlan.nextAction, {}, env);
    assert.equal(adoptionApplied.status, "applied", JSON.stringify(adoptionApplied));
    ready = lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex");
  }
  assert.equal(ready.status, "ready", JSON.stringify(ready));
}

function createReadyLifecycleFixture(mode = "chat", { currentDesignAuthoring = false } = {}) {
  // TEST-ONLY fixture inputs below are explicit synthetic PO answers. The
  // real CLI creates authority/checkpoint state; the real readback consumer
  // verifies its ticket and digests before the native adapter probes it.
  const root = mkdtempSync(join(tmpdir(), "codex-ready-hgo-"));
  const home = mkdtempSync(join(tmpdir(), "codex-ready-hgo-home-"));
  readyLifecycleExternalParents.add(home);
  const fixtureEnv = {
    ...process.env,
    PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE: home,
    HOME: home,
    USERPROFILE: home,
  };
  delete fixtureEnv.PIPELINE_PO_APPROVAL_DIRECTORY;
  readyLifecycleEnvByRoot.set(root, fixtureEnv);
  const portable = followLifecycleAction(root, lifecycleCommand(root, "plan", "--root", root, "--runner", "codex"), "apply-portable-seed");
  // The lifecycle setup itself uses the explicit legacy chat fixture route;
  // the HGO test below changes the final policy only after the project is
  // ready.  The uncommitted signature setting deliberately resolves
  // fail-closed to signature, which keeps this fixture focused on HGO's two policy
  // continuations instead of duplicating the full detached-proof ceremony
  // covered by project-onboarding-e2e.test.mjs.
  const initialized = spawnSync(process.execPath, [join(pluginRoot, "scripts", "onboarding-init.mjs"), "--root", root, "--runner", "codex", "--git-author-name", "Test Fixture", "--git-author-email", "fixture@example.invalid", "--human-approval", "chat", "--language", "en", "--advisor-export-consent", "declined"], { cwd: root, env: fixtureEnv, encoding: "utf8", shell: false });
  assert.equal(initialized.status, 0, `${initialized.stderr}\n${initialized.stdout}`);
  assert.match(readFileSync(join(root, "pipeline.user.yaml"), "utf8"), /push_approval: "chat"/u);
  assert.match(readFileSync(join(root, "pipeline.user.yaml"), "utf8"), /human_approval: "chat"/u);
  for (const args of [["config", "user.name", "Test Fixture"], ["config", "user.email", "fixture@example.invalid"], ["add", "pipeline.user.yaml"], ["commit", "--no-verify", "-m", "test fixture policy", "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]]) {
    const git = spawnSync("git", args, { cwd: root, env: fixtureEnv, encoding: "utf8", shell: false });
    assert.equal(git.status, 0, git.stderr);
  }
  const collect = (result, values, material = null) => {
    assert.equal(result.nextAction?.kind, "collect-input", JSON.stringify(result));
    const argv = result.nextAction.applyAction.argv.map((value) => values[value] ?? value);
    const index = argv.indexOf("--text-file");
    if (material !== null && index >= 0) {
      const path = join(root, argv[index + 1]);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, material);
    }
    return lifecycleCommand(root, ...argv.slice(1));
  };
  let runtimeInspection = lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex");
  assert.equal(runtimeInspection.status, "intake-required", JSON.stringify(runtimeInspection));
  assert.equal(runtimeInspection.runtime.firstRestartIntake.status, "capture-required");
  assert.ok(runtimeInspection.diagnostics.some((entry) => entry.code === "first_restart_material_capture_required"));
  assert.deepEqual(runtimeInspection.nextAction.inputs.map((input) => input.name), ["language", "profile", "projectDescription"]);
  assert.equal(runtimeInspection.nextAction.applyAction.argv.includes("--granted"), true,
    "the test fixture explicitly grants local intake consent through the returned action");
  const captured = collect(runtimeInspection, {
    "<PO_INTAKE_LANGUAGE>": "en",
    "<PO_INTAKE_PROFILE>": "mini", // not "feature": epic/feature binds its draft unapproved (finalPackageProfile, 1bd1d7bf6) and skips the design stop and chat acknowledgement below (K144)
  }, "HGO test fixture material.\n");
  assert.equal(captured.status, "applied", JSON.stringify(captured));
  runtimeInspection = lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex");
  assert.equal(runtimeInspection.runtime.firstRestartIntake.status, "captured", JSON.stringify(runtimeInspection));
  assert.doesNotMatch(JSON.stringify(runtimeInspection.diagnostics), /first_restart_material_capture_required/u);
  const runtimeOperation = runtimeInspection.status === "runtime-initialization-required"
    ? "runtime"
    : runtimeInspection.status === "runtime-attestation-required"
      ? "readback"
      : null;
  assert.ok(runtimeOperation !== null, JSON.stringify(runtimeInspection));
  const planCommand = runtimeOperation === "runtime" ? "plan-runtime" : "plan-readback";
  const applyCommand = runtimeOperation === "runtime" ? "initialize-runtime" : "apply-readback";
  const runtimePlan = followLifecycleAction(root, runtimeInspection, planCommand);
  const runtimeApplied = followLifecycleAction(root, runtimePlan, applyCommand);
  assert.equal(runtimeApplied.status, "restart-required", JSON.stringify(runtimeApplied));
  const barrier = readRestartBarrier({ rootDir: root });
  assert.equal(barrier.status, "present", JSON.stringify(barrier));
  assert.equal(barrier.barrier.state, "restart-required");
  assert.match(barrier.rawSha256, /^[a-f0-9]{64}$/u);
  const issued = issueLaunchTicket({ rootDir: root, barrierSha256: barrier.rawSha256 });
  const consumed = consumeRuntimeReadback({ rootDir: root, ticketId: issued.ticketId, token: issued.token, receipt: { schema: "pipeline.codex-project-runtime-readback.v1", barrierSha256: barrier.rawSha256, repositoryFingerprint: barrier.barrier.repositoryFingerprint, sourceSha256: barrier.barrier.sourceSha256, runtimeTargetsSha256: barrier.barrier.runtimeTargetsSha256, readerGenerationSha256: sha256("test-hgo-readback"), effectiveConfigSha256: sha256("test-hgo-config"), validatedAgentsSha256: sha256("test-hgo-agents"), ticketId: issued.ticketId, observedAtEpochMs: Date.now() } });
  assert.equal(consumed.barrier.state, "cleared");
  collect(lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex"), { "<PO_INTAKE_DESIGN_ANSWERS_JSON>": JSON.stringify([{ question: "Scope?", answer: "HGO fixture." }]) });
  const generated = followLifecycleAction(root, lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex"), "intake-generate-plan");
  lifecycleCommand(root, "intake-generate-apply", "--root", root, "--plan-sha256", generated.planSha256, "--activate", "--runner", "codex");
  // Greenfield intake now stops for an explicit, bounded architecture package
  // before the acknowledgement writer.  Keep this shared ready-fixture on the
  // public lifecycle route so every HGO consumer below exercises the current
  // bootstrap contract rather than an obsolete pre-design shortcut.
  const designStop = lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex");
  // QG-04 justification: the stop was never changed in strength. The lifecycle
  // (project-onboarding-v3.mjs, stagingDesignNeedsAuthoring) answers a still-draft
  // generated PRD/Spec with design-authoring-required; "architecture-design-required"
  // is published only for an already APPROVED PRD. The expectation is therefore the
  // same single kind for every caller, and `currentDesignAuthoring` no longer selects it.
  assert.equal(designStop.nextAction?.kind, "design-authoring-required", JSON.stringify(designStop));
  const contract = "docs/hgo-fixture-contract.md";
  const verification = "tests/hgo-fixture.test.mjs";
  mkdirSync(join(root, "docs"), { recursive: true });
  mkdirSync(join(root, "tests"), { recursive: true });
  writeFileSync(join(root, contract), "# HGO fixture contract\n");
  writeFileSync(join(root, verification), "import assert from 'node:assert/strict';\nassert.equal(true, true);\n");
  const module = {
    id: "hgo-fixture",
    responsibility: "Bounded Codex guard fixture.",
    nonResponsibilities: ["Production services"],
    ownedPaths: ["src/hgo-fixture.mjs", contract, verification],
    publicContracts: [contract],
    allowedDependencies: [],
    authorityEffects: [],
    verificationEntryPoints: [verification],
    adrReferences: [],
  };
  const architecture = {
    schema: "pipeline.architecture-design.v1",
    repositoryKind: "greenfield",
    disposition: {
      decision: "approved-scoped",
      scope: ["specs/", "architecture/", "src/hgo-fixture.mjs", contract, verification],
      rationale: "Bounded fixture design for lifecycle-guard coverage.",
    },
    modules: [module],
    implementationSurface: ["src/hgo-fixture.mjs"],
    fitnessModel: {
      schema: "pipeline.fitness-model.v1",
      profileId: "hgo-fixture",
      revision: 1,
      modules: [{ id: module.id, ownedPaths: module.ownedPaths, allowedDependencies: [], authorityEffects: [], verificationEntryPoints: [verification] }],
      allowedBoundaryCrossings: [],
      antiFragmentationPolicy: { rejectTrivialFacades: true, rejectDuplicatedFacades: true, minStatementsPerModule: 1 },
    },
    baseline: {
      schema: "pipeline.architecture-baseline.v1",
      baselineRevision: 1,
      acceptedViolations: [],
      ratchetMetrics: { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0 },
    },
  };
  const prdPath = join(root, designStop.nextAction.prdPath);
  // K144: the acknowledgement refuses a generated draft (BOOTSTRAP-ACK-PLACEHOLDER-CONTENT), so author the package and bind the spec digest via the marker route, as the Antigravity ready-fixture does.
  const language = readFileSync(prdPath, "utf8").match(/^<!-- po-language: ([a-z]{2}) -->/u)[1];
  writeFileSync(join(root, generated.targets.spec.path), "# Completed HGO fixture specification\n\n## Acceptance criteria\n- AC-01: WHEN the HGO fixture is acknowledged, the system SHALL bind its exact final document bytes.\n- AC-02: WHEN a document changes after planning, the system SHALL refuse stale digest authority.\n\n## Architecture\nThe intake checkpoint owns package paths; the marker writer binds the final specification digest.\n");
  writeFileSync(prdPath, `<!-- po-language: ${language} -->\n<!-- technical-spec-sha256: ${generated.targets.spec.afterSha256} -->\n# Completed HGO fixture design\n\n## Goal\nExercise lifecycle-guard coverage for the Codex adapter.\n\n## Scope\nThe fixture serves guard cases only; no Feature design semantics.\n\n## Acceptance\nThe completed specification defines the observable outcomes.\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(architecture, null, 2)}\n\`\`\`\n`);
  const markerPlan = lifecycleCommand(root, "intake-spec-marker-plan", "--root", root, "--runner", "codex");
  lifecycleCommand(root, "intake-spec-marker-apply", "--root", root, "--plan-sha256", markerPlan.planSha256, "--activate", "--runner", "codex");
  // Even this chat-mode fixture must use the dedicated acknowledgement
  // writer.  A generated draft is never permitted to skip directly to bind.
  followLifecycleAction(root, lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex"), "bootstrap-acknowledge-chat-apply");
  const bind = followLifecycleAction(root, lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex"), "bootstrap-bind-plan");
  followLifecycleAction(root, bind, "bootstrap-bind-apply");
  const readyResult = lifecycleCommand(root, "inspect", "--root", root, "--runner", "codex");
  assert.equal(readyResult.status, "ready");
  assert.equal(readyResult.runnerPermissions.status, "not-applicable");
  if (mode === "signature") {
    const sourcePath = join(root, "pipeline.user.yaml");
    const signatureSource = readFileSync(sourcePath, "utf8")
      .replace('push_approval: "chat"', 'push_approval: "signature"')
      .replace('human_approval: "chat"', 'human_approval: "signature"');
    writeFileSync(sourcePath, signatureSource);
  }
  return root;
}

// The full Codex onboarding path is an integration fixture.  It is intentionally
// exercised once per committed approval mode, then copied before each consumer:
// every test still receives its own `.git` directory and may mutate its own runtime
// receipts, but the repeated seven-process onboarding ceremony no longer dominates
// this guard suite's wall-clock time.
const readyLifecycleTemplates = new Map();
const readyLifecycleCloneParents = new Set();
process.once("exit", () => {
  for (const parent of readyLifecycleCloneParents) rmSync(parent, { recursive: true, force: true });
  for (const template of readyLifecycleTemplates.values()) rmSync(template, { recursive: true, force: true });
  for (const parent of readyLifecycleExternalParents) rmSync(parent, { recursive: true, force: true });
});

function readyLifecycleFixture(mode = "chat") {
  let template = readyLifecycleTemplates.get(mode);
  if (!template) {
    template = createReadyLifecycleFixture(mode);
    readyLifecycleTemplates.set(mode, template);
  }
  const parent = mkdtempSync(join(tmpdir(), "codex-ready-clone-"));
  const root = join(parent, "project");
  cpSync(template, root, { recursive: true, dereference: false });
  // cpSync does not keep the 0o700 private-state mode. The first guard child to touch it would repair it
  // in place and print a pid-bearing PB-ROOT-REPAIRED warning into its own denial reason; the replay
  // after authorization carries no such line, so the armed capability's denial digest never matches.
  if (process.platform !== "win32") {
    try { chmodSync(join(root, ".git", "agent-pipeline"), 0o700); } catch { /* the template made no private state */ }
  }
  readyLifecycleEnvByRoot.set(root, readyLifecycleEnvByRoot.get(template));
  readyLifecycleCloneParents.add(parent);
  return root;
}

function run(input, root = fixture(), {
  claudeProjectDir = root,
  hookCwd = root,
  adapterScript = adapter,
  // One adapter start takes seconds even alone; the Full Verify runs many suites at once, where 8 s ended the child (status null) in
  // cases 8 and 15 of two runs. 30 s stays below the 45 s production hook timeout, so a hung adapter is still caught.
  timeoutMs = 30_000,
  nodeOptions = process.env.NODE_OPTIONS,
} = {}) {
  const envelope = typeof input === "string" ? input : {
    cwd: root,
    ...input,
  };
  const inputRoot = mkdtempSync(join(tmpdir(), "codex-pretool-input-"));
  const inputPath = join(inputRoot, "input.json");
  writeFileSync(inputPath, typeof envelope === "string" ? envelope : JSON.stringify(envelope));
  const inputFd = openSync(inputPath, "r");
  try {
    return spawnSync(process.execPath, [adapterScript], {
      cwd: hookCwd,
      env: {
        ...(readyLifecycleEnvByRoot.get(root) ?? process.env),
        CLAUDE_PROJECT_DIR: claudeProjectDir,
        ...(nodeOptions === undefined ? {} : { NODE_OPTIONS: nodeOptions }),
      },
      encoding: "utf8",
      stdio: [inputFd, "pipe", "pipe"],
      timeout: timeoutMs,
    });
  } finally {
    closeSync(inputFd);
    rmSync(inputRoot, { recursive: true, force: true });
  }
}

let checkOrdinal = 0;
const readyChatChecks = new Set([
  "attended Human override admits only the exact next tool call and is then consumed",
  "Pipeline Author Repair selects one exact source root and consumes one patch",
  "local plugin-cache installation offers the human-gated HGO route without an audit retry loop",
  "a safe Bash local-plugin-install denial does not expose the original command outside HGO",
  "a secret-bearing Bash cross-repository-boundary denial never carries the secret verbatim",
  "override persistence failure remains a sanitized fail-closed denial",
  "Codex routes a documented Git override prefix to the Push-Gate's actual command",
  "Codex adapter records a dispatched agent's receipt from the prescribed bootstrap before its first absolute-path Write",
  "NVA-CROSSREPOGUIDANCE-1: an ordinary in-root denial still prints the session's own root, unchanged",
]);

function selectedShard(name, ordinal) {
  if (readyChatChecks.has(name)) return 0;
  if (name.startsWith("ADR-0059 Decision 4:")) return 1;
  return 1 + (ordinal % 2);
}

function check(name, fn) {
  const ordinal = checkOrdinal++;
  if (checkFilter !== "" && !name.includes(checkFilter)) return;
  if (Number.isInteger(shardIndex) && selectedShard(name, ordinal) !== shardIndex) return;
  const startedAt = process.hrtime.bigint();
  try {
    fn();
    passed++;
    if (Number.isInteger(shardIndex)) shardResults.push({ ordinal, name, ok: true });
    else process.stdout.write(`ok ${passed} - ${name}\n`);
  } catch (error) {
    process.stderr.write(`not ok - ${name}\n${error.stack}\n`);
    process.exitCode = 1;
    if (Number.isInteger(shardIndex)) shardResults.push({ ordinal, name, ok: false });
  } finally {
    if (process.env.PIPELINE_CODEX_PRETOOL_PROFILE === "1") {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      process.stderr.write(`# profile ${elapsedMs.toFixed(1)}ms - ${name}\n`);
    }
  }
}

function decision(result) {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).hookSpecificOutput;
}

/** Isolate and parse the trailing "Guard recovery route:" JSON blob a denial reason carries. */
function guardRecoveryRoute(reason) {
  const marker = "Guard recovery route:\n";
  const index = reason.lastIndexOf(marker);
  assert.notEqual(index, -1, `no "Guard recovery route:" block in: ${reason}`);
  return JSON.parse(reason.slice(index + marker.length));
}

// Local-build stamp convention: <semver>+codex.<YYYYMMDDHHMMSS>.<short-oid>,
// where <short-oid> is the 7-character OID of the functional commit whose
// content the build carries. Documented in
// docs/claude-local-plugin-development.md ("The cachebuster mechanism and
// version convention"); the Claude manifest carries the same shape with a
// `claude.` prefix. Base versions are compared by splitting at `+`, so both
// manifests agree while carrying different stamps.
// Git's configured abbreviation length is repository-local. Release stamping
// records a lowercase unambiguous abbreviation, which may be seven or more
// characters; this repository's candidate generator emits eight.
const CODEX_BUILD_METADATA = /^codex\.\d{14}\.[0-9a-f]{7,40}$/u;

check("Codex manifest matches the repository version and has a native hook descriptor", () => {
  const manifest = JSON.parse(readFileSync(join(pluginRoot, ".codex-plugin", "plugin.json"), "utf8"));
  const repositoryVersion = readFileSync(join(pluginRoot, "..", "..", "VERSION"), "utf8").trim();
  assert.equal(manifest.name, "pipeline-core");
  const [baseVersion, buildMetadata = null] = manifest.version.split("+");
  assert.equal(baseVersion, repositoryVersion);
  if (buildMetadata !== null) assert.match(buildMetadata, CODEX_BUILD_METADATA);
  assert.equal(manifest.hooks, "./hooks/codex-hooks.json");
});

check("Codex build-metadata stamp admits timestamp-and-OID and rejects malformed forms", () => {
  for (const accepted of [
    "codex.20260808104333.c4be063",
    "codex.20260101000000.0000000",
    "codex.20991231235959.abcdef0",
  ]) {
    assert.match(accepted, CODEX_BUILD_METADATA);
  }
  for (const rejected of [
    "codex.20260808104333", // timestamp only, no OID
    "codex.20260808104333.c4be06", // OID too short
    `codex.20260808104333.${"a".repeat(41)}`, // OID exceeds a full Git object ID
    "codex.20260808104333.C4BE063", // OID not lowercase hex
    "codex.20260808104333.zzzzzzz", // OID not hex
    "codex.2026080810433.c4be063", // timestamp too short
    "codex.202608081043330.c4be063", // timestamp too long
    "claude.20260808104333.c4be063", // wrong runner
    "codex.20260808104333.c4be063.extra", // trailing segment
    "xcodex.20260808104333.c4be063", // unanchored prefix
    "codex.20260808104333.c4be063 ", // trailing whitespace
    "", // empty
  ]) {
    assert.doesNotMatch(rejected, CODEX_BUILD_METADATA);
  }
});

check("descriptor uses quoted PLUGIN_ROOT with Windows parity for both routing families", () => {
  const descriptor = JSON.parse(readFileSync(join(hookDir, "codex-hooks.json"), "utf8"));
  const sessionStart = descriptor.hooks.SessionStart;
  assert.equal(sessionStart.length, 1);
  assert.equal(sessionStart[0].matcher, "startup|resume|clear|compact");
  // K144, QG-04 restatement at equal strength: the SessionStart hint ships `--runner codex` (read by codex-session-start-hint.mjs).
  assert.equal(sessionStart[0].hooks[0].command, "node \"${PLUGIN_ROOT}/hooks/codex-session-start-hint.mjs\" --runner codex");
  assert.equal(sessionStart[0].hooks[0].commandWindows, sessionStart[0].hooks[0].command);
  assert.equal(sessionStart[0].hooks[0].timeout, 10);
  const entries = descriptor.hooks.PreToolUse;
  assert.deepEqual(entries.map((entry) => entry.matcher), ["spawn_agent|update_plan", "spawn_agent", "Bash", "apply_patch|Edit|Write", "wait_agent"]);
  const [slicing, dispatch, ...guardEntries] = entries;
  assert.equal(slicing.hooks.length, 1);
  const slicingHook = slicing.hooks[0];
  assert.equal(slicingHook.command, "node \"${PLUGIN_ROOT}/hooks/codex-slicing-hint.mjs\" PreToolUse");
  assert.equal(slicingHook.commandWindows, slicingHook.command);
  assert.equal(slicingHook.timeout, 10);
  assert.equal(slicingHook.statusMessage, "Evaluating optional task slicing");
  assert.equal(dispatch.hooks.length, 1);
  assert.equal(dispatch.hooks[0].command, "node \"${PLUGIN_ROOT}/hooks/guard-dispatch.mjs\"");
  assert.equal(dispatch.hooks[0].commandWindows, dispatch.hooks[0].command);
  assert.equal(dispatch.hooks[0].timeout, 120);
  assert.equal(dispatch.hooks[0].statusMessage, "Checking dispatch packet");
  for (const entry of guardEntries) {
    assert.equal(entry.hooks.length, 1);
    const hook = entry.hooks[0];
    assert.equal(hook.command, "node \"${PLUGIN_ROOT}/hooks/codex-pretool-guard.mjs\"");
    assert.equal(hook.commandWindows, hook.command);
    assert.equal(hook.timeout, 45);
    assert.match(hook.statusMessage, /^Checking Agent-Pipeline /);
  }
});

check("Human override Git observation keeps a bounded cold-repository budget", () => {
  const source = readFileSync(adapter, "utf8");
  assert.match(source, /\{ capMs: 4_500, reserveMs: 750 \}/u);
  assert.doesNotMatch(source, /\{ capMs: 300, reserveMs: 400 \}/u);
});

check("lifecycle guard timeout derives from adapter budget and preserves recovery reserve", () => {
  const source = readFileSync(adapter, "utf8");
  const budget = Number(source.match(/const HOOK_BUDGET_MS = ([\d_]+);/u)?.[1].replaceAll("_", ""));
  const lifecycleBudget = source.match(/const LIFECYCLE_GUARD_BUDGET = Object\.freeze\(\{\s*capMs: Math\.floor\(HOOK_BUDGET_MS \/ 2\),\s*reserveMs: Math\.floor\(HOOK_BUDGET_MS \/ 6\),\s*\}\);/u);
  assert.equal(budget, 42_000);
  assert.ok(lifecycleBudget, "the lifecycle cap must derive from the outer adapter budget");
  const capMs = Math.floor(budget / 2);
  const reserveMs = Math.floor(budget / 6);
  assert.ok(capMs >= 10_000, "the cold lifecycle guard needs at least ten seconds");
  assert.ok(reserveMs >= 5_000, "denial handling needs a meaningful reserve");
  assert.ok(capMs + reserveMs < budget, "the nested lifecycle guard cannot consume the whole adapter budget");
  assert.match(source, /\}, LIFECYCLE_GUARD_BUDGET\);/u);
});

check("push guard gets a bounded share sized above the recorded run while other guards retain defaults", () => {
  const source = readFileSync(adapter, "utf8");
  const outerBudget = Number(source.match(/const HOOK_BUDGET_MS = ([\d_]+);/u)?.[1].replaceAll("_", ""));
  const push = source.match(/"guard-push\.mjs": \{ capMs: ([\d_]+), reserveMs: ([\d_]+) \}/u);
  const defaults = source.match(/default: \{ capMs: ([\d_]+), reserveMs: ([\d_]+) \}/u);
  assert.equal(outerBudget, 42_000);
  assert.ok(push, "push guard must have its own explicit bounded share");
  const [, pushCapText, pushReserveText] = push;
  const pushCap = Number(pushCapText.replaceAll("_", ""));
  const pushReserve = Number(pushReserveText.replaceAll("_", ""));
  assert.ok(pushCap > 14_090, "push share must exceed the observed successful 14,090ms run");
  assert.ok(Number.isFinite(pushCap) && pushCap < outerBudget);
  assert.ok(Number.isFinite(pushReserve) && pushReserve >= 5_000);
  assert.ok(pushCap + pushReserve < outerBudget, "push timeout must leave recovery headroom under the outer cap");
  assert.deepEqual(defaults?.slice(1).map((value) => Number(value.replaceAll("_", ""))), [8_000, 5_000]);
  assert.match(source, /if \(available <= 0\) return timedOutSpawnResult\(\);/u,
    "outer exhaustion must remain a typed fail-closed timeout");

  // Production boundedSpawn chooses min(cap, outer - elapsed - reserve).
  // A preceding default guard consuming its full cap still leaves the push
  // guard's full share and more than the declared reserve before outer timeout.
  const afterPriorDefault = outerBudget - 8_000;
  const available = afterPriorDefault - pushReserve;
  const timeout = Math.max(1, Math.min(pushCap, available));
  assert.equal(timeout, pushCap);
  assert.ok(afterPriorDefault - timeout >= pushReserve);
  const exhaustedElapsed = outerBudget - pushReserve;
  assert.ok(outerBudget - exhaustedElapsed - pushReserve <= 0,
    "an exhausted outer budget must deny before spawning another child");
});

check("production adapter gives a slow push guard its dedicated share", () => {
  const readyTemplate = createReadyLifecycleFixture("chat", { currentDesignAuthoring: true });
  const makeReadyRoot = () => {
    const parent = mkdtempSync(join(tmpdir(), "codex-ready-push-budget-clone-"));
    const root = join(parent, "project");
    cpSync(readyTemplate, root, { recursive: true, dereference: false });
    readyLifecycleEnvByRoot.set(root, readyLifecycleEnvByRoot.get(readyTemplate));
    readyLifecycleCloneParents.add(parent);
    return root;
  };
  const baselineRoot = makeReadyRoot();
  const candidateRoot = makeReadyRoot();
  const hungRoot = makeReadyRoot();
  assert.equal(observeGovernanceScope({ rootDir: candidateRoot }).requiresEnforcement, true,
    JSON.stringify(observeGovernanceScope({ rootDir: candidateRoot })));
  const repoRoot = join(pluginRoot, "..", "..");
  mkdirSync(join(repoRoot, "scratch"), { recursive: true }); // a fresh clone has no scratch/ yet
  const adapterFixture = mkdtempSync(join(repoRoot, "scratch", "codex-push-budget-adapter-"));
  const copiedPluginRoot = join(adapterFixture, "pipeline-core");
  cpSync(pluginRoot, copiedPluginRoot, { recursive: true, dereference: false });
  const copiedAdapter = join(copiedPluginRoot, "hooks", "codex-pretool-guard.mjs");
  const candidateAdapterSource = readFileSync(copiedAdapter, "utf8");
  writeFileSync(join(copiedPluginRoot, "hooks", "guard-push.mjs"),
    `#!/usr/bin/env node\nawait new Promise((resolve) => setTimeout(resolve, 9_200));\nprocess.exit(0);\n`);
  const preload = join(adapterFixture, "synthetic-user-info.mjs");
  writeFileSync(preload, [
    'import os from "node:os";',
    'os.userInfo = () => ({ uid: 65000, gid: 65000, username: "pipeline-fixture", homedir: process.env.HOME, shell: "" });',
    "",
  ].join("\n"));
  // The adapter children (and the userInfo preload) run with the fixture's own synthetic HOME, never the runner's.
  for (const root of [baselineRoot, candidateRoot, hungRoot]) {
    assert.match(readyLifecycleEnvByRoot.get(root)?.HOME ?? "", /codex-ready-hgo-home-/u, "the adapter children must get a synthetic HOME");
  }
  try {
    const invocation = {
      tool_name: "Bash",
      tool_input: { command: "git push origin deadbeef:refs/heads/test" },
    };
    const options = {
      adapterScript: copiedAdapter,
      // This harness timeout allows the unchanged 42s production adapter
      // ceiling plus process startup/cleanup overhead.
      timeoutMs: 50_000,
      nodeOptions: `--import=${preload}`,
    };
    writeFileSync(copiedAdapter, candidateAdapterSource.replace(
      '"guard-push.mjs": { capMs: 24_000, reserveMs: 8_000 },',
      '"guard-push.mjs": { capMs: 8_000, reserveMs: 5_000 },',
    ));
    const baselineResult = run(invocation, baselineRoot, options);
    const baseline = decision(baselineResult);
    assert.equal(baseline.permissionDecision, "deny");
    assert.match(baselineResult.stderr, /nested-guard-failed guard="guard-push\.mjs" failure="ETIMEDOUT"/u);

    writeFileSync(copiedAdapter, candidateAdapterSource);
    const candidateResult = run(invocation, candidateRoot, options);
    // Codex treats the adapter's normal exit with no PreToolUse payload as
    // implicit allow; the adapter emits JSON only when denying.
    assert.equal(candidateResult.status, 0, candidateResult.stderr);
    assert.equal(candidateResult.stdout, "");
    assert.equal(candidateResult.stderr, "");
    assert.doesNotMatch(candidateResult.stderr, /nested-guard-failed guard="guard-push\.mjs" failure="ETIMEDOUT"/u);

    writeFileSync(join(copiedPluginRoot, "hooks", "guard-push.mjs"),
      `#!/usr/bin/env node\nawait new Promise((resolve) => setTimeout(resolve, 30_000));\nprocess.exit(0);\n`);
    const hungResult = run(invocation, hungRoot, options);
    const hung = decision(hungResult);
    assert.equal(hung.permissionDecision, "deny");
    assert.match(hungResult.stderr, /nested-guard-failed guard="guard-push\.mjs" failure="ETIMEDOUT"/u);
  } finally {
    rmSync(adapterFixture, { recursive: true, force: true });
  }
});

check("Bash, apply_patch, Edit and Write each reach their intended guard family", () => {
  const root = readyLifecycleFixture("chat");
  writeFileSync(join(root, ".claude", "guard-config.json"), JSON.stringify({
    protectedTestPaths: [{ id: "NATIVE-TEST", pattern: "locked\\.test\\.mjs$", reason: "locked fixture" }],
  }));
  refreshReadyFixtureVendorCopy(root);

  const bash = decision(run({ tool_name: "Bash", tool_input: { command: "git reset --hard" } }, root));
  assert.equal(bash.permissionDecision, "deny");
  assert.match(bash.permissionDecisionReason, /git-guard/);

  const patch = decision(run({
    tool_name: "apply_patch",
    tool_input: { command: "*** Begin Patch\n*** Update File: locked.test.mjs\n@@\n-old\n+new\n*** End Patch" },
  }, root));
  assert.equal(patch.permissionDecision, "deny");
  assert.match(patch.permissionDecisionReason, /guard-testpath/);

  for (const tool_name of ["Edit", "Write"]) {
    const output = decision(run({ tool_name, tool_input: { file_path: "locked.test.mjs" } }, root));
    assert.equal(output.permissionDecision, "deny");
    assert.match(output.permissionDecisionReason, /NATIVE-TEST/);
  }
});

check("multiple Bash guard denials are aggregated into one Codex decision", () => {
  // This assertion covers the adapter's aggregate-denial path, so its fixture
  // must cross the same governance admission boundary as a production project.
  const root = readyLifecycleFixture("chat");
  const output = decision(run({
    tool_name: "Bash",
    tool_input: { command: "git reset --hard && git push origin deadbeef:refs/heads/test" },
  }, root));
  assert.equal(output.permissionDecision, "deny");
  assert.match(output.permissionDecisionReason, /git-guard/);
  assert.match(output.permissionDecisionReason, /guard-push/);
});

// F1 (NVA-A7FIX-1, Nova A Slice A7 comprehensive gate Critic review): the adapter's
// own guard-push.mjs spawn-decision regex used to be a SECOND, hand-maintained
// approximation of "is this a push", narrower than guard-push.mjs's own detector
// (which normalizes through lib/git-cmd.mjs's normalizeGlobalGitOptions before
// testing). `git --git-dir=.git --work-tree=. push origin main` and a repeated `-C`
// override both matched guard-push.mjs's own detector but NOT the adapter's old
// regex, so on Codex this exact shape reached the shell with the push gate never
// evaluated at all. The fix shares the SAME normalization primitive both files rely
// on instead of a second regex that can drift from it.
check("F1: codex adapter recognizes every push shape guard-push.mjs itself recognizes, via shared normalization", () => {
  const root = fixture();
  // guard-push.mjs's own comment (guard-push.mjs:328-335) names these two forms as
  // exactly what its whole-string, normalized detector catches that a positional
  // detector cannot -- the regression basis for this fix.
  for (const command of [
    "git --git-dir=.git --work-tree=. push origin main",
    "git -C repo -C nested push origin main",
  ]) {
    const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
    assert.equal(output.permissionDecision, "deny", command);
    // guard-push.mjs's own denial text always names itself ("BLOCKED (guard-push,
    // ..."); this string appearing in the aggregated reason is proof guard-push.mjs
    // was actually spawned and evaluated the command, not merely that SOME guard
    // denied it (guard-git.mjs is also spawned for any `git` command, but is
    // documented not to block a plain push).
    assert.match(output.permissionDecisionReason, /guard-push/, `${command}\n${output.permissionDecisionReason}`);
  }
});

// Negative case for the same fix: a command that merely CONTAINS the substring
// "push" -- or is a `git` command at all -- must not be misclassified as a push by
// the new normalized detector. `git status` and a read-only `git log` search whose
// pattern says "push later" are both fully allowed today (no push gate applies);
// the fixed detector must keep
// allowing them, proving the shared-normalization fix narrows to real pushes and
// does not silently widen scope to any command whose text merely mentions "push".
// The second command is deliberately non-mutating so independent commit-message
// provenance policy cannot mask this classifier assertion.
check("F1: the shared-normalization fix does not widen push detection to non-push commands", () => {
  const root = fixture();
  for (const command of ["git status", 'git log -1 --format=%s --grep="push later"']) {
    const result = run({ tool_name: "Bash", tool_input: { command } }, root);
    assert.equal(result.status, 0, `${command}\n${result.stderr}`);
    assert.equal(result.stdout, "", command);
  }
});

// F1 round 2 (NVA-A7FIX-2, fixing Critic F-1 against the round-1 fix itself): the round-1
// shared-normalization fix imported ONLY guard-push.mjs's whole-string branch
// (stripQuotedSegments + normalizeGlobalGitOptions), silently dropping the coverage its
// OWN cruder old regex happened to provide for guard-push.mjs's other two branches
// (`directPush`, `shellWrapperPush`): `git.exe -C repo push origin main`,
// `sh -c "git push origin main"`, `bash -c 'git push'`, `ssh host "git push"` all matched
// guard-push.mjs's own detector but not the round-1 adapter regex. The fix now calls
// guard-push.mjs's own single shared `commandIsGitPush` function (all three branches),
// so codex-pretool-guard.mjs and guard-push.mjs can never independently drift again.
// A manifest with an active, human-approval-required push gate is required here (unlike
// the two whole-string-branch cases above, which block via the manifest-independent
// cross-repository-ambiguity check) so guard-push.mjs's own evaluation actually reaches a
// blocking decision for the positional/wrapper shapes, proving the guard was truly spawned
// and evaluated the command rather than merely not crashing.
check("F1 round 2: codex adapter recognizes the directPush and shellWrapperPush shapes guard-push.mjs itself recognizes", () => {
  const root = fixture();
  writeFileSync(join(root, ".claude", "pipeline.yaml"), [
    "schema: pipeline.manifest.v0",
    "gates:",
    "  push:",
    "    mode: blocking",
    "    type: human",
    "    approval: required",
    "",
  ].join("\n"));
  for (const command of [
    "git.exe -C repo push origin main", // directPush: git.exe -C <dir> push
    'sh -c "git push origin main"', // shellWrapperPush: sh -c "git push ..."
    "bash -c 'git push'", // shellWrapperPush: bash -c 'git push'
    'ssh host "git push"', // shellWrapperPush: ssh host "git push"
  ]) {
    const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
    assert.equal(output.permissionDecision, "deny", command);
    assert.match(output.permissionDecisionReason, /guard-push/, `${command}\n${output.permissionDecisionReason}`);
  }
});

// F1 round 3 (NVA-PUSHCLASS-1): the shared classifier itself (commandIsGitPush,
// lib/git-cmd.mjs) missed a backslash-escaped whitespace value inside a `-c` global
// option and an unrecognized `--config-env` global option -- both slipped past this
// adapter's prefilter (`commandIsGitPush(command) ? ["guard-push.mjs"] : []` above)
// entirely, so guard-push.mjs never even ran to evaluate them; one of these exact
// shapes reached a remote past a blocking signature gate in a real session. Fixed at
// the shared classifier (both callers reuse it, so neither can independently drift),
// proven here the same way F1 rounds 1/2 are: the adapter must now spawn
// guard-push.mjs for these forms too.
check("F1 round 3: codex adapter recognizes the escaped-value and unrecognized-global-option push shapes lib/git-cmd.mjs now classifies", () => {
  const root = fixture();
  writeFileSync(join(root, ".claude", "pipeline.yaml"), [
    "schema: pipeline.manifest.v0",
    "gates:",
    "  push:",
    "    mode: blocking",
    "    type: human",
    "    approval: required",
    "",
  ].join("\n"));
  for (const command of [
    // backslash-escaped whitespace inside a -c value (synthetic path, not a real key)
    "git -c core.sshCommand=ssh\\ -i\\ /home/u/.ssh/id\\ -o\\ IdentitiesOnly=yes push -u origin branch",
    // --config-env: an unrecognized global option before the subcommand
    "git --config-env=core.sshCommand=VAR push origin HEAD",
  ]) {
    const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
    assert.equal(output.permissionDecision, "deny", command);
    assert.match(output.permissionDecisionReason, /guard-push/, `${command}\n${output.permissionDecisionReason}`);
  }
});

check("bounded rg-to-rg search filtering remains read-only without an override loop", () => {
  const root = fixture();
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  writeFileSync(join(root, "README.md"), "fixture\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "fixture");
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  const startedAt = Date.now();
  const output = run({
    tool_name: "Bash",
    tool_input: { command: "rg --files . | rg lifecycle" },
  }, root);
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 2_000, `grammar denial exceeded strict elapsed bound: ${elapsedMs}ms`);
  assert.equal(output.status, 0, output.stderr);
  assert.equal(output.stdout, "");
});

check("attended Human override admits only the exact next tool call and is then consumed", () => {
  const root = readyLifecycleFixture("chat");
  const input = { tool_name: "Write", tool_input: { file_path: "notes.md", content: "attended\n" } };
  const first = decision(run(input, root));
  assert.equal(first.permissionDecision, "deny");
  const request = first.permissionDecisionReason.match(/--request-sha256 ([a-f0-9]{64})/u)?.[1];
  assert.match(request ?? "", /^[a-f0-9]{64}$/u);
  const planned = spawnSync(process.execPath, [
    humanOverrideScript, "plan", "--repo", root, "--request-sha256", request,
  ], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(planned.status, 0, planned.stderr);
  const plan = JSON.parse(planned.stdout);
  const reason = "PO explicitly approved this exact attended test write";
  const prepared = spawnSync(process.execPath, [
    humanOverrideScript,
    "prepare-authorization",
    "--repo",
    root,
    "--request-sha256",
    request,
    "--plan-sha256",
    plan.planSha256,
    "--reason",
    reason,
  ], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(prepared.status, 0, prepared.stderr);
  const authorization = JSON.parse(prepared.stdout);
  const authorized = activateAuthorization(authorization.authorizeAction, authorization.selectionSha256);
  assert.equal(authorized.status, 0, authorized.stderr);
  const allowed = run(input, root);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(allowed.stdout, "");
  assert.match(allowed.stderr, /exact one-time capability consumed/u);
  const replay = decision(run(input, root));
  assert.equal(replay.permissionDecision, "deny");
});

check("ADR-0059 Decision 4: the continuation names the configured mode's own final step, in both modes", () => {
  // The adapter prints the `authorize-by-signature` continuation in exactly one branch, and
  // until now no fixture in this suite ever reached it -- both HGO fixtures pinned
  // push_approval to "chat", so the signature branch had zero coverage while three of the
  // four guards in this family already carried the equivalent pin. Decision 4 makes it a
  // DoD item: the printed next-step command must match the LIVE configuration, so both
  // modes are exercised here and each assertion is bound to the mode the fixture actually
  // committed, not to the loop variable that produced it.
  for (const mode of ["chat", "signature"]) {
    const root = readyLifecycleFixture(mode);
    // Read back what the repository carries.  The signature variant is
    // deliberately uncommitted and therefore resolves fail-closed; this --
    // not the loop variable -- is the live configuration the printed command
    // has to agree with.
    const committed = readFileSync(join(root, "pipeline.user.yaml"), "utf8")
      .match(/human_approval:\s*"([a-z]+)"/u)?.[1];
    assert.equal(committed, mode, "fixture did not commit the mode it claims");

    const denied = decision(run({
      tool_name: "Write",
      tool_input: { file_path: "notes.md", content: "decision-4\n" },
    }, root));
    assert.equal(denied.permissionDecision, "deny", `mode=${committed}`);
    const reason = denied.permissionDecisionReason;
    // The mode-common first step is always the read-only planner.
    assert.match(reason, /Human override available for this exact action/u, `mode=${committed}`);
    assert.match(reason, /\bplan --repo\b/u, `mode=${committed}`);
    if (committed === "chat") {
      assert.match(reason, /prepare-authorization --repo/u, `mode=${committed}`);
    }
    if (committed === "signature") {
      // The explicit `gates.human_approval is "signature"` clause lived in the removed
      // sign-intent sentence (A2, PO decision 2026-10-27). Slice A2-c3 puts the clause back
      // inside the single continuation sentence, so the printed mode is asserted again here
      // (the committed mode, not the loop variable), in addition to the fact that
      // prepare-for-signature is printed in signature mode only (the chat-mode branch below
      // refuses it).
      assert.match(reason, /prepare-for-signature --repo/u, `mode=${committed}`);
      assert.ok(
        reason.includes(`gates.human_approval is "${committed}"`),
        `the continuation must name the configured mode again (mode=${committed})`,
      );
    }
    if (committed === "chat") {
      assert.doesNotMatch(reason, /prepare-for-signature/u,
        "chat mode must not offer the signature-only prepare-for-signature command");
      assert.match(reason, /\bauthorize --repo\b[^\n]*--selection-sha256[^\n]*--activate/u,
        "chat mode must offer the in-session activate step");
      assert.doesNotMatch(reason, /authorize-by-signature/u,
        "chat mode must not offer the signature-only final step");
      assert.doesNotMatch(reason, /emit-signature-digest/u,
        "chat mode has no signing step; nothing to emit a digest for");
      assert.doesNotMatch(reason, /sign-intent|human-held Ed25519 key/u,
        "chat mode must not advertise the PO/operator's external signing step");
    } else {
      // PO decision 2026-10-27 (backlog/items/2026-10-03-signature-ceremony-requires-
      // operator-work-and-breaks.md), superseding the 2026-08-18 four-step sequence: the
      // agent runs the one prepare-for-signature command in-session (pure local digest
      // computation, ADR-0059 Decision 1), the person then receives exactly one sign-intent
      // command, and the agent imports the proof by the full path that command writes.
      assert.match(
        reason,
        /Then, in this session, the agent runs prepare-for-signature[^\n]*exactly one sign-intent command[^\n]*authorize-by-signature by the full path that command writes:\n[^\n]*prepare-for-signature --repo/u,
        "signature mode must offer the one prepare-for-signature command with its one-command explanation",
      );
      assert.doesNotMatch(reason, /prepare-authorization --repo/u,
        "signature mode no longer offers the former separate prepare-authorization step");
      assert.doesNotMatch(reason, /emit-signature-digest/u,
        "signature mode no longer offers the separate digest-emission step");
      assert.doesNotMatch(reason, /<external-proof\.json>|<proof-path-from-sign-intent>|<intent-sha256-from-emit-signature-digest>/u,
        "signature mode prints no proof or intent placeholder token");
      assert.doesNotMatch(reason, /\bauthorize-by-signature --repo\b/u,
        "signature mode prints no separate authorize-by-signature command line");
      assert.doesNotMatch(reason, /--activate/u,
        "signature mode must not offer the in-session activate step");
      assert.doesNotMatch(reason, /--selection-sha256/u,
        "signature mode has no in-session selection to confirm");
    }
    rmSync(root, { recursive: true, force: true });
  }
});

check("Pipeline Author Repair selects one exact source root and consumes one patch", () => {
  const root = readyLifecycleFixture("chat");
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
  const sourceRoot = join(root, "plugins", "pipeline-core");
  mkdirSync(join(sourceRoot, ".codex-plugin"), { recursive: true });
  mkdirSync(join(sourceRoot, "lib"), { recursive: true });
  writeFileSync(join(sourceRoot, ".codex-plugin", "plugin.json"), '{"name":"pipeline-core","version":"0.4.7"}\n');
  writeFileSync(join(sourceRoot, "lib", "repair.mjs"), "export const repaired = false;\n");
  git("add", "plugins/pipeline-core");
  git("commit", "-q", "-m", "author repair fixture");
  const input = {
    tool_name: "apply_patch",
    tool_input: {
      command: "*** Begin Patch\n*** Update File: plugins/pipeline-core/lib/repair.mjs\n@@\n-export const repaired = false;\n+export const repaired = true;\n*** End Patch",
    },
  };
  const first = decision(run(input, root));
  assert.equal(first.permissionDecision, "deny");
  assert.match(first.permissionDecisionReason, /Pipeline Author Repair is available/u);
  assert.match(first.permissionDecisionReason, new RegExp(`--author-source-root ${JSON.stringify(sourceRoot)}`, "u"));
  const request = first.permissionDecisionReason.match(/--request-sha256 ([a-f0-9]{64})/u)?.[1];
  assert.match(request ?? "", /^[a-f0-9]{64}$/u);
  const planned = spawnSync(process.execPath, [
    humanOverrideScript, "plan", "--repo", root, "--request-sha256", request,
    "--author-source-root", sourceRoot,
  ], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(planned.status, 0, planned.stderr);
  const plan = JSON.parse(planned.stdout);
  assert.equal(plan.mode, "pipeline-author-repair");
  assert.equal(plan.authorSourceRoot, sourceRoot);
  const reason = "PO explicitly approved this exact source repair";
  const prepared = spawnSync(process.execPath, [
    humanOverrideScript, "prepare-authorization", "--repo", root,
    "--request-sha256", request, "--plan-sha256", plan.planSha256,
    "--reason", reason, "--author-source-root", sourceRoot,
  ], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(prepared.status, 0, prepared.stderr);
  const authorization = JSON.parse(prepared.stdout);
  const authorized = activateAuthorization(authorization.authorizeAction, authorization.selectionSha256);
  assert.equal(authorized.status, 0, authorized.stderr);
  const allowed = run(input, root);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(allowed.stdout, "");
  assert.match(allowed.stderr, /exact one-time capability consumed/u);
  assert.equal(decision(run(input, root)).permissionDecision, "deny");
});

// AC-262 (signing parity, PO decision 2026-11-02): on every runner the agent prepares and only the
// sign-off is the person's. The refusal for a human-terminal signing command carries that sentence.
check("AC-262: the human-terminal signing refusal tells the agent to hand over the command and prepare itself", () => {
  const refusal = externalPoSigningOnly();
  assert.equal(refusal.exitCode, 2);
  assert.match(refusal.stderr, /EXTERNAL ACTION REQUIRED/u);
  assert.match(refusal.stderr, /hand the exact command to the PO and run its preparation steps yourself/u);
});

check("AC-262: an Author Repair denial names who acts next next to the unchanged route", () => {
  const root = readyLifecycleFixture("chat");
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
  const sourceRoot = join(root, "plugins", "pipeline-core");
  mkdirSync(join(sourceRoot, ".codex-plugin"), { recursive: true });
  mkdirSync(join(sourceRoot, "lib"), { recursive: true });
  writeFileSync(join(sourceRoot, ".codex-plugin", "plugin.json"), '{"name":"pipeline-core","version":"0.4.7"}\n');
  writeFileSync(join(sourceRoot, "lib", "repair.mjs"), "export const repaired = false;\n");
  git("add", "plugins/pipeline-core");
  git("commit", "-q", "-m", "author repair fixture");
  try {
    const first = decision(run({
      tool_name: "apply_patch",
      tool_input: {
        command: "*** Begin Patch\n*** Update File: plugins/pipeline-core/lib/repair.mjs\n@@\n-export const repaired = false;\n+export const repaired = true;\n*** End Patch",
      },
    }, root));
    assert.equal(first.permissionDecision, "deny");
    assert.match(first.permissionDecisionReason, /Pipeline Author Repair is available/u);
    assert.match(first.permissionDecisionReason, /Who acts next: the agent has prepared this request and runs every preparation step itself; only the person's confirmation is theirs\./u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The planner-driven external-operator-required status cannot be produced by a real hook run in a
// fixture (the sensitive-input and plugin-cache cases are refused by the inner guard before the
// planner branch), so this pins the adapter source: the sentence is printed before the JSON route in
// every branch that prints status external-operator-required, never inside it.
check("AC-262: every external-operator-required route prints who acts next before the unchanged JSON", () => {
  const source = readFileSync(adapter, "utf8");
  assert.match(source, /import \{[^}]*WHO_ACTS_NEXT_EXTERNAL_OPERATOR[^}]*\} from "\.\.\/lib\/guard\/po-commands\.mjs"/u);
  const printed = source.match(/\.\.\.\((?:planned\.status === "external-operator-required"|hostBoundary) \? \[WHO_ACTS_NEXT_EXTERNAL_OPERATOR\] : \[\]\),\n\s*"Guard recovery route:",/gu) ?? [];
  assert.equal(printed.length, 2, "both external-operator-required branches must print the sentence immediately before the route");
});

// ADR-0059 Decision 6 makes GUARD-CROSS-REPO-MUTATION liftable through HGO. The exact local
// plugin-install shape is eligible as `global-plugin-install`, so this adapter must delegate
// to the shared consume/plan path instead of replacing the HGO ceremony with an external
// boundary. The offered route is still not agent-executable: it ends at an attended human
// authorization, while an audit-only retry would be a self-service loop.
check("local plugin-cache installation offers the human-gated HGO route without an audit retry loop", () => {
  const root = readyLifecycleFixture("chat");
  try {
    const output = decision(run({
      tool_name: "Bash",
      tool_input: { command: "codex plugin add pipeline-core@agent-pipeline-local" },
    }, root));
    assert.equal(output.permissionDecision, "deny");
    const reason = output.permissionDecisionReason;
    assert.match(reason, /GUARD-CROSS-REPO-MUTATION/u);
    assert.match(reason, /Human override available for this exact command/u);
    // K150: the denial now prints only `Step: plan` and defers the mode-specific continuation to the
    // plan JSON (guard-lifecycle-ready ceremony text, d1a015ff5). Keep the original strength: run the
    // printed plan command and require the same continuation steps in the plan it returns.
    assert.match(reason, /Step: plan/u);
    assert.match(reason, /The plan JSON gives the mode-specific nextAction/u);
    const printed = reason.replace(/'\nCMD=\$\{CMD\}'/gu, "").match(/plan --repo (\S+) --request-sha256 ([a-f0-9]{64})/u);
    assert.notEqual(printed, null, `no plan command in: ${reason}`);
    const planned = spawnSync(process.execPath, [humanOverrideScript, "plan", "--repo", printed[1], "--request-sha256", printed[2]], { cwd: root, encoding: "utf8", shell: false });
    assert.equal(planned.status, 0, planned.stderr);
    assert.match(planned.stdout, /prepare-authorization/u);
    const planSha = JSON.parse(planned.stdout).planSha256;
    const prepared = spawnSync(process.execPath, [humanOverrideScript, "prepare-authorization", "--repo", printed[1], "--request-sha256", printed[2], "--plan-sha256", planSha, "--reason", "K150 fixture"], { cwd: root, encoding: "utf8", shell: false });
    assert.equal(prepared.status, 0, prepared.stderr);
    planned.stdout += prepared.stdout; // the attended-authorization step follows from prepare-authorization's own nextAction
    assert.match(planned.stdout, /authorize/u);
    assert.doesNotMatch(reason, /HGO-EXTERNAL-PLUGIN-CACHE-BOUNDARY/u);
    assert.doesNotMatch(reason, /separate-session-rooted-at-plugin-cache/u);
    assert.doesNotMatch(reason, /verify-audit/u);
    assert.doesNotMatch(reason, /effect-reconciliation-required/u);
    // The offered route is human-gated, not an agent-only loop. The fixture commits chat mode
    // as part of real onboarding, so the configured continuation must retain its attended
    // authorization step rather than silently clearing the denial.
    assert.match(planned.stdout, /--activate/u);
    assert.equal((reason.match(/Human override available for this exact command/gu) ?? []).length, 1);
    assert.doesNotMatch(reason, /retry the exact original denial/u);
    assert.doesNotMatch(reason, /fresh emergency plan/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

check("a safe Bash local-plugin-install denial does not expose the original command outside HGO", () => {
  const root = readyLifecycleFixture("chat");
  const command = "codex plugin add pipeline-core@agent-pipeline-local";
  try {
    const output = decision(run({
      tool_name: "Bash",
      tool_input: { command },
    }, root));
    assert.equal(output.permissionDecision, "deny");
    assert.match(output.permissionDecisionReason, /Human override available for this exact command/u);
    assert.doesNotMatch(output.permissionDecisionReason, new RegExp(command, "u"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

check("a secret-bearing Bash cross-repository-boundary denial never carries the secret verbatim", () => {
  const root = readyLifecycleFixture("chat");
  const secret = "ghp_FAKEFAKEFAKEFAKE1234567890AB";
  const command = `codex plugin remove ${secret}`;
  const output = decision(run({
    tool_name: "Bash",
    tool_input: { command },
  }, root));
  assert.equal(output.permissionDecision, "deny");
  assert.doesNotMatch(output.permissionDecisionReason, /ghp_FAKEFAKEFAKEFAKE/u,
    "the secret-bearing Bash command leaked verbatim into the denial reason");
  assert.match(output.permissionDecisionReason, /HGO-EXTERNAL-SENSITIVE-INPUT/u);
  assert.match(output.permissionDecisionReason, /No human override route is offered/u);
});

check("override persistence failure remains a sanitized fail-closed denial", () => {
  const root = readyLifecycleFixture("chat");
  mkdirSync(join(root, ".git", "agent-pipeline"), { recursive: true, mode: 0o700 });
  writeFileSync(join(root, ".git", "agent-pipeline", "human-guard-overrides"), "not-a-directory\n", { mode: 0o600 });
  const denied = decision(run({
    tool_name: "Write",
    tool_input: { file_path: "notes.md", content: "still denied\n" },
  }, root));
  assert.equal(denied.permissionDecision, "deny");
  assert.match(denied.permissionDecisionReason, /HGO-ADAPTER-FAILURE/u);
  assert.doesNotMatch(denied.permissionDecisionReason, /EEXIST|stack|node:fs/u);
});

check("Codex routes a documented Git override prefix to the Push-Gate's actual command", () => {
  const root = readyLifecycleFixture("chat");
  const output = decision(run({
    tool_name: "Bash",
    tool_input: {
      command: 'PIPELINE_GUARD_OVERRIDE="GG-03|20260726-codex-adapter|PO-approved fixture" git push origin deadbeef:refs/heads/main',
    },
  }, root));
  assert.equal(output.permissionDecision, "deny");
  assert.match(output.permissionDecisionReason, /raw Bash\/Git cannot publish refs\/heads\/main/u);
  assert.match(output.permissionDecisionReason, /PUSH-PROOF-COMMIT-UNRESOLVED/u);
  assert.doesNotMatch(output.permissionDecisionReason, /push command prefix is ambiguous/u);
});

check("ordinary ungoverned shell commands do not start heavyweight guards", () => {
  const root = mkdtempSync(join(tmpdir(), "codex-pretool-plain-"));
  const result = run({ tool_name: "Bash", tool_input: { command: "pwd" } }, root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
});

check("runtime-only V3 targets activate lifecycle enforcement in the outer adapter", () => {
  for (const marker of [".codex/config.toml", ".codex/agents/critic.toml"]) {
    const root = fixture();
    mkdirSync(dirname(join(root, marker)), { recursive: true });
    writeFileSync(join(root, marker), "runtime-only\n");
    const output = decision(run({
      tool_name: "Bash",
      tool_input: { command: "touch bypassed" },
    }, root));
    assert.equal(output.permissionDecision, "deny", marker);
    assert.match(output.permissionDecisionReason, /guard-lifecycle-ready/u, marker);
  }
});

check("Codex outer adapter admits only the exact pre-ready V4 recovery diagnostics", () => {
  const root = fixture();
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  const onboarding = join(pluginRoot, "scripts", "project-onboarding-v3.mjs");
  const authority = join(pluginRoot, "scripts", "v3-bootstrap-authority.mjs");
  const digest = "d".repeat(64);
  for (const command of [
    `node '${onboarding}' plan-source-recovery --root '${root}'`,
    `node '${onboarding}' plan-manifest-repair --root '${root}'`,
    `node '${onboarding}' apply-manifest-repair --root '${root}' --plan-sha256 ${digest} --activate`,
    `node '${authority}' --root '${root}'`,
  ]) {
    const result = run({ tool_name: "Bash", tool_input: { command } }, root);
    assert.equal(result.status, 0, `${command}\n${result.stderr}`);
    assert.equal(result.stdout, "", command);
  }
  for (const command of [
    `node '${onboarding}' apply-manifest-repair --root '${root}' --activate`,
    `node '${onboarding}' apply-manifest-repair --root '${root}' --plan-sha256 ${digest} --activate $(touch bypassed)`,
    `node '${authority}' --root '${root}' --extra`,
    `node '${authority}' --root '${root}'; touch bypassed`,
  ]) {
    const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
    assert.equal(output.permissionDecision, "deny", command);
    assert.match(output.permissionDecisionReason, /guard-lifecycle-ready/u, command);
  }
});

check("C73 S7b: the outer Codex adapter admits the transcript audit verb and land-wave --dispatch as their exact shapes and refuses each neighbour", () => {
  const root = fixture();
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  const recovery = join(pluginRoot, "scripts", "runner-transcript-recovery.mjs");
  const landWave = join(pluginRoot, "scripts", "land-wave.mjs");
  const digest = "a".repeat(64);
  const manyIds = (count) => Array.from({ length: count }, (_, index) => `--dispatch C73-S${index}`).join(" ");
  for (const command of [
    `node '${recovery}' audit --root '${root}'`,
    `node '${recovery}' audit --root '${root}' --runner codex --session s-1 --from-line 5 --max-lines 100`,
    `node '${landWave}' plan --root '${root}' --dispatch C73-S7B`,
    `node '${landWave}' plan --root '${root}' ${manyIds(50)}`,
    `node '${landWave}' apply --root '${root}' --dispatch C73-S7 --dispatch C73-R1 --expect-sha256 ${digest}`,
  ]) {
    const result = run({ tool_name: "Bash", tool_input: { command } }, root);
    assert.equal(result.status, 0, `${command.slice(0, 160)}\n${result.stderr}`);
    assert.equal(result.stdout, "", command.slice(0, 160));
  }
  for (const command of [
    `node '${recovery}' audit --root '${root}' --exclude-session x`,
    `node '${recovery}' audit --root '${root}' --runner gemini`,
    `node '${recovery}' audit --root '${root}' --session s-1 --session s-2`,
    `node '${recovery}' audit --root '${root}' --from-line 5`,
    `node '${recovery}' audit --root '${root}' --session s-1 --max-lines 501`,
    `node '${recovery}' audit --root '${root}' --page-size 5`,
    `node '${landWave}' plan --root '${root}' ${manyIds(51)}`,
    `node '${landWave}' plan --root '${root}' --dispatch C73-S7 --dispatch C73-S7`,
    `node '${landWave}' plan --root '${root}' --dispatch 'a b'`,
    `node '${landWave}' plan --root '${root}' --dispatch C73-S7 --wave scratch/w.json`,
    `node '${landWave}' plan --root '${root}' --dispatch C73-S7 --expect-sha256 ${digest}`,
    `node '${landWave}' apply --root '${root}' --dispatch C73-S7`,
    `node '${landWave}' plan --root '${root}' --dispatch C73-S7 --allowed-path scratch/x`,
    `node '${landWave}' plan --root '${root}' --dispatch C73-S7; touch bypassed`,
  ]) {
    const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
    assert.equal(output.permissionDecision, "deny", command.slice(0, 160));
    assert.match(output.permissionDecisionReason, /guard-lifecycle-ready/u, command.slice(0, 160));
  }
});

check("Codex native cwd wins over a stale inherited CLAUDE_PROJECT_DIR", () => {
  const current = mkdtempSync(join(tmpdir(), "codex-pretool-current-"));
  const stale = fixture();
  writeFileSync(join(stale, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");

  const currentResult = run({
    tool_name: "Bash",
    tool_input: { command: "touch bypassed" },
  }, current, { claudeProjectDir: stale });
  assert.equal(currentResult.status, 0, currentResult.stderr);
  assert.equal(currentResult.stdout, "");

  // K150: the stale root above is enrolled (fixture()), so honouring it would deny; the current root is
  // only governed once it is enrolled too, so enroll it before the second half.
  enrollFixtureRoot(current);
  writeFileSync(join(current, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  const staleResult = decision(run({
    tool_name: "Bash",
    tool_input: { command: "touch bypassed" },
  }, current, { claudeProjectDir: mkdtempSync(join(tmpdir(), "codex-pretool-stale-plain-")) }));
  assert.equal(staleResult.permissionDecision, "deny");
  assert.match(staleResult.permissionDecisionReason, /guard-lifecycle-ready/);
});

check("governed bootstrap can read only its loaded pipeline-start skill and current directory", () => {
  const root = fixture();
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  const skill = join(pluginRoot, "skills", "pipeline-start", "SKILL.md");
  for (const command of [
    `sed -n '1,260p' '${skill}'`,
    `cat -- "${skill}"`,
    `Get-Content -LiteralPath "${skill}"`,
    `Get-Content -LiteralPath "${skill}" -Raw`,
    "pwd",
    "pwd -P",
  ]) {
    const result = run({ tool_name: "Bash", tool_input: { command } }, root);
    assert.equal(result.status, 0, `${command}\n${result.stderr}`);
    assert.equal(result.stdout, "", command);
  }
  const chained = decision(run({
    tool_name: "Bash",
    tool_input: { command: `sed -n '1,260p' '${skill}'; touch bypassed` },
  }, root));
  assert.equal(chained.permissionDecision, "deny");
  assert.match(chained.permissionDecisionReason, /guard-lifecycle-ready/);
  assert.doesNotMatch(chained.permissionDecisionReason, /effect-reconciliation-required/);
  for (const command of [
    `gc -LiteralPath "${skill}" -Raw`,
    `Get-Content -Path "${skill}" -Raw`,
    `Get-Content -LiteralPath "${skill}" -Encoding utf8`,
    `Get-Content -LiteralPath "${skill}" -Raw | Select-Object -First 1`,
  ]) {
    const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
    assert.equal(output.permissionDecision, "deny", command);
  }
});

check("Codex adapter records a dispatched agent's receipt from the prescribed bootstrap before its first absolute-path Write", () => {
  const root = readyLifecycleFixture("chat");
  const preflight = join(pluginRoot, "scripts", "pipeline-start-preflight.mjs");
  const agentId = "codex-bootstrap-receipt-fixture";
  const identity = { agent_id: agentId, agent_type: "goldfish-implementor" };
  const bootstrap = run({
    ...identity,
    tool_name: "Bash",
    tool_input: { command: `node "${preflight}"` },
  }, root);
  assert.equal(bootstrap.status, 0, bootstrap.stderr);
  assert.equal(bootstrap.stdout, "");

  const write = run({
    ...identity,
    tool_name: "Write",
    tool_input: { file_path: join(root, "scratch", "bootstrap-receipt-write.txt") },
  }, root);
  assert.equal(write.status, 0, write.stderr);
  assert.equal(write.stdout, "");
});

check("outer Codex routing admits the exact bounded diagnostic pipeline while non-ready", () => {
  const root = fixture();
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  const allowed = run({
    tool_name: "Bash",
    tool_input: { command: "rg -n lifecycle . 2>/dev/null | head -n 40" },
  }, root);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(allowed.stdout, "");
  for (const command of [
    "rg -n lifecycle . 2>diagnostic.log | head -n 40",
    "rg -n lifecycle . | head -n 0",
    "rg -n lifecycle . | tee diagnostic.log",
  ]) {
    const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
    assert.equal(output.permissionDecision, "deny", command);
    assert.match(output.permissionDecisionReason, /GUARD-(?:REDIRECT|OPERATOR|LIFECYCLE|READ-COMMAND)/u, command);
  }
});

check("lifecycle readiness is additive and aggregates with existing write guards", () => {
  const root = guidanceFixture();
  writeFileSync(join(root, ".claude", "guard-config.json"), JSON.stringify({
    protectedTestPaths: [{ id: "HGO-LIFECYCLE-AGGREGATE", pattern: "locked\\.test\\.mjs$", reason: "locked fixture" }],
  }));
  const output = decision(run({ tool_name: "Edit", tool_input: { file_path: "locked.test.mjs" } }, root));
  assert.equal(output.permissionDecision, "deny");
  assert.match(output.permissionDecisionReason, /HGO-LIFECYCLE-AGGREGATE/);
  assert.match(output.permissionDecisionReason, /guard-lifecycle-ready/);
  assert.doesNotMatch(output.permissionDecisionReason, /Human override available|authorize-by-signature|verify-audit/u);
});

check("Codex adapter blocks consumer-to-source drift for Edit, apply_patch and plugin mutation", () => {
  const root = fixture();
  const outside = mkdtempSync(join(tmpdir(), "codex-pretool-pipeline-source-"));
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  const outsideFile = join(outside, "plugins", "pipeline-core", "SKILL.md");

  const edited = decision(run({
    tool_name: "Edit",
    tool_input: { file_path: outsideFile },
  }, root));
  assert.equal(edited.permissionDecision, "deny");
  assert.match(edited.permissionDecisionReason, /only inside its own physical project root/u);

  const patched = decision(run({
    tool_name: "apply_patch",
    tool_input: {
      command: `*** Begin Patch\n*** Add File: ${outsideFile}\n+drift\n*** End Patch`,
    },
  }, root));
  assert.equal(patched.permissionDecision, "deny");
  assert.match(patched.permissionDecisionReason, /separate session rooted at the exact target/u);

  const installed = decision(run({
    tool_name: "Bash",
    tool_input: { command: "codex plugin add pipeline-core@agent-pipeline-local" },
  }, root));
  assert.equal(installed.permissionDecision, "deny");
  assert.match(installed.permissionDecisionReason, /plugin installation/u);
});

// C73 R1 (Codex worker 5310 154): `apply_patch` on `/home/<user>/src/shell/index.js` for the in-root `src/shell/index.js` was refused as a cross-repository mutation with no word about the in-root
// file the agent meant. When the path outside the root ends in the same tail as an existing regular file inside the root, the refusal names that root-relative path. The outside path is never
// admitted and never printed; a tail with no in-root twin gets no hint.
check("a write outside the project root that has a same-tail twin inside it is refused and the refusal names the root-relative twin", () => {
  const root = fixture();
  const outside = mkdtempSync(join(tmpdir(), "codex-pretool-twin-"));
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  mkdirSync(join(root, "src", "shell"), { recursive: true });
  writeFileSync(join(root, "src", "shell", "index.js"), "export {};\n");
  const outsideTwin = join(outside, "src", "shell", "index.js");
  const outsideOther = join(outside, "src", "shell", "other.js");
  const reasonOf = (input) => {
    const out = decision(run(input, root));
    assert.equal(out.permissionDecision, "deny", JSON.stringify(input));
    assert.match(out.permissionDecisionReason, /only inside its own physical project root/u);
    assert.doesNotMatch(out.permissionDecisionReason, new RegExp(outside.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u"), "the outside path is never printed");
    return out.permissionDecisionReason;
  };
  const twinHint = /did you mean src\/shell\/index\.js\?/u;
  assert.match(reasonOf({ tool_name: "Edit", tool_input: { file_path: outsideTwin } }), twinHint);
  assert.match(reasonOf({ tool_name: "Write", tool_input: { file_path: outsideTwin, content: "x\n" } }), twinHint);
  assert.match(reasonOf({ tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n*** Update File: ${outsideTwin}\n@@\n-export {};\n+export {};\n*** End Patch` } }), twinHint);
  // No in-root twin (the file does not exist there), a directory, and a one-segment tail: no hint, the refusal itself is unchanged.
  for (const target of [outsideOther, join(outside, "src", "shell"), join(outside, "pipeline.user.yaml")]) {
    assert.doesNotMatch(reasonOf({ tool_name: "Write", tool_input: { file_path: target, content: "x\n" } }), /did you mean/u, target);
  }
  // A path that climbs out is not a twin candidate, and the in-root twin of a traversal spelling is not suggested.
  assert.doesNotMatch(reasonOf({ tool_name: "Write", tool_input: { file_path: `${outside}/../src/shell/index.js`, content: "x\n" } }), /did you mean/u);
});

// C73 R1 (Codex Critic fa31 87): `python -c '...git cat-file blob...'` was parsed as a push and answered with the push-destination recovery (HGO-NARROWER-PUSH-DESTINATION-REQUIRED). Whichever lane
// refuses the inline program, the refusal is no push refusal and carries no push route; a real push inside an inline program or a wrapper shell is still a push refusal.
check("C73 R1: a read of a git object inside an inline program gets no push classification and no push recovery; a push word keeps both", () => {
  const root = readyLifecycleFixture("chat");
  try {
    const noPushRoute = /HGO-NARROWER-PUSH|push target is not unambiguous|git \[-C <path>\] push|GUARD-PUSH|publication-executor/u;
    for (const command of [
      `python -c 'import subprocess; print(subprocess.check_output(["git","cat-file","blob","HEAD:README.md"]))'`,
      `node -e 'require("child_process").execSync("git cat-file blob HEAD:README.md")'`,
    ]) {
      const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
      assert.equal(output.permissionDecision, "deny", `${command}: the inline program itself is still refused (by its own lane, not as a push)`);
      assert.doesNotMatch(output.permissionDecisionReason, noPushRoute, command);
    }
    // The blob-hash pipeline a reviewer needs (Codex Critic fa31 87-93) is no push candidate and is admitted by the shared read grammar.
    const hashed = run({ tool_name: "Bash", tool_input: { command: "git cat-file blob 0123456789abcdef0123456789abcdef01234567 | sha256sum" } }, root);
    assert.equal(hashed.status, 0, hashed.stderr);
    assert.equal(hashed.stdout.trim(), "", "admitted without a decision output");
    for (const command of [
      `python -c 'import subprocess; subprocess.run(["git","push","origin","HEAD:refs/heads/x"])'`,
      `bash -c 'git push origin HEAD:refs/heads/x'`,
    ]) {
      const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
      assert.equal(output.permissionDecision, "deny", command);
      assert.match(output.permissionDecisionReason, noPushRoute, command);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// K150: an un-enrolled root now exits at the adapter's scope-only admission (hook-governance-admission.mjs,
// b8d4b4019) before any write guard runs, so the former stderr warning from guard-testpath cannot occur
// there by design. The restated contract: a broken guard config never blocks an un-enrolled root.
check("existing write-guard warnings remain warnings in an ungoverned repository", () => {
  const root = unenrolledFixture();
  writeFileSync(join(root, ".claude", "guard-config.json"), "{broken");
  const result = run({ tool_name: "Edit", tool_input: { file_path: "src/warning.mjs" } }, root);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
});

check("malformed, unsupported and incomplete tool inputs fail closed", () => {
  for (const input of [
    "not-json",
    { tool_name: "Unknown", tool_input: {} },
    { tool_name: "Bash", tool_input: {} },
    { tool_name: "Edit", tool_input: {} },
  ]) {
    const output = decision(run(input));
    assert.equal(output.permissionDecision, "deny");
    assert.match(output.permissionDecisionReason, /fail closed|Unsupported or missing/);
  }
});

// GF-060/GF-064/GF-094 used this no-Git fixture as a proxy for HGO's host-boundary
// route. Lifecycle now correctly refuses it before HGO topology, so it proves the
// nonliftable native behavior instead. Shared command/copy disclosure is exercised by
// human-guard-override.test.mjs and the real cross-repository route above.
function nonReadyLifecycleFixture() {
  const root = fixture();
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  return root;
}

check("Codex adapter refuses recursive inventory of an external directory", () => {
  const root = nonReadyLifecycleFixture();
  const outside = mkdtempSync(join(tmpdir(), "codex-pretool-read-outside-"));
  try {
    writeFileSync(join(outside, "guard-marker.txt"), "fixture\n");
    const result = run({
      tool_name: "Bash",
      tool_input: { command: `rg --files -uu ${outside} | rg 'guard-marker'` },
    }, root);
    const output = decision(result);
    assert.equal(output.permissionDecision, "deny");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

// These two lifecycle/HGO controls require active enrollment, unlike the passive
// inventory control. Enroll the empty real temporary Git root before any scaffold.
function activeNonReadyLifecycleFixture() {
  const root = mkdtempSync(join(tmpdir(), "codex-active-nonready-"));
  const initialized = spawnSync("git", ["init", "--initial-branch=main"], { cwd: root, encoding: "utf8", shell: false, timeout: 5_000 });
  assert.equal(initialized.status, 0, initialized.stderr);
  const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "Fixture explicit enrollment" });
  const enrolled = applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 });
  assert.equal(enrolled.state, "active");
  const observed = observeGovernanceScope({ rootDir: root });
  assert.equal(observed.state, "active");
  assert.equal(observed.requiresEnforcement, true);
  mkdirSync(join(root, ".claude"));
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\n");
  return root;
}

check("GF-060/GF-064: an invalid lifecycle denial has no HGO route and never discloses a secret", () => {
  const root = activeNonReadyLifecycleFixture();
  const secret = "ghp_FAKEFAKEFAKEFAKE1234567890AB";
  const output = decision(run({
    tool_name: "Bash",
    tool_input: { command: `touch ${secret}` },
  }, root));
  assert.equal(output.permissionDecision, "deny");
  assert.match(output.permissionDecisionReason, /GUARD-LIFECYCLE-NOT-READY/u);
  assert.match(output.permissionDecisionReason, /Technical repair is required before retrying/u);
  assert.match(output.permissionDecisionReason, /Re-run the typed project-onboarding-v3 (?:session )?inspection(?: with intent session)? and use only its returned nextAction\./u);
  assert.doesNotMatch(output.permissionDecisionReason, /ghp_FAKEFAKEFAKEFAKE/u,
    "the secret-bearing content leaked verbatim into the denial reason");
  assert.doesNotMatch(output.permissionDecisionReason, /Guard recovery route:|Human override available|copyCommand|authorize-by-signature/u);
});

check("GF-060/GF-094: an invalid lifecycle denial suppresses raw command and copy guidance", () => {
  const root = activeNonReadyLifecycleFixture();
  const command = "node lib/project-onboarding-v3.mjs kickoff plan --root /some/project --goal HTML Minispiel gemäß Übergabe --language de";
  const output = decision(run({
    tool_name: "Bash",
    tool_input: { command },
  }, root));
  assert.equal(output.permissionDecision, "deny");
  assert.match(output.permissionDecisionReason, /GUARD-LIFECYCLE-NOT-READY/u);
  assert.doesNotMatch(output.permissionDecisionReason, new RegExp(command.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u"));
  assert.match(output.permissionDecisionReason, /Re-run the typed project-onboarding-v3 (?:session )?inspection(?: with intent session)? and use only its returned nextAction\./u);
  assert.doesNotMatch(output.permissionDecisionReason, /copyCommand|Guard recovery route:/u);
});

// NVA-CROSSREPOGUIDANCE-1 (backlog/items/2026-08-18-codex-pretool-guard-cross-repository-
// recovery-guidance-points-at-the-wrong-repo.md): NVA-CROSSREPOLEDGER-1 rebound a
// "cross-repository-target" denial's ledger to the TARGET repository, but this adapter
// kept printing `--repo <projectRoot>` -- the coordinator -- in every override-ceremony
// line. A human following the printed guidance literally would point
// guard-human-override.mjs at a repository where the request does not exist. The ordinary
// same-repo case cannot show this: there the two roots coincide and the bug is invisible,
// so the cross-repository case is the one pinned here, end to end, by RUNNING the exact
// command the adapter printed.
function guidanceFixture(mode = "chat") {
  const root = fixture();
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  writeFileSync(join(root, "README.md"), "fixture\n");
  writeFileSync(join(root, "pipeline.user.yaml"), `schema: "pipeline.user.v3"\ngates:\n  push_approval: "${mode}"\n`);
  git("add", "README.md", "pipeline.user.yaml");
  git("commit", "-q", "-m", "fixture");
  // git reports the real path; the printed guidance is built from the same resolution, so
  // the fixture compares against that rather than against the mkdtemp spelling.
  return git("rev-parse", "--path-format=absolute", "--show-toplevel").stdout.trim();
}

/**
 * Isolate THIS adapter's own override-ceremony block and read the `plan --repo <root>
 * --request-sha256 <sha>` pair out of it. A denial reason aggregates the inner denying
 * guard's text as well, and that guard prints its own separate ceremony block from its own
 * root variable -- a different code path, untouched here -- so the assertions below must
 * not accidentally read the inner guard's line instead of the adapter's.
 */
function adapterCeremony(reason) {
  const marker = "Human override available for this exact action (one use; audited; explicit confirmation required):";
  const index = reason.indexOf(marker);
  assert.notEqual(index, -1, `no adapter override-ceremony block in: ${reason}`);
  const block = reason.slice(index);
  const match = block.match(/plan --repo "([^"]+)" --request-sha256 ([a-f0-9]{64})/u);
  assert.notEqual(match, null, `no plan guidance line in the adapter block: ${block}`);
  return { block, repo: match[1], request: match[2] };
}

check("NVA-CROSSREPOGUIDANCE-1: a cross-repository denial prints the TARGET repo in every ceremony line, and the printed plan command actually resolves there", () => {
  const root = guidanceFixture(); // the coordinating session's own root
  const target = guidanceFixture(); // the guarded patch's actual, distinct physical target
  try {
    const denied = decision(run({
      tool_name: "apply_patch",
      tool_input: {
        command: `*** Begin Patch\n*** Update File: ${join(target, "README.md")}\n@@\n-fixture\n+patched\n*** End Patch`,
      },
    }, root));
    assert.equal(denied.permissionDecision, "deny");
    const ceremony = adapterCeremony(denied.permissionDecisionReason);

    // The defect, stated directly: this printed --repo used to be the coordinator.
    assert.equal(ceremony.repo, target,
      "the printed ceremony must name the target repository the ledger actually bound to");
    assert.notEqual(ceremony.repo, root,
      "naming the coordinator is exactly the defect under test");
    // Every continuation line, not just the first, has to agree -- they are one ceremony.
    for (const step of ["prepare-authorization", "authorize"]) {
      assert.match(ceremony.block, new RegExp(`${step} --repo ${JSON.stringify(target)} `, "u"),
        `the ${step} step must name the target repository too`);
    }
    assert.doesNotMatch(ceremony.block, new RegExp(`--repo ${JSON.stringify(root)}`, "u"),
      "no line of the adapter's ceremony may name the coordinator for a cross-repository denial");

    // Decisive: run the command the adapter printed, verbatim. It has to succeed against
    // the printed root and fail against the coordinator -- proving the guidance is
    // executable, not merely differently worded.
    const planned = spawnSync(process.execPath, [
      humanOverrideScript, "plan", "--repo", ceremony.repo, "--request-sha256", ceremony.request,
    ], { cwd: root, encoding: "utf8", shell: false });
    assert.equal(planned.status, 0, planned.stderr);
    const plan = JSON.parse(planned.stdout);
    assert.equal(plan.commandClass, "cross-repository-target");
    assert.equal(plan.root, target);

    const misdirected = spawnSync(process.execPath, [
      humanOverrideScript, "plan", "--repo", root, "--request-sha256", ceremony.request,
    ], { cwd: root, encoding: "utf8", shell: false });
    assert.notEqual(misdirected.status, 0,
      "the coordinator root must not resolve this request -- that is why printing it was a defect");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  }
});

check("NVA-CROSSREPOGUIDANCE-1: an ordinary in-root denial still prints the session's own root, unchanged", () => {
  const root = readyLifecycleFixture("chat");
  try {
    const denied = decision(run({
      tool_name: "Write",
      tool_input: { file_path: "notes.md", content: "ordinary\n" },
    }, root));
    assert.equal(denied.permissionDecision, "deny");
    const ceremony = adapterCeremony(denied.permissionDecisionReason);
    assert.equal(ceremony.repo, root,
      "the ordinary same-repo case must keep naming the session's own root");
    const planned = spawnSync(process.execPath, [
      humanOverrideScript, "plan", "--repo", ceremony.repo, "--request-sha256", ceremony.request,
    ], { cwd: root, encoding: "utf8", shell: false });
    assert.equal(planned.status, 0, planned.stderr);
    assert.equal(JSON.parse(planned.stdout).root, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

check("lifecycle-not-ready denial does not advertise a human override ceremony", () => {
  const root = fixture();
  try {
    writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({ project: "test", verify: "node verify.mjs" }));
    for (const filePath of ["notes.md", join(root, "absolute-notes.md")]) {
      const denied = decision(run({ tool_name: "Edit", tool_input: { file_path: filePath, old_string: "", new_string: "x" } }, root));
      assert.equal(denied.permissionDecision, "deny");
      assert.match(denied.permissionDecisionReason, /GUARD-LIFECYCLE-NOT-READY/u);
      assert.match(denied.permissionDecisionReason, /Technical repair is required before retrying/u);
      // K150: every controlling lifecycle status now names its typed recovery command (8c9146d3d); the
      // denial must still offer no override ceremony (asserted below), only that typed recovery.
      assert.match(denied.permissionDecisionReason, /Re-run the typed project-onboarding-v3 inspection with intent session and use only its returned nextAction/u);
      assert.doesNotMatch(
        denied.permissionDecisionReason,
        /Human override available|sign-intent|human-held Ed25519 key|authorize-by-signature|verify-audit/u,
      );
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C34-EL01: Codex apply_patch and Write enforce EL-01 Stage-0 bounds (>3 non-exempt files refused)", () => {
  const root = readyLifecycleFixture("chat");
  try {
    const patch = [
      "*** Begin Patch",
      "*** Add File: src/s1.mjs", "+export const s1 = 1;",
      "*** Add File: src/s2.mjs", "+export const s2 = 2;",
      "*** Add File: src/s3.mjs", "+export const s3 = 3;",
      "*** Add File: src/s4.mjs", "+export const s4 = 4;",
      "*** End Patch",
    ].join("\n");
    const denied = decision(run({ tool_name: "apply_patch", tool_input: { command: patch } }, root));
    assert.equal(denied.permissionDecision, "deny");
    assert.match(denied.permissionDecisionReason, /GUARD-EL01-STAGE0-EXCEEDED/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C38-EL01-CODEX-NATIVE-WORKER: bound Codex Native Host-Commit worker admits >Stage-0 apply_patch and Write while orchestrator and unbound/stopped subagents stay refused", () => {
  const root = readyLifecycleFixture("chat");
  try {
    const manifestPath = join(root, "project", "pipeline.yaml");
    writeFileSync(
      manifestPath,
      readFileSync(manifestPath, "utf8").replace(/(dev-plan:[\s\S]*?mode:\s*)blocking/u, "$1off"),
    );
    const parentSessionId = "01990000-0000-7000-8000-000000000001";
    const boundAgentId = "01990000-0000-7000-8000-000000000002";
    const unboundAgentId = "01990000-0000-7000-8000-000000000003";
    const nativeDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(nativeDir, { recursive: true, mode: 0o700 });
    for (const dir of [join(root, ".git", "agent-pipeline"), join(root, ".git", "agent-pipeline", "run"), nativeDir]) {
      try { chmodSync(dir, 0o700); } catch { /* ignore on platforms without POSIX modes */ }
    }
    const pendingObj = {
      schema: "pipeline.native-goldfish-host-state.v3",
      runner: "codex",
      sessionId: parentSessionId,
      agentId: null,
      toolUseId: `prepared-codex-${"1".repeat(64)}`,
      binding: { dispatchId: "slice-domain", candidateCommit: "a".repeat(40), allowedPaths: ["src/domain/index.js", "tests/domain/shopping.test.mjs"] },
      createdAtMs: Date.now(),
    };
    const pendingBytes = `${JSON.stringify(pendingObj, null, 2)}\n`;
    const pendingSha256 = sha256(pendingBytes);
    const pendingFile = `pending-codex-${sha256(`${parentSessionId}\0${pendingObj.toolUseId}`)}.json`;
    writeFileSync(join(nativeDir, pendingFile), pendingBytes, { mode: 0o600 });
    const assocName = `agent-codex-${sha256(`${parentSessionId}\0${boundAgentId}`)}.json`;
    writeFileSync(join(nativeDir, assocName), `${JSON.stringify({
      schema: "pipeline.native-goldfish-host-agent-binding.v1",
      runner: "codex",
      sessionId: parentSessionId,
      agentId: boundAgentId,
      pendingFile,
      pendingSha256,
      agentType: "worker",
      createdAtMs: Date.now(),
    }, null, 2)}\n`, { mode: 0o600 });

    const bigPatch = [
      "*** Begin Patch",
      `*** Add File: ${join(root, "tests/domain/shopping.test.mjs")}`,
      ...Array.from({ length: 70 }, (_, idx) => `+export const line_${idx} = ${idx};`),
      "*** End Patch",
    ].join("\n");

    // 1. Bound Codex worker apply_patch exceeding 60-line Stage-0 bound -> ALLOWED
    const workerPatchRes = run({
      session_id: parentSessionId,
      agent_id: boundAgentId,
      agent_type: "worker",
      tool_name: "apply_patch",
      tool_input: { command: bigPatch },
    }, root);
    assert.equal(workerPatchRes.status, 0, workerPatchRes.stderr);
    assert.equal(workerPatchRes.stdout.trim(), "", "bound Codex worker apply_patch must be admitted");

    // 2. Bound Codex worker direct Write exceeding 60-line Stage-0 bound (without bootstrap-receipt) -> ALLOWED
    const workerWriteRes = run({
      session_id: parentSessionId,
      agent_id: boundAgentId,
      agent_type: "worker",
      tool_name: "Write",
      tool_input: {
        file_path: "src/domain/index.js",
        content: Array.from({ length: 70 }, (_, idx) => `export const fn_${idx} = () => ${idx};`).join("\n"),
      },
    }, root);
    assert.equal(workerWriteRes.status, 0, workerWriteRes.stderr);
    assert.equal(workerWriteRes.stdout.trim(), "", "bound Codex worker direct Write must be admitted without bootstrap-receipt");

    // 3. Orchestrator session (same session_id, NO agent_id) attempting the exact same patch WHILE worker is active -> DENIED!
    const orchestratorDenied = decision(run({
      session_id: parentSessionId,
      tool_name: "apply_patch",
      tool_input: { command: bigPatch },
    }, root));
    assert.equal(orchestratorDenied.permissionDecision, "deny");
    assert.match(orchestratorDenied.permissionDecisionReason, /GUARD-EL01-STAGE0-EXCEEDED/u);

    // 4. Unbound subagent (agent_id not bound by SubagentStart) -> DENIED!
    const unboundDenied = decision(run({
      session_id: parentSessionId,
      agent_id: unboundAgentId,
      agent_type: "worker",
      tool_name: "apply_patch",
      tool_input: { command: bigPatch },
    }, root));
    assert.equal(unboundDenied.permissionDecision, "deny");
    assert.match(unboundDenied.permissionDecisionReason, /GUARD-EL01-STAGE0-EXCEEDED/u);

    // 5. Once SubagentStop marks the pending state terminal, the stopped worker is DENIED!
    writeFileSync(join(nativeDir, `authority-terminal-${pendingSha256}.json`), '{"terminal":true}\n', { mode: 0o600 });
    const stoppedDenied = decision(run({
      session_id: parentSessionId,
      agent_id: boundAgentId,
      agent_type: "worker",
      tool_name: "apply_patch",
      tool_input: { command: bigPatch },
    }, root));
    assert.equal(stoppedDenied.permissionDecision, "deny");
    assert.match(stoppedDenied.permissionDecisionReason, /GUARD-EL01-STAGE0-EXCEEDED/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C68 D5 (X9): the busy test reads the child's own terminal state. A finished child (stop outcome recorded, a budget checkpoint included, or a stop-failure record) keeps
// no block on the Orchestrator's reads, although neither the terminal marker nor the dispatch record exists yet.
check("C68-D5-X9: a child whose stop already ended (stop outcome, checkpoint or stop failure) no longer blocks the Orchestrator's passive reads", () => {
  const parent = "01990000-0000-7000-8000-000000000021", child = "01990000-0000-7000-8000-000000000022";
  const live = (root, dispatchId) => {
    const nativeDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(nativeDir, { recursive: true, mode: 0o700 });
    const headCommit = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", shell: false }).stdout.trim();
    const pendingObj = { schema: "pipeline.native-goldfish-host-state.v3", runner: "codex", sessionId: parent, agentId: null, toolUseId: `prepared-codex-${dispatchId.length}${"3".repeat(63)}`,
      binding: { dispatchId, candidateCommit: headCommit, allowedPaths: ["tools/build.mjs"] }, createdAtMs: Date.now() - 60_000 };
    const pendingBytes = `${JSON.stringify(pendingObj, null, 2)}\n`;
    const pendingFile = `pending-codex-${sha256(`${parent}\0${pendingObj.toolUseId}`)}.json`;
    writeFileSync(join(nativeDir, pendingFile), pendingBytes, { mode: 0o600 });
    writeFileSync(join(nativeDir, `agent-codex-${sha256(`${parent}\0${child}-${dispatchId}`)}.json`), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-agent-binding.v1", runner: "codex", sessionId: parent,
      agentId: `${child}-${dispatchId}`, pendingFile, pendingSha256: sha256(pendingBytes), agentType: "worker", createdAtMs: Date.now() }, null, 2)}\n`, { mode: 0o600 });
  };
  const probe = (root) => { const result = run({ session_id: parent, tool_name: "Bash", tool_input: { command: "git status --short" } }, root); return result.status === 0 && result.stdout.trim() === "" ? {} : decision(result); };
  const commonDir = (root) => join(root, ".git");
  const cases = [
    ["none", () => {}, true],
    ["a recorded success stop outcome", (root, id) => writeNativeGoldfishStopOutcome({ commonDir: commonDir(root), dispatchId: id, result: { status: "authored-commit-recorded", code: "NGHF-OK", commit: null }, message: "" }), false],
    ["a budget checkpoint outcome", (root, id) => writeNativeGoldfishStopOutcome({ commonDir: commonDir(root), dispatchId: id, result: { status: "checkpoint-recorded", code: "NGHF-CHECKPOINT", commit: null }, message: "" }), false],
    ["a stop-failure record of the dispatch", (root, id) => {
      const directory = join(commonDir(root), "agent-pipeline", "run", "native-goldfish-host-diagnostics");
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(join(directory, "stop-failure-0123456789abcdef0123456789abcdef.json"), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-stop-failure.v1", dispatchId: id, status: "recovery-required", code: "NGHF-X", observedAt: new Date().toISOString() })}\n`);
    }, false],
    ["a stop-failure record of ANOTHER dispatch", (root) => {
      const directory = join(commonDir(root), "agent-pipeline", "run", "native-goldfish-host-diagnostics");
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(join(directory, "stop-failure-0123456789abcdef0123456789abcdef.json"), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-stop-failure.v1", dispatchId: "OTHER", status: "recovery-required", code: "NGHF-X", observedAt: new Date().toISOString() })}\n`);
    }, true],
  ];
  for (const [name, finish, stillBusy] of cases) {
    const root = fixture();
    try {
      live(root, "D5-X9");
      for (let i = 1; i <= 2; i += 1) assert.equal(probe(root).permissionDecision, undefined, `${name}: probe ${i} is admitted while the child runs`);
      finish(root, "D5-X9");
      const after = probe(root);
      if (stillBusy) {
        assert.equal(after.permissionDecision, "deny", name);
        assert.match(after.permissionDecisionReason, /GUARD-ORCHESTRATOR-BUSY-POLL/u, name);
      } else assert.equal(after.permissionDecision, undefined, `${name}: the finished child must not block the next read (${after.permissionDecisionReason ?? ""})`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

// C73 G2 (CX12, CX25; AC-264 is the closest existing accepted criterion, Spec unchanged). Measured in a Codex run: reads of the plugin's own skill references counted as working-tree probes while a worker ran, and the refusal text left the
// agent to guess what a wait_agent that returns at its 4-minute cap means. A product-file read is never exempt.
check("C73-G2-CX12: reads of the plugin's skills/templates/docs and the project's docs/templates are no working-tree probe; every product read, mixed operand, traversal, chain and git probe still is", () => {
  const parent = "01990000-0000-7000-8000-000000000031", child = "01990000-0000-7000-8000-000000000032", dispatchId = "G2-CX12";
  const pluginRoot = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/u, "");
  const root = fixture();
  try {
    const nativeDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(nativeDir, { recursive: true, mode: 0o700 });
    const headCommit = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", shell: false }).stdout.trim();
    const pendingObj = { schema: "pipeline.native-goldfish-host-state.v3", runner: "codex", sessionId: parent, agentId: null, toolUseId: `prepared-codex-${"4".repeat(64)}`,
      binding: { dispatchId, candidateCommit: headCommit, allowedPaths: ["tools/build.mjs", "docs/worker-owned.md"] }, createdAtMs: Date.now() - 60_000 };
    const pendingBytes = `${JSON.stringify(pendingObj, null, 2)}\n`;
    const pendingFile = `pending-codex-${sha256(`${parent}\0${pendingObj.toolUseId}`)}.json`;
    writeFileSync(join(nativeDir, pendingFile), pendingBytes, { mode: 0o600 });
    writeFileSync(join(nativeDir, `agent-codex-${sha256(`${parent}\0${child}`)}.json`), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-agent-binding.v1", runner: "codex", sessionId: parent,
      agentId: child, pendingFile, pendingSha256: sha256(pendingBytes), agentType: "worker", createdAtMs: Date.now() }, null, 2)}\n`, { mode: 0o600 });
    const probe = (command) => { const result = run({ session_id: parent, tool_name: "Bash", tool_input: { command } }, root); return result.status === 0 && result.stdout.trim() === "" ? {} : decision(result); };
    const busy = (command) => { const out = probe(command); return out.permissionDecision === "deny" && /GUARD-ORCHESTRATOR-BUSY-POLL/u.test(out.permissionDecisionReason ?? ""); };
    const reference = [
      `cat ${pluginRoot}/skills/pipeline-start/SKILL.md`,
      `sed -n 1,40p ${pluginRoot}/skills/pipeline-start/references/happy-path.md`,
      `rg -n coordinator ${pluginRoot}/skills/pipeline-start/references`,
      `head -20 ${pluginRoot}/templates/prompts/goldfish-task.md`,
      `cat ${root}/docs/state.md`,
      "rg -n needle docs/guide",
      "rg -n -C 2 needle docs/guide",
      "head -n 20 docs/state.md",
      "find docs/guide -name '*.md' -type f",
      `rg -n needle ${pluginRoot}/scripts`,
      `sed -n 1,20p ${pluginRoot}/lib/git-cmd.mjs`,
    ];
    for (const command of reference) assert.equal(busy(command), false, `a reference read is no probe and spends no budget: ${command}`);
    assert.equal(busy("git status --short"), false, "probe 1 of the budget");
    assert.equal(busy("cat tools/build.mjs"), false, "probe 2 of the budget (a product read)");
    assert.equal(busy("git diff --stat"), true, "probe 3 is over the budget");
    for (const command of reference) assert.equal(busy(command), false, `a reference read stays admitted once the budget is spent: ${command}`);
    const stillProbes = [
      "cat tools/build.mjs",
      `cat ${pluginRoot}/skills/pipeline-start/SKILL.md tools/build.mjs`,
      `cat ${pluginRoot}/skills/../hooks/codex-pretool-guard.mjs`,
      "cat docs/../tools/build.mjs",
      `cat ${pluginRoot}/skills/pipeline-start/SKILL.md && cat tools/build.mjs`,
      `cat ${pluginRoot}/skills/pipeline-start/SKILL.md; cat tools/build.mjs`,
      `cat ${pluginRoot}/skills/pipeline-start/SKILL.md | head -3`,
      "cat",
      "cat templates/base.html",
      "rg --regexp=needle tools/build.mjs docs/guide",
      "rg -eneedle tools/build.mjs docs/guide",
      `sed --expression=p tools/build.mjs ${root}/docs/a.md`,
      "sed -i s/a/b/ docs/guide/a.md",
      "find docs/guide -exec cat {} +",
      "cat docs/worker-owned.md",
      "rg -n needle docs",
      "git status --short",
      "ls tools",
    ];
    for (const command of stillProbes) assert.equal(busy(command), true, `still a working-tree probe over the budget: ${command}`);
    // The MEASURE of "a refusal attached to a successful prepare": a node dispatch command is never a passive probe, so the busy-poll guard cannot be what refused it.
    const prepare = probe(`node ${pluginRoot}/scripts/codex-native-dispatch-prepare.mjs --root ${root} --briefing scratch/none.md`);
    assert.doesNotMatch(prepare.permissionDecisionReason ?? "", /GUARD-ORCHESTRATOR-BUSY-POLL/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C73-G2-CX25: the busy-poll refusal says what a wait_agent that returns at its cap with the worker still running means, and keeps the 240000 floor the wave policy demands", () => {
  const parent = "01990000-0000-7000-8000-000000000041", child = "01990000-0000-7000-8000-000000000042";
  const root = fixture();
  try {
    const nativeDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(nativeDir, { recursive: true, mode: 0o700 });
    const headCommit = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", shell: false }).stdout.trim();
    const pendingObj = { schema: "pipeline.native-goldfish-host-state.v3", runner: "codex", sessionId: parent, agentId: null, toolUseId: `prepared-codex-${"5".repeat(64)}`,
      binding: { dispatchId: "G2-CX25", candidateCommit: headCommit, allowedPaths: ["tools/build.mjs"] }, createdAtMs: Date.now() - 60_000 };
    const pendingBytes = `${JSON.stringify(pendingObj, null, 2)}\n`;
    const pendingFile = `pending-codex-${sha256(`${parent}\0${pendingObj.toolUseId}`)}.json`;
    writeFileSync(join(nativeDir, pendingFile), pendingBytes, { mode: 0o600 });
    writeFileSync(join(nativeDir, `agent-codex-${sha256(`${parent}\0${child}`)}.json`), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-agent-binding.v1", runner: "codex", sessionId: parent,
      agentId: child, pendingFile, pendingSha256: sha256(pendingBytes), agentType: "worker", createdAtMs: Date.now() }, null, 2)}\n`, { mode: 0o600 });
    for (let i = 0; i < 2; i += 1) run({ session_id: parent, tool_name: "Bash", tool_input: { command: "git status --short" } }, root);
    const blocked = decision(run({ session_id: parent, tool_name: "Bash", tool_input: { command: "git status --short" } }, root));
    assert.equal(blocked.permissionDecision, "deny");
    assert.match(blocked.permissionDecisionReason, /timeout_ms >= 240000/u);
    assert.match(blocked.permissionDecisionReason, /returns at that cap with the worker still running is normal: call wait_agent again/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C41-ORCHESTRATOR-BUSY-POLL: limits Orchestrator passive working-tree polling while a bound Codex worker is live without blocking worker or post-stop reads", () => {
  const root = readyLifecycleFixture("chat");
  try {
    const parentSessionId = "01990000-0000-7000-8000-000000000011";
    const boundAgentId = "01990000-0000-7000-8000-000000000012";
    const nativeDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(nativeDir, { recursive: true, mode: 0o700 });
    for (const dir of [join(root, ".git", "agent-pipeline"), join(root, ".git", "agent-pipeline", "run"), nativeDir]) {
      try { chmodSync(dir, 0o700); } catch { /* ignore on platforms without POSIX modes */ }
    }
    const headCommit = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", shell: false }).stdout.trim();
    const pendingObj = {
      schema: "pipeline.native-goldfish-host-state.v3",
      runner: "codex",
      sessionId: parentSessionId,
      agentId: null,
      toolUseId: `prepared-codex-${"2".repeat(64)}`,
      binding: { dispatchId: "slice-delivery", candidateCommit: headCommit, allowedPaths: ["tools/build.mjs"] },
      createdAtMs: Date.now(),
    };
    const pendingBytes = `${JSON.stringify(pendingObj, null, 2)}\n`;
    const pendingSha256 = sha256(pendingBytes);
    const pendingFile = `pending-codex-${sha256(`${parentSessionId}\0${pendingObj.toolUseId}`)}.json`;
    writeFileSync(join(nativeDir, pendingFile), pendingBytes, { mode: 0o600 });
    writeFileSync(join(nativeDir, `agent-codex-${sha256(`${parentSessionId}\0${boundAgentId}`)}.json`), `${JSON.stringify({
      schema: "pipeline.native-goldfish-host-agent-binding.v1",
      runner: "codex",
      sessionId: parentSessionId,
      agentId: boundAgentId,
      pendingFile,
      pendingSha256,
      agentType: "worker",
      createdAtMs: Date.now(),
    }, null, 2)}\n`, { mode: 0o600 });

    // C42: plant a legacy orchestrator-poll-*.json in nativeDir and verify the hook self-heals it and never writes new poll files into the authority directory.
    writeFileSync(join(nativeDir, "orchestrator-poll-legacy.json"), '{"count":1}\n', { mode: 0o600 });

    // Probes 1 & 2 from Orchestrator -> ALLOWED
    for (let i = 1; i <= 2; i++) {
      const ok = run({ session_id: parentSessionId, tool_name: "Bash", tool_input: { command: "git status --short" } }, root);
      assert.equal(ok.status, 0, `probe ${i}: ${ok.stderr}`);
      assert.equal(ok.stdout.trim(), "", `probe ${i} should be admitted`);
    }
    assert.deepEqual(
      readdirSync(nativeDir).filter((name) => name.startsWith("orchestrator-poll-")),
      [],
      "native-goldfish-host-commit must never contain orchestrator-poll-*.json (prevents SDC-AUTHORITY-UNAVAILABLE)",
    );
    // C42: prove against the authority registry's own allowlist regex that every file in native-goldfish-host-commit remains valid (never triggers SDC-AUTHORITY-UNAVAILABLE).
    for (const entryName of readdirSync(nativeDir)) {
      assert.match(entryName, NATIVE_GOLDFISH_ALLOWED_ENTRY_RE, `unexpected authority entry ${entryName} would trigger SDC-AUTHORITY-UNAVAILABLE`);
    }
    // Probe 3 from Orchestrator while worker is still live -> DENIED with GUARD-ORCHESTRATOR-BUSY-POLL
    const blocked = decision(run({ session_id: parentSessionId, tool_name: "Bash", tool_input: { command: "git status --short" } }, root));
    assert.equal(blocked.permissionDecision, "deny");
    assert.match(blocked.permissionDecisionReason, /GUARD-ORCHESTRATOR-BUSY-POLL/u);
    assert.match(blocked.permissionDecisionReason, /slice-delivery/u);
    assert.match(blocked.permissionDecisionReason, /timeout_ms >= 240000/u);

    // Bound worker's own passive reads are NEVER blocked
    const workerOk = run({ session_id: parentSessionId, agent_id: boundAgentId, agent_type: "worker", tool_name: "Bash", tool_input: { command: "git status --short" } }, root);
    assert.equal(workerOk.status, 0, workerOk.stderr);
    assert.equal(workerOk.stdout.trim(), "");

    // Once evidence/dispatch-record-<dispatchId>.json exists (e.g. landed via host-commit-recover), Orchestrator reads are immediately allowed again
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence", "dispatch-record-slice-delivery.json"), '{"taskId":"slice-delivery"}\n');
    const afterRecord = run({ session_id: parentSessionId, tool_name: "Bash", tool_input: { command: "git status --short" } }, root);
    assert.equal(afterRecord.status, 0, afterRecord.stderr);
    assert.equal(afterRecord.stdout.trim(), "", "settled slice with dispatch record must not trigger GUARD-ORCHESTRATOR-BUSY-POLL");
    rmSync(join(root, "evidence", "dispatch-record-slice-delivery.json"));

    // Once worker finishes (terminal marker written), Orchestrator reads are immediately allowed again
    writeFileSync(join(nativeDir, `authority-terminal-${pendingSha256}.json`), '{"terminal":true}\n', { mode: 0o600 });
    const afterStop = run({ session_id: parentSessionId, tool_name: "Bash", tool_input: { command: "git status --short" } }, root);
    assert.equal(afterStop.status, 0, afterStop.stderr);
    assert.equal(afterStop.stdout.trim(), "");

    // C43-CODEX-GOLDFISH-WAVE-GATE: wait_agent denies with FANOUT-GOLDFISH-WAVE-INCOMPLETE while disjoint ready slices remain unlaunched (non-Windows)
    if (process.platform !== "win32") {
      mkdirSync(join(root, "specs", "feat-wave"), { recursive: true });
      const waveState = JSON.stringify({
        schema: "pipeline.state.v0",
        activeFeature: { id: "feat-wave", planPath: "specs/feat-wave/prd.md", phase: "implementation" },
      });
      mkdirSync(join(root, "project"), { recursive: true });
      writeFileSync(join(root, "project", "pipeline-state.json"), waveState);
      writeFileSync(join(root, ".claude", "pipeline-state.json"), waveState);
      writeFileSync(join(root, "specs", "feat-wave", "slice-queue.json"), JSON.stringify({
        schema: "pipeline.slice-queue.v1",
        feature: "feat-wave",
        slices: [
          { id: "slice-a", title: "Module A", state: "ready", tier: "implementor", loadClass: "light", commitMode: "host-commit", writeScope: ["src/a/"], dependsOn: [] },
          { id: "slice-b", title: "Module B", state: "ready", tier: "implementor", loadClass: "light", commitMode: "host-commit", writeScope: ["src/b/"], dependsOn: [] },
        ],
      }, null, 2));
      writeFileSync(join(nativeDir, `agent-codex-${"1".repeat(32)}.json`), JSON.stringify({
        schema: "pipeline.native-goldfish-codex-agent.v1",
        pendingSha256: "a".repeat(64),
        binding: { dispatchId: "slice-a", sliceId: "slice-a", itemId: "slice-a" },
        verification: { status: "running" },
      }), { mode: 0o600 });

      const waveDenied = decision(run({ tool_name: "wait_agent", tool_input: { timeout_ms: 240_000 } }, root));
      assert.equal(waveDenied.permissionDecision, "deny");
      assert.match(waveDenied.permissionDecisionReason, /FANOUT-GOLDFISH-WAVE-INCOMPLETE/u);
      assert.match(waveDenied.permissionDecisionReason, /slice-b/u);

      // Once slice-b is also live, wait_agent is admitted
      writeFileSync(join(nativeDir, `agent-codex-${"2".repeat(32)}.json`), JSON.stringify({
        schema: "pipeline.native-goldfish-codex-agent.v1",
        pendingSha256: "b".repeat(64),
        binding: { dispatchId: "slice-b", sliceId: "slice-b", itemId: "slice-b" },
        verification: { status: "running" },
      }), { mode: 0o600 });
      const waveAllowed = run({ tool_name: "wait_agent", tool_input: { timeout_ms: 240_000 } }, root);
      assert.equal(waveAllowed.status, 0, waveAllowed.stderr);
      assert.equal(waveAllowed.stdout.trim(), "");
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C75 Y (AC-264 is the closest existing accepted criterion; PO tile 2026-12-03): the busy-poll refusal stays a refusal and carries its one bounded wait as the typed retry action the other guards carry
// (`pipeline.guard-retry-actions.v1`): the prepared dispatch's wait-host-commit command when it is known for the one live worker, otherwise wait_agent with the 240000 floor for the live worker names.
const busyPollFixture = (workers, { declareDispatchId = true } = {}) => {
  const root = fixture(), parent = "01990000-0000-7000-8000-000000000051";
  const nativeDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
  mkdirSync(nativeDir, { recursive: true, mode: 0o700 });
  const headCommit = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", shell: false }).stdout.trim();
  const createdAtMs = Date.UTC(2026, 11, 3, 10, 0, 0);
  workers.forEach((dispatchId, index) => {
    const child = `01990000-0000-7000-8000-00000000006${index}`;
    const pendingObj = { schema: "pipeline.native-goldfish-host-state.v3", runner: "codex", sessionId: parent, agentId: null, toolUseId: `prepared-codex-${String(index + 1).repeat(64)}`,
      binding: { ...(declareDispatchId ? { dispatchId } : {}), candidateCommit: headCommit, allowedPaths: ["tools/build.mjs"] }, createdAtMs };
    const pendingBytes = `${JSON.stringify(pendingObj, null, 2)}\n`;
    const pendingFile = `pending-codex-${sha256(`${parent}\0${pendingObj.toolUseId}`)}.json`;
    writeFileSync(join(nativeDir, pendingFile), pendingBytes, { mode: 0o600 });
    writeFileSync(join(nativeDir, `agent-codex-${sha256(`${parent}\0${child}`)}.json`), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-agent-binding.v1", runner: "codex", sessionId: parent,
      agentId: child, pendingFile, pendingSha256: sha256(pendingBytes), agentType: "worker", createdAtMs }, null, 2)}\n`, { mode: 0o600 });
  });
  const probe = () => run({ session_id: parent, tool_name: "Bash", tool_input: { command: "git status --short" } }, root);
  return { root, createdAtMs, probe };
};
const retryEnvelopeOf = (reason) => {
  const rows = reason.split("\n").filter((line) => line.startsWith('{"schema":"pipeline.guard-retry-actions.v1"'));
  assert.equal(rows.length, 1, reason);
  return JSON.parse(rows[0]);
};
check("C75-Y: a busy-poll refusal for one live worker with a known wait command carries exactly one typed retry action, that wait command, and keeps its prose", () => {
  const f = busyPollFixture(["Y-BUSY-POLL"]);
  try {
    for (let i = 0; i < 2; i += 1) assert.equal(f.probe().stdout.trim(), "", `probe ${i + 1} is admitted`);
    const blocked = decision(f.probe());
    assert.equal(blocked.permissionDecision, "deny");
    assert.match(blocked.permissionDecisionReason, /GUARD-ORCHESTRATOR-BUSY-POLL/u);
    assert.match(blocked.permissionDecisionReason, /timeout_ms >= 240000/u, "the prose stays");
    const envelope = retryEnvelopeOf(blocked.permissionDecisionReason);
    assert.equal(envelope.retryActions.length, 1);
    const [action] = envelope.retryActions;
    assert.deepEqual({ executable: action.executable, mutation: action.mutation, requiresConfirmation: action.requiresConfirmation, executionBoundary: action.executionBoundary }, { executable: "node", mutation: false, requiresConfirmation: false, executionBoundary: "separate-tool-call" });
    assert.match(action.argv[0].replaceAll("\\", "/"), /\/scripts\/wait-host-commit\.mjs$/u);
    assert.deepEqual(action.argv.slice(1), ["--root", realpathSync(f.root), "--dispatch", "Y-BUSY-POLL", "--after", new Date(f.createdAtMs).toISOString()], "the same shape the prepare answer's hostCommitWaitAction carries");
    assert.match(blocked.permissionDecisionReason, /retry action[^\n]*wait-host-commit\.mjs/u, "the text names the wait the retry action carries");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
check("C75-Y: a busy-poll refusal whose wait command is not known, or for several live workers, carries exactly one wait_agent retry action with the 240000 floor and the live worker names beside the tool input, and a binding without a dispatch id never claims a wait command", () => {
  for (const workers of [["Y poll one"], ["Y-POLL-A", "Y-POLL-B"]]) {
    const f = busyPollFixture(workers);
    try {
      for (let i = 0; i < 2; i += 1) f.probe();
      const blocked = decision(f.probe());
      assert.match(blocked.permissionDecisionReason, /GUARD-ORCHESTRATOR-BUSY-POLL/u);
      const envelope = retryEnvelopeOf(blocked.permissionDecisionReason);
      assert.equal(envelope.retryActions.length, 1, JSON.stringify(workers));
      const [action] = envelope.retryActions;
      assert.deepEqual({ tool: action.tool, mutation: action.mutation, requiresConfirmation: action.requiresConfirmation, executionBoundary: action.executionBoundary, executable: action.executable }, { tool: "wait_agent", mutation: false, requiresConfirmation: false, executionBoundary: "separate-tool-call", executable: undefined });
      assert.equal(action.toolInput.timeout_ms, 240000, "the floor evaluateCodexWaitTimeout demands");
      assert.deepEqual(action.toolInput, { timeout_ms: 240000 }, "only the one field the repo's wait_agent calls and evaluateCodexWaitTimeout read");
      assert.deepEqual([...action.workers].sort(), [...workers].sort(), "the live worker names, beside the tool input");
      assert.match(blocked.permissionDecisionReason, /call wait_agent with timeout_ms >= 240000/u, "the text and the action name the same wait");
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
  // A pending state whose binding carries no dispatch id: the dispatch id falls back to the agent id, and no prepare answer printed a wait command for it, so the action is the wait_agent call.
  const f = busyPollFixture(["ignored"], { declareDispatchId: false });
  try {
    for (let i = 0; i < 2; i += 1) f.probe();
    const [action] = retryEnvelopeOf(decision(f.probe()).permissionDecisionReason).retryActions;
    assert.equal(action.tool, "wait_agent");
    assert.equal(action.executable, undefined);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
check("C75-Y: with no live worker a repeated passive probe stays admitted and prints no busy-poll refusal or retry action", () => {
  const f = busyPollFixture([]);
  try {
    for (let i = 0; i < 5; i += 1) { const result = f.probe(); assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout.trim(), "", `probe ${i + 1}`); }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C71 AA (ADR-0127 addendum item 1; AC-264 is the closest existing accepted criterion): the adapter reaches every guard through the shared
// helper, which runs an evaluator-exposing guard in this process (equality with the spawn route: lib/adapter-guard-evaluate.test.mjs) and
// spawns the rest through this file's own boundedSpawn. Both the per-guard loop and the lifecycle call pass the same budget and env as before.
check("C71-AA: the per-guard loop and the lifecycle call go through the shared in-process helper, with the spawn route as the fallback", () => {
  const source = readFileSync(adapter, "utf8");
  assert.match(source, /import \{ runAdapterGuard \} from "\.\.\/lib\/adapter-guard-evaluate\.mjs";/u);
  assert.match(source, /await runBoundedGuard\(guardName, \[\], \{/u);
  assert.match(source, /await runBoundedGuard\("guard-lifecycle-ready\.mjs", \["--runner", "codex"\], \{[\s\S]{0,300}?runner: "codex"/u);
  assert.match(source, /spawnGuard: \(\) => boundedSpawn\(process\.execPath, \[fileURLToPath\(new URL/u);
  assert.doesNotMatch(source, /boundedSpawn\(process\.execPath, \[guard\]|boundedSpawn\(process\.execPath, \[LIFECYCLE_GUARD/u, "no per-guard child is started directly any more");
});

// C72 W3-G2 (C6, AC-264 closest criterion): a refusal that can be lifted by no one on this transport, and a shell parse error whose own guard already carries its
// route, are not followed by a second, competing recovery route or by an override-rejection line.
check("C72-G2 C6: a Codex parse error and a read refusal print no adapter-level override route and no override-rejection text", () => {
  const root = readyLifecycleFixture("chat");
  try {
    for (const [command, code] of [
      ["rg -n lifecycle . ; rg -n lifecycle .", /GUARD-PARSE-UNSUPPORTED/u],
      ["rg -n lifecycle ../outside-the-project.txt", /GUARD-READ-SCOPE-OUTSIDE-ROOT/u],
    ]) {
      const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
      assert.equal(output.permissionDecision, "deny", command);
      assert.match(output.permissionDecisionReason, code, `${command}\n${output.permissionDecisionReason}`);
      // The adapter's own route footer ("Guard recovery route:" with a typed JSON) and its rejection lines. The refusal text of the guard itself, which carries its own
      // single route or "no route" line (pinned in guard-lifecycle-ready.test.mjs), is not this adapter's to remove.
      assert.doesNotMatch(output.permissionDecisionReason, /Guard recovery route|Human override rejected|override admission is not operation success/u, `${command}\n${output.permissionDecisionReason}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("GF17-4a: wait_agent omitting timeout_ms is refused with CODEX-WAIT-TIMEOUT-TOO-SHORT while bound Goldfish or Critic workers are live, and admitted when idle", () => {
  const root = readyLifecycleFixture("chat");
  try {
    const idleAllowed = run({ tool_name: "wait_agent", tool_input: {} }, root);
    assert.equal(idleAllowed.status, 0, idleAllowed.stderr);
    assert.equal(idleAllowed.stdout.trim(), "", "idle wait_agent without timeout_ms stays admitted");

    const nativeDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(nativeDir, { recursive: true, mode: 0o700 });
    const pendingSha = "e".repeat(64);
    writeFileSync(join(nativeDir, `agent-codex-${"9".repeat(32)}.json`), JSON.stringify({
      schema: "pipeline.native-goldfish-host-agent-binding.v1",
      pendingSha256: pendingSha,
      binding: { dispatchId: "gf17-4a-live" },
    }), { mode: 0o600 });

    const deniedGoldfish = decision(run({ tool_name: "wait_agent", tool_input: {} }, root));
    assert.equal(deniedGoldfish.permissionDecision, "deny");
    assert.match(deniedGoldfish.permissionDecisionReason, /CODEX-WAIT-TIMEOUT-TOO-SHORT/u);
    assert.match(deniedGoldfish.permissionDecisionReason, /240000/u);

    const explicitAllowed = run({ tool_name: "wait_agent", tool_input: { timeout_ms: 240_000 } }, root);
    assert.equal(explicitAllowed.status, 0, explicitAllowed.stderr);
    assert.equal(explicitAllowed.stdout.trim(), "");

    writeFileSync(join(nativeDir, `authority-terminal-${pendingSha}.json`), '{"terminal":true}\n', { mode: 0o600 });
    const packetDir = join(root, ".git", "agent-pipeline", "critic-packets", "f".repeat(32));
    mkdirSync(packetDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(packetDir, "session-admission.json"), JSON.stringify({ status: "admitted" }), { mode: 0o600 });
    const deniedCritic = decision(run({ tool_name: "wait_agent", tool_input: {} }, root));
    assert.equal(deniedCritic.permissionDecision, "deny");
    assert.match(deniedCritic.permissionDecisionReason, /CODEX-WAIT-TIMEOUT-TOO-SHORT/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C90-2a: prepareCodexNativeDispatch waits up to waitForClaimMs for a sibling claim and proceeds when claimed, or returns CODEX-PREPARE-UNCLAIMED-PENDING when unclaimed", () => {
  const root = realpathSync(readyLifecycleFixture("chat"));
  try {
    const parentSessionId = "01990000-0000-7000-8000-000000000081";
    const siblingAgentId = "01990000-0000-7000-8000-000000000082";
    const nativeDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(nativeDir, { recursive: true, mode: 0o700 });
    for (const dir of [join(root, ".git", "agent-pipeline"), join(root, ".git", "agent-pipeline", "run"), nativeDir]) {
      try { chmodSync(dir, 0o700); } catch { /* ignore on platforms without POSIX modes */ }
    }
    const siblingPending = {
      schema: "pipeline.native-goldfish-host-state.v3",
      runner: "codex",
      sessionId: parentSessionId,
      agentId: null,
      toolUseId: `prepared-codex-${"1".repeat(64)}`,
      binding: { dispatchId: "C90-2A-SIBLING", candidateCommit: "a".repeat(40), allowedPaths: ["src/sibling.mjs"] },
      createdAtMs: Date.now(),
    };
    const siblingBytes = `${JSON.stringify(siblingPending, null, 2)}\n`;
    const siblingPendingSha = sha256(siblingBytes);
    const siblingPendingFile = `pending-codex-${sha256(`${parentSessionId}\0${siblingPending.toolUseId}`)}.json`;
    writeFileSync(join(nativeDir, siblingPendingFile), siblingBytes, { mode: 0o600 });

    const nextBinding = {
      schema: "pipeline.native-goldfish-host-briefing.v2",
      dispatchId: "C90-2A-NEXT",
      candidateCommit: "a".repeat(40),
      candidateTree: "b".repeat(40),
      runner: "codex",
      role: "pipeline-core:goldfish-implementor",
      nativeAgentType: "worker",
      model: "gpt-6-luna",
      effort: "high",
      rulesetSha: "c".repeat(64),
      allowedPaths: ["src/c90-2a.mjs"],
      criticDecision: {
        schema: "pipeline.critic-required-decision.v1",
        trigger: {
          schema: "pipeline.critic-trigger-input.v1",
          rigorLevel: 1,
          riskClass: "medium",
          riskFlag: false,
          diff: { mechanical: false, architecture: true, guardrails: false, security: false },
        },
        appliedRow: "T1",
      },
    };
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "scratch", "c90-2a.md"), `<!-- pipeline-native-goldfish-host-commit:v2\n${JSON.stringify(nextBinding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\n`);

    const env = { ...process.env, CODEX_THREAD_ID: parentSessionId };
    const unclaimedSleeps = [];
    let spawnCount = 0;
    const stillUnclaimed = prepareCodexNativeDispatch({
      root,
      briefing: "scratch/c90-2a.md",
      env,
      waitForClaimMs: 500,
      pollIntervalMs: 50,
      sleepFn: (ms) => { unclaimedSleeps.push(ms); },
      spawn: () => { spawnCount += 1; return { status: 0, stdout: "", stderr: "" }; },
    });
    assert.equal(stillUnclaimed.status, "rejected", JSON.stringify(stillUnclaimed));
    assert.equal(stillUnclaimed.code, "CODEX-PREPARE-UNCLAIMED-PENDING", JSON.stringify(stillUnclaimed));
    assert.equal(unclaimedSleeps.length, 10, `expected 10 polls across 500ms/50ms, got ${unclaimedSleeps.length}`);
    assert.equal(spawnCount, 0, "spawn must not run while sibling remains unclaimed");

    const claimedSleeps = [];
    const prepared = prepareCodexNativeDispatch({
      root,
      briefing: "scratch/c90-2a.md",
      env,
      waitForClaimMs: 500,
      pollIntervalMs: 50,
      sleepFn: (ms) => {
        claimedSleeps.push(ms);
        if (claimedSleeps.length === 2) {
          writeFileSync(join(nativeDir, `agent-codex-${sha256(`${parentSessionId}\0${siblingAgentId}`)}.json`), `${JSON.stringify({
            schema: "pipeline.native-goldfish-host-agent-binding.v1",
            runner: "codex",
            sessionId: parentSessionId,
            agentId: siblingAgentId,
            pendingFile: siblingPendingFile,
            pendingSha256: siblingPendingSha,
            agentType: "worker",
            createdAtMs: Date.now(),
          }, null, 2)}\n`, { mode: 0o600 });
        }
      },
      spawn: (_exe, _args, opts) => {
        spawnCount += 1;
        const hookInput = JSON.parse(opts.input);
        const nextPending = {
          schema: "pipeline.native-goldfish-host-state.v3",
          runner: "codex",
          sessionId: parentSessionId,
          agentId: null,
          toolUseId: hookInput.tool_use_id,
          binding: nextBinding,
          createdAtMs: Date.now(),
        };
        const nextFile = `pending-codex-${sha256(`${parentSessionId}\0${hookInput.tool_use_id}`)}.json`;
        writeFileSync(join(nativeDir, nextFile), `${JSON.stringify(nextPending, null, 2)}\n`, { mode: 0o600 });
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    assert.equal(claimedSleeps.length, 2, `expected 2 sleeps before sibling claim, got ${claimedSleeps.length}`);
    assert.equal(spawnCount, 1);
    assert.equal(prepared.status, "prepared", JSON.stringify(prepared));
    assert.equal(prepared.dispatchId, "C90-2A-NEXT");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C90-2b: write-tool denials for an unbound Codex child (agent_id !== session_id) report CODEX-SUBAGENT-UNBOUND and codex-native-dispatch-prepare.mjs repair", () => {
  const root = readyLifecycleFixture("chat");
  try {
    const manifestPath = join(root, "project", "pipeline.yaml");
    writeFileSync(
      manifestPath,
      readFileSync(manifestPath, "utf8").replace(/(dev-plan:[\s\S]*?mode:\s*)blocking/u, "$1off"),
    );
    const parentSessionId = "01990000-0000-7000-8000-000000000091";
    const unboundAgentId = "01990000-0000-7000-8000-000000000092";
    const longContent = Array.from({ length: 70 }, (_, idx) => `export const line_${idx} = ${idx};`).join("\n");
    const bigPatch = [
      "*** Begin Patch",
      "*** Add File: src/c90-2b-patch.mjs",
      ...Array.from({ length: 70 }, (_, idx) => `+export const p_${idx} = ${idx};`),
      "*** End Patch",
    ].join("\n");

    for (const call of [
      { tool_name: "Write", tool_input: { file_path: "src/c90-2b-write.mjs", content: longContent } },
      { tool_name: "Edit", tool_input: { file_path: "src/c90-2b-edit.mjs", old_string: "x", new_string: longContent } },
      { tool_name: "apply_patch", tool_input: { command: bigPatch } },
    ]) {
      const denied = decision(run({
        session_id: parentSessionId,
        agent_id: unboundAgentId,
        agent_type: "worker",
        ...call,
      }, root));
      assert.equal(denied.permissionDecision, "deny", call.tool_name);
      assert.match(denied.permissionDecisionReason, /GUARD-EL01-STAGE0-EXCEEDED/u, call.tool_name);
      assert.match(denied.permissionDecisionReason, /CODEX-SUBAGENT-UNBOUND/u, call.tool_name);
      assert.match(denied.permissionDecisionReason, /codex-native-dispatch-prepare\.mjs/u, call.tool_name);
      assert.match(denied.permissionDecisionReason, /spawn_agent/u, call.tool_name);
    }

    const orchestratorDenied = decision(run({
      session_id: parentSessionId,
      agent_id: parentSessionId,
      tool_name: "Write",
      tool_input: { file_path: "src/c90-2b-orch.mjs", content: longContent },
    }, root));
    assert.equal(orchestratorDenied.permissionDecision, "deny");
    assert.match(orchestratorDenied.permissionDecisionReason, /GUARD-EL01-STAGE0-EXCEEDED/u);
    assert.doesNotMatch(orchestratorDenied.permissionDecisionReason, /CODEX-SUBAGENT-UNBOUND/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

if (Number.isInteger(shardIndex)) {
  process.stdout.write(`${JSON.stringify({ results: shardResults })}\n`);
  process.disconnect?.();
} else {
  if (process.exitCode) process.exit(process.exitCode);
  process.stdout.write(`1..${passed}\n`);
}
