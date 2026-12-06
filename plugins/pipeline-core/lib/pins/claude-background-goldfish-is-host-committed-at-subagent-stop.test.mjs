// SPDX-License-Identifier: SUL-1.0
// Pin for pipeline.claude-windows-greenfield-lifecycle-not-walkable (AC-127, ALF-PF26B-BACKGROUND-GOLDFISH-COMMIT, D19).
// In a real greenfield consumer project the Claude host launched every Agent-tool Goldfish asynchronously ("Async agent
// launched") while the tool input carried NO run_in_background key. The guard refused that launch as
// NGHS-CLAUDE-FOREGROUND-REQUIRED (the keyless refusal pinned by ALF-G2C2A), so no pending state existed, PostToolUse
// reported NGHF-PENDING-UNAVAILABLE and no host commit or dispatch record could be produced; the orchestrator record route
// refuses authored Claude v4 records by design. D19: with the SubagentStop completion route registered a KEYLESS launch
// takes the SubagentStop route exactly like an explicit true; an explicit false keeps the foreground route; an
// unregistered route keeps today's warning, and the PostToolUse now names the preparation code.
//
// Each case drives the REAL hook scripts as subprocesses with hook-shaped stdin against a consumer-shaped fixture
// repository (a trimmed port of buildConsumer in consumer-approved-plan-reaches-the-first-item-host-commit.test.mjs):
// PreToolUse (hooks/guard-dispatch.mjs), PostToolUse and SubagentStop (hooks/native-goldfish-host.mjs --runner claude).
// The fixture is item-governed: a slice-queue course exists, the binding carries itemDelivery, HEAD is the candidate.
//   (i)   keyless, route registered   : launch -> NGHF awaiting message -> SubagentStop commits once; replay commits nothing
//   (ii)  explicit run_in_background: true, route registered : the same
//   (iii) keyless but the child ran in the foreground (PostToolUse carries a final return) : PostToolUse is silent and
//         non-consuming, SubagentStop still commits exactly once
//   (iv)  keyless, route UNREGISTERED : today's warning, no pending state, PostToolUse names NGHS-CLAUDE-FOREGROUND-REQUIRED
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { readState, run } from "../../scripts/pipeline-state.mjs";
import { compileDecisionSummary } from "../../scripts/architecture-baseline.mjs";
import { runDispatchBriefing } from "../../scripts/dispatch-briefing.mjs";
import { initialGreenfieldAgentEntryTarget, initialGreenfieldMapTargets } from "../architecture-map-scaffold.mjs";
import { createDesignReviewReceipt } from "../design-review-receipt.mjs";
import { createGovernanceScopeController } from "../governance-scope.mjs";
import { NEUTRAL_MANIFEST } from "../project-authority.mjs";
import { derivePlanLifecycle } from "../plan-spec-state-v2.mjs";
import * as po from "../po-gate-authority.mjs";
import { enterClaudeHookSessionOwner, leaveClaudeHookSessionOwner } from "../claude-hook-session-owner.mjs";
import { initializeSessionAuthorityRegistry } from "../session-authority-registry.mjs";
import { createSessionAuthorityParticipantPorts } from "../session-authority-observers.mjs";
import { GENERATOR_MARKER_PREFIX } from "../dispatch-briefing-build.mjs";
import { NATIVE_GOLDFISH_HOST_DIRECTIVE, NATIVE_GOLDFISH_RETURN_SCHEMA } from "../native-goldfish-host-return.mjs";
import { inspectNativeGoldfishHostObservation, nativeAuthoredRecordBytes } from "../native-goldfish-host-observation.mjs";
import { inspectSignedDescriptorCustodyRepository } from "../worktree-lifecycle.mjs";
import { hardenWindowsPrivateDirectory } from "../windows-private-state.mjs";
import { createWindowsOwnedAuthorityDirectory, createWindowsOwnedAuthorityExclusiveFile } from "../windows-owned-authority-backend.mjs";
import { renderGoldfishBriefing } from "../dispatch-briefing-build.mjs";
import { validateNativeGoldfishFinal } from "../native-goldfish-host-return.mjs";
import { readSubagentHandbackMessage } from "../native-goldfish-host-finalizer.mjs";
import { readSliceQueueSource, sliceQueueLocation } from "../slice-queue-location.mjs";

const AT = "2026-10-10T10:00:00.000Z";
const FEATURE = "e2e";
const PLAN = "specs/e2e/prd_e2e.md";
const SPEC = "specs/e2e/spec.md";
const COMPANIONS = ["specs/e2e/design.md", "specs/e2e/traceability.md"];
const REPORT = "specs/e2e/review/design-review-1.md";
const RECEIPT = "specs/e2e/review/design-review-receipt-1.json";
const QUEUE = "specs/e2e/slice-queue.json";
// QG-04 (w229): the course a dispatch writes is the working copy under the Git common directory; QUEUE stays the tracked
// handover path. The effective bytes (working copy, else the handover copy) are read through the shared location module.
function queueBytes(fx) {
  try { return readSliceQueueSource(sliceQueueLocation({ root: fx.root, planDir: dirname(QUEUE) })).bytes; }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}
const CHECK = "tests/first-item.test.mjs";
const SOURCE = "src/first-item.mjs";
const SESSION = "0f6c2c1e-5b7a-4d1e-9a3b-7c2d1e0f9a8b";
const AGENT_ID = "agent-pf26b";
const STOP_ASSURANCE = "host-observed-subagent-stop-correlation-model-not-observed";
const CLI = fileURLToPath(new URL("../../scripts/register-feature-package.mjs", import.meta.url));
const GUARD = fileURLToPath(new URL("../../hooks/guard-dispatch.mjs", import.meta.url));
const HOST = fileURLToPath(new URL("../../hooks/native-goldfish-host.mjs", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
const SCRATCH = join(REPO_ROOT, "scratch");
mkdirSync(SCRATCH, { recursive: true });
const WORK = realpathSync(mkdtempSync(join(SCRATCH, "pf26b-subagent-stop-")));
const CEILING_BEFORE = process.env.GIT_CEILING_DIRECTORIES;
// One fixture HOME for this process AND its hook subprocesses: the governance enrollment and the hook-observed session
// descriptor are both resolved from HOME, so the in-process fixture build and the subprocess hooks must agree on it.
const FIXTURE_HOME = join(WORK, "home");
mkdirSync(FIXTURE_HOME);
const HOME_BEFORE = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
process.env.HOME = FIXTURE_HOME;
process.env.USERPROFILE = FIXTURE_HOME;
after(() => {
  for (const [name, value] of Object.entries(HOME_BEFORE)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  leaveClaudeHookSessionOwner();
  if (CEILING_BEFORE === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = CEILING_BEFORE;
  rmSync(WORK, { recursive: true, force: true, maxRetries: 3 });
});

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const architecture = { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield", disposition: { decision: "approved-scoped", scope: ["specs/", "architecture/", "src/", "tests/"], rationale: "Synthetic scoped method fixture; no new material decision" }, modules: [{ id: "unit", responsibility: "Own synthetic unit", nonResponsibilities: ["No external authority"], ownedPaths: ["src/**", "tests/**"], publicContracts: ["src/index.mjs"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/unit.test.mjs"], adrReferences: [] }], implementationSurface: ["src/index.mjs"], fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "synthetic-unit", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { decision: "bounded" } } };

// One consumer repository per case, reached through the PUBLIC step sequence only. The governance enrollment lives under a
// fixture HOME so the hook SUBPROCESSES (which resolve the default host-state root from HOME) see the same enrollment.
function buildConsumer(name) {
  leaveClaudeHookSessionOwner();
  const parent = join(WORK, name);
  mkdirSync(parent, { recursive: true });
  const root = join(parent, "repo");
  mkdirSync(root);
  const home = FIXTURE_HOME;
  process.env.GIT_CEILING_DIRECTORIES = parent;
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: parent };
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 60000, env });
  const gitOk = (...args) => { const out = git(...args); assert.equal(out.status, 0, `SETUP git ${args[0]}: ${out.stderr}`); return out.stdout.trim(); };
  const write = (path, bytes) => { const target = join(root, path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, bytes); };
  const read = (path) => readFileSync(join(root, path));
  const writeJson = (path, value) => write(path, `${JSON.stringify(value, null, 2)}\n`);
  gitOk("init", "-q", "-b", "main");
  gitOk("config", "user.email", "goldfish@example.invalid");
  gitOk("config", "user.name", "Goldfish");
  gitOk("config", "core.autocrlf", "false");
  assert.equal(realpathSync(root), root);
  assert.equal(realpathSync(gitOk("rev-parse", "--show-toplevel")), root, "the fixture is its own repository");
  const lifecycle = (argv) => {
    const logs = [];
    const old = { log: console.log, error: console.error, warn: console.warn };
    for (const key of Object.keys(old)) console[key] = (...args) => { logs.push(args.map(String).join(" ")); };
    let status;
    try { status = run(argv, { dir: root, now: () => AT }); } finally { Object.assign(console, old); }
    assert.equal(status, 0, `SETUP ${argv[0]}: ${logs.join("\n")}`);
  };

  write("README.md", "Synthetic subagent-stop fixture\n");
  // Ignore entries mirror the onboarding seed (PROJECT_IGNORE_SEED in lib/project-onboarding-v3.mjs: /scratch/, /evidence/, /project/pipeline-state.json) plus .claude/pipeline-state.json, so the dispatch-route record under evidence/ is not a new untracked path.
  write(".gitignore", "/scratch/\n/evidence/\n/project/pipeline-state.json\n.claude/pipeline-state.json\n");
  const baseline = { schema: "pipeline.project.v1", project: "subagent-stop-fixture", verify: "node -e \"process.exit(1)\"", autonomy: "gated", handover: "docs/state.md" };
  for (const twin of ["project/pipeline.json", ".claude/pipeline.json"]) writeJson(twin, baseline);
  gitOk("add", "--", "README.md", ".gitignore", "project/pipeline.json", ".claude/pipeline.json");
  gitOk("commit", "-q", "-m", "seed baseline verification");
  const governance = createGovernanceScopeController({ hostStateRoot: join(home, ".local", "state", "agent-pipeline", "activation") });
  const enrollment = governance.planDecision({ rootDir: root, decision: "enroll", by: "subagent-stop-fixture" });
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
  write(SPEC, "# Synthetic Test Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | The package must receive a PASS verdict from an independent Critic before acceptance. | Synthetic candidate-bound review |\n");
  write(PLAN, `${po.PO_GATE_PRD_LANGUAGE_MARKER("de")}\n${po.PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${sha256(read(SPEC))} -->\n# Synthetic Test PRD\nImplementation surface: \`src/index.mjs\`.\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(architecture)}\n\`\`\`\n`);
  write(COMPANIONS[0], "# Synthetic Design\n");
  write(COMPANIONS[1], "| ID | Evidence |\n| --- | --- |\n");
  write(REPORT, "# Synthetic method review\nVerdict: pass.\n");
  const common = join(root, ".git");
  const profile = po.createPoGateProfileReceipt({ repositoryFingerprint: po.derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: root }), primaryRoot: root, sourceBytes: read("pipeline.user.yaml"), runtimeBytes: read(".claude/pipeline.yaml"), updatedAt: AT });
  const profilePath = resolve(po.poGateProfileReceiptPath(common));
  if (process.platform === "win32") {
    createWindowsOwnedAuthorityDirectory({ path: join(common, "agent-pipeline") });
    createWindowsOwnedAuthorityDirectory({ path: dirname(profilePath) });
    createWindowsOwnedAuthorityExclusiveFile({ path: profilePath, bytes: Buffer.from(po.serializePoGateProfileReceipt(profile)) });
  } else {
    mkdirSync(dirname(profilePath), { recursive: true, mode: 0o700 });
    writeFileSync(profilePath, po.serializePoGateProfileReceipt(profile), { mode: 0o600 });
  }
  const source = (path) => ({ path, sha256: sha256(read(path)) });
  const review = createDesignReviewReceipt({ featureId: FEATURE, previous: null, sources: { prd: source(PLAN), spec: source(SPEC), companions: COMPANIONS.map(source) }, reviewer: { runner: "claude", model: "claude-opus-4" }, reviewerObservation: { assurance: "host-observed-child-transcript", modelsUsed: ["claude-opus-4"], resultSha256: source(REPORT).sha256 }, report: source(REPORT), openFindingIds: [], reviewedAt: AT });
  assert.ok(review.ok, `SETUP actual review producer: ${review.code}`);
  write(RECEIPT, Buffer.from(review.bytes));
  const publicKey = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" });
  writeJson("project/critical-human-proof.json", { schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: "synthetic-subagent-stop-key", publicKeySha256: sha256(publicKey) }] });
  gitOk("add", "--", PLAN, SPEC, ...COMPANIONS, REPORT, RECEIPT, "project/critical-human-proof.json", "architecture/map/index.md", "architecture/map/inventory.json", "AGENTS.md", "docs/adr/.gitkeep", NEUTRAL_MANIFEST);
  gitOk("commit", "-q", "-m", "finished design");
  if (process.platform === "win32") {
    const hardened = hardenWindowsPrivateDirectory(join(root, "project"));
    assert.equal(hardened.status, "secure", `SETUP harden the State parent: ${JSON.stringify(hardened)}`);
  }
  lifecycle(["set-feature", "--id", FEATURE, "--plan-path", PLAN]);
  const continuity = { schema: "pipeline.continuity.v0", featureId: FEATURE, revision: 0, runtime: { humanFacingLanguage: "de", activeDuty: "Coordinator", sessionCleanup: null }, authority: { prd: source(PLAN), spec: source(SPEC), result: null }, queueHead: { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null }, blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null, capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" } };
  writeJson("continuity-init-request.json", continuity);
  lifecycle(["continuity-init", "--expected-revision", "absent", "--request-file", "continuity-init-request.json", "--lock-token", "subagent-stop-fixture-token"]);
  lifecycle(["submit-plan", "--by", "synthetic-author", "--profile", "feature"]);
  lifecycle(["present-plan", "--by", "synthetic-presenter", "--review-receipt", RECEIPT]);
  const current = () => { const observed = readState(root); assert.equal(observed.status, "ok"); return observed.state; };
  lifecycle(["approve-plan", "--by", "synthetic-po", "--design-approval-request", current().planPresentation.designApprovalRequestPath]);
  lifecycle(["materialize-architecture"]);
  assert.equal(compileDecisionSummary(root, { now: AT }).authorityStatus, "source-validated");
  lifecycle(["set-phase", "--phase", "implementation"]);
  assert.equal(derivePlanLifecycle(current()).status, "implementing");
  // `materialize-architecture` rewrites the tracked map index and creates the architecture baseline outputs. A real session
  // commits that materialization before it dispatches an item: the host-commit baseline refuses a launch while any TRACKED
  // path differs from HEAD (AGY-HOST-BASELINE-DIRTY, surfaced by the guard as SDC-AUTHORITY-UNAVAILABLE), so the fixture
  // commits it the same way instead of leaving the tree dirty.
  gitOk("add", "--", "architecture/map/index.md", "architecture/map/inventory.json", "architecture/baseline.json", "architecture/design-materialization.json", "architecture/fitness-model.json", "architecture/map/overview.html", "architecture/map/unit.md", "project/architecture-decisions.compiled.json");
  gitOk("commit", "-q", "-m", "materialize the approved architecture");
  assert.equal(gitOk("diff", "--no-renames", "--name-only", "HEAD"), "", "SETUP no tracked path differs from HEAD before the item launch");
  const repository = inspectSignedDescriptorCustodyRepository(root);
  initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository }));
  assert.equal(enterClaudeHookSessionOwner({ root, input: { session_id: SESSION } }), true, "SETUP requester binding");
  const fx = { name, parent, root, home, env, git, gitOk, write, read, stopDir: join(parent, "stop") };

  // Register the package, commit it, scaffold the first item (source + host-run check), and take the binding at that HEAD.
  const registered = spawnSync(process.execPath, [CLI, "--root", root], { cwd: root, encoding: "utf8", timeout: 50000, env });
  assert.equal(registered.status, 0, `SETUP register: ${registered.stdout}${registered.stderr}`);
  const json = JSON.parse(registered.stdout.trim().split(/\r?\n/u).at(-1));
  gitOk(...(json.envelopeIgnored && !json.envelopeTracked ? ["add", "-f", "--", json.envelopePath] : ["add", "--", json.envelopePath]));
  gitOk("add", "--", ...json.commitPaths.filter((path) => path !== json.envelopePath));
  gitOk("commit", "-q", "-m", "register the feature package");
  write(SOURCE, "export const value = () => 1;\n");
  write(CHECK, "import assert from \"node:assert/strict\";\nimport test from \"node:test\";\nimport { value } from \"../src/first-item.mjs\";\n\ntest(\"scaffold\", () => { assert.equal(value(), 1); });\n");
  gitOk("add", "--", SOURCE, CHECK);
  gitOk("commit", "-q", "-m", "scaffold the first item check");
  const dispatchId = `PF26B-${name.toUpperCase()}`;
  const out = runDispatchBriefing(["binding", "--root", root, "--dispatch-id", dispatchId, "--item", "first-item", "--criterion", "AC-1",
    "--agent-type", "goldfish-deep", "--effort-escalation", "MP-05", "--model-id", "claude-sonnet-5-5", "--spec", SPEC, "--check", CHECK, "--path", SOURCE],
  { observePreflight: () => ({ rulesetSource: { loadedIdentity: { status: "available", value: "a".repeat(64) }, selectedPlugin: { version: "pin" } }, pluginRoot: null }) });
  assert.equal(out.ok, true, JSON.stringify(out));
  const binding = out.binding;
  assert.equal(binding.candidateCommit, gitOk("rev-parse", "HEAD"), "the binding candidate is the fixture HEAD");
  leaveClaudeHookSessionOwner();
  return { ...fx, binding, dispatchId, sliceId: binding.itemDelivery.sliceId, candidate: binding.candidateCommit, prompt: markedPrompt(binding) };
}

// The filled goldfish-task template carries the host directive once; the Slice and Write scope lines name the item course.
function markedPrompt(binding) {
  // An installed plugin copy has no repository-root templates/; its vendored copy is byte-identical (pinned by the goldfish-test-briefs pin P5).
  const rootTemplate = join(REPO_ROOT, "templates/prompts/goldfish-task.md");
  const raw = readFileSync(existsSync(rootTemplate) ? rootTemplate : join(REPO_ROOT, "plugins/pipeline-core/templates/prompts/goldfish-task.md"), "utf8");
  const marker = "COPY EVERYTHING BELOW THIS LINE\n-->";
  const at = raw.indexOf(marker);
  assert.ok(at >= 0, "goldfish-task.md copy marker not found");
  const body = raw.slice(at + marker.length)
    .replace(/\{\{MODEL_ID\}\}/g, binding.model).replace(/\{\{EFFORT\}\}/g, binding.effort)
    .replace(/\{\{MODEL_EFFORT[^{}]*\}\}/g, `${binding.model} / ${binding.effort}`)
    .replace(/\{\{TOOL_BUDGET[^{}]*\}\}/g, "≤24 tool uses").replace(/\{\{[^{}]*\}\}/g, "FILLED");
  const version = /\.v(\d)$/u.exec(binding.schema)[1];
  const text = [`<!-- pipeline-native-goldfish-host-commit:v${version}\n${JSON.stringify(binding)}\n-->`,
    body.includes(NATIVE_GOLDFISH_HOST_DIRECTIVE) ? body : `${NATIVE_GOLDFISH_HOST_DIRECTIVE}\n${body}`,
    `Slice: ${binding.itemDelivery.sliceId}`, `Write scope: ${binding.allowedPaths.join(", ")}`, ""].join("\n");
  // D78: guard-dispatch refuses a hand-built governed briefing; stamp it the way the renderer does (dispatch-briefing-build.mjs).
  return `${text}${GENERATOR_MARKER_PREFIX}${createHash("sha256").update(text).digest("hex")} -->\n`;
}

// The guard resolves the SubagentStop registration from the hooks.json that sits beside the running module: the real
// guard reads the shipped hooks.json (registered); the unregistered case runs a copy beside a hooks.json with no entry.
function unregisteredGuard() {
  const dir = realpathSync(mkdtempSync(join(WORK, "guard-copy-")));
  mkdirSync(join(dir, "hooks"));
  copyFileSync(GUARD, join(dir, "hooks", "guard-dispatch.mjs"));
  for (const name of readdirSync(dirname(GUARD))) {
    if (name.endsWith(".mjs") && name !== "guard-dispatch.mjs") {
      symlinkSync(join(dirname(GUARD), name), join(dir, "hooks", name));
    }
  }
  symlinkSync(join(dirname(GUARD), "..", "lib"), join(dir, "lib"));
  mkdirSync(join(dir, "scripts"));
  symlinkSync(join(dirname(GUARD), "..", "scripts", "dispatch-record-liveness.mjs"), join(dir, "scripts", "dispatch-record-liveness.mjs"));
  writeFileSync(join(dir, "hooks", "hooks.json"), "{}");
  return join(dir, "hooks", "guard-dispatch.mjs");
}

// The host commit is the one slow hook (at the SubagentStop, and at the foreground PostToolUse that carries a final return): it enters the session-authority registry boundary several times
// (host commit, record, terminal release, item checks, integration) and every entry heals and re-reads all twelve producer
// ports, each of which re-inspects the repository with a handful of git spawns -- measured ~1,450 inspections (~7,000 git
// spawns) per stop, 40-65 s on a WSL2 machine (658 inspections / ~40 s before f52d20a12, which added the PF-55 heal at every
// boundary entry). It is slow, not stuck, so it gets its own bound; every other hook keeps the 50 s bound.
const HOST_COMMIT_HOOK_TIMEOUT_MS = 300000;
function hook(fx, script, args, payload, timeout = 50000) {
  const out = spawnSync(process.execPath, [script, ...args], { input: JSON.stringify(payload), encoding: "utf8", timeout,
    env: { ...process.env, CLAUDE_PROJECT_DIR: fx.root, GIT_CEILING_DIRECTORIES: fx.parent, HOME: fx.home, USERPROFILE: fx.home } });
  return { status: out.status, stdout: out.stdout ?? "", stderr: out.stderr ?? "" };
}
const toolInput = (fx, extra) => ({ subagent_type: fx.binding.role, model: "sonnet", prompt: fx.prompt, ...extra });
const call = (fx, event, toolUseId, extra, more = {}) => ({ hook_event_name: event, cwd: fx.root, session_id: SESSION, tool_name: "Agent",
  tool_use_id: toolUseId, tool_input: toolInput(fx, extra), ...more });
const preToolUse = (fx, toolUseId, extra, guard = GUARD) => hook(fx, guard, [], call(fx, "PreToolUse", toolUseId, extra));
const postToolUse = (fx, toolUseId, extra, tool_response) => hook(fx, HOST, ["--runner", "claude"], call(fx, "PostToolUse", toolUseId, extra, { tool_response }), HOST_COMMIT_HOOK_TIMEOUT_MS);
const context = (result) => JSON.parse(result.stdout.trim()).hookSpecificOutput.additionalContext;
const stateDirectory = (fx) => join(fx.root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
const pendingFiles = (fx) => existsSync(stateDirectory(fx)) ? readdirSync(stateDirectory(fx)).filter((name) => name.startsWith("pending-")) : [];
const finalText = (fx) => JSON.stringify({ schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: fx.dispatchId, candidateCommit: fx.candidate,
  outcome: "succeeded", report: "Implemented the first item; independent review and acceptance remain pending.", changedPaths: [SOURCE] });
// What the child did before it stopped: an in-scope edit that keeps the item's host-run check passing, left uncommitted.
const childWork = (fx) => fx.write(SOURCE, "export const value = () => 1;\nexport const label = () => \"first-item\";\n");
function stopHook(fx, toolUseId) {
  mkdirSync(join(fx.stopDir, "session", "subagents"), { recursive: true });
  writeFileSync(join(fx.stopDir, "session", "subagents", `agent-${AGENT_ID}.meta.json`), JSON.stringify({ spawnDepth: 1, agentType: "goldfish-deep", toolUseId }));
  const variant = fx.stopVariant ?? {};
  if (variant.prepare) variant.prepare(join(fx.stopDir, "session", "subagents"), `agent-${AGENT_ID}.jsonl`);
  const message = "lastMessage" in variant ? variant.lastMessage : finalText(fx);
  return hook(fx, HOST, ["--runner", "claude"], { hook_event_name: "SubagentStop", session_id: SESSION,
    transcript_path: join(fx.stopDir, "session.jsonl"), cwd: fx.root, agent_id: AGENT_ID, agent_type: fx.binding.role,
    ...(message === undefined ? {} : { last_assistant_message: message }) }, HOST_COMMIT_HOOK_TIMEOUT_MS);
}
const hostCommits = (fx) => fx.gitOk("log", "--fixed-strings", `--grep=Dispatch: ${fx.dispatchId} (goldfish)`, "--format=%H", `${fx.candidate}..HEAD`).split("\n").filter(Boolean);

// The delivery outcome of an item-governed host commit (publishNativeDispatchChecks in native-goldfish-host-finalizer.mjs),
// returned so the foreground parity case can compare it with the SubagentStop route.
function assertDeliveryPublished(fx, commit, record) {
  const target = `evidence/dispatch-checks-${fx.dispatchId}.json`;
  assert.ok(existsSync(join(fx.root, target)), "the item-governed host commit published its dispatch-checks file");
  const checks = JSON.parse(fx.read(target));
  assert.equal(checks.schema, "pipeline.native-goldfish-dispatch-checks.v1");
  assert.equal(checks.dispatchId, fx.dispatchId);
  assert.equal(checks.commit, commit, "the checks file binds this dispatch's host commit");
  assert.equal(checks.recordTarget, `evidence/dispatch-record-${fx.dispatchId}.json`);
  assert.equal(checks.recordSha256, sha256(nativeAuthoredRecordBytes(record)), "the checks file binds the published record bytes");
  assert.match(checks.pendingSha256, /^[a-f0-9]{64}$/u);
  assert.ok(checks.checkStatus && typeof checks.checkStatus.status === "string", "the item check outcome is recorded");
  const association = readdirSync(join(fx.root, "evidence")).filter((name) => name.includes(fx.dispatchId));
  assert.ok(association.length >= 2, `record and checks are both published: ${association.join(",")}`);
  return { checkStatus: checks.checkStatus, schema: checks.schema };
}

// The part every route-registered case shares: the SubagentStop commit, its record, the slice, and the replay.
function assertCommittedOnceAtStop(fx, toolUseId) {
  const head = fx.gitOk("rev-parse", "HEAD");
  assert.equal(head, fx.candidate, "nothing was committed before the child stopped");
  const stopped = stopHook(fx, toolUseId);
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.match(stopped.stderr, /Goldfish host commit verified: [a-f0-9]{40}/u, `the stop did not report a verified host commit -- ${stopped.stderr.slice(0, 400)}`);
  const commits = hostCommits(fx);
  assert.equal(commits.length, 1, "exactly one host commit carries the Dispatch trailer");
  assert.equal(fx.gitOk("rev-list", "--count", `${fx.candidate}..${commits[0]}`), "1", "the host commit sits directly on the candidate");
  assert.ok(fx.gitOk("show", "--format=%B", "--no-patch", commits[0]).includes(`Dispatch: ${fx.dispatchId} (goldfish)`));
  const record = JSON.parse(fx.read(`evidence/dispatch-record-${fx.dispatchId}.json`));
  assert.equal(record.schema, "pipeline.dispatch-record.v4");
  assert.equal(record.runner, "claude");
  assert.equal(record.candidateCommit, commits[0]);
  const observed = inspectNativeGoldfishHostObservation({ root: fx.root, taskId: fx.dispatchId, record, recordBytes: nativeAuthoredRecordBytes(record) });
  assert.equal(observed.ok, true, JSON.stringify(observed));
  assert.equal(observed.assurance, STOP_ASSURANCE);
  const slice = JSON.parse(queueBytes(fx).toString("utf8")).slices.find((row) => row.id === fx.sliceId);
  assert.ok(slice, "the item slice is still in the course");
  // E11: the slice queue is NOT expected to leave `ready` at the stop. What an item-governed host commit publishes is the
  // delivery outcome beside the record: the checks file binds this dispatch, this commit and the published record bytes.
  const delivered = assertDeliveryPublished(fx, commits[0], record);
  const replay = stopHook(fx, toolUseId);
  assert.equal(replay.status, 0, replay.stderr);
  assert.doesNotMatch(replay.stderr, /host commit verified/u);
  assert.equal(hostCommits(fx).length, 1, "a replayed SubagentStop commits nothing");
  assert.equal(fx.gitOk("rev-parse", "HEAD"), fx.gitOk("rev-parse", commits[0]), "HEAD stays on the one host commit");
  return delivered;
}

function launchedPending(fx, toolUseId, extra) {
  const pre = preToolUse(fx, toolUseId, extra);
  assert.equal(pre.status, 0, `PreToolUse must admit the launch -- ${pre.stderr.slice(0, 600)}`);
  // D78: the fixture's hand-written briefing draws the generated-briefing WARNING (QG-06 warn state until 0.7.1);
  // it is not what this pin is about, so only that one warning is tolerated -- any other warning or block still fails.
  // The fixture's pipeline.user.yaml is still a v1 file, so the routing-source note of candidate 23 is tolerated the same way.
  const stderr = pre.stderr.split("\n").filter((line) => !/^WARNING \(guard-dispatch\): (?:DBG-GENERATED-BRIEFING-REQUIRED|DISPATCH-ROUTING-SOURCE-FALLBACK):/u.test(line)).join("\n");
  assert.doesNotMatch(stderr, /WARNING|BLOCKED/u, `no warning or block expected -- ${stderr.slice(0, 600)}`);
  const files = pendingFiles(fx);
  assert.equal(files.length, 1, "the launch wrote exactly one pending state");
  const pending = JSON.parse(readFileSync(join(stateDirectory(fx), files[0]), "utf8"));
  assert.equal(pending.completionRoute, "subagent-stop", "the pending state is completed only at SubagentStop");
  assert.equal(pending.delivery.sliceId, fx.sliceId, "the pending state is the item-governed course");
  assert.equal(pending.toolUseId, toolUseId);
}

test("(i) a launch with NO run_in_background key takes the SubagentStop route and is host-committed exactly once at the stop (RED on the keyless refusal)", () => {
  const fx = buildConsumer("keyless");
  const extra = {};
  launchedPending(fx, "toolu_pf26b_keyless", extra);
  const posted = postToolUse(fx, "toolu_pf26b_keyless", extra, { status: "async_launched", agentId: AGENT_ID });
  assert.equal(posted.status, 0, posted.stderr);
  assert.match(context(posted), new RegExp(`Goldfish background launch observed \\(${fx.dispatchId}\\)`, "u"), posted.stdout);
  assert.match(context(posted), /No commit or authorship record is claimed until then/u);
  assert.equal(fx.gitOk("rev-parse", "HEAD"), fx.candidate, "the async launch acknowledgement commits nothing");
  // The notice carries the whole wait command, and that command answers only once the real stop has finished.
  const printed = context(posted).match(/--dispatch (\S+) --after (\S+)/u);
  assert.ok(printed, context(posted));
  assert.equal(printed[1], fx.dispatchId);
  const wait = () => JSON.parse(spawnSync(process.execPath, [fileURLToPath(new URL("../../scripts/wait-host-commit.mjs", import.meta.url)), "--root", fx.root, "--dispatch", printed[1], "--after", printed[2], "--timeout-seconds", "1"], { encoding: "utf8" }).stdout);
  assert.equal(wait().status, "still-waiting");
  childWork(fx);
  assertCommittedOnceAtStop(fx, "toolu_pf26b_keyless");
  const answered = wait();
  assert.equal(answered.status, "committed", JSON.stringify(answered));
  assert.equal(answered.commit, hostCommits(fx)[0]);
});

test("(ii) an explicit run_in_background: true takes the same route in the item-governed course shape of this repository", () => {
  const fx = buildConsumer("explicit-true");
  const extra = { run_in_background: true };
  launchedPending(fx, "toolu_pf26b_true", extra);
  const posted = postToolUse(fx, "toolu_pf26b_true", extra, { status: "async_launched", agentId: AGENT_ID });
  assert.equal(posted.status, 0, posted.stderr);
  assert.match(context(posted), new RegExp(`Goldfish background launch observed \\(${fx.dispatchId}\\)`, "u"), posted.stdout);
  childWork(fx);
  assertCommittedOnceAtStop(fx, "toolu_pf26b_true");
});

test("(iii) a keyless launch whose child happened to run in the foreground is still committed exactly once, at the stop", () => {
  const fx = buildConsumer("foreground");
  const extra = {};
  launchedPending(fx, "toolu_pf26b_foreground", extra);
  childWork(fx);
  // The foreground PostToolUse carries the child's final return: a subagent-stop state answers it silently and consumes nothing.
  const posted = postToolUse(fx, "toolu_pf26b_foreground", extra, { status: "completed", resolvedModel: fx.binding.model,
    modelsUsed: [fx.binding.model], content: [{ type: "text", text: finalText(fx) }] });
  assert.equal(posted.status, 0, posted.stderr);
  assert.equal(posted.stdout.trim(), "", "NGHF-SUBAGENT-STOP-ROUTE-ONLY is silent");
  assert.equal(hostCommits(fx).length, 0, "the foreground PostToolUse committed nothing");
  assert.equal(fx.gitOk("rev-parse", "HEAD"), fx.candidate);
  assert.equal(pendingFiles(fx).length, 1, "the foreground PostToolUse consumed nothing");
  assertCommittedOnceAtStop(fx, "toolu_pf26b_foreground");
});

test("(v) parity: an explicit run_in_background: false (foreground route) publishes the same delivery outcome as the SubagentStop route", () => {
  const stopFx = buildConsumer("parity-stop");
  launchedPending(stopFx, "toolu_pf26e_stop", {});
  childWork(stopFx);
  const viaStop = assertCommittedOnceAtStop(stopFx, "toolu_pf26e_stop");

  const fx = buildConsumer("parity-foreground");
  const extra = { run_in_background: false };
  const pre = preToolUse(fx, "toolu_pf26e_fg", extra);
  assert.equal(pre.status, 0, `PreToolUse must admit the foreground launch -- ${pre.stderr.slice(0, 600)}`);
  childWork(fx);
  const posted = postToolUse(fx, "toolu_pf26e_fg", extra, { status: "completed", resolvedModel: fx.binding.model,
    modelsUsed: [fx.binding.model], content: [{ type: "text", text: finalText(fx) }] });
  assert.equal(posted.status, 0, posted.stderr);
  const commits = hostCommits(fx);
  assert.equal(commits.length, 1, `the foreground PostToolUse host-committed once -- ${posted.stderr.slice(0, 400)}${posted.stdout.slice(0, 400)}`);
  const record = JSON.parse(fx.read(`evidence/dispatch-record-${fx.dispatchId}.json`));
  assert.equal(record.candidateCommit, commits[0]);
  const viaForeground = assertDeliveryPublished(fx, commits[0], record);
  assert.deepEqual(viaForeground, viaStop, "both routes publish the same delivery outcome for the same fixture");
});

test("(iv) a keyless launch with the SubagentStop route unregistered keeps today's warning, writes no state, and PostToolUse names the preparation code", () => {
  const fx = buildConsumer("unregistered");
  const extra = {};
  const pre = preToolUse(fx, "toolu_pf26b_unregistered", extra, unregisteredGuard());
  assert.equal(pre.status, 0, `the keyless fallback must continue -- ${pre.stderr.slice(0, 600)}`);
  assert.ok(pre.stderr.includes("WARNING (guard-dispatch): native host-commit preparation failed (NGHS-CLAUDE-FOREGROUND-REQUIRED); dispatch continues, the child must leave changes uncommitted, and no authorship record will be claimed."), pre.stderr.slice(0, 600));
  assert.deepEqual(pendingFiles(fx), [], "an unregistered route writes no pending state");
  const posted = postToolUse(fx, "toolu_pf26b_unregistered", extra, { status: "async_launched", agentId: AGENT_ID });
  assert.equal(posted.status, 0, posted.stderr);
  assert.match(context(posted), /NGHF-PENDING-UNAVAILABLE/u, posted.stdout);
  assert.match(context(posted), /pre-launch preparation failed with NGHS-CLAUDE-FOREGROUND-REQUIRED/u, "the PostToolUse message names the preparation code");
  childWork(fx);
  const stopped = stopHook(fx, "toolu_pf26b_unregistered");
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.doesNotMatch(stopped.stderr, /host commit verified/u, "no pending state, so no host commit");
  assert.equal(hostCommits(fx).length, 0);
  assert.equal(fx.gitOk("rev-parse", "HEAD"), fx.candidate);
});

test("(vi) a launch the hook refuses after it prepared the queue row leaves the queue and the registry as they were, and names the dirty path (PF-55)", () => {
  const fx = buildConsumer("refused-after-prepare");
  const queueBefore = queueBytes(fx)?.toString("base64") ?? null;
  const members = join(fx.root, ".git", "agent-pipeline", "session-authority", "members");
  const memberFiles = () => { const out = []; const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const path = join(dir, entry.name); if (entry.isDirectory()) walk(path); else out.push(`${path}:${sha256(readFileSync(path))}`); } }; if (existsSync(members)) walk(members); return out.sort(); };
  const membersBefore = memberFiles();
  fx.write("README.md", "Synthetic subagent-stop fixture\nA local edit nobody committed.\n");
  const pre = preToolUse(fx, "toolu_pf55_dirty", {});
  assert.equal(pre.status, 2, `the dirty launch is refused -- ${pre.stderr.slice(0, 600)}`);
  assert.match(pre.stderr, /AGY-HOST-BASELINE-DIRTY/u, pre.stderr.slice(0, 600));
  assert.match(pre.stderr, /Repair: commit or restore these tracked paths before dispatching: README\.md/u, pre.stderr.slice(0, 600));
  assert.equal(queueBytes(fx)?.toString("base64") ?? null, queueBefore, "no phantom queue row is left behind");
  assert.deepEqual(pendingFiles(fx), [], "no pending state is left behind");
  assert.deepEqual(memberFiles(), membersBefore, "no reserved registry member is left behind");
  fx.gitOk("checkout", "-q", "--", "README.md");
  launchedPending(fx, "toolu_pf55_clean", {});
});

test("(vii) a launch hook killed while it holds the registry lock does not block the next launch (FB3-PF-55)", { skip: process.platform === "win32" ? "the gone-owner proof reads the Linux process identity; elsewhere the lock is named with release-lock (SAR08)" : false }, async () => {
  const fx = buildConsumer("killed-holder");
  const lock = join(fx.root, ".git", "agent-pipeline", "session-authority", "registry.lock");
  const aside = join(fx.root, ".git", "agent-pipeline", "session-authority-abandoned");
  // The host kills a hook at its timeout or on an interrupt; SIGKILL runs no finally, so the lock stays behind.
  const killed = await new Promise((done) => {
    const child = spawn(process.execPath, [GUARD], { env: { ...process.env, CLAUDE_PROJECT_DIR: fx.root, GIT_CEILING_DIRECTORIES: fx.parent, HOME: fx.home, USERPROFILE: fx.home } });
    child.stdout.resume(); child.stderr.resume();
    let sent = false;
    const poll = setInterval(() => { if (!sent && existsSync(lock)) { sent = true; child.kill("SIGKILL"); } }, 2);
    child.on("close", (status, signal) => { clearInterval(poll); done({ sent, signal }); });
    child.stdin.end(JSON.stringify(call(fx, "PreToolUse", "toolu_pf55_killed", {})));
  });
  assert.equal(killed.sent, true, "the hook was killed while it held the lock");
  assert.equal(existsSync(lock), true, "SETUP the killed holder left its lock");
  launchedPending(fx, "toolu_pf55_after_kill", {});
  assert.equal(existsSync(lock), false, "the next launch released the lock it took");
  assert.equal(readdirSync(aside).filter((name) => name.endsWith("-registry-lock")).length, 1, "the gone owner's lock was retired aside, not deleted");
});

// PF-61 (AC-142): the current Claude runtime ends a background child with a SubagentHandback tool call, so the SubagentStop
// input carries no usable last_assistant_message and the child's contract exists only as the LAST SubagentHandback tool_use
// of its own transcript, agent-<agent_id>.jsonl beside the agent-<agent_id>.meta.json the hook already reads.
const assistantRecord = (content) => ({ type: "assistant", message: { role: "assistant", content } });
const handbackRecord = (message, name = "SubagentHandback") => assistantRecord([{ type: "tool_use", id: "toolu_handback", name, input: { message } }]);
const proseRecord = (text) => assistantRecord([{ type: "text", text }]);
const userRecord = (text) => ({ type: "user", message: { role: "user", content: text } });
function writeTranscript(dir, name, lines) {
  mkdirSync(dir, { recursive: true });
  rmSync(join(dir, name), { force: true });
  writeFileSync(join(dir, name), `${lines.map((line) => typeof line === "string" ? line : JSON.stringify(line)).join("\n")}\n`);
}
const withTranscript = (lines, lastMessage) => ({ lastMessage, prepare: (dir, name) => writeTranscript(dir, name, lines) });
const contractWith = (fx, patch) => JSON.stringify({ ...JSON.parse(finalText(fx)), ...patch });
// D180b: the diagnostic lives in a sibling directory no authority scan inventories, never in the native Goldfish namespace.
const diagnosticDirectory = (fx) => join(fx.root, ".git", "agent-pipeline", "run", "native-goldfish-host-diagnostics");
const stopFailureFiles = (fx) => existsSync(diagnosticDirectory(fx)) ? readdirSync(diagnosticDirectory(fx)).filter((name) => name.startsWith("stop-failure-")) : [];
const namespaceStopFailureFiles = (fx) => existsSync(stateDirectory(fx)) ? readdirSync(stateDirectory(fx)).filter((name) => name.startsWith("stop-failure-")) : [];
function launchedBackground(name, toolUseId) {
  const fx = buildConsumer(name);
  launchedPending(fx, toolUseId, {});
  const posted = postToolUse(fx, toolUseId, {}, { status: "async_launched", agentId: AGENT_ID });
  assert.equal(posted.status, 0, posted.stderr);
  childWork(fx);
  return fx;
}
function assertRefusedAtStop(fx, toolUseId, variant, label, expectedCode) {
  for (const file of stopFailureFiles(fx)) rmSync(join(diagnosticDirectory(fx), file), { force: true });
  fx.stopVariant = variant;
  const stopped = stopHook(fx, toolUseId);
  assert.equal(stopped.status, 0, `${label}: the stop hook never blocks -- ${stopped.stderr}`);
  assert.doesNotMatch(stopped.stderr, /host commit verified/u, label);
  assert.equal(hostCommits(fx).length, 0, `${label}: nothing is committed`);
  assert.equal(fx.gitOk("rev-parse", "HEAD"), fx.candidate, `${label}: HEAD stays on the candidate`);
  assert.equal(pendingFiles(fx).length, 1, `${label}: the pending state is not consumed`);
  const files = stopFailureFiles(fx);
  assert.equal(files.length, 1, `${label}: one diagnostic is persisted next to the pending state -- ${stopped.stderr.slice(0, 300)}`);
  assert.deepEqual(namespaceStopFailureFiles(fx), [], `${label}: D180b the inventoried native Goldfish directory holds no stop-failure file`);
  const diagnostic = JSON.parse(readFileSync(join(diagnosticDirectory(fx), files[0]), "utf8"));
  assert.equal(diagnostic.dispatchId, fx.dispatchId, label);
  assert.match(diagnostic.code, /^NGH[A-Z]*-[A-Z0-9-]+$/u, `${label}: ${diagnostic.code}`);
  if (expectedCode) assert.equal(diagnostic.code, expectedCode, label);
  assert.ok(stopped.stderr.includes(diagnostic.code), `${label}: the hook message names the persisted code -- ${stopped.stderr.slice(0, 300)}`);
}

test("(viii) SubagentHandback: a background child whose contract arrives only as its last SubagentHandback tool call (no last_assistant_message) is host-committed exactly once (PF-61)", () => {
  const fx = launchedBackground("handback-absent", "toolu_pf61_absent");
  fx.stopVariant = withTranscript([userRecord("Do the task."), proseRecord("Working."), handbackRecord(finalText(fx))], undefined);
  assertCommittedOnceAtStop(fx, "toolu_pf61_absent");
});

test("(ix) SubagentHandback: a last_assistant_message that is prose, not a contract, falls back to the child's own last handback (PF-61)", () => {
  const fx = launchedBackground("handback-prose", "toolu_pf61_prose");
  fx.stopVariant = withTranscript([userRecord("Do the task."), handbackRecord(finalText(fx))], "Delivered through the handback.");
  assertCommittedOnceAtStop(fx, "toolu_pf61_prose");
});

// PF-70 (PO decision 2026-10-30, "the last handback counts"): a child that writes more after its handback was refused
// with NGHR-FINAL-JSON although its work was finished. The later prose is not the contract; the latest handback of the
// whole transcript is, and the host commit still checks candidate, paths and working tree against it.
test("(ix-b) SubagentHandback: a handback followed by later assistant prose and a tool result is still host-committed exactly once (PF-70)", () => {
  const fx = launchedBackground("handback-then-prose", "toolu_pf70_after");
  fx.stopVariant = withTranscript([userRecord("Do the task."), handbackRecord(finalText(fx)), userRecord("handed back"), proseRecord("Afterwards I said more.")], undefined);
  assertCommittedOnceAtStop(fx, "toolu_pf70_after");
});

test("(x) SubagentHandback: an invalid or foreign handback, or a last handback that is not a contract, is refused, commits nothing and leaves a named diagnostic (PF-61)", () => {
  const fx = launchedBackground("handback-refused", "toolu_pf61_refused");
  const id = "toolu_pf61_refused";
  assertRefusedAtStop(fx, id, withTranscript([handbackRecord(contractWith(fx, { dispatchId: "FOREIGN-DISPATCH" }))], undefined), "foreign dispatchId");
  assertRefusedAtStop(fx, id, withTranscript([handbackRecord(contractWith(fx, { candidateCommit: "0".repeat(40) }))], undefined), "foreign candidate");
  assertRefusedAtStop(fx, id, withTranscript([handbackRecord("All done, nothing to see.")], undefined), "prose handback");
  assertRefusedAtStop(fx, id, withTranscript([handbackRecord(finalText(fx)), handbackRecord("not a contract")], "x"), "only the LAST handback counts");
  assertRefusedAtStop(fx, id, withTranscript([handbackRecord(finalText(fx), "Task")], undefined), "a valid contract carried by another tool name");
  assertRefusedAtStop(fx, id, withTranscript([proseRecord("Working."), userRecord(finalText(fx))], undefined), "a valid contract in a user record");
  assertRefusedAtStop(fx, id, withTranscript([], undefined), "an empty transcript");
});

test("(xi) D180b: after a non-succeeded return the stop-failure file is in the diagnostics directory and the host-commit directory holds none", () => {
  const fx = launchedBackground("d180b-location", "toolu_d180b_location");
  fx.stopVariant = withTranscript([handbackRecord("All done, nothing to see.")], undefined);
  const stopped = stopHook(fx, "toolu_d180b_location");
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.equal(stopFailureFiles(fx).length, 1, "one diagnostic in native-goldfish-host-diagnostics");
  assert.deepEqual(namespaceStopFailureFiles(fx), [], "the inventoried native-goldfish-host-commit directory holds no stop-failure file");
});

test("(xi) SubagentHandback: an unparsable, oversized or symlinked child transcript is refused as unsafe and commits nothing (PF-61)", { skip: process.platform === "win32" ? "needs symlink privileges" : false }, () => {
  const fx = launchedBackground("handback-unsafe", "toolu_pf61_unsafe");
  const id = "toolu_pf61_unsafe";
  const UNSAFE = "NGHR-CLAUDE-STOP-HANDBACK-UNSAFE";
  const valid = handbackRecord(finalText(fx));
  assertRefusedAtStop(fx, id, withTranscript([valid, "{this is not json"], undefined), "an unparsable transcript line", UNSAFE);
  assertRefusedAtStop(fx, id, withTranscript([proseRecord("x".repeat(33 * 1024 * 1024)), valid], undefined), "an oversized transcript", UNSAFE);
  const target = join(fx.stopDir, "elsewhere.jsonl");
  assertRefusedAtStop(fx, id, { lastMessage: undefined, prepare: (dir, name) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(target, `${JSON.stringify(valid)}\n`);
    rmSync(join(dir, name), { force: true });
    symlinkSync(target, join(dir, name));
  } }, "a symlinked transcript", UNSAFE);
});

test("(xii) SubagentHandback: a transcript reached through a symlinked subagents directory is refused as unsafe (PF-61)", { skip: process.platform === "win32" ? "needs symlink privileges" : false }, () => {
  const fx = launchedBackground("handback-dir-link", "toolu_pf61_dirlink");
  let linked = false;
  assertRefusedAtStop(fx, "toolu_pf61_dirlink", { lastMessage: undefined, prepare: (dir, name) => {
    if (!linked) { linked = true; const elsewhere = join(fx.stopDir, "elsewhere-subagents"); renameSync(dir, elsewhere); symlinkSync(elsewhere, dir); }
    writeTranscript(dir, name, [handbackRecord(finalText(fx))]);
  } }, "a symlinked subagents directory", "NGHR-CLAUDE-STOP-HANDBACK-UNSAFE");
});

test("(xii-b) CLD17-2a SubagentHandback: ~9 MiB transcript succeeds under 32 MiB cap while >32 MiB and unsafe inputs fail with typed detail", { skip: process.platform === "win32" ? "needs symlink privileges" : false }, () => {
  const UNSAFE = "NGHR-CLAUDE-STOP-HANDBACK-UNSAFE";
  const fx = launchedBackground("handback-9mib", "toolu_cld17_2a_9mib");
  fx.stopVariant = withTranscript([proseRecord("x".repeat(9 * 1024 * 1024)), handbackRecord(finalText(fx))], undefined);
  assertCommittedOnceAtStop(fx, "toolu_cld17_2a_9mib");

  const baseDir = join(fx.stopDir, "cld17-2a-unit");
  const sessionPath = join(baseDir, "sess.jsonl");
  const subagentsDir = join(baseDir, "sess", "subagents");
  const agentId = "unit1";
  const transcriptFile = join(subagentsDir, `agent-${agentId}.jsonl`);
  mkdirSync(subagentsDir, { recursive: true });
  writeTranscript(subagentsDir, `agent-${agentId}.jsonl`, [proseRecord("x".repeat(9 * 1024 * 1024)), handbackRecord("ok-9mib")]);
  assert.deepEqual(readSubagentHandbackMessage({ transcript_path: sessionPath, agent_id: agentId }), { ok: true, message: "ok-9mib" });
  assert.deepEqual(readSubagentHandbackMessage({ transcript_path: "relative.jsonl", agent_id: agentId }), { ok: false, code: UNSAFE, detail: "invalid-path" });
  writeTranscript(subagentsDir, `agent-${agentId}.jsonl`, ["{bad-json"]);
  assert.deepEqual(readSubagentHandbackMessage({ transcript_path: sessionPath, agent_id: agentId }), { ok: false, code: UNSAFE, detail: "json-parse-error" });
  writeTranscript(subagentsDir, `agent-${agentId}.jsonl`, [proseRecord("x".repeat(33 * 1024 * 1024)), handbackRecord("too-big")]);
  assert.deepEqual(readSubagentHandbackMessage({ transcript_path: sessionPath, agent_id: agentId }), { ok: false, code: UNSAFE, detail: "too-large" });
  const target = join(baseDir, "target.jsonl");
  writeFileSync(target, `${JSON.stringify(handbackRecord("sym"))}\n`);
  rmSync(transcriptFile, { force: true });
  symlinkSync(target, transcriptFile);
  assert.deepEqual(readSubagentHandbackMessage({ transcript_path: sessionPath, agent_id: agentId }), { ok: false, code: UNSAFE, detail: "symlink" });
  rmSync(transcriptFile, { force: true });
  mkdirSync(transcriptFile);
  assert.deepEqual(readSubagentHandbackMessage({ transcript_path: sessionPath, agent_id: agentId }), { ok: false, code: UNSAFE, detail: "io-error" });
  const altSubagents = join(baseDir, "alt-subagents");
  mkdirSync(altSubagents, { recursive: true });
  writeTranscript(altSubagents, `agent-${agentId}.jsonl`, [handbackRecord("mismatch")]);
  rmSync(subagentsDir, { recursive: true, force: true });
  symlinkSync(altSubagents, subagentsDir);
  assert.deepEqual(readSubagentHandbackMessage({ transcript_path: sessionPath, agent_id: agentId }), { ok: false, code: UNSAFE, detail: "realpath-mismatch" });
});

// D31: the generated briefing's return contract names the typed checkpoint, so a budget stop keeps the reservation live.
function renderedReturnContract() {
  const binding = { dispatchId: "D31-RETURN", candidateCommit: "a".repeat(40), allowedPaths: ["src/a.mjs", "src/b.mjs"] };
  const generated = { binding, block: "BLOCK", skeleton: "### 2. Context files\n\n{{CONTEXT_FILES}}\n### 6. Dispatch metadata\n\n- Meta.\n" };
  const calibration = { path: "project/pipeline.json", project: "p", handover: "docs/state.md", verify: null };
  const pkg = { title: "T", goal: "G", context: ["`x` — y."], ac: "AC-1", check: "src/a.mjs", targeted: ["`node --test src/a.mjs`"] };
  const text = renderGoldfishBriefing(pkg, generated, calibration).text;
  return { binding, text, paragraph: text.split("\n").find((line) => line.startsWith("`outcome` is `succeeded`")) ?? "" };
}
const exampleWith = (text, patch) => {
  const json = /```json\n(.*)\n```/u.exec(text)[1];
  return JSON.stringify({ ...JSON.parse(json), ...patch });
};

test("(xiii) D31: the built briefing tells the Goldfish to return outcome checkpoint with a continuation card at a budget stop", () => {
  const { paragraph } = renderedReturnContract();
  assert.match(paragraph, /`checkpoint`/u);
  assert.match(paragraph, /continuation card/u);
  assert.match(paragraph, /done, remaining, next step/u);
  assert.match(paragraph, /Never invent another `outcome` word/u);
});

test("(xiv) D31, C29 K-36: no stop is a plain-text report; a stop before any edit is the checkpoint JSON with changedPaths [], and the host admits it", () => {
  const { paragraph, binding, text } = renderedReturnContract();
  assert.doesNotMatch(paragraph, /otherwise stop and return a plain-text stop report instead of the JSON/u);
  assert.doesNotMatch(paragraph, /plain-text stop report is the one legal form/u, "Glossover K-36: the host never read that form; it failed NGHR-FINAL-JSON");
  assert.match(paragraph, /no file at all has been changed[^.]*`checkpoint` and `changedPaths` `\[\]`/u);
  // C71 O2 re-pin: the example now shows the optional `followUps` key, and a checkpoint is refused with it (follow-ups-not-on-success), so a checkpoint built from the example drops it, as the paragraph says.
  const noChange = exampleWith(text, { outcome: "checkpoint", report: "Stopped on a stop condition before any edit. CONTINUATION CARD -- done: recon; remaining: all; next step: coordinator decides.", changedPaths: [], followUps: undefined });
  const stopped = validateNativeGoldfishFinal(noChange, { binding, allowCheckpoint: true });
  assert.equal(stopped.ok, true, JSON.stringify(stopped));
  assert.deepEqual(stopped.final.changedPaths, []);
  const emptySuccess = validateNativeGoldfishFinal(exampleWith(text, { report: "report", changedPaths: [] }), { binding, allowCheckpoint: true });
  assert.equal(emptySuccess.ok, false, "a success still names the files it changed");
  assert.equal(emptySuccess.detail?.condition, "changed-paths-empty");
});

test("(xv) D31: the briefing's JSON example still validates with outcome succeeded", () => {
  const { binding, text } = renderedReturnContract();
  const final = exampleWith(text, { report: "report", changedPaths: ["src/a.mjs"] });
  const checked = validateNativeGoldfishFinal(final, { binding });
  assert.equal(checked.ok, true, checked.code);
  assert.equal(checked.final.outcome, "succeeded");
});

test("(xvi) D31: a hand-built checkpoint final with changedPaths validates on the SubagentStop route only", () => {
  const { binding, text } = renderedReturnContract();
  // C71 O2 re-pin: same reason as (xiv): the checkpoint is built from the example without its optional `followUps` key.
  const final = exampleWith(text, { outcome: "checkpoint", report: "done: a; remaining: b; next step: c", changedPaths: ["src/a.mjs"], followUps: undefined });
  const checked = validateNativeGoldfishFinal(final, { binding, allowCheckpoint: true });
  assert.equal(checked.ok, true, checked.code);
  assert.equal(checked.final.outcome, "checkpoint");
  assert.equal(validateNativeGoldfishFinal(final, { binding }).ok, false);
});

test("(xvii) C71 O2: the paragraph lets a delivered task succeed with followUps on the SubagentStop route, and a checkpoint that keeps the key is refused as the paragraph says", () => {
  const { binding, text, paragraph } = renderedReturnContract();
  assert.match(paragraph, /every targeted check that is not green is either \(a\) red on the briefed base commit too[^.]*or \(b\) red only because a file outside the write scope pins the old behaviour/u);
  assert.match(paragraph, /and without `followUps`/u);
  const delivered = validateNativeGoldfishFinal(exampleWith(text, { report: "delivered; one check is red at the base too", changedPaths: ["src/a.mjs"], followUps: ["check X: red at the base, case ids a, b"] }), { binding, allowCheckpoint: true });
  assert.equal(delivered.ok, true, JSON.stringify(delivered));
  assert.equal(delivered.final.outcome, "succeeded");
  assert.deepEqual(delivered.final.followUps, ["check X: red at the base, case ids a, b"]);
  const kept = validateNativeGoldfishFinal(exampleWith(text, { outcome: "checkpoint", report: "done: a; remaining: b; next step: c", changedPaths: ["src/a.mjs"] }), { binding, allowCheckpoint: true });
  assert.equal(kept.ok, false);
  assert.equal(kept.detail?.condition, "follow-ups-not-on-success");
});
