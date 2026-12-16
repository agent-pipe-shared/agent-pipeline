#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-dispatch.mjs — hook-level suite.
 *
 * The unit-level rules live in ../lib/dispatch-policy.test.mjs. These cases prove the hook
 * around them: that it reads the real tool-input shape, that it blocks rather than warns,
 * and that it fails open on everything it cannot parse.
 *
 * GD8/GD9 read the real shipped templates rather than a hand-written stand-in, for the same
 * reason as dispatch-policy.test.mjs DP11/DP12: a hand-written fixture is what let the F1
 * adjacency bug ship green while every real template-built dispatch was refused.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ADVISOR_PROHIBITION_AUDIT_SCHEMA,
  ADVISOR_PROHIBITION_DENIAL_CODE,
  ADVISOR_PROHIBITION_LINE,
  advisorProhibitionDisposition,
  persistAdvisorProhibitionAudit,
  persistPendingAdvisorProhibitionBindings,
  prepareAdvisorProhibitionBindings,
  resolvePendingAdvisorProhibitionBinding,
} from "../lib/advisor-prohibition-binding.mjs";
import { evaluateAdvisorProhibitionGuard } from "./guard-advisor-prohibition.mjs";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { recordConsentGiven } from "../lib/onboarding-consent-marker.mjs";
import { recordOnboardingConsent } from "../scripts/onboarding-consent-mark.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { nativeContractFixtureParent, nativeContractFixtureRepositoryRoot, prepareApprovedItemCourseFixture } from "../lib/test-item-approved-course-fixture.mjs";
import { runDispatchBriefing } from "../scripts/dispatch-briefing.mjs";
import { resolveGovernedItemQueue } from "../lib/native-goldfish-host-state.mjs";

// NOTE, deliberately absent: no module-scope `import { extractWorkflowDispatches } from
// "./guard-dispatch.mjs"` here. That shape was tried and removed (NVA-B-GD16HARDEN-1): if the
// entrypoint gate ever regressed to executing the hook body on import (reading stdin, calling
// process.exit), such an import would silently terminate the whole test process during module
// evaluation, before a single `check(...)` call ran -- and under `node --test`, a file with no
// `test()` calls that exits 0 is reported as ONE PASSING TEST, with none of GD1-GD19's own
// checks having run. That is the exact silent-disarm shape this hook package exists to catch,
// reproduced inside the guard's own suite. GD16 below instead spawns a CHILD process to import
// the module and call the function, so a regression of that shape makes GD16 fail loudly
// (missing success marker) rather than silently vanish the whole file's coverage.
const GUARD = fileURLToPath(new URL("./guard-dispatch.mjs", import.meta.url));
const ADVISOR_GUARD = fileURLToPath(new URL("./guard-advisor-prohibition.mjs", import.meta.url));
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".."); mkdirSync(join(repoRoot, "scratch"), { recursive: true }); // a fresh checkout has no scratch/
const bindingRepo = mkdtempSync(join(repoRoot, "scratch", "guard-dispatch-binding-"));
execFileSync("git", ["init", "-q"], { cwd: bindingRepo });
mkdirSync(join(bindingRepo, ".claude"), { recursive: true });
recordConsentGiven({ rootDir: bindingRepo });
assert.equal(observeGovernanceScope({ rootDir: bindingRepo }).requiresEnforcement, true,
  "guard fixture must be admitted through canonical governance enrollment");
process.once("exit", () => rmSync(bindingRepo, { recursive: true, force: true }));

function filledTemplateBody(relativePath) {
  const raw = readFileSync(join(repoRoot, relativePath), "utf8");
  const marker = "COPY EVERYTHING BELOW THIS LINE\n-->";
  const markerIndex = raw.indexOf(marker);
  assert.ok(markerIndex >= 0, `${relativePath}: copy marker not found -- template shape changed`);
  let body = raw.slice(markerIndex + marker.length);
  body = body.replace(/\{\{MODEL_ID\}\}/g, "claude-opus-5");
  body = body.replace(/\{\{EFFORT\}\}/g, "max");
  body = body.replace(/\{\{MODEL_EFFORT[^{}]*\}\}/g, "claude-sonnet-5 / medium");
  body = body.replace(/\{\{TOOL_BUDGET[^{}]*\}\}/g, "≤24 tool uses");
  body = body.replace(/\{\{[^{}]*\}\}/g, "FILLED");
  return body;
}

const cases = [];
function register(name, run) {
  const id = `GD${String(cases.length + 1).padStart(2, "0")}`;
  cases.push({ id, name, run });
}
function run(payload, projectDir = bindingRepo) {
  const res = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify(payload), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
  return { code: res.status, stderr: res.stderr ?? "" };
}
function check(id, payload, expectExit, { stderrIncludes, projectDir } = {}) {
  register(id, () => {
    const { code, stderr } = run(payload, projectDir);
    assert.equal(code, expectExit, `exit ${code} (expected ${expectExit}) -- ${stderr.trim().slice(0, 200)}`);
    for (const needle of [].concat(stderrIncludes ?? [])) assert.ok(stderr.includes(needle), `stderr missing "${needle}"`);
  });
}
function manualCheck(id, fn) {
  register(id, fn);
}

const BLOCK = 2, ALLOW = 0;

const CLEAN_CRITIC = [
  "Independent Critic review. Build your own input from the references below.",
  "DIFF RANGE: 754b32b..1568fe3",
  "SPEC: specs/sprint-nova-epic/spec.md",
  "GUARDRAILS: guardrails/global.md",
  "EVIDENCE ARTIFACTS: evidence/verify-latest.json",
  "TASK FRAME: risk class high; Ruleset-SHA: 0f38b425; Model: claude-opus-5.",
  "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
].join("\n");
function nativeCodexWorkerPrompt(extra = {}) {
  const binding = { schema: "pipeline.native-goldfish-host-briefing.v2", dispatchId: "GD-CODEX-WORKER",
    candidateCommit: "a".repeat(40), candidateTree: "b".repeat(40), runner: "codex",
    role: "pipeline-core:goldfish-implementor", nativeAgentType: "worker", model: "gpt-6-luna", effort: "high",
    rulesetSha: "c".repeat(64), allowedPaths: ["src/change.mjs"],
    criticDecision: { schema: "pipeline.critic-required-decision.v1",
      trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
        diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" }, ...extra };
  return `<!-- pipeline-native-goldfish-host-commit:v2\n${JSON.stringify(binding)}\n-->\nNATIVE HOST-COMMIT RULE: Do not run git add, git commit, or write a dispatch-record; return the exact JSON contract below and leave all changes uncommitted for the host.`;
}

// D185 (90fa209cf, b206d17cb): a productive Goldfish dispatch is admitted only with a briefing from the generator, so this case
// (D183 never weakened) builds its Codex worker briefing with the real generator, run in process with an injected ruleset
// identity and Codex route, on a production approved-course fixture. The intent is unchanged: a complete dispatched Codex
// briefing publishes one native pending binding; a candidate that no longer matches the fixture HEAD blocks launch with the
// typed NGHS-CANDIDATE-MISMATCH and publishes nothing.
const generatedRoots = [];
process.once("exit", () => { for (const root of generatedRoots) rmSync(root, { recursive: true, force: true }); });
function generatedCodexFixture(label, { effort = "high" } = {}) {
  const root = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), `guard-dispatch-native-${label}-`)));
  generatedRoots.push(root);
  const pipelineUserSource = readFileSync(join(nativeContractFixtureRepositoryRoot(), "pipeline.user.yaml"), "utf8").replace("gates:\n", "gates:\n  human_approval: chat\n");
  prepareApprovedItemCourseFixture({ root, pipelineUserSource, calibrationExtra: { handover: "docs/state.md" } });
  recordConsentGiven({ rootDir: root });
  assert.equal(observeGovernanceScope({ rootDir: root }).requiresEnforcement, true,
    "native fixture must be admitted through canonical governance enrollment");
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch", "pkg.json"), JSON.stringify({
    id: "GD15N-CODEX-WORKER", item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", runner: "codex", modelId: "gpt-6-luna", modelWhy: "role default",
    check: "src/change.test.mjs", paths: ["src/change.mjs"], spec: "specs/unit/spec.md", title: "Fixture title", ac: "AC-1", goal: "Fixture goal text.",
    context: ["`src/change.mjs` -- the module."], targeted: ["`node --test src/change.test.mjs` (green)"], forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
  }));
  const built = runDispatchBriefing(["build", "--root", root, "--package", "scratch/pkg.json"], {
    observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "c".repeat(64) } } }),
    resolveBaseline: () => ({ status: "ready", entries: [] }),
    codexRoute: (taskRoute) => ({ taskRoute, runner: "codex", role: "worker", effort, state: "default", selector: { kind: "model-id", value: "gpt-6-luna" } }),
  });
  assert.equal(built.ok, true, `the generator must build the fixture briefing -- ${JSON.stringify(built).slice(0, 300)}`);
  return { root, text: built.text };
}
// C66 WP-6: a SECOND generated Codex briefing (another dispatch id and write scope) of the same fixture repository, for the launch handshake.
function secondCodexBriefing(root) {
  writeFileSync(join(root, "scratch", "pkg2.json"), JSON.stringify({
    id: "GD15N-CODEX-SECOND", item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", runner: "codex", modelId: "gpt-6-luna", modelWhy: "role default",
    check: "src/change.test.mjs", paths: ["src/second.mjs"], newFiles: ["src/second.mjs"], spec: "specs/unit/spec.md", title: "Second fixture title", ac: "AC-1", goal: "Second fixture goal text.",
    context: ["`src/second.mjs` -- the second module."], targeted: ["`node --test src/change.test.mjs` (green)"], forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
  }));
  const built = runDispatchBriefing(["build", "--root", root, "--package", "scratch/pkg2.json"], {
    observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "c".repeat(64) } } }),
    resolveBaseline: () => ({ status: "ready", entries: [] }),
    codexRoute: (taskRoute) => ({ taskRoute, runner: "codex", role: "worker", effort: "high", state: "default", selector: { kind: "model-id", value: "gpt-6-luna" } }),
  });
  assert.equal(built.ok, true, `the generator must build the second fixture briefing -- ${JSON.stringify(built).slice(0, 300)}`);
  return built.text;
}
const pendingCodexFiles = (root) => {
  const privateDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
  return existsSync(privateDir) ? readdirSync(privateDir).filter((name) => name.startsWith("pending-codex-") && name.endsWith(".json")).map((name) => join(privateDir, name)) : [];
};
manualCheck("GD15n prepare a native pending binding for a complete dispatched Codex briefing and block failed preparation", () => {
  const sessionId = "gd15n-session";
  const { root, text } = generatedCodexFixture("positive");
  const candidateCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  assert.equal((text.match(new RegExp("<" + "!-- pipeline-native-goldfish-host-commit:v[123]", "gu")) ?? []).length, 1,
    "the dispatched message must contain only its selected binding");
  assert.equal((text.match(/NATIVE HOST-COMMIT RULE: Do not run git add, git commit, or write a dispatch-record;/gu) ?? []).length, 1,
    "the dispatched message must contain exactly one host directive");
  const positive = run({ tool_name: "spawn_agent", tool_use_id: "gd15n-positive", session_id: sessionId, cwd: root,
    tool_input: { agent_type: "worker", message: text } }, root);
  assert.equal(positive.code, ALLOW, `complete generated briefing should prepare before launch: ${positive.stderr}`);
  const pendingFiles = pendingCodexFiles(root);
  assert.equal(pendingFiles.length, 1, "successful preparation must publish one native pending state");
  const pending = JSON.parse(readFileSync(pendingFiles[0], "utf8"));
  // A generated, item-governed briefing publishes the configured-route state schema (the bare v1 schema was the hand-built shape).
  assert.equal(pending.schema, "pipeline.native-goldfish-host-state.v3");
  assert.equal(pending.binding.dispatchId, "GD15N-CODEX-WORKER");
  assert.equal(pending.binding.adapterVersion, 2);
  assert.equal(pending.binding.nativeAgentType, "worker");
  assert.equal(pending.binding.candidateCommit, candidateCommit);

  // The candidate moves after the briefing is generated, on the briefing's own path. QG-04, candidate 23 (PO tile 2026-11-09): a move outside
  // the briefing's paths now admits, so the refusal this case pins comes from the queue admission; failure still blocks launch and publishes nothing.
  const stale = generatedCodexFixture("negative");
  writeFileSync(join(stale.root, "src", "change.mjs"), "export const moved = 'head moved after the briefing was generated';\n");
  execFileSync("git", ["add", "--", "src/change.mjs"], { cwd: stale.root });
  execFileSync("git", ["-c", "user.name=Pipeline Fixture", "-c", "user.email=pipeline-fixture@example.invalid", "commit", "-q", "-m", "move the candidate"], { cwd: stale.root });
  const failed = run({ tool_name: "spawn_agent", tool_use_id: "gd15n-negative", session_id: sessionId, cwd: stale.root,
    tool_input: { agent_type: "worker", message: stale.text } }, stale.root);
  assert.equal(failed.code, BLOCK, `failed native preparation must block launch: ${failed.stderr}`);
  assert.ok(failed.stderr.includes("SQ-ITEM-CANDIDATE-DRIFT"), `typed preparation failure missing: ${failed.stderr}`);
  assert.equal(pendingCodexFiles(stale.root).length, 0, "failed preparation must not publish a pending state");
});
check("GD15k block a marked Codex worker when its native type differs from the binding", {
  tool_name: "spawn_agent", tool_input: { agent_type: "goldfish-implementor", message: nativeCodexWorkerPrompt() },
}, BLOCK, { stderrIncludes: ["NGHR-NATIVE-AGENT-TYPE"], projectDir: repoRoot });
check("GD15l block a marked Codex worker binding with an unknown field", {
  tool_name: "spawn_agent", tool_input: { agent_type: "worker", message: nativeCodexWorkerPrompt({ unexpected: true }) },
}, BLOCK, { stderrIncludes: ["NGHR-BRIEFING-SHAPE"], projectDir: repoRoot });
// GD15m runs in its own governed fixture with no active feature, not in `repoRoot`: the live repository's State
// carries an approved feature, and the guard then demands that feature's untracked, gitignored slice-queue.json
// (SQ-DELIVERY-COURSE-ABSENT) before it reaches the briefing check, so the case was green only in the one checkout
// that owns that file and red in every fresh clone (K144).
manualCheck("GD15m check a marked worker packet against the functional Goldfish briefing", () => {
  const fixture = mkdtempSync(join(repoRoot, "scratch", "guard-dispatch-native-incomplete-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: fixture });
    execFileSync("git", ["config", "user.name", "Pipeline Fixture"], { cwd: fixture });
    execFileSync("git", ["config", "user.email", "pipeline-fixture@example.invalid"], { cwd: fixture });
    recordConsentGiven({ rootDir: fixture });
    assert.equal(observeGovernanceScope({ rootDir: fixture }).requiresEnforcement, true,
      "native fixture must be admitted through canonical governance enrollment");
    mkdirSync(join(fixture, ".claude"), { recursive: true });
    writeFileSync(join(fixture, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(fixture, ".claude", "pipeline-state.json"), `${JSON.stringify({ schema: "pipeline.state.v0" })}\n`);
    execFileSync("git", ["add", "--", ".agent-pipeline/onboarding-consent.json", ".claude/pipeline.yaml", ".claude/pipeline-state.json"], { cwd: fixture });
    execFileSync("git", ["commit", "-q", "-m", "fixture candidate"], { cwd: fixture });
    const { code, stderr } = run({ tool_name: "spawn_agent", tool_input: { agent_type: "worker", message: nativeCodexWorkerPrompt() } }, fixture);
    assert.equal(code, BLOCK, `exit ${code} (expected ${BLOCK}) -- ${stderr.trim().slice(0, 200)}`);
    // D185 (90fa209cf): the generated-briefing check runs before the completeness check, so a marked worker packet that is not
    // the generator's output is refused DBG-GENERATED-BRIEFING-REQUIRED; DISPATCH-INCOMPLETE-BRIEFING stays pinned in
    // lib/dispatch-policy.test.mjs. The packet is still never admitted as a functional Goldfish briefing.
    assert.ok(stderr.includes("BLOCKED (guard-dispatch): DBG-GENERATED-BRIEFING-REQUIRED"), `stderr missing "DBG-GENERATED-BRIEFING-REQUIRED" -- ${stderr.trim().slice(0, 200)}`);
  } finally { rmSync(fixture, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// G20-63 (candidate 20d; measured 2026-11-08, Codex CLI 0.167.0): Codex runs no PreToolUse hook for spawn_agent, so the governed
// admission above never ran there. The agent-run prepare command performs that same admission (it spawns this guard with a
// synthetic spawn_agent hook input) before spawn_agent; SubagentStart then binds the child to the prepared pending state and
// SubagentStop host-commits it. These cases are written from the criterion (AC-108: a governed Goldfish is host-committed and its
// slice integrated), not from the implementation.
const PREPARE = fileURLToPath(new URL("../scripts/codex-native-dispatch-prepare.mjs", import.meta.url));
const HOST = fileURLToPath(new URL("./native-goldfish-host.mjs", import.meta.url));
const CODEX_SESSION = "g2063-codex-session";
const PREPARED_TOKEN = /^prepared-codex-[a-f0-9]{64}$/u;
function codexEnv(root, session = CODEX_SESSION) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, CODEX_THREAD_ID: session };
  delete env.CODEX_SESSION_ID;
  return env;
}
function runPrepare(root, briefingRelative, session = CODEX_SESSION, extraEnv = {}) {
  const res = spawnSync(process.execPath, [PREPARE, "prepare", "--root", root, "--briefing", briefingRelative], { encoding: "utf8", env: { ...codexEnv(root, session), ...extraEnv } });
  let json = null;
  try { json = JSON.parse(res.stdout.trim().split("\n").filter(Boolean).at(-1) ?? ""); } catch { /* the assertion below names it */ }
  return { code: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "", json };
}
function runHost(root, input, session = CODEX_SESSION) {
  const res = spawnSync(process.execPath, [HOST, "--runner", "codex"], { input: JSON.stringify({ session_id: session, cwd: root, ...input }), encoding: "utf8", env: codexEnv(root, session) });
  return { code: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}
const preparedFixture = (label) => {
  const fixture = generatedCodexFixture(label);
  writeFileSync(join(fixture.root, "scratch", "briefing-prep.md"), fixture.text);
  return fixture;
};
const routeRecordPath = (root) => join(root, "evidence", "dispatch-route-GD15N-CODEX-WORKER.json");
const queueRows = (root) => {
  const governed = resolveGovernedItemQueue({ root });
  return governed.status === "required" ? governed.normalized.slices.map((row) => row.id) : [];
};
manualCheck("GDW05 G20-63 the Codex prepare command admits a generated item briefing and writes the route record, the queue row and the pending state", () => {
  const { root, text } = preparedFixture("prepare-admit");
  assert.equal(queueRows(root).length, 0, "the fixture has no delivery course before the first admission");
  const prepared = runPrepare(root, "scratch/briefing-prep.md");
  assert.equal(prepared.code, 0, `prepare must admit a generated item briefing: ${prepared.stdout} ${prepared.stderr}`);
  assert.equal(prepared.json.status, "prepared");
  assert.equal(prepared.json.spawn_agent.agent_type, "worker");
  assert.equal(prepared.json.spawn_agent.message, text, "the message is the verified briefing bytes");
  // C66 TA1 (T8): a Goldfish child starts from its briefing alone, like the Critic path; it must not inherit the parent's history.
  assert.equal(prepared.json.spawn_agent.fork_turns, "none", "the Goldfish spawn carries fork_turns none");
  assert.match(prepared.json.preparedToken, PREPARED_TOKEN);
  assert.equal(prepared.json.dispatchId, "GD15N-CODEX-WORKER");
  assert.equal(pendingCodexFiles(root).length, 1, "one native pending state");
  assert.ok(existsSync(routeRecordPath(root)), "the briefing route record is written");
  assert.deepEqual(queueRows(root).includes("GD15N-CODEX-WORKER"), true, "the governed queue row is written");
  const pending = JSON.parse(readFileSync(pendingCodexFiles(root)[0], "utf8"));
  assert.equal(pending.sessionId, CODEX_SESSION, "the pending state is bound to the Codex session");
  assert.equal(pending.binding.nativeAgentType, "worker");
});
// C73 S4a (AC-264 closest accepted criterion; Codex greenfield 2026-11-30): the prepare answer did not print the exact spawn arguments, so the run guessed model and effort.
manualCheck("GDW05b C73 S4a prepare prints the exact spawn call as one copyable block: agent type, model id, reasoning effort and the briefing, equal to the briefing's own binding", () => {
  const { root, text } = preparedFixture("prepare-spawn-call");
  const prepared = runPrepare(root, "scratch/briefing-prep.md");
  assert.equal(prepared.code, 0, `${prepared.stdout} ${prepared.stderr}`);
  const call = prepared.json.spawnCall;
  assert.equal(typeof call, "string", "one block");
  assert.equal(call.split("\n").length, 1, "a single line, copyable as it stands");
  for (const part of ['agent_type="worker"', 'model="gpt-6-luna"', 'reasoning_effort="high"', 'fork_turns="none"']) assert.ok(call.includes(part), `${part} in ${call}`);
  assert.ok(call.includes("scratch/briefing-prep.md"), "names the briefing file");
  assert.equal(prepared.json.spawn_agent.message, text, "the existing fields are unchanged");
  assert.equal(prepared.json.spawn_agent.model, undefined, "the existing spawn_agent object is not widened");
  assert.deepEqual(prepared.json.routeReadiness, {
    role: "worker",
    isolation: "worktree-or-disjoint-scope",
    allowedPathsCount: 2,
    routeFilePresent: true,
    lossRecovery: "If the child loses its dispatch route or hits stage-0, stop that attempt immediately and re-run prepare + spawn_agent fresh from the same bound briefing; never hand-edit in the coordinator.",
  });
  // C75 M1 (T-C9 follow-up): the host-commit wait is also printed as a command action, so the recorded onboarding consent covers it at the output edge, with its escalation
  // justification; the plain string stays. Without a recorded yes nothing is claimed as covered.
  const wait = prepared.json.hostCommitWaitAction;
  assert.equal(wait?.kind, "command", "the wait is a command action");
  assert.equal(wait.argv.at(-1), prepared.json.hostCommitWaitCommand.split(" ").at(-1), "the same --after as the printed command");
  assert.ok(prepared.json.hostCommitWaitCommand.includes("wait-host-commit.mjs"), "the plain string is unchanged");
  assert.equal(wait.requiresConfirmation, true, "no recorded consent: not covered");
  assert.equal(wait.escalationJustification, undefined);
  recordOnboardingConsent(root, CODEX_SESSION, "yes", "2026-12-02T10:00:00.000Z");
  const covered = runPrepare(root, "scratch/briefing-prep.md");
  assert.equal(covered.code, 0, `${covered.stdout} ${covered.stderr}`);
  assert.equal(covered.json.hostCommitWaitAction.requiresConfirmation, false, "the recorded consent covers the wait");
  assert.equal(covered.json.hostCommitWaitAction.coveredBy.step, "dispatch-prepare");
  assert.match(covered.json.hostCommitWaitAction.escalationJustification, /^covered by the user's recorded onboarding consent \(\.claude\/\.pipeline-install-consent-[^)]+\.json\): prepare a Goldfish dispatch, wait for its host commit; no further approval before the design approval$/u);
  assert.equal(covered.json.spawn_agent.message, text, "the covered answer carries the briefing bytes unchanged");
});
manualCheck("GDW06 G20-63 prepare refuses an unmarked briefing, a non-Goldfish carrier and a tampered generated briefing with the guard's codes and leaves no state", () => {
  const { root, text } = preparedFixture("prepare-refuse");
  writeFileSync(join(root, "scratch", "handwritten.md"), "### 1. Goal\nA hand-written Goldfish briefing without the generator binding.\n");
  const unmarked = runPrepare(root, "scratch/handwritten.md");
  assert.equal(unmarked.code, 2, `an unmarked briefing is refused: ${unmarked.stdout}`);
  assert.equal(unmarked.json.status, "rejected");
  assert.equal(unmarked.json.code, "DISPATCH-WRITE-CARRIER-REQUIRED", "a briefing that names no Goldfish carrier is refused with the guard's carrier code");
  assert.match(unmarked.json.reason, /pipeline-core/u, "the guard's own repair text is carried");
  writeFileSync(join(root, "scratch", "tampered.md"), text.replace("Fixture goal text.", "Fixture goal text, edited by hand."));
  const tampered = runPrepare(root, "scratch/tampered.md");
  assert.equal(tampered.code, 2, `a hand-edited generated briefing is refused: ${tampered.stdout}`);
  assert.equal(tampered.json.status, "rejected");
  assert.match(tampered.json.code, /^DBG-/u, `the generated-briefing guard code is kept: ${tampered.json.code}`);
  assert.equal(pendingCodexFiles(root).length, 0, "a refusal leaves no pending state");
  assert.equal(existsSync(routeRecordPath(root)), false, "a refusal leaves no route record");
  assert.equal(queueRows(root).length, 0, "a refusal leaves no queue row");
});
manualCheck("GDW07 G20-63 preparing one briefing twice, and a later PreToolUse admission of it, write no second queue row or pending state", () => {
  const { root, text } = preparedFixture("prepare-idempotent");
  const first = runPrepare(root, "scratch/briefing-prep.md");
  assert.equal(first.code, 0, `${first.stdout} ${first.stderr}`);
  const stateBefore = readFileSync(pendingCodexFiles(root)[0], "utf8");
  const second = runPrepare(root, "scratch/briefing-prep.md");
  assert.equal(second.code, 0, `a second prepare of the same briefing is admitted: ${second.stdout} ${second.stderr}`);
  assert.equal(second.json.preparedToken, first.json.preparedToken, "the token is a function of the briefing");
  assert.equal(pendingCodexFiles(root).length, 1, "no second pending state");
  assert.equal(queueRows(root).filter((id) => id === "GD15N-CODEX-WORKER").length, 1, "no second queue row");
  assert.equal(readFileSync(pendingCodexFiles(root)[0], "utf8"), stateBefore, "the first pending state is untouched");
  const late = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "spawn_agent", tool_use_id: "g2063-late-pretooluse", session_id: CODEX_SESSION, cwd: root,
    tool_input: { agent_type: "worker", message: text } }), encoding: "utf8", env: codexEnv(root) });
  assert.equal(late.status, ALLOW, `a PreToolUse admission of the prepared briefing is idempotent: ${late.stderr}`);
  assert.equal(pendingCodexFiles(root).length, 1, "the PreToolUse admission wrote no second pending state");
  assert.equal(queueRows(root).filter((id) => id === "GD15N-CODEX-WORKER").length, 1);
});
manualCheck("GDW08 G20-63 a Codex SubagentStart binds a prepared child and an unprepared worker child gets a model-visible notice", () => {
  const { root } = preparedFixture("start-bind");
  const start = { hook_event_name: "SubagentStart", agent_id: "g2063-agent-1", agent_type: "worker", model: "gpt-6-luna" };
  // Governed feature in implementation, nothing prepared: the child is told its work will not be integrated.
  const unprepared = runHost(root, start);
  assert.equal(unprepared.code, 0, "a SubagentStart hook never blocks");
  const notice = JSON.parse(unprepared.stdout).hookSpecificOutput;
  assert.equal(notice.hookEventName, "SubagentStart");
  assert.match(notice.additionalContext, /will not be (?:host-committed|integrated)/u);
  assert.match(notice.additionalContext, /codex-native-dispatch-prepare\.mjs prepare/u, "the notice names the prepare command");
  assert.match(notice.additionalContext, /spawn_agent/u);
  // A child that is not a worker (an explorer) gets no notice.
  assert.equal(runHost(root, { ...start, agent_id: "g2063-agent-x", agent_type: "explorer" }).stdout, "", "a non-worker child gets no notice");
  // Prepared: the same start binds and prints no notice.
  assert.equal(runPrepare(root, "scratch/briefing-prep.md").code, 0);
  const bound = runHost(root, start);
  assert.equal(bound.code, 0);
  assert.equal(bound.stdout, "", "a bound child gets no notice");
  const privateDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
  assert.equal(readdirSync(privateDir).filter((name) => name.startsWith("agent-codex-")).length, 1, "the start wrote its agent binding to the prepared pending state");
});
manualCheck("GDW09 G20-63 the SubagentStop finalizer host-commits the Codex child bound to a prepared dispatch", () => {
  const { root } = preparedFixture("stop-commit");
  for (const [key, value] of [["user.name", "Fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"]]) execFileSync("git", ["config", key, value], { cwd: root });
  const candidate = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  assert.equal(runPrepare(root, "scratch/briefing-prep.md").code, 0);
  const start = { hook_event_name: "SubagentStart", agent_id: "g2063-agent-2", agent_type: "worker", model: "gpt-6-luna" };
  assert.equal(runHost(root, start).code, 0);
  writeFileSync(join(root, "src", "change.mjs"), "// G20-63 prepared Codex child change\nexport const value = 'expected';\n");
  const last = JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: "GD15N-CODEX-WORKER", candidateCommit: candidate, outcome: "succeeded",
    report: "Implemented the fixture change.", changedPaths: ["src/change.mjs"] });
  const stop = runHost(root, { hook_event_name: "SubagentStop", agent_id: "g2063-agent-2", agent_type: "worker", model: "gpt-6-luna", last_assistant_message: last });
  assert.equal(stop.code, 0, stop.stderr);
  assert.match(stop.stderr, /Goldfish host commit verified/u, `the stop host-commits the prepared child: ${stop.stderr}`);
  const message = execFileSync("git", ["log", "-1", "--format=%B"], { cwd: root, encoding: "utf8" });
  assert.match(message, /Dispatch: GD15N-CODEX-WORKER \(goldfish\)/u);
  assert.notEqual(execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), candidate, "HEAD moved by the host commit");
});

// C66 WP-6 (AC-175; greenfield F4: Codex children ran unbound when several prepared dispatches were open at once). These cases are written from the
// plan's S2/S3 changes, not from the implementation: the launch handshake is serial (one unclaimed prepared dispatch per session), a route mismatch is
// refused at preparation before any state exists, and the by-reference spawn message is off unless the route switch says it is supported.
const privateStateNames = (root) => readdirSync(join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit")).sort();
manualCheck("GDW10 C66-WP6 the Codex launch handshake refuses a second prepare while the first prepared dispatch is unclaimed and admits it once that child started", () => {
  const { root } = preparedFixture("handshake");
  writeFileSync(join(root, "scratch", "briefing-second.md"), secondCodexBriefing(root));
  const first = runPrepare(root, "scratch/briefing-prep.md");
  assert.equal(first.code, 0, `${first.stdout} ${first.stderr}`);
  const stateBefore = privateStateNames(root), queueBefore = queueRows(root).join(",");
  const refused = runPrepare(root, "scratch/briefing-second.md");
  assert.equal(refused.code, 2, `a second dispatch is refused while the first is unclaimed: ${refused.stdout}`);
  assert.equal(refused.json.status, "rejected");
  assert.equal(refused.json.code, "CODEX-PREPARE-UNCLAIMED-PENDING");
  assert.match(refused.json.reason, /GD15N-CODEX-WORKER/u, "the refusal names the dispatch that is still unclaimed");
  assert.match(refused.json.repair, /spawn_agent/u, "the repair says to spawn the prepared dispatch first");
  assert.match(refused.json.repair, /parallel/u, "the repair says workers still run in parallel");
  assert.deepEqual(privateStateNames(root), stateBefore, "a refusal leaves no state: no pending state, no association");
  assert.equal(queueRows(root).join(","), queueBefore, "a refusal writes no queue row");
  assert.equal(existsSync(join(root, "evidence", "dispatch-route-GD15N-CODEX-SECOND.json")), false, "a refusal writes no route record");
  assert.equal(runPrepare(root, "scratch/briefing-prep.md").code, 0, "preparing the SAME dispatch again stays idempotent and is not a second dispatch");
  const start = { hook_event_name: "SubagentStart", agent_id: "c66wp6-agent-1", agent_type: "worker", model: "gpt-6-luna" };
  assert.equal(runHost(root, start).code, 0);
  const next = runPrepare(root, "scratch/briefing-second.md");
  assert.notEqual(next.json?.code, "CODEX-PREPARE-UNCLAIMED-PENDING", `once the first child is bound the handshake no longer blocks: ${next.stdout}`);
  // The fixture's second slice is a dependent of the first one (same item), so the guard's own admission still holds it until the first is integrated:
  // that is the guard judging it, i.e. the handshake no longer stands in the way. The prepared-after-claim path of an independent dispatch is the unit case NGHS05B.
  assert.equal(next.json?.code, "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD", `the guard, not the handshake, now judges the second dispatch: ${next.stdout}`);
});
manualCheck("GDW11 C66-WP6 a model or effort that differs from the configured route is refused at preparation with its own typed code and leaves no state", () => {
  const { root, text } = generatedCodexFixture("route-mismatch", { effort: "medium" });
  writeFileSync(join(root, "scratch", "briefing-prep.md"), text);
  const refused = runPrepare(root, "scratch/briefing-prep.md");
  assert.equal(refused.code, 2, `a briefing whose route differs from the configured one is refused before any spawn: ${refused.stdout}`);
  assert.equal(refused.json.status, "rejected");
  assert.equal(refused.json.code, "CODEX-PREPARE-ROUTE-MISMATCH");
  assert.match(refused.json.repair, /dispatch-briefing\.mjs/u, "the repair says to regenerate the briefing from the configured route");
  assert.equal(pendingCodexFiles(root).length, 0, "no pending state");
  assert.equal(queueRows(root).includes("GD15N-CODEX-WORKER"), false, "no queue row");
  assert.equal(existsSync(routeRecordPath(root)), false, "no route record");
});
manualCheck("GDW12 C66-WP6 the spawn message is the full briefing by default and a short verified pointer only when the route switch says it is supported", () => {
  const { root, text } = preparedFixture("pointer");
  const digest = createHash("sha256").update(text, "utf8").digest("hex");
  const off = runPrepare(root, "scratch/briefing-prep.md");
  assert.equal(off.code, 0, `${off.stdout} ${off.stderr}`);
  assert.equal(off.json.spawn_agent.message, text, "route off: the full briefing bytes, as before");
  assert.equal(off.json.briefingDelivery, "full-text", "the answer says which form it carries");
  const on = runPrepare(root, "scratch/briefing-prep.md", CODEX_SESSION, { PIPELINE_CODEX_BRIEFING_BY_REFERENCE: "supported" });
  assert.equal(on.code, 0, `${on.stdout} ${on.stderr}`);
  assert.equal(on.json.briefingDelivery, "pointer");
  assert.equal(on.json.briefingSha256, digest, "the prepared answer records the briefing digest");
  const message = on.json.spawn_agent.message;
  assert.ok(message.length < 400, `the pointer message is short (${message.length} characters)`);
  assert.ok(message.includes("no low max_output_tokens cap"), `the pointer message forbids low max_output_tokens truncation: ${message}`);
  assert.ok(message.includes(`pipeline-briefing-file: scratch/briefing-prep.md sha256=${digest}`), "the message names the file and its digest");
  assert.ok(message.includes("<!-- pipeline-briefing-generator:v1 sha256="), "the message keeps the generator marker line");
  assert.ok(!message.includes("NATIVE HOST-COMMIT RULE"), "the briefing body does not travel through the model");
  assert.equal(on.json.spawn_agent.agent_type, "worker");
  assert.equal(pendingCodexFiles(root).length, 1, "the pointer route prepares the same single pending state");
  const wrong = runPrepare(root, "scratch/briefing-prep.md", CODEX_SESSION, { PIPELINE_CODEX_BRIEFING_BY_REFERENCE: "yes" });
  assert.equal(wrong.json.briefingDelivery, "full-text", "only the exact value `supported` opens the route; anything else keeps the full text");
});

manualCheck("GDW13 C66-WP6 the stop of a child launched by pointer commits an unchanged briefing file and refuses the host commit, with a typed code and no commit, when the file changed after preparation", () => {
  for (const changed of [false, true]) {
    const { root } = preparedFixture(changed ? "pointer-changed" : "pointer-intact");
    for (const [name, value] of [["user.name", "Fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"]]) execFileSync("git", ["config", name, value], { cwd: root });
    const candidate = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    const prepared = runPrepare(root, "scratch/briefing-prep.md", CODEX_SESSION, { PIPELINE_CODEX_BRIEFING_BY_REFERENCE: "supported" });
    assert.equal(prepared.code, 0, `${prepared.stdout} ${prepared.stderr}`);
    assert.equal(prepared.json.briefingDelivery, "pointer");
    const start = { hook_event_name: "SubagentStart", agent_id: "c66wp6-agent-ptr", agent_type: "worker", model: "gpt-6-luna" };
    const bound = runHost(root, start);
    assert.equal(bound.code, 0);
    assert.equal(bound.stdout, "", `a bound child gets no notice; the start must bind it with the extra digest record in place: ${bound.stdout} ${bound.stderr}`);
    assert.ok(readdirSync(join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit")).some((name) => name.startsWith("agent-codex-")), `the start wrote its agent binding: ${bound.stderr}`);
    writeFileSync(join(root, "src", "change.mjs"), "// C66 WP-6 pointer child change\nexport const value = 'expected';\n");
    if (changed) writeFileSync(join(root, "scratch", "briefing-prep.md"), `${readFileSync(join(root, "scratch", "briefing-prep.md"), "utf8")}\nEdited after the briefing was prepared.\n`);
    const last = JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: "GD15N-CODEX-WORKER", candidateCommit: candidate, outcome: "succeeded",
      report: "Implemented the fixture change.", changedPaths: ["src/change.mjs"] });
    const stop = runHost(root, { hook_event_name: "SubagentStop", agent_id: "c66wp6-agent-ptr", agent_type: "worker", model: "gpt-6-luna", last_assistant_message: last });
    assert.equal(stop.code, 0, "a stop hook never blocks the stop itself");
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    if (changed) {
      assert.match(stop.stderr, /NGHF-BRIEFING-FILE-CHANGED/u, `a briefing file changed after preparation is refused at the stop: ${stop.stderr}`);
      assert.match(stop.stderr, /scratch\/briefing-prep\.md/u, "the refusal names the file");
      assert.equal(head, candidate, "no host commit is made");
    } else {
      assert.match(stop.stderr, /Goldfish host commit verified/u, `an unchanged briefing file commits as before: ${stop.stderr}`);
      assert.notEqual(head, candidate, "HEAD moved by the host commit");
    }
  }
});

// C72B-X1-A: the prepare command is the coordinator's own entry and passes no child role; a Codex shell whose root session id differs
// from its thread id (the shape of a native CHILD's environment) is therefore still refused, and leaves no state.
manualCheck("GDW14 C72B-X1-A prepare run from a shell with a root session id that differs from its thread id stays refused as a conflict and leaves no state", () => {
  const { root } = preparedFixture("prepare-differing-ids");
  const refused = runPrepare(root, "scratch/briefing-prep.md", CODEX_SESSION, { CODEX_SESSION_ID: "g2063-root-session" });
  assert.equal(refused.code, 2, `differing ids are refused: ${refused.stdout}`);
  assert.equal(refused.json.status, "rejected");
  assert.equal(refused.json.code, "CODEX-PREPARE-SESSION-UNAVAILABLE");
  assert.match(refused.json.reason, /MODEL-ROLE-SESSION-IDENTITY-CONFLICT/u);
  assert.equal(pendingCodexFiles(root).length, 0, "a refusal leaves no pending state");
  assert.equal(queueRows(root).length, 0, "a refusal leaves no queue row");
});

assert.equal(cases.length, 15, "the native-worker dispatch regression corpus must register fifteen cases (G20-63 adds five, C66 WP-6 adds four, C72B-X1-A adds one, C73 S4a adds one)");

const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
const completionCases = cases.map((entry, index) => ({ ...entry, id: `GDW${String(index + 1).padStart(2, "0")}` }));
registerTestCaseCompletion({ cases: completionCases, fd: completionFd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
