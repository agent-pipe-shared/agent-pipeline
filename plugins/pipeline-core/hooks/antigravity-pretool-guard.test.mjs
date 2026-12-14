#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

import { inspectScratchShellScript, issueAntigravityCriticReturn, normalizeAntigravityToolInput } from "./antigravity-pretool-guard.mjs";
import { registerGenericCriticBatch } from "../lib/critic-generic-batch.mjs";
import { CRITIC_SOURCE_RETURN_FILE } from "../lib/critic-source-return.mjs";
import * as criticSourceReturn from "../lib/critic-source-return.mjs";
import { produceCriticDiagnostic } from "../lib/critic-diagnostic-producer.mjs";
import { admitSessionCriticReview } from "../scripts/session-critic-finalizer.mjs";
import { nativeHookGovernanceAdmission } from "./hook-governance-admission.mjs";
// AC-175C: reached through a namespace so only the handoff cases fail on code without the helpers.
import * as exportLib from "../lib/current-session-artifact-export.mjs";
import { prepareAntigravityNativeDispatch } from "../lib/antigravity-native-dispatch-coordinator.mjs";
import { evaluateNativeChildCall, nativeBrainWriteRefusal, nativeBrowserVerifierWriteRefusal, readNativeChildBriefing } from "../lib/agy-native-goldfish.mjs";
import { ROLE_DISPATCH_REQUEST_SCHEMA } from "../lib/role-dispatch-preflight.mjs";
import { consumeRuntimeReadback, issueLaunchTicket, readRestartBarrier, sha256 } from "../lib/codex-onboarding-runtime.mjs";
import { statePath as pipelineStatePath } from "../scripts/pipeline-state.mjs";
import { recordConsentGiven } from "../lib/onboarding-consent-marker.mjs";
import { nativeContractFixtureParent, prepareApprovedItemCourseFixture } from "../lib/test-item-approved-course-fixture.mjs";
import { runDispatchBriefing } from "../scripts/dispatch-briefing.mjs";

const hookDir = dirname(fileURLToPath(import.meta.url));
const pluginRoot = join(hookDir, "..");
const adapter = join(hookDir, "antigravity-pretool-guard.mjs");
const startHint = join(hookDir, "antigravity-start-hint.mjs");
const onboardingScript = join(pluginRoot, "scripts", "project-onboarding-v3.mjs");
let passed = 0;

function unregisteredFixture() {
  const root = mkdtempSync(join(tmpdir(), "agy-pretool-"));
  mkdirSync(join(root, ".claude"), { recursive: true });
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({
    project: "test", verify: "node verify.mjs",
  }));
  return root;
}

// The first-run hint must be tested in a non-Git path outside any ancestor
// checkout. On some hosts os.tmpdir() itself is beneath an unrelated .git
// control directory, which governance correctly classifies as unavailable
// rather than as an optional inactive folder.
function uninitializedTempRoot() {
  const candidates = [...new Set([
    tmpdir(),
    ...(process.platform === "win32" ? [] : ["/var/tmp", "/dev/shm"]),
  ])];
  for (const candidate of candidates) {
    try {
      const base = realpathSync(candidate);
      let containsGitAncestor = false;
      for (let ancestor = base; ; ancestor = dirname(ancestor)) {
        try {
          lstatSync(join(ancestor, ".git"));
          containsGitAncestor = true;
          break;
        } catch (error) {
          if (error.code !== "ENOENT") { containsGitAncestor = true; break; }
        }
        const parent = dirname(ancestor);
        if (parent === ancestor) break;
      }
      if (containsGitAncestor) continue;
      return mkdtempSync(join(base, "agy-start-hint-fresh-"));
    } catch {
      // Try the next host-provided temporary parent; never fall back to a
      // workspace whose scope cannot be observed as safely inactive.
    }
  }
  throw new Error("No writable temporary parent is free of ancestor Git control paths");
}

// Most guard cases must actually enroll their temporary project. A lone
// calibration JSON is not governance authority; the exact consent marker is
// the smallest recognized positive enrollment for these incomplete fixtures.
function fixture() {
  const root = unregisteredFixture();
  mkdirSync(join(root, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(root, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({
    schema: "pipeline.onboarding-consent-marker.v1",
    status: "consent-given-onboarding-incomplete",
    consentGivenAt: "2026-10-02T00:00:00.000Z",
  }));
  return root;
}

// The Cwd-selection cases need a workspace that is governed but has not
// completed onboarding. A legacy calibration file alone is not an enrollment
// authority, so use the canonical incomplete-consent marker for that state.
function unreadyGovernedFixture() {
  const root = unregisteredFixture();
  mkdirSync(join(root, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(root, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({
    schema: "pipeline.onboarding-consent-marker.v1",
    status: "consent-given-onboarding-incomplete",
    consentGivenAt: "2026-10-02T00:00:00.000Z",
  }));
  return root;
}

function nativeFixture() {
  const root = fixture();
  writeFileSync(join(root, "input.txt"), "input\n");
  for (const args of [
    ["init", "-q"],
    ["config", "user.name", "Fixture"],
    ["config", "user.email", "fixture@example.invalid"],
    ["add", ".claude/pipeline.json", ".agent-pipeline/onboarding-consent.json", "input.txt"],
    ["commit", "-q", "-m", "fixture"],
  ]) execFileSync("git", args, { cwd: root, encoding: "utf8" });
  return root;
}

function prepareNative(root, nativeSubagents) {
  for (const entry of nativeSubagents) {
    if (entry.Model !== undefined) continue;
    const type = String(entry.TypeName ?? "").replace(/^pipeline-core:/u, "");
    // G20-43 (PO 2026-11-07): the Critic inherits the session model and passes NO Model; the three Goldfish roles pass `flash`.
    if (["consult-advisor"].includes(type)) entry.Model = "pro";
    else if (["goldfish-deep", "goldfish-implementor", "goldfish-mechanic", "readiness-reviewer", "browser-verifier"].includes(type)) entry.Model = "flash";
  }
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: root, encoding: "utf8" }).trim();
  const digest = createHash("sha256").update("input\n").digest("hex");
  const packets = nativeSubagents.map((entry, index) => ({
    schema: ROLE_DISPATCH_REQUEST_SCHEMA,
    dispatchId: `agy-pretool-${index}`,
    transport: "antigravity",
    role: entry.TypeName,
    prompt: entry.Prompt,
    candidate: { commit, tree },
    requiredPaths: ["input.txt"],
    requiredPathSha256: { "input.txt": digest },
    resultDestination: { kind: "return" },
  }));
  const prepared = prepareAntigravityNativeDispatch({ root, packets, nativeSubagents });
  assert.equal(prepared.status, "prepared", JSON.stringify(prepared));
}

function lifecycleCommand(root, ...args) {
  const result = spawnSync(process.execPath, [onboardingScript, ...args], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
  return JSON.parse(result.stdout);
}

function followLifecycleAction(root, result, name) {
  assert.equal(result.nextAction?.argv?.[1], name, JSON.stringify(result));
  return lifecycleCommand(root, ...result.nextAction.argv.slice(1));
}

// A greenfield staging PRD must carry one complete pipeline-architecture-design
// block before the single PO acknowledgement is offered (the onboarding
// ARCHITECTURE-DESIGN-PACKAGE-REQUIRED stop, collectPrdAcknowledgementAction).
// This minimal closed package serves adapter routing only, not design semantics.
function agyArchitectureDesignBlock() {
  const module = { id: "application", responsibility: "Local application", nonResponsibilities: ["Network"],
    ownedPaths: ["src/**", "tests/**"], publicContracts: ["docs/contract.md"],
    allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/application.test.mjs"], adrReferences: [] };
  const design = { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["src/", "tests/", "docs/contract.md", "architecture/", "specs/"], rationale: "Explicit design scope" },
    modules: [module], implementationSurface: ["src/application.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "local", revision: 1,
      allowedBoundaryCrossings: [], antiFragmentationPolicy: { rejectTrivialFacades: true } } };
  return "\n```pipeline-architecture-design\n" + JSON.stringify(design) + "\n```\n";
}

// MP-29 / D84: the nested guard-dispatch refuses a Task-shaped dispatch that carries no tool-layer `model`
// (DISPATCH-MODEL-MISSING). The Antigravity adapter spreads the invoke_subagent `args` into the dispatch
// tool input, so a top-level `model` argument is the tool-layer model; "sonnet" is the configured
// duty.implement selector, as in the neighbouring guard-dispatch.test.mjs fixtures. The cases that
// assert a later or different verdict must not be cut short by the missing-model refusal.
const AGY_TOOL_LAYER_MODEL = "sonnet";

function readyLifecycleFixture(mode = "chat", initializeBeforeBinding = null) {
  const root = mkdtempSync(join(tmpdir(), "agy-ready-hgo-"));
  const home = join(root, "fixture-home");
  mkdirSync(home, { recursive: true });
  if (mode === "signature") {
    const keyDirectory = join(home, "po-key-directory");
    mkdirSync(keyDirectory, { recursive: true });
    mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
    const publicKeySha256 = createHash("sha256").update("agy-signature-fixture-key").digest("hex");
    writeFileSync(join(keyDirectory, "trust-policy.json"), JSON.stringify({
      keyReference: "agy-signature-fixture-key",
      publicKeySha256,
      humanName: "Antigravity Signature Fixture PO",
    }, null, 2) + "\n");
    writeFileSync(join(home, ".agent-pipeline", "machine.json"), JSON.stringify({
      schema: "pipeline.machine-plane.v1",
      poKeyDirectory: keyDirectory,
      pushApprovalDefault: "signature",
      routing: null,
      language: null,
      session: null,
      usage: null,
      updatedAt: new Date().toISOString(),
    }, null, 2) + "\n");
  }
  const env = { ...process.env, HOME: home, USERPROFILE: home, PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE: home };
  const invoke = (...args) => {
    const result = spawnSync(process.execPath, [onboardingScript, ...args], { cwd: root, env, encoding: "utf8", shell: false });
    assert.equal(result.status, 0, String(result.stderr) + "\n" + String(result.stdout));
    return JSON.parse(result.stdout);
  };
  const follow = (result, name) => {
    assert.equal(result.nextAction?.argv?.[1], name, JSON.stringify(result));
    return invoke(...result.nextAction.argv.slice(1));
  };
  follow(invoke("plan", "--root", root, "--runner", "antigravity"), "apply-portable-seed");
  // Build the shared lifecycle through its explicit chat-only fixture route.
  // Individual guard cases select the policy under test after this fixture is
  // ready, so this helper does not duplicate the detached-proof E2E ceremony.
  const initialized = spawnSync(process.execPath, [join(pluginRoot, "scripts", "onboarding-init.mjs"), "--root", root, "--runner", "antigravity", "--git-author-name", "Test Fixture", "--git-author-email", "fixture@example.invalid", "--human-approval", "chat", "--advisor-export-consent", "declined", "--language", "en"], { cwd: root, env, encoding: "utf8", shell: false });
  assert.equal(initialized.status, 0, `${initialized.stderr}\n${initialized.stdout}`);
  for (const args of [["config", "user.name", "Test Fixture"], ["config", "user.email", "fixture@example.invalid"], ["add", "pipeline.user.yaml"], ["commit", "-m", "test fixture policy", "-m", "AI-Assisted: true\nDispatch: stage-0 (elephant)"]]) {
    const git = spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
    assert.equal(git.status, 0, git.stderr);
  }
  const barrier = readRestartBarrier({ rootDir: root });
  if (barrier.status === "present") {
    const issued = issueLaunchTicket({ rootDir: root, barrierSha256: barrier.rawSha256 });
    consumeRuntimeReadback({ rootDir: root, ticketId: issued.ticketId, token: issued.token, receipt: { schema: "pipeline.codex-project-runtime-readback.v1", barrierSha256: barrier.rawSha256, repositoryFingerprint: barrier.barrier.repositoryFingerprint, sourceSha256: barrier.barrier.sourceSha256, runtimeTargetsSha256: barrier.barrier.runtimeTargetsSha256, readerGenerationSha256: sha256("test-agy-readback"), effectiveConfigSha256: sha256("test-agy-config"), validatedAgentsSha256: sha256("test-agy-agents"), ticketId: issued.ticketId, observedAtEpochMs: Date.now() } });
  }
  const collect = (result, values, material = null) => { assert.equal(result.nextAction?.kind, "collect-input", JSON.stringify(result)); assert.ok(result.nextAction.applyAction, JSON.stringify(result)); const argv = result.nextAction.applyAction.argv.map((value) => values[value] ?? value); const index = argv.indexOf("--text-file"); if (material !== null && index >= 0) { const path = join(root, argv[index + 1]); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, material); } return invoke(...argv.slice(1)); };
  // This shared fixture serves adapter routing, repository binding and HGO
  // policy assertions; none of its consumers asserts Feature design semantics.
  // Explicitly select mini at the first intake, with no later profile switch.
  // Feature-specific guard cases below keep their own Feature state fixtures.
  collect(invoke("inspect", "--root", root, "--runner", "antigravity"), { "<PO_INTAKE_GIT_AUTHOR_NAME>": "Test Fixture", "<PO_INTAKE_GIT_AUTHOR_EMAIL>": "fixture@example.invalid", "<PO_INTAKE_LANGUAGE>": "en", "<PO_INTAKE_PROFILE>": "mini" }, "AGY test fixture material.\n");
  collect(invoke("inspect", "--root", root, "--runner", "antigravity"), { "<PO_INTAKE_DESIGN_ANSWERS_JSON>": JSON.stringify([{ question: "Scope?", answer: "AGY fixture." }]) });
  const generated = follow(invoke("inspect", "--root", root, "--runner", "antigravity"), "intake-generate-plan");
  invoke("intake-generate-apply", "--root", root, "--plan-sha256", generated.planSha256, "--activate", "--runner", "antigravity");
  // The acknowledgement refuses a generated draft (BOOTSTRAP-ACK-PLACEHOLDER-CONTENT),
  // so author a completed staging package and bind its spec digest through the
  // public marker route, as the production walk does before the PO decision.
  const prdFile = join(root, generated.targets.prd.path);
  const language = readFileSync(prdFile, "utf8").match(/^<!-- po-language: ([a-z]{2}) -->/u)[1];
  writeFileSync(join(root, generated.targets.spec.path), "# Completed AGY fixture specification\n\n## Acceptance criteria\n- AC-01: WHEN the AGY adapter fixture is acknowledged, the system SHALL bind its exact final document bytes.\n- AC-02: WHEN a document changes after planning, the system SHALL refuse stale digest authority.\n\n## Architecture\nThe intake checkpoint owns package paths; the marker writer binds the final specification digest.\n");
  writeFileSync(prdFile, `<!-- po-language: ${language} -->\n<!-- technical-spec-sha256: ${generated.targets.spec.afterSha256} -->\n# Completed AGY fixture design\n\n## Goal\nExercise adapter routing, repository binding and HGO policy assertions.\n\n## Scope\nThe fixture serves guard cases only; no Feature design semantics.\n\n## Acceptance\nThe completed specification defines the observable outcomes.\n${agyArchitectureDesignBlock()}`);
  // Optional test inputs must precede document markers, acknowledgement and
  // binding. Existing consumers retain the original fixture unchanged.
  initializeBeforeBinding?.({ root, generated });
  const markerPlan = invoke("intake-spec-marker-plan", "--root", root, "--runner", "antigravity");
  invoke("intake-spec-marker-apply", "--root", root, "--plan-sha256", markerPlan.planSha256, "--activate", "--runner", "antigravity");
  // Mini staging still requires the canonical chat acknowledgement before
  // bind planning. Execute its returned action and re-inspect for the bind.
  follow(invoke("inspect", "--root", root, "--runner", "antigravity"), "bootstrap-acknowledge-chat-apply");
  const bind = follow(invoke("inspect", "--root", root, "--runner", "antigravity"), "bootstrap-bind-plan");
  follow(bind, "bootstrap-bind-apply");
  const permissionsDrift = invoke("inspect", "--root", root, "--runner", "antigravity");
  if (permissionsDrift.status === "projection-drift") {
    assert.equal(permissionsDrift.runnerPermissions.status, "pending-runtime-initialization");
    // The adapter must admit the exact returned repair before it is applied;
    // otherwise a fresh install loops forever at projection-drift.
    const repairCommand = [permissionsDrift.nextAction.executable, ...permissionsDrift.nextAction.argv]
      .map((value) => JSON.stringify(value)).join(" ");
    const repairGuard = run({ toolCall: { name: "run_command", args: { CommandLine: repairCommand } } }, root);
    assert.equal(repairGuard.status, 0, `${repairGuard.stderr}\n${repairGuard.stdout}`);
    const permissionsApplied = spawnSync(permissionsDrift.nextAction.executable, permissionsDrift.nextAction.argv, {
      cwd: root, env, encoding: "utf8", shell: false,
    });
    assert.equal(permissionsApplied.status, 0, `${permissionsApplied.stderr}\n${permissionsApplied.stdout}`);
    assert.equal(JSON.parse(permissionsApplied.stdout).status, "ready");
  } else {
    // A host whose runtime projection was initialized during portable setup
    // reaches ready directly.  The fixture validates the same terminal state
    // without fabricating drift merely to exercise the repair branch.
    assert.equal(permissionsDrift.status, "ready", JSON.stringify(permissionsDrift));
  }
  const ready = invoke("inspect", "--root", root, "--runner", "antigravity");
  assert.equal(ready.status, "ready", JSON.stringify(ready));
  assert.equal(ready.root, root);
  assert.equal(ready.runner, "antigravity");
  if (mode === "signature") {
    const sourcePath = join(root, "pipeline.user.yaml");
    const signatureSource = readFileSync(sourcePath, "utf8")
      .replace('push_approval: "chat"', 'push_approval: "signature"')
      .replace('human_approval: "chat"', 'human_approval: "signature"');
    writeFileSync(sourcePath, signatureSource);
  }
  return root;
}

function run(input, root = fixture(), {
  claudeProjectDir = root,
  hookCwd = root,
  timeoutMs = 8_000,
} = {}) {
  const envelope = typeof input === "string" ? input : {
    workspacePaths: [root],
    ...input,
  };
  const inputRoot = mkdtempSync(join(tmpdir(), "agy-pretool-input-"));
  const inputPath = join(inputRoot, "input.json");
  writeFileSync(inputPath, typeof envelope === "string" ? envelope : JSON.stringify(envelope));
  const inputFd = openSync(inputPath, "r");
  try {
    return spawnSync(process.execPath, [adapter], {
      cwd: hookCwd,
      env: { ...process.env, CLAUDE_PROJECT_DIR: claudeProjectDir },
      encoding: "utf8",
      stdio: [inputFd, "pipe", "pipe"],
      timeout: timeoutMs,
    });
  } finally {
    closeSync(inputFd);
    rmSync(inputRoot, { recursive: true, force: true });
  }
}

function check(name, fn) {
  try {
    fn();
    passed++;
    process.stdout.write(`ok ${passed} - ${name}\n`);
  } catch (error) {
    process.stderr.write(`not ok - ${name}\n${error.stack}\n`);
    process.exitCode = 1;
  }
}

function decision(result) {
  if (result.status === 2) {
    return { decision: "deny", reason: result.stderr };
  }
  assert.equal(result.status, 0, `Process failed: ${result.stderr}`);
  const trimmed = result.stdout.trim();
  assert.ok(trimmed !== "", `guard produced no decision output on stdout (stderr: ${result.stderr})`);
  try {
    return JSON.parse(trimmed);
  } catch (error) {
    assert.fail(`guard produced unparseable decision output: ${trimmed}\n${error.message}`);
  }
}

// C68 D13 (A5, per-call half; AC-146 closest criterion): a browser-verifier child writes only the `Report path:` its Prompt named. The descriptor the host wrote
// binds the child to its parent and names its typeName; the Prompt is read from the child's own brain transcript (first USER_INPUT row; that the host records it so is
// NOT measured, see lib/agy-native-goldfish.mjs). Placed ahead of the fixtures below on purpose: they need none of the heavy lifecycle fixture.
const D13_REPORT = "evidence/d13-browser-report.md";
const d13Prompt = (extra = "") => `Browser check of the built product. Paths only.\n- Report path: ${D13_REPORT}\n- Write scope: ${D13_REPORT}\n${extra}`;
function d13Child({ typeName = "browser-verifier", prompt = d13Prompt(), transcript = true } = {}) {
  const brain = mkdtempSync(join(tmpdir(), "agy-d13-brain-"));
  const parent = "d13-parent", child = "d13-child";
  mkdirSync(join(brain, parent, ".system_generated", "subagents"), { recursive: true });
  writeFileSync(join(brain, parent, ".system_generated", "subagents", `${child}.json`), JSON.stringify({
    conversationId: child, subagentDescriptor: { typeName, role: "Browser Verifier" }, state: "SUBAGENT_STATE_ALIVE", spawnStepIndex: 4,
  }));
  if (transcript) {
    mkdirSync(join(brain, child, ".system_generated", "logs"), { recursive: true });
    writeFileSync(join(brain, child, ".system_generated", "logs", "transcript.jsonl"), `${JSON.stringify({ type: "USER_INPUT", step_index: 0, created_at: "2026-11-27T00:00:00Z", content: prompt })}\n`);
  }
  return { brain, child, input: { conversationId: child, artifactDirectoryPath: join(brain, child) } };
}
function d13Refusal(setup, root, toolName, filePath) {
  const { input } = setup;
  const bound = evaluateNativeChildCall(input);
  assert.equal(bound.ok, true, JSON.stringify(bound));
  return nativeBrowserVerifierWriteRefusal({ ...input, workspacePaths: [root] }, bound.attributed, { toolName, filePath, root });
}
const D13_CODE = /AGY-NATIVE-BROWSER-VERIFIER-WRITE-CONFINED/u;
function d13With(options, body) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agy-d13-root-"))), setup = d13Child(options);
  try { body(root, setup); } finally { rmSync(root, { recursive: true, force: true }); rmSync(setup.brain, { recursive: true, force: true }); }
}
check("D13: a browser-verifier child's Write or Edit of its briefed report path is admitted, relative or absolute", () => d13With({}, (root, setup) => {
  for (const [tool, path] of [["Write", D13_REPORT], ["Write", join(root, D13_REPORT)], ["Edit", D13_REPORT]]) assert.equal(d13Refusal(setup, root, tool, path), null, `${tool} ${path} must be admitted`);
}));
check("D13: a browser-verifier child's Write or Edit of any other path is refused with the typed code", () => d13With({}, (root, setup) => {
  for (const [tool, path] of [["Write", "evidence/other.md"], ["Write", "src/app.js"], ["Edit", "plugins/pipeline-core/lib/x.mjs"], ["Write", `${D13_REPORT}.bak`], ["Write", join(root, "..", D13_REPORT)], ["Write", "evidence/../src/x.js"], ["Write", ""]]) {
    assert.match(d13Refusal(setup, root, tool, path) ?? "", D13_CODE, `${tool} ${path} must be refused`);
  }
}));
check("D13: a report path reached through a link that leaves the workspace is refused", () => d13With({}, (root, setup) => {
  if (process.platform === "win32") return;
  const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "agy-d13-elsewhere-")));
  try { symlinkSync(elsewhere, join(root, "evidence")); assert.match(d13Refusal(setup, root, "Write", D13_REPORT) ?? "", D13_CODE); } finally { rmSync(elsewhere, { recursive: true, force: true }); }
}));
check("D13: no readable single report path leaves every write of the child refused, the report path included", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agy-d13-root-")));
  try {
    for (const [label, options] of [["no transcript", { transcript: false }], ["no Report path line", { prompt: "Browser check.\n" }], ["two Report path lines", { prompt: d13Prompt("- Report path: evidence/second.md\n") }], ["a report path outside evidence/", { prompt: "- Report path: src/report.md\n" }]]) {
      const setup = d13Child(options);
      try { assert.match(d13Refusal(setup, root, "Write", D13_REPORT) ?? "", /AGY-NATIVE-BROWSER-VERIFIER-WRITE-CONFINED/u, label); }
      finally { rmSync(setup.brain, { recursive: true, force: true }); }
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
check("D13: the confinement is the browser-verifier's alone: a read, a goldfish-deep child and a non-child are not judged by it", () => d13With({}, (root, verifier) => {
  assert.equal(d13Refusal(verifier, root, "Read", "src/app.js"), null, "a read is not a write");
  assert.equal(nativeBrowserVerifierWriteRefusal({ conversationId: "x" }, null, { toolName: "Write", filePath: "src/app.js", root }), null, "a call that is no child's is not judged here");
  d13With({ typeName: "goldfish-deep" }, (deepRoot, deep) => assert.equal(d13Refusal(deep, deepRoot, "Write", "src/app.js"), null, "another role is not judged here"));
}));
check("D13: the briefing is read from a bounded prefix: a transcript far beyond the bound still admits the report; a linked transcript refuses everything", () => d13With({}, (root, setup) => {
  if (process.platform === "win32") return;
  const transcript = join(setup.brain, setup.child, ".system_generated", "logs", "transcript.jsonl");
  const first = readFileSync(transcript, "utf8");
  writeFileSync(transcript, first + `${JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, content: "x".repeat(8192) })}\n`.repeat(640));
  assert.ok(statSync(transcript).size > 5 * 1024 * 1024, "the fixture is well beyond the prefix bound");
  assert.equal(d13Refusal(setup, root, "Write", D13_REPORT), null, "the report write is admitted from a 5 MiB transcript");
  assert.match(d13Refusal(setup, root, "Write", "src/app.js") ?? "", D13_CODE);
  const real = join(setup.brain, "real-transcript.jsonl"); writeFileSync(real, first);
  rmSync(transcript); symlinkSync(real, transcript);
  assert.match(d13Refusal(setup, root, "Write", D13_REPORT) ?? "", D13_CODE, "a symlinked transcript is refused");
}));
check("D13 F2: the real hook, called by a governed goldfish child, leaves its decision unchanged, reports an unbound child cheaply, and records the worktree once exactly one dispatch is armed", () => {
  const root = nativeFixture();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "agy-d13-wt-")));
  const worktree = join(base, "child-worktree");
  execFileSync("git", ["worktree", "add", "-q", "-b", "d13-child-branch", worktree], { cwd: root });
  const { brain, child, input: childInput } = d13Child({ typeName: "goldfish-deep", transcript: false }), parent = "d13-parent";
  const call = (extra = {}) => {
    const started = Date.now();
    const result = run({ workspacePaths: [worktree, root], toolCall: { name: "read_file", args: { Path: join(worktree, "input.txt") } }, ...extra }, root);
    return { result, ms: Date.now() - started };
  };
  try {
    const baseline = call({ conversationId: "d13-unrelated", artifactDirectoryPath: join(brain, "d13-unrelated") });
    const unbound = call(childInput);
    assert.equal(unbound.result.status, baseline.result.status, `the child's decision is the unrelated call's (${unbound.result.stderr})`);
    assert.match(unbound.result.stderr, /code=agy-child-worktree status="not-bound" reason="none"/u, unbound.result.stderr);
    const commonDir = realpathSync(join(root, ".git"));
    assert.equal(existsSync(join(commonDir, "agent-pipeline", "run", "agy-child-worktrees")), false, "an unbound child wrote nothing");
    const journal = join(commonDir, "agent-pipeline", "run", "agy-authority-contexts");
    for (const dir of [join(commonDir, "agent-pipeline"), join(commonDir, "agent-pipeline", "run")]) mkdirSync(dir, { recursive: true });
    mkdirSync(journal, { mode: 0o700, recursive: true });
    const row = join(journal, `op.${"a".repeat(32)}.1.1.json`);
    writeFileSync(row, JSON.stringify({ operationId: "a".repeat(32), phase: "armed", revision: 1, bindingSha256: "a".repeat(64), basis: { purpose: "family-dispatch", association: { state: "bound", target: { sessionId: parent, descriptorSha256: "d".repeat(64), ownerNonceSha256: "e".repeat(64) } }, itemDelivery: { sliceId: "slice-1" } } }) + "\n", { mode: 0o600 });
    const bound = call(childInput);
    assert.equal(bound.result.status, baseline.result.status, "recording changes no decision");
    assert.match(bound.result.stderr, /code=agy-child-worktree status="recorded"/u, bound.result.stderr);
    const recorded = JSON.parse(readFileSync(join(commonDir, "agent-pipeline", "run", "agy-child-worktrees", `${child}.json`), "utf8"));
    assert.equal(recorded.operationId, "a".repeat(32)); assert.equal(recorded.branch, "d13-child-branch"); assert.equal(recorded.worktreePath, worktree);
    const again = call(childInput);
    assert.doesNotMatch(again.result.stderr, /code=agy-child-worktree/u, "a recorded child costs one file check and says nothing");
    assert.ok(unbound.ms < 8000 && bound.ms < 8000, `the hook stayed inside its wall-clock budget (unrecorded ${unbound.ms} ms, recording ${bound.ms} ms, baseline ${baseline.ms} ms)`);
  } finally { for (const path of [root, base, brain]) rmSync(path, { recursive: true, force: true }); }
});
// C72 W6-OM (C54; AC-264 closest criterion): the model the host exposes for a governed goldfish child is kept in its worktree record, from the host's own call field only.
for (const [label, extra, expected] of [["a host-exposed modelName is observed", { modelName: "gemini-4-neon-tiered-high" }, "gemini-4-neon-tiered-high"], ["a host-exposed mismatch is observed as-is", { modelName: "gemini-4-carbon-high" }, "gemini-4-carbon-high"], ["no modelName stays unobserved", {}, null]]) {
  check(`C72 W6-OM: the real hook records the worktree and ${label}`, () => {
    const root = nativeFixture();
    const base = realpathSync(mkdtempSync(join(tmpdir(), "agy-om-wt-")));
    const worktree = join(base, "child-worktree");
    execFileSync("git", ["worktree", "add", "-q", "-b", "om-child-branch", worktree], { cwd: root });
    const { brain, child, input: childInput } = d13Child({ typeName: "goldfish-deep", transcript: false });
    try {
      const commonDir = realpathSync(join(root, ".git")), journal = join(commonDir, "agent-pipeline", "run", "agy-authority-contexts");
      for (const dir of [join(commonDir, "agent-pipeline"), join(commonDir, "agent-pipeline", "run")]) mkdirSync(dir, { recursive: true });
      mkdirSync(journal, { mode: 0o700, recursive: true });
      writeFileSync(join(journal, `op.${"a".repeat(32)}.1.1.json`), JSON.stringify({ operationId: "a".repeat(32), phase: "armed", revision: 1, bindingSha256: "a".repeat(64), basis: { purpose: "family-dispatch", association: { state: "bound", target: { sessionId: "d13-parent", descriptorSha256: "d".repeat(64), ownerNonceSha256: "e".repeat(64) } }, itemDelivery: { sliceId: "slice-1" } } }) + "\n", { mode: 0o600 });
      const result = run({ ...childInput, ...extra, workspacePaths: [worktree, root], toolCall: { name: "read_file", args: { Path: join(worktree, "input.txt") } } }, root);
      assert.match(result.stderr, /code=agy-child-worktree status="recorded"/u, result.stderr);
      const recorded = JSON.parse(readFileSync(join(commonDir, "agent-pipeline", "run", "agy-child-worktrees", `${child}.json`), "utf8"));
      if (expected === null) assert.equal(Object.hasOwn(recorded, "observedModel"), false);
      else { assert.deepEqual(Object.keys(recorded.observedModel).sort(), ["model", "observedAt"]); assert.equal(recorded.observedModel.model, expected); }
    } finally { for (const path of [root, base, brain]) rmSync(path, { recursive: true, force: true }); }
  });
}
check("D13: the real hook refuses a browser-verifier child's Write outside its report path with the typed code, and does not for the report path", () => {
  const root = nativeFixture();
  const setup = d13Child();
  try {
    const call = (path) => decision(run({ ...setup.input, workspacePaths: [root], toolCall: { name: "write_to_file", args: { TargetFile: path, CodeContent: "x" } } }, root));
    const other = call(join(root, "src", "app.js"));
    assert.equal(other.decision, "deny");
    assert.match(other.reason, /AGY-NATIVE-BROWSER-VERIFIER-WRITE-CONFINED/u);
    const report = call(join(root, D13_REPORT));
    assert.doesNotMatch(report.reason ?? "", /AGY-NATIVE-BROWSER-VERIFIER-WRITE-CONFINED/u, "the report path is not refused by the confinement (a later gate may still judge it)");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(setup.brain, { recursive: true, force: true }); }
});

// C68 D13 (A11, from bundle D2): a denial that declares "no override is offered" prints no override footer on Antigravity either. A behavioural case needs the READY lifecycle fixture, red on
// this base (GIT-03-STAGE0-EXCEEDS-BOUND); an unready one ends in the HGO-CAPABILITY-INVALID branch under both behaviours. The predicate itself is pinned by behaviour in M7e.
check("D13 A11: the adapter skips the override planning for a denial set that declares no override (source pin, as M7e pins the other four sites)", () => {
  const source = readFileSync(join(hookDir, "antigravity-pretool-guard.mjs"), "utf8");
  // C68 D14 (ADR-0107 Decision 2): the helper is imported through its public contract file, not the split chunk.
  assert.match(source, /import \{ denialsDeclareNoOverride \} from "\.\.\/lib\/human-guard-override-denial-footer\.mjs";/u);
  assert.match(source, /\(consumed\.status === "absent" \|\| consumed\.status === "replan"\) && !denialsDeclareNoOverride\(denials\)/u);
});

// Controlled lifecycle/readback/chat inputs qualify Source composition only.
// No nested guard result is mocked and no native or human authority is claimed.
if (process.argv.includes("--g6-aggregate")) {
  let root;
  let denials = 0;
  try {
    const put = (path, value) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value)); };
    for (const boundary of ["role", "plan", "test"]) {
      root = readyLifecycleFixture("chat", ({ root: fixtureRoot, generated }) => {
        const specPath = join(fixtureRoot, generated.targets.spec.path);
        put(specPath, readFileSync(specPath, "utf8") + `\n| Risk class | ${boundary === "role" ? "high" : "low"} |\n| Rigor level | 2 |\n`);
        put(join(fixtureRoot, "project", "guard-config.json"), { protectedTestPaths: [{ id: "TP-G6", pattern: "protected\\.test\\.mjs$", reason: "fixture examiner" }] });
      });
      const boundState = readFileSync(pipelineStatePath(root), "utf8");
      const state = JSON.parse(boundState);
      assert.equal(state.continuity.featureId, state.activeFeature.id);
      assert.equal(state.continuity.authority.spec.sha256,
        sha256(readFileSync(join(root, state.continuity.authority.spec.path), "utf8")));
      for (const tool of ["write_file", "edit_file"]) for (const absolute of [false, true]) {
        // backlog/ is a real dev-plan exemption; only backlog/items/ is an
        // EL-01 exemption. This selects the role guard without disabling the
        // plan gate, manufacturing approval or changing bound lifecycle state.
        const relativePath = boundary === "test" ? "protected.test.mjs"
          : boundary === "role" ? "backlog/g6.mjs" : "src/g6.mjs";
        const path = absolute ? join(root, relativePath) : relativePath;
        const result = decision(run({ toolCall: { name: tool, args: { Path: path, Content: "x", Target: "a", Replacement: "b" } } }, root, { timeoutMs: 60000 }));
        assert.equal(result.decision, "deny", `${tool}/${absolute}/${boundary}`);
        assert.match(result.reason, boundary === "role" ? /guard-el01-tripwire/ : boundary === "plan" ? /guard-devplan/ : /TP-G6/);
        assert.doesNotMatch(result.reason, /requires-bootstrap|BOOTSTRAP-REQUIRED|GUARD-LIFECYCLE-NOT-READY/);
        const primary = result.reason.split("\n")[0];
        assert.match(primary, boundary === "role" ? /guard-el01-tripwire/
          : boundary === "plan" ? /guard-devplan/ : /guard-testpath/);
        assert.equal(readFileSync(pipelineStatePath(root), "utf8"), boundState);
        denials++;
        console.log(`G6 aggregate ${tool} ${absolute ? "absolute" : "relative"} ${boundary}: intended denial`);
      }
      rmSync(root, { recursive: true, force: true });
      root = null;
    }
    assert.equal(denials, 12);
    console.log(JSON.stringify({ schema: "pipeline.g6-aggregate-result.v1", primaryDenials: denials, expectedDenials: 12 }));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
  finally { if (root) rmSync(root, { recursive: true, force: true }); }
  process.exit(process.exitCode ?? 0);
}

// Bounded G6 qualification avoids the lifecycle/native-dispatch fixture graph.
if (process.argv.includes("--g6-bounded")) {
  const scratch = join(process.cwd(), "scratch"); mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, "g6-native-boundaries-"));
  const home = join(root, "fixture-home"); mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: root };
  const put = (path, value) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value)); };
  const guard = (name, input) => spawnSync(process.execPath, [join(hookDir, name)], { cwd: root, env, encoding: "utf8", input: JSON.stringify(input), timeout: 10000 });
  try {
    put(join(root, ".agent-pipeline", "onboarding-consent.json"), { schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-10-02T00:00:00.000Z" });
    put(join(root, ".claude", "pipeline.json"), { project: "test", verify: "node verify.mjs" });
    put(join(root, ".claude", "guard-config.json"), { protectedTestPaths: [{ id: "TP-G6", pattern: "protected\\.test\\.mjs$", reason: "fixture examiner" }] });
    put(join(root, ".claude", "pipeline.yaml"), "gates:\n  dev-plan:\n    mode: blocking\n");
    put(join(root, "specs", "feat-1", "spec.md"), "| Risk class | high |\n| Rigor level | 2 |\n");
    for (const tool of ["write_file", "edit_file"]) for (const absolute of [false, true]) {
      const path = absolute ? join(root, "src", "code.mjs") : "src/code.mjs";
      const normalized = normalizeAntigravityToolInput({ toolCall: { name: tool, args: { Path: path, Content: "x", Target: "a", Replacement: "b" } } });
      assert.equal(normalized.toolName, tool === "write_file" ? "Write" : "Edit");
      assert.equal(normalized.toolInput.file_path, path);
      const input = { tool_name: normalized.toolName, tool_input: normalized.toolInput, cwd: root };
      put(join(root, ".claude", "pipeline-state.json"), { schema: "pipeline.state.v0", planApproved: true, activeFeature: { id: "feat-1", phase: "implementation", planPath: "specs/feat-1/prd.md" } });
      const role = guard("guard-el01-tripwire.mjs", input); assert.equal(role.status, 2, JSON.stringify(role)); assert.match(role.stderr, /guard-el01-tripwire/);
      put(join(root, ".claude", "pipeline-state.json"), { schema: "pipeline.state.v0", planApproved: false, activeFeature: { id: "feat-1", phase: "draft", planPath: "specs/feat-1/prd.md" } });
      const plan = guard("guard-devplan.mjs", input); assert.equal(plan.status, 2, JSON.stringify(plan)); assert.match(plan.stderr, /guard-devplan/);
      const protectedPath = absolute ? join(root, "protected.test.mjs") : "protected.test.mjs";
      const testInput = normalizeAntigravityToolInput({ toolCall: { name: tool, args: { Path: protectedPath, Content: "x", Target: "a", Replacement: "b" } } });
      const test = guard("guard-testpath.mjs", { tool_name: testInput.toolName, tool_input: testInput.toolInput, cwd: root });
      assert.equal(test.status, 2, JSON.stringify(test)); assert.match(test.stderr, /TP-G6/);
    }
    put(join(root, "README.md"), "readme\n"); put(join(root, "vault", "id_rsa"), "inert credential fixture\n");
    for (const target of ["README.md", join(root, "README.md"), "vault/id_rsa", join(root, "vault", "id_rsa"), "missing.md", join(root, "missing.md")]) {
      const read = guard("antigravity-pretool-guard.mjs", { workspacePaths: [root], toolCall: { name: "read_file", args: { Path: target } } });
      const expected = target.endsWith("README.md") ? "allow" : "deny";
      const result = read.status === 2 ? { decision: "deny", reason: read.stderr } : JSON.parse(read.stdout);
      assert.equal(result.decision, expected, target);
      if (target.endsWith("id_rsa")) assert.match(result.reason, /GUARD-READ-CREDENTIAL-TARGET/);
      if (target.endsWith("missing.md")) assert.match(result.reason, /GUARD-READ-TARGET-MISSING/);
    }
    console.log("G6 bounded native normalization -> actual role/plan/test guards: 12 refusals; native read adapter: 6 decisions passed.");
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
  finally { rmSync(root, { recursive: true, force: true }); }
  process.exit(process.exitCode ?? 0);
}

// 1. Normalization tests
check("normalizeAntigravityToolInput: translates run_command", () => {
  const res = normalizeAntigravityToolInput({
    toolCall: {
      name: "run_command",
      args: { CommandLine: "node harness/scripts/verify.mjs", Cwd: "/tmp" },
    },
  });
  assert.equal(res.toolName, "Bash");
  assert.equal(res.command, "node harness/scripts/verify.mjs");
  assert.equal(res.toolInput.command, "node harness/scripts/verify.mjs");
  assert.equal(res.isReadOnly, false);
});

check("normalizeAntigravityToolInput: translates write_to_file", () => {
  const res = normalizeAntigravityToolInput({
    toolCall: {
      name: "write_to_file",
      args: { TargetFile: "/foo/bar.js", CodeContent: "console.log('hi');" },
    },
  });
  assert.equal(res.toolName, "Write");
  assert.equal(res.filePath, "/foo/bar.js");
  assert.equal(res.toolInput.file_path, "/foo/bar.js");
  assert.equal(res.toolInput.content, "console.log('hi');");
  assert.equal(res.isReadOnly, false);
});

check("normalizeAntigravityToolInput: translates replace_file_content", () => {
  const res = normalizeAntigravityToolInput({
    toolCall: {
      name: "replace_file_content",
      args: { TargetFile: "/foo/bar.js", TargetContent: "old", ReplacementContent: "new" },
    },
  });
  assert.equal(res.toolName, "Edit");
  assert.equal(res.filePath, "/foo/bar.js");
  assert.equal(res.toolInput.file_path, "/foo/bar.js");
  assert.equal(res.toolInput.old_string, "old");
  assert.equal(res.toolInput.new_string, "new");
  assert.equal(res.isReadOnly, false);
});

check("normalizeAntigravityToolInput: identifies read-only tools", () => {
  for (const name of ["view_file", "list_dir", "find_by_name", "grep_search", "read_url_content", "ask_question"]) {
    const res = normalizeAntigravityToolInput({ toolCall: { name, args: {} } });
    assert.equal(res.isReadOnly, true);
  }
});

// 2. Direct Guard Decisions
// QG-04 restatement (PO decision D87). This case used to pin "every read-only native tool is allowed
// immediately". Its original criterion was that a read-only tool needs no heavyweight guard run (no
// lifecycle, git or dispatch spawn) and must not block ordinary reading. That criterion still holds and
// is asserted below: an ordinary project file is allowed at once. What changed is the premise that
// ALL native reads are harmless: acceptance 1 of backlog item
// read-blocks-and-misleading-denial-texts-across-runners requires credential roots to stay denied on
// every runner, so a native read of a credential file is now refused with the Claude typed code
// GUARD-READ-TARGET. The un-enrolled folder keeps its unconditional allow (no governance applies there).
// The behavioural matrix lives in antigravity-native-read-credential-roots.test.mjs.
check("Antigravity pretool guard allows ordinary read-only tools immediately and refuses credential-root reads", () => {
  const unenrolled = unregisteredFixture();
  const free = decision(run({
    toolCall: {
      name: "view_file",
      args: { AbsolutePath: join(unenrolled, "README.md") },
    },
  }, unenrolled));
  assert.equal(free.decision, "allow");
  rmSync(unenrolled, { recursive: true, force: true });

  const root = fixture();
  mkdirSync(join(root, "vault"), { recursive: true });
  writeFileSync(join(root, "README.md"), "readme\n");
  writeFileSync(join(root, "vault", "id_rsa"), "private\n");
  for (const path of [join(root, "README.md"), "README.md"]) {
    const ordinary = decision(run({ toolCall: { name: "view_file", args: { AbsolutePath: path } } }, root));
    assert.equal(ordinary.decision, "allow", path);
  }
  for (const path of [join(root, "vault", "id_rsa"), "vault/id_rsa"]) {
    const secret = decision(run({ toolCall: { name: "view_file", args: { AbsolutePath: path } } }, root));
    assert.equal(secret.decision, "deny", path);
    // QG-04 restatement (K96, PO decision 2026-10-23, rows 6/16, M5 with M7): the credential target now carries the typed code.
    assert.match(secret.reason, /GUARD-READ-CREDENTIAL-TARGET/u, path);
  }
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard rejects invalid JSON", () => {
  const root = readyLifecycleFixture();
  const res = decision(run("not-json", root));
  assert.equal(res.decision, "deny");
  assert.match(res.reason, /not valid JSON/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks chained commands (&&, ;, pipes)", () => {
  const root = readyLifecycleFixture();

  const res = decision(run({
    toolCall: {
      name: "run_command",
      args: { CommandLine: "npm test && git status" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /GUARD-OPERATOR-UNAPPROVED|GUARD-PARSE-UNSUPPORTED|guard-command-grammar|BLOCKED/);
  rmSync(root, { recursive: true, force: true });
});

// Reuse the real ready fixture across Cwd-selection cases. Each unready
// workspace is fresh; the case that can record a denial on the ready root is
// deliberately last, before cleanup.
const cwdReadyRoot = readyLifecycleFixture();
check("Antigravity run_command uses its absolute Cwd instead of the first workspace", () => {
  const readyRoot = cwdReadyRoot;
  const unreadyRoot = unreadyGovernedFixture();
  try {
    const res = decision(run({
      workspacePaths: [readyRoot, unreadyRoot],
      toolCall: {
        name: "run_command",
        args: { CommandLine: "node verify.mjs", Cwd: unreadyRoot },
      },
    }, readyRoot, { hookCwd: readyRoot }));
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /GUARD-LIFECYCLE-NOT-READY/);
  } finally {
    rmSync(unreadyRoot, { recursive: true, force: true });
  }
});

check("Antigravity run_command resolves a relative Cwd from the adapter working directory", () => {
  const readyRoot = cwdReadyRoot;
  const unreadyRoot = unreadyGovernedFixture();
  try {
    const res = decision(run({
      workspacePaths: [readyRoot, unreadyRoot],
      toolCall: {
        name: "run_command",
        args: { CommandLine: "node verify.mjs", Cwd: relative(readyRoot, unreadyRoot) },
      },
    }, readyRoot, { hookCwd: readyRoot }));
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /GUARD-LIFECYCLE-NOT-READY/);
  } finally {
    rmSync(unreadyRoot, { recursive: true, force: true });
  }
});

check("Antigravity run_command falls back to workspacePaths when Cwd is missing", () => {
  const readyRoot = cwdReadyRoot;
  const unreadyRoot = unreadyGovernedFixture();
  const inactiveRoot = unregisteredFixture();
  try {
    // Configure an actual passive Verify test for this consumer fixture. The
    // existing classifier admits bounded .test.mjs execution; node verify.mjs
    // remains opaque and must still be refused while this plan is Draft.
    const verifyCommand = "node checks/verify.test.mjs";
    const calibrationPath = join(readyRoot, "project", "pipeline.json");
    const calibration = JSON.parse(readFileSync(calibrationPath, "utf8"));
    writeFileSync(calibrationPath, JSON.stringify({ ...calibration, verify: verifyCommand }, null, 2) + "\n");
    const stateBefore = readFileSync(pipelineStatePath(readyRoot), "utf8");
    mkdirSync(join(readyRoot, "checks"), { recursive: true });
    writeFileSync(join(readyRoot, "checks", "verify.test.mjs"), [
      'import assert from "node:assert/strict";',
      'import { existsSync, readFileSync, realpathSync } from "node:fs";',
      'import { join } from "node:path";',
      'const root = realpathSync(process.cwd());',
      'const calibration = JSON.parse(readFileSync(join(root, "project", "pipeline.json"), "utf8"));',
      `assert.equal(calibration.verify, ${JSON.stringify(verifyCommand)});`,
      `const state = JSON.parse(readFileSync(${JSON.stringify(pipelineStatePath(readyRoot))}, "utf8"));`,
      'assert.equal(state.planApproved, false);',
      'assert.equal(typeof state.activeFeature?.planPath, "string");',
      'assert.ok(existsSync(join(root, state.activeFeature.planPath)), "the bound plan must exist in the selected project");',
      'console.log(JSON.stringify({ root, verify: calibration.verify, planApproved: state.planApproved }));',
      "",
    ].join("\n"));

    // The real start hint owns this competing root's session barrier. Even a
    // passive Verify must be denied there, so an allow proves that missing Cwd
    // selected workspacePaths[0] instead of the daemon cwd or inherited root.
    const sessionId = "agy-cwd-contract";
    const fixtureEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
    execFileSync("git", ["init", "-q", unreadyRoot], { env: fixtureEnv });
    const bootstrap = spawnSync(process.execPath, [startHint], {
      cwd: unreadyRoot, env: { ...fixtureEnv, CLAUDE_PROJECT_DIR: unreadyRoot },
      input: JSON.stringify({ invocationNum: 1, sessionId, workspacePaths: [unreadyRoot] }), encoding: "utf8", shell: false,
    });
    assert.equal(bootstrap.status, 0, bootstrap.stderr);
    const bootstrapMarker = join(unreadyRoot, ".git", "agent-pipeline", "run", `session-${sessionId}`, "requires-bootstrap.pending");
    assert.equal(existsSync(bootstrapMarker), true, `${bootstrap.stderr}\n${bootstrap.stdout}`);
    const res = decision(run({
      sessionId,
      workspacePaths: [readyRoot, unreadyRoot],
      toolCall: { name: "run_command", args: { CommandLine: verifyCommand } },
    }, readyRoot, { hookCwd: unreadyRoot, claudeProjectDir: unreadyRoot }));
    assert.equal(res.decision, "allow", JSON.stringify(res));
    const verified = spawnSync(process.execPath, ["checks/verify.test.mjs"], { cwd: readyRoot, encoding: "utf8", shell: false });
    assert.equal(verified.status, 0, verified.stderr);
    assert.deepEqual(JSON.parse(verified.stdout), { root: realpathSync(readyRoot), verify: verifyCommand, planApproved: false });
    for (const Cwd of [unreadyRoot, relative(readyRoot, unreadyRoot)]) {
      const blocked = decision(run({
        sessionId,
        workspacePaths: [readyRoot, unreadyRoot],
        toolCall: { name: "run_command", args: { CommandLine: verifyCommand, Cwd } },
      }, readyRoot, { hookCwd: readyRoot }));
      assert.equal(blocked.decision, "deny");
      assert.match(blocked.reason, /Mandatory Session Bootstrap/);
    }
    assert.equal(existsSync(bootstrapMarker), true);
    const opaque = decision(run({
      sessionId,
      workspacePaths: [readyRoot, unreadyRoot],
      toolCall: { name: "run_command", args: { CommandLine: "node verify.mjs" } },
    }, readyRoot, { hookCwd: unreadyRoot, claudeProjectDir: unreadyRoot }));
    assert.equal(opaque.decision, "deny");
    assert.match(opaque.reason, /GUARD-DEVPLAN-SHELL/);
    assert.match(opaque.reason, /opaque-script-execution/);
    assert.equal(readFileSync(pipelineStatePath(readyRoot), "utf8"), stateBefore);

    const admission = (runner, input) => nativeHookGovernanceAdmission({ runner, rawInput: JSON.stringify(input) });
    assert.equal(admission("antigravity", {
      workspacePaths: [readyRoot],
      toolCall: { name: "run_command", args: { CommandLine: "node verify.mjs", Cwd: 42 } },
    }).requiresEnforcement, true);
    assert.equal(admission("antigravity", {
      workspacePaths: [readyRoot],
      toolCall: { name: "run_command", args: { CommandLine: "node verify.mjs", Cwd: inactiveRoot } },
    }).requiresEnforcement, false);
    assert.equal(admission("antigravity", {
      workspacePaths: [readyRoot],
      toolCall: { name: "write_to_file", args: { TargetFile: "file.txt", CodeContent: "x", Cwd: inactiveRoot } },
    }).requiresEnforcement, true);
    assert.equal(admission("antigravity", {
      workspacePaths: { 0: inactiveRoot },
      cwd: readyRoot,
      toolCall: { name: "run_command", args: { CommandLine: "node verify.mjs" } },
    }).requiresEnforcement, true);
    assert.equal(admission("antigravity", {
      workspacePaths: [inactiveRoot],
      toolCall: { name: "run_command", args: { CommandLine: "node verify.mjs" } },
    }).requiresEnforcement, false);
    assert.equal(admission("codex", {
      cwd: inactiveRoot,
      workspacePaths: [readyRoot],
      toolCall: { name: "run_command", args: { CommandLine: "node verify.mjs", Cwd: readyRoot } },
    }).requiresEnforcement, false);
  } finally {
    rmSync(inactiveRoot, { recursive: true, force: true });
    rmSync(unreadyRoot, { recursive: true, force: true });
  }
});

check("Antigravity run_command fails closed for a malformed explicit Cwd", () => {
  const readyRoot = cwdReadyRoot;
  for (const Cwd of [42, "", null]) {
    const res = decision(run({
      workspacePaths: [readyRoot],
      toolCall: { name: "run_command", args: { CommandLine: "node verify.mjs", Cwd } },
    }, readyRoot));
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /project root is unavailable/);
  }
});

check("Antigravity run_command admits a relative passive read outside the selected project root", () => {
  const firstWorkspace = cwdReadyRoot;
  const executedWorkspace = readyLifecycleFixture();
  const reportRoot = mkdtempSync(join(tmpdir(), "agy-passive-report-"));
  const reportPath = join(reportRoot, "greenfield-review.md");
  writeFileSync(reportPath, "# report\n");
  try {
    const res = decision(run({
      workspacePaths: [firstWorkspace, executedWorkspace],
      toolCall: {
        name: "run_command",
        args: { CommandLine: `cat ${reportPath}`, Cwd: executedWorkspace },
      },
    }, firstWorkspace, { hookCwd: firstWorkspace }));
    assert.notEqual(res.decision, "deny");
  } finally {
    rmSync(executedWorkspace, { recursive: true, force: true });
    rmSync(reportRoot, { recursive: true, force: true });
  }
});
rmSync(cwdReadyRoot, { recursive: true, force: true });

check("Antigravity pretool guard blocks writes outside project root (GUARD-CROSS-REPO-MUTATION)", () => {
  const root = fixture();
  const outsidePath = "/tmp/outside_repo_file.txt";

  const res = decision(run({
    toolCall: {
      name: "write_to_file",
      args: { TargetFile: outsidePath, CodeContent: "test" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /GUARD-CROSS-REPO-MUTATION|outside this repository|BLOCKED/);
  rmSync(root, { recursive: true, force: true });
});

// C73 R1 (Codex worker 5310 154, the same shared denial route on this runner): an outside path whose tail names an existing in-root file gets the root-relative twin named, never the outside path.
check("Antigravity pretool guard: a write outside the root with a same-tail twin inside it names the root-relative twin (C73 R1)", () => {
  const root = fixture();
  const outside = mkdtempSync(join(tmpdir(), "agy-pretool-twin-"));
  try {
    mkdirSync(join(root, "src", "shell"), { recursive: true });
    writeFileSync(join(root, "src", "shell", "index.js"), "export {};\n");
    const write = (file) => decision(run({ toolCall: { name: "write_to_file", args: { TargetFile: file, CodeContent: "x" } } }, root));
    const twin = write(join(outside, "src", "shell", "index.js"));
    assert.equal(twin.decision, "deny");
    assert.match(twin.reason, /did you mean src\/shell\/index\.js\?/u);
    assert.ok(!twin.reason.includes(outside), "the outside path is never printed");
    const other = write(join(outside, "src", "shell", "other.js"));
    assert.equal(other.decision, "deny");
    assert.doesNotMatch(other.reason, /did you mean/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

// C73 R1 (Codex Critic fa31 87): an inline program that only reads a git object is no push candidate on this runner either; the refusal it meets (if any) carries no push route.
check("Antigravity pretool guard: a git object read inside an inline program gets no push route; a push word keeps it (C73 R1)", () => {
  const root = fixture();
  try {
    const noPushRoute = /HGO-NARROWER-PUSH|push target is not unambiguous|GUARD-PUSH/u;
    const readCommand = `python -c 'import subprocess; print(subprocess.check_output(["git","cat-file","blob","HEAD:README.md"]))'`;
    const read = decision(run({ toolCall: { name: "run_command", args: { CommandLine: readCommand, Cwd: root } } }, root));
    assert.equal(read.decision, "deny", "the inline program itself is still refused (by its own lane, not as a push)");
    assert.doesNotMatch(String(read.reason ?? ""), noPushRoute);
    const push = decision(run({ toolCall: { name: "run_command", args: { CommandLine: `bash -c 'git push origin HEAD:refs/heads/x'`, Cwd: root } } }, root));
    assert.equal(push.decision, "deny");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

check("Antigravity pretool guard names the artifact copy route when a refused copy aims at a brain directory (G13)", () => {
  const root = fixture();
  const brain = join(tmpdir(), "agy-g13-home", "brain", "11111111-2222-4333-8444-555555555555");
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: `cp -r public/gallery ${brain}/gallery`, Cwd: root } },
  }, root));
  assert.equal(res.decision, "deny");
  assert.match(res.reason, /AGY-ARTIFACT-COPY-ROUTE/);
  const plain = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: `cp notes.md ${join(tmpdir(), "agy-g13-other", "notes.md")}`, Cwd: root } },
  }, root));
  assert.equal(plain.decision, "deny");
  assert.doesNotMatch(plain.reason, /AGY-ARTIFACT-COPY-ROUTE/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks write when Dev-Plan is not approved", () => {
  const root = fixture();
  writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({
    project: "test", verify: "node verify.mjs",
  }));
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "gates:\n  dev_plan:\n    mode: blocking\n");
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    planApproved: false,
    activeFeature: { id: "feat-1", phase: "draft", planPath: "specs/feat-1/prd.md" },
  }));

  const res = decision(run({
    toolCall: {
      name: "write_to_file",
      args: { TargetFile: join(root, "src", "code.js"), CodeContent: "const a = 1;" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /guard-devplan|BLOCKED/);
  rmSync(root, { recursive: true, force: true });
});

// EL-01 write-time tripwire (AC-109): the Antigravity Edit/Write route runs the
// same guard-el01-tripwire the Claude route runs. Role source is the open
// dispatch record, never a prompt-asserted role.
function el01RiskFixture(openDispatch) {
  const root = fixture();
  mkdirSync(join(root, "specs", "feat-1"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    planApproved: true,
    activeFeature: { id: "feat-1", phase: "implementation", planPath: "specs/feat-1/prd.md" },
  }));
  writeFileSync(join(root, "specs", "feat-1", "spec.md"), "| Risk class | high |\n| Rigor level | 2 |\n");
  if (openDispatch) {
    writeFileSync(join(root, "dispatch-record.json"), JSON.stringify({
      taskId: "T-1", model: "m", rulesetSha: "a".repeat(64), dispatcher: "elephant", outcome: "in-progress", log: [],
    }));
  }
  return root;
}

check("Antigravity pretool guard refuses an Elephant-role production write via the EL-01 tripwire", () => {
  const root = el01RiskFixture(false);
  try {
    const res = decision(run({
      toolCall: { name: "write_to_file", args: { TargetFile: join(root, "src", "code.js"), CodeContent: "x" } },
    }, root, { timeoutMs: 60_000 }));
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /guard-el01-tripwire/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Antigravity pretool guard does not refuse an admitted (open-dispatch) write via the EL-01 tripwire", () => {
  const root = el01RiskFixture(true);
  try {
    const res = decision(run({
      toolCall: { name: "write_to_file", args: { TargetFile: join(root, "src", "code.js"), CodeContent: "x" } },
    }, root, { timeoutMs: 60_000 }));
    assert.doesNotMatch(String(res.reason ?? ""), /guard-el01-tripwire/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Antigravity pretool guard blocks unapproved git push", () => {
  const root = fixture();
  writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({
    project: "test", verify: "node verify.mjs",
  }));
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "gates:\n  push:\n    mode: blocking\n");
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    planApproved: true,
    activeFeature: { id: "feat-1", phase: "implementation", planPath: "specs/feat-1/prd.md" },
  }));

  const res = decision(run({
    toolCall: {
      name: "run_command",
      args: { CommandLine: "git push origin main" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /guard-push|BLOCKED/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks invoke_subagent missing mandatory template fields", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "invoke_subagent",
      args: {
        Subagents: [
          {
            TypeName: "goldfish",
            Role: "Goldfish Implementor",
            Prompt: "Just fix the bug please",
          },
        ],
      },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /guard-dispatch|BLOCKED/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity native implementation dispatch is refused even when candidate-bound", () => {
  const root = nativeFixture();
  // Keep this fixture outside item-governed lifecycle so the ordinary write-briefing
  // boundary does not mask the specific native-implementation consent denial.
  const nativeSubagents = [{
    TypeName: "pipeline-core:goldfish-implementor",
    Role: "Goldfish Implementor",
    Model: "flash",
    Prompt: [
      "## 1. Goal\nImplement the bounded change.",
      "## 2. Context files\n- input.txt",
      "## 3. DoD checks\n- bounded output",
      "## 4. Forbidden\n- unrelated changes",
      "## 5. Stop conditions\n- missing input",
      "## 6. Dispatch-Metadata\nModel: gemini-3.8-flash-high; Ruleset-SHA: fixture.",
      "- **Tool budget (hard cap, first-class field):** <=40 tool uses.",
    ].join("\n"),
  }];
  prepareNative(root, nativeSubagents);
  const res = decision(run({ tool_use_id: "agy-native-implementation-refused", toolCall: { name: "invoke_subagent", args: { model: AGY_TOOL_LAYER_MODEL, Subagents: nativeSubagents } } }, root));
  // QG-04 restatement in place (candidate 20, G20-8 B, AC-108): this case pinned the consent refusal AGY-NATIVE-IMPLEMENTATION-CONSENT-UNAVAILABLE.
  // Under the measured native route (lib/agy-native-goldfish.mjs) a goldfish call needs no consent: it is judged by the same guard-dispatch admission
  // as a Claude Agent call. This fixture's prompt is a hand-written template, not a generated briefing, so the call is STILL refused, now by that
  // admission, and the refusal must not name a missing consent, the Codex-to-Antigravity route or "ask the PO how implementation is to be dispatched".
  assert.equal(res.decision, "deny");
  assert.doesNotMatch(res.reason, /AGY-NATIVE-IMPLEMENTATION-CONSENT-UNAVAILABLE|nativeImplementation|Codex-to-Antigravity route/u);
  assert.match(res.reason, /BLOCKED/u);
  rmSync(root, { recursive: true, force: true });
});

// A18-B1 (closest accepted criterion AC-108): the refusal stays the default and now names why no grant admitted the call. An admit case needs a
// live session owner plus a signed stored consent and is covered with injected dependencies in lib/agy-native-implementation-admission.test.mjs;
// the hook payload's session id being the parent's is an unmeasured assumption.
check("Antigravity native implementation dispatch names the admission check: no session, then an unknown session", () => {
  const root = nativeFixture();
  const nativeSubagents = [{
    TypeName: "pipeline-core:goldfish-implementor",
    Role: "Goldfish Implementor",
    Model: "flash",
    Prompt: [
      "## 1. Goal\nImplement the bounded change.",
      "## 2. Context files\n- input.txt",
      "## 3. DoD checks\n- bounded output",
      "## 4. Forbidden\n- unrelated changes",
      "## 5. Stop conditions\n- missing input",
      "## 6. Dispatch-Metadata\nModel: gemini-3.8-flash-high; Ruleset-SHA: fixture.",
      "- **Tool budget (hard cap, first-class field):** <=40 tool uses.",
    ].join("\n"),
  }];
  prepareNative(root, nativeSubagents);
  const call = { name: "invoke_subagent", args: { model: AGY_TOOL_LAYER_MODEL, Subagents: nativeSubagents } };
  // QG-04 restatement in place (candidate 20, G20-8 B, AC-108): the session-identity and stored-consent causes (AGY-NATIVE-SESSION-UNIDENTIFIED,
  // -SESSION-UNKNOWN) belong to the consent route this call no longer takes; whether the hook names a session or the session is known no longer changes
  // the verdict. Both calls are refused by the generated-briefing admission (hand-written prompt), and neither refusal may name the consent route.
  const noSession = decision(run({ tool_use_id: "agy-native-impl-nosession", toolCall: call }, root));
  assert.equal(noSession.decision, "deny");
  assert.doesNotMatch(noSession.reason, /AGY-NATIVE-IMPLEMENTATION-CONSENT-UNAVAILABLE|Native admission check|pipeline\.agy-native-implementation-scope\.v1/u);
  const unknown = decision(run({ tool_use_id: "agy-native-impl-unknown", session_id: "fixture-session-1", toolCall: call }, root));
  assert.equal(unknown.decision, "deny");
  assert.doesNotMatch(unknown.reason, /AGY-NATIVE-IMPLEMENTATION-CONSENT-UNAVAILABLE|Native admission check/u);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks direct writes to pipeline-state.json", () => {
  const root = fixture();
  writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({
    project: "test", verify: "node verify.mjs",
  }));
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    planApproved: true,
    activeFeature: { id: "feat-1", phase: "implementation", planPath: "specs/feat-1/prd.md" },
  }));

  const res = decision(run({
    toolCall: {
      name: "write_to_file",
      args: { TargetFile: join(root, "project", "pipeline-state.json"), CodeContent: "{}" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /protected-state-writer-only|guard-lifecycle-ready|BLOCKED/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks replace_file_content outside project root", () => {
  const root = fixture();
  const outsidePath = "/tmp/outside_repo_file.txt";

  const res = decision(run({
    toolCall: {
      name: "replace_file_content",
      args: { TargetFile: outsidePath, TargetContent: "old", ReplacementContent: "new" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /GUARD-CROSS-REPO-MUTATION|outside this repository|BLOCKED/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks shell redirects (> and >>)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "run_command",
      args: { CommandLine: "echo 'hello' > test.txt" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /GUARD-REDIRECT-UNAPPROVED|GUARD-PARSE-UNSUPPORTED|guard-command-grammar|BLOCKED/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks replace_file_content to pipeline.user.yaml (GS-1)", () => {
  const root = fixture();
  writeFileSync(join(root, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\ngates:\n  push_approval: "signature"\n');

  const res = decision(run({
    toolCall: {
      name: "replace_file_content",
      args: { TargetFile: join(root, "pipeline.user.yaml"), TargetContent: "signature", ReplacementContent: "chat" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /guard-gate-strength|Rule ID: GS-1\b/);
  assert.match(res.reason, /GUARD-LIFECYCLE-NOT-READY/u);
  assert.doesNotMatch(res.reason, /Human override available|authorize-by-signature|verify-audit/u);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity GS-1 is liftable through its ordinary HGO path only after real lifecycle readiness", () => {
  const root = readyLifecycleFixture();
  try {
    const res = decision(run({
      toolCall: {
        name: "replace_file_content",
        args: { TargetFile: join(root, "pipeline.user.yaml"), TargetContent: "chat", ReplacementContent: "signature" },
      },
    }, root));
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /guard-gate-strength|Rule ID: GS-1\b/);
    assert.match(res.reason, /Human override available for this exact action/u);
    assert.doesNotMatch(res.reason, /GUARD-LIFECYCLE-NOT-READY/u);
    assert.doesNotMatch(res.reason, /sign-intent|human-held Ed25519 key|authorize-by-signature/u,
      "chat mode must not advertise a signature ceremony");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Antigravity signature guidance assigns only sign-intent to the external PO/operator", () => {
  const root = readyLifecycleFixture("signature");
  try {
    const res = decision(run({
      toolCall: {
        name: "replace_file_content",
        args: { TargetFile: join(root, "pipeline.user.yaml"), TargetContent: "signature", ReplacementContent: "chat" },
      },
    }, root));
    assert.equal(res.decision, "deny");
    // Slice A2-c4 justification: this route's text comes from guard-gate-strength, which now prints
    // the one-command flow. The former four-step pins are replaced by the equivalent assertions on
    // the new continuation sentence and prepare-for-signature line, plus refusals of the old text.
    assert.match(
      res.reason,
      /Then, in this session, the agent runs prepare-for-signature[^\n]*gates\.human_approval is "signature"[^\n]*exactly one sign-intent command[^\n]*authorize-by-signature by the full path that command writes:\n[^\n]*prepare-for-signature --repo/u,
    );
    assert.doesNotMatch(res.reason, /emit-signature-digest/u);
    assert.doesNotMatch(res.reason, /<intent-sha256-from-emit-signature-digest>/u);
    assert.doesNotMatch(res.reason, /<proof-path-from-sign-intent>/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Antigravity signature continuation names the configured mode inside the one-command sentence (slice A2-c3)", () => {
  const root = readyLifecycleFixture("signature");
  try {
    const res = decision(run({
      toolCall: {
        name: "replace_file_content",
        args: { TargetFile: join(root, "pipeline.user.yaml"), TargetContent: "signature", ReplacementContent: "chat" },
      },
    }, root));
    assert.equal(res.decision, "deny");
    assert.match(
      res.reason,
      /Then, in this session, the agent runs prepare-for-signature[^\n]*gates\.human_approval is "signature"[^\n]*exactly one sign-intent command[^\n]*authorize-by-signature by the full path that command writes:\n[^\n]*prepare-for-signature --repo/u,
      "the one-command continuation must name the configured approval mode",
    );
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// PO decision 2026-10-23 (row 29): the signed-override route for pipeline.user.yaml must not become
// an admission. Without an armed capability an agent widening (signature -> chat) is still denied
// and nothing is written; the route only names the human ceremony that could authorize it.
check("Antigravity GS-1 widening of pipeline.user.yaml stays denied without an armed capability (k92 negative control)", () => {
  const root = readyLifecycleFixture("signature");
  try {
    const sourcePath = join(root, "pipeline.user.yaml");
    const before = readFileSync(sourcePath, "utf8");
    assert.match(before, /push_approval: "signature"/u);
    const res = decision(run({
      toolCall: {
        name: "replace_file_content",
        args: { TargetFile: sourcePath, TargetContent: 'push_approval: "signature"', ReplacementContent: 'push_approval: "chat"' },
      },
    }, root));
    assert.equal(res.decision, "deny", "a widening without a capability must not be admitted");
    assert.match(res.reason, /guard-gate-strength|Rule ID: GS-1\b/);
    // Slice A2-c4 (PO decision 2026-10-27): the former authorize-by-signature command line is now
    // reached through the single prepare-for-signature command; the guidance still says the repair
    // is a human signature (exactly one sign-intent command for the person), not an agent action.
    assert.match(res.reason, /prepare-for-signature --repo/u, "the repair is a human signature, not an agent action");
    assert.match(res.reason, /exactly one sign-intent command/u, "the person receives one signing command");
    assert.doesNotMatch(res.reason, /emit-signature-digest|<proof-path-from-sign-intent>|<external-proof\.json>/u,
      "no former four-step text or proof placeholder");
    assert.equal(readFileSync(sourcePath, "utf8"), before, "the denied edit left pipeline.user.yaml untouched");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Antigravity pretool guard blocks agent self-approval for approve-push", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "run_command",
      args: { CommandLine: "node plugins/pipeline-core/scripts/pipeline-state.mjs approve-push --by 'Agent' --remote origin --destination refs/heads/main" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /'approve-push' is an explicit Human\/PO decision/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard admits approve-push when external cryptographic --proof is provided", () => {
  const root = mkdtempSync(join(tmpdir(), "agy-pretool-bare-"));
  const res = decision(run({
    toolCall: {
      name: "run_command",
      args: { CommandLine: "node plugins/pipeline-core/scripts/pipeline-state.mjs approve-push --by 'PO' --remote origin --destination refs/heads/main --proof evidence/proof-1.json --proof-request evidence/req-1.json --proof-authority evidence/auth-1.json" },
    },
  }, root));

  assert.equal(res.decision, "allow");
  rmSync(root, { recursive: true, force: true });
});

// K153 / G9 (a): the shared lifecycle admission already lets the agent run `approve-plan` on the proof-bearing
// `--design-approval-request` route (the PO signs the request out of band; pipeline-state.mjs verifies the proof, the bound
// commit/tree/intent and the policy). Antigravity must reach the same decision by delegating to that admission, and must keep
// refusing every other spelling. Each case mirrors a real-harness absolute script path plus a repository-relative request.
function designApprovalFixture() {
  const root = readyLifecycleFixture("signature");
  const digest = "a".repeat(64);
  const requestPath = `scratch/design-approval-request-${digest}.json`;
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, requestPath), "{}\n");
  const cli = realpathSync(join(pluginRoot, "scripts", "pipeline-state.mjs"));
  const prefix = ["node", cli].map((value) => JSON.stringify(value)).join(" ");
  return { root, requestPath, prefix, digest };
}

check("Antigravity admits approve-plan on the proof-bearing design-approval-request route (K153 G9a)", () => {
  const { root, requestPath, prefix } = designApprovalFixture();
  try {
    for (const command of [
      `${prefix} approve-plan --design-approval-request ${requestPath}`,
      `${prefix} approve-plan --by 'PO' --design-approval-request ${requestPath}`,
    ]) {
      const res = decision(run({ toolCall: { name: "run_command", args: { CommandLine: command } } }, root));
      assert.equal(res.decision, "allow", `${command}: ${JSON.stringify(res)}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Antigravity still refuses approve-plan without a proof-bearing request or with an unsanctioned spelling (K153 G9a)", () => {
  const { root, requestPath, prefix, digest } = designApprovalFixture();
  try {
    writeFileSync(join(root, `scratch/design-approval-request-${"b".repeat(64)}.json`), "{}\n");
    mkdirSync(join(root, "reviews"), { recursive: true });
    writeFileSync(join(root, `reviews/design-approval-request-${digest}.json`), "{}\n");
    writeFileSync(join(root, "pipeline-state.mjs"), "// foreign script\n");
    for (const command of [
      `${prefix} approve-plan --by 'Agent'`,
      `${prefix} approve-plan`,
      `${prefix} approve-plan --design-approval-request scratch/design-approval-request-${"c".repeat(64)}.json`,
      `${prefix} approve-plan --design-approval-request reviews/design-approval-request-${digest}.json`,
      `${prefix} approve-plan --design-approval-request=${requestPath}`,
      `${prefix} approve-plan --design-approval-request ${requestPath} --design-approval-request ${requestPath}`,
      `${prefix} approve-plan --design-approval-request ${requestPath} --root /elsewhere`,
      `node ${JSON.stringify(join(root, "pipeline-state.mjs"))} approve-plan --design-approval-request ${requestPath}`,
    ]) {
      const res = decision(run({ toolCall: { name: "run_command", args: { CommandLine: command } } }, root));
      assert.equal(res.decision, "deny", `${command}: ${JSON.stringify(res)}`);
      assert.match(res.reason, /'approve-plan' is an explicit Human\/PO decision/u, command);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// 17 (runner neutrality): the shared admission has three proof-bearing approve-plan transports; Antigravity knew one and refused the other two as
// "self-approval". It now reaches the catalogue's decision for all three, and a bare --by (the agent approving itself) stays refused.
check("17 Antigravity admits the design-workflow request and the bootstrap acknowledgement receipt as proof-bearing approve-plan routes", () => {
  const { root, prefix, digest } = designApprovalFixture();
  try {
    const workflowRequest = `scratch/design-workflow-approval-request-${digest}.json`;
    const receipt = `scratch/bootstrap-plan-acknowledgement-receipt-${digest}.json`;
    const miniRequest = `scratch/mini-plan-approval-request-${digest}.json`;
    writeFileSync(join(root, workflowRequest), "{}\n");
    writeFileSync(join(root, receipt), "{}\n");
    writeFileSync(join(root, miniRequest), "{}\n");
    for (const command of [
      `${prefix} approve-plan --by 'PO' --design-workflow-approval-request ${workflowRequest}`,
      `${prefix} approve-plan --bootstrap-acknowledgement-receipt ${receipt}`,
      `${prefix} approve-plan --mini-plan-approval-request ${miniRequest}`,
    ]) {
      const res = decision(run({ toolCall: { name: "run_command", args: { CommandLine: command } } }, root));
      assert.equal(res.decision, "allow", `${command}: ${JSON.stringify(res)}`);
    }
    for (const command of [
      `${prefix} approve-plan --by 'Agent'`,
      `${prefix} approve-plan --by 'Agent' --design-workflow-approval-request scratch/design-workflow-approval-request-${"d".repeat(64)}.json`,
      `${prefix} approve-plan --by 'Agent' --design-workflow-approval-request ${workflowRequest} --extra`,
      `${prefix} approve-plan --bootstrap-acknowledgement-receipt reviews/bootstrap-plan-acknowledgement-receipt-${digest}.json`,
      `${prefix} approve-plan --mini-plan-approval-request reviews/mini-plan-approval-request-${digest}.json`,
      `${prefix} approve-plan --by 'Agent' --mini-plan-approval-request ${miniRequest}`,
    ]) {
      const res = decision(run({ toolCall: { name: "run_command", args: { CommandLine: command } } }, root));
      assert.equal(res.decision, "deny", `${command}: ${JSON.stringify(res)}`);
      assert.match(res.reason, /'approve-plan' is an explicit Human\/PO decision/u, command);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C66 WP-12 / greenfield F37b: an approve-plan whose argv names a request, receipt or proof flag but fails the closed argv check (an invented flag such
// as --design-approval-proof, a repeated flag, a foreign script, an unrecognised request path, a `=` spelling) is the agent trying to use the proof
// route, not a self-approval attempt. Its refusal names the real cause and the one repair, the nextAction argv that `pipeline-state.mjs inspect`
// prints. A genuine self-approval (a bare approve-plan, an agent-supplied `--by` and nothing proof-shaped) keeps its refusal text.
check("WP-12 F37b: a closed-argv failure on a proof-shaped approve-plan names the extra or unknown flag and the inspect nextAction, not self-approval", () => {
  const { root, requestPath, prefix, digest } = designApprovalFixture();
  try {
    writeFileSync(join(root, "pipeline-state.mjs"), "// foreign script\n");
    const miniRequest = `scratch/mini-plan-approval-request-${digest}.json`;
    writeFileSync(join(root, miniRequest), "{}\n");
    for (const command of [
      `${prefix} approve-plan --by 'Agent' --mini-plan-approval-request ${miniRequest}`,
      `${prefix} approve-plan --design-approval-request ${requestPath} --design-approval-proof scratch/design-approval-proof-${digest}.json`,
      `${prefix} approve-plan --design-approval-proof scratch/design-approval-proof-${digest}.json --design-approval-request ${requestPath}`,
      `${prefix} approve-plan --by 'Agent' --design-approval-proof scratch/design-approval-proof-${digest}.json`,
      `${prefix} approve-plan --design-approval-proof scratch/design-approval-proof-${digest}.json`,
      `${prefix} approve-plan --design-approval-request=${requestPath}`,
      `${prefix} approve-plan --design-approval-request ${requestPath} --design-approval-request ${requestPath}`,
      `${prefix} approve-plan --design-approval-request ${requestPath} --root /elsewhere`,
      `node ${JSON.stringify(join(root, "pipeline-state.mjs"))} approve-plan --design-approval-request ${requestPath}`,
    ]) {
      const res = decision(run({ toolCall: { name: "run_command", args: { CommandLine: command } } }, root));
      assert.equal(res.decision, "deny", `${command}: ${JSON.stringify(res)}`);
      assert.match(res.reason, /extra or unknown flag/u, command);
      assert.match(res.reason, /run exactly the nextAction argv that `pipeline-state\.mjs inspect` prints/u, command);
      assert.doesNotMatch(res.reason, /Agent self-approval prohibited/u, command);
      assert.match(res.reason, /'approve-plan' is an explicit Human\/PO decision/u, `${command}: the Human/PO sentence stays`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("WP-12 F37b: a genuine self-approval attempt (an agent-supplied --by, a bare approve-plan, nothing proof-shaped) keeps the self-approval refusal", () => {
  const { root, prefix } = designApprovalFixture();
  try {
    for (const command of [
      `${prefix} approve-plan --by 'Agent'`,
      `${prefix} approve-plan --by 'PO chat acknowledgement' --note x`,
      `${prefix} approve-plan`,
    ]) {
      const res = decision(run({ toolCall: { name: "run_command", args: { CommandLine: command } } }, root));
      assert.equal(res.decision, "deny", `${command}: ${JSON.stringify(res)}`);
      assert.match(res.reason, /Agent self-approval prohibited/u, command);
      assert.doesNotMatch(res.reason, /extra or unknown flag/u, command);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("17 Antigravity gives the cold lifecycle readback room inside the manifest's own hook timeout", () => {
  const source = readFileSync(join(pluginRoot, "hooks", "antigravity-pretool-guard.mjs"), "utf8");
  const budget = Number(/const HOOK_BUDGET_MS = ([\d_]+);/u.exec(source)?.[1]?.replaceAll("_", ""));
  const manifest = JSON.parse(readFileSync(join(pluginRoot, "hooks.json"), "utf8"));
  const guardEntry = manifest["pipeline-core"].PreToolUse.flatMap((entry) => entry.hooks).find((hook) => /antigravity-pretool-guard\.mjs/u.test(hook.command));
  assert.ok(Number.isFinite(budget) && guardEntry, "the budget and the manifest entry are readable");
  assert.ok(budget < guardEntry.timeout * 1000, `the adapter budget ${budget} ms must stay under the host's ${guardEntry.timeout} s timeout, or the host kills the hook before it can deny`);
  assert.match(source, /LIFECYCLE_GUARD_BUDGET = Object\.freeze\(\{\s*capMs: Math\.floor\(HOOK_BUDGET_MS \/ 2\)/u, "the lifecycle share is derived from the budget");
  assert.ok(Math.floor(budget / 2) >= 10_000, "a cold lifecycle readback (about ten seconds) fits in its share");
  assert.match(source, /"guard-push\.mjs": \{ capMs: 30_000/u, "the push guard has its own larger share");
});

check("17 Antigravity containment ignores node -e text inside a quoted argument but not a quoted flag", () => {
  const root = readyLifecycleFixture("signature");
  try {
    for (const command of ['echo "node -e is blocked"', "echo 'python -c is blocked'"]) {
      const res = decision(run({ toolCall: { name: "run_command", args: { CommandLine: command } } }, root));
      assert.equal(res.decision, "allow", `${command}: ${JSON.stringify(res)}`);
    }
    for (const command of ["node -e \"console.log(1)\"", "node '-e' 'console.log(1)'", 'node "-p" "1"', "bash -c 'echo hi'", "bash --login -c 'echo hi'"]) {
      const res = decision(run({ toolCall: { name: "run_command", args: { CommandLine: command } } }, root));
      assert.equal(res.decision, "deny", `${command}: ${JSON.stringify(res)}`);
      assert.match(res.reason, /Inline code execution/u, command);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// AC-262 (signing parity): the same "who acts next" sentences Codex prints, from the one shared source.
check("AC-262: Antigravity author-repair denial names who acts next next to the unchanged route", () => {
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
    const res = decision(run({
      toolCall: {
        name: "replace_file_content",
        args: { TargetFile: join(sourceRoot, "lib", "repair.mjs"), TargetContent: "false", ReplacementContent: "true" },
      },
    }, root));
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /Pipeline Author Repair is available/u);
    assert.match(res.reason, /Who acts next: the agent has prepared this request and runs every preparation step itself; only the person's confirmation is theirs\./u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// The planner-driven external-operator-required status cannot be produced by a real hook run in a
// fixture, so this pins the adapter source: the sentence precedes the unchanged JSON route in both branches.
check("AC-262: Antigravity external-operator-required routes print who acts next before the unchanged JSON", () => {
  const source = readFileSync(adapter, "utf8");
  // QG-04 restated (C108): WHO_ACTS_NEXT_EXTERNAL_OPERATOR is now lazy-imported from ../lib/guard/po-commands.mjs inside the denial branch so read-only calls never load 442 transitive modules; it still comes from the single shared source.
  assert.match(source, /WHO_ACTS_NEXT_EXTERNAL_OPERATOR[\s\S]{0,400}?import\("\.\.\/lib\/guard\/po-commands\.mjs"\)/u);
  const printed = source.match(/\.\.\.\((?:planned\.status === "external-operator-required"|hostBoundary) \? \[WHO_ACTS_NEXT_EXTERNAL_OPERATOR\] : \[\]\),\n\s*"Guard recovery route:",/gu) ?? [];
  assert.equal(printed.length, 2, "both external-operator-required branches must print the sentence immediately before the route");
});

check("Antigravity honors the explicit global chat attribution route for plan and push approval", () => {
  const root = readyLifecycleFixture("chat");
  try {
    // The consumer fixture has no local CLI. Use the adapter's physical
    // installed script so this tests the sanctioned global-chat route.
    const pipelineStateCli = realpathSync(join(pluginRoot, "scripts", "pipeline-state.mjs"));
    const commandPrefix = ["node", pipelineStateCli].map((value) => JSON.stringify(value)).join(" ");
    for (const command of [
      `${commandPrefix} approve-plan --by 'PO chat acknowledgement'`,
      `${commandPrefix} approve-push --by 'PO chat acknowledgement' --remote origin --destination refs/heads/main`,
    ]) {
      const res = decision(run({
        toolCall: { name: "run_command", args: { CommandLine: command } },
      }, root));
      assert.equal(res.decision, "allow", `${command}: ${JSON.stringify(res)}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Antigravity keeps legacy action-local chat approval terminal-gated", () => {
  const root = fixture();
  try {
    writeFileSync(join(root, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\ngates:\n  push_approval: "chat"\n');
    const res = decision(run({
      toolCall: {
        name: "run_command",
        args: { CommandLine: "node plugins/pipeline-core/scripts/pipeline-state.mjs approve-push --by 'PO' --remote origin --destination refs/heads/main" },
      },
    }, root));
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /Agent self-approval prohibited/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// 3. Restored Antigravity Hardening Layer (ADR-0014 read-only Critic contract)

check("Antigravity pretool guard blocks a critic subagent defined with write tools enabled", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "define_subagent",
      args: { name: "critic-reviewer", enable_write_tools: true },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /enable_write_tools: false/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard allows a non-critic subagent defined with write tools enabled (neighbour case)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "define_subagent",
      args: { name: "goldfish-implementor", enable_write_tools: true },
    },
  }, root));

  assert.equal(res.decision, "allow");
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard allows a critic subagent correctly defined with enable_write_tools: false", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "define_subagent",
      args: { name: "critic-reviewer", enable_write_tools: false },
    },
  }, root));

  assert.equal(res.decision, "allow");
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks a critic dispatch prompt carrying prose (Contamination Rule)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "invoke_subagent",
      args: {
        Subagents: [
          {
            TypeName: "critic",
            Role: "Critic",
            Prompt: "Please examine this file and review it.",
          },
        ],
      },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Contamination Rule/);
  rmSync(root, { recursive: true, force: true });
});

// Fixture: a minimal but guard-dispatch-compliant Critic briefing (paths + the ruleset-sha
// and model tokens dispatch-policy.mjs requires of every critic-type dispatch) that also names
// the canonical CLAUDE.md-mandated template path -- used to prove the D2 collision at the
// decision level (deny pre-fix, allow post-fix) rather than only at the reason-text level.
const CRITIC_TEMPLATE_PATH_FIXTURE_PROMPT = [
  "templates/prompts/critic-review.md",
  "specs/feat-1/prd.md",
  "docs/adr/0014-critic-contract.md",
  "ruleset-sha: b6e2db657d078f023773853e8571a941bb29c2a5",
  "model: sonnet",
  "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
].join("\n");

const ROOT_CRITIC_TEMPLATE = readFileSync(join(pluginRoot, "..", "..", "templates", "prompts", "critic-review.md"), "utf8");
const VENDORED_CRITIC_TEMPLATE = readFileSync(join(pluginRoot, "templates", "prompts", "critic-review.md"), "utf8");
const AGY_ENVELOPE_START = "<!-- AGY-CRITIC-PROMPT-ENVELOPE:START -->";
const AGY_ENVELOPE_END = "<!-- AGY-CRITIC-PROMPT-ENVELOPE:END -->";
const agyEnvelopeRegion = ROOT_CRITIC_TEMPLATE.split(AGY_ENVELOPE_START)[1]?.split(AGY_ENVELOPE_END)[0];
assert.ok(agyEnvelopeRegion, "canonical Critic template must carry an Antigravity Prompt envelope");
const AGY_ENVELOPE = agyEnvelopeRegion.split("```text")[1]?.split("```")[0]?.trim();
assert.ok(AGY_ENVELOPE, "canonical Critic template envelope must contain a text code block");
const RENDERED_AGY_CRITIC_ENVELOPE = AGY_ENVELOPE
  .replace("{{SPEC_PATH}}", "specs/feat-1/prd.md")
  .replace("{{COMMIT_SHA}}", "0123456789abcdef0123456789abcdef01234567")
  .replace("{{GUARDRAIL_PATH}}", "guardrails/security.md")
  .replace("{{EVIDENCE_PATH}}", "evidence/verify-latest.json")
  .replace("{{TRIGGER_ROW}}", "T1")
  .replace("{{RULESET_SHA}}", "b6e2db657d078f023773853e8571a941bb29c2a5")
  .replace("{{MODEL}}", "gemini-3.7")
  // C29e T5: the rendered envelope of one split part, so the admission below covers the scope-marker row.
  .replace("{{SCOPE_MARKER}}", "scope:group-1")
  // C72 W4-G3: the envelope gained a `shared-path` row (a code directory that several parts of a split review touch); a neutral value renders it, so the assertions below run on a rendered template.
  .replace("{{SHARED_PATH}}", "plugins/pipeline-core/lib");

check("Antigravity Critic template carries a guard-admissible native envelope", () => {
  assert.equal(ROOT_CRITIC_TEMPLATE, VENDORED_CRITIC_TEMPLATE);
  assert.match(ROOT_CRITIC_TEMPLATE, /Antigravity native dispatch has a deliberately different carrier/);
  assert.ok(RENDERED_AGY_CRITIC_ENVELOPE.startsWith("templates/prompts/critic-review.md\n"));
  assert.match(RENDERED_AGY_CRITIC_ENVELOPE, /^\s*scope-marker: scope:group-1$/mu, "the rendered split-part envelope carries its scope-marker row");
  assert.doesNotMatch(RENDERED_AGY_CRITIC_ENVELOPE, /\{\{/u, "every placeholder is rendered");
  assert.doesNotMatch(RENDERED_AGY_CRITIC_ENVELOPE, /(?<![\w-])(you are|please|examine|look at|review)\b/i);
});

check("Antigravity pretool guard admits the actual rendered Critic envelope", () => {
  const root = nativeFixture();
  const nativeSubagents = [{ TypeName: "critic", Role: "Critic", Prompt: RENDERED_AGY_CRITIC_ENVELOPE }];
  prepareNative(root, nativeSubagents);
  const res = decision(run({
    tool_use_id: "agy-rendered-critic-envelope",
    toolCall: {
      name: "invoke_subagent",
      args: {
        model: AGY_TOOL_LAYER_MODEL,
        Subagents: nativeSubagents,
      },
    },
  }, root));

  assert.equal(res.decision, "allow");
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard still rejects copying the full canonical Critic body into Prompt", () => {
  const root = fixture();
  const bodyStart = ROOT_CRITIC_TEMPLATE.indexOf("You are the **Critic**");
  assert.ok(bodyStart > 0, "canonical Critic body marker must remain present");
  const res = decision(run({
    toolCall: {
      name: "invoke_subagent",
      args: {
        Subagents: [{ TypeName: "critic", Role: "Critic", Prompt: ROOT_CRITIC_TEMPLATE.slice(bodyStart) }],
      },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Contamination Rule/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard does not treat a paths-only critic dispatch as prose (neighbour case)", () => {
  const root = nativeFixture();
  const nativeSubagents = [
    {
      TypeName: "critic",
      Role: "Critic",
      Prompt: [
        "specs/feat-1/prd.md",
        "docs/adr/0014-critic-contract.md",
        "ruleset-sha: b6e2db657d078f023773853e8571a941bb29c2a5",
        "model: sonnet",
        "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
      ].join("\n"),
    },
  ];
  prepareNative(root, nativeSubagents);
  const res = decision(run({
    tool_use_id: "agy-paths-only-critic-envelope",
    toolCall: {
      name: "invoke_subagent",
      args: {
        model: AGY_TOOL_LAYER_MODEL,
        Subagents: nativeSubagents,
      },
    },
  }, root));

  assert.equal(res.decision, "allow");
  rmSync(root, { recursive: true, force: true });
});

// C68 D9 (A5): the write-free browser-verifier on Antigravity. The runner's own `browser` subagent stays refused as no Pipeline role (the 2026-11-27 greenfield),
// the refusal names the routed role, and a prepared bare `browser-verifier` entry (Model: the configured `read` tier) is admitted; a declared product write is refused.
const BROWSER_VERIFIER_PROMPT = (scope = "evidence/browser-verify-report.md") => ["Browser check of the built product. Paths only.", "- Product entry: index.html", "- Spec: specs/feat-1/spec.md",
  "- Report path: evidence/browser-verify-report.md", `- Write scope: ${scope}`, "- Model/effort for this run: claude-sonnet-5 / medium"].join("\n");
check("Antigravity pretool guard admits a prepared browser-verifier, refuses the runner's `browser` subagent naming the routed role, and refuses a declared product write", () => {
  const root = nativeFixture();
  const nativeSubagents = [{ TypeName: "browser-verifier", Role: "Browser Verifier", Prompt: BROWSER_VERIFIER_PROMPT() }];
  prepareNative(root, nativeSubagents);
  const admitted = decision(run({ tool_use_id: "agy-browser-verifier", toolCall: { name: "invoke_subagent", args: { model: AGY_TOOL_LAYER_MODEL, Subagents: nativeSubagents } } }, root));
  assert.equal(admitted.decision, "allow", admitted.reason);
  const browser = decision(run({ toolCall: { name: "invoke_subagent", args: { model: AGY_TOOL_LAYER_MODEL, Subagents: [{ TypeName: "browser", Role: "Browser", Prompt: BROWSER_VERIFIER_PROMPT(), Model: "flash" }] } } }, root));
  assert.equal(browser.decision, "deny");
  assert.match(browser.reason, /DISPATCH-WRITE-CARRIER-REQUIRED/u);
  assert.match(browser.reason, /browser-verifier/u);
  const product = decision(run({ toolCall: { name: "invoke_subagent", args: { model: AGY_TOOL_LAYER_MODEL, Subagents: [{ TypeName: "browser-verifier", Role: "Browser Verifier", Prompt: BROWSER_VERIFIER_PROMPT("src/app.js"), Model: "flash" }] } } }, root));
  assert.equal(product.decision, "deny");
  assert.match(product.reason, /DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE/u);
  rmSync(root, { recursive: true, force: true });
});

// C66 WP-12 (S4 change C, Antigravity half; AC-175): a prompt that is not the prepared one stays refused exactly as before, and the refusal now says
// which digest it expected, where the two prompts first differ and how to prepare again, so a retyped commit id costs seconds. The hook can only
// allow or deny (this adapter emits no replacement input; whether the HOST would honour one is not established without a live host), so a pointer
// prompt is not expanded for this carrier: it is a prompt that differs, and is refused.
const HINT_PROMPT = [
  "specs/feat-1/prd.md",
  "docs/adr/0014-critic-contract.md",
  "ruleset-sha: b6e2db657d078f023773853e8571a941bb29c2a5",
  "model: sonnet",
  "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
].join("\n");
const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");
const criticCall = (Prompt) => ({
  tool_use_id: "agy-prompt-hint",
  toolCall: { name: "invoke_subagent", args: { model: AGY_TOOL_LAYER_MODEL, Subagents: [{ TypeName: "critic", Role: "Critic", Prompt }] } },
});

check("WP-12: a retyped prompt is refused with the digest it expected, the first differing character and the prepare command; the prepared call is still admitted afterwards", () => {
  const root = nativeFixture();
  try {
    prepareNative(root, [{ TypeName: "critic", Role: "Critic", Prompt: HINT_PROMPT }]);
    const retyped = HINT_PROMPT.replace("b6e2db657d078f023773853e8571a941bb29c2a5", "b6e2db657d078f023773853e8571a941bb29c2a4");
    const offset = [...HINT_PROMPT].findIndex((character, index) => character !== retyped[index]);
    const res = decision(run(criticCall(retyped), root));
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /AGY-NATIVE-ARTIFACT-MISSING/u, "the admission code is unchanged");
    assert.ok(res.reason.includes(sha256Hex(HINT_PROMPT)), "names the digest of the prepared prompt");
    assert.ok(res.reason.includes(sha256Hex(retyped)), "names the digest of the prompt it received");
    assert.match(res.reason, new RegExp(`first differ at character ${offset}\\b`, "u"));
    assert.match(res.reason, /antigravity-native-dispatch-prepare\.mjs/u, "names the prepare command");
    assert.match(res.reason, /promptFile/u, "names the route that retypes nothing");
    const exact = decision(run(criticCall(HINT_PROMPT), root));
    assert.equal(exact.decision, "allow", `a refused prompt consumes nothing: ${JSON.stringify(exact)}`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("WP-12: a pointer prompt, a prompt for an unprepared child and a prompt for another role never get the digest hint and stay refused", () => {
  const root = nativeFixture();
  try {
    prepareNative(root, [{ TypeName: "critic", Role: "Critic", Prompt: HINT_PROMPT }]);
    const pointer = decision(run(criticCall(`pipeline-briefing-file: scratch/briefing.md sha256:${sha256Hex(HINT_PROMPT)}`), root));
    assert.equal(pointer.decision, "deny", "a pointer is not expanded on this carrier");
    const other = decision(run({ ...criticCall(HINT_PROMPT), toolCall: { name: "invoke_subagent", args: { model: AGY_TOOL_LAYER_MODEL, Subagents: [{ TypeName: "critic", Role: "Another Critic", Prompt: HINT_PROMPT.replace("sonnet", "opus") }] } } }, root));
    assert.equal(other.decision, "deny");
    assert.doesNotMatch(other.reason, /first differ at character/u, "a different Role is a different child, not a retyped prompt");
    const fresh = nativeFixture();
    try {
      const none = decision(run(criticCall(HINT_PROMPT), fresh));
      assert.equal(none.decision, "deny", "nothing prepared");
      assert.doesNotMatch(none.reason, /first differ at character/u, "no prepared artifact, no hint");
    } finally { rmSync(fresh, { recursive: true, force: true }); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Antigravity pretool guard allows a Critic dispatch naming the canonical templates/prompts/critic-review.md path (D2)", () => {
  const root = nativeFixture();
  const nativeSubagents = [{ TypeName: "critic", Role: "Critic", Prompt: CRITIC_TEMPLATE_PATH_FIXTURE_PROMPT }];
  prepareNative(root, nativeSubagents);
  const res = decision(run({
    tool_use_id: "agy-canonical-critic-envelope",
    toolCall: {
      name: "invoke_subagent",
      args: {
        model: AGY_TOOL_LAYER_MODEL,
        Subagents: nativeSubagents,
      },
    },
  }, root));

  assert.equal(res.decision, "allow");
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard still blocks genuine prose 'please review the code' after the D2 regex tightening", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "invoke_subagent",
      args: {
        Subagents: [
          {
            TypeName: "critic",
            Role: "Critic",
            Prompt: "please review the code",
          },
        ],
      },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Contamination Rule/);
  rmSync(root, { recursive: true, force: true });
});

// F1: the D2 regex tightening over-corrected -- it also stopped matching a trigger word
// preceded by markdown emphasis or a quote. These prompts carry a ruleset-sha and a model
// token (dispatch-policy.mjs's own, separate requirements for a critic-type dispatch) so that
// the ONLY thing that can produce a denial is the local Contamination Rule regex under test --
// pre-fix these are wrongly ALLOWED (the actual F1 bug); post-fix they must be DENIED with a
// Contamination Rule reason.
const F1_RULESET_AND_MODEL = [
  "ruleset-sha: b6e2db657d078f023773853e8571a941bb29c2a5",
  "model: sonnet",
].join("\n");

check("Antigravity pretool guard blocks a critic prompt with the trigger word inside markdown bold emphasis (F1)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "invoke_subagent",
      args: {
        Subagents: [
          {
            TypeName: "critic",
            Role: "Critic",
            Prompt: `- **review** the tests\n${F1_RULESET_AND_MODEL}`,
          },
        ],
      },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Contamination Rule/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks a critic prompt with the trigger word inside quotes (F1)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "invoke_subagent",
      args: {
        Subagents: [
          {
            TypeName: "critic",
            Role: "Critic",
            Prompt: `"Review the diff."\n${F1_RULESET_AND_MODEL}`,
          },
        ],
      },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Contamination Rule/);
  rmSync(root, { recursive: true, force: true });
});

// 4. Multi-subagent envelope inspection (D3)

check("Antigravity pretool guard blocks a critic dispatch carrying prose at index 1 of a multi-subagent envelope (D3)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "invoke_subagent",
      args: {
        Subagents: [
          { TypeName: "goldfish", Role: "Goldfish Implementor", Prompt: "some other subagent, not the critic" },
          { TypeName: "critic", Role: "Critic", Prompt: "Please examine this file and review it." },
        ],
      },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Contamination Rule/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard allows a multi-subagent envelope when the critic entry (index 1) carries a clean paths-only prompt (D3 neighbour case)", () => {
  const root = nativeFixture();
  const nativeSubagents = [
    // G20-43: the Critic inherits the session model, so it passes no Model (was Model "pro").
    { TypeName: "pipeline-core:critic", Role: "Critic", Prompt: CRITIC_TEMPLATE_PATH_FIXTURE_PROMPT },
    { TypeName: "pipeline-core:critic", Role: "Critic", Prompt: CRITIC_TEMPLATE_PATH_FIXTURE_PROMPT },
  ];
  prepareNative(root, nativeSubagents);
  const res = decision(run({
    tool_use_id: "agy-multi-critic-envelope",
    toolCall: {
      name: "invoke_subagent",
      args: {
        model: AGY_TOOL_LAYER_MODEL,
        Subagents: nativeSubagents,
      },
    },
  }, root));

  assert.equal(res.decision, "allow");
  rmSync(root, { recursive: true, force: true });
});

// F2: guard-dispatch.mjs (the SEPARATE nested guard spawned via canonicalPayload) previously
// only ever saw Subagents[0]'s shape, even after D3 fixed the LOCAL regex check to loop every
// entry. This prompt deliberately carries none of the LOCAL check's trigger words ("you are",
// "please", "examine", "look at", "review") -- so a denial here cannot come from the local
// regex (D3's own test already covers that path) -- but it does carry "pay attention to",
// which guard-dispatch.mjs's own contamination policy (dispatch-policy.mjs HUNT-LIST) flags
// independently of the local check. A ruleset-sha and model token are included so the only
// finding guard-dispatch.mjs can raise is HUNT-LIST, isolating the nested-guard coverage gap
// this test is about.
check("Antigravity pretool guard denies a multi-subagent envelope when guard-dispatch.mjs's own check (not the local regex) flags the critic entry at index 1 (F2)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "invoke_subagent",
      args: {
        Subagents: [
          { TypeName: "researcher", Role: "Researcher", Prompt: "irrelevant" },
          {
            TypeName: "critic",
            Role: "Critic",
            Prompt: [
              "specs/feat-1/prd.md",
              "ruleset-sha: b6e2db657d078f023773853e8571a941bb29c2a5",
              "model: sonnet",
              "Pay attention to the auth module changes in this diff.",
            ].join("\n"),
          },
        ],
      },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /guard-dispatch|BLOCKED/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline node -e execution (containment)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "run_command",
      args: { CommandLine: "node -e \"console.log(1)\"" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline python -c execution (containment)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: {
      name: "run_command",
      args: { CommandLine: "python -c \"print(1)\"" },
    },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard allows running a node script file, not inline code (neighbour case)", () => {
  const root = mkdtempSync(join(tmpdir(), "agy-pretool-bare-"));
  const res = decision(run({
    toolCall: {
      name: "run_command",
      args: { CommandLine: "node scratch/script.mjs" },
    },
  }, root));

  assert.equal(res.decision, "allow");
  rmSync(root, { recursive: true, force: true });
});

// AC-175C: the CLI transcript export cannot receive the host context on its argv, so the hook hands the context of THIS
// conversation to the one admitted export command, through a private single-use file under the git common dir.
const AGY_HANDOFF_CONVERSATION = "11111111-2222-4333-8444-555555555555";
const AGY_HANDOFF_OTHER = "11111111-2222-4333-8444-666666666666";
const recoveryScript = join(pluginRoot, "scripts", "runner-transcript-recovery.mjs");

function agyHandoffFixture() {
  const root = realpathSync(fixture());
  execFileSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
  const artifacts = join(root, "agy-home", "brain", AGY_HANDOFF_CONVERSATION);
  mkdirSync(join(artifacts, ".system_generated", "logs"), { recursive: true });
  const transcriptPath = join(artifacts, ".system_generated", "logs", "transcript.jsonl");
  writeFileSync(transcriptPath, "{}\n");
  const exportArgs = (overrides = {}) => {
    const { id = AGY_HANDOFF_CONVERSATION, exclude = id, session = id, runner = "antigravity", operation = "export" } = overrides;
    return [operation, "--root", root, "--runner", runner, "--exclude-session", exclude, "--session-id", session];
  };
  const commandFor = (args) => `node ${JSON.stringify(recoveryScript)} ${args.map((arg) => JSON.stringify(arg)).join(" ")}`;
  const hostEnvelope = (command) => ({
    conversationId: AGY_HANDOFF_CONVERSATION, artifactDirectoryPath: artifacts, transcriptPath,
    toolCall: { name: "run_command", args: { CommandLine: command, Cwd: root } },
  });
  const host = { conversationId: AGY_HANDOFF_CONVERSATION, artifactDirectoryPath: artifacts, transcriptPath, workspacePaths: [root] };
  const directory = () => exportLib.antigravityHostHandoffDirectory(root);
  const files = () => (existsSync(directory()) ? readdirSync(directory()) : []);
  return { root, exportArgs, commandFor, hostEnvelope, host, directory, files };
}

check("Antigravity pretool guard hands the host context of its own conversation to the admitted CLI export (AC-175C)", () => {
  const f = agyHandoffFixture();
  try {
    const args = f.exportArgs();
    const res = decision(run(f.hostEnvelope(f.commandFor(args)), f.root));
    assert.equal(res.decision, "allow");
    assert.deepEqual(f.files(), [`${AGY_HANDOFF_CONVERSATION}.json`]);
    const file = join(f.directory(), `${AGY_HANDOFF_CONVERSATION}.json`);
    assert.equal(lstatSync(file).mode & 0o777, 0o600);
    const consumed = exportLib.consumeAntigravityHostHandoff({ root: f.root, sessionId: AGY_HANDOFF_CONVERSATION, args });
    assert.equal(consumed.status, "consumed");
    assert.deepEqual(consumed.host, f.host);
    assert.deepEqual(f.files(), []);
    // The same command with any other argv is not served by the handoff the hook wrote for this one.
    run(f.hostEnvelope(f.commandFor(args)), f.root);
    assert.equal(exportLib.consumeAntigravityHostHandoff({ root: f.root, sessionId: AGY_HANDOFF_CONVERSATION, args: f.exportArgs({ exclude: AGY_HANDOFF_OTHER }) }).status, "invalid");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("Antigravity pretool guard writes no handoff for another conversation, another runner, another form or a denied call (AC-175C)", () => {
  const f = agyHandoffFixture();
  try {
    const cases = {
      "a foreign session id": f.exportArgs({ session: AGY_HANDOFF_OTHER, exclude: AGY_HANDOFF_OTHER }),
      "a foreign claimed session": f.exportArgs({ exclude: AGY_HANDOFF_OTHER }),
      "the codex runner": f.exportArgs({ runner: "codex" }),
      "the claude runner": f.exportArgs({ runner: "claude" }),
      "the list operation": f.exportArgs({ operation: "list" }).slice(0, 6),
      "an unadmitted extra flag": [...f.exportArgs(), "--host-context", "x"],
    };
    for (const [name, args] of Object.entries(cases)) {
      run(f.hostEnvelope(f.commandFor(args)), f.root);
      assert.deepEqual(f.files(), [], name);
    }
    // No hook-supplied conversation (the canonical envelope carries no host fields): nothing to hand over.
    const canonical = decision(run({ tool_name: "Bash", tool_input: { command: f.commandFor(f.exportArgs()) } }, f.root));
    assert.equal(canonical.decision, "allow");
    assert.deepEqual(f.files(), []);
    // A call the guard denies hands over nothing, even when it names the admitted export.
    const marker = join(f.root, ".git", "agent-pipeline", "run", `session-${AGY_HANDOFF_CONVERSATION}`, "requires-bootstrap.pending");
    mkdirSync(join(marker, ".."), { recursive: true });
    writeFileSync(marker, "pending\n");
    const denied = decision(run(f.hostEnvelope(f.commandFor(f.exportArgs())), f.root));
    assert.equal(denied.decision, "deny");
    assert.deepEqual(f.files(), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C73 S7b: the Antigravity adapter reaches the shared catalogue's verdict for the transcript audit verb and for `land-wave --dispatch`; the audit verb is not the
// export, so it hands over no host context (nothing is written to the handoff folder).
check("Antigravity pretool guard admits the transcript audit verb and land-wave --dispatch as their exact shapes and refuses each neighbour (C73 S7b)", () => {
  const f = agyHandoffFixture();
  try {
    const landWave = join(pluginRoot, "scripts", "land-wave.mjs");
    const digest = "a".repeat(64);
    const audit = (...tail) => f.commandFor(["audit", "--root", f.root, ...tail]);
    const wave = (verb, ...tail) => `node ${JSON.stringify(landWave)} ${verb} --root ${JSON.stringify(f.root)} ${tail.join(" ")}`;
    const manyIds = (count) => Array.from({ length: count }, (_, index) => `--dispatch C73-S${index}`).join(" ");
    const verdictOf = (command) => decision(run(f.hostEnvelope(command), f.root)).decision;
    for (const command of [audit(), audit("--runner", "antigravity", "--session", "s-1", "--from-line", "5", "--max-lines", "100"), wave("plan", "--dispatch C73-S7B"),
      wave("plan", manyIds(50)), wave("apply", "--dispatch C73-S7 --dispatch C73-R1", "--expect-sha256", digest)]) {
      assert.equal(verdictOf(command), "allow", command.slice(0, 200));
    }
    for (const command of [audit("--exclude-session", "x"), audit("--runner", "gemini"), audit("--session", "s-1", "--session", "s-2"), audit("--from-line", "5"),
      audit("--session", "s-1", "--max-lines", "501"), audit("--page-size", "5"), wave("plan", manyIds(51)), wave("plan", "--dispatch C73-S7 --dispatch C73-S7"),
      wave("plan", "--dispatch 'a b'"), wave("plan", "--dispatch C73-S7 --wave scratch/w.json"), wave("plan", "--dispatch C73-S7", "--expect-sha256", digest),
      wave("apply", "--dispatch C73-S7"), wave("plan", "--dispatch C73-S7 --allowed-path scratch/x")]) {
      assert.equal(verdictOf(command), "deny", command.slice(0, 200));
    }
    assert.deepEqual(f.files(), [], "the audit verb is not the export: no handoff is written");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C30E-BAR1 (first Antigravity greenfield report): the host's native read of the pipeline-start skill consumes the bootstrap barrier like the
// shell spellings do; a native read of any other file does not.
check("Antigravity pretool guard: a native read of the pipeline-start skill consumes the session bootstrap barrier (C30E-BAR1)", () => {
  const f = agyHandoffFixture();
  try {
    const marker = join(f.root, ".git", "agent-pipeline", "run", `session-${AGY_HANDOFF_CONVERSATION}`, "requires-bootstrap.pending");
    const skill = fileURLToPath(new URL("../skills/pipeline-start/SKILL.md", import.meta.url));
    const arm = () => { mkdirSync(join(marker, ".."), { recursive: true }); writeFileSync(marker, "pending\n"); };
    const nativeRead = (path) => run({ ...f.host, toolCall: { name: "read_file", args: { Path: path } } }, f.root);
    arm();
    assert.equal(decision(run(f.hostEnvelope("node verify.mjs"), f.root)).decision, "deny", "the armed barrier refuses a shell call");
    writeFileSync(join(f.root, "notes.txt"), "x\n");
    assert.equal(decision(nativeRead(join(f.root, "notes.txt"))).decision, "allow");
    assert.equal(existsSync(marker), true, "a native read of another file leaves the barrier armed");
    assert.equal(decision(nativeRead(skill)).decision, "allow");
    assert.equal(existsSync(marker), false, "a native read of the pipeline-start skill consumes the barrier");
    arm();
    nativeRead(`${skill}.other`);
    assert.equal(existsSync(marker), true, "a different file next to the skill does not consume it");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C68 S1 (b): in a REAL `git worktree add` checkout `.git` is a pointer file; the barrier the start hint armed lives under the Git common
// directory of the primary checkout, and the pretool guard must read and consume it from there.
check("Antigravity pretool guard: a Git worktree reads and consumes the session bootstrap barrier of the Git common directory (C68-S1 b)", () => {
  const f = agyHandoffFixture();
  const worktree = `${f.root}-worktree`;
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
    const git = (...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd: f.root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    git("commit", "--allow-empty", "-q", "-m", "base");
    git("worktree", "add", "-q", "--detach", worktree);
    assert.equal(lstatSync(join(worktree, ".git")).isFile(), true, "the fixture is a real worktree: .git is a pointer file");
    for (const name of [".claude", "project", ".agent-pipeline"]) cpSync(join(f.root, name), join(worktree, name), { recursive: true });
    const marker = join(f.root, ".git", "agent-pipeline", "run", `session-${AGY_HANDOFF_CONVERSATION}`, "requires-bootstrap.pending");
    mkdirSync(join(marker, ".."), { recursive: true });
    writeFileSync(marker, "pending\n");
    const host = { conversationId: AGY_HANDOFF_CONVERSATION, workspacePaths: [worktree] };
    const shell = decision(run({ ...host, toolCall: { name: "run_command", args: { CommandLine: "node verify.mjs", Cwd: worktree } } }, worktree));
    assert.equal(shell.decision, "deny", "the barrier armed in the common directory refuses a shell call from the worktree");
    assert.match(shell.reason, /Mandatory Session Bootstrap/u);
    const skill = fileURLToPath(new URL("../skills/pipeline-start/SKILL.md", import.meta.url));
    assert.equal(decision(run({ ...host, toolCall: { name: "read_file", args: { Path: skill } } }, worktree)).decision, "allow");
    assert.equal(existsSync(marker), false, "a native read of the pipeline-start skill consumes the barrier in the common directory");
    const after = decision(run({ ...host, toolCall: { name: "run_command", args: { CommandLine: "node verify.mjs", Cwd: worktree } } }, worktree));
    assert.doesNotMatch(after.reason ?? "", /Mandatory Session Bootstrap/u, "once consumed, the barrier no longer refuses");
  } finally {
    rmSync(f.root, { recursive: true, force: true });
    rmSync(worktree, { recursive: true, force: true });
  }
});

// AC-175D: a conversation that names another conversation's id in the export would be served that conversation's
// unconsumed handoff by the CLI, so the hook refuses such an export before it runs.
check("Antigravity pretool guard refuses an Antigravity export naming another conversation and leaves that conversation's handoff untouched (AC-175D)", () => {
  const f = agyHandoffFixture();
  try {
    mkdirSync(f.directory(), { recursive: true, mode: 0o700 });
    const foreignHandoff = join(f.directory(), `${AGY_HANDOFF_OTHER}.json`);
    writeFileSync(foreignHandoff, "{}", { mode: 0o600 });
    const foreign = {
      "a foreign session id": f.exportArgs({ session: AGY_HANDOFF_OTHER, exclude: AGY_HANDOFF_OTHER }),
      "a foreign claimed session": f.exportArgs({ exclude: AGY_HANDOFF_OTHER }),
      "a foreign requested session": f.exportArgs({ session: AGY_HANDOFF_OTHER }),
    };
    for (const [name, args] of Object.entries(foreign)) {
      const res = decision(run(f.hostEnvelope(f.commandFor(args)), f.root));
      assert.equal(res.decision, "deny", name);
      assert.match(res.reason, /AGY-EXPORT-FOREIGN-CONVERSATION/u, name);
      assert.match(res.reason, new RegExp(AGY_HANDOFF_CONVERSATION, "u"), `${name}: the refusal names the own conversation id to use`);
    }
    assert.equal(existsSync(foreignHandoff), true, "the other conversation's handoff is not touched");
    // Other runners and the own conversation are not affected.
    assert.equal(decision(run(f.hostEnvelope(f.commandFor(f.exportArgs({ runner: "codex", session: AGY_HANDOFF_OTHER, exclude: AGY_HANDOFF_OTHER }))), f.root)).decision, "allow");
    assert.equal(decision(run(f.hostEnvelope(f.commandFor(f.exportArgs())), f.root)).decision, "allow");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("Antigravity pretool guard clears stale handoffs on every shell call it admits (AC-175C)", () => {
  const f = agyHandoffFixture();
  try {
    mkdirSync(f.directory(), { recursive: true, mode: 0o700 });
    const stale = join(f.directory(), `${AGY_HANDOFF_OTHER}.json`);
    const live = join(f.directory(), `${AGY_HANDOFF_CONVERSATION}.json`);
    for (const path of [stale, live]) writeFileSync(path, "{}", { mode: 0o600 });
    const old = new Date(Date.now() - 10 * 60_000);
    utimesSync(stale, old, old);
    // An unrelated read-only call that the governed, not-yet-ready lane admits.
    const res = decision(run({ toolCall: { name: "run_command", args: { CommandLine: "git rev-parse HEAD", Cwd: f.root } } }, f.root));
    assert.equal(res.decision, "allow", res.reason);
    assert.deepEqual(f.files(), [`${AGY_HANDOFF_CONVERSATION}.json`]);  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("Antigravity start hint never creates .git before Git initialization", () => {
  const root = uninitializedTempRoot();
  // C20 G20-33: the optional hint is delivered once per session through a marker in the machine plane (<home>/.agent-pipeline/run).
  // Each run gets its own home, so a marker left by an earlier run for the fixed session id "fresh" cannot suppress the hint, and the
  // test never writes into the real home. The assertions are unchanged.
  const home = uninitializedTempRoot();
  try {
    const input = JSON.stringify({ invocationNum: 1, workspacePaths: [root], conversationId: "fresh" });
    const result = spawnSync(process.execPath, [startHint], { cwd: root, input, encoding: "utf8", timeout: 8_000, env: { ...process.env, HOME: home, USERPROFILE: home } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(root, ".git")), false, "the pre-init hint must not manufacture a Git control directory");
    assert.match(result.stdout, /Agent Pipeline is available as an optional project workflow/u);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});

// 5. Broadened inline-execution containment (D6)

check("Antigravity pretool guard blocks inline sh -c execution (containment, D6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "sh -c \"echo hi\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline bash -c execution (containment, D6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "bash -c \"echo hi\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline node --eval execution (containment, D6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "node --eval \"console.log(1)\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline node -p execution (containment, D6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "node -p \"1+1\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline node -pe execution (containment, D6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "node -pe \"1+1\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline env node -e execution (containment, already covered pre-D6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "env node -e \"console.log(1)\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

// F6: D6's `sh|bash` alternative matched a bare `-c` only, missing combined single-dash flag
// clusters ending in `c` and two shell names entirely.

check("Antigravity pretool guard blocks inline bash -lc execution (containment, F6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "bash -lc \"echo hi\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline sh -ec execution (containment, F6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "sh -ec \"echo hi\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline zsh -c execution (containment, F6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "zsh -c \"echo hi\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline dash -c execution (containment, F6)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "dash -c \"echo hi\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard allows a plain bash script invocation, not inline exec (neighbour case, F6)", () => {
  const root = mkdtempSync(join(tmpdir(), "agy-pretool-bare-"));
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "bash script.sh" } },
  }, root));

  assert.equal(res.decision, "allow");
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity scratch script inspection blocks Git indirection and keeps safe scripts usable", () => {
  // The fixture root lives under the working directory's own scratch/ (untracked, gitignored), which a fresh
  // clone or CI checkout does not have; create it so the case does not depend on a pre-existing directory.
  mkdirSync(join(process.cwd(), "scratch"), { recursive: true });
  const root = mkdtempSync(join(process.cwd(), "scratch/agy-report-hotfixes-20261003-script-check-"));
  const scratch = join(root, "scratch");
  mkdirSync(scratch, { recursive: true });
  writeFileSync(join(scratch, "unsafe.sh"), "#!/bin/sh\ngit reset --hard\n");
  writeFileSync(join(scratch, "safe.sh"), "#!/bin/sh\nprintf 'hello\\n'\n");
  mkdirSync(join(scratch, "nested"), { recursive: true });
  writeFileSync(join(scratch, "nested", "unsafe.sh"), "#!/bin/sh\ngit push --force\n");
  try {
    assert.equal(inspectScratchShellScript("bash scratch/unsafe.sh", root).status, "contains-git");
    assert.equal(inspectScratchShellScript("bash scratch/nested/unsafe.sh", root).status, "contains-git");
    assert.equal(inspectScratchShellScript("bash scratch/safe.sh", root).status, "safe-script");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

check("Antigravity pretool guard blocks inline bash --login -c execution, a flag before -c (containment, delta-4 F4)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "bash --login -c \"echo hi\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("Antigravity pretool guard blocks inline bash -o pipefail -c execution, an option+argument before -c (containment, delta-4 F4)", () => {
  const root = fixture();
  const res = decision(run({
    toolCall: { name: "run_command", args: { CommandLine: "bash -o pipefail -c \"echo hi\"" } },
  }, root));

  assert.equal(res.decision, "deny");
  assert.match(res.reason, /Inline code execution/);
  rmSync(root, { recursive: true, force: true });
});

check("lifecycle-not-ready denial does not advertise a human override ceremony", () => {
  const root = fixture();
  try {
    for (const target of ["notes.md", join(root, "absolute-notes.md")]) {
      const denied = decision(run({ toolCall: { name: "replace_file_content", args: { TargetFile: target, TargetContent: "", ReplacementContent: "x" } } }, root));
      assert.equal(denied.decision, "deny");
      assert.match(denied.reason, /GUARD-LIFECYCLE-NOT-READY/u);
      assert.match(denied.reason, /Technical repair is required before retrying/u);
      // C72b R2 (restated): Antigravity transports the fixed recovery guidance like Claude and Codex (codex-pretool-guard.test.mjs expects the same lines), so the
      // Re-run sentence and the one Exact form line reach it. This is guidance, not an override ceremony: the doesNotMatch below still forbids that.
      assert.match(denied.reason, /Re-run the typed project-onboarding-v3 (?:session )?inspection(?: with intent session)? and use only its returned nextAction\./u);
      assert.match(denied.reason, /Exact form: node <plugin-root>\/scripts\/project-onboarding-v3\.mjs inspect --root <project root> --intent session/u);
      assert.doesNotMatch(
        denied.reason,
        /Human override available|sign-intent|human-held Ed25519 key|authorize-by-signature|verify-audit/u,
      );
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// G20-47/G20-48/G20-49 (live Antigravity greenfield 2026-11-07): no native Goldfish could start, and no case walked the admit path.
// This one goes through the whole adapter with the host's own envelope: a real generated --runner antigravity item briefing, the
// bare TypeName, Model "flash", Workspace "branch", the args JSON-string-encoded as the host sends them, and the parent conversationId.
check("G20-48 an item-governed generated Antigravity Goldfish invoke_subagent is ADMITTED end to end (bare TypeName, encoded args)", () => {
  const root = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), "agy-pretool-generated-")));
  try {
    prepareApprovedItemCourseFixture({ root, calibrationExtra: { handover: "docs/state.md" } });
    recordConsentGiven({ rootDir: root });
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "scratch", "pkg.json"), JSON.stringify({
      id: "AGY-ITEM", item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", runner: "antigravity", modelId: "flash", modelWhy: "role default",
      check: "src/change.test.mjs", paths: ["src/change.mjs"], spec: "specs/unit/spec.md", title: "Fixture title", ac: "AC-1", goal: "Fixture goal text.",
      context: ["`src/change.mjs` -- the module."], targeted: ["`node --test src/change.test.mjs` (green)"], forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
    }));
    const built = runDispatchBriefing(["build", "--root", root, "--package", "scratch/pkg.json"], {
      observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "c".repeat(64) } } }),
      resolveBaseline: () => ({ status: "ready", entries: [] }),
      antigravityRoute: () => "flash",
    });
    assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
    const encoded = (value) => JSON.stringify(value);
    const res = decision(run({
      conversationId: "32f30ca6-8c1e-47dc-876e-00dec48d273d",
      toolCall: { name: "invoke_subagent", args: { TypeName: encoded("goldfish-implementor"), Role: encoded("Goldfish Implementor"),
        Model: encoded("flash"), Workspace: encoded("branch"), Prompt: encoded(built.text) } },
    }, root, { timeoutMs: 60_000 }));
    assert.notEqual(res.decision, "deny", String(res.reason).slice(0, 800));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C34-EL01: Antigravity pretool guard configures dedicated guard-dispatch budget and enforces Stage-0 >60-line limit", () => {
  const source = readFileSync(adapter, "utf8");
  assert.match(source, /"guard-dispatch\.mjs":\s*\{\s*capMs:\s*90_000,\s*reserveMs:\s*6_000\s*\}/u);
  const root = nativeFixture();
  try {
    mkdirSync(join(root, "project"), { recursive: true });
    mkdirSync(join(root, "specs", "feat-s0"), { recursive: true });
    writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0", planApproved: true,
      activeFeature: { id: "feat-s0", phase: "implementation", planPath: "specs/feat-s0/prd.md" },
    }));
    writeFileSync(join(root, "specs", "feat-s0", "spec.md"), "# Spec without risk row\n");
    const bigContent = Array.from({ length: 65 }, (_, i) => `export const line${i} = ${i};`).join("\n");
    const denied = decision(run({
      toolCall: { name: "write_file", args: { Path: join(root, "src", "too-large.mjs"), Content: bigContent } },
    }, root));
    assert.equal(denied.decision, "deny");
    assert.match(denied.reason, /GUARD-EL01-STAGE0-EXCEEDED/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("C42-HARDENING: define_subagent enforces PascalCase Name/EnableWriteTools for Critic and node -c is not blocked as inline execution", () => {
  const root = nativeFixture();
  try {
    const deniedPascal = decision(run({
      toolCall: { name: "define_subagent", args: { Name: "critic", EnableWriteTools: true } },
    }, root));
    assert.equal(deniedPascal.decision, "deny");
    assert.match(deniedPascal.reason, /ADR-0014/u);

    const allowedPascal = decision(run({
      toolCall: { name: "define_subagent", args: { Name: "critic", EnableWriteTools: false } },
    }, root));
    assert.notEqual(allowedPascal.decision, "deny", String(allowedPascal.reason));

    const nodeEval = decision(run({
      toolCall: { name: "run_command", args: { CommandLine: "node -e 'console.log(1)'" } },
    }, root));
    assert.equal(nodeEval.decision, "deny");
    assert.match(nodeEval.reason, /Inline code execution/u);

    const pyEval = decision(run({
      toolCall: { name: "run_command", args: { CommandLine: "python3 -c 'print(1)'" } },
    }, root));
    assert.equal(pyEval.decision, "deny");
    assert.match(pyEval.reason, /Inline code execution/u);

    const nodeCheck = decision(run({
      toolCall: { name: "run_command", args: { CommandLine: "node -c scratch/syntax-check.mjs" } },
    }, root));
    assert.doesNotMatch(String(nodeCheck.reason ?? ""), /Inline code execution/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C68 D1 (A7; AC-264 is the closest existing accepted criterion): the verdict-send refusal for a Recipient that is not the host-observed parent is wired into the hook's send_message step and names the observed id.
// The producer cases (statelessness, which sends are decided) are in scripts/session-critic-finalizer.test.mjs; this pins that the hook turns the typed status into the denial.
check("C68-D1 A7: a recipient-mismatch status of the Critic return is denied with the typed denial that names the observed parent id", () => {
  const source = readFileSync(join(hookDir, "antigravity-pretool-guard.mjs"), "utf8");
  assert.match(source, /criticReturn\.status === "recipient-mismatch"\) deny\(criticReturnRecipientDenial\(criticReturn\)\)/u);
  assert.ok(source.indexOf('status === "recipient-mismatch") deny(') < source.indexOf("criticReturn.refuse === true"), "the mismatch is decided before the verdict-required refusal");
  assert.match(source, /export const criticReturnRecipientDenial = .*CRITIC-RETURN-RECIPIENT-MISMATCH.*observedParent/u);
});

// C71 AA (ADR-0127 addendum item 1; AC-264 is the closest existing accepted criterion): the adapter reaches every guard through the shared
// helper, which runs an evaluator-exposing guard in this process (equality with the spawn route: lib/adapter-guard-evaluate.test.mjs) and
// spawns the rest through this file's own boundedSpawn. The multi-subagent dispatch loop and the single call both await the async nested run.
check("C71-AA: the nested guards and the lifecycle call go through the shared in-process helper, awaited, with the spawn route as the fallback", () => {
  const source = readFileSync(adapter, "utf8");
  assert.match(source, /import \{ runAdapterGuard \} from "\.\.\/lib\/adapter-guard-evaluate\.mjs";/u);
  assert.match(source, /async function runNestedGuard\(/u);
  assert.match(source, /await runNestedGuard\(guardName, entryPayload, entryToolInput\);/u);
  assert.match(source, /await runNestedGuard\(guardName, canonicalPayload, toolInput\);/u);
  assert.match(source, /await runBoundedGuard\("guard-lifecycle-ready\.mjs", \["--runner", "antigravity"\], \{[\s\S]{0,300}?runner: "antigravity"/u);
  assert.match(source, /spawnGuard: \(\) => boundedSpawn\(process\.execPath, \[fileURLToPath\(new URL/u);
  assert.doesNotMatch(source, /boundedSpawn\(process\.execPath, \[guard\]|boundedSpawn\(process\.execPath, \[LIFECYCLE_GUARD/u, "no per-guard child is started directly any more");
});

// C72 W3-G2 (C6, AC-264 closest criterion): the same on the Antigravity transport. decision() returns the plain stderr text for a deny.
check("C72-G2 C6: an Antigravity parse error and a read refusal print no adapter-level override route and no override-rejection text", () => {
  const root = readyLifecycleFixture("chat");
  try {
    for (const [command, code] of [
      ["rg -n lifecycle . ; rg -n lifecycle .", /GUARD-PARSE-UNSUPPORTED/u],
      ["rg -n lifecycle ../outside-the-project.txt", /GUARD-READ-SCOPE-OUTSIDE-ROOT/u],
    ]) {
      const output = decision(run({ tool_name: "Bash", tool_input: { command } }, root));
      const text = output.reason ?? output.permissionDecisionReason ?? JSON.stringify(output);
      assert.match(text, code, command);
      // The adapter's own route footer and rejection lines; the guard's own refusal text (pinned in guard-lifecycle-ready.test.mjs) is not this adapter's to remove.
      assert.doesNotMatch(text, /Guard recovery route|Human override rejected|override admission is not operation success/u, `${command}\n${text}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C74 W7b (B13, AC-264 closest accepted criterion): the Antigravity entry does not go through pretool-dispatch.mjs, so the opt-in latency line (case LAT-2 there) was never written for it. Same line, same
// writer, runner "antigravity"; nothing is written without the variable, and a refused call is measured too.
check("C74-W7b B13: with PIPELINE_HOOK_LATENCY_FILE set the Antigravity hook appends one pipeline.hook-latency.v1 line per call, and writes nothing without it", () => {
  const unenrolled = unregisteredFixture();
  const governed = readyLifecycleFixture(); // an invalid payload is refused only where the guard governs (the case "rejects invalid JSON" above)
  const work = mkdtempSync(join(tmpdir(), "agy-latency-"));
  const file = join(work, "latency.jsonl");
  try {
    const call = (stdin, latency, cwd = unenrolled) => spawnSync(process.execPath, [adapter], {
      cwd, input: stdin, encoding: "utf8", timeout: 60_000,
      env: { ...process.env, CLAUDE_PROJECT_DIR: cwd, ...(latency === undefined ? {} : { PIPELINE_HOOK_LATENCY_FILE: latency }) },
    });
    const read = JSON.stringify({ workspacePaths: [unenrolled], toolCall: { name: "view_file", args: { AbsolutePath: join(unenrolled, "README.md") } } });
    assert.equal(call(read).status, 0);
    assert.equal(call(read, "").status, 0);
    assert.equal(existsSync(file), false, "no variable and an empty variable write nothing");
    assert.equal(call(read, file).status, 0);
    const refused = call("{ not json", file, governed);
    assert.equal(refused.status, 0, "AGY-1525-2: Antigravity PreToolUse deny exits 0 with decision=deny");
    assert.equal(JSON.parse(refused.stdout.trim()).decision, "deny", "a refused call emits JSON deny");
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(lines.length, 2, "one line per call");
    assert.deepEqual(lines.map((line) => [line.tool, line.runner, line.exitCode]), [["view_file", "antigravity", 0], [null, "antigravity", 0]]);
    for (const line of lines) {
      assert.equal(line.schema, "pipeline.hook-latency.v1");
      assert.equal(line.hook, "antigravity-pretool-guard");
      assert.ok(Number.isFinite(line.totalMs) && line.totalMs > 0, "totalMs: from process start to the verdict");
      assert.ok(Number.isFinite(line.chainMs) && line.chainMs >= 0 && line.chainMs <= line.totalMs, "chainMs: the guard chain only, never more than the total");
    }
  } finally { rmSync(unenrolled, { recursive: true, force: true }); rmSync(governed, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); }
});

// GF16-18: Antigravity child-write-witness journal + Critic reader upgrade from orchestrator-attested to host-witnessed.
check("GF16-18: admitted Edit/Write in governed Antigravity child appends PII-safe witness JSONL and upgrades Critic assurance to host-witnessed", async () => {
  const [core, criticRead] = await Promise.all([import("./antigravity-pretool-guard-core.mjs"), import("../lib/session-critic-finalizer-read.mjs")]), commonDir = mkdtempSync(join(tmpdir(), "gf16-18-common-")), childId = "child-conv-gf16-18";
  try {
    assert.ok(criticRead.evaluateAntigravityCriticAssurance({ commonDir, childId, expectedPaths: ["src/app.mjs"] }).assurance === "orchestrator-attested" && core.recordAntigravityChildWriteWitness({ commonDir, childId, tool: "Write", repoRelativePath: "src/app.mjs", outcome: "admitted" }).ok);
    const e = readFileSync(join(commonDir, "agent-pipeline", "agy-child-writes", `${childId}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual({ n: e.length, c: e[0].childId, t: e[0].tool, p: e[0].repoRelativePath, o: e[0].outcome, ts: typeof e[0].ts }, { n: 1, c: childId, t: "Write", p: "src/app.mjs", o: "admitted", ts: "string" });
    assert.ok(!core.recordAntigravityChildWriteWitness({ commonDir: join(commonDir, "nonexistent", "\0bad"), childId, tool: "Edit", repoRelativePath: "src/a.mjs" }).ok && criticRead.evaluateAntigravityCriticAssurance({ commonDir, childId, expectedPaths: ["src/other.mjs"] }).assurance === "orchestrator-attested");
    assert.deepEqual(criticRead.evaluateAntigravityCriticAssurance({ commonDir, childId, expectedPaths: ["src/app.mjs"] }), { assurance: "host-witnessed", source: "agy-child-writes", childId, entryCount: 1, witnessedPaths: ["src/app.mjs"] });
  } finally { rmSync(commonDir, { recursive: true, force: true }); }
});

// C87-W3: browser-verifier transcript variants, backslash/workspace normalization, and read-only usage-ledger flag orders.
check("C87-W3: browser-verifier reads briefed Report path across Antigravity transcript shapes and normalizes paths/workspace", () => {
  const shapes = [
    ["USER_INPUT.text", (prompt) => ({ type: "USER_INPUT", step_index: 0, text: prompt })],
    ["USER_INPUT.userInput.content", (prompt) => ({ type: "USER_INPUT", step_index: 0, userInput: { content: prompt } })],
    ["USER_INPUT.userInput.items", (prompt) => ({ type: "USER_INPUT", step_index: 0, userInput: { items: [{ text: prompt }] } })],
    ["USER_INPUT.parts", (prompt) => ({ type: "USER_INPUT", step_index: 0, parts: [{ text: prompt }] })],
    ["USER_INPUT.message.content", (prompt) => ({ type: "USER_INPUT", step_index: 0, message: { content: prompt } })],
    ["user.payload.content", (prompt) => ({ type: "user", step_index: 0, payload: { content: prompt } })],
    ["user.message.content", (prompt) => ({ type: "user", message: { role: "user", content: [{ type: "text", text: prompt }] } })],
  ];
  for (const [label, makeRow] of shapes) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "agy-c87-bv-")));
    const brain = mkdtempSync(join(tmpdir(), "agy-c87-brain-"));
    const parent = "c87-parent", child = "c87-child";
    const prompt = d13Prompt();
    try {
      mkdirSync(join(brain, parent, ".system_generated", "subagents"), { recursive: true });
      writeFileSync(join(brain, parent, ".system_generated", "subagents", `${child}.json`), JSON.stringify({
        conversationId: child, subagentDescriptor: { typeName: "browser-verifier", role: "Browser Verifier" }, state: "SUBAGENT_STATE_ALIVE", spawnStepIndex: 1,
      }));
      mkdirSync(join(brain, child, ".system_generated", "logs"), { recursive: true });
      writeFileSync(join(brain, child, ".system_generated", "logs", "transcript.jsonl"), `${JSON.stringify(makeRow(prompt))}\n`);
      const input = { conversationId: child, artifactDirectoryPath: join(brain, child), toolCall: { name: "write_file", args: { Cwd: root } } };
      assert.equal(readNativeChildBriefing(input), prompt, `${label}: reads briefing`);
      const bound = evaluateNativeChildCall(input);
      assert.equal(bound.ok, true);
      assert.equal(nativeBrowserVerifierWriteRefusal(input, bound.attributed, { toolName: "Write", filePath: D13_REPORT, root }), null, `${label}: repo-relative report admitted`);
      assert.equal(nativeBrowserVerifierWriteRefusal(input, bound.attributed, { toolName: "Write", filePath: join(root, D13_REPORT), root }), null, `${label}: absolute report admitted`);
      assert.equal(nativeBrowserVerifierWriteRefusal(input, bound.attributed, { toolName: "Write", filePath: "evidence\\d13-browser-report.md" }), null, `${label}: backslash report + Cwd fallback admitted`);
      assert.match(nativeBrowserVerifierWriteRefusal(input, bound.attributed, { toolName: "Write", filePath: "src/app.js", root }) ?? "", D13_CODE, `${label}: non-report refused`);
      assert.match(nativeBrowserVerifierWriteRefusal(input, bound.attributed, { toolName: "Write", filePath: "evidence/other.md", root }) ?? "", D13_CODE, `${label}: other evidence path refused`);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(brain, { recursive: true, force: true });
    }
  }
});

check("C87-W3: nativeBrainWriteRefusal admits read-only usage-ledger invocations in any valid flag order and keeps writes refused", () => {
  const transcript = "/home/u/.gemini/antigravity-cli/brain/11111111-2222-4333-8444-555555555555/.system_generated/logs/transcript.jsonl";
  const ledger = "/plugins/pipeline-core/scripts/usage-ledger.mjs";
  const repo = "/home/u/repo";
  for (const command of [
    `node ${ledger} --json --timeline ${transcript}`,
    `node ${ledger} --timeline ${transcript} --root ${repo} --json`,
    `node ${ledger} --root ${repo} --timeline ${transcript}`,
    `node ${ledger} --run --root ${repo} --runner antigravity --antigravity-transcript ${transcript} --json`,
    `node ${ledger} --antigravity-transcript ${transcript} --row "S1/B2" --model gemini-4-argon-medium`,
    `node ${ledger} --model gemini-4-argon-medium --antigravity-transcript ${transcript} --row`,
    `& "C:\\Program Files\\nodejs\\node.exe" "C:\\plugins\\pipeline-core\\scripts\\usage-ledger.mjs" --json --timeline "C:\\Users\\u\\.gemini\\antigravity\\brain\\p\\.system_generated\\logs\\transcript.jsonl"`,
  ]) {
    assert.equal(nativeBrainWriteRefusal({ filePath: null, command }), null, command);
  }
  for (const command of [
    `node ${ledger} --timeline ${transcript} --row`,
    `node ${ledger} --timeline ${transcript} > ${transcript}`,
    `node ${ledger} --timeline ${transcript} --out ${transcript}`,
    `node ${ledger} --timeline ${transcript}/../subagents/x.json`,
    `node /tmp/other.mjs --json --timeline ${transcript}`,
    `node ${ledger} --timeline ${transcript} && echo hi`,
    `echo "{}" > ${transcript}`,
  ]) {
    assert.match(nativeBrainWriteRefusal({ filePath: null, command }) ?? "", /AGY-NATIVE-BRAIN-WRITE/u, command);
  }
});

check("C89-3: NESTED_GUARD_BUDGETS assigns guard-gate-strength.mjs a >=30000ms budget matching guard-push.mjs", () => {
  const source = readFileSync(adapter, "utf8");
  const block = source.match(/const NESTED_GUARD_BUDGETS = Object\.freeze\(\{([\s\S]*?)\}\);/u);
  assert.ok(block, "NESTED_GUARD_BUDGETS definition not found");
  const entry = (key) => {
    const escaped = key.replace(/\./g, "\\.");
    const m = block[1].match(new RegExp(`["']?${escaped}["']?\\s*:\\s*\\{\\s*capMs:\\s*([0-9_]+)\\s*,\\s*reserveMs:\\s*([0-9_]+)\\s*\\}`, "u"));
    assert.ok(m, `NESTED_GUARD_BUDGETS missing entry for ${key}`);
    return { capMs: Number(m[1].replace(/_/g, "")), reserveMs: Number(m[2].replace(/_/g, "")) };
  };
  const gateStrength = entry("guard-gate-strength.mjs");
  const push = entry("guard-push.mjs");
  const fallback = entry("default");
  assert.ok(gateStrength.capMs >= 30_000, `expected guard-gate-strength.mjs capMs >= 30000, got ${gateStrength.capMs}`);
  assert.ok(gateStrength.capMs >= push.capMs, `expected guard-gate-strength.mjs capMs (${gateStrength.capMs}) >= guard-push.mjs (${push.capMs})`);
  assert.ok(gateStrength.capMs > fallback.capMs, `expected guard-gate-strength.mjs capMs (${gateStrength.capMs}) > default (${fallback.capMs})`);
  assert.equal(gateStrength.reserveMs, push.reserveMs);
});

// C99-D2 (1): Antigravity critic-high-risk (and pipeline-core:critic-high-risk) child send_message issues the Source return record identically to critic.
check("C99-D2: issueAntigravityCriticReturn recognizes critic-high-risk and pipeline-core:critic-high-risk identically to critic", () => {
  const verdict = {
    findings: [],
    deliberately_not_flagged: ["scope"],
    trajectory_verdict: "consistent",
    trajectory_evidence: "candidate evidence inspected",
    briefing_violations: [],
    pass: true,
  };
  const message = `## Critic review\n\n\`\`\`json\n${JSON.stringify(verdict, null, 2)}\n\`\`\`\n`;
  const runCase = ({ typeName, role, packetHex }) => {
    const root = mkdtempSync(join(tmpdir(), "agy-c99-critic-"));
    const brain = mkdtempSync(join(tmpdir(), "agy-c99-brain-"));
    const parentId = "c99-parent-1", childId = "c99-child-1", taskId = "c99-d2-critic-fixture";
    const git = (args) => {
      const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      return String(r.stdout ?? "").trim();
    };
    const commit = (msg) => {
      git(["add", "."]);
      git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", msg]);
      return git(["rev-parse", "HEAD"]);
    };
    try {
      git(["init", "-q", "-b", "main"]);
      mkdirSync(join(root, ".claude"), { recursive: true });
      mkdirSync(join(root, "specs"), { recursive: true });
      mkdirSync(join(root, "evidence"), { recursive: true });
      writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
      writeFileSync(join(root, "specs", "spec.md"), "# Spec\nAC-1 AC-2\n");
      writeFileSync(join(root, "specs", "review-unit.json"), JSON.stringify({
        schema: "pipeline.critic-review-unit.v1",
        kind: "related-fixes",
        purpose: "Verify Antigravity critic-high-risk return binding",
        specPath: "specs/spec.md",
        logicalWorkIds: ["AC-1", "AC-2"],
        criterionIds: ["AC-1", "AC-2"],
        deliveryBoundary: { mainRef: "refs/heads/main" },
        singletonRationale: null,
      }));
      const base = commit("base");
      writeFileSync(join(root, "specs", "spec.md"), "# Spec\n\nCandidate.\n");
      const historical = commit("candidate source");
      writeFileSync(join(root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify({
        schema: "pipeline.dispatch-record.v3",
        taskId,
        agentType: "default",
        model: "gemini-4-neon-high",
        effort: "high",
        rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0",
        dispatcher: "elephant",
        outcome: "completed",
        commits: [historical],
        candidateCommit: historical,
        resultSha256: "a".repeat(64),
        log: [{ phase: "verify", toolUseCount: 1 }],
        report: { text: "done", changedFiles: ["specs/spec.md"] },
        criticRequired: {
          schema: "pipeline.critic-required-decision.v1",
          trigger: {
            schema: "pipeline.critic-trigger-input.v1",
            rigorLevel: 2,
            riskClass: "high",
            riskFlag: true,
            diff: { mechanical: false, architecture: false, guardrails: true, security: false },
          },
          appliedRow: "T1",
        },
      }));
      commit("dispatch record");
      writeFileSync(join(root, "specs", "spec.md"), "# Spec\n\nDescendant.\n");
      const candidate = commit("descendant");
      writeFileSync(join(root, "evidence", "verify.json"), JSON.stringify(produceCriticDiagnostic({
        root,
        candidate,
        specPath: "specs/spec.md",
        guardrailPaths: [".claude/pipeline.yaml"],
        command: [process.execPath, "-e", "console.log('ok'); process.exit(0)"],
        logPath: "evidence/targeted.log",
      })));
      const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
      mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
      const registered = registerGenericCriticBatch({
        repoRoot: root,
        controlRoot,
        declaration: {
          taskId,
          baseCommit: base,
          candidateCommit: candidate,
          logicalWorkIds: ["AC-1", "AC-2"],
          specPath: "specs/spec.md",
          guardrailPaths: [".claude/pipeline.yaml"],
          signedQualityImportAnchor: null,
          reviewUnitPath: "specs/review-unit.json",
        },
      });
      const packetId = packetHex.repeat(32);
      admitSessionCriticReview({
        preflightInput: {
          root,
          base,
          candidate,
          specPath: "specs/spec.md",
          guardrailPaths: [".claude/pipeline.yaml"],
          evidencePaths: ["evidence/verify.json"],
          priorCriticEvidencePath: null,
        },
        taskId,
        projectId: "pipeline",
        sessionId: `session-${packetHex}`,
        packetId,
        route: {
          routeId: "session-critic",
          runner: "antigravity",
          adapter: "session-functional-equivalent",
          provider: "google",
          modelTier: "higher-capability",
          effortTier: "xhigh",
        },
        verdict,
        genericBatchRef: { ...registered.batchRef, memberSha256: registered.memberSha256 },
      });
      mkdirSync(join(brain, parentId, ".system_generated", "subagents"), { recursive: true });
      mkdirSync(join(brain, childId), { recursive: true });
      writeFileSync(join(brain, parentId, ".system_generated", "subagents", `${childId}.json`), JSON.stringify({
        conversationId: childId,
        subagentDescriptor: { typeName, role },
        state: "SUBAGENT_STATE_ALIVE",
        spawnStepIndex: 3,
        workspaceUris: [],
      }));
      const makeInput = (recipient) => ({
        conversationId: childId,
        artifactDirectoryPath: join(brain, childId),
        stepIdx: 5,
        toolCall: { name: "send_message", args: { Message: message, Recipient: recipient } },
        workspacePaths: [root, root],
      });
      const wrongRecipient = makeInput("wrong-parent-id");
      const wrongAttributed = evaluateNativeChildCall(wrongRecipient).attributed;
      const mismatch = issueAntigravityCriticReturn(wrongRecipient, wrongAttributed);
      assert.equal(mismatch.status, "recipient-mismatch", `${typeName}: recipient mismatch refused`);
      assert.equal(mismatch.refuse, true);
      assert.equal(mismatch.observedParent, parentId);
      const rightRecipient = makeInput(parentId);
      const rightAttributed = evaluateNativeChildCall(rightRecipient).attributed;
      const issued = issueAntigravityCriticReturn(rightRecipient, rightAttributed);
      assert.equal(issued.status, "issued", `${typeName}: issues source return (${JSON.stringify(issued)})`);
      assert.equal(issued.packetId, packetId);
      const record = JSON.parse(readFileSync(join(controlRoot, packetId, CRITIC_SOURCE_RETURN_FILE), "utf8"));
      assert.equal(record.issuer, "source");
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(brain, { recursive: true, force: true });
    }
  };
  runCase({ typeName: "critic-high-risk", role: "Critic High Risk", packetHex: "7" });
  runCase({ typeName: "pipeline-core:critic-high-risk", role: "Critic High Risk", packetHex: "8" });
});

// C99-D2 (3): browser-verifier reads briefed Report path from Antigravity SYSTEM_MESSAGE rows and skips earlier hook SYSTEM_MESSAGEs without Report path.
check("C99-D2: browser-verifier reads briefed Report path from SYSTEM_MESSAGE rows after earlier hook SYSTEM_MESSAGE", () => {
  const reportRel = "specs/feat-x/evidence/browser-verifier-report.md";
  const bvPrompt = `[Message] timestamp=2026-12-12T00:00:00Z sender=parent content=Browser check.\n- Report path: ${reportRel}\n`;
  const shapes = [
    ["SYSTEM_MESSAGE.content after hook SYSTEM_MESSAGE", [
      { step_index: 0, source: "SYSTEM", type: "SYSTEM_MESSAGE", content: "PreInvocation hook: Agent Pipeline is active for this repository." },
      { step_index: 1, source: "SYSTEM", type: "SYSTEM_MESSAGE", content: bvPrompt },
    ]],
    ["SYSTEM_MESSAGE.systemMessage", [
      { step_index: 0, type: "SYSTEM_MESSAGE", systemMessage: bvPrompt },
    ]],
    ["SYSTEM.payload.content", [
      { step_index: 0, source: "SYSTEM", payload: { content: bvPrompt } },
    ]],
    ["SYSTEM_MESSAGE.text", [
      { step_index: 0, type: "SYSTEM_MESSAGE", text: bvPrompt },
    ]],
  ];
  for (const [label, rows] of shapes) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "agy-c99-bv-")));
    const brain = mkdtempSync(join(tmpdir(), "agy-c99-bv-brain-"));
    const parent = "c99-bv-parent", child = "c99-bv-child";
    try {
      mkdirSync(join(brain, parent, ".system_generated", "subagents"), { recursive: true });
      writeFileSync(join(brain, parent, ".system_generated", "subagents", `${child}.json`), JSON.stringify({
        conversationId: child, subagentDescriptor: { typeName: "browser-verifier", role: "Browser Verifier" }, state: "SUBAGENT_STATE_ALIVE", spawnStepIndex: 1,
      }));
      mkdirSync(join(brain, child, ".system_generated", "logs"), { recursive: true });
      writeFileSync(join(brain, child, ".system_generated", "logs", "transcript.jsonl"), `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`);
      const input = { conversationId: child, artifactDirectoryPath: join(brain, child), toolCall: { name: "write_file", args: { Cwd: root } } };
      assert.equal(readNativeChildBriefing(input), bvPrompt, `${label}: reads SYSTEM_MESSAGE briefing`);
      const bound = evaluateNativeChildCall(input);
      assert.equal(bound.ok, true);
      assert.equal(nativeBrowserVerifierWriteRefusal(input, bound.attributed, { toolName: "Write", filePath: reportRel, root }), null, `${label}: briefed report Write admitted`);
      assert.equal(nativeBrowserVerifierWriteRefusal(input, bound.attributed, { toolName: "Edit", filePath: join(root, reportRel), root }), null, `${label}: briefed report Edit admitted`);
      assert.match(nativeBrowserVerifierWriteRefusal(input, bound.attributed, { toolName: "Write", filePath: "evidence/other.md", root }) ?? "", D13_CODE, `${label}: other evidence path refused`);
      assert.match(nativeBrowserVerifierWriteRefusal(input, bound.attributed, { toolName: "Write", filePath: "src/app.js", root }) ?? "", D13_CODE, `${label}: non-report path refused`);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(brain, { recursive: true, force: true });
    }
  }
});

// C102-W4-MODEL-OBS: issueAntigravityCriticReturn records host-transcript-observed models sidecar on issued / already-issued without mutating source-return.json.
check("C102-W4-MODEL-OBS: issueAntigravityCriticReturn writes observed-models.json from child transcript without mutating source-return.json", () => {
  const verdict = {
    findings: [],
    deliberately_not_flagged: ["scope"],
    trajectory_verdict: "consistent",
    trajectory_evidence: "candidate evidence inspected",
    briefing_violations: [],
    pass: true,
  };
  const message = `## Critic review\n\n\`\`\`json\n${JSON.stringify(verdict, null, 2)}\n\`\`\`\n`;
  const root = mkdtempSync(join(tmpdir(), "agy-c102-critic-"));
  const brain = mkdtempSync(join(tmpdir(), "agy-c102-brain-"));
  const parentId = "c102-parent-1", childId = "c102-child-1", taskId = "c102-w4-critic-fixture";
  const git = (args) => {
    const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return String(r.stdout ?? "").trim();
  };
  const commit = (msg) => {
    git(["add", "."]);
    git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", msg]);
    return git(["rev-parse", "HEAD"]);
  };
  try {
    git(["init", "-q", "-b", "main"]);
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "specs"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(root, "specs", "spec.md"), "# Spec\nAC-1 AC-2\n");
    writeFileSync(join(root, "specs", "review-unit.json"), JSON.stringify({
      schema: "pipeline.critic-review-unit.v1",
      kind: "related-fixes",
      purpose: "Verify Antigravity Critic observed-models sidecar",
      specPath: "specs/spec.md",
      logicalWorkIds: ["AC-1", "AC-2"],
      criterionIds: ["AC-1", "AC-2"],
      deliveryBoundary: { mainRef: "refs/heads/main" },
      singletonRationale: null,
    }));
    const base = commit("base");
    writeFileSync(join(root, "specs", "spec.md"), "# Spec\n\nCandidate.\n");
    const historical = commit("candidate source");
    writeFileSync(join(root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify({
      schema: "pipeline.dispatch-record.v3",
      taskId,
      agentType: "default",
      model: "gemini-4-neon-high",
      effort: "high",
      rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0",
      dispatcher: "elephant",
      outcome: "completed",
      commits: [historical],
      candidateCommit: historical,
      resultSha256: "a".repeat(64),
      log: [{ phase: "verify", toolUseCount: 1 }],
      report: { text: "done", changedFiles: ["specs/spec.md"] },
      criticRequired: {
        schema: "pipeline.critic-required-decision.v1",
        trigger: {
          schema: "pipeline.critic-trigger-input.v1",
          rigorLevel: 2,
          riskClass: "high",
          riskFlag: true,
          diff: { mechanical: false, architecture: false, guardrails: true, security: false },
        },
        appliedRow: "T1",
      },
    }));
    commit("dispatch record");
    writeFileSync(join(root, "specs", "spec.md"), "# Spec\n\nDescendant.\n");
    const candidate = commit("descendant");
    writeFileSync(join(root, "evidence", "verify.json"), JSON.stringify(produceCriticDiagnostic({
      root,
      candidate,
      specPath: "specs/spec.md",
      guardrailPaths: [".claude/pipeline.yaml"],
      command: [process.execPath, "-e", "console.log('ok'); process.exit(0)"],
      logPath: "evidence/targeted.log",
    })));
    const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
    mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
    const registered = registerGenericCriticBatch({
      repoRoot: root,
      controlRoot,
      declaration: {
        taskId,
        baseCommit: base,
        candidateCommit: candidate,
        logicalWorkIds: ["AC-1", "AC-2"],
        specPath: "specs/spec.md",
        guardrailPaths: [".claude/pipeline.yaml"],
        signedQualityImportAnchor: null,
        reviewUnitPath: "specs/review-unit.json",
      },
    });
    const packetId = "9".repeat(32);
    admitSessionCriticReview({
      preflightInput: {
        root,
        base,
        candidate,
        specPath: "specs/spec.md",
        guardrailPaths: [".claude/pipeline.yaml"],
        evidencePaths: ["evidence/verify.json"],
        priorCriticEvidencePath: null,
      },
      taskId,
      projectId: "pipeline",
      sessionId: "session-c102",
      packetId,
      route: {
        routeId: "session-critic",
        runner: "antigravity",
        adapter: "session-functional-equivalent",
        provider: "google",
        modelTier: "higher-capability",
        effortTier: "xhigh",
      },
      verdict,
      genericBatchRef: { ...registered.batchRef, memberSha256: registered.memberSha256 },
    });
    mkdirSync(join(brain, parentId, ".system_generated", "subagents"), { recursive: true });
    mkdirSync(join(brain, childId, ".system_generated", "logs"), { recursive: true });
    writeFileSync(join(brain, parentId, ".system_generated", "subagents", `${childId}.json`), JSON.stringify({
      conversationId: childId,
      subagentDescriptor: { typeName: "critic-high-risk", role: "Critic High Risk" },
      state: "SUBAGENT_STATE_ALIVE",
      spawnStepIndex: 3,
      workspaceUris: [],
    }));
    writeFileSync(join(brain, childId, ".system_generated", "logs", "transcript.jsonl"), [
      JSON.stringify({ type: "USER_INPUT", step_index: 0, created_at: "2026-12-13T00:00:00Z", content: "briefing" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, created_at: "2026-12-13T00:00:05Z", model: "gemini-4-neon-high" }),
    ].join("\n") + "\n");
    const callInput = {
      conversationId: childId,
      artifactDirectoryPath: join(brain, childId),
      stepIdx: 5,
      toolCall: { name: "send_message", args: { Message: message, Recipient: parentId } },
      workspacePaths: [root, root],
    };
    const attributed = evaluateNativeChildCall(callInput).attributed;
    const issued = issueAntigravityCriticReturn(callInput, attributed);
    assert.equal(issued.status, "issued");
    const sourceReturn = JSON.parse(readFileSync(join(controlRoot, packetId, CRITIC_SOURCE_RETURN_FILE), "utf8"));
    assert.deepEqual(Object.keys(sourceReturn).sort(), [
      "claimant", "expiresAtMs", "issuedAtMs", "issuer", "packetDigest", "packetId", "schema", "sessionId", "verdictSha256",
    ]);
    assert.equal(typeof criticSourceReturn.readCriticObservedModels, "function");
    const sidecarPath = join(controlRoot, packetId, "observed-models.json");
    assert.equal(existsSync(sidecarPath), true, "observed-models.json must be written on issued");
    if (process.platform !== "win32") assert.equal(statSync(sidecarPath).mode & 0o777, 0o600);
    const observed = criticSourceReturn.readCriticObservedModels({ controlRoot, packetId });
    assert.equal(observed.assurance, "host-transcript-observed; not provider-attested");
    assert.deepEqual(observed.models, ["gemini-4-neon-high"]);
    // Second hook firing returns already-issued and still enriches/preserves observed-models.json.
    writeFileSync(join(brain, childId, ".system_generated", "logs", "transcript.jsonl"), [
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, created_at: "2026-12-13T00:00:05Z", model: "gemini-4-neon-high" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 2, created_at: "2026-12-13T00:00:08Z", model: "gemini-3.8-pro" }),
    ].join("\n") + "\n");
    const second = issueAntigravityCriticReturn(callInput, attributed);
    assert.equal(second.status, "already-issued");
    assert.deepEqual(criticSourceReturn.readCriticObservedModels({ controlRoot, packetId }).models,
      ["gemini-3.8-pro", "gemini-4-neon-high"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(brain, { recursive: true, force: true });
  }
});

check("C108: antigravity-pretool-guard defers heavy write/bash/dispatch modules so read-only calls stay light", () => {
  const hookSource = readFileSync(join(hookDir, "antigravity-pretool-guard.mjs"), "utf8");
  const coreSource = readFileSync(join(hookDir, "antigravity-pretool-guard-core.mjs"), "utf8");
  for (const heavy of [
    "guard-lifecycle-ready.mjs",
    "human-guard-override.mjs",
    "copy-safe-command.mjs",
    "guard/read-scope.mjs",
    "guard-slicing.mjs",
    "parallel-wave-gate.mjs",
    "antigravity-native-dispatch-coordinator.mjs",
    "guard/po-commands.mjs",
    "guard/sanctioned-args-scripts.mjs",
  ]) {
    const staticRe = new RegExp(`^import\\s+[^\\n]*${heavy.replace(/[./]/gu, "\\$&")}`, "mu");
    assert.doesNotMatch(hookSource, staticRe, `antigravity-pretool-guard.mjs must not statically import ${heavy}`);
    assert.doesNotMatch(coreSource, staticRe, `antigravity-pretool-guard-core.mjs must not statically import ${heavy}`);
  }
});

console.log(`\nAll ${passed} antigravity-pretool-guard tests passed.`);
